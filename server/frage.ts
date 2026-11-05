// THE OPEN QUESTION OF CLAUDE CODE, IN THE CHAT (owner 3.11.: „[Zitat entfernt]“).
// A leaf like live-state.ts and recall.ts: server.ts hands in the pane (`screen`, `press`, `type`), this file knows
// what the dialog looks like and what to press.
//
// WHY THE PANE. An open AskUserQuestion is in no file: call and result reach the transcript together, after the answer
// (measured 3.11. on Claude Code 2.1.317, as on .316). The pane holds all of it, and reading it needs nothing in any
// seat's start. A PreToolUse hook would give the same input typed (it fires before the dialog, with `tool_input` and
// `tool_use_id`, and the dialog still shows), but it is a hook in the start of a seat; the pane works for a seat that
// switched nothing on. Measured on 2.1.317 (tmux 200 and 44 columns, Haiku 5.5, auto):
// - the dialog is the footer "Enter to select · … Esc to cancel", a tab strip above it ("←  ☐ One  ☒ Two  ✔ Submit  →";
//   a single single-select question has just " ☐ Fruit"), and under the rule a row "N. Chat about this". The tab you are
//   on is the one with a background colour in the strip. Left and Right move between tabs and stop at the ends.
// - a single-select tab: rows "N. label" + dim description lines, the last numbered row above the rule is "Type something."
//   (typed text replaces its label). Enter answers; with several questions it moves on to the next tab.
// - a multi-select tab: rows "N. [ ] label", Space toggles, typing in the last row checks it, a row "Submit" ends the tab.
// - after the last question: a tab "Review your answers" with " ● question" / "   → answer" per question, "1. Submit answers".
//   That review says what the transcript will carry: a single answer is the label or the typed text, a multi answer the
//   checked labels in option order joined ", " and the typed text last (transcript: answers["Pick letters"] = "P, extra bit").
// - a long question stands as "│ …" lines; a long label or description wraps (description lines are dim).
// - THE READ PRESSES NO KEY (check 1, defect 4: Left/Right moved his tab and his text cursor). The pane shows only the tab he is on, so
//   the card shows that tab and goes on as he answers, one tap at a time: keys go only from his tap, and then only inside the tab
//   (cursor, Space, his text, Enter). A tab's answer is Enter on it; after the last tab the dialog shows the review, which the card
//   shows too, with one "Send" that is Enter on "Submit answers".
// - a wrapped footer, a footer that carries "ctrl+g to edit in Vim" while a text row has the cursor, a text that wraps under its row
//   (continuation lines at the row's indent), review lines that wrap (and carry "│ " on a long question): measured 3.11. on 2.1.317
//   at 50, 56, 61 and 200 columns.
// - WHERE ANOTHER KEY CAN COME FROM. The board's terminal reaches the pane through the slot's inputChain, like the door: a key pressed during a door call waits behind it, and one pressed
//   just before is waited out (KEY_SHOWN_MS). A terminal attached to tmux by hand goes round both, so its key can still meet the door's: the way back then costs reach and never permission
//   (BACK_KEY), but the door's Enter or a typed answer can still land on what the dialog left behind; on a drawn edit dialog Enter and a typed "2" approve and a typed "3" refuses
//   (measured 5.11. on 2.1.318, docs/neuaufbau/maengel.md rows 282 to 286).
// Unreadable is an answer: a screen that is not exactly this shape reads as null, and the chat offers nothing.
import { createHash } from "node:crypto";

export interface AskOption { label: string; description: string }
export interface AskQuestion { header: string; question: string; multiSelect: boolean; options: AskOption[] }
export interface AskForm { sig: string; questions: AskQuestion[] }

export interface AskView {
  // the tab strip: question headers in order; `submitTab` when the strip ends in "✔ Submit"
  headers: string[];
  submitTab: boolean;
  // the strip's mark per question tab: ☒ = answered
  done: boolean[];
  // the tab the strip shows as active: an index into `headers`, `headers.length` for the Submit tab
  active: number | null;
  view: "question" | "review";
  question: string;
  multiSelect: boolean;
  options: (AskOption & { checked: boolean })[];
  // the last numbered row above the rule; its text is what is typed there, or "Type something."
  other: { text: string; checked: boolean };
  // where the cursor stands: an option, the "Type something" row (index = options.length), the Submit row of a multi tab
  cursor: { kind: "option" | "other" | "submit"; index: number } | null;
  // review: the answers it lists, in order, and whether it warns that a question is unanswered
  review: { question: string; answer: string }[];
  unanswered: boolean;
  // review: which of "1. Submit answers" / "2. Cancel" the cursor is on
  reviewCursor: 1 | 2 | null;
  // a tab that was answered already (its mark in the strip is ☒) shows that answer: the chosen option carries " ✔" in a single-select tab, the
  // boxes and the typed row are ticked in a multi-select one (measured 4.11. on 2.1.318, going back with Left). null = not answered, or not readable
  answered: { picks: number[]; text: string | null } | null;
}

const SGR = /\x1b\[[0-9;]*m/g;
const plain = (l: string): string => l.replace(SGR, "");
const RULE = /^\s*─{5,}\s*$/;
const STRIP_MARK = /[☐☒✔]/;
const OPTION_ROW = /^([❯ ]) {1}(\d+)\. (?:\[( |✔)\] )?(.*)$/;
// the row that ends a multi-select tab: "Next" while another question follows, "Submit" on the last (measured with three questions)
// A text one or two cells past its row, with the cursor off it, loses that tail in its own row and the pane draws it over this one ("Nextx", measured 4.11. on 2.1.318)
const SUBMIT_ROW = /^([❯ ]) {1,}(?:Submit|Next)\S{0,2}\s*$/;
const CHAT_ROW = /^\s*\d+\. Chat about this\s*$/;
// what a colour sequence does to the BACKGROUND, read by its parameters in order: 38;5;n and 38;2;r;g;b are foreground colours whose
// numbers are no background codes (a foreground 38;5;48 is not a background); 48;5;n and 48;2;r;g;b set one; 40-47 and 100-107 set one;
// 49 and 0 (or an empty list) reset it
function bgEffect(tok: string): "set" | "reset" | null {
  const ps = tok.slice(2, -1).split(";");
  let out: "set" | "reset" | null = null;
  for (let i = 0; i < ps.length; i++) {
    const x = ps[i]!;
    if (x === "38" || x === "58") { i += ps[i + 1] === "2" ? 4 : ps[i + 1] === "5" ? 2 : 0; continue; }
    if (x === "48") { out = "set"; i += ps[i + 1] === "2" ? 4 : ps[i + 1] === "5" ? 2 : 0; continue; }
    if (/^(?:4[0-7]|10[0-7])$/.test(x)) out = "set";
    else if (x === "49" || x === "0" || x === "") out = "reset";
  }
  return out;
}
const setsBg = (tok: string): boolean => bgEffect(tok) === "set";
const resetsBg = (tok: string): boolean => bgEffect(tok) === "reset";

// the label of a tab in the strip: "☐ One" → One
function stripTabs(line: string): { tabs: { mark: string; header: string; at: number }[] } {
  const text = plain(line).replace(/^\s*←/, " ").replace(/→\s*$/, "");
  const tabs: { mark: string; header: string; at: number }[] = [];
  const re = /([☐☒✔])\s+(.+?)(?=\s{2,}[☐☒✔]\s|\s*$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) tabs.push({ mark: m[1]!, header: m[2]!.trim(), at: m.index });
  return { tabs };
}
// which tab of the strip carries a background colour: its label's text lies between a set and a reset
function activeTab(raw: string, labels: string[]): number | null {
  let on = false;
  let at = -1;
  const re = /\x1b\[[0-9;]*m|[^\x1b]+/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    const tok = m[0];
    if (tok.startsWith("\x1b")) { if (setsBg(tok)) on = true; else if (resetsBg(tok)) on = false; continue; }
    if (!on) continue;
    const i = labels.findIndex((h) => tok.trim() === h);
    if (i >= 0) { if (at >= 0 && at !== i) return null; at = i; }
  }
  return at >= 0 ? at : null;
}

// THE FOOTER of every select dialog: "Enter to select · ↑/↓ to navigate · Esc to cancel", wrapped when the pane is narrow, and carrying "ctrl+g
// to edit in Vim" while a text row has the cursor. `lines` are the dialog's last lines (live-state.ts reads its "waiting for you" with this
// too: one footer, one reading). It is the footer when a line starts with "Enter to select|confirm|continue" and what stands from there to the end
// reads on to "Esc to cancel".
// A SEAT WITH A TITLE draws one more rule under its dialog, "──── a title ─" or a plain one (measured 5.11. on 2.1.318, on a seat that came back from the agent view, and /rename draws it too).
// A title as wide as the pane has no rule left of it, only " a title ─" (56 characters at 61 columns, check 8): same line as the tail of server/warte-hinweis.ts#RUECKFRAGE_RE.
const TITLE_RULE = /^\s*─{3,}(?:\s.*\s─+)?\s*$|^.*\s─\s*$/;
const underTitle = (lines: string[]): string[] => {
  const l = lines.map((x) => x.replace(SGR, "")).filter((x) => x.trim() !== "");
  return l.length && TITLE_RULE.test(l[l.length - 1]!) ? l.slice(0, -1) : l;
};
export function dialogFooter(lines: string[]): boolean {
  const l = underTitle(lines);
  for (let i = l.length - 1; i >= 0 && i >= l.length - 6; i--) {
    if (!/^\s*Enter to (?:select|confirm|continue)\b/.test(l[i]!)) continue;
    return /\bEsc to cancel\s*$/.test(l.slice(i).join(" ").replace(/\s+/g, " ").trim());
  }
  return false;
}
// the review's own mark: no footer stands under it, only "Ready to submit your answers?" and the two rows (live-state.ts reads it too)
export function reviewFooter(lines: string[]): boolean {
  const l = underTitle(lines).slice(-5);
  return l.length >= 3 && /^\s*[❯ ] ?2\. Cancel\s*$/.test(l[l.length - 1]!) && /^\s*[❯ ] ?1\. Submit answers\s*$/.test(l[l.length - 2]!) && l[l.length - 3]!.trim() === "Ready to submit your answers?";
}
const PLACEHOLDER = /^Type something\.?$/;
// two texts are the same when they differ in nothing but whitespace, format characters (zero-width, soft hyphen, bidi marks: the pane drops them) or the
// Unicode form of a letter with its accent: a wrap eats the space it breaks at, and the pane can't say whether a
// break fell inside a word (check 2, defects C and H: a URL, `x` × 500, Japanese text). What is TYPED is never read from here, only compared.
const cmp = (t: string): string => t.normalize("NFC").replace(/[\s\p{Cf}]+/gu, "");
// wrapped lines are one text again: a space where the wrap ate one, none between two CJK characters (Japanese has no spaces to eat)
const CJK = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]$/u;
const lastCh = (t: string): string => Array.from(t).pop() ?? "";
function joinWrapped(parts: string[]): string {
  let out = "";
  for (const raw of parts) {
    const t = raw.trim();
    if (!t) continue;
    out = !out ? t : CJK.test(lastCh(out)) && CJK.test(Array.from(t)[0]!) ? out + t : `${out} ${t}`;
  }
  return out;
}
// WHERE THE TYPED ROW BROKE. Claude Code breaks a text at a space, and inside a word only when the word is wider than the row (measured 4.11. on 2.1.318 at
// 49, 61 and 120 columns: a word that fits moves whole to the next line). So a break is inside a word exactly when the line above is full and the run of
// characters across the break is wider than the row. A wide character leaves one cell free at the end of a full line. What the pane can't say, chosen: a word that
// ends exactly at the row's end, with a real space and a next word that together are wider than the row, reads as one word.
const cells = (t: string): number => Bun.stringWidth(t);
function joinRow(parts: string[], row: number): string {
  let out = "";
  let prev = "";
  for (const raw of parts) {
    const t = raw.trim();
    if (!t) continue;
    if (!out) { out = t; prev = t; continue; }
    const full = cells(prev) === row || (cells(prev) === row - 1 && cells(lastCh(prev)) > 1);
    const inWord = full && cells(/\S+$/.exec(prev)?.[0] ?? "") + cells(/^\S+/.exec(t)?.[0] ?? "") > row;
    out += (CJK.test(lastCh(prev)) && CJK.test(Array.from(t)[0]!)) || inWord ? t : ` ${t}`;
    prev = t;
  }
  return out;
}
// how the text from `idx` on is drawn: dim, bold and the foreground colour in force at its first visible character. A wrapped LABEL goes on in
// the colour its first line has; a description is drawn in another one (measured 4.11. on Claude Code 2.1.318: label default or blue on the
// cursor row, description 37 or dim 37).
function styleAt(raw: string, idx: number): string {
  let dim = false, bold = false, fg = "";
  let seen = 0;
  const re = /\x1b\[([0-9;]*)m|[^\x1b]+/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    if (m[1] !== undefined) {
      const ps = m[1] === "" ? ["0"] : m[1].split(";");
      for (let i = 0; i < ps.length; i++) {
        const n = Number(ps[i]);
        if (n === 0) { dim = false; bold = false; fg = ""; }
        else if (n === 1) bold = true;
        else if (n === 2) dim = true;
        else if (n === 22) { dim = false; bold = false; }
        else if (n === 39) fg = "";
        else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) fg = String(n);
        else if (n === 38 || n === 48 || n === 58) { const len = ps[i + 1] === "2" ? 5 : 3; if (n === 38) fg = ps.slice(i, i + len).join(":"); i += len - 1; }
      }
      continue;
    }
    const t = m[0];
    if (seen + t.length > idx) {
      for (let k = Math.max(0, idx - seen); k < t.length; k++) if (t[k] !== " ") return `${dim ? "d" : ""}${bold ? "b" : ""}${fg}`;
    }
    seen += t.length;
  }
  return "";
}

// the dialog's lines from the last tab strip down to the footer; null = this is no AskUserQuestion dialog
export function parseAskScreen(frame: string): AskView | null {
  const raw = frame.split("\n");
  const lines = raw.map(plain);
  // the strip: the lowest line that holds tab marks right under a rule
  let strip = -1;
  for (let i = lines.length - 1; i > 0; i--) {
    if (STRIP_MARK.test(lines[i]!) && RULE.test(lines[i - 1]!) && stripTabs(lines[i]!).tabs.length > 0) { strip = i; break; }
  }
  if (strip < 0) return null;
  const tabs = stripTabs(lines[strip]!).tabs;
  const last = tabs[tabs.length - 1]!;
  const submitTab = last.mark === "✔" && last.header === "Submit" && tabs.length >= 2;
  const qTabs = tabs.filter((_, i) => !(submitTab && i === tabs.length - 1));
  const headers = qTabs.map((t) => t.header);
  const act = activeTab(raw[strip]!, tabs.map((t) => `${t.mark} ${t.header}`));
  const empty: AskView = { headers, submitTab, done: qTabs.map((t) => t.mark === "☒"), active: act, view: "question", question: "", multiSelect: false, options: [],
    other: { text: "", checked: false }, cursor: null, review: [], unanswered: false, reviewCursor: null, answered: null };
  const after = lines.slice(strip + 1);
  const afterRaw = raw.slice(strip + 1);
  // THE REVIEW has no footer: "Review your answers", the answers, "Ready to submit your answers?", "1. Submit answers", "2. Cancel". A long
  // question or answer wraps (its continuation lines are indented under it) and the first long one carries "│ " in front of every line.
  const firstText = after.findIndex((l) => l.trim() !== "");
  if (after[firstText]?.trim() === "Review your answers") {
    const end = after.findIndex((l, i) => i > firstText && /^\s*[❯ ] ?2\. Cancel\s*$/.test(l));
    if (!submitTab || end < 0) return null;
    const body = after.slice(firstText + 1, end + 1).filter((l) => l.trim() !== "");
    const m1 = /^\s*([❯ ]) ?1\. Submit answers\s*$/.exec(body[body.length - 2] ?? "");
    if (!m1 || body[body.length - 3]?.trim() !== "Ready to submit your answers?") return null;
    const review: { question: string; answer: string }[] = [];
    let unanswered = false;
    let into: "question" | "answer" | null = null;
    for (const t of body.slice(0, -3)) {
      const bare = t.replace(/^\s*│?\s?/, "");
      const q = /^\s*●\s+(.*)$/.exec(bare);
      const a = /^\s*→\s+(.*)$/.exec(bare);
      if (q) { review.push({ question: q[1]!.trim(), answer: "" }); into = "question"; }
      else if (a && review.length) { review[review.length - 1]!.answer = a[1]!.trim(); into = "answer"; }
      else if (/You have not answered all questions/.test(t)) unanswered = true;
      else if (into && review.length) { const r = review[review.length - 1]!; r[into] = joinWrapped([r[into], bare]); }
      else return null;
    }
    const cursor2 = /^\s*❯ ?2\. Cancel\s*$/.test(body[body.length - 1] ?? "");
    return { ...empty, view: "review", active: act ?? headers.length, review, unanswered, reviewCursor: m1[1] === "❯" ? 1 : cursor2 ? 2 : null };
  }
  // under "N. Chat about this" stands the footer; a narrow pane (the phone's) wraps it onto a second line or more
  const chatAt = after.findIndex((l) => CHAT_ROW.test(l));
  if (chatAt < 0) return null;
  if (!dialogFooter(after.slice(chatAt + 1))) return null;
  const content = after.slice(0, chatAt + 1).map((l, i) => ({ t: l, raw: afterRaw[i]! })).filter((x) => x.t.trim() !== "");
  // the rule that closes the options; under it "N. Chat about this"
  const rule = content.findIndex((x) => RULE.test(x.t));
  if (rule < 0 || content.length !== rule + 2) return null;
  const rows = content.slice(0, rule);
  const first = rows.findIndex((x) => OPTION_ROW.test(x.t));
  if (first < 1) return null;
  const question = joinWrapped(rows.slice(0, first).map((x) => x.t.trim().replace(/^│ ?/, "")));
  // `lines`: what stands under the row, indented past its number, with how each line is drawn
  type Row = { n: number; checked: boolean | null; label: string; labelStyle: string; lines: { t: string; style: string }[]; cursor: boolean };
  const numbered: Row[] = [];
  let submitCursor: boolean | null = null;
  for (const x of rows.slice(first)) {
    const m = OPTION_ROW.exec(x.t);
    if (m) { numbered.push({ n: Number(m[2]), checked: m[3] === undefined ? null : m[3] === "✔", label: m[4]!.trim(), labelStyle: styleAt(x.raw, m[0].length - m[4]!.length), lines: [], cursor: m[1] === "❯" }); continue; }
    const s = SUBMIT_ROW.exec(x.t);
    if (s) { submitCursor = s[1] === "❯"; continue; }
    const row = numbered[numbered.length - 1];
    // what stands under a row, indented past its number, is its label going on (drawn as the label is), then its description — or, under the
    // "Type something" row, the rest of the text that wraps
    if (!row || submitCursor !== null || !/^ {5,}\S/.test(x.t)) return null;
    row.lines.push({ t: x.t.trim(), style: styleAt(x.raw, x.t.length - x.t.trimStart().length) });
  }
  // A WRAPPED ROW CARRIES THE ANSWER'S MARK ON ITS FIRST LINE, not at the end of its text: "lab0 … lab9      ✔" with the label going on below it (measured
  // 4.11. on 2.1.318, 49 / 61 / 120 columns). So on an answered single-select tab a first line that ends in the mark, with more lines under it, is the mark and
  // not part of the text. A tab not answered yet and a multi-select tab draw no such mark: there it is his.
  const FIRST_MARK = /\s+✔$/;
  const answeredSingle = act !== null && !!empty.done[act] && numbered[0]?.checked === null;
  // how wide the typed row's text may be: the pane's width (its rule) less the row's front; with the cursor on the row one cell less (measured, see joinRow)
  const paneCols = cells(lines[strip - 1]!.trim());
  const textWidth = (r: Row): number => paneCols - (r.checked === null ? 5 : 9) - (r.cursor ? 1 : 0);
  const parts = (r: Row, isOther: boolean): { label: string; desc: string[]; wrapMark: boolean } => {
    let k = 0;
    if (!isOther) while (k < r.lines.length && r.lines[k]!.style === r.labelStyle) k++;
    else k = r.lines.length;
    const wrapMark = answeredSingle && k > 0 && FIRST_MARK.test(r.label);
    const first = wrapMark ? r.label.replace(FIRST_MARK, "") : r.label;
    if (isOther) return { label: first, desc: r.lines.map((l) => l.t), wrapMark };
    return { label: joinWrapped([first, ...r.lines.slice(0, k).map((l) => l.t)]), desc: r.lines.slice(k).map((l) => l.t), wrapMark };
  };
  if (numbered.length < 2) return null;
  // his own text that begins like a box ("[ ] none") on a single-select tab: only the LAST row has a box, and a multi-select tab has one on every row
  const tail = numbered[numbered.length - 1]!;
  if (tail.checked !== null && numbered.slice(0, -1).every((r) => r.checked === null)) { tail.label = `[${tail.checked ? "✔" : " "}] ${tail.label}`; tail.checked = null; }
  const multi = numbered[0]!.checked !== null;
  if (numbered.some((r, i) => (r.checked !== null) !== multi || r.n !== i + 1)) return null;
  if (multi !== (submitCursor !== null)) return null;
  const other = numbered[numbered.length - 1]!;
  const otherParts = parts(other, true);
  // THE "TYPE SOMETHING" ROW is the last numbered row: its words while empty, his text once typed (then the cursor is, or was, on it).
  // A frame whose last row is neither is no such dialog: a card made of it would offer one option too few.
  const otherText = joinRow([otherParts.label, ...otherParts.desc], textWidth(other));
  // a tab answered before keeps the text of the earlier answer in that row (without a box or a cursor) when another answer replaced it
  const doneHere = act !== null && !!empty.done[act];
  if (!PLACEHOLDER.test(other.label.trim()) && !other.cursor && other.checked !== true && !doneHere) return null;
  if (otherParts.desc.length && PLACEHOLDER.test(other.label.trim())) return null;
  const optParts = numbered.slice(0, -1).map((r) => parts(r, false));
  const opts = numbered.slice(0, -1).map((r, i) => ({ label: optParts[i]!.label, description: joinWrapped(optParts[i]!.desc), checked: r.checked === true }));
  const cur = numbered.findIndex((r) => r.cursor);
  const cursor: AskView["cursor"] = submitCursor ? { kind: "submit", index: opts.length + 1 }
    : cur < 0 ? null : cur === numbered.length - 1 ? { kind: "other", index: opts.length } : { kind: "option", index: cur };
  if (!opts.length) return null;
  // THE EARLIER ANSWER of a tab he came back to. Single-select: the chosen row ends in " ✔", and only that one (a label that ends in it by itself
  // would make two: no reading is better than a wrong one). Multi-select: the ticked boxes and the typed row's box.
  let answered: AskView["answered"] = null;
  let otherOut = { text: otherText, checked: other.checked === true };
  if (doneHere && !multi) {
    const mark = /\s+✔$/;
    // a text that wraps has its mark on the first line or none: a ✔ at its end is his
    const marked = [...opts.map((o, i) => optParts[i]!.wrapMark || mark.test(o.label)), otherParts.wrapMark || (other.lines.length === 0 && mark.test(otherText))];
    const n = marked.filter(Boolean).length;
    if (n > 1) return null;
    if (n === 1) {
      const at = marked.indexOf(true);
      if (at < opts.length) { opts[at]!.label = opts[at]!.label.replace(mark, ""); answered = { picks: [at], text: null }; }
      else { otherOut = { text: otherParts.wrapMark ? otherText : otherText.replace(mark, ""), checked: true }; answered = { picks: [], text: otherOut.text }; }
    } else if (!PLACEHOLDER.test(otherText.trim()) && otherText.trim() !== "") {
      // no row carries the mark, yet the typed row holds text: the pane draws no mark behind a text that is as wide as the row or wraps, so this
      // text IS the answer (an option chosen after a text would carry the mark, and the text stand beside it)
      otherOut = { text: otherText, checked: true };
      answered = { picks: [], text: otherText };
    }
  } else if (doneHere && multi) {
    answered = { picks: opts.flatMap((o, i) => (o.checked ? [i] : [])), text: other.checked === true ? otherText : null };
  }
  return { ...empty, question, multiSelect: multi, options: opts, other: otherOut, cursor, answered };
}

// --- the step: what the card shows ----------------------------------------------------------------------------------
// ONE STEP is what the pane shows now: the tab he is on (a question), or the review after the last tab. Its `sig` names exactly that: the
// strip, the tab, the question and its options (a review: its lines). An answer names the sig it was given for and finds it again in the
// pane before any key; a pane that moved on is a refusal.
export interface AskStep {
  sig: string;
  headers: string[];
  // ☒ per question tab in the strip
  done: boolean[];
  // the tab: an index into `headers`, `headers.length` for the review
  active: number;
  kind: "question" | "review";
  question: AskQuestion | null;
  // the answer a tab already holds (he came back to it): the card shows it, and a new answer replaces it. NOT part of `sig`: the sig must
  // stay the same while an answer ticks its boxes
  answered: { picks: number[]; text: string | null } | null;
  review: { question: string; answer: string }[];
  unanswered: boolean;
}
const sigOf = (x: unknown): string => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
export function stepOf(v: AskView | null): AskStep | null {
  if (!v || v.headers.length === 0) return null;
  const n = v.headers.length;
  const tabbed = n > 1 || v.submitTab;
  // a tabbed dialog whose active tab the strip does not show (colour stripped, both coloured) has no step: which tab a key would go to is unknown
  if (tabbed && v.active === null) return null;
  const active = tabbed ? v.active! : 0;
  if (v.view === "review") {
    // a review that warns of an open question lists nothing to send: the terminal is where it is finished, and the chat only says "waiting for you"
    if (!v.review.length || v.unanswered) return null;
    return { sig: sigOf({ h: v.headers, r: v.review, u: v.unanswered }), headers: v.headers, done: v.done, active: n, kind: "review", question: null, answered: null, review: v.review, unanswered: v.unanswered };
  }
  if (active >= n) return null;
  const question: AskQuestion = { header: v.headers[active] ?? "", question: v.question, multiSelect: v.multiSelect, options: v.options.map(({ label, description }) => ({ label, description })) };
  return { sig: sigOf({ h: v.headers, a: active, q: question }), headers: v.headers, done: v.done, active, kind: "question", question, answered: v.answered, review: [], unanswered: false };
}

// --- the pane, as the server hands it in ---------------------------------------------------------------
export interface FragePane {
  // the pane's text with colours (capture-pane -p -e); null = no pane
  screen(): Promise<string | null>;
  // keys by tmux name ("Down", "Space", "Enter", "BSpace"), only while the dialog stands (`pressArgs`); false = not pressed
  press(...keys: string[]): Promise<boolean>;
  // text, typed literally
  type(text: string): Promise<boolean>;
  // for a bounded wait between polls
  sleep(ms: number): Promise<void>;
  // does the seat still show a dialog's footer (live-state's own reading)? Told apart from "closed" when a step cannot be read because the
  // next tab is taller than the pane: the strip has scrolled out of it, the footer has not
  asking?(): Promise<boolean>;
}
const WAIT_MS = 4000;
const POLL_MS = 60;
const READABLE_MS = 1500;
// the pane until `want` holds of what it shows, or the time is up (undefined) — no fixed pause stands in for a condition
async function until(p: FragePane, want: (v: AskView | null) => boolean, ms = WAIT_MS): Promise<AskView | null | undefined> {
  for (let waited = 0; ; waited += POLL_MS) {
    const f = await p.screen();
    const v = f === null ? null : parseAskScreen(f);
    if (want(v)) return v;
    if (waited >= ms) return undefined;
    await p.sleep(POLL_MS);
  }
}
// the dialog as an answer reads it: a frame that does not read for a moment (the pane repaints after a turned phone) is no reason to stop, and no key goes until one reads
async function view(p: FragePane): Promise<AskView | null> {
  return (await until(p, (x) => x !== null, READABLE_MS)) ?? null;
}

// THE STEP NOW STANDING. This reads one screen and presses NOTHING (a GET, an open chat: looking types nothing).
export async function readStep(p: FragePane): Promise<AskStep | null> {
  const f = await p.screen();
  return f === null ? null : stepOf(parseAskScreen(f));
}

// --- the answer ----------------------------------------------------------------------------------------
export interface QuestionAnswer { picks: number[]; text: string | null }
export type AskResult =
  // this step's keys went and the dialog moved on (or closed); `answer` is what the step took
  | { result: "sent"; answer: string }
  // the dialog now shows the question he went back to (keys moved the tab only; no answer was touched)
  | { result: "moved"; active: number }
  // nothing was pressed: the dialog is not (or no longer) the step he answered
  | { result: "refused"; why: string }
  // the step did not go through: nothing was submitted (keys may have moved a cursor; text typed is taken back).
  // `reached`: a key of this answer may have gone to the seat as something else than he meant (another question, the dialog's end), so "not sent"
  // would be untrue (check 3, row 273)
  | { result: "stopped"; why: string; reached?: true };

// what the transcript will carry for one question: labels in option order, then the typed text
export function answerText(q: AskQuestion, a: QuestionAnswer): string {
  const labels = [...new Set(a.picks)].sort((x, y) => x - y).map((i) => q.options[i]!.label);
  return [...labels, ...(a.text ? [a.text] : [])].join(", ");
}
// what a text row takes: one line of printable characters, at most this long. A control character is a KEY in a terminal (ESC starts a
// sequence, ^U erases the line, 0x7f is Backspace), so none passes the door.
export const TEXT_MAX = 500;

// THE ARGUMENTS TO TYPE A TEXT with tmux: `-l` types it literally, `--` keeps a text that starts with "-" ("-1", "- yes", "--help") from being read as
// tmux's own flags, and a text that ENDS in ";" gets a backslash in front of it, since tmux reads a last ";" as the end of its command ("yes;" typed
// "yes", ";" typed nothing; check 3). tmux takes the backslash off again, so the pane gets exactly his text.
export function typeArgs(paneId: string, text: string): string[] {
  return ["send-keys", "-t", paneId, "-l", "--", text.endsWith(";") ? `${text.slice(0, -1)}${String.fromCharCode(92)};` : text];
}
// A KEY GOES ONLY WHILE THE DIALOG STANDS. Every key is read for first, but a read and its key are two tmux processes apart, and in that gap the dialog can end;
// keys meant for the dialog then land on his prompt. So tmux itself looks at the screen in the same step as the key: the footer's first words or the review's last line,
// each at the start of a line. A screen without them presses nothing, and the command prints no PRESSED. What is left is a key that reaches the seat before it has
// repainted the end of its dialog: for the board's terminal KEY_SHOWN_MS closes that, for a terminal attached to tmux by hand BACK_KEY limits what it can cost.
export const PRESSED = "pressed";
const DIALOG_STANDS = "#{C/r:^ *(Enter to (select|confirm|continue)|Ready to submit your answers)}";
export function pressArgs(paneId: string, keys: string[]): string[] {
  return ["if-shell", "-F", "-t", paneId, DIALOG_STANDS, `send-keys -t ${paneId} ${keys.join(" ")} ; display-message -p ${PRESSED}`];
}
// THE WINDOW BEFORE THE DOOR. A key from the board's terminal goes into the slot's inputChain, like the door, so one pressed during a door call waits behind it. One pressed
// just before has already gone to the pane, and until Claude Code repaints, no read and no guard can see that it ended the dialog. So a door call neither reads nor presses
// until the last board key is this old. Measured 5.11. on 2.1.318 from the socket to the pane: a character 13 to 69 ms, idle and with the model streaming alike; Enter ending
// the review 29 to 43 ms, Esc 75 to 80 ms (Claude Code holds a lone Esc back to see whether a sequence follows). What this wait costs is a tap within this time of a key.
export const KEY_SHOWN_MS = 300;
export const keyShownIn = (lastKeyAt: number | undefined, now: number): number => (lastKeyAt === undefined ? 0 : Math.min(KEY_SHOWN_MS, Math.max(0, lastKeyAt + KEY_SHOWN_MS - now)));
// bidi overrides and isolates change how a text reads without showing (the pane draws them as something else): refused too
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
export function checkAnswer(q: AskQuestion, answer: unknown): { ok: true; answer: QuestionAnswer } | { ok: false; why: string } {
  const a = answer as { picks?: unknown; text?: unknown } | null;
  const picks = a?.picks;
  const text = a?.text === undefined || a?.text === null ? null : a.text;
  if (!Array.isArray(picks) || !picks.every((x) => Number.isInteger(x) && x >= 0 && x < q.options.length)) return { ok: false, why: "picks are option numbers" };
  if (text !== null) {
    if (typeof text !== "string" || text.trim() === "") return { ok: false, why: "the text is one line" };
    if (CONTROL.test(text)) return { ok: false, why: "the text holds a control character" };
    if (text.length > TEXT_MAX) return { ok: false, why: `the text is at most ${TEXT_MAX} characters` };
    if (text !== text.trim()) return { ok: false, why: "the text has no space around it" };
  }
  // Claude Code reads a backslash before Enter as a new line, so on a tab where Enter ends the text a text that ends in one cannot arrive (check 4,
  // point 2): it is refused before any key. A multi-select tab ends with its own row, and the text arrives there.
  if (typeof text === "string" && !q.multiSelect && text.endsWith(String.fromCharCode(92))) return { ok: false, why: "a text that ends in a backslash cannot be typed into this row" };
  const uniq = new Set(picks as number[]);
  if (uniq.size !== picks.length) return { ok: false, why: "an option twice" };
  const n = picks.length + (text === null ? 0 : 1);
  if (!q.multiSelect && n !== 1) return { ok: false, why: "one answer" };
  if (q.multiSelect && n === 0) return { ok: false, why: "nothing chosen" };
  // the terminal takes a letter and its accent as one letter (Claude Code writes the composed form to the transcript): the text goes in that form
  return { ok: true, answer: { picks: [...uniq].sort((x, y) => x - y), text: text === null ? null : (text as string).normalize("NFC") } };
}

// WHICH TAB A KEY GOES TO is decided by the terminal at the moment it arrives, and he can move it from the keyboard at any time (check 2,
// defect B: a Right during a send moved the keys to tab 2 and Enter answered a question he had not seen). So the step is read again before
// EVERY key, and a pane that shows another one ends the answer; what is left is the few milliseconds between that read and the key.
const hereOf = (step: AskStep) => (v: AskView | null | undefined): v is AskView => !!v && stepOf(v)?.sig === step.sig;

// the cursor to row `to` (an option, or options.length for the "Type something" row, one more for Submit), one key
// at a time, each read back: a row the cursor did not reach stops the answer; "moved" = the pane shows another step now
async function cursorTo(p: FragePane, step: AskStep, to: number): Promise<AskView | "moved" | null> {
  const here = hereOf(step);
  for (let guard = 0; guard < 24; guard++) {
    const v = await view(p);
    if (!v) return null;
    if (!here(v)) return "moved";
    if (v.view !== "question" || !v.cursor) return null;
    const at = v.cursor.index;
    if (at === to) return v;
    const before = at;
    if (!(await p.press(at < to ? "Down" : "Up"))) return null;
    const moved = await until(p, (x) => x !== null && (!here(x) || (x.cursor !== null && x.cursor.index !== before)));
    if (moved === undefined || moved === null) return null;
    if (!here(moved)) return "moved";
  }
  return null;
}
// THE KEY THAT GOES BACK IS LEFT. Only Left and Shift+Tab go back: the tab strip and the option list do not wrap, Right and Tab stop at the review (measured 5.11. on 2.1.318).
// A key can still land outside the dialog: a terminal attached to tmux by hand, or a repaint later than KEY_SHOWN_MS, ends the dialog in the moment before the key arrives,
// and no read and no guard can see that. There Left costs reach, never permission: on a drawn edit or Bash dialog it does nothing, on an empty prompt it opens the agent view,
// which cuts the seat off and adds a job to his list, and Fleet types nothing into that view (server.ts#CLAUDE_AGENT_VIEW). Shift+Tab cost permission, and nobody saw it: on a
// drawn edit dialog it approved the edit and left the seat in accept edits, and at a prompt it moved the mode one step, plan to auto among them (orders 7 and 8).
const BACK_KEY = "Left";
// TAB TO TAB, one key at a time, each read back (measured 4.11. on 2.1.318): Left and Right move the dialog's tab only while the cursor stands on
// an option row. On the "Type something" row they move the text cursor, on the Next/Submit row they do nothing. So the cursor goes to an option
// first; the review takes Left at once. Every key is checked: the strip must show the tab next to the one it showed.
async function walkTo(p: FragePane, headers: string[], to: number): Promise<string | null> {
  const same = (h: string[]): boolean => h.length === headers.length && h.every((x, i) => x === headers[i]);
  for (let guard = 0; guard < 16; guard++) {
    const v = await view(p);
    const cur = stepOf(v);
    if (!cur || !same(cur.headers)) return "the dialog changed while moving between the questions";
    if (cur.active === to) return null;
    if (cur.kind === "question" && v!.cursor?.kind !== "option") {
      const at = await cursorTo(p, cur, 0);
      if (at === "moved") continue;
      if (!at) return "the cursor did not reach an option";
    }
    const next = cur.active + (cur.active > to ? -1 : 1);
    if (!(await p.press(cur.active > to ? BACK_KEY : "Right"))) return "a key was not pressed";
    // a frame that does not read for a moment while the dialog redraws is no reason to stop: wait for a step on another tab
    const moved = await until(p, (x) => { const st = stepOf(x); return st !== null && st.active !== cur.active; });
    const nx = moved ? stepOf(moved) : null;
    if (!nx || !same(nx.headers) || nx.active !== next) return "the dialog did not move to the next question";
  }
  return "the dialog did not reach that question";
}
// A TAB WHOSE ANSWER IS A TEXT IS READ WITH THE CURSOR ON ITS ROW. Off the row the pane drops a tail of one or two cells and cuts wide characters with "…"
// (measured 4.11. on 2.1.318); on the row it holds the whole text. A read presses no key, so the keys that brought him here bring the cursor there too.
async function ontoItsText(p: FragePane): Promise<number | null> {
  const v = await view(p);
  const st = stepOf(v);
  if (!v || !st) return null;
  if (st.kind === "question" && typeof st.answered?.text === "string" && v.cursor?.kind !== "other") await cursorTo(p, st, st.question!.options.length);
  return st.active;
}
// BACK TO A QUESTION HE ANSWERED (owner 4.11.: „[Zitat entfernt]“): the keys move the tab and nothing else.
// The question must be an earlier one with an answer; the card of this step is checked against the pane first, like an answer.
export async function goStep(pane: FragePane, step: AskStep, to: number): Promise<AskResult> {
  const here0 = stepOf(await view(pane));
  if (!here0) return { result: "refused", why: "no question stands open" };
  if (here0.sig !== step.sig) return { result: "refused", why: "another question stands open" };
  if (step.headers.length < 2 || !Number.isInteger(to) || to < 0 || to >= step.active || !step.done[to]) return { result: "refused", why: "that question cannot be reached from here" };
  const why = await walkTo(pane, step.headers, to);
  if (why !== null) return { result: "stopped", why };
  // a terminal key in the same moment may have taken the dialog on: the door says what stands
  return (await ontoItsText(pane)) === to ? { result: "moved", active: to } : { result: "stopped", why: "the dialog moved to another tab — nothing was answered" };
}
// the text an earlier answer left in the row, out of it: Backspace in chunks until the row is empty again
async function clearRow(p: FragePane, step: AskStep): Promise<boolean> {
  const at = await cursorTo(p, step, step.question!.options.length);
  if (!at || at === "moved") return false;
  for (let guard = 0; guard < 24; guard++) {
    const v = await view(p);
    if (!hereOf(step)(v)) return false;
    if (v.other.text.trim() === "" || PLACEHOLDER.test(v.other.text.trim())) return true;
    const before = v.other.text;
    if (!(await p.press(...Array.from({ length: Math.min(25, [...before].length + 1) }, () => "BSpace")))) return false;
    if ((await until(p, (x) => x === null || !hereOf(step)(x) || x.other.text !== before)) === undefined) return false;
  }
  return false;
}
// his text out of the row again (a stopped send leaves nothing behind that the next send adds to): one Backspace per character typed
async function takeBack(p: FragePane, text: string): Promise<boolean> {
  if (!(await p.press(...Array.from({ length: [...text].length }, () => "BSpace")))) return false;
  return (await until(p, (x) => x !== null && x.view === "question" && (PLACEHOLDER.test(x.other.text) || x.other.text === ""))) !== undefined;
}
// the text in the row, as the row shows it: wrapped lines are read together, whitespace is not compared (a wrap eats a space, and a break inside a word shows none)
const showsText = (v: AskView | null | undefined, text: string): boolean => !!v && v.view === "question" && cmp(v.other.text) === cmp(text);
// the same text in the row, however the pane drew it: whitespace is no difference, nor is a tail of one or two characters that one of the two lacks
function sameInRow(a: string, b: string): boolean {
  const x = Array.from(cmp(a)), y = Array.from(cmp(b));
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return long.length - short.length <= 2 && short.every((c, i) => c === long[i]);
}

// ONE STEP'S ANSWER. Before every key the pane must show this very step; keys then go inside the tab only. Nothing in here moves to another
// tab by itself: Enter on a tab is the terminal's own answer and the dialog moves on, which the pane shows — and which must be THIS tab's.
// `then`: he came back to this question from a later one (or the review): once it is answered the dialog moved on to the next tab, and the
// tabs are walked on to that one, so the answers he left stand and he is where he was.
// `shown`: every text the door showed him for this step. What he sends back of those he did not touch, at whatever width the pane stands now.
export async function answerStep(pane: FragePane, step: AskStep, answer: QuestionAnswer | "submit", then?: number, shown: ReadonlySet<string> = new Set(step.answered?.text ? [step.answered.text.normalize("NFC")] : [])): Promise<AskResult> {
  // the keys this answer sent so far: a stop that finds the dialog moved AFTER one went out cannot say that nothing reached the seat
  let sentKeys = 0;
  const p: FragePane = { screen: () => pane.screen(), sleep: (ms) => pane.sleep(ms), asking: pane.asking ? () => pane.asking!() : undefined, press: (...k) => { sentKeys += k.length; return pane.press(...k); }, type: (t) => { sentKeys++; return pane.type(t); } };
  const v0 = await view(p);
  if (!v0) return { result: "refused", why: "no question stands open" };
  const now = stepOf(v0);
  if (!now || now.sig !== step.sig) return { result: "refused", why: "another question stands open" };
  // `hit`: the stop is that the dialog was found on another tab (or closed) after keys went out
  const stop = (why: string, hit = false): AskResult => ({ result: "stopped", why, ...(hit && sentKeys > 0 ? { reached: true as const } : {}) });
  const here = hereOf(step);
  // the pane shows another tab than this answer's: what a key sent in the last milliseconds did there is not known
  const movedWhy = (): string => (sentKeys > 0 ? "the dialog moved to another tab — a key may have gone with it" : "the dialog moved to another tab — nothing was pressed");
  const gone = (): Promise<AskView | null | undefined> => until(p, (x) => x === null || stepOf(x)?.sig !== step.sig, 8000);
  if (step.kind === "review") {
    if (answer !== "submit") return { result: "refused", why: "this is the review" };
    if (v0.unanswered) return stop("a question is still open — answer it in the terminal");
    if (v0.reviewCursor !== 1) return stop("the cursor is not on Submit");
    if (!(await p.press("Enter"))) return stop("Enter was not pressed");
    if ((await gone()) === undefined) return stop("the dialog did not close");
    return { result: "sent", answer: "submit" };
  }
  if (answer === "submit") return { result: "refused", why: "this is a question" };
  const q = step.question!;
  const a = answer;
  // the row must be empty before his text goes in, or the text adds to what stands there. Text of an EARLIER ANSWER of this tab (the strip marks it
  // ☒) is taken out first; text on a tab not answered yet is his own half-typed text and stays.
  const holdsText = v0.other.text.trim() !== "" && !PLACEHOLDER.test(v0.other.text.trim());
  const answeredBefore = !!v0.done[step.active];
  if (a.text !== null && holdsText && !answeredBefore) return stop("the text row already holds text — clear it in the terminal");
  // HE DID NOT TOUCH IT: the text he sends is one the door showed him, and the row still holds it. The row is then left as it is, on every width: whether he
  // changed it is never judged from how the pane draws it now (a turned phone, a tail the row dropped). A text he changed is typed as he wrote it.
  const unchanged = a.text !== null && answeredBefore && shown.has(a.text) && typeof v0.answered?.text === "string" && sameInRow(v0.answered.text, a.text) && (!q.multiSelect || v0.other.checked === true);
  if (answeredBefore && holdsText && !unchanged && (a.text !== null || (q.multiSelect && v0.other.checked)) && !(await clearRow(p, step))) return stop("his earlier text could not be taken out of the row");
  let typed = false;
  // a stop after his text went in takes it out again — but only while the pane still shows this step with exactly that text in the row
  // (a multi-select tab has the cursor on Submit by then: it goes back to the text row first, or Backspace would not reach it)
  const undo = async (why: string, hit = false): Promise<AskResult> => {
    if (!typed) return stop(why, hit);
    let here0 = await view(p);
    if (!showsText(here0, a.text!) || !here(here0)) return stop(`${why}; his text stands in the row`, hit);
    if (q.multiSelect && here0!.cursor?.kind !== "other") {
      const back = await cursorTo(p, step, q.options.length);
      if (back === null || back === "moved") return stop(`${why}; his text could not be taken back`, hit);
      here0 = back;
    }
    return stop((await takeBack(p, a.text!)) ? why : `${why}; his text could not be taken back`, hit);
  };
  // the last read before Enter: this step, his row, his text — then Enter is pressed at once
  const readyForEnter = async (want: (v: AskView) => boolean): Promise<AskView | null> => { const v = await view(p); return here(v) && want(v) ? v : null; };
  if (!q.multiSelect) {
    const row = a.text !== null ? q.options.length : a.picks[0]!;
    const at = await cursorTo(p, step, row);
    if (at === "moved") return stop(movedWhy(), true);
    if (!at) return stop("the cursor did not reach its row");
    if (a.text !== null && !unchanged) {
      if (!(await p.type(a.text))) return stop("the text was not typed");
      typed = true;
      const shown = await until(p, (x) => !here(x) || showsText(x, a.text!));
      if (shown === undefined || !showsText(shown, a.text) || !here(shown)) return undo("the text did not show");
    }
    if (!(await readyForEnter((v) => (a.text !== null && !unchanged ? showsText(v, a.text) : v.cursor?.index === row)))) return typed ? undo("the dialog changed before Enter", true) : stop(movedWhy(), true);
  } else {
    for (let j = 0; j < q.options.length; j++) {
      const should = a.picks.includes(j);
      const at = await cursorTo(p, step, j);
      if (at === "moved") return stop(movedWhy(), true);
      if (!at) return stop("the cursor did not reach its row");
      if (at.options[j]?.checked !== should) {
        if (!(await p.press("Space"))) return stop("a box was not toggled");
        const t = await until(p, (x) => !here(x) || x.options[j]?.checked === should);
        if (!t || !here(t)) return stop(t === undefined ? "a box did not change" : movedWhy(), true);
      }
    }
    if (a.text !== null && !unchanged) {
      const at = await cursorTo(p, step, q.options.length);
      if (at === "moved") return stop(movedWhy(), true);
      if (!at) return stop("the cursor did not reach its row");
      if (!(await p.type(a.text))) return stop("the text was not typed");
      typed = true;
      const shown = await until(p, (x) => !here(x) || (showsText(x, a.text!) && x!.other.checked));
      if (shown === undefined || !here(shown) || !showsText(shown, a.text)) return undo("the text did not show");
    }
    const end = await cursorTo(p, step, q.options.length + 1);
    if (end === "moved") return a.text !== null ? undo(movedWhy(), true) : stop(movedWhy(), true);
    if (!end) return undo("the cursor did not reach Submit");
    // every box stands as he chose it, before the tab is ended
    if (end.options.some((o, j) => o.checked !== a.picks.includes(j)) || end.other.checked !== (a.text !== null)) return undo("the boxes differ from his choice");
    if (!(await readyForEnter((v) => v.cursor?.kind === "submit" && v.options.every((o, j) => o.checked === a.picks.includes(j)) && v.other.checked === (a.text !== null)))) return undo("the dialog changed before Enter", true);
  }
  if (!(await p.press("Enter"))) return undo("Enter was not pressed");
  // the dialog moves on (the next tab, the review, or closes): a pane that still shows this step took nothing
  let left = await gone();
  if (left === undefined) return undo("the dialog did not move on");
  // in a dialog that has a Submit step (several tabs, or a multi-select) an answer to a tab always leaves the dialog standing (the next tab or the
  // review): one that is gone was ended by an Enter that landed on the end of it (check 3, row 273). A frame that does not parse for a moment is
  // told from it by waiting for the dialog to come back. A one-question single-select dialog closes on its answer.
  if (left === null && (step.headers.length > 1 || q.multiSelect)) left = await until(p, (x) => x !== null, 2000);
  if (!left && (step.headers.length > 1 || q.multiSelect)) {
    // a next tab taller than the pane has scrolled the strip out of it, so the step cannot be read — but the dialog's footer still stands: the seat
    // asks on, and this answer went (check 4, point 1). A dialog that is really gone shows no footer.
    if (pane.asking && (await pane.asking())) return { result: "sent", answer: answerText(q, a) };
    return stop("the dialog closed — look at the terminal", true);
  }
  // ... and it must be THIS tab that was answered: its mark in the strip is ☒ now (Enter that a terminal key sent to another tab leaves it ☐), and the
  // dialog stands on the tab after it (a tab answered before is ☒ already: only the place says where Enter went)
  if (left && (!left.done[step.active] || (left.active !== null && left.active !== step.active + 1))) return stop("the answer went to another tab — look at the terminal", true);
  // A ONE-QUESTION DIALOG ends in a review of that one answer: the same tap sends it, once the review says exactly what he chose
  if (step.headers.length === 1 && left && left.view === "review") {
    const r = left.review[0];
    if (left.unanswered || left.review.length !== 1 || !r || cmp(r.question) !== cmp(q.question) || cmp(r.answer) !== cmp(answerText(q, a))) return stop("the review differs from his answer");
    if (left.reviewCursor !== 1) return stop("the cursor is not on Submit");
    if (!(await p.press("Enter"))) return stop("Submit was not pressed");
    if ((await until(p, (x) => x === null || x.view !== "review", 8000)) === undefined) return stop("the dialog did not close");
  }
  // BACK WHERE HE WAS: Enter moved the dialog to the tab after this one; walk on to the tab he came from. The answer is in either way, and a walk that
  // fails leaves the dialog where it stands (the card follows the pane).
  if (then !== undefined && left && step.headers.length > 1 && Number.isInteger(then) && then > step.active + 1 && then <= step.headers.length) {
    if ((await walkTo(p, step.headers, then)) !== null) return { result: "sent", answer: answerText(q, a) };
  }
  if (left && step.headers.length > 1) await ontoItsText(p);
  return { result: "sent", answer: answerText(q, a) };
}
