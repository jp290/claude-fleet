// A KILL REACHES ONLY THE PROCESS IT MEANS (maengel 438): server/proc.ts#killIfSame signals a recorded process only while its pid
// still names it, by start time and program. A pid the counter has handed to another process is left alone. The reuse itself
// cannot be forced in a test (the counter would have to come round once), so the record is built the way reuse leaves it: an
// earlier process's start and program under the pid of a process that lives now.
import { afterAll, expect, test } from "bun:test";
import { isSameProcess, killIfSame, processIdentity } from "./proc";

const spawned: ReturnType<typeof Bun.spawn>[] = [];
const sleeper = () => { const p = Bun.spawn(["sleep", "60"], { stdout: "ignore", stderr: "ignore" }); spawned.push(p); return p; };
const lives = (p: ReturnType<typeof Bun.spawn>) => p.exitCode === null && p.signalCode === null;
afterAll(() => { for (const p of spawned) try { p.kill(9); } catch { /* gone */ } });

test("a recorded process that still runs is the same, and the kill reaches it", async () => {
  const p = sleeper();
  const id = processIdentity(p.pid);
  expect(id).not.toBeNull();
  expect(id!.comm).toContain("sleep");
  expect(isSameProcess(id)).toBe(true);
  expect(killIfSame(id, "SIGKILL")).toBe(true);
  await p.exited;
  expect(p.signalCode).toBe("SIGKILL");
});

test("a recorded pid that now names another process is left alone", async () => {
  // the earlier process: recorded, then ended
  const before = sleeper();
  const old = processIdentity(before.pid)!;
  before.kill(9);
  await before.exited;
  await Bun.sleep(1100); // the next one starts in a later second, as a process that took over the number would
  // the process that holds the number now
  const now = sleeper();
  const reused = { ...old, pid: now.pid };
  expect(isSameProcess(reused)).toBe(false);
  expect(killIfSame(reused, "SIGKILL")).toBe(false);
  await Bun.sleep(200);
  expect(lives(now)).toBe(true);
  // the same pid with another program than recorded is not the process either
  const other = { ...processIdentity(now.pid)!, comm: "/usr/bin/tmux" };
  expect(killIfSame(other, "SIGKILL")).toBe(false);
  await Bun.sleep(200);
  expect(lives(now)).toBe(true);
});

test("a recorded process that ended: no signal, no error", async () => {
  const p = sleeper();
  const id = processIdentity(p.pid)!;
  p.kill(9);
  await p.exited;
  expect(isSameProcess(id)).toBe(false);
  expect(killIfSame(id, "SIGKILL")).toBe(false);
  expect(killIfSame(null, "SIGKILL")).toBe(false);
  expect(processIdentity(0)).toBeNull();
  expect(processIdentity(-1)).toBeNull();
});
