// DIE AUSLEIH-TÜR ÜBER DEN SITZ-WEG (plan packs-wirken Bauschritt 3; Leser F6, F7): am 5.11. waren 27 von 51 Ausleihen `no-scope`, alle von der
// Orchestratorin, und 9 `trigger-not-matched` von Sitzen, die einen Pack beim Namen verlangten. Die Orchestratorin leiht jetzt wie ein Sitz im
// Fleet-Repo, ein Sitz im fremden Ordner bekommt einen Pack, den er beim Namen verlangt, und das Gedächtnis bleibt ihr verschlossen.
// Der Server läuft wirklich (branches-testkit), mit Fleets Register am Kopf dieses Baums; die Orchestratorin ist ein Slot mit dem Etikett, das sie live trägt.
import { afterAll, describe, expect, test } from "bun:test";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Fixture } from "./branches-testkit";
import { schreibEigenenPack } from "./eigene-packs";

const { fixture, life, cleanup } = branchTestkit();
afterAll(() => cleanup());
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (f: Fixture, slot: number, path: string) => ({ ...get(path), token: null, self: tokenOf(f, slot) });

describe("Ausleihen wie ein Sitz", () => {
  test("die Orchestratorin (unter beiden Etiketten, die sie live trägt) leiht Fleets Pack und ihren eigenen, ein Sitz im fremden Ordner einen Pack beim Namen; das Gedächtnis bleibt no-scope, eine Kennung, die nirgends steht, ist 404", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: "your-own-agent", useWhen: "When you build your own agent.", text: "# Your own agent\n\nEin eigener Pack der Probe." }, "test");
    // f.repo ist ein eigenes git-Repo ohne Fleet: der Sitz in Slot 2 arbeitet in einem fremden Ordner
    await life(f, [post("/api/slots/6/open", { cwd: f.repo, label: "Orchestratorin" }),
      post("/api/slots/7/open", { cwd: f.repo, label: "⚙ steward" }), post("/api/slots/2/open", { cwd: f.repo, label: "Frei" }), "save"]);
    const [fleets, eigen, fremd, gedaechtnis, unbekannt, steward] = await life(f, [
      als(f, 6, "/api/self/context/making-a-pack"), als(f, 6, "/api/self/context/your-own-agent"),
      als(f, 2, "/api/self/context/making-a-pack"), als(f, 6, "/api/self/memory"), als(f, 6, "/api/self/context/what-a-session-gets"),
      als(f, 7, "/api/self/context/making-a-pack")]);
    expect([fleets?.status, fleets?.body.origin]).toEqual([200, "fleet-manifest"]);
    expect(JSON.stringify(fleets?.body.sources)).toContain("# Making a pack");
    expect([eigen?.status, eigen?.body.origin]).toEqual([200, "own-pack"]);
    expect(JSON.stringify(eigen?.body.sources)).toContain("Ein eigener Pack der Probe.");
    expect([fremd?.status, fremd?.body.origin]).toEqual([200, "fleet-manifest"]);
    expect(JSON.stringify(fremd?.body.sources)).toContain("# Making a pack");
    expect([gedaechtnis?.status, gedaechtnis?.body.refusal]).toEqual([409, "no-scope"]);
    expect([unbekannt?.status, unbekannt?.body.refusal]).toEqual([404, "unknown-id"]);
    // der Steward ist eine andere Rolle und leiht weiter nicht wie ein Sitz
    expect([steward?.status, steward?.body.refusal]).toEqual([409, "no-scope"]);
    // die andere Schreibweise ihres Etiketts ist dieselbe Rolle; eine Rolle hat einen Träger (Mängel 196), also in einer eigenen Fleet
    const g = fixture();
    await life(g, [post("/api/slots/4/open", { cwd: g.repo, label: "Orchestrator (Opus)" }), "save"]);
    const [opus] = await life(g, [als(g, 4, "/api/self/context/making-a-pack")]);
    expect([opus?.status, opus?.body.origin]).toEqual([200, "fleet-manifest"]);
  }, LIFE_DEADLINE_MS * 2);
});
