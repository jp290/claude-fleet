import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configureTmuxWacht, nachNeuerSitzung, vorNeuerSitzung } from "./tmux-wacht";
// separate tmux socket per instance — lets a test instance (FLEET_SOCK=fleettest)
// run its own s1..sN sessions without touching the live fleet's
export const SOCK = process.env.FLEET_SOCK ?? "claudefleet";
// WHAT A PANE INHERITS. The tmux server takes the environment of the client that starts it, and every pane
// inherits that server's global environment. A client spawned with this server's own env handed each pane
// FLEET_TOKEN (the owner's pass of the instance) and every other FLEET_* it was started with (Mangel 135,
// measured 23.10. on a test instance: FLEET_CMD, FLEET_PORT, FLEET_REAL_SEAT_* and 17 more). None of them
// is the pane's: what a pane needs from Fleet, its spawn line exports itself (FLEET_SELF_*, server.ts#ensureSlot).
export const paneEnv = (env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !e[0].startsWith("FLEET_")));
const TMUX_ENV = paneEnv(process.env);
configureTmuxWacht({ sock: SOCK, env: TMUX_ENV });
export interface TmuxResult { out: string; err: string; code: number }
export async function tmux(...args: string[]): Promise<TmuxResult> {
  const p = Bun.spawn(["tmux", "-u", "-L", SOCK, ...args], { env: TMUX_ENV, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited,
  ]);
  return { out: out.trim(), err: err.trim(), code };
}

// A NEW-SESSION TRAVELS IN ONE MESSAGE (Mängel 449, audit 1ea331ea9): the tmux client hands its command to the server in one message
// of at most 16 KiB (MAX_IMSGSIZE, tmux client.c), and a longer one ends in "command too long" and exit 1 before any pane exists.
// Measured 4.12. on tmux 3.8: 16 364 bytes of new-session arguments (each with its NUL, "new-session" counted) start a pane, one
// more does not. A fenced pi seat names every path its fence opens twice, so its line grows with the folders it lives in: under a
// TMPDIR as long as the audit's unit suite (`run-…/tmp/fleet-e2e-unit-suite-<pid>`) the pi-zai child of
// server/branch-pi-zai-tuer.test.ts sent 16 577 bytes and answered 503, while pi-deepseek's 15 758 and the Claude child's started.
// The limit below stays 256 bytes under tmux's, so a line tmux takes still goes whole and only one it would refuse goes into a file.
export const TMUX_ZEILE_MAX = 16 * 1024 - 256;
/** What new-session -P prints and display-message shows for a pane: its id and its window's, which server.ts#parseTmuxTarget reads. */
export const PANE_TARGET_FORMAT = "#{pane_id}\t#{window_id}";
const sq = (v: string): string => `'${v.replaceAll("'", "'\\''")}'`;
/** THE PANE'S LINE FOR A NEW-SESSION: `kopf + rest` while all of new-session's arguments (`andere` and the line) fit tmux's one
 *  message. Otherwise `rest` goes into a 0600 file in `dir` (0700) that the line reads with `.` and that removes itself first, and
 *  `kopf` stays on the line: it is the self export by which server/tmux-wacht.ts and watchdog.sh know Fleet's own seats in the process
 *  table. `datei` names the file for its cleanup, or null when the line went whole. */
export function paneZeile(kopf: string, rest: string, andere: readonly string[], dir: string): { zeile: string; datei: string | null } {
  const zeile = kopf + rest;
  if (["new-session", ...andere, zeile].reduce((n, a) => n + Buffer.byteLength(a) + 1, 0) <= TMUX_ZEILE_MAX) return { zeile, datei: null };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const datei = join(dir, `zeile-${randomBytes(8).toString("hex")}.sh`);
  writeFileSync(datei, `rm -f ${sq(datei)}\n${rest}\n`, { mode: 0o600 });
  return { zeile: `${kopf}. ${sq(datei)}`, datei };
}

export interface TmuxNewSessionResult { out: string; err: string; code: number | null; timedOut: boolean; refused?: true; said?: string }

// WHY A NEW-SESSION FAILED, IN TMUX'S OWN WORDS, from a fixed list and never as raw text (Mängel 449). A failed open answered only
// "tmux new-session unavailable (exited 1)", and the one red test of two nights in a row carried nothing more. Its stderr stays out
// of the message on purpose (e2e/slots.ts, "a failing tmux new-session answers 503 'exited 1' and never its child output"): whatever
// prints there may echo the pane's line. So a whole stderr line counts only when it has the shape of one of tmux's own sentences
// (tmux 3.x, client.c, cmd-new-session.c, spawn.c), and what goes on is the sentence without its paths or names, with at most the system's
// error words (letters, spaces and hyphens, as in „Read-only file system“). Anything else, tmux's or not, says nothing, and so does an exit 1 tmux gives without a sentence.
const TMUX_SAETZE: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^server exited unexpectedly$/, () => "server exited unexpectedly"],
  [/^lost server$/, () => "lost server"],
  [/^no server running on \S+$/, () => "no server running"],
  [/^error connecting to \S+ \(([A-Za-z -]{1,60})\)$/, (m) => `error connecting (${m[1]})`],
  [/^duplicate session: \S+$/, () => "duplicate session"],
  [/^create window failed: fork failed: ([A-Za-z -]{1,60})$/, (m) => `create window failed: fork failed: ${m[1]}`],
  [/^create window failed: /, () => "create window failed"],
  [/^couldn't create directory \S+ \(([A-Za-z -]{1,60})\)$/, (m) => `couldn't create directory (${m[1]})`],
  [/^(protocol version mismatch|server version is too old for client)/, (m) => m[1]!],
];
export function tmuxSagt(err: string): string | null {
  for (const line of err.split("\n").map((l) => l.trim()))
    for (const [re, say] of TMUX_SAETZE) { const m = re.exec(line); if (m) return say(m); }
  return null;
}
export const tmuxNewSessionTimeout = (raw: string | undefined): number => {
  const parsed = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= 100 ? parsed : 15_000;
};
export const TMUX_NEW_SESSION_TIMEOUT_MS = tmuxNewSessionTimeout(process.env.FLEET_TMUX_NEW_SESSION_TIMEOUT_MS);
export const TMUX_NEW_SESSION_KILL_GRACE_MS = 500;

// Only process creation gets a wall-clock bound. A generic timeout on has-session, capture-pane or
// send-keys would turn an unknown observation/delivery into an ordinary negative result at dozens
// of unrelated call sites. new-session is different: open/kill wait on its per-slot promise, so an
// unbounded client process strands both lifecycle verbs. Kill only the exact Bun child we started:
// TERM first, KILL after a short grace, and never a name-pattern/process-tree sweep.
// THE ONE WAY A TMUX SERVER STARTS (server/tmux-wacht.ts): while the server that holds Fleet's panes lives, new-session runs with
// `-N` and can never unlink its socket; when that server lost its path and does not take it back, nothing is opened at all.
export async function tmuxNewSession(...args: string[]): Promise<TmuxNewSessionResult> {
  const gate = await vorNeuerSitzung();
  if ("refuse" in gate) return { out: "", err: gate.refuse, code: null, timedOut: false, refused: true };
  const r = await tmuxNewSessionRaw(gate.flags, args);
  if (gate.startsServer && r.code === 0) await nachNeuerSitzung();
  return r;
}
async function tmuxNewSessionRaw(flags: string[], args: string[]): Promise<TmuxNewSessionResult> {
  const p = Bun.spawn(["tmux", "-u", ...flags, "-L", SOCK, "new-session", ...args], { env: TMUX_ENV, stdout: "pipe", stderr: "pipe" });
  const outP = new Response(p.stdout).text().catch(() => "");
  const errP = new Response(p.stderr).text().catch(() => "");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"timeout">((resolveTimeout) => {
    timer = setTimeout(() => resolveTimeout("timeout"), TMUX_NEW_SESSION_TIMEOUT_MS);
  });
  const settled = await Promise.race([p.exited, deadline]);
  if (timer) clearTimeout(timer);
  let code: number | null = typeof settled === "number" ? settled : null;
  const timedOut = settled === "timeout";
  if (timedOut) {
    try { p.kill(); } catch { /* already exited */ }
    const term = await Promise.race([
      p.exited,
      Bun.sleep(TMUX_NEW_SESSION_KILL_GRACE_MS).then(() => "grace" as const),
    ]);
    if (term === "grace") {
      try { p.kill(9); } catch { /* already exited */ }
      const killed = await Promise.race([
        p.exited,
        Bun.sleep(TMUX_NEW_SESSION_KILL_GRACE_MS).then(() => null),
      ]);
      if (typeof killed === "number") code = killed;
    } else {
      code = term;
    }
  }
  const bounded = (value: Promise<string>): Promise<string> => timedOut
    ? Promise.race([value, Bun.sleep(TMUX_NEW_SESSION_KILL_GRACE_MS).then(() => "")])
    : value;
  const [out, err] = await Promise.all([bounded(outP), bounded(errP)]);
  const said = code !== 0 && !timedOut ? tmuxSagt(err) : null;
  return { out: out.trim(), err: err.trim(), code, timedOut, ...(said ? { said } : {}) };
}

export class TmuxNewSessionUnavailable extends Error {
  readonly availability = "unknown" as const;
}

export type TmuxPresence = "present" | "absent" | "unknown";
export interface TmuxSlotObservation { presence: TmuxPresence; root: string | null }
export interface TmuxSlotObservations {
  known: boolean;
  sessions: ReadonlyMap<string, string>;
  detail: string;
}
