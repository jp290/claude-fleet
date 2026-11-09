// --- `done-looking` as a DETERMINISTIC predicate (docs/attic/perception-layer.md §3).
//
// The term existed only as an LLM label: DIGEST_CONDITIONS lists it, and the digest worker is
// handed the rule in prose. An auto-trigger must not hang off a model output when every input is
// already a server-side fact (verification.md: deterministic > statistical), and making the
// demand-triggered, advisory digest the trigger for an ACTION would silently invert its contract.
//
// So the rule lives here ONCE, as a list of clauses that carry both halves: the `prose` the digest
// worker is handed, and the `holds` test the auto-③ path evaluates. The prompt line is COMPOSED
// from the same list the predicate iterates — the specification and the implementation cannot drift
// apart without the prompt changing in the same edit. The digest keeps its own label (it also
// classifies non-lane slots this predicate does not care about); it is simply no longer the source.
//
// Inputs are exactly the fields stewardSlotsView already computes, so this stays a pure function
// over facts Fleet has: no git calls, no clock, no I/O.

export interface LaneSignalView {
  alive: boolean | null;
  idleMs: number | null;
  git: { dirty: number; ahead: number } | null;
  gitOp: boolean | null;
  merge: { status: string; errorReason?: MergeErrorReason } | null;
  // has this pane's output ever been observed? `idleMs` is derived from Slot.lastOutput, which is 0
  // until the poll sees a first byte — and 0 yields a NUMBER (~1.79e12 ms), not a null. done-looking
  // survives that by other means; `stalled` cannot (see STALLED_RULES).
  observed: boolean;
  // the owner's parking brake (Slot.awaiting) — a clarify lane told to report and wait
  awaiting: "owner" | "main" | null;
  // adapter-declared ownership of the repository write: true means the lane produces files while
  // Fleet's HOST records them (POST /api/slots/:id/commit). This is a fact supplied by server.ts,
  // not something this pure predicate guesses from a harness id.
  hostCommits: boolean;
}

// a merge the owner has to look at is not a lane that finished its work
const MERGE_BLOCKING = ["blocked", "error"];

// --- THE ONE ERROR THAT IS NOT A VERDICT ABOUT THE TREE.
//
// Measured 2026-09-02 06:09-07:20 CEST (program 66499a03, MAIN slot 4, lane slot 8): a guarded
// self-land rebased cleanly, the gate ran GREEN (110 s of work after 1838 s behind the suite
// mutex), and then `git merge --ff-only` was refused because a docs-only commit had landed on main
// meanwhile. mergeJob writes that as `status: "error"`, "error" is MERGE_BLOCKING, and from that
// moment the lane could never be done-looking again: the lane-ready watch could not fire, and
// clause (11) of the self-land door answered every retry `the lane is not done-looking (no
// signal)` — with and without `{"confirm":true}`, and after main had moved a second time. The
// owner had to land it. Step 5 of that Program silently degraded to owner-land.
//
// The sentence above is TRUE for a blocked resolution, a red verify and a conflict the resolver
// could not settle: something in that tree needs eyes. It is FALSE here. Nothing needs looking at
// — the tree passed its own gate, the land was authorised, and the only thing that happened is
// that somebody else's commit arrived first. So this ONE fact is exempted.
//
// It is exempted as a TYPED fact and never by reading `detail`. `detail` is prose written for a
// human ("rebase ok, but fast-forwarding main failed: …"), and a predicate that parsed it would
// re-block the lane silently the day that sentence is reworded. The test is POSITIVE over a closed
// enum, in the same direction every clause in this file argues for: an absent, unknown or legacy
// `errorReason` is UNKNOWN and blocks exactly as every error always has. Widening this list is
// therefore a deliberate act per value, never a side effect.
//
// THE SECOND VALUE, and it is the same sentence about a different half of the machine (M3, owner
// 2026-09-06, docs/messungen/2026-09-06-merge-prozess-robust.md §3 M3): `dirty-main` means the
// MAIN CHECKOUT holds uncommitted changes to a file this land touches, so `git merge --ff-only`
// there cannot succeed. Twice on 2026-09-05 a lane paid a full gate plus its queue to be told
// that in a git error string. Nothing in the LANE is wrong — it is idle, clean and ahead, and the
// moment the human commits or stashes in their own checkout the same land goes through — so it
// belongs on this list for exactly the reason `ff-lost` does, and for no weaker one.
// THE THIRD AND FOURTH VALUES ARE THE SAME SENTENCE ABOUT THE OTHER HOST (W5d, owner 2026-09-23,
// „[Zitat entfernt]“). Since the hub arbitrates before main moves locally,
// a land can now be refused by a machine that is not this one:
//   · `hub-lost` — the hub already holds commits this host does not, i.e. the OTHER lander won the
//     race. Byte for byte the argument `ff-lost` makes, one host further away: the tree passed its
//     own gate, the land was authorised, somebody else's commit merely arrived first.
//   · `hub-unreachable` — the hub could not be asked at all, so nothing decided anything. Also not
//     a statement about the lane: it is idle, clean, ahead and green, and the same land goes
//     through the moment the hub answers, exactly as `dirty-main` clears when the human commits.
// Both are exempted for the reason the two above them are, and for no weaker one. Widening this
// list stays what its own note says — a deliberate act per value, argued here and nowhere else.
// THE FIFTH (9e587653, W5d follow-up): `hub-only` — the hub ACCEPTED the land and this host's own
// fast-forward then failed (a direct commit, or a dirty checkout, in the push's network window).
// The hub holds the lane tip on the old main; local main does not. Still nothing wrong with the
// lane — it passed its gate and was accepted — so it is exempted like the four above. What differs
// is the remedy: not a re-land but a human reconciling two shas, which is why it never retries.
// THE SIXTH (a9629daa, the squash land): `lane-moved` — a land carrying a switch of the MAIN's land
// call (`squash`, `keep`) found the lane branch on another commit than the one its gate measured,
// because the lane committed while the gate ran. Nothing moved: the compare-and-swap that would put
// the branch on the squash commit refused, and main was never advanced. The lane did nothing wrong
// either — it went on working, which is what a live lane does — and the same land on its new tip
// goes through the same door, so it is exempted for the reason `ff-lost` is.
export type MergeErrorReason = "ff-lost" | "dirty-main" | "hub-lost" | "hub-unreachable" | "hub-only" | "lane-moved";
export const MERGE_ERROR_REASONS: readonly MergeErrorReason[] = ["ff-lost", "dirty-main", "hub-lost", "hub-unreachable", "hub-only", "lane-moved"];

export function mergeBlocksLane(m: LaneSignalView["merge"]): boolean {
  if (!MERGE_BLOCKING.includes(m?.status ?? "")) return false;
  // THE PAIR, not the reason alone. A first cut tested only `errorReason` and thereby exempted a
  // `blocked` row that happened to carry it — caught by this slice's own predicate check before it
  // ever reached a lane. `blocked` is a merge the owner must look at whatever any persisted row
  // claims about it, and the loader (server.ts#withValidErrorReason) validates the SAME pair, so
  // the two halves cannot disagree about which shape the exemption belongs to.
  // THE LIST ITSELF is the exemption, not a literal repeated here (M3, 2026-09-06). When there was
  // one value the two spellings were the same test; with two they are not, and the difference is a
  // reason that the loader keeps across a boot while this predicate silently goes on blocking —
  // a lane the enum says is fine that no clause would ever let finish. So both halves read
  // MERGE_ERROR_REASONS, and widening it stays what its own note says: a deliberate act per value.
  // `!== undefined` first, in this file's direction: an ABSENT reason is UNKNOWN and blocks.
  return !(m?.status === "error" && m.errorReason !== undefined
    && MERGE_ERROR_REASONS.includes(m.errorReason));
}

export interface LaneRule {
  readonly prose: string;
  readonly holds: (v: LaneSignalView, idleThresholdMs: number) => boolean;
  // the ONE clause that is a clock rather than a fact — see laneQuietSince
  readonly clock?: true;
  // what the view shows when the clause does NOT hold, said beside it by laneDoneLookingMisses
  readonly miss?: (v: LaneSignalView, idleThresholdMs: number) => string;
}

const gitUnread = "git not read yet";
// Every clause is required (an AND), and every one of them is a NEGATION test the ③ trigger must
// survive: an unknown fact (null alive, null git, un-ticked idleMs) reads as NOT done-looking —
// never as permission to spawn.
export const DONE_LOOKING_RULES: readonly LaneRule[] = [
  { prose: "alive", holds: (v) => v.alive === true,
    miss: (v) => v.alive === null ? "liveness not read yet" : "no agent runs in the pane" },
  { prose: "idle", holds: (v, t) => v.idleMs !== null && v.idleMs >= t, clock: true,
    miss: (v, t) => v.idleMs === null ? "no output reading" : `quiet for ${v.idleMs} ms of ${t} ms` },
  { prose: "no git op in progress", holds: (v) => v.gitOp !== true,
    miss: () => "a rebase, merge, cherry-pick or revert is open in the worktree" },
  { prose: "no blocked/errored merge (a lost fast-forward is not one)", holds: (v) => !mergeBlocksLane(v.merge),
    miss: (v) => v.merge?.status !== "error" ? `the last merge is ${v.merge?.status ?? "unknown"}`
      : `the last merge errored ${v.merge.errorReason ? `(${v.merge.errorReason})` : "without a known reason"}` },
  { prose: "clean tree", holds: (v) => v.git !== null && v.git.dirty === 0,
    miss: (v) => v.git === null ? gitUnread : `${v.git.dirty} uncommitted path${v.git.dirty === 1 ? "" : "s"}` },
  { prose: "git.ahead>0", holds: (v) => v.git !== null && v.git.ahead > 0,
    miss: (v) => v.git === null ? gitUnread : "no commit ahead of its base" },
];

// The clauses that fail, each with what the view shows. The land door said "no signal" for any of
// them, and finding which one it was took a probe and a day (e2e/merge.ts, 2026-11-08: it was idle).
export function laneDoneLookingMisses(v: LaneSignalView, idleThresholdMs: number): string[] {
  return DONE_LOOKING_RULES.filter((r) => !r.holds(v, idleThresholdMs))
    .map((r) => r.miss ? `${r.prose}: ${r.miss(v, idleThresholdMs)}` : r.prose);
}

// the land door's refusal (server.ts#selfLandTaskForMain, rung 12): the signal, then each failing clause
export function notDoneLookingRefusal(signal: string | null, misses: readonly string[]): string {
  return `the lane is not done-looking (${signal ?? "no signal"}${misses.length ? `; fails: ${misses.join("; ")}` : ""})`
    + " — it must be alive, idle, clean and ahead of its base; let it finish, or commit its work, then call again";
}

// the digest worker's rule line, generated from the clauses above — see the note at the top
export const DONE_LOOKING_PROSE =
  `${DONE_LOOKING_RULES.map((r) => r.prose).join(" + ")} → done-looking`;

export function laneDoneLooking(v: LaneSignalView, idleThresholdMs: number): boolean {
  return DONE_LOOKING_RULES.every((r) => r.holds(v, idleThresholdMs));
}

// --- `host-commit-looking`: a SECOND predicate, not a relaxed done-looking.
//
// A host-committed harness cannot make done-looking true: its intended finished shape is dirty>0
// and ahead===0 until the host records the work. The same git shape on a self-committing harness is
// merely stalled-dirty, so adapter ownership is a required positive fact here. `awaiting:null`
// excludes a clarify lane parked by design. As above, every permission-shaped fact is tested in
// the positive direction; an unknown alive/git/idle/git-op never becomes permission to notify.
// The ahead===0 clause also makes this predicate disjoint from done-looking by construction.
export const HOST_COMMIT_LOOKING_RULES: readonly LaneRule[] = [
  { prose: "host commits for this harness", holds: (v) => v.hostCommits === true },
  { prose: "alive", holds: (v) => v.alive === true },
  { prose: "idle", holds: (v, t) => v.idleMs !== null && v.idleMs >= t, clock: true },
  { prose: "no git op in progress", holds: (v) => v.gitOp === false },
  { prose: "no blocked/errored merge (a lost fast-forward is not one)", holds: (v) => !mergeBlocksLane(v.merge) },
  { prose: "dirty tree", holds: (v) => v.git !== null && v.git.dirty > 0 },
  { prose: "git.ahead===0", holds: (v) => v.git !== null && v.git.ahead === 0 },
  { prose: "awaiting:null", holds: (v) => v.awaiting === null },
];

export function laneHostCommitLooking(v: LaneSignalView, idleThresholdMs: number): boolean {
  return HOST_COMMIT_LOOKING_RULES.every((r) => r.holds(v, idleThresholdMs));
}

// The watch needs not only the OR but which disjoint predicate supplied it, because the receiver's
// next action differs. Keeping the selector pure makes the new arm testable without weakening the
// fleet-wide foreign-harness automation policy merely to create an integration fixture.
export type LaneWatchSignal = "done-looking" | "host-commit-looking";
export function laneWatchSignal(v: LaneSignalView, idleThresholdMs: number): LaneWatchSignal | null {
  if (laneDoneLooking(v, idleThresholdMs)) return "done-looking";
  if (laneHostCommitLooking(v, idleThresholdMs)) return "host-commit-looking";
  return null;
}

// --- THE STAND REMINDER (row b366597f): when does the server tell a lane its stand is behind?
//
// Owner 2026-10-07, on the reminder: „[Zitat entfernt]“ — so exactly
// two measurable triggers and nothing else, both counted from the lane's LAST STAND (the `ahead` it
// stored when it wrote it; 0 while it wrote none):
//   commits — ahead grew by at least `commitsThreshold` since then;
//   idle    — the lane rested `idleThresholdMs` and ahead grew at all since then (never a pure idle
//             trigger: a lane with nothing new since its stand is not reminded however long it rests).
// Each fires at most once per stand (`fired`, reset by the next stand). Never while the lane awaits
// someone, and never when a stand or a terminal report already stands AFTER the last commit — being
// done-looking does not block it (an idle, clean lane with commits is exactly the idle trigger).
// A threshold of 0 switches its trigger off. Unknown is never permission: no ahead, no commit time
// or no observed output reads as "not now". Whether the pane works is canDeliver's question.
export type LaneStandTrigger = "commits" | "idle";
export interface LaneStandView {
  ahead: number | null;            // commits ahead of the lane's base now (tickGit cache)
  standAhead: number;              // ahead stored with the last stand; 0 while none was written
  standAt: number | null;          // when the last stand was written
  lastCommitAt: number | null;     // the lane HEAD's commit time, ms
  terminalReportAt: number | null; // newest complete/failed/needs-main report of this occupation
  idleMs: number | null;           // null = no pane output observed
  awaiting: boolean;
  fired: readonly LaneStandTrigger[];
}
export function laneStandNudge(v: LaneStandView, commitsThreshold: number, idleThresholdMs: number): LaneStandTrigger | null {
  if (v.awaiting || v.ahead === null || v.lastCommitAt === null) return null;
  const grown = v.ahead - v.standAhead;
  if (grown <= 0) return null;
  if (v.standAt !== null && v.standAt >= v.lastCommitAt) return null;
  if (v.terminalReportAt !== null && v.terminalReportAt >= v.lastCommitAt) return null;
  if (commitsThreshold > 0 && grown >= commitsThreshold && !v.fired.includes("commits")) return "commits";
  if (idleThresholdMs > 0 && v.idleMs !== null && v.idleMs >= idleThresholdMs && !v.fired.includes("idle")) return "idle";
  return null;
}
// the one line the lane gets — the route and the three things a stand says, nothing to fill in
export function laneStandNudgeText(trigger: LaneStandTrigger, grown: number, idleMs: number | null): string {
  const commits = `${grown} ${grown === 1 ? "neuer Commit" : "neue Commits"} seit deinem letzten Stand`;
  const why = trigger === "commits" ? commits : `seit ${Math.round((idleMs ?? 0) / 60_000)} min ruhig, ${commits}`;
  return `[fleet] ${why} — schreib deiner MAIN den Stand: POST /api/self/handover {"intent":"fertig … / fehlt … / blockiert …"} (x-fleet-self-token).`;
}

export type LaneWatchEventKind = "lane-ready" | "host-commit-ready";
// This is the complete event payload: closed, typed Fleet facts only. In particular it has no
// text/command/detail escape hatch that could turn persisted state into pane input after reload.
export interface LaneWatchEventPayload {
  ahead: number;
  dirty: number;
  idleMs: number;
  observed: boolean;
  gitOp: boolean | null;
  awaiting: "owner" | "main" | null;
  hostCommits: boolean;
}
export interface LaneWatchEventView {
  id: string;
  kind: LaneWatchEventKind;
  payload: LaneWatchEventPayload;
  subjectName?: string;
}

export type MergeWatchEventStatus =
  "merged" | "blocked" | "error" | "resolved" | "interrupted" | "awaiting-author";
export interface MergeWatchVerifyPayload {
  ok: boolean | null;
  timedOut?: true;
  waitedOut?: true;
  serverDown?: true;
  stale?: true;
}
export interface MergeWatchEventPayload {
  status: MergeWatchEventStatus;
  landed: boolean;
  branch: string;
  at: number;
  verify?: MergeWatchVerifyPayload;
  conflicted?: string[];
  resolvedBy?: "agent" | "author";
}
export interface MergeWatchEventView {
  id: string;
  kind: "merge-terminal";
  payload: MergeWatchEventPayload;
  subjectName?: string;
}

export interface AuditWatchCoverPayload {
  branch: string;
  mainAfter: string;
}
export interface AuditWatchEventPayload {
  result: "green" | "red" | "unknown";
  mainSha: string;
  covers: AuditWatchCoverPayload[];
  checks: { ran: number; failed: number; ranIsLowerBound?: true } | null;
  reason?: string;
  // WHICH CHAIN produced this result. Present only on a run that took the docs-only short chain
  // (install+pins); absent is the full configured suite, which is what every older event means
  // too. Without it the subscriber reads a green with a handful of checks and cannot tell a
  // proportional measurement from a suite that barely started.
  proportional?: true;
}
export interface AuditWatchEventView {
  id: string;
  kind: "post-land-audit";
  payload: AuditWatchEventPayload;
}

export interface DeployWatchEventPayload {
  ok: boolean | null;
  stage: "build" | "restart" | "boot";
  target: string | null;
  bootHead: string | null;
  hitTarget: boolean | null;
  bundleStale: boolean | null;
  at: number;
  reason?: string;
}
export interface DeployWatchEventView {
  id: string;
  kind: "deploy-terminal";
  payload: DeployWatchEventPayload;
}

// THE COMMAND JOB's verdict, and it carries the one thing the audit and deploy payloads do not
// need: a LIST OF ARTEFACTS. A `command` job exists to move work off this box and get something
// BACK — the receipt without the artefact digest would only say "it ran", which the exit code
// already says. `bytes` is a number and never the content: this notification is a sentence typed
// into a pane, and a pane is the wrong place for a file (the upload is its own slice).
// `artifacts: []` is a legitimate answer (a `bun run build` asked for nothing), NEVER a failure —
// the two are separated by `exitCode`, and only by it.
export interface CommandJobArtifactPayload {
  path: string;
  sha256: string;
  bytes: number;
}
export interface CommandJobWatchEventPayload {
  result: "green" | "red" | "unknown";
  cmd: string;
  exitCode: number | null;
  artifacts: CommandJobArtifactPayload[];
  reason?: string;
}
export interface CommandJobWatchEventView {
  id: string;
  kind: "command-job";
  payload: CommandJobWatchEventPayload;
}

// THE PREVIEW VERDICT a lane gets back for the suite it handed to another machine. It is the one
// payload in this family whose receiver DID NOT SUBSCRIBE: a lane may not hold a watch
// (/api/self/watch is non-lane-only), so before this existed the only way a lane could learn its
// own answer was to poll GET /api/self/suite-offer turn after turn, at the cost of its whole
// context per poll. The fields are therefore chosen for a lane that must decide ONE thing from the
// pane text alone — keep going or look — and nothing else:
//   · `result` and `exitCode` are the verdict and its provenance-free half.
//   · `fails` is capped here rather than at the reader: a red preview of a 4000-check suite names
//     as many failures as it likes, and a pane hint is not a report.
//   · `tail` is ONE line, deliberately. The full output lives on the job; a hint that pasted a
//     suite tail into a composer would be the same context cost the poll had.
//   · `branch` because a lane that rebased since the handover must be able to see WHICH tree.
// ONE declaration for both ends of this payload: the mint (server.ts#laneSuiteEventPayload) and
// the hydration (server/types.ts#fleetEventFrom). Two copies would let a persisted row be wider
// than a fresh one, which is exactly the drift a pane budget cannot afford.
//
// AND THE NUMBERS ARE SMALL ON PURPOSE. A FleetEvent rode `/api/sessions` WHOLE until 2026-09-13,
// which every open tab polls every 2 s under a MEASURED 14 KiB budget with about 1 300 B of headroom
// (e2e/tasks.ts, docs/data-saver.md §1). The first version of this payload carried 20 names at 200
// chars — 4 KB per red row, i.e. the budget three times over on a single red. The poll now carries
// only result/branch/failCount of a row (src/opsevents.ts#opsPollRow); the caps still bound the pane
// text and GET /api/events. The job keeps the full list
// (50 × 300, `server.ts#helperFailNames`) and `GET /api/self/suite-offer` serves it; this payload
// is a HINT and is sized like one. `failCount` is what makes the truncation honest: three names
// and "of twelve" says something a silently cut list does not.
export const LANE_SUITE_EVENT_FAILS_MAX = 3;
export const LANE_SUITE_EVENT_FAIL_NAME_MAX = 120;
export const LANE_SUITE_EVENT_TAIL_MAX = 200;
export interface LaneSuiteWatchEventPayload {
  result: "green" | "red" | "unknown";
  branch: string;
  exitCode: number | null;
  // at most LANE_SUITE_EVENT_FAILS_MAX names — a sample, never the list
  fails: string[];
  // how many there really were. `failCount > fails.length` is the ordinary case on a real suite
  // and the message says so; a reader must never take `fails` for the whole truth.
  failCount: number;
  tail: string;
  reason?: string;
}
export interface LaneSuiteWatchEventView {
  id: string;
  kind: "lane-suite";
  payload: LaneSuiteWatchEventPayload;
}

// THE LANE THAT HIT A HUMAN-ONLY DIALOG (.claude/hooks/lane-permission.ts). Minted by
// server.ts#openHarnessBlock from the hook's own report, never from a Watch: a lane may not
// subscribe, and the MAIN or owner who should hear it never asked. `detail` is the request as the
// hook saw it (capped, credential-shaped runs redacted), `key` the server's dedupe identity of
// signal+tool+detail, `count` how often THIS occupation sent that key, `escalated` the one row per
// key that says the deny text alone did not break a loop.
export const HARNESS_BLOCK_DETAIL_MAX = 300;
export const HARNESS_BLOCK_TOOL_MAX = 64;
export interface HarnessBlockEventPayload {
  signal: "denied" | "waiting";
  tool: string | null;
  detail: string;
  key: string;
  count: number;
  escalated: boolean;
}
export interface HarnessBlockEventView {
  id: string;
  kind: "harness-block";
  payload: HarnessBlockEventPayload;
  subjectName?: string;
}

// THE ③ VERDICT A TASK ROW ASKED FOR (Task.review = "advisory"). Minted by server.ts#fileLaneReview
// when the reviewer finishes on that row's lane, never from a Watch: the row's author asked for it at
// filing time, not the receiver. Advisory and nothing more — it gates no land and closes no report.
// `diffSha` is the `git patch-id --stable` of the diff the reviewer READ (null = not establishable);
// `describedThisDiff` compares it with the lane's diff at filing time (null = unknown, never "yes").
export const LANE_REVIEW_FINDINGS_MAX = 5;
export const LANE_REVIEW_TITLE_MAX = 200;
export const LANE_REVIEW_FILE_MAX = 300;
export const LANE_REVIEW_NOTES_MAX = 300;
export interface LaneReviewEventFinding {
  title: string;
  file: string;
  line: number | null;
  impact: "high" | "medium" | "low";
}
export interface LaneReviewEventPayload {
  taskId: string;
  programId: string | null;
  diffSha: string | null;
  head: string | null;
  model: string;
  describedThisDiff: boolean | null;
  raw: boolean;
  findingCount: number;
  findings: LaneReviewEventFinding[];
  notes: string;
}
export interface LaneReviewEventView {
  id: string;
  kind: "lane-review";
  payload: LaneReviewEventPayload;
  subjectName?: string;
}

export type ClarificationBasis = "program-main" | "lane-watch" | "program-main+lane-watch" | "orchestrator";
// Closed server-stamped provenance only. The question is the one caller field admitted by the
// request route; no receiver, command, or arbitrary detail can hitch a ride through persistence.
export interface ClarificationEventPayload {
  requestId: string;
  question: string;
  taskId: string | null;
  originId: string | null;
  programId: string | null;
  basis: ClarificationBasis;
}
export interface ClarificationEventView {
  id: string;
  kind: "clarification-request";
  payload: ClarificationEventPayload;
  subjectName?: string;
}

export function laneWatchEventKind(signal: LaneWatchSignal): LaneWatchEventKind {
  return signal === "host-commit-looking" ? "host-commit-ready" : "lane-ready";
}

export function laneWatchPayload(v: LaneSignalView): LaneWatchEventPayload {
  if (!v.git || v.idleMs === null) throw new Error("a watch event requires known git and idle facts");
  return {
    ahead: v.git.ahead,
    dirty: v.git.dirty,
    idleMs: v.idleMs,
    observed: v.observed,
    gitOp: v.gitOp,
    awaiting: v.awaiting,
    hostCommits: v.hostCommits,
  };
}

// --- WHAT THE LANE HAS SAID ITSELF, beside what the predicate says about it.
//
// Measured 2026-09-12 (Program-MAIN slot 6, events 081df3b8 · b5f52966 · a3078cf0 · 040126d2): three
// of four lane-ready deliveries reached a lane that was still waiting on verification it ran in the
// BACKGROUND — a suite ticket, a monitor, six shells. idle + clean + ahead>0 was formally true in all
// four; only the fourth lane had filed its terminal fleet-report. The report is the one existing
// server fact that separated them (the audit trail orders every report and fire), so it rides along.
// It is read at DELIVERY, not at mint: a report filed while the event waited on a busy receiver is
// news the pane should get. `null` = not read, which the text says instead of guessing "none".
// It does NOT make the message a report and does not replace the pane read — a lane can file and
// keep working, and an offered preview suite can still be running after it (slot 1 did exactly that).
export interface LaneSelfWord {
  report: { id: string; status: string } | null;
  // an offer of this lane in state open/claimed — verification that is demonstrably not finished
  suiteOffer: { id: string; state: string } | null;
}

function laneSelfWordLine(w: LaneSelfWord | null): string {
  if (!w) return `Terminal report from that lane: not read. `;
  const offer = w.suiteOffer
    ? ` A preview suite it offered is still ${w.suiteOffer.state} (job ${w.suiteOffer.id}), so its verification is not finished.`
    : "";
  if (!w.report)
    return `Terminal report from that lane: NONE on file — it has not filed its fleet-report, so treat `
      + `this signal as PREMATURE; a lane waiting on verification it runs in the background looks exactly like this.${offer} `;
  return `Terminal report from that lane: ${w.report.id} (status=${w.report.status}) is on file — its own `
    + `word, which still does not tell you what the pane is doing now.${offer} `;
}

// A LANE IS NAMED BY ITS PERSISTED NAME FIRST (S3d): "lane 4A (slot 9, fleet/…)" is the address the
// Leiste and /api/slots/4A carry, stamped on the event row at mint (server.ts#laneNameOf) so the text
// still says it after the lane has landed. A row minted before the stamp existed, or about a lane
// that never held a letter, keeps the older "slot 9 (fleet/…)" — never a name derived here.
export const laneSubject = (slot: number, paren: string, name: string | undefined): string =>
  name ? `lane ${name} (slot ${slot}, ${paren})` : `slot ${slot} (${paren})`;

export function laneWatchMessage(slot: number, branch: string, event: LaneWatchEventView,
  word: LaneSelfWord | null): string {
  const { id, kind, payload: p } = event;
  const ack = `After reading, acknowledge event ${id}: POST /api/self/events/${id}/ack with `
    + `the header x-fleet-self-token from the FLEET_SELF_TOKEN environment variable, sent through printf into curl -H @<(…) as your start shows, never the token itself in a command.`;
  if (kind === "host-commit-ready") {
    return `[fleet] ${laneSubject(slot, branch, event.subjectName)} [event ${id}] now LOOKS ready for a host commit — pane idle, `
      + `${p.ahead} ahead / ${p.dirty} dirty. The work is UNCOMMITTED, 0 ahead is expected `
      + `for this harness, and the next step is a host commit via POST /api/slots/${slot}/commit. This is the `
      + `server's weaker predicate over facts (host commits + idle + dirty>0 + ahead===0 + awaiting:null), `
      + `NOT a report from that lane. Read the pane before you commit, review, or land. ${ack}`;
  }
  return `[fleet] ${laneSubject(slot, branch, event.subjectName)} [event ${id}] now LOOKS done — pane idle, tree clean, `
    + `${p.ahead} ahead / ${p.dirty} dirty. That is the server's predicate over facts `
    + `(idle + clean + ahead>0), NOT a report from that lane: it reads identically for a lane running a `
    + `suite, a lane parked waiting on the owner, and a lane that compiled a brief instead of building. `
    + laneSelfWordLine(word)
    + `Read the pane before you act, and never land on this message alone. ${ack}`;
}

const eventAck = (id: string): string =>
  `After reading, acknowledge event ${id}: POST /api/self/events/${id}/ack with `
  + `the header x-fleet-self-token from the FLEET_SELF_TOKEN environment variable, sent through printf into curl -H @<(…) as your start shows, never the token itself in a command.`;

export function mergeWatchMessage(slot: number, cwd: string, event: MergeWatchEventView): string {
  const p = event.payload;
  const verify = p.verify === undefined ? "unverified (no verify result)"
    : p.verify.waitedOut ? "verify never started"
    : p.verify.timedOut ? "verify timed out"
    : p.verify.serverDown ? "verify never measured (a suite server did not come up)"
    : p.verify.ok === true ? "verify green"
    : p.verify.ok === false ? "verify RED"
    : "verify skipped";
  const next = p.status === "resolved"
    ? " Awaiting your review; it is NOT landed."
    : p.status === "awaiting-author"
    ? " It is waiting on the author/review path and is NOT landed."
    : p.status === "interrupted"
    ? " The run was interrupted and is unmeasured; it is NOT landed."
    : p.landed ? "" : " It is NOT landed.";
  return `[fleet] merge [event ${event.id}] for ${laneSubject(slot, `${p.branch}, ${cwd}`, event.subjectName)} reached terminal `
    + `status=${p.status}; landed=${p.landed ? "YES" : "NO"}; ${verify}.${next} This is a successful `
    + `notification of the terminal result, not a claim that the merge succeeded. ${eventAck(event.id)}`;
}

export function auditWatchMessage(repo: string, mainAfter: string, event: AuditWatchEventView): string {
  const p = event.payload;
  const checks = p.checks
    ? `${p.checks.ranIsLowerBound ? "at least " : ""}${p.checks.ran} checks, ${p.checks.failed} failed`
    : "check count unknown";
  const why = p.reason ? ` Reason: ${p.reason}.` : "";
  // the chain is named where the numbers are, because it is what makes them readable: a green over
  // install+pins is a statement about prose claims, not about the suite.
  const chain = p.proportional ? " chain=proportional (docs-only: install+pins, not the full suite)" : "";
  return `[fleet] post-land audit [event ${event.id}] for ${repo} land ${mainAfter} reached terminal `
    + `result=${p.result}; audited tip=${p.mainSha || "unknown"}; ${checks}${chain}.${why} This notification `
    + `does not adjudicate, undo, or deploy anything. ${eventAck(event.id)}`;
}

export function deployWatchMessage(deployId: string, event: DeployWatchEventView): string {
  const p = event.payload;
  const verdict = p.ok === true ? "YES" : p.ok === false ? "NO" : "UNVERIFIED";
  const why = p.reason ? ` Reason: ${p.reason}.` : "";
  return `[fleet] deploy [event ${event.id}] for ${deployId} reached terminal stage=${p.stage}; `
    + `ok=${verdict}; target=${p.target ?? "unknown"}; bootHead=${p.bootHead ?? "unknown"}; `
    + `hitTarget=${p.hitTarget === null ? "unknown" : p.hitTarget}; `
    + `bundleStale=${p.bundleStale === null ? "unknown" : p.bundleStale}.${why} This is a successful `
    + `notification of the terminal result, not a claim that the deploy succeeded. ${eventAck(event.id)}`;
}

export function commandJobWatchMessage(jobId: string, event: CommandJobWatchEventView): string {
  const p = event.payload;
  // the three artefact facts, and the CAP is named rather than silently applied: a receipt that
  // shows 8 of 50 entries and does not say so reads as a complete list.
  const shown = p.artifacts.slice(0, 8);
  const files = p.artifacts.length === 0
    ? "no artefacts were asked for or none matched"
    : `${p.artifacts.length} artefact(s)`
      + `${shown.map((a) => ` ${a.path} sha256=${a.sha256.slice(0, 12)} ${a.bytes} B`).join(";")}`
      + `${p.artifacts.length > shown.length ? ` (+${p.artifacts.length - shown.length} more)` : ""}`;
  const why = p.reason ? ` Reason: ${p.reason}.` : "";
  return `[fleet] remote command job [event ${event.id}] ${jobId} reached terminal result=${p.result}; `
    + `cmd=${p.cmd}; exit=${p.exitCode === null ? "none" : p.exitCode}; ${files}.${why} The artefacts were `
    + `hashed in the helper's clone and NOT uploaded — this names them, it does not deliver them. `
    + `${eventAck(event.id)}`;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

// A QUOTED-BACK SUBJECT is a pointer, not a copy: the receiver wrote it (a MAIN's question, a
// MAIN's attention text) and holds it on its own read route. Rendering it whole cost a 2 000-char
// attention a 2 000-char paste for a 20-char answer. The cut names itself with "…" and the
// original length, so nobody reads a clipped subject as the whole of it.
export const QUOTED_SUBJECT_MAX = 160;
const quotedSubject = (text: string): string => {
  const line = oneLine(text);
  return line.length <= QUOTED_SUBJECT_MAX ? line
    : `${line.slice(0, QUOTED_SUBJECT_MAX).trimEnd()}… (${line.length} chars)`;
};

// THE PREVIEW HINT. Two sentences the lane needs and a pointer, and the LAST of them names where
// the full text is — the whole point of the one-line tail is that the pane never carries the run.
// It says `landed`/`gated` nowhere on purpose: a preview gates nothing and never has.
export function laneSuiteWatchMessage(jobId: string, event: LaneSuiteWatchEventView): string {
  const p = event.payload;
  // the SAMPLE is labelled as one. `failCount` is the number that matters and the names are three
  // of it at most — saying "2 failures: a, b" over a run that had twelve would be the worst kind
  // of wrong here, because it reads like a complete answer.
  const failed = p.result === "unknown"
    // A LOST RUN IS NOT A CLEAN ONE. "no failures" about a job whose runner never sent a verdict
    // would read green in exactly the pane that has to decide what to do instead (run it here,
    // re-offer, let it go — nothing re-runs by itself), which is the one misreading this rail
    // exists to prevent. The offer no longer binds: a terminal state is not open or claimed.
    ? "NO VERDICT — nothing was measured; the offer no longer binds this tree"
    : p.failCount === 0
    // TWO DIFFERENT ZEROES, and collapsing them would erase the measurement that bought `fails[]`
    // in the first place (2026-09-05, job c893717a: red 1 of 3717 and WHICH one was not answerable
    // from this box). A green names none because there were none; a RED that names none means the
    // parser found nothing in the retained tail, which is an absence of knowledge, not of failures.
    ? (p.result === "red" ? "NO failing check name could be read — look at the job" : "no failures")
    : p.fails.length >= p.failCount
      ? `${p.failCount} named failure(s): ${p.fails.join(", ")}`
      : `${p.failCount} failure(s), ${p.fails.length} named here: ${p.fails.join(", ")} (the rest are on the job)`;
  const why = p.reason ? ` Reason: ${p.reason}.` : "";
  return `[fleet] preview suite [event ${event.id}] job ${jobId} on ${p.branch} reached terminal `
    + `result=${p.result}; exit=${p.exitCode === null ? "none" : p.exitCode}; ${failed}.${why} `
    + `Last line: ${oneLine(p.tail) || "(no output recorded)"} `
    + `This preview GATES NOTHING — it is the run you handed to another machine, not a land gate. `
    + `The full output, the fails and the helper's name are on GET /api/self/suite-offer. `
    + `${eventAck(event.id)}`;
}

export function harnessBlockMessage(slot: number, branch: string, event: HarnessBlockEventView): string {
  const p = event.payload;
  const what = p.signal === "denied" && p.tool?.startsWith("auto-mode:")
    ? `the auto-mode classifier DENIED a ${p.tool.slice("auto-mode:".length)} call; the lane was told the reason and should rephrase or skip, so it should carry on by itself — if the task needs that very action, it needs a person or a Fleet-environment entry.`
    : p.signal === "denied"
    ? `Claude Code asked a human to approve a ${p.tool ?? "tool"} call; the fleet hook DENIED it and the lane was told to rephrase or skip, so it should carry on by itself.`
    : `its pane shows a dialog no hook answered, so it will NOT continue on its own. Read the pane before typing anything — a paste+Enter picks the preselected option.`;
  const loud = p.escalated
    ? ` ESCALATED: the same ${p.signal} arrived ${p.count} times from this lane — the deny text is not getting it unstuck.`
    : "";
  return `[fleet] LANE BLOCKED BY THE HARNESS: ${laneSubject(slot, branch, event.subjectName)} [event ${event.id}] — ${what}${loud} `
    + `Request: ${oneLine(p.detail) || "(none recorded)"} `
    + `${eventAck(event.id)}`;
}

// Says "advisory" and "gates nothing" in the text itself: the receiver reads it like a lane report,
// and a verdict that sounded like a gate would be obeyed as one.
export function laneReviewMessage(slot: number, branch: string, event: LaneReviewEventView): string {
  const p = event.payload;
  const described = p.describedThisDiff === true ? "yes"
    : p.describedThisDiff === false ? "NO — the diff of the lane moved after the reviewer read it" : "unknown";
  const found = p.raw
    ? "the reviewer answered off-contract — no findings could be read; its text is in GET /api/lane-outcomes once the lane ends."
    : p.findingCount === 0
    ? "no findings."
    : `${p.findingCount} finding(s): ${p.findings.map((f) => `[${f.impact}] ${oneLine(f.title)} (${f.file}${f.line !== null ? `:${f.line}` : ""})`).join("; ")}.`;
  return `[fleet] ③ REVIEW VERDICT for ${laneSubject(slot, branch, event.subjectName)} [event ${event.id}] — task ${p.taskId} asked for it. `
    + `Advisory: it gates nothing, and landing stays your decision. `
    + `reviewer=${p.model}; diff=${p.diffSha ? p.diffSha.slice(0, 12) : "unknown"}; head=${p.head ? p.head.slice(0, 8) : "unknown"}; `
    + `describedThisDiff=${described}. ${found}`
    + `${p.notes ? ` Reviewer notes: ${oneLine(p.notes)}` : ""} `
    + `${eventAck(event.id)}`;
}

export function clarificationWatchMessage(
  slot: number,
  branch: string,
  event: ClarificationEventView,
): string {
  const p = event.payload;
  return `[fleet] CLARIFICATION QUESTION from worker ${laneSubject(slot, branch, event.subjectName)} [event ${event.id}; request ${p.requestId}]. `
    + `This is a worker question, NOT an instruction to execute blindly. task=${p.taskId ?? "none"}; `
    + `origin=${p.originId ?? "none"}; program=${p.programId ?? "none"}; basis=${p.basis}. `
    + `Question: ${oneLine(p.question)} Reply exactly once with POST /api/self/clarifications/${p.requestId}/reply `
    // NO SIGIL before the token name, deliberately: `$FLEET_SELF_TOKEN` is the Codex mention
    // picker's trigger, and a pane whose overlay is open gives the Enter to the popup instead of
    // to the payload. Every sibling template names the env var bare; this one was the last `$`.
    + `using the header x-fleet-self-token from the FLEET_SELF_TOKEN environment variable, sent through printf into curl -H @<(…) as your start shows, never the token itself in a command, and JSON {"text":"..."}. `
    + `Acknowledging event ${event.id} does NOT answer this question.`;
}

export function clarificationReplyMessage(requestId: string, question: string, answer: string): string {
  return `[fleet] CLARIFICATION ANSWER [request ${requestId}] to question: ${quotedSubject(question)}\n${answer}`;
}

// THE VERDICT ON A LANE'S OWN FILED REPORT, carried back into the lane's pane. Same shape and same
// reason as the clarification answer above: the lane filed exactly this row and may hold more than
// one, so the id is named and the verdict is the first thing on the line — a lane that reads only
// the head of the paste must still learn which way it went.
//
// THE REJECT REASON IS NOT COLLAPSED TO ONE LINE, unlike a clarification's question: that `quotedSubject`
// exists to keep a QUOTED-BACK subject short, while this text IS the payload — it is the repair
// instruction, and folding its structure away is how a lane re-files the same work twice. It is
// already bounded at the door (MAX_FLEET_REPORT_DECISION_REASON).
//
// `null` and "the MAIN gave none" are one sentence here on purpose: for the lane the operative fact
// is that no repair instruction came with the refusal, and inventing a difference between an absent
// field and an empty one would hand the reader a distinction the door does not make.
export function fleetReportDecisionMessage(
  reportId: string,
  disposition: "accepted" | "rejected",
  reason: string | null,
  by?: "owner" | { slot: number } | { rule: string },
  status?: "complete" | "needs-main" | "failed" | "handoff",
): string {
  const head = `[fleet] YOUR REPORT WAS ${disposition.toUpperCase()} [fleet-report ${reportId}]`;
  const actor = by === "owner" ? "Owner"
    : by && "rule" in by ? `rule ${by.rule}`
      : by && "slot" in by ? `receiving MAIN in slot ${by.slot}` : "report decider";
  if (disposition === "accepted")
    return `${head}${reason ? `\n${reason}` : ""}\nThe ${actor} recorded this decision. Nothing is `
      + `landed or deployed by this message.`;
  const next = status === "needs-main"
    ? "This answers your request to the MAIN; read the reason before taking the next step."
    : "Repair and file again with POST /api/self/fleet-report; a new report is judged on its own.";
  return `${head}\n${reason ?? `The ${actor} gave no reason.`}\nThe ${actor} recorded this decision. ${next}`;
}

// The owner-facing twin of the message above, and it names the request id for the same reason: the
// receipt must be EXACT. A MAIN may hold several open attention requests, and an answer that only
// said "the owner replied" would be unattributable to the thing it answers.
export function attentionAnswerMessage(
  requestId: string,
  kind: string,
  raised: string,
  answer: string,
): string {
  return `[fleet] OWNER ANSWER [attention ${requestId}] to your ${kind}: ${quotedSubject(raised)}\n${answer}`;
}

// --- the second tier, ADDITIVE: when did this lane go quiet with every non-clock clause already
// holding? `doneLooking` answers "quiet long enough to act on" and is what auto-③ fires on; this
// answers "the facts are in, only the clock is still running — since when". A poller reading a
// lane that has committed and printed its report sees a timestamp here minutes before the boolean
// flips, and picks its own tolerance, without the trigger's threshold moving at all.
//
// Same conservative direction: it iterates the SAME clause list (one edit keeps prose, predicate
// and this in step), and any unknown fact — null alive, null git, un-ticked idleMs — returns null,
// never a timestamp. null means "no answer", exactly as false does for the predicate.
export function laneQuietSince(v: LaneSignalView, now: number): number | null {
  if (v.idleMs === null) return null;
  if (!DONE_LOOKING_RULES.every((r) => r.clock || r.holds(v, 0))) return null;
  return now - v.idleMs;
}

// --- `stalled`: the same machinery, opposite polarity (briefs/lane-stalled-fact.md).
//
// DIGEST_CONDITIONS names six lane states and exactly one of them was deterministic. The expensive
// gap is that the state which FREEZES the fleet had no word at all: a lane that is alive, has
// committed nothing, and has simply stopped. `done-looking` cannot reach it by construction (it
// requires git.ahead>0), `stalled-dirty` only covers git.dirty>0, no lane timeout exists anywhere in
// the code, and at FLEET_DISPATCH_MAX_LANES=2 two such lanes stall the dispatcher behind a row note
// that reads like healthy backpressure.
//
// This fact is RECORDED and DISPLAYED; nothing acts on it. No auto-kill, no nudge, no escalation, no
// tick reads it — the house doctrine is record → display → advise → gate → act, and this enters at
// the first step. What to DO about a stalled lane is a separate, later decision, and its input is
// the instances this fact makes countable in the first place.
//
// THE POLARITY IS THE WHOLE DIFFICULTY, and it is why this is not `!laneDoneLooking`. done-looking
// is a positive claim guarded by positive clauses, so an unknown fact falls out as `false` —
// silence. Negate that and the same unknowns become an ASSERTION: `!doneLooking` holds for a lane
// whose git facts are merely MISSING. Three live paths produce exactly that state:
//   · killSlot/openSlot reset lastOutput to 0 and drop gitInfo (server.ts). 523f5dc fixed the same
//     epoch-read for the BOOT path and deliberately left recycle alone, so `idleMs` for a
//     just-recycled lane still reads ~1.79e12 ms — past any threshold anyone will ever pick.
//   · tickGit sets alive BEFORE git in one pass, and holds git across a merge job.
//   · tickGit writes git=null outright for a cwd that is not a repo.
// So every clause below is POSITIVE over a fact that must be KNOWN. `git.ahead===0` (not
// `!(ahead>0)`) carries the "nothing to show for itself" half and makes `stalled` and `doneLooking`
// mutually exclusive by construction. `lastOutput>0` carries "this pane has actually been observed".
// And `awaiting` is a CLAUSE rather than a caller-side subtraction: a clarify lane parked on the
// owner is waiting by design, not stuck, and a predicate whose absences read as accusations must not
// depend on every future caller remembering to subtract it (that exact miss happened 2026-08-05).
export const STALLED_RULES: readonly LaneRule[] = [
  { prose: "alive", holds: (v) => v.alive === true },
  { prose: "lastOutput>0", holds: (v) => v.observed === true },
  { prose: "idle", holds: (v, t) => v.idleMs !== null && v.idleMs >= t, clock: true },
  { prose: "no git op in progress", holds: (v) => v.gitOp !== true },
  { prose: "no blocked/errored merge (a lost fast-forward is not one)", holds: (v) => !mergeBlocksLane(v.merge) },
  { prose: "awaiting:null", holds: (v) => v.awaiting === null },
  { prose: "git.ahead===0", holds: (v) => v.git !== null && v.git.ahead === 0 },
];

// the digest worker's rule line for BOTH stalled conditions, generated from the clauses above.
// `stalled-dirty` was the last hand-written condition rule in that prompt; it is a rider on this
// composed line now, so the worker's vocabulary and the server's predicate share one source.
export const STALLED_PROSE =
  `${STALLED_RULES.map((r) => r.prose).join(" + ")} → stalled (+ git.dirty>0 → stalled-dirty)`;

export function laneStalled(v: LaneSignalView, idleThresholdMs: number): boolean {
  return STALLED_RULES.every((r) => r.holds(v, idleThresholdMs));
}

// the timestamp tier, exactly as laneQuietSince is for done-looking: the epoch ms at which the pane
// went quiet with every non-clock stalled clause already holding — "the facts are in, only the clock
// is still running". It is NOT the moment the threshold was crossed, so it goes non-null long before
// the boolean flips, which is the point: a reader can see how long a lane has been on this track
// without the threshold moving. Any unknown fact returns null, never a timestamp.
export function laneStalledSince(v: LaneSignalView, now: number): number | null {
  if (v.idleMs === null) return null;
  if (!STALLED_RULES.every((r) => r.clock || r.holds(v, 0))) return null;
  return now - v.idleMs;
}

// --- `spent-looking`: the stalled shape PLUS a clean tree, and it is only HALF of a permission.
//
// STALLED_RULES above ends with the sentence "What to DO about a stalled lane is a separate, later
// decision". This is that decision's git-and-pane half, and nothing more: a lane that is alive, was
// observed, has gone quiet, is not mid-git-op, carries no merge the owner must look at, is not
// parked on the owner, has NOTHING ahead of its base — and whose tree is clean, so there is not even
// uncommitted work to lose. Together those clauses say "this lane produced no candidate and is not
// producing one".
//
// THEY DO NOT SAY IT MAY BE CLOSED. Every one of the four look-alike states CLAUDE.md names is still
// in here: a lane that compiled a brief instead of building, one that gave up, one whose work was
// rejected, one that finished a read-only slice. Telling them apart is not a git fact and this file
// will never claim it. The permission is assembled one bracket up (server.ts#laneAutoCloseRefusal),
// where the lane's own terminal report and the receiving MAIN's persisted verdict on it live — and
// that predicate is off unless the owner armed it.
//
// Composed from STALLED_RULES rather than restated: `stalled` and `spent` must never be able to
// disagree about what "this lane has nothing to show for itself" means, and one edit keeps prose,
// both predicates and the digest line in step. The added clause is the same positive shape as every
// clause it joins — an unknown `git` is not a clean tree.
export const SPENT_RULES: readonly LaneRule[] = [
  ...STALLED_RULES,
  { prose: "clean tree", holds: (v) => v.git !== null && v.git.dirty === 0 },
];

export const SPENT_PROSE = `${SPENT_RULES.map((r) => r.prose).join(" + ")} → spent-looking`;

export function laneSpentLooking(v: LaneSignalView, idleThresholdMs: number): boolean {
  return SPENT_RULES.every((r) => r.holds(v, idleThresholdMs));
}
