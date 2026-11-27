// THE UNIT SUITE AS A UNIT OF THE FULL AUDIT (server/audit-unit-suite.ts says why). The unit `unit-suite` is in the
// runner's table only with FLEET_E2E_UNIT_SUITE=1, which the helper daemon sets for a full audit's scope; every other
// run (a merge check, a lane preview, a hand run) has no such unit, and an unfiltered run without the variable passes
// this step by without a check.
//
// WHAT RUNS is the command a merge check's `local` job runs (ci/unit-tests.ts#unitTestCommand of the SOURCE tree, read
// from that tree, never a copy of its list): the same files, the same four workers, the same company. It runs in the
// source tree the instance was staged from (the one hop of the instance's node_modules link, e2e-stage.sh), with the
// environment this wrapper started with minus what the instance added: no FLEET_* of the instance's server, no
// instance directory on PATH, its own TMPDIR and suite lock, so no unit test can reach the instance or wait for the lock
// the wrapper holds.
//
// WHAT IT REPORTS: every `(pass)`/`(fail)` line of bun is one check, named `unit-suite — <file> > <test>`; an error
// outside any test (bun's `# Unhandled error between tests`) is a red check of its file; and the summary
// (server/audit-unit-suite.ts#unitSuiteSummary) comes last; its counts also go to `countsLine`, which the runner prints
// after its verdict, where the audit row reads them. The summary is red only when the run itself broke: no
// command could be derived, nothing ran, the queue left files unclaimed, or bun exited red without naming a test. A
// red test is red as itself, never twice.
//
// NO LIMIT OF ITS OWN: the shard's limit is the helper's suite limit, and a run killed there ends and says so as every
// shard does (helper-daemon/daemon.ts reaps this child by its cwd in the clone).
import { mkdirSync, readlinkSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { UNIT_SUITE_ENV, unitSuiteCountsLine, unitSuiteSummary } from "../server/audit-unit-suite";

export interface BunTestResult { file: string; name: string; ok: boolean; detail?: string }
export interface BunTestLog {
  /** a red test carries bun's own failure text as `detail` (`failureText`) */
  tests: BunTestResult[];
  /** files with an error outside any test, in the order they appeared, each with bun's text of it */
  errored: { file: string; detail: string }[];
  /** every file a header named */
  files: string[];
  /** the queue's own sentence that files never ran (ci/unit-tests.ts#queueCmd), or null */
  queueShort: string | null;
}

const FILE_HEADER = /^(\S.*\.(?:test|spec|_test|_spec)\.[cm]?[jt]sx?):$/;
const RESULT = /^\((pass|fail)\) (.*?)(?: \[[\d.]+m?s\])?$/;
const ERROR_BLOCK = "# Unhandled error between tests";
const ERROR_RULE = /^-{5,}$/;
const QUEUE_LINE = /^unit queue: /;
// how much of bun's text a red check carries: the first stack lines only, every line and the whole cut short, so a
// suite log with many reds stays a log (e2e/fail-detail.ts cuts a detail at 1500 again)
export const DETAIL_STACK_LINES = 3;
export const DETAIL_LINE_MAX = 300;
export const DETAIL_MAX = 1200;
// lines kept before a result: bun prints a red test's text right before its `(fail)` line, after whatever it logged
const PENDING_MAX = 200;

/** bun's text of one failure, out of the lines it printed before it: from the source line its caret points at (bun's
 *  code frame), the error with expected/received, and the first stack lines; without a frame, the error line on, and
 *  without one, the last lines. What the test logged before it stays out. */
export function failureText(lines: string[]): string {
  const caret = lines.findLastIndex((l) => /^\s*\^\s*$/.test(l));
  const errorLine = lines.findLastIndex((l) => /^(?:error|[A-Z]\w*(?:Error|Exception))\b/.test(l));
  const from = caret > 0 && /^\s*\d+ \| /.test(lines[caret - 1]!) ? caret - 1
    : caret >= 0 ? caret + 1 : errorLine >= 0 ? errorLine : Math.max(0, lines.length - 15);
  const out: string[] = [];
  let stack = 0;
  for (const line of lines.slice(from)) {
    if (/^\s*\^\s*$/.test(line)) continue;
    if (/^\s+at /.test(line) && ++stack > DETAIL_STACK_LINES) continue;
    out.push(line.length > DETAIL_LINE_MAX ? `${line.slice(0, DETAIL_LINE_MAX)}…` : line);
  }
  while (out.length && !out.at(-1)!.trim()) out.pop();
  while (out.length && !out[0]!.trim()) out.shift();
  const text = out.join("\n");
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text;
}

/** bun's test output, as a merge check's `local` log carries it: a header per file, one line per test, a red test's
 *  text right before its line, a timeout's note right after it, an error outside a test between two rules */
export function parseBunTestLog(text: string): BunTestLog {
  const tests: BunTestResult[] = [];
  const errored: { file: string; detail: string }[] = [];
  const files: string[] = [];
  let file = "";
  let queueShort: string | null = null;
  let pending: string[] = [];
  // the lines of an error outside a test while its block is open: null before its first rule, then the lines
  let block: string[] | null | undefined;
  let lastFail: BunTestResult | null = null;
  // An open block holds every line up to its closing rule, so a `(pass)`/`(fail)` line inside an error's own message is
  // no test (main counted it; bun's own count does not).
  const closeBlock = (): void => {
    if (block?.length) {
      const e = errored.find((x) => x.file === file)!;
      const d = [e.detail, failureText(block)].filter(Boolean).join("\n");
      e.detail = d.length > DETAIL_MAX ? `${d.slice(0, DETAIL_MAX - 1)}…` : d;
    }
    block = undefined;
  };
  for (const line of text.replaceAll("\r", "").split("\n")) {
    if (block !== undefined) {
      if (ERROR_RULE.test(line)) {
        if (block === null) { block = []; continue; }
        closeBlock();
        continue;
      }
      // a block whose bun died before its closing rule (a kill, a crash) ends where the worker's next bun begins, or at
      // the queue's own sentence (ci/unit-tests.ts#queueCmd), so it never takes that file's lines or the run's verdict
      if (block !== null && !FILE_HEADER.test(line) && !/^bun test v/.test(line) && !QUEUE_LINE.test(line)) { block.push(line); continue; }
      closeBlock();
    }
    const h = FILE_HEADER.exec(line);
    if (h) { file = h[1]!.replace(/^\.\//, ""); if (!files.includes(file)) files.push(file); pending = []; lastFail = null; continue; }
    const r = RESULT.exec(line);
    if (r) {
      const t: BunTestResult = { file, name: r[2]!, ok: r[1] === "pass" };
      if (!t.ok) t.detail = failureText(pending);
      tests.push(t);
      lastFail = t.ok ? null : t;
      pending = [];
      continue;
    }
    // `  ^ this test timed out after 30ms.` belongs to the red line above it
    if (lastFail && /^ {2}\^ /.test(line)) { lastFail.detail = [lastFail.detail, line.trim()].filter(Boolean).join("\n"); continue; }
    lastFail = null;
    if (line.startsWith(ERROR_BLOCK)) {
      block = null;
      if (!errored.some((e) => e.file === file)) errored.push({ file, detail: "" });
      continue;
    }
    if (QUEUE_LINE.test(line)) queueShort = line;
    pending.push(line);
    if (pending.length > PENDING_MAX) pending = pending.slice(-PENDING_MAX);
  }
  // a block bun never closed (the log was cut) keeps what it had; a block with no text names bun's own header
  closeBlock();
  for (const e of errored) if (!e.detail) e.detail = ERROR_BLOCK;
  return { tests, errored, files, queueShort };
}

/** the environment of the unit tests: the wrapper's, without what the instance put on top of it */
export function unitSuiteEnv(env: Record<string, string | undefined>, instance: string, tmp: string): Record<string, string> {
  const out: Record<string, string> = {};
  // compared by the real path as well (on macOS a TMPDIR under /var is /private/var to Bun's import.meta.dir), resolved
  // through the nearest part that exists, because a PATH entry the instance names may not exist yet
  const real = (p: string): string => {
    let head = resolve(p), rest = "";
    for (;;) {
      try { return rest ? join(realpathSync(head), rest) : realpathSync(head); } catch {
        const up = dirname(head);
        if (up === head) return resolve(p);
        rest = rest ? join(basename(head), rest) : basename(head);
        head = up;
      }
    }
  };
  const roots = [...new Set([resolve(instance), real(instance)])];
  const inside = (p: string): boolean => [resolve(p), real(p)].some((a) => roots.some((r) => a === r || a.startsWith(r + sep)));
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    // the instance's server env (e2e-isolated.sh#SRV_ENV) and the runner's own labels are all FLEET_*; the runner
    // credential stays, because a merge check's `local` job has it too
    if (k.startsWith("FLEET_") && k !== "FLEET_CI_RUNNER") continue;
    // bun hides its `(pass)` lines under these (ci/unit-tests.ts unsets them in the queue too)
    if (k === "CLAUDECODE" || k === "AGENT" || k === "REPL_ID") continue;
    // anything else the wrapper pointed into the instance (CODEX_HOME, e2e-isolated.sh) — a merge check's job has none of it
    if (k !== "PATH" && v.startsWith("/") && inside(v)) continue;
    out[k] = v;
  }
  out.PATH = (env.PATH ?? "").split(":").filter((p) => p && !inside(p)).join(":");
  out.TMPDIR = tmp;
  out.FLEET_SUITE_LOCK = join(tmp, "suite.lock");
  return out;
}

/** the source tree an instance was staged from: one hop of its node_modules link (e2e-stage.sh#stage_instance) */
export function sourceTreeOf(instance: string): string {
  const link = readlinkSync(join(instance, "node_modules"));
  return dirname(isAbsolute(link) ? link : resolve(instance, link));
}

type Check = (name: string, ok: boolean, detail?: string) => void;

let counts = "";
/** the counts line of this process's unit-suite run, "" when none ran (fleet-e2e.ts prints it after the verdict) */
export const countsLine = (): string => counts;

export async function runUnitSuite(opts: { tree: string; instance: string; check: Check;
  env?: Record<string, string | undefined>; tmp?: string; say?: (line: string) => void }): Promise<void> {
  const say = opts.say ?? ((l: string) => console.log(l));
  const env = opts.env ?? process.env;
  const tmp = opts.tmp ?? join(env.TMPDIR || "/tmp", `fleet-e2e-unit-suite-${process.pid}`);
  const summary = (c: { ran: number; failed: number; files: number }, ok: boolean, detail = "") =>
    opts.check(unitSuiteSummary(c), ok, detail);
  let derived: { cmd: string; na: string | null; error: string | null };
  try {
    const mod = await import(join(opts.tree, "ci", "unit-tests.ts")) as { unitTestCommand: (tree: string) => typeof derived };
    derived = mod.unitTestCommand(opts.tree);
  } catch (e) {
    summary({ ran: 0, failed: 0, files: 0 }, false, `ci/unit-tests.ts of ${opts.tree} could not be loaded: ${e instanceof Error ? e.message : e}`);
    return;
  }
  if (derived.error) { summary({ ran: 0, failed: 0, files: 0 }, false, `the unit set is not derivable: ${derived.error}`); return; }
  if (derived.na) { say(`unit-suite: na — ${derived.na}`); return; }
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const logFile = join(tmp, "unit-suite.log");
  const t0 = Date.now();
  try {
    const child = Bun.spawn(["sh", "-c", `{ ${derived.cmd}\n} > '${logFile.replaceAll("'", `'\\''`)}' 2>&1`],
      { cwd: opts.tree, env: unitSuiteEnv(env, resolve(opts.instance), tmp), stdout: "ignore", stderr: "ignore" });
    const code = await child.exited;
    const log = parseBunTestLog(await Bun.file(logFile).text().catch(() => ""));
    // bun names files by the tree's absolute path in its stack lines; the detail names them as the check does
    const roots = [...new Set([resolve(opts.tree), realpathSync(opts.tree)])].map((r) => `${r}/`);
    const short = (d: string): string => roots.reduce((t, r) => t.replaceAll(r, ""), d);
    for (const t of log.tests) opts.check(`unit-suite — ${t.file} > ${t.name}`, t.ok, short(t.detail ?? ""));
    for (const e of log.errored) opts.check(`unit-suite — ${e.file || "(no file header)"}: an error outside any test`, false, short(e.detail));
    const failed = log.tests.filter((t) => !t.ok).length + log.errored.length;
    const broke = !log.tests.length ? "no test ran"
      : log.queueShort ? log.queueShort
      : code !== 0 && failed === 0 ? `bun exited ${code} without naming a failing test`
      : "";
    say(`unit-suite: ${log.tests.length} tests in ${log.files.length} files, ${failed} failed, exit ${code}, ${Math.round((Date.now() - t0) / 1000)} s`);
    summary({ ran: log.tests.length, failed, files: log.files.length }, !broke, broke);
    counts = unitSuiteCountsLine({ ran: log.tests.length, failed, files: log.files.length });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** the runner's step (fleet-e2e.ts): only in the unit-suite mode, against the tree the instance was staged from */
export async function run(instance: string, check: Check): Promise<void> {
  if (process.env[UNIT_SUITE_ENV] !== "1") {
    console.log(`unit-suite: not in this run (${UNIT_SUITE_ENV} is not 1) — only a full audit runs the unit set here`);
    return;
  }
  await runUnitSuite({ tree: sourceTreeOf(instance), instance, check });
}
