// EIN MERGE-CHECK, DEN NIEMAND MEHR FÜHRT, SAGT ES (Mangel 380). Ein Check läuft als Kind des Servers (server.ts#startBranchCheck), und was
// lief, wusste nur dessen Speicher (branchCheckRuns). Am 14.11. beendete der Watchdog srv mitten in einem Check: das Kind starb mit, schrieb keine
// Zeile in merge-checks.jsonl, und nichts sagte, dass er weg war — die Wache der Orchestratorin wartete 100 Minuten auf ein Urteil, das nie kam.
// Jetzt legt der Server beim Start eines Checks eine Laufmarke neben das Ledger (<git-common-dir>/merge-checks.laufend/<pid>.json) und nimmt sie
// weg, wenn das Kind endet. Endet es ohne eigene Zeile, oder findet der nächste Start eine Marke, deren Prozess nicht mehr lebt, schreibt der
// Server die Zeile selbst: Urteil „lost“, nicht mergebar, exit 3 (server/branches.ts#checkVerdictOf liest das als „nicht prüfbar“ mit Grund),
// und der Grund sagt, woran der Check starb. Das Board, GET /api/branches und `./ctl.sh status` lesen dieselbe Zeile.
// Die Zeile entsteht nur, wenn seit dem Start des Laufs keine Zeile für seinen Branch kam: ein Check, der sein Urteil schrieb und dann starb,
// bleibt bei seinem Urteil.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MARKEN_ORDNER = "merge-checks.laufend";
export const LEDGER = "merge-checks.jsonl";

export interface LaufMarke { branch: string; tip: string; base: string; pid: number; startedAt: number; server: number; repair?: boolean }

const markeDatei = (common: string, pid: number): string => join(common, MARKEN_ORDNER, `${pid}.json`);

export function markeSetzen(common: string, m: LaufMarke): void {
  mkdirSync(join(common, MARKEN_ORDNER), { recursive: true });
  const ziel = markeDatei(common, m.pid);
  writeFileSync(`${ziel}.tmp`, JSON.stringify(m), { mode: 0o600 });
  renameSync(`${ziel}.tmp`, ziel);
}

function gueltig(v: unknown): v is LaufMarke {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return typeof m.branch === "string" && typeof m.tip === "string" && typeof m.base === "string"
    && Number.isInteger(m.pid) && (m.pid as number) > 0 && typeof m.startedAt === "number" && typeof m.server === "number";
}

// die Marken eines Repos; eine zerrissene Datei ist keine Marke und bleibt liegen, bis jemand sie ansieht
export function markenLesen(common: string): LaufMarke[] {
  let namen: string[];
  try { namen = readdirSync(join(common, MARKEN_ORDNER)); } catch { return []; }
  return namen.filter((n) => /^\d+\.json$/.test(n)).flatMap((n) => {
    try {
      const v: unknown = JSON.parse(readFileSync(join(common, MARKEN_ORDNER, n), "utf8"));
      return gueltig(v) ? [v] : [];
    } catch { return []; }
  });
}

// schrieb der Lauf seit seinem Start eine Zeile für seinen Branch? Gleich, welchen Tip sie nennt: der Check liest die Spitze selbst (sie kann
// sich seit dem Start bewegt haben), und ein Abbruch vor dem Lesen der Spitze schreibt eine Zeile ohne Tip. Nur Zeilen, die den Branch-Namen
// tragen, werden geparst: das Ledger ist groß
export function zeileDa(ledger: string, m: LaufMarke): boolean {
  const name = JSON.stringify(m.branch);
  return ledger.split("\n").some((l) => {
    if (!l.includes(name)) return false;
    try {
      const r = JSON.parse(l) as Record<string, unknown>;
      return r.branch === m.branch && typeof r.at === "number" && r.at >= m.startedAt;
    } catch { return false; }
  });
}

export function verlustZeile(m: LaufMarke, grund: string, jetzt: number): Record<string, unknown> {
  const seit = new Date(m.startedAt).toTimeString().slice(0, 5);
  return { at: jetzt, branch: m.branch, base: m.base, tip: m.tip, ...(m.repair ? { repair: true } : {}), verdict: "lost", mergeable: false, exit: 3,
    why: `verloren: der Check (pid ${m.pid}, seit ${seit}) endete ohne Urteil — ${grund}; neu prüfen`,
    lost: { pid: m.pid, startedAt: m.startedAt, server: m.server } };
}

// DER ABSCHLUSS EINES LAUFS: ohne eigene Zeile seit dem Start schreibt er die Verlustzeile, dann geht die Marke. Die Zeile kommt vor dem Löschen:
// endet der Server dazwischen, findet der nächste Start die Marke und die Zeile, und es bleibt bei einer.
export function abschliessen(common: string, m: LaufMarke, grund: string, jetzt = Date.now()): Record<string, unknown> | null {
  let ledger = "";
  try { ledger = readFileSync(join(common, LEDGER), "utf8"); } catch { /* noch kein Ledger: also auch keine Zeile dieses Laufs */ }
  let zeile: Record<string, unknown> | null = null;
  if (!zeileDa(ledger, m)) {
    zeile = verlustZeile(m, grund, jetzt);
    appendFileSync(join(common, LEDGER), `${JSON.stringify(zeile)}\n`);
  }
  rmSync(markeDatei(common, m.pid), { force: true });
  return zeile;
}

// LEBT DER CHECK NOCH? Die pid allein reicht nicht: nach einem Neustart kann sie längst einem anderen Prozess gehören. Darum muss ihre
// Kommandozeile die eines Checks sein (ci/merge-check.ts oder server/pruefbefehl-lauf.ts); gelesen wird sie, nie ausgegeben.
export function checkLebt(pid: number): boolean {
  try { process.kill(pid, 0); } catch { return false; }
  const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "args="], { stdout: "pipe", stderr: "ignore" });
  return ps.exitCode === 0 && /(?:^|\/)ci\/merge-check\.ts\b|pruefbefehl-lauf\.ts\b/.test(ps.stdout.toString());
}
