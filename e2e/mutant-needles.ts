// EVERY MUTANT'S NEEDLE, READ IN ITS SOURCE FILE WITHOUT A BROWSER. A mutant swaps a needle (a piece of source text) for
// its mutation; a needle that left its file (a translation, a line that grew a second condition) leaves a dead mutant
// that only the nightly's mutant mode would notice. Two runs read the needles: the dom unit (e2e/dom.ts#mutantNeedlesStand)
// and the merge check's Vorprobe on the candidate's tree (ci/schnitte-vorprobe.ts, the cut „mutant needles“), because the
// merge check never runs the dom unit (ci/big-units.ts) and a branch that broke a needle landed green (Mängel 408).
//
// The families are the mutant lists of their rigs; the files are the ones the families read (the Arbeitsorte's mutants
// default to src/board.ts). Importing this file imports the rigs, and with them e2e/harness.ts: a process that loads it
// sets a test port and socket, as the Vorprobe's child does.
import { ACTIVITY_MUTANTS, ARBEITSORTE_MUTANTS, KEEP_MUTANTS, STRIP_MUTANTS } from "./slots";
import { TIMELINE_MUTANTS } from "./timeline-ui";
import { KONST_MUTANTS } from "./konstellation";
import { UEB_MUTANTS } from "./uebergabe";
import { LEISTE_MUTANTS } from "./leiste";
import { K15_START_LIVE_MUTANTS, K15_ROLLE_SATZ_MUTANTS } from "./k15-start";
import { K15_START_MUTANTS } from "./k15-start-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type GoneNeedle = { file: string; needle: string };
export type NeedleSwap = { name: string; file?: string; needle?: string; edits?: readonly (readonly [string, string])[] };
export type NeedleFamily = readonly [string, readonly NeedleSwap[], string];
export const needleFamilies = (): NeedleFamily[] => [
  ["composer keep", KEEP_MUTANTS, ""], ["arbeitsorte", ARBEITSORTE_MUTANTS, "src/board.ts"], ["strip", STRIP_MUTANTS, ""],
  ["timeline", TIMELINE_MUTANTS, ""], ["activity", ACTIVITY_MUTANTS, ""], ["konstellation", KONST_MUTANTS, ""], ["uebergabe", UEB_MUTANTS, ""],
  ["leiste", LEISTE_MUTANTS, ""], ["k15 start", K15_START_MUTANTS, ""], ["k15 start live", K15_START_LIVE_MUTANTS, ""],
  ["k15 start satz", K15_ROLLE_SATZ_MUTANTS, ""],
];
/** each needle (the leiste's: each edit) in the file its family swaps it in, under `sourceRoot`; `line` names family, mutant, file and needle */
export function readNeedles(sourceRoot: string, families: readonly NeedleFamily[] = needleFamilies()): { needles: number; gone: (GoneNeedle & { line: string })[] } {
  const sources = new Map<string, string | Error>();
  const gone: (GoneNeedle & { line: string })[] = [];
  let needles = 0;
  for (const [family, mutants, fallback] of families) {
    for (const m of mutants) {
      const file = m.file ?? fallback;
      if (!sources.has(file)) {
        try { sources.set(file, readFileSync(resolve(sourceRoot, file), "utf8")); } catch (error) { sources.set(file, error as Error); }
      }
      const source = sources.get(file)!;
      for (const needle of m.needle !== undefined ? [m.needle] : (m.edits ?? []).map((e) => e[0])) {
        needles++;
        if (source instanceof Error) gone.push({ file, needle, line: `${family} — ${m.name}: ${file} cannot be read (${source.message.slice(0, 80)})` });
        else if (!source.includes(needle)) gone.push({ file, needle, line: `${family} — ${m.name} (${file}): ${needle.slice(0, 70)}` });
      }
    }
  }
  return { needles, gone };
}
