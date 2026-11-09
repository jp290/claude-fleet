// The land door's 409 names each done-looking clause that fails, with what the view shows
// (lane-signals.ts#laneDoneLookingMisses, server.ts#selfLandTaskForMain rung 12). Before, it said
// "no signal" for any of them, and finding the clause behind two e2e/merge.ts reds took a door probe.
import { describe, expect, test } from "bun:test";
import { laneDoneLooking, laneDoneLookingMisses, laneWatchSignal, notDoneLookingRefusal,
  type LaneSignalView } from "../lane-signals";

const GATE = 500;
const ready: LaneSignalView = {
  alive: true, idleMs: 4000, git: { dirty: 0, ahead: 2 }, gitOp: false, merge: null,
  observed: true, awaiting: null, hostCommits: false,
};
const refusal = (v: LaneSignalView): string =>
  notDoneLookingRefusal(laneWatchSignal(v, GATE), laneDoneLookingMisses(v, GATE));

describe("the land door names the clause that fails", () => {
  test("a lane Fleet has just typed into: idle, with its milliseconds against the gate", () => {
    expect(refusal({ ...ready, idleMs: 63 })).toBe(
      "the lane is not done-looking (no signal; fails: idle: quiet for 63 ms of 500 ms)"
      + " — it must be alive, idle, clean and ahead of its base; let it finish, or commit its work, then call again");
  });

  test("a blocked merge and an uncommitted tree: both, in the order the door weighs them", () => {
    expect(laneDoneLookingMisses({ ...ready, merge: { status: "blocked" }, git: { dirty: 2, ahead: 1 } }, GATE)).toEqual([
      "no blocked/errored merge (a lost fast-forward is not one): the last merge is blocked",
      "clean tree: 2 uncommitted paths",
    ]);
  });

  test("facts not read yet are said as unread, never as a value", () => {
    expect(laneDoneLookingMisses({ ...ready, alive: null, git: null, idleMs: null }, GATE)).toEqual([
      "alive: liveness not read yet",
      "idle: no output reading",
      "clean tree: git not read yet",
      "git.ahead>0: git not read yet",
    ]);
  });

  test("an open rebase, a dead pane and nothing ahead", () => {
    expect(laneDoneLookingMisses({ ...ready, alive: false, gitOp: true, git: { dirty: 0, ahead: 0 } }, GATE)).toEqual([
      "alive: no agent runs in the pane",
      "no git op in progress: a rebase, merge, cherry-pick or revert is open in the worktree",
      "git.ahead>0: no commit ahead of its base",
    ]);
  });

  test("a lost fast-forward is no miss, and a done-looking lane has none", () => {
    const ffLost: LaneSignalView = { ...ready, merge: { status: "error", errorReason: "ff-lost" } };
    expect(laneDoneLookingMisses(ffLost, GATE)).toEqual([]);
    expect(laneDoneLooking(ffLost, GATE)).toBe(true);
    expect(laneDoneLookingMisses(ready, GATE)).toEqual([]);
  });

  test("an errored merge without a known reason blocks and says so", () => {
    expect(laneDoneLookingMisses({ ...ready, merge: { status: "error" } }, GATE))
      .toEqual(["no blocked/errored merge (a lost fast-forward is not one): the last merge errored without a known reason"]);
  });
});
