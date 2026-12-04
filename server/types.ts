// server/types.ts — the persisted DOMAIN MODEL of the fleet and the parsers that lift a raw
// fleet.json value into it (`*From`/`load*`). Types and pure validators only: no holder, no
// tick, no route, no tmux. server.ts is the entry and owns the state; this module owns the shape
// of that state. Cut out of server.ts as P4 Slice 1 of the Generalsanierung
// (docs/sanierung-2026-09/plan-2026-08-31.md §P4 Punkt 1) — a MOVE, every declaration byte-identical
// to the server.ts line it came from.
import type { ServerWebSocket } from "bun";
import type { BlockerHistory, BlockerTotals } from "../waits";
import type { LaneWatchEventKind, LaneWatchEventPayload, MergeWatchEventPayload, AuditWatchEventPayload,
  DeployWatchEventPayload, CommandJobArtifactPayload, CommandJobWatchEventPayload, ClarificationEventPayload,
  ClarificationBasis } from "../lane-signals";
import { LANE_SUITE_EVENT_FAILS_MAX, LANE_SUITE_EVENT_FAIL_NAME_MAX, LANE_SUITE_EVENT_TAIL_MAX,
  type LaneSuiteWatchEventPayload, HARNESS_BLOCK_DETAIL_MAX, HARNESS_BLOCK_TOOL_MAX,
  type HarnessBlockEventPayload, LANE_REVIEW_FINDINGS_MAX, LANE_REVIEW_TITLE_MAX, LANE_REVIEW_FILE_MAX,
  LANE_REVIEW_NOTES_MAX, type LaneReviewEventPayload } from "../lane-signals";
import type { TitleCarry } from "../titlebytes";
import type { SlotSpawn } from "./session-start";
import type { SeatKnowledge } from "./sitz-wissen";
import { FLEET_REPORT_STATUSES, INSTANCE_NAME_RE, HELPER_ARTIFACT_PATH_MAX, helperArtifactPathOk, type FleetReportEventPayload,
  type FleetReportStatus, type LaneAnchor } from "../src/protocol";
import type { TaskCluster, TaskFilesOrigin, TaskSurface } from "../task-metadata";
import type { TaskCardBody } from "../card-extract";
import type { ProgramContextPack } from "../context-plan";
import type { ContextPackMcpServer } from "../context-packs";
import type { CodexFirstTurn } from "./conversation-read";
import { openerGeladen, type Opener } from "./opener";
import { HELPER_REPOS_MAX, HELPER_REPO_REMOTES_MAX, HELPER_REPO_REFS_MAX, HELPER_REPO_COMMITS_MAX, HELPER_REPOS_BYTES_MAX,
  HELPER_REPO_NAME_RE, helperGitLabel, type HelperReposReading, type HelperRepoReason } from "../src/protocol";
import { POSTFACH_GATES, POSTFACH_REASON_MAX, POSTFACH_TORE,
  type PostfachGate, type PostfachHindernis, type PostfachTor } from "./postfach-befund";

export function helperReposFrom(raw: unknown): HelperReposReading | null {
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const exact = (v: Record<string, unknown>, keys: string): boolean => Object.keys(v).sort().join(",") === keys;
  const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
  const sha = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{40}$/.test(v);
  const count = (v: unknown): boolean => v === null || typeof v === "number" && Number.isSafeInteger(v)
    && v >= 0 && v <= HELPER_REPO_COMMITS_MAX;
  const reason = (v: unknown): v is HelperRepoReason | null => v === null || typeof v === "string"
    && ["unreadable", "not-repo-root", "budget", "unsafe-label", "ref-cap", "remote-cap", "commit-cap", "no-merge-base", "invalid-report"].includes(v);
  if (!object(raw) || Buffer.byteLength(JSON.stringify(raw)) > HELPER_REPOS_BYTES_MAX
    || !exact(raw, "at,repos") || !time(raw.at) || !Array.isArray(raw.repos) || raw.repos.length > HELPER_REPOS_MAX) return null;
  const at = raw.at, names = new Set<string>();
  const repos = (raw.repos as unknown[]).map((r): HelperReposReading["repos"][number] => {
    const name = object(r) && typeof r.name === "string" && HELPER_REPO_NAME_RE.test(r.name) && !names.has(r.name) ? r.name : null;
    if (name !== null) names.add(name);
    const invalid = (): HelperReposReading["repos"][number] => ({ name, at: object(r) && time(r.at) ? r.at : at,
      head: null, branch: null, remote: null, remotes: null, refs: [], coverage: "incomplete", reason: "invalid-report" });
    if (!object(r) || !exact(r, "at,branch,coverage,head,name,reason,refs,remote,remotes") || name === null
      || !time(r.at) || !(r.head === null || sha(r.head)) || !(r.branch === null || helperGitLabel(r.branch))
      || ![null, "none", "present"].includes(r.remote as string | null)
      || !(r.remotes === null || Array.isArray(r.remotes) && r.remotes.length <= HELPER_REPO_REMOTES_MAX
        && r.remotes.every((n: unknown) => typeof n === "string" && HELPER_REPO_NAME_RE.test(n))
        && new Set(r.remotes).size === r.remotes.length)
      || !["complete", "incomplete"].includes(r.coverage as string) || !reason(r.reason)
      || !Array.isArray(r.refs) || r.refs.length > HELPER_REPO_REFS_MAX
      || r.remote === "none" && (!Array.isArray(r.remotes) || r.remotes.length !== 0 || r.refs.length !== 0)
      || r.remote === "present" && (!Array.isArray(r.remotes) || r.remotes.length === 0)
      || r.remote === null && r.remotes !== null
      || r.coverage === "complete" && (r.head === null || r.reason !== null || r.remote === null)
      || r.coverage === "incomplete" && r.reason === null
      || r.head === null && (r.branch !== null || r.refs.length !== 0)) return invalid();
    const reading: HelperReposReading["repos"][number] = { name, at: r.at, head: r.head as string | null,
      branch: r.branch as string | null, remote: r.remote as "none" | "present" | null,
      remotes: r.remotes as string[] | null, refs: [], coverage: r.coverage as "complete" | "incomplete", reason: r.reason };
    const refs = new Set<string>();
    for (const f of r.refs as unknown[]) {
      const candidate = object(f) ? f.ref : null;
      const ref = helperGitLabel(candidate) && !refs.has(candidate)
        && reading.remotes?.some((n) => candidate.startsWith(`${n}/`)) ? candidate : null;
      if (ref !== null) refs.add(ref);
      if (!object(f) || !exact(f, "ahead,behind,head,mergeBase,reason,ref,updatedAt")
        || ref === null || !sha(f.head) || !(f.updatedAt === null || time(f.updatedAt))
        || !(f.mergeBase === null || sha(f.mergeBase)) || !count(f.ahead) || !count(f.behind) || !reason(f.reason)
        || typeof f.ahead === "number" && typeof f.behind === "number" && f.ahead + f.behind > HELPER_REPO_COMMITS_MAX
        || (f.reason === null ? f.mergeBase === null || f.ahead === null || f.behind === null
          : f.mergeBase !== null || f.ahead !== null || f.behind !== null)
        || r.coverage === "complete" && f.reason !== null) {
        reading.refs.push({ ref, head: null, updatedAt: null, mergeBase: null, ahead: null, behind: null, reason: "invalid-report" });
        reading.coverage = "incomplete"; reading.reason ??= "invalid-report";
      } else reading.refs.push({ ref, head: f.head, updatedAt: f.updatedAt as number | null,
        mergeBase: f.mergeBase as string | null, ahead: f.ahead as number | null, behind: f.behind as number | null, reason: f.reason });
    }
    return reading;
  });
  return { at, repos };
}


const BAND_SLOTS = 16;
const SEPARATE_LANE_SLOTS = process.env.FLEET_SEPARATE_LANE_SLOTS === "1";
const configuredMaxSessions = Number(process.env.FLEET_MAX_SESSIONS ?? 16);
const FLEET_MAX_SESSIONS = Number.isSafeInteger(configuredMaxSessions) && configuredMaxSessions >= 1
  && configuredMaxSessions <= 100 ? configuredMaxSessions : 16;
const MAX_SLOTS = BAND_SLOTS + (SEPARATE_LANE_SLOTS ? FLEET_MAX_SESSIONS : 0);

// `browser`: the lane needs the Playwright MCP (Slot.browser). Absent = a text lane, which is the
// default; only `true` is ever stored, so every row that predates the field keeps its exact shape.
// `context`: the pane's context budget (Slot.context) — Codex only, validated at set time (server.ts#contextOf).
// Absent on every row that names none, the same byte-identity rule as `browser`.
type SlotContext = { window: number; compactAt: number };
type CodexPermissions = { sandbox: "read-only" | "workspace-write" | "danger-full-access";
  approval: "on-request" | "never" };
type SlotPermissions = CodexPermissions | { state: "invalid" };
// Codex starts in its own workspace-write sandbox (Mein Agent 1.12., on the owner's word of 1.11.: his data never goes to another
// provider's model): it writes only in its working folder. More reach — danger-full-access — only when the opening names it in
// `permissions` (server.ts#permissionsOf); a seat never gets it by default.
const CODEX_PERMISSIONS_DEFAULT: Readonly<CodexPermissions> = { sandbox: "workspace-write", approval: "never" };
function codexPermissionsFrom(value: unknown): CodexPermissions | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes("sandbox") || !keys.includes("approval")) return null;
  const { sandbox, approval } = value as { sandbox: unknown; approval: unknown };
  if (sandbox !== "read-only" && sandbox !== "workspace-write" && sandbox !== "danger-full-access") return null;
  if (approval !== "on-request" && approval !== "never") return null;
  return { sandbox, approval };
}
type DispatchSpawn = { harness: string | null; model: string | null; effort: string | null; browser?: true;
  context?: SlotContext; permissions?: SlotPermissions };

interface SlotStreamOccupant { slot: number; openedAt: number; selfToken: string }

interface BoxPin { container: string | null; containerContext: string | null }

type WSData = {
  slot: number; ready: boolean; cols: number; rows: number; force: boolean;
  // buffered until the seed has been sent (ready). `from` is each chunk's absolute offset in
  // the slot's stream file, carried so afterSeed can tell seed-overlap from new output.
  queue: { from: number; chunk: Uint8Array }[];
  // stream position this socket's capture-pane seed already covers: anything before it must
  // not be sent again (websocket.open sets it; afterSeed consumes it). 0 = nothing to skip.
  seedUntil: number;
  seed?: number; // client's scrollback budget for the connect seed; 0/absent = SEED_LINES
  share?: string; // set on guest connections: the share id this socket belongs to
  ownerInput?: { occupant: SlotStreamOccupant; paneId: string };
  // the client asked on connect to hear when the transcript grew (`push=1`), and the line count it was
  // last told (server/transcript-push.ts)
  push?: boolean;
  pushed?: number;
  // no human act behind this connect: it sets the tmux window only when no other owner socket is attached
  // (server/fenster-groesse.ts)
  passive?: boolean;
};

// a share exposes exactly ONE slot to a guest behind its own password — the owner
// token never leaves this machine. A share is a WINDOW and never a hand: it streams the pane
// out, and nothing a guest sends can reach the pty (dropped in the WS message handler, and
// there is no send route to drop it in). That is not a setting — removing the mode is what
// makes it a property. An interactive share would put a third party's keystrokes into the
// owner's session, i.e. their prompts billed as the owner's Inputs on the owner's account.
interface Share { id: string; slot: number; secret: string; created: number }

// a guest comment on a share — reachable by a guest because it types nothing into the pty.
// Freeform name is display-only, never trusted; keyed by share id so revoking the share
// drops its thread (pruned in saveState).
interface ShareComment { id: string; ts: number; name: string; text: string; from?: "owner" }

// a scheduled prompt: one-shot (everySec null) or recurring with a MANDATORY runs cap.
// Guard rails are the point — see tickAutos() for the idle gate and the claude-alive gate.
interface Auto {
  id: string;
  slot: number;
  text: string;
  everySec: number | null;
  nextAt: number;
  runsLeft: number;
  perpetual?: boolean; // owner-only: a recurring auto that re-arms instead of expiring at the runs cap
  idleSec: number; // only fire when the session produced no output for this long (0 = always)
  slotOpenedAt?: number; // the occupant that minted it: an Auto is delivered to THIS slot+occupant
  // only (server.ts#tickAutos), never re-resolved by role. Absent is an honest legacy row.
  enabled: boolean;
  created: number;
  lastRun: number;
  lastResult: string | null;
}

// --- a WATCH: the event-triggered sibling of an Auto. Same delivery (one prompt typed into one
// pane, through canDeliver), different trigger — a fact about ANOTHER slot instead of a clock.
// Armed on the server and survives a restart, because a watcher the RECEIVER has to re-arm fails
// exactly when the receiver is busy. It delivers TEXT and nothing else — no commit, land, review
// or kill; both predicates remove a WAIT, never a CHECK. The trigger is LEVEL, not edge
// (tickWatches), and firing spends the watch (`armed:false`): an armed-forever watch would be a
// repeating nudge on a cadence nobody chose. Why it exists (measured 2026-08-07):
// server-narrativ-archiv.md#watch
interface WatchBase {
  id: string;
  slot: number;    // who gets typed into. Same meaning `slot` has on an Auto, so the delivery
  // path, the per-slot cap and the teardown rules all read the same field.
  slotOpenedAt?: number; // the receiver occupant at subscribe time. Absent is an honest legacy
  // row: slot ids are recycled, so the current occupant must never be backfilled onto old Watches.
  idleSec: number; // the WATCHER's idle gate, same field and same default as an Auto. Not a
  // limitation but the point: the message should arrive when the receiving session comes to rest,
  // which is the exact moment it would otherwise turn away without knowing.
  armed: boolean;
  created: number;
  firedAt: number | null;
  lastResult: string | null;
  // WHERE THE COMPLETION GOES, decided by the SUBSCRIBER and nobody else. Absent is the legacy pane
  // default and is kept absent on load, byte-for-byte. "inbox" mints the event straight into the
  // owner operations inbox and no transport ever touches it (typing into an owner-attended TUI
  // would land in the owner's composer).
  delivery?: "pane" | "inbox";
}
// --- THE REMOTE COMMAND CONTRACT (Invariant 6) --------------------------------------------------
// A `command` job hands another machine a tree AND a command line, which is the one thing the two
// older job kinds never did: an audit and a lane-suite both run `cfg.suiteCmd`, a string the OWNER
// put in the helper's own config file on the helper's own machine. `command` inverts that — the
// string now comes over the wire from a session in this fleet — so the fleet, not the helper, is
// what has to be unable to say the wrong thing.
//
// TWO RULES, and they are checked in this order because the order is the property:
//   1. THE FORBIDDEN TOKENS ARE REFUSED FIRST AND UNCONDITIONALLY. `claude`, `codex` and `pi` are
//      the agent harnesses; a fleet that can post one of them to a helper has invented remote agent
//      spawn as a side effect of a build runner. Checking it BEFORE the allowlist is what makes the
//      refusal a property of the function rather than a property of today's allowlist contents:
//      widen the list below and the COMMAND STRING is still refused. A token is any `/`-, `\`- or
//      whitespace-separated word, so `./claude`, `/usr/bin/codex` and `bun claude` are the same
//      refusal as the bare name.
//
//      AND HERE IS WHAT THIS RULE DOES NOT SAY, because the earlier wording said it and was too
//      strong: THIS BINDS THE COMMAND STRING, NOT THE PROCESS TREE IT STARTS. Three of the eight
//      allowlist entries (`bun run build`, `bun test`, `bun run verify`) run a `package.json`
//      script OUT OF THE SUBMITTED BUNDLE, and that file's contents are the caller's — e2e's own
//      fixture writes itself a `build` script and runs `bun run build` through it
//      (e2e/helper-daemon.ts, the `cmdjob` lane) — and the four `./e2e-*.sh` entries are wrapper
//      scripts out of that same bundle. So the refusal is a statement about what may be
//      NAMED here, and it is not, and cannot be, a statement about what the named script goes on
//      to execute on the other machine. NO REGRESSION IS IMPLIED: the portal path has always run
//      submitted repo code through `suiteCmd`, and this check does exactly the right thing at its
//      own place. What changed is only the size of the promise written around it.
//      `./e2e-claude-gate.sh` IS THE CASE THAT SENTENCE IS FOR: its phase 1 runs the fleet with
//      FLEET_CMD=claude, and the `claude` it starts is a C stand-in the wrapper compiles into its own
//      scratch dir and puts FIRST on the server's PATH (e2e-claude-gate.sh, `FAKEBIN`; it needs a C
//      compiler on whichever machine runs it). The COMMAND STRING names no harness —
//      `e2e-claude-gate.sh` is one token, not `claude` — so rule 1 passes it by its own definition,
//      unchanged, and still refuses `./claude` beside it.
//   2. THE COMMAND MUST BE AN EXACT ALLOWLIST KEY, and the value is the ARGV it runs as. Argv, not
//      a string: the helper never hands this to `sh -c`, so there is no quoting, no glob, no `&&`
//      and no substitution anywhere on the path — which is also why the allowlist can be an exact
//      match instead of a parser. Adding an entry is a source change under review, by design.
const HELPER_CMD_MAX = 200;
const HELPER_CMD_ALLOW: Readonly<Record<string, readonly string[]>> = {
  "bun run build": ["bun", "run", "build"],
  "bun test": ["bun", "test"],
  "bun run verify": ["bun", "run", "verify"],
  "./e2e-isolated.sh": ["./e2e-isolated.sh"],
  "./e2e-security.sh": ["./e2e-security.sh"],
  "bun e2e/pins.ts": ["bun", "e2e/pins.ts"],
  // the two land-gate suites a lane's gate recommends beside the security one (localProof.steps
  // `claude-gate`, `clean-review`); until 2026-09-28 neither could be handed to a helper at all
  "./e2e-claude-gate.sh": ["./e2e-claude-gate.sh"],
  "./e2e-clean-review.sh": ["./e2e-clean-review.sh"],
};
const HELPER_CMD_FORBIDDEN: readonly string[] = ["claude", "codex", "pi"];
type HelperCmdCheck = { ok: true; cmd: string; argv: string[] } | { ok: false; error: string };
function helperCmdCheck(raw: unknown): HelperCmdCheck {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "cmd must be a non-empty string" };
  const cmd = raw.trim();
  if (cmd.length > HELPER_CMD_MAX) return { ok: false, error: `cmd must be at most ${HELPER_CMD_MAX} chars` };
  const tokens = cmd.toLowerCase().split(/[\s/\\]+/).filter(Boolean);
  const hit = HELPER_CMD_FORBIDDEN.find((f) => tokens.includes(f));
  if (hit) return { ok: false, error: `cmd names the agent harness ${JSON.stringify(hit)} — a remote command job's command line may never name an agent (this binds the command string, not what an allowlisted script goes on to run)` };
  const argv = HELPER_CMD_ALLOW[cmd];
  if (!argv) return { ok: false, error: `cmd is not on the helper allowlist — it is one of [${Object.keys(HELPER_CMD_ALLOW).join(" | ")}]` };
  return { ok: true, cmd, argv: [...argv] };
}
// THE REMOTE CONTROL NAME (Slot.remote): what the owner's Claude app lists this session as. It is
// baked single-quoted into the pane's shell line (server.ts#agentCmd), so the charset is the
// boundary: [A-Za-z0-9 ._-] holds no `'`, no glob and no `$`, and every other run of characters
// becomes one space rather than vanishing — `Übergabe` stays readable as ` bergabe`, not glued to
// its neighbour. The `fleet ` prefix does two jobs: it marks the session as Fleet-owned in a list
// that also carries the owner's hand-started ones, and it keeps the value from ever starting with
// `-`, which claude's optional-argument parser would read as the next flag. Pinned in e2e/pins.ts.
const REMOTE_NAME_MAX = 60;
function remoteControlName(label: string | null, cwd: string | null, slot: number): string {
  const reduce = (v: string | null): string =>
    (v ?? "").replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").trim();
  const base = reduce(label) || reduce(cwd?.split("/").filter(Boolean).pop() ?? null) || `slot ${slot}`;
  return `fleet ${base}`.slice(0, REMOTE_NAME_MAX).trimEnd();
}
// The artefact GLOBS a job asks for, and the artefact ROWS a helper reports back. Both sides live
// here so the request shape and the receipt shape cannot drift apart: the second is what the first
// is allowed to produce. The path rule itself is src/protocol.ts#helperArtifactPathOk, shared with
// the daemon that writes the receipt: a receipt naming a path outside the clone is a receipt about
// a file this rail never handed over.
const HELPER_ARTIFACT_GLOB_MAX = 20;
const HELPER_ARTIFACT_MAX = 50;
function helperArtifactGlobsFrom(raw: unknown): { ok: true; globs: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, globs: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "artifacts must be an array of globs relative to the clone" };
  if (raw.length > HELPER_ARTIFACT_GLOB_MAX)
    return { ok: false, error: `at most ${HELPER_ARTIFACT_GLOB_MAX} artifact globs` };
  const globs: string[] = [];
  for (const g of raw) {
    if (typeof g !== "string" || !helperArtifactPathOk(g.trim()))
      return { ok: false, error: `artifact glob ${JSON.stringify(String(g).slice(0, 60))} must be relative, non-empty and free of ".."` };
    globs.push(g.trim());
  }
  return { ok: true, globs };
}
// null = the field was present and MALFORMED, which is not the same fact as an empty list and must
// never collapse into it: an empty list is "nothing matched", a malformed one is "this helper is
// not speaking the contract" and the caller turns it into a refusal.
function helperArtifactsFrom(raw: unknown): CommandJobArtifactPayload[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > HELPER_ARTIFACT_MAX) return null;
  const out: CommandJobArtifactPayload[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const a = item as Record<string, unknown>;
    if (typeof a.path !== "string" || !helperArtifactPathOk(a.path)) return null;
    if (typeof a.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(a.sha256)) return null;
    if (typeof a.bytes !== "number" || !Number.isInteger(a.bytes) || a.bytes < 0) return null;
    out.push({ path: a.path, sha256: a.sha256, bytes: a.bytes });
  }
  return out;
}

interface LaneWatch extends WatchBase {
  // Absent on legacy persisted rows and kept absent after load; `watchKind` supplies the discriminator.
  kind?: "lane";
  target: number;  // the slot being watched. Never the same as `slot` (a session watching itself
  // learns nothing) and never a slot the predicate cannot classify — see createWatchForSlot.
  // the target's IDENTITY at subscribe time: slot ids are recycled, so an id-only watch would
  // survive its subject and fire about whatever lane moved in next. Second lock after
  // dropWatchesFor; the tick refuses a target whose cwd or branch changed underneath it.
  targetCwd: string;
  targetBranch: string;
}
interface MergeWatch extends WatchBase {
  kind: "merge";
  land?: { repo: string; task?: string; branch?: string };
  target: number;
  targetCwd: string;
  targetBranch: string;
}
interface AuditWatch extends WatchBase {
  kind: "audit";
  repo: string;
  mainAfter: string;
}
interface DeployWatch extends WatchBase {
  kind: "deploy";
  deployId: string;
}
// The remote COMMAND JOB's subscription. `jobId` and not `target`: the request body names the job
// `target` for symmetry with the lane/merge kinds, but those two targets are SLOT NUMBERS and this
// one is a 12-hex job id. Storing it under its own name is what keeps every `"target" in w` narrow
// in this file honest — a second meaning on one field is how a watch fires about the wrong subject.
interface CommandJobWatch extends WatchBase {
  kind: "job";
  jobId: string;
}
type Watch = LaneWatch | MergeWatch | AuditWatch | DeployWatch | CommandJobWatch;
const watchKind = (w: Watch): "lane" | "merge" | "audit" | "deploy" | "job" => w.kind ?? "lane";
function watchFrom(raw: unknown): Watch | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const w = raw as Partial<Watch> & Record<string, unknown>;
  if (typeof w.id !== "string" || typeof w.slot !== "number" || typeof w.idleSec !== "number"
    || typeof w.armed !== "boolean") return null;
  if (w.slotOpenedAt !== undefined && (typeof w.slotOpenedAt !== "number"
    || !Number.isFinite(w.slotOpenedAt) || w.slotOpenedAt <= 0)) return null;
  // absent = legacy pane. A present-but-unknown value is fail-closed, never coerced to a default:
  // guessing here would silently give a subscription a transport its subscriber did not ask for.
  if (w.delivery !== undefined && w.delivery !== "pane" && w.delivery !== "inbox") return null;
  if (w.kind === "audit") {
    return typeof w.repo === "string" && typeof w.mainAfter === "string" ? raw as AuditWatch : null;
  }
  if (w.kind === "deploy") {
    return typeof w.deployId === "string" && /^[0-9a-f]{8}$/.test(w.deployId) ? raw as DeployWatch : null;
  }
  if (w.kind === "job") {
    return typeof w.jobId === "string" && /^[0-9a-f]{12}$/.test(w.jobId) ? raw as CommandJobWatch : null;
  }
  if (w.land !== undefined) {
    if (w.kind !== "merge" || !w.land || typeof w.land !== "object" || Array.isArray(w.land)) return null;
    const land = w.land as Record<string, unknown>;
    if (typeof land.repo !== "string" || !land.repo
      || !((typeof land.task === "string" && !!land.task && land.branch === undefined)
        || (typeof land.branch === "string" && !!land.branch && land.task === undefined))) return null;
  }
  if (w.kind !== undefined && w.kind !== "lane" && w.kind !== "merge") return null;
  return typeof w.target === "number" && typeof w.targetCwd === "string" && typeof w.targetBranch === "string"
    ? raw as LaneWatch | MergeWatch : null;
}

// "inbox" is the ONE word the transport split adds: the event is visible to the owner operations
// inbox and waits for the OWNER's acknowledgement. It is not a transport state — FACT 2 selects
// `pending` alone, so an inbox row can never be sent, and `deliveredAt` therefore stays null on it
// forever. Terminal remains acknowledged|receiver-gone for both delivery modes.
// "subject-gone" is the SUBJECT-side twin of "receiver-gone", and it exists because the two losses
// are not the same loss: the receiver is alive, the lane the row reports on is not. Terminal, never
// delivered, never acknowledgeable, and it spends no delivery budget. The measured incident that
// minted the word (2026-08-30): server-narrativ-archiv.md#fleeteventstatus
type FleetEventStatus = "pending" | "send-uncertain" | "delivered" | "acknowledged" | "receiver-gone"
  | "subject-gone" | "inbox";
// The three words that mean "this row is finished, whatever happened to it" — read by retention,
// by both budget sums, by the boot reconciliation and by every teardown sweep. One list, because a
// word added to the union and forgotten in one of those five places is a silent debt or a silent
// resurrection, not a type error.
const FLEET_EVENT_TERMINAL: readonly string[] = ["acknowledged", "receiver-gone", "subject-gone"];
type FleetEventRecoveryState = "retryable" | "blocked" | "terminal";
interface FleetEventRecovery {
  state: FleetEventRecoveryState;
  reason: string;
  nextAction: string;
  effect: string;
  updatedAt: number;
}
interface FleetEventBase {
  id: string;
  watchId: string | null;
  // NULL IS THE OWNER PRINCIPAL — the whole triple or none of it. Every other row names a
  // SESSION: slot ids are reusable, so the slot number identifies the row and openedAt +
  // sessionId identify the session in it (the same binding MAIN-direct provenance uses). The
  // owner is not a session. There is no pane to type into, no generation to compare, and nothing
  // that can be "replaced" — inventing an occupant for him would make three fields lie, and the
  // first slot teardown that reused that number would turn his row `receiver-gone` while it was
  // still unread. `null` therefore means exactly one transport: delivery "inbox", read and
  // acknowledged by the owner, and structurally unreachable for every slot-keyed filter here.
  receiverSlot: number | null;
  receiverOpenedAt: number | null;
  receiverSessionId: string | null;
  receiverAddress?: { kind: "program"; id: string } | { kind: "orchestrator" } | { kind: "slot"; id: number };
  receiverIdleSec: number;
  createdAt: number;
  status: FleetEventStatus;
  attempts: number;
  deliveredAt: number | null;
  acknowledgedAt: number | null;
  // inherited from the Watch that minted it, absent = legacy pane. It is copied onto the event
  // rather than looked up through `watchId` because the Watch is prunable and the event is not:
  // the row must still say by itself which transport it was minted for.
  delivery?: "pane" | "inbox";
  recovery?: FleetEventRecovery;
}
interface LaneFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectBranch: string;
  kind: LaneWatchEventKind;
  payload: LaneWatchEventPayload;
  // THE SUBJECT LIFECYCLE, not merely its slot number — the same fact the receiver triple carries
  // for the other endpoint. Slot ids are reusable, so only the occupancy timestamp separates "the
  // lane this row reports on" from "whoever holds that number now". Optional: a row minted before
  // this existed hydrates without it and is then judged on slot+branch alone (laneEventSubject).
  subjectOpenedAt?: number;
  // THE SUBJECT'S NAME (S3d) — band + persisted letter, "4A" (server.ts#laneNameOf), stamped at
  // mint on the six lane-subject kinds so the pane text names the lane the way the Leiste does, even
  // after it has landed. Absent on a row minted before the stamp and for a lane without a letter;
  // the text then says "slot N", and no reader derives a name in its place.
  subjectName?: string;
}
interface MergeFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectCwd: string;
  subjectBranch: string;
  kind: "merge-terminal";
  payload: MergeWatchEventPayload;
  subjectName?: string; // S3d, see LaneFleetEvent
}
interface AuditFleetEvent extends FleetEventBase {
  subjectRepo: string;
  subjectMainAfter: string;
  kind: "post-land-audit";
  payload: AuditWatchEventPayload;
}
interface DeployFleetEvent extends FleetEventBase {
  subjectDeployId: string;
  kind: "deploy-terminal";
  payload: DeployWatchEventPayload;
}
interface CommandJobFleetEvent extends FleetEventBase {
  subjectJobId: string;
  kind: "command-job";
  payload: CommandJobWatchEventPayload;
}
// THE ONE ROW IN THIS UNION NOBODY SUBSCRIBED FOR — and the two receivers it can carry.
// A lane may not hold a Watch, so `watchId` is null on both and there is no reservation to spend;
// the mint site (server.ts#mintLaneSuiteEvents) is therefore the only thing bounding them, which is
// why it reads slotDeliveryBudget itself. The receiver split is the whole design:
//   · receiverSlot = the OFFERING lane, delivery "pane" — the terminal verdict of its own preview,
//     green or red. It is minted only while that slot still carries the offer's occupation.
//   · receiverSlot = null (the owner), delivery „[Zitat entfernt]“ — RED ONLY, and it exists because the lane
//     row does not: a lane that dies, or simply never writes the red into its report, used to make
//     a red preview indistinguishable from a green one. This row outlives the lane by construction.
interface LaneSuiteFleetEvent extends FleetEventBase {
  subjectJobId: string;
  kind: "lane-suite";
  payload: LaneSuiteWatchEventPayload;
}
// A lane's Claude Code session hit a dialog only a human can answer (.claude/hooks/lane-permission.ts).
// Watchless like `lane-suite` — a lane may not subscribe, and its receiver never asked — and
// owner-addressable, because a lane with no live Program-MAIN must still reach SOMEONE. The subject
// is the occupation, not just the slot number: the same number next week is a different lane.
interface HarnessBlockFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectBranch: string;
  subjectOpenedAt: number;
  kind: "harness-block";
  payload: HarnessBlockEventPayload;
  subjectName?: string; // S3d, see LaneFleetEvent
}
// The ③ verdict a task row opted into (Task.review). Watchless — the row's author asked, not the
// receiver — and owner-addressable for harness-block's reason: a lane with no live Program-MAIN
// must still reach someone. NOT a lane kind for subject-gone: the verdict describes a diff, and a
// lane that landed or died meanwhile leaves that fact exactly as true as it was.
interface AnsatzReview {
  ansatz: "ok" | "ueberdenken";
  begruendung: string;
  anker: string | null;
}
interface LaneReviewFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectBranch: string;
  subjectOpenedAt: number;
  kind: "lane-review";
  payload: LaneReviewEventPayload & Partial<AnsatzReview> & {
    answer?: { text: string; at: number; slot: number; commentId: string };
    changedAfterReview?: boolean | null;
    followupPatchId?: string | null;
    followupAt?: number;
  };
  subjectName?: string; // S3d, see LaneFleetEvent
}
interface ClarificationFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectBranch: string;
  kind: "clarification-request";
  payload: ClarificationEventPayload;
  subjectName?: string; // S3d, see LaneFleetEvent
}
interface FleetReportFleetEvent extends FleetEventBase {
  subjectSlot: number;
  subjectBranch: string;
  kind: "fleet-report";
  payload: FleetReportEventPayload;
  subjectName?: string; // S3d, see LaneFleetEvent
}
// A SUCCESSION THAT LEFT A DEBT (server.ts#recordSuccessionDebt): the predecessor has ended on its
// slot, and either the successor stands without its founding brief (`respawned: true`) or no
// successor opened at all (`respawned: false`, the slot is empty). The caller's pane is gone by
// then, so the 500 it got reached nobody; this row is the one reader that is still alive.
// Watchless and OWNER-ONLY: the session that should read it is the one that never got its brief.
interface SuccessionDebtEventPayload {
  debtId: string;
  rail: string;
  respawned: boolean;
  reason: string;
}
interface SuccessionDebtFleetEvent extends FleetEventBase {
  subjectSlot: number;
  kind: "succession-debt";
  payload: SuccessionDebtEventPayload;
}
interface MessageFleetEvent extends FleetEventBase {
  subjectSlot: number;
  kind: "message";
  payload: { messageId: string; to: MessageAddress };
}
interface StuckDeliveryFact {
  kind: "delivery-stuck";
  sendId: string;
  path: string;
  slot: number;
  openedAt: number;
  sessionId: string | null;
  observedAt: number;
  composer: { kind: "exact-payload" | "collapsed-paste"; visibleChars: number };
}
interface StuckDeliveryFleetEvent extends FleetEventBase {
  subjectSlot: number;
  kind: "delivery-stuck";
  payload: StuckDeliveryFact;
}
type FleetEvent = LaneFleetEvent | MergeFleetEvent | AuditFleetEvent | DeployFleetEvent
  | CommandJobFleetEvent | LaneSuiteFleetEvent | ClarificationFleetEvent | FleetReportFleetEvent
  | HarnessBlockFleetEvent | LaneReviewFleetEvent | SuccessionDebtFleetEvent
  | MessageFleetEvent | StuckDeliveryFleetEvent;

// `send-uncertain` mirrors the FleetEvent transport state exactly (see FACT 2 in tickWatches): it is
// persisted BEFORE tmux is touched, so a process death anywhere after that point is visible after
// restart instead of leaving a reply that may or may not have reached the worker's pane. It is NOT
// terminal — terminal is answered|refused only — and it is never replayed by any tick: the one
// principal that could have seen the pane must drive the retry, byte-identically.
type ClarificationStatus = "open" | "send-uncertain" | "answered" | "refused";
interface ClarificationRequest {
  id: string;
  askedAt: number;
  question: string;
  worker: { slot: number; openedAt: number; sessionId: string | null; cwd: string; branch: string };
  provenance: { taskId: string | null; originId: string | null; programId: string | null };
  receiver: { slot: number; openedAt: number; sessionId: string | null };
  basis: ClarificationBasis;
  eventId: string;
  status: ClarificationStatus;
  answer: { text: string; at: number;
    by: { slot: number; openedAt: number; sessionId: string | null } } | null;
  refusedReason: string | null;
  closedAt: number | null;
}

// THE JUDGEMENT VOCABULARY, and it is deliberately NOT a transport word. A FleetEvent status says
// whether BYTES reached a pane; these two say whether the receiving MAIN read the work and took it.
// Until this cut the only door a MAIN had was the event ACK, which by contract is a receipt — so a
// successor reconstructing a Program could not tell an accepted report from an unread one.
const FLEET_REPORT_DISPOSITIONS = ["accepted", "rejected"] as const;
type FleetReportDisposition = typeof FLEET_REPORT_DISPOSITIONS[number];
// THE CRITERION VERDICT BESIDE THE DISPOSITION, and the two are deliberately not one word.
// `accepted` says what the judging principal DID with the work; this says whether the row's Done
// was actually met — and they come apart in the case that matters: a slice a MAIN accepts although
// only part of the criterion is met, because the rest belongs to another row. Measured 2026-09-22
// (docs/messungen/2026-09-22-system15-auswertung.md §1 R1): 3 of 258 acceptance reasons already
// carried such a token by hand, in prose, where nothing could count it.
const FLEET_REPORT_FULFILLED = ["ja", "teilweise", "nein"] as const;
type FleetReportFulfilled = typeof FLEET_REPORT_FULFILLED[number];
// ONE object rather than four parallel fields, for the reason ClarificationRequest.answer is one:
// "who decided, when, which way and why" is a single fact, and a row carrying three of the four
// would be a half-decision no reader could adjudicate. `reason` is optional PROSE and stays null
// when the deciding MAIN gave none — an empty string would read as "they wrote nothing", which is
// a different claim from "they were not asked to".
//
// `by` is the OCCUPANT that judged it, or the literal "owner" — the same principal asymmetry
// AttentionRequest.answer.by carries, and for the same reason: the owner is a principal, not a
// slot, so no occupant triple is invented for him. The two are not interchangeable and no reader
// may collapse them: an owner decision was taken from OUTSIDE the program, after the bound MAIN
// could no longer take it, and a row that recorded it as the MAIN's would claim a judgement by a
// session that had already ended.
//
// THE THIRD PRINCIPAL is a RULE:
//   · `accepted-by-land` (owner 2026-09-13, note docs/messungen/2026-09-13-task-aggregation-
//     a-e-fable.md §D). A `complete` report whose lane landed and whose audit on that land is green
//     or unknown is closed by the land itself — the MAIN that landed it already took the work.
//     `mainAfter` is present EXACTLY on this verdict: it is the evidence the rule read, and a rule
//     verdict without its evidence would be a judgement nobody can re-derive.
//   · `landed` closes only a `handoff` whose lane ended after its branch landed. A handoff
//     makes no claim about completed work; `mainAfter` names the land the rule read.
//   · `superseded` (owner 2026-09-22, the 47-inbox measurement). A lane that files a NEW report
//     has spoken again, and its older UNDECIDED owner-inbox rows on the same branch are closed as
//     moot — the newest row is the live one. `supersededBy` is present EXACTLY on this verdict:
//     the id of the report that replaced this one, the same evidence rule.
type FleetReportRuleName = "accepted-by-land" | "landed" | "superseded";
type FleetReportDecider = { slot: number; openedAt: number; sessionId: string | null };
interface FleetReportDecision {
  disposition: FleetReportDisposition;
  at: number;
  by: FleetReportDecider | "owner" | { rule: FleetReportRuleName };
  reason: string | null;
  // THE TYPED READING of a leading `ERFUELLT: ja|teilweise|nein` on `reason`, never a second prose
  // field: the reason stays VERBATIM and this is what the doors read out of it. `null` is the
  // measured "the judging principal wrote no token" — a reason without one is a valid reason and
  // this field is what keeps that legible instead of making the token compulsory. Every verdict
  // written since this field exists carries the key, the two RULE verdicts included: they write
  // null because a rule reads a land and an audit, which say nothing about a criterion. ABSENT is
  // the older fact "this row was stamped before the field existed" and is never repaired into a
  // null, exactly as `decision` itself is never repaired into a judgement nobody gave.
  fulfilled?: FleetReportFulfilled | null;
  mainAfter?: string;
  supersededBy?: string;
}

// THE DELIVERY HALF OF A VERDICT, and it is a separate fact from the verdict itself for the reason
// FleetReportDecision is separate from the FleetEvent: the decision is what the MAIN judged, this is
// what happened when that judgement was carried to the lane that filed the report. Until this cut
// there was no carrier at all — decideFleetReport's own comment said "no text into the worker's
// pane" — so a rejected lane learned its verdict only when a human or the Controller forwarded it,
// and every reject loop needed a third party to close (measured 2026-09-06 on slot 11, reports
// 097cd80b and b8188322).
//
// FOUR STATES, because the three ways this can fail to reach a pane are three different facts and
// none of them may read as the fourth:
//  · "delivered"      — the bytes were pasted into the worker's pane and tmux reported success.
//  · "send-uncertain" — persisted BEFORE tmux was touched and never resolved: the process died
//    mid-send, or the paste threw after tmux may already have taken part of it. NOTHING replays it
//    — the decision door is closed by then (first decision wins), so this row is a record of an
//    unknown, never a debt. Reading it as either delivered or lost would be a claim nobody made.
//  · "worker-gone"    — the occupant that filed the report is no longer the occupant of that slot,
//    or the slot is empty. The OCCUPATION decides (slot AND openedAt), never the slot number alone:
//    a recycled slot holds somebody else's session, and pasting another lane's verdict into it would
//    be worse than silence. `reason` names WHICH of the two did not match. The session id is carried
//    and never gated — clarificationReceiverFor's rule, and the slot-12 measurement behind it: a
//    Codex bind moves that id inside one occupation, and gating it would withhold the verdict from a
//    live lane.
//  · "blocked"        — a live, matching occupant that canDeliver refused (kill-switch, dead pane,
//    blocking screen, quiet hours). `reason` carries the gate, so "we did not try" is legible as
//    itself rather than as "the lane was gone".
//  · "pending"        — the ONE open state: a live, matching occupant whose pane was busy when the
//    verdict was recorded. Nothing was typed; the watch tick carries it at that SAME occupation's
//    next idle and moves it to one of the four above (server.ts#tickWatches). A recycled or emptied
//    slot turns it into "worker-gone" there, never into a paste. `reason` says what it waits for.
// `reason` is null exactly on "delivered": there is nothing to explain about an act that worked.
const FLEET_REPORT_DELIVERY_STATES = ["delivered", "send-uncertain", "worker-gone", "blocked", "pending"] as const;
type FleetReportDeliveryState = typeof FLEET_REPORT_DELIVERY_STATES[number];
interface FleetReportDecisionDelivery {
  state: FleetReportDeliveryState;
  at: number;
  reason: string | null;
}

// A report is the immutable result sibling of a ClarificationRequest. Transport state belongs to
// its FleetEvent; this row carries only the lane-stamped report and the exact two endpoint
// occupants. In particular there is no attempt/task lifecycle identity here.
// THE FOURTH BASIS. "program" means the report was filed to the PROGRAM, not to an occupant:
// receiver is null, no FleetEvent was minted (eventId null), and the bound MAIN of
// provenance.programId reads it through the program inbox. The three older values keep their
// exact meaning; "program-main" is no longer minted for reports and stays for persisted rows.
type FleetReportBasis = FleetReportEventPayload["basis"] | "program";
interface FleetReport {
  id: string;
  reportedAt: number;
  status: FleetReportStatus;
  text: string;
  worker: { slot: number; openedAt: number; sessionId: string | null; cwd: string; branch: string };
  // `instance` is WHICH FLEET took this report (src/protocol.ts#InstanceIdentity). Absent means a
  // row persisted before the field existed and stays observably absent — never repaired into a
  // claim, because a row hydrated on instance B would otherwise start saying B about work done on
  // A, which is the one thing this field exists to prevent. New rows always carry the key; `null`
  // is the named fact "this instance has no name", distinct from "we did not know to ask".
  provenance: { taskId: string | null; originId: string | null; programId: string | null;
    instance?: string | null };
  // null exactly when `basis` is "owner-inbox" or "program": neither principal is an occupant.
  // The basis distinguishes which durable authority owns the report.
  receiver: { slot: number; openedAt: number; sessionId: string | null } | null;
  basis: FleetReportBasis;
  // null exactly when basis is "program" — a program-addressed report has no transport event.
  eventId: string | null;
  // THE ACCEPTANCE FACT, and undecided is the ABSENCE of the key or an explicit null: a row
  // persisted before this door existed carries neither and stays observably undecided rather than
  // being repaired into a judgement nobody made. It is bound to the RECEIVER half above and
  // fleetReportFrom checks the two together — an owner-inbox row (receiver null) can structurally
  // never carry one, because the owner is a principal with no occupant to be the decider.
  decision?: FleetReportDecision | null;
  // THE CARRY OF THAT DECISION to the lane that filed the report, minted by the one deliverer both
  // doors call and never by anything else. Absent means "no decision has been carried yet", which
  // is the only honest reading for a row persisted before this field existed AND for an undecided
  // row: the two are told apart by `decision`, not by this. Its presence is also the idempotence
  // fact — a decision is carried EXACTLY once, and the deliverer refuses a second attempt on the
  // strength of this key rather than on the door's refusal, so the pair cannot drift apart.
  decisionDelivery?: FleetReportDecisionDelivery | null;
  // THE LANE'S COMMITTED PATHS OUTSIDE ITS CARD'S WRITE SURFACE, measured at filing
  // (server.ts#laneOutsideSurface): `git diff --name-only <base>...HEAD` minus
  // `card.surface.files ∪ card.surface.creates`, sorted. A FACT for the reader, never a gate — the
  // report is filed either way. `null` is "not measured" (no task row, no surface-valid card, no
  // base, git failed) and is never `[]`, which is the measured "nothing outside". Absent is a
  // row persisted before the field existed.
  outsideSurface?: string[] | null;
}

// THE OWNER-FACING TWIN of ClarificationRequest, with the roles flipped: there a worker asks its
// bound Program-MAIN, here the bound Program-MAIN asks the OWNER. The owner is a PRINCIPAL, not a
// slot — Owner-Bearer answers carry `by: „[Zitat entfernt]“` without an invented occupant triple. A scoped
// Orchestratorin answer carries `by: "orchestrator"` and her server-observed slot instead.
// Everything else is deliberately the same shape, including `send-uncertain`: the answer travels
// into the requester's pane over the same transport, so it inherits the same crash boundary.
type AttentionKind = "decision" | "blocked" | "review-ready";
type AttentionStatus = "open" | "send-uncertain" | "answered" | "refused";
// WHO THE QUESTION WAITS ON (Verfassung §5, owner rule 2026-09-25: worker → MAIN → Orchestratorin →
// owner). Chosen once at raise time: the unique live Orchestratorin first, else the owner. Only
// escalate moves it, and only upward. A persisted row without the key loads as "owner".
type AttentionStage = "orchestrator" | "owner";
interface AttentionRequest {
  id: string;
  raisedAt: number;
  kind: AttentionKind;
  text: string;
  requester: { slot: number; openedAt: number; sessionId: string | null };
  programId: string;
  // Absent means a pre-provenance persisted row and stays observably absent. New rows always carry
  // all five keys; null means the caller explicitly had no fact for that key.
  provenance?: { taskId: string | null; originId: string | null; programId: string | null;
    branch: string | null; candidateSha: string | null };
  status: AttentionStatus;
  stage: AttentionStage;
  // present once POST /api/attention/:id/escalate handed the row from the Orchestratorin to the owner
  escalation?: { reason: string; at: number };
  answer: ({ text: string; at: number } & ({ by: "owner" } | { by: "orchestrator"; slot: number })) | null;
  refusedReason: string | null;
  closedAt: number | null;
}
// THE DELIVERY STATE OF AN ANSWERED ATTENTION — a READ-TIME join, never a persisted key, so it
// lives here as the shape of a view and has no parser (68ffbe09, owner decision (C) on attention
// 90a6ae45: answerAttention types nothing into a pane, I4). Exactly two facts feed it: the Program
// inbox pointer whose `ref` is the attention id, with its durable read receipt, and the inbox
// nudge's last attempt on the bound MAIN, which lives in server memory only. `unknown` is the word
// for everything those two cannot prove — never a synonym for delivered.
type AttentionNudgeReading =
  | { outcome: "unknown"; why: string }
  | { outcome: "accepted"; at: number }
  | { outcome: "unobserved"; at: number; acceptance: "unobservable" | "not-applicable" }
  | { outcome: "not-accepted"; at: number; failure: "SendRefused" | "SendNotAccepted" | "send-failed"; reason: string };
type AttentionDelivery =
  | { state: "read"; entryId: string; since: number; readAt: number;
    readBy: { slot: number; openedAt: number; sessionId: string | null } }
  | { state: "unread"; entryId: string; since: number; lastNudge: AttentionNudgeReading }
  | { state: "unknown"; why: string };
const ATTENTION_KINDS: AttentionKind[] = ["decision", "blocked", "review-ready"];

function fleetEventRecoveryFrom(raw: unknown): FleetEventRecovery | undefined | null {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Partial<FleetEventRecovery>;
  if (r.state !== "retryable" && r.state !== "blocked" && r.state !== "terminal") return null;
  if (typeof r.reason !== "string" || !r.reason.trim() || r.reason.length > 300) return null;
  if (typeof r.nextAction !== "string" || !r.nextAction.trim() || r.nextAction.length > 300) return null;
  if (typeof r.effect !== "string" || !r.effect.trim() || r.effect.length > 300) return null;
  if (typeof r.updatedAt !== "number" || !Number.isFinite(r.updatedAt) || r.updatedAt <= 0) return null;
  return {
    state: r.state,
    reason: r.reason,
    nextAction: r.nextAction,
    effect: r.effect,
    updatedAt: r.updatedAt,
  };
}

// S3d: the stamped lane name rides last and only when present, so a row minted before it serializes
// byte-identically; anything but the S3c name shape is dropped (the text falls back to "slot N"),
// never repaired into a name and never a reason to lose the row.
const subjectNameFrom = (v: unknown): { subjectName: string } | Record<never, never> =>
  typeof v === "string" && /^\d+[A-Z]+$/.test(v) ? { subjectName: v } : {};

function fleetEventFrom(raw: unknown): FleetEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Partial<FleetEvent> & Record<string, unknown>;
  // A row minted BY A WATCH carries its id; these kinds are minted without one. For a
  // clarification and a fleet-report that is because a worker ASKS rather than subscribes. For
  // `lane-suite` the reason is different and stronger: a LANE MAY NOT SUBSCRIBE AT ALL
  // (/api/self/watch answers a lane 409), so the verdict of its own preview has to reach it with
  // no Watch to hang on — the absence is the feature. MEASURED, and it is why this line reads the
  // way it does: with `lane-suite` missing here, `watchless !== (watchId === null)` rejected BOTH
  // preview rows at every boot, silently, and the deploy ritual of this repo is land-then-restart —
  // so every open red would have been erased by the next deploy. e2e/lane-suite.ts (LS.9) is the
  // probe that caught it on the first run that could.
  // Command jobs are mixed: a Watch or the offering lane's automatic verdict rail may mint them.
  const watchless = e.kind === "clarification-request" || e.kind === "fleet-report"
    || e.kind === "lane-suite" || e.kind === "harness-block" || e.kind === "lane-review"
    || e.kind === "succession-debt" || e.kind === "message" || e.kind === "delivery-stuck";
  const watchBindingValid = e.kind === "command-job" || watchless === (e.watchId === null);
  // …and the kinds that may name the OWNER instead of a session. Same list on both sides of the
  // equivalence below, so a kind can never be admitted to one half and not the other.
  const ownerAddressable = e.kind === "fleet-report" || e.kind === "lane-suite" || e.kind === "harness-block"
    || e.kind === "lane-review" || e.kind === "succession-debt" || e.kind === "message";
  // The owner-principal receiver, all three fields or none: a half-null triple is malformed, not a
  // transport choice — exactly as an unknown `delivery` is.
  const ownerReceiver = e.receiverSlot === null && e.receiverOpenedAt === null
    && e.receiverSessionId === null;
  const recovery = fleetEventRecoveryFrom(e.recovery);
  const address = e.receiverAddress;
  const validAddress = address === undefined || (typeof address === "object" && address !== null
    && ((address.kind === "orchestrator")
      || (address.kind === "program" && typeof address.id === "string" && address.id.length > 0)
      || (address.kind === "slot" && Number.isInteger(address.id) && (address.id as number) > 0)));
  if (recovery === null
    || !validAddress
    || typeof e.id !== "string" || !/^[a-z0-9]+$/.test(e.id)
    || !(e.watchId === null || (typeof e.watchId === "string" && /^[a-z0-9]+$/.test(e.watchId)))
    || !watchBindingValid
    || !(ownerReceiver || (Number.isInteger(e.receiverSlot) && (e.receiverSlot ?? 0) > 0
      && typeof e.receiverOpenedAt === "number" && Number.isFinite(e.receiverOpenedAt)
      && e.receiverOpenedAt > 0
      && (typeof e.receiverSessionId === "string" || e.receiverSessionId === null)))
    || !Number.isInteger(e.receiverIdleSec) || (e.receiverIdleSec ?? -1) < 0
    || !["pending", "send-uncertain", "delivered", "acknowledged", "receiver-gone", "subject-gone",
      "inbox"].includes(String(e.status))
    // absent = legacy pane; an unknown value is fail-closed exactly as it is on the Watch.
    || (e.delivery !== undefined && e.delivery !== "pane" && e.delivery !== "inbox")
    // A clarification is NEVER an inbox row — an inbox cannot answer, so such a row would be a
    // question nobody could close. A fleet-report is an inbox row EXACTLY when its receiver is the
    // owner principal: the two facts are one fact, checked as an equivalence so neither half can
    // be persisted without the other (a slot-bound inbox report would be typed at nobody; an
    // owner-receiver pane report would be typed at a pane that does not exist).
    || (e.kind === "clarification-request" && e.delivery === "inbox")
    // THE OWNER PRINCIPAL EXISTS FOR EXACTLY FIVE KINDS (`succession-debt` joined 2026-09-22: its
    // subject is the session that could not be told, so the owner is its only reader) (it was one until the preview rail: a red
    // `lane-suite` files an owner row precisely so the process does not depend on the lane being
    // alive or well-behaved; `harness-block` joined for a lane with no live Program-MAIN, `lane-review` for the same reason). Every OTHER event is a Watch completion addressed to the session
    // that subscribed, and a null triple there names nobody at all: it could never be delivered,
    // never go receiver-gone, and never be acked by the session it was minted for — but it WOULD
    // count as an owner debt and squat a place at the inbox ceiling until someone acked a row they
    // never asked for. Fail-closed, at the base, before any per-kind branch can be reasoned about
    // separately.
    || (ownerReceiver && !ownerAddressable)
    // …and for both of them the transport and the receiver are ONE fact, checked as an equivalence
    // so neither half can be persisted without the other: a slot-bound inbox row would be typed at
    // nobody, an owner-receiver pane row at a pane that does not exist.
    || (ownerAddressable && (e.delivery === "inbox") !== ownerReceiver)
    // FACT 2 selects `pending` alone, so an owner row can never be sent and can never go
    // receiver-gone: `inbox` until the owner acks it, `acknowledged` after — or `subject-gone`
    // when the lane it reports on ended first (minted closed by server.ts#mintLaneSuiteEvents,
    // or swept by server.ts#markFleetEventsSubjectGone; never delivered, never acknowledgeable,
    // spending no budget). Anything else on such a row is a state no code path can produce and
    // is refused rather than repaired.
    || (ownerReceiver && e.status !== "inbox" && e.status !== "acknowledged"
      && e.status !== "subject-gone")
    || typeof e.createdAt !== "number" || !Number.isFinite(e.createdAt) || e.createdAt <= 0
    || !Number.isInteger(e.attempts) || (e.attempts ?? -1) < 0
    || !(typeof e.deliveredAt === "number" || e.deliveredAt === null)
    || !(typeof e.acknowledgedAt === "number" || e.acknowledgedAt === null)) return null;
  const base: FleetEventBase = {
    id: e.id, watchId: e.watchId, receiverSlot: e.receiverSlot ?? null,
    receiverOpenedAt: e.receiverOpenedAt ?? null,
    receiverSessionId: e.receiverSessionId ?? null, receiverIdleSec: e.receiverIdleSec!,
    createdAt: e.createdAt, status: e.status as FleetEventStatus, attempts: e.attempts!,
    deliveredAt: e.deliveredAt, acknowledgedAt: e.acknowledgedAt,
    ...(address !== undefined ? { receiverAddress: address as FleetEventBase["receiverAddress"] } : {}),
    ...(e.delivery !== undefined ? { delivery: e.delivery as "pane" | "inbox" } : {}),
    ...(recovery ? { recovery } : {}),
  };
  if (e.kind === "clarification-request") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0 || typeof e.subjectBranch !== "string") return null;
    const p = e.payload as Partial<ClarificationEventPayload> | undefined;
    if (!p || typeof p.requestId !== "string" || !/^[0-9a-f]{24}$/.test(p.requestId)
      || typeof p.question !== "string" || !p.question.trim() || p.question.length > MAX_CLARIFICATION_QUESTION
      || !(p.taskId === null || typeof p.taskId === "string")
      || !(p.originId === null || typeof p.originId === "string")
      || !(p.programId === null || typeof p.programId === "string")
      || !["program-main", "lane-watch", "program-main+lane-watch"].includes(String(p.basis))) return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), subjectBranch: e.subjectBranch,
      kind: e.kind, payload: { requestId: p.requestId, question: p.question,
        taskId: p.taskId, originId: p.originId, programId: p.programId,
        basis: p.basis as ClarificationBasis }, ...subjectNameFrom(e.subjectName) };
  }
  if (e.kind === "fleet-report") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0
      || typeof e.subjectBranch !== "string" || !e.subjectBranch) return null;
    const p = e.payload as Partial<FleetReportEventPayload> | undefined;
    if (!p || typeof p.reportId !== "string" || !/^[0-9a-f]{24}$/.test(p.reportId)
      || !FLEET_REPORT_STATUSES.includes(p.status as FleetReportStatus)
      || typeof p.text !== "string" || !p.text.trim() || p.text.length > MAX_FLEET_REPORT_TEXT
      || !(p.taskId === null || typeof p.taskId === "string")
      || !(p.originId === null || typeof p.originId === "string")
      || !(p.programId === null || typeof p.programId === "string")
      // FOUR values here, three in the clarification branch above, and the difference is the
      // point: only a REPORT can be filed to the owner principal (the silent drop a missing
      // fourth value once caused: server-narrativ-archiv.md#fleeteventfrom).
      || !["program-main", "lane-watch", "program-main+lane-watch", "owner-inbox"]
        .includes(String(p.basis))
      // THE THIRD CARRIER OF THE SAME FACT, tied to the receiver like the other two. `delivery`
      // says how the row travels and the base rule binds it; `FleetReport.basis` says who the
      // ROW was filed to and fleetReportFrom binds it; this one says who the EVENT was filed to,
      // and it is what the board actually read. Unbound, a row
      // could hydrate with a null receiver while its payload claimed "program-main" — the owner
      // would see a report addressed to a MAIN that was never told — or with a session receiver
      // while claiming "owner-inbox". Both are lies about the one thing the row exists to say.
      || ((p.basis === "owner-inbox") !== ownerReceiver)) return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), subjectBranch: e.subjectBranch,
      kind: e.kind, payload: { reportId: p.reportId, status: p.status as FleetReportStatus,
        text: p.text, taskId: p.taskId, originId: p.originId, programId: p.programId,
        // the report payload's own union, NOT ClarificationBasis: the two vocabularies differ by
        // exactly this value, and casting to the narrower one would re-hide the mismatch above.
        basis: p.basis as FleetReportEventPayload["basis"] }, ...subjectNameFrom(e.subjectName) };
  }
  if (e.kind === "lane-ready" || e.kind === "host-commit-ready") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0 || typeof e.subjectBranch !== "string") return null;
    const p = e.payload as Partial<LaneWatchEventPayload> | undefined;
    if (!p || typeof p.ahead !== "number" || !Number.isFinite(p.ahead)
      || typeof p.dirty !== "number" || !Number.isFinite(p.dirty)
      || typeof p.idleMs !== "number" || !Number.isFinite(p.idleMs) || p.idleMs < 0
      || typeof p.observed !== "boolean" || !(typeof p.gitOp === "boolean" || p.gitOp === null)
      || !(p.awaiting === "owner" || p.awaiting === "main" || p.awaiting === null)
      || typeof p.hostCommits !== "boolean") return null;
    // Preserve the legacy row's historical field order as well as its values. State is serialized
    // as JSON, so spreading the new common base here would move created/status ahead of the
    // subject and payload and violate the byte-stable legacy-load contract.
    return {
      id: base.id, watchId: base.watchId,
      receiverSlot: base.receiverSlot, receiverOpenedAt: base.receiverOpenedAt,
      receiverSessionId: base.receiverSessionId, receiverIdleSec: base.receiverIdleSec,
      subjectSlot: Number(e.subjectSlot), subjectBranch: e.subjectBranch,
      kind: e.kind, payload: { ahead: p.ahead, dirty: p.dirty, idleMs: p.idleMs, observed: p.observed,
        gitOp: p.gitOp, awaiting: p.awaiting, hostCommits: p.hostCommits },
      createdAt: base.createdAt, status: base.status, attempts: base.attempts,
      deliveredAt: base.deliveredAt, acknowledgedAt: base.acknowledgedAt,
      // last, and only when present: a legacy row without it must serialize byte-identically.
      ...(base.delivery !== undefined ? { delivery: base.delivery } : {}),
      // …and the subject stamp after it, for the same reason: a row minted before it existed
      // hydrates without the key and stays unstamped rather than acquiring a fabricated identity.
      ...(typeof e.subjectOpenedAt === "number" && Number.isFinite(e.subjectOpenedAt)
        && e.subjectOpenedAt > 0 ? { subjectOpenedAt: e.subjectOpenedAt } : {}),
      ...subjectNameFrom(e.subjectName),
    };
  }
  if (e.kind === "merge-terminal") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0
      || typeof e.subjectCwd !== "string" || typeof e.subjectBranch !== "string") return null;
    const p = e.payload as Partial<MergeWatchEventPayload> | undefined;
    const statuses = ["merged", "blocked", "error", "resolved", "interrupted", "awaiting-author"];
    const v = p?.verify;
    if (!p || !statuses.includes(String(p.status)) || typeof p.landed !== "boolean"
      || typeof p.branch !== "string" || typeof p.at !== "number" || !Number.isFinite(p.at)
      || (v !== undefined && (!v || typeof v !== "object" || Array.isArray(v)
        || !(v.ok === true || v.ok === false || v.ok === null)
        || !(v.timedOut === undefined || v.timedOut === true)
        || !(v.waitedOut === undefined || v.waitedOut === true)
        || !(v.stale === undefined || v.stale === true)))
      || (p.conflicted !== undefined && (!Array.isArray(p.conflicted) || p.conflicted.length > 50
        || p.conflicted.some((x) => typeof x !== "string" || x.length > 200)))
      || !(p.resolvedBy === undefined || p.resolvedBy === "agent" || p.resolvedBy === "author")) return null;
    const payload: MergeWatchEventPayload = { status: p.status!, landed: p.landed, branch: p.branch, at: p.at,
      ...(v ? { verify: { ok: v.ok, ...(v.timedOut ? { timedOut: true as const } : {}),
        ...(v.waitedOut ? { waitedOut: true as const } : {}), ...(v.stale ? { stale: true as const } : {}) } } : {}),
      ...(p.conflicted ? { conflicted: [...p.conflicted] } : {}), ...(p.resolvedBy ? { resolvedBy: p.resolvedBy } : {}) };
    return { ...base, subjectSlot: Number(e.subjectSlot), subjectCwd: e.subjectCwd,
      subjectBranch: e.subjectBranch, kind: e.kind, payload, ...subjectNameFrom(e.subjectName) };
  }
  if (e.kind === "post-land-audit") {
    if (typeof e.subjectRepo !== "string" || typeof e.subjectMainAfter !== "string") return null;
    const p = e.payload as Partial<AuditWatchEventPayload> | undefined;
    if (!p || !["green", "red", "unknown"].includes(String(p.result)) || typeof p.mainSha !== "string"
      || !Array.isArray(p.covers) || p.covers.length > 50
      || p.covers.some((c) => !c || typeof c.branch !== "string" || typeof c.mainAfter !== "string")
      || !(p.checks === null || (typeof p.checks === "object" && p.checks !== null
        && Number.isInteger(p.checks.ran) && p.checks.ran >= 0
        && Number.isInteger(p.checks.failed) && p.checks.failed >= 0
        && (p.checks.ranIsLowerBound === undefined || p.checks.ranIsLowerBound === true)))
      || !(p.reason === undefined || (typeof p.reason === "string" && p.reason.length <= 200))
      || !(p.proportional === undefined || p.proportional === true)) return null;
    return { ...base, subjectRepo: e.subjectRepo, subjectMainAfter: e.subjectMainAfter,
      kind: e.kind, payload: { result: p.result as AuditWatchEventPayload["result"], mainSha: p.mainSha,
        covers: p.covers.map((c) => ({ branch: c.branch, mainAfter: c.mainAfter })), checks: p.checks,
      ...(p.reason !== undefined ? { reason: p.reason } : {}),
      // `true` or absent, never `false`: one spelling for "the full suite ran", the same way the
      // ledger row and the queue cover spell it.
      ...(p.proportional === true ? { proportional: true as const } : {}) } };
  }
  if (e.kind === "deploy-terminal") {
    if (typeof e.subjectDeployId !== "string" || !/^[0-9a-f]{8}$/.test(e.subjectDeployId)) return null;
    const p = e.payload as Partial<DeployWatchEventPayload> | undefined;
    if (!p || !(p.ok === true || p.ok === false || p.ok === null)
      || !["build", "restart", "boot"].includes(String(p.stage))
      || !(typeof p.target === "string" || p.target === null)
      || !(typeof p.bootHead === "string" || p.bootHead === null)
      || !(p.hitTarget === true || p.hitTarget === false || p.hitTarget === null)
      || !(p.bundleStale === true || p.bundleStale === false || p.bundleStale === null)
      || typeof p.at !== "number" || !Number.isFinite(p.at) || p.at <= 0
      || !(p.reason === undefined || (typeof p.reason === "string" && p.reason.length <= 200))) return null;
    return { ...base, subjectDeployId: e.subjectDeployId, kind: e.kind,
      payload: { ok: p.ok, stage: p.stage as DeployWatchEventPayload["stage"], target: p.target,
        bootHead: p.bootHead, hitTarget: p.hitTarget, bundleStale: p.bundleStale, at: p.at,
        ...(p.reason !== undefined ? { reason: p.reason } : {}) } };
  }
  if (e.kind === "command-job") {
    if (typeof e.subjectJobId !== "string" || !/^[0-9a-f]{12}$/.test(e.subjectJobId)) return null;
    const p = e.payload as Partial<CommandJobWatchEventPayload> | undefined;
    // the artefact list goes through the SAME validator the result route uses — a persisted row and
    // a freshly reported one are the same shape or one of them is lying
    const artifacts = p ? helperArtifactsFrom(p.artifacts) : null;
    if (!p || !["green", "red", "unknown"].includes(String(p.result))
      || helperCmdCheck(p.cmd).ok !== true
      || !(p.exitCode === null || (typeof p.exitCode === "number" && Number.isInteger(p.exitCode)))
      || artifacts === null
      || !(p.reason === undefined || (typeof p.reason === "string" && p.reason.length <= 200))) return null;
    return { ...base, subjectJobId: e.subjectJobId, kind: e.kind,
      payload: { result: p.result as CommandJobWatchEventPayload["result"], cmd: p.cmd as string,
        exitCode: p.exitCode as number | null, artifacts,
        ...(p.reason !== undefined ? { reason: p.reason } : {}) } };
  }
  if (e.kind === "lane-suite") {
    if (typeof e.subjectJobId !== "string" || !/^[0-9a-f]{12}$/.test(e.subjectJobId)) return null;
    const p = e.payload as Partial<LaneSuiteWatchEventPayload> | undefined;
    // `fails` and `tail` are rebuilt through the SAME caps the mint applies (server.ts#laneSuiteEventPayload)
    // rather than trusted at whatever width the file carries: a hand-edited or older fleet.json must
    // not be able to widen a pane hint past the budget the live path is bounded by. An EMPTY fails
    // list and an EMPTY tail are both legitimate and are never read as a missing field — a green run
    // names no failure, and a helper may report no output at all.
    if (!p || !["green", "red", "unknown"].includes(String(p.result))
      || typeof p.branch !== "string" || !p.branch
      || !(p.exitCode === null || (typeof p.exitCode === "number" && Number.isInteger(p.exitCode)))
      || !Array.isArray(p.fails) || p.fails.some((n) => typeof n !== "string")
      || typeof p.failCount !== "number" || !Number.isInteger(p.failCount) || p.failCount < 0
      || typeof p.tail !== "string"
      || !(p.reason === undefined || (typeof p.reason === "string" && p.reason.length <= 200))) return null;
    return { ...base, subjectJobId: e.subjectJobId, kind: e.kind,
      payload: { result: p.result as LaneSuiteWatchEventPayload["result"],
        branch: p.branch.slice(0, 200), exitCode: p.exitCode as number | null,
        fails: p.fails.slice(0, LANE_SUITE_EVENT_FAILS_MAX)
          .map((n) => String(n).slice(0, LANE_SUITE_EVENT_FAIL_NAME_MAX)),
        failCount: p.failCount,
        tail: p.tail.slice(0, LANE_SUITE_EVENT_TAIL_MAX),
        ...(p.reason !== undefined ? { reason: p.reason } : {}) } };
  }
  if (e.kind === "harness-block") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0
      || typeof e.subjectBranch !== "string" || !e.subjectBranch
      || typeof e.subjectOpenedAt !== "number" || !Number.isFinite(e.subjectOpenedAt) || e.subjectOpenedAt <= 0) return null;
    const p = e.payload as Partial<HarnessBlockEventPayload> | undefined;
    if (!p || (p.signal !== "denied" && p.signal !== "waiting")
      || !(p.tool === null || (typeof p.tool === "string" && p.tool.length <= HARNESS_BLOCK_TOOL_MAX))
      || typeof p.detail !== "string" || p.detail.length > HARNESS_BLOCK_DETAIL_MAX
      || typeof p.key !== "string" || !/^[0-9a-f]{16}$/.test(p.key)
      || !Number.isInteger(p.count) || (p.count ?? 0) < 1
      || typeof p.escalated !== "boolean") return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), subjectBranch: e.subjectBranch,
      subjectOpenedAt: e.subjectOpenedAt, kind: e.kind,
      payload: { signal: p.signal, tool: p.tool, detail: p.detail, key: p.key, count: p.count!,
        escalated: p.escalated }, ...subjectNameFrom(e.subjectName) };
  }
  if (e.kind === "succession-debt") {
    // the owner row ONLY: the session this row is about is the one that could not be told
    if (!ownerReceiver || !Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0) return null;
    const p = e.payload as Partial<SuccessionDebtEventPayload> | undefined;
    if (!p || typeof p.debtId !== "string" || !/^[0-9a-f]{24}$/.test(p.debtId)
      || typeof p.rail !== "string" || !p.rail || p.rail.length > 200
      || typeof p.respawned !== "boolean"
      || typeof p.reason !== "string" || p.reason.length > SUCCESSION_DEBT_REASON_MAX) return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), kind: e.kind,
      payload: { debtId: p.debtId, rail: p.rail, respawned: p.respawned, reason: p.reason } };
  }
  if (e.kind === "message") {
    if (!ownerReceiver || !Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0) return null;
    const p = e.payload as Partial<MessageFleetEvent["payload"]> | undefined;
    const to = loadMessageAddress(p?.to, "message event to");
    if (!p || typeof p.messageId !== "string" || !/^[0-9a-f]{24}$/.test(p.messageId)
      || typeof to === "string") return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), kind: e.kind,
      payload: { messageId: p.messageId, to } };
  }
  if (e.kind === "delivery-stuck") {
    const p = e.payload as Partial<StuckDeliveryFact> | undefined;
    if (ownerReceiver || e.delivery !== "inbox" || !p || p.kind !== "delivery-stuck"
      || !["inbox", "acknowledged", "receiver-gone"].includes(String(e.status))
      || e.attempts !== 0 || e.deliveredAt !== null
      || !Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0 || p.slot !== e.subjectSlot
      || typeof p.slot !== "number"
      || typeof p.sendId !== "string" || !/^[0-9a-f]{24}$/.test(p.sendId)
      || typeof p.path !== "string" || !p.path
      || typeof p.openedAt !== "number" || !Number.isFinite(p.openedAt) || p.openedAt <= 0
      || !(p.sessionId === null || typeof p.sessionId === "string")
      || typeof p.observedAt !== "number" || !Number.isFinite(p.observedAt) || p.observedAt <= 0
      || !p.composer || !["exact-payload", "collapsed-paste"].includes(p.composer.kind)
      || !Number.isInteger(p.composer.visibleChars) || p.composer.visibleChars <= 0) return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), kind: e.kind,
      payload: { kind: p.kind, sendId: p.sendId, path: p.path, slot: p.slot, openedAt: p.openedAt,
        sessionId: p.sessionId, observedAt: p.observedAt,
        composer: { kind: p.composer.kind, visibleChars: p.composer.visibleChars } } };
  }
  if (e.kind === "lane-review") {
    if (!Number.isInteger(e.subjectSlot) || Number(e.subjectSlot) <= 0
      || typeof e.subjectBranch !== "string" || !e.subjectBranch
      || typeof e.subjectOpenedAt !== "number" || !Number.isFinite(e.subjectOpenedAt) || e.subjectOpenedAt <= 0) return null;
    const p = e.payload as Partial<LaneReviewEventPayload> | undefined;
    const sha = (v: unknown): boolean => v === null || (typeof v === "string" && /^[0-9a-f]{40,64}$/.test(v));
    const finding = (f: unknown): boolean => {
      if (!f || typeof f !== "object") return false;
      const x = f as Record<string, unknown>;
      return typeof x.title === "string" && x.title.length <= LANE_REVIEW_TITLE_MAX
        && typeof x.file === "string" && !!x.file && x.file.length <= LANE_REVIEW_FILE_MAX
        && (x.line === null || Number.isInteger(x.line))
        && (x.impact === "high" || x.impact === "medium" || x.impact === "low");
    };
    if (!p || typeof p.taskId !== "string" || !/^[a-z0-9]+$/.test(p.taskId)
      || !(p.programId === null || (typeof p.programId === "string" && !!p.programId))
      || !sha(p.diffSha) || !sha(p.head)
      || typeof p.model !== "string" || !p.model
      || !(p.describedThisDiff === null || typeof p.describedThisDiff === "boolean")
      || typeof p.raw !== "boolean"
      || !Number.isInteger(p.findingCount) || (p.findingCount ?? -1) < 0
      || !Array.isArray(p.findings) || p.findings.length > LANE_REVIEW_FINDINGS_MAX || !p.findings.every(finding)
      || typeof p.notes !== "string" || p.notes.length > LANE_REVIEW_NOTES_MAX) return null;
    const a = e.payload as LaneReviewFleetEvent["payload"];
    if (a.ansatz !== undefined && (a.ansatz !== "ok" && a.ansatz !== "ueberdenken"
      || typeof a.begruendung !== "string" || a.begruendung.length > 1000
      || !(a.anker === null || typeof a.anker === "string" && a.anker.length <= 500))) return null;
    if (a.answer !== undefined && (!a.answer || typeof a.answer.text !== "string" || !a.answer.text
      || a.answer.text.length > 2000 || !Number.isFinite(a.answer.at) || !Number.isInteger(a.answer.slot)
      || a.answer.slot <= 0 || typeof a.answer.commentId !== "string")) return null;
    if (a.changedAfterReview !== undefined && a.changedAfterReview !== null && typeof a.changedAfterReview !== "boolean") return null;
    if (a.followupPatchId !== undefined && !sha(a.followupPatchId)) return null;
    if (a.followupAt !== undefined && !Number.isFinite(a.followupAt)) return null;
    return { ...base, subjectSlot: Number(e.subjectSlot), subjectBranch: e.subjectBranch,
      subjectOpenedAt: e.subjectOpenedAt, kind: e.kind,
      payload: { taskId: p.taskId, programId: p.programId ?? null, diffSha: p.diffSha ?? null, head: p.head ?? null, model: p.model,
        describedThisDiff: p.describedThisDiff, raw: p.raw, findingCount: p.findingCount!,
        findings: p.findings.map((f) => ({ title: f.title, file: f.file, line: f.line, impact: f.impact })),
        notes: p.notes,
        ...(a.ansatz ? { ansatz: a.ansatz, begruendung: a.begruendung, anker: a.anker } : {}),
        ...(a.answer ? { answer: { ...a.answer } } : {}),
        ...(a.changedAfterReview !== undefined ? { changedAfterReview: a.changedAfterReview } : {}),
        ...(a.followupPatchId !== undefined ? { followupPatchId: a.followupPatchId } : {}),
        ...(a.followupAt !== undefined ? { followupAt: a.followupAt } : {}) }, ...subjectNameFrom(e.subjectName) };
  }
  return null;
}

function clarificationFrom(raw: unknown): ClarificationRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw as Partial<ClarificationRequest>;
  const occupant = (v: unknown, withLane: boolean): boolean => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const x = v as Record<string, unknown>;
    return Number.isInteger(x.slot) && Number(x.slot) > 0
      && typeof x.openedAt === "number" && Number.isFinite(x.openedAt) && x.openedAt > 0
      && (x.sessionId === null || typeof x.sessionId === "string")
      && (!withLane || (typeof x.cwd === "string" && x.cwd.length > 0
        && typeof x.branch === "string" && x.branch.length > 0));
  };
  const provenance = c.provenance as Record<string, unknown> | undefined;
  const nullableString = (v: unknown): boolean => v === null || typeof v === "string";
  const answer = c.answer as ClarificationRequest["answer"] | undefined;
  if (typeof c.id !== "string" || !/^[0-9a-f]{24}$/.test(c.id)
    || typeof c.askedAt !== "number" || !Number.isFinite(c.askedAt) || c.askedAt <= 0
    || typeof c.question !== "string" || !c.question.trim() || c.question.length > MAX_CLARIFICATION_QUESTION
    || !occupant(c.worker, true) || !occupant(c.receiver, false)
    || !provenance || !nullableString(provenance.taskId) || !nullableString(provenance.originId)
    || !nullableString(provenance.programId)
    || !["program-main", "lane-watch", "program-main+lane-watch"].includes(String(c.basis))
    || typeof c.eventId !== "string" || !/^[0-9a-f]{24}$/.test(c.eventId)
    || !["open", "send-uncertain", "answered", "refused"].includes(String(c.status))
    || !(c.closedAt === null || (typeof c.closedAt === "number" && Number.isFinite(c.closedAt) && c.closedAt > 0))
    || !(c.refusedReason === null || typeof c.refusedReason === "string")) return null;
  if (c.status === "open" && (answer !== null || c.refusedReason !== null || c.closedAt !== null)) return null;
  const answerShaped = (): boolean => !!answer && typeof answer.text === "string" && !!answer.text.trim()
    && answer.text.length <= MAX_CLARIFICATION_ANSWER && typeof answer.at === "number"
    && Number.isFinite(answer.at) && answer.at > 0 && occupant(answer.by, false);
  if (c.status === "answered") {
    if (!answerShaped() || c.refusedReason !== null || c.closedAt === null) return null;
  } else if (c.status === "send-uncertain") {
    // the PENDING answer rides in the same field: it is what a retry must match byte-identically,
    // and it is the only record that this text may already be sitting in the worker's pane.
    // Not closed and not refused — an unresolved send is still an open debt.
    if (!answerShaped() || c.refusedReason !== null || c.closedAt !== null) return null;
  } else if (answer !== null) return null;
  if (c.status === "refused" && (!(c.refusedReason ?? "").trim() || c.closedAt === null)) return null;
  return raw as ClarificationRequest;
}

function fleetReportFrom(raw: unknown): FleetReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Partial<FleetReport>;
  const occupant = (v: unknown, withLane: boolean): boolean => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return false;
    const x = v as Record<string, unknown>;
    return Number.isInteger(x.slot) && Number(x.slot) > 0
      && typeof x.openedAt === "number" && Number.isFinite(x.openedAt) && x.openedAt > 0
      && (x.sessionId === null || typeof x.sessionId === "string")
      && (!withLane || (typeof x.cwd === "string" && x.cwd.length > 0
        && typeof x.branch === "string" && x.branch.length > 0));
  };
  const provenance = r.provenance as Record<string, unknown> | undefined;
  const nullableString = (v: unknown): boolean => v === null || typeof v === "string";
  if (typeof r.id !== "string" || !/^[0-9a-f]{24}$/.test(r.id)
    || typeof r.reportedAt !== "number" || !Number.isFinite(r.reportedAt) || r.reportedAt <= 0
    || !FLEET_REPORT_STATUSES.includes(r.status as FleetReportStatus)
    || typeof r.text !== "string" || !r.text.trim() || r.text.length > MAX_FLEET_REPORT_TEXT
    || !occupant(r.worker, true)
    // The receiver half and the basis half are checked TOGETHER, so a row can never claim a
    // principal it was not filed to: program and owner-inbox mean no occupant, older bases one.
    || (r.basis === "program" || r.basis === "owner-inbox"
      ? r.receiver !== null : !occupant(r.receiver, false))
    || !provenance || !nullableString(provenance.taskId) || !nullableString(provenance.originId)
    || !nullableString(provenance.programId)
    // additive and default-deny in the same breath: absent passes (pre-field row), null passes
    // (unnamed instance), and a present string must be a WELL-FORMED instance name — a row
    // carrying junk there would travel as provenance and be read as one.
    || !(provenance.instance === undefined || provenance.instance === null
      || (typeof provenance.instance === "string" && INSTANCE_NAME_RE.test(provenance.instance)))
    || !["program-main", "lane-watch", "program-main+lane-watch", "owner-inbox", "program"].includes(String(r.basis))
    || (r.basis === "program"
      ? (r.eventId !== null || typeof provenance.programId !== "string")
      : (typeof r.eventId !== "string" || !/^[0-9a-f]{24}$/.test(r.eventId)))) return null;
  // The decision half, default-deny like every other half of this row. Absent and null are the
  // same undecided fact and both pass; anything present must be COMPLETE and must name a principal
  // that could actually have judged this row. A row that could claim a decider it never had would
  // hydrate quietly and then lie to the successor view that reads it — the same failure the
  // receiver/basis pair above exists to prevent, one field further in.
  //
  // TWO SHAPES, and the union is checked as two, never as one loose object:
  //  · the literal "owner" — valid on ANY row, because the owner door opens exactly where no
  //    session can walk (an owner-inbox row has no receiver at all; a bound row whose occupant
  //    ended has one that no longer exists). There is nothing to compare it against and nothing
  //    is invented to compare.
  //  · an OCCUPANT, which must be the OCCUPATION this row was filed to: slot + openedAt. sessionId
  //    is carried and never compared, exactly as clarificationReceiverFor never gates it — a Codex
  //    bind may change the session id inside one occupation, and a row whose receiver was recorded
  //    with a null session id would otherwise be unjudgeable by the very pane that received it
  //    (measured on slot 12, 2026-09-07). The occupation is the binding; the session id is a fact
  //    about it, and the decision half stores the one that was live when the verdict was taken.
  const decision = r.decision;
  if (decision !== undefined && decision !== null) {
    if (typeof decision !== "object" || Array.isArray(decision)) return null;
    const d = decision as Partial<FleetReportDecision>;
    if (!FLEET_REPORT_DISPOSITIONS.includes(d.disposition as FleetReportDisposition)
      || typeof d.at !== "number" || !Number.isFinite(d.at) || d.at <= 0
      || !(d.reason === null || (typeof d.reason === "string" && !!d.reason.trim()
        && d.reason.length <= MAX_FLEET_REPORT_DECISION_REASON))) return null;
    const rule = typeof d.by === "object" && d.by !== null && "rule" in d.by;
    // a rule verdict is `accepted` and names the ONE piece of evidence it read, and nothing else;
    // any other verdict carries neither field at all, so the shapes can never be mixed on
    // hydration: accepted-by-land names the land it read (mainAfter), superseded names the report
    // that replaced this row (supersededBy).
    if (rule) {
      const by = d.by as { rule?: unknown };
      if (by.rule === "accepted-by-land" || by.rule === "landed") {
        if (Object.keys(by).length !== 1 || d.disposition !== "accepted"
          || typeof d.mainAfter !== "string" || !/^[0-9a-f]{7,64}$/.test(d.mainAfter)
          || d.supersededBy !== undefined) return null;
      } else if (by.rule === "superseded") {
        if (Object.keys(by).length !== 1 || d.disposition !== "accepted"
          || typeof d.supersededBy !== "string" || !/^[0-9a-f]{24}$/.test(d.supersededBy)
          || d.mainAfter !== undefined) return null;
      } else return null;
    } else if (d.mainAfter !== undefined || d.supersededBy !== undefined) return null;
    // …and the criterion token, default-deny like every other half of this row: absent and null are
    // the same "no token was written" fact and both pass, a present value must be one of the three,
    // and a RULE verdict may carry none at all — accepted-by-land reads a land and an audit, and a
    // row claiming a rule had read a criterion would be a judgement the rule never makes.
    if (d.fulfilled !== undefined && d.fulfilled !== null
      && (rule || !FLEET_REPORT_FULFILLED.includes(d.fulfilled as FleetReportFulfilled))) return null;
    if (d.by !== "owner" && !rule) {
      if (!occupant(d.by, false)) return null;
      const by = d.by as { slot: number; openedAt: number; sessionId: string | null };
      if (r.basis !== "program" && (r.receiver === null || r.receiver === undefined
        || by.slot !== r.receiver.slot || by.openedAt !== r.receiver.openedAt)) return null;
    }
  }
  // The delivery half, default-deny and BOUND TO THE DECISION: absent and null are the same
  // not-yet-carried fact and both pass, a present record must be complete and must name one of the
  // four states — and it may not exist on a row that was never judged, because a carry of a verdict
  // nobody gave is not a half-record but a contradiction. `reason` is checked against the state it
  // explains: null exactly on "delivered", a non-empty bounded string on the three that failed, so
  // a hydrated row can never say "it did not arrive" while explaining nothing.
  const delivery = r.decisionDelivery;
  if (delivery !== undefined && delivery !== null) {
    if (typeof delivery !== "object" || Array.isArray(delivery)) return null;
    if (decision === undefined || decision === null) return null;
    const d = delivery as Partial<FleetReportDecisionDelivery>;
    if (!FLEET_REPORT_DELIVERY_STATES.includes(d.state as FleetReportDeliveryState)
      || typeof d.at !== "number" || !Number.isFinite(d.at) || d.at <= 0) return null;
    if (d.state === "delivered" ? d.reason !== null
      : !(typeof d.reason === "string" && !!d.reason.trim()
        && d.reason.length <= MAX_FLEET_REPORT_DELIVERY_REASON)) return null;
  }
  if (!(r.outsideSurface === undefined || r.outsideSurface === null
    || (Array.isArray(r.outsideSurface) && r.outsideSurface.every((p) => typeof p === "string" && p.length > 0))))
    return null;
  return raw as FleetReport;
}

// Same discipline as clarificationFrom, same reason: requester identity and programId are
// server-observed facts, so a row that does not carry them exactly is DISCARDED, never repaired.
// The per-status invariants are the clarification ones with the owner-shaped answer substituted —
// in particular send-uncertain carries the pending answer, is not closed and is not refused.
function attentionFrom(raw: unknown): AttentionRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Partial<AttentionRequest>;
  const r = a.requester as Record<string, unknown> | undefined;
  const provenance = a.provenance as Record<string, unknown> | undefined;
  const answer = a.answer as AttentionRequest["answer"] | undefined;
  const nullableBounded = (v: unknown): boolean => v === null
    || (typeof v === "string" && v.length > 0 && v.length <= MAX_ATTENTION_PROVENANCE_TEXT);
  const provenanceShaped = provenance === undefined || (
    nullableBounded(provenance.taskId) && nullableBounded(provenance.originId)
    && (provenance.programId === null || provenance.programId === a.programId)
    && (provenance.branch === null || (typeof provenance.branch === "string"
      && validAttentionBranch(provenance.branch)))
    && (provenance.candidateSha === null || (typeof provenance.candidateSha === "string"
      && ATTENTION_CANDIDATE_SHA_RE.test(provenance.candidateSha)))
  );
  if (typeof a.id !== "string" || !/^[0-9a-f]{24}$/.test(a.id)
    || typeof a.raisedAt !== "number" || !Number.isFinite(a.raisedAt) || a.raisedAt <= 0
    || !ATTENTION_KINDS.includes(a.kind as AttentionKind)
    || typeof a.text !== "string" || !a.text.trim() || a.text.length > MAX_ATTENTION_TEXT
    || !r || !Number.isInteger(r.slot) || Number(r.slot) <= 0
    || typeof r.openedAt !== "number" || !Number.isFinite(r.openedAt) || Number(r.openedAt) <= 0
    || !(r.sessionId === null || typeof r.sessionId === "string")
    || typeof a.programId !== "string" || !a.programId
    || !provenanceShaped
    || !["open", "send-uncertain", "answered", "refused"].includes(String(a.status))
    || !(a.closedAt === null || (typeof a.closedAt === "number" && Number.isFinite(a.closedAt) && a.closedAt > 0))
    || !(a.refusedReason === null || typeof a.refusedReason === "string")) return null;
  const answerShaped = (): boolean => !!answer && typeof answer.text === "string" && !!answer.text.trim()
    && answer.text.length <= MAX_ATTENTION_ANSWER && typeof answer.at === "number"
    && Number.isFinite(answer.at) && answer.at > 0
    && (answer.by === "owner" || (answer.by === "orchestrator"
      && Number.isInteger(answer.slot) && answer.slot > 0 && a.stage === "orchestrator"));
  if (a.status === "open" && (answer !== null || a.refusedReason !== null || a.closedAt !== null)) return null;
  if (a.status === "answered") {
    if (!answerShaped() || a.refusedReason !== null || a.closedAt === null) return null;
  } else if (a.status === "send-uncertain") {
    if (!answerShaped() || a.refusedReason !== null || a.closedAt !== null) return null;
  } else if (answer !== null) return null;
  if (a.status === "refused" && (!(a.refusedReason ?? "").trim() || a.closedAt === null)) return null;
  if (a.stage !== undefined && a.stage !== "orchestrator" && a.stage !== "owner") return null;
  const escalation = a.escalation as Record<string, unknown> | undefined;
  if (escalation !== undefined && (!escalation || typeof escalation.reason !== "string" || !escalation.reason.trim()
    || escalation.reason.length > MAX_ATTENTION_ANSWER || typeof escalation.at !== "number"
    || !Number.isFinite(escalation.at) || escalation.at <= 0 || a.stage !== "owner")) return null;
  // a row persisted before the Rückfrage-Kette was always the owner's: absent stage loads as „[Zitat entfernt]“
  if (a.stage === undefined) (raw as AttentionRequest).stage = "owner";
  return raw as AttentionRequest;
}

const MAX_CLARIFICATION_QUESTION = 2000;
const MAX_CLARIFICATION_ANSWER = 4000;

const MAX_FLEET_REPORT_TEXT = 4000;
// The decision's optional prose. Far smaller than the report it judges on purpose: the report is
// the work, this is one sentence saying what the MAIN did with it.
const MAX_FLEET_REPORT_DECISION_REASON = 500;
// The cap on the sentence that explains a FAILED carry. Smaller than the decision reason on purpose:
// this is a server-composed diagnosis (a gate name, an occupant mismatch), never prose from a
// principal, and a bound keeps a hydrated row from carrying an unbounded string into every view.
const MAX_FLEET_REPORT_DELIVERY_REASON = 300;

// Its own constants, copied from the clarification values rather than aliased: the two channels
// answer to different principals and one may be retuned without silently retuning the other.
const MAX_ATTENTION_TEXT = 2000;
const MAX_ATTENTION_ANSWER = 4000;

const MAX_ATTENTION_PROVENANCE_TEXT = 200;
const ATTENTION_CANDIDATE_SHA_RE = /^[0-9a-f]{40,64}$/;
const ATTENTION_BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
function validAttentionBranch(branch: string): boolean {
  return branch.length <= MAX_ATTENTION_PROVENANCE_TEXT && ATTENTION_BRANCH_RE.test(branch)
    && !branch.includes("..") && !branch.includes("//") && !branch.includes("@{")
    && !branch.endsWith("/") && !branch.endsWith(".") && !branch.endsWith(".lock");
}

// A mailbox text is one piece: a report or a hand-off a seat has to say whole used to be cut into numbered parts by
// hand at 2000 characters (owner 2026-10-30: the limit no longer fits). What this bound still protects is storage:
// the record is a ring of MESSAGES_MAX rows inside fleet.json, so 200 x 10 000 characters is the 2 MB it may grow by.
// It does not protect the pane: a typed text above server.ts#PASTE_MAX_BYTES is stored whole and the pane gets one
// pointer line, so a long message cannot flood the composer.
const MAX_MESSAGE_TEXT = 10_000;

// a queued feature request. NEVER auto-sent: a task only leaves `pending` when
// the OWNER promotes it to `queued`; the idle dispatcher then assigns queued tasks to
// free lanes. External text is data, never a command until the owner opts it in.
const TASK_KINDS = ["auftrag", "richtung", "notiz", "betrieb"] as const;
// Task.review — the two values a door accepts. `none` is never STORED: it is how a caller clears the
// field, and absence is the stored shape of "no review asked for" (every pre-field row reads so).
const TASK_REVIEW_MODES = ["none", "advisory"] as const;
type TaskReviewMode = Exclude<typeof TASK_REVIEW_MODES[number], "none">;
type TaskKind = typeof TASK_KINDS[number];
const isTaskKind = (value: unknown): value is TaskKind =>
  typeof value === "string" && (TASK_KINDS as readonly string[]).includes(value);
const loadTaskKind = (value: unknown, source: Task["source"]): TaskKind => {
  if (value === "lane") return "auftrag";
  if (value === "note") return "notiz";
  if (isTaskKind(value)) return value;
  // The safe default is the DOOR's default, per producer. A main row reaching this line is already
  // malformed (POST /api/self/tasks always writes a validated kind), and the only question left is
  // which way a malformed row should fall: "auftrag" would promote an advisory filing into the one
  // executable category across a reload, i.e. hand the dispatcher a row nobody ever wrote as work.
  return source === "steward" || source === "main" ? "notiz" : "auftrag";
};

interface Task {
  id: string;
  originId?: string; // stable bracket around tasks minted from one request. Root tasks use their
  // own id; refine children inherit it. Absent is the honest shape for a pre-field row, never an
  // empty bracket and never backfilled while loading old state.
  programId?: string; // owner-attached Program bracket. Absent means this task belongs to no
  // Program (or predates the field); refine children inherit it, but no load-time backfill occurs.
  text: string;
  // ACP-23 added "main": a row a bound Program-MAIN filed through POST /api/self/tasks. It is a
  // PRODUCER name like the other three, not a permission — what a main row may be is bounded at
  // its door (always pending, notiz unless the caller names a kind), and every reader that already
  // asked "is this steward" keeps its answer. The load allowlist in loadState carries the same
  // four values: a source it does not list is dropped on the next boot, silently and greenly.
  // "steward" is history: the steward left Fleet and files nothing, but the rows it filed still load.
  source: "owner" | "intake" | "steward" | "main";
  kind: TaskKind; // auftrag is the one executable category. richtung, notiz and betrieb are
  // advisory categories without their own motor (owner decision 2026-08-10); promoting one is
  // still a valid propose-outcome signal, but every dispatch path skips it and leaves that fact
  // standing on the row.
  // THE KIND AS AN ON-ROW PAIR (System 1.5 R3): the category a row was filed as, and every change
  // since. The audit line `task_kind` stays, but audit.jsonl rotates — measured W5: all 13 kind acts
  // stood in .1/.archive, the current file held 0 — while a row carries its fields into
  // tasks-archive.jsonl whole. `kindAtCreate` is written by the create doors only and never again;
  // ABSENT on every row filed before the field (never backfilled — the kind it was born as is not
  // derivable). `kindChanges` gains one entry per change, in order; absent until the first one.
  kindAtCreate?: TaskKind;
  kindChanges?: TaskKindChange[];
  repo: string | null; // the task's TARGET repo — where its lane spawns. OWNER-only: no
  // producer can choose where external text materializes as a working session. null =
  // the dispatcher default (FLEET_DISPATCH_REPO), which is also every pre-field row's meaning.
  base?: string; // optional per-task integration branch. Absent preserves the repo-wide/default
  // integrationBranch reading; present is validated as an existing local branch at filing and
  // again at dispatch, then copied into LaneRef.base so every land reader follows the same target.
  spawn?: DispatchSpawn; // the row's persisted agent choice — WHICH harness/model/effort its lane
  // runs, in exactly the shape the attended ▸ start button already sends. Validated at SET time
  // (taskSpawnFromBody: the same three adapter validators as the attended route, harness first),
  // written by the owner create route, the Program-MAIN filing door, and — when the row filed
  // with no triple of its own — the role adoption wherever a card is born (server.ts#adoptSpawnFromCard:
  // the card sweep and, for an author card, both create doors). ABSENT is the honest legacy shape
  // and resolves at every consumer through taskSpawnOf: the VALID card's role through the same
  // validators (server.ts#cardRoleSpawn), else DEFAULT_SPAWN — never backfilled, and never stored as
  // an all-null object. The release door and the tick judge THIS field's
  // harness for automatability, so an invalid or non-automatable stored choice is refused loudly
  // instead of silently falling back to the default adapter.
  // THE VARIANT GROUP (E4, docs/messungen/2026-09-14-queue-intelligenz-schichten.md §5): one request,
  // n agents working it at once, exactly one of them landing. Two shapes of row, never both on one:
  //   GROUP   — `variants` holds the n filed agent choices, in filing order. The group row is the
  //             one SOURCE its variants are briefed from (text, brief, card, notes) and is itself
  //             never dispatched: it has no lane, it is in no wave, and it turns `done` when its
  //             winner lands. Written only by the two create doors (owner and Program-MAIN).
  //   VARIANT — `variantOf` names the group row, `variantIndex` its 1-based place in `variants`, and
  //             `spawn` is that variant's choice. An ordinary auftrag row in every other respect, so
  //             the dispatch/outcome/land path keys on it unchanged; it starts only WITH its whole
  //             group (server.ts#startVariantGroup) and lands only as the decided winner.
  // Absent on every row that is neither — the honest shape of every row before the field.
  variants?: DispatchSpawn[];
  variantOf?: string;
  variantIndex?: number;
  variantDecision?: TaskVariantDecision; // GROUP rows only: which variant lands (see the interface)
  variantCompareArmedAt?: number; // GROUP rows only: when the comparator FIRST saw a done-looking
  // variant of this group — the clock FLEET_VARIANT_WAIT_MS (A5, default 2 h) runs against, so a
  // straggler cannot hold the decision hostage forever. Set once, never reset; absent = armed no.
  variantCompare?: { at: number; winner: string; stage: "done" | "gate" | "diff" | "order" }; // GROUP rows only:
  // the comparator wrote its ONE line into variant-compare.jsonl (variant-compare.ts). The marker
  // is the exactly-once fact: without it the 8 s tick would measure and append again on every pass.
  // It records the RECOMMENDATION, not the act — the act is variantDecision above, which the
  // comparator attempts in the same breath and which may legitimately refuse (a winner whose lane
  // is already gone leaves the group undecided for the owner, ledger line standing).
  files?: string[]; // the task's stored file surface, confirmed by the owner or lifted from a card.
  // API views may project tracked paths named in task/brief; that weaker reading never overwrites
  // the confirmed field. Absent means UNKNOWN; the loader and projector both preserve that.
  filesOrigin?: TaskFilesOrigin; // confirmed = owner fact; derived = read-only
  // server projection from exact path tokens; card = the card tick's lift of a surfaceValid card on
  // a program row (server.ts#liftCardSurface), persisted, bundled on range evidence only. A legacy
  // persisted `files` field is confirmed by the old field's contract. The values must never collapse:
  // dispatch/model consumers prefer the confirmed surface, and derived metadata is recomputed from
  // the current tracked tree.
  filesProposal?: TaskFilesProposal; // a PROPOSED surface for this row, parked BESIDE `files` and
  // never merged into it. TWO writers, both self-principals and both DECLARING, never deriving: a
  // lane or another session through POST /api/self/tasks/:id/files-proposal (an EXISTING row), and
  // a bound Program-MAIN through the optional `files` of POST /api/self/tasks (at the MINT of an
  // auftrag row, so a MAIN that already knows the surface need not knock twice). Only the owner's
  // POST /api/tasks/:id/files turns one into the confirmed surface. The same propose/promote boundary as `criterion` and `refine`, and
  // for the same reason: the producer must not confirm the surface its own work is later bundled
  // by. Absent means nobody has proposed one — never an empty proposal.
  cluster?: TaskCluster; // read-only projection from the known file surface. Not persisted: its
  // process map and the repository index can move while the task text remains unchanged.
  surface?: TaskSurface; // the DERIVED surface — files, and the ranges inside them — computed once
  // and stored, unlike `cluster` above. It is a cache and says so: `sha` hashes every input the
  // derivation read (text, brief, confirmed files, the git index stamp, the graph stamp), so a
  // stored surface is reused only while all of them are unchanged and is otherwise recomputed. That
  // is what lets it be persisted without becoming the thing `files`/`filesOrigin` refuse to be — a
  // weaker origin promoted by surviving a reload. `origin` carries the same two values and follows
  // the same rule: a stored `confirmed` surface still comes from `files`, never from prose.
  // `ranges: null` means NO SYMBOL INDEX WAS AVAILABLE (a lane has no graphify-out/), which is not
  // the same fact as an empty list — "not measured" against "measured, nothing to point at".
  card?: TaskCard; // WHAT THIS ROW SAYS ABOUT ITSELF, extracted once from its own text by a small
  // model and then validated deterministically (card-extract.ts). It is a READING, never an
  // authority: its one way into a spawn is a VALID card's `rolle`, through the same validators as a
  // body triple (server.ts#cardRoleSpawn) — adopted into an absent Task.spawn where the card is born
  // (server.ts#adoptSpawnFromCard), and read by taskSpawnOf for a row whose spawn is still absent; a
  // stored spawn always wins over it. Every value inside it
  // survived a check this process could run on its own — a tracked path, a resolvable symbol, a
  // known chain step, a registered harness. What did not survive is in `gaps`, in the extractor's
  // own words, and is never repaired or defaulted. `valid:false` is therefore a stored fact and
  // not a discard: "a reading was attempted and here is what it could not establish" is worth more
  // than an absent field, which reads as "nobody looked".
  status: "pending" | "queued" | "sent" | "done" | "archived";
  disposition?: TaskDisposition; // WHY this row was archived — see TaskDisposition
  blockers?: BlockerHistory;
  blockerZeiten?: BlockerTotals;
  hold?: TaskHold; // a Program-MAIN's STOP on this row (POST /api/self/tasks/:id/hold) — see TaskHold
  releasedBy?: "owner" | "machine"; // WHO handed this draft to the machine — written at the
  // RELEASE (see releaseTask) and by nothing else. NOT a synonym for the outcome row's
  // `confirmedByHuman`, which answers the LAND art ("did the owner press ⏫, or did it auto-land
  // clean+green") — the two populations are not separable from that field (measured on the live
  // trail: server-narrativ-archiv.md#task). Absent means never released, or released before this
  // field existed — never defaulted to "owner", because a guess here is precisely what the field
  // exists to prevent (the same bargain `resolvedBy` documents: it cannot be recovered from rows
  // that never recorded it). It records the LAST release, not the row's current state: an unqueue
  // withdraws the release and leaves the stamp standing until the next one overwrites it, which is
  // sound because the only consumer reads it at the dispatch that a release always precedes.
  created: number;
  slot: number | null; // set once dispatched
  note: string | null;
  criterion?: TaskCriterion; // what "done" means for this task, settled in a clarify lane. The
  // lane PROPOSES it (POST /api/self/criterion, confirmedAt null); only the owner confirms —
  // the same propose/promote boundary that keeps a producer from authoring the anchor it is
  // later judged against (see Slot.mission). Durable on purpose: before this field the settled
  // criterion lived only in pane scrollback and died at /clear, so nothing could later say what
  // the work was measured against.
  refine?: unknown;
  briefReview?: unknown;
  brief?: TaskBrief;       // the compiled work brief — the EXACT bytes a lane will receive.
  // Stored, shown and editable (why it is stored rather than compiled at spawn:
  // server-narrativ-archiv.md#task).
  touched?: TaskTouch[]; // WHICH lands moved a file this row's surface names, newest first, capped
  // at TASK_TOUCHED_MAX. Advisory like `cluster`: it changes no status and gates
  // nothing — it answers "has the ground under this observation moved since it was written". ABSENT
  // means nothing has been recorded, never "no land touched it": the two owner ⏏ paths land work
  // that is already integrated and carry no integration shas at all, so they measure nothing and
  // say so by writing nothing.
  notes?: TaskNotePin[]; // AUFTRAG rows only: the `notiz` rows explicitly pinned to this task, so
  // its lane receives them as SOURCES rather than as a surface coincidence. Absent means nobody
  // pinned one — never an empty pin list, and never backfilled from the file-surface join, because
  // "the join would have found it" and "someone chose it" are the two facts N3 separates.
  verdicts?: TaskNoteVerdict[]; // NOTIZ rows only: the task-scoped reports on THIS note, keyed
  // (taskId, branch) and replaced in place. Absent means none was ever given. The legacy global
  // verdict lives on as a signed TaskComment and is deliberately NOT migrated into this field: it
  // was given under a different scope, and relabelling it would narrow a closure retroactively.
  review?: TaskReviewMode; // "advisory" = auto-③ runs for THIS row's lane once it is done-looking, even
  // with the fleet-wide tick off (FLEET_AUTO_REVIEW_MS=0), and the verdict is filed as a `lane-review`
  // FleetEvent to the live Program-MAIN, else the owner inbox (server.ts#fileLaneReview). It GATES
  // NOTHING: no land, dispatch or report reads it. Absent = no review asked for (never stored "none").
  reviewDefaultOff?: true;
  comments?: TaskComment[]; // the owner's own words ON this row, addressed to whoever picks it up
  // (the gap it closed: server-narrativ-archiv.md#task). Deliberately NOT folded into the brief:
  // the brief is the exact bytes a lane receives and is approved as such, so appending to it behind
  // the owner's back would break the one contract that makes it reviewable. A comment is read, not
  // executed.
}
// A brief is compiled ONCE per draft: a fresh lane's git-fact block is empty by construction, so
// nothing about it improves by recompiling. The row carried a second record beside it until
// 2026-09-10 — `analysis`, the retired queue analyst's verdict, re-run whenever the tree moved
// under the row. Nothing reads or writes it any more, and a persisted one is DROPPED at load
// (server.ts, the task normalizer) rather than carried as a fact nothing refreshes.
// `by` is WHO wrote a pinned brief, and it exists because `edited` never said so. `edited` is the
// PIN — "the sweep never recompiles over this" — and until 2026-09-11 it was also read as the
// authorship: the three render sites turned it into the words "edited by the owner"/"yours", so any
// holder of the owner bearer who was not the owner produced a false statement about a PERSON. That
// is a worse artefact than a `suspect:` marking, because a reader sees no suspicion in it.
//   "owner" — POST /api/tasks/:id/brief, the owner's door at the board
//   "main"  — POST /api/self/tasks/:id/brief, a bound Program-MAIN sharpening a row of its own
//             Program. Never read from a body — provenance a caller dictates is none, the same
//             rule TaskNotePin.by and TaskFilesProposal.by state.
// ABSENT means the brief was written before this field existed — a DATE, never a third author.
// Every render therefore keeps reading absence exactly as it read it before, which is why no
// stored brief changed a byte when the field arrived: the backlog is not made honest by relabelling
// it, and a migration that guessed an author for it would be the same falsehood with a timestamp.
// The stored card: the validated body plus the provenance of the run that produced it. `model` is
// the model that ACTUALLY RAN, read back from the worker observation rather than from the constant
// the call site meant to use — the brief compiler stamped `SUMMARY_MODEL` on every brief regardless
// of the route that answered it, and that is the mistake this field exists not to repeat.
// `tokens` is absent unless the transport reported usage; absence is "not reported", never 0.
interface TaskCard extends TaskCardBody {
  model: string;
  at: number;
  ms: number;
  tokens?: number;
  valid: boolean;
  // no `surface.*` gap: the files may be bundled by even when a role/size/verify field is refused
  // (server.ts#confirmCardsForMain). Derived from `gaps` on load, like `valid`.
  surfaceValid: boolean;
  // CARD_VALIDATOR_VERSION the card was checked with; absent = before it was recorded (server.ts#cardDue)
  validatorVersion?: number;
  gaps: string[];
  // 5a515516 3b · THE BRIEF MOVED AND NO CARD COULD BE READ FROM IT AT THE DOOR (server.ts#rebriefCard):
  // why, and the brief it no longer speaks for. Absent on every card that was read from its brief;
  // a new reading replaces the card and with it this marker. Release and land refuse while it stands.
  stale?: { reason: string; briefAt: number };
}
// THE HOLD, the counter-act to a program's release policy (Schnitt 3). While it stands the tick starts
// the row under NO policy — `queued` included — and says so on the row; a release lifts it
// (server.ts#releaseTask). Written only by the bound MAIN of the row's own program, never from a
// body: `slot` and `at` are stamped from the caller's token. Absent = nobody held it. A malformed
// persisted hold loads as a hold (loadTaskHold): a stop that half-survived a hand edit must not start work.
// `grund` is the MAIN's own sentence why (the one field the hold route reads from its body, since
// 2026-09-18): 42 holds in 50 minutes on 2026-09-17 carried none, and 32 rows still stood on them a
// day later with nobody able to say what would lift them (docs/messungen/2026-09-18-queue-durchsatz.md
// §b). `null` = held without one, and it stays VISIBLE as null — never read as an empty reason.
// THE OWNER'S REASON FOR AN ARCHIVE — written only by POST /api/tasks/:id/archive when its body names
// a `grund` (server.ts#taskDispositionFromBody), and cleared when the row leaves `archived`. ABSENT
// means nobody said why, never an empty reason: an archive without a body mints none. `beleg` is the
// evidence pointer and is absent unless given. The row itself may later be evicted by capTasks; the
// reason survives with it in tasks-archive.jsonl, which is where register.sh --archived reads it.
interface TaskDisposition { grund: string; beleg?: string; by: "owner" | "main"; slot?: number; at: number }
const TASK_DISPOSITION_GRUND_MAX = 500;
const TASK_DISPOSITION_BELEG_MAX = 2000;
// read back whole or not at all: a reason without its `grund` is not a shorter reason
const loadTaskDisposition = (value: unknown): TaskDisposition | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (typeof r.grund !== "string" || !r.grund.trim() || typeof r.at !== "number" || !Number.isFinite(r.at))
    return undefined;
  if (r.by === "main" && (typeof r.slot !== "number" || !Number.isInteger(r.slot) || r.slot < 1))
    return undefined;
  return { grund: r.grund.slice(0, TASK_DISPOSITION_GRUND_MAX),
    ...(typeof r.beleg === "string" && r.beleg.trim() ? { beleg: r.beleg.slice(0, TASK_DISPOSITION_BELEG_MAX) } : {}),
    ...(r.by === "main" ? { by: "main" as const, slot: r.slot as number } : { by: "owner" as const }), at: r.at };
};
// one kind change (Task.kindChanges). Both writers — POST /api/tasks/:id/kind and the `adopt` alias —
// sit past the owner token gate, so `by` has one value today.
interface TaskKindChange { from: TaskKind; to: TaskKind; at: number; by: "owner" }
// the pair back off disk: a malformed entry is dropped, never repaired into a change nobody made
const loadTaskKindChanges = (value: unknown): TaskKindChange[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const out = value.flatMap((c): TaskKindChange[] => {
    const r = (c && typeof c === "object" && !Array.isArray(c) ? c : {}) as Record<string, unknown>;
    return isTaskKind(r.from) && isTaskKind(r.to) && typeof r.at === "number" && Number.isFinite(r.at) && r.by === "owner"
      ? [{ from: r.from, to: r.to, at: r.at, by: "owner" }] : [];
  });
  return out.length ? out : undefined;
};
type TaskHoldUntil =
  | { kind: "land"; task: string }
  | { kind: "land"; slot: number }
  | { kind: "land"; branch: string }
  | { kind: "merge"; slot: number }
  | { kind: "audit"; sha: string };
const loadTaskHoldUntil = (value: unknown): TaskHoldUntil | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length !== 2 || !keys.includes("kind")) return undefined;
  if (r.kind === "land") {
    if (typeof r.task === "string" && /^[a-z0-9]+$/.test(r.task)) return { kind: "land", task: r.task };
    if (typeof r.branch === "string" && r.branch.trim()) return { kind: "land", branch: r.branch.trim() };
    if (typeof r.slot === "number" && Number.isInteger(r.slot) && r.slot > 0) return { kind: "land", slot: r.slot };
  }
  if (r.kind === "merge" && typeof r.slot === "number" && Number.isInteger(r.slot) && r.slot > 0)
    return { kind: "merge", slot: r.slot };
  if (r.kind === "audit" && typeof r.sha === "string" && /^[0-9a-f]{40,64}$/.test(r.sha))
    return { kind: "audit", sha: r.sha };
  return undefined;
};
interface TaskHold { by: "main"; slot: number; at: number; grund: string | null;
  until?: TaskHoldUntil; watchId?: string }
const TASK_HOLD_GRUND_MAX = 500;
const loadTaskHold = (value: unknown): TaskHold | undefined => {
  if (value === undefined || value === null || value === false) return undefined;
  const r = (typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  return { by: "main", slot: typeof r.slot === "number" && Number.isInteger(r.slot) ? r.slot : 0,
    at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0,
    grund: typeof r.grund === "string" && r.grund.trim() ? r.grund.trim().slice(0, TASK_HOLD_GRUND_MAX) : null,
    ...(loadTaskHoldUntil(r.until) ? { until: loadTaskHoldUntil(r.until) } : {}),
    ...(typeof r.watchId === "string" ? { watchId: r.watchId } : {}) };
};
// THE STALL SENSOR'S CLOCK (server.ts#tickStallSensor) — the one piece of the wait register that is
// state: since when a repo has stood stuck (waits.ts#stallReadings), and the one attention it raised.
// Persisted so a restart does not reset a 15-minute clock to zero; the wait TABLE itself is never
// stored (waits.ts derives it on every read). `detected`/`msTotal` count finished and running stalls.
interface StallRepoClock { since: number; attentionId: string | null; counted: boolean }
interface StallSensorState { detected: number; msTotal: number; repos: Record<string, StallRepoClock> }
const loadStallSensor = (value: unknown): StallSensorState => {
  const r = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const count = (v: unknown): number => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
  const repos: Record<string, StallRepoClock> = {};
  const raw = (r.repos && typeof r.repos === "object" && !Array.isArray(r.repos) ? r.repos : {}) as Record<string, unknown>;
  for (const [repo, c] of Object.entries(raw)) {
    const x = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    if (typeof x.since !== "number" || !Number.isFinite(x.since) || x.since <= 0) continue;
    repos[repo] = { since: x.since, attentionId: typeof x.attentionId === "string" ? x.attentionId : null, counted: x.counted === true };
  }
  return { detected: count(r.detected), msTotal: count(r.msTotal), repos };
};
// WHICH VARIANT OF A GROUP LANDS — written once, by server.ts#decideVariantGroup, and never
// rewritten. `winner` is the variant row id; `shelved` holds the BRANCHES of every other variant that
// had one, because a branch outlives its slot (a shelved worktree can be re-opened) and the land
// refusal must still recognise it then. `by` is who decided: the owner's board door or the bound
// MAIN of the group's program — the automatic comparator (T4) joins this list as its own value.
// `by` is the caller seam, not a display choice: the owner's board, the group's bound Program-MAIN,
// and — since the T4 comparator (68a45516) — server.ts#compareVariantGroup as "comparator". A
// comparator decision is the same write with the same permanence; nothing about it lands by itself.
interface TaskVariantDecision { winner: string; by: "owner" | "main" | "comparator"; slot?: number; at: number; shelved: string[] }
type BriefAuthor = "owner" | "main";
interface TaskBrief { text: string; at: number; model: string; edited: boolean; by?: BriefAuthor }
// One remark, timestamped and individually deletable. `id` exists for the delete: an index would
// name a different comment the moment an earlier one goes.
//
// `from` and `verdict` are the LANE half of the same thread (N2). A comment the owner wrote carries
// neither, and that absence is the provenance: an unsigned remark is the owner's, a signed one is a
// worker lane's report on a note it was shown. The branch is written from the TOKEN's row, never
// from the body, for the reason every other provenance field here states — a `by` a caller can
// dictate is not provenance. `verdict` is the three-valued answer the lifecycle reads: only
// `erledigt` is ever ACTED on, and only by a land of the branch that wrote it, so a lane can claim
// a note is finished but cannot close it by claiming so.
const TASK_VERDICTS = ["erledigt", "widerlegt", "offen"] as const;
type TaskVerdict = typeof TASK_VERDICTS[number];
const isTaskVerdict = (value: unknown): value is TaskVerdict =>
  typeof value === "string" && (TASK_VERDICTS as readonly string[]).includes(value);
// How many lands a note remembers. Five like the note block's own cap and for the same reason: the
// answer to "has this moved lately" does not improve with the sixth entry.
const TASK_TOUCHED_MAX = 5;
interface TaskComment { id: string; ts: number; text: string; from?: string; verdict?: TaskVerdict; by?: "owner" | "main"; slot?: number }

// --- THE EXPLICIT TASK→NOTIZ ASSIGNMENT (N3) ---------------------------------------------------
// Until N3 a note reached a lane by FILE-SURFACE INTERSECTION alone (task-notes.ts). That join is a
// good hint and a useless instruction: nobody could say "work THIS source under THAT task", so the
// same note stood on every neighbouring lane's brief and its verdict closed it for all of them.
// A PIN is that missing sentence.
//
// IT LIVES ON THE AUFTRAG ROW, never on the note, for the reason every other join here states once:
// two homes for one fact are two answers to one question. Being pinned does not change the note —
// it stays a pending `notiz` with its own lifecycle, and several tasks may pin the same one
// ("angeheftete Quellen bleiben Quellen"). Detaching removes the pin and NOTHING else: the note is
// not deleted, not closed, and not stripped of the verdicts already given under that task.
const TASK_NOTES_MAX = 20;
interface TaskNotePin {
  noteId: string;
  at: number;
  by: "owner" | "main"; // WHO pinned. The owner's door is POST /api/tasks/:id/notes; „[Zitat entfernt]“ is a
  // bound Program-MAIN acting inside its own exact binding. Never taken from a body — provenance a
  // caller dictates is none, the same rule TaskFilesProposal.by states.
}

// --- THE TASK-SCOPED VERDICT (N3) --------------------------------------------------------------
// Keyed (noteId, taskId, branch): the note it is about, the task it was given under, the branch
// that gave it. Stored on the NOTIZ row in its OWN field and never as a TaskComment — and that
// separation is a contract, not tidiness:
//   · a comment is capped (MAX_COMMENTS_PER_TASK) and individually deletable, so an authoritative
//     verdict stored as one could be destroyed by an unrelated act;
//   · applyLandToNotes's LEGACY close reads `comments`, so a task verdict landing there would
//     silently widen back into a GLOBAL verdict — closing the note at any land of that branch,
//     which is precisely the closure N3 exists to narrow.
// REPLACED IN PLACE per key, so "only the newest verdict of a key counts" is a property of the
// store rather than a rule every reader must remember. Its own cap is therefore reached only by a
// note judged under many (task, branch) pairs, and evicts the OLDEST — never a comment's cap.
const NOTE_VERDICTS_MAX = 50;
interface TaskNoteVerdict {
  taskId: string; branch: string; verdict: TaskVerdict; text: string; at: number;
  // WHEN THIS USAGE WAS SETTLED — written by the land of exactly this taskId, and by nothing else.
  // It is the whole effect a task-scoped `erledigt` has: the USE of the source under that row is
  // finished. The source ROW is never closed by it, because a note pinned to A and to B is one
  // text serving two pieces of work, and "A is done with it" says nothing about B. Absent means
  // the verdict stands but no land has made it wirksam yet (the lane may still die).
  landedAt?: number;
  landedSha?: string;
}

// One land that moved a file this note's surface names. Written ONLY by the land site, which is the
// only place that knows both integration shas — reading them at record time would name whatever
// main had reached by then, not what this land moved. Newest FIRST and capped: the interesting
// question is "did anything touch this lately", and an unbounded list would grow with the repo
// rather than with the note.
interface TaskTouch { sha: string; branch: string; at: number }

interface TaskCriterion { text: string; proposedAt: number; confirmedAt: number | null;
  // The DONE parts (A2 of the variant-comparison criterion, 68a45516): the criterion split into
  // checkable statements, each optionally carrying a machine check the comparator may run
  // server-side in a variant's worktree — and ONLY for an owner-confirmed criterion, ONLY there.
  // Absent means the criterion is prose only: nothing is ever executed for it, and the ledger
  // names nothing. Validated at both doors (propose and confirm); a hand-edited state file can
  // carry what it likes, but runVariantCheck re-asks the two facts it acts on before spawning.
  parts?: TaskCriterionPart[] }

interface TaskCriterionPart { text: string; check?: { cmd: string; expectExit: number } }

// One standing proposal per row — a second one overwrites it, exactly as a second ↻ refine run
// overwrites the proposal it parked. `by` is a DISPLAY label the server derives from the proposing
// slot (its label and, for a lane, its branch); it is never read off the request body, because a
// provenance a caller can dictate is not provenance. `unknownPaths` is the tracked-tree finding at
// PROPOSE time, kept beside the paths rather than over them: it reports, it does not gate, and an
// empty array means "checked, all tracked" while ABSENCE means the index could not be read at all.
interface TaskFilesProposal { files: string[]; at: number; by: string; unknownPaths?: string[] }

// HOW a lane's working copy relates to the repo it came from. Absent/"worktree" is every lane
// Fleet ever made: `git worktree add`, sharing the primary's object database. "clone" is a full
// `git clone --no-hardlinks` — its own .git, its own hooks, its own config, one self-contained
// directory. The distinction exists for ISOLATION, and it is not cosmetic: a worktree's `.git` is
// a FILE pointing at the primary's common dir, so a worktree handed to a sandbox is a directory
// git cannot work in at all — and mounting the common dir alongside it hands the sandbox
// `.git/hooks`, whose contents run on the HOST under the owner's uid on his next commit.
// `.git/config` (aliases, core.pager, fsmonitor) is the same vector. A clone has neither.
type LaneForm = "worktree" | "clone";
interface LaneRef {
  repo: string; branch: string; base?: string; baseSha?: string; form?: LaneForm;
  // The one main-session occupant this lane was born under. Optional only for old/adopted lanes
  // and fresh lanes spawned while this repo had no eligible main session.
  anchor?: LaneAnchor;
  // The lane's letter WITHIN its band (the anchor's slot; a parentless lane sits on band 0 exactly
  // where the client's derivation collects orphans), assigned once at open as the smallest letter
  // no live lane in the band holds and persisted so a neighbour's land or a srv restart can never
  // rename the survivor. Optional only for lanes that predate the field: an older reader that has
  // never heard of it ignores it, and src/client.ts#laneBandNames derives positionally for them.
  letter?: string;
  // Present only on a lane that was RESUMED from a review-parked candidate (LaneReviewCandidate):
  // which candidate, the head and accepted report it was parked with, and `verify: "stale"` — every
  // verify fact gathered before the park describes that parked state, not this occupation, and no
  // reader may count it as current. Absent on every other lane, whose record stays byte-identical.
  resumedFrom?: LaneResume;
  // When a land with `keep` last kept this lane (landLane). Present from the first keep-land on;
  // the record goes with the worktree, so a land without keep and a kill (`s.worktree = null`) are
  // what end it. The auto-close refuses any lane carrying it: whatever the lane reports after a
  // keep-land, only its MAIN's next land or a kill decides that it is finished.
  keptAt?: number;
}
// THE REVIEW CANDIDATE: a finished lane parked for a LATER owner review (task 260924000549-f855,
// docs/messungen/2026-09-23-worktree-lebenszyklus.md §3, corrected there from a slot-holding halt to
// a park that frees the slot). Minted only by the opt-in `review:true` of POST /api/slots/:id/shelve,
// only on a clean tree whose newest report its MAIN accepted, and held in the shelve record of the
// worktree path. It is a REVIEW RECORD, not gate-green: nothing lands, verifies or deploys from it.
// `taskIds` are the rows that rode the lane; they stay `sent` with no slot while parked, so no
// release or dispatch door can start them a second time, and the attach that resumes this worktree
// binds exactly them again. `expiresAt` marks the candidate stale and asks for a decision — it
// never removes the working copy.
interface LaneReviewCandidate {
  id: string; parkedAt: number; expiresAt: number;
  branch: string; head: string; base: string | null; baseSha: string | null;
  taskIds: string[]; taskId: string | null; originId: string | null; programId: string | null;
  reportId: string;
}
interface LaneResume { candidate: string; head: string; reportId: string; parkedAt: number; resumedAt: number; verify: "stale" }
const REVIEW_PARK_DEFAULT_HOURS = 168;
const REVIEW_PARK_MAX_HOURS = 720;
const REVIEW_CANDIDATE_ID_RE = /^[0-9a-f]{12}$/;
const GIT_SHA_RE = /^[0-9a-f]{40,64}$/;
const finiteTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const strOrNull = (v: unknown): v is string | null => v === null || (typeof v === "string" && v !== "");
// default-deny like every loader here: a torn candidate is dropped WHOLE, never repaired field-wise
const loadLaneReviewCandidate = (value: unknown): LaneReviewCandidate | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.id !== "string" || !REVIEW_CANDIDATE_ID_RE.test(r.id) || !finiteTime(r.parkedAt)
    || !finiteTime(r.expiresAt) || typeof r.branch !== "string" || !r.branch
    || typeof r.head !== "string" || !GIT_SHA_RE.test(r.head) || !strOrNull(r.base)
    || !(r.baseSha === null || (typeof r.baseSha === "string" && GIT_SHA_RE.test(r.baseSha)))
    || !Array.isArray(r.taskIds) || r.taskIds.length === 0
    || !r.taskIds.every((t) => typeof t === "string" && t !== "")
    || !strOrNull(r.taskId) || !strOrNull(r.originId) || !strOrNull(r.programId)
    || typeof r.reportId !== "string" || !r.reportId) return null;
  return { id: r.id, parkedAt: r.parkedAt, expiresAt: r.expiresAt, branch: r.branch, head: r.head,
    base: r.base, baseSha: r.baseSha, taskIds: [...new Set(r.taskIds as string[])], taskId: r.taskId,
    originId: r.originId, programId: r.programId, reportId: r.reportId };
};
const loadLaneResume = (value: unknown): LaneResume | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.candidate !== "string" || !REVIEW_CANDIDATE_ID_RE.test(r.candidate)
    || typeof r.head !== "string" || !GIT_SHA_RE.test(r.head) || typeof r.reportId !== "string" || !r.reportId
    || !finiteTime(r.parkedAt) || !finiteTime(r.resumedAt) || r.verify !== "stale") return null;
  return { candidate: r.candidate, head: r.head, reportId: r.reportId, parkedAt: r.parkedAt,
    resumedAt: r.resumedAt, verify: "stale" };
};
interface SuccessionRetirement { at: number; cwd: string; token: string }
interface MemoryGrantOccupant { slot: number; openedAt: number }
// THE OWNER'S HANDOVER SETTING on one occupant (Slot.handover; server.ts#patchHandover, the
// right column's Übergabe popover). `thresholdPct` is a multiple of HANDOVER_PCT_STEP inside
// HANDOVER_PCT_MIN..HANDOVER_PCT_MAX, HANDOVER_PCT_OFF = the handover is off for this session (no hint, no act;
// K9 S3c, Mangel 70), or null = the base of its kind (server/succession.ts#thresholdOf,
// moved by FLEET_MIGRATE_PCT / FLEET_LANE_MIGRATE_PCT); `nudge: false` keeps tickMigrate from writing this session
// its hint at all. Bound to `occupant`; every succession on the slot re-binds it to
// the successor (server/succession.ts), a freshly opened occupant starts on the fleet's values.
// `keepCache` + `keepCacheIdleMin` are the switch and the duration of server.ts#tickKeepCache: a
// session whose switch is on gets one short turn `keepCacheIdleMin` minutes after its last model call,
// before the prompt cache's measured lifetime runs out (KEEP_CACHE_LIFETIME_MIN,
// docs/messungen/2026-10-07-cache-lebensdauer-nachfolge.md; server/succession.ts#warmDecision).
// `keepCache: null` is the fleet's value for the kind of session (server.ts#keepCacheFleetOn: on for a
// bound Program-MAIN and the Orchestratorin, off otherwise) and stores no record.
// `keepCacheText` is what that turn types (K9 S2b, owner 13.10.: „[Zitat entfernt]“
// ); null = the fleet's own text, server.ts#KEEP_CACHE_TEXT. A record written before
// the field existed reads null.
// `atThreshold` is what Fleet does once the threshold's action is due (K9 S3b, server/succession.ts#actDecision):
// `hint`, `compact` or `succeed`; null = the fleet's value for the kind (server/succession.ts#fleetChoiceOf: since
// 18.10. the hint for every kind; K9 S3b-2 had a new session). A record written before the field existed reads null.
type ThresholdAct = "hint" | "compact" | "succeed";
const thresholdActOk = (v: unknown): v is ThresholdAct => v === "hint" || v === "compact" || v === "succeed";
interface HandoverSetting { thresholdPct: number | null; nudge: boolean; keepCache: boolean | null; keepCacheIdleMin: number;
  keepCacheText: string | null; atThreshold: ThresholdAct | null; setAt: number; occupant: MemoryGrantOccupant }
const HANDOVER_PCT_MIN = 5;
const HANDOVER_PCT_MAX = 95;
const HANDOVER_PCT_STEP = 5;
const HANDOVER_PCT_OFF = 0;
const handoverPctOk = (n: unknown): n is number => n === HANDOVER_PCT_OFF || typeof n === "number" && Number.isInteger(n)
  && n >= HANDOVER_PCT_MIN && n <= HANDOVER_PCT_MAX && n % HANDOVER_PCT_STEP === 0;
// 3 043/3 043 warm resumptions at 5–60 min, 270/270 cold from 62 min on (the 07.10. measurement):
// the duration must end before that edge, and 55 is the measurement's own five-minute planning buffer
const KEEP_CACHE_LIFETIME_MIN = 60;
const KEEP_CACHE_IDLE_MIN_MIN = 5;
const KEEP_CACHE_IDLE_MIN_MAX = 55;
const KEEP_CACHE_IDLE_MIN_STEP = 5;
const KEEP_CACHE_IDLE_MIN_DEFAULT = 50;
const keepCacheIdleMinOk = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n)
  && n >= KEEP_CACHE_IDLE_MIN_MIN && n <= KEEP_CACHE_IDLE_MIN_MAX && n % KEEP_CACHE_IDLE_MIN_STEP === 0;
// the warm turn's own text: ONLY TEXT — trimmed, at most KEEP_CACHE_TEXT_MAX characters, no control
// character but the line break (a paste goes to a terminal), and no leading „/“ or „!“, which Claude
// Code reads as a command or a shell line
const KEEP_CACHE_TEXT_MAX = 500;
const keepCacheTextOk = (t: unknown): t is string => typeof t === "string" && t.length > 0
  && t.length <= KEEP_CACHE_TEXT_MAX && t === t.trim() && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(t) && !/^[/!]/.test(t);
// fails CLOSED: any key outside the record or a malformed field → null (the occupant then runs on the fleet's values).
// A record written before the keepCache pair existed reads at the fleet's values. One written with the
// two switches of 11.–13.10. (`keepCache` for the owner's warm-or-succeed, `warmBound` for the bound
// default) reads as the one switch: the owner's `true` stays on, `warmBound: false` is off, the rest is
// the fleet's value.
function loadHandoverSetting(v: unknown): HandoverSetting | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const g = v as Record<string, unknown>;
  if (Object.keys(g).some((k) => !["thresholdPct", "nudge", "keepCache", "keepCacheIdleMin", "keepCacheText", "atThreshold", "warmBound", "setAt", "occupant"].includes(k))) return null;
  const o = g.occupant as Record<string, unknown> | null;
  const twoSwitches = g.warmBound !== undefined;
  if (twoSwitches && (typeof g.warmBound !== "boolean" || typeof g.keepCache !== "boolean")) return null;
  const keepCache = twoSwitches ? (g.keepCache ? true : g.warmBound ? null : false) : g.keepCache ?? null;
  const keepCacheIdleMin = g.keepCacheIdleMin ?? KEEP_CACHE_IDLE_MIN_DEFAULT;
  const keepCacheText = g.keepCacheText ?? null;
  const atThreshold = g.atThreshold ?? null;
  if (!(atThreshold === null || thresholdActOk(atThreshold))) return null;
  if (!(g.thresholdPct === null || handoverPctOk(g.thresholdPct)) || typeof g.nudge !== "boolean"
    || !(keepCache === null || typeof keepCache === "boolean") || !keepCacheIdleMinOk(keepCacheIdleMin)
    || !(keepCacheText === null || keepCacheTextOk(keepCacheText))
    || typeof g.setAt !== "number" || !o || typeof o !== "object" || !Number.isSafeInteger(o.slot)
    || typeof o.openedAt !== "number") return null;
  return { thresholdPct: g.thresholdPct as number | null, nudge: g.nudge, keepCache, keepCacheIdleMin, keepCacheText, atThreshold, setAt: g.setAt,
    occupant: { slot: o.slot as number, openedAt: o.openedAt as number } };
}
type CodexRecoveryState = "pending" | "bound" | "ambiguous" | "lost";
// A slot put to sleep on purpose (server.ts#sleepSlot): its tmux session is gone, its occupant is not.
// `sessionId` and `transcript` are the resume evidence the door checked BEFORE it tore the pane down —
// kept so a wake can say which conversation it was meant to bring back.
interface SlotSleep { at: number; sessionId: string; transcript: string }
// THE STANDING HANDOVER (owner 2026-10-06: „[Zitat entfernt]“
// ). Written by
// the occupant itself in turns it runs anyway (POST /api/self/handover), read by the owner's
// succession door (POST /api/slots/:id/succeed) without a turn of the predecessor. Exactly the generic
// rail's channel — `intent` OR `pointer` — and `at` is where the transcript rest starts. Bound to
// the occupation that wrote it: a new occupant never inherits it (openedAt, cleared on open/close).
// A LANE writes it as its STAND (row 14dd9154), and then `ahead` is how far the lane was ahead of its
// base when it wrote it — the baseline the stand reminder counts new commits from (row b366597f).
// null on every non-lane, on a lane whose base could not be read, and on rows persisted before.
interface StandingHandover { at: number; openedAt: number; intent: string | null; pointer: string | null; ahead: number | null }
const standingHandoverFrom = (raw: unknown, openedAt: number): StandingHandover | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number): boolean => v === null || (typeof v === "string" && v !== "" && v.length <= max);
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0 || r.openedAt !== openedAt
    || !str(r.intent, LINEAGE_INTENT_MAX) || (typeof r.intent === "string" && !lineageIntentFits(r.intent)) || !str(r.pointer, LINEAGE_POINTER_MAX)
    || (r.intent === null) === (r.pointer === null)) return null;
  const ahead = typeof r.ahead === "number" && Number.isInteger(r.ahead) && r.ahead >= 0 ? r.ahead : null;
  return { at: r.at, openedAt, intent: r.intent as string | null, pointer: r.pointer as string | null, ahead };
};
// THE NEWEST CLAUDE COMPACTION of one occupation (server.ts#noteCompaction), copied off the transcript's
// own `{"type":"system","subtype":"compact_boundary"}` line: when it happened, Claude's `trigger`
// ("auto" | "manual", kept as written), and its `compactMetadata.preTokens`/`postTokens` — the context
// before and after. `idle` = Claude wrote its "Compacted while idle" notice beside it. Bound to the
// occupation like a standing handover; `ledgerId` is its row in streams/compactions.jsonl.
interface SlotCompaction { at: number; openedAt: number; sessionId: string | null; trigger: string;
  preTokens: number | null; postTokens: number | null; idle: boolean; ledgerId: string }
const compactionFrom = (raw: unknown, openedAt: number): SlotCompaction | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const tok = (v: unknown): boolean => v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0);
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0 || r.openedAt !== openedAt
    || !(r.sessionId === null || typeof r.sessionId === "string") || typeof r.trigger !== "string" || r.trigger.length > 40
    || !tok(r.preTokens) || !tok(r.postTokens) || typeof r.idle !== "boolean" || typeof r.ledgerId !== "string") return null;
  return { at: r.at, openedAt, sessionId: r.sessionId as string | null, trigger: r.trigger,
    preTokens: r.preTokens as number | null, postTokens: r.postTokens as number | null, idle: r.idle, ledgerId: r.ledgerId };
};
// WHAT CLAUDE CODE'S OWN COMPACTION WAS TOLD AT THIS OCCUPATION'S NEWEST SPAWN (server/session-start.ts#startAspects,
// K16 E10a + Teil 2): `autoCompact` false = the line carried `autoCompactEnabled: false` (Fleet acts at the cap — a threshold
// over 0 and the choice succeed or compact, server/succession.ts#autoCompactOff — so Claude Code compacts neither at the
// window's end nor while idle, befunde/18 §5.1); true = the line carried no such
// key and Claude Code's own setting applies (on by default). Claude Code writes neither into its transcript, so the spawn is
// the only witness. Bound to the occupation like a compaction; null = not a Claude line, or spawned before this was recorded.
interface SlotStartCompact { openedAt: number; autoCompact: boolean }
// WHAT THE NEWEST SPAWN OF THIS OCCUPATION HANDED OVER (server.ts#geliefertVon, Fassung.geliefert): the hash over its line, start file and
// skills folder, on every harness. `bewegt` = the Fassung held before this spawn named another hash (`gehalten`, null: none held), so the
// start that runs is not the one that was shown. `nachStart` = the slot moved only AFTER this spawn (a hold after it, server.ts#halteGespawnt,
// found another dry line): the start that was held is the one that runs, and `nachStart` names the line a restart would start now; then
// `fassung` (the hash shown before) is never set, for nothing other than what runs was shown (Prüfer 3, R1-1).
// Bound to the occupation like a compaction; null = not spawned since this was recorded.
interface SlotGeliefert { openedAt: number; hash: string; zeile: string; start: string | null; skills: string;
  bewegt?: { gehalten: string | null; fassung?: string; nachStart?: string };
  /** how many of those bytes the model reads (server/geliefert-bytes.ts), beside the hash; carried into the Fassung held again after a move */
  bytes?: { start: number; anhang: number; skills: number; karte?: number };
  /** the role card that was typed into this occupation's pane after its spawn, in bytes: the orchestrator's card at her open
   *  (server.ts#deliverOrchestratorSpawnCard) or her succession brief. Set when it was typed and kept by later spawns of the same occupation,
   *  so her start number counts the card she got, not the one an open would type (Prüfer 3, 7813cc9f) */
  karte?: number }
const SHA_HEX = /^[0-9a-f]{64}$/;
const geliefertFrom = (raw: unknown, openedAt: number): SlotGeliefert | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const sha = (v: unknown): v is string => typeof v === "string" && SHA_HEX.test(v);
  if (r.openedAt !== openedAt || !sha(r.hash) || !sha(r.zeile) || !(r.start === null || sha(r.start)) || !sha(r.skills)) return null;
  const b = typeof r.bewegt === "object" && r.bewegt !== null ? r.bewegt as Record<string, unknown> : null;
  const n = typeof r.bytes === "object" && r.bytes !== null ? r.bytes as Record<string, unknown> : null;
  const zahl = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
  return { openedAt, hash: r.hash, zeile: r.zeile, start: r.start as string | null, skills: r.skills,
    ...(n && zahl(n.start) && zahl(n.anhang) && zahl(n.skills) ? { bytes: { start: n.start, anhang: n.anhang, skills: n.skills, ...(zahl(n.karte) ? { karte: n.karte } : {}) } } : {}),
    ...(zahl(r.karte) ? { karte: r.karte } : {}),
    ...(b && (b.gehalten === null || sha(b.gehalten)) ? { bewegt: { gehalten: b.gehalten as string | null,
      ...(sha(b.nachStart) ? { nachStart: b.nachStart } : sha(b.fassung) ? { fassung: b.fassung } : {}) } } : {}) };
};
const startCompactFrom = (raw: unknown, openedAt: number): SlotStartCompact | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  return r.openedAt === openedAt && typeof r.autoCompact === "boolean" ? { openedAt, autoCompact: r.autoCompact } : null;
};
// THE PLAN A SLOT WAS STARTED WITH (faafc637): the window's plan input exactly as the door accepted
// it — hash and switches — plus where and through which door, so a respawn of the same occupation
// line (lane succession, harness switch) can ask acceptFoundingPlan the SAME question again instead
// of deriving a second plan. null = started without `plan`, which is today's start, untouched.
interface SlotPlan { hash: string; door: "lane" | "open"; place: string; label: string | null; plan: Record<string, unknown> }
const SLOT_PLAN_KEYS = ["hash", "role", "ort", "bausteine", "packs", "parts"];
const slotPlanFrom = (raw: unknown): SlotPlan | null => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const plan = r.plan;
  if (typeof r.hash !== "string" || !/^[0-9a-f]{64}$/.test(r.hash) || (r.door !== "lane" && r.door !== "open")
    || typeof r.place !== "string" || (r.label !== null && typeof r.label !== "string")
    || typeof plan !== "object" || plan === null || Array.isArray(plan)
    || (plan as Record<string, unknown>).hash !== r.hash
    || Object.keys(plan).some((key) => !SLOT_PLAN_KEYS.includes(key))) return null;
  return { hash: r.hash, door: r.door, place: r.place, label: r.label as string | null, plan: { ...(plan as Record<string, unknown>) } };
};
// WHICH STAND-REMINDER TRIGGERS ALREADY FIRED, for one occupation and one stand (`standAt`, null =
// before the first stand). Persisted so a server restart does not remind twice for the same stand;
// a new stand or a new occupant starts it empty (server.ts#tickLaneStand).
interface LaneStandNudged { openedAt: number; standAt: number | null; fired: ("commits" | "idle")[] }
const laneStandNudgedFrom = (raw: unknown, openedAt: number): LaneStandNudged | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.openedAt !== openedAt || !(r.standAt === null || (typeof r.standAt === "number" && Number.isFinite(r.standAt)))
    || !Array.isArray(r.fired)) return null;
  const fired = r.fired.filter((f): f is "commits" | "idle" => f === "commits" || f === "idle");
  return { openedAt, standAt: r.standAt as number | null, fired: [...new Set(fired)] };
};

interface Slot {
  id: number;
  cwd: string | null; // null = slot not activated; self-heal only touches activated slots
  label: string | null; // user-chosen session name; falls back to cwd basename in the UI
  openedAt: number; // when THIS occupant was opened. The HANDOFF gate compares its commit against
  // this session boundary, so a recycled slot can never present the previous occupant's handoff.
  // The retirement intent belongs on the slot (and therefore in fleet.json), rather than in a
  // process-only timer: cwd + token bind it to this occupant across a boot and reject a recycled one.
  successionRetirement: SuccessionRetirement | null;
  mission: string | null; // the OWNER's standing intention for this session, externalized. A lane
  // has one already — its founding task, and every drift/nudge read anchors on it; a plain checkout slot has nothing equivalent, because its running intent lives in pane
  // scrollback and dies at /clear. Owner-written only (a producer must not author the anchor it is later judged against), and per SESSION, not per
  // slot — openSlot/killSlot clear it with the label.
  awaiting: "owner" | "main" | null; // "owner" still means literally that a Clarify Lane waits
  // for OWNER confirmation. A worker awaiting the routed
  // Program-MAIN answer would be dishonest under that label, so "main" is the smallest precise
  // additive state. Both make the existing lane predicates decline to call the lane ready/stalled.
  // Cleared only by the matching lifecycle: owner send/criterion for „[Zitat entfernt]“; successful reply,
  // refusal, or occupant teardown for "main". Persisted: restart must not reopen either wait.
  worktree: LaneRef | null; // set when Fleet created this slot's
  // cwd as a git worktree ("lane") — land/cleanup only ever touches tagged slots. `base` is a
  // branch NAME (it must track the tip); `baseSha` is the immutable fork COMMIT captured at
  // create/attach time — optional, because lanes forked before it existed have none.
  // THE BOARD BRANCH OF A NON-LANE SESSION (POST /api/branches/open): the door's own record, kept
  // beside `worktree` rather than in it, because `worktree` means "lane" to every role/lifecycle
  // reader. It is what a fenced pi seat may write as its one git ref; null = no board branch.
  boardBranch?: { repo: string; branch: string } | null;
  model: string | null; // per-slot claude model (--model at spawn); null = FLEET_CMD default
  harness: string | null; // which agent this session runs (HARNESSES). null = the default adapter,
  // i.e. FLEET_CMD — which is what every slot predating this field is, so null must never be
  // migrated to "claude": the two are the same state and one representation of it is enough.
  // Same lifetime and same honesty rule as `model`: chosen at spawn (it decides the pane's very
  // command line), cleared on open/kill so a recycled slot never inherits the previous occupant's.
  container: string | null; // WHICH BOX this session's agent runs in, and on WHICH docker-daemon
  // context — the pin over this file forbids a bare `docker ` outside `docker --context`, prose included.
  containerContext: string | null; // Only meaningful for a harness whose supports.container is true
  // (the routes refuse them for any other). NULL IS NOT "none" — it is "this fleet's default", and
  // it resolves through boxFor, never through docker's ambient context: the active context on this
  // machine is the VM holding the guest containers, so an unpinned value would not have picked
  // "some" daemon but exactly that one. Same lifetime and same honesty rule as `model`: baked into
  // the pane's command line at spawn, cleared on open/kill so a recycled slot never inherits the
  // previous occupant's box. Persisted, so a respawn re-enters the SAME container rather than
  // silently falling back to the default one.
  effort: string | null; // per-slot reasoning level for harnesses that have one (Pi's --thinking);
  // null = pass no flag. Validated against the HARNESS's own closed set, never a charset.
  webSearch: boolean;
  browser: boolean; // THIS LANE's MCP profile: true = it starts with the ambient Playwright MCP
  // (the state before 2026-09-14), false = a text lane that starts without it. Read ONLY for a slot
  // with a worktree — a MAIN or plain session keeps its ambient MCPs whatever this says (ensureSlot).
  // Measured cost it removes: docs/messungen/2026-09-14-ram-optimierung-astra.md §F4. Same lifetime
  // as `effort`: chosen at spawn, persisted so a heal/restart/resume keeps the profile, cleared on open/kill.
  remote: boolean; // Remote Control: true = the claude pane starts with `--remote-control 'fleet <name>'`
  // (remoteControlName), so the owner reaches THIS session from the Claude app — the session stays a
  // Fleet slot, never one started beside it by `claude remote-control`. Read ONLY by the claude
  // adapter; every other harness spawns without it. Set at open (body `remote`) or on a live slot by
  // the owner (POST /api/slots/:id/remote), effective from the pane's next spawn — the flag is on
  // the command line, like the label-keyed exports. Persisted; cleared on open/kill.
  // WHO OPENED THIS SESSION (Neuaufbau, Konstellation Stück 2): the session whose self token rode beside the owner
  // bearer on POST /api/slots/:id/open or /api/branches/open (server/auth.ts#resolvePrincipal). The constellation
  // view hangs this session under it (src/konstellation-model.ts), matched by slot + cwd like the branch book's
  // opener, so the opener's own succession stays the opener. null = opened from the board or without a self token.
  // Carried by a generic succession; persisted; cleared on open/kill.
  openedBy: import("./opener").Opener | null;
  lauf: import("./laeufe").LaufBindung | null; // der Lauf einer Konstellation und die Position darin (server/laeufe.ts), gesetzt nach dem Start
  agentMd: import("./agentmd").AgentMd | null; // the Agent-MD of the profile it started from (server/agentmd.ts), set at open; claude only
  // what a seat of an imported constellation reads instead of this Fleet's library (server/sitz-reise.ts), set at open from the door's
  // `sitz`; claude only; carried by a generic succession; persisted; cleared on open/kill
  sitz: import("./sitz-reise").SitzStart | null;
  // Fleets Bibliothek for this session (server.ts#seatLibraryOn), chosen at its opening: null = no choice, the place decides
  // (on in Fleet's own repo, off elsewhere). claude only; carried by a generic succession; persisted; cleared on open/kill.
  // A list is „only these packs“ (server/sitz-wissen.ts#BibliothekWahl).
  bibliothek: import("./sitz-wissen").BibliothekWahl | null;
  // der Weg je gewähltem Pack, wie die Wahl ihn an der Tür auflöste (Strang CE, server/sitz-wissen.ts#wegeDerWahl): {} = jede Wahl ohne
  // Karte liest „start“, wie sie es immer las. claude and pi only; rides the list it belongs to; persisted; cleared on open/kill.
  bibliothekWege: { readonly [id: string]: import("./sitz-wissen").PackWeg };
  // the notebook chosen at its opening (door field `notizbuch`, server/notizbuch.ts#notizbuchDerTuer): null = no choice. claude only;
  // carried by a generic succession; persisted; cleared on open/kill.
  notizbuchWahl: import("./notizbuch").NotizbuchWahl | null;
  // the permission mode chosen at its opening (door field `permissionMode`, server/eigenes-setup.ts#permissionModeDerTuer): null = no
  // choice, the role's mode in Fleet's repo and the user's own default in its own setup. claude only; carried by a generic succession;
  // persisted; cleared on open/kill.
  permissionMode: import("./eigenes-setup").PermissionModeWahl | null;
  // what the door's rule read: the opener's mode and the import mark (server/sitz-reise.ts#modusGrenzeVon). A later start with an empty line goes through the same rule again
  // (server.ts#ensureSlot), so it is never wider than the first start. null = no limit; carried by a generic succession; persisted; cleared on open/kill.
  modusGrenze: import("./sitz-reise").ModusGrenze | null;
  // what of the user's ~/.claude this start leaves out (door field `weglassen`, server/eigenes-setup.ts#weglassenDerTuer; the seat's own
  // POST /api/self/weglassen): null = nothing. claude only; carried by a generic succession; persisted; cleared on open/kill.
  weglassen: import("./weglassen").Weglassen | null;
  // what the seat gave itself on top (POST /api/self/einrichten, server/selbst-einrichten.ts): packs and a purpose, only text. `jetzt` is what
  // this occupancy started with, `naechster` what its successor gets; a restart keeps `jetzt`. claude only; carried by a generic succession
  // (selbstDerNachfolge); persisted; cleared on open/kill.
  selbst: import("./selbst-einrichten").SlotSelbst | null;
  // Fleet's environment for the auto-mode classifier (door field `autoModeEnvironment`): null = no choice, on in Fleet's repo, off in its own
  // setup. claude only; carried by a generic succession; persisted; cleared on open/kill.
  autoModeEnvironment: boolean | null;
  // the person's classifier allow entries chosen at its opening (door field `klassifizierer`, server/klassifizierer.ts), in its --settings as
  // autoMode.allow behind "$defaults": null = none. claude only; carried by a generic succession; persisted; cleared on open/kill.
  klassifizierer: string[] | null;
  // the built-in tools chosen at its opening (door field `tools`, server/eigenes-setup.ts#toolsDerTuer), on the line as --tools: null = no
  // choice (the role's list in Fleet's repo, every tool in its own setup). claude only; carried by a generic succession; persisted; cleared on open/kill.
  tools: readonly string[] | null;
  // the agent it was opened from (door field `agent`, server/agenten.ts): name, hash and `kopieVon`, shown by its Fassung. null = opened
  // without one. Carried by a generic succession; persisted; cleared on open/kill.
  agent: import("./agenten").AgentBezug | null;
  // DIE GEBILDETE ROLLE, IN DER DIESER SITZ STARTETE (door field `role`, POST /api/self/seats/open; server/selbst-sitze.ts):
  // Kennung, Name und Hash ihres Steins auf dem Regal. Der Starttext steht in seinem Start und unter „Rolle“ der Fassung, die
  // Rechte kamen als Zusagen dazu (additiv, wie jede Rolle), und die Adresse {kind:"role"} geht an den jüngsten Inhaber.
  // null = ohne gebildete Rolle geöffnet. Wie Slot.agent getragen: persistiert, von einer generischen Nachfolge mitgetragen, beim Öffnen/Schließen gelöscht.
  rolleStein?: import("./selbst-sitze").RolleBezug | null;
  rechte: import("../session-rechte").Rechte | null; // what this session may do, set at open by the window's
  // „Was darf er?“ (server/rechte.ts): server rights (`recht`, `buendel`) on every harness, and the four Claude Code
  // switch rules in the `--settings` of every spawn plus one sentence in its system prompt on Claude only; carried by
  // a generic succession (switches only while the successor is Claude); persisted; cleared on open/kill.
  zustellung: import("./zustellung").Zustellung | null; // ob Postfach-Nachrichten direkt oder gebündelt
  // ankommen (server/zustellung.ts). null = der Standard nach Rolle: ein Slot mit Worktree (Lane)
  // bündelt, jede andere Session kommt direkt. Vom Owner über POST /api/slots/:id/zustellung gesetzt,
  // persistiert, von einer Nachfolge mitgetragen und beim Öffnen/Schließen des Slots gelöscht.
  packMcp: readonly ContextPackMcpServer[]; // the MCP servers this occupant's FOUNDING PLAN chose (a pack
  // Zusatz with `mcp`, context-plan.ts#planMcpServers), stamped by the founding door through openSlot
  // and handed by ensureSlot to EVERY spawn — open, heal, restart, wake — as claudeMcpConfigFlag's one
  // `--mcp-config` argument. Persisted because a heal or restart re-reads no plan (it keeps the lane's
  // AGENTS.override.md). Read ONLY by the claude adapter (CONTEXT_PACK_MCP_ANSCHLUSS); [] = today's
  // spawn line byte for byte. Installs nothing and touches no ~/.claude file. Cleared on open/kill.
  context: SlotContext | null; // the pane's context window and auto-compaction threshold, in tokens, for
  // an adapter that takes them (Codex: three `-c` overrides on the fresh AND resume line). null = no
  // flag, today's spawn line byte for byte. Validated 0 < compactAt < window <= the client's catalog
  // maximum (server.ts#CODEX_CONTEXT_WINDOW_MAX); a stored value that fails it reloads as null. Same
  // lifetime as `effort`. A budget, not a quality promise: docs/messungen/2026-09-15-codex-kontextfenster-profile.md.
  permissions: SlotPermissions | null;
  taskId: string | null; // the queue row that spawned this lane. Carried because the outcome
  // recorder runs at TEARDOWN — by then the slot is the only object that still names the run.
  // null for a hand-opened lane and cleared with the occupant, exactly like releasedBy below.
  originId: string | null; // the stable request bracket of that task, with the same teardown
  // lifetime. null is honest for manual lanes and dispatched legacy tasks whose row cannot say.
  programId: string | null; // the owner-confirmed Program bracket of that task, with exactly the
  // same lifetime and honest-null semantics as taskId/originId.
  releasedBy: "owner" | "machine" | null; // how the TASK that spawned this lane was released
  // (Task.releasedBy), carried here because the outcome recorder runs at TEARDOWN — by then the
  // task row has moved to `done`/`pending` and the slot is the only thing that still remembers.
  // Same lifetime and same honesty rule as `model`: set at spawn, cleared on open/kill so a
  // recycled slot never inherits it, null when this lane came from no queue row at all (a
  // hand-opened lane) or from one released before the field existed.
  // HOW MANY TIMES THIS LANE HAS HANDED ITS BATON ON (server.ts#succeedLane). 0 for every session
  // that is still the lane's first, and reset by openSlot with the rest of the occupant's record —
  // a recycled slot that becomes a DIFFERENT lane must not inherit the count. It is on the Slot
  // (and therefore in fleet.json) because the outcome recorder runs at TEARDOWN, by which time the
  // slot is the only object that still knows the lane spanned more than one session: `sessionMs`
  // measures the LAST one alone, so without this a three-session lane reads as a short one.
  laneSuccessions: number;
  // WHO HELD THIS LANE BEFORE, one seat per baton, oldest first (server.ts#succeedLane): the
  // conversation that left, read off the slot in the moment of the handover. The handoff report
  // names the same pair, but reports are pruned (pruneFleetReports) and this is not — so the band
  // can still open a past session's transcript after its report is gone. Same lifetime as
  // laneSuccessions: reset by openSlot, stamped back by succeedLane, persisted in fleet.json.
  laneSeats: LaneSeat[];
  // THE ROLE LINE this session holds (LineageHandover): minted by the first generic
  // succession of a line, inherited by every successor, null for every session that never took part
  // in one — and for a Program-MAIN, whose line is its Program id. Reset by openSlot/killSlot.
  lineageId: string | null;
  // THE LINE OF THIS SEAT (server/opener.ts): minted by openSlot for every occupant, stamped back onto the successor by every
  // succession on the slot, named in the opener record of every seat it opens (Opener.linie). A generic succession writes its
  // first handover under it, so lineageId, once set, is the same id — except after adoptSuccessionDebt left the line to another seat
  // that carries it already: the adopter takes up the handover record (lineageId), not the line. A run value: never part of a hashed
  // start. Null when empty.
  linie: string | null;
  // THE OWNER'S HANDOVER SETTING for this occupant (HandoverSetting), null where the owner set none —
  // the session then runs on the rail's env threshold with the hint on. Reset with the occupant by
  // openSlot and the teardown; every succession on the slot carries it unchanged to the successor
  // (server/succession.ts). Persisted in fleet.json.
  handover: HandoverSetting | null;
  selfToken: string; // scoped credential for POST /api/self/autos — NEVER the owner token.
  // Minted fresh in openSlot every time the slot is (re)activated, so a recycled slot can't
  // be self-scheduled against by a session that was talking to whatever used to live here.
  offset: number;
  titleCarry: TitleCarry; // title-scanner position at s.offset (titlebytes.ts) — reset wherever offset jumps
  lastOutput: number;
  quietUntil: number; // resize/repaint make the TUI redraw — don't count that as activity
  cols: number; // last tmux window size we applied — lets a same-size reconnect skip reseeding
  rows: number;
  sessionId: string | null; // exact conversation identity: usually pinned at pane creation;
  // Codex discovers it lazily. null also covers adopted/pre-pinning transcript sessions.
  // THE PROVENANCE OF THAT LAZY DISCOVERY: the first id this occupation learned while its recorded
  // id was null, and when. Stamped once per occupation by the learn sites (server.ts#noteSessionIdLearned),
  // cleared with the occupant, never restamped. It is the one fact that lets a row minted with
  // `receiverSessionId: null` BEFORE `at` be matched to the session that learned `id` — without it
  // (a legacy row, a second id) null stays unknown and is refused, never guessed.
  sessionIdLearned: { id: string; at: number } | null;
  codexPaneSpawnedAt: number | null; // current Codex pane life's discovery-window anchor
  codexRecoveryState: CodexRecoveryState | null; // null for every non-Codex occupant
  codexDisconnectSeenAt: number | null; // advisory only; a live TUI owns its own retry
  // Volatile observation of THIS occupation's first model turn. Restart re-reads its exact rollout;
  // null/absent is unknown, never success. Transport/acceptance and readiness keep their own contracts.
  codexFirstTurn?: { openedAt: number; sessionId: string; source: "codex-rollout";
    observedAt: number; turn: CodexFirstTurn } | null;
  // non-null = asleep: ensureSlot (and with it the 2 s self-heal) leaves the pane absent, and every
  // delivery path wakes it first (server.ts#wakeSlot). Cleared by wake, open and teardown. Persisted,
  // so a restart does not silently wake every sleeper.
  sleeping: SlotSleep | null;
  // the occupant's own pre-written handover (StandingHandover above); null = none written
  standingHandover: StandingHandover | null;
  // the occupant's newest Claude compaction (SlotCompaction above); null = none seen
  compaction: SlotCompaction | null;
  // the role of the occupation's last claude spawn (session-start.ts#SlotSpawn); null = none recorded
  spawn: SlotSpawn | null;
  // the library knowledge the newest spawn of this occupation wrote into its start (server.ts#ensureSlot → seatStartFor); not persisted.
  // The answer of POST /api/self/seats/open reads it, so the opener sees what the child's start carries, not a second computation of it.
  // `rolle`: the packs the block of its role carries word for word (server.ts#rolleSteinBlock), which the library then leaves out.
  startWissen?: { openedAt: number; knowledge: SeatKnowledge | null; rolle: { name: string; packs: string[] } | null;
    /** die Rollen, die dieser Spawn als Subagenten schrieb (server/unteragenten.ts): ihre + Zeilen, und für Weg A′ der Text, den ein Neubilden ersetzt */
    unteragenten?: readonly import("./unteragenten").Unteragent[] } | null;
  // what Claude Code's own compaction was told at the newest spawn (SlotStartCompact above); null = not recorded
  startCompact: SlotStartCompact | null;
  // what the newest spawn handed over (SlotGeliefert above); null = not recorded for this occupation
  geliefert: SlotGeliefert | null;
  // the first deliveries of this occupation as typed: header and pasted text (server/erste-zustellung.ts, maengel 139); absent = none booked
  zustellungen?: import("./erste-zustellung").SlotZustellungen | null;
  // the stand reminder's once-per-stand memory (LaneStandNudged above); null = nothing fired yet
  laneStandNudged: LaneStandNudged | null;
  // the plan this occupation was started with (SlotPlan above); null = started without one
  plan: SlotPlan | null;
  history: { text: string; ts: number; source?: "owner" | "fleet" }[]; // the durable "what did I prompt" record,
  // newest last: composed sends, plus terminal-typed prompts harvested from the
  // transcript (tickHarvest) — raw keystrokes themselves are deliberately not captured
  clients: Set<ServerWebSocket<WSData>>;
  inputChain: Promise<unknown>;
  resizeChain: Promise<unknown>; // serializes resize-window+capture-pane so two concurrent
  // triggers (e.g. two clients connecting at different widths) can't interleave their
  // tmux calls and hand one client a seed reflowed to the other's width
}

type MainDirectResult = "landed" | "abandoned" | "expired";
interface MainDirectPreflight {
  id: string;
  createdAt: number;
  slot: number;
  sessionId: string | null;
  openedAt: number;
  taskId: string | null;
  repo: string;
  integrationBranch: string;
  mainBefore: string;
}
interface MainDirectOutcome extends MainDirectPreflight {
  origin: "main-direct";
  ts: number;
  result: MainDirectResult;
  mainAfter: string;
  verify: string | Record<string, unknown> | "unknown";
  reason?: string;
}

const PROGRAM_STATUSES = ["proposed", "confirmed", "active", "complete"] as const;
type ProgramStatus = typeof PROGRAM_STATUSES[number];
interface Program {
  id: string;
  title: string;
  intent: string;
  successCriterion: string;
  nonGoals: string[];
  decisions: string[];
  evidence: string[];
  openQuestions: string[];
  status: ProgramStatus;
  createdAt: number;
  proposedBy: { kind: "session"; slot: number; openedAt: number; sessionId: string | null }
    | { kind: "owner" };
  main?: { slot: number; openedAt: number; sessionId: string | null; boundAt: number };
  // THE OWNER'S PROMOTION RECORD, and it is deliberately NOT part of ProgramContent: content is
  // what a session may PROPOSE and the owner only corrects, this is a permission the owner grants
  // and nothing else may write. Absent = owner-only land, which is the honest legacy shape and the
  // shape every Program has until the owner says otherwise. Written by exactly one route
  // (POST /api/programs/:id/promotion), revoked by the same one with {"policy": null}, never
  // backfilled at load and never written by a self route.
  promotion?: PromotionPolicy;
  // THE PROPOSAL'S WISH for the record above (see PromotionRequest), and unlike every other record
  // on this row it IS ProgramContent: a session may propose it, the owner may correct it in the
  // same body that corrects the rest of the proposal, and the confirm transition either spends it
  // or drops it. Absent = the proposal asked for nothing, which is every legacy proposal and every
  // program the owner proposed without naming a rung. It NEVER grants anything by existing.
  promotionRequest?: PromotionRequest;
  // THE OWNER'S CHOICE OF EXECUTION ENVIRONMENT for this Program's MAIN, and it is deliberately
  // neither ProgramContent nor part of `promotion`. Content is what a session may PROPOSE;
  // `promotion` is a permission a MAIN SPENDS; this is the environment a MAIN is FOUNDED into and
  // then judged in — three different acts, so three different records. Absent means the exact
  // legacy Standard MAIN, byte for byte, and that is the shape every Program has until the owner
  // says otherwise. Written by exactly one route (POST /api/programs/:id/profile), cleared by the
  // same one with {"profile": null}, never backfilled at load and never written by a self route.
  profile?: ProgramProfile;
  // THE SIXTH RECORD — the owner's PROGRAM-SCOPED DISPATCH permission, and deliberately none of the
  // five above it: `promotion` is what a MAIN may LAND, `profile` is the machine it is founded into.
  // This one answers a third question nobody else answers — may
  // the fleet's own tick START this program's released rows while the GLOBAL dispatcher is stopped,
  // and how many of them at once. Absent means exactly today's behaviour: the global switch decides
  // alone, so a stopped fleet starts nothing of this program either. Written by exactly one route
  // (POST /api/programs/:id/dispatch), cleared by the same one with {"dispatch": null}, never
  // backfilled at load and never written by a self route — a Program-MAIN releases rows, it does
  // not grant itself the permission to have them started.
  dispatch?: ProgramDispatch;
  // THE SEVENTH RECORD — the owner's RELEASE POLICY (see ProgramRelease). `dispatch` says whether the
  // tick may start this program's RELEASED rows under a stopped fleet; this says which rows count as
  // released without a per-row act. Written by exactly one route (POST /api/programs/:id/release),
  // cleared by the same one with {"release": null}, never backfilled and never written by a self route.
  release?: ProgramRelease;
  // THE OWNER'S SHORT NAME for this Program — the head of its founded MAIN's default label
  // (server.ts#programMainLabel). Written only by bootstrap-main's `kurzname` (1–24 chars, trimmed);
  // absent = the title's first word leads. A live MAIN's label never follows a change to it.
  kurzname?: string;
  // A Game-Maker founding crosses pane creation, prompt delivery and a durable authority move.
  // This intent is the crash boundary between those acts: it names exactly the candidate Fleet
  // may roll back after a restart, without overloading Slot.programId (task/lane provenance).
  // Absent is every Standard Program and every Game-Maker Program outside that short transition.
  founding?: ProgramFounding;
  // THE PERSISTED AUTHORITY LINEAGE — who held this Program's MAIN authority when, and how each
  // holding ended. Deliberately the FOURTH record and none of the other three: content is what a
  // session may PROPOSE, `promotion` is a permission the owner GRANTS, `founding` is a crash marker
  // that lives for one transition — this is a HISTORY that only authority moves append to and
  // nothing rewrites. It is not derived from audit.jsonl on purpose: that ledger is prose, unbounded,
  // rotated by nobody and never loaded as state, so a successor reading it would parse sentences
  // to learn facts the server already knew at write time. Every authority move writes this in the
  // SAME save as `main` (bootstrap, rebound, succession); a teardown of the bound occupant closes
  // the open entry without appending; a Program that already had `main` before this record
  // existed gets exactly one `backfill-unknown` entry at load, with `boundAt` copied from `main` —
  // never an invented earlier history. Absent = no lineage is known, and the execution view says so.
  lineage?: ProgramLineage;
  // THE PROGRAM INBOX (see ProgramInbox). Absent = no entry was ever written, the honest legacy
  // shape. Never backfilled at load; an unreadable record loads as ABSENT and is reported.
  inbox?: ProgramInbox;
  // …and the SCAR that degradation leaves (see ProgramRecordLoss). Absent = no inbox record of
  // this Program was ever unreadable. Written by the loader alone and never cleared.
  inboxLost?: ProgramRecordLoss;
  // WHAT THE LAST RETIRING MAIN OWED (see ProgramHandover). Absent = no succession has happened,
  // or the one that did left nothing dying behind it. Written by the succession's own state cut,
  // read through the execution view, never backfilled and never re-armed.
  handover?: ProgramHandover;
  // …and ITS scar, for the same reason and in the same shape as `inboxLost`. Absent = no handover
  // record of this Program was ever unreadable. Written by the loader alone and never cleared: the
  // obligations a lost handover held are not recoverable from anywhere, because it WAS the copy.
  handoverLost?: ProgramRecordLoss;
  // PROGRAM-SCOPED CONTEXT POINTERS (context-plan.ts#ProgramContextPack): id + purpose line + tracked
  // path/anchor pairs that every lane of THIS Program receives in its anchor block, and that stop at
  // `complete`. The Program is the lifetime — no clock, no expiry — and only pointers are stored, never
  // content. Deliberately not ProgramContent: content is proposed and confirmed, this is working
  // context its bound MAIN maintains. Written by exactly one route (POST /api/self/program-context-packs,
  // validated against the MAIN's integration HEAD); absent = every lane brief byte-identical to before.
  // An unreadable list loads as ABSENT; the Program itself stays.
  contextPacks?: ProgramContextPack[];
  // WHO WROTE WHICH DECISION, AND WHEN (see ProgramDecisionLog). `decisions` stays the plain string
  // list every content path compares; this record annotates the entries a bound MAIN APPENDED after
  // activation, by index. Absent = no MAIN ever appended one — every proposed, confirmed or legacy
  // decision carries no author, honestly. Written by exactly one route
  // (POST /api/self/program-decisions); an unreadable record loads as ABSENT.
  decisionLog?: ProgramDecisionLog;
  // THE MAIN'S PROPOSALS TO CHANGE THE PROGRAM'S TEXT (see ProgramTextProposal) — intent,
  // successCriterion and nonGoals stay the owner's after activation: a MAIN may PROPOSE a new text,
  // and only the owner's text-proposals door applies it. Absent = nothing was ever proposed. Every
  // decided proposal stays readable here, which is how the text that held before a confirm stays
  // readable. Written by POST /api/self/program-text-proposals (append, supersede) and
  // POST /api/programs/:id/text-proposals (decide); an unreadable record loads as ABSENT.
  textProposals?: ProgramTextProposals;
  confirmedAt?: number;
  activatedAt?: number;
  completedAt?: number;
}
// CLOSED, VERSIONED, DEFAULT-DENY. `v` exists so a v2 shape can never be read as a v1 permission:
// the loader below refuses anything but 1, so an unknown version degrades to ABSENT (owner-only)
// rather than to its nearest v1 reading. There is no `verify` field, because "the repo must have
// its own FLEET_VERIFY_CMD_REPOS entry" is the ONLY v1 behaviour — a field with one legal value is
// a decision nobody makes, and the land route simply refuses a repo without an entry.
// `confirmedAt` is stamped server-side: a wire value there would let a caller date the owner's act.
//
// THE THREE VALUES ARE A LADDER, and each rung is the owner policy of 2026-08-23 in one word:
//   "off"        — the record exists and grants nothing. Distinct from ABSENT on purpose: absent is
//                  "the owner never said„[Zitat entfernt]“the owner said no", and a ledger that could not
//                  tell them apart would make a revocation look like a program nobody ever reached.
//   "green-only" — an ordinary clean/green in-program land is the owning MAIN's to make. This is the
//                  rung that ends the routine `review-ready` attention for a clean land.
//   "guarded"    — additionally: a lane sitting on an agent-RESOLVED conflict may be confirmed by
//                  that MAIN, with the server re-running the authoritative verification FRESH on the
//                  resolved candidate and landing only on ok:true. Conflict inside the confirmed
//                  scope is MAIN work; `conflicted:true` alone never blocks promotion.
type PromotionSelfLand = "off" | "green-only" | "guarded";
interface PromotionPolicy { v: 1; selfLand: PromotionSelfLand; confirmedAt: number }
const PROMOTION_SELF_LAND: PromotionSelfLand[] = ["off", "green-only", "guarded"];
// The load-time reader, in loadTaskSpawn's exact discipline and for the same reason: this record is
// a PERMISSION, so its degradation direction is the whole design. Anything that is not exactly a
// well-formed v1 record — unknown key, wrong version, unknown value, missing or absurd stamp —
// loads as ABSENT, i.e. owner-only. There is no field-wise repair here (unlike a spawn choice,
// where a half-valid row still names a real adapter): half a permission is not a weaker
// permission, it is a different one, and the only safe reading of a record nobody can parse is
// "the owner granted nothing".
const loadPromotion = (value: unknown): PromotionPolicy | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "selfLand", "confirmedAt"].includes(k))) return undefined;
  if (r.v !== 1) return undefined;
  if (typeof r.selfLand !== "string" || !PROMOTION_SELF_LAND.includes(r.selfLand as PromotionSelfLand)) return undefined;
  if (typeof r.confirmedAt !== "number" || !Number.isFinite(r.confirmedAt) || r.confirmedAt <= 0) return undefined;
  return { v: 1, selfLand: r.selfLand as PromotionSelfLand, confirmedAt: r.confirmedAt };
};

// THE WISH THAT A PROPOSAL MAY CARRY, and it is deliberately NOT a `PromotionPolicy`: it has no
// `confirmedAt`, because nothing here is dated — a wish is not an act, and a stamp on it would be
// a permission wearing the shape of one. It is the one record in this file a SESSION may write,
// and it is safe to let one write it for exactly one reason: NOTHING reads it but the confirm
// transition. The land route reads `promotion` and only `promotion`, so a program carrying a wish
// and no policy is byte-for-byte an unpromoted program.
//
// Its lifetime is one transition. `POST /api/programs/:id/confirm` consumes it — grants the rung
// as `promotion` with a SERVER stamp, then deletes the wish — so a wish never coexists with the
// program state (`active`) in which a MAIN could spend anything. That is why there is no rule
// anywhere else refusing to read it: there is no row where reading it could mean something.
interface PromotionRequest { v: 1; selfLand: PromotionSelfLand }
// loadPromotion's discipline, one record over, and for a sharper version of its reason: this one
// arrives FROM A SESSION. Anything that is not exactly `{v:1, selfLand}` with a known rung loads
// as ABSENT — no field-wise repair, no nearest-known-value — so a wish nobody can parse asks for
// nothing rather than for the rung a repair would have guessed. `confirmedAt` is refused here as
// an unknown key on purpose: a caller that could send one would be dating the owner's decision
// before the owner has made it.
const loadPromotionRequest = (value: unknown): PromotionRequest | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "selfLand"].includes(k))) return undefined;
  if (r.v !== 1) return undefined;
  if (typeof r.selfLand !== "string" || !PROMOTION_SELF_LAND.includes(r.selfLand as PromotionSelfLand)) return undefined;
  return { v: 1, selfLand: r.selfLand as PromotionSelfLand };
};

// CLOSED, VERSIONED, DEFAULT-ABSENT — the same three properties `PromotionPolicy` has, for the same
// reason: a v2 shape must never be readable as a v1 environment, and an unknown `kind` must never
// degrade to its nearest known one. `confirmedAt` is stamped server-side, because a wire value
// there would let a caller date the owner's decision.
//
// THERE IS EXACTLY ONE KIND TODAY, and it is not a category slot waiting to be filled.
//   "game-maker" — the owner has said, of THIS program, that implementation, launch, actual
//                  control, perception, repair and replay are one causally coupled product act.
//                  The consequence is a different founding text and a narrower machine (a
//                  dedicated linked worktree of a target repository), NOT a different lifecycle,
//                  a new role, a new subsystem or a second authority. Absence is the Standard MAIN.
type ProgramProfileKind = "game-maker";
interface ProgramProfile { v: 1; kind: ProgramProfileKind; confirmedAt: number }
const PROGRAM_PROFILE_KINDS: ProgramProfileKind[] = ["game-maker"];
// loadPromotion's discipline, one record over. A profile that cannot be parsed loads as ABSENT,
// i.e. as the Standard MAIN — never field-wise repaired, and never allowed to take the Program down
// with it: the owner's confirmed intent is worth more than a preference nobody can read, so an
// unreadable profile costs the record and nothing else.
const loadProgramProfile = (value: unknown): ProgramProfile | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "kind", "confirmedAt"].includes(k))) return undefined;
  if (r.v !== 1) return undefined;
  if (typeof r.kind !== "string" || !PROGRAM_PROFILE_KINDS.includes(r.kind as ProgramProfileKind)) return undefined;
  if (typeof r.confirmedAt !== "number" || !Number.isFinite(r.confirmedAt) || r.confirmedAt <= 0) return undefined;
  return { v: 1, kind: r.kind as ProgramProfileKind, confirmedAt: r.confirmedAt };
};

// === THE PROGRAM RELEASE POLICY (Schnitt 3, docs/messungen/2026-09-13-queue-pipeline-system-entwurf.md §5)
// WHICH pending rows of this program the tick may start without a per-row release: `card-valid` — a
// row whose card carries a done sentence, a verify path and files the tree backs, filed by the owner
// or the program's MAIN (start-plan.ts#releaseVerdict); `all` — every pending row. `manual` is
// stored when the owner said so; ABSENT means the same behaviour and that nobody said anything.
// loadProgramDispatch's four properties: CLOSED, VERSIONED, DEFAULT-ABSENT, `confirmedAt` stamped
// server-side. It widens what starts UNATTENDED, so anything but a well-formed v1 record loads as
// ABSENT — manual — never as a guess at the looser policy.
const PROGRAM_RELEASE_POLICIES = ["manual", "card-valid", "all"] as const;
type ProgramReleasePolicy = typeof PROGRAM_RELEASE_POLICIES[number];
interface ProgramRelease { v: 1; policy: ProgramReleasePolicy; confirmedAt: number }
const loadProgramRelease = (value: unknown): ProgramRelease | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "policy", "confirmedAt"].includes(k))) return undefined;
  if (r.v !== 1) return undefined;
  if (typeof r.policy !== "string" || !PROGRAM_RELEASE_POLICIES.includes(r.policy as ProgramReleasePolicy)) return undefined;
  if (typeof r.confirmedAt !== "number" || !Number.isFinite(r.confirmedAt) || r.confirmedAt <= 0) return undefined;
  return { v: 1, policy: r.policy as ProgramReleasePolicy, confirmedAt: r.confirmedAt };
};

// === THE PROGRAM-SCOPED DISPATCH RECORD ====================================================
// Closed, versioned records with a server-stamped date. v1 `on` is the legacy master bypass;
// v2 `on` controls this program and `bypassMaster` is the separate bypass. An invalid record loads
// as absent, never as a partial setting.
//
// `maxLanes` IS A CEILING THE OWNER LOWERS, NEVER RAISES. The tick reads it through a Math.min
// against FLEET_DISPATCH_MAX_LANES_PER_PROGRAM (server.ts#programDispatchCap), so a number typed
// here can only ever narrow the machine-wide budget. That is why the legal range below is generous
// and not itself a safety property: the safety property is the min, and a number above the env cap
// is legal, stored and simply inert.
const PROGRAM_DISPATCH_MAX_LANES_MAX = 16;
type ProgramDispatch =
  | { v: 1; on: boolean; maxLanes: number; confirmedAt: number }
  | { v: 2; on: boolean; bypassMaster: boolean; maxLanes: number; confirmedAt: number };
const loadProgramDispatch = (value: unknown): ProgramDispatch | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value as Record<string, unknown>;
  if (r.v === 1) {
    if (Object.keys(r).some((k) => !["v", "on", "maxLanes", "confirmedAt"].includes(k))) return undefined;
  } else if (r.v === 2) {
    if (Object.keys(r).some((k) => !["v", "on", "bypassMaster", "maxLanes", "confirmedAt"].includes(k))) return undefined;
    if (typeof r.bypassMaster !== "boolean") return undefined;
  } else return undefined;
  if (typeof r.on !== "boolean") return undefined;
  if (typeof r.maxLanes !== "number" || !Number.isInteger(r.maxLanes)
    || r.maxLanes < 1 || r.maxLanes > PROGRAM_DISPATCH_MAX_LANES_MAX) return undefined;
  if (typeof r.confirmedAt !== "number" || !Number.isFinite(r.confirmedAt) || r.confirmedAt <= 0) return undefined;
  return r.v === 1
    ? { v: 1, on: r.on, maxLanes: r.maxLanes, confirmedAt: r.confirmedAt }
    : { v: 2, on: r.on, bypassMaster: r.bypassMaster as boolean, maxLanes: r.maxLanes, confirmedAt: r.confirmedAt };
};

// CLOSED, VERSIONED, DEFAULT-DENY — loadPromotion's discipline for a record that is a HISTORY
// rather than a permission, and the degradation direction is the same for the same reason: a
// lineage nobody can parse is not a shorter lineage, it is no lineage, and the execution view then
// says "not reconstructible" instead of rendering half a history as the whole one. Unlike the
// promotion, an unreadable record is REPORTED (one audit row, one log line), because silently
// losing a history is exactly the failure this record exists to end.
//
// `via` names how an entry CAME to hold authority, `endedBy` how the holding ENDED. The first close
// wins and is never overwritten: a MAIN whose pane was torn down keeps `retire` with the observed
// time even when a later bootstrap rebinds over the stale binding — that rebound is on the NEW
// entry's `via`. `endedBy:"rebound"` on an entry therefore means precisely "its death was never
// observed; the binding was found stale at rebind time". `replaced` is the one exit without a
// successor: a bootstrap over a stale binding dropped it with its founding marker and then failed,
// so the Program stands active and unbound. `attach` is the owner binding an active Program to a MAIN
// that is ALREADY RUNNING for other Programs of its project (bootstrap-main with `slot`): one MAIN per
// project, n Programs — the entry starts there, no session was founded for it.
type ProgramLineageVia = "bootstrap" | "rebound" | "succeed" | "backfill-unknown" | "attach";
type ProgramLineageEndedBy = "rebound" | "succeed" | "retire" | "replaced";
interface ProgramLineageEntry {
  slot: number; openedAt: number; sessionId: string | null; boundAt: number;
  via: ProgramLineageVia; endedAt: number | null; endedBy: ProgramLineageEndedBy | null;
}
interface ProgramLineage { v: 1; entries: ProgramLineageEntry[]; dropped: number }
// the oldest entries fall off first and are COUNTED, so a capped record still says how much of the
// history it no longer carries
const PROGRAM_LINEAGE_MAX = 50;
const PROGRAM_LINEAGE_VIA: ProgramLineageVia[] = ["bootstrap", "rebound", "succeed", "backfill-unknown", "attach"];
const PROGRAM_LINEAGE_ENDED_BY: ProgramLineageEndedBy[] = ["rebound", "succeed", "retire", "replaced"];
const PROGRAM_LINEAGE_ENTRY_KEYS = ["slot", "openedAt", "sessionId", "boundAt", "via", "endedAt", "endedBy"];
type ProgramLineageRead = { ok: true; lineage: ProgramLineage } | { ok: false; error: string };
const loadProgramLineageEntry = (value: unknown, index: number): ProgramLineageEntry | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `entry ${index} must be an object`;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !PROGRAM_LINEAGE_ENTRY_KEYS.includes(k))
    || Object.keys(r).length !== PROGRAM_LINEAGE_ENTRY_KEYS.length)
    return `entry ${index} must contain exactly ${PROGRAM_LINEAGE_ENTRY_KEYS.join(", ")}`;
  if (!Number.isInteger(r.slot) || (r.slot as number) < 1 || (r.slot as number) > MAX_SLOTS)
    return `entry ${index} slot must be an integer in 1..${MAX_SLOTS}`;
  if (typeof r.openedAt !== "number" || !Number.isFinite(r.openedAt) || r.openedAt <= 0)
    return `entry ${index} openedAt must be a positive number`;
  if (r.sessionId !== null && typeof r.sessionId !== "string") return `entry ${index} sessionId must be a string or null`;
  if (typeof r.boundAt !== "number" || !Number.isFinite(r.boundAt) || r.boundAt <= 0)
    return `entry ${index} boundAt must be a positive number`;
  if (typeof r.via !== "string" || !PROGRAM_LINEAGE_VIA.includes(r.via as ProgramLineageVia))
    return `entry ${index} via must be one of ${PROGRAM_LINEAGE_VIA.join(", ")}`;
  if (r.endedAt !== null && (typeof r.endedAt !== "number" || !Number.isFinite(r.endedAt) || r.endedAt <= 0))
    return `entry ${index} endedAt must be a positive number or null`;
  if (r.endedBy !== null && (typeof r.endedBy !== "string"
    || !PROGRAM_LINEAGE_ENDED_BY.includes(r.endedBy as ProgramLineageEndedBy)))
    return `entry ${index} endedBy must be one of ${PROGRAM_LINEAGE_ENDED_BY.join(", ")} or null`;
  if ((r.endedAt === null) !== (r.endedBy === null)) return `entry ${index} endedAt and endedBy must be null together`;
  return { slot: r.slot as number, openedAt: r.openedAt, sessionId: r.sessionId as string | null,
    boundAt: r.boundAt, via: r.via as ProgramLineageVia, endedAt: r.endedAt as number | null,
    endedBy: r.endedBy as ProgramLineageEndedBy | null };
};
const loadProgramLineage = (value: unknown): ProgramLineageRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "entries", "dropped"].includes(k)) || Object.keys(r).length !== 3)
    return { ok: false, error: "must contain exactly v, entries, dropped" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (!Array.isArray(r.entries)) return { ok: false, error: "entries must be an array" };
  if (r.entries.length > PROGRAM_LINEAGE_MAX)
    return { ok: false, error: `entries must hold at most ${PROGRAM_LINEAGE_MAX} rows` };
  if (!Number.isInteger(r.dropped) || (r.dropped as number) < 0)
    return { ok: false, error: "dropped must be a non-negative integer" };
  const entries: ProgramLineageEntry[] = [];
  for (const [index, raw] of r.entries.entries()) {
    const entry = loadProgramLineageEntry(raw, index);
    if (typeof entry === "string") return { ok: false, error: entry };
    // append-only with close-before-append: only the newest holding can still be open
    if (entry.endedAt === null && index !== r.entries.length - 1)
      return { ok: false, error: `entry ${index} is open but is not the newest entry` };
    entries.push(entry);
  }
  return { ok: true, lineage: { v: 1, entries, dropped: r.dropped as number } };
};

// THE PROGRAM INBOX — durable, pull-based, bound to the Program and to nothing shorter-lived.
// An entry is a POINTER to a row that already exists (attention, fleet-report, audit ledger); it
// copies no text. It names NO receiver: whoever is the bound MAIN of this Program at read time
// reads it (boundProgramForMain), and a succession changes nothing here. `readBy` is a RECEIPT
// of who read it — never a key, never a filter.
// `ambient-land` (ACP-17) is the only kind whose SUBJECT is not a fleet row: it points at a commit
// on the integration branch, and the record it joins to is the server-written land note at that
// commit. It is minted when — and only when — a land moved main past a Program's own self-land door
// with an owner token that did not come from the board (LandActor.bypassed), which is a fact about
// the Program and not about whoever held the pane at the time. That is why it belongs here rather
// than in a FleetEvent: a succession retires the events, and this must outlive it.
// `text-proposal` points at a ProgramTextProposal of the SAME Program by its id: the owner confirmed
// or rejected what the MAIN proposed, and the reason (if any) rides on the proposal itself.
// `owner-input` points at a row of the owner-input ledger by its id: words the owner typed straight
// into the pane of one of this Program's lanes, harvested from that lane's transcript.
// `compaction` points at a row of the compaction ledger by its id: Claude compacted the context of one of
// this Program's lanes, or of its MAIN (server.ts#noteCompaction) — when, and how much before and after.
type ProgramInboxKind = "attention-answer" | "fleet-report" | "audit-red" | "ambient-land" | "card-verdict"
  | "text-proposal" | "owner-input" | "compaction";
interface ProgramInboxEntry {
  id: string;                       // 24 hex, minted by appendProgramInbox
  kind: ProgramInboxKind;
  at: number;                       // when the entry was written
  ref: string;                      // attention id | fleet-report id | String(audit row `at`) | landed sha
  readBy: { slot: number; openedAt: number; sessionId: string | null } | null;
  readAt: number | null;            // null exactly when readBy is null
}
interface ProgramInbox { v: 1; entries: ProgramInboxEntry[]; dropped: number }
// the cap is on the RECORD, so a hand-written file cannot make a Program carry an unbounded
// history either; past it appendProgramInbox drops and COUNTS, exactly like the lineage
const PROGRAM_INBOX_MAX = 100;
const PROGRAM_INBOX_KINDS: ProgramInboxKind[] = ["attention-answer", "fleet-report", "audit-red", "ambient-land", "card-verdict",
  "text-proposal", "owner-input", "compaction"];
const PROGRAM_INBOX_ENTRY_KEYS = ["id", "kind", "at", "ref", "readBy", "readAt"];
const PROGRAM_INBOX_REF_MAX = 200;
type ProgramInboxRead = { ok: true; inbox: ProgramInbox } | { ok: false; error: string };
const loadProgramInboxEntry = (value: unknown, index: number): ProgramInboxEntry | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `entry ${index} must be an object`;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !PROGRAM_INBOX_ENTRY_KEYS.includes(k))
    || Object.keys(r).length !== PROGRAM_INBOX_ENTRY_KEYS.length)
    return `entry ${index} must contain exactly ${PROGRAM_INBOX_ENTRY_KEYS.join(", ")}`;
  if (typeof r.id !== "string" || !/^[0-9a-f]{24}$/.test(r.id))
    return `entry ${index} id must be 24 hex characters`;
  if (typeof r.kind !== "string" || !PROGRAM_INBOX_KINDS.includes(r.kind as ProgramInboxKind))
    return `entry ${index} kind must be one of ${PROGRAM_INBOX_KINDS.join(", ")}`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return `entry ${index} at must be a positive number`;
  if (typeof r.ref !== "string" || r.ref === "" || r.ref.length > PROGRAM_INBOX_REF_MAX)
    return `entry ${index} ref must be a non-empty string of at most ${PROGRAM_INBOX_REF_MAX} chars`;
  if (r.readBy !== null) {
    if (!r.readBy || typeof r.readBy !== "object" || Array.isArray(r.readBy))
      return `entry ${index} readBy must be an object or null`;
    const by = r.readBy as Record<string, unknown>;
    if (Object.keys(by).some((k) => !["slot", "openedAt", "sessionId"].includes(k))
      || Object.keys(by).length !== 3)
      return `entry ${index} readBy must contain exactly slot, openedAt, sessionId`;
    if (!Number.isInteger(by.slot) || (by.slot as number) < 1 || (by.slot as number) > MAX_SLOTS)
      return `entry ${index} readBy slot must be an integer in 1..${MAX_SLOTS}`;
    if (typeof by.openedAt !== "number" || !Number.isFinite(by.openedAt) || by.openedAt <= 0)
      return `entry ${index} readBy openedAt must be a positive number`;
    if (by.sessionId !== null && typeof by.sessionId !== "string")
      return `entry ${index} readBy sessionId must be a string or null`;
  }
  if (r.readAt !== null && (typeof r.readAt !== "number" || !Number.isFinite(r.readAt) || r.readAt <= 0))
    return `entry ${index} readAt must be a positive number or null`;
  // the receipt is ONE fact in two fields: half a receipt names a reader without a time or a time
  // without a reader, and either half alone would let "unread" and "read" be told apart wrongly
  if ((r.readBy === null) !== (r.readAt === null))
    return `entry ${index} readBy and readAt must be null together`;
  const by = r.readBy as { slot: number; openedAt: number; sessionId: string | null } | null;
  return { id: r.id, kind: r.kind as ProgramInboxKind, at: r.at, ref: r.ref,
    readBy: by === null ? null : { slot: by.slot, openedAt: by.openedAt, sessionId: by.sessionId },
    readAt: r.readAt as number | null };
};
// CLOSED, VERSIONED, DEFAULT-ABSENT, in loadProgramLineage's discipline and for its reason: an
// inbox nobody can parse is not a shorter inbox, it is no inbox, and the caller REPORTS that
// (one audit row, one log line) instead of repairing it field by field. A repair would turn
// "these pointers were lost" into "there were never any", which is the one answer this record
// may never give.
const loadProgramInbox = (value: unknown): ProgramInboxRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "entries", "dropped"].includes(k)) || Object.keys(r).length !== 3)
    return { ok: false, error: "must contain exactly v, entries, dropped" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (!Array.isArray(r.entries)) return { ok: false, error: "entries must be an array" };
  if (r.entries.length > PROGRAM_INBOX_MAX)
    return { ok: false, error: `entries must hold at most ${PROGRAM_INBOX_MAX} rows` };
  if (!Number.isInteger(r.dropped) || (r.dropped as number) < 0)
    return { ok: false, error: "dropped must be a non-negative integer" };
  const entries: ProgramInboxEntry[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of r.entries.entries()) {
    const entry = loadProgramInboxEntry(raw, index);
    if (typeof entry === "string") return { ok: false, error: entry };
    // the id is the ADDRESS the read route resolves; two rows under one address make
    // POST /api/self/inbox/:id/read a coin toss, so a duplicate is a broken record, not a dup
    if (ids.has(entry.id)) return { ok: false, error: `entry ${index} repeats id ${entry.id}` };
    ids.add(entry.id);
    entries.push(entry);
  }
  return { ok: true, inbox: { v: 1, entries, dropped: r.dropped as number } };
};

// === THE ADDRESSED MESSAGE RAIL (ACP-18) ========================================================
// WHAT THE PROGRAM INBOX STRUCTURALLY CANNOT BE. An inbox entry is a POINTER owned by ONE Program,
// naming no sender and carrying no body (PROGRAM_INBOX_ENTRY_KEYS, and the I1 pin that keeps a
// receiver key off it). This record is the other half: a free, ADDRESSED message between two
// principals, with a sender, a body and a reply edge. It is a fleet-level record rather than a
// Program field for exactly the reason the inbox IS one — an inbox belongs to a single Program,
// and a message has two ends that are not the same principal.
//
// THE ADDRESS IS NEVER A SLOT NUMBER, and that single choice is what makes the two hard properties
// hold at once: a slot is recycled, a Program id and a role binding are not. VISIBILITY is decided
// by the ADDRESS — so the successor of a retired occupant resolves to the same address and reads
// the same message under the same id. The READ RECEIPT is decided by the OCCUPANT TRIPLE — so the
// record still says exactly who read it, and a later occupant never overwrites that. Two different
// questions; a slot-keyed record answers both with one wrong answer.
type MessageRole = "supervisor" | "orchestrator" | "controller" | "owner" | (string & {});
// `controller` is carried DELIBERATELY as a well-formed but unresolvable address. The Controller is
// Scope and holds no binding (docs/controller.md), so naming it here is how the dead end is
// DOCUMENTED rather than invented: the loader accepts the address, the resolver refuses it by name,
// and a later owner-promoted binding is a resolver change instead of a record migration. A MAIN
// that wants to reach the Controller today addresses the Program the Controller is MAIN of.
const MESSAGE_ROLES: MessageRole[] = [ "orchestrator", "controller", "owner"];
// `remote`: ein Sitz einer ANDEREN Fleet (FERNPOST, server/nachbarn.ts) — `fleet` ist der Name, unter dem diese Fleet den Nachbarn in ihrer
// lokalen Bindung führt, `slot` sein Sitz dort. Ohne openedAt: wer in dem Slot sitzt, weiß nur die andere Fleet.
type MessageAddress = { kind: "program"; id: string } | { kind: "role"; role: MessageRole } | { kind: "session"; slot: number; openedAt: number } | { kind: "lane"; slot: number; openedAt: number } | { kind: "remote"; fleet: string; slot: number };
const NACHBAR_NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
// CLOSED BY KIND, with exactly one member today. An unknown kind is a named refusal rather than a
// tolerated extra — but the honest limit of what that buys: it keeps TODAY's text records stably
// readable, and it does NOT prove a second payload type will land without migration. Only the
// second type could prove that; this is the door left unlocked for it, not the walk through it.
type MessagePayload = { kind: "text"; text: string };
const MESSAGE_PAYLOAD_KINDS = ["text"];
const MESSAGE_IDEMPOTENCY_KEY_MAX = 200;
const MESSAGE_ENTRY_KEYS = ["id", "from", "to", "at", "payload", "idempotencyKey", "replyTo", "readBy", "readAt"];
// DIE ZWEI SCHLÜSSEL, DIE FEHLEN DÜRFEN. `personal` (nur true) markiert den Text als persönlich
// (server/datengrenze.ts). `delivery` (server/postfach-befund.ts#PostfachHindernis) steht am Eintrag,
// solange die Nachricht NICHT zugestellt ist, und verschwindet mit dem Tippen; eine Zeile ohne ihn
// behauptet keine Ankunft — das tut nur die Quittung `readBy`. Ein Record von vor dem 28.10. hat
// keinen der beiden und lädt unverändert.
const MESSAGE_ENTRY_OPTIONAL_KEYS = ["personal", "delivery"];
interface Message {
  id: string;                       // 24 hex, minted by appendMessage
  from: MessageAddress;             // DERIVED from the sender's binding or owner credential, never from a body
  to: MessageAddress;
  at: number;
  payload: MessagePayload;
  idempotencyKey: string;           // scoped to (from, to, payload) WITHIN the retention below
  replyTo: string | null;           // the answer edge — a field, never a convention
  readBy: { slot: number; openedAt: number; sessionId: string | null } | null;
  readAt: number | null;            // null exactly when readBy is null
  personal?: true;                  // the sender marked the text personal: it is delivered to no seat that may not carry personal text (server/datengrenze.ts#traegtPersoenliches)
  delivery?: PostfachHindernis;     // absent = no obstacle known; present = not delivered, and why
}
interface Messages { v: 1; entries: Message[]; dropped: number }
// The cap is on the RECORD, like PROGRAM_INBOX_MAX and for its reason: a hand-written file cannot
// make the fleet carry an unbounded history either. It is ALSO the boundary of the idempotency
// promise — see appendMessage: dedupe reads the live entries, so a key whose message has been
// evicted can mint again. That is a named limit, not exactly-once.
const MESSAGES_MAX = 200;
type MessagesRead = { ok: true; messages: Messages } | { ok: false; error: string };

const loadMessageAddress = (value: unknown, what: string, legacy = false): MessageAddress | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `${what} must be an object`;
  const r = value as Record<string, unknown>;
  if (r.kind === "program") {
    if (Object.keys(r).some((k) => !["kind", "id"].includes(k)) || Object.keys(r).length !== 2)
      return `${what} must contain exactly kind, id`;
    if (typeof r.id !== "string" || !/^[0-9a-f]{24}$/.test(r.id))
      return `${what} id must be 24 hex characters`;
    return { kind: "program", id: r.id };
  }
  if (r.kind === "role") {
    if (Object.keys(r).some((k) => !["kind", "role"].includes(k)) || Object.keys(r).length !== 2)
      return `${what} must contain exactly kind, role`;
    // DIE ADRESSE EINER GEBILDETEN ROLLE (Richtung Schritt 5): eine Kennung wie ihr Rollenstein trägt sie; die Auflösung
    // (server.ts#resolveMessageAddress) entscheidet, ob eine Rolle hier lebt — der Lader hält nur die Form stabil lesbar.
    // „supervisor“ ist ausgemustert, hat aber die Form einer Kennung: neu adressierbar ist es nicht, es liest sich nur als Altbestand (legacy).
    if (typeof r.role !== "string" || !(MESSAGE_ROLES.includes(r.role as MessageRole) || (r.role !== "supervisor" && /^[a-z][a-z0-9-]{0,79}$/.test(r.role)) || (legacy && r.role === "supervisor")))
      return `${what} role must be one of ${MESSAGE_ROLES.join(", ")} or a formed role id of lowercase letters, digits and dashes`;
    return { kind: "role", role: r.role as MessageRole };
  }
  if (r.kind === "session" || r.kind === "lane") {
    if (Object.keys(r).some((k) => !["kind", "slot", "openedAt"].includes(k)) || Object.keys(r).length !== 3)
      return `${what} ${r.kind} must contain exactly kind, slot, openedAt`;
    if (typeof r.slot !== "number" || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > MAX_SLOTS)
      return `${what} ${r.kind} slot must be an integer in 1..${MAX_SLOTS}`;
    if (typeof r.openedAt !== "number" || !Number.isFinite(r.openedAt) || r.openedAt <= 0)
      return `${what} ${r.kind} openedAt must be a positive number`;
    return { kind: r.kind, slot: r.slot, openedAt: r.openedAt };
  }
  if (r.kind === "remote") {
    if (Object.keys(r).some((k) => !["kind", "fleet", "slot"].includes(k)) || Object.keys(r).length !== 3)
      return `${what} remote must contain exactly kind, fleet, slot`;
    if (typeof r.fleet !== "string" || !NACHBAR_NAME_RE.test(r.fleet))
      return `${what} remote fleet must be a neighbour name (lowercase letters, digits, dashes; at most 32 chars)`;
    if (typeof r.slot !== "number" || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > MAX_SLOTS)
      return `${what} remote slot must be an integer in 1..${MAX_SLOTS}`;
    return { kind: "remote", fleet: r.fleet, slot: r.slot };
  }
  return `${what} kind must be one of program, role, session, lane, remote`;
};

const loadMessagePayload = (value: unknown, what: string): MessagePayload | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `${what} must be an object`;
  const r = value as Record<string, unknown>;
  if (r.kind !== "text") return `${what} kind must be one of ${MESSAGE_PAYLOAD_KINDS.join(", ")}`;
  if (Object.keys(r).some((k) => !["kind", "text"].includes(k)) || Object.keys(r).length !== 2)
    return `${what} must contain exactly kind, text`;
  if (typeof r.text !== "string" || r.text.trim() === "" || r.text.length > MAX_MESSAGE_TEXT)
    return `${what} text must be a non-empty string of at most ${MAX_MESSAGE_TEXT} chars`;
  return { kind: "text", text: r.text };
};

// DIE SPERRE AM EINTRAG, gelesen mit denselben geschlossenen Regeln wie alles andere im Record: ein
// unbekanntes Tor oder ein fehlender Satz ist ein kaputter Eintrag, kein unbekannter Grund. Die
// Grenze ist die des Satzes selbst (server/postfach-befund.ts#POSTFACH_REASON_MAX): was dort gekürzt
// wird, kann hier nie abgelehnt werden.
const loadPostfachHindernis = (value: unknown, what: string): PostfachHindernis | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `${what} must be an object`;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["state", "gate", "tor", "slot", "at", "reason"].includes(k))
    || Object.keys(r).length !== 6)
    return `${what} must contain exactly state, gate, tor, slot, at, reason`;
  if (r.state !== "not-delivered") return `${what} state must be not-delivered`;
  if (!POSTFACH_GATES.includes(r.gate as PostfachGate))
    return `${what} gate must be one of ${POSTFACH_GATES.join(", ")}`;
  if (!POSTFACH_TORE.includes(r.tor as PostfachTor))
    return `${what} tor must be one of ${POSTFACH_TORE.join(", ")}`;
  if (typeof r.slot !== "number" || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > MAX_SLOTS)
    return `${what} slot must be an integer in 1..${MAX_SLOTS}`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return `${what} at must be a positive number`;
  if (typeof r.reason !== "string" || r.reason === "" || r.reason.length > POSTFACH_REASON_MAX)
    return `${what} reason must be a non-empty string of at most ${POSTFACH_REASON_MAX} chars`;
  return { state: "not-delivered", gate: r.gate as PostfachGate, tor: r.tor as PostfachTor,
    slot: r.slot, at: r.at, reason: r.reason };
};

const loadMessageEntry = (value: unknown, index: number): Message | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `entry ${index} must be an object`;
  const r = value as Record<string, unknown>;
  // `personal` and `delivery` are the two optional keys: absent on a message without a mark or an obstacle, so a record
  // written before either stays valid
  const keys = Object.keys(r);
  if (keys.some((k) => !MESSAGE_ENTRY_KEYS.includes(k) && !MESSAGE_ENTRY_OPTIONAL_KEYS.includes(k))
    || MESSAGE_ENTRY_KEYS.some((k) => !keys.includes(k)))
    return `entry ${index} must contain exactly ${MESSAGE_ENTRY_KEYS.join(", ")} (and optionally ${MESSAGE_ENTRY_OPTIONAL_KEYS.join(", ")}: personal only when the sender marked the text, delivery only when the message is not delivered)`;
  if (r.personal !== undefined && r.personal !== true) return `entry ${index} personal must be true or absent`;
  if (typeof r.id !== "string" || !/^[0-9a-f]{24}$/.test(r.id))
    return `entry ${index} id must be 24 hex characters`;
  const from = loadMessageAddress(r.from, `entry ${index} from`, true);
  if (typeof from === "string") return from;
  const to = loadMessageAddress(r.to, `entry ${index} to`, true);
  if (typeof to === "string") return to;
  if (to.kind === "role" && to.role === "owner") return `entry ${index} to: owner is sender-only, never a message destination`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return `entry ${index} at must be a positive number`;
  const payload = loadMessagePayload(r.payload, `entry ${index} payload`);
  if (typeof payload === "string") return payload;
  if (typeof r.idempotencyKey !== "string" || r.idempotencyKey === ""
    || r.idempotencyKey.length > MESSAGE_IDEMPOTENCY_KEY_MAX)
    return `entry ${index} idempotencyKey must be a non-empty string of at most ${MESSAGE_IDEMPOTENCY_KEY_MAX} chars`;
  if (r.replyTo !== null && (typeof r.replyTo !== "string" || !/^[0-9a-f]{24}$/.test(r.replyTo)))
    return `entry ${index} replyTo must be 24 hex characters or null`;
  if (r.readBy !== null) {
    if (!r.readBy || typeof r.readBy !== "object" || Array.isArray(r.readBy))
      return `entry ${index} readBy must be an object or null`;
    const by = r.readBy as Record<string, unknown>;
    if (Object.keys(by).some((k) => !["slot", "openedAt", "sessionId"].includes(k))
      || Object.keys(by).length !== 3)
      return `entry ${index} readBy must contain exactly slot, openedAt, sessionId`;
    if (!Number.isInteger(by.slot) || (by.slot as number) < 1 || (by.slot as number) > MAX_SLOTS)
      return `entry ${index} readBy slot must be an integer in 1..${MAX_SLOTS}`;
    if (typeof by.openedAt !== "number" || !Number.isFinite(by.openedAt) || by.openedAt <= 0)
      return `entry ${index} readBy openedAt must be a positive number`;
    if (by.sessionId !== null && typeof by.sessionId !== "string")
      return `entry ${index} readBy sessionId must be a string or null`;
  }
  if (r.readAt !== null && (typeof r.readAt !== "number" || !Number.isFinite(r.readAt) || r.readAt <= 0))
    return `entry ${index} readAt must be a positive number or null`;
  // the receipt is ONE fact in two fields, exactly as on the inbox entry and for its reason
  if ((r.readBy === null) !== (r.readAt === null))
    return `entry ${index} readBy and readAt must be null together`;
  const by = r.readBy as { slot: number; openedAt: number; sessionId: string | null } | null;
  const hindernis = r.delivery === undefined ? null : loadPostfachHindernis(r.delivery, `entry ${index} delivery`);
  if (typeof hindernis === "string") return hindernis;
  // ZWEI FAKTEN, DIE SICH AUSSCHLIESSEN: eine Quittung ist die Ankunft, eine Sperre ist ihr Fehlen.
  // Die Quittung gewinnt, und die Sperre fällt still weg: loadMessages ist alles-oder-nichts, ein
  // abgelehnter Eintrag wäre das ganze Postfach nach dem nächsten Neustart, und die Nachricht ist
  // gelesen — der Grund, der sie festhielt, gilt nicht mehr. (Geschrieben wird so ein Paar nicht mehr:
  // stampMessageRead räumt die Sperre; der Loader schützt Records, die vorher so gespeichert wurden.)
  return { id: r.id, from, to, at: r.at, payload, idempotencyKey: r.idempotencyKey,
    replyTo: r.replyTo as string | null,
    readBy: by === null ? null : { slot: by.slot, openedAt: by.openedAt, sessionId: by.sessionId },
    readAt: r.readAt as number | null,
    ...(r.personal === true ? { personal: true as const } : {}),
    ...(hindernis && r.readBy === null ? { delivery: hindernis } : {}) };
};

// CLOSED, VERSIONED, DEFAULT-ABSENT, in loadProgramInbox's discipline and for its reason: a record
// nobody can parse is not a shorter record, it is no record, and the caller REPORTS that instead of
// repairing it row by row. A repair would turn "these messages were lost" into "there were never
// any", which is the one answer a message rail may never give.
const loadMessages = (value: unknown): MessagesRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "entries", "dropped"].includes(k)) || Object.keys(r).length !== 3)
    return { ok: false, error: "must contain exactly v, entries, dropped" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (!Array.isArray(r.entries)) return { ok: false, error: "entries must be an array" };
  if (r.entries.length > MESSAGES_MAX)
    return { ok: false, error: `entries must hold at most ${MESSAGES_MAX} rows` };
  if (!Number.isInteger(r.dropped) || (r.dropped as number) < 0)
    return { ok: false, error: "dropped must be a non-negative integer" };
  const entries: Message[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of r.entries.entries()) {
    const entry = loadMessageEntry(raw, index);
    if (typeof entry === "string") return { ok: false, error: entry };
    // the id is the ADDRESS the read route and every replyTo resolve; two rows under one id make
    // both a coin toss, so a duplicate is a broken record rather than a duplicate message
    if (ids.has(entry.id)) return { ok: false, error: `entry ${index} repeats id ${entry.id}` };
    ids.add(entry.id);
    entries.push(entry);
  }
  return { ok: true, messages: { v: 1, entries, dropped: r.dropped as number } };
};

// --- THE PROGRAM HANDOVER RECORD (the seventh) --------------------------------------------------
// WHAT A RETIRING MAIN OWED, kept because nothing else keeps it. A succession kills the
// predecessor's slot, and that teardown deletes its autos and its watches outright and refuses its
// open attentions; the attention ROWS survive the refusal but are a pruned tail
// (ATTENTION_KEEP_TERMINAL), so even they are not a place a successor can come back to. Until
// 2026-09-08 the successor was handed a COUNT and a 200-character preview of each — which is how a
// decision whose condition sat in its last clause arrived without its condition, an attention
// arrived without the id that names it, and a watch arrived without the target that defines it.
//
// So the obligations are RETAINED as data, verbatim, with the id and the parameters a successor
// would need to re-register them, and the founding brief keeps only a preview that says where the
// full row is. Three properties this record deliberately does NOT have:
//   · it re-arms NOTHING. It is evidence, never a lease: an auto that fires again because a
//     session was handed over is a schedule nobody chose, and a re-armed watch would resubscribe a
//     successor to a subject it never picked. Re-registration is a deliberate act through the
//     ordinary doors, and the preview says so.
//   · it is not a queue and carries no receipt. Who read it is not a fact this record needs; the
//     inbox already answers that question for the things that ARE addressed to a Program.
//   · it holds ONE succession — the newest. A second succession replaces it, and the founding
//     brief says so in as many words, because a bound that is stated is a bound and a bound that is
//     silent is a loss. The route caps make one succession's worth naturally small: at most five
//     open attentions per requester, five watches and five autos per slot.
// And ONE thing it does since 2026-09-23: it tells an OPEN obligation from a SETTLED one. Until then
// every carried row stayed an obligation forever, so f170dc46 read 32 rows from 21 predecessors that
// no longer pointed at anything live, successors copied them into their notes as open work, and the
// cap below was five days from refusing the Program's succession outright. A settled row is not
// dropped — it moves to `settled` with WHEN and HOW the capture measured it settled.
type ProgramHandoverKind = "attention" | "watch" | "auto";
const PROGRAM_HANDOVER_KINDS: ProgramHandoverKind[] = ["attention", "watch", "auto"];
// (5 + 5 + 5) is ONE occupant's worth — the three route caps summed, stated as the sum so a raised
// route cap shows up here as an arithmetic mismatch. Times three because the record CARRIES
// FORWARD what the previous succession still owed (captureProgramHandover), so a chain of three
// fully-loaded handovers fits. Past that the succession REFUSES; OPEN rows never drop. The settled
// history is bounded by the same number and there the OLDEST falls: it is a record of what was
// already answered, and a succession refused over it would trade a live handover for a history.
const PROGRAM_HANDOVER_MAX = 3 * (5 + 5 + 5);
// HOW a carried row was measured settled — the capture's own test, named, never a verdict on the
// work: `watch-row-gone` = no row with the watch's id is left in watches[]; `audit-recorded` = that,
// AND a post-land-audits row covers the audit watch's mainAfter; `auto-row-gone` = no auto of that id.
type ProgramHandoverSettledHow = "watch-row-gone" | "audit-recorded" | "auto-row-gone";
const PROGRAM_HANDOVER_SETTLED_HOWS: ProgramHandoverSettledHow[] = ["watch-row-gone", "audit-recorded", "auto-row-gone"];
const PROGRAM_HANDOVER_TEXT_MAX = 10_000;   // the auto route's own text ceiling; attentions cap at 2000
const PROGRAM_HANDOVER_DETAIL_KEYS_MAX = 16;
// Wide enough that nothing a route can produce reaches it (the longest fields are a worktree path
// and TRANSITION_AWAITING_MAX = 500), because the capture no longer TRUNCATES to fit: a value that
// does not fit refuses the succession instead of arriving silently shortened.
const PROGRAM_HANDOVER_DETAIL_VALUE_MAX = 2000;
// The row's own reconstruction parameters, flat and scalar: `everySec`/`idleSec`/`runsLeft` for an
// auto, `kind`/`target`/`targetCwd`/`targetBranch` (or `repo`/`mainAfter`, or `deployId`, or
// `jobId`) for a watch, `kind`/`status`/`taskId`/`branch` for an attention. Flat and scalar on
// purpose: a nested bag would be a second schema nobody validates, and the successor reads these
// to TYPE a new request, not to replay an object.
type ProgramHandoverDetail = Record<string, string | number | boolean | null>;
interface ProgramHandoverObligation {
  kind: ProgramHandoverKind;
  id: string;      // the row's own id, verbatim — the address a human names it by
  at: number;      // raisedAt for an attention, created for a watch or an auto
  text: string;    // the attention's question or the auto's check-in, COMPLETE. "" for a watch.
  detail: ProgramHandoverDetail;
}
type ProgramHandoverSettled = ProgramHandoverObligation & { settled: { at: number; how: ProgramHandoverSettledHow } };
interface ProgramHandoverLost { id: string; kind: "clarification" | "fleet-event"; reason: string }
interface ProgramHandover {
  v: 1;
  at: number;
  from: { slot: number; openedAt: number; sessionId: string | null };
  to: { slot: number; openedAt: number };
  obligations: ProgramHandoverObligation[];
  // oldest first, at most PROGRAM_HANDOVER_MAX. A record written before 2026-09-23 has no key and
  // loads as [] — no row of it was ever measured settled.
  settled: ProgramHandoverSettled[];
  lost: ProgramHandoverLost[];
  dropped: number;
}
type ProgramHandoverRead = { ok: true; handover: ProgramHandover } | { ok: false; error: string };
const PROGRAM_HANDOVER_KEYS = ["v", "at", "from", "to", "obligations", "settled", "lost", "dropped"];
const PROGRAM_HANDOVER_LEGACY_KEYS = PROGRAM_HANDOVER_KEYS.filter((k) => k !== "settled" && k !== "lost");
const PROGRAM_HANDOVER_OBLIGATION_KEYS = ["kind", "id", "at", "text", "detail"];
const loadProgramHandoverDetail = (value: unknown, index: number): ProgramHandoverDetail | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `obligation ${index} detail must be an object`;
  const r = value as Record<string, unknown>;
  const keys = Object.keys(r);
  if (keys.length > PROGRAM_HANDOVER_DETAIL_KEYS_MAX)
    return `obligation ${index} detail must hold at most ${PROGRAM_HANDOVER_DETAIL_KEYS_MAX} keys`;
  const detail: ProgramHandoverDetail = {};
  for (const key of keys) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key))
      return `obligation ${index} detail key ${JSON.stringify(key.slice(0, 40))} is not a plain field name`;
    const v = r[key];
    if (v === null || typeof v === "boolean") { detail[key] = v; continue; }
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return `obligation ${index} detail ${key} must be a finite number`;
      detail[key] = v; continue;
    }
    if (typeof v !== "string" || v.length > PROGRAM_HANDOVER_DETAIL_VALUE_MAX)
      return `obligation ${index} detail ${key} must be a string of at most ${PROGRAM_HANDOVER_DETAIL_VALUE_MAX} chars, a finite number, a boolean or null`;
    detail[key] = v;
  }
  return detail;
};
const loadProgramHandoverObligation = (value: unknown, index: number): ProgramHandoverObligation | string => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return `obligation ${index} must be an object`;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !PROGRAM_HANDOVER_OBLIGATION_KEYS.includes(k))
    || Object.keys(r).length !== PROGRAM_HANDOVER_OBLIGATION_KEYS.length)
    return `obligation ${index} must contain exactly ${PROGRAM_HANDOVER_OBLIGATION_KEYS.join(", ")}`;
  if (typeof r.kind !== "string" || !PROGRAM_HANDOVER_KINDS.includes(r.kind as ProgramHandoverKind))
    return `obligation ${index} kind must be one of ${PROGRAM_HANDOVER_KINDS.join(", ")}`;
  if (typeof r.id !== "string" || !/^[0-9a-zA-Z_-]{1,64}$/.test(r.id))
    return `obligation ${index} id must be 1-64 id characters`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return `obligation ${index} at must be a positive number`;
  // "" IS a legal text and is the honest shape for a watch, which has no prose of its own. A loader
  // that demanded a non-empty string here would force an invented sentence onto exactly the kind
  // whose whole content is its parameters.
  if (typeof r.text !== "string" || r.text.length > PROGRAM_HANDOVER_TEXT_MAX)
    return `obligation ${index} text must be a string of at most ${PROGRAM_HANDOVER_TEXT_MAX} chars`;
  const detail = loadProgramHandoverDetail(r.detail, index);
  if (typeof detail === "string") return detail;
  return { kind: r.kind as ProgramHandoverKind, id: r.id, at: r.at, text: r.text, detail };
};
// CLOSED, VERSIONED, DEFAULT-ABSENT, in loadProgramInbox's discipline and for its reason: a
// handover nobody can parse is not a shorter handover, it is no handover, and the caller REPORTS
// that instead of repairing it field by field. Repairing would turn "these obligations were lost"
// into "there were none", which is the one answer this record may never give.
const loadProgramHandover = (value: unknown): ProgramHandoverRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  const legacy = !Object.prototype.hasOwnProperty.call(r, "settled");
  const hasLost = Object.prototype.hasOwnProperty.call(r, "lost");
  const want = legacy ? PROGRAM_HANDOVER_LEGACY_KEYS : hasLost ? PROGRAM_HANDOVER_KEYS : PROGRAM_HANDOVER_KEYS.filter((k) => k !== "lost");
  if (Object.keys(r).some((k) => !want.includes(k)) || Object.keys(r).length !== want.length)
    return { ok: false, error: `must contain exactly ${PROGRAM_HANDOVER_KEYS.join(", ")}` };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return { ok: false, error: "at must be a positive number" };
  const occupant = (raw: unknown, name: string, withSession: boolean): string | null => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return `${name} must be an object`;
    const o = raw as Record<string, unknown>;
    const want = withSession ? ["slot", "openedAt", "sessionId"] : ["slot", "openedAt"];
    if (Object.keys(o).some((k) => !want.includes(k)) || Object.keys(o).length !== want.length)
      return `${name} must contain exactly ${want.join(", ")}`;
    if (!Number.isInteger(o.slot) || (o.slot as number) < 1 || (o.slot as number) > MAX_SLOTS)
      return `${name} slot must be an integer in 1..${MAX_SLOTS}`;
    if (typeof o.openedAt !== "number" || !Number.isFinite(o.openedAt) || o.openedAt <= 0)
      return `${name} openedAt must be a positive number`;
    if (withSession && o.sessionId !== null && typeof o.sessionId !== "string")
      return `${name} sessionId must be a string or null`;
    return null;
  };
  const fromErr = occupant(r.from, "from", true);
  if (fromErr) return { ok: false, error: fromErr };
  const toErr = occupant(r.to, "to", false);
  if (toErr) return { ok: false, error: toErr };
  if (!Array.isArray(r.obligations)) return { ok: false, error: "obligations must be an array" };
  if (r.obligations.length > PROGRAM_HANDOVER_MAX)
    return { ok: false, error: `obligations must hold at most ${PROGRAM_HANDOVER_MAX} rows` };
  if (!Number.isInteger(r.dropped) || (r.dropped as number) < 0)
    return { ok: false, error: "dropped must be a non-negative integer" };
  const obligations: ProgramHandoverObligation[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of r.obligations.entries()) {
    const row = loadProgramHandoverObligation(raw, index);
    if (typeof row === "string") return { ok: false, error: row };
    // ids are unique per kind, never across kinds — an auto id is 8 hex and an attention id 24,
    // but nothing guarantees that forever, so the pair is what must not repeat
    const key = `${row.kind}/${row.id}`;
    if (seen.has(key)) return { ok: false, error: `obligation ${index} repeats ${key}` };
    seen.add(key);
    obligations.push(row);
  }
  const settled: ProgramHandoverSettled[] = [];
  if (!legacy) {
    if (!Array.isArray(r.settled)) return { ok: false, error: "settled must be an array" };
    if (r.settled.length > PROGRAM_HANDOVER_MAX)
      return { ok: false, error: `settled must hold at most ${PROGRAM_HANDOVER_MAX} rows` };
    for (const [index, raw] of r.settled.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: `settled ${index} must be an object` };
      const { settled: mark, ...rest } = raw as Record<string, unknown>;
      const row = loadProgramHandoverObligation(rest, index);
      if (typeof row === "string") return { ok: false, error: `settled ${row}` };
      if (!mark || typeof mark !== "object" || Array.isArray(mark))
        return { ok: false, error: `settled ${index} settled must be an object` };
      const m = mark as Record<string, unknown>;
      if (Object.keys(m).length !== 2 || typeof m.at !== "number" || !Number.isFinite(m.at) || m.at <= 0
        || !PROGRAM_HANDOVER_SETTLED_HOWS.includes(m.how as ProgramHandoverSettledHow))
        return { ok: false, error: `settled ${index} settled must be exactly { at: positive number, how: ${PROGRAM_HANDOVER_SETTLED_HOWS.join(" | ")} }` };
      settled.push({ ...row, settled: { at: m.at, how: m.how as ProgramHandoverSettledHow } });
    }
  }
  const lost: ProgramHandoverLost[] = [];
  if (hasLost) {
    if (!Array.isArray(r.lost)) return { ok: false, error: "lost must be an array" };
    for (const [index, raw] of r.lost.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: `lost ${index} must be an object` };
      const row = raw as Record<string, unknown>;
      if (Object.keys(row).length !== 3 || typeof row.id !== "string" || !/^[0-9a-zA-Z_-]{1,64}$/.test(row.id)
        || (row.kind !== "clarification" && row.kind !== "fleet-event")
        || typeof row.reason !== "string" || !row.reason || row.reason.length > 300)
        return { ok: false, error: `lost ${index} must be exactly {id, kind, reason}` };
      lost.push({ id: row.id, kind: row.kind, reason: row.reason });
    }
  }
  const from = r.from as { slot: number; openedAt: number; sessionId: string | null };
  const to = r.to as { slot: number; openedAt: number };
  return { ok: true, handover: { v: 1, at: r.at,
    from: { slot: from.slot, openedAt: from.openedAt, sessionId: from.sessionId },
    to: { slot: to.slot, openedAt: to.openedAt },
    obligations, settled, lost, dropped: r.dropped as number } };
};

type LineageRole = "generic" | "supervisor";
const LINEAGE_ROLES: LineageRole[] = ["generic", "supervisor"];
type LineageObligationKind = "watch" | "auto" | "inbox" | "report";
const LINEAGE_OBLIGATION_KINDS: LineageObligationKind[] = ["watch", "auto", "inbox", "report"];
const LINEAGE_ID_RE = /^[0-9a-f]{24}$/;
// The handover text a seat writes for its successor, whole (owner 2026-10-30: at 2000 characters a succession audit
// found three things cut). It rides in the line record and the standing handover on fleet.json (storage:
// LINEAGE_RECORDS_MAX x this = 1 MB), and the start brief types it verbatim — so it must leave room in
// server.ts#PASTE_MAX_BYTES (32 KiB), above which only a pointer line reaches the pane. The paste ceiling counts BYTES, so
// the cap is two: 10 000 characters and LINEAGE_INTENT_MAX_BYTES (10 000 CJK characters are 30 000 bytes). On the owner's
// button the transcript rest gives way, never the intent (server.ts#freshSuccessionAppendix gets only the room left).
// Longer prose belongs in a committed, dated section named by `pointer`.
const LINEAGE_INTENT_MAX = 10_000;
const LINEAGE_INTENT_MAX_BYTES = 20_000;
const lineageIntentFits = (text: string): boolean =>
  text.length <= LINEAGE_INTENT_MAX && Buffer.byteLength(text, "utf8") <= LINEAGE_INTENT_MAX_BYTES;
const LINEAGE_POINTER_MAX = 300;
// wider than any one occupant can owe (5 armed watches + 5 autos + the delivery budget + its
// undecided reports), and a list past it REFUSES the succession rather than being shortened
const LINEAGE_OBLIGATIONS_MAX = 200;
// records kept per line, newest first; the oldest SUPERSEDED record is the one pruned. Over LINEAGE_RECORDS_MAX whole lines
// no slot holds go first, the longest-resting first (server/linien-kuerzen.ts); a held line keeps its own five.
const LINEAGE_RECORDS_PER_LINE = 5;
const LINEAGE_RECORDS_MAX = 100;
interface LineageOccupant { slot: number; openedAt: number }
// a lane's past occupant (Slot.laneSeats): same pair, same honesty as LineageSeat — sessionId null
// where the occupant had none to give
interface LaneSeat { openedAt: number; handedAt: number; sessionId: string | null; cwd: string }
const LANE_SEATS_MAX = 50;
const laneSeatFrom = (raw: unknown): LaneSeat | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 4) return null;
  for (const k of ["openedAt", "handedAt"] as const)
    if (typeof o[k] !== "number" || !Number.isFinite(o[k]) || (o[k] as number) <= 0) return null;
  if (!(o.sessionId === null || (typeof o.sessionId === "string" && LINEAGE_SESSION_ID_RE.test(o.sessionId)))) return null;
  if (!lineagePathOk(o.cwd)) return null;
  return { openedAt: o.openedAt as number, handedAt: o.handedAt as number, sessionId: o.sessionId as string | null, cwd: o.cwd };
};
// THE HANDED-OVER SEAT: `from` also names WHICH CONVERSATION left, read off the slot at the moment
// of the handover (s.sessionId + s.cwd) — the one pair the band needs to open the predecessor's
// transcript (docs/messungen/2026-09-21-band-transkript-quelle.md §2). Both keys or neither:
// ABSENT = a record written before the field existed (its band stays unassigned — no time-window
// guess backfills it); `sessionId: null` = the occupant had none to give (a harness that never
// pinned one), said honestly.
interface LineageSeat extends LineageOccupant { sessionId?: string | null; cwd?: string | null }
// no slash, no dot-start: the id is joined into a transcript path by the harness readers
const LINEAGE_SESSION_ID_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/;
// HOW THE WATCH DELIVERS, as armed (2026-10-17, Mangel 100: Fleet re-arms it on the successor, and a re-arm on
// the door's defaults would be another subscription — ctl.sh arms with idleSec 0, the door's default is 60).
// Both or neither: a record from before has neither and re-arms on the defaults. `delivery` null = absent (pane).
interface LineageWatchArm { idleSec?: number; delivery?: "pane" | "inbox" | null }
type LineageWatchTarget = (
  | { kind: "lane" | "merge"; target: number; targetCwd: string; targetBranch: string }
  | { kind: "audit"; repo: string; mainAfter: string }
  | { kind: "deploy"; deployId: string }
  | { kind: "job"; jobId: string }) & LineageWatchArm;
// AN AUTO'S RE-ARM BODY. The Auto row dies with the predecessor (teardown deletes every Auto of the
// slot) and POST /api/self/autos refuses a request without its text, so an id alone left the successor
// nothing to re-arm: measured 2026-10-09 at the Orchestratorin's succession (record 2ef6d8d1…), six of
// seven obligations were such autos and all six were lost. The same four fields the door takes, the
// text COMPLETE (createAutoForSlot's cap); `runsLeft` 0 is a spent auto, said rather than dropped.
// Since the re-arm (2026-10-17) also WHEN and WHETHER it runs, all three or none: `nextAt` (a reminder keeps
// its time), `enabled` (an owner-paused auto stays paused) and `perpetual`.
interface LineageAutoTarget { text: string; everySec: number | null; idleSec: number; runsLeft: number;
  nextAt?: number; enabled?: boolean; perpetual?: boolean }
const AUTO_TEXT_MAX = 10_000;
const AUTO_IDLE_SEC_MAX = 86_400;
interface LineageObligationRef {
  kind: LineageObligationKind;
  id: string;
  owedBy: string;        // `slot N@openedAt` of the occupant that owed it
  reArm: string | null;  // the door that re-registers it; null where no successor door exists
  target?: LineageWatchTarget | LineageAutoTarget | null; // a watch or an auto only; see their types above
  // what the successor's bind did with a watch or an auto (server.ts#rearmLineObligations): the id of the new
  // row, or why there is none. Neither: the bind has not run yet, or a server from before 2026-10-17 wrote it.
  rearmed?: string;
  notRearmed?: string;
}
const LINEAGE_NOT_REARMED_MAX = 300;
interface LineageHandover {
  v: 1;
  lineageId: string;
  role: LineageRole;
  at: number;
  from: LineageSeat;
  to: LineageOccupant;
  obligations: LineageObligationRef[];
  intent: string | null;
  pointer: string | null;
  supersededBy: LineageOccupant | null;
  // WHEN THE PREDECESSOR WROTE intent OR pointer (Prüfung Runde 2, D6): `at` is the succession, and on the owner and
  // threshold doors the standing handover is older than every answer given after it. The successor compares this time
  // with the ts of its predecessor's answers (GET /api/self/vorgaengerin). Absent: no channel, or a record from before.
  writtenAt?: number;
}
type LineageHandoverRead = { ok: true; handover: LineageHandover }
  | { ok: false; error: string; lineageId: string | null };
const LINEAGE_HANDOVER_KEYS = ["v", "lineageId", "role", "at", "from", "to", "obligations", "intent", "pointer", "supersededBy"];
const LINEAGE_OBLIGATION_KEYS = ["kind", "id", "owedBy", "reArm"];
const LINEAGE_TARGET_TEXT_MAX = 4096;
const lineagePathOk = (v: unknown): v is string => typeof v === "string" && v.startsWith("/")
  && v.length <= LINEAGE_TARGET_TEXT_MAX && !/[\u0000-\u001f\u007f]/.test(v);
// git check-ref-format --branch, the rule createWorktree admitted the branch by: no whitespace, no `..`
const lineageBranchOk = (v: unknown): v is string => typeof v === "string" && v !== "" && v !== "@"
  && v.length <= LINEAGE_TARGET_TEXT_MAX && !/[\u0000-\u0020\u007f~^:?*[\\]/.test(v)
  && !/^[-\/.]|\/$|\.$|\.\.|\/\/|\/\.|@\{|\.lock(\/|$)/.test(v);
const lineageWatchTargetFrom = (raw: unknown, index: number): LineageWatchTarget | null | string => {
  if (raw === null) return null;
  const shape = `obligation ${index} target must be null, exactly {kind: lane|merge, target, targetCwd, targetBranch}, {kind: audit, repo, mainAfter}, {kind: deploy, deployId} or {kind: job, jobId}, each with both of idleSec and delivery or neither`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return shape;
  const { idleSec, delivery, ...t } = raw as Record<string, unknown>;
  const armKeys = ["idleSec", "delivery"].filter((k) => Object.hasOwn(raw, k)).length;
  if (armKeys === 1) return shape;
  if (armKeys === 2 && (!Number.isInteger(idleSec) || (idleSec as number) < 0 || (idleSec as number) > AUTO_IDLE_SEC_MAX))
    return `obligation ${index} target.idleSec must be an integer 0-${AUTO_IDLE_SEC_MAX}`;
  if (armKeys === 2 && !(delivery === null || delivery === "pane" || delivery === "inbox"))
    return `obligation ${index} target.delivery must be null, "pane" or "inbox"`;
  const arm: LineageWatchArm = armKeys === 2 ? { idleSec: idleSec as number, delivery: delivery as "pane" | "inbox" | null } : {};
  const keys = Object.keys(t).sort().join(",");
  if ((t.kind === "lane" || t.kind === "merge") && keys === "kind,target,targetBranch,targetCwd") {
    if (!Number.isInteger(t.target) || (t.target as number) < 1 || (t.target as number) > MAX_SLOTS)
      return `obligation ${index} target.target must be a slot number`;
    if (!lineagePathOk(t.targetCwd)) return `obligation ${index} target.targetCwd must be an absolute path`;
    if (!lineageBranchOk(t.targetBranch)) return `obligation ${index} target.targetBranch must be a git branch name`;
    return { kind: t.kind, target: t.target as number, targetCwd: t.targetCwd, targetBranch: t.targetBranch, ...arm };
  }
  if (t.kind === "audit" && keys === "kind,mainAfter,repo") {
    if (!lineagePathOk(t.repo)) return `obligation ${index} target.repo must be an absolute path`;
    if (typeof t.mainAfter !== "string" || !/^[0-9a-f]{40,64}$/.test(t.mainAfter))
      return `obligation ${index} target.mainAfter must be a full git object id`;
    return { kind: "audit", repo: t.repo, mainAfter: t.mainAfter, ...arm };
  }
  if (t.kind === "deploy" && keys === "deployId,kind") {
    if (typeof t.deployId !== "string" || !/^[0-9a-f]{8}$/.test(t.deployId))
      return `obligation ${index} target.deployId must be 8 hex characters`;
    return { kind: "deploy", deployId: t.deployId, ...arm };
  }
  if (t.kind === "job" && keys === "jobId,kind") {
    if (typeof t.jobId !== "string" || !/^[0-9a-f]{12}$/.test(t.jobId))
      return `obligation ${index} target.jobId must be 12 hex characters`;
    return { kind: "job", jobId: t.jobId, ...arm };
  }
  return shape;
};
const lineageAutoTargetFrom = (raw: unknown, index: number): LineageAutoTarget | null | string => {
  if (raw === null) return null;
  const keys = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.keys(raw).sort().join(",") : "";
  if (keys !== "everySec,idleSec,runsLeft,text" && keys !== "enabled,everySec,idleSec,nextAt,perpetual,runsLeft,text")
    return `obligation ${index} target must be null or exactly {text, everySec, idleSec, runsLeft}, optionally with all of nextAt, enabled and perpetual`;
  const t = raw as Record<string, unknown>;
  const when = Object.hasOwn(t, "nextAt");
  if (when && (typeof t.nextAt !== "number" || !Number.isFinite(t.nextAt) || t.nextAt <= 0))
    return `obligation ${index} target.nextAt must be a positive number`;
  if (when && (typeof t.enabled !== "boolean" || typeof t.perpetual !== "boolean"))
    return `obligation ${index} target.enabled and target.perpetual must be booleans`;
  if (typeof t.text !== "string" || !t.text.trim() || t.text.length > AUTO_TEXT_MAX)
    return `obligation ${index} target.text must be a non-empty string of at most ${AUTO_TEXT_MAX} chars`;
  if (!(t.everySec === null || (Number.isInteger(t.everySec) && (t.everySec as number) > 0)))
    return `obligation ${index} target.everySec must be null or a positive integer`;
  if (!Number.isInteger(t.idleSec) || (t.idleSec as number) < 0 || (t.idleSec as number) > AUTO_IDLE_SEC_MAX)
    return `obligation ${index} target.idleSec must be an integer 0-${AUTO_IDLE_SEC_MAX}`;
  if (!Number.isInteger(t.runsLeft) || (t.runsLeft as number) < 0)
    return `obligation ${index} target.runsLeft must be a non-negative integer`;
  return { text: t.text, everySec: t.everySec as number | null, idleSec: t.idleSec as number, runsLeft: t.runsLeft as number,
    ...(when ? { nextAt: t.nextAt as number, enabled: t.enabled as boolean, perpetual: t.perpetual as boolean } : {}) };
};
const lineageOccupantFrom = (raw: unknown): LineageOccupant | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || !Number.isInteger(o.slot) || (o.slot as number) < 1
    || (o.slot as number) > MAX_SLOTS || typeof o.openedAt !== "number" || !Number.isFinite(o.openedAt)
    || o.openedAt <= 0) return null;
  return { slot: o.slot as number, openedAt: o.openedAt };
};
const lineageSeatFrom = (raw: unknown): LineageSeat | null => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!Object.hasOwn(o, "sessionId") && !Object.hasOwn(o, "cwd")) return lineageOccupantFrom(o);
  const { sessionId, cwd, ...rest } = o;
  const occupant = lineageOccupantFrom(rest);
  if (!occupant || Object.keys(o).length !== 4) return null;
  if (!(sessionId === null || (typeof sessionId === "string" && LINEAGE_SESSION_ID_RE.test(sessionId)))) return null;
  if (!(cwd === null || lineagePathOk(cwd))) return null;
  return { ...occupant, sessionId: sessionId as string | null, cwd: cwd as string | null };
};
// CLOSED, VERSIONED, and a failure keeps the one thing that makes it attributable: the lineage id,
// when the raw row still carries a well-formed one. A loss is reported to that line's reader as
// `handoverLost`, never rendered as "nothing was owed".
const loadLineageHandover = (value: unknown): LineageHandoverRead => {
  const rawId = value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>).lineageId : undefined;
  const lineageId = typeof rawId === "string" && LINEAGE_ID_RE.test(rawId) ? rawId : null;
  const fail = (error: string): LineageHandoverRead => ({ ok: false, error, lineageId });
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("must be an object");
  const r = value as Record<string, unknown>;
  const hasWrittenAt = Object.hasOwn(r, "writtenAt");
  if (Object.keys(r).some((k) => !LINEAGE_HANDOVER_KEYS.includes(k) && k !== "writtenAt")
    || Object.keys(r).length !== LINEAGE_HANDOVER_KEYS.length + (hasWrittenAt ? 1 : 0))
    return fail(`must contain exactly ${LINEAGE_HANDOVER_KEYS.join(", ")} (and may add writtenAt)`);
  if (hasWrittenAt && (typeof r.writtenAt !== "number" || !Number.isFinite(r.writtenAt) || r.writtenAt <= 0))
    return fail("writtenAt must be a positive number");
  if (r.v !== 1) return fail("v must be 1");
  if (lineageId === null) return fail("lineageId must be 24 hex characters");
  if (typeof r.role !== "string" || !LINEAGE_ROLES.includes(r.role as LineageRole))
    return fail(`role must be one of ${LINEAGE_ROLES.join(", ")}`);
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0) return fail("at must be a positive number");
  const from = lineageSeatFrom(r.from);
  const to = lineageOccupantFrom(r.to);
  if (!from || !to) return fail("from must be exactly {slot, openedAt} or {slot, openedAt, sessionId, cwd}, and to exactly {slot, openedAt}");
  const supersededBy = r.supersededBy === null ? null : lineageOccupantFrom(r.supersededBy);
  if (r.supersededBy !== null && !supersededBy) return fail("supersededBy must be null or exactly {slot, openedAt}");
  if (!(r.intent === null || (typeof r.intent === "string" && r.intent !== "" && lineageIntentFits(r.intent))))
    return fail(`intent must be null or a non-empty string of at most ${LINEAGE_INTENT_MAX} chars and ${LINEAGE_INTENT_MAX_BYTES} bytes`);
  if (!(r.pointer === null || (typeof r.pointer === "string" && r.pointer !== "" && r.pointer.length <= LINEAGE_POINTER_MAX)))
    return fail(`pointer must be null or a non-empty string of at most ${LINEAGE_POINTER_MAX} chars`);
  if (r.intent !== null && r.pointer !== null) return fail("intent and pointer are one channel — at most one may be set");
  if (!Array.isArray(r.obligations) || r.obligations.length > LINEAGE_OBLIGATIONS_MAX)
    return fail(`obligations must be an array of at most ${LINEAGE_OBLIGATIONS_MAX} rows`);
  const obligations: LineageObligationRef[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of r.obligations.entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail(`obligation ${index} must be an object`);
    const o = raw as Record<string, unknown>;
    const hasTarget = Object.hasOwn(o, "target");
    const outcome = ["rearmed", "notRearmed"].filter((k) => Object.hasOwn(o, k));
    if (Object.keys(o).some((k) => !LINEAGE_OBLIGATION_KEYS.includes(k) && k !== "target" && !outcome.includes(k))
      || Object.keys(o).length !== LINEAGE_OBLIGATION_KEYS.length + (hasTarget ? 1 : 0) + outcome.length)
      return fail(`obligation ${index} must contain exactly ${LINEAGE_OBLIGATION_KEYS.join(", ")} (a watch or an auto may add target and one of rearmed, notRearmed) — never a body outside its typed target`);
    if (typeof o.kind !== "string" || !LINEAGE_OBLIGATION_KINDS.includes(o.kind as LineageObligationKind))
      return fail(`obligation ${index} kind must be one of ${LINEAGE_OBLIGATION_KINDS.join(", ")}`);
    if (hasTarget && o.kind !== "watch" && o.kind !== "auto")
      return fail(`obligation ${index} carries target, but only a watch or an auto names one`);
    if (outcome.length > 0 && (outcome.length > 1 || (o.kind !== "watch" && o.kind !== "auto")))
      return fail(`obligation ${index} carries ${outcome.join(" and ")}, but only a watch or an auto is re-armed, and only once`);
    if (Object.hasOwn(o, "rearmed") && (typeof o.rearmed !== "string" || !/^[0-9a-zA-Z_-]{1,64}$/.test(o.rearmed)))
      return fail(`obligation ${index} rearmed must be 1-64 id characters`);
    if (Object.hasOwn(o, "notRearmed") && (typeof o.notRearmed !== "string" || o.notRearmed === ""
      || o.notRearmed.length > LINEAGE_NOT_REARMED_MAX || /[\u0000-\u001f\u007f]/.test(o.notRearmed)))
      return fail(`obligation ${index} notRearmed must be one line of at most ${LINEAGE_NOT_REARMED_MAX} chars`);
    const target = !hasTarget ? undefined
      : o.kind === "watch" ? lineageWatchTargetFrom(o.target, index) : lineageAutoTargetFrom(o.target, index);
    if (typeof target === "string") return fail(target);
    if (typeof o.id !== "string" || !/^[0-9a-zA-Z_-]{1,64}$/.test(o.id)) return fail(`obligation ${index} id must be 1-64 id characters`);
    if (typeof o.owedBy !== "string" || !/^slot \d+@\d+$/.test(o.owedBy)) return fail(`obligation ${index} owedBy must be "slot N@openedAt"`);
    if (!(o.reArm === null || (typeof o.reArm === "string" && /^(GET|POST) \/api\/self\/[a-z/-]+$/.test(o.reArm))))
      return fail(`obligation ${index} reArm must be null or a self route`);
    const key = `${o.kind}/${o.id}`;
    if (seen.has(key)) return fail(`obligation ${index} repeats ${key}`);
    seen.add(key);
    obligations.push({ kind: o.kind as LineageObligationKind, id: o.id, owedBy: o.owedBy, reArm: o.reArm as string | null,
      ...(target !== undefined ? { target } : {}),
      ...(typeof o.rearmed === "string" ? { rearmed: o.rearmed } : {}),
      ...(typeof o.notRearmed === "string" ? { notRearmed: o.notRearmed } : {}) });
  }
  return { ok: true, handover: { v: 1, lineageId, role: r.role as LineageRole, at: r.at, from, to, obligations,
    intent: r.intent as string | null, pointer: r.pointer as string | null, supersededBy,
    ...(hasWrittenAt ? { writtenAt: r.writtenAt as number } : {}) } };
};
// the scar of a record this loader refused — kept, capped, never cleared, in ProgramRecordLoss's shape
// plus the lineage it belonged to (null = not attributable to any line)
interface LineageHandoverLoss { v: 1; at: number; lineageId: string | null; error: string }
const LINEAGE_LOSSES_MAX = 50;
const loadLineageHandoverLoss = (value: unknown): LineageHandoverLoss | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== 4 || r.v !== 1 || typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0
    || !(r.lineageId === null || (typeof r.lineageId === "string" && LINEAGE_ID_RE.test(r.lineageId)))
    || typeof r.error !== "string" || r.error === "" || r.error.length > PROGRAM_RECORD_LOSS_ERROR_MAX) return null;
  return { v: 1, at: r.at, lineageId: r.lineageId as string | null, error: r.error };
};

// --- THE SUCCESSION DEBT (server.ts#recordSuccessionDebt) -----------------------------------------
// What an in-place succession still owes after its predecessor ended: the founding brief as it was
// built (so it can be sent again), and — when no successor opened at all — the role-lineage record
// it would have written (so the handover is not lost with the failed open). `successorOpenedAt`
// null = the slot was left empty; a number = that successor stands without its brief.
interface SuccessionDebt {
  v: 1;
  id: string;
  at: number;
  rail: string;
  slot: number;
  cwd: string;
  predecessorOpenedAt: number;
  successorOpenedAt: number | null;
  reason: string;
  brief: string;
  path: "succession" | "founding";
  draft: LineageHandover | null;
  // the successor's label as the rail would have opened it: adoption asks for it (server.ts#adoptSuccessionDebt)
  label: string | null;
  eventId: string | null;
  // who opened the predecessor (server/opener.ts): adoption hangs the adopter there again. Absent on a debt written before the field
  openedBy?: Opener;
}
const SUCCESSION_DEBTS_MAX = 20;
const SUCCESSION_DEBT_REASON_MAX = 400;
const SUCCESSION_DEBT_BRIEF_MAX = 64 * 1024;
const SUCCESSION_DEBT_KEYS = ["v", "id", "at", "rail", "slot", "cwd", "predecessorOpenedAt", "successorOpenedAt",
  "reason", "brief", "path", "draft", "label", "eventId"];
const loadSuccessionDebt = (value: unknown): SuccessionDebt | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const pos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  // `openedBy` is the one optional key: a debt from before it loads as it was
  const openedBy = r.openedBy === undefined ? null : openerGeladen(r.openedBy);
  if (r.openedBy !== undefined && !openedBy) return null;
  if (Object.keys(r).filter((k) => k !== "openedBy").sort().join(",") !== [...SUCCESSION_DEBT_KEYS].sort().join(",") || r.v !== 1
    || typeof r.id !== "string" || !/^[0-9a-f]{24}$/.test(r.id) || !pos(r.at)
    || typeof r.rail !== "string" || !r.rail || r.rail.length > 200
    || !Number.isInteger(r.slot) || (r.slot as number) < 1 || (r.slot as number) > MAX_SLOTS
    || !lineagePathOk(r.cwd) || !pos(r.predecessorOpenedAt)
    || !(r.successorOpenedAt === null || pos(r.successorOpenedAt))
    || typeof r.reason !== "string" || r.reason.length > SUCCESSION_DEBT_REASON_MAX
    || typeof r.brief !== "string" || !r.brief || r.brief.length > SUCCESSION_DEBT_BRIEF_MAX
    || (r.path !== "succession" && r.path !== "founding")
    || !(r.label === null || (typeof r.label === "string" && r.label.length <= 200))
    || !(r.eventId === null || (typeof r.eventId === "string" && /^[0-9a-f]{24}$/.test(r.eventId)))) return null;
  let draft: LineageHandover | null = null;
  if (r.draft !== null) {
    const read = loadLineageHandover(r.draft);
    if (!read.ok) return null;
    draft = read.handover;
  }
  return { v: 1, id: r.id, at: r.at as number, rail: r.rail, slot: r.slot as number, cwd: r.cwd as string,
    predecessorOpenedAt: r.predecessorOpenedAt as number, successorOpenedAt: r.successorOpenedAt as number | null,
    reason: r.reason, brief: r.brief, path: r.path, draft, label: r.label as string | null,
    eventId: r.eventId as string | null, ...(openedBy ? { openedBy } : {}) };
};

// --- THE RECORD LOSS SCAR -----------------------------------------------------------------------
// A record of the degradation THIS FILE'S loaders perform, and it exists because that degradation
// is otherwise INVISIBLE and PERMANENT. loadProgramInbox and loadProgramHandover refuse to repair
// a broken record field by field — correct — so the Program loads with no such record at all,
// which is byte-identical to a Program that never had one. The console line and the audit row the
// loader emits are prose in files no reader of those records opens, and a boot-scoped in-memory
// flag dies at the next restart while the LOSS does not.
//
// So the fact is written onto the Program in the same shape as every other record here (closed,
// versioned, default-absent) and reported by that record's OWN reader. It is a SCAR, never
// cleared: what was written before `at` is gone, and a later valid record does not bring it back.
// ONE shape for both fields (`inboxLost`, `handoverLost`): the question each answers is the same
// question, and two loaders for one question is how the second one drifts.
interface ProgramRecordLoss { v: 1; at: number; error: string }
const PROGRAM_RECORD_LOSS_ERROR_MAX = 300;
type ProgramRecordLossRead = { ok: true; loss: ProgramRecordLoss } | { ok: false; error: string };
const loadProgramRecordLoss = (value: unknown): ProgramRecordLossRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "at", "error"].includes(k)) || Object.keys(r).length !== 3)
    return { ok: false, error: "must contain exactly v, at, error" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0)
    return { ok: false, error: "at must be a positive number" };
  if (typeof r.error !== "string" || r.error === "" || r.error.length > PROGRAM_RECORD_LOSS_ERROR_MAX)
    return { ok: false, error: `error must be a non-empty string of at most ${PROGRAM_RECORD_LOSS_ERROR_MAX} chars` };
  return { ok: true, loss: { v: 1, at: r.at, error: r.error } };
};

type ProgramFoundingMode = "bootstrap" | "succession";
interface ProgramFoundingOccupant { slot: number; openedAt: number }
interface ProgramFoundingV1 {
  v: 1;
  attemptId: string;
  mode: ProgramFoundingMode;
  canonicalRoot: string;
  target: ProgramFoundingOccupant;
  predecessor: ProgramFoundingOccupant | null;
  startedAt: number;
}
type ProgramFoundingProfileKind = "standard" | ProgramProfileKind;
interface ProgramFoundingIdentity extends ProgramFoundingOccupant { selfTokenHash: string }
interface ProgramFoundingV2 {
  v: 2;
  profileKind: ProgramFoundingProfileKind;
  attemptId: string;
  mode: ProgramFoundingMode;
  targetRoot: string;
  target: ProgramFoundingIdentity;
  predecessor: ProgramFoundingIdentity | null;
  startedAt: number;
}
type ProgramFounding = ProgramFoundingV1 | ProgramFoundingV2;
type ProgramFoundingRead = { ok: true; founding: ProgramFounding } | { ok: false; error: string };
const foundingOccupantFrom = (value: unknown): ProgramFoundingOccupant | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["slot", "openedAt"].includes(k))) return null;
  if (!Number.isInteger(r.slot) || (r.slot as number) < 1 || (r.slot as number) > MAX_SLOTS) return null;
  if (typeof r.openedAt !== "number" || !Number.isFinite(r.openedAt) || r.openedAt <= 0) return null;
  return { slot: r.slot as number, openedAt: r.openedAt };
};
const foundingIdentityFrom = (value: unknown): ProgramFoundingIdentity | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["slot", "openedAt", "selfTokenHash"].includes(k))
    || Object.keys(r).length !== 3) return null;
  const occupant = foundingOccupantFrom({ slot: r.slot, openedAt: r.openedAt });
  if (!occupant || typeof r.selfTokenHash !== "string" || !/^[0-9a-f]{64}$/.test(r.selfTokenHash)) return null;
  return { ...occupant, selfTokenHash: r.selfTokenHash };
};

// === THE LIVING TEXT OF AN ACTIVE PROGRAM (owner 2026-10-06) ==================================
// „[Zitat entfernt]“ Two different acts, two different records:
// a DECISION the bound MAIN takes is appended by the MAIN itself (decisions + decisionLog); a new
// TEXT for intent, successCriterion or nonGoals is only ever PROPOSED by the MAIN and applied by the
// owner (textProposals). Both are closed, versioned and default-absent like the inbox: an unreadable
// record is no record, never a repaired one.
interface ProgramActor { slot: number; openedAt: number; sessionId: string | null }
// `index` points into Program.decisions — stable because nothing rewrites that list after
// activation, and the MAIN door is the only writer once the Program is active.
interface ProgramDecisionEntry { index: number; at: number; by: ProgramActor }
interface ProgramDecisionLog { v: 1; entries: ProgramDecisionEntry[] }
type ProgramTextField = "intent" | "successCriterion" | "nonGoals";
const PROGRAM_TEXT_FIELDS: readonly ProgramTextField[] = ["intent", "successCriterion", "nonGoals"];
// only the fields a proposal CHANGES are present; nonGoals is always the whole array
interface ProgramTextValues { intent?: string; successCriterion?: string; nonGoals?: string[] }
const PROGRAM_TEXT_PROPOSAL_STATUSES = ["open", "confirmed", "rejected", "superseded"] as const;
type ProgramTextProposalStatus = typeof PROGRAM_TEXT_PROPOSAL_STATUSES[number];
interface ProgramTextProposal {
  id: string;                         // 24 hex — the target of the owner's decide door
  createdAt: number;
  by: ProgramActor;                   // the bound MAIN occupation that proposed it
  reason: string;                     // the MAIN's one obligatory sentence: why
  basedOn: string;                    // programTextHash of the valid text when proposed
  before: ProgramTextValues;          // the valid values of the changed fields when proposed
  proposed: ProgramTextValues;        // the new values of exactly those fields
  status: ProgramTextProposalStatus;
  decidedAt: number | null;           // null exactly while open
  decisionReason: string | null;      // the owner's optional reason (confirm/reject)
  supersededBy: string | null;        // the newer proposal's id when superseded
}
interface ProgramTextProposals { v: 1; entries: ProgramTextProposal[]; dropped: number }
const PROGRAM_DECISIONS_MAX = 200;
const PROGRAM_TEXT_PROPOSALS_MAX = 50;
const PROGRAM_TEXT_REASON_MAX = 1000;
type ProgramDecisionLogRead = { ok: true; log: ProgramDecisionLog } | { ok: false; error: string };
type ProgramTextProposalsRead = { ok: true; proposals: ProgramTextProposals } | { ok: false; error: string };
const programActorFrom = (value: unknown): ProgramActor | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["slot", "openedAt", "sessionId"].includes(k)) || Object.keys(r).length !== 3) return null;
  if (!Number.isInteger(r.slot) || (r.slot as number) < 1 || (r.slot as number) > MAX_SLOTS) return null;
  if (typeof r.openedAt !== "number" || !Number.isFinite(r.openedAt) || r.openedAt <= 0) return null;
  if (r.sessionId !== null && typeof r.sessionId !== "string") return null;
  return { slot: r.slot as number, openedAt: r.openedAt, sessionId: r.sessionId as string | null };
};
const loadProgramDecisionLog = (value: unknown, decisions: number): ProgramDecisionLogRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "entries"].includes(k)) || Object.keys(r).length !== 2)
    return { ok: false, error: "must contain exactly v, entries" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (!Array.isArray(r.entries) || r.entries.length > PROGRAM_DECISIONS_MAX)
    return { ok: false, error: `entries must be an array of at most ${PROGRAM_DECISIONS_MAX}` };
  const entries: ProgramDecisionEntry[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < r.entries.length; i++) {
    const e = r.entries[i] as Record<string, unknown> | null;
    if (!e || typeof e !== "object" || Array.isArray(e)
      || Object.keys(e).some((k) => !["index", "at", "by"].includes(k)) || Object.keys(e).length !== 3)
      return { ok: false, error: `entry ${i} must contain exactly index, at, by` };
    // an index past the list would annotate a decision that does not exist — the list and its log
    // disagree, and the log is the one that cannot be trusted
    if (!Number.isInteger(e.index) || (e.index as number) < 0 || (e.index as number) >= decisions || seen.has(e.index as number))
      return { ok: false, error: `entry ${i} index must name a distinct decision in 0..${decisions - 1}` };
    if (typeof e.at !== "number" || !Number.isFinite(e.at) || e.at <= 0)
      return { ok: false, error: `entry ${i} at must be a positive number` };
    const by = programActorFrom(e.by);
    if (!by) return { ok: false, error: `entry ${i} by must be {slot, openedAt, sessionId}` };
    seen.add(e.index as number);
    entries.push({ index: e.index as number, at: e.at, by });
  }
  return { ok: true, log: { v: 1, entries } };
};
const programTextValuesFrom = (value: unknown): ProgramTextValues | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !(PROGRAM_TEXT_FIELDS as readonly string[]).includes(k))) return null;
  const out: ProgramTextValues = {};
  for (const field of ["intent", "successCriterion"] as const)
    if (field in r) {
      if (typeof r[field] !== "string") return null;
      out[field] = r[field] as string;
    }
  if ("nonGoals" in r) {
    if (!Array.isArray(r.nonGoals) || r.nonGoals.some((g) => typeof g !== "string")) return null;
    out.nonGoals = [...(r.nonGoals as string[])];
  }
  return out;
};
const PROGRAM_TEXT_PROPOSAL_KEYS = ["id", "createdAt", "by", "reason", "basedOn", "before", "proposed",
  "status", "decidedAt", "decisionReason", "supersededBy"];
const loadProgramTextProposals = (value: unknown): ProgramTextProposalsRead => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "must be an object" };
  const r = value as Record<string, unknown>;
  if (Object.keys(r).some((k) => !["v", "entries", "dropped"].includes(k)) || Object.keys(r).length !== 3)
    return { ok: false, error: "must contain exactly v, entries, dropped" };
  if (r.v !== 1) return { ok: false, error: "v must be 1" };
  if (!Array.isArray(r.entries) || r.entries.length > PROGRAM_TEXT_PROPOSALS_MAX)
    return { ok: false, error: `entries must be an array of at most ${PROGRAM_TEXT_PROPOSALS_MAX}` };
  if (!Number.isInteger(r.dropped) || (r.dropped as number) < 0)
    return { ok: false, error: "dropped must be a non-negative integer" };
  const entries: ProgramTextProposal[] = [];
  const ids = new Set<string>();
  for (let i = 0; i < r.entries.length; i++) {
    const e = r.entries[i] as Record<string, unknown> | null;
    if (!e || typeof e !== "object" || Array.isArray(e)
      || Object.keys(e).some((k) => !PROGRAM_TEXT_PROPOSAL_KEYS.includes(k))
      || Object.keys(e).length !== PROGRAM_TEXT_PROPOSAL_KEYS.length)
      return { ok: false, error: `entry ${i} must contain exactly ${PROGRAM_TEXT_PROPOSAL_KEYS.join(", ")}` };
    if (typeof e.id !== "string" || !/^[0-9a-f]{24}$/.test(e.id) || ids.has(e.id))
      return { ok: false, error: `entry ${i} id must be 24 distinct hex characters` };
    if (typeof e.createdAt !== "number" || !Number.isFinite(e.createdAt) || e.createdAt <= 0)
      return { ok: false, error: `entry ${i} createdAt must be a positive number` };
    const by = programActorFrom(e.by);
    if (!by) return { ok: false, error: `entry ${i} by must be {slot, openedAt, sessionId}` };
    if (typeof e.reason !== "string" || !e.reason || e.reason.length > PROGRAM_TEXT_REASON_MAX)
      return { ok: false, error: `entry ${i} reason must be 1–${PROGRAM_TEXT_REASON_MAX} chars` };
    if (typeof e.basedOn !== "string" || !/^[0-9a-f]{16,64}$/.test(e.basedOn))
      return { ok: false, error: `entry ${i} basedOn must be a hex hash` };
    const before = programTextValuesFrom(e.before);
    const proposed = programTextValuesFrom(e.proposed);
    if (!before || !proposed || Object.keys(proposed).length === 0
      || JSON.stringify(Object.keys(before).sort()) !== JSON.stringify(Object.keys(proposed).sort()))
      return { ok: false, error: `entry ${i} before and proposed must name the same non-empty set of text fields` };
    if (typeof e.status !== "string" || !(PROGRAM_TEXT_PROPOSAL_STATUSES as readonly string[]).includes(e.status))
      return { ok: false, error: `entry ${i} status must be one of ${PROGRAM_TEXT_PROPOSAL_STATUSES.join(", ")}` };
    const open = e.status === "open";
    if (open ? e.decidedAt !== null : typeof e.decidedAt !== "number" || !Number.isFinite(e.decidedAt) || e.decidedAt <= 0)
      return { ok: false, error: `entry ${i} decidedAt must be null exactly while open` };
    if (e.decisionReason !== null && (typeof e.decisionReason !== "string" || e.decisionReason.length > PROGRAM_TEXT_REASON_MAX))
      return { ok: false, error: `entry ${i} decisionReason must be a string of at most ${PROGRAM_TEXT_REASON_MAX} chars or null` };
    if ((e.status === "superseded") !== (typeof e.supersededBy === "string" && /^[0-9a-f]{24}$/.test(e.supersededBy))
      || (e.status !== "superseded" && e.supersededBy !== null))
      return { ok: false, error: `entry ${i} supersededBy must name a proposal exactly when superseded` };
    ids.add(e.id);
    entries.push({ id: e.id, createdAt: e.createdAt, by, reason: e.reason, basedOn: e.basedOn, before, proposed,
      status: e.status as ProgramTextProposalStatus, decidedAt: e.decidedAt as number | null,
      decisionReason: e.decisionReason as string | null, supersededBy: e.supersededBy as string | null });
  }
  // AT MOST ONE OPEN — the invariant the decide door and the poll count rest on. Two open rows are
  // a record nobody can decide unambiguously, so it is no record.
  if (entries.filter((e) => e.status === "open").length > 1)
    return { ok: false, error: "at most one proposal may be open" };
  return { ok: true, proposals: { v: 1, entries, dropped: r.dropped as number } };
};

// The seven proposable fields PLUS the wish — and the wish is in here rather than beside it so the
// ONE correction path the owner already has (confirm merges its body over the stored proposal)
// carries it too. A second merge path for one optional field is a second place to forget it.
type ProgramContent = Pick<Program, "title" | "intent" | "successCriterion" | "nonGoals"
  | "decisions" | "evidence" | "openQuestions" | "promotionRequest">;
type ProgramValidation = { ok: true; content: ProgramContent } | { ok: false; error: string };

type ProgramDigest = Pick<Program, "id" | "status" | "title" | "createdAt">;

export type {
  BoxPin, WSData, Share, ShareComment, Auto, WatchBase, LaneWatch, MergeWatch, AuditWatch,
  DeployWatch, CommandJobWatch, Watch, FleetEventStatus, FleetEventRecoveryState,
  FleetEventRecovery, FleetEventBase, LaneFleetEvent, MergeFleetEvent, AuditFleetEvent,
  StuckDeliveryFact, StuckDeliveryFleetEvent,
  DeployFleetEvent, CommandJobFleetEvent, LaneSuiteFleetEvent, ClarificationFleetEvent, FleetReportFleetEvent,
  HelperCmdCheck, HarnessBlockFleetEvent, AnsatzReview, LaneReviewFleetEvent, SuccessionDebtFleetEvent, MessageFleetEvent, SuccessionDebtEventPayload, SuccessionDebt, TaskReviewMode,
  FleetEvent, ClarificationStatus,
  ClarificationRequest, FleetReportDisposition, FleetReportFulfilled, FleetReportDecision, FleetReportBasis,
  FleetReportDeliveryState, FleetReportDecisionDelivery, FleetReportDecider, FleetReport, AttentionKind, AttentionStatus, AttentionStage, AttentionRequest,
  AttentionNudgeReading, AttentionDelivery, TaskKind, TaskKindChange,
  Task, TaskBrief, TaskCard, TaskVariantDecision, BriefAuthor, TaskComment, TaskNotePin, TaskNoteVerdict, TaskVerdict, TaskTouch, TaskCriterion, TaskCriterionPart, TaskFilesProposal,
  LaneForm, LaneRef, LaneReviewCandidate, LaneResume, SuccessionRetirement, CodexRecoveryState, SlotSleep, StandingHandover, SlotCompaction, SlotStartCompact, SlotGeliefert, LaneStandNudged, SlotPlan, Slot,
  MainDirectResult, MainDirectPreflight, MainDirectOutcome, ProgramStatus, Program,
  PromotionSelfLand, PromotionPolicy, PromotionRequest, ProgramProfileKind, ProgramProfile, ProgramLineageVia,
  ProgramLineageEndedBy, ProgramLineageEntry, ProgramLineage, ProgramLineageRead,
  ProgramInboxKind, ProgramInboxEntry, ProgramInbox, ProgramInboxRead,
  ProgramActor, ProgramDecisionEntry, ProgramDecisionLog, ProgramTextField, ProgramTextValues,
  ProgramTextProposalStatus, ProgramTextProposal, ProgramTextProposals,
  MessageRole, MessageAddress, MessagePayload, Message, Messages, MessagesRead,
  ProgramHandoverKind, ProgramHandoverDetail, ProgramHandoverObligation, ProgramHandover,
  ProgramHandoverSettledHow, ProgramHandoverSettled, ProgramHandoverLost,
  ProgramHandoverRead, ProgramRecordLoss, ProgramRecordLossRead,
  ProgramFoundingMode, ProgramFoundingOccupant, ProgramFoundingV1, ProgramFoundingProfileKind,
  ProgramFoundingIdentity, ProgramFoundingV2, ProgramFounding, ProgramFoundingRead, ProgramContent,
  ProgramValidation, ProgramDigest, DispatchSpawn, SlotContext, CodexPermissions, SlotPermissions, SlotStreamOccupant,
  ProgramDispatch, ProgramRelease, ProgramReleasePolicy, TaskHold, TaskHoldUntil, StallRepoClock, StallSensorState,
  TaskDisposition, LineageRole, LineageObligationKind, LineageOccupant, LineageSeat, LaneSeat, LineageWatchTarget, LineageAutoTarget, LineageObligationRef, LineageHandover,
  LineageHandoverRead, LineageHandoverLoss, MemoryGrantOccupant, HandoverSetting, ThresholdAct,
};
export {
  CODEX_PERMISSIONS_DEFAULT, codexPermissionsFrom,
  HANDOVER_PCT_MIN, HANDOVER_PCT_MAX, HANDOVER_PCT_STEP, HANDOVER_PCT_OFF, handoverPctOk, loadHandoverSetting,
  KEEP_CACHE_LIFETIME_MIN, KEEP_CACHE_IDLE_MIN_MIN, KEEP_CACHE_IDLE_MIN_MAX, KEEP_CACHE_IDLE_MIN_STEP,
  KEEP_CACHE_IDLE_MIN_DEFAULT, keepCacheIdleMinOk, KEEP_CACHE_TEXT_MAX, keepCacheTextOk, thresholdActOk,
  loadSuccessionDebt, SUCCESSION_DEBTS_MAX, SUCCESSION_DEBT_REASON_MAX, SUCCESSION_DEBT_BRIEF_MAX,
  MAX_SLOTS, BAND_SLOTS, SEPARATE_LANE_SLOTS, FLEET_MAX_SESSIONS, watchKind, watchFrom, FLEET_EVENT_TERMINAL,
  ATTENTION_KINDS, fleetEventRecoveryFrom, fleetEventFrom, clarificationFrom, fleetReportFrom,
  attentionFrom, MAX_CLARIFICATION_QUESTION, MAX_CLARIFICATION_ANSWER, MAX_FLEET_REPORT_TEXT,
  FLEET_REPORT_DISPOSITIONS, FLEET_REPORT_FULFILLED, MAX_FLEET_REPORT_DECISION_REASON,
  FLEET_REPORT_DELIVERY_STATES, MAX_FLEET_REPORT_DELIVERY_REASON,
  MAX_ATTENTION_TEXT, MAX_ATTENTION_ANSWER, MAX_ATTENTION_PROVENANCE_TEXT,
  ATTENTION_CANDIDATE_SHA_RE, ATTENTION_BRANCH_RE, validAttentionBranch, MAX_MESSAGE_TEXT,
  TASK_KINDS, isTaskKind, loadTaskKind, TASK_REVIEW_MODES, TASK_VERDICTS, isTaskVerdict, TASK_TOUCHED_MAX,
  TASK_NOTES_MAX, NOTE_VERDICTS_MAX, PROGRAM_STATUSES, PROMOTION_SELF_LAND, loadPromotion, loadPromotionRequest,
  PROGRAM_PROFILE_KINDS, loadProgramProfile, PROGRAM_LINEAGE_MAX, PROGRAM_LINEAGE_VIA,
  PROGRAM_LINEAGE_ENDED_BY, PROGRAM_LINEAGE_ENTRY_KEYS, loadProgramLineageEntry, loadProgramLineage,
  PROGRAM_INBOX_MAX, PROGRAM_INBOX_KINDS, PROGRAM_INBOX_ENTRY_KEYS, PROGRAM_INBOX_REF_MAX,
  PROGRAM_RECORD_LOSS_ERROR_MAX,
  loadProgramInboxEntry, loadProgramInbox,
  PROGRAM_TEXT_FIELDS, PROGRAM_TEXT_PROPOSAL_STATUSES, PROGRAM_DECISIONS_MAX, PROGRAM_TEXT_PROPOSALS_MAX,
  PROGRAM_TEXT_REASON_MAX, loadProgramDecisionLog, loadProgramTextProposals,
  MESSAGE_ROLES, NACHBAR_NAME_RE, MESSAGE_PAYLOAD_KINDS, MESSAGE_ENTRY_KEYS, MESSAGE_IDEMPOTENCY_KEY_MAX,
  MESSAGES_MAX, loadMessageAddress, loadMessagePayload, loadMessageEntry, loadMessages,
  PROGRAM_HANDOVER_MAX, PROGRAM_HANDOVER_TEXT_MAX, PROGRAM_HANDOVER_KINDS, PROGRAM_HANDOVER_SETTLED_HOWS,
  loadProgramHandover, loadProgramRecordLoss,
  LINEAGE_ID_RE, LINEAGE_INTENT_MAX, LINEAGE_INTENT_MAX_BYTES, lineageIntentFits, LINEAGE_POINTER_MAX, LINEAGE_OBLIGATIONS_MAX, LANE_SEATS_MAX, laneSeatFrom, LINEAGE_SESSION_ID_RE,
  LINEAGE_RECORDS_PER_LINE, LINEAGE_RECORDS_MAX, LINEAGE_LOSSES_MAX,
  loadLineageHandover, loadLineageHandoverLoss, lineageAutoTargetFrom, AUTO_TEXT_MAX, LINEAGE_NOT_REARMED_MAX, standingHandoverFrom, compactionFrom, startCompactFrom, geliefertFrom, laneStandNudgedFrom, slotPlanFrom,
  foundingOccupantFrom, foundingIdentityFrom,
  PROGRAM_DISPATCH_MAX_LANES_MAX, loadProgramDispatch,
  PROGRAM_RELEASE_POLICIES, loadProgramRelease, loadTaskHold, loadTaskHoldUntil, TASK_HOLD_GRUND_MAX, loadTaskKindChanges, loadStallSensor,
  REVIEW_PARK_DEFAULT_HOURS, REVIEW_PARK_MAX_HOURS, loadLaneReviewCandidate, loadLaneResume,
  TASK_DISPOSITION_GRUND_MAX, TASK_DISPOSITION_BELEG_MAX, loadTaskDisposition,
  HELPER_CMD_ALLOW, HELPER_CMD_FORBIDDEN, HELPER_CMD_MAX, helperCmdCheck, REMOTE_NAME_MAX, remoteControlName,
  HELPER_ARTIFACT_GLOB_MAX, HELPER_ARTIFACT_MAX, HELPER_ARTIFACT_PATH_MAX,
  helperArtifactGlobsFrom, helperArtifactsFrom,
};

export interface WorkplaceCheckObservation {
  repo: string; branch: string; stage: "local" | "preview" | "gate" | "audit";
  state: "running" | "green" | "red" | "skipped" | "waiting" | null;
  head: string | null; at: number; fails: string[]; reason?: string; command?: string; order?: number;
}

export interface WorkplaceStandSource {
  kind: import("../src/protocol").WorkplaceStand["kind"];
  repo: string | null; name: string | null; path: string | null; head: string | null;
  basis: import("../src/protocol").WorkplaceStand["basis"];
  reportedCheckout?: { head: string; observedAt: number };
  repoReading?: import("../src/protocol").HelperRepoReading | null;
  codeScope: import("../src/protocol").WorkplaceStand["codeScope"];
  observedAt: number | null; branch: string | null; headReason: string;
  update: import("../src/protocol").WorkplaceStand["update"];
}
