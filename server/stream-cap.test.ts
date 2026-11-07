// DIE LEBENSDAUER DES SITZ-STROMS (server/stream-cap.ts, Richtung Schritt 11, Mangel 171): der
// Pane-Strom `streams/s<slot>-<openedAt>-<hash>.raw` wächst über `cat >>` ohne Kappe — ein pi-Sitz,
// der bei jeder Größenänderung neu malt, bläht ihn unbegrenzt. Die Kappe fällt die ältesten Bytes
// bis zur nächsten ZEILENGRENZE (ein Ledger wird nur als ganze Zeilen gelesen), schreibt den Schwanz
// atomar zurück und loggt jeden Abgang als Zeile im übergebenen reap-Ledger (0600). Gelesen wird
// nur das Schwanzfenster (Kappe + eine Max-Zeile), nie die ganze Datei.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneStreamFile, streamMax } from "./stream-cap";

const dirs: string[] = [];
const scratch = (name: string): string => { const d = mkdtempSync(join(tmpdir(), `${name}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const line = (n: number): string => `zeile ${String(n).padStart(4, "0")} ${"x".repeat(1050)}\n`;
const MAX = 2500;

const reapRows = (log: string): { ts: number; path: string; bytes: number; kind: string }[] =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as { ts: number; path: string; bytes: number; kind: string }) : [];

describe("stream-cap: der Sitz-Strom hat eine Kappe", () => {
  test("über der Kappe fallen nur ganze Zeilen am Kopf, der Abgang steht im reap-Ledger", () => {
    const dir = scratch("stream-cap");
    const file = join(dir, "s1-1-abcdef.raw");
    const log = join(dir, "reap.jsonl");
    const lines = [1, 2, 3, 4, 5, 6].map(line).join("");
    writeFileSync(file, lines);
    const out = pruneStreamFile(file, MAX, log);
    const kept = readFileSync(file, "utf8");
    expect(kept.length).toBeLessThanOrEqual(MAX);
    // der Schwanz ist ein Suffix des Originals und beginnt mit einer ganzen Zeile: jede Zeile des
    // Originals steht ganz oder gar nicht drin
    expect(lines.endsWith(kept)).toBe(true);
    for (const l of kept.slice(0, -1).split("\n")) expect(lines.includes(l)).toBe(true);
    expect(kept).toContain(line(6).trim());
    expect(out.removed).toBe(lines.length - kept.length);
    expect(out.removed).toBeGreaterThan(0);
    const rows = reapRows(log);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ path: file, kind: "stream-prune" });
    expect(rows[0].bytes).toBe(out.removed);
    expect(statSync(log).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  test("unter der Kappe bleibt alles, und nichts wird geloggt", () => {
    const dir = scratch("stream-cap");
    const file = join(dir, "s1-1-abcdef.raw");
    const log = join(dir, "reap.jsonl");
    writeFileSync(file, line(1) + line(2));
    const out = pruneStreamFile(file, MAX, log);
    expect(out.removed).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(line(1) + line(2));
    expect(existsSync(log)).toBe(false);
  });

  test("Kappe 0 schaltet aus: nichts fällt, nichts wird geloggt", () => {
    const dir = scratch("stream-cap");
    const file = join(dir, "s1-1-abcdef.raw");
    const log = join(dir, "reap.jsonl");
    writeFileSync(file, line(1) + line(2) + line(3) + line(4));
    const out = pruneStreamFile(file, 0, log);
    expect(out.removed).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(line(1) + line(2) + line(3) + line(4));
    expect(existsSync(log)).toBe(false);
  });

  test("eine Riesenzeile ohne Zeilenumbruch wird auf die letzten Kappe-Bytes gekürzt statt behalten", () => {
    const dir = scratch("stream-cap");
    const file = join(dir, "s1-1-abcdef.raw");
    const log = join(dir, "reap.jsonl");
    const giant = "g".repeat(MAX + 7000);
    writeFileSync(file, giant);
    const out = pruneStreamFile(file, MAX, log);
    expect(out.removed).toBe(7000);
    expect(readFileSync(file, "utf8")).toBe("g".repeat(MAX));
    expect(reapRows(log).length).toBe(1);
  });

  test("streamMax liest die Umgebung zur Laufzeit: Standard 4 MiB, Env gewinnt, 0 = aus", () => {
    expect(streamMax({})).toBe(4 * 1024 * 1024);
    expect(streamMax({ FLEET_STREAM_MAX_BYTES: "12345" })).toBe(12345);
    expect(streamMax({ FLEET_STREAM_MAX_BYTES: "0" })).toBe(0);
    expect(streamMax({ FLEET_STREAM_MAX_BYTES: "keine-zahl" })).toBe(0);
  });
});
