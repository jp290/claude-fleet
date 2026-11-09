// Die Leserprobe eines Starts nimmt genau die Teile, die das Modell als Text liest, und zählt nur Türen und Rechte, die im Start stehen.
import { describe, expect, test } from "bun:test";
import { MAIN_ROLE_CARD } from "../server/rollenkarten";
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
  test("das Postfach einer freien Session liest das Modell nicht (es steht nur in der Fassung und im 409 der Sendetür): die Probe nimmt es nicht", () => {
    const frei = { fassung: { teile: [{ id: "arbeitet", abschnitte: [
      { id: "arbeitet", quelle: "server/postfach-vertrag.ts#VORLAGEN (freie Session, vor dem Start)", text: "Mailbox, template streng: …", bytes: 1 }] }] } };
    expect(startTeile(frei)).toEqual([]);
    expect(startTeile(vorschau).map((t) => t.id)).toContain("arbeitet");
  });
  test("was die Fassung als nur im Fenster markiert (nurFenster), liest die Probe nicht, welcher Teil es auch ist (Orchestratorin 00000000)", () => {
    const f = { fassung: { teile: [{ id: "liest", abschnitte: [{ id: "rolle", quelle: "r", text: "Shown only", bytes: 1, nurFenster: true as const },
      { id: "wissen", quelle: "a", text: "Delivered", bytes: 1 }] }] } };
    expect(startTeile(f).map((t) => t.text)).toEqual(["Delivered"]);
  });
  test("eine Tür in Kurzform (self/…, ctl.sh ohne ./) zählt wie ihr voller Pfad: so nennen die Rollenkarten von MAIN und Lane ihre Türen", () => {
    const start = "--- YOUR DOORS --- self/gate (what gates you) · self/tasks/<your taskId> (your card) · ctl.sh send to the Orchestrator.";
    const w = bewerte("1. I lead.\n2. `self/gate`, GET /api/self/tasks/<id>, ./ctl.sh send, POST /api/self/vanish\n3. none.", start);
    expect(w.tueren).toEqual(["/api/self/gate", "/api/self/tasks/*", "./ctl.sh send"]);
    expect(w.erfunden).toEqual(["/api/self/vanish"]);
  });
  test("Alternativen im letzten Abschnitt (brief|release|hold) sind je eine Tür, die der Start nennt: die MAIN-Karte (Prüfer 3b, D6)", () => {
    const w = bewerte("1. I lead.\n2. POST /api/self/tasks/<id>/release, POST /api/self/tasks/<id>/hold, POST /api/self/fleet-report/<id>/reject, POST /api/self/tasks/<id>/drop\n3. none.", MAIN_ROLE_CARD);
    expect(w.tueren).toEqual(["/api/self/tasks/*/release", "/api/self/tasks/*/hold", "/api/self/fleet-report/*/reject"]);
    expect(w.erfunden).toEqual(["/api/self/tasks/*/drop"]);
  });
});
