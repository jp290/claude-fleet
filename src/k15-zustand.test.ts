// Jeder kommt rein: die Liste der Orte im Startfenster führt jeden gepinnten Ordner, auch einen ohne Git. Vorher fiel ein gepinnter Ordner, den
// /api/dirinfo nicht als Git-Repo kannte, aus der Liste, sobald ein anderer Ort gewählt war: er war gepinnt und nirgends zu finden.
// Was die Absage eines Ordners sagt (Zeile 247, 248): eine zu lange Adresse ist keine unlesbare, und ein Ordner, den Fleet nicht lesen darf,
// ist kein „not a directory“ — der existiert.
import { describe, expect, test } from "bun:test";

import { setzeStub } from "./k15-test-stub";
setzeStub();
const { repoZeilen, ordnerSatz } = await import("./k15-zustand");

const stand = (o: { repo: string | null; pins: string[]; infos: [string, unknown][] }) =>
  ({ repo: o.repo, pins: o.pins, infos: new Map(o.infos) }) as unknown as Parameters<typeof repoZeilen>[0];

describe("die Orte des Startfensters", () => {
  test("ein gepinnter Ordner ohne Git steht in der Liste, auch wenn ein anderer Ort gewählt ist", () => {
    const s = stand({ repo: "/h/projekt", pins: ["/h/projekt", "/h/notizen"], infos: [["/h/projekt", { exists: true, git: true }], ["/h/notizen", { exists: true, git: false }]] });
    expect(repoZeilen(s).map((z) => z.repo)).toEqual(["/h/projekt", "/h/notizen"]);
  });
});

describe("was eine abgelehnte Ordner-Adresse sagt (Zeile 247, 248)", () => {
  test("eine Adresse, die der Tür zu lang ist (431), sagt das — nicht, dass der Ordner unlesbar wäre", () => {
    expect(ordnerSatz(431, undefined)).toBe("That path is too long for Fleet to read.");
  });
  test("ein Ordner, den Fleet nicht lesen darf, ist kein „not a directory“: der Server sagt `cannot read`, und das Fenster übersetzt es", () => {
    expect(ordnerSatz(400, "cannot read: /h/innen-zu")).toBe("Fleet cannot read that folder.");
    expect(ordnerSatz(400, "EACCES: permission denied")).toBe("Fleet cannot read that folder.");
  });
  test("eine Datei oder eine Adresse, die es nicht gibt, bleibt „That is not a folder.“", () => {
    expect(ordnerSatz(400, "not a directory: /h/datei.txt")).toBe("That is not a folder.");
  });
  test("kein Netz, keine Antwort", () => {
    expect(ordnerSatz(undefined, undefined)).toBe("Fleet is not reachable.");
  });
});
