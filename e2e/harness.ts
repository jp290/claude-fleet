// Shared plumbing for the split e2e suite (fleet-e2e.ts is the runner; every check module
// imports from here). Everything in this file is infrastructure — no checks live here.
import { join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { installPhaseProbes, monoMs, timed, TRAIL_DIR, TRAIL_RUN, writeTrailRow } from "./trail-emit";
import { lineDetail, spillTo } from "./fail-detail";
import { withoutEvidence } from "./repair-evidence";
// IMPORTED, not read by path: e2e-stage.sh copies an instance's files by following relative imports
// (e2e-stage.sh#_stage_closure), so this import is what carries the list into every suite instance
import QUARANTINE_RAW from "./quarantine.json";

export const IP = process.env.FLEET_E2E_HOST ?? "127.0.0.1";
// match the server's env so the whole suite can target an isolated instance
// (own port + own tmux socket) instead of the live fleet — see e2e-isolated.sh
export const PORT = Number(process.env.FLEET_PORT ?? 8790);
export const SOCK = process.env.FLEET_SOCK ?? "claudefleet";
// The instance name the wrapper booted this server with (server.ts#INSTANCE_NAME). Read from the
// runner's own env rather than retyped in each check module: e2e-isolated.sh puts FLEET_INSTANCE on
// the runner line as well as the server line, so a changed value there can never leave a check
// asserting a name nothing serves. Empty when a harness boots no instance name — the probes that
// use it fail on that as their own stated precondition.
export const INSTANCE_NAME = process.env.FLEET_INSTANCE ?? "";
// THE LIVE-FLEET REFUSAL. Every e2e entry point — the runner and the four single-file harnesses —
// opens and kills slots, restarts srv, drives merges and lands. Against the live pair that is the
// owner's real panes. Each harness used to carry its own hand-copied version of this line, which
// is one forgotten line away from a fifth harness driving the fleet; it belongs in the module they
// all import, as the FIRST thing it does, so nothing can act before it.
// BOTH halves of the live pair are checked, because they are reached by different means and a
// wrapper can get one right and the other wrong: SOCK is what every tmux command hits, PORT is
// what every fetch() hits. A run with FLEET_SOCK set but FLEET_PORT forgotten would previously
// have talked HTTP to the live server on a test socket and looked fine doing it.
// The escape hatch is the one fleet-e2e.ts already documented (docs/verification.md:39); folding
// the refusal here extends it to the four harnesses, which had none — a deliberate loosening,
// and the price of having exactly one copy of the rule.
const LIVE_SOCK = "claudefleet";
const LIVE_PORT = 8790;
if ((SOCK === LIVE_SOCK || PORT === LIVE_PORT) && !process.env.FLEET_E2E_ALLOW_LIVE)
  throw new Error(`refusing to run against the live fleet (socket=${SOCK} port=${PORT}) — use one of the ./e2e-*.sh wrappers (or set FLEET_E2E_ALLOW_LIVE=1)`);
export const BASE = `http://${IP}:${PORT}`;
// Bun.sleep + fetch timed for the trail's `phases` from here on — before this module's own first
// await and before any check module body runs (e2e/trail-emit.ts, "WHERE msSincePrev GOES")
installPhaseProbes();
// the suite copy this runs from: the modules live in e2e/, every state file the server writes
// (fleet.json, streams/, audit.jsonl, …) sits next to server.ts one level up.
export const ROOT = resolve(import.meta.dir, "..");
// the throwaway git repo the worktree/dispatch checks spawn lanes from
export const REPO = process.env.FLEET_E2E_REPO ?? "";
// A PLAIN SEAT ON FLEET'S RAIL. A seat without a standing role in another repo starts in its own setup, and there Fleet's succession is
// off until a threshold is chosen (server/succession.ts#thresholdOf, Slot 16 for the owner 24.10.: „[Zitat entfernt]“).
// A check about the rail's own value (FLEET_MIGRATE_PCT, which a seat cannot choose: a door takes multiples of 5) seats its plain session
// in Fleet's repo instead: a detached worktree of this instance, so it is Fleet's tree (server.ts#fleetBaumVon) and no board branch.
export function fleetSeatDir(name: string): string {
  const dir = join(resolve(ROOT, ".."), `fleet-seat-${name}`);
  Bun.spawnSync(["git", "-C", ROOT, "worktree", "remove", "--force", dir]);
  rmSync(dir, { recursive: true, force: true });
  const made = Bun.spawnSync(["git", "-C", ROOT, "worktree", "add", "-q", "--detach", dir, "HEAD"]);
  if (made.exitCode !== 0) throw new Error(`fleetSeatDir ${name}: ${made.stderr.toString().trim()}`);
  return realpathSync(dir);
}
// Two more, for the per-repo verify config only (P-7c). REPO2 has its own entry in the server's
// FLEET_VERIFY_CMD_REPOS, REPO3 deliberately has none — the pair is what makes "each land gets ITS
// command" separable from "everything gets the global". Empty when a wrapper does not build them,
// which is why the checks that use them assert their own precondition first.
export const REPO2 = process.env.FLEET_E2E_REPO2 ?? "";
export const REPO3 = process.env.FLEET_E2E_REPO3 ?? "";
// A foreign git repo containing Fleet-shaped filename decoys. Git identity, never these names,
// must keep Program-MAIN in its target-repo frame.
export const REPO4 = process.env.FLEET_E2E_REPO4 ?? "";

// The server's two scheduler ticks, READ FROM THE SAME ENV THE SERVER GOT (the wrappers put
// FLEET_*_TICK_MS on both the srv spawn line and this process's line). Every check that has to
// out-wait a tick sizes its window from these instead of hard-coding a number that silently
// stops matching the server the day a default moves. Defaults mirror server.ts's.
export const AUTOS_TICK_MS = Number(process.env.FLEET_AUTOS_TICK_MS ?? 5000) | 0;
export const DISPATCH_TICK_MS = Number(process.env.FLEET_DISPATCH_TICK_MS ?? 8000) | 0;
// A window wide enough that the tick MUST have fired inside it: the auto's own due delay (whole
// seconds — inSec is a seconds field) + one full tick + slack for a loaded machine. This is the
// only honest shape for a negative control; a positive one should poll instead.
export const afterTick = (dueMs: number, tickMs: number): number => dueMs + tickMs + 1500;
// mirrors server.ts's AUTO_MIN_EVERY_SEC — the smallest recurring interval the route accepts, and
// therefore a floor no tick setting can shrink. Named so the checks that hit it say so.
export const AUTO_MIN_EVERY_SEC_MS = 10_000;

export const results: string[] = [];
let failed = 0;
export const failures = (): number => failed;

// LINES THE RUN ITSELF WRITES AFTER ITS VERDICT (e2e/repair-evidence.ts): a red needle probe puts the needles it
// found gone here (e2e/dom.ts), and fleet-e2e.ts prints them after the FAILURES line, where the audit row keeps them.
export const evidenceLines: string[] = [];

// THE QUARANTINE — known flakes that still RUN but no longer decide a verdict. One entry per check,
// matched on the EXACT name check() is called with: no prefix, no pattern, so an entry can never
// swallow a neighbour, and a renamed check falls out of quarantine and counts again. An entry goes in
// only by a committed line with its reason (the check was red twice without a diff touching its
// surface, or it was adjudicated flake) and comes out only by the repair. A quarantined failure is
// never silent: it prints as `QUAR  <name>` where a FAIL would stand, the runner names it above its
// tail, the post-land audit row counts it as ran and lists it (server.ts#postLandAuditChecks), and
// `./ctl.sh audits` prints the list with reason and date. The trail keeps its row `ok:false`, marked
// `quarantined` (e2e/trail-emit.ts), so the flake statistics go on seeing every red.
// A malformed file THROWS here, before any check: a list nobody can read must stop the run rather
// than quietly quarantine nothing — or everything.
export interface QuarantineEntry { name: string; since: string; auditSha: string; reason: string }
export function parseQuarantine(raw: unknown): QuarantineEntry[] {
  const bad = (why: string): never => { throw new Error(`e2e/quarantine.json: ${why}`); };
  if (!Array.isArray(raw)) bad("must be a JSON array of {name, since, auditSha, reason}");
  const seen = new Set<string>();
  return (raw as unknown[]).map((e, i) => {
    const o = (e && typeof e === "object" && !Array.isArray(e) ? e : bad(`entry ${i} is not an object`)) as Record<string, unknown>;
    const str = (k: string): string => typeof o[k] === "string" && (o[k] as string).trim() ? o[k] as string : bad(`entry ${i}: ${k} must be a non-empty string`);
    const entry = { name: str("name"), since: str("since"), auditSha: str("auditSha"), reason: str("reason") };
    if (!/^\d{4}-\d{2}-\d{2}/.test(entry.since)) bad(`entry ${i}: since must start with a YYYY-MM-DD date`);
    if (!/^[0-9a-f]{7,40}$/.test(entry.auditSha)) bad(`entry ${i}: auditSha must be 7..40 lowercase hex`);
    if (seen.has(entry.name)) bad(`entry ${i}: ${JSON.stringify(entry.name)} is listed twice`);
    seen.add(entry.name);
    return entry;
  });
}
export const QUARANTINE: readonly QuarantineEntry[] = parseQuarantine(QUARANTINE_RAW);
const quarantined = new Set(QUARANTINE.map((e) => e.name));
const quarFailed: string[] = [];
// the names that failed under quarantine in this run, in order — never part of failures()
export const quarantineFailures = (): readonly string[] => quarFailed;
// the runner's line just above its tail (fleet-e2e.ts): the QUAR result lines sit far up in a long
// result list, and a helper reports only the last 4 KB, so this is the line that carries the names
// into a remote audit row. JSON, so a name with any character survives the round trip. Empty when
// nothing failed under quarantine — the tail then reads exactly as it always has.
export const QUARANTINE_LINE_PREFIX = "quarantined failures (not counted): ";
export const quarantineLine = (): string =>
  quarFailed.length ? `${QUARANTINE_LINE_PREFIX}${JSON.stringify(quarFailed)}` : "";

// the previous check's return on the trail's monotonic clock (trail-emit.ts#monoMs: a wall clock set back never shortens it) — module
// init is suite start, so the first row measures from there (see trail-emit.ts on why this is msSincePrev and not a duration)
let prevCheck = monoMs();
// where a red check longer than its line puts its whole detail (e2e/fail-detail.ts)
const spill = spillTo(TRAIL_DIR ? join(TRAIL_DIR, `${TRAIL_RUN}.detail`) : null);

export function check(name: string, ok: boolean, detail = ""): void {
  const ts = Date.now(), at = monoMs();
  // a PASSING quarantined check prints PASS: quarantine changes what a failure counts, never a pass
  const quar = !ok && quarantined.has(name);
  // withoutEvidence: a detail with a newline never starts a line that reads as the run's own evidence
  // (e2e/repair-evidence.ts), whichever printer writes `results`
  const shown = withoutEvidence(lineDetail(ok, detail, spill));
  results.push(`${ok ? "PASS" : quar ? "QUAR" : "FAIL"}  ${name}${shown ? `  (${shown})` : ""}`);
  if (quar) quarFailed.push(name);
  else if (!ok) failed++;
  // the choke point is also the trail's only emit site: every check, exactly one durable row,
  // no call site able to opt out (docs/e2e-trail.md). It never throws — see writeTrailRow.
  writeTrailRow(name, ok, shown, at - prevCheck, ts, at, quar);
  prevCheck = at;
}

export function tmuxOut(...args: string[]): Promise<{ out: string; code: number }> {
  return timed("tmux", async () => {
    const p = Bun.spawn(["tmux", "-L", SOCK, ...args], { stdout: "pipe", stderr: "pipe" });
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    return { out, code };
  });
}

// The suite instance has its server's fleet.json here. A rig started by hand from a worktree has none, and its
// token comes from FLEET_TOKEN or not at all: a missing file is no state. Before, this line threw, and a "{}"
// planted in the worktree to get past it kept two landed branches standing (24.10., ci/worktree-clean.ts).
const state = (existsSync(`${ROOT}/fleet.json`) ? await Bun.file(`${ROOT}/fleet.json`).json() : {}) as { token?: string };
export const TOKEN = process.env.FLEET_TOKEN ?? state.token ?? "";
export const H = { "content-type": "application/json", authorization: `Bearer ${TOKEN}` };
export const post = (path: string, body: unknown, headers: Record<string, string> = H): Promise<Response> =>
  fetch(BASE + path, { method: "POST", headers, body: JSON.stringify(body) });
export const get = (path: string): Promise<Response> => fetch(BASE + path, { headers: H });

// Restart the srv session this suite is testing, carrying the server's env forward, and wait until
// it answers again. The wrapper exports every FLEET_* knob into THIS process too, so the whitelist
// is simply "every FLEET_* key we did not compute ourselves" — a new knob in e2e-isolated.sh rides
// along without a second list to keep in sync. `extra` wins over the inherited value (it is
// appended last), which is how a check turns a server-side fault-injection knob on for exactly one
// restart and off again for the next. Not used by restart.ts, which builds its own env line for
// reasons of its own (it deliberately DROPS FLEET_VERIFY_CMD) — see that file.
//
// THE TRAP THIS IMPLIES: a variable that was only ever put on the SERVER's spawn line, and never
// into this process's env, is dropped by every call here. restart.ts's FLEET_REPO_DIR was such a
// variable and cost 12 red checks in a later module (2026-08-03); it now plants itself in
// process.env for exactly this reason. Anything server-only added later must do the same.
// Stop the srv session and return once its server PROCESS is gone — the moment it can no longer
// write fleet.json or hold the port. Replaces a fixed 500 ms sleep that ~370 stops a run paid in
// full while the server exits in ~20 ms (measured 2026-09-13 on a scratch instance). The pid comes
// from the server's own fleet.pid, read BEFORE the kill; no pid (already stopped) returns at once.
// Bounded at 5 s, the same grace server.ts#claimInstanceLock gives a successor, so a server that
// is slow to die is still covered by the lock on the next boot.
export function stopSrv(): Promise<void> {
  return timed("boot", stopSrvUntimed);
}
async function stopSrvUntimed(): Promise<void> {
  let pid = 0;
  try { pid = Number.parseInt(readFileSync(`${ROOT}/fleet.pid`, "utf8").trim(), 10) || 0; } catch { /* none */ }
  await tmuxOut("kill-session", "-t", "srv");
  const alive = (): boolean => {
    if (pid <= 0 || pid === process.pid) return false;
    try { process.kill(pid, 0); return true; } catch { return false; }
  };
  for (let i = 0; i < 200 && alive(); i++) await Bun.sleep(25);
}

export function restartSrv(extra: Record<string, string> = {}, readiness?: BoundAgentWait): Promise<void> {
  return timed("boot", () => restartSrvUntimed(extra, readiness));
}
async function restartSrvUntimed(extra: Record<string, string>, readiness?: BoundAgentWait): Promise<void> {
  await stopSrv();
  const own = new Set(["FLEET_HOST", "FLEET_PORT", "FLEET_SOCK", "FLEET_TOKEN"]);
  const env = Object.entries(process.env)
    .filter(([k, v]) => k.startsWith("FLEET_") && !k.startsWith("FLEET_E2E_") && !own.has(k) && !(k in extra) && v)
    .concat(Object.entries(extra))
    .map(([k, v]) => `${k}='${String(v).replaceAll("'", "'\\''")}' `).join("");
  await tmuxOut("new-session", "-d", "-s", "srv",
    `cd '${ROOT}' && FLEET_STATE_DIR='${ROOT}' FLEET_HOST=${IP} FLEET_PORT=${PORT} FLEET_SOCK=${SOCK} ${env}exec bun server.ts >> server.log 2>&1`);
  // same 40 s bound as before, polled finer: a boot answers in ~160 ms, so a 250 ms step was most
  // of the wait
  for (let i = 0; i < 800; i++) {
    const ok = await get("/api/sessions").then((r) => r.ok).catch(() => false);
    if (ok) {
      if (readiness) await waitForBoundAgent(readiness);
      return;
    }
    await Bun.sleep(50);
  }
  throw new Error("srv never came back after restartSrv — the rest of this run would be meaningless");
}

// WAIT ON A FACT, NOT ON A CLOCK. `until` polls `pred` until it returns something truthy and hands
// that value back; a fixed `Bun.sleep(N)` in front of a tick, an event or a file either pays N in
// full while the fact arrives in a fraction of it, or — on a loaded machine — reads before the fact
// is there and turns the machine's timing into a red check. The ceiling is a BUDGET, not a guess at
// the fact's arrival, so it can be generous without costing a green run anything.
//
// Running out of budget THROWS `UntilTimeout`, its own class, and never returns a falsy value: a
// timeout that came back as `false` or `null` is indistinguishable from a predicate that answered
// "no", and that ambiguity is exactly how a missing fact gets read as a verdict (waitMerge's loud
// timeout, lane-helpers.ts, is the same doctrine). A caller whose check reports the miss catches
// the class and prints `.what` plus `.last` — the last observation `pred` left behind.
// A negative proof ("N ticks pass and nothing happens") is NOT this shape: it has no fact to wait
// for, and is left as the window it is (`afterTick` above).
export class UntilTimeout extends Error {
  constructor(readonly what: string, readonly timeoutMs: number, readonly last: string) {
    super(`until: ${what} did not hold within ${timeoutMs} ms${last ? ` — last: ${last}` : ""}`);
    this.name = "UntilTimeout";
  }
}
export async function until<T>(pred: () => T | Promise<T>,
  opts: { timeoutMs: number; stepMs?: number; what: string; last?: () => string }): Promise<NonNullable<T>> {
  const step = Math.max(10, opts.stepMs ?? 100);
  const deadline = Date.now() + opts.timeoutMs;
  for (;;) {
    const v = await pred();
    if (v) return v as NonNullable<T>;
    if (Date.now() >= deadline) throw new UntilTimeout(opts.what, opts.timeoutMs, opts.last?.() ?? "");
    await Bun.sleep(Math.min(step, Math.max(0, deadline - Date.now())));
  }
}

export interface AgentBinding {
  slot: number;
  openedAt: number;
  pane: string;
}
export interface BoundAgentObservation extends AgentBinding {
  agent: "alive" | "no-agent" | "no-pane" | "unprobed" | null;
}
export interface BoundAgentWait {
  binding: AgentBinding;
  timeoutMs: number;
  stepMs?: number;
  readSessions?: () => Promise<unknown>;
  readPane?: () => Promise<{ out: string; code: number }>;
  readCurrent?: () => AgentBinding | null;
  observe?: (actual: BoundAgentObservation) => void;
}
export class BoundAgentError extends Error {
  constructor(readonly reason: "probe-start" | "probe-read" | "occupant-changed" | "pane-changed" | "no-agent",
    readonly actual: string) {
    super(`bound agent readiness: ${reason} — ${actual}`);
    this.name = "BoundAgentError";
  }
}

// Test-only observation of one bound occupant; HTTP reachability remains restartSrv's default.
export async function waitForBoundAgent(opts: BoundAgentWait): Promise<BoundAgentObservation> {
  const binding = { ...opts.binding };
  if (!Number.isInteger(binding.slot) || binding.slot < 1 || !Number.isFinite(binding.openedAt)
    || binding.openedAt <= 0 || !/^%\d+$/.test(binding.pane)
    || !Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0)
    throw new BoundAgentError("probe-start", "invalid binding or budget");
  let last = "not observed";
  const fail = (reason: BoundAgentError["reason"]): never => { throw new BoundAgentError(reason, last); };
  const readCurrent = opts.readCurrent ?? (() => {
    const pane = Bun.spawnSync(["tmux", "-L", SOCK, "display-message", "-p", "-t", `=s${binding.slot}:`, "#{pane_id}"],
      { stdout: "pipe", stderr: "pipe" });
    const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { cwd?: unknown; openedAt?: unknown }> };
    const row = state.slots?.[String(binding.slot)];
    return row?.cwd && typeof row.openedAt === "number"
      ? { slot: binding.slot, openedAt: row.openedAt, pane: pane.exitCode === 0 ? pane.stdout.toString().trim() : "" } : null;
  });
  const assertCurrent = (): void => {
    const current = readCurrent();
    last = `${last}; ${JSON.stringify({ currentSlot: current?.slot ?? null,
      currentOpenedAt: current?.openedAt ?? null, currentPane: current && /^%\d+$/.test(current.pane) ? current.pane : null })}`;
    if (!current || current.slot !== binding.slot || current.openedAt !== binding.openedAt) return fail("occupant-changed");
    if (current.pane !== binding.pane) fail("pane-changed");
  };
  const readSessions = opts.readSessions ?? (async (): Promise<unknown> => {
    const response = await get("/api/sessions");
    if (response.status !== 200) {
      last = `http=${response.status}`;
      return fail("probe-read");
    }
    return response.json();
  });
  const readPane = opts.readPane ?? (() => tmuxOut("display-message", "-p", "-t", `=s${binding.slot}:`, "#{pane_id}"));
  const session = async (): Promise<BoundAgentObservation["agent"]> => {
    const body = await readSessions();
    assertCurrent();
    if (!body || typeof body !== "object" || !("slots" in body) || !Array.isArray(body.slots)) {
      last = "sessions=invalid";
      return fail("probe-read");
    }
    const rows = body.slots.filter((s): s is Record<string, unknown> =>
      !!s && typeof s === "object" && "id" in s && s.id === binding.slot);
    const row = rows.length === 1 ? rows[0] : undefined;
    const openedAt = typeof row?.openedAt === "number" && Number.isFinite(row.openedAt) ? row.openedAt : null;
    const agent = row?.agent === null || ["alive", "no-agent", "no-pane", "unprobed"].includes(String(row?.agent))
      ? row?.agent as BoundAgentObservation["agent"] : undefined;
    last = JSON.stringify({ slot: binding.slot, openedAt, agent: agent === undefined ? "invalid" : agent });
    if (!row || openedAt !== binding.openedAt) return fail("occupant-changed");
    if (agent === undefined) return fail("probe-read");
    if (agent === "no-agent") return fail("no-agent");
    if (agent === "no-pane") return fail("pane-changed");
    return agent;
  };
  const pane = async (): Promise<void> => {
    const actual = await readPane();
    assertCurrent();
    const id = /^%\d+$/.test(actual.out.trim()) ? actual.out.trim() : null;
    last = `${last}; ${JSON.stringify({ pane: id, paneCode: actual.code })}`;
    if (actual.code !== 0 || id !== binding.pane) fail("pane-changed");
  };
  try {
    const ready = await until(async () => {
      assertCurrent();
      // Bracket both external readers: a sessions await may recycle the pane, and a tmux await
      // may replace the occupant. No cached answer from before either await grants readiness.
      const before = await session();
      await pane();
      const agent = await session();
      await pane();
      const actual = { ...binding, agent };
      opts.observe?.(actual);
      return before === "alive" && agent === "alive" ? actual : null;
    }, { timeoutMs: opts.timeoutMs, stepMs: opts.stepMs, what: `bound agent readiness slot ${binding.slot}`, last: () => last });
    assertCurrent();
    return ready;
  } catch (error) {
    if (error instanceof BoundAgentError || error instanceof UntilTimeout) throw error;
    return fail("probe-read");
  }
}

// the owner token never rides in the URL (server/auth.ts#tokenFrom): an owner socket sends it as a bearer (ownerWs). The URL ends in "?",
// so a caller appends "&cols=…" as before
export const wsUrl = (slot: number): string => `ws://${IP}:${PORT}/ws/${slot}?`;
// Bun's WebSocket client accepts { headers } as a second arg — the DOM lib types don't
export const wsWithHeaders = (url: string, headers: Record<string, string>): WebSocket =>
  new (WebSocket as unknown as new (u: string, opts: { headers: Record<string, string> }) => WebSocket)(url, { headers });
export const ownerWs = (url: string): WebSocket => wsWithHeaders(url, { authorization: `Bearer ${TOKEN}` });

// how many times the 🔍 review stand-in ran WITH THIS cwd — it appends its working directory
// (the reviewed lane's worktree) per spawn, so "the cache served it" / "auto-③ fired once" /
// "this slot was never reviewed" are all checked as facts, per lane, immune to what the auto
// path is doing on other lanes at the same moment.
export const reviewRunsFor = (cwd: string): number => {
  try {
    return readFileSync(`${ROOT}/reviewruns`, "utf8").split("\n").filter((l) => l === cwd).length;
  } catch { return 0; }
};

// the last prompt the review stand-in received for THIS lane — cwd-keyed blocks, so concurrent
// auto-③ runs on other lanes can never be mistaken for ours. "" when no run was captured.
export const lastReviewPromptFor = (cwd: string): string => {
  try {
    const blocks = readFileSync(`${ROOT}/reviewprompts`, "utf8").split("===REVIEWPROMPT ")
      .filter((b) => b.startsWith(`${cwd}===\n`));
    const last = blocks[blocks.length - 1];
    return last ? (last.slice(cwd.length + 4).split("\n===ENDPROMPT===")[0] ?? "") : "";
  } catch { return ""; }
};

export interface PromptLogEntry {
  ts: number; slot: number; cwd: string | null; label: string | null; source: string; text: string;
  // occupant attribution (unconditional since the send-receipt cut) + the optional delivery
  // identity only a receipt-minting surface writes. Optional here because the journal is
  // append-only and older lines predate every one of them.
  openedAt?: number; sessionId?: string | null; sendId?: string; delivery?: string;
}
export const plogPath = `${ROOT}/streams/prompts.jsonl`;
// A log that does not exist yet is an EMPTY log, not a crash: the server creates the file on the
// first prompt it delivers, so a shard that runs no send-heavy family before its first plogRead
// (lanes-lifecycle in `--shard 2/4`, 2026-09-13) would otherwise die on ENOENT and take every
// later check with it. A count that stays 0 across a send still fails its check — honestly.
// A concurrent append can expose its final record before the terminating newline reaches the
// reader. Only that torn tail is absent; corruption between complete records still aborts loudly.
export const plogRead = async (path = plogPath): Promise<PromptLogEntry[]> => {
  const f = Bun.file(path);
  if (!(await f.exists())) return [];
  const text = await f.text();
  const lines = text.trim().split("\n").filter(Boolean);
  const entries: PromptLogEntry[] = [];
  for (const [index, line] of lines.entries()) {
    try {
      entries.push(JSON.parse(line) as PromptLogEntry);
    } catch (error) {
      if (index !== lines.length - 1 || text.endsWith("\n")) throw error;
    }
  }
  return entries;
};

export const readText = async (p: string): Promise<string> => {
  try {
    return await Bun.file(p).text();
  } catch {
    return "";
  }
};

// Read an env var out of a live pane, deterministically. A pane probe is a three-way race — the
// send-keys can land before the shell accepts input (silently dropped), the capture can land
// before the output has rendered, and a stale line from an earlier probe can be mistaken for
// this one's answer. So: a UNIQUE marker per call (never matches an earlier probe), a
// line-anchored match (never matches the command echo, which starts with `printf`), and
// send-keys RETRIED until the marked output line appears or the deadline passes. Returns the
// variable's value ("" when it is unset — the assertion its callers make) or null if the pane
// never answered, which is a harness failure, not an absent variable.
//
// FOURTH RACER, and it is not a race at all — the PANE'S WIDTH. capture-pane returns the pane's
// physical rows, so an answer longer than the pane is wide arrives as two lines and the anchored
// match never fires: the probe then times out and reports null, which reads as "the pane never
// answered". Measured 2026-08-07 on a 55-column pane (e2e/slots.ts resizes slot 2 to 55 for the
// reseed checks): `envprobe-fleet-self-token-N=[<32 hex>]` is 63 characters, wrapped, invisible —
// while the same probe for a 1-character value on the same pane answered instantly. The trap was
// dormant only because every value probed here used to be short or empty. `-J` joins wrapped
// lines back into one logical line, which is what the caller means by "the line the pane printed"
// (and it trims trailing whitespace, closing the same hole for a `$`-anchored match).
//
// …AND `-J` HAS ITS OWN EDGE: when prompt plus the typed command is EXACTLY as wide as the pane,
// readline wraps at the margin, tmux marks the echo row as wrapped, and `-J` glues the answer onto
// the echo — the anchored match never fires and the probe reads null (measured 2026-10-13: 21 of 49
// FAIL lines in the workhorse scratch runs, whose prompt carries the run path; a 200-column lane pane).
// The leading `\n` puts the answer on a row of its own after any echo, wrapped or not.
let probeSeq = 1;
export function paneEnv(target: string, varName: string, timeoutMs = 20_000): Promise<string | null> {
  return timed("tmux", () => paneEnvUntimed(target, varName, timeoutMs));
}
async function paneEnvUntimed(target: string, varName: string, timeoutMs: number): Promise<string | null> {
  const marker = `envprobe-${varName.toLowerCase().replaceAll("_", "-")}-${probeSeq++}`;
  // `:` admitted for FLEET_SELF_URL (http://host:port); still no quote, space or `$` a pane could echo back
  const line = new RegExp(`^${marker}=\\[([0-9a-zA-Z._/:-]*)\\]$`, "m");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await tmuxOut("send-keys", "-t", target, `printf '\\n${marker}=[%s]\\n' "$${varName}"`, "Enter");
    for (let i = 0; i < 30 && Date.now() < deadline; i++) {
      const m = line.exec((await tmuxOut("capture-pane", "-t", target, "-p", "-J")).out);
      if (m) return m[1];
      await Bun.sleep(100);
    }
  }
  return null;
}

// WHAT A PANE WAS DOING when paneEnv's null came back — for a caller's check detail, never for a
// decision. paneEnv itself stays a pure probe (its other callers keep their exact behaviour); a
// caller that has to say WHY a pane never answered asks this afterwards. Every field is a tmux
// format or a process NAME (`ps -o comm=`, never a command line: a pane's shell string carries the
// self-credentials by construction), and the screen rows pass through redactPaneText, so no token
// value reaches a detail, a log or the trail. `resolvesTo` is the session:pane tmux picks for the
// caller's target, which is the only way to see a probe typed into a pane other than the one meant.
export const redactPaneText = (text: string): string =>
  text.replace(/[0-9a-fA-F]{32,}/g, "[redacted]").replace(/(TOKEN=)\S+/g, "$1[redacted]");
export async function paneProbeDiag(target: string, lines = 12): Promise<Record<string, unknown>> {
  const fmt = "#{session_name}:#{pane_id} cmd=#{pane_current_command} pid=#{pane_pid} dead=#{pane_dead} mode=#{pane_in_mode} size=#{pane_width}x#{pane_height}";
  const shown = await tmuxOut("display-message", "-p", "-t", target, fmt);
  const pid = /pid=(\d+)/.exec(shown.out)?.[1] ?? "";
  const kids = pid ? new TextDecoder().decode(Bun.spawnSync(["pgrep", "-P", pid]).stdout).trim().split("\n").filter(Boolean) : [];
  const names = kids.map((k) => new TextDecoder().decode(Bun.spawnSync(["ps", "-o", "comm=", "-p", k]).stdout).trim());
  const cap = await tmuxOut("capture-pane", "-t", target, "-p", "-J");
  const tail = cap.out.replace(/\n+$/, "").split("\n").slice(-lines).map(redactPaneText);
  return { pane: shown.code === 0 ? shown.out.trim() : `display-message exit ${shown.code}`, children: names, tail };
}

// The srv pane's OWN process environment, one named variable at a time, WITH A CONTROL — so that
// "this variable is not set" and "this process's environment could not be read at all" are
// different answers rather than the same silence. paneEnv() cannot serve here: the srv pane execs
// `bun server.ts` outright, so there is no shell in it to print anything.
//
// Readability is decided by a variable the spawn line ALWAYS carries (FLEET_PORT), never by
// whether the asked-for name turned up. Without that control an unreadable environment would
// report every variable as absent, and a probe would pass for the wrong reason — the exact shape
// CLAUDE.md's "a probe that could not run must fail as ITSELF" rule is about.
//
// Only the asked-for assignment is ever returned. A process line in this fleet carries the scoped
// self-credentials by construction (ensureSlot bakes them into the pane's shell string), so the
// raw line must never travel into a check detail, a log or a transcript.
export async function srvEnv(varName: string): Promise<{ readable: boolean; value: string | null }> {
  const { out: pidOut } = await tmuxOut("list-panes", "-t", "srv", "-F", "#{pane_pid}");
  const pid = (pidOut.trim().split("\n")[0] ?? "").trim();
  if (!/^\d+$/.test(pid)) return { readable: false, value: null };
  let tokens: string[] = [];
  try { // Linux: exact and NUL-delimited, so a value containing spaces survives
    tokens = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
  } catch { // macOS: `ps eww` prints the environment after the command, space-separated
    const p = Bun.spawnSync(["ps", "eww", "-p", pid, "-o", "command="]);
    tokens = new TextDecoder().decode(p.stdout).split(/\s+/);
  }
  const hit = tokens.find((t) => t.startsWith(`${varName}=`));
  return { readable: tokens.some((t) => t.startsWith("FLEET_PORT=")),
    value: hit === undefined ? null : hit.slice(varName.length + 1) };
}

// --- the codex pane stand-in ------------------------------------------------------------------
// A live process in a pane that renders ONE measured screen and then stays there, so the screen
// families (Program-MAIN founding, the dispatch readiness tail) can drive a codex slot without a
// real TUI. It has to survive the PROCESS probe as well as the screen one: server.ts's codex
// adapter declares `comms: ["codex", "node"]`, and a pane whose process is not one of those reads
// `not-alive` at every delivery gate before any screen is ever captured.
//
// It used to be `node -e '<print>; setInterval(…)'`, which made that whole family depend on a
// runtime this repo declares nowhere. Measured 2026-08-30 on the Debian 13 workhorse (no node
// installed): `respawn-pane` still exits 0 — it only hands the command to a shell — the command
// dies at once, the pane and its tmux session die with it, and every later gate answers
// `Program-MAIN delivery held (not-alive)`. The founding fixture reported SUCCESS while it had
// just destroyed the slot it was arranging; 80+ checks went red behind it and the run aborted in
// the game-maker family. Two failures in one: an undeclared dependency, and a probe that could
// not run reporting as the thing it was measuring.
//
// The stand-in is a system binary (`sleep` then, `cat` now) reached through a symlink NAMED codex — one path on both platforms,
// no branch, and no weakening: the pane holds a real live process, and the name the probe finds
// is the harness's own rather than node's borrowed one. `comm` is taken from the exec path on
// both (measured: Linux answers `codex`, macOS answers the full symlink path, which
// paneAgentAt's `split("/").pop()` reduces to the same word).
//
// THE STAND-IN READS ITS INPUT, as a real harness does. Since 23.11. the symlink points at `cat`, which plantScreen
// runs with its output to /dev/null on a tty without line editing (`stty -icanon`); the tty still echoes what is
// typed, so the screen is the same as before. `sleep` never read: macOS keeps at most about 1 KB of unread input in a
// pane (MAX_INPUT/MAX_CANON 1024, Linux 4096) and drops the rest unechoed, so a founding brief over 1 KB lost its carry
// on the Mac (maengel.md rows 333 and 410). Codex and Claude Code read their pane raw and have no such limit.
let standInPath: string | null = null;
export function standInBin(): string {
  if (standInPath) return standInPath;
  // outside ROOT on purpose: ROOT is a git repo the server reads head facts out of, and this is
  // not the suite's business to leave in it
  const dir = `${tmpdir()}/fleet-e2e-standin-${process.pid}`;
  mkdirSync(dir, { recursive: true });
  const bin = `${dir}/codex`;
  const target = Bun.which("cat");
  if (!target) throw new Error("no `cat` on PATH — the codex pane stand-in cannot be built");
  try { symlinkSync(target, bin); } catch { /* an earlier call in this run built it */ }
  standInPath = bin;
  return bin;
}

// Replace slot `slot`'s pane with the stand-in and PROVE it took. Two separate failures, both
// reported as THEMSELVES rather than as whatever the caller was about to measure:
//   · respawn-pane answers non-zero for a pane that does not exist yet — the slot is published
//     (cwd + label) before openSlot's ensureSlot has created it, so retry inside the boot grace
//     (docs/messungen/acp18-fleet-frame-rot-2026-08-21.md);
//   · respawn-pane answers ZERO for a command the shell then fails to run, which is how a missing
//     interpreter used to pass for a planted screen. So the screen is read back off the pane.
// Returns false when the fixture could not be arranged, having filed its own red row.
//
// EXACTLY ONE ROW PER CALL, AND THE SLOT NUMBER IS NOT IN THE NAME. Until 2026-09-09 this probe
// called check() only in its two failure branches: its names carried no green row, EVER, so a rate
// computed over the register read 12 red / 12 rows = 100 % and looked like a hard regress with the
// denominator equal to the numerator by construction — and `pane s8` in the name split the same
// family across a name per slot (docs/verify-tiering.md §11.2u, the measurement defect). The
// success row is what makes the family countable; the slot moves into the detail, which is where a
// per-instance fact belongs. The respawn failure still files under its OWN name and writes NO
// rendered row: a probe that could not run must fail as ITSELF, not as the thing it would measure.
export async function plantScreen(slot: number, screen: string, family = "founding fixture"): Promise<boolean> {
  const cmd = `printf '%s\\n' '${screen.replaceAll("'", "'\\''")}'; stty -icanon; exec '${standInBin()}' >/dev/null`;
  const started = Date.now();
  let last: { out: string; code: number } = { out: "", code: -1 };
  for (let i = 0; i < 60; i++) {
    last = await tmuxOut("respawn-pane", "-k", "-t", `s${slot}`, cmd);
    if (last.code === 0) break;
    await Bun.sleep(50);
  }
  if (last.code !== 0) {
    check(`${family}: pane accepted the harness screen`, false, `s${slot}: respawn-pane exited ${last.code}`);
    return false;
  }
  const firstLine = screen.split("\n")[0] ?? screen;
  for (let i = 0; i < 100; i++) {
    const cap = await tmuxOut("capture-pane", "-t", `s${slot}`, "-p", "-J");
    if (cap.code === 0 && cap.out.includes(firstLine)) {
      check(`${family}: pane rendered the harness screen`, true,
        `s${slot} after ${i + 1} round(s), ${Date.now() - started}ms`);
      return true;
    }
    await Bun.sleep(50);
  }
  const alive = (await tmuxOut("has-session", "-t", `s${slot}`)).code === 0;
  check(`${family}: pane rendered the harness screen`, false,
    `s${slot}: ${alive ? "pane alive but the screen never rendered" : "the pane died with the command"}`);
  return false;
}

// The SAME read-back as plantScreen, WITHOUT its kill — for a pane that already runs the stand-in
// and only needs a different screen on it. `respawn-pane -k` opens a window in which the pane runs
// neither the old command nor the new one, and every founding rail answers ONE un-retried
// claudeAlive probe by killing the slot (server.ts#handleSelfSucceed, generic branch): a fixture
// that plants a LATE screen with a respawn is racing that probe, and it lost 16 of 116 local runs
// doing so (docs/verify-tiering.md §11.2u). A running process is not needed to change the SCREEN:
// the pane's tty echoes send-keys (measured 2026-09-09 against the stand-in), so the screen moves
// while the process the probe reads stays exactly where it was. Same one-row-per-call rule as
// plantScreen, and the same reason for it.
export async function typeScreen(slot: number, screen: string, family = "founding fixture"): Promise<boolean> {
  const started = Date.now();
  const typed = await tmuxOut("send-keys", "-l", "-t", `s${slot}`, screen);
  if (typed.code !== 0) {
    check(`${family}: pane accepted the typed harness screen`, false, `s${slot}: send-keys exited ${typed.code}`);
    return false;
  }
  await tmuxOut("send-keys", "-t", `s${slot}`, "Enter");
  const firstLine = screen.split("\n")[0] ?? screen;
  for (let i = 0; i < 100; i++) {
    const cap = await tmuxOut("capture-pane", "-t", `s${slot}`, "-p", "-J");
    if (cap.code === 0 && cap.out.includes(firstLine)) {
      check(`${family}: pane rendered the typed harness screen`, true,
        `s${slot} after ${i + 1} round(s), ${Date.now() - started}ms`);
      return true;
    }
    await Bun.sleep(50);
  }
  const alive = (await tmuxOut("has-session", "-t", `s${slot}`)).code === 0;
  check(`${family}: pane rendered the typed harness screen`, false,
    `s${slot}: ${alive ? "pane alive but the typed screen never echoed" : "the pane died before the screen was typed"}`);
  return false;
}
