// Owner 30.10.: die Absicht der Vorgängerin kommt ganz an. Über dem Owner-Knopf (und der Schwellen-Nachfolge) kommen Brief, Absicht und
// Transkript-Rest zusammen; über 32 KiB kam nur eine Zeiger-Zeile an. Der Rest weicht, nie die Absicht.
import { describe, expect, test } from "bun:test";
import { briefRoom, freshSuccessionAppendix, FRESH_TAIL_MAX, selfStandingNote, spaeteWorte, SPAETE_WORTE_MAX, SUCCESSION_GRENZ_ZEILE, SUCCESSION_GRENZ_ZEILE_DE, tailThatFits, type FreshTail } from "./brief-platz";
import { lineageIntentFits, LINEAGE_INTENT_MAX, LINEAGE_INTENT_MAX_BYTES, standingHandoverFrom } from "./types";

const PASTE_MAX_BYTES = 32 * 1024;
const bytes = (s: string): number => Buffer.byteLength(s, "utf8");
const standing = (intent: string) => ({ at: 1_000, openedAt: 7, intent, pointer: null, ahead: null });
// the transcript rest as freshTranscriptTail makes it: 16 entries of 1 500 characters, ä-heavy, under FRESH_TAIL_MAX
const tailOf = (): FreshTail => {
  const parts = Array.from({ length: 16 }, (_, i) => `=== ${i % 2 ? "ANTWORT" : "EINGANG"} 2026-10-30T10:${String(i).padStart(2, "0")}\n${`Zeile ${i} ä ü ö. `.repeat(90)}`.slice(0, 1_500));
  const text = parts.join("\n");
  return { state: "read", reason: null, source: "x.jsonl", entries: parts.length, omitted: 0, chars: text.length, text, parts };
};
const RITUAL_FILLER = "Du bist die Nachfolgerin. ".repeat(110);   // ~3 KB: the brief without the intent

describe("der Brief einer Nachfolge über den Owner-Knopf bleibt unter der Paste-Grenze", () => {
  test("Maßstab: 10 000 Zeichen Absicht plus ein voller Rest (24 000) sind ohne Platzangabe über 32 KiB (das war der Zeiger-Fall)", () => {
    const intent = "ä".repeat(10_000);
    const ritual = `${RITUAL_FILLER}\n${intent}`;
    const tail = tailOf();
    expect(tail.chars).toBeLessThanOrEqual(FRESH_TAIL_MAX);
    const whole = `${ritual}\n\n${freshSuccessionAppendix(standing(intent), tail, 5_000, "generic")}`;
    expect(bytes(whole)).toBeGreaterThan(PASTE_MAX_BYTES);
  });

  test("generischer Weg: mit der Platzangabe kommt die Absicht ganz und der Rest wird auf das Jüngste gekürzt", () => {
    const intent = "ä".repeat(10_000);
    const ritual = `${RITUAL_FILLER}\n${intent}`;
    const appendix = freshSuccessionAppendix(standing(intent), tailOf(), 5_000, "generic", null, "owner", briefRoom(PASTE_MAX_BYTES, ritual));
    const brief = `${ritual}\n\n${appendix}`;
    expect(bytes(brief)).toBeLessThanOrEqual(PASTE_MAX_BYTES - 1024);
    expect(brief.includes(intent)).toBe(true);
    expect(appendix).toContain("and the room in the brief");
    expect(appendix).toContain("Zeile 15 ä");        // the newest entry survives
    expect(appendix).not.toContain("Zeile 0 ä");      // the oldest gives way
  });

  test("Program-Weg: die Absicht steht im Anhang selbst und bleibt ganz, auch mit Mehrbyte-Zeichen an der Byte-Grenze", () => {
    const intent = "ä".repeat(LINEAGE_INTENT_MAX_BYTES / 2);
    expect(lineageIntentFits(intent)).toBe(true);
    const ritual = RITUAL_FILLER;
    const appendix = freshSuccessionAppendix(standing(intent), tailOf(), 5_000, "program", "Zusammenfassung des Workers.", "threshold",
      briefRoom(PASTE_MAX_BYTES, ritual));
    const brief = `${ritual}\n\n${appendix}`;
    expect(bytes(brief)).toBeLessThanOrEqual(PASTE_MAX_BYTES - 1024);
    expect(brief.includes(intent)).toBe(true);
    expect(brief).toContain("Zusammenfassung des Workers.");
  });

  test("ist selbst die Absicht fast der ganze Platz, entfällt der Rest ganz und nennt es, die Absicht bleibt", () => {
    const intent = "ä".repeat(10_000);
    const appendix = freshSuccessionAppendix(standing(intent), tailOf(), 5_000, "program", null, "owner", intent.length * 2 + 1_200);
    expect(appendix.includes(intent)).toBe(true);
    expect(appendix).toContain("TRANSCRIPT REST since the standing handover: 0 entries, 16 older left out");
  });

  test("passt alles, bleibt der Rest unberührt", () => {
    const tail = tailOf();
    const withRoom = freshSuccessionAppendix(standing("kurz"), tail, 5_000, "generic", null, "owner", PASTE_MAX_BYTES);
    expect(withRoom).toBe(freshSuccessionAppendix(standing("kurz"), tail, 5_000, "generic", null, "owner"));
  });

  test("tailThatFits nimmt die jüngsten Teile und kürzt nie mitten in einem", () => {
    expect(tailThatFits(["aaaa", "bbbb", "cccc"], 9)).toEqual({ kept: ["bbbb", "cccc"], dropped: 1 });
    expect(tailThatFits(["ä".repeat(10)], 19)).toEqual({ kept: [], dropped: 1 });
    expect(tailThatFits(["ä".repeat(10)], 20)).toEqual({ kept: ["ä".repeat(10)], dropped: 0 });
  });
});

describe("die Datengrenze hält den Rest daheim (Prüfung Runde 1, D1)", () => {
  // Anthropic-Vorgängerin, nicht-Anthropic-Nachfolgerin: der Anhang trägt die Übergabe-Zeilen und EINE Grenz-Zeile,
  // aber weder Transkript-Rest noch Zusammenfassung — auch wenn der Rufer einen vollen Rest mitbrächte.
  const GRENZ = "--- DATA BOUNDARY: the conversation of your predecessor stays home (Anthropic predecessor, non-Anthropic successor). "
    + "No transcript rest and no summary travel with this brief. Everything else in it holds ---";
  test("keepsHome: kein Rest, keine Zusammenfassung, eine Grenz-Zeile; die Übergabe-Zeilen und der Auslöser bleiben", () => {
    const appendix = freshSuccessionAppendix(standing("Was weiter zu tun ist."), tailOf(), 5_000, "program",
      "Zusammenfassung des Gesprächs.", "owner", undefined, true);
    expect(appendix).toContain(GRENZ);
    expect(appendix).toContain("Standing handover of your predecessor");
    expect(appendix).toContain("Was weiter zu tun ist.");   // die Absicht selbst reist weiter (Program-Schiene)
    expect(appendix).toContain("STARTED BY THE OWNER");
    expect(appendix).not.toContain("TRANSCRIPT REST");
    expect(appendix).not.toContain("SUMMARY");
    expect(appendix).not.toContain("Zusammenfassung des Gesprächs.");
    expect(appendix).not.toContain("Zeile 15 ä");       // nichts vom Gespräch reist mit
    expect(appendix.endsWith(GRENZ)).toBe(true);         // hinter der Grenz-Zeile kommt nichts mehr
  });
  test("keepsHome zählt auf beiden Schienen, auch ohne Übergabe (die Grenz-Zeile steht statt des Rest-Kopfes)", () => {
    for (const rail of ["generic", "program"] as const) {
      const appendix = freshSuccessionAppendix(null, tailOf(), 5_000, rail, "Summe.", "threshold", undefined, true);
      expect(appendix).toContain(GRENZ);
      expect(appendix).toContain("STARTED BY FLEET");
      expect(appendix).not.toContain("TRANSCRIPT REST");
      expect(appendix).not.toContain("Summe.");
    }
  });
  test("ohne keepsHome bleibt der Anhang, wie er war (der Aufrufer ohne Grenz-Fall ruft mit 7 Argumenten)", () => {
    const tail = tailOf();
    expect(freshSuccessionAppendix(standing("kurz"), tail, 5_000, "generic", null, "owner", PASTE_MAX_BYTES))
      .toBe(freshSuccessionAppendix(standing("kurz"), tail, 5_000, "generic", null, "owner"));
    expect(freshSuccessionAppendix(standing("kurz"), tail, 5_000, "generic", null, "owner", undefined, false)).toContain("TRANSCRIPT REST");
  });
});

// DER ANHANG SPRICHT WIE SEIN BRIEF (Prüfung Runde 2): Englisch hinter dem generischen und dem Program-Brief, Deutsch
// hinter dem der Orchestratorin. Und hält die Datengrenze das Gespräch daheim, zeigt kein Satz auf einen Rest „unten“.
describe("the appendix speaks the language of its brief", () => {
  const variants = (de: boolean): string[] => [null, standing("Next: land it."), { ...standing("x"), intent: null, pointer: "HANDOFF.md#top" }]
    .flatMap((st) => (["generic", "program"] as const).flatMap((rail) => (["owner", "threshold"] as const).flatMap((by) => [false, true]
      .map((home) => freshSuccessionAppendix(st, tailOf(), 5_000, rail, "Summe.", by, undefined, home, de)))));
  const GERMAN = /Übergabe|Vorgängerin|AUSGELÖST|TRANSKRIPT|ZUSAMMENFASSUNG|DATENGRENZE|geschrieben|prüfe/;
  test("English by default: no German framing word in any variant, and the self door note is English too", () => {
    for (const a of variants(false)) expect(a.split("\n").filter((l) => !l.startsWith("=== ")).join("\n")).not.toMatch(GERMAN);
    expect(selfStandingNote(1_000)).toBe("--- The handover text in this brief (under: What your predecessor intended) is the standing handover your predecessor wrote at 1970-01-01T00:00:01.000Z (POST /api/self/handover) ---");
  });
  test("German for the Orchestratorin: the same variants keep their German words", () => {
    for (const a of variants(true)) expect(a).toMatch(/AUSGELÖST/);
    expect(freshSuccessionAppendix(null, tailOf(), 5_000, "generic", null, "owner", undefined, true, true)).toContain(SUCCESSION_GRENZ_ZEILE_DE);
    expect(selfStandingNote(1_000, true)).toContain("Der Übergabetext in diesem Brief (unter: Was sie vorhatte) ist die stehende Übergabe deiner Vorgängerin");
  });
  test("kept home, no sentence points at a transcript rest below, in either language", () => {
    for (const de of [false, true]) for (const a of variants(de).filter((x) => x.includes(de ? SUCCESSION_GRENZ_ZEILE_DE : SUCCESSION_GRENZ_ZEILE)))
      expect(a).not.toMatch(/transcript rest below|Transkript-Rest unten/);
    // ...and the count shows the filter found them: 3 standings x 2 rails x 2 triggers kept home, per language
    expect(variants(false).filter((x) => x.includes(SUCCESSION_GRENZ_ZEILE)).length).toBe(12);
  });
});

describe("die Absicht hat zwei Deckel: 10 000 Zeichen und 20 000 Bytes", () => {
  test("10 000 Mehrbyte-Zeichen (CJK, 30 000 Bytes) passen nicht, 10 000 ä (20 000 Bytes) und 10 000 ASCII ja", () => {
    expect(lineageIntentFits("界".repeat(LINEAGE_INTENT_MAX))).toBe(false);
    expect(lineageIntentFits("ä".repeat(LINEAGE_INTENT_MAX))).toBe(true);
    expect(lineageIntentFits("x".repeat(LINEAGE_INTENT_MAX))).toBe(true);
    expect(lineageIntentFits("x".repeat(LINEAGE_INTENT_MAX + 1))).toBe(false);
  });
  test("der Lader liest dieselbe Grenze wie die Tür", () => {
    expect(standingHandoverFrom(standing("ä".repeat(10_000)), 7)?.intent).toHaveLength(10_000);
    expect(standingHandoverFrom(standing("界".repeat(10_000)), 7)).toBeNull();
  });
});

// Prüfer pruef-2, Kurzblick F2: was nach der letzten Frage in die Schlange kam, steht am Ende des Briefs, und passt es nicht, wird es gekürzt und
// nennt die Datei, in der es ganz steht; der Platz bleibt eingehalten.
describe("die späten Worte am Ende des Briefs", () => {
  const datei = "/x/projekte/s.jsonl";
  test("keine Worte, kein Abschnitt; zwei kurze stehen ganz und in ihrer Reihenfolge", () => {
    expect(spaeteWorte([], 10_000, datei)).toBe("");
    const text = spaeteWorte([{ text: "erstes Wort", at: "2026-11-07T20:00:00.000Z" }, { text: "zweites", at: null }], 10_000, datei);
    expect(text.indexOf("erstes Wort")).toBeLessThan(text.indexOf("zweites"));
    expect(text).toContain("answer it first");
    expect(text).toContain("[time unknown]");
    expect(text).not.toContain("cut");
  });
  test("ein langes Wort wird auf den Platz gekürzt, nennt die Datei und die weiteren", () => {
    const worte = [{ text: "ä".repeat(30_000), at: null }, { text: "danach", at: null }];
    for (const room of [3_000, 50_000]) {
      const text = spaeteWorte(worte, room, datei);
      expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(Math.min(room, SPAETE_WORTE_MAX));
      expect(text).toContain(`the rest and 1 more. All of it stands in your predecessor's conversation file: ${datei}`);
      expect(text).not.toContain("danach");
    }
  });
  test("an der Datengrenze reisen weder Text noch Datei, nur die Zahl und die Bitte, die Person zu fragen", () => {
    const text = spaeteWorte([{ text: "GEHEIM eins", at: null }, { text: "GEHEIM zwei", at: null }], 10_000, datei, false, true);
    expect({ text: text.includes("GEHEIM"), datei: text.includes(datei) }).toEqual({ text: false, datei: false });
    expect(text).toContain("2 prompts waited in your predecessor's queue");
    expect(text).toContain("Ask the person first what they wrote.");
  });
});
