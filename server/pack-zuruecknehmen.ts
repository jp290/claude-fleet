// A PACK THE OPENER NAMED, TAKEN BACK FOR THE NEXT START (POST /api/self/seats/<n>/zuruecknehmen, POST /api/slots/<n>/zuruecknehmen).
// The opener of a seat names packs at its start (Slot.bibliothek as a list); the seat itself can't take them out (einrichten `ohne`
// refuses a named pack). This door lets the one who named it, the opener's line, and the owner take one back, for the line's next
// start only: the running start stays what it was shown. It only removes a pack from that list: it never adds one, never touches
// rights, and never changes who counts as an opener. The decision is here, pure; server.ts reads the facts and writes the result.
import { whyDerTuer } from "./aenderungen";
import type { BibliothekWahl } from "./sitz-wissen";
import { packAuswahlVon } from "./sitz-wissen";

/** who calls: the owner (owner key; `slot` when a session stood beside it, server/auth.ts#Principal), or a seat by its self token and whether it
 *  is the target's opener (server/opener.ts#istOeffnerin) */
export type ZurueckRufer = { readonly art: "owner"; readonly slot?: number } | { readonly art: "sitz"; readonly slot: number; readonly oeffnerin: boolean };
/** what the door needs to know of the target seat */
export interface ZurueckZiel {
  readonly slot: number;
  readonly lebt: boolean;
  readonly lane: boolean;
  /** MAIN, Orchestratorin, steward: a start from its role, not from an opener's list */
  readonly stehendeRolle: boolean;
  readonly bibliothek: BibliothekWahl | null;
  /** what is already taken back for the next start (SlotSelbst.zurueck) */
  readonly zurueck: Readonly<Record<string, string>>;
}
export type ZurueckErgebnis =
  | { ok: true; packs: string[]; neu: string[]; wer: string; why: string | null }
  | { ok: false; status: number; refusal: string; error: string };

/** the author the successor's − line names */
export const zurueckAutor = (r: ZurueckRufer): string =>
  r.art === "sitz" ? `the session in slot ${r.slot}` : r.slot === undefined ? "the owner" : `the session in slot ${r.slot}, with the owner's key`;

/** THE DOOR: body `{ "packs": [pack ids], "why"?: text, "openedAt"?: number }`. `openedAt` is the server's to check against the occupant. */
export function zuruecknehmenPruefen(rufer: ZurueckRufer, ziel: ZurueckZiel, body: unknown): ZurueckErgebnis {
  const nein = (status: number, refusal: string, error: string): ZurueckErgebnis => ({ ok: false, status, refusal, error });
  const b = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  const fremd = b ? Object.keys(b).filter((k) => k !== "packs" && k !== "why" && k !== "openedAt") : [];
  if (!b || fremd.length) return nein(400, "body", `expected { "packs": [pack ids], "why": text } — this door only takes back packs${fremd.length ? `, it reads no ${fremd.join(", ")}` : ""}`);
  const packs = Array.isArray(b.packs) ? packAuswahlVon(b.packs) : null;
  if (!packs) return nein(400, "body", "packs must be a non-empty list of distinct pack ids");
  if (b.openedAt !== undefined && !(typeof b.openedAt === "number" && Number.isFinite(b.openedAt)))
    return nein(400, "openedAt", "openedAt must be the number the open answered (the occupancy you mean), or left out");
  const wy = whyDerTuer(b.why);
  if (!wy.ok) return nein(400, "why", wy.error);
  if (!ziel.lebt) return nein(409, "not-live", `slot ${ziel.slot} holds no seat — a pack is taken back from a live seat's line`);
  if (ziel.lane) return nein(409, "lane", `slot ${ziel.slot} is a lane — its start comes from its card, not from an opener's list`);
  if (ziel.stehendeRolle) return nein(409, "standing-role", `slot ${ziel.slot} has a standing role (MAIN, Orchestratorin, steward) — its start comes from that role, not from an opener's list`);
  if (rufer.art === "sitz" && rufer.slot === ziel.slot) return nein(409, "own-seat", "a seat can't take back what its opener named — ask your opener, or take out a pack you got without a name with POST /api/self/einrichten ohne");
  if (rufer.art === "sitz" && !rufer.oeffnerin) return nein(409, "not-opener", `you did not open slot ${ziel.slot} — only its opener (or a successor in the opener's line) and the owner take back a pack the opener named`);
  const liste = Array.isArray(ziel.bibliothek) ? ziel.bibliothek : [];
  const ungenannt = packs.filter((id) => !liste.includes(id));
  if (ungenannt.length) return nein(409, "not-named", `the opener did not name pack ${ungenannt.join(", ")} at slot ${ziel.slot}'s start — this door takes back only a pack the opener named${liste.length ? ` (${liste.join(", ")})` : " (it named none)"}`);
  return { ok: true, packs: [...packs], neu: packs.filter((id) => !Object.hasOwn(ziel.zurueck, id)), wer: zurueckAutor(rufer), why: wy.why };
}

/** the text of the change history (server/aenderungen.ts): the list the next start would get before and after, and who took what back */
export const zurueckText = (bibliothek: BibliothekWahl | null, zurueck: Readonly<Record<string, string>>): string =>
  JSON.stringify({ openerNamed: Array.isArray(bibliothek) ? bibliothek : [], nextStart: Array.isArray(bibliothek) ? bibliothek.filter((id) => !Object.hasOwn(zurueck, id)) : [],
    takenBack: zurueck }, null, 1);
