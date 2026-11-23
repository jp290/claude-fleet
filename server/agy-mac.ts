// GOOGLE'S agy ON THE MAC, WITHOUT FLEET'S FENCE (owner 2026-11-20, through the orchestrator: Neon runs on the Mac without a
// fence). The person's own agy runs in the pane with the person's own state (~/.gemini, the token in the login keychain), so
// Fleet copies no token and writes nothing into that state. Only the person's own door, a Claude seat in auto or bypass and an
// agy seat start it (server/kind-weite.ts#kindNieWeiter, #agyMacOhneEngereWahl), no lane; on Linux agy keeps its bwrap fence (server.ts#AGY_HARNESS). Pure: it returns shell words.
//
// MEASURED 2026-11-20 on the Mac (agy 1.5.13, own tmux socket, model gemini-4-neon-low):
//   - FLEET'S START: `--add-dir <folder>` makes agy read the GEMINI.md in that folder as a rule (a sentinel came back; without
//     the flag it did not). agy cuts every rule file at 24 000 bytes (a 47 KB file lost its last line, documented in agy's
//     own agy-customizations skill), and Fleet's starts are often 35–56 KB. So the start is cut at line boundaries into parts
//     of at most AGY_START_TEIL_BYTES, one folder per part (NNN/GEMINI.md, in order up to 999 parts), each named by its own `--add-dir`: both halves of
//     the 47 KB file came back. `.agents/rules/*.md` in such a folder is NOT read. The parts live in a folder named after the
//     start file (which is named after its content's hash, server.ts#startDateiPfad), built beside its name and moved into
//     place, so a second seat with the same start never sees a half-written folder and never rewrites a folder in use.
//   - TRUST: `--settings '{"trustedWorkspaces":[<cwd>]}'` skips agy's "Do you trust the contents of this project?" for the
//     working folder; without it the question came. agy saves --settings nowhere (the person's settings.json kept its list).
//   - RESUME: `--continue` resumes the latest conversation OF THIS WORKING FOLDER (a folder A, then a folder B, then
//     `--continue` in A answered A's word), so a seat's restart continues its own folder's conversation.
//   - AGY_CLI_HIDE_ACCOUNT_INFO=1 keeps the person's login e-mail off the pane's header, which the board and the phone show.
//   - ONE agy SEAT PER FOLDER: `--continue` takes the folder's latest conversation, so a second seat in the same folder would
//     resume the first one's on its restart. The pane's outer shell holds an exclusive lock on `<agentDir>/locks/<slug>.lock`
//     on fd 9 until agy has ended (macOS has no flock(1): perl's flock on the shell's own fd 9, which stays with the shell's
//     open file when perl exits); a second seat starts no agy and says why. fd 9 is closed for agy itself.
//   - PERMISSIONS: no --dangerously-skip-permissions. agy's own default mode ("auto: edits & safe commands auto-approved")
//     stays, as in the person's own terminal; while agy asks, its footer is not `? for shortcuts`, so no delivery pastes into
//     the question (server.ts#AGY_HARNESS readiness).
import { agyIdOk } from "./agy-gespraech";

export const AGY_START_TEIL_BYTES = 22_000;

export const AGY_LOCK_DARWIN = `/usr/bin/perl -MFcntl=:flock -e 'open(F, ">&=9") && flock(F, LOCK_EX | LOCK_NB) || exit 1'`;
const BUSY = "agy: another agy seat runs in this folder and holds its conversation - agy not started. This pane is a plain shell.";
const LOCK_FAILED = "agy: could not take the folder lock for agy - agy not started. This pane is a plain shell.";
const START_FAILED = "agy: Fleet could not prepare this seat start for agy - agy not started. This pane is a plain shell.";
const NOT_INSTALLED = "agy: agy is not installed on this Mac (no agy on PATH) - agy not started. This pane is a plain shell.";

/** the shell words that cut a start file into its rule folders and name each with `--add-dir` (in "$@") */
export function agyStartTeileWorte(startDatei: string, startRoot: string, quote: (v: string) => string, shell: string): string {
  const name = startDatei.slice(startDatei.lastIndexOf("/") + 1).replace(/\.md$/, "");
  const ziel = quote(`${startRoot}/${name}`);
  // awk counts bytes under LC_ALL=C; a single line longer than a part stays whole in its own part, where agy cuts it at
  // 24 000 bytes without a word (no line of Fleet's start comes near that)
  const awk = `LC_ALL=C awk -v d="$fleet_agy_neu" -v max=${AGY_START_TEIL_BYTES} `
    + `'BEGIN { n = 0; b = max } { l = length($0) + 1; if (b > 0 && b + l > max) { n++; b = 0; f = sprintf("%s/%03d.md", d, n) } print > f; b += l }'`;
  // built in a subshell (its `exit` ends only the build, never the pane's shell), owner-only, then moved into place whole
  return `fleet_agy_start=${ziel}; `
    + `if [ ! -d "$fleet_agy_start" ]; then fleet_agy_neu="$fleet_agy_start.neu.$$"; rm -rf "$fleet_agy_neu"; `
    + `if (umask 077; mkdir -p "$fleet_agy_neu" && ${awk} < ${quote(startDatei)} `
    + `&& for f in "$fleet_agy_neu"/*.md; do t="\${f%.md}"; mkdir "$t" && mv "$f" "$t/GEMINI.md" || exit 1; done) `
    // if another seat's build landed first, macOS mv moves this copy INTO the finished folder: that copy goes again
    + `&& mv "$fleet_agy_neu" "$fleet_agy_start" 2>/dev/null; then rm -rf "$fleet_agy_start/\${fleet_agy_neu##*/}"; else rm -rf "$fleet_agy_neu"; fi; fi; `
    // a seat whose start did not arrive starts no agy: an agent without its start would look like one that has it
    + `if [ ! -d "$fleet_agy_start" ]; then printf '%s\\n' '${START_FAILED}'; exec 9>&-; exec ${shell}; fi; `
    + `set --; for p in "$fleet_agy_start"/*/; do if [ -f "$p/GEMINI.md" ]; then set -- "$@" --add-dir "\${p%/}"; fi; done; `;
}

/** the whole pane line of an agy seat on the Mac; realCwd is SPAWN_PATH_RE-safe (the caller refuses any other).
 *  With a PINNED conversation id (the measured UUID form — anything else never reaches this line, it would
 *  stand quoted in it) the restart takes `--conversation <id>` — its own conversation, never whatever
 *  else became the folder's latest (all agy runs share the person's ~/.gemini); nothing pinned stays
 *  `--continue`, as measured. */
export function agyMacZeile(o: { model: string; resume: boolean; sessionId?: string | null; realCwd: string; startDatei: string | null; startRoot: string;
  lockFile: string; pathExport: string; shell: string; quote: (v: string) => string }): string {
  const settings = JSON.stringify({ trustedWorkspaces: [o.realCwd] });
  const stop = (line: string): string => `{ printf '%s\\n' '${line}'; exec 9>&-; exec ${o.shell}; }`;
  const guard = `if ! command -v agy >/dev/null 2>&1; then printf '%s\\n' '${NOT_INSTALLED}'; exec ${o.shell}; fi; `;
  const lockDir = o.lockFile.slice(0, o.lockFile.lastIndexOf("/"));
  const lock = `{ (umask 077; mkdir -p ${o.quote(lockDir)}) && exec 9>>${o.quote(o.lockFile)}; } || ${stop(LOCK_FAILED)}; `
    + `${AGY_LOCK_DARWIN} || ${stop(BUSY)}; `;
  const start = o.startDatei ? agyStartTeileWorte(o.startDatei, o.startRoot, o.quote, o.shell) : "set --; ";
  const weiter = o.resume ? (o.sessionId && agyIdOk(o.sessionId) ? ` --conversation '${o.sessionId}'` : " --continue") : "";
  return `${o.pathExport}${guard}${lock}${start}AGY_CLI_HIDE_ACCOUNT_INFO=1 agy --model '${o.model}' --settings '${settings}' "$@"`
    + `${weiter} 9>&-; exec 9>&-; exec ${o.shell}`;
}
