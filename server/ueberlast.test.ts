// The overload guard (server/ueberlast.ts): the stages in order, never stage 4 at medium load, what is never ended, and
// a staged incident on real processes this test starts itself (a seat's pane, its agent, a browser test run with its own
// game server, a dev server with a browser beside it, an MCP server with its browser, an orphaned headless browser).
// The pressure comes from the FLEET_TEST_HOST_PRESSURE file shape, the server's answer from a watchdog-health file the
// test writes; the clock is the test's. Signals can reach only the processes this test started.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Antwort, type Deps, type Ereignis, type Lage, type Proc, type Schritt, type Sitz,
  baeume, bewerte, driftSampler, etimeSeconds, isHeadlessBrowser, isTestRunner, neuerZustand, parsePs, parseWatchdogHealth, readListening, readProcs,
  ueberlastRunde, ueberlastSchritt, ueberlastSettings, waisen,
} from "./ueberlast";

const S = ueberlastSettings({ env: { FLEET_UEBERLAST: "on", FLEET_UEBERLAST_TERM_GRACE_MS: "300", FLEET_UEBERLAST_ORPHAN_MIN_AGE_S: "1" }, sock: "x", platform: "darwin" })!;
const ok: Antwort = { stumm: false, schleife: false, grund: null };
const stumm: Antwort = { stumm: true, schleife: false, grund: "the watchdog's probe got no answer for 200 s" };
const lage = (load5: number, swapPct: number): Lage => ({ load5, swapPct, procs: 300, procMax: 1333 });

describe("where it runs", () => {
  test("unset: only the production server on the Mac; off never; on always", () => {
    expect(ueberlastSettings({ env: {}, sock: "claudefleet", platform: "darwin" })).not.toBeNull();
    expect(ueberlastSettings({ env: {}, sock: "fleet-test-1", platform: "darwin" })).toBeNull();
    expect(ueberlastSettings({ env: { FLEET_SELF_SEAT_ROOT: "/x" }, sock: "claudefleet", platform: "darwin" })).toBeNull();
    expect(ueberlastSettings({ env: {}, sock: "claudefleet", platform: "linux" })).toBeNull();
    expect(ueberlastSettings({ env: { FLEET_UEBERLAST: "off" }, sock: "claudefleet", platform: "darwin" })).toBeNull();
    expect(ueberlastSettings({ env: { FLEET_UEBERLAST: "on" }, sock: "t", platform: "linux" })).not.toBeNull();
  });
  test("today's numbers are the defaults", () => {
    const d = ueberlastSettings({ env: {}, sock: "claudefleet", platform: "darwin" })!;
    expect([d.warnLoad, d.warnSwapPct, d.hardLoad, d.hardSwapPct, d.hardHoldMs, d.warnHoldMs]).toEqual([25, 85, 40, 85, 180_000, 120_000]);
  });
});

describe("the stages in time", () => {
  // one reading every 30 s for `min` minutes; returns the first minute each stage held, or null
  const run = (min: number, l: Lage, a: Antwort) => {
    const z = neuerZustand();
    let s2: number | null = null, s4: number | null = null;
    for (let t = 0; t <= min * 60_000; t += 30_000) {
      const r = bewerte(z, l, a, t, S);
      if (r.stufe2 && s2 === null) s2 = t / 60_000;
      if (r.stufe4 && s4 === null) s4 = t / 60_000;
    }
    return { s2, s4 };
  };
  test("medium load for an hour: nothing beyond observing", () => expect(run(60, lage(20, 50), stumm)).toEqual({ s2: null, s4: null }));
  test("high load with the server silent but under the hard line: ask after 2 min, never end", () =>
    expect(run(60, lage(35, 80), stumm)).toEqual({ s2: 2, s4: null }));
  test("over the hard line while the server answers: ask, never end", () => expect(run(60, lage(60, 95), ok)).toEqual({ s2: 2, s4: null }));
  test("over the hard line with the server silent: ask after 2 min, end after 3", () => expect(run(10, lage(60, 95), stumm)).toEqual({ s2: 2, s4: 3 }));
  test("load high, swap medium, server silent: never end", () => expect(run(60, lage(90, 60), stumm)).toEqual({ s2: 2, s4: null }));
  test("an unreadable reading is never high", () =>
    expect(run(60, { load5: null, swapPct: null, procs: null, procMax: null }, stumm)).toEqual({ s2: null, s4: null }));
  test("a break in the hard line starts its hold again", () => {
    const z = neuerZustand();
    const seen: boolean[] = [];
    for (let t = 0; t <= 10 * 60_000; t += 30_000) {
      const calmTick = t % 150_000 === 0 && t > 0; // every 2.5 min one tick under the line
      seen.push(bewerte(z, calmTick ? lage(30, 80) : lage(60, 95), stumm, t, S).stufe4);
    }
    expect(seen.some(Boolean)).toBe(false);
  });
  test("swap high alone after the load fell (66.7 % at load5 5.3) opens nothing", () =>
    expect(run(60, lage(5, 80), ok)).toEqual({ s2: null, s4: null }));
  test("the process limit near full counts as overload for asking", () =>
    expect(run(5, { load5: 3, swapPct: 10, procs: 1250, procMax: 1333 }, ok)).toEqual({ s2: 2, s4: null }));
});

describe("readings", () => {
  test("ps lines and elapsed times", () => {
    expect(etimeSeconds("05")).toBe(5);
    expect(etimeSeconds("01:02")).toBe(62);
    expect(etimeSeconds("1-02:03:04")).toBe(86400 + 7384);
    expect(parsePs("  12   1 501  2048 01:00 /bin/zsh -c -l eval 'x'\nbad\n")).toEqual([
      { pid: 12, ppid: 1, uid: 501, rssKb: 2048, ageS: 60, args: "/bin/zsh -c -l eval 'x'" }]);
  });
  test("the watchdog's line: silent while fresh, a loop by its kills, nothing once stale", () => {
    const now = 1_800_000_000_000, sec = now / 1000;
    expect(parseWatchdogHealth(`at=${sec} until=${sec + 90} unanswered_since=${sec - 200} strikes=7 kills=`, now, S))
      .toMatchObject({ stumm: true, schleife: false });
    expect(parseWatchdogHealth(`at=${sec - 400} until=${sec - 300} unanswered_since=${sec - 600} strikes=7 kills=`, now, S).stumm).toBe(false);
    expect(parseWatchdogHealth(`at=${sec} until=${sec + 90} unanswered_since=0 strikes=0 kills=${sec - 100},${sec - 400},${sec - 5000}`, now, S))
      .toMatchObject({ stumm: false, schleife: true });
    expect(parseWatchdogHealth(`at=${sec} until=${sec + 90} unanswered_since=0 strikes=0 kills=${sec - 100},${sec - 5000}`, now, S).schleife).toBe(false);
  });
});

describe("what a test run is", () => {
  // pane 10 (zsh) → agent 11 (claude) → shells; 900+ outside every seat
  const P = (pid: number, ppid: number, args: string, rssKb = 1000): Proc => ({ pid, ppid, uid: 501, rssKb, ageS: 600, args });
  const procs: Proc[] = [
    P(10, 1, "-zsh"), P(11, 10, "claude --model opus"),
    // a test run with its own game server below the runner: goes whole
    P(20, 11, "/bin/zsh -c -l source snapshot-zsh-1.sh && eval 'bun serie.ts'"), P(21, 20, "bun serie.ts"),
    P(22, 21, "Google Chrome for Testing --headless=new"), P(23, 22, "Google Chrome Helper (Renderer) --type=renderer"), P(24, 21, "bun /p/server.ts"),
    // a dev server the call started itself, a browser beside it: stays
    P(30, 11, "/bin/zsh -c -l eval 'bun server.ts & bun shot.ts'"), P(31, 30, "bun server.ts"), P(32, 30, "bun shot.ts"), P(33, 32, "Chromium --headless"),
    // a call whose own command listens (a game served in-process) with a browser: stays
    P(40, 11, "/bin/zsh -c eval 'bun spiel.ts'"), P(41, 40, "bun spiel.ts"), P(42, 41, "Chromium --headless"),
    // an MCP server's browser, not under a shell: stays
    P(50, 11, "node @playwright/mcp"), P(51, 50, "Chromium --headless"),
    // a shell that builds, no browser, no test runner: stays
    P(60, 11, "/bin/zsh -c eval 'bun build'"), P(61, 60, "bun build ./src"),
    // bun test: goes
    P(70, 11, "/bin/zsh -c eval 'bun test'"), P(71, 70, "bun test server/x.test.ts"),
    // another user's process inside a shell: the tree stays
    P(80, 11, "/bin/zsh -c eval 'sudo x'"), { ...P(81, 80, "Chromium --headless"), uid: 0 },
    // `npm run dev`: npm → sh → node vite (listens) → a browser it opened: stays, no test at all
    P(90, 11, "/bin/zsh -c eval 'npm run dev'"), P(91, 90, "npm run dev"), P(92, 91, "sh -c vite"), P(93, 92, "node /p/node_modules/.bin/vite"),
    P(94, 93, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new"),
    // `bun run dev` whose script starts a server and a shot beside it: only the child listens; stays
    P(100, 11, "/bin/zsh -c eval 'bun run dev'"), P(101, 100, "bun run dev"), P(102, 101, "/bin/sh -c bun srv.js & bun shot.ts"),
    P(103, 102, "bun srv.js"), P(104, 102, "bun shot.ts"), P(105, 104, "Chromium --headless"),
    // Fleet's isolated suite, a shell script with test runners and browsers below: stays
    P(110, 11, "/bin/zsh -c eval './e2e-isolated.sh x'"), P(111, 110, "/bin/sh ./e2e-isolated.sh x"), P(112, 111, "bun test e2e/x.test.ts"),
    P(113, 112, "Chromium --headless"),
    // bun test with its own server below it: goes whole
    P(120, 11, "/bin/zsh -c eval 'bun test e2e/y.test.ts'"), P(121, 120, "bun test e2e/y.test.ts"), P(122, 121, "bun /p/server.ts"),
    // a browser test beside a debugging MCP server started by hand: `node …chrome-devtools-mcp --headless` keeps it
    P(130, 11, "/bin/zsh -c eval 'bun t.ts'"), P(131, 130, "bun t.ts"), P(132, 131, "Chromium --headless"),
    P(133, 130, "node /p/chrome-devtools-mcp/build/index.js --headless"),
    // a runner's word in a path or a script name makes no driver: nodemon from a mocha tutorial, a `test-api.ts` script
    P(140, 11, "/bin/zsh -c eval 'npm run dev'"), P(141, 140, "node /Users/x/mocha-tutorial/node_modules/.bin/nodemon app.js"),
    P(142, 141, "node app.js"),
    P(150, 11, "/bin/zsh -c eval 'bun run dev'"), P(151, 150, "bun run dev"), P(152, 151, "bun test-api.ts"), P(153, 152, "bun worker.ts"),
  ];
  const listening = new Set([24, 31, 41, 33, 93, 103, 122, 94, 142, 153]);
  const [b] = baeume(procs, [{ slot: 3, label: "example-project", panePid: 10 } satisfies Sitz], 501, listening);
  test("the run with its own server and bun test go; the dev server, the in-process game, MCP, the build and root's stay", () => {
    expect(b!.laeufe.map((r) => r.rootPid).sort((x, y) => x - y)).toEqual([20, 70, 120]);
    expect(b!.laeufe.find((r) => r.rootPid === 120)!.procs.map((p) => p.pid).sort()).toEqual([120, 121, 122]);
    expect(b!.laeufe.find((r) => r.rootPid === 20)!.procs.map((p) => p.pid).sort()).toEqual([20, 21, 22, 23, 24]);
    expect(b!.agents).toEqual([11]);
  });
  test("the label names scripts and browsers, never a command line", () => {
    expect(b!.laeufe.find((r) => r.rootPid === 20)!.label).toBe("serie.ts, server.ts, 1 headless browser");
  });
  test("ports unreadable: no run at all", () => expect(baeume(procs, [{ slot: 3, label: "", panePid: 10 }], 501, null)[0]!.laeufe).toEqual([]));
  test("a test runner is its program and first argument, never a word in a path", () => {
    for (const a of ["bun test", "bun test e2e/x.test.ts", "node /p/node_modules/.bin/vitest run", "/p/node_modules/.bin/jest",
      "node /p/node_modules/jest/bin/jest.js --ci", "node /p/node_modules/.bin/playwright test", "node /p/node_modules/mocha/bin/_mocha",
      "vitest run", "/Users/x/.bun/bin/bun test x.test.ts", "/opt/homebrew/bin/node /p/node_modules/vitest/vitest.mjs run"])
      expect([a, isTestRunner(P(1, 1, a))]).toEqual([a, true]);
    for (const a of ["bun test-api.ts", "node /Users/x/mocha-tutorial/node_modules/.bin/nodemon app.js", "bun /p/jest-notes.ts",
      "node /p/node_modules/.bin/playwright install", "/bin/zsh -c eval 'bun test'",
      // a folder with a space: argv joined by spaces puts a runner word where the program stands
      "node /Users/x/jest demo/node_modules/.bin/nodemon app.js", "node /Users/x/Projects/vitest playground/server.js",
      "/Users/x/mocha app/node_modules/@esbuild/darwin-arm64/bin/esbuild --service", "node mocha.js", "/Users/x/bun test/run.sh",
      "/Users/x/node vitest demo/server", "/Users/x/python mocha lab/serve", "node jest", "bun vitest",
      "node /Users/x/proj/node_modules/jest helpers/server.js", "node /Users/x/node_modules/jest demo/server.js"])
      expect([a, isTestRunner(P(1, 1, a))]).toEqual([a, false]);
  });
  test("a browser is its program, never a script host whose arguments name one", () => {
    expect(isHeadlessBrowser(P(1, 1, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new"))).toBe(true);
    expect(isHeadlessBrowser(P(1, 1, "/p/chrome-headless-shell-mac-arm64/chrome-headless-shell --headless --no-sandbox"))).toBe(true);
    expect(isHeadlessBrowser(P(1, 1, "node /p/chrome-devtools-mcp/build/index.js --headless"))).toBe(false);
    expect(isHeadlessBrowser(P(1, 1, "/opt/homebrew/bin/bun /p/chromium-shot.ts --headless"))).toBe(false);
    expect(isHeadlessBrowser(P(1, 1, "Google Chrome Helper (Renderer) --type=renderer --headless"))).toBe(false);
  });
  test("orphans: a listening browser and an MCP server's stay, a plain one goes, none with ports unreadable", () => {
    const o = [P(200, 1, "Chromium --headless --remote-debugging-port=9222"), P(201, 200, "Chromium Helper --type=gpu-process"),
      P(210, 1, "node /p/chrome-devtools-mcp/build/index.js --headless"), P(211, 210, "Chromium --headless"),
      P(220, 1, "Chromium --headless --remote-debugging-pipe"), P(221, 220, "Chromium Helper (Renderer) --type=renderer"),
      P(230, 1, "Chromium --headless --user-data-dir=/x/mcp-profile-1")];
    expect(waisen(o, 501, 60, new Set([200])).map((r) => [r.rootPid, r.procs.length])).toEqual([[220, 2]]);
    expect(waisen(o, 501, 60, null)).toEqual([]);
  });
});

// --- one tick, against a table the test writes -----------------------------------------------------------------------------
describe("one tick and the door, on a written process table", () => {
  const P = (pid: number, ppid: number, args: string): Proc => ({ pid, ppid, uid: 501, rssKb: 500_000, ageS: 600, args });
  const table = [P(10, 1, "-zsh"), P(11, 10, "claude"), P(20, 11, "/bin/zsh -c eval 'bun test'"), P(21, 20, "bun test x.test.ts"),
    P(22, 21, "Chromium --headless")];
  function stub(o: { lag?: () => number; druck?: { load5: number; swapPct: number } } = {}) {
    const clock = { t: 1_800_000_000_000 };
    const signalled: number[] = [];
    const druck = { load5: 60, swapPct: 95, ...o.druck };
    const d: Deps = {
      now: () => clock.t, druck: () => druck, antwort: () => ok, lag: o.lag ?? (() => 0),
      prozesse: async () => table, lauscher: async () => new Set(), sitze: async () => [{ slot: 3, label: "", panePid: 10 }],
      empfaenger: () => [16], nieBitten: () => new Set([16, 6]), signal: (pid) => { signalled.push(pid); },
      sleep: async () => {}, anSitz: async () => {}, berichte: async () => {}, log: () => {}, uid: 501, procMax: 1333, nie: new Set(),
    };
    return { d, clock, signalled, druck, z: neuerZustand() };
  }
  test("a skipped tick is no silence: rounds 90 s apart at the hard numbers with the server answering never end a run", async () => {
    const r = stub();
    const seen: (number | string)[] = [];
    for (let i = 0; i < 20; i++) { r.clock.t += 90_000; for (const e of await ueberlastRunde(r.z, r.d, S)) seen.push(e.stufe); }
    expect(seen).not.toContain(4);
    expect(r.signalled).toEqual([]);
  });
  test("an event loop that ran 15 s late is silence: at the hard numbers the run goes after the hold", async () => {
    const r = stub({ lag: () => 15_000 });
    const seen: (number | string)[] = [];
    for (let i = 0; i < 8; i++) { r.clock.t += 30_000; for (const e of await ueberlastRunde(r.z, r.d, S)) seen.push(e.stufe); }
    expect(seen).toContain(4);
    expect(r.signalled).toEqual(expect.arrayContaining([20, 21, 22]));
  });
  test("the door ends test runs only at the hard numbers held for 3 min", async () => {
    const r = stub();
    // the incident opens at 2 min; the hard numbers have stood 2 min then
    for (let i = 0; i < 5; i++) { r.clock.t += 30_000; await ueberlastRunde(r.z, r.d, S); }
    expect(r.z.vorfall).not.toBeNull();
    const early = await ueberlastSchritt(r.z, r.d, S, "beenden", 3);
    expect(early).toMatchObject({ ok: false, error: expect.stringContaining("only while load5 is over 40 and swap over 85 % for 3 min") });
    for (let i = 0; i < 2; i++) { r.clock.t += 30_000; await ueberlastRunde(r.z, r.d, S); }
    // held 3 min, but the fresh reading is under the line: still nothing
    r.druck.load5 = 30;
    expect(await ueberlastSchritt(r.z, r.d, S, "beenden", 3)).toMatchObject({ ok: false });
    expect(r.signalled).toEqual([]);
    r.druck.load5 = 60;
    expect(await ueberlastSchritt(r.z, r.d, S, "beenden", 3)).toMatchObject({ ok: true, getan: expect.stringContaining("ended 1 test run of slot 3") });
    expect(r.signalled).toEqual(expect.arrayContaining([20, 21, 22]));
  });
  test("a refused step is no answer: the guard's own wait runs on and it acts alone after it", async () => {
    const r = stub({ druck: { load5: 30, swapPct: 50 } });
    const seen: { t: number; e: number | string }[] = [];
    const tick = async () => { r.clock.t += 30_000; for (const e of await ueberlastRunde(r.z, r.d, S)) if (e.stufe !== 1) seen.push({ t: r.clock.t, e: e.stufe }); };
    for (let i = 0; i < 20; i++) await tick();
    expect(seen.map((x) => x.e)).toEqual(["bericht"]);
    expect(await ueberlastSchritt(r.z, r.d, S, "beenden", 3)).toMatchObject({ ok: false });
    expect(r.z.vorfall!.antwort).toBeNull();
    for (let i = 0; i < 30; i++) await tick();
    expect(seen.map((x) => x.e)).toEqual(["bericht", 2, "nachher"]);
    expect(r.signalled).toEqual([]);
  });
  test("the drift sampler sees an event loop blocked for 1.5 s, and starts over after each reading", async () => {
    const ds = driftSampler(100);
    try {
      await Bun.sleep(250);
      expect(ds.lag()).toBeLessThan(500);
      const until = Date.now() + 1500; while (Date.now() < until) { /* the loop is blocked */ }
      expect(ds.lag()).toBeGreaterThanOrEqual(1000);
      await Bun.sleep(250);
      expect(ds.lag()).toBeLessThan(500);
    } finally { ds.stop(); }
  });
});

// --- a staged incident on real processes ---------------------------------------------------------------------------------
const dir = mkdtempSync("/tmp/fleet-ueberlast-");
const MARK = `fleet-ueberlast-${process.pid}-${Date.now()}`;
const started: Bun.Subprocess[] = [];
afterAll(() => {
  // the group by its leader's number only while Bun has not reaped the leader (maengel 438): until then the number is taken; after
  // it, it may lead another process's group, and what of this test is left carries the mark the sweep below finds
  for (const p of started) if (p.exitCode === null && p.signalCode === null) { try { process.kill(-p.pid, 9); } catch { /* own group gone */ } try { p.kill(9); } catch { /* gone */ } }
  // what this test started and is still there, by its mark (never a name pattern of anything else)
  for (const p of parsePs(Bun.spawnSync(["ps", "-A", "-o", "pid=", "-o", "ppid=", "-o", "uid=", "-o", "rss=", "-o", "etime=", "-o", "args="]).stdout.toString()))
    if (p.args.includes(MARK)) { try { process.kill(p.pid, 9); } catch { /* gone */ } }
  rmSync(dir, { recursive: true, force: true });
});
// a listening server, named server.ts
writeFileSync(join(dir, "server.ts"), `Bun.serve({ port: 0, fetch: () => new Response("ok") }); setInterval(() => {}, 1 << 30); // ${MARK}\n`);
// a browser stand-in: a headless browser's command line, sleeping
const browser = (name = "Chromium") => `exec -a "${name} --headless=new --user-data-dir=/tmp/${MARK}" sleep 600`;
writeFileSync(join(dir, "serie.ts"), `const d = ${JSON.stringify(dir)};
Bun.spawn(["bash", "-c", ${JSON.stringify(browser("Google Chrome for Testing"))}]);
Bun.spawn(["bun", d + "/server.ts", "${MARK}"]);
setInterval(() => {}, 1 << 30);
`);
writeFileSync(join(dir, "mcp.ts"), `Bun.spawn(["bash", "-c", ${JSON.stringify(browser())}]); setInterval(() => {}, 1 << 30);\n`);
// the agent: its shells are what a Bash tool call would be; an MCP server is its direct child
writeFileSync(join(dir, "agent.ts"), `const d = ${JSON.stringify(dir)};
Bun.spawn(["/bin/zsh", "-c", ${JSON.stringify(`bun ${dir}/serie.ts ${MARK}; true`)}], { stdout: "ignore", stderr: "ignore" });
Bun.spawn(["/bin/zsh", "-c", ${JSON.stringify(`bun ${dir}/server.ts ${MARK} & bash -c '${browser()}' & wait`)}], { stdout: "ignore", stderr: "ignore" });
Bun.spawn(["bun", d + "/mcp.ts", "mcp", "${MARK}"], { stdout: "ignore", stderr: "ignore" });
setInterval(() => {}, 1 << 30);
`);

const children = (procs: Proc[], root: number): Proc[] => {
  const out: Proc[] = [];
  const st = [root];
  while (st.length) { const p = st.pop()!; for (const c of procs) if (c.ppid === p) { out.push(c); st.push(c.pid); } }
  return out;
};
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

// one seat as it stood on 15.11., plus an orphan; everything carries MARK, and the guard sees nothing else
async function buildSeat() {
  const pane = Bun.spawn(["/bin/sh", "-c", `bun ${dir}/agent.ts ${MARK}; true`], { stdout: "ignore", stderr: "ignore" });
  started.push(pane);
  // an orphan: its starter exits at once, so its parent is pid 1
  Bun.spawnSync(["bash", "-c", `(${browser()} &) ; true`], { stdout: "ignore", stderr: "ignore" });
  const uid = process.getuid!();
  let seat: Proc[] = [], orphan: Proc | undefined;
  for (let i = 0; i < 100; i++) {
    const all = (await readProcs())!;
    seat = children(all, pane.pid);
    orphan = all.find((p) => p.ppid === 1 && p.args.includes(MARK) && /--headless/.test(p.args) && !mine.has(p.pid));
    const l = await readListening(uid);
    if (orphan && seat.filter((p) => /--headless/.test(p.args)).length === 3 && seat.filter((p) => l?.has(p.pid)).length === 2) break;
    await Bun.sleep(200);
  }
  expect(orphan).toBeDefined();
  mine.add(pane.pid); mine.add(orphan!.pid);
  await Bun.sleep(1100); // the orphan is older than the test's 1 s minimum age
  return { pane, orphan: orphan!, seat, uid };
}
const mine = new Set<number>();

type Rig = Awaited<ReturnType<typeof rig>>;
async function rig(empfaenger: number[]) {
  const { pane, orphan, seat, uid } = await buildSeat();
  const pressure = join(dir, `pressure-${pane.pid}.json`), health = join(dir, `health-${pane.pid}`);
  const clock = { t: 1_800_000_000_000 };
  const signalled: number[] = [];
  const told: { to: string; text: string }[] = [];
  const d: Deps = {
    now: () => clock.t,
    druck: () => JSON.parse(readFileSync(pressure, "utf8")),
    antwort: (now) => parseWatchdogHealth(readFileSync(health, "utf8"), now, S),
    lag: () => 0,
    // the guard sees only what this test started, so no real process of the Mac can be in its reach
    prozesse: async () => {
      const all = await readProcs(); if (!all) return null;
      const own = new Set(children(all, pane.pid).map((p) => p.pid));
      return all.filter((p) => p.pid === pane.pid || own.has(p.pid) || p.pid === orphan.pid);
    },
    lauscher: () => readListening(uid),
    sitze: async () => [{ slot: 3, label: "example-project", panePid: pane.pid }],
    empfaenger: () => empfaenger,
    nieBitten: () => new Set([6]),
    signal: (pid, sig) => {
      const args = Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)]).stdout.toString();
      if (!args.includes(MARK) && !mine.has(pid) && !seat.some((p) => p.pid === pid)) throw new Error(`refused: ${pid} is not this test's`);
      signalled.push(pid); process.kill(pid, sig);
    },
    sleep: (ms) => Bun.sleep(ms),
    anSitz: async (slot, text) => { told.push({ to: `slot ${slot}`, text }); },
    berichte: async (text) => { told.push({ to: "report", text }); },
    log: () => {},
    uid, procMax: 1333, nie: new Set([process.pid]),
  };
  const z = neuerZustand();
  const events: { e: Ereignis; min: number }[] = [];
  const start = clock.t;
  const phase = async (min: number, load5: number, swapPct: number, silent: boolean) => {
    for (let i = 0; i < min * 2; i++) {
      clock.t += 30_000;
      const sec = Math.floor(clock.t / 1000);
      writeFileSync(pressure, JSON.stringify({ load5, swapPct }));
      writeFileSync(health, `at=${sec} until=${sec + 90} unanswered_since=${silent ? sec - 600 : 0} strikes=${silent ? 9 : 0} kills=`);
      for (const e of await ueberlastRunde(z, d, S)) if (e.stufe !== 1) events.push({ e, min: (clock.t - start) / 60_000 });
    }
  };
  const trigger = (schritt: Schritt, slot?: number) => ueberlastSchritt(z, d, S, schritt, slot);
  const setDruck = (load5: number, swapPct: number) => writeFileSync(pressure, JSON.stringify({ load5, swapPct }));
  const seatNow = async () => children((await readProcs())!, pane.pid);
  return { pane, orphan, seat, signalled, told, events, phase, trigger, setDruck, seatNow, kinds: () => events.map((x) => x.e.stufe) };
}
const has = (procs: Proc[], re: RegExp) => procs.some((p) => re.test(p.args));
// after the seat's test run ended: what went and what stood
async function expectRunEnded(r: Rig) {
  await Bun.sleep(300);
  const after = await r.seatNow();
  expect(has(after, /serie\.ts/)).toBe(false);
  expect(has(after, /Google Chrome for Testing/)).toBe(false);
  expect(alive(r.pane.pid)).toBe(true);
  expect(has(after, /agent\.ts/)).toBe(true);
  expect(after.filter((p) => /^bun \S+\/server\.ts/.test(p.args)).length).toBe(1);
  expect(after.filter((p) => /^Chromium --headless/.test(p.args)).length).toBe(2);
  expect(has(after, /mcp\.ts/)).toBe(true);
  expect(r.signalled).not.toContain(r.pane.pid);
  const ended = r.told.filter((m) => m.to === "slot 3").at(-1)!.text;
  expect(ended).toContain("Fleet's overload guard ended 1 test run of this seat");
  expect(ended).toContain("serie.ts");
  expect(ended).toContain("headless browser");
  expect(ended).toContain("Start them again with the same command");
  expect(ended).not.toContain(MARK);
}

test("Mein Agent answers: the guard reports and waits, and does each step only on its trigger", async () => {
  const r = await rig([16]);
  expect((await r.trigger("bitten")).ok).toBe(false); // no incident open: the door refuses
  // medium load for 10 min, even with the server silent: nothing at all
  await r.phase(10, 20, 50, true);
  expect(r.events).toEqual([]);
  // over the warn line: one report after 2 min, then nothing on its own for 8 min
  await r.phase(8, 60, 95, false);
  expect(r.kinds()).toEqual(["bericht"]);
  const report = r.told.find((m) => m.to === "report")!.text;
  expect(report).toContain("Largest seat: slot 3 (example-project)");
  expect(report).toContain("1 test run (serie.ts, server.ts, 1 headless browser)");
  expect(report).toContain('{"schritt":"bitten","slot":3}');
  expect(report).toContain('{"schritt":"beenden","slot":3}');
  expect(report).toContain("Orphaned headless browsers: 1");
  expect(report).not.toContain(MARK);
  expect(r.signalled).toEqual([]);
  expect(r.told.filter((m) => m.to === "slot 3")).toEqual([]);
  // the trigger: ask, then the orphans, then the test runs; each exactly once
  const ask = await r.trigger("bitten", 3);
  expect(ask).toMatchObject({ ok: true });
  expect(r.told.filter((m) => m.to === "slot 3").map((m) => m.text)[0]).toContain("Fleet's overload guard: the Mac is overloaded");
  expect(await r.trigger("bitten", 3)).toMatchObject({ ok: true, getan: expect.stringContaining("was asked already in this incident") });
  expect(r.signalled).toEqual([]);
  expect(await r.trigger("waisen")).toMatchObject({ ok: true, getan: expect.stringContaining("ended 1 orphaned headless browser") });
  expect(alive(r.orphan.pid)).toBe(false);
  expect((await r.seatNow()).length).toBe(r.seat.length);
  // the hard criterion stays for the trigger too: under the hard numbers nothing is ended
  r.setDruck(30, 50);
  expect(await r.trigger("beenden", 3)).toMatchObject({ ok: false, error: expect.stringContaining("nothing ended") });
  expect(r.signalled).toEqual([r.orphan.pid]);
  r.setDruck(60, 95);
  const end = await r.trigger("beenden", 3);
  expect(end).toMatchObject({ ok: true, getan: expect.stringContaining("ended 1 test run of slot 3 (example-project)") });
  await expectRunEnded(r);
  // answered: the guard never acts alone below the hard line, and reports nothing twice
  const before = r.events.length;
  await r.phase(15, 60, 95, false);
  expect(r.events.length).toBe(before);
  expect(r.told.filter((m) => m.to === "report")).toHaveLength(1);
}, 90_000);

test("Mein Agent cannot answer: the guard acts alone after the wait, ends test runs only at the hard line, and reports afterwards", async () => {
  const r = await rig([16]);
  await r.phase(10, 20, 50, true);
  expect(r.events).toEqual([]);
  // over the hard numbers but the server answers: report at 2 min, alone at 12 min (ask and orphans), never a run
  await r.phase(20, 60, 95, false);
  expect(r.kinds()).toEqual(["bericht", 2, 3, "nachher"]);
  expect(r.events.find((x) => x.e.stufe === 2)!.min).toBe(22.5);
  expect(alive(r.orphan.pid)).toBe(false);
  expect(r.told.filter((m) => m.to === "slot 3")).toHaveLength(1);
  const after1 = r.told.filter((m) => m.to === "report")[1]!.text;
  expect(after1).toContain("Fleet's overload guard acted alone (no answer within 10 min");
  expect(after1).toContain("asked slot 3 (example-project) to slow down");
  expect((await r.seatNow()).length).toBe(r.seat.length);
  expect(has(await r.seatNow(), /serie\.ts/)).toBe(true);
  // the hard line with the server silent: after 3 min the test run goes, and the report afterwards says so
  const before = r.events.length;
  await r.phase(4, 60, 95, true);
  expect(r.events.slice(before).map((x) => x.e.stufe)).toEqual([4, "nachher"]);
  await expectRunEnded(r);
  const after2 = r.told.filter((m) => m.to === "report").at(-1)!.text;
  expect(after2).toContain("the Mac stopped answering: the watchdog's probe got no answer");
  expect(after2).toContain("ended 1 test run of slot 3 (example-project)");
}, 90_000);

test("no seat holds host.relieve: the guard acts alone at once, and still never ends a run below the hard line", async () => {
  const r = await rig([]);
  await r.phase(10, 60, 95, false);
  expect(r.kinds()).toEqual([2, 3, "nachher"]);
  expect(r.events[0]!.min).toBe(2.5);
  expect(r.told.find((m) => m.to === "report")!.text).toContain("no awake seat holds host.relieve to decide");
  expect(has(await r.seatNow(), /serie\.ts/)).toBe(true);
}, 60_000);
