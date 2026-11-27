// THE PLANNED SECONDS PER SHARD OF ONE RUN (Mangel 147): what e2e/ctx.ts#shardPlan of the run's OWN tree
// puts on each of its n shards, with the run's scope (skip, mutants). The helper plans from that tree,
// not from the server's copy, so the weights are read at the run's commit. The tree's code runs in a
// child bun, never in this server (a fixture server has no e2e/ either, server/pruef-siegel.ts#69).
// Null when the tree has no e2e/ctx.ts, the child fails, or it does not answer within `timeoutMs`:
// the caller then says nothing rather than guess.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The child imports the tree's ctx.ts by a path in its env, never by a relative specifier in this text: e2e-stage.sh#_stage_closure
// and suite-modules.ts#stageClosure read every relative import specifier in this text as an import of THIS module and would look for server/ctx.ts.
const SCRIPT = `const { SHARD_UNITS, shardPlan } = await import(process.env.CTX_FILE);
const n = Number(process.env.N), skip = new Set(JSON.parse(process.env.SKIP ?? "[]")), mutants = process.env.MUTANTS === "1";
const plan = shardPlan(n, skip, mutants, process.env.UNIT_SUITE === "1"), load = Array.from({ length: n }, () => 0);
for (const u of SHARD_UNITS) { const k = plan.get(u.unit); if (k) load[k - 1] += u.seconds; }
console.log(JSON.stringify(load));`;

export async function plannedShardSeconds(repo: string, sha: string, n: number,
  scope: { skipUnits?: string[]; domMutants?: true; unitSuite?: true } | undefined, timeoutMs = 20_000): Promise<number[] | null> {
  if (!/^[0-9a-f]{40,64}$/.test(sha) || !Number.isInteger(n) || n < 1) return null;
  const shown = Bun.spawn(["git", "-C", repo, "show", `${sha}:e2e/ctx.ts`], { stdout: "pipe", stderr: "ignore" });
  const source = await new Response(shown.stdout).text();
  if (await shown.exited !== 0 || !source) return null;
  const dir = mkdtempSync(join(tmpdir(), "fleet-plan-gewicht-"));
  try {
    writeFileSync(join(dir, "ctx.ts"), source);
    writeFileSync(join(dir, "plan.ts"), SCRIPT);
    const child = Bun.spawn([process.execPath, "plan.ts"], { cwd: dir, stdout: "pipe", stderr: "ignore",
      env: { PATH: process.env.PATH ?? "", CTX_FILE: join(dir, "ctx.ts"), N: String(n), SKIP: JSON.stringify(scope?.skipUnits ?? []), MUTANTS: scope?.domMutants ? "1" : "0",
        UNIT_SUITE: scope?.unitSuite ? "1" : "0" } });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const out = await new Response(child.stdout).text();
    const code = await child.exited;
    clearTimeout(timer);
    if (code !== 0) return null;
    const load = JSON.parse(out) as unknown;
    return Array.isArray(load) && load.length === n && load.every((x) => typeof x === "number" && Number.isFinite(x)) ? load as number[] : null;
  } catch { return null; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
