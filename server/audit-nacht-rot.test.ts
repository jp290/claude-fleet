// A RED SHARDED NIGHTLY WITH A SHARD STOPPED BY SHUTDOWN (checker's look at report 2, D1b). The row says "the nightly
// runs again the next evening"; the clock must then really owe that evening's run, or the shard the shutdown cut (the
// dom mutants) stays unmeasured until main moves. No server: server.ts#shardedAuditRowOf is lifted from the source and
// run with stubs for what it calls besides server/audit-nacht.ts; its row goes through the real memo and clock rule.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nightlyMemoOf, nightlyOwed, shardedUnknownReason, shutdownReason } from "./audit-nacht";
import { unitSuiteRowFields } from "./audit-unit-suite";

const source = readFileSync(resolve(import.meta.dir, "../server.ts"), "utf8");
const from = source.indexOf("\nfunction shardedAuditRowOf("), to = source.indexOf("\n}\n", from);
if (from < 0 || to < 0) throw new Error("shardedAuditRowOf fehlt in server.ts");
const js = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(from, to + 3));
const rowOf = new Function("shardCoResidence", "shardedUnknownReason", "retainRunOutput", "HELPER_TAIL_CAP", "HELPER_FAILS_KEEP", "unitSuiteRowFields",
  `${js}\nreturn shardedAuditRowOf;`)(() => new Map(), shardedUnknownReason, (s: string) => s, 4096, 50, unitSuiteRowFields) as
  (run: unknown, now: number, jobId?: string) => { result: string; reason?: string; at: number; mainSha: string; checks: { ran: number } | null };

const TIP = "a".repeat(40);
const evening = Date.parse("2026-11-07T20:00:00"), nextSlot = Date.parse("2026-11-08T20:00:00");
const shard = (k: number, result: "green" | "red" | "unknown", extra: Record<string, unknown> = {}) => ({
  k, jobId: `j${k}`, claim: null,
  result: { deviceId: "wh", name: "workhorse", claimedAt: evening, reportedAt: evening + 40 * 60_000, exitCode: result === "red" ? 1 : result === "green" ? 0 : null,
    result, tail: "", checks: result === "unknown" ? null : { ran: 400, failed: result === "red" ? 1 : 0 }, noMeasure: {}, ...extra },
});
const stopped = (k: number) => shard(k, "unknown", { reason: shutdownReason("workhorse", 40 * 60_000, true), noMeasure: { reason: "shutdown" } });
const run = (shards: unknown[]) => ({ repo: "/r", main: "main", mainSha: TIP, n: shards.length, firstClaimAt: evening, openUntil: evening,
  covers: [], bundle: "", shards, trigger: "nightly" });

describe("a red sharded nightly that a shutdown cut short", () => {
  test("shard 1 red, shard 2 stopped by shutdown: the row promises the next evening once, and the next evening owes the run", () => {
    const row = rowOf(run([shard(1, "red"), stopped(2)]), evening + 41 * 60_000);
    expect(row.result).toBe("red");
    expect(row.reason).toContain("shard 2/2 (workhorse): ");
    expect((row.reason ?? "").split("the nightly runs again the next evening").length).toBe(2);
    expect(nightlyOwed(nightlyMemoOf(row as never), nextSlot, TIP)).toBe(true);
  });
  test("two stopped shards beside a red one: the promise stands once", () => {
    const row = rowOf(run([shard(1, "red"), stopped(2), stopped(3)]), evening + 41 * 60_000);
    expect((row.reason ?? "").split("next evening").length).toBe(2);
    expect(nightlyOwed(nightlyMemoOf(row as never), nextSlot, TIP)).toBe(true);
  });
  test("a red row whose other shard lapsed or was closed by its red sibling is measured: no rerun on an unchanged main", () => {
    const lapsed = { k: 2, jobId: "j2", claim: null, closed: { at: evening, why: "lapsed", name: "workhorse", claimedAt: evening } };
    const sibling = { k: 3, jobId: "j3", claim: null, closed: { at: evening, why: "sibling" } };
    const row = rowOf(run([shard(1, "red"), lapsed, sibling]), evening + 41 * 60_000);
    expect(row.result).toBe("red");
    expect(row.reason ?? "").not.toContain("next evening");
    expect(nightlyOwed(nightlyMemoOf(row as never), nextSlot, TIP)).toBe(false);
  });
});
