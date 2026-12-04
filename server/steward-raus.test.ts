// DER STEWARD IST AUS FLEET (seit 2026-12-03, als eigener Land). Was das für jeden heißt, der mit Fleet spricht:
// kein Boot legt ein Steward-Token an, ein altes aus fleet.json öffnet nichts mehr und fällt beim nächsten Speichern weg, und jede Tür,
// die der Steward hatte, antwortet dem Owner 404, wie jeder Pfad, den es nicht gibt.
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

// jede Tür, die der Steward hatte, mit ihrer Methode
const STEWARD_TUEREN = [
  get("/api/steward/token"), get("/api/steward/sessions"), get("/api/steward/digest"), get("/api/steward/journal"),
  post("/api/steward/send", { slot: 1, text: "Mach weiter." }), post("/api/steward/autos", {}), post("/api/steward/journal", { text: "Probe" }),
];

describe("kein Steward-Token", () => {
  test("ein frischer Boot schreibt kein stewardToken nach fleet.json", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Sitz" }), "save"]);
    expect(opened?.status).toBe(200);
    const state = persisted(f);
    expect(Object.keys(state)).not.toContain("stewardToken");
    // die Probe sieht die Datei, die der Server schrieb: das Owner-Token und der Sitz stehen darin
    expect((state.slots as Record<string, unknown>)["1"]).toBeTruthy();
  }, LIFE_DEADLINE_MS * 2);

  test("ein stewardToken aus einem älteren fleet.json öffnet nichts (401) und fällt beim nächsten Speichern weg", async () => {
    const f = fixture();
    await life(f, ["save"]);
    const file = join(f.state, "fleet.json");
    const alt = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>, stewardToken: alt }));
    expect(persisted(f).stewardToken).toBe(alt);
    const [sitzungen, steward, owner] = await life(f, [{ ...get("/api/sessions"), token: alt }, { ...get("/api/steward/sessions"), token: alt },
      get("/api/sessions"), "save"]);
    expect(sitzungen?.status).toBe(401);
    expect(steward?.status).toBe(401);
    // das Owner-Token aus derselben Datei gilt weiter
    expect(owner?.status).toBe(200);
    expect(Object.keys(persisted(f))).not.toContain("stewardToken");
  }, LIFE_DEADLINE_MS * 3);
});

describe("keine Steward-Tür", () => {
  test("jede Steward-Route antwortet dem Owner 404, wie ein Pfad, den es nie gab", async () => {
    const f = fixture();
    const antworten = await life(f, [...STEWARD_TUEREN, get("/api/gibt-es-nicht")]);
    const vergleich = antworten.at(-1);
    expect(vergleich?.status).toBe(404);
    expect(antworten.slice(0, -1).map((a, i) => [STEWARD_TUEREN[i]!.method, STEWARD_TUEREN[i]!.path, a.status]))
      .toEqual(STEWARD_TUEREN.map((s) => [s.method, s.path, 404]));
  }, LIFE_DEADLINE_MS * 2);
});
