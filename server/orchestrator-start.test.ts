// THE OWNER'S PRIVATE PACK (owner 26.10.): docs/packs/working-with-the-owner.md keeps what holds for any person; the personal part
// lives in a private pack in Fleet's state dir, which the Orchestratorin writes herself through POST /api/self/packs. Her start
// carries both, and a start without the private pack is complete and says nothing is missing.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sectionAt } from "../context-sections";
import { PLATZ_DER_PERSON_ID, PRIVATER_OWNER_PACK_ID, schreibEigenenPack } from "./eigene-packs";
import { roleStein } from "./setup-datei";
import { ORCHESTRATOR_PACK_QUELLEN, orchestratorPackTeil, readOrchestratorStart, readOrchestratorStartParts, renderOrchestratorStartParts } from "./orchestrator-start";

const ROOT = join(import.meta.dir, "..");
const GENERAL_PACK = join(ROOT, "docs/packs/working-with-the-owner.md");
const GENERAL = ["Read the whole conversation, not only the last message.", "Stay with their core.", "Lead with what you did or found",
  "Questions come at the end", "Decide what you can, and report it."];
// A TEST'S OWN PRIVATE TEXT, never the owner's: no sentence of his stands in the tree. The id is what makes it the private pack.
const PRIVAT = "# A private pack this test writes\n\nOnly this test's private sentence: read me before you talk with the owner.";

const mitZustand = (fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "owner-pack-"));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe("the general owner pack", () => {
  test("keeps the sentences that hold for any person, and only those", () => {
    const text = readFileSync(GENERAL_PACK, "utf8");
    for (const satz of GENERAL) expect(text).toContain(satz);
    // the private part's own title marks what left; it never comes back into the general pack
    expect(text).not.toContain("# A private pack this test writes");
  });
});

describe("the Orchestratorin's start", () => {
  test("carries the general pack from the repo and the private pack when it exists", () => mitZustand((dir) => {
    const ohne = readOrchestratorStartParts(ROOT, dir);
    expect(ohne.fehlt).toEqual([]);
    expect(readOrchestratorStart(ROOT, dir).ok).toBe(true);
    const ohneText = renderOrchestratorStartParts(ohne);
    expect(ohneText).toContain("Read the whole conversation, not only the last message.");
    expect(ohneText).not.toContain(PRIVAT);
    // a start without the private pack works and says nothing is missing
    expect(ohneText).not.toContain("MISSING");

    schreibEigenenPack(dir, { id: PRIVATER_OWNER_PACK_ID, useWhen: "Read this when you talk with this owner.",
      text: PRIVAT }, "test");
    const mit = readOrchestratorStartParts(ROOT, dir);
    expect(mit.fehlt).toEqual([]);
    expect(readOrchestratorStart(ROOT, dir).ok).toBe(true);
    expect(mit.packs.length).toBe(ohne.packs.length + 1);
    const mitText = renderOrchestratorStartParts(mit);
    expect(mitText).toContain("Read the whole conversation, not only the last message.");
    expect(mitText).toContain(PRIVAT);
  }));
});

// THE PERSON'S OWN PLACE (docs/packs/fleet-doors-tools.md, POST /api/self/packs): what the person wrote under working-with-the-owner replaces the neutral
// text in her start, as the borrow door already gives it; without it she reads the repo's neutral text (Fassung 9.11.: the neutral one stood there).
describe("the Orchestratorin's start at the person's place", () => {
  test("reads the person's own working-with-the-owner instead of the neutral one, and the neutral one without it", () => mitZustand((dir) => {
    const EIGEN = "# Working with this person\n\nOnly this test's sentence: the person's own place, written by a seat of theirs.";
    const neutral = renderOrchestratorStartParts(readOrchestratorStartParts(ROOT, dir));
    expect(neutral).toContain("Read the whole conversation, not only the last message.");
    schreibEigenenPack(dir, { id: PLATZ_DER_PERSON_ID, useWhen: "When you talk with the person.", text: EIGEN }, "test");
    const teile = readOrchestratorStartParts(ROOT, dir);
    const text = renderOrchestratorStartParts(teile);
    expect(teile.fehlt).toEqual([]);
    expect(text).toContain("Only this test's sentence: the person's own place");
    expect(text).not.toContain("Read the whole conversation, not only the last message.");
    expect(teile.packs.length).toBe(ORCHESTRATOR_PACK_QUELLEN.length);
    // ...and a start of another provider reads neither the person's place nor the owner's private pack (the data boundary)
    schreibEigenenPack(dir, { id: PRIVATER_OWNER_PACK_ID, useWhen: "Read this when you talk with this owner.", text: PRIVAT }, "test");
    const fremd = renderOrchestratorStartParts(readOrchestratorStartParts(ROOT, dir, false));
    expect(fremd).toContain("Read the whole conversation, not only the last message.");
    expect(fremd).not.toContain("Only this test's sentence: the person's own place");
    expect(fremd).not.toContain(PRIVAT);
  }));
});

// WHAT HER START READS OF EACH PACK (the orchestrator's decision of 6.11. on question 3, build 7): the one section she needs at every request
// of the owner goes in, two sections she needs only when she measures or opens a seat go out; the wording stays the file's, and every other
// seat keeps setting-up-agents whole (the file is not touched).
describe("the Orchestratorin's start, per section", () => {
  test("carries Where a request goes under its pack title, setting-up-agents without its two sections, and nothing else of either", () => mitZustand((dir) => {
    const text = renderOrchestratorStartParts(readOrchestratorStartParts(ROOT, dir));
    const datei = (p: string) => readFileSync(join(ROOT, p), "utf8");
    expect(text).toContain("# Operating a constellation\n\n## Where a request goes\n\nAsk in this order and take the first that fits.");
    expect(text).not.toContain("## Which seat for which request");
    for (const weg of ["## Seeing what a start costs", "## Two examples"]) {
      expect(datei("docs/packs/setting-up-agents.md")).toContain(weg);
      expect(text).not.toContain(weg);
    }
    for (const bleibt of ["## The five parts", "## Leading the work", "### The doors of leading", "## How seats start today"]) expect(text).toContain(bleibt);
    // the role carries the sentence that names what Fleet brings at its moment
    expect(text).toContain("Fleet brings some sections at their moment: opening a seat brings setting-up-agents §Leading the work");
  }));
  test("carries the instance way as the register cuts owner-instanzweg, and nothing else of the note it stands in", () => mitZustand((dir) => {
    const text = renderOrchestratorStartParts(readOrchestratorStartParts(ROOT, dir));
    const register = JSON.parse(readFileSync(join(ROOT, ".fleet/context-packs.json"), "utf8")) as { id: string; sources: { path: string; anchor: string }[] }[];
    const quelle = register.find((p) => p.id === "owner-instanzweg")!.sources[0]!;
    const abschnitt = sectionAt(readFileSync(join(ROOT, quelle.path), "utf8"), quelle.path, quelle.anchor)!;
    expect(abschnitt).toContain("A self token\nor the owner login of the starting instance grants no rights on the target.");
    expect(text).toContain(abschnitt.trimEnd());
    // ...and it reads cold: no line number into code that moves, no report or finding id her start doesn't carry (check of build 7, D5)
    expect(abschnitt).not.toMatch(/\bline \d+|\bthe report\b|\bR\d\b/);
    // the note around it (its German findings, the next card) stays out
    expect(text).not.toContain("### Karte R4");
    expect(text).not.toContain("# Pruefung");
  }));
  test("a shared orchestrator setup carries her packs as her start reads them, the instance way as its section", () => {
    const stein = roleStein("orchestratorin", null)!;
    // a pack the register marks personal travels without its text, as before; every other one as her start reads it
    const texte = stein.packs.filter((p) => p.text !== null).map((p) => p.text!);
    const start = readOrchestratorStartParts(ROOT).packs.map((p) => p!.text);
    expect(texte.length).toBeGreaterThanOrEqual(start.length - 1);
    for (const teil of texte.slice(1)) expect(start).toContain(teil);
    expect(texte).toContain(start[2]!);
    expect(texte.some((t) => t.includes("### Karte R4"))).toBe(false);
    expect(texte.some((t) => t.includes("## Two examples"))).toBe(false);
    // the instance way travels under its register id at its anchor, not under the file name of the note it stands in (check of build 7, D4)
    const weg = stein.packs.find((p) => (p.text ?? "").startsWith("### Source section for the pack: working on another instance"));
    expect(weg?.id).toBe("owner-instanzweg");
    expect(weg?.sources).toEqual([{ path: "docs/messungen/2026-10-04-pruefung-owner-gespraech-r1-r5.md",
      anchor: "### Source section for the pack: working on another instance" }]);
    expect(weg?.useWhen).toContain("another Fleet instance");
  });
  test("the start's source of the instance way is the register's entry owner-instanzweg", () => {
    const register = JSON.parse(readFileSync(join(ROOT, ".fleet/context-packs.json"), "utf8")) as { id: string; sources: { path: string; anchor: string }[] }[];
    const quelle = ORCHESTRATOR_PACK_QUELLEN.find((q) => q.register === "owner-instanzweg")!;
    expect(register.find((p) => p.id === quelle.register)?.sources).toEqual([{ path: quelle.pfad, anchor: quelle.anker! }]);
  });
  test("a section that is gone is a gap the start names, never the whole pack; a cut that finds nothing leaves the pack whole", () => {
    const pack = "# P\n\n## A\n\na.\n\n## B\n\nb.\n";
    expect(orchestratorPackTeil(pack, { pfad: "p.md", nur: "## B" })).toBe("# P\n\n## B\n\nb.\n");
    expect(orchestratorPackTeil(pack, { pfad: "p.md", nur: "## C" })).toBeNull();
    expect(orchestratorPackTeil(pack, { pfad: "p.md", ohne: ["## A"] })).toBe("# P\n\n## B\n\nb.\n");
    expect(orchestratorPackTeil(pack, { pfad: "p.md", ohne: ["## C"] })).toBe(pack);
    expect(orchestratorPackTeil(pack, { pfad: "p.md", anker: "## A" })).toBe("## A\n\na.\n");
    expect(orchestratorPackTeil(pack, { pfad: "p.md", anker: "## C" })).toBeNull();
  });
});
