// WER EINEN EIGENEN PACK ÜBERSCHREIBEN DARF (Stück 5, Punkt 8, 4.11.: eigene Packs reisen mit). Ein eigener Pack trug bisher nur „von: Slot N“,
// und jeder Sitz mit dem Recht `text.pack` ersetzte jeden. Jetzt trägt er eine Herkunft (server/eigene-packs.ts#PackHerkunft), und diese Regel liest sie. Rein.
//
// EIGEN HEISST GLEICHE LINIE ODER GLEICHER GESPEICHERTER AGENT. Darüber hinaus:
// - ein Sitz, den die Person selbst geöffnet hat, darf die Packs der anderen Sitze ersetzen, die sie selbst geöffnet hat — und die Packs von vor der
//   Herkunftsmarke, die als ihre zählen. Quer (andere Linie) bleibt der alte Text erhalten, und der Start-Brief der Leser sagt „changed by …“;
// - ein Kindsitz (von einem Sitz geöffnet) und ein Sitz aus einer fremden Datei oder aus einem Agenten fremder Herkunft ersetzen nur ihre eigenen Packs;
//   an einem anderen scheitert der Weg mit einer 409, die nennt, an wen der Vorschlag geht.
import type { EigenerPack, PackHerkunft } from "./eigene-packs";

/** Wie der Schreibende dasteht: seine Linie, sein Slot, der gespeicherte Agent, aus dem er kam, und ob er einer der eigenen Sitze der Person ist. */
export interface SchreibendeLage {
  readonly slot: number;
  /** Slot.linie: sie trägt über Nachfolgen hinweg */
  readonly linie: string | null;
  /** die Kennung des gespeicherten Agenten, aus dem der Sitz startete */
  readonly agent: string | null;
  /** nicht ein Sitz der Person: von einem Sitz geöffnet (Kind), aus einer Konstellationsdatei einer anderen Fleet, oder aus einem Agenten fremder Herkunft */
  readonly fremd: boolean;
}

/** Die Herkunft, die der Pack bekommt, den dieser Sitz schreibt. */
export const herkunftDesSchreibenden = (l: SchreibendeLage): PackHerkunft => ({
  ...(l.linie ? { linie: l.linie } : {}), ...(l.agent ? { agent: l.agent } : {}), ...(l.fremd ? { fremd: true as const } : {}),
});

export type Entscheid =
  | { readonly ok: true; readonly quer: boolean }
  | { readonly ok: false; readonly error: string; readonly anSlot: number | null };

/** Darf dieser Sitz den vorhandenen Pack ersetzen? `anSlot`: der Sitz, dessen Linie ihn schrieb und der laut `lebende` (Linie → Slot) jetzt noch da ist, sonst keiner:
 *  „Slot N“ in der `von`-Zeile ist keine Identität (Slots werden wiederverwendet, Prüfung Stück 5, D6) und nennt darum nie einen Empfänger. */
export function darfUeberschreiben(alt: Pick<EigenerPack, "id" | "von" | "herkunft"> | null, l: SchreibendeLage,
  lebende: (linie: string) => number | null = () => null): Entscheid {
  if (!alt) return { ok: true, quer: false };
  const h = alt.herkunft;
  const gleicheLinie = !!h?.linie && h.linie === l.linie;
  const gleicherAgent = !!h?.agent && h.agent === l.agent;
  if (gleicheLinie) return { ok: true, quer: false };
  // ein Pack von vor der Herkunftsmarke, den derselbe Slot schrieb, ist seiner: ein Neustart oder eine Nachfolge ändert die `von`-Zeile nicht. Das gilt nur für einen Sitz der Person:
  // einem Kind oder einem Sitz aus einer fremden Datei, der den Slot später übernahm, gibt eine Slotnummer nichts frei (D6)
  if (!h && !l.fremd && alt.von === `Slot ${l.slot}`) return { ok: true, quer: false };
  // der gleiche gespeicherte Agent gilt als eigen; die Leser einer anderen Linie sehen es trotzdem („changed by“)
  if (gleicherAgent) return { ok: true, quer: true };
  // ein Sitz der Person ersetzt, was ein anderer Sitz der Person schrieb, und was als ihres zählt (keine Herkunftsmarke)
  if (!l.fremd && !h?.fremd) return { ok: true, quer: true };
  const an = h?.linie ? lebende(h.linie) : null;
  const wer = an !== null ? `the session in slot ${an}` : "the seat that wrote it";
  const warum = l.fremd ? "a seat that another seat opened, or that came from a file, replaces only the packs of its own line"
    : "this pack was written by a seat that came from a file or was opened by another seat, and such a pack changes only through its own line";
  return { ok: false, anSlot: an, error: `„${alt.id}“ is not yours to replace — ${warum}. Propose your text to ${wer}${an !== null ? ` (POST /api/self/messages to {"kind":"session","slot":${an}})` : ""}, or write yours under another id.` };
}
