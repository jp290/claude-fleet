// DIE DREI PROBEN DES LAGEBILD-BEFUNDS (Strang D „Das Lagebild stimmt“, _material/strang-D.md) als Tests, samt dem
// Tick dahinter: Ein Sitz öffnen schreibt slot_open und kein self_heal_recreate; eine beendete Pane, die Fleet
// wiederbelebt, schreibt genau eines mit resumed; ein Sitz, der seinen Hinweis bekommt und übergibt, schreibt kein
// migrate_gave_up — und migrate_gave_up steht erst, wenn nach dem Hinweis (sein Abstand vergangen) die Obergrenze
// erreicht ist, ohne Übergabe, einmal je Gespräch. Ein echter Server je Probe, die Pane ein Ersatz (branches-testkit).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contextWindowFor } from "../src/protocol";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { TMP, PROJECTS, BIN, SOCKETS, fixture, serve, cleanup } = branchTestkit();
// dieselbe Pane wie in server/schwelle-hinweis.test.ts: „bereit“, dann ein Vordergrundprozess, den die Lebensprobe
// als Agenten liest (der Verweis heißt claude-wartet, ps nennt den Namen des Verweises, server.ts#paneAgentAt)
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho bereit\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });

const MODEL = "claude-opus-5-5";
type Row = { sessionId?: string; selfToken?: string; openedAt?: number };
async function warte<T>(lies: () => T | null, ms: number): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(100)) { const v = lies(); if (v !== null) return v; }
  return lies();
}
// Sitze auf Fleets eigener Basis (server/schwelle-hinweis.test.ts#sitzBasis): ein verknüpfter, abgehängter Worktree
// dieses Checkouts im Temp-Ordner des Kits — der Server liest den Ordner als Fleets Repo, und FLEET_MIGRATE_PCT
// steht ihre Schwelle. Der Worktree geht in afterAll wieder weg.
const FLEET_REPO = join(import.meta.dir, "..");
const git = (...args: string[]) => Bun.spawnSync(["git", "-C", FLEET_REPO, ...args], { stdin: "ignore" });
const SITZ_ORDNER: string[] = [];
let fleetBaum: string | null = null;
function sitzBasis(): string {
  if (fleetBaum !== null) return fleetBaum;
  if (git("rev-parse", "--git-common-dir").exitCode !== 0) return fleetBaum = FLEET_REPO;
  const baum = join(TMP, "fleet-baum");
  const r = git("worktree", "add", "-q", "--detach", baum, "HEAD");
  if (r.exitCode !== 0) throw new Error(`kein verknüpfter Worktree für die Sitze: ${r.stderr.toString()}`);
  return fleetBaum = realpathSync(baum); // der Server vergleicht kanonische Pfade
}
afterAll(() => {
  for (const d of SITZ_ORDNER) rmSync(d, { recursive: true, force: true });
  if (fleetBaum !== null && fleetBaum !== FLEET_REPO) { git("worktree", "remove", "--force", fleetBaum); git("worktree", "prune"); }
  cleanup();
});
async function sitzAufFleetsBasis(srv: Awaited<ReturnType<typeof serve>>, f: ReturnType<typeof fixture>, slot: number, name: string) {
  const cwd = join(sitzBasis(), `.lagebild-${process.pid}-${SITZ_ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  SITZ_ORDNER.push(cwd);
  const auf = await srv.call(`/api/slots/${slot}/open`, { body: { cwd, label: name } });
  expect(auf.status).toBe(200);
  const row = await warte(() => {
    const r = ((persisted(f).slots ?? {}) as Record<string, Row & { cwd?: string }>)[String(slot)];
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { slot, cwd, sessionId: r.sessionId, token: r.selfToken, openedAt: r.openedAt! } : null;
  }, 10_000);
  if (!row) throw new Error(`Sitz ${name} hat kein Gespräch und keinen Self-Token`);
  return row;
}
// das Gespräch, wie Claude Code es schreibt: ein Modellaufruf jetzt, `anteil` des Fensters, Cache-Stufe eine Stunde (warm)
function gespraech(cwd: string, sessionId: string, anteil: number): void {
  const window = contextWindowFor(MODEL);
  if (window === null) throw new Error(`${MODEL}: kein Fenster`);
  const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
    message: { model: MODEL, content: [{ type: "text", text: "Schritt fertig." }], usage: { input_tokens: Math.round(window * anteil),
      cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1 } } } })}\n`);
}
const auditZeilen = (f: ReturnType<typeof fixture>, slot: number, event: string): string[] => {
  const audit = join(f.state, "audit.jsonl");
  return !existsSync(audit) ? [] : readFileSync(audit, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as { event: string; slot?: number; detail?: string })
    .filter((x) => x.event === event && x.slot === slot).map((x) => String(x.detail));
};
// die Pane endet von außen (wie ein Absturz): kein slot_kill, nur die wiederbelebende Heilung
const paneWeg = (f: ReturnType<typeof fixture>, slot: number): number =>
  Bun.spawnSync(["tmux", "-u", "-L", f.sock, "kill-session", "-t", `s${slot}`],
    { env: { ...process.env, TMUX_TMPDIR: SOCKETS } }).exitCode ?? -1;

describe("die drei Proben des Lagebild-Befunds (Strang D)", () => {
  test("Probe 1 und 2: Öffnen schreibt slot_open und kein self_heal_recreate; die beendete Pane wird genau einmal mit resumed wiederbelebt", async () => {
    const f = fixture();
    // FLEET_NACHBAR_HEAL: der 2-s-Selbstheil-Takt des echten Starts, hier vom Dienst zugeteilt (server/nachbar.drive.ts)
    const srv = await serve(f, { FLEET_MIGRATE_PCT: "35", FLEET_NACHBAR_HEAL: "1" });
    try {
      const row = await sitzAufFleetsBasis(srv, f, 1, "offen");
      // Probe 1: der offene Sitz — der Start steht als slot_open im Log, und nichts heißt Heilung
      expect(auditZeilen(f, 1, "slot_open")).toHaveLength(1);
      expect(auditZeilen(f, 1, "self_heal_recreate")).toEqual([]);
      // Probe 2 braucht ein Gespräch zum Fortsetzen: das Transkript der gepinnten Session, wie Claude Code es schreibt
      gespraech(row.cwd, row.sessionId, 0.20);
      expect(paneWeg(f, 1)).toBe(0);
      const heilung = await warte(() => auditZeilen(f, 1, "self_heal_recreate")[0] ?? null, 12_000);
      expect(heilung).toBe("resumed");
      // mindestens ein weiterer Selbstheil-Takt: es bleibt genau dieses eine
      await Bun.sleep(3_000);
      expect(auditZeilen(f, 1, "self_heal_recreate")).toEqual(["resumed"]);
      expect(auditZeilen(f, 1, "slot_open")).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("Probe 3: der Sitz bekommt seinen Hinweis und übergibt — kein migrate_gave_up; der Hinweis heißt im Log, was geschah", async () => {
    const f = fixture();
    const srv = await serve(f, { FLEET_MIGRATE_PCT: "35", FLEET_TEST_MIGRATE_TICK_MS: "300" });
    try {
      const row = await sitzAufFleetsBasis(srv, f, 2, "uebergibt");
      gespraech(row.cwd, row.sessionId, 0.37); // über der Basis 35, unter der Obergrenze 40
      expect(await warte(() => auditZeilen(f, 2, "handover_hint_delivered")[0] ?? null, 12_000))
        .toBe(`session=${row.sessionId} fill=37% nudge=1 path=threshold`);
      // der eine Hinweis trägt einen Namen, nicht zwei
      expect(auditZeilen(f, 2, "pause_offer")).toEqual([]);
      // der Ersatz-claude zeigt kein Bereit-Zeichen: die Nachfolge steht dann mit Schuld (500), sonst geht sie durch —
      // in beiden Fällen steht die Nachfolgerin auf dem Slot (server/pause-angebot.test.ts)
      const uebergabe = await srv.call("/api/self/succeed", { self: row.token, body: { intent: "alles steht, nichts fehlt" } });
      expect(uebergabe.status === 200 || (uebergabe.status === 500 && !!uebergabe.body.debt)).toBe(true);
      await Bun.sleep(3_000);
      expect(auditZeilen(f, 2, "migrate_gave_up")).toEqual([]);
      expect(auditZeilen(f, 2, "handover_hint_delivered")).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("aufgegeben erst an der Obergrenze, nach dem Abstand des Hinweises, einmal je Gespräch", async () => {
    const f = fixture();
    // der Abstand künstlich kurz, damit der Probe-Tick ihn im Test verstreichen lässt
    const srv = await serve(f, { FLEET_MIGRATE_PCT: "35", FLEET_TEST_MIGRATE_TICK_MS: "250", FLEET_MIGRATE_COOLDOWN_MS: "800" });
    try {
      const row = await sitzAufFleetsBasis(srv, f, 3, "bleibt");
      gespraech(row.cwd, row.sessionId, 0.41); // an der Obergrenze 40
      expect(await warte(() => auditZeilen(f, 3, "handover_hint_delivered")[0] ?? null, 12_000))
        .toBe(`session=${row.sessionId} fill=41% nudge=1 path=threshold`);
      // der Hinweis hatte seinen Abstand, das Gespräch steht weiter an der Obergrenze und hat nicht übergeben: jetzt erst
      expect(await warte(() => auditZeilen(f, 3, "migrate_gave_up")[0] ?? null, 12_000))
        .toBe(`gave up session=${row.sessionId} fill=41% after its hint`);
      const brief = async () => ((await srv.call("/api/slots/3/brief")).body.succession ?? {}) as { nudges: number; gaveUp: boolean };
      expect(await brief()).toMatchObject({ nudges: 1, gaveUp: true });
      await Bun.sleep(2_000); // weitere Takte: kein zweites Aufgeben, kein zweiter Hinweis
      expect(auditZeilen(f, 3, "migrate_gave_up")).toHaveLength(1);
      expect(auditZeilen(f, 3, "handover_hint_delivered")).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
});
