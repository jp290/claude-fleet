// DIE TÜR DER NACHFOLGERIN (Auftrag K8/K11 Punkt 3 und 5: die Nachfolgerin liest nach der Succession-Nachricht
// die letzten zwei großen Textausgaben ihrer Vorgängerin, und die Nachfolge sagt ihr, dass es sie gibt):
// GET /api/self/vorgaengerin, mit dem EIGENEN
// Self-Token der Nachfolgerin und ohne Owner-Schlüssel. Sie liest die letzten zwei großen TEXT-Antworten
// ihrer Vorgängerin — ungekürzt (der Knopf an der Owner-Tür schneidet je Eintrag auf 1500 Zeichen und zeigt
// nur, was nach der Übergabe kam; diese Tür hebt beides auf). Nur die EIGENE Vorgängerin der EIGENEN Linie:
// die Route kennt keinen Linien-Parameter, sie liest den letzten vergangenen Bewohner, den der Linien-Record
// der aufrufenden Sitzung selbst nennt (server.ts#successionLine — Lane-Sitze über ihre laneSeats, Program-MAIN
// über den Program-Record, sonst über die Linien-Records). Der Sitz einer anderen Linie findet mit demselben
// Pfad nur ihre eigene — nie die einer fremden.
//
// DIE DATENGRENZE (Punkt 5, die stehende Regel des Owners; Fix-Auftrag 1: Anthropic und Google auf derselben Seite): das
// Gespräch einer daheim-Vorgängerin (Anthropic oder Google) geht nur an eine Nachfolgerin auf derselben Seite. Die Tür
// antwortet nur, wenn die Nachfolgerin daheim ist ODER die Vorgängerin es nicht war — je Seite anders geurteilt
// (Prüfung Runde 1, D2): die NACHFOLGERIN mit dem strengen istDaheim (server/datengrenze.ts, das Unbekanntes als
// nicht-daheim zählt), die VORGÄNGERIN nach ihrem Harness (vorgaengerinDaheim dort: claude, agy oder unbekannt/null ist
// daheim, egal was der Modell-String sagt; nur ein bekannt-anderer-Anbieter-Harness zählt als nicht-daheim). Sonst weist
// sie mit einem Satz ab, der beide nennt, in der Form von `persoenlichAbgelehnt` dort. Eine Vorgängerin, die sie nicht
// benennen kann (kein Record, kein Start-Eintrag, keine Gesprächs-Id), ZÄHLT ALS DAHEIM: der Text bleibt daheim — in der
// Datengrenze steht „im Zweifel bleibt der Text daheim“, hier bedeutet es die Ablehnung. Geht die spätere Suchtür (K14)
// weiter zurück, gilt die Regel je Gespräch neu: diese Kernfunktion urteilt pro (Vorgängerin, Nachfolgerin)-Paar und
// merkt sich nichts, also kann eine Suche sie nicht überspringen.
//
// WAS „GROSS“ IST (Entscheid dieses Baus, geht in den Bericht): eine Antwort der Vorgängerin, deren TEXT-Blöcke
// zusammen mindestens VORGAENGERIN_MIN_CHARS Zeichen tragen — eine kurze Stand-Zeile ist keine „große
// Textausgabe“, ein echter Antworttext fällt weit darüber. Nur TEXT zählt: keine Werkzeugaufrufe, keine
// Werkzeug-Ergebnisse, kein Denken (thinking-Blöcke bleiben draußen — auf pi wie auf Claude Code liegt
// Zwischenturn-Text dort als Denken und erreicht die Person nicht; die Nachfolgerin liest ihn also nicht nach,
// der Hinweis im Brief regelt den Unterschied: wo Übergabe und Antworten sich unterscheiden, zählt die JÜNGERE —
// jede Antwort trägt hier ihr ts, und predecessor.handoverWrittenAt daneben die Zeit, zu der die Übergabe geschrieben
// wurde, im selben Format — nicht die der Nachfolge; Prüfung Runde 1 und 2, D6; server.ts#vorgaengerinTuer).
//
// UNGEKÜRZT heisst: die Tür schneidet nichts. Der Leser der Vorgängerin (viewEntry mit full, readPiSession)
// trägt eigene Blockgrenzen (Claude-Text komplett bei full; pi-Blöcke trimmt sein Leser bei 40 000 Zeichen) —
// die 1500-Zeichen- und die nach-der-Übergabe-Grenze des Knopfs gelten hier nicht.
//
// SECRETS: die Tür weitet den Lesekreis eines Gesprächs — drum grenzt sie eng: eigenes Token, eigene Linie,
// nur die direkte Vorgängerin, nur TEXT-Antworten an die Person, und die Datengrenze oben. Es gibt keinen
// Linien- oder Sitz-Parameter, also keinen Weg, an einer fremden Linie zu ziehen.
import { istDaheim, vorgaengerinDaheim } from "./datengrenze";
import type { TEntry } from "./conversation-read";

/** Eine große Text-Antwort: mindestens so viele Zeichen in ihren TEXT-Blöcken. */
export const VORGAENGERIN_MIN_CHARS = 200;

export interface GrosseAntwort { ts: string | null; chars: number; text: string }

/** Die großen TEXT-Antworten des Gesprächs, in Gesprächsordnung (die letzte zuletzt). Rein. */
export function grosseAntworten(entries: readonly TEntry[]): GrosseAntwort[] {
  const antworten: GrosseAntwort[] = [];
  for (const e of entries) {
    if (e.role !== "assistant" || e.meta) continue;
    const text = e.blocks.filter((b) => b.t === "text").map((b) => b.text).join("\n").trim();
    if (text.length < VORGAENGERIN_MIN_CHARS) continue;
    antworten.push({ ts: e.ts, chars: text.length, text });
  }
  return antworten;
}

/** Die letzten zwei großen Antworten — was die Tür zustellt, ungekürzt. Rein. */
export function letzteAntworten(entries: readonly TEntry[]): GrosseAntwort[] {
  return grosseAntworten(entries).slice(-2);
}

const sitzName = (harness: string | null | undefined, model: string | null | undefined): string =>
  `${harness || "claude"}/${model || "default"}`;

/** Der Satz der Abweisung (Punkt 5), in der Form von datengrenze.persoenlichAbgelehnt — er nennt BEIDE:
 *  Vorgängerin (harness/modell, oder die unbenannte, die als daheim zählt) und Nachfolgerin. Rein. */
export const vorgaengerinAbgelehnt = (pred: { harness: string | null; model: string | null } | null,
  succ: { harness: string | null; model: string | null }): string =>
  `personal conversation of ${pred ? sitzName(pred.harness, pred.model) : "an unnamed predecessor (counted daheim)"}`
    + ` is not delivered to a seat outside Anthropic and Google: ${sitzName(succ.harness, succ.model)}`;

/** DIE ENTSCHEIDUNG DER TÜR (Punkt 5; Fix-Auftrag 1: Anthropic und Google auf derselben Seite). Rein: antworten
 *  (200), nichts gefunden (200 mit reason) oder die Datengrenze weist ab (409 mit einem Satz, der beide nennt).
 *  Die Nachfolgerin zählt streng (istDaheim), die Vorgängerin nach ihrem Harness (vorgaengerinDaheim) — eine
 *  Vorgängerin, die nicht benannt ist, zählt als daheim: der Text bleibt daheim. */
export function vorgaengerinEntscheid(f: { successor: { harness: string | null; model: string | null };
  predecessor: { harness: string | null; model: string | null } | null }):
  { status: 200 | 409; error?: string } {
  if (istDaheim(f.successor.harness, f.successor.model)) return { status: 200 };
  const predDaheim = f.predecessor === null ? true : vorgaengerinDaheim(f.predecessor.harness);
  if (!predDaheim) return { status: 200 };
  return { status: 409, error: vorgaengerinAbgelehnt(f.predecessor, f.successor) };
}
