// A tmux server of a test's own, for the tests that start real tmux (server/brief-paste.test.ts, server/frage.test.ts,
// ci/fake-pi-paste.test.ts and the tests that run server.ts in a child: start-fassung, geliefert-*, pruef-siegel-fixture).
//
// Two things tmux does that these tests tripped over, both seen on a Mac under load (repro 26.11.):
// - A tmux server whose last session closes exits by itself (exit-empty). A `new-session` that reaches the socket in that moment
//   fails with tmux's own words "server exited unexpectedly" (26 of 6400 starts with 16 loops and 12 CPU burners; 0 of 6400 with a
//   session that holds the server). Live Fleet always has `srv` holding its server; a test that kills its only session and starts the
//   next one, or a Fleet child whose panes all ended, does not. `hold()` is that holding session.
// - tmux never removes its socket file: not after `kill-server`, not after its last session. With the default TMUX_TMPDIR every run
//   left one file per family in /tmp/tmux-<uid>, where Fleet's own sockets live. Here the socket lives in a folder of the run
//   (`/tmp/ftx-<family>-<pid>-…`, under /tmp because a socket path holds at most 104 bytes and macOS' tmpdir() is long), which
//   `close()` removes; a run that was killed leaves its folder, and the next run of the same family removes it (as
//   server/branches-testkit.ts#raeumeToteLaeufe does for its own). The same sweep removes the family's dead sockets the old fixtures
//   left in /tmp/tmux-<uid>: only names of the family's own pattern, and only when tmux itself says no server is running behind it.
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const ROOT = "/tmp";
const UID = process.getuid?.() ?? 0;
const lebt = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
};
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface TmuxRun { code: number | null; out: string; err: string }
export interface TmuxTestSocket {
  /** the socket name (-L) */
  sock: string;
  /** the run's own folder, TMUX_TMPDIR of every tmux this fixture or a child with `env` starts */
  dir: string;
  /** what a child process adds to its env to reach this server (TMUX_TMPDIR) */
  env: Record<string, string>;
  run(...args: string[]): TmuxRun;
  /** `new-session -d -s <session> …args`; a failed start throws with tmux's own stderr */
  start(session: string, args?: string[], flags?: string[]): void;
  /** a session that keeps the server up between the test's own sessions, and ends when the test process ends */
  hold(): void;
  /** ends the server and removes the folder with its socket */
  close(): void;
}

function tmuxEnv(dir: string | null): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "TMUX" && k !== "TMUX_PANE") env[k] = v;
  if (dir) env.TMUX_TMPDIR = dir;
  else delete env.TMUX_TMPDIR;
  return env;
}

/** Removes what dead runs of this family left: their folders (after ending a server still running in one), and their old sockets in
 *  the default tmux folder when tmux says no server is running behind them. Returns the paths it removed. */
export function sweepTmuxFamily(family: string, legacy: RegExp | null, root = ROOT): string[] {
  const weg: string[] = [];
  const own = new RegExp(`^ftx-${escape(family)}-(\\d+)-`);
  for (const name of readdirSync(root)) {
    const m = own.exec(name);
    if (!m || lebt(Number(m[1]))) continue;
    const dir = join(root, name);
    const tmuxDir = join(dir, `tmux-${UID}`);
    if (existsSync(tmuxDir))
      for (const sock of readdirSync(tmuxDir)) Bun.spawnSync(["tmux", "-L", sock, "kill-server"], { env: tmuxEnv(dir), stdout: "ignore", stderr: "ignore", timeout: 5000 });
    rmSync(dir, { recursive: true, force: true });
    weg.push(dir);
  }
  const defaultDir = join(process.env.TMUX_TMPDIR || "/tmp", `tmux-${UID}`);
  if (legacy && root === ROOT && existsSync(defaultDir))
    for (const name of readdirSync(defaultDir)) {
      if (!legacy.test(name)) continue;
      const path = join(defaultDir, name);
      const r = Bun.spawnSync(["tmux", "-N", "-S", path, "list-sessions"], { env: tmuxEnv(null), stdout: "ignore", stderr: "pipe", timeout: 3000 });
      if (r.exitCode === 0 || !r.stderr.toString().includes("no server running")) continue;
      rmSync(path, { force: true });
      weg.push(path);
    }
  return weg;
}

/** `family`: lowercase letters and dashes, the prefix of the run's folder. `legacy`: the exact name pattern of the sockets this family's
 *  older fixture left in /tmp/tmux-<uid>. */
export function tmuxTestSocket(family: string, opts: { sock?: string; legacy?: RegExp } = {}): TmuxTestSocket {
  if (!/^[a-z][a-z-]*$/.test(family)) throw new Error(`tmux test family must be lowercase letters and dashes: ${family}`);
  sweepTmuxFamily(family, opts.legacy ?? null);
  const dir = mkdtempSync(join(ROOT, `ftx-${family}-${process.pid}-`));
  const sock = opts.sock ?? `${family}${process.pid}`;
  const env = tmuxEnv(dir);
  const run = (...args: string[]): TmuxRun => {
    const r = Bun.spawnSync(["tmux", "-L", sock, ...args], { env, stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
  };
  const start = (session: string, args: string[] = [], flags: string[] = []): void => {
    const r = run(...flags, "new-session", "-d", "-s", session, ...args);
    if (r.code !== 0) throw new Error(`tmux new-session failed for ${session} (exit ${r.code}): ${r.err.trim() || "(tmux wrote nothing to stderr)"}`);
  };
  return {
    sock, dir, env: { TMUX_TMPDIR: dir }, run, start,
    hold: () => start("fixture-hold", ["-c", dir, "sh", "-c", `while kill -0 ${process.pid} 2>/dev/null; do sleep 2; done`]),
    close: () => {
      run("kill-server");
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
