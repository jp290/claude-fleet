// EIN agy-SITZ AM MAC ÖFFNET SICH SELBST BAUSITZE (Owner 2026-11-22, über Mein Agent: „[Zitat entfernt]“
// ), nie in einem weiteren Modus als der öffnende Sitz und mit keinem Recht, das er nicht selbst
// hat. agy läuft am Mac nur in seinem eigenen Auto-Modus (server/agy-mac.ts#agyMacZeile), darum bekommt ein Claude-Kind höchstens auto.
// Gemessen an der Zeile, mit der tmux die Pane des Kindes startete: Ersatz-claude und Ersatz-agy schreiben ihre Argumente.
// Am Mac läuft agy ohne Fleets Zaun; auf Linux steht er im Zaun, dort gilt dieser Test nicht (server/kind-weite.test.ts deckt beide).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, sh, type Fixture } from "./branches-testkit";

const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// beide Ersatz-Agenten schreiben ihre Argumente, je Agent und Ordner eine Datei, und warten
const ersatz = (name: string): void => writeFileSync(join(BIN, name), `#!/bin/sh\nf="${ARGV}/${name}-$(basename "$PWD")"\n: > "$f.tmp"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });
ersatz("agy");
ersatz("claude");
afterAll(cleanup);

type Gespeichert = { harness?: string; selfToken?: string; rechte?: unknown; permissionMode?: string | null; cwd?: string };
const slotOf = (f: Fixture, slot: number): Gespeichert => (persisted(f).slots as Record<string, Gespeichert> | undefined)?.[String(slot)] ?? {};
const tokenOf = (f: Fixture, slot: number): string => {
  const t = slotOf(f, slot).selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: ReturnType<typeof post>) => ({ ...step, token: null, self });
const ordner = (f: Fixture, name: string): string => { const d = join(dirname(f.repo), name); mkdirSync(d, { recursive: true }); return d; };
// DIE EINSTELLUNGEN DES NUTZERS mit bypass: ohne Modus auf der Zeile startete Claude Code dann in bypass (aus einer Projektdatei gälte bypass
// nicht, server/fassung-umfeld.ts#startModusLesen), also muss die Tür den Modus selbst deckeln. Fleets claudeConfigDir ist im Kit dessen TMP.
const NUTZER_EINSTELLUNGEN = join(TMP, "settings.json");
// die Argumente, mit denen der Agent im Ordner wirklich startete
const argsVon = async (agent: "agy" | "claude", d: string): Promise<string[]> => {
  const file = join(ARGV, `${agent}-${basename(d)}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  if (!existsSync(file)) throw new Error(`${agent} startete nicht in ${d}`);
  return readFileSync(file, "utf8").split("\0").filter(Boolean);
};
const modusAuf = (args: string[]): string | null => { const i = args.indexOf("--permission-mode"); return i >= 0 ? args[i + 1] ?? null : null; };
// was die Rückfragen abschalten würde: Claudes bypass, und agys/Geminis Wege ohne Rückfrage
const OHNE_RUECKFRAGE = ["--dangerously-skip-permissions", "--yolo", "-y", "--approval-mode", "--permission-mode"];

// eine Leitung in bypass mit festgehaltenen Rechten „bauen“ holt einen agy-Sitz dazu; der erbt sie (server/kind-weite.ts#kindNieWeiter)
async function agyOeffnerin(f: Fixture, env: Record<string, string>): Promise<string> {
  const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions",
    rechte: { stufe: "bauen", an: [], aus: [] } }), "save"], env);
  expect(leit?.status).toBe(200);
  const [agy] = await life(f, [als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "neon"), harness: "agy", goal: "Plane." })), "save"], env);
  expect(agy?.status).toBe(200);
  expect(slotOf(f, Number(agy?.body.slot))).toMatchObject({ harness: "agy", rechte: { stufe: "bauen" } });
  return tokenOf(f, Number(agy?.body.slot));
}

describe.skipIf(process.platform !== "darwin")("ein agy-Sitz am Mac öffnet über POST /api/self/seats/open", () => {
  test("a: einen Claude-Sitz, höchstens in auto: ohne Modus nie bypass, bypass abgewiesen, ein engerer Modus wie verlangt", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const neon = await agyOeffnerin(f, env);
    const ohne = ordner(f, "opus-ohne"), enger = ordner(f, "opus-enger"), verlangt = ordner(f, "opus-bypass");
    writeFileSync(NUTZER_EINSTELLUNGEN, JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } }));
    const antworten = await life(f, [
      als(neon, post("/api/self/seats/open", { cwd: ohne, harness: "claude", goal: "Baue." })),
      als(neon, post("/api/self/seats/open", { cwd: enger, harness: "claude", goal: "Baue.", permissionMode: "acceptEdits" })),
      als(neon, post("/api/self/seats/open", { cwd: verlangt, harness: "claude", goal: "Baue.", permissionMode: "bypassPermissions" })),
      "save"], env).finally(() => rmSync(NUTZER_EINSTELLUNGEN, { force: true }));
    expect(antworten.map((a) => a?.status)).toEqual([200, 200, 409]);
    // die Abweisung nennt in einem Satz, was fehlt: der Modus des öffnenden Sitzes
    expect(String(antworten[2]?.body.error)).toContain("permissionMode bypassPermissions is wider than the opener's own (auto)");
    expect(existsSync(join(ARGV, `claude-${basename(verlangt)}`))).toBe(false);
    const [a, b] = [await argsVon("claude", ohne), await argsVon("claude", enger)];
    expect([modusAuf(a), modusAuf(b)]).toEqual(["auto", "acceptEdits"]);
    for (const args of [a, b]) expect(args).not.toContain("--dangerously-skip-permissions");
    // Fleet hält den Harness eines Claude-Sitzes nicht eigens fest: er ist der Standard
    for (const x of antworten.slice(0, 2)) expect(slotOf(f, Number(x?.body.slot)).harness ?? "claude").toBe("claude");
  }, LIFE_DEADLINE_MS * 3);

  test("b: einen weiteren agy-Sitz, in agys eigenem Auto-Modus; ohne Harness ist es seiner", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const neon = await agyOeffnerin(f, env);
    const zwei = ordner(f, "neon-zwei"), ohne = ordner(f, "neon-ohne");
    const antworten = await life(f, [
      als(neon, post("/api/self/seats/open", { cwd: zwei, harness: "agy", goal: "Lies mit." })),
      als(neon, post("/api/self/seats/open", { cwd: ohne, goal: "Lies mit." })),
      // agy fragt am Mac nie zuerst: ein engerer Modus bekommt keinen
      als(neon, post("/api/self/seats/open", { cwd: ordner(f, "neon-plan"), harness: "agy", goal: "x", permissionMode: "plan" })),
      "save"], env);
    expect(antworten.map((a) => a?.status)).toEqual([200, 200, 409]);
    expect(String(antworten[2]?.body.error)).toContain("permissionMode plan: agy on this Mac runs only in its own auto mode");
    for (const [a, d] of [[antworten[0], zwei], [antworten[1], ohne]] as const) {
      expect(slotOf(f, Number(a?.body.slot))).toMatchObject({ harness: "agy" });
      const args = await argsVon("agy", d);
      expect(args).toContain("--model");
      expect(args.filter((x) => OHNE_RUECKFRAGE.includes(x))).toEqual([]);
    }
  }, LIFE_DEADLINE_MS * 3);

  test("c: kein Kind bekommt ein Recht, das der agy-Sitz nicht hat; ohne Angabe erbt es seine", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const neon = await agyOeffnerin(f, env);
    const erbt = ordner(f, "opus-erbt");
    const antworten = await life(f, [
      als(neon, post("/api/self/seats/open", { cwd: ordner(f, "opus-landet"), harness: "claude", goal: "x", rechte: { stufe: "landen", an: [], aus: [] } })),
      als(neon, post("/api/self/seats/open", { cwd: ordner(f, "opus-setup"), harness: "claude", goal: "x", rechte: { stufe: "bauen", an: [], aus: [], recht: ["setup.save"] } })),
      als(neon, post("/api/self/seats/open", { cwd: ordner(f, "neon-deploy"), harness: "agy", goal: "x", rechte: { stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] } })),
      als(neon, post("/api/self/seats/open", { cwd: erbt, harness: "claude", goal: "x" })),
      "save"], env);
    expect(antworten.map((a) => a?.status)).toEqual([409, 409, 409, 200]);
    expect(String(antworten[0]?.body.error)).toContain("rechte give landen more than yours");
    expect(String(antworten[1]?.body.error)).toContain("setup.save");
    expect(String(antworten[2]?.body.error)).toContain("fleet.deploy");
    const kind = slotOf(f, Number(antworten[3]?.body.slot));
    expect([kind.harness ?? "claude", (kind.rechte as { stufe?: string } | undefined)?.stufe]).toEqual(["claude", "bauen"]);
    await argsVon("claude", erbt);
  }, LIFE_DEADLINE_MS * 3);

  test("e: über POST /api/self/branches/open ebenso: ein Claude-Kind auf einem Branch höchstens in auto, bypass und Codex abgewiesen", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions" }), "save"], env);
    expect(leit?.status).toBe(200);
    const leitung = tokenOf(f, 1);
    // der agy-Sitz steht selbst im Repo, so erreicht er die Branch-Tür; auf einem Board-Branch nicht, denn agy am Mac darf keine
    // Branches (AGY_MAC_HARNESS.allowsLanes, server/fremde-ohne-geheimnis.test.ts): in einem eigenen Worktree des Repos, den keine Tür schuf
    const ort = join(dirname(f.repo), "neon-ort");
    sh(f.repo, "worktree", "add", "-q", "-b", "neon-ort", ort);
    const [agy] = await life(f, [als(leitung, post("/api/self/seats/open", { cwd: ort, harness: "agy", goal: "Plane." })), "save"], env);
    expect(agy?.status).toBe(200);
    const neon = tokenOf(f, Number(agy?.body.slot));
    writeFileSync(NUTZER_EINSTELLUNGEN, JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } }));
    const antworten = await life(f, [
      als(neon, post("/api/self/branches", { name: "Opus" })),
      als(neon, post("/api/self/branches/open", { branch: "branch/opus", harness: "claude", goal: "Baue." })),
      als(neon, post("/api/self/branches/open", { branch: "branch/opus", harness: "claude", goal: "Baue.", permissionMode: "bypassPermissions" })),
      als(neon, post("/api/self/branches/open", { branch: "branch/opus", harness: "codex", goal: "Baue." })),
      "save"], env).finally(() => rmSync(NUTZER_EINSTELLUNGEN, { force: true }));
    expect(antworten.map((a) => a?.status)).toEqual([201, 200, 409, 409]);
    expect(String(antworten[2]?.body.error)).toContain("permissionMode bypassPermissions is wider than the opener's own (auto)");
    expect(String(antworten[3]?.body.error)).toContain("harness codex is not yours (agy)");
    const cwd = slotOf(f, Number(antworten[1]?.body.slot)).cwd;
    expect(cwd).toBeString();
    expect(modusAuf(await argsVon("claude", cwd!))).toBe("auto");
  }, LIFE_DEADLINE_MS * 3);

  test("d: keinen anderen Harness, wie bisher: Codex, gezäunte und ungezäunte pi-Sitze", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const neon = await agyOeffnerin(f, env);
    const harnesses = ["codex", "pi-zai", "pi-unfenced", "pi-zai-unfenced"];
    const antworten = await life(f, [
      ...harnesses.map((h) => als(neon, post("/api/self/seats/open", { cwd: ordner(f, `neon-${h}`), harness: h, goal: "x" }))),
      "save"], env);
    expect(antworten.map((a) => a?.status)).toEqual([409, 409, 409, 409]);
    expect(String(antworten[0]?.body.error)).toContain("harness codex is not yours (agy) — an agy seat on this Mac opens a Claude seat or an agy seat");
    expect(String(antworten[1]?.body.error)).toContain("harness pi-zai is not yours (agy)");
    for (const a of antworten.slice(2)) expect(String(a?.body.error)).toContain("on this Mac only the person's own door starts it");
  }, LIFE_DEADLINE_MS * 3);
});
