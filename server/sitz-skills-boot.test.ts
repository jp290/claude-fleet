// The seats' skill folders at boot (server.ts#reapSeatSkills, maengel 105): a readable state reaps the folders no occupancy holds, an
// unreadable fleet.json reaps nothing — its empty state knows no occupancy, and the running seats would lose their skills.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS } from "./branches-testkit";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

describe("seat skills at boot", () => {
  test("a readable state reaps an orphaned folder; an unreadable fleet.json keeps every folder", async () => {
    for (const [state, bleibt] of [["{}", false], ["{kaputt", true]] as const) {
      const f = fixture();
      const ordner = join(f.state, "sitz-skills", "slot3-1794000000000");
      mkdirSync(ordner, { recursive: true });
      writeFileSync(join(ordner, "SKILL.md"), "x");
      writeFileSync(join(f.state, "fleet.json"), state);
      await life(f, ["save"]);
      expect({ state, bleibt: existsSync(ordner) }).toEqual({ state, bleibt });
    }
  }, LIFE_DEADLINE_MS * 3);
});
