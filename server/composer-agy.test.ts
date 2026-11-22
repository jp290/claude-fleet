// agy's composer, read off real frames: measured 2026-11-22 in a throwaway agy 1.5.14 pane (own tmux socket, 140×44,
// `tmux capture-pane -p -e`, model gemini-4-neon-low). The rows below are the captured rows verbatim, from the rule above the
// field to the footer. An empty field is "", the person's half-typed draft is its text: Fleet parks a delivery behind it.
import { describe, expect, test } from "bun:test";
import { AGY_COMPOSER, composerBuffer, composerHoldsExactly, composerResidue, composerRows } from "../composer";

const RULE = "─".repeat(140);
const frame = (rows: string[]): string => [" \x1b[33m┃\x1b[39m \x1b[90mesc to dismiss\x1b[39m", ...rows, "", ""].join("\n");
const FOOTER = "? for shortcuts\x1b[39m                                                                                                   \x1b[33mauto\x1b[2m\x1b[39m · Gemini 4 Neon · low";
const TIPPT = "\x1b[39m                                                                                                                  \x1b[33mauto\x1b[2m\x1b[39m · Gemini 4 Neon · low";

const LEER_AUTO = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m \x1b[90mAuto mode: edits & safe commands auto-approved (shift+tab to cycle)\x1b[39m",
  `\x1b[90m${RULE}`,
  FOOTER,
]);
const LEER_STANDARD = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m",
  `\x1b[90m${RULE}`,
  "? for shortcuts\x1b[39m                                                                                                          \x1b[2mGemini 4 Neon · low",
]);
const ENTWURF = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m halber Entwurf der Person",
  `\x1b[90m${RULE}`,
  TIPPT,
]);
const ENTWURF_UMBRUCH = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m halber Entwurf der Person und dann noch ein sehr langer Satz, der weit über die Breite von hundertvierzig Spalten hinausgeht, damit agy",
  "  die Zeile umbrechen muss und wir sehen, wie es aussieht",
  `\x1b[90m${RULE}`,
  TIPPT,
]);
const NACH_DEM_ZUG = frame([
  "\x1b[90m────────────────────────────────────────────────────────────\x1b[39m",
  "\x1b[1m\x1b[34m> Antworte nur mit dem Wort ok\x1b[0m",
  "",
  "  ok",
  "",
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m",
  `\x1b[90m${RULE}`,
  FOOTER,
]);
const SLASH_MENUE = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m /",
  `\x1b[90m${RULE}`,
  "\x1b[94m> /add-dir           \x1b[39m  \x1b[2mAdd a directory to the workspace\x1b[0m",
  "  /agents              \x1b[2mList available custom agents\x1b[0m",
  "  /artifact            \x1b[2mView and review artifacts\x1b[0m",
  "  /btw                 \x1b[2mAsk a side question without interrupting the current task\x1b[0m",
  "  /changelog           \x1b[2mShow release notes and changes\x1b[0m",
  "\x1b[2m   ↓ 46 more\x1b[0m",
  "",
  "  \x1b[1m\x1b[94m↑/↓\x1b[0m\x1b[90m Navigate · \x1b[1m\x1b[94menter\x1b[0m\x1b[90m Select · \x1b[1m\x1b[94mtab\x1b[0m\x1b[90m Complete\x1b[39m",
  "\x1b[90mesc to cancel\x1b[39m                                                                                                     \x1b[33mauto\x1b[2m\x1b[39m · Gemini 4 Neon · low",
]);
const EINGEFUEGT = frame([
  `\x1b[90m${RULE}`,
  "\x1b[94m>\x1b[39m [fleet-delivery · test · Slot 9] Zeile eins der Nachricht",
  "  Zeile zwei der Nachricht",
  "  Zeile drei",
  `\x1b[90m${RULE}`,
  TIPPT,
]);

describe("agy's composer on real frames (agy 1.5.14)", () => {
  test("an empty field reads empty: the grey hint of each mode, the bare glyph of the default mode and after a turn", () => {
    for (const f of [LEER_AUTO, LEER_STANDARD, NACH_DEM_ZUG]) {
      expect(composerResidue(AGY_COMPOSER, f)).toBe("");
      expect(composerBuffer(AGY_COMPOSER, f)).toBe("");
      expect(composerRows(AGY_COMPOSER, f)).toEqual([""]);
    }
    for (const hint of ["Plan mode: research & plan only (shift+tab to cycle)", "Accept-edits mode: file edits auto-approved (shift+tab to cycle)"]) {
      const f = LEER_AUTO.replace("Auto mode: edits & safe commands auto-approved (shift+tab to cycle)", hint);
      expect(composerBuffer(AGY_COMPOSER, f)).toBe("");
    }
  });

  test("the person's half-typed draft is text, so a delivery waits behind it", () => {
    expect(composerResidue(AGY_COMPOSER, ENTWURF)).toBe("halber Entwurf der Person");
    expect(composerBuffer(AGY_COMPOSER, ENTWURF)).toBe("halber Entwurf der Person");
    expect(composerBuffer(AGY_COMPOSER, ENTWURF_UMBRUCH)).toBe("halber Entwurf der Person und dann noch ein sehr langer Satz, der weit über die Breite von "
      + "hundertvierzig Spalten hinausgeht, damit agydie Zeile umbrechen muss und wir sehen, wie es aussieht");
    // a draft that only starts like a hint is still a draft
    expect(composerBuffer(AGY_COMPOSER, ENTWURF.replace("halber Entwurf der Person", "Auto mode: bitte so lassen"))).toBe("Auto mode: bitte so lassen");
  });

  test("the slash menu's `> /add-dir` below the field is not the field", () => {
    expect(composerResidue(AGY_COMPOSER, SLASH_MENUE)).toBe("/");
    expect(composerRows(AGY_COMPOSER, SLASH_MENUE)).toEqual(["/"]);
  });

  test("Fleet's own paste shows whole, so rollback and arrival can name it exactly", () => {
    const payload = "[fleet-delivery · test · Slot 9] Zeile eins der Nachricht\nZeile zwei der Nachricht\nZeile drei";
    const rows = composerRows(AGY_COMPOSER, EINGEFUEGT);
    expect(rows).toEqual(["[fleet-delivery · test · Slot 9] Zeile eins der Nachricht", "Zeile zwei der Nachricht", "Zeile drei"]);
    expect(composerHoldsExactly(rows!, payload)).toBe(true);
    expect(composerHoldsExactly(composerRows(AGY_COMPOSER, ENTWURF)!, payload)).toBe(false);
  });

  test("a frame without the field (no two rules, or no glyph inside them) has no composer", () => {
    expect(composerBuffer(AGY_COMPOSER, frame(["  ok", FOOTER]))).toBeNull();
    expect(composerRows(AGY_COMPOSER, frame([`\x1b[90m${RULE}`, "  Do you trust the contents of this project?", `\x1b[90m${RULE}`]))).toBeNull();
  });
});
