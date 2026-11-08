// THE CHECKS THE BOARD'S "CHECKS" BLOCK DID NOT SEE (Mangel 54). The owner, 13.10.: „[Zitat entfernt]“
//  — four runs were active and the block was empty, because it drew only what the suite meter knew
// (gate reports, offers, helper claims, the post-land audit). Two kinds bypassed all of that:
//   · a merge check (ci/merge-check.ts, started through the branch door: server.ts#branchCheckRuns);
//   · a hand band run (ci/band-run.sh), which talks to the helper over ssh and never to Fleet.
// A hand run now leaves a marker in its repo's git common dir while its Mac half runs
// (`hand-runs/<pid>.json`, written by ci/band-run.sh, removed on its exit), and this module reads them. A marker
// whose process is gone (killed with SIGKILL, so its trap never ran) is no run: it is skipped, never shown, and removed.
// So is a marker whose pid now belongs to a process that started after the marker was written: pids are reused, and
// read by its pid alone such a marker showed "running" for ever (checker 7.11., X4).

import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import type { CheckRunRow } from "../src/protocol";

export const HAND_RUNS_DIR = "hand-runs";
const HAND_RUNS_MAX = 20;

export function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}
// When the process with this pid started (epoch ms), from `ps -o etime=` ("[[dd-]hh:]mm:ss"); null when ps can't say.
export function processStartedAt(pid: number, now = Date.now()): number | null {
  const r = Bun.spawnSync(["ps", "-o", "etime=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" }, stderr: "ignore" });
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(r.stdout.toString());
  if (r.exitCode !== 0 || !m) return null;
  const s = Number(m[1] ?? 0) * 86_400 + Number(m[2] ?? 0) * 3_600 + Number(m[3]) * 60 + Number(m[4]);
  return now - s * 1000;
}
// the shell writes its marker a moment after it started; `etime` has whole seconds
const START_SLACK_MS = 5_000;

// The running hand runs under `<commonDir>/hand-runs/`. `repo` is the name the row carries, `helper` the machine they
// run on (the board draws its glyph when the name is one of its devices).
export function handRunsIn(commonDir: string, repo: string, helper = "helper", alive: (pid: number) => boolean = processAlive,
  startedAt: (pid: number) => number | null = processStartedAt): CheckRunRow[] {
  let names: string[];
  try { names = readdirSync(`${commonDir}/${HAND_RUNS_DIR}`).filter((n) => /^\d+\.json$/.test(n)); } catch { return []; }
  const rows: CheckRunRow[] = [];
  for (const n of names) {
    if (rows.length >= HAND_RUNS_MAX) break;
    const file = `${commonDir}/${HAND_RUNS_DIR}/${n}`;
    try {
      const m = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      const pid = Number(m.pid), at = Number(m.at), band = Number(m.band);
      if (!Number.isInteger(pid) || pid <= 1 || !Number.isFinite(at)) continue;
      // a dead pid, or one a later process carries (ps can't say: trust the live pid): no run, and the marker goes,
      // so stale ones never crowd out live ones
      const since = alive(pid) ? startedAt(pid) : null;
      const stale = !alive(pid) || (since !== null && since > at + START_SLACK_MS);
      if (stale) { try { unlinkSync(file); } catch { /* gone */ } continue; }
      const branch = typeof m.branch === "string" && m.branch ? m.branch.slice(0, 200) : "(no branch)";
      const name = typeof m.name === "string" ? m.name.slice(0, 32) : "";
      rows.push({ kind: "hand run", repo, branch, at, where: helper,
        what: Number.isInteger(band) ? `${name} · band ${band}` : name });
    } catch { /* a broken marker is no run */ }
  }
  return rows;
}
