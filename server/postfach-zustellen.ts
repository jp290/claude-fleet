// THE POSTFACH ARRIVES, NOT ITS ANNOUNCEMENT (Auftrag „Postfach-Nachrichten kommen mit ihrem Wortlaut
// in der Session an“, branch/postfach-zustellen).
//
// A message addressed to a session or to its role is typed into the pane with sender, id and its whole
// text. Messages that arrive inside one short window go together in one delivery. This leaf decides the
// three things a tick must not decide by accident, and nothing else:
//   · WHICH entries are direct traffic at all (an address of kind session, lane or role — never a
//     Program, whose messages keep the old bundled announcement);
//   · WHEN the window is over (oldest entry + window; a backlog after a restart is due at once);
//   · WHAT the paste says and HOW MUCH of it fits (oldest first, one message is always delivered,
//     the rest waits for the next tick).
// The receipt is a separate, equally pure answer: only an OBSERVED acceptance receipts, and only the
// entries that were actually in that paste.
//
// No imports on purpose: the pure module is also compiled into the e2e fixture of the message tick
// (e2e/role-address.ts), and a leaf that only reads its arguments can be run there unchanged.

export type PostfachTarget =
  | { kind: "session" | "lane"; slot: number; openedAt: number }
  | { kind: "role"; role: string }
  | { kind: "program"; id: string }
  // ein Sitz einer anderen Fleet (FERNPOST): nie das Ziel einer Zustellung hier, nur die Anschrift einer ausgehenden Zeile
  | { kind: "remote"; fleet: string; slot: number };

export interface PostfachEntry {
  id: string;
  at: number;
  // the sender as the receiver should read it, derived by the caller from the stored address
  from: string;
  target: PostfachTarget;
  text: string;
}

export interface PostfachPlanOptions {
  windowMs: number;
  maxChars: number;
  // entries a previous attempt already typed into this occupant; never offered twice
  skip?: ReadonlySet<string>;
}

export interface PostfachPlan {
  entries: PostfachEntry[];
  text: string;
  // oldest entry + window; what a test and the audit row can compare against
  dueAt: number;
  // the text carries a one-time note (server.ts#mitOffenemMoment): called once the paste stood in the pane, whatever the acceptance
  getippt?: () => void;
}

export const POSTFACH_BODY_PREFIX = "[fleet message]";
// The label postfachEntryText writes for the owner's own word (server.ts#postfachSenderLabel); every other label is a seat, a role or a Program.
export const POSTFACH_OWNER_LABEL = "Owner";
// ...and the label of a note Fleet itself sends ({kind:"role", role:"fleet"}, sender-only like the owner): no seat wrote it
export const POSTFACH_FLEET_LABEL = "Fleet";

// Fleet's own notes in the mailbox, the ones that carry no work, by the idempotency key Fleet writes them under: the edge sentences the granter
// speaks to both ends (server.ts#kantenTuer, `kante:<edge>:<tag>:<slot>`, from the Orchestratorin's role address or the granting seat) and the
// notice that a seat stands at a question (server.ts#tickWarte, `warte-hinweis:<slot>:<openedAt>:<since>`, from that seat's own address), and
// its sibling for every other stand (src/stehen.ts, `steh-hinweis:<slot>:<openedAt>:<kind>:<since>`).
// None asks the reader to do an order, so none brings the between-orders line.
export const postfachFleetNoteKey = (key: string): boolean => /^kante:[^:]+:[^:]+:\d+$/.test(key) || /^warte-hinweis:\d+:\d+:\d+$/.test(key)
  || /^steh-hinweis:\d+:\d+:[a-z]+:\d+$/.test(key);

// Does a typed mailbox text carry a message from ANOTHER SEAT, not only the owner's words and not only Fleet's own notes? The head of the delivery
// asks it (server.ts#deliveryHeader): the between-orders line belongs to work that comes from a seat. Read with the grammar postfachEntryText
// writes: `[fleet message] <id> from <label>` at the start of a line; `isNote` says by the id whether Fleet wrote the entry itself. A text that
// holds no such head at all counts as from a seat (the safe side for a delivery of unknown shape is the old one: the line came for every
// mailbox message).
// `textOf` (Mangel 216): the text of the message an id names. With it the heads are read in the order postfachEntryText wrote them, and each
// entry's own text is stepped over, so a head QUOTED inside a text (an owner's reply that cites „[Zitat entfernt]“) is
// no sender. Where the typed text does not follow that grammar (a shortened delivery, an unknown id) every head counts, as before.
export function postfachFromSeat(text: string, isNote: (id: string) => boolean = () => false,
  textOf?: (id: string) => string | null): boolean {
  const heads = (textOf && entryHeads(text, textOf))
    ?? [...text.matchAll(/^\[fleet message\] (\S+) from (.+)$/gm)].map((m) => ({ id: m[1]!, label: m[2]!.trim() }));
  return heads.length === 0 || heads.some((h) => h.label !== POSTFACH_OWNER_LABEL && h.label !== POSTFACH_FLEET_LABEL && !isNote(h.id));
}
function entryHeads(text: string, textOf: (id: string) => string | null): { id: string; label: string }[] | null {
  const head = /^\[fleet message\] (\S+) from ([^\n]+)\n\n/;
  const out: { id: string; label: string }[] = [];
  let at = text.indexOf(`${POSTFACH_BODY_PREFIX} `);
  if (at < 0 || (at > 0 && text[at - 1] !== "\n")) return null;
  while (at < text.length) {
    const m = head.exec(text.slice(at));
    const body = m ? textOf(m[1]!) : null;
    if (!m || body === null || !text.startsWith(body, at + m[0].length)) return null;
    out.push({ id: m[1]!, label: m[2]!.trim() });
    at += m[0].length + body.length;
    if (at >= text.length) break;
    if (!text.startsWith("\n\n", at)) return null;
    at += 2;
  }
  return out;
}

// A role is a session-side principal (the Orchestratorin) just as a session and a lane are. A Program
// address is NOT: it belongs to the Program's record, and its announcement keeps riding the bundle.
export const isDirectPostfachTarget = (target: PostfachTarget): boolean =>
  target.kind === "session" || target.kind === "lane" || target.kind === "role";

// One entry is one readable block: sender and id first, then the full, unchanged text. The blank line
// between entries is the only separator, so a text that ends in a newline keeps it.
export const postfachEntryText = (entry: PostfachEntry): string =>
  `${POSTFACH_BODY_PREFIX} ${entry.id} from ${entry.from}\n\n${entry.text}`;

// Oldest first; ties are broken by id so a plan is stable across map/read order. A single entry is
// always delivered even if it alone exceeds maxChars — a message may be up to 10 000 chars and maxChars is
// 8 000, so a long one goes alone; above server.ts#PASTE_MAX_BYTES the pane gets a pointer line, not a flood.
export function planPostfachDelivery(entries: readonly PostfachEntry[], now: number,
  options: PostfachPlanOptions): PostfachPlan | null {
  const eligible = entries
    .filter((entry) => isDirectPostfachTarget(entry.target) && !options.skip?.has(entry.id))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!eligible.length) return null;
  const dueAt = eligible[0]!.at + Math.max(0, options.windowMs);
  if (now < dueAt) return null;
  const chosen: PostfachEntry[] = [];
  let text = "";
  for (const entry of eligible) {
    const one = postfachEntryText(entry);
    const next = chosen.length ? `${text}\n\n${one}` : one;
    if (chosen.length && next.length > options.maxChars) break;
    chosen.push(entry);
    text = next;
  }
  return { entries: chosen, text, dueAt };
}

// THE RECEIPT IS THE OBSERVED ACCEPTANCE, nothing else. A typed but unobserved payload leaves every
// message unread (the caller may remember the attempt so it does not type the same text twice), and a
// cancelled or refused send receipts nothing at all.
export function postfachReceiptIds(entries: readonly PostfachEntry[],
  acceptance: "observed" | "not-observed" | "unobservable" | "not-applicable"): string[] {
  return acceptance === "observed" ? entries.map((entry) => entry.id) : [];
}
