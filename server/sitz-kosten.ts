// WAS EIN CLAUDE-SITZ BISHER GEKOSTET HAT, zum API-Preis (nicht das Abo des Owners), Helfer eingeschlossen.
//
// Zwei Quellen, beide von Claude Code selbst, keine gerechnet:
//   - lebend: Fleets Statuszeile (server/kosten-zeile.ts) merkt `cost.total_cost_usd` je Sitzung in <STATE_DIR>/sitz-kosten/<id>.json;
//   - beendet: die `cost-state`-Zeile, die Claude Code beim Ende eines Prozesses ins Transkript schreibt (`totalCostUSD`, `startTime`).
// Beide zählen je ZÄHLER, und ein `startTime` ist ein Zähler. Ein fortgesetztes Gespräch (--resume, ein neu gebauter Pane) setzt ihn je nach
// Version anders fort: 2.1.316 beginnt bei 0 mit neuem startTime, 2.1.322 trägt Betrag, Dauer und startTime weiter (Probe des Prüfers 12.11.:
// 0.0897 bei 31343 ms am Ende, nach dem Resume 0.0897 bei 31565 ms, dann 0.0911 unter demselben startTime). Die Kosten einer Sitzung sind
// darum die Summe über ihre Zähler: je startTime die letzte Zeile, und der lebende Zähler aus der Statuszeile statt seiner eigenen Zeile.
// Welche Zeile seine ist: (a) ein frischer Prozess, at - durationMs liegt am startTime (gemessen: startTime + totalDuration ist auf die
// Sekunde der Schreibzeitpunkt, 4871 von 4871 Transkripten; Probe 13 ms daneben); (b) ein weitergetragener Zähler, der jüngste Lauf, über
// dessen Dauer und Betrag die Statuszeile schon steht; (c) derselbe, nachdem er endete: die gemerkte Zahl ist seine letzte Statuszeile, genau
// sein Betrag bei etwas kürzerer Dauer. Ein zurückgesetzter Zähler beginnt nahe 0 und trifft (b) erst, wenn er den alten in Dauer UND Betrag
// überholt, (c) nur auf den Cent-Bruchteil genau; erst dann fiele der alte Lauf weg (nur auf Versionen, die zurücksetzen).
// Helfer: ihre Dateien unter <id>/subagents/ tragen keine cost-state-Zeile, ihr Modell steht im modelUsage des Hauptprozesses; sie stecken im
// Betrag, und wer ihre Dateien dazurechnete, zählte sie doppelt.
//
// Vom Transkript liest Fleet nur Zeilen mit `"type":"cost-state"`; jede andere Zeile wird nicht geparst und geht nirgendwohin.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export const KOSTEN_ORDNER = "sitz-kosten";
export const kostenOrdner = (stateDir: string): string => join(stateDir, KOSTEN_ORDNER);
/** Wie nah zwei Prozess-Starts liegen müssen, um derselbe Prozess zu sein. Zwei Starts einer Sitzung liegen Minuten auseinander. */
export const GLEICHER_PROZESS_MS = 30_000;
const SITZUNG_RE = /^[A-Za-z0-9-]{1,64}$/;

const shellQuote = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`;
/** DAS STÜCK FÜR DAS --settings DER CLAUDE-ZEILE: Fleets Statuszeile. `bun`: der Bun des Servers; `skript`: server/kosten-zeile.ts.
 *  Die Zeile läuft im Ordner des Sitzes: ohne --no-env-file und eine leere --config läse Bun dort .env und bunfig.toml (ein preload liefe
 *  bei jedem Neuzeichnen, außerhalb des Zauns des Sitzes, und ein werfender nähme dem Pane seine Statuszeile). */
export function kostenStatuszeile(bun: string, skript: string, ordner: string): { statusLine: { type: "command"; command: string } } {
  return { statusLine: { type: "command", command: `${shellQuote(bun)} --no-env-file --config=/dev/null ${shellQuote(skript)} ${shellQuote(ordner)}` } };
}

export interface Lebend { usd: number; durationMs: number | null; start: number | null; at: number }
/** Die Zahl der Statuszeile für eine Sitzung, oder null, wenn Fleet keine gemerkt hat. */
export function liesLebend(ordner: string, sessionId: string): Lebend | null {
  if (!SITZUNG_RE.test(sessionId)) return null;
  try {
    const d = JSON.parse(readFileSync(join(ordner, `${sessionId}.json`), "utf8")) as Record<string, unknown>;
    if (d.sessionId !== sessionId || typeof d.totalCostUSD !== "number" || !Number.isFinite(d.totalCostUSD) || typeof d.at !== "number") return null;
    const durationMs = typeof d.durationMs === "number" && Number.isFinite(d.durationMs) ? d.durationMs : null;
    return { usd: d.totalCostUSD, durationMs, start: durationMs === null ? null : d.at - durationMs, at: d.at };
  } catch { return null; }
}

/** Ein Zähler im Transkript: Betrag und Dauer seiner letzten cost-state-Zeile (Dauer null, wenn die Zeile keine trägt). */
export interface Lauf { usd: number; durationMs: number | null }
/** Die Zähler eines Transkripts, je startTime. */
export type Laeufe = ReadonlyMap<number, Lauf>;
/** Liest aus einem Text nur die cost-state-Zeilen und trägt sie in `laeufe` ein (spätere Zeile desselben Starts gewinnt). Rein bis auf `laeufe`. */
export function costStateZeilen(text: string, laeufe: Map<number, Lauf>, sessionId: string | null = null): void {
  let i = text.indexOf('"type":"cost-state"');
  while (i >= 0) {
    const a = text.lastIndexOf("\n", i) + 1;
    const e = text.indexOf("\n", i);
    const zeile = text.slice(a, e < 0 ? text.length : e);
    try {
      const d = JSON.parse(zeile) as Record<string, unknown>;
      if (d.type === "cost-state" && typeof d.totalCostUSD === "number" && Number.isFinite(d.totalCostUSD) && d.totalCostUSD >= 0
        && typeof d.startTime === "number" && (sessionId === null || d.sessionId === undefined || d.sessionId === sessionId))
        laeufe.set(d.startTime, { usd: d.totalCostUSD,
          durationMs: typeof d.totalDuration === "number" && Number.isFinite(d.totalDuration) ? d.totalDuration : null });
    } catch { /* zerrissene oder fremde Zeile */ }
    if (e < 0) break;
    i = text.indexOf('"type":"cost-state"', e);
  }
}

/** DIE SUMME EINER SITZUNG. `lebend` ersetzt die Zeile seines eigenen Zählers; ohne beides null. Rein.
 *  `beendet`: die Sitzung läuft nicht mehr (ein Vorgänger). Dann ist eine gemerkte Zahl, die keinem Lauf zugeordnet ist und nicht länger lief
 *  als der jüngste, ein Rest von dessen Ende (der Prozess endete vor dem letzten Zeichnen) und zählt nicht: seine Zeile hält den Endbetrag. */
export function sitzungsKosten(laeufe: Laeufe, lebend: Lebend | null, beendet = false): { usd: number; runs: number } | null {
  const seiner = lebend ? eigenerLauf(laeufe, lebend) : null;
  if (beendet && lebend && seiner === null && lebend.durationMs !== null) {
    const juengster = Math.max(...laeufe.keys());
    const d = laeufe.get(juengster)?.durationMs;
    if (d != null && lebend.durationMs <= d) lebend = null;
  }
  let usd = 0, runs = 0;
  for (const [start, lauf] of laeufe) {
    if (start === seiner) continue;
    usd += lauf.usd; runs++;
  }
  if (lebend) { usd += lebend.usd; runs++; }
  return runs ? { usd, runs } : null;
}
/** Der startTime, dessen Zähler die Statuszeile zeigt, oder null: (a) frischer Prozess, (b) weitergetragener, (c) beendeter Zähler (oben). */
function eigenerLauf(laeufe: Laeufe, lebend: Lebend): number | null {
  let juengster: number | null = null;
  for (const start of laeufe.keys()) {
    if (lebend.start !== null && Math.abs(start - lebend.start) < GLEICHER_PROZESS_MS) return start;
    if (juengster === null || start > juengster) juengster = start;
  }
  if (juengster === null || lebend.durationMs === null) return null;
  const l = laeufe.get(juengster)!;
  if (l.durationMs === null) return null;
  const weiter = lebend.durationMs >= l.durationMs && lebend.usd >= l.usd;
  const beendet = lebend.durationMs <= l.durationMs && lebend.usd === l.usd;
  return weiter || beendet ? juengster : null;
}

/** EIN LESER, DER EIN TRANSKRIPT NUR EINMAL GANZ LIEST: danach je Aufruf nur, was dazukam (an Zeilengrenzen). Eine kleinere Datei wird neu gelesen. */
export class CostStateLeser {
  private stand = new Map<string, { gelesen: number; laeufe: Map<number, Lauf> }>();
  lies(datei: string, sessionId: string | null = null): Laeufe | null {
    let groesse: number;
    try { groesse = statSync(datei).size; } catch { this.stand.delete(datei); return null; }
    let s = this.stand.get(datei);
    if (!s || groesse < s.gelesen) { s = { gelesen: 0, laeufe: new Map() }; this.stand.set(datei, s); }
    if (groesse === s.gelesen) return s.laeufe;
    let fd: number | null = null;
    try {
      fd = openSync(datei, "r");
      const buf = Buffer.alloc(groesse - s.gelesen);
      const n = readSync(fd, buf, 0, buf.length, s.gelesen);
      // nur bis zum letzten Zeilenende: eine halb geschriebene Zeile liest der nächste Aufruf ganz
      const ende = buf.lastIndexOf(0x0a, n - 1);
      if (ende < 0) return s.laeufe;
      costStateZeilen(buf.toString("utf8", 0, ende), s.laeufe, sessionId);
      s.gelesen += ende + 1;
    } catch { return s.laeufe; }
    finally { if (fd !== null) closeSync(fd); }
    return s.laeufe;
  }
  vergiss(datei: string): void { this.stand.delete(datei); }
}

/** Was die Übersicht und das Board je Sitz zeigen: die Kosten der jetzigen Sitzung, und mit den Vorgängern auf diesem Platz, wenn es welche gibt. */
export interface SitzKosten { usd: number; lineUsd: number | null; lineSessions: number | null }
export const KOSTEN_UNBEKANNT = {
  harness: "another harness: Fleet reads a cost only from Claude Code",
  ohneSitzung: "no conversation id known for this seat yet",
  nochKeine: "none yet: Fleet reads the cost from its status line, which a Claude seat gets from its next start on",
  eigenesSetup: "none: this seat runs in its own setup, started as claude by hand without Fleet's status line, so Fleet reads no cost while it runs",
  hooksAus: "none: this seat starts with hooks off, which also turns off Claude Code's status line, so Fleet reads no cost while it runs",
} as const;

