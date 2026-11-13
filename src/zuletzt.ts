// WHO SAT LAST ON A FREE PLACE (server/zuletzt-am-platz.ts): read what a seat ended with, and start it again where that makes sense.
// A free place whose last seat ended inside the window keeps its own line
// „free · start a session“ and gets one quiet line under it: the name, when it ended, and „read“. „read“ opens its conversation in a sheet
// over the board, read only, and the sheet's head holds „start again“: whether a start again makes sense is judged with the conversation
// in view. „start again“ first names its price where he decides — the conversation's size and that its cache is cold, which is what ending
// the seat saved — and only „start“ opens the place. Nothing of the conversation is kept here.
import { agoDe } from "./board";
import { api, el, post, type SlotInfo, type TEntry } from "./client";
import { mdInto } from "./md";
import { splitDeliveryHeader, unwrapPasted } from "./pendingsend";

export interface LastSeat { name: string; endedAt: number }
interface LastSeatInfo {
  name: string; endedAt: number; tokens: number | null; cache: "cold";
  resume: { ok: true } | { ok: false; reason: string };
}

const tokensWord = (n: number): string => n >= 1000 ? `${Math.round(n / 1000)}k tokens` : `${n} tokens`;
const endedWord = (at: number): string => `ended ${agoDe(Date.now() - at)}`;

function knopf(word: string, title: string, run: () => void, cls = ""): HTMLButtonElement {
  const b = el("button", `lsbtn${cls ? ` ${cls}` : ""}`, word) as HTMLButtonElement;
  b.type = "button";
  b.title = title;
  b.onclick = (e) => { e.stopPropagation(); run(); };
  return b;
}

/** The second line of a free place, or null when nobody ended there inside the window. */
export function lastSeatLine(s: SlotInfo): HTMLElement | null {
  const ls = s.lastSeat;
  if (!ls) return null;
  const r2 = el("div", "r2 lastseat");
  // the line is not the row's „start a session“: a press on it reads the conversation, as its button does
  r2.onclick = (e) => { e.stopPropagation(); void openReader(s.id, ls); };
  r2.title = `${ls.name}\nended ${new Date(ls.endedAt).toLocaleString()}`;
  r2.append(el("span", "lsname", ls.name), el("span", "lswhen", endedWord(ls.endedAt)),
    knopf("read", "its conversation, read only, and a start again", () => void openReader(s.id, ls)));
  return r2;
}

// ---- THE READER: one sheet over the board, the conversation as the 💬 view sets it (the same .msg rules), read only ----
type Block = { t: string; text: string; name?: string };
let reader: HTMLElement | null = null;
let readerGen = 0;
function closeReader(): void {
  readerGen++;
  reader?.remove();
  reader = null;
  document.removeEventListener("keydown", onKey, true);
}
function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); closeReader(); }
}

function messageOf(role: "user" | "assistant", text: string, ts: string | null): HTMLElement {
  const msg = el("div", `msg ${role}`);
  const body = el("div", "mbody");
  mdInto(body, text);
  const meta = el("div", "mmeta");
  meta.appendChild(el("span", "mwho", `${role === "user" ? "you" : "claude"}${ts ? ` · ${new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`));
  msg.append(body, meta);
  return msg;
}

/** What one entry adds to the sheet: messages as the chat sets them, a run of tool calls as one quiet line. */
function paint(list: HTMLElement, entries: readonly TEntry[], tools: { line: HTMLElement | null; n: number }): void {
  for (const e of entries) {
    if (e.meta) continue; // Fleet's and the harness's own lines: not what the seat and its person said
    for (const b of e.blocks as readonly Block[]) {
      if (b.t === "tool") {
        if (!tools.line) { tools.line = el("div", "lstools"); tools.n = 0; list.appendChild(tools.line); }
        tools.n++;
        tools.line.textContent = `${tools.n} tool call${tools.n === 1 ? "" : "s"}`;
        continue;
      }
      if (b.t !== "text" || !b.text.trim()) continue;
      tools.line = null;
      const text = e.role === "user" ? splitDeliveryHeader(unwrapPasted(b.text)).body : b.text;
      list.appendChild(messageOf(e.role, text, e.ts));
    }
  }
}

/** The sheet's head: name, when it ended, „read only“, then the act. „start again“ turns the head into the price question. */
function headOf(slot: number, ls: LastSeat): HTMLElement {
  const head = el("div", "lshead");
  const gen = readerGen;
  const close = knopf("close", "back to the board (Esc)", closeReader, "lsclose");
  const rest = (...b: HTMLElement[]) => head.replaceChildren(el("span", "lstitle", ls.name), ...b);
  const resting = () => {
    const meta = el("span", "lsmeta", `${endedWord(ls.endedAt)} · read only`);
    meta.title = `ended ${new Date(ls.endedAt).toLocaleString()}`;
    rest(meta, knopf("start again", "resumes this conversation in its place", () => void ask()), close);
  };
  // while the question stands, „cancel“ is its way back and Esc still closes the sheet: no third button to wrap on a phone
  const said = (text: string, no = false) => rest(el("span", `lsprice${no ? " lsno" : ""}`, text), knopf("cancel", "", resting));
  const ask = async () => {
    rest(el("span", "lsprice", "reading its size …"));
    try {
      const res = await api(`/api/slots/${slot}/last-seat`);
      const j = await res.json() as LastSeatInfo & { error?: string };
      if (gen !== readerGen) return;
      if (!res.ok) return said(j.error ?? `the door answered ${res.status}`, true);
      if (!j.resume.ok) return said(`can't start again: ${j.resume.reason}`, true);
      const price = el("span", "lsprice", j.tokens !== null ? `${tokensWord(j.tokens)}, read again with a cold cache` : "its whole conversation, read again with a cold cache");
      price.title = "Ending the seat let its cache go cold; a start again reads the whole conversation once more at the full price.";
      rest(price, knopf("start", "resume it in its place", () => void start(), "lsgo"), knopf("cancel", "", resting));
    } catch {
      if (gen === readerGen) said("Fleet did not answer", true);
    }
  };
  const start = async () => {
    rest(el("span", "lsprice", "starting …"));
    try {
      const res = await post(`/api/slots/${slot}/last-seat/resume`, {});
      const j = await res.json() as { error?: string };
      if (gen !== readerGen) return;
      if (res.ok) closeReader(); // the place is taken again: the next poll draws it as the running seat
      else said(j.error ?? `the door answered ${res.status}`, true);
    } catch {
      if (gen === readerGen) said("Fleet did not answer", true);
    }
  };
  resting();
  return head;
}

async function openReader(slot: number, ls: LastSeat): Promise<void> {
  closeReader();
  const gen = readerGen;
  const sheet = el("div", "lsreader");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  sheet.setAttribute("aria-label", `${ls.name}, read only`);
  const scroll = el("div", "lsscroll");
  const list = el("div", "lslist");
  list.appendChild(el("div", "lsempty", "loading …"));
  scroll.appendChild(list);
  sheet.append(headOf(slot, ls), scroll);
  sheet.onclick = (e) => { if (e.target === sheet) closeReader(); };
  document.body.appendChild(sheet);
  reader = sheet;
  document.addEventListener("keydown", onKey, true);
  sheet.querySelector<HTMLElement>(".lsclose")?.focus({ preventScroll: true });
  const tools = { line: null as HTMLElement | null, n: 0 };
  let after = 0, painted = false;
  try {
    // the door hands the conversation from `after` on; read on until it has nothing more
    for (let round = 0; round < 200; round++) {
      const res = await api(`/api/slots/${slot}/last-seat/transcript?after=${after}`);
      if (gen !== readerGen) return;
      const j = await res.json() as { entries?: TEntry[]; total?: number; source?: string | null; error?: string };
      if (gen !== readerGen) return;
      if (!res.ok) { list.replaceChildren(el("div", "lsempty", j.error ?? `the door answered ${res.status}`)); return; }
      if (!painted) { list.replaceChildren(); painted = true; }
      const entries = j.entries ?? [];
      paint(list, entries, tools);
      const next = Math.max(after, ...entries.map((e) => e.n + 1), j.total ?? 0);
      if (!entries.length || next <= after || j.source === null) break;
      after = next;
    }
    if (!list.childElementCount) list.appendChild(el("div", "lsempty", "its conversation is no longer on this Mac"));
    scroll.scrollTop = scroll.scrollHeight; // where it ended, like the 💬 view opens
  } catch {
    if (gen === readerGen) list.replaceChildren(el("div", "lsempty", "Fleet did not answer"));
  }
}
