// WAS EIN FRISCHER START DIESES SITZES KOSTET (Strang AG, Fehler 1): der Kontext eines Claude-Gesprächs am Ende seines ersten Zugs, gelesen aus
// seinem Transkript. Die erste Anfrage allein (server/claude-code-anatomie.ts#Anatomie.tokens) unterschätzt ihn: gemessen 02.12. an den 30
// jüngsten Nachfolgen im Hauptordner von Fleets Repo kostete die erste Anfrage 60–65k Tokens, das Ende des ersten Zugs (Brief, Übergabe,
// Postfach, Packs gelesen) 68–167k, Median um 100k. Die gesenkte Marke des langen Wartens lag mit 80k darunter, und jede Nachfolge bekam das
// Angebot gleich wieder (server/succession.ts#langMarke).
//
// Der erste Zug endet, wo der zweite echte Prompt des Gesprächs beginnt (ein Nutzertext, kein Werkzeugergebnis, keine Meta-Zeile, kein
// Helfer). Bis dahin ist der Start der jüngste Stand: ein Sitz in seinem ersten Zug hat nichts als seinen Start im Kontext. Gelesen wird
// stückweise ab der letzten Stelle, und nach dem Ende des ersten Zugs gar nicht mehr.
import { closeSync, openSync, readSync, statSync } from "node:fs";

export interface StartZugStand {
  /** gelesene Bytes der Datei */
  readonly offset: number;
  /** eine angefangene Zeile am Ende des Gelesenen */
  readonly rest: string;
  /** echte Prompts bis hierher (höchstens 2) */
  readonly prompts: number;
  /** Kontext der jüngsten Antwort im ersten Zug (input + cache_creation + cache_read), null: noch keine */
  readonly tokens: number | null;
  /** der erste Zug ist zu Ende: `tokens` steht fest */
  readonly fertig: boolean;
}
export const START_ZUG_LEER: StartZugStand = { offset: 0, rest: "", prompts: 0, tokens: null, fertig: false };

const obj = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const zahl = (v: unknown): number => typeof v === "number" && Number.isFinite(v) ? v : 0;

// ein echter Prompt: Text vom Nutzer (der Person, einer Zustellung Fleets), kein Werkzeugergebnis, keine Meta-Zeile, kein Helfer
function echterPrompt(j: Record<string, unknown>): boolean {
  if (j.type !== "user" || j.isMeta === true || j.isSidechain === true || j.isCompactSummary === true) return false;
  const c = obj(j.message)?.content;
  return typeof c === "string" ? c.trim().length > 0 : Array.isArray(c) && c.some((x) => obj(x)?.type === "text");
}

/** Liest ein weiteres Stück des Transkripts (`stueck` beginnt bei `stand.offset`, `bytes` lang). Rein. */
export function startZugWeiter(stand: StartZugStand, stueck: string, bytes: number): StartZugStand {
  if (stand.fertig) return stand;
  const text = stand.rest + stueck;
  const ende = text.lastIndexOf("\n");
  let { prompts, tokens } = stand;
  for (const zeile of (ende < 0 ? "" : text.slice(0, ende)).split("\n")) {
    if (!zeile.includes('"type":"user"') && !zeile.includes('"type":"assistant"')) continue;
    let j: Record<string, unknown> | null;
    try { j = obj(JSON.parse(zeile)); } catch { continue; }
    if (!j) continue;
    if (echterPrompt(j)) {
      prompts++;
      if (prompts >= 2) return { offset: stand.offset + bytes, rest: "", prompts, tokens, fertig: true };
      continue;
    }
    if (j.type !== "assistant" || j.isSidechain === true) continue;
    const u = obj(obj(j.message)?.usage);
    // eine Zeile ohne Nutzung (Claude Codes <synthetic>-Antwort bei einem API-Fehler trägt 0) sagt nichts über den Kontext und überschreibt nichts
    const n = u ? zahl(u.input_tokens) + zahl(u.cache_creation_input_tokens) + zahl(u.cache_read_input_tokens) : 0;
    if (n > 0) tokens = n;
  }
  return { offset: stand.offset + bytes, rest: ende < 0 ? text : text.slice(ende + 1), prompts, tokens, fertig: false };
}

const STUECK_MAX = 4 << 20;
const STAENDE_MAX = 64;
const staende = new Map<string, StartZugStand>();
/** Der Kontext am Ende des ersten Zugs des Gesprächs in `pfad`, oder sein jüngster Stand, solange der erste Zug läuft; null: keine Antwort,
 *  keine Datei. Merkt sich, wie weit es las; eine Datei, die kürzer wurde, wird neu gelesen. */
export function startZugTokens(pfad: string): number | null {
  let stand = staende.get(pfad) ?? START_ZUG_LEER;
  if (stand.fertig) return stand.tokens;
  let fd: number;
  try { fd = openSync(pfad, "r"); } catch { return null; }
  try {
    const groesse = statSync(pfad).size;
    if (groesse < stand.offset) stand = START_ZUG_LEER;
    while (!stand.fertig && stand.offset < groesse) {
      const buf = Buffer.alloc(Math.min(STUECK_MAX, groesse - stand.offset));
      let n = readSync(fd, buf, 0, buf.length, stand.offset);
      if (n <= 0) break;
      // nur ganze Zeilen dekodieren: ein Zeichen aus mehreren Bytes an der Stückgrenze bliebe sonst zerbrochen; eine angefangene letzte
      // Zeile liest das nächste Mal mit
      const nl = buf.lastIndexOf(0x0a, n - 1);
      if (nl >= 0) n = nl + 1;
      else if (stand.offset + n >= groesse) break;
      stand = startZugWeiter(stand, buf.toString("utf8", 0, n), n);
    }
  } catch { return null; } finally { closeSync(fd); }
  if (!staende.has(pfad) && staende.size >= STAENDE_MAX) staende.delete(staende.keys().next().value ?? "");
  staende.set(pfad, stand);
  return stand.tokens;
}
