// The chat view shows a sent prompt the moment Enter is pressed, as a local "pending" bubble, and
// retires it when the transcript poll brings the turn itself (docs/messungen/2026-09-22-chat-absenden-zeitleiste.md).
// Imported by src/client.ts and by the e2e suite, which runs it for real (no DOM harness there).
// Whitespace is the one thing allowed to differ: the transcript keeps the text, the renderer and
// the TUI may re-wrap it. Nothing else — a pending bubble that retires on a DIFFERENT turn would
// hide a send that never arrived.
import { deliveryHeaderPrefixOf, deliveryParts, OWNER_HEADER } from "./delivery-format";
import { agentMessage, OTHER_SESSION_LEAD } from "./agent-message";
import { slashCommand } from "./slashcommand";

const norm = (t: string): string => t.replace(/\s+/g, " ").trim();
// Claude Code (2.1.278) stores a pasted prompt — every composer send is one — wrapped as
// <pasted_content id="x">…</pasted_content id="x">. The bubble shows what you wrote, so only a
// wrapper whose closing id matches its opening one is taken off; the text inside stays verbatim.
const PASTED_RE = /<pasted_content id="([^"]+)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">/g;
export const unwrapPasted = (text: string): string => text.replace(PASTED_RE, "$2");
// Head and body of a typed Fleet delivery. `header` is what stands between the prefix and the closing
// bracket: the short owner form „[Zitat entfernt]“, or the long form of every other path
// („[Zitat entfernt]“). Text with no head, or a head that never closes,
// has header null and is its own body.
// Claude Code 2.1.288 stores a head followed by a paste as `<head>] \n\n<pasted_content …>`: the blank
// line between the two is its own, not the sender's, and it goes with the head. Without that cut a
// bundle body began "\n\n[fleet-buendel 1/…", deliveryParts never saw its marks, and every bundled owner
// send stood as "wartet" for good (measured 2026-10-04: 102 of 102 bundles in the day's transcripts).
export function splitDeliveryHeader(entry: string): { header: string | null; body: string } {
  const prefix = deliveryHeaderPrefixOf(entry);
  if (prefix === null) return { header: null, body: entry };
  const end = entry.indexOf("] ", prefix.length);
  if (end < 0) return { header: null, body: entry };
  return { header: entry.slice(prefix.length, end), body: entry.slice(end + 2).replace(/^\s*\n/, "") };
}
// A MESSAGE THE OWNER DID NOT WRITE (Mangel 78, owner 15.10.: „[Zitat entfernt]“
// ), read off one turn's text after unwrapPasted: a Fleet delivery on any
// path but the owner door's (server.ts#deliveryHeader types the short „[Zitat entfernt]“ head there and a long
// one with its path everywhere else), Fleet's own "[fleet…" words where no head is typed, and a message another Claude
// session sent — Claude Code wraps it in <cross-session-message from-name="…">, in a resting session behind its own
// "Another Claude session sent a message:" line (both forms measured 15.10.) — and a subagent's report handed back into
// this session, wrapped in <agent-message …> in both forms Claude Code writes it (src/agent-message.ts, measured 29.10.).
// `who` labels the chat's quiet line, `text` is the message without head or wrapper (for a subagent's report, `note` says
// its length). null = the owner's own words: typed in the terminal or sent through the owner
// door. A bundle says whose each part is itself (src/delivery-format.ts#deliveryParts).
const CROSS_SESSION = new RegExp(`^(?:${OTHER_SESSION_LEAD})?<cross-session-message((?: [a-z-]+="[^"]*")*)>\\n?([\\s\\S]*?)\\n?(?:<\\/cross-session-message>\\s*)?$`);
// the paragraph Claude Code appends after the closing tag (measured 29.10. behind </agent-message>; it follows a
// </cross-session-message> the same way) is frame, not message — the closing tag it rides on goes with it
const FRAMED_TAIL = /\n?<\/cross-session-message>\n\nThat "other Claude session" is an agent working inside this same session[\s\S]*$/;
export function otherSender(entry: string): { who: string; text: string; note?: string } | null {
  const session = CROSS_SESSION.exec(entry);
  if (session) return { who: / from-name="([^"]+)"/.exec(session[1] ?? "")?.[1] ?? "session", text: (session[2] ?? "").replace(FRAMED_TAIL, "") };
  const agent = agentMessage(entry);
  if (agent) return { who: agent.who, text: agent.text, note: agent.note };
  const { header, body } = splitDeliveryHeader(entry);
  if (header === null) return body.startsWith("[fleet") ? { who: "fleet", text: body } : null;
  return OWNER_HEADER.test(header) ? null : { who: "fleet", text: body };
}
// A slash command never reaches the transcript as typed: Claude Code records it as
// `<command-name>/effort</command-name> <command-message>…</command-message> <command-args>xhigh</command-args>`
// (2.1.288, every command line of 2026-10-01..04 in this shape; src/slashcommand.ts). This is the text that was typed, or null.
function typedCommand(entry: string): string | null {
  const c = slashCommand(entry);
  return c ? `${c.name} ${c.args}` : null;
}
// A bundle (src/delivery-format.ts) retires the bubble through its OWNER parts only: a Fleet part that
// happens to repeat the sent text is not the send arriving.
export function pendingSettledBy(pending: string, entry: string): boolean {
  const p = norm(pending);
  if (p === "") return false;
  const body = splitDeliveryHeader(entry).body;
  const command = typedCommand(entry);
  return p === norm(body) || (command !== null && p === norm(command))
    || (deliveryParts(body) ?? []).some((part) => part.owner && norm(part.text) === p);
}

// Esc mid-turn: Claude Code writes one of these as a user text block of its own (measured,
// docs/messungen/2026-10-03-terminal-vs-chat-warten.md §6). The server folds such a turn
// (server.ts#viewEntry, meta) and the chat view shows it as a quiet line, never as the owner's bubble.
const INTERRUPT_MARKS: ReadonlySet<string> = new Set(["[Request interrupted by user]", "[Request interrupted by user for tool use]"]);
export function isInterruptMark(text: string): boolean {
  return INTERRUPT_MARKS.has(text);
}

// THE PERMISSION-QUESTION REFUSAL stands longer than the other toasts (UI-Abnahme 22.10.: 88 characters, four lines on a
// phone over the input field, and whoever looks at the terminal while sending missed it at 2.6 s)
export const RECHTE_FRAGE_SATZ = "The session waits at a permission question — answer it in the terminal (1 or Esc); nothing was typed";
export const AGENTENSICHT_SATZ = "The session is in Claude Code's agent view — press Esc in the terminal to bring it back; nothing was typed";
export const RECHTE_FRAGE_TOAST_MS = 6000;
// what the board says BEFORE a send, while the focused session stands on the question (composer, island, row tooltip)
export const RUECKFRAGE_SATZ = "Waiting at a permission question — answer in the terminal (1 or Esc)";
// Claude Code's TRUST QUESTION in a folder it was never trusted in (server.ts#CLAUDE_TRUST_DIALOG): Fleet never answers it, the
// person does in the terminal; a goal Fleet holds for the session follows once it is answered (server.ts#deliverBranchGoal)
export const VERTRAUEN_SATZ = "Claude Code asks whether you trust this folder — in the terminal choose “Yes, I trust this folder”, then Enter";
export const VERTRAUEN_SEND = "Claude Code asks whether you trust this folder — answer it in the terminal; nothing was typed";
export const sendFailureToastMs = (message: string): number | undefined =>
  message === RECHTE_FRAGE_SATZ || message === VERTRAUEN_SEND || message === AGENTENSICHT_SATZ ? RECHTE_FRAGE_TOAST_MS : undefined;

export function sendFailureMessage(status: number, body: unknown): string {
  const record = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown> : null;
  const response = record(body);
  const receipt = record(response?.receipt);
  const error = typeof response?.error === "string" ? response.error : "";
  if (receipt?.delivery === "uncertain") {
    return receipt.acceptance === "not-observed"
      ? "prompt acceptance not observed — check the pane; do not paste again"
      : "send outcome uncertain — check the pane; do not paste again";
  }
  if (status === 409 && record(response?.occupant)
    && /^slot \d+ is held by a different occupant /.test(error))
    return "send refused — slot occupant changed; nothing was typed";
  if (receipt?.delivery === "refused") {
    if (/^composer occupied \(\d+ chars\) — nothing typed(?:;|$)/.test(error))
      return "send refused — the composer already holds a draft; nothing was typed";
    if (/^no agent alive in the pane \(agent=(?:no-agent|no-pane)\) — nothing typed$/.test(error))
      return "send refused — no live agent in the pane; nothing was typed";
    if (/^slot (?:occupant changed|changed|pane unavailable or changed)/.test(error))
      return "send refused — slot occupant changed or unavailable; nothing was typed";
    // the owner's input field and chat bar on a pane that waits at Claude Code's permission question (server.ts#
    // CLAUDE_PERMISSION_QUESTION): no automatic text answers it, the terminal's own keys do
    if (/^gate=blocked-screen: claude permission question — nothing typed$/.test(error)) return RECHTE_FRAGE_SATZ;
    if (/^gate=blocked-screen: claude trust dialog — nothing typed$/.test(error)) return VERTRAUEN_SEND;
    if (/^gate=blocked-screen: claude agent view — nothing typed$/.test(error)) return AGENTENSICHT_SATZ;
    const gate = /^gate=(kill-switch|harness|not-alive|no-agent|no-pane|blocked-screen|quiet-hours|busy)(?=:| — nothing typed$)/.exec(error)?.[1];
    if (gate) return `send refused — delivery gate=${gate}; nothing was typed`;
    return "send refused — nothing was typed; reason unavailable";
  }
  return `send rejected (HTTP ${status}) — delivery not confirmed; text kept`;
}
