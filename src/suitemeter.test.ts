// Mangel 54 (the board showed nothing while checks ran): the board's "Checks" block draws the suite meter's
// balls, and a merge check and a hand band run were none — four runs active, block empty.
import { describe, expect, test } from "bun:test";
import { meterKind, suiteMeter, type MeterInput } from "./suitemeter";

const base: MeterInput = { instance: null, gate: null, audit: null, offers: [], devices: [],
  slots: [{ id: 3, label: null, branch: "branch/grundlage-1-check", letter: null, title: null }] };

describe("suiteMeter: merge checks and hand runs are runs of the Checks block", () => {
  test("a running merge check and a hand run are each a ball on another machine, owned by the session on their branch", () => {
    const m = suiteMeter({ ...base, checks: [
      { kind: "merge check", repo: "claude-fleet", branch: "branch/grundlage-1-check", at: 1000, where: "workhorse", what: "238ac53e" },
      { kind: "hand run", repo: "claude-fleet", branch: "branch/elsewhere", at: 2000, where: "workhorse", what: "k9-dom · band 6" },
    ] });
    const got = m.balls.map((b) => ({ kind: b.kind, station: b.station, slot: b.slot, where: b.where, what: b.what, at: b.at }));
    expect(got).toEqual([
      { kind: "merge check", station: "helper", slot: 3, where: "workhorse", what: "238ac53e", at: 1000 },
      { kind: "hand run", station: "helper", slot: null, where: "workhorse", what: "k9-dom · band 6", at: 2000 },
    ]);
    expect(m.balls[1]!.name).toBe("branch/elsewhere");
    expect(meterKind("merge check").label).toBe("Merge check");
    expect(meterKind("hand run").label).toBe("Hand run");
  });
  test("nothing reported, nothing drawn", () => {
    expect(suiteMeter(base).balls).toEqual([]);
    expect(suiteMeter({ ...base, checks: [] }).balls).toEqual([]);
  });
});

describe("suiteMeter: a sharded run whose plan cannot fit its helper's limit", () => {
  const running = (note?: string) => ({ phase: "running" as const, repo: "claude-fleet", main: "main", mainSha: "15e172d78aaa", startedAt: 5000, covers: ["(nightly)"],
    sharded: { n: 4, ...(note ? { note } : {}), shards: [1, 2, 3, 4].map((k) => ({ k, state: "running" as const, device: "workhorse" })) } });
  const audit = (note?: string) => ({ running: running(note), waiting: [], stats: null }) as unknown as MeterInput["audit"];
  test("says the planner's sentence on its ball, in the warning tone, before a shard lapses", () => {
    const note = "planned over the limit: shard 4/4 5955 s, and workhorse ends a suite after 3600 s — that shard ends unmeasured";
    const ball = suiteMeter({ ...base, audit: audit(note) }).balls.find((b) => b.key === "audit:run")!;
    expect([ball.what, ball.note, ball.tone]).toEqual(["main@15e172d7 · 0/4 parts done", note, "warn"]);
  });
  test("a plan that fits keeps the plain ball", () => {
    const ball = suiteMeter({ ...base, audit: audit() }).balls.find((b) => b.key === "audit:run")!;
    expect([ball.what, ball.note, ball.tone]).toEqual(["main@15e172d7 · 0/4 parts done", undefined, "plain"]);
  });
});
