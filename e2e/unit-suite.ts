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

export interface BunTestResult { file: string; name: string; ok: boolean }
export interface BunTestLog {
  tests: BunTestResult[];
  /** files with an error outside any test, in the order they appeared */
  errored: string[];
  /** every file a header named */
  files: string[];
  /** the queue's own sentence that files never ran (ci/unit-tests.ts#queueCmd), or null */
  queueShort: string | null;
}

const FILE_HEADER = /^(\S.*\.(?:test|spec|_test|_spec)\.[cm]?[jt]sx?):$/;
const RESULT = /^\((pass|fail)\) (.*?)(?: \[[\d.]+m?s\])?$/;

/** bun's test output, as a merge check's `local` log carries it: a header per file, one line per test */
export function parseBunTestLog(text: string): BunTestLog {
  const tests: BunTestResult[] = [];
  const errored: string[] = [];
  const files: string[] = [];
  let file = "";
  let queueShort: string | null = null;
  for (const line of text.replaceAll("\r", "").split("\n")) {
    const h = FILE_HEADER.exec(line);
    if (h) { file = h[1]!.replace(/^\.\//, ""); if (!files.includes(file)) files.push(file); continue; }
    const r = RESULT.exec(line);
    if (r) { tests.push({ file, name: r[2]!, ok: r[1] === "pass" }); continue; }
    if (line.startsWith("# Unhandled error between tests") && !errored.includes(file)) errored.push(file);
    if (/^unit queue: /.test(line)) queueShort = line;
  }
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
    for (const t of log.tests) opts.check(`unit-suite — ${t.file} > ${t.name}`, t.ok);
    for (const f of log.errored) opts.check(`unit-suite — ${f || "(no file header)"}: an error outside any test`, false,
      "bun: # Unhandled error between tests");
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
