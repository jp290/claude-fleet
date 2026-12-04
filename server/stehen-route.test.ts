// A seat that stands says so, at the real server (server.ts#tickWarteHinweis, src/stehen.ts): the board's row carries one sentence's
// kind once a stand has held 30 s, and whoever gives the seat its work is told once per stand. The panes are real tmux panes whose
// stand-in claude paints what the test writes to its file and, while a marker file stands beside it, empties its field on Enter.
// Claude Code's presence file is written by the test under the kit's HOME, as 2.1.325 writes it. The tick's clock is set (`warte`).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { postfachFleetNoteKey } from "./postfach-zustellen";
import { lsofHalter } from "./agy-gespraech";
import { piSessionSlug } from "./pi-zai-fence";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import { LEERLAUF } from "./warte-hinweis.fixtures";

const { TMP, BIN, KIT_HOME, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const FRAMES = join(TMP, "frames");
mkdirSync(FRAMES);
const SESSIONS = join(KIT_HOME, ".claude", "sessions");
mkdirSync(SESSIONS, { recursive: true });
// pi-zai-unfenced is the reachable pi harness here (the fenced adapters' bwrap stand-in executes nothing, so no pane of
// theirs ever paints): its pane runs the pi this PATH finds first — this painter, frames from a file named by its slot,
// with the readiness gauge under the composer rules as pi paints it. The seat's Z.ai key file stays a placeholder, read
// only by the spawn line's guard, never printed.
const PI_SCHLUESSEL = join(KIT_HOME, ".config", "claude-fleet", "secrets", "zai-coding-plan.key");
mkdirSync(dirname(PI_SCHLUESSEL), { recursive: true });
writeFileSync(PI_SCHLUESSEL, "platzhalter\n");
writeFileSync(join(BIN, "pi"), `#!/bin/sh
f="${FRAMES}/pi-$FLEET_SELF_SLOT"; last=x
while :; do cur=$(cat "$f" 2>/dev/null); if [ "$cur" != "$last" ]; then printf '\\033[H\\033[2J%s\\n' "$cur"; last=$cur; fi; sleep 0.2; done
`, { mode: 0o755 });
const PI_ENTFALTET = "pi-zai-unfenced";
// agy on the Mac runs the agy this PATH finds first (server/agy-mac.ts): this painter, frames from a file named by its folder,
// typed input swallowed so a delivery never paints under its footer. Where the test names a log for the folder, it holds that log
// open for writing for its whole life, as agy holds its own, and where it names another agy's log, that one for reading, as every
// agy but the youngest on the machine holds the youngest one's (server/agy-modus.ts, measured 2.12.)
writeFileSync(join(BIN, "agy"), `#!/bin/sh
f="${FRAMES}/agy-$(basename "$PWD")"; last=x
[ -s "$f.log" ] && exec 8>>"$(cat "$f.log")"
[ -s "$f.fremd" ] && exec 7<"$(cat "$f.fremd")"
stty -echo 2>/dev/null; ( cat > /dev/null ) < /dev/tty &
while :; do cur=$(cat "$f" 2>/dev/null); if [ "$cur" != "$last" ]; then printf '\\033[H\\033[2J%s\\n' "$cur"; last=$cur; fi; sleep 0.2; done
`, { mode: 0o755 });
writeFileSync(join(BIN, "claude"), `#!/bin/sh
f="${FRAMES}/$(basename "$PWD")"; last=x
( while IFS= read -r _; do [ -e "$f.enter" ] && printf '❯ \\n' > "$f"; done ) < /dev/tty &
while :; do cur=$(cat "$f" 2>/dev/null); if [ "$cur" != "$last" ]; then printf '\\033[H\\033[2J%s\\n' "$cur"; last=$cur; fi; sleep 0.2; done
`, { mode: 0o755 });
// a look at the screen that does not return: while HANG stands, the waiting tick's joined capture waits until the test takes HANG away.
// Not a fixed sleep: the first tick spends Fleet's 10 s limit on each of the two seats, and a look held 20 s returned just as the second
// tick began whenever a timer fired late under load; that tick then looked again, waited 10 s more, and the life met the testkit's 30 s
// deadline (WH check 26.11., „[Zitat entfernt]“; a 19 s hold makes it every time)
const HANG = join(TMP, "hang");
const TMUX = Bun.which("tmux");
if (!TMUX) throw new Error("no tmux on PATH");
writeFileSync(join(BIN, "tmux"), `#!/bin/sh
case " $* " in *" capture-pane -p -J "*) while [ -e "${HANG}" ]; do sleep 0.2; done;; esac
exec ${TMUX} "$@"
`, { mode: 0o755 });

const W = 180_000;
type Msg = { idempotencyKey: string; to: { kind: string; slot?: number; openedAt?: number; role?: string }; payload: { text: string } };
type Row = { id: number; steht?: { art: string; seit: number } };
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`no self token for slot ${slot}`);
  return t;
};
const sessionOf = (f: Fixture, slot: number): string => {
  const id = (persisted(f).slots as Record<string, { sessionId?: string }> | undefined)?.[String(slot)]?.sessionId;
  if (!id) throw new Error(`no session id for slot ${slot}`);
  return id;
};
const opened = (a: Answer | undefined): { slot: number; frame: string } => {
  if (a?.status !== 200) throw new Error(`open failed: ${JSON.stringify(a)}`);
  return { slot: Number(a.body.slot), frame: join(FRAMES, basename(String(a.body.cwd))) };
};
const hinweise = (f: Fixture): Msg[] => ((persisted(f).messages as { entries?: Msg[] } | undefined)?.entries ?? [])
  .filter((m) => m.payload.text.startsWith("[fleet · standing notice]"));
const geschrieben = (a: Answer | undefined): number => ((a?.body.geschrieben as unknown[] | undefined) ?? [null, null, null]).length;
const steht = (a: Answer | undefined, slot: number): string | null =>
  (a?.body.slots as Row[] | undefined)?.find((x) => x.id === slot)?.steht?.art ?? null;
const zeige = (datei: string, text: string, ms = 1500) => ({ datei, text, ms });
const praesenz = (f: Fixture, slot: number, status: string, waitingFor?: string): void =>
  writeFileSync(join(SESSIONS, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: sessionOf(f, slot), cwd: "/x",
    tmux: `s${slot}:@1.%1`, status, ...(waitingFor ? { waitingFor } : {}), updatedAt: Date.now(), statusUpdatedAt: Date.now() }));
const audits = (f: Fixture, event: string): string[] => {
  const file = join(f.state, "audit.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.includes(`"${event}"`)) : [];
};
// a seat opened by a lead seat: the lead is the one told
async function paar(f: Fixture): Promise<{ L: { slot: number }; S: { slot: number; frame: string; cwd: string } }> {
  const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
    post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
  const L = opened(lead);
  const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
    { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
  const o = opened(seat);
  return { L, S: { ...o, cwd: String((seat as { body: { cwd?: unknown } }).body.cwd ?? "") } };
}
const SAFEGUARD = ` Session paused\n Claude's safeguards flagged this request.\n\n ❯ 1. Switch to Opus 4.8\n   2. Edit prompt and retry with Opus 5.5\n\n Esc to cancel\n`;
// CLAUDE CODE AT A PROVIDER ERROR IT CANNOT GET PAST. The text is the measured dead round of slot 3
// (isApiErrorMessage, model "<synthetic>", zero usage); the screen renders that
// text as the turn's last line above the prompt, the ⏺ shape a quoted assistant line renders (measured
// 5.11. on 2.1.318). The transcript line is planted where Claude Code writes it (projDir(cwd)).
const FEHLER_TEXT = "API Error: 529 Overloaded. This is a server-side issue, usually temporary";
const FUSS = "  ctx [##--------] 5%";
const FEHLER_FRAME = `⏺ ${FEHLER_TEXT}\n❯ \n\n${FUSS}\n`;
const ANTWORT_FRAME = `⏺ The retry went through and this reply finished.\n❯ \n\n${FUSS}\n`;
const fehlerZeile = (ts: string): string => JSON.stringify({ type: "assistant", timestamp: ts, error: "server_error",
  isApiErrorMessage: true, message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: FEHLER_TEXT }],
    usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } });
const echteZeile = (ts: string, text: string): string => JSON.stringify({ type: "assistant", timestamp: ts,
  message: { model: "claude-opus-5-5[1m]", role: "assistant", content: [{ type: "text", text }],
    usage: { input_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 4 } } });
const transkript = (f: Fixture, cwd: string, sessionId: string): string =>
  join(TMP, "claude-projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
// what Fleet's book holds for a send a server death cut off (server/getippt.ts): the occupant, when, the hash of what was typed
const buch = (f: Fixture, slot: number, typed: string, at = Date.now()): void => {
  const openedAt = (persisted(f).slots as Record<string, { openedAt: number }>)[String(slot)]!.openedAt;
  writeFileSync(join(f.state, "fleet-getippt.json"), JSON.stringify({ [slot]: { openedAt, at, header: null, text: typed } }));
};
const POST = "[fleet-delivery · mailbox message · path=postfach · Slot 9 · next step: read] Bitte prüfe X";
// wider than a pane row: Claude Code wraps it, continuation rows indented two cells (Prüfer F1)
const LANG = `${POST} und sag mir bis heute Abend, ob der Test grün ist, und was du dafür gelesen hast, mit Datei und Zeile.`;
const umbrochen = (text: string, breite = 60): string => {
  const rows: string[] = [];
  for (let i = 0; i < text.length; i += breite) rows.push(text.slice(i, i + breite));
  return `\n${rows.map((z, k) => (k === 0 ? `❯ ${z}` : `  ${z}`)).join("\n")}\n`;
};

describe("a seat that stands says so", () => {
  test("the safeguard pause: on the board after 30 s, its opener told once after the waiting time, gone with the dialog", async () => {
    const f = fixture();
    const { L, S } = await paar(f);
    praesenz(f, S.slot, "waiting", "dialog open");
    const r = await life(f, [
      zeige(S.frame, SAFEGUARD), { warte: -W }, get("/api/sessions"), { warte: 0 }, { warte: 1000 }, // 0–4
      zeige(S.frame, LEERLAUF), { warte: 2000 }, get("/api/sessions"),                              // 5–7
    ]);
    expect(steht(r[2], S.slot)).toBe("safeguard");
    expect([geschrieben(r[1]), geschrieben(r[3]), geschrieben(r[4])]).toEqual([0, 1, 0]);
    // the dialog is gone from the screen but Claude Code still says it waits: a dialog, not the pause any more
    expect(steht(r[7], S.slot)).toBe(null); // a new episode, 30 s not held yet
    const m = hinweise(f);
    expect(m.map((x) => x.to)).toEqual([{ kind: "session", slot: L.slot, openedAt: expect.any(Number) }]);
    expect(m[0]!.payload.text).toContain(`Slot ${S.slot} (Sitz) has been standing since `);
    expect(m[0]!.payload.text).toContain('"Session paused" dialog');
    expect(postfachFleetNoteKey(m[0]!.idempotencyKey)).toBe(true);
    praesenz(f, S.slot, "idle");
    const r2 = await life(f, [{ warte: 3 * W }, get("/api/sessions")]);
    expect(steht(r2[1], S.slot)).toBe(null);
  }, LIFE_DEADLINE_MS * 4);

  test("Fleet's message unsent in a quiet field: one Enter; when it stays, the board and the opener know at once", async () => {
    const f = fixture();
    const { L, S } = await paar(f);
    praesenz(f, S.slot, "idle");
    buch(f, S.slot, POST);
    // 5–9: the pane repaints (the Enter that sent nothing is output too), then goes quiet again: no second Enter, no second notice
    const r = await life(f, [zeige(S.frame, `\n❯ ${POST}\n`), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions"), { warte: -W + 5000 },
      { ausgabe: S.slot, vorMs: 0 }, { warte: -W + 10_000 }, { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W + 45_000 }, get("/api/sessions")]);
    expect([steht(r[3], S.slot), steht(r[9], S.slot)]).toEqual(["composer", "composer"]);
    expect([2, 4, 6, 8].map((i) => geschrieben(r[i]))).toEqual([1, 0, 0, 0]);
    expect(audits(f, "fleet_rest_enter").length).toBe(1);
    expect(audits(f, "fleet_rest_enter")[0]).toContain("still in the field");
    const m = hinweise(f);
    expect(m.map((x) => x.to.slot)).toEqual([L.slot]);
    expect(m[0]!.payload.text).toContain("Pressing Enter in that pane sends it.");
  }, LIFE_DEADLINE_MS * 3);

  test("Fleet's message the Enter takes: sent, nothing stands, nobody told", async () => {
    const f = fixture();
    const { S } = await paar(f);
    praesenz(f, S.slot, "idle");
    writeFileSync(`${S.frame}.enter`, "");
    buch(f, S.slot, LANG);
    const r = await life(f, [zeige(S.frame, umbrochen(LANG)), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions")]);
    expect([geschrieben(r[2]), steht(r[3], S.slot)]).toEqual([0, null]);
    expect(audits(f, "fleet_rest_enter")[0]).toContain("sent");
    expect(readFileSync(S.frame, "utf8")).toBe("❯ \n");
  }, LIFE_DEADLINE_MS * 3);

  test("a folded paste: Fleet's after a restart when its book says it typed there, otherwise a text it leaves alone", async () => {
    const f = fixture();
    const { S } = await paar(f);
    praesenz(f, S.slot, "idle");
    writeFileSync(`${S.frame}.enter`, "");
    const gefaltet = "\n❯ [Pasted text #1 +40 lines]\n";
    // no book entry: the text is no one Fleet knows; nothing is pressed (the field would empty), the seat stands
    const r = await life(f, [zeige(S.frame, gefaltet), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions"), { warte: 0 }]);
    expect([steht(r[3], S.slot), readFileSync(S.frame, "utf8")]).toEqual(["feld", gefaltet]);
    expect(audits(f, "fleet_rest_enter")).toEqual([]);
    expect(geschrieben(r[4])).toBe(1); // told after the waiting time, as the question is
    expect(hinweise(f)[0]!.payload.text).toContain("In that pane, send the text with Enter or clear it.");
    // the book says Fleet typed into this occupant and never saw it taken: its Enter goes
    // a book entry older than ten minutes is no cut-off send any more (Prüfer D1): the person's folded paste stays untouched
    buch(f, S.slot, "irgendwas", Date.now() - 11 * 60_000);
    const r1 = await life(f, [zeige(S.frame, gefaltet), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions")]);
    expect([steht(r1[3], S.slot), readFileSync(S.frame, "utf8")]).toEqual(["feld", gefaltet]);
    // a Fleet head with the person's words after it, or a delivery pulled back other than typed (Prüfer D2): not pressed either
    buch(f, S.slot, POST);
    const mehr = `\n❯ ${POST} und noch ein Satz von mir\n`;
    const rd = await life(f, [zeige(S.frame, mehr), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions")]);
    expect([steht(rd[3], S.slot), readFileSync(S.frame, "utf8")]).toEqual(["feld", mehr]);
    expect(audits(f, "fleet_rest_enter")).toEqual([]);
    buch(f, S.slot, "irgendwas");
    const r2 = await life(f, [zeige(S.frame, gefaltet), { ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, get("/api/sessions")]);
    expect([steht(r2[3], S.slot), readFileSync(S.frame, "utf8")]).toEqual([null, "❯ \n"]);
    expect(audits(f, "fleet_rest_enter").at(-1)).toContain("sent");
    expect(JSON.parse(readFileSync(join(f.state, "fleet-getippt.json"), "utf8"))).toEqual({});
  }, LIFE_DEADLINE_MS * 4);

  test("a look at the screen that does not return: the tick goes on, the seat reads unseen", async () => {
    const f = fixture();
    const { S } = await paar(f);
    rmSync(join(SESSIONS, `${process.pid}.json`), { force: true });
    writeFileSync(HANG, "");
    try {
      const r = await life(f, [{ ausgabe: S.slot, vorMs: 120_000 }, { warte: -W }, { warte: -W + 5000 }, get("/api/sessions")]);
      expect(steht(r[3], S.slot)).toBe("unlesbar");
      expect(geschrieben(r[2])).toBe(0); // board only: a hung tmux would otherwise send one notice per seat
      // one row per unseen stretch: no held look returns inside this life, so the second tick finds both still running
      expect(audits(f, "warte_unlesbar").length).toBeGreaterThanOrEqual(1);
    } finally { rmSync(HANG, { force: true }); }
  }, LIFE_DEADLINE_MS * 3);

  test("an API error the agent cannot get past: on the board after 30 s, its opener told with the error, gone when the agent goes on", async () => {
    const f = fixture();
    const { L, S } = await paar(f);
    praesenz(f, S.slot, "idle");
    const datei = transkript(f, S.cwd, sessionOf(f, S.slot));
    mkdirSync(dirname(datei), { recursive: true });
    const errTs = new Date(Date.now() - 10 * 60_000).toISOString();
    const r = await life(f, [
      zeige(S.frame, FEHLER_FRAME),
      { datei, text: `${fehlerZeile(errTs)}\n`, ms: 300 },
      { ausgabe: S.slot, vorMs: 120_000 },
      { warte: -W }, get("/api/sessions"),                      // 3, 4: the board names the stand
      { warte: 0 }, { warte: 1000 }, get("/api/sessions"),      // 5, 6, 7: the opener is told once
      // the agent gets past it: a real reply is the transcript's last round, the pane moved on, the stand is gone
      { datei, text: `${fehlerZeile(errTs)}\n${echteZeile(new Date(Date.now() - 30_000).toISOString(), "The retry went through and this reply finished.")}\n`, ms: 300 },
      zeige(S.frame, ANTWORT_FRAME),
      { ausgabe: S.slot, vorMs: 120_000 },
      { warte: W + 5000 }, get("/api/sessions"),                // 11, 12
    ]);
    expect(steht(r[4], S.slot)).toBe("anbieter");
    expect([geschrieben(r[3]), geschrieben(r[5]), geschrieben(r[6])]).toEqual([0, 1, 0]);
    expect(steht(r[7], S.slot)).toBe("anbieter");
    const m = hinweise(f);
    expect(m.map((x) => x.to.slot)).toEqual([L.slot]);
    expect(m[0]!.payload.text).toContain(`Slot ${S.slot} (Sitz) has been standing since `);
    expect(m[0]!.payload.text).toContain(`which it does not retry by itself: "${FEHLER_TEXT}"`);
    expect(m[0]!.payload.text).toContain("send it on again or switch the model");
    // the stand is over: no second notice, nothing on the board — a seat resting without an error rests
    expect([geschrieben(r[11]), steht(r[12], S.slot)]).toEqual([0, null]);
  }, LIFE_DEADLINE_MS * 4);

  test("a pane that still works on it (busy presence, the agent's own retry) is no stand", async () => {
    const f = fixture();
    const { S } = await paar(f);
    praesenz(f, S.slot, "busy");
    const datei = transkript(f, S.cwd, sessionOf(f, S.slot));
    mkdirSync(dirname(datei), { recursive: true });
    const errTs = new Date(Date.now() - 10 * 60_000).toISOString();
    const r = await life(f, [
      zeige(S.frame, FEHLER_FRAME),
      { datei, text: `${fehlerZeile(errTs)}\n`, ms: 300 },
      { ausgabe: S.slot, vorMs: 120_000 },
      { warte: -W }, get("/api/sessions"),
      { warte: 0 }, get("/api/sessions"),
    ]);
    expect([steht(r[4], S.slot), geschrieben(r[5]), steht(r[6], S.slot)]).toEqual([null, 0, null]);
    expect(hinweise(f)).toEqual([]);
  }, LIFE_DEADLINE_MS * 3);

  // agy runs unfenced only on the Mac (server/agy-mac.ts); a Claude seat in bypass opens it, as in server/agy-oeffnet-sitze.test.ts
  test.skipIf(process.platform !== "darwin")("an agy seat at its quota: the pane is the sensor, the board names it with the return, its opener is told", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions",
      rechte: { stufe: "bauen", an: [], aus: [] } }), "save"], env);
    expect(leit?.status).toBe(200);
    const ordner = join(dirname(f.repo), "neon");
    mkdirSync(ordner, { recursive: true });
    const [auf] = await life(f, [{ ...post("/api/self/seats/open", { cwd: ordner, harness: "agy", goal: "Plane." }), token: null, self: tokenOf(f, 1) }, "save"], env);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    const A = { slot: Number(auf?.body.slot), frame: join(FRAMES, "agy-neon") };
    // the measured screen of 23.11. (agy 1.5.14), the reply above shortened
    const regel = "─".repeat(52);
    const fuss = "? for shortcuts         auto · Gemini 4 Neon · xhigh";
    const kontingent = "⚠ Individual quota reached. Please upgrade your\nsubscription to increase your limits. Resets in\n119h40m10s.\nError ID: 00000000-90";
    const rahmen = (oben: string): string => `  Der Bericht steht bereit.\n\n● Explored 5 files (erbaue...) (ctrl+o to expand)\n\n${oben}\n\n${regel}\n>\n${regel}\n${fuss}\n`;
    const r = await life(f, [
      zeige(A.frame, rahmen(kontingent)),
      { ausgabe: A.slot, vorMs: 120_000 },
      { warte: -W }, get("/api/sessions"),                      // 2, 3
      { warte: 0 }, { warte: 1000 }, get("/api/sessions"),      // 4, 5, 6
      // a message reached it and it answered: newer content under the error, no stand, no second notice
      zeige(A.frame, rahmen(`${kontingent}\n\n${regel}\n> [fleet-delivery · Slot ${A.slot}] Weiter?\n\n  Ja, es geht weiter.`)),
      { ausgabe: A.slot, vorMs: 120_000 },
      { warte: W + 5000 }, get("/api/sessions"),                // 8, 9, 10
    ], env);
    expect(steht(r[3], A.slot)).toBe("anbieter");
    expect([geschrieben(r[2]), geschrieben(r[4]), geschrieben(r[5])]).toEqual([0, 1, 0]);
    const row = (r[6]?.body.slots as (Row & { steht?: { fehler?: string; resetAt?: number | null } })[] | undefined)?.find((x) => x.id === A.slot);
    expect(row?.steht?.fehler).toStartWith("Individual quota reached. Please upgrade your subscription");
    expect(row?.steht?.resetAt).toBeGreaterThan(Date.now() + 119 * 3600_000);
    const m = hinweise(f);
    expect(m.map((x) => x.to)).toEqual([{ kind: "session", slot: 1, openedAt: expect.any(Number) }]);
    expect(m[0]!.payload.text).toContain(`Slot ${A.slot}`);
    expect(m[0]!.payload.text).toContain("Individual quota reached");
    expect(m[0]!.payload.text).toContain("the limit resets at");
    expect([geschrieben(r[9]), steht(r[10], A.slot)]).toEqual([0, null]);
  }, LIFE_DEADLINE_MS * 4);

  // 25.11.: an agy lead opened two agy checkers in its own folder; both doors answered 200, both panes stayed plain shells
  // (`agy: another agy seat runs in this folder … - agy not started.`), and nothing on the board said so
  test.skipIf(process.platform !== "darwin")("an agy seat that cannot start: the door refuses a second one in a held folder; one whose line starts no agy is on the board at once, its opener told", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions",
      rechte: { stufe: "bauen", an: [], aus: [] } }), "save"], env);
    expect(leit?.status).toBe(200);
    const geteilt = join(dirname(f.repo), "geteilt"), unter = join(geteilt, "unter"), gesperrt = join(dirname(f.repo), "gesperrt");
    for (const d of [unter, gesperrt]) mkdirSync(d, { recursive: true });
    // the folder lock held from outside, as a pane Fleet no longer counts would hold it: the seat's own line meets it and starts no agy
    const sperre = join(KIT_HOME, ".config", "claude-fleet", "agy-agent", "locks", `${piSessionSlug(realpathSync(gesperrt))}.lock`);
    mkdirSync(dirname(sperre), { recursive: true });
    const halter = Bun.spawn(["/usr/bin/perl", "-MFcntl=:flock", "-e", "open(F, '>>', $ARGV[0]) or die; flock(F, LOCK_EX) or die; $| = 1; print qq(held\\n); sleep 600", sperre],
      { stdout: "pipe" });
    try {
      await halter.stdout.getReader().read();
      const auf = (cwd: string, label: string) => ({ ...post("/api/self/seats/open", { cwd, harness: "agy", label, goal: "Prüfe." }), token: null, self: tokenOf(f, 1) });
      const r = await life(f, [auf(geteilt, "Erster"), auf(geteilt, "Zweiter"), auf(unter, "Unten"), auf(gesperrt, "Gesperrt"), "save"], env);
      expect([r[0]?.status, r[2]?.status, r[3]?.status]).toEqual([200, 200, 200]);
      const erster = Number(r[0]?.body.slot);
      // the second seat in the held folder: no 200, a refusal naming the seat that holds it and what helps
      expect(r[1]?.status).toBe(400);
      expect(String(r[1]?.body.error)).toContain(`agy takes one seat per folder, and slot ${erster} (Erster) holds ${geteilt}`);
      expect(String(r[1]?.body.error)).toContain("open this seat in a folder of its own (a subfolder will do), or end that seat first");
      const G = Number(r[3]?.body.slot);
      const s = await life(f, [
        { datei: join(TMP, "pause"), text: "", ms: 2500 },       // 0: the pane prints its line
        { ausgabe: G, vorMs: 120_000 },                          // 1
        { warte: -W }, get("/api/sessions"),                     // 2, 3
        { warte: 0 },                                            // 4: told once, not again
      ], env);
      expect(geschrieben(s[2])).toBe(1);
      expect(geschrieben(s[4])).toBe(0);
      const rows = s[3]?.body.slots as (Row & { steht?: { fehler?: string } })[] | undefined;
      expect(rows?.find((x) => x.id === G)?.steht).toMatchObject({ art: "ungestartet", fehler: "another agy seat runs in this folder and holds its conversation" });
      // the seats that started stand on nothing
      expect([steht(s[3], erster), steht(s[3], Number(r[2]?.body.slot))]).toEqual([null, null]);
      const m = hinweise(f);
      expect(m.map((x) => x.to)).toEqual([{ kind: "session", slot: 1, openedAt: expect.any(Number) }]);
      expect(m[0]!.payload.text).toContain(`Slot ${G} (Gesperrt) has been standing since`);
      expect(m[0]!.payload.text).toContain("the door that opened it answered 200");
      expect(m[0]!.payload.text).toContain("open it again in a folder of its own");
    } finally {
      halter.kill();
    }
  }, LIFE_DEADLINE_MS * 4);

  // 2.12.: agy's login changed twice; each time agy set its running seats back from auto to its default mode, and the
  // lead on slot 7 stood at command questions for hours while nothing said why. agy's own log is the sensor (server/agy-modus.ts)
  test.skipIf(process.platform !== "darwin")("an agy seat agy set back from auto: the board says it is out of auto, also while it works, its opener is told once per fall, and back in auto it is gone", async () => {
    const f = fixture();
    // agy stamps its log in local time, and in the field agy and the server share one clock: so does this server with the test, whose own is UTC (bun test)
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", TZ: "UTC" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions",
      rechte: { stufe: "bauen", an: [], aus: [] } }), "save"], env);
    expect(leit?.status).toBe(200);
    const ordner = join(dirname(f.repo), "argon");
    mkdirSync(ordner, { recursive: true });
    // the log this seat's agy writes and holds open, where agy keeps its logs under the home the server runs in; lines in agy's measured form
    const log = join(KIT_HOME, ".gemini", "antigravity-cli", "log", "cli-20261202_142719.log");
    mkdirSync(dirname(log), { recursive: true });
    const z = (n: number): string => String(n).padStart(2, "0");
    const zeile = (vorMs: number, faden: string, wert: string): string => {
      const d = new Date(Date.now() - vorMs);
      return `I${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())}.073764 ${faden.padStart(7)} manager.go:1801] SetCycleMode called: ${wert}\n`;
    };
    const gestartet = zeile(3600_000, "232", "auto");
    const gefallen = `${gestartet}${zeile(600_000, "8355", "")}`;
    writeFileSync(log, gestartet);
    writeFileSync(join(FRAMES, "agy-argon.log"), log);
    // a younger agy runs on the machine, in auto: this seat's agy holds that log too, for reading
    const juengstes = join(dirname(log), "cli-20261202_180701.log");
    writeFileSync(juengstes, zeile(60_000, "232", "auto"));
    writeFileSync(join(FRAMES, "agy-argon.fremd"), juengstes);
    const [auf] = await life(f, [{ ...post("/api/self/seats/open", { cwd: ordner, harness: "agy", label: "Argon", goal: "Plane." }), token: null, self: tokenOf(f, 1) }, "save"], env);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    const A = { slot: Number(auf?.body.slot), frame: join(FRAMES, "agy-argon") };
    // the watch asks which log the seat holds at its first look and then every 15 s, longer than this life: so the looks begin once the
    // stand-in holds its log (its pane's line has run by then), not a fixed time after the door answered
    const frist = Date.now() + 30_000;
    while (!(await lsofHalter(log)).length) {
      if (Date.now() > frist) throw new Error("the stand-in agy never opened its log");
      await Bun.sleep(200);
    }
    const regel = "─".repeat(52);
    const ruhe = `  Der Plan steht.\n\n${regel}\n>\n${regel}\n? for shortcuts         Gemini 4 Argon · low\n`;
    const kontingent = `  Der Plan steht.\n\n⚠ Individual quota reached. Please upgrade your\nsubscription to increase your limits. Resets in\n1h40m10s.\nError ID: 00000000-91\n\n${regel}\n>\n${regel}\n? for shortcuts         Gemini 4 Argon · low\n`;
    const r = await life(f, [
      zeige(A.frame, ruhe),
      { ausgabe: A.slot, vorMs: 120_000 },
      { warte: 0 }, get("/api/sessions"),                       // 2, 3: in auto since its start
      { datei: log, text: gefallen, ms: 0 },                    // 4: agy's reset, ten minutes back by its own log
      { warte: 1000 }, get("/api/sessions"),                    // 5, 6: seen at the first look, since the log's time
      { warte: 2000 },                                          // 7: told
      { ausgabe: A.slot, vorMs: 0 },                            // 8: the seat works
      { warte: 3000 }, get("/api/sessions"),                    // 9, 10: still out of auto, not told again
      // it runs into its quota: that stand takes the place of the mode's, and when it is over the same fall stands again, untold
      zeige(A.frame, kontingent),
      { ausgabe: A.slot, vorMs: 120_000 },
      { warte: -W }, get("/api/sessions"),                      // 13, 14
      zeige(A.frame, ruhe),
      { ausgabe: A.slot, vorMs: 120_000 },
      { warte: 6000 }, { warte: 7000 }, get("/api/sessions"),   // 17, 18, 19
      { datei: log, text: `${gefallen}${zeile(2000, "1", "accept-edits")}${zeile(1000, "1", "auto")}`, ms: 0 },
      { warte: 8000 }, get("/api/sessions"),                    // 21, 22: someone walked it back to auto
    ], env);
    expect([3, 6, 10, 14, 19, 22].map((i) => steht(r[i], A.slot))).toEqual([null, "modus", "modus", "anbieter", "modus", null]);
    expect([2, 5, 7, 9, 13, 17, 18, 21].map((i) => geschrieben(r[i]))).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    const seit = (r[6]?.body.slots as Row[] | undefined)?.find((x) => x.id === A.slot)?.steht?.seit ?? 0;
    expect(Math.abs(Date.now() - 600_000 - seit)).toBeLessThan(120_000);
    const m = hinweise(f);
    expect(m.map((x) => x.to)).toEqual([{ kind: "session", slot: 1, openedAt: expect.any(Number) }]);
    expect(m[0]!.payload.text).toContain(`Slot ${A.slot} (Argon) has been out of auto since`);
    expect(m[0]!.payload.text).toContain("press it until the footer reads auto");
  }, LIFE_DEADLINE_MS * 4);

  // other providers' models run only on the Workhorse: the Mac refuses pi-zai-unfenced at the door (harnessOffReason), so this runs on Linux
  test.skipIf(process.platform === "darwin")("a pi seat on its provider's limit: the pane is the sensor, the board names it with the reset, the opener's path tells", async () => {
    const f = fixture();
    const [piOpen] = await life(f, [post("/api/slots/12/open", { cwd: f.repo, label: "Pi-Sitz", harness: PI_ENTFALTET }), "save"],
      { FLEET_HARNESSES_ON: PI_ENTFALTET });
    expect(piOpen?.status).toBe(200);
    const P = { slot: 12, frame: join(FRAMES, "pi-12") }; // the slot the open above named in its URL
    const limit = `429 {"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset at 2026-09-22 18:19:39"}`;
    const regel = "─".repeat(40);
    const rahmen = `der Sitz arbeitete\n${limit}\n${regel}\n\n${regel}\n0.0%/1.0M (auto)  glm-5.3 • high\n`;
    const r = await life(f, [
      zeige(P.frame, rahmen),
      { ausgabe: P.slot, vorMs: 120_000 },
      { warte: -W }, get("/api/sessions"),                      // 2, 3
      { warte: 0 }, { warte: 1000 }, get("/api/sessions"),      // 4, 5, 6
      // pi goes on after a resume: newer content under the error, no stand, no second notice
      zeige(P.frame, `der Sitz arbeitete\n${limit}\nDie Antwort nach dem Resume steht.\n${regel}\n\n${regel}\n0.0%/1.0M (auto)  glm-5.3 • high\n`),
      { ausgabe: P.slot, vorMs: 120_000 },
      { warte: W + 5000 }, get("/api/sessions"),                // 8, 9, 10
    ], { FLEET_HARNESSES_ON: PI_ENTFALTET });
    expect(steht(r[3], P.slot)).toBe("anbieter");
    expect([geschrieben(r[2]), geschrieben(r[4]), geschrieben(r[5])]).toEqual([0, 1, 0]);
    expect(steht(r[6], P.slot)).toBe("anbieter");
    const m = hinweise(f);
    expect(m.map((x) => x.to)).toEqual([{ kind: "role", role: "orchestrator" }]); // opened by the owner's door, no opener: the role address
    expect(m[0]!.payload.text).toContain(`Slot ${P.slot} (Pi-Sitz) has been standing since `);
    expect(m[0]!.payload.text).toContain("Usage limit reached for 5 hour");
    expect(m[0]!.payload.text).toContain("the limit resets at");
    expect([geschrieben(r[9]), steht(r[10], P.slot)]).toEqual([0, null]);
  }, LIFE_DEADLINE_MS * 4);
});
