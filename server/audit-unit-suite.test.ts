// THE FULL AUDIT RUNS THE UNIT SUITE (direction step 1; server/audit-unit-suite.ts). Held from every side the change
// has: the plan (only in the unit-suite mode, so a merge check plans as before), what the seals owe (never the unit),
// the daemon (the scope field becomes FLEET_E2E_UNIT_SUITE=1), the server (who gets the scope, what the row says), and
// the runner's module run against real `bun test` in a scratch tree: the same command a merge check's `local` runs,
// every test a check, a red test red by its name.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SHARD_UNITS, shardPlan, unitsOfRun } from "../e2e/ctx";
import { parseBunTestLog, runUnitSuite, unitSuiteEnv } from "../e2e/unit-suite";
import { auditScopeEnv, DAEMON_FEATURES, tailOf } from "../helper-daemon/daemon";
import { unitTestCommand } from "../ci/unit-tests";
import { planOverLimitNote, shardedUnknownReason } from "./audit-nacht";
import { geforderteUnits, tabelleAusQuelltext } from "./pruef-siegel";
import { AUDIT_UNIT_SUITE_FEATURE, deviceHonoursScope, scopeForDevice, unitSuiteCountsLine, unitSuiteRowFields, unitSuiteSummary, unitTestsOfTail } from "./audit-unit-suite";
import { retainRunOutput } from "./proc";
import { countsLine } from "../e2e/unit-suite";

const REPO = resolve(import.meta.dir, "..");

describe("the plan: the unit suite is a unit only in a full audit", () => {
  test("in the unit-suite mode every plan holds `unit-suite` on exactly one shard", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) for (const [skip, mutants] of [[new Set(["dom"]), false], [undefined, true]] as const) {
      const plan = shardPlan(n, skip, mutants, true);
      expect(plan.get("unit-suite")).toBeGreaterThanOrEqual(1);
      expect(plan.get("unit-suite")).toBeLessThanOrEqual(n);
    }
  });

  test("without it no plan holds the unit, and every plan is the one it was — a merge check plans as before", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) for (const skip of [undefined, new Set(["dom"]), new Set(["core", "core-tasks", "programs", "lanes", "watch", "dom"])]) {
      for (const mutants of [false, true]) {
        const plan = shardPlan(n, skip, mutants);
        expect(plan.has("unit-suite")).toBe(false);
        expect(plan).toEqual(shardPlan(n, new Set([...(skip ?? []), "unit-suite"]), mutants, true));
      }
    }
    expect(unitsOfRun(false).some((u) => u.unit === "unit-suite")).toBe(false);
    expect(unitsOfRun(true, null, true).some((u) => u.unit === "unit-suite")).toBe(true);
  });

  test("the nightly with the unit suite on four shards still fits a helper's default limit", () => {
    const plan = shardPlan(4, undefined, true, true), perShard = [0, 0, 0, 0];
    for (const u of unitsOfRun(true, null, true)) perShard[plan.get(u.unit)! - 1]! += u.seconds;
    expect(planOverLimitNote(perShard, 3600, "workhorse")).toBeNull();
  });

  test("no seal and no deploy gate ever owes the unit", () => {
    expect(geforderteUnits()).not.toContain("unit-suite");
    expect(geforderteUnits().length).toBeGreaterThan(10);
    const table = tabelleAusQuelltext(readFileSync(join(REPO, "e2e", "ctx.ts"), "utf8"))!;
    expect(table.find((u) => u.unit === "unit-suite")?.mutant).toBe(true);
    expect(SHARD_UNITS.find((u) => u.unit === "unit-suite")?.auditOnly).toBe(true);
  });
});

describe("the daemon turns the scope field into the variable", () => {
  test("`unitSuite: true` on an audit becomes FLEET_E2E_UNIT_SUITE=1 beside the skip", () => {
    expect(auditScopeEnv("audit", ["dom"], undefined, true)).toEqual({ FLEET_E2E_SKIP_UNITS: "dom", FLEET_E2E_UNIT_SUITE: "1" });
    expect(auditScopeEnv(undefined, undefined, true, true)).toEqual({ FLEET_E2E_DOM_MUTANTS: "1", FLEET_E2E_UNIT_SUITE: "1" });
    expect(auditScopeEnv("audit", ["dom"], undefined)).toEqual({ FLEET_E2E_SKIP_UNITS: "dom" });
  });

  test("anything but `true`, or the field on another kind, is a job the daemon cannot run", () => {
    expect(auditScopeEnv("audit", undefined, undefined, "1")).toBeNull();
    expect(auditScopeEnv("lane-suite", undefined, undefined, true)).toBeNull();
    expect(auditScopeEnv("command", undefined, undefined, true)).toBeNull();
  });

  test("the daemon declares the feature the server hands the field by", () => {
    expect(DAEMON_FEATURES).toContain(AUDIT_UNIT_SUITE_FEATURE);
  });
});

describe("the server hands the unit suite only to a daemon that runs it", () => {
  const both = { skipUnits: true, unitSuite: true }, old = { skipUnits: true, unitSuite: false }, none = { skipUnits: false, unitSuite: false };
  test("a device with the feature gets it, one without gets the scope it got before", () => {
    expect(scopeForDevice({ skipUnits: ["dom"], unitSuite: true }, both)).toEqual({ skipUnits: ["dom"], unitSuite: true });
    expect(scopeForDevice({ skipUnits: ["dom"], unitSuite: true }, old)).toEqual({ skipUnits: ["dom"] });
    expect(scopeForDevice({ domMutants: true, unitSuite: true }, none)).toEqual({});
  });

  test("a later shard of a run frozen with the unit suite goes only to a device that runs it", () => {
    expect(deviceHonoursScope({ skipUnits: ["dom"], unitSuite: true }, both)).toBe(true);
    expect(deviceHonoursScope({ skipUnits: ["dom"], unitSuite: true }, old)).toBe(false);
    expect(deviceHonoursScope({ skipUnits: ["dom"] }, old)).toBe(true);
    expect(deviceHonoursScope({}, none)).toBe(true);
  });
});

// server.ts#shardedAuditRowOf lifted as server/audit-nacht-rot.test.ts lifts it, with the real unitSuiteRowFields
const source = readFileSync(join(REPO, "server.ts"), "utf8");
const from = source.indexOf("\nfunction shardedAuditRowOf("), to = source.indexOf("\n}\n", from);
const rowOf = new Function("shardCoResidence", "shardedUnknownReason", "retainRunOutput", "HELPER_TAIL_CAP", "HELPER_FAILS_KEEP", "unitSuiteRowFields",
  `${new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(from, to + 3))}\nreturn shardedAuditRowOf;`)(
  () => new Map(), shardedUnknownReason, (s: string) => s, 4096, 50, unitSuiteRowFields) as
  (run: unknown, now: number) => { result: string; unitSuite?: true; unitTests?: { ran: number; failed: number }; checks: { ran: number; failed: number } | null; fails?: string[] };

describe("the row says whether it covered the unit tests", () => {
  const TIP = "c".repeat(40);
  const shard = (k: number, tail: string, result: "green" | "red", fails?: string[]) => ({ k, jobId: `j${k}`, claim: null,
    result: { deviceId: "d", name: "workhorse", claimedAt: 1_000, reportedAt: 2_000, exitCode: result === "green" ? 0 : 1, result,
      tail, ...(fails ? { fails } : {}), checks: { ran: tail.split("\n").filter((l) => /^(PASS|FAIL)  /.test(l)).length,
        failed: tail.split("\n").filter((l) => l.startsWith("FAIL  ")).length }, noMeasure: {} } });
  const run = (scope: object, shards: unknown[]) => ({ repo: "/r", main: "main", mainSha: TIP, n: shards.length, firstClaimAt: 1_000,
    openUntil: 9_000, covers: [], bundle: "b", shards, scope, trigger: "quiet" });
  const unitTail = (ran: number, failed: number, failing: string[] = []) => [
    ...failing.map((f) => `FAIL  ${f}`),
    `PASS  ${unitSuiteSummary({ ran, files: 3, failed })}`, failed ? `\n${failed} FAILURES` : "\nALL PASS",
    unitSuiteCountsLine({ ran, files: 3, failed })].join("\n");

  test("a green run with the unit suite names their count, and the count is in the row's checks", () => {
    const row = rowOf(run({ skipUnits: ["dom"], unitSuite: true }, [shard(1, "PASS  e2e one\nALL PASS", "green"),
      shard(2, unitTail(4123, 0), "green")]), 3_000);
    expect(row.result).toBe("green");
    expect(row.unitSuite).toBe(true);
    expect(row.unitTests).toEqual({ ran: 4123, failed: 0 });
  });

  test("a red unit test makes the row red and stands in its fails by name", () => {
    const name = "unit-suite — ci/a.test.ts > grp > fails";
    const row = rowOf(run({ skipUnits: ["dom"], unitSuite: true }, [shard(1, "PASS  e2e one\nALL PASS", "green"),
      shard(2, unitTail(10, 1, [name]), "red", [name])]), 3_000);
    expect(row.result).toBe("red");
    expect(row.fails).toContain(name);
    expect(row.unitTests).toEqual({ ran: 10, failed: 1 });
  });

  test("a run that did not ask for them says nothing about unit tests; one that asked and shows none says so", () => {
    const plain = rowOf(run({ skipUnits: ["dom"] }, [shard(1, unitTail(5, 0), "green")]), 3_000);
    expect(plain.unitSuite).toBeUndefined();
    expect(plain.unitTests).toBeUndefined();
    const asked = rowOf(run({ unitSuite: true }, [shard(1, "PASS  e2e one\nALL PASS", "green")]), 3_000);
    expect(asked.unitSuite).toBe(true);
    expect(asked.unitTests).toBeUndefined();
  });

  test("only the counts line is read, never a check line that looks like it", () => {
    expect(unitTestsOfTail(`ALL PASS\n${unitSuiteCountsLine({ ran: 7, files: 2, failed: 0 })}\nkept test instance`)).toEqual({ ran: 7, failed: 0 });
    expect(unitTestsOfTail(`PASS  ${unitSuiteSummary({ ran: 7, files: 2, failed: 0 })}`)).toBeNull();
    expect(unitTestsOfTail(`PASS  ${unitSuiteCountsLine({ ran: 7, files: 2, failed: 0 })}`)).toBeNull();
  });

  // the checker's look (D1): the counts must survive the real cut — the daemon's last 40 lines, then 4 KB of
  // server/proc.ts#retainRunOutput, which favours FAIL lines — also under forty long FAIL lines and a long trail block
  test("the counts survive the daemon's tail and the row's 4 KB cut, under many long FAIL lines", () => {
    for (const fails of [0, 1, 12, 40, 200]) {
      const lines = [
        ...Array.from({ length: 3000 }, (_, i) => `PASS  unit-suite — server/some-long-file-name-${i}.test.ts > a describe block > a test name that is long ${i}`),
        ...Array.from({ length: fails }, (_, i) => `FAIL  unit-suite — server/a-failing-file-${i}.test.ts > a describe block that is long > the red test ${"x".repeat(80)}`),
        `PASS  ${unitSuiteSummary({ ran: 3000 + fails, files: 300, failed: fails })}`,
        ...Array.from({ length: 22 }, (_, i) => `PASS  trail: check ${i} of the durable per-check trail ${"y".repeat(150)}`),
        "", fails ? `${fails} FAILURES` : "ALL PASS",
        unitSuiteCountsLine({ ran: 3000 + fails, files: 300, failed: fails }),
        "kept test instance for inspection: /tmp/fleet-e2e-isolated-12345",
      ];
      const tail = retainRunOutput(tailOf(lines.join("\n")), "", 4096);
      expect(unitTestsOfTail(tail)).toEqual({ ran: 3000 + fails, failed: fails });
    }
  });
});

describe("the runner's module runs the merge check's unit set in the source tree", () => {
  // a scratch tree with the REAL ci/unit-tests.ts, so the command is the one a merge check derives
  const treeWith = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "unit-suite-tree-"));
    mkdirSync(join(dir, "ci"), { recursive: true });
    copyFileSync(join(REPO, "ci", "unit-tests.ts"), join(dir, "ci", "unit-tests.ts"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "bun test ./ci ./server" } }));
    for (const [p, text] of Object.entries(files)) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), text); }
    return dir;
  };
  const collect = async (tree: string, env: Record<string, string | undefined> = process.env) => {
    const checks: { name: string; ok: boolean; detail?: string }[] = [];
    const instance = mkdtempSync(join(tmpdir(), "unit-suite-instance-"));
    try {
      await runUnitSuite({ tree, instance, env: { ...env, PATH: `${instance}:${env.PATH ?? ""}` }, tmp: join(instance, "tmp"),
        check: (name, ok, detail) => checks.push({ name, ok, detail }), say: () => {} });
    } finally { rmSync(instance, { recursive: true, force: true }); }
    return checks;
  };
  const T = 'import { describe, expect, test } from "bun:test";\n';

  test("every test is a check, a red test red by name, an error outside a test red by its file, the summary last", async () => {
    const tree = treeWith({
      "ci/a.test.ts": `${T}describe("grp", () => { test("passes", () => expect(1).toBe(1)); test("fails", () => expect(1).toBe(2)); });\ntest.skip("skipped", () => {});\n`,
      "server/b.test.ts": `${T}throw new Error("boom at load");\ntest("never", () => {});\n`,
      "server/c.test.ts": `${T}test("sees no instance env", () => { expect(process.env.FLEET_PORT).toBeUndefined(); expect(process.env.FLEET_CI_RUNNER).toBe("1"); });\n`,
    });
    try {
      const checks = await collect(tree, { ...process.env, FLEET_PORT: "9999", FLEET_SOCK: "x", FLEET_CI_RUNNER: "1" });
      expect(checks.filter((c) => c.name.startsWith("unit-suite — ")).map((c) => [c.name, c.ok])).toEqual([
        ["unit-suite — ci/a.test.ts > grp > passes", true],
        ["unit-suite — ci/a.test.ts > grp > fails", false],
        ["unit-suite — server/c.test.ts > sees no instance env", true],
        ["unit-suite — server/b.test.ts: an error outside any test", false],
      ]);
      const last = checks.at(-1)!;
      expect(last.name).toBe(unitSuiteSummary({ ran: 3, files: 3, failed: 2 }));
      // the run did not break: its reds are named above, never counted twice
      expect(last.ok).toBe(true);
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });

  // the nightly of 27.11. had one red unit test and a suite log of PASS/FAIL lines only: nobody could see why it was red
  test("a red test carries bun's own failure text in its detail, and an error outside a test carries its error", async () => {
    const deep = "function tief(n: number): never { if (n === 0) throw new Error(\"Leben endete mit 137: kaputt\"); return tief(n - 1); }\n";
    const tree = treeWith({
      "ci/a.test.ts": `${T}test("green", () => expect(1).toBe(1));\n`
        + `test("unequal", () => { console.log("chatter ".repeat(400)); expect({ slot: 12, harness: "pi-zai" }).toEqual({ slot: 13, harness: "pi-zai" }); });\n`,
      "ci/b.test.ts": `${T}${deep}test("thrown deep", () => { tief(40); });\ntest("slow", async () => { await Bun.sleep(400); }, 30);\n`,
      "server/c.test.ts": `${T}throw new Error("boom at load");\ntest("never", () => {});\n`,
    });
    try {
      const checks = await collect(tree);
      const of = (name: string) => checks.find((c) => c.name === `unit-suite — ${name}`);
      expect(of("ci/a.test.ts > green")?.detail ?? "").toBe("");
      const unequal = of("ci/a.test.ts > unequal")?.detail ?? "";
      // the assertion, expected and received, and where it stood
      for (const part of ["expect(received).toEqual(expected)", '"slot": 13', '"slot": 12', "a.test.ts:"]) expect(unequal).toContain(part);
      expect(unequal).not.toContain("chatter chatter");
      const thrown = of("ci/b.test.ts > thrown deep")?.detail ?? "";
      expect(thrown).toContain("error: Leben endete mit 137: kaputt");
      // the first stack lines, not forty
      const atLines = thrown.split("\n").filter((l) => /^\s+at /.test(l)).length;
      expect(atLines).toBeGreaterThan(0);
      expect(atLines).toBeLessThanOrEqual(5);
      expect(of("ci/b.test.ts > slow")?.detail ?? "").toContain("timed out after 30ms");
      expect(of("server/c.test.ts: an error outside any test")?.detail ?? "").toContain("error: boom at load");
      for (const c of checks) expect((c.detail ?? "").length).toBeLessThanOrEqual(1200);
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });

  test("an error block whose bun died before its closing rule ends where the next file begins", () => {
    const rule = "-------------------------------";
    const log = parseBunTestLog(["bun test v1", "", "server/d.test.ts:", "", "# Unhandled error between tests", rule,
      "3 | throw new Error(\"boom at load\");", "              ^", "error: boom at load",
      "bun test v1", "", "ci/a.test.ts:", "(pass) x [0.02ms]", "1 | x", "    ^", "error: dashes in a message", rule, "      at a (ci/a.test.ts:1:1)",
      "(fail) y [1.00ms]", ""].join("\n"));
    expect(log.tests.map((t) => [t.file, t.name, t.ok])).toEqual([["ci/a.test.ts", "x", true], ["ci/a.test.ts", "y", false]]);
    expect(log.errored).toEqual([{ file: "server/d.test.ts", detail: '3 | throw new Error("boom at load");\nerror: boom at load' }]);
    expect(log.tests[1]!.detail).toContain("error: dashes in a message");
  });

  test("a cut error block never takes the queue's sentence that files never ran", () => {
    const short = "unit queue: 3 of 4 test files ran; the others were never claimed (mkdir or the queue file failed)";
    const log = parseBunTestLog(["bun test v1.4.4", "c.test.ts:", "", "# Unhandled error between tests", "-------------------------------",
      "1 | import { test } from \"bun:test\";", "2 | throw new Error(\"at load\");", "error: at load", short].join("\n"));
    expect(log.queueShort).toBe(short);
    // without bun's caret line the text starts at its error line
    expect(log.errored).toEqual([{ file: "c.test.ts", detail: "error: at load" }]);
  });

  test("with twenty files and more it runs the merge check's queue, every file of its list", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 22; i++) files[`${i % 2 ? "server" : "ci"}/t${String(i).padStart(2, "0")}.test.ts`] = `${T}test("one ${i}", () => {});\n`;
    const tree = treeWith(files);
    try {
      const cmd = unitTestCommand(tree).cmd;
      expect(cmd).toContain("worker 4");
      const listed = [...cmd.matchAll(/'(\.\/[^']+\.test\.ts)'/g)].map((m) => m[1]!.slice(2)).sort();
      const checks = await collect(tree);
      const ran = checks.filter((c) => c.name.startsWith("unit-suite — ")).map((c) => c.name.slice("unit-suite — ".length).split(" > ")[0]!).sort();
      expect(ran).toEqual(listed);
      expect(checks.at(-1)).toEqual({ name: unitSuiteSummary({ ran: 22, files: 22, failed: 0 }), ok: true, detail: "" });
      expect(countsLine()).toBe(unitSuiteCountsLine({ ran: 22, files: 22, failed: 0 }));
    } finally { rmSync(tree, { recursive: true, force: true }); }
  });

  test("a run that broke is red in its summary: nothing ran, or the set is not derivable", async () => {
    const empty = treeWith({ "ci/helper.ts": "export {};\n" });
    const broken = treeWith({ "ci/a.test.ts": `${T}test("x", () => {});\n` });
    writeFileSync(join(broken, "package.json"), JSON.stringify({ scripts: { test: "bun test --bail ./ci" } }));
    try {
      expect(await collect(empty)).toEqual([]);
      const b = await collect(broken);
      expect(b).toHaveLength(1);
      expect(b[0]!.ok).toBe(false);
      expect(b[0]!.detail).toContain("not derivable");
    } finally { for (const d of [empty, broken]) rmSync(d, { recursive: true, force: true }); }
  });

  test("the environment keeps the wrapper's and drops the instance's", () => {
    const env = unitSuiteEnv({ PATH: "/inst:/inst/bin:/usr/bin", HOME: "/h", FLEET_PORT: "1", FLEET_CI_RUNNER: "1", CLAUDECODE: "1", TMPDIR: "/t",
      CODEX_HOME: "/inst/codex-home" }, "/inst", "/t/u");
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/h", FLEET_CI_RUNNER: "1", TMPDIR: "/t/u", FLEET_SUITE_LOCK: "/t/u/suite.lock" });
    // an instance named through a symlink is the same instance (macOS: /var is /private/var)
    const realDir = mkdtempSync(join(tmpdir(), "unit-suite-real-")), link = `${realDir}-link`;
    try {
      symlinkSync(realDir, link);
      expect(unitSuiteEnv({ PATH: `${realDir}/bin:/usr/bin`, CODEX_HOME: `${realDir}/c` }, link, "/t/u").PATH).toBe("/usr/bin");
      expect(unitSuiteEnv({ PATH: `${link}/bin:/usr/bin`, CODEX_HOME: `${link}/c` }, realDir, "/t/u").CODEX_HOME).toBeUndefined();
    } finally { rmSync(link, { force: true }); rmSync(realDir, { recursive: true, force: true }); }
  });

  test("bun's log is read file by file", () => {
    const log = parseBunTestLog("bun test v1\n\nci/a.test.ts:\n(pass) x [0.02ms]\n(fail) y > z [3.75ms]\n(skip) s\n\nserver/b.test.ts:\n\n# Unhandled error between tests\n");
    expect(log).toEqual({ tests: [{ file: "ci/a.test.ts", name: "x", ok: true }, { file: "ci/a.test.ts", name: "y > z", ok: false, detail: "" }],
      errored: [{ file: "server/b.test.ts", detail: "# Unhandled error between tests" }], files: ["ci/a.test.ts", "server/b.test.ts"], queueShort: null });
  });
});
