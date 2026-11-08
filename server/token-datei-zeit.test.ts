// The token file's timing (check of step 13 piece 1, ~/local-notes/grundlage/pruef-13: D1 and D2), at a real test instance with a
// tmux wrapper in front of the real one. No token is printed: failures name slots and counts.
// - D2: a new-session that times out in Fleet while tmux still starts the pane later: the late pane holds its own token.
// - D2b: the same, but the file is gone when the late pane starts: no agent starts without its token, the pane goes away, and the
//   next start of the seat holds its token, with `self_token_missing` in the audit trail the board shows.
// - F1: when the token never reaches the pane (a cause that persists), the heal stops after a few starts instead of every 2 s without
//   end, books it once and the board says so; a new open starts the seat again.
// - D1: a Fleet that stops between writing the file and the pane reading it and comes back at once keeps no token file.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, persisted } from "./branches-testkit";

const { TMP, BIN, SOCKETS, fixture, serve, cleanup } = branchTestkit();
afterAll(cleanup);
const PROBE = join(TMP, "probe");
mkdirSync(PROBE);
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nprintf '%s\\t%s\\n' "$FLEET_SELF_SLOT" "$FLEET_SELF_TOKEN" > '${PROBE}'/"$FLEET_SELF_SLOT-$$"\nexec sleep 600\n`, { mode: 0o755 });
const REAL_TMUX = Bun.which("tmux")!;
// the seat spawn is the one `new-session -P`. With TMP/late: the client hands the real call to a job that runs it 3 s later and hangs
// itself, so Fleet times it out (TMP/late-gone: the job removes the instance's token files first). With TMP/hold: it waits 8 s and fails.
// With TMP/gone: every seat spawn finds its token file removed (a cause that persists) and counts itself in TMP/spawns.
writeFileSync(join(BIN, "tmux"), `#!/bin/sh
for a in "$@"; do
  if [ "$a" = -P ] && [ -f '${TMP}/late' ]; then
    gone=$(cat '${TMP}/late'); rm -f '${TMP}/late'
    ( sleep 3; [ -n "$gone" ] && rm -f "$gone"/pane-env/self-*; exec '${REAL_TMUX}' "$@" >/dev/null 2>&1 ) </dev/null >/dev/null 2>&1 &
    exec sleep 30
  fi
  if [ "$a" = -P ] && [ -f '${TMP}/hold' ]; then sleep 8; exit 1; fi
  if [ "$a" = -P ] && [ -f '${TMP}/gone' ]; then echo x >> '${TMP}/spawns'; rm -f "$(cat '${TMP}/gone')"/pane-env/self-*; break; fi
done
exec '${REAL_TMUX}' "$@"
`, { mode: 0o755 });

const shells = (slot: number): string[] => readdirSync(PROBE).filter((n) => n.startsWith(`${slot}-`) || n.startsWith("-"))
  .map((n) => ({ n, at: statSync(join(PROBE, n)).mtimeMs })).sort((a, b) => a.at - b.at)
  .map(({ n }) => readFileSync(join(PROBE, n), "utf8").trim().split("\t")[1] ?? "");
const tokenOf = (f: ReturnType<typeof fixture>, slot: number): string =>
  (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken ?? "";
const sessions = (sock: string): string[] => Bun.spawnSync([REAL_TMUX, "-L", sock, "list-sessions", "-F", "#{session_name}"],
  { stdout: "pipe", stderr: "pipe", env: { ...process.env, TMUX_TMPDIR: SOCKETS } }).stdout.toString().trim().split("\n").filter(Boolean);
const selfFiles = (state: string): string[] => existsSync(join(state, "pane-env")) ? readdirSync(join(state, "pane-env")).filter((n) => n.startsWith("self-")) : [];
const until = async (ok: () => boolean, ms: number): Promise<boolean> => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) return false; await Bun.sleep(100); }
  return true;
};

test("D2: a pane tmux starts after Fleet's new-session timed out holds its own token", async () => {
  const f = fixture();
  const server = await serve(f, { FLEET_TMUX_NEW_SESSION_TIMEOUT_MS: "1000" });
  try {
    writeFileSync(join(TMP, "late"), "");
    const r = await server.call("/api/slots/5/open", { body: { cwd: f.repo, label: "late" } });
    expect(r.status).toBe(503);
    expect(await until(() => shells(5).length > 0, 10_000)).toBe(true);
    expect({ shells: shells(5).length, own: shells(5).filter((t) => t === tokenOf(f, 5)).length }).toEqual({ shells: 1, own: 1 });
  } finally { await server.stop(); }
}, 60_000);

test("D2b: when the file is gone before the late pane starts, no agent starts without its token, and the next start says so and holds it", async () => {
  const f = fixture();
  let server = await serve(f, { FLEET_TMUX_NEW_SESSION_TIMEOUT_MS: "1000" });
  try {
    writeFileSync(join(TMP, "late"), f.state);
    const r = await server.call("/api/slots/6/open", { body: { cwd: f.repo, label: "late-gone" } });
    expect(r.status).toBe(503);
    // the late pane started (its session came) and went away again, and no agent of it ever ran
    await Bun.sleep(4_500);
    expect(await until(() => !sessions(f.sock).includes("s6"), 5_000)).toBe(true);
    expect(shells(6)).toEqual([]);
    // Fleet's heal (every 2 s on the real start) builds the pane again
    await server.stop();
    server = await serve(f, { FLEET_NACHBAR_HEAL: "1" });
    expect(await until(() => shells(6).length > 0, 15_000)).toBe(true);
    expect(shells(6).map((t) => t === tokenOf(f, 6))).toEqual([true]);
    const audit = await server.call("/api/audit?limit=200");
    const rows = (audit.body.events as { event?: string; slot?: number }[]).filter((e) => e.event === "self_token_missing" && e.slot === 6);
    expect(rows.length).toBe(1);
  } finally { await server.stop(); }
}, 60_000);

test("D1: a Fleet that stops between writing a token file and the pane reading it, and comes back at once, keeps no token file", async () => {
  const f = fixture();
  let server = await serve(f);
  try {
    writeFileSync(join(TMP, "hold"), "");
    const pending = server.call("/api/slots/7/open", { body: { cwd: f.repo, label: "crash" } }).catch(() => null);
    expect(await until(() => selfFiles(f.state).length > 0, 15_000)).toBe(true);
    await server.stop();
    await pending;
    rmSync(join(TMP, "hold"));
    server = await serve(f);
    expect(selfFiles(f.state)).toEqual([]);
  } finally {
    rmSync(join(TMP, "hold"), { force: true });
    await server.stop();
  }
}, 60_000);

test("F1: a token that never reaches the pane stops the heal after a few starts, once in the audit trail and on the board, until a new open", async () => {
  const f = fixture();
  const server = await serve(f, { FLEET_NACHBAR_HEAL: "1" });
  const spawns = (): number => existsSync(join(TMP, "spawns")) ? readFileSync(join(TMP, "spawns"), "utf8").trim().split("\n").filter(Boolean).length : 0;
  const row = async (): Promise<{ selfTokenStopped?: unknown } | undefined> =>
    ((await server.call("/api/sessions")).body.slots as { id: number; selfTokenStopped?: unknown }[]).find((x) => x.id === 8);
  try {
    writeFileSync(join(TMP, "gone"), f.state);
    await server.call("/api/slots/8/open", { body: { cwd: f.repo, label: "gone" } });
    // the heal ticks every 2 s: without a limit this would be about a dozen starts by now
    await Bun.sleep(24_000);
    const stoppedAt = spawns();
    expect(stoppedAt).toBeGreaterThanOrEqual(2);
    expect(stoppedAt).toBeLessThanOrEqual(6);
    expect(shells(8)).toEqual([]);
    await Bun.sleep(6_000);
    expect(spawns()).toBe(stoppedAt);
    const events = ((await server.call("/api/audit?limit=500")).body.events as { event?: string; slot?: number }[]).filter((e) => e.slot === 8);
    expect(events.filter((e) => e.event === "self_token_stopped").length).toBe(1);
    expect(events.filter((e) => e.event === "self_token_missing").length).toBe(stoppedAt - 1);
    expect((await row())?.selfTokenStopped).toBeTruthy();
    // the cause is gone and the person opens the seat again: it starts with its own token, and the board says nothing more
    rmSync(join(TMP, "gone"));
    expect((await server.call("/api/slots/8/kill", { body: {} })).status).toBe(200);
    expect((await server.call("/api/slots/8/open", { body: { cwd: f.repo, label: "back" } })).status).toBe(200);
    expect(await until(() => shells(8).length > 0, 15_000)).toBe(true);
    expect(shells(8).map((t) => t === tokenOf(f, 8))).toEqual([true]);
    expect((await row())?.selfTokenStopped).toBeUndefined();
  } finally {
    rmSync(join(TMP, "gone"), { force: true });
    await server.stop();
  }
}, 90_000);
