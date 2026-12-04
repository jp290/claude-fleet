// THE OWNER'S KEY BEHIND A READ RULE (Strang DD): every Claude start line Fleet builds for a seat carries Claude Code's Read deny
// rules for fleet.json and the .env files in the state folder, in Fleet's checkout and in each of its worktrees (each gets a .env copy),
// and, beside Fleet's other text, the sentence that says what they hold; a slim start (own setup, no other text) keeps the rules and gets
// no text. The line is built by the real server module (slotCmd) under a throwaway state folder.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { REAL_SEAT_DENY, keyReadDeny, startAspects, type ClaudeStartRole } from "./session-start";
import { SCHLUESSEL_SATZ } from "./rechte";

const ROLES: ClaudeStartRole[] = ["lane", "main", "orchestrator", "generic"];
const ROOT = join(import.meta.dir, "..");
// the real path of a folder that may not exist yet (the checkout's .worktrees folder): its parent's real path
const real = (p: string): string => { try { return realpathSync(p); } catch { return join(real(dirname(p)), basename(p)); } };
const spellings = (p: string): string[] => [...new Set([p, real(p)])];

describe("the rule's form (code.claude.com/docs/en/permissions: `//path` is absolute, one slash anchors at the settings source)", () => {
  test("the state folder denies fleet.json and .env with their save and backup files; the checkout its .env; each worktree its copy; nothing twice", () => {
    expect(keyReadDeny({ stateDirs: ["/s", "/private/s", "/s"], envDirs: ["/c"], worktreeRoots: ["/c.worktrees"] })).toEqual([
      "Read(//s/fleet.json*)", "Read(//s/.env*)", "Read(//private/s/fleet.json*)", "Read(//private/s/.env*)", "Read(//c/.env*)",
      "Read(//c.worktrees/*/.env*)"]);
  });

  test("every role carries the rules, in bypass too; on a real-seat test instance they stand beside the three claude rules", () => {
    const keyPlaces = { stateDirs: ["/s"], envDirs: [], worktreeRoots: [] };
    const base = { handoverOn: false, fleetUrl: "", tmuxSocket: "", hub: null, keyPlaces };
    for (const role of ROLES) {
      expect(startAspects({ ...base, role }).settings.permissions?.deny).toEqual(["Read(//s/fleet.json*)", "Read(//s/.env*)"]);
      expect(startAspects({ ...base, role, noBypass: true }).settings.permissions?.deny)
        .toEqual(["Read(//s/fleet.json*)", "Read(//s/.env*)", ...REAL_SEAT_DENY]);
    }
  });
});

describe("the line a seat starts with (server.ts#slotCmd → agentCmd)", () => {
  test("each seat's --settings deny reading the key, by spelling and real path, the same for every seat; the brief names it beside Fleet's other text; a slim start keeps the rules without the sentence; a line without a seat carries none", async () => {
    const dir = mkdtempSync(join(tmpdir(), "schluessel-deny-")), out = join(dir, "out.json"), state = join(dir, "state");
    mkdirSync(state, { recursive: true });
    const script = `
      const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
      const R = await import(${JSON.stringify(join(import.meta.dir, "rechte.ts"))});
      const id = "11111111-2222-4333-8444-555555555555";
      const rechte = { stufe: "standard", an: ["lesen", "bearbeiten"], aus: ["loeschen"] };
      const line = (role, fleetRepo = true, r = null, mode = null, startDatei = null) => S.slotCmd(id, false, "claude-haiku-5-5", "low", true, false, [], role, false, null, r,
        null, null, null, false, startDatei, fleetRepo, mode);
      await Bun.write(process.env.LINE_OUT, JSON.stringify({ own: R.rechteSettings(rechte).permissions,
        lane: line("lane"), main: line("main"), orchestrator: line("orchestrator"), withRights: line("generic", true, rechte),
        ownSetup: line("generic", false), ownSetupRights: line("generic", false, rechte), ownSetupAuto: line("generic", false, null, "auto"),
        ownSetupStartFile: line("generic", false, null, null, "/fixture/start.md"),
        noRole: line(null) }));
    `;
    const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
      env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: join(dir, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1", FLEET_PORT: "8790",
        FLEET_SOCK: "fleetfixture", FLEET_STATE_DIR: state, FLEET_CMD: "claude", LINE_OUT: out } });
    const code = await Promise.race([proc.exited, Bun.sleep(60_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
    try {
      expect({ code, err: code === 0 ? "" : (await new Response(proc.stderr).text()).slice(-800) }).toEqual({ code: 0, err: "" });
      const { own, ...lines } = JSON.parse(readFileSync(out, "utf8")) as Record<string, string> & { own: { allow: string[]; deny: string[] } };
      const settings = (line: string): { permissions?: { allow?: string[]; deny?: string[] } } => {
        const m = /--settings '((?:[^']|'\\'')*)'/.exec(line);
        return JSON.parse((m?.[1] ?? "{}").replaceAll("'\\''", "'"));
      };
      const appended = (line: string): string => /--append-system-prompt '((?:[^']|'\\'')*)'/.exec(line)?.[1]?.replaceAll("'\\''", "'") ?? "";
      // the throwaway state folder lies under $TMPDIR, which on macOS is a symlink into /private: both spellings stand
      const key = [...spellings(state).flatMap((s) => [`Read(/${s}/fleet.json*)`, `Read(/${s}/.env*)`]),
        ...spellings(ROOT).map((c) => `Read(/${c}/.env*)`), ...spellings(`${ROOT}.worktrees`).map((w) => `Read(/${w}/*/.env*)`)];
      for (const seat of ["lane", "main", "orchestrator", "withRights", "ownSetup", "ownSetupRights", "ownSetupAuto", "ownSetupStartFile"]) {
        const deny = settings(lines[seat] ?? "").permissions?.deny ?? [];
        expect({ seat, missing: key.filter((r) => !deny.includes(r)) }).toEqual({ seat, missing: [] });
        // the slim start (own setup, nothing chosen) is Claude Code as you know it: the rules stand in its settings, no text of Fleet's
        // rides on its prompt (README „Slim start … without Fleet's additions“); a start Fleet adds text to carries the sentence beside it
        expect({ seat, sentence: appended(lines[seat] ?? "").includes(SCHLUESSEL_SATZ) }).toEqual({ seat, sentence: seat !== "ownSetup" });
      }
      expect(lines.ownSetup).not.toContain("--append-system-prompt");
      // a start file is Fleet's text too (--append-system-prompt-file): the sentence rides beside it
      expect(lines.ownSetupStartFile).toContain("--append-system-prompt-file '/fixture/start.md'");
      // a seat without rights carries exactly the key's rules
      expect(settings(lines.main ?? "").permissions?.deny).toEqual(key);
      // the seat's own rights stay whole beside them
      expect(own.deny.length).toBeGreaterThan(0);
      expect(settings(lines.withRights ?? "").permissions).toEqual({ allow: own.allow, deny: [...own.deny, ...key] });
      // a line Fleet builds without a seat role (the container adapter's inner line) keeps the line of before: no rule, no sentence
      expect(settings(lines.noRole ?? "").permissions).toBeUndefined();
      expect(lines.noRole).not.toContain("OWNER'S KEY");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 75_000);
});

describe("the worker lines that read a worktree (server.ts#CLAUDE_HARNESS.worker, fix round 1)", () => {
  test("merge/repair (MERGE_TOOLS) and clean review (REVIEW_TOOLS) deny the key's rules beside their Read(**); a text-only worker keeps its line", async () => {
    const dir = mkdtempSync(join(tmpdir(), "schluessel-worker-")), out = join(dir, "out.json"), state = join(dir, "state");
    mkdirSync(state, { recursive: true });
    const script = `
      const S = await import(${JSON.stringify(join(ROOT, "server.ts"))});
      const w = (tools) => S.CLAUDE_HARNESS.worker({ sessionId: "11111111-2222-4333-8444-555555555555", model: "claude-sonnet-5-5", effort: null, tools }).cmd;
      await Bun.write(process.env.LINE_OUT, JSON.stringify({ merge: w(S.MERGE_TOOLS), review: w(S.REVIEW_TOOLS), text: w(S.TEXT_ONLY_TOOLS),
        textTools: S.TEXT_ONLY_TOOLS }));
    `;
    const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", script], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
      env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: join(dir, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1", FLEET_PORT: "8790",
        FLEET_SOCK: "fleetfixture", FLEET_STATE_DIR: state, FLEET_CMD: "claude", LINE_OUT: out } });
    const code = await Promise.race([proc.exited, Bun.sleep(60_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
    try {
      expect({ code, err: code === 0 ? "" : (await new Response(proc.stderr).text()).slice(-800) }).toEqual({ code: 0, err: "" });
      const lines = JSON.parse(readFileSync(out, "utf8")) as Record<"merge" | "review" | "text" | "textTools", string>;
      // the deny rules the line hands to --disallowedTools, one single-quoted argument each
      const denied = (line: string): string[] => [...(line.split(" --disallowedTools ")[1] ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1] ?? "");
      const key = [...spellings(state).flatMap((s) => [`Read(/${s}/fleet.json*)`, `Read(/${s}/.env*)`]),
        ...spellings(ROOT).map((c) => `Read(/${c}/.env*)`), ...spellings(`${ROOT}.worktrees`).map((w) => `Read(/${w}/*/.env*)`)];
      for (const worker of ["merge", "review"] as const) {
        expect({ worker, readAll: lines[worker].includes('"Read(**)"'), denied: denied(lines[worker]) }).toEqual({ worker, readAll: true, denied: key });
        // the setting sources stay dropped: the rules ride on the command line, not in a settings file
        expect(lines[worker]).toContain('--setting-sources ""');
      }
      expect(lines.text).not.toContain("--disallowedTools");
      expect(lines.text.endsWith(lines.textTools)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 75_000);
});

describe("the sentence beside the rules stays short, since every Claude start carries it", () => {
  test("it is one sentence of at most 160 characters", () => {
    expect(SCHLUESSEL_SATZ.length).toBeLessThanOrEqual(160);
    expect(SCHLUESSEL_SATZ.replace(/\.$/, "")).not.toMatch(/[.!?]\s/);
  });
});
