// Stück 6, Punkt 8: die Absage des Imports nennt für eine Markdown-Datei den Weg über den Chat des Super FleetBot; für anderes bleibt sie, wie sie war.
import { describe, expect, test } from "bun:test";
import { absageKeinAgent } from "./import-absage";

describe("die Absage des Imports", () => {
  test("eine AGENTS.md oder eine andere Markdown-Datei: der Weg über den Chat des Super FleetBot", () => {
    for (const name of ["AGENTS.md", "CLAUDE.md", "notes.MD", "regeln.markdown"]) {
      const s = absageKeinAgent(name);
      expect([name, s.includes("Super FleetBot"), s.includes("chat")]).toEqual([name, true, true]);
      // the window covers the chat: a person with no Super FleetBot yet is told to start it from this menu first
      expect([name, s.includes("None running yet? Start it from this menu (Super FleetBot → Start)")]).toEqual([name, true]);
    }
  });
  test("eine Datei, die weder JSON noch Markdown ist, bekommt die alte Absage", () => {
    expect(absageKeinAgent("bild.png")).toBe("bild.png is not an agent file (no JSON).");
  });
});
