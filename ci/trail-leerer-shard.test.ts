// A SHARD THE PLAN LEAVES WITHOUT A UNIT is not a defect (e2e/trail.ts#run, fleet-e2e.ts). The three trail
// checks that read the rows of earlier checks used to fail on it by construction (three audits red on
// "the run wrote a durable per-check trail", "phases … sum to msSincePrev", "phases is not vacuous").
// Each case runs trail.run in a fresh process, because the harness keeps its results and its trail file
// per process: the empty shard is green and prints none of the three, a shard that ran a check and has
// no trail file (or an empty one) is still red.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const ROOT = join(import.meta.dir, "..");
const THREE = ["the run wrote a durable per-check trail", "that sum to its msSincePrev", "phases is not vacuous"];

// `ranChecks` checks run before trail.run, like the units of a shard that ran; trailDir "" is no trail at all.
async function drive(opts: { emptyShard?: string; ranChecks: number; trailDir: string; wipeTrail?: boolean }): Promise<{ out: string; fails: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), "trail-leerer-shard-"));
  dirs.push(dir);
  const script = `
    import { check, results, failures } from ${JSON.stringify(join(ROOT, "e2e/harness.ts"))};
    import * as trail from ${JSON.stringify(join(ROOT, "e2e/trail.ts"))};
    import { trailFile } from ${JSON.stringify(join(ROOT, "e2e/trail-emit.ts"))};
    import { writeFileSync } from "node:fs";
    for (let i = 0; i < ${opts.ranChecks}; i++) check("unit check " + i, true);
    ${opts.wipeTrail ? 'if (trailFile) writeFileSync(trailFile, "");' : ""}
    await trail.run(${opts.emptyShard ? `{ emptyShard: ${JSON.stringify(opts.emptyShard)} }` : ""});
    console.log(results.join("\\n"));
    console.log("FAILURES=" + failures());
  `;
  const file = join(dir, "drive.ts");
  writeFileSync(file, script);
  const p = Bun.spawn(["bun", file], {
    cwd: ROOT, stdout: "pipe", stderr: "pipe",
    env: { ...process.env, FLEET_PORT: "19999", FLEET_SOCK: "trail-leerer-test", FLEET_E2E_TRAIL_DIR: opts.trailDir === "scratch" ? join(dir, "trail") : opts.trailDir },
  });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  await p.exited;
  return { out, fails: out.split("\n").filter((l) => l.startsWith("FAIL ")) };
}

describe("trail.run: a shard without units", () => {
  test("an empty shard is green and does not print the three row-reading checks", async () => {
    const r = await drive({ emptyShard: "3/4", ranChecks: 0, trailDir: "scratch" });
    expect(r.fails).toEqual([]);
    expect(r.out).toContain("FAILURES=0");
    for (const name of THREE) expect(r.out).not.toContain(name);
  }, 60_000);

  // (the third check needs booked http time to go red, which this bare process has none of — the real
  // shard's base fixture posts to the server, so there all three failed)
  test("the same run without the empty-shard mark is red on the two row-reading checks", async () => {
    const r = await drive({ ranChecks: 0, trailDir: "scratch" });
    expect(r.fails.length).toBe(2);
    for (const name of THREE.slice(0, 2)) expect(r.fails.some((l) => l.includes(name))).toBe(true);
  }, 60_000);

  test("a shard that ran checks but has no trail file is still red", async () => {
    const r = await drive({ ranChecks: 3, trailDir: "" });
    expect(r.fails.some((l) => l.includes("the run wrote a durable per-check trail"))).toBe(true);
    expect(r.out).not.toContain("FAILURES=0");
  }, 60_000);

  test("a shard that ran checks but whose trail file was emptied is still red", async () => {
    const r = await drive({ ranChecks: 3, trailDir: "scratch", wipeTrail: true });
    expect(r.fails.some((l) => l.includes("the run wrote a durable per-check trail"))).toBe(true);
    expect(r.fails.some((l) => l.includes("that sum to its msSincePrev"))).toBe(true);
  }, 60_000);
});
