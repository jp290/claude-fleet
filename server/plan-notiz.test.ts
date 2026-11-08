// DER PLAN, DER NICHT IN DAS LIMIT PASST, STEHT AM LAUF, BEVOR EIN SHARD VERFÄLLT (Mangel 147, Orchestratorin 7.11.).
// Kein Server: server.ts#notePlanOverLimit wird aus dem Quelltext gehoben und mit Attrappen für die Geräte, das Audit und
// das Speichern ausgeführt; die Gewichte liest es echt aus dem Baum eines Wegwerf-Repos (server/plan-gewicht.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { planOverLimitNote } from "./audit-nacht";
import { plannedShardSeconds } from "./plan-gewicht";

const source = readFileSync(resolve(import.meta.dir, "../server.ts"), "utf8");
const from = source.indexOf("async function notePlanOverLimit("), to = source.indexOf("\nfunction shardedAuditRowOf(", from);
if (from < 0 || to < 0) throw new Error("notePlanOverLimit fehlt in server.ts");
const js = new Bun.Transpiler({ loader: "ts" }).transformSync(source.slice(from, to));
type Run = { repo: string; main: string; mainSha: string; n: number; scope?: { skipUnits?: string[]; domMutants?: true }; planNote?: string | null };
const make = new Function("helperDevices", "auditShardRuns", "audit", "saveState", "helperDeviceName", "plannedShardSeconds", "planOverLimitNote", "basename",
  `${js}\nreturn notePlanOverLimit;`);

const repo = mkdtempSync(join(tmpdir(), "plan-notiz-test-"));
afterAll(() => rmSync(repo, { recursive: true, force: true }));
const git = (...a: string[]) => { const r = Bun.spawnSync(["git", "-C", repo, ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t");
mkdirSync(join(repo, "e2e"));
writeFileSync(join(repo, "e2e", "ctx.ts"), readFileSync(resolve(import.meta.dir, "../e2e/ctx.ts")));
git("add", "."); git("commit", "-q", "-m", "ctx");
const sha = git("rev-parse", "HEAD");

const rig = (limit: number | undefined) => {
  const runs = new Map<string, Run>(), lines: string[] = [];
  let saved = 0;
  const devices = new Map([["w", { suiteTimeoutSec: limit }]]);
  const note = make(devices, runs, (_e: string, _s: unknown, d: string) => lines.push(d), () => saved++, () => "workhorse",
    plannedShardSeconds, planOverLimitNote, basename) as (run: Run, deviceId: string) => Promise<void>;
  const run: Run = { repo, main: "main", mainSha: sha, n: 4, scope: { domMutants: true }, planNote: null };
  runs.set(repo, run);
  return { note, run, runs, lines, saved: () => saved };
};

describe("notePlanOverLimit", () => {
  test("ein Limit, das der Plan überschreitet: der Satz steht am Lauf, einmal im Audit, und der Lauf wird gespeichert", async () => {
    const r = rig(600);
    await r.note(r.run, "w");
    expect(r.run.planNote).toStartWith("planned over the limit: shard 1/4 ");
    expect(r.run.planNote).toContain("workhorse ends a suite after 600 s");
    expect(r.lines).toEqual([`${basename(repo)} main@${sha.slice(0, 8)} on 4 shards: ${r.run.planNote}`]);
    expect(r.saved()).toBe(1);
  });
  test("ein Plan, der passt, ein Gerät ohne Limit, ein Lauf, der schon ersetzt ist: kein Satz", async () => {
    const passt = rig(7 * 24 * 3600); await passt.note(passt.run, "w");
    const ohne = rig(undefined); await ohne.note(ohne.run, "w");
    const weg = rig(600); weg.runs.set(repo, { ...weg.run }); await weg.note(weg.run, "w");
    for (const r of [passt, ohne, weg]) { expect(r.run.planNote).toBeNull(); expect(r.lines).toEqual([]); }
  });
});
