// DER HÜTER-STRICH DER TESTINSTANZEN (testinstanz.sh#ti_log_reap, Richtung Schritt 11: „Jede Art
// Datei hat einen Hüter und eine Lebensdauer“). Die Lebensdauer stand schon (TTL, expiresAt, der
// Ticken in scratch-reap.sh); stumm war nur das Entfernen: down und reap löschten einen
// Instanz-Ordner, ohne dass irgendwo stand, dass und warum. Jetzt loggt jede Entfernung eine Zeile
// in <FLEET_TI_ROOT>/reap.jsonl — dem Wurzelpfad, den die Familie selbst schreibt.
//
// Geprüft wird der reap-Weg Ende zu Ende gegen eine Fixture: ein abgelaufener Zustand, ein toter
// pid, kein Port, --force (der Verbindungs-Blick braucht eine lebende Instanz und gehört e2e/
// scratch-reap-checks.ts). Nur der Fixture-Root wird je gelesen: FLEET_TI_ROOT zeigt auf ihn.
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
const scratch = (name: string): string => { const d = mkdtempSync(join(tmpdir(), `${name}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const script = join(import.meta.dir, "..", "testinstanz.sh");

describe("testinstanz.sh reap: jede Entfernung ist geloggt", () => {
  test("ein abgelaufener Instanz-Ordner fällt, und sein Abgang steht im reap.jsonl des Roots", () => {
    const root = scratch("ti-reap");
    const inst = join(root, "fleet-testinstanz-keeptest");
    mkdirSync(inst, { recursive: true });
    writeFileSync(join(inst, "server.log"), "rot oder grün\n");
    writeFileSync(join(inst, "testinstanz.state"),
      `src=${inst}\nport=\nsock=fleettikeeptest\ndir=${inst}\npid=999999\nstarted=1\nexpiresAt=${Math.floor(Date.now() / 1000) - 3600}\n`);
    const out = execFileSync("sh", [script, "reap", "--force"],
      { encoding: "utf8", env: { ...process.env, FLEET_TI_ROOT: root } });
    expect(out).toContain(`removed ${inst}`);
    expect(existsSync(inst)).toBe(false);
    const reap = join(root, "reap.jsonl");
    expect(existsSync(reap)).toBe(true);
    const rows = readFileSync(reap, "utf8").trim().split("\n").map((l) => JSON.parse(l) as {
      ts: number; path: string; kind: string; who: string;
    });
    expect(rows.length).toBe(1);
    expect(rows[0].path).toBe(inst);
    expect(rows[0].kind).toBe("testinstanz-reap");
    expect(rows[0].who).toBe("fleet");
    expect(typeof rows[0].ts).toBe("number");
  });

  test("was nicht abgelaufen ist, bleibt stehen und loggt nichts", () => {
    const root = scratch("ti-reap");
    const inst = join(root, "fleet-testinstanz-keeptest");
    mkdirSync(inst, { recursive: true });
    writeFileSync(join(inst, "testinstanz.state"),
      `src=${inst}\nport=\nsock=fleettikeeptest\ndir=${inst}\npid=999999\nstarted=1\nexpiresAt=${Math.floor(Date.now() / 1000) + 3600}\n`);
    execFileSync("sh", [script, "reap"], { encoding: "utf8", env: { ...process.env, FLEET_TI_ROOT: root } });
    expect(existsSync(inst)).toBe(true);
    expect(existsSync(join(root, "reap.jsonl"))).toBe(false);
  });
});
