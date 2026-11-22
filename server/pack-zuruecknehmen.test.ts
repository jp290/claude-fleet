// A PACK THE OPENER NAMED, TAKEN BACK FOR THE NEXT START (server/pack-zuruecknehmen.ts, server/selbst-einrichten.ts): who may, what every
// other caller hears, and what the succession makes of it
import { describe, expect, test } from "bun:test";
import { zuruecknehmenPruefen, zurueckText, type ZurueckRufer, type ZurueckZiel } from "./pack-zuruecknehmen";
import { bibliothekDerNachfolge, einrichtenDerTuer, genommenZeile, mitJetzt, nachfolgeZeile, mitNaechstem, mitZurueck, selbstDerNachfolge, slotSelbstGeladen } from "./selbst-einrichten";

const ZIEL: ZurueckZiel = { slot: 5, lebt: true, lane: false, stehendeRolle: false, bibliothek: ["a", "b"], zurueck: {} };
const OEFFNERIN: ZurueckRufer = { art: "sitz", slot: 16, oeffnerin: true };
const pruef = (rufer: ZurueckRufer, ziel: Partial<ZurueckZiel> = {}, body: unknown = { packs: ["b"], why: "the owner said yes" }) =>
  zuruecknehmenPruefen(rufer, { ...ZIEL, ...ziel }, body);
const nein = (r: ReturnType<typeof pruef>) => r.ok ? null : { status: r.status, refusal: r.refusal, error: r.error };

describe("who may take back a named pack", () => {
  test("the opener's line and the owner may, each named as the author", () => {
    const a = pruef(OEFFNERIN);
    expect(a).toEqual({ ok: true, packs: ["b"], neu: ["b"], wer: "the session in slot 16", why: "the owner said yes" });
    const o = pruef({ art: "owner" });
    expect(o.ok && o.wer).toBe("the owner");
    const neben = pruef({ art: "owner", slot: 16 });
    expect(neben.ok && neben.wer).toBe("the session in slot 16, with the owner's key");
  });
  test("every other caller gets one sentence naming why", () => {
    const fremd = nein(pruef({ art: "sitz", slot: 7, oeffnerin: false }));
    expect(fremd?.status).toBe(409);
    expect(fremd?.refusal).toBe("not-opener");
    expect(fremd?.error).toContain("you did not open slot 5");
    expect(fremd?.error).toContain("the owner");
    const selbst = nein(pruef({ art: "sitz", slot: 5, oeffnerin: false }));
    expect(selbst?.refusal).toBe("own-seat");
    expect(selbst?.error).toContain("einrichten ohne");
    const ungenannt = nein(pruef(OEFFNERIN, {}, { packs: ["c"] }));
    expect([ungenannt?.status, ungenannt?.refusal]).toEqual([409, "not-named"]);
    expect(ungenannt?.error).toContain("did not name pack c");
    expect(ungenannt?.error).toContain("(a, b)");
    // a seat whose start had no list: nothing was named
    for (const bibliothek of [true, false, null] as const) expect(nein(pruef({ art: "owner" }, { bibliothek }))?.error).toContain("it named none");
    const lane = nein(pruef({ art: "owner" }, { lane: true }));
    expect([lane?.status, lane?.refusal]).toEqual([409, "lane"]);
    expect(lane?.error).toContain("from its card");
    const rolle = nein(pruef(OEFFNERIN, { stehendeRolle: true }));
    expect([rolle?.status, rolle?.refusal]).toEqual([409, "standing-role"]);
    const leer = nein(pruef({ art: "owner" }, { lebt: false }));
    expect([leer?.status, leer?.refusal]).toEqual([409, "not-live"]);
  });
  test("the body only names packs to take out: no field that adds, a list of ids, a why within its limit", () => {
    for (const body of [null, [], {}, { packs: [] }, { packs: ["b", "b"] }, { packs: "b" }, { packs: ["b"], add: ["c"] }, { packs: ["b"], rechte: ["seat.open"] }])
      expect(nein(pruef(OEFFNERIN, {}, body))?.status).toBe(400);
    expect(nein(pruef(OEFFNERIN, {}, { packs: ["b"], why: "x".repeat(400) }))?.refusal).toBe("why");
    expect(pruef(OEFFNERIN, {}, { packs: ["b"], openedAt: 1 }).ok).toBe(true);
  });
  test("a malformed openedAt is a 400 that names the field, not another occupant", () => {
    for (const openedAt of ["x", null, Number.NaN, {}]) {
      const r = nein(pruef(OEFFNERIN, {}, { packs: ["b"], openedAt }));
      expect([r?.status, r?.refusal]).toEqual([400, "openedAt"]);
      expect(r?.error).toContain("openedAt");
    }
  });
  test("a pack named like a key every object has is taken back like any other", () => {
    const r = pruef(OEFFNERIN, { bibliothek: ["constructor", "a"] }, { packs: ["constructor"] });
    expect(r.ok && r.neu).toEqual(["constructor"]);
    expect(JSON.parse(zurueckText(["constructor", "a"], { a: "x" })).nextStart).toEqual(["constructor"]);
    expect(bibliothekDerNachfolge(["constructor", "a"], mitZurueck(null, ["a"], "x"))).toEqual(["constructor"]);
    expect(bibliothekDerNachfolge(["toString", "a"], mitZurueck(null, ["toString"], "x"))).toEqual(["a"]);
  });
  test("taking back again changes nothing new", () => {
    const r = pruef(OEFFNERIN, { zurueck: { b: "the owner" } });
    expect(r.ok && r.neu).toEqual([]);
  });
  test("the history text names the opener's list before and after and who took what", () => {
    const vorher = JSON.parse(zurueckText(["a", "b"], {}));
    const nachher = JSON.parse(zurueckText(["a", "b"], { b: "the session in slot 16" }));
    expect(vorher).toEqual({ openerNamed: ["a", "b"], nextStart: ["a", "b"], takenBack: {} });
    expect(nachher).toEqual({ openerNamed: ["a", "b"], nextStart: ["a"], takenBack: { b: "the session in slot 16" } });
  });
});

describe("what the succession makes of it", () => {
  const start = { packs: ["eigen"], zweck: "Z", ohne: [] };
  test("the running start stays; the successor starts without the pack and knows who took it; its successor no longer hears of it", () => {
    const s = mitZurueck({ jetzt: start, naechster: null, neu: [] }, ["b"], "the session in slot 16");
    expect(s.jetzt).toEqual(start);
    expect(bibliothekDerNachfolge(["a", "b"], s)).toEqual(["a"]);
    const kind = selbstDerNachfolge(s)!;
    expect(kind.genommen).toEqual({ b: "the session in slot 16" });
    expect(kind.zurueck).toBeUndefined();
    expect(bibliothekDerNachfolge(["a"], kind)).toEqual(["a"]);
    expect(selbstDerNachfolge(kind)?.genommen).toBeUndefined();
    expect(nachfolgeZeile(kind)).toBe("New compared with your predecessor's start: The session in slot 16 took − pack b back from the packs your opener named.");
    expect(genommenZeile("b", "the session in slot 16")).toBe("− pack b (author: the session in slot 16): taken back from the packs your opener named at your line's start");
  });
  test("a seat without a setup of its own still carries it, and a list taken back to nothing is no library", () => {
    const s = mitZurueck(null, ["a", "b"], "the owner");
    expect(bibliothekDerNachfolge(["a", "b"], s)).toBe(false);
    expect(selbstDerNachfolge(s)?.genommen).toEqual({ a: "the owner", b: "the owner" });
    for (const wahl of [true, false, null] as const) expect(bibliothekDerNachfolge(wahl, s)).toBe(wahl);
  });
  test("what was taken back keeps its first author", () => {
    const s = mitZurueck(mitZurueck(null, ["b"], "the session in slot 16"), ["a", "b"], "the owner");
    expect(s.zurueck).toEqual({ a: "the owner", b: "the session in slot 16" });
  });
  test("the seat's own einrichten keeps it, now and for its successor", () => {
    const s = mitZurueck({ jetzt: start, naechster: null, neu: [] }, ["b"], "the owner");
    const er = einrichtenDerTuer({ purpose: "neu" }, s, ["a", "b"]);
    if (!er.ok) throw new Error(er.error);
    expect(mitNaechstem(s, er.naechster)?.zurueck).toEqual({ b: "the owner" });
    expect(mitJetzt(s, er.naechster, 1).zurueck).toEqual({ b: "the owner" });
    // ...and an einrichten back to the start it had keeps the slot's setup, which holds the take-back
    expect(mitNaechstem(mitZurueck(null, ["b"], "the owner"), { packs: [], zweck: null, ohne: [] })?.zurueck).toEqual({ b: "the owner" });
  });
  test("both survive a Fleet restart as fleet.json holds them", () => {
    const s = mitZurueck({ jetzt: start, naechster: null, neu: [], genommen: { x: "the owner" } }, ["b"], "the session in slot 16");
    const geladen = slotSelbstGeladen(JSON.parse(JSON.stringify(s)));
    expect(geladen?.zurueck).toEqual({ b: "the session in slot 16" });
    expect(geladen?.genommen).toEqual({ x: "the owner" });
    expect(slotSelbstGeladen({ jetzt: start, neu: [], zurueck: { b: 3, c: "" } })?.zurueck).toBeUndefined();
  });
});
