// The Fassung's „aufgabe“ shows the first message as the seat got it (maengel 139): the header Fleet typed, the text it pasted, and on
// Claude Code the block a long paste is folded into. Who meets it: the person reading Info → Setup, whose byte count should be the seat's.
import { describe, expect, test } from "bun:test";
import { HUELLEN_ID, ZUSTELLUNGEN_MAX, alsZugestellt, wieZugestellt, zustellungBuchen, zustellungenFrom } from "./erste-zustellung";

const KOPF = "[fleet-delivery · succession brief · path=succession · Slot 2 · next step: continue the handed-over work · limit: the same order and the same role] ";

describe("erste Zustellung", () => {
  test("gebucht wird je Belegung, je Text einmal, höchstens ZUSTELLUNGEN_MAX; eine neue Belegung beginnt neu", () => {
    let z = zustellungBuchen(null, 1, "erste", KOPF, "erste");
    expect(z?.eintraege).toEqual([{ gegeben: expect.stringMatching(/^[0-9a-f]{64}$/), kopf: KOPF, getippt: null }]);
    expect(zustellungBuchen(z, 1, "erste", null, "erste")).toBeNull();
    for (let i = 0; i < ZUSTELLUNGEN_MAX + 3; i++) z = zustellungBuchen(z, 1, `t${i}`, null, `t${i}`) ?? z;
    expect(z?.eintraege.length).toBe(ZUSTELLUNGEN_MAX);
    expect(zustellungBuchen(z, 2, "erste", KOPF, "erste")?.eintraege.length).toBe(1);
    // read back for its own occupation only, and through the state file's parser unchanged
    expect(wieZugestellt(z, 1, "erste")?.kopf).toBe(KOPF);
    expect(wieZugestellt(z, 2, "erste")).toBeNull();
    expect(zustellungenFrom(JSON.parse(JSON.stringify(z)), 1)).toEqual(z);
    expect(zustellungenFrom(JSON.parse(JSON.stringify(z)), 2)).toBeNull();
  });

  test("der Text wie zugestellt: Kopf + Text; eine lange Einfügung auf Claude Code in ihrer Hülle, deren id … heißt", () => {
    const kurz = "Mach weiter.";
    const kz = zustellungBuchen(null, 1, kurz, KOPF, kurz)!.eintraege[0]!;
    expect(alsZugestellt(kurz, kz, "claude")).toEqual({ text: KOPF + kurz, huelle: false });
    const lang = "x".repeat(900);
    const lz = zustellungBuchen(null, 1, lang, KOPF, lang)!.eintraege[0]!;
    expect(alsZugestellt(lang, lz, "claude")).toEqual({ huelle: true,
      text: `${KOPF}\n\n<pasted_content id="${HUELLEN_ID}">\n${lang}\n</pasted_content id="${HUELLEN_ID}">` });
    // four lines fold too; pi gets no Claude Code block
    expect(alsZugestellt("a\nb\nc\nd", zustellungBuchen(null, 1, "a\nb\nc\nd", KOPF, "a\nb\nc\nd")!.eintraege[0]!, "claude").huelle).toBe(true);
    expect(alsZugestellt(lang, lz, "pi")).toEqual({ text: KOPF + lang, huelle: false });
    // a text over the paste limit was typed as its pane-inbox line: the seat got the line, not the text
    const zeile = "[fleet pane-inbox] read /tmp/x.txt";
    const iz = zustellungBuchen(null, 1, lang, KOPF, zeile)!.eintraege[0]!;
    expect(alsZugestellt(lang, iz, "claude")).toEqual({ text: KOPF + zeile, huelle: false });
  });
  test("auf pi so, wie pi-tui es sendet: Zeilenenden zu \\n, ein Tab zu vier Leerzeichen, Steuerzeichen fort, der Wert getrimmt (Prüfer 3b, D5)", () => {
    const roh = "  Bau\tes.\r\nDann\rprüf\u0007 es. \n";
    const z = zustellungBuchen(null, 1, roh, KOPF, roh)!.eintraege[0]!;
    expect(alsZugestellt(roh, z, "pi")).toEqual({ text: `${KOPF}  Bau    es.\nDann\nprüf es.`, huelle: false });
    // Claude Code bleibt, wie es war
    expect(alsZugestellt(roh, z, "claude").text).toBe(KOPF + roh);
  });
  test("unter den Grenzen entscheidet der Text die Hülle nicht immer: zwei oder drei Zeilen heißen unbekannt, eine Zeile bleibt flach (Prüfer 3b, D3)", () => {
    const fall = (body: string) => alsZugestellt(body, zustellungBuchen(null, 1, body, KOPF, body)!.eintraege[0]!, "claude");
    expect(fall("Mach weiter mit Schritt 3.")).toEqual({ text: KOPF + "Mach weiter mit Schritt 3.", huelle: false });
    expect(fall("a\nb\nc")).toEqual({ text: KOPF + "a\nb\nc", huelle: "unbekannt" });
    expect(fall("a\nb").huelle).toBe("unbekannt");
    expect(fall("y".repeat(700)).huelle).toBe(false);
  });
});
