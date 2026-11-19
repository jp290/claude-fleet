// The ⏫ merge/land paths: the agent verdicts (blocked / lying / resolved / prose), the server's
// own conflict-free script pre-pass, identity-bound confirm-land, the V1 deterministic
// verify gate, and the orphan reattach / remove / discard flows.
import { MODEL_DEFAULTS, roleDefaultsFor } from "../model-register";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { WORKER_CONTRACTS } from "../src/protocol";
import { AUTOS_TICK_MS, BASE, REPO, REPO2, REPO3, ROOT, check, get, paneEnv, plogRead, post, restartSrv, stopSrv, tmuxOut, until } from "./harness";
import type { LaneCtx } from "./ctx";
import { authorFallbackGates, decisionCarried, exists, fakeClaudeInPane, landedAsOne, serverLogMark, setMergeMode, settleForAuthorMerge,
  settleForMerge, waitMerge } from "./lane-helpers";
import { projectPromotionPolicyFacts } from "../land-candidate";

// A plain `cat` in the pane for the deliveries a check reads back off the screen: the tty echoes what
// was typed as it arrived, where the shell's line editor redraws a long multibyte line and overwrote
// the header's start locally ("~%ehenden Rolle]", 2026-09-28). C-c first: a shell left at a quote>
// continuation would read `cat` as more quoted text.
const catPane = async (pane: string): Promise<boolean> => {
  await tmuxOut("send-keys", "-t", pane, "C-c");
  await tmuxOut("send-keys", "-t", pane, "cat", "Enter");
  for (let i = 0; i < 50; i++) {
    if ((await tmuxOut("display-message", "-p", "-t", pane, "#{pane_current_command}")).out.trim() === "cat") return true;
    await Bun.sleep(100);
  }
  return false;
};

type MergeEventRow = {
  id: string; watchId: string; receiverSlot: number; kind: "merge-terminal";
  payload: { status: string; landed: boolean; branch: string; at: number;
    verify?: { ok: boolean | null; timedOut?: true; waitedOut?: true; stale?: true } };
  status: "pending" | "send-uncertain" | "delivered" | "acknowledged" | "receiver-gone";
  attempts: number;
};
type MergeWatchRow = { id: string; kind: "merge"; slot: number; target: number; targetCwd: string;
  targetBranch: string; armed: boolean; firedAt: number | null; lastResult: string | null };
const mergeEvents = async (): Promise<MergeEventRow[]> =>
  (((await (await get("/api/events")).json()) as { events: unknown[] }).events as MergeEventRow[])
    .filter((e) => e.kind === "merge-terminal");
const mergeWatches = async (): Promise<MergeWatchRow[]> =>
  (((await (await get("/api/sessions")).json()) as { watches: unknown[] }).watches as MergeWatchRow[])
    .filter((w) => w.kind === "merge");
const waitMergeEvent = async (watchId: string, terminal = true): Promise<MergeEventRow | undefined> => {
  let found: MergeEventRow | undefined;
  for (let i = 0; i < 160; i++) {
    found = (await mergeEvents()).find((e) => e.watchId === watchId);
    if (found && (!terminal || found.status === "delivered" || found.status === "acknowledged")) return found;
    await Bun.sleep(100);
  }
  return found;
};
const selfMergeWatch = (token: string, target: number, idleSec = 0): Promise<Response> =>
  fetch(`${BASE}/api/self/watch`, {
    method: "POST", headers: { "content-type": "application/json", "x-fleet-self-token": token },
    body: JSON.stringify({ kind: "merge", target, idleSec }),
  });
const ackMergeEvent = (token: string, id: string): Promise<Response> =>
  fetch(`${BASE}/api/self/events/${id}/ack`, {
    method: "POST", headers: { "x-fleet-self-token": token },
  });
const freeSlot = async (): Promise<number> =>
  ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
    .slots.find((s) => s.cwd === null)?.id ?? 0;

async function codexWritingWorkers(): Promise<void> {
  const repo = `${ROOT}/codex-write-repo`;
  const bin = `${ROOT}/codex-write-worker`;
  const runsFile = `${ROOT}/codex-write-runs.jsonl`;
  const modeFile = `${ROOT}/codex-write-mode`;
  const verify = `${ROOT}/codex-write-verify`;
  const gitErrors = `${ROOT}/codex-write-git-errors.jsonl`;
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync("git", ["-C", cwd, ...args]);
    if (r.status !== 0) throw new Error(`Codex write fixture git ${args[0]}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.name", "E2E");
  git(repo, "config", "user.email", "e2e@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(`${repo}/code.txt`, "root\n");
  git(repo, "add", "code.txt");
  git(repo, "commit", "-m", "base");
  writeFileSync(verify, `#!/bin/sh
if grep -qx VERIFYBAD code.txt; then
  echo 'verify FAIL: writing worker marker remains'
  exit 1
fi
echo 'ALL PASS'
`, { mode: 0o755 });
  writeFileSync(bin, String.raw`#!/usr/bin/env python3
import json, os, pathlib, subprocess, sys
args = sys.argv[1:]
prompt = sys.stdin.read()
worker = "repair" if ${JSON.stringify(WORKER_CONTRACTS.repair.mark)} in prompt else "merge"
with open(${JSON.stringify(runsFile)}, "a") as f:
    f.write(json.dumps({"worker": worker, "cwd": os.getcwd(), "argv": args, "prompt": prompt}) + "\n")
mode = pathlib.Path(${JSON.stringify(modeFile)}).read_text().strip()
if mode == worker + "-error":
    print(json.dumps({"type": "error", "message": "controlled " + worker + " rejection"}))
    sys.exit(23)
def git(*a, expected=0):
    r = subprocess.run(["git", *a], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                       env={**os.environ, "GIT_EDITOR": "true"})
    if r.returncode != expected:
        with open(${JSON.stringify(gitErrors)}, "a") as f:
            f.write(json.dumps({"worker": worker, "args": a, "exitCode": r.returncode, "stderr": r.stderr}) + "\n")
        print(json.dumps({"type": "error", "message": "fixture git " + " ".join(a) +
                          ": exit " + str(r.returncode) + ", expected " + str(expected) + ": " + r.stderr.strip()}))
        sys.exit(1)
    return r.stdout.strip()
if worker == "merge":
    git("rebase", "main", expected=1)
    if git("diff", "--name-only", "--diff-filter=U") != "code.txt":
        print(json.dumps({"type": "error", "message": "fixture rebase did not produce the code.txt conflict"}))
        sys.exit(1)
    pathlib.Path("code.txt").write_text("root\nmain\nlane\nVERIFYBAD\n")
    git("add", "code.txt")
    git("rebase", "--continue")
    status = "rebased"
else:
    p = pathlib.Path("code.txt")
    p.write_text(p.read_text().replace("VERIFYBAD\n", ""))
    git("commit", "-am", "repair: remove marker")
    status = "repaired"
pathlib.Path(args[args.index("-o") + 1]).write_text(json.dumps({"status": status, "detail": worker}))
`, { mode: 0o755 });
  type Run = { worker: "merge" | "repair"; cwd: string; argv: string[]; prompt: string };
  const runs = (): Run[] => existsSync(runsFile)
    ? readFileSync(runsFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run) : [];
  const env = { FLEET_MERGE_CMD: "", FLEET_CODEX_EXEC_BIN: bin, FLEET_CODEX_EXEC_TIMEOUT_MS: "5000",
    FLEET_VERIFY_CMD: verify, FLEET_VERIFY_CMD_REPOS: JSON.stringify({ [repo]: verify }),
    FLEET_MERGE_REPAIR_ROUNDS: "2", FLEET_WORKER_ROUTE_MERGE: "", FLEET_WORKER_ROUTE_REPAIR: "",
    FLEET_WORKER_HARNESS: "codex" };
  type WriteLane = { slot: number; cwd: string; branch: string };
  let lane: WriteLane | null = null;
  try {
    // `default` (no key) and `invalid` follow the register role — Claude while Codex is paused
    // (model-register.ts#HARNESS_AVAILABILITY), which the codex FLEET_WORKER_HARNESS turns into a
    // named refusal; `codex-exec` is the explicit way back, and the error/rollback modes ride on it.
    const routeFor = (mode: string, worker: "merge" | "repair"): string =>
      mode === `${worker}-rollback` ? "claude" : mode === "default" ? "" : mode === "invalid" ? "invalid" : "codex-exec";
    for (const mode of ["codex-exec", "default", "invalid", "merge-rollback", "repair-rollback", "merge-error", "repair-error"]) {
      rmSync(runsFile, { force: true });
      writeFileSync(modeFile, mode);
      await restartSrv({ ...env,
        FLEET_WORKER_ROUTE_MERGE: routeFor(mode, "merge"),
        FLEET_WORKER_ROUTE_REPAIR: routeFor(mode, "repair"),
      });
      lane = (await (await post("/api/lanes", { repo })).json()) as WriteLane;
      if (!lane?.slot || !lane.cwd) throw new Error("Codex write fixture lane did not open");
      writeFileSync(`${lane.cwd}/code.txt`, `root\nlane-${mode}\n`);
      git(lane.cwd, "commit", "-am", `lane ${mode}`);
      writeFileSync(`${repo}/code.txt`, `root\nmain-${mode}\n`);
      git(repo, "commit", "-am", `main ${mode}`);
      git(repo, "pack-refs", "--all", "--prune");
      await settleForMerge(lane.slot);
      await post(`/api/slots/${lane.slot}/merge`, {});
      const verdict = await waitMerge(lane.slot);
      const observed = runs();
      const expectedWorkers = mode === "merge-rollback" || mode === "default" || mode === "invalid" ? []
        : mode === "merge-error" || mode === "repair-rollback" ? ["merge"] : ["merge", "repair"];
      check(`Codex writing workers ${mode}: only the selected transports spawn`,
        JSON.stringify(observed.map((r) => r.worker)) === JSON.stringify(expectedWorkers),
        JSON.stringify(observed.map((r) => r.worker)));
      if (mode === "codex-exec") {
        check(`Codex writing workers ${mode}: real conflict + red verify trigger one committed repair`,
          verdict.last?.status === "resolved" && verdict.last.verify?.ok === true
            && verdict.last.landed === false && verdict.last.repairRounds === 1
            && git(lane.cwd, "log", "-1", "--format=%s") === "repair: remove marker"
            && readFileSync(`${lane.cwd}/code.txt`, "utf8") === "root\nmain\nlane\n",
          JSON.stringify(verdict.last));
      } else if (mode.endsWith("rollback") || mode === "default" || mode === "invalid") {
        check(`${mode}: ${mode.endsWith("rollback") ? "exact claude env value restores" : "the paused register role takes"} the session path without a Codex fallback`,
          verdict.last?.status === "error"
            && verdict.last.detail.includes('harness "codex" cannot host a worker session'),
          JSON.stringify(verdict.last));
      } else {
        check(`${mode}: a nonzero writing worker fails closed with its exact rejection`,
          verdict.last?.status === "error" && verdict.last.landed === false
            && verdict.last.detail.includes(`worker via codex exec exited 23: controlled ${mode.replace("-error", "")} rejection`),
          JSON.stringify(verdict.last));
      }
      const gd = realpathSync(git(lane.cwd, "rev-parse", "--absolute-git-dir"));
      const cd = realpathSync(git(lane.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"));
      for (const r of observed) {
        const pair = (flag: string, value: string): boolean => r.argv[r.argv.indexOf(flag) + 1] === value;
        const configs = r.argv.filter((_, i) => r.argv[i - 1] === "-c");
        check(`${mode} ${r.worker}: argv pins Sol 6.1, medium, workspace-write and the lane cwd`,
          r.argv[0] === "exec" && pair("-m", "gpt-6.1-sol") && roleDefaultsFor({ status: "available" })[`${r.worker}Exec`].id === "gpt-6.1-sol"
            && pair("-s", "workspace-write") && r.argv.includes("--ephemeral") && r.argv.at(-1) === "-"
            && configs.includes('model_reasoning_effort=medium') && r.cwd === realpathSync(lane.cwd)
            && r.prompt.includes(WORKER_CONTRACTS[r.worker].mark), JSON.stringify({ argv: r.argv, cwd: r.cwd }));
        check(`${mode} ${r.worker}: exact Git roots allow packed ref files, excluding common root/config/other worktrees`,
          configs.filter((c) => c.startsWith("sandbox_workspace_write.writable_roots=")).length === 1
            && configs.includes(`sandbox_workspace_write.writable_roots=${JSON.stringify([gd, `${cd}/objects`, `${cd}/refs`, `${cd}/logs`, `${cd}/packed-refs`, `${cd}/packed-refs.lock`, `${cd}/packed-refs.new`])}`)
            && configs.includes('approval_policy="never"')
            && configs.includes("sandbox_workspace_write.exclude_tmpdir_env_var=true")
            && configs.includes("sandbox_workspace_write.exclude_slash_tmp=true")
            && configs.includes("sandbox_workspace_write.network_access=false")
            && !r.argv.includes("--add-dir") && !r.argv.includes("danger-full-access")
            && !r.argv.some((a) => a.includes("bypass")), configs.join(" | "));
      }
      await post(`/api/slots/${lane.slot}/kill`, {});
      git(repo, "worktree", "remove", "--force", lane.cwd);
      git(repo, "branch", "-D", lane.branch);
      lane = null;
    }
  } finally {
    if (lane?.slot) await post(`/api/slots/${lane.slot}/kill`, {});
    await restartSrv();
  }
}

async function preserveMergeHistory(): Promise<void> {
  const repo = `${ROOT}/preserve-merge-repo`;
  const verify = `${ROOT}/preserve-merge-verify`;
  const gateLog = `${ROOT}/preserve-merge-gates`;
  const bin = `${ROOT}/preserve-merge-bin`;
  const errorMode = `${ROOT}/preserve-merge-error`;
  const errorHit = `${ROOT}/preserve-merge-error-hit`;
  const realGit = spawnSync("which", ["git"]).stdout.toString().trim();
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync(realGit, ["-C", cwd, ...args]);
    if (r.status !== 0) throw new Error(`merge preservation fixture ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin, { recursive: true });
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.name", "E2E");
  git(repo, "config", "user.email", "e2e@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(`${repo}/code.txt`, "root\n");
  git(repo, "add", "code.txt");
  git(repo, "commit", "-m", "root");
  const primary = git(repo, "rev-parse", "main");
  git(repo, "checkout", "-b", "overhaul");
  writeFileSync(`${repo}/code.txt`, "integration\n");
  git(repo, "commit", "-am", "integration parent");
  const integration = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "-b", "side", primary);
  writeFileSync(`${repo}/code.txt`, "side\n");
  git(repo, "commit", "-am", "side parent");
  const side = git(repo, "rev-parse", "HEAD");
  git(repo, "checkout", "main");
  writeFileSync(verify, `#!/bin/sh
git rev-parse HEAD HEAD^{tree} >> '${gateLog}' || exit 1
echo 'ALL PASS'
`, { mode: 0o755 });
  writeFileSync(`${bin}/git`, `#!/bin/sh
if [ -f '${errorMode}' ]; then
  case "$*" in
    *"merge-base --is-ancestor "*" HEAD")
      printf '%s\\n' "$*" > '${errorHit}'
      echo 'controlled ancestry read failure' >&2; exit 128 ;;
  esac
fi
exec '${realGit}' "$@"
`, { mode: 0o755 });
  type Lane = { slot: number; cwd: string; branch: string };
  let lane: Lane | null = null;
  type Verdict = NonNullable<Awaited<ReturnType<typeof waitMerge>>["last"]> & { resolverRuns?: unknown[] };
  const wait = (slot: number, requireVerdict = false): Promise<{ gone: boolean; last: Verdict | null }> =>
    waitMerge(slot, { requireVerdict });
  const open = async (): Promise<Lane> => {
    const selectedR = await post("/api/repo-base", { repo, branch: "overhaul" });
    const selected = await selectedR.json() as { ok?: boolean; repo?: string; base?: string };
    const selectedOk = selectedR.ok && selected.ok === true
      && selected.repo === realpathSync(repo) && selected.base === "overhaul";
    check("merge preservation setup: the isolated repo-base door selects overhaul", selectedOk, JSON.stringify(selected));
    if (!selectedOk) throw new Error("merge preservation setup: integration target selection failed");
    const r = await post("/api/lanes", { repo });
    const l = await r.json() as Lane;
    if (!r.ok || !l.slot || !l.cwd) throw new Error(`merge preservation lane: ${JSON.stringify(l)}`);
    lane = l;
    const sessions = await (await get("/api/sessions")).json() as
      { slots: { id: number; worktree?: { base?: string; baseSha?: string } }[] };
    const recorded = sessions.slots.find((s) => s.id === l.slot)?.worktree;
    const target = git(repo, "rev-parse", "overhaul");
    const forkOk = recorded?.base === "overhaul" && recorded.baseSha === target
      && git(l.cwd, "rev-parse", "HEAD") === target;
    check("merge preservation setup: recorded base and exact fork match overhaul before any merge or gate",
      forkOk, JSON.stringify({ recorded, target }));
    if (!forkOk) throw new Error("merge preservation setup: the lane's integration binding or fork is wrong");
    return l;
  };
  const gates = (): string => existsSync(gateLog) ? readFileSync(gateLog, "utf8") : "";
  try {
    await restartSrv({ PATH: `${bin}:${process.env.PATH}`, FLEET_VERIFY_CMD: verify,
      FLEET_VERIFY_CMD_REPOS: JSON.stringify({ [repo]: verify }) });
    await setMergeMode("blocked");
    lane = await open();
    const merge = spawnSync(realGit, ["-C", lane.cwd, "merge", "--no-ff", "side", "-m", "real merge"]);
    const conflictSetup = merge.status === 1 && git(lane.cwd, "diff", "--name-only", "--diff-filter=U") === "code.txt";
    check("merge preservation setup: the two parents require an actual conflict resolution", conflictSetup, merge.stderr.toString());
    if (!conflictSetup) throw new Error("merge preservation setup: no actual conflict to resolve");
    writeFileSync(`${lane.cwd}/code.txt`, "integration and side resolved\n");
    git(lane.cwd, "add", "code.txt");
    git(lane.cwd, "commit", "-m", "resolved real merge");
    const candidate = git(lane.cwd, "rev-parse", "HEAD");
    const tree = git(lane.cwd, "rev-parse", "HEAD^{tree}");
    const parents = git(lane.cwd, "show", "-s", "--format=%P", "HEAD");
    check("merge preservation setup: exact integration and side parents are present",
      parents === `${integration} ${side}`, parents);
    if (parents !== `${integration} ${side}`) throw new Error("merge preservation setup: the real merge parents are missing");
    await settleForMerge(lane.slot);
    const request = await post(`/api/slots/${lane.slot}/merge`, {});
    const verdict = await wait(lane.slot);
    const landed = git(repo, "rev-parse", "overhaul");
    const noteRaw = spawnSync(realGit, ["-C", repo, "notes", "--ref=fleet/land", "show", landed]);
    const note = noteRaw.status === 0 ? JSON.parse(noteRaw.stdout.toString()) as
      { base?: string; mainBefore?: string; mainAfter?: string; verify?: { ok?: boolean; out?: string };
        squash?: unknown; squashOff?: string } : null;
    check("merge preservation: ordinary land keeps the exact merge HEAD and tree",
      request.ok && verdict.gone && landed === candidate && git(repo, "rev-parse", "overhaul^{tree}") === tree,
      JSON.stringify({ request: request.status, verdict, candidate, landed, tree }));
    check("merge preservation: both parents and ancestors survive on the target ref",
      git(repo, "show", "-s", "--format=%P", "overhaul") === parents
        && spawnSync(realGit, ["-C", repo, "merge-base", "--is-ancestor", integration, "overhaul"]).status === 0
        && spawnSync(realGit, ["-C", repo, "merge-base", "--is-ancestor", side, "overhaul"]).status === 0,
      git(repo, "show", "-s", "--format=%P", "overhaul"));
    check("merge preservation: a fresh green gate measures the unchanged candidate before FF",
      gates() === `${candidate}\n${tree}\n` && note?.verify?.ok === true
        && note.verify.out?.trim() === "ALL PASS" && note.base === "overhaul"
        && note.mainBefore === integration && note.mainAfter === candidate,
      JSON.stringify({ gates: gates(), note }));
    // 261011 · the one exception to "a land is one commit" (Program-MAIN): a series holding a merge
    // commit lands as it is — a squash would cut the merged side off the target — and says why
    check("merge preservation: a series with a merge commit is not squashed by default — the note says squashOff \"merge-in-series\" and carries no squash",
      note?.squashOff === "merge-in-series" && note.squash === undefined,
      JSON.stringify(note));
    check("merge preservation: primary main remains identical for an overhaul land",
      git(repo, "rev-parse", "main") === primary, git(repo, "rev-parse", "main"));
    if (!verdict.gone) await post(`/api/slots/${lane.slot}/kill`, {});
    lane = await open();
    const beforeErrorBase = git(repo, "rev-parse", "overhaul");
    writeFileSync(`${lane.cwd}/ancestry-error.txt`, "unintegrated candidate\n");
    git(lane.cwd, "add", "ancestry-error.txt");
    git(lane.cwd, "commit", "-m", "candidate for ancestry read failure");
    const beforeError = git(lane.cwd, "rev-parse", "HEAD");
    const beforeErrorTree = git(lane.cwd, "rev-parse", "HEAD^{tree}");
    const errorCandidateOk = beforeError !== beforeErrorBase
      && git(lane.cwd, "rev-list", "--count", "overhaul..HEAD") === "1"
      && git(lane.cwd, "status", "--porcelain") === ""
      && git(repo, "rev-parse", "overhaul") === beforeErrorBase;
    check("merge preservation error setup: a clean ahead candidate leaves the integration ref unchanged",
      errorCandidateOk, JSON.stringify({ beforeError, beforeErrorBase, beforeErrorTree }));
    if (!errorCandidateOk) throw new Error("merge preservation error setup: no clean unintegrated candidate");
    const beforeGates = gates();
    writeFileSync(errorMode, "error\n");
    await settleForMerge(lane.slot);
    const errorRequest = await post(`/api/slots/${lane.slot}/merge`, {});
    const errorResponse = await errorRequest.json() as { running?: boolean };
    const errorStarted = errorRequest.ok && errorResponse.running === true;
    check("merge preservation error setup: the route actually accepts a merge job", errorStarted, JSON.stringify(errorResponse));
    if (!errorStarted) throw new Error("merge preservation error setup: the prepass was not started");
    const error = await wait(lane.slot, true);
    rmSync(errorMode);
    const hit = existsSync(errorHit) ? readFileSync(errorHit, "utf8").trim() : "";
    const injected = hit === `-C ${lane.cwd} merge-base --is-ancestor ${beforeErrorBase} HEAD`;
    check("merge preservation error setup: the server prepass consumes the controlled ancestry exit 128", injected, hit);
    if (!injected) throw new Error("merge preservation error setup: controlled ancestry error was not injected");
    check("merge preservation: ancestry read error halts without a gate, resolver or ref change",
      error.last?.status === "error" && error.last.landed === false
        && error.last.detail.includes("ancestry of the integration ref overhaul could not be read")
        && !error.last.resolverRuns?.length && gates() === beforeGates
        && git(lane.cwd, "rev-parse", "HEAD") === beforeError
        && git(lane.cwd, "rev-parse", "HEAD^{tree}") === beforeErrorTree
        && git(repo, "rev-parse", "overhaul") === beforeErrorBase,
      JSON.stringify(error));
    const gd = git(lane.cwd, "rev-parse", "--absolute-git-dir");
    writeFileSync(`${gd}/MERGE_HEAD`, `${side}\n`);
    const op = await post(`/api/slots/${lane.slot}/merge`, {});
    const opBody = await op.json() as { status?: string; detail?: string };
    check("merge preservation: an existing Git operation cannot become a clean land",
      opBody.status === "blocked" && opBody.detail?.includes("in progress") === true
        && gates() === beforeGates && git(repo, "rev-parse", "overhaul") === beforeErrorBase,
      JSON.stringify(opBody));
    rmSync(`${gd}/MERGE_HEAD`);
    writeFileSync(`${lane.cwd}/code.txt`, "divergent lane\n");
    git(lane.cwd, "commit", "-am", "divergent lane");
    const divergentTip = git(lane.cwd, "rev-parse", "HEAD");
    git(repo, "checkout", "overhaul");
    writeFileSync(`${repo}/code.txt`, "divergent integration\n");
    git(repo, "commit", "-am", "divergent integration");
    const divergentBase = git(repo, "rev-parse", "HEAD");
    git(repo, "checkout", "main");
    await settleForMerge(lane.slot);
    await post(`/api/slots/${lane.slot}/merge`, {});
    const conflict = await wait(lane.slot, true);
    check("merge preservation: divergent real conflict still aborts and stops through the resolver",
      conflict.last?.status === "blocked" && conflict.last.landed === false
        && conflict.last.resolverRuns?.length === 1
        && git(lane.cwd, "rev-parse", "HEAD") === divergentTip
        && git(repo, "rev-parse", "overhaul") === divergentBase && gates() === beforeGates
        && !existsSync(`${gd}/rebase-merge`) && !existsSync(`${gd}/rebase-apply`),
      JSON.stringify(conflict));
  } finally {
    rmSync(errorMode, { force: true });
    if (lane) await post(`/api/slots/${lane.slot}/kill`, {});
    const clearedR = await post("/api/repo-base", { repo, branch: "" });
    const cleared = await clearedR.json() as { ok?: boolean; repo?: string; base?: string | null };
    check("merge preservation cleanup: only the scratch repo's integration configuration is cleared",
      clearedR.ok && cleared.ok === true && cleared.repo === realpathSync(repo) && cleared.base === null,
      JSON.stringify(cleared));
    await restartSrv();
  }
}

export async function run(lc: LaneCtx): Promise<void> {
  const receiverA = await freeSlot();
  const openReceiverA = receiverA ? await post(`/api/slots/${receiverA}/open`, { cwd: REPO }) : null;
  const receiverAToken = receiverA ? await paneEnv(`s${receiverA}`, "FLEET_SELF_TOKEN") ?? "" : "";
  const receiverB = await freeSlot();
  const openReceiverB = receiverB ? await post(`/api/slots/${receiverB}/open`, { cwd: REPO }) : null;
  let receiverBToken = receiverB ? await paneEnv(`s${receiverB}`, "FLEET_SELF_TOKEN") ?? "" : "";
  check("merge-event setup: two non-lane receivers are open with scoped self tokens",
    !!openReceiverA?.ok && !!openReceiverB?.ok && /^[0-9a-f]{32}$/.test(receiverAToken)
      && /^[0-9a-f]{32}$/.test(receiverBToken),
    JSON.stringify({ receiverA, receiverB, a: receiverAToken.length, b: receiverBToken.length }));
  // ⏫ merge: dirty lane → deterministic block, no agent run
  await Bun.write(`${lc.lnPath}/code.txt`, "root\nmerge-work\n");
  const mgDirty = (await (await post(`/api/slots/${lc.lnSlot}/merge`, {})).json()) as { status?: string; detail?: string };
  check("merge blocks a dirty lane deterministically",
    mgDirty.status === "blocked" && (mgDirty.detail ?? "").includes("uncommitted"), JSON.stringify(mgDirty));

  spawnSync("git", ["-C", lc.lnPath, "commit", "-aqm", "merge work"]);
  // diverge main on the SAME file+lines the lane touched → a genuine rebase conflict, which
  // is the ONLY case that reaches the agent (a conflict-free rebase is done by the server's
  // script pre-pass; that path is covered separately below). The lane is also not a
  // descendant of main, so a lying "rebased" claim stays deterministically detectable.
  await Bun.write(`${REPO}/code.txt`, "root\nmainline-work\n");
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "mainline work"]);

  // A concrete merge subscription is accepted only while this exact lane operation is running
  // or while its terminal fact is still persisted. The hang makes the before-completion half
  // deterministic; it later settles as a normal blocked MergeLast.
  const deployBuildProbe = `${ROOT}/merge-deploy-build-ran`;
  const deployRestartProbe = `${ROOT}/merge-deploy-restart-ran`;
  rmSync(deployBuildProbe, { force: true });
  rmSync(deployRestartProbe, { force: true });
  await restartSrv({
    FLEET_DEPLOY_BUILD_CMD: `touch ${deployBuildProbe}`,
    FLEET_DEPLOY_RESTART_CMD: `touch ${deployRestartProbe}`,
  });
  await setMergeMode("hang");
  await settleForMerge(lc.lnSlot);
  const mgB = await post(`/api/slots/${lc.lnSlot}/merge`, {});
  check("merge POST starts an async job", ((await mgB.json()) as { running?: boolean }).running === true);
  const mergeBranch = spawnSync("git", ["-C", lc.lnPath, "branch", "--show-current"]).stdout.toString().trim();
  const deployViewWhileMerge = (await (await get("/api/deploys")).json()) as { blocked?: string | null };
  const deployDuringMerge = await post("/api/deploy", {});
  const deployDuringMergeBody = (await deployDuringMerge.json()) as { ok?: unknown; stage?: string; reason?: string };
  check("deploy refuses at preflight while the merge/land is running and names the active land",
    deployDuringMerge.status === 409 && deployDuringMergeBody.ok === false
      && deployDuringMergeBody.stage === "preflight" && mergeBranch.length > 0
      && (deployDuringMergeBody.reason ?? "").includes(mergeBranch),
    `${deployDuringMerge.status} ${JSON.stringify(deployDuringMergeBody)}`);
  check("GET /api/deploys exposes the same active-land blocker to the operator",
    mergeBranch.length > 0 && (deployViewWhileMerge.blocked ?? "").includes(mergeBranch),
    JSON.stringify(deployViewWhileMerge));
  const subBeforeR = await selfMergeWatch(receiverAToken, lc.lnSlot);
  const subBefore = (await subBeforeR.json()) as { watch?: MergeWatchRow; existing?: boolean; error?: string };
  check("merge event: subscription BEFORE completion binds the target slot plus cwd+branch",
    subBeforeR.ok && subBefore.watch?.kind === "merge" && subBefore.watch.target === lc.lnSlot
      && subBefore.watch.targetCwd === lc.lnPath && subBefore.watch.armed === true,
    `${subBeforeR.status} ${JSON.stringify(subBefore)}`);
  const vB = await waitMerge(lc.lnSlot);
  const eventBefore = subBefore.watch ? await waitMergeEvent(subBefore.watch.id) : undefined;
  check("merge event: the running subscription produces exactly one terminal event after settle",
    vB.last?.status === "blocked" && eventBefore?.payload.status === "blocked"
      && eventBefore.payload.landed === false
      && (await mergeEvents()).filter((e) => e.watchId === subBefore.watch?.id).length === 1,
    JSON.stringify({ verdict: vB.last, event: eventBefore }));
  check("deploy refusal is an early no-op: neither build nor restart ran, and the merge reached its normal terminal",
    !exists(deployBuildProbe) && !exists(deployRestartProbe) && vB.last?.status === "blocked"
      && vB.last.detail === "fake hang" && (await get("/api/sessions")).ok,
    JSON.stringify({ build: exists(deployBuildProbe), restart: exists(deployRestartProbe), verdict: vB.last }));
  const deployViewAfterMerge = (await (await get("/api/deploys")).json()) as { blocked?: string | null };
  check("the deploy land blocker disappears after the merge reaches its terminal",
    deployViewAfterMerge.blocked === null, JSON.stringify(deployViewAfterMerge));
  const beforeText = (await plogRead()).filter((p) => p.slot === receiverA
    && p.text.includes(`[event ${eventBefore?.id}]`));
  check("merge event: a negative terminal result is delivered successfully and says landed=NO",
    beforeText.length === 1 && beforeText[0].text.includes("landed=NO")
      && beforeText[0].text.includes("successful notification of the terminal result"),
    beforeText.map((p) => p.text).join(" | "));

  const subAfterR = await selfMergeWatch(receiverBToken, lc.lnSlot);
  const subAfter = (await subAfterR.json()) as { watch?: MergeWatchRow; existing?: boolean; error?: string };
  const eventAfter = subAfter.watch ? await waitMergeEvent(subAfter.watch.id) : undefined;
  check("merge event: subscription AFTER a terminal merge fires immediately from persisted MergeLast",
    subAfterR.ok && subAfter.watch?.armed === false && eventAfter?.payload.status === "blocked"
      && eventAfter.payload.landed === false,
    `${subAfterR.status} ${JSON.stringify({ subAfter, eventAfter })}`);
  const spentWatchCount = (await mergeWatches()).filter((w) => w.slot === receiverB
    && w.target === lc.lnSlot && w.targetCwd === lc.lnPath).length;
  const spentEventCount = (await mergeEvents()).filter((e) => e.receiverSlot === receiverB).length;
  const spentRetryR = await selfMergeWatch(receiverBToken, lc.lnSlot);
  const spentRetry = (await spentRetryR.json()) as { watch?: MergeWatchRow; existing?: boolean; error?: string };
  check("merge event: a spent subscription explicitly refuses the same persisted terminal",
    spentRetryR.status === 409 && spentRetry.watch === undefined && spentRetry.existing === undefined
      && (spentRetry.error ?? "").includes("already fired")
      && (spentRetry.error ?? "").includes("no newer merge"),
    `${spentRetryR.status} ${JSON.stringify(spentRetry)}`);
  check("merge event: the spent refusal creates no watch or event",
    (await mergeWatches()).filter((w) => w.slot === receiverB
      && w.target === lc.lnSlot && w.targetCwd === lc.lnPath).length === spentWatchCount
      && (await mergeEvents()).filter((e) => e.receiverSlot === receiverB).length === spentEventCount,
    JSON.stringify({ spentWatchCount, spentEventCount }));
  const ack1 = eventAfter ? await ackMergeEvent(receiverBToken, eventAfter.id) : null;
  const ack2 = eventAfter ? await ackMergeEvent(receiverBToken, eventAfter.id) : null;
  check("merge event: acknowledgement is idempotent",
    ack1?.ok === true && ack2?.ok === true
      && ((await ack2.json()) as { existing?: boolean }).existing === true,
    `${ack1?.status}/${ack2?.status}`);

  await setMergeMode("hang");
  await settleForMerge(lc.lnSlot);
  const newerMergeR = await post(`/api/slots/${lc.lnSlot}/merge`, {});
  const newerMerge = (await newerMergeR.json()) as { running?: boolean };
  check("merge event: a newer merge starts after the prior terminal fired",
    newerMergeR.ok && newerMerge.running === true, `${newerMergeR.status} ${JSON.stringify(newerMerge)}`);
  const renewedR = await selfMergeWatch(receiverBToken, lc.lnSlot);
  const renewed = (await renewedR.json()) as { watch?: MergeWatchRow; existing?: boolean; error?: string };
  check("merge event: an in-flight newer merge arms a fresh subscription after the spent one",
    renewedR.ok && renewed.existing === undefined && renewed.watch?.armed === true
      && renewed.watch.id !== subAfter.watch?.id,
    `${renewedR.status} ${JSON.stringify(renewed)}`);
  const renewedDuplicateR = await selfMergeWatch(receiverBToken, lc.lnSlot);
  const renewedDuplicate = (await renewedDuplicateR.json()) as { watch?: MergeWatchRow; existing?: boolean };
  check("merge event: an armed duplicate returns the fresh subscription idempotently",
    renewedDuplicateR.ok && renewedDuplicate.existing === true
      && renewedDuplicate.watch?.id === renewed.watch?.id,
    `${renewedDuplicateR.status} ${JSON.stringify(renewedDuplicate)}`);
  const renewedVerdict = await waitMerge(lc.lnSlot);
  const renewedEvent = renewed.watch ? await waitMergeEvent(renewed.watch.id) : undefined;
  check("merge event: the newer terminal fires exactly one event for the fresh subscription",
    renewedVerdict.last?.status === "blocked" && renewedEvent?.payload.status === "blocked"
      && (await mergeEvents()).filter((e) => e.watchId === renewed.watch?.id).length === 1,
    JSON.stringify({ verdict: renewedVerdict.last, event: renewedEvent }));
  if (renewedEvent) await ackMergeEvent(receiverBToken, renewedEvent.id);
  await post(`/api/slots/${receiverB}/kill`, {});
  const reopenReceiverB = await post(`/api/slots/${receiverB}/open`, { cwd: REPO });
  receiverBToken = await paneEnv(`s${receiverB}`, "FLEET_SELF_TOKEN") ?? "";
  const replacedAck = eventAfter ? await ackMergeEvent(receiverBToken, eventAfter.id) : null;
  check("merge event: a replacement occupant cannot acknowledge the old session's event",
    reopenReceiverB.ok && replacedAck?.status === 409,
    `${replacedAck?.status} ${replacedAck ? await replacedAck.text() : "no event"}`);
  rmSync(deployBuildProbe, { force: true });
  rmSync(deployRestartProbe, { force: true });
  await restartSrv();

  await setMergeMode("blocked");
  await settleForMerge(lc.lnSlot);
  await post(`/api/slots/${lc.lnSlot}/merge`, {});
  const vBlocked = await waitMerge(lc.lnSlot);
  check("conflict → agent 'blocked' verdict passes through with detail",
    !vBlocked.gone && vBlocked.last?.status === "blocked" && vBlocked.last.detail === "fake conflict", JSON.stringify(vBlocked));
  // V1 gate: verify runs ONLY against a git-verified rebased tree (design note §6 rule 4).
  // A blocked verdict never rebased anything → no verify field, even though a cmd IS
  // configured. Guards against a mutation that runs verify on a pre-rebase / non-rebased tree.
  check("V1: a blocked verdict (no rebased tree) carries no verify field",
    vBlocked.last !== null && vBlocked.last.verify === undefined, JSON.stringify(vBlocked.last?.verify));

  await setMergeMode("lie");
  await settleForMerge(lc.lnSlot);
  await post(`/api/slots/${lc.lnSlot}/merge`, {});
  const vL = await waitMerge(lc.lnSlot);
  check("merge re-verifies the rebase claim — lying agent → error, lane kept",
    !vL.gone && vL.last?.status === "error" && exists(lc.lnPath), JSON.stringify(vL.last));

  await setMergeMode("do");
  await settleForMerge(lc.lnSlot);
  await post(`/api/slots/${lc.lnSlot}/merge`, {});
  const vD = await waitMerge(lc.lnSlot);
  check("agent resolves the conflict → PAUSES for review (verified, NOT landed, lane kept)",
    !vD.gone && vD.last?.status === "resolved" && exists(lc.lnPath), JSON.stringify(vD.last));
  // ② changed what this check MEANS, so the fallback contract is stated rather than implied. Since
  // the author path exists, "the throwaway resolver ran" is a claim about a FALLBACK, and every
  // agent-verdict check in this file holds only because these panes run FLEET_CMD=true and the
  // server's strict alive probe therefore finds no claude to wake. Assert that reason out loud:
  // the verdict names the resolver as the agent AND says why the author was passed over. Without
  // this, a regression that broke the author gate would leave the suite green and silent.
  check("fallback: with no claude in the lane pane the throwaway resolver runs, and the verdict says so",
    (vD.last as { resolvedBy?: string } | null)?.resolvedBy === "agent"
    && (vD.last?.detail ?? "").includes("author unavailable: no-claude"),
    JSON.stringify({ resolvedBy: (vD.last as { resolvedBy?: string } | null)?.resolvedBy, detail: vD.last?.detail }));
  // V1: verify runs on the RESOLVED (conflict) path too — server-side, against the rebased
  // tree, its result recorded as a fact (design note §3, §6 rule 4). This -X theirs resolution
  // leaves no VERIFYBAD marker → green. Proves the call fires on the resolved path (a kept
  // lane whose verdict is readable, unlike a torn-down clean land) and binds mainSha.
  check("V1: resolved verdict carries verify.ok:true against the rebased tree (mainSha bound)",
    vD.last?.verify?.ok === true && vD.last.verify.cmd.endsWith("fakeverify")
      && typeof vD.last.verify.mainSha === "string" && /^[0-9a-f]{40,64}$/.test(vD.last.verify.mainSha),
    JSON.stringify(vD.last?.verify));
  const resolvedSubR = await selfMergeWatch(receiverBToken, lc.lnSlot);
  const resolvedSub = (await resolvedSubR.json()) as { watch?: MergeWatchRow; error?: string };
  const resolvedEvent = resolvedSub.watch ? await waitMergeEvent(resolvedSub.watch.id) : undefined;
  const resolvedText = (await plogRead()).find((p) => p.slot === receiverB
    && p.text.includes(`[event ${resolvedEvent?.id}]`))?.text ?? "";
  check("merge event: resolved/review state is never reported as landed in payload or rendered text",
    resolvedSubR.ok && resolvedEvent?.payload.status === "resolved" && resolvedEvent.payload.landed === false
      && resolvedText.includes("landed=NO") && resolvedText.includes("Awaiting your review")
      && resolvedText.includes("NOT landed"),
    JSON.stringify({ event: resolvedEvent, text: resolvedText }));
  const preLand = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
  check("resolved conflict has NOT reached main before the owner confirms",
    !preLand.includes("merge work"), preLand.trim());
  const md = (await (await get(`/api/slots/${lc.lnSlot}/merge-diff`)).json()) as { files?: string[]; diff?: string };
  check("merge-diff shows exactly what will land (main..HEAD)",
    (md.files ?? []).includes("code.txt") && typeof md.diff === "string", JSON.stringify(md.files));
  // regression (land-check fix): an UNRELATED dirty tracked file in the primary must NOT
  // block the land — git's ff only rewrites the lane's own files (code.txt), so a dirty
  // .gitignore the lane never touched has to be left alone, not wedge the land. The OLD
  // check refused on ANY dirty tracked file and returned status:"blocked" here.
  await Bun.write(`${REPO}/.gitignore`, ".env\n# unrelated dirty edit — must not block the land\n");
  await settleForMerge(lc.lnSlot);
  const conf = await post(`/api/slots/${lc.lnSlot}/merge`, { confirm: true });
  const confJ = (await conf.json()) as { status?: string; landed?: boolean };
  check("owner confirm → server ff-merges the reviewed resolution + tears down the slot",
    conf.ok && confJ.status === "merged" && confJ.landed === true, JSON.stringify(confJ));
  check("land ignores an UNRELATED dirty file in the primary (ff only touches lane files)",
    confJ.status === "merged" && spawnSync("git", ["-C", REPO, "status", "--porcelain"]).stdout.toString().includes(".gitignore"),
    "expected .gitignore to stay dirty AND the land to still succeed");
  spawnSync("git", ["-C", REPO, "checkout", "--", ".gitignore"]); // restore for later checks
  check("confirmed lane removed from disk", !exists(lc.lnPath));
  const mainLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
  check("main received the lane's commit on top of the diverged mainline",
    mainLog.includes("merge work") && mainLog.includes("mainline work"), mainLog.trim());
  // --- WHICH MODEL RESOLVED THE CONFLICT, AND WHAT THAT COST ------------------------------------
  // Until 2026-09-06 both ledgers said THAT a conflict was agent-resolved and neither said by
  // WHOM: `runResolve`/`runRepair` were the only runWorker call sites with no `observe` hook, so
  // "has this model ever failed on a conflict here?" was unanswerable from 470 land notes.
  // The note is read at `main` because the ff-merge just made the lane tip the integration tip.
  // `conflictedFiles` is asserted as the exact 1 this fixture created (code.txt) rather than
  // ">= 0": a count that could be anything would not tell the field from a zero-initialised one.
  // The CMD stand-in retains transport precedence and receives the resolved mergeExec default.
  // Both ledgers must name that same model without claiming a Codex backend for the stand-in.
  type ResolverRunShape = { worker?: string; model?: string; backend?: string; status?: string;
    ms?: number; conflictedFiles?: number };
  const landNoteRuns = (sha: string): ResolverRunShape[] | null | undefined => {
    const raw = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", sha]);
    if (raw.status !== 0) return undefined; // no note at all — a different failure from "no field"
    try { return (JSON.parse(raw.stdout.toString()) as { resolverRuns?: ResolverRunShape[] }).resolverRuns ?? null; }
    catch { return undefined; }
  };
  const outcomeRuns = async (branch: string): Promise<ResolverRunShape[] | null | undefined> =>
    ((await (await get("/api/lane-outcomes?limit=200")).json()) as
      { outcomes: { branch: string | null; disposition: string; resolverRuns?: ResolverRunShape[] }[] })
      .outcomes.find((o) => o.disposition === "landed" && o.branch === branch)?.resolverRuns;
  const resolvedRuns = landNoteRuns("main");
  check("the land note of an agent-resolved conflict names the resolver's model, verdict, cost and difficulty",
    (resolvedRuns ?? []).length === 1 && resolvedRuns?.[0]?.worker === "merge"
      && resolvedRuns[0].status === "rebased" && resolvedRuns[0].model === MODEL_DEFAULTS.mergeExec.id
      && resolvedRuns[0].conflictedFiles === 1 && typeof resolvedRuns[0].ms === "number"
      && (resolvedRuns[0].ms ?? -1) >= 0 && resolvedRuns[0].backend === undefined,
    JSON.stringify(resolvedRuns ?? null));
  check("the outcome row carries the SAME resolver runs — the lane-side copy of the note's fact",
    JSON.stringify(await outcomeRuns(mergeBranch)) === JSON.stringify(resolvedRuns),
    JSON.stringify({ outcome: await outcomeRuns(mergeBranch), note: resolvedRuns ?? null }));
  check("merge rejects a non-lane slot", (await post("/api/slots/2/merge", {})).status === 400);

  // --- F5: merge-job state must not bleed across a slot recycle. A slot recycled while its
  // merge job is still in flight must NOT report the OLD job as running for whatever lane
  // takes the slot next (which would 409 the new lane's commit/merge routes until the stale
  // job's finally fired). openSlot/killSlot now drop the slot's mergeInflight/mergeStart. ---
  {
    const f5 = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${f5.cwd}/code.txt`, "root\nf5-lane\n");
    spawnSync("git", ["-C", f5.cwd, "commit", "-aqm", "f5 lane work"]);
    await Bun.write(`${REPO}/code.txt`, "root\nf5-main\n"); // same line → conflict → the agent (hang) runs
    spawnSync("git", ["-C", REPO, "commit", "-aqm", "f5 main work"]);
    await setMergeMode("hang"); // fakemerge sleeps, keeping the job in flight while we recycle
    await settleForMerge(f5.slot);
    const mgStart = (await (await post(`/api/slots/${f5.slot}/merge`, {})).json()) as { running?: boolean };
    check("F5 setup: merge job is in flight (running:true) before the recycle", mgStart.running === true, JSON.stringify(mgStart));
    // recycle the slot mid-job: kill, then re-open a fresh lane in the SAME slot
    await post(`/api/slots/${f5.slot}/kill`, {});
    const reopen = await post(`/api/slots/${f5.slot}/open-worktree`, { repo: REPO, branch: "e2e-f5-recycle" });
    check("F5: recycled slot re-opens a fresh lane", reopen.ok, await reopen.text());
    const mgAfter = (await (await get(`/api/slots/${f5.slot}/merge`)).json()) as { running?: boolean };
    check("F5: recycled slot's new lane reports the stale merge job as NOT running (mergeInflight/mergeStart cleared)",
      mgAfter.running === false, JSON.stringify(mgAfter));
    await post(`/api/slots/${f5.slot}/kill`, {}); // free the slot; the leftover hung job self-checks identity on finish
    await setMergeMode("blocked"); // restore default for later merge tests
  }

  // script pre-pass: a conflict-FREE lane is rebased and landed by the server itself, the
  // agent is NEVER spawned. Proof: mergemode is set to "blocked" — if the agent were
  // consulted the lane would be kept, not landed.
  const lnClean = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnClean.cwd}/clean-lane.txt`, "lane side\n");
  spawnSync("git", ["-C", lnClean.cwd, "add", "clean-lane.txt"]);
  spawnSync("git", ["-C", lnClean.cwd, "commit", "-qm", "clean lane work"]);
  await Bun.write(`${REPO}/clean-main.txt`, "main side\n"); // different file → no conflict
  spawnSync("git", ["-C", REPO, "add", "clean-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "clean main work"]);
  await setMergeMode("blocked"); // agent, if wrongly consulted, would block — it must not be
  await settleForMerge(lnClean.slot);
  await post(`/api/slots/${lnClean.slot}/merge`, {});
  const vC = await waitMerge(lnClean.slot);
  check("conflict-free lane merges + lands via the script, agent never consulted", vC.gone, JSON.stringify(vC));
  // 261011: the land is ONE commit on the old main with the gated tree, the lane's commit kept under lane-history
  const cOne = landedAsOne(REPO, "main");
  check("script-path lane commit reached main",
    cOne.ok && cOne.subjects.includes("clean lane work"), JSON.stringify(cOne));
  // WHO LANDED IT, on all three carriers. Until 2026-08-24 the land note answered `confirmedByHuman`
  // and nothing else, so a land a session made by reading fleet.json's owner token was
  // BYTE-IDENTICAL in the ledger to one the owner made from the board (measured once, `9cc8b1e`).
  // The note now names the actor class and the token CHANNEL it arrived on; `landedBy` on the
  // outcome row is the same fact where a reader asks about LANES rather than commits; the trail row
  // survives a repo nobody ever clones. This suite drives the owner routes over
  // `Authorization: Bearer` (harness `H`), so `via` is asserted as exactly that — a probe that
  // accepted any channel could not tell the field from a constant. No `suspect`: this lane's task
  // has no Program, and the flag is scoped to a lane whose Program has a LIVE bound MAIN.
  const cleanNoteRaw = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", "main"]);
  type LandNoteShape = { actor?: { kind?: string; via?: string; suspect?: string }; confirmedByHuman?: boolean };
  let cleanNote: LandNoteShape | null = null;
  try { cleanNote = JSON.parse(cleanNoteRaw.stdout.toString()) as LandNoteShape; } catch { /* asserted below */ }
  check("the land note names the ACTOR and the token channel it arrived on, beside confirmedByHuman",
    cleanNoteRaw.status === 0 && cleanNote?.actor?.kind === "owner" && cleanNote.actor.via === "bearer"
      && cleanNote.actor.suspect === undefined && cleanNote.confirmedByHuman === false,
    cleanNoteRaw.stdout.toString().trim().slice(0, 300));
  const cleanOutcome = ((await (await get("/api/lane-outcomes?limit=50")).json()) as
    { outcomes: { branch: string | null; disposition: string; landedBy?: { kind?: string; via?: string } }[] })
    .outcomes.find((o) => o.disposition === "landed" && o.branch === lnClean.branch);
  check("the outcome row carries the same actor as landedBy — the LANE-side copy of the note's fact",
    cleanOutcome?.landedBy?.kind === "owner" && cleanOutcome.landedBy.via === "bearer",
    JSON.stringify(cleanOutcome ?? null));
  const landActorRows = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
    .flatMap((line) => { try { return [JSON.parse(line) as { event?: string; detail?: string }]; } catch { return []; } })
    .filter((r) => r.event === "land_actor");
  check("recordLand books a land_actor trail row naming the same actor",
    landActorRows.some((r) => (r.detail ?? "").includes(lnClean.branch) && (r.detail ?? "").includes("owner via=bearer")),
    JSON.stringify(landActorRows.slice(-3)));

  // the UNTRACKED twin of the dirty-holder refusal (2026-08-05): a file the lane ADDS that lies
  // untracked in the primary used to pass this guard (it filtered ?? out) and die at the very end
  // — ff-only's raw stderr, after the full verify spend. Now it is the same curated refusal, up
  // front. The unrelated untracked file proves the doctrine survives: only a NAME COLLISION
  // blocks, plain dirt in the holder never does.
  const lnU = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
  await Bun.write(`${lnU.cwd}/untracked-collide.txt`, "lane adds this\n");
  spawnSync("git", ["-C", lnU.cwd, "add", "untracked-collide.txt"]);
  spawnSync("git", ["-C", lnU.cwd, "commit", "-qm", "untracked collide work"]);
  await Bun.write(`${REPO}/untracked-collide.txt`, "the holder's uncommitted twin\n"); // untracked there
  await Bun.write(`${REPO}/unrelated-untracked.txt`, "must not block\n");
  await setMergeMode("blocked"); // agent, if wrongly consulted, would block — it must not be
  await settleForMerge(lnU.slot);
  const uRes = (await (await post(`/api/slots/${lnU.slot}/merge`, {})).json()) as { status?: string; detail?: string };
  check("a holder-untracked file the lane ADDS blocks the land up front, curated (not raw ff stderr)",
    uRes.status === "blocked" && (uRes.detail ?? "").includes("main checkout holds uncommitted changes")
    && (uRes.detail ?? "").includes("untracked-collide.txt"), JSON.stringify(uRes));
  rmSync(`${REPO}/untracked-collide.txt`, { force: true });
  await settleForMerge(lnU.slot);
  await post(`/api/slots/${lnU.slot}/merge`, {});
  const vU = await waitMerge(lnU.slot);
  check("with the twin gone the same lane lands — the unrelated untracked file never blocked",
    vU.gone && exists(`${REPO}/unrelated-untracked.txt`), JSON.stringify(vU));
  rmSync(`${REPO}/unrelated-untracked.txt`, { force: true });

  // a correct rebase answered in PROSE must not be thrown away: git verification is the
  // authority, the agent's JSON is only narrative (seen live — injection-distracted agent
  // rebased perfectly, then narrated instead of answering the contract). Conflict setup so
  // the agent actually runs.
  const lnP = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnP.cwd}/code.txt`, "root\nprose-lane\n");
  spawnSync("git", ["-C", lnP.cwd, "commit", "-aqm", "prose lane work"]);
  await Bun.write(`${REPO}/code.txt`, "root\nprose-main\n"); // same file+line → conflict
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "prose main work"]);
  await setMergeMode("prose");
  await settleForMerge(lnP.slot);
  await post(`/api/slots/${lnP.slot}/merge`, {});
  const vP = await waitMerge(lnP.slot);
  check("off-contract agent answer over a git-verified rebase → resolved (paused for review)",
    !vP.gone && vP.last?.status === "resolved", JSON.stringify(vP.last));
  await settleForMerge(lnP.slot);
  check("prose-resolved lane confirms + lands",
    ((await (await post(`/api/slots/${lnP.slot}/merge`, { confirm: true })).json()) as { landed?: boolean }).landed === true);
  check("prose-merged lane's commit reached main",
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-3"]).stdout.toString().includes("prose lane work"));
  // …and the SAME land records the off-contract answer AS off-contract. This is the half the
  // ledger exists for: git verified the rebase and the land is correct, so every other field on
  // this note reads like the clean case above — only `status: "unparseable"` says the model missed
  // its own JSON contract. Folding that into "blocked" (it resolved nothing) or into "rebased"
  // (git says it did) would erase the one measurement of the MODEL on a note that measures git.
  const proseRuns = landNoteRuns("main"); // the ff just made this lane's tip the integration tip
  check("an off-contract resolver answer is counted AS unparseable on the land note, not folded into blocked",
    (proseRuns ?? []).length === 1 && proseRuns?.[0]?.worker === "merge"
      && proseRuns[0].status === "unparseable" && proseRuns[0].model === MODEL_DEFAULTS.mergeExec.id
      && proseRuns[0].conflictedFiles === 1,
    JSON.stringify(proseRuns ?? null));
  check("the prose land's outcome row counts the same unparseable run",
    ((await outcomeRuns(lnP.branch)) ?? []).some((r) => r.status === "unparseable" && r.worker === "merge"),
    JSON.stringify(await outcomeRuns(lnP.branch)));

  // Main identity and candidate identity are distinct at confirm. This fixture deliberately moves
  // a CONTEXT line in the SAME file, within patch-id's three context lines: the replay is clean and
  // the lane hunk byte-identical, but patch-id changes. The server-observed replay-tip SHA — not a
  // cross-context patch-id comparison — is therefore the second guard's authority.
  await Bun.write(`${REPO}/code.txt`, "a\nb\nc\nTARGET\ne\n");
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "context replay fixture base"]);
  const lnStale = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
  await Bun.write(`${lnStale.cwd}/code.txt`, "a\nb\nc\nCHANGED\ne\n");
  spawnSync("git", ["-C", lnStale.cwd, "commit", "-aqm", "stale lane work"]);
  await Bun.write(`${REPO}/code.txt`, "a\nb\nc\nMAIN-SIDE\ne\n"); // TARGET conflict → agent resolves to CHANGED
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "stale main work"]);
  await setMergeMode("do");
  await settleForMerge(lnStale.slot);
  await post(`/api/slots/${lnStale.slot}/merge`, {});
  const vSt = await waitMerge(lnStale.slot);
  check("ACP-03 repair setup: same-file lane hunk is resolved + verified before context movement",
    !vSt.gone && vSt.last?.status === "resolved" && vSt.last.verify?.ok === true
      && /^[0-9a-f]{40,64}$/.test(vSt.last.diffHash ?? ""), JSON.stringify(vSt.last));
  // `b` is two lines above the reviewed TARGET/CHANGED hunk: within patch-id context, outside the
  // changed line. Git replays this conflict-free, but stable patch-id changes with the context.
  await Bun.write(`${REPO}/code.txt`, "a\nb-MOVED\nc\nMAIN-SIDE\ne\n");
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "main moved patch context after resolution"]);
  const replayMainBefore = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  const staleR = await post(`/api/slots/${lnStale.slot}/merge`, { confirm: true });
  const staleJ = (await staleR.json()) as
    { status?: string; landed?: boolean; detail?: string };
  check("ACP-03 repair: same-file context movement replays conflict-free and confirm lands",
    staleR.ok && staleJ.status === "merged" && staleJ.landed === true,
    `${staleR.status} ${JSON.stringify(staleJ)}`);
  check("ACP-03 repair: replayed land carries the byte-identical lane hunk plus moved context",
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().includes("stale lane work")
      && spawnSync("git", ["-C", REPO, "show", "HEAD:code.txt"]).stdout.toString() === "a\nb-MOVED\nc\nCHANGED\ne\n",
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().trim());
  const replayMainAfter = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  const replayDiff = spawnSync("git", ["-C", REPO, "diff", "--binary", `${replayMainBefore}...${replayMainAfter}`, "--"]);
  const replayPatch = spawnSync("git", ["-C", REPO, "patch-id", "--stable"], { input: replayDiff.stdout });
  const replayDiffHash = replayPatch.stdout.toString().trim().split(/\s+/)[0] ?? "";
  check("ACP-03 repair probe bites: same lane hunk has a different patch-id after nearby context moved",
    /^[0-9a-f]{40,64}$/.test(replayDiffHash) && replayDiffHash !== vSt.last?.diffHash,
    JSON.stringify({ reviewed: vSt.last?.diffHash, replayed: replayDiffHash }));
  const contextNoteRaw = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", "main"]);
  let contextNote: { verify?: { mainSha?: string; stale?: true } } | null = null;
  try { contextNote = JSON.parse(contextNoteRaw.stdout.toString()) as { verify?: { mainSha?: string; stale?: true } }; } catch { /* asserted below */ }
  check("ACP-03 repair: replayed confirm marks the pre-move verify stale in provenance",
    contextNoteRaw.status === 0 && contextNote?.verify?.stale === true
      && contextNote.verify.mainSha === vSt.last?.verify?.mainSha,
    contextNoteRaw.stdout.toString().trim());

  // Same-line main movement passes the candidate pre-check, then the controlled replay conflicts
  // and falls back to ⏫ exactly as before. The lane is left clean and unchanged.
  const lnReconf = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
  await Bun.write(`${lnReconf.cwd}/code.txt`, "root\nrc-lane\n");
  spawnSync("git", ["-C", lnReconf.cwd, "commit", "-aqm", "reconf lane work"]);
  await Bun.write(`${REPO}/code.txt`, "root\nrc-main\n"); // conflict → agent resolves
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "reconf main work"]);
  await settleForMerge(lnReconf.slot);
  await post(`/api/slots/${lnReconf.slot}/merge`, {});
  const vRc = await waitMerge(lnReconf.slot);
  check("reconf lane resolved + paused", !vRc.gone && vRc.last?.status === "resolved", JSON.stringify(vRc.last));
  await Bun.write(`${REPO}/code.txt`, "root\nrc-main2\n"); // main re-touches the SAME line before confirm
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "reconf main re-touch"]);
  const rcR = await post(`/api/slots/${lnReconf.slot}/merge`, { confirm: true });
  const rcJ = (await rcR.json()) as
    { status?: string; detail?: string };
  check("confirm-land falls back to ⏫ when moved main re-conflicts",
    rcJ.status === "blocked" && (rcJ.detail ?? "").includes("re-run"),
    `${rcR.status} ${JSON.stringify(rcJ)}`);
  check("re-conflicting confirm leaves the lane intact (no half-rebase, no git op stuck)",
    exists(lnReconf.cwd)
    && spawnSync("git", ["-C", lnReconf.cwd, "status", "--porcelain"]).stdout.toString().trim() === "",
    spawnSync("git", ["-C", lnReconf.cwd, "status", "--porcelain"]).stdout.toString());
  await post(`/api/slots/${lnReconf.slot}/kill`, {});
  await post(`/api/slots/${lnStale.slot}/kill`, {}); // free the slot for the orphan tests below

  // ⏸ has to survive a RE-RUN. The pause-for-review guard keys on main still being an ancestor of
  // the lane branch, so it lapses the moment main moves on — by design, because the stored verdict
  // is then a stale statement about a rebase. But the agent's resolutions are not stale: they are
  // committed in this lane and still unreviewed, and because they were resolved once already the
  // fresh run's pre-pass replays them onto the new main with NO conflict. That put them on the
  // clean auto-land path, which landed conflict resolutions no human had ever seen. M3's "the
  // conflict path always stops" must hold across the re-run, not just within one run.
  const lnFt = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnFt.cwd}/code.txt`, "root\nft-lane\n");
  spawnSync("git", ["-C", lnFt.cwd, "commit", "-aqm", "fallthrough lane work"]);
  await Bun.write(`${REPO}/code.txt`, "root\nft-main\n"); // same line → conflict → the agent resolves
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "fallthrough main work"]);
  await setMergeMode("do");
  await settleForMerge(lnFt.slot);
  await post(`/api/slots/${lnFt.slot}/merge`, {});
  const vFt1 = await waitMerge(lnFt.slot);
  check("(setup) fall-through lane's conflict is agent-resolved and paused for review",
    vFt1.last?.status === "resolved" && (vFt1.last.conflicted ?? []).includes("code.txt"), JSON.stringify(vFt1.last));
  // the half that never changed: while main is STILL an ancestor, a re-run is refused outright
  await settleForMerge(lnFt.slot);
  const ftGuard = (await (await post(`/api/slots/${lnFt.slot}/merge`, {})).json()) as { status?: string; detail?: string; running?: boolean };
  // The REFUSAL half of the ⏸ pair. It is keyed on the verdict HOLDING a resolution (`conflicted`
  // set — vFt1 above), not on the word "resolved"; the re-runnable half is the wait-out block in
  // section (C3). `running` must stay absent: a refusal that also started a job would land the
  // unreviewed resolution while telling the owner it had refused.
  check("⏸ a re-run is refused while the resolution is still rebased onto main (guard unchanged)",
    ftGuard.status === "resolved" && (ftGuard.detail ?? "").includes("review")
    && ftGuard.running !== true, JSON.stringify(ftGuard));
  // main moves on an UNRELATED file → the guard lapses and the resolution replays with no conflict
  await Bun.write(`${REPO}/ft-moved.txt`, "moved\n");
  spawnSync("git", ["-C", REPO, "add", "ft-moved.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "ft main moved after resolution"]);
  // "blocked": if the re-run consulted the agent at all the verdict would be blocked, not resolved
  // — so this also proves the stop comes from the CARRIED resolution, not from a fresh conflict.
  await setMergeMode("blocked");
  await settleForMerge(lnFt.slot);
  await post(`/api/slots/${lnFt.slot}/merge`, {});
  const vFt2 = await waitMerge(lnFt.slot);
  check("re-run after main moved STOPS for review instead of auto-landing the carried resolution",
    !vFt2.gone && vFt2.last?.status === "resolved" && vFt2.last.landed === false && exists(lnFt.cwd),
    JSON.stringify(vFt2.last));
  check("the stop names the carried resolution as its reason (no conflict occurred on this run)",
    (vFt2.last?.conflicted ?? []).includes("code.txt") && (vFt2.last?.detail ?? "").includes("unreviewed"),
    JSON.stringify(vFt2.last?.detail));
  const ftLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
  check("the unreviewed resolution has NOT reached main", !ftLog.includes("fallthrough lane work"), ftLog.trim());
  // the stop is a pause, never a block: the owner reviews and lands it deliberately
  await settleForMerge(lnFt.slot);
  const ftConf = (await (await post(`/api/slots/${lnFt.slot}/merge`, { confirm: true })).json()) as
    { status?: string; landed?: boolean };
  check("the owner can still confirm-land the carried resolution after reviewing it",
    ftConf.status === "merged" && ftConf.landed === true, JSON.stringify(ftConf));
  check("after the owner's confirm the carried resolution IS on main",
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().includes("fallthrough lane work"),
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().trim());

  // ⏸ has to survive a KILL + REATTACH too (2026-08-05). The record describes commits on the
  // BRANCH, and the branch outlives the slot — but the verdict was slot-keyed: openSlot dropped
  // it on every open (reattach included) and the boot restore drops it for slots without a
  // worktree. Kill → reattach → ⏫ then found no pending verdict, carried nothing, and the clean
  // auto-land path landed the agent's resolutions unreviewed — the deploy hole's kill-shaped
  // twin (that one is named in the boot-restore comment; this one had no check until now).
  const lnKr = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnKr.cwd}/code.txt`, "root\nkr-lane\n");
  spawnSync("git", ["-C", lnKr.cwd, "commit", "-aqm", "killreattach lane work"]);
  await Bun.write(`${REPO}/code.txt`, "root\nkr-main\n"); // same line → conflict → agent resolves
  spawnSync("git", ["-C", REPO, "commit", "-aqm", "killreattach main work"]);
  await setMergeMode("do");
  await settleForMerge(lnKr.slot);
  await post(`/api/slots/${lnKr.slot}/merge`, {});
  const vKr = await waitMerge(lnKr.slot);
  check("(setup) kill/reattach lane is agent-resolved and paused", vKr.last?.status === "resolved", JSON.stringify(vKr.last));
  const krPath = lnKr.cwd;
  await post(`/api/slots/${lnKr.slot}/kill`, {});
  const krAtt = (await (await post("/api/lanes", { repo: REPO, attach: krPath })).json()) as { slot?: number };
  check("(setup) the killed lane reattaches into a slot", typeof krAtt.slot === "number", JSON.stringify(krAtt));
  const krSlot = krAtt.slot as number;
  const krPend = ((await (await get("/api/sessions")).json()) as { slots: { id: number; mergePending?: boolean }[] })
    .slots.find((s) => s.id === krSlot);
  check("⏸ survives kill + reattach — the reattached lane still wears the pause",
    krPend?.mergePending === true, JSON.stringify(krPend ?? null));
  await setMergeMode("blocked"); // if the re-run consulted the agent, the verdict would be blocked
  await settleForMerge(krSlot);
  const krRe = (await (await post(`/api/slots/${krSlot}/merge`, {})).json()) as { status?: string; detail?: string };
  check("⏸ a re-run after reattach refuses instead of auto-landing the unreviewed resolution",
    krRe.status === "resolved" && (krRe.detail ?? "").includes("review"), JSON.stringify(krRe));
  check("the unreviewed resolution has NOT reached main through the reattach hole",
    !spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().includes("killreattach lane work"),
    spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().trim());
  await settleForMerge(krSlot);
  const krConf = (await (await post(`/api/slots/${krSlot}/merge`, { confirm: true })).json()) as
    { status?: string; landed?: boolean };
  check("the reattached lane confirm-lands after review (the park never wedges the land)",
    krConf.status === "merged" && krConf.landed === true, JSON.stringify(krConf));

  // …and the other direction: a ⏸ must not outlive the branch it describes. landLane deletes the
  // branch-keyed park, but killSlot runs milliseconds later and parkMergeVerdict lifts whatever
  // slot-keyed verdict is still in mergeLast straight back INTO that park — and a confirm-land is
  // exactly the shape that still holds one. Both lands just above are that shape (ft never let go
  // of its verdict; kr's came back out of the park at reattach), and both left a phantom entry
  // behind: a review posten pointing at a branch whose worktree is gone. Asserting the STATE FILE
  // rather than an endpoint is deliberate — mergeParked has no route, and the file is the only
  // thing the boot restore reads, so an absence here is also the "not after a restart" half.
  // The complement of the kill+reattach checks above: those two go red if the park is dropped,
  // this one goes red if it is kept too long.
  await Bun.sleep(600); // saveState writes through a promise chain — let it settle before reading
  const parkedAfterLand = Object.keys(((await Bun.file(`${ROOT}/fleet.json`).json()) as
    { mergeParked?: Record<string, unknown> }).mergeParked ?? {});
  check("a LANDED branch leaves no parked ⏸ behind — not in memory, and not in the file a restart reads",
    !parkedAfterLand.includes(lnKr.branch) && !parkedAfterLand.includes(lnFt.branch),
    JSON.stringify({ parked: parkedAfterLand, kr: lnKr.branch, ft: lnFt.branch }));

  // --- V1: deterministic verify in the merge verdict (design note §3). The server runs
  // FLEET_VERIFY_CMD (here $DIR/fakeverify — a git-grep for a VERIFYBAD sabotage marker)
  // against the REBASED tree, before any land, and records verify:{cmd,ok,out,at,mainSha}.
  // Two CLEAN-rebase lanes (own file, no conflict → the server's script path, agent never
  // consulted) exercise the pass and fail gates. mergemode stays "blocked" throughout: if
  // the agent were wrongly spawned the lane would be kept, so a land here also proves the
  // clean path ran. ---
  await setMergeMode("blocked");

  // (B first) clean rebase whose tree PASSES verify → lands as today. Run BEFORE the fail
  // case: the fail case's owner-confirm-land (below) commits the VERIFYBAD marker onto main,
  // which every later clean lane would then inherit — so the passing case must land first,
  // against a still-clean main.
  const lnVp = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnVp.cwd}/verify-pass.txt`, "clean lane work, VERIFYSLOWPASS for event subscription\n");
  spawnSync("git", ["-C", lnVp.cwd, "add", "verify-pass.txt"]);
  spawnSync("git", ["-C", lnVp.cwd, "commit", "-qm", "verify-pass lane work"]);
  await Bun.write(`${REPO}/vp-main.txt`, "main side\n"); // different file → clean rebase, no agent
  spawnSync("git", ["-C", REPO, "add", "vp-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "vp main work"]);
  await settleForMerge(lnVp.slot);
  await post(`/api/slots/${lnVp.slot}/merge`, {});
  const landedSubR = await selfMergeWatch(receiverBToken, lnVp.slot);
  const landedSub = (await landedSubR.json()) as { watch?: MergeWatchRow; error?: string };
  const vVp = await waitMerge(lnVp.slot);
  const landedEvent = landedSub.watch ? await waitMergeEvent(landedSub.watch.id) : undefined;
  const landedText = (await plogRead()).find((p) => p.slot === receiverB
    && p.text.includes(`[event ${landedEvent?.id}]`))?.text ?? "";
  check("V1: clean rebase that passes verify lands (verify green never blocks a clean land)", vVp.gone, JSON.stringify(vVp));
  check("merge event: landed result survives target teardown and is distinct from verify-red/review",
    landedSubR.ok && landedEvent?.payload.status === "merged" && landedEvent.payload.landed === true
      && landedEvent.payload.verify?.ok === true && landedText.includes("landed=YES")
      && !landedText.includes("Awaiting your review"),
    JSON.stringify({ event: landedEvent, text: landedText }));
  const vpOne = landedAsOne(REPO, "main");
  check("V1: passing verify lane's commit reached main",
    vpOne.ok && vpOne.subjects.includes("verify-pass lane work"), JSON.stringify(vpOne));
  spawnSync("git", ["-C", REPO, "rm", "-q", "verify-pass.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "cleanup: drop delayed verify fixture from main"]);

  // (A) clean rebase whose tree FAILS verify → the auto-land is downgraded to a stop-and-
  // review "resolved" verdict (verify.ok:false), NOT landed — broken code never auto-lands.
  const lnVf = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnVf.cwd}/verify-fail.txt`, "lane work with a VERIFYBAD marker\n"); // marker survives the rebase
  spawnSync("git", ["-C", lnVf.cwd, "add", "verify-fail.txt"]);
  spawnSync("git", ["-C", lnVf.cwd, "commit", "-qm", "verify-fail lane work"]);
  await Bun.write(`${REPO}/vf-main.txt`, "main side\n"); // different file → clean rebase, no agent
  spawnSync("git", ["-C", REPO, "add", "vf-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "vf main work"]);
  await settleForMerge(lnVf.slot);
  await post(`/api/slots/${lnVf.slot}/merge`, {});
  const vVf = await waitMerge(lnVf.slot);
  check("V1: clean rebase that fails verify does NOT auto-land (downgraded to resolved)",
    !vVf.gone && vVf.last?.status === "resolved" && vVf.last?.landed === false && exists(lnVf.cwd), JSON.stringify(vVf.last));
  check("V1: the verdict carries verify.ok:false with the failing command's output tail",
    vVf.last?.verify?.ok === false && vVf.last.verify.cmd.endsWith("fakeverify")
      && vVf.last.verify.out.includes("VERIFYBAD") && typeof vVf.last.verify.mainSha === "string" && /^[0-9a-f]{40,64}$/.test(vVf.last.verify.mainSha),
    JSON.stringify(vVf.last?.verify));
  const verdictRows = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
    .flatMap((line) => { try { return [JSON.parse(line) as { event?: string; detail?: string;
      verifyOk?: boolean | null; stopKind?: string | null }]; } catch { return []; } })
    .filter((row) => row.event === "merge_verdict");
  const redLedger = verdictRows.findLast((row) => row.detail === lnVf.branch);
  check("land-ledger mutation: clean rebase plus red fake verify writes verifyOk:false and stopKind:red at the verdict site",
    redLedger?.verifyOk === false && redLedger.stopKind === "red", JSON.stringify(redLedger));
  check("land-ledger mutation: every merge verdict has explicit tri-state verifyOk and stopKind vocabulary",
    verdictRows.length > 0 && verdictRows.every((row) =>
      Object.hasOwn(row, "verifyOk") && [true, false, null].includes(row.verifyOk ?? null)
      && Object.hasOwn(row, "stopKind") && ["conflict", "red", "unmeasured", "review", null].includes(row.stopKind ?? null)),
    JSON.stringify(verdictRows.filter((row) => !Object.hasOwn(row, "verifyOk") || !Object.hasOwn(row, "stopKind")).slice(-3)));
  check("ACP-03 Q1: the real merge verdict binds mainSha + candidateSha + stable diffHash",
    /^[0-9a-f]{40,64}$/.test(vVf.last?.mainSha ?? "")
      && /^[0-9a-f]{40,64}$/.test(vVf.last?.candidateSha ?? "")
      && /^[0-9a-f]{40,64}$/.test(vVf.last?.diffHash ?? "")
      && vVf.last?.mainSha === vVf.last?.verify?.mainSha,
    JSON.stringify(vVf.last));
  const vfPolicyFacts = projectPromotionPolicyFacts(vVf.last ?? {}, {
    mainSha: vVf.last?.mainSha ?? "", candidateSha: vVf.last?.candidateSha ?? "",
    diffHash: vVf.last?.diffHash ?? "",
  });
  check("ACP-03 policy sensor: identity/verify freshness and risk facts are read-only inputs, not eligibility",
    vfPolicyFacts.candidateFreshness === "fresh" && vfPolicyFacts.verifyFreshness === "fresh"
      && vfPolicyFacts.riskClasses.includes("verify-failed")
      && vfPolicyFacts.conflicts.length === 0 && vfPolicyFacts.repairRounds === 0
      && !("eligible" in vfPolicyFacts),
    JSON.stringify(vfPolicyFacts));
  const movedMainFacts = projectPromotionPolicyFacts(vVf.last ?? {}, {
    mainSha: "f".repeat(40), candidateSha: vVf.last?.candidateSha ?? "",
    diffHash: vVf.last?.diffHash ?? "",
  });
  check("ACP-03 policy sensor: unrelated main movement keeps candidate fresh but makes verify stale",
    movedMainFacts.candidateFreshness === "fresh" && movedMainFacts.verifyFreshness === "stale",
    JSON.stringify(movedMainFacts));
  check("merge event restart fixture: pause transport before minting the persisted red outcome",
    (await post("/api/autos/switch", { on: false })).ok);
  const redSubR = await selfMergeWatch(receiverAToken, lnVf.slot);
  const redSub = (await redSubR.json()) as { watch?: MergeWatchRow; error?: string };
  const redPending = redSub.watch ? await waitMergeEvent(redSub.watch.id, false) : undefined;
  check("merge event: verify-red mints a pending resolved/landed:false event while transport is paused",
    redSubR.ok && redPending?.status === "pending" && redPending.payload.status === "resolved"
      && redPending.payload.landed === false && redPending.payload.verify?.ok === false,
    JSON.stringify(redPending));
  await restartSrv();
  const redAfterRestart = redSub.watch
    ? (await mergeEvents()).filter((e) => e.watchId === redSub.watch?.id) : [];
  check("merge event: restart AFTER mint but before delivery loses and duplicates nothing",
    redAfterRestart.length === 1 && redAfterRestart[0].status === "pending",
    JSON.stringify(redAfterRestart));
  check("merge event restart fixture: release transport after boot", (await post("/api/autos/switch", { on: true })).ok);
  const redDelivered = redSub.watch ? await waitMergeEvent(redSub.watch.id) : undefined;
  const redText = (await plogRead()).filter((p) => p.slot === receiverA
    && p.text.includes(`[event ${redDelivered?.id}]`));
  check("merge event: verify-red delivers once after restart and is explicit review/NOT landed text",
    redDelivered?.status === "delivered" && redDelivered.payload.verify?.ok === false
      && redText.length === 1 && redText[0].text.includes("verify RED")
      && redText[0].text.includes("Awaiting your review") && redText[0].text.includes("landed=NO"),
    JSON.stringify({ event: redDelivered, texts: redText.map((p) => p.text) }));
  const vfPreLand = spawnSync("git", ["-C", REPO, "log", "--oneline", "-3"]).stdout.toString();
  check("V1: verify-failed lane's commit has NOT reached main",
    !vfPreLand.includes("verify-fail lane work"), vfPreLand.trim());

  // ACP-03 Q2: the verdict reviewed one exact candidate. A later lane commit changes both the
  // tip and canonical diff, so confirm must bite with 409 before markLandIntent/main/note.
  await Bun.write(`${lnVf.cwd}/candidate-after-review.txt`, "this commit was not reviewed\n");
  spawnSync("git", ["-C", lnVf.cwd, "add", "candidate-after-review.txt"]);
  let staleCommit = false;
  for (let i = 0; i < 20 && !staleCommit; i++) {
    staleCommit = spawnSync("git", ["-C", lnVf.cwd, "commit", "-qm", "candidate changed after review"]).status === 0;
    if (!staleCommit) await Bun.sleep(150);
  }
  check("ACP-03 Q2 setup: the post-verdict commit exists (the stale guard is measuring a real change)",
    staleCommit, spawnSync("git", ["-C", lnVf.cwd, "status", "--porcelain"]).stdout.toString().trim());
  const staleTip = spawnSync("git", ["-C", lnVf.cwd, "rev-parse", "HEAD"]).stdout.toString().trim();
  const staleMainBefore = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  const staleNoteBefore = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", staleTip]).status;
  await settleForMerge(lnVf.slot);
  const staleConfirmR = await post(`/api/slots/${lnVf.slot}/merge`, { confirm: true });
  const staleConfirm = (await staleConfirmR.json()) as { status?: string; landed?: boolean; detail?: string };
  const staleMainAfter = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  const staleNoteAfter = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", staleTip]).status;
  check("ACP-03 Q2: post-verdict candidate change makes confirm return 409 stale",
    staleConfirmR.status === 409 && staleConfirm.status === "stale" && staleConfirm.landed === false,
    `${staleConfirmR.status} ${JSON.stringify(staleConfirm)}`);
  check("ACP-03 Q2: stale refusal leaves main byte-for-byte at the pre-confirm SHA",
    staleMainBefore === staleMainAfter,
    JSON.stringify({ before: staleMainBefore, after: staleMainAfter }));
  check("ACP-03 Q2: stale refusal writes no land note for the unreviewed candidate",
    staleNoteBefore !== 0 && staleNoteAfter !== 0,
    JSON.stringify({ candidate: staleTip, noteBeforeExit: staleNoteBefore, noteAfterExit: staleNoteAfter }));
  await post(`/api/slots/${lnVf.slot}/kill`, {});
  await post("/api/worktrees/discard", { repo: REPO, path: lnVf.cwd, branch: lnVf.branch });

  // ACP-03 Q3 counter-probe: the same red-verify review flow, with no commit after the verdict.
  // Until 578e8975 this confirm-landed on "owner latitude"; now the owner arm holds the MAIN arm's
  // bar — a recorded verify that is not green never lands — so the unchanged red candidate is
  // refused, main does not move, and the lane is discarded instead of scrubbed out of main.
  const lnVfresh = (await (await post("/api/lanes", { repo: REPO })).json()) as
    { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnVfresh.cwd}/verify-fresh-confirm.txt`, "lane work with a VERIFYBAD marker\n");
  spawnSync("git", ["-C", lnVfresh.cwd, "add", "verify-fresh-confirm.txt"]);
  let freshCommit = false;
  for (let i = 0; i < 20 && !freshCommit; i++) {
    freshCommit = spawnSync("git", ["-C", lnVfresh.cwd, "commit", "-qm", "fresh candidate confirm lane work"]).status === 0;
    if (!freshCommit) await Bun.sleep(150);
  }
  check("ACP-03 Q3 setup: unchanged-candidate fixture commit exists",
    freshCommit, spawnSync("git", ["-C", lnVfresh.cwd, "status", "--porcelain"]).stdout.toString().trim());
  await Bun.write(`${REPO}/vf-fresh-main.txt`, "main side\n");
  spawnSync("git", ["-C", REPO, "add", "vf-fresh-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "fresh candidate main work"]);
  await settleForMerge(lnVfresh.slot);
  await post(`/api/slots/${lnVfresh.slot}/merge`, {});
  const vFresh = await waitMerge(lnVfresh.slot);
  check("ACP-03 Q3 setup: unchanged candidate has a reviewable identity-bound verdict",
    vFresh.last?.status === "resolved" && vFresh.last.verify?.ok === false
      && /^[0-9a-f]{40,64}$/.test(vFresh.last.candidateSha ?? ""), JSON.stringify(vFresh.last));
  const freshMainBefore = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  await settleForMerge(lnVfresh.slot);
  const freshConfirmR = await post(`/api/slots/${lnVfresh.slot}/merge`, { confirm: true });
  const freshConfirm = (await freshConfirmR.json()) as { status?: string; landed?: boolean;
    detail?: string; verify?: { ok?: boolean | null } };
  const freshMainAfter = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
  check("ACP-03 Q3 (578e8975): a confirm over a RED recorded verify is refused 409 with the verdict attached, and main does not move",
    freshConfirmR.status === 409 && freshConfirm.status === "resolved" && freshConfirm.landed === false
      && freshConfirm.verify?.ok === false && (freshConfirm.detail ?? "").includes("not green")
      && freshMainBefore === freshMainAfter,
    `${freshConfirmR.status} ${JSON.stringify({ freshConfirm, freshMainBefore, freshMainAfter })}`);
  await post(`/api/slots/${lnVfresh.slot}/kill`, {});
  await post("/api/worktrees/discard", { repo: REPO, path: lnVfresh.cwd, branch: lnVfresh.branch });

  // ACP-03 Q4: boot a genuinely persisted pre-identity row. Killing the scratch server before
  // editing its scratch fleet.json makes the fixture deterministic: no process can overwrite it.
  const lnLegacy = (await (await post("/api/lanes", { repo: REPO })).json()) as
    { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnLegacy.cwd}/legacy-verify.txt`, "lane work with a VERIFYBAD marker\n");
  spawnSync("git", ["-C", lnLegacy.cwd, "add", "legacy-verify.txt"]);
  let legacyCommit = false;
  for (let i = 0; i < 20 && !legacyCommit; i++) {
    legacyCommit = spawnSync("git", ["-C", lnLegacy.cwd, "commit", "-qm", "legacy verdict lane work"]).status === 0;
    if (!legacyCommit) await Bun.sleep(150);
  }
  check("ACP-03 Q4 setup: legacy fixture commit exists",
    legacyCommit, spawnSync("git", ["-C", lnLegacy.cwd, "status", "--porcelain"]).stdout.toString().trim());
  await Bun.write(`${REPO}/legacy-main.txt`, "main side\n");
  spawnSync("git", ["-C", REPO, "add", "legacy-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "legacy verdict main work"]);
  await settleForMerge(lnLegacy.slot);
  await post(`/api/slots/${lnLegacy.slot}/merge`, {});
  const legacyWritten = await waitMerge(lnLegacy.slot);
  check("ACP-03 Q4 setup: current server first wrote a complete verdict to downgrade into a legacy fixture",
    legacyWritten.last?.status === "resolved" && /^[0-9a-f]{40,64}$/.test(legacyWritten.last.diffHash ?? ""),
    JSON.stringify(legacyWritten.last));
  await stopSrv();
  const legacyState = (await Bun.file(`${ROOT}/fleet.json`).json()) as
    { merges?: Record<string, Record<string, unknown>> };
  const legacyRow = legacyState.merges?.[String(lnLegacy.slot)];
  check("ACP-03 Q4 setup: persisted MergeLast fixture exists before removing only its identity fields",
    legacyRow !== undefined, JSON.stringify(legacyState.merges ?? null));
  if (legacyRow) {
    delete legacyRow.mainSha;
    delete legacyRow.candidateSha;
    delete legacyRow.diffHash;
    // the VERIFYBAD marker is only how this fixture reaches a reviewable verdict; the escape hatch
    // under test is the IDENTITY one, so the recorded gate is made green (578e8975 refuses a red)
    const v = legacyRow.verify as { ok?: boolean | null } | undefined;
    if (v) v.ok = true;
  }
  await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(legacyState, null, 2));
  await restartSrv();
  const legacyRendered = await waitMerge(lnLegacy.slot);
  const legacyFacts = projectPromotionPolicyFacts(legacyRendered.last ?? {});
  check("ACP-03 Q4: legacy persisted row without identity deserializes and renders after restart",
    legacyRow !== undefined && legacyRendered.last?.status === "resolved"
      && legacyRendered.last.mainSha === undefined && legacyRendered.last.candidateSha === undefined
      && legacyRendered.last.diffHash === undefined,
    JSON.stringify({ fixture: legacyRow, rendered: legacyRendered.last }));
  check("ACP-03 Q4: the policy projection never calls an identity-less legacy row fresh",
    legacyFacts.candidate === null && legacyFacts.candidateFreshness === "unknown"
      && legacyFacts.verifyFreshness === "unknown",
    JSON.stringify(legacyFacts));
  const legacyConfirmR = await post(`/api/slots/${lnLegacy.slot}/merge`, { confirm: true });
  const legacyConfirm = (await legacyConfirmR.json()) as { status?: string; landed?: boolean };
  check("ACP-03 Q4: identity-UNKNOWN legacy row retains the git-gated owner confirm escape hatch",
    legacyConfirmR.ok && legacyConfirm.status === "merged" && legacyConfirm.landed === true,
    `${legacyConfirmR.status} ${JSON.stringify(legacyConfirm)}`);
  const legacyNoteRaw = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", "main"]);
  let legacyNote: { resolverDetail?: string } | null = null;
  try { legacyNote = JSON.parse(legacyNoteRaw.stdout.toString()) as { resolverDetail?: string }; } catch { /* asserted below */ }
  check("ACP-03 Q4: legacy confirm provenance records identity freshness as UNKNOWN",
    legacyNoteRaw.status === 0 && (legacyNote?.resolverDetail ?? "").includes("freshness was UNKNOWN"),
    legacyNoteRaw.stdout.toString().trim());
  spawnSync("git", ["-C", REPO, "rm", "-q", "legacy-verify.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "cleanup: drop legacy VERIFYBAD marker from main"]);

  // (C) clean rebase whose verify command DECLINES to verify the tree (server.ts VERIFY_SKIP_EXIT).
  // This is the hole the tri-state closes: the guard used to `exit 0`, which recorded ok:true and
  // auto-landed behind a gate that executed nothing — a foreign repo, or a fleet lane that moved
  // the file the guard tests for. A skip is now its own state (ok:null) and never auto-lands.
  // Two lanes, one per half of the contract: the reserved exit code, and the legacy marker line at
  // exit 0 (which a running-but-not-yet-kickstarted watchdog still emits). Neither is confirm-
  // landed: their markers must not reach main, so each is killed and discarded instead.
  for (const [marker, name, label] of [
    ["VERIFYSKIP42", "exit-42", "the reserved skip exit code"],
    ["VERIFYSKIPZERO", "legacy-marker", "the legacy 'verify skipped:' line at exit 0"],
  ] as const) {
    const lnVs = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnVs.cwd}/verify-skip-${name}.txt`, `lane work carrying a ${marker} marker\n`);
    spawnSync("git", ["-C", lnVs.cwd, "add", `verify-skip-${name}.txt`]);
    // retried + asserted: the server polls lane git state on a timer, and a poll holding
    // `index.lock` makes a one-shot commit fail — a lane with no marker committed would verify
    // GREEN and land, i.e. report the exact failure this case exists to catch, for the wrong reason
    let committed = false;
    for (let i = 0; i < 20 && !committed; i++) {
      committed = spawnSync("git", ["-C", lnVs.cwd, "commit", "-qm", `verify-skip ${name} lane work`]).status === 0;
      if (!committed) await Bun.sleep(150);
    }
    check(`V1 setup: the ${label} lane committed its marker (precondition for the skip below)`,
      committed, spawnSync("git", ["-C", lnVs.cwd, "status", "--porcelain"]).stdout.toString().trim());
    await Bun.write(`${REPO}/vs-main-${name}.txt`, "main side\n"); // different file → clean rebase, no agent
    spawnSync("git", ["-C", REPO, "add", `vs-main-${name}.txt`]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", `vs main work ${name}`]);
    await settleForMerge(lnVs.slot);
    await post(`/api/slots/${lnVs.slot}/merge`, {});
    const vVs = await waitMerge(lnVs.slot);
    check(`V1: a verify that skips itself via ${label} records ok:null — SKIPPED, never a pass`,
      vVs.last?.verify?.ok === null && vVs.last.verify.cmd.endsWith("fakeverify")
        && vVs.last.verify.out.includes("verify skipped:")
        && typeof vVs.last.verify.mainSha === "string" && /^[0-9a-f]{40,64}$/.test(vVs.last.verify.mainSha),
      JSON.stringify(vVs.last?.verify));
    check(`V1: a skipped verify (${label}) does NOT clean-auto-land (downgraded to resolved)`,
      !vVs.gone && vVs.last?.status === "resolved" && vVs.last?.landed === false && exists(lnVs.cwd),
      JSON.stringify(vVs.last));
    check(`V1: the skipped verdict (${label}) says SKIPPED, not failed and not verified`,
      (vVs.last?.detail ?? "").includes("SKIPPED"), JSON.stringify(vVs.last?.detail));
    const vsLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
    check(`V1: the skipped lane's commit (${label}) has NOT reached main`,
      !vsLog.includes(`verify-skip ${name} lane work`), vsLog.trim());
    // discard rather than land: the marker must never reach main (every later clean lane in this
    // suite would inherit it and skip too), and discard leaves no orphan behind either.
    await post(`/api/slots/${lnVs.slot}/kill`, {});
    await post("/api/worktrees/discard", { repo: REPO, path: lnVs.cwd, branch: lnVs.branch });
  }

  // (C2) clean rebase whose verify command WORKS and never answers — the server kills it at
  // FLEET_VERIFY_TIMEOUT_MS, the WORK budget. A timeout is a NON-answer, so it lands in ok:null
  // WITH `timedOut` — same never-land group as SKIPPED, different words. (The land that was
  // actually stopped on 2026-08-06 was killed while QUEUED, not while working; that shape is C3
  // below, and telling the two apart is the whole point of having two budgets.)
  // The four things asserted here are the four that could regress independently: the STATE
  // (ok:null + timedOut, and explicitly NOT false), the SAFETY (no auto-land, commit not on main),
  // the ACCOUNTING (`ms` present, `waitMs` summed from the acquire lines), and the RE-ARM — that
  // the 4s this run spent queueing was credited back to the work budget instead of eaten out of
  // it, which is the difference between a gate that gets its full budget and one that gets
  // whatever the machine leaves over.
  {
    const budget = Number(process.env.FLEET_VERIFY_TIMEOUT_MS ?? 0) || 0;
    const waitBudget = Number(process.env.FLEET_VERIFY_WAIT_MS ?? 0) || 0;
    check("V1 setup: the suite runs with a verify timeout small enough to be reachable (e2e-isolated.sh)",
      budget > 0 && budget <= 30_000, `FLEET_VERIFY_TIMEOUT_MS=${process.env.FLEET_VERIFY_TIMEOUT_MS ?? "(unset)"}`);
    // the two budgets must be DIFFERENT and the wait one smaller, or neither of the two blocks
    // below can tell which clock fired and both would pass on a server that only has one
    check("V1 setup: the wait budget is separately configured and below the work budget",
      waitBudget > 0 && waitBudget < budget,
      `FLEET_VERIFY_WAIT_MS=${process.env.FLEET_VERIFY_WAIT_MS ?? "(unset)"} vs FLEET_VERIFY_TIMEOUT_MS=${budget}`);
    const lnVt = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnVt.cwd}/verify-hang.txt`, "lane work carrying a VERIFYHANG marker\n");
    spawnSync("git", ["-C", lnVt.cwd, "add", "verify-hang.txt"]);
    // same retry as the skip cases: a server git poll holding index.lock makes a one-shot commit
    // fail, and a lane with no marker committed would verify GREEN and land — reporting this
    // check's own failure for the wrong reason
    let vtCommitted = false;
    for (let i = 0; i < 20 && !vtCommitted; i++) {
      vtCommitted = spawnSync("git", ["-C", lnVt.cwd, "commit", "-qm", "verify-hang lane work"]).status === 0;
      if (!vtCommitted) await Bun.sleep(150);
    }
    check("V1 setup: the hanging-verify lane committed its marker (precondition for the timeout below)",
      vtCommitted, spawnSync("git", ["-C", lnVt.cwd, "status", "--porcelain"]).stdout.toString().trim());
    await Bun.write(`${REPO}/vt-main.txt`, "main side\n"); // different file → clean rebase, no agent
    spawnSync("git", ["-C", REPO, "add", "vt-main.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "vt main work"]);
    await settleForMerge(lnVt.slot);
    await post(`/api/slots/${lnVt.slot}/merge`, {});
    // waitMerge's 60s ceiling comfortably covers this job: it blocks for the whole budget (8s)
    // before the server can even record a verdict
    const vVt = await waitMerge(lnVt.slot);
    const vt = vVt.last?.verify;
    check("V1: a verify KILLED by the timeout records ok:null + timedOut — a non-answer, not a failure",
      vt?.ok === null && vt?.timedOut === true, JSON.stringify(vt));
    check("V1: the timeout is NOT ok:false — it must never read as a reasoned no about the tree",
      vt?.ok !== false, JSON.stringify(vt?.ok));
    check("V1: the timed-out verdict says TIMED OUT in words, and does not blame the tree",
      (vVt.last?.detail ?? "").includes("TIMED OUT") && !(vVt.last?.detail ?? "").includes("verify failed"),
      JSON.stringify(vVt.last?.detail));
    check("V1: the retained output keeps what the gate managed to print AND names the timeout",
      (vt?.out ?? "").includes("ALL PASS") && /\[verify TIMED OUT after \d+ms/.test(vt?.out ?? ""),
      JSON.stringify((vt?.out ?? "").slice(-260)));
    // THE RE-ARM, and the reason this check is worth more than the state checks above it. The
    // stand-in reports 4s of queueing (3s + 0s + 1s) and then works until it is killed. Under one
    // wall-clock budget the kill lands at `budget`; with the wait charged to its own budget it
    // lands at `budget + 4s`, because the gate is owed its full work budget regardless of who else
    // was on the machine. A land that spent 255s of a 300s budget queueing — the 2026-08-06 shape
    // — got 45s of gate under the old arithmetic and calls that a verdict.
    // the 500ms of slack is timer granularity, not room for doubt: the two answers this separates
    // are `budget` and `budget + 4000`, and nothing lands in between
    check("V1: the work budget is RE-ARMED past the reported queueing (killed at budget + 4s, not at budget)",
      typeof vt?.ms === "number" && vt.ms >= budget + 3_500,
      JSON.stringify({ ms: vt?.ms, startedAt: vt?.startedAt, budget, expected: budget + 4_000 }));
    // THE SPLIT: the stand-in prints the same `[suite-lock] … acquired after Ns` lines e2e-stage.sh
    // prints in a real chain — three staged steps, 3s + 0s + 1s. A total duration alone would have
    // said nothing about the 2026-08-06 land; the point of the field is that the queueing is
    // separable from the work, and only summing the reports the waiter itself wrote can do that.
    // Every step here got in, so the total is EXACT and carries no `waitPartial` — the lower-bound
    // case (a step still queued when the run ended) is now a kill of its own and lives in C3.
    check("V1: waitMs sums the reported waits of the steps that got in (3+0+1), exactly, no lower bound",
      vt?.waitMs === 4_000 && vt?.waitPartial === undefined, JSON.stringify({ waitMs: vt?.waitMs, partial: vt?.waitPartial, ms: vt?.ms }));
    check("V1: the reserved note counts only the steps that blocked",
      /\[suite mutex: 4s of this \d+s run was spent waiting for [^\n]*, not verifying \(2 of 3 staged steps blocked\)\]/.test(vt?.out ?? ""),
      JSON.stringify((vt?.out ?? "").slice(-360)));
    check("V1: the verdict's own sentence carries the split, so the owner reads it without opening the output",
      /queued behind the suite mutex rather than verifying/.test(vVt.last?.detail ?? ""), JSON.stringify(vVt.last?.detail));
    check("V1: a signal-killed run records exitCode:null rather than inventing an exit status",
      vt?.exitCode === null, JSON.stringify(vt?.exitCode));
    // THE SAFETY INVARIANT: `verify` absent (unconfigured) is the only state that auto-lands.
    // A form change at the gate that quietly moved the timeout out of the never-land group would
    // open an unattended land behind a gate that measured nothing, and this is what catches it.
    check("V1: a timed-out verify does NOT auto-land (downgraded to resolved, lane kept)",
      !vVt.gone && vVt.last?.status === "resolved" && vVt.last?.landed === false && exists(lnVt.cwd),
      JSON.stringify(vVt.last));
    const vtLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
    check("V1: the timed-out lane's commit has NOT reached main",
      !vtLog.includes("verify-hang lane work"), vtLog.trim());
    // discarded, not landed: the marker would make every later clean lane in this suite hang too
    await post(`/api/slots/${lnVt.slot}/kill`, {});
    await post("/api/worktrees/discard", { repo: REPO, path: lnVt.cwd, branch: lnVt.branch });
  }

  // (C3) clean rebase whose verify command NEVER GETS TO START — it is still queued behind the
  // suite mutex when FLEET_VERIFY_WAIT_MS runs out. THIS is the 2026-08-06 verdict in its real
  // shape: a land stopped with `verify.ok:false` and "clean rebase, but verify failed" over an
  // output holding zero FAIL lines and one suite's ALL PASS, because ~255s of its 300s budget had
  // gone to queueing behind somebody else's ~8-minute run. As `ok:false` that reads as a reasoned
  // no about the tree, and the affected lane spent an afternoon looking for a defect of its own.
  // The distinction C2 cannot make and this block exists for: a timeout at least LOOKED at the
  // tree, a wait-out never did. They are separate flags, never both set, and neither is `false`.
  {
    const budget = Number(process.env.FLEET_VERIFY_TIMEOUT_MS ?? 0) || 0;
    const waitBudget = Number(process.env.FLEET_VERIFY_WAIT_MS ?? 0) || 0;
    const lnVw = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnVw.cwd}/verify-wait.txt`, "lane work carrying a VERIFYWAIT marker\n");
    spawnSync("git", ["-C", lnVw.cwd, "add", "verify-wait.txt"]);
    let vwCommitted = false;
    for (let i = 0; i < 20 && !vwCommitted; i++) {
      vwCommitted = spawnSync("git", ["-C", lnVw.cwd, "commit", "-qm", "verify-wait lane work"]).status === 0;
      if (!vwCommitted) await Bun.sleep(150);
    }
    check("V1 setup: the queued-verify lane committed its marker (precondition for the wait-out below)",
      vwCommitted, spawnSync("git", ["-C", lnVw.cwd, "status", "--porcelain"]).stdout.toString().trim());
    await Bun.write(`${REPO}/vw-main.txt`, "main side\n"); // different file → clean rebase, no agent
    spawnSync("git", ["-C", REPO, "add", "vw-main.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "vw main work"]);
    await settleForMerge(lnVw.slot);
    await post(`/api/slots/${lnVw.slot}/merge`, {});
    const vVw = await waitMerge(lnVw.slot);
    const vw = vVw.last?.verify;
    check("V1: a verify killed while QUEUED records ok:null + waitedOut — it never looked at the tree",
      vw?.ok === null && vw?.waitedOut === true, JSON.stringify(vw));
    check("V1: the two kills are never both set — a wait-out is not also a timeout",
      vw?.waitedOut === true && vw?.timedOut === undefined, JSON.stringify({ waitedOut: vw?.waitedOut, timedOut: vw?.timedOut }));
    check("V1: a wait-out is NOT ok:false — the exact misreading that cost a lane an afternoon",
      vw?.ok !== false, JSON.stringify(vw?.ok));
    // WHICH CLOCK FIRED, in wall-clock terms. The stand-in credits 1s of reported wait and then
    // queues forever, so the wait budget expires ~4s in — well before the 8s work budget could
    // have. Under a single budget this run would have died at 8s wearing the timeout's words.
    check("V1: it was the WAIT budget that ended the run, not the work budget",
      typeof vw?.ms === "number" && vw.ms >= waitBudget - 1_000 && vw.ms < budget,
      JSON.stringify({ ms: vw?.ms, waitBudget, workBudget: budget }));
    check("V1: the verdict says NEVER STARTED in words — not failed, not timed out, not about the tree",
      (vVw.last?.detail ?? "").includes("NEVER STARTED")
        && !(vVw.last?.detail ?? "").includes("verify failed")
        && !(vVw.last?.detail ?? "").includes("TIMED OUT"), JSON.stringify(vVw.last?.detail));
    check("V1: the retained output keeps what the chain managed to print AND names the wait-out",
      (vw?.out ?? "").includes("ALL PASS") && /\[verify NEVER STARTED — killed after \d+ms still queued/.test(vw?.out ?? ""),
      JSON.stringify((vw?.out ?? "").slice(-300)));
    // the LOWER-BOUND half of the wait accounting, which lives here now: the step that was still
    // queued at the kill never got to write its own acquire line, so its wait is known only to its
    // last heartbeat (1s reported + 4s heartbeat). Reporting 0s for it would be this whole change
    // telling the original lie again — `waitPartial`, and "at least" in the words.
    check("V1: waitMs counts the step still queued at the kill and marks the total a lower bound (1 +2)",
      vw?.waitMs === 3_000 && vw?.waitPartial === true, JSON.stringify({ waitMs: vw?.waitMs, partial: vw?.waitPartial, ms: vw?.ms }));
    check("V1: the reserved note marks the total a lower bound and names the still-queued step",
      /\[suite mutex: at least 3s of this \d+s run was spent waiting for [^\n]*, not verifying \(1 of 1 staged step blocked, and one more was still queued after 2s when the run ended\)\]/.test(vw?.out ?? ""),
      JSON.stringify((vw?.out ?? "").slice(-360)));
    check("V1: a signal-killed run records exitCode:null rather than inventing an exit status",
      vw?.exitCode === null, JSON.stringify(vw?.exitCode));
    // THE SAFETY INVARIANT, again on the new flag: `verify` absent (unconfigured) is the only state
    // that auto-lands. A wait-out that fell outside the never-land group would open an unattended
    // land behind a gate that had not merely failed to finish — it had never begun.
    check("V1: a wait-out does NOT auto-land (downgraded to resolved, lane kept)",
      !vVw.gone && vVw.last?.status === "resolved" && vVw.last?.landed === false && exists(lnVw.cwd),
      JSON.stringify(vVw.last));
    const vwLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
    check("V1: the wait-out lane's commit has NOT reached main",
      !vwLog.includes("verify-wait lane work"), vwLog.trim());
    // …and it must stay RE-RUNNABLE. This is the OTHER half of the ⏸ pair (the refusal half is the
    // fall-through block above, "a re-run is refused while the resolution is still rebased onto
    // main"): "resolved" is one word for four sachlagen, and this one holds NO agent resolution —
    // nothing was resolved here, nothing was even measured. The guard used to key on the word
    // alone, so a second ⏫ answered "conflict resolution awaits your review": a false statement
    // about this tree, and a refusal of the exact remedy this verdict's own text prescribes
    // ("Re-run the gate once the machine is free"). Measured live on 2026-08-17 and twice more on
    // 2026-08-19 — including on a RED gate, where it made the mandated flake proof (run the same
    // tree again) undrivable through the gate and left `{confirm:true}`, the path that skips the
    // measurement, as the only exit. Neither half of this pair proves anything alone: the refusal
    // half without this one is satisfied by the old word-keyed guard, and this half without the
    // refusal half is satisfied by deleting the guard.
    const vwMain = spawnSync("git", ["-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"]).stdout.toString().trim();
    const vwAnc = spawnSync("git", ["-C", REPO, "merge-base", "--is-ancestor", vwMain, lnVw.branch]);
    // the guard's own precondition, failing as ITSELF: once main is no longer an ancestor the guard
    // lapses for every verdict shape, and a re-run below would start for a reason that is not this
    // change. Then the check would read "re-runnable" while having measured nothing of the kind.
    check("V1 setup: main is still an ancestor of the waited-out lane — the ⏸ guard's own precondition",
      vwAnc.status === 0, `merge-base --is-ancestor ${vwMain} ${lnVw.branch} → exit ${vwAnc.status}`);
    check("V1 setup: the wait-out verdict holds NO agent resolution — no conflicted, no resolvedBy",
      (vVw.last?.conflicted ?? []).length === 0
        && (vVw.last as { resolvedBy?: string } | null)?.resolvedBy === undefined,
      JSON.stringify({ conflicted: vVw.last?.conflicted,
        resolvedBy: (vVw.last as { resolvedBy?: string } | null)?.resolvedBy }));
    await settleForMerge(lnVw.slot);
    const vwRerun = (await (await post(`/api/slots/${lnVw.slot}/merge`, {})).json()) as
      { running?: boolean; status?: string; detail?: string };
    check("⏸ a 'resolved' that holds NO resolution is RE-RUNNABLE — the gate starts instead of refusing",
      vwRerun.running === true && vwRerun.status === undefined
        && !(vwRerun.detail ?? "").includes("conflict resolution awaits"), JSON.stringify(vwRerun));
    const vVw2 = await waitMerge(lnVw.slot);
    // and it really MEASURED again rather than replaying the parked verdict: a fresh verify record
    // (the stand-in queues forever, so the second run waits out exactly as the first did)
    check("⏸ the re-run produced a NEW verify record, not a replay of the old verdict",
      vVw2.last?.verify?.waitedOut === true && typeof vVw2.last?.verify?.at === "number"
        && typeof vVw.last?.verify?.at === "number" && vVw2.last.verify.at > vVw.last.verify.at,
      JSON.stringify({ at1: vVw.last?.verify?.at, at2: vVw2.last?.verify?.at, ok: vVw2.last?.verify?.ok }));
    check("⏸ the re-run still did NOT auto-land — re-runnable is not a licence to land unmeasured",
      !vVw2.gone && vVw2.last?.status === "resolved" && vVw2.last?.landed === false
        && !spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString().includes("verify-wait lane work"),
      JSON.stringify(vVw2.last));
    // discarded, not landed: the marker would make every later clean lane in this suite queue too
    await post(`/api/slots/${lnVw.slot}/kill`, {});
    await post("/api/worktrees/discard", { repo: REPO, path: lnVw.cwd, branch: lnVw.branch });
  }

  // (C3b) THE MACHINE IS TAKEN BEFORE THE REBASE, so two lands of ONE server can never both be
  // rebased onto the same main. Until 2026-09-12 the hold began at the first GATE, ~200 lines and
  // an unbounded number of seconds after the pre-pass rebase, and a second land of the same server
  // was refused the lock INSTANTLY (`suiteLockHeld`, one hold per process) and then ran that whole
  // span beside the first. Both then rebased onto the same main, both declared a land, one won the
  // fast-forward and the other was refused it — `ff-lost` → re-rebase → RE-RUN THE WHOLE GATE.
  // That is ~107 s of work on the single suite this box has, plus its queue, bought twice for one
  // land, and it is measured rather than imagined: of the 546 land notes in this repo five carry
  // `ffRounds`, and THREE of those five had main moved under them by a land of this same server
  // (the 2026-09-12 pair c42c5a65 → af494028 among them).
  //
  // The assertion is deliberately NOT "the lock was taken" — that is a fact about a mkdir, and a
  // fixture can be satisfied by a hold that serializes nothing. It is the OUTCOME that only
  // serialization can produce: NEITHER land carries `ffRounds`, and the second one's note names
  // the first one's tip as its own base. Two lands that overlap cannot both get that, whichever of
  // them wins — the loser is refused the fast-forward BY DEFINITION (its base is no longer main)
  // and its note says so. So this is one check that fails from either side of the race.
  //
  // Read off the LAND NOTES and not off the merge row: a successful land tears its lane down, so
  // `/api/slots/:id/merge` is 400 by the time either verdict could be asked for — the note is the
  // durable artifact, and it is also the one the owner brief names.
  //
  // Three pieces of fixture do the work. A PRIVATE suite lock, because this suite's own server is
  // started inside e2e-stage.sh's hold (`FLEET_SUITE_LOCK_HELD_BY`) and a server that knows it is
  // inside somebody's hold takes nothing — against a lock dir of our own `inheritedSuiteHolder()`
  // is null and the take is real. The product's own TEST-ONLY ff latch, which parks a land one
  // step before its fast-forward, i.e. INSIDE the hold, for as long as this fixture wants. And a
  // 60 s wait budget, because the suite's own 5 s would expire while the second land queues and
  // turn this into a `waitedOut` measurement of something else.
  {
    const phLock = `${ROOT}/prehold-suite.lock`;
    const phLatch = `${ROOT}/prehold-ff.latch`;
    const phArm = (): void => {
      for (const f of [`${phLatch}.reached`, `${phLatch}.release`]) rmSync(f, { force: true });
      writeFileSync(phLatch, "armed\n", { mode: 0o600 });
    };
    const phParked = async (): Promise<boolean> => {
      for (let i = 0; i < 600; i++) {
        if (existsSync(`${phLatch}.reached`)) return true;
        await Bun.sleep(100);
      }
      return false;
    };
    const phMain = (): string =>
      spawnSync("git", ["-C", REPO, "rev-parse", "HEAD"]).stdout.toString().trim();
    type PhNote = { branch?: string; mainBefore?: string; mainAfter?: string; ffRounds?: number;
      waitRounds?: number; verify?: { ok?: boolean | null; mainSha?: string } };
    const phNote = (sha: string): PhNote | null => {
      const r = spawnSync("git", ["-C", REPO, "notes", "--ref=fleet/land", "show", sha]);
      if (r.status !== 0) return null;
      try { return JSON.parse(r.stdout.toString()) as PhNote; } catch { return null; }
    };
    // a clean lane with NO sabotage marker in it — fakeverify is green on such a tree, so both
    // lands take the clean auto-land path, which is the only one that reaches a fast-forward
    const phLane = async (name: string): Promise<{ slot: number; cwd: string; branch: string }> => {
      const ln = (await (await post("/api/lanes", { repo: REPO })).json()) as
        { slot: number; cwd: string; branch: string };
      await Bun.write(`${ln.cwd}/${name}.txt`, `clean lane work, no sabotage marker — ${name}\n`);
      spawnSync("git", ["-C", ln.cwd, "add", `${name}.txt`]);
      spawnSync("git", ["-C", ln.cwd, "commit", "-qm", `prehold ${name} lane work`]);
      return ln;
    };
    rmSync(phLock, { recursive: true, force: true });
    for (const f of [phLatch, `${phLatch}.reached`, `${phLatch}.release`]) rmSync(f, { force: true });
    await restartSrv({
      FLEET_SUITE_LOCK: phLock,
      FLEET_TEST_LAND_FF_LATCH: phLatch,
      FLEET_VERIFY_WAIT_MS: "60000",
      FLEET_VERIFY_TIMEOUT_MS: "60000",
    });
    const lnP1 = await phLane("preholdfirst");
    const lnP2 = await phLane("preholdsecond");
    const p1Base = spawnSync("git", ["-C", lnP1.cwd, "rev-parse", "HEAD~1"]).stdout.toString().trim();
    const p2Base = spawnSync("git", ["-C", lnP2.cwd, "rev-parse", "HEAD~1"]).stdout.toString().trim();
    const mainAtStart = phMain();
    // the premise of the whole race, failing as ITSELF: both lanes must fork from the SAME main.
    // If they did not, the second land would have nothing to be overtaken by and the check below
    // would read "serialized" having measured two independent lands.
    check("(C3b) setup: two clean lanes, both forked from the same main, both committed",
      p1Base === mainAtStart && p2Base === mainAtStart && p1Base !== "",
      JSON.stringify({ mainAtStart, p1Base, p2Base }));
    await settleForMerge(lnP1.slot);
    await settleForMerge(lnP2.slot);
    phArm();
    await post(`/api/slots/${lnP1.slot}/merge`, {});
    const p1Parked = await phParked();
    check("(C3b) setup: the first land is parked one step before its fast-forward, holding the machine",
      p1Parked, p1Parked ? "latch reached" : "the first land never reached the ff latch");
    // FIRED WHILE THE FIRST LAND STILL HOLDS THE MACHINE. Under the cut this must block before its
    // pre-pass rebase; without it, it rebases onto `mainAtStart` right here and the sleep below is
    // what gives it time to do so — so a hold that slid back behind the rebase fails this arm
    // rather than passing it by being fast.
    const p2Fired = await post(`/api/slots/${lnP2.slot}/merge`, {});
    await Bun.sleep(3_000);
    // …and only NOW may the first land move main
    writeFileSync(`${phLatch}.release`, "go\n", { mode: 0o600 });
    const vP1 = await waitMerge(lnP1.slot);
    const vP2 = await waitMerge(lnP2.slot);
    // READ BACKWARDS FROM THE FINAL TIP, and not by sampling main between the two lands: the second
    // land is released by the first one's own `finally`, so any `git rev-parse` in that window is a
    // race with it — and a fixture that reads the first tip a moment too late would find the
    // SECOND note under it and fail as a regression. Walking `mainBefore` back from the tip is the
    // same fact without the clock: main went mainAtStart → first → second, each in ONE round.
    const p2Tip = phMain();
    const nP2 = phNote(p2Tip);
    const p1Tip = nP2?.mainBefore ?? "";
    const nP1 = p1Tip === "" ? null : phNote(p1Tip);
    check("(C3b) two lands of ONE server are serialized across the whole rebase→gate→fast-forward span: both land, NEITHER carries ffRounds, and the second one's base IS the first one's tip",
      p2Fired.ok && vP1.gone && vP2.gone
        && nP1?.branch === lnP1.branch && nP1.ffRounds === undefined
        && nP1.mainBefore === mainAtStart && nP1.mainAfter === p1Tip
        && nP2?.branch === lnP2.branch && nP2.ffRounds === undefined && nP2.mainAfter === p2Tip
        && p1Tip !== mainAtStart && p2Tip !== p1Tip,
      JSON.stringify({ mainAtStart, p1Tip, p2Tip, first: nP1, second: nP2,
        fired: p2Fired.ok, goneFirst: vP1.gone, goneSecond: vP2.gone }));
    // …and the second land's GATE ran against the main it actually landed on, in its first and only
    // round. This is the half the ff retry chain would repair after the fact: a retried land also
    // ends with `verify.mainSha === <the new main>`, which is exactly why the round count above is
    // the discriminator and this line is the corroboration rather than the proof.
    check("(C3b) the second land verified the tree it landed — one gate run, against the post-first-land main",
      nP2?.verify?.ok === true && nP2.verify?.mainSha === p1Tip && nP2.waitRounds === undefined,
      JSON.stringify({ verify: nP2?.verify, waitRounds: nP2?.waitRounds, p1Tip }));

    // (C3b-ii) THE GEGENPROBE, and it is what keeps the arm above from being a claim about a hold
    // that simply stops the world: this machine's suite mutex binds SUITES, never the owner's own
    // hands. A commit made in the main checkout while a land sits inside its hold still takes the
    // fast-forward away from it — the ff retry chain then re-rebases, RE-RUNS the gate against the
    // new main and lands, and `ffRounds: 1` says so on the note. If this arm ever went green with
    // no round recorded, the ledger the whole class is counted from would be silently lying.
    const lnP3 = await phLane("preholdintruder");
    await settleForMerge(lnP3.slot);
    const p3Start = phMain();
    phArm();
    await post(`/api/slots/${lnP3.slot}/merge`, {});
    const p3Parked = await phParked();
    check("(C3b) setup: the intruder arm's land is parked one step before its fast-forward",
      p3Parked, p3Parked ? "latch reached" : "the intruder arm's land never reached the ff latch");
    await Bun.write(`${REPO}/prehold-intruder-main.txt`, "a commit of the main checkout itself\n");
    spawnSync("git", ["-C", REPO, "add", "prehold-intruder-main.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "prehold intruder commit on main"]);
    const intruder = phMain();
    writeFileSync(`${phLatch}.release`, "go\n", { mode: 0o600 });
    const vP3 = await waitMerge(lnP3.slot);
    const p3Tip = phMain();
    const nP3 = phNote(p3Tip);
    check("(C3b) a commit of the main checkout DURING the hold still steals the fast-forward — the land re-rebases, re-verifies against the new main and records ffRounds: 1",
      vP3.gone && intruder !== p3Start && nP3?.branch === lnP3.branch && nP3.ffRounds === 1
        && nP3.mainBefore === intruder && nP3.verify?.mainSha === intruder && nP3.verify?.ok === true,
      JSON.stringify({ p3Start, intruder, p3Tip, note: nP3, gone: vP3.gone }));
    rmSync(phLock, { recursive: true, force: true });
    for (const f of [phLatch, `${phLatch}.reached`, `${phLatch}.release`]) rmSync(f, { force: true });
    await restartSrv(); // back to the suite's own lock, budgets and latch-less server
  }

  // (C4) a verify command that IGNORES the term it is sent — the case a timeout alone cannot end.
  // The clock fires, `timedOut` is set, SIGTERM goes out... and the server then awaits a process
  // that has decided not to leave. The verdict is already `null` at that point, so every second
  // after it is the server blocked on an answer it has promised never to use — and on the live
  // fleet the budget is 300s, so "the gate is over" and "the merge job is over" could be five
  // minutes apart with nothing saying so. The staffel (SIGTERM → VERIFY_KILL_GRACE_MS → SIGKILL,
  // server.ts fire()) is what closes that, and it is the same one the post-land audit path has
  // run since it was written.
  // The two outcomes are far apart on the clock and that separation IS the measurement: killed at
  // budget + grace (8s + 5s), or the stand-in's own exit at 30s. A check that only asserted the
  // state would have passed against the un-escalated server too — it reached ok:null either way,
  // just 17 seconds later.
  {
    const budget = Number(process.env.FLEET_VERIFY_TIMEOUT_MS ?? 0) || 0;
    // this block's own precondition, failing as ITSELF rather than as the thing it measures: with
    // no reachable work budget the kill never fires at all and every assertion below would read as
    // "the escalation is broken" when nothing was ever measured
    check("V1 setup: a work budget small enough for the kill staffel to be reachable inside the suite",
      budget > 0 && budget <= 30_000, `FLEET_VERIFY_TIMEOUT_MS=${process.env.FLEET_VERIFY_TIMEOUT_MS ?? "(unset)"}`);
    const lnVk = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnVk.cwd}/verify-nokill.txt`, "lane work carrying a VERIFYNOKILL marker\n");
    spawnSync("git", ["-C", lnVk.cwd, "add", "verify-nokill.txt"]);
    // same index.lock retry as the other verify fixtures: an uncommitted marker would make this
    // lane verify GREEN and land, and the failure would name the wrong thing
    let vkCommitted = false;
    for (let i = 0; i < 20 && !vkCommitted; i++) {
      vkCommitted = spawnSync("git", ["-C", lnVk.cwd, "commit", "-qm", "verify-nokill lane work"]).status === 0;
      if (!vkCommitted) await Bun.sleep(150);
    }
    check("V1 setup: the term-ignoring lane committed its marker (precondition for the staffel below)",
      vkCommitted, spawnSync("git", ["-C", lnVk.cwd, "status", "--porcelain"]).stdout.toString().trim());
    await Bun.write(`${REPO}/vk-main.txt`, "main side\n"); // different file → clean rebase, no agent
    spawnSync("git", ["-C", REPO, "add", "vk-main.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "vk main work"]);
    await settleForMerge(lnVk.slot);
    await post(`/api/slots/${lnVk.slot}/merge`, {});
    const vVk = await waitMerge(lnVk.slot);
    const vk = vVk.last?.verify;
    check("V1: a verify that ignores the term is still ended — ok:null + timedOut, same verdict as any timeout",
      vk?.ok === null && vk?.timedOut === true, JSON.stringify(vk));
    // THE MEASUREMENT. 30_000 is the stand-in's own sleep: a run that got there was never killed,
    // it simply finished. The window is wide on purpose — the answer being separated is 13s vs
    // 30s, and pinning the grace exactly would make this fail on a machine under load rather than
    // on a regression.
    check("V1: the SIGKILL escalation ends the run near budget+grace, far short of the stand-in's own 30s exit",
      typeof vk?.ms === "number" && vk.ms >= budget && vk.ms < 25_000,
      JSON.stringify({ ms: vk?.ms, budget, standInExitsAt: 30_000 }));
    check("V1: a signal-killed run records exitCode:null rather than inventing an exit status",
      vk?.exitCode === null, JSON.stringify(vk?.exitCode));
    check("V1: what the gate printed before it stopped listening is still retained",
      (vk?.out ?? "").includes("stopped listening") && /\[verify TIMED OUT after \d+ms/.test(vk?.out ?? ""),
      JSON.stringify((vk?.out ?? "").slice(-260)));
    check("V1: an escalated kill does NOT auto-land (downgraded to resolved, lane kept)",
      !vVk.gone && vVk.last?.status === "resolved" && vVk.last?.landed === false && exists(lnVk.cwd),
      JSON.stringify(vVk.last));
    // discarded, not landed: the marker would make every later clean lane in this suite hang too
    await post(`/api/slots/${lnVk.slot}/kill`, {});
    await post("/api/worktrees/discard", { repo: REPO, path: lnVk.cwd, branch: lnVk.branch });
  }

  // (E) PER-REPO verify commands (P-7c). One FLEET_VERIFY_CMD had to serve every repo a lane could
  // live in, so being right in more than one meant guarding on the tree and DECLINING elsewhere —
  // and a decline costs that lane its auto-land (the SKIP contract, server.ts). The map gives a
  // repo its own command instead, and the compatibility half is that a repo NOT in it keeps the
  // global exactly as before.
  //
  // WHAT MAKES THIS MEASURABLE rather than merely green: the two commands know DIFFERENT sabotage
  // markers, and each lane carries the one the other command ignores. testrepo2's lane trips
  // fakeverify2 and would sail past fakeverify; testrepo3's lane trips fakeverify and would sail
  // past fakeverify2. So the wrong resolution does not produce a differently-worded pass — it
  // produces a GREEN verify and an auto-land, which the assertions below cannot mistake for the
  // right answer. (The third state, a repo in NEITHER the map nor the global, cannot be reached on
  // this server: the global is configured for the whole suite. It is asserted in e2e/restart.ts,
  // against the server that boots without FLEET_VERIFY_CMD.)
  {
    // the block's own precondition. Empty/missing fixture repos mean nothing below was measured,
    // and that must fail as ITSELF rather than as "per-repo resolution is broken".
    const haveRepos = !!REPO2 && !!REPO3 && exists(REPO2) && exists(REPO3);
    check("V1 setup: the two per-repo fixture repos exist (precondition — these checks are about WHICH of two commands ran)",
      haveRepos, JSON.stringify({ REPO2, REPO3 }));
    if (haveRepos) {
      // repo, marker file, marker text, the command that MUST have run, and the words that command
      // prints. Driven as a table so neither half can quietly stop being asserted.
      const cases = [
        { repo: REPO2, name: "r2", marker: "VERIFY2BAD", cmdEnds: "fakeverify2", says: "verify2 FAIL", why: "its own entry in FLEET_VERIFY_CMD_REPOS" },
        { repo: REPO3, name: "r3", marker: "VERIFYBAD", cmdEnds: "fakeverify", says: "verify FAIL", why: "no entry — the global FLEET_VERIFY_CMD default" },
      ] as const;
      for (const c of cases) {
        const ln = (await (await post("/api/lanes", { repo: c.repo })).json()) as { slot: number; cwd: string; branch: string };
        check(`V1 setup: a lane opened in ${c.name} (precondition for the resolution check)`,
          typeof ln.slot === "number" && typeof ln.cwd === "string" && exists(ln.cwd ?? ""), JSON.stringify(ln));
        if (typeof ln.slot !== "number") continue;
        await Bun.write(`${ln.cwd}/${c.name}-lane.txt`, `lane work carrying a ${c.marker} marker\n`);
        spawnSync("git", ["-C", ln.cwd, "add", `${c.name}-lane.txt`]);
        let committed = false;
        for (let i = 0; i < 20 && !committed; i++) {
          committed = spawnSync("git", ["-C", ln.cwd, "commit", "-qm", `${c.name} lane work`]).status === 0;
          if (!committed) await Bun.sleep(150);
        }
        check(`V1 setup: the ${c.name} lane committed its marker (an uncommitted one verifies GREEN and lands)`,
          committed, spawnSync("git", ["-C", ln.cwd, "status", "--porcelain"]).stdout.toString().trim());
        await Bun.write(`${c.repo}/${c.name}-main.txt`, "main side\n"); // different file → clean rebase, no agent
        spawnSync("git", ["-C", c.repo, "add", `${c.name}-main.txt`]);
        spawnSync("git", ["-C", c.repo, "commit", "-qm", `${c.name} main work`]);
        await settleForMerge(ln.slot);
        await post(`/api/slots/${ln.slot}/merge`, {});
        const v = await waitMerge(ln.slot);
        const vr = v.last?.verify;
        check(`P-7c: the land in ${c.name} ran ${c.cmdEnds} — ${c.why}`,
          typeof vr?.cmd === "string" && vr.cmd.endsWith(c.cmdEnds), JSON.stringify(vr?.cmd));
        check(`P-7c: ${c.name}'s gate is the one that SPOKE — its own words in the retained output, not the other command's`,
          (vr?.out ?? "").includes(c.says) && (vr?.out ?? "").includes(c.marker), JSON.stringify((vr?.out ?? "").slice(0, 200)));
        // the counter-probe, and the reason the markers are crossed: the OTHER command does not
        // know this marker, so a mis-resolution reaches ok:true and the lane is gone
        check(`P-7c: ${c.name}'s lane was judged RED and kept — a mis-resolved gate would have passed it and landed it`,
          vr?.ok === false && !v.gone && v.last?.status === "resolved" && v.last?.landed === false,
          JSON.stringify({ ok: vr?.ok, gone: v.gone, status: v.last?.status, landed: v.last?.landed }));
        check(`P-7c: the ${c.name} lane's commit has NOT reached that repo's main`,
          !spawnSync("git", ["-C", c.repo, "log", "--oneline", "-4"]).stdout.toString().includes(`${c.name} lane work`),
          spawnSync("git", ["-C", c.repo, "log", "--oneline", "-4"]).stdout.toString().trim());
        await post(`/api/slots/${ln.slot}/kill`, {});
        await post("/api/worktrees/discard", { repo: c.repo, path: ln.cwd, branch: ln.branch });
      }
    }
  }

  // (D) a red verify whose log has the SHAPE a real suite's has: the failing check named once,
  // buried among hundreds of PASS lines, only the count at the end, and a noisy stderr alongside.
  // The stored `verify.out` used to be `(stdout + stderr).slice(-2048)`, which on exactly this
  // shape kept stderr and nothing else — measured on the two red post-land audit rows of
  // 2026-07-26 (data-audit-2026-07-27 item 6: 33 retained result lines, all PASS, zero FAIL
  // names, and which checks failed is unrecoverable). A gate result that cannot say what failed
  // is not a gate result, so retention keeps the failure lines, keeps the tail, marks the gap,
  // and keeps stderr in its own labelled section that cannot displace the stdout verdict.
  const lnVn = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${lnVn.cwd}/verify-noisy.txt`, "lane work carrying a VERIFYNOISY marker\n");
  spawnSync("git", ["-C", lnVn.cwd, "add", "verify-noisy.txt"]);
  let vnCommitted = false;
  for (let i = 0; i < 20 && !vnCommitted; i++) {
    vnCommitted = spawnSync("git", ["-C", lnVn.cwd, "commit", "-qm", "verify-noisy lane work"]).status === 0;
    if (!vnCommitted) await Bun.sleep(150);
  }
  check("V1 setup: the noisy-verify lane committed its marker (precondition for the retention checks)",
    vnCommitted, spawnSync("git", ["-C", lnVn.cwd, "status", "--porcelain"]).stdout.toString().trim());
  await Bun.write(`${REPO}/vn-main.txt`, "main side\n"); // different file → clean rebase, no agent
  spawnSync("git", ["-C", REPO, "add", "vn-main.txt"]);
  spawnSync("git", ["-C", REPO, "commit", "-qm", "vn main work"]);
  await settleForMerge(lnVn.slot);
  await post(`/api/slots/${lnVn.slot}/merge`, {});
  const vVn = await waitMerge(lnVn.slot);
  const vnOut = vVn.last?.verify?.out ?? "";
  check("V1: a red verify NAMES its failing check, not just the pass lines around it",
    vVn.last?.verify?.ok === false && vnOut.includes("FAIL  §9 the needle check that actually broke"),
    JSON.stringify(vnOut.slice(0, 300)));
  check("V1: the red verify's tail survives too — the failure COUNT is still in the retained output",
    vnOut.includes("1 FAILURES") && vnOut.includes("PASS  trailing filler 399"), JSON.stringify(vnOut.slice(-200)));
  check("V1: a flooding stderr cannot displace the stdout verdict — it is kept in its own section",
    vnOut.includes("--- stderr ---") && vnOut.includes("noise: deprecation warning 399"),
    JSON.stringify(vnOut.slice(-200)));
  check("V1: retention marks the lines it dropped instead of closing the gap silently",
    /… \[\d+ lines elided\]/.test(vnOut), JSON.stringify(vnOut.slice(0, 120)));
  // the cap is in BYTES, which is what the constant's comment always claimed
  check("V1: the retained output honours the 2048-BYTE cap (not 2048 UTF-16 units)",
    new TextEncoder().encode(vnOut).length <= 2048,
    `${new TextEncoder().encode(vnOut).length} bytes / ${vnOut.length} units`);
  const vnLog = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
  check("V1: the noisy-verify lane's commit has NOT reached main", !vnLog.includes("verify-noisy lane work"), vnLog.trim());
  // discard: the VERIFYNOISY marker must never reach main, or every later clean lane inherits it
  await post(`/api/slots/${lnVn.slot}/kill`, {});
  await post("/api/worktrees/discard", { repo: REPO, path: lnVn.cwd, branch: lnVn.branch });

  // --- ② SERVER-FIRST SYNC: the AUTHOR resolves its own conflict; the worker is the FALLBACK ---
  // Owner decision 2026-08-05, Form 1 (briefs/server-first-sync.md). Every other merge check in
  // this file exercises the fallback — this suite's panes run FLEET_CMD=true, so the server's
  // strict alive probe finds no claude to wake. Here one lane is given a pane that DOES satisfy
  // that probe (fakeClaudeInPane), which is the only difference, and the whole round trip is
  // asserted: hand-off → the author's own resolution → the stop for review → the confirm-land →
  // the attribution surviving all the way onto the outcome row.
  //
  // LABELLED, and the label is load-bearing: when the fixture cannot hold its own precondition one
  // request before the POST, the rest of this block is unmeasured and must not run at all. A bare
  // `return` here would take the whole module's remaining sections with it.
  authorPath: {
    const lnA = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnA.cwd}/code.txt`, "root\nauthor-lane\n");
    spawnSync("git", ["-C", lnA.cwd, "commit", "-aqm", "author lane work"]);
    await Bun.write(`${REPO}/code.txt`, "root\nauthor-main\n"); // same line → a real rebase conflict
    spawnSync("git", ["-C", REPO, "commit", "-aqm", "author main work"]);
    // "blocked" throughout: if the throwaway resolver were consulted at any point below, the
    // verdict would be "blocked" and every author assertion here would fail loudly.
    await setMergeMode("blocked");
    const ready = await fakeClaudeInPane(lnA.slot);
    check("② setup: the author lane's pane satisfies the server's STRICT claude-alive probe",
      ready, `slot ${lnA.slot}`);
    // THE SECOND SETUP LINE, and the one this section spent a year without. `wakeAuthor` asks TWO
    // questions — strict alive AND canDeliver's idle gate — and the line above establishes only the
    // first. Both are re-read HERE, one request before the POST, because a gate lost between the
    // setup and the merge is not a finding about the author path: it is a fixture that did not hold
    // its own premise. On 2026-09-17 that difference cost fourteen red lines whose details named the
    // throwaway resolver's answer ("fake conflict") and never the gate that summoned it — the gate
    // was `busy`, and it was legible only in the instance's server.log (docs/verify-tiering.md
    // §11.2aa). When this line falls, the fourteen checks below are NOT MEASURED and do not run:
    // an unmeasured premise may not be reported as fourteen violated invariants.
    const gatesA = await settleForAuthorMerge(lnA.slot);
    const preOk = gatesA.alive && gatesA.idle;
    check("② setup: BOTH gates wakeAuthor asks still hold one request before the merge POST (alive AND idle)",
      preOk, `${JSON.stringify(gatesA)}${preOk ? "" : " — the 14 ② checks below are NOT MEASURED, not violated"}`);
    if (!preOk) {
      // leave nothing behind for the sections after this one: the lane is killed and its worktree
      // discarded exactly as the V1 block above discards its own fixture lane.
      await post(`/api/slots/${lnA.slot}/kill`, {});
      await post("/api/worktrees/discard", { repo: REPO, path: lnA.cwd, branch: lnA.branch });
      break authorPath;
    }
    const logMark = serverLogMark();
    await post(`/api/slots/${lnA.slot}/merge`, {});
    const vA1 = await waitMerge(lnA.slot);
    // The gates held one request ago, so a fallback here happened INSIDE that one request — and the
    // only record of which gate refused is the server's own log line, which the "blocked" verdict
    // drops (only the "resolved" one carries the `fellBack` prefix). Read it into the detail: a
    // future sighting of this family should arrive already naming its gate.
    const fellBackTo = vA1.last?.status === "awaiting-author" ? [] : authorFallbackGates(lnA.slot, logMark);
    check("② a conflict is handed to the lane's OWN session, not to the throwaway resolver",
      !vA1.gone && vA1.last?.status === "awaiting-author",
      `${JSON.stringify(vA1.last)}${fellBackTo.length ? ` — server.log: author gate refused with ${fellBackTo.join(", ")}; probe one request earlier: ${JSON.stringify(gatesA)}` : ""}`);
    check("② the hand-off records WHO was asked (resolvedBy:'author') and WHICH files",
      (vA1.last as { resolvedBy?: string } | null)?.resolvedBy === "author"
      && (vA1.last?.conflicted ?? []).includes("code.txt"), JSON.stringify(vA1.last));
    const authorSubR = await selfMergeWatch(receiverBToken, lnA.slot);
    const authorSub = (await authorSubR.json()) as { watch?: MergeWatchRow; error?: string };
    const authorEvent = authorSub.watch ? await waitMergeEvent(authorSub.watch.id) : undefined;
    const authorText = (await plogRead()).find((p) => p.slot === receiverB
      && p.text.includes(`[event ${authorEvent?.id}]`))?.text ?? "";
    check("merge event: awaiting-author is delivered as waiting/unlanded, never as success",
      authorSubR.ok && authorEvent?.payload.status === "awaiting-author"
        && authorEvent.payload.landed === false && authorText.includes("landed=NO")
        && authorText.includes("waiting on the author/review path") && authorText.includes("NOT landed"),
      JSON.stringify({ event: authorEvent, text: authorText }));
    // the fallback did not silently also run: mergemode is "blocked", so ANY consultation of the
    // fake resolver puts its verdict ("blocked") and its answer text ("fake conflict") on the
    // record — neither appears, so the worker never ran.
    check("② the throwaway resolver was never consulted (mergemode 'blocked' would have said so)",
      vA1.last?.status !== "blocked" && !(vA1.last?.detail ?? "").includes("fake conflict"),
      JSON.stringify(vA1.last?.detail));
    // the pre-pass ABORTED, so the promise the brief makes to the author must actually hold
    check("② nothing landed, and the lane is left pristine at its own commits (pre-pass aborted)",
      vA1.last?.landed === false && exists(lnA.cwd)
      && spawnSync("git", ["-C", lnA.cwd, "status", "--porcelain"]).stdout.toString().trim() === "",
      spawnSync("git", ["-C", lnA.cwd, "status", "--porcelain"]).stdout.toString());
    const aPreLand = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
    check("② the unresolved conflict has NOT reached main", !aPreLand.includes("author lane work"), aPreLand.trim());
    // the brief REALLY arrived: the fake claude echoes what is pasted into it, so the pane's own
    // output is the witness — not the server's claim that it sent something.
    check("② the brief was actually delivered into the author's pane",
      (await tmuxOut("capture-pane", "-t", `s${lnA.slot}`, "-p", "-S", "-")).out
        .includes("MERGE CONFLICT IN YOUR OWN LANE"), `slot ${lnA.slot}`);
    // …and it is on the durable prompt journal, like every other server-injected prompt
    check("② the brief is journalled as an injected prompt for this lane (source 'auto')",
      (await plogRead()).some((e) => e.cwd === lnA.cwd && e.source === "auto"
        && e.text.includes("MERGE CONFLICT IN YOUR OWN LANE")), lnA.cwd);
    check("② the hand-off is audited (merge_wake_author names the lane)",
      ((await (await get("/api/audit?limit=100")).json()) as { events: { event?: string; slot?: number }[] })
        .events.some((e) => e.event === "merge_wake_author" && e.slot === lnA.slot), `slot ${lnA.slot}`);

    // THE AUTHOR NOW DOES ITS JOB — the test plays it, exactly as the brief instructs: rebase,
    // resolve, continue, leave the tree clean and committed. (What a real claude would make of the
    // brief is not fakeable here, same limit buildMergePrompt has always had; the mechanism around
    // it is what this covers.)
    const rbA = spawnSync("git", ["-C", lnA.cwd, "rebase", "main"]);
    check("② setup: the author's own rebase hits the conflict the server told it about",
      rbA.status !== 0 && spawnSync("git", ["-C", lnA.cwd, "diff", "--name-only", "--diff-filter=U"])
        .stdout.toString().includes("code.txt"), rbA.stderr.toString().slice(0, 200));
    await Bun.write(`${lnA.cwd}/code.txt`, "root\nauthor-main\nauthor-lane\n"); // both intents kept
    spawnSync("git", ["-C", lnA.cwd, "add", "code.txt"]);
    const contA = spawnSync("git", ["-C", lnA.cwd, "rebase", "--continue"], { env: { ...process.env, GIT_EDITOR: "true" } });
    check("② setup: the author completes the rebase and leaves a clean, committed tree",
      contA.status === 0 && spawnSync("git", ["-C", lnA.cwd, "status", "--porcelain"]).stdout.toString().trim() === "",
      contA.stderr.toString().slice(0, 200));

    // The return trip. THIS is the invariant the whole design turns on: the second ⏫ takes the
    // CLEAN path (the author already rebased), and it must still STOP — because `carried` says
    // semantic choices nobody reviewed are sitting in this lane. An author's unreviewed resolution
    // is exactly as unreviewed as a worker's.
    await settleForMerge(lnA.slot);
    await post(`/api/slots/${lnA.slot}/merge`, {});
    const vA2 = await waitMerge(lnA.slot);
    check("② the re-run STOPS for review instead of auto-landing the author's resolution",
      !vA2.gone && vA2.last?.status === "resolved" && vA2.last?.landed === false && exists(lnA.cwd),
      JSON.stringify(vA2.last));
    check("② the attribution survives the re-run that supersedes the verdict (still 'author')",
      (vA2.last as { resolvedBy?: string } | null)?.resolvedBy === "author"
      && (vA2.last?.conflicted ?? []).includes("code.txt"), JSON.stringify(vA2.last));
    // git verified the author's claim with the SAME check a worker's claim gets — a resolution that
    // left the tree dirty or unrebased would have come back "error", not "resolved"
    check("② the author's resolution was git-verified, and verify ran against the rebased tree",
      vA2.last?.verify?.ok === true && (vA2.last?.verify?.cmd ?? "").endsWith("fakeverify"),
      JSON.stringify(vA2.last?.verify));
    // the negative half of the wait accounting, on the nearest readable verdict with a NORMAL run:
    // this stand-in prints no `[suite-lock]` line, so the field must be ABSENT rather than 0. The
    // two answers are different — "this command does not report its waits" versus "it waited none"
    // — and a 0 here would read as a measurement nobody made. `ms` is present regardless.
    check("② a verify that reports no lock waits carries NO waitMs at all (absent ≠ zero), but still carries ms",
      vA2.last?.verify?.waitMs === undefined && vA2.last?.verify?.waitPartial === undefined
        && typeof vA2.last?.verify?.ms === "number",
      JSON.stringify(vA2.last?.verify));
    const a2Log = spawnSync("git", ["-C", REPO, "log", "--oneline", "-4"]).stdout.toString();
    check("② the author's resolution has NOT reached main before the owner confirms",
      !a2Log.includes("author lane work"), a2Log.trim());
    // the stop is a pause, never a block — the owner reviews and lands deliberately
    await settleForMerge(lnA.slot);
    const aConf = (await (await post(`/api/slots/${lnA.slot}/merge`, { confirm: true })).json()) as
      { status?: string; landed?: boolean };
    check("② the owner can confirm-land the author's reviewed resolution",
      aConf.status === "merged" && aConf.landed === true, JSON.stringify(aConf));
    check("② after the confirm the author's resolution IS on main, with both intents kept",
      spawnSync("git", ["-C", REPO, "show", "HEAD:code.txt"]).stdout.toString() === "root\nauthor-main\nauthor-lane\n",
      JSON.stringify(spawnSync("git", ["-C", REPO, "show", "HEAD:code.txt"]).stdout.toString()));
    // Auflage 1, end to end: the ledger separates the two resolvers. Without this the fallback
    // could become the normal case and no row would ever say so.
    const aOut = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
      { outcomes: { branch: string | null; disposition: string; resolvedConflict?: boolean; resolvedBy?: string }[] })
      .outcomes.find((o) => o.branch === lnA.branch);
    check("② the outcome row attributes the land to the AUTHOR (resolvedBy:'author')",
      aOut?.disposition === "landed" && aOut?.resolvedConflict === true && aOut?.resolvedBy === "author",
      JSON.stringify(aOut));
  }

  // --- THE VERDICT GOES BACK TO THE LANE THAT WROTE THE TREE (2026-08-26) ---------------------
  // A merge run that KEEPS the lane used to end on the owner's board and nowhere else: the session
  // that wrote the code sat idle beside a tree it believed it had finished. The terminal of
  // mergeJob now types the verdict into that pane once, through the same sendText/canDeliver pair
  // wakeAuthor and every FleetEvent transport use.
  //
  // FIVE exits are asserted here and they are not variations of one check: three of them are the
  // WORDS a lane acts on (fix-or-prove · rebase · nothing-to-fix), and two are the silences —
  // a land must say nothing at all, and a delivered verdict must never be said twice.
  {
    type VerdictDelivery = { at: number; attempts: number; sent: boolean; kind: string; gate?: string };
    const verdictSends = async (branch: string): Promise<string[]> =>
      (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${branch}]`)).map((e) => e.text);
    const verdictMark = async (slot: number): Promise<VerdictDelivery | null> => {
      const r = await get(`/api/slots/${slot}/merge`);
      if (r.status === 400) return null; // slot torn down — a land, which delivers nothing
      return ((await r.json()) as { last: { verdictDelivery?: VerdictDelivery } | null })
        .last?.verdictDelivery ?? null;
    };
    // Deterministic, never a sleep-then-look: poll the server's own marker until it reaches the
    // state under test. Returns whatever it last saw so a failure prints the real shape.
    const awaitMark = async (slot: number, want: (d: VerdictDelivery) => boolean): Promise<VerdictDelivery | null> => {
      let seen: VerdictDelivery | null = null;
      for (let i = 0; i < 400; i++) {
        seen = await verdictMark(slot);
        if (seen && want(seen)) return seen;
        await Bun.sleep(50);
      }
      return seen;
    };
    // One lane carrying one sabotage marker, plus an unrelated commit on main so the rebase is
    // CLEAN and no agent is consulted. Same commit-retry as every other marker lane in this file:
    // a server git poll holding index.lock makes a one-shot commit fail, and a lane with no marker
    // committed would verify GREEN and land — failing the checks below for the wrong reason.
    const markerLane = async (name: string, body: string): Promise<{ slot: number; cwd: string; branch: string }> => {
      const ln = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
      await Bun.write(`${ln.cwd}/${name}.txt`, body);
      spawnSync("git", ["-C", ln.cwd, "add", `${name}.txt`]);
      let committed = false;
      for (let i = 0; i < 20 && !committed; i++) {
        committed = spawnSync("git", ["-C", ln.cwd, "commit", "-qm", `${name} lane work`]).status === 0;
        if (!committed) await Bun.sleep(150);
      }
      check(`land-verdict setup: the ${name} lane committed its marker (precondition for the verdict below)`,
        committed, spawnSync("git", ["-C", ln.cwd, "status", "--porcelain"]).stdout.toString().trim());
      await Bun.write(`${REPO}/${name}-main.txt`, "main side\n");
      spawnSync("git", ["-C", REPO, "add", `${name}-main.txt`]);
      spawnSync("git", ["-C", REPO, "commit", "-qm", `${name} main work`]);
      return ln;
    };
    const dropLane = async (ln: { slot: number; cwd: string; branch: string }): Promise<void> => {
      await post(`/api/slots/${ln.slot}/kill`, {});
      await post("/api/worktrees/discard", { repo: REPO, path: ln.cwd, branch: ln.branch });
    };

    // (i) VERIFY RED on a kept lane — the exit this whole path exists for.
    const lnR = await markerLane("verdict-red", "lane work with a VERIFYBAD marker\n");
    // before the idle settle: starting cat paints the pane (catPane: why not the shell)
    check("land verdict setup: the red lane's pane runs a plain cat for the header read-back",
      await catPane(`s${lnR.slot}`));
    await settleForMerge(lnR.slot);
    await post(`/api/slots/${lnR.slot}/merge`, {});
    const vR = await waitMerge(lnR.slot);
    check("land verdict setup: the red lane settles as resolved/NOT landed and is KEPT",
      !vR.gone && vR.last?.status === "resolved" && vR.last.landed === false
        && vR.last.verify?.ok === false && exists(lnR.cwd), JSON.stringify(vR.last));
    const markR = await awaitMark(lnR.slot, (d) => d.sent);
    const sendsR = await verdictSends(lnR.branch);
    check("land verdict: a kept verify-RED lane is told, exactly once, on its first attempt",
      markR?.sent === true && markR.kind === "review" && markR.attempts === 1 && sendsR.length === 1,
      JSON.stringify({ mark: markR, sends: sendsR.length }));
    // WHAT it was told. Three independent halves: the verdict, the gate's own last lines, and an
    // instruction that names BOTH exits the rulebook allows on a red check — re-run the same tree
    // to prove non-determinism, or fix it. A message that carried only "fix it" would push every
    // flake into a hunt for a defect that is not there.
    check("land verdict: the red text carries the verdict, the verify tail and the fix-or-prove instruction",
      (sendsR[0] ?? "").includes("landed=NO")
        && (sendsR[0] ?? "").includes("VERIFYBAD marker present in the rebased tree")
        && (sendsR[0] ?? "").includes("run the SAME tree again")
        && (sendsR[0] ?? "").includes("report done again"),
      JSON.stringify((sendsR[0] ?? "").slice(0, 400)));
    // The HEADER in front of it says the same (Sinnpruefung Buendel 5a): mergeVerdictKind only yields
    // a verdict for landed=NO, and each one asks for a step — so its sentence names that step, never
    // "for information only". The typed header exists only in the pane.
    // BREAKS IF: DELIVERY_MEANING["merge-verdict"] falls back to an information-only sentence.
    // Compared with all whitespace removed: the capture trims a space that falls at a row end.
    const paneR = (await tmuxOut("capture-pane", "-p", "-J", "-S", "-", "-t", `s${lnR.slot}`)).out.replace(/\s+/g, "");
    const verdictSentence = new RegExp(`path=merge-verdict·Slot${lnR.slot}·([^\\]]*)\\]`).exec(paneR)?.[1] ?? null;
    check("land verdict: the header in front of a red verdict names a next step, not 'for information only'",
      !!verdictSentence && /^nextstep:.+·limit:.+$/.test(verdictSentence)
        && !verdictSentence.includes("informationonly"),
      JSON.stringify(verdictSentence));
    await tmuxOut("send-keys", "-t", `s${lnR.slot}`, "C-c");
    // …and it is the SERVER speaking, in the same fixed envelope every other injected prompt
    // carries. A verdict that could read as the owner talking is a different kind of message.
    const plogR = (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${lnR.branch}]`));
    check("land verdict: it is journalled against the lane's own slot as machine-typed text",
      plogR.length === 1 && plogR[0].slot === lnR.slot && plogR[0].source === "auto",
      JSON.stringify(plogR.map((e) => ({ slot: e.slot, source: e.source }))));
    // (ii) …and NEVER twice. The tick that owns the bounded retry (FACT 3 in tickWatches) runs
    // every FLEET_AUTOS_TICK_MS=250ms here, so this window is many ticks — every one of them sees
    // the same terminal state and must stay silent.
    await Bun.sleep(3_000);
    const sendsR2 = await verdictSends(lnR.branch);
    const markR2 = await verdictMark(lnR.slot);
    check("land verdict: a dozen further ticks on the SAME terminal state send nothing more",
      sendsR2.length === 1 && markR2?.attempts === 1 && markR2.sent === true,
      JSON.stringify({ sends: sendsR2.length, mark: markR2 }));
    await dropLane(lnR);

    // (iii) an ERROR verdict — the lane is kept, main did not move, and the only thing that helps
    // is a rebase the lane does itself. Produced by the lying agent, which is this file's
    // deterministic route to `status:"error"` on a kept lane.
    const lnE = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnE.cwd}/code.txt`, "root\nverdict-error-lane\n");
    spawnSync("git", ["-C", lnE.cwd, "commit", "-aqm", "verdict-error lane work"]);
    await Bun.write(`${REPO}/code.txt`, "root\nverdict-error-main\n"); // same file+lines → real conflict
    spawnSync("git", ["-C", REPO, "commit", "-aqm", "verdict-error main work"]);
    await setMergeMode("lie");
    await settleForMerge(lnE.slot);
    await post(`/api/slots/${lnE.slot}/merge`, {});
    const vE = await waitMerge(lnE.slot);
    check("land verdict setup: the lying-agent lane settles as error/NOT landed and is KEPT",
      !vE.gone && vE.last?.status === "error" && vE.last.landed === false && exists(lnE.cwd),
      JSON.stringify(vE.last));
    const markE = await awaitMark(lnE.slot, (d) => d.sent);
    const sendsE = await verdictSends(lnE.branch);
    check("land verdict: an error verdict is delivered once and tells the lane to rebase and re-verify",
      markE?.sent === true && markE.kind === "error" && sendsE.length === 1
        && (sendsE[0] ?? "").includes("Rebase it onto") && (sendsE[0] ?? "").includes("run the verification chain")
        && !(sendsE[0] ?? "").includes("NOTHING TO FIX"),
      JSON.stringify({ mark: markE, text: (sendsE[0] ?? "").slice(-260) }));
    await dropLane(lnE);

    // (iii-bis) THE COUNTER-PROBE to (i), and the reason `review` is not one text: a conflict the
    // agent resolved stops for the owner's review with a GREEN gate. It is the same kind and the
    // same envelope, but „[Zitat entfernt]“ would be a lie about this tree — so the closing line must be the
    // other one. Without this check a mutation collapsing the two would leave (i) green.
    await setMergeMode("do");
    const lnC = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnC.cwd}/code.txt`, "root\nverdict-clean-conflict-lane\n");
    spawnSync("git", ["-C", lnC.cwd, "commit", "-aqm", "verdict-clean-conflict lane work"]);
    await Bun.write(`${REPO}/code.txt`, "root\nverdict-clean-conflict-main\n"); // same lines → real conflict
    spawnSync("git", ["-C", REPO, "commit", "-aqm", "verdict-clean-conflict main work"]);
    await settleForMerge(lnC.slot);
    await post(`/api/slots/${lnC.slot}/merge`, {});
    const vC = await waitMerge(lnC.slot);
    check("land verdict setup: the resolved-conflict lane is kept with a GREEN gate, not landed",
      !vC.gone && vC.last?.status === "resolved" && vC.last.landed === false
        && vC.last.verify?.ok === true && exists(lnC.cwd), JSON.stringify(vC.last?.verify));
    const markC = await awaitMark(lnC.slot, (d) => d.sent);
    const sendsC = await verdictSends(lnC.branch);
    check("land verdict: a resolved verdict with NO failure says so — no fix order, no flake proof",
      markC?.sent === true && markC.kind === "review" && sendsC.length === 1
        && (sendsC[0] ?? "").includes("nothing here to fix")
        && (sendsC[0] ?? "").includes("stopped for the owner's review")
        && !(sendsC[0] ?? "").includes("run the SAME tree again"),
      JSON.stringify({ mark: markC, text: (sendsC[0] ?? "").slice(-260) }));
    await dropLane(lnC);

    // (iv) a WAIT-OUT — the one kept-lane exit that carries NO work. The gate was killed while
    // still queued behind the suite mutex and never looked at the tree, so a fix-or-prove
    // instruction here would send a session hunting a defect nothing ever measured: verbatim the
    // afternoon lost on 2026-08-06. Asserted as the ABSENCE of that instruction, not only as the
    // presence of its own words — the two texts share the envelope and differ exactly there.
    const lnW = await markerLane("verdict-wait", "lane work carrying a VERIFYWAIT marker\n");
    await settleForMerge(lnW.slot);
    await post(`/api/slots/${lnW.slot}/merge`, {});
    const vW = await waitMerge(lnW.slot);
    check("land verdict setup: the queued-verify lane settles as resolved with verify.waitedOut",
      !vW.gone && vW.last?.status === "resolved" && vW.last.verify?.waitedOut === true && exists(lnW.cwd),
      JSON.stringify(vW.last?.verify));
    const markW = await awaitMark(lnW.slot, (d) => d.sent);
    const sendsW = await verdictSends(lnW.branch);
    check("land verdict: a wait-out is delivered as its own text — nothing to fix, no proof to run",
      markW?.sent === true && markW.kind === "waited" && sendsW.length === 1
        && (sendsW[0] ?? "").includes("NEVER LOOKED AT THIS TREE")
        && (sendsW[0] ?? "").includes("NOTHING TO FIX")
        && !(sendsW[0] ?? "").includes("run the SAME tree again")
        && !(sendsW[0] ?? "").includes("Rebase it onto"),
      JSON.stringify({ mark: markW, text: (sendsW[0] ?? "").slice(-300) }));
    await dropLane(lnW);

    // (vi) THE BOUND, and the check that makes (ii) mean something: a delivery the gate REFUSES is
    // retried exactly once and then stands. Driven deterministically rather than hoped for — the
    // VERIFYHANG gate holds the job for the whole 8s work budget, so the pane can be made busy
    // AFTER the merge starts (the merge route has an idle gate of its own and would refuse the
    // start), and it is still busy at the terminal and at every retry tick after it.
    const lnB = await markerLane("verdict-busy", "lane work carrying a VERIFYHANG marker\n");
    await settleForMerge(lnB.slot);
    await post(`/api/slots/${lnB.slot}/merge`, {});
    await tmuxOut("send-keys", "-t", `s${lnB.slot}`, "while true; do date; sleep 0.2; done", "Enter");
    const vB2 = await waitMerge(lnB.slot);
    check("land verdict setup: the busy lane settles as a kept resolved verdict (timed-out gate)",
      !vB2.gone && vB2.last?.status === "resolved" && vB2.last.verify?.timedOut === true,
      JSON.stringify(vB2.last?.verify));
    const markB = await awaitMark(lnB.slot, (d) => d.attempts >= 2);
    await Bun.sleep(3_000); // many further ticks — the cap must hold, not merely be reached
    const markB2 = await verdictMark(lnB.slot);
    const sendsB = await verdictSends(lnB.branch);
    check("land verdict: a refused delivery is retried exactly ONCE, then gives up and stays visible",
      markB?.attempts === 2 && markB2?.attempts === 2 && markB2.sent === false
        && markB2.gate === "busy" && sendsB.length === 0,
      JSON.stringify({ mark: markB2, sends: sendsB.length }));
    await tmuxOut("send-keys", "-t", `s${lnB.slot}`, "C-c");
    await dropLane(lnB);

    // (v) THE SILENCE THAT MATTERS MOST: a successful land delivers nothing. It holds by
    // construction — the land tears the worktree down before the delivery runs — and that is
    // exactly why it needs an assertion: a future edit that moved the call ahead of the teardown
    // would type a verdict into a pane whose lane no longer exists.
    const lnG = await markerLane("verdict-green", "clean lane work, no marker\n");
    await settleForMerge(lnG.slot);
    await post(`/api/slots/${lnG.slot}/merge`, {});
    const vG = await waitMerge(lnG.slot);
    await Bun.sleep(1_500); // several retry ticks after the land, in case anything wanted to speak
    check("land verdict: a successful land tells the lane NOTHING — the lane is gone",
      vG.gone && !exists(lnG.cwd) && (await verdictSends(lnG.branch)).length === 0,
      JSON.stringify({ gone: vG.gone, last: vG.last }));

    // --- ...AND WHO THE VERDICT IS FOR (2026-09-04) ---------------------------------------------
    // Everything above is the OWNER's case: the owner drove ⏫ from the board, so the lane is the
    // only session left holding something to do. A Program-MAIN self-land is the other case, and
    // until this cut it was answered with the owner's — measured on 2026-09-04, a ff-lost verdict
    // typed into a LANE pane was read there as an order and re-ran the whole verification chain on
    // this machine's ONE suite mutex, six times on a single row, three of them ff-lost. The
    // receiver now follows the land's ACTOR: a `main` land answers the MAIN and tells the lane
    // nothing at all.
    //
    // The `main` arm needs a Program, a bound MAIN and the self-land door, all of which
    // e2e/programs.ts already stands up around its red self-land row — it is asserted there, on
    // that fixture, rather than rebuilt here. What this family owns is the other half, and it is
    // the half a mutation breaks quietly: the owner's path must not have moved by ONE BYTE, and a
    // row that names a receiver must never fall back to the lane, whatever became of that receiver.

    // (vii) THE BYTE COMPARE. Not `includes`: the expected string is composed here from the facts
    // the server exposes about this very run, so a single added byte anywhere in the envelope, the
    // status line or the closing instruction fails it. The `error` verdict is the one used because
    // it carries no verify tail — every byte of it is derivable from the row itself.
    await setMergeMode("lie");
    const lnO = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${lnO.cwd}/code.txt`, "root\nverdict-owner-byte-lane\n");
    spawnSync("git", ["-C", lnO.cwd, "commit", "-aqm", "verdict-owner-byte lane work"]);
    await Bun.write(`${REPO}/code.txt`, "root\nverdict-owner-byte-main\n"); // same lines → real conflict
    spawnSync("git", ["-C", REPO, "commit", "-aqm", "verdict-owner-byte main work"]);
    await settleForMerge(lnO.slot);
    await post(`/api/slots/${lnO.slot}/merge`, {});
    const vO = await waitMerge(lnO.slot);
    const integration = spawnSync("git", ["-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"]).stdout.toString().trim();
    const expectedO = `[fleet land verdict — ${lnO.branch}] The server ran this lane's ⏫ merge/land. `
      + `This is its own result, not an owner instruction and not another session speaking. `
      + `status=error landed=NO\n\n${vO.last?.detail ?? ""}`
      + `\n\nThe lane was KEPT and nothing reached ${integration}. Rebase it onto ${integration} yourself, `
      + `run the verification chain, and report done again.`;
    await awaitMark(lnO.slot, (d) => d.sent);
    const rowsO = (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${lnO.branch}]`));
    const histO = ((await (await get(`/api/slots/${lnO.slot}/history`)).json()) as
      { history: { text: string }[] }).history
      .filter((h) => h.text.includes(`[fleet land verdict — ${lnO.branch}]`));
    // where they first differ, so a failure prints the byte and not "false"
    const firstDiff = (a: string, b: string): string => {
      if (a === b) return "identical";
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return `offset ${i}: got ${JSON.stringify(a.slice(i, i + 60))} want ${JSON.stringify(b.slice(i, i + 60))}`;
    };
    check("land verdict receiver: an OWNER land is unchanged to the byte — same text, same pane, same two ledger lines",
      rowsO.length === 1 && rowsO[0]?.slot === lnO.slot && rowsO[0]?.source === "auto"
        && rowsO[0]?.text === expectedO && histO.length === 1 && histO[0]?.text === expectedO,
      JSON.stringify({ rows: rowsO.length, slot: rowsO[0]?.slot, source: rowsO[0]?.source,
        history: histO.length, diff: firstDiff(rowsO[0]?.text ?? "", expectedO) }));
    // …and the machine-readable half of "same receiver": an owner land records NO receiver at all,
    // which is what makes an absent field mean „[Zitat entfernt]“ for every row written before it existed.
    const markO = await verdictMark(lnO.slot);
    const rowO = ((await (await get(`/api/slots/${lnO.slot}/merge`)).json()) as
      { last: { verdictTo?: unknown } | null }).last;
    check("land verdict receiver: an owner land records no receiver — absent is the lane, and stays the lane",
      markO?.sent === true && rowO !== null && rowO.verdictTo === undefined,
      JSON.stringify({ mark: markO, verdictTo: rowO?.verdictTo ?? null }));
    await dropLane(lnO);
    await setMergeMode("do");

    // (viii) THE PERSISTED RECEIVER, and the four ways a restored row can name one. The tick's
    // retry (FACT 3) has no job frame to inherit an actor from, so it reads the receiver off the
    // ROW — which is the whole reason the field is persisted. Four rows are planted at once and
    // the SAME tick decides all four, so the discrimination is real rather than four timings:
    //   · a row with NO receiver is the legacy bestand and goes to the lane, exactly as today;
    //   · a row with a TORN receiver is dropped whole by the loader — half an attribution is a
    //     different claim, not a weaker one — and therefore also goes to the lane;
    //   · a row naming a receiver that is GONE goes NOWHERE. Not to the lane: falling back is
    //     precisely the paste this cut removes, so it is booked as undeliverable and stays readable.
    //   · and a row naming a receiver whose SLOT WAS RECYCLED — the shape the incident's own worry
    //     is about, and a different arm of the check from the one above: the Program is there and
    //     still bound to the occupant that asked, but that occupant is no longer in the slot. A
    //     stranger must not be handed another session's answer, and neither must the lane.
    const lnLegacyTo = await markerLane("verdict-legacy-to", "lane work with a VERIFYBAD marker\n");
    const lnTornTo = await markerLane("verdict-torn-to", "lane work with a VERIFYBAD marker\n");
    const lnGoneTo = await markerLane("verdict-gone-to", "lane work with a VERIFYBAD marker\n");
    const lnRecycledTo = await markerLane("verdict-recycled-to", "lane work with a VERIFYBAD marker\n");
    // (ix) THE BATON, planted in the same restart (2026-09-14). Measured 2026-09-13 17:2x: a red
    // verdict pinned to a Program-MAIN that SUCCEEDED while the gate ran booked `receiver-gone` twice,
    // and the successor learned of it only by re-arming a watch by hand. Three rows name three
    // predecessors of ONE live successor (`lnHeir`), and only one of them may reach it:
    //   · SUCCEEDED — its holding ended by `succeed`, straight into the live binding: delivered there;
    //   · KILLED — its holding ended by `retire` (what an owner kill writes): receiver-gone;
    //   · BROKEN — it succeeded, but the holding it handed to was killed before the current binding:
    //     receiver-gone. This is the arm a rule that only reads the asker's own entry would fail.
    const lnSucceededTo = await markerLane("verdict-succeeded-to", "lane work with a VERIFYBAD marker\n");
    const lnKilledTo = await markerLane("verdict-killed-to", "lane work with a VERIFYBAD marker\n");
    const lnBrokenTo = await markerLane("verdict-broken-to", "lane work with a VERIFYBAD marker\n");
    const lnHeir = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    // the recycled arm needs a Program that EXISTS and is still bound to the occupant that asked.
    // Minted through the owner route so its content is the real validated shape; only the two
    // fields no route may write — `status` and the `main` binding — are set in the plant below.
    const recyclProg = ((await (await post("/api/programs", {
      title: "verdict receiver fixture", intent: "hold a binding a recycled receiver can be measured against",
      successCriterion: "the planted receiver resolves to a slot that is no longer its occupant",
      nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    })).json()) as { program?: { id: string } }).program?.id ?? "";
    const heirProg = ((await (await post("/api/programs", {
      title: "verdict successor fixture", intent: "hold a lineage a succeeded receiver can be followed along",
      successCriterion: "the planted receiver resolves to the live successor only through an unbroken succeed chain",
      nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    })).json()) as { program?: { id: string } }).program?.id ?? "";
    const plantedTo = [lnLegacyTo, lnTornTo, lnGoneTo, lnRecycledTo, lnSucceededTo, lnKilledTo, lnBrokenTo];
    for (const ln of plantedTo) {
      await settleForMerge(ln.slot);
      await post(`/api/slots/${ln.slot}/merge`, {});
      await waitMerge(ln.slot);
      await awaitMark(ln.slot, (d) => d.sent);
    }
    const beforeTo = await Promise.all(plantedTo.map(async (ln) => (await verdictSends(ln.branch)).length));
    check("land verdict receiver setup: all seven planted lanes were told exactly once before the plant",
      beforeTo.every((n) => n === 1) && !!recyclProg && !!heirProg,
      JSON.stringify({ sends: beforeTo, program: recyclProg, heir: heirProg }));
    // killing the scratch server before editing its scratch fleet.json makes the plant
    // deterministic — no process can overwrite it (the ACP-03 Q4 fixture's discipline)
    await stopSrv();
    const toState = (await Bun.file(`${ROOT}/fleet.json`).json()) as
      { merges?: Record<string, Record<string, unknown>>;
        programs?: Record<string, unknown>[];
        slots?: Record<string, { openedAt?: number; sessionId?: string | null }> };
    const replant = { at: Date.now(), attempts: 1, sent: false, kind: "review" };
    const rowLegacy = toState.merges?.[String(lnLegacyTo.slot)];
    const rowTorn = toState.merges?.[String(lnTornTo.slot)];
    const rowGone = toState.merges?.[String(lnGoneTo.slot)];
    const rowRecycled = toState.merges?.[String(lnRecycledTo.slot)];
    // openedAt 1 is an occupant no live slot can be: the binding still names it, the slot does not.
    const recyclRow = toState.programs?.find((p) => (p as { id?: string }).id === recyclProg);
    if (recyclRow) {
      // the loader refuses an active row without both stamps, so the plant supplies exactly the
      // two fields the lifecycle demands and nothing more
      recyclRow.status = "active";
      recyclRow.confirmedAt = Date.now();
      recyclRow.activatedAt = Date.now();
      recyclRow.main = { slot: lnRecycledTo.slot, openedAt: 1, sessionId: null, boundAt: 1 };
    }
    if (rowRecycled) {
      rowRecycled.verdictDelivery = { ...replant };
      rowRecycled.verdictTo = { slot: lnRecycledTo.slot, program: recyclProg, task: "0".repeat(24),
        occupant: { openedAt: 1, sessionId: null } };
    }
    if (rowLegacy) rowLegacy.verdictDelivery = { ...replant };
    if (rowTorn) {
      rowTorn.verdictDelivery = { ...replant };
      // torn on every field at once, occupant included: an occupant KEY that is present but
      // unreadable is a torn row, not the (legitimate) "binding was unreadable" row
      rowTorn.verdictTo = { slot: "not-a-slot", program: 7, task: "", occupant: { openedAt: "later" } };
    }
    if (rowGone) {
      rowGone.verdictDelivery = { ...replant };
      rowGone.verdictTo = { slot: lnGoneTo.slot, program: "0".repeat(24), task: "0".repeat(24),
        occupant: { openedAt: 1, sessionId: null } };
    }
    // the baton plant: ONE Program, bound to the live heir, whose lineage holds the three
    // predecessors in the order their story needs — broken (succeeded into the killed one), killed,
    // succeeded (rebound after the kill, then handed on by succeed to the heir)
    const heirOcc = toState.slots?.[String(lnHeir.slot)];
    const heirOpenedAt = typeof heirOcc?.openedAt === "number" ? heirOcc.openedAt : 0;
    const heirRow = toState.programs?.find((p) => (p as { id?: string }).id === heirProg);
    const held = (slot: number, openedAt: number, via: string, endedBy: string | null) =>
      ({ slot, openedAt, sessionId: null, boundAt: openedAt, via, endedAt: endedBy ? openedAt + 1 : null, endedBy });
    if (heirRow && heirOpenedAt > 0) {
      heirRow.status = "active";
      heirRow.confirmedAt = Date.now();
      heirRow.activatedAt = Date.now();
      heirRow.main = { slot: lnHeir.slot, openedAt: heirOpenedAt, sessionId: heirOcc?.sessionId ?? null, boundAt: 4 };
      heirRow.lineage = { v: 1, dropped: 0, entries: [
        held(lnBrokenTo.slot, 1, "bootstrap", "succeed"),
        held(lnKilledTo.slot, 2, "succeed", "retire"),
        held(lnSucceededTo.slot, 3, "rebound", "succeed"),
        { ...held(lnHeir.slot, heirOpenedAt, "succeed", null), sessionId: heirOcc?.sessionId ?? null, boundAt: 4 },
      ] };
    }
    const batonRows = [[lnSucceededTo, 3], [lnKilledTo, 2], [lnBrokenTo, 1]] as const;
    for (const [ln, openedAt] of batonRows) {
      const row = toState.merges?.[String(ln.slot)];
      if (!row) continue;
      row.verdictDelivery = { ...replant };
      row.verdictTo = { slot: ln.slot, program: heirProg, task: "0".repeat(24), occupant: { openedAt, sessionId: null } };
    }
    check("land verdict receiver setup: the seven persisted rows exist, were replanted as owed-a-retry, and both fixture bindings are in place",
      !!rowLegacy && !!rowTorn && !!rowGone && !!rowRecycled && !!recyclRow && !!heirRow && heirOpenedAt > 0
        && batonRows.every(([ln]) => !!toState.merges?.[String(ln.slot)]),
      JSON.stringify({ merges: Object.keys(toState.merges ?? {}), program: !!recyclRow, heir: !!heirRow, heirOpenedAt }));
    await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(toState, null, 2));
    // THE TICK IS SLOWED FOR THIS ONE RESTART, and it is a precondition rather than a convenience:
    // boot stamps every pane's `lastOutput` to boot time (unknown is never permission), so with the
    // suite's 250ms cadence both remaining attempts would burn against canDeliver's 3s busy gate
    // within the first second and every row below would read "silent" for a reason that has nothing
    // to do with its receiver. One tick at ~6s, after the panes are idle again, measures the
    // receiver and nothing else. Restored to the suite's cadence at the end of the block.
    await restartSrv({ FLEET_AUTOS_TICK_MS: "6000" });
    const sentAgain = async (ln: { slot: number; branch: string }): Promise<number> => {
      for (let i = 0; i < 600; i++) {
        if ((await verdictSends(ln.branch)).length > 1) break;
        await Bun.sleep(50);
      }
      return (await verdictSends(ln.branch)).length;
    };
    const legacyAgain = await sentAgain(lnLegacyTo);
    const tornAgain = await sentAgain(lnTornTo);
    const legacyRows = (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${lnLegacyTo.branch}]`));
    const tornRow = ((await (await get(`/api/slots/${lnTornTo.slot}/merge`)).json()) as
      { last: { verdictTo?: unknown } | null }).last;
    check("land verdict receiver: a restored row with NO receiver is the legacy bestand — it loads and goes to the lane",
      legacyAgain === 2 && legacyRows.every((e) => e.slot === lnLegacyTo.slot),
      JSON.stringify({ sends: legacyAgain, slots: legacyRows.map((e) => e.slot) }));
    check("land verdict receiver: a TORN receiver is dropped whole at load, never repaired field-wise, and the row goes to the lane",
      tornAgain === 2 && tornRow !== null && tornRow.verdictTo === undefined,
      JSON.stringify({ sends: tornAgain, verdictTo: tornRow?.verdictTo ?? null }));
    // the third one is the SILENCE, and it is asserted after the other two have already moved —
    // the same tick that redelivered them is the tick that refused this one, so "nothing yet" and
    // "nothing ever" are not being confused.
    const goneMark = await awaitMark(lnGoneTo.slot, (d) => d.attempts >= 2);
    const goneSends = await verdictSends(lnGoneTo.branch);
    const goneRow = ((await (await get(`/api/slots/${lnGoneTo.slot}/merge`)).json()) as
      { last: { verdictTo?: { slot?: number; program?: string } } | null }).last;
    const goneAudit = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
      .flatMap((line) => { try { return [JSON.parse(line) as { event?: string; slot?: number; detail?: string }]; } catch { return []; } })
      .filter((r) => r.event === "merge_verdict_undeliverable" && (r.detail ?? "").startsWith(`${lnGoneTo.branch}:`));
    check("land verdict receiver: a receiver that is GONE is told nothing and the LANE is not told either — no fallback",
      goneSends.length === 1 && goneMark?.sent === false && goneMark.gate === "receiver-gone"
        && goneRow?.verdictTo?.slot === lnGoneTo.slot,
      JSON.stringify({ sends: goneSends.length, mark: goneMark, verdictTo: goneRow?.verdictTo ?? null }));
    check("land verdict receiver: the trail NAMES why the verdict went nowhere — the only place that disappearance is written down",
      goneAudit.length === 1 && (goneAudit[0]?.detail ?? "").includes("review")
        && (goneAudit[0]?.detail ?? "").includes("is gone")
        && (goneAudit[0]?.detail ?? "").includes(`lane slot=${lnGoneTo.slot}`),
      JSON.stringify(goneAudit.slice(-2)));
    // …and the arm the incident's own worry names: the Program is there and still bound to the
    // occupant that asked, but that occupant is not in the slot any more. Its own refusal, in its
    // own words — a reader must be able to tell "the program went away" from "the session did".
    const recyclMark = await awaitMark(lnRecycledTo.slot, (d) => d.attempts >= 2);
    const recyclSends = await verdictSends(lnRecycledTo.branch);
    const recyclAudit = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
      .flatMap((line) => { try { return [JSON.parse(line) as { event?: string; detail?: string }]; } catch { return []; } })
      .filter((r) => r.event === "merge_verdict_undeliverable" && (r.detail ?? "").startsWith(`${lnRecycledTo.branch}:`));
    check("land verdict receiver: a MAIN slot recycled between the land and the verdict gets NOTHING, the lane gets nothing, and the trail says which of the two it was",
      recyclSends.length === 1 && recyclMark?.sent === false && recyclMark.gate === "receiver-gone"
        && recyclAudit.length === 1 && (recyclAudit[0]?.detail ?? "").includes("was recycled since the land")
        && !(recyclAudit[0]?.detail ?? "").includes("is gone"),
      JSON.stringify({ sends: recyclSends.length, mark: recyclMark, audit: recyclAudit.slice(-1) }));
    // (ix) the baton. The succeeded row first: its second send lands in the HEIR's pane, never the
    // lane's, and the marker names the heir occupant as the receiver.
    const succMark = await awaitMark(lnSucceededTo.slot, (d) => d.sent || d.attempts >= 2);
    const succRows = (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${lnSucceededTo.branch}]`));
    type Receiver = { slot?: number; openedAt?: number };
    const succReceiver = (succMark as (VerdictDelivery & { receiver?: Receiver }) | null)?.receiver ?? null;
    check("land verdict receiver: a MAIN that SUCCEEDED between the land and the verdict hands it to the live successor — sent, receiver = successor, lane told nothing",
      succMark?.sent === true && succMark.attempts === 2 && succRows.length === 2
        && succRows[1]?.slot === lnHeir.slot && succRows[1]?.source === "auto"
        && succReceiver?.slot === lnHeir.slot && succReceiver.openedAt === heirOpenedAt,
      JSON.stringify({ mark: succMark, heir: { slot: lnHeir.slot, openedAt: heirOpenedAt },
        rows: succRows.map((e) => ({ slot: e.slot, source: e.source })) }));
    const batonAudit = (branch: string): { event?: string; slot?: number; detail?: string }[] =>
      readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
        .flatMap((line) => { try { return [JSON.parse(line) as { event?: string; slot?: number; detail?: string }]; } catch { return []; } })
        .filter((r) => r.event?.startsWith("merge_verdict_") && (r.detail ?? "").startsWith(`${branch}:`));
    check("land verdict receiver: the trail names the successor delivery as one, with both slots",
      batonAudit(lnSucceededTo.branch).some((r) => r.event === "merge_verdict_sent" && r.slot === lnHeir.slot
        && (r.detail ?? "").includes(`successor of slot ${lnSucceededTo.slot} by succeed`)),
      JSON.stringify(batonAudit(lnSucceededTo.branch).slice(-2)));
    // …and the counter-probes: the same heir, the same Program, the same tick — the only difference
    // is how the asker's holding (or the one after it) ended.
    for (const [ln, why] of [[lnKilledTo, "its holding ended by an owner kill (retire)"],
      [lnBrokenTo, "it succeeded, but the holding it handed to was killed before the current binding"]] as const) {
      const mark = await awaitMark(ln.slot, (d) => d.sent || d.attempts >= 2);
      const sends = await verdictSends(ln.branch);
      const rows = (await plogRead()).filter((e) => e.text.includes(`[fleet land verdict — ${ln.branch}]`));
      const trail = batonAudit(ln.branch).filter((r) => r.event === "merge_verdict_undeliverable");
      check(`land verdict receiver: an asker whose ${why} stays receiver-gone — the heir and the lane are told nothing`,
        mark?.sent === false && mark.gate === "receiver-gone" && mark.attempts === 2 && sends.length === 1
          && !rows.some((e) => e.slot === lnHeir.slot)
          && (mark as VerdictDelivery & { receiver?: Receiver }).receiver === undefined
          && trail.length === 1 && (trail[0]?.detail ?? "").includes("is no longer bound to the occupant that asked"),
        JSON.stringify({ mark, sends: sends.length, rows: rows.map((e) => e.slot), trail: trail.slice(-1) }));
    }
    const lnOrphan = await markerLane("verdict-program-orphan", "lane work with a VERIFYBAD marker\n");
    const lnNoOrch = await markerLane("verdict-program-no-orch", "lane work with a VERIFYBAD marker\n");
    for (const ln of [lnOrphan, lnNoOrch]) {
      await settleForMerge(ln.slot);
      await post(`/api/slots/${ln.slot}/merge`, {});
      await waitMerge(ln.slot);
      await awaitMark(ln.slot, (d) => d.sent);
    }
    const mainSlot = await freeSlot();
    const mainOpen = mainSlot ? await post(`/api/slots/${mainSlot}/open`, { cwd: REPO, label: "orphan-verdict-main" }) : null;
    const orchSlot = receiverA;
    const orchLabel = await post(`/api/slots/${orchSlot}/rename`, { label: "🎛 Orchestrator" });
    const orchCat = await catPane(`s${orchSlot}`);
    const orphanProgram = ((await (await post("/api/programs", {
      title: "orphan verdict fixture", intent: "a MAIN killed before its red verdict returns",
      successCriterion: "the unique Orchestratorin sees the loss once", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    })).json()) as { program?: { id: string } }).program?.id ?? "";
    const noOrchProgram = ((await (await post("/api/programs", {
      title: "orphan verdict without receiver", intent: "a MAIN killed without a unique Orchestratorin",
      successCriterion: "the audit names escalation none", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    })).json()) as { program?: { id: string } }).program?.id ?? "";
    check("program verdict orphan setup: MAIN and labelled Orchestratorin are distinct live occupants",
      !!mainOpen?.ok && orchLabel.ok && orchCat && !!orphanProgram && !!noOrchProgram,
      JSON.stringify({ mainSlot, orchSlot, mainOpen: mainOpen?.status, orchLabel: orchLabel.status,
        orchCat, orphanProgram, noOrchProgram }));
    await stopSrv();
    const orphanState = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as {
      merges?: Record<string, Record<string, unknown>>; programs?: Record<string, unknown>[];
      slots?: Record<string, { openedAt?: number; sessionId?: string | null }> };
    const mainOcc = orphanState.slots?.[String(mainSlot)];
    const orphanBinding = { slot: mainSlot, openedAt: mainOcc?.openedAt ?? 0,
      sessionId: mainOcc?.sessionId ?? null, boundAt: Date.now() - 1000 };
    for (const id of [orphanProgram, noOrchProgram]) {
      const program = orphanState.programs?.find((p) => (p as { id?: string }).id === id);
      if (program) Object.assign(program, { status: "active", confirmedAt: Date.now() - 2000,
        activatedAt: Date.now() - 1000, main: orphanBinding });
    }
    const orphanRow = orphanState.merges?.[String(lnOrphan.slot)];
    if (orphanRow) {
      orphanRow.verdictDelivery = { ...replant, attempts: 0 };
      orphanRow.verdictTo = { slot: mainSlot, program: orphanProgram, task: "0".repeat(24),
        occupant: { openedAt: orphanBinding.openedAt, sessionId: orphanBinding.sessionId } };
    }
    check("program verdict orphan setup: persisted red verdict and active Program bind the MAIN before owner kill",
      !!orphanRow && orphanBinding.openedAt > 0 && orphanState.programs?.some((p) =>
        (p as { id?: string }).id === orphanProgram && p.status === "active") === true,
      JSON.stringify({ row: !!orphanRow, main: orphanBinding }));
    writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(orphanState, null, 2));
    await restartSrv({ FLEET_AUTOS_TICK_MS: "6000" });
    await post(`/api/slots/${mainSlot}/kill`, {});
    const orphanMark = await awaitMark(lnOrphan.slot, (d) => d.attempts >= 2);
    const orphanVerdict = ((await (await get(`/api/slots/${lnOrphan.slot}/merge`)).json()) as
      { last: { landed?: boolean } | null }).last;
    const orphanMessages = async () => (((await (await get(`/api/slots/${orchSlot}/history`)).json()) as
      { history?: { text: string }[] }).history ?? []).filter((h) => h.text.includes(lnOrphan.branch));
    let notices = await orphanMessages();
    for (let i = 0; i < 120 && notices.length === 0; i++) {
      await Bun.sleep(100);
      notices = await orphanMessages();
    }
    const orphanAudit = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as { event?: string; path?: string; programEventId?: string; detail?: string });
    const orphanKey = orphanAudit.filter((r) => r.event === "send" && r.path === "program-event-orphan"
      && r.programEventId?.includes(lnOrphan.branch));
    check("program verdict orphan: owner-killed MAIN sends exactly one labelled Orchestratorin hint across two retries",
      orphanVerdict?.landed === false && orphanMark?.sent === false
        && orphanMark.gate === "receiver-gone" && orphanMark.attempts === 2
        && notices.length === 1 && orphanKey.length === 1 && notices[0]!.text.includes(orphanProgram)
        && notices[0]!.text.includes("review") && notices[0]!.text.includes(`Lane-Slot ${lnOrphan.slot}`)
        && notices[0]!.text.includes("der Hinweis erteilt kein Recht")
        && orphanAudit.some((r) => r.event === "merge_verdict_undeliverable"
          && r.detail?.startsWith(`${lnOrphan.branch}:`) && r.detail.includes("escalation orchestrator")),
      JSON.stringify({ mark: orphanMark, notices, sends: orphanKey.length }));
    await post(`/api/slots/${orchSlot}/rename`, { label: "merge-receiver" });
    await stopSrv();
    const noOrchState = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { merges?: Record<string, Record<string, unknown>> };
    const noOrchRow = noOrchState.merges?.[String(lnNoOrch.slot)];
    if (noOrchRow) {
      noOrchRow.verdictDelivery = { ...replant };
      noOrchRow.verdictTo = { slot: mainSlot, program: noOrchProgram, task: "0".repeat(24),
        occupant: { openedAt: orphanBinding.openedAt, sessionId: orphanBinding.sessionId } };
    }
    writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(noOrchState, null, 2));
    await restartSrv({ FLEET_AUTOS_TICK_MS: "6000" });
    const noOrchMark = await awaitMark(lnNoOrch.slot, (d) => d.attempts >= 2);
    const noOrchAudit = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as { event?: string; path?: string; programEventId?: string; detail?: string });
    check("program verdict orphan: no unique living Orchestratorin sends nothing and audits escalation none",
      noOrchMark?.gate === "receiver-gone" && noOrchAudit.some((r) =>
        r.event === "merge_verdict_undeliverable" && r.detail?.startsWith(`${lnNoOrch.branch}:`)
          && r.detail.includes("escalation none"))
        && !noOrchAudit.some((r) => r.event === "send" && r.path === "program-event-orphan"
          && r.programEventId?.includes(lnNoOrch.branch)),
      JSON.stringify({ mark: noOrchMark, audit: noOrchAudit.filter((r) => r.detail?.includes(lnNoOrch.branch)).slice(-2) }));
    for (const ln of [lnOrphan, lnNoOrch]) await dropLane(ln);
    for (const ln of [...plantedTo, lnHeir]) await dropLane(ln);
    await restartSrv(); // back to the suite's own cadence for everything after this block
  }

  // Per-task integration base plus the owner repair for lanes that were already open when the
  // target changed. Both land through the ordinary merge route; neither changes repoBases.
  {
    await restartSrv({ FLEET_POSTLAND_AUDIT_CMD: "printf 'ALL PASS\\n'", FLEET_AUDIT_HELPER_GRACE_MS: "0" });
    spawnSync("git", ["-C", REPO, "branch", "-D", "overhaul"]);
    const mainBefore = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
    spawnSync("git", ["-C", REPO, "branch", "overhaul", mainBefore]);
    const missing = await post("/api/tasks", {
      text: "per-task base missing branch refusal", repo: REPO, queue: false, base: "overhaul-missing",
    });
    const missingBody = (await missing.json()) as { error?: string };
    check("integration base: filing refuses a missing branch with a loud 4xx and no main fallback",
      missing.status === 400 && (missingBody.error ?? "").includes("base branch does not exist"),
      `${missing.status} ${JSON.stringify(missingBody)}`);
    const staleFiledR = await post("/api/tasks", {
      text: "per-task base removed before dispatch", repo: REPO, queue: false, base: "overhaul",
    });
    const staleFiled = (await staleFiledR.json()) as { task?: { id?: string }; error?: string };
    spawnSync("git", ["-C", REPO, "branch", "-D", "overhaul"]);
    const staleDispatch = staleFiled.task?.id ? await post(`/api/tasks/${staleFiled.task.id}/dispatch`, {}) : null;
    const staleBody = staleDispatch ? (await staleDispatch.json()) as { error?: string } : null;
    check("integration base: dispatch refuses a task whose filed branch disappeared with a loud 4xx",
      staleFiledR.ok && staleDispatch?.status === 400 && (staleBody?.error ?? "").includes("base branch does not exist"),
      JSON.stringify({ filed: staleFiledR.status, dispatch: staleDispatch?.status, body: staleBody }));
    if (staleFiled.task?.id) await post(`/api/tasks/${staleFiled.task.id}/delete`, {});
    spawnSync("git", ["-C", REPO, "branch", "overhaul", mainBefore]);

    const filedR = await post("/api/tasks", {
      text: "per-task overhaul integration base", repo: REPO, queue: false, base: "overhaul",
    });
    const filed = (await filedR.json()) as { task?: { id?: string; base?: string }; error?: string };
    const dispatchR = filed.task?.id ? await post(`/api/tasks/${filed.task.id}/dispatch`, {}) : null;
    const dispatched = dispatchR ? (await dispatchR.json()) as { slot?: number; branch?: string; error?: string } : null;
    const sessions = (await (await get("/api/sessions")).json()) as {
      slots: { id: number; cwd: string | null; worktree?: { base?: string; baseSha?: string } }[];
    };
    const taskLane = sessions.slots.find((s) => s.id === dispatched?.slot);
    const taskFork = taskLane?.cwd
      ? spawnSync("git", ["-C", taskLane.cwd, "rev-parse", "HEAD"]).stdout.toString().trim() : "";
    const overhaulBefore = spawnSync("git", ["-C", REPO, "rev-parse", "overhaul"]).stdout.toString().trim();
    check("integration base: a task carries overhaul into LaneRef and forks at its tip",
      filedR.ok && filed.task?.base === "overhaul" && dispatchR?.ok === true
        && taskLane?.worktree?.base === "overhaul" && taskFork === overhaulBefore,
      JSON.stringify({ filed, dispatched, lane: taskLane?.worktree, taskFork, overhaulBefore }));
    let taskLand: { merge: number; gone: boolean; laneTip: string; overhaulAfter: string; mainAfter: string;
      one: ReturnType<typeof landedAsOne> } | null = null;
    if (taskLane?.cwd && dispatched?.slot) {
      await Bun.write(`${taskLane.cwd}/overhaul-task.txt`, "task base overhaul\n");
      spawnSync("git", ["-C", taskLane.cwd, "add", "overhaul-task.txt"]);
      spawnSync("git", ["-C", taskLane.cwd, "commit", "-qm", "task lands on overhaul"]);
      const laneTip = spawnSync("git", ["-C", taskLane.cwd, "rev-parse", "HEAD"]).stdout.toString().trim();
      await settleForMerge(dispatched.slot);
      const mergeR = await post(`/api/slots/${dispatched.slot}/merge`, {});
      const verdict = await waitMerge(dispatched.slot);
      const overhaulAfter = spawnSync("git", ["-C", REPO, "rev-parse", "overhaul"]).stdout.toString().trim();
      const mainAfter = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
      taskLand = { merge: mergeR.status, gone: verdict.gone, laneTip, overhaulAfter, mainAfter, one: landedAsOne(REPO, "overhaul") };
    }

    const retargetMainFork = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
    const openR = await post("/api/lanes", { repo: REPO });
    const open = (await openR.json()) as { slot?: number; cwd?: string; branch?: string; error?: string };
    const openFork = open.cwd
      ? spawnSync("git", ["-C", open.cwd, "rev-parse", "HEAD"]).stdout.toString().trim() : "";
    if (open.cwd) {
      await Bun.write(`${open.cwd}/retargeted-lane.txt`, "opened on main, lands on overhaul\n");
      spawnSync("git", ["-C", open.cwd, "add", "retargeted-lane.txt"]);
      spawnSync("git", ["-C", open.cwd, "commit", "-qm", "retarget open lane to overhaul"]);
    }
    const retargetR = open.slot ? await post(`/api/slots/${open.slot}/base`, { base: "overhaul" }) : null;
    const retarget = retargetR ? (await retargetR.json()) as
      { ok?: boolean; base?: string; baseSha?: string; baseTip?: string; error?: string } : null;
    const common = open.branch
      ? spawnSync("git", ["-C", REPO, "merge-base", open.branch, "overhaul"]).stdout.toString().trim() : "";
    check("integration base: an open main-forked lane can be retargeted with its real common fork anchor",
      openR.ok && openFork === retargetMainFork && retargetR?.ok === true && retarget?.base === "overhaul"
        && retarget.baseSha === common && retarget.baseTip === spawnSync("git", ["-C", REPO, "rev-parse", "overhaul"]).stdout.toString().trim(),
      JSON.stringify({ open, openFork, retargetMainFork, retarget, common }));
    let retargetLand: { merge: number; gone: boolean; finalTip: string; mainAfter: string;
      auditRow: { main?: string; mainSha?: string; covers?: { branch?: string; mainAfter?: string }[] } | null } | null = null;
    if (open.slot && open.cwd) {
      await settleForMerge(open.slot);
      const mergeR = await post(`/api/slots/${open.slot}/merge`, {});
      const verdict = await waitMerge(open.slot);
      const finalTip = spawnSync("git", ["-C", REPO, "rev-parse", "overhaul"]).stdout.toString().trim();
      const mainAfter = spawnSync("git", ["-C", REPO, "rev-parse", "main"]).stdout.toString().trim();
      let auditRow: { main?: string; mainSha?: string;
        covers?: { branch?: string; mainAfter?: string }[] } | null = null;
      try {
        auditRow = await until(async () => {
          const body = (await (await get("/api/post-land-audits?limit=20")).json()) as {
            audits?: { main?: string; mainSha?: string;
              covers?: { branch?: string; mainAfter?: string }[] }[];
          };
          return body.audits?.find((r) => r.main === "overhaul" && r.mainSha === finalTip) ?? null;
        }, { timeoutMs: 3_000, what: "post-land audit row for the overhaul tip" });
      } catch { /* the assertion below reports the missing audit as this check's own failure */ }
      retargetLand = { merge: mergeR.status, gone: verdict.gone, finalTip, mainAfter, auditRow };
    }
    check("integration base: task and retargeted lanes land on overhaul; main stays byte-identical and audit names the tip",
      taskLand?.merge === 200 && taskLand.gone && taskLand.one.ok && taskLand.one.from === taskLand.laneTip
        && taskLand.overhaulAfter === taskLand.one.tip
        && taskLand.mainAfter === mainBefore && retargetLand?.merge === 200 && retargetLand.gone
        && retargetLand.finalTip.length > 0 && retargetLand.mainAfter === mainBefore
        && retargetLand.auditRow?.main === "overhaul" && retargetLand.auditRow.mainSha === retargetLand.finalTip
        && retargetLand.auditRow.covers?.some((cover) =>
          cover.branch === open.branch && cover.mainAfter === retargetLand?.finalTip) === true,
      JSON.stringify({ taskLand, retargetLand, mainBefore }));
    spawnSync("git", ["-C", REPO, "branch", "-D", "overhaul"]);
    await stopSrv();
    rmSync(`${ROOT}/post-land-audits.jsonl`, { force: true });
    rmSync(`${ROOT}/post-land-audits.jsonl.1`, { force: true });
    rmSync(`${ROOT}/post-land-audit-queue.json`, { force: true });
    await restartSrv();
  }

  // The owner route above and the bound MAIN's self-land door must use the same LaneRef base.
  // REPO2 has its own verify entry, which lets a guarded self-land reach the actual merge job.
  {
    if (!existsSync(`${REPO2}/AGENTS.md`)) {
      writeFileSync(`${REPO2}/AGENTS.md`, "# Throwaway repository contract\nUse this repository own commands and evidence.\n");
      spawnSync("git", ["-C", REPO2, "add", "AGENTS.md"]);
      spawnSync("git", ["-C", REPO2, "commit", "-qm", "root contract"]);
    }
    const mainBefore = spawnSync("git", ["-C", REPO2, "rev-parse", "main"]).stdout.toString().trim();
    spawnSync("git", ["-C", REPO2, "branch", "overhaul", mainBefore]);
    const programR = await post("/api/programs", {
      title: "Overhaul self-land base", intent: "Land a lane on its selected base.",
      successCriterion: "Overhaul advances and main stays fixed.", nonGoals: [], decisions: [],
      evidence: [], openQuestions: [],
    });
    const program = (await programR.json()) as { program?: { id: string }; error?: string };
    const programId = program.program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "guarded" } }) : null;
    const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> };
    const mainToken = boot?.slot ? state.slots?.[String(boot.slot)]?.selfToken ?? "" : "";
    check("integration base self-land setup: a guarded MAIN is bound in the verified repo",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true
        && promotionR?.ok === true && /^[0-9a-f]{32}$/.test(mainToken),
      JSON.stringify({ program: programR.status, confirm: confirmR?.status, activate: activateR?.status,
        boot: bootR?.status, bootError: boot?.error, promotion: promotionR?.status, tokenLength: mainToken.length }));
    const taskR = await post("/api/tasks", {
      text: "guarded self-land on overhaul", repo: REPO2, programId, queue: false, base: "overhaul",
    });
    const task = (await taskR.json()) as { task?: { id: string }; error?: string };
    const rowId = task.task?.id ?? "";
    const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
    const dispatch = dispatchR ? (await dispatchR.json()) as { slot?: number; error?: string } : null;
    const laneSlot = dispatch?.slot ?? 0;
    const session = (await (await get("/api/sessions")).json()) as {
      slots: { id: number; cwd: string | null; worktree?: { base?: string } }[];
    };
    const lane = session.slots.find((s) => s.id === laneSlot);
    if (lane?.cwd) {
      writeFileSync(`${lane.cwd}/overhaul-self-land.txt`, "land on overhaul\n");
      spawnSync("git", ["-C", lane.cwd, "add", "overhaul-self-land.txt"]);
      spawnSync("git", ["-C", lane.cwd, "commit", "-qm", "guarded self-land on overhaul"]);
    }
    let ready = false;
    try {
      ready = await until(async () => {
        const brief = (await plogRead()).some((e) => e.cwd === lane?.cwd && e.source === "auto");
        const sx = (await (await get("/api/sessions")).json()) as {
          now: number; slots: { id: number; lastOutput: number; git: { dirty: number; ahead: number } | null }[];
        };
        const current = sx.slots.find((s) => s.id === laneSlot);
        return brief && !!current?.lastOutput && !!current.git && current.git.dirty === 0
          && current.git.ahead > 0 && sx.now - current.lastOutput >= 1500;
      }, { timeoutMs: 30_000, stepMs: 100, what: "overhaul self-land lane done-looking" });
    } catch { /* setup check below names the missing precondition */ }
    check("integration base self-land setup: the dispatched lane carries overhaul and is done-looking",
      taskR.ok && dispatchR?.ok === true && lane?.worktree?.base === "overhaul" && ready,
      JSON.stringify({ task: taskR.status, dispatch: dispatchR?.status, error: dispatch?.error,
        laneBase: lane?.worktree?.base, ready }));
    const landR = rowId && mainToken ? await fetch(`${BASE}/api/self/tasks/${rowId}/land`, {
      method: "POST", headers: { "x-fleet-self-token": mainToken },
    }) : null;
    const land = landR ? (await landR.json()) as { running?: boolean; error?: string } : null;
    let done = false;
    try {
      done = await until(async () => {
        const rows = (await (await get("/api/tasks")).json()) as { tasks: { id: string; status: string }[] };
        return rows.tasks.some((r) => r.id === rowId && r.status === "done");
      }, { timeoutMs: 20_000, stepMs: 100, what: "overhaul self-land row done" });
    } catch { /* the land check reports the missing terminal state */ }
    const overhaulAfter = spawnSync("git", ["-C", REPO2, "rev-parse", "overhaul"]).stdout.toString().trim();
    const mainAfter = spawnSync("git", ["-C", REPO2, "rev-parse", "main"]).stdout.toString().trim();
    const noteRaw = spawnSync("git", ["-C", REPO2, "notes", "--ref=fleet/land", "show", overhaulAfter]);
    let note: { base?: string; actor?: { kind?: string } } | null = null;
    try { note = JSON.parse(noteRaw.stdout.toString()) as { base?: string; actor?: { kind?: string } }; }
    catch { /* checked below */ }
    check("integration base self-land: guarded MAIN lands on overhaul, main stays byte-identical, note names base",
      landR?.ok === true && land?.running === true && done && overhaulAfter !== mainBefore
        && mainAfter === mainBefore && noteRaw.status === 0 && note?.base === "overhaul"
        && note.actor?.kind === "main",
      JSON.stringify({ land: landR?.status, error: land?.error, done, mainBefore, mainAfter,
        overhaulAfter, note: noteRaw.status === 0 ? note : noteRaw.stderr.toString().slice(0, 120) }));
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
    spawnSync("git", ["-C", REPO2, "branch", "-D", "overhaul"]);
  }

  // a9629daa · THE SQUASH LAND. A bound MAIN lands a three-commit lane with {"squash":true}: main
  // gains exactly ONE commit S, S^{tree} is the gated tree, the subject names the row and the first
  // ZIEL sentence, the body quotes the lane's complete report and its subjects, every distinct
  // Co-Authored-By survives once, the series stays under refs/fleet/lane-history/<branch>/1, and the
  // note and the outcome row say how many commits S stands for. The land WITHOUT the switch is the
  // overhaul block above, which still lands as it always did.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const mainBefore = git2("rev-parse", "main");
    const programR = await post("/api/programs", {
      title: "Squash land", intent: "Land a live lane as one commit.",
      successCriterion: "Main gains one commit per land.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false,
      text: "Squash-Land fasst die Serie zusammen. Dieser zweite Satz bleibt aus dem Betreff." });
    const rowId = ((await taskR.json()) as { task?: { id: string } }).task?.id ?? "";
    const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
    const laneSlot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
    const lane = ((await (await get("/api/sessions")).json()) as {
      slots: { id: number; cwd: string | null; worktree?: { branch?: string } }[];
    }).slots.find((s) => s.id === laneSlot);
    const branch = lane?.worktree?.branch ?? "";
    const commits: [string, string][] = [
      ["sq1.txt", "feat(squash): erste Stufe\n\nBody eins.\n\nCo-Authored-By: Ada <ada@example.com>"],
      ["sq2.txt", "fix(squash): zweite Stufe\n\nCo-Authored-By: Ada <ada@example.com>\nCo-Authored-By: Bob <bob@example.com>"],
      ["sq3.txt", "chore: dritte Stufe\n\nCo-Authored-By: Bob <bob@example.com>"],
    ];
    if (lane?.cwd) for (const [file, msg] of commits) {
      writeFileSync(`${lane.cwd}/${file}`, `${file}\n`);
      spawnSync("git", ["-C", lane.cwd, "add", file]);
      spawnSync("git", ["-C", lane.cwd, "commit", "-qm", msg]);
    }
    const reportR = await fetch(`${BASE}/api/self/fleet-report`, { method: "POST",
      headers: { "x-fleet-self-token": tokenOf(laneSlot), "content-type": "application/json" },
      body: JSON.stringify({ status: "complete", text: "SQUASH-REPORT-MARK: drei Stufen, ein Commit." }) });
    // the body quotes the report the MAIN ACCEPTED (261011), so the MAIN accepts it here
    const reportId = reportR.ok ? ((await reportR.json()) as { report?: { id?: string } }).report?.id ?? "" : "";
    const acceptR = reportId ? await fetch(`${BASE}/api/self/fleet-report/${reportId}/accept`, { method: "POST",
      headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body: "{}" }) : null;
    let ready = false;
    try {
      ready = await until(async () => {
        const log = await plogRead();
        const brief = log.some((e) => e.cwd === lane?.cwd && e.source === "auto");
        const sx = (await (await get("/api/sessions")).json()) as {
          now: number; slots: { id: number; lastOutput: number; git: { dirty: number; ahead: number } | null }[];
        };
        const current = sx.slots.find((s) => s.id === laneSlot);
        return brief && !!current?.lastOutput && current.git?.dirty === 0 && current.git.ahead === 3
          && sx.now - current.lastOutput >= 1500 && decisionCarried(log, lane?.cwd, reportId, sx.now);
      }, { timeoutMs: 30_000, stepMs: 100, what: "squash lane done-looking with three commits" });
    } catch { /* the setup check names the missing precondition */ }
    check("squash land setup: a green-only MAIN, a lane with three commits and a complete report the MAIN accepted",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true
        && promotionR?.ok === true && /^[0-9a-f]{32}$/.test(mainToken) && dispatchR?.ok === true
        && branch.length > 0 && reportR.ok && acceptR?.ok === true && ready,
      JSON.stringify({ program: programR.status, boot: bootR?.status, bootError: boot?.error,
        promotion: promotionR?.status, dispatch: dispatchR?.status, branch, report: reportR.status,
        accept: acceptR?.status, ready }));
    const land = (body: string): Promise<Response> => fetch(`${BASE}/api/self/tasks/${rowId}/land`, {
      method: "POST", headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body });
    const notBool = await land('{"squash":"yes"}');
    const foreign = await land('{"squash":true,"repo":"elsewhere"}');
    check("squash land: the land call's body is closed — a non-boolean switch and any other field are 400 and start nothing",
      notBool.status === 400 && foreign.status === 400 && git2("rev-parse", "main") === mainBefore,
      JSON.stringify({ notBool: notBool.status, foreign: foreign.status }));
    const landR = await land('{"squash":true}');
    const started = (await landR.json()) as { running?: boolean; squash?: boolean; error?: string };
    let done = false;
    try {
      done = await until(async () => ((await (await get("/api/tasks")).json()) as {
        tasks: { id: string; status: string }[] }).tasks.some((r) => r.id === rowId && r.status === "done"),
      { timeoutMs: 20_000, stepMs: 100, what: "squash land row done" });
    } catch { /* the land check reports the missing terminal state */ }
    const mainAfter = git2("rev-parse", "main");
    const historyRef = `refs/fleet/lane-history/${branch}/1`;
    const series = git2("rev-parse", "--verify", "--quiet", historyRef);
    const message = git2("log", "-1", "--format=%B", mainAfter);
    const lines = message.split("\n");
    type SquashNote = { squash?: { from?: string; commits?: number; ref?: string } };
    let note: SquashNote | null = null;
    try { note = JSON.parse(git2("notes", "--ref=fleet/land", "show", mainAfter)) as SquashNote; }
    catch { /* checked below */ }
    const outcome = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as {
      outcomes: { branch?: string; commitCount?: number; headSha?: string | null; mainAfter?: string }[];
    }).outcomes.filter((o) => o.branch === branch).at(-1);
    const facts = {
      land: landR.status, started, done, oneCommit: git2("rev-list", "--count", `${mainBefore}..${mainAfter}`),
      parent: git2("rev-parse", `${mainAfter}^`) === mainBefore,
      sameTree: series !== "" && git2("rev-parse", `${mainAfter}^{tree}`) === git2("rev-parse", `${series}^{tree}`),
      seriesCount: series ? git2("rev-list", "--count", `${mainBefore}..${series}`) : "",
      subject: lines[0], coAuthors: lines.filter((l) => /^co-authored-by:/i.test(l)),
      note: note?.squash ?? null, outcome,
    };
    check("squash land: main gains ONE commit whose tree is the gated tree, the three commits stay under refs/fleet/lane-history",
      landR.ok && started.running === true && started.squash === true && done
        && facts.oneCommit === "1" && facts.parent && facts.sameTree && facts.seriesCount === "3",
      JSON.stringify(facts));
    check("squash land: subject <typ>(<bereich>): <taskId> — first ZIEL sentence; body = report + lane subjects; each Co-Authored-By once, in first-seen order",
      facts.subject === `fix(squash): ${rowId} — Squash-Land fasst die Serie zusammen`
        && message.includes("SQUASH-REPORT-MARK: drei Stufen, ein Commit.")
        && message.includes("Lane-Commits (3, ")
        && ["feat(squash): erste Stufe", "fix(squash): zweite Stufe", "chore: dritte Stufe"].every((s) => message.includes(s))
        && JSON.stringify(facts.coAuthors) === JSON.stringify(["Co-Authored-By: Ada <ada@example.com>", "Co-Authored-By: Bob <bob@example.com>"]),
      JSON.stringify({ message: message.slice(0, 800) }));
    check("squash land: the fleet/land note carries squash{from,commits,ref} and the outcome row counts the three lane commits with S as head",
      facts.note?.from === series && facts.note.commits === 3 && facts.note.ref === historyRef
        && outcome?.commitCount === 3 && outcome.headSha === mainAfter && outcome.mainAfter === mainAfter,
      JSON.stringify({ note: facts.note, outcome, series, mainAfter }));
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
  }

  // 261011 · ONE LAND, ONE COMMIT, NO SWITCH (owner 10.10. ~21:0x: „[Zitat entfernt]“
  // ).
  // A bound MAIN lands four card rows with an EMPTY land call: three lane commits, one lane commit,
  // an accepted report followed by a newer undecided one, and an undecided report alone. main's
  // first-parent history gains exactly one commit per land, its subject
  // "<typ>(<bereich>): <taskId> — <first ZIEL sentence>", its body opening with the ACCEPTED report's
  // text — never the newer undecided one — or with "kein angenommener Report". The default going
  // back to squash:false turns the first-parent check red: four lands would then add seven commits.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const mainBefore = git2("rev-parse", "main");
    const programR = await post("/api/programs", {
      title: "One commit per land", intent: "Every land is one described commit.",
      successCriterion: "Main gains one commit per land.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    check("one commit per land setup: a green-only MAIN is bound in REPO2",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true
        && promotionR?.ok === true && /^[0-9a-f]{32}$/.test(mainToken),
      JSON.stringify({ program: programR.status, boot: bootR?.status, bootError: boot?.error, promotion: promotionR?.status }));
    type OneLane = { name: string; ziel: string; goal: string; commits: [string, string][];
      reports: { text: string; accept: boolean }[]; head: string; bodyStart: string; absent: string[] };
    const lanes: OneLane[] = [
      { name: "three", ziel: "Lane A landet drei Stufen als einen Commit. Dieser Satz bleibt draussen.",
        goal: "Lane A landet drei Stufen als einen Commit",
        commits: [["one-a1.txt", "feat(eins): erste Stufe"], ["one-a2.txt", "feat(eins): zweite Stufe"], ["one-a3.txt", "fix(eins): dritte Stufe"]],
        reports: [{ text: "ONE-A-ACCEPTED: drei Stufen gelandet.", accept: true }], head: "fix(eins)",
        bodyStart: "ONE-A-ACCEPTED: drei Stufen gelandet.", absent: [] },
      { name: "single", ziel: "Lane B landet ihren einen Commit neu beschrieben. Auch hier zaehlt nur der erste Satz.",
        goal: "Lane B landet ihren einen Commit neu beschrieben",
        commits: [["one-b1.txt", "docs(einzel): die Lane-Nachricht, die nicht auf main steht"]],
        reports: [{ text: "ONE-B-ACCEPTED: ein Commit, neu benannt.", accept: true }], head: "docs(einzel)",
        bodyStart: "ONE-B-ACCEPTED: ein Commit, neu benannt.", absent: [] },
      { name: "newer-undecided", ziel: "Lane C landet auf dem angenommenen Report. Der neuere zaehlt nicht.",
        goal: "Lane C landet auf dem angenommenen Report",
        commits: [["one-c1.txt", "feat(zwei): angenommen"], ["one-c2.txt", "chore: nachgeschoben"]],
        reports: [{ text: "ONE-C-ACCEPTED: das hat die MAIN angenommen.", accept: true },
          { text: "ONE-C-NEWER-UNDECIDED: das hat niemand entschieden.", accept: false }], head: "feat(zwei)",
        bodyStart: "ONE-C-ACCEPTED: das hat die MAIN angenommen.", absent: ["ONE-C-NEWER-UNDECIDED"] },
      { name: "no-accepted", ziel: "Lane D landet ohne angenommenen Report. Ihr Report ist offen.",
        goal: "Lane D landet ohne angenommenen Report",
        commits: [["one-d1.txt", "fix(drei): ohne Urteil"]],
        reports: [{ text: "ONE-D-UNDECIDED: niemand hat das angenommen.", accept: false }], head: "fix(drei)",
        bodyStart: "kein angenommener Report", absent: ["ONE-D-UNDECIDED"] },
    ];
    const landed: { name: string; rowId: string; sha: string; subject: string; body: string; seriesCount: string; facts: unknown }[] = [];
    for (const l of lanes) {
      const before = git2("rev-parse", "main");
      const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false, text: `one commit per land: ${l.name}`,
        // REPO2 has its own FLEET_VERIFY_CMD_REPOS entry, so the card names that command verbatim
        card: { ziel: l.ziel, surface: { files: ["code.txt"], symbols: [] }, done: "main gains one commit",
          verify: `${REPO2.replace(/\/[^/]+$/, "")}/fakeverify2`, verboten: ["no other file"] } });
      const taskJ = (await taskR.json()) as { task?: { id: string }; error?: string };
      const rowId = taskJ.task?.id ?? "";
      const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
      const laneSlot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
      const lane = ((await (await get("/api/sessions")).json()) as {
        slots: { id: number; cwd: string | null; worktree?: { branch?: string } }[];
      }).slots.find((s) => s.id === laneSlot);
      const branch = lane?.worktree?.branch ?? "";
      if (lane?.cwd) for (const [file, msg] of l.commits) {
        writeFileSync(`${lane.cwd}/${file}`, `${file}\n`);
        spawnSync("git", ["-C", lane.cwd, "add", file]);
        spawnSync("git", ["-C", lane.cwd, "commit", "-qm", msg]);
      }
      const filed: { status: number; accept: number | null }[] = [];
      const accepted: string[] = [];
      for (const r of l.reports) {
        const reportR = await fetch(`${BASE}/api/self/fleet-report`, { method: "POST",
          headers: { "x-fleet-self-token": tokenOf(laneSlot), "content-type": "application/json" },
          body: JSON.stringify({ status: "complete", text: r.text }) });
        const id = reportR.ok ? ((await reportR.json()) as { report?: { id?: string } }).report?.id ?? "" : "";
        const acceptR = r.accept && id ? await fetch(`${BASE}/api/self/fleet-report/${id}/accept`, { method: "POST",
          headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body: "{}" }) : null;
        filed.push({ status: reportR.status, accept: acceptR?.status ?? null });
        if (acceptR?.ok) accepted.push(id);
      }
      let ready = false;
      try {
        ready = await until(async () => {
          const log = await plogRead();
          const brief = log.some((e) => e.cwd === lane?.cwd && e.source === "auto");
          const sx = (await (await get("/api/sessions")).json()) as {
            now: number; slots: { id: number; lastOutput: number; git: { dirty: number; ahead: number } | null }[];
          };
          const current = sx.slots.find((s) => s.id === laneSlot);
          return brief && !!current?.lastOutput && current.git?.dirty === 0 && current.git.ahead === l.commits.length
            && sx.now - current.lastOutput >= 1500 && accepted.every((id) => decisionCarried(log, lane?.cwd, id, sx.now));
        }, { timeoutMs: 30_000, stepMs: 100, what: `one-commit lane ${l.name} done-looking` });
      } catch { /* the land check names the missing precondition */ }
      const landR = rowId && mainToken ? await fetch(`${BASE}/api/self/tasks/${rowId}/land`, {
        method: "POST", headers: { "x-fleet-self-token": mainToken } }) : null;
      const started = landR ? (await landR.json()) as { running?: boolean; squash?: boolean; error?: string } : null;
      let done = false;
      try {
        done = await until(async () => ((await (await get("/api/tasks")).json()) as {
          tasks: { id: string; status: string }[] }).tasks.some((r) => r.id === rowId && r.status === "done"),
        { timeoutMs: 20_000, stepMs: 100, what: `one-commit lane ${l.name} row done` });
      } catch { /* the land check reports the missing terminal state */ }
      const sha = git2("rev-parse", "main");
      const series = branch ? git2("rev-parse", "--verify", "--quiet", `refs/fleet/lane-history/${branch}/1`) : "";
      landed.push({ name: l.name, rowId, sha, subject: git2("log", "-1", "--format=%s", sha), body: git2("log", "-1", "--format=%b", sha),
        seriesCount: series ? git2("rev-list", "--count", `${before}..${series}`) : "",
        facts: { task: taskR.status, taskError: taskJ.error?.slice(0, 300), dispatch: dispatchR?.status, branch, filed, ready, land: landR?.status, started, done,
          sameTree: series !== "" && git2("rev-parse", `${sha}^{tree}`) === git2("rev-parse", `${series}^{tree}`) } });
    }
    const firstParent = git2("log", "--first-parent", "--format=%s", `${mainBefore}..main`).split("\n").filter(Boolean).reverse();
    check("one commit per land: four lands without a switch add exactly four first-parent commits to main, each \"<typ>(<bereich>): <taskId> — <first ZIEL sentence>\", the lane series under refs/fleet/lane-history",
      landed.length === 4 && git2("rev-list", "--count", `${mainBefore}..main`) === "4"
        && JSON.stringify(firstParent) === JSON.stringify(lanes.map((l, i) => `${l.head}: ${landed[i]?.rowId} — ${l.goal}`))
        && landed.every((x, i) => x.seriesCount === String(lanes[i]!.commits.length) && (x.facts as { sameTree: boolean }).sameTree),
      JSON.stringify({ firstParent, landed: landed.map((x) => ({ name: x.name, seriesCount: x.seriesCount, facts: x.facts })) }));
    check("one commit per land: each body opens with the ACCEPTED report's text — never a newer undecided one — or with \"kein angenommener Report\"",
      landed.length === 4 && landed.every((x, i) => x.body.startsWith(lanes[i]!.bodyStart)
        && lanes[i]!.absent.every((a) => !x.body.includes(a))
        && x.body.includes(`Lane-Commits (${lanes[i]!.commits.length}, `)),
      JSON.stringify(landed.map((x) => ({ name: x.name, body: x.body.slice(0, 400) }))));
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    for (const x of landed) if (x.rowId) await post(`/api/tasks/${x.rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
  }

  // 261011 · THE SUBJECT NAMES THE LANE'S WORK, AND A SECOND LAND KEEPS THE FIRST DESCRIPTION.
  // (1) A lane that closes with a docs commit — "feat(land): …" then "docs(self-api): …" — lands
  // without a switch as ONE first-parent commit named "feat(land): <taskId> — …": a docs, chore or
  // test commit never names the land while the series carries other work (the first case was
  // 5a2cd07d itself, named docs(self-api) for a feat/fix series). (2) A land that ends `ff-lost`
  // leaves the lane on its squash commit S, and its report already consumed by the land call; the
  // next land must carry S's body — the accepted report and the ORIGINAL lane-commit list — onto
  // main, never re-squash S into "kein angenommener Report". The race is the product's own
  // TEST-ONLY ff latch plus a commit of the main checkout, with no retry round left (ROUNDS=0).
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const sqLatch = `${ROOT}/squash-relands-ff.latch`;
    for (const f of [sqLatch, `${sqLatch}.reached`, `${sqLatch}.release`]) rmSync(f, { force: true });
    await restartSrv({ FLEET_TEST_LAND_FF_LATCH: sqLatch, FLEET_LAND_FF_RETRY_ROUNDS: "0" });
    const programR = await post("/api/programs", {
      title: "Land subject and reland", intent: "A land is named by its work and keeps its description.",
      successCriterion: "Main gains one described commit per land.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    check("land subject + reland setup: a green-only MAIN is bound in REPO2 on a server with the ff latch and no ff retry",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true
        && promotionR?.ok === true && /^[0-9a-f]{32}$/.test(mainToken),
      JSON.stringify({ program: programR.status, boot: bootR?.status, bootError: boot?.error, promotion: promotionR?.status }));
    // one card row, its lane, its commits and ONE complete report the MAIN accepted
    const openLane = async (name: string, ziel: string, commits: [string, string][], reportText: string) => {
      const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false, text: `land subject + reland: ${name}`,
        card: { ziel, surface: { files: ["code.txt"], symbols: [] }, done: "main gains one commit",
          verify: `${REPO2.replace(/\/[^/]+$/, "")}/fakeverify2`, verboten: ["no other file"] } });
      const rowId = ((await taskR.json()) as { task?: { id: string } }).task?.id ?? "";
      const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
      const slot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
      const lane = ((await (await get("/api/sessions")).json()) as {
        slots: { id: number; cwd: string | null; worktree?: { branch?: string } }[];
      }).slots.find((s) => s.id === slot);
      const cwd = lane?.cwd ?? "";
      if (cwd) for (const [file, msg] of commits) {
        writeFileSync(`${cwd}/${file}`, `${file}\n`);
        spawnSync("git", ["-C", cwd, "add", file]);
        spawnSync("git", ["-C", cwd, "commit", "-qm", msg]);
      }
      const reportR = await fetch(`${BASE}/api/self/fleet-report`, { method: "POST",
        headers: { "x-fleet-self-token": tokenOf(slot), "content-type": "application/json" },
        body: JSON.stringify({ status: "complete", text: reportText }) });
      const reportId = reportR.ok ? ((await reportR.json()) as { report?: { id?: string } }).report?.id ?? "" : "";
      const acceptR = reportId ? await fetch(`${BASE}/api/self/fleet-report/${reportId}/accept`, { method: "POST",
        headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body: "{}" }) : null;
      return { rowId, slot, cwd, reportId, branch: lane?.worktree?.branch ?? "",
        setup: { task: taskR.status, dispatch: dispatchR?.status ?? null, report: reportR.status, accept: acceptR?.status ?? null } };
    };
    const readyAhead = async (slot: number, cwd: string, reportId: string, ahead: number, what: string): Promise<boolean> => {
      try {
        return await until(async () => {
          const log = await plogRead();
          const brief = log.some((e) => e.cwd === cwd && e.source === "auto");
          const sx = (await (await get("/api/sessions")).json()) as {
            now: number; slots: { id: number; lastOutput: number; git: { dirty: number; ahead: number } | null }[];
          };
          const current = sx.slots.find((s) => s.id === slot);
          return brief && !!current?.lastOutput && current.git?.dirty === 0 && current.git.ahead === ahead
            && sx.now - current.lastOutput >= 1500 && decisionCarried(log, cwd, reportId, sx.now);
        }, { timeoutMs: 30_000, stepMs: 100, what });
      } catch { return false; }
    };
    // the door's own idle gate (MERGE_IDLE_MS) is cleared first, and a refusal keeps its words
    const land = async (rowId: string, slot: number): Promise<{ ok: boolean; status: number | null; text: string }> => {
      if (!rowId || !mainToken || !slot) return { ok: false, status: null, text: "no row, MAIN token or lane slot" };
      await settleForMerge(slot);
      const r = await fetch(`${BASE}/api/self/tasks/${rowId}/land`, { method: "POST", headers: { "x-fleet-self-token": mainToken } });
      return { ok: r.ok, status: r.status, text: r.ok ? "" : (await r.text()).slice(0, 400) };
    };
    const rowDone = async (rowId: string, what: string): Promise<boolean> => {
      try {
        return await until(async () => ((await (await get("/api/tasks")).json()) as {
          tasks: { id: string; status: string }[] }).tasks.some((r) => r.id === rowId && r.status === "done"),
        { timeoutMs: 20_000, stepMs: 100, what });
      } catch { return false; }
    };

    // (1) feat, then docs: the land is named by the feat
    const subjBefore = git2("rev-parse", "main");
    const ls = await openLane("subject", "Ein Land heisst nach seiner Arbeit. Der Docs-Commit benennt es nicht.",
      [["subj-1.txt", "feat(land): die Arbeit der Lane"], ["subj-2.txt", "docs(self-api): die Beschreibung danach"]],
      "SUBJ-ACCEPTED: feat und docs, ein Commit.");
    const lsReady = await readyAhead(ls.slot, ls.cwd, ls.reportId, 2, "subject lane done-looking with two commits");
    const lsLand = await land(ls.rowId, ls.slot);
    const lsDone = await rowDone(ls.rowId, "subject lane row done");
    const subjFirstParent = git2("log", "--first-parent", "--format=%s", `${subjBefore}..main`).split("\n").filter(Boolean);
    check("land subject: a lane \"feat(land): …\" then \"docs(self-api): …\" lands without a switch as ONE first-parent commit named \"feat(land): <taskId> — \"",
      lsLand.ok && lsDone && git2("rev-list", "--count", `${subjBefore}..main`) === "1"
        && subjFirstParent.length === 1 && subjFirstParent[0]!.startsWith(`feat(land): ${ls.rowId} — `),
      JSON.stringify({ setup: ls.setup, ready: lsReady, land: lsLand, done: lsDone, subjFirstParent }));

    // (2) ff-lost, then a second land
    const lr = await openLane("reland", "Ein zweites Land behaelt die Beschreibung des ersten. Der Rest bleibt draussen.",
      [["reland-1.txt", "fix(reland): erste Stufe"], ["reland-2.txt", "fix(reland): zweite Stufe"]],
      "RELAND-ACCEPTED: der Text des angenommenen Reports.");
    const lrReady = await readyAhead(lr.slot, lr.cwd, lr.reportId, 2, "reland lane done-looking with two commits");
    // the list a squash writes: each lane commit as <sha8> <subject>, oldest first
    const original = lr.cwd ? spawnSync("git", ["-C", lr.cwd, "log", "--reverse", "--format=%H %s", "-2"]).stdout.toString().trim()
      .split("\n").map((l) => `${l.slice(0, 8)}${l.slice(40)}`).join("\n") : "";
    writeFileSync(sqLatch, "armed\n", { mode: 0o600 });
    const first = await land(lr.rowId, lr.slot);
    let parked = false;
    for (let i = 0; i < 600 && !parked; i++) { parked = existsSync(`${sqLatch}.reached`); if (!parked) await Bun.sleep(100); }
    writeFileSync(`${REPO2}/reland-intruder.txt`, "a commit of the main checkout itself\n");
    spawnSync("git", ["-C", REPO2, "add", "reland-intruder.txt"]);
    spawnSync("git", ["-C", REPO2, "commit", "-qm", "reland intruder commit on main"]);
    const intruder = git2("rev-parse", "main");
    rmSync(sqLatch, { force: true });
    writeFileSync(`${sqLatch}.release`, "go\n", { mode: 0o600 });
    const v1 = lr.slot ? await waitMerge(lr.slot) : { gone: false, last: null };
    const sBody = lr.cwd ? spawnSync("git", ["-C", lr.cwd, "log", "-1", "--format=%b", "HEAD"]).stdout.toString().trim() : "";
    check("reland setup: the first land ends ff-lost and leaves the lane on ONE squash commit whose body quotes the accepted report",
      first.ok && parked && !v1.gone && v1.last?.errorReason === "ff-lost" && git2("rev-parse", "main") === intruder
        && sBody.startsWith("RELAND-ACCEPTED: der Text des angenommenen Reports.") && sBody.includes("Lane-Commits (2, "),
      JSON.stringify({ setup: lr.setup, ready: lrReady, first, parked, verdict: v1.last, sBody: sBody.slice(0, 400) }));
    const lrReady2 = await readyAhead(lr.slot, lr.cwd, lr.reportId, 1, "reland lane done-looking on its squash commit");
    const second = await land(lr.rowId, lr.slot);
    const lrDone = await rowDone(lr.rowId, "reland lane row done");
    const mainBody = git2("log", "-1", "--format=%b", "main");
    check("reland: a land after ff-lost carries the first squash's body onto main — the accepted report and the original lane commits, never \"kein angenommener Report\"",
      second.ok && lrDone && git2("rev-list", "--count", `${intruder}..main`) === "1" && mainBody === sBody
        && !mainBody.includes("kein angenommener Report")
        && original.split("\n").length === 2 && original.split("\n").every((l) => mainBody.includes(l)),
      JSON.stringify({ ready: lrReady2, second, done: lrDone, original, sBody: sBody.slice(0, 400), mainBody: mainBody.slice(0, 400) }));
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    for (const rowId of [ls.rowId, lr.rowId]) if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
    for (const f of [sqLatch, `${sqLatch}.reached`, `${sqLatch}.release`]) rmSync(f, { force: true });
    await restartSrv(); // back to the suite's own latch-less server with its retry budget
  }

  // THE OWNER'S ⏫ READS THE SWITCHES (owner 09.10., the board's gear). A plain lane with two
  // commits: ⏏ still refuses keep and moves nothing, ⏫ refuses a non-boolean squash with 400, and
  // ⏫ {"squash":true} lands the two commits as ONE commit on main with the gated tree, the series
  // under refs/fleet/lane-history/<branch>/1.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const mainBefore = git2("rev-parse", "main");
    const ln = (await (await post("/api/lanes", { repo: REPO2 })).json()) as { slot: number; cwd: string; branch: string };
    const commits: [string, string][] = [["owsq1.txt", "feat(owner-squash): erste Stufe"], ["owsq2.txt", "fix(owner-squash): zweite Stufe"]];
    for (const [file, msg] of commits) {
      writeFileSync(`${ln.cwd}/${file}`, `${file}\n`);
      spawnSync("git", ["-C", ln.cwd, "add", file]);
      spawnSync("git", ["-C", ln.cwd, "commit", "-qm", msg]);
    }
    await settleForMerge(ln.slot);
    const ejectKeep = await post(`/api/slots/${ln.slot}/land`, { keep: true });
    const notBool = await post(`/api/slots/${ln.slot}/merge`, { squash: "yes" });
    const refused = { eject: ejectKeep.status, notBool: notBool.status, lane: exists(ln.cwd),
      main: git2("rev-parse", "main") === mainBefore };
    const mergeR = await post(`/api/slots/${ln.slot}/merge`, { squash: true });
    const started = (await mergeR.json()) as { running?: boolean; squash?: boolean; status?: string; detail?: string };
    const v = await waitMerge(ln.slot);
    const mainAfter = git2("rev-parse", "main");
    const historyRef = `refs/fleet/lane-history/${ln.branch}/1`;
    const series = git2("rev-parse", "--verify", "--quiet", historyRef);
    type OwnerSquashNote = { squash?: { from?: string; commits?: number; ref?: string } };
    let note: OwnerSquashNote | null = null;
    try { note = JSON.parse(git2("notes", "--ref=fleet/land", "show", mainAfter)) as OwnerSquashNote; }
    catch { /* checked below */ }
    const facts = { refused, merge: mergeR.status, started, v,
      oneCommit: git2("rev-list", "--count", `${mainBefore}..${mainAfter}`),
      parent: git2("rev-parse", `${mainAfter}^`) === mainBefore,
      sameTree: series !== "" && git2("rev-parse", `${mainAfter}^{tree}`) === git2("rev-parse", `${series}^{tree}`),
      seriesCount: series ? git2("rev-list", "--count", `${mainBefore}..${series}`) : "", note: note?.squash ?? null };
    check("owner land switches: ⏏ refuses keep (409), ⏫ refuses a non-boolean squash (400), ⏫ {squash:true} lands ONE commit on main with the series under refs/fleet/lane-history",
      refused.eject === 409 && refused.notBool === 400 && refused.lane && refused.main
        && mergeR.ok && started.running === true && started.squash === true && v.gone
        && facts.oneCommit === "1" && facts.parent && facts.sameTree && facts.seriesCount === "2"
        && facts.note?.from === series && facts.note.commits === 2 && facts.note.ref === historyRef,
      JSON.stringify(facts));
  }

  // bc9d0a79 · THE KEPT LAND. One live lane lands three times through the SAME row: first with
  // {"squash":true,"keep":true} (two commits → one S1, the lane and its row stay, its fork moves to
  // S1, no verdict is left on it, and the row projects RUNNING), then after two more commits and a
  // fresh complete report with {"keep":true,"squash":false} (both commits land as they are — the one
  // exception to the default squash, and the note says so), and last with no switch at all, which
  // squashes its one commit and closes the lane and the row as every land always has. The owner
  // doors' switches are the block above.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const mainBefore = git2("rev-parse", "main");
    const programR = await post("/api/programs", {
      title: "Kept land", intent: "Land a live lane more than once.",
      successCriterion: "One row lands several times.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false,
      text: "Ein Live-Worktree landet und laeuft weiter." });
    const rowId = ((await taskR.json()) as { task?: { id: string } }).task?.id ?? "";
    const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
    const laneSlot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
    type KeptSlot = { id: number; cwd: string | null; lastOutput: number;
      git: { dirty: number; ahead: number } | null; worktree?: { branch?: string; baseSha?: string; keptAt?: number } };
    const laneNow = async (): Promise<{ now: number; slot: KeptSlot | undefined }> => {
      const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: KeptSlot[] };
      return { now: sx.now, slot: sx.slots.find((s) => s.id === laneSlot) };
    };
    const first = (await laneNow()).slot;
    const cwd = first?.cwd ?? "";
    const branch = first?.worktree?.branch ?? "";
    const laneToken = tokenOf(laneSlot);
    const commitIn = (file: string, msg: string): void => {
      writeFileSync(`${cwd}/${file}`, `${file}\n`);
      spawnSync("git", ["-C", cwd, "add", file]);
      spawnSync("git", ["-C", cwd, "commit", "-qm", msg]);
    };
    const report = (text: string): Promise<Response> => fetch(`${BASE}/api/self/fleet-report`, { method: "POST",
      headers: { "x-fleet-self-token": laneToken, "content-type": "application/json" },
      body: JSON.stringify({ status: "complete", text }) });
    const doneLooking = async (ahead: number): Promise<boolean> => {
      try {
        return await until(async () => {
          const brief = (await plogRead()).some((e) => e.cwd === cwd && e.source === "auto");
          const { now, slot } = await laneNow();
          return brief && !!slot?.lastOutput && slot.git?.dirty === 0 && slot.git.ahead === ahead
            && now - slot.lastOutput >= 1500;
        }, { timeoutMs: 30_000, stepMs: 100, what: `kept lane done-looking with ${ahead} ahead` });
      } catch { return false; }
    };
    const land = (body: string): Promise<Response> => fetch(`${BASE}/api/self/tasks/${rowId}/land`, {
      method: "POST", headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body });
    // a land is settled when no job holds the lane (or, for the closing land, the lane is gone —
    // the route then answers 400) and main has moved past `from`
    const settled = async (from: string): Promise<boolean> => {
      try {
        return await until(async () => {
          const r = await get(`/api/slots/${laneSlot}/merge`);
          const m = (await r.json()) as { running?: boolean };
          return (m.running === false || r.status === 400) && git2("rev-parse", "main") !== from;
        }, { timeoutMs: 20_000, stepMs: 100, what: "kept land settled" });
      } catch { return false; }
    };
    const rowStatus = async (): Promise<string | undefined> => ((await (await get("/api/tasks")).json()) as {
      tasks: { id: string; status: string }[] }).tasks.find((r) => r.id === rowId)?.status;
    const noteOf = (sha: string): { squash?: { commits?: number }; squashOff?: string } | null => {
      try { return JSON.parse(git2("notes", "--ref=fleet/land", "show", sha)) as { squash?: { commits?: number }; squashOff?: string }; }
      catch { return null; }
    };
    if (cwd) { commitIn("kept1.txt", "feat(kept): erste Tranche"); commitIn("kept2.txt", "feat(kept): zweite Tranche"); }
    const report1 = await report("KEPT-REPORT-1");
    const ready1 = await doneLooking(2);
    check("kept land setup: a green-only MAIN and a live lane with two commits and a complete report",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true && promotionR?.ok === true
        && /^[0-9a-f]{32}$/.test(mainToken) && dispatchR?.ok === true && cwd !== "" && branch !== ""
        && report1.ok && ready1,
      JSON.stringify({ program: programR.status, boot: bootR?.status, bootError: boot?.error,
        promotion: promotionR?.status, dispatch: dispatchR?.status, cwd, branch, report: report1.status, ready1 }));
    // LAND 1 — squash + keep
    const land1 = await land('{"squash":true,"keep":true}');
    const started1 = (await land1.json()) as { running?: boolean; keep?: boolean; squash?: boolean };
    const settled1 = await settled(mainBefore);
    const s1 = git2("rev-parse", "main");
    const after1 = (await laneNow()).slot;
    const keptAtBefore = first?.worktree?.keptAt ?? null;
    const merge1 = (await (await get(`/api/slots/${laneSlot}/merge`)).json()) as { last?: unknown };
    const outcome1 = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as {
      outcomes: { branch?: string; commitCount?: number; headSha?: string | null }[];
    }).outcomes.filter((o) => o.branch === branch).at(-1);
    const facts1 = { land: land1.status, started1, settled1, status: await rowStatus(),
      oneCommit: git2("rev-list", "--count", `${mainBefore}..${s1}`), laneHead: spawnSync("git", ["-C", cwd, "rev-parse", "HEAD"]).stdout.toString().trim(),
      worktree: exists(cwd), slotCwd: after1?.cwd, baseSha: after1?.worktree?.baseSha, branchTip: git2("rev-parse", `refs/heads/${branch}`),
      last: merge1.last ?? null, note: noteOf(s1)?.squash ?? null, outcome: outcome1, s1,
      keptAtBefore, keptAt: after1?.worktree?.keptAt ?? null };
    check("kept land: {squash,keep} lands ONE commit and leaves worktree, slot, branch and the row (sent) standing, branch and lane HEAD on S1, worktree.baseSha = S1, no verdict left",
      land1.ok && started1.running === true && started1.keep === true && started1.squash === true && settled1
        && facts1.status === "sent" && facts1.oneCommit === "1" && facts1.laneHead === s1 && facts1.branchTip === s1
        && facts1.worktree && facts1.slotCwd === cwd && facts1.baseSha === s1 && facts1.last === null
        && facts1.note?.commits === 2 && outcome1?.commitCount === 2 && outcome1.headSha === s1,
      JSON.stringify(facts1));
    // 5a515516 (d) · THE KEEP IS THE LANE'S, NOT A REPORT'S: the keep-land marks the worktree record,
    // and server.ts#laneAutoCloseRefusal refuses on that mark alone (e2e/watch.ts D2 "kept lane").
    // BREAKS IF: landLane's keep branch stops writing keptAt.
    check("kept land: a keep-land marks the lane kept (worktree.keptAt), which an unkept lane does not carry",
      land1.ok && settled1 && facts1.keptAtBefore === null && typeof facts1.keptAt === "number" && facts1.keptAt > 0,
      JSON.stringify({ keptAtBefore: facts1.keptAtBefore, keptAt: facts1.keptAt }));
    // the git tick has to have seen the land before the projection reads ahead=0
    try { await until(async () => (await laneNow()).slot?.git?.ahead === 0,
      { timeoutMs: 10_000, stepMs: 100, what: "kept lane git tick after land 1" }); } catch { /* the phase check names it */ }
    const execR = await fetch(`${BASE}/api/self/program-execution`, { headers: { "x-fleet-self-token": mainToken } });
    const exec1 = (await execR.json()) as {
      programs?: { program?: { id: string }; landbereit?: { rows: { taskId: string }[] };
        tasks?: { rows: { id: string; phase: string; phaseBasis: string[] }[] } }[] };
    const prog1 = exec1.programs?.find((p) => p.program?.id === programId);
    const row1 = prog1?.tasks?.rows.find((r) => r.id === rowId);
    // a read that found no program or no row fails as the read, with what it did see
    check("kept land: a sent row with a landed outcome projects RUNNING (not R11b's OWNER_GATE) and is not land-ready until a fresh report",
      row1?.phase === "RUNNING" && !row1.phaseBasis.some((b) => b.startsWith("R11b"))
        && prog1?.landbereit?.rows.some((r) => r.taskId === rowId) === false,
      JSON.stringify({ exec: execR.status, programs: exec1.programs?.map((p) => p.program?.id) ?? null,
        row: row1 ?? null, landbereit: prog1?.landbereit ?? null }));
    const again = await land('{"keep":true}');
    check("kept land: the landed tip cannot land twice — the same row answers 409 already landed until a new commit",
      again.status === 409 && (await again.text()).includes("already landed"), `${again.status}`);
    // 5a515516 (d) · THE CASE OF 3A, end to end (slot 21, task 725b5caa, keep-land d281c40c, report
    // c07c58b5): after the keep-land the lane files a NEW report, its MAIN accepts it and lands
    // nothing, and the lane sits idle on main's tip. Every report is judged by the MAIN — the one
    // the keep-land consumed and the new one — so the only thing between this lane and the armed
    // auto-close is the keep. BREAKS IF: the keptAt clause in server.ts#laneAutoCloseRefusal is
    // removed (the tick then closes it killed-empty, as it closed 3A).
    const decide = (id: string): Promise<Response> => fetch(`${BASE}/api/self/fleet-report/${id}/accept`, {
      method: "POST", headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" },
      body: JSON.stringify({ reason: "3A: accepted, nothing landed" }) });
    const idOf = async (r: Response): Promise<string> => ((await r.clone().json()) as { report?: { id?: string } }).report?.id ?? "";
    const reportAfter = await report("KEPT-REPORT-AFTER-THE-KEEP-LAND");
    const decidedFirst = await decide(await idOf(report1));
    const decidedAfter = await decide(await idOf(reportAfter));
    await restartSrv({ FLEET_LANE_AUTOCLOSE: "1" });
    const svTok = ((await (await get("/api/steward/token")).json()) as { token: string }).token;
    type KeptSv = { id: number; stalled: boolean; git: { dirty: number; ahead: number } | null };
    let spent = false;
    try {
      spent = await until(async () => {
        const v = ((await (await fetch(`${BASE}/api/steward/sessions`, { headers: { authorization: `Bearer ${svTok}` } }))
          .json()) as { slots: KeptSv[] }).slots.find((x) => x.id === laneSlot);
        return v?.stalled === true && v.git?.dirty === 0 && v.git.ahead === 0;
      }, { timeoutMs: 60_000, stepMs: 250, what: "kept lane spent-looking on the armed fleet" });
    } catch { /* a lane the mutant closed first is no longer listed as stalled; the check reads that */ }
    await Bun.sleep(Math.max(3000, AUTOS_TICK_MS * 8)); // ticks enough to close it, were it closable
    const keptRow = ((await (await get("/api/sessions")).json()) as {
      slots: { id: number; cwd: string | null; autoCloseRefusal?: string | null }[] }).slots.find((x) => x.id === laneSlot);
    const keptClosedRows = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as {
      outcomes: { branch?: string; disposition?: string }[] }).outcomes.filter((o) => o.branch === branch && o.disposition === "killed-empty");
    await restartSrv(); // the stated FLEET_LANE_AUTOCLOSE=0 again for everything below
    check("kept land (3A): after a keep-land, a new report its MAIN accepted without a land leaves the idle lane at ahead 0 open — the armed auto-close refuses it by the keep",
      reportAfter.ok && decidedFirst.ok && decidedAfter.ok && spent && keptRow?.cwd === cwd
        && keptRow.autoCloseRefusal === "a land kept this lane — only its MAIN's next land or a kill ends it"
        && keptClosedRows.length === 0,
      JSON.stringify({ report: reportAfter.status, decided: [decidedFirst.status, decidedAfter.status], spent,
        cwd: keptRow?.cwd ?? null, refusal: keptRow?.autoCloseRefusal ?? null, killedEmpty: keptClosedRows.length }));
    // LAND 2 — keep with {"squash":false}, two new commits, a fresh report: the series lands as it is
    commitIn("kept3.txt", "fix(kept): dritte Tranche");
    commitIn("kept4.txt", "fix(kept): vierte Tranche");
    const report2 = await report("KEPT-REPORT-2");
    const ready2 = await doneLooking(2);
    const laneHead2 = spawnSync("git", ["-C", cwd, "rev-parse", "HEAD"]).stdout.toString().trim();
    const land2 = await land('{"keep":true,"squash":false}');
    const started2 = (await land2.json()) as { squash?: boolean };
    const settled2 = await settled(s1);
    const s2 = git2("rev-parse", "main");
    const after2 = (await laneNow()).slot;
    const facts2 = { report2: report2.status, ready2, land: land2.status, started2, settled2, status: await rowStatus(),
      count: git2("rev-list", "--count", `${s1}..${s2}`), subjects: git2("log", "--format=%s", `${s1}..${s2}`),
      laneHead2, baseSha: after2?.worktree?.baseSha, slotCwd: after2?.cwd, note: noteOf(s2), s2 };
    check("kept land: the same row lands again after a fresh complete report; {\"squash\":false} lands both commits as they are (main = the lane's own tip), the note says squashOff \"switch\", and the lane stays with baseSha on the new main",
      report2.ok && ready2 && land2.ok && started2.squash === false && settled2 && facts2.status === "sent" && facts2.count === "2"
        && facts2.s2 === laneHead2 && facts2.subjects === "fix(kept): vierte Tranche\nfix(kept): dritte Tranche"
        && facts2.baseSha === s2 && facts2.slotCwd === cwd && facts2.note !== null && facts2.note.squash === undefined
        && facts2.note.squashOff === "switch",
      JSON.stringify(facts2));
    // LAND 3 — no switch: the land as it always was closes the lane and the row
    commitIn("kept5.txt", "chore(kept): letzte Tranche");
    const ready3 = await doneLooking(1);
    const land3 = await land("");
    const settled3 = await settled(s2);
    let closed = false;
    try { closed = await until(async () => (await rowStatus()) === "done" && (await laneNow()).slot?.cwd === null,
      { timeoutMs: 20_000, stepMs: 100, what: "unkept land closes the row and the lane" }); } catch { /* checked below */ }
    check("kept land: a land without keep closes the lane and the row exactly as before",
      ready3 && land3.ok && settled3 && closed && git2("rev-list", "--count", `${s2}..main`) === "1" && !exists(cwd),
      JSON.stringify({ ready3, land: land3.status, settled3, closed, status: await rowStatus() }));
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
  }

  // 5a515516 · A REPORT NAMES ITS LAND (server.ts#squashReportSubject). A kept lane lands two charges
  // through ONE row, each on an accepted report whose first line is "BETREFF: <typ>(<bereich>): <Satz>".
  // Each land's subject takes type and goal from ITS report — two different subjects, though the row's
  // ZIEL and the lane commits' type ("fix(kept2)") stay the same — and the BETREFF line leaves the body.
  // Mutation: drop `named?.head ??` and `named?.goal ??` in planSquashLand, and both subjects fall back
  // to "fix(kept2): <row> — <first ZIEL sentence>", which this check reads as red.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const mainBefore = git2("rev-parse", "main");
    const programR = await post("/api/programs", {
      title: "Charge subjects", intent: "Each charge of a kept lane is named by its report.",
      successCriterion: "Two charges, two subjects.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false,
      text: "Eine Live-Lane landet Charge um Charge. Der Kartensatz bleibt derselbe." });
    const rowId = ((await taskR.json()) as { task?: { id: string } }).task?.id ?? "";
    const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
    const laneSlot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
    type ChargeSlot = { id: number; cwd: string | null; lastOutput: number; git: { dirty: number; ahead: number } | null };
    const laneNow = async (): Promise<{ now: number; slot: ChargeSlot | undefined }> => {
      const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: ChargeSlot[] };
      return { now: sx.now, slot: sx.slots.find((x) => x.id === laneSlot) };
    };
    const cwd = (await laneNow()).slot?.cwd ?? "";
    const laneToken = tokenOf(laneSlot);
    const charge = async (n: number, file: string, text: string): Promise<{ sha: string; subject: string; body: string; facts: unknown }> => {
      const from = git2("rev-parse", "main");
      if (cwd) {
        writeFileSync(`${cwd}/${file}`, `${file}\n`);
        spawnSync("git", ["-C", cwd, "add", file]);
        spawnSync("git", ["-C", cwd, "commit", "-qm", `fix(kept2): Tranche ${n}`]);
      }
      const reportR = await fetch(`${BASE}/api/self/fleet-report`, { method: "POST",
        headers: { "x-fleet-self-token": laneToken, "content-type": "application/json" },
        body: JSON.stringify({ status: "complete", text }) });
      const id = reportR.ok ? ((await reportR.json()) as { report?: { id?: string } }).report?.id ?? "" : "";
      const acceptR = id ? await fetch(`${BASE}/api/self/fleet-report/${id}/accept`, { method: "POST",
        headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body: "{}" }) : null;
      let ready = false;
      try {
        ready = await until(async () => {
          const log = await plogRead();
          const brief = log.some((e) => e.cwd === cwd && e.source === "auto");
          const { now, slot } = await laneNow();
          return brief && !!slot?.lastOutput && slot.git?.dirty === 0 && slot.git.ahead === 1 && now - slot.lastOutput >= 1500
            && decisionCarried(log, cwd, id, now);
        }, { timeoutMs: 30_000, stepMs: 100, what: `charge ${n} lane done-looking` });
      } catch { /* the check names the missing precondition */ }
      const landR = rowId && mainToken ? await fetch(`${BASE}/api/self/tasks/${rowId}/land`, { method: "POST",
        headers: { "x-fleet-self-token": mainToken, "content-type": "application/json" }, body: '{"keep":true}' }) : null;
      let settled = false;
      try {
        settled = await until(async () => {
          const m = (await (await get(`/api/slots/${laneSlot}/merge`)).json()) as { running?: boolean };
          return m.running === false && git2("rev-parse", "main") !== from;
        }, { timeoutMs: 20_000, stepMs: 100, what: `charge ${n} land settled` });
      } catch { /* checked below */ }
      try { await until(async () => (await laneNow()).slot?.git?.ahead === 0,
        { timeoutMs: 10_000, stepMs: 100, what: `charge ${n} git tick after land` }); } catch { /* the next charge names it */ }
      const sha = git2("rev-parse", "main");
      return { sha, subject: git2("log", "-1", "--format=%s", sha), body: git2("log", "-1", "--format=%b", sha),
        facts: { report: reportR.status, accept: acceptR?.status ?? null, ready, land: landR?.status ?? null, settled,
          count: git2("rev-list", "--count", `${from}..${sha}`) } };
    };
    const c1 = await charge(1, "charge1.txt", "BETREFF: perf(host): Charge eins haelt die Box unter Last.\n\nCHARGE-1-REPORT: Bremse und Watchdog.");
    // 5a515516 3b · the second report obeys the reporting rule (STATUS in line 1), so its BETREFF stands
    // in line 2 — BREAKS IF squashReportSubject reads line 1 only again
    const c2 = await charge(2, "charge2.txt", "COMPLETE · Charge zwei steht · ENTSCHEID NÖTIG: keiner\nBETREFF: feat(inbox): Charge zwei parkt Zustellungen\n\nCHARGE-2-REPORT: Composer und Migration.");
    check("charge subjects setup: a green-only MAIN and a live lane in REPO2",
      programR.ok && confirmR?.ok === true && activateR?.ok === true && bootR?.ok === true && promotionR?.ok === true
        && /^[0-9a-f]{32}$/.test(mainToken) && dispatchR?.ok === true && cwd !== "",
      JSON.stringify({ program: programR.status, boot: bootR?.status, bootError: boot?.error, dispatch: dispatchR?.status, cwd }));
    check("charge subjects: two kept lands of one row take type and goal from their accepted report's BETREFF line (line 1, or line 2 below STATUS) — two subjects, one commit each, the line not in the body",
      c1.subject === `perf(host): ${rowId} — Charge eins haelt die Box unter Last`
        && c2.subject === `feat(inbox): ${rowId} — Charge zwei parkt Zustellungen`
        && c1.body.startsWith("CHARGE-1-REPORT: Bremse und Watchdog.")
        && c2.body.startsWith("COMPLETE · Charge zwei steht · ENTSCHEID NÖTIG: keiner\n\nCHARGE-2-REPORT: Composer und Migration.")
        && !c1.body.includes("BETREFF:") && !c2.body.includes("BETREFF:")
        && git2("rev-list", "--count", `${mainBefore}..main`) === "2",
      JSON.stringify({ c1: { subject: c1.subject, body: c1.body.slice(0, 200), facts: c1.facts },
        c2: { subject: c2.subject, body: c2.body.slice(0, 200), facts: c2.facts } }));
    if (laneSlot) await post(`/api/slots/${laneSlot}/kill`, {});
    if (cwd) await post("/api/worktrees/remove", { repo: REPO2, path: cwd });
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
  }

  // 5a515516 3b · THE CARD FOLLOWS ITS BRIEF, also on a kept lane's row (725b5caa: the first card's
  // VERBOTEN "server.ts nicht aendern" judged a later batch, and the land d281c40c broke it unseen).
  // One live lane in REPO2, rebriefed by its MAIN between kept lands:
  //   (3b-sent)   a sent row whose lane no keep-land holds keeps its brief closed (409);
  //   (3b-card)   after the keep-land the rebrief with filing headers IS the card: read at the door,
  //               stamped with the brief's own time — BREAKS IF applyRebriefCard stops writing it;
  //   (3b-note)   the report's outsideSurface and the land note measure the batch against that card,
  //               and the note carries its VERBOTEN verbatim — BREAKS IF landCardNote answers null;
  //   (3b-stale)  a prose rebrief leaves the card stale with its reason, and the land answers 409 with
  //               the reason and both timestamps — BREAKS IF landCardRefusal answers null;
  //   (3b-author) the owner door validates a body card as the create doors do (invalid = 400, nothing
  //               written), and a DONE of 1000 characters survives a restart whole — BREAKS IF the card
  //               loader cuts at 400 again;
  //   (3b-release) a pending row rebriefed in prose is refused at both release doors with both
  //               timestamps — BREAKS IF releaseCardRefusal stops asking cardBehindBrief.
  {
    const git2 = (...args: string[]): string => spawnSync("git", ["-C", REPO2, ...args]).stdout.toString().trim();
    const programR = await post("/api/programs", {
      title: "Rebrief card", intent: "A kept lane's card follows its brief.",
      successCriterion: "Every batch is judged by its own card.", nonGoals: [], decisions: [], evidence: [], openQuestions: [],
    });
    const programId = ((await programR.json()) as { program?: { id: string } }).program?.id ?? "";
    const confirmR = programId ? await post(`/api/programs/${programId}/confirm`, {}) : null;
    const activateR = programId ? await post(`/api/programs/${programId}/activate`, {}) : null;
    const bootR = programId ? await post(`/api/programs/${programId}/bootstrap-main`, { cwd: REPO2 }) : null;
    const boot = bootR ? (await bootR.json()) as { slot?: number; error?: string } : null;
    const promotionR = programId ? await post(`/api/programs/${programId}/promotion`,
      { policy: { v: 1, selfLand: "green-only" } }) : null;
    const tokenOf = (slot: number | undefined): string => !slot ? "" : ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "");
    const mainToken = tokenOf(boot?.slot);
    const taskR = await post("/api/tasks", { repo: REPO2, programId, queue: false,
      text: "Eine Live-Lane, Charge um Charge, je Charge ein Rebrief ihrer Zeile." });
    const rowId = ((await taskR.json()) as { task?: { id: string } }).task?.id ?? "";
    const dispatchR = rowId ? await post(`/api/tasks/${rowId}/dispatch`, {}) : null;
    const laneSlot = dispatchR ? ((await dispatchR.json()) as { slot?: number }).slot ?? 0 : 0;
    type RbSlot = { id: number; cwd: string | null; lastOutput: number; git: { dirty: number; ahead: number } | null };
    const laneNow = async (): Promise<{ now: number; slot: RbSlot | undefined }> => {
      const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: RbSlot[] };
      return { now: sx.now, slot: sx.slots.find((x) => x.id === laneSlot) };
    };
    const cwd = (await laneNow()).slot?.cwd ?? "";
    const laneToken = tokenOf(laneSlot);
    const self = (token: string, path: string, body?: unknown): Promise<Response> => fetch(`${BASE}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-fleet-self-token": token, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    // the card VERIFY of a REPO2 row is REPO2's own configured command, read from the gate the lane sees
    const gateCmd = ((await (await self(laneToken, "/api/self/gate")).json()) as { verify?: { cmd?: string } | null }).verify?.cmd ?? "";
    type RbCard = { at: number; ziel: string; done: string; verboten: string[]; model: string; valid: boolean;
      surface: { files: string[] }; stale?: { reason: string; briefAt: number } };
    type RbRow = { id: string; status: string; brief?: { text: string; at: number }; card?: RbCard };
    const rowOf = async (id: string): Promise<RbRow | undefined> =>
      ((await (await get("/api/tasks")).json()) as { tasks: RbRow[] }).tasks.find((r) => r.id === id);
    const rebrief = (text: string): Promise<Response> => self(mainToken, `/api/self/tasks/${rowId}/brief`, { text });
    const commitIn = (file: string, content: string, msg: string): void => {
      writeFileSync(`${cwd}/${file}`, content);
      spawnSync("git", ["-C", cwd, "add", file]);
      spawnSync("git", ["-C", cwd, "commit", "-qm", msg]);
    };
    const reportAccept = async (text: string): Promise<{ id: string; status: number; accept: number | null; outsideSurface: string[] | null | undefined }> => {
      const r = await self(laneToken, "/api/self/fleet-report", { status: "complete", text });
      const rec = r.ok ? (await r.json()) as { report?: { id?: string; outsideSurface?: string[] | null } } : {};
      const id = rec.report?.id ?? "";
      const a = id ? await self(mainToken, `/api/self/fleet-report/${id}/accept`, {}) : null;
      return { id, status: r.status, accept: a?.status ?? null, outsideSurface: rec.report?.outsideSurface };
    };
    const readyFor = async (ahead: number, reportId: string, what: string): Promise<boolean> => {
      try {
        return await until(async () => {
          const log = await plogRead();
          const brief = log.some((e) => e.cwd === cwd && e.source === "auto");
          const { now, slot } = await laneNow();
          return brief && !!slot?.lastOutput && slot.git?.dirty === 0 && slot.git.ahead === ahead && now - slot.lastOutput >= 1500
            && decisionCarried(log, cwd, reportId, now);
        }, { timeoutMs: 30_000, stepMs: 100, what });
      } catch { return false; }
    };
    const keepLand = async (what: string): Promise<{ land: number; settled: boolean; sha: string }> => {
      const from = git2("rev-parse", "main");
      const r = await self(mainToken, `/api/self/tasks/${rowId}/land`, { keep: true });
      let settled = false;
      try {
        settled = await until(async () => {
          const m = (await (await get(`/api/slots/${laneSlot}/merge`)).json()) as { running?: boolean };
          return m.running === false && git2("rev-parse", "main") !== from;
        }, { timeoutMs: 20_000, stepMs: 100, what });
      } catch { /* checked below */ }
      try { await until(async () => (await laneNow()).slot?.git?.ahead === 0,
        { timeoutMs: 10_000, stepMs: 100, what: `${what}: git tick` }); } catch { /* the next step names it */ }
      return { land: r.status, settled, sha: git2("rev-parse", "main") };
    };
    // (3b-sent) before any keep-land: the running row's brief is the order its lane was founded on
    const sentRefusal = await rebrief("ZWEITE FASSUNG vor dem Keep-Land");
    const sentText = await sentRefusal.text();
    check("(3b-sent) a sent row whose lane no keep-land holds keeps its brief closed — 409 naming the kept-lane rule",
      programR.ok && bootR?.ok === true && promotionR?.ok === true && dispatchR?.ok === true && cwd !== "" && gateCmd !== ""
        && sentRefusal.status === 409 && sentText.includes("only a lane a keep-land holds"),
      JSON.stringify({ program: programR.status, confirm: confirmR?.status, activate: activateR?.status, boot: bootR?.status,
        bootError: boot?.error, dispatch: dispatchR?.status, cwd, gateCmd, refusal: [sentRefusal.status, sentText.slice(0, 200)] }));
    // charge 1 lands with keep — the lane is held from here
    if (cwd) commitIn("rebrief1.txt", "rebrief1\n", "feat(rebrief): erste Charge");
    const r1 = await reportAccept("REBRIEF-CHARGE-1");
    const ready1 = await readyFor(1, r1.id, "rebrief charge 1 done-looking");
    const land1 = await keepLand("rebrief charge 1 land");
    // (3b-card) the next batch, as a rebrief with the filing headers
    const headers = ["ROLLE: claude/claude-opus-5-5[1m]/high", "GROESSE: klein", "FLAECHE: code.txt",
      `VERIFY: ${gateCmd}`, "DONE: die zweite Charge aendert code.txt",
      "VERBOTEN: kein server.ts in dieser Charge · kein launchd", "",
      "Die zweite Charge aendert code.txt und sonst nichts."].join("\n");
    const cardR = await rebrief(headers);
    const cardBody = (await cardR.json()) as { brief?: { at: number }; card?: { at: number; valid: boolean; stale?: unknown } };
    const row2 = await rowOf(rowId);
    check("(3b-card) after the keep-land the MAIN's rebrief with filing headers is the row's card — read at the door, stamped with the brief's time, its VERBOTEN as written",
      r1.accept === 200 && ready1 && land1.land === 200 && land1.settled && cardR.status === 200
        && row2?.status === "sent" && row2.card?.at === row2.brief?.at && cardBody.card?.at === cardBody.brief?.at
        && row2.card?.model === "format" && row2.card.valid && row2.card.stale === undefined
        && row2.card.ziel.startsWith("Die zweite Charge aendert code.txt")
        && JSON.stringify(row2.card.verboten) === JSON.stringify(["kein server.ts in dieser Charge", "kein launchd"])
        && JSON.stringify(row2.card.surface.files) === JSON.stringify(["code.txt"]),
      JSON.stringify({ report1: r1, ready1, land1, rebrief: cardR.status, body: cardBody, card: row2?.card ?? null, briefAt: row2?.brief?.at ?? null }));
    // (3b-note) charge 2: one path on the card's surface, one beside it
    if (cwd) { commitIn("code.txt", "root\nzweite Charge\n", "feat(rebrief): zweite Charge"); commitIn("stray3b.txt", "stray\n", "feat(rebrief): daneben"); }
    const r2 = await reportAccept("REBRIEF-CHARGE-2");
    const ready2 = await readyFor(2, r2.id, "rebrief charge 2 done-looking");
    const land2 = await keepLand("rebrief charge 2 land");
    type RbNote = { card?: { taskId: string; at: number; briefAt: number | null; verboten: string[]; outsideSurface: string[] | null } };
    let note2: RbNote | null = null;
    try { note2 = JSON.parse(git2("notes", "--ref=fleet/land", "show", land2.sha)) as RbNote; } catch { /* checked below */ }
    check("(3b-note) the report's outsideSurface and the land note measure the batch against the CURRENT card, and the note carries its VERBOTEN verbatim",
      JSON.stringify(r2.outsideSurface) === JSON.stringify(["stray3b.txt"]) && ready2 && land2.land === 200 && land2.settled
        && note2?.card?.taskId === rowId && note2.card.at === row2?.card?.at && note2.card.briefAt === row2?.brief?.at
        && JSON.stringify(note2.card.verboten) === JSON.stringify(row2?.card?.verboten)
        && JSON.stringify(note2.card.outsideSurface) === JSON.stringify(["stray3b.txt"]),
      JSON.stringify({ report2: r2, ready2, land2, note: note2?.card ?? null }));
    // (3b-stale) the next batch in prose: no headers, no card the door can read
    const staleR = await rebrief("Die dritte Charge, nur als Prosa beschrieben.");
    const staleBody = (await staleR.json()) as { brief?: { at: number }; card?: { at: number; stale?: { reason: string; briefAt: number } } };
    if (cwd) commitIn("rebrief3.txt", "rebrief3\n", "feat(rebrief): dritte Charge");
    const r3 = await reportAccept("REBRIEF-CHARGE-3");
    const land3 = await self(mainToken, `/api/self/tasks/${rowId}/land`, { keep: true });
    const land3Body = (await land3.json()) as { error?: string; taskId?: string; cardAt?: number; briefAt?: number };
    check("(3b-stale) a prose rebrief of a kept lane leaves the card stale with its reason, the report measures nothing against it, and the land answers 409 with the reason and both timestamps",
      staleR.status === 200 && staleBody.card?.stale?.briefAt === staleBody.brief?.at
        && (staleBody.card?.stale?.reason ?? "").includes("without the filing headers")
        && r3.status === 200 && r3.outsideSurface === null
        && land3.status === 409 && land3Body.taskId === rowId && land3Body.cardAt === row2?.card?.at
        && land3Body.briefAt === staleBody.brief?.at && (land3Body.error ?? "").includes("no card could be read from it")
        && (land3Body.error ?? "").includes(new Date(land3Body.briefAt ?? 0).toISOString()),
      JSON.stringify({ rebrief: staleR.status, body: staleBody, report3: r3, land: land3.status, landBody: land3Body }));
    // (3b-author) the owner door, with a body card: invalid refuses and writes nothing, valid is the card
    const briefBefore = (await rowOf(rowId))?.brief?.at ?? null;
    const authorCard = (done: string, verify: string) => ({ ziel: "Die dritte Charge als Autorenkarte",
      surface: { files: ["code.txt"], symbols: [] }, done, verify, verboten: ["kein server.ts"] });
    const badR = await post(`/api/tasks/${rowId}/brief`, { text: "Die dritte Charge, mit Karte.", card: authorCard("d", "bogus-verify") });
    const briefAfterBad = (await rowOf(rowId))?.brief?.at ?? null;
    const longDone = `${"d".repeat(986)} DONE-END-1000`;
    const goodR = await post(`/api/tasks/${rowId}/brief`, { text: "Die dritte Charge, mit Karte.", card: authorCard(longDone, gateCmd) });
    const goodBody = (await goodR.json()) as { brief?: { at: number }; card?: { at: number; model: string; stale?: unknown } };
    await restartSrv();
    const afterRestart = (await rowOf(rowId))?.card;
    check("(3b-author) the owner door validates a body card as the create doors do — invalid is 400 and writes nothing, valid is the card — and its DONE of 1000 characters comes back from a restart whole",
      badR.status === 400 && briefAfterBad === briefBefore && goodR.status === 200
        && goodBody.card?.model === "author" && goodBody.card.at === goodBody.brief?.at && goodBody.card.stale === undefined
        && afterRestart?.done === longDone && afterRestart.stale === undefined,
      JSON.stringify({ bad: badR.status, briefBefore, briefAfterBad, good: goodR.status, body: goodBody,
        doneLen: afterRestart?.done.length ?? null, stale: afterRestart?.stale ?? null }));
    // (3b-release) a pending row of the same program, filed with an author card, rebriefed in prose
    const pendR = await self(mainToken, "/api/self/tasks", { text: "Eine wartende Zeile mit Karte.", kind: "auftrag",
      card: authorCard("die wartende Zeile ist fertig", gateCmd) });
    const pendId = ((await pendR.clone().json()) as { task?: { id: string } }).task?.id ?? "";
    const pendRebrief = pendId ? await self(mainToken, `/api/self/tasks/${pendId}/brief`, { text: "Die wartende Zeile, neu als Prosa." }) : null;
    const pendRow = pendId ? await rowOf(pendId) : undefined;
    const mainRel = pendId ? await self(mainToken, `/api/self/tasks/${pendId}/release`, {}) : null;
    const mainRelBody = mainRel ? (await mainRel.json()) as { error?: string; cardAt?: number; briefAt?: number } : null;
    const ownerRel = pendId ? await post(`/api/tasks/${pendId}/queue`, {}) : null;
    const ownerRelBody = ownerRel ? (await ownerRel.json()) as { error?: string; cardAt?: number; briefAt?: number } : null;
    check("(3b-release) a pending row rebriefed in prose is refused at the MAIN and the owner release door, each 409 with the reason and both timestamps",
      pendR.status === 200 && pendRebrief?.status === 200 && !!pendRow?.card?.stale && (await rowOf(pendId))?.status === "pending"
        && mainRel?.status === 409 && mainRelBody?.cardAt === pendRow.card.at && mainRelBody.briefAt === pendRow.brief?.at
        && (mainRelBody.error ?? "").includes("no card could be read from it")
        && ownerRel?.status === 409 && ownerRelBody?.cardAt === pendRow.card.at && ownerRelBody.briefAt === pendRow.brief?.at
        && (ownerRelBody.error ?? "").includes("no card could be read from it"),
      JSON.stringify({ file: pendR.status, fileBody: pendR.ok ? null : await pendR.text(), rebrief: pendRebrief?.status ?? null,
        card: pendRow?.card ?? null, main: [mainRel?.status ?? null, mainRelBody], owner: [ownerRel?.status ?? null, ownerRelBody] }));
    if (laneSlot) await post(`/api/slots/${laneSlot}/kill`, {});
    if (cwd) await post("/api/worktrees/remove", { repo: REPO2, path: cwd });
    if (boot?.slot) await post(`/api/slots/${boot.slot}/kill`, {});
    if (rowId) await post(`/api/tasks/${rowId}/delete`, {});
    if (pendId) await post(`/api/tasks/${pendId}/delete`, {});
    if (programId) await post(`/api/programs/${programId}/complete`, { force: true });
  }

  // orphan flow: a killed lane's worktree survives on disk, shows slot:null in the map,
  // can be reattached into a fresh slot (landable again) or safely removed
  const ln2 = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await post(`/api/slots/${ln2.slot}/kill`, {});
  check("killed lane's worktree survives on disk", exists(ln2.cwd));
  const probeRes = await post("/api/lanes", { repo: REPO }); // any repo slot can read the map
  const probe = (await probeRes.json()) as { slot: number; cwd: string };
  const wm2 = (await (await get(`/api/slots/${probe.slot}/worktrees`)).json()) as
    { worktrees: { path: string; branch: string; slot: number | null }[] };
  check("orphaned worktree listed with slot null",
    wm2.worktrees.some((w) => w.branch === ln2.branch && w.slot === null), JSON.stringify(wm2.worktrees));
  const att = await post("/api/lanes", { repo: REPO, attach: ln2.cwd });
  const attJ = (await att.json()) as { ok?: boolean; slot?: number; branch?: string; error?: string };
  check("orphan reattaches into a free slot with its lane tag intact",
    att.ok && attJ.branch === ln2.branch, JSON.stringify(attJ));
  check("attach refuses a worktree already open in a slot",
    (await post("/api/lanes", { repo: REPO, attach: ln2.cwd })).status === 409);
  // `.ok` alone proved only that the route answered. A land is a claim about DISK and GIT, so it is
  // asserted there too (the lanes-basic.ts pattern): the worktree is gone, git's own worktree
  // registry no longer carries it (an rm -rf without a prune leaves a stale entry behind), and the
  // slot it was reattached into is free again.
  const attLand = await post(`/api/slots/${attJ.slot}/land`, {});
  check("reattached orphan lands (clean, merged)", attLand.ok, await attLand.clone().text());
  check("landed orphan is gone from disk AND from git's worktree registry",
    !exists(ln2.cwd)
      && !spawnSync("git", ["-C", REPO, "worktree", "list", "--porcelain"]).stdout.toString().includes(ln2.cwd),
    spawnSync("git", ["-C", REPO, "worktree", "list", "--porcelain"]).stdout.toString().trim());
  check("landed orphan's slot is free again",
    ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
      .slots.find((x) => x.id === attJ.slot)?.cwd === null, `slot ${attJ.slot}`);

  // removal path: dirty orphan refused, clean orphan dropped; slot-held worktree refused
  const ln3 = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  check("remove refuses a worktree still open in a slot",
    (await post("/api/worktrees/remove", { repo: REPO, path: ln3.cwd })).status === 409);
  await post(`/api/slots/${ln3.slot}/kill`, {});
  await Bun.write(`${ln3.cwd}/code.txt`, "root\ndirty-orphan\n");
  check("remove refuses a dirty orphan",
    (await post("/api/worktrees/remove", { repo: REPO, path: ln3.cwd })).status === 409);
  spawnSync("git", ["-C", ln3.cwd, "checkout", "-q", "--", "code.txt"]);
  check("remove drops a clean orphan", (await post("/api/worktrees/remove", { repo: REPO, path: ln3.cwd })).ok);
  check("removed orphan gone from disk", !exists(ln3.cwd));

  // ☠ discard path: the deliberate-destruction endpoint MUST take the dirty+unmerged
  // orphan `remove` refuses — and must itself refuse slot-held trees and stale identities
  const ln4 = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
  await Bun.write(`${ln4.cwd}/junk.txt`, "experiment gone wrong\n");
  spawnSync("git", ["-C", ln4.cwd, "add", "junk.txt"]);
  spawnSync("git", ["-C", ln4.cwd, "commit", "-qm", "unmerged junk"]);
  await Bun.write(`${ln4.cwd}/dirty.txt`, "uncommitted\n");
  const ln4head = spawnSync("git", ["-C", ln4.cwd, "rev-parse", "HEAD"]).stdout.toString().trim();
  check("discard refuses a worktree still open in a slot",
    (await post("/api/worktrees/discard", { repo: REPO, path: ln4.cwd, branch: ln4.branch })).status === 409);
  await post(`/api/slots/${ln4.slot}/kill`, {});
  check("discard refuses on branch mismatch (stale board)",
    (await post("/api/worktrees/discard", { repo: REPO, path: ln4.cwd, branch: "not-the-branch" })).status === 409);
  const discRes = await post("/api/worktrees/discard", { repo: REPO, path: ln4.cwd, branch: ln4.branch });
  const discJ = (await discRes.json()) as { ok?: boolean; head?: string | null; branchDeleted?: boolean };
  check("discard drops a dirty, unmerged orphan (the case remove refuses)", discRes.ok, JSON.stringify(discJ));
  check("discard returns the pre-delete head sha as undo ammo", discJ.head === ln4head, `${discJ.head} vs ${ln4head}`);
  check("discarded worktree gone from disk", !exists(ln4.cwd));
  check("discarded branch deleted",
    discJ.branchDeleted === true
      && spawnSync("git", ["-C", REPO, "rev-parse", "--verify", "-q", `refs/heads/${ln4.branch}`]).status !== 0);
  check("discard on an unknown path is refused",
    (await post("/api/worktrees/discard", { repo: REPO, path: ln4.cwd, branch: ln4.branch })).status === 400);
  await post(`/api/slots/${probe.slot}/land`, {}); // clean up the probe lane too
  await post(`/api/slots/${receiverA}/kill`, {});
  await post(`/api/slots/${receiverB}/kill`, {});
  await codexWritingWorkers();
  await preserveMergeHistory();
  await reverifyHeldCandidate();
  await rebuildBundleAfterClientLand();
}

// THE LIVE CLIENT FOLLOWS A CLIENT LAND (server.ts#rebuildBundleAfterLand). The fixture repo IS the
// server's live checkout (FLEET_REPO_DIR), with src/, a tracked public/index.html and five gitignored
// bundles made old on purpose — the 2026-10-08 shape, where ab6c00d5 landed src/client.ts and
// public/app.js stayed on the build before it. The build is a stub that records where it ran and
// touches the bundles (server.ts#BUNDLES), so the check measures the land's decision and its note, not bun build.
// Three lands in a fixed order: a docs land over a stale bundle (never builds), a client land
// (builds, note says ok), a client land whose build exits 3 (lands anyway, note carries the error).
async function rebuildBundleAfterClientLand(): Promise<void> {
  const repo = `${ROOT}/bundle-build-repo`;
  const verify = `${ROOT}/bundle-build-verify`;
  const runs = `${ROOT}/bundle-build-runs`;
  const failMode = `${ROOT}/bundle-build-fail`;
  const bundles = ["app.js", "share.js", "helper.js", "hub.js", "k15.js", "seite.js"].map((f) => `${repo}/public/${f}`);
  const git = (cwd: string, ...args: string[]): string => {
    const r = spawnSync("git", ["-C", cwd, ...args]);
    if (r.status !== 0) throw new Error(`bundle build fixture ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  };
  // older than anything the fixture commits from here on — bundleStale reads true until a build ran
  const ageBundles = (): void => {
    const past = new Date(Date.now() - 120_000);
    for (const b of bundles) utimesSync(b, past, past);
  };
  const ranIn = (): string[] => existsSync(runs) ? readFileSync(runs, "utf8").split("\n").filter(Boolean) : [];
  type Note = { mainAfter?: string; bundleBuild?: { ok: boolean | null; ms?: number; exitCode?: number | null;
    reason?: string; out?: string; skipped?: string } };
  type Lane = { slot: number; cwd: string; branch: string };
  let lane: Lane | null = null;
  const land = async (file: string, body: string): Promise<{ landed: boolean; head: string; note: Note | null }> => {
    const r = await post("/api/lanes", { repo });
    const l = await r.json() as Lane;
    if (!r.ok || !l.slot || !l.cwd) throw new Error(`bundle build lane: ${JSON.stringify(l)}`);
    lane = l;
    mkdirSync(`${l.cwd}/${file.replace(/\/[^/]+$/, "")}`, { recursive: true });
    writeFileSync(`${l.cwd}/${file}`, body);
    git(l.cwd, "add", file);
    git(l.cwd, "commit", "-m", `lane changes ${file}`);
    const candidate = git(l.cwd, "rev-parse", "HEAD");
    await settleForMerge(l.slot);
    await post(`/api/slots/${l.slot}/merge`, {});
    const verdict = await waitMerge(l.slot);
    if (!verdict.gone) await post(`/api/slots/${l.slot}/kill`, {});
    lane = null;
    const head = git(repo, "rev-parse", "main");
    const raw = spawnSync("git", ["-C", repo, "notes", "--ref=fleet/land", "show", head]);
    const one = landedAsOne(repo, "main");
    return { landed: one.ok && one.from === candidate, head, note: raw.status === 0 ? JSON.parse(raw.stdout.toString()) as Note : null };
  };
  try {
    rmSync(repo, { recursive: true, force: true });
    rmSync(runs, { force: true });
    rmSync(failMode, { force: true });
    mkdirSync(`${repo}/src`, { recursive: true });
    mkdirSync(`${repo}/public`, { recursive: true });
    mkdirSync(`${repo}/docs`, { recursive: true });
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.name", "E2E");
    git(repo, "config", "user.email", "e2e@example.invalid");
    git(repo, "config", "commit.gpgsign", "false");
    writeFileSync(`${repo}/.gitignore`, "public/*.js\n");
    writeFileSync(`${repo}/src/client.ts`, "export const v = 1;\n");
    writeFileSync(`${repo}/public/index.html`, "<!doctype html><script src=app.js></script>\n");
    writeFileSync(`${repo}/docs/notes.md`, "root\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "root");
    for (const b of bundles) writeFileSync(b, "// old build\n");
    ageBundles();
    writeFileSync(verify, "#!/bin/sh\necho 'ALL PASS'\n", { mode: 0o755 });
    await restartSrv({
      FLEET_REPO_DIR: repo, FLEET_VERIFY_CMD: verify, FLEET_VERIFY_CMD_REPOS: JSON.stringify({ [repo]: verify }),
      FLEET_DEPLOY_BUILD_CMD: `if [ -f '${failMode}' ]; then echo 'fixture build broke' >&2; exit 3; fi; `
        + `pwd -P >> '${runs}' && touch public/app.js public/share.js public/helper.js public/hub.js public/k15.js public/seite.js`,
    });
    await setMergeMode("blocked");

    const appBefore = statSync(bundles[0]).mtimeMs;
    const docs = await land("docs/notes.md", "root\ndocs only\n");
    check("bundle build: a docs-only land over a stale bundle lands and builds nothing — no run, no note field",
      docs.landed && ranIn().length === 0 && statSync(bundles[0]).mtimeMs === appBefore
        && docs.note?.mainAfter === docs.head && docs.note.bundleBuild === undefined,
      JSON.stringify({ docs, ran: ranIn() }));

    const client = await land("src/client.ts", "export const v = 2;\n");
    const committedMs = Number(git(repo, "show", "-s", "--format=%ct", client.head)) * 1000;
    const facts = await (await get("/api/sessions")).json() as { bundleStale?: { stale?: boolean | null } | null };
    check("bundle build: a client land rebuilds the bundle in the live checkout and says so on its land note",
      client.landed && client.note?.mainAfter === client.head && client.note.bundleBuild?.ok === true
        && typeof client.note.bundleBuild.ms === "number"
        && ranIn().length === 1 && ranIn()[0] === realpathSync(repo)
        && statSync(bundles[0]).mtimeMs > committedMs && facts.bundleStale?.stale === false,
      JSON.stringify({ client, ran: ranIn(), appJsMtime: statSync(bundles[0]).mtimeMs, committedMs, facts: facts.bundleStale }));

    writeFileSync(failMode, "fail\n");
    ageBundles();
    const broken = await land("src/client.ts", "export const v = 3;\n");
    check("bundle build: a failing build does not undo the land — the note carries ok:false, the exit code and the output",
      broken.landed && broken.note?.bundleBuild?.ok === false && broken.note.bundleBuild.exitCode === 3
        && (broken.note.bundleBuild.out ?? "").includes("fixture build broke") && ranIn().length === 1,
      JSON.stringify({ broken, ran: ranIn() }));
  } finally {
    rmSync(failMode, { force: true });
    if (lane) await post(`/api/slots/${(lane as Lane).slot}/kill`, {});
    await restartSrv();
  }
}

// THE RE-VERIFY DOOR (`{reverify:true}`, server.ts#reverifyRefusal/#reverifyJob), against the shape
// lane 0A stood in on 2026-10-02: resolved, resolvedBy author, verify RED — and the red FOREIGN, a
// failure outside the tree that was repaired without the candidate or main moving. The foreign red
// is forced by a flag file the gate reads and the tree never contains; the lane carries the marker
// only so no other tree in this run can be reddened by it. The resolution is written onto the
// persisted verdict with the server stopped (the Q4 legacy fixture's method): the author round trip
// is proved in ② above, and the door under test is about the verdict, not about who wrote it.
async function reverifyHeldCandidate(): Promise<void> {
  const delegate = process.env.FLEET_VERIFY_CMD ?? "";
  const verify = `${ROOT}/reverify-foreign-verify`;
  const foreign = `${ROOT}/reverify-foreign-red`;
  const git = (cwd: string, ...args: string[]): string =>
    spawnSync("git", ["-C", cwd, ...args]).stdout.toString().trim();
  const commitIn = async (cwd: string, msg: string): Promise<boolean> => {
    for (let i = 0; i < 20; i++) {
      if (spawnSync("git", ["-C", cwd, "commit", "-qm", msg]).status === 0) return true;
      await Bun.sleep(150);
    }
    return false;
  };
  type Lane = { slot: number; cwd: string; branch: string };
  type Held = { resolvedBy?: string; at?: number };
  let lane: Lane | null = null;
  let landed = false;
  try {
    check("re-verify setup: the run's own verify command is known, so the foreign-red gate can delegate to it",
      delegate !== "" && existsSync(delegate), delegate);
    if (!delegate) return;
    writeFileSync(verify, `#!/bin/sh
if [ -f '${foreign}' ] && git grep -qI REVERIFYFOREIGN -- . 2>/dev/null; then
  echo "verify FAIL: foreign red — the failure is outside this tree"
  exit 1
fi
exec '${delegate}' "$@"
`, { mode: 0o755 });
    writeFileSync(foreign, "red\n");
    await restartSrv({ FLEET_VERIFY_CMD: verify });
    await setMergeMode("blocked");
    lane = (await (await post("/api/lanes", { repo: REPO })).json()) as Lane;
    await Bun.write(`${lane.cwd}/reverify-held.txt`, "held candidate, REVERIFYFOREIGN fixture\n");
    spawnSync("git", ["-C", lane.cwd, "add", "reverify-held.txt"]);
    const laneCommit = await commitIn(lane.cwd, "reverify held candidate");
    await Bun.write(`${REPO}/reverify-main.txt`, "main side\n"); // different file → clean rebase
    spawnSync("git", ["-C", REPO, "add", "reverify-main.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "reverify main work"]);
    await settleForMerge(lane.slot);
    await post(`/api/slots/${lane.slot}/merge`, {});
    const first = await waitMerge(lane.slot);
    const candidate = first.last?.candidateSha ?? "";
    const firstOk = laneCommit && first.last?.status === "resolved" && first.last.verify?.ok === false
      && first.last.verify.out.includes("foreign red") && /^[0-9a-f]{40,64}$/.test(candidate)
      && /^[0-9a-f]{40,64}$/.test(first.last.diffHash ?? "");
    check("re-verify setup: the forced foreign red stops the candidate as resolved with verify ok:false and a bound identity",
      firstOk, JSON.stringify(first.last));
    if (!firstOk) return;
    await stopSrv();
    const state = (await Bun.file(`${ROOT}/fleet.json`).json()) as { merges?: Record<string, Record<string, unknown>> };
    const row = state.merges?.[String(lane.slot)];
    if (row) { row.conflicted = ["reverify-held.txt"]; row.resolvedBy = "author"; }
    await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(state, null, 2));
    await restartSrv({ FLEET_VERIFY_CMD: verify });
    const held = await waitMerge(lane.slot);
    const mainSha = git(REPO, "rev-parse", "main");
    const heldOk = row !== undefined && (held.last as Held | null)?.resolvedBy === "author"
      && held.last?.candidateSha === candidate && held.last.mainSha === mainSha;
    check("re-verify setup: the persisted verdict now holds the author resolution 0A carried, bound to the unmoved main",
      heldOk, JSON.stringify({ held: held.last, mainSha }));
    const heldV = held.last;
    if (!heldOk || !heldV) return;

    // the gap itself, measured before the door: ⏫ is held, confirm refuses the red
    await settleForMerge(lane.slot);
    const holdR = (await (await post(`/api/slots/${lane.slot}/merge`, {})).json()) as
      { running?: boolean; status?: string; detail?: string };
    const confR = await post(`/api/slots/${lane.slot}/merge`, { confirm: true });
    const conf = (await confR.json()) as { detail?: string };
    check("re-verify gap: without the door ⏫ is held by the ⏸ guard and confirm refuses the recorded red",
      holdR.running === false && holdR.status === "resolved" && (holdR.detail ?? "").includes("awaits your review")
        && confR.status === 409 && (conf.detail ?? "").includes("not green"),
      JSON.stringify({ holdR, confirm: confR.status, conf }));
    const bothR = await post(`/api/slots/${lane.slot}/merge`, { confirm: true, reverify: true });
    check("re-verify: confirm and reverify in one request are refused 400 — two acts, never one",
      bothR.status === 400, String(bothR.status));

    // (1) a DIFFERENT candidate is refused 409 and nothing is measured or written
    await Bun.write(`${lane.cwd}/reverify-unreviewed.txt`, "committed after the verdict\n");
    spawnSync("git", ["-C", lane.cwd, "add", "reverify-unreviewed.txt"]);
    const moved = await commitIn(lane.cwd, "candidate changed after the verdict");
    await settleForMerge(lane.slot);
    const staleR = await post(`/api/slots/${lane.slot}/merge`, { reverify: true });
    const stale = (await staleR.json()) as { status?: string; reverify?: boolean };
    const afterStale = await waitMerge(lane.slot);
    check("re-verify (1): a candidate that is not the bound one is refused 409 stale, and the verdict is untouched",
      moved && staleR.status === 409 && stale.status === "stale" && stale.reverify === false
        && (afterStale.last as Held | null)?.at === (heldV as Held).at
        && afterStale.last?.verify?.at === heldV.verify?.at,
      JSON.stringify({ status: staleR.status, stale, verdict: afterStale.last }));
    spawnSync("git", ["-C", lane.cwd, "reset", "-q", "--hard", candidate]);
    // …and a MOVED TARGET is refused too: the hold has lapsed there, ⏫ is the way
    await Bun.write(`${REPO}/reverify-target-moved.txt`, "main moved\n");
    spawnSync("git", ["-C", REPO, "add", "reverify-target-moved.txt"]);
    spawnSync("git", ["-C", REPO, "commit", "-qm", "reverify target moved"]);
    await settleForMerge(lane.slot);
    const movedR = await post(`/api/slots/${lane.slot}/merge`, { reverify: true });
    const movedBody = (await movedR.json()) as { detail?: string };
    spawnSync("git", ["-C", REPO, "reset", "-q", "--hard", mainSha]);
    check("re-verify (1b): a moved target is refused 409 and sent to ⏫",
      movedR.status === 409 && (movedBody.detail ?? "").includes("moved since the verdict")
        && git(lane.cwd, "rev-parse", "HEAD") === candidate && git(REPO, "rev-parse", "main") === mainSha,
      JSON.stringify({ status: movedR.status, movedBody }));

    // (2) the foreign failure still stands: re-measured RED, held, with a NEW verdict
    await settleForMerge(lane.slot);
    const redR = await post(`/api/slots/${lane.slot}/merge`, { reverify: true });
    const redStart = (await redR.json()) as { running?: boolean; candidate?: string };
    const red = await waitMerge(lane.slot);
    check("re-verify (2): the same candidate re-measured RED stays held with a new verdict, resolution kept, main unmoved",
      redR.ok && redStart.running === true && redStart.candidate === candidate
        && red.last?.status === "resolved" && red.last.landed === false && red.last.verify?.ok === false
        && (red.last.verify.at ?? 0) > (heldV.verify?.at ?? 0)
        && ((red.last as Held).at ?? 0) > ((heldV as Held).at ?? 0)
        && red.last.candidateSha === candidate && red.last.diffHash === heldV.diffHash
        && (red.last as Held).resolvedBy === "author" && (red.last.conflicted ?? []).includes("reverify-held.txt")
        && red.last.detail.includes("still RED") && git(REPO, "rev-parse", "main") === mainSha,
      JSON.stringify({ redStart, verdict: red.last }));

    // (3) the foreign failure is repaired outside the tree: re-measured GREEN, then the EXISTING confirm lands
    rmSync(foreign, { force: true });
    await settleForMerge(lane.slot);
    await post(`/api/slots/${lane.slot}/merge`, { reverify: true });
    const green = await waitMerge(lane.slot);
    check("re-verify (3): the same candidate re-measured GREEN, still held for review — the door itself never lands",
      green.last?.status === "resolved" && green.last.landed === false && green.last.verify?.ok === true
        && green.last.candidateSha === candidate && green.last.diffHash === heldV.diffHash
        && green.last.detail.includes("GREEN") && git(REPO, "rev-parse", "main") === mainSha,
      JSON.stringify(green.last));
    await settleForMerge(lane.slot);
    const landR = await post(`/api/slots/${lane.slot}/merge`, { confirm: true });
    const land = (await landR.json()) as { status?: string; landed?: boolean };
    landed = land.landed === true;
    check("re-verify (3): green leads into the existing confirm, which lands exactly the re-measured candidate",
      landR.ok && land.status === "merged" && landed && git(REPO, "rev-parse", "main") === candidate,
      JSON.stringify({ status: landR.status, land, main: git(REPO, "rev-parse", "main"), candidate }));
    const rows = readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n").filter(Boolean)
      .flatMap((l) => { try { return [JSON.parse(l) as { event?: string; detail?: string; reverify?: boolean;
        verifyOk?: boolean | null; stopKind?: string | null }]; } catch { return []; } })
      .filter((r) => r.event === "merge_verdict" && r.detail === lane?.branch && r.reverify === true);
    check("re-verify: each measurement is one merge_verdict ledger row (red, then green); a refusal writes none",
      rows.length === 2 && rows[0].verifyOk === false && rows[0].stopKind === "red"
        && rows[1].verifyOk === true && rows[1].stopKind === "conflict",
      JSON.stringify(rows));
  } finally {
    rmSync(foreign, { force: true });
    if (lane && !landed) {
      await post(`/api/slots/${lane.slot}/kill`, {});
      await post("/api/worktrees/discard", { repo: REPO, path: lane.cwd, branch: lane.branch });
    }
    if (landed) {
      spawnSync("git", ["-C", REPO, "rm", "-q", "reverify-held.txt"]);
      spawnSync("git", ["-C", REPO, "commit", "-qm", "cleanup: drop the re-verify fixture from main"]);
    }
    await restartSrv();
  }
}
