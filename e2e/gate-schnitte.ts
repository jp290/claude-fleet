// The four fixture sets of fleet-e2e-harness.ts that cut functions out of server.ts (and src/client.ts) as text and run them with
// stubs. They live here, apart from the harness, because the harness boots an instance the moment it is imported (and ends in
// process.exit), so nothing could run them alone. ci/schnitte-vorprobe.ts runs them in seconds before the merge check's big jobs; the
// harness runs them again inside the claude-gate. A function that gains a new name needs its stub in the fixture that cuts it.
import { basename } from "node:path";
import { codexModelSupport, type CodexModelSupport } from "../model-register";
import { rechteFuerHarness } from "../session-rechte";
import { weglassenFuerHarness } from "../server/weglassen";
import { readCodexFirstTurn, readCodexFirstTurnEvidence, readCodexRollout } from "../server/conversation-read";
import { codexPermissionsFrom, type Slot } from "../server/types";
import type { SlotInfo } from "../src/client";


// FIXTURE TWIN of session-blocks.ts#harnessFamilie: the extracted openSlot/ensureSlot bodies need the pure family
// map, but e2e/pins.ts counts every file importing session-blocks as a resolver (server.ts must stay the only one).
const harnessFamilie = (id: string): "claude" | "codex" | "pi" | "agy" | "container" =>
  id === "codex" ? "codex" : id === "container" ? "container" : id === "agy" ? "agy" : id.startsWith("pi") ? "pi" : "claude";
// ...and the TWIN of server.ts#startAlsDatei, the one question whether a seat's start reaches it as a file (pi, agy)
const startAlsDatei = (harness: string | null | undefined): boolean => {
  const f = harnessFamilie(harness ?? "claude");
  return f === "pi" || f === "agy";
};

export async function checkPaneAgentAtFixtures(source: string, checkFixture: (name: string, ok: boolean, detail: string) => void): Promise<void> {
  const start = source.indexOf("async function paneAgentAt(");
  const end = source.indexOf("\n}\n", start);
  if (start < 0 || end < 0) {
    checkFixture("paneAgentAt fixture precondition: original function is bounded", false, "source function absent");
    return;
  }
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(start, end + 3));
  type ProbeState = "alive" | "no-agent" | "no-pane" | "unprobed";
  type ProcessFixture = { comm: string; exe?: string; exeError?: "ENOENT" | "EACCES"; code?: number };
  type Fixture = {
    name: string; platform: "linux" | "darwin"; processes: Record<string, ProcessFixture>;
    children?: string[]; panePid?: string; target?: string; comms?: string[];
    want: ProbeState; exePids: string[]; commPids: string[];
  };
  const shell = { comm: "sh", exe: "/bin/sh" };
  const fixtures: Fixture[] = [
    { name: "Linux node-MainThread wrapper above native codex", platform: "linux",
      processes: { "100": shell, "101": { comm: "MainThread", exe: "/test/bin/node" },
        "102": { comm: "codex", exe: "/test/bin/codex" } }, children: ["101"],
      want: "alive", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux node-MainThread as pane process", platform: "linux",
      processes: { "100": { comm: "MainThread", exe: "/test/bin/node" } }, target: "%17",
      want: "alive", exePids: ["100"], commPids: ["100"] },
    { name: "Linux direct codex", platform: "linux",
      processes: { "100": { comm: "codex", exe: "/test/bin/codex" } },
      want: "alive", exePids: ["100"], commPids: ["100"] },
    { name: "Linux renamed native codex child", platform: "linux",
      processes: { "100": shell, "101": { comm: "MainThread", exe: "/test/bin/codex" } }, children: ["101"],
      want: "alive", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux foreign MainThread executable", platform: "linux",
      processes: { "100": shell, "101": { comm: "MainThread", exe: "/test/bin/foreign" } }, children: ["101"],
      want: "no-agent", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux codex grandchild behind foreign MainThread stays out of scope", platform: "linux",
      processes: { "100": shell, "101": { comm: "MainThread", exe: "/test/bin/foreign" },
        "102": { comm: "codex", exe: "/test/bin/codex" } }, children: ["101"],
      want: "no-agent", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux PID vanishes between ps and exe despite matching comm", platform: "linux",
      processes: { "100": shell, "101": { comm: "codex", exeError: "ENOENT" } }, children: ["101"],
      want: "no-agent", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux unreadable MainThread executable", platform: "linux",
      processes: { "100": shell, "101": { comm: "MainThread", exeError: "EACCES" } }, children: ["101"],
      want: "no-agent", exePids: ["100", "101"], commPids: ["100", "101"] },
    { name: "Linux unreadable executable despite matching node comm", platform: "linux",
      processes: { "100": { comm: "node", exeError: "EACCES" } },
      want: "no-agent", exePids: ["100"], commPids: ["100"] },
    { name: "Linux PID gone before ps", platform: "linux", processes: { "100": shell }, children: ["101"],
      want: "no-agent", exePids: ["100"], commPids: ["100", "101"] },
    { name: "Linux failed ps with stale matching output", platform: "linux",
      processes: { "100": { comm: "codex", exe: "/test/bin/codex", code: 1 } },
      want: "no-agent", exePids: [], commPids: ["100"] },
    { name: "macOS node wrapper path", platform: "darwin",
      processes: { "100": { comm: "/bin/zsh" }, "101": { comm: "/test/bin/node" } }, children: ["101"],
      want: "alive", exePids: [], commPids: ["100", "101"] },
    { name: "macOS direct native codex path", platform: "darwin",
      processes: { "100": { comm: "/test/native/bin/codex" } },
      want: "alive", exePids: [], commPids: ["100"] },
    { name: "macOS foreign MainThread", platform: "darwin", processes: { "100": { comm: "MainThread" } },
      want: "no-agent", exePids: [], commPids: ["100"] },
    { name: "absent pane", platform: "linux", processes: {}, panePid: "",
      want: "no-pane", exePids: [], commPids: [] },
    { name: "undeclared harness", platform: "linux", processes: {}, comms: [],
      want: "unprobed", exePids: [], commPids: [] },
  ];
  for (const fixture of fixtures) {
    const commPids: string[] = [];
    const exePids: string[] = [];
    const tmuxCalls: string[][] = [];
    const parentPids: string[] = [];
    const spawn = (argv: string[]) => {
      let out: string;
      let status: number;
      if (argv[0] === "ps" && argv.length === 5 && argv[1] === "-o" && argv[2] === "comm=" && argv[3] === "-p") {
        const pid = argv[4]!;
        commPids.push(pid);
        const proc = fixture.processes[pid];
        out = proc?.comm ?? "";
        status = proc?.code ?? (proc ? 0 : 1);
      } else if (argv[0] === "pgrep" && argv.length === 3 && argv[1] === "-P" && argv[2] === "100") {
        parentPids.push(argv[2]);
        out = (fixture.children ?? []).join("\n");
        status = out ? 0 : 1;
      } else throw new Error("probe issued an unexpected process command");
      return { stdout: new Response(out).body, exited: Promise.resolve(status) };
    };
    const readlink = async (path: string): Promise<string> => {
      const pid = /^\/proc\/(\d+)\/exe$/.exec(path)?.[1];
      if (!pid) throw new Error("probe requested a non-executable path");
      exePids.push(pid);
      const proc = fixture.processes[pid];
      if (!proc?.exe || proc.exeError) throw Object.assign(new Error("executable measurement failed"), { code: proc?.exeError ?? "ENOENT" });
      return proc.exe;
    };
    const tmux = async (...args: string[]) => {
      tmuxCalls.push(args);
      return { out: fixture.panePid ?? "100", code: 0 };
    };
    try {
      const probe = new Function("Bun", "process", "readlink", "basename", "tmux", "paneTarget", "Response",
        code + "\nreturn paneAgentAt;")({ spawn }, { platform: fixture.platform }, readlink, basename, tmux,
          (target: string) => `=${target}:`, Response) as (target: string, comms: string[]) => Promise<ProbeState>;
      const got = await probe(fixture.target ?? "s1", fixture.comms ?? ["codex", "node"]);
      checkFixture(`paneAgentAt: ${fixture.name}`, got === fixture.want, `expected=${fixture.want} actual=${got}`);
      const expectedTmux = fixture.comms?.length === 0 ? []
        : [["display-message", "-p", "-t", fixture.target ?? "=s1:", "#{pane_pid}"]];
      checkFixture(`paneAgentAt scope: ${fixture.name}`,
        JSON.stringify(commPids) === JSON.stringify(fixture.commPids)
        && JSON.stringify(exePids) === JSON.stringify(fixture.exePids)
        && JSON.stringify(tmuxCalls) === JSON.stringify(expectedTmux) && parentPids.length <= 1,
        `commPids=${commPids} exePids=${exePids} parentPids=${parentPids}`);
    } catch (error) {
      checkFixture(`paneAgentAt fixture execution: ${fixture.name}`, false, error instanceof Error ? error.message : "unknown error");
    }
  }
}

export async function checkCodexFirstTurnFixtures(source: string, client: string,
  checkFixture: (name: string, ok: boolean, detail: string) => void): Promise<void> {
  // Synthetic timeline (ms relative to epoch):
  // t | event                         | exclusive owner
  // 1 | historical success            | predecessor
  // 20| open A / B                    | A / B
  // 21| task_started                  | A / B
  // 22| commentary, still alive       | A / B
  // 23| model-400 / terminal success  | A / B
  // 30| recycle A                     | replacement C
  const epoch = 1_790_000_000_000;
  const event = (t: number, payload: Record<string, unknown>) => JSON.stringify({
    type: "event_msg", timestamp: new Date(epoch + t).toISOString(), payload });
  const start = (t: number, id: string) => event(t, { type: "task_started", turn_id: id });
  const success = (t: number, id: string) => event(t, { type: "task_complete", turn_id: id, last_agent_message: "done" });
  const failure = event(23, { type: "task_complete", turn_id: "A", last_agent_message: null,
    error: { message: "HTTP 400: model fixture unsupported", codex_error_info: "bad_request" } });
  const files = new Map<string, Buffer>();
  const identities = new Map<string, { dev: number; ino: number }>();
  const reads: string[] = [];
  const put = (id: string, lines: string[]) => files.set(`/fixture/${id}`, Buffer.from(lines.join("\n") + "\n"));
  const section = (text: string, from: string, to: string) => {
    const a = text.indexOf(from), b = text.indexOf(to, a);
    if (a < 0 || b < 0) throw new Error(`missing original ${from}`);
    return new Bun.Transpiler({ loader: "ts" }).transformSync(text.slice(a, b));
  };
  try {
    const scanner = section(source, "const codexFirstTurnCursors =", "async function tickGit()");
    const makeScanner = () => new Function("harnessOf", "codexContextFile", "openSync", "fstatSync", "Buffer",
      "readSync", "closeSync", "readCodexFirstTurnEvidence", "exportRedactor", scanner + "\nreturn {tickCodexFirstTurn,codexFirstTurnView};")(
        (id: string) => ({ id }), ({ sessionId }: { sessionId: string }) => files.has(`/fixture/${sessionId}`) ? `/fixture/${sessionId}` : null,
        (file: string) => { reads.push(file); return file; },
        (file: string) => ({ size: files.get(file)!.length, ...(identities.get(file) ?? { dev: 1, ino: 1 }) }), Buffer,
        (file: string, buffer: Buffer, offset: number, length: number, position: number) => files.get(file)!.copy(buffer, offset, position, position + length),
        () => {}, readCodexFirstTurnEvidence, () => ({ clean: (s: string) => s.replace("fixture-secret", "[redacted]") })) as {
          tickCodexFirstTurn: (s: Slot) => void; codexFirstTurnView: (s: Slot) => Slot["codexFirstTurn"] };
    const scan = makeScanner();
    const a = { id: 17, cwd: "/repo", harness: "codex", openedAt: epoch + 20, selfToken: "token-A", sessionId: "session-A" } as Slot;
    const b = { ...a, id: 18, selfToken: "token-B", sessionId: "session-B" } as Slot;
    put("foreign", [start(21, "foreign"), success(23, "foreign")]);
    put("session-A", [start(0, "old"), success(1, "old"), start(21, "A")]);
    scan.tickCodexFirstTurn(a);
    checkFixture("first model turn: accepted is running, not successful", a.codexFirstTurn?.turn.state === "running"
      && a.codexFirstTurn.turn.acceptedAt === epoch + 21, JSON.stringify(a.codexFirstTurn));
    const commentary = JSON.stringify({ type: "response_item", timestamp: new Date(epoch + 22).toISOString(),
      payload: { type: "message", role: "assistant", phase: "commentary", content: [{ text: "HTTP 400 in quoted user data" }] } });
    put("session-A", [start(0, "old"), success(1, "old"), start(21, "A"), commentary]);
    scan.tickCodexFirstTurn(a);
    checkFixture("first model turn: commentary and a quoted error prove neither failure nor success",
      a.codexFirstTurn?.turn.state === "running", JSON.stringify(a.codexFirstTurn));
    put("session-A", [start(0, "old"), success(1, "old"), start(21, "A"), commentary, failure, start(24, "later"), success(25, "later")]);
    scan.tickCodexFirstTurn(a);
    const observed = scan.codexFirstTurnView(a);
    checkFixture("first model turn: model-400 has source, event time and observer time on A",
      observed?.source === "codex-rollout" && observed.openedAt === epoch + 20 && observed.sessionId === "session-A"
      && observed.observedAt >= epoch && observed.turn.state === "failed" && observed.turn.completedAt === epoch + 23
      && observed.turn.error?.code === "bad_request" && observed.turn.error.message === "HTTP 400: model fixture unsupported",
      JSON.stringify(observed));
    const rd = section(source, "async function paneReadiness(", "\n// Fresh founding prompts");
    const ready = new Function("harnessOf", "tmux", "paneTarget", "sess", rd + "\nreturn paneReadiness;")(
      () => ({ readiness: { accept: />_ OpenAI Codex \(v/, blocks: [] } }),
      async () => ({ code: 0, out: ">_ OpenAI Codex (v0.160.0)\nHTTP 400: model fixture unsupported\n›" }),
      (s: string) => s, (id: number) => `s${id}`) as (s: Slot) => Promise<{ state: string }>;
    checkFixture("first model turn: a living ready TUI retains readiness, failure is separate",
      (await ready(a)).state === "ready" && observed?.turn.state === "failed", JSON.stringify(observed));
    put("session-B", [start(21, "B"), success(23, "B")]);
    scan.tickCodexFirstTurn(b);
    checkFixture("first model turn: successful B cannot overwrite failed A", b.codexFirstTurn?.turn.state === "succeeded"
      && a.codexFirstTurn?.turn.state === "failed" && !reads.includes("/fixture/foreign"), JSON.stringify(b.codexFirstTurn));
    const ui = section(client, "function codexTurnOf(", "\n// THE FIFTH READING:");
    type TurnSlot = Pick<SlotInfo, "agent" | "openedAt" | "lastOutput" | "codexRecovery" | "codexFirstTurn">;
    const display = new Function("RECENT_MS", "SLEEP_MS", ui + "\nreturn {outputState,codexTurnLine};")(5000, 1_800_000) as {
      outputState: (s: TurnSlot, now: number, awake: boolean) => string; codexTurnLine: (s: TurnSlot) => string };
    const uiA = { ...a, agent: "alive" as const, lastOutput: epoch + 23,
      codexRecovery: { state: "bound" as const, sessionId: a.sessionId, disconnectSeenAt: null } };
    checkFixture("first model turn: client shows alive model-400 as broken with provenance",
      display.outputState(uiA, epoch + 24, true) === "bad" && display.codexTurnLine(uiA).includes("bad_request")
      && display.codexTurnLine(uiA).includes("Source: codex-rollout"), display.codexTurnLine(uiA));
    checkFixture("first model turn: sessions wire projects the occupant-bound observation",
      source.includes("}, codexFirstTurn: codexFirstTurnView(s) } : {})"), "GET /api/sessions source projection");
    a.openedAt = epoch + 30; a.selfToken = "token-C";
    checkFixture("first model turn: recycled occupation hides A before the next tick",
      scan.codexFirstTurnView(a) === null
      && display.outputState({ ...uiA, openedAt: a.openedAt }, epoch + 31, true) === "work", "same slot and rollout, new openedAt");
    scan.tickCodexFirstTurn(a);
    checkFixture("first model turn: recycled C does not inherit old success or failure", a.codexFirstTurn === null, JSON.stringify(a.codexFirstTurn));
    put("session-A", [start(0, "old"), success(1, "old"), start(21, "A"), commentary, failure, start(24, "later"), success(25, "later"), start(31, "C"), success(32, "C")]);
    scan.tickCodexFirstTurn(a);
    checkFixture("first model turn: recycled C can prove its own successful turn", scan.codexFirstTurnView(a)?.turn.turnId === "C"
      && a.codexFirstTurn?.turn.state === "succeeded", JSON.stringify(a.codexFirstTurn));
    const reboot = makeScanner(); reboot.tickCodexFirstTurn(b);
    checkFixture("first model turn: restart re-reads exact B instead of persisting a cached claim",
      reboot.codexFirstTurnView(b)?.turn.state === "succeeded" && b.codexFirstTurn?.sessionId === "session-B", JSON.stringify(b.codexFirstTurn));
    const replaced = { ...b, id: 42, selfToken: "replaced", sessionId: "replaced", codexFirstTurn: null } as Slot;
    put("replaced", [start(21, "original"), success(23, "original")]); scan.tickCodexFirstTurn(replaced);
    checkFixture("first model turn: file replacement probe begins with a proved success",
      replaced.codexFirstTurn?.turn.state === "succeeded" && replaced.codexFirstTurn.turn.turnId === "original", JSON.stringify(replaced.codexFirstTurn));
    const originalSize = files.get("/fixture/replaced")!.length;
    put("replaced", [start(21, "replacement"), JSON.stringify({ type: "padding", payload: { text: "x".repeat(500) } })]);
    identities.set("/fixture/replaced", { dev: 1, ino: 2 }); scan.tickCodexFirstTurn(replaced);
    checkFixture("first model turn: a new inode at the same path cannot retain old success",
      files.get("/fixture/replaced")!.length >= originalSize && replaced.codexFirstTurn?.turn.state === "running"
      && replaced.codexFirstTurn.turn.turnId === "replacement", JSON.stringify(replaced.codexFirstTurn));
    put("replaced", [start(21, "other-device"), success(23, "other-device"), JSON.stringify({ type: "padding", payload: { text: "x".repeat(600) } })]);
    identities.set("/fixture/replaced", { dev: 2, ino: 2 }); scan.tickCodexFirstTurn(replaced);
    checkFixture("first model turn: a new device resets the cursor even with the same inode",
      replaced.codexFirstTurn?.turn.state === "succeeded" && replaced.codexFirstTurn.turn.turnId === "other-device", JSON.stringify(replaced.codexFirstTurn));
    for (const terminal of ["task_complete", "turn_complete"] as const) {
      const oldStart = event(1, { type: terminal === "task_complete" ? "task_started" : "turn_started", turn_id: "predecessor" });
      const oldFailure = event(21, { type: terminal, turn_id: "predecessor",
        error: { message: "predecessor model failed", codex_error_info: "bad_request" } });
      const turn = readCodexFirstTurn([oldStart, oldFailure], epoch + 20);
      checkFixture(`first model turn: ${terminal} failure whose start precedes openedAt is excluded`, turn === null, JSON.stringify(turn));
      const lane = { ...b, id: 44, selfToken: terminal, sessionId: `predecessor-${terminal}`, codexFirstTurn: null } as Slot;
      put(lane.sessionId!, [oldStart]); scan.tickCodexFirstTurn(lane);
      put(lane.sessionId!, [oldStart, oldFailure]); scan.tickCodexFirstTurn(lane);
      checkFixture(`first model turn: ${terminal} predecessor identity survives a tick boundary`,
        scan.codexFirstTurnView(lane) === null && lane.codexFirstTurn === null, JSON.stringify(lane.codexFirstTurn));
      put(lane.sessionId!, [oldStart, oldFailure, start(24, "current"), success(25, "current")]); scan.tickCodexFirstTurn(lane);
      checkFixture(`first model turn: ${terminal} predecessor failure cannot block the current occupant's own success`,
        lane.codexFirstTurn?.turn.state === "succeeded" && lane.codexFirstTurn.turn.turnId === "current", JSON.stringify(lane.codexFirstTurn));
    }
    const historicalReset = { ...b, id: 45, selfToken: "historical-reset", sessionId: "historical-reset", codexFirstTurn: null } as Slot;
    put("historical-reset", [start(1, "reused-id")]); scan.tickCodexFirstTurn(historicalReset);
    put("historical-reset", [start(21, "reused-id"), success(23, "reused-id")]);
    identities.set("/fixture/historical-reset", { dev: 1, ino: 2 }); scan.tickCodexFirstTurn(historicalReset);
    checkFixture("first model turn: file replacement clears remembered predecessor IDs",
      historicalReset.codexFirstTurn?.turn.state === "succeeded" && historicalReset.codexFirstTurn.turn.turnId === "reused-id",
      JSON.stringify(historicalReset.codexFirstTurn));
    for (const [name, lines] of [
      ["no-start", [success(23, "B")]], ["torn-terminal", [start(21, "B"), success(23, "B").slice(0, -1)]],
      ["wrong-turn", [start(21, "B"), success(23, "other")]],
      ["no-model-output", [start(21, "B"), event(23, { type: "task_complete", turn_id: "B", last_agent_message: null })]],
      ["no-time", [JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "B" } }), success(23, "B")]],
    ] as const) {
      const turn = readCodexFirstTurn([...lines], epoch + 20);
      checkFixture(`first model turn unknown: ${name}`, !turn || turn.state === "running" || turn.state === "unknown", JSON.stringify(turn));
    }
    const parsed = readCodexRollout([start(21, "A"), failure]);
    checkFixture("first model turn: conversation reader retains structured terminal error", parsed.firstTurn?.state === "failed"
      && parsed.firstTurn.error?.code === "bad_request", JSON.stringify(parsed.firstTurn));
    const user = JSON.stringify({ type: "response_item", timestamp: new Date(epoch + 21).toISOString(),
      payload: { type: "message", role: "user", content: [{ text: "first request whose start is missing" }] } });
    for (const [name, gap, reason] of [
      ["user-input", user, "user-before-start"],
      ["user-event", event(21, { type: "user_message", message: "first request" }), "user-before-start"],
      ["unreadable-row", "{broken JSON", "unreadable-row"],
      ["orphan-event", event(21, { type: "task_complete", turn_id: "missing-first" }), "turn-before-start"],
      ["timeless-start", JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "missing-first" } }), "event-without-time"],
      ["invalid-time", JSON.stringify({ type: "event_msg", timestamp: "not-a-time", payload: { type: "task_started", turn_id: "missing-first" } }), "event-without-time"],
      ["timeless-user", JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ text: "first request" }] } }), "user-before-start"],
    ] as const) {
      const lines = [gap, start(24, "later"), success(25, "later")];
      const turn = readCodexFirstTurn(lines, epoch + 20);
      checkFixture(`first model turn: ${name} before a later start forbids success`, turn?.state === "unknown"
        && turn.unknownReason === reason, JSON.stringify(turn));
      const lane = { ...b, id: 40, selfToken: name, sessionId: `gap-${name}`, codexFirstTurn: null } as Slot;
      put(lane.sessionId!, [gap]); scan.tickCodexFirstTurn(lane);
      put(lane.sessionId!, lines); scan.tickCodexFirstTurn(lane);
      checkFixture(`first model turn: ${name} gap survives a tick without a start`, lane.codexFirstTurn?.turn.state === "unknown"
        && lane.codexFirstTurn.turn.unknownReason === reason, JSON.stringify(lane.codexFirstTurn));
    }
    const noGap = readCodexFirstTurn([user.replace(new Date(epoch + 21).toISOString(), new Date(epoch + 1).toISOString()),
      start(21, "A"), failure, user, start(24, "later"), success(25, "later")], epoch + 20);
    checkFixture("first model turn: known first failure remains failed despite later input and success",
      noGap?.state === "failed" && noGap.turnId === "A" && noGap.error?.code === "bad_request", JSON.stringify(noGap));
    const timelessAfterStart = readCodexFirstTurn([start(21, "A"),
      JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "other" } }), success(23, "A")], epoch + 20);
    checkFixture("first model turn: a timeless event after the observed start remains ignored",
      timelessAfterStart?.state === "succeeded" && timelessAfterStart.turnId === "A" && !timelessAfterStart.unknownReason,
      JSON.stringify(timelessAfterStart));
    for (const terminal of ["task_complete", "turn_complete"] as const) {
      const orphanFailure = event(23, { type: terminal, turn_id: "orphan", last_agent_message: null,
        error: { message: "HTTP 400: model fixture unsupported", codex_error_info: "bad_request" } });
      const turn = readCodexFirstTurn([orphanFailure, start(24, "later"), success(25, "later")], epoch + 20);
      checkFixture(`first model turn: ${terminal} error without start is failed with unobserved acceptance`,
        turn?.state === "failed" && turn.acceptedAt === null && turn.completedAt === epoch + 23
        && turn.turnId === "orphan" && turn.error?.code === "bad_request", JSON.stringify(turn));
      const lane = { ...b, id: 41, selfToken: terminal, sessionId: `orphan-${terminal}`, codexFirstTurn: null } as Slot;
      put(lane.sessionId!, [orphanFailure]); scan.tickCodexFirstTurn(lane);
      const hit = scan.codexFirstTurnView(lane);
      checkFixture(`first model turn: ${terminal} orphan error has source and event time at its own slot`,
        hit?.source === "codex-rollout" && hit.sessionId === lane.sessionId && hit.openedAt === lane.openedAt
        && hit.turn.state === "failed" && hit.turn.acceptedAt === null && hit.turn.completedAt === epoch + 23,
        JSON.stringify(hit));
      const uiOrphan = { ...uiA, codexFirstTurn: lane.codexFirstTurn,
        codexRecovery: { ...uiA.codexRecovery, sessionId: lane.sessionId } };
      checkFixture(`first model turn: ${terminal} orphan error remains visible despite alive`,
        display.outputState(uiOrphan, epoch + 24, true) === "bad" && display.codexTurnLine(uiOrphan).includes("bad_request")
        && display.codexTurnLine(uiOrphan).includes("Source: codex-rollout"), display.codexTurnLine(uiOrphan));
    }
    const orphanSuccess = readCodexFirstTurn([success(23, "orphan"), start(24, "later"), success(25, "later")], epoch + 20);
    checkFixture("first model turn: success without start cannot become a later first success",
      orphanSuccess?.state === "unknown" && orphanSuccess.unknownReason === "turn-before-start", JSON.stringify(orphanSuccess));
    const long = { ...b, id: 19, selfToken: "token-long", sessionId: "session-long", codexFirstTurn: null } as Slot;
    const oversized = JSON.stringify({ type: "response_item", payload: {
      type: "message", role: "user", content: [{ text: "x".repeat(2_097_152) + success(22, "A") }] } });
    put("session-long", [start(21, "A"), oversized, failure]);
    for (let tick = 0; tick < 3; tick++) scan.tickCodexFirstTurn(long);
    checkFixture("first model turn: oversized row itself stays unknown, never a guessed success",
      long.codexFirstTurn?.turn.state === "unknown" && long.codexFirstTurn.turn.unknownReason === "oversized-row-skipped",
      JSON.stringify(long.codexFirstTurn));
    for (let tick = 0; tick < 3; tick++) scan.tickCodexFirstTurn(long);
    checkFixture("first model turn: model-400 after a >1-MiB row is still detected",
      scan.codexFirstTurnView(long)?.turn.state === "unknown" && long.codexFirstTurn?.turn.error?.code === "bad_request",
      JSON.stringify(long.codexFirstTurn));
    const longSuccess = { ...long, id: 21, selfToken: "token-long-success", sessionId: "session-long-success", codexFirstTurn: null } as Slot;
    put("session-long-success", [start(21, "A"), oversized, success(23, "A")]);
    for (let tick = 0; tick < 6; tick++) scan.tickCodexFirstTurn(longSuccess);
    checkFixture("first model turn: success after a skipped row stays permanently unknown",
      longSuccess.codexFirstTurn?.turn.state === "unknown"
      && longSuccess.codexFirstTurn.turn.unknownReason === "oversized-row-skipped" && longSuccess.codexFirstTurn.turn.error === null,
      JSON.stringify(longSuccess.codexFirstTurn));
    const swappedGap = { ...longSuccess, id: 43, selfToken: "swapped-gap", sessionId: "swapped-gap", codexFirstTurn: null } as Slot;
    put("swapped-gap", [start(21, "A"), oversized, success(23, "A")]);
    for (let tick = 0; tick < 6; tick++) scan.tickCodexFirstTurn(swappedGap);
    const gapSize = files.get("/fixture/swapped-gap")!.length;
    put("swapped-gap", [start(21, "clean-replacement"), success(23, "clean-replacement"),
      JSON.stringify({ type: "padding", payload: { text: "x".repeat(2_100_000) } })]);
    identities.set("/fixture/swapped-gap", { dev: 1, ino: 2 }); scan.tickCodexFirstTurn(swappedGap);
    checkFixture("first model turn: file replacement clears the gap as well as the completed turn and offset",
      files.get("/fixture/swapped-gap")!.length >= gapSize && swappedGap.codexFirstTurn?.turn.state === "succeeded"
      && swappedGap.codexFirstTurn.turn.turnId === "clean-replacement" && !swappedGap.codexFirstTurn.turn.unknownReason,
      JSON.stringify(swappedGap.codexFirstTurn));
    const skippedBeforeStart = { ...longSuccess, id: 22, selfToken: "skip-before-start", sessionId: "skip-before-start", codexFirstTurn: null } as Slot;
    put(skippedBeforeStart.sessionId!, [oversized, start(24, "later"), success(25, "later")]);
    for (let tick = 0; tick < 6; tick++) scan.tickCodexFirstTurn(skippedBeforeStart);
    checkFixture("first model turn: skipped row before any observed start forbids later success",
      skippedBeforeStart.codexFirstTurn?.turn.state === "unknown"
      && skippedBeforeStart.codexFirstTurn.turn.unknownReason === "oversized-row-skipped", JSON.stringify(skippedBeforeStart.codexFirstTurn));
    put("session-long-success", [start(21, "replacement-file"), success(23, "replacement-file")]);
    scan.tickCodexFirstTurn(longSuccess);
    checkFixture("first model turn: truncation resets the gap as well as offset and turn",
      longSuccess.codexFirstTurn?.turn.state === "succeeded" && longSuccess.codexFirstTurn.turn.turnId === "replacement-file"
      && !longSuccess.codexFirstTurn.turn.unknownReason, JSON.stringify(longSuccess.codexFirstTurn));
    const uiLong = { ...uiA, openedAt: long.openedAt, codexFirstTurn: long.codexFirstTurn,
      codexRecovery: { ...uiA.codexRecovery, sessionId: long.sessionId } };
    checkFixture("first model turn: client shows observed failure despite unknown outcome after skip",
      display.outputState(uiLong, epoch + 24, true) === "bad" && display.codexTurnLine(uiLong).includes("oversized-row-skipped")
      && display.codexTurnLine(uiLong).includes("bad_request"), display.codexTurnLine(uiLong));
    const torn = { ...long, id: 20, selfToken: "token-torn", sessionId: "session-torn", codexFirstTurn: null } as Slot;
    files.set("/fixture/session-torn", Buffer.from(start(21, "A").slice(0, -2)));
    scan.tickCodexFirstTurn(torn); scan.tickCodexFirstTurn(torn);
    checkFixture("first model turn: a non-full torn row remains unknown", torn.codexFirstTurn === null, JSON.stringify(torn.codexFirstTurn));
    put("session-torn", [start(21, "A"), failure]); scan.tickCodexFirstTurn(torn);
    checkFixture("first model turn: a non-full torn row is retried after append",
      scan.codexFirstTurnView(torn)?.turn.state === "failed", JSON.stringify(torn.codexFirstTurn));
    a.sessionId = "missing";
    scan.tickCodexFirstTurn(a);
    checkFixture("first model turn: rebind to an absent exact rollout is unknown", scan.codexFirstTurnView(a) === null, "no newest-file fallback");
    const recovery = section(source, "async function tickCodexRecovery(", "\n// nudge or a bare-shell dispatch");
    for (const seam of ["capture", "candidates"] as const) {
      const lane = { ...b, sessionId: null, codexRecoveryState: "pending", codexPaneSpawnedAt: epoch + 20,
        codexDisconnectSeenAt: null, codexFirstTurn: null } as Slot;
      let writes = 0;
      const replace = () => { lane.openedAt = epoch + 40; lane.selfToken = "replacement"; lane.codexDisconnectSeenAt = null; };
      const tick = new Function("harnessOf", "tmux", "paneTarget", "sess", "slotTeardownInflight", "codexCandidates",
        "CODEX_BIND_SLACK_MS", "noteSessionIdLearned", "audit", "backfillProgramMainSessionId", "saveState",
        recovery + "\nreturn tickCodexRecovery;")(
          () => ({ id: "codex" }), async () => { if (seam === "capture") replace(); return { code: 0, out: "stream disconnected before completion" }; },
          (s: string) => s, (id: number) => `s${id}`, new Map(), async () => { replace(); return [{ id: "old-candidate" }]; }, 0,
          () => writes++, () => writes++, () => writes++, () => writes++) as (s: Slot) => Promise<void>;
      await tick(lane);
      checkFixture(`first model turn recycle fence: recovery ${seam} await`, lane.sessionId === null
        && lane.codexDisconnectSeenAt === null && lane.codexFirstTurn === null && writes === 0, `writes=${writes}`);
    }
  } catch (error) {
    checkFixture("first model turn fixture execution", false, error instanceof Error ? error.message : "unknown error");
  }
}

export async function checkCodexSpawnFixtures(source: string,
  checkFixture: (name: string, ok: boolean, detail: string) => void): Promise<void> {
  const start = source.indexOf("async function openSlot(");
  const end = source.indexOf("\n}\n", start);
  if (start < 0 || end < 0) {
    checkFixture("Codex spawn fixture precondition", false, "original openSlot absent");
    return;
  }
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(start, end + 3));
  const sameAt = source.indexOf("const sameSlotStreamOccupant =");
  const sameCode = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(sameAt, source.indexOf(";\n", sameAt) + 2));
  const now = 1_000_000;
  const cli = { binary: "fixture-binary", version: "0.153.4", observedAt: now, reason: null };
  const cache = { fetched_at: new Date(now - 10).toISOString(), client_version: cli.version,
    models: [{ slug: "fixture-present" }] };
  const available = codexModelSupport(cache, "fixture-present", cli, true, now, "/new");
  const unavailable = codexModelSupport(cache, "fixture-absent", cli, true, now, "/new");
  const unknown = codexModelSupport(cache, "fixture-absent", cli, false, now, "/new");
  type FixtureOpenResult = { superseded: boolean; modelSupport: CodexModelSupport | null;
    occupant: { cwd: string | null; openedAt: number; selfToken: string } };
  type FixtureCandidate = { slot: number; openedAt: number; selfToken: string };
  const openEvidence = (result: FixtureOpenResult | CodexModelSupport | null): CodexModelSupport | null =>
    result && "modelSupport" in result ? result.modelSupport : result;
  type Fixture = { name: string; support: CodexModelSupport; race?: string; throwAt?: string; replaceOnLost?: boolean; sameCandidateTime?: boolean;
    lane?: boolean; programClosure?: boolean; postOpenRace?: boolean; joined?: boolean; empty?: boolean; founding?: boolean; succession?: boolean; mismatch?: "model" | "cwd" };
  const fixtures: Fixture[] = [
    { name: "available", support: available },
    { name: "unavailable", support: unavailable },
    { name: "unknown-provider", support: unknown },
    { name: "unknown-version", support: codexModelSupport({ ...cache, client_version: "0.1.0" }, "fixture-absent", cli, true, now) },
    { name: "unknown-expired", support: codexModelSupport(cache, "fixture-absent", cli, true, now + 300_001) },
    { name: "joined-own-teardown", support: available, joined: true },
    { name: "succession-flips-after-kill", support: available, succession: true },
    { name: "program-succession-flips-after-kill", support: available, succession: true, programClosure: true },
    { name: "succession-replaced-during-open", support: available, succession: true, race: "ensure" },
    { name: "succession-replaced-after-open-result", support: available, succession: true, postOpenRace: true },
    { name: "succession-open-fails-foreign", support: available, succession: true, race: "history", throwAt: "history" },
    { name: "succession-open-fails-same-time-foreign", support: available, succession: true, race: "history", throwAt: "history", sameCandidateTime: true },
    { name: "succession-open-fails-unproven", support: available, succession: true, race: "observe", throwAt: "observe" },
    { name: "succession-open-fails-owned", support: available, succession: true, throwAt: "history" },
    { name: "succession-open-fails-then-foreign-on-lost", support: available, succession: true, throwAt: "history", replaceOnLost: true },
    { name: "lane-open-superseded", support: available, lane: true, race: "ensure" },
    { name: "preobserved-model-mismatch", support: available, mismatch: "model" },
    { name: "preobserved-cwd-mismatch", support: available, mismatch: "cwd" },
    ...["teardown", "spawn", "support", "kill", "observe", "latch", "history", "persist", "ensure"].map((race): Fixture =>
      ({ name: `replaced-at-${race}`, support: available, race, empty: race === "observe", founding: race === "persist" })),
  ];
  for (const fixture of fixtures) {
    let foreignInstalled = false;
    const writesAfterReplacement: string[] = [];
    const slot: Record<string, unknown> = new Proxy({ id: 17, cwd: fixture.empty ? null : "/old", openedAt: fixture.empty ? 0 : 10,
      selfToken: "old-fixture-token", clients: new Set(), history: [] }, {
      set: (target, key, value) => {
        if (foreignInstalled) writesAfterReplacement.push(String(key));
        return Reflect.set(target, key, value);
      },
    });
    const effects: string[] = [];
    let effectsAtReplacement = 0;
    let supportCalls = 0;
    let killed = false;
    const oldToken = slot.selfToken;
    const foreign = { cwd: "/foreign", openedAt: 999, selfToken: "foreign-fixture-token", label: "foreign-fixture-label" };
    const barrier = async (name: string): Promise<void> => {
      if (fixture.race === name) {
        Object.assign(slot, foreign);
        foreignInstalled = true;
        effectsAtReplacement = effects.length;
      }
      if (fixture.throwAt === name) throw new Error("fixture open failed");
    };
    const maps = ["mergeVerdict", "laneReviewParked", "mergeInflight", "mergeStart", "aliveInfo", "paneModelInfo",
      "gitOpInfo", "laneHunkInfo", "gitInfo", "repoInfo", "inboxNudgeTried", "postfachAttempted", "postfachQueued",
      "harvest", "startCache", "mergeParked", "mergeLast"];
    const scope: Record<string, unknown> = Object.fromEntries(maps.map((name) => [name, new Map()]));
    const lease = fixture.founding ? { founding: { target: { openedAt: 20, selfTokenHash: "hash" } } } : null;
    class Refusal extends Error { constructor(readonly modelSupport: CodexModelSupport) { super("catalog-excluded"); } }
    Object.assign(scope, {
      // FIXTURE TWIN of server.ts#endePostfachVersuch (W3 Auftrag 21, Queue 672d48ec): the occupant's open mailbox attempt ends with it; the
      // stamping of what stood in its pane needs the message store, which no Codex fixture has, so the twin keeps only the map effect
      endePostfachVersuch: (slot: number) => { (scope.postfachAttempted as Map<number, unknown>).delete(slot); },
      resolve: (p: string) => p, expandCwd: (p: string) => p, existsSync: () => true,
      statSync: () => ({ isDirectory: () => true }),
      slotTeardownInflight: new Map(fixture.joined ? [[17, { occupant: { slot: 17, openedAt: 10, selfToken: oldToken } }]] : []),
      slotSpawnInflight: new Map(), laneSpawn: new Set([17]),
      waitForSlotTeardown: async () => { if (fixture.joined) Object.assign(slot, { cwd: null, openedAt: 0 }); await barrier("teardown"); },
      waitForSlotSpawn: () => barrier("spawn"), assertProgramFoundingTargetOpen: () => {},
      repoCanon: (p: string) => p, assertGameMakerTreeOpen: () => {}, openSlotIntents: new Set(),
      harnessOf: () => ({ id: "codex", allowsLanes: true, singleton: false }), agyOrdnerBelegt: () => null, harnessFamilie, startAlsDatei, rechteFuerHarness, weglassenFuerHarness,
      // the private scaffold at every start (server.ts#geruestBeimStart): a fixture cwd is no registered worktree, so nothing is removed
      geruestBeimStart: async () => null,
      permissionsOf: () => ({ ok: true, permissions: { sandbox: "danger-full-access", approval: "never" } }),
      slotOpeningGuard: (target: Record<string, unknown>) => {
        const expected = JSON.stringify([target.cwd, target.openedAt, target.selfToken, target.permissions]);
        return () => { if (JSON.stringify([target.cwd, target.openedAt, target.selfToken, target.permissions]) !== expected) throw new Error("slot occupant changed before opening"); };
      },
      slotSpawnOccupant: (target: Record<string, unknown>) => ({ ...target, permissions: { ...(target.permissions as Record<string, unknown>) } }),
      sameSlotSpawnOccupant: (target: Record<string, unknown>, expected: Record<string, unknown>) => target.cwd === expected.cwd
        && target.openedAt === expected.openedAt && target.selfToken === expected.selfToken
        && JSON.stringify(target.permissions) === JSON.stringify(expected.permissions),
      modelOf: () => ({ ok: true }), modelsForHarness: () => [], codexSpawnSupport: async () => {
        supportCalls++;
        await barrier("support");
        return fixture.succession && killed ? unavailable : fixture.support;
      },
      CodexModelUnavailable: Refusal, SEPARATE_LANE_SLOTS: false, slots: [],
      detachSlotTasks: () => effects.push("detach"), shares: [{ slot: 17, id: "fixture-share" }], closeShareClients: () => effects.push("share"),
      slotStreamOccupant: () => slot.cwd ? { openedAt: slot.openedAt, selfToken: slot.selfToken } : null,
      killSlot: async () => { effects.push("kill"); killed = true; Object.assign(slot, { cwd: null, openedAt: 0 }); await barrier("kill"); },
      observeTmuxSlots: async () => { await barrier("observe"); return {}; },
      tmuxSlotObservation: () => ({ presence: "absent" }), waitForGameMakerOpenTestLatch: () => barrier("latch"),
      hashSelfToken: () => "hash", randomBytes: () => ({ toString: () => "new-fixture-token" }),
      autos: [], dropWatchesFor: () => {}, reapLaneSuiteOffersFor: () => {},
      rm: () => barrier("history"), historyPath: () => "/fixture-history", recents: [], MAX_RECENTS: 10,
      parkMergeVerdict: () => {}, audit: () => { effects.push("audit"); }, saveState: () => { effects.push("save"); },
      saveStateNow: async () => { effects.push("persist"); await barrier("persist"); },
      ensureSlot: async () => { effects.push("ensure"); await barrier("ensure"); },
      NO_BOX: { container: null, containerContext: null }, singletonSpawn: new Set(), merkeStart: async () => {}, STATE_DIR: "/fixture-state",
      REAL_SEAT_GATE: null,
      slotOpenHold: new Map(), fassungTestHaken: {}, halteStart: async () => null, vergissFassung: () => {}, FassungBewegt: class extends Error {},
    });
    try {
      const open = new Function("scope", `with (scope) { ${code}; return openSlot; }`)(scope) as
        (s: Record<string, unknown>, cwd: string, ...args: unknown[]) => Promise<FixtureOpenResult | CodexModelSupport | null>;
      if (fixture.lane) {
        const at = source.indexOf("async function openLaneInSlot(");
        const laneCode = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(at, source.indexOf("\n}\n", at) + 3));
        Object.assign(scope, {
          openSlot: open, repoRootOf: async () => "/repo", decideLaneAnchor: async () => null,
          createWorktree: async () => ({ repo: "/repo", branch: "fleet/fixture", path: "/new" }),
          integrationBranch: async () => "main", laneForkSha: async () => "fixture-base",
          reserveLaneLetter: () => ({ band: 0, letter: "A" }), releaseLaneLetter: () => { effects.push("release"); },
          syncLaneRefs: async () => {}, basename: () => "fixture-repo", MAX_LABEL: 40,
          tickGit: async () => { effects.push("git"); },
          json: (value: unknown, status: number) => new Response(JSON.stringify(value), { status }),
          GameMakerTreeConflict: class extends Error {},
        });
        const laneOpen = new Function("scope", `with (scope) { ${laneCode}; return openLaneInSlot; }`)(scope) as
          (s: unknown, repo: string, branch: string, model: string, harness: string) => Promise<unknown>;
        const responseAt = source.indexOf('return json({ error: e instanceof Error ? e.message : "lane failed"');
        const catchAt = source.lastIndexOf("} catch (e) {", responseAt);
        const catchCode = source.slice(catchAt, source.indexOf("} finally {", responseAt)) + "}";
        const callerCode = new Bun.Transpiler({ loader: "ts" }).transformSync(`async function respond() {
          try { await act(); return json({ok:true},200); ${catchCode} }`);
        const call = new Function("scope", "act", `with (scope) { ${callerCode}; return respond; }`)(scope,
          () => laneOpen(slot, "/repo", "fleet/fixture", available.model!, "codex")) as () => Promise<Response>;
        const response = await call();
        const body: unknown = await response.json();
        checkFixture("Codex superseded lane open refuses before label, persistence and git effects", response.status === 400
          && !!body && typeof body === "object" && "error" in body && body.error === "slot occupant changed during lane open"
          && slot.label === foreign.label && slot.cwd === foreign.cwd && slot.selfToken === foreign.selfToken
          && writesAfterReplacement.length === 0 && effects.slice(effectsAtReplacement).join(",") === "release",
        `status=${response.status}; label preserved=${slot.label === foreign.label}; writes=${writesAfterReplacement}; late effects=${effects.slice(effectsAtReplacement)}`);
        continue;
      }
      if (fixture.mismatch) {
        const model = fixture.mismatch === "model" ? "fixture-other" : available.model;
        const cwd = fixture.mismatch === "cwd" ? "/other" : "/new";
        const result = openEvidence(await open(slot, cwd, null, model, null, "codex", null,
          { container: null, containerContext: null }, null, false, null, false, null, false, available));
        checkFixture(`Codex preobserved target mismatch: ${fixture.mismatch}`, supportCalls === 0
          && result?.availability === "unknown" && result.reason === "observation-target-mismatch"
          && result.model === model && result.cwd === cwd && slot.cwd === cwd && effects.includes("ensure"),
        `probes=${supportCalls}; availability=${result?.availability}; reason=${result?.reason}; opened=${slot.cwd === cwd}`);
        continue;
      }
      if (fixture.succession) {
        const anchor = { slot: 17, openedAt: 10 };
        const lane = { id: 18, worktree: { anchor } };
        const auditMessages: string[] = [];
        let debtRetained = false;
        const stranded = { brief: "fixture brief", draft: null };
        Object.assign(scope, {
          sameSuccessionOccupant: () => slot.openedAt === 10 && slot.selfToken === oldToken,
          json: (body: unknown, status: number) => new Response(JSON.stringify(body), { status }),
          restarting: new Set(), SUCCESSION_RESPAWN_FAIL_LATCH: null,
          SUCCESSION_AFTER_KILL_OCCUPANT_LATCH: null,
          TmuxNewSessionUnavailable: class extends Error {}, GameMakerTreeConflict: class extends Error {},
          slots: [lane], logError: () => {},
          audit: (_event: string, _slot: number, message: string) => { auditMessages.push(message); },
          recordSuccessionDebt: (_s: unknown, _rail: unknown, _pred: unknown, _successor: unknown, _reason: unknown, debt: unknown) => {
            debtRetained = debt === stranded; return { id: "fixture-debt", at: now };
          },
          openSlot: open, s: slot, predecessor: { cwd: "/new" }, openRoot: "/new",
          spawn: { model: available.model, effort: null, permissions: null }, label: null, harness: "codex",
          box: { container: null, containerContext: null }, treeLease: null,
          // the closures' MCP hand-over (card a8bc6c54): the generic rail carries the predecessor's
          // selection, the Program rail its plan's — none here, a codex fixture spawns without one
          carriedMcp: [], plan: { selected: [] }, planMcpServers: () => [],
          // ...and its rights (server/rechte.ts), claude only — a codex fixture carries none
          carriedRechte: null, carriedAgentMd: null,
          // ...and what an imported seat reads (server/sitz-reise.ts), claude only — a codex fixture carries none
          carriedSitz: null,
          // ...and its delivery choice (server/zustellung.ts); these slots carry none
          carriedZustellung: null,
          // ...and its line with its opener (server/opener.ts#getrageneLinie); a fixture slot has none, the open starts one
          carriedLinie: null,
          // ...and its choice of Fleet's library (server.ts#seatLibraryOn), claude only — a codex fixture carries none
          carriedBibliothek: null,
          // ...and the way per chosen pack beside it, read before the kill (Strang 1b) — none without a list
          carriedWege: {},
          // ...and the door's choices of the own setup (server/eigenes-setup.ts, server/weglassen.ts), claude only — a codex fixture carries none
          carriedNotizbuch: null, carriedPermissionMode: null, carriedWeglassen: null, carriedUmgebung: null, carriedTools: null,
          // ...and the agent it was opened from (server/agenten.ts) — a codex fixture opens from none
          carriedAgent: null,
          // ...and what the seat gave itself (server/selbst-einrichten.ts), claude only — a codex fixture carries none
          carriedSelbst: null,
          // ...and the role it was opened in and the board branch it stands on (the generic closure reads both before the kill)
          carriedRolle: null, carriedBoardBranch: null,
          // ...and the limit its door remembered (server/sitz-reise.ts#modusGrenzeVon); a fixture slot was opened under none
          carriedGrenze: null,
          // ...and the classifier entries it was opened with (server/klassifizierer.ts), claude only — a codex fixture carries none
          carriedKlassifizierer: null,
          // the owner's setting rides on in respawnInPlace (server/succession.ts); these slots carry none
          ownSetting: () => null,
          // what the succession held back from the predecessor's pane (server.ts#nachBriefEntschieden, Mangel 227); these slots hold none
          nachBriefEntschieden: () => {},
        });
        const at = source.indexOf("async function respawnInPlace(");
        const end = source.indexOf("\n}\n", at);
        const respawnCode = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(at, end + 3));
        const extract = (name: string): string => {
          const at = source.indexOf(name);
          return new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(at, source.indexOf("\n}\n", at) + 3));
        };
        const respawn = new Function("scope", `with (scope) { ${sameCode}; ${extract("async function respawnLost(")}
          ${extract("function rebindLaneAnchors(")}; ${respawnCode}; return respawnInPlace; }`)(scope) as
          (s: unknown, predecessor: unknown, rail: string, stranded: unknown, target: unknown,
            open: (support: CodexModelSupport | null, onCandidate: (candidate: FixtureCandidate) => void) => Promise<unknown>, onLost: () => Promise<void>) =>
            Promise<{ ok: true; modelSupport?: CodexModelSupport } | { ok: false; response: Response }>;
        const closureAt = source.indexOf(fixture.programClosure ? " => openSlot(s, openRoot" : " => openSlot(s, predecessor.cwd");
        const closureStart = source.lastIndexOf("(", closureAt);
        const closureCode = new Bun.Transpiler({ loader: "ts" }).transformSync(`const invoke = ${source.slice(closureStart, source.indexOf("),\n", closureAt) + 1)};`);
        const invoke = new Function("scope", `with (scope) { ${closureCode}; return invoke; }`)(scope) as
          (support: CodexModelSupport | null, onCandidate: (candidate: FixtureCandidate) => void) => Promise<FixtureOpenResult | CodexModelSupport | null>;
        let observed: CodexModelSupport | null = null;
        const result = await respawn(slot, { slot: 17, cwd: "/old", openedAt: 10, selfToken: oldToken }, "fixture", stranded, { cwd: "/new", model: available.model, harness: "codex" },
          async (support, onCandidate) => { const opened = await invoke(support, (candidate: FixtureCandidate) => {
              if (fixture.sameCandidateTime) foreign.openedAt = candidate.openedAt;
              onCandidate?.(candidate);
            });
          if (fixture.postOpenRace) { Object.assign(slot, foreign); foreignInstalled = true; }
          observed = openEvidence(opened); return opened; }, async () => {
            effects.push("lost");
            if (fixture.replaceOnLost) { Object.assign(slot, foreign); foreignInstalled = true; }
          });
        if (fixture.throwAt) {
          const owned = fixture.name === "succession-open-fails-owned";
          const body: unknown = result.ok ? null : await result.response.json();
          const cleanup = fixture.name === "succession-open-fails-unproven" ? "candidate identity unknown"
            : "foreign occupant preserved";
          checkFixture(`Codex failed succession cleans up only its exact candidate: ${fixture.name}`, !result.ok && result.response.status === 500
            && effects.filter((e) => e === "kill").length === (owned ? 2 : 1) && debtRetained
            && (owned ? slot.cwd === null : slot.cwd === foreign.cwd && slot.selfToken === foreign.selfToken
              && slot.label === foreign.label && writesAfterReplacement.length === 0)
            && lane.worktree.anchor === anchor && (owned || auditMessages.some((m) => m.includes(cleanup))
              && !!body && typeof body === "object" && "error" in body && typeof body.error === "string" && body.error.includes(cleanup)),
          `status=${result.ok ? 200 : result.response.status}; kills=${effects.filter((e) => e === "kill").length}; foreign preserved=${owned || slot.cwd === foreign.cwd}; debt retained=${debtRetained}`);
          continue;
        }
        if (fixture.race || fixture.postOpenRace) {
          checkFixture(`Codex superseded succession preserves foreign occupant and predecessor anchors: ${fixture.name}`,
            !result.ok && result.response.status === 409 && supportCalls === 1 && effects.filter((e) => e === "kill").length === 1
              && slot.cwd === foreign.cwd && slot.openedAt === foreign.openedAt && slot.selfToken === foreign.selfToken
              && writesAfterReplacement.length === 0 && lane.worktree.anchor === anchor
              && !auditMessages.some((m) => m.includes("respawned in place")) && debtRetained,
            `status=${result.ok ? 200 : result.response.status}; probes=${supportCalls}; kills=${effects.filter((e) => e === "kill").length}; predecessor anchor=${lane.worktree.anchor === anchor}; foreign untouched=${writesAfterReplacement.length === 0}; debt retained=${debtRetained}`);
          continue;
        }
        checkFixture(`Codex succession freezes one pre-teardown decision when support flips after kill: ${fixture.name}`,
          result.ok && supportCalls === 1 && observed === available && result.modelSupport === available
            && slot.cwd === "/new" && effects.includes("ensure") && !effects.includes("lost"),
          `probes=${supportCalls}; opened=${slot.cwd === "/new"}; respawnLost=${effects.includes("lost")}; status=${result.ok ? 200 : result.response.status}`);
        continue;
      }
      let result: CodexModelSupport | null = null;
      let error: unknown = null;
      try { result = openEvidence(await open(slot, "/new", null, fixture.support.model!, null, "codex", null,
        { container: null, containerContext: null }, lease)); } catch (caught) { error = caught; }
      if (fixture.race === "ensure") {
        checkFixture("Codex superseded open completes without a late effect or support claim", error === null
          && result?.availability === "unknown" && result.reason === "observation-target-mismatch"
          && slot.cwd === foreign.cwd && slot.openedAt === foreign.openedAt && slot.selfToken === foreign.selfToken
          && writesAfterReplacement.length === 0 && effects.length === effectsAtReplacement,
        `completed=${error === null}; availability=${result?.availability}; writes=${writesAfterReplacement}; late effects=${effects.length - effectsAtReplacement}`);
      } else if (fixture.race) {
        checkFixture(`Codex open occupant: ${fixture.name}`, error instanceof Error
          && error.message === "slot occupant changed during open" && slot.cwd === foreign.cwd
          && slot.openedAt === foreign.openedAt && slot.selfToken === foreign.selfToken,
        `refused=${error instanceof Error ? error.message : "no"}; foreign occupant preserved=${slot.cwd === foreign.cwd}`);
        if (["teardown", "spawn", "support"].includes(fixture.race))
          checkFixture(`Codex open before teardown: ${fixture.name}`, effects.length === 0, `effects=${effects}`);
      } else if (fixture.support.availability === "unavailable") {
        checkFixture("Codex unavailable refuses before every teardown effect", error instanceof Refusal && effects.length === 0
          && slot.cwd === "/old" && slot.openedAt === 10 && slot.selfToken === oldToken
          && error.modelSupport.availability === "unavailable", `effects=${effects}`);
      } else {
        checkFixture(`Codex spawn: ${fixture.name}`, error === null && result?.availability === fixture.support.availability
          && slot.cwd === "/new" && effects.includes("ensure"),
        `availability=${result?.availability}; error=${error instanceof Error ? error.message : "none"}`);
      }
    } catch (error) {
      checkFixture(`Codex spawn fixture execution: ${fixture.name}`, false, error instanceof Error ? error.message : "unknown");
    }
  }
  const respawnAt = source.indexOf("async function respawnInPlace(");
  const respawnEnd = source.indexOf("\n}\n", respawnAt);
  const respawnCode = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(respawnAt, respawnEnd + 3));
  for (const fixture of [{ name: "available", support: available }, { name: "unknown", support: unknown },
    { name: "unavailable", support: unavailable }, { name: "replaced-during-support", support: unavailable }]) {
    const slot = { id: 17, cwd: "/old" as string | null, openedAt: 10, selfToken: "old-fixture-token" };
    const effects: string[] = [];
    const scope = {
      sameSuccessionOccupant: () => slot.openedAt === 10 && slot.selfToken === "old-fixture-token",
      harnessOf: () => ({ id: "codex" }), agyOrdnerBelegt: () => null,
      codexSpawnSupport: async () => {
        if (fixture.name === "replaced-during-support") Object.assign(slot, { cwd: "/foreign", openedAt: 99, selfToken: "foreign" });
        return fixture.support;
      },
      CodexModelUnavailable: class extends Error { constructor() { super("catalog-excluded"); } },
      json: (value: unknown, status: number) => new Response(JSON.stringify(value), { status }),
      slotTeardownInflight: new Map(), slotSpawnInflight: new Map(), laneSpawn: new Set([17]), restarting: new Set(),
      killSlot: async () => { effects.push("kill"); Object.assign(slot, { cwd: null, openedAt: 0 }); },
      SUCCESSION_RESPAWN_FAIL_LATCH: null, SUCCESSION_AFTER_KILL_OCCUPANT_LATCH: null,
      audit: () => {}, rebindLaneAnchors: () => {}, ownSetting: () => null, nachBriefEntschieden: () => {},
    };
    const respawn = new Function("scope", `with (scope) { ${respawnCode}; return respawnInPlace; }`)(scope) as
      (s: unknown, predecessor: unknown, rail: string, stranded: unknown, target: unknown,
        open: () => Promise<FixtureOpenResult>, onLost: () => Promise<void>) => Promise<{ ok: true } | { ok: false; response: Response }>;
    const result = await respawn(slot, { slot: 17, cwd: "/old", openedAt: 10, selfToken: "old-fixture-token" }, "fixture", {}, { cwd: "/new", model: fixture.support.model, harness: "codex" },
      async () => { effects.push("open"); Object.assign(slot, { cwd: "/new", openedAt: 20, selfToken: "new-fixture-token" });
        return { superseded: false, modelSupport: fixture.support, occupant: { ...slot } }; }, async () => {});
    if (fixture.name === "unavailable") {
      const body: unknown = !result.ok ? await result.response.json() : null;
      checkFixture("Codex succession refuses before teardown with typed model evidence", !result.ok && result.response.status === 400
        && effects.length === 0 && slot.cwd === "/old" && !!body && typeof body === "object" && "modelSupport" in body
        && JSON.stringify(body.modelSupport) === JSON.stringify(unavailable), `effects=${effects}`);
    } else if (fixture.name === "replaced-during-support") {
      checkFixture("Codex succession rechecks occupant after support await", !result.ok && result.response.status === 409
        && effects.length === 0 && slot.cwd === "/foreign" && slot.openedAt === 99, `effects=${effects}`);
    } else {
      checkFixture(`Codex succession proceeds on ${fixture.name}`, result.ok && effects.join(",") === "kill,open", `effects=${effects}`);
    }
  }
  {
    const slot = { id: 17, cwd: "/shared" as string | null, openedAt: 10, selfToken: "old-fixture-token" };
    const effects: string[] = [];
    const agyMsg = "agy takes one seat per folder, and slot 1 (Halter) holds /shared: open this seat in a folder of its own (a subfolder will do), or end that seat first";
    const scope = {
      sameSuccessionOccupant: () => slot.openedAt === 10 && slot.selfToken === "old-fixture-token",
      harnessOf: () => ({ id: "agy" }), agyOrdnerBelegt: () => agyMsg,
      json: (value: unknown, status: number) => new Response(JSON.stringify(value), { status }),
      slotTeardownInflight: new Map(), slotSpawnInflight: new Map(), laneSpawn: new Set([17]), restarting: new Set(),
      killSlot: async () => { effects.push("kill"); Object.assign(slot, { cwd: null, openedAt: 0 }); },
      SUCCESSION_RESPAWN_FAIL_LATCH: null, SUCCESSION_AFTER_KILL_OCCUPANT_LATCH: null,
      audit: () => {}, rebindLaneAnchors: () => {}, ownSetting: () => null, nachBriefEntschieden: () => {},
    };
    const respawn = new Function("scope", `with (scope) { ${respawnCode}; return respawnInPlace; }`)(scope) as
      (s: unknown, predecessor: unknown, rail: string, stranded: unknown, target: unknown,
        open: () => Promise<FixtureOpenResult>, onLost: () => Promise<void>, onRefused: () => Promise<void>) => Promise<{ ok: true } | { ok: false; response: Response }>;
    const result = await respawn(slot, { slot: 17, cwd: "/shared", openedAt: 10, selfToken: "old-fixture-token" }, "fixture", {},
      { cwd: "/shared", model: null, harness: "agy" },
      async () => { effects.push("open"); return { superseded: false, modelSupport: null, occupant: { ...slot } }; },
      async () => { effects.push("lost"); },
      async () => { effects.push("refused"); });
    const body: unknown = !result.ok ? await result.response.json() : null;
    checkFixture("agy folder conflict in respawnInPlace refuses before killSlot and runs onRefused",
      !result.ok && result.response.status === 409 && effects.join(",") === "refused" && slot.cwd === "/shared"
        && !!body && typeof body === "object" && "error" in body && body.error === agyMsg,
      `status=${result.ok ? 200 : result.response.status}; effects=${effects}; cwd=${slot.cwd}`);
  }

  const lostAt = source.indexOf("async function respawnLost(");
  const lostEnd = source.indexOf("\n}\n", lostAt);
  const lostCode = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(lostAt, lostEnd + 3));
  for (const race of ["latch", "identity", "lane-spawn", "slot-spawn"]) {
    const slot = { id: 17, cwd: "/old" as string | null, openedAt: 10, selfToken: "old-fixture-token" };
    const predecessor = { slot: 17, cwd: "/old", openedAt: 10, selfToken: slot.selfToken };
    const stranded = { brief: "retained fixture brief", path: "succession", draft: null, label: "fixture" };
    const effects: string[] = [];
    const laneReservations = new Set<number>();
    const spawns = new Map<number, Promise<void>>();
    let endedState = "";
    let retained: unknown = null;
    const scope = {
      sameSuccessionOccupant: () => slot.cwd === predecessor.cwd && slot.openedAt === predecessor.openedAt
        && slot.selfToken === predecessor.selfToken,
      harnessOf: () => ({ id: "codex" }), agyOrdnerBelegt: () => null, codexSpawnSupport: async () => available,
      TmuxNewSessionUnavailable: class extends Error {}, GameMakerTreeConflict: class extends Error {},
      json: (value: unknown, status: number) => new Response(JSON.stringify(value), { status }),
      slotTeardownInflight: new Map(), restarting: new Set(), laneSpawn: laneReservations, slotSpawnInflight: spawns,
      SUCCESSION_RESPAWN_FAIL_LATCH: null,
      SUCCESSION_AFTER_KILL_OCCUPANT_LATCH: race === "latch" ? "/fixture-latch" : null,
      existsSync: () => true, Date: { now: () => 99 },
      killSlot: async (_slot: unknown, why: string) => {
        effects.push(`kill:${why}`);
        Object.assign(slot, { cwd: null, openedAt: 0 });
        if (race === "identity") slot.selfToken = "foreign-fixture-token";
        if (race === "lane-spawn") laneReservations.add(17);
        if (race === "slot-spawn") spawns.set(17, Promise.resolve());
        endedState = JSON.stringify(slot);
      },
      audit: () => {}, rebindLaneAnchors: () => {}, logError: () => {}, saveStateNow: async () => {}, ownSetting: () => null,
      nachBriefEntschieden: () => {},
      recordSuccessionDebt: (_s: unknown, _rail: string, _pred: unknown, _successor: unknown, _reason: string, debt: unknown) => {
        retained = debt; return { id: "fixture-debt", at: 99 };
      },
    };
    const respawn = new Function("scope", `with (scope) { ${lostCode}; ${respawnCode}; return respawnInPlace; }`)(scope) as
      (s: unknown, predecessor: unknown, rail: string, stranded: unknown, target: unknown,
        open: () => Promise<FixtureOpenResult>, onLost: () => Promise<void>) => Promise<{ ok: true } | { ok: false; response: Response }>;
    const result = await respawn(slot, predecessor, "fixture", stranded,
      { cwd: "/new", model: available.model, harness: "codex" },
      async () => { effects.push("open"); return { superseded: false, modelSupport: available, occupant: { ...slot } }; }, async () => { effects.push("lost"); });
    const untouched = race === "latch" ? slot.cwd === "/fleet-test-succession-foreign" && slot.openedAt === 99
      && slot.selfToken === "fleet-test-succession-foreign" : JSON.stringify(slot) === endedState;
    const body: unknown = result.ok ? null : await result.response.json();
    checkFixture(`Codex succession preserves foreign act after teardown: ${race}`,
      !result.ok && result.response.status === 409 && effects.join(",") === "kill:handoff,lost"
        && untouched && retained === stranded && !!body && typeof body === "object" && "error" in body
        && typeof body.error === "string" && body.error.includes("slot was taken by another act after the predecessor ended — nothing reopened"),
      `status=${result.ok ? 200 : result.response.status}; opened=${effects.includes("open")}; foreign untouched=${untouched}; debt retained=${retained === stranded}; effects=${effects}`);
  }

}

export async function codexPermissionSpawnClaims(source: string): Promise<Record<string, boolean>> {
  const span = (start: string, end: string): string => { const a = source.indexOf(start); return source.slice(a, source.indexOf(end, a)); };
  const occupant = span("interface SlotSpawnOccupant", "const SLOT_POST_CAPTURE_LATCH");
  const validators = span("function permissionsOf(", "// The lane's browser profile");
  const ensure = span("async function ensureSlot(", "function expandCwd(");
  const open = span("async function openSlot(", "// a task\'s `sent` state");
  const adapterStart = source.indexOf("  spawnCmd: (o) => {", source.indexOf("const CODEX_HARNESS"));
  const adapter = source.slice(adapterStart + "  spawnCmd: (o) => {".length, source.indexOf("\n  },", adapterStart));
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(`
    return async (scenario) => {
      const profile = {sandbox:"read-only",approval:"on-request"};
      const s = { id:1,cwd:"/fixture",openedAt:100,selfToken:"old",sessionId: scenario === "resume" ? "10000000-0000-4000-8000-000000000001" : null,
        model:null,harness:"codex",effort:null,browser:false,remote:false,context:null,container:null,containerContext:null,
        permissions: scenario === "invalid" ? {state:"invalid"} : scenario.startsWith("open-recycle")
          ? {sandbox:"danger-full-access",approval:"never"} : {...profile},sleeping:null,codexRecoveryState:null,worktree:null };
      const commands = [], publications = [];
      const PATH_EXPORT="",CODEX_TEXT_LANE_MCP="",SHELL="/usr/bin/true";
      const paneInboxOccupantDir = (slot, openedAt) => "/fixture/pane-inbox/slot" + slot + "-" + openedAt; // a closure of ensureSlot since step 6; pi-zai alone reads it
      const realpathSync = (p) => p, shellSingleQuote = (v) => "'" + v.replaceAll("'", "'\\\\''") + "'";
      const h = {id:"codex",permissions:{default:{sandbox:"danger-full-access",approval:"never"}},supports:{resume:true},pinsSession:false,
        spawnCmd:(o)=>{${adapter}}};
      const harnessOf = () => h;
      const isSeat = () => false;
      // a codex fixture opens from no agent, so the extracted ensureSlot body carries no stones
      const agentSteineFuer = async () => null;
      // ...nor the role it was opened in (server.ts#rolleSteinBlock, selbst-sitze.ts#zweckOhneRollentext): none here, the purpose stays whole
      const rolleSteinBlock = () => null, zweckOhneRollentext = (agentMd) => agentMd;
      // ...nor the owner's corrections: a codex seat carries no stone of them (server.ts#freierSitzKorrekturStein)
      const positionRole = () => "generic", freierSitzKorrekturStein = async () => null;
      // ...nor is it the Orchestratorin: no role card follows its spawn (server.ts#spawnZeile, the card's bytes beside the line)
      const isOrchestratorLabel = () => false;
      const modelOf=()=>({ok:true}),modelsForHarness=()=>[],codexSpawnSupport=async()=>null;
      // ...and no fleet-self MCP server: this fixture carries no Wahl, so the entry never rides (server/selbst-mcp.ts)
      const selbstMcpEintrag = () => null;
      const fleetCheckoutForSpawn=()=>false;
      // what the line hands over and its comparison with the held Fassung (server.ts#geliefertVon, #vergleicheGeliefert): a codex fixture holds none
      const geliefertVon=()=>({hash:"0".repeat(64),zeile:"0".repeat(64),start:null,skills:"0".repeat(64)}),vergleicheGeliefert=async()=>{}; // (halteStart and fassungTestHaken: the openSlot stubs below)
      ${validators}
      ${occupant}
      const slotTeardownInflight = new Map(),slotSpawnInflight = new Map();
      const sess = () => "s1",sessTarget = (v) => v;
      let awaited = false;
      const tmux = async (...args) => {
        if(args[0] === "has-session") {
          // t | event | exclusive owner
          // 0 | snapshot captured | old@100
          // 1 | external has-session await completes; slot reused/profile changed | new@200 / old@100
          // 2 | continuation may spawn only after exact snapshot proof | current occupant
          await Promise.resolve();
          if(scenario === "replaced") Object.assign(s,{openedAt:200,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
          if(scenario === "changed-profile") s.permissions.sandbox="danger-full-access";
          awaited=true; return {code:1,out:""};
        }
        return {code:0,out:args[0] === "display-message" ? args.at(-1) === "#{pane_pipe}" ? "1" : "200 50" : ""};
      };
      const tmuxNewSession = async (...args) => {commands.push(args.at(-1)); return {code:0,out:"%1\\t@1",timedOut:false};};
      // a codex fixture's line fits tmux's one message: it goes whole, no file (server/tmux.ts#paneZeile)
      const paneZeile = (kopf, rest) => ({zeile:kopf + rest,datei:null});
      const PANE_TARGET_FORMAT = "#{pane_id}\\t#{window_id}"; // server/tmux.ts#PANE_TARGET_FORMAT
      // the login environment of a claude seat in its own setup (server/login-umgebung.ts): never read for this codex seat, so the line stays as is
      const withPaneEnv=(env,cmd)=>env ? env.line + cmd : cmd;
      // the self credentials travel in a file the line reads and deletes (server/selbst-zeile.ts#selfExport): here only its non-secret part
      const selfExport=(o)=>({file:"/fixture-state/pane-env/self-"+o.slot,line:"export FLEET_SELF_MARK='fixture'; export FLEET_SELF_SLOT='"+o.slot+"'; "}),removeEnvFile=()=>{},takeMissing=()=>false,tokenMisses=new Map(),tokenMissStep=(m,slot,o,missed)=>missed?"missing":"start",tokenStoppedAt=()=>null,TOKEN_MISS_LIMIT=5;
      // the folder trust ensureSlot sets before the pane (server/claude-vertrauen.ts) is claude's and pi's: a codex seat has no trust home. The
      // claude and pi names are stubbed too, so a claude or pi fixture cut from the same source finds them: the folder counts as trusted
      // already, and the looks around the start hand the start through unchanged
      const piVertrauensHome=()=>null,CLAUDE_HOME=null,HOME="/fixture-home",claudeJsonDatei=()=>"/fixture-home/.claude.json",logError=()=>{};
      const vertraueOrdner=async(cwd)=>({art:"schon",schluessel:cwd}),vertraueOrdnerPi=async(cwd)=>({art:"schon",schluessel:cwd});
      const vertrauenUmDenStart=async(cwd,datei,home,schluessel,starte)=>({ergebnis:await starte(),nachschau:Promise.resolve(null)});
      const parseTmuxTarget = () => ({paneId:"%1",windowId:"@1"}),codexRolloutForId=async()=>"/rollout",heileTranskriptKette=async()=>({art:"heil"});
      const CODEX_UUID_RE=/^[0-9a-f-]{36}$/, RULEBOOK_AB_RENDERS=null;
      const saveState=()=>publications.push(JSON.stringify(s.permissions)),audit=()=>{},noteSessionIdLearned=()=>{},backfillProgramMainSessionId=()=>{};
      const HOST="fixture",PORT=1,BASE_CMD="claude";
      const boxFor=()=>({container:"",containerContext:""});
      const existsSync=()=>true,statSync=()=>({mode:384,isDirectory:()=>true});
      const occupantStreamPath=()=>"/stream",occupantStreamStagePath=()=>"/stage",legacyStreamPath=()=>"/legacy";
      const console={log:()=>{}};
      const agyOrdnerBelegt=()=>null;
      const geruestBeimStart=async()=>null;
      ${ensure}
      const resolve=(v)=>v,expandCwd=(v)=>v,NO_BOX={};
      // t | event | exclusive owner
      // 0 | open captures A@100/old and the teardown latch already running | A (own latch) OR other@50 (foreign latch)
      // 1 | the awaited teardown ends | empty@0/old-token, OR replaced by new@200, OR empty@0/new-token
      // 2 | open may adopt the empty end-state only on its own captured latch | new request OR no spawn
      if(scenario.startsWith("open-teardown-")) slotTeardownInflight.set(1,{occupant: scenario === "open-teardown-foreign-latch"
        ? {slot:1,openedAt:50,selfToken:"other"} : {slot:1,openedAt:100,selfToken:"old"},promise:Promise.resolve()});
      const waitForSlotTeardown=async()=>{await Promise.resolve();awaited=true;
        if(scenario === "open-replaced") Object.assign(s,{openedAt:200,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
        else if(scenario === "open-teardown-replaced") Object.assign(s,{cwd:"/replacement",openedAt:200,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
        else if(scenario === "open-teardown-empty-foreign-token") Object.assign(s,{cwd:null,openedAt:0,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
        else if(scenario.startsWith("open-teardown-")) Object.assign(s,{cwd:null,openedAt:0,permissions:null});
        slotTeardownInflight.delete(1);};
      const observeTmuxSlots=async()=>({detail:"fixture"}),tmuxSlotObservation=()=>({presence:"absent"});
      const waitForSlotSpawn=async()=>{};
      const assertProgramFoundingTargetOpen=()=>{},repoCanon=(v)=>v,assertGameMakerTreeOpen=()=>{};
      const openSlotIntents=new Set(),SEPARATE_LANE_SLOTS=false,BAND_SLOTS=16,FLEET_MAX_SESSIONS=64;
      const slots=[s],laneSpawn=new Set(),singletonSpawn=new Set();
      const detachSlotTasks=()=>{},closeShareClients=()=>{};
      let shares=[],autos=[],recents=[];
      const slotStreamOccupant=()=>s.cwd ? {slot:s.id,openedAt:s.openedAt,selfToken:s.selfToken} : null;
      const killSlot=async()=>{
        await Promise.resolve();awaited=true;
        // t | event | exclusive owner
        // 0 | open snapshot and new restrictive request | old@100/full-access
        // 1 | own teardown finishes OR target is replaced during its await | empty@0/old-token OR new@200
        // 2 | open may publish only against its known teardown end-state | new request OR no spawn
        if(scenario === "open-recycle-replaced") Object.assign(s,{cwd:"/replacement",openedAt:200,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
        else if(scenario === "open-recycle-empty-replaced") Object.assign(s,{cwd:null,openedAt:0,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});
        else Object.assign(s,{cwd:null,openedAt:0,permissions:null});
      };
      const waitForGameMakerOpenTestLatch=async()=>{await Promise.resolve();if(scenario === "open-recycle-later-replaced")
        Object.assign(s,{cwd:"/replacement",openedAt:200,selfToken:"new",permissions:{sandbox:"workspace-write",approval:"never"}});};
      const randomBytes=()=>({toString:()=>"successor"}),historyPath=()=>"/history",rm=async()=>{};
      const harvest=new Map(),startCache=new Map(),mergeParked=new Map(),mergeLast=new Map(),mergeInflight=new Map(),mergeStart=new Map();
      const aliveInfo=new Map(),paneModelInfo=new Map(),gitOpInfo=new Map(),laneHunkInfo=new Map(),gitInfo=new Map(),repoInfo=new Map();
      const inboxNudgeTried=new Set(),postfachAttempted=new Map(),postfachQueued=new Map();
      const endePostfachVersuch=(slot)=>{postfachAttempted.delete(slot);}; // twin of server.ts#endePostfachVersuch, map effect only
      const parkMergeVerdict=()=>{},dropWatchesFor=()=>{},reapLaneSuiteOffersFor=()=>{},MAX_RECENTS=10;
      const merkeStart=async()=>{},STATE_DIR="/fixture-state",REAL_SEAT_GATE=null;
      const slotOpenHold=new Map(),fassungTestHaken={},halteStart=async()=>null,vergissFassung=()=>{};class FassungBewegt extends Error{}
      const jetztFehlgeschlagen=new Map(); // server.ts: a failed einrichten-jetzt restart (D7), cleared at each spawn
      ${open}
      let error=null; try {
        if(scenario.startsWith("open-")) await openSlot(s,"/fixture",null,null,null,"codex",null,{},null,false,null,false,
          scenario === "open-invalid" ? {sandbox:"read-only",approval:"untrusted"} : profile);
        else await ensureSlot(s,scenario === "invalid" ? "restart" : "heal");
      } catch(e) {error=String(e);}
      return {commands,publications,awaited,error,profile:s.permissions};
    };`);
  const exercise = new Function("codexPermissionsFrom", "harnessFamilie", "startAlsDatei", "rechteFuerHarness", "weglassenFuerHarness", code)(codexPermissionsFrom, harnessFamilie, startAlsDatei, rechteFuerHarness, weglassenFuerHarness) as
    (scenario: string) => Promise<{ commands: string[]; publications: string[]; awaited: boolean; error: string | null;
      profile: { sandbox?: string; approval?: string; state?: string } }>;
  const fresh = await exercise("fresh"), resume = await exercise("resume");
  const replaced = await exercise("replaced"), changed = await exercise("changed-profile"), invalid = await exercise("invalid");
  const openReplaced = await exercise("open-replaced"), openInvalid = await exercise("open-invalid");
  const recycle = await exercise("open-recycle"), recycleReplaced = await exercise("open-recycle-replaced");
  const recycleLaterReplaced = await exercise("open-recycle-later-replaced"), recycleEmptyReplaced = await exercise("open-recycle-empty-replaced");
  const waitingOwn = await exercise("open-teardown-own"), waitingForeignLatch = await exercise("open-teardown-foreign-latch");
  const waitingReplaced = await exercise("open-teardown-replaced"), waitingEmptyForeign = await exercise("open-teardown-empty-foreign-token");
  const promptPattern = source.match(/\{ re: (\/Would you like[^\n]+?\/), why: "codex permission prompt" \}/)?.[1];
  const promptBlock = promptPattern ? new Function(`return ${promptPattern}`)() as RegExp : null;
  const promptFrame = ">_ OpenAI Codex (v0.159.0)\nWould you like to run the following command?\nEnvironment: local\nReason: Allow the isolated fixture command?\n$ printf permission-probe\n1. Yes, proceed (y)\n3. No, and tell Codex what to do differently (esc)";
  // a name the cut ensureSlot/openSlot body calls and no stub above provides: the ReferenceError sits in a scenario's `error`, and the six
  // claims it breaks say nothing of it. This claim names it, so the stub to add is in the output (ci/schnitte-vorprobe.ts).
  const missing = [...new Set([fresh, resume, replaced, changed, invalid, openReplaced, openInvalid, recycle, recycleReplaced, recycleLaterReplaced,
    recycleEmptyReplaced, waitingOwn, waitingForeignLatch, waitingReplaced, waitingEmptyForeign]
    .flatMap((r) => [...(r.error ?? "").matchAll(/(\w+) is not defined/g)].map((m) => m[1]!)))];
  return {
    [missing.length ? `the cut ensureSlot/openSlot calls a name no stub provides here: ${missing.join(", ")}` : "the cut ensureSlot/openSlot calls only names a stub provides"]: missing.length === 0,
    "Codex on-request command approval frame is a named readiness block despite the ready header": promptBlock?.test(promptFrame) === true,
    "openSlot own teardown accepts exactly empty@0/old-token and spawns only the new restrictive profile": recycle.error === null
      && recycle.commands.length === 1 && recycle.commands[0].includes("--sandbox read-only --ask-for-approval on-request")
      && recycle.profile.sandbox === "read-only" && !recycle.commands[0].includes("bypass"),
    "openSlot replacement during own teardown cannot spawn or overwrite the replacement profile": recycleReplaced.error !== null
      && recycleReplaced.commands.length === 0 && recycleReplaced.publications.length === 0 && recycleReplaced.profile.sandbox === "workspace-write",
    "openSlot empty@0 still requires the exact predecessor token after teardown": recycleEmptyReplaced.error !== null
      && recycleEmptyReplaced.commands.length === 0 && recycleEmptyReplaced.publications.length === 0 && recycleEmptyReplaced.profile.sandbox === "workspace-write",
    "openSlot re-proves the known teardown end-state after its next external await": recycleLaterReplaced.error !== null
      && recycleLaterReplaced.commands.length === 0 && recycleLaterReplaced.publications.length === 0 && recycleLaterReplaced.profile.sandbox === "workspace-write",
    "openSlot waiting behind exactly its predecessor's running teardown adopts empty@0/old-token and spawns only the new profile": waitingOwn.error === null
      && waitingOwn.awaited && waitingOwn.commands.length === 1 && waitingOwn.commands[0].includes("--sandbox read-only --ask-for-approval on-request")
      && !waitingOwn.commands[0].includes("bypass") && waitingOwn.profile.sandbox === "read-only",
    "openSlot waiting behind a foreign occupant's teardown latch refuses the empty end-state without spawn": waitingForeignLatch.error !== null
      && waitingForeignLatch.commands.length === 0 && waitingForeignLatch.publications.length === 0 && waitingForeignLatch.profile === null,
    "openSlot waiting behind its own teardown refuses a new occupant published after it without spawn or profile overwrite": waitingReplaced.error !== null
      && waitingReplaced.commands.length === 0 && waitingReplaced.publications.length === 0 && waitingReplaced.profile.sandbox === "workspace-write",
    "openSlot waiting behind its own teardown refuses empty@0 under a foreign token without spawn or profile overwrite": waitingEmptyForeign.error !== null
      && waitingEmptyForeign.commands.length === 0 && waitingEmptyForeign.publications.length === 0 && waitingEmptyForeign.profile.sandbox === "workspace-write",
    "openSlot refuses a replaced target after teardown await without spawn or profile overwrite": openReplaced.error !== null
      && openReplaced.awaited && openReplaced.commands.length === 0 && openReplaced.profile.sandbox === "workspace-write",
    "openSlot invalid new profile refuses before teardown or occupant mutation": openInvalid.error?.includes("bad permissions") === true
      && !openInvalid.awaited && openInvalid.commands.length === 0 && openInvalid.profile.sandbox === "read-only",
    "ensureSlot fresh uses the captured restrictive profile without bypass": fresh.commands.length === 1
      && fresh.commands[0].includes("--sandbox read-only --ask-for-approval on-request") && !fresh.commands[0].includes("bypass"),
    "ensureSlot exact resume uses the same restrictive profile": resume.commands.length === 1
      && resume.commands[0].includes("codex resume '10000000-0000-4000-8000-000000000001'")
      && resume.commands[0].includes("--sandbox read-only --ask-for-approval on-request"),
    "ensureSlot external await with a replaced occupant spawns and publishes nothing": replaced.awaited
      && replaced.commands.length === 0 && replaced.publications.length === 0 && replaced.profile.sandbox === "workspace-write",
    "ensureSlot external await with changed permissions spawns and publishes nothing": changed.awaited
      && changed.commands.length === 0 && changed.publications.length === 0,
    "ensureSlot invalid persisted permissions refuses before any external await or spawn": invalid.error !== null
      && !invalid.awaited && invalid.commands.length === 0 && invalid.publications.length === 0 && invalid.profile.state === "invalid",
  };
}
