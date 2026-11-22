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
//   - GEMINI.md: Fleet's start file (purpose, packs, rights) as agy's global rules file, read into every turn. No start file:
//     the old one goes (rm takes a link itself, never its target).
export const AGY_FD_CLOSE = "9>&-";

export function agyZustandWorte(o: { stateDir: string; lockFile: string; tokenFile: string; realCwd: string; startDatei: string | null;
  quote: (v: string) => string; busy: string; failed: string; shell: string;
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
    + `&& ${o.startDatei ? `fleet_agy_put '${g}/GEMINI.md' < ${o.quote(o.startDatei)}` : `rm -f '${g}/GEMINI.md'`}; } || ${stop(o.failed)}; `;
}
