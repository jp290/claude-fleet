// Mangel 54: the board's "Checks" block showed nothing while hand runs ran. A hand run leaves a marker while its Mac
// half runs (ci/band-run.sh); this reads them, and the second half runs that Mac half against a stand-in ssh.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handRunsIn } from "./handlaeufe";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string): string => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };

describe("handRunsIn: the running hand runs of a repo, from their markers", () => {
  test("a marker of a live process is a run on its band; a dead one, a broken one and a stray file are none", () => {
    const common = tmp("hand-runs-");
    mkdirSync(join(common, "hand-runs"));
    writeFileSync(join(common, "hand-runs", "4242.json"), JSON.stringify({ pid: 4242, band: 6, name: "k9-dom", sha: "a".repeat(40), branch: "branch/x", at: 1_000_000 }));
    writeFileSync(join(common, "hand-runs", "4343.json"), JSON.stringify({ pid: 4343, band: 5, name: "gone", branch: "branch/y", at: 1 }));
    writeFileSync(join(common, "hand-runs", "4444.json"), "{not json");
    writeFileSync(join(common, "hand-runs", "notes.txt"), "x");
    const rows = handRunsIn(common, "claude-fleet", "workhorse", (pid) => pid === 4242);
    expect(rows).toEqual([{ kind: "hand run", repo: "claude-fleet", branch: "branch/x", at: 1_000_000, where: "workhorse", what: "k9-dom · band 6" }]);
  });
  // Checker's look at report 3, X4: a mark left by a SIGKILL, a crash or a reboot names a pid that a later process can
  // carry; read by its pid alone it showed "running" for ever. The process must have been there when the mark was written.
  test("a mark whose pid now belongs to a process started after it is no run, and it is removed, as a dead one is", () => {
    const common = tmp("hand-reused-");
    mkdirSync(join(common, "hand-runs"));
    const at = Date.now() - 30 * 86_400_000;
    writeFileSync(join(common, "hand-runs", "5151.json"), JSON.stringify({ pid: 5151, band: 5, name: "dom-nacht", branch: "b", at }));
    writeFileSync(join(common, "hand-runs", "5252.json"), JSON.stringify({ pid: 5252, band: 6, name: "echt", branch: "b", at }));
    writeFileSync(join(common, "hand-runs", "5353.json"), JSON.stringify({ pid: 5353, band: 7, name: "tot", branch: "b", at }));
    const started = (pid: number) => pid === 5151 ? Date.now() - 60_000 : pid === 5252 ? at - 2_000 : null;
    const rows = handRunsIn(common, "r", "helper", (pid) => pid !== 5353, started);
    expect(rows.map((r) => r.what)).toEqual(["echt · band 6"]);
    expect(readdirSync(join(common, "hand-runs")).sort()).toEqual(["5252.json"]);
  });
  test("a repo without the folder has no hand run", () => {
    expect(handRunsIn(tmp("hand-none-"), "r")).toEqual([]);
  });
});

describe("ci/band-run.sh leaves the marker while it runs and takes it away after", () => {
  test("during the ssh call the marker names pid, band, run name, sha and branch; after it, it is gone", () => {
    const repo = tmp("band-mark-");
    const g = (...a: string[]): string => {
      const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
      if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString().trim();
    };
    g("init", "-q", "-b", "branch/mark");
    writeFileSync(join(repo, "a.txt"), "1\n");
    g("add", "-A");
    g("commit", "-q", "-m", "x");
    const sha = g("rev-parse", "HEAD");
    const bin = tmp("band-mark-bin-");
    const seen = join(bin, "seen.json");
    // the stand-in ssh: the push is refused, the commit "is there", and the helper call copies the marker it finds
    writeFileSync(join(bin, "ssh"), `#!/bin/sh\ncase "$*" in\n  *git-receive-pack*) exit 1 ;;\n`
      + `  *--on-helper*) cat "${repo}/.git/hand-runs/"*.json > "${seen}"; exit 0 ;;\n  *) exit 0 ;;\nesac\n`);
    chmodSync(join(bin, "ssh"), 0o755);
    const r = Bun.spawnSync(["sh", join(import.meta.dir, "..", "ci", "band-run.sh"), sha, "6", "mark-test", "units=core"],
      { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MERGE_CHECK_HOST: "user@helper" } });
    expect(r.exitCode).toBe(0);
    const m = JSON.parse(readFileSync(seen, "utf8")) as Record<string, unknown>;
    expect(m).toMatchObject({ band: 6, name: "mark-test", sha, branch: "branch/mark" });
    expect(typeof m.pid).toBe("number");
    expect(typeof m.at === "number" && Math.abs((m.at as number) - Date.now()) < 120_000).toBe(true);
    expect(existsSync(join(repo, ".git", "hand-runs")) ? readdirSync(join(repo, ".git", "hand-runs")) : []).toEqual([]);
  });
  // Checker's look at report 3, X2: with `ssh …; exit $?` the TERM trap waited for ssh, so a caller's `kill <pid>`
  // got no end for the whole run (stub ssh of 40 s: alive 39 s). The Mac half must end at once, its ssh and mark with it.
  test("a TERM to the Mac half while its helper half runs ends it at once, with its ssh and without its mark", async () => {
    const repo = tmp("band-term-");
    const g = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
    g("init", "-q", "-b", "branch/term"); writeFileSync(join(repo, "a.txt"), "1\n"); g("add", "-A"); g("commit", "-q", "-m", "x");
    const sha = g("rev-parse", "HEAD");
    const bin = tmp("band-term-bin-"), pidFile = join(bin, "ssh.pid");
    writeFileSync(join(bin, "ssh"), `#!/bin/sh\ncase "$*" in\n  *git-receive-pack*) exit 1 ;;\n`
      + `  *--on-helper*) echo $$ > "${pidFile}"; cat > /dev/null; exec sleep 40 ;;\n  *) exit 0 ;;\nesac\n`);
    chmodSync(join(bin, "ssh"), 0o755);
    const p = Bun.spawn(["sh", join(import.meta.dir, "..", "ci", "band-run.sh"), sha, "6", "term-test", "units=core"],
      { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, MERGE_CHECK_HOST: "user@helper" }, stdout: "ignore", stderr: "ignore" });
    for (let i = 0; i < 100 && !existsSync(pidFile); i++) await Bun.sleep(50);
    expect(existsSync(pidFile)).toBe(true);
    const sshPid = Number(readFileSync(pidFile, "utf8"));
    const t = Date.now();
    p.kill("SIGTERM");
    await Promise.race([p.exited, Bun.sleep(5_000)]);
    const gone = Date.now() - t;
    let sshAlive = true;
    for (let i = 0; i < 40 && sshAlive; i++) { try { process.kill(sshPid, 0); await Bun.sleep(50); } catch { sshAlive = false; } }
    if (sshAlive) process.kill(sshPid, "SIGKILL");
    p.kill("SIGKILL");
    expect(gone).toBeLessThan(3_000);
    expect(sshAlive).toBe(false);
    expect(readdirSync(join(repo, ".git", "hand-runs"))).toEqual([]);
  }, 20_000);
});
