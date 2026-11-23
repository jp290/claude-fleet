// agys eigene Werkzeug-Frage ohne Server (server/agy-rueckfrage.ts), an den gemessenen Schirmen und Transkriptzeilen eines
// echten agy-Sitzes (server/agy-rueckfrage.fixtures.json, agy 1.5.15, 23.11.2026): was gefragt ist, dass Modelltext und
// Claudes Form es nie sind, und woran die Kennung der Tür den einen wartenden Aufruf bindet.
import { describe, expect, test } from "bun:test";
import { AGY_RUECKFRAGE_SPERRE_RE, AGY_RUECKFRAGE_TASTE, agyRueckfrageAufSchirm, agyRueckfrageDialog, agyWartenderAufruf } from "./agy-rueckfrage";
import { RUECKFRAGE_RE, rueckfrageAufSchirm } from "./warte-hinweis";
import { BASH_FRAGE, LEERLAUF, SCHMAL_FRAGE, WRITE_FRAGE, ZITIERT } from "./warte-hinweis.fixtures";
import G from "./agy-rueckfrage.fixtures.json";

const FRAGEN = { breit: G.frage200, schmal: G.frage50, mitArgumenten: G.frageArgumente };
const ID = "00000000-0000-4000-8000-000000000001";
const kennungVon = (screen: string, schwanz: string): string => {
  const d = agyRueckfrageDialog(screen, { id: ID, schwanz });
  if (!d || d === "zu-hoch" || "ungebunden" in d) throw new Error(`keine Kennung: ${JSON.stringify(d)}`);
  return d.kennung;
};

describe("agyRueckfrageAufSchirm", () => {
  for (const [name, screen] of Object.entries(FRAGEN)) test(`der gemessene Dialog (${name}): Werkzeug und Frage`, () => {
    const d = agyRueckfrageAufSchirm(screen);
    expect(d?.werkzeug).toBe("fleet-self/inspect");
    expect(d?.frage).toBe("fleet-self/inspect · Allow calling this tool?");
    expect(d?.dialog?.split("\n")[0]).toBe("MCP");
    expect(d?.dialog?.split("\n").at(-1)).toBe("esc to cancel");
    expect(AGY_RUECKFRAGE_SPERRE_RE.test(screen)).toBe(true);
  });
  test("ein Text, der den Dialog wörtlich nachschreibt, ist ihn nicht: gemessen beim Arbeiten und in Ruhe", () => {
    for (const screen of [G.nachgeahmtArbeitet, G.nachgeahmtRuht]) expect(screen).toContain("Allow calling this tool?");
    for (const screen of [G.nachgeahmtArbeitet, G.nachgeahmtRuht, G.leerlauf, "", "\n\n"]) {
      expect(agyRueckfrageAufSchirm(screen)).toBeNull();
      expect(AGY_RUECKFRAGE_SPERRE_RE.test(screen)).toBe(false);
    }
  });
  test("Claudes Rechte-Frage ist nicht agys, und agys nicht Claudes", () => {
    for (const screen of [BASH_FRAGE, WRITE_FRAGE, SCHMAL_FRAGE, ZITIERT, LEERLAUF]) {
      expect(agyRueckfrageAufSchirm(screen)).toBeNull();
      expect(AGY_RUECKFRAGE_SPERRE_RE.test(screen)).toBe(false);
    }
    for (const screen of Object.values(FRAGEN)) {
      expect(rueckfrageAufSchirm(screen)).toBeNull();
      expect(RUECKFRAGE_RE.test(screen)).toBe(false);
    }
  });
  test("eine Pane, niedriger als der Dialog: die Frage für den Hinweis, kein Dialog für die Tür", () => {
    const unten = G.frage200.slice(G.frage200.indexOf("Allow calling this tool?"));
    expect(agyRueckfrageAufSchirm(unten)).toEqual({ werkzeug: "fleet-self/inspect", frage: "fleet-self/inspect · Allow calling this tool?", dialog: null });
    expect(agyRueckfrageDialog(unten, { id: ID, schwanz: G.transkriptOhneArgumente })).toBe("zu-hoch");
  });
  test("die Sperre hält auch, wenn die Pane nur noch die letzten Zeilen des Dialogs zeigt", () => {
    for (const screen of Object.values(FRAGEN)) {
      const zeilen = screen.trimEnd().split("\n");
      for (let n = 2; n <= zeilen.length; n++) expect(AGY_RUECKFRAGE_SPERRE_RE.test(zeilen.slice(-n).join("\n") + "\n")).toBe(true);
    }
  });
  test("ein veränderter Dialog ist nicht diese Frage: eine andere Wahl, ein Werkzeug, das die Wahlen nicht nennen, Text darunter", () => {
    const s = G.frage200;
    for (const anders of [
      s.replace("4. No, deny tool call", "4. Yes, allow every tool"),
      s.replace(/^fleet-self\/inspect/m, "fleet-self/land"),
      s.replace("  6. No, and always deny tool 'fleet-self/inspect' (Persist to settings.json)\n", ""),
      s.replace("> 1. Yes", "  1. Yes"),
      s.trimEnd() + "\n  Der Dialog steht nicht mehr.\n",
      s.replace(/^esc to cancel/m, "? for shortcuts"),
    ]) expect(agyRueckfrageAufSchirm(anders)).toBeNull();
  });
});

describe("agyRueckfrageDialog: die Kennung bindet den einen wartenden Aufruf", () => {
  test("der Aufruf mit seinen Argumenten aus der letzten Transkriptzeile", () => {
    expect(agyWartenderAufruf(G.transkriptOverview, "fleet-self/inspect")).toEqual({ schritt: 5, argumente: { what: "overview" } });
    const d = agyRueckfrageDialog(G.frageArgumente, { id: ID, schwanz: `${G.transkriptOhneArgumente}\n${G.transkriptOverview}\n` });
    expect(d).toMatchObject({ frage: "fleet-self/inspect · Allow calling this tool?", aufruf: { werkzeug: "fleet-self/inspect", argumente: { what: "overview" } } });
  });
  test("derselbe Schirm mit einem anderen Aufruf desselben Werkzeugs hat eine andere Kennung", () => {
    const a = kennungVon(G.frageArgumente, G.transkriptOverview);
    expect(kennungVon(G.frageArgumente, G.transkriptHarnesses)).not.toBe(a);
    expect(kennungVon(G.frageArgumente, G.transkriptOhneArgumente)).not.toBe(a);
    expect(kennungVon(G.frageArgumente, G.transkriptOverview)).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });
  test("ohne gebundenes Gespräch, unlesbar, nach der Ablehnung, mit zwei Aufrufen oder einem anderen Werkzeug: keine Kennung", () => {
    const zwei = JSON.stringify({ ...JSON.parse(G.transkriptOverview), tool_calls: [...JSON.parse(G.transkriptOverview).tool_calls, ...JSON.parse(G.transkriptHarnesses).tool_calls] });
    const fremd = G.transkriptOverview.replace('"ToolName":"inspect"', '"ToolName":"land"');
    for (const g of [null, { id: ID, schwanz: null }, { id: ID, schwanz: `${G.transkriptHarnesses}\n${G.transkriptAbgelehnt}\n` },
      { id: ID, schwanz: zwei }, { id: ID, schwanz: fremd }, { id: ID, schwanz: G.transkriptOverview.slice(0, 80) }])
      expect(agyRueckfrageDialog(G.frage200, g)).toHaveProperty("ungebunden");
  });
  test("die Tasten: 1 erlaubt diesen Aufruf, 4 lehnt ihn ab — keine Wahl, die etwas speichert", () => {
    expect(AGY_RUECKFRAGE_TASTE).toEqual({ freigeben: "1", ablehnen: "4" });
  });
});
