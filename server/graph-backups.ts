import { appendFileSync, chmodSync, lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

// THE GRAPH BACKUPS' LIFETIME (direction step 11: every kind of file has a keeper and a lifetime).
// After every land Fleet rebuilds the main checkout's graph (server.ts#rebuildMainCheckoutGraph runs
// `graphify . --code-only`), and graphify copies the graph it is about to overwrite into
// graphify-out/<YYYY-MM-DD>/ whenever the graph carries curated labels or a semantic (LLM-built)
// extraction (graphify/export.py, the backup step: one folder per day, never removed). Nobody removed
// them, so they grew by one folder per day of lands. The owner's nightly backup skips graphify-out by
// name, so these folders exist nowhere else: what goes here is gone, and the rule says which.
//
// THE RULE: in Fleet's own repository only (the caller checks), keep the newest `keep` backup
// folders (by name, which is the date), remove the older ones right after Fleet's own rebuild
// succeeded. A count and not an age, so a quiet month never empties the safety net: the newest
// states before a bad rebuild always stay. What goes are older label states; the current labels
// live in graphify-out/.graphify_labels.json and are never touched.
//
// ONLY WHAT GRAPHIFY ITSELF COPIES GOES, AND NEVER A PAID GRAPH. A folder is a backup only when its
// name is a real date, it is a directory (no symlink), and every entry in it is a regular file whose
// name is on graphify's own backup list, graph.json among them. A folder holding `.graphify_semantic_marker` is the copy of
// an LLM-built graph that `--code-only` cannot rebuild: it always stays. Anything else in a dated
// folder (a note someone put there, a subfolder) keeps the folder, is reported, and does not count
// toward `keep`. Files are unlinked one by one and the folder is removed with rmdir, so a file that
// appears between the look and the removal keeps the folder too. Every removal, a partial one
// included, is one line in graphify-out/reap.jsonl (0600), the same shape as the ledger keepers.
//
// The count is read at CALL time so a test can set it; 0 switches the keeper off, never "keep nothing".
export const GRAPH_BACKUP_KEEP_DEFAULT = 14;
export function graphBackupKeep(env: Record<string, string | undefined> = process.env): number {
  const raw = env.FLEET_GRAPH_BACKUP_KEEP;
  if (raw === undefined || raw === "") return GRAPH_BACKUP_KEEP_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// graphify/export.py#_BACKUP_ARTIFACTS, the files its backup step copies (graphifyy, read 2026-11-14)
export const GRAPHIFY_BACKUP_FILES: ReadonlySet<string> = new Set([
  "graph.json", "GRAPH_REPORT.md", ".graphify_labels.json", ".graphify_analysis.json",
  "manifest.json", ".graphify_semantic_marker", "cost.json",
]);

function isDayName(name: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(name);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export interface GraphBackupPrune {
  removed: { path: string; bytes: number }[];
  kept: number;
  refused: { path: string; why: string }[];
}

const SEMANTIC_MARKER = ".graphify_semantic_marker";

// why `dir` is not a removable backup, or "" when it is one; `bytes` is what removing it frees
function judge(dir: string): { why: string; entries: string[]; bytes: number } {
  let entries: string[];
  try { entries = readdirSync(dir); } catch (e) { return { why: `unreadable: ${(e as Error).message}`, entries: [], bytes: 0 }; }
  let bytes = 0;
  for (const name of entries) {
    let st;
    try { st = lstatSync(join(dir, name)); } catch { return { why: `${name} vanished while looking`, entries, bytes }; }
    if (!GRAPHIFY_BACKUP_FILES.has(name) || !st.isFile()) return { why: `holds ${name}, not a graphify backup file`, entries, bytes };
    if (name === SEMANTIC_MARKER) return { why: "a semantic (LLM-built) graph, not rebuildable by --code-only", entries, bytes };
    bytes += st.size;
  }
  // graphify makes the folder before it copies, so a copy that failed before graph.json was opened
  // (or a run killed in between) leaves it without a graph: no state to restore, and it must not take
  // a kept place from a real one. A graph.json torn by a failed write still counts; it costs one place.
  if (!entries.includes("graph.json")) return { why: "no graph.json, no state to restore", entries, bytes };
  return { why: "", entries, bytes };
}

function logRemoval(reapFile: string, line: Record<string, unknown>): void {
  try {
    appendFileSync(reapFile, `${JSON.stringify({ ts: Date.now(), ...line, kind: "graph-backup-prune", who: "fleet" })}\n`, { mode: 0o600 });
    chmodSync(reapFile, 0o600);
  } catch { /* the removal stands; its log line is best effort, like the ledger keepers' */ }
}

export function pruneGraphBackups(outDir: string, keep: number, reapFile = join(outDir, "reap.jsonl")): GraphBackupPrune {
  const result: GraphBackupPrune = { removed: [], kept: 0, refused: [] };
  if (keep <= 0) return result;
  let names: string[];
  try { names = readdirSync(outDir); } catch { return result; }
  const days = names.filter((n) => {
    if (!isDayName(n)) return false;
    try { return lstatSync(join(outDir, n)).isDirectory(); } catch { return false; }
  }).sort().reverse();
  for (const day of days) {
    const dir = join(outDir, day);
    const j = judge(dir);
    if (j.why) { result.refused.push({ path: dir, why: j.why }); continue; }
    if (result.kept < keep) { result.kept++; continue; }
    let freed = 0;
    try {
      for (const name of j.entries) {
        const size = lstatSync(join(dir, name)).size;
        unlinkSync(join(dir, name));
        freed += size;
      }
      rmdirSync(dir);
    } catch (e) {
      result.refused.push({ path: dir, why: `removal stopped: ${(e as Error).message}` });
      if (freed > 0) logRemoval(reapFile, { path: dir, bytes: freed, partial: true });
      continue;
    }
    result.removed.push({ path: dir, bytes: freed });
    logRemoval(reapFile, { path: dir, bytes: freed });
  }
  return result;
}
