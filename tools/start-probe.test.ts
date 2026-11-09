// Die Leserprobe eines Starts nimmt genau die Teile, die das Modell als Text liest, und zählt nur Türen und Rechte, die im Start stehen.
import { describe, expect, test } from "bun:test";
import { bewerte, startTeile, startText } from "./start-probe";

const vorschau = { fassung: { teile: [
  { id: "wer", abschnitte: [{ id: "harness", quelle: "Slot.harness", text: "claude", bytes: 6 }] },
  { id: "liest", abschnitte: [{ id: "rolle", quelle: "r", text: "You build. Report with POST /api/self/mail.", bytes: 1 },
    { id: "wissen", quelle: "a", text: "Pack A", bytes: 1 }, { id: "wissen", quelle: "b", text: "Pack B", bytes: 1 },
    { id: "uebergabe", quelle: null, text: null, bytes: "unknown" }] },
  { id: "darf", abschnitte: [{ id: "darf", quelle: "Slot.rechte", text: "RIGHTS: land.branch, text.handover", bytes: 1 },
    { id: "hooks", quelle: "x", text: "Stop · true", bytes: 1 }] },
  { id: "arbeitet", abschnitte: [{ id: "arbeitet", quelle: "v", text: "Hand over: POST /api/self/succeed", bytes: 1 },
    { id: "plugins", quelle: "p", text: "figma · on", bytes: 1 }] },
] } };

describe("die Teile eines Starts", () => {
  test("Liest, die Rechte-Zeile und der Vertrag; keine Hooks, Plugins, kein Harness, kein leerer Teil; gleiche Ids nummeriert", () => {
    expect(startTeile(vorschau).map((t) => t.id)).toEqual(["rolle", "wissen#1", "wissen#2", "darf", "arbeitet"]);
    expect(startText(startTeile(vorschau), "wissen#1")).not.toContain("Pack A");
  });
  test("eine Tür zählt nur, wenn der Start sie nennt; ein Recht nur, wenn der Start es trägt", () => {
    const start = startText(startTeile(vorschau));
    const w = bewerte("1. I build one goal.\n2. POST /api/self/mail, POST /api/self/succeed, POST /api/self/vanish\n3. land.branch and seat.open; never push.", start);
    expect(w.tueren).toEqual(["/api/self/mail", "/api/self/succeed"]);
    expect(w.erfunden).toEqual(["/api/self/vanish"]);
    expect(w.rechte).toEqual(["land.branch"]);
    expect(w.wofuer).toBe("I build one goal.");
  });
});
