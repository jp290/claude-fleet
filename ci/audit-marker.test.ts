// DIE AUDIT-MARKE DES HELFER-DAEMONS (helper-daemon/daemon.ts#auditMarker*): solange ein Audit-Job
// des Daemons läuft, bleibt <CI_HOME>/busy/audit frisch (pid, Zeitpunkt, Count) — die Gegenseite der
// Sperre, die ci/merge-check-run.sh liest (wartet) und e2e-isolated.sh liest (weist Handläufe ab).
// Hier wird der Lebenszyklus am echten Code geprüft: hoch mit einem Job, zählen bei mehreren,
// runter und weg, wenn der letzte endet, frisch durch den Takt.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditJobsRunning, auditMarkerDown, auditMarkerPath, auditMarkerTouch, auditMarkerUp, isAuditKind, tick,
  type HelperConfig } from "../helper-daemon/daemon";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// die Marke braucht von der Konfiguration nur den Pid-Datei-Pfad; der Rest der Felder ist hier ohne Leser
const cfgFor = (ciHome: string): HelperConfig =>
  ({ mergeCheckPidFile: join(ciHome, "ci", "active") }) as unknown as HelperConfig;

describe("die Audit-Marke des Daemons", () => {
  test("sie liegt neben der Check-Marke, unter busy/", () => {
    const home = mkdtempSync(join(tmpdir(), "audit-marker-")); dirs.push(home);
    expect(auditMarkerPath(cfgFor(home))).toBe(join(home, "ci", "busy", "audit"));
  });
  test("ein Audit: die Marke steht, trägt pid und Count 1, und bleibt durch den Takt frisch", async () => {
    const home = mkdtempSync(join(tmpdir(), "audit-marker-")); dirs.push(home);
    const cfg = cfgFor(home);
    auditMarkerUp(cfg);
    const p = auditMarkerPath(cfg);
    expect(existsSync(p)).toBe(true);
    expect(auditJobsRunning()).toBe(1);
    const [pid, ts, count] = readFileSync(p, "utf8").trim().split(" ");
    expect(Number(pid)).toBe(process.pid);
    expect(Number(count)).toBe(1);
    expect(Math.abs(Number(ts) * 1000 - Date.now())).toBeLessThan(5_000);
    const m0 = statSync(p).mtimeMs;
    await Bun.sleep(30);
    auditMarkerTouch(cfg);
    expect(statSync(p).mtimeMs).toBeGreaterThanOrEqual(m0);
    expect(auditJobsRunning()).toBe(1); // der Takt ändert den Count nicht
  });
  test("zwei Audits zählen hoch, ein Ende zählt runter, das letzte löscht", () => {
    const home = mkdtempSync(join(tmpdir(), "audit-marker-")); dirs.push(home);
    const cfg = cfgFor(home);
    while (auditJobsRunning() > 0) auditMarkerDown(cfg); // der Zähler lebt prozessweit, der Vortest hat ihn bei 1 gelassen
    auditMarkerUp(cfg);
    auditMarkerUp(cfg);
    expect(auditJobsRunning()).toBe(2);
    expect(readFileSync(auditMarkerPath(cfg), "utf8").trim().split(" ")[2]).toBe("2");
    auditMarkerDown(cfg);
    expect(auditJobsRunning()).toBe(1);
    expect(existsSync(auditMarkerPath(cfg))).toBe(true);
    auditMarkerDown(cfg);
    expect(auditJobsRunning()).toBe(0);
    expect(existsSync(auditMarkerPath(cfg))).toBe(false);
    auditMarkerDown(cfg); // ein fünftes Ende ohne Lauf ist still
    expect(auditJobsRunning()).toBe(0);
    expect(existsSync(auditMarkerPath(cfg))).toBe(false);
  });
  test("ein Ordner, der sich nicht schreiben lässt, beendet nichts", () => {
    const home = mkdtempSync(join(tmpdir(), "audit-marker-")); dirs.push(home);
    const cfg = { mergeCheckPidFile: join(home, "ci", "active") } as unknown as HelperConfig;
    while (auditJobsRunning() > 0) auditMarkerDown(cfg); // der Zähler lebt prozessweit
    // busy als DATEI statt Ordner: der mkdirSync der Marke scheitert, der Lauf läuft weiter
    mkdirSync(join(home, "ci"), { recursive: true });
    writeFileSync(join(home, "ci", "busy"), "");
    auditMarkerUp(cfg);
    auditMarkerDown(cfg);
    expect(auditJobsRunning()).toBe(0);
  });
  test("der Takt hält die Marke frisch, auch wenn er sonst nichts tut", async () => {
    const home = mkdtempSync(join(tmpdir(), "audit-marker-")); dirs.push(home);
    const cfg = cfgFor(home);
    auditMarkerUp(cfg);
    // die Marke künstlich altern, wie nach einer Pause des Takts — nur work/tick schreibt sie wieder frisch
    writeFileSync(auditMarkerPath(cfg), `${process.pid} ${Math.floor(Date.now() / 1000) - 120} 1\n`);
    // das Portal ist unerreichbar — egal: das Auffrischen liegt VOR jedem Fragen an die Flotte,
    // was der Takt sonst treibt, darf die Marke nicht überaltern lassen
    await tick(cfg, { offUntil: 0, lastMode: "" }).catch(() => {});
    const ts = Number(readFileSync(auditMarkerPath(cfg), "utf8").trim().split(" ")[1]);
    expect(Math.abs(ts * 1000 - Date.now())).toBeLessThan(5_000);
    auditMarkerDown(cfg);
  });
  test("ein Audit ist kind audit oder kindlos, kein command, keine lane-suite", () => {
    expect(isAuditKind("audit")).toBe(true);
    expect(isAuditKind(undefined)).toBe(true);
    expect(isAuditKind("command")).toBe(false);
    expect(isAuditKind("lane-suite")).toBe(false);
    expect(isAuditKind("daemon-update")).toBe(false);
  });
});
