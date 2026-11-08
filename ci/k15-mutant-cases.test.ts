// A k15 start mutant runs only the cases that judged its claim in the unmutated walk (Mangel 147); whatever the walk
// cannot vouch for keeps the whole walk, which stops after the claim's case as before.
import { describe, expect, test } from "bun:test";
import { casesJudging, planK15Mutants } from "../e2e/k15-start-dom";

describe("welche Fälle ein k15-Mutant fährt", () => {
  test("die Fälle, die seinen Claim im unmutierten Gang urteilten", () => {
    expect([...casesJudging({ a: ["open"], b: ["fenster"] }, "a")!]).toEqual(["open"]);
    expect([...casesJudging({ a: ["open", "fenster"] }, "a")!]).toEqual(["open", "fenster"]);
  });

  test("der ganze Gang, wenn der Gang für den Claim nicht bürgt", () => {
    expect(casesJudging(undefined, "a")).toBeUndefined();           // kein unmutierter Gang
    expect(casesJudging({ b: ["open"] }, "a")).toBeUndefined();      // der Gang urteilte ihn nie
    expect(casesJudging({ a: [] }, "a")).toBeUndefined();
    expect(casesJudging({ a: ["*"] }, "a")).toBeUndefined();         // geurteilt außerhalb eines Falls
    expect(casesJudging({ a: ["plan-500", "*"] }, "a")).toBeUndefined();
  });
});

// Checker's look at report 3, X1: C.start is judged in `start-normal` from `startChecks`, which `fenster` fills. Run alone,
// `start-normal` leaves the claim false, so a mutant of it "turned red" whatever it changed. A stand-in walk with the same
// shape: claim `acc` is assigned in case `b` from what `a` pushed; claim `own` lives in case `z` alone.
describe("planK15Mutants: nur Fälle, für die ein unmutierter Lauf bürgt", () => {
  const walk = (only?: ReadonlySet<string>) => {
    const ran = (c: string) => !only || only.has(c);
    const pushed = ran("a") ? 1 : 0;
    return { claims: { acc: ran("b") && pushed === 1, own: ran("z") }, judgedIn: { acc: ["b"], own: ["z"] } };
  };
  const calls: { cases?: string[]; mutate?: string }[] = [];
  const run = (async (_root: string, _a: unknown, o: { cases?: ReadonlySet<string>; mutate?: { claim: string } } = {}) => {
    calls.push({ ...(o.cases ? { cases: [...o.cases] } : {}), ...(o.mutate ? { mutate: o.mutate.claim } : {}) });
    const r = walk(o.cases);
    return [{ width: 1200, height: 900, claims: r.claims, facts: {}, judgedIn: r.judgedIn }];
  }) as unknown as Parameters<typeof planK15Mutants>[2];
  const m = (claim: string) => ({ name: claim, claim, file: "src/k15-start.ts" as const, needle: "n", with: "w" });

  test("ein Claim aus einem Sammler, den frühere Fälle füllen, behält den ganzen Gang; einer aus seinem eigenen Fall nur den Fall", async () => {
    calls.length = 0;
    const plan = await planK15Mutants("/r", [m("acc"), m("own"), m("own")], run);
    expect(plan.map((p) => p.cases ? [...p.cases] : "whole")).toEqual(["whole", ["z"], ["z"]]);
    // one walk, then each distinct case set once, unmutated
    expect(calls).toEqual([{}, { cases: ["b"] }, { cases: ["z"] }]);
  });
  test("ein Lauf, der scheitert, bürgt für nichts", async () => {
    const failing = (async (_r: string, _a: unknown, o: { cases?: ReadonlySet<string> } = {}) => {
      if (o.cases) throw new Error("browser gone");
      return run!("/r", undefined, o as never);
    }) as unknown as Parameters<typeof planK15Mutants>[2];
    const plan = await planK15Mutants("/r", [m("own")], failing);
    expect(plan[0]!.cases).toBeUndefined();
  });
});
