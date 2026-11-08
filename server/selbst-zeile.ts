// A SEAT'S SELF CREDENTIALS REACH ITS SHELL THROUGH A FILE, NEVER THROUGH A COMMAND LINE (docs/start/direction.md, step 13).
// Before, ensureSlot typed `export FLEET_SELF_TOKEN='<token>'; export FLEET_SELF_SLOT='<n>'; …` into the pane's command, and tmux and
// `$SHELL -c` keep that command as their process line for the pane's whole life (the tmux server keeps its first client's too): any
// seat running `ps` read every other seat's token, measured 7.11. as 16 live lines. Now the tokens go into a 0600 file in a 0700
// folder (server/login-umgebung.ts#writeEnvFile, the way a seat's login environment already travels), the line reads and deletes it,
// and the shell exports FLEET_SELF_TOKEN (and FLEET_STEWARD_TOKEN) exactly as before. What stays in the line is not secret: the slot,
// the address, the lane mark, and FLEET_SELF_MARK, a fingerprint of the token by which server/tmux-wacht.ts and watchdog.sh still
// recognise Fleet's own seats in the process table and tell a current seat from a stale one.
// A PANE NEVER STANDS WITHOUT ITS TOKEN (check of piece 1, D2): the line clears any inherited token, reads the file and, when no token
// came of it (a file gone before a late pane started: a new-session timeout, the timer, a boot sweep), leaves a marker and exits before
// the agent starts. The pane goes away, Fleet's heal (every 2 s) starts it again with a new file, and the next start books the marker
// as `self_token_missing` in the audit trail the board shows (takeMissing). A boot sweeps every token file the server before it wrote.
// A CAUSE THAT PERSISTS ENDS IN A STATE, NOT A LOOP (check of piece 2, F1): after TOKEN_MISS_LIMIT starts in a row without the token,
// the heal stops starting the occupant, books `self_token_stopped` once, and the board says that its token does not reach the pane
// (tokenMissStep). A new open is a new occupant and starts fresh; a restart or a wake is the person's own act and starts again too.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { removeEnvFile, writeEnvFile } from "./login-umgebung";

/** the token's fingerprint in a seat's line: it names the token and opens no door (auth.ts compares the token itself). Pure. */
export const seatMark = (token: string): string => createHash("sha256").update(`fleet-seat-mark\0${token}`).digest("hex").slice(0, 24);

const PREFIX = "self-", MISSING = "missing-";
const quote = (v: string): string => `'${v.replaceAll("'", "'\\''")}'`;
const missingFile = (dir: string, slot: number, openedAt: number): string => join(dir, `${MISSING}${slot}-${openedAt}`);
/** Writes the seat's token file and returns the line that reads it, deletes it and exports the rest; `file` for cleanup. */
export function selfExport(o: { dir: string; slot: number; openedAt: number; token: string; url: string; lane: boolean; stewardToken: string | null }):
  { file: string; line: string } {
  const { file } = writeEnvFile(o.dir, `${PREFIX}${o.slot}-${o.openedAt}-${randomBytes(4).toString("hex")}`,
    { FLEET_SELF_TOKEN: o.token, ...(o.stewardToken ? { FLEET_STEWARD_TOKEN: o.stewardToken } : {}) });
  const f = quote(file);
  // THE LINE NEEDS A POSIX SHELL (sh, bash, zsh, dash): `$SHELL -c` runs it, and `[ … ]`, `{ …; }` and `${VAR-}` are POSIX. Under a
  // non-POSIX $SHELL (fish, nu) it fails on every start, which is the likeliest cause that persists: tokenMissStep stops it then.
  return { file, line: `unset FLEET_SELF_TOKEN FLEET_STEWARD_TOKEN; [ -r ${f} ] && . ${f}; rm -f ${f}; `
    + `[ -n "\${FLEET_SELF_TOKEN-}" ] || { : > ${quote(missingFile(o.dir, o.slot, o.openedAt))}; `
    + `echo 'Fleet: this pane started without its self token; Fleet starts it again.' >&2; exit 1; }; `
    + `export FLEET_SELF_MARK='${seatMark(o.token)}'; export FLEET_SELF_SLOT='${o.slot}'; `
    + `export FLEET_SELF_URL='${o.url}'; ${o.lane ? "export FLEET_SELF_LANE='1'; " : ""}` };
}

/** Whether a pane of this occupant started without its token since the last look; the marker goes with the answer. */
export function takeMissing(dir: string, slot: number, openedAt: number): boolean {
  const m = missingFile(dir, slot, openedAt);
  if (!existsSync(m)) return false;
  rmSync(m, { force: true });
  return true;
}

/** How many starts in a row may leave a pane without its token before the heal stops: about ten seconds at its 2 s tick. */
export const TOKEN_MISS_LIMIT = 5;
/** One slot's starts without the token, for the occupant `openedAt`; `stoppedAt` once the heal stopped starting it. In memory: after a
 * Fleet restart the heal tries TOKEN_MISS_LIMIT starts again, which a person who restarted Fleet has asked for. */
export interface TokenMiss { openedAt: number; misses: number; stoppedAt: number | null }
/** One start's step: `missed` = the last pane left its marker (takeMissing). "start" = no miss (the count goes), "missing" = start again
 * and book the miss, "stop" = the limit is reached: start nothing, book the stop. Mutates `m`. */
export function tokenMissStep(m: Map<number, TokenMiss>, slot: number, openedAt: number, missed: boolean, now = Date.now()): "start" | "missing" | "stop" {
  if (!missed) { m.delete(slot); return "start"; }
  const e = m.get(slot)?.openedAt === openedAt ? m.get(slot)! : { openedAt, misses: 0, stoppedAt: null };
  e.misses++;
  if (e.misses >= TOKEN_MISS_LIMIT) e.stoppedAt ??= now;
  m.set(slot, e);
  return e.stoppedAt === null ? "missing" : "stop";
}
/** When the heal stopped starting this occupant, or null. Pure. */
export const tokenStoppedAt = (m: Map<number, TokenMiss>, slot: number, openedAt: number): number | null => {
  const e = m.get(slot);
  return e && e.openedAt === openedAt ? e.stoppedAt : null;
};

/** Token files a pane never read: removed when older than `ms` (0 at boot: no pane of this process waits for one yet), and markers
 * a day old, whose occupant is long gone. Returns how many token files went. */
export function sweepSelfFiles(dir: string, ms: number, now = Date.now()): number {
  let n = 0;
  let names: string[];
  try { names = readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    const file = join(dir, name);
    try {
      if (name.startsWith(PREFIX) && name.endsWith(".env")) { if (ms <= 0 || now - statSync(file).mtimeMs >= ms) { removeEnvFile(file); n++; } }
      else if (name.startsWith(MISSING) && now - statSync(file).mtimeMs >= 86_400_000) rmSync(file, { force: true });
    } catch { /* gone meanwhile */ }
  }
  return n;
}

// the line since step 13, and the line before it, which seats started earlier still carry until their pane is rebuilt
const MARK_LINE = /FLEET_SELF_MARK='([0-9a-f]{24})';\s*export FLEET_SELF_SLOT='(\d+)'/;
const TOKEN_LINE = /FLEET_SELF_TOKEN='([^'\s]+)';\s*export FLEET_SELF_SLOT='(\d+)'/;
/** The seat a process line names, as slot and token fingerprint, or null. Pure; the line is read, never kept. */
export function seatOfLine(args: string): { slot: string; mark: string } | null {
  const m = MARK_LINE.exec(args);
  if (m) return { slot: m[2]!, mark: m[1]! };
  const t = TOKEN_LINE.exec(args);
  return t ? { slot: t[2]!, mark: seatMark(t[1]!) } : null;
}
