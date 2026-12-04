// Der Postfach-Takt nach einem gescheiterten Versuch (Auftrag „Eine Postfach-Nachricht, von der
// nichts getippt wurde, wird wieder angeboten“, branch/postfach-befund1).
//
// Kein Server, keine Pane, keine Uhr: der echte Takt-Abschnitt wird aus server.ts gehoben und mit
// Attrappen für sendText, canDeliver, messages und die Ledger ausgeführt — wie e2e/role-address.ts
// es für den Live-Takt tut. So prüft der Test die VERDRAHTUNG beider Wege, nicht eine Nachbildung:
//   · ein Wurf, der „nichts getippt“ nennt (SendRefused, im gebündelten Weg DeliveryGateDropped),
//     bleibt offen und wird nach einer Wartezeit wieder angeboten — nicht bei jedem Takt;
//   · ein Wurf, der getippt haben könnte (SendNotAccepted, sonstiges), bleibt gemerkt wie heute;
//   · ein dauerhaft unbereiter Slot wird weiter angeboten, schreibt aber nicht jeden Takt dieselbe
//     Zeile in server.log und das Prompt-Ledger.
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const leaf = (name: string): string => {
  const path = join(ROOT, name);
  if (!existsSync(path)) return ""; // vor der Änderung gibt es das neue Blatt noch nicht
  return readFileSync(path, "utf8").replace(/^export /gm, "").replace(/^import .*$/gm, "");
};
const source = readFileSync(join(ROOT, "server.ts"), "utf8");
const section = (from: string, to: string): string => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Postfach-Takt fehlt in server.ts: ${from} -> ${to}`);
  return source.slice(start, end);
};
const takt = [
  leaf("server/postfach-versuche.ts"),
  leaf("server/postfach-zustellen.ts"),
  leaf("server/zustellung.ts"),
  leaf("server/postfach-fehler.ts"),
  // Die Sperre der nicht zugestellten Nachricht: der Takt schreibt sie an den Eintrag
  // (server/postfach-befund.ts, Owner 28.10.: „[Zitat entfernt]“), und er stellt seine Tore mit
  // DEMSELBEN Objekt, mit dem die Sendetür den Absender fragt.
  leaf("server/postfach-befund.ts"),
  section("const POSTFACH_GATE =", "async function postfachHindernisFuer("),
  section("const postfachAttempted =", "// --- THE HINT AT THE THRESHOLD"),
];
const transpile = (parts: string[]): string =>
  new Bun.Transpiler({ loader: "ts" }).transformSync(parts.join("\n"));
const compiled = transpile(takt);
// Mit dem echten Parkplatz: parkFleetSend, settleParked und tickParkedSends aus server.ts statt
// der Attrappe „no room“.
const compiledGeparkt = transpile([...takt,
  section("const PARKED_SEND_MAX_PER_SLOT", "// --- THE OWNER HINT FOR A HELD COMPOSER")]);

class SendRefused extends Error {}
class DeliveryGateDropped extends SendRefused {}
class SendNotAccepted extends Error {}
class SendComposerOccupied extends SendRefused {
  constructor(readonly chars: number) { super(`composer occupied (${chars} chars) — nothing typed`); }
}
class DeliveryCancelled extends Error {}

type Address =
  | { kind: "session" | "lane"; slot: number; openedAt: number }
  | { kind: "role"; role: string }
  | { kind: "program"; id: string };
type Message = { id: string; at: number; to: Address; from: Address;
  payload: { kind: "text"; text: string }; readBy: unknown };
type Occupant = { id: number; cwd: string; openedAt: number; sessionId: string;
  worktree: object | null; lastOutput: number; label: string; history: unknown[];
  selfToken?: string; zustellung?: "direkt" | "gebuendelt" };
type Send = { path?: string; deliveryClass?: string };
type Row = { session: string; ids: Set<string> };

function welt(weg: "direkt" | "gebuendelt", geparkt = false) {
  const now = Date.now();
  const slot: Occupant = { id: 29, cwd: "/fixture/session", openedAt: 100, sessionId: "session-a",
    worktree: null, lastOutput: now - 10_000, label: "fixture", history: [], zustellung: weg };
  const rows: Message[] = [{ id: "m1", at: now - 120_000, readBy: null,
    payload: { kind: "text", text: "der ganze Wortlaut" },
    to: { kind: weg === "gebuendelt" ? "lane" : "session", slot: 29, openedAt: 100 },
    from: { kind: "session", slot: 3, openedAt: 90 } }];
  const sends: Send[] = [];
  const errors: string[] = [];
  const prompts: string[] = [];
  let errorCalls = 0;
  const printedErrors = new Set<string>();
  let failure: Error | null = null;
  let repeat = false;
  let gate: { ok: false; gate: string } | null = null;
  const deps = {
    slots: [slot], messages: { entries: rows },
    backlogSessionKey: (s: Occupant) => s.sessionId ?? `unbound:${s.selfToken ?? ""}`,
    messageInboundFor: () => true,
    POSTFACH_WINDOW_MS: 0, POSTFACH_MAX_CHARS: 8_000, POSTFACH_TICK_MS: 10_000,
    // kein von einem Sitz ohne Ziel geöffneter Platz wartet hier auf den Moment (server.ts#mitOffenemMoment)
    mitOffenemMoment: (_s: unknown, plan: unknown) => plan,
    REPORT_DECISION_IDLE_MS: 3_000,
    canDeliver: async () => gate ?? ({ ok: true as const }),
    sendText: async (_s: Occupant, _text: string, _submit: boolean, options: Send) => {
      sends.push(options);
      if (failure) {
        const e = failure;
        if (!repeat) failure = null;
        throw e;
      }
      return { acceptance: "observed" as const };
    },
    SendRefused, SendNotAccepted, SendComposerOccupied, DeliveryCancelled,
    sendFailureDelivery: (e: unknown) => e instanceof SendRefused ? "SendRefused"
      : e instanceof SendNotAccepted ? "SendNotAccepted" : "send-failed",
    parkFleetSend: () => "no room",
    parkedSends: [] as { fleet?: { key: string } }[],
    // wie server/errors.ts#logError: jede Sichtung zählt, gedruckt wird nur die erste je Signatur
    logError: (where: string, e: unknown) => {
      errorCalls++;
      const key = `${where}|${e instanceof Error ? e.message : String(e)}`;
      if (printedErrors.has(key)) return;
      printedErrors.add(key);
      errors.push(String(e));
    },
    logPrompt: (_s: Occupant, text: string, _source: string, _ts: number, _sendId: string | undefined,
      delivery?: string) => { prompts.push(`${delivery ?? ""}:${text}`); },
    ownerKopfNachTippen: () => {},
    stampMessageRead: (m: Message) => {
      if (m.readBy !== null) return false;
      m.readBy = { slot: 29, openedAt: 100, sessionId: "session-a" };
      return true;
    },
    saveStateNow: async () => {}, saveHistory: () => {}, MAX_HISTORY: 100,
    POSTFACH_VERSUCH_FILE: "/fixture/postfach-versuche.jsonl",
    appendEvent: async () => {},
    // nur für den echten Parkplatz (compiledGeparkt)
    slotStreamOccupant: (s: Occupant) => s.cwd
      ? { slot: s.id, openedAt: s.openedAt, selfToken: s.selfToken } : null,
    sameSlotStreamOccupant: (s: Occupant, o: { slot: number; openedAt: number; selfToken?: string }) =>
      !!s.cwd && s.id === o.slot && s.openedAt === o.openedAt && s.selfToken === o.selfToken,
    holdBackoffMs: () => 1_000,
    randomBytes: (n: number) => Buffer.alloc(n, 7),
    audit: () => {},
  };
  const api = new Function("deps", `with (deps) { ${geparkt ? compiledGeparkt : compiled}\nreturn { tickPostfachZustellung, postfachAttempted, postfachQueued, ${geparkt ? "tickParkedSends, parkedSends" : "parkedSends"} }; }`)(deps) as {
    tickPostfachZustellung: () => Promise<void>;
    postfachAttempted: Map<number, Row>;
    postfachQueued: Map<number, Row>;
    tickParkedSends?: () => Promise<void>;
    parkedSends: unknown[];
  };
  return {
    slot, rows, sends, errors, prompts, api,
    errorCalls: () => errorCalls,
    sperre: (g: string | null) => { gate = g ? { ok: false, gate: g } : null; },
    failNext: (e: Error) => { failure = e; repeat = false; },
    failAlways: (e: Error) => { failure = e; repeat = true; },
    tick: async () => { await api.tickPostfachZustellung(); await Bun.sleep(1); },
    tickParked: async () => { await api.tickParkedSends?.(); await Bun.sleep(1); },
  };
}

const remembered = (w: ReturnType<typeof welt>, id: string): boolean =>
  w.api.postfachAttempted.get(29)?.ids.has(id) ?? false;

// Die Wartezeit wird nicht ausgesessen: die Uhr steht still und springt erst, wenn ein späterer
// Takt sie sehen soll. Fünf Minuten sind länger als jeder Versuch-Backoff und kürzer als die
// zehnminütige Ruhezeit des Prompt-Ledgers.
const advance = (ms = 5 * 60_000): void => { setSystemTime(new Date(Date.now() + ms)); };
afterEach(() => setSystemTime());

// Der Wurf, den der Weg in der Produktion wirklich wirft: direkt ist es ein blanker SendRefused
// (kein Gate im Bundle), gebündelt der Gate-Abbruch der Bundle-Zustellung.
const echterWurf = (weg: "direkt" | "gebuendelt"): Error => weg === "direkt"
  ? new SendRefused("slot pane unavailable or changed before send — nothing typed")
  : new DeliveryGateDropped("gate=no-agent — nothing typed");

describe("Mangel 155: auch der gebündelte Weg nennt das Tor, das die Nachricht aufhält", () => {
  for (const weg of ["direkt", "gebuendelt"] as const) {
    test(`${weg}: ein Slot, dessen Tor zu ist, trägt am Eintrag das benannte Tor, und die Nachricht bleibt ungelesen`, async () => {
      const w = welt(weg);
      w.sperre("not-alive");
      w.failAlways(echterWurf(weg)); // das Bündel öffnet sich nicht: nichts wird getippt, also bleibt die Sperre am Eintrag stehen
      await w.tick();
      const row = w.rows[0] as unknown as { delivery?: { gate: string; tor: string }; readBy: unknown };
      expect([row.delivery?.gate, row.delivery?.tor, row.readBy]).toEqual(["not-alive", "alive", null]);
    });
  }
});

describe("Postfach-Takt: was nach einem Fehlversuch offen bleibt", () => {
  for (const weg of ["direkt", "gebuendelt"] as const) {
    test(`${weg}: ein Versuch ohne Tippen bleibt offen und wird nach der Wartezeit wieder angeboten, ein möglicher Tipp bleibt gemerkt`, async () => {
      const w = welt(weg);
      // Der Slot ist nicht bereit: der Wurf nennt ausdrücklich „nothing typed“.
      w.failAlways(echterWurf(weg));
      await w.tick();
      expect(w.sends).toHaveLength(1);
      expect(remembered(w, "m1")).toBe(false);
      expect(w.rows[0]!.readBy).toBeNull();
      // Derselbe Takt kurz darauf wiederholt den Versuch nicht.
      await w.tick();
      expect(w.sends).toHaveLength(1);
      // Nach der Wartezeit ist dieselbe Nachricht wieder dran.
      advance();
      await w.tick();
      expect(w.sends).toHaveLength(2);
      expect(remembered(w, "m1")).toBe(false);

      // Jetzt ein Wurf, der getippt haben könnte: derselbe Text darf nicht zweimal landen.
      w.failNext(new SendNotAccepted("prompt not submitted — the composer still held part of the payload"));
      advance();
      await w.tick();
      expect(w.sends).toHaveLength(3);
      expect(remembered(w, "m1")).toBe(true);
      advance();
      await w.tick();
      expect(w.sends).toHaveLength(3);
    });

    test(`${weg}: sechs Takte innerhalb der Wartezeit versuchen dieselbe Nachricht höchstens einmal`, async () => {
      const w = welt(weg);
      w.failAlways(echterWurf(weg));
      for (let i = 0; i < 6; i++) await w.tick();
      expect(w.sends).toHaveLength(1);
      expect(w.errorCalls()).toBe(1);
    });

    test(`${weg}: ein dauerhaft unbereiter Slot schreibt dieselbe Zeile in keinem der beiden Ledger je Takt`, async () => {
      const w = welt(weg);
      w.failAlways(echterWurf(weg));
      for (let i = 0; i < 5; i++) await w.tick();
      expect(w.sends).toHaveLength(1);
      // der Fehlerkanal zählt jeden Versuch, druckt aber nur die erste Sichtung
      expect(w.errorCalls()).toBe(1);
      expect(w.errors).toHaveLength(1);
      expect(w.prompts).toHaveLength(1);
      expect(w.errors[0]).toContain("nothing typed");
      expect(w.prompts[0]).toContain("SendRefused:");

      // Nach der Wartezeit zählt der Fehlerkanal den neuen Versuch, das Prompt-Ledger schweigt
      // weiter, weil dieselbe Zeile noch in der Ruhezeit steht.
      advance();
      await w.tick();
      expect(w.sends).toHaveLength(2);
      expect(w.errorCalls()).toBe(2);
      expect(w.errors).toHaveLength(1);
      expect(w.prompts).toHaveLength(1);

      // Ein anderer Grund ist eine andere Zeile und wird sofort gesagt.
      w.failAlways(weg === "direkt"
        ? new SendRefused("slot unavailable for send — nothing typed")
        : new DeliveryGateDropped("gate=harness — nothing typed"));
      advance();
      await w.tick();
      expect(w.sends).toHaveLength(3);
      expect(w.errorCalls()).toBe(3);
      expect(w.errors).toHaveLength(2);
      expect(w.prompts).toHaveLength(2);
    });
  }

  test("direkt: ein wachsender Entwurf ist keine neue Zeile im Prompt-Ledger", async () => {
    const w = welt("direkt");
    // Die Park-Grenze ist voll, deshalb erreicht der belegte Composer die Fehlerentscheidung.
    w.failAlways(new SendComposerOccupied(42));
    await w.tick();
    expect(w.sends).toHaveLength(1);
    expect(w.prompts).toHaveLength(1);
    advance();
    // Derselbe Entwurf ist gewachsen: server.log nennt die neue Zahl, der Vergleichsschlüssel
    // der Bremse lässt sie weg.
    w.failAlways(new SendComposerOccupied(99));
    await w.tick();
    expect(w.sends).toHaveLength(2);
    expect(w.errorCalls()).toBe(2);
    expect(w.errors).toHaveLength(2);
    expect(w.prompts).toHaveLength(1);
  });
});

// Der geparkte Weg (Befund neben a375e6b3): ein Entwurf des Owners belegt die Eingabezeile, der
// Postfach-Versand wartet in parkedSends. Endet der geparkte Versuch später mit SendNotAccepted,
// kann der Text schon in der Pane stehen — er muss gemerkt sein wie ein direkter, sonst tippt der
// nächste Postfach-Takt dieselben Worte ein zweites Mal. Ein geparkter Versand, der sicher nichts
// getippt hat, wird dagegen wieder angeboten.
describe("Postfach-Takt: ein geparkter Versand hinter dem Entwurf des Owners", () => {
  for (const weg of ["direkt", "gebuendelt"] as const) {
    test(`${weg}: endet der geparkte Versuch mit SendNotAccepted, landen dieselben Worte nicht ein zweites Mal`, async () => {
      const w = welt(weg, true);
      w.failNext(new SendComposerOccupied(12));
      await w.tick();
      expect(w.sends).toHaveLength(1);
      expect(w.api.parkedSends).toHaveLength(1);
      // solange er geparkt ist, bietet der Postfach-Takt die Nachricht nicht an
      await w.tick();
      expect(w.sends).toHaveLength(1);

      // der Entwurf ist weg, der geparkte Versuch tippt — und die Annahme bleibt aus
      w.failNext(new SendNotAccepted("prompt not submitted — the composer still held part of the payload"));
      advance();
      await w.tickParked();
      expect(w.sends).toHaveLength(2);
      expect(w.api.parkedSends).toHaveLength(0);
      expect(w.rows[0]!.readBy).toBeNull();

      advance();
      await w.tick();
      await w.tickParked();
      expect(w.sends).toHaveLength(2);
      expect(remembered(w, "m1")).toBe(true);
    });

    // Der Besatzer wechselte die Unterhaltung (neue sessionId, derselbe Parkplatz-Pin): checkRecipient
    // bricht vor dem Tippen ab. Gemerkt würde unter dem NEUEN Session-Key, und die neue Unterhaltung
    // bekäme die Nachricht nie.
    test(`${weg}: geparkter Versuch mit DeliveryCancelled wird nicht gemerkt`, async () => {
      const w = welt(weg, true);
      w.failNext(new SendComposerOccupied(12));
      await w.tick();
      expect(w.api.parkedSends).toHaveLength(1);
      w.failNext(new DeliveryCancelled("Postfach for slot 29 changed before paste"));
      advance();
      await w.tickParked();
      expect(w.sends).toHaveLength(2);
      expect(w.api.parkedSends).toHaveLength(0);
      expect(remembered(w, "m1")).toBe(false);
      await w.tick();
      expect(w.sends).toHaveLength(3);
      expect(w.rows[0]!.readBy).not.toBeNull();
    });

    test(`${weg}: ein geparkter Versand, der nichts getippt hat, wird wieder angeboten`, async () => {
      const w = welt(weg, true);
      w.failNext(new SendComposerOccupied(12));
      await w.tick();
      expect(w.api.parkedSends).toHaveLength(1);

      // der Entwurf steht noch: der geparkte Versuch wird abgelehnt, bevor etwas getippt ist
      w.failNext(new SendComposerOccupied(30));
      advance();
      await w.tickParked();
      expect(w.sends).toHaveLength(2);
      expect(w.api.parkedSends).toHaveLength(1);
      expect(remembered(w, "m1")).toBe(false);

      // der Entwurf blieb länger als der Parkplatz hält: der Eintrag verfällt, nichts getippt
      advance(3 * 60 * 60_000);
      await w.tickParked();
      expect(w.api.parkedSends).toHaveLength(0);
      expect(w.sends).toHaveLength(2);
      expect(remembered(w, "m1")).toBe(false);

      // der nächste Takt bietet dieselbe Nachricht wieder an, und sie landet
      await w.tick();
      expect(w.sends).toHaveLength(3);
      expect(w.rows[0]!.readBy).not.toBeNull();
    });
  }
});

describe("tickMessageNudge: Hindernis nur an noch nicht angekündigten Nachrichten", () => {
  const compiledNudge = transpile([
    ...takt,
    section("let messageNudgeBusy =", "// THE POSTFACH ITSELF:"),
  ]);

  test("nach erfolgreichem Nudge für a markiert ein busy-Tor für [a,b] nur b als not-delivered, nie wieder a", async () => {
    const now = Date.now();
    const slot: Occupant = { id: 29, cwd: "/fixture/main", openedAt: 100, sessionId: "session-a",
      worktree: {}, lastOutput: now - 10_000, label: "MAIN", history: [], zustellung: "direkt" };
    type NudgeRow = Message & { delivery?: { state: string; gate: string; tor: string; slot: number } };
    const rows: NudgeRow[] = [{
      id: "a", at: now - 60_000, readBy: null,
      payload: { kind: "text", text: "erste Program-Nachricht" },
      to: { kind: "program", id: "p1" }, from: { kind: "role", role: "orchestrator" },
    }];
    let gate: { ok: false; gate: string } | null = null;
    let sendRefusal: ((s: Occupant, v?: { gate: string }) => Promise<void>) | null = null;
    const deps = {
      slots: [slot], messages: { entries: rows },
      backlogSessionKey: (s: Occupant) => s.sessionId ?? `unbound:${s.selfToken ?? ""}`,
      messageInboundFor: () => true,
      pendingMessageNudges: new Set<number>(),
      messageNudgeTried: new Map<number, { key: string; lastAt: number }>(),
      POSTFACH_WINDOW_MS: 0, POSTFACH_MAX_CHARS: 8_000, POSTFACH_TICK_MS: 10_000,
      INBOX_NUDGE_COOLDOWN_MS: 600_000, BACKLOG_IDLE_MS: 300_000, DELIVERY_BUNDLE_SEC: 0,
      mitOffenemMoment: (_s: unknown, plan: unknown) => plan,
      REPORT_DECISION_IDLE_MS: 3_000,
      canDeliver: async () => gate ?? ({ ok: true as const }),
      sendText: async (cur: Occupant, _text: string, _submit: boolean,
        options: { onRefused?: (s: Occupant, v?: { gate: string }) => Promise<void> }) => {
        if (sendRefusal) {
          const fn = sendRefusal;
          sendRefusal = null;
          await options.onRefused?.(cur, { gate: "busy" });
          await fn(cur);
          throw new SendRefused("gate=busy — nothing typed");
        }
        return { acceptance: "observed" as const };
      },
      SendRefused, SendNotAccepted, SendComposerOccupied, DeliveryCancelled,
      sendFailureDelivery: (e: unknown) => e instanceof SendRefused ? "SendRefused"
        : e instanceof SendNotAccepted ? "SendNotAccepted" : "send-failed",
      parkFleetSend: () => "no room", parkedSends: [] as { fleet?: { key: string } }[],
      logError: () => {}, logPrompt: () => {},
      stampMessageRead: () => false, saveStateNow: async () => {}, saveHistory: () => {}, MAX_HISTORY: 100,
      POSTFACH_VERSUCH_FILE: "/fixture/postfach-versuche.jsonl", appendEvent: async () => {},
    };
    const api = new Function("deps", `with (deps) { ${compiledNudge}\nreturn { tickMessageNudge }; }`)(deps) as {
      tickMessageNudge: () => Promise<void>;
    };

    // 1. Nudge für a kommt an
    await api.tickMessageNudge();
    await Bun.sleep(5);
    expect(rows[0]!.delivery).toBeUndefined();

    // 2. b kommt dazu, Pane wird busy am canDeliver-Tor -> nur b trägt not-delivered, a bleibt leer
    rows.push({
      id: "b", at: now - 1_000, readBy: null,
      payload: { kind: "text", text: "zweite Program-Nachricht" },
      to: { kind: "program", id: "p1" }, from: { kind: "role", role: "orchestrator" },
    });
    gate = { ok: false, gate: "busy" };
    await api.tickMessageNudge();
    await Bun.sleep(5);
    expect(rows[0]!.delivery).toBeUndefined();
    expect([rows[1]!.delivery?.state, rows[1]!.delivery?.gate]).toEqual(["not-delivered", "busy"]);

    // 3. Auch im onRefused-Pfad (nach canDeliver, beim Senden abgewiesen) bleibt a leer und nur b trägt die Sperre
    delete rows[1]!.delivery;
    gate = null;
    sendRefusal = async () => {};
    await api.tickMessageNudge();
    await Bun.sleep(5);
    const bAfter = rows[1] as NudgeRow;
    expect(rows[0]!.delivery).toBeUndefined();
    expect([bAfter.delivery?.state, bAfter.delivery?.gate]).toEqual(["not-delivered", "busy"]);
  });
});
