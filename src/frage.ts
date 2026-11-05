// THE OPEN QUESTION IN THE CHAT (server/frage.ts reads it from the pane and types the answer). Since 3.11., on a phone too:
// the question, its options as buttons, his own text — Fleet's own form, no terminal mirror. The terminal stays a way to
// answer: answered there, the live state leaves "asking" and this card goes.
// THE CARD IS THE TAB HE IS ON. The pane shows one tab at a time and reading it presses no key, so a dialog with several
// questions comes as steps: this question, then the next as he answers, then the review with one "Send". The strip of
// headers on top (the seat's own words) says where he is; a ✓ stands on the ones answered.
// Words on it are the seat's, plus two: "Type something" (the terminal's own word for the row) and "Send".
import type { AskStep } from "../server/frage";

export interface AskAnswer { picks: number[]; text: string | null }
// what a tap sends for the step: an answer to the question, or the review submitted
export type AskPayload = { answer: AskAnswer } | { submit: true } | { go: number };
// `quiet(ms)`: the card takes no tap for that long. A card that replaces another one comes up with its options where the old ones were, so the
// second tap of an ordinary double tap would answer a question he has not read (check 2, defect A). In the quiet the card stands in the
// look it already has when a control is off (options at .55, Send at .35) and a tap changes nothing but extends the quiet by `QUIET_HOLD`:
// a tap that does nothing is seen to do nothing, and one who taps every 400 ms does not run through the tabs (check 3, defect 1).
export const QUIET_HOLD = 1400;
// a card that replaces his answer and comes up later than this after his tap (a slow door) holds QUIET_HOLD from its arrival, not from the tap
export const QUIET_LATE = 700;
export interface AskCard { el: HTMLElement; lock(on: boolean): void; quiet(ms: number): void }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

// a single-select question answers with one tap, as Enter does in the terminal; a multi-select question waits for "Send"
export const answersAtOnce = (step: AskStep): boolean => step.kind === "question" && !step.question!.multiSelect;

// control characters are keys in a terminal (ESC, ^U, DEL): the field never holds one, so pasted terminal output cannot become keys
export const printable = (t: string): string => t.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "");

export function askCard(step: AskStep, onSend0: (payload: AskPayload) => void): AskCard {
  const root = el("section", "mask");
  let quietUntil = 0;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  const showQuiet = (): void => {
    clearTimeout(quietTimer);
    const left = quietUntil - Date.now();
    if (left > 0) { root.dataset.quiet = ""; quietTimer = setTimeout(showQuiet, left + 5); } else delete root.dataset.quiet;
  };
  const quiet = (ms: number): void => { quietUntil = Math.max(quietUntil, Date.now() + ms); showQuiet(); };
  // asked FIRST by every handler: a tap in the quiet changes nothing (no pick, no tick, no send) and holds the quiet on
  const takes = (): boolean => { if (Date.now() >= quietUntil) return true; quiet(QUIET_HOLD); return false; };
  const onSend = (payload: AskPayload): void => onSend0(payload);
  root.dataset.sig = step.sig;
  const send = el("button", "masksend", "Send");
  send.type = "button";
  if (step.headers.length > 1) {
    const strip = el("div", "maskstrip");
    step.headers.forEach((h, i) => {
      // THE WAY BACK: a question he answered, on the strip, takes him back to it (the strip's own ✓ is the sign; no word)
      const back = step.done[i] && i < step.active;
      const chip = el(back ? "button" : "span", "maskchip", h);
      if (back) { (chip as HTMLButtonElement).type = "button"; chip.dataset.go = ""; chip.addEventListener("click", () => { if (takes()) onSend({ go: i }); }); }
      if (step.done[i]) chip.dataset.done = "";
      if (i === step.active) chip.setAttribute("aria-current", "step");
      strip.append(chip);
    });
    root.append(strip);
  }
  if (step.kind === "review") {
    const list = el("div", "maskreview");
    for (const r of step.review) {
      const row = el("div", "maskq");
      row.append(el("div", "maskh", r.question), el("div", "maskt", r.answer));
      list.append(row);
    }
    root.append(list);
    send.addEventListener("click", () => { if (takes()) onSend({ submit: true }); });
    root.append(send);
    return { el: root, quiet, lock(on) { root.toggleAttribute("aria-busy", on); send.disabled = on; for (const n of root.querySelectorAll<HTMLButtonElement>(".maskchip[data-go]")) n.disabled = on; } };
  }
  const q = step.question!;
  const picks = new Set<number>();
  const buttons: HTMLButtonElement[] = [];
  const answer = (): AskAnswer => {
    const t = own.value.trim();
    return { picks: [...picks].sort((a, b) => a - b), text: t === "" ? null : t };
  };
  // a question he came back to shows what he answered: the option is marked, the boxes are ticked, his text is in the field
  for (const j of step.answered?.picks ?? []) picks.add(j);
  const complete = (): boolean => { const a = answer(); const n = a.picks.length + (a.text === null ? 0 : 1); return q.multiSelect ? n > 0 : n === 1; };
  const paint = (): void => {
    buttons.forEach((b, j) => b.setAttribute("aria-pressed", String(picks.has(j))));
    send.disabled = !complete();
  };
  const go = (): void => { if (complete()) onSend({ answer: answer() }); };

  const box = el("div", "maskq");
  // a dialog with several tabs has its headers in the strip above, the active one marked: the heading is not said twice
  box.append(...(step.headers.length > 1 ? [] : [el("div", "maskh", q.header)]), el("div", "maskt", q.question));
  const list = el("div", "maskopts");
  list.setAttribute("role", q.multiSelect ? "group" : "radiogroup");
  q.options.forEach((o, j) => {
    const b = el("button", "maskopt");
    b.type = "button";
    b.setAttribute("aria-pressed", "false");
    b.append(el("span", "maskl", o.label), ...(o.description ? [el("span", "maskd", o.description)] : []), el("span", "maskok", "✓"));
    b.addEventListener("click", () => {
      if (!takes()) return;
      if (q.multiSelect) { if (!picks.delete(j)) picks.add(j); }
      else { picks.clear(); picks.add(j); own.value = ""; }
      paint();
      if (answersAtOnce(step)) go();
    });
    buttons.push(b);
    list.append(b);
  });
  const own = el("input", "maskown");
  own.type = "text";
  own.maxLength = 500;
  own.placeholder = "Type something";
  own.setAttribute("aria-label", "Type something");
  own.autocomplete = "off";
  own.addEventListener("input", () => {
    const clean = printable(own.value);
    if (clean !== own.value) own.value = clean;
    if (!q.multiSelect && own.value.trim() !== "") picks.clear();
    paint();
  });
  own.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (takes()) go(); } });
  if (step.answered?.text) own.value = step.answered.text;
  box.append(list, own);
  root.append(box);
  if (!answersAtOnce(step)) {
    send.addEventListener("click", () => { if (takes()) go(); });
    root.append(send);
  }
  paint();
  return {
    el: root,
    quiet,
    lock(on) {
      root.toggleAttribute("aria-busy", on);
      for (const n of root.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input")) n.disabled = on || (n === send && !complete());
    },
  };
}

// what the owner reads when the answer did not go (a toast); null = it went
// A stop that says `reached` is the one case in which „[Zitat entfernt]“ would be untrue: a key of his answer may have gone to another question.
export function askNotice(r: { result: string; reached?: boolean } | null): string | null {
  if (r === null) return "Not sent — try again.";
  if (r.result === "sent" || r.result === "moved") return null;
  if (r.result === "stopped" && r.reached) return "It may have reached another question — look at the terminal.";
  return r.result === "refused" ? "Too late — nothing sent." : "Not sent — answer in the terminal.";
}
