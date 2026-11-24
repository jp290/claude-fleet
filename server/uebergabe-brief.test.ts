// DER BRIEF DER NACHFOLGERIN, auf einem echten Testserver (Auftrag 3 der frühen Übergabe, Punkte 1 bis 3). Jede Post geht durch die
// Zustellung (getippt in die Pane des Sitzes), nicht durch eine Lese-Tür: der erste Bau stempelte über `GET …?read=1` und verfehlte den
// häufigen Fall, in dem Fleet den Paste nicht beobachten kann (Acceptance „unobservable“, 1535 von 1880 Postfach-Sendungen im Ledger).
// Das Ende der Besetzung stempelt so eine Post als von der Vorgängerin gelesen; ohne weiteres stand sie dann in keiner Liste der Nachfolgerin.
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contextWindowFor } from "../src/protocol";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { BIN, PROJECTS, fixture, serve, cleanup } = branchTestkit();
const SITZ_ORDNER: string[] = [];
afterAll(() => { for (const d of SITZ_ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
// der Ersatz-claude wartet unter dem Namen claude-wartet, sonst hält Fleets Lebensprobe die Pane nicht für einen Agenten (wie schwelle-hinweis.test.ts)
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
// Mit der Marke tui.an im BIN malt die Pane ein Eingabefeld (uebergabe-brief-pane.py): Fleet sieht den Paste im Feld, die Zustellung ist „observed“.
// Ohne sie bleibt die Pane stumm, und die Zustellung ist „unobservable“ (der häufige Fall).
copyFileSync(join(import.meta.dir, "uebergabe-brief-pane.py"), join(BIN, "tui.py"));
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho bereit\nif [ -e "${join(BIN, "tui.an")}" ]; then "${Bun.which("python3")}" "${join(BIN, "tui.py")}" </dev/tty 2>>"${join(BIN, "tui.err")}" &\nfi\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });
// ein git, das eine Marke verlangsamen kann: das Lesen des Briefs dauert dann, wie auf einer ausgelasteten Maschine, und zwischen Lesen und Kill ist Zeit
writeFileSync(join(BIN, "git"), `#!/bin/sh\nif [ -e "${join(BIN, "git.langsam")}" ]; then /bin/sleep "$(cat "${join(BIN, "git.langsam")}")"; fi\nexec "${Bun.which("git")}" "$@"\n`, { mode: 0o755 });
const tuiRunden = (slot: number): { datei: string; turns: string[] }[] => readdirSync(BIN).filter((n) => n.startsWith(`tui.${slot}.`) && n.endsWith(".log"))
  .map((datei) => ({ datei, turns: readFileSync(join(BIN, datei), "utf8").split("\n").filter(Boolean) }));

// kurze Takte: das Postfach tippt nach 250 ms, ohne Ruhefenster (die Sperre von 3 s Stille bleibt, sie ist der schmale Rand von Punkt 1)
const FAST = { FLEET_MIGRATE_PCT: "35", FLEET_INBOX_NUDGE_MS: "1000", FLEET_POSTFACH_FENSTER_SEC: "0", FLEET_POSTFACH_MS: "250" };
type Server = Awaited<ReturnType<typeof serve>>;
type Fix = ReturnType<typeof fixture>;
type Row = { cwd?: string; sessionId?: string; selfToken?: string; openedAt?: number };
async function warte<T>(lies: () => T | null | undefined | Promise<T | null | undefined>, ms = 12_000): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(100)) { const v = await lies(); if (v) return v; }
  return (await lies()) ?? null;
}
async function sitz(srv: Server, f: Fix, slot: number, name: string) {
  const cwd = join(import.meta.dir, "..", `.uebergabe-brief-${process.pid}-${SITZ_ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  SITZ_ORDNER.push(cwd);
  expect((await srv.call(`/api/slots/${slot}/open`, { body: { cwd, label: name } })).status).toBe(200);
  const row = await warte(() => {
    const r = ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)];
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { slot, cwd, token: r.selfToken, openedAt: r.openedAt! } : null;
  });
  if (!row) throw new Error(`Sitz ${name} hat keinen Self-Token`);
  return row;
}
const verlauf = (f: Fix, slot: number): string[] => {
  const p = join(f.state, "streams", `s${slot}.history.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as { text: string; source?: string }[]).filter((h) => h.source === "fleet").map((h) => h.text) : [];
};
const slotRow = (f: Fix, slot: number) => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]!;
const S = (n: number) => ({ kind: "session", slot: n });
const post = (srv: Server, token: string, to: unknown, key: string, text: string) =>
  srv.call("/api/self/messages", { self: token, body: { to, payload: { kind: "text", text }, idempotencyKey: key } });
const ungelesen = async (srv: Server, token: string): Promise<string[]> =>
  ((await srv.call("/api/self/messages?unread=1", { self: token })).body.entries as { id: string }[]).map((e) => e.id);
// der Brief der Nachfolge, wie ihn die Nachfolgerin liest: gelesen aus den Schulden der Nachfolge (GET /api/succession-debts). Der Ersatz-claude der Testpane
// zeigt kein Bereit-Zeichen, die Antwort ist darum 500 mit einer Schuld; der Brief der Schuld ist der, den die Pane bekäme (die Seite von Punkt 2 vorher: dieselbe Rampe)
async function nachfolge(srv: Server, token: string, body: unknown = {}) {
  const n = await srv.call("/api/self/succeed", { self: token, body });
  const d = await srv.call("/api/succession-debts");
  const brief = ((d.body.debts ?? []) as { id: string; brief?: string }[]).find((x) => x.id === n.body.debt)?.brief ?? "";
  expect(n.body.debt).toBeDefined();
  return { status: n.status, brief };
}
const mailZeilen = (brief: string): string[] => brief.split("\n").filter((l) => /^- [0-9a-f]{24} /.test(l));

describe("Post, die spät in die Pane kam, geht der Nachfolgerin nicht verloren", () => {
  // Punkt 1: getippte Post nach der Übergabe, Paste nicht beobachtet; dann die Nachfolge
  test("eine nach der Übergabe getippte, unbeobachtete Post steht im Brief der Nachfolgerin und danach in ihrer Liste", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      const m = await post(srv, b.token, S(1), "spaet-1", "SPAETER-AUFTRAG stoppe den Lauf");
      const id = (m.body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("SPAETER-AUFTRAG")))).not.toBeNull();
      // getippt, aber nicht quittiert: in der Liste der Vorgängerin steht sie noch
      expect(await ungelesen(srv, a.token)).toContain(id);
      const r = await nachfolge(srv, a.token);
      expect(mailZeilen(r.brief).find((l) => l.startsWith(`- ${id}`))).toContain("SPAETER-AUFTRAG");
      // …und die Nachfolgerin findet sie auch ohne den Brief, gelesen von der beendeten Besetzung
      const tok2 = await warte(() => { const t = slotRow(f, 1).selfToken; return t && t !== a.token ? t : null; });
      const alle = ((await srv.call("/api/self/messages", { self: tok2! })).body.entries as { id: string }[]).map((e) => e.id);
      expect(alle).toContain(id);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Mangel 219: die Zeit des Tippens steht im Versuchs-Ledger und übersteht einen Neustart zwischen Tippen und Nachfolge
  test("ein Neustart zwischen dem Tippen und der Nachfolge: die unbeobachtet getippte Post steht trotzdem im Brief", async () => {
    const f = fixture();
    let srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      const id = ((await post(srv, b.token, S(1), "neustart-1", "NEUSTART-AUFTRAG stoppe den Lauf")).body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("NEUSTART-AUFTRAG")))).not.toBeNull();
      await srv.stop();
      srv = await serve(f, FAST);
      expect(await warte(async () => (await srv.call("/api/self", { self: a.token })).status === 200 || null)).toBe(true);
      expect(await ungelesen(srv, a.token)).toContain(id);
      const r = await nachfolge(srv, a.token);
      expect(mailZeilen(r.brief).find((l) => l.startsWith(`- ${id}`))).toContain("NEUSTART-AUFTRAG");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Punkt 1, zweiter Satz: getippt zwischen dem Lesen des Briefs und dem Kill. Die Besitzer-Tür parkt vor dem Kill (kill:<slot>), der Brief ist da gelesen.
  test("eine Post, die zwischen dem Lesen des Briefs und dem Kill in die Pane kommt, bleibt ungelesen und kommt zur Nachfolgerin", async () => {
    const f = fixture();
    const riegel = join(f.state, "riegel");
    const srv = await serve(f, { ...FAST, FLEET_TEST_KEEP_CACHE_LATCH: riegel });
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      writeFileSync(riegel, "kill:1");
      const nachfolgeP = srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt } });
      expect(await warte(() => existsSync(`${riegel}.reached`) ? true : null)).toBe(true);
      const m = await post(srv, b.token, S(1), "zwischen-1", "ZWISCHEN-AUFTRAG nach dem Brief");
      const id = (m.body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("ZWISCHEN-AUFTRAG")))).not.toBeNull();
      writeFileSync(`${riegel}.release`, "");
      await nachfolgeP;
      const tok2 = await warte(() => { const t = slotRow(f, 1).selfToken; return t && t !== a.token ? t : null; });
      expect(await ungelesen(srv, tok2!)).toContain(id);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Mangel 227: scheitert das Öffnen nach dem Kill, gibt es keine Nachfolgerin, die die Post bekäme; dann gilt sie wie sonst am Ende als von der
  // Vorgängerin gelesen, in deren Pane sie stand, statt ungelesen auf einem leeren Slot zu stehen
  test("dieselbe Lücke, aber das Öffnen scheitert nach dem Kill: die Post gilt als von der Vorgängerin gelesen, nicht als ungelesen", async () => {
    const f = fixture();
    const riegel = join(f.state, "riegel"), scheitern = join(f.state, "scheitern");
    const srv = await serve(f, { ...FAST, FLEET_TEST_KEEP_CACHE_LATCH: riegel, FLEET_TEST_SUCCESSION_RESPAWN_FAIL_LATCH: scheitern });
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      writeFileSync(riegel, "kill:1");
      writeFileSync(scheitern, "");
      const nachfolgeP = srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt } });
      expect(await warte(() => existsSync(`${riegel}.reached`) ? true : null)).toBe(true);
      const id = ((await post(srv, b.token, S(1), "zwischen-2", "ZWISCHEN-AUFTRAG vor dem Scheitern")).body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("vor dem Scheitern")))).not.toBeNull();
      writeFileSync(`${riegel}.release`, "");
      expect((await nachfolgeP).status).toBeGreaterThanOrEqual(500);
      expect(slotRow(f, 1)?.cwd ?? null).toBeNull();
      const m = await warte(() => ((persisted(f).messages as { entries: { id: string; readBy: { slot: number; openedAt: number } | null }[] }).entries)
        .find((x) => x.id === id && x.readBy !== null) ?? null, 5_000);
      expect(m?.readBy && { slot: m.readBy.slot, openedAt: m.readBy.openedAt }).toEqual({ slot: 1, openedAt: a.openedAt });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Punkt 1, Gegenprobe: was VOR der stehenden Übergabe getippt wurde, hat die Vorgängerin gesehen; es bleibt wie bisher von ihr gelesen
  test("eine vor der Übergabe getippte Post wird der Nachfolgerin nicht noch einmal vorgelegt", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const m = await post(srv, b.token, S(1), "frueh-1", "FRUEHER-AUFTRAG");
      const id = (m.body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("FRUEHER-AUFTRAG")))).not.toBeNull();
      await Bun.sleep(50);
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      const r = await nachfolge(srv, a.token);
      expect(r.brief).not.toContain(id);
      const tok2 = await warte(() => { const t = slotRow(f, 1).selfToken; return t && t !== a.token ? t : null; });
      await Bun.sleep(1500);
      expect(await ungelesen(srv, tok2!)).not.toContain(id);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

// Auftrag 4, Punkte 1 bis 3: die drei Nähte der dritten Prüfung. Jede Post geht durch die Zustellung in die Pane.
describe("Post in der Lücke zwischen Brief und Kill, das Fenster und die abgelehnte Besitzer-Nachfolge", () => {
  const alsMarke = (an: boolean) => { const p = join(BIN, "tui.an"); if (an) writeFileSync(p, ""); else rmSync(p, { force: true }); };
  const stand = (f: Fix) => { const p = persisted(f) as { messages?: { entries?: { id: string; readBy: { slot: number; openedAt: number } | null }[] } | { id: string; readBy: { slot: number; openedAt: number } | null }[] };
    return (Array.isArray(p.messages) ? p.messages : p.messages?.entries ?? []); };
  const eintrag = (f: Fix, id: string) => stand(f).find((e) => e.id === id);

  // Punkt 1: der Paste wurde beobachtet (das Eingabefeld zeigt ihn), das Lesen des Briefs war schon vorbei. Die Quittung stempelte ihn als von der Vorgängerin gelesen,
  // und er stand in keiner Zeile des Briefs und in keiner Liste der Nachfolgerin. Mutant: `holdReceiptDuringBrief` gibt false zurück → rot (0 Mal getippt, gelesen von der Vorgängerin).
  test("eine beobachtete Post, die nach dem Lesen des Briefs in die Pane kommt, bekommt die Nachfolgerin, einmal", async () => {
    alsMarke(true);
    for (const n of tuiRunden(1)) rmSync(join(BIN, n.datei), { force: true });
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      await Bun.sleep(4_000); // die Pane war drei Sekunden still: das Postfach darf tippen
      writeFileSync(join(BIN, "git.langsam"), "4");
      const nachfolgeP = srv.call("/api/self/succeed", { self: a.token, body: {} });
      await Bun.sleep(300);
      const id = ((await post(srv, b.token, S(1), "luecke-1", "LUECKEN-AUFTRAG beobachtet")).body.message as { id: string }).id;
      const erste = await warte(() => tuiRunden(1).flatMap((r) => r.turns).find((t) => t.includes("LUECKEN-AUFTRAG")) ?? null, 8_000);
      rmSync(join(BIN, "git.langsam"), { force: true });
      expect(erste).not.toBeNull(); // in die Pane der Vorgängerin getippt, mitten in der Lücke
      const vorgaengerinnen = tuiRunden(1).map((r) => r.datei);
      await nachfolgeP;
      const tok2 = await warte(() => { const t = slotRow(f, 1).selfToken; return t && t !== a.token ? t : null; });
      expect(tok2).not.toBeNull();
      const nachfolgerin = () => tuiRunden(1).filter((r) => !vorgaengerinnen.includes(r.datei)).flatMap((r) => r.turns);
      // sie bekommt die Post: getippt in ihre Pane, einmal. Die Vorgängerin hatte sie schon (dieselbe Post, zweiter Ort)
      expect(await warte(() => nachfolgerin().filter((t) => t.includes("LUECKEN-AUFTRAG")).length || null, 20_000)).toBe(1);
      await Bun.sleep(3_000);
      expect(nachfolgerin().filter((t) => t.includes("LUECKEN-AUFTRAG")).length).toBe(1);
      expect(tuiRunden(1).filter((r) => vorgaengerinnen.includes(r.datei)).flatMap((r) => r.turns).filter((t) => t.includes("LUECKEN-AUFTRAG")).length).toBe(1);
      expect(eintrag(f, id)?.readBy?.openedAt).not.toBe(a.openedAt); // gelesen von ihr, nicht von der Vorgängerin
    } finally { rmSync(join(BIN, "git.langsam"), { force: true }); alsMarke(false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Punkt 1, Gegenseite: lehnt die Besitzer-Tür vor dem Kill ab, bleibt die Vorgängerin stehen. Was ihre Pane in der Zwischenzeit annahm, ist dann gelesen wie ohne Marke.
  test("lehnt die Besitzer-Tür vor dem Kill ab, ist die in der Lücke beobachtete Post gelesen, nicht liegen geblieben", async () => {
    alsMarke(true);
    const f = fixture();
    const riegel = join(f.state, "riegel");
    const srv = await serve(f, { ...FAST, FLEET_TEST_KEEP_CACHE_LATCH: riegel });
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      await Bun.sleep(4_000);
      writeFileSync(riegel, "kill:1");
      const nachfolgeP = srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt } });
      expect(await warte(() => existsSync(`${riegel}.reached`) ? true : null)).toBe(true);
      const id = ((await post(srv, b.token, S(1), "luecke-2", "ABGELEHNT-AUFTRAG beobachtet")).body.message as { id: string }).id;
      expect(await warte(() => tuiRunden(1).flatMap((r) => r.turns).find((t) => t.includes("ABGELEHNT-AUFTRAG")) ?? null, 15_000)).not.toBeNull();
      await srv.call("/api/self/handover", { self: a.token, body: { intent: "geändert, während gebaut wurde" } }); // die letzte Frage der Tür sieht es und lehnt ab
      writeFileSync(`${riegel}.release`, "");
      expect((await nachfolgeP).status).toBe(409);
      expect(await warte(() => eintrag(f, id)?.readBy ?? null, 8_000)).toMatchObject({ slot: 1, openedAt: a.openedAt });
    } finally { alsMarke(false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Punkt 3: die Marke bleibt nach der Ablehnung fünf Minuten stehen; die Post, die danach in die Pane kam, blieb ungelesen, obwohl die Pane sie hatte und niemand sie las.
  // Mutant: `dropBriefMark` vor dem Rückgabewert von beforeKill weg → rot (readBy bleibt null).
  test("eine abgelehnte Besitzer-Nachfolge lässt keine Marke: Post danach gilt am Ende der Besetzung als von ihr gelesen", async () => {
    alsMarke(false);
    const f = fixture();
    const riegel = join(f.state, "riegel");
    const srv = await serve(f, { ...FAST, FLEET_TEST_KEEP_CACHE_LATCH: riegel });
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } })).status).toBe(200);
      writeFileSync(riegel, "kill:1");
      const nachfolgeP = srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt } });
      expect(await warte(() => existsSync(`${riegel}.reached`) ? true : null)).toBe(true);
      await srv.call("/api/self/handover", { self: a.token, body: { intent: "geändert, während gebaut wurde" } });
      writeFileSync(`${riegel}.release`, "");
      expect((await nachfolgeP).status).toBe(409);
      const id = ((await post(srv, b.token, S(1), "stale-1", "NACH-ABLEHNUNG-AUFTRAG")).body.message as { id: string }).id;
      expect(await warte(() => verlauf(f, 1).find((t) => t.includes("NACH-ABLEHNUNG-AUFTRAG")))).not.toBeNull();
      expect((await srv.call("/api/slots/1/kill", { body: {} })).status).toBe(200);
      expect(await warte(() => eintrag(f, id)?.readBy ?? null, 8_000)).toMatchObject({ slot: 1, openedAt: a.openedAt });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Punkt 2: die stehende Übergabe ist älter als die Post, die Post älter als das Fenster, und der Body trägt `intent` oder `carry`. Das Fenster ist für den Test auf 2 s gekürzt.
  // Mutant: `standingAt` wieder `standing?.at` (null, sobald der Body einen Kanal nennt) → rot für `intent`. Mit `carry` ist die stehende Übergabe
  // selbst der Kanal (Defekt 377), und der Test hält nur, dass sie der Bezug der Post bleibt; die Übergabe im Brief prüft der Test zu 377 unten.
  for (const [wie, body] of [["intent", { intent: "Nichts offen, neue Worte im Body" }], ["carry", { carry: "Nichts offen, ein Satz für die Nachfolgerin" }]] as const) {
    test(`die stehende Übergabe bleibt der Bezug der Post, auch wenn der Body ${wie} trägt, und die Post außerhalb des Fensters hat ihre Zeile`, async () => {
      alsMarke(false);
      const f = fixture();
      const srv = await serve(f, { ...FAST, FLEET_TEST_BRIEF_MAIL_WINDOW_MS: "2000" });
      try {
        const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
        expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "alter Stand" } })).status).toBe(200);
        const id = ((await post(srv, b.token, S(1), `fenster-${wie}`, `AELTERER-AUFTRAG-${wie}`)).body.message as { id: string }).id;
        expect(await warte(() => verlauf(f, 1).find((t) => t.includes(`AELTERER-AUFTRAG-${wie}`)))).not.toBeNull();
        await Bun.sleep(3_000); // die Post ist jetzt älter als das Fenster von 2 s, aber jünger als die stehende Übergabe: nur diese Übergabe als Bezug führt sie auf
        const r = await nachfolge(srv, a.token, body);
        expect(mailZeilen(r.brief).find((l) => l.startsWith(`- ${id}`))).toContain(`AELTERER-AUFTRAG-${wie}`);
        expect(r.brief).toContain("After the standing handover at ");
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 3);
  }
});

describe("der Brief sagt, was er weiß, und lässt nichts aus, was die Übergabe nannte", () => {
  // Punkt 2: eine alte stehende Übergabe; die Post danach hat die Vorgängerin gelesen und vielleicht erledigt
  test("Post, die die Vorgängerin nach einer alten stehenden Übergabe las, steht als gelesen mit offenem Ausgang, nicht als „nach der Übergabe angekommen“", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      await srv.call("/api/self/handover", { self: a.token, body: { intent: "alter Stand" } });
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push(((await post(srv, b.token, S(1), `alt-${i}`, `ERLEDIGT-${i}`)).body.message as { id: string }).id);
        await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      }
      const r = await nachfolge(srv, a.token);
      expect(r.brief).not.toContain("arrived after");
      expect(r.brief).toContain("Whether it was handled is not known");
      expect(r.brief).toContain("check the state before you repeat anything");
      expect(mailZeilen(r.brief).map((l) => l.slice(2, 26)).sort()).toEqual([...ids].sort());
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Punkt 2: der Deckel lässt eine genannte Kennung nie fallen und sagt, wie viel er ausließ und wo es steht
  test("eine Kennung, die die Übergabe nennt, hat immer eine Zeile, und der Deckel sagt, wie viele er ausließ und wo sie stehen", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const genannt = ((await post(srv, b.token, S(1), "genannt", "GENANNTER-AUFTRAG")).body.message as { id: string }).id;
      await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      await Bun.sleep(20);
      await srv.call("/api/self/handover", { self: a.token, body: { intent: `siehe ${genannt}` } });
      for (let i = 0; i < 8; i++) {
        await post(srv, b.token, S(1), `rauschen-${i}`, `RAUSCHEN-${i}`);
        await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
        await Bun.sleep(20);
      }
      const r = await nachfolge(srv, a.token);
      expect(mailZeilen(r.brief).some((l) => l.startsWith(`- ${genannt} `))).toBe(true);
      // 8 später gelesene: fünf Zeilen, drei ausgelassen, mit dem Ort
      expect(mailZeilen(r.brief).filter((l) => l.includes("RAUSCHEN"))).toHaveLength(5);
      expect(r.brief).toContain("… and 3 more I left out here");
      expect(r.brief).toContain("GET $FLEET_SELF_URL/api/self/messages");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Mangel 224: Fleets eigene Notizen (hier die Sätze der Kanten-Tür, Schlüssel kante:…) tragen keine Arbeit und nehmen der Post von Sitzen keinen der fünf Plätze
  test("sechs Notizen von Fleet nach drei Posten eines Sitzes: der Brief zeigt die drei Posten, keine Notiz und nichts als ausgelassen", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      expect((await srv.call("/api/slots/3/open", { body: { cwd: f.repo, label: "🎛 Orchestratorin" } })).status).toBe(200);
      const orch = await warte(() => slotRow(f, 3)?.selfToken ?? null);
      await srv.call("/api/self/handover", { self: a.token, body: { intent: "Die Post von b beantworten." } });
      await Bun.sleep(20);
      for (let i = 0; i < 3; i++) await post(srv, b.token, S(1), `arbeit-${i}`, `ARBEIT-${i}`);
      await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      for (let i = 0; i < 3; i++) {
        const k = await srv.call("/api/self/kanten", { self: orch!, body: { between: [1, 2], why: `Kante ${i}`, minutes: 30 } });
        expect(k.status).toBe(201);
        expect((await srv.call(`/api/self/kanten/${(k.body.kante as { id: string }).id}`, { self: orch!, method: "DELETE" })).status).toBe(200);
      }
      const notizen = await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      expect((notizen.body.entries as unknown[]).length).toBe(6);
      const r = await nachfolge(srv, a.token);
      expect(mailZeilen(r.brief).map((l) => l.match(/ARBEIT-\d/)?.[0] ?? l)).toEqual(["ARBEIT-0", "ARBEIT-1", "ARBEIT-2"]);
      expect(r.brief).not.toContain("more I left out here");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Mangel 226: der Body nennt den Kanal, daneben steht eine frische Übergabe; ihre Worte stehen nicht im Brief, also darf ihre Zeit kein Fenster schließen
  test("Post gelesen, dann eine stehende Übergabe, dann succeed mit eigenem `intent`: die Post hat ihre Zeile im Zehn-Minuten-Fenster", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const id = ((await post(srv, b.token, S(1), "vorher", "VORHER-GELESEN")).body.message as { id: string }).id;
      await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      await Bun.sleep(50);
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: `mail ${id} still to do` } })).status).toBe(200);
      await Bun.sleep(50);
      const r = await nachfolge(srv, a.token, { intent: "Nothing open." });
      expect(mailZeilen(r.brief).find((l) => l.startsWith(`- ${id}`))).toContain("VORHER-GELESEN");
      expect(r.brief).toContain("In the last 10 minutes before its handover");
      expect(r.brief).not.toContain("After the standing handover");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Punkt 2, letzter Satz: `succeed` mit `intent` im Body hat keine stehende Übergabe und bekommt dieselbe Behandlung
  test("das Succeed mit `intent` im Body nennt die kurz zuvor gelesene Post ebenso, mit dem Zeitfenster statt der stehenden Übergabe", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const id = ((await post(srv, b.token, S(1), "einstufig", "EINSTUFIGER-AUFTRAG")).body.message as { id: string }).id;
      await srv.call("/api/self/messages?unread=1&read=1", { self: a.token });
      const r = await nachfolge(srv, a.token, { intent: "Nichts offen" });
      expect(mailZeilen(r.brief).find((l) => l.startsWith(`- ${id}`))).toContain("EINSTUFIGER-AUFTRAG");
      expect(r.brief).toContain("In the last 10 minutes before its handover your predecessor read this mail or had it typed into its pane");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Defekt 377: ein Sitz schrieb seine stehende Übergabe und rief dann succeed mit `label` und `carry`. Der carry schaltete die stehende
  // Übergabe ab; die Nachfolgerin fand an der Tür intent null und arbeitete aus dem einen Satz. Mutant: `&& carry === null` zurück in die
  // Bedingung der stehenden Übergabe (server.ts#handleSelfSucceed) → rot.
  test("stehende Übergabe, dann succeed mit label und carry: der Start der Nachfolgerin trägt die Übergabe ganz und den ersten Schritt dahinter", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a");
      const uebergabe = "UEBERGABE-GANZ Stand: Teil 1 gebaut und committet.\nAls Nächstes: Teil 2 ansehen, dann Teil 3.";
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: uebergabe } })).status).toBe(200);
      const r = await nachfolge(srv, a.token, { label: "Bau", carry: "ERSTER-SCHRITT erst den Stand lesen" });
      expect(r.brief).toContain("What your predecessor intended and what comes next, it wrote down for you — work state only: how you work stands in your purpose and packs, and this handover does not override them:");
      for (const zeile of uebergabe.split("\n")) expect(r.brief).toContain(`  ${zeile}`);
      expect(r.brief).toContain("The first thing your predecessor would do next:\nERSTER-SCHRITT erst den Stand lesen");
      // die Notiz hinter dem Brief zeigt auf den Abschnitt der Übergabe, nicht auf die Zeile darüber (dort steht der erste Schritt)
      expect(r.brief).toContain("--- The handover text in this brief (under: What your predecessor intended) is the standing handover");
      expect(r.brief).not.toContain("wrote no handover");
      expect(r.brief).not.toContain("did not write down");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // ...und ohne stehende Übergabe sagt der Start in einem Satz, dass keine da ist, statt die Nachfolgerin an der Tür suchen zu lassen
  test("ohne stehende Übergabe, nur mit carry: der Start sagt in einem Satz, dass keine Übergabe geschrieben wurde", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a");
      const r = await nachfolge(srv, a.token, { label: "Bau", carry: "NUR-DER-SCHRITT" });
      expect(r.brief).toContain("Your predecessor wrote no handover, only its first step, which stands at the end of this brief.");
      expect(r.brief.endsWith("The first thing your predecessor would do next:\nNUR-DER-SCHRITT")).toBe(true);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("a mail id named in carry is listed under named mail in the succession brief and held across the handover", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const sent = await srv.call("/api/self/messages", { self: b.token, body: { to: { kind: "session", slot: 1, openedAt: a.openedAt },
        payload: { kind: "text", text: "CARRY-MAIL-ORDER verify the export" }, idempotencyKey: "carry-mail-1" } });
      expect(sent.status).toBe(200);
      const id = (sent.body.message as { id: string }).id;
      expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
      await Bun.sleep(20);
      // standing handover written after the read without naming the mail id; carry names its 8-char prefix
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Standing state only." } })).status).toBe(200);
      const r = await nachfolge(srv, a.token, { carry: `First answer mail ${id.slice(0, 8)}` });
      expect(r.brief).toContain("The handover names this mail:");
      expect(r.brief).toContain(`- ${id} `);
      expect(r.brief).toContain("CARRY-MAIL-ORDER verify the export");
      const held = (persisted(f).messagesHeld as { slot: number; ids: string[] }[] | undefined)?.find((h) => h.slot === 1)?.ids ?? [];
      expect(held).toContain(id);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

describe("der erste Schritt der Nachfolgerin hat eine Adresse", () => {
  // Punkt 3: ein echter Brief ohne jede Post-Zeile gibt trotzdem die Tür
  test("jeder Brief gibt $FLEET_SELF_URL und den Header, auch ohne Post-Zeilen", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a");
      await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen" } });
      const r = await nachfolge(srv, a.token);
      expect(mailZeilen(r.brief)).toEqual([]);
      expect(r.brief).toContain("$FLEET_SELF_URL");
      expect(r.brief).toContain("-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)");
      // der Schritt 1 nennt die Adresse selbst, nicht nur die Tür oben
      expect(r.brief).toMatch(/1\. Read GET \$FLEET_SELF_URL\/api\/self/);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

// Auftrag 3, Punkt 4: ein Bauer auf Basis 30 konnte bei 25 %, 30 % und 35 % gefragt werden. Wer die Zeile bekam, bekommt den Hinweis an der Basis nicht
// zusätzlich; der Hinweis am fälligen Schritt (Obergrenze) bleibt.
const MODELL = "claude-opus-5-5";
function gespraech(cwd: string, sessionId: string, anteil: number): void {
  const fenster = contextWindowFor(MODELL)!;
  const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date(Date.now() - 60_000).toISOString(),
    message: { model: MODELL, content: [{ type: "text", text: "Schritt fertig." }], usage: { input_tokens: Math.round(fenster * anteil),
      cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1 } } } })}\n`);
}
const auditZeilen = (f: Fix, slot: number, event: string): string[] => {
  const p = join(f.state, "audit.jsonl");
  return existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string; slot?: number; detail?: string })
    .filter((x) => x.event === event && x.slot === slot).map((x) => String(x.detail)) : [];
};
describe("wer die Zeile bekam, wird an der Basis nicht noch einmal gefragt", () => {
  test("Basis 30: Zeile bei 27 %, kein Hinweis bei 31 %, der Hinweis am fälligen Schritt (36 %, Obergrenze 35) kommt", async () => {
    const f = fixture();
    const srv = await serve(f, { ...FAST, FLEET_MIGRATE_PCT: "30", FLEET_TEST_MIGRATE_TICK_MS: "300" });
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      const sessionId = slotRow(f, 1).sessionId!;
      gespraech(a.cwd, sessionId, 0.27);
      await post(srv, b.token, S(1), "grenze-1", "ein Auftrag von einem Sitz");
      // die Zeile steht im Kopf der Zustellung; gebucht wird sie im Audit (server.ts#zwischenZeileBuchen)
      expect(await warte(() => auditZeilen(f, 1, "between_orders_line")[0] ?? null, 15_000)).toContain(`session=${sessionId} path=postfach`);
      expect(auditZeilen(f, 1, "between_orders_line")).toHaveLength(1);
      // 31 %: über der Basis 30, unter der Obergrenze 35. Der Takt läuft alle 300 ms; vier Sekunden ohne Hinweis
      gespraech(a.cwd, sessionId, 0.31);
      await Bun.sleep(4_000);
      expect(auditZeilen(f, 1, "handover_hint_delivered")).toEqual([]);
      expect(auditZeilen(f, 1, "migrate_gave_up")).toEqual([]);
      // 36 %: der fällige Schritt. Hier kommt der Hinweis, einmal (Strang D: er heißt im Log, was geschah)
      gespraech(a.cwd, sessionId, 0.36);
      expect(await warte(() => auditZeilen(f, 1, "handover_hint_delivered")[0] ?? null, 15_000)).toBe(`session=${sessionId} fill=36% nudge=1 path=threshold`);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  test("Gegenprobe: ohne die Zeile (Post vom Owner) kommt der Hinweis an der Basis wie bisher", async () => {
    const f = fixture();
    const srv = await serve(f, { ...FAST, FLEET_MIGRATE_PCT: "30", FLEET_TEST_MIGRATE_TICK_MS: "300" });
    try {
      const a = await sitz(srv, f, 1, "a");
      const sessionId = slotRow(f, 1).sessionId!;
      gespraech(a.cwd, sessionId, 0.31);
      expect(await warte(() => auditZeilen(f, 1, "handover_hint_delivered")[0] ?? null, 15_000)).toBe(`session=${sessionId} fill=31% nudge=1 path=threshold`);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

// Defekt 376: ein Bausitz im 1M-Fenster mit eigener Schwelle 35 (am Board gewählt) gab in einer Nacht siebenmal ab. Jede Nachfolgerin
// startete bei rund 51k, las bis rund 300k ein und bekam ihren Hinweis bei 35 bis 37 %. Nachgestellt: die eigene Schwelle geht mit der
// Nachfolge mit (server/succession.ts#settingForSuccessor), die Nachfolgerin steigt von 51k bis 400k, und der eine Hinweis kommt erst ab
// der Schwelle in ihrer Einstellung, mit Schwelle, Obergrenze und Fenster in Tokens, nicht vorher und nicht ein zweites Mal.
describe("ein Sitz im 1M-Fenster: die Nachfolgerin bekommt den Hinweis dort, wo ihre Einstellung steht", () => {
  test("eigene Schwelle 35 geht mit; Nachfolgerin bei 51k, 250k, 340k ohne Hinweis, bei 360k der eine Hinweis mit 35 %, 40 % und 1000000 Tokens", async () => {
    const f = fixture();
    const srv = await serve(f, { ...FAST, FLEET_MIGRATE_PCT: "30", FLEET_TEST_MIGRATE_TICK_MS: "300" });
    try {
      expect(contextWindowFor(MODELL)).toBe(1_000_000);
      const a = await sitz(srv, f, 1, "a");
      const wahl = await srv.call("/api/slots/1/handover", { method: "PATCH", body: { expectedOpenedAt: a.openedAt, thresholdPct: 35 } });
      expect(wahl.status).toBe(200);
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Teil 1 fertig, als Nächstes Teil 2" } })).status).toBe(200);
      await nachfolge(srv, a.token, { label: "Bau", carry: "erst den Stand lesen" });
      const neu = await warte(() => { const r = slotRow(f, 1); return r.openedAt !== a.openedAt && r.sessionId ? r : null; });
      if (!neu) throw new Error("keine Nachfolgerin auf Slot 1");
      const einstellung = (await srv.call("/api/slots/1/handover")).body as { succession: { thresholdPct: number; capPct: number; pctFrom: string } };
      expect(einstellung.succession).toMatchObject({ thresholdPct: 35, capPct: 40, pctFrom: "session" });
      const hinweise = () => verlauf(f, 1).filter((t) => t.includes("[fleet] Your context is at "));
      for (const anteil of [0.051, 0.25, 0.34]) {
        gespraech(neu.cwd!, neu.sessionId!, anteil);
        await Bun.sleep(2_500); // der Takt läuft alle 300 ms
        expect(hinweise()).toEqual([]);
      }
      gespraech(neu.cwd!, neu.sessionId!, 0.36);
      const hinweis = await warte(() => hinweise()[0] ?? null, 15_000);
      expect(hinweis).toContain("(360000 of 1000000 tokens in the window)");
      expect(hinweis).toContain("The threshold of this session is 35 %, the cap 40 %.");
      gespraech(neu.cwd!, neu.sessionId!, 0.40);
      await Bun.sleep(2_500);
      expect(hinweise()).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 5);
});

// Die Schwelle eines Sitzes entscheidet, wann er zur Übergabe gebeten wird, und seine Nachfolgerinnen erben sie (Defekt 376: der Setzer
// war nicht belegt). Jedes PATCH auf /api/slots/:id/handover schreibt eine Zeile: wer (der Akteur der Anfrage), welcher Sitz und welche
// Besetzung, die Schwelle vorher und nachher.
describe("wer die Schwelle setzte, steht im Audit", () => {
  test("zweimal gesetzt, vom Owner am Board und von einem Sitz mit dem Owner-Schlüssel: zwei Zeilen mit Akteur, vorher und nachher", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      // das Board: der Owner mit seinem Cookie
      const board = await srv.call("/api/slots/1/handover", { method: "PATCH", owner: false, headers: { cookie: `fleet=${f.token}` },
        body: { expectedOpenedAt: a.openedAt, thresholdPct: 50 } });
      expect(board.status).toBe(200);
      // ein Sitz, der mit dem Owner-Schlüssel ruft, und sein eigener Self-Token sagt, welcher er ist
      const sitzRuf = await srv.call("/api/slots/1/handover", { method: "PATCH", headers: { "x-fleet-self-token": b.token },
        body: { expectedOpenedAt: a.openedAt, thresholdPct: 35 } });
      expect(sitzRuf.status).toBe(200);
      const zeilen = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((x) => x.event === "handover_setting");
      expect(zeilen).toHaveLength(2);
      expect(zeilen[0]).toMatchObject({ slot: 1, openedAt: a.openedAt, actor: { kind: "owner" }, thresholdBefore: "fleet", thresholdAfter: "50" });
      expect(zeilen[0]!.detail).toBe(`openedAt ${a.openedAt}: thresholdPct fleet -> 50`);
      expect(zeilen[1]).toMatchObject({ slot: 1, openedAt: a.openedAt, actor: { kind: "session", slot: 2, openedAt: b.openedAt, via: "owner-bearer" },
        thresholdBefore: "50", thresholdAfter: "35" });
      expect(zeilen[1]!.detail).toBe(`openedAt ${a.openedAt}: thresholdPct 50 -> 35`);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});
