// EINE SESSION RICHTET IHRE NACHFOLGERIN EIN (Harness 2.0, Kern „einrichten“; Owner 24.10. über Slot 6: „[Zitat entfernt]“
// , ohne seinen Klick, solange es danach
// sichtbar ist). Bis hierher konnte eine Session ihrer Nachfolgerin nur weniger geben (POST /api/self/weglassen). Jetzt gibt sie ihr Text
// dazu, und nur Text: Packs (aus Fleets Register oder eigene, server/eigene-packs.ts) und einen Zweck. Rechte, Modell, Hooks und MCP gibt
// sich eine Session nie selbst; die Tür hat für sie kein Feld.
//
// Gesetzt wird am eigenen Slot und für die Nachfolge (`naechster`): ein Neustart derselben Belegung behält ihren Start. Die Nachfolge macht
// `naechster` zu `jetzt` und hält fest, was neu ist (`neu`); daraus macht das Board sein Zeichen („gave itself N stones“). Rein.
import { MAX_AGENTMD_BYTES } from "./agentmd";
import { packAuswahlVon, packVererbbar, packWahlEintraege, wegeGeladen, type BibliothekWahl, type PackWeg, type SeatKnowledge } from "./sitz-wissen";
import { agentName, unteragentenWahl } from "./unteragenten";

export interface SelbstStart {
  /** Packs zusätzlich zu dem, was die Bibliothek diesem Sitz gibt, in der Reihenfolge der Tür */
  readonly packs: readonly string[];
  /** ihr Weg je Pack, wo eine Wahl ihn nannte oder als neue Wahl auflöste (Strang CE, server/sitz-wissen.ts#wegeDerWahl):
   *  „start“ wörtlich, „[Zitat entfernt]“ nur die Zeile. Fehlt die Karte (jede vor der Wahl gespeicherte Einrichtung), liest jeder Pack „[Zitat entfernt]“. */
  readonly wege?: Readonly<Record<string, PackWeg>>;
  /** der Zweck, den die Vorgängerin geschrieben hat */
  readonly zweck: string | null;
  /** die Rollen, die dieser Start als Subagenten bekommt (server/unteragenten.ts); fehlt = Fleets Voreinstellung (FLEET_UNTERAGENTEN, wo die Bibliothek an ist) */
  readonly unteragenten?: readonly string[];
  /** Packs, die die Nachfolgerin NICHT trägt: was dieser Sitz von selbst bekam, nimmt die Vorgängerin heraus; was ihre Öffnerin
   *  beim Start ausdrücklich nannte, bleibt (Auftrag 5, T5). Die Tür verwahrt sich gegen Ids, die nicht dazu passen. */
  readonly ohne: readonly string[];
}
export interface SlotSelbst {
  /** womit diese Belegung gestartet ist */
  readonly jetzt: SelbstStart;
  /** was die Nachfolgerin bekommt; null = dasselbe wie jetzt */
  readonly naechster: SelbstStart | null;
  /** was diese Belegung gegenüber ihrer Vorgängerin neu bekam, je Stein ein Wort: die Pack-Ids, dann „purpose“ */
  readonly neu: readonly string[];
  /** was die Vorgängerin dieser Nachfolgerin gegenüber ihrem eigenen Start aus dem Start nahm (Auftrag 5, T5): nur der Brief der Übergabe liest es */
  readonly weg?: readonly string[];
  /** Packs, die diese Belegung von der Session erbte, die sie öffnete: Pack-Id → ihr wahrer Autor („the session in slot N“); nur der Start des Kindes liest es */
  readonly geerbt?: Readonly<Record<string, string>>;
  /** die Zeit der letzten Tür mit `wann: "jetzt"`: diese Belegung liest ihren Start nach jedem Neustart frisch (server/einrichten-jetzt.ts) */
  readonly frisch?: number;
  /** der Start, den das laufende Gespräch liest, solange ein Neustart für `frisch` aussteht: gesetzt bei der ersten Tür mit `wann: "jetzt"`,
   *  behalten bei einer weiteren vor dem Neustart. Er steht im Zustand, damit ein Neustart des Fleet-Servers weiß, was sich ändert (D2, D3). */
  readonly laeuft?: SelbstStart;
  /** die Steine, die diese Belegung sich selbst mit `wann: "jetzt"` schrieb, je Stein ein Wort („purpose“, Pack-Ids): ihr Start nennt sie als
   *  Autorin, nicht die Vorgängerin (D8). Die Nachfolgerin erbt es nicht: für sie schrieb sie die Vorgängerin. */
  readonly vonDir?: readonly string[];
  /** Packs, die die Öffnerin beim Start dieser Linie nannte (Slot.bibliothek als Liste) und die sie oder der Owner für den NÄCHSTEN Start
   *  zurücknahm (POST /api/self/seats/<n>/zuruecknehmen, POST /api/slots/<n>/zuruecknehmen): Pack-Id → wer. Der laufende Start bleibt. */
  readonly zurueck?: Readonly<Record<string, string>>;
  /** was die Nachfolge dieser Belegung aus der genannten Liste nahm (aus `zurueck` der Vorgängerin): Pack-Id → wer; ihr Start zeigt je Pack eine − Zeile */
  readonly genommen?: Readonly<Record<string, string>>;
}

export const ZWECK_MAX_BYTES = MAX_AGENTMD_BYTES;
const LEER: SelbstStart = { packs: [], zweck: null, ohne: [] };
/** die zwei Karten des Zurücknehmens, wie sie an einem Slot stehen: nur, wo sie etwas tragen */
const mitKarten = (s: SlotSelbst | null | undefined): Pick<SlotSelbst, "zurueck" | "genommen"> => ({
  ...(s?.zurueck && Object.keys(s.zurueck).length ? { zurueck: s.zurueck } : {}), ...(s?.genommen && Object.keys(s.genommen).length ? { genommen: s.genommen } : {}) });
const leer = (x: SelbstStart): boolean => !x.packs.length && x.zweck === null && !x.ohne.length && x.unteragenten === undefined;
const mitWahl = (x: SelbstStart, u: readonly string[] | undefined): SelbstStart => ({
  packs: x.packs, zweck: x.zweck, ohne: x.ohne, ...(x.wege && Object.keys(x.wege).length ? { wege: x.wege } : {}),
  ...(u === undefined ? {} : { unteragenten: [...u] }) });

/** Der Block im Systemzusatz. Er sagt, wer ihn schrieb: nicht der Owner, sondern die Vorgängerin, oder die Session selbst in diesem Gespräch
 *  (`vonDir`, nach `wann: "jetzt"`). */
export const zweckBlock = (zweck: string, vonDir = false): string =>
  `PURPOSE (${vonDir ? "written by you in this conversation, POST /api/self/einrichten wann jetzt" : "written for you by your predecessor in this slot"}):\n${zweck}`;
/** Der Autor eines Packs, den sich die Session selbst mit `wann: "jetzt"` gab, in ihrem eigenen Start. */
export const SELBST_AUTOR = "you, in this conversation (POST /api/self/einrichten, wann jetzt)";
/** Schrieb diese Belegung ihren Zweck selbst? */
export const zweckVonDir = (s: SlotSelbst | null | undefined): boolean => !!s?.vonDir?.includes("purpose");
/** Die Autoren der Packs im Start dieser Belegung, die nicht aus der Bibliothek kommen: geerbte nennen ihre Öffnerin, selbst geschriebene die
 *  Session; was fehlt, nennt der Start „your predecessor in this slot“. */
export function autorenDesStarts(s: SlotSelbst | null | undefined): Readonly<Record<string, string>> {
  const eigene = (s?.vonDir ?? []).filter((w) => w !== "purpose" && s!.jetzt.packs.includes(w));
  return { ...(s?.geerbt ?? {}), ...Object.fromEntries(eigene.map((id) => [id, SELBST_AUTOR])) };
}

/** Der Slot, wenn ein Neustart dieser Belegung ein NEUES Gespräch beginnt (kein Transkript, D10): wer dann liest, schrieb die Steine nicht in
 *  diesem Gespräch, also nennt sein Start sie wie nach einer Nachfolge („your predecessor“). Alles andere bleibt. Rein. */
export function ohneVonDir(s: SlotSelbst): SlotSelbst {
  if (!s.vonDir) return s;
  const { vonDir: _weg, ...rest } = s;
  return rest;
}

/** Der Autor jeder + Zeile, die eine Vorgängerin ihrem Nachfolger gibt (Owner 2026-10-26: „[Zitat entfernt]“). */
export const NACHFOLGE_AUTOR = "your predecessor in this slot";

/** Ein Stein, wie die Nachfolgerin ihn im Brief bekommt: `id` null = der Zweck, sonst der Pack. */
export interface NachfolgeStein { readonly id: string | null; readonly text: string }

/** Der Block für einen Harness ohne Fleets Systemprompt: je Stein EINE + Zeile mit ihrem Autor, danach ihr Text; danach je
 *  herausgenommener Pack eine − Zeile mit ihrem Autor (Auftrag 5, T5). So erreicht die Nachfolgerin auf jedem Harness, was ihre
 *  Vorgängerin ihr gab — und was sie ihr nahm —, und der Brief zeigt es als + und − Zeilen. */
export function nachfolgeSteineBlock(steine: readonly NachfolgeStein[], weg: readonly string[] = []): string | null {
  if (!steine.length && !weg.length) return null;
  const zeilen = steine.flatMap((stein) => [
    `+ ${stein.id === null ? "purpose" : `context pack ${stein.id}`} (author: ${NACHFOLGE_AUTOR})`,
    stein.text,
  ]);
  return ["YOUR PREDECESSOR'S STONES (POST /api/self/einrichten): one + line per stone, its text follows.", ...zeilen,
    ...weg.map((id) => `− pack ${id} (author: ${NACHFOLGE_AUTOR}, POST /api/self/einrichten ohne)`)].join("\n");
}

/** DIE TÜR: `purpose` (Text oder null), `packs` und `ohne` (Ids oder — für `packs` — { "id", "way" }) und `subagents` (Rollen-Ids, null = Fleets Voreinstellung), alle optional; ein
 *  fehlendes Feld bleibt, wie es für die Nachfolgerin steht. `wege`: der gelöste Weg je Pack der `packs`-Liste — der Server löst ihn vor der Tür gegen das
 *  Wissen des Sitzes (Angabe gilt, sonst der Weg des Packs, sonst „skill“, server/sitz-wissen.ts#wegeDerWahl) —, damit die gespeicherte Einrichtung ihren
 *  Start selbst beschreibt, ohne das Wissen noch einmal zu lesen. Ob jede Id ein Pack ist, den dieser Sitz bekommen kann, prüft der Server
 *  (packAuswahlFehlt), für `ohne`, dass der Pack einer ist, den der Sitz von selbst bekam, ebenso, und ob jede Rolle eine ist, die er öffnen
 *  dürfte (rolleSteinDerTuer). `benannt` sind die Ids, die die Öffnerin beim Start ausdrücklich nannte (Slot.bibliothek als Liste): ein solcher
 *  Pack bleibt, und die Tür antwortet 409. */
export function einrichtenDerTuer(body: unknown, s: SlotSelbst | null, benannt: readonly string[] = [], wege: Readonly<Record<string, PackWeg>> = {}):
  { ok: true; naechster: SelbstStart; jetzt: boolean } | { ok: false; error: string; status?: number } {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  const fremd = b ? Object.keys(b).filter((k) => k !== "purpose" && k !== "packs" && k !== "ohne" && k !== "subagents" && k !== "wann") : [];
  if (fremd.length) return { ok: false, error: `this door only adds text — it reads purpose, packs, ohne and subagents, never ${fremd.join(", ")} (rights, model, hooks and MCP are the owner's)` };
  if (b && b.wann !== undefined && b.wann !== "jetzt" && b.wann !== "naechster")
    return { ok: false, error: 'wann is "jetzt" (this conversation, after a restart when this turn ends) or "naechster" (your successor, the default)' };
  const jetzt = b?.wann === "jetzt";
  if (!b || !("purpose" in b || "packs" in b || "ohne" in b || "subagents" in b) && !jetzt) return { ok: false, error: 'expected { "purpose": text | null, "packs": [pack ids], "ohne": [pack ids], "subagents": [role ids] | null } — one of them at least' };
  const bisher = s ? s.naechster ?? s.jetzt : LEER;
  let zweck = bisher.zweck;
  if ("purpose" in b) {
    if (b.purpose === null) zweck = null;
    else if (typeof b.purpose !== "string" || !b.purpose.trim()) return { ok: false, error: "purpose must be a non-empty text, or null to take it back" };
    else if (Buffer.byteLength(b.purpose.trim()) > ZWECK_MAX_BYTES) return { ok: false, error: `purpose is larger than ${ZWECK_MAX_BYTES / 1000} KB` };
    else zweck = b.purpose.trim();
  }
  let packs = bisher.packs;
  let startWege: Readonly<Record<string, PackWeg>> = bisher.wege ?? {};
  if ("packs" in b) {
    const liste = Array.isArray(b.packs) ? packWahlEintraege(b.packs) : null;
    if (liste === null) return { ok: false, error: "packs must be a list of distinct pack ids and { \"id\", \"way\" } entries" };
    packs = liste.ids;
    // die Wege der neuen Liste: der Server löst sie vor der Tür (Angabe gilt, sonst der Pack, sonst „skill“) und gibt sie hier ganz an —
    // Karten zu Ids, die nicht mehr gewählt sind, fallen mit ihnen; eine Angabe im Eintrag gilt, wo der Aufrufer sie nicht schon löste
    startWege = { ...liste.genannt, ...Object.fromEntries(Object.entries(wege).filter(([id]) => liste.ids.includes(id))) };
    startWege = Object.fromEntries(Object.entries(startWege).filter(([id]) => packs.includes(id)));
  }
  let unteragenten = bisher.unteragenten;
  if ("subagents" in b) {
    if (b.subagents === null) unteragenten = undefined;
    else {
      const u = unteragentenWahl(b.subagents);
      if (!u.ok) return { ok: false, error: u.error };
      unteragenten = u.wahl;
    }
  }
  let ohne = bisher.ohne;
  if ("ohne" in b) {
    const liste = Array.isArray(b.ohne) ? packAuswahlVon(b.ohne) : null;
    if (liste === null) return { ok: false, error: "ohne must be a list of distinct pack ids" };
    ohne = liste === false ? [] : liste;
    const genannt = ohne.filter((id) => benannt.includes(id));
    if (genannt.length) return { ok: false, status: 409, error: `your opener named pack ${genannt.join(", ")} explicitly at your start — it stays with you; ohne takes out only a pack you got without a name` };
  }
  // D4 (fix-1): dieselbe Id fährt oder bleibt heraus, nicht beides — im selben Body wie gegen den Stand, der es schon gibt
  const doppelt = ohne.filter((id) => packs.includes(id));
  if (doppelt.length) return { ok: false, status: 409, error: `pack ${doppelt.join(", ")} is named in packs and ohne — it either rides or stays out, not both` };
  return { ok: true, naechster: mitWahl({ packs: [...packs], zweck, ohne: [...ohne], ...(Object.keys(startWege).length ? { wege: startWege } : {}) }, unteragenten), jetzt };
}

/** Der Slot nach der Tür: `naechster` steht, solange er sich von `jetzt` unterscheidet; null, wenn nichts mehr gesetzt ist. */
export function mitNaechstem(s: SlotSelbst | null, naechster: SelbstStart): SlotSelbst | null {
  const jetzt = s?.jetzt ?? LEER;
  const gleich = gleicherStart(jetzt, naechster);
  if (leer(jetzt) && gleich && !Object.keys(mitKarten(s)).length) return null;
  return { jetzt, naechster: gleich ? null : naechster, neu: s?.neu ?? [], ...(s?.geerbt ? { geerbt: s.geerbt } : {}), ...(s?.frisch ? { frisch: s.frisch } : {}),
    ...(s?.laeuft ? { laeuft: s.laeuft } : {}), ...(s?.vonDir ? { vonDir: s.vonDir } : {}), ...mitKarten(s) };
}
/** Der Slot nach der Tür mit `wann: "jetzt"`: der neue Start gilt für diese Belegung (und bleibt der nächste), `neu` zählt dazu, was sie sich
 *  gab, und `frisch` ist die Zeit der Tür. Ein geerbter Pack, den der neue Start nicht mehr trägt, verliert seinen Autor. Rein. */
export function mitJetzt(s: SlotSelbst | null, start: SelbstStart, am: number, ausstehend = false): SlotSelbst {
  const vorher = s?.jetzt ?? LEER;
  const neu = [...new Set([...(s?.neu ?? []), ...neuGegenueber(start, vorher)])];
  const geerbt = s?.geerbt ? Object.fromEntries(Object.entries(s.geerbt).filter(([id]) => start.packs.includes(id))) : {};
  // `ausstehend`: ein früherer Neustart wartet noch, das Gespräch liest also weiter den Start vor jener Tür
  const laeuft = ausstehend && s?.laeuft ? s.laeuft : vorher;
  // die Steine, die sie sich selbst schrieb (D8): die neuen dieser Tür und die früheren, die der Start noch trägt
  const vonDir = [...new Set([...(s?.vonDir ?? []).filter((w) => w === "purpose" ? start.zweck !== null : start.packs.includes(w)),
    ...neuGegenueber(start, vorher).filter((w) => !w.startsWith("subagent:"))])];
  return { jetzt: start, naechster: null, neu, ...(Object.keys(geerbt).length ? { geerbt } : {}), frisch: am, laeuft, ...(vonDir.length ? { vonDir } : {}), ...mitKarten(s) };
}
/** Der Start, den das laufende Gespräch liest: bei einem ausstehenden Neustart `laeuft`, sonst `jetzt`. Rein. */
export const laufenderStart = (s: SlotSelbst | null, ausstehend: boolean): SelbstStart => (ausstehend ? s?.laeuft : undefined) ?? s?.jetzt ?? LEER;
const gleicherStart = (a: SelbstStart, b: SelbstStart): boolean => a.zweck === b.zweck && a.packs.join("\n") === b.packs.join("\n") && a.ohne.join("\n") === b.ohne.join("\n")
  && (a.unteragenten === undefined) === (b.unteragenten === undefined) && (a.unteragenten ?? []).join("\n") === (b.unteragenten ?? []).join("\n")
  && JSON.stringify(a.wege ?? {}) === JSON.stringify(b.wege ?? {});

/** DIE SUBAGENTEN, DIE EINE ÖFFNERIN IHREM KIND NENNT (seats/open und branches/open, Feld `subagents`): sie stehen in seinem jetzigen Start
 *  neben dem, was es erbte. Rein. */
export function mitUnteragenten(s: SlotSelbst | null, wahl: readonly string[]): SlotSelbst {
  return s ? { ...s, jetzt: mitWahl(s.jetzt, wahl) } : { jetzt: { packs: [], zweck: null, ohne: [], unteragenten: [...wahl] }, naechster: null, neu: [] };
}

/** DIE PACKS, DIE EINE ÖFFNERIN IHREM KIND MITGIBT (Owner 28.10.: „[Zitat entfernt]“): ein Sitz,
 *  den eine Session auf einem BRANCH öffnet, startet sonst ohne Wissen und entdeckt die Welt jedes Mal neu. Er bekommt ihre Packs als Text —
 *  die, mit denen sie läuft, und die, die sie sich für ihre Nachfolgerin gab —, nie ihren Zweck (der bleibt ihre). Persönliche Packs erbt er
 *  nie (Owner 5.11.: „[Zitat entfernt]“): ein privater, ein mitgereister und ein als persönlich gemarkter Pack geht nur
 *  mit, wer ihn beim Öffnen selbst nennt, und das geht an dieser Tür, wie es geht. Jeder geerbte Pack trägt als Autor die Öffnerin mit
 *  Slot (`geerbt`), nicht „your predecessor in this slot“. Rechte, Modell, Effort und Sandbox stehen nicht in dieser Form und gehen darum
 *  nie mit. `k`: das Wissen, an dem sich zeigt, welcher Pack persönlich ist; null = nicht zu lesen, dann geht nichts mit. Rein. */
export function selbstGeerbt(s: SlotSelbst | null, slot: number, k: SeatKnowledge | null): SlotSelbst | null {
  const alle = [...new Set([...(s?.jetzt.packs ?? []), ...(s?.naechster?.packs ?? [])])];
  const packs = k ? alle.filter((id) => packVererbbar(id, k)) : [];
  if (!packs.length) return null;
  const von = `the session in slot ${slot}`;
  // der Weg reist mit (Strang CE): der Pack kommt beim Kind so, wie die Öffnerin ihn wählte — soweit er von ihr stammt (`jetzt`); was nur
  // für ihre Nachfolgerin stand (`naechster`), trägt seine Karte dort und ist hier nicht dabei
  const wege = Object.fromEntries(Object.entries(s?.jetzt.wege ?? {}).filter(([id]) => packs.includes(id)));
  return { jetzt: { packs, zweck: null, ohne: [], ...(Object.keys(wege).length ? { wege } : {}) }, naechster: null, neu: [], geerbt: Object.fromEntries(packs.map((id) => [id, von])) };
}

/** WAS EIN KIND VON SEINER ÖFFNERIN ERBT, je Tür (Auftrag Erbe nur am Branch, Owner 5.11.): Die Ordner-Tür erbt nichts, weder Packs noch
 *  Bibliothekswahl; sie startet mit dem, was der Body ihm gibt. Die Branch-Tür erbt ihre Bibliothekswahl (eine eigene im Body gilt vor ihr)
 *  und ihre Packs — beides ohne persönliche Packs, so wie die Tür sie in `bibliothek` abweist. Rein. */
export function erbeDerTuer(tuer: "ordner" | "branch", oeffnerin: { slot: number; bibliothek: BibliothekWahl | null | undefined; wege?: Readonly<Record<string, PackWeg>>; selbst: SlotSelbst | null } | null,
  eigene: { gegeben: boolean; wahl: BibliothekWahl | null }, k: SeatKnowledge | null): { bibliothek: BibliothekWahl | null; wege: Readonly<Record<string, PackWeg>>; selbst: SlotSelbst | null } {
  if (tuer === "ordner" || !oeffnerin) return { bibliothek: eigene.wahl, wege: {}, selbst: null };
  const bisher = oeffnerin.bibliothek ?? null;
  const bibliothek = eigene.gegeben ? eigene.wahl
    : !Array.isArray(bisher) ? bisher
    : !k ? null
    : ((rest) => rest.length ? rest : false)(bisher.filter((id) => packVererbbar(id, k)));
  // die Karte reist mit der Liste, soweit sie weiterführt: eine eigene im Body hat keine, ein wörtliches `true`/`false` auch nicht
  const wege = eigene.gegeben || !Array.isArray(bibliothek) ? {} : Object.fromEntries(Object.entries(oeffnerin.wege ?? {}).filter(([id]) => bibliothek.includes(id)));
  return { bibliothek, wege, selbst: selbstGeerbt(oeffnerin.selbst, oeffnerin.slot, k) };
}

/** WAS DIE NACHFOLGERIN TRÄGT: der nächste Start wird ihr jetziger, `neu` nennt, was sie gegenüber der Vorgängerin mehr hat, und `weg`, was die
 *  Vorgängerin ihr gegenüber aus dem Start nahm — aus packs heraus oder über `ohne` (Auftrag 5, T5); ihr Brief zeigt es als − Zeile. `standard`: die
 *  Subagenten, die ein Start ohne eigene Liste bekommt (wie bei einrichtenZeilen) — ein Subagent, den die Vorgängerin so schon hatte, ist nicht neu. */
export function selbstDerNachfolge(s: SlotSelbst | null, standard: readonly string[] = []): SlotSelbst | null {
  if (!s) return null;
  const jetzt = s.naechster ?? s.jetzt;
  const neu = neuGegenueber(jetzt, s.jetzt, standard);
  // D5 (fix-1): ein Wegfall, der schon gilt, ist kein neuer — weg nennt nur, was gegenüber dem getragenen Stand NEU herausfiel
  const weg = [...new Set([...s.jetzt.packs.filter((id) => !jetzt.packs.includes(id)),
    ...(s.naechster?.ohne ?? []).filter((id) => !s.jetzt.ohne.includes(id))])];
  // was die Öffnerin oder der Owner aus der genannten Liste zurücknahm, ist für die Nachfolgerin genommen; für deren Nachfolgerin nicht mehr (die Liste nennt es nicht)
  const genommen = s.zurueck && Object.keys(s.zurueck).length ? { genommen: s.zurueck } : {};
  // ein leerer Start trägt nichts Eigenes — aber kam die Voreinstellung zurück (eine eigene [] auf null gesetzt), sagt der Brief es wie einrichten
  if (leer(jetzt) && !neu.length && !weg.length && !genommen.genommen) return null;
  return { jetzt, naechster: null, neu, ...(weg.length ? { weg } : {}), ...genommen };
}

/** DIE LISTE, MIT DER DIE NACHFOLGE STARTET: die Liste der Öffnerin ohne das, was sie oder der Owner zurücknahm; eine Liste, die so leer
 *  wird, ist `false` (keine Bibliothek), wie an der Tür (`bibliothek: []`). Alles andere bleibt, wie es ist. Rein. */
export function bibliothekDerNachfolge(wahl: BibliothekWahl | null, s: SlotSelbst | null | undefined): BibliothekWahl | null {
  if (!Array.isArray(wahl) || !s?.zurueck) return wahl;
  // an own key only: a pack named like a key of every object (constructor, toString) is no take-back
  const rest = wahl.filter((id) => !Object.hasOwn(s.zurueck!, id));
  return rest.length === wahl.length ? wahl : rest.length ? rest : false;
}
/** Der Slot nach dem Zurücknehmen: `zurueck` nennt die Packs und wer sie nahm; was schon zurückgenommen war, behält seinen ersten Autor. Rein. */
export function mitZurueck(s: SlotSelbst | null, ids: readonly string[], wer: string): SlotSelbst {
  const zurueck = { ...Object.fromEntries(ids.map((id) => [id, wer])), ...(s?.zurueck ?? {}) };
  return s ? { ...s, zurueck } : { jetzt: LEER, naechster: null, neu: [], zurueck };
}
/** Die − Zeile im Start der Nachfolgerin, je Pack, den ihre Öffnerin genannt hatte und der zurückgenommen ist. */
export const genommenZeile = (id: string, wer: string): string =>
  `− pack ${id} (author: ${wer}): taken back from the packs your opener named at your line's start`;
export function neuGegenueber(jetzt: SelbstStart, vorher: SelbstStart, standard: readonly string[] = []): string[] {
  const war = new Set(vorher.packs);
  const warU = new Set(vorher.unteragenten ?? standard);
  return [...jetzt.packs.filter((id) => !war.has(id)), ...(jetzt.zweck !== null && jetzt.zweck !== vorher.zweck ? ["purpose"] : []),
    ...(jetzt.unteragenten ?? standard).filter((id) => !warU.has(id)).map((id) => `subagent:${id}`)];
}

/** Die Zeilen der Antwort: was die Nachfolgerin gegenüber diesem Start mehr (+), weniger (−) oder anders (~) bekommt — weniger auch, was die
 *  Vorgängerin über `ohne` NEU herausnahm; ein Wegfall, der schon gilt, ist keine Zeile (D5, fix-1). `standard`: die Subagenten,
 *  die ein Start ohne eigene Liste bekommt (FLEET_UNTERAGENTEN, wo die Bibliothek an ist). */
export function einrichtenZeilen(jetzt: SelbstStart, naechster: SelbstStart, standard: readonly string[] = []): string[] {
  const uWar = jetzt.unteragenten ?? standard, uWird = naechster.unteragenten ?? standard;
  const war = new Set(jetzt.packs), wird = new Set(naechster.packs);
  const erste = (t: string): string => { const z = t.split("\n")[0]!; return z.length > 80 ? `${z.slice(0, 79)}…` : z; };
  const weg = [...new Set([...jetzt.packs.filter((id) => !wird.has(id)), ...naechster.ohne.filter((id) => !jetzt.ohne.includes(id))])];
  return [...naechster.packs.filter((id) => !war.has(id)).map((id) => `+ Pack ${id}`),
    ...weg.map((id) => `− Pack ${id}`),
    ...(naechster.zweck !== null && jetzt.zweck === null ? [`+ Zweck: ${erste(naechster.zweck)}`]
      : naechster.zweck === null && jetzt.zweck !== null ? ["− Zweck"]
      : naechster.zweck !== jetzt.zweck ? [`~ Zweck: ${erste(naechster.zweck!)}`] : []),
    ...uWird.filter((id) => !uWar.includes(id)).map((id) => `+ subagent ${id}`), ...uWar.filter((id) => !uWird.includes(id)).map((id) => `− subagent ${id}`)];
}

/** Die Zeile im Brief der Nachfolgerin; null, wenn sie nichts Neues hat und nichts wegfiel. Das Wegfallene trägt ihren Autor:
 *  die Vorgängerin nahm es heraus (Auftrag 5, T5). */
export function nachfolgeZeile(s: SlotSelbst | null): string | null {
  const genommen = Object.entries(s?.genommen ?? {});
  if (!s || !s.neu.length && !s.weg?.length && !genommen.length) return null;
  const kopf = "New compared with your predecessor's start" + (s.neu.length ? " (that session gave you these; they are in your system prompt addition):" : ":");
  const neu = s.neu.length ? ` ${s.neu.map((w) => w === "purpose" ? "+ purpose" : w.startsWith("subagent:") ? `+ subagent ${agentName(w.slice(9))}` : `+ pack ${w}`).join(", ")}.` : "";
  const weg = s.weg?.length ? ` It took ${s.weg.map((id) => `− pack ${id}`).join(", ")} out of your start (POST /api/self/einrichten ohne).` : "";
  // ...and what its opener's line or the owner took back from the packs the opener named (server/pack-zuruecknehmen.ts), with who
  const zurueck = genommen.map(([id, wer]) => ` ${wer[0]!.toUpperCase()}${wer.slice(1)} took − pack ${id} back from the packs your opener named.`).join("");
  return `${kopf}${neu}${weg}${zurueck}`;
}

/** Was fleet.json hält: nur eine lesbare Form. */
export function slotSelbstGeladen(raw: unknown): SlotSelbst | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const start = (v: unknown): SelbstStart | null => {
    const o = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
    const packs = o && Array.isArray(o.packs) ? packAuswahlVon(o.packs) : null;
    const ohne = !o || o.ohne === undefined ? [] : Array.isArray(o.ohne) ? packAuswahlVon(o.ohne) : null;
    if (!o || packs === null || ohne === null || !(o.zweck === null || typeof o.zweck === "string")) return null;
    const u = o.unteragenten === undefined ? null : unteragentenWahl(o.unteragenten);
    const ids = packs || [];
    const wege = Object.fromEntries(Object.entries(wegeGeladen(o.wege)).filter(([id]) => ids.includes(id)));
    return mitWahl({ packs: ids, zweck: o.zweck as string | null, ohne: ohne || [], ...(Object.keys(wege).length ? { wege } : {}) }, u?.ok ? u.wahl : undefined);
  };
  const jetzt = r ? start(r.jetzt) : null;
  if (!r || !jetzt) return null;
  const naechster = r.naechster === null || r.naechster === undefined ? null : start(r.naechster);
  const neu = Array.isArray(r.neu) && r.neu.every((w) => typeof w === "string") ? r.neu as string[] : [];
  const weg = Array.isArray(r.weg) && r.weg.every((w) => typeof w === "string") ? [...r.weg as string[]] : [];
  const g = r.geerbt && typeof r.geerbt === "object" && !Array.isArray(r.geerbt) ? Object.entries(r.geerbt as Record<string, unknown>)
    .filter(([id, von]) => jetzt.packs.includes(id) && typeof von === "string") as [string, string][] : [];
  const frisch = typeof r.frisch === "number" && Number.isFinite(r.frisch) && r.frisch > 0 ? r.frisch : null;
  const laeuft = frisch && r.laeuft !== undefined ? start(r.laeuft) : null;
  const vonDir = Array.isArray(r.vonDir) ? (r.vonDir as unknown[]).filter((w): w is string => typeof w === "string"
    && (w === "purpose" ? jetzt.zweck !== null : jetzt.packs.includes(w))) : [];
  const karte = (v: unknown): Record<string, string> => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1])) : {};
  return { jetzt, naechster, neu, ...(weg.length ? { weg } : {}), ...(g.length ? { geerbt: Object.fromEntries(g) } : {}), ...(frisch ? { frisch } : {}), ...(laeuft ? { laeuft } : {}),
    ...(vonDir.length ? { vonDir } : {}), ...mitKarten({ jetzt, naechster, neu, zurueck: karte(r.zurueck), genommen: karte(r.genommen) }) };
}
