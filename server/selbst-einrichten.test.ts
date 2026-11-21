// DIE TÜR, DIE NUR TEXT DAZUGIBT (server/selbst-einrichten.ts): was eine Session ihrer Nachfolgerin setzt, was die Nachfolge daraus macht,
// und was das Board als neu zählt
import { describe, expect, test } from "bun:test";
import { einrichtenDerTuer, einrichtenZeilen, erbeDerTuer, mitNaechstem, mitUnteragenten, nachfolgeSteineBlock, nachfolgeZeile, neuGegenueber, selbstDerNachfolge, selbstGeerbt, slotSelbstGeladen, type SlotSelbst } from "./selbst-einrichten";
import { bibliothekGewaehlt, packBlock, type BibliothekWahl, type SeatKnowledge } from "./sitz-wissen";

const pk = (id: string, mehr: Record<string, true> = {}) => ({ id, useWhen: "w", sources: [], text: `# ${id}`, ...mehr });
const WISSEN: SeatKnowledge = { tree: "foreign", repoRoot: "/f", head: "h", packs: [pk("a"), pk("b"), pk("privat", { privat: true }),
  pk("datei", { mitgereist: true }), pk("marke", { personal: true })] };

const naechster = (body: unknown, s: SlotSelbst | null = null) => {
  const r = einrichtenDerTuer(body, s);
  if (!r.ok) throw new Error(r.error);
  return r.naechster;
};

describe("die Tür", () => {
  test("nimmt purpose und packs, sonst nichts: Rechte, Modell, Hooks und MCP haben kein Feld", () => {
    for (const fremd of [{ model: "x" }, { rechte: { stufe: "deployen" } }, { hooks: [] }, { mcp: ["x"] }, { purpose: "z", permissionMode: "bypassPermissions" }]) {
      const r = einrichtenDerTuer(fremd, null);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("only adds text");
    }
    expect(einrichtenDerTuer({}, null).ok).toBe(false);
    expect(einrichtenDerTuer({ purpose: "  " }, null).ok).toBe(false);
    expect(einrichtenDerTuer({ packs: ["a", "a"] }, null).ok).toBe(false);
    expect(einrichtenDerTuer({ packs: ["Gross"] }, null).ok).toBe(false);
  });
  test("ein fehlendes Feld bleibt, wie es für die Nachfolgerin steht; null nimmt den Zweck zurück, [] die Packs", () => {
    const s = mitNaechstem(null, naechster({ purpose: "Zweck", packs: ["a"] }));
    expect(naechster({ packs: ["a", "b"] }, s)).toEqual({ packs: ["a", "b"], zweck: "Zweck", ohne: [] });
    expect(naechster({ purpose: null }, s)).toEqual({ packs: ["a"], zweck: null, ohne: [] });
    expect(naechster({ packs: [] }, s)).toEqual({ packs: [], zweck: "Zweck", ohne: [] });
  });
  test("die Zeilen sagen, was die Nachfolgerin gegenüber diesem Start mehr, weniger oder anders bekommt", () => {
    expect(einrichtenZeilen({ packs: ["a"], zweck: null, ohne: [] }, { packs: ["b"], zweck: "Erste Zeile\nzweite", ohne: [] }))
      .toEqual(["+ Pack b", "− Pack a", "+ Zweck: Erste Zeile"]);
    expect(einrichtenZeilen({ packs: [], zweck: "alt", ohne: [] }, { packs: [], zweck: "neu", ohne: [] })).toEqual(["~ Zweck: neu"]);
    expect(einrichtenZeilen({ packs: [], zweck: "alt", ohne: [] }, { packs: [], zweck: null, ohne: [] })).toEqual(["− Zweck"]);
  });
});

describe("die Nachfolge", () => {
  test("der nächste Start wird der jetzige, und neu ist, was die Vorgängerin nicht hatte", () => {
    const vor = mitNaechstem({ jetzt: { packs: ["a"], zweck: null, ohne: [] }, naechster: null, neu: [] }, naechster({ purpose: "Z", packs: ["a", "b"] }));
    const nach = selbstDerNachfolge(vor);
    expect(nach).toEqual({ jetzt: { packs: ["a", "b"], zweck: "Z", ohne: [] }, naechster: null, neu: ["b", "purpose"] });
    expect(nachfolgeZeile(nach)).toContain("+ pack b, + purpose");
    // eine zweite Nachfolge ohne Änderung trägt alles weiter und hat nichts Neues
    expect(selbstDerNachfolge(nach)).toEqual({ jetzt: { packs: ["a", "b"], zweck: "Z", ohne: [] }, naechster: null, neu: [] });
    expect(nachfolgeZeile(selbstDerNachfolge(nach))).toBeNull();
  });
  test("was zurückgenommen ist, geht nicht mit; nichts gesetzt ist null", () => {
    expect(selbstDerNachfolge(null)).toBeNull();
    expect(mitNaechstem(null, { packs: [], zweck: null, ohne: [] })).toBeNull();
    const s = mitNaechstem(mitNaechstem(null, naechster({ purpose: "Z" })), { packs: [], zweck: null, ohne: [] });
    expect(selbstDerNachfolge(s)).toBeNull();
  });
  test("ein geänderter Zweck ist neu, derselbe nicht", () => {
    expect(neuGegenueber({ packs: [], zweck: "B", ohne: [] }, { packs: [], zweck: "A", ohne: [] })).toEqual(["purpose"]);
    expect(neuGegenueber({ packs: [], zweck: "A", ohne: [] }, { packs: [], zweck: "A", ohne: [] })).toEqual([]);
  });
  test("ein Kind erbt die Packs der Öffnerin, aber nicht ihren Zweck", () => {
    expect(selbstGeerbt(null, 9, WISSEN)).toBeNull();
    expect(selbstGeerbt({ jetzt: { packs: [], zweck: "Z", ohne: [] }, naechster: null, neu: [] }, 9, WISSEN)).toBeNull();
    // was sie mitbringt und was sie ihrer Nachfolgerin gab, je einmal; der Zweck bleibt ihre; der Autor ist sie, mit Slot
    expect(selbstGeerbt({ jetzt: { packs: ["a"], zweck: "Z", ohne: [] }, naechster: { packs: ["b", "a"], zweck: "Y", ohne: [] }, neu: [] }, 9, WISSEN))
      .toEqual({ jetzt: { packs: ["a", "b"], zweck: null, ohne: [] }, naechster: null, neu: [],
        geerbt: { a: "the session in slot 9", b: "the session in slot 9" } });
  });
  // Owner 5.11.: „[Zitat entfernt]“ (Auftrag Erbe nur am Branch)
  test("ein persönlicher Pack geht nie durch das Erbe: privat, mitgereist und mit der Marke bleiben weg, auch einer, den sie sich selbst gab", () => {
    const sie: SlotSelbst = { jetzt: { packs: ["a", "privat", "datei", "marke"], zweck: null, ohne: [] }, naechster: { packs: ["privat", "b"], zweck: null, ohne: [] }, neu: [] };
    expect(selbstGeerbt(sie, 9, WISSEN)?.jetzt.packs).toEqual(["a", "b"]);
    expect(selbstGeerbt({ jetzt: { packs: ["privat"], zweck: null, ohne: [] }, naechster: null, neu: [] }, 9, WISSEN)).toBeNull();
    // ist das Wissen nicht zu lesen, weiß keiner, was persönlich ist: dann geht nichts mit
    expect(selbstGeerbt(sie, 9, null)).toBeNull();
  });
  const sie = (bibliothek: BibliothekWahl | null, packs: string[] = ["a", "privat"]) =>
    ({ slot: 9, bibliothek, selbst: { jetzt: { packs, zweck: null, ohne: [] }, naechster: null, neu: [] } as SlotSelbst });
  test("die Ordner-Tür erbt nichts: weder ihre Packs noch ihre Bibliothekswahl; der Body gilt", () => {
    expect(erbeDerTuer("ordner", sie(["a", "privat"]), { gegeben: false, wahl: null }, WISSEN)).toEqual({ bibliothek: null, wege: {}, selbst: null });
    expect(erbeDerTuer("ordner", sie(false), { gegeben: false, wahl: null }, WISSEN)).toEqual({ bibliothek: null, wege: {}, selbst: null });
    expect(erbeDerTuer("ordner", sie(["a"]), { gegeben: true, wahl: ["b"] }, WISSEN)).toEqual({ bibliothek: ["b"], wege: {}, selbst: null });
  });
  test("die Branch-Tür erbt weiter: Bibliothekswahl und Packs, ohne die persönlichen; eine eigene Wahl im Body gilt vor ihrer", () => {
    const r = erbeDerTuer("branch", sie(["a", "privat", "b"]), { gegeben: false, wahl: null }, WISSEN);
    expect(r.bibliothek).toEqual(["a", "b"]);
    expect(r.selbst?.jetzt.packs).toEqual(["a"]);
    // nur Persönliches gewählt: bleibt keine Auswahl, also keine Bibliothek, nicht die ganze
    expect(erbeDerTuer("branch", sie(["privat"]), { gegeben: false, wahl: null }, WISSEN).bibliothek).toBe(false);
    expect(erbeDerTuer("branch", sie(true), { gegeben: false, wahl: null }, WISSEN).bibliothek).toBe(true);
    expect(erbeDerTuer("branch", sie(["a", "privat"]), { gegeben: true, wahl: ["b"] }, WISSEN).bibliothek).toEqual(["b"]);
    // nicht zu lesen: die Liste fällt, die Voreinstellung gilt
    expect(erbeDerTuer("branch", sie(["a"]), { gegeben: false, wahl: null }, null)).toEqual({ bibliothek: null, wege: {}, selbst: null });
    // ohne Öffnerin (Owner-Tür) erbt keine Tür
    expect(erbeDerTuer("branch", null, { gegeben: false, wahl: ["b"] }, WISSEN)).toEqual({ bibliothek: ["b"], wege: {}, selbst: null });
  });
  test("ein geerbter Pack steht im Start des Kindes mit der Öffnerin und ihrem Slot als Autor; was die Vorgängerin gab, bleibt „your predecessor“", () => {
    const kind = erbeDerTuer("branch", sie(null, ["a"]), { gegeben: false, wahl: null }, WISSEN).selbst!;
    const start = bibliothekGewaehlt(WISSEN, false, kind.jetzt.packs, false, kind.geerbt);
    expect(start.packs.map((p) => packBlock(p).split("\n")[0])).toEqual(["--- a (author: the session in slot 9) ---"]);
    // ohne Erbe: wie bisher
    expect(bibliothekGewaehlt(WISSEN, false, ["a"], false).packs.map((p) => p.autor)).toEqual(["your predecessor in this slot"]);
    // ein Pack, der selbst einen Autor trägt, behält ihn
    const mit: SeatKnowledge = { ...WISSEN, packs: [{ ...WISSEN.packs[0]!, autor: "Fleet" }] };
    expect(bibliothekGewaehlt(mit, false, ["a"], false, { a: "the session in slot 9" }).packs[0]!.autor).toBe("Fleet");
  });
  test("die Nachfolge des Kindes bleibt, wie sie ist: seine Packs gehen weiter, der Stand der Einrichtung auch, `geerbt` ist nur der Start des Kindes", () => {
    const kind = erbeDerTuer("branch", sie(null, ["a"]), { gegeben: false, wahl: null }, WISSEN).selbst!;
    expect(selbstDerNachfolge(kind)).toEqual({ jetzt: { packs: ["a"], zweck: null, ohne: [] }, naechster: null, neu: [] });
    const eigen = mitNaechstem(kind, { packs: ["a", "b"], zweck: "Z", ohne: [] })!;
    expect(eigen.geerbt).toEqual(kind.geerbt);
    expect(selbstDerNachfolge(eigen)).toEqual({ jetzt: { packs: ["a", "b"], zweck: "Z", ohne: [] }, naechster: null, neu: ["b", "purpose"] });
  });
  test("aus fleet.json nur eine lesbare Form", () => {
    const s: SlotSelbst = { jetzt: { packs: ["a"], zweck: "Z", ohne: [] }, naechster: { packs: [], zweck: null, ohne: [] }, neu: ["a"] };
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(s)))).toEqual(s);
    // ...auch der Autor eines geerbten Packs, und nur für Packs, die der Start noch trägt
    const g: SlotSelbst = { ...s, geerbt: { a: "the session in slot 9" } };
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(g)))).toEqual(g);
    expect(slotSelbstGeladen({ ...s, geerbt: { fremd: "x", a: 5 } })?.geerbt).toBeUndefined();
    expect(slotSelbstGeladen({ jetzt: { packs: "a", zweck: null, ohne: [] } })).toBeNull();
    expect(slotSelbstGeladen(null)).toBeNull();
  });
  test("nimmt ohne und hält, was die Öffnerin nannte und was für die Nachfolgerin gesetzt ist, heraus (Auftrag 5, T5)", () => {
    // die 409: ein Pack, den die Öffnerin ausdrücklich nannte, bleibt; einer, der für die Nachfolgerin gesetzt ist, gehört in packs
    const benannt = einrichtenDerTuer({ ohne: ["a"] }, null, ["a"]);
    expect(benannt).toEqual({ ok: false, status: 409, error: expect.stringContaining("your opener named pack a explicitly") });
    // D4 (fix-1): dieselbe Id fährt oder bleibt heraus — im selben Body wie gegen einen ohne-Stand, der es schon gibt
    const gleich = einrichtenDerTuer({ packs: ["b"], ohne: ["b"] }, null);
    expect(gleich).toEqual({ ok: false, status: 409, error: expect.stringContaining("is named in packs and ohne") });
    const alterOhne = einrichtenDerTuer({ packs: ["c"] }, mitNaechstem(null, naechster({ ohne: ["c"] })));
    expect(alterOhne).toEqual({ ok: false, status: 409, error: expect.stringContaining("is named in packs and ohne") });
    // die Form: nur eine Liste getrennter Ids; ein fehlendes Feld bleibt, [] nimmt zurück
    expect(einrichtenDerTuer({ ohne: "a" }, null).ok).toBe(false);
    expect(einrichtenDerTuer({ ohne: ["a", "a"] }, null).ok).toBe(false);
    const s = naechster({ ohne: ["a", "b"] });
    expect(s).toEqual({ packs: [], zweck: null, ohne: ["a", "b"] });
    expect(naechster({ ohne: [] }, mitNaechstem(null, s))).toEqual({ packs: [], zweck: null, ohne: [] });
    expect(naechster({ purpose: "Z" }, mitNaechstem(null, s))).toEqual({ packs: [], zweck: "Z", ohne: ["a", "b"] });
    const fremd = einrichtenDerTuer({ ohne: [], model: "x" }, null);
    expect(!fremd.ok && fremd.error).toContain("only adds text");
  });
  test("die Zeilen sagen auch das neue Wegfallene über ohne, und nur einmal; was schon gilt, ist keine Zeile (D5, fix-1)", () => {
    expect(einrichtenZeilen({ packs: [], zweck: null, ohne: [] }, { packs: [], zweck: null, ohne: ["a"] })).toEqual(["− Pack a"]);
    expect(einrichtenZeilen({ packs: ["a"], zweck: null, ohne: [] }, { packs: [], zweck: null, ohne: ["a"] })).toEqual(["− Pack a"]);
    // ein Wegfall, der schon gilt, kommt nicht wieder
    expect(einrichtenZeilen({ packs: [], zweck: null, ohne: ["a"] }, { packs: [], zweck: "Z", ohne: ["a"] })).toEqual(["+ Zweck: Z"]);
    expect(einrichtenZeilen({ packs: [], zweck: null, ohne: ["a"] }, { packs: [], zweck: null, ohne: ["a", "b"] })).toEqual(["− Pack b"]);
  });
  test("die Nachfolge trägt ohne als ihren Start und nennt das Wegfallene als weg; die zweite Nachfolge hat kein neues weg", () => {
    const vor = mitNaechstem({ jetzt: { packs: [], zweck: null, ohne: [] }, naechster: null, neu: [] }, naechster({ ohne: ["a"] }))!;
    const nach = selbstDerNachfolge(vor)!;
    expect(nach.jetzt.ohne).toEqual(["a"]);
    expect(nach.weg).toEqual(["a"]);
    // der Brief der Nachfolgerin zeigt die − Zeile mit dem Weg (Autor: die Vorgängerin)
    expect(nachfolgeZeile(nach)).toContain("− pack a out of your start");
    // eine zweite Nachfolge ohne Änderung trägt ohne weiter und hat kein neues weg; ein Wegfall, der schon gilt, wird nicht erzählt (D5)
    const wiederVor = mitNaechstem(nach, naechster({ purpose: "Z", ohne: ["a"] }))!;
    const wieder = selbstDerNachfolge(wiederVor)!;
    expect(wieder.jetzt.ohne).toEqual(["a"]);
    expect(wieder.jetzt.zweck).toBe("Z");
    expect(wieder.weg).toBeUndefined();
    // der Brief nennt das Neue, aber den alten Wegfall nicht wieder
    expect(nachfolgeZeile(wieder)).toContain("+ purpose");
    expect(nachfolgeZeile(wieder)).not.toContain("− pack");
    // und ohne eine Änderung bleibt der Brief ganz weg
    expect(nachfolgeZeile(selbstDerNachfolge(wieder))).toBeNull();
    // ein Pack, das aus packs herausfiel, zählt auch als weg
    const raus = mitNaechstem({ jetzt: { packs: ["b"], zweck: null, ohne: [] }, naechster: null, neu: [] }, naechster({ packs: [] }))!;
    expect(selbstDerNachfolge(raus)?.weg).toEqual(["b"]);
  });
  test("die Steine eines Harness ohne Systemprompt zeigen das Wegfallene als − Zeile mit Autor", () => {
    expect(nachfolgeSteineBlock([], ["a", "b"]))
      .toContain("− pack a (author: your predecessor in this slot, POST /api/self/einrichten ohne)");
    expect(nachfolgeSteineBlock([], [])).toBeNull();
  });
  test("aus fleet.json auch ohne und weg", () => {
    const s: SlotSelbst = { jetzt: { packs: ["a"], zweck: "Z", ohne: ["c"] }, naechster: { packs: [], zweck: null, ohne: ["c"] }, neu: ["a"], weg: ["c"] };
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(s)))).toEqual(s);
    // alte Bestände ohne die Felder laden weiter
    expect(slotSelbstGeladen({ jetzt: { packs: ["a"], zweck: null }, neu: [] }))
      .toEqual({ jetzt: { packs: ["a"], zweck: null, ohne: [] }, naechster: null, neu: [] });
    expect(slotSelbstGeladen({ jetzt: { packs: ["a"], zweck: null, ohne: "c" }, neu: [] })).toBeNull();
  });
  test("die Wahl der Bibliothek lässt `ohne` aus dem heraus, was sie von selbst gibt; dazu bleibt", () => {
    // die Voreinstellung dieses Wissens trägt a, b und den mit der Marke; ein eigener und ein mitgereister kommen nie von selbst
    // Voreinstellung: a fällt, b bleibt
    expect(bibliothekGewaehlt(WISSEN, null, [], true, {}, ["a"]).packs.map((p) => p.id)).toEqual(["b", "marke"]);
    // bei einer Liste fällt nur der Gewählte
    expect(bibliothekGewaehlt(WISSEN, ["a", "b"], [], true, {}, ["b"]).packs.map((p) => p.id)).toEqual(["a"]);
    // ein Pack aus dazu bleibt, auch wenn ohne ihn nennt
    expect(bibliothekGewaehlt(WISSEN, null, ["a"], true, {}, ["a"]).packs.map((p) => p.id)).toEqual(["a", "b", "marke"]);
  });
});

describe("die Subagenten (server/unteragenten.ts)", () => {
  test("einrichten setzt die Rollen der Nachfolgerin; null nimmt die eigene Liste zurück, [] gibt keine; die Zeilen messen gegen die Voreinstellung", () => {
    const n = naechster({ subagents: ["researcher"] });
    expect(n).toEqual({ packs: [], zweck: null, ohne: [], unteragenten: ["researcher"] });
    expect(einrichtenZeilen({ packs: [], zweck: null, ohne: [] }, n, ["researcher", "checker"])).toEqual(["− subagent checker"]);
    const s = mitNaechstem(null, n);
    expect(naechster({ subagents: null }, s)).toEqual({ packs: [], zweck: null, ohne: [] });
    expect(naechster({ subagents: [] }, s).unteragenten).toEqual([]);
    expect(einrichtenDerTuer({ subagents: "researcher" }, null).ok).toBe(false);
  });
  test("die Nachfolge trägt die Wahl, neu ist eine Rolle, die die Vorgängerin nicht hatte, und fleet.json liest sie wieder", () => {
    const s = mitNaechstem(null, naechster({ subagents: ["researcher", "builder"] }));
    const nach = selbstDerNachfolge(s);
    expect(nach?.jetzt.unteragenten).toEqual(["researcher", "builder"]);
    expect(nach?.neu).toEqual(["subagent:researcher", "subagent:builder"]);
    expect(nachfolgeZeile(nach)).toContain("+ subagent fleet-researcher, + subagent fleet-builder");
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(nach)))?.jetzt.unteragenten).toEqual(["researcher", "builder"]);
    // gegen die Voreinstellung gemessen: wer researcher schon ohne Liste hatte, bekommt ihn nicht „neu“ (Prüfung Bau 6, D4)
    const nurResearcher = mitNaechstem(null, naechster({ subagents: ["researcher"] }));
    expect(selbstDerNachfolge(nurResearcher, ["researcher", "checker"])?.neu).toEqual([]);
    expect(nachfolgeZeile(selbstDerNachfolge(nurResearcher, ["researcher", "checker"]))).toBeNull();
    expect(selbstDerNachfolge(mitNaechstem(null, naechster({ subagents: ["researcher", "builder"] })), ["researcher", "checker"])?.neu).toEqual(["subagent:builder"]);
    // ...und wer eine eigene leere Liste hatte, bekommt mit null die Voreinstellung als neu
    const zurueck = { jetzt: { packs: [], zweck: "Z", ohne: [], unteragenten: [] }, naechster: { packs: [], zweck: "Z", ohne: [] }, neu: [] };
    expect(selbstDerNachfolge(zurueck, ["researcher"])?.neu).toEqual(["subagent:researcher"]);
    // (Prüfung Bau 6, Runde 2) auch ohne Zweck: eine eigene [] auf null zurück — einrichten sagt „+“, und der Brief sagt dasselbe
    const nurListe = { jetzt: { packs: [], zweck: null, ohne: [], unteragenten: [] }, naechster: { packs: [], zweck: null, ohne: [] }, neu: [] };
    expect(einrichtenZeilen(nurListe.jetzt, nurListe.naechster, ["researcher", "checker"])).toEqual(["+ subagent researcher", "+ subagent checker"]);
    expect(nachfolgeZeile(selbstDerNachfolge(nurListe, ["researcher", "checker"]))).toContain("+ subagent fleet-researcher, + subagent fleet-checker");
    // ...und wo die Voreinstellung nichts gibt, bleibt ein leerer Start leer
    expect(selbstDerNachfolge(nurListe, [])).toBeNull();
    // eine leere Liste ist eine Wahl, keine Leere: sie geht mit der Nachfolge
    expect(selbstDerNachfolge(mitNaechstem(null, naechster({ subagents: [] })))?.jetzt.unteragenten).toEqual([]);
  });
  test("die Öffnerin nennt sie ihrem Kind neben dem, was es erbte", () => {
    expect(mitUnteragenten(null, ["checker"])).toEqual({ jetzt: { packs: [], zweck: null, ohne: [], unteragenten: ["checker"] }, naechster: null, neu: [] });
    const geerbt = selbstGeerbt({ jetzt: { packs: ["a"], zweck: null, ohne: [] }, naechster: null, neu: [] }, 4, WISSEN);
    expect(mitUnteragenten(geerbt, []).jetzt).toEqual({ packs: ["a"], zweck: null, ohne: [], unteragenten: [] });
  });
});
