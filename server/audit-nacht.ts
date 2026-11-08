// THE EVENING AUDIT AND THE OWNER'S SHUTDOWN (direction „[Zitat entfernt]“, step 1).
//
// The full audit with the board tests runs once an evening on the workhorse (server.ts#auditClockTick,
// FLEET_AUDIT_NIGHTLY_AT). The owner switches the workhorse off when he wants, and his shutdown is
// never held up. Two things follow, and both live here so they can be read and tested without
// server.ts:
//   · a run cut off by the shutdown says so on its row — "stopped by shutdown" — instead of the
//     lapse a hard cut leaves ("claimed it and reported nothing"), which reads like a broken helper;
//   · an evening whose run measured nothing (stopped, lapsed, never a green or red) is no evening
//     with an audit, so the next evening runs it again even when main has not moved since.
//     Before, the clock booked the night at the moment it queued it and compared only the tip, so a
//     cut-off run of an unchanged main was never repeated (direction step 1: 3 of 4 nights no result).

// What the clock remembers of a repo's last nightly. `measured` is absent while the run is only
// queued (it may still measure), true for a green or red row, false for a row that measured nothing —
// and false for a sharded row with a shard the owner's shutdown stopped, even a red one: the red is a
// fact, but the stopped shard measured nothing, and its row says the nightly runs again (D1b, 7.11.).
export interface NightlyMemo { at: number; mainSha: string; measured?: boolean }

// Is tonight's run of this repo owed? `slot` is the newest evening slot at or before now, `head` the
// integration tip now. Owed when nothing was queued or written since the slot, and either main moved
// or the last nightly measured nothing.
export function nightlyOwed(last: NightlyMemo | undefined, slot: number, head: string): boolean {
  if (!last) return true;
  if (last.at >= slot) return false;
  return last.mainSha !== head || last.measured === false;
}

// The memo a written nightly row leaves.
export function nightlyMemoOf(row: { at: number; mainSha: string; result: string; checks?: { ran: number } | null;
  shards?: readonly { unmeasured?: string }[] }): NightlyMemo {
  const cut = row.shards?.some((s) => s.unmeasured === "shutdown") ?? false;
  const measured = !cut && (row.result === "red" || (row.result === "green" && !(row.checks && row.checks.ran === 0)));
  return { at: row.at, mainSha: row.mainSha, measured };
}

// The words a row carries for a run its helper stopped because the machine shut down. `ms` is how
// long it had run, `name` the helper's name, `nightly` whether the run was the evening's.
const STOPPED = "stopped by shutdown — ";
const AGAIN = "; the nightly runs again the next evening";
export function shutdownReason(name: string, ms: number, nightly: boolean): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  return `${STOPPED}${name} was shut down after ${min} min and measured nothing${nightly ? AGAIN : ""}`;
}

// …and the reason of a SHARDED row, which lists every shard that is not green as
// "shard k/n (name): <its reason>". When a shutdown stopped any of them the row says so FIRST, as an
// unsharded row does (the nightly is sharded on the workhorse): "stopped by shutdown — " leads, the
// stopped shards come first without the phrase, the others follow, and "the nightly runs again the
// next evening" closes the row once. Without a stopped shard the list is joined as before.
export function shardedUnknownReason(whys: readonly string[]): string {
  const stopped: string[] = [], rest: string[] = [];
  let again = false;
  for (const w of whys) {
    const at = w.indexOf(`: ${STOPPED}`);
    if (at < 0) { rest.push(w); continue; }
    let body = w.slice(at + 2 + STOPPED.length);
    if (body.endsWith(AGAIN)) { body = body.slice(0, -AGAIN.length); again = true; }
    stopped.push(`${w.slice(0, at)}: ${body}`);
  }
  if (!stopped.length) return whys.join("; ");
  return `${STOPPED}${[...stopped, ...rest].join("; ")}${again ? AGAIN : ""}`;
}

// THE PLAN THAT CANNOT FIT (Mangel 147, Orchestrator 7.11.): a helper ends a suite at its own limit
// (helper-daemon/daemon.ts suiteTimeoutSec), and a shard whose planned work is longer lapsed without a
// word — on 6.11. three of four shards, because the k15 mutants had outgrown the split. `perShard` is
// the planned seconds of shard 1..n (e2e/ctx.ts#shardPlan over the run's own tree and scope), `limitSec`
// the limit of the helper that took the run's first shard, `name` that helper. Null when every shard fits.
export function planOverLimitNote(perShard: readonly number[], limitSec: number, name: string): string | null {
  const n = perShard.length;
  const over = perShard.map((s, i) => ({ k: i + 1, s: Math.round(s) })).filter((x) => x.s > limitSec);
  if (!n || !over.length) return null;
  const total = Math.round(perShard.reduce((a, b) => a + b, 0));
  const shards = over.map((x) => `shard ${x.k}/${n} ${x.s} s`).join(", ");
  const whole = total > n * limitSec ? `; the whole run, ${total} s, is more than ${n} × ${limitSec} s, so no split into ${n} fits` : "";
  return `planned over the limit: ${shards}, and ${name} ends a suite after ${limitSec} s${whole} — `
    + `${over.length === 1 ? "that shard ends" : "those shards end"} unmeasured`;
}
