import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { nightlyAuditsView, readBackupStatus } from "./machine-state";

// server.ts#machineStateView cut out of the source as text and run with stubs — the same pattern
// host-hygiene uses for the disk admission slice. It proves the GLUE: which facts reach the poll's
// machineState (this box's disk reading with its held flag, each helper's own disk pair, the backup
// status file read, the newest nightly row's result and repo), never re-proving the module's
// arithmetic (server/machine-state.test.ts does that).
const source = readFileSync(`${import.meta.dir}/../server.ts`, "utf8");
const start = source.indexOf("const FLEET_BACKUP_STATUS = process.env.FLEET_BACKUP_STATUS");
if (start < 0) throw new Error("fixture missing FLEET_BACKUP_STATUS in server.ts");
const end = source.indexOf("\n}\n", source.indexOf("function machineStateView("));
if (end < 0) throw new Error("fixture missing machineStateView in server.ts");
const fn = source.slice(start, end + 3);

type View = {
  disk: { here: { freeBytes: number | null; totalBytes: number | null; measuredAt: number; held: boolean; failed: boolean };
    helpers: { name: string; freeBytes: number; totalBytes: number; reportedAt: number; stale: boolean }[] };
  backup: { kind: string; red: boolean; when: string | null; detail: string | null };
  audit: { clockRuns: boolean; red: boolean; repos: { repo: string; at: number | null; result: string | null; lapsed: boolean; unchanged: boolean; red: boolean }[] };
};

const NOW = new Date(2026, 10, 12, 4, 0).getTime();
function run(over: Record<string, unknown>): View {
  const context = {
    measureHostDiskSpace: () => ({ freeBytes: 100, totalBytes: 500, measuredAt: 5, state: "ready" }),
    helperDevices: new Map<string, { disk?: { freeBytes: number; totalBytes: number }; diskAt?: number; name: string; lastSeen: number }>(),
    DEVICE_ONLINE_MS: 90_000,
    auditKnownRepos: new Map<string, { repo: string; main: string }>(),
    lastNightlyAuditRows: new Map<string, unknown>(),
    auditNightlyQueuedAt: new Map<string, number>(),
    auditNightlyUnchangedAt: new Map<string, number>(),
    auditCmdFor: (repo: string) => (repo.includes("noaudit") ? null : { cmd: "x" }),
    AUDIT_HELPER_ONLY: true,
    AUDIT_NIGHTLY_AT: { h: 20, m: 0 },
    SERVER_BOOT_AT: 0,
    basename: (p: string) => p.split("/").pop() ?? p,
    statSync: () => ({ mtimeMs: 1234 }),
    readFileSync: (p: string) => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); },
    process: { env: {} },
    nightlyAuditsView, readBackupStatus,
    ...over,
  };
  const code = `const { measureHostDiskSpace, helperDevices, auditKnownRepos, lastNightlyAuditRows, auditNightlyQueuedAt, auditNightlyUnchangedAt, auditCmdFor, DEVICE_ONLINE_MS, AUDIT_HELPER_ONLY, AUDIT_NIGHTLY_AT, basename, readFileSync, statSync, process, nightlyAuditsView, readBackupStatus } = context;\n${fn}\nreturn machineStateView(${NOW});`;
  return new Function("context", new Bun.Transpiler({ loader: "ts" }).transformSync(code))(context) as View;
}

describe("server.ts#machineStateView glue (text-cut)", () => {
  test("this box's reading rides with its held flag, and a failed measurement is told apart from low free space; helpers only when they reported a disk pair", () => {
    const held = run({ measureHostDiskSpace: () => ({ freeBytes: 1, totalBytes: 2, measuredAt: 5, state: "disk-space-held", reason: "low-free-space" }) });
    expect(held.disk.here).toEqual({ freeBytes: 1, totalBytes: 2, measuredAt: 5, held: true, failed: false });
    const failed = run({ measureHostDiskSpace: () => ({ freeBytes: null, totalBytes: null, measuredAt: 5, state: "disk-space-held", reason: "measurement-failed" }) });
    expect(failed.disk.here).toMatchObject({ held: true, failed: true });
    expect(held.disk.helpers).toEqual([]);
    const withHelper = run({
      helperDevices: new Map([
        ["a", { name: "workhorse", lastSeen: NOW, diskAt: NOW - 1000, disk: { freeBytes: 7, totalBytes: 9 } }],
        ["b", { name: "silent", lastSeen: 20 }],
      ]),
    });
    expect(withHelper.disk.helpers).toEqual([{ name: "workhorse", freeBytes: 7, totalBytes: 9, reportedAt: NOW - 1000, stale: false }]);
  });
  test("a helper that stopped reporting is marked stale with the time of its last report, not shown as current", () => {
    const v = run({ helperDevices: new Map([["a", { name: "workhorse", lastSeen: NOW - 7 * 86_400_000, diskAt: NOW - 7 * 86_400_000, disk: { freeBytes: 7, totalBytes: 9 } }]]) });
    expect(v.disk.helpers).toEqual([{ name: "workhorse", freeBytes: 7, totalBytes: 9, reportedAt: NOW - 7 * 86_400_000, stale: true }]);
  });
  test("the backup line is the status file's own word, read through the path the setting names", () => {
    const ok = run({ process: { env: { FLEET_BACKUP_STATUS: "/x/backup.status" } },
      statSync: () => ({ mtimeMs: NOW - 60_000 }), readFileSync: () => "OK 2026-11-12 03:40 gen-42 1.2G\n" });
    expect(ok.backup).toMatchObject({ kind: "ok", red: false, when: "2026-11-12 03:40" });
    // the same line from a job that stopped: the stamp is old, the file's own age says the same
    const stale = run({ process: { env: { FLEET_BACKUP_STATUS: "/x/backup.status" } },
      statSync: () => ({ mtimeMs: NOW - 9 * 3_600_000 }), readFileSync: () => "OK 2026-11-11 19:00 gen-42 1.2G\n" });
    expect(stale.backup).toMatchObject({ kind: "stale", red: true, when: "2026-11-11 19:00" });
    const gone = run({ process: { env: { FLEET_BACKUP_STATUS: "/x/backup.status" } } });
    expect(gone.backup).toMatchObject({ kind: "missing", red: true });
  });
  test("the nightly line is one entry per audited repo, each with its own row — one repo's green never stands over another's red", () => {
    const a = { repo: "/fixture/claude-fleet", main: "main" }, b = { repo: "/fixture/other", main: "main" };
    const rows = new Map<string, unknown>([
      ["a", { at: 900, result: "red", checks: { ran: 3, failed: 1 }, repo: a.repo }],
      ["b", { at: 950, result: "green", checks: { ran: 5, failed: 0 }, repo: b.repo }]]);
    const v = run({ auditKnownRepos: new Map([["a", a], ["b", b]]), lastNightlyAuditRows: rows });
    expect(v.audit.repos.map((r) => [r.repo, r.result, r.red])).toEqual([["claude-fleet", "red", true], ["other", "green", false]]);
    expect(v.audit.red).toBe(true);
  });
  test("a repo with no audit command has no night to keep; a night the clock queued and nobody measured is lapsed", () => {
    const a = { repo: "/fixture/claude-fleet", main: "main" }, n = { repo: "/fixture/noaudit", main: "main" };
    const v = run({ auditKnownRepos: new Map([["a", a], ["n", n]]), auditNightlyQueuedAt: new Map([["a", 100]]) });
    expect(v.audit.repos.map((r) => [r.repo, r.lapsed, r.red])).toEqual([["claude-fleet", true, true]]);
  });
  test("a day without a new main: the clock found main unchanged, the line is not red and says so", () => {
    const a = { repo: "/fixture/claude-fleet", main: "main" };
    const v = run({ auditKnownRepos: new Map([["a", a]]),
      lastNightlyAuditRows: new Map([["a", { at: 900, result: "green", checks: { ran: 3, failed: 0 }, repo: a.repo }]]),
      auditNightlyUnchangedAt: new Map([["a", 1000]]) });
    expect(v.audit.repos[0]).toMatchObject({ lapsed: false, red: false, unchanged: true });
  });
  test("a deployment without the nightly clock has no nightly lines and is not red", () => {
    const v = run({ AUDIT_HELPER_ONLY: false, auditKnownRepos: new Map([["a", { repo: "/fixture/claude-fleet", main: "main" }]]) });
    expect(v.audit).toMatchObject({ clockRuns: false, red: false });
    expect(v.audit.repos[0]?.red ?? false).toBe(false);
  });
});
