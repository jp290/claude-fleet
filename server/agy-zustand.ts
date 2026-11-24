// THE SEAT'S OWN agy STATE, made ready by the pane's OUTER shell after the fence's self-test and before agy starts inside it
// (server.ts#AGY_HARNESS through server.ts#piFencedBwrapLine's `prepare`). Pure: it returns shell words and touches no disk, so
// building a line for a hash or a look leaves the disk as it was. The caller hands only SPAWN_PATH_RE-safe paths (it refuses a
// cwd that is not, server.ts#AGY_HARNESS); the start file alone is quoted, by the caller's quote function.
//
// THE STATE FOLDER IS THE SEAT'S TO WRITE (a read-write bind in its fence), so the outer shell, which runs unfenced, never
// trusts what lies in it: the folder itself is Fleet's (its parent is closed in the fence), but every child may be a symlink the
// seat planted to a file of the person. So a directory that is a link is removed (the link, not its target) and made anew, and
// every file is written into a fresh temp file beside it, a link in its place is removed (the link, not its target), a directory
// in its place refuses the start, and the temp file is renamed over the name. This holds only while no agy runs in that state, so:
//   - THE LOCK: one live agy seat per folder state. The outer shell holds `flock` on `<agentDir>/locks/<slug>.lock` (a folder
//     the fence does not open) on fd 9 from before the first write until agy has ended; a second seat in the same folder starts
//     no agy and says why. fd 9 is closed for agy itself (`AGY_FD_CLOSE` on its command), for the egress proxy and for the shell
//     after it, so only the pane's outer shell decides the lock.
// What it writes:
//   - the token: copied from the person's file when the seat's copy is missing, a link, or older (agy may refresh its own copy;
//     a newer one of his replaces it), owner-only. Inside the fence the person's file stays closed (the fence masks keyFile).
//   - antigravity-cli/settings.json: `trustedWorkspaces` names exactly the cwd, so agy's own trust question ("Do you trust the
//     contents of this project?", "Yes, I trust this folder" preselected: a paste+Enter would answer it) never comes, and
//     `colorScheme`, so the first-run picker does not either. Written on every start. It is agy's file IN THE SEAT'S OWN STATE
//     (HOME inside the fence), never the person's ~/.gemini and never a Claude settings file (e2e/pins.ts names this exception).
//   - cache/onboarding.json: the first-run flags, written once (without them the colour picker opens before any composer).
//   - config/mcp_config.json: the fleet-self MCP server (server/selbst-mcp.ts, measured at `agy mcp add`), when the caller
//     hands a json; no json (the kindsitz cut, or a line the start cannot carry) takes the file away, so a cut successor does
//     not start with a predecessor's server. The paths in it are all the value; the token rides the seat's environment.
//     TAKING IT AWAY FOLLOWS NO LINK (Prüfer zu fleet-self als MCP): a seat may plant `.gemini/config` as a link to a folder
//     of the person — the rm runs in the UNFENCED outer shell, so it first takes a link at the config component itself (the
//     link, never its target, like fleet_agy_dir) and only then the file inside a real directory. `rm -f` never follows a
//     symlink at the last component; the traversal risk is the directory, and it is removed first.
//   - THE START, IN PARTS (Mängel 397, both platforms): agy cuts every rule file at 24 000 bytes, and Fleet's starts are often
//     35–56 KB, so the whole start in the one `${stateDir}/.gemini/GEMINI.md` lost everything after 24 KB (measured on the Mac
//     20.11.: a 47 KB GEMINI.md lost its last line; agy's own agy-customizations skill names the cap). `agyStartTeileWorte`
//     cuts the start at line boundaries into parts of at most AGY_START_TEIL_BYTES and names each part folder with its own
//     `--add-dir` (the caller's command carries `"$@"`), and NO GEMINI.md is written: the old whole-file start of a seat from
//     before the split goes, or agy would read a cut head beside the whole parts. The parts live in FLEET'S OWN start root
//     (server.ts#AGY_START_ROOT, named after the start file's content hash), not in the seat-writable state: a seat could shape
//     a link or a folder there, and the fence must not read a wider opening for it — the agent dir the parts live under is the
//     one throwaway overlay the fence already shows (server/pi-zai-fence.ts (B)), so the fence allows nothing new. No start
//     file: no parts, and an old parts folder of the same name stays — it is named after the (absent) start's hash, so no live
//     seat reads it.
export const AGY_FD_CLOSE = "9>&-";

// agy cuts every rule file at 24 000 bytes (agy-customizations); the parts stay under it with room for the folder overhead.
export const AGY_START_TEIL_BYTES = 22_000;

const START_FAILED = "agy: Fleet could not prepare this seat start for agy - agy not started. This pane is a plain shell.";

/** the shell words that cut a start file into its rule folders and name each with `--add-dir` (in "$@"); shared by the Mac
 *  line (server/agy-mac.ts#agyMacZeile) and the Linux state (agyZustandWorte below). Runs on sh and zsh alike. */
export function agyStartTeileWorte(startDatei: string, startRoot: string, quote: (v: string) => string, shell: string): string {
  const name = startDatei.slice(startDatei.lastIndexOf("/") + 1).replace(/\.md$/, "");
  const ziel = quote(`${startRoot}/${name}`);
  // awk counts bytes under LC_ALL=C. A single line longer than a part is HARD-SPLIT at a character boundary (round 2, (a):
  // agy cuts a rule file over 24 000 bytes without a word, so a silent cut here would lose text): the cut backs out of UTF-8
  // continuation bytes (\200–\277, octal, portable in every awk). The backoff is CAPPED AT 3 STEPS (round 3, (b)): a valid
  // sequence is at most 4 bytes, so 3 backs always reach its lead byte and both parts stay valid UTF-8; on INVALID bytes
  // (continuations with no lead byte) nobody can cut validly, so the capped loop ends the part there instead of backing off
  // per byte through the whole line — take never goes below 1, the remainder always shrinks, and the build ends instead of
  // hanging. The remainder's part stays open for the lines after it, so a split leaves no 1-byte part behind. No line of
  // Fleet's own packs comes near 22 000 bytes, but a pack the person wrote could.
  const awk = `LC_ALL=C awk -v d="$fleet_agy_neu" -v max=${AGY_START_TEIL_BYTES} `
    + `'BEGIN { n = 0; b = max } `
    + `{ l = length($0) + 1; `
    + `if (l <= max) { if (b > 0 && b + l > max) { n++; b = 0; f = sprintf("%s/%03d.md", d, n) } print > f; b += l; next } `
    + `rest = $0 "\\n"; `
    + `while (rest != "") { `
    + `free = max - b; `
    + `if (free <= 3 && length(rest) > free) { n++; b = 0; f = sprintf("%s/%03d.md", d, n); free = max } `
    + `take = length(rest) < free ? length(rest) : free; `
    + `back = 0; `
    + `while (back < 3 && take > 1 && take < length(rest) && substr(rest, take + 1, 1) >= "\\200" && substr(rest, take + 1, 1) <= "\\277") { take--; back++ } `
    + `printf "%s", substr(rest, 1, take) > f; b += take; rest = substr(rest, take + 1) } }'`;
  // built in a subshell (its `exit` ends only the build, never the pane's shell), owner-only, then moved into place whole
  // a folder without its first part is not a start (an empty hash folder would hand agy 0 bytes without a word): it goes
  return `fleet_agy_start=${ziel}; `
    + `if [ -d "$fleet_agy_start" ] && [ ! -f "$fleet_agy_start/001/GEMINI.md" ]; then rm -rf "$fleet_agy_start"; fi; `
    + `if [ ! -d "$fleet_agy_start" ]; then fleet_agy_neu="$fleet_agy_start.neu.$$"; rm -rf "$fleet_agy_neu"; `
    + `if (umask 077; mkdir -p "$fleet_agy_neu" && ${awk} < ${quote(startDatei)} `
    + `&& for f in "$fleet_agy_neu"/*.md; do t="\${f%.md}"; mkdir "$t" && mv "$f" "$t/GEMINI.md" || exit 1; done) `
    // if another seat's build landed first, mv moves this copy INTO the finished folder: that copy goes again
    + `&& mv "$fleet_agy_neu" "$fleet_agy_start" 2>/dev/null; then rm -rf "$fleet_agy_start/\${fleet_agy_neu##*/}"; else rm -rf "$fleet_agy_neu"; fi; fi; `
    // a seat whose start did not arrive starts no agy: an agent without its start would look like one that has it
    + `if [ ! -f "$fleet_agy_start/001/GEMINI.md" ]; then printf '%s\\n' '${START_FAILED}'; exec 9>&-; exec ${shell}; fi; `
    + `set --; for p in "$fleet_agy_start"/*/; do if [ -f "$p/GEMINI.md" ]; then set -- "$@" --add-dir "\${p%/}"; fi; done; `;
}

export function agyZustandWorte(o: { stateDir: string; lockFile: string; tokenFile: string; realCwd: string; startDatei: string | null;
  startRoot: string; quote: (v: string) => string; busy: string; failed: string; shell: string;
  mcp: { file: string; json: string | null } }): string {
  const g = `${o.stateDir}/.gemini`, a = `${g}/antigravity-cli`, c = `${a}/cache`, tok = `${a}/antigravity-oauth-token`;
  const settingsFile = `${g}/antigravity-cli/settings.json`;
  const settings = JSON.stringify({ colorScheme: "dark", trustedWorkspaces: [o.realCwd] });
  const onboarding = JSON.stringify({ consumerOnboardingComplete: true, enterpriseOnboardingComplete: false, onboardingComplete: true });
  const lockDir = o.lockFile.slice(0, o.lockFile.lastIndexOf("/"));
  const stop = (line: string): string => `{ printf '%s\\n' '${line}'; exec ${o.shell} ${AGY_FD_CLOSE}; }`;
  return `{ (umask 077; mkdir -p '${lockDir}') && exec 9>>'${o.lockFile}'; } || ${stop(o.failed)}; `
    + `flock -n 9 || ${stop(o.busy)}; `
    // a directory: never a link, made when missing; a file: written beside itself, then renamed over its name
    + `fleet_agy_dir() { { [ ! -L "$1" ] || rm -f "$1"; } && mkdir -p "$1" && [ ! -L "$1" ]; }; `
    + `fleet_agy_put() { rm -f "$1.fleet-neu" && cat > "$1.fleet-neu" && { [ ! -L "$1" ] || rm -f "$1"; } && [ ! -d "$1" ] && mv -f "$1.fleet-neu" "$1"; }; `
    + `{ fleet_agy_dir '${g}' && fleet_agy_dir '${a}' && fleet_agy_dir '${c}' `
    + `&& { { [ ! -L '${tok}' ] && [ -s '${tok}' ] && [ ! '${o.tokenFile}' -nt '${tok}' ]; } || (umask 077; fleet_agy_put '${tok}' < '${o.tokenFile}'); } `
    + `&& printf '%s\\n' '${settings}' | fleet_agy_put '${settingsFile}' `
    + `&& { { [ -f '${c}/onboarding.json' ] && [ ! -L '${c}/onboarding.json' ]; } || printf '%s\\n' '${onboarding}' | fleet_agy_put '${c}/onboarding.json'; } `
    + `&& ${o.mcp.json !== null ? `fleet_agy_dir '${g}/config' && (umask 077; printf '%s\\n' '${o.mcp.json}' | fleet_agy_put '${o.mcp.file}')`
        : `{ [ ! -L '${g}/config' ] || rm -f '${g}/config'; } && rm -f '${o.mcp.file}'`} `
    // the whole-file start of a seat from before the split goes: the start reaches agy only in parts (see the header)
    + `&& rm -f '${g}/GEMINI.md'; } || ${stop(o.failed)}; `
    + (o.startDatei ? agyStartTeileWorte(o.startDatei, o.startRoot, o.quote, o.shell) : "set --; ");
}
