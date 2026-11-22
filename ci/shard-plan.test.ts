// Der Schnitt der Suite in Shards, wie der Nachtlauf ihn fährt (Mangel 147): Die Mutanten der dom-Unit
// liegen nicht mehr als eine Unit auf einem Shard, der jede Nacht am 60-min-Claim verfiel, sondern
// als Scheiben auf allen. Jeder andere Lauf schneidet wie vorher.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOM_MUTANT_SLICES, mutantSlice, SHARD_UNITS, shardPlan, unitsOfRun } from "../e2e/ctx";
import { planOverLimitNote } from "../server/audit-nacht";

const slices = SHARD_UNITS.filter((u) => u.mutantsOf === "dom").map((u) => u.unit);
const weight = new Map(SHARD_UNITS.map((u) => [u.unit, u.seconds]));
// die Units, die der Merge-Check in s1–s3 auslässt (ci/merge-check-run.sh BIG_UNITS)
const BIG = new Set(["core", "core-tasks", "programs", "lanes", "watch", "dom"]);

describe("der Nachtlauf verteilt die dom-Mutanten", () => {
  test("die Mutanten stehen als Scheiben im Plan des Mutanten-Modus", () => {
    expect(DOM_MUTANT_SLICES).toBeGreaterThan(1);
    for (const n of [3, 4, 5]) {
      const plan = shardPlan(n, undefined, true);
      for (const s of slices) expect(plan.has(s)).toBe(true);
    }
  });

  test("kein Shard trägt mehr als die Hälfte von dom samt Mutanten", () => {
    const family = ["dom", ...slices];
    const total = family.reduce((a, u) => a + weight.get(u)!, 0);
    for (const n of [3, 4, 5]) {
      const plan = shardPlan(n, undefined, true);
      const perShard = new Map<number, number>();
      for (const u of family) perShard.set(plan.get(u)!, (perShard.get(plan.get(u)!) ?? 0) + weight.get(u)!);
      expect(Math.max(...perShard.values())).toBeLessThanOrEqual(total / 2);
    }
  });

  // 4.11.: die Gewichte vom 24.10. legten Scheibe 3 und 4 auf Shard 4, der verfiel; die drei anderen liefen durch.
  test("bei so vielen Shards wie Scheiben liegt jede Scheibe auf ihrem eigenen Shard", () => {
    const plan = shardPlan(DOM_MUTANT_SLICES, undefined, true);
    expect(new Set(slices.map((s) => plan.get(s))).size).toBe(DOM_MUTANT_SLICES);
  });

  // Prüfung Bericht 3, X3: die Gewichte gehen in den Satz des Planers (575cb37ce). Mit den 2 760 s von vor 0bfb7eae5
  // sagte er jede Nacht „no split into 4 fits“ an einem Helfer mit dem Standardlimit 3 600 s, und das war falsch.
  test("der Nachtlauf auf vier Shards passt in das Standardlimit eines Helfers, also sagt der Planer nichts", () => {
    const plan = shardPlan(4, undefined, true), perShard = [0, 0, 0, 0];
    for (const u of unitsOfRun(true)) perShard[plan.get(u.unit)! - 1]! += u.seconds;
    expect(planOverLimitNote(perShard, 3600, "workhorse")).toBeNull();
  });
});

describe("jeder andere Lauf schneidet wie vorher", () => {
  test("ohne Mutanten-Modus hält kein Plan eine Scheibe, und er ist der Plan ohne sie", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      for (const skip of [undefined, new Set(["dom"]), BIG]) {
        const plan = shardPlan(n, skip, false);
        for (const s of slices) expect(plan.has(s)).toBe(false);
        expect(plan).toEqual(shardPlan(n, new Set([...(skip ?? []), ...slices]), true));
      }
    }
  });

  test("ein Lauf mit Skip allein fährt die Scheiben nur im Mutanten-Modus", () => {
    const skip = new Set(["core"]);
    expect(unitsOfRun(true, skip).map((u) => u.unit)).toEqual(expect.arrayContaining(slices));
    expect(unitsOfRun(false, skip).some((u) => u.mutantsOf)).toBe(false);
  });
});

describe("die Audit-Shards des Merge-Checks (S5b: Check kürzer)", () => {
  // Auftrag 2 (S5b): der Runner trägt die Unit-Zugehörigkeit der Schritte selbst (fleet-e2e.ts,
  // `unit:`/`alsoIn` je Schritt) — kennt die Schritttabelle eine Unit nicht, die die Tabelle hat,
  // läuft sie nie; kennt nur die Schritttabelle sie, fährt ein Shard Prüfungen, die kein geplanter
  // Shard tragen soll. Beide Seiten müssen dieselben Units kennen. Die Mutanten-Scheiben stehen
  // bewusst nur in der Tabelle (nur im Mutanten-Modus, e2e/dom.ts#runMutants).
  test("die Schritttabelle des Runners und SHARD_UNITS kennen dieselben Units", () => {
    const source = readFileSync(join(import.meta.dir, "..", "fleet-e2e.ts"), "utf8");
    const start = source.indexOf("const steps: Step[] = [");
    expect(start).toBeGreaterThan(0);
    const steps = source.slice(start, source.indexOf("\n];", start));
    const named = new Set([
      ...[...steps.matchAll(/unit: "([\w-]+)"/g)].map((m) => m[1]!),
      ...[...steps.matchAll(/alsoIn: \[([^\]]*)\]/g)].flatMap((m) => [...m[1]!.matchAll(/"([\w-]+)"/g)].map((x) => x[1]!)),
    ]);
    const units = new Set(SHARD_UNITS.filter((u) => !u.mutantsOf).map((u) => u.unit));
    expect([...units].filter((u) => !named.has(u))).toEqual([]);
    expect([...named].filter((u) => !units.has(u))).toEqual([]);
  });

  // S5b: fünf große Units auf vier Shards — ein Shard muss zwei tragen, die leichteste Paarung
  // (core-tasks + watch) gibt die Untergrenze des längsten Shards. Der Plan trägt die Last so,
  // dass keiner drüber hinaus zum Ausreißer wird; vor der Neumessung lag der längste um 25 % über
  // der Mittel-last (1041 gegen ~830 s geplant), seit der Teilung von delivery-class um ~5 %.
  test("auf vier Audit-Sharden trägt der längste höchstens 5 % mehr als die Mittel-last", () => {
    const skip = new Set(["dom"]);
    const plan = shardPlan(4, skip);
    const per = [0, 0, 0, 0];
    for (const u of unitsOfRun(false, skip)) per[plan.get(u.unit)! - 1]! += u.seconds;
    const avg = per.reduce((a, b) => a + b, 0) / 4;
    expect(Math.max(...per)).toBeLessThanOrEqual(avg * 1.05);
  });
});

describe("jeder Mutant läuft in genau einer Scheibe", () => {
  test("die Scheiben einer Familie sind disjunkt, decken sie ganz und sind gleich groß bis auf einen", () => {
    for (const size of [0, 1, 3, 4, 7, 13, 38]) {
      const family = Array.from({ length: size }, (_, i) => `m${i}`);
      const parts = Array.from({ length: DOM_MUTANT_SLICES }, (_, i) => mutantSlice(family, i + 1, DOM_MUTANT_SLICES));
      expect(parts.flat().sort()).toEqual([...family].sort());
      const sizes = parts.map((p) => p.length);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  });
});
