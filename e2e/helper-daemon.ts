// e2e for THE HELPER DAEMON (helper-daemon/daemon.ts) — the other machine's half of the portal,
// driven as a real process against this scratch fleet.
//
// WHY IT LIVES HERE, beside e2e/helper-portal.ts and not in the main runner: the deliverable is a
// LEDGER ROW that carries `remote` and the device's name, and a ledger row only exists for an
// AUDIT job — which is the tier-2 queue, unreachable without FLEET_POSTLAND_AUDIT_CMD. The main
// suite boots without it on purpose and would have nothing for the daemon to claim.
//
// WHAT MAKES THE MODE HALF MEASURABLE is the COUNTING PROXY below. "off means not one request" is
// a claim about requests that were never made, and an empty server log is also what a crashed
// daemon produces. So the daemon is pointed at a local proxy that records every request and
// forwards it to the fleet: the same end-to-end path, with a number attached. Every negative check
// here first asserts its own precondition — that the counter was moving, that the daemon was alive
// and had read the wish — so a probe that could not measure fails as ITSELF rather than as the
// property it was aiming at.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync,
  statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { killIfSame, processIdentity, type ProcessIdentity } from "../server/proc";
import { spawnSync } from "node:child_process";
import { BASE, ROOT, check, get, post } from "./harness";
import { driveMerge, openLane, seedRepo, type Lane } from "./lane-helpers";
import { run as checkResultRetry } from "./helper-result";
import { HELPER_ARTIFACT_PATH_MAX, helperArtifactPathOk } from "../src/protocol";
// The import is not only for the four pure checks below: it is the edge that makes e2e-stage.sh
// STAGE helper-daemon/ into the throwaway instance. The copy list is derived from the entry files'
// transitive relative imports, so a daemon reached by an import rides along with no wrapper edit
// and no hand-kept list — the failure mode that killed two harnesses in this repo.
import { artifactsOf, auditScopeEnv, downloadBundle, runArgv, ABORT_KILL_GRACE_MS, RUN_REAP_MARGIN_MS, endAfterSwap, failNamesOf, freeSuiteSlots, mergeCheckHeld, inQuietHours, instanceOf, jobsToStart, loadConfig, localMode,
  pointsAt, portBand, bandEnv, PORT_BANDS, pruneRuns, pruneTrees, shardEnv, stricter, tailOf, tick, trailIdOf, withdrawnRuns, DAEMON_FEATURES, EXIT_CONFIG,
  EXIT_UPDATED, type ClaimedJob, type HelperConfig, type JobView } from "../helper-daemon/daemon";

interface Row {
  at: number; ms: number; repo: string; main: string; mainSha: string; result: string; reason?: string;
  cmd: string; exitCode: number | null; out: string; fails?: string[];
  checks?: CheckCount | null;
  covers: { branch: string; mainAfter: string }[];
  remote?: { name: string; claimedAt: number; reportedAt: number; trail?: string; clonedSha?: string };
  // the ping rail the audit route JOINS onto the row it serves — (HD.11) reads it
  ping?: { status?: string; lastResult?: string; slot?: number };
}
interface CheckCount { ran: number; failed: number; ranIsLowerBound?: true }
interface HelperJob {
  id: string; kind?: string; repo: string; main: string; branches: string[]; covers: number;
  claim: { name: string; claimedAt: number; expiresAt: number } | null; localRunning: boolean;
  overdue?: true;
}
interface LiveView { postLandAuditLive: { running: { repo: string | null; phase: string } | null } | null }
// the OWNER's projection of a device (server.ts#helperDevicesView), the two fields the update rail
// adds: what the daemon says it RUNS, and the standing update wish with its outcome
interface OwnerDevice {
  id: string; daemonSha?: string;
  update: { id: string; state: string; main: string; mainSha?: string;
    result?: { ok: boolean; exitCode: number | null; mainSha: string; note: string } } | null;
  // …and the two (HD.10) reads: which jobs that device is holding right now, and its own count of
  // its own slots. Optional, because a device that never reported the pair is the ordinary case.
  claims?: { kind: string; repo: string; ref: string; expiresAt: number }[];
  running?: number; maxParallelSuites?: number;
}

const DEVICE = "daemonbox0001";           // matches the server's /^[a-z0-9]{8,32}$/
const DEVICE_NAME = "linux work-horse (e2e)";
// The offer door's body for a lane whose preview is SELF-ASSESSED (server.ts, grep
// PREVIEW_OWED_REASONS). Since 3a5a62b0 a `{}` offer from such a lane is 400, and every lane this
// module opens is one: openLane commits a root-level text file, which verify-proportion.ts maps to
// its conservative default. Measured 2026-10-07: the bare body left every (HD) offer below as `""`
// and the section crashed on the empty job list. The reason here is a fixture statement, not a
// finding about the seeded tree — it is named so the door accepts the offer.
const OFFER_BODY = JSON.stringify({ owedReason: "asserted-contract" });
const TRAIL = "isolated-20260828T2200Z-7777";
const REMOTE_PRE_TRAIL_CHECKS = 3476;
const REMOTE_TOTAL_CHECKS = REMOTE_PRE_TRAIL_CHECKS + 9;

// ===== (HD) A RUN LEAVES NO PROCESS BEHIND (2026-10-10 02:2x, work-horse: three runs with 4–11
// live processes each, hours after they ended). The fixture is the shape that leaked: its head starts
// a tmux server — which detaches itself with setsid — and a `sleep` it does not wait for, which init
// adopts the moment the head is gone (the bun runner of a killed ./e2e-isolated.sh). Each of the
// three endings — abort, timeout, normal exit — must leave none of the three pids alive by the time
// runArgv returns, and must return within ABORT_KILL_GRACE_MS + RUN_REAP_MARGIN_MS of its trigger.
// A probe that could not start its grandchildren fails as ITSELF, before the reap is judged.
// MUTATION: signal only `head` in daemon.ts#reapRun (drop the members loop) ⇒ the orphan and the
// tmux server survive every ending ⇒ all three red.
export async function reapChecks(check: (name: string, ok: boolean, detail?: string) => void): Promise<void> {
  const base = mkdtempSync(`${tmpdir()}/hd-reap-`);
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  // the orphan of each run by its identity as first read (maengel 438): the reap under test ends it, and its bare pid may name
  // another process by the time the finally below runs
  const orphans = new Map<string, ProcessIdentity | null>();
  try {
    for (const ending of ["abort", "timeout", "exit"] as const) {
      const runDir = `${base}/run-${ending}`, tree = `${runDir}/tree`, tmp = `${runDir}/tmp`;
      mkdirSync(tree, { recursive: true }); mkdirSync(tmp, { recursive: true });
      const sock = `hdreap${process.pid}${ending}`;
      const script = [
        "unset TMUX",
        `tmux -L ${sock} -f /dev/null new-session -d -s reap 'sleep 600'`,
        `tmux -L ${sock} display-message -p -t reap '#{pid} #{pane_pid}' > tmux.pids`,
        "sleep 600 & echo $! > orphan.pid",
        "touch ready",
        // the exit head waits for the probe's `go`: an `exit 0` right after `ready` let the reap under test end the orphan
        // and the tmux server before the probe had seen them alive, and the setup check went red on the workhorse
        // (27.11., row 443: three pids read, none alive; abort and timeout green in the same run)
        ending === "exit" ? "while [ ! -e go ]; do sleep 0.05; done; exit 0" : "sleep 600",
      ].join("; ");
      const ctl = new AbortController();
      const timeoutMs = ending === "timeout" ? 4_000 : 120_000;
      const called = Date.now();
      const running = runArgv(["sh", "-c", script], tree, `${runDir}/run.log`, timeoutMs, { TMPDIR: tmp }, ctl.signal, { tree, tmp });
      while (!existsSync(`${tree}/ready`) && Date.now() - called < 3_500) await Bun.sleep(25);
      const pids = existsSync(`${tree}/ready`)
        ? [...readFileSync(`${tree}/tmux.pids`, "utf8").trim().split(" "), readFileSync(`${tree}/orphan.pid`, "utf8").trim()].map(Number)
        : [];
      const started = pids.length === 3 && pids.every((p) => p > 0 && alive(p));
      orphans.set(ending, pids.length === 3 ? processIdentity(pids[2]!) : null);
      if (ending === "abort") ctl.abort();
      // …and gets it once the probe has looked, started or not, so the run ends either way
      if (ending === "exit") writeFileSync(`${tree}/go`, "");
      const trigger = ending === "abort" || ending === "exit" ? Date.now() : called + timeoutMs;
      const ran = await running;
      const took = Date.now() - trigger;
      const survivors = pids.filter(alive);
      const tmuxUp = spawnSync("tmux", ["-L", sock, "has-session"], { stdio: "ignore" }).status === 0;
      check(`(HD) setup: the ${ending} fixture started a tmux server and an orphan-to-be beside its head`, started,
        `pids=${JSON.stringify(pids)} log=${existsSync(`${runDir}/run.log`) ? readFileSync(`${runDir}/run.log`, "utf8").slice(-300) : "none"}`);
      if (!started) continue;
      check(`(HD) ${ending}: no process of the run outlives it — not the reparented orphan, not the setsid'd tmux server`
        + ` — within ABORT_KILL_GRACE_MS + RUN_REAP_MARGIN_MS`,
        survivors.length === 0 && !tmuxUp && took <= ABORT_KILL_GRACE_MS + RUN_REAP_MARGIN_MS
          && (ending === "exit" ? ran.code === 0 : ran.code === null) && ran.timedOut === (ending === "timeout"),
        `survivors=${JSON.stringify(survivors)} tmuxUp=${tmuxUp} took=${took}ms bound=${ABORT_KILL_GRACE_MS + RUN_REAP_MARGIN_MS}ms`
        + ` code=${ran.code} timedOut=${ran.timedOut}`);
    }
  } finally {
    // a red leaves its fixture behind: only what this probe itself started, by its own socket and pids
    for (const ending of ["abort", "timeout", "exit"]) {
      spawnSync("tmux", ["-L", `hdreap${process.pid}${ending}`, "kill-server"], { stdio: "ignore" });
      // a tmux server ended by a signal leaves its socket FILE: this probe's own, by its own name
      rmSync(`${process.env.TMUX_TMPDIR ?? "/tmp"}/tmux-${process.getuid?.()}/hdreap${process.pid}${ending}`, { force: true });
      killIfSame(orphans.get(ending) ?? null, 9);
    }
    rmSync(base, { recursive: true, force: true });
  }
}

// ===== (HD) TWO RUNS ON ONE HELPER NEVER SHARE A PORT (2026-10-10 06:59, post-land audit e900ed30,
// work-horse: shard 2 died on `EADDRINUSE` at 9857 beside shard 1 and lane previews — each run took
// PORT from its own $$, and the squatter was the other run). The daemon's half (portBand → bandEnv)
// is fed straight into the WRAPPERS' OWN LINES — the `# >>> port band` block of every wrapper a
// helper runs as a job (BAND_WRAPPERS), run in `sh` with $$ stood in for by every pid residue mod
// 2000 — so the statement is about the files that ship, not about a copy of their arithmetic here.
// A run occupies PORT … PORT+maxOff, and maxOff is read out of the modules THAT wrapper runs: the
// import closure of the `bun fleet-e2e*.ts` entries in its own text, so a new fixture offset past
// the sub-band's slack turns that wrapper's check red instead of colliding on a helper. Measured
// 2026-10-10: e2e-isolated.sh binds up to PORT+29, the four gate wrappers PORT alone. `src` is the
// source tree: the post-land-audit instance stages neither the wrappers nor those modules, and its
// node_modules link is the pointer home (e2e-stage.sh (4)).
// Without FLEET_E2E_BAND every wrapper keeps base + $$ % 2000, byte for byte — and there
// e2e-isolated.sh at $$ % 2000 >= 1971 still reaches PORT+29 = 10800 … 10828, claude-gate's band. That
// is a hand-started run beside another, never a helper's; the legacy check prints it, it does not count.
// MUTATION: PORT=$((base + $$ % 2000)) for every run in ONE wrapper (index ignored) ⇒ that wrapper's
// disjoint-ranges check red, the other four green; `return 0` in daemon.ts#portBand ⇒ all five red.
const BAND_WRAPPERS: readonly (readonly [file: string, base: number])[] = [
  ["e2e-isolated.sh", 8800], ["e2e-claude-gate.sh", 10800], ["e2e-clean-review.sh", 13000],
  ["e2e-postland-audit.sh", 15000], ["e2e-security.sh", 21400],
];
// every fixture offset added to PORT (a literal or a named const) in the import closure of the harness entries a wrapper starts with `bun …`
function portOffsets(src: string, wrapper: string): { entries: string[]; offsets: number[]; unresolved: string[] } {
  const entries = [...new Set(Array.from(wrapper.matchAll(/\bbun (fleet-e2e[\w-]*\.ts)\b/g), (m) => m[1]!))];
  const offsets: number[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  const queue = entries.map((e) => resolve(src, e));
  for (const e of queue) if (!existsSync(e)) unresolved.push(e);
  while (queue.length > 0) {
    const f = queue.pop()!;
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*"(\.\.?\/[^"]+)"/g)) {
      const p = resolve(dirname(f), m[1]!);
      queue.push(p.endsWith(".ts") ? p : `${p}.ts`);
    }
    for (const m of text.matchAll(/\bPORT \+ (\w+)/g)) {
      const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : Number(new RegExp(`\\bconst ${m[1]} = (\\d+)\\b`).exec(text)?.[1] ?? NaN);
      if (Number.isFinite(n)) offsets.push(n); else unresolved.push(`${f.slice(src.length + 1)}:${m[1]}`);
    }
  }
  return { entries, offsets, unresolved };
}
export async function bandChecks(check: (name: string, ok: boolean, detail?: string) => void, src: string): Promise<void> {
  const wrappers = BAND_WRAPPERS.map(([file, base]) => {
    let text = "";
    try { text = readFileSync(`${src}/${file}`, "utf8"); } catch { /* reported below */ }
    const block = /^# >>> port band.*\n([\s\S]*?)^# <<< port band/m.exec(text)?.[1] ?? "";
    return { file, base, block, ...portOffsets(src, text) };
  });
  const iso = wrappers[0]!;
  check("(HD) setup: the port-band block of all five helper-run wrappers and the fixture offsets beside PORT in the modules each one runs are readable from the source tree",
    wrappers.every((w) => w.block.includes("PORT=") && w.entries.length > 0 && w.unresolved.length === 0) && iso.offsets.length > 0,
    `src=${src} ` + wrappers.map((w) => `${w.file}: block=${w.block.length}B entries=${JSON.stringify(w.entries)} offsets=${JSON.stringify(w.offsets)} unresolved=${JSON.stringify(w.unresolved)}`).join("; "));
  // every PORT a block yields for one environment, $$ swept over 0…1999 — one sh process, the
  // block's own text with `$$` as the loop's pid
  const PIDS = 2000;
  const portsFor = (block: string, env: Record<string, string>): { ports: number[]; code: number | null; err: string } => {
    const loop = `_hd_pid=0; while [ "$_hd_pid" -lt ${PIDS} ]; do\n${block.replaceAll("$$", "$_hd_pid")}\necho "$PORT"; _hd_pid=$((_hd_pid + 1)); done`;
    const env0: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "FLEET_E2E_BAND") env0[k] = v;
    const r = spawnSync("sh", ["-c", loop], { env: { ...env0, ...env }, encoding: "utf8" });
    return { ports: (r.stdout ?? "").split("\n").filter(Boolean).map(Number), code: r.status, err: (r.stderr ?? "").trim() };
  };
  const apart = (a: [number, number], b: [number, number]): boolean => a[1] < b[0] || b[1] < a[0];
  // the allocator: smallest free first, a freed index taken again, none past PORT_BANDS
  const all = new Set<number>();
  const order: (number | null)[] = [];
  for (let i = 0; i <= PORT_BANDS; i++) { const b = portBand(all); order.push(b); if (b !== null) all.add(b); }
  all.delete(3);
  const reused = portBand(all);
  check("(HD) the daemon hands each of its PORT_BANDS indices out once, smallest free first, a freed one again, and none past them",
    JSON.stringify(order) === JSON.stringify([...Array.from({ length: PORT_BANDS }, (_, i) => i), null]) && reused === 3,
    `order=${JSON.stringify(order)} reused=${reused}`);
  // the daemon's two first runs side by side: what `work` hands each one
  const held = new Set<number>();
  const first = portBand(held);
  if (first !== null) held.add(first);
  const second = portBand(held);
  for (const w of wrappers) {
    if (!w.block.includes("PORT=")) continue;
    const maxOff = Math.max(0, ...w.offsets);
    const top = w.base + PIDS - 1;
    const span = (ports: number[]): [number, number] => [Math.min(...ports), Math.max(...ports) + maxOff];
    const inBand = (r: [number, number]): boolean => r[0] >= w.base && r[1] <= top;
    // every index the daemon can hand out, through this wrapper: apart from every other and inside
    // the wrapper's own band — which pins.ts §2 holds apart from every other wrapper's band
    const runs = Array.from({ length: PORT_BANDS }, (_, b) => portsFor(w.block, bandEnv(b)));
    const spans = runs.map((r) => r.ports.length === PIDS ? span(r.ports) : null);
    const clashes: string[] = [];
    spans.forEach((a, i) => spans.forEach((b, k) => { if (i < k && (!a || !b || !apart(a, b))) clashes.push(`${i}∩${k}`); }));
    const pair = first === null || second === null ? null : [spans[first], spans[second]];
    check(`(HD) ${w.file}: TWO PARALLEL RUNS OF ONE HELPER GET DISJOINT PORT RANGES — the daemon's first two run slots and every one of its PORT_BANDS indices, for EVERY pid residue, fixture offsets (max +${maxOff}) included, each inside ${w.base}–${top}`,
      first !== null && second !== null && first !== second && clashes.length === 0 && spans.every((s) => !!s && inBand(s)),
      `bands=${first},${second} pair=${JSON.stringify(pair)} clashes=[${clashes}] spans=${JSON.stringify(spans)}`
      + ` codes=${JSON.stringify([...new Set(runs.map((r) => r.code))])} err=${JSON.stringify(runs.map((r) => r.err).filter(Boolean)[0] ?? "")}`);
    // …and the two cases that are NOT a helper's run: no index is the old derivation byte for byte,
    // and an index the wrapper cannot place is refused out loud rather than replaced by $$
    const plain = portsFor(w.block, {});
    const asBefore = plain.ports.length === PIDS && plain.ports.every((p, pid) => p === w.base + pid % PIDS);
    const legacyTop = plain.ports.length === PIDS ? Math.max(...plain.ports) + maxOff : null;
    const refused = ["10", "x", "-1"].map((v) => portsFor(w.block, { FLEET_E2E_BAND: v }));
    check(`(HD) ${w.file}: without FLEET_E2E_BAND the PORT is ${w.base} + $$ % 2000 as before, and an index outside 0-9 stops the wrapper (exit 2) instead of falling back to $$`,
      asBefore && refused.every((r) => r.code === 2 && r.ports.length === 0 && r.err.includes("not a port band")),
      `asBefore=${asBefore} legacyTop=${legacyTop}${legacyTop !== null && legacyTop > top ? ` (past ${top} — legacy runs only, not counted)` : ""}`
      + ` refused=${JSON.stringify(refused.map((r) => ({ code: r.code, n: r.ports.length, err: r.err.slice(0, 80) })))}`);
  }
}

export async function run(h: {
  REPO: string;
  setAuditMode: (m: string) => Promise<number>;
  killSrv: () => Promise<void>;
  startSrv: (opts: { audit: boolean; auditPing?: boolean; extra?: Record<string, string> }) => Promise<boolean>;
  auditRows: () => Promise<Row[]>;
  headOf: (ref?: string) => string;
}): Promise<void> {
  const { REPO, setAuditMode, killSrv, startSrv, auditRows, headOf } = h;
  await checkResultRetry(check);
  await reapChecks(check);
  // the source tree, for bandChecks: the staged instance's node_modules pointer home, else (a run
  // from a checkout, whose node_modules is no link) ROOT itself
  let src = ROOT;
  try { src = dirname(resolve(ROOT, readlinkSync(`${ROOT}/node_modules`))); } catch { /* not a link: ROOT is the tree */ }
  await bandChecks(check, src);

  // ===== (HD.1) THE MODE ARITHMETIC, as pure functions ==========================================
  // These are the only checks in this module that need no server, and they are here rather than
  // nowhere because the whole availability policy lives in three lines of arithmetic: a wrong
  // comparison would show up on the other machine as "it never works" or, far worse, as "it runs
  // at 3 a.m." — neither of which any process-level check below would separate from a network fault.
  check("(HD) the QUIETER mode wins: an owner's off stops an active machine",
    stricter("active", "off") === "off" && stricter("off", "active") === "off"
      && stricter("active", "quiet") === "quiet",
    `${stricter("active", "off")} ${stricter("off", "active")} ${stricter("active", "quiet")}`);
  check("(HD) …and a wish of 'active' never lifts a local quiet — the person who set it is standing there",
    stricter("quiet", "active") === "quiet" && stricter("off", "active") === "off",
    `${stricter("quiet", "active")} ${stricter("off", "active")}`);
  const at = (hhmm: string): Date => new Date(2026, 7, 28, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
  check("(HD) quiet hours that WRAP MIDNIGHT are the normal case, not the edge case",
    inQuietHours("23:00", "07:00", at("02:00")) && inQuietHours("23:00", "07:00", at("23:30"))
      && !inQuietHours("23:00", "07:00", at("12:00")) && !inQuietHours("23:00", "07:00", at("07:00")),
    `02:00=${inQuietHours("23:00", "07:00", at("02:00"))} 12:00=${inQuietHours("23:00", "07:00", at("12:00"))}`);
  check("(HD) …a same-day window is one interval, and from===to is EMPTY rather than a whole day",
    inQuietHours("09:00", "17:00", at("12:00")) && !inQuietHours("09:00", "17:00", at("02:00"))
      && !inQuietHours("08:00", "08:00", at("08:00")),
    `${inQuietHours("09:00", "17:00", at("12:00"))} ${inQuietHours("08:00", "08:00", at("08:00"))}`);
  const baseCfg = { enabled: true, quietHours: null, maxLoad1: 2 } as unknown as HelperConfig;
  check("(HD) the load threshold answers QUIET (up, reachable, nothing spare) — never off",
    localMode(baseCfg, at("12:00"), 9).mode === "quiet" && localMode(baseCfg, at("12:00"), 0.5).mode === "active"
      && localMode({ ...baseCfg, enabled: false }, at("12:00"), 0.1).mode === "off",
    JSON.stringify([localMode(baseCfg, at("12:00"), 9), localMode(baseCfg, at("12:00"), 0.5)]));
  // THE COUNT, AND THAT IT IS A COUNT. `localMode` above turns the load average into a mode, and
  // that reading is LAGGING: on the work-horse one ./e2e-isolated.sh sits at load1 0.21 mean, so a
  // job started twenty seconds ago has barely moved it — which is how three audits ran at once
  // under maxLoad1 2 on 2026-09-06. `freeSuiteSlots` cannot be fooled that way, and the second half
  // of each line below is the part that matters: the SAME cfg with NO load cap at all, asked at a
  // load of 99, still answers zero free slots when the slots are taken. The two conditions are
  // independent, and the counting one is the one that decides how many jobs run here.
  const cap = (n: number): HelperConfig =>
    ({ enabled: true, quietHours: null, maxLoad1: null, maxParallelSuites: n } as unknown as HelperConfig);
  check("(HD) DEFAULT 1: one job at a time — a second is refused while the first runs, whatever the load average says",
    freeSuiteSlots(cap(1), 0) === 1 && freeSuiteSlots(cap(1), 1) === 0
      && localMode(cap(1), at("12:00"), 99).mode === "active",
    `free@0=${freeSuiteSlots(cap(1), 0)} free@1=${freeSuiteSlots(cap(1), 1)}`
    + ` modeAtLoad99=${localMode(cap(1), at("12:00"), 99).mode}`);
  check("(HD) AT 2: two jobs run and the THIRD waits — the cap counts jobs, it does not measure the machine",
    freeSuiteSlots(cap(2), 0) === 2 && freeSuiteSlots(cap(2), 1) === 1 && freeSuiteSlots(cap(2), 2) === 0
      && freeSuiteSlots(cap(2), 3) === 0,
    `free@0..3=${[0, 1, 2, 3].map((n) => freeSuiteSlots(cap(2), n)).join(",")}`);
  // A MERGE CHECK HOLDS ITS SLOTS (docs/neuaufbau/plan.md K2): it runs beside the daemon, and while
  // the pid in its file lives the daemon starts nothing new on `mergeCheckSlots` of them. A dead pid,
  // a file older than 30 min (a run that never cleaned up — its pid may be someone else's by now) or
  // no reservation configured hold nothing.
  {
    const dir = mkdtempSync(`${tmpdir()}/fleet-hd-mc-`);
    const pidFile = `${dir}/active`;
    const mc = (slots: number): HelperConfig => ({ ...cap(5), mergeCheckSlots: slots, mergeCheckPidFile: pidFile });
    const none = mergeCheckHeld(mc(5));
    writeFileSync(pidFile, `${process.pid}\n`);
    const live = mergeCheckHeld(mc(5));
    const off = mergeCheckHeld(mc(0));
    const old = Date.now() / 1000 - 31 * 60;
    utimesSync(pidFile, old, old);
    const stale = mergeCheckHeld(mc(5));
    const dead = spawnSync("true").pid;
    writeFileSync(pidFile, `${dead}\n`);
    const gone = mergeCheckHeld(mc(5));
    rmSync(dir, { recursive: true, force: true });
    check("(HD) a running merge check holds its slots: a live pid holds mergeCheckSlots, no file / a dead pid / a stale file / no reservation hold none",
      none === 0 && live === 5 && off === 0 && stale === 0 && gone === 0,
      `none=${none} live=${live} off=${off} stale=${stale} dead=${gone}`);
  }
  // THE WITHDRAWAL READING (7e601e57). A run ends when a job list asked for AFTER its claim no
  // longer carries it under THAT claim — and on nothing weaker. The four negatives are the half that
  // keeps a healthy run alive: a job still held by me, an unreadable claim time on either side, and
  // a list that was already on its way before my claim came back.
  const jv = (id: string, claim: { name: string; claimedAt?: number } | null): JobView =>
    ({ id, repo: "r", main: "main", branches: [], covers: 0, claim, localRunning: false });
  const mine = new Map([
    ["aaaaaaaaaaaa", { claimedAt: 100, since: 1000 }],   // still mine
    ["bbbbbbbbbbbb", { claimedAt: 100, since: 1000 }],   // gone from the list (reaped)
    ["cccccccccccc", { claimedAt: 100, since: 1000 }],   // listed again OPEN (lapsed, re-offered)
    ["dddddddddddd", { claimedAt: 100, since: 1000 }],   // listed under ANOTHER claim
    ["eeeeeeeeeeee", { claimedAt: 100, since: 5000 }],   // claimed after this list was asked for
    ["ffffffffffff", { claimedAt: undefined, since: 1000 }], // claim time never came back
  ]);
  const listNow = [jv("aaaaaaaaaaaa", { name: "me", claimedAt: 100 }), jv("cccccccccccc", null),
    jv("dddddddddddd", { name: "other", claimedAt: 200 }), jv("ffffffffffff", { name: "me", claimedAt: 300 })];
  const gone = withdrawnRuns(mine, listNow, 2000).sort();
  check("(HD) withdrawnRuns aborts exactly the runs the fleet took back — reaped, re-offered, re-claimed — and never one it still holds for me",
    JSON.stringify(gone) === JSON.stringify(["bbbbbbbbbbbb", "cccccccccccc", "dddddddddddd"]),
    JSON.stringify(gone));
  // THE UPDATE STARTS ALONE (2026-09-14 09:24, on the workhorse): one poll claimed an audit AND the
  // daemon-update, the update exited 75, and the audit's claim sat on the fleet ~45 min with no run
  // behind it. MUTATION: drop the update branch in daemon.ts#jobsToStart ⇒ the idle list starts both
  // ⇒ red; drop `running === 0` ⇒ the busy machine starts the update beside its run ⇒ red; drop the
  // claimed-and-idle fall-through ⇒ a dead predecessor's update claim parks the machine ⇒ red.
  const kindJob = (id: string, kind: string, claim: { name: string; claimedAt?: number } | null = null): JobView =>
    ({ ...jv(id, claim), kind });
  const ids = (js: JobView[]): string => js.map((j) => j.id).join(",");
  const audit = kindJob("a00000000001", "audit"), preview = kindJob("b00000000002", "lane-suite");
  const update = kindJob("u00000000009", "daemon-update");
  const none = new Set<string>();
  const idleWithUpdate = jobsToStart([audit, update, preview], 2, 0, none);
  const busyWithUpdate = jobsToStart([audit, update], 1, 1, none);
  const busyUpdateMine = jobsToStart([audit, kindJob("u00000000009", "daemon-update", { name: "me", claimedAt: 1 })], 1, 1, none);
  const idleStaleUpdate = jobsToStart([audit, kindJob("u00000000009", "daemon-update", { name: "me", claimedAt: 1 })], 2, 0, none);
  const noUpdate = jobsToStart([audit, preview, kindJob("c00000000003", "audit")], 2, 0, none);
  check("(HD) a listed daemon-update starts ALONE and only on an empty machine — nothing is claimed beside it, before it, or while it runs",
    ids(idleWithUpdate) === "u00000000009" && ids(busyWithUpdate) === "" && ids(busyUpdateMine) === ""
      && ids(idleStaleUpdate) === "a00000000001" && ids(noUpdate) === "b00000000002,a00000000001",
    `idle=[${ids(idleWithUpdate)}] busy=[${ids(busyWithUpdate)}] inFlight=[${ids(busyUpdateMine)}]`
    + ` staleClaim=[${ids(idleStaleUpdate)}] noUpdate=[${ids(noUpdate)}]`);
  // A JOB STILL BEING CLAIMED IS NOT STARTED AGAIN (2026-09-29 11:17Z/11:23Z, workhorse): the claim
  // took ~80 s while the fleet built the bundle, the job stayed UNCLAIMED on the list that long, and
  // the next tick started it a second time — three jobs claimed twice, the second refused 409, and
  // `running` at 8 of 8 over 5 real runs. The second call below is that next tick: the SAME open
  // list, one slot still free, the first two ids in `busy` (what start() filled before its first
  // await). It must start only the third job, and a tick whose only open job is mid-claim nothing.
  // MUTATION: drop `!busy.has(j.id)` in daemon.ts#jobsToStart ⇒ the second tick starts a00000000001
  // again ⇒ red.
  const third = kindJob("c00000000003", "audit");
  const firstTick = jobsToStart([audit, preview], 2, 0, none);
  const secondTick = jobsToStart([audit, preview], 1, 2, new Set(firstTick.map((j) => j.id)));
  const withThird = jobsToStart([audit, preview, third], 1, 2, new Set(firstTick.map((j) => j.id)));
  check("(HD) a job this daemon is still starting or claiming is not started again while the fleet lists it unclaimed",
    ids(firstTick) === "b00000000002,a00000000001" && ids(secondTick) === "" && ids(withThird) === "c00000000003",
    `first=[${ids(firstTick)}] second=[${ids(secondTick)}] withThird=[${ids(withThird)}]`);
  // A LANE'S JOB BEFORE AN AUDIT SHARD (2026-10-08 14:4x–15:0x, workhorse): the list came FIFO,
  // three shards of one audit filled every slot, and lanes 10A and 4B ran their gate suites on the
  // Mac behind its mutex. The list below is that shape — shards first, the lane's preview and gate
  // suite listed after them. The last free slot must go to a lane job whatever the list order; a
  // command (gate suite) goes before a preview; within a rank the list order holds; and with no
  // lane job open the shards still fill every slot (nothing is held empty for a job not listed).
  // MUTATION: drop the rank sort in daemon.ts#jobsToStart ⇒ oneSlot starts the shard ⇒ red; swap
  // the two lane ranks ⇒ bothLane starts the preview first ⇒ red.
  const shard = (id: string): JobView => ({ ...kindJob(id, "audit"), shard: `${id.slice(-1)}/3` });
  const s1 = shard("d00000000001"), s2 = shard("d00000000002"), s3 = shard("d00000000003");
  const gateSuite = kindJob("e00000000004", "command"), lanePreview = kindJob("e00000000005", "lane-suite");
  const oneSlot = jobsToStart([s1, s2, s3, lanePreview], 1, 2, none);
  const bothLane = jobsToStart([s1, s2, lanePreview, s3, gateSuite], 2, 1, none);
  const roomLeft = jobsToStart([s1, gateSuite, s2, s3], 3, 0, none);
  const shardsOnly = jobsToStart([s1, s2, s3], 3, 0, none);
  check("(HD) open lane jobs start before audit shards — gate suite, then preview, then shards — and an open lane job always gets the last free slot",
    ids(oneSlot) === "e00000000005" && ids(bothLane) === "e00000000004,e00000000005"
      && ids(roomLeft) === "e00000000004,d00000000001,d00000000002"
      && ids(shardsOnly) === "d00000000001,d00000000002,d00000000003",
    `oneSlot=[${ids(oneSlot)}] bothLane=[${ids(bothLane)}] roomLeft=[${ids(roomLeft)}] shardsOnly=[${ids(shardsOnly)}]`);
  // AN OVERDUE AUDIT BEFORE THE LANE JOBS (2026-10-10, Orchestratorin note 12dba626): one audit entry
  // for six lands waited from 06:40 while the work-horse took five lane jobs at 08:21, and four lanes
  // kept every slot. The list below is that shape — five open lane-suite jobs listed first, the audit
  // past the cadence's ceiling last, one free slot: the audit starts. A gate suite still goes first,
  // and the same audit WITHOUT the mark still waits behind the lanes (the rank above, unchanged).
  // MUTATION: drop the `overdue` rank in daemon.ts#jobsToStart ⇒ overdueOne starts e10000000001 ⇒ red.
  const lanes5 = [1, 2, 3, 4, 5].map((n) => kindJob(`e1000000000${n}`, "lane-suite"));
  const overdueAudit: JobView = { ...kindJob("f00000000001", "audit"), overdue: true };
  const overdueOne = jobsToStart([...lanes5, overdueAudit], 1, 4, none);
  const overdueBehindCmd = jobsToStart([...lanes5, overdueAudit, gateSuite], 2, 3, none);
  const notMarked = jobsToStart([...lanes5, kindJob("f00000000001", "audit")], 1, 4, none);
  check("(HD) an audit the fleet marks overdue takes the next free slot before five open lane jobs — behind a gate suite, and only with the mark",
    ids(overdueOne) === "f00000000001" && ids(overdueBehindCmd) === "e00000000004,f00000000001"
      && ids(notMarked) === "e10000000001",
    `overdueOne=[${ids(overdueOne)}] behindCmd=[${ids(overdueBehindCmd)}] notMarked=[${ids(notMarked)}]`);
  // THE PRUNE AND THE RUN IN FLIGHT (C1, 2026-09-13). The oldest dir is a run still going — above cap
  // 1 the normal shape of a long suite beside short ones — and each finished run keeps a red
  // instance in its `tmp/`. keepRuns 2 must leave the running one AND the two newest finished.
  // MUTATION: drop the `active` filter in daemon.ts#pruneRuns ⇒ run-…-1 is removed ⇒ red; count the
  // active one against keepRuns instead ⇒ run-…-4's kept instance is removed ⇒ red.
  const pruneFix = `${ROOT}/daemon-prune-fixture`;
  rmSync(pruneFix, { recursive: true, force: true });
  const pruneDirs = ["run-aaaaaaaaaaaa-1", "run-bbbbbbbbbbbb-2", "run-cccccccccccc-3", "run-dddddddddddd-4", "run-eeeeeeeeeeee-5"];
  for (const d of pruneDirs) {
    mkdirSync(`${pruneFix}/${d}/tmp/fleet-e2e-instance-4242`, { recursive: true });
    writeFileSync(`${pruneFix}/${d}/tmp/fleet-e2e-instance-4242/server.log`, "red evidence\n");
  }
  mkdirSync(`${pruneFix}/tree-0123456789ab`, { recursive: true });
  pruneRuns(pruneFix, 2, new Set([`${pruneFix}/run-aaaaaaaaaaaa-1`]));
  const pruneLeft = readdirSync(pruneFix).sort();
  const keptRed = ["run-dddddddddddd-4", "run-eeeeeeeeeeee-5"]
    .every((d) => existsSync(`${pruneFix}/${d}/tmp/fleet-e2e-instance-4242/server.log`));
  check("(HD) pruneRuns never removes a run in flight, and keeps the keepRuns newest FINISHED runs with their kept red instance",
    JSON.stringify(pruneLeft) === JSON.stringify(["run-aaaaaaaaaaaa-1", "run-dddddddddddd-4", "run-eeeeeeeeeeee-5", "tree-0123456789ab"])
      && keptRed,
    `left=${JSON.stringify(pruneLeft)} keptRed=${keptRed}`);
  rmSync(pruneFix, { recursive: true, force: true });
  // (D-4) ONCE THE LINK HAS MOVED THE SELF-UPDATE ENDS, and no tree the link names is ever removed.
  // Before 2026-10-09 the exit sat behind the swap report, whose retries THROW after five network
  // failures: the daemon kept running old code under a link already on the new tree, and a second
  // claim of the same sha removed that tree. MUTATION: put the exit back behind `await reportSwap()`
  // in daemon.ts#endAfterSwap ⇒ the throwing report never reaches cleanup or exit ⇒ red; compare readlink's string in
  // daemon.ts#pointsAt ⇒ the relative link's tree is pruned ⇒ red.
  // one record per call — "cleaned, then exited exactly once with 75" — and a throw that escapes is
  // caught HERE, so a regressed guard fails as this check, not as the module
  const endOf = async (reportSwap: () => Promise<void>, cleanup: () => void): Promise<string> => {
    const seen: string[] = [];
    await endAfterSwap(reportSwap, () => { seen.push("cleanup"); cleanup(); }, "e2e00000", (c) => { seen.push(`exit ${c}`); })
      .catch((e) => { seen.push(`threw ${String(e)}`); });
    return seen.join(",");
  };
  const wantEnd = `cleanup,exit ${EXIT_UPDATED}`;
  const endThrown = await endOf(async () => { throw new Error("result attempt 5/5 failed"); }, () => {});
  const endCleanupThrown = await endOf(async () => {}, () => { throw new Error("rm failed"); });
  check("(HD) a self-update whose swap report THROWS still exits 75 after its cleanup — and so does one whose cleanup throws",
    endThrown === wantEnd && endCleanupThrown === wantEnd, `reportThrew=[${endThrown}] cleanupThrew=[${endCleanupThrown}]`);
  // THE TREE THE LINK NAMES SURVIVES PRUNING even when it is the OLDEST and the link is relative and
  // workDir is reached through a symlink — the three ways a string compare calls it a stranger.
  const treeFix = `${ROOT}/daemon-tree-fixture`;
  rmSync(treeFix, { recursive: true, force: true });
  const treesAt = ["tree-aaaaaaaaaaaa", "tree-bbbbbbbbbbbb", "tree-cccccccccccc", "tree-dddddddddddd"];
  treesAt.forEach((d, i) => {
    mkdirSync(`${treeFix}/real/${d}`, { recursive: true });
    utimesSync(`${treeFix}/real/${d}`, 1_000_000 + i * 1000, 1_000_000 + i * 1000);
  });
  symlinkSync("tree-aaaaaaaaaaaa", `${treeFix}/real/current`);
  symlinkSync(`${treeFix}/real`, `${treeFix}/via`);
  const viaLink = `${treeFix}/via/current`;
  const sees = pointsAt(viaLink, `${treeFix}/via/tree-aaaaaaaaaaaa`) && !pointsAt(viaLink, `${treeFix}/via/tree-bbbbbbbbbbbb`)
    && !pointsAt(`${treeFix}/via/absent`, `${treeFix}/via/tree-aaaaaaaaaaaa`);
  pruneTrees({ workDir: `${treeFix}/via`, checkoutLink: viaLink });
  const treesLeft = readdirSync(`${treeFix}/real`).filter((d) => d.startsWith("tree-")).sort();
  check("(HD) the tree the checkoutLink names is never pruned — oldest, relative link, workDir behind a symlink — and the two newest others stay",
    sees && JSON.stringify(treesLeft) === JSON.stringify(["tree-aaaaaaaaaaaa", "tree-cccccccccccc", "tree-dddddddddddd"]),
    `pointsAt=${sees} left=${JSON.stringify(treesLeft)}`);
  rmSync(treeFix, { recursive: true, force: true });
  // (D-8) THE RECEIPT KEEPS ONLY WHAT THE SERVER WILL STORE. artifactsOf applies the server's own
  // path rule (src/protocol.ts#helperArtifactPathOk), so a scanned path over the 300-character cap is
  // left out instead of turning the whole report into a 400. MUTATION: drop the helperArtifactPathOk
  // test in daemon.ts#artifactsOf ⇒ the long row is in the receipt ⇒ red here, and (HD.9)'s receipt
  // goes 400 and never reports.
  const artFix = `${ROOT}/daemon-artifact-fixture`;
  rmSync(artFix, { recursive: true, force: true });
  const longRel = `dist/${Array.from({ length: 5 }, (_, i) => `${i}`.repeat(60)).join("/")}/long.txt`;
  mkdirSync(dirname(`${artFix}/${longRel}`), { recursive: true });
  writeFileSync(`${artFix}/${longRel}`, "long\n");
  writeFileSync(`${artFix}/dist/out.txt`, "short\n");
  const artRows = await artifactsOf(artFix, ["dist/**/*.txt"]);
  check("(HD) artifactsOf leaves a path over the server's cap out of the receipt and keeps the one that passes",
    longRel.length > HELPER_ARTIFACT_PATH_MAX && !helperArtifactPathOk(longRel)
      && JSON.stringify(artRows.map((r) => r.path)) === '["dist/out.txt"]',
    `long=${longRel.length} rows=${JSON.stringify(artRows.map((r) => `${r.path.slice(0, 40)}(${r.path.length})`))}`);
  rmSync(artFix, { recursive: true, force: true });
  // (D-10) A HEARTBEAT THE FLEET DID NOT TAKE IS NOT A WISH. A stub fleet answers the beat 400, then
  // 200, and records every path the daemon's tick asks for. The 200 half is the precondition: it
  // proves this tick WOULD poll the job list, so the 400 half's silence is the guard and not a tick
  // that never got that far. MUTATION: drop the `!beat.ok` return in daemon.ts#tick ⇒ the 400 ticks
  // read `active` and ask /api/helper/jobs ⇒ red.
  const asked: string[] = [];
  let beatStatus = 400;
  const stub = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    const path = new URL(req.url).pathname;
    asked.push(path);
    if (path === "/api/helper/device")
      return Response.json(beatStatus === 200 ? { desiredMode: "active" } : { error: "unknown field" }, { status: beatStatus });
    if (path === "/api/helper/jobs") return Response.json({ jobs: [] });
    return new Response("not found", { status: 404 });
  } });
  const tickCfg = loadConfig("/x", { fleetUrl: `http://127.0.0.1:${stub.port}`, token: "t", deviceId: "abcdefgh", name: "n",
    workDir: "/w" }, 0o600);
  const tickSaid: string[] = [];
  const realLog = console.log;
  let refusedAsks: string[] = [];
  console.log = (...a: unknown[]) => { tickSaid.push(a.map(String).join(" ")); };
  try {
    const tickSt = { offUntil: 0, lastMode: "" };
    await tick(tickCfg, tickSt);
    await tick(tickCfg, tickSt);
    refusedAsks = [...asked];
    beatStatus = 200;
    asked.length = 0;
    await tick(tickCfg, tickSt);
  } finally {
    console.log = realLog;
    stub.stop(true);
  }
  const refusedLines = tickSaid.filter((l) => l.includes("heartbeat answered HTTP 400")).length;
  check("(HD) a heartbeat answered 400 ends the tick: no job poll, no claim, logged ONCE over two ticks — and a 2xx beat does poll",
    JSON.stringify(refusedAsks) === JSON.stringify(["/api/helper/device", "/api/helper/device"]) && refusedLines === 1
      && asked.includes("/api/helper/jobs"),
    `refused=${JSON.stringify(refusedAsks)} lines=${refusedLines} accepted=${JSON.stringify(asked)}`);
  // (HD.disk) STEP 12: the heartbeat carries this machine's own disk reading of its work dir — the
  // pair the fleet's board shows beside its own. A reading that fails (the dir is not there yet) is
  // OMITTED, never a number nobody measured: the first tick runs against the (D-10) workDir "/w",
  // the second against a real directory, and the stub records each body. MUTATION: drop the
  // `...(disk ? { disk } : {})` arm in daemon.ts#tick ⇒ the second body carries no disk ⇒ red.
  const beatBodies: { disk?: { freeBytes: number; totalBytes: number } }[] = [];
  const diskStub = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/api/helper/device") { beatBodies.push(await req.json()); return Response.json({ desiredMode: "active" }); }
    if (path === "/api/helper/jobs") return Response.json({ jobs: [] });
    return new Response("not found", { status: 404 });
  } });
  const diskWork = mkdtempSync(`${tmpdir()}/fleet-hd-disk-`);
  const diskLog = console.log;
  console.log = () => {};
  try {
    const st = { offUntil: 0, lastMode: "" };
    await tick(loadConfig("/x", { fleetUrl: `http://127.0.0.1:${diskStub.port}`, token: "t", deviceId: "abcdefgh", name: "n",
      workDir: "/w" }, 0o600), st);
    await tick(loadConfig("/x", { fleetUrl: `http://127.0.0.1:${diskStub.port}`, token: "t", deviceId: "abcdefgh", name: "n",
      workDir: diskWork }, 0o600), st);
  } finally {
    console.log = diskLog;
    diskStub.stop(true);
    rmSync(diskWork, { recursive: true, force: true });
  }
  const [noDir, realDir] = beatBodies;
  const pair = (d: { freeBytes: number; totalBytes: number } | undefined): boolean =>
    !!d && Number.isFinite(d.freeBytes) && Number.isFinite(d.totalBytes) && d.freeBytes >= 0 && d.totalBytes >= d.freeBytes;
  check("(HD.disk) the heartbeat's disk pair is this machine's own reading: omitted when the work dir cannot be read, real numbers with free ≤ total when it can",
    noDir?.disk === undefined && pair(realDir?.disk),
    `noDir=${JSON.stringify(noDir?.disk ?? null)} real=${JSON.stringify(realDir?.disk ?? null)}`);
  // …and the config door: a value this rail has no reading for must not reach the arithmetic above.
  // A 0 would make a machine claim nothing forever and silently, which is the failure mode every
  // other floor in loadConfig exists to refuse.
  const cfgWith = (v: unknown): number => loadConfig("/x", {
    fleetUrl: "http://h", token: "t", deviceId: "abcdefgh", name: "n", workDir: "/w",
    ...(v === undefined ? {} : { maxParallelSuites: v }),
  }, 0o600).maxParallelSuites;
  check("(HD) the cap defaults to 1, floors at 1 and takes whole slots — 0, a negative and a fraction cannot describe this machine",
    cfgWith(undefined) === 1 && cfgWith(0) === 1 && cfgWith(-3) === 1 && cfgWith(2.9) === 2 && cfgWith(2) === 2,
    `default=${cfgWith(undefined)} zero=${cfgWith(0)} neg=${cfgWith(-3)} frac=${cfgWith(2.9)}`);
  const cfgBase = { fleetUrl: "http://h", token: "t", deviceId: "abcdefgh", name: "n", workDir: "/w" };
  check("(HD) instanceDir is absent by default and accepts only an explicit absolute directory",
    loadConfig("/x", cfgBase, 0o600).instanceDir === undefined
      && loadConfig("/x", { ...cfgBase, instanceDir: "/instance" }, 0o600).instanceDir === "/instance"
      && (() => { try { loadConfig("/x", { ...cfgBase, instanceDir: "relative" }, 0o600); return false; }
        catch (e) { return String(e).includes("instanceDir"); } })(), "config field");
  const instanceDir = `${ROOT}/daemon-instance-fixture`;
  rmSync(instanceDir, { recursive: true, force: true });
  mkdirSync(`${instanceDir}/src`, { recursive: true });
  mkdirSync(`${instanceDir}/public`, { recursive: true });
  writeFileSync(`${instanceDir}/src/client.ts`, "// source\n");
  for (const name of ["app", "share", "helper", "hub"])
    writeFileSync(`${instanceDir}/public/${name}.js`, "// bundle\n");
  const git = (...args: string[]): number => spawnSync("git", ["-C", instanceDir, ...args], { stdio: "ignore" }).status ?? -1;
  const seeded = git("init", "-q") === 0 && git("add", "src/client.ts") === 0
    && git("-c", "user.name=e2e", "-c", "user.email=e2e@example.test", "commit", "-qm", "seed") === 0
    && git("update-ref", "refs/remotes/canonical/main", "HEAD") === 0;
  check("(HD) setup: the instance fixture has a commit and a canonical/main ref", seeded, `${seeded}`);
  const stamp = Math.floor(Date.now() / 1000) - 100;
  utimesSync(`${instanceDir}/src/client.ts`, stamp, stamp);
  for (const name of ["app", "share", "helper", "hub"])
    utimesSync(`${instanceDir}/public/${name}.js`, stamp + 10, stamp + 10);
  writeFileSync(`${instanceDir}/.fleet-sync-status.json`, JSON.stringify({ at: 1, exit: 7, head: "a".repeat(40) }));
  const fresh = await instanceOf(instanceDir);
  check("(HD) the instance reader measures HEAD, fresh bundles, distance zero and sync exit 7",
    !!fresh && /^[0-9a-f]{40}$/.test(fresh.head) && fresh.bundleStale === false
      && fresh.behindCount === 0 && fresh.syncExit === 7 && Number.isSafeInteger(fresh.at),
    JSON.stringify(fresh));
  utimesSync(`${instanceDir}/src/client.ts`, stamp + 20, stamp + 20);
  const stale = await instanceOf(instanceDir);
  check("(HD) a source newer than public/*.js makes the instance bundle stale",
    stale?.bundleStale === true, JSON.stringify(stale));
  rmSync(`${instanceDir}/.fleet-sync-status.json`);
  check("(HD) a missing sync-status file leaves the instance unreported instead of inventing an exit",
    await instanceOf(instanceDir) === undefined, "missing sync status");
  rmSync(instanceDir, { recursive: true, force: true });

  // THE SHARD FORK (the sharded audit). The suite env a shard job gets is exactly FLEET_E2E_SHARD=k/n,
  // an unsharded job gets nothing, and a shard string the runner would refuse is refused HERE — as null,
  // which `work` reports as unrunnable instead of running the whole suite under one shard's name.
  // MUTATION: make the malformed arm return `{}` ⇒ "0/3", "4/3" and "x" read as an unsharded job ⇒ red.
  check("(HD) a shard job's suite gets FLEET_E2E_SHARD=k/n, an unsharded one nothing, and a malformed shard is refused — never run whole",
    JSON.stringify(shardEnv(undefined)) === "{}" && JSON.stringify(shardEnv("2/3")) === '{"FLEET_E2E_SHARD":"2/3"}'
      && JSON.stringify(shardEnv("1/1")) === '{"FLEET_E2E_SHARD":"1/1"}'
      && shardEnv("0/3") === null && shardEnv("4/3") === null && shardEnv("x") === null && shardEnv("") === null
      && shardEnv("2/3; rm -rf /") === null,
    `2/3=${JSON.stringify(shardEnv("2/3"))} 0/3=${JSON.stringify(shardEnv("0/3"))} x=${JSON.stringify(shardEnv("x"))}`);
  check("(HD) the daemon declares audit-shard — the word the fleet offers shard jobs on",
    DAEMON_FEATURES.includes("audit-shard"), JSON.stringify(DAEMON_FEATURES));

  // (HD.scope) THE AUDIT SCOPE FORK. A `quiet`/`deploy` audit's claim carries `skipUnits: ["dom"]`, a
  // `nightly` one `domMutants: true`; the suite gets exactly FLEET_E2E_SKIP_UNITS / FLEET_E2E_DOM_MUTANTS
  // from them, a claim with neither gets nothing, and every value the daemon will not turn into an env
  // word — or either field on a kind that is not an audit — is null, which `work` reports unrunnable.
  // MUTATION: drop the kind arm in daemon.ts#auditScopeEnv ⇒ a lane-suite with skipUnits reads as a
  // scoped audit ⇒ red.
  const scopeOf = (kind: string | undefined, su: unknown, dm: unknown): string => JSON.stringify(auditScopeEnv(kind, su, dm));
  check("(HD.scope) an audit's skipUnits reach its suite as FLEET_E2E_SKIP_UNITS and domMutants as FLEET_E2E_DOM_MUTANTS=1, a claim with neither gets nothing",
    scopeOf("audit", ["dom"], undefined) === '{"FLEET_E2E_SKIP_UNITS":"dom"}'
      && scopeOf(undefined, ["dom", "ctl"], undefined) === '{"FLEET_E2E_SKIP_UNITS":"dom,ctl"}'
      && scopeOf("audit", undefined, true) === '{"FLEET_E2E_DOM_MUTANTS":"1"}'
      && scopeOf("audit", ["dom"], true) === '{"FLEET_E2E_SKIP_UNITS":"dom","FLEET_E2E_DOM_MUTANTS":"1"}'
      && scopeOf(undefined, undefined, undefined) === "{}" && scopeOf("command", undefined, undefined) === "{}",
    `skip=${scopeOf("audit", ["dom"], undefined)} mutants=${scopeOf("audit", undefined, true)} none=${scopeOf(undefined, undefined, undefined)}`);
  check("(HD.scope) a lane-suite or command claim carrying either field, and any malformed value, is refused — never run whole",
    scopeOf("lane-suite", ["dom"], undefined) === "null" && scopeOf("command", undefined, true) === "null"
      && scopeOf("daemon-update", ["dom"], undefined) === "null"
      && ["dom", [], ["DOM"], ["a,b"], ["a b"], ["a=b"], [1], [""]].every((v) => scopeOf("audit", v, undefined) === "null")
      && [false, 1, "true", null].every((v) => scopeOf("audit", undefined, v) === "null"),
    `lane-suite=${scopeOf("lane-suite", ["dom"], undefined)} command=${scopeOf("command", undefined, true)} empty=${scopeOf("audit", [], undefined)}`);
  check("(HD.scope) the daemon declares audit-skip-units — the word the fleet offers a scoped audit on",
    DAEMON_FEATURES.includes("audit-skip-units"), JSON.stringify(DAEMON_FEATURES));
  // …AND `work` HONOURS THE NULL: a stub fleet lists one audit and answers its claim with a scope this
  // daemon will not run; the tick's run must report it 127 and ask for no bundle — the full suite in
  // its place would be filed as the scoped run. The claim request in the stub's list is the
  // precondition: it proves the run got as far as the fork. MUTATION: delete the `scopeVars === null`
  // return in daemon.ts#work ⇒ the run asks for the bundle and reports no 127 ⇒ red.
  const scopeAsked: string[] = [];
  let scopeReport: { jobId?: string; exitCode?: number | null; tail?: string } | null = null;
  let scopeListed = false;
  const scopeStub = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const path = new URL(req.url).pathname;
    scopeAsked.push(path);
    if (path === "/api/helper/device") return Response.json({ desiredMode: "active" });
    if (path === "/api/helper/jobs") {
      const jobs = scopeListed ? [] : [{ id: "scope-e2e", kind: "audit", repo: "/r", main: "main", branches: [], covers: 1,
        claim: null, localRunning: false }];
      scopeListed = true;
      return Response.json({ jobs });
    }
    if (path === "/api/helper/claim")
      return Response.json({ job: { id: "scope-e2e", kind: "audit", repo: "/r", main: "main", mainSha: "a".repeat(40),
        skipUnits: ["dom,ctl"] } });
    if (path === "/api/helper/result") { scopeReport = await req.json(); return Response.json({ result: "unknown" }); }
    return new Response("not found", { status: 404 });
  } });
  const scopeWork = mkdtempSync(`${tmpdir()}/fleet-hd-scope-`);
  const scopeCfg = loadConfig("/x", { fleetUrl: `http://127.0.0.1:${scopeStub.port}`, token: "t", deviceId: "abcdefgh", name: "n",
    workDir: scopeWork }, 0o600);
  const scopeLog = console.log;
  console.log = () => {};
  try {
    await tick(scopeCfg, { offUntil: 0, lastMode: "" });
    for (let i = 0; i < 100 && scopeReport === null; i++) await Bun.sleep(50);
  } finally {
    console.log = scopeLog;
    scopeStub.stop(true);
    rmSync(scopeWork, { recursive: true, force: true });
  }
  const scopeGot = scopeReport as { jobId?: string; exitCode?: number | null; tail?: string } | null;
  check("(HD.scope) a claimed audit whose skipUnits the daemon will not run is reported 127 before any bundle is asked for",
    scopeAsked.includes("/api/helper/claim") && scopeGot?.jobId === "scope-e2e" && scopeGot.exitCode === 127
      && /skipUnits\/domMutants/.test(scopeGot.tail ?? "") && !scopeAsked.some((p) => p.includes("bundle")),
    `asked=${JSON.stringify(scopeAsked)} report=${JSON.stringify(scopeGot)?.slice(0, 300)}`);

  // (HD.down) FROM THE SHUTDOWN SIGNAL ON, NO NEW JOB (checker, Schritt 1 Bericht 1). The signal
  // handler reports the runs it holds and the process ends up to SHUTDOWN_REPORT_CAP_MS later; before,
  // the poll loop went on inside that window and a freed slot could claim a job that then lapsed.
  // (a) a tick after the signal asks the fleet nothing at all. (b) a claim that was on the wire when
  // the signal came (the stub sets the flag while answering it) runs nothing and is reported
  // `shutdown` — no bundle asked. The claim in the stub's list is the precondition that the run got
  // that far. MUTATION: drop the `st.goingDown` return in daemon.ts#tick ⇒ (a) asks /api/helper/device
  // ⇒ red; drop the one in daemon.ts#work ⇒ (b) asks for the bundle and reports no shutdown ⇒ red.
  const downAsked: string[] = [];
  let downReport: { jobId?: string; exitCode?: number | null; reason?: string } | null = null;
  let downListed = false;
  const downSt: { offUntil: number; lastMode: string; goingDown?: boolean } = { offUntil: 0, lastMode: "", goingDown: true };
  const downStub = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const path = new URL(req.url).pathname;
    downAsked.push(path);
    if (path === "/api/helper/device") return Response.json({ desiredMode: "active" });
    if (path === "/api/helper/jobs") {
      const jobs = downListed ? [] : [{ id: "down-e2e", kind: "audit", repo: "/r", main: "main", branches: [], covers: 1,
        claim: null, localRunning: false }];
      downListed = true;
      return Response.json({ jobs });
    }
    if (path === "/api/helper/claim") {
      downSt.goingDown = true;                  // the owner's shutdown, while this claim is answered
      return Response.json({ job: { id: "down-e2e", kind: "audit", repo: "/r", main: "main", mainSha: "a".repeat(40) } });
    }
    if (path === "/api/helper/result") { downReport = await req.json(); return Response.json({ result: "unknown" }); }
    return new Response("not found", { status: 404 });
  } });
  const downWork = mkdtempSync(`${tmpdir()}/fleet-hd-down-`);
  const downCfg = loadConfig("/x", { fleetUrl: `http://127.0.0.1:${downStub.port}`, token: "t", deviceId: "abcdefgh", name: "n",
    workDir: downWork }, 0o600);
  const downLog = console.log;
  let afterSignal: string[] = [];
  console.log = () => {};
  try {
    await tick(downCfg, downSt);
    afterSignal = [...downAsked];
    downSt.goingDown = false;
    await tick(downCfg, downSt);
    for (let i = 0; i < 100 && downReport === null; i++) await Bun.sleep(50);
    await Bun.sleep(200);
  } finally {
    console.log = downLog;
    downStub.stop(true);
    rmSync(downWork, { recursive: true, force: true });
  }
  const downGot = downReport as { jobId?: string; exitCode?: number | null; reason?: string } | null;
  check("(HD.down) after the shutdown signal a tick asks the fleet nothing — no beat, no job list, no claim",
    afterSignal.length === 0, JSON.stringify(afterSignal));
  check("(HD.down) a claim answered after the signal runs nothing: reported `shutdown` with no exit code, no bundle asked, no run dir left",
    downAsked.includes("/api/helper/claim") && downGot?.jobId === "down-e2e" && downGot.reason === "shutdown"
      && downGot.exitCode === null && !downAsked.some((p) => p.includes("bundle")),
    `asked=${JSON.stringify(downAsked)} report=${JSON.stringify(downGot)}`);

  check("(HD) the tail and the trail id are taken exactly the way the portal asks a human to take them",
    tailOf("a\nb\nc\nd", 2) === "c\nd" && trailIdOf(`noise ${TRAIL} more`) === TRAIL
      && trailIdOf("no trail here") === undefined,
    `${JSON.stringify(tailOf("a\nb\nc\nd", 2))} ${trailIdOf(`x ${TRAIL}`)}`);

  const failFixture = `${ROOT}/daemon-fail-fixture`;
  const failLog = `${failFixture}/suite.log`;
  rmSync(failFixture, { recursive: true, force: true });
  mkdirSync(`${failFixture}/tree/e2e-trail`, { recursive: true });
  await Bun.write(failLog, "FAIL  log decoy\n2 FAILURES\n");
  await Bun.write(`${failFixture}/tree/e2e-trail/${TRAIL}.jsonl`, [
    JSON.stringify({ ok: true, check: "passing decoy" }),
    JSON.stringify({ ok: false, check: "trail failure alpha" }),
    JSON.stringify({ ok: false, check: "trail failure beta" }),
  ].join("\n") + "\n");
  const trailFails = await failNamesOf(failLog, TRAIL);
  check("(HD) a synthetic run with log+trail reports the exact ok:false check names from the trail",
    JSON.stringify(trailFails) === '["trail failure alpha","trail failure beta"]',
    JSON.stringify(trailFails));
  // a quarantined row is ok:false in the trail but QUAR in the log: counting it as a fail would make
  // fails longer than the tail's N FAILURES, and server.ts#postLandAuditChecks then answers null
  await Bun.write(`${failFixture}/tree/e2e-trail/${TRAIL}.jsonl`, [
    JSON.stringify({ ok: false, check: "trail failure counted" }),
    JSON.stringify({ ok: false, check: "trail failure quarantined", quarantined: true }),
  ].join("\n") + "\n");
  const quarFails = await failNamesOf(failLog, TRAIL);
  check("(HD) a trail with one FAIL and one quarantined row reports exactly the FAIL row — a QUAR is no fail",
    JSON.stringify(quarFails) === '["trail failure counted"]',
    JSON.stringify(quarFails));
  await Bun.write(failLog, "FAIL  fallback failure alpha  (detail)\nPASS  decoy\nFAIL  fallback failure beta\n2 FAILURES\n");
  const fallbackFails = await failNamesOf(failLog, undefined);
  check("(HD) a synthetic run WITHOUT a trail falls back to the log's ^FAIL lines",
    JSON.stringify(fallbackFails) === '["fallback failure alpha","fallback failure beta"]',
    JSON.stringify(fallbackFails));
  rmSync(failFixture, { recursive: true, force: true });

  // ===== (HD.2) THE SCRATCH FLEET, THE COUNTING PROXY, AND THE STAND-IN SUITE ====================
  // e2e/helper-portal.ts leaves the server on a seconds-long claim timeout — right for a lapse
  // check, fatal for a daemon that clones, installs and runs before it reports. Restarted here.
  const DAEMON = resolve(import.meta.dir, "../helper-daemon/daemon.ts");
  // THE SOURCE OF THE SELF-UPDATE in (HD.8): a repository whose `helper-daemon/daemon.ts` is THIS
  // daemon, byte for byte, so that the tree the daemon clones, checks and restarts from is the real
  // program at a real commit — its heartbeat after the restart is then a `git rev-parse` of a tree
  // this suite can name. The server is pointed at it through FLEET_HELPER_UPDATE_REPO (the staged
  // instance runs from no checkout of its own, so the default source would be a 503).
  const UPD = `${ROOT}/daemonupdaterepo`;
  rmSync(UPD, { recursive: true, force: true });
  mkdirSync(`${UPD}/helper-daemon`, { recursive: true });
  // THE WHOLE STAGED DIRECTORY, not `daemon.ts` alone — derived, like everything else this suite
  // clones. The single-file copy this replaced was a hand-written list of one, and it broke the
  // moment daemon.ts grew a sibling: `8fbd46a9` (2026-09-15) added `helper-daemon/result-retry.ts`
  // and the import of it, so the clone could no longer RESOLVE, `bun build --target=bun` exited 1,
  // and (HD.8) read that as "a tree that does not parse". The daemon then never swapped its symlink
  // and stayed dead for the rest of the module — one root, TWENTY red lines, through (HD.9b) and all
  // of (HD.10). No gate runs this suite (docs/verify-tiering.md §6.1), so it sat red from 09-15 until
  // the next run of it, 2026-09-17. What is copied here is exactly what e2e-stage.sh derived into
  // this instance, which is the same rule the check below asserts.
  cpSync(dirname(DAEMON), `${UPD}/helper-daemon`, { recursive: true });
  // …AND THE REST OF THE DAEMON'S IMPORT CLOSURE, outside helper-daemon/. The same root one
  // directory further out: `9301d7e2` (2026-10-05) made daemon.ts import `../src/protocol`, which
  // imports `../model-register`, and a clone of helper-daemon/ alone could no longer RESOLVE —
  // measured 2026-10-07 on tree 0d63dbb3 (trail postland-audit-…-14825): `Could not resolve:
  // "../src/protocol"`, (HD.8) read it as "does not parse", twelve (HD) lines red through (HD.9b).
  // Derived the way e2e-stage.sh#_stage_closure derives this instance — import-anchored relative
  // specifiers, Bun's resolution order, transitive — from the staged copy, so the next sibling or
  // parent the daemon grows rides along with no edit here. A specifier that resolves to nothing
  // THROWS: a fixture that silently lacks a file is exactly the red this replaces.
  const importClosure = (root: string, entry: string): string[] => {
    const norm = (p: string): string => {
      const out: string[] = [];
      for (const seg of p.split("/")) {
        if (seg === "." || seg === "") continue;
        if (seg === ".." && out.length > 0 && out[out.length - 1] !== "..") { out.pop(); continue; }
        out.push(seg);
      }
      return out.join("/");
    };
    const resolveSpec = (rel: string): string | null => {
      for (const ext of [".ts", ".tsx", "/index.ts", ""])
        if (existsSync(`${root}/${rel}${ext}`) && statSync(`${root}/${rel}${ext}`).isFile()) return `${rel}${ext}`;
      return null;
    };
    const seen: string[] = [];
    const pending = [entry];
    while (pending.length > 0) {
      const f = pending.shift()!;
      if (seen.includes(f)) continue;
      seen.push(f);
      // either quote, as a MATCHED pair: a single-quoted relative import would otherwise drop out of
      // the list silently and the fixture would lack a file without any error (review of 0ad70ed2)
      for (const m of readFileSync(`${root}/${f}`, "utf8").matchAll(/(?:from|import)\s*\(?\s*(["'])(\.[^"']*)\1/g)) {
        const hit = resolveSpec(norm(`${dirname(f)}/${m[2]!}`));
        if (!hit) throw new Error(`${f} imports "${m[2]}", which resolves to no file under ${root}`);
        pending.push(hit);
      }
    }
    return seen;
  };
  const daemonClosure = importClosure(ROOT, "helper-daemon/daemon.ts").filter((f) => !f.startsWith("helper-daemon/"));
  for (const f of daemonClosure) {
    mkdirSync(dirname(`${UPD}/${f}`), { recursive: true });
    cpSync(`${ROOT}/${f}`, `${UPD}/${f}`);
  }
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"],
    ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "commit", "-qm", "the daemon, as shipped"]])
    spawnSync("git", ["-C", UPD, ...args]);
  // A VINTAGE OF ITS OWN, for the guard in (HD.9b). The server refuses a command-job claim whose
  // device names a `daemonSha` that does not have the command-kind commit as an ancestor, measured
  // in FLEET_HELPER_UPDATE_REPO. The real floor (`1748417`) is a commit of the SOURCE repo, which
  // this fixture has never heard of — so the fixture gets two commits and the server is pointed at
  // the second: everything below the floor is then a sha this suite can name, and so is everything
  // at or above it. The daemon's own updates in (HD.8) land on top, which is why they keep passing.
  const shaOfUpd = (): string => spawnSync("git", ["-C", UPD, "rev-parse", "HEAD"]).stdout.toString().trim();
  const PRE_FLOOR = shaOfUpd();
  await Bun.write(`${UPD}/helper-daemon/COMMAND-KIND`, "the generation that branches on job kind\n");
  for (const args of [["add", "-A"],
    ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "commit", "-qm", "the command kind"]])
    spawnSync("git", ["-C", UPD, ...args]);
  const CMD_FLOOR = shaOfUpd();
  await killSrv();
  check("(HD) setup: the server restarts with a claim timeout a real run fits inside, and a daemon-vintage floor this fixture can name",
    await startSrv({ audit: true, extra: { FLEET_HELPER_CLAIM_TIMEOUT_MS: "600000", FLEET_HELPER_SWEEP_MS: "15000",
      FLEET_HELPER_UPDATE_REPO: UPD, FLEET_HELPER_CMD_FLOOR_SHA: CMD_FLOOR } })
      && /^[0-9a-f]{40}$/.test(PRE_FLOOR) && /^[0-9a-f]{40}$/.test(CMD_FLOOR) && PRE_FLOOR !== CMD_FLOOR,
    `preFloor=${PRE_FLOOR.slice(0, 8)} floor=${CMD_FLOOR.slice(0, 8)}`);
  await Bun.sleep(750);

  check("(HD) setup: e2e-stage.sh staged helper-daemon/ into this instance (derived, not hand-listed)",
    existsSync(DAEMON), DAEMON);
  // THE SENTINEL THE OFFER DOOR READS. server.ts#laneLocalProof answers `isolatedPreview: false`
  // for every lane whose REPO carries no `fleet-e2e.ts` (repoRunsShortChain — "this repo does not
  // run the claude-fleet chain"), and since 3a5a62b0 the offer door turns that into 409 "preview
  // not owed": a lane in a plain seeded repo can never offer a preview at all. Measured 2026-10-08
  // on e5c95085 — every offer in this module came back `""`, status 409, and the card's suspected
  // 400 was the second door behind it. The lanes here commit a root-level text file, which
  // verify-proportion.ts maps to its conservative default: SELF-ASSESSED, so the offer carries its
  // owedReason (OFFER_BODY) and the bare `{}` is the 400 (K8) keeps measured. Committed on REPO's
  // main once, the way e2e/lane-suite.ts seeds its fixture; idempotent because both helper modules
  // need it and neither may depend on running first. Nothing after this point reads the short
  // chain off it: no later lane in REPO is docs-only, so every land keeps the configured stand-ins.
  if (!existsSync(`${REPO}/fleet-e2e.ts`)) {
    writeFileSync(`${REPO}/fleet-e2e.ts`, "// Fleet chain sentinel: a repo whose lanes can owe a preview (server.ts#repoRunsShortChain)\n");
    for (const args of [["add", "fleet-e2e.ts"], ["commit", "-qm", "fleet chain sentinel"]]) spawnSync("git", ["-C", REPO, ...args]);
  }
  check("(HD) setup: REPO carries the fleet sentinel, so its lanes' previews are self-assessed rather than not owed",
    existsSync(`${REPO}/fleet-e2e.ts`) && spawnSync("git", ["-C", REPO, "status", "--porcelain", "fleet-e2e.ts"]).stdout.toString() === "",
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-1"]).stdout.toString().trim());
  // the fixture must RESOLVE the way the daemon's own update check will — `bun build --target=bun
  // --outdir=…` over the committed clone, parse + resolve, no execution (helper-daemon/daemon.ts,
  // grep check-failed). Same flags on purpose: `--no-bundle` resolves NOTHING and exits 0 over the
  // broken fixture too (measured 2026-10-07). Red here is the one root (HD.8) would otherwise
  // report twelve times over.
  const buildOut = `${UPD}.buildcheck`;
  const fixtureBuild = spawnSync(process.execPath, ["build", "--target=bun", `--outdir=${buildOut}`, "helper-daemon/daemon.ts"],
    { cwd: UPD, stdio: ["ignore", "ignore", "pipe"] });
  rmSync(buildOut, { recursive: true, force: true });
  check("(HD) setup: the update fixture carries the daemon's whole import closure — its daemon.ts resolves from the clone root",
    fixtureBuild.status === 0 && daemonClosure.length > 0 && daemonClosure.every((f) => existsSync(`${UPD}/${f}`)),
    `exit=${fixtureBuild.status} closure=${JSON.stringify(daemonClosure)} ${fixtureBuild.stderr?.toString().slice(0, 300) ?? ""}`);

  const helperToken = ((await (await get("/api/helper/token")).json()) as { token?: string }).token ?? "";
  const HH = { "x-fleet-helper-token": helperToken };
  const hget = (path: string): Promise<Response> => fetch(BASE + path, { headers: HH });
  const hpost = (path: string, body: unknown): Promise<Response> =>
    post(path, body, { ...HH, "content-type": "application/json" });
  const jobsOf = async (): Promise<HelperJob[]> =>
    ((await (await hget(`/api/helper/jobs?deviceId=${DEVICE}`)).json()) as { jobs: HelperJob[] }).jobs;
  const jobFor = async (repo: string): Promise<HelperJob | undefined> =>
    (await jobsOf()).find((j) => j.repo === repo.split("/").pop());
  const liveRepo = async (): Promise<string | null> =>
    (((await (await get("/api/sessions")).json()) as LiveView).postLandAuditLive?.running?.repo) ?? null;
  const waitLocalRun = async (repo: string, timeoutMs = 60_000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await liveRepo()) === repo.split("/").pop()) return true;
      await Bun.sleep(150);
    }
    return false;
  };
  const base = (p: string): string => p.split("/").pop() ?? p;
  const rowsFor = async (repo: string): Promise<Row[]> =>
    (await auditRows()).filter((r) => base(r.repo) === base(repo));
  const authFails = (): number => {
    try {
      return readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n")
        .filter((l) => l.includes('"event":"helper_auth_fail"')).length;
    } catch { return 0; }
  };

  // EVERY REQUEST THE DAEMON MAKES PASSES THROUGH HERE and is recorded with its full URL, which is
  // also how the "never in the URL" half of the token rule is measured rather than asserted. Port 0
  // so the OS picks a free one — the harness's own port bands say nothing about a proxy.
  const seen: string[] = [];
  const reportedBodies: Record<string, unknown>[] = [];
  let restartNextBundle = false;
  let restartEveryBundleJob = "";
  let rejectBundleJob = "";
  let bundleRestarts = 0;
  let proxy: ReturnType<typeof Bun.serve>;
  const startProxy = (port = 0): ReturnType<typeof Bun.serve> => Bun.serve({
    port, hostname: "127.0.0.1",
    fetch: async (req: Request): Promise<Response> => {
      const u = new URL(req.url);
      seen.push(`${req.method} ${u.pathname}${u.search}`);
      const bundleJob = /^\/api\/helper\/bundle\/(.+)$/.exec(u.pathname)?.[1] ?? "";
      if (bundleJob && (restartNextBundle || bundleJob === restartEveryBundleJob)) {
        restartNextBundle = false;
        bundleRestarts++;
        const restartPort = proxy.port;
        proxy.stop(true);
        proxy = startProxy(restartPort);
        return new Response("the stopped proxy never sends this response");
      }
      if (bundleJob && bundleJob === rejectBundleJob)
        return new Response('{"error":"bad token"}', { status: 401, headers: { "content-type": "application/json" } });
      const headers = new Headers(req.headers);
      headers.delete("host");
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
      if (u.pathname === "/api/helper/result" && body) {
        try { reportedBodies.push(JSON.parse(new TextDecoder().decode(body)) as Record<string, unknown>); }
        catch { /* the server remains the authority on malformed JSON */ }
      }
      const res = await fetch(BASE + u.pathname + u.search, { method: req.method, headers, body });
      const out = new Headers();
      const ct = res.headers.get("content-type");
      if (ct) out.set("content-type", ct);
      // the body is re-read rather than streamed: content-encoding was already decoded by the fetch
      // above, so forwarding the original headers would describe bytes that no longer exist
      return new Response(await res.arrayBuffer(), { status: res.status, headers: out });
    },
  });
  proxy = startProxy();
  const PROXY = `http://127.0.0.1:${proxy.port}`;

  // The stand-in for ./e2e-isolated.sh — same currency (exit code, tail, trail id) in milliseconds.
  // It prints its cwd, the files around it and the FLEET_* it inherited, then places two failures
  // before enough filler to push both FAIL lines out of the daemon's 40-line tail. The matching
  // trail remains beside the clone, so the report can still carry their exact names.
  const SUITE = `${ROOT}/fakedaemonsuite`;
  await Bun.write(SUITE, [
    "#!/bin/sh",
    `echo "run pwd=$(pwd) files=$(ls | tr '\\n' ',') recur=[\${FLEET_POSTLAND_AUDIT_CMD:-}] token=[\${FLEET_TOKEN:-}] tmp=[\${TMPDIR:-}]"`,
    `echo "${TRAIL} stand-in trail marker"`,
    // the wrapper's own instance line, verbatim in shape — a red keeps it, which is what C1 is about
    'mkdir -p "${TMPDIR:-/tmp}/fleet-e2e-instance-$$" && echo "kept red" > "${TMPDIR:-/tmp}/fleet-e2e-instance-$$/server.log"',
    'mkdir -p "$PWD/e2e-trail"',
    `printf '%s\\n' '${JSON.stringify({ ok: false, check: "remote trail failure alpha" })}' '${JSON.stringify({ ok: false, check: "remote trail failure beta" })}' > "$PWD/e2e-trail/${TRAIL}.jsonl"`,
    'echo "FAIL  remote trail failure alpha"',
    'echo "FAIL  remote trail failure beta"',
    'i=0; while [ "$i" -lt 60 ]; do echo "trailing filler $i"; i=$((i + 1)); done',
    `echo "run pwd=$(pwd) files=$(ls | tr '\\n' ',') recur=[\${FLEET_POSTLAND_AUDIT_CMD:-}] token=[\${FLEET_TOKEN:-}] tmp=[\${TMPDIR:-}]"`,
    `echo "PASS  trail: the run wrote a durable per-check trail  (file=$PWD/e2e-trail/${TRAIL}.jsonl rows=${REMOTE_PRE_TRAIL_CHECKS})"`,
    `echo "PASS  trail: one row per check() call — trail rows match the suite's result count  (rows=${REMOTE_PRE_TRAIL_CHECKS} results=${REMOTE_PRE_TRAIL_CHECKS})"`,
    'echo "PASS  trail: the trail is outside the instance dir"',
    'echo "PASS  trail: a node_modules symlink whose target is not a work tree never falls back to the staged wrapper"',
    'echo "PASS  trail: sentinel check — its own row is asserted below"',
    'echo "PASS  trail: a known check row carries the full shape"',
    'echo "PASS  trail: rows name the tree under test"',
    'echo "PASS  trail: a failing check row keeps its detail"',
    'echo "PASS  trail: a passing check row carries no detail"',
    'echo "2 FAILURES"',
    "exit 1",
  ].join("\n"));
  chmodSync(SUITE, 0o755);

  const WORK = `${ROOT}/daemonwork`;
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  const CFG = `${ROOT}/daemon-config.json`;
  const writeConfig = async (over: Record<string, unknown> = {}, mode = 0o600): Promise<void> => {
    await Bun.write(CFG, `${JSON.stringify({
      fleetUrl: PROXY, token: helperToken, deviceId: DEVICE, name: DEVICE_NAME, workDir: WORK,
      pollSec: 2, offRecheckSec: 3600, quietHours: null, maxLoad1: null,
      capabilities: ["bun", "git"], suiteCmd: SUITE, suiteTimeoutSec: 120, keepRuns: 3, enabled: true,
      ...over,
    }, null, 2)}\n`);
    chmodSync(CFG, mode);
  };
  const DLOG = `${ROOT}/daemon.log`;
  let logSeq = 0;
  // THE DAEMON RUNS UNDER `init.defaultBranch=master`, and that is the point of this constant. A
  // helper bundle carries its refs and NO HEAD, so a clone that does not name a ref only checks
  // anything out when git can GUESS one — and it guesses with `init.defaultBranch`. This box has it
  // on `main`, which is exactly the setting under which the bug of 2026-08-29 (an audit job cloned
  // without `-b`, empty tree, `install failed`, ledger row `unknown`) is INVISIBLE. Debian's
  // default is `master`, and so is an unset one.
  // GIT_CONFIG_* is the way in that touches the DAEMON's environment only: `~/.gitconfig` on this
  // machine is shared reality outside this repo and is never written by a suite.
  const MASTER_DEFAULT: Record<string, string> = {
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "init.defaultBranch", GIT_CONFIG_VALUE_0: "master",
  };
  // `entry` is the daemon FILE to run — the staged copy by default, and in (HD.8) the one behind
  // the symlink the update just moved, which is what the unit's ExecStart runs on the real machine
  const startDaemon = (entry = DAEMON): { proc: ReturnType<typeof Bun.spawn>; log: string } => {
    const log = `${DLOG}.${++logSeq}`;
    rmSync(log, { force: true });
    // ONE fd for both streams, opened here and closed by the OS when this process ends: passing a
    // BunFile twice gives the two streams independent write positions and they overwrite each other.
    const fd = openSync(log, "a");
    return {
      proc: Bun.spawn(["bun", entry, CFG],
        { cwd: ROOT, stdin: "ignore", stdout: fd, stderr: fd, env: { ...process.env, ...MASTER_DEFAULT } }),
      log,
    };
  };
  const logText = (p: string): string => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
  const waitLog = async (p: string, needle: string, timeoutMs = 20_000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (logText(p).includes(needle)) return true;
      await Bun.sleep(100);
    }
    return false;
  };
  const selfTokenOf = async (slot: number): Promise<string> => {
    let token = "";
    for (let i = 0; i < 60; i++) {
      try {
        token = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
          { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "";
      } catch { /* state file mid-write */ }
      if (/^[0-9a-f]{32}$/.test(token)) return token;
      await Bun.sleep(50);
    }
    return token;
  };
  const previewReport = async (name: string, result: Record<string, unknown>): Promise<{
    status: number; body: { offer?: { state?: string; result?: { checks?: CheckCount | null } } };
  }> => {
    const lane = await openLane(REPO, name);
    const token = await selfTokenOf(lane.slot);
    const headers = { "x-fleet-self-token": token, "content-type": "application/json" };
    // The offer door refuses to MINT while no device is inside the online window
    // (server.ts#helperPresence). This section runs with the daemon deliberately wished OFF and
    // therefore silent, so the last real heartbeat is minutes of test time away by now — the beat
    // below states the precondition instead of leaning on how long the section above happened to
    // take. It touches lastSeen only; the owner's `off` wish and the daemon's silence are untouched,
    // and it goes straight to the fleet rather than through the recording proxy, so `seen` is not
    // moved by it either.
    await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME });
    const offerRes = await fetch(BASE + "/api/self/suite-offer",
      { method: "POST", headers, body: OFFER_BODY });
    const offer = (await offerRes.json()) as { offer?: { id?: string } };
    const jobId = offer.offer?.id ?? "";
    await hpost("/api/helper/claim", { jobId, deviceId: DEVICE });
    const resultRes = await hpost("/api/helper/result", { jobId, ...result });
    const read = await fetch(BASE + "/api/self/suite-offer", { headers: { "x-fleet-self-token": token } });
    const body = await read.json() as { offer?: { state?: string; result?: { checks?: CheckCount | null } } };
    await post(`/api/slots/${lane.slot}/kill`, {});
    return { status: resultRes.status, body };
  };

  // ===== (HD.3) THE TWO CONFIG REFUSALS — a wrong credential costs ONE request, ever =============
  // The daemon's answer to both is to STOP, and the unit template pairs that exit code with
  // systemd's RestartPreventExitStatus. That pairing IS the no-retry-storm property: retrying a
  // rejected credential can only ever fill the fleet's audit trail with helper_auth_fail rows.
  await writeConfig({}, 0o644);
  const loose = startDaemon();
  const looseCode = await loose.proc.exited;
  check("(HD) should-reject: a config file readable by anyone but its owner is refused, with no request made",
    looseCode === EXIT_CONFIG && seen.length === 0 && logText(loose.log).includes("must be 0600"),
    `exit=${looseCode} requests=${seen.length} ${logText(loose.log).trim().slice(0, 160)}`);

  const failsBefore = authFails();
  await writeConfig({ token: "0".repeat(32) });
  const bad = startDaemon();
  const badCode = await bad.proc.exited;
  await Bun.sleep(1500); // a storm would show itself here — well past two 2s poll intervals
  check("(HD) A REJECTED TOKEN COSTS EXACTLY ONE REQUEST: the daemon stops instead of retrying",
    badCode === EXIT_CONFIG && seen.length === 1 && seen[0]?.startsWith("POST /api/helper/device") === true
      && authFails() === failsBefore + 1,
    `exit=${badCode} requests=${JSON.stringify(seen)} authFails ${failsBefore}→${authFails()}`);
  seen.length = 0;

  // ===== (HD.4) THE WHOLE RITUAL, RUN BY A PROCESS ==============================================
  // The decoy occupies the local drain (25s), so the land that follows queues a job nothing here is
  // running — the same fixture e2e/helper-portal.ts needs and for the same reason: a claimable job
  // does not otherwise exist, because the drain starts on the land that queued it.
  const DECOY = `${REPO}-daemondecoy`;
  await seedRepo(DECOY);
  const rowsAtStart = (await rowsFor(REPO)).length;
  await setAuditMode("crash");
  const decoy = await openLane(DECOY, "daemondecoy");
  await driveMerge(decoy, decoy.branch);
  check("(HD) setup: the decoy's land took the local drain", await waitLocalRun(DECOY), `live=${await liveRepo()}`);
  await setAuditMode("green");

  // the lane whose landed tree the daemon will be handed. It carries a package.json so that
  // `bun install --frozen-lockfile` — the step the daemon runs verbatim, not a stand-in — has
  // something real to answer.
  const job: Lane = await openLane(REPO, "daemonjob");
  await Bun.write(`${job.cwd}/package.json`, '{"name":"daemon-e2e-fixture","private":true}\n');
  spawnSync("git", ["-C", job.cwd, "add", "package.json"]);
  spawnSync("git", ["-C", job.cwd, "commit", "-qm", "daemon fixture package.json"]);
  const landed = await driveMerge(job, job.branch);
  const jobSha = headOf();
  const queued = await jobFor(REPO);
  check("(HD) setup: the land queued an OPEN audit job for the daemon to find",
    landed.gone && queued?.claim === null && queued.localRunning === false,
    `${landed.gone} ${JSON.stringify(queued)}`);

  // THE FIXTURE MUST BE ABLE TO SEE THE BUG BEFORE IT CLAIMS THE FIX. `MASTER_DEFAULT` is only a
  // pair of environment variables until something shows what they do, so the two clones below are
  // driven by hand under exactly the environment the daemon is about to get: a plain clone of a
  // HEAD-less bundle must come back EMPTY, and the same clone with `-b main` must come back full.
  // Without this pair, the green ledger row further down would be a statement about this machine's
  // ~/.gitconfig rather than about the daemon.
  const BUNDLE = `${ROOT}/headless.bundle`;
  rmSync(BUNDLE, { force: true });
  const bundled = spawnSync("git", ["-C", REPO, "bundle", "create", BUNDLE, "main"]);
  const cloneFiles = (name: string, extra: string[]): number => {
    const dir = `${ROOT}/${name}`;
    rmSync(dir, { recursive: true, force: true });
    spawnSync("git", ["clone", "-q", ...extra, BUNDLE, dir], { env: { ...process.env, ...MASTER_DEFAULT } });
    try { return readdirSync(dir).filter((n) => n !== ".git").length; } catch { return -1; }
  };
  const plainClone = cloneFiles("headlessplain", []);
  const refClone = cloneFiles("headlessref", ["-b", "main"]);
  rmSync(`${ROOT}/headlessplain`, { recursive: true, force: true });
  rmSync(`${ROOT}/headlessref`, { recursive: true, force: true });
  rmSync(BUNDLE, { force: true });
  check("(HD) precondition: under init.defaultBranch=master a PLAIN clone of a HEAD-less bundle really is EMPTY — this fixture can see the bug",
    bundled.status === 0 && plainClone === 0 && refClone > 0,
    `bundle=${bundled.status} plain=${plainClone} file(s), -b main=${refClone} file(s)`);

  await writeConfig();
  restartNextBundle = true;
  const daemon = startDaemon();
  check("(HD) the daemon starts and reads its config", await waitLog(daemon.log, "helper-daemon up"),
    logText(daemon.log).slice(0, 200));
  const claimedByDaemon = await (async (): Promise<HelperJob | undefined> => {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const j = await jobFor(REPO);
      if (j?.claim) return j;
      await Bun.sleep(200);
    }
    return await jobFor(REPO);
  })();
  check("(HD) THE DAEMON CLAIMED THE JOB — no human clicked anything",
    claimedByDaemon?.claim?.name === DEVICE_NAME, JSON.stringify(claimedByDaemon));

  const remoteRow = await (async (): Promise<Row | undefined> => {
    const deadline = Date.now() + 180_000;
    for (;;) {
      const rows = await rowsFor(REPO);
      const fresh = rows.slice(0, Math.max(0, rows.length - rowsAtStart));
      if (fresh.length || Date.now() >= deadline) return fresh[0];
      await Bun.sleep(300);
    }
  })();
  check("(HD) THE LEDGER ROW CAME BACK red, against the exact tree that was handed over",
    remoteRow?.result === "red" && remoteRow.mainSha === jobSha && remoteRow.exitCode === 1
      && remoteRow.covers.some((c) => c.branch === job.branch),
    JSON.stringify(remoteRow).slice(0, 280));
  // THE DONE-CRITERION OF THE 2026-08-29 FIX, stated as its own check so a regression reads as what
  // it is: the whole empty-clone class ends as `unknown` with a reason, never as a red — honest,
  // and worth nothing, because nothing was measured.
  check("(HD) …and it is a MEASURED red under init.defaultBranch=master — not the `unknown` an empty clone produces",
    remoteRow?.result !== "unknown" && (remoteRow?.checks?.ran ?? 0) > 0,
    `result=${remoteRow?.result} reason=${remoteRow?.reason ?? "-"} checks=${JSON.stringify(remoteRow?.checks)}`);
  const bundleGets = seen.filter((request) => request === `GET /api/helper/bundle/${claimedByDaemon?.id}`).length;
  check("(HD) a bundle GET cut by a fleet restart is retried, then the claimed suite still runs and reports",
    bundleRestarts === 1 && bundleGets === 2 && (remoteRow?.checks?.ran ?? 0) > 0,
    `restarts=${bundleRestarts} bundleGets=${bundleGets} checks=${JSON.stringify(remoteRow?.checks)}`);
  check("(HD) …and it is MARKED REMOTE with this machine's name and the trail id the daemon read out of the log",
    remoteRow?.remote?.name === DEVICE_NAME && remoteRow.remote.trail === TRAIL
      && remoteRow.remote.reportedAt >= remoteRow.remote.claimedAt,
    JSON.stringify(remoteRow?.remote));
  // THE PROOF OF THE 2026-08-29 CLASS-FIX, and the only check in this file that can carry it: the
  // daemon really runs here, so `remote.clonedSha` is a `git rev-parse HEAD` performed in the clone
  // rather than anything this suite arranged. Two statements, both needed — it is PRESENT (a daemon
  // that stopped sending it would leave the field absent, which the server stores as absence and a
  // reader cannot distinguish from an old row), and it EQUALS the sha the server bundled. While the
  // field did not exist, a remote red over a repo under parallel edit was unfalsifiable: "the helper
  // measured another tree" could be neither shown nor ruled out
  // (docs/messungen/2026-08-29-adjudikation-workhorse-401.md).
  check("(HD) …and the row carries the sha the DAEMON checked out, measured in its own clone, equal to the one handed over",
    !!remoteRow?.remote?.clonedSha && remoteRow.remote.clonedSha === jobSha
      && remoteRow.mainSha === jobSha,
    `cloned=${remoteRow?.remote?.clonedSha ?? "ABSENT"} mainSha=${remoteRow?.mainSha} handedOver=${jobSha}`);
  const reported = reportedBodies.find((b) => b.jobId === claimedByDaemon?.id);
  check("(HD) the daemon's real result POST carries the exact fail names from its synthetic trail",
    JSON.stringify(reported?.fails) === '["remote trail failure alpha","remote trail failure beta"]',
    JSON.stringify(reported));

  const probeCfg = loadConfig(CFG, JSON.parse(readFileSync(CFG, "utf8")) as unknown, statSync(CFG).mode);
  const failedBundleJob: ClaimedJob = {
    id: "bundle-failure-probe", repo: "stub-fleet", main: "main", mainSha: "f".repeat(40),
  };
  const failureSeenAt = seen.length;
  const failureReportsAt = reportedBodies.length;
  restartEveryBundleJob = failedBundleJob.id;
  const failedBundle = await downloadBundle(probeCfg, failedBundleJob, async () => {});
  restartEveryBundleJob = "";
  const failureGets = seen.slice(failureSeenAt)
    .filter((request) => request === `GET /api/helper/bundle/${failedBundleJob.id}`).length;
  const failureReport = reportedBodies.slice(failureReportsAt).find((body) => body.jobId === failedBundleJob.id);
  check("(HD) exhausted bundle socket retries post one named could-not-start result instead of leaving the claim held",
    failedBundle === null && failureGets === 5 && failureReport?.exitCode === 127
      && String(failureReport.tail).startsWith("bundle-download-failed after 5 attempts:"),
    `bundle=${failedBundle === null ? "null" : "bytes"} gets=${failureGets} report=${JSON.stringify(failureReport)}`);

  const authBundleJob: ClaimedJob = {
    id: "bundle-auth-probe", repo: "stub-fleet", main: "main", mainSha: "e".repeat(40),
  };
  const authSeenAt = seen.length;
  const authReportsAt = reportedBodies.length;
  rejectBundleJob = authBundleJob.id;
  let authBundleError = "";
  try { await downloadBundle(probeCfg, authBundleJob, async () => {}); }
  catch (error) { authBundleError = error instanceof Error ? error.message : String(error); }
  rejectBundleJob = "";
  const authGets = seen.slice(authSeenAt)
    .filter((request) => request === `GET /api/helper/bundle/${authBundleJob.id}`).length;
  check("(HD) a bundle 401 costs exactly one GET and no result POST — authentication is not transient",
    authGets === 1 && reportedBodies.length === authReportsAt && authBundleError.includes("401 on /api/helper/bundle/"),
    `gets=${authGets} reports=${reportedBodies.length - authReportsAt} error=${authBundleError}`);
  check("(HD) the row stores those bounded names and corroborates a summary whose FAIL lines fell outside the tail",
    JSON.stringify(remoteRow?.fails) === '["remote trail failure alpha","remote trail failure beta"]'
      && remoteRow?.checks?.failed === 2
      && remoteRow.cmd.includes("remote helper") && remoteRow.cmd.includes(DEVICE_NAME),
    `${JSON.stringify(remoteRow?.fails)} ${JSON.stringify(remoteRow?.checks)} ${remoteRow?.cmd}`);
  check("(HD) remote checks.ran uses the retained trail self-count as the complete run total",
    remoteRow?.checks?.ran === REMOTE_TOTAL_CHECKS
      && remoteRow.checks.ranIsLowerBound === undefined,
    `${JSON.stringify(remoteRow?.checks)} expected=${REMOTE_TOTAL_CHECKS}`);
  const dossier = await (await get(`/api/lane?branch=${encodeURIComponent(job.branch)}`)).json() as {
    audits?: { state?: string; value?: { rows?: { fails?: string[] }[] } };
  };
  check("(HD) the lane's Audit/Ledger projection carries the same bounded fail names to its reader",
    dossier.audits?.state === "read"
      && JSON.stringify(dossier.audits.value?.rows?.[0]?.fails) === '["remote trail failure alpha","remote trail failure beta"]',
    JSON.stringify(dossier.audits));
  // THE CLONE IS REAL, and the tail proves it three ways at once: the suite ran in a scratch
  // directory (never the fleet's own tree), that directory carried the landed lane's file AND the
  // node_modules `bun install --frozen-lockfile` just produced, and it inherited NO FLEET_* — the
  // recursion server.ts strips for its own audit child, stripped here for the same reason.
  const out = remoteRow?.out ?? "";
  // the cwd is matched by SHAPE, not against `${WORK}`: this box answers /var out of /private/var,
  // so the path the suite reports and the path this module holds are the same directory spelled two
  // ways — a string compare would fail on a correct daemon.
  const ranIn = /pwd=(\S+)/.exec(out)?.[1] ?? "";
  check("(HD) the daemon cloned, installed and ran IN THE CLONE — the landed file and node_modules are there",
    /\/daemonwork\/run-[a-f0-9]{12}-\d+\/tree$/.test(ranIn)
      && out.includes("daemonjob.txt") && out.includes("node_modules") && out.includes("package.json"),
    `pwd=${ranIn} | ${out.split("\n")[0]?.slice(0, 200) ?? "(no tail)"}`);
  check("(HD) …and the suite inherited no FLEET_* — a nested fleet must not audit its own lands",
    out.includes("recur=[]") && out.includes("token=[]"),
    out.split("\n")[0]?.slice(0, 240) ?? "(no tail)");
  // C1 (2026-09-13): the suite's TMPDIR is its own run dir's `tmp/`, BESIDE the tree — never /tmp,
  // which on the work-horse is a tmpfs that kept reds filled to 98 %. The clone is thrown away after
  // the report; the red instance must still be there, because pruneRuns is what bounds it now.
  // MUTATION: drop TMPDIR from daemon.ts#work's suiteEnv ⇒ tmp=[] or the harness's own ⇒ red.
  const ranTmp = /tmp=\[([^\]]*)\]/.exec(out)?.[1] ?? "";
  const cloneGone = await (async (): Promise<boolean> => {
    const deadline = Date.now() + 15_000;
    while (existsSync(ranIn) && Date.now() < deadline) await Bun.sleep(200);
    return ranIn !== "" && !existsSync(ranIn);
  })();
  const keptInstance = ((): string[] => {
    try { return readdirSync(ranTmp).filter((d) => d.startsWith("fleet-e2e-instance-")); } catch { return []; }
  })();
  check("(HD) THE SUITE'S SCRATCH IS <run dir>/tmp BESIDE tree — and the red instance it kept outlives the clone",
    // the run dir is compared by NAME: TMPDIR is the daemon's spelling of WORK, pwd the physical one
    /\/daemonwork\/run-[a-f0-9]{12}-\d+\/tmp$/.test(ranTmp)
      && /(run-[a-f0-9]{12}-\d+)\/tmp$/.exec(ranTmp)?.[1] === /(run-[a-f0-9]{12}-\d+)\/tree$/.exec(ranIn)?.[1]
      && cloneGone && keptInstance.length === 1
      && readFileSync(`${ranTmp}/${keptInstance[0]}/server.log`, "utf8") === "kept red\n",
    `tmp=${ranTmp} pwd=${ranIn} cloneGone=${cloneGone} kept=${JSON.stringify(keptInstance)}`);

  // ===== (HD.5) `off` MEANS NOT ONE REQUEST =====================================================
  // The precondition first, because "no requests" is also what a dead process produces: the counter
  // must be demonstrably MOVING before the wish is set, or this check has measured nothing.
  const movingFrom = seen.length;
  await Bun.sleep(5000); // ≥ two 2s poll intervals
  const moving = seen.length - movingFrom;
  check("(HD) precondition: while the wish is 'active' the daemon really is polling",
    moving > 0, `${moving} request(s) in 5s`);
  const wish = await post(`/api/helper/devices/${DEVICE}/mode`, { mode: "off" });
  check("(HD) setup: the OWNER sets this device's wish-mode to off", wish.ok, `${wish.status}`);
  const learned = await waitLog(daemon.log, "owner wish is off");
  check("(HD) the daemon PULLS the wish on its own next heartbeat — nothing was pushed to it",
    learned, logText(daemon.log).split("\n").slice(-3).join(" | ").slice(0, 200));
  const quietFrom = seen.length;
  await Bun.sleep(9000); // four poll intervals; an active daemon would make ~8 requests here
  const during = seen.length - quietFrom;
  // `exitCode === null` is the ONLY aliveness signal here: Bun sets `killed` to true on any exit,
  // including a clean one, so a check written on it would call a dead daemon alive.
  const alive = daemon.proc.exitCode === null;
  check("(HD) OFF MEANS NOT ONE REQUEST — and the daemon is still alive, so silence is a choice",
    learned && alive && during === 0,
    `alive=${alive} requests=${during} ${JSON.stringify(seen.slice(quietFrom).slice(0, 4))}`);

  // ===== (HD.6) THE RESULT BODY'S NETWORK BOUNDARY ===============================================
  // Preview jobs make the validator observable without writing synthetic audit rows: they traverse
  // the same /api/helper/result fork, then expose the derived checks back to their own lane.
  const legacy = await previewReport("daemonlegacy", {
    exitCode: 1, tail: "FAIL  legacy visible failure\n1 FAILURES",
  });
  check("(HD) an OLD result body without fails is still accepted, with its tail count marked as a lower bound",
    legacy.status === 200 && legacy.body.offer?.state === "reported"
      && legacy.body.offer.result?.checks?.ran === 1 && legacy.body.offer.result.checks.failed === 1
      && legacy.body.offer.result.checks.ranIsLowerBound === true,
    JSON.stringify(legacy));

  const fiftyOne = Array.from({ length: 51 }, (_, i) => `bounded failure ${i + 1}`);
  const capped = await previewReport("daemoncap", {
    exitCode: 1, tail: "50 FAILURES", fails: fiftyOne,
  });
  check("(HD) mutation guard: a 51-name network array is capped to 50 before corroboration",
    capped.status === 200 && capped.body.offer?.result?.checks?.ran === 50
      && capped.body.offer.result.checks.failed === 50,
    JSON.stringify(capped));

  const rejected = await previewReport("daemonbadfails", {
    exitCode: 1, tail: "1 FAILURES", fails: ["plausible name", 7],
  });
  check("(HD) mutation guard: one non-string rejects the whole fails field instead of corroborating it",
    rejected.status === 200 && rejected.body.offer?.state === "reported"
      && rejected.body.offer.result?.checks === null,
    JSON.stringify(rejected));

  // ===== (HD.7) THE TOKEN NEVER LEFT ITS HEADER =================================================
  // Measured on both surfaces the portal's own page uses the other way round: the browser bootstrap
  // passes `?token=`, which is fine for a URL bar and wrong for a machine whose shell history,
  // process list and journal outlive it.
  const inUrl = seen.filter((s) => s.includes("token="));
  check("(HD) NO request the daemon made carried a token in its URL",
    inUrl.length === 0 && seen.length > 0, `${inUrl.length} of ${seen.length}: ${JSON.stringify(inUrl.slice(0, 3))}`);
  const logs = logText(daemon.log);
  check("(HD) …and the daemon's own log never printed it either",
    logs.length > 0 && !logs.includes(helperToken), `bytes=${logs.length}`);
  check("(HD) the config file it reads is 0600 and is the ONLY place the credential lives",
    (statSync(CFG).mode & 0o077) === 0 && readFileSync(CFG, "utf8").includes(helperToken),
    `mode=${(statSync(CFG).mode & 0o777).toString(8)}`);

  daemon.proc.kill();          // by handle, never by name — a pattern kill on this box hits the server's own audit
  await daemon.proc.exited;

  // ===== (HD.8) THE DAEMON UPDATES ITSELF: clone → check → symlink-swap → exit 75 ================
  // The daemon above read an owner `off` and would not poll again for an hour, so this section
  // runs a fresh one. What it proves, in order: the owner's door queues a ROW (nothing is pushed);
  // the row is offered to its device alone; the daemon performs the four steps in exactly that
  // order and ends in exit 75 with the link on the new tree; started again from the link — the
  // part systemd plays on the real machine — it boots the NEW tree and its heartbeat names the
  // bundled sha; and a tree that does not parse is refused BEFORE the link moves, with the daemon
  // still running afterwards.
  await post(`/api/helper/devices/${DEVICE}/mode`, { mode: "active" });
  const CUR = `${WORK}/current`;
  const shaOf = (dir: string): string => spawnSync("git", ["-C", dir, "rev-parse", "HEAD"]).stdout.toString().trim();
  const goodSha = shaOf(UPD);
  const goodTree = `${WORK}/tree-${goodSha.slice(0, 12)}`;
  const ownerDevice = async (): Promise<OwnerDevice | undefined> =>
    (((await (await get("/api/sessions")).json()) as { helperDevices?: OwnerDevice[] }).helperDevices ?? [])
      .find((d) => d.id === DEVICE);
  const waitDevice = async (pred: (d: OwnerDevice | undefined) => boolean, timeoutMs = 30_000): Promise<OwnerDevice | undefined> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const d = await ownerDevice();
      if (pred(d) || Date.now() >= deadline) return d;
      await Bun.sleep(250);
    }
  };
  const noDev = await post("/api/helper/devices/e2enosuchdev/update", {});
  const viaHelper = await hpost(`/api/helper/devices/${DEVICE}/update`, {});
  check("(HD) should-reject: an update for a device nobody has seen is 404, and the HELPER principal cannot queue one (401 — its header is one the owner gate never reads)",
    noDev.status === 404 && viaHelper.status === 401, `${noDev.status} ${viaHelper.status}`);
  const updQueued = await post(`/api/helper/devices/${DEVICE}/update`, {});
  const queuedBody = (await updQueued.json()) as { update?: { id?: string; state?: string; main?: string }; error?: string };
  check("(HD) THE OWNER QUEUES A daemon-update — a row on the board, nothing pushed to the machine",
    updQueued.status === 200 && queuedBody.update?.state === "open" && queuedBody.update.main === "main"
      && /^[0-9a-f]{12}$/.test(queuedBody.update.id ?? ""),
    `${updQueued.status} ${JSON.stringify(queuedBody)}`);
  const twice = await post(`/api/helper/devices/${DEVICE}/update`, {});
  check("(HD) should-reject: a second update while one is updQueued is 409",
    twice.status === 409, `${twice.status}`);
  const offered = (await jobsOf()).find((j) => j.kind === "daemon-update");
  const strangerJobs = ((await (await hget("/api/helper/jobs?deviceId=e2eotherbox001")).json()) as { jobs: HelperJob[] }).jobs;
  check("(HD) the update is OFFERED TO ITS DEVICE ALONE, as kind daemon-update on main — another deviceId's list has no such job",
    offered?.id === queuedBody.update?.id && offered?.main === "main" && offered.claim === null && offered.covers === 0
      && !strangerJobs.some((j) => j.kind === "daemon-update"),
    `${JSON.stringify(offered)} stranger=${strangerJobs.length}`);

  const up1 = startDaemon();
  const exit1 = await Promise.race([up1.proc.exited, Bun.sleep(90_000).then(() => -1)]);
  const l1 = logText(up1.log);
  const seq = [": clone main", "bun build --target=bun helper-daemon/daemon.ts", ": symlink-swap ", `: exit ${EXIT_UPDATED}`]
    .map((s) => l1.indexOf(s));
  check("(HD) THE DAEMON UPDATED ITSELF — clone → check → symlink-swap → exit 75, in exactly that order",
    exit1 === EXIT_UPDATED && seq.every((i) => i >= 0) && seq[0]! < seq[1]! && seq[1]! < seq[2]! && seq[2]! < seq[3]!,
    `exit=${exit1} seq=${JSON.stringify(seq)} | ${l1.split("\n").filter((l) => l.includes("update ")).join(" | ").slice(0, 400)}`);
  const link1 = ((): string => { try { return readlinkSync(CUR); } catch { return "(no link)"; } })();
  check("(HD) …the link points at the new tree, which is at the exact sha the fleet bundled; bundle and check scratch are gone",
    link1 === goodTree && shaOf(CUR) === goodSha && !existsSync(`${goodTree}.check`)
      && !readdirSync(WORK).some((n) => n.endsWith(".bundle")),
    `link=${link1} sha=${shaOf(CUR)} handedOver=${goodSha} work=${readdirSync(WORK).join(",")}`);
  const swapReport = reportedBodies.find((b) => b.jobId === queuedBody.update?.id);
  const dev1 = await waitDevice((d) => d?.update?.state === "reported");
  check("(HD) …the result POST said exit 0 with the cloned sha, and the board's row reads reported/swapped — while NO daemon has yet reported running it",
    swapReport?.exitCode === 0 && swapReport.clonedSha === goodSha
      && dev1?.update?.state === "reported" && dev1.update.result?.ok === true && dev1.update.result.mainSha === goodSha
      && dev1.daemonSha !== goodSha,
    `report=${JSON.stringify(swapReport)} board=${JSON.stringify(dev1?.update)} daemonSha=${dev1?.daemonSha ?? "ABSENT"}`);

  // systemd's part, played here: RestartForceExitStatus=75 starts the unit again, and its ExecStart
  // runs THROUGH THE LINK — so this is the daemon.ts inside the tree the update just checked in.
  const up2 = startDaemon(`${CUR}/helper-daemon/daemon.ts`);
  check("(HD) restarted from the link, the daemon boots the NEW tree and says which sha it runs",
    await waitLog(up2.log, `running ${goodSha.slice(0, 8)} from`),
    logText(up2.log).split("\n")[0]?.slice(0, 240) ?? "(no log)");
  const dev2 = await waitDevice((d) => d?.daemonSha === goodSha);
  check("(HD) THE HEARTBEAT CARRIES daemonSha = the bundled sha, and the board shows it — the update provably took",
    dev2?.daemonSha === goodSha && dev2.update?.result?.mainSha === goodSha,
    `daemonSha=${dev2?.daemonSha ?? "ABSENT"} bundled=${goodSha}`);

  // THE NEGATIVE HALF, and the one the whole ordering exists for: a tree whose daemon.ts does not
  // parse must never become the link's target. The daemon that refuses it is the one running from
  // the good tree — and it is still running afterwards.
  await Bun.write(`${UPD}/helper-daemon/daemon.ts`, "const broken = ;\nexport {};\n");
  spawnSync("git", ["-C", UPD, "-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "commit", "-qam", "a daemon that does not parse"]);
  const badSha = shaOf(UPD);
  const requeued = await post(`/api/helper/devices/${DEVICE}/update`, {});
  check("(HD) setup: a reported update can be followed by a new one — the row is re-queued open",
    requeued.status === 200 && badSha !== goodSha, `${requeued.status} bad=${badSha.slice(0, 8)}`);
  const refused = await waitLog(up2.log, "check-failed", 90_000);
  const l2 = logText(up2.log);
  const link2 = ((): string => { try { return readlinkSync(CUR); } catch { return "(no link)"; } })();
  check("(HD) A TREE THAT DOES NOT PARSE IS REFUSED: check-failed, NO symlink-swap, exit code none — the daemon keeps running from the good tree",
    refused && !l2.includes("symlink-swap") && link2 === goodTree && up2.proc.exitCode === null,
    `refused=${refused} swapped=${l2.includes("symlink-swap")} link=${link2} alive=${up2.proc.exitCode === null}`);
  const dev3 = await waitDevice((d) => d?.update?.state === "reported" && d.update.result?.mainSha === badSha);
  check("(HD) …the board says failed with the bad sha, and daemonSha still names the good tree",
    dev3?.update?.result?.ok === false && dev3.update.result.mainSha === badSha
      && dev3.update.result.note.includes("check-failed") && dev3.daemonSha === goodSha,
    `${JSON.stringify(dev3?.update)} daemonSha=${dev3?.daemonSha}`);
  check("(HD) …and both trees are on disk: the refused one for inspection, the good one as the way back",
    existsSync(`${WORK}/tree-${badSha.slice(0, 12)}`) && existsSync(goodTree),
    readdirSync(WORK).filter((n) => n.startsWith("tree-")).join(","));
  const badBeat = await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, daemonSha: "not-a-sha" });
  check("(HD) should-reject: a heartbeat whose daemonSha is not 40 hex is 400, and the stored sha is untouched",
    badBeat.status === 400 && (await ownerDevice())?.daemonSha === goodSha, `${badBeat.status}`);

  // ===== (HD.9) THE COMMAND JOB — work sent from here, run there, receipted with artefacts ======
  // Placed HERE and not earlier for one measured reason: a command job is offered ONLY to a device
  // whose heartbeat carried `daemonSha`, and `up2` is the first daemon in this file that HAS one —
  // it runs from the checked-out tree the update above swapped in, so its own `git rev-parse` has an
  // answer. Running this section against the staged copy (no git checkout around it) would measure
  // the handshake refusing, not the feature working.
  {
    const lane = await openLane(REPO, "cmdjob");
    const laneToken = await selfTokenOf(lane.slot);
    const selfH = { "x-fleet-self-token": laneToken, "content-type": "application/json" };
    // package.json + probe are COMMITTED, then the probe is CHANGED and left uncommitted. That is
    // the whole point of `git stash create`: the artefact's digest below can only match the dirty
    // bytes if the tree that ran on the other machine was the tree this lane actually HAS.
    // …and the build ALSO writes one file whose path is over the server's 300-character cap, matched
    // by the second glob (D-8): the daemon must leave it out of the receipt, or the server refuses the
    // whole report and the verdict below never arrives.
    const LONG_DIR = `dist/${Array.from({ length: 5 }, (_, i) => `${i}`.repeat(60)).join("/")}`;
    await Bun.write(`${lane.cwd}/package.json`,
      JSON.stringify({ name: "cmdprobe", private: true,
        scripts: { build: `mkdir -p dist ${LONG_DIR} && cp probe.txt dist/out.txt && cp probe.txt ${LONG_DIR}/long.txt` } },
        null, 2) + "\n");
    await Bun.write(`${lane.cwd}/probe.txt`, "committed payload\n");
    spawnSync("git", ["-C", lane.cwd, "add", "package.json", "probe.txt"]);
    spawnSync("git", ["-C", lane.cwd, "commit", "-qm", "cmdjob build fixture"]);
    const DIRTY = "UNCOMMITTED payload the helper must see\n";
    await Bun.write(`${lane.cwd}/probe.txt`, DIRTY);
    const shaOfFile = (path: string): string =>
      spawnSync("shasum", ["-a", "256", path]).stdout.toString().trim().split(/\s+/)[0] ?? "";
    const wantSha = shaOfFile(`${lane.cwd}/probe.txt`);
    check("(HD) setup: the lane's dirty probe hashes to something this suite can compare against",
      /^[0-9a-f]{64}$/.test(wantSha), wantSha);

    // THE REFUSAL FIRST, and its second half is the one that matters: no row is created, so there is
    // nothing for any helper to claim. A 400 that still queued the job would be the same bug wearing
    // a status code.
    const before = (await jobsOf()).filter((j) => j.kind === "command").length;
    const refusedCmd = await fetch(BASE + "/api/self/jobs",
      { method: "POST", headers: selfH, body: JSON.stringify({ cmd: "claude -p x" }) });
    const refusedBody = (await refusedCmd.json()) as { error?: string; jobId?: string };
    const afterRefusal = (await jobsOf()).filter((j) => j.kind === "command").length;
    check("(HD) should-reject: a cmd naming an agent harness is 400 AND creates no claimable row",
      refusedCmd.status === 400 && refusedBody.jobId === undefined && afterRefusal === before
        && (refusedBody.error ?? "").includes("claude"),
      `${refusedCmd.status} jobs ${before}→${afterRefusal} ${JSON.stringify(refusedBody.error ?? "")}`);
    const offList = await fetch(BASE + "/api/self/jobs",
      { method: "POST", headers: selfH, body: JSON.stringify({ cmd: "make -j8" }) });
    check("(HD) should-reject: a cmd that is merely not on the allowlist is 400 too, and says so",
      offList.status === 400 && ((await offList.json()) as { error?: string }).error?.includes("allowlist") === true,
      `${offList.status}`);

    const madeRes = await fetch(BASE + "/api/self/jobs", { method: "POST", headers: selfH,
      body: JSON.stringify({ cmd: "bun run build", timeoutMs: 120_000, artifacts: ["dist/*.txt", "dist/**/long.txt"] }) });
    const made = (await madeRes.json()) as { jobId?: string; job?: { cmd?: string; argv?: string[] } };
    const jobId = made.jobId ?? "";
    check("(HD) THE SESSION POSTS A COMMAND JOB and gets an id back, with the argv the allowlist split",
      madeRes.status === 200 && /^[0-9a-f]{12}$/.test(jobId) && made.job?.cmd === "bun run build"
        && JSON.stringify(made.job?.argv) === '["bun","run","build"]',
      `${madeRes.status} ${JSON.stringify(made)}`);

    // THE HANDSHAKE, measured from the OTHER side: a device that never named a daemonSha does not
    // see this job at all. `e2eotherbox001` has only ever been used as a jobs-list reader above.
    const strangerCmd = ((await (await hget("/api/helper/jobs?deviceId=e2eotherbox001")).json()) as
      { jobs: HelperJob[] }).jobs.filter((j) => j.kind === "command");
    const mineCmd = (await jobsOf()).find((j) => j.kind === "command" && j.id === jobId);
    check("(HD) a command job is INVISIBLE to a device whose heartbeat named no daemonSha, and visible to the one that did",
      strangerCmd.length === 0 && !!mineCmd,
      `stranger=${strangerCmd.length} mine=${JSON.stringify(mineCmd)}`);

    const readJob = async (): Promise<{ state?: string; treeSha?: string | null; result?: {
      exitCode?: number | null; result?: string; reason?: string;
      artifacts?: { path: string; sha256: string; bytes: number }[];
      remote?: { name?: string; clonedSha?: string } } }> => {
      const r = await fetch(BASE + `/api/self/jobs/${jobId}`, { headers: { "x-fleet-self-token": laneToken } });
      return ((await r.json()) as { job?: Record<string, unknown> }).job ?? {};
    };
    const deadline = Date.now() + 180_000;
    let settled = await readJob();
    while (Date.now() < deadline && settled.state !== "reported") {
      await Bun.sleep(500);
      settled = await readJob();
    }
    const arts = settled.result?.artifacts ?? [];
    const out = arts.find((a) => a.path === "dist/out.txt");
    check("(HD) THE RECEIPT: the remote run of `bun run build` came back exit 0 / green, named by the device that ran it",
      settled.state === "reported" && settled.result?.exitCode === 0 && settled.result.result === "green"
        && settled.result.remote?.name === DEVICE_NAME,
      `state=${settled.state} exit=${settled.result?.exitCode} result=${settled.result?.result}`
      + ` reason=${settled.result?.reason ?? "-"} remote=${settled.result?.remote?.name ?? "-"}`);
    check("(HD) …and it carries the artefact the globs asked for, hashed IN THE CLONE — the digest is the lane's UNCOMMITTED bytes, so `git stash create` provably carried them",
      arts.length >= 1 && out?.sha256 === wantSha && out.bytes === Buffer.byteLength(DIRTY),
      `${arts.length} artefact(s) ${JSON.stringify(arts.slice(0, 3))} want=${wantSha} wantBytes=${Buffer.byteLength(DIRTY)}`);
    check("(HD) A MATCHED PATH OVER 300 CHARACTERS COSTS ONLY ITS ROW: the verdict is reported, the receipt holds exactly the rows the server's rule passes",
      settled.state === "reported" && `${LONG_DIR}/long.txt`.length > HELPER_ARTIFACT_PATH_MAX
        && JSON.stringify(arts.map((a) => a.path)) === '["dist/out.txt"]'
        && logText(up2.log).includes("fails the fleet's path rule"),
      `state=${settled.state} long=${`${LONG_DIR}/long.txt`.length} paths=${JSON.stringify(arts.map((a) => a.path.slice(0, 40)))}`);

    // THE WATCH, through the OWNER route. This slice added a job KIND, not a principal: the
    // self-watch door still answers a lane 409 ("lane-waits-on-lane"), and widening that is an
    // owner promotion, not a lane's to make. Both halves are checked, so the boundary is measured
    // rather than assumed. The watch's own mechanics (fires once, level-triggered) live in
    // e2e/watch.ts on a non-lane session, which is the principal that can hold one.
    const laneSelfWatch = await fetch(BASE + "/api/self/watch", { method: "POST", headers: selfH,
      body: JSON.stringify({ kind: "job", target: jobId, idleSec: 0 }) });
    check("(HD) a LANE is still refused 409 on /api/self/watch, job kind included — a kind was added, not a principal",
      laneSelfWatch.status === 409 && (await laneSelfWatch.text()).includes("a lane may not subscribe"),
      `${laneSelfWatch.status}`);
    const watchRes = await post(`/api/slots/${lane.slot}/watch`, { kind: "job", target: jobId, idleSec: 0 });
    const watchBody = (await watchRes.json()) as { watch?: { id?: string; kind?: string; jobId?: string; armed?: boolean } };
    check("(HD) the owner may point a job watch at this lane, and subscribing AFTER the verdict fires in the subscribe call",
      watchRes.status === 200 && watchBody.watch?.kind === "job" && watchBody.watch.jobId === jobId
        && watchBody.watch.armed === false,
      `${watchRes.status} ${JSON.stringify(watchBody)}`);
    const badWatch = await post(`/api/slots/${lane.slot}/watch`, { kind: "job", target: "ffffffffffff" });
    check("(HD) should-reject: a job watch on an id this fleet never offered is 409 — a watch that could never fire is refused at create",
      badWatch.status === 409, `${badWatch.status}`);

    // ===== (HD.9b) THE VINTAGE GUARD: A daemonSha IS READ, NOT COUNTED ==========================
    // The handshake above proves a daemon that named NO sha is turned away. This proves the half
    // that a presence check cannot reach: a daemon that names one whose tree predates the command
    // kind is turned away too. It is the difference between a claim refused and the receipt of a
    // `cfg.suiteCmd` run handed back as the verdict of a command nobody ran.
    //
    // THE DAEMON IS STOPPED FIRST, and that is the check's design and not tidying: an open command
    // job is claimable by the live daemon within a poll, so a refusal measured against it could be
    // answered by "already claimed by …" — the same 409 for a different reason, which is the exact
    // vacuum-green this file has already paid for once (d4bb687, 2026-09-02). With no rival poller
    // the jobs below stay open until this suite touches them.
    up2.proc.kill();
    await up2.proc.exited;
    const OLDBOX = "e2eoldvintagebox";
    const NEWBOX = "e2enewvintagebox";
    const beatOld = await hpost("/api/helper/device", { deviceId: OLDBOX, name: "old daemon (e2e)", daemonSha: PRE_FLOOR });
    const beatNew = await hpost("/api/helper/device", { deviceId: NEWBOX, name: "current daemon (e2e)", daemonSha: CMD_FLOOR });
    check("(HD.9b) setup: two devices enroll, one naming a PRE-FLOOR daemon sha and one naming the floor itself",
      beatOld.ok && beatNew.ok, `old=${beatOld.status} new=${beatNew.status}`);
    const newJob = async (cmd: string): Promise<string> => {
      const r = await fetch(BASE + "/api/self/jobs", { method: "POST", headers: selfH, body: JSON.stringify({ cmd }) });
      return ((await r.json()) as { jobId?: string }).jobId ?? "";
    };
    const jobOld = await newJob("bun test");
    const jobNew = await newJob("bun run verify");
    const oldClaim = await hpost("/api/helper/claim", { jobId: jobOld, deviceId: OLDBOX });
    const oldText = await oldClaim.text();
    check("(HD.9b) A DAEMON WHOSE TREE PREDATES THE COMMAND KIND IS REFUSED THE CLAIM — 409 naming its own sha and the floor it lacks",
      oldClaim.status === 409 && oldText.includes(PRE_FLOOR.slice(0, 8)) && oldText.includes(CMD_FLOOR.slice(0, 8))
        && !oldText.includes("already claimed"),
      `${oldClaim.status} ${oldText.slice(0, 300)}`);
    const newClaim = await hpost("/api/helper/claim", { jobId: jobNew, deviceId: NEWBOX });
    const newBody = (await newClaim.json()) as { job?: { kind?: string; argv?: string[] }; error?: string };
    check("(HD.9b) …and a daemon AT the floor commit claims the same kind of job — the guard reads the sha, it does not merely have one",
      newClaim.status === 200 && newBody.job?.kind === "command"
        && JSON.stringify(newBody.job.argv) === '["bun","run","verify"]',
      `${newClaim.status} ${JSON.stringify(newBody).slice(0, 300)}`);

    // THE CACHE, measured rather than asserted: the answer is remembered PER SHA, so with the
    // source repo moved out from under the server both verdicts must still come back — and come
    // back DIFFERENT. A guard that re-measured would find no repo and refuse the good sha too (an
    // unmeasurable vintage is refused by design); a cache keyed by anything but the sha would hand
    // one device the other's answer.
    await hpost("/api/helper/result", { jobId: jobNew, exitCode: 0, tail: "verified", clonedSha: "e".repeat(40) });
    const jobCached = await newJob("bun run build");
    renameSync(UPD, `${UPD}.away`);
    const cachedGood = await hpost("/api/helper/claim", { jobId: jobCached, deviceId: NEWBOX });
    const cachedOld = await hpost("/api/helper/claim", { jobId: jobOld, deviceId: OLDBOX });
    const cachedOldText = await cachedOld.text();
    renameSync(`${UPD}.away`, UPD);
    check("(HD.9b) THE VINTAGE IS CACHED PER SHA: with the source repo moved away the good sha still claims and the old sha is still refused on the vintage ground — two answers, neither re-measured and neither leaked into the other",
      cachedGood.status === 200 && cachedOld.status === 409
        && cachedOldText.includes(PRE_FLOOR.slice(0, 8)) && !cachedOldText.includes("already claimed"),
      `good=${cachedGood.status} old=${cachedOld.status} ${cachedOldText.slice(0, 200)}`);

    await post(`/api/slots/${lane.slot}/kill`, {});
  }

  // ===== (HD.10) TWO AT ONCE — THE CAP THAT COUNTS, DRIVEN AS REAL PROCESSES ====================
  // The arithmetic is checked in (HD.1). This is the half arithmetic cannot reach: that the daemon
  // actually STOPS at its cap and actually STARTS a second job below it, and that each parallel run
  // gets its own suite lock — without which the field would be wired end to end and buy nothing,
  // because ./e2e-isolated.sh takes /tmp/fleet-e2e.lock inside the clone and the second slot would
  // only ever be a place in the waiting line.
  //
  // WHY LANE PREVIEW OFFERS AND NOT AUDITS: an audit job is keyed by REPO, one per tree, so more
  // than one claimable audit needs more than one repo. Four lanes offering their own previews is
  // the cheapest list with four open jobs on it.
  //
  // THE STAND-IN SUITE IS A LATCH, NOT A SLEEP. It spins until a release file appears, so this
  // section decides when the runs end instead of waiting out a timeout — and a daemon killed
  // mid-run cannot leave a minute-long orphan behind in the scratch tree.
  {
    const CAP1BOX = "e2ecapone00001";
    const CAP2BOX = "e2ecaptwo00001";
    const REL = `${ROOT}/slowsuite.release`;
    rmSync(REL, { force: true });
    const SLOW = `${ROOT}/fakeslowsuite`;
    await Bun.write(SLOW, [
      "#!/bin/sh",
      `echo "slow suite start pwd=$(pwd) lock=[${"$"}{FLEET_SUITE_LOCK:-}] tmp=[${"$"}{TMPDIR:-}] band=[${"$"}{FLEET_E2E_BAND:-}]"`,
      `i=0; while [ ! -f ${JSON.stringify(REL)} ] && [ "$i" -lt 400 ]; do sleep 0.2; i=$((i + 1)); done`,
      'echo "PASS  the slow stand-in was released"',
      "exit 0",
    ].join("\n"));
    chmodSync(SLOW, 0o755);

    // the offer door refuses to mint while no helper is inside the online window, so a stand-in
    // beats first — no daemon is running at this point, and nothing may claim these before they
    // all exist
    await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, mode: "active", load: 0.1 });
    const capLanes: Lane[] = [];
    const capJobs: string[] = [];
    for (const n of ["capa", "capb", "capc", "capd"]) {
      const ln = await openLane(REPO, n);
      capLanes.push(ln);
      const tok = await selfTokenOf(ln.slot);
      const r = await fetch(BASE + "/api/self/suite-offer", { method: "POST",
        headers: { "x-fleet-self-token": tok, "content-type": "application/json" }, body: OFFER_BODY });
      capJobs.push(((await r.json()) as { offer?: { id?: string } | null }).offer?.id ?? "");
    }
    check("(HD.10) setup: four lanes offer their preview suites — four open jobs, none claimed by anything yet",
      capJobs.every((id) => /^[0-9a-f]{12}$/.test(id)) && new Set(capJobs).size === 4
        && (await jobsOf()).filter((j) => j.kind === "lane-suite" && !j.claim).length === 4,
      `ids=${JSON.stringify(capJobs)}`);

    const devRow = async (deviceId: string): Promise<OwnerDevice | undefined> =>
      (((await (await get("/api/sessions")).json()) as { helperDevices?: OwnerDevice[] }).helperDevices ?? [])
        .find((d) => d.id === deviceId);
    const claimsOf = async (deviceId: string): Promise<number> =>
      (await devRow(deviceId))?.claims?.length ?? 0;
    const waitClaims = async (deviceId: string, n: number, timeoutMs = 30_000): Promise<number> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const held = await claimsOf(deviceId);
        if (held >= n || Date.now() >= deadline) return held;
        await Bun.sleep(200);
      }
    };
    const openJobs = async (): Promise<number> =>
      (await jobsOf()).filter((j) => j.kind === "lane-suite" && !j.claim).length;
    // the FLEET_SUITE_LOCK each run's child actually got, read out of the run's own suite.log — the
    // one place the child's environment is legible from here. UNORDERED on purpose: a run dir is
    // `run-<random hex job id>-<ts>`, so sorting these names orders them by a random id and not by
    // time. Every assertion below is therefore a statement about the SET, never about position.
    const envOf = (re: RegExp): string[] => {
      let dirs: string[] = [];
      try { dirs = readdirSync(WORK).filter((d) => d.startsWith("run-")); } catch { return []; }
      return dirs.map((d) => {
        let text = "";
        try { text = readFileSync(`${WORK}/${d}/suite.log`, "utf8"); } catch { return null; }
        return re.exec(text)?.[1] ?? null;
      }).filter((x): x is string => x !== null);
    };
    const locks = (): string[] => envOf(/lock=\[([^\]]*)\] tmp=/);
    // …and the FLEET_E2E_BAND each got (daemon.ts#portBand), keyed by the lock the same line printed:
    // above cap 1 that lock is the run's own, which is how the two live runs are picked out below
    const bandsByLock = (): Map<string, string> => {
      const out = new Map<string, string>();
      let dirs: string[] = [];
      try { dirs = readdirSync(WORK).filter((d) => d.startsWith("run-")); } catch { return out; }
      for (const d of dirs) {
        let text = "";
        try { text = readFileSync(`${WORK}/${d}/suite.log`, "utf8"); } catch { continue; }
        const m = /lock=\[([^\]]*)\] tmp=\[[^\]]*\] band=\[([^\]]*)\]/.exec(text);
        if (m) out.set(m[1]!, m[2]!);
      }
      return out;
    };
    // …and the TMPDIR each got (C1), paired with the run dir whose log printed it: a scratch is only
    // "its own" when it names THAT run's `tmp/`, not merely some run's
    const tmpsOwn = (): { dir: string; tmp: string }[] => {
      let dirs: string[] = [];
      try { dirs = readdirSync(WORK).filter((d) => d.startsWith("run-")); } catch { return []; }
      return dirs.flatMap((d) => {
        let text = "";
        try { text = readFileSync(`${WORK}/${d}/suite.log`, "utf8"); } catch { return []; }
        const tmp = /slow suite start .* tmp=\[([^\]]*)\]/.exec(text)?.[1];
        return tmp === undefined ? [] : [{ dir: d, tmp }];
      });
    };

    // --- CAP 1 (the default): one job, and the machine stops there -------------------------------
    // `installCmd` is a no-op here on purpose: this section measures slot counting, and a real
    // install would put a minute of unrelated failure surface between the claim and the run.
    await writeConfig({ deviceId: CAP1BOX, name: "cap-1 box (e2e)", suiteCmd: SLOW,
      installCmd: "true", pollSec: 1, maxLoad1: null });
    const one = startDaemon();
    check("(HD.10) setup: the cap-1 daemon starts and claims its first job",
      await waitLog(one.log, "helper-daemon up") && (await waitClaims(CAP1BOX, 1)) === 1,
      `claims=${await claimsOf(CAP1BOX)}`);
    await Bun.sleep(4000); // ~4 polls at pollSec 1, with three jobs sitting open in front of it
    const oneHeld = await claimsOf(CAP1BOX);
    const oneOpen = await openJobs();
    const oneRow = await devRow(CAP1BOX);
    const oneLocks = locks();  // only the slow stand-in prints a `lock=[…]` line, so this set is HD.10's own
    const oneTmps = tmpsOwn();
    check("(HD.10) AT THE DEFAULT CAP OF 1 A SECOND JOB IS NOT CLAIMED: four polls pass with three jobs open in front of a daemon that already runs one",
      oneHeld === 1 && oneOpen === 3, `held=${oneHeld} stillOpen=${oneOpen}`);
    check("(HD.10) …and the machine SAYS so on its own heartbeat — 1 of 1, the pair no load figure could give",
      oneRow?.running === 1 && oneRow.maxParallelSuites === 1,
      `${JSON.stringify({ running: oneRow?.running, max: oneRow?.maxParallelSuites })}`);
    check("(HD.10) …and at cap 1 the run keeps the DEFAULT suite lock: a hand-started suite over there still serializes against this one",
      oneLocks.length === 1 && oneLocks[0] === "", `locks=${JSON.stringify(oneLocks)}`);
    // MUTATION: give TMPDIR only above cap 1 (next to FLEET_SUITE_LOCK) ⇒ tmp=[] or the harness's ⇒ red
    check("(HD.10) …but its SCRATCH still leaves /tmp: even at cap 1 TMPDIR is that run's own <run dir>/tmp, and it exists",
      oneTmps.length === 1 && oneTmps[0]!.tmp === `${WORK}/${oneTmps[0]!.dir}/tmp` && existsSync(oneTmps[0]!.tmp),
      `tmps=${JSON.stringify(oneTmps)}`);
    const oneBand = bandsByLock().get("");
    check("(HD.10) …and the run carries port band 0 — the smallest index, handed to every kind at every cap",
      oneBand === "0", `band=${JSON.stringify(oneBand)}`);
    one.proc.kill();
    await one.proc.exited;

    // --- CAP 2: two run, and the third still waits -----------------------------------------------
    await writeConfig({ deviceId: CAP2BOX, name: "cap-2 box (e2e)", suiteCmd: SLOW,
      installCmd: "true", pollSec: 1, maxLoad1: null, maxParallelSuites: 2 });
    const two = startDaemon();
    check("(HD.10) setup: the cap-2 daemon starts on the same list, three jobs still open",
      await waitLog(two.log, "helper-daemon up") && (await waitClaims(CAP2BOX, 2)) === 2,
      `claims=${await claimsOf(CAP2BOX)} open=${await openJobs()}`);
    await Bun.sleep(4000);
    const twoHeld = await claimsOf(CAP2BOX);
    const twoOpen = await openJobs();
    const twoRow = await devRow(CAP2BOX);
    check("(HD.10) AT CAP 2 TWO JOBS RUN AND THE THIRD WAITS — the cap counts jobs, and four further polls do not move it",
      twoHeld === 2 && twoOpen === 1, `held=${twoHeld} stillOpen=${twoOpen}`);
    check("(HD.10) …and the board reads 2 of 2 off that machine's own heartbeat",
      twoRow?.running === 2 && twoRow.maxParallelSuites === 2,
      `${JSON.stringify({ running: twoRow?.running, max: twoRow?.maxParallelSuites })}`);
    // THE HALF THAT MAKES THE OTHER TWO WORTH ANYTHING. Two runs sharing /tmp/fleet-e2e.lock queue
    // behind each other INSIDE the clone: two claims, two processes, one suite at a time and no
    // wall-clock bought. The locks must be present, DIFFERENT from each other, and each under its
    // own run directory.
    // Read as a SET, and the empty one from the cap-1 phase is deliberately not counted here: this
    // daemon prunes its own run dirs to `keepRuns`, so whether that older run is still on disk is
    // not a fact this check is entitled to assert.
    const parallelLocks = locks().filter((l) => l !== "");
    check("(HD.10) …AND EACH PARALLEL RUN GOT ITS OWN SUITE LOCK — two runs on one default lock would serialize inside the clone and buy nothing",
      parallelLocks.length === 2 && new Set(parallelLocks).size === 2
        && parallelLocks.every((l) => l.startsWith(`${WORK}/run-`) && l.endsWith("/e2e.lock")),
      `locks=${JSON.stringify(parallelLocks)}`);
    // THE PORT HALF OF THE SAME STATEMENT (2026-10-10, EADDRINUSE beside a second run): two runs side
    // by side must not be handed one port band, or ./e2e-isolated.sh puts both in the same 200 ports.
    // MUTATION: drop `heldBands.add(band)` in daemon.ts#work ⇒ both runs read band 0 ⇒ red.
    const byLock = bandsByLock();
    const liveBands = parallelLocks.map((l) => byLock.get(l) ?? "");
    check("(HD.10) …AND EACH PARALLEL RUN GOT ITS OWN PORT BAND — FLEET_E2E_BAND 0 and 1, never the same index twice",
      liveBands.length === 2 && [...liveBands].sort().join(",") === "0,1",
      `bands=${JSON.stringify(liveBands)} locks=${JSON.stringify(parallelLocks)}`);
    // the cap-1 run above may or may not survive the prune, so this too is read as a set: every run
    // that printed a scratch names its OWN dir, and the two live runs' scratches differ
    const twoTmps = tmpsOwn();
    const liveTmps = twoTmps.filter((t) => parallelLocks.includes(`${WORK}/${t.dir}/e2e.lock`));
    check("(HD.10) …AND EACH PARALLEL RUN GOT ITS OWN SCRATCH — TMPDIR is that run's <run dir>/tmp, two runs never share one",
      liveTmps.length === 2 && new Set(liveTmps.map((t) => t.tmp)).size === 2
        && twoTmps.every((t) => t.tmp === `${WORK}/${t.dir}/tmp` && existsSync(t.tmp)),
      `tmps=${JSON.stringify(twoTmps)}`);

    // --- A FULL MACHINE STILL HEARS THAT A JOB WAS TAKEN BACK (7e601e57) --------------------------
    // Measured 2026-09-12: a lane landed, the fleet reaped its preview within the minute, and the
    // workhorse — both slots busy — ran that preview on for 37 more minutes, to a `409 no live claim`.
    // A full daemon used to return before asking for the job list at all, so it could not learn it.
    // Here the machine is exactly that full (2 of 2, latched runs), one of its lanes is killed, and
    // the daemon must end THAT run without reporting it, keep the other, and use the freed slot.
    // MUTATION: restore `if (free <= 0) return;` in front of the list request in daemon.ts#tick (or
    // drop the withdrawnRuns loop) ⇒ no abort line, the victim's run stays latched ⇒ red.
    const heldRefs = ((await devRow(CAP2BOX))?.claims ?? []).map((c) => c.ref);
    const victimIdx = capLanes.findIndex((ln) => ln.branch === heldRefs[0]);
    const victimJob = capJobs[victimIdx] ?? "";
    const keptIdx = capLanes.findIndex((ln) => ln.branch === heldRefs[1]);
    const bodiesBefore = reportedBodies.length;
    check("(HD.10) setup: the victim is one of the two runs this full machine holds",
      victimIdx >= 0 && keptIdx >= 0 && victimIdx !== keptIdx && /^[0-9a-f]{12}$/.test(victimJob),
      `held=${JSON.stringify(heldRefs)} victim=${victimIdx} kept=${keptIdx}`);
    // a red setup check above leaves no victim to kill: the checks below then fail on their own
    // evidence instead of the section dying on `capLanes[-1]` (measured 2026-10-07, TypeError)
    if (victimIdx >= 0) await post(`/api/slots/${capLanes[victimIdx]!.slot}/kill`, {});
    const aborted = await waitLog(two.log, `job ${victimJob} is no longer this machine's`, 15_000);
    const ended = await waitLog(two.log, `for ${victimJob} ended by withdrawal`, 15_000);
    check("(HD.10) A FULL DAEMON ABORTS THE RUN WHOSE LANE IS GONE — within a few polls, and reports nothing for it",
      aborted && ended && !reportedBodies.slice(bodiesBefore).some((b) => b.jobId === victimJob)
        && !logText(two.log).includes(`reported ${victimJob}`),
      `aborted=${aborted} ended=${ended} reports=${JSON.stringify(reportedBodies.slice(bodiesBefore).map((b) => b.jobId))}`);
    const refill = await (async (): Promise<string[]> => {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const refs = ((await devRow(CAP2BOX))?.claims ?? []).map((c) => c.ref);
        if ((refs.length === 2 && !refs.includes(heldRefs[0]!)) || Date.now() >= deadline) return refs;
        await Bun.sleep(200);
      }
    })();
    check("(HD.10) …the other run is untouched, and the freed slot takes the job that was waiting",
      refill.length === 2 && refill.includes(heldRefs[1]!) && !refill.includes(heldRefs[0]!)
        && (await openJobs()) === 0,
      `claims=${JSON.stringify(refill)} open=${await openJobs()}`);
    await Bun.write(REL, "go\n");
    two.proc.kill();
    await two.proc.exited;
    rmSync(REL, { force: true });
    for (const ln of capLanes) await post(`/api/slots/${ln.slot}/kill`, {});
  }

  up2.proc.kill();
  await up2.proc.exited;

  // ===== (HD.11) THE REMOTE HALF OF THE AUDIT-RED RAIL ==========================================
  // A red measured on the other machine is the SAME fact about the SAME tree as a red measured
  // here, so it must reach the Program whose land it covers through the same pointer. The two sinks
  // are different functions (runPostLandAudit / helperResult), and a rail wired into only one is
  // silently half a rail — the half no local test run would ever notice was missing. e2e/pins.ts
  // holds the call site textually (I8); this holds the BEHAVIOUR, end to end through a real claim.
  {
    const RPROG = "b2".repeat(12);
    const statePath = `${ROOT}/fleet.json`;
    interface RemotePlant {
      slots?: Record<string, { selfToken?: string; openedAt?: number; sessionId?: string | null; programId?: string | null }>;
      programs?: Record<string, unknown>[];
    }
    const remoteState = (): RemotePlant => JSON.parse(readFileSync(statePath, "utf8")) as RemotePlant;
    interface RemoteInbox { program?: string;
      entries?: { id: string; kind: string; ref: string; subject: Record<string, unknown> | null }[] }
    const remoteInbox = async (token: string): Promise<RemoteInbox> =>
      (await (await fetch(`${BASE}/api/self/inbox`, { headers: { "x-fleet-self-token": token } })).json()) as RemoteInbox;

    for (const s of ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] }).slots)
      if (s.cwd) await post(`/api/slots/${s.id}/kill`, {});
    await Bun.sleep(300);
    const rMain = ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
      .slots.find((s) => !s.cwd)?.id ?? 0;
    const rMainOpen = rMain ? await post(`/api/slots/${rMain}/open`, { cwd: REPO }) : null;
    const rLane = await openLane(REPO, "hd-remote-prog");
    await killSrv();
    const rPlant = remoteState();
    const rMainRow = rPlant.slots?.[String(rMain)] ?? {};
    const rBoundAt = Date.now() - 1000;
    rPlant.programs = [...(rPlant.programs ?? []), {
      id: RPROG, title: "Remote audit-red fixture", intent: "Receive the remote audit of its own land",
      successCriterion: "A helper-reported red reaches this program's inbox",
      nonGoals: [], decisions: [], evidence: [], openQuestions: [], status: "active",
      createdAt: rBoundAt - 300, proposedBy: { kind: "owner" },
      confirmedAt: rBoundAt - 200, activatedAt: rBoundAt - 100,
      main: { slot: rMain, openedAt: rMainRow.openedAt, sessionId: rMainRow.sessionId ?? null, boundAt: rBoundAt },
      lineage: { v: 1, entries: [{ slot: rMain, openedAt: rMainRow.openedAt, sessionId: rMainRow.sessionId ?? null,
        boundAt: rBoundAt, via: "bootstrap", endedAt: null, endedBy: null }], dropped: 0 },
    }];
    if (rPlant.slots?.[String(rLane.slot)]) rPlant.slots[String(rLane.slot)]!.programId = RPROG;
    writeFileSync(statePath, JSON.stringify(rPlant, null, 2), { mode: 0o600 });
    // FLEET_AUDIT_HELPER_GRACE_MS gives the portal first refusal on this repo's audit for 20 s, so
    // the job below is claimable without racing the local drain — the same knob e2e/helper-portal.ts
    // uses for the same fixture. The grace only arms while a device is inside the online window, so
    // the heartbeat below is a precondition of the fixture and not decoration.
    // FLEET_AUDIT_MAX_WAIT_MS 0 puts every land past the cadence's ceiling at once: the job below must
    // carry `overdue` (server.ts#auditPastMaxWait). It releases nothing — the ceiling is no trigger
    // since Z1; the entry is due at once because the runner's startSrv boots FLEET_AUDIT_QUIET_MS 0
    // with no day window (FLEET_AUDIT_QUIET_DAY ""), trigger `quiet`.
    const rUp = await startSrv({ audit: true, auditPing: true,
      extra: { FLEET_AUDIT_HELPER_GRACE_MS: "20000", FLEET_AUDIT_MAX_WAIT_MS: "0" } });
    check("(HD.11) fixture: a Program bound to a plain session, one lane of it, the ping armed",
      rMainOpen?.ok === true && rUp, `open=${rMainOpen?.status} up=${rUp}`);
    const rToken = remoteState().slots?.[String(rMain)]?.selfToken ?? "";

    // Every red already open would compete for the one ping a tick delivers. Adjudication never
    // greens a row — it only takes it out of the candidate set, which is what this fixture needs.
    const settleReds = async (note: string): Promise<void> => {
      for (const prior of await auditRows())
        if (prior.result === "red")
          await post("/api/post-land-audits/adjudicate", { at: prior.at, verdict: "unknowable", note });
    };
    await settleReds("(HD.11) fixture: not this stage's subject");

    const rBeat = await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME });
    check("(HD.11) fixture: a device is inside the online window, so the portal's grace actually arms",
      rBeat.ok, `${rBeat.status}`);
    const rSince = Date.now();
    await driveMerge(rLane, rLane.branch);
    const rJob = await (async (): Promise<HelperJob | undefined> => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const j = await jobFor(REPO);
        if (j && !j.localRunning && !j.claim) return j;
        await Bun.sleep(200);
      }
      return await jobFor(REPO);
    })();
    const rClaim = rJob ? await hpost("/api/helper/claim", { jobId: rJob.id, deviceId: DEVICE }) : null;
    check("(HD.11) fixture: the Program's land is offered and claimed by a helper before the local drain takes it",
      rJob !== undefined && rClaim?.status === 200, `job=${JSON.stringify(rJob)} claim=${rClaim?.status}`);
    // MUTATION: drop the `overdue` spread in server.ts#helperJobsView ⇒ the field is absent ⇒ red.
    check("(HD.11) the job list marks an audit past its maxWait ceiling overdue — the field the daemon ranks it by",
      rJob?.overdue === true, `job=${JSON.stringify(rJob)}`);
    const rResult = rJob ? await hpost("/api/helper/result", { jobId: rJob.id, exitCode: 1,
      tail: "FAIL  remote program check\n1 FAILURES", fails: ["remote program check"] }) : null;
    // found by its REMOTE key, never by position: a row written by the local drain in the same
    // window would answer a positional read, and this check is about the helper's row alone.
    const rRow = (await auditRows()).find((x) => x.at >= rSince && x.remote !== undefined);
    const rEntries = ((await remoteInbox(rToken)).entries ?? []).filter((e) => e.kind === "audit-red");
    const rSubject = rEntries[0]?.subject as Record<string, unknown> | undefined;
    // BREAKS IF: writeAuditInboxEntries is called only from runPostLandAudit — the local path would
    // stay green and every remote red would silently go back to the quietest pane.
    check("(HD.11) A HELPER-REPORTED RED REACHES THE SAME INBOX: one audit-red pointer, the helper's own fail names in its subject",
      rResult?.status === 200 && rRow?.result === "red" && rRow.remote !== undefined
        && rEntries.length === 1 && rEntries[0]?.ref === String(rRow.at)
        && JSON.stringify(rSubject?.fails) === JSON.stringify(["remote program check"])
        && rSubject?.remote === true,
      JSON.stringify({ result: rRow?.result, entries: rEntries.length, subject: rSubject }).slice(0, 500));
    await Bun.sleep(1200); // several ping ticks
    const rPane = (await (await get(`/api/slots/${rMain}/history`)).json()) as { history?: { text: string }[] };
    const rPinged = (await auditRows()).find((x) => x.at === rRow?.at);
    check("(HD.11) …and the remote red types into no pane either: program-inbox, and the bound MAIN's history carries no audit ping",
      rPinged?.ping?.status === "program-inbox"
        && (rPinged.ping.lastResult ?? "").includes(RPROG)
        && !(rPane.history ?? []).some((e) => e.text.includes(`at=${rRow?.at}`)),
      JSON.stringify({ ping: rPinged?.ping, history: (rPane.history ?? []).length }));

    await settleReds("(HD.11) teardown");
    if (rMain) await post(`/api/slots/${rMain}/kill`, {});
    await killSrv();
    const rClean = remoteState();
    rClean.programs = (rClean.programs ?? []).filter((p) => (p as { id?: string }).id !== RPROG);
    writeFileSync(statePath, JSON.stringify(rClean, null, 2), { mode: 0o600 });
    check("(HD.11) teardown: the server is back on the wrapper's default ping configuration",
      await startSrv({ audit: true }));
  }

  proxy.stop(true);
  rmSync(WORK, { recursive: true, force: true });
  rmSync(UPD, { recursive: true, force: true });
}
