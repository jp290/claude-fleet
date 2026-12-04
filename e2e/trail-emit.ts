// The per-check trail: one durable, structured row per check() call.
//
// WHY. check() (harness.ts) is a single choke point that builds ~870 structured results per run
// — name, pass/fail, detail — pushes formatted STRINGS into an array, prints them, and throws
// the structure away. Every run, every lane, ~20 times a day. So "is this check flaky?" is
// answered by a seven-minute same-tree re-run (docs/verify-tiering.md §11.7) instead of a query,
// a red post-land audit row cannot name which checks failed, and nobody can see which checks are
// slow. Fleet records conclusions and discards observations; conclusions rot, observations do not
// (docs/knowledge-currency.md §4-5a). This module keeps the observations.
//
// WHERE, and why not next to the run: e2e-isolated.sh `rm -rf`s its instance dir on SUCCESS, so
// a trail written inside it would vanish on exactly the GREEN runs — the baseline that makes a
// red one legible. The trail is therefore resolved OUTSIDE the instance dir, next to the main
// checkout's other append-only ledgers (audit.jsonl, post-land-audits.jsonl, …). Resolved here,
// inside the harness, so no wrapper needs changing. FLEET_E2E_TRAIL_DIR overrides the location;
// setting it to the empty string disables the trail.
//
// ONE FILE PER RUN, not one appended ledger: three suites can run at once from three lanes, and
// appends from separate processes can interleave into torn lines. A directory of run files has
// exactly one writer per file — no locking, no torn rows, and a killed run keeps what it wrote.
//
// This module writes nothing on import: the file is opened lazily on the first row, so a run
// that emits no checks leaves no empty file behind.
import { spawnSync } from "node:child_process";
import { accessSync, appendFileSync, chmodSync, constants, existsSync, mkdirSync, openSync, readdirSync, readlinkSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stateDirFor } from "../server/state-rule";

// same directory expression as harness.ts's ROOT — deliberately re-derived rather than imported,
// because harness.ts imports THIS module and a cycle would run into its top-level await
const ROOT = resolve(import.meta.dir, "..");

const git = (cwd: string, ...args: string[]): string | null => {
  const p = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return p.status === 0 ? p.stdout.trim() : null;
};

// THREE ANSWERS, NOT TWO. `isWorkTree` returning false folded "this directory is not a work tree"
// together with "git could not be asked at all", and those are not the same fact: the first
// describes the environment correctly, the second means the probe never measured anything. The
// post-land audit is the live instance of the first — its source is a `git archive` extract with
// no `.git` (server.ts#snapshotIntegrationTree builds a git context ONLY for the proportional
// short chain), so `rev-parse --is-inside-work-tree` exits 128 there. Measured 2026-09-08 on a
// stand-in built the same way: the pointer home reads fine, the rev-parse is what says no.
export type WorkTreeVerdict = "yes" | "no" | "git-unavailable";

// How ROOT's `node_modules` answered. The pointer home is the ONLY way a staged instance can name
// the tree under test, so "there is none" (a direct checkout) and "there is one and it is broken"
// (a staged instance whose link is a real directory, or unreadable) must not collapse into one
// word — the second would otherwise read as a direct-checkout run and blame ROOT.
export type PointerState = "symlink" | "absent" | `unreadable:${string}`;

export interface SourceTreeProbe {
  /** the tree under test, or null when none could be named */
  tree: string | null;
  /** the single directory that was asked */
  candidate: string;
  /** whose answer was consulted: the instance's pointer home, or ROOT itself */
  via: "pointer" | "root";
  /** why `tree` is null — null exactly when it is not */
  why: "not-a-work-tree" | "git-unavailable" | null;
}

// The tree under test. A node_modules symlink marks ROOT as a staged wrapper instance, whose own
// git identity belongs to the fixture and must never answer for the tree under test; only the
// symlink target may answer. Without that symlink this is a direct checkout run and ROOT answers.
export const probeSourceTree = (
  root: string,
  linkedNodeModules: string | null,
  verdict: (candidate: string) => WorkTreeVerdict,
): SourceTreeProbe => {
  const via = linkedNodeModules === null ? "root" : "pointer";
  const candidate = linkedNodeModules === null ? root : dirname(linkedNodeModules);
  const v = verdict(candidate);
  return {
    tree: v === "yes" ? candidate : null,
    candidate,
    via,
    why: v === "yes" ? null : v === "git-unavailable" ? "git-unavailable" : "not-a-work-tree",
  };
};

// the boolean face of the same probe, for the caller that wants the tree and not the verdict union
export const resolveSourceTree = (
  root: string,
  linkedNodeModules: string | null,
  isWorkTree: (candidate: string) => boolean,
): string | null =>
  probeSourceTree(root, linkedNodeModules, (c) => (isWorkTree(c) ? "yes" : "no")).tree;

// the classification, split off the spawn so all three answers are reachable without a box that
// happens to be missing a git. `status === null` is the binary never having RUN (ENOENT, or killed
// by a signal); every other exit is git's own answer about the directory, and `false` on exit 0 is
// a real answer too (a bare repo). Reading the first as "no" reports a missing git as a
// correctly-described non-repository — the fold this type exists to undo.
export const workTreeVerdictOf = (status: number | null, spawnFailed: boolean, stdout: string): WorkTreeVerdict =>
  spawnFailed || status === null ? "git-unavailable"
    : status === 0 && stdout.trim() === "true" ? "yes" : "no";

export const gitWorkTreeVerdict = (cwd: string): WorkTreeVerdict => {
  const p = spawnSync("git", ["-C", cwd, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  return workTreeVerdictOf(p.status, !!p.error, p.stdout ?? "");
};

const pointerHome = (): { link: string | null; state: PointerState } => {
  try {
    return { link: readlinkSync(`${ROOT}/node_modules`), state: "symlink" };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "unknown";
    return { link: null, state: code === "ENOENT" ? "absent" : `unreadable:${code}` };
  }
};

const POINTER = pointerHome();
export const TRAIL_SOURCE: SourceTreeProbe = probeSourceTree(ROOT, POINTER.link, gitWorkTreeVerdict);
export const TRAIL_POINTER: PointerState = POINTER.state;
const SRC = TRAIL_SOURCE.tree;

export const TRAIL_SCHEMA = 1;
// the detail string is the only unbounded field in a row — a check is free to hand check() a
// whole transcript. Capped, with the marker below appended so a reader can tell.
export const TRAIL_DETAIL_MAX = 2000;
export const TRAIL_TRUNCATED = "…[truncated]";

export const TRAIL_SUITE = process.env.FLEET_E2E_SUITE ?? "isolated";
export const TRAIL_TREE = SRC ? git(SRC, "rev-parse", "HEAD") : null;
// A sha alone is not a tree identity: two runs on the same sha with different uncommitted work
// are different code, and that is exactly the distinction a flake query turns on. null when no
// tree was resolvable at all (then `tree` is null too and the row claims nothing).
export const TRAIL_DIRTY = SRC && TRAIL_TREE ? (git(SRC, "status", "--porcelain") ?? "") !== "" : null;

// --- WHO STARTED THIS RUN, AND WAS IT EVER OFFERED --------------------------------------------
// The header said WHAT was measured (run, suite, tree, dirty) and nothing about the ACTOR. So
// "were these 14.9 local isolated runs a day ever offered to the helper first?" was answerable
// only by GUESSING across two ledgers: the trail counts the runs, audit.jsonl counts 2–3
// withdrawn and 1–4 abandoned offers a day, and nothing joins them (Staffel 2026-09-17, Rang 2).
// These three fields are that join, written where the run is.
//
// ABSENCE IS A VALUE HERE, and it is the common case: the post-land audit and the land gate run
// with no lane credentials at all, and a field whose source is missing is OMITTED rather than
// written as "" or false — an empty slot would read as a run by nobody, and `offered:false` on a
// run that could not be asked would be a wrong answer, not a missing one.
//
// WHY NOT FLEET_SELF_SLOT DIRECTLY: three wrappers (e2e-isolated.sh, e2e-security.sh,
// acceptance-probe.sh) `unset` the pane's lane credentials before staging, for hermetic reasons
// that have nothing to do with the trail — so by the time this module loads inside the instance
// there is nothing left to read. e2e-stage.sh hands the two facts down under harness-only names
// (FLEET_E2E_SLOT / FLEET_E2E_OFFERED); FLEET_SELF_SLOT is still read as the fallback for a
// wrapper that never stripped it.
export const TRAIL_SLOT: string | null =
  process.env.FLEET_E2E_SLOT || process.env.FLEET_SELF_SLOT || null;

// The branch of the tree under test, from the same SRC the sha comes from — a detached HEAD names
// no branch (`rev-parse --abbrev-ref` answers the literal "HEAD" there), and that is an absent
// source, not a branch called HEAD.
const branchOf = (src: string): string | null => {
  const b = git(src, "rev-parse", "--abbrev-ref", "HEAD");
  return b && b !== "HEAD" ? b : null;
};
export const TRAIL_BRANCH: string | null = SRC ? branchOf(SRC) : null;

// true/false only when e2e-stage.sh could actually ASK the offer door; anything else (no lane
// token, a server that did not answer, a body neither shape matched) leaves the variable unset
// and the field absent. The string is the whole contract between the two files.
export const TRAIL_OFFERED: boolean | null =
  process.env.FLEET_E2E_OFFERED === "true" ? true
    : process.env.FLEET_E2E_OFFERED === "false" ? false : null;

// WHY A ROW CLAIMS NOTHING — the other half of `tree:null`, and the reason this module now keeps a
// probe instead of a boolean. `tree:null` is LEGITIMATE (a post-land audit measures a tree that is
// not a repository, docs/e2e-trail.md §7) and must never be red; but a reader of an anonymous trail
// file could not tell that correctly-described run from a broken pointer home or a missing git,
// and an anonymous row can never serve as flake evidence (trailstats: `unknownRows`). So the loss
// is NAMED rather than removed. Non-null exactly when TRAIL_TREE is null: one statement, two halves.
export const TRAIL_TREE_WHY: string | null = TRAIL_TREE !== null ? null
  : (SRC === null
    ? `no source tree: via=${TRAIL_SOURCE.via} candidate=${TRAIL_SOURCE.candidate}`
      + ` why=${TRAIL_SOURCE.why} pointer=${TRAIL_POINTER}`
    : `source tree ${SRC} resolves but has no HEAD (an indexed snapshot with no commit)`
  ).slice(0, 300);

// a linked worktree's common dir is the MAIN checkout's .git, so every lane's runs land in ONE
// trail — which is what makes "has this check failed on trees that do not contain my change?"
// answerable at all. Only if no tree resolves does the trail fall back to a scratch dir.
// AND IF THE CHECKOUT CANNOT BE WRITTEN. Behind Fleet's fence (server/pi-zai-fence.ts) a seat's
// worktree is the one writable bind; the main checkout is closed, its e2e-trail does not exist and
// none of its parents can be created. Every row of such a run was dropped, and the six trail checks
// were red for the environment — the same "red at the fence, not at the check" that the base fixture
// had. The rows are not lost, only local: the same scratch fallback a tree-less run already uses.
const canWrite = (p: string): boolean => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } };
// The trail is state: it lies in the main checkout's STATE FOLDER (server/state-dir.ts), outside the checkout once
// ./zustand-umzug.sh moved it, the checkout itself before.
export function trailHome(common: string | null, scratch = join(tmpdir(), "fleet-e2e-trail"),
  stateOf: (checkout: string) => string = stateDirFor): string {
  if (!common) return scratch;
  const home = stateOf(dirname(common));
  const dir = join(home, "e2e-trail");
  // an existing trail dir must itself be writable; a missing one needs only its parent to be
  return canWrite(dir) || (!existsSync(dir) && canWrite(home)) ? dir : scratch;
}
const defaultDir = (): string =>
  trailHome(SRC ? git(SRC, "rev-parse", "--path-format=absolute", "--git-common-dir") : null);
const envDir = process.env.FLEET_E2E_TRAIL_DIR;
export const TRAIL_DIR = envDir === "" ? null : (envDir ?? defaultDir());

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
export const TRAIL_RUN = `${TRAIL_SUITE}-${stamp}-${process.pid}`;
export const trailFile = TRAIL_DIR ? join(TRAIL_DIR, `${TRAIL_RUN}.jsonl`) : null;

// --- THE TRAIL'S LIFETIME (direction step 11: every kind of file has a keeper and a lifetime) ---
// One file per run and no keeper: `e2e-trail/` grew without end (1.6 GB on the Mac). Pruned here, at
// the moment Fleet opens the next run's file: a trail file stays while it is within the retention
// (FLEET_E2E_TRAIL_RETENTION_H, default 336 = 14 days) OR among the newest KEEP runs by mtime
// (FLEET_E2E_TRAIL_KEEP, default 300) — the age bound is the rule for how long a trail stays, the
// count bound protects a machine that wakes rarely from losing its whole trail at once. A file is
// removed only when NO active bound keeps it; a bound set to 0 is taken OUT entirely — it neither
// keeps nor removes, and the other bound still governs on its own. Both off means the keeper
// rests: 0 = off, never "keep nothing" (Prüfung 1, D3: KEEP=0 and RETENTION_H=0 removed all 50
// young files — an operator switching a bound off must never get the most aggressive pruning
// instead). A FRACTION of hours counts — 0.5 h is 30 minutes, never a silent floor to 0, which
// would read as "off". An UNREADABLE value ("14d", "soon", whitespace) is not a setting any
// more either (Prüfung 2, D3): silently counting it as off hides the operator's typo. The keeper
// REFUSES to judge — that removes strictly less than taking the default would, the safer of the
// two choices the checker gives — and one line names the value it could not read. A refused
// prune never fails the run.
//
// ONLY files with the run-name shape this module itself writes (<suite>-YYYYMMDDTHHMMSSZ-<pid>.jsonl)
// are ever removed: the name is the proof that Fleet wrote the path, so nothing else in the
// directory is touched. Every removal is logged as one line in <trail-dir>/reap.jsonl (0600). A
// failed prune never fails the run — the trail must not change a run's outcome.
export const TRAIL_RETENTION_H_DEFAULT = 336;
export const TRAIL_KEEP_DEFAULT = 300;
const TRAIL_RUN_FILE = /^[a-z0-9-]+-\d{8}T\d{6}Z-\d+\.jsonl$/;
// Schwellen zur LAUFZEIT: unset/leer → Standard; ein positiver Wert zählt, wie er dasteht
// (Bruchteile eingeschlossen); 0 und Negatives schalten die Grenze AUS (Infinity) — eine
// absichtliche Setzung. Ein UNLESBARER Wert („14d“, „soon“, nur Leerzeichen) ist keine:
// { unreadable } trägt ihn zum Rufer, der verweigert und ihn nennt (Prüfung 2, D3).
const trailNumEnv = (k: string, d: number): { n: number } | { unreadable: string } => {
  const raw = process.env[k];
  if (raw === undefined || raw === "") return { n: d };
  if (raw.trim() === "") return { unreadable: raw }; // keine Zahl drin, nicht still Standard
  const v = Number(raw);
  if (!Number.isFinite(v)) return { unreadable: raw };
  return { n: v > 0 ? v : Infinity }; // 0 und Negatives: aus, wie der Bediener es setzt
};
export interface TrailPruneOut { removed: string[]; bytes: number }
export function trailPrune(dir: string, now = Date.now()): TrailPruneOut {
  const r = trailNumEnv("FLEET_E2E_TRAIL_RETENTION_H", TRAIL_RETENTION_H_DEFAULT);
  const k = trailNumEnv("FLEET_E2E_TRAIL_KEEP", TRAIL_KEEP_DEFAULT);
  if ("unreadable" in r) {
    console.error(`[trail-prune] cannot read FLEET_E2E_TRAIL_RETENTION_H='${r.unreadable}' — the keeper refuses to judge, nothing removed`);
    return { removed: [], bytes: 0 }; // nie läuft ein Lauf über eine Verweigerung
  }
  if ("unreadable" in k) {
    console.error(`[trail-prune] cannot read FLEET_E2E_TRAIL_KEEP='${k.unreadable}' — the keeper refuses to judge, nothing removed`);
    return { removed: [], bytes: 0 };
  }
  const retentionMs = r.n * 3600_000;
  const keep = k.n;
  let entries: { path: string; mtime: number; size: number }[];
  try {
    entries = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && TRAIL_RUN_FILE.test(e.name))
      .map((e) => {
        const st = statSync(join(dir, e.name), { throwIfNoEntry: false });
        return st ? { path: join(dir, e.name), mtime: st.mtimeMs, size: st.size } : null;
      })
      .filter((x): x is { path: string; mtime: number; size: number } => x !== null);
  } catch { return { removed: [], bytes: 0 }; } // a missing dir is nothing to prune
  // youngest first; EQUAL mtimes (a restored directory, four files written within one
  // millisecond) break the tie on the run name's own UTC stamp, not on readdir order —
  // which run survives the count bound must not depend on directory enumeration (Prüfung 1,
  // D4: the same fixture kept different runs on macOS and Linux, 6 of 6 fails on the Mac).
  // The stamp is zero-padded ISO, so byte order is time order; the full name is the last
  // tiebreak and keeps the sort total.
  const stampOf = (p: string): string => /-(\d{8}T\d{6}Z)-\d+\.jsonl$/.exec(p)?.[1] ?? "";
  entries.sort((a, b) => (b.mtime - a.mtime)
    || (stampOf(b.path) > stampOf(a.path) ? 1 : stampOf(b.path) < stampOf(a.path) ? -1 : 0)
    || (b.path > a.path ? 1 : b.path < a.path ? -1 : 0));
  const ageOn = Number.isFinite(retentionMs); // Infinity = the age bound is out
  const keepOn = Number.isFinite(keep);
  const out: TrailPruneOut = { removed: [], bytes: 0 };
  for (const [i, e] of entries.entries()) {
    if (ageOn && now - e.mtime <= retentionMs) continue; // young enough
    if (keepOn && i < keep) continue; // among the newest KEEP — the count protects old evidence
    if (!ageOn && !keepOn) continue; // both bounds out — the keeper rests, nothing is judged
    try {
      rmSync(e.path);
      out.removed.push(e.path);
      out.bytes += e.size;
      appendFileSync(join(dir, "reap.jsonl"),
        `${JSON.stringify({ ts: Date.now(), path: e.path, bytes: e.size, kind: "trail-prune", who: "fleet" })}\n`,
        { mode: 0o600 });
      chmodSync(join(dir, "reap.jsonl"), 0o600);
    } catch { /* a concurrent pruner or a read-only dir: never fail the run over a prune */ }
  }
  return out;
}

// --- WHERE msSincePrev GOES -------------------------------------------------------------------
// msSincePrev says HOW LONG the way from the previous check was, never WHAT it spent it on
// (measured 2026-09-14 on isolated-20260914T043130Z-27323: 217 checks with 3–10 s gaps carry
// 1 070 s, half the run, and the row could not attribute a second of it). So every wait primitive
// the suite shares is timed in exactly four phases, and whatever none of them covered is `rest`.
//
// EXCLUSIVE, BY PRIORITY — not four stopwatches. restartSrv polls with get() and Bun.sleep, paneEnv
// is a loop of tmuxOut and Bun.sleep, and a check may `Promise.all` two fetches: summed stopwatches
// would count one wall-clock second two or three times and `rest` would go negative. Instead every
// start/end of an instrumented call is a transition, and the interval since the previous transition
// is booked to the HIGHEST-priority phase active during it (boot > tmux > http > sleep) or to
// nothing. The four phases therefore never overlap, and `rest = msSincePrev − Σ phases` holds exactly
// — the property e2e/trail.ts asserts on every row of the run.
//
// The call site. Each row names, per phase, the single longest OUTERMOST call and where it was made
// (a get() inside restartSrv is boot's work, not a separate http wait) — and, separately, the site
// whose outermost calls SUM to the most, with their count: a poll loop is forty 250 ms sleeps from
// one line, which the longest single call never names (measured on a partial run 2026-09-14: the
// longest-call sample covered 77 of 506 sleep seconds in the 3–10 s band). The site is the first stack
// frame outside this file and outside harness.ts, so a sleep inside plantScreen names the check
// module that called plantScreen when the stack still holds it; after an await it no longer does,
// and then the harness frame is the honest answer. The Error is created at call time (~0.2 µs) and
// its stack formatted when an outermost call ends (~0.6 µs).
export type Phase = "boot" | "tmux" | "http" | "sleep";
export const PHASE_PRIORITY: readonly Phase[] = ["boot", "tmux", "http", "sleep"];
export type PhaseMs = Record<Phase, number>;
export interface PhaseSite { ms: number; at: string }
export interface PhaseSum extends PhaseSite { n: number }
export interface PhaseCut { ms: PhaseMs; top: Partial<Record<Phase, PhaseSite>>; sum: Partial<Record<Phase, PhaseSum>> }

const zeroPhases = (): PhaseMs => ({ boot: 0, tmux: 0, http: 0, sleep: 0 });

// the first frame outside `self` and `plumbing`, as `path:line` relative to `root`; a `plumbing`
// frame only when nothing else is on the stack. Pure over the stack string, so e2e/trail.ts feeds it one.
export const callSiteOf = (stack: string, root: string, self: string, plumbing: string): string => {
  let fallback = "";
  for (const line of stack.split("\n")) {
    const m = /((?:\/)[^():\s]+):(\d+):\d+\)?$/.exec(line.trim());
    if (!m || !m[1] || !m[2]) continue;
    const file = m[1].startsWith(`${root}/`) ? m[1].slice(root.length + 1) : m[1];
    if (file === self) continue;
    if (file === plumbing) { fallback ||= `${file}:${m[2]}`; continue; }
    return `${file}:${m[2]}`;
  }
  return fallback || "unknown";
};

interface OpenCall { phase: Phase; start: number; outer: boolean; err: Error | null }

// One accountant per run. `now` is injected so the attribution is checkable on a synthetic clock.
export const createPhaseClock = (now: () => number, root: string, self: string, plumbing: string) => {
  const active: PhaseMs = zeroPhases();
  let acc: PhaseMs = zeroPhases();
  let top: Partial<Record<Phase, PhaseSite>> = {};
  let sums = new Map<string, PhaseSum & { phase: Phase }>();
  let last = now();
  let rowStart = last;
  // instrumented calls per phase over the whole run — the multiplier of the per-call overhead
  const calls: PhaseMs = zeroPhases();
  // ...and the subset of them that were OUTERMOST. Only an outermost call can book ms to its phase
  // (an inner one's interval belongs to whatever of equal or higher priority is already running),
  // so this — not `calls` — is the honest answer to "could this process book this phase at all?".
  // e2e/trail.ts's vacuity probe reads it as its own precondition: a unit that drives tmux only
  // through restartSrv makes tmux CALLS and books zero tmux ms, by design, not by regression.
  const booking: PhaseMs = zeroPhases();
  const dominant = (): Phase | null => PHASE_PRIORITY.find((p) => active[p] > 0) ?? null;
  const advance = (t: number): void => {
    const d = dominant();
    if (d && t > last) acc = { ...acc, [d]: acc[d] + (t - last) };
    last = t;
  };
  const begin = (phase: Phase, err: Error | null): OpenCall => {
    const t = now();
    advance(t);
    // outermost = nothing of equal or higher priority already running
    const outer = PHASE_PRIORITY.slice(0, PHASE_PRIORITY.indexOf(phase) + 1).every((p) => active[p] === 0);
    active[phase]++;
    calls[phase]++;
    if (outer) booking[phase]++;
    return { phase, start: t, outer, err };
  };
  const end = (c: OpenCall): void => {
    const t = now();
    advance(t);
    active[c.phase]--;
    if (!c.outer) return;
    const ms = t - Math.max(c.start, rowStart);
    const at = c.err ? callSiteOf(c.err.stack ?? "", root, self, plumbing) : "unknown";
    if (ms > (top[c.phase]?.ms ?? -1)) top = { ...top, [c.phase]: { ms, at } };
    const key = `${c.phase} ${at}`;
    const prev = sums.get(key);
    sums.set(key, { phase: c.phase, at, ms: (prev?.ms ?? 0) + ms, n: (prev?.n ?? 0) + 1 });
  };
  return {
    calls: (): PhaseMs => ({ ...calls }),
    booking: (): PhaseMs => ({ ...booking }),
    timed<T>(phase: Phase, fn: () => Promise<T>, err: Error | null = null): Promise<T> {
      const c = begin(phase, err);
      let p: Promise<T>;
      try { p = fn(); } catch (e) { end(c); throw e; }
      return p.finally(() => end(c));
    },
    // close the row at `t` (the check's own timestamp) and start the next one there
    cut(t: number): PhaseCut {
      advance(t);
      const sum: Partial<Record<Phase, PhaseSum>> = {};
      for (const { phase, at, ms, n } of sums.values())
        if (ms > (sum[phase]?.ms ?? -1)) sum[phase] = { ms, at, n };
      const out: PhaseCut = { ms: acc, top, sum };
      acc = zeroPhases();
      top = {};
      sums = new Map();
      rowStart = t;
      return out;
    },
  };
};

// FLEET_E2E_PHASES=0 switches the whole probe off (no wrapping, no fields) — it exists for the
// with/without overhead measurement and for nothing else.
export const PHASES_ON = process.env.FLEET_E2E_PHASES !== "0";
// DURATIONS FROM A CLOCK THAT ONLY GOES FORWARD (audit 1ea331ea9): msSincePrev and the phases are durations, and a duration read off
// Date.now goes negative when the wall clock is set back while it runs (a time sync that steps). The full audit's one bad row of 6576
// was "one commit per land: four lands …", a check that waits minutes: its phases summed to more than its msSincePrev, so `rest` was
// negative, and with Date.now monotonic the code cannot produce that row. Both now read this clock — whole ms, so the exact sum stays
// exact; a row's `ts` stays wall time, the moment a person can look up.
export const monoMs = (): number => Math.floor(performance.now());
export const phaseClock = createPhaseClock(monoMs, ROOT, "e2e/trail-emit.ts", "e2e/harness.ts");
export const timed = <T>(phase: Phase, fn: () => Promise<T>): Promise<T> =>
  PHASES_ON ? phaseClock.timed(phase, fn, new Error()) : fn();

// Bun.sleep and fetch are wrapped ONCE, here, before any check module runs — the ~560 sleep call
// sites and ~300 direct fetch sites stay untouched. fetch covers post()/get() and every direct call.
let installed = false;
export const installPhaseProbes = (): void => {
  if (installed || !PHASES_ON) return;
  installed = true;
  const sleep = Bun.sleep;
  Bun.sleep = ((ms: number | Date) => phaseClock.timed("sleep", () => sleep(ms), new Error())) as typeof Bun.sleep;
  const f = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      phaseClock.timed("http", () => f(input, init), new Error()),
    f,
  ) as typeof fetch;
};

export interface TrailRow {
  v: number;
  run: string;
  suite: string;
  tree: string | null;
  dirty?: boolean;
  // present exactly when `tree` is null: the reason no tree could be named. A row that claims
  // nothing now says why it claims nothing, in the row itself — a trail file is read long after
  // the tail that produced it is gone.
  treeWhy?: string;
  // THE ACTOR, all three omitted when their source was missing (see the block above): `slot` is
  // the fleet slot that started the run, `branch` the branch of the tree under test, and `offered`
  // whether this run was preceded by a suite offer. Absent in files written before 2026-09-17.
  slot?: string;
  branch?: string;
  offered?: boolean;
  check: string;
  ok: boolean;
  // present (and only ever `true`) on a FAILING check whose exact name stands in e2e/quarantine.json:
  // the suite printed it as QUAR and did not count it, but the observation is kept as what it was —
  // `ok:false` — so a flake query over the trail still sees every red (e2e/harness.ts#check)
  quarantined?: true;
  // NOT the check's own runtime: check() is handed an already-computed boolean, so the only
  // truthful measurement available at the choke point is the time since the previous check
  // returned (on monoMs, never the wall clock) — the cost of getting from there to here. Named for
  // what it is; a field called "ms" would be read as a per-check duration and would be a wrong number.
  msSincePrev: number;
  ts: number;
  detail?: string;
  // where msSincePrev went (see the phase block above): four exclusive phases + `rest`, summing to
  // msSincePrev exactly. Absent in files written before 2026-09-14 and under FLEET_E2E_PHASES=0.
  phases?: PhaseMs & { rest: number };
  // per phase with any outermost call: the longest one inside this row and its call site
  phaseTop?: Partial<Record<Phase, PhaseSite>>;
  // per phase with any outermost call: the site whose calls sum to the most inside this row, and how many
  phaseSum?: Partial<Record<Phase, PhaseSum>>;
}

export const withPhases = (row: TrailRow, cut: PhaseCut): TrailRow => ({
  ...row,
  phases: { ...cut.ms, rest: row.msSincePrev - PHASE_PRIORITY.reduce((s, p) => s + cut.ms[p], 0) },
  ...(Object.keys(cut.top).length > 0 ? { phaseTop: cut.top, phaseSum: cut.sum } : {}),
});

// The actor fields, as a pure function of their three sources — so the omit-when-absent rule is
// testable on ALL its branches and not only on the one the current run happens to be in. An empty
// string is an ABSENT source and never a value: an exported-but-empty FLEET_E2E_SLOT would
// otherwise put `slot:""` in the row, which reads as a run by nobody rather than as a run whose
// actor is unknown. `offered` is the one field where `false` is an ANSWER, so only null omits it.
export const actorFields = (
  slot: string | null,
  branch: string | null,
  offered: boolean | null,
): Pick<TrailRow, "slot" | "branch" | "offered"> => ({
  ...(slot ? { slot } : {}),
  ...(branch ? { branch } : {}),
  ...(offered === null ? {} : { offered }),
});

export const trailRow = (check: string, ok: boolean, detail: string, msSincePrev: number, ts: number,
  quarantined = false): TrailRow => ({
  v: TRAIL_SCHEMA,
  run: TRAIL_RUN,
  suite: TRAIL_SUITE,
  tree: TRAIL_TREE,
  ...(TRAIL_DIRTY === null ? {} : { dirty: TRAIL_DIRTY }),
  ...(TRAIL_TREE_WHY === null ? {} : { treeWhy: TRAIL_TREE_WHY }),
  ...actorFields(TRAIL_SLOT, TRAIL_BRANCH, TRAIL_OFFERED),
  check,
  ok,
  ...(!ok && quarantined ? { quarantined: true as const } : {}),
  msSincePrev,
  ts,
  ...(!ok && detail
    ? { detail: detail.length > TRAIL_DETAIL_MAX ? detail.slice(0, TRAIL_DETAIL_MAX) + TRAIL_TRUNCATED : detail }
    : {}),
});

let fd: number | null = null;
let stopped = false;
let pruned = false;

// The trail is an observation sink hanging off the suite's choke point: it must never change a
// run's outcome. A write that fails stops the trail for the rest of the run instead of throwing
// — the loss is visible as the missing/short file, which e2e/trail.ts asserts on.
// `ts` is the check's wall time, `at` its monoMs reading: msSincePrev and the cut are measured on monoMs, never on `ts`.
export function writeTrailRow(check: string, ok: boolean, detail: string, msSincePrev: number, ts: number, at: number,
  quarantined = false): void {
  // cut BEFORE the early return: a disabled trail must not carry one run's phases into nothing
  const cut = PHASES_ON ? phaseClock.cut(at) : null;
  if (stopped || !trailFile) return;
  try {
    if (fd === null) {
      mkdirSync(dirname(trailFile), { recursive: true });
      // the keeper runs once per process, before the new file opens: prune first, write second
      if (!pruned) {
        pruned = true;
        try { trailPrune(dirname(trailFile)); } catch { /* never fail the run over a prune */ }
      }
      fd = openSync(trailFile, "a");
    }
    const row = trailRow(check, ok, detail, msSincePrev, ts, quarantined);
    writeSync(fd, `${JSON.stringify(cut ? withPhases(row, cut) : row)}\n`);
  } catch {
    stopped = true;
  }
}
