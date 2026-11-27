// pi-zai's READ fence: the SBPL profile a pi-zai pane runs pi behind (server.ts#PI_ZAI_HARNESS).
// The spawn supplies resolved base paths; the owner's private deny roots come from local config
// (parsePiZaiDenyRoots) and are resolved here before the profile is built. e2e/pins.ts runs the
// builder over fixture paths, not a prose copy.
//
// THE SHAPE IS AN ALLOWLIST OVER THE OWNER'S HOME (owner 2026-10-06: what Z.ai must never see, a GLM
// lane cannot read at all). Until then it was `allow default` plus a deny list, and the read census
// docs/messungen/2026-10-06-pi-zai-lesebedarf.md found 212 successful reads on 157 paths outside the
// lane's worktree, every one past that list. Now: home and the shared temp roots are CLOSED for
// content, listings, xattrs and writes; opened again are only what that census derives as standard
// need (the worktree, its git metadata, pi's runtime and own state, the PATH tools, an own temp
// home, the suite mutex). The rules of docs/messungen/2026-09-21-pi-zai-lesezaun.md (T1–T3: owner
// secrets, other sessions, process environments, the live tmux socket, the keychain) stay, placed
// AFTER the openings so that none of them can be re-opened by one. SBPL: the later rule wins.
// What stays open is named in docs/harness-adapter.md (pi-zai section), not hidden here.

// The live fleet's tmux socket name (server/tmux.ts#SOCK's default). Denied on EVERY build, not
// only when this server drives it: a test or scratch server's pi-zai pane must not reach the live
// panes either.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";

export const LIVE_TMUX_SOCK = "claudefleet";

// The busy markers' one path INSIDE the Linux fence: the host folder is bound read-only onto this fixed
// mount point, and the spawn line sets FLEET_CI_BUSY_DIR to it (server.ts#piFencedBwrapLine), so the seat's
// own suites read the same markers the host's do. On macOS the SBPL profile opens the REAL folder by its own
// path instead — a profile has no mount table, and the real path already exists behind the closed home.
export const CI_BUSY_MOUNT = "/tmp/.fleet-ci-busy";

// The same charset server.ts#SPAWN_PATH_RE admits, repeated here because this module must stay
// importable without server.ts. Every path below lands inside SBPL double quotes AND inside one
// single-quoted shell word, so `"`, `'` and `\` are each an escape out of one of the two; a path
// carrying one builds NO profile, and the caller then starts no pi.
const FENCE_PATH_RE = /^\/[A-Za-z0-9_.@+\-/ ]*$/;

// Pi's session directory name for a cwd: the realpath without its leading slash, `/` → `-`, framed
// in `--`. The one formula server.ts#isolatedPiContextFile reads sessions back with.
export function piSessionSlug(realCwd: string): string {
  return `--${realCwd.replace(/^\/+/, "").replaceAll("/", "-")}--`;
}

// The files server.ts#createWorktree writes or copies into a lane for the OTHER harnesses: the
// rulebook render (host address and domain inside), the owner model, the host's private config and
// Claude's local settings. A pi-zai worktree gets none of them (server.ts#laneScaffoldFor), and the
// fence below refuses their CONTENT inside any pi-zai cwd as well, so a lane switched over from
// claude, or a pi-zai main opened in a checkout that carries them, reads nothing of them either.
export const PRIVATE_SCAFFOLD = [".env", "CLAUDE.md", "OWNER.md", ".claude/settings.local.json"] as const;

// FLEET_PI_ZAI_DENY_ROOTS: the owner's private roots, colon-separated absolute paths. They live
// only in the host's gitignored .env — their NAMES are private too, so no tracked file may carry
// them. Every entry must pass the fence charset (which holds no `:`), be neither `/` nor carry a
// `..` segment, and appear once; an empty entry (`a::b`, a trailing `:`) fails the charset. Any
// violation, an empty value or an absent one is null: the fence is then unbuildable and pi-zai
// starts no pi — a fence that silently dropped the private roots would read as protection.
// Kept beside the home allowlist on purpose: a root OUTSIDE home (a mounted volume, /Users/Shared)
// is closed only by this list, and one inside an opened area (a private folder in a tool root)
// stays closed because these denies come after every opening.
export function parsePiZaiDenyRoots(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  const roots = raw.split(":");
  if (!roots.every((p) => FENCE_PATH_RE.test(p) && p !== "/" && !p.split("/").includes(".."))) return null;
  return new Set(roots).size === roots.length ? roots : null;
}

// A lane worktree's git lives OUTSIDE its cwd: `<cwd>/.git` is a file naming
// `<common>/worktrees/<name>`, whose `commondir` names the shared `<common>`. Read with fs only
// (spawn lines are built synchronously), never by running git. null = .git is a directory inside
// cwd (a clone lane, a main session) or no repository at all: the cwd opening already covers it.
// The writable branch is NOT read from the worktree: `<admin>/HEAD` sits in the admin dir the fence
// opens for writing, so a session could re-aim it at refs/heads/main and the NEXT spawn would grant
// that ref. It comes from Fleet's own record instead — a lane's `worktree.branch`, or the
// `boardBranch.branch` a board session was opened on (server.ts#openBoardBranch) — and no record
// (a pi-zai session in a worktree Fleet did not make) = no branch write at all. The pointers this
// function DOES follow (`.git`, `commondir`) are in the fence's never-write set.
export interface PiZaiGit {
  common: string;  // the shared git dir, read-only but for objects/ and the own branch
  admin: string;   // this worktree's own admin dir, writable but for the files that point git elsewhere
  ref: string | null; // "refs/heads/<Fleet's own branch>"; null = no record, no branch write
}
export function piZaiGitOf(realCwd: string, fleetBranch: string | null): PiZaiGit | null {
  try {
    if (statSync(`${realCwd}/.git`).isDirectory()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(`${realCwd}/.git`, "utf8"));
    if (!m) return null;
    const admin = realpathSync(isAbsolute(m[1]) ? m[1] : resolve(realCwd, m[1]));
    const commonRaw = readFileSync(`${admin}/commondir`, "utf8").trim();
    const common = realpathSync(isAbsolute(commonRaw) ? commonRaw : resolve(admin, commonRaw));
    // main is never a writable branch, even if a hand-edited record names it
    const branch = fleetBranch && fleetBranch !== "main" ? fleetBranch : null;
    return { common, admin, ref: branch ? `refs/heads/${branch}` : null };
  } catch { return null; }
}

// The pane's own temp home: TMPDIR, HOME and the tool caches of everything pi starts point below it
// (server.ts#PI_ZAI_HARNESS), because the shared temp roots are closed and a tool that writes its
// cache under the real home would otherwise die on EPERM. One per cwd, stable across restarts, so a
// resumed lane keeps its bun cache; the hash keeps the owner's path names out of /tmp listings.
export function piZaiTmpFor(realTmp: string, realCwd: string): string {
  return `${realTmp}/fleet-pi-zai/${createHash("sha256").update(realCwd).digest("hex").slice(0, 16)}`;
}

export interface PiZaiFenceInput {
  home: string;       // the owner's home, written out: SBPL expands no `~`
  fleetDir: string;   // the server's own checkout, where fleet.json and .env lived before step 8 (server/state-dir.ts)
  stateDir?: string;  // the server's state folder, where fleet.json and .env live now; absent or equal: the checkout
  agentDir: string;   // server.ts#PI_ZAI_AGENT_DIR
  keyFile: string;    // server.ts#PI_ZAI_KEY_FILE
  cwd: string;        // the slot's cwd
  tmuxDir: string;    // the tmux socket directory, `<TMUX_TMPDIR|/tmp>/tmux-<uid>`
  sockets: readonly string[]; // further socket names to deny beside LIVE_TMUX_SOCK
  denyRoots: readonly string[] | null; // parsePiZaiDenyRoots' result; null or empty builds NO profile
  tmpRoots: readonly string[]; // shared temp roots closed like home (/private/tmp, the Darwin per-user dir)
  ownTmp: string;     // piZaiTmpFor's result: the pane's temp home, read-write
  suiteLock: string;  // e2e-stage.sh#FLEET_SUITE_LOCK's default; it and its `.q` stay read-write
  toolRoots: readonly string[]; // read-only openings inside home: the PATH dirs there, pi's package root
  git: PiZaiGit | null; // piZaiGitOf(cwd)
  // The CURRENT occupant's own pane-inbox folder (`streams/pane-inbox/slot<slot>-<openedAt>`,
  // server.ts#paneInboxOccupantDir): over PASTE_MAX_BYTES a delivery is stored WHOLE there and the pane
  // gets one pointer line naming the file (server.ts#storePaneInboxText) — a succession brief reaches a
  // seat only through that line, so the fence must let the seat READ its own folder. Nothing else under
  // streams/ opens: a sibling occupant's folder stays closed. Absent or null: no opening, and the built
  // profile and argument list stay byte for byte what they were before the field existed.
  paneInbox?: string | null;
  // THE SEAT'S OWN UPLOADS FOLDER (`<state>/drops/<key of the cwd>`, server/drops.ts#dropsDirOf): an upload reaches a
  // seat only as the line naming a file there (server.ts#dropMention), so the fence lets it READ that one folder, and no
  // other seat's. Absent or null: no opening, and the profile and argument list stay what they were without the field.
  drops?: string | null;
  // THE CI BUSY MARKERS' FOLDER (`<CI_HOME>/busy`, written by ci/merge-check-run.sh and
  // helper-daemon/daemon.ts#auditMarkerUp): two tiny pid files, no secrets and no code, bound READ-ONLY so an
  // e2e run that a seat starts by hand can refuse while CI runs (ci/ci-busy.sh; e2e-isolated.sh reads it at
  // FLEET_CI_BUSY_DIR, which the spawn lines set to CI_BUSY_MOUNT on Linux). Absent or null: no opening, and
  // the profile and argument list stay byte for byte what they were without the field.
  ciBusyDir?: string | null;
  // darwin's per-user temp dir (`getconf DARWIN_USER_TEMP_DIR`, realpath), inside the closed tmpRoots;
  // names where SwiftPM's atomic writes go (PIZAI_NSIRD_TOOLS). Absent or null: no such opening.
  userTemp?: string | null;
  // true on darwin: the per-user dir then MUST be named — userTemp resolved and its parent among
  // tmpRoots — or NO profile is built. getconf answering nothing would otherwise leave $TMPDIR, the
  // user cache and every Fleet copy in them readable while the profile still looked complete.
  darwin?: boolean;
  // THE NETWORK FENCE (server/pi-egress.ts): the egress helper's own file, bound read-only into the Linux fence so the
  // forwarder can run there. The network namespace is unshared either way: without the file a seat has no network at all,
  // never the host's. Absent or null: no bind.
  egressScript?: string | null;
  // AGY ONLY (Mangel 397, round 2 (b)): the ONE start-parts folder of this seat (`<agentDir>/start/<hash>-<folder>`, server/agy-zustand.ts#agyStartOrdner,
  // server.ts#AGY_START_ROOT), shown READ-ONLY while the shared start root around it disappears behind a fresh tmpfs —
  // masked exactly like sessions/, and since round 3 on EVERY seat of this fence (a seat without a start file, an agy
  // lane, must not read its siblings' parts over the agent-dir overlay either). The folder must be one non-empty step
  // under `<agentDir>/start`; anything else builds NO fence (a path from another tree must not sneak in, and an empty
  // basename would bind the whole start root back). The SBPL profile ignores the field: agy on the Mac runs without
  // Fleet's fence (server/agy-mac.ts). Absent or null: no own-folder bind, the start root stays masked.
  agyStart?: string | null;
}

// The tools whose atomic writes behind the fence are let through. Foundation's atomic write stages
// in an item-replacement dir `<DARWIN_USER_TEMP_DIR>/TemporaryItems/NSIRD_<process>_<random>` —
// chosen by confstr, not $TMPDIR — and with that create refused, `swift build` never wrote its
// output-file-map.json and died at "encountered an I/O error (code: 1) while reading …" (measured
// 2026-10-06, sandbox log: swift-build/swift-package and swift-driver denied file-write-create
// there). Only these names, and only create and unlink: enough for the staged file to be made and
// renamed out, while another process's staged content stays unreadable and unwritable.
// The lock directories pi makes in its agent home (proper-lockfile: `<file>.lock`), the only names writable there on macOS.
// Spelled out, not assembled: e2e/pins.ts#SANDBOX_LOCK_FILE lets exactly this module name `settings.json.lock` (a lock DIRECTORY of pi's
// agent home, not a setting and not Claude's ~/.claude/settings.json) and nothing else called settings.json.
export const PI_AGENT_HOME_LOCKS = ["settings.json.lock", "auth.json.lock", "trust.json.lock", "models-store.json.lock"] as const;
/** The start path's clean-up of those four names, run in the pane shell BEFORE the fence (server.ts guards): pi's lock is a DIRECTORY, so a seat
 *  that left a FILE or a symlink under one of the names would make the next start fail with ENOTDIR and not load its settings (Mac measurement
 *  31.10.). Anything there that is not a real directory goes; a real lock directory - a running sibling's - stays. Plain sh, also for zsh. */
export function piHomeLockCleanup(agentDir: string): string {
  return `for _pl in ${PI_AGENT_HOME_LOCKS.join(" ")}; do _pp='${agentDir}'/"$_pl"; `
    + `if [ -L "$_pp" ] || { [ -e "$_pp" ] && [ ! -d "$_pp" ]; }; then rm -f "$_pp"; fi; done; unset _pl _pp; `;
}
export const PIZAI_NSIRD_TOOLS = ["swift-build", "swift-package", "swift-driver"] as const;

// Every path in the generated profile must be a realpath: SBPL compares against the path the kernel resolved, and
// on macOS /tmp and $TMPDIR are symlinks (/private/...), so a literal would silently match nothing.
// The regex below holds no backslash on purpose: `.` and `+` are escaped as `[.]`/`[+]`, so the
// profile survives a tmux display copy that strips backslashes byte-for-byte.
export function piZaiFenceProfile(i: PiZaiFenceInput): string | null {
  const realpathLoose = (p: string): string | null => {
    try { return realpathSync(p); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") return null; }
    const parent = dirname(p);
    if (parent === p) return null;
    const resolvedParent = realpathLoose(parent);
    // a missing chain that reaches `/` must not write `//<name>`: that is not the path the kernel
    // resolves, so its subpath would match nothing (measured on Linux, where /Users is absent)
    if (resolvedParent === null) return null;
    return resolvedParent === "/" ? `/${basename(p)}` : `${resolvedParent}/${basename(p)}`;
  };
  const socks = [...new Set([LIVE_TMUX_SOCK, ...i.sockets])].map((s) => `${i.tmuxDir}/${s}`);
  const own = `${i.agentDir}/sessions/${piSessionSlug(i.cwd)}`;
  if (!i.denyRoots || i.denyRoots.length === 0) return null;
  const roots = i.denyRoots.map(realpathLoose);
  if (roots.some((p) => p === null)) return null;
  const denyRoots = roots.filter((p): p is string => p !== null);
  // the CLOSED areas must exist as named: an empty one would close nothing and read as a fence
  if (i.tmpRoots.length === 0) return null;
  const g = i.git;
  const userTemp = i.userTemp ?? null;
  if (i.darwin && !(userTemp && i.tmpRoots.includes(dirname(userTemp)))) return null;
  const paths = [...(userTemp ? [userTemp] : []), i.home, i.fleetDir, ...(i.stateDir ? [i.stateDir] : []), i.agentDir, i.keyFile, i.cwd, own, ...socks, ...denyRoots,
    ...i.tmpRoots, i.ownTmp, i.suiteLock, i.tmuxDir, ...i.toolRoots, ...(g ? [g.common, g.admin] : []),
    ...(i.paneInbox ? [i.paneInbox] : []), ...(i.drops ? [i.drops] : []), ...(i.ciBusyDir ? [i.ciBusyDir] : [])];
  if (!paths.every((p) => FENCE_PATH_RE.test(p) && !p.split("/").includes(".."))) return null;
  if (g?.ref && !/^refs\/heads\/[A-Za-z0-9_.@+\-/]+$/.test(g.ref)) return null;
  // the tool roots open READING inside home; one of them equal to or above home would re-open all of it
  if (i.toolRoots.some((p) => p === "/" || i.home === p || i.home.startsWith(`${p}/`))) return null;
  const rx = (p: string): string => p.replace(/[.+]/g, (c) => `[${c}]`);
  const sub = (p: string): string => `(subpath "${p}")`;
  const lit = (p: string): string => `(literal "${p}")`;
  const h = i.home;
  // EXPLICIT OPERATIONS IN EVERY FILE RULE, never the `file-read*` wildcard. SBPL does not simply let
  // the later rule win across granularities: a rule naming `file-read-data` beats one naming
  // `file-read*` WHATEVER their order. Measured 2026-10-06 on macOS 26.3: a wildcard allow after a
  // specific deny re-opened nothing, and — the dangerous half — a wildcard deny after a specific allow
  // denied nothing. With (A) closing data by name, every opening and every never-rule below must name
  // the same operations, or the secret denies in (C) would silently lose to the openings in (B).
  const content = "file-read-data file-read-xattr";
  const allRead = "file-read-data file-read-metadata file-read-xattr";
  // git's own write set in a lane worktree: new objects, this worktree's admin dir, and the ONE
  // branch the lane works on (ref, its lock, its reflog). Every other ref, packed-refs and the
  // shared config stay read-only — a lane that moved main or another lane's branch would be landing
  // without a gate. packed-refs.lock is the one exception, and only the LOCK: git 2.50 opens a
  // second ref transaction after every commit/reset that takes it and, with nothing to repack, drops
  // it again — denied, each of those printed "error: Unable to create …packed-refs.lock" (exit 0).
  // Renaming or linking the lock over packed-refs stays refused (measured 2026-10-06); the price is
  // that a lane could leave a stale lock behind, which blocks ref deletions until it is removed.
  const gitWrite = g ? [sub(`${g.common}/objects`), sub(g.admin), lit(`${g.common}/packed-refs.lock`),
    ...(g.ref ? [lit(`${g.common}/${g.ref}`), lit(`${g.common}/${g.ref}.lock`), lit(`${g.common}/logs/${g.ref}`)] : [])] : [];
  // ...and what may NEVER be written, inside an opening or not: every file that makes the NEXT git
  // run somewhere else execute code. The server runs git in this worktree outside the fence (status
  // ticks, the land), so a hook, a core.fsmonitor/hooksPath in a config, or a `.git`/`commondir`
  // pointer re-aimed at a lane-made config would run the lane's command with the owner's full reach.
  // ...and the pi agent home READABLE only (Mangel 175): see PI_AGENT_HOME_LOCKS and the deny below for what stays writable in it
  const readOnly = [...i.toolRoots.map(sub), sub(i.agentDir), ...(g ? [sub(g.common)] : [])];
  const gitDirs = g ? [g.common, g.admin] : [`${i.cwd}/.git`];
  const gitNeverWrite = [lit(`${i.cwd}/.git`), ...gitDirs.flatMap((d) => [sub(`${d}/hooks`), lit(`${d}/config`),
    lit(`${d}/config.worktree`), lit(`${d}/commondir`), lit(`${d}/gitdir`)])];
  const auth = `${i.agentDir}/auth.json`;
  let emptyAuth = false;
  try {
    if (lstatSync(auth).isFile()) {
      const text = readFileSync(auth, "utf8").trim();
      const store: unknown = text === "" ? {} : JSON.parse(text);
      emptyAuth = store !== null && typeof store === "object" && !Array.isArray(store) && Object.keys(store).length === 0;
    }
  } catch { /* An unreadable or invalid store must never acquire a read grant. */ }
  return "(version 1)(allow default)"
    // (A) CLOSED: home and the shared temp roots — content, directory listings, xattrs and writes.
    // Metadata stays open on purpose: realpath, getcwd and every upward config search (git, bun,
    // node) stat ancestors, and an EPERM there kills them where an ENOENT is the normal answer. A
    // stat answers only for a name already known; enumerating one is a listing, and that is closed.
    + `(deny ${content} file-write* ${sub(h)} ${i.tmpRoots.map(sub).join(" ")})`
    // ...and WRITES EVERYWHERE, not only there: outside home a user may own folders on the outer shell's PATH (Homebrew's
    // /opt/homebrew/bin comes before /usr/bin), and a command the seat planted there would run in the next pane's outer shell
    // with no fence at all. Only the openings below write again, and the devices (/dev/null, the pane's tty).
    + `(deny file-write* (subpath "/"))(allow file-write* (subpath "/dev"))`
    // (B) OPENED again inside them — the census' standard need, nothing conditional.
    + `(allow ${content} file-write* ${sub(i.cwd)} ${sub(i.ownTmp)}`
    + ` ${sub(i.suiteLock)} ${sub(`${i.suiteLock}.q`)} ${sub(i.tmuxDir)})`
    // never emitted empty: an allow without a filter would re-open the whole disk
    + (readOnly.length ? `(allow ${content} ${readOnly.join(" ")})` : "")
    + (gitWrite.length ? `(allow file-write* ${gitWrite.join(" ")})` : "")
    // SwiftPM's atomic-write staging dirs in the closed per-user temp dir (PIZAI_NSIRD_TOOLS)
    + (userTemp ? `(allow file-write-create file-write-unlink (regex #"^${rx(userTemp)}/TemporaryItems/NSIRD_`
      + `(${PIZAI_NSIRD_TOOLS.join("|")})_[^/]+(/|$)"))` : "")
    // THE SEAT'S OWN PANE-INBOX FOLDER, read-only, before the never-rules: a later (C) deny still wins
    // over it, so a folder under an owner deny root stays closed. No write operation is named: the seat
    // reads its briefs; what it may write is its worktree, not Fleet's stream state.
    + (i.paneInbox ? `(allow ${allRead} ${sub(i.paneInbox)})` : "")
    // THE SEAT'S OWN UPLOADS FOLDER, read-only, the same way: no other seat's folder under drops/ opens
    + (i.drops ? `(allow ${allRead} ${sub(i.drops)})` : "")
    // THE CI BUSY MARKERS, read-only, the same way: the seat reads whether a check or an audit is running
    // (ci/ci-busy.sh) and may write nothing there — the markers are CI's words, not a seat's
    + (i.ciBusyDir ? `(allow ${allRead} ${sub(i.ciBusyDir)})` : "")
    // (B2) THE PI AGENT HOME IS NOT WRITABLE (Mangel 175, owner 31.10.): pi loads code and instructions from it without a trust
    // question and every seat of one adapter shares it, so a write there reaches the next seat that starts. Denied wherever the
    // directory lies (it is under home in production, but nothing here may depend on it); the own session is let back in below,
    // the lock directories after that. There is no overlay on macOS, so unlike the bwrap fence settings.json stays read-only: what
    // /settings and Ctrl+S write fails inside pi and is not kept.
    + `(deny file-write* ${sub(i.agentDir)})`
    // (C) NEVER, even inside an opening. (1) the owner token's two FILE families. A regex, not two
    // literals: fleet.json.bak and .env.bak-* sit beside the originals and a literal missed them (T1).
    + `(deny ${allRead} file-write* (regex #"^${rx(i.fleetDir)}/(fleet[.]json|[.]env)")`
    + (i.stateDir && i.stateDir !== i.fleetDir ? ` (regex #"^${rx(i.stateDir)}/(fleet[.]json|[.]env)")` : "")
    + ` ${sub(`${h}/.ssh`)} ${sub(`${h}/.config/claude-fleet/secrets`)} ${lit(i.keyFile)}`
    + ` ${lit(`${h}/.codex/auth.json`)} ${lit(`${h}/.claude/.credentials.json`)} ${lit(`${h}/.claude.json`)}`
    + ` ${sub(`${h}/.config/gh`)} ${sub(`${h}/.cloudflared`)} ${lit(`${h}/.pi/agent/auth.json`)}`
    + ` ${sub(`${h}/.claude/projects`)} ${sub(`${h}/.codex/sessions`)} ${sub(`${h}/.pi/agent/sessions`)}`
    + ` ${sub(`${i.agentDir}/sessions`)} ${lit(`${i.agentDir}/auth.json`)} ${denyRoots.map(sub).join(" ")})`
    // ...and this pane's OWN session back open; SBPL lets the later rule win. Without it pi dies at
    // the mkdir of its session directory before any prompt (attic, "Der pi-Zaun").
    + `(allow ${allRead} file-write* ${sub(own)})`
    + `(allow file-read-metadata ${lit(`${i.agentDir}/sessions`)})`
    // pi 1.0.2 makes a lock DIRECTORY beside every file it reads from its agent home, also to read (proper-lockfile; measured
    // 2026-10-31 in the bwrap fence: with the home read-only it printed `Invalid settings file … EROFS mkdir settings.json.lock`
    // and did not load settings.json). These four names are empty directories nobody loads; the files they guard stay read-only.
    // models-store.json (dynamically refreshed provider catalogs) is NOT written: an entry there is a full model with baseUrl and
    // headers, and the price is pi's banner `Could not refresh … model catalogs` (open point for the Mac's Orchestratorin).
    + `(allow file-write* ${PI_AGENT_HOME_LOCKS.map((n) => lit(`${i.agentDir}/${n}`)).join(" ")})`
    // Pi 1.0.2 reads its credential store at startup. Only an empty regular store may be read;
    // Band C still denies its metadata, xattrs and every write. A populated or uninspectable
    // store fails the existing sandbox self-test with this reason before pi can start.
    + (emptyAuth ? `(allow file-read-data ${lit(auth)})` : "")
    // (C2) the private scaffold inside the cwd: content and writes refused, metadata left so that
    // git status can still stat an ignored name
    + `(deny ${content} file-write* ${PRIVATE_SCAFFOLD.map((f) => lit(`${i.cwd}/${f}`)).join(" ")})`
    + `(deny file-write* ${gitNeverWrite.join(" ")})`
    // (D) the live tmux socket: without it a lane reads and drives every pane of the fleet (T2)
    + `(deny network-outbound ${socks.map((s) => `(remote unix-socket (path-literal "${s}"))`).join(" ")})`
    // (F) THE NETWORK (server/pi-egress.ts): SBPL's `remote ip` names only `*` and `localhost`, so it cannot tell the
    // tailnet from the internet. Every IP connection is refused (IPv4 and IPv6, TCP and UDP, the host's loopback
    // included) except the one to the egress proxy, which runs outside the fence on a port the kernel chose for it
    // and filters by address. The port comes as `sandbox-exec -D FLEET_EGRESS_PORT=<n>`: without it no IP connection
    // is allowed at all (a fence without its way out, never one without a fence).
    + `(deny network-outbound (remote ip "*:*"))`
    + `(if (param "FLEET_EGRESS_PORT") (allow network-outbound (remote ip (string-append "localhost:" (param "FLEET_EGRESS_PORT")))))`
    // (E) the process-environment channel, and it takes BOTH rules: either alone left 508–531 PIDs
    // readable through sysctl(KERN_PROCARGS2), the pair left 2 — this pane's own tree (T3). The sysctl
    // half names kern.procargs* only, not every kern.proc*: KERN_PROC_PID (kinfo_proc — pid, start
    // time, a 16-byte command name, no argv, no env) must stay readable, because the suite mutex
    // proves a foreign holder's identity by its start time (e2e-stage.sh#_st_birth_of). Measured
    // 2026-10-06: this pair leaves 3 PIDs' procargs readable and 618 foreign births; the old
    // `^kern[.]proc` pair left the same 3 procargs and 1 foreign birth. What stays readable is the
    // probe's own PROCESS GROUP — parent, siblings and cousins inside it open, a child moved to its
    // own group or session closed (measured the same day). A group never spans sessions, and tmux
    // starts every pane as its own session: what stays readable stays inside this pane.
    + "(deny process-info* (target others))"
    + `(deny sysctl-read (sysctl-name-regex #"^kern[.]procargs"))`
    + `(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.security.agent"))`
    + (emptyAuth ? "" : '(error "pi-zai: credential store is not an empty regular JSON object or is unreadable; auth.json remains blocked")');
}

// ---------------------------------------------------------------------------------------------------
// The LINUX fence: the same meaning as the profile above, as a bubblewrap argument list (Workhorse;
// owner 2026-10-16: „[Zitat entfernt]“). The two differ in SHAPE, not in what they allow:
// SBPL starts from `allow default` and closes, bwrap starts from an EMPTY root and opens — so the
// allowlist of (A)/(B) is how the mount table is built, and (C) are the masks laid over an opening
// that happens to contain a secret. Measured on Debian 13 / bwrap 0.12.0 / kernel 6.12, user
// namespaces unprivileged (docs/messungen/2026-10-16-pi-zai-linux-zaun.md).
//
//   (A) closed        everything not mounted: home, /tmp, other worktrees, the main checkout, ~/.ssh,
//                     the key file, fleet.json/.env, other sessions' transcripts, the live tmux socket
//                     (/tmp is a fresh tmpfs, so /tmp/tmux-<uid> does not exist inside)
//   (B) opened        the cwd and the pane's own temp home (rw), the pi agent dir (a throwaway overlay: readable, writes land
//                     in a tmpfs and die with the fence; its sessions/ replaced by an empty tmpfs with only the OWN session dir
//                     bound back rw), the PATH
//                     tools under home and the targets their symlinks name (ro), /usr and a short /etc
//                     list (ro), the worktree's git dirs (ro; objects/, the admin dir and the one
//                     branch's directory rw)
//   (C) masked        a path of the (C) list of piZaiFenceProfile that lies INSIDE an opening
//                     (a pi-zai main in a checkout with fleet.json; a lane with a leftover .env):
//                     /dev/null over a file, an empty read-only tmpfs over a directory
//   (E) process env   a fresh PID namespace and its own /proc: no foreign process exists, so no
//                     foreign environment — the Linux counterpart of the process-info/sysctl PAIR
//
// What the Linux fence does NOT carry over, each decided as `unsupported` and named in
// docs/harness-adapter.md: the suite mutex (/tmp/fleet-e2e.lock proves its holder by PID and start time
// and a PID namespace makes every PID in it meaningless outside — a shared mutex would let a foreign
// waiter steal it, a private one only excludes nobody), the shared tmux dir (the pane's tmux runs on its
// own /tmp), and the per-ref file rules inside refs/heads/<dir>/ (a bind mount cannot hold lock+rename
// of one file; see gitWrite below).
// ---------------------------------------------------------------------------------------------------

export interface PiZaiBwrap {
  args: string[];    // bwrap's arguments up to (not including) the command
  mkdirs: string[];  // directories the OUTER shell must make before bwrap runs (a bind needs its source)
}

// TIOCSTI lets a process push keystrokes into its controlling terminal; the pane's outer shell
// (`; exec $SHELL`) reads that terminal after pi ends and runs with the owner's full reach. bwrap's
// --new-session cuts the controlling terminal and shuts it, at the price of SIGWINCH (pi would not
// redraw on a pane resize). With the kernel switch dev.tty.legacy_tiocsti=0 the ioctl is refused for
// everyone without CAP_SYS_ADMIN in the initial namespace, so the session can stay.
export function piZaiTiocstiClosed(read: () => string = () => readFileSync("/proc/sys/dev/tty/legacy_tiocsti", "utf8")): boolean {
  try { return read().trim() === "0"; } catch { return false; }
}

// The system trees mounted read-only. /usr is the whole userland of a merged-/usr Debian; /bin, /lib,
// /lib64 and /sbin are its symlinks (recreated, not bound). The /etc entries are what a dynamic
// binary, DNS, TLS, user lookup and terminal programs read; /etc as a whole stays closed.
const BWRAP_SYSTEM_DIRS = ["/bin", "/lib", "/lib32", "/lib64", "/sbin"] as const;
// THE BROWSER IN A PANE (owner 27.10., measured by the Mac's Orchestratorin in her own bwrap fence):
// /usr/bin/chromium is a shell script that sources /etc/chromium.d/* before it execs the browser, and
// the browser reads its font configuration from /etc/fonts. Without them the wrapper dies at
// `. /etc/chromium.d/*: cannot open /etc/chromium.d/*: No such file` — measured 2026-10-27 in a fenced
// pi seat (`/usr/bin/chromium: 77: .: cannot open /etc/chromium.d/*: No such file`), where the DOM probes of the suite could not start a browser at all. /etc/chromium is the
// package's own config dir beside them; /etc/alternatives was already here for the same reason (the
// browser's and the fonts' symlinked files resolve through it). Every entry is gated on existing, so a
// host without the Debian layout carries none of them and nothing else changes.
const BWRAP_SYSTEM_RO = ["/usr", "/opt", "/etc/alternatives", "/etc/ssl", "/etc/ca-certificates", "/etc/ld.so.cache",
  "/etc/ld.so.conf", "/etc/ld.so.conf.d", "/etc/resolv.conf", "/etc/hosts", "/etc/host.conf", "/etc/nsswitch.conf",
  "/etc/gai.conf", "/etc/passwd", "/etc/group", "/etc/localtime", "/etc/timezone", "/etc/terminfo", "/etc/os-release",
  "/etc/shells", "/etc/mime.types", "/etc/protocols", "/etc/services",
  "/etc/fonts", "/etc/chromium", "/etc/chromium.d"] as const;

export function piZaiBwrapArgs(i: PiZaiFenceInput, o: { newSession?: boolean } = {}): PiZaiBwrap | null {
  const exists = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };
  if (!i.denyRoots || i.denyRoots.length === 0) return null;
  const g = i.git;
  const paths = [i.home, i.fleetDir, ...(i.stateDir ? [i.stateDir] : []), i.agentDir, i.keyFile, i.cwd, i.ownTmp, ...i.denyRoots, ...i.toolRoots,
    ...(g ? [g.common, g.admin] : []), ...(i.paneInbox ? [i.paneInbox] : []), ...(i.drops ? [i.drops] : []),
    ...(i.ciBusyDir ? [i.ciBusyDir] : []), ...(i.egressScript ? [i.egressScript] : []), ...(i.agyStart ? [i.agyStart] : [])];
  if (!paths.every((p) => FENCE_PATH_RE.test(p) && !p.split("/").includes(".."))) return null;
  if (g?.ref && !/^refs\/heads\/[A-Za-z0-9_.@+\-/]+$/.test(g.ref)) return null;
  if (i.toolRoots.some((p) => p === "/" || i.home === p || i.home.startsWith(`${p}/`))) return null;
  // a populated or uninspectable credential store never enters the fence (Darwin: the profile's
  // (error …) clause); an absent one is made empty by the outer shell and bound read-only below
  const auth = `${i.agentDir}/auth.json`;
  try {
    if (exists(auth)) {
      if (!lstatSync(auth).isFile()) return null;
      const text = readFileSync(auth, "utf8").trim();
      const store: unknown = text === "" ? {} : JSON.parse(text);
      if (store === null || typeof store !== "object" || Array.isArray(store) || Object.keys(store).length !== 0) return null;
    }
  } catch { return null; }

  // --unshare-all WITHOUT --share-net: the seat gets its own network namespace with only its loopback. Its one way out
  // is the egress forwarder on that loopback, which pipes to the proxy outside (server/pi-egress.ts); the tailnet, the
  // LAN and the host's own services have no route in here at all.
  const a: string[] = ["--unshare-all", "--die-with-parent"];
  if (o.newSession ?? !piZaiTiocstiClosed()) a.push("--new-session");
  const mkdirs: string[] = [];
  const opened: string[] = [];
  const under = (p: string, root: string): boolean => p === root || p.startsWith(`${root}/`);
  const open = (p: string): void => { opened.push(p); };

  for (const d of BWRAP_SYSTEM_DIRS) {
    try {
      const st = lstatSync(d);
      if (st.isSymbolicLink()) a.push("--symlink", readlinkSync(d), d);
      else if (st.isDirectory()) { a.push("--ro-bind", d, d); open(d); }
    } catch { /* absent on this system */ }
  }
  for (const p of BWRAP_SYSTEM_RO) if (exists(p)) { a.push("--ro-bind", p, p); open(p); }
  // --dev gives a fresh /dev as a tmpfs and /dev/shm as a writable directory ON it: measured 2026-10-27
  // inside a fenced pi seat (`bwrap --dev /dev … ls -ld /dev/shm` → `drwxr-xr-x … /dev/shm`, no own
  // mount in /proc/mounts, `stat -f -c %T /dev/shm` → tmpfs, a write went through). Chromium's shared
  // memory needs exactly that, so no second --tmpfs goes on top of it; the `shm` probe in
  // e2e/pi-zai-bwrap-probe.ts keeps it honest, since a bwrap that stopped making that dir would show there.
  a.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp");

  // (B) read-only tools: the PATH dirs under home and pi's package root come from the caller; the
  // targets their symlinks name are opened too (~/.local/bin/node → ~/.local/node-vX/bin/node needs
  // the whole node tree, npm being a script next to it), unless a root already covers them.
  const toolDests: string[] = [];
  const addTool = (p: string): void => { if (!toolDests.some((r) => under(p, r))) toolDests.push(p); };
  for (const r of i.toolRoots) addTool(r);
  for (const r of i.toolRoots) {
    let names: string[] = [];
    try { names = readdirSync(r); } catch { continue; }
    for (const n of names) {
      let t: string;
      try { t = realpathSync(`${r}/${n}`); } catch { continue; }
      if (!under(t, i.home) || t === i.home) continue; // outside home: the system trees or nothing
      if (!FENCE_PATH_RE.test(t) || toolDests.some((d) => under(t, d)) || under(t, i.cwd)) continue;
      addTool(basename(dirname(t)) === "bin" && dirname(dirname(t)) !== i.home ? dirname(dirname(t)) : t);
    }
  }
  for (const p of toolDests.filter((p) => !toolDests.some((r) => r !== p && under(p, r)))) if (exists(p)) { a.push("--ro-bind", p, p); open(p); }

  // (B) THE BROWSER CACHE, one window into ~/.cache and no wider (owner 27.10.): Playwright keeps its
  // browsers in ~/.cache/ms-playwright and the start points PLAYWRIGHT_BROWSERS_PATH there, so a fenced
  // pane that starts one would otherwise meet a browser it cannot read. ONE subdirectory, read-only,
  // only when it exists, and only when it is a real directory: a symlink there could name any tree on
  // the machine, and a bind mount follows it — nothing closes a hole like that but the lstat. ~/.cache
  // as a whole stays closed (every other tool's state lives in it); the pane's own temp home is where
  // its own writes go.
  const browserCache = `${i.home}/.cache/ms-playwright`;
  try { if (lstatSync(browserCache).isDirectory()) { a.push("--ro-bind", browserCache, browserCache); open(browserCache); } } catch { /* absent: no bind */ }

  // (B) read-write: the lane and the pane's temp home; the pi agent dir below is an overlay, not a read-write bind
  a.push("--bind", i.cwd, i.cwd); open(i.cwd);
  a.push("--bind", i.ownTmp, i.ownTmp); open(i.ownTmp);
  // THE SEAT'S OWN PANE-INBOX FOLDER (read-only): a bind mounts the DIRECTORY inode, so a brief stored
  // AFTER the pane started (the succession brief is typed into the running pane) still appears inside.
  // The outer shell makes the folder first (mkdirs), because a bind without its source refuses to run —
  // and the whole fence would die with it. Only this one folder: the pane-inbox parent never mounts, so
  // a sibling occupant's folder does not exist in this sandbox at all.
  if (i.paneInbox) { mkdirs.push(i.paneInbox); a.push("--ro-bind", i.paneInbox, i.paneInbox); open(i.paneInbox); }
  // THE SEAT'S OWN UPLOADS FOLDER (read-only), the same way and for the same reason: an upload that arrives while the pane
  // runs appears inside, and the drops/ parent never mounts, so another seat's folder does not exist in this sandbox
  if (i.drops) { mkdirs.push(i.drops); a.push("--ro-bind", i.drops, i.drops); open(i.drops); }
  // THE CI BUSY MARKERS (read-only): a bind mounts the DIRECTORY inode, and the writers only ever rewrite the
  // pid files INSIDE it (never the folder), so a check or audit that starts after the pane came up shows up in
  // it. The outer shell makes the folder first (mkdirs) — a bind without its source refuses to run, and the
  // whole fence would die with it. Read-only, and only this folder: runs/, logs and the bare repo of CI_HOME
  // never enter the sandbox, and the seat can rewrite nothing there (the markers are CI's words). And only a
  // REAL directory gets bound: a symlink there could name any tree on the machine and a bind follows it —
  // the masks work on host paths, none of them would cover the target — so the lstat refuses it, like the
  // browser cache above. Absent stays made-and-bound: the outer shell makes the folder first (mkdirs).
  if (i.ciBusyDir) {
    let busyIsDir = true;
    try { busyIsDir = lstatSync(i.ciBusyDir).isDirectory(); } catch { /* absent: the outer shell makes it, then it gets bound */ }
    if (busyIsDir) { mkdirs.push(i.ciBusyDir); a.push("--ro-bind", i.ciBusyDir, CI_BUSY_MOUNT); open(i.ciBusyDir); }
  }
  // THE PI AGENT HOME IS A THROWAWAY COPY-ON-WRITE VIEW (Mangel 175, owner 31.10.): pi loads code and instructions from
  // it WITHOUT a project trust question (settings.json with package paths, extensions/, skills/, prompts/, mcp.json,
  // models.json, SYSTEM.md, AGENTS.md …) and every seat of one adapter shares the directory, so a plain `--bind` let one
  // seat leave something that its sibling ran or read at the next start. A plain `--ro-bind` is no answer either: pi 1.0.2
  // makes a lock DIRECTORY beside every file it reads (`settings.json.lock`, `auth.json.lock`, measured 2026-10-31), so
  // with a read-only home it shows an EROFS banner and does not load settings.json at all. `--overlay-src` + `--tmp-overlay`
  // gives pi a writable view whose lower layer is the real home (what Fleet wrote before the spawn - skills/,
  // fleet-skills.json, models.json, fleet-start/ - arrives as that layer) and whose upper layer is a tmpfs that ends with
  // this fence. A write inside succeeds for this seat only; the real home is never touched. The price, wanted: what
  // /settings and Ctrl+S (default model) write holds only until the seat ends. There is NO fallback: a bwrap without overlay
  // support dies at the self-test (`fleet_pz /usr/bin/true`), and the pane says the fence failed instead of starting pi on a bind.
  a.push("--overlay-src", i.agentDir, "--tmp-overlay", i.agentDir); open(i.agentDir);
  a.push("--tmpfs", `${i.agentDir}/sessions`);
  const ownSession = `${i.agentDir}/sessions/${piSessionSlug(i.cwd)}`;
  a.push("--bind", ownSession, ownSession);
  a.push("--ro-bind-try", auth, auth);
  // THE SHARED START ROOT IS MASKED ALWAYS (Mangel 397 round 2 (b), round 3 blocker 2), on EVERY seat of this fence and
  // exactly like sessions/ above: all agy seats' parts sit together under <agentDir>/start, and a seat WITHOUT a start
  // file (an agy lane: allowsLanes, startText null, server.ts passes agyStart null) must not read its siblings' parts
  // over the agent-dir overlay either. A pi seat has no start folder under its own agent dir; the empty tmpfs shows nothing.
  const startRoot = `${i.agentDir}/start`;
  a.push("--tmpfs", startRoot);
  // THE SEAT'S OWN START PARTS (agy only) come back READ-ONLY inside that tmpfs. --ro-bind-TRY, and NO entry in mkdirs:
  // the fence's self-test (`fleet_pz /usr/bin/true`, server.ts#piFencedBwrapLine) runs the whole argument list BEFORE
  // seat.prepare (server/agy-zustand.ts#agyStartTeileWorte), and prepare builds the parts exactly while the parts folder
  // is ABSENT ([ ! -d ... ]). A mkdirs here (0755, outside umask 077) ran before prepare and left the folder empty:
  // awk never ran, a fresh agy seat started with no --add-dir and 0 bytes of start, and the empty folder poisoned every
  // later start of the same parts folder (round 3 blocker 1). A bind-try the self-test skips is no fence lost — the root above
  // stays masked; prepare's last check starts no agy whose parts did not arrive, so at the real run the folder exists
  // and the bind mounts it filled.
  if (i.agyStart) {
    const rest = i.agyStart.slice(startRoot.length + 1);
    // one non-empty folder name (not `.`): `${startRoot}/` or `${startRoot}/.` would bind the whole start root back over its tmpfs
    if (!i.agyStart.startsWith(`${startRoot}/`) || rest === "" || rest === "." || rest.includes("/")) return null;
    a.push("--ro-bind-try", i.agyStart, i.agyStart);
    open(i.agyStart);
  }
  // the egress forwarder's code, the one file of Fleet's checkout the fence shows (read-only)
  if (i.egressScript && exists(i.egressScript)) a.push("--ro-bind", i.egressScript, i.egressScript);

  // (B) git. The common dir is read-only; objects/, this worktree's admin dir and the one branch's
  // directory are the writes git needs for a commit. Every file that makes the NEXT, unfenced git run
  // somewhere execute code stays read-only inside them (hooks, config, commondir, gitdir, the `.git`
  // pointer): the server runs git in this tree outside the fence.
  const gitDirs = g ? [g.common, g.admin] : [`${i.cwd}/.git`];
  if (g) {
    a.push("--ro-bind", g.common, g.common); open(g.common);
    a.push("--bind", `${g.common}/objects`, `${g.common}/objects`);
    a.push("--bind", g.admin, g.admin); open(g.admin);
    // The branch. SBPL names the ref file, its .lock and its reflog; a bind mount cannot: git writes
    // `<ref>.lock` and renames it over `<ref>`, which needs the DIRECTORY, not the file. So the
    // directory `refs/heads/<ns>/` and `logs/refs/heads/<ns>/` are opened — for a namespaced lane
    // branch (`fleet/…`, `bau/…`) that exposes the other branches of the same namespace, never `main`.
    // A branch directly under refs/heads has no such directory to give: it gets NO branch write, the
    // same answer the profile gives a pane without a lane record.
    if (g.ref) {
      const rel = g.ref;                                  // refs/heads/<ns>/<name>
      const refDir = dirname(`${g.common}/${rel}`);
      const logDir = dirname(`${g.common}/logs/${rel}`);
      if (dirname(rel) !== "refs/heads") {
        mkdirs.push(refDir, logDir);
        a.push("--bind", refDir, refDir, "--bind", logDir, logDir);
        // ...and the siblings that EXIST are bound read-only over themselves: a bind mount point can
        // neither be written nor renamed over (EBUSY), so another lane's loose ref stays put. A
        // sibling that is only packed, or created later, is not covered (named in the docs).
        for (const dir of [refDir, logDir]) {
          let names: string[] = [];
          try { names = readdirSync(dir); } catch { /* the outer shell makes it */ }
          for (const n of names) {
            const f = `${dir}/${n}`;
            if (f !== `${g.common}/${rel}` && f !== `${g.common}/logs/${rel}` && FENCE_PATH_RE.test(f) && !n.endsWith(".lock")) a.push("--ro-bind", f, f);
          }
        }
      }
    }
  }
  for (const d of gitDirs) {
    for (const f of ["hooks", "config", "config.worktree", "commondir", "gitdir"]) if (exists(`${d}/${f}`)) a.push("--ro-bind", `${d}/${f}`, `${d}/${f}`);
  }
  if (g && exists(`${i.cwd}/.git`)) a.push("--ro-bind", `${i.cwd}/.git`, `${i.cwd}/.git`);

  // (C) masks inside the openings, AFTER every opening. Only paths that exist and lie in a mount: a
  // path outside them is already closed, and a mount over a missing path would create it on the host.
  const masked = new Set<string>();
  const mask = (p: string): void => {
    let real: string;
    try { real = realpathSync(p); } catch { return; }
    if (masked.has(real) || !FENCE_PATH_RE.test(real) || !opened.some((r) => under(real, r))) return;
    masked.add(real);
    if (lstatSync(real).isDirectory()) a.push("--tmpfs", real, "--remount-ro", real);
    else a.push("--ro-bind", "/dev/null", real);
  };
  for (const d of new Set([i.fleetDir, ...(i.stateDir ? [i.stateDir] : [])]))
    try { for (const n of readdirSync(d)) if (/^(fleet\.json|\.env)/.test(n)) mask(`${d}/${n}`); } catch { /* no such dir */ }
  const h = i.home;
  for (const p of [`${h}/.ssh`, `${h}/.config/claude-fleet/secrets`, i.keyFile, `${h}/.codex/auth.json`, `${h}/.claude/.credentials.json`,
    `${h}/.claude.json`, `${h}/.config/gh`, `${h}/.cloudflared`, `${h}/.pi/agent/auth.json`, `${h}/.claude/projects`, `${h}/.codex/sessions`,
    `${h}/.pi/agent/sessions`, ...i.denyRoots]) mask(p);
  for (const f of PRIVATE_SCAFFOLD) mask(`${i.cwd}/${f}`);

  // The root is a tmpfs bwrap builds: without this a stray write to a path under home (a parent of some
  // opening, so it exists) would succeed into memory and read like an opening that is not one. Mounts
  // above keep their own flags, so the rw ones stay rw.
  a.push("--remount-ro", "/");
  return { args: a, mkdirs };
}
