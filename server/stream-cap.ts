import { statSync } from "node:fs";
import { pruneFileTail } from "./persist";

// THE SESSION STREAM'S LIFETIME (direction step 11, row 171): the pane stream
// `streams/s<slot>-<openedAt>-<hash>.raw` grows over tmux's `cat >>` without a cap — a pi seat that
// repaints on every resize inflates it without bound (server.ts#ensureSlot seeds and pipes it, only
// a new occupant starts a fresh file). The keeper sits in server.ts#poll, the same tick that reads
// the stream: once the file passes streamMax(), the pipe is closed for the cut, the oldest bytes
// fall at the next newline boundary — the same atomic tail cut the ledger archives use
// (persist.ts#pruneFileTail), so nothing here re-derives it — the pipe reopens, and the removal is
// logged as one line in streams/reap.jsonl. The readers do not re-sync by reset: the cut rebases
// every absolute stream position (poll() moves s.offset and each client's seedUntil by the removed
// bytes), so a cut is invisible to the board — the CLEAR path stays reserved for a real truncation
// (a session recreation).
//
// The cap is read at CALL time so a test can flip it; 0 switches the cap off — never "keep nothing".
export const STREAM_MAX_DEFAULT = 4 * 1024 * 1024;
export function streamMax(env: Record<string, string | undefined> = process.env): number {
  const raw = env.FLEET_STREAM_MAX_BYTES;
  if (raw === undefined || raw === "") return STREAM_MAX_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// THE CUT GOES DOWN TO A LOW WATER (Prüfung 1, D1), not to the cap itself: after a cut the file
// can grow a quarter of the cap before the next one falls. The keeper runs on the poll tick, and
// a cut to the cap itself would re-cut on nearly every tick of a producing seat — the checker
// measured 127 cuts in one 25 s window, each tick past the cap cutting exactly the bytes that had
// just arrived. 0 = off, like the cap.

export function streamLowWater(env: Record<string, string | undefined> = process.env): number {
  const cap = streamMax(env);
  return cap > 0 ? Math.floor(cap * 0.75) : 0;
}

// Cuts `file` down to at most `max` bytes (whole lines where a newline exists) and logs the
// removal to `reapFile`. Returns the bytes dropped; 0 = nothing to do or the cut was refused.
export function pruneStreamFile(file: string, max: number, reapFile: string): { removed: number } {
  if (max <= 0) return { removed: 0 };
  const before = statSync(file, { throwIfNoEntry: false });
  if (!before) return { removed: 0 };
  return { removed: pruneFileTail(file, max, reapFile, "stream-prune") };
}
