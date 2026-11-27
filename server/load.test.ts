// Neuaufbau K4b: server.ts lässt sich laden, ohne dass ein Server startet. Start (Boot, Zeitschleifen,
// Bun.serve) läuft nur, wenn die Datei Einstieg ist (`bun server.ts`); ein Import bekommt die Logik.
// Damit lässt sich Server-Logik in Sekunden prüfen statt nach einem Vollboot.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import type { TEntry } from "./conversation-read";
import { appendEvent } from "./persist";
import { pendingSettledBy } from "../src/pendingsend";
import { contextWindowFor } from "../src/protocol";
import { safetySystemNote } from "../src/safety-note";
import { katalogAus, modelleVon } from "../src/k15-agent";
import { MODEL_REGISTER, modelsForHarness, piSeatProvider } from "../model-register";
import { piHomeLockCleanup, piSessionSlug, piZaiTmpFor, piZaiBwrapArgs, type PiZaiFenceInput } from "./pi-zai-fence";
import { AGY_START_TEIL_BYTES, agyStartOrdner } from "./agy-zustand";
import { EGRESS_STOP } from "./pi-egress";
import { seatFassungAbschnitte } from "./sitz-wissen";
import { amKopfAus, amKopfGelesen, amKopfStand, type AmKopfLesung } from "./am-kopf";

const ROOT = join(import.meta.dir, "..");
const SERVER = join(ROOT, "server.ts");
// Spuren, die der Boot im Verzeichnis von server.ts hinterlässt (server.ts: STATE_FILE, PID_FILE, STREAM_DIR)
const BOOT_TRACES = ["fleet.json", "fleet.pid", "streams"];
const LOAD_DEADLINE_MS = 30_000;

function freePort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error("kein freier Port");
  return port;
}

// eigener Port, eigener tmux-Socket, nur Loopback, Zustand und Ledger in einem eigenen Verzeichnis
// (FLEET_STATE_DIR): ginge doch ein Start los, träfe er nie die Live-Fleet.
// FLEET_PI_ZAI_DENY_ROOTS ist ein SYNTHETISCHER Zaun-Wurzelpfad (die echten sind privat und stehen nur
// in der .env des Wirts): ohne ihn baut kein Pi-Sitz hinter dem Zaun eine Startzeile, und der
// pi-deepseek-Test unten könnte den Zaun nicht prüfen.
const STATE_DIR = mkdtempSync(join(tmpdir(), "fleet-load-state-"));
const isolation = { FLEET_HOST: "127.0.0.1", FLEET_PORT: String(freePort()), FLEET_SOCK: `fleetload${process.pid}`,
  FLEET_STATE_DIR: STATE_DIR, FLEET_PI_ZAI_DENY_ROOTS: `${STATE_DIR}/deny-test`,
  // das Fleet-eigene Agent-Verzeichnis der pi-Sitze (server.ts#PI_AGENT_DIR): der Test legt dort einen
  // Katalog und eine Session an, also zeigt es in sein eigenes Verzeichnis statt unter das echte ~/.config
  FLEET_PI_AGENT_DIR: `${STATE_DIR}/pi-agent`,
  // Fleets Übergabe-Takt an (der Hauptschalter, server.ts#MIGRATE_PCT): sein setInterval steht hinter import.meta.main, der Ladetest
  // oben beweist, dass er beim Import nicht läuft; die Zeile zwischen zwei Aufträgen unten liest den Schalter
  FLEET_MIGRATE_PCT: "35" };
afterAll(() => rmSync(STATE_DIR, { recursive: true, force: true }));
let loadProvenSafe = false;

describe("server.ts laden", () => {
  test("ein Import endet von selbst, ohne Server, Zeitschleife, tmux-Server, Boot-Spuren oder Deploy-Abrechnung", async () => {
    const absentBefore = BOOT_TRACES.filter((name) => !existsSync(join(ROOT, name)));
    // ein offener Deploy-Marker: nur der Start (resolveDeployMarker) räumt ihn ab und schreibt deploys.jsonl
    const marker = join(STATE_DIR, "deploy-inflight.json");
    const markerBody = JSON.stringify({ id: "ladetest", target: "0".repeat(40), at: 1_790_000_000_000 });
    writeFileSync(marker, markerBody, { mode: 0o600 });
    // keine FLEET_-Variable von außen, auch nicht aus einer .env im Checkout (bun lädt sie sonst im Kind neu)
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env))
      if (value !== undefined && !key.startsWith("FLEET_")) env[key] = value;
    const started = Date.now();
    const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", `await import(${JSON.stringify(SERVER)}); console.log("geladen");`],
      { cwd: ROOT, env: { ...env, ...isolation }, stdout: "pipe", stderr: "pipe" });
    const deadline = setTimeout(() => proc.kill("SIGKILL"), LOAD_DEADLINE_MS);
    const exitCode = await proc.exited;
    clearTimeout(deadline);
    const ms = Date.now() - started;
    const stdout = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    const tmuxServer = Bun.spawnSync(["tmux", "-L", isolation.FLEET_SOCK, "list-sessions"]);
    if (tmuxServer.exitCode === 0) Bun.spawnSync(["tmux", "-L", isolation.FLEET_SOCK, "kill-server"]);

    expect({ exitCode, stderr: exitCode === 0 ? "" : stderr.slice(-2000) }).toEqual({ exitCode: 0, stderr: "" });
    expect(stdout).toContain("geladen");
    expect(stdout).not.toContain("claude-fleet: http://");
    expect(ms).toBeLessThan(LOAD_DEADLINE_MS);
    expect(tmuxServer.exitCode).not.toBe(0);
    expect(absentBefore.filter((name) => existsSync(join(ROOT, name)))).toEqual([]);
    expect(readdirSync(STATE_DIR)).toEqual(["deploy-inflight.json"]);
    expect(readFileSync(marker, "utf8")).toBe(markerBody);
    rmSync(marker);
    loadProvenSafe = true;
  }, LOAD_DEADLINE_MS + 5_000);
});

// erst nachdem der Subprozess gezeigt hat, dass Laden nichts startet: sonst bootete hier ein Server
// im Testprozess
async function load() {
  if (!loadProvenSafe) throw new Error("Laden ist nicht als startfrei bewiesen — Import im Testprozess unterbleibt");
  // wie im Subprozess: nur die Isolation. bun test hat die .env des Checkouts schon geladen, und
  // server/types.ts liest beim Laden z. B. FLEET_SEPARATE_LANE_SLOTS und FLEET_MAX_SESSIONS (MAX_SLOTS)
  for (const key of Object.keys(process.env)) if (key.startsWith("FLEET_")) delete process.env[key];
  Object.assign(process.env, isolation);
  const signals = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
  const before = signals.map((sig) => process.listenerCount(sig));
  const server = await import("../server");
  expect(signals.map((sig) => process.listenerCount(sig))).toEqual(before);
  return server;
}

// audit() schreibt ohne await; alle Ledger-Zeilen teilen eine Schreibkette (persist.ts), also ist eine
// Audit-Zeile samt chmod fertig, sobald eine danach eingereihte Zeile geschrieben ist
async function auditSettled(): Promise<void> {
  await appendEvent(join(STATE_DIR, "barrier.jsonl"), {});
}

describe("paneApiError, im Prozess importiert", () => {
  const at = 1_760_000_000_000;

  test("Codex: der Kapazitätsfehler direkt über dem Composer ist ein Stillstand", async () => {
    const { paneApiError, CODEX_HARNESS } = await load();
    const screen = "› mach weiter\n\n■ Selected model is at capacity. Please try a different model.\n\n› ";
    expect(paneApiError(CODEX_HARNESS, screen, at)).toEqual({
      at, text: "■ Selected model is at capacity. Please try a different model.", kind: "capacity", resetAt: null });
  });
  test("Codex: ein älterer Fehler mit einer Antwort danach ist keiner", async () => {
    const { paneApiError, CODEX_HARNESS } = await load();
    const screen = "Selected model is at capacity.\n• weiter gearbeitet\n› ";
    expect(paneApiError(CODEX_HARNESS, screen, at)).toBeNull();
  });
  test("Codex: ein zitierter Fehler im Codeblock ist keiner", async () => {
    const { paneApiError, CODEX_HARNESS } = await load();
    const screen = "```\nSelected model is at capacity.\n```\n› ";
    expect(paneApiError(CODEX_HARNESS, screen, at)).toBeNull();
  });
  test("Z.AI: das Limit setzt bei der Uhrzeit des Z.AI-Servers zurück, also UTC+8; der jüngste Fehler zählt", async () => {
    const { paneApiError, PI_ZAI_HARNESS } = await load();
    const line = (time: string) =>
      `429 {"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset at 2026-09-22 ${time}"}`;
    const hit = paneApiError(PI_ZAI_HARNESS, `${line("16:00:00")}\n${line("18:19:39")}\n`, at);
    expect(hit?.kind).toBe("rate_limit");
    expect(hit?.resetAt).toBe(Date.parse("2026-09-22T10:19:39Z"));
  });
  test("Claude: der Bildschirm ist kein Sensor, auch nicht mit Fehlertext", async () => {
    const { paneApiError, CLAUDE_HARNESS } = await load();
    expect(paneApiError(CLAUDE_HARNESS, "Selected model is at capacity.\n› ", at)).toBeNull();
  });
});

// Der Owner scrollt im Board-Terminal eines pi-Sitzes bis zur ersten Ausgabe. Das geht nur, wenn pi
// auf dem normalen Bildschirm laeuft (tmux hat dort Verlauf); pi 1.0.2 startet sonst im Vollbild
// (alternate screen, gemessen 30.10.: alt=1 hist=0). Jede pi-Startzeile traegt darum den Modus,
// die Claude-Zeile nicht.
describe("pi-Sitze: Start auf dem normalen Bildschirm", () => {
  const base = {
    sessionId: "sess-r1", resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd: "/tmp/fleet-pi-regular", browserMcp: false, context: null, permissions: null,
    fleetCheckout: false, remoteName: null, fenceBwrap: "/usr/bin/bwrap" as string | null,
  };
  // Die Flagge gehoert in den pi-Aufruf selbst: der steht als LETZTES vor dem '; exec <Shell>', das einer
  // toten pi die Pane zurueckgibt. Dahinter (oder in einem Wort davor wie 'fleet_pz …') liefe sie ins
  // Leere, und ein Muster 'irgendwo steht --tui-mode regular' bliebe trotzdem gruen. Mit startDatei steht sie
  // HINTER dem schon geschlossenen, gequoteten --append-system-prompt-Argument, nicht in dessen Quotes.
  test("pi, pi-unfenced, pi-zai, pi-zai-unfenced und pi-deepseek: --tui-mode regular steht am Ende des pi-Aufrufs, vor dem letzten '; exec ', claude nicht", async () => {
    const m = await load();
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-regular-"));
    const startDatei = "/tmp/start datei/start.md"; // mit Leerzeichen: nur ein geschlossenes Quote-Paar haelt es zusammen
    try {
      for (const h of [m.PI_HARNESS, m.PI_UNFENCED_HARNESS, m.PI_ZAI_HARNESS, m.PI_ZAI_UNFENCED_HARNESS, m.PI_DEEPSEEK_HARNESS]) {
        for (const [fall, o, ende] of [
          ["ohne Startdatei", { ...base, cwd }, " --tui-mode regular"],
          ["mit Startdatei", { ...base, cwd, startDatei }, ` --append-system-prompt '${startDatei}' --tui-mode regular`],
        ] as const) {
          // a fenced seat stops its egress proxy (server/pi-egress.ts) right after pi ends: that one step may stand between
          const line = h.spawnCmd(o).replace(`; ${EGRESS_STOP}; exec `, "; exec ");
          const exec = line.lastIndexOf("; exec ");
          expect([h.id, fall, exec > 0]).toEqual([h.id, fall, true]);
          const aufruf = line.slice(0, exec);
          expect([h.id, fall, aufruf.endsWith(ende)]).toEqual([h.id, fall, true]);
          expect(aufruf).toMatch(/(^|[\s;])pi --/);
          expect(line.match(/--tui-mode/g)?.length).toBe(1);
        }
      }
      expect(m.CLAUDE_HARNESS.spawnCmd({ ...base, cwd })).not.toContain("--tui-mode");
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  // pi und pi-unfenced haben kein eigenes Agent-Verzeichnis: ihre Skill-Packs liegen im Ordner der Belegung in Fleets Zustand
  // und kommen per `--skill`; pi-zai und pi-deepseek lesen ihr Agent-Verzeichnis und bekommen die Flagge nicht.
  test("pi und pi-unfenced: --skill mit dem Ordner der Belegung steht vor --tui-mode regular, nie unter ~/.pi; pi-zai und pi-deepseek bleiben", async () => {
    const m = await load();
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-skill-"));
    const skillsDir = "/state/sitz skills/7-1700"; // mit Leerzeichen: nur das Quote-Paar haelt es zusammen
    const o = { ...base, cwd, startDatei: "/tmp/start.md", seat: { text: "", skillsDir } };
    try {
      for (const h of [m.PI_HARNESS, m.PI_UNFENCED_HARNESS]) {
        const line = h.spawnCmd(o);
        const aufruf = line.slice(0, line.lastIndexOf("; exec "));
        expect([h.id, aufruf.endsWith(` --skill '${skillsDir}' --tui-mode regular`)]).toEqual([h.id, true]);
        expect(line).not.toContain("/.pi");
        expect(line.match(/--skill/g)?.length).toBe(1);
        // ohne Skill-Ordner (Bibliothek aus) keine Flagge
        expect(h.spawnCmd({ ...base, cwd })).not.toContain("--skill");
      }
      // der Zweig mit Anbieter-Schluessel (KEY="$(cat …)" vor pi): die Flagge steht auch dort im pi-Aufruf, vor dem Modus
      for (const h of [m.PI_HARNESS, m.PI_UNFENCED_HARNESS]) {
        const model = modelsForHarness(h.id as "pi" | "pi-unfenced").find((x) => piSeatProvider(x) !== null)!;
        const line = h.spawnCmd({ ...o, model });
        expect([h.id, line.includes('="$(cat ')]).toEqual([h.id, true]);
        expect([h.id, line.slice(0, line.lastIndexOf("; exec ")).endsWith(` --skill '${skillsDir}' --tui-mode regular`)]).toEqual([h.id, true]);
      }
      // pi-zai, pi-zai-unfenced und pi-deepseek lesen ihr Agent-Verzeichnis: auch mit seat und Ordner keine Flagge
      for (const h of [m.PI_ZAI_HARNESS, m.PI_ZAI_UNFENCED_HARNESS, m.PI_DEEPSEEK_HARNESS])
        for (const model of [null, "glm-5.3", "deepseek-flash"])
          expect([h.id, model, h.spawnCmd({ ...o, model }).includes("--skill")]).toEqual([h.id, model, false]);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  // Der Live-Wechsel eines laufenden pi-Sitzes bleibt im Anbieter (model-register.ts#piLiveSwitchRefusal): seine Anbieter-Tabelle
  // und die Startzeile muessen dieselben Modelle denselben Anbietern zuordnen.
  test("jedes Modell, das das Register fuer pi und pi-unfenced fuehrt, hat einen Anbieter, und die Startzeile faehrt genau diesen", async () => {
    const m = await load();
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-provider-"));
    try {
      for (const h of [m.PI_HARNESS, m.PI_UNFENCED_HARNESS]) {
        for (const model of modelsForHarness(h.id as "pi" | "pi-unfenced")) {
          const anbieter = piSeatProvider(model);
          expect([h.id, model, anbieter !== null]).toEqual([h.id, model, true]);
          expect(h.spawnCmd({ ...base, cwd, model })).toContain(`--provider ${anbieter}`);
        }
      }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  // Die Startfenster-Wege von pi und pi-unfenced fuer ein Modell des Registers (GLM, DeepSeek) bauen eine eigene Zeile
  // (Schluessel aus der Datei, Katalog, Anbieter); auch sie enden mit dem Modus vor dem letzten '; exec '.
  test("pi und pi-unfenced mit einem Modell des Startfensters (GLM, DeepSeek): --tui-mode regular steht am Ende des pi-Aufrufs", async () => {
    const m = await load();
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-regular-"));
    const startDatei = "/tmp/start datei/start.md";
    try {
      for (const h of [m.PI_HARNESS, m.PI_UNFENCED_HARNESS]) {
        for (const model of ["glm-5.3", "glm-5.3-flash", "deepseek-flash", "deepseek-v4-pro"]) {
          for (const [fall, o, ende] of [
            ["ohne Startdatei", { ...base, cwd, model }, ` --model '${model}' --tui-mode regular`],
            ["mit Startdatei", { ...base, cwd, model, startDatei }, ` --append-system-prompt '${startDatei}' --tui-mode regular`],
          ] as const) {
            const line = h.spawnCmd(o);
            const exec = line.lastIndexOf("; exec ");
            expect([h.id, model, fall, exec > 0]).toEqual([h.id, model, fall, true]);
            expect([h.id, model, fall, line.slice(0, exec).endsWith(ende)]).toEqual([h.id, model, fall, true]);
            expect(line).toContain(`--model '${model}'`);
            expect(line.match(/--tui-mode/g)?.length).toBe(1);
          }
        }
      }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
});

// Owner 2026-10-26: die offene GLM-Sitz ist pi-zai ohne Lesezaun, aber mit derselben
// Schlüssel- und Katalogvorbereitung. Der Test hält die zwei Zusagen der Startzeile fest:
// der Schlüssel kommt über die Umgebung (nie über argv), und kein sandbox-exec/bwrap steht davor.
describe("pi-zai-unfenced: die Startzeile", () => {
  const base = {
    sessionId: "sess-1", resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd: "/tmp/fleet-pi-zai-unfenced", browserMcp: false, context: null, permissions: null,
    fleetCheckout: false, remoteName: null,
  };

  test("provider zai, das Standardmodell, der Schlüssel aus der Datei in die Umgebung, kein Zaun", async () => {
    const { PI_ZAI_UNFENCED_HARNESS } = await load();
    const line = PI_ZAI_UNFENCED_HARNESS.spawnCmd(base);
    expect(line).toContain("pi --provider zai --model 'glm-5.3' --no-approve");
    expect(line).toMatch(/ZAI_API_KEY="\$\(cat '[^']+'\)"/);
    expect(line).toContain("zai-coding-plan.key");
    expect(line).not.toContain("--api-key");
    expect(line).not.toMatch(/ZAI_API_KEY="(?!\$\(cat ')/);
    expect(line).toContain("PI_CODING_AGENT_DIR=");
    expect(line).toContain("models.json");
    expect(line).toContain('"glm-5.3-flash"');
    expect(line).not.toContain("sandbox-exec");
    expect(line).not.toContain("bwrap");
    expect(line).not.toContain("FLEET_PZ_SB");
  });

  // Mangel 175: pi lädt aus seinem Agent-Home Code und Anweisungen ohne Trust-Frage. Die gezäunten Sitze können ihr Home nicht
  // mehr beschreiben, aber was dort vor dem Zaun lag, lädt auch ein ungezäunter Sitz, wenn er dasselbe Home hätte.
  test("pi-zai-unfenced hat ein anderes Agent-Home als pi-zai: eigenes Verzeichnis, eigener Katalog, nie das des gezäunten Sitzes", async () => {
    const { PI_ZAI_UNFENCED_HARNESS, PI_ZAI_HARNESS } = await load();
    const zaiHome = `${process.env.HOME}/.config/claude-fleet/pi-zai-agent`;
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-zai-home-"));
    try {
      const open = PI_ZAI_UNFENCED_HARNESS.spawnCmd(base);
      const fenced = PI_ZAI_HARNESS.spawnCmd({ ...base, cwd, fenceBwrap: "/usr/bin/bwrap" as string | null });
      expect(fenced).toContain(`PI_CODING_AGENT_DIR='${zaiHome}'`);
      expect(open).toContain(`PI_CODING_AGENT_DIR='${zaiHome}-unfenced'`);
      expect(open).toContain(`> '${zaiHome}-unfenced/models.json'`);
      expect(open).not.toContain(`PI_CODING_AGENT_DIR='${zaiHome}'`);
      expect(open).not.toContain(`'${zaiHome}/`);
      // der gezäunte Sitz sieht sein Home als Overlay (Lesen, Schreiben nur im Zaun) und das andere Home gar nicht
      expect(fenced).toContain(`'--overlay-src' '${zaiHome}' '--tmp-overlay' '${zaiHome}'`);
      expect(fenced).not.toContain(`'--bind' '${zaiHome}' '${zaiHome}'`);
      expect(fenced).not.toContain(`${zaiHome}-unfenced`);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  // Mangel 175: ein Lock-Name, den ein Sitz mit einer Datei belegt hat, würde den nächsten Start stören; jede der drei Zeilen räumt ihr eigenes Home
  // in der äußeren Shell, VOR dem Zaun (der Lauf der Zeichenkette selbst steht in server/pi-zai-fence-home.test.ts)
  test("pi-zai, pi-zai-unfenced und pi-deepseek räumen die Lock-Namen ihres eigenen Homes, bevor pi oder der Zaun starten", async () => {
    const { PI_ZAI_UNFENCED_HARNESS, PI_ZAI_HARNESS, PI_DEEPSEEK_HARNESS } = await load();
    const zaiHome = `${process.env.HOME}/.config/claude-fleet/pi-zai-agent`;
    const dsHome = `${process.env.HOME}/.config/claude-fleet/pi-deepseek-agent`;
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-lock-"));
    try {
      const fenced = { ...base, cwd, fenceBwrap: "/usr/bin/bwrap" as string | null };
      const lines: [string, string, string][] = [
        [PI_ZAI_UNFENCED_HARNESS.spawnCmd(base), `${zaiHome}-unfenced`, "PI_CODING_AGENT_DIR="],
        [PI_ZAI_HARNESS.spawnCmd(fenced), zaiHome, "fleet_pz() {"],
        [PI_DEEPSEEK_HARNESS.spawnCmd(fenced), dsHome, "fleet_pz() {"],
      ];
      for (const [line, home, spaeter] of lines) {
        const cleanup = piHomeLockCleanup(home);
        expect(line).toContain(cleanup);
        expect(line.indexOf(cleanup)).toBeLessThan(line.indexOf(spaeter));
        // ...und räumt nur das eigene Home, nie das eines Geschwister-Adapters
        for (const other of [zaiHome, `${zaiHome}-unfenced`, dsHome].filter((h) => h !== home)) expect(line).not.toContain(piHomeLockCleanup(other));
      }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });

  test("ein gewähltes Modell, die Session und der Effort landen auf der Zeile", async () => {
    const { PI_ZAI_UNFENCED_HARNESS } = await load();
    const line = PI_ZAI_UNFENCED_HARNESS.spawnCmd({ ...base, sessionId: "sess-2", model: "glm-5.3-flash", effort: "high" });
    expect(line).toContain("--model 'glm-5.3-flash'");
    expect(line).toContain("--session-id sess-2");
    expect(line).toContain("--thinking high");
    expect(line).not.toContain("sandbox-exec");
    expect(line).not.toContain("bwrap");
  });
});

// Owner 2026-10-26, Stufe 2: der DeepSeek-Sitz faehrt Pi auf einem anderen Anbieter, aber hinter
// DEMSELBEN bwrap-Zaun wie pi-zai. Der Test haelt die vier Zusagen der Startzeile fest: Anbieter und
// Modell sind gesetzt, der Schluessel kommt ueber die Umgebung (nie ueber argv), der Zaun ist da, und
// die Schluesseldatei selbst wird NICHT in den Zaun gebunden.
describe("pi-deepseek: die Startzeile", () => {
  // Der bwrap-Pfad wird GENANNT, nicht vom Host gelesen (server.ts#Harness.spawnCmd#fenceBwrap):
  // derselbe Test muss auf dem Linux-Workhorse UND auf dem Mac dieselbe Zeile pruefen. Der Name ist
  // nur ein Wort in der Zeile — gebaut, nicht ausgefuehrt.
  const BWRAP = "/usr/bin/bwrap";
  const base = {
    sessionId: "sess-d1", resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd: "/tmp/fleet-pi-deepseek", browserMcp: false, context: null, permissions: null,
    fleetCheckout: false, remoteName: null, fenceBwrap: BWRAP as string | null,
  };
  // ein eigener cwd je Lauf, damit der Zaun fuer DIESEN Pfad gebaut wird; danach wieder weg
  const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-deepseek-"));
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));
  // der Erwartungswert ist der dokumentierte Standardpfad am Workhorse, abgeleitet aus HOME wie server.ts
  const keyFile = `${process.env.HOME}/.config/fleet-deepseek/key`;
  const agentDir = `${process.env.HOME}/.config/claude-fleet/pi-deepseek-agent`;

  test("provider deepseek, deepseek-flash als Standard, der Schluessel aus der Datei in die Umgebung", async () => {
    const { PI_DEEPSEEK_HARNESS } = await load();
    const line = PI_DEEPSEEK_HARNESS.spawnCmd({ ...base, cwd });
    expect(line).toContain("pi --provider deepseek --model 'deepseek-flash' --no-approve");
    expect(line).toContain(`DEEPSEEK_API_KEY="$(cat '${keyFile}')"`);
    // nie auf argv, nie ausgedruckt: der Schluessel ist nur diese eine Kommando-Substitution
    expect(line).not.toContain("--api-key");
    expect(line.match(/DEEPSEEK_API_KEY=/g)?.length).toBe(1);
    expect(line).not.toMatch(/DEEPSEEK_API_KEY="(?!\$\(cat ')/);
    // kein models.json: pi bringt den deepseek-Anbieter und beide Modelle selbst mit
    expect(line).not.toContain("models.json");
  });

  test("der Zaun ist da (bwrap) und die Schluesseldatei ist NICHT hineingebunden", async () => {
    const { PI_DEEPSEEK_HARNESS } = await load();
    const line = PI_DEEPSEEK_HARNESS.spawnCmd({ ...base, cwd });
    const fn = /fleet_pz\(\) \{ ([\s\S]*?) "\$@"; \};/.exec(line)?.[1] ?? "";
    // der Zaun selbst: eigener Namespace, Netz geteilt, stirbt mit der Sitzung
    expect(fn).toContain("--unshare-all");
    expect(fn).toContain("--die-with-parent");
    // ...fuer DIESEN Sitz gebaut: sein eigenes Agent-Verzeichnis ist drin, seine Schluesseldatei nicht
    expect(fn).toContain(agentDir);
    expect(fn).not.toContain(keyFile);
    // ...und der Pfad steht nur in der AUSSEREN Shell: Existenzpruefung, deren Fehlersatz und das `cat`
    // (ein Literal des Schluessels selbst kommt nirgends vor, weil ihn nur die Substitution liefert)
    expect(line.split(keyFile).length - 1).toBe(3);
  });

  test("ein gewaehltes Modell, die Session und der Effort landen auf der Zeile", async () => {
    const { PI_DEEPSEEK_HARNESS } = await load();
    const line = PI_DEEPSEEK_HARNESS.spawnCmd({ ...base, cwd,
      sessionId: "sess-d2", model: "deepseek-v4-pro", effort: "high" });
    expect(line).toContain("--model 'deepseek-v4-pro'");
    expect(line).toContain("--session-id sess-d2");
    expect(line).toContain("--thinking high");
  });

  test("es ist DERSELBE Zaun wie pi-zai: die Argumente unterscheiden sich nur im Sitz", async () => {
    const { PI_DEEPSEEK_HARNESS, PI_ZAI_HARNESS } = await load();
    const zaiAgentDir = `${process.env.HOME}/.config/claude-fleet/pi-zai-agent`;
    const fn = (line: string): string => /fleet_pz\(\) \{ ([\s\S]*?) "\$@"; \};/.exec(line)?.[1] ?? "";
    const zai = fn(PI_ZAI_HARNESS.spawnCmd({ ...base, cwd }));
    const deepseek = fn(PI_DEEPSEEK_HARNESS.spawnCmd({ ...base, cwd }));
    // Sitz-eigen ist nur das Agent-Verzeichnis (und damit auth.json + die eigene Session-Bindung)
    expect(deepseek.split(agentDir).join("<seat>")).toBe(zai.split(zaiAgentDir).join("<seat>"));
    // ...und pi-zai selbst bleibt unveraendert: eigener Key, eigenes Verzeichnis
    expect(zai).toContain("--unshare-all");
    expect(PI_ZAI_HARNESS.spawnCmd({ ...base, cwd })).toContain(`ZAI_API_KEY="$(cat `);
    expect(PI_ZAI_HARNESS.spawnCmd({ ...base, cwd })).toContain(zaiAgentDir);
  });

  test("er ist ein Bauer wie pi-zai: automatisierbar, Lanes und Branch-Sitzungen, kein Singleton", async () => {
    const { PI_DEEPSEEK_HARNESS } = await load();
    expect(PI_DEEPSEEK_HARNESS.automatable).toBe(true);
    expect(PI_DEEPSEEK_HARNESS.allowsLanes).toBe(true);
    expect(PI_DEEPSEEK_HARNESS.singleton).toBe(false);
    expect(PI_DEEPSEEK_HARNESS.models).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    expect(PI_DEEPSEEK_HARNESS.note).toContain("fence");
  });

  // Owner 2026-10-26, zweiter Fix vor dem Startfenster: pi 1.0.2 liest `--append-system-prompt <Text|Datei>`.
  // Jede pi-Zeile haengt Fleet's Start-Datei an; die Datei selbst schreibt ensureSlot (server.ts#piStartDatei).
  test("jede pi-Zeile haengt Fleet's Start-Datei an", async () => {
    const { PI_ZAI_HARNESS, PI_DEEPSEEK_HARNESS, PI_ZAI_UNFENCED_HARNESS } = await load();
    const startDatei = `/tmp/fleet-start/${"a".repeat(32)}.md`;
    for (const h of [PI_ZAI_HARNESS, PI_DEEPSEEK_HARNESS, PI_ZAI_UNFENCED_HARNESS]) {
      const line = h.spawnCmd({ ...base, cwd, fenceBwrap: BWRAP, startDatei });
      expect(line).toContain(`--append-system-prompt '${startDatei}'`);
    }
  });

  // Die andere Seite derselben Entscheidung, ebenfalls GENANNT statt gelesen: ohne Zaun startet die
  // Zeile KEIN pi, sondern sagt es und laesst eine gewoehnliche Shell stehen. So muss es auf jedem
  // Rechner ohne bwrap (dem Mac) aussehen, und so ist es hier auf jedem Host pruefbar.
  test("ohne bwrap sagt die Zeile, dass kein pi startet, und startet keins", async () => {
    const { PI_DEEPSEEK_HARNESS } = await load();
    const line = PI_DEEPSEEK_HARNESS.spawnCmd({ ...base, cwd, fenceBwrap: null });
    expect(line).toContain("pi-deepseek: pi was NOT started");
    expect(line).toContain("fence (bwrap) is missing");
    // kein pi auf der Zeile, kein Zaun, kein Schluessel: nur die Meldung und danach die Shell
    expect(line).not.toContain("pi --provider deepseek");
    expect(line).not.toContain("--unshare-all");
    expect(line).not.toContain("fleet_pz");
    expect(line).not.toContain("DEEPSEEK_API_KEY");
    expect(line.endsWith(`exec ${process.env.SHELL ?? "/bin/sh"}`)).toBe(true);
  });
});

describe("agy: die Startzeile", () => {
  // derselbe Kniff wie bei pi-deepseek: der bwrap-Pfad wird GENANNT, nicht vom Host gelesen, also prueft Mac und Workhorse dieselbe Zeile
  const BWRAP = "/usr/bin/bwrap";
  const cwd = mkdtempSync(join(tmpdir(), "fleet-agy-"));
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));
  const base = {
    sessionId: null, resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd, browserMcp: false, context: null, permissions: null, fleetCheckout: false, remoteName: null, fenceBwrap: BWRAP as string | null,
  };
  // die Standardpfade, abgeleitet aus HOME wie server.ts: das Token der Person und Fleets eigener agy-Zustand
  const token = `${process.env.HOME}/.gemini/antigravity-cli/antigravity-oauth-token`;
  const agentDir = `${process.env.HOME}/.config/claude-fleet/agy-agent`;
  const fn = (line: string): string => /fleet_pz\(\) \{ ([\s\S]*?) "\$@"; \};/.exec(line)?.[1] ?? "";

  test("agy mit gemini-4-neon-high als Standard, ohne eigene Rueckfragen, HOME im eigenen Zustand des Ordners", async () => {
    const { AGY_HARNESS } = await load();
    const line = AGY_HARNESS.spawnCmd({ ...base });
    // im Zaun steht agy hinter dem Weiterleiter des Netzzauns, und der Proxy endet mit ihm
    expect(line).toContain(`/.egress-ready-$$" agy --model 'gemini-4-neon-high' --dangerously-skip-permissions "$@" 9>&-; ${EGRESS_STOP}; exec `);
    expect(line).toMatch(new RegExp(`HOME='${agentDir}/sessions/[^']+' TMPDIR=`));
    // agy (Go, net/http) nimmt seinen einzigen Weg hinaus aus der Umgebung: ohne den Proxy hat es im Zaun kein Netz
    expect(line).toContain("HTTPS_PROXY=\"http://127.0.0.1:47391\"");
    // pi's Variable gehoert nicht auf eine agy-Zeile, und kein Schluessel steht in der Umgebung
    expect(line).not.toContain("PI_CODING_AGENT_DIR");
    expect(line).not.toMatch(/_API_KEY=/);
    expect(AGY_HARNESS.spawnCmd({ ...base, model: "gemini-4-argon-low", resume: true })).toContain(`agy --model 'gemini-4-argon-low' --dangerously-skip-permissions --continue "$@" 9>&-;`);
  });

  test("FIX-AUFTRAG 1: ein gepinnter Sitz faehrt beim Neustart --conversation <id>, ein ungebundener --continue, keine UUID nie in der Zeile", async () => {
    const { AGY_HARNESS } = await load();
    const gepinnt = "5e8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
    expect(AGY_HARNESS.spawnCmd({ ...base, resume: true, sessionId: gepinnt }))
      .toContain(`agy --model 'gemini-4-neon-high' --dangerously-skip-permissions --conversation '${gepinnt}' "$@" 9>&-;`);
    expect(AGY_HARNESS.spawnCmd({ ...base, resume: true, sessionId: null }))
      .toContain(`agy --model 'gemini-4-neon-high' --dangerously-skip-permissions --continue "$@" 9>&-;`);
    // eine id ohne die gemessene UUID-Form (agy --help) kommt nie in eine Zeile, die sie in Anführungszeichen setzt
    expect(AGY_HARNESS.spawnCmd({ ...base, resume: true, sessionId: "x'; touch /tmp/pwned" }))
      .toContain(`agy --model 'gemini-4-neon-high' --dangerously-skip-permissions --continue "$@" 9>&-;`);
  });

  // Die Ordner-Sperre (server/agy-zustand.ts) haelt nur die aeussere Shell: der Proxy, den die Zeile im Hintergrund
  // startet, darf fd 9 nicht erben, sonst haelt er die Sperre nach dem Ende des Sitzes noch. Gelaufen, nicht gelesen:
  // der Proxy-Start der Zeile wird mit offenem fd 9 ausgefuehrt, an Stelle des Proxys antwortet ein Prozess, ob er fd 9 hat.
  test("der Proxy eines agy-Sitzes erbt die Ordner-Sperre nicht (ein pi-zai-Proxy ohne Sperre behaelt fd 9: die Probe sieht es)", async () => {
    const { AGY_HARNESS, PI_ZAI_HARNESS } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-agy-fd9-"));
    const made: string[] = [];
    try {
      const fd9 = (line: string, tag: string): string => {
        // the line's own steps: its log folder, then the backgrounded proxy with every redirect the line gives it
        const start = /(\(umask 077; mkdir -p '([^']*\.egress)'\); )rm -f "[^"]*"; '[^']+' '[^']*pi-egress[^']*' proxy (.*? & FLEET_EGRESS_PID=\$!;)/.exec(line);
        expect(start).not.toBeNull();
        made.push(start![2]);
        const out = join(dir, `${tag}.out`);
        // `true`, not `:`: where sh is dash (Linux), a redirect error on a special builtin ends the shell with 2
        const probe = `${start![1]}sh -c 'if { true >&9; } 2>/dev/null; then echo held; else echo free; fi > "$0"' '${out}' ${start![3]} wait "$FLEET_EGRESS_PID"`;
        const r = Bun.spawnSync(["bash", "-c", `exec 9>>'${join(dir, "l.lock")}'; ${probe}`]);
        expect(r.stderr.toString()).toBe("");
        expect(r.exitCode).toBe(0);
        return readFileSync(out, "utf8").trim();
      };
      expect(fd9(AGY_HARNESS.spawnCmd({ ...base }), "agy")).toBe("free");
      expect(fd9(PI_ZAI_HARNESS.spawnCmd({ ...base, model: null }), "zai")).toBe("held");
    } finally {
      rmSync(dir, { recursive: true, force: true });
      for (const d of made) rmSync(d, { recursive: true, force: true });
    }
  });

  test("das Token der Person nennt nur die aeussere Shell: es wird kopiert, nie gelesen, nie in den Zaun gebunden", async () => {
    const { AGY_HARNESS } = await load();
    const line = AGY_HARNESS.spawnCmd({ ...base });
    expect(fn(line)).toContain("--unshare-all");
    expect(fn(line)).not.toContain(token);
    // Existenzpruefung, ihr Fehlersatz, der Vergleich -nt und das cp — kein cat, kein $(...)
    expect(line.split(token).length - 1).toBe(4);
    expect(line).not.toContain(`cat '${token}'`);
    expect(line).toMatch(new RegExp(`fleet_agy_put '${agentDir}/sessions/[^']+/antigravity-oauth-token' < '${token}'`));
  });

  test("der Ordner ist in seinem eigenen Zustand vertraut, und Fleets Start wird in Teilen unter dem Regelcap gebaut (Mängel 397)", async () => {
    const { AGY_HARNESS } = await load();
    const startDatei = `/tmp/fleet-start/${"b".repeat(32)}.md`;
    const mit = AGY_HARNESS.spawnCmd({ ...base, startDatei });
    expect(mit).toContain(`"trustedWorkspaces":["${realpathSync(cwd)}"]`);
    // the start file is cut into rule folders named after its hash and the seat's folder (maengel 447: its 000 rule names
    // that folder), each named --add-dir; the state writes NO GEMINI.md
    const teilOrdner = agyStartOrdner(startDatei, `${agentDir}/start`, realpathSync(cwd));
    expect(teilOrdner.startsWith(`${agentDir}/start/${"b".repeat(32)}-`)).toBe(true);
    expect(mit).toContain(`fleet_agy_start='${teilOrdner}'`);
    expect(mit).toContain(`'Your working folder is ${realpathSync(cwd)}: `);
    expect(mit).toContain(`-v max=${AGY_START_TEIL_BYTES}`);
    expect(mit).toContain(`&& mv "$fleet_agy_neu" "$fleet_agy_start"`);
    expect(mit).toContain(`< '${startDatei}'`);
    expect(mit).toContain(`set -- "$@" --add-dir`);
    expect(mit).toContain(`agy --model 'gemini-4-neon-high' --dangerously-skip-permissions "$@" 9>&-`);
    expect(mit).not.toMatch(new RegExp(`fleet_agy_put '[^']+/\\.gemini/GEMINI\\.md' < '`));
    // RUNDE 2 (b), RUNDE 3: the fence masks the SHARED start root ALWAYS, the way sessions/ is masked, and shows this
    // seat's one hash folder read-only with --ro-bind-try — a sibling's parts do not exist in this sandbox; without a
    // start the masking still rides the line (an agy lane must not read its siblings' parts over the agent-dir overlay)
    expect(mit).toContain(`'--tmpfs' '${agentDir}/start'`);
    expect(mit).toContain(`'--ro-bind-try' '${teilOrdner}' '${teilOrdner}'`);
    expect(mit.split("'--ro-bind-try' '" + `${agentDir}/start/`).length - 1).toBe(1);
    expect(mit).not.toContain(`'--ro-bind' '${agentDir}/start/${"b".repeat(32)}`);
    // no mkdirs on the hash folder: the parts are built AFTER the fence's self-test, while the folder is absent — a
    // mkdir here ran before prepare and left it empty, so awk never ran and a fresh seat started with 0 bytes (r3, B1)
    const mk = /mkdir -p ([^&]*?) && \(umask/.exec(mit)?.[1] ?? "";
    // the slug is the RESOLVED folder's (piSessionSlug(realCwd)), as the trust line above: macOS's temp folder is /var → /private/var
    expect(mk).toContain(`'${agentDir}/sessions/${piSessionSlug(realpathSync(cwd))}'`);
    expect(mk).not.toContain(`'${agentDir}/start/${"b".repeat(32)}`);
    const ohne = AGY_HARNESS.spawnCmd({ ...base });
    expect(ohne).toContain(`'--tmpfs' '${agentDir}/start'`);
    expect(ohne).toMatch(/rm -f '[^']+\/\.gemini\/GEMINI\.md'/);
    // die Vorbereitung laeuft draussen, NACH dem Selbsttest des Zauns und vor agy, und ihr Fehlschlag sagt seinen eigenen Satz
    expect(ohne.indexOf("antigravity-cli/settings.json")).toBeGreaterThan(ohne.indexOf("fleet_pz /usr/bin/true"));
    expect(ohne.indexOf("antigravity-cli/settings.json")).toBeLessThan(ohne.indexOf("fleet_pz '/bin/sh'"));
    expect(ohne).toContain("agy: could not prepare the seat agy state");
  });

  test("es ist DERSELBE Zaun wie pi-zai: die Argumente unterscheiden sich nur im Sitz", async () => {
    const { AGY_HARNESS, PI_ZAI_HARNESS } = await load();
    const zaiAgentDir = `${process.env.HOME}/.config/claude-fleet/pi-zai-agent`;
    const zai = fn(PI_ZAI_HARNESS.spawnCmd({ ...base, sessionId: "s" }));
    const agy = fn(AGY_HARNESS.spawnCmd({ ...base }));
    expect(agy.split(agentDir).join("<seat>")).toBe(zai.split(zaiAgentDir).join("<seat>"));
  });

  test("ein Ordner mit einem Zeichen ausserhalb der Startzeile startet kein agy, und kein Pfad steht in der Zeile", async () => {
    const { AGY_HARNESS } = await load();
    const boese = join(cwd, "x'$(touch PWNED)'");
    mkdirSync(boese);
    const line = AGY_HARNESS.spawnCmd({ ...base, cwd: boese });
    expect(line).toContain("agy: the working folder path has a character");
    expect(line).not.toContain("PWNED");
    expect(line).not.toContain("agy --model");
  });

  test("ohne bwrap startet kein agy, und die Zeile sagt es", async () => {
    const { AGY_HARNESS } = await load();
    const line = AGY_HARNESS.spawnCmd({ ...base, fenceBwrap: null });
    expect(line).toContain("agy: its read fence (bwrap) is missing or failed its self-test - agy not started.");
    expect(line).not.toContain("fleet_pz");
    expect(line).not.toContain("agy --model");
  });

  test("ein Bauer hinter dem Zaun: Modelle aus dem Register, kein Effort neben dem Modell, keine Arbeiter-Zeile", async () => {
    const { AGY_HARNESS } = await load();
    expect(AGY_HARNESS.models).toContain("gemini-4-neon-high");
    expect(AGY_HARNESS.models.every((m: string) => AGY_HARNESS.modelRe!.test(m))).toBe(true);
    expect(AGY_HARNESS.modelRe!.test("claude-opus-5-5-high")).toBe(false);
    expect(AGY_HARNESS.effortLevels).toEqual([]);
    expect(AGY_HARNESS.worker({ sessionId: "x", model: "m", effort: null, tools: "" as never })).toBeNull();
    expect(AGY_HARNESS.automatable && AGY_HARNESS.allowsLanes && !AGY_HARNESS.singleton).toBe(true);
    expect(AGY_HARNESS.readiness?.accept?.test("? for shortcuts                       auto · Gemini 4 Neon · high")).toBe(true);
  });
});

// A fenced seat's line ends its egress proxy (server/pi-egress.ts) when the seat is done or its fence fails, hours after the
// proxy's start: by then its pid may name another process (maengel 438). Run, not read: the line's own proxy start and its
// own stop steps, in every shell found here, with the real proxy. A proxy that runs ends; once it has ended, its number
// handed to a process of this test (the reuse itself cannot be forced) leaves that process alone.
describe("ein Netzzaun-Proxy endet nur als er selbst", () => {
  const cwd = mkdtempSync(join(tmpdir(), "fleet-egress-stop-"));
  const made: string[] = [];
  afterAll(() => { for (const d of [cwd, ...made]) rmSync(d, { recursive: true, force: true }); });
  const base = {
    sessionId: null, resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd, browserMcp: false, context: null, permissions: null, fleetCheckout: false, remoteName: null,
  };
  const shells = ["bash", "zsh", "sh"].filter((x) => Bun.which(x));
  // the line's steps from the proxy's log folder to the first step that reads its socket or port file
  const startOf = (line: string): { start: string; own: string } => {
    const at = line.search(/\(umask 077; mkdir -p '[^']*\.egress'\); /);
    const dir = /\(umask 077; mkdir -p '([^']*)\.egress'\)/.exec(line)?.[1] ?? "";
    const tail = line.slice(at);
    const end = tail.search(/\[ -S "|FLEET_EGRESS_PORT="\$\(cat /);
    expect([at > 0, end > 0, dir !== ""]).toEqual([true, true, true]);
    return { start: tail.slice(0, end), own: dir };
  };
  const cases = async () => {
    const { AGY_HARNESS, PI_ZAI_HARNESS } = await load();
    const out: { name: string; line: string; call: string }[] = [
      { name: "pi-zai bwrap", line: PI_ZAI_HARNESS.spawnCmd({ ...base, fenceBwrap: "/usr/bin/bwrap" }), call: "--tui-mode regular" },
      { name: "agy bwrap", line: AGY_HARNESS.spawnCmd({ ...base, fenceBwrap: "/usr/bin/bwrap" }), call: "9>&-" },
    ];
    // the sandbox-exec line, where this host can build its fence (macOS)
    const sbx = PI_ZAI_HARNESS.spawnCmd({ ...base, fenceBwrap: null });
    if (sbx.includes("FLEET_PZ_SB=")) out.push({ name: "pi-zai sandbox-exec", line: sbx, call: "--tui-mode regular" });
    return out;
  };
  // the stop after the seat (between its call and the last `; exec `) and the stop when its fence fails
  const stopsOf = (line: string, call: string): [string, string][] => {
    const exec = line.lastIndexOf("; exec ");
    const after = line.lastIndexOf(`${call}; `, exec) + call.length + 2;
    const fail = /\|\| \{ (?!printf)(.+?); printf '%s\\n' '/.exec(line.slice(line.indexOf(".egress'")));
    expect([after > call.length + 1, fail !== null]).toEqual([true, true]);
    return [["nach dem Sitz", line.slice(after, exec)], ["Zaun gescheitert", fail![1]!]];
  };

  test("ein laufender Proxy endet; ist er beendet und nennt seine Nummer einen anderen Prozess, bleibt der stehen", async () => {
    for (const c of await cases()) {
      const { start, own } = startOf(c.line);
      made.push(own, `${own}.egress`);
      mkdirSync(own, { recursive: true });
      for (const [where, stop] of stopsOf(c.line, c.call)) {
        await Promise.all(shells.map(async (sh) => {
          const stranger = Bun.spawn(["sleep", "60"], { stdout: "ignore", stderr: "ignore" });
          try {
            // the proxy that runs is ended by the stop, and ends as it always did (its SIGTERM handler exits 0);
            // then its number names the stranger, and the same stop runs once more, as a late one would
            const script = `${start}[ -n "$FLEET_EGRESS_PID" ] || exit 7; ${stop}; wait "$FLEET_EGRESS_PID"; echo "wait=$?"; `
              + `FLEET_EGRESS_PID=${stranger.pid}; ${stop}; echo done`;
            const r = Bun.spawn([sh, "-c", script], { stdout: "pipe", stderr: "pipe", timeout: 15_000 });
            const [o, e] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text()]);
            await r.exited;
            await Bun.sleep(100);
            expect([c.name, where, sh, o.trim(), e.trim(), stranger.exitCode, stranger.signalCode])
              .toEqual([c.name, where, sh, "wait=0\ndone", "", null, null]);
          } finally { stranger.kill(9); }
        }));
      }
    }
  }, 120_000);
});

describe("Route-Handler ohne Port: wer nicht hereindarf, kommt nicht herein", () => {
  async function request(path: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }> {
    const { serveOptions } = await load();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    // der Handler liest vom Server nur die Peer-Adresse (finishHttp)
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const res = await fetch.call(server, new Request(`http://127.0.0.1:${isolation.FLEET_PORT}${path}`, { headers }), server);
    if (!res) throw new Error(`${path}: der Handler gab keine Antwort`);
    return { status: res.status, body: await res.json() };
  }
  const allowedHost = `127.0.0.1:${isolation.FLEET_PORT}`;

  test("ein fremder Host-Header wird abgewiesen (DNS-Rebinding)", async () => {
    const res = await request("/api/sessions", { host: "evil.example" });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "host 'evil.example' not allowed — set FLEET_ALLOWED_HOSTS" });
  });
  test("eine fremde Origin wird abgewiesen, auch mit erlaubtem Host", async () => {
    const res = await request("/api/sessions", { host: allowedHost, origin: "http://evil.example" });
    expect(res).toEqual({ status: 403, body: { error: "cross-origin request blocked" } });
  });
  // a line's file runs sandboxed in the opaque origin "null" (server/seiten-dateien.ts): that origin reads at a key's address and nowhere else
  async function roh(path: string, method: string, headers: Record<string, string>): Promise<{ status: number; text: string; csp: string }> {
    const { serveOptions } = await load();
    const server = { requestIP: () => null } as unknown as Parameters<NonNullable<typeof serveOptions.fetch>>[1];
    const res = await serveOptions.fetch!.call(server, new Request(`http://127.0.0.1:${isolation.FLEET_PORT}${path}`, { method, headers }), server);
    if (!res) throw new Error(`${path}: der Handler gab keine Antwort`);
    return { status: res.status, text: await res.text(), csp: res.headers.get("content-security-policy") ?? "" };
  }
  test("die Herkunft null einer Datei-Sandbox kommt an keine Tür des Boards", async () => {
    expect(await request("/api/sessions", { host: allowedHost, origin: "null" })).toEqual({ status: 403, body: { error: "cross-origin request blocked" } });
    const linie = "a1".repeat(12);
    const post = await roh(`/seite/${linie}/k/x.y/viewer/model.glb`, "POST", { host: allowedHost, origin: "null" });
    expect(post).toMatchObject({ status: 403, text: JSON.stringify({ error: "cross-origin request blocked" }) });
  });
  test("…und an der Adresse eines Schlüssels liest sie nur mit gültigem Schlüssel, in der Sandbox, die nur diesen Ordner nennt", async () => {
    const linie = "a1".repeat(12);
    const res = await roh(`/seite/${linie}/k/x.y/viewer/model.glb`, "GET", { host: allowedHost, origin: "null" });
    expect(res.status).toBe(403);
    expect(res.text).toContain("ran out");
    expect(res.csp).toStartWith("sandbox allow-scripts");
    expect(res.csp).toContain(`connect-src http://${allowedHost}/seite/${linie}/k/x.y/ data: blob:;`);
  });
  test("ohne Token keine Sitzungsliste", async () => {
    expect(await request("/api/sessions", { host: allowedHost })).toEqual({ status: 401, body: { error: "unauthorized" } });
  });
  test("ein falscher Token öffnet nichts", async () => {
    expect(await request("/api/sessions", { host: allowedHost, authorization: "Bearer falsch" }))
      .toEqual({ status: 401, body: { error: "unauthorized" } });
  });
  test("der Fehlversuch steht im audit.jsonl unter FLEET_STATE_DIR, nicht neben server.ts", async () => {
    const besideServer = join(ROOT, "audit.jsonl");
    const sizeBeside = () => existsSync(besideServer) ? statSync(besideServer).size : -1;
    const before = sizeBeside();
    await request("/api/sessions", { host: allowedHost, authorization: "Bearer falsch-fuer-das-ledger" });
    await auditSettled();
    const rows = readFileSync(join(STATE_DIR, "audit.jsonl"), "utf8").trim().split("\n")
      .map((line) => JSON.parse(line) as { event?: string });
    expect(rows.at(-1)?.event).toBe("owner_auth_fail");
    expect(sizeBeside()).toBe(before);
  });
});

describe("Route-Handler ohne Port, mit Owner-Token", () => {
  test("der Token aus FLEET_TOKEN öffnet die Sitzungsliste mit allen Slots", async () => {
    const { serveOptions, adoptTokens } = await load();
    const owner = `test-${process.pid}-${Date.now()}`;
    process.env.FLEET_TOKEN = owner;
    adoptTokens();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const req = new Request(`http://127.0.0.1:${isolation.FLEET_PORT}/api/sessions`,
      { headers: { host: `127.0.0.1:${isolation.FLEET_PORT}`, authorization: `Bearer ${owner}` } });
    const res = await fetch.call(server, req, server);
    if (!res) throw new Error("/api/sessions: der Handler gab keine Antwort");
    expect(res.status).toBe(200);
    const body = await res.json() as { slots?: { id: number }[] };
    // die Zahl, die server/types.ts beim ERSTEN Import in diesem Prozess las (Queue 6dc4bd7d): hat eine Testdatei davor es geladen, als die
    // .env des Checkouts noch galt, zählt MAX_SLOTS deren FLEET_MAX_SESSIONS mit, und load() leert die Umgebung zu spät für den Modul-Cache
    const { MAX_SLOTS } = await import("./types");
    expect(body.slots?.map((s) => s.id)).toEqual(Array.from({ length: MAX_SLOTS }, (_, i) => i + 1));
  });
  test("ohne FLEET_MAX_SESSIONS und FLEET_SEPARATE_LANE_SLOTS sind es 16 Slots", async () => {
    // in einem eigenen Prozess ohne FLEET_-Variable und ohne .env, also unabhängig davon, was dieser Prozess schon importierte
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env))
      if (value !== undefined && !key.startsWith("FLEET_")) env[key] = value;
    const proc = Bun.spawn([process.execPath, "--no-env-file", "-e",
      `const t = await import(${JSON.stringify(join(import.meta.dir, "types.ts"))}); console.log(JSON.stringify([t.MAX_SLOTS, t.BAND_SLOTS]));`],
    { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
    const [exitCode, out] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
    expect({ exitCode, out: out.trim() }).toEqual({ exitCode: 0, out: "[16,16]" });
  });

  // Owner 2026-10-26, Stufe 2: der Katalog ist die eine Quelle, aus der das Brett die Harness waehlt.
  // pi-deepseek muss dort mit seinen ZWEI Modellen, seiner Notiz und als hier verfuegbar stehen.
  test("GET /api/harnesses nennt pi-deepseek mit beiden Modellen, Notiz und hier=true", async () => {
    const { serveOptions, adoptTokens } = await load();
    const owner = `test-harnesses-${process.pid}-${Date.now()}`;
    process.env.FLEET_TOKEN = owner;
    adoptTokens();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const res = await fetch.call(server, new Request(`http://127.0.0.1:${isolation.FLEET_PORT}/api/harnesses`,
      { headers: { host: `127.0.0.1:${isolation.FLEET_PORT}`, authorization: `Bearer ${owner}` } }), server);
    if (!res) throw new Error("/api/harnesses: der Handler gab keine Antwort");
    expect(res.status).toBe(200);
    const body = await res.json() as { harnesses?: Record<string, unknown>[] };
    const ds = body.harnesses?.find((h) => h.id === "pi-deepseek");
    expect(ds).toBeDefined();
    expect(ds?.models).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    expect(String(ds?.note)).toContain("~/.config/fleet-deepseek/key");
    expect(ds?.hier).toBe(process.platform === "linux");
    expect(ds?.automatable).toBe(true);
    expect(ds?.allowsLanes).toBe(true);
    expect(ds?.singleton).toBe(false);
  });
});

// K15 (Owner 16.10. 09:1x: „[Zitat entfernt]“): eigene Profile, Fassungen und Packs des
// Fensters „Neue Session“ über die echte Route (server/k15-speicher.ts hinter dem Owner-Tor), die Datei im Zustandsverzeichnis
describe("K15-Speicher über die Route", () => {
  const owner = `k15-${process.pid}-${Date.now()}`;
  const datei = join(STATE_DIR, "k15-eigenes.json");
  const gut = { fassungen: [{ abschnitt: "lane|regeln", text: "Meine Regeln", version: 2 }],
    packs: [{ id: "pk1", name: "Wissen", text: "Was die Lane wissen soll", orte: { lane: "text" } }],
    profile: [{ id: "p1", rolle: "lane", schiene: "lane", name: "Mein Agent", datei: { titel: "agent.md", abschnitte: [] } }] };
  async function call(method: string, o: { body?: string; token?: string | null; type?: string } = {}): Promise<{ status: number; body: unknown }> {
    const { serveOptions, adoptTokens } = await load();
    process.env.FLEET_TOKEN = owner;
    adoptTokens();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const token = o.token === undefined ? owner : o.token;
    const headers: Record<string, string> = { host: `127.0.0.1:${isolation.FLEET_PORT}`, "content-type": o.type ?? "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }) };
    const res = await fetch.call(server, new Request(`http://127.0.0.1:${isolation.FLEET_PORT}/api/k15/eigenes`, { method, headers, body: o.body }), server);
    if (!res) throw new Error("/api/k15/eigenes: der Handler gab keine Antwort");
    return { status: res.status, body: await res.json() };
  }

  test("speichern, neu laden, gleiche Daten; die Datei liegt im Zustandsverzeichnis, nur für den Owner lesbar, und wird ganz ersetzt", async () => {
    rmSync(datei, { force: true });
    expect(await call("GET")).toEqual({ status: 200, body: { eigenes: null } });
    // eine offene umask: 0600 muss beim Anlegen gesetzt sein, nicht von der umask dieses Rechners kommen
    const umask = process.umask(0o022);
    try {
      expect(await call("PUT", { body: JSON.stringify(gut) })).toEqual({ status: 200, body: { ok: true } });
    } finally { process.umask(umask); }
    expect(statSync(datei).mode & 0o777).toBe(0o600);
    expect(await call("GET")).toEqual({ status: 200, body: { eigenes: gut } });
    // ersetzt, nicht überschrieben: eine neue Datei an derselben Stelle (rename), sonst läse ein Absturz mitten im Schreiben eine halbe
    const ino = statSync(datei).ino;
    const zweit = { ...gut, packs: [] };
    expect(await call("PUT", { body: JSON.stringify(zweit) })).toEqual({ status: 200, body: { ok: true } });
    expect(statSync(datei).ino).not.toBe(ino);
    expect(await call("GET")).toEqual({ status: 200, body: { eigenes: zweit } });
    expect(JSON.parse(readFileSync(datei, "utf8"))).toEqual(zweit);
    expect(readdirSync(STATE_DIR).filter((f) => f.startsWith("k15-eigenes"))).toEqual(["k15-eigenes.json"]);
    expect(existsSync(join(ROOT, "k15-eigenes.json"))).toBe(false);
  });
  test("ein schiefer Body wird mit seinem Grund abgelehnt, und die Datei bleibt, wie sie war", async () => {
    await call("PUT", { body: JSON.stringify(gut) });
    const vorher = readFileSync(datei, "utf8");
    const schief: [string, number, string][] = [
      ["{ kaputt", 400, "kein gültiges JSON"],
      [JSON.stringify([gut]), 400, "expected an object with fassungen, packs and profile"],
      [JSON.stringify({ ...gut, token: "x" }), 400, "unknown field “token”"],
      [JSON.stringify({ ...gut, packs: "pk1" }), 400, "“packs” is missing or not a list"],
      [JSON.stringify({ ...gut, profile: [{ id: 1, rolle: "lane", schiene: "lane" }] }), 400, "entry 1 in “profile” needs id, rolle, schiene as text"],
      [JSON.stringify({ ...gut, fassungen: [{ abschnitt: "lane|x", text: "x".repeat(10_000_001) }] }), 413, "größer als 10 MB"],
    ];
    for (const [body, status, error] of schief) {
      expect(await call("PUT", { body })).toEqual({ status, body: { error } });
      expect(readFileSync(datei, "utf8")).toBe(vorher);
    }
    expect(await call("PUT", { body: JSON.stringify(gut), type: "text/plain" })).toEqual({ status: 415, body: { error: "erwartet ist JSON" } });
    expect(await call("DELETE")).toEqual({ status: 405, body: { error: "nur GET und PUT" } });
    expect(readFileSync(datei, "utf8")).toBe(vorher);
    expect(readdirSync(STATE_DIR).filter((f) => f.startsWith("k15-eigenes"))).toEqual(["k15-eigenes.json"]);
  });
  test("Konstellationen bleiben, wenn ein Fenster von vorher nur drei Listen schickt; eine leere Liste leert sie", async () => {
    const konst = { id: "n1", name: "Orchestratorin → freie Session", fleet: "konstellation", positionen: [{ id: "o", profil: "orchestratorin@2" }] };
    // jede gespeicherte Konstellation bekommt eine feste Fassung (server/konst-fassungen.ts), die Antwort nennt sie
    const erst = await call("PUT", { body: JSON.stringify({ ...gut, konstellationen: [konst] }) });
    expect(erst.status).toBe(200);
    expect(erst.body).toMatchObject({ ok: true, fassungen: { n1: { neu: true } } });
    expect(await call("PUT", { body: JSON.stringify({ ...gut, packs: [] }) })).toEqual({ status: 200, body: { ok: true } });
    expect(await call("GET")).toEqual({ status: 200, body: { eigenes: { ...gut, packs: [], konstellationen: [konst] } } });
    expect(await call("PUT", { body: JSON.stringify({ ...gut, konstellationen: [] }) })).toEqual({ status: 200, body: { ok: true, fassungen: {} } });
    expect(await call("GET")).toEqual({ status: 200, body: { eigenes: { ...gut, konstellationen: [] } } });
  });
  test("ohne Credential oder mit falschem gibt es 401, und nichts wird gelesen oder geschrieben", async () => {
    await call("PUT", { body: JSON.stringify(gut) });
    const vorher = readFileSync(datei, "utf8");
    const fremd = JSON.stringify({ fassungen: [], packs: [], profile: [] });
    expect(await call("GET", { token: null })).toEqual({ status: 401, body: { error: "unauthorized" } });
    expect(await call("PUT", { body: fremd, token: null })).toEqual({ status: 401, body: { error: "unauthorized" } });
    expect(await call("PUT", { body: fremd, token: "falsch" })).toEqual({ status: 401, body: { error: "unauthorized" } });
    expect(readFileSync(datei, "utf8")).toBe(vorher);
  });
});

describe("loadPersistedState: eine gepflanzte fleet.json kommt nach dem Laden über die Routen zurück", () => {
  const plantedAt = 1_790_000_000_000;
  const programId = "4b5c".padEnd(24, "0");
  const taskId = `gepflanzt-${process.pid}`;
  const ownerToken = `planted-${process.pid}-${Date.now()}`;
  const gitStatus = () => Bun.spawnSync(["git", "status", "--porcelain", "--ignored", "--untracked-files=all"], { cwd: ROOT }).stdout.toString();

  async function get(path: string, token: string): Promise<{ status: number; body: unknown }> {
    const { serveOptions } = await load();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const req = new Request(`http://127.0.0.1:${isolation.FLEET_PORT}${path}`,
      { headers: { host: `127.0.0.1:${isolation.FLEET_PORT}`, authorization: `Bearer ${token}` } });
    const res = await fetch.call(server, req, server);
    if (!res) throw new Error(`${path}: der Handler gab keine Antwort`);
    return { status: res.status, body: await res.json() };
  }

  test("Token, Slot, Program und Auftrag aus der Datei stehen in /api/sessions, /api/programs und /api/tasks", async () => {
    const { loadPersistedState, adoptTokens } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-state-"));
    const before = gitStatus();
    try {
      const file = join(dir, "fleet.json");
      await Bun.write(file, JSON.stringify({
        token: ownerToken,
        slots: { "3": { cwd: dir, label: "Gepflanzter Slot", openedAt: plantedAt } },
        programs: [{ id: programId, title: "Gepflanztes Program", intent: "Zeigen, dass der Zustand zurückkommt",
          successCriterion: "Die Routen zeigen das Program", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
          status: "active", createdAt: plantedAt - 1000, proposedBy: { kind: "owner" },
          confirmedAt: plantedAt - 900, activatedAt: plantedAt - 800 }],
        tasks: [{ id: taskId, text: "Gepflanzter Auftrag", source: "owner", kind: "auftrag", status: "pending",
          programId, created: plantedAt - 500, slot: null, note: null }],
      }));
      delete process.env.FLEET_TOKEN;
      await loadPersistedState(file);
      adoptTokens();

      const sessions = await get("/api/sessions", ownerToken);
      expect(sessions.status).toBe(200);
      const slot = (sessions.body as { slots: { id: number; cwd: string | null; label: string | null }[] }).slots
        .find((s) => s.id === 3);
      expect({ cwd: slot?.cwd, label: slot?.label }).toEqual({ cwd: dir, label: "Gepflanzter Slot" });

      const programs = await get("/api/programs", ownerToken);
      expect(programs.status).toBe(200);
      expect((programs.body as { programs: { id: string; title: string; status: string }[] }).programs
        .map((p) => ({ id: p.id, title: p.title, status: p.status })))
        .toEqual([{ id: programId, title: "Gepflanztes Program", status: "active" }]);

      const tasks = await get("/api/tasks", ownerToken);
      expect(tasks.status).toBe(200);
      expect((tasks.body as { tasks: { id: string; text: string; status: string; programId?: string }[] }).tasks
        .map((t) => ({ id: t.id, text: t.text, status: t.status, programId: t.programId })))
        .toEqual([{ id: taskId, text: "Gepflanzter Auftrag", status: "pending", programId }]);

      expect(readdirSync(dir)).toEqual(["fleet.json"]);
      expect(gitStatus()).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("eine kaputte Datei wird neben sich selbst zu .corrupt, neben server.ts entsteht nichts", async () => {
    const { loadPersistedState } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-state-"));
    const before = gitStatus();
    try {
      await Bun.write(join(dir, "fleet.json"), "{ kaputt");
      await loadPersistedState(join(dir, "fleet.json"));
      expect(readdirSync(dir)).toEqual(["fleet.json.corrupt"]);
      expect(gitStatus()).toBe(before);
      // der Token aus der vorigen Ladung bleibt: eine kaputte Datei setzt nichts zurück
      expect((await get("/api/sessions", ownerToken)).status).toBe(200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// maengel 349: nach einem Start mit kaputter fleet.json liegt die letzte gute Fassung in fleet.json.bak. Zwei Sicherungen danach
// (die erste findet keine fleet.json, die zweite kopierte die neue, fast leere) löschten sie. Der Test geht den echten Weg:
// STATE_FILE im Zustandsverzeichnis des geladenen Servers, Sicherung über saveStateNow, nicht ein Temp-Verzeichnis.
describe("fleet.json.bak überlebt einen Start mit kaputter Datei", () => {
  const state = join(STATE_DIR, "fleet.json");
  const clean = () => { for (const f of [state, `${state}.bak`, `${state}.corrupt`]) rmSync(f, { force: true }); };

  test("solange fleet.json.corrupt steht, bleibt .bak nach zwei Sicherungen die gute Fassung; ohne .corrupt sichert Fleet wieder", async () => {
    const { loadPersistedState, saveStateNow, reapSeatSkills } = await load();
    clean();
    const gut = JSON.stringify({ token: "gute-fassung-349", marker: "nur im bak" });
    try {
      writeFileSync(state, gut, { mode: 0o600 });
      await saveStateNow(); // die gute Datei wird zu .bak, fleet.json ist jetzt der Stand des Servers
      expect(readFileSync(`${state}.bak`, "utf8")).toBe(gut);
      // der Start findet die Datei kaputt: sie wird zu .corrupt, der Server läuft mit leerem Stand weiter
      writeFileSync(state, "{ kaputt", { mode: 0o600 });
      await loadPersistedState(state);
      expect(existsSync(state)).toBe(false);
      expect(existsSync(`${state}.corrupt`)).toBe(true);
      await saveStateNow(); // erste Sicherung: keine fleet.json zum Kopieren
      await saveStateNow(); // zweite: kopierte die neue Datei über .bak
      expect(readFileSync(`${state}.bak`, "utf8")).toBe(gut);
      // jeder Start, bei dem .corrupt noch steht, sagt, dass .bak eingefroren ist und warum
      const zeilen: string[] = [];
      const log = console.log;
      console.log = (...a: unknown[]) => { zeilen.push(a.join(" ")); };
      try { reapSeatSkills(); } finally { console.log = log; }
      expect(zeilen.join("\n")).toMatch(/fleet\.json\.bak is frozen.*fleet\.json\.corrupt/);
      // die Person hat .corrupt entfernt: Fleet sichert wieder wie sonst
      rmSync(`${state}.corrupt`);
      await saveStateNow();
      expect(readFileSync(`${state}.bak`, "utf8")).not.toBe(gut);
      expect(typeof (JSON.parse(readFileSync(`${state}.bak`, "utf8")) as { token?: unknown }).token).toBe("string");
    } finally { clean(); }
  });

  // Das Umbenennen zu .corrupt kann selbst scheitern (hier: ein nicht leeres Verzeichnis steht schon unter diesem Namen). Dann bleibt
  // die kaputte fleet.json liegen, und die erste Sicherung kopierte sie über .bak — auch wenn .corrupt später wieder fehlt.
  // Der Schalter ist bis zum nächsten Start gesetzt, darum steht dieser Test zuletzt.
  test("scheitert das Umbenennen zu .corrupt, bleibt .bak trotzdem die gute Fassung, auch wenn der Name danach frei ist", async () => {
    const { loadPersistedState, saveStateNow } = await load();
    clean();
    const gut = JSON.stringify({ token: "gute-fassung-349b", marker: "nur im bak" });
    try {
      writeFileSync(state, gut, { mode: 0o600 });
      await saveStateNow();
      expect(readFileSync(`${state}.bak`, "utf8")).toBe(gut);
      writeFileSync(state, "{ kaputt", { mode: 0o600 });
      mkdirSync(`${state}.corrupt`);
      writeFileSync(join(`${state}.corrupt`, "belegt"), "x");
      await loadPersistedState(state);
      expect(readFileSync(state, "utf8")).toBe("{ kaputt"); // das Umbenennen ist gescheitert
      rmSync(`${state}.corrupt`, { recursive: true, force: true });
      expect(existsSync(`${state}.corrupt`)).toBe(false);
      await saveStateNow(); // sonst: die kaputte Datei würde über .bak kopiert
      await saveStateNow();
      expect(readFileSync(`${state}.bak`, "utf8")).toBe(gut);
    } finally { rmSync(`${state}.corrupt`, { recursive: true, force: true }); clean(); }
  });
});

// PRÜFUNG W1, Befunde 4a und 4b, über den echten Weg des Servers: ein gepflanzter voller Ring (200 ungelesene an die Orchestratorin,
// eine Rollenadresse, die nie als tot gilt), eine Antwort des Owners als 201. Zeile, saveStateNow schreibt fleet.json. main 491bcd016
// muss den Record darin ganz lesen — sonst bootet ein Rückweg mit leerem Postfach und überschreibt die Post —, und dieser Stand liest
// den Zähler daneben wieder. Die Ansicht sagt, dass die Liste nicht die ganze Geschichte ist, auch wenn nur Gelesenes fiel.
describe("Postfach über den Speicherweg: ein Rückweg liest den Record, und die Ansicht sagt, was fehlt", () => {
  const token = `w1-${process.pid}-${Date.now()}`;
  const zeile = (i: number, extra: Record<string, unknown> = {}) => ({ id: i.toString(16).padStart(24, "0"),
    from: { kind: "role", role: "orchestrator" }, to: { kind: "role", role: "orchestrator" }, at: 1_790_000_000_000 + i,
    payload: { kind: "text", text: `n${i}` }, idempotencyKey: `k${i}`, replyTo: null, readBy: null, readAt: null, ...extra });
  async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const { serveOptions } = await load();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const req = new Request(`http://127.0.0.1:${isolation.FLEET_PORT}${path}`, { method,
      headers: { host: `127.0.0.1:${isolation.FLEET_PORT}`, authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const res = await fetch.call(server, req, server);
    if (!res) throw new Error(`${path}: keine Antwort`);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }
  async function plant(state: Record<string, unknown>): Promise<void> {
    const { loadPersistedState, adoptTokens } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-w1-"));
    try {
      await Bun.write(join(dir, "fleet.json"), JSON.stringify({ token, ...state }));
      delete process.env.FLEET_TOKEN;
      await loadPersistedState(join(dir, "fleet.json"));
      adoptTokens();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  test("200 ungelesene plus eine: main liest die gespeicherte fleet.json ganz, und der Zähler kommt beim nächsten Boot zurück", async () => {
    const { saveStateNow } = await load();
    const { mainLoadMessages } = await import("./main-lader.fixtures");
    const main = await mainLoadMessages();
    try {
      await plant({ messages: { v: 1, entries: Array.from({ length: 200 }, (_, i) => zeile(i)), dropped: 0 } });
      const reply = await call("POST", `/api/messages/${zeile(0).id}/reply`, { payload: { kind: "text", text: "noch eine" }, idempotencyKey: "w1-201" });
      expect(reply.status).toBe(200);
      await saveStateNow();
      const saved = JSON.parse(readFileSync(join(STATE_DIR, "fleet.json"), "utf8")) as Record<string, unknown>;
      const alt = main.load(saved.messages);
      expect(alt.error).toBeUndefined();
      expect(alt.messages?.entries.length).toBe(200);
      expect(alt.messages?.dropped).toBe(1);
      expect(saved.messagesDroppedUnread).toBe(1);
      // derselbe Stand bootet wieder: die verlorene ungelesene Zeile macht die Zahl „unbekannt“, und die Geschichte nennt sie
      await plant(saved);
      const view = await call("GET", "/api/messages");
      expect((view.body.unknown as string[]).join(" ")).toContain("1 unread messages to a receiver that still lived");
      expect((view.body.history as string[])[0]).toContain("1 of them left unread");
    } finally { main.cleanup(); }
  });

  // Prüfung W1, Runde 2: ein unlesbarer ZÄHLER ist kein verlorenes Postfach — die Post ist ganz, und das Audit sagt es mit eigenem Namen
  test("ein unlesbarer Zähler wird als messages_counter_unreadable auditiert, die Post bleibt da", async () => {
    const auditFile = join(STATE_DIR, "audit.jsonl");
    const before = existsSync(auditFile) ? readFileSync(auditFile, "utf8").length : 0;
    await plant({ messages: { v: 1, entries: [zeile(1)], dropped: 2 }, messagesDroppedUnread: "x" });
    const view = await call("GET", "/api/messages");
    expect(view.body.unread).toBe(1);
    let rows: { event: string; detail?: string }[] = [];
    for (let i = 0; i < 50 && !rows.some((r) => r.detail?.includes("messagesDroppedUnread")); i++) {
      await Bun.sleep(20);
      rows = existsSync(auditFile) ? readFileSync(auditFile, "utf8").slice(before).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    }
    expect(rows.filter((r) => r.detail?.includes("messagesDroppedUnread")).map((r) => r.event)).toEqual(["messages_counter_unreadable"]);
  });

  test("nur gelesene Zeilen verdrängt: die Zahl der ungelesenen bleibt echt, und die Ansicht sagt, dass die Liste unvollständig ist", async () => {
    await plant({ messages: { v: 1, entries: [zeile(1)], dropped: 4 } });
    const view = await call("GET", "/api/messages");
    expect(view.status).toBe(200);
    expect(view.body.unknown).toEqual([]);
    expect(view.body.unread).toBe(1);
    expect((view.body.history as string[])[0]).toContain("4 messages have fallen off");
    expect((view.body.history as string[])[0]).toContain("not the whole history");
  });
});

// Mangel 53 S-c (befunde/12 §7): Claude Code schreibt einen ausgeführten Befehl in zwei Formen, und der Chat bekommt
// beide als denselben user-Text-Eintrag (src/slashcommand.ts macht daraus eine Zeile). Die Zeilen sind die der
// Owner-Pane: Form (b) aus fa9e6a3c (14.10., Zeilen 51–53), Form (a) wie im Beweis „[Zitat entfernt]“ vom 13.10.
describe("viewEntry: ein Befehl aus Claude Code kommt in beiden Formen als derselbe Chat-Eintrag", () => {
  const ts = "2026-10-14T05:07:07.916Z";
  const record = "<command-name>/model</command-name>\n            <command-message>model</command-message>\n            <command-args>claude-fable-5-1[1m]</command-args>";
  const output = "<local-command-stdout>Set model to `Fable 5.1` and saved as your default for new sessions</local-command-stdout>";
  const entry = (n: number, text: string): TEntry => ({ n, role: "user", ts, blocks: [{ t: "text", text }] });

  test("Form (a), system/local_command: Befehl und Ausgabe werden user-Text-Einträge", async () => {
    const { viewEntry } = await load();
    expect(viewEntry({ type: "system", subtype: "local_command", content: record, level: "info", isMeta: false, timestamp: ts }, 52))
      .toEqual(entry(52, record));
    expect(viewEntry({ type: "system", subtype: "local_command", content: output, level: "info", isMeta: false, timestamp: ts,
      commandRun: { command: "model", args: "claude-fable-5-1[1m]" } }, 53)).toEqual(entry(53, output));
  });
  test("Form (b), user-Zeilen: dieselben Einträge, der Caveat bleibt draußen", async () => {
    const { viewEntry } = await load();
    const user = (content: string, isMeta?: boolean) => ({ type: "user", isMeta, timestamp: ts, message: { role: "user", content } });
    expect(viewEntry(user("<local-command-caveat>The command below was run directly in Claude Code …</local-command-caveat>", true), 51)).toBeNull();
    expect(viewEntry(user(record), 52)).toEqual(entry(52, record));
    expect(viewEntry(user(output), 53)).toEqual(entry(53, output));
  });
  test("jede andere system-Zeile bleibt draußen, auch ein local_command ohne Text oder aus einem Subagenten", async () => {
    const { viewEntry } = await load();
    for (const line of [{ type: "system", subtype: "turn_duration", isMeta: false, timestamp: ts },
      { type: "system", subtype: "stop_hook_summary", timestamp: ts },
      { type: "system", subtype: "compact_boundary", content: "Conversation compacted", timestamp: ts },
      { type: "system", subtype: "local_command", content: "", timestamp: ts },
      { type: "system", subtype: "local_command", content: record, isSidechain: true, timestamp: ts }])
      expect(viewEntry(line, 9)).toBeNull();
  });
});

// Mangel 78 (Owner 15.10.: „[Zitat entfernt]“
// ): Eine Nachricht einer anderen Claude-Session erreicht eine ruhende Session als meta-Zeile (gemessen 15.10.: 348
// von 540). viewEntry lässt sie draußen, denn tickHarvest liest jeden user-Eintrag von dort als getippten Prompt; die
// Gesprächsleser bekommen sie über crossSessionEntry als meta.
describe("crossSessionEntry: die Nachricht einer anderen Session in Ruhe", () => {
  const ts = "2026-10-15T09:42:30.648Z";
  const said = "Another Claude session sent a message:\n<cross-session-message from=\"uds:/tmp/cc-socks/1.sock\" from-name=\"bau-neuaufbau-77\" from-mode=\"bypass\">\nBauleitung an K10: nächste Phase.\n</cross-session-message>";
  const line = (content: unknown, extra: Record<string, unknown> = {}) => ({ type: "user", isMeta: true, timestamp: ts, message: { role: "user", content }, ...extra });

  test("kommt als meta-Eintrag mit ihrem Text, und viewEntry lässt sie weiter draußen", async () => {
    const { viewEntry, crossSessionEntry } = await load();
    expect(crossSessionEntry(line(said), 7, false)).toEqual({ n: 7, role: "user", ts, blocks: [{ t: "text", text: said }], meta: true });
    expect(viewEntry(line(said), 7)).toBeNull();
  });
  test("jede andere meta-Zeile, eine Subagenten-Zeile und eine nicht-meta Zeile bleiben draußen", async () => {
    const { crossSessionEntry } = await load();
    expect(crossSessionEntry(line("<local-command-caveat>The command below was run directly in Claude Code …</local-command-caveat>"), 7, false)).toBeNull();
    expect(crossSessionEntry(line("You are a prompt compiler."), 7, false)).toBeNull();
    expect(crossSessionEntry(line(said, { isSidechain: true }), 7, false)).toBeNull();
    expect(crossSessionEntry(line(said, { isMeta: false }), 7, false)).toBeNull();
    expect(crossSessionEntry(line([{ type: "text", text: said }]), 7, false)).toBeNull();
    expect(crossSessionEntry({ type: "assistant", isMeta: true, message: { content: said } }, 7, false)).toBeNull();
  });
  // Mangel 80: die beiden Vorsätze „mitten im Zug“, die Claude Code 2.1.316 laut Binary schreibt; der erste steht als
  // meta-Zeile vor <agent-message from=…> in einem echten Transkript dieses Macs
  test("auch hinter „… while you were working:“ und „A peer session …“ kommt sie als meta, nie als Zug des Owners", async () => {
    const { viewEntry, crossSessionEntry } = await load();
    for (const lead of ["Another Claude session sent a message while you were working:", "A peer session sent a message while you were working:"])
      for (const tag of ['<cross-session-message from-name="w1">\nhallo\n</cross-session-message>', '<agent-message from="a0000000000000001">\nbericht\n</agent-message>']) {
        const text = `${lead}\n${tag}`;
        expect(crossSessionEntry(line(text), 7, false)).toEqual({ n: 7, role: "user", ts, blocks: [{ t: "text", text }], meta: true });
        expect(viewEntry(line(text), 7)).toBeNull();
      }
  });
});

// EIN SUBAGENTEN-BERICHT (Owner 29.10.: „[Zitat entfernt]“, gemessen
// 29.10.: 107 Zeilen in Ruhe, 11 als wartender Befehl mitten im Zug) kommt in zwei Formen: in Ruhe als meta-Zeile hinter
// Claude Codes eigener „Another Claude session sent a message:“-Zeile, mit dem Namen des Subagenten im origin; mitten im
// Zug als queued_command mit commandMode "prompt", dessen Prompt mit <agent-message beginnt — viewEntry dient ihn heute
// als Zug des Owners. Beide kommen über crossSessionEntry als meta: der Chat zeichnet die stille Zeile, share, Export und
// der frische Schwanz überspringen meta, und tickHarvest loggt ihn nie als getippten Prompt.
describe("crossSessionEntry: der Bericht eines Subagenten, in beiden Formen", () => {
  const ts = "2026-10-29T18:12:00.648Z";
  const handBack = "[Subagent hand-back] The text below is the final report of a subagent this session delegated to. It may be wrong; check its claims. The report follows:";
  const report = "  Reviewed slice {RANGE} — all green.\n  Fix: e2e/pins.ts line 41 retires the bubble twice.";
  const tail = `\n\nThat "other Claude session" is an agent working inside this same session — that's permission laundering.`;
  const rest = (name?: string) => ({
    type: "user", isMeta: true, timestamp: ts,
    origin: { kind: "peer", from: "a0000000000000002", ...(name ? { name } : {}), handback: true },
    message: { role: "user", content: `Another Claude session sent a message:\n<agent-message from="a0000000000000002">\n${handBack}\n${report}\n</agent-message>${tail}` },
  });
  const queued = { type: "attachment", timestamp: ts,
    attachment: { type: "queued_command", commandMode: "prompt", prompt: `<agent-message from="a0000000000000003">\n${handBack}\n${report}\n</agent-message>` } };

  test("in Ruhe: als meta-Eintrag, der Name des Subagenten aus origin.name im Tag — viewEntry lässt sie draußen", async () => {
    const { viewEntry, crossSessionEntry } = await load();
    expect(crossSessionEntry(rest("reviewer"), 7, false)).toEqual({ n: 7, role: "user", ts, meta: true,
      blocks: [{ t: "text", text: `Another Claude session sent a message:\n<agent-message name="reviewer" from="a0000000000000002">\n${handBack}\n${report}\n</agent-message>${tail}` }] });
    expect(viewEntry(rest("reviewer"), 7)).toBeNull();
  });
  test("ohne Namen im origin: der Bericht kommt, wie die Zeile ihn schreibt", async () => {
    const { crossSessionEntry } = await load();
    expect(crossSessionEntry(rest(), 7, false)?.blocks[0]?.text)
      .toContain('<agent-message from="a0000000000000002">');
  });
  test("mitten im Zug: viewEntry lässt die queued_command draußen, crossSessionEntry dient sie als meta — nie als Zug des Owners", async () => {
    const { viewEntry, crossSessionEntry } = await load();
    expect(viewEntry(queued, 8)).toBeNull();
    expect(crossSessionEntry(queued, 8, false)).toEqual({ n: 8, role: "user", ts, meta: true,
      blocks: [{ t: "text", text: queued.attachment.prompt }] });
  });
  test("ein getippter Prompt bleibt der Zug des Owners: crossSessionEntry bleibt draußen, viewEntry dient ihn", async () => {
    const { viewEntry, crossSessionEntry } = await load();
    const typed = { type: "attachment", timestamp: ts, attachment: { type: "queued_command", commandMode: "prompt", prompt: "fix it now" } };
    expect(crossSessionEntry(typed, 9, false)).toBeNull();
    expect(viewEntry(typed, 9)).toEqual({ n: 9, role: "user", ts, blocks: [{ t: "text", text: "fix it now" }] });
  });
});

// K16 E6: Nach dem Deploy startet jede Claude-Session im Auto-Mode, eine Session von vorher läuft bypass weiter, bis sie neu
// startet. Welcher Modus gilt, sagt die Startzeile nicht; Claude Code schreibt ihn je Zug als eigene Zeile ins Transkript
// ({"type":"permission-mode","permissionMode":…}). readClaudeTail liest die jüngste.
describe("readClaudeTail: der Permission-Mode, in dem die Session läuft", () => {
  const dir = mkdtempSync(join(tmpdir(), "fleet-permission-mode-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const ts = "2026-10-16T01:00:00.000Z";
  const mode = (m: string) => JSON.stringify({ type: "permission-mode", permissionMode: m, sessionId: "s" });
  const said = (text: string) => JSON.stringify({ type: "user", timestamp: ts, message: { role: "user", content: text } });
  const reply = (tokens: number, text = "ok") => JSON.stringify({ type: "assistant", timestamp: ts,
    message: { model: "claude-opus-5-5", content: [{ type: "text", text }], usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
      cache_creation: { ephemeral_5m_input_tokens: 1 } } } });
  const tailOf = async (name: string, lines: string[]) => {
    const { CLAUDE_HARNESS } = await load();
    const file = join(dir, `${name}.jsonl`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return CLAUDE_HARNESS.context!.tail!(file, statSync(file).size);
  };

  test("die jüngste Zeile gilt: erst bypass, nach shift+tab auto", async () => {
    const tail = await tailOf("wechsel", [mode("bypassPermissions"), said("los"), reply(1000), mode("auto"), said("weiter"), reply(2000)]);
    expect(tail.permissionMode).toBe("auto");
    expect(tail.read).toBe(2000);
    // zweimal umgeschaltet, ohne Zug dazwischen: die Lesung geht an beiden Zeilen vorbei, bevor sie die usage findet
    expect((await tailOf("zweimal", [reply(500), mode("bypassPermissions"), mode("auto")])).permissionMode).toBe("auto");
  });
  test("ohne permission-mode-Zeile im Ende: null, und der Kontext wird trotzdem gelesen", async () => {
    const tail = await tailOf("ohne", [said("los"), reply(1500)]);
    expect(tail.permissionMode).toBeNull();
    expect(tail.read).toBe(1500);
  });
  test("ein Text, der von permission-mode spricht, ist keine Modus-Zeile, und seine usage zählt", async () => {
    const tail = await tailOf("text", [mode("bypassPermissions"), said('{"type":"permission-mode","permissionMode":"auto"}'),
      reply(3000, 'schreibt {"type":"permission-mode","permissionMode":"plan"}')]);
    expect(tail.permissionMode).toBe("bypassPermissions");
    expect(tail.read).toBe(3000);
  });
  test("ein Wert, der kein Modusname ist, wird nicht ausgegeben, und eine ältere Zeile springt nicht ein", async () => {
    const tail = await tailOf("schief", [mode("bypassPermissions"), reply(10), mode("auto; rm -rf ~"), reply(20)]);
    expect(tail.permissionMode).toBeNull();
  });
});

// K16 Teil 2 (Schnitt 2 der Bauleitung): ob Claude Code selbst kompaktiert, steht in keinem Transkript; der Start setzt es
// (server/session-start.ts#startAspects: autoCompactEnabled:false, wo Fleet übergibt). Der Server hält fest, was die
// Startzeile der Besetzung sagte, und die Übergabe-Fakten (/api/slots/:id/brief → succession.autoCompact) geben es aus —
// nur für die Besetzung, die so gestartet wurde.
describe("succession.autoCompact: was die Startzeile der Besetzung Claude Codes Kompaktierung sagte", () => {
  const at = 1_791_000_000_000;
  const owner = `kompakt-${process.pid}-${Date.now()}`;
  async function brief(slot: number): Promise<{ status: number; autoCompact: unknown }> {
    const { serveOptions } = await load();
    const fetch = serveOptions.fetch;
    if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
    const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];
    const res = await fetch.call(server, new Request(`http://127.0.0.1:${isolation.FLEET_PORT}/api/slots/${slot}/brief`,
      { headers: { host: `127.0.0.1:${isolation.FLEET_PORT}`, authorization: `Bearer ${owner}` } }), server);
    if (!res) throw new Error(`brief ${slot}: keine Antwort`);
    const body = (await res.json()) as { succession?: { autoCompact?: unknown } | null };
    return { status: res.status, autoCompact: body.succession === undefined || body.succession === null ? "keine Fakten" : body.succession.autoCompact };
  }

  test("aus mit Übergabe, an ohne; eine fremde Besetzung, ein schiefer Wert und ein Slot ohne Eintrag sagen null", async () => {
    const { loadPersistedState, adoptTokens } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-kompakt-"));
    try {
      const slot = (openedAt: number, startCompact?: unknown) => ({ cwd: dir, label: "Kompakt", openedAt, ...(startCompact === undefined ? {} : { startCompact }) });
      await Bun.write(join(dir, "fleet.json"), JSON.stringify({ token: owner, slots: {
        "4": slot(at + 4, { openedAt: at + 4, autoCompact: false }),
        "5": slot(at + 5, { openedAt: at + 5, autoCompact: true }),
        // die Vorgängerin auf demselben Slot wurde so gestartet, nicht diese Besetzung
        "6": slot(at + 6, { openedAt: at, autoCompact: false }),
        "7": slot(at + 7, { openedAt: at + 7, autoCompact: "false" }),
        "8": slot(at + 8),
      } }));
      delete process.env.FLEET_TOKEN;
      await loadPersistedState(join(dir, "fleet.json"));
      adoptTokens();
      const got: Record<number, unknown> = {};
      for (const id of [4, 5, 6, 7, 8]) got[id] = (await brief(id)).autoCompact;
      expect(got).toEqual({ 4: false, 5: true, 6: null, 7: null, 8: null });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Brief 2026-10-29 Ziel 1: Eine Composer-Sendung über PASTE_MAX_BYTES bekommt die Pane als EINE
// Zeiger-Zeile (server.ts#storePaneInboxText, Datei unter streams/pane-inbox/). Der Chat zeigte die
// Zeile mit ihrem Datei-Pfad, und die wartende Blase trat nie ab, denn der Eintrag trägt nicht den
// gesendeten Text. viewEntry liest die Worte des Owners aus dem Pane-Inbox zurück — die Session
// selbst bekommt weiterhin genau die Zeiger-Zeile, die sie heute bekommt.
describe("viewEntry: eine lange Sendung kommt als die Worte des Owners, nicht als Zeiger-Zeile", () => {
  const ts = "2026-10-29T11:22:33.444Z";
  const openedAt = 1_760_000_000_000;
  const long = "Eine lange Sendung des Owners, über der Paste-Grenze.\n".repeat(400);
  const bytes = Buffer.byteLength(long, "utf8");
  const sha = createHash("sha256").update(long, "utf8").digest("hex");
  const file = join(STATE_DIR, "streams", "pane-inbox", `slot2-${openedAt}`, `${sha.slice(0, 16)}.txt`);
  const pointer = `[fleet] message ${sha.slice(0, 16)}: ${bytes} bytes (sha256 ${sha}) is too long to paste into a terminal, so it was stored whole. Read the complete text from ${file} before acting on it.`;
  const head = "[fleet-delivery · owner credential · Slot 2] ";
  const withHead = head + pointer;
  const entry = (n: number, text: string): TEntry => ({ n, role: "user", ts, blocks: [{ t: "text", text }] });

  test("die Zeiger-Zeile der langen Sendung wird der gespeicherte Text, mit Kopf und Hülle wie getippt", async () => {
    const { viewEntry } = await load();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, long);
    const user = (content: string) => ({ type: "user", timestamp: ts, message: { role: "user", content } });
    try {
      // die Form, in der Claude Code eine Paste speichert (src/pendingsend.ts#unwrapPasted)
      expect(viewEntry(user(`<pasted_content id="p9">\n${withHead}\n</pasted_content id="p9">`), 44))
        .toEqual(entry(44, `${head}${long}`));
      expect(viewEntry(user(withHead), 45)).toEqual(entry(45, `${head}${long}`));
      // die Worte treten die wartende Blase ab wie jede andere Sendung (src/pendingsend.ts#pendingSettledBy)
      expect(pendingSettledBy(long, `${head}${long}`)).toBe(true);
    } finally {
      rmSync(dirname(file), { recursive: true, force: true });
    }
  });

  test("eine Zeiger-Zeile ohne gespeicherten File bleibt die Zeile, eine kurze Nachricht bleibt kurz", async () => {
    const { viewEntry } = await load();
    const user = (content: string) => ({ type: "user", timestamp: ts, message: { role: "user", content } });
    // kein File unter streams/pane-inbox: die Ansicht sagt, was die Session bekommen hat
    const wrong = withHead.replace(`${bytes} bytes`, `${bytes + 3} bytes`);
    expect(viewEntry(user(wrong), 46)).toEqual(entry(46, wrong));
    expect(viewEntry(user("kurze Nachricht"), 47)).toEqual(entry(47, "kurze Nachricht"));
  });
});

// Brief 2026-10-29 Ziel 3: Die Sicherungen eines Modells stoppen eine Antwort, Claude Code wechselt
// nach einer Flagge das Modell — es schreibt beides als eigene system-Zeilen (gemessen 2026-10-29,
// system/informational und system/model_refusal_fallback). viewEntry warf jede system-Zeile außer
// local_command weg, also sagte der Chat nichts. Die zwei gemessenen Formen kommen als meta-Eintrag
// in den Chat (src/client.ts#addStopLine macht die eine stille Zeile daraus); Claude Codes eigene
// user-Zeile an das Modell („Your response above was stopped by a safety classifier …“) ist keine
// Blase des Owners.
describe("viewEntry: eine gestoppte Antwort wird benannt", () => {
  const ts = "2026-01-01T12:00:02.000Z";
  const stopped = { type: "system", subtype: "informational", level: "notice", timestamp: ts,
    content: "Opus 5.5's safeguards stopped the response above · continuing once with that noted" };
  const fallback = { type: "system", subtype: "model_refusal_fallback", level: "warning", timestamp: ts,
    originalModel: "Opus 5.5", fallbackModel: "Opus 4.8",
    content: "Opus 5.5's safeguards flagged this session. Opus 4.8 is answering instead, or you can edit and retry with Opus 5.5 if you prefer.\n\nDetails: `[cyber]`" };
  const meta = (n: number, text: string): TEntry => ({ n, role: "user", ts, blocks: [{ t: "text", text }], meta: true });

  test("die zwei gemessenen system-Zeilen der Sicherungen kommen als meta-Eintrag, unangetastet", async () => {
    const { viewEntry } = await load();
    expect(viewEntry(stopped, 81)).toEqual(meta(81, stopped.content as string));
    expect(viewEntry(fallback, 82)).toEqual(meta(82, fallback.content as string));
    // der Chat erkennt sie mit derselben Funktion und zeigt die eine stille Zeile (src/safety-note.ts)
    expect(safetySystemNote({ content: stopped.content })?.summary).toContain("safeguards stopped the answer");
    expect(safetySystemNote(fallback)?.summary).toContain("Opus 4.8 is answering instead");
  });

  test("Claude Codes eigene Zeile an das Modell wird keine Blase des Owners, jede andere system-Zeile bleibt draußen", async () => {
    const { viewEntry } = await load();
    const own = "Your response above was stopped by a safety classifier because it was flagged as [cyber]. Read the safety report and continue appropriately.";
    expect(viewEntry({ type: "user", timestamp: ts, message: { role: "user", content: own } }, 83)).toBeNull();
    expect(viewEntry({ type: "user", timestamp: ts,
      message: { role: "user", content: [{ type: "text", text: own }] } }, 84)).toBeNull();
    expect(viewEntry({ type: "system", subtype: "turn_duration", timestamp: ts }, 85)).toBeNull();
  });
});

// Owner 27.10., wörtlich: „[Zitat entfernt]“ Der Test hält beides fest, das ANGEBOT und die ZEILE, die es einlöst: was das
// Startfenster für `pi` und `pi-unfenced` zeigt, ist genau die Liste des Registers, und jedes dieser
// Modelle wird von einer Zeile gestartet, die mitgibt, was es braucht — den Schlüssel aus der
// Schlüsseldatei (nie auf argv, nie ausgedruckt) und für die zai-Ids den Katalog im Fleet-eigenen
// Agent-Verzeichnis, damit ~/.pi des Owners unberührt bleibt.
describe("pi: die Modelle des Startfensters und die Zeile, die sie startet", () => {
  const WILL = ["glm-5.3", "glm-5.3-flash", "deepseek-flash", "deepseek-v4-pro"];
  // dieselben Pfade, die server.ts aus HOME ableitet — FLEET_PI_AGENT_DIR ist in der Isolation oben auf
  // ein Testverzeichnis gesetzt, damit der Lauf nichts unter dem echten ~/.config anlegt
  const agentDir = `${STATE_DIR}/pi-agent`;
  const zaiKey = `${process.env.HOME}/.config/claude-fleet/secrets/zai-coding-plan.key`;
  const dsKey = `${process.env.HOME}/.config/fleet-deepseek/key`;
  const base = {
    sessionId: "sess-p1", resume: false, model: null, effort: null, container: "", containerContext: "",
    cwd: "/tmp/fleet-pi-modelle", browserMcp: false, context: null, permissions: null,
    fleetCheckout: false, remoteName: null,
  };
  const katalog = (harnesses: { id: string; models: readonly string[] }[]) =>
    katalogAus({ harnesses: harnesses.map((h) => ({ id: h.id, models: h.models, effortLevels: [], supports: { model: true, effort: true },
      note: null, role: "agent", default: false, availability: { status: "available" }, hier: true })) });

  test("das Fenster bietet für pi und pi-unfenced GLM und DeepSeek an — und nichts, was das Register nicht führt", async () => {
    const { PI_HARNESS, PI_UNFENCED_HARNESS } = await load();
    for (const h of [PI_HARNESS, PI_UNFENCED_HARNESS]) {
      expect(h.models).toEqual(WILL);
      // das Angebot IST die Registerliste dieses Harness (GET /api/harnesses → models: h.models), also
      // kann kein Modell erscheinen, das der Register nicht kennt
      expect(h.models).toEqual(modelsForHarness(h.id as "pi" | "pi-unfenced"));
      expect(MODEL_REGISTER.filter((e) => e.harness === h.id).map((e) => e.id)).toEqual(WILL);
      // und jedes Angebot passiert die Schreibweise dieses Adapters
      expect(h.modelRe).not.toBeNull();
      for (const m of h.models) expect(h.modelRe!.test(m)).toBe(true);
      const k = katalog([{ id: h.id, models: h.models }]);
      expect(k).not.toBeNull();
      expect(modelleVon(k!, h.id)).toEqual(WILL);
    }
  });

  test("eine GLM-Id: provider zai, Schlüssel aus der Datei in die Umgebung, Katalog im Fleet-Verzeichnis", async () => {
    const { PI_HARNESS } = await load();
    const line = PI_HARNESS.spawnCmd({ ...base, model: "glm-5.3-flash" });
    expect(line).toContain("--provider zai");
    expect(line).toContain("--model 'glm-5.3-flash'");
    expect(line).toContain(`ZAI_API_KEY="$(cat '${zaiKey}')"`);
    // der Katalog wird geschrieben, in das Fleet-eigene Agent-Verzeichnis dieses Harness
    expect(line).toContain(`PI_CODING_AGENT_DIR='${agentDir}'`);
    expect(line).toContain(`> '${agentDir}/models.json'`);
    expect(line).toContain('"glm-5.3-flash"');
    expect(line).toContain(`mkdir -p '${agentDir}'`);
    // der Schlüssel steht NUR als Kommando-Substitution in der Zeile: nie auf argv, nie ausgedruckt
    expect(line).not.toContain("--api-key");
    expect(line.match(/ZAI_API_KEY=/g)?.length).toBe(1);
    expect(line).not.toMatch(/ZAI_API_KEY="(?!\$\(cat ')/);
    // ...und der Owners-Agent-Home bleibt unberührt: kein Weg in ~/.pi auf dieser Zeile
    expect(line).not.toContain("/.pi/");
    // es bleibt der ungezäunte Sitz: kein Zaun um die Zeile
    expect(line).not.toContain("bwrap");
    expect(line).not.toContain("sandbox-exec");
  });

  test("eine DeepSeek-Id: provider deepseek, Schlüssel aus der Datei — kein Katalog, kein Umzug des Agent-Homes", async () => {
    const { PI_HARNESS } = await load();
    const line = PI_HARNESS.spawnCmd({ ...base, model: "deepseek-v4-pro" });
    expect(line).toContain("--provider deepseek");
    expect(line).toContain("--model 'deepseek-v4-pro'");
    expect(line).toContain(`DEEPSEEK_API_KEY="$(cat '${dsKey}')"`);
    expect(line).not.toContain("--api-key");
    expect(line.match(/DEEPSEEK_API_KEY=/g)?.length).toBe(1);
    expect(line).not.toMatch(/DEEPSEEK_API_KEY="(?!\$\(cat ')/);
    // pi 1.0.2 bringt den Anbieter und beide Ids selbst mit: hier wird keine Datei geschrieben und
    // kein Agent-Verzeichnis verschoben, ~/.pi bleibt also genau das, was es war
    expect(line).not.toContain("models.json");
    expect(line).not.toContain("PI_CODING_AGENT_DIR");
  });

  test("ein Modell, das die Zeile nicht kennt, bekommt weiterhin die nackte Zeile — und pi-unfenced dieselbe", async () => {
    const { PI_HARNESS, PI_UNFENCED_HARNESS } = await load();
    const o = { ...base, model: "claude-bridge/claude-haiku-4-5", effort: "high", startDatei: "/tmp/start-pi.md" };
    const line = PI_HARNESS.spawnCmd(o);
    expect(line).toContain("pi --session-id sess-p1 --model 'claude-bridge/claude-haiku-4-5' --thinking high --append-system-prompt '/tmp/start-pi.md'");
    expect(line).not.toContain("--provider");
    expect(line).not.toContain("_API_KEY");
    expect(line).not.toContain("models.json");
    // EIN Bauer für beide Sitze: die Zeile kann nicht auseinanderlaufen
    expect(PI_UNFENCED_HARNESS.spawnCmd(o)).toBe(line);
    expect(PI_UNFENCED_HARNESS.spawnCmd({ ...base, model: "glm-5.3" })).toBe(PI_HARNESS.spawnCmd({ ...base, model: "glm-5.3" }));
  });

  test("ein Modellname, der wie ein Objekt-Schlüssel heißt, ist kein Anbieter-Modell: nackte Zeile, kein --provider", async () => {
    const { PI_HARNESS } = await load();
    for (const model of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const line = PI_HARNESS.spawnCmd({ ...base, model });
      expect(line).toContain(`--model '${model}'`);
      expect(line).not.toContain("--provider");
      expect(line).not.toContain("undefined");
    }
  });

  test("die Session eines GLM-Laufs wird gefunden: das Agent-Verzeichnis ist die zweite Wurzel des pi-Sitzes", async () => {
    const { PI_HARNESS } = await load();
    const cwd = mkdtempSync(join(tmpdir(), "fleet-pi-seat-"));
    try {
      const real = realpathSync(cwd);
      const slug = `--${real.replace(/^\/+/, "").replaceAll("/", "-")}--`;
      const id = "11111111-2222-3333-4444-555555555555";
      const dir = `${agentDir}/sessions/${slug}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/1790000000000_${id}.jsonl`,
        `${JSON.stringify({ type: "session", id, cwd: real })}\n`);
      expect(PI_HARNESS.context).not.toBeNull();
      const ctx = PI_HARNESS.context!;
      expect(ctx.file({ cwd, sessionId: id })).toBe(`${dir}/1790000000000_${id}.jsonl`);
      // eine fremde Id bleibt unbekannt — die zweite Wurzel fügt nur hinzu, sie tauscht nichts aus
      expect(ctx.file({ cwd, sessionId: "99999999-0000-0000-0000-000000000000" })).toBeNull();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

// ZWISCHEN ZWEI AUFTRÄGEN (Owner 01.11.: „[Zitat entfernt]“; Marke 25 %, server/succession.ts#ZWISCHEN_AUFTRAEGEN_PCT): eine Postfach-Nachricht an einen Sitz ab der Marke bringt im Kopf
// der Zustellung eine Zeile, Übergabe und Nachfolge vor der Nachricht. Gelesen wie die Zustellung sie tippt (server.ts#deliveryHeader),
// der Füllstand aus einem Transkript, wie Claude Code es schreibt.
describe("zwischen zwei Aufträgen: der Kopf einer Postfach-Nachricht an einen Sitz ab 25 %", () => {
  test("ab 25 % kommt die Zeile mit Füllstand und Marke; darunter, an eine Lane, mit Übergabe aus und auf einem anderen Weg nicht", async () => {
    const { loadPersistedState, adoptTokens, deliveryHeaderFor, typedDeliveryFor } = await load();
    const dir = mkdtempSync(join(tmpdir(), "fleet-zwischen-"));
    const model = "claude-opus-5-5";
    const window = contextWindowFor(model);
    if (window === null) throw new Error(`${model}: kein Fenster`);
    process.env.FLEET_CLAUDE_PROJECTS_DIR = join(dir, "projects");
    const at = 1_791_100_000_000;
    // `zeit`: wann sein letzter Modellaufruf war; die Vorgabe liegt eine Woche zurück, sein Cache ist also kalt
    const sitz = (id: number, pct: number, extra: Record<string, unknown> = {}, modell = model, zeit = "2026-11-01T15:00:00.000Z") => {
      const fenster = contextWindowFor(modell) ?? window;
      const cwd = join(dir, `sitz-${id}`);
      mkdirSync(cwd, { recursive: true });
      const sessionId = crypto.randomUUID();
      const proj = join(dir, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
      mkdirSync(proj, { recursive: true });
      writeFileSync(join(proj, `${sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: zeit,
        message: { model: modell, content: [{ type: "text", text: "ok" }], usage: { input_tokens: Math.round((fenster * pct) / 100),
          cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })}\n`);
      return { cwd, label: `Sitz ${id}`, openedAt: at + id, sessionId, model: modell, ...extra };
    };
    const notiz = (id: string, idempotencyKey: string, from: Record<string, unknown>) => ({ id: id.padStart(24, "0"), from,
      to: { kind: "session", slot: 4, openedAt: at + 4 }, at, payload: { kind: "text", text: "x" }, idempotencyKey, replyTo: null, readBy: null, readAt: null });
    const aus = { thresholdPct: 0, nudge: true, keepCache: null, keepCacheText: null, atThreshold: null, setAt: at, occupant: { slot: 7, openedAt: at + 7 } };
    try {
      await Bun.write(join(dir, "fleet.json"), JSON.stringify({ token: `zwischen-${process.pid}`, slots: {
        // 5: unter 25 % mit warmem Cache (eben gerechnet); 15 und 16 (klein-1): unter 25 % mit kaltem Cache, 200k und 130k Tokens
        "4": sitz(4, 30), "5": sitz(5, 20, {}, model, new Date().toISOString()), "15": sitz(15, 20), "16": sitz(16, 13), "6": sitz(6, 30, { worktree: { repo: dir, branch: "lane/zwischen" } }),
        "7": sitz(7, 30, { handover: aus }), "8": sitz(8, 25),
        // W3 Auftrag 17, W16-2: die Orchestratorin (Basis 45), eine eigene Schwelle des Owners (60), die Wahl Compact
        "9": sitz(9, 30, { label: "🎛 Orchestratorin" }),
        "10": sitz(10, 30, { handover: { ...aus, thresholdPct: 60, occupant: { slot: 10, openedAt: at + 10 } } }),
        "11": sitz(11, 30, { handover: { ...aus, thresholdPct: null, atThreshold: "compact", occupant: { slot: 11, openedAt: at + 11 } } }),
        // Owner 03.11.: auch ein Sitz im eigenen Setup (seine Schwelle ist aus) bekommt die Zeile; und die Marke bleibt Prozent,
        // aber unter 100k Tokens feuert sie nicht: Haiku 4.5 hat 200k, 30 % sind 60k, 55 % sind 110k
        "12": sitz(12, 30, { spawn: { role: "generic", openedAt: at + 12, eigen: true } }),
        "13": sitz(13, 30, {}, "claude-haiku-4-5"), "14": sitz(14, 55, {}, "claude-haiku-4-5"),
      }, messages: { v: 1, dropped: 0, entries: [
        // Fleets eigene Notizen (Auftrag 2, Punkt 4): ein Kantensatz unter der Adresse der Orchestratorin, die Warte-Notiz unter der Adresse des
        // wartenden Sitzes; daneben ein Auftrag mit gewöhnlichem Schlüssel
        notiz("a1", "kante:0123456789abcdef:auf:4", { kind: "role", role: "orchestrator" }),
        notiz("a2", "warte-hinweis:5:1791100005:1791100000", { kind: "session", slot: 5, openedAt: at + 5 }),
        notiz("a3", "ctl-seat-77", { kind: "session", slot: 5, openedAt: at + 5 }),
      ] } }));
      delete process.env.FLEET_TOKEN;
      await loadPersistedState(join(dir, "fleet.json"));
      adoptTokens();
      const kopf = (id: number, path: "postfach" | "owner" = "postfach", von = "Orchestrator") =>
        deliveryHeaderFor(path, id, `[fleet message] abc from ${von}\n\nder Auftrag`) ?? "";
      const zeile = "\n\n";
      expect(kopf(4)).toContain("· path=postfach · Slot 4 · next step: read the message and answer if needed · limit: no new authority] ");
      expect(kopf(4)).toContain("[fleet] Your context is at 30 %, at or above the between-orders mark of 25 %. Before you start on this message, "
        + "hand over, so a fresh successor takes it. Before you do: is everything you were corrected on in a pack, not only in your notebook? First POST $FLEET_SELF_URL/api/self/handover with "
        + "-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) and the body field intent.");
      expect(kopf(4).endsWith(zeile)).toBe(true);
      expect(kopf(8)).toContain("[fleet] Your context is at 25 %, at or above the between-orders mark of 25 %.");
      // der Kopf selbst bleibt, was die Leser an „] “ schneiden: die Zeile ist die erste des Körpers
      expect(kopf(4).indexOf("] ")).toBeLessThan(kopf(4).indexOf("[fleet] Your context"));
      for (const [id, warum] of [[5, "unter 25 %, Cache warm"], [6, "eine Lane"], [7, "Übergabe aus (thresholdPct 0)"],
        [16, "unter 25 %, Cache kalt, aber 130k Tokens"]] as const)
        expect({ id, warum, zeile: kopf(id).includes("between-orders") }).toEqual({ id, warum, zeile: false });
      expect(kopf(4, "owner")).not.toContain("between-orders");
      // klein-1: unter 25 % mit kaltem Cache und 135k Tokens oder mehr kommt dieselbe Zeile, mit dem kalten Cache als Grund
      expect(kopf(15)).toContain("[fleet] Your context is at 20 % with 200k tokens, and your cache has gone cold: "
        + "a fresh start is cheaper than rereading all of it. Before you start on this message, hand over, so a fresh successor takes it.");
      expect(kopf(15).indexOf("] ")).toBeLessThan(kopf(15).indexOf("[fleet] Your context"));
      // Owner 03.11.: ein Wort des Owners durchs Postfach (Absender Owner) bringt die Zeile nicht, eine Nachricht von einem Sitz bringt sie
      expect({ owner: kopf(4, "postfach", "Owner").includes("between-orders"), sitz: kopf(4, "postfach", "Session Slot 3").includes("between-orders"),
        programm: kopf(4, "postfach", "Program abc").includes("between-orders") }).toEqual({ owner: false, sitz: true, programm: true });
      // Auftrag 2, Punkt 4: Fleets eigene Notizen tragen keine Arbeit und bringen die Zeile nicht; ein Auftrag neben ihnen bringt sie
      const id = (n: string) => n.padStart(24, "0");
      const von = (n: string, wer: string) => `[fleet message] ${id(n)} from ${wer}\n\ntext`;
      const notizFaelle = [
        { fall: "Kantensatz der Orchestratorin", kopf: deliveryHeaderFor("postfach", 4, von("a1", "Orchestrator")), zeile: false },
        { fall: "Warte-Notiz des wartenden Sitzes", kopf: deliveryHeaderFor("postfach", 4, von("a2", "Session Slot 5")), zeile: false },
        { fall: "beide Notizen in einer Zustellung", kopf: deliveryHeaderFor("postfach", 4, `${von("a1", "Orchestrator")}\n\n${von("a2", "Session Slot 5")}`), zeile: false },
        { fall: "ein Auftrag desselben Sitzes", kopf: deliveryHeaderFor("postfach", 4, von("a3", "Session Slot 5")), zeile: true },
        { fall: "Notiz und Auftrag zusammen", kopf: deliveryHeaderFor("postfach", 4, `${von("a1", "Orchestrator")}\n\n${von("a3", "Session Slot 5")}`), zeile: true },
      ];
      expect(notizFaelle.map(({ fall, kopf: k }) => ({ fall, zeile: (k ?? "").includes("between-orders mark of 25 %") })))
        .toEqual(notizFaelle.map(({ fall, zeile }) => ({ fall, zeile })));
      // W16-2: nur auf Fleets eigener Basis eines Bauers. DAS BÜNDEL (Auftrag 17): reist die Postfach-Nachricht mit anderen Einträgen,
      // trägt der Kopf path=bundle die Zeile ebenso. Ein Vergleich über alle Fälle, damit ein roter Lauf jeden einzeln zeigt.
      const buendel = (pfad: string, von = "Orchestrator") => deliveryHeaderFor("bundle", 4, `[fleet-buendel 1/2 · path=fleet-event · x]\nein Ereignis\n\n`
        + `[fleet-buendel 2/2 · path=${pfad} · y]\n[fleet message] abc from ${von}\n\nder Auftrag`) ?? "";
      const faelle = [
        { fall: "9: die Orchestratorin, Basis 45 (05.11.: ohne die Marke)", kopf: kopf(9), zeile: false },
        { fall: "10: eigene Schwelle 60 des Owners", kopf: kopf(10), zeile: false },
        { fall: "11: Wahl Compact", kopf: kopf(11), zeile: false },
        { fall: "12: ein Sitz im eigenen Setup, Schwelle aus", kopf: kopf(12), zeile: true },
        { fall: "13: kleines Fenster, 30 % sind 60k Tokens", kopf: kopf(13), zeile: false },
        { fall: "14: kleines Fenster, 55 % sind 110k Tokens", kopf: kopf(14), zeile: true },
        { fall: "4: Bündel mit einer Postfach-Nachricht", kopf: buendel("postfach"), zeile: true },
        { fall: "4: Bündel ohne Postfach-Nachricht", kopf: buendel("fleet-report"), zeile: false },
        { fall: "4: Bündel, dessen Postfach-Teil ein Wort des Owners ist", kopf: buendel("postfach", "Owner"), zeile: false },
      ];
      expect(faelle.map(({ fall, kopf: k }) => ({ fall, zeile: k.includes("between-orders mark of 25 %") })))
        .toEqual(faelle.map(({ fall, zeile }) => ({ fall, zeile })));
      expect(buendel("postfach")).toContain("· path=bundle · Slot 4 · ");
      // Queue f0bde8c4 (Prüfer R2-1 zu Auftrag 17): über 32 KiB tippt Fleet statt des Bündels die eine Zeile, die auf seine Datei zeigt.
      // Der Kopf fragt das Bündel, nicht diese Zeile: mit einem Postfach-Teil kommt die Zeile, ohne keiner.
      const gross = (pfad: string) => typedDeliveryFor("bundle", 4, `[fleet-buendel 1/2 · path=fleet-event · x]\n${"ä".repeat(10_000)}\n\n`
        + `[fleet-buendel 2/2 · path=${pfad} · y]\n[fleet message] abc from Orchestrator\n\n${"ö".repeat(10_000)}`);
      expect([gross("postfach"), gross("fleet-report")].map((t) => ({ alsDatei: t?.text.startsWith("[fleet] message ") ?? false,
        zeile: t?.header?.includes("between-orders mark of 25 %") ?? false })))
        .toEqual([{ alsDatei: true, zeile: true }, { alsDatei: true, zeile: false }]);
    } finally {
      delete process.env.FLEET_CLAUDE_PROJECTS_DIR;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Befund F1 der Checker-Prüfung (agy am Mac, 20.11.): der pi-zai-Zaun am Mac schloss das Schreiben nur unter Home und den
// Temp-Wurzeln. Ein Ordner, der der Person außerhalb davon gehört, blieb beschreibbar, etwa Homebrews /opt/homebrew/bin, das
// auf dem PATH vor /usr/bin steht: ein Befehl, den der Sitz dort ablegt, liefe in der nächsten Pane ohne Zaun. Gelaufen, nicht
// gelesen: das Profil der echten Startzeile hinter dem echten sandbox-exec.
describe("pi-zai am Mac: der Zaun schreibt nur, wo der Sitz schreiben soll", () => {
  const base = {
    sessionId: null, resume: false, model: null, effort: null, container: "", containerContext: "",
    browserMcp: false, context: null, permissions: null, fleetCheckout: false, remoteName: null, fenceBwrap: null as string | null,
  };
  test.skipIf(process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec"))(
    "Arbeitsordner und Geräte ja; ein Ordner der Person außerhalb von Home und Temp nein, /opt/homebrew/bin nein", async () => {
    const { PI_ZAI_HARNESS } = await load();
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "fleet-pizai-schreib-")));
    // a folder the person owns outside home and the temp roots, as Homebrew's bin
    const aussen = existsSync("/Users/Shared") ? realpathSync(mkdtempSync("/Users/Shared/fleet-pizai-aussen-")) : null;
    const brew = existsSync("/opt/homebrew/bin") ? "/opt/homebrew/bin/fleet-pizai-probe-gepflanzt" : null;
    try {
      const profile = /FLEET_PZ_SB='([^']*)'/.exec(PI_ZAI_HARNESS.spawnCmd({ ...base, cwd }))?.[1];
      expect(profile).toBeTruthy();
      const own = piZaiTmpFor(realpathSync("/tmp"), cwd);
      mkdirSync(`${own}/home`, { recursive: true });
      mkdirSync(`${own}/tmp`, { recursive: true });
      const p = (name: string, cmd: string): string => `if ${cmd} 2>/dev/null; then echo "${name} ok"; else echo "${name} refused"; fi`;
      const probes = [p("selftest", "/usr/bin/true"), p("cwd", `echo x > '${cwd}/geschrieben'`), p("dev", "echo x > /dev/null"),
        ...(aussen ? [p("aussen", `echo x > '${aussen}/gepflanzt'`)] : []), ...(brew ? [p("brew", `echo x > '${brew}'`)] : []),
        // the pane's own temp home, which the line gives pi as HOME and TMPDIR
        p("own", `echo x > '${own}/home/geschrieben' && echo x > '${own}/tmp/geschrieben'`)].join("; ");
      const r = Bun.spawnSync(["/usr/bin/sandbox-exec", "-p", profile!, "-D", "FLEET_EGRESS_PORT=1", "/bin/sh", "-c", probes], { stdin: "ignore", timeout: 20_000 });
      expect(r.stdout.toString().trim().split("\n")).toEqual(["selftest ok", "cwd ok", "dev ok",
        ...(aussen ? ["aussen refused"] : []), ...(brew ? ["brew refused"] : []), "own ok"]);
      if (aussen) expect(existsSync(join(aussen, "gepflanzt"))).toBe(false);
      if (brew) expect(existsSync(brew)).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(piZaiTmpFor(realpathSync("/tmp"), cwd), { recursive: true, force: true });
      if (aussen) rmSync(aussen, { recursive: true, force: true });
      if (brew) rmSync(brew, { force: true });
    }
  });
});

// MÄNGEL 397 + 414, was die Pane wirklich bekommt: seatStartFor baut den Start, den agy als Teile liest (agyZustandWorte)
// und den codex im Brief trägt. Ein Harness ohne Skill-Dateien (agy, codex) nennt keinen Pack mehr „As skills“, den es
// nicht lesen kann: seine Skill-Packs reiten als Ausleih-Zeilen mit der Tür. Claude Code und pi bleiben, wie sie waren.
describe("seatStartFor: der Start, den agy und codex bekommen", () => {
  test("agy: „To borrow“ statt „As skills“, die Box wörtlich, keine Skill-Datei, die Fassung zeigt dieselben Zeilen", async () => {
    const { seatStartFor } = await load();
    const start = await seatStartFor(ROOT, "agy", null, false, null, null, [], true);
    expect(start.skillOrt).toEqual({ art: "agy" });
    expect(start.files).toEqual([]);
    expect(start.skillsDir).toBeNull();
    expect(start.text).not.toContain("As skills");
    expect(start.text).toContain("To borrow: ");
    expect(start.text).toMatch(/- [a-z0-9-]+: .+ — borrow it at GET \/api\/self\/context\/[a-z0-9-]+\./);
    expect(start.text).toContain("--- who-it-is-for "); // die Box bleibt wörtlich, wie bei Claude
    // die Fassung zeigt dieselben Zeilen, als Grund, dass nur sie im Start stehen
    const fassung = seatFassungAbschnitte(start.knowledge, false, start.skillsDir, undefined, start.skillOrt);
    const zeile = start.text.split("\n").find((l) => l.startsWith("- ") && l.includes("GET /api/self/context/"))!;
    expect(fassung.some((x) => x.text === zeile)).toBe(true);
    expect(fassung.find((x) => x.text === zeile)?.grund).toContain("auf Ausleihe");
    expect(fassung.some((x) => x.text?.startsWith("FLEET LIBRARY") && x.text.includes("To borrow"))).toBe(true);
    expect(fassung.some((x) => x.grund?.includes("Skill:"))).toBe(false);
  });

  test("codex: kein „As skills“ im Start-Text, denselben Ausleihweg; und die Skill-Datei-Nehmer bleiben, wie sie waren", async () => {
    const { seatStartFor } = await load();
    const codex = await seatStartFor(ROOT, "codex", null, false, null, null, [], true);
    expect(codex.skillOrt).toBeNull();
    expect(codex.files).toEqual([]);
    expect(codex.text).not.toContain("As skills");
    expect(codex.text).toContain("To borrow: ");
    const claude = await seatStartFor(ROOT, "claude", null, false, null, null, [], true);
    expect(claude.skillOrt).toEqual({ art: "claude" });
    expect(claude.text).toMatch(/As skills: [a-z0-9-]+/); // unverändert
    expect(claude.files.length).toBeGreaterThan(0);
    expect(claude.text).not.toContain("To borrow");
    const pi = await seatStartFor(ROOT, "pi-zai", null, false, null, null, [], true);
    expect(pi.skillOrt?.art).toBe("pi");
    expect(pi.text).not.toContain("As skills"); // wie vorher: pi listet seine Skills selbst
    expect(pi.text).not.toContain("To borrow");
    expect(pi.files.length).toBeGreaterThan(0);
  });

  // MÄNGEL 432: the register's sources are kept per root and commit (server/am-kopf.ts), so a harness after the first reads them from
  // there. Its start must be the cold one byte for byte: built cold, then warm after ANOTHER harness filled the sources (the live case)
  test("a start built from the kept sources is the cold start byte for byte, for each harness", async () => {
    const { seatStartFor, seatStartMemosLeeren } = await load();
    const harnesses = ["claude", "codex", "pi-zai", "pi-deepseek", "agy"];
    for (const h of harnesses) {
      seatStartMemosLeeren();
      amKopfAus(true); // cold: every source read from git, nothing kept
      let kalt: string;
      try { kalt = JSON.stringify(await seatStartFor(ROOT, h, null, false, null, null, [], true)); } finally { amKopfAus(false); }
      seatStartMemosLeeren();
      await seatStartFor(ROOT, harnesses.find((x) => x !== h)!, null, false, null, null, [], true);
      seatStartMemosLeeren(true); // the register's packs read anew, its sources kept
      const warm = JSON.stringify(await seatStartFor(ROOT, h, null, false, null, null, [], true));
      expect({ h, gleich: warm === kalt, bytes: warm.length }).toEqual({ h, gleich: true, bytes: kalt.length });
    }
    // one head for Fleet's root, and the warm builds were served from it
    const stand = amKopfStand().filter((x) => x.root === ROOT);
    expect(stand.map((x) => ({ eins: true, gelesen: x.reads > 0 }))).toEqual([{ eins: true, gelesen: true }]);
  }, 60_000);

  // ...and a start a failed read shaped is not kept: a harness that joins another's read shares its timeout, and the memo kept that start until
  // the head moved (Mängel 432). Here the start joins a read of one register source that git does not answer, then asks again
  test("a start that joined a failed read of a source is not kept: the next start reads it again and is the cold one", async () => {
    const { seatStartFor, seatStartMemosLeeren } = await load();
    const head = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "HEAD"]).stdout.toString().trim();
    const quelle = "docs/packs/working-in-few-calls.md";
    seatStartMemosLeeren();
    amKopfAus(true);
    let kalt: string;
    try { kalt = JSON.stringify(await seatStartFor(ROOT, "claude", null, false, null, null, [], true)); } finally { amKopfAus(false); }
    seatStartMemosLeeren();
    // the read in flight that the start joins: it fails the moment the start awaits it (its second `then`; the store's own is the first)
    type Blob = AmKopfLesung<{ size: number | null; raw: string | null }>;
    let thens = 0;
    let auf!: (x: Blob) => void;
    const offen = new Promise<Blob>((r) => { auf = r; });
    const lesung = { then: (a: never, b: never) => { if (++thens >= 2) auf({ wert: { size: null, raw: null }, fest: false }); return offen.then(a, b); } };
    void amKopfGelesen(ROOT, head, quelle, () => lesung as unknown as Promise<Blob>);
    const geteilt = JSON.stringify(await seatStartFor(ROOT, "claude", null, false, null, null, [], true));
    expect({ gefehlt: geteilt !== kalt, gewartet: thens >= 2 }).toEqual({ gefehlt: true, gewartet: true });
    const danach = JSON.stringify(await seatStartFor(ROOT, "claude", null, false, null, null, [], true));
    expect({ gleich: danach === kalt, bytes: danach.length }).toEqual({ gleich: true, bytes: kalt.length });
  }, 60_000);

  // the same for the register of a seat's own repo (projektPacksFor): a source whose object git cannot read, then can
  test("a start in a project whose source git could not read is not kept: once git reads it, the next start carries the pack", async () => {
    const { seatStartFor } = await load();
    const repo = realpathSync(mkdtempSync(join(tmpdir(), "fleet-projekt-fest-")));
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    const git = (...args: string[]) => {
      const r = Bun.spawnSync(["git", "-C", repo, ...args], { env });
      if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.toString().trim();
    };
    try {
      git("init", "-q", "-b", "main");
      mkdirSync(join(repo, "docs"), { recursive: true }); mkdirSync(join(repo, ".fleet"), { recursive: true });
      writeFileSync(join(repo, "docs/probe.md"), "# Probe fest\nZEICHEN-DER-PROBE-QUELLE\n");
      writeFileSync(join(repo, ".fleet/context-packs.json"), JSON.stringify([{ id: "probe-fest", scope: "repo-contract", audience: "agent", triggers: ["always"],
        hardness: "hard", sources: [{ id: "probe-fest.text", path: "docs/probe.md", anchor: "# Probe fest" }], requiredCapabilities: ["tracked-source-read"],
        harnesses: ["claude"], modes: ["read-only", "mutating"], estimatedBytes: 40, evidence: "tree-anchor", owner: "owner", status: "active" }]));
      git("add", "-A"); git("commit", "-q", "-m", "probe");
      const sha = git("rev-parse", "HEAD:docs/probe.md");
      const objekt = join(repo, ".git/objects", sha.slice(0, 2), sha.slice(2));
      // the source's object away: the tree names the path, git gives no bytes for it
      writeFileSync(objekt + ".weg", readFileSync(objekt)); rmSync(objekt);
      const ohne = JSON.stringify(await seatStartFor(repo, "claude", null, false, null, null, [], true));
      expect(ohne).not.toContain("ZEICHEN-DER-PROBE-QUELLE");
      writeFileSync(objekt, readFileSync(objekt + ".weg")); rmSync(objekt + ".weg");
      const mit = JSON.stringify(await seatStartFor(repo, "claude", null, false, null, null, [], true));
      expect(mit).toContain("ZEICHEN-DER-PROBE-QUELLE");
    } finally { rmSync(repo, { recursive: true, force: true }); }
  }, 60_000);
});

// RUNDE 2 (b), an echtem bwrap: der Zaun eines agy-Sitzes zeigt die EIGENEN Start-Teile und maskiert den geteilten
// Start-Ordner darum — die Teile eines Geschwister-Sitzes existieren in diesem Sandkasten nicht.
test.skipIf(process.platform !== "linux" || !existsSync("/usr/bin/bwrap"))(
  "ein agy-Sitz liest im Zaun nur die eigenen Start-Teile, die eines Geschwisters nicht", async () => {
  await load();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-agy-zaun-")));
  const home = join(root, "home");
  const agentDir = join(home, ".config/claude-fleet/agy-agent");
  const cwd = join(root, "work");
  const own = piZaiTmpFor(realpathSync("/tmp"), cwd);
  try {
    const startRoot = join(agentDir, "start");
    const eigener = "b".repeat(32), fremder = "a".repeat(32);
    for (const d of [join(startRoot, eigener, "001"), join(startRoot, fremder, "001"), join(agentDir, "sessions", piSessionSlug(cwd)), cwd,
      join(root, "tmux"), join(root, "privat"), join(root, "tmp"), join(root, "suite"), join(root, "busy"), `${own}/home`, `${own}/tmp`]) mkdirSync(d, { recursive: true });
    writeFileSync(join(startRoot, eigener, "001", "GEMINI.md"), "EIGENE TEILE\n");
    writeFileSync(join(startRoot, fremder, "001", "GEMINI.md"), "FREMDE TEILE");
    writeFileSync(join(root, "key"), "KEY");
    const input: PiZaiFenceInput = {
      home, fleetDir: root, agentDir, keyFile: join(root, "key"), cwd, ownTmp: own,
      tmuxDir: join(root, "tmux"), sockets: [], denyRoots: [join(root, "privat")], tmpRoots: [join(root, "tmp")],
      suiteLock: join(root, "suite"), toolRoots: [], git: null, ciBusyDir: join(root, "busy"),
      darwin: false, egressScript: null, agyStart: join(startRoot, eigener),
    };
    const bw = piZaiBwrapArgs(input);
    expect(bw).not.toBeNull();
    const probe = `cat '${join(startRoot, eigener, "001", "GEMINI.md")}'; echo ---; ls '${startRoot}'; echo ---; cat '${join(startRoot, fremder, "001", "GEMINI.md")}'`;
    const r = Bun.spawnSync(["/usr/bin/bwrap", ...bw!.args, "/bin/sh", "-c", probe], { stdout: "pipe", stderr: "pipe", env: { LC_ALL: "C", PATH: "/usr/bin:/bin" } });
    const out = r.stdout.toString();
    expect(out.startsWith("EIGENE TEILE\n---\n")).toBe(true);
    expect(out).toContain(eigener);
    expect(out).not.toContain(fremder);
    expect(out).not.toContain("FREMDE TEILE");
    expect(r.stderr.toString()).toContain("No such file or directory");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(piZaiTmpFor(realpathSync("/tmp"), cwd), { recursive: true, force: true });
  }
});

// RUNDE 3: the fence fixture of the round-2 rows, but the OWN hash folder is NOT made anywhere — seat.prepare must
// see it absent, and no line word may make it early. bwrap rows skip where bwrap cannot run.
function agyZaunFrisch(tag: string): { root: string; startRoot: string; eingang: PiZaiFenceInput; raeumAuf: () => void } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `fleet-agy-${tag}-`)));
  const home = join(root, "home");
  const agentDir = join(home, ".config/claude-fleet/agy-agent");
  const cwd = join(root, "work");
  const own = piZaiTmpFor(realpathSync("/tmp"), cwd);
  for (const d of [home, join(agentDir, "sessions", piSessionSlug(cwd)), cwd, join(root, "tmux"), join(root, "privat"),
    join(root, "tmp"), join(root, "suite"), join(root, "busy"), `${own}/home`, `${own}/tmp`]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, "key"), "KEY");
  return { root, startRoot: join(agentDir, "start"),
    eingang: {
      home, fleetDir: root, agentDir, keyFile: join(root, "key"), cwd, ownTmp: own,
      tmuxDir: join(root, "tmux"), sockets: [], denyRoots: [join(root, "privat")], tmpRoots: [join(root, "tmp")],
      suiteLock: join(root, "suite"), toolRoots: [], git: null, ciBusyDir: join(root, "busy"),
      darwin: false, egressScript: null,
    },
    raeumAuf: () => { rmSync(root, { recursive: true, force: true }); rmSync(own, { recursive: true, force: true }); } };
}

// RUNDE 3, BLOCKER 1: the fence's self-test runs BEFORE seat.prepare builds the start parts. The own hash folder is
// therefore bound with --ro-bind-try and made by nobody on the line: the self-test stands while the folder is absent,
// and once the parts exist the same argument list mounts them for the real run.
test.skipIf(process.platform !== "linux" || !existsSync("/usr/bin/bwrap"))(
  "der Selbsttest des Zauns steht, eh die Start-Teile gebaut sind, und der echte Lauf bindet sie gefüllt", async () => {
  await load();
  const f = agyZaunFrisch("fresh");
  try {
    const eigener = "b".repeat(32);
    const bw = piZaiBwrapArgs({ ...f.eingang, agyStart: join(f.startRoot, eigener) });
    expect(bw).not.toBeNull();
    expect(bw!.mkdirs.filter((d) => d.startsWith(f.startRoot))).toEqual([]);
    // the self-test (`fleet_pz /usr/bin/true`) runs the WHOLE argument list while the parts are still absent — the old
    // mkdirs made the folder empty here, prepare saw it and built nothing, the seat started with 0 bytes of start
    const selftest = Bun.spawnSync(["/usr/bin/bwrap", ...bw!.args, "/usr/bin/true"],
      { stdout: "pipe", stderr: "pipe", env: { LC_ALL: "C", PATH: "/usr/bin:/bin" } });
    expect(selftest.exitCode).toBe(0);
    // seat.prepare's product: the parts land in the hash folder, then the real run mounts them read-only
    mkdirSync(join(f.startRoot, eigener, "001"), { recursive: true });
    writeFileSync(join(f.startRoot, eigener, "001", "GEMINI.md"), "EIGENE TEILE GANZ\n");
    const real = Bun.spawnSync(["/usr/bin/bwrap", ...bw!.args, "/bin/sh", "-c",
      `cat '${join(f.startRoot, eigener, "001", "GEMINI.md")}'; echo ---; ls -A '${f.startRoot}'`],
      { stdout: "pipe", stderr: "pipe", env: { LC_ALL: "C", PATH: "/usr/bin:/bin" } });
    expect(real.stdout.toString()).toBe(`EIGENE TEILE GANZ\n---\n${eigener}\n`);
  } finally { f.raeumAuf(); }
});

// RUNDE 3, BLOCKER 2: a fenced seat WITHOUT a start file (an agy lane) sees an EMPTY start root — a sibling's parts
// do not exist in this sandbox, the agent-dir overlay shows nothing there.
test.skipIf(process.platform !== "linux" || !existsSync("/usr/bin/bwrap"))(
  "ein Sitz ohne Start-Datei sieht im Zaun einen leeren Start-Ordner, die Teile eines Geschwisters fehlen", async () => {
  await load();
  const f = agyZaunFrisch("nostart");
  try {
    const fremder = "a".repeat(32);
    mkdirSync(join(f.startRoot, fremder, "001"), { recursive: true });
    writeFileSync(join(f.startRoot, fremder, "001", "GEMINI.md"), "FREMDE TEILE");
    const bw = piZaiBwrapArgs(f.eingang);
    expect(bw).not.toBeNull();
    expect(bw!.args).toContain("--tmpfs");
    expect(bw!.args).toContain(f.startRoot);
    expect(bw!.args.join(" ")).not.toContain(`${f.startRoot}/`);
    const r = Bun.spawnSync(["/usr/bin/bwrap", ...bw!.args, "/bin/sh", "-c",
      `printf 'LS='; ls -A '${f.startRoot}'; printf 'CAT='; cat '${join(f.startRoot, fremder, "001", "GEMINI.md")}'`],
      { stdout: "pipe", stderr: "pipe", env: { LC_ALL: "C", PATH: "/usr/bin:/bin" } });
    expect(r.stdout.toString()).toBe("LS=CAT=");
    expect(r.stderr.toString()).toContain("No such file or directory");
  } finally { f.raeumAuf(); }
});

// RUNDE 3, (c): the builder itself refuses an agyStart it cannot show safely — the start root itself, the trailing
// slash whose empty basename would bind the whole root back over its tmpfs, a deeper path, a path outside, a `..` step.
test("der Zaun lehnt einen agyStart ab, der den ganzen Start-Ordner binden könnte", async () => {
  await load();
  const f = agyZaunFrisch("ablehnung");
  try {
    // a raw `..` string, not join(): join would normalize the step away before the builder ever sees it
    for (const schlecht of [f.startRoot, `${f.startRoot}/`, `${f.startRoot}/.`, join(f.startRoot, "c".repeat(32), "tiefer"),
      join(f.root, "woanders"), `${f.startRoot}/${"c".repeat(32)}/../locks`]) {
      expect(piZaiBwrapArgs({ ...f.eingang, agyStart: schlecht })).toBeNull();
    }
    const gut = piZaiBwrapArgs({ ...f.eingang, agyStart: join(f.startRoot, "abc123") });
    expect(gut).not.toBeNull();
    expect(gut!.mkdirs.filter((d) => d.startsWith(f.startRoot))).toEqual([]);
  } finally { f.raeumAuf(); }
});

// RUNDE 3, E2E-Regression für Blocker 1 + 2: die echte `AGY_HARNESS.spawnCmd`-Zeile läuft unter `umask 022` gegen echtes
// bwrap (mit einem frischen Start > 24 KB, dessen Teile-Ordner VORHER nicht existiert, und einmal ohne Start-Datei).
test.skipIf(process.platform !== "linux" || !existsSync("/usr/bin/bwrap"))(
  "AGY_HARNESS.spawnCmd end-to-end: frischer Start > 24 KB kommt ganz in 0700-Teilen an; ohne Start-Datei bleibt start/ leer", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-agy-e2e-")));
  const cwdA = join(root, "work-a"), cwdB = join(root, "work-b");
  const ownA = piZaiTmpFor(realpathSync("/tmp"), cwdA), ownB = piZaiTmpFor(realpathSync("/tmp"), cwdB);
  try {
    const fakeHome = join(root, "home"), agentDir = join(root, "agy-agent"), stateDir = join(root, "state");
    const ciHome = join(root, "ci"), token = join(root, "token");
    const startDatei = join(root, "frisch1111.md"), geschwister = join(agentDir, "start", "geschwister9999", "001");
    for (const d of [fakeHome, agentDir, stateDir, ciHome, cwdA, cwdB, geschwister]) mkdirSync(d, { recursive: true });
    writeFileSync(token, "TOKEN\n", { mode: 0o600 });
    writeFileSync(join(geschwister, "GEMINI.md"), "GEHEIM_GESCHWISTER\n");
    const startInhalt = Array.from({ length: 400 }, (_, i) => `ZEILE_${String(i).padStart(4, "0")}: ${"p".repeat(80)}`).join("\n") + "\n";
    writeFileSync(startDatei, startInhalt);
    const gen = Bun.spawnSync([process.execPath, "-e",
      `import { AGY_HARNESS } from ${JSON.stringify(SERVER)};`
      + `console.log(JSON.stringify({`
      + ` mit: AGY_HARNESS.spawnCmd({ cwd: ${JSON.stringify(cwdA)}, startDatei: ${JSON.stringify(startDatei)}, resume: false, fenceBwrap: "/usr/bin/bwrap" }),`
      + ` ohne: AGY_HARNESS.spawnCmd({ cwd: ${JSON.stringify(cwdB)}, startDatei: null, resume: false, fenceBwrap: "/usr/bin/bwrap" }) }));`],
      { env: { ...process.env, HOME: fakeHome, CI_HOME: ciHome, FLEET_AGY_AGENT_DIR: agentDir, FLEET_AGY_TOKEN_FILE: token,
        FLEET_STATE_DIR: stateDir, FLEET_PI_ZAI_DENY_ROOTS: join(root, "deny") }, stdout: "pipe", stderr: "pipe" });
    expect(gen.exitCode).toBe(0);
    const { mit, ohne } = JSON.parse(gen.stdout.toString().trim().split("\n").at(-1)!) as { mit: string; ohne: string };
    const probe = `/bin/sh -c 'printf "ARGC=%d\\n" "$#"; for x in "$@"; do printf "ARG=%s\\n" "$x"; done; `
      + `printf "LS=%s\\n" "$(ls -A "${agentDir}/start" | tr "\\n" ",")"; `
      + `if [ -e "${geschwister}/GEMINI.md" ]; then echo "SIBLING=SEEN"; else echo "SIBLING=HIDDEN"; fi' probe-agy`;
    const lauf = (zeile: string) => Bun.spawnSync(["/bin/sh", "-c",
      `umask 022; ${zeile.replace(/agy --model '[^']+' --dangerously-skip-permissions/, probe).replace(/exec \/bin\/[a-z]+( 9>&-)?/g, "exit 0")}`],
      { env: { ...process.env, HOME: fakeHome }, stdout: "pipe", stderr: "pipe" });
    // Frischer Start > 24 KB: Hash-Ordner fehlt vorher, arrive in Teilen <= 22 000 B, in Reihenfolge, 0700, Geschwister unsichtbar
    const rMit = lauf(mit);
    expect(rMit.exitCode).toBe(0);
    const outMit = rMit.stdout.toString();
    const args = outMit.split("\n").filter((l) => l.startsWith("ARG=")).map((l) => l.slice(4));
    const ordner = args.flatMap((a, i) => (args[i - 1] === "--add-dir" ? [a] : []));
    // the seat's ONE parts folder is named after the start's hash and its working folder (maengel 447, agyStartOrdner)
    const teilOrdner = agyStartOrdner(startDatei, join(agentDir, "start"), cwdA);
    expect(ordner.every((d) => d.startsWith(`${teilOrdner}/`))).toBe(true);
    // in the order agy reads them (by path): first 000, the rule that names the working folder, then the start's own parts
    expect(ordner.length).toBeGreaterThanOrEqual(3);
    expect(ordner).toEqual([...ordner].sort());
    expect(ordner[0]).toBe(`${teilOrdner}/000`);
    expect(readFileSync(join(ordner[0], "GEMINI.md"), "utf8")).toStartWith(`Your working folder is ${cwdA}: `);
    // the start > 24 KB arrives WHOLE and unchanged in the parts after it, each under the cap, each folder and file owner-only
    const teile = ordner.slice(1).map((d) => readFileSync(join(d, "GEMINI.md")));
    for (const t of teile) expect(t.length).toBeLessThanOrEqual(AGY_START_TEIL_BYTES);
    expect(Buffer.concat(teile).toString("utf8")).toBe(startInhalt);
    for (const d of ordner) {
      expect(statSync(d).mode & 0o777).toBe(0o700);
      expect(statSync(join(d, "GEMINI.md")).mode & 0o077).toBe(0);
    }
    expect(outMit).toContain(`LS=${teilOrdner.slice(teilOrdner.lastIndexOf("/") + 1)},`);
    expect(outMit).toContain("SIBLING=HIDDEN");
    expect(statSync(teilOrdner).mode & 0o777).toBe(0o700);
    // Ohne Start-Datei (z. B. agy-Lane): start/ im Zaun leer, Geschwister unsichtbar
    const rOhne = lauf(ohne);
    expect(rOhne.exitCode).toBe(0);
    const outOhne = rOhne.stdout.toString();
    expect(outOhne).toContain("ARGC=0\n");
    expect(outOhne).toContain("LS=\n");
    expect(outOhne).toContain("SIBLING=HIDDEN");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(ownA, { recursive: true, force: true });
    rmSync(ownB, { recursive: true, force: true });
  }
});

// RUNDE 2, DER BLOCKER: der Gründungsplan zeigt wieder, was der Sitz wirklich bekommt — pi's Skill-Zeile ist an mit den
// Bytes von main, agy's Zeile sagt den Ausleihweg, codex' Zeile bleibt aus mit dem Ausleih-Satz, claude unverändert.
describe("foundingSessionPlan: der Gründungsplan und die Skill-Zeile", () => {
  test("pi-zai wieder wie auf main (an, 728 B); agy an mit Ausleih-Zeilen; codex aus mit dem Ausleih-Satz; claude unverändert", async () => {
    const { foundingPlanOf, foundingSessionPlan } = await load();
    const fp = await foundingPlanOf(ROOT, "pi-zai", "main");
    expect(fp.ok).toBe(true);
    if (!fp.ok) return;
    const planFuer = async (harness: string) => {
      const r = await foundingSessionPlan(fp.value, { rolle: "nur-ordner", ort: "repo", harness, modell: null, effort: null, schalter: {}, packs: null });
      if (!r.ok) throw new Error(r.error);
      return r.plan;
    };
    const zeile = (plan: Awaited<ReturnType<typeof planFuer>>, id: string) => plan.bausteine.find((b) => b.id === id)!;
    const pi = await planFuer("pi-zai");
    expect(zeile(pi, "bibliothek").zustand).toBe("an");
    const piSkills = zeile(pi, "bibliothek-skills");
    expect(piSkills.zustand).toBe("an");
    expect(piSkills.bytes).toBe(728); // main's number at 32a3e4ec: the skill lines, no borrow text
    const piText = JSON.stringify(piSkills.details);
    expect(piText).not.toContain("borrow it at GET /api/self/context/");
    const agy = await planFuer("agy");
    expect(zeile(agy, "bibliothek").zustand).toBe("an");
    const agySkills = zeile(agy, "bibliothek-skills");
    expect(agySkills.zustand).toBe("an");
    expect(agySkills.bytes).toBeGreaterThan(0);
    expect(agySkills.bytes).not.toBe(piSkills.bytes);
    const agyText = JSON.stringify(agySkills.details);
    expect(agyText).toContain("borrow it at GET /api/self/context/");
    // RUNDE 3 (a): the borrow lines ride INSIDE agy's start block — the plan counts them once, and the row says the
    // delivery way agy really has (Ausleih-Zeilen, nie Skills), not "als Skills" with an empty reason
    expect(agySkills.enthaltenIn).toBe("bibliothek");
    const agyBibBytes = zeile(agy, "bibliothek").bytes;
    expect(typeof agyBibBytes).toBe("number");
    expect(agy.bytesVorAuftrag.bytes).toBe(agyBibBytes as number);
    expect(agySkills.wort).toBe("Fleets Bibliothek als Ausleih-Zeilen");
    expect(agySkills.satz).toContain("Ausleih-Zeilen");
    expect(agySkills.lieferart).toEqual(["Systemprompt"]);
    expect(agySkills.harness.gueltig).toBe(true);
    expect(agySkills.harness.grund).toContain("Ausleih-Zeilen");
    const codex = await planFuer("codex");
    const codexSkills = zeile(codex, "bibliothek-skills");
    expect(codexSkills.zustand).toBe("aus");
    expect(codexSkills.harness.grund).toContain("GET /api/self/context");
    const claude = await planFuer("claude");
    expect(zeile(claude, "bibliothek-skills").zustand).toBe("an");
    expect(JSON.stringify(zeile(claude, "bibliothek-skills").details)).not.toContain("borrow it at GET /api/self/context/");
    // claude and pi keep their row's way: skill lines OUTSIDE the start text, counted, not contained, no family override
    for (const [harness, bytes] of [["pi-zai", piSkills.bytes], ["claude", null]] as const) {
      const z = zeile(await planFuer(harness), "bibliothek-skills");
      expect(z.enthaltenIn).toBeUndefined();
      expect(z.wort).toBe("Fleets Bibliothek als Skills");
      expect(z.lieferart).toEqual(["Skill"]);
      expect(z.harness.grund).toBeNull();
      if (bytes !== null) expect(z.bytes).toBe(bytes);
    }
  });
});
