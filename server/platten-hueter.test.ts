// The disk keepers of step 11's second cut (server/platten-hueter.ts), each against a fixture that
// holds what the rule removes and what it must leave: notebooks, live seats, a standing instance or
// worktree, a held clone, the last publishing run. Only fixture folders are ever read or written.
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeClones, goneWorktreeTranscripts, liveSeatsFromState, liveSeatsOf, openPathsUnder, plattenHueterTick, PUBLISHING_LAST_RUN, PUBLISHING_OLD_RUNS,
  publishingOldRuns, recordedCwds, slugOf, testInstanceTranscripts } from "./platten-hueter";

const dirs: string[] = [];
const scratch = (name: string): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), `${name}-`))); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const DAY = 24 * 3600_000;
const NOW = Date.now();
const live0 = liveSeatsOf([]);

// A transcript folder as Claude Code writes it: <uuid>.jsonl with the cwd in its rows, a session
// folder, and a notebook.
function transcriptFolder(projects: string, cwd: string, o: { id?: string; memory?: boolean; noCwd?: boolean } = {}): string {
  const folder = join(projects, slugOf(cwd));
  mkdirSync(folder, { recursive: true });
  const id = o.id ?? "11111111-2222-3333-4444-555555555555";
  writeFileSync(join(folder, `${id}.jsonl`), o.noCwd
    ? `${JSON.stringify({ type: "summary", summary: "x" })}\n`
    : `${JSON.stringify({ type: "user", cwd, sessionId: id, message: "hallo" })}\n`);
  mkdirSync(join(folder, id, "subagents"), { recursive: true });
  writeFileSync(join(folder, id, "subagents", "a.jsonl"), "{}\n");
  if (o.memory !== false) { mkdirSync(join(folder, "memory")); writeFileSync(join(folder, "memory", "MEMORY.md"), "- notiz\n"); }
  return folder;
}
function age(p: string, ms: number): void {
  const t = new Date(NOW - ms);
  for (const e of readdirSync(p)) {
    const q = join(p, e);
    if (statSync(q).isDirectory()) age(q, ms); else utimesSync(q, t, t);
  }
  utimesSync(p, t, t);
}
const logRows = (log: string): { path: string; kind: string; bytes: number | null; reason: string; who: string }[] =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

describe("rule 1: the transcripts of a test instance go with the instance", () => {
  test("a gone instance's folder loses its transcripts and keeps its notebook; a standing one stays; one log line", () => {
    const projects = scratch("ph-proj"), root = scratch("ph-ti"), log = join(scratch("ph-log"), "reap.jsonl");
    mkdirSync(join(root, "fleet-testinstanz-pruef8"));                     // standing
    const gone = transcriptFolder(projects, join(root, "fleet-testinstanz-pruef8m", "home", "c2"));
    const goneNoNotes = transcriptFolder(projects, join(root, "fleet-testinstanz-weg"), { memory: false });
    const standing = transcriptFolder(projects, join(root, "fleet-testinstanz-pruef8", "home", "a"));
    const unknown = transcriptFolder(projects, join(root, "fleet-testinstanz-ohne"), { noCwd: true });
    const outside = transcriptFolder(projects, "/Users/someone/fleet-testinstanz-x");

    const dry = testInstanceTranscripts({ projectsDir: projects, tiRoot: root, dry: true, log });
    expect(dry.removed.map((r) => r.path).sort()).toEqual([gone, goneNoNotes].sort());
    expect(existsSync(join(gone, "11111111-2222-3333-4444-555555555555.jsonl"))).toBe(true);
    expect(existsSync(log)).toBe(false);

    const run = testInstanceTranscripts({ projectsDir: projects, tiRoot: root, dry: false, log });
    expect(run.removed.length).toBe(2);
    expect(readdirSync(gone)).toEqual(["memory"]);
    expect(readFileSync(join(gone, "memory", "MEMORY.md"), "utf8")).toBe("- notiz\n");
    expect(existsSync(goneNoNotes)).toBe(false);
    expect(readdirSync(standing).length).toBe(3);
    expect(readdirSync(unknown).length).toBe(3);
    expect(readdirSync(outside).length).toBe(3);
    const rows = logRows(log);
    expect(rows.map((r) => r.path).sort()).toEqual([gone, goneNoNotes].sort());
    expect(rows.every((r) => r.kind === "transcript-testinstanz" && r.who === "fleet" && (r.bytes ?? 0) > 0)).toBe(true);

    // a second pass finds nothing: a folder left with only its notebook is not looked at again
    expect(testInstanceTranscripts({ projectsDir: projects, tiRoot: root, dry: false, log }).removed.length).toBe(0);
  });

  test("a linked folder is never followed: the target's files stay, and the run goes on to the next folder", () => {
    const projects = scratch("ph-proj"), root = scratch("ph-ti"), elsewhere = scratch("ph-else");
    const cwd = join(root, "fleet-testinstanz-weg", "home", "a");
    writeFileSync(join(elsewhere, "a.jsonl"), `${JSON.stringify({ cwd })}\n`);
    writeFileSync(join(elsewhere, "other-file.txt"), "fremd");
    symlinkSync(elsewhere, join(projects, slugOf(cwd)));
    const real = transcriptFolder(projects, join(root, "fleet-testinstanz-weg", "home", "b"));
    const run = testInstanceTranscripts({ projectsDir: projects, tiRoot: root, dry: false, log: null });
    expect(readdirSync(elsewhere).sort()).toEqual(["a.jsonl", "other-file.txt"]);
    expect(run.removed.map((r) => r.path)).toEqual([real]);
  });

  test("a live seat's folder stays even when its instance is gone", () => {
    const projects = scratch("ph-proj"), root = scratch("ph-ti");
    const cwd = join(root, "fleet-testinstanz-weg", "home", "s");
    const folder = transcriptFolder(projects, cwd);
    const run = testInstanceTranscripts({ projectsDir: projects, tiRoot: root, dry: false, log: null, live: liveSeatsOf([{ cwd }]) });
    expect(run.removed.length).toBe(0);
    expect(readdirSync(folder).length).toBe(3);
  });
});

describe("rule 2: a gone worktree's transcripts go after 30 untouched days", () => {
  test("gone and old goes, notebooks kept; gone and recent, standing, outside a worktree, live: stay", () => {
    const projects = scratch("ph-proj"), base = scratch("ph-wt"), log = join(scratch("ph-log"), "reap.jsonl");
    mkdirSync(join(base, "repo.worktrees", "steht", "sub"), { recursive: true });
    const old = transcriptFolder(projects, join(base, "repo.worktrees", "weg-alt"));
    mkdirSync(join(old, "notizbuecher", "branch-x"), { recursive: true });
    writeFileSync(join(old, "notizbuecher", "branch-x", "MEMORY.md"), "- n\n");
    age(old, 31 * DAY);
    const recent = transcriptFolder(projects, join(base, "repo.worktrees", "weg-neu"));
    age(recent, 29 * DAY);
    const standing = transcriptFolder(projects, join(base, "repo.worktrees", "steht", "sub"));
    age(standing, 90 * DAY);
    const plain = transcriptFolder(projects, join(base, "kein-worktree"));
    age(plain, 90 * DAY);
    const liveBySlug = transcriptFolder(projects, join(base, "repo.worktrees", "weg-live"));
    age(liveBySlug, 90 * DAY);
    const liveById = transcriptFolder(projects, join(base, "repo.worktrees", "weg-id"), { id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" });
    age(liveById, 90 * DAY);
    const live = liveSeatsOf([{ cwd: join(base, "repo.worktrees", "weg-live") }, { cwd: "/x", sessionId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }]);

    const run = goneWorktreeTranscripts({ projectsDir: projects, now: NOW, dry: false, log, live });
    expect(run.removed.map((r) => r.path)).toEqual([old]);
    expect(readdirSync(old).sort()).toEqual(["memory", "notizbuecher"]);
    expect(readFileSync(join(old, "notizbuecher", "branch-x", "MEMORY.md"), "utf8")).toBe("- n\n");
    for (const f of [recent, standing, plain, liveBySlug, liveById]) expect(readdirSync(f).length).toBeGreaterThanOrEqual(3);
    expect(run.kept.map((k) => k.path).sort()).toEqual([recent, liveBySlug, liveById].sort());
    expect(logRows(log).map((r) => [r.path, r.kind])).toEqual([[old, "transcript-worktree"]]);
  });

  test("a folder where one session's worktree still stands stays", () => {
    const projects = scratch("ph-proj"), base = scratch("ph-wt");
    mkdirSync(join(base, "r.worktrees", "a"), { recursive: true });
    const folder = transcriptFolder(projects, join(base, "r.worktrees", "b"));
    // a second session in the same folder recorded a standing worktree (a lossy slug can join them)
    writeFileSync(join(folder, "99999999-2222-3333-4444-555555555555.jsonl"), `${JSON.stringify({ cwd: join(base, "r.worktrees", "a") })}\n`);
    age(folder, 60 * DAY);
    expect(recordedCwds(folder)?.length).toBe(2);
    expect(goneWorktreeTranscripts({ projectsDir: projects, now: NOW, dry: false, log: null, live: live0 }).removed.length).toBe(0);
  });

  test("without the list of live seats it refuses and touches nothing", () => {
    const projects = scratch("ph-proj"), base = scratch("ph-wt");
    const folder = transcriptFolder(projects, join(base, "r.worktrees", "weg"));
    age(folder, 60 * DAY);
    const run = goneWorktreeTranscripts({ projectsDir: projects, now: NOW, dry: false, log: null, live: null });
    expect(run.refused).toContain("live seats");
    expect(readdirSync(folder).length).toBe(3);
  });
});

describe("rule 3: Chrome's leftover clones older than two days that nothing holds", () => {
  function clone(root: string, name: string, ageMs: number): string {
    const c = join(root, name);
    mkdirSync(join(c, "Google Chrome.app.bundle", "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(c, "Google Chrome.app.bundle", "Contents", "MacOS", "Google Chrome"), "bin");
    age(c, ageMs);
    return c;
  }
  test("old and unheld goes; young, held and foreign entries stay", () => {
    const root = scratch("ph-chrome"), log = join(scratch("ph-log"), "reap.jsonl");
    const old = clone(root, "code_sign_clone.AAAAAA", 3 * DAY);
    const young = clone(root, "code_sign_clone.BBBBBB", 1 * DAY);
    const held = clone(root, "code_sign_clone.CCCCCC", 9 * DAY);
    const foreign = clone(root, "something-else", 9 * DAY);
    const open = [join(held, "Google Chrome.app.bundle", "Contents", "MacOS", "Google Chrome")];
    const run = chromeClones({ root, now: NOW, open, dry: false, log });
    expect(run.removed.map((r) => r.path)).toEqual([old]);
    expect(existsSync(old)).toBe(false);
    for (const k of [young, held, foreign]) expect(existsSync(k)).toBe(true);
    // the clones share their blocks: a per-clone size would be a claim, so the row carries none
    expect(logRows(log).map((r) => [r.kind, r.bytes])).toEqual([["chrome-clone", null]]);
  });
  test("when open files cannot be read, nothing goes", () => {
    const root = scratch("ph-chrome");
    const old = clone(root, "code_sign_clone.AAAAAA", 9 * DAY);
    expect(chromeClones({ root, now: NOW, open: null, dry: false, log: null }).refused).toContain("lsof");
    expect(existsSync(old)).toBe(true);
  });
  test("openPathsUnder reads lsof's name lines under the root and says null on failure", () => {
    const root = scratch("ph-chrome");
    const out = `p1\nn${root}/code_sign_clone.X/a\nn/elsewhere/b\np2\nn${root}x/c\n`;
    expect(openPathsUnder(root, () => ({ status: 0, stdout: out }))).toEqual([`${root}/code_sign_clone.X/a`]);
    expect(openPathsUnder(root, () => ({ status: 1, stdout: out }))).toBeNull();
  });
});

describe("rule 4: only the last complete publishing run stays", () => {
  test("the named older runs and attempts go; the last run, files and other folders stay", () => {
    const dir = scratch("ph-pub"), log = join(scratch("ph-log"), "reap.jsonl");
    for (const n of [...PUBLISHING_OLD_RUNS, ...PUBLISHING_LAST_RUN, "werkzeug", "normal", "readme", "anderes-projekt"]) {
      mkdirSync(join(dir, n, "sub"), { recursive: true });
      writeFileSync(join(dir, n, "sub", "f"), n);
    }
    for (const f of ["lauf-7.log", "lauf-9.log", "pruefsitz-brief.md", "lauf7-auftrag.txt", "namen.json.vor-lauf-9"]) writeFileSync(join(dir, f), f);
    const run = publishingOldRuns({ dir, dry: false, log });
    expect(run.removed.length).toBe(PUBLISHING_OLD_RUNS.length);
    expect(readdirSync(dir).sort()).toEqual([...PUBLISHING_LAST_RUN, "werkzeug", "normal", "readme", "anderes-projekt",
      "lauf-7.log", "lauf-9.log", "pruefsitz-brief.md", "lauf7-auftrag.txt", "namen.json.vor-lauf-9"].sort());
    expect(logRows(log).length).toBe(PUBLISHING_OLD_RUNS.length);
  });
  test("when the last run is not all there, nothing goes", () => {
    const dir = scratch("ph-pub");
    mkdirSync(join(dir, "lauf-9"));
    mkdirSync(join(dir, "lauf-10"));
    expect(publishingOldRuns({ dir, dry: false, log: null }).refused).toContain("quelle-957");
    expect(existsSync(join(dir, "lauf-9"))).toBe(true);
  });
});

describe("the live seats a run by hand reads", () => {
  test("fleet.json's slots and ended lines give cwd and session id; an unreadable file gives none", () => {
    const d = scratch("ph-state");
    writeFileSync(join(d, "fleet.json"), JSON.stringify({
      slots: { "1": { cwd: "/a/b.worktrees/x", sessionId: "s-1", selfToken: "geheim" }, "2": { cwd: null, sessionId: null } },
      endeteLinien: [{ linie: "l", cwd: "/c/d.worktrees/y", sessionId: "s-2" }],
    }));
    const live = liveSeatsFromState(join(d, "fleet.json"));
    expect(live && [...live.slugs].sort()).toEqual([slugOf("/a/b.worktrees/x"), slugOf("/c/d.worktrees/y")].sort());
    expect(live && [...live.sessionIds].sort()).toEqual(["s-1", "s-2"]);
    expect(liveSeatsFromState(join(d, "missing.json"))).toBeNull();
    writeFileSync(join(d, "bad.json"), "{");
    expect(liveSeatsFromState(join(d, "bad.json"))).toBeNull();
  });
});

describe("where the server's tick is armed", () => {
  test("the production socket on macOS, whatever FLEET_INSTANCE names; never a test server, never off by config", () => {
    const prod = { sock: "claudefleet", platform: "darwin" };
    expect(plattenHueterTick({ ...prod, env: { FLEET_INSTANCE: "mac" } })).toBe(6 * 3600_000);
    expect(plattenHueterTick({ ...prod, env: { FLEET_PLATTEN_HUETER_MS: "60000" } })).toBe(60_000);
    expect(plattenHueterTick({ ...prod, env: { FLEET_PLATTEN_HUETER_MS: "0" } })).toBe(0);
    expect(plattenHueterTick({ ...prod, env: { FLEET_PLATTEN_HUETER_MS: "off" } })).toBe(0);
    expect(plattenHueterTick({ ...prod, env: { FLEET_SELF_SEAT_ROOT: "/x" } })).toBe(0);
    expect(plattenHueterTick({ sock: "fleettest123", platform: "darwin", env: {} })).toBe(0);
    expect(plattenHueterTick({ sock: "claudefleet", platform: "linux", env: { FLEET_INSTANCE: "workhorse" } })).toBe(0);
  });
});

describe("the server's tick: rules 2 and 3 in a child, the live slots on stdin", () => {
  test("a slot's cwd keeps its folder, a gone worktree's old folder goes, an old clone goes", () => {
    const projects = scratch("ph-proj"), base = scratch("ph-wt"), root = scratch("ph-chrome"), log = join(scratch("ph-log"), "reap.jsonl");
    const gone = transcriptFolder(projects, join(base, "r.worktrees", "weg"));
    age(gone, 60 * DAY);
    const seatCwd = join(base, "r.worktrees", "sitz");
    const seat = transcriptFolder(projects, seatCwd);
    age(seat, 60 * DAY);
    const c = join(root, "code_sign_clone.ZZZZZZ");
    mkdirSync(join(c, "x"), { recursive: true });
    age(c, 5 * DAY);
    const r = spawnSync(process.execPath, [join(import.meta.dir, "platten-hueter.ts"), "tick", "--log", log], {
      encoding: "utf8", input: JSON.stringify([{ cwd: seatCwd, sessionId: null }]),
      env: { ...process.env, FLEET_CLAUDE_PROJECTS_DIR: projects, FLEET_CHROME_CLONE_ROOT: root },
    });
    expect(r.status).toBe(0);
    expect(readdirSync(gone)).toEqual(["memory"]);
    expect(readdirSync(seat).length).toBe(3);
    expect(existsSync(c)).toBe(false);
    expect(logRows(log).map((x) => x.kind).sort()).toEqual(["chrome-clone", "transcript-worktree"]);
    expect(r.stdout).toContain(`removed ${gone}`);
  });
});
