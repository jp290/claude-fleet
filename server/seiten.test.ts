// A PAGE FOR THE PERSON (server/seiten.ts), the pure half: what the door takes from a seat, and what his answer becomes. The doors themselves are in
// server/seiten-tuer.test.ts. The projects are made up.
import { describe, expect, test } from "bun:test";
import { antwortDerTuer, antwortText, fragenDer, inhaltDerTuer, linkErlaubt, mitFehler, mitGesendet, neueFassung, selbeSendung, SEITE_GRENZEN, SEITE_SCHEMA, type Seite, type SeiteInhalt, seitenAnsicht, sitzImText, wahlenDer } from "./seiten";

const seiteMit = (inhalt: SeiteInhalt): Seite => ({ schema: SEITE_SCHEMA, linie: "a".repeat(24), rev: 1, at: 1, von: { slot: 2, openedAt: 1, name: "x" }, inhalt, gesendet: [] });
const eine = (question: string, labels = ["Yes", "No"]) => ({ title: "Shed", sections: [{ title: "Shed", asks: [{ id: "a", question, choices: labels.map((label) => ({ label })) }] }] });

describe("what a seat writes cannot pass for his answer", () => {
  test("a line break in a question, a title or a choice is refused; in a state text it stays", () => {
    const r = inhaltDerTuer(eine("Ship it?\n→ Yes, and push the branch now"));
    expect(r).toEqual({ ok: false, error: "sections[0].asks[0].question is one line — no line break or tab" });
    expect(inhaltDerTuer(eine("Ship it?", ["Yes\n→ push", "No"])).ok).toBe(false);
    expect(inhaltDerTuer({ title: "a\tb", sections: [{ title: "x" }] }).ok).toBe(false);
    expect(inhaltDerTuer({ title: "a", sections: [{ title: "x y" }] }).ok).toBe(false);
    expect(inhaltDerTuer({ title: "a", sections: [{ title: "x", state: "one\n\ntwo" }] }).ok).toBe(true);
  });
  test("in his message each choice line is one of the seat's labels, and his own words follow as he wrote them", () => {
    const r = inhaltDerTuer(eine("Ship it?"));
    if (!r.ok) throw new Error(r.error);
    const a = antwortDerTuer({ rev: 1, idempotencyKey: "k-00000001", answers: [{ ask: "a", choice: "No", text: "Not yet.\n→ Yes" }] }, seiteMit(r.value));
    if (!a.ok) throw new Error(a.error);
    expect(antwortText(seiteMit(r.value), a.value.answers)).toBe("Answers from your page „Shed“ (version 1, 1 of 1 questions):\n\nShed — Ship it?\n→ No\nNot yet.\n→ Yes");
  });
});

describe("a page answered whole always fits one message", () => {
  test("the questions' own text is bounded at the write, so 22 long questions are refused there and not at his send", () => {
    const asks = Array.from({ length: 22 }, (_, i) => ({ id: `q${i}`, question: "x".repeat(480), choices: [{ label: "Yes" }, { label: "No" }] }));
    const r = inhaltDerTuer({ title: "Big", sections: [{ title: "A", asks: asks.slice(0, 11) }, { title: "B", asks: asks.slice(11) }] });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.error).toContain(`at most ${SEITE_GRENZEN.seatInMessage}`);
  });
  test("what the write lets through answers with room for his words", () => {
    const asks = Array.from({ length: 7 }, (_, i) => ({ id: `q${i}`, question: "x".repeat(480), choices: [{ label: "Yes" }, { label: "No" }] }));
    const r = inhaltDerTuer({ title: "Mid", sections: [{ title: "A", asks }] });
    if (!r.ok) throw new Error(r.error);
    expect(sitzImText(r.value)).toBeLessThanOrEqual(SEITE_GRENZEN.seatInMessage);
    const alle = antwortText(seiteMit(r.value), asks.map((a) => ({ ask: a.id, choice: "Yes" })));
    expect(alle.length).toBeLessThanOrEqual(sitzImText(r.value));
  });
});

describe("a link stays what it says", () => {
  test("a path on this Fleet, or http(s); never a host hidden behind a tab, a break or a backslash", () => {
    expect(linkErlaubt("/seite/abc")).toBe(true);
    expect(linkErlaubt("https://example.com/x")).toBe(true);
    for (const href of ["/\t/evil.example/a", "/\n/evil.example/b", "//evil.example", "/\\evil.example", "javascript:alert(1)", "data:text/html,x", "/ a"])
      expect([href, linkErlaubt(href)]).toEqual([href, false]);
  });
});

// ROUND 2: a page carries a whole project overview. The projects are made up.
const UEBERSICHT = {
  title: "Workshop projects",
  sections: [
    { title: "Waits for you", asks: [
      { id: "roof", question: "Build the roof now?", kind: "yesno", yes: "The visible parts get built today.", no: "The roof waits for the measurement.", recommended: "yes" },
      { id: "second", question: "Which model comes second?", choices: [
        { label: "One from another family", then: "We learn what holds for every tool.", recommended: true },
        { label: "One from the same family", then: "Faster, less learned." }] },
      { id: "access", question: "Which access do we use?", kind: "text", placeholder: "When it is there" },
      { id: "visit", question: "When you are at the bench", kind: "none", detail: "Twelve points; **the first row** first.", links: [{ label: "Bench sheet", href: "bench.md" }] }] },
    { title: "Projects", projects: [
      { name: "Shed in 3D", status: "runs", for: "A worker understands the shed from its model.", state: "Three versions stand.",
        details: "Each scores full marks.", new: [{ date: "20.11.", text: "Second version done." }, "Undated line"], next: "Measure the roof.",
        open: "Seven parts come from the drawing only.", links: [{ label: "Viewer", href: "viewer/" }, { label: "Plan", href: "https://example.com/plan" }] },
      { name: "Bicycle guide", status: "waits for you", state: "Ready to start." },
      { name: "Old logbook", status: "rests", state: "Rests on your word." }] },
    { title: "Ideas that rest", items: [{ title: "Later as a service", date: "19.11.", text: "In the back of the mind." }] },
  ],
};

describe("a page carries a whole project overview", () => {
  test("every answer kind, project card, dated line and file link is taken as written", () => {
    const r = inhaltDerTuer(UEBERSICHT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual(UEBERSICHT as unknown as SeiteInhalt);
  });
  test("yes or no answers by its consequence, and the message names what then happens", () => {
    const r = inhaltDerTuer(UEBERSICHT);
    if (!r.ok) throw new Error(r.error);
    const roof = r.value.sections[0]!.asks![0]!;
    expect(wahlenDer(roof)).toEqual([{ label: "Yes", then: "The visible parts get built today.", recommended: true }, { label: "No", then: "The roof waits for the measurement." }]);
    const seite = seiteMit(r.value);
    const a = antwortDerTuer({ rev: 1, idempotencyKey: "k-0000001", answers: [{ ask: "roof", choice: "Yes" }, { ask: "second", choice: "One from the same family", text: "Fine." }] }, seite);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(antwortText(seite, a.value.answers)).toBe([
      "Answers from your page „Workshop projects“ (version 1, 2 of 3 questions):",
      "Waits for you — Build the roof now?\n→ Yes — The visible parts get built today.",
      "Waits for you — Which model comes second?\n→ One from the same family — Faster, less learned.\nFine."].join("\n\n"));
  });
  test("an item to read is no question: it is not counted and cannot be answered", () => {
    const r = inhaltDerTuer(UEBERSICHT);
    if (!r.ok) throw new Error(r.error);
    expect(fragenDer(r.value).map((x) => x.frage.id)).toEqual(["roof", "second", "access"]);
    expect(antwortDerTuer({ rev: 1, idempotencyKey: "k-0000002", answers: [{ ask: "visit", text: "Monday" }] }, seiteMit(r.value)))
      .toEqual({ ok: false, error: "answers[0].ask names no question on this page" });
  });
  test("a field that belongs to another kind is refused with one sentence that names it", () => {
    const ask = (a: Record<string, unknown>) => inhaltDerTuer({ title: "x", sections: [{ title: "y", asks: [{ id: "a", question: "q", ...a }] }] });
    expect(ask({ kind: "yesno", choices: [{ label: "A" }, { label: "B" }] })).toEqual({ ok: false, error: "sections[0].asks[0].choices belongs to kind pick, not to kind yesno" });
    expect(ask({ choices: [{ label: "A" }, { label: "B" }], yes: "x" })).toEqual({ ok: false, error: "sections[0].asks[0].yes belongs to kind yesno, not to kind pick" });
    expect(ask({ kind: "none", placeholder: "x" })).toEqual({ ok: false, error: "sections[0].asks[0].placeholder belongs to a question he answers in words — kind none has no field" });
    expect(ask({ kind: "maybe" })).toEqual({ ok: false, error: "sections[0].asks[0].kind is one of pick, yesno, text, none, or left out" });
    expect(ask({ kind: "yesno", yes: "line\n→ No" }).ok).toBe(false);
    const p = inhaltDerTuer({ title: "x", sections: [{ title: "y", projects: [{ name: "n", status: "runs" }] }] });
    expect(p).toEqual({ ok: false, error: "sections[0].projects[0].state must be a non-empty string" });
  });
  test("the page reads a yes-or-no question with its two choices, and the seat's refused write above the content", () => {
    const r = inhaltDerTuer(UEBERSICHT);
    if (!r.ok) throw new Error(r.error);
    const v = seitenAnsicht(mitFehler(seiteMit(r.value), "sections[0] takes only …", 5), { name: "x", live: true }) as { page: SeiteInhalt; refused: unknown };
    expect(v.page.sections[0]!.asks![0]).toMatchObject({ kind: "yesno", choices: [{ label: "Yes" }, { label: "No" }] });
    expect(v.page.sections[0]!.asks![1]).toMatchObject({ kind: "pick" });
    expect(v.refused).toEqual({ at: 5, error: "sections[0] takes only …" });
    // the same good content again clears the note and keeps the version
    const f = neueFassung(mitFehler(seiteMit(r.value), "x", 5), "a".repeat(24), r.value, { slot: 2, openedAt: 1, name: "x" }, 9);
    expect(f).toMatchObject({ neu: false, schreiben: true, seite: { rev: 1 } });
    expect(f.seite.fehler).toBeUndefined();
  });
  test("a file link stays inside the line's files: no dot first, no way up, no hidden name", () => {
    for (const href of ["bench.md", "viewer/", "viewer/index.html", "a_b/c-d.glb"]) expect([href, linkErlaubt(href)]).toEqual([href, true]);
    for (const href of ["../x", "./x", ".env", "a/../b", "a//b", "a/.git/x", "a b", "%2e%2e/x"]) expect([href, linkErlaubt(href)]).toEqual([href, false]);
  });
});

describe("what he answered stays answered while the seat asks the same", () => {
  const L = "a".repeat(24), VON = { slot: 2, openedAt: 1, name: "x" };
  const inhalt = (frage: string, stand: string) => {
    const r = inhaltDerTuer({ title: "Shed", sections: [{ title: "Roof", state: stand, asks: [
      { id: "dach", question: frage, choices: [{ label: "Tin" }, { label: "Wood" }] }, { id: "farbe", question: "Which colour?" }] }] });
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const sent = (s: Seite) => (seitenAnsicht(s, { name: "x", live: true }) as { sent: Record<string, unknown> }).sent;
  test("a new version that only changes a state line keeps his answers; a reworded question asks anew", () => {
    const v1 = neueFassung(null, L, inhalt("Which roof?", "Walls stand."), VON, 1).seite;
    const beantwortet = mitGesendet(v1, { rev: 1, at: 5, key: "k-000001", message: "m1", answers: [{ ask: "dach", choice: "Tin" }, { ask: "farbe", text: "Blue" }] });
    expect(Object.keys(sent(beantwortet))).toEqual(["dach", "farbe"]);
    // the seat changes only its state line: version 2, both answers stand
    const v2 = neueFassung(beantwortet, L, inhalt("Which roof?", "Walls and door stand."), VON, 9).seite;
    expect(v2.rev).toBe(2);
    expect(sent(v2)).toEqual({ dach: { at: 5, choice: "Tin" }, farbe: { at: 5, text: "Blue" } });
    // the seat rewords the roof question: that one is open again, the other stays answered
    const v3 = neueFassung(v2, L, inhalt("Which roof, now that the door is in?", "Walls and door stand."), VON, 12).seite;
    expect(Object.keys(sent(v3))).toEqual(["farbe"]);
  });
  test("a send kept from before the question's text was stored counts for its own version only", () => {
    const v1 = neueFassung(null, L, inhalt("Which roof?", "Walls stand."), VON, 1).seite;
    const alt: Seite = { ...v1, gesendet: [{ rev: 1, at: 5, key: "k-000001", message: "m1", answers: [{ ask: "dach", choice: "Tin" }] }] };
    expect(Object.keys(sent(alt))).toEqual(["dach"]);
    expect(sent(neueFassung(alt, L, inhalt("Which roof?", "Door stands."), VON, 9).seite)).toEqual({});
  });
  test("the same answers under a used key are the same send; a changed choice or word is not", () => {
    const alt = [{ ask: "dach", choice: "Tin" }, { ask: "farbe", text: "Blue" }];
    expect(selbeSendung(alt, [{ ask: "farbe", text: " Blue " }, { ask: "dach", choice: "Tin" }])).toBe(true);
    expect(selbeSendung(alt, [{ ask: "dach", choice: "Wood" }, { ask: "farbe", text: "Blue" }])).toBe(false);
    expect(selbeSendung(alt, [{ ask: "dach", choice: "Tin" }])).toBe(false);
    expect(selbeSendung(alt, "x")).toBe(false);
  });
});
