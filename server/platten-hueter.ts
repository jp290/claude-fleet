// THE DISK KEEPERS OF STEP 11, SECOND CUT: four kinds of file that are the owner's, each with a keeper,
// a lifetime and one log line per removal. Each rule is exactly the question the owner said yes to
// (docs/messungen/2026-11-14-platte-und-hueter.md, "Questions for the owner" 1–4); nothing wider.
//
//   1. testinstanz  Claude Code transcripts of seats that ran in a test instance go once that
//                   instance is gone. Run by `testinstanz.sh reap` after it retired the expired ones.
//   2. worktree     a transcript folder whose worktree no longer exists and that nobody touched for
//                   30 days goes, its notebooks kept. Run by the server's tick (server.ts) and by hand.
//   3. chrome       Chrome's leftover app clones older than two days that no running process holds.
//                   Run by the server's tick and by hand.
//   4. veroeffentlichung  a one-time cleanup: the run folders and aborted attempts older than the
//                   last complete publishing run go. Run by hand once with --root <the runs' folder>; see PUBLISHING_OLD_RUNS.
//   5. drops        the uploads of a working directory that no longer exists (server/drops.ts, one folder per
//                   working directory under the state folder) go once nothing in its folder changed for 30
//                   days: rule 2's question, asked of the uploads. A living directory's uploads stay; a
//                   lifetime for them is a setting, FLEET_DROPS_KEEP_DAYS, off unless set. Run by the
//                   server's tick and by hand.
//
// WHAT IS NEVER TOUCHED. A transcript folder's notebooks (`memory/`, and `notizbuecher/` of
// server/notizbuch.ts) stay: the folder loses everything else and is removed only when nothing is
// left. A folder whose recorded working directory cannot be read stays (the folder name is a lossy
// slug of the path, so it never decides anything). A folder of a live seat stays: Fleet's live slots
// are the source of truth — a folder named by a live slot's cwd, or holding a live slot's session id,
// is skipped. Rule 2 refuses to run at all without that list. Rule 1 needs no list: its gate is that
// the instance directory is gone, and a seat whose cwd lies in a removed directory can neither run nor
// be started again (opening a seat on a path needs the path; the 24 h "last seat on this place" resume
// starts in the same cwd). The same holds for rule 2's gone worktree, and its 30 days lie far past
// that 24 h window.
//
// Every removal is one JSON line `{ts, path, bytes, kind, reason, who:"fleet"}` in the log file the
// caller names (persist.ts's reap-line shape), and one printed line. `bytes` is what the tree
// allocates (lstat blocks); for Chrome's clones, which share their blocks on APFS, that is an upper
// bound and the CLI measures the file system's free space before and after instead.
import { appendFileSync, chmodSync, closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync,
  rmSync, rmdirSync, statfsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DROPS_CWD_FILE, dropsCwdOf, dropsKeyOf } from "./drops";

// bytes null: what the removal frees is not knowable per item (Chrome's clones share their blocks).
export type Removal = { path: string; bytes: number | null; kind: string; reason: string };
export type Kept = { path: string; reason: string };
export type KeeperRun = { kind: string; dry: boolean; removed: Removal[]; kept: Kept[]; bytes: number; refused?: string };
export type LiveSeats = { slugs: Set<string>; sessionIds: Set<string> };

const DAY = 24 * 60 * 60 * 1000;
export const WORKTREE_IDLE_MS = 30 * DAY;
export const CHROME_CLONE_MIN_AGE_MS = 2 * DAY;
export const NOTEBOOK_ENTRIES: ReadonlySet<string> = new Set(["memory", "notizbuecher"]);

// Claude Code's folder name for a cwd (server.ts#projDir): every non-alphanumeric character is a dash.
export const slugOf = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, "-");
export const projectsDirOf = (env: Record<string, string | undefined> = process.env): string =>
  env.FLEET_CLAUDE_PROJECTS_DIR ?? join(env.HOME ?? homedir(), ".claude", "projects");

export function liveSeatsOf(seats: ReadonlyArray<{ cwd?: string | null; sessionId?: string | null }>): LiveSeats {
  const live: LiveSeats = { slugs: new Set(), sessionIds: new Set() };
  for (const s of seats) {
    if (s.cwd) live.slugs.add(slugOf(s.cwd));
    if (s.sessionId) live.sessionIds.add(s.sessionId);
  }
  return live;
}

// What a tree allocates, without following a link; and the newest mtime anywhere in it (the folder
// itself included: an added or removed entry moves it).
// A file with more than one link counts once per `seen` set (git's hard-linked object stores in the
// publishing runs: du counts them once, and so does this).
export function treeBytes(p: string, seen: Set<string> = new Set()): number {
  let st;
  try { st = lstatSync(p); } catch { return 0; }
  if (st.nlink > 1 && !st.isDirectory()) {
    const key = `${st.dev}:${st.ino}`;
    if (seen.has(key)) return 0;
    seen.add(key);
  }
  let n = st.blocks * 512;
  if (st.isDirectory()) for (const e of safeList(p)) n += treeBytes(join(p, e), seen);
  return n;
}
export function newestMtime(p: string): number {
  let st;
  try { st = lstatSync(p); } catch { return 0; }
  let n = st.mtimeMs;
  if (st.isDirectory()) for (const e of safeList(p)) n = Math.max(n, newestMtime(join(p, e)));
  return n;
}
function safeList(p: string): string[] {
  try { return readdirSync(p); } catch { return []; }
}

// The working directory each top-level transcript records (Claude Code writes `"cwd":"…"` into its
// rows). Read from the head of each file; a file with no cwd there yields null for the whole folder,
// because one unknown session is enough to leave the folder alone.
const HEAD_BYTES = 1024 * 1024;
const CWD_RE = /"cwd":"((?:[^"\\]|\\.)*)"/;
export function recordedCwds(folder: string): string[] | null {
  const files = safeList(folder).filter((e) => e.endsWith(".jsonl"));
  if (files.length === 0) return null;
  const cwds = new Set<string>();
  for (const f of files) {
    let head = "";
    try {
      const fd = openSync(join(folder, f), "r");
      try {
        const buf = Buffer.alloc(HEAD_BYTES);
        head = buf.subarray(0, readSync(fd, buf, 0, HEAD_BYTES, 0)).toString("utf8");
      } finally { closeSync(fd); }
    } catch { return null; }
    const m = CWD_RE.exec(head);
    if (!m) return null;
    try { cwds.add(JSON.parse(`"${m[1]}"`) as string); } catch { return null; }
  }
  return [...cwds];
}

function logRemoval(log: string | null, r: Removal): void {
  if (!log) return;
  appendFileSync(log, `${JSON.stringify({ ts: Date.now(), path: r.path, bytes: r.bytes, kind: r.kind, reason: r.reason, who: "fleet" })}\n`,
    { mode: 0o600 });
  chmodSync(log, 0o600);
}

function liveHolds(folder: string, live: LiveSeats): boolean {
  if (live.slugs.has(basename(folder))) return true;
  for (const e of safeList(folder)) {
    const id = e.endsWith(".jsonl") ? e.slice(0, -6) : e;
    if (live.sessionIds.has(id)) return true;
  }
  return false;
}

// Removes everything in a transcript folder except its notebooks, then the folder if it is empty.
function removeTranscripts(folder: string): void {
  for (const e of safeList(folder)) if (!NOTEBOOK_ENTRIES.has(e)) rmSync(join(folder, e), { recursive: true, force: true });
  if (safeList(folder).length === 0) rmdirSync(folder);
}
function transcriptBytes(folder: string, seen: Set<string>): number {
  return safeList(folder).filter((e) => !NOTEBOOK_ENTRIES.has(e)).reduce((n, e) => n + treeBytes(join(folder, e), seen), 0);
}
const hasTranscripts = (folder: string): boolean => safeList(folder).some((e) => !NOTEBOOK_ENTRIES.has(e));

function realDir(p: string): boolean {
  try { return lstatSync(p).isDirectory(); } catch { return false; }
}
// One folder that fails (a race, a permission) is kept and named; the run goes on with the next.
function removeFolder(run: KeeperRun, r: Removal, log: string | null, remove: () => void): void {
  try { remove(); } catch (e) { run.kept.push({ path: r.path, reason: `removal failed: ${(e as Error).message}` }); return; }
  logRemoval(log, r);
  run.removed.push(r); run.bytes += r.bytes ?? 0;
}

function realOr(p: string): string {
  try { return resolve(realpathSync(p)); } catch { return resolve(p); }
}

// RULE 1. The test instances under `tiRoot` are `<tiRoot>/fleet-testinstanz-<name>` (testinstanz.sh
// DIR). A transcript folder belongs to one when every cwd it records lies in such a directory (by the
// real path: /tmp is /private/tmp on the Mac); it goes when that directory exists under neither name.
export function testInstanceTranscripts(o: { projectsDir: string; tiRoot: string; dry: boolean; log: string | null;
  live?: LiveSeats | null }): KeeperRun {
  const run: KeeperRun = { kind: "transcript-testinstanz", dry: o.dry, removed: [], kept: [], bytes: 0 };
  const seen = new Set<string>();
  const roots = [...new Set([resolve(o.tiRoot), realOr(o.tiRoot)])];
  const prefixes = roots.map((r) => `${slugOf(r)}-fleet-testinstanz-`);
  for (const name of safeList(o.projectsDir)) {
    if (!prefixes.some((p) => name.startsWith(p))) continue;
    const folder = join(o.projectsDir, name);
    if (!realDir(folder) || !hasTranscripts(folder)) continue;          // a link is never followed
    const cwds = recordedCwds(folder);
    if (!cwds) { run.kept.push({ path: folder, reason: "no recorded cwd" }); continue; }
    const instances = new Set<string>();
    for (const c of cwds) {
      const root = roots.find((r) => c.startsWith(`${r}/fleet-testinstanz-`));
      if (!root) { instances.clear(); break; }
      instances.add(join(root, c.slice(root.length + 1).split("/")[0]));
    }
    if (instances.size === 0) { run.kept.push({ path: folder, reason: "a recorded cwd lies outside the test instances" }); continue; }
    const standing = [...instances].filter((d) => roots.some((r) => existsSync(join(r, basename(d)))));
    if (standing.length) { run.kept.push({ path: folder, reason: `instance still there: ${standing.join(", ")}` }); continue; }
    if (o.live && liveHolds(folder, o.live)) { run.kept.push({ path: folder, reason: "a live seat" }); continue; }
    const r: Removal = { path: folder, bytes: transcriptBytes(folder, seen), kind: run.kind,
      reason: `test instance gone: ${[...instances].join(", ")}` };
    if (o.dry) { run.removed.push(r); run.bytes += r.bytes ?? 0; } else removeFolder(run, r, o.log, () => removeTranscripts(folder));
  }
  return run;
}

// RULE 2. A worktree is `<anything>.worktrees/<name>` (Fleet's branch doors and every other
// `git worktree` family that names its folder so). A folder goes when every cwd it records lies in a
// worktree that no longer exists, nothing in it changed for `idleMs`, and no live seat holds it.
// Test-instance folders are rule 1's and stay out.
const WORKTREE_RE = /^(.*\.worktrees\/[^/]+)/;
export function goneWorktreeTranscripts(o: { projectsDir: string; now: number; idleMs?: number; dry: boolean;
  log: string | null; live: LiveSeats | null; tiRoot?: string }): KeeperRun {
  const run: KeeperRun = { kind: "transcript-worktree", dry: o.dry, removed: [], kept: [], bytes: 0 };
  const seen = new Set<string>();
  if (!o.live) { run.refused = "no list of live seats: nothing looked at"; return run; }
  const idleMs = o.idleMs ?? WORKTREE_IDLE_MS;
  const tiRoots = [...new Set([resolve(o.tiRoot ?? "/tmp"), realOr(o.tiRoot ?? "/tmp")])];
  for (const name of safeList(o.projectsDir)) {
    const folder = join(o.projectsDir, name);
    if (!realDir(folder) || !hasTranscripts(folder)) continue;
    const cwds = recordedCwds(folder);
    if (!cwds) continue;                                               // unknown: not a worktree we can name
    const trees = cwds.map((c) => WORKTREE_RE.exec(c)?.[1] ?? null);
    if (trees.some((t) => t === null)) continue;                       // not every session sat in a worktree
    if (cwds.some((c) => tiRoots.some((r) => c.startsWith(`${r}/fleet-testinstanz-`)))) continue;
    const standing = (trees as string[]).filter((t) => existsSync(t));
    if (standing.length) continue;                                     // the worktree is still there
    const newest = newestMtime(folder);
    if (o.now - newest < idleMs) {
      run.kept.push({ path: folder, reason: `worktree gone, touched ${Math.floor((o.now - newest) / DAY)} days ago` });
      continue;
    }
    if (liveHolds(folder, o.live)) { run.kept.push({ path: folder, reason: "a live seat" }); continue; }
    const r: Removal = { path: folder, bytes: transcriptBytes(folder, seen), kind: run.kind,
      reason: `worktree gone (${[...new Set(trees)].join(", ")}), untouched ${Math.floor((o.now - newest) / DAY)} days` };
    if (o.dry) { run.removed.push(r); run.bytes += r.bytes ?? 0; } else removeFolder(run, r, o.log, () => removeTranscripts(folder));
  }
  return run;
}

// RULE 5. A drops folder names its working directory in `.cwd` (server/drops.ts); a folder without one, or whose name is
// not that directory's key, is not one the upload route made and stays. The folder goes as a whole when its directory
// no longer exists, nothing in it changed for `idleMs` and no live seat sits there. `keepDays` (FLEET_DROPS_KEEP_DAYS,
// dropsKeepDaysOf) is the lifetime of a LIVING directory's uploads: null keeps them all; set, each upload older than it
// goes on its own, `.cwd` and the folder stay.
export const DROPS_IDLE_MS = 30 * DAY;
export function dropsKeepDaysOf(env: Record<string, string | undefined> = process.env): number | null {
  const n = Number(env.FLEET_DROPS_KEEP_DAYS ?? "");
  return env.FLEET_DROPS_KEEP_DAYS && Number.isFinite(n) && n > 0 ? n : null;
}
export function goneCwdDrops(o: { root: string; now: number; idleMs?: number; keepDays?: number | null; dry: boolean;
  log: string | null; live: LiveSeats | null }): KeeperRun {
  const run: KeeperRun = { kind: "drops", dry: o.dry, removed: [], kept: [], bytes: 0 };
  const seen = new Set<string>();
  if (!o.live) { run.refused = "no list of live seats: nothing looked at"; return run; }
  const idleMs = o.idleMs ?? DROPS_IDLE_MS;
  for (const name of safeList(o.root)) {
    const folder = join(o.root, name);
    if (!realDir(folder)) continue;
    const cwd = dropsCwdOf(folder);
    if (!cwd || dropsKeyOf(cwd) !== name) { run.kept.push({ path: folder, reason: "names no working directory" }); continue; }
    if (existsSync(cwd)) {
      if (!o.keepDays) continue;                                       // a living directory's uploads stay
      for (const f of safeList(folder)) {
        if (f === DROPS_CWD_FILE) continue;
        const file = join(folder, f);
        const age = o.now - newestMtime(file);
        if (age < o.keepDays * DAY) continue;
        const r: Removal = { path: file, bytes: treeBytes(file, seen), kind: run.kind,
          reason: `older than ${o.keepDays} days (FLEET_DROPS_KEEP_DAYS), untouched ${Math.floor(age / DAY)} days` };
        if (o.dry) { run.removed.push(r); run.bytes += r.bytes ?? 0; } else removeFolder(run, r, o.log, () => rmSync(file, { recursive: true, force: true }));
      }
      continue;
    }
    const newest = newestMtime(folder);
    if (o.now - newest < idleMs) {
      run.kept.push({ path: folder, reason: `working directory gone, touched ${Math.floor((o.now - newest) / DAY)} days ago` });
      continue;
    }
    if (o.live.slugs.has(slugOf(cwd))) { run.kept.push({ path: folder, reason: "a live seat" }); continue; }
    const r: Removal = { path: folder, bytes: treeBytes(folder, seen), kind: run.kind,
      reason: `working directory gone (${cwd}), untouched ${Math.floor((o.now - newest) / DAY)} days` };
    if (o.dry) { run.removed.push(r); run.bytes += r.bytes ?? 0; } else removeFolder(run, r, o.log, () => rmSync(folder, { recursive: true, force: true }));
  }
  return run;
}

// RULE 3. Chrome clones its app at each launch into `<user dir>/X/com.google.Chrome.code_sign_clone/
// code_sign_clone.XXXXXX/` and a launch that did not end cleanly leaves its clone. A running browser
// keeps a file of its clone open (measured: a running browser's live clone shows in lsof), so "held" is an open
// path inside the clone. Without a reading of open files nothing goes.
export function chromeCloneRoot(env: Record<string, string | undefined> = process.env): string | null {
  if (env.FLEET_CHROME_CLONE_ROOT) return env.FLEET_CHROME_CLONE_ROOT;
  if (process.platform !== "darwin") return null;
  const r = spawnSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" });
  const t = r.status === 0 ? r.stdout.trim() : "";
  return t ? join(dirname(t.replace(/\/+$/, "")), "X", "com.google.Chrome.code_sign_clone") : null;
}
// Every open path of this user's processes that lies under `root` (lsof -Fn: names only, never a
// command line). null when lsof fails: an unknown hold is a hold.
export function openPathsUnder(root: string, lsof: () => { status: number | null; stdout: string } =
  () => spawnSync("lsof", ["-nP", "-w", "-Fn"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 120_000 })): string[] | null {
  const r = lsof();
  if (r.status !== 0) return null;
  const real = realOr(root);
  return r.stdout.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(1))
    .filter((p) => p.startsWith(`${real}/`) || p.startsWith(`${resolve(root)}/`));
}
export function chromeClones(o: { root: string; now: number; minAgeMs?: number; open: string[] | null; dry: boolean;
  log: string | null }): KeeperRun {
  const run: KeeperRun = { kind: "chrome-clone", dry: o.dry, removed: [], kept: [], bytes: 0 };
  if (!existsSync(o.root)) return run;
  if (!o.open) { run.refused = "open files could not be read (lsof): nothing removed"; return run; }
  const minAge = o.minAgeMs ?? CHROME_CLONE_MIN_AGE_MS;
  const real = realOr(o.root);
  for (const name of safeList(o.root)) {
    if (!name.startsWith("code_sign_clone.")) continue;
    const clone = join(o.root, name);
    let st;
    try { st = lstatSync(clone); } catch { continue; }
    if (!st.isDirectory()) continue;
    const age = o.now - st.mtimeMs;
    if (age < minAge) { run.kept.push({ path: clone, reason: "younger than two days" }); continue; }
    const held = o.open.some((p) => p.startsWith(`${join(real, name)}/`) || p.startsWith(`${clone}/`));
    if (held) { run.kept.push({ path: clone, reason: "a running process holds it" }); continue; }
    const r: Removal = { path: clone, bytes: null, kind: run.kind, reason: `left by a launch ${Math.floor(age / DAY)} days ago, held by none` };
    if (o.dry) run.removed.push(r); else removeFolder(run, r, o.log, () => rmSync(clone, { recursive: true, force: true }));
  }
  return run;
}

// RULE 4, A ONE-TIME CLEANUP. The last complete publishing run is lauf-10 with lauf-10-leser,
// quelle-957 and paket-lauf-10; they stay, and so does every file (the .log files, the briefs, the
// name lists) and every folder that is no run (werkzeug, readme, normal, and any other project folder). What goes
// are the run folders before it and the attempts at it, by name — only directories, only these.
// Who keeps the folder after the next run: the seat that makes that run removes the one it replaces
// once its own is complete; this list does not grow by itself.
export const PUBLISHING_OLD_RUNS: readonly string[] = [
  "lauf-1", "lauf-3", "lauf-4", "lauf-5", "lauf-6", "lauf-6-erster-versuch", "lauf-7", "lauf-7-erster-versuch",
  "lauf-7-zweiter-versuch", "lauf-7-probe", "lauf-8", "lauf-9", "lauf-10-abgebrochen-1", "vorprobe-10", "schnell",
];
export const PUBLISHING_LAST_RUN: readonly string[] = ["lauf-10", "lauf-10-leser", "quelle-957", "paket-lauf-10"];
export function publishingOldRuns(o: { dir: string; dry: boolean; log: string | null }): KeeperRun {
  const run: KeeperRun = { kind: "veroeffentlichung-lauf", dry: o.dry, removed: [], kept: [], bytes: 0 };
  const seen = new Set<string>();
  const missing = PUBLISHING_LAST_RUN.filter((n) => !existsSync(join(o.dir, n)));
  if (missing.length) { run.refused = `the last run is not all there (${missing.join(", ")} missing): nothing removed`; return run; }
  for (const name of PUBLISHING_OLD_RUNS) {
    const p = join(o.dir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (!st.isDirectory()) { run.kept.push({ path: p, reason: "not a folder" }); continue; }
    const r: Removal = { path: p, bytes: treeBytes(p, seen), kind: run.kind, reason: "older than the last complete publishing run (lauf-10)" };
    if (o.dry) { run.removed.push(r); run.bytes += r.bytes ?? 0; } else removeFolder(run, r, o.log, () => rmSync(p, { recursive: true, force: true }));
  }
  return run;
}

// THE LIVE SEATS FROM THE SERVER'S STATE FILE, for a run by hand: fleet.json's slots (keyed by id, each
// with cwd and sessionId) and its ended lines (`endeteLinien`: resumable, each with cwd and sessionId).
// /api/sessions serves no session id, so it is not enough. The file also holds credentials: it is parsed
// here and nothing of it but cwd and sessionId leaves this function. null when it cannot be read.
export function liveSeatsFromState(file: string): LiveSeats | null {
  let st: { slots?: unknown; endeteLinien?: unknown };
  try { st = JSON.parse(readFileSync(file, "utf8")) as typeof st; } catch { return null; }
  if (!st.slots || typeof st.slots !== "object") return null;
  const pick = (x: unknown): { cwd: string | null; sessionId: string | null } => {
    const o = (x ?? {}) as { cwd?: unknown; sessionId?: unknown };
    return { cwd: typeof o.cwd === "string" ? o.cwd : null, sessionId: typeof o.sessionId === "string" ? o.sessionId : null };
  };
  const slots = Object.values(st.slots as Record<string, unknown>).map(pick);
  const ended = Array.isArray(st.endeteLinien) ? st.endeteLinien.map(pick) : [];
  return liveSeatsOf([...slots, ...ended]);
}

// WHERE THE TICK RUNS: the production server on the Mac the rules were asked for — the machine's tmux
// socket, no e2e seat root, macOS. FLEET_INSTANCE names the machine on the production servers too
// ("mac", "workhorse"), so it decides nothing; the second host is Linux and was not part of the
// inventory. FLEET_PLATTEN_HUETER_MS sets the period (default 6 h); 0 or anything not positive is off.
export function plattenHueterTick(o: { env: Record<string, string | undefined>; sock: string; platform: string }): number {
  const raw = o.env.FLEET_PLATTEN_HUETER_MS;
  const n = raw === undefined || raw === "" ? 6 * 3600_000 : Number(raw);
  const ms = Number.isFinite(n) && n > 0 ? n : 0;
  return ms > 0 && o.sock === "claudefleet" && !o.env.FLEET_SELF_SEAT_ROOT && o.platform === "darwin" ? ms : 0;
}

// What the server's tick runs: rules 2, 3 and 5, with the server's own slots as the live list. `dropsRoot`: the state
// folder's drops/ (server/drops.ts#dropsRootOf); absent, rule 5 does not run.
export function serverTick(o: { seats: ReadonlyArray<{ cwd?: string | null; sessionId?: string | null }>; log: string;
  now?: number; env?: Record<string, string | undefined>; dropsRoot?: string }): KeeperRun[] {
  const env = o.env ?? process.env;
  const now = o.now ?? Date.now();
  const runs = [goneWorktreeTranscripts({ projectsDir: projectsDirOf(env), now, dry: false, log: o.log, live: liveSeatsOf(o.seats) })];
  if (o.dropsRoot && existsSync(o.dropsRoot))
    runs.push(goneCwdDrops({ root: o.dropsRoot, now, keepDays: dropsKeepDaysOf(env), dry: false, log: o.log, live: liveSeatsOf(o.seats) }));
  const root = chromeCloneRoot(env);
  if (root && existsSync(root)) runs.push(chromeClones({ root, now, open: openPathsUnder(root), dry: false, log: o.log }));
  return runs;
}

export function describeRun(run: KeeperRun): string[] {
  const tag = `[platten-hueter ${run.kind}]`;
  if (run.refused) return [`${tag} REFUSED — ${run.refused}`];
  const verb = run.dry ? "would remove" : "removed";
  return [
    ...run.removed.map((r) => `${tag} ${verb} ${r.path} — ${r.bytes === null ? "shared blocks" : `${(r.bytes / 1048576).toFixed(1)} MiB`}, ${r.reason}`),
    `${tag} ${run.removed.length} ${verb} · ${run.removed.some((r) => r.bytes === null) ? "shared blocks, the file system's free space says what went" : `${(run.bytes / 1073741824).toFixed(2)} GiB allocated`} · ${run.kept.length} kept${
      run.kept.length ? ` (${summarize(run.kept)})` : ""}`,
  ];
}
function summarize(kept: Kept[]): string {
  const by = new Map<string, number>();
  for (const k of kept) { const key = k.reason.replace(/\d+ days ago/, "N days ago").replace(/: .*/, ""); by.set(key, (by.get(key) ?? 0) + 1); }
  return [...by].map(([k, n]) => `${n} ${k}`).join(", ");
}

function freeBytes(p: string): number | null {
  try { const s = statfsSync(p); return s.bavail * s.bsize; } catch { return null; }
}

// THE CLI: `bun server/platten-hueter.ts <rule> [--dry-run] [--log <file>] [--root <dir>] [--state <dir>]`.
// worktree and drops read the live seats from <--state or STATE_DIR>/fleet.json; without them they refuse.
if (import.meta.main) {
  const args = process.argv.slice(2);
  const rule = args[0];
  const dry = args.includes("--dry-run");
  const opt = (k: string): string | undefined => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const { STATE_DIR } = await import("./state-dir");
  const { dropsRootOf } = await import("./drops");
  const log = opt("--log") ?? join(STATE_DIR, "platten-hueter.reap.jsonl");
  const now = Date.now();
  const projectsDir = projectsDirOf();
  let run: KeeperRun;
  const measureAt = rule === "chrome" ? (opt("--root") ?? chromeCloneRoot() ?? projectsDir)
    : rule === "veroeffentlichung" ? (opt("--root") ?? projectsDir) : projectsDir;
  const freeBefore = freeBytes(measureAt);
  if (rule === "tick") {
    // The server's tick (server.ts#tickPlattenHueter): its live slots arrive as JSON on stdin, and the
    // run happens in this child so a first large cleanup never holds the server's event loop.
    const seats = JSON.parse(await Bun.stdin.text()) as { cwd?: string | null; sessionId?: string | null }[];
    let refused = false;
    for (const r of serverTick({ seats, log, now, dropsRoot: dropsRootOf(STATE_DIR) })) {
      refused ||= Boolean(r.refused);
      if (r.removed.length || r.refused) for (const l of describeRun(r)) console.log(l);
    }
    process.exit(refused ? 3 : 0);
  }
  if (rule === "testinstanz") {
    run = testInstanceTranscripts({ projectsDir, tiRoot: opt("--root") ?? process.env.FLEET_TI_ROOT ?? "/tmp", dry, log });
  } else if (rule === "worktree") {
    run = goneWorktreeTranscripts({ projectsDir, now, dry, log, live: liveSeatsFromState(join(opt("--state") ?? STATE_DIR, "fleet.json")) });
  } else if (rule === "drops") {
    run = goneCwdDrops({ root: opt("--root") ?? dropsRootOf(STATE_DIR), now, keepDays: dropsKeepDaysOf(), dry, log,
      live: liveSeatsFromState(join(opt("--state") ?? STATE_DIR, "fleet.json")) });
  } else if (rule === "chrome") {
    const root = opt("--root") ?? chromeCloneRoot();
    if (!root) { console.log("[platten-hueter chrome-clone] no clone folder on this host"); process.exit(0); }
    run = chromeClones({ root, now, open: openPathsUnder(root), dry, log });
  } else if (rule === "veroeffentlichung") {
    // the publishing runs lie in a folder of this machine that no tracked file names: the caller names it
    const dir = opt("--root");
    if (!dir) { console.error("[platten-hueter veroeffentlichung] name the folder of the publishing runs with --root <dir>: it is a folder of this machine, and no default stands in the repo"); process.exit(2); }
    run = publishingOldRuns({ dir, dry, log });
  } else {
    console.error("usage: bun server/platten-hueter.ts testinstanz|worktree|drops|chrome|veroeffentlichung|tick [--dry-run] [--log <file>] [--root <dir>, required for veroeffentlichung] [--state <dir>]");
    process.exit(2);
  }
  for (const l of describeRun(run)) console.log(l);
  const freeAfter = freeBytes(measureAt);
  if (!dry && freeBefore !== null && freeAfter !== null)
    console.log(`[platten-hueter ${run.kind}] file system free: ${(freeBefore / 1e9).toFixed(2)} → ${(freeAfter / 1e9).toFixed(2)} GB`);
  process.exit(run.refused ? 3 : 0);
}
