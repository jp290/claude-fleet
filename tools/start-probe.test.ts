// Die Leserprobe eines Starts nimmt genau die Teile, die das Modell als Text liest, und zählt nur Türen und Rechte, die im Start stehen.
import { describe, expect, test } from "bun:test";
import { MAIN_ROLE_CARD } from "../server/rollenkarten";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bewerte, type Fall, istBekannt, liesPaare, mitEinschueben, nummeriert, paarZeilen, startTeile, startText, widerspruchFrage } from "./start-probe";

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

describe("die Widerspruchsprobe", () => {
  const teile = startTeile(vorschau);
  const antwort = 'Here:\n```json\n{"pairs":[{"a":{"part":"rolle","line":1,"sentence":"You build."},"b":{"part":"arbeitet","line":"1","sentence":"Hand over: …"},'
    + '"about":"limit","conflict":"Building and handing over at once."},{"a":{"part":"wissen#1"},"b":{"part":"x","sentence":"y"}}]}\n```';
  test("der Leser bekommt jeden Teil mit Kopfzeile und jede Zeile mit ihrer Nummer, im Rahmen der Frage", () => {
    const d = nummeriert([{ id: "wissen#2", teil: "liest", quelle: "/pfad/pack.md\n# Pack B", text: "Zeile eins\nZeile zwei", bytes: 1 }]);
    expect(d).toBe("=== PART wissen#2 · # Pack B ===\nL1: Zeile eins\nL2: Zeile zwei");
    expect(widerspruchFrage(d)).toContain(`\n${d}\n`);
  });
  test("Paare kommen aus dem JSON der Antwort, auch im Codeblock; eine Stelle ohne Teil oder Satz fällt weg; eine Zeile als Text zählt", () => {
    const { paare, fehler } = liesPaare(antwort);
    expect(fehler).toBeNull();
    expect(paare).toEqual([{ a: { part: "rolle", line: 1, sentence: "You build." }, b: { part: "arbeitet", line: 1, sentence: "Hand over: …" },
      about: "limit", conflict: "Building and handing over at once." }]);
    expect(liesPaare("I found none.").fehler).toBe("keine JSON-Antwort");
    expect(liesPaare('{"pairs":[]}')).toEqual({ paare: [], fehler: null });
  });
  test("das bekannte Paar zählt über den zitierten Satz oder die Zeile, auf die er zeigt, in beiden Richtungen", () => {
    const [p] = liesPaare(antwort).paare;
    expect(istBekannt(p!, [["build"], ["succeed"]], teile)).toBe(true);
    expect(istBekannt(p!, [["succeed"], ["you build"]], teile)).toBe(true);
    expect(istBekannt(p!, [["build"], ["vanish"]], teile)).toBe(false);
  });
  test("die Ausgabe: Kopfzeile mit Zahl, Treffer und weiteren Paaren, je Paar Stellen und Wortlaut", () => {
    const paare = liesPaare(antwort).paare;
    expect(paarZeilen("widerspruch-1", paare, (p) => istBekannt(p, [["build"], ["succeed"]], teile))).toEqual([
      "widerspruch-1: 1 Paare · bekanntes Paar: gefunden (Nr. 1) · weitere 0",
      "  1. rolle L1 ⟷ arbeitet L1 · limit · BEKANNT · Building and handing over at once.",
      "     A: „You build.“", "     B: „Hand over: …“"]);
    expect(paarZeilen("widerspruch-2", [], () => false)[0]).toBe("widerspruch-2: 0 Paare · bekanntes Paar: FEHLT · weitere 0");
    expect(paarZeilen("widerspruch-3", paare, null)[0]).toBe("widerspruch-3: 1 Paare");
    expect(paarZeilen("widerspruch-4", [], null, "keine JSON-Antwort")).toEqual(["widerspruch-4: FEHLER keine JSON-Antwort"]);
  });
  // the cases lie only in the owner's own checkout (tools/widerspruch-faelle/README.md)
  test.skipIf(!existsSync(join(import.meta.dir, "widerspruch-faelle", "fall-16.json")))("jeder Fall setzt seine beiden Sätze in die Basis, und ein Einschub, der seine Stelle nicht findet, wirft", () => {
    const ordner = join(import.meta.dir, "widerspruch-faelle");
    for (const n of [16, 17, 18]) {
      const fall = JSON.parse(readFileSync(join(ordner, `fall-${n}.json`), "utf8")) as Fall;
      const text = startText(startTeile(mitEinschueben(JSON.parse(readFileSync(join(ordner, fall.basis), "utf8")), fall.einschuebe))).toLowerCase();
      for (const seite of fall.bekannt) expect(seite.some((w) => text.includes(w.toLowerCase()))).toBe(true);
    }
    expect(() => mitEinschueben(vorschau.fassung, [{ ersetze: { in: "a", alt: "fehlt", neu: "x" } }])).toThrow("steht nicht");
    expect(() => mitEinschueben(vorschau.fassung, [{ neu: { nach: "keine", id: "w", quelle: "q", text: "t" } }])).toThrow("kein Teil");
  });
});
