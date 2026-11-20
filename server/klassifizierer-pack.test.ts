// DER PACK ZUM KLASSIFIZIERER ERREICHT JEDEN CLAUDE-SITZ IN AUTO (Richtung Schritt 4, „And“): was Claude Codes eigener
// Klassifizierer in Fleet abweist, ist Wissen, das ein Sitz vor dem Akt hat, nicht etwas, das er durch eine Abweisung lernt.
// Geprüft wird der Weg, nicht der Text: das Register am Arbeitsbaum plant den Pack für die Gründung einer Lane und einer MAIN
// (Auslöser `always`) und für einen Sitz in jedem Repo (`seat-start-any-repo`), nur auf Claude; und die AUTO-MODE-Zeile, die
// jeder Start in auto liest, nennt ihn und die Tür, an der er ihn ausleiht. Ob ein frischer Sitz damit den Schritt der Person
// nennt, misst der Lesertest (docs/messungen), nicht dieser Test.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planRepoContext, readContextManifest } from "../context-manifest";
import type { ContextPackCapability, ContextPackTrigger } from "../context-packs";
import { AUTO_MODE_BRIEF, startAspects } from "./session-start";
import { AUTO_MODUS_PACKS, bibliothekGewaehlt, seatContextFacts, type SeatKnowledge } from "./sitz-wissen";

const ROOT = join(import.meta.dir, "..");
const ID = "classifier-in-fleet";
const manifestText = readFileSync(join(ROOT, ".fleet/context-packs.json"), "utf8");
const paths = (JSON.parse(manifestText) as { sources: { path: string }[] }[]).flatMap((p) => p.sources.map((s) => s.path));
const repo = { trackedPaths: new Set(paths), sourceBytes: new Map(paths.map((p) => [p, readFileSync(join(ROOT, p), "utf8")])) };
const caps: ContextPackCapability[] = ["tracked-source-read", "git-inspect"];
const geplant = (harness: string, triggers: readonly ContextPackTrigger[], position?: "lane" | "main"): boolean =>
  planRepoContext({ manifest: readContextManifest(manifestText), repo,
    facts: { harness, mode: "mutating", triggers, capabilities: caps, ...(position ? { position } : {}) } })
    .selected.some((p) => p.id === ID);

describe("der Pack zum Klassifizierer", () => {
  test("Lane, MAIN und ein Sitz in jedem Repo bekommen ihn auf Claude; ein Harness ohne diesen Klassifizierer nicht", () => {
    expect(geplant("claude", ["always", "verification"], "lane")).toBe(true);
    expect(geplant("claude", ["always", "orchestration"], "main")).toBe(true);
    expect(geplant("claude", seatContextFacts("foreign", "claude").triggers)).toBe(true);
    expect(geplant("claude", seatContextFacts("fleet", "claude").triggers)).toBe(true);
    expect(geplant("codex", ["always", "verification"], "lane")).toBe(false);
    expect(geplant("pi", seatContextFacts("foreign", "pi").triggers)).toBe(false);
  });

  test("die AUTO-MODE-Zeile jedes Starts in auto nennt den Pack und seine Tür; ein Start ohne auto liest sie nicht", () => {
    expect(AUTO_MODE_BRIEF).toContain(ID);
    expect(AUTO_MODE_BRIEF).toContain(`GET /api/self/context/${ID}`);
    const base = { handoverOn: false, fleetUrl: "http://127.0.0.1:1", tmuxSocket: "t", hub: null } as const;
    for (const role of ["lane", "main", "generic"] as const)
      expect(startAspects({ ...base, role } as Parameters<typeof startAspects>[0]).briefLine).toBe(AUTO_MODE_BRIEF);
    expect(startAspects({ ...base, role: "orchestrator" } as Parameters<typeof startAspects>[0]).briefLine).toBeNull();
  });

  test("auto-Modus-Filter: ohne Wahl nur im Auto-Modus, gewählt bleibt er wählbar", () => {
    expect(AUTO_MODUS_PACKS.has(ID)).toBe(true);
    const k: SeatKnowledge = { tree: "foreign", repoRoot: "/r", head: "h", packs: [
      { id: "sharpen3", useWhen: "When sharpen.", sources: [], text: "# s" },
      { id: ID, useWhen: "When blocked.", sources: [], text: "# c" },
    ] };
    expect(bibliothekGewaehlt(k, null, [], true, {}, [], true).packs.map((p) => p.id)).toEqual(["sharpen3", ID]);
    expect(bibliothekGewaehlt(k, null, [], true, {}, [], false).packs.map((p) => p.id)).toEqual(["sharpen3"]);
    expect(bibliothekGewaehlt(k, [ID], [], true, {}, [], false).packs.map((p) => p.id)).toEqual([ID]);
  });

  test("seat-start-any-repo trägt nur Allgemeines; die fünf Wahl-Packs behalten visible-surface / orchestrator-start", () => {
    const entries = JSON.parse(manifestText) as { id: string; triggers: string[]; harnesses: string[]; estimatedBytes: number; sources: { path: string }[] }[];
    const byId = (id: string) => entries.find((e) => e.id === id)!;
    for (const id of ["snappy-web-app", "sharpening-an-order", "advanced-features", "a-browser-for-an-agent", "pages-and-diagrams"]) {
      expect(byId(id).triggers).toContain("seat-choice");
      expect(byId(id).triggers).not.toContain("seat-start-any-repo");
    }
    expect(byId("snappy-web-app").triggers).toContain("visible-surface");
    expect(byId("pages-and-diagrams").triggers).toContain("visible-surface");
    expect(byId("sharpening-an-order").triggers).toContain("orchestrator-start");
    expect(byId("proaktiv-arbeiten").triggers).toContain("seat-start-any-repo");
    expect(byId("sharpen3").triggers).toContain("seat-start-any-repo");
    expect(byId("gezaeunter-sitz").harnesses).toEqual(["pi-zai", "pi-deepseek", "agy"]);
    for (const id of [ID, "gezaeunter-sitz", "pages-and-diagrams"])
      expect(byId(id).estimatedBytes).toBe(Buffer.byteLength(readFileSync(join(ROOT, byId(id).sources[0]!.path), "utf8")));
  });
});
