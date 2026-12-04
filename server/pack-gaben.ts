// EIN SITZ GIBT SEINEN EIGENEN PACK AN EINEN ANDEREN SITZ DER PERSON (Richtung Schritt 4 und die Datengrenze). Bis hierher trug die Person Wissen, das
// einer ihrer Sitze schrieb, von Hand zu ihren anderen Sitzen: ein eigener Pack (server/eigene-packs.ts) kam nur in den Start dessen, der ihn wählte, und
// die Öffner-Türen weisen eigene Packs ab. Jetzt gibt die Linie, die ihn schrieb, oder die Orchestratorin, ihn einem anderen Claude-Sitz der Person.
//
// DIE GABE GEHÖRT DER LINIE DES EMPFÄNGERS, nicht seiner Belegung: sie gilt ab seinem nächsten Start (Neustart oder Nachfolge) und für jede Nachfolgerin
// auf dieser Linie, bis jemand sie zurücknimmt. Sie ändert weder den Pack noch das Slot.selbst des Empfängers; der Start setzt sie dazu, wo er die Steine
// der Vorgängerin dazusetzt (server.ts#startDazuVon), und nennt den Geber als Autor. Was der Start trägt, leiht der Sitz auch (server.ts#startDesSitzes).
//
// DER VERLAUF IST DER SPEICHER (Richtung Schritt 14, server/aenderungen.ts): jede Gabe und jede Rücknahme ist eine Zeile der Art `gabe` mit wer, wann und
// warum; ihr Ding ist `<Linie des Empfängers>/<Pack>`, ihr Text nennt Pack, Empfänger und Geber, nie den Text des Packs. Was gilt, ist je Ding die letzte
// Zeile: ein Text ist eine Gabe, keiner (`nachher: null`) keine. Zurück bringt die Tür des Verlaufs, wie bei jeder anderen Art.
//
// DIE DATENGRENZE: eine Gabe geht nur an einen Claude-Sitz auf Anthropic, der nicht aus einer fremden Datei kam und den kein Sitz aus einer fremden Datei
// öffnete (server.ts#gabeFremd: ein Kind ist nie weiter als der Sitz, der es öffnete). Ein Sitz eines anderen Anbieters bekäme den Text in seinen Kontext,
// und den holt niemand zurück; die Marke einer fremden Datei überlebt jedes Speichern (server/agenten.ts#fremd), und mit ihr diese Grenze. Dieselbe Marke
// hält einen Geber ab: er schreibt keinen Text in die Starts der Person. Jede Weigerung nennt in einem Satz den Grund und wer es stattdessen kann.

const PACK_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** Ein Sitz im Text einer Gabe: sein Platz, seine Linie, und wie die Person ihn liest. */
export interface GabeSitz { readonly slot: number; readonly linie: string; readonly name: string }
/** Eine Gabe, die gilt. `change`: die Zeile des Verlaufs, die sie gab; `at` und `why` stehen dort. */
export interface Gabe { readonly pack: string; readonly an: GabeSitz; readonly von: GabeSitz; readonly change: string; readonly at: number; readonly why: string | null }

/** Das Ding einer Gabe im Verlauf: die Linie, die sie bekommt, und der Pack. */
export const gabeDing = (linie: string, pack: string): string => `${linie}/${pack}`;
/** Wie die Person das Ding liest. */
export const gabeName = (pack: string, an: Pick<GabeSitz, "name">): string => `the gift of pack „${pack}“ to ${an.name}`;
/** Der Text einer Gabe im Verlauf. Rein. */
export const gabeText = (g: { pack: string; an: GabeSitz; von: GabeSitz }): string =>
  JSON.stringify({ pack: g.pack, an: { slot: g.an.slot, linie: g.an.linie, name: g.an.name }, von: { slot: g.von.slot, linie: g.von.linie, name: g.von.name } }, null, 1);
const sitzAus = (v: unknown): GabeSitz | null => {
  const r = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
  return r && Number.isInteger(r.slot) && typeof r.linie === "string" && r.linie && typeof r.name === "string" ? { slot: r.slot as number, linie: r.linie, name: r.name } : null;
};
/** Ein Text des Verlaufs als Gabe; null, wenn er keine ist. Rein. */
export function gabeAusText(t: string | null): { pack: string; an: GabeSitz; von: GabeSitz } | null {
  if (t === null) return null;
  let v: unknown;
  try { v = JSON.parse(t); } catch { return null; }
  const r = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
  const an = sitzAus(r?.an), von = sitzAus(r?.von);
  return r && typeof r.pack === "string" && PACK_ID.test(r.pack) && an && von ? { pack: r.pack, an, von } : null;
}

/** Eine Zeile des Verlaufs, so weit diese Faltung sie liest (server/aenderungen.ts#Aenderung). */
export interface GabeZeile { readonly id: string; readonly art: string; readonly ding: string; readonly at: number; readonly why: string | null; readonly nachher: string | null }
/** WAS GILT: je Ding die letzte Zeile der Art `gabe`; ihr Text ist die Gabe, ein fehlender heißt zurückgenommen. Eine Gabe, deren Text nicht zu ihrem Ding
 *  passt, gilt nicht. `text`: der Text zu einem Hash. Rein. */
export function geltendeGaben(zeilen: readonly GabeZeile[], text: (hash: string | null) => string | null): Gabe[] {
  const letzte = new Map<string, GabeZeile>();
  for (const z of zeilen) if (z.art === "gabe") letzte.set(z.ding, z);
  return [...letzte.values()].flatMap((z) => {
    const g = gabeAusText(text(z.nachher));
    return g && gabeDing(g.an.linie, g.pack) === z.ding ? [{ ...g, change: z.id, at: z.at, why: z.why }] : [];
  });
}

/** Der Autor eines geschenkten Packs im Start des Empfängers: der Geber, wie die Person ihn liest. */
export const gabeAutor = (g: Pick<Gabe, "von">): string => `${g.von.name}, a gift to your line (POST /api/self/gaben)`;

/** WAS DER START EINER LINIE GESCHENKT BEKAM: die Packs in der Reihenfolge der Gaben und je Pack sein Geber als Autor. Rein. */
export function gabenFuerLinie(gaben: readonly Gabe[], linie: string | null | undefined): { packs: string[]; autoren: Record<string, string> } {
  if (!linie) return { packs: [], autoren: {} };
  const meine = gaben.filter((g) => g.an.linie === linie).sort((a, b) => a.at - b.at);
  return { packs: meine.map((g) => g.pack), autoren: Object.fromEntries(meine.map((g) => [g.pack, gabeAutor(g)])) };
}

/** DER BODY DER TÜR: `{ pack, an: <slot>, why? }`. `why` liest die Tür wie jede schreibende Tür des Verlaufs (server/aenderungen.ts#whyDerTuer). Rein. */
export function gabeDerTuer(body: unknown): { ok: true; pack: string; an: number; why: unknown } | { ok: false; error: string } {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!b) return { ok: false, error: 'expected { "pack": "<id of your own pack>", "an": <slot>, "why": "<one sentence>" }' };
  const fremd = Object.keys(b).filter((k) => !["pack", "an", "why"].includes(k));
  if (fremd.length) return { ok: false, error: `a gift is a pack, a seat and a reason — the door reads pack, an, why, not ${fremd.join(", ")}` };
  if (typeof b.pack !== "string" || !PACK_ID.test(b.pack)) return { ok: false, error: "pack must be the id of a pack of your own (lowercase letters, digits and hyphens)" };
  if (!Number.isInteger(b.an) || (b.an as number) < 1) return { ok: false, error: "an must be the slot number of the seat you give it to" };
  return { ok: true, pack: b.pack, an: b.an as number, why: b.why };
}

/** Wie ein Sitz an der Tür dasteht. `fremd`: `"datei"`, er kam aus einer fremden Datei (ein Agent oder eine Konstellation mit dieser Marke); `"oeffner"`,
 *  ein Sitz aus einer fremden Datei öffnete ihn oder eine seiner Öffnerinnen, oder Fleet sieht eine Öffnerin seiner Kette nicht mehr. */
export type GabeFremd = false | "datei" | "oeffner";
export interface GabeSitzLage {
  readonly slot: number;
  readonly linie: string | null;
  readonly name: string;
  readonly orchestrator: boolean;
  readonly fremd: GabeFremd;
}
export interface EmpfaengerLage extends GabeSitzLage {
  /** ein Sitz ohne stehende Rolle und keine Lane (server.ts#isSeat): nur dessen Start setzt Fleet aus Packs zusammen */
  readonly sitzOhneRolle: boolean;
  /** Claude Code: nur dessen Start liest einen geschenkten Pack */
  readonly claude: boolean;
  /** Harness und Modell sind Anthropic (server/datengrenze.ts#traegtPersoenliches) */
  readonly anthropic: boolean;
  /** Harness/Modell, wie die Weigerung sie nennt */
  readonly harness: string;
}
export interface PackLage { readonly herkunftLinie: string | null; readonly personal: boolean }
export interface Weigerung { readonly status: number; readonly refusal: string; readonly error: string; readonly an?: { kind: "session"; slot: number } }

/** DARF DIESER SITZ DIESEN PACK DIESEM SITZ GEBEN? null = ja. `pack` null: es gibt keinen eigenen Pack mit der Id; `register`: die Id ist ein Pack von
 *  Fleets Register (auch der Platz der Person: er folgt seiner eigenen Regel); `empfaenger` null: in dem Slot lebt keine Session.
 *  `lebende`: der Slot, in dem eine Linie jetzt lebt. Rein. */
export function gabeVerwehrt(packId: string, pack: PackLage | null, register: boolean, geber: GabeSitzLage, empfaenger: EmpfaengerLage | null,
  anSlot: number, lebende: (linie: string) => number | null = () => null): Weigerung | null {
  if (register) return { status: 409, refusal: "register-pack", error: `„${packId}“ is a pack of Fleet's register, not one of your own: every seat borrows it at GET /api/self/context/${packId}, and the person names it when opening a seat.` };
  if (!pack) return { status: 404, refusal: "unknown-pack", error: `no pack of your own has the id „${packId}“ — write it first with POST /api/self/packs, then give it.` };
  const eigeneLinie = !!geber.linie && pack.herkunftLinie === geber.linie;
  if (!geber.orchestrator && !eigeneLinie) {
    const schreiber = pack.herkunftLinie ? lebende(pack.herkunftLinie) : null;
    return { status: 409, refusal: "not-your-line", error: `your line did not write „${packId}“, so you do not give it: ${schreiber !== null ? `the session in slot ${schreiber}, whose line wrote it,` : "the line that wrote it"} or the Orchestratorin gives it.`,
      ...(schreiber !== null ? { an: { kind: "session" as const, slot: schreiber } } : {}) };
  }
  if (!geber.orchestrator && geber.fremd)
    return { status: 409, refusal: "foreign-giver", error: `${geber.fremd === "datei" ? "you came from a foreign setup file, a mark that stays through every save" : "a seat from a foreign setup file opened you or a seat above you, or Fleet no longer sees one of your openers"}, so you put no text into the starts of the person's seats: tell the person, and a seat of their own or the Orchestratorin gives it.` };
  if (!empfaenger) return { status: 404, refusal: "unknown-seat", error: `no session lives in slot ${anSlot}: give it to a seat that runs, or name it in POST /api/self/einrichten for your own successor.` };
  if (!empfaenger.linie) return { status: 409, refusal: "no-line", error: `the session in slot ${anSlot} has no line Fleet can carry a gift on: the person names „${packId}“ when they open it.` };
  if (empfaenger.linie === geber.linie) return { status: 409, refusal: "own-line", error: `slot ${anSlot} is your own line: it borrows the packs it wrote already, and POST /api/self/einrichten puts „${packId}“ into your successor's start.` };
  if (empfaenger.orchestrator) return { status: 409, refusal: "orchestrator", error: `the Orchestratorin borrows every pack of your own already, at GET /api/self/context/${packId}: nothing to give.` };
  if (!empfaenger.sitzOhneRolle) return { status: 409, refusal: "standing-role", error: `the session in slot ${anSlot} has a standing role (a lane or a MAIN) and gets its start from it: give „${packId}“ to a seat without one, or the person adds it to that role.` };
  if (!empfaenger.anthropic && pack.personal) return { status: 409, refusal: "personal-text", error: `the session in slot ${anSlot} runs ${empfaenger.harness}, not on Anthropic: „${packId}“ is personal, and personal text reaches no seat of another provider — nobody gives it there; a Claude seat of the person gets it.` };
  if (!empfaenger.claude || !empfaenger.anthropic) return { status: 409, refusal: "not-claude", error: `the session in slot ${anSlot} runs ${empfaenger.harness}: a gift is read in Claude Code's start, so only a Claude seat gets it; ${pack.personal ? `the person names „${packId}“ when they open a seat` : `that seat borrows „${packId}“ itself at GET /api/self/context/${packId}`}.` };
  if (empfaenger.fremd) return { status: 409, refusal: "foreign-seat", error: `the session in slot ${anSlot} ${empfaenger.fremd === "datei" ? "came from a foreign setup file, a mark that stays through every save" : "was opened by a seat from a foreign setup file, or by one Fleet no longer sees"}: no seat gives it the person's text; the person gives it, by naming „${packId}“ when they open a seat.` };
  return null;
}

/** WER EINE GABE ZURÜCKNIMMT (POST /api/self/verlauf/<id>/zurueck an ihrer Zeile): die Linie, die gab, die Linie, die bekam, und die Orchestratorin.
 *  Dieselben lesen ihren Verlauf. Rein. */
export function gabeGehoert(g: { an: Pick<GabeSitz, "linie">; von: Pick<GabeSitz, "linie"> }, wer: Pick<GabeSitzLage, "linie" | "orchestrator">): boolean {
  return wer.orchestrator || (!!wer.linie && (wer.linie === g.an.linie || wer.linie === g.von.linie));
}
/** Die Absage an einen Sitz, dem die Gabe nicht gehört: sie nennt, wer sie liest und zurücknimmt, und verweist an die Orchestratorin (`orchestratorSlot`, wo sie
 *  lebt), nie an den Geber: wer die Gabe nicht lesen darf, erfährt auch nicht, wer sie gab. */
export const nichtDeineGabe = (pack: string, orchestratorSlot: number | null): Weigerung => ({ status: 409, refusal: "not-your-gift",
  error: `only the line that gave „${pack}“, the line that got it, or a seat with fleet.doors (the Orchestratorin, or the seat the owner gave it) reads and takes back this gift: ask it${orchestratorSlot !== null ? ` in slot ${orchestratorSlot}` : ""}.`,
  ...(orchestratorSlot !== null ? { an: { kind: "session" as const, slot: orchestratorSlot } } : {}) });
