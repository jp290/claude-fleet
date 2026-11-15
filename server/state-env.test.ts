// DIE BINDUNG IM ZUSTANDSORDNER (server/state-rule.ts#loadStateEnv, beim Start geladen von server/state-env.ts): `.env` liegt nach dem Umzug beim Zustand, Bun lädt sie dort nicht
// selbst. Das Modul lädt sie und überschreibt nichts, was schon gesetzt ist.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadStateEnv } from "./state-rule";

const dir = mkdtempSync(join(tmpdir(), "fleet-state-env-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe(".env im Zustandsordner", () => {
  test("setzt nur, was noch fehlt, liest export, Anführungszeichen und Kommentare, und nennt nur Namen", () => {
    writeFileSync(join(dir, ".env"), "# Kommentar\nFLEET_SE_X=aus-datei\nexport FLEET_SE_Y='a b'\nFLEET_SE_Z=\"z\"\n");
    process.env.FLEET_SE_X = "aus-umgebung";
    try {
      expect(loadStateEnv(dir).sort()).toEqual(["FLEET_SE_Y", "FLEET_SE_Z"]);
      expect([process.env.FLEET_SE_X, process.env.FLEET_SE_Y, process.env.FLEET_SE_Z]).toEqual(["aus-umgebung", "a b", "z"]);
    } finally { for (const k of ["FLEET_SE_X", "FLEET_SE_Y", "FLEET_SE_Z"]) delete process.env[k]; }
  });

  test("keine .env: nichts geschieht", () => {
    expect(loadStateEnv(join(dir, "fehlt"))).toEqual([]);
  });
});
