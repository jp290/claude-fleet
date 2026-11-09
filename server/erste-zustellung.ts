// THE FIRST MESSAGES AS THE SEAT GOT THEM (maengel 139). The Fassung's „aufgabe“ showed a session's first message as Slot.history keeps it:
// the caller's text. The seat got more: the delivery header Fleet types in front of it (server.ts#typedDelivery), the one pane-inbox line
// that stands for a text over PASTE_MAX_BYTES, and, on Claude Code, the block a long paste is folded into. Measured on a succession seat:
// shown 2 562 B, read 2 791 B. sendText books here, at its one point after the paste, what it typed for the first deliveries of an
// occupation; the Fassung reads it back for the text it shows. Slot.history stays text only (it has some twenty writers).
import { createHash } from "node:crypto";

/** how many deliveries of one occupation are booked: the first message is among the first few, and the record stays small */
export const ZUSTELLUNGEN_MAX = 8;

export interface Zustellung {
  /** sha256 of the caller's text (what Slot.history keeps), so the Fassung finds it without a second copy */
  readonly gegeben: string;
  /** the delivery header typed in front of the body; null = none (an owner /-command goes headerless) */
  readonly kopf: string | null;
  /** what was pasted, where it is not the caller's text (the pane-inbox line); null = the caller's text itself */
  readonly getippt: string | null;
}
export interface SlotZustellungen { readonly openedAt: number; readonly eintraege: readonly Zustellung[] }

const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
const SHA_HEX = /^[0-9a-f]{64}$/;

/** the record after one more delivery, or null when it stays as it is (full, or this text is booked already) */
export function zustellungBuchen(alt: SlotZustellungen | null | undefined, openedAt: number, gegeben: string, kopf: string | null,
  getippt: string): SlotZustellungen | null {
  const eintraege = alt?.openedAt === openedAt ? alt.eintraege : [];
  const g = sha(gegeben);
  if (eintraege.length >= ZUSTELLUNGEN_MAX || eintraege.some((e) => e.gegeben === g)) return null;
  return { openedAt, eintraege: [...eintraege, { gegeben: g, kopf, getippt: getippt === gegeben ? null : getippt }] };
}

/** what was booked for this text in this occupation; null = not booked (sent before this was recorded, or in a bundle with others) */
export function wieZugestellt(z: SlotZustellungen | null | undefined, openedAt: number, text: string): Zustellung | null {
  if (!z || z.openedAt !== openedAt) return null;
  const g = sha(text);
  return z.eintraege.find((e) => e.gegeben === g) ?? null;
}

export function zustellungenFrom(raw: unknown, openedAt: number): SlotZustellungen | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as { openedAt?: unknown; eintraege?: unknown };
  if (r.openedAt !== openedAt || !Array.isArray(r.eintraege)) return null;
  const eintraege = r.eintraege.flatMap((e): Zustellung[] => {
    if (typeof e !== "object" || e === null) return [];
    const x = e as Record<string, unknown>;
    if (typeof x.gegeben !== "string" || !SHA_HEX.test(x.gegeben)) return [];
    if (!(x.kopf === null || typeof x.kopf === "string") || !(x.getippt === null || typeof x.getippt === "string")) return [];
    return [{ gegeben: x.gegeben, kopf: x.kopf, getippt: x.getippt }];
  }).slice(0, ZUSTELLUNGEN_MAX);
  return { openedAt, eintraege };
}

// CLAUDE CODE FOLDS A LONG PASTE. Its field shows it as one „[Pasted text #N +M lines]“ token, and the model reads it as
// `\n\n<pasted_content id="…">\n<body>\n</pasted_content id="…">` after the typed header (server/recall.ts). Measured 08.11. on this machine's
// transcripts, 176 Fleet deliveries: every body over 800 characters or over 3 lines was folded (474 characters on 4 lines the smallest),
// none at 677 characters on 3 lines or below. The id is Claude Code's own and new with every paste, so the Fassung names it „…“: it can
// neither know it before the paste nor hash it.
export const FALTET_UEBER_ZEICHEN = 800;
export const FALTET_UEBER_ZEILEN = 3;
export const HUELLEN_ID = "…";
// ...but UNDER the limits the text does not decide (checker 3b, D3; its oracle on 2,662 deliveries since 01.11., Claude Code 2.1.316-319): one
// line was never folded (918 flat), two lines nearly never (2 of 42), three lines about half (225 of 432), the same shape both ways, so the
// pane decides. There the Fassung shows the body unfolded and says it does not know.
export const faltetClaude = (body: string): boolean | "unbekannt" =>
  body.length > FALTET_UEBER_ZEICHEN || body.split("\n").length > FALTET_UEBER_ZEILEN ? true : body.includes("\n") ? "unbekannt" : false;

// PI SENDS WHAT ITS EDITOR MADE OF THE PASTE (pi-tui dist/components/editor.js: normalizeText turns \r\n and \r into \n and a tab into four
// spaces, the paste keeps no character below 32 but \n, submitValue trims), so the Fassung shows that, not the bytes Fleet typed (checker 3b, D5).
export const wiePiSendet = (t: string): string => t.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\t/g, "    ")
  .split("").filter((c) => c === "\n" || c.charCodeAt(0) >= 32).join("").trim();

/** the text the seat read: header, then the body as typed, on Claude Code in the block a long paste is folded into, on pi as its editor sends it */
export function alsZugestellt(text: string, z: Zustellung, harness: string): { text: string; huelle: boolean | "unbekannt" } {
  const body = z.getippt ?? text;
  const huelle = harness === "claude" ? faltetClaude(body) : false;
  const ganz = (z.kopf ?? "") + (huelle === true ? `\n\n<pasted_content id="${HUELLEN_ID}">\n${body}\n</pasted_content id="${HUELLEN_ID}">` : body);
  return { text: harness === "pi" ? wiePiSendet(ganz) : ganz, huelle };
}
