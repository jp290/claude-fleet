// WIE CLAUDE CODE `paths:` LIEST, gemessen mit `claude -p` (Prüfer Slot 7, pruefung-4.md, Mangel 208): ein Wert, den YAML nicht als Text liest, nennt keinen Pfad,
// also lädt die Regeldatei am Start. Ein Pfad in Anführung oder ein Wort bleibt „erst mit einer passenden Datei“.
import { describe, expect, test } from "bun:test";
import { nurBeiPfaden } from "./regel-pfade";

const regel = (wert: string) => `---\npaths: ${wert}\n---\n# Regel\n`;
describe("paths: ohne Text lädt am Start", () => {
  test("eine Zahl, ein Wahrheitswert und eine Abbildung laden am Start wie bei Claude Code", () => {
    for (const w of ["7", "true", "{a: b}"]) expect([w, nurBeiPfaden(regel(w))]).toEqual([w, false]);
  });
  test("ein Pfad, ein Wort und eine Liste laden erst mit einer passenden Datei", () => {
    for (const w of ['"**/*.ts"', "x", "src/7", '["**/*.ts"]']) expect([w, nurBeiPfaden(regel(w))]).toEqual([w, true]);
  });
});
