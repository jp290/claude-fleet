// Helpers shared by every worktree-lane check module: the fake merge agent's mode file, the
// two deterministic waits (async merge job settled / pane idle past the land gate), and the
// verdict shape they return.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { check, get, post, tmuxOut, REPO, ROOT, type PromptLogEntry } from "./harness";

// A land waits for Fleet's own last word to its lane. A report the MAIN accepts while its lane is
// busy is typed into the lane's pane at the lane's next REPORT_DECISION_IDLE_MS (3 s) of quiet
// (server.ts#deliverFleetReportDecision). A ready wait that asks only for 1.5 s of quiet passes
// inside that window, the paste then lands between the wait and the land, and the door reads the
// pane idle for ~60 ms and answers 409 "not done-looking (no signal)" (e2e/merge.ts reland and
// 3b-note, red on and off on the workhorse and the Mac, 2026-11-08). So a wait after an accept also
// asks for the carried decision itself: its line in the prompt log, at least `quietMs` old.
export const decisionCarried = (log: PromptLogEntry[], cwd: string | null | undefined, reportId: string,
  now: number, quietMs = 1500): boolean =>
  !!cwd && !!reportId && log.some((e) => e.cwd === cwd && e.source === "auto"
    && e.text.includes(`[fleet-report ${reportId}]`) && now - e.ts >= quietMs);

export const exists = (p: string): boolean => { try { statSync(p); return true; } catch { return false; } };
export const setMergeMode = (m: string) => Bun.write(`${REPO.replace(/\/[^/]+$/, "")}/mergemode`, m);
// merge is an async job — poll GET until the run settles; a 400 means the slot was
// torn down (the job landed the lane), which IS the success signal for `do`
// `ok: null` is the SKIPPED state — the command declined to verify this tree (server.ts,
// VERIFY_SKIP_EXIT). Distinct from ok:false (ran, failed) and from an absent field (no command
// configured), and the type has to carry it or the checks below cannot tell a skip from a pass.
// `timedOut` and `waitedOut` split ok:null three ways — the command DECLINED (skip), our clock
// killed it while it was WORKING, or our clock killed it while it was still QUEUED behind the suite
// mutex and it never started at all. All three are "nothing was measured" and all three stop the
// land; the last two say nothing whatever about the tree, and the last one not even "slow".
// The timing fields are optional here for the same reason they are on the server: a verdict
// deserialized from an older record carries none of them.
export type VerifyField = { cmd: string; ok: boolean | null; out: string; at: number; mainSha: string; stale?: boolean;
  timedOut?: true; waitedOut?: true; serverDown?: true; startedAt?: number; ms?: number; waitMs?: number; waitPartial?: true;
  exitCode?: number | null; proportional?: boolean; steps?: string[] };
// `cleanReview` is the ② advisory reviewer's verdict, present only when FLEET_CLEAN_REVIEW gates
// (fleet-e2e-clean-review.ts's gate phase). Optional, so the modules that never see it are unaffected.
// `conflicted` is the files whose resolution no human has seen yet — set on the conflict path, and
// carried forward onto a re-run's verdict when main moved and the resolution replayed cleanly.
export type MergeVerdict = { status: string; detail: string; landed: boolean;
  mainSha?: string; candidateSha?: string; diffHash?: string;
  verify?: VerifyField; landError?: string; repairRounds?: number; conflicted?: string[];
  // the typed half of a refusal (server.ts, lane-signals.ts#MergeErrorReason) and how many rounds
  // it took. Read by the hub checks, which have to tell "the other lander won" from "the hub never
  // answered" — and those two differ ONLY in this field, never in the prose beside it.
  errorReason?: string; ffRounds?: number;
  cleanReview?: { verdict: string; reason: string } };
// Poll the async merge job until it settles. The old bound (100×100ms = 10s) was too tight:
// a real-git land (rebase + verify + ff + teardown) under concurrent load can overrun 10s, and
// the loop then returned {gone:false,last:null} — INDISTINGUISHABLE from a legit "not landed"
// verdict, so a slow success read as a spurious failure (the ref-advance flake). Two-part fix:
//  1. Right-sized bound: WAIT_MERGE_MS is a generous test-harness ceiling. The server caps the
//     only genuinely-slow merge step (agent verify) at MERGE_TIMEOUT_MS (server.ts, ≥60s,
//     default 480s), so a legit job never runs longer than that; 60s comfortably covers the
//     git-under-load worst case the isolated suite actually exercises (empirically ≤~1.5s),
//     while staying far below the server cap so a real deadlock still surfaces quickly.
//  2. LOUD timeout: on exhausting the bound we THROW, not silently return null. A slow-but-
//     successful land just waits longer; a genuinely hung merge fails visibly and can never be
//     mistaken for a real verdict. That distinction is the whole point.
const WAIT_MERGE_MS = 60_000;
const WAIT_MERGE_STEP_MS = 100;
// `requireVerdict` is the ONE behavioural difference between this and the copies the single-file
// harnesses used to carry, and it is a real disagreement, not drift — so it is a parameter with
// both readings written down rather than a silent unification:
//   false (default, the main suite): settle as soon as the job stops running. Its callers use
//     `last: null` with `gone: false` as a meaningful outcome — a merge that was refused and never
//     started a job — and requiring a verdict would turn that into a 60s hang and a throw.
//   true (the clean-review / post-land-audit harnesses): `!running` with a null `last` is the
//     started-but-not-yet-recorded lag, not "done". Those harnesses always fire a job that MUST
//     produce a verdict, so returning the lag as a null verdict reads as a spurious failure.
export const waitMerge = async (slot: number, opts: { requireVerdict?: boolean } = {}): Promise<{ gone: boolean; last: MergeVerdict | null }> => {
  const iters = Math.ceil(WAIT_MERGE_MS / WAIT_MERGE_STEP_MS);
  for (let i = 0; i < iters; i++) {
    const r = await get(`/api/slots/${slot}/merge`);
    if (r.status === 400) return { gone: true, last: null };
    const j = (await r.json()) as { running: boolean; last: MergeVerdict | null };
    if (!j.running && (!opts.requireVerdict || j.last !== null)) return { gone: false, last: j.last };
    await Bun.sleep(WAIT_MERGE_STEP_MS);
  }
  throw new Error(`waitMerge timed out after ${WAIT_MERGE_MS / 1000}s for slot ${slot} — merge job never settled (genuine hang, not a verdict)`);
};

// FIX 9 adds an idle gate: a merge is refused while the pane produced output within
// MERGE_IDLE_MS (3s in production). A freshly-spawned lane pane emits its shell prompt, so wait until
// the slot's lastOutput is stale enough before firing a merge that must start a job.
// Deterministic: polls the server's own clock/lastOutput, returns the instant it clears.
// Read back off the SAME env the server got (FLEET_MERGE_IDLE_MS, parsed and floored as server.ts
// does), so the wait and the gate are one number — a harness that sets no knob keeps 3000.
export const MERGE_IDLE_MS = Math.max(500, Number(process.env.FLEET_MERGE_IDLE_MS ?? 3000) | 0);
// ...and the OTHER idle threshold, which is a DIFFERENT number and not interchangeable with it.
// The lane predicates (done-looking, host-commit-looking) that `program-phase.ts` projects over are
// evaluated against `server.ts#AUTO_REVIEW_IDLE_MS` — `programExecutionView` passes it as
// `idleThresholdMs` — while MERGE_IDLE_MS above gates the LAND. A fixture that waits on the merge
// gate and then asserts a PROJECTION is coupled to the wrong one; it merely looked right while the
// merge gate (3 000/2 000) happened to be the wider of the two, and stopped the moment the suite
// took it to its 500 ms floor. Same parse, same default as the server, for the same reason.
export const AUTO_REVIEW_IDLE_MS = Number(process.env.FLEET_AUTO_REVIEW_IDLE_MS ?? 60_000) | 0;
// THE SILENT HALF, for the one caller that is allowed to fail here: it polls, and it SAYS whether
// the gate cleared. Everything below is built on the difference between "idle" and "I stopped
// asking" — for twelve seconds those two returned identically, and the check that fired next
// reported the missed gate as its OWN failure (docs/verify-tiering.md §11.2n; 11 of 655 rows
// across eleven trees, 1,7 %, four of them before the land that was blamed for it).
export interface MergeSettle { ok: boolean; idleMs: number | null; waitedMs: number; rounds: number; gateMs: number }
export const trySettleForMerge = async (slot: number): Promise<MergeSettle> => {
  const t0 = Date.now();
  let idleMs: number | null = null;
  for (let i = 0; i < 80; i++) {
    const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: { id: number; lastOutput: number }[] };
    const sl = sx.slots.find((x) => x.id === slot);
    idleMs = sl ? sx.now - sl.lastOutput : null;
    if (idleMs !== null && idleMs >= MERGE_IDLE_MS)
      return { ok: true, idleMs, waitedMs: Date.now() - t0, rounds: i + 1, gateMs: MERGE_IDLE_MS };
    await Bun.sleep(150);
  }
  return { ok: false, idleMs, waitedMs: Date.now() - t0, rounds: 80, gateMs: MERGE_IDLE_MS };
};

// ...and the half every fixture calls. It NAMES the precondition when it could not be established,
// in a row of its own, so the red belongs to the gate that was never cleared and not to whichever
// check ran next. Deliberately NOT a throw: the runner has no per-family catch (fleet-e2e.ts, the
// `finally` only prints), so a throw here would end the whole run over one unsettled pane and
// discard every family after it — a worse trade than one honest FAIL plus its collateral.
// Silent on success: a passing row per call would add ~140 rows saying nothing, and on the happy
// path the checks that follow ARE the measurement of this precondition.
export const settleForMerge = async (slot: number): Promise<MergeSettle> => {
  const st = await trySettleForMerge(slot);
  if (!st.ok)
    check(`lane-helpers: the merge idle gate cleared for slot ${slot} before the checks that follow`, false,
      `PRECONDITION NOT ESTABLISHED after ${st.rounds}×150 ms (${st.waitedMs} ms): `
      + `${st.idleMs === null ? "slot absent from /api/sessions" : `idle=${st.idleMs}ms`} < gate=${st.gateMs}ms`
      + " — a merge check failing below is this gate's collateral until proven otherwise (docs/verify-tiering.md §11.2n)");
  return st;
};

// --- ② the AUTHOR-path fixture: make ONE lane pane look like a live claude ---------------------
// The author path asks the STRICT alive question (server.ts, paneAgentAt with AUTHOR_COMMS) rather than the waived
// one, precisely because it pastes a prose brief and a non-claude pane would run prose as shell
// commands. This whole suite boots the server with FLEET_CMD=true (e2e-isolated.sh), so every lane
// pane runs a bare shell and that question answers "no" — which is why every OTHER merge check in
// this suite still exercises the throwaway-resolver FALLBACK, unchanged.
//
// To cover the author path itself, satisfy the server's predicate for exactly one pane instead of
// changing FLEET_CMD for the whole run (which would re-point every alive gate, self-heal and
// dispatch check in the suite at a different code path). paneAgentAt reads `ps -o comm=` of the
// pane pid and matches the BASENAME against /^claude/ — so a `claude` that is really /bin/cat,
// exec'd in the pane, is a live "claude" by the server's own definition, and one that also behaves
// usefully: it keeps the pane alive and echoes whatever is pasted into it, so the brief's arrival
// is observable in the pane's own output.
//
// HOW the `claude` is made is platform-dependent, and both halves are load-bearing — this suite
// also runs on Debian inside ./ops/docker-verify.sh (docs/container.md), so a macOS-only trick here
// would break that run silently:
//   · macOS → SYMLINK. A copied platform binary is SIGKILLed (its signature does not survive a
//     plain cp — measured here: exit 137 and a pane dead on the spot), and `ps -o comm=` on a
//     symlinked exec reports the LINK's own path, which is exactly the name this needs.
//   · Linux → COPY. Nothing rejects the copy there, and /proc/<pid>/comm (what `ps -o comm=`
//     prints) is the basename of the executed FILE — so the copy must carry the name, a symlink
//     would report its target instead.
// chmod is deliberately absent from the symlink branch: it would follow the link onto /bin/cat.
//
// Deterministic, not timed: send-keys is RETRIED until the server's predicate actually answers yes
// (the shell can drop a keystroke sent before it is ready), and the predicate itself is polled —
// never a sleep-then-look, which is the shape of the pane flake this suite removed.
const paneRunsClaude = async (target: string): Promise<boolean> => {
  const p = await tmuxOut("display-message", "-p", "-t", target, "#{pane_pid}");
  const pid = Number(p.out.trim());
  if (!pid) return false;
  const ps = Bun.spawn(["ps", "-o", "comm=", "-p", String(pid)], { stdout: "pipe", stderr: "pipe" });
  const comm = (await new Response(ps.stdout).text()).trim();
  await ps.exited;
  return (comm.split("/").pop() ?? "").startsWith("claude");
};
export const fakeClaudeInPane = async (slot: number, timeoutMs = 20_000): Promise<boolean> => {
  const bin = `${ROOT}/fakeclaude/claude`;
  if (!existsSync(bin)) {
    mkdirSync(dirname(bin), { recursive: true });
    if (process.platform === "darwin") symlinkSync("/bin/cat", bin);
    else { copyFileSync("/bin/cat", bin); chmodSync(bin, 0o755); }
  }
  const target = `s${slot}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // `exec` replaces the shell, so the PANE PID itself becomes the fake claude — that is the first
    // branch of paneAgentAt and needs no child walk to be found.
    await tmuxOut("send-keys", "-t", target, `exec '${bin}'`, "Enter");
    for (let i = 0; i < 30 && Date.now() < deadline; i++) {
      if (await paneRunsClaude(target)) return true;
      await Bun.sleep(100);
    }
  }
  return false;
};

// --- ② THE PRECONDITION THE FIXTURE ASSUMED AND NEVER READ BACK -------------------------------
// `wakeAuthor` asks TWO questions before it hands a conflict to the author, and the fixture above
// establishes exactly one of them: fakeClaudeInPane satisfies the STRICT alive probe, and
// settleForMerge is supposed to satisfy the IDLE gate (canDeliver, idleMs: MERGE_IDLE_MS). Either
// answer turns into the same fallback, and the fallback's verdict ("blocked", the throwaway
// resolver's own answer) names NEITHER — which is why one lost gate used to arrive as fourteen
// unrelated red lines.
//
// This reads both back, at the one instant that decides: immediately before the merge POST. The
// alive half replicates paneAgentAt's mechanism rather than asking the server, because the server's
// own per-slot reading (agentInfo) is computed with commsFor(), and this suite's FLEET_CMD=true
// makes that "unprobed" for every pane — it cannot answer the strict question wakeAuthor asks.
// The idle half reads the server's OWN clock — `now` and `lastOutput` out of the SAME
// /api/sessions answer — because that is literally the subtraction canDeliver performs, and taking
// both from one response keeps this request's own latency out of the result.
//
// Reading it back is the whole point: the loop above uses `trySettleForMerge`, the silent half, and
// tolerates its failure by design — so a fixture that only CALLS it cannot tell "idle" from "I
// stopped asking" — and neither can the fourteen checks that then run on its word. (The loud half,
// `settleForMerge`, now writes its own FAIL row instead; this function answers for BOTH gates and
// therefore keeps the silent one.)
export interface AuthorGates { alive: boolean; idle: boolean; comm: string; panePid: number;
  idleMs: number | null; gateMs: number; tail: string }
export const probeAuthorGates = async (slot: number): Promise<AuthorGates> => {
  const target = `s${slot}`;
  const p = await tmuxOut("display-message", "-p", "-t", target, "#{pane_pid}");
  const panePid = Number(p.out.trim());
  let comm = "";
  if (panePid) {
    const ps = Bun.spawn(["ps", "-o", "comm=", "-p", String(panePid)], { stdout: "pipe", stderr: "pipe" });
    comm = (await new Response(ps.stdout).text()).trim();
    await ps.exited;
  }
  const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: { id: number; lastOutput: number }[] };
  const sl = sx.slots.find((x) => x.id === slot);
  const idleMs = sl ? sx.now - sl.lastOutput : null;
  // the last two painted lines, so a pane that lost its agent SHOWS what it lost it to
  const cap = (await tmuxOut("capture-pane", "-t", target, "-p")).out.trimEnd().split("\n");
  return { alive: (comm.split("/").pop() ?? "").startsWith("claude"), idle: idleMs !== null && idleMs >= MERGE_IDLE_MS,
    comm, panePid, idleMs, gateMs: MERGE_IDLE_MS, tail: cap.slice(-2).join(" ⏎ ").slice(-200) };
};

// Establish BOTH gates, or say which one could not be established. Bounded and deterministic: each
// round re-runs the wait and re-reads the answer, and the caller POSTs with nothing in between —
// the residual window is one request, which is as small as a test outside the server can make it.
export const settleForAuthorMerge = async (slot: number, rounds = 4): Promise<AuthorGates> => {
  let g = await probeAuthorGates(slot);
  for (let i = 0; i < rounds && !(g.alive && g.idle); i++) {
    // the SILENT half on purpose: this loop expects to fail and re-probes, and it reports both
    // gates itself below — a FAIL row per round would redden runs this function then settles.
    await trySettleForMerge(slot);
    g = await probeAuthorGates(slot);
  }
  return g;
};

// The server's OWN testimony about which gate refused. mergeJob logs it (server.ts, "conflict
// resolution fell back to the throwaway resolver — <gate>") and then drops it: the "blocked"
// verdict carries no `fellBack` prefix, only the "resolved" one does. So the one datum that decides
// this family lives in the instance's server.log and nowhere in any API answer. Read from the TAIL
// and filtered to the slot, because every other merge check in this suite legitimately falls back
// (FLEET_CMD=true panes hold no claude) and writes the same sentence.
// The mark is a DECODED length, never statSync().size: this log is full of em dashes — these very
// lines carry one — and slicing a decoded string by a BYTE offset drops characters off the front of
// the window (the same skew e2e/programs.ts §3867 names).
export const serverLogMark = (): number => { try { return readFileSync(`${ROOT}/server.log`, "utf8").length; } catch { return 0; } };
export const authorFallbackGates = (slot: number, since: number): string[] => {
  try {
    const log = readFileSync(`${ROOT}/server.log`, "utf8").slice(since);
    return [...log.matchAll(/^slot (\d+): conflict resolution fell back to the throwaway resolver — (.+)$/gm)]
      .filter((m) => Number(m[1]) === slot).map((m) => m[2]!);
  } catch { return []; }
};

// --- seeding and driving a lane, for the harnesses that bring their OWN repo -------------------
// The main suite gets its throwaway repo from the wrapper (FLEET_E2E_REPO) and opens lanes inside
// its check modules. fleet-e2e-clean-review.ts and fleet-e2e-postland-audit.ts each build their own
// repo and drive lanes through the SAME clean+green auto-land path, and each carried a near-verbatim
// copy of the three functions below.

export interface Lane { slot: number; cwd: string; branch: string }

// `-b main` because the lane/land path names main explicitly; gpgsign off because a signing prompt
// in a test repo would hang the run.
export const seedRepo = async (dir: string): Promise<void> => {
  spawnSync("git", ["init", "-q", "-b", "main", dir]);
  spawnSync("git", ["-C", dir, "config", "user.email", "t@t"]);
  spawnSync("git", ["-C", dir, "config", "user.name", "t"]);
  spawnSync("git", ["-C", dir, "config", "commit.gpgsign", "false"]);
  await Bun.write(`${dir}/seed.txt`, "seed\n");
  spawnSync("git", ["-C", dir, "add", "seed.txt"]);
  spawnSync("git", ["-C", dir, "commit", "-qm", "seed"]);
};

// Open a lane on `repo`, optionally give it an owner BRIEF (logged to the prompt journal — what ②
// is told the lane was asked to do; reported as its own check rather than thrown, so a send failure
// names itself instead of taking the run down with an unhandled rejection), and commit one file so
// the lane has real in-flight work whose rebase is CLEAN — its own file, so the merge agent is
// never consulted.
export const openLane = async (repo: string, name: string, brief?: string): Promise<Lane> => {
  const ln = (await (await post("/api/lanes", { repo })).json()) as Lane;
  if (brief) {
    const sent = await post("/send", { slot: ln.slot, text: brief });
    check(`the owner brief for lane ${name} is accepted (and journalled)`, sent.ok, `${sent.status} ${await sent.text()}`);
  }
  await Bun.write(`${ln.cwd}/${name}.txt`, `${name} work\n`);
  spawnSync("git", ["-C", ln.cwd, "add", `${name}.txt`]);
  // a freshly-created lane worktree can briefly hold a git index lock (fleet's tickGit polls it
  // right after `git worktree add`), so the FIRST commit can silently fail. Retry until it is
  // actually in the log — otherwise the lane has no commit and the merge handler treats it as
  // already-at-main.
  for (let i = 0; i < 12; i++) {
    spawnSync("git", ["-C", ln.cwd, "commit", "-qm", `${name} lane work`]);
    if (spawnSync("git", ["-C", ln.cwd, "log", "--oneline", "-1"]).stdout.toString().includes(`${name} lane work`)) break;
    await Bun.sleep(300);
  }
  return ln;
};

// Fire the lane's merge and return the settled verdict. The idle gate can refuse the FIRST attempt
// on a freshly-spawned pane, so retry until the job actually starts (running), the slot is gone
// (landed), or a verdict appears — that way waitMerge never reads a never-started merge as a null
// verdict. Callers here always expect a real verdict, hence requireVerdict.
export const driveMerge = async (ln: Lane, name: string): Promise<{ gone: boolean; last: MergeVerdict | null; branch: string }> => {
  for (let attempt = 0; attempt < 8; attempt++) {
    await settleForMerge(ln.slot);
    const m = await post(`/api/slots/${ln.slot}/merge`, {});
    if (!m.ok) console.error(`[${name}] merge POST attempt ${attempt}: ${m.status} ${(await m.clone().text()).slice(0, 200)}`);
    const r = await get(`/api/slots/${ln.slot}/merge`);
    if (r.status === 400) break; // already landed
    const j = (await r.json()) as { running: boolean; last: MergeVerdict | null };
    if (j.running || j.last !== null) break; // job started (or already settled)
    await Bun.sleep(800);
  }
  return { ...(await waitMerge(ln.slot, { requireVerdict: true })), branch: ln.branch };
};

// 261011 · A LAND IS ONE COMMIT. What an ordinary land leaves on `ref` (a branch or a sha) of
// `repo`: ONE commit whose only parent is the note's mainBefore, whose tree is the gated lane tip's
// (note squash.from), that tip kept under note squash.ref. `subjects` are the lane's own commit
// subjects from the kept series, newest first, so a check can still name the work it landed.
export interface LandedAsOne { ok: boolean; tip: string; parents: string; mainBefore: string | null;
  from: string | null; ref: string | null; subjects: string[] }
export const landedAsOne = (repo: string, ref: string): LandedAsOne => {
  const g = (...args: string[]): string => spawnSync("git", ["-C", repo, ...args]).stdout.toString().trim();
  const tip = g("rev-parse", ref);
  type OneNote = { mainBefore?: string; squash?: { from?: string; ref?: string } };
  let note: OneNote | null = null;
  try { note = JSON.parse(g("notes", "--ref=fleet/land", "show", tip)) as OneNote; } catch { /* not a land tip */ }
  const mainBefore = note?.mainBefore ?? null, from = note?.squash?.from ?? null, kept = note?.squash?.ref ?? null;
  const parents = g("show", "-s", "--format=%P", tip);
  const subjects = mainBefore && from ? g("log", "--format=%s", `${mainBefore}..${from}`).split("\n").filter(Boolean) : [];
  const ok = !!mainBefore && !!from && !!kept && parents === mainBefore && g("rev-parse", kept) === from
    && g("rev-parse", `${tip}^{tree}`) === g("rev-parse", `${from}^{tree}`) && subjects.length > 0;
  return { ok, tip, parents, mainBefore, from, ref: kept, subjects };
};
