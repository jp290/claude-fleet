// EIN CLAUDE-SITZ AM MAC HOLT SICH EINEN agy-SITZ DAZU (Owner 2026-11-22, über Mein Agent: „[Zitat entfernt]“
// ), in agys eigenem Auto-Modus und mit keinem Recht, das der öffnende
// Sitz nicht selbst hat (server/kind-weite.ts#kindNieWeiter). Gemessen an der Zeile, mit der tmux die Pane des Kindes startete: ein
// Ersatz-agy schreibt seine Argumente. Am Mac läuft agy ohne Fleets Zaun (server.ts#AGY_MAC_HARNESS); auf Linux steht er im Zaun,
// dort gilt dieser Test nicht.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, type Fixture } from "./branches-testkit";

const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
const ARGV = join(TMP, "argv-agy");
mkdirSync(ARGV);
// das Ersatz-agy schreibt seine Argumente, je Ordner eine Datei, und wartet wie das Ersatz-claude
writeFileSync(join(BIN, "agy"), `#!/bin/sh\nf="${ARGV}/$(basename "$PWD")"\n: > "$f.tmp"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });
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
// die Argumente, mit denen agy im Ordner wirklich startete
const agyArgs = async (d: string): Promise<string[]> => {
  const file = join(ARGV, basename(d));
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  if (!existsSync(file)) throw new Error(`agy startete nicht in ${d}`);
  return readFileSync(file, "utf8").split("\0").filter(Boolean);
};
// was agys Rückfragen abschalten würde: Fleets eigener Schalter für Claude, und agys/Geminis Wege ohne Rückfrage
const OHNE_RUECKFRAGE = ["--dangerously-skip-permissions", "--yolo", "-y", "--approval-mode", "--permission-mode"];

describe.skipIf(process.platform !== "darwin")("ein Claude-Sitz am Mac öffnet agy über POST /api/self/seats/open", () => {
  test("a+b: in bypass und in auto ein agy-Kind, das in agys eigenem Auto-Modus startet, auch wenn der Body bypass verlangt", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const [leit, auto, plan] = await life(f, [
      post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions" }),
      post("/api/slots/2/open", { cwd: ordner(f, "auto-repo"), label: "Auto", permissionMode: "auto" }),
      post("/api/slots/3/open", { cwd: ordner(f, "plan-repo"), label: "Plan", permissionMode: "plan" }),
      "save"], env);
    expect([leit?.status, auto?.status, plan?.status]).toEqual([200, 200, 200]);
    const ausBypass = ordner(f, "agy-aus-bypass"), ausAuto = ordner(f, "agy-aus-auto"), verlangt = ordner(f, "agy-verlangt-bypass");
    const antworten = await life(f, [
      als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ausBypass, harness: "agy", goal: "Lies mit." })),
      als(tokenOf(f, 2), post("/api/self/seats/open", { cwd: ausAuto, harness: "agy", goal: "Lies mit." })),
      als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: verlangt, harness: "agy", goal: "x", permissionMode: "bypassPermissions" })),
      "save"], env);
    expect(antworten.map((a) => a?.status)).toEqual([200, 200, 200]);
    // a+b: agy fragt nie zuerst: wer einen engeren Modus verlangt oder selbst darin läuft, bekommt keinen
    const enger = await life(f, [
      als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "agy-plan"), harness: "agy", goal: "x", permissionMode: "plan" })),
      als(tokenOf(f, 3), post("/api/self/seats/open", { cwd: ordner(f, "agy-aus-plan"), harness: "agy", goal: "x" })),
      "save"], env);
    expect(enger.map((a) => a?.status)).toEqual([409, 409]);
    expect(String(enger[0]?.body.error)).toContain("permissionMode plan: agy on this Mac runs only in its own auto mode");
    expect(String(enger[1]?.body.error)).toContain("wider than yours (plan)");
    for (const d of ["agy-plan", "agy-aus-plan"]) expect(existsSync(join(ARGV, d))).toBe(false);
    for (const [a, d] of [[antworten[0], ausBypass], [antworten[1], ausAuto], [antworten[2], verlangt]] as const) {
      const kind = slotOf(f, Number(a?.body.slot));
      // das Kind ist ein agy-Sitz, und Fleet hält für ihn keinen Claude-Modus fest
      expect([kind.harness, kind.permissionMode ?? null]).toEqual(["agy", null]);
      const args = await agyArgs(d);
      expect(args).toContain("--model");
      expect(args.filter((x) => OHNE_RUECKFRAGE.includes(x))).toEqual([]);
    }
  }, LIFE_DEADLINE_MS * 3);

  test("c: ein agy-Kind bekommt kein Recht, das die Claude-Öffnerin nicht hat; ohne Angabe erbt es ihre", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "4" };
    const bauen = { stufe: "bauen", an: [], aus: [] };
    const [o, l] = await life(f, [
      post("/api/slots/1/open", { cwd: f.repo, label: "Bauerin", permissionMode: "auto", rechte: bauen }),
      post("/api/slots/2/open", { cwd: ordner(f, "leser-repo"), label: "Leserin", permissionMode: "auto", rechte: { stufe: "lesen", an: [], aus: [] } }),
      "save"], env);
    expect([o?.status, l?.status]).toEqual([200, 200]);
    const self = tokenOf(f, 1), erbt = ordner(f, "agy-erbt");
    const [leser, weiter, owner, geerbt] = await life(f, [
      // agy ändert in seinem Auto-Modus Dateien: eine Öffnerin, die nur liest, holt sich keinen
      als(tokenOf(f, 2), post("/api/self/seats/open", { cwd: ordner(f, "agy-leser"), harness: "agy", goal: "x" })),
      als(self, post("/api/self/seats/open", { cwd: ordner(f, "agy-weiter"), harness: "agy", goal: "x", rechte: { stufe: "landen", an: [], aus: [] } })),
      als(self, post("/api/self/seats/open", { cwd: ordner(f, "agy-deploy"), harness: "agy", goal: "x", rechte: { ...bauen, recht: ["fleet.deploy"] } })),
      als(self, post("/api/self/seats/open", { cwd: erbt, harness: "agy", goal: "x" })),
      "save"], env);
    expect([leser?.status, weiter?.status, owner?.status, geerbt?.status]).toEqual([409, 409, 409, 200]);
    expect(String(leser?.body.error)).toContain("you may not change files");
    expect(String(weiter?.body.error)).toContain("more than yours");
    expect(String(owner?.body.error)).toContain("fleet.deploy");
    const kind = slotOf(f, Number(geerbt?.body.slot));
    expect(kind).toMatchObject({ harness: "agy", rechte: { stufe: "bauen" } });
    expect((kind.rechte as { recht?: unknown }).recht).toBeUndefined();
    await agyArgs(erbt);
  }, LIFE_DEADLINE_MS * 3);

  test("d: ein agy-Sitz öffnet weder agy noch Claude, und ein Claude-Sitz öffnet kein ungezäuntes pi — wie bisher", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "4" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions" }), "save"], env);
    expect(leit?.status).toBe(200);
    const [agy] = await life(f, [als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "agy-oeffnerin"), harness: "agy", goal: "x" })), "save"], env);
    expect(agy?.status).toBe(200);
    const agySelf = tokenOf(f, Number(agy?.body.slot));
    const antworten = await life(f, [
      als(agySelf, post("/api/self/seats/open", { cwd: ordner(f, "agy-zwei"), harness: "agy", goal: "x" })),
      als(agySelf, post("/api/self/seats/open", { cwd: ordner(f, "agy-ohne"), goal: "x" })),
      als(agySelf, post("/api/self/seats/open", { cwd: ordner(f, "agy-claude"), harness: "claude", goal: "x" })),
      ...["pi", "pi-unfenced", "pi-zai-unfenced"].map((h) => als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, `claude-${h}`), harness: h, goal: "x" }))),
      "save"], env);
    expect(antworten.map((a) => a?.status)).toEqual([409, 409, 409, 409, 409, 409]);
    for (const a of [antworten[0], antworten[1], ...antworten.slice(3)])
      expect(String(a?.body.error)).toContain("runs another provider's model without Fleet's fence");
    expect(String(antworten[2]?.body.error)).toContain("is not yours (agy)");
  }, LIFE_DEADLINE_MS * 3);
});
