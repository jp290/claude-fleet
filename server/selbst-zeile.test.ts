// server/selbst-zeile.ts: the seat's line carries no token, its shell gets it from a 0600 file that the line deletes, and a seat is
// still recognised by its line in both forms (since step 13 by the token's fingerprint; before it by the token itself).
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seatMark, seatOfLine, selfExport, sweepSelfFiles, takeMissing, TOKEN_MISS_LIMIT, tokenMissStep, tokenStoppedAt, type TokenMiss } from "./selbst-zeile";

const dir = mkdtempSync(join(tmpdir(), "selbst-zeile-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const TOKEN = "0123456789abcdef0123456789abcdef", STEWARD = "fedcba9876543210fedcba9876543210";

test("the line holds no token; the shell that runs it holds both, and the file is gone afterwards", () => {
  const env = join(dir, "pane-env");
  const w = selfExport({ dir: env, slot: 7, openedAt: 123, token: TOKEN, url: "http://127.0.0.1:1", lane: true, stewardToken: STEWARD });
  expect(w.line).not.toContain(TOKEN);
  expect(w.line).not.toContain(STEWARD);
  expect(statSync(w.file).mode & 0o777).toBe(0o600);
  expect(statSync(env).mode & 0o777).toBe(0o700);
  const r = Bun.spawnSync(["/bin/sh", "-c", `${w.line}printf '%s|%s|%s|%s|%s|%s' "$FLEET_SELF_TOKEN" "$FLEET_SELF_SLOT" "$FLEET_SELF_URL" "$FLEET_SELF_LANE" "$FLEET_STEWARD_TOKEN" "$FLEET_SELF_MARK"`],
    { stdout: "pipe", env: { PATH: "/usr/bin:/bin" } });
  expect(r.stdout.toString()).toBe(`${TOKEN}|7|http://127.0.0.1:1|1|${STEWARD}|${seatMark(TOKEN)}`);
  expect(existsSync(w.file)).toBe(false);
});

test("a seat without lane or steward exports neither, and two spawns of one occupant get two files", () => {
  const env = join(dir, "pane-env-2");
  const a = selfExport({ dir: env, slot: 1, openedAt: 5, token: TOKEN, url: "u", lane: false, stewardToken: null });
  const b = selfExport({ dir: env, slot: 1, openedAt: 5, token: TOKEN, url: "u", lane: false, stewardToken: null });
  expect(a.file).not.toBe(b.file);
  expect(a.line).not.toContain("FLEET_SELF_LANE");
  const r = Bun.spawnSync(["/bin/sh", "-c", `${a.line}printf '%s' "\${FLEET_STEWARD_TOKEN-unset}"`], { stdout: "pipe", env: { PATH: "/usr/bin:/bin" } });
  expect(r.stdout.toString()).toBe("unset");
});

test("a seat's line names its slot and the token's fingerprint, in the new form and the form before step 13", () => {
  const w = selfExport({ dir: join(dir, "pane-env-3"), slot: 12, openedAt: 1, token: TOKEN, url: "u", lane: false, stewardToken: null });
  const shellLine = `/bin/zsh -c ${w.line}claude --session-id x`;
  expect(seatOfLine(shellLine)).toEqual({ slot: "12", mark: seatMark(TOKEN) });
  expect(seatOfLine(`zsh -c export FLEET_SELF_TOKEN='${TOKEN}'; export FLEET_SELF_SLOT='12'; claude`)).toEqual({ slot: "12", mark: seatMark(TOKEN) });
  // a bare slot or a session name is no seat, and another token's fingerprint is another seat
  expect(seatOfLine("zsh -c export FLEET_SELF_SLOT='12'; claude")).toBeNull();
  expect(seatMark(STEWARD)).not.toBe(seatMark(TOKEN));
  expect(seatMark(TOKEN)).toMatch(/^[0-9a-f]{24}$/);
});

test("the sweep takes token files older than its bound and leaves younger ones and other files", () => {
  const env = join(dir, "pane-env-4");
  const old = selfExport({ dir: env, slot: 2, openedAt: 1, token: TOKEN, url: "u", lane: false, stewardToken: null });
  const young = selfExport({ dir: env, slot: 3, openedAt: 1, token: TOKEN, url: "u", lane: false, stewardToken: null });
  writeFileSync(join(env, "2-1.env"), "export X=1\n"); // a login-env file of server/login-umgebung.ts is not this sweep's
  const past = (Date.now() - 120_000) / 1000;
  utimesSync(old.file, past, past);
  utimesSync(join(env, "2-1.env"), past, past);
  expect(sweepSelfFiles(env, 60_000)).toBe(1);
  expect(readdirSync(env).sort()).toEqual(["2-1.env", young.file.split("/").at(-1)!].sort());
  expect(sweepSelfFiles(join(dir, "missing"), 60_000)).toBe(0);
});

test("a pane whose file is gone starts no agent: it leaves a marker and exits, even with a token in the environment it inherited", () => {
  const env = join(dir, "pane-env-5");
  const w = selfExport({ dir: env, slot: 4, openedAt: 9, token: TOKEN, url: "u", lane: false, stewardToken: null });
  rmSync(w.file);
  const r = Bun.spawnSync(["/bin/sh", "-c", `${w.line}echo agent-started`], { stdout: "pipe", stderr: "pipe",
    env: { PATH: "/usr/bin:/bin", FLEET_SELF_TOKEN: "inherited-from-the-tmux-server" } });
  expect(r.exitCode).toBe(1);
  expect(r.stdout.toString()).toBe("");
  expect(r.stderr.toString()).toContain("without its self token");
  expect(takeMissing(env, 4, 9)).toBe(true);
  expect(takeMissing(env, 4, 9)).toBe(false); // the marker goes with the answer
  expect(takeMissing(env, 4, 10)).toBe(false); // another occupant of the slot has none
  // zsh, the shell of every pane here, does the same
  if (existsSync("/bin/zsh")) {
    const z = selfExport({ dir: env, slot: 4, openedAt: 11, token: TOKEN, url: "u", lane: false, stewardToken: null });
    rmSync(z.file);
    const rz = Bun.spawnSync(["/bin/zsh", "-c", `${z.line}echo agent-started`], { stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin" } });
    expect([rz.exitCode, rz.stdout.toString()]).toEqual([1, ""]);
    expect(takeMissing(env, 4, 11)).toBe(true);
  }
});

test("the boot sweep (age 0) takes every token file, however young", () => {
  const env = join(dir, "pane-env-6");
  selfExport({ dir: env, slot: 1, openedAt: 1, token: TOKEN, url: "u", lane: false, stewardToken: null });
  selfExport({ dir: env, slot: 2, openedAt: 1, token: TOKEN, url: "u", lane: false, stewardToken: null });
  expect(sweepSelfFiles(env, 0)).toBe(2);
  expect(readdirSync(env)).toEqual([]);
});

test("starts without the token stop at the limit in a row; a start with it, or a new occupant, counts from zero", () => {
  const m = new Map<number, TokenMiss>();
  const steps = Array.from({ length: TOKEN_MISS_LIMIT + 1 }, () => tokenMissStep(m, 3, 100, true, 7));
  expect(steps).toEqual([...Array(TOKEN_MISS_LIMIT - 1).fill("missing"), "stop", "stop"]);
  expect(tokenStoppedAt(m, 3, 100)).toBe(7);
  expect(tokenStoppedAt(m, 3, 200)).toBeNull(); // a new open is a new occupant
  expect(tokenMissStep(m, 3, 200, true)).toBe("missing");
  // a miss, then a start that came with its token: the next miss is the first one again
  const n = new Map<number, TokenMiss>();
  for (let i = 0; i < TOKEN_MISS_LIMIT - 1; i++) tokenMissStep(n, 1, 5, true);
  expect(tokenMissStep(n, 1, 5, false)).toBe("start");
  expect(tokenMissStep(n, 1, 5, true)).toBe("missing");
  expect(tokenStoppedAt(n, 1, 5)).toBeNull();
});
