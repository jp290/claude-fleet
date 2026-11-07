// DIE LEBENSDAUER DER SPUR (e2e/trail-emit.ts#trailPrune). `e2e-trail/` wuchs ohne Ende (1,6 GB am
// Mac, Richtung Schritt 11 „Jede Art Datei hat einen Hüter und eine Lebensdauer“): ein Lauf schreibt
// eine Datei je Lauf und nichts nahm je eine weg. Der Hüter räumt beim Öffnen des nächsten Laufs:
// eine Spurdatei bleibt, wenn sie jung genug ist (14 Tage) ODER unter den jüngsten KEEP liegt —
// gezählt wird nach mtime, die jüngste zuerst. Nur Dateien mit dem Laufnamen-Muster
// (suite-YYYYMMDDTHHMMSSZ-pid.jsonl) kommen je in Frage: nichts anderes im Verzeichnis wird je
// angefasst, und jeder Abgang steht als Zeile in <dir>/reap.jsonl (0600).
//
// Die Schwellen liest trailPrune zur LAUFZEIT aus der Umgebung, damit die Fälle hier sie umstellen
// können, ohne einen eigenen Prozess je Fall zu brauchen.
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trailPrune } from "../e2e/trail-emit";

const dirs: string[] = [];
const scratch = (name: string): string => { const d = mkdtempSync(join(tmpdir(), `${name}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const DAY = 24 * 3600 * 1000;
const run = (dir: string, name: string, bytes: number, ageMs: number): string => {
  const p = join(dir, name);
  writeFileSync(p, "x".repeat(bytes));
  const at = new Date(Date.now() - ageMs);
  utimesSync(p, at, at);
  return p;
};

const reapRows = (dir: string): { ts: number; path: string; bytes: number; kind: string }[] => {
  const p = join(dir, "reap.jsonl");
  return existsSync(p) ? readFileSync(p, "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as { ts: number; path: string; bytes: number; kind: string }) : [];
};

describe("trailPrune: die Spur hat einen Hüter", () => {
  test("älter als die Aufbewahrung fällt, Frisches bleibt; jeder Abgang steht im reap.jsonl", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "0"; // nur das Alter zählt — die Zahlgrenze hielte in einem kleinen Verzeichnis alles
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
    const dir = scratch("trail-prune");
    const alt1 = run(dir, "isolated-20261001T120000Z-101.jsonl", 500, 20 * DAY);
    const alt2 = run(dir, "isolated-20261002T120000Z-102.jsonl", 700, 19 * DAY);
    const frisch = run(dir, "isolated-20261107T120000Z-103.jsonl", 300, 3600 * 1000);
    const out = trailPrune(dir);
    expect(out.removed.sort()).toEqual([alt1, alt2].sort());
    expect(out.bytes).toBe(1200);
    expect(existsSync(frisch)).toBe(true);
    const rows = reapRows(dir);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.kind).toBe("trail-prune");
      expect([alt1, alt2]).toContain(row.path);
      expect(row.bytes).toBeGreaterThan(0);
      expect(typeof row.ts).toBe("number");
    }
    expect(statSync(join(dir, "reap.jsonl")).mode & 0o777).toBe(0o600);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
  });

  test("die Zahlgrenze hält die jüngsten KEEP, das Alter hält das Frische: nur der älteste Rest fällt", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "2";
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
    const dir = scratch("trail-prune");
    const a = run(dir, "isolated-20261101T120000Z-1.jsonl", 100, 20 * DAY); // außerhalb des Alters, außerhalb der Zahlgrenze
    const b = run(dir, "isolated-20261102T120000Z-2.jsonl", 100, 19 * DAY); // außerhalb des Alters, von der Zahlgrenze gehalten
    const c = run(dir, "isolated-20261103T120000Z-3.jsonl", 100, 3600 * 1000); // vom Alter gehalten
    const out = trailPrune(dir);
    expect(out.removed).toEqual([a]);
    expect(existsSync(b)).toBe(true);
    expect(existsSync(c)).toBe(true);
    expect(reapRows(dir).length).toBe(1);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
  });

  test("die Zahlgrenze schützt auch vor dem Alter: die jüngsten KEEP bleiben, mag der Rest noch so alt sein", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "2";
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
    const dir = scratch("trail-prune");
    const a = run(dir, "isolated-20260901T120000Z-1.jsonl", 100, 40 * DAY);
    const b = run(dir, "isolated-20260902T120000Z-2.jsonl", 100, 40 * DAY);
    const c = run(dir, "isolated-20260903T120000Z-3.jsonl", 100, 40 * DAY);
    const d = run(dir, "isolated-20260904T120000Z-4.jsonl", 100, 40 * DAY);
    const out = trailPrune(dir);
    expect(out.removed.sort()).toEqual([a, b].sort());
    expect(existsSync(c)).toBe(true);
    expect(existsSync(d)).toBe(true);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
  });

  test("0 schaltet die Grenze aus: nichts fällt, auch nichts Junges (Prüfung 1, D3)", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "0";
    process.env.FLEET_E2E_TRAIL_RETENTION_H = "0"; // beider Grenzen aus — der Hüter ruht
    const dir = scratch("trail-prune");
    for (let i = 0; i < 50; i++) run(dir, `isolated-20261107T1${String(i).padStart(2, "0")}000Z-${i}.jsonl`, 100, i * 60_000);
    const out = trailPrune(dir);
    expect(out.removed).toEqual([]); // „0 = aus, nie ‚behalte nichts'“ — auch nicht bei 50 Dateien
    expect(reapRows(dir).length).toBe(0);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
  });

  test("Unlesbares lässt den Hüter verweigern: nichts fällt, eine Zeile nennt den Wert (Prüfung 2, D3)", () => {
    // ein Unlesbares („14d“) zählt nicht mehr still als aus — Verweigern entfernt weniger, als
    // den Standard zu nehmen, und die Zeile sagt, welchen Wert der Hüter nicht lesen konnte.
    // Hier würde KEEP=2 allein die zwei ältesten entfernen; die Verweigerung einer Grenze ruht
    // ganz: keine Grenze urteilt, solange eine unlesbar ist.
    const capture = (fn: () => void): string => {
      const lines: string[] = [];
      const orig = console.error;
      console.error = (...a: unknown[]): void => { lines.push(a.map(String).join(" ")); };
      try { fn(); } finally { console.error = orig; }
      return lines.join("\n");
    };
    process.env.FLEET_E2E_TRAIL_KEEP = "2";
    process.env.FLEET_E2E_TRAIL_RETENTION_H = "14d"; // unlesbar
    const dir = scratch("trail-prune");
    const files = [
      run(dir, "isolated-20260901T120000Z-1.jsonl", 100, 40 * DAY),
      run(dir, "isolated-20260902T120000Z-2.jsonl", 100, 40 * DAY),
      run(dir, "isolated-20260903T120000Z-3.jsonl", 100, 40 * DAY),
      run(dir, "isolated-20260904T120000Z-4.jsonl", 100, 40 * DAY),
    ];
    let out = { removed: [] as string[] };
    const err = capture(() => { out = trailPrune(dir); });
    expect(out.removed).toEqual([]); // entfernt weniger als der Standard nähme — Verweigern gewinnt
    expect(err).toContain("cannot read FLEET_E2E_TRAIL_RETENTION_H");
    expect(err).toContain("14d");
    for (const p of files) expect(existsSync(p)).toBe(true);
    expect(reapRows(dir).length).toBe(0);
    // und die andere Grenze unlesbar: dieselbe Verweigerung, ihr Name im Wort
    process.env.FLEET_E2E_TRAIL_RETENTION_H = "168";
    process.env.FLEET_E2E_TRAIL_KEEP = "soon"; // unlesbar
    let out2 = { removed: [] as string[] };
    const err2 = capture(() => { out2 = trailPrune(dir); });
    expect(out2.removed).toEqual([]);
    expect(err2).toContain("cannot read FLEET_E2E_TRAIL_KEEP");
    expect(err2).toContain("soon");
    // ein Wert ohne Zahl drin (nur Leerzeichen) ist ebenfalls unlesbar, nicht still Standard
    process.env.FLEET_E2E_TRAIL_KEEP = "300";
    process.env.FLEET_E2E_TRAIL_RETENTION_H = "  ";
    let out3 = { removed: [] as string[] };
    const err3 = capture(() => { out3 = trailPrune(dir); });
    expect(out3.removed).toEqual([]);
    expect(err3).toContain("cannot read FLEET_E2E_TRAIL_RETENTION_H");
    delete process.env.FLEET_E2E_TRAIL_KEEP;
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
  });

  test("Bruchteile von Stunden zählen: 0,5 h sind 30 Minuten, nicht still auf 0 gerundet", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "0";
    process.env.FLEET_E2E_TRAIL_RETENTION_H = "0.5";
    const dir = scratch("trail-prune");
    const frisch = run(dir, "isolated-20261107T120000Z-1.jsonl", 100, 5 * 60_000); // 5 min — bleibt
    const alt = run(dir, "isolated-20261106T120000Z-2.jsonl", 100, 2 * 3600 * 1000); // 2 h — fällt
    const out = trailPrune(dir);
    expect(out.removed).toEqual([alt]);
    expect(existsSync(frisch)).toBe(true);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
  });

  test("gleiche mtime: der Namens-Stempel entscheidet, nicht die Verzeichnis-Reihenfolge (Prüfung 1, D4)", () => {
    // ein wiederhergestelltes Verzeichnis oder vier Dateien in derselben Millisekunde: welche
    // Läufe die Zahlgrenze hält, darf nicht von der readdir-Reihenfolge abhängen — der UTC-Stempel
    // im Namen ist die eigene Zeitordnung der Datei.
    process.env.FLEET_E2E_TRAIL_KEEP = "2";
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
    const dir = scratch("trail-prune");
    // in REVERSE Stempel-Reihenfolge anlegen: tmpfs liefert readdir in umgekehrter Anlage-Reihenfolge,
    // der fehlerhafte Code hält also die readdir-Kopf-Dateien für die jüngsten — hier die ältesten
    // Stempel. So ist der Rot-Befund auch auf Linux deterministisch (am Mac war er es schon).
    const d = run(dir, "isolated-20260904T120000Z-4.jsonl", 100, 40 * DAY);
    const c = run(dir, "isolated-20260903T120000Z-3.jsonl", 100, 40 * DAY);
    const b = run(dir, "isolated-20260902T120000Z-2.jsonl", 100, 40 * DAY);
    const a = run(dir, "isolated-20260901T120000Z-1.jsonl", 100, 40 * DAY);
    const gleiche = new Date(Date.now() - 40 * DAY); // exakt dieselbe mtime erzwingen
    for (const p of [a, b, c, d]) utimesSync(p, gleiche, gleiche);
    const out = trailPrune(dir);
    expect(out.removed.sort()).toEqual([a, b].sort()); // die beiden ÄLTESTEN Stempel fallen
    expect(existsSync(c)).toBe(true);
    expect(existsSync(d)).toBe(true);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
  });

  test("ohne das Laufnamen-Muster wird nichts angefasst: fremde Dateien und das reap.jsonl selbst bleiben", () => {
    process.env.FLEET_E2E_TRAIL_KEEP = "0"; // nur das Alter zählt, sonst hält die Zahlgrenze die eine Spurdatei
    delete process.env.FLEET_E2E_TRAIL_RETENTION_H;
    const dir = scratch("trail-prune");
    run(dir, "isolated-20261001T120000Z-101.jsonl", 500, 20 * DAY); // fällt
    run(dir, "notizen.jsonl", 400, 20 * DAY); // kein Laufname — bleibt
    run(dir, "isolated-20261001-99999.jsonl", 400, 20 * DAY); // ohne T-Stempel — bleibt
    writeFileSync(join(dir, "irgendwas.txt"), "bleib");
    const out = trailPrune(dir);
    expect(out.removed.length).toBe(1);
    expect(existsSync(join(dir, "notizen.jsonl"))).toBe(true);
    expect(existsSync(join(dir, "isolated-20261001-99999.jsonl"))).toBe(true);
    expect(existsSync(join(dir, "irgendwas.txt"))).toBe(true);
    expect(existsSync(join(dir, "reap.jsonl"))).toBe(true);
    delete process.env.FLEET_E2E_TRAIL_KEEP;
  });

  test("state.sh zählt nur Lauf-Dateien: das reap.jsonl des Hüters ist kein Lauf (Prüfung 1, D4)", () => {
    // der Spur-Zähler in state.sh liest dieselben Zeilen-Muster, die auch trail-emit.ts selbst
    // schreibt — hier werden die ECHTEN Zählerzeilen aus state.sh (zur Laufzeit gelesen, nicht
    // nachgebaut) über einem Fixture-Verzeichnis gefahren: 3 Läufe + das reap.jsonl + eine fremde
    // Datei müssen 3 ergeben, nicht 4 und nicht 5.
    const dir = scratch("trail-prune");
    for (const n of ["isolated-20261106T120000Z-11.jsonl", "isolated-20261107T120000Z-12.jsonl",
      "lane-a-20261107T130000Z-13.jsonl", "notizen.jsonl"]) writeFileSync(join(dir, n), "x");
    writeFileSync(join(dir, "reap.jsonl"), "{}\n");
    const stateSh = readFileSync(join(import.meta.dir, "..", "state.sh"), "utf8");
    const from = stateSh.indexOf("run_re = re.compile");
    const to = stateSh.indexOf("print(f\"  check-trail runs", from);
    if (from < 0 || to < 0) throw new Error("state.sh: der Spur-Zähler mit Laufnamen-Muster fehlt oder hat sich verschoben");
    const py = `import re, os, glob\ntd = ${JSON.stringify(dir)}\n${stateSh.slice(from, to).replace(/^[ \t]+/gm, "")}\nprint(len(runs))`;
    const n = execFileSync("python3", ["-c", py], { encoding: "utf8" }).trim();
    expect(n).toBe("3");
  });
});
