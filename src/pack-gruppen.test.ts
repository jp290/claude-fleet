// JEDER PACK UNTER SEINER GRUPPE, MIT SEINEM GRUND (Schritt 3): das Register trägt beides, das Startfenster zeigt es, damit die Person sieht, warum ein Pack in
// einem Agenten steht. Die Sätze der festen Fassung (Stück 6, Punkt 4) stehen als Grund im Register, wörtlich; „[Zitat entfernt]“ bleibt aus working-with-the-owner heraus.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTEXT_PACK_GROUPS, CONTEXT_PACK_GROUP_WORT } from "../context-packs";
import { validateContextPacks } from "../context-pack-validator";

const register = JSON.parse(readFileSync(join(import.meta.dir, "../.fleet/context-packs.json"), "utf8")) as { id: string; group?: string; reason?: string }[];
const grund = (id: string) => register.find((p) => p.id === id)?.reason;

describe("die Gruppen der Packs", () => {
  test("jeder Pack des Registers hat eine Gruppe des Vokabulars und einen Grund in einer Zeile", () => {
    const ohne = register.filter((p) => !CONTEXT_PACK_GROUPS.includes(p.group as never) || typeof p.reason !== "string" || !p.reason.trim() || /\n/.test(p.reason));
    expect(ohne.map((p) => p.id)).toEqual([]);
  });
  test("jede Gruppe hat einen Namen und einen Satz, und keine bleibt leer", () => {
    for (const g of CONTEXT_PACK_GROUPS) {
      expect(CONTEXT_PACK_GROUP_WORT[g].name.length).toBeGreaterThan(0);
      expect(CONTEXT_PACK_GROUP_WORT[g].satz.length).toBeGreaterThan(0);
      expect(register.some((p) => p.group === g)).toBe(true);
    }
  });
  test("der Validator lehnt eine fremde Gruppe und einen Grund über zwei Zeilen ab", () => {
    const pack = (over: Record<string, unknown>) => ({ id: "x-pack", useWhen: "When x.", scope: "repo-contract", audience: "agent", triggers: ["seat-choice"],
      hardness: "guidance", sources: [{ path: "docs/x.md", anchor: "# X" }], requiredCapabilities: ["tracked-source-read"], harnesses: ["claude"],
      modes: ["read-only"], estimatedBytes: 1, evidence: "tree-anchor", owner: "owner", status: "active", ...over });
    const repo = { trackedPaths: new Set(["docs/x.md"]), sourceBytes: new Map([["docs/x.md", "# X\n\nText.\n"]]) };
    const fehler = (over: Record<string, unknown>) => validateContextPacks({ packs: [pack(over)], repo, capabilities: new Map() }).issues
      .filter((i) => i.code === "PACK_FIELD_INVALID").map((i) => i.detail);
    expect(fehler({ group: "leading", reason: "Leads." })).toEqual([]);
    expect(fehler({ group: "vor-arbeiten" }).join(" ")).toContain("group must name one of the context groups");
    expect(fehler({ reason: "zwei\nZeilen" }).join(" ")).toContain("reason must be one line");
  });
});

describe("der Grund je Pack", () => {
  test("die zwölf Sätze der festen Fassung", () => {
    expect(grund("working-with-the-owner")).toBe("Understands what you mean, answers with thought, and leaves your decisions to you.");
    expect(grund("entering-fleet")).toBe("Sets you up: from what you brought to an agent of your own that you can change and share.");
    expect(grund("thinking-it-through")).toBe("Thinks a question through with you before anything is built, and keeps the record.");
    expect(grund("showing-steps")).toBe("Writes every step you take in Fleet in bold on its own line.");
    expect(grund("operating-a-constellation")).toBe("Decides where a request goes: itself, a running seat or a new one, and judges what comes back.");
    expect(grund("setting-up-agents")).toBe("Sets up an agent or a team from its five parts, with a goal it can check.");
    expect(grund("making-a-pack")).toBe("Writes what it learned as a context pack that other agents can read.");
    expect(grund("finishing-desktop-work")).toBe("Finishes work outside the repo, in a browser, mail or calendar, and says where the result lies.");
    expect(grund("clean-and-effective-code")).toBe("Demands more of code it accepts than that it works.");
    expect(grund("how-fleet-remembers")).toBe("Puts what it learned where the next agent finds it.");
    expect(grund("fleet-doors")).toBe("Works through Fleet's doors with its own token: which door does what.");
    expect(grund("no-longer-humans-hard")).toBe("When it hands work to other agents, it asks them for proof every time.");
  });
  test("die Sätze der übrigen Packs von damals bleiben", () => {
    expect(grund("who-it-is-for")).toBe("Checks its work from the user's side, not only with tests.");
    expect(register.some((p) => /\bshort\b/.test(p.reason ?? ""))).toBe(false);
  });
});
