// DAS ANGEBOT AN DER PAUSE (Richtung „Harden the foundation“, Schritt 2): „a seat above the mark that has just answered the person gets the offer
// once, and the person's next word still comes first.“ Bisher kam an einen ruhenden Sitz unter seiner Basis erst kurz vor dem Kaltwerden des
// Caches eine Zeile (server/succession.ts#restingHandoverLine, rund 50 Minuten später), an einen Sitz im eigenen Setup nie eine, und eine
// Orchestratorin über ihrer Basis bekam den Hinweis mitten in der Arbeit wie in der Pause. Auf einem echten Testserver mit Ersatz-Panes; das
// Gespräch steht, wie Claude Code es schreibt, im Projektordner des Kits.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { contextWindowFor } from "../src/protocol";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { PROJECTS, BIN, fixture, serve, cleanup } = branchTestkit();
const SITZ_ORDNER: string[] = [];
afterAll(() => { for (const d of SITZ_ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
// wie server/schwelle-hinweis.test.ts: der Ersatz-claude wartet unter einem Namen, den Fleets Lebensprobe für einen Agenten hält; ein Ordner
// „…-belegt“ zeichnet ein Feld, in dem der nächste Auftrag der Person steht
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
symlinkSync("/bin/sh", join(BIN, "claude-tui"));
writeFileSync(join(BIN, "belegt.sh"), [
  "R='────────────────────'",
  "printf 'bereit\\n%s\\n❯ Noch eine Frage der Person\\n%s\\n' \"$R\" \"$R\"",
  `while :; do "${join(BIN, "claude-wartet")}" 1; done`, ""].join("\n"));
writeFileSync(join(BIN, "bereit.sh"), [
  "R='────────────────────'",
  "printf '✻ Crunched for 12s · done 6:00 PM\\n%s\\n❯ \\n%s\\n' \"$R\" \"$R\"",
  `while :; do "${join(BIN, "claude-wartet")}" 1; done`, ""].join("\n"));
writeFileSync(join(BIN, "unterbrochen.sh"), [
  "R='────────────────────'",
  "printf '  ⎿  Interrupted · What should Claude do instead?\\n%s\\n❯ \\n%s\\n' \"$R\" \"$R\"",
  `while :; do "${join(BIN, "claude-wartet")}" 1; done`, ""].join("\n"));
// „…-rahmen“: das Feld folgt einer Datei `.entwurf` im Ordner des Sitzes (da: ein Entwurf der Person, fort: leer); gezeichnet wird nur beim Wechsel,
// damit die Pane sonst still ruht, und ohne Echo, damit Getipptes das Feld nicht füllt
writeFileSync(join(BIN, "rahmen.sh"), [
  "stty -echo 2>/dev/null",
  "R='────────────────────'; zuletzt=x",
  "while :; do",
  "  if [ -f .entwurf ]; then jetzt=belegt; else jetzt=leer; fi",
  "  if [ \"$jetzt\" != \"$zuletzt\" ]; then printf '\\033[H\\033[2J'; zuletzt=$jetzt",
  "    if [ $jetzt = belegt ]; then printf 'bereit\\n%s\\n❯ Noch eine Frage der Person\\n%s\\n' \"$R\" \"$R\"",
  "    else printf '✻ Crunched for 12s · done 6:00 PM\\n%s\\n❯ \\n%s\\n' \"$R\" \"$R\"; fi; fi",
  `  "${join(BIN, "claude-wartet")}" 1`, "done", ""].join("\n"));
writeFileSync(join(BIN, "claude"), `#!/bin/sh\ncase "$PWD" in\n`
  + `  *-belegt) exec "${join(BIN, "claude-tui")}" "${join(BIN, "belegt.sh")}" ;;\n`
  + `  *-rahmen) exec "${join(BIN, "claude-tui")}" "${join(BIN, "rahmen.sh")}" ;;\n`
  + `  *-bereit) exec "${join(BIN, "claude-tui")}" "${join(BIN, "bereit.sh")}" ;;\n`
  + `  *-unterbrochen) exec "${join(BIN, "claude-tui")}" "${join(BIN, "unterbrochen.sh")}" ;;\n`
  + `esac\necho bereit\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });

const MODEL = "claude-opus-5-5";
const TAKT = { FLEET_MIGRATE_PCT: "35", FLEET_TEST_MIGRATE_TICK_MS: "300" };
type Server = Awaited<ReturnType<typeof serve>>;
type Fix = ReturnType<typeof fixture>;
type Row = { cwd?: string; sessionId?: string; selfToken?: string; openedAt?: number };
async function warte<T>(lies: () => T | null, ms: number): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(100)) { const v = lies(); if (v !== null) return v; }
  return lies();
}
// ein Sitz durch die Owner-Tür: in Fleets Checkout (Fleets Basis) oder, mit `fremd`, im Repo der Fixture (eigenes Setup, keine Schwelle)
async function sitz(srv: Server, f: Fix, slot: number, name: string, fremd = false) {
  const cwd = fremd ? join(f.repo, name) : join(import.meta.dir, "..", `.pause-angebot-${process.pid}-${SITZ_ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  if (!fremd) SITZ_ORDNER.push(cwd);
  expect((await srv.call(`/api/slots/${slot}/open`, { body: { cwd, label: name } })).status).toBe(200);
  const row = await warte(() => {
    const r = ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)];
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { slot, cwd, sessionId: r.sessionId, token: r.selfToken, openedAt: r.openedAt! } : null;
  }, 10_000);
  if (!row) throw new Error(`Sitz ${name} hat kein Gespräch und keinen Self-Token`);
  return row;
}
// Zeilen des Gesprächs, wie Claude Code sie schreibt
const datei = (cwd: string, sessionId: string): string => {
  const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  return join(dir, `${sessionId}.jsonl`);
};
let uuid = 0;
const prompt = (text: string) => ({ type: "user", uuid: `u${++uuid}`, parentUuid: `a${uuid}`, timestamp: new Date().toISOString(),
  message: { role: "user", content: text } });
const antwort = (text: string, anteil: number) => ({ type: "assistant", uuid: `a${++uuid}`, timestamp: new Date().toISOString(),
  message: { model: MODEL, stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: Math.round(contextWindowFor(MODEL)! * anteil),
    cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1 } } } });
const schreibe = (cwd: string, sessionId: string, zeilen: unknown[]): void =>
  appendFileSync(datei(cwd, sessionId), zeilen.map((z) => JSON.stringify(z)).join("\n") + "\n");
// was Fleet in die Pane tippte (server.ts#saveHistory)
const getippt = (f: Fix, slot: number): string[] => {
  const verlauf = join(f.state, "streams", `s${slot}.history.json`);
  return existsSync(verlauf) ? (JSON.parse(readFileSync(verlauf, "utf8")) as { text: string; source?: string }[])
    .filter((h) => h.source === "fleet").map((h) => h.text) : [];
};
const ANGEBOT = "You have just answered the person";
const angebote = (f: Fix, slot: number) => getippt(f, slot).filter((t) => t.includes(ANGEBOT));

describe("das Angebot an der Pause: einmal, gleich nach der Antwort an die Person, ab der Marke", () => {
  test("ein freier Sitz bei 30 % unter seiner Basis, warmer Cache: das Angebot kommt in der Pause, einmal, und nichts sonst", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "frei");
      schreibe(a.cwd, a.sessionId, [prompt("Wie steht der Lauf?"), antwort("Der Lauf ist grün, drei Schritte bleiben.", 0.30)]);
      const zeile = await warte(() => angebote(f, 1)[0] ?? null, 15_000);
      expect(zeile).toContain("your context is at 30 %, at or above the mark of 25 %");
      expect(zeile).toContain("If the person has written to you meanwhile, answer them first");
      expect(zeile).toContain("POST $FLEET_SELF_URL/api/self/succeed");
      expect(zeile).not.toMatch(/\n|'|"/);
      // eine zweite Antwort an die Person bringt kein zweites Angebot und auch sonst keine Zeile
      schreibe(a.cwd, a.sessionId, [prompt("Und danach?"), antwort("Danach kommt der Bericht.", 0.31)]);
      await Bun.sleep(6_000);
      expect(angebote(f, 1)).toHaveLength(1);
      expect(getippt(f, 1)).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("ein Sitz im eigenen Setup (keine Schwelle) bekommt es ab 25 % ebenso", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "eigen", true);
      const self = await srv.call("/api/self", { self: a.token });
      expect((self.body.context as { off: string | null }).off).toBe("setup");
      schreibe(a.cwd, a.sessionId, [prompt("Fass zusammen."), antwort("Zusammengefasst: alles steht.", 0.28)]);
      expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).toContain("your context is at 28 %, at or above the mark of 25 %");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("die Orchestratorin über ihrer Basis von 45 %, die der Person gerade antwortete, bekommt das Angebot statt des Hinweises", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const o = await sitz(srv, f, 1, "🎛 Orchestratorin");
      schreibe(o.cwd, o.sessionId, [prompt("Was ist offen?"), antwort("Offen sind zwei Berichte.", 0.47)]);
      expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).toContain("at or above the mark of 45 %");
      await Bun.sleep(3_000);
      expect(getippt(f, 1)).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Prüfer pruef-2 F4: die Orchestratorin und eine MAIN schicken mit der Owner-Berechtigung (ctl.sh legt ihren Self-Token daneben); ihr Text
  // trägt denselben Kopf wie der der Person. Nur das Wort der Person öffnet die Pause. Gegenprobe: dieselbe Sendung ohne Self-Token
  for (const vonSitz of [true, false]) test(vonSitz
    ? "schickte ein Sitz den letzten Prompt mit der Owner-Berechtigung, kommt kein Angebot"
    : "Gegenprobe: dieselbe Sendung durch die Owner-Tür ohne Self-Token daneben bringt das Angebot", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, vonSitz ? "kopf-sitz" : "kopf-person"), o = await sitz(srv, f, 2, "o");
      await srv.call("/send", { body: { slot: 1, text: "mach weiter" }, ...(vonSitz ? { headers: { "x-fleet-self-token": o.token } } : {}) });
      schreibe(a.cwd, a.sessionId, [prompt("[fleet-delivery · owner credential · Slot 1] mach weiter"), antwort("Gemacht.", 0.30)]);
      if (vonSitz) {
        await Bun.sleep(8_000);
        expect(angebote(f, 1)).toEqual([]);
      } else expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).not.toBeNull();
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Analyse R3 H-R3-5 (Fleet-Lead Strang O): die Marke folgt dem Getippten, nicht dem Versuch. Das Board tippt, dann weist das volle Feld den Send
  // eines Sitzes ab (409, nichts getippt): der Kopf im Gespräch ist der des Boards, also das Wort der Person, und das Angebot kommt
  test("ein abgewiesener Send eines Sitzes nach einem getippten Board-Send lässt die Marke beim Board, und das Angebot kommt", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "kopf-rahmen"), o = await sitz(srv, f, 2, "o");
      const board = await srv.call("/send", { owner: false, headers: { cookie: `fleet_${srv.port}=${f.token}` }, body: { slot: 1, text: "mach weiter" } });
      expect(board.status).toBe(200);
      writeFileSync(join(a.cwd, ".entwurf"), "");
      await Bun.sleep(1_500);
      const abgewiesen = await srv.call("/send", { body: { slot: 1, text: "Sitz-Text" }, headers: { "x-fleet-self-token": o.token } });
      expect({ status: abgewiesen.status, delivery: (abgewiesen.body.receipt as { delivery?: string } | undefined)?.delivery })
        .toEqual({ status: 409, delivery: "refused" });
      rmSync(join(a.cwd, ".entwurf"));
      await Bun.sleep(1_500);
      schreibe(a.cwd, a.sessionId, [prompt("[fleet-delivery · owner credential · Slot 1] mach weiter"), antwort("Gemacht.", 0.30)]);
      expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).not.toBeNull();
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("war der letzte Prompt Post eines anderen Sitzes, kommt kein Angebot", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "post");
      schreibe(a.cwd, a.sessionId, [prompt("[fleet-delivery · mailbox message · path=postfach · Slot 1 · next step: read · limit: no new authority] Bitte prüfe X"),
        antwort("Geprüft.", 0.30)]);
      await Bun.sleep(8_000);
      expect(getippt(f, 1)).toEqual([]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

describe("das Wort der Person geht vor", () => {
  test("steht der nächste Auftrag der Person im Feld, wird nichts getippt und nichts geparkt", async () => {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_TEST_PARKED_TICK_MS: "300" });
    try {
      const a = await sitz(srv, f, 1, "x-belegt");
      schreibe(a.cwd, a.sessionId, [prompt("Wie steht der Lauf?"), antwort("Grün.", 0.30)]);
      await Bun.sleep(8_000);
      expect(angebote(f, 1)).toEqual([]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("wartet ein Prompt in Claude Codes Warteschlange, lehnt die Selbst-Tür die Nachfolge ab; danach geht sie", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "schlange");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen." } })).status).toBe(200);
      schreibe(a.cwd, a.sessionId, [prompt("Übergib bitte."), antwort("Ich übergebe.", 0.10),
        { type: "queue-operation", operation: "enqueue", content: "Warte, noch eine Frage", timestamp: new Date().toISOString() }]);
      const nein = await srv.call("/api/self/succeed", { self: a.token, body: {} });
      expect({ status: nein.status, reason: nein.body.reason }).toEqual({ status: 409, reason: "queued" });
      expect(((persisted(f).slots ?? {}) as Record<string, Row>)["1"]?.selfToken).toBe(a.token);
      // Claude Code nahm den Prompt (dequeue, dann seine Zeile): jetzt geht die Nachfolge
      schreibe(a.cwd, a.sessionId, [{ type: "queue-operation", operation: "dequeue", timestamp: new Date().toISOString() },
        prompt("Warte, noch eine Frage"), antwort("Beantwortet.", 0.10)]);
      const ja = await srv.call("/api/self/succeed", { self: a.token, body: {} });
      expect(ja.status === 200 || (ja.status === 500 && !!ja.body.debt)).toBe(true);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Prüfer pruef-2 F2: das Wort kam 33 ms nach dem Aufruf in die Schlange, die Tür hatte schon gefragt, und es endete mit der Pane. Hier hält
  // die Nachfolge vor dem Kill an (kill:<slot>), das Wort kommt genau dann, und die Tür fragt ein zweites Mal: nichts wird übergeben.
  test("kommt das Wort der Person, während die Selbst-Tür den Brief baut, lehnt sie vor dem Kill ab, und die Pane bleibt", async () => {
    const f = fixture();
    const riegel = join(f.state, "riegel");
    const srv = await serve(f, { ...TAKT, FLEET_TEST_KEEP_CACHE_LATCH: riegel });
    try {
      const a = await sitz(srv, f, 1, "spaet");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen." } })).status).toBe(200);
      schreibe(a.cwd, a.sessionId, [prompt("Übergib bitte."), antwort("Ich übergebe.", 0.10)]);
      writeFileSync(riegel, "kill:1");
      let fertig = false;
      const p = srv.call("/api/self/succeed", { self: a.token, body: {} }).finally(() => { fertig = true; });
      await warte(() => existsSync(`${riegel}.reached`) || fertig ? true : null, 15_000);
      schreibe(a.cwd, a.sessionId, [{ type: "queue-operation", operation: "enqueue", content: "WARTE-PERSON noch eine Frage", timestamp: new Date().toISOString() }]);
      writeFileSync(`${riegel}.release`, "");
      const nein = await p;
      expect({ status: nein.status, reason: nein.body.reason }).toEqual({ status: 409, reason: "queued" });
      expect(((persisted(f).slots ?? {}) as Record<string, Row>)["1"]?.selfToken).toBe(a.token);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // Prüfer pruef-2, Kurzblick F2: das Wort kam nach der letzten Frage und vor kill-pane (W100, 102 ms) und endete mit der Pane, in keinem Brief.
  // Hier hält die Nachfolge am Riegel direkt vor kill-pane (nach jeder Frage), das Wort kommt genau dann: die Pane endet, das Gespräch bleibt
  // als Datei, und die Nachfolgerin liest das Wort in ihrem Brief.
  test("kommt das Wort der Person nach der letzten Frage und vor dem Kill, liest die Nachfolgerin es in ihrem Brief", async () => {
    const f = fixture();
    const riegel = join(f.state, "abbau");
    const srv = await serve(f, { ...TAKT, FLEET_TEST_SLOT_TEARDOWN_LATCH: riegel });
    try {
      const a = await sitz(srv, f, 1, "kill-fenster");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen." } })).status).toBe(200);
      schreibe(a.cwd, a.sessionId, [prompt("Übergib bitte."), antwort("Ich übergebe.", 0.10)]);
      writeFileSync(riegel, "1");
      let fertig = false;
      const p = srv.call("/api/self/succeed", { self: a.token, body: {} }).finally(() => { fertig = true; });
      await warte(() => existsSync(`${riegel}.reached`) || fertig ? true : null, 15_000);
      expect(existsSync(`${riegel}.reached`)).toBe(true);
      schreibe(a.cwd, a.sessionId, [{ type: "queue-operation", operation: "enqueue", content: "SPAET-PERSON bitte noch den Testlauf", timestamp: new Date().toISOString() }]);
      writeFileSync(`${riegel}.release`, "");
      const ja = await p;
      // der Ersatz-claude zeigt kein Bereit-Zeichen: die Antwort ist 500 mit einer Schuld, deren Brief der ist, den die Pane bekäme
      expect({ status: ja.status, schuld: !!ja.body.debt }).toEqual({ status: 500, schuld: true });
      const d = await srv.call("/api/succession-debts");
      const brief = ((d.body.debts ?? []) as { id: string; brief?: string }[]).find((x) => x.id === ja.body.debt)?.brief ?? "";
      expect(brief).toContain("[fleet succession]");
      expect(brief).toContain("SPAET-PERSON bitte noch den Testlauf");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

// Prüfer pruef-2 G1/G2: ein Gespräch, das gefragt wurde (der Hinweis, die Zeile zwischen zwei Aufträgen), gilt als gefragt, auch wenn Claude
// Code es unter einer neuen Kennung fortsetzt (Rollover) und wenn es nach dem Ende seiner Belegung auf seinem Platz weiterläuft (resume). Beide
// Bücher sind nach dem Gespräch geschlüsselt, beide ziehen beim Rollover mit, beide vergisst Fleet erst, wenn das Gespräch weg ist.
describe("was ein Gespräch gefragt wurde, bleibt bei ihm", () => {
  type Buecher = { hints?: { slot: number; sessionId: string }[]; between?: { slot: number; sessionId: string }[] };
  const buecher = (f: Fix): Buecher => (persisted(f).hintsGiven ?? {}) as Buecher;
  const fuer = (b: Buecher, slot: number, sessionId: string) => ({
    hinweis: (b.hints ?? []).some((r) => r.slot === slot && r.sessionId === sessionId),
    zwischen: (b.between ?? []).some((r) => r.slot === slot && r.sessionId === sessionId) });
  test("Rollover und resume: beide Bücher nennen das Gespräch unter seiner neuen Kennung und auf seinem Platz weiter", async () => {
    const f = fixture();
    let srv = await serve(f, TAKT);
    try {
      expect((await srv.call("/api/branches", { body: { repo: f.repo, name: "Gefragt" } })).status).toBe(201);
      const offen = await srv.call("/api/branches/open", { body: { repo: f.repo, branch: "branch/gefragt" } });
      expect(offen.status).toBe(200);
      const slot = Number(offen.body.slot), pfad = String(offen.body.cwd);
      const alt = await warte(() => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]?.sessionId ?? null, 10_000);
      expect(alt).not.toBeNull();
      // beide Bücher wie nach einem Hinweis und einer Zeile zwischen zwei Aufträgen, über den Zustand, den ein Deploy liest
      await srv.stop();
      const zustand = persisted(f);
      zustand.hintsGiven = { hints: [{ slot, sessionId: alt, nudges: 1, lastAt: Date.now(), gaveUp: true }], between: [{ slot, sessionId: alt }] };
      writeFileSync(join(f.state, "fleet.json"), JSON.stringify(zustand));
      srv = await serve(f, TAKT);
      expect(await warte(() => fuer(buecher(f), slot, alt!).hinweis || null, 10_000)).toBe(true);
      // Rollover: Claude Code setzt dasselbe Gespräch unter einer neuen Kennung fort
      const neu = crypto.randomUUID();
      schreibe(pfad, alt!, [prompt("Weiter."), { type: "continued-in", sessionId: alt, continuedInSessionId: neu }]);
      schreibe(pfad, neu, [prompt("Wie steht es?")]);
      expect(await warte(() => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]?.sessionId === neu || null, 20_000)).toBe(true);
      expect(await warte(() => { const b = fuer(buecher(f), slot, neu); return b.hinweis && b.zwischen ? b : null; }, 10_000)
        ?? fuer(buecher(f), slot, neu)).toEqual({ hinweis: true, zwischen: true });
      // resume: die Belegung endet, das Öffnen der Branch setzt dasselbe Gespräch auf demselben Platz fort
      expect((await srv.call(`/api/slots/${slot}/kill`, { body: {} })).status).toBe(200);
      const wieder = await srv.call("/api/branches/open", { body: { repo: f.repo, branch: "branch/gefragt" } });
      expect({ resumed: wieder.body.resumed, slot: Number(wieder.body.slot) }).toEqual({ resumed: neu, slot });
      expect(await warte(() => { const b = fuer(buecher(f), slot, neu); return b.hinweis && b.zwischen ? b : null; }, 10_000)
        ?? fuer(buecher(f), slot, neu)).toEqual({ hinweis: true, zwischen: true });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  // DIESELBE MTIME (Merge-Check 1108163510): auf Linux teilen zwei Schreiber in einem Takt der groben Uhr des Kernels ihre mtime, und Fortsetzen nahm
  // dann, was das Verzeichnis zuerst nannte. Ein Gespräch, das anderswo weiterging, ist nie das letzte (server.ts#lastConversationIn), in beiden Ordnungen.
  for (const [ordnung, kopf] of [["vor", "00000000-0000-4000-8000-"], ["hinter", "ffffffff-ffff-4fff-8fff-"]] as const)
    test(`Fortsetzen nach einem Rollover mit derselben mtime: die neue Kennung, sortiert sie ${ordnung} der alten`, async () => {
      const f = fixture();
      const srv = await serve(f, TAKT);
      try {
        expect((await srv.call("/api/branches", { body: { repo: f.repo, name: "Gleich" } })).status).toBe(201);
        const offen = await srv.call("/api/branches/open", { body: { repo: f.repo, branch: "branch/gleich" } });
        expect(offen.status).toBe(200);
        const slot = Number(offen.body.slot), pfad = String(offen.body.cwd);
        const alt = await warte(() => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]?.sessionId ?? null, 10_000);
        expect(alt).not.toBeNull();
        const neu = `${kopf}${crypto.randomUUID().slice(-12)}`;
        schreibe(pfad, alt!, [prompt("Weiter."), { type: "continued-in", sessionId: alt, continuedInSessionId: neu }]);
        schreibe(pfad, neu, [prompt("Wie steht es?")]);
        const takt = new Date(Math.floor(Date.now() / 4) * 4);
        utimesSync(datei(pfad, alt!), takt, takt); utimesSync(datei(pfad, neu), takt, takt);
        expect((await srv.call(`/api/slots/${slot}/kill`, { body: {} })).status).toBe(200);
        const wieder = await srv.call("/api/branches/open", { body: { repo: f.repo, branch: "branch/gleich" } });
        expect({ resumed: wieder.body.resumed, slot: Number(wieder.body.slot) }).toEqual({ resumed: neu, slot });
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 3);
});

// FLEETS EIGENE NACHFOLGE IN DER RUHE: kommt auf das Angebot keine Antwort, übergibt Fleet den Sitz selbst, auch mit eigener Schwelle (Mein Agent),
// denn schreibt niemand mehr und ist der Kontext voll, lohnt das Warmhalten nicht. Das Gespräch
// liegt mit einem 5-Minuten-Cache vier Minuten zurück: er wird gleich kalt. Die Ruhezeit ist eine Einstellung (FLEET_RUHE_NACHFOLGE_SEC).
describe("Fleets eigene Nachfolge in der Ruhe: das Angebot einmal, ohne Antwort nach der Ruhezeit die Nachfolge", () => {
  const vor = <T extends { timestamp: string }>(z: T, min: number): T => ({ ...z, timestamp: new Date(Date.now() - min * 60_000).toISOString() });
  const kurzerCache = (z: ReturnType<typeof antwort>) => ({ ...z, message: { ...z.message,
    usage: { ...z.message.usage, cache_creation: { ephemeral_5m_input_tokens: 1 } } } });
  const token = (f: Fix, slot: number) => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]?.selfToken ?? null;
  // was der Sitz zuletzt tat: einer Person geantwortet; oder dabei etwas in den Hintergrund geschickt, das noch läuft (Prüfer pruef-2 D3)
  type Zuletzt = "geantwortet" | "shell" | "subagent";
  const verlauf = (zuletzt: Zuletzt): unknown[] => {
    const frage = vor(prompt(zuletzt === "geantwortet" ? "Wie steht der Lauf?" : "Starte die Suite."), 4.6);
    if (zuletzt === "geantwortet") return [frage, vor(kurzerCache(antwort("Der Lauf ist grün.", 0.40)), 4)];
    const leer = vor(kurzerCache(antwort("", 0.40)), 4.5);
    const werkzeug = { ...leer, message: { ...leer.message, stop_reason: "tool_use",
      content: [{ type: "tool_use", id: `t${uuid}`, name: zuletzt === "shell" ? "Bash" : "Agent", input: {} }] } };
    const ergebnis = vor({ type: "user", uuid: `r${++uuid}`, timestamp: "",
      toolUseResult: zuletzt === "shell" ? { backgroundTaskId: "bg-77" } : { status: "async_launched", agentId: "ag-9" },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${uuid - 1}`, content: "läuft im Hintergrund" }] } }, 4.4);
    return [frage, werkzeug, ergebnis, vor(kurzerCache(antwort("Die Suite läuft im Hintergrund; ich melde mich, wenn sie fertig ist.", 0.40)), 4)];
  };
  async function fall(art: "eigen" | "mein-agent", ruheSec: number, zuletzt: Zuletzt = "geantwortet") {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_RUHE_NACHFOLGE_SEC: String(ruheSec) });
    try {
      const a = art === "eigen" ? await sitz(srv, f, 1, `ruhe-eigen-${ruheSec}`, true) : await sitz(srv, f, 1, `ruhe-agent-${ruheSec}`);
      if (art === "mein-agent") {
        // wie Mein Agent: eine Session mit eigener Schwelle 35 %, ohne Warmhalten, ohne eigene Wahl an der Schwelle
        const wahl = await srv.call("/api/slots/1/handover", { method: "PATCH", body: { expectedOpenedAt: a.openedAt, thresholdPct: 35 } });
        expect(wahl.status).toBe(200);
        expect((wahl.body as { atThreshold?: unknown }).atThreshold ?? null).toBeNull();
      }
      schreibe(a.cwd, a.sessionId, verlauf(zuletzt));
      expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).not.toBeNull();
      expect(angebote(f, 1)).toHaveLength(1);
      return { f, srv, a };
    } catch (e) { await srv.stop(); throw e; }
  }
  for (const art of ["eigen", "mein-agent"] as const)
    test(`${art === "eigen" ? "ein Sitz im eigenen Setup" : "ein Sitz wie Mein Agent (eigene Schwelle 35 %)"}: ohne Antwort übergibt Fleet nach der Ruhezeit`, async () => {
      const { f, srv, a } = await fall(art, 3);
      try {
        const neu = await warte(() => { const t = token(f, 1); return t && t !== a.token ? t : null; }, 30_000);
        expect(neu).not.toBeNull(); // (die Pane der Vorgängerin und ihr Verlauf gingen mit ihr: das eine Angebot zählt fall() vorher)
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  for (const zuletzt of ["shell", "subagent"] as const)
    test(`läuft noch ${zuletzt === "shell" ? "eine Shell" : "ein Subagent"} im Hintergrund, bleibt der Sitz nach der Ruhezeit: das Angebot kam, die Nachfolge nicht`, async () => {
      const { f, srv, a } = await fall("eigen", 3, zuletzt);
      try {
        await Bun.sleep(8_000);
        expect(token(f, 1)).toBe(a.token);
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  // ADDITION 8.11. (Owner: „[Zitat entfernt]“): ein Sitz
  // bei 10 % (100k Tokens), unter seiner Marke von 25 %, aber deutlich über einem frischen Start, dessen Auftrag auf das Workhorse wartet. Das
  // Workhorse ist eine Helfer-Maschine in Fleets Zustand: vom Owner aus (desiredMode off) oder an und frisch gesehen.
  async function wartetAufMaschine(maschine: "aus" | "an") {
    const f = fixture();
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify({ helperDevices: [{ id: "wh", name: "workhorse", lastSeen: Date.now(),
      ...(maschine === "aus" ? { desiredMode: "off" } : {}) }] }));
    const srv = await serve(f, { ...TAKT, FLEET_RUHE_NACHFOLGE_SEC: "3", FLEET_HELPER_SWEEP_MS: "60000" });
    try {
      const a = await sitz(srv, f, 1, `wartet-${maschine}`, true);
      const job = await srv.call("/api/self/jobs", { self: a.token, body: { cmd: "./e2e-security.sh" } });
      expect(job.status).toBe(200);
      const wache = await srv.call("/api/self/watch", { self: a.token, body: { kind: "job", target: job.body.jobId, idleSec: 0 } });
      expect(wache.status < 300).toBe(true);
      // ein erster Zug, der nur der Start ist (3 %), dann die Arbeit bis 10 %: so liegt sein Kontext deutlich über einem frischen Start
      // (Strang AG: die gesenkte Marke ist mindestens das Anderthalbfache des gemessenen Starts, server/start-zug.ts)
      schreibe(a.cwd, a.sessionId, [vor(prompt("Lies deinen Auftrag."), 5), vor(antwort("Gelesen.", 0.03), 4.8),
        vor(prompt("Starte die Suite auf dem Workhorse."), 4.5), vor(kurzerCache(antwort("Die Suite wartet auf das Workhorse.", 0.10)), 4)]);
      return { f, srv, a };
    } catch (e) { await srv.stop(); throw e; }
  }
  test("wartet sein Auftrag auf ein Workhorse, das aus ist: unter seiner Marke das Angebot einmal, ohne Antwort nach der Ruhezeit die Nachfolge", async () => {
    const { f, srv, a } = await wartetAufMaschine("aus");
    try {
      const zeile = await warte(() => angebote(f, 1)[0] ?? null, 15_000);
      expect(zeile).toContain("what you wait on will take long: the machine your job or audit waits on is off");
      expect(angebote(f, 1)).toHaveLength(1);
      const neu = await warte(() => { const t = token(f, 1); return t && t !== a.token ? t : null; }, 30_000);
      expect(neu).not.toBeNull();
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  test("derselbe Sitz mit laufendem Workhorse: kein Angebot unter seiner Marke, und er bleibt", async () => {
    const { f, srv, a } = await wartetAufMaschine("an");
    try {
      await Bun.sleep(9_000);
      expect({ angebote: angebote(f, 1).length, token: token(f, 1) }).toEqual({ angebote: 0, token: a.token });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  // Orchestratorin 6ab23c74, 1 und f83f85ff: ein Nein zählt, und nur das Nein, das das Angebot nennt: eine Zeile, die mit „No handover:“ beginnt und
  // einen Grund gibt. Ein „später“ oder ein Nein ohne diese Zeile lehnt nicht ab. Der Sitz antwortet auf das getippte Angebot; sein Cache kühlt
  // danach wie zuvor (die Zeilen tragen die Zeit von vor vier Minuten: so steht er nach der Ruhezeit an derselben Stelle wie der Sitz ohne Antwort)
  const ANTWORTEN = {
    ablehnung: "No handover: die nächste Frage der Person baut auf diesem Gespräch auf.",
    spaeter: "Gut, ich übergebe später, wenn die Suite fertig ist.",
    nein: "Ich übergebe jetzt nicht, weil die nächste Frage der Person auf diesem Gespräch aufbaut.",
  } as const;
  for (const [art, text] of Object.entries(ANTWORTEN))
    test(art === "ablehnung" ? "lehnt der Sitz mit der Zeile ab, die das Angebot nennt, bleibt er nach der Ruhezeit"
      : `antwortet der Sitz ${art === "spaeter" ? "„später“" : "nein ohne die Zeile"}, übergibt Fleet ihn nach der Ruhezeit`, async () => {
      const { f, srv, a } = await fall("eigen", 3);
      try {
        const zeile = angebote(f, 1)[0]!;
        expect(zeile).toContain("If you decline, write one line in your answer that starts with No handover: and gives your reason.");
        schreibe(a.cwd, a.sessionId, [vor(prompt(zeile), 4.2), vor(kurzerCache(antwort(text, 0.40)), 4)]);
        if (art === "ablehnung") {
          await Bun.sleep(8_000);
          expect(token(f, 1)).toBe(a.token);
        } else {
          const neu = await warte(() => { const t = token(f, 1); return t && t !== a.token ? t : null; }, 30_000);
          expect(neu).not.toBeNull();
        }
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  // Orchestratorin 6ab23c74, 2: die Nachtruhe greift über ein Angebot VOR ihrem Beginn. Ein Sitz bei 10 % (100k), unter seiner Marke von 25 %,
  // dessen Cache (Stufe 1 h) in vier Minuten kalt wird; die Nachtruhe des Owners beginnt zur nächsten vollen Stunde, also bevor ein jetzt
  // geschriebener Cache kalt würde. Das Angebot kommt vor ihr; dann beginnt sie (der Owner setzt sie auf die laufende Stunde), und Fleet übergibt
  // nach der Ruhezeit in ihr, denn die Nachfolge tippt keinen Hinweis
  async function vorDerNacht(beginntInStunden: number) {
    const f = fixture();
    // dieselbe Uhr wie der Test: bun test rechnet in UTC, der Server sonst in der Ortszeit des Rechners (server/ctl-handgriffe.test.ts)
    const srv = await serve(f, { ...TAKT, FLEET_RUHE_NACHFOLGE_SEC: "6", TZ: "UTC" });
    try {
      const h = new Date().getHours();
      const ruhe = await srv.call("/api/autos/quiet", { body: { start: (h + beginntInStunden) % 24, end: (h + beginntInStunden + 1) % 24 } });
      expect(ruhe.status).toBe(200);
      const a = await sitz(srv, f, 1, `nacht-${beginntInStunden}`, true);
      schreibe(a.cwd, a.sessionId, [vor(prompt("Lies deinen Auftrag."), 57), vor(antwort("Gelesen.", 0.03), 56.8),
        vor(prompt("Wie steht der Lauf?"), 56.5), vor(antwort("Der Lauf ist grün.", 0.10), 56)]);
      return { f, srv, a, h };
    } catch (e) { await srv.stop(); throw e; }
  }
  test("beginnt die Nachtruhe, bevor sein Cache kalt würde: das Angebot davor, einmal, und die Nachfolge in ihr ohne Antwort", async () => {
    const { f, srv, a, h } = await vorDerNacht(1);
    try {
      const zeile = await warte(() => angebote(f, 1)[0] ?? null, 15_000);
      expect(zeile).toContain("what you wait on will take long: night rest begins before your cache would go cold");
      expect(angebote(f, 1)).toHaveLength(1);
      expect((await srv.call("/api/autos/quiet", { body: { start: h, end: (h + 1) % 24 } })).status).toBe(200);
      expect(token(f, 1)).toBe(a.token);
      const neu = await warte(() => { const t = token(f, 1); return t && t !== a.token ? t : null; }, 30_000);
      expect(neu).not.toBeNull(); // (der Verlauf der Vorgängerin ging mit ihrer Pane: das eine Angebot zählt oben)
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  test("beginnt die Nachtruhe erst lange nach dem Kaltwerden: kein Angebot unter seiner Marke, und er bleibt", async () => {
    const { f, srv, a } = await vorDerNacht(3);
    try {
      await Bun.sleep(10_000);
      expect({ angebote: angebote(f, 1).length, token: token(f, 1) }).toEqual({ angebote: 0, token: a.token });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
  test("schrieb die Person innerhalb der Ruhezeit, bleibt der Sitz, auch wenn sein Cache gleich kalt wird", async () => {
    const { f, srv, a } = await fall("eigen", 600);
    try {
      await Bun.sleep(8_000);
      expect(token(f, 1)).toBe(a.token);
      expect(angebote(f, 1)).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
});

// Own-setup seats opened by another seat and led only by mailbox orders have basePct 0 (no Fleet threshold),
// so they receive one handover offer only at known rest after a complete turn — never while working,
// never on an interrupted or unreadable frame, and never cutting into the person's draft or queued prompt.
describe("own-setup seat led by mailbox or working on a long order", () => {
  const toolStep = (anteil: number): unknown[] => {
    const callId = `tu-${++uuid}`;
    return [
      { type: "assistant", uuid: `a${++uuid}`, timestamp: new Date().toISOString(),
        message: { model: MODEL, stop_reason: "tool_use", content: [{ type: "tool_use", id: callId, name: "Read", input: {} }],
          usage: { input_tokens: Math.round(contextWindowFor(MODEL)! * anteil), cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
            cache_creation: { ephemeral_1h_input_tokens: 1 } } } },
      { type: "user", uuid: `u${++uuid}`, timestamp: new Date().toISOString(),
        message: { role: "user", content: [{ type: "tool_result", tool_use_id: callId, content: "ok" }] } },
    ];
  };
  const EIGEN_ANGEBOT = "Fleet sets no threshold for your own setup";
  const eigenAngebote = (f: Fix, slot: number) => getippt(f, slot).filter((t) => t.includes(EIGEN_ANGEBOT));
  const vor = <T extends { timestamp: string }>(z: T, min: number): T => ({ ...z, timestamp: new Date(Date.now() - min * 60_000).toISOString() });
  const kurzerCache = (z: ReturnType<typeof antwort>) => ({ ...z, message: { ...z.message,
    usage: { ...z.message.usage, cache_creation: { ephemeral_5m_input_tokens: 1 } } } });
  const slotToken = (f: Fix, slot: number) => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)]?.selfToken ?? null;

  test("opened by another seat in own setup on a mailbox order: no offer while working at 28 %, offered once at known rest after complete turn, no threshold set, no second offer at 45 %", async () => {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_SELF_SEAT_ROOT: dirname(f.repo) });
    try {
      const opener = await sitz(srv, f, 1, "opener");
      expect((await srv.call("/api/slots/1/rechte", { body: { grant: ["seat.open"] } })).status).toBe(200);
      const childDir = join(f.repo, "child-mail-bereit");
      mkdirSync(childDir, { recursive: true });
      const opened = await srv.call("/api/self/seats/open", { self: opener.token, body: { cwd: childDir, label: "worker" } });
      expect(opened.status).toBe(200);
      const childSlot = Number(opened.body.slot);
      const child = await warte(() => {
        const r = ((persisted(f).slots ?? {}) as Record<string, Row>)[String(childSlot)];
        return r?.cwd === childDir && r.sessionId && r.selfToken ? { slot: childSlot, cwd: childDir, sessionId: r.sessionId, token: r.selfToken } : null;
      }, 10_000);
      if (!child) throw new Error("child seat did not pin a conversation");
      const beforeCtx = (await srv.call("/api/self", { self: child.token })).body.context as { basePct: number | null; off: string | null };
      expect({ basePct: beforeCtx.basePct, off: beforeCtx.off }).toEqual({ basePct: null, off: "setup" });
      // Still working on the mailbox order at 28 %: no offer while working
      schreibe(child.cwd, child.sessionId, [
        prompt(`[fleet-delivery · mailbox message · path=postfach · Slot ${child.slot} · next step: read · limit: no new authority] Run the full check`),
        ...toolStep(0.28),
      ]);
      await Bun.sleep(5_000);
      expect(getippt(f, child.slot)).toEqual([]);
      // Turn completes and the seat rests on a known ready frame: offered once
      schreibe(child.cwd, child.sessionId, [antwort("Check complete.", 0.28)]);
      const offer = await warte(() => eigenAngebote(f, child.slot)[0] ?? null, 15_000);
      expect(offer).toContain("Your context is at 28 %, at or above the between-orders mark of 25 %");
      expect(offer).not.toContain(ANGEBOT);
      expect(offer).not.toMatch(/\n|'|"/);
      // Fleet still sets no threshold for own setup and never sends a second offer as fill climbs to 45 %
      const afterCtx = (await srv.call("/api/self", { self: child.token })).body.context as { basePct: number | null; off: string | null };
      expect({ basePct: afterCtx.basePct, off: afterCtx.off }).toEqual({ basePct: null, off: "setup" });
      schreibe(child.cwd, child.sessionId, [antwort("Done with next step.", 0.45)]);
      await Bun.sleep(4_000);
      expect(getippt(f, child.slot)).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("own-setup seat resting after its opening goal at 28 % receives the offer once, and Fleet hands over at rest if unanswered", async () => {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_RUHE_NACHFOLGE_SEC: "3" });
    try {
      const a = await sitz(srv, f, 1, "eigen-ziel-bereit", true);
      schreibe(a.cwd, a.sessionId, [
        vor(prompt("[fleet-delivery · first message at open · path=start-ziel · Slot 1 · next step: work on this goal · limit: folder] Build feature X"), 4.6),
        vor(kurzerCache(antwort("Feature X done.", 0.28)), 4),
      ]);
      const offer = await warte(() => eigenAngebote(f, 1)[0] ?? null, 15_000);
      expect(offer).toContain("Your context is at 28 %");
      expect(getippt(f, 1)).toHaveLength(1);
      const neu = await warte(() => { const t = slotToken(f, 1); return t && t !== a.token ? t : null; }, 30_000);
      expect(neu).not.toBeNull();
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("own-setup seat never gets an offer on an interrupted frame, an unreadable frame, an occupied composer, or a queued prompt", async () => {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_TEST_PARKED_TICK_MS: "300" });
    try {
      const interrupted = await sitz(srv, f, 1, "eigen-unterbrochen", true);
      schreibe(interrupted.cwd, interrupted.sessionId, [
        prompt("[fleet-delivery · mailbox message · path=postfach · Slot 1 · next step: read · limit: no new authority] Long task"),
        antwort("Partial note.", 0.35),
      ]);
      const unreadable = await sitz(srv, f, 2, "eigen-unlesbar", true);
      schreibe(unreadable.cwd, unreadable.sessionId, [
        prompt("[fleet-delivery · mailbox message · path=postfach · Slot 2 · next step: read · limit: no new authority] Long task"),
        antwort("Finished.", 0.35),
      ]);
      const draftSeat = await sitz(srv, f, 3, "eigen-belegt", true);
      schreibe(draftSeat.cwd, draftSeat.sessionId, [
        prompt("[fleet-delivery · mailbox message · path=postfach · Slot 3 · next step: read · limit: no new authority] Long task"),
        antwort("Finished.", 0.35),
      ]);
      const queuedSeat = await sitz(srv, f, 4, "eigen-schlange-bereit", true);
      schreibe(queuedSeat.cwd, queuedSeat.sessionId, [
        prompt("[fleet-delivery · mailbox message · path=postfach · Slot 4 · next step: read · limit: no new authority] Long task"),
        antwort("Finished.", 0.35),
        { type: "queue-operation", operation: "enqueue", content: "Wait, one more question from the person", timestamp: new Date().toISOString() },
      ]);
      await Bun.sleep(6_000);
      expect(getippt(f, 1)).toEqual([]);
      expect(getippt(f, 2)).toEqual([]);
      expect(getippt(f, 3)).toEqual([]);
      expect(getippt(f, 4)).toEqual([]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("own-setup seat working on the person's prompt gets no offer while working even at 32 %, then gets the pause offer once at rest", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const seat = await sitz(srv, f, 1, "eigen-person-bereit", true);
      schreibe(seat.cwd, seat.sessionId, [prompt("Run the full migration."), ...toolStep(0.32)]);
      await Bun.sleep(5_000);
      expect(getippt(f, 1)).toEqual([]);
      // Finishing the answer to the person delivers the pause offer once
      schreibe(seat.cwd, seat.sessionId, [antwort("Migration done.", 0.32)]);
      expect(await warte(() => angebote(f, 1)[0] ?? null, 15_000)).toContain("at or above the mark of 25 %");
      expect(getippt(f, 1)).toHaveLength(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});

// WER UNTER DEM KOPF DES OWNERS SPRACH (Analyse R3 H-R3-5/L1, Fleet-Lead Strang O): in der Analyse R1 standen 18 von ≤ 28 Mensch-Eingriffen in
// prompts.jsonl ohne Absender. Jede Zeile der Owner-Tür nennt den Sitz, dessen Self-Token neben der Owner-Berechtigung kam; ohne einen keinen
describe("die Owner-Tür schreibt ihren Absender ins Prompt-Journal", () => {
  test("mit Self-Token daneben trägt die Zeile Slot und openedAt des sendenden Sitzes, ohne keinen; die alten Felder stehen vorn wie bisher", async () => {
    const f = fixture();
    const srv = await serve(f, TAKT);
    try {
      const a = await sitz(srv, f, 1, "journal"), o = await sitz(srv, f, 2, "o");
      expect((await srv.call("/send", { body: { slot: 1, text: "vom Sitz" }, headers: { "x-fleet-self-token": o.token } })).status).toBe(200);
      expect((await srv.call("/send", { body: { slot: 1, text: "vom Besitzer" } })).status).toBe(200);
      const journal = join(f.state, "streams", "prompts.jsonl");
      const zeilen = (await warte(() => {
        const z = existsSync(journal) ? readFileSync(journal, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>)
          .filter((l) => l.source === "owner" && l.slot === 1) : [];
        return z.length >= 2 ? z : null;
      }, 5_000)) ?? [];
      expect(zeilen.map((z) => ({ text: z.text, openedAt: z.openedAt, delivery: typeof z.delivery, bySlot: z.bySlot, byOpenedAt: z.byOpenedAt }))).toEqual([
        { text: "vom Sitz", openedAt: a.openedAt, delivery: "string", bySlot: 2, byOpenedAt: o.openedAt },
        { text: "vom Besitzer", openedAt: a.openedAt, delivery: "string", bySlot: undefined, byOpenedAt: undefined },
      ]);
      expect(Object.keys(zeilen[0]!).slice(0, 6)).toEqual(["ts", "slot", "cwd", "label", "source", "text"]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  // ein Sitz, dessen Send hinter einem Entwurf parkt, bleibt sein Absender, bis der Tick tippt: seine Zeile nennt ihn, und die Marke steht bei ihm,
  // also kein Angebot nach der Antwort auf seinen Text
  test("ein geparkter Send eines Sitzes trägt seinen Absender bis in die Zeile des Ticks und setzt die Marke erst beim Tippen", async () => {
    const f = fixture();
    const srv = await serve(f, { ...TAKT, FLEET_TEST_PARKED_TICK_MS: "300" });
    try {
      const a = await sitz(srv, f, 1, "park-rahmen"), o = await sitz(srv, f, 2, "o");
      writeFileSync(join(a.cwd, ".entwurf"), "");
      await Bun.sleep(1_500);
      const geparkt = await srv.call("/send", { body: { slot: 1, text: "geparkt vom Sitz", whenFree: true }, headers: { "x-fleet-self-token": o.token } });
      expect(geparkt.status).toBe(202);
      rmSync(join(a.cwd, ".entwurf"));
      const journal = join(f.state, "streams", "prompts.jsonl");
      const zeile = await warte(() => (existsSync(journal) ? readFileSync(journal, "utf8").trim().split("\n")
        .map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.text === "geparkt vom Sitz") : undefined) ?? null, 15_000);
      expect({ source: zeile?.source, bySlot: zeile?.bySlot, byOpenedAt: zeile?.byOpenedAt }).toEqual({ source: "owner", bySlot: 2, byOpenedAt: o.openedAt });
      schreibe(a.cwd, a.sessionId, [prompt("[fleet-delivery · owner credential · Slot 1] geparkt vom Sitz"), antwort("Gemacht.", 0.30)]);
      await Bun.sleep(8_000);
      expect(angebote(f, 1)).toEqual([]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});
