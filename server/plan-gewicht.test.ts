// Die geplanten Sekunden je Shard kommen aus dem Baum des Laufs, so wie der Helfer ihn plant (Mangel 147).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SHARD_UNITS, shardPlan } from "../e2e/ctx";
import { plannedShardSeconds } from "./plan-gewicht";

const repo = mkdtempSync(join(tmpdir(), "plan-gewicht-test-"));
afterAll(() => rmSync(repo, { recursive: true, force: true }));
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
mkdirSync(join(repo, "e2e"));
writeFileSync(join(repo, "e2e", "ctx.ts"), readFileSync(resolve(import.meta.dir, "../e2e/ctx.ts")));
git("add", "."); git("commit", "-q", "-m", "ctx");
const sha = git("rev-parse", "HEAD");
const expected = (n: number, skip: Set<string>, mutants: boolean) => {
  const plan = shardPlan(n, skip, mutants), load = Array.from({ length: n }, () => 0);
  for (const u of SHARD_UNITS) { const k = plan.get(u.unit); if (k) load[k - 1]! += u.seconds; }
  return load;
};

describe("plannedShardSeconds", () => {
  test("der Nachtplan aus dem Baum: dieselben Sekunden je Shard wie shardPlan", async () => {
    expect(await plannedShardSeconds(repo, sha, 4, { domMutants: true })).toEqual(expected(4, new Set(), true));
    expect(await plannedShardSeconds(repo, sha, 3, { skipUnits: ["dom"] })).toEqual(expected(3, new Set(["dom"]), false));
  });
  test("ein Baum ohne e2e/ctx.ts, ein fremder Commit oder ein Kind, das hängt: null", async () => {
    git("rm", "-q", "e2e/ctx.ts"); git("commit", "-q", "-m", "ohne");
    expect(await plannedShardSeconds(repo, git("rev-parse", "HEAD"), 4, {})).toBeNull();
    expect(await plannedShardSeconds(repo, "0".repeat(40), 4, {})).toBeNull();
    expect(await plannedShardSeconds(repo, "nicht-hex", 4, {})).toBeNull();
    git("checkout", "-q", sha, "--", "e2e/ctx.ts");
    writeFileSync(join(repo, "e2e", "ctx.ts"), "await new Promise(() => setInterval(() => {}, 1000));\nexport const SHARD_UNITS = []; export const shardPlan = () => new Map();\n");
    git("add", "."); git("commit", "-q", "-m", "haengt");
    expect(await plannedShardSeconds(repo, git("rev-parse", "HEAD"), 2, {}, 1500)).toBeNull();
  });
});
