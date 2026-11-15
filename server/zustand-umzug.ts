import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync,
  writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DROPS_CWD_FILE, DROPS_DIR, dropsCwdOf, dropsKeyOf, ensureDropsDir } from "./drops";
import { accountHome, outsideStateDirOf, stateDirChoice } from "./state-rule";

// THE MOVE OF A FLEET'S STATE OUT OF ITS CHECKOUT (direction step 8; server/state-dir.ts holds the rule the server follows).
// `./zustand-umzug.sh` lists, `./zustand-umzug.sh --move` moves. What it looks at is exactly what git shows ignored or
// untracked in the checkout, so nothing personal can hide from the list; each entry gets one kind:
//   state      Fleet's own, moved: the server's files and ledgers, the folders of seats and packs, the binding in .env with
//              its backups, the owner's own texts (OWNER.md, rulebook/), server.log
//   uploads    drops/: the uploads an older server put into the checkout, moved FILE BY FILE into the state folder's
//              drops/ (server/drops.ts): a loose file (the old place, `<cwd>/drops/<name>` of a seat working in this
//              checkout) into this checkout's own folder `drops/<key>/`, a seat's folder `drops/<key>/` (a server that still
//              kept its state here) into the folder of the same name. The server reads an old line from there too
//   service    a log a service manager opens by the path in its unit (watchdog.log, fleet-sync.log): it stays until the
//              unit names a path outside the checkout, because the running unit would write into the moved file and the
//              next start would make a new one here
//   harness    a harness reads it from the project folder (.claude/settings.local.json, .codex/, .agents/, CLAUDE.md):
//              it is this checkout's configuration and stays
//   build      rebuilt from code (node_modules/, public/*.js, graphify-out/): stays
//   litter     neither state nor code (loose screenshots, .playwright-mcp/): stays, listed so it can be cleared by hand
//   unknown    none of these: stays, and the list says so, so a new kind is seen instead of carried along unasked
// The move stops nothing by itself and refuses while a Fleet server holds this state (its fleet.pid names a live
// server.ts) — unless only uploads are left to move: a running server only adds new names to a drops folder, so moving
// the old ones beside it is safe —, when a target name exists already, and across file systems (a rename keeps every inode, so a pane that
// still writes into its stream keeps writing into the moved file; a copy would not). Each moved name is one line in
// <target>/umzug.jsonl, so the way back is the same renames read backwards.
export type UmzugArt = "state" | "service" | "uploads" | "harness" | "build" | "litter" | "unknown";
export type UmzugEintrag = { readonly path: string; readonly art: UmzugArt; readonly dir: boolean };

const STATE_FILES = new Set(["fleet.json", "fleet.pid", "tmux-server", "agenten.json", "setup-bausteine.json",
  "vertrauen-gesetzt.json", "post-land-audit-queue.json", "deploy-inflight.json", "k15-eigenes.json",
  ".fleet-sync-status.json", "server.log", "OWNER.md", ".env"]);
const STATE_DIRS = new Set(["streams", "eigene-packs", "orchestrator-start", "sitz-kosten", "sitz-skills", "sitz-start",
  "start-fassungen", "e2e-trail", "rulebook"]);
const SERVICE_LOGS = new Set(["watchdog.log", "fleet-sync.log"]);
// the uploads an older server put into this checkout (see the head of this file)
const UPLOADS = /^drops\/?$/;
const HARNESS = [/^\.claude\/settings\.local\.json$/, /^\.claude\/?$/, /^\.codex\//, /^\.codex\/?$/, /^\.agents\/?$/, /^CLAUDE\.md$/];
const BUILD = [/^node_modules\/?$/, /^public\/[^/]+\.js(\.map)?$/, /^graphify-out\/?$/];
const LITTER = [/^[^/]+\.(png|jpe?g|webp|gif)$/i, /^\.playwright-mcp\/?$/];

export function artOf(path: string): UmzugArt {
  const name = path.replace(/\/$/, "");
  if (SERVICE_LOGS.has(name)) return "service";
  if (UPLOADS.test(path)) return "uploads";
  if (HARNESS.some((r) => r.test(path))) return "harness";
  if (BUILD.some((r) => r.test(path))) return "build";
  if (LITTER.some((r) => r.test(path))) return "litter";
  if (name.includes("/")) return "unknown";
  if (STATE_FILES.has(name) || STATE_DIRS.has(name)) return "state";
  // the ledgers and their generations (audit.jsonl, audit.jsonl.1, audit.jsonl.archive), the state file's own
  // generations (fleet.json.bak, .corrupt, .<pid>.tmp) and the binding's backups (.env.bak-…)
  if (/^[a-z0-9][a-z0-9.-]*\.jsonl(\.[0-9]+|\.archive)?$/.test(name)) return "state";
  if (/^(fleet\.json|post-land-audit-queue\.json|deploy-inflight\.json|tmux-server|k15-eigenes\.json|\.fleet-sync-status\.json)[.-]/.test(name)) return "state";
  if (/^\.env\./.test(name)) return "state";
  return "unknown";
}

// every entry git shows ignored (!!) or untracked (??) at the top of the checkout's status, collapsed as git collapses
export function gitEintraege(checkout: string): UmzugEintrag[] {
  const run = Bun.spawnSync(["git", "-C", checkout, "status", "--ignored", "--porcelain=v1", "-z", "--untracked-files=normal"],
    { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  if (run.exitCode !== 0) throw new Error(`git status in ${checkout} failed: ${run.stderr.toString().trim()}`);
  return run.stdout.toString().split("\0").filter((l) => l.startsWith("!! ") || l.startsWith("?? "))
    .map((l) => ({ path: l.slice(3), ignored: l.startsWith("!! ") }))
    // an untracked (not ignored) entry that is not Fleet's state is work in progress, not this command's business
    .filter((e) => e.ignored || artOf(e.path) !== "unknown")
    .map(({ path }) => ({ path, art: artOf(path), dir: path.endsWith("/") }));
}

export function targetOf(checkout: string, env: Record<string, string | undefined> = process.env): string {
  return env.FLEET_STATE_DIR ? resolve(env.FLEET_STATE_DIR) : outsideStateDirOf(checkout, accountHome(env));
}

// a Fleet server holds this state: its fleet.pid names a live process that runs server.ts. Its command line is read
// only to be tested, never printed: a pane's line carries its credentials.
export function serverHaelt(dir: string): number | null {
  let pid: number;
  try { pid = Number(readFileSync(join(dir, "fleet.pid"), "utf8").split("\n")[0].replace(/[^0-9]/g, "")); } catch { return null; }
  if (!Number.isInteger(pid) || pid <= 1) return null;
  try { process.kill(pid, 0); } catch { return null; }
  const args = Bun.spawnSync(["ps", "-p", String(pid), "-o", "args="]).stdout.toString();
  return /server\.ts/.test(args) ? pid : null;
}

const device = (p: string): number | null => { try { return lstatSync(p).dev; } catch { return null; } };
const nearestExisting = (p: string): string => { let d = p; while (!existsSync(d) && dirname(d) !== d) d = dirname(d); return d; };

// ONE UPLOAD'S MOVE: from its place in the checkout's drops/ to its place under the target's drops/, and the working
// directory whose folder it goes into (that folder is made with its `.cwd` before the first rename)
export type UploadMove = { from: string; to: string; cwd: string };
export type UmzugPlan = { checkout: string; target: string; now: string; why: string; eintraege: UmzugEintrag[];
  uploads: UploadMove[]; hindernisse: string[] };

const isDir = (p: string): boolean => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
const list = (p: string): string[] => { try { return readdirSync(p).sort(); } catch { return []; } };

// every upload in `<checkout>/drops`: a loose entry goes into the checkout's own folder; a folder that names its working
// directory (`.cwd`) under the very key that directory has goes, file by file, into the folder of the same name. A folder
// without that is a loose entry like any other: nothing is guessed from a name.
export function uploadMoves(checkout: string, target: string): UploadMove[] {
  const from = join(checkout, DROPS_DIR), to = join(target, DROPS_DIR);
  let own: string;
  try { own = realpathSync(checkout); } catch { own = resolve(checkout); }
  const moves: UploadMove[] = [];
  for (const n of list(from)) {
    const at = join(from, n);
    const cwd = isDir(at) ? dropsCwdOf(at) : null;
    if (cwd && dropsKeyOf(cwd) === n) {
      for (const f of list(at)) if (f !== DROPS_CWD_FILE) moves.push({ from: join(at, f), to: join(to, n, f), cwd });
    } else moves.push({ from: at, to: join(to, dropsKeyOf(own), n), cwd: own });
  }
  return moves;
}

export function plan(checkout: string, env: Record<string, string | undefined> = process.env): UmzugPlan {
  const target = targetOf(checkout, env);
  const choice = stateDirChoice(checkout, env, accountHome(env));
  const eintraege = gitEintraege(checkout);
  const hindernisse: string[] = [];
  if (stateDirChoice(checkout, { ...env, FLEET_STATE_DIR: undefined }, accountHome(env)).why === "copy")
    hindernisse.push(`${checkout} is no main checkout (a copy or a linked worktree): its server keeps its state beside it and would not follow a move`);
  if (resolve(target) === resolve(checkout) || resolve(target).startsWith(`${resolve(checkout)}/`))
    hindernisse.push(`the target ${target} lies in the checkout`);
  const moving = eintraege.filter((e) => e.art === "state");
  const uploads = eintraege.some((e) => e.art === "uploads") ? uploadMoves(checkout, target) : [];
  // only the state needs the server stopped (see the head of this file)
  if (moving.length) for (const dir of new Set([checkout, target])) {
    const pid = serverHaelt(dir);
    if (pid) hindernisse.push(`a Fleet server (pid ${pid}) holds ${join(dir, "fleet.pid")}: stop it first, and whatever restarts it (the watchdog)`);
  }
  for (const e of moving) if (existsSync(join(target, e.path.replace(/\/$/, "")))) hindernisse.push(`${join(target, e.path)} exists already`);
  for (const u of uploads) if (existsSync(u.to)) hindernisse.push(`${u.to} exists already`);
  const from = device(checkout), to = device(nearestExisting(target));
  if ((moving.length || uploads.length) && from !== null && to !== null && from !== to)
    hindernisse.push(`${target} is on another file system than the checkout: choose a FLEET_STATE_DIR on the same one`);
  return { checkout, target, now: choice.dir, why: choice.why, eintraege, uploads, hindernisse };
}

const ART_TEXT: Record<UmzugArt, string> = {
  state: "moves — Fleet's state",
  uploads: "moves — uploads, file by file into the state folder's drops/, where the server serves them from",
  service: "stays — a service manager writes it by the path in its unit; point the unit's log path outside the checkout, then move it by hand",
  harness: "stays — a harness reads it from the project folder",
  build: "stays — build output, made again from code",
  litter: "stays — neither state nor code; clear it by hand",
  unknown: "stays — of no known kind; look at it",
};

export function liste(p: UmzugPlan): string {
  const lines = [`checkout       ${p.checkout}`, `state now      ${p.now} (${p.why})`, `state after    ${p.target}`];
  for (const art of ["state", "uploads", "service", "harness", "build", "litter", "unknown"] as UmzugArt[]) {
    const es = p.eintraege.filter((e) => e.art === art);
    if (!es.length) continue;
    lines.push("", `${es.length} ${ART_TEXT[art]}`, ...es.map((e) => `  ${e.path}`));
  }
  if (p.hindernisse.length) lines.push("", "the move would refuse:", ...p.hindernisse.map((h) => `  ${h}`));
  else lines.push("", `nothing stands in the way: \`./zustand-umzug.sh --move\` renames the ${p.eintraege.filter((e) => e.art === "state").length} state entries`
    + ` and the ${p.uploads.length} uploads into ${p.target}`);
  lines.push("", "a seat started before the move keeps the old paths it was started with (its skills folder, its start text) until its next start");
  return lines.join("\n");
}

export function umziehen(p: UmzugPlan, now = Date.now()): string[] {
  if (p.hindernisse.length) throw new Error(`refused:\n${p.hindernisse.map((h) => `  ${h}`).join("\n")}`);
  mkdirSync(p.target, { recursive: true, mode: 0o700 });
  const journal = openSync(join(p.target, "umzug.jsonl"), "a", 0o600);
  // the uploads first; then the state, fleet.json last: the server follows the folder that holds it (server/state-dir.ts,
  // rule 3), so until the last rename the old layout stays in force, and a failure on the way rolls every rename back
  const order = p.eintraege.filter((x) => x.art === "state").map((e) => e.path.replace(/\/$/, ""))
    .sort((a, b) => Number(a === "fleet.json") - Number(b === "fleet.json"));
  const steps: { from: string; to: string; rel: string; cwd?: string }[] = [
    ...p.uploads.map((u) => ({ ...u, rel: u.from.slice(p.checkout.length + 1) })),
    ...order.map((rel) => ({ from: join(p.checkout, rel), to: join(p.target, rel), rel })),
  ];
  const done: { from: string; to: string; rel: string }[] = [];
  try {
    for (const st of steps) {
      if (st.cwd) ensureDropsDir(join(p.target, DROPS_DIR), st.cwd);
      renameSync(st.from, st.to);
      // in `done` the moment the rename went through, so a journal write that fails after it still rolls it back
      done.push(st);
      writeSync(journal, `${JSON.stringify({ ts: now, from: st.from, to: st.to })}\n`);
    }
  } catch (e) {
    const back: string[] = [], stuck: string[] = [];
    for (const st of [...done].reverse()) {
      try { renameSync(st.to, st.from); } catch { stuck.push(st.rel); continue; }
      back.push(st.rel);
      try { writeSync(journal, `${JSON.stringify({ ts: now, from: st.to, to: st.from, back: true })}\n`); } catch { /* the rename back stands */ }
    }
    throw new Error(`the move stopped at a rename (${(e as Error).message}); ${back.length} entries went back to ${p.checkout}`
      + (stuck.length ? `, and these stayed in ${p.target}: ${stuck.join(", ")}` : ", the checkout is as it was"));
  } finally { closeSync(journal); }
  // the emptied upload folders of the checkout: a seat's folder keeps only its `.cwd`, which the target has its own of
  const drops = join(p.checkout, DROPS_DIR);
  if (p.uploads.length) {
    for (const n of list(drops)) {
      const at = join(drops, n);
      if (isDir(at) && list(at).every((f) => f === DROPS_CWD_FILE)) rmSync(at, { recursive: true, force: true });
    }
    try { rmdirSync(drops); } catch { /* not empty: what stayed is named by the next list */ }
  }
  return done.map((d) => d.rel);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--checkout");
  if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith("--"))) { console.error("zustand-umzug: --checkout needs a folder"); process.exit(2); }
  const checkout = resolve(at >= 0 ? args[at + 1] : join(import.meta.dir, ".."));
  const unknownArg = args.filter((a, i) => a !== "--move" && a !== "--list" && a !== "--checkout" && args[i - 1] !== "--checkout");
  if (unknownArg.length) { console.error(`zustand-umzug: unknown argument ${unknownArg[0]} (--list | --move [--checkout <dir>])`); process.exit(2); }
  let p: UmzugPlan;
  try { p = plan(checkout); } catch (e) { console.error(`zustand-umzug: ${checkout} cannot be listed: ${(e as Error).message}`); process.exit(2); }
  if (!args.includes("--move")) { console.log(liste(p)); process.exit(0); }
  try {
    const moved = umziehen(p);
    console.log(`moved ${moved.length} entries from ${p.checkout} to ${p.target}; each rename is a line in ${join(p.target, "umzug.jsonl")}`);
    const after = stateDirChoice(checkout);
    console.log(`the server now starts on ${after.dir} (${after.why})`);
    if (after.why === "env") console.log("FLEET_STATE_DIR chose it: set the same FLEET_STATE_DIR where the server starts (its unit, the watchdog's environment), or it starts on an empty folder");
  } catch (e) { console.error(String((e as Error).message ?? e)); process.exit(1); }
}
