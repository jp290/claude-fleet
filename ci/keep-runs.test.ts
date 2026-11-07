// DIE LEBENSDAUER DER MERGE-CHECK-LÄUFE (ci/keep-runs.sh, aufgerufen von ci/merge-check-run.sh).
// Mangel 186 (Richtung Schritt 11, „Jede Art Datei hat einen Hüter und eine Lebensdauer“): der
// Check behielt 20 ganze Bäume (~115 MB je Lauf) plus 20 Scratch-Ordner, rund 3,2 GB am Workhorse.
// Die Regel: die Logs der letzten <keep-logs> Läufe bleiben (ein rotes Instanzverzeichnis liegt im
// Scratch, die Rückschau liest die Logs), aber `tree/` und der Scratch-Ordner nur der letzten
// <keep-trees>. Jeder Abgang steht als Zeile in <runs-dir>/reap.jsonl.
//
// Geprüft wird das SKRIPT selbst, mit Fixture-Verzeichnissen und gesetzten mtimes — nicht die
// Namen echte Läufe tragen. `ls -1dt` ist die Sortierung, die auch merge-check-run.sh heute nutzt.
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
const scratch = (name: string): string => { const d = mkdtempSync(join(tmpdir(), `${name}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const DAY = 24 * 3600 * 1000;
// ein Lauf k = 1..7: je älter, desto kleiner die Nummer
const makeRun = (root: string, k: number): string => {
  const dir = join(root, `2026110${k}010101-abc${k}0001`);
  mkdirSync(join(dir, "tree"), { recursive: true });
  writeFileSync(join(dir, "jobs"), `job local rc=0\n`);
  writeFileSync(join(dir, "tree", "geklonter-baum"), "x".repeat(1000));
  const at = new Date(Date.now() - (8 - k) * DAY);
  utimesSync(dir, at, at);
  return dir;
};
const makeScratch = (root: string, k: number): string => {
  const dir = join(root, `2026110${k}010101-abc${k}0001`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "server.log"), "rot oder grün");
  const at = new Date(Date.now() - (8 - k) * DAY);
  utimesSync(dir, at, at);
  return dir;
};
const script = join(import.meta.dir, "keep-runs.sh");
const runScript = (...args: string[]): string => execFileSync("sh", [script, ...args], { encoding: "utf8" });
// Prüfung 2, D2: die mtime-Rückstellung darf nicht an GNU-Werkzeugen hängen — am Mac wirft
// `touch -d "@epoch"` (BSD touch lehnt die Form ab) und das `|| true` begrub den Fehler still:
// die Regel fiel aufs alte Verhalten zurück (gemessen 3 Bäume statt 5). Diese Proben spielen die
// BSD-Seite und den Total-Ausfall mit PATH-Stellvertretern durch — auf Linux, wo GNU da ist, wäre
// der Befund sonst unsichtbar. Die Stellvertreter leiten das echte Werkzeug weiter, sie ändern
// nur, welche OPTIONSFORM sie verstehen — genau die Grenze GNU/BSD.
const shimDir = (touchMode: "bsd" | "none", dateMode: "bsd" | "none"): string => {
  const d = mkdtempSync(join(tmpdir(), "keep-runs-shim-"));
  dirs.push(d);
  const stub = (name: string, body: string): void => {
    writeFileSync(join(d, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };
  // touch: BSD kennt -t STAMP, lehnt -d ab; "none" lehnt jede Form ab (der Hüter kann nichts)
  stub("touch", touchMode === "bsd"
    ? `case "$1" in\n  -d) exit 1 ;;\n  -t) shift; exec /usr/bin/touch -t "$@" ;;\n  *) exec /usr/bin/touch "$@" ;;\nesac`
    : `exit 1`);
  // (touch liegt auf macOS nur unter /usr/bin, auf Linux auch dort.)
  // date: BSD formatiert Epoch-Sekunden mit -r, kennt -d "@..." nicht; "none" lehnt beide Formen
  // ab. +%s (der Reap-Zeitstempel) geht in beiden Modi durch. Die -r-Übersetzung delegiert auf
  // GNU -d "@..." — reine Syntax-Übersetzung, Zeitzone bleibt lokal, wie touch -t sie liest. Wo das echte
  // date selbst BSD ist (macOS), geht -r unverändert an es: es kennt -d "@..." nicht.
  stub("date", dateMode === "bsd"
    ? `case "$1" in\n  -d) exit 1 ;;\n  -r) if /bin/date -r 0 +%s >/dev/null 2>&1; then exec /bin/date "$@"; fi; exec /bin/date -d "@$2" "$3" ;;\n  *) exec /bin/date "$@" ;;\nesac`
    : `case "$1" in\n  -d|-r) exit 1 ;;\n  *) exec /bin/date "$@" ;;\nesac`);
  return d;
};
const runScriptShim = (shim: string, ...args: string[]): { stdout: string; stderr: string } => {
  const r = spawnSync("sh", [script, ...args],
    { encoding: "utf8", env: { ...process.env, PATH: `${shim}:${process.env.PATH}` } });
  return { stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

const reapRows = (runs: string): { ts: number; path: string; kind: string }[] => {
  const p = join(runs, "reap.jsonl");
  return existsSync(p) ? readFileSync(p, "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as { ts: number; path: string; kind: string }) : [];
};

describe("keep-runs.sh: die Logs bleiben länger als die Bäume", () => {
  test("keep-logs 4, keep-trees 2: die drei ältesten Läufe fallen ganz, zwei verlieren nur tree/, der Scratch behält die zwei jüngsten", () => {
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const dirsRuns = [1, 2, 3, 4, 5, 6, 7].map((k) => makeRun(runs, k));
    const dirsScratch = [1, 2, 3, 4, 5, 6, 7].map((k) => makeScratch(sc, k));
    const out = runScript(runs, sc, "4", "2");
    // Läufe 1–3: ganz weg (auch ihre Logs — außerhalb von keep-logs)
    for (const d of dirsRuns.slice(0, 3)) expect(existsSync(d)).toBe(false);
    // Läufe 4–5: Logs bleiben, tree/ fällt
    for (const d of dirsRuns.slice(3, 5)) {
      expect(existsSync(join(d, "jobs"))).toBe(true);
      expect(existsSync(join(d, "tree"))).toBe(false);
    }
    // Läufe 6–7: unberührt
    for (const d of dirsRuns.slice(5)) {
      expect(existsSync(join(d, "jobs"))).toBe(true);
      expect(existsSync(join(d, "tree"))).toBe(true);
    }
    // Scratch: nur die zwei jüngsten
    for (const d of dirsScratch.slice(0, 5)) expect(existsSync(d)).toBe(false);
    for (const d of dirsScratch.slice(5)) expect(existsSync(d)).toBe(true);
    // jeder Abgang ist geloggt: 3 ganze Läufe + 2 trees + 5 Scratch = 10 Zeilen
    const rows = reapRows(runs);
    expect(rows.length).toBe(10);
    expect(rows.filter((r) => r.kind === "merge-check-run").length).toBe(3);
    expect(rows.filter((r) => r.kind === "merge-check-tree").length).toBe(2);
    expect(rows.filter((r) => r.kind === "merge-check-scratch").length).toBe(5);
    for (const row of rows) expect(typeof row.path).toBe("string");
    expect(out).toContain("[keep-runs]");
  });

  test("--dry-run entfernt nichts, sagt aber, was fiele", () => {
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const dirsRuns = [1, 2, 3].map((k) => makeRun(runs, k));
    const dirsScratch = [1, 2, 3].map((k) => makeScratch(sc, k));
    const out = runScript(runs, sc, "2", "1", "--dry-run");
    for (const d of [...dirsRuns, ...dirsScratch]) expect(existsSync(d)).toBe(true);
    expect(existsSync(join(runs, "reap.jsonl"))).toBe(false);
    expect(out).toContain("would remove");
  });

  test("keine Grenze hält mehr, als da ist: ein leeres runs-Verzeichnis ist kein Fehler", () => {
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const out = runScript(runs, sc, "20", "5");
    expect(out).toContain("[keep-runs] 0");
  });

  test("40 Läufe, nach je einem ein Durchgang (20/5 wie in Produktion): genau die 5 jüngsten Bäume bleiben", () => {
    // Prüfung 1, D2: das Entfernen von tree/ stellt das mtime des LAUF-Ordners — der frisch
    // beschnittene Lauf rückt bei der mtime-Sortierung des NÄCHSTEN Durchgangs nach vorn und
    // verdrängt die wirklich jüngsten Läufe aus der Baum-Grenze. Gemessen: 3 Bäume statt 5,
    // und die falschen. Dieser Test fährt die reale Folge nach: ein Durchgang je Ankunft.
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const base = Date.now() - 24 * 3600 * 1000; // alle Fixtures in der Vergangenheit, streng steigend
    const all: string[] = [];
    for (let k = 1; k <= 40; k++) {
      const dir = join(runs, `1107${String(k + 20).padStart(4, "0")}-sha${String(k).padStart(4, "0")}`);
      mkdirSync(join(dir, "tree"), { recursive: true });
      writeFileSync(join(dir, "jobs"), "job local rc=0\n");
      writeFileSync(join(dir, "tree", "geklonter-baum"), "x");
      const at = new Date(base + k * 60_000);
      utimesSync(dir, at, at);
      all.push(dir);
      runScript(runs, sc, "20", "5"); // wie in Produktion: der Hüter läuft je Lauf einmal
    }
    const trees = all.filter((d) => existsSync(join(d, "tree")));
    expect(trees).toEqual(all.slice(35)); // genau die 5 jüngsten Läufe (36–40) behalten tree/
    const logs = all.filter((d) => existsSync(d));
    expect(logs).toEqual(all.slice(20)); // die Logs der letzten 20 (21–40)
    const rows = reapRows(runs).filter((r) => r.kind === "merge-check-tree");
    expect(rows.length).toBe(35); // der Band sammelt über alle Durchgänge: Läufe 1–35 verlieren ihren Baum, je genau EINMAL
  });

  test("BSD-Werkzeuge (PATH-Stellvertreter: touch ohne -d, date ohne -d @): genau die 5 jüngsten Bäume bleiben (Prüfung 2, D2)", () => {
    // die gleiche reale Folge wie oben, aber die Werkzeuge verstehen nur die BSD-Form — dort,
    // wo das alte touch -d "@epoch" still scheiterte, muss die Rückstellung es weiter tun.
    const shim = shimDir("bsd", "bsd");
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const base = Date.now() - 24 * 3600 * 1000;
    const all: string[] = [];
    for (let k = 1; k <= 40; k++) {
      const dir = join(runs, `1107${String(k + 20).padStart(4, "0")}-sha${String(k).padStart(4, "0")}`);
      mkdirSync(join(dir, "tree"), { recursive: true });
      writeFileSync(join(dir, "jobs"), "job local rc=0\n");
      writeFileSync(join(dir, "tree", "geklonter-baum"), "x");
      const at = new Date(base + k * 60_000);
      utimesSync(dir, at, at);
      all.push(dir);
      runScriptShim(shim, runs, sc, "20", "5");
    }
    const trees = all.filter((d) => existsSync(join(d, "tree")));
    expect(trees).toEqual(all.slice(35)); // genau die 5 jüngsten Läufe (36–40) behalten tree/
    const logs = all.filter((d) => existsSync(d));
    expect(logs).toEqual(all.slice(20)); // die Logs der letzten 20 (21–40)
  });

  test("kann der Hüter das mtime nicht zurückstellen, sagt er es in seiner Zeile und der Schnitt bleibt getan (Prüfung 2, D2)", () => {
    // ein Schritt, der scheitern kann, darf nicht still scheitern: hier stellt date den Stempel,
    // aber touch lehnt JEDE Form ab — die Rückstellung scheitert je Baum, und der Hüter muss es
    // in einer Zeile mit dem Pfad sagen, statt es mit || true zu begraben.
    const shim = shimDir("none", "bsd");
    const runs = scratch("keep-runs");
    const sc = scratch("keep-scratch");
    const base = Date.now() - 24 * 3600 * 1000;
    const cut: string[] = [];
    for (let k = 1; k <= 8; k++) {
      const dir = join(runs, `1107${String(k + 20).padStart(4, "0")}-sha${String(k).padStart(4, "0")}`);
      mkdirSync(join(dir, "tree"), { recursive: true });
      writeFileSync(join(dir, "jobs"), "job local rc=0\n");
      writeFileSync(join(dir, "tree", "geklonter-baum"), "x");
      const at = new Date(base + k * 60_000);
      utimesSync(dir, at, at);
      if (k <= 3) cut.push(dir); // bei 20/5 über 8 Läufen verlieren die drei ältesten ihren Baum
    }
    const { stdout, stderr } = runScriptShim(shim, runs, sc, "20", "5");
    expect(stdout).toContain("[keep-runs] 3 removed"); // der Schnitt bleibt getan, nichts bricht ab
    for (const d of cut) expect(stderr).toContain(`cannot restore mtime of ${d}`);
    expect(existsSync(join(runs, "reap.jsonl"))).toBe(true); // der Hüter regiert weiter
  });
});
