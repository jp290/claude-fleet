// The folder picker of „Add repo“: what a person typed stays (Zeile 244), and a late answer of /api/pins cannot reach a picker the
// person already left (Zeile 249). A successful pin ends the draft; an answer for a picker that was closed and opened anew pins nothing
// and leaves the new picker standing.
import { afterEach, describe, expect, test } from "bun:test";

import { apiHalter, setzeStub } from "./k15-test-stub";
setzeStub();
const { feldUnveraendert, merkeEingabe, pfadAus } = await import("./k15-repo");
const { oeffneOrdner, pinne, setzeS } = await import("./k15-zustand");
import type { Ordner, St } from "./k15-zustand";

const shell = { root: { querySelector: () => null } } as unknown as St["shell"];
const ordner = (o: Partial<Ordner>): Ordner => ({ pfad: "~", liste: null, fehler: null, seq: 1, ...o });
const st = (o: Partial<St> = {}): St => ({
  shell, repo: null, env: undefined, plaene: new Map(), katalog: undefined, pins: [], infos: new Map(),
  repoMenu: true, ordner: null, ordnerEingabe: "", wahlZeigen: false, warnAm: 0, toastT: 0, eingang: null,
  sitz: null, ...o,
}) as unknown as St;
const pinsAntwort = { ok: true, status: 200, json: async () => ({ pins: ["/h/a"] }) } as unknown as Response;

afterEach(() => { setzeS(null); apiHalter.antwort = () => Promise.resolve(null); });

describe("ein getippter Pfad bleibt im Feld (Zeile 244)", () => {
  test("ein Schritt in den Baum behält ihn", async () => {
    const s = st({ ordner: ordner({ eingabe: "~/projekte/mein-agent" }) });
    setzeS(s);
    apiHalter.antwort = () => Promise.resolve({ ok: true, status: 200, json: async () => ({ path: "/h/sub", parent: "/h", dirs: [], repos: [], git: false }) });
    await oeffneOrdner(s, "/h/sub");
    expect(s.ordner?.eingabe).toBe("~/projekte/mein-agent");
  });
  test("nach Back steht er im wieder geöffneten Wähler", async () => {
    const s = st({ ordnerEingabe: "~/projekte/mein-agent" });
    setzeS(s);
    await oeffneOrdner(s, "~");
    expect(s.ordner?.eingabe).toBe("~/projekte/mein-agent");
  });
  test("ein Feld, das die Person selbst geleert hat, bleibt leer", async () => {
    const s = st({ ordner: ordner({ eingabe: "" }) });
    setzeS(s);
    await oeffneOrdner(s, "/h/sub");
    expect(s.ordner?.eingabe ?? "").toBe("");
  });
  // the checker's finding: the handover of the draft also records an emptied field, so the old draft does not come back
  test("Back übergibt auch ein geleertes Feld: der alte Entwurf kommt nicht wieder", async () => {
    const s = st({ ordner: ordner({ eingabe: "" }), ordnerEingabe: "abc" });
    merkeEingabe(s);
    expect(s.ordnerEingabe).toBe("");
    setzeS(s);
    await oeffneOrdner(s, "~");
    expect(s.ordner?.eingabe ?? "").toBe("");
  });
  test("Back ohne jede Eingabe lässt einen früheren Entwurf stehen", () => {
    const s = st({ ordner: ordner({}), ordnerEingabe: "abc" });
    merkeEingabe(s);
    expect(s.ordnerEingabe).toBe("abc");
  });
});

describe("eine späte Absage erreicht nur das Feld, das die Adresse so abschickte (Zeile 243)", () => {
  test("das Feld darf so stehen wie das Geschickte — auch mit ~, $HOME und einem Leerzeichen am Ende", () => {
    expect(feldUnveraendert("~/nirgends", "~/nirgends")).toBe(true);
    expect(feldUnveraendert("~/nirgends ", "~/nirgends ")).toBe(true);
    expect(feldUnveraendert("$HOME/nirgends", "$HOME/nirgends")).toBe(true);
  });
  test("wer weitertippte, bekommt die alte Absage nicht", () => {
    expect(feldUnveraendert("~/nirgendsX", "~/nirgends")).toBe(false);
    expect(feldUnveraendert("x~/nirgends", "~/nirgends")).toBe(false);
  });
  test("die Absage wird gegen das Geschickte gelesen, nicht gegen den aufgelösten Pfad", () => {
    // the resolved path would be /h/nirgends; the field still holds the raw form — the refusal must show
    expect(feldUnveraendert("~/nirgends ", "~/nirgends ")).toBe(true);
  });
});

describe("eine späte Pin-Antwort erreicht nur den Wähler, der sie erbat (Zeile 249)", () => {
  test("der neu geöffnete Wähler bleibt stehen, nichts wird gepinnt", async () => {
    const s = st({ ordner: ordner({ seq: 2 }), repoMenu: true });
    setzeS(s);
    apiHalter.antwort = () => Promise.resolve(pinsAntwort);
    await pinne(s, "/h/alt", true, undefined, 1);
    expect(s.repo).toBeNull();
    expect(s.repoMenu).toBe(true);
    expect(s.ordner?.seq).toBe(2);
  });
  test("ein Wähler, den die Person geschlossen hat, bekommt die Antwort auch nicht", async () => {
    const s = st({ ordner: null, repoMenu: false, ordnerEingabe: "~/entwurf" });
    setzeS(s);
    apiHalter.antwort = () => Promise.resolve(pinsAntwort);
    await pinne(s, "/h/alt", true, undefined, 1);
    expect(s.repo).toBeNull();
    expect(s.ordnerEingabe).toBe("~/entwurf");
  });
  test("steht der Wähler noch, pinnt die Antwort und beendet den Entwurf", async () => {
    const s = st({ ordner: ordner({ seq: 1, eingabe: "~/h/a" }), ordnerEingabe: "~/h/a" });
    setzeS(s);
    apiHalter.antwort = () => Promise.resolve(pinsAntwort);
    await pinne(s, "/h/a", true, undefined, 1);
    expect(s.repo).toBe("/h/a");
    expect(s.ordner).toBeNull();
    expect(s.repoMenu).toBe(false);
    expect(s.ordnerEingabe).toBe("");
  });
});

describe("pfadAus: was das Feld liest, ist der Ordner, den die Zeile darüber zeigt", () => {
  test("absolut, ~ und $HOME bleiben, was sie sind", () => {
    expect(pfadAus("~/a", "/h/irgendwo")).toBe("~/a");
    expect(pfadAus("/h/a", "/h/irgendwo")).toBe("/h/a");
    expect(pfadAus("$HOME/a", "/h/irgendwo")).toBe("~/a");
    expect(pfadAus("${HOME}/a", "/h/irgendwo")).toBe("~/a");
  });
  test("relativ heißt: im gezeigten Ordner, nie in Fleets eigenem", () => {
    expect(pfadAus("a", "/h/projekte")).toBe("/h/projekte/a");
    expect(pfadAus("a/../b", "/h/projekte/")).toBe("/h/projekte/a/../b");
  });
  test("ein Leerzeichen aus dem Terminal bleibt ein Leerzeichen", () => {
    expect(pfadAus("mein\\ agent", "/h")).toBe("/h/mein agent");
  });
});
