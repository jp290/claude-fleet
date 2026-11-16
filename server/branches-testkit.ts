// Neuaufbau K5: was die Routen-Tests der Branches teilen (server/branches-routes.test.ts,
// server/branches-charge.test.ts). Jedes `life` ist ein Leben des Servers in einem eigenen Prozess
// (server/branches.drive.ts): Zustand laden, Boot-Umschlüsselung, Anfragen; zwei Leben nacheinander
// sind ein Neustart. Ein Kit je Testdatei, mit eigenem Temp-Ordner, den `cleanup` wieder nimmt.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { lebt } from "./eltern-wache";

export interface Answer { status: number; body: Record<string, unknown> }
export interface Fixture { repo: string; state: string; token: string; sock: string; suiteLock: string }
export type BranchRow = { branch: string; name: string; text: string; rev: number; path: string | null; head: string;
  session: { slot: number; openedAt: number } | null;
  seen: { head: string; via: string } | null; distance: { ahead: number; behind: number } | null;
  lands: { sha: string; tip: string; subject: string; points: string[]; passt: boolean; zusage?: boolean; checked: boolean; form?: string }[]; landForm: string;
  chargeBase: string | null; chargeCommits: number | null; check: { state: string; at: number | null; why: string | null } | null };
// how long one server life may take; FLEET_TESTKIT_LIFE_MS stretches it on a machine under heavy load (a life killed at the deadline exits 137,
// which says nothing about the code), and the bun timeouts that multiply it stretch with it
export const LIFE_DEADLINE_MS = Math.max(30_000, Number(process.env.FLEET_TESTKIT_LIFE_MS ?? 0) | 0);
const DRIVE = join(import.meta.dir, "branches.drive.ts");
const SERVE = join(import.meta.dir, "nachbar.drive.ts");

export function sh(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}
export function commitIn(path: string, file: string, subject: string): string {
  writeFileSync(join(path, file), `${subject}\n`);
  sh(path, "add", file);
  sh(path, "commit", "-q", "-m", subject);
  return sh(path, "rev-parse", "HEAD");
}
function freePort(): number {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port;
  probe.stop(true);
  if (port === undefined) throw new Error("kein freier Port");
  return port;
}
export const post = (path: string, body: unknown, token?: string | null) => ({ method: "POST", path, body, ...(token === undefined ? {} : { token }) });
export const get = (path: string) => ({ method: "GET", path });
export function rowsOf(a: Answer, repo: string): { branches: BranchRow[]; others: { branch: string; path: string | null }[] } {
  const repos = (a.body as { repos?: { repo: string; branches: BranchRow[]; others: { branch: string; path: string | null }[] }[] }).repos ?? [];
  const r = repos.find((x) => x.repo === repo);
  if (!r) throw new Error(`Repo ${repo} fehlt in GET /api/branches: ${JSON.stringify(a.body).slice(0, 300)}`);
  return r;
}
export const persisted = (f: Fixture): Record<string, unknown> =>
  JSON.parse(readFileSync(join(f.state, "fleet.json"), "utf8")) as Record<string, unknown>;

// Ein Testlauf, den eine Zeitgrenze mit SIGKILL beendet, kommt nie zu `cleanup`; seine tmux-Server halten je Fixture
// rund 22 Prozesse, bis der Mac am Prozess-Limit steht (23.10.: 46 Server, 1328 von 1333, der Neustart nach dem
// Deploy scheiterte). Darum trägt der Socket-Ordner die pid des Laufs, und jedes neue Kit räumt die Ordner toter Läufe.
const SOCKET_ROOT = "/tmp";
const SOCKET_PREFIX = "fbr-";
export function raeumeToteLaeufe(root = SOCKET_ROOT): string[] {
  const weg: string[] = [];
  for (const name of readdirSync(root)) {
    const m = /^fbr-(\d+)-/.exec(name);
    if (!m || lebt(Number(m[1]))) continue;
    const dir = join(root, name);
    const tmuxDir = join(dir, `tmux-${process.getuid?.() ?? 0}`);
    if (existsSync(tmuxDir))
      for (const sock of readdirSync(tmuxDir)) Bun.spawnSync(["tmux", "-L", sock, "kill-server"], { env: { ...process.env, TMUX_TMPDIR: dir } });
    rmSync(dir, { recursive: true, force: true });
    weg.push(dir);
  }
  return weg;
}

export function branchTestkit() {
  const TMP = realpathSync(mkdtempSync(join(tmpdir(), "fleet-branches-")));
  // Eine Pane startet hier nie einen Agenten: `claude` ist ein Ersatz in TMP/bin, der nur wartet, und
  // PATH enthält das echte nicht. Der Befehlsname muss `claude` sein, denn nur dann hält der Server die
  // Session-Id fest (server.ts#IS_CLAUDE, pinsSession), die „Fortsetzen“ braucht. Transkripte liegen
  // im Temp-Ordner, tmux-Sockets in einem kurzen eigenen (ein Unix-Socket-Pfad hat höchstens 104 Zeichen).
  const PROJECTS = join(TMP, "claude-projects");
  // A HOME OF ITS OWN for every server this kit starts: Fleet writes a folder's trust into $HOME/.claude.json before a seat starts
  // (server/claude-vertrauen.ts), and under the caller's HOME every fixture seat left its entry in the owner's real file (pruefung.md, point 4).
  // The file is there, so the trust path runs as it does live; the guard ci/claude-json-unberuehrt.ts turns a run red that writes the caller's.
  const KIT_HOME = join(TMP, "home");
  mkdirSync(KIT_HOME);
  writeFileSync(join(KIT_HOME, ".claude.json"), JSON.stringify({ projects: {} }, null, 2), { mode: 0o600 });
  const BIN = join(TMP, "bin");
  mkdirSync(BIN);
  // A PANE THAT CARRIES THE STEWARD TOKEN leaves its seat's mark (FLEET_SELF_MARK, the token's fingerprint) here, never the value: since
  // step 13 the token reaches the shell through a file (server/selbst-zeile.ts), so only the shell knows it, and Fleet hands a pane no
  // other FLEET_ variable from its own environment (server/tmux.ts#paneEnv). Counted by ohne-owner-token.test.ts#stewardPanes.
  const STEWARD_MARKS = join(TMP, "steward-marks");
  mkdirSync(STEWARD_MARKS);
  writeFileSync(join(BIN, "claude"), "#!/bin/sh\n"
    + `[ -n "\${FLEET_STEWARD_TOKEN-}" ] && [ -n "\${FLEET_SELF_MARK-}" ] && : > '${STEWARD_MARKS}/'"$FLEET_SELF_MARK"\n`
    + "exec sleep 600\n", { mode: 0o755 });
  const TOOLS = ["git", "tmux"].map((tool) => Bun.which(tool)).map((found) => (found ? dirname(found) : null));
  const PANE_PATH = [BIN, ...new Set(TOOLS.filter((d): d is string => d !== null)), "/usr/bin", "/bin"].join(":");
  if (Bun.which("claude", { PATH: PANE_PATH }) !== join(BIN, "claude")) throw new Error(`PATH der Panes fände ein echtes claude: ${PANE_PATH}`);
  raeumeToteLaeufe();
  const SOCKETS = mkdtempSync(join(SOCKET_ROOT, `${SOCKET_PREFIX}${process.pid}-`));
  const sockets: string[] = [];
  let fixtures = 0;
  // ein Repo mit einem Commit auf main, ein leeres Zustandsverzeichnis, ein Owner-Token
  function fixture(): Fixture {
    const dir = join(TMP, `f${++fixtures}`);
    const repo = join(dir, "repo"), state = join(dir, "state");
    mkdirSync(repo, { recursive: true });
    mkdirSync(state);
    sh(repo, "init", "-q", "-b", "main");
    writeFileSync(join(repo, "README"), "fixture\n");
    sh(repo, "add", "README");
    sh(repo, "commit", "-q", "-m", "start");
    const sock = `fb${process.pid % 1000}x${fixtures}`;
    sockets.push(sock);
    // Die Suite-Sperre gehört der Fixture, wie die übrigen Pfade: sonst nimmt dieser Server die Sperre des
    // GANZEN Rechners, und ein Audit, das dort läuft, macht den Test rot — für einen Grund, der nicht seiner ist.
    return { repo, state, token: `owner-${process.pid}-${fixtures}`, sock, suiteLock: join(state, "suite-lock") };
  }
  // `extra`: Umgebung nur für dieses Leben, etwa ein Tier-2-Audit-Befehl (FLEET_POSTLAND_AUDIT_CMD)
  let lives = 0;
  async function life(f: Fixture, steps: unknown[], extra: Record<string, string> = {}): Promise<Answer[]> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env))
      if (value !== undefined && !key.startsWith("FLEET_") && key !== "CLAUDE_CONFIG_DIR") env[key] = value;
    // the steps go as a file: Linux caps one argv string at 128 KiB (MAX_ARG_STRLEN), and a shared agent with its packs is larger (E2BIG on the workhorse)
    const stepsFile = join(f.state, `steps-${++lives}.json`);
    writeFileSync(stepsFile, JSON.stringify(steps));
    const proc = Bun.spawn([process.execPath, DRIVE, `@${stepsFile}`], { cwd: f.state, stdout: "pipe", stderr: "pipe",
      env: { ...env, FLEET_HOST: "127.0.0.1", FLEET_PORT: String(freePort()), FLEET_SOCK: f.sock, TMUX_TMPDIR: SOCKETS, FLEET_CMD: "claude", HOME: KIT_HOME,
        PATH: PANE_PATH, FLEET_CLAUDE_PROJECTS_DIR: PROJECTS, FLEET_STATE_DIR: f.state, FLEET_TOKEN: f.token, FLEET_DISPATCH_REPO: f.repo,
        FLEET_SUITE_LOCK: f.suiteLock,
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra } });
    const deadline = setTimeout(() => proc.kill("SIGKILL"), LIFE_DEADLINE_MS);
    const code = await proc.exited;
    clearTimeout(deadline);
    const stdout = await new Response(proc.stdout).text();
    if (code !== 0) throw new Error(`Leben endete mit ${code}: ${(await new Response(proc.stderr).text()).slice(-2000)}`);
    return JSON.parse(stdout.trim().split("\n").at(-1) ?? "[]") as Answer[];
  }
  // Ein Server, der auf einem Port lauscht und lebt, bis `stop` ihn beendet (server/nachbar.drive.ts): zwei davon sind zwei Fleets,
  // die einander über HTTP erreichen. `log` ist alles, was er auf stdout und stderr schrieb.
  const served: { stop: () => Promise<void>; kill: () => void }[] = [];
  async function serve(f: Fixture, extra: Record<string, string> = {}): Promise<{ port: number; url: string; log: () => string; stop: () => Promise<void>;
    call: (path: string, init?: { method?: string; body?: unknown; owner?: boolean; self?: string; headers?: Record<string, string> }) => Promise<Answer> }> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env))
      if (value !== undefined && !key.startsWith("FLEET_") && key !== "CLAUDE_CONFIG_DIR") env[key] = value;
    const port = freePort();
    const proc = Bun.spawn([process.execPath, SERVE], { cwd: f.state, stdout: "pipe", stderr: "pipe",
      env: { ...env, FLEET_HOST: "127.0.0.1", FLEET_PORT: String(port), FLEET_SOCK: f.sock, TMUX_TMPDIR: SOCKETS, FLEET_CMD: "claude", HOME: KIT_HOME,
        PATH: PANE_PATH, FLEET_CLAUDE_PROJECTS_DIR: PROJECTS, FLEET_STATE_DIR: f.state, FLEET_TOKEN: f.token, FLEET_DISPATCH_REPO: f.repo,
        FLEET_SUITE_LOCK: f.suiteLock, FLEET_BINDUNG_DIR: join(f.state, "bindung"), FLEET_POSTFACH_FENSTER_SEC: "0",
        FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500", FLEET_NACHBAR_ELTERN: String(process.pid),
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra } });
    let out = "", err = "";
    const pump = async (stream: ReadableStream<Uint8Array>, into: (t: string) => void) => {
      const reader = stream.getReader();
      for (;;) { const r = await reader.read(); if (r.done) return; into(new TextDecoder().decode(r.value)); }
    };
    void pump(proc.stdout, (t) => { out += t; });
    void pump(proc.stderr, (t) => { err += t; });
    const deadline = Date.now() + LIFE_DEADLINE_MS;
    while (!out.includes("bereit")) {
      if (proc.exitCode !== null || Date.now() > deadline) { proc.kill("SIGKILL"); throw new Error(`Server kam nicht hoch: ${err.slice(-1500)}`); }
      await Bun.sleep(50);
    }
    const stop = async () => { proc.kill("SIGTERM"); await Promise.race([proc.exited, Bun.sleep(3000)]); proc.kill("SIGKILL"); };
    served.push({ stop, kill: () => proc.kill("SIGKILL") });
    const url = `http://127.0.0.1:${port}`;
    const call = async (path: string, init: { method?: string; body?: unknown; owner?: boolean; self?: string; headers?: Record<string, string> } = {}) => {
      const res = await fetch(`${url}${path}`, { method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: { ...(init.owner === false || init.self ? {} : { authorization: `Bearer ${f.token}` }), ...(init.self ? { "x-fleet-self-token": init.self } : {}),
          ...(init.body === undefined ? {} : { "content-type": "application/json" }), ...init.headers },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
      return { status: res.status, body: await res.json().catch(() => ({})) as Record<string, unknown> };
    };
    return { port, url, log: () => out + err, stop, call };
  }
  // JEDER Server, und zwar jetzt (Mangel 183a): `void cleanupServers()` schickte nur dem ersten sein SIGTERM, bevor `cleanup` zurückkam,
  // die übrigen starben erst mit der Elternwache (server/eltern-wache.ts) nach dem Testlauf, und ein Server, der beim Beenden seinen
  // Zustand sicherte, schrieb ihn in den eben gelöschten Ordner zurück (gesehen 07.11.: fleet-branches-*/f2/state mit fleet.json).
  // SIGKILL, weil hier niemand mehr den Zustand liest; ein Test, der ein geordnetes Ende braucht, ruft `stop` selbst.
  function cleanup(): void {
    for (const x of served) x.kill();
    for (const sock of sockets) Bun.spawnSync(["tmux", "-L", sock, "kill-server"], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
    rmSync(TMP, { recursive: true, force: true });
    rmSync(SOCKETS, { recursive: true, force: true });
  }
  return { TMP, PROJECTS, BIN, SOCKETS, KIT_HOME, STEWARD_MARKS, fixture, life, serve, cleanup };
}
