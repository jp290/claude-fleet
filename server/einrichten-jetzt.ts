// EINRICHTEN „JETZT“ (packs-wirken plan 2 §3.2 Punkt 4, T10): ein Sitz, der sich mit POST /api/self/einrichten einen Pack oder einen Zweck gibt,
// las ihn bisher erst bei seiner Nachfolge. Mit `wann: "jetzt"` gilt der neue Start für DIESE Belegung: Fleet wartet, bis die laufende Runde
// endet, startet die Pane im selben Gespräch neu (--resume) und mit `--system-prompt-snapshot off`, damit Claude Code den Systemprompt nicht
// aus der Aufzeichnung seines ersten Starts nimmt, sondern je Anfrage neu baut (claude --help 2.1.319; Probe M2 teil-2/proben/m: Block BETA
// gelesen statt ALPHA). Danach tippt Fleet eine Zeile, die sagt, was jetzt gilt. Bis dahin zeigt die Fassung, dass der Block noch nicht gilt.
//
// `frisch` (SlotSelbst.frisch) ist die Zeit der Tür: jeder spätere Neustart dieser Belegung — der von hier, eine Heilung, der Knopf des
// Owners — nimmt den Schalter, damit das Gespräch nie zum Block seines ersten Starts zurückfällt. Die Nachfolgerin startet frisch und braucht
// ihn nicht. Nur Claude Code: der Schalter ist seiner.

/** Was die Fassung sagt, solange der neue Block auf seinen Neustart wartet (server.ts#fassungSeatWissen). */
export const JETZT_AUSSTEHEND = "gesetzt mit POST /api/self/einrichten (wann jetzt); gilt nach dem Neustart im selben Gespräch, den Fleet macht, sobald die laufende Runde endet";
/** ...solange Fleet wartet, mit dem Grund (D1): die Runde läuft noch, eine Frage steht auf dem Schirm, Text in der Eingabezeile. */
export const jetztAusstehendMitGrund = (warum: string | null): string => warum ? `${JETZT_AUSSTEHEND}; Fleet wartet: ${warum}` : JETZT_AUSSTEHEND;
/** ...und wenn kein Neustart mehr geplant ist (D3: die Wartezeit ist um, der Neustart scheiterte, oder dieser Server hat ihn nicht wieder
 *  aufgezogen): dann verspricht die Fassung ihn nicht, sondern sagt, wann der Block gilt. */
export const jetztNichtGeplant = (grund: string): string =>
  `gesetzt mit POST /api/self/einrichten (wann jetzt); Fleet macht dafür keinen Neustart mehr (${grund}); gilt beim nächsten Neustart dieser Belegung (↻ des Owners, Heilung, Wecken) und bei der Nachfolge`;
/** ...und wenn der Neustart scheiterte, nachdem Fleet die Pane schon beendet hatte (D7): kein Agent läuft in ihr, bis jemand sie neu startet. */
export const jetztGescheitert = (grund: string): string =>
  `gesetzt mit POST /api/self/einrichten (wann jetzt); der Neustart, den Fleet dafür machte, ist gescheitert (${grund}): in der Pane läuft kein Agent, bis jemand sie neu startet (↻ des Owners); dann gilt der Block`;
/** Die Zeile ins Postfach der Öffnerin oder des Owners, wenn ein unbeaufsichtigter Neustart scheiterte (D7). Sie nennt nur Türen, die ihr
 *  Empfänger hat (D9): eine Öffnerin ist ein Sitz, ihr Self-Token bekommt an /api/slots/N/restart 401, und keine Self-Tür startet ein Kind
 *  neu — ihr sagt die Zeile, dass der Neustart beim Owner liegt. Die Zeile an den Owner geht an role:orchestrator und liest sich für beide
 *  wahr (D12): der Neustart ist der des Owners, mit dem Knopf, und die Route steht als seine Tür da, nicht als eine des Lesers. Rein. */
export function jetztGescheitertZeile(o: { slot: number; label: string | null; grund: string; an: "owner" | "oeffnerin" }): string {
  const kopf = `Slot ${o.slot}${o.label ? ` (${o.label})` : ""}: Fleet restarted the pane for POST /api/self/einrichten (wann jetzt), and the restart failed (${o.grund.replace(/\s+/g, " ")}). No agent runs in that pane now`;
  return o.an === "owner" ? `${kopf}. Restarting it is the owner's: ↻ on the board, or the owner's door POST /api/slots/${o.slot}/restart.`
    : `${kopf}, so it reads no message. Restarting it is the owner's (↻ on the board); your self token has no door for it. If its work matters to you, ask the owner to restart it.`;
}
/** Die Marke der Fassung für einen ausstehenden Neustart: geplant (mit dem Grund des Wartens) oder nicht. Rein. */
export function jetztMarke(o: { geplant: boolean; warum: string | null; grund: string | null }): string {
  return o.geplant ? jetztAusstehendMitGrund(o.warum) : jetztNichtGeplant(o.grund ?? "this Fleet server has no restart planned for it");
}

/** WAS SICH AM START ÄNDERT (D2): nur diese Blöcke tragen „nicht wirksam“, solange der Neustart aussteht; was schon gilt, gilt weiter, und ein
 *  entfernter Pack gilt bis zum Neustart. `standard`: die Subagenten eines Starts ohne eigene Liste. Rein. */
export interface JetztAenderung {
  /** Packs, die neu dazukommen */
  readonly neu: readonly string[];
  /** Packs, die das laufende Gespräch noch liest und die nach dem Neustart fehlen */
  readonly entfernt: readonly string[];
  readonly zweck: boolean;
  readonly unteragenten: boolean;
}
export function jetztAenderung(laeuft: { packs: readonly string[]; zweck: string | null; unteragenten?: readonly string[] },
  jetzt: { packs: readonly string[]; zweck: string | null; unteragenten?: readonly string[] }, standard: readonly string[] = []): JetztAenderung {
  const u = (x: { unteragenten?: readonly string[] }) => [...(x.unteragenten ?? standard)].sort().join("\n");
  return { neu: jetzt.packs.filter((id) => !laeuft.packs.includes(id)), entfernt: laeuft.packs.filter((id) => !jetzt.packs.includes(id)),
    zweck: laeuft.zweck !== jetzt.zweck, unteragenten: u(laeuft) !== u(jetzt) };
}

/** WARUM DIE PANE NICHT AN IHREM LEEREN PROMPT STEHT (D1): ein Neustart beendet die Pane, und eine offene Frage (AskUserQuestion, eine
 *  Rechte-Frage, eine Auswahl) oder Text in der Eingabezeile stehen in keiner Datei, die --resume zurückbringt. `blocked`: der Grund der
 *  Bildschirmsperre, die jeder andere Weg nutzt (server.ts#paneReadiness); `frage`: ein AskUserQuestion-Dialog (server/frage.ts#parseAskScreen);
 *  `eingabe`: was die Eingabezeile hält, null = nicht lesbar. null = sie steht am leeren Prompt. Rein. */
export function warumNichtAmPrompt(o: { blocked: string | null; frage: boolean; eingabe: string | null }): string | null {
  if (o.blocked) return `${o.blocked} on the screen`;
  if (o.frage) return "an open question (AskUserQuestion) on the screen";
  if (o.eingabe !== null && o.eingabe.trim() !== "") return "text in the composer";
  return null;
}

/** Was die Tür antwortet (Feld `gilt`). */
export const JETZT_GILT = "now, and for your successor too: when this turn has ended and your pane stands at its empty prompt (no open question, nothing typed), "
  + "Fleet restarts your pane in the same conversation and your start block holds from your next request. "
  + "Until then your conversation reads the old block. The restart ends your background agents and shell loops, so finish or note them first.";
/** Wie lange Fleet höchstens auf das Ende der Runde wartet; danach gilt der Block beim nächsten Neustart dieser Belegung. */
export const JETZT_WARTE_MS = 2 * 3600_000;

/** Die Zeile, die Fleet nach dem Neustart tippt: was gilt, aus den + und − Zeilen der Tür. Getippt: kein Apostroph, kein Anführungszeichen. */
export function jetztZeile(zeilen: readonly string[]): string {
  const was = zeilen.length ? zeilen.join(", ").replace(/["'`]/g, "") : "your start as you set it";
  const ende = /[.!?]$/.test(was) ? "" : ".";
  return `Fleet restarted your pane in the same conversation (POST /api/self/einrichten, wann jetzt). Your start block holds now: ${was}${ende} `
    + "Background agents and shell loops of yours ended with the restart. Go on where you were.";
}

export interface JetztSchritte {
  /** dieselbe Belegung, dieselbe Tür (frisch unverändert) */
  readonly aktuell: () => boolean;
  /** warum die Pane nicht ruht (die Runde läuft, eine Frage steht, Text in der Eingabezeile); null = sie ruht an ihrem leeren Prompt */
  readonly ruht: () => Promise<string | null>;
  /** hört den Grund jedes Takts, damit die Fassung sagt, worauf Fleet wartet */
  readonly wartet?: (warum: string | null) => void;
  /** `gestoppt`: Fleet hatte die alte Pane schon beendet, als der Neustart scheiterte — dann läuft kein Agent mehr (D7) */
  readonly neustart: () => Promise<{ ok: true } | { ok: false; grund: string; gestoppt?: boolean }>;
  /** `lebt` false: die neue Pane zeigte nie ihren Prompt, also läuft kein Agent; sonst kam nur die Zeile nicht an */
  readonly zustellen: () => Promise<{ ok: true } | { ok: false; grund: string; lebt?: boolean }>;
  readonly schlafe: (ms: number) => Promise<void>;
  readonly jetzt: () => number;
}
export type JetztErgebnis = { art: "neu"; zugestellt: boolean; grund?: string } | { art: "nicht"; grund: string } | { art: "gescheitert"; grund: string };

/** DER ABLAUF: erst eine Gnadenfrist (die Tür antwortet mitten in der Runde, und die Runde läuft danach weiter), dann warten, bis die Pane
 *  ruht, dann der Neustart, dann die Zeile. Bricht ab, wenn die Belegung wechselt oder eine neuere Tür dasselbe will. */
export async function nachDerRunde(d: JetztSchritte, o: { gnadeMs: number; taktMs: number; warteMs: number }): Promise<JetztErgebnis> {
  const bis = d.jetzt() + o.warteMs;
  await d.schlafe(o.gnadeMs);
  for (;;) {
    if (!d.aktuell()) return { art: "nicht", grund: "the slot changed, or a newer einrichten took over" };
    const warum = await d.ruht();
    d.wartet?.(warum);
    if (warum === null) break;
    if (d.jetzt() >= bis) return { art: "nicht", grund: `the turn did not end within ${Math.round(o.warteMs / 60_000)} min — the block holds at the next restart of this occupancy` };
    await d.schlafe(o.taktMs);
  }
  if (!d.aktuell()) return { art: "nicht", grund: "the slot changed before the restart" };
  const n = await d.neustart();
  if (!n.ok) return n.gestoppt ? { art: "gescheitert", grund: n.grund } : { art: "nicht", grund: n.grund };
  const z = await d.zustellen();
  return z.ok ? { art: "neu", zugestellt: true } : z.lebt === false ? { art: "gescheitert", grund: z.grund } : { art: "neu", zugestellt: false, grund: z.grund };
}
