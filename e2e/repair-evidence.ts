// WHAT A RED NEEDLE PROBE NAMES, IN ONE LINE THE AUDIT ROW KEEPS (ci/repair-proof.ts reads it).
//
// The needle probe (e2e/dom.ts#mutantNeedlesStand) is red when a mutant's needle no longer stands in its source
// file. A repair is then honest only if every needle the red run named as gone stands again in the candidate's
// tree: touching the file proves nothing (a comment edit touches it too). So the run itself writes, as one JSON
// line after its verdict, the pairs [file, needle] it found gone, with the count it found. The merge check reads
// that line back out of the audit row and re-reads each needle in the trees, without a browser.
//
// WHY ITS OWN LINE: a FAIL line carries at most 70 characters of each needle and is often not in the row at all
// (a 4-shard row keeps 40 lines per shard and 4 KB in all). server/proc.ts#retainSection keeps the lines that start
// with EVIDENCE_PREFIX first, inside half of its budget; EVIDENCE_MAX keeps one line under that. A check's detail can
// never start such a line: e2e/harness.ts#check writes every detail through withoutEvidence.
//
// No imports: this file rides into every suite instance with the runner (e2e-stage.sh#_stage_closure).
export const EVIDENCE_PREFIX = "repair-evidence ";
/** the longest line the run writes, in UTF-8 bytes, inside half of a row's 4 KB (server/proc.ts#retainSection); a
 * longer list is cut, and `gone` still says how many there were */
export const EVIDENCE_MAX = 1800;
const bytes = (s: string): number => new TextEncoder().encode(s).length;

export interface NeedleEvidence {
  /** the exact name of the red check, as it stands in the row's `fails` */
  check: string;
  /** how many distinct [file, needle] pairs the run found gone */
  gone: number;
  /** the pairs themselves, whole; fewer than `gone` means the list was cut */
  needles: [string, string][];
}

export function evidenceLine(check: string, gone: readonly { file: string; needle: string }[]): string {
  const seen = new Set<string>();
  const pairs: [string, string][] = [];
  for (const g of gone) {
    const key = JSON.stringify([g.file, g.needle]);
    if (!seen.has(key)) { seen.add(key); pairs.push([g.file, g.needle]); }
  }
  const line = (needles: [string, string][]): string =>
    `${EVIDENCE_PREFIX}${JSON.stringify({ check, gone: pairs.length, needles } satisfies NeedleEvidence)}`;
  let kept = pairs;
  while (kept.length && bytes(line(kept)) > EVIDENCE_MAX) kept = kept.slice(0, -1);
  return line(kept);
}

// every evidence line of a text, as the run wrote it; a line that is not exactly that shape is no evidence
export function evidenceOf(text: string): NeedleEvidence[] {
  const out: NeedleEvidence[] = [];
  for (const l of text.split("\n")) {
    if (!l.startsWith(EVIDENCE_PREFIX)) continue;
    try {
      const o = JSON.parse(l.slice(EVIDENCE_PREFIX.length)) as Partial<NeedleEvidence>;
      if (!o || typeof o.check !== "string" || !Number.isSafeInteger(o.gone) || !Array.isArray(o.needles)) continue;
      const needles = o.needles.filter((p): p is [string, string] =>
        Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string" && p[0] !== "" && p[1] !== "");
      if (needles.length !== o.needles.length) continue;
      out.push({ check: o.check, gone: o.gone!, needles });
    } catch { /* not the run's line */ }
  }
  return out;
}

// a check's detail as its result line carries it: a detail that holds a newline could otherwise start a line of its
// own that reads as the run's evidence
const AT_LINE_START = new RegExp(`^${EVIDENCE_PREFIX}`, "gm");
export const withoutEvidence = (text: string): string => text.replace(AT_LINE_START, ` ${EVIDENCE_PREFIX}`);
