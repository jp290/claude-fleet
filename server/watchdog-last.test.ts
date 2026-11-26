// The watchdog under load (watchdog.sh, THE HOST UNDER LOAD; 15.11.2026: kills at 16:30, 16:33, 16:53, 16:55, 16:58 while
// srv needed ~2.5 min to boot). The real watchdog.sh runs from a scratch folder on a tmux socket of its own, twice side by
// side, with a stand-in server.ts that answers at first, then hangs, and whose every later boot is slow. Without load the
// watchdog kills the slow boot again and again: the loop of 15.11. With the pressure file saying load 60 and swap 90 %, it
// still kills the hung server (later), and then lets the slow boot come up: one kill, and srv answers.
import { afterAll, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { killIfSame, type ProcessIdentity } from "./proc";

const PROC = join(import.meta.dir, "proc.ts");
const STANDIN = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const { processIdentity } = await import(${JSON.stringify(PROC)});
const n = (existsSync("boots") ? Number(readFileSync("boots", "utf8")) : 0) + 1;
writeFileSync("boots", String(n));
writeFileSync("fleet.pid", process.pid + "\\n");
// its identity beside its pid, for the test's afterAll only (watchdog.sh reads fleet.pid as it is)
writeFileSync("fleet.pid.id", JSON.stringify(processIdentity(process.pid)));
if (n > 1) await Bun.sleep(Number(process.env.SLOW_BOOT_MS));
Bun.serve({ hostname: "127.0.0.1", port: Number(process.env.FLEET_PORT),
  fetch: async () => { if (existsSync("hang") && n === 1) await new Promise(() => {}); return new Response("ok"); } });
appendFileSync("up", n + "\\n");
setInterval(() => {}, 1 << 30);
`;

const freePort = (): number => { const s = Bun.serve({ port: 0, fetch: () => new Response("") }); const p = s.port!; s.stop(true); return p; };
type Case = { dir: string; sock: string; wd: Bun.Subprocess; port: number };
const cases: Case[] = [];
const tmuxOf = (c: Case, ...a: string[]) => Bun.spawnSync(["tmux", "-L", c.sock, ...a], { env: { ...process.env, TMUX_TMPDIR: c.dir }, stdout: "pipe", stderr: "pipe" });
afterAll(() => {
  for (const c of cases) {
    try { c.wd.kill(9); } catch { /* gone */ }
    // the stand-in the watchdog started last, by the identity it wrote beside its pid (maengel 438): the pid alone may name another
    // process by now, the stand-in having been killed and respawned
    try { killIfSame(JSON.parse(readFileSync(join(c.dir, "fleet.pid.id"), "utf8")) as ProcessIdentity, 9); } catch { /* none written */ }
    tmuxOf(c, "kill-server");
    rmSync(c.dir, { recursive: true, force: true });
  }
});

function start(pressure: { load5: number; swapPct: number }, more: Record<string, string> = {}): Case {
  const dir = mkdtempSync("/tmp/fwl-");
  const sock = `wd-last-${process.pid}-${cases.length}`;
  const port = freePort();
  copyFileSync(join(import.meta.dir, "..", "watchdog.sh"), join(dir, "watchdog.sh"));
  writeFileSync(join(dir, "server.ts"), STANDIN);
  writeFileSync(join(dir, ".env"), `FLEET_HOST="127.0.0.1"\nFLEET_PORT="${port}"\nSLOW_BOOT_MS="8000"\n`);
  writeFileSync(join(dir, "pressure.json"), JSON.stringify(pressure));
  const env: Record<string, string> = { ...process.env as Record<string, string>, TMUX_TMPDIR: dir, FLEET_WATCHDOG_SOCK: sock,
    FLEET_WATCHDOG_STATE_DIR: dir, FLEET_WATCHDOG_PROBE_S: "1", FLEET_WATCHDOG_LATENCY_S: "1", FLEET_WATCHDOG_STRIKES: "3",
    FLEET_WATCHDOG_LOOP_S: "1", FLEET_WATCHDOG_LOADED_GRACE_S: "15", FLEET_WATCHDOG_LOADED_STRIKES: "6",
    FLEET_TEST_HOST_PRESSURE: join(dir, "pressure.json"), ...more };
  delete env.TMUX;
  const wd = Bun.spawn(["sh", join(dir, "watchdog.sh")], { cwd: dir, env, stdout: "ignore", stderr: "ignore" });
  const c = { dir, sock, wd, port };
  cases.push(c);
  return c;
}
const read = (c: Case, f: string): string => { try { return readFileSync(join(c.dir, f), "utf8"); } catch { return ""; } };
const kills = (c: Case): number => read(c, "server.log").split("\n").filter((l) => /killing srv/.test(l)).length;
const answers = async (c: Case): Promise<boolean> => {
  try { return (await fetch(`http://127.0.0.1:${c.port}/`, { signal: AbortSignal.timeout(800) })).ok; } catch { return false; }
};
const waitFor = async (pred: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  for (const until = Date.now() + ms; Date.now() < until;) { if (await pred()) return true; await Bun.sleep(250); }
  return pred();
};

test("under simulated load the watchdog restarts a hung srv once and lets the slow boot answer; without load it loops", async () => {
  const calm = start({ load5: 1, swapPct: 5 });
  const loaded = start({ load5: 60, swapPct: 90 });
  // both stand-ins answer once (the watchdog's latency half counts only at an address that has answered)
  for (const c of [calm, loaded]) expect(await waitFor(() => answers(c), 20_000)).toBe(true);
  // …and the watchdog has probed it since: a health line written after that answer (the loaded one's first probe waits 17 s)
  const t0 = Math.floor(Date.now() / 1000);
  const probedSince = (c: Case) => Number(/^at=(\d+)/.exec(read(c, "watchdog-health"))?.[1] ?? 0) > t0;
  for (const c of [calm, loaded]) expect(await waitFor(() => probedSince(c), 30_000)).toBe(true);
  for (const c of [calm, loaded]) writeFileSync(join(c.dir, "hang"), "");
  // the calm one: three strikes kill the hung srv, and every slow boot after it is killed before it is up (8 s)
  expect(await waitFor(() => kills(calm) >= 3, 40_000)).toBe(true);
  expect(read(calm, "up").trim().split("\n")).toEqual(["1"]);
  // the loaded one: the hung srv is still killed, after six strikes, not three
  expect(await waitFor(() => kills(loaded) >= 1, 30_000)).toBe(true);
  // the respawn's line: the new server has not been asked yet, so its predecessor's silence is not on it
  expect(await waitFor(() => /srv gets 17s before its first probe/.test(read(loaded, "server.log")) && /unanswered_since=0 /.test(read(loaded, "watchdog-health")), 5_000)).toBe(true);
  expect(read(loaded, "up")).not.toContain("2");
  const log = read(loaded, "server.log");
  expect(log).toMatch(/srv health strike 6\/6: .*host overloaded: load5=60 swap=90%/);
  expect(log).not.toMatch(/srv health strike \d+\/3/);
  expect(log).toMatch(/host overloaded \(load5=60 swap=90%\): srv gets 17s before its first probe/);
  // …and the slow boot comes up and answers, with no second kill
  expect(await waitFor(() => read(loaded, "up").includes("2"), 30_000)).toBe(true);
  expect(await waitFor(() => answers(loaded), 5_000)).toBe(true);
  await Bun.sleep(5_000);
  expect(kills(loaded)).toBe(1);
  // the line the server's overload guard reads: after the first probe past the grace it answers again, one kill on record
  expect(await waitFor(() => /unanswered_since=0 /.test(read(loaded, "watchdog-health")), 20_000)).toBe(true);
  expect(read(loaded, "watchdog-health")).toMatch(/^at=\d+ until=\d+ unanswered_since=0 strikes=0 kills=\d+\n$/);
  expect(kills(loaded)).toBe(1);
  expect(read(calm, "watchdog-health")).toMatch(/kills=\d+,\d+/);
  expect(existsSync(join(loaded.dir, "watchdog-health.w"))).toBe(false);
}, 120_000);

test("swap alone at 75 % is no load, and memory over its line keeps three strikes under load", async () => {
  // load fell, swap stayed high (15.11.: 66.7 % at load5 5.3): a hung srv is killed after three strikes
  const swapOnly = start({ load5: 2, swapPct: 75 });
  // under load, a srv over its memory line (1 MB here) is no slow server: three strikes, as without load
  const big = start({ load5: 60, swapPct: 90 }, { FLEET_WATCHDOG_MEM_MB: "1" });
  expect(await waitFor(() => answers(swapOnly), 20_000)).toBe(true);
  const t0 = Math.floor(Date.now() / 1000);
  expect(await waitFor(() => Number(/^at=(\d+)/.exec(read(swapOnly, "watchdog-health"))?.[1] ?? 0) > t0, 20_000)).toBe(true);
  writeFileSync(join(swapOnly.dir, "hang"), "");
  expect(await waitFor(() => kills(swapOnly) >= 1 && kills(big) >= 1, 60_000)).toBe(true);
  expect(read(swapOnly, "server.log")).toMatch(/srv health strike 3\/3: GET /);
  expect(read(swapOnly, "server.log")).not.toMatch(/host overloaded/);
  expect(read(big, "server.log")).toMatch(/srv health strike 3\/3: mem=\d+MB over 1MB/);
  expect(read(big, "server.log")).not.toMatch(/srv health strike \d+\/6/);
}, 120_000);
