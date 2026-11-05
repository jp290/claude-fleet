// Stück 5, Punkt 4 (K3, K6): vor dem Teilen sieht die Person je Pack, ob er mitreist, kann das umschalten, und die Datei folgt.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eigenerAgent, eigeneAnsicht } from "./agenten";
import { liesEigenePacks, schreibEigenenPack } from "./eigene-packs";
import { importiereSetup, setupRoute, type SetupDatei, type SetupExport, type SetupServer } from "./setup-datei";
import type { SeatKnowledge } from "./sitz-wissen";
import { dateiHash } from "../src/start-wahl";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "teilen-vorschau-")); ordner.push(o); return o; };
const SATZ = "The agent wrote this sentence for how this project names its tests, and nobody marked it.";
const BIB: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [
  { id: "shared-pack", useWhen: "Read this when you build.", sources: [{ path: "docs/packs/shared-pack.md", anchor: "# Shared pack" }], text: "# Shared pack\n\nBuild." }] };

function aufbau() {
  const dir = frisch();
  mkdirSync(join(dir, "eigene-packs"), { recursive: true });
  // einer von vor der Marke (ohne personal-Zeile), einer neu und freigegeben, einer als persönlich gesetzt
  writeFileSync(join(dir, "eigene-packs", "alt.md"), `---\nuseWhen: "x"\nvon: "Slot 3"\nam: 5\n---\n# Alt\n\n${SATZ}\n`);
  schreibEigenenPack(dir, { id: "neu", useWhen: "y", text: "# Neu\n\nShared by design.", personal: false }, "Slot 3");
  schreibEigenenPack(dir, { id: "privat", useWhen: "z", text: "# Privat\n\nHome only.", personal: true }, "Slot 3");
  const a = eigenerAgent({ name: "Teiler", wahlen: { bibliothek: ["shared-pack", "alt", "neu", "privat"] } }, () => null, []);
  if (typeof a === "string") throw new Error(a);
  const view = eigeneAnsicht(a);
  // wie Fleet sie liest (server.ts#seatKnowledgeFor): die Bibliothek und dahinter die eigenen Packs, mit ihrer Marke
  const wissen = (): SeatKnowledge => ({ ...BIB, packs: [...BIB.packs, ...liesEigenePacks(dir).map((e) => ({ id: e.id, useWhen: e.useWhen,
    sources: [{ path: e.pfad, anchor: `# ${e.titel}` }], text: e.text, weg: "start" as const, privat: true as const, ...(e.personal ? { personal: true as const } : {}) }))] });
  const q: SetupServer = { dir, bibliothek: wissen, eigenePacks: () => liesEigenePacks(dir), notizbuch: () => null,
    agenten: async () => [view], konstellation: async () => null, konstellationDatei: async () => "keine" };
  const hole = async () => {
    const r = await setupRoute(new Request(`http://x/api/setups/${view.id}/datei`), new URL(`http://x/api/setups/${view.id}/datei`), q, true);
    return await r.json() as SetupExport & { error?: string };
  };
  const schalte = async (pack: string, body: unknown, owner = true) => setupRoute(
    new Request(`http://x/api/setups/${view.id}/packs/${pack}`, { method: "PUT", body: JSON.stringify(body) }), new URL(`http://x/api/setups/${view.id}/packs/${pack}`), q, owner);
  return { dir, hole, schalte };
}

describe("die Vorschau beim Teilen", () => {
  test("sie nennt je Pack, ob er mitreist und woher die Marke kommt", async () => {
    const { hole } = aufbau();
    const v = (await hole()).packs!;
    expect(v.map((p) => [p.id, p.reist, p.marke, p.umschaltbar, p.quelle])).toEqual([
      ["shared-pack", true, "shared", false, "library"], ["alt", false, "unmarked", true, "own"], ["neu", true, "shared", true, "own"], ["privat", false, "personal", true, "own"]]);
  });
  test("ein Pack von vor der Marke steht nicht in der Datei; gibt die Person ihn frei, reist er mit, und die Datei folgt", async () => {
    const { hole, schalte } = aufbau();
    const vorher = await hole();
    expect(JSON.stringify(vorher.datei).includes(SATZ)).toBe(false);
    const r = await schalte("alt", { personal: false });
    expect(r.status).toBe(200);
    const nachher = await hole();
    expect(JSON.stringify(nachher.datei).includes(SATZ)).toBe(true);
    expect(nachher.packs!.find((p) => p.id === "alt")).toMatchObject({ reist: true, marke: "shared" });
    expect((nachher.datei as SetupDatei).setupHash).not.toBe((vorher.datei as SetupDatei).setupHash);
  });
  test("ein freigegebener Pack lässt sich wieder daheim halten; Text und Herkunft bleiben", async () => {
    const { dir, hole, schalte } = aufbau();
    expect((await schalte("neu", { personal: true })).status).toBe(200);
    const nachher = readFileSync(join(dir, "eigene-packs", "neu.md"), "utf8");
    expect(nachher).toContain("personal: true");
    expect(nachher).toContain("Shared by design.");
    expect(nachher).toContain('von: "Slot 3"');
    expect((await hole()).packs!.find((p) => p.id === "neu")).toMatchObject({ reist: false, marke: "personal" });
  });
  test("der Hash, den die Vorschau beim Teilen nennt, ist der, den die Import-Vorschau der Empfängerin zeigt", async () => {
    const { hole, schalte } = aufbau();
    const vorher = await hole();
    const dir = frisch();
    const gezeigt = async (d: unknown): Promise<string> => {
      const r = await importiereSetup(d, { dir, bibliothek: () => BIB }, { schreiben: false });
      return (r.body as { vorschau: { setupHash: string } }).vorschau.setupHash;
    };
    expect(dateiHash(vorher.datei)).toBe(await gezeigt(vorher.datei));
    // frees a pack: the file changes, and the hash the sender reads changes with it
    await schalte("alt", { personal: false });
    const nachher = await hole();
    expect(dateiHash(nachher.datei)).not.toBe(dateiHash(vorher.datei));
    expect(dateiHash(nachher.datei)).toBe(await gezeigt(nachher.datei));
  });
  test("die Tür gehört dem Owner, kennt nur Packs dieses Agenten, nur eigene, und nie den privaten des Owners", async () => {
    const { schalte } = aufbau();
    expect((await schalte("alt", { personal: false }, false)).status).toBe(403);
    expect((await schalte("nicht-da", { personal: false })).status).toBe(404);
    expect((await schalte("shared-pack", { personal: true })).status).toBe(404);
    expect((await schalte("alt", { personal: "ja" })).status).toBe(400);
    expect((await schalte("working-with-this-owner", { personal: false })).status).toBe(404);
  });
});
