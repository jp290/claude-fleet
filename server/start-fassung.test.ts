// Tests für die festgehaltene Fassung (Harness 2.0 Schritt 1): `anlass=laufend` zeigt, womit die Belegung gestartet wurde; eine Datei, die
// nicht mehr zu ihrem Hash passt, gilt nicht; was Fleet selbst in den Start legt, zählt im Hash; die Tür lehnt einen gezeigten Hash ab,
// der nicht mehr stimmt.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { tmuxTestSocket } from "./tmux-testsocket";
import { baueFassung, textAbschnitt, type FassungEingang } from "./fassung";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import { FASSUNG_ORDNER, halteFassung, holeFassung } from "./start-fassung";
import { KLASSIFIZIERER_ZEIGER, REAL_SEAT_DENY } from "./session-start";
import { SCHLUESSEL_SATZ } from "./rechte";
import { roleHash, schreibShelf, type SetupRole } from "./setup-datei";

const ROOT = join(import.meta.dir, "..");

const eingang = (over: Partial<FassungEingang> = {}): FassungEingang => ({
  slot: 7,
  anlass: "laufend",
  wer: [textAbschnitt("harness", "Slot.harness", "claude")],
  aufgabe: [textAbschnitt("aufgabe", "Queue-Zeile t1", "ZIEL: zeigen")],
  liest: [textAbschnitt("rolle", "rollenkarte", "--- ROLE --- Lane")],
  darf: [textAbschnitt("darf", "Slot.rechte", "FLEET-RECHTE ...")],
  arbeitet: [textAbschnitt("arbeitet", "laneExitFooter", "Empfänger: program-main Slot 1")],
  ...over,
});

const mitDir = <T>(fn: (dir: string) => T): T => {
  const dir = mkdtempSync(join(tmpdir(), "start-fassung-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("halteFassung / holeFassung", () => {
  test("die gehaltene Fassung kommt mit Hash, Anlass und Zeitpunkt zurück", () => mitDir((dir) => {
    const f = baueFassung(eingang());
    halteFassung(dir, 7, 1000, f, "laufend", 1234);
    const got = holeFassung(dir, 7, 1000);
    expect(got?.fassung.hash).toBe(f.hash);
    expect(got?.wie).toBe("laufend");
    expect(got?.am).toBe(1234);
  }));

  test("ohne Datei ist das Ergebnis null", () => mitDir((dir) => {
    expect(holeFassung(dir, 7, 1000)).toBeNull();
  }));

  test("eine andere Belegung (anderer openedAt) desselben Slots sieht die Fassung nicht", () => mitDir((dir) => {
    halteFassung(dir, 7, 1000, baueFassung(eingang()), "laufend");
    expect(holeFassung(dir, 7, 1001)).toBeNull();
  }));

  test("ein anderer Slot sieht die Fassung nicht", () => mitDir((dir) => {
    halteFassung(dir, 7, 1000, baueFassung(eingang()), "laufend");
    expect(holeFassung(dir, 8, 1000)).toBeNull();
  }));

  test("ein verändertes Byte in einem Teil macht die Datei ungültig (Hash passt nicht mehr zu den Teilen)", () => mitDir((dir) => {
    halteFassung(dir, 7, 1000, baueFassung(eingang()), "laufend");
    const pfad = join(dir, FASSUNG_ORDNER, "7-1000.json");
    const roh = readFileSync(pfad, "utf8");
    expect(roh).toContain("ZIEL: zeigen");
    writeFileSync(pfad, roh.replace("ZIEL: zeigen", "ZIEL: zeigeN"));
    expect(holeFassung(dir, 7, 1000)).toBeNull();
  }));

  test("kaputtes JSON, falsche Form und unbekannter Anlass ergeben null", () => mitDir((dir) => {
    mkdirSync(join(dir, FASSUNG_ORDNER), { recursive: true });
    const pfad = join(dir, FASSUNG_ORDNER, "7-1000.json");
    writeFileSync(pfad, "{nicht json");
    expect(holeFassung(dir, 7, 1000)).toBeNull();
    writeFileSync(pfad, JSON.stringify({ fassung: { teile: "x", hash: 1 }, wie: "laufend", am: 1 }));
    expect(holeFassung(dir, 7, 1000)).toBeNull();
    const f = baueFassung(eingang());
    writeFileSync(pfad, JSON.stringify({ fassung: f, wie: "irgendwann", am: 1 }));
    expect(holeFassung(dir, 7, 1000)).toBeNull();
    writeFileSync(pfad, JSON.stringify({ fassung: f, wie: "laufend", am: "heute" }));
    expect(holeFassung(dir, 7, 1000)).toBeNull();
    writeFileSync(pfad, "null");
    expect(holeFassung(dir, 7, 1000)).toBeNull();
  }));

  test("eine neue Belegung desselben Slots löscht die alte, fremde Slots bleiben", () => mitDir((dir) => {
    const f = baueFassung(eingang());
    halteFassung(dir, 7, 1000, f, "laufend");
    halteFassung(dir, 8, 1000, f, "laufend");
    halteFassung(dir, 7, 2000, f, "nachfolge");
    expect(readdirSync(join(dir, FASSUNG_ORDNER)).sort()).toEqual(["7-2000.json", "8-1000.json"]);
    expect(holeFassung(dir, 7, 1000)).toBeNull();
    expect(holeFassung(dir, 7, 2000)?.wie).toBe("nachfolge");
    expect(holeFassung(dir, 8, 1000)?.wie).toBe("laufend");
  }));

  test("Slot 1 räumt nicht Slot 14 ab (Präfix 1- gegen 14-)", () => mitDir((dir) => {
    const f = baueFassung(eingang());
    halteFassung(dir, 14, 1000, f, "laufend");
    halteFassung(dir, 1, 2000, f, "laufend");
    expect(holeFassung(dir, 14, 1000)?.wie).toBe("laufend");
  }));

  test("erneutes Halten derselben Belegung überschreibt und lässt keine Reste (.tmp) liegen", () => mitDir((dir) => {
    halteFassung(dir, 7, 1000, baueFassung(eingang()), "laufend");
    const f2 = baueFassung(eingang({ aufgabe: [textAbschnitt("aufgabe", "Queue-Zeile t1", "ZIEL: etwas anderes")] }));
    halteFassung(dir, 7, 1000, f2, "nachfolge");
    expect(holeFassung(dir, 7, 1000)?.fassung.hash).toBe(f2.hash);
    expect(readdirSync(join(dir, FASSUNG_ORDNER))).toEqual(["7-1000.json"]);
  }));
});

describe("was Fleet selbst in den Start legt, zählt im Hash", () => {
  test("modus, werkzeuge, einstellungen und systemzusatz ändern den Hash, wenn sie sich ändern", () => {
    const a = baueFassung(eingang());
    const mit = (darf: FassungEingang["darf"], liest = eingang().liest) => baueFassung(eingang({ darf, liest })).hash;
    const basis = [...eingang().darf];
    const modus = textAbschnitt("modus", "PERMISSION_MODE", "auto", false);
    const werkzeuge = textAbschnitt("werkzeuge", "SESSION_TOOLS", "--tools Read\n--disallowedTools keine", false);
    const einstellungen = textAbschnitt("einstellungen", "--settings", "{}", false);
    const voll = mit([...basis, modus, werkzeuge, einstellungen]);
    expect(voll).not.toBe(a.hash);
    expect(mit([...basis, textAbschnitt("modus", "PERMISSION_MODE", "default", false), werkzeuge, einstellungen])).not.toBe(voll);
    expect(mit([...basis, modus, textAbschnitt("werkzeuge", "SESSION_TOOLS", "--tools Read,Edit\n--disallowedTools keine", false), einstellungen]))
      .not.toBe(voll);
    expect(mit([...basis, modus, werkzeuge, textAbschnitt("einstellungen", "--settings", '{"a":1}', false)])).not.toBe(voll);
    expect(mit([...basis, modus, werkzeuge])).not.toBe(voll);
    const zusatz = (text: string) => [...eingang().liest, textAbschnitt("systemzusatz", "sessionListCut", text, false)];
    expect(mit(basis, zusatz("Zeile A"))).not.toBe(mit(basis, zusatz("Zeile B")));
    expect(mit(basis, zusatz("Zeile A"))).not.toBe(a.hash);
  });
});

// ---- ab hier läuft server.ts in einem Kindprozess mit eigenem Zustand (wie server/fassung.test.ts) ----

// tmux liegt je nach Maschine nicht im Standard-PATH: sein Ordner geht mit, sonst gäbe es keine Pane
const TMUX_DIR = dirname(Bun.which("tmux") ?? "/usr/bin/tmux");
// DIE LOKALE BINDUNG DES TESTS (server/eigenes-setup.ts#readListCut): ein Listenschnitt mit jeder Herkunft und jedem `keep`, unter dem HOME
// des Kindprozesses dort, wo der Server ihn sucht (~/.config/claude-fleet/listenschnitt.json)
const LISTENSCHNITT = [
  { name: "audit", from: "user-command" }, { name: "handoff", from: "user-command", keep: ["main", "orchestrator"] },
  { name: "fleet-befehl", from: "fleet-command", keep: ["main", "orchestrator"] }, { name: "anthropic-skills:docx", from: "synced-skill" },
  { name: "init", from: "bundled" }, { name: "e2e-runner", from: "user-agent" },
];
const runServer = async (script: string, dir: string, env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> => {
  mkdirSync(join(dir, "home", ".config", "claude-fleet"), { recursive: true });
  writeFileSync(join(dir, "home", ".config", "claude-fleet", "listenschnitt.json"), JSON.stringify(LISTENSCHNITT));
  // each child's tmux in a folder of its own, held up the way srv holds the live server (server/tmux-testsocket.ts)
  const T = tmuxTestSocket("startfassung", { legacy: /^startfassung\d+$/ });
  T.hold();
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
    env: { PATH: `${TMUX_DIR}:/usr/local/bin:/usr/bin:/bin`, HOME: join(dir, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1", FLEET_PORT: "8793",
      FLEET_SOCK: T.sock, ...T.env, FLEET_STATE_DIR: join(dir, "state"), FLEET_CMD: "claude",
      FLEET_CLAUDE_PROJECTS_DIR: join(dir, "home", ".claude", "projects"), FIX_REPO: join(dir, "repo"), ...env } });
  const code = await Promise.race([proc.exited, Bun.sleep(150_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
  T.close();
  return { code, stdout: await new Response(proc.stdout).text(), stderr: await new Response(proc.stderr).text() };
};

const gitRepo = (dir: string): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "AGENTS.md"), "AGENTS fixture\n");
  writeFileSync(join(dir, "CLAUDE.md"), "Projektregel fixture\n");
  Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
  Bun.spawnSync(["git", "add", "."], { cwd: dir });
  Bun.spawnSync(["git", "-c", "user.email=f@f.f", "-c", "user.name=f", "commit", "-qm", "init"], { cwd: dir });
};

interface Abschnitt { id: string; text: string | null; quelle?: string | null }
interface Teil { id: string; abschnitte: Abschnitt[] }
interface Antwort { hash: string; teile: Teil[] }
const abschnitt = (f: Antwort, teil: string, id: string): Abschnitt | undefined =>
  f.teile.find((t) => t.id === teil)?.abschnitte.find((a) => a.id === id);

describe("Fleets eigene Zeilen in der Fassung", () => {
  test("Claude-Rollen tragen modus, werkzeuge, einstellungen, mcp und systemzusatz; ein anderer Harness trägt keinen Systemzusatz", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-srv-"));
    try {
      gitRepo(join(dir, "repo"));
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const repoRoot = process.env.FIX_REPO;
        const neu = (rolle, harness) => S.fassungFuerNeuenPlan({ rolle, harness, modell: null, effort: null, repoRoot });
        // frei: ein Sitz ohne Rolle in Fleets eigenem Repo; eigen: derselbe im fremden Repo der Fixture, also im eigenen Setup
        const fassungen = { lane: await neu("lane", "claude"), orch: await neu("orchestrator", "claude"),
          frei: await S.fassungFuerNeuenPlan({ rolle: "nur-ordner", harness: "claude", modell: null, effort: null, repoRoot: ${JSON.stringify(ROOT)} }),
          eigen: await neu("nur-ordner", "claude"), codex: await neu("lane", "codex") };
        // der Modus, den Claude Code in diesem Ordner ohne --permission-mode wählt, mit denselben Einstellungen (Nutzer: home/.claude)
        const { eigenerStartModus } = await import(${JSON.stringify(join(ROOT, "server/fassung-umfeld.ts"))});
        const claudeWaehlt = eigenerStartModus((await import("node:fs")).realpathSync(repoRoot), process.env.HOME + "/.claude").modus;
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ fassungen, claudeWaehlt }));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const got = JSON.parse(readFileSync(out, "utf8")) as { fassungen: Record<"lane" | "orch" | "frei" | "eigen" | "codex", Antwort>; claudeWaehlt: string };
      const { lane, orch, frei, eigen, codex } = got.fassungen;
      for (const f of [lane, orch, frei]) {
        expect(abschnitt(f, "darf", "modus")?.text ?? "").not.toBe("");
        expect(abschnitt(f, "darf", "werkzeuge")?.text).toContain("--disallowedTools");
        expect(abschnitt(f, "darf", "einstellungen")?.text).toContain("skillOverrides");
        expect(abschnitt(f, "darf", "mcp")?.text).toContain("--mcp-config keine");
        expect(abschnitt(f, "liest", "systemzusatz")?.text ?? "").not.toBe("");
      }
      expect(abschnitt(lane, "darf", "mcp")?.text).toContain("--strict-mcp-config ja");
      expect(abschnitt(frei, "darf", "mcp")?.text).toContain("--strict-mcp-config nein");
      expect(abschnitt(lane, "darf", "werkzeuge")?.text).not.toBe(abschnitt(orch, "darf", "werkzeuge")?.text);
      expect(new Set([lane.hash, orch.hash, frei.hash, eigen.hash]).size).toBe(4);
      // DAS EIGENE SETUP: kein Modus auf der Zeile, kein Schnitt, nichts am Systemprompt, kein Modell von Fleet; die Ansicht
      // nennt, was Fleet dazulegt, und als Modus den, den Claude Code dann wählt (W3 Auftrag 21/22, server/fassung-umfeld.ts#eigenerStartModus);
      // ohne Einstellung in der Fixture ist das Claude Codes eingebaute Voreinstellung auto
      expect(abschnitt(eigen, "darf", "modus")?.text).toBe(got.claudeWaehlt);
      expect(abschnitt(eigen, "darf", "modus")?.quelle).toBe("server/fassung-umfeld.ts#eigenerStartModus");
      expect(abschnitt(eigen, "darf", "werkzeuge")?.text).toBe("--tools alle eingebauten\n--disallowedTools keine");
      // ...außer den Leseregeln des Owner-Schlüssels (Strang DD): nur sie, als Deny im --settings
      const eigenEinst = JSON.parse(abschnitt(eigen, "darf", "einstellungen")?.text ?? "{}") as { permissions?: { allow: string[]; deny: string[] } };
      expect(Object.keys(eigenEinst)).toEqual(["permissions"]);
      expect(eigenEinst.permissions?.allow).toEqual([]);
      expect(eigenEinst.permissions?.deny.every((r) => /^Read\(\/\/.+\/(fleet\.json\*|\.env\*)\)$/.test(r))).toBe(true);
      // ...und auch die Zeile der Server-Rechte nicht: das einfache Claude Code im eigenen Ordner bekommt nichts von Fleet, bis es angeschaltet wird (Owner 1.11.)
      expect(abschnitt(eigen, "liest", "systemzusatz")?.text ?? "").toBe("");
      expect(abschnitt(eigen, "wer", "modell")?.text).toContain("deins aus den Claude-Code-Einstellungen");
      const minimum = abschnitt(eigen, "darf", "eigenes-setup")?.text ?? "";
      for (const teil of ["--session-id", "FLEET_SELF_TOKEN", "PATH"]) expect(minimum).toContain(teil);
      expect(abschnitt(frei, "darf", "eigenes-setup")).toBeUndefined();
      // ohne Wahl gibt Fleet nichts mit, und das steht als eigener Zustand da (Owner 23.10. ~22:30)
      expect(abschnitt(eigen, "darf", "mitgegeben")?.text).toBe("nothing");
      expect(abschnitt(frei, "darf", "mitgegeben")).toBeUndefined();
      expect(abschnitt(codex, "darf", "modus")).toBeUndefined();
      expect(abschnitt(codex, "liest", "systemzusatz")?.text).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// DIE ZEILE UND DIE FASSUNG BLEIBEN GLEICH: was fassungFleetStart als Fleets eigene Zeilen in die fünf Teile schreibt, steht auf der Zeile, die
// slotCmd/agentCmd baut. Ändert jemand die Zeile (neues Flag, anderer Modus) und die Fassung nicht mit, wird dieser Test rot.
// Gebaut wird mit denselben Eingaben (Rolle, Rechte, Pack-MCP, Browser-MCP); ob ensureSlot dieselben Eingaben wählt, zeigt beweise/schritt-1.sh.
const zerlege = (zeile: string): string[] => {
  const tokens: string[] = [];
  let tok = "", offen = false, i = 0;
  while (i < zeile.length) {
    const c = zeile[i]!;
    if (c === "'") { offen = true; const e = zeile.indexOf("'", i + 1); tok += zeile.slice(i + 1, e); i = e + 1; }
    else if (c === "\\") { offen = true; tok += zeile[i + 1] ?? ""; i += 2; }
    else if (/\s/.test(c) || c === ";") { if (offen) tokens.push(tok); tok = ""; offen = false; i++; if (c === ";") tokens.push(";"); }
    else { offen = true; tok += c; i++; }
  }
  if (offen) tokens.push(tok);
  return tokens;
};

// eine Vorlagenzeile mit `{adresse}`-Platzhaltern als Muster für die Zeile, in der sie ausgefüllt steht
const alsMuster = (vorlage: string): RegExp =>
  new RegExp(`^${vorlage.split(/\{[A-Za-z]+\}/).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?")}$`, "s");

// zweimal: auf dem Live-Server und auf einer Instanz mit echten Sitzen (FLEET_NO_BYPASS: alle Rollen in auto, dazu die Deny-Regeln REAL_SEAT_DENY neben den
// Rechten des Sitzes). Ohne dass die Fassung das mitrechnet, zeigte der gezeigte Hash eines echten Sitzes bypassPermissions und keine Regeln, die Zeile aber auto.
describe("die Fassung und die Zeile des Spawns", () => {
  for (const [wo0, env] of [["", {}], [" auf einer Instanz mit echten Sitzen (FLEET_NO_BYPASS)", { FLEET_NO_BYPASS: "1" }]] as const)
  test(`modus, werkzeuge, einstellungen, mcp und systemzusatz der Fassung stehen so auf der Zeile von slotCmd${wo0}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-zeile-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const rechteWahl = [null, { stufe: "bauen", an: [], aus: [] }, { stufe: "lesen", an: [], aus: [] }];
        const mcpWahl = [[], [{ name: "n1", command: "bun", args: ["x.ts", "it's"] }]];
        const faelle = [];
        // jeder Zweig der Excludes (server.ts#startExcludes): Orchestratorin, Server-Checkout, Bau-Sitz, Lane und freier Sitz in Fleets Repo,
        // eigenes Setup, und jede Rolle außerhalb von Fleets Repo
        for (const [listRole, bau, fleetRepo, checkout] of [["lane", false, false, false], ["lane", false, true, false], ["main", false, false, false],
          ["main", false, true, false], ["main", false, true, true], ["orchestrator", false, false, false], ["orchestrator", false, true, true],
          ["generic", false, false, false], ["generic", true, false, false], ["generic", false, true, false], ["generic", true, true, false],
          ["generic", false, true, true]])
          for (const rechte of rechteWahl) for (const packMcp of mcpWahl) for (const browserMcp of [true, false]) {
            const fleet = S.fassungFleetStart(listRole, rechte, { browserMcp, packMcp }, bau, fleetRepo, [], null, null, false, null, checkout);
            // ensureSlot gibt der Orchestratorin ihren Start als Datei (server.ts#orchestratorStartDatei), keiner anderen Rolle
            const startDatei = listRole === "orchestrator" ? "/fixture/orchestrator-start.md" : null;
            const zeile = S.slotCmd("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", false, "claude-opus-5-5", null, browserMcp, checkout, packMcp, listRole, false, null, rechte, null, null, null, bau, startDatei, fleetRepo);
            faelle.push({ listRole, bau, fleetRepo, checkout, rechte, packMcp: packMcp.length, browserMcp, fleet, zeile, home: process.env.HOME });
          }
        await Bun.write(${JSON.stringify(out)}, JSON.stringify(faelle));
        process.exit(0);
      `;
      const r = await runServer(script, dir, env);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      type Fall = { listRole: string; bau: boolean; fleetRepo: boolean; checkout: boolean; rechte: unknown; packMcp: number; browserMcp: boolean; zeile: string; home: string;
        fleet: { zusatz: { text: string | null }; start: { text: string | null } | null; darf: { id: string; text: string | null }[] } };
      const faelle = JSON.parse(readFileSync(out, "utf8")) as Fall[];
      expect(faelle).toHaveLength(144);
      for (const f of faelle) {
        const wo = `${f.listRole}${f.bau ? " (baut)" : ""}${f.fleetRepo ? " (in Fleets Repo)" : ""}${f.checkout ? " (im Server-Checkout)" : ""} rechte=${JSON.stringify(f.rechte)} mcp=${f.packMcp} browser=${f.browserMcp}`;
        const gleich = (fassung: unknown, zeile: unknown): void => { expect({ wo, wert: fassung }).toEqual({ wo, wert: zeile }); };
        const tokens = zerlege(f.zeile);
        const flag = (name: string): string | null => { const i = tokens.indexOf(name); return i < 0 ? null : tokens[i + 1] ?? ""; };
        const darf = (id: string): string => f.fleet.darf.find((a) => a.id === id)?.text ?? `(Abschnitt ${id} fehlt)`;
        // ein Sitz ohne Rolle außerhalb von Fleets Repo startet im eigenen Setup (server/eigenes-setup.ts): keinen Modus auf der Zeile
        const eigen = f.listRole === "generic" && !f.fleetRepo;
        // ...außer auf einer Instanz mit echten Sitzen: dort läuft jeder echte Sitz in auto (testinstanz-claude.sh)
        // die Fassung nennt den Modus der Zeile; ohne einen auf der Zeile und ohne Ordner (hier keiner) sagt sie, dass deiner gilt
        if (eigen) { gleich(flag("--permission-mode"), "FLEET_NO_BYPASS" in env ? "auto" : null);
          if ("FLEET_NO_BYPASS" in env) gleich(darf("modus"), flag("--permission-mode")); else gleich(darf("modus").startsWith("eigenes Setup"), true); }
        else {
          gleich(darf("modus"), flag("--permission-mode"));
          if ("FLEET_NO_BYPASS" in env) gleich(darf("modus"), "auto");
          else if (f.listRole === "orchestrator") gleich(darf("modus"), "bypassPermissions");
        }
        gleich(darf("werkzeuge"), `--tools ${flag("--tools") ?? "alle eingebauten"}\n--disallowedTools ${flag("--disallowedTools") ?? "keine"}`);
        // --settings: skillOverrides und Rechte wörtlich; die Auto-Mode-Umgebung als Vorlage ohne Adressen (`{fleetUrl}` …), also jede Zeile der Zeile
        // passt der Reihe nach auf eine Vorlagenzeile, und was die Zeile weglässt, sind nur die Hub-Zeilen (ohne Hub gibt es sie dort nicht)
        const zeileSet = JSON.parse(flag("--settings") ?? "{}") as { claudeMdExcludes?: string[]; skillOverrides?: unknown; permissions?: unknown; autoMode?: { environment?: string[] } };
        const fassungSet = JSON.parse(darf("einstellungen")) as { claudeMdExcludes?: string[]; skillOverrides?: unknown; permissions?: unknown; autoMode?: { environment: string[] } };
        gleich(fassungSet.skillOverrides ?? {}, zeileSet.skillOverrides ?? {});
        gleich(eigen ? [zeileSet.skillOverrides, zeileSet.autoMode, f.zeile.includes("FLEET LIST CUT")] : null, eigen ? [undefined, undefined, false] : null);
        // die Excludes jedes Zweigs, Eintrag für Eintrag (beide lesen server.ts#startExcludes). MUTATION: fassungFleetStart rechnet sie wieder
        // selbst (`bau ? ~/AGENTS.md` plus die eigenen Regeln) ⇒ rot für die Orchestratorin (2 statt 6), den Server-Checkout und die Lane in Fleets Repo
        gleich(fassungSet.claudeMdExcludes ?? null, zeileSet.claudeMdExcludes?.map((pfad) => pfad.replace(f.home, "~")) ?? null);
        gleich(fassungSet.permissions ?? null, zeileSet.permissions ?? null);
        const deny = (zeileSet.permissions as { deny?: string[] } | undefined)?.deny ?? [];
        gleich("FLEET_NO_BYPASS" in env ? deny.slice(-REAL_SEAT_DENY.length) : null, "FLEET_NO_BYPASS" in env ? [...REAL_SEAT_DENY] : null);
        const vorlage = (fassungSet.autoMode?.environment ?? []).map(alsMuster);
        let at = 0;
        for (const eintrag of zeileSet.autoMode?.environment ?? []) {
          while (at < vorlage.length && !vorlage[at]!.test(eintrag)) at++;
          gleich(at < vorlage.length, true);
          at++;
        }
        const mcp = darf("mcp");
        gleich(mcp.startsWith("--strict-mcp-config ja"), tokens.includes("--strict-mcp-config"));
        const config = f.packMcp ? mcp.split("\n").slice(1).join("\n") : null;
        gleich(config === null ? tokens.includes("--mcp-config") : f.zeile.includes(config), config !== null);
        gleich((flag("--append-system-prompt") ?? "").startsWith(f.fleet.zusatz.text ?? "(kein Systemzusatz)"), true);
        gleich(f.fleet.start !== null, flag("--append-system-prompt-file") !== null);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// EIN SITZ, DER BAUT, STARTET SCHLANK (Kostenprüfung 23.10., Paket 1): ohne die Werkzeuge, die in 62 Bau-Sessions niemand rief, ohne die
// Codex-Fassung der globalen Regeln; seine MCP-Server bleiben (Playwright nutzen 14 von 56 Bau-Sitzen). Eine freie Session behält ihre Werkzeuge.
// Die Codex-Fassung (~/AGENTS.md) lässt seit E10 jeder Sitz in Fleets Repo aus, die freie Session in einem Worktree auch (Probe 24.10.: sonst lädt sie).
describe("ein Sitz, der baut, gegen eine freie Session", () => {
  test("die Zeile des Bau-Sitzes nimmt sechs Werkzeuge und ~/AGENTS.md heraus, die freie Session behält die Werkzeuge, nicht ~/AGENTS.md", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-bau-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const zeile = (browserMcp, bau, fleetRepo = false, rolle = "generic", checkout = false) => S.slotCmd("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", false, null, null, browserMcp, checkout, [], rolle, false, null, null, null, null, null, bau, null, fleetRepo);
        // beide in Fleets Repo: außerhalb startet ein Sitz ohne Rolle im eigenen Setup (der Fall darunter)
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ bau: zeile(true, true, true), frei: zeile(true, false, true), home: process.env.HOME,
          // in Fleets Repo: der Bau-Sitz, die freie Session, die Session im Checkout und die Orchestratorin
          fleet: [zeile(true, true, true), zeile(true, false, true), zeile(true, false, true, "main", true), zeile(true, false, true, "orchestrator")] }));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const z = JSON.parse(readFileSync(out, "utf8")) as { bau: string; frei: string; home: string; fleet: string[] };
      const flag = (zeile: string, name: string): string | null => { const t = zerlege(zeile); const i = t.indexOf(name); return i < 0 ? null : t[i + 1] ?? ""; };
      const tools = flag(z.bau, "--tools")!.split(",");
      // die Liste steht in einer Datei, damit ein Eintrag ohne Codeänderung zurückkommt
      expect(tools).toEqual((JSON.parse(readFileSync(join(ROOT, ".fleet/sitz-werkzeuge.json"), "utf8")) as { bau: string[] }).bau);
      for (const weg of ["Artifact", "Workflow", "AskUserQuestion", "SendFeedback", "ReportFindings", "ListAgents"]) expect(tools).not.toContain(weg);
      for (const bleibt of ["Bash", "Read", "Edit", "Write", "Agent", "Skill", "ToolSearch", "Monitor"]) expect(tools).toContain(bleibt);
      expect((JSON.parse(flag(z.bau, "--settings")!) as { claudeMdExcludes: string[] }).claudeMdExcludes).toContain(`${z.home}/AGENTS.md`);
      expect(zerlege(z.bau)).not.toContain("--strict-mcp-config");
      expect(flag(z.frei, "--tools")).toBeNull();
      expect((JSON.parse(flag(z.frei, "--settings")!) as { claudeMdExcludes: string[] }).claudeMdExcludes).toContain(`${z.home}/AGENTS.md`);
      expect(zerlege(z.frei)).not.toContain("--strict-mcp-config");
      // EIN SITZ IN FLEETS REPO lässt die eigenen Regeln des Owners aus, ihre Codex-Fassung eingeschlossen, jede Rolle
      for (const zeile of z.fleet)
        expect((JSON.parse(flag(zeile, "--settings")!) as { claudeMdExcludes: string[] }).claudeMdExcludes)
          .toEqual(expect.arrayContaining([`${z.home}/AGENTS.md`, `${z.home}/.claude/CLAUDE.md`, `${z.home}/.claude/rules/**`]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// EIN SITZ IM EIGENEN SETUP (Owner 23.10. ~22:00, server/eigenes-setup.ts): wer sein eigenes Repo in Fleet öffnet, bekommt die Zeile eines
// `claude` von Hand plus Fleets Minimum — keinen Listenschnitt, keinen Modus, keine Werkzeugliste, keinen Text von Fleet, kein Modell von Fleet.
// Ob der Sitz baut (ein Branch-Worktree), ändert daran nichts. In Fleets Repo trägt dieselbe Rolle weiter den Schnitt der Bindung.
describe("ein Sitz im eigenen Setup", () => {
  test("die Zeile ist die eines claude von Hand plus Session-ID; eine Wahl am Sitz kommt dazu; in Fleets Repo bleibt der Schnitt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-eigen-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const zeile = (model, effort, bau, fleetRepo, rechte = null, mode = null) => S.slotCmd("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", false, model, effort, true, false, [], "generic", false, null, rechte, null, null, null, bau, null, fleetRepo, mode);
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ path: process.env.PATH,
          nackt: zeile(null, null, false, false), baut: zeile(null, null, true, false), gewaehlt: zeile("claude-haiku-5-5", "low", false, false),
          rechte: zeile(null, null, false, false, { stufe: "lesen", an: [], aus: [] }), fleet: zeile(null, null, false, true),
          modus: zeile(null, null, false, false, null, "auto"), fleetModus: zeile(null, null, false, true, null, "plan") }));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const z = JSON.parse(readFileSync(out, "utf8")) as Record<"path" | "nackt" | "baut" | "gewaehlt" | "rechte" | "fleet" | "modus" | "fleetModus", string>;
      // Fleets Minimum trägt die Leseregeln des Owner-Schlüssels (Strang DD, server/eigenes-setup.ts#EIGENES_SETUP_MINIMUM); ihren Satz nur neben
      // anderem Text von Fleet, ein Start ohne Wahl bleibt ohne Text (server/rechte.ts#schluesselSatzDabei)
      const q = (t: string): string => `'${t.replaceAll("'", "'\\''")}'`;
      const state = join(dir, "state");
      const root = join(import.meta.dir, ".."), both = (p: string): string[] => [...new Set([p, realpathSync(dirname(p)) + "/" + basename(p)])];
      const key = [...both(state).flatMap((d) => [`Read(/${d}/fleet.json*)`, `Read(/${d}/.env*)`]), ...both(root).map((c) => `Read(/${c}/.env*)`),
        ...both(`${root}.worktrees`).map((w) => `Read(/${w}/*/.env*)`)];
      const minimum = (anhang: string | null): string => `${anhang === null ? "" : ` --append-system-prompt ${q(anhang)}`} --settings ${q(JSON.stringify({ permissions: { allow: [], deny: key } }))}`;
      const kopf = `export PATH='${z.path}'; claude --session-id aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
      expect(z.nackt).toBe(`${kopf}${minimum(null)}; exec /bin/sh`);
      expect(z.baut).toBe(z.nackt);
      expect(z.gewaehlt).toBe(`${kopf} --model 'claude-haiku-5-5' --effort 'low'${minimum(null)}; exec /bin/sh`);
      expect(z.fleet).toContain("--prompt-suggestions false");
      // ein gewählter Modus kommt dazu, auto mit seinem einen Satz, dem Zeiger auf die Fälle des Klassifizierers (Prüfer Schritt 4 Runde 2 D3),
      // und nichts sonst; in Fleets Repo ersetzt er den der Rolle
      expect(z.modus).toBe(`${kopf} --permission-mode 'auto'${minimum(`${KLASSIFIZIERER_ZEIGER}\n\n${SCHLUESSEL_SATZ}`)}; exec /bin/sh`);
      expect(z.fleetModus).toContain("--permission-mode 'plan'");
      expect(z.fleetModus).not.toContain("--permission-mode 'auto'");
      // die AUTO-MODE-Zeile folgt dem Modus auf der Zeile, nicht der Rolle (Mangel 144)
      expect(z.fleet).toContain("AUTO-MODE:");
      expect(z.fleetModus).not.toContain("AUTO-MODE:");
      // eine Wahl am Sitz bringt ihre Regeln und ihren Satz, nie den Schnitt oder den Modus
      for (const da of ["--settings", "--append-system-prompt", "FLEET RIGHTS"]) expect(z.rechte).toContain(da);
      for (const weg of ["FLEET LIST CUT", "skillOverrides", "--permission-mode", "--disallowedTools", "AUTO-MODE", "autoMode"]) expect(z.rechte).not.toContain(weg);
      // in Fleets Repo: der Schnitt der Bindung, der Modus und Fleets Modell wie bisher
      for (const da of ["FLEET LIST CUT (main,", '"anthropic-skills:docx":"off"', "--disallowedTools 'Agent(e2e-runner)'", "--permission-mode 'auto'", "--model '"])
        expect(z.fleet).toContain(da);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// DER ECHTE START: die Tür /api/slots/:id/open mit den Feldern, die das Fenster schickt (rechte, profil, bibliothek, Unterordner), gegen die
// Vorschau, die es dafür zeigte. Abnahme 22.10.: ohne diese Felder war „gezeigt = laufend“ nur für den nackten Start wahr. Der Kindprozess ruft
// den Handler von server.ts (serveOptions.fetch) wie die Route-Handler-Tests in server/load.test.ts; die Panes laufen auf einem eigenen
// tmux-Socket mit `true` als Agent.
interface Lauf { umfeld?: Record<string, { text: string | null; eigentum: string | null }> | null; ohneSitz?: string; liest?: string; rolle?: string; freigabe?: number; gedaechtnis?: string | null; paneNachHeal?: boolean; fremdWeg?: boolean; fremdZurueck?: boolean; mcp: string | null; paneVorHalten?: boolean; slotNachher?: number; tmuxNachher?: boolean; dateiNachher?: boolean; schritt: string; vorschau: string | null; vorschauStartbar: boolean | null; open: number; offenBody: Record<string, unknown> | null; laufend: string | null; festgehalten: boolean }
describe("gezeigt = laufend für jeden Start, den das Fenster macht", () => {
  const dir = mkdtempSync(join(tmpdir(), "start-fassung-tuer-"));
  let laeufe: Record<string, Lauf> = {};
  let abbruch = "";
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  beforeAll(async () => {
    gitRepo(join(dir, "repo"));
    mkdirSync(join(dir, "repo", "unter", "ordner"), { recursive: true });
    writeFileSync(join(dir, "repo", "unter", "CLAUDE.md"), "Regel im Unterordner\n");
    mkdirSync(join(dir, "state"), { recursive: true });
    mkdirSync(join(dir, "home", ".claude", "hooks"), { recursive: true });
    // ein eigener Hook des Owners: die Fassung liest ihn aus ~/.claude/settings.json, ohne ihn auszuführen
    writeFileSync(join(dir, "home", ".claude", "hooks", "wache.sh"), "#!/bin/sh\nexit 0\n");
    writeFileSync(join(dir, "home", ".claude", "settings.json"), JSON.stringify({ model: "opus",
      hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "~/.claude/hooks/wache.sh" }] }] } }));
    writeFileSync(join(dir, "state", SPEICHER_DATEI), JSON.stringify({ fassungen: [], packs: [], profile: [
      { id: "planer", rolle: "nur-ordner", schiene: "session", name: "Planer", datei: { titel: "planer.md", v: 2, pfad: "eigene Datei",
        abschnitte: [{ titel: "# Planer", text: "Du setzt selten ein Ziel." }] } }],
      // eine importierte Konstellation mit einem Sitz, der mitbringt, was er liest, darf und im Notizbuch hat (server/sitz-reise.ts#sitzDerTuer)
      konstellationen: [{ id: "reise", name: "Reise", abgeleitetVon: "a".repeat(64), positionen: [{ id: "bauer", name: "Bauer", sitz: {
        liest: [{ id: "reise-pack", weg: "start", quellen: [{ pfad: "docs/x.md", anker: "A" }], wofuer: "zeigen", text: "Das Pack, das mit der Datei reiste." }],
        persoenlich: [], darf: { rechte: { stufe: "lesen", an: [], aus: [] }, modus: "auto" },
        notizbuch: { index: "# Notizen\n- das Notizbuch reiste mit\n", notizen: [], daheim: 0 } } }] },
      // ...und einer mit ROLLENSTEIN (Schritt 3): Kennung am Sitz, Bundel unter darf.rolle erbeten, Starttext im Profil, Richtung als leerer Platz
      { id: "steine", name: "Steine", abgeleitetVon: "b".repeat(64), positionen: [{ id: "baumeisterin", name: "Baumeisterin",
        profil: { id: "setup-baumeisterin", rolle: "nur-ordner", schiene: "session", name: "Baumeisterin",
          datei: { titel: "Baumeisterin", v: 1, pfad: "setup", abschnitte: [{ titel: "", text: "Du baust mit Stein." }] } },
        sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto", rolle: ["seat.open", "land.branch"] },
          rolle: "baumeisterin", richtung: { text: null, personal: true } } }] }] }));
    // DAS IMPORTIERTE REGAL: der Rollenstein des Rollensitzes liegt im Regal des Zustandsverzeichnisses (server/setup-datei.ts#liesShelf)
    const rollenStein: Omit<SetupRole, "hash"> = { id: "baumeisterin", name: "Baumeisterin",
      start: { titel: "Baumeisterin", text: "Du baust mit Stein." }, rights: ["seat.open", "land.branch"], packs: [] };
    schreibShelf(join(dir, "state"), { version: 1, packs: [], concepts: [], roles: [{ ...rollenStein, hash: roleHash(rollenStein) }] });
    const out = join(dir, "out.json");
    const script = `
      const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
      const owner = "tuertest-" + process.pid;
      process.env.FLEET_TOKEN = owner;
      S.adoptTokens();
      const server = { requestIP: () => null };
      const call = async (method, path, body) => {
        const req = new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
          headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}) });
        const res = await S.serveOptions.fetch.call(server, req, server);
        return { status: res.status, body: await res.json().catch(() => null) };
      };
      const repo = process.env.FIX_REPO;
      const laeufe = {};
      // eine Variante so, wie das Fenster sie fährt: Vorschau mit den Wahlen, dann open mit denselben Feldern und dem gezeigten Hash
      const fahre = async (schritt, slot, { cwd = repo, role = "nur-ordner", rechte, profil, bibliothek, fassung, sitz, schwelle } = {}) => {
        const q = new URLSearchParams({ repo: cwd, role, anlass: "neu" });
        if (schwelle !== undefined) q.set("schwelle", String(schwelle));
        if (rechte) q.set("rechte", JSON.stringify(rechte));
        if (profil) q.set("profil", profil);
        if (sitz) q.set("sitz", sitz);
        if (bibliothek !== undefined) { q.set("bibliothek", String(bibliothek)); q.set("bausteine", "bibliothek=" + (bibliothek ? "an" : "aus")); }
        const v = await call("GET", "/api/founding-plan?" + q);
        if (v.status !== 200) throw new Error(schritt + ": Vorschau " + v.status + " " + JSON.stringify(v.body));
        const startbar = v.body.start.startbar;
        const body = { cwd, fassung: fassung ?? v.body.fassungsHash, ...(role === "orchestratorin" ? { label: "Orchestrator" } : {}),
          ...(rechte ? { rechte } : {}), ...(profil ? { profil } : {}), ...(sitz ? { sitz } : {}), ...(schwelle !== undefined ? { schwelle } : {}),
          ...(startbar ? { plan: { hash: v.body.plan.planHash, role, ...(bibliothek !== undefined ? { bausteine: "bibliothek=" + (bibliothek ? "an" : "aus") } : {}) } }
            : bibliothek !== undefined ? { bibliothek } : {}) };
        const o = await call("POST", "/api/slots/" + slot + "/open", body);
        let laufend = null, festgehalten = false, mcp = null, umfeld = null;
        if (o.status === 200) {
          const l = await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend");
          laufend = l.body.hash; festgehalten = !!l.body.festgehalten;
          mcp = l.body.teile.find((t) => t.id === "darf")?.abschnitte.find((a) => a.id === "mcp")?.text ?? null;
          umfeld = Object.fromEntries(l.body.teile.flatMap((t) => t.abschnitte).filter((a) => ["schwelle", "warmhalten", "hooks", "hooks-eigene", "plugins", "cc-einstellungen-eigene"].includes(a.id))
            .map((a) => [a.id, { text: a.text, eigentum: a.eigentum ?? null }]));
        }
        laeufe[schritt] = { mcp, umfeld, schritt, vorschau: v.body.fassungsHash, vorschauStartbar: startbar, open: o.status, offenBody: o.status === 200 ? null : o.body, laufend, festgehalten };
      };
      await fahre("nackt", 3);
      await fahre("rechte", 4, { rechte: { stufe: "bauen", an: [], aus: [] } });
      await fahre("rechte-lesen", 5, { rechte: { stufe: "lesen", an: [], aus: [] } });
      await fahre("profil", 6, { profil: "planer" });
      // die Fixture ist ein fremdes Repo, also eigenes Setup: dort ist die Bibliothek ohne Wahl aus, die Wahl ist „an“
      await fahre("bibliothek-an", 7, { bibliothek: true });
      await fahre("unterordner", 8, { cwd: repo + "/unter" });
      await fahre("alles", 9, { rechte: { stufe: "bauen", an: [], aus: [] }, profil: "planer", bibliothek: false, cwd: repo + "/unter/ordner" });
      // ein Sitz aus einer Datei: Lesestoff und gedeckeltes Darf aus dem Sitz-Block; mit Profil auch das gesäte Notizbuch (nur in ein eigenes, noch leeres)
      await fahre("sitz", 1, { sitz: "reise/bauer" });
      await fahre("sitz-profil", 2, { sitz: "reise/bauer", profil: "planer" });
      const ohneSitz = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, role: "nur-ordner", anlass: "neu" }));
      laeufe.sitz.ohneSitz = ohneSitz.body?.fassungsHash;
      const lesen = await call("GET", "/api/slots/1/fassung?anlass=laufend");
      laeufe.sitz.liest = JSON.stringify(lesen.body?.teile?.find((x) => x.id === "liest")?.abschnitte.map((a) => a.text));
      const lesen2 = await call("GET", "/api/slots/2/fassung?anlass=laufend");
      laeufe["sitz-profil"].gedaechtnis = lesen2.body?.teile?.find((x) => x.id === "liest")?.abschnitte.find((a) => a.id === "gedaechtnis")?.text ?? null;
      // EIN SITZ MIT ROLLENSTEIN: die Fassung nennt ihn unter „Liest › Rolle“ — erst mit erbetenem Bundel, dann, nach der
      // Freigabe des Owners (POST /api/k15/freigabe), mit bestätigtem; der Starttext der Rolle steht einmal, unter „[Zitat entfernt]“.
      // Sein Slot: der der „[Zitat entfernt]“, frei gemacht (16 Slots, alle belegt).
      const liestRolle = async (slot) => {
        const l = await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend");
        const teile = l.body?.teile ?? [];
        return { rolle: JSON.stringify(teile.find((x) => x.id === "liest")?.abschnitte?.find((a) => a.id === "rolle") ?? null),
          liest: JSON.stringify(teile.find((x) => x.id === "liest")?.abschnitte?.map((a) => a.text)) };
      };
      await call("POST", "/api/slots/2/kill", {});
      await fahre("rolle-sitz", 2, { sitz: "steine/baumeisterin" });
      Object.assign(laeufe["rolle-sitz"], await liestRolle(2));
      const frei = await call("POST", "/api/k15/freigabe", { konst: "steine", pos: "baumeisterin" });
      laeufe["rolle-sitz"].freigabe = frei.status;
      await call("POST", "/api/slots/2/kill", {});
      await fahre("rolle-sitz-frei", 2, { sitz: "steine/baumeisterin" });
      Object.assign(laeufe["rolle-sitz-frei"], await liestRolle(2));
      await fahre("orchestratorin-rechte", 10, { role: "orchestratorin", rechte: { stufe: "lesen", an: [], aus: [] } });
      // die Schwelle des Fensters: Vorschau und Tür rechnen sie mit; ändert der Owner sie danach, führt die Route sie nach und nennt es
      await fahre("schwelle", 16, { schwelle: 35 });
      const s16 = await call("GET", "/api/sessions");
      const offen16 = s16.body.slots.find((x) => x.id === 16)?.openedAt;
      const patch = await call("PATCH", "/api/slots/16/handover", { expectedOpenedAt: offen16, thresholdPct: 50 });
      const nach = await call("GET", "/api/slots/16/fassung?anlass=laufend");
      Object.assign(laeufe.schwelle, { patch: patch.status, nachHash: nach.body.hash, nachgefuehrt: nach.body.festgehalten?.nachgefuehrt ?? null,
        startHash: nach.body.festgehalten?.startHash ?? null,
        nachText: nach.body.teile.flatMap((t) => t.abschnitte).find((a) => a.id === "schwelle")?.text ?? null });
      // veraltet: die Vorschau ohne Rechte, der Start mit Rechten -> 409 mit dem Hash, den der Start trüge; nichts ist gestartet
      const nackt = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo, role: "nur-ordner", anlass: "neu" }));
      await fahre("veraltet", 11, { rechte: { stufe: "bauen", an: [], aus: [] }, fassung: nackt.body.fassungsHash });
      const belegt = await call("GET", "/api/slots/11/fassung?anlass=laufend");
      laeufe.veraltet.slotNachher = belegt.status;
      // das Netz allein: die Tür prüft grün, dann ändert sich eine Projektdatei, und die Fassung, die openSlot hält, ist eine andere. Ein Heal-Takt
      // (S.healAlleSlots, im Kindprozess läuft kein Timer) fällt mehrmals zwischen Stempel und Halten; die Pane darf bis zur Prüfung nicht existieren, und danach ist der Slot frei und ohne Datei.
      const tmuxHat = (slot) => Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "has-session", "-t", "s" + slot]).exitCode === 0;
      let paneVorHalten = null;
      S.fassungTestHaken.nachPruefung = async () => { await Bun.write(repo + "/CLAUDE.md", "Projektregel, zwischen Prüfung und Halten geändert\\n"); };
      S.fassungTestHaken.vorHalten = async () => { paneVorHalten = false; for (let i = 0; i < 6; i++) { S.healAlleSlots(); await Bun.sleep(400); if (tmuxHat(12)) paneVorHalten = true; } };
      await fahre("netz", 12);
      S.fassungTestHaken.nachPruefung = undefined; S.fassungTestHaken.vorHalten = undefined;
      const slotNetz = await call("GET", "/api/slots/12/fassung?anlass=laufend");
      const dateien = Bun.spawnSync(["sh", "-c", "ls " + process.env.FLEET_STATE_DIR + "/start-fassungen 2>/dev/null | grep -c '^12-'"]).stdout.toString().trim();
      Object.assign(laeufe.netz, { paneVorHalten, slotNachher: slotNetz.status, tmuxNachher: tmuxHat(12), dateiNachher: dateien !== "0" });
      // die Sperre wird frei: eine Öffnung, die nach dem Stempel abbricht (vorHalten wirft), lässt den Slot nicht für immer ungeheilt
      const warte = async (f, ms = 6000) => { const bis = Date.now() + ms; while (Date.now() < bis) { if (f()) return true; await Bun.sleep(150); } return f(); };
      S.fassungTestHaken.vorHalten = async () => { throw new Error("test: die Öffnung bricht nach dem Stempel ab"); };
      await fahre("abbruch", 15);
      S.fassungTestHaken.vorHalten = undefined;
      S.healAlleSlots();
      laeufe.abbruch.paneNachHeal = await warte(() => tmuxHat(15));
      // die Sperre gilt nur dem eigenen Slot: während eine Öffnung von Slot 13 hält, wird die Pane eines anderen belegten Slots (14, höhere Nummer) geheilt
      await fahre("heilbar", 14);
      S.fassungTestHaken.vorHalten = async () => {
        Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-session", "-t", "s14"]);
        fremdWeg = !tmuxHat(14);
        S.healAlleSlots();
        fremdZurueck = await warte(() => tmuxHat(14));
      };
      let fremdWeg = null, fremdZurueck = null;
      await fahre("fremd", 13);
      S.fassungTestHaken.vorHalten = undefined;
      Object.assign(laeufe.fremd, { fremdWeg, fremdZurueck });
      await Bun.write(${JSON.stringify(out)}, JSON.stringify(laeufe));
      Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
      process.exit(0);
    `;
    const r = await runServer(script, dir, { FLEET_CMD: "true", FLEET_MIGRATE_PCT: "40" });
    if (r.code !== 0) { abbruch = r.stderr.slice(-2000) || r.stdout.slice(-500) || `exit ${r.code}`; return; }
    laeufe = JSON.parse(readFileSync(out, "utf8")) as Record<string, Lauf>;
  }, 200_000);

  test("der Kindprozess lief durch", () => {
    expect(abbruch).toBe("");
  });

  for (const schritt of ["nackt", "rechte", "rechte-lesen", "profil", "bibliothek-an", "unterordner", "alles", "orchestratorin-rechte", "sitz", "sitz-profil", "rolle-sitz", "rolle-sitz-frei", "schwelle"]) {
    test(`${schritt}: open mit dem gezeigten Hash gibt 200, und laufend ist der gezeigte, festgehaltene`, () => {
      const l = laeufe[schritt];
      expect(l?.open).toBe(200);
      expect(l?.laufend).toBe(l?.vorschau ?? "nichts gezeigt");
      expect(l?.festgehalten).toBe(true);
    });
  }

  test("ein Sitz aus einer Datei: der gezeigte Hash trägt sein Pack und unterscheidet sich vom Start ohne Sitz; das gesäte Notizbuch steht im laufenden Sitz", () => {
    expect(laeufe.sitz?.liest).toContain("Das Pack, das mit der Datei reiste.");
    expect(laeufe.sitz?.vorschau).not.toBe(laeufe.sitz?.ohneSitz);
    expect(laeufe["sitz-profil"]?.gedaechtnis).toBe("# Notizen\n- das Notizbuch reiste mit\n");
  });

  test("ein Sitz mit Rollenstein: „Liest › Rolle“ nennt Kennung und Autor, das Bundel heißt erbeten und nach der Freigabe bestätigt; der Starttext steht einmal", () => {
    expect(laeufe["rolle-sitz"]?.freigabe).toBe(200);
    const vorher = JSON.parse(String(laeufe["rolle-sitz"]?.rolle)) as { quelle: string | null; text: string | null };
    expect(vorher.quelle).toBe("Slot.sitz.rolle (role stone from fleet-setup/1)");
    expect(vorher.text).toContain("FLEET ROLE baumeisterin (author: Baumeisterin)");
    expect(vorher.text).toContain("ROLE RIGHTS (step 2 bundle, only requested by the file — not confirmed, the seat starts without them): seat.open, land.branch");
    // die Freigabe des Owners ändert den Satz — der nächste Start desselben Sitzes trägt das Bundel. Seit dem Zug hält der Sitz dann
    // seine Rolle als Rollenstein (Slot.rolleStein): „[Zitat entfernt]“ zeigt dessen Block mit Kennung, Autor, „[Zitat entfernt]“ und den Rechten
    const nachher = JSON.parse(String(laeufe["rolle-sitz-frei"]?.rolle)) as { text: string | null };
    expect(nachher.text).toContain("FLEET ROLE (baumeisterin, author: an imported setup, confirmed by the owner)");
    expect(nachher.text).toContain("ROLE RIGHTS (step 2 bundle, granted to this seat): seat.open — open a seat; land.branch — land its own branch");
    // der Starttext der Rolle steht genau einmal in „Liest“: unter „Eigenes“, nicht nochmal unter „Rolle“ (nichts zweimal zählen)
    const texte = JSON.parse(String(laeufe["rolle-sitz"]?.liest)) as (string | null)[];
    expect(texte.filter((t) => (t ?? "").includes("Du baust mit Stein.")).length).toBe(1);
    expect(vorher.text).not.toContain("Du baust mit Stein.");
  });

  test("die Schwelle des Fensters steht im gezeigten und im laufenden Hash; eine spätere Änderung führt die Route nach und nennt sie", () => {
    const l = laeufe.schwelle as Lauf & { patch: number; nachHash: string; nachgefuehrt: string[] | null; startHash: string | null; nachText: string | null };
    expect(l.umfeld?.schwelle?.text).toBe("Handover at 35 % · due at 40 % · at the threshold: note · note on");
    expect(l.vorschau).not.toBe(laeufe.nackt?.vorschau);
    expect(l.patch).toBe(200);
    expect(l.nachText).toBe("Handover at 50 % · due at 55 % · at the threshold: note · note on");
    expect(l.nachgefuehrt).toEqual(["schwelle"]);
    expect(l.startHash).toBe(l.laufend);
    expect(l.nachHash).not.toBe(l.laufend);
  });

  test("der laufende Sitz zeigt seine Hooks, Einstellungen, Plugins und das Warmhalten, das Eigene des Owners mit seiner Marke", () => {
    const u = laeufe.nackt?.umfeld;
    expect(u?.["hooks-eigene"]).toEqual({ text: expect.stringContaining("PreToolUse · Bash · ~/.claude/hooks/wache.sh\n  script ~/.claude/hooks/wache.sh · 17 B"), eigentum: "owner" });
    expect(u?.["cc-einstellungen-eigene"]?.eigentum).toBe("owner");
    expect(u?.["cc-einstellungen-eigene"]?.text).toContain('"model": "opus"');
    expect(u?.hooks).toEqual({ text: "(no hooks)", eigentum: null });
    expect(u?.plugins).toEqual({ text: "(no plugins)", eigentum: "owner" });
    expect(u?.warmhalten).toEqual({ text: "Keep cache warm: off", eigentum: null });
    // die Orchestratorin hält Fleet warm (keepCacheFleetOn)
    expect(laeufe["orchestratorin-rechte"]?.umfeld?.warmhalten?.text).toStartWith("Keep cache warm: on, after 50 min quiet");
  });

  test("das Netz allein: eine Fassung, die sich nach der Prüfung der Tür bewegt, gibt 409; keine Pane davor, kein Slot, keine Datei danach", () => {
    const l = laeufe.netz;
    expect(l?.open).toBe(409);
    expect(l?.offenBody?.staleHash).toBe(l?.vorschau ?? "nichts gezeigt");
    expect(typeof l?.offenBody?.fassungsHash).toBe("string");
    expect(l?.offenBody?.fassungsHash).not.toBe(l?.vorschau);
    expect(l?.paneVorHalten).toBe(false);
    expect(l?.slotNachher).toBe(400);
    expect(l?.tmuxNachher).toBe(false);
    expect(l?.dateiNachher).toBe(false);
  });

  test("die Sperre wird frei: eine Öffnung, die nach dem Stempel abbricht, lässt den Slot nicht ungeheilt (nach dem Heal-Takt ist die Pane da)", () => {
    expect(laeufe.abbruch?.open).toBe(400);
    expect(laeufe.abbruch?.paneNachHeal).toBe(true);
  });

  test("die Sperre gilt nur dem eigenen Slot: während Slot 13 öffnet, heilt der Takt die gekillte Pane des Slots 14", () => {
    expect(laeufe.fremd?.open).toBe(200);
    expect(laeufe.fremd?.fremdWeg).toBe(true);
    expect(laeufe.fremd?.fremdZurueck).toBe(true);
  });

  test("Rechte, Profil, Bibliothek und Unterordner ändern den gezeigten Hash (die Vorschau rechnet sie mit)", () => {
    const namen = ["nackt", "rechte", "rechte-lesen", "profil", "bibliothek-an", "unterordner", "alles"];
    const hashes = namen.map((k) => laeufe[k]?.vorschau);
    expect(hashes.every((h) => typeof h === "string")).toBe(true);
    expect(namen.filter((k, i) => hashes.indexOf(laeufe[k]?.vorschau) !== i)).toEqual([]);
  });

  test("veraltet: ein gezeigter Hash ohne die Rechte, die der Start mitbringt, gibt 409 mit dem Hash des Starts, und nichts läuft", () => {
    const l = laeufe.veraltet;
    expect(l?.open).toBe(409);
    expect(l?.offenBody?.staleHash).toBe(l?.vorschau && laeufe.nackt?.vorschau);
    expect(l?.offenBody?.fassungsHash).toBe(laeufe.rechte?.vorschau);
    expect((l as Lauf & { slotNachher?: number }).slotNachher).toBe(400);
  });
});

// DER WÄCHTER FÜR DIE BASIS (R11, Mangel M12): ein CLAUDE.md im Ordner oder darüber schaltet Claudes AGENTS.md-Rückfall ab. Ein Sitz
// ohne Rolle in Fleets Repo verlöre so die Basis, und die Fassung sagt es dann, mit der Datei, die sie abschaltet.
describe("ein Sitz ohne Rolle in Fleets Repo, dem ein CLAUDE.md die AGENTS.md nimmt", () => {
  test("die Fassung zeigt „Basis fehlt“ mit dem Pfad; ohne CLAUDE.md oder außerhalb von Fleets Baum schweigt sie", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-basis-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home", ".claude"), { recursive: true });
      const oben = join(dir, "oben"), baum = join(oben, "baum"), sitz = join(baum, "sub");
      mkdirSync(sitz, { recursive: true });
      writeFileSync(join(baum, "AGENTS.md"), "Basis fixture\n");
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const { writeFileSync, rmSync } = await import("node:fs");
        const regeln = (baum) => S.fassungProjektregelnAus(${JSON.stringify(sitz)}, "claude", false, false, false, baum)[0];
        const ohne = regeln(${JSON.stringify(baum)});
        writeFileSync(${JSON.stringify(join(oben, "CLAUDE.md"))}, "eine Regel von oben\\n");
        const mit = regeln(${JSON.stringify(baum)});
        const fremd = regeln(null);
        rmSync(${JSON.stringify(join(oben, "CLAUDE.md"))});
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ ohne, mit, fremd,
          fleet: await S.fleetBaumVon(${JSON.stringify(ROOT)}), draussen: await S.fleetBaumVon(${JSON.stringify(sitz)}) }));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      type Regeln = { quelle: string | null; grund?: string };
      const z = JSON.parse(readFileSync(out, "utf8")) as { ohne: Regeln; mit: Regeln; fremd: Regeln; fleet: string | null; draussen: string | null };
      const real = (pfad: string): string => Bun.spawnSync(["realpath", pfad]).stdout.toString().trim();
      // ohne CLAUDE.md lädt Claude die AGENTS.md, und kein Hinweis steht da
      expect(z.ohne.quelle).toContain("AGENTS.md");
      expect(z.ohne.grund ?? "").not.toContain("Basis fehlt");
      // mit CLAUDE.md darüber fehlt sie, und die Fassung nennt die Datei und ihren Ordner
      expect(z.mit.quelle).not.toContain("AGENTS.md");
      expect(z.mit.grund).toBe(`Basis fehlt: CLAUDE.md in ${oben} schaltet ${baum}/AGENTS.md ab`);
      // außerhalb von Fleets Baum gibt es keine Basis, die fehlen könnte
      expect(z.fremd.grund ?? "").not.toContain("Basis fehlt");
      expect(z.fleet).toBe(real(ROOT));
      expect(z.draussen).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// CLAUDE CODE'S PART OF THE START NUMBER COUNTS THE AUTO LINE ONLY WHERE THE LINE CARRIES IT (checker of step 3): the breakdown of Claude Code's part
// (server.ts#claudeCodeAnatomie, „Was Fleet anhängt“) took the auto sentence from the role's mode, so a seat opened in manual counted a line it never
// reads. Now the preview and the running Fassung take it from the mode the door opens with, as the line does (server.ts#autoZeileDesStarts).
describe("die Auto-Mode-Zeile in Claude Codes Teil folgt dem Modus der Tür", () => {
  test("ein Sitz im eigenen Setup zählt in Claude Codes Teil weder Listenschnitt noch Auto-Zeile, in manual wie in auto", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-automode-"));
    try {
      gitRepo(join(dir, "repo"));
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "home", ".claude"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "automode-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (path) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path,
            { headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner } }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const auto = async (modus) => {
          const v = await call("/api/founding-plan?" + new URLSearchParams({ repo: process.env.FIX_REPO, role: "nur-ordner", anlass: "neu", permissionMode: modus }));
          const fleet = v.body?.claudeCode?.anatomie?.gruppen?.find((g) => g.id === "fleet")?.teile ?? [];
          const teil = (name) => { const x = fleet.find((t) => t.name === name); return x ? { stand: x.stand, text: x.text ?? null } : null; };
          return { status: v.status, auto: teil("Auto-Mode"), schnitt: teil("Listenschnitt") };
        };
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ manual: await auto("manual"), auto: await auto("auto") }));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      type Teil = { stand: string; text: string | null } | null;
      const z = JSON.parse(readFileSync(out, "utf8")) as Record<"manual" | "auto", { status: number; auto: Teil; schnitt: Teil }>;
      // the fixture is a foreign repo, so the seat starts in its own setup: its line carries no list cut, and the classifier pointer it carries
      // in auto is Fleet's part (claudeAppend's `fleet`), so Claude Code's part counts neither, in either mode (checker of step 3, case B)
      const nichts = { stand: "aus", text: null };
      expect(z.manual).toEqual({ status: 200, auto: nichts, schnitt: nichts });
      expect(z.auto).toEqual({ status: 200, auto: nichts, schnitt: nichts });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

// A FAKE `claude` AND `pi` ON PATH (checker of step 3, probes 5 and 6): each answers with a prompt and then waits as a process of the harness's name
// (a link to sleep), so the pane counts as alive and a brief can be delivered to it
const falscheHarnesse = (dir: string): string => {
  const bin = join(dir, "bin"), echt = join(dir, "echt");
  mkdirSync(bin, { recursive: true });
  mkdirSync(echt, { recursive: true });
  for (const name of ["claude", "pi"]) {
    symlinkSync("/bin/sleep", join(echt, name));
    writeFileSync(join(bin, name), `#!/bin/sh\necho "❯ "\nexec ${join(echt, name)} 120\n`, { mode: 0o755 });
  }
  return `${bin}:${TMUX_DIR}:/usr/local/bin:/usr/bin:/bin`;
};

// A BOUND MAIN COUNTS IN CLAUDE CODE'S PART WHAT HER LINE CARRIES (checker of step 3, defect 1 of the fix for B): outside Fleet's tree only a "generic"
// spawn is a seat in its own setup, but the breakdown took the ClaudeCodeRolle ("generic" for a MAIN) instead of the role her line spawns with ("main"),
// so after her restart the line carried the list cut and the auto line while Claude Code's part counted 0 and 0.
describe("eine gebundene MAIN außerhalb Fleets Baum", () => {
  test("nach dem Neustart zählt Claude Codes Teil den Listenschnitt und die Auto-Zeile, die ihre Fassung trägt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-main-"));
    try {
      gitRepo(join(dir, "repo"));
      Bun.spawnSync(["git", "checkout", "-q", "-b", "arbeit"], { cwd: join(dir, "repo") });
      mkdirSync(join(dir, "state"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "main-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (method, path, body) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
            headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}) }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const B = (t) => t ? Buffer.byteLength(t) : 0;
        const zaehle = (f) => {
          const alles = (f?.teile ?? []).flatMap((t) => t.abschnitte ?? []).map((x) => x.text ?? "").join("\\n");
          const teile = f?.claudeCode?.anatomie?.gruppen?.find((g) => g.id === "fleet")?.teile ?? [];
          const zeile = (name) => { const x = teile.find((t) => t.name === name); return x && x.stand === "an" ? x.bytes : 0; };
          return { fassung: { schnitt: B(/FLEET LIST CUT[^\\n]*/.exec(alles)?.[0]), auto: B(/AUTO-MODE:[^\\n]*/.exec(alles)?.[0]) },
            anatomie: { schnitt: zeile("Listenschnitt"), auto: zeile("Auto-Mode") } };
        };
        const pc = await call("POST", "/api/programs", { title: "Probe", intent: "Count the MAIN's start.", successCriterion: "It counts.",
          nonGoals: ["x"], decisions: ["x"], evidence: ["x"], openQuestions: ["x"] });
        const pid = pc.body?.program?.id;
        await call("POST", "/api/programs/" + pid + "/confirm", {});
        await call("POST", "/api/programs/" + pid + "/activate", {});
        const bm = await call("POST", "/api/programs/" + pid + "/bootstrap-main", { cwd: process.env.FIX_REPO });
        const slot = Number(bm.body?.slot ?? 0);
        await Bun.sleep(1500);
        const rs = await call("POST", "/api/slots/" + slot + "/restart", {});
        let z = null;
        for (let i = 0; i < 100 && !(z?.fassung.schnitt > 0); i++) {
          await Bun.sleep(100);
          z = zaehle((await call("GET", "/api/slots/" + slot + "/fassung?anlass=laufend")).body);
        }
        await Bun.write(${JSON.stringify(out)}, JSON.stringify({ program: pc.status, main: bm.status, restart: rs.status, ...z, fehler: [bm.body?.error ?? null, rs.body?.error ?? null] }));
        Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
        process.exit(0);
      `;
      const r = await runServer(script, dir, { PATH: falscheHarnesse(dir), FLEET_SELF_SEAT_ROOT: dir,
        FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_MERGE_IDLE_MS: "500", FLEET_DISPATCH_REPO: join(dir, "repo") });
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const z = JSON.parse(readFileSync(out, "utf8")) as { program: number; main: number; restart: number;
        fassung: { schnitt: number; auto: number }; anatomie: { schnitt: number; auto: number }; fehler: (string | null)[] };
      expect({ status: [z.program, z.main, z.restart], fehler: z.fehler }).toEqual({ status: [200, 200, 200], fehler: [null, null] });
      // bound now, she spawns "main": her line carries the cut and the auto line in Claude Code's part, and the breakdown counts them as they stand
      expect(z.fassung.schnitt).toBeGreaterThan(0);
      expect(z.fassung.auto).toBeGreaterThan(0);
      expect(z.anatomie).toEqual(z.fassung);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 150_000);
});

// A TREE OF FLEET'S REPO WITHOUT THE PRIVATE SCAFFOLD: a harness off Claude Code does not open in a linked worktree that carries a private file
// which is not Fleet's copy (server.ts#geruestBeimStart), and the worktree a seat runs this file in carries .env and OWNER.md. The tests below
// measure an orchestrator's start text and start number, not the scaffold, so their orchestrators open in a linked, detached worktree of this
// checkout in a temp folder (as server/lagebild-audit.test.ts#sitzBasis): the same object store, so Fleet's repo for the server, with HEAD's
// files and no private one. Without a repository there is no worktree to make and nothing the start would refuse: the checkout itself.
const gitRoot = (...args: string[]) => Bun.spawnSync(["git", "-C", ROOT, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
let fleetOhneGeruest: { tmp: string | null; baum: string } | null = null;
const fleetBaumOhneGeruest = (): string => {
  if (fleetOhneGeruest) return fleetOhneGeruest.baum;
  if (gitRoot("rev-parse", "--git-common-dir").exitCode !== 0) return (fleetOhneGeruest = { tmp: null, baum: ROOT }).baum;
  const tmp = mkdtempSync(join(tmpdir(), "start-fassung-fleet-")), baum = join(tmp, "fleet");
  const r = gitRoot("worktree", "add", "-q", "--detach", baum, "HEAD");
  if (r.exitCode !== 0) {
    rmSync(tmp, { recursive: true, force: true });
    throw new Error(`no linked worktree for the orchestrators: ${r.stderr.toString().slice(0, 300)}`);
  }
  return (fleetOhneGeruest = { tmp, baum: realpathSync(baum) }).baum; // the server compares canonical paths
};
afterAll(() => {
  if (!fleetOhneGeruest?.tmp) return;
  gitRoot("worktree", "remove", "--force", fleetOhneGeruest.baum);
  gitRoot("worktree", "prune");
  rmSync(fleetOhneGeruest.tmp, { recursive: true, force: true });
});

// THE ORCHESTRATOR'S FASSUNG NAMES WHAT HER START CARRIES (checker of step 3, defect 2 of the fix for A): the start of another provider than Anthropic
// reads neither the person's own text nor the private pack, but her running Fassung and the window's preview read both, so their hash named texts
// the seat never got. Claude is the control: there all three carry both.
describe("die Fassung einer Orchestratorin und die Texte der Person", () => {
  test("bei pi zeigen Vorschau und laufende Fassung keinen der beiden Texte, bei Claude beide", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-orch-"));
    try {
      const packs = join(dir, "state", "eigene-packs");
      mkdirSync(packs, { recursive: true });
      writeFileSync(join(packs, "working-with-the-owner.md"),
        `---\nuseWhen: "When you work with the person."\npersonal: true\n---\n# Working with the owner\n\nMARKERPLATZ the person's own text.\n`);
      writeFileSync(join(packs, "working-with-this-owner.md"),
        `---\nuseWhen: "The owner's private pack."\npersonal: true\n---\n# Working with this owner\n\nMARKERPRIVAT private.\n`);
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "orch-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (method, path, body) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
            headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}) }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const marken = (x) => { const t = JSON.stringify(x ?? {}); return { platz: t.includes("MARKERPLATZ"), privat: t.includes("MARKERPRIVAT") }; };
        const fleet = ${JSON.stringify(fleetBaumOhneGeruest())};
        const res = {};
        let slot = 0;
        for (const harness of ["claude", "pi"]) {
          const s = ++slot;
          const v = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo: fleet, role: "orchestratorin", anlass: "neu", harness }));
          const o = await call("POST", "/api/slots/" + s + "/open", { cwd: fleet, harness, label: "Orchestrator " + harness });
          let l = null;
          for (let i = 0; i < 100 && l?.status !== 200; i++) { await Bun.sleep(100); l = await call("GET", "/api/slots/" + s + "/fassung?anlass=laufend"); }
          res[harness] = { status: [v.status, o.status, l?.status], vorschau: marken(v.body), laufend: marken(l?.body), fehler: o.body?.error ?? l?.body?.error ?? null };
          // one orchestrator at a time: the next opens after this one ends
          await call("POST", "/api/slots/" + s + "/kill", {});
          await Bun.sleep(1500);
        }
        await Bun.write(${JSON.stringify(out)}, JSON.stringify(res));
        Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
        process.exit(0);
      `;
      const r = await runServer(script, dir, { PATH: falscheHarnesse(dir), FLEET_SELF_SEAT_ROOT: dir,
        FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_MERGE_IDLE_MS: "500", FLEET_DISPATCH_REPO: join(dir, "repo") });
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      type Marken = { platz: boolean; privat: boolean };
      const z = JSON.parse(readFileSync(out, "utf8")) as Record<"claude" | "pi", { status: number[]; vorschau: Marken; laufend: Marken; fehler: string | null }>;
      const beide = { platz: true, privat: true }, keiner = { platz: false, privat: false };
      expect(z.claude).toEqual({ status: [200, 200, 200], vorschau: beide, laufend: beide, fehler: null });
      expect(z.pi).toEqual({ status: [200, 200, 200], vorschau: keiner, laufend: keiner, fehler: null });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 150_000);
});

// THE ORCHESTRATOR'S START NUMBER COUNTS WHAT SHE READS (Schritt 3, orchestrator dfaec89c): the number counted only the spawn's line, and an
// orchestrator off Claude Code reads her whole start in the role card the open types right after the spawn, so her number counted 0 bytes of
// Fleet's 58 KB. The oracle is the card itself as the open delivered it (the slot's history): the window's number counts exactly its bytes.
describe("die Startzahl einer Orchestratorin zählt die Karte, die ihre Öffnung tippt", () => {
  test("bei pi zählt Fleets Teil die ganze zugestellte Karte, bei Claude die Startdatei und die kurze Karte", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-karte-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "karte-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (method, path, body) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
            headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}) }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const fleet = ${JSON.stringify(fleetBaumOhneGeruest())};
        const res = {};
        let slot = 0;
        for (const harness of ["claude", "pi"]) {
          const s = ++slot;
          const v = await call("GET", "/api/founding-plan?" + new URLSearchParams({ repo: fleet, role: "orchestratorin", anlass: "neu", harness }));
          const o = await call("POST", "/api/slots/" + s + "/open", { cwd: fleet, harness, label: "Orchestrator " + harness });
          const h = await call("GET", "/api/slots/" + s + "/history");
          const karte = (h.body?.history ?? []).filter((e) => e.source === "fleet").at(-1)?.text ?? null;
          res[harness] = { status: [v.status, o.status, h.status], zugestellt: o.body?.roleCard?.delivered ?? null,
            karte: karte === null ? null : Buffer.byteLength(karte), summe: v.body?.startSumme ?? null };
          // ...and her successor: she gets the succession brief, never the open's card, and her running Fassung counts that brief
          const n = await call("POST", "/api/slots/" + s + "/succeed", {});
          const hn = await call("GET", "/api/slots/" + s + "/history");
          const brief = (hn.body?.history ?? []).filter((e) => e.source === "fleet").at(-1)?.text ?? null;
          const ln = await call("GET", "/api/slots/" + s + "/fassung?anlass=laufend");
          res[harness].nachfolge = { status: [n.status, ln.status], brief: brief === null ? null : Buffer.byteLength(brief),
            nachfolgeBrief: (brief ?? "").startsWith("[fleet Orchestrator succession]"), karte: ln.body?.geliefert?.bytes?.karte ?? null };
          await call("POST", "/api/slots/" + s + "/kill", {});
          await Bun.sleep(1500);
        }
        await Bun.write(${JSON.stringify(out)}, JSON.stringify(res));
        Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
        process.exit(0);
      `;
      const r = await runServer(script, dir, { PATH: falscheHarnesse(dir), FLEET_SELF_SEAT_ROOT: dir,
        FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_MERGE_IDLE_MS: "500" });
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      type Summe = { fleetBytes: number; fleetAus: string; geliefertBytes: { start: number; anhang: number; skills: number; karte?: number } };
      const z = JSON.parse(readFileSync(out, "utf8")) as Record<"claude" | "pi", { status: number[]; zugestellt: boolean | null; karte: number | null; summe: Summe;
        nachfolge: { status: number[]; brief: number | null; nachfolgeBrief: boolean; karte: number | null } }>;
      // the successor's number counts the brief her succession typed (checker 7813cc9f: it counted the open's card she never got)
      for (const h of ["claude", "pi"] as const) {
        expect({ status: z[h].nachfolge.status, nachfolgeBrief: z[h].nachfolge.nachfolgeBrief }).toEqual({ status: [200, 200], nachfolgeBrief: true });
        expect(z[h].nachfolge.karte).toBe(z[h].nachfolge.brief!);
        expect(z[h].nachfolge.karte).not.toBe(z[h].karte);
      }
      for (const h of ["claude", "pi"] as const) {
        expect({ status: z[h].status, zugestellt: z[h].zugestellt, aus: z[h].summe.fleetAus }).toEqual({ status: [200, 200, 200], zugestellt: true, aus: "geliefert" });
        // the card the open typed is the card the number counts, byte for byte
        expect(z[h].summe.geliefertBytes.karte).toBe(z[h].karte!);
        const g = z[h].summe.geliefertBytes;
        expect(z[h].summe.fleetBytes).toBe(g.start + g.anhang + g.skills + (g.karte ?? 0));
      }
      // pi: her whole start is the card, so Fleet's part is tens of KB, not 0; Claude Code: the start file carries it and the card only points to it
      expect(z.pi.summe.geliefertBytes.start).toBe(0);
      expect(z.pi.karte!).toBeGreaterThan(20_000);
      expect(z.claude.summe.geliefertBytes.start).toBeGreaterThan(20_000);
      expect(z.claude.karte!).toBeLessThan(2_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 150_000);
});

// ...AND THE BRIEF A RESEND TYPES (checker a8cf0060): a successor whose pane was not alive at her succession got her brief only through the
// succession debt's resend, and her number counted the open's card all the while. Until the resend she got no card, then the brief it typed.
describe("die Startzahl einer Orchestratorin, deren Nachfolge-Brief erst über die Schuld ankommt", () => {
  test("bis zum Resend zählt sie keine Karte, danach den Brief, den der Resend tippt (pi)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-schuld-"));
    try {
      mkdirSync(join(dir, "state"), { recursive: true });
      const out = join(dir, "out.json"), lebendig = join(dir, "lebendig");
      // the fake pi of the second spawn (the successor) waits for a file before it answers, so the pane is not alive at her succession. It waits
      // in an exec'd sh: Linux names a script's process after its file (ps comm "pi", which the alive probe counts), macOS after its interpreter
      const bin = join(dir, "bin"), echt = join(dir, "echt");
      mkdirSync(bin, { recursive: true });
      mkdirSync(echt, { recursive: true });
      symlinkSync("/bin/sleep", join(echt, "pi"));
      writeFileSync(join(bin, "pi"), `#!/bin/sh\nn=$(cat ${dir}/n 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${dir}/n\n`
        + `if [ $n -ge 2 ]; then exec /bin/sh -c 'until [ -f ${lebendig} ]; do sleep 0.2; done; echo "❯ "; exec ${join(echt, "pi")} 120'; fi\n`
        + `echo "❯ "\nexec ${join(echt, "pi")} 120\n`, { mode: 0o755 });
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "schuld-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (method, path, body) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path, { method,
            headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner, "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}) }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const karteVon = async () => (await call("GET", "/api/slots/1/fassung?anlass=laufend")).body?.geliefert?.bytes?.karte ?? null;
        const o = await call("POST", "/api/slots/1/open", { cwd: ${JSON.stringify(fleetBaumOhneGeruest())}, harness: "pi", label: "Orchestrator pi" });
        const offen = await karteVon();
        const n = await call("POST", "/api/slots/1/succeed", {});
        const schuld = await karteVon();
        await Bun.write(${JSON.stringify(lebendig)}, "1");
        let r = null;
        for (let i = 0; i < 40 && r?.status !== 200; i++) { await Bun.sleep(500); r = await call("POST", "/api/succession-debts/" + n.body?.debt + "/resend", {}); }
        const h = await call("GET", "/api/slots/1/history");
        const brief = (h.body?.history ?? []).filter((e) => e.source === "fleet").at(-1)?.text ?? "";
        const res = { status: [o.status, n.status, r?.status], debt: typeof n.body?.debt === "string", offen, schuld, danach: await karteVon(),
          brief: Buffer.byteLength(brief), nachfolgeBrief: brief.startsWith("[fleet Orchestrator succession]") };
        await Bun.write(${JSON.stringify(out)}, JSON.stringify(res));
        Bun.spawnSync(["tmux", "-L", process.env.FLEET_SOCK, "kill-server"]);
        process.exit(0);
      `;
      const r = await runServer(script, dir, { PATH: `${bin}:${TMUX_DIR}:/usr/local/bin:/usr/bin:/bin`, FLEET_SELF_SEAT_ROOT: dir,
        FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_MERGE_IDLE_MS: "500" });
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const z = JSON.parse(readFileSync(out, "utf8")) as { status: number[]; debt: boolean; offen: number | null; schuld: number | null;
        danach: number | null; brief: number; nachfolgeBrief: boolean };
      expect({ status: z.status, debt: z.debt, nachfolgeBrief: z.nachfolgeBrief, schuld: z.schuld })
        .toEqual({ status: [200, 500, 200], debt: true, nachfolgeBrief: true, schuld: 0 });
      expect(z.offen!).toBeGreaterThan(20_000);
      expect(z.danach).toBe(z.brief);
      expect(z.danach).not.toBe(z.offen);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 150_000);
});

// THE RIGHTS LINE STANDS ONCE (Schritt 3, orchestrator dfaec89c): the line hands the model its server rights once, but the Fassung showed them
// twice, under „Darf“ (May) and again in the appended text it shows under „Liest“, so a reader of the start (tools/start-probe.ts) read them
// twice. They stand under May now, and the appended text points there.
describe("die Zeile der Server-Rechte steht in einer Fassung einmal", () => {
  test("im eigenen Agenten mit einem Recht (Claude und pi) und im Sitz in Fleets Repo steht sie unter May und nur dort", async () => {
    const dir = mkdtempSync(join(tmpdir(), "start-fassung-rechte-"));
    try {
      gitRepo(join(dir, "repo"));
      mkdirSync(join(dir, "state"), { recursive: true });
      const out = join(dir, "out.json");
      const script = `
        const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
        const owner = "rechte-" + process.pid;
        process.env.FLEET_TOKEN = owner;
        S.adoptTokens();
        const server = { requestIP: () => null };
        const call = async (path) => {
          const res = await S.serveOptions.fetch.call(server, new Request("http://127.0.0.1:" + process.env.FLEET_PORT + path,
            { headers: { host: "127.0.0.1:" + process.env.FLEET_PORT, authorization: "Bearer " + owner } }), server);
          return { status: res.status, body: await res.json().catch(() => null) };
        };
        const recht = JSON.stringify({ recht: ["role.form"] });
        const faelle = { "eigen-claude": [process.env.FIX_REPO, "claude", recht], "eigen-pi": [process.env.FIX_REPO, "pi", recht],
          "fleet-claude": [${JSON.stringify(ROOT)}, "claude", null], "fleet-pi": [${JSON.stringify(ROOT)}, "pi", null] };
        const res = {};
        for (const [name, [repo, harness, rechte]] of Object.entries(faelle)) {
          const v = await call("/api/founding-plan?" + new URLSearchParams({ repo, role: "nur-ordner", anlass: "neu", harness, ...(rechte ? { rechte } : {}) }));
          const wo = [];
          for (const t of v.body?.fassung?.teile ?? []) for (const a of t.abschnitte ?? [])
            if (!a.nurFenster) for (let i = 0; i < (a.text ?? "").split("FLEET SERVER RIGHTS").length - 1; i++) wo.push(t.id + "/" + a.id);
          res[name] = { status: v.status, wo };
        }
        await Bun.write(${JSON.stringify(out)}, JSON.stringify(res));
        process.exit(0);
      `;
      const r = await runServer(script, dir);
      expect({ code: r.code, stderr: r.code === 0 ? "" : r.stderr.slice(-1500) }).toEqual({ code: 0, stderr: "" });
      const z = JSON.parse(readFileSync(out, "utf8")) as Record<string, { status: number; wo: string[] }>;
      for (const name of ["eigen-claude", "eigen-pi", "fleet-claude", "fleet-pi"]) expect({ name, ...z[name] }).toEqual({ name, status: 200, wo: ["darf/darf"] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
