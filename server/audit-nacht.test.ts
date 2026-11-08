// The evening audit and the owner's shutdown (server/audit-nacht.ts, helper-daemon/daemon.ts#reportShutdown).
// Owner's direction, step 1: „[Zitat entfernt]“,
// and his shutdown is never held up.
import { describe, expect, test } from "bun:test";
import { nightlyMemoOf, nightlyOwed, planOverLimitNote, shardedUnknownReason, shutdownReason } from "./audit-nacht";
import { reportShutdown, shutdownBody, SHUTDOWN_REPORT_CAP_MS } from "../helper-daemon/daemon";

const TIP = "a".repeat(40), NEXT = "b".repeat(40);
const slot = Date.parse("2026-11-08T20:00:00");
const lastEvening = Date.parse("2026-11-07T20:05:00");

describe("the next evening repeats a nightly that measured nothing", () => {
  test("a nightly stopped by shutdown on an unchanged main runs again the next evening", () => {
    const stopped = nightlyMemoOf({ at: lastEvening + 3_600_000, mainSha: TIP, result: "unknown", checks: null });
    expect(nightlyOwed(stopped, slot, TIP)).toBe(true);
  });
  test("a green that ran no check is no measurement either", () => {
    const empty = nightlyMemoOf({ at: lastEvening, mainSha: TIP, result: "green", checks: { ran: 0 } });
    expect(nightlyOwed(empty, slot, TIP)).toBe(true);
  });
  test("a measured nightly (green or red) on an unchanged main is not repeated", () => {
    expect(nightlyOwed(nightlyMemoOf({ at: lastEvening, mainSha: TIP, result: "green", checks: { ran: 900 } }), slot, TIP)).toBe(false);
    expect(nightlyOwed(nightlyMemoOf({ at: lastEvening, mainSha: TIP, result: "red", checks: { ran: 900 } }), slot, TIP)).toBe(false);
  });
  test("main moved: owed whatever the last one measured", () => {
    expect(nightlyOwed(nightlyMemoOf({ at: lastEvening, mainSha: TIP, result: "green", checks: { ran: 900 } }), slot, NEXT)).toBe(true);
    expect(nightlyOwed(undefined, slot, TIP)).toBe(true);
  });
  test("tonight's run already queued or written: never a second one tonight", () => {
    expect(nightlyOwed({ at: slot + 60_000, mainSha: TIP }, slot, NEXT)).toBe(false);
    expect(nightlyOwed(nightlyMemoOf({ at: slot + 60_000, mainSha: TIP, result: "unknown", checks: null }), slot, TIP)).toBe(false);
  });
});

describe("the row says it was stopped by shutdown", () => {
  test("the reason names the shutdown, the helper and the next evening for a nightly", () => {
    const r = shutdownReason("workhorse", 47 * 60_000, true);
    expect(r.startsWith("stopped by shutdown")).toBe(true);
    expect(r).toContain("workhorse");
    expect(r).toContain("47 min");
    expect(r).toContain("next evening");
    expect(shutdownReason("workhorse", 60_000, false)).not.toContain("next evening");
  });
});

describe("a sharded row stopped by shutdown says so first, as an unsharded one does", () => {
  // the nightly is sharded on the workhorse (server.ts#shardedAuditRowOf lists "shard k/n (name): …")
  const stopped = (k: number): string => `shard ${k}/4 (workhorse): ${shutdownReason("workhorse", 40 * 60_000, true)}`;
  test("one stopped shard: the row begins with the phrase, names the shard and the next evening once", () => {
    const r = shardedUnknownReason(["shard 1/4 (workhorse): suite red?", stopped(2)]);
    expect(r.startsWith("stopped by shutdown — shard 2/4 (workhorse): workhorse was shut down after 40 min")).toBe(true);
    expect(r).toContain("shard 1/4 (workhorse): suite red?");
    expect(r.endsWith("; the nightly runs again the next evening")).toBe(true);
    expect(r.split("stopped by shutdown").length).toBe(2);
    expect(r.split("next evening").length).toBe(2);
  });
  test("three stopped shards and a lapsed one: still one phrase in front, the lapse kept", () => {
    const r = shardedUnknownReason([stopped(1), "shard 2/4 lapsed — workhorse claimed it and reported nothing", stopped(3), stopped(4)]);
    expect(r.startsWith("stopped by shutdown — shard 1/4 (workhorse): ")).toBe(true);
    expect(r).toContain("shard 3/4 (workhorse): workhorse was shut down");
    expect(r).toContain("shard 2/4 lapsed");
    expect(r.split("next evening").length).toBe(2);
  });
  test("no stopped shard: the list as before, no shutdown words", () => {
    const whys = ["shard 1/2 lapsed — box claimed it and reported nothing", "shard 2/2 (box): timeout"];
    expect(shardedUnknownReason(whys)).toBe(whys.join("; "));
  });
  test("a stopped shard of a run that is no nightly promises no next evening", () => {
    const r = shardedUnknownReason([`shard 1/2 (box): ${shutdownReason("box", 0, false)}`]);
    expect(r).toBe("stopped by shutdown — shard 1/2 (box): box was shut down after 0 min and measured nothing");
  });
});

describe("the daemon tells the fleet while it goes down, and never holds the shutdown", () => {
  test("one report per run, reason shutdown and no exit code, so the fleet reads it as measured nothing", async () => {
    const sent: Record<string, unknown>[] = [];
    const runs = new Map([["job-a", { since: 1_000 }], ["job-b", { since: 61_000 }]]);
    const ok = await reportShutdown(runs, async (b) => { sent.push(b); return new Response("{}"); }, 1_000, 121_000);
    expect(ok).toBe(2);
    expect(sent.map((b) => b.jobId).sort()).toEqual(["job-a", "job-b"]);
    for (const b of sent) { expect(b.reason).toBe("shutdown"); expect(b.exitCode).toBeNull(); }
    expect(shutdownBody("job-a", 120_000).tail).toContain("120s");
  });
  test("a fleet that does not answer holds the shutdown no longer than the cap", async () => {
    const t0 = Date.now();
    const ok = await reportShutdown(new Map([["job-a", { since: 0 }]]), () => new Promise<Response>(() => {}), 200);
    expect(ok).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(SHUTDOWN_REPORT_CAP_MS).toBeLessThanOrEqual(5_000);
  });
  test("no run, no request", async () => {
    let calls = 0;
    expect(await reportShutdown(new Map(), async () => { calls++; return new Response("{}"); })).toBe(0);
    expect(calls).toBe(0);
  });
});

describe("ein Plan, der nicht in das Limit passt", () => {
  test("jeder Shard passt: kein Satz", () => {
    expect(planOverLimitNote([3000, 3600, 2000], 3600, "workhorse")).toBeNull();
  });
  test("ein Shard darüber: der Satz nennt ihn, seine Sekunden und das Limit", () => {
    expect(planOverLimitNote([3728, 3200, 2642, 3000], 3600, "workhorse"))
      .toBe("planned over the limit: shard 1/4 3728 s, and workhorse ends a suite after 3600 s — that shard ends unmeasured");
  });
  test("die Nacht vom 6.11.: mehr Arbeit als Shards mal Limit, also passt kein Schnitt", () => {
    const satz = planOverLimitNote([3728, 3823, 2642, 5955], 3600, "workhorse")!;
    expect(satz).toContain("shard 1/4 3728 s, shard 2/4 3823 s, shard 4/4 5955 s");
    expect(satz).toContain("the whole run, 16148 s, is more than 4 × 3600 s, so no split into 4 fits");
    expect(satz.endsWith("those shards end unmeasured")).toBe(true);
  });
});
