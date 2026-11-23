import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, statSync } from "node:fs";

// AGYS EIGENE FREIGABE-FRAGE (Strang agy-rueckfrage, Mängel 412): ein agy-Sitz, der ein MCP-Werkzeug aufruft (etwa
// fleet-self/inspect), steht an „Allow calling this tool?“ und wartet auf einen Menschen. Claude Codes Form liest
// server/warte-hinweis.ts; diese hier ist agys. Rein bis auf das Lesen des Transkript-Endes (agyWartenderAufruf).
//
// GEMESSEN 23.11.2026 (agy 1.5.15, Gemini 4 Argon Low, Mac, echte Sitz-Pane, capture-pane -p -J; die Schirme Zeichen für
// Zeichen in server/agy-rueckfrage.fixtures.json). In 200 Spalten, jede Dialogzeile ab Spalte 0, die Wahlen eingerückt:
//    MCP
//    ──────────────── (volle Breite)
//
//    fleet-self/inspect
//
//    Allow calling this tool?
//    > 1. Yes, allow tool call
//      2. Yes, and always allow tool 'fleet-self/inspect' in this conversation
//      3. Yes, and always allow tool 'fleet-self/inspect' (Persist to settings.json)
//      4. No, deny tool call
//      5. No, and always deny tool 'fleet-self/inspect' in this conversation
//      6. No, and always deny tool 'fleet-self/inspect' (Persist to settings.json)
//
//      ↑/↓ Navigate · tab Amend
//    esc to cancel                                    auto · Gemini 4 Argon · low
// In 50 Spalten bricht agy eine Wahl SELBST um, die Folgezeile ab Spalte 0 („  2. Yes, and always allow tool 'fleet-“ /
// „self/inspect' in this conversation“): gelesen wird darum ohne Leerraum verglichen.
// DIE ARGUMENTE STEHEN NICHT IM DIALOG: inspect ohne Argumente und mit {"what":"overview"} zeichnen denselben Schirm. Sie
// stehen, solange der Dialog steht, als letzte Zeile im Transkript des Sitzes (PLANNER_RESPONSE mit genau einem
// call_mcp_tool: ServerName, ToolName, Arguments, step_index). Die Kennung bindet darum Gespräch, Schritt und Argumente mit:
// ein zweiter Aufruf desselben Werkzeugs ist ein neuer Schritt, also eine andere Kennung.
// DIE TASTEN, gemessen: „1“ wählt sofort, ohne Enter (der Aufruf lief); „4“ lehnt sofort ab, obwohl die Marke auf 1 stand
// („User declined the tool call“, im Transkript „user denied permission“, in settings.json nichts). Eine Ziffer wählt also
// ihre Wahl, wo die Marke auch steht — darum tippt keine Zustellung in diesen Dialog (AGY_RUECKFRAGE_SPERRE_RE): ein
// „3“ in einem Text speicherte die Freigabe dauerhaft.
// MODELLTEXT KANN IHN NICHT NACHAHMEN, gemessen am selben Sitz mit der Bitte, genau diese Zeilen ab Spalte 0 zu antworten:
// agy rückt jede Zeile der Antwort (und das Echo der Eingabe) zwei Zeichen ein, macht aus „> 1.“ einen Zitatbalken „│“,
// und unter jeder Antwort stehen seine Eingabezeile „>“ zwischen zwei Regeln und die Fußzeile — beim Arbeiten
// „esc to cancel“, in Ruhe „? for shortcuts“. Der Dialog selbst hat keine Eingabezeile: über seiner Fußzeile steht
// „↑/↓ Navigate · tab Amend“.

export const AGY_FRAGE = "Allow calling this tool?";
// die Fußzeile ab Spalte 0, rechts (nach mindestens zwei Leerzeichen) agys Status; in 50 Spalten dieselbe Zeile
const FUSS_RE = /^esc to cancel(?: {2,}\S[^\n]*)?$/;
const NAVIGATION = "  ↑/↓ Navigate · tab Amend";
const REGEL_RE = /^─{10,}$/;
const WAHL_RE = /^(>| ) ([1-9])\. (\S.*)$/;
// ein MCP-Werkzeug heißt <server>/<tool>; was anders aussieht, ist nicht diese Frage
const WERKZEUG_RE = /^[\w.@:-]{1,80}\/[\w.@:-]{1,120}$/;
// so viele Zeilen trägt der Dialog höchstens zwischen Frage und Navigation (sechs Wahlen, jede schmal in bis zu vier Zeilen)
const WAHLEN_ZEILEN_MAX = 30;
const ohneLeer = (s: string): string => s.replace(/\s+/g, "");
const WAHLEN = (t: string): string[] => [
  "Yes, allow tool call",
  `Yes, and always allow tool '${t}' in this conversation`,
  `Yes, and always allow tool '${t}' (Persist to `,
  "No, deny tool call",
  `No, and always deny tool '${t}' in this conversation`,
  `No, and always deny tool '${t}' (Persist to `,
].map(ohneLeer);
// Wahl 3 und 6 enden bei agy auf „(Persist to <seine Einstellungsdatei>)“. Verglichen wird bis „(Persist to“ und die
// schließende Klammer: der Dateiname bindet nichts, und Fleets Server-Code nennt keine Einstellungsdatei (e2e/pins.ts,
// „Fleet writes no global plugin settings“).
const DAUERHAFT = new Set([2, 5]);
const passtWahl = (ist: string, soll: string, i: number): boolean =>
  DAUERHAFT.has(i) ? ist.startsWith(soll) && ist.endsWith(")") && ist.length > soll.length + 1 : ist === soll;

// SPERRE FÜR JEDE ZUSTELLUNG (server.ts#AGY_HARNESS readiness.blocks): bewusst weiter als der Leser unten — sie hält nur
// an, sie tippt nichts. Nur die letzten zwei Zeilen jedes agy-Dialogs, Navigation über der Fußzeile „esc to cancel“: in Ruhe steht
// dort „? for shortcuts“, beim Arbeiten die Eingabezeile, also nie, wo eine Zustellung hin darf. So hält sie auch in einer Pane,
// die niedriger ist als der Dialog und seine Frage über den Rand schiebt (Prüfer 23.11.: ab 9 Zeilen in 200, 12 in 50 Spalten).
export const AGY_RUECKFRAGE_SPERRE_RE = /^[ \t]*↑\/↓ Navigate\b[^\n]*\n[ \t]*esc to cancel\b[^\n]*\s*(?![\s\S])/m;

export interface AgyRueckfrage {
  /** `<server>/<tool>`, wie der Dialog es nennt */
  werkzeug: string;
  /** für Hinweis und Board: „<werkzeug> · Allow calling this tool?“ */
  frage: string;
  /** der ganze Dialog von „MCP“ bis zur Fußzeile (ohne agys Status), jede Zeile ohne Rand rechts; null, wenn sein Kopf
   *  über dem Rand der Pane liegt (die Pane ist niedriger als der Dialog): dann kommt der Hinweis, die Tür bindet nichts */
  dialog: string | null;
}

// Was gefragt ist, oder null, wenn die Pane nicht an agys Werkzeug-Frage steht.
export function agyRueckfrageAufSchirm(screen: string): AgyRueckfrage | null {
  const lines = screen.split("\n").map((l) => l.trimEnd());
  let fuss = lines.length - 1;
  while (fuss >= 0 && !lines[fuss]) fuss--;
  if (fuss < 1 || !FUSS_RE.test(lines[fuss]!) || lines[fuss - 1] !== NAVIGATION) return null;
  // nach oben bis zur Frage ab Spalte 0; dazwischen nur die Wahlen und Leerzeilen davor
  let q = fuss - 2;
  while (q >= 0 && fuss - q <= WAHLEN_ZEILEN_MAX + 4 && lines[q] !== AGY_FRAGE) q--;
  if (q < 0 || lines[q] !== AGY_FRAGE) return null;
  let ende = fuss - 2;
  while (ende > q && !lines[ende]) ende--;
  const wahlen: { marke: string; nr: number; text: string }[] = [];
  for (let i = q + 1; i <= ende; i++) {
    const zeile = lines[i]!;
    if (!zeile) return null; // eine Leerzeile mitten in den Wahlen: nicht diese Form
    const w = WAHL_RE.exec(zeile);
    if (w) wahlen.push({ marke: w[1]!, nr: Number(w[2]), text: w[3]! });
    else if (wahlen.length && !/^ /.test(zeile)) wahlen.at(-1)!.text += zeile; // agys eigener Umbruch, ab Spalte 0
    else return null;
  }
  if (wahlen.length !== 6 || wahlen.some((w, i) => w.nr !== i + 1) || wahlen.filter((w) => w.marke === ">").length !== 1) return null;
  const zwei = /^Yes,andalwaysallowtool'(.+)'inthisconversation$/.exec(ohneLeer(wahlen[1]!.text));
  const werkzeug = zwei?.[1] ?? "";
  if (!WERKZEUG_RE.test(werkzeug)) return null;
  const soll = WAHLEN(werkzeug);
  if (wahlen.some((w, i) => !passtWahl(ohneLeer(w.text), soll[i]!, i))) return null;
  const frage = `${werkzeug} · ${AGY_FRAGE}`;
  const zuHoch = { werkzeug, frage, dialog: null };
  // darüber: Leerzeile, die Werkzeugzeile(n) ab Spalte 0, Leerzeile, die Regel ab Spalte 0, „MCP“
  let i = q - 1;
  if (i >= 0 && lines[i]) return null;
  while (i >= 0 && !lines[i]) i--;
  if (i < 0) return zuHoch;
  const name: string[] = [];
  while (i >= 0 && lines[i] && !REGEL_RE.test(lines[i]!) && name.length < 4) name.unshift(lines[i--]!);
  if (name.some((l) => /^\s/.test(l)) || name.join("") !== werkzeug) return i < 0 ? zuHoch : null;
  while (i >= 0 && !lines[i]) i--;
  if (i < 0) return zuHoch;
  if (!REGEL_RE.test(lines[i]!)) return null;
  if (i - 1 < 0) return zuHoch;
  if (lines[i - 1] !== "MCP") return null;
  const dialog = [...lines.slice(i - 1, fuss), "esc to cancel"].join("\n");
  return { werkzeug, frage, dialog };
}

// DER WARTENDE AUFRUF aus dem Ende des Transkripts: die letzte Zeile, ein PLANNER_RESPONSE mit genau einem call_mcp_tool
// an genau dieses Werkzeug. Alles andere (eine halb geschriebene Zeile, zwei Aufrufe, ein anderes Werkzeug, ein Schritt
// danach) ist kein Beleg, welcher Aufruf wartet, und bindet nichts.
export interface AgyAufruf { schritt: number; argumente: unknown }
export function agyWartenderAufruf(schwanz: string, werkzeug: string): AgyAufruf | null {
  const letzte = schwanz.split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
  if (!letzte) return null;
  let z: { type?: unknown; step_index?: unknown; tool_calls?: unknown };
  try { z = JSON.parse(letzte) as typeof z; } catch { return null; }
  if (z.type !== "PLANNER_RESPONSE" || typeof z.step_index !== "number" || !Array.isArray(z.tool_calls) || z.tool_calls.length !== 1) return null;
  const c = z.tool_calls[0] as { name?: unknown; args?: { ServerName?: unknown; ToolName?: unknown; Arguments?: unknown } };
  if (c?.name !== "call_mcp_tool" || typeof c.args?.ServerName !== "string" || typeof c.args.ToolName !== "string") return null;
  if (`${c.args.ServerName}/${c.args.ToolName}` !== werkzeug) return null;
  return { schritt: z.step_index, argumente: c.args.Arguments ?? null };
}

// das Ende einer Transkript-Datei, höchstens `bytes`; null, wenn sie nicht lesbar ist
export function transkriptSchwanz(file: string, bytes = 256 * 1024): string | null {
  let fd: number | null = null;
  try {
    const size = statSync(file).size;
    const from = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - from);
    fd = openSync(file, "r");
    readSync(fd, buf, 0, buf.length, from);
    return buf.toString("utf8");
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}

// DER DIALOG FÜR DIE TÜR (server.ts#beantworteRueckfrage): Schirm und wartender Aufruf zusammen. `kennung` bindet die
// Freigabe an genau diesen Aufruf in genau diesem Gespräch: Gespräch, Schritt, Werkzeug, Argumente und der Dialog, wie er steht.
export interface AgyRueckfrageDialog { frage: string; dialog: string; kennung: string; aufruf: { werkzeug: string; argumente: unknown } }
export function agyRueckfrageDialog(screen: string, gespraech: { id: string; schwanz: string | null } | null): AgyRueckfrageDialog | "zu-hoch" | { ungebunden: string } | null {
  const d = agyRueckfrageAufSchirm(screen);
  if (d === null) return null;
  if (d.dialog === null) return "zu-hoch";
  if (!gespraech) return { ungebunden: "Fleet has not bound this seat's agy conversation, so it cannot tell which call waits" };
  if (gespraech.schwanz === null) return { ungebunden: "the seat's agy transcript cannot be read, so Fleet cannot tell which call waits" };
  const a = agyWartenderAufruf(gespraech.schwanz, d.werkzeug);
  if (!a) return { ungebunden: `the newest line of the seat's agy transcript is not exactly one waiting call of ${d.werkzeug}` };
  const dialog = d.dialog;
  const kennung = createHash("sha256").update(JSON.stringify([gespraech.id, a.schritt, d.werkzeug, a.argumente, dialog])).digest("hex").slice(0, 16);
  return { frage: d.frage, dialog, kennung, aufruf: { werkzeug: d.werkzeug, argumente: a.argumente } };
}

// Wahl 1 erlaubt genau diesen Aufruf, Wahl 4 lehnt ihn ab; keine Taste dieser Tür speichert etwas in agys Einstellungen
// (Wahl 2, 3, 5 und 6 bleiben der Person in ihrem Terminal)
export const AGY_RUECKFRAGE_TASTE = { freigeben: "1", ablehnen: "4" } as const;
