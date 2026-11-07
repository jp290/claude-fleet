// Die Lebensdauer der Archiv-Stufe (server/persist.ts#rotateEventLog): x.jsonl.archive wuchs mit jeder
// Rotation um eine ganze Generation und hatte keinen Hüter — Richtung Schritt 11 („Jede Art Datei hat
// einen Hüter und eine Lebensdauer“). Der Deckel: nach einem Archiv-Anhang fallen die ältesten Bytes bis
// zur nächsten Zeilengrenze heraus, und jeder Abgang steht als Zeile in <file>.reap.jsonl (0600, neben
// dem Ledger, in dem Pfad, den Fleet selbst geschrieben hat).
//
// Env VOR dem Import: ein eigener Prozess je Testdatei, damit die Schwellen dieses Laufs gelten und
// die von persist.test.ts (Standardwerte) unberührt bleiben.
process.env.FLEET_AUDIT_ROTATE_BYTES = "1000";
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEvent, archiveCap, AUDIT_ROTATE_BYTES } from "./persist";

const dir = mkdtempSync(join(tmpdir(), "fleet-persist-reap-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Jede Ereigniszeile trägt ein Polster in Höhe der Schwelle (Muster aus persist.test.ts): jedes Anhängen
// findet die Datei über der Schwelle und dreht, egal welche Umgebung gilt.
const ev = (n: number) => ({ n, p: "x".repeat(AUDIT_ROTATE_BYTES) });
const lineOf = (n: number) => `${JSON.stringify(ev(n))}\n`;
const CAP = 2500;

describe("appendEvent: der Deckel auf der Archiv-Stufe", () => {
  const archFile = join(dir, "capped.jsonl");
  const archivePath = `${archFile}.archive`;
  const reapPath = `${archFile}.reap.jsonl`;

  test("über dem Deckel hält das Archiv nur noch den jüngsten Schwanz, jeder Abgang ist geloggt", async () => {
    process.env.FLEET_ARCHIVE_MAX_BYTES = String(CAP);
    writeFileSync(archFile, lineOf(0));
    for (let n = 1; n <= 6; n++) await appendEvent(archFile, ev(n));
    // der Deckel gilt nach JEDEM Archiv-Anhang: sechs Appends, das Archiv wurde mindestens viermal gedreht
    expect(statSync(archivePath).size).toBeLessThanOrEqual(CAP);
    expect(existsSync(reapPath)).toBe(true);
    const reap = readFileSync(reapPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(reap.length).toBeGreaterThanOrEqual(2);
    for (const row of reap) {
      expect(row.kind).toBe("archive-prune");
      expect(row.path).toBe(archivePath);
      expect(row.bytes).toBeGreaterThan(0);
      expect(typeof row.ts).toBe("number");
    }
    expect(statSync(reapPath).mode & 0o777).toBe(0o600);
  });

  test("der Deckel wirft nur die ältesten Zeilen: die Generationen halten eine lückenlose Endfolge", async () => {
    const gens = (existsSync(archivePath) ? readFileSync(archivePath, "utf8") : "")
      + readFileSync(`${archFile}.1`, "utf8") + readFileSync(archFile, "utf8");
    const ns = gens.trim().split("\n").map((l) => (JSON.parse(l) as { n: number }).n);
    expect(ns.length).toBeGreaterThan(0);
    // zusammenhängend (kein Loch in der Mitte) und das jüngste Ereignis steht am Ende
    for (let i = 1; i < ns.length; i++) expect(ns[i]).toBe(ns[i - 1] + 1);
    expect(ns[ns.length - 1]).toBe(6);
  });

  test("ein Deckel von 0 schaltet die Kappung aus: nichts fällt, nichts wird geloggt", async () => {
    process.env.FLEET_ARCHIVE_MAX_BYTES = "0";
    const offFile = join(dir, "uncapped.jsonl");
    writeFileSync(offFile, lineOf(0));
    for (let n = 1; n <= 3; n++) await appendEvent(offFile, ev(n));
    expect(existsSync(`${offFile}.archive`)).toBe(true);
    expect(statSync(`${offFile}.archive`).size).toBeGreaterThan(CAP);
    expect(existsSync(`${offFile}.reap.jsonl`)).toBe(false);
    process.env.FLEET_ARCHIVE_MAX_BYTES = String(CAP);
  });

  test("archiveCap liest die Umgebung zur Laufzeit: Standard 20 MiB, Env gewinnt", () => {
    delete process.env.FLEET_ARCHIVE_MAX_BYTES;
    expect(archiveCap()).toBe(20_000_000);
    process.env.FLEET_ARCHIVE_MAX_BYTES = "1234";
    expect(archiveCap()).toBe(1234);
    process.env.FLEET_ARCHIVE_MAX_BYTES = String(CAP);
  });
});
