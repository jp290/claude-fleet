// RECHTE LESEN DEN SITZ, WIE ER WIRKLICH LÄUFT (Richtung Schritt 4, Check): ein Sitz, dessen Modus, Slot oder Rolle sich unter ihm
// geändert hat, bekommt an jeder Tür dieselbe Antwort wie ein frischer Sitz in diesem Zustand. Je Fall steht der geänderte Sitz neben
// einem frischen im selben Zustand, an derselben Tür, und beide Antworten werden verglichen, nicht nur eine.
// Jedes `life` ist ein Leben des Servers (server/branches.drive.ts); die Panes fahren ein Ersatz-claude, das wartet.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, sh, type Answer, type Fixture } from "./branches-testkit";

const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// das Ersatz-claude schreibt seine Argumente, je Slot eine Datei, und wartet
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });
const argsOf = async (slot: number): Promise<string[]> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  return readFileSync(file, "utf8").split("\0");
};
// ein Sitz in Fleets eigenem Repo (nur dort trägt der Start den Listenschnitt und mit ihm die AUTO-MODE-Zeile): ein verknüpfter
// Worktree dieses Checkouts, nur für diesen Test, wie in server/sitz-wissen.test.ts
const ROOT = realpathSync(join(import.meta.dir, ".."));
const FLEET_WT = join(realpathSync(mkdtempSync(join(tmpdir(), "rechte-live-"))), "fleet-wt");
const FLEET_WT_BRANCH = `test/rechte-live-${process.pid}-${Date.now()}`;
sh(ROOT, "worktree", "add", "-q", "-b", FLEET_WT_BRANCH, FLEET_WT, "HEAD");
afterAll(() => {
  Bun.spawnSync(["git", "-C", ROOT, "worktree", "remove", "--force", FLEET_WT]);
  Bun.spawnSync(["git", "-C", ROOT, "branch", "-D", FLEET_WT_BRANCH]);
  rmSync(join(FLEET_WT, ".."), { recursive: true, force: true });
  cleanup();
});

// die Transkripte, die der Server liest (server.ts#projDir): hier schreibt Claude Code je Zug seine permission-mode-Zeile
const PROJECTS = join(TMP, "projects");
type Eintrag = { selfToken?: string; sessionId?: string; cwd?: string };
const eintrag = (f: Fixture, slot: number): Eintrag => {
  const e = (persisted(f).slots as Record<string, Eintrag> | undefined)?.[String(slot)];
  if (!e?.selfToken) throw new Error(`no seat in slot ${slot}`);
  return e;
};
const als = (self: string, step: ReturnType<typeof post>) => ({ ...step, token: null, self });
// was Claude Code bei einem Zug schreibt — oder was ein Sitz sich selbst anhängt: dieselbe Zeile
const modusZeile = (f: Fixture, slot: number, mode: string): void => {
  const e = eintrag(f, slot);
  const dir = join(PROJECTS, e.cwd!.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${e.sessionId}.jsonl`), JSON.stringify({ type: "permission-mode", permissionMode: mode, sessionId: e.sessionId }) + "\n");
};
const ordner = (f: Fixture, name: string): string => { const d = join(dirname(f.repo), name); mkdirSync(d, { recursive: true }); return d; };
const antwort = (a: Answer | undefined) => ({ status: a?.status, error: a?.body.error ?? null, missingRight: a?.body.missingRight ?? null });

describe("der Modus einer Öffnerin ist der, in dem sie läuft — enger, nie weiter als Fleet ihn festhielt", () => {
  test("in bypass gestartet, per Shift+Tab in auto: ihre Tür antwortet wie einer frischen in auto; eine angehängte bypass-Zeile weitet nichts", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", FLEET_CLAUDE_PROJECTS_DIR: PROJECTS };
    const [geaendert, frisch] = await life(f, [
      post("/api/slots/1/open", { cwd: f.repo, label: "Geändert", permissionMode: "bypassPermissions" }),
      post("/api/slots/2/open", { cwd: f.repo, label: "Frisch", permissionMode: "auto" }),
      "save"], env);
    expect([geaendert?.status, frisch?.status]).toEqual([200, 200]);
    modusZeile(f, 1, "bypassPermissions");
    modusZeile(f, 1, "auto"); // die Person hat die Pane auf auto gestellt: die jüngste Zeile entscheidet
    modusZeile(f, 2, "auto");
    const s1 = eintrag(f, 1).selfToken!, s2 = eintrag(f, 2).selfToken!;
    const weit = (self: string, name: string) => als(self, post("/api/self/seats/open", { cwd: ordner(f, name), goal: "x", permissionMode: "bypassPermissions" }));
    const [g, fr] = await life(f, [weit(s1, "kind-g"), weit(s2, "kind-f"), "save"], env);
    expect(antwort(g)).toEqual(antwort(fr));
    expect(antwort(g)).toMatchObject({ status: 409 });
    expect(String(g?.body.error)).toContain("wider than the opener's own (auto)");

    // DIE BEDINGUNG DER ORCHESTRATORIN (8.11.): das Transkript liegt in Reichweite der Shell; ein Sitz in auto, der sich eine
    // bypass-Zeile anhängt, bleibt an seiner Tür auto
    modusZeile(f, 2, "bypassPermissions");
    const [gefaelscht] = await life(f, [weit(s2, "kind-x"), "save"], env);
    expect(antwort(gefaelscht)).toEqual(antwort(fr));
    // und in dem Modus, in dem sie läuft, öffnet sie weiter
    const [inAuto] = await life(f, [als(s1, post("/api/self/seats/open", { cwd: ordner(f, "kind-a"), goal: "x", permissionMode: "auto" })), "save"], env);
    expect(inAuto?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 4);
});

describe("auch die Branch-Tür des Owners gibt die Orchestrator-Rolle keiner zweiten (Prüfer Runde 3 D5)", () => {
  test("ein Branch mit dem Namen der Rolle öffnet nicht, solange Slot 1 sie trägt: 409 mit dem Slot; ist sie frei, öffnet er", async () => {
    const f = fixture();
    mkdirSync(join(f.repo, "a"));
    const [traeger, branch, offen] = await life(f, [post("/api/slots/1/open", { cwd: join(f.repo, "a"), label: "🎛 Orchestratorin" }),
      post("/api/branches", { repo: f.repo, name: "🎛 Orchestratorin" }), post("/api/branches/open", { repo: f.repo, branch: "branch/orchestratorin" }), "save"]);
    expect([traeger?.status, branch?.status]).toEqual([200, 201]);
    expect({ status: offen?.status, holder: offen?.body.holder, satz: String(offen?.body.error).includes("held by the seat in slot 1") })
      .toEqual({ status: 409, holder: 1, satz: true });
    const besetzt = Object.values((persisted(f).slots ?? {}) as Record<string, { cwd?: string | null }>).filter((x) => x?.cwd).length;
    expect(besetzt).toBe(1);
    const [weg, danach] = await life(f, [post("/api/slots/1/kill", {}), post("/api/branches/open", { repo: f.repo, branch: "branch/orchestratorin" })]);
    expect([weg?.status, danach?.status]).toEqual([200, 200]);
  }, LIFE_DEADLINE_MS * 3);
});

describe("die Einengung hält, auch wenn die jüngste Modus-Zeile aus dem Fenster des Kontextlesers fällt (Prüfer Runde 2 D1)", () => {
  test("bypass, dann manual per Shift+Tab, dann ein langer Zug von 630 kB ohne Modus-Zeile: die Tür antwortet weiter wie einer in manual", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", FLEET_CLAUDE_PROJECTS_DIR: PROJECTS };
    const [o] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Lang", permissionMode: "bypassPermissions" }), "save"], env);
    expect(o?.status).toBe(200);
    modusZeile(f, 1, "bypassPermissions");
    modusZeile(f, 1, "default");
    const s1 = eintrag(f, 1).selfToken!;
    const weit = (name: string) => als(s1, post("/api/self/seats/open", { cwd: ordner(f, name), goal: "x", permissionMode: "bypassPermissions" }));
    const [kurz] = await life(f, [weit("kind-kurz"), "save"], env);
    expect([kurz?.status, String(kurz?.body.error)]).toEqual([409, expect.stringContaining("wider than the opener's own (manual)")]);
    // ein langer Zug: 70 Werkzeug-Antworten zu 9 kB, keine neue Modus-Zeile
    const e = eintrag(f, 1);
    const datei = join(PROJECTS, e.cwd!.replace(/[^a-zA-Z0-9]/g, "-"), `${e.sessionId}.jsonl`);
    const zeile = JSON.stringify({ type: "user", sessionId: e.sessionId, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(9000) }] } });
    appendFileSync(datei, `${zeile}\n`.repeat(70));
    const [lang] = await life(f, [weit("kind-lang"), "save"], env);
    expect(antwort(lang)).toEqual(antwort(kurz));
  }, LIFE_DEADLINE_MS * 3);

  test("unter FLEET_NO_BYPASS läuft die Zeile in auto, auch wenn die Tür bypass wählte: die Tür liest auto, schon vor der ersten Modus-Zeile", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", FLEET_CLAUDE_PROJECTS_DIR: PROJECTS, FLEET_NO_BYPASS: "1" };
    const [o] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Testinstanz", permissionMode: "bypassPermissions" }), "save"], env);
    expect(o?.status).toBe(200);
    const [kind] = await life(f, [als(eintrag(f, 1).selfToken!, post("/api/self/seats/open", { cwd: ordner(f, "kind-nb"), goal: "x", permissionMode: "bypassPermissions" })), "save"], env);
    expect([kind?.status, String(kind?.body.error)]).toEqual([409, expect.stringContaining("wider than the opener's own (auto)")]);
  }, LIFE_DEADLINE_MS * 2);
});

describe("die AUTO-MODE-Zeile folgt dem Modus, den die Zeile wirklich setzt, nicht der Rolle (Mängel 144)", () => {
  test("ein Sitz in Fleets Repo in manual liest nicht, er laufe in auto; einer in auto liest es, auch ohne Listenschnitt", async () => {
    const f = fixture();
    const [m, a] = await life(f, [post("/api/slots/3/open", { cwd: FLEET_WT, label: "Manuell", permissionMode: "manual" }),
      post("/api/slots/4/open", { cwd: FLEET_WT, label: "Auto", permissionMode: "auto" }), "save"]);
    expect([m?.status, a?.status]).toEqual([200, 200]);
    const sicht = (args: string[]) => ({ modus: args[args.indexOf("--permission-mode") + 1],
      autoZeile: args.some((x) => x.includes("AUTO-MODE: You run in auto mode.")) });
    expect([sicht(await argsOf(3)), sicht(await argsOf(4))]).toEqual([{ modus: "manual", autoZeile: false }, { modus: "auto", autoZeile: true }]);
  }, LIFE_DEADLINE_MS * 2);
});

describe("eine Kante gehört zwei Sitzen, nicht zwei Slots (Mängel 182; der Fall des Prüfers von Schritt 3)", () => {
  test("ein Fremder, der den Slot nach der Kante nahm, bekommt dieselbe Antwort wie ein frischer Sitz ohne Kante, in beide Richtungen", async () => {
    const f = fixture();
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    const opened = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post("/api/slots/2/open", { cwd: join(f.repo, "a"), label: "A" }),
      // ein pi-Sitz: zwei Claude-Sitze schreiben sich ohne Kante (server/anthropic-post.test.ts), die Kante gilt, wo einer keiner ist
      post("/api/slots/3/open", { cwd: join(f.repo, "b"), label: "B", harness: "pi" }),
      post("/api/slots/4/open", { cwd: join(f.repo, "c"), label: "C" })]);
    expect(opened.map((o) => o.status)).toEqual([200, 200, 200, 200]);
    const tok = (n: number) => eintrag(f, n).selfToken!;
    const schreib = (from: number, to: number, key: string) => als(tok(from),
      post("/api/self/messages", { to: { kind: "session", slot: to }, payload: { kind: "text", text: `von ${from}` }, idempotencyKey: key }));
    const [frei, vorher] = await life(f, [als(tok(1), post("/api/self/kanten", { between: [2, 3], why: "A und B bauen zusammen" })), schreib(2, 3, "1")]);
    expect([frei?.status, vorher?.status]).toEqual([201, 200]);
    // B endet, ein Fremder nimmt Slot 3 im selben Ordner
    const [weg] = await life(f, [post("/api/slots/3/kill", {})]);
    expect(weg?.status).toBe(200);
    const [fremd] = await life(f, [post("/api/slots/3/open", { cwd: join(f.repo, "b"), label: "Fremd", harness: "pi" }), "save"]);
    expect(fremd?.status).toBe(200);
    const [aZuFremd, cZuFremd, fremdZuA, fremdZuC] = await life(f, [schreib(2, 3, "2"), schreib(4, 3, "3"), schreib(3, 2, "4"), schreib(3, 4, "5")]);
    expect([aZuFremd?.status, fremdZuA?.status]).toEqual([cZuFremd?.status, fremdZuC?.status]);
    expect(aZuFremd?.status).toBe(409);
    expect(String(aZuFremd?.body.error)).toContain("slot 3 holds another seat now");
    // wer schreibt, ist der Fremde: die Abweisung nennt seinen eigenen Slot, nicht den von A, der A geblieben ist (Prüfer Runde 2 D2)
    expect(String(fremdZuA?.body.error)).toContain("the edge between slot 3 and slot 2 was given to the seat that held slot 3 before you");
    expect(String(fremdZuA?.body.error)).not.toContain("slot 2 holds another seat");
  }, LIFE_DEADLINE_MS * 6);
});

describe("die Orchestrator-Rolle hat einen Träger, an jeder Tür, auch bei zwei gleichzeitigen Starts (Mängel 196, 197)", () => {
  type Zeile = { label?: string | null; cwd?: string | null };
  const zeile = (f: Fixture, slot: number): Zeile | undefined => (persisted(f).slots as Record<string, Zeile> | undefined)?.[String(slot)];
  const vergeben = (a: Answer | undefined, traeger: number) => ({ status: a?.status, holder: a?.body.holder,
    nenntTraeger: String(a?.body.error ?? "").includes(`held by the seat in slot ${traeger}; end that seat first`) });

  test("zwei gleichzeitige Öffnungen mit dem Label: eine öffnet, die andere bekommt 409 mit dem Slot der ersten", async () => {
    const f = fixture();
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    // ein schlichter Sitz zuerst: er startet den tmux-Server der Fixture, sonst stolpern zwei erste Panes übereinander (503), nicht über die Rolle
    const [, zwei, drei] = await life(f, [
      post("/api/slots/1/open", { cwd: join(f.repo, "c"), label: "Bau" }),
      { background: post("/api/slots/2/open", { cwd: join(f.repo, "a"), label: "Orchestrator" }) },
      { background: post("/api/slots/3/open", { cwd: join(f.repo, "b"), label: "🎛 Orchestratorin" }) },
      "abwarten", "save"]);
    const [sieger, verlierer] = zwei?.status === 200 ? [2, 3] : [3, 2];
    const antworten: Record<number, Answer | undefined> = { 2: zwei, 3: drei };
    expect(antworten[sieger]?.status).toBe(200);
    expect(vergeben(antworten[verlierer], sieger)).toEqual({ status: 409, holder: sieger, nenntTraeger: true });
    // die abgewiesene Öffnung hinterlässt keinen Sitz
    expect(zeile(f, verlierer)?.cwd ?? null).toBeNull();
  }, LIFE_DEADLINE_MS * 2);

  test("solange eine Trägerin lebt: Öffnen und Umbenennen in die Rolle bekommen 409 mit ihrem Slot; ist sie fort, trägt die Umbenennung die Rolle und sagt, was das heißt", async () => {
    const f = fixture();
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    const [traeger, schlicht, zweite, umbenannt] = await life(f, [
      post("/api/slots/1/open", { cwd: join(f.repo, "a"), label: "🎛 Orchestratorin" }),
      post("/api/slots/2/open", { cwd: join(f.repo, "b"), label: "Bau" }),
      post("/api/slots/3/open", { cwd: join(f.repo, "c"), label: "Orchestrator" }),
      post("/api/slots/2/rename", { label: "Orchestrator zwei" }),
      "save"]);
    expect([traeger?.status, schlicht?.status]).toEqual([200, 200]);
    expect(vergeben(zweite, 1)).toEqual({ status: 409, holder: 1, nenntTraeger: true });
    expect(vergeben(umbenannt, 1)).toEqual({ status: 409, holder: 1, nenntTraeger: true });
    expect([zeile(f, 2)?.label, zeile(f, 3)?.cwd ?? null]).toEqual(["Bau", null]);
    // eine Umbenennung, die nicht in die Rolle führt, geht wie immer und sagt nichts über die Rolle
    const [anders] = await life(f, [post("/api/slots/2/rename", { label: "Bau zwei" })]);
    expect([anders?.status, anders?.body.roleNote]).toEqual([200, undefined]);
    // die Trägerin endet: die Rolle wandert, eins nach dem anderen
    const [weg, rein] = await life(f, [post("/api/slots/1/kill", {}), post("/api/slots/2/rename", { label: "Orchestrator" }), "save"]);
    expect([weg?.status, rein?.status, rein?.body.error]).toEqual([200, 200, undefined]);
    expect(String(rein?.body.roleNote)).toContain("The seat in slot 2 now holds the Orchestrator role: its successor starts as the Orchestrator");
    expect(zeile(f, 2)?.label).toBe("Orchestrator");
    // wer die Rolle schon trägt, bekommt beim Umbenennen innerhalb der Rolle keinen neuen Hinweis
    const [innen] = await life(f, [post("/api/slots/2/rename", { label: "🎛 Orchestratorin" })]);
    expect([innen?.status, innen?.body.roleNote]).toEqual([200, undefined]);
  }, LIFE_DEADLINE_MS * 4);
});

describe("ein Sitz im eigenen Setup in auto erfährt, wo die Fälle des Klassifizierers stehen (Prüfer Runde 2 D3)", () => {
  test("auto im fremden Ordner, auch ohne Bibliothek: die Zeile und das Startfenster nennen die Tür des Packs; manual nicht", async () => {
    const f = fixture();
    for (const d of ["auto", "manuell"]) mkdirSync(join(f.repo, d));
    const [a, m, fa] = await life(f, [
      post("/api/slots/5/open", { cwd: join(f.repo, "auto"), label: "Eigen auto", permissionMode: "auto", bibliothek: false }),
      post("/api/slots/6/open", { cwd: join(f.repo, "manuell"), label: "Eigen manuell", permissionMode: "manual", bibliothek: false }),
      { method: "GET", path: "/api/slots/5/fassung?anlass=laufend" }, "save"]);
    expect([a?.status, m?.status, fa?.status]).toEqual([200, 200, 200]);
    const tuer = "GET /api/self/context/classifier-in-fleet";
    expect([(await argsOf(5)).some((x) => x.includes(tuer)), (await argsOf(6)).some((x) => x.includes(tuer))]).toEqual([true, false]);
    expect(JSON.stringify(fa?.body)).toContain(tuer);
  }, LIFE_DEADLINE_MS * 2);
});
