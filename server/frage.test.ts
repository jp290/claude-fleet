// The open question in the chat (server/frage.ts), owner 3.11.: he answers a seat's choice question in Fleet's chat. What these
// checks hold: the answer that reaches the seat is the one he chose, exactly (one choice, several choices, his
// own text, several questions one tab at a time, realistic long ones on the phone's columns); looking types nothing; and nothing is
// typed when the question is not the one he answered (gone, another dialog, a second click) or the text is not text. The frames are recorded from real Claude Code 2.1.317 (frage.fixtures.json); the dialog that takes keys is
// the simulator below, which renders them in the recorded form and answers keys as measured (frage.ts, header). The real seat
// is the proof beside it (tools/frage-pruefen.ts). Each claim has a mutant: a source needle swapped in a copy of frage.ts that
// must turn exactly that claim red, so a claim that cannot fail does not stand.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fixtures from "./frage.fixtures.json";
import * as real from "./frage";
import { readFrame } from "./live-state";
import type { AskQuestion, AskStep, FragePane, QuestionAnswer } from "./frage";

const F = fixtures.frames as Record<string, string>;

// --- the simulated dialog --------------------------------------------------------------------------------
interface Spec { header: string; question: string; multi: boolean; options: [string, string][] }
type Glitch = "none" | "downDoesNothing" | "enterIgnored";
type Footer = "one" | "wrap2" | "wrap3" | "vim";
const wrap = (text: string, width: number): string[] => {
  const out: string[] = []; let line = "";
  for (let w of text.split(" ")) {
    // a word longer than the row breaks inside itself (a URL, `x` × 500, Japanese text: measured on 2.1.318)
    // ... and it starts on the line it stands on, unless the next line saves a break (measured 4.11.: „[Zitat entfernt]“ fills the row)
    if (w.length > width && line) {
      const room = width - line.length - 1;
      if (room > 0 && Math.floor((w.length - 1) / width) >= 1 + Math.floor((w.length - room - 1) / width)) { line = `${line} ${w.slice(0, room)}`; w = w.slice(room); }
      out.push(line); line = "";
    }
    while (w.length > width) { out.push(w.slice(0, width)); w = w.slice(width); }
    if (line && (line + " " + w).length > width) { out.push(line); line = w; } else line = line ? line + " " + w : w;
  }
  out.push(line);
  return out;
};
class Dialog implements FragePane {
  tab = 0;
  cursor: number[];
  picked: (number | null)[];
  checked: Set<number>[];
  typed: (string | null)[];
  // how a single-select tab was answered last: by an option, or by the text in its row (the other one then stays in the row, measured 4.11. on 2.1.318)
  by: ("pick" | "text" | null)[];
  // tabs from this one on are taller than the pane: the strip has scrolled out of it, the footer stands (check 4, point 1); null = none
  tallFrom: number | null = null;
  // frames that do not read, handed out right after a tab key: the dialog redraws (a blink the pane shows between two frames)
  blink = 0;
  blinkOnTab = 0;
  mode: "open" | "closed" = "open";
  submitted: string[] | null = null;
  keys: string[] = [];
  // the terminal's own keyboard: `hook` runs before the n-th screen read ("read"), right after it ("readDone") or before the n-th key it receives ("key")
  hook: ((at: "read" | "readDone" | "key", n: number) => void) | null = null;
  reads = 0;
  nkeys = 0;
  // the pane's columns: a long question, a text and the review wrap there, as measured on 2.1.317 at 50, 56, 61 and 200 columns
  cols = 200;
  footer: Footer = "one";
  // the review's cursor: 1 = "Submit answers", 2 = "Cancel"
  reviewAt: 1 | 2 = 1;
  constructor(readonly specs: Spec[], public glitch: Glitch = "none", startTab = 0) {
    this.cursor = specs.map(() => 0);
    this.picked = specs.map(() => null);
    this.checked = specs.map(() => new Set<number>());
    this.typed = specs.map(() => null);
    this.by = specs.map(() => null);
    this.tab = startTab;
  }
  set narrow(on: boolean) { this.footer = on ? "wrap2" : "one"; }
  private get n(): number { return this.specs.length; }
  private get submitTab(): boolean { return this.n > 1 || this.specs[0]!.multi; }
  private rows(i: number): number { const s = this.specs[i]!; return s.options.length + 1 + (s.multi ? 1 : 0); }
  private answered(i: number): boolean { return this.specs[i]!.multi ? this.checked[i]!.size > 0 || this.typed[i] !== null : this.by[i] !== null; }
  private answerOf(i: number): string {
    const s = this.specs[i]!;
    if (!s.multi) return this.by[i] === "text" ? this.typed[i]! : s.options[this.picked[i]!]![0];
    return [...[...this.checked[i]!].sort((a, b) => a - b).map((j) => s.options[j]![0]), ...(this.typed[i] ? [this.typed[i]!] : [])].join(", ");
  }
  private footerLines(): string[] {
    const full = this.footer === "vim" ? "Enter to select · Tab/Arrow keys to navigate · ctrl+g to edit in Vim · Esc to cancel" : "Enter to select · Tab/Arrow keys to navigate · Esc to cancel";
    if (this.footer === "one") return [full];
    if (this.footer === "vim") return ["Enter to select · Tab/Arrow keys to navigate · ctrl+g to edit", "in Vim · Esc to cancel"];
    if (this.footer === "wrap3") return ["Enter to select · Tab/Arrow keys to", "navigate · Esc", "to cancel"];
    return ["Enter to select · Tab/Arrow keys to navigate ·", "Esc to cancel"];
  }
  async screen(): Promise<string | null> {
    this.hook?.("read", this.reads);
    if (this.blink > 0) { this.blink--; this.hook?.("readDone", this.reads++); return "…\n"; }
    let out = this.render();
    // a tab taller than the pane: only the lowest lines are on the screen
    if (out !== null && this.tallFrom !== null && this.tab >= this.tallFrom && this.tab < this.n) out = out.split("\n").slice(-9).join("\n");
    this.hook?.("readDone", this.reads++);
    return out;
  }
  async asking(): Promise<boolean> { return this.mode === "open"; }
  private render(): string | null {
    if (this.mode === "closed") return "✻ Crunched for 2s · done 6:34 PM\n\n──────────\n❯ \n──────────\n  ctx [##----------] 5%\n";
    const out: string[] = ["❯ AskUserQuestion with two questions, Q1 ...", "", "─".repeat(this.cols)];
    const tabs = this.specs.map((s, i) => ({ mark: this.answered(i) ? "☒" : "☐", name: s.header }));
    if (this.submitTab) tabs.push({ mark: "✔", name: "Submit" });
    const label = (t: { mark: string; name: string }, i: number): string => i === this.tab ? `\x1b[30m\x1b[104m ${t.mark} ${t.name} \x1b[39m\x1b[49m` : ` ${t.mark} ${t.name} `;
    out.push(this.submitTab ? `←  ${tabs.map(label).join(" ").replace(/ {3}/g, "  ")}  →`.replace("←  ", "← ") : tabs.map(label).join(" "));
    out.push("");
    if (this.tab >= this.n) {
      out.push("\x1b[1m\x1b[97mReview your answers\x1b[0m", "");
      const missing = this.specs.some((_, i) => !this.answered(i));
      if (missing) out.push("⚠ You have not answered all questions", "");
      else for (let i = 0; i < this.n; i++) {
        const q = wrap(this.specs[i]!.question, this.cols - 4), a = wrap(this.answerOf(i), this.cols - 4);
        // the first item that wraps carries "│ " on its lines (measured)
        const mark = i === 0 && q.length > 1 ? " │ " : " ";
        q.forEach((l, k) => out.push(`${mark}${k === 0 ? "● " : "  "}${l}`));
        a.forEach((l, k) => out.push(`   ${k === 0 ? "→ " : ""}${l}`));
        out.push("");
      }
      out.push("Ready to submit your answers?", "", `${this.reviewAt === 1 ? "❯" : " "} 1. Submit answers`, `${this.reviewAt === 2 ? "❯" : " "} 2. Cancel`, "");
      return out.join("\n");
    }
    const s = this.specs[this.tab]!;
    const cur = this.cursor[this.tab]!;
    const ql = wrap(s.question, this.cols);
    out.push(...ql.map((l) => `\x1b[1m\x1b[97m${ql.length > 1 ? "│ " : ""}${l}\x1b[0m`));
    const pre = (r: number): string => (r === cur ? "❯" : " ");
    s.options.forEach(([name, desc], j) => {
      // a label that wraps goes on in its own colour (blue on the cursor row, none elsewhere); the description is drawn in another (37, or dim 37)
      const nl = wrap(name, this.cols - 9);
      const sty = (t: string): string => (j === cur ? `\x1b[94m${t}\x1b[39m` : t);
      // an option that answered a single-select tab carries " ✔" at the end of its label (measured 4.11. on 2.1.318, going back with Left)
      const mark = !s.multi && this.by[this.tab] === "pick" && this.picked[this.tab] === j ? " ✔" : "";
      // a label that wraps carries the mark on its FIRST line, behind the padding (measured 4.11. on 2.1.318 at 49, 61 and 120 columns)
      const lines = nl.map((l, k) => (nl.length > 1 ? (k === 0 ? l + (mark ? "      ✔" : "") : l) : l + mark));
      out.push(s.multi ? `${pre(j)} ${j + 1}. [${this.checked[this.tab]!.has(j) ? "✔" : " "}] ${sty(lines[0]!)}` : `${pre(j)} ${j + 1}. ${sty(lines[0]!)}`);
      for (const l of lines.slice(1)) out.push(`${s.multi ? "         " : "     "}${sty(l)}`);
      out.push(s.multi ? `         \x1b[37m${desc}\x1b[39m` : `     \x1b[2m\x1b[37m${desc}\x1b[0m`);
    });
    const o = s.options.length;
    const text = this.typed[this.tab];
    // the row is one cell narrower with the cursor on it (measured 4.11. on 2.1.318 at 49, 61 and 120 columns)
    const tw = this.cols - (s.multi ? 9 : 5) - (cur === o ? 1 : 0);
    const tl = wrap(text ?? (s.multi ? "Type something" : "Type something."), tw);
    // with the cursor off the row a last line of one or two cells is not drawn in the row; on a multi tab it stands over Next (measured, see SUBMIT_ROW)
    const over = cur !== o && text && tl.length > 1 && tl[tl.length - 1]!.length <= 2 ? tl.pop()! : "";
    // an answered text carries the mark behind it when it fits the row with the mark; a longer or wrapped text carries none while the cursor stands
    // elsewhere, and the mark on its first line, if there is room, while the cursor is on the row (measured 4.11. on 2.1.318)
    if (!s.multi && this.by[this.tab] === "text") {
      if (tl.length === 1) { if (tl[0]!.length + 2 <= tw - (cur === o ? 0 : 0) && !(cur === o && tl[0]!.length + 2 > tw)) tl[0] += cur === o ? "  ✔" : " ✔"; }
      else if (cur === o && tl[0]!.length + 1 <= tw) tl[0] += " ✔";
    }
    out.push(s.multi ? `${pre(o)} ${o + 1}. [${text ? "✔" : " "}] ${tl[0]}` : `${pre(o)} ${o + 1}. ${tl[0]}`);
    for (const l of tl.slice(1)) out.push(`${s.multi ? "         " : "     "}${l}`);
    if (s.multi) out.push(`${pre(o + 1)}    ${this.tab === this.n - 1 ? "Submit" : "Next"}${over}`);
    out.push("─".repeat(40), `  ${o + 2}. Chat about this`, ...this.footerLines());
    return out.join("\n");
  }
  async press(...ks: string[]): Promise<boolean> {
    for (const k of ks) {
      this.hook?.("key", this.nkeys++);
      this.keys.push(k);
      if (this.mode === "closed") continue;
      // Left and Right move the tab only from an option row (the review always); from the text row they move its cursor, from Next/Submit they do nothing
      if (k === "BTab" || k === "Left" || k === "Right") {
        if (this.tab < this.n && this.cursor[this.tab]! >= this.specs[this.tab]!.options.length) continue;
        this.goTab(k !== "Right" ? Math.max(0, this.tab - 1) : Math.min(this.submitTab ? this.n : this.n - 1, this.tab + 1));
        this.blink = this.blinkOnTab;
      } else if (this.tab < this.n && (k === "Down" || k === "Up")) {
        const step = this.glitch === "downDoesNothing" && k === "Down" ? 0 : 1;
        this.cursor[this.tab] = Math.max(0, Math.min(this.rows(this.tab) - 1, this.cursor[this.tab]! + (k === "Down" ? step : -1)));
      } else if (this.tab < this.n && k === "Space") {
        const s = this.specs[this.tab]!, c = this.cursor[this.tab]!;
        if (s.multi && c < s.options.length) { const set = this.checked[this.tab]!; if (!set.delete(c)) set.add(c); }
      } else if (this.tab < this.n && k === "BSpace") {
        const s = this.specs[this.tab]!, t = this.typed[this.tab];
        if (this.cursor[this.tab] === s.options.length && t) { const r = [...t].slice(0, -1).join(""); this.typed[this.tab] = r === "" ? null : r; }
      } else if (k === "Enter" && this.glitch !== "enterIgnored") this.enter();
    }
    return true;
  }
  private enter(): void {
    if (this.tab >= this.n) {
      // "Submit answers" with a question open submits what stands (measured, check 3: an Enter that landed there ended the dialog without tab 2)
      if (this.reviewAt === 1) { this.submitted = this.specs.map((_, i) => (this.answered(i) ? this.answerOf(i) : "")); this.mode = "closed"; }
      return;
    }
    const s = this.specs[this.tab]!;
    const c = this.cursor[this.tab]!;
    if (!s.multi) {
      if (c < s.options.length) { this.picked[this.tab] = c; this.by[this.tab] = "pick"; }
      else if (this.typed[this.tab] === null) return;
      else this.by[this.tab] = "text";
      if (this.n === 1) { this.submitted = [this.answerOf(0)]; this.mode = "closed"; return; }
    } else if (c !== s.options.length + 1) return;
    this.goTab(this.tab + 1);
  }
  // a tab comes up with its cursor on the first row, whichever way it was reached (measured)
  private goTab(to: number): void { if (to !== this.tab && to < this.n) this.cursor[to] = 0; this.tab = to; }
  // typed text ADDS to what the row holds, as it does in the terminal
  async type(text: string): Promise<boolean> {
    this.hook?.("key", this.nkeys++);
    this.keys.push(`text:${text}`);
    const s = this.specs[this.tab];
    if (this.mode === "closed" || !s || this.cursor[this.tab] !== s.options.length) return true;
    this.typed[this.tab] = (this.typed[this.tab] ?? "") + text;
    return true;
  }
  sleep(): Promise<void> { return Promise.resolve(); }
}
// a pane that shows a fixed frame and counts what is pressed into it
class Still implements FragePane {
  keys: string[] = [];
  constructor(readonly frame: string | null) {}
  async screen(): Promise<string | null> { return this.frame; }
  async press(...k: string[]): Promise<boolean> { this.keys.push(...k); return true; }
  async type(t: string): Promise<boolean> { this.keys.push(`text:${t}`); return true; }
  sleep(): Promise<void> { return Promise.resolve(); }
}

const ONE: Spec[] = [{ header: "Fruit", question: "Which fruit?", multi: false, options: [["Apple", "A crisp, round fruit."], ["Pear", "A soft, bell-shaped fruit."], ["Fig", "A sweet one."]] }];
const MULTI: Spec[] = [{ header: "Letters", question: "Pick letters", multi: true, options: [["P", "Letter P."], ["Q", "Letter Q."], ["R", "Letter R."]] }];
const THREE: Spec[] = [
  { header: "Release", question: "Which release should we ship?", multi: false, options: [["Stable 2.4", "Only bug fixes."], ["Beta 3.0", "New sync engine."]] },
  { header: "Platforms", question: "Which platforms?", multi: true, options: [["iOS", "Apple."], ["Android", "Google."], ["Web", "Browser."]] },
  { header: "When", question: "Ship when?", multi: false, options: [["Today", "At once."], ["This week", "Later."]] },
];
// the dialog that started this work: four tabs, questions of 90 characters and more, an answer with two spaces in it
const FOUR: Spec[] = [
  { header: "Rollout", question: "Which of the two rollout strategies should we use for the billing migration next week, given the freeze that starts on Friday?", multi: false, options: [["Big bang", "Everything at once on Tuesday."], ["Phased", "Account by account over the week, with a rollback plan for each batch of accounts."]] },
  { header: "Platforms", question: "Which platforms do we target first when the release goes out, and does the order matter to the support team?", multi: true, options: [["iOS", "Apple phones."], ["Android", "Google phones."], ["Web", "Browser."]] },
  { header: "Notes", question: "Anything the on-call engineer should know before the first batch of accounts moves over?", multi: false, options: [["Nothing", "All clear."], ["Call me", "Phone first."]] },
  { header: "When", question: "When should it go out?", multi: false, options: [["Today", "Now."], ["Later", "Next week."]] },
];
// the shapes the second check measured: a dialog of single choices, a multi tab of four options followed by a tab of two (the shorter one made a 500)
const A3 = (header: string, question: string): Spec => ({ header, question, multi: false, options: [["A1", "First."], ["A2", "Second."], ["A3", "Third."]] });
const SWEEP: Spec[] = [A3("One", "Which one first?"), A3("Two", "Which one second?"), A3("Three", "Which one third?")];
const MULTI4: Spec[] = [
  { header: "One", question: "Which of the four?", multi: true, options: [["B1", "First."], ["B2", "Second."], ["B3", "Third."], ["B4", "Fourth."]] },
  { header: "Two", question: "Which of the two?", multi: false, options: [["C1", "First."], ["C2", "Second."]] },
];
// the seat's own words that wrap in the pane: a label of 74 characters, a Japanese question, double spaces
const Owner = "これは、とても長くて、途中で折り返されるはずの日本語の質問であり、六十六文字を超えています。確認のために少し続けます。";
const WRAPPED: Spec[] = [{ header: "Wrapped", question: Owner, multi: false, options: [["Deploy the new synchronisation engine to all production regions right now", "Fast, and  a   bit risky."], ["日本語".repeat(30), "Later."], ["Wait", "Later."]] }];
const WRAPPED_MULTI: Spec[] = [{ header: "Wrapped", question: "Which of these?", multi: true, options: [["Deploy the new synchronisation engine to all production regions right now", "Fast."], ["Wait", "Later."]] }];
const WRAP_MULTI3: Spec[] = [{ header: "One", question: "First one?", multi: true, options: [["A1", "a"], ["A2", "a"]] }, A3("Two", "Second one?"), A3("Three", "Third one?")];
const WRAP_SINGLE3: Spec[] = [A3("One", "First one?"), A3("Two", "Second one?"), A3("Three", "Third one?")];
const ans = (picks: number[], text: string | null = null): QuestionAnswer => ({ picks, text });
// a short tab, then a tab taller than the pane (check 4, point 1)
const TALL: Spec[] = [
  { header: "One", question: "Short?", multi: false, options: [["Y", "Yes."], ["N", "No."]] },
  { header: "Two", question: "A question of about ninety characters that stands over a few lines of the narrow pane.", multi: false, options: [["A", "First."], ["B", "Second."]] },
];

// --- the claims, run against a copy of frage.ts (the real one, or a mutant of it) ----------------------------------------
type Frage = typeof real;
type Claims = Record<string, string | null>;
async function claims(f: Frage): Promise<Claims> {
  const out: Claims = {};
  const run = async (name: string, body: () => Promise<string | null>): Promise<void> => {
    try { out[name] = await body(); } catch (e) { out[name] = `threw ${String((e as Error).message).slice(0, 120)}`; }
  };
  const want = (d: Dialog, expected: string[]): string | null => (JSON.stringify(d.submitted) === JSON.stringify(expected) ? null : `the seat got ${JSON.stringify(d.submitted)}, not ${JSON.stringify(expected)}`);
  const step = async (d: FragePane): Promise<AskStep> => { const r = await f.readStep(d); if (!r) throw new Error("no step read"); return r; };
  // the whole dialog, a tap at a time: each tab's answer, then the review's Send. Returns why it stopped, or null when it went through
  const through = async (d: Dialog, answers: QuestionAnswer[]): Promise<string | null> => {
    for (let i = 0; i < answers.length; i++) {
      const st = await step(d);
      if (st.kind !== "question" || st.active !== i) return `step ${i}: the card shows ${st.kind} ${st.active}`;
      const r = await f.answerStep(d, st, answers[i]!);
      if (r.result !== "sent") return `step ${i}: ${r.result} ${(r as { why?: string }).why ?? ""}`;
    }
    if (d.mode === "closed") return null;
    const st = await step(d);
    if (st.kind !== "review") return `after the last tab the card shows ${st.kind}`;
    const r = await f.answerStep(d, st, "submit");
    return r.result === "sent" ? null : `review: ${r.result} ${(r as { why?: string }).why ?? ""}`;
  };

  await run("one choice reaches the seat exactly", async () => {
    const d = new Dialog(ONE);
    const r = await f.answerStep(d, await step(d), ans([1]));
    return r.result === "sent" ? want(d, ["Pear"]) : `result ${r.result}`;
  });
  await run("several choices reach the seat exactly, in option order", async () => {
    const d = new Dialog(MULTI);
    const bad = await through(d, [ans([2, 0])]);
    return bad ?? want(d, ["P, R"]);
  });
  await run("his own text reaches the seat exactly", async () => {
    const d = new Dialog(ONE);
    const r = await f.answerStep(d, await step(d), ans([], "Mango, ripe"));
    return r.result === "sent" ? want(d, ["Mango, ripe"]) : `result ${r.result}`;
  });
  await run("choices and his own text reach the seat together", async () => {
    const d = new Dialog(MULTI);
    const bad = await through(d, [ans([1], "and S")]);
    return bad ?? want(d, ["Q, and S"]);
  });
  await run("several questions are answered a tab at a time, and the review is sent last", async () => {
    const d = new Dialog(THREE);
    const bad = await through(d, [ans([1]), ans([0, 2], "more"), ans([], "tomorrow")]);
    return bad ?? want(d, ["Beta 3.0", "iOS, Web, more", "tomorrow"]);
  });
  await run("looking presses no key and leaves his tab where it was", async () => {
    const d = new Dialog(THREE, "none", 1); d.typed[1] = "half"; d.cursor[1] = 3;
    for (let i = 0; i < 3; i++) await f.readStep(d);
    return d.keys.length === 0 && d.tab === 1 && d.typed[1] === "half" ? null : `${d.keys.length} keys, tab ${d.tab}, typed ${d.typed[1]}`;
  });
  await run("a footer that wraps onto two or three lines, or carries the Vim hint, is still a question", async () => {
    for (const footer of ["wrap2", "wrap3", "vim"] as const) {
      const d = new Dialog(THREE); d.footer = footer;
      if (!(await f.readStep(d))) return `footer ${footer}: no step`;
      const raw = (await d.screen())!.split("\n");
      if (!f.dialogFooter(raw.slice(-6))) return `footer ${footer}: not a footer`;
    }
    return null;
  });
  await run("four tabs, questions of 90 characters and more, on the phone's columns, with two spaces in a text", async () => {
    for (const cols of [200, 61, 56, 50]) {
      const d = new Dialog(FOUR); d.cols = cols; d.footer = cols < 80 ? "vim" : "one";
      const bad = await through(d, [ans([1]), ans([0, 2], "and  a   gap"), ans([], "two  spaces here"), ans([1])]);
      if (bad) return `${cols} columns: ${bad}`;
      const w = want(d, ["Phased", "iOS, Web, and  a   gap", "two  spaces here", "Later"]);
      if (w) return `${cols} columns: ${w}`;
    }
    return null;
  });
  await run("his own text up to the limit arrives whole, wrapped or not", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ").slice(0, 500).trim();
    for (const cols of [200, 61, 50]) {
      const d = new Dialog(ONE); d.cols = cols;
      const r = await f.answerStep(d, await step(d), ans([], long));
      if (r.result !== "sent") return `${cols} columns: ${r.result} ${(r as { why?: string }).why ?? ""}`;
      const w = want(d, [long]);
      if (w) return `${cols} columns: ${w}`;
    }
    return null;
  });
  await run("a send that stops leaves nothing in the row, so the next send is not added to it", async () => {
    const d = new Dialog(ONE, "enterIgnored");
    const r1 = await f.answerStep(d, await step(d), ans([], "first text that wraps over a few lines of the narrow pane"));
    if (r1.result !== "stopped") return `result ${r1.result}`;
    if (d.typed[0] !== null) return `the row still holds "${d.typed[0]}"`;
    d.glitch = "none";
    const r2 = await f.answerStep(d, await step(d), ans([], "short"));
    return r2.result === "sent" ? want(d, ["short"]) : `second: ${r2.result}`;
  });
  await run("a row that already holds text is not added to", async () => {
    const d = new Dialog(ONE); d.cursor[0] = 3; d.typed[0] = "his own half";
    const before = d.keys.length;
    const r = await f.answerStep(d, await step(d), ans([], "mine"));
    return r.result === "stopped" && d.keys.length === before && d.typed[0] === "his own half" ? null : `result ${r.result}, ${d.keys.length - before} keys, row "${d.typed[0]}"`;
  });
  await run("a question that is gone gets no key", async () => {
    const d = new Dialog(ONE); const st = await step(d);
    await f.answerStep(d, st, ans([0]));
    const before = d.keys.length;
    const r = await f.answerStep(d, st, ans([1]));
    return r.result === "refused" && d.keys.length === before ? null : `result ${r.result}, ${d.keys.length - before} keys`;
  });
  await run("another dialog (a picker, the rewind list) gets no key", async () => {
    const st = await step(new Dialog(ONE));
    for (const name of ["other_model_picker", "other_rewind"]) {
      const p = new Still(F[name]!);
      const r = await f.answerStep(p, st, ans([0]));
      if (r.result !== "refused" || p.keys.length) return `${name}: result ${r.result}, ${p.keys.length} keys`;
    }
    return null;
  });
  await run("another question, even with the same shape, gets no key", async () => {
    const st = await step(new Dialog(ONE));
    const other = new Dialog([{ ...ONE[0]!, question: "Which vegetable?" }]);
    const r = await f.answerStep(other, st, ans([0]));
    const moved = new Dialog(THREE, "none", 2);
    const r2 = await f.answerStep(moved, await step(new Dialog(THREE, "none", 1)), ans([0]));
    return r.result === "refused" && other.keys.length === 0 && r2.result === "refused" && moved.keys.length === 0 ? null : `result ${r.result}/${r2.result}, ${other.keys.length + moved.keys.length} keys`;
  });
  await run("the same step answered twice is answered once", async () => {
    const d = new Dialog(THREE); const st = await step(d);
    await f.answerStep(d, st, ans([0]));
    const tab = d.tab;
    const again = await f.answerStep(d, st, ans([1]));
    return again.result === "refused" && d.tab === tab && d.picked[0] === 0 ? null : `second: ${again.result}`;
  });
  await run("a cursor that lands wrong sends nothing", async () => {
    const d = new Dialog(ONE, "downDoesNothing");
    const r = await f.answerStep(d, await step(d), ans([1]));
    return r.result === "stopped" && d.submitted === null && !d.keys.includes("Enter") ? null : `result ${r.result}, submitted ${JSON.stringify(d.submitted)}`;
  });
  await run("the review is sent only with the cursor on Submit", async () => {
    const d = new Dialog(THREE, "none", 3);
    for (let i = 0; i < 3; i++) { d.picked[i] = 0; d.by[i] = "pick"; d.checked[1]!.add(0); }
    d.reviewAt = 2;
    const st = await step(d);
    const r = await f.answerStep(d, st, "submit");
    if (r.result !== "stopped" || d.keys.length || d.submitted !== null) return `cursor on Cancel: ${r.result}, ${d.keys.length} keys`;
    d.reviewAt = 1;
    const ok = await f.answerStep(d, st, "submit");
    return ok.result === "sent" && d.submitted !== null ? null : `cursor on Submit: ${ok.result}`;
  });
  await run("a text with a control character is refused before any key", async () => {
    const q = (await step(new Dialog(ONE))).question!;
    for (const bad of ["evil\x1b[13u", "\x1b", "x\x03y", "abc\x15d", "ab\x7fc", "a\tb", "a\nb", "a\u0085b", "a\u202eb", "a\u2066b", "a b"])
      if (f.checkAnswer(q, ans([], bad)).ok) return `${JSON.stringify(bad)} passed the door`;
    const composed = f.checkAnswer(q, ans([], "cafe\u0301"));
    if (!composed.ok || composed.answer.text !== "caf\u00e9") return "a letter with its accent goes in the composed form";
    return f.checkAnswer(q, ans([], "plain 日本語 😀 text")).ok && !f.checkAnswer(q, ans([], "x".repeat(501))).ok && f.checkAnswer(q, ans([], "x".repeat(500))).ok ? null : "the limit or a plain text is off";
  });
  await run("his colours are read by their parameters: a foreground 38;5;48 is no background", async () => {
    const d = new Dialog(THREE, "none", 1);
    const frame = (await d.screen())!.replace(" ☐ Release ", " \x1b[38;5;48m☐ Release\x1b[39m ");
    const v = f.parseAskScreen(frame);
    return v?.active === 1 ? null : `active ${v?.active}`;
  });
  await run("a frame without the \"Type something\" row is no question", async () => {
    const d = new Dialog(ONE);
    const frame = (await d.screen())!.replace("  4. Type something.\n", "").replace("  3. Type something.\n", "");
    return f.parseAskScreen(frame) === null && f.parseAskScreen((await d.screen())!) !== null ? null : "a card was made of it";
  });
  await run("his own text that wraps inside a word arrives whole: a URL, x × 500, Japanese text, on the phone's columns and wide ones", async () => {
    const url = (n: number): string => `https://example.com/${"a".repeat(n - 33)}/end?x=1`;
    for (const [cols, text] of [[61, url(115)], [120, url(230)], [61, "x".repeat(500)], [200, "x".repeat(500)], [61, "日本語".repeat(66)], [61, Owner], [61, `${"x".repeat(55)} yyyy`]] as const) {
      const d = new Dialog(ONE); d.cols = cols;
      const r = await f.answerStep(d, await step(d), ans([], text));
      if (r.result !== "sent") return `${cols} columns, ${text.length} characters: ${r.result} ${(r as { why?: string }).why ?? ""}`;
      const w = want(d, [text]);
      if (w) return `${cols} columns, ${text.length} characters: ${w}`;
    }
    return null;
  });
  await run("a question, a label and a description that wrap read as the seat wrote them, and a width change does not change the card", async () => {
    const at = async (cols: number, specs: Spec[]): Promise<AskStep> => { const d = new Dialog(specs); d.cols = cols; return step(d); };
    for (const cols of [61, 120]) {
      const q = (await at(cols, WRAPPED)).question!;
      if (q.question !== Owner) return `${cols} columns: the question reads "${q.question}"`;
      if (q.options[0]!.label !== WRAPPED[0]!.options[0]![0]) return `${cols} columns: the label reads "${q.options[0]!.label}"`;
      if (q.options[0]!.description !== "Fast, and  a   bit risky.") return `${cols} columns: the description reads "${q.options[0]!.description}"`;
      if (q.options[1]!.label !== WRAPPED[0]!.options[1]![0]) return `${cols} columns: the Japanese label reads "${q.options[1]!.label}"`;
      const m = (await at(cols, WRAPPED_MULTI)).question!;
      if (m.options[0]!.label !== WRAPPED_MULTI[0]!.options[0]![0] || m.options[0]!.description !== "Fast.") return `${cols} columns, multi: "${m.options[0]!.label}" / "${m.options[0]!.description}"`;
    }
    return (await at(61, WRAPPED)).sig === (await at(120, WRAPPED)).sig ? null : "the card's step changed with the width";
  });
  await run("a one-question multi-select with a wrapped label is sent (its review says what the card said)", async () => {
    const d = new Dialog(WRAPPED_MULTI); d.cols = 61;
    const bad = await through(d, [ans([0])]);
    return bad ?? want(d, [WRAPPED_MULTI[0]!.options[0]![0]]);
  });
  // THE TERMINAL'S KEYBOARD DURING A SEND (check 2, defect B): he moves the terminal to tab 2 at any moment. Before a read, no key may go on to
  // tab 2; right before a key (the few milliseconds no check can close) the answer must at least not say "sent" for what went elsewhere; and
  // nothing throws (the shorter tab made a 500)
  const sweep = async (specs: Spec[], answer: QuestionAnswer, when: "read" | "readDone" | "key"): Promise<string | null> => {
    for (let n = 0; n < 60; n++) {
      const d = new Dialog(specs);
      const st = await step(d);
      d.reads = 0; d.nkeys = 0;
      let fired = false;
      d.hook = (at, k) => { if (!fired && at === when && k === n) { fired = true; d.tab = 1; } };
      let r;
      try { r = await f.answerStep(d, st, answer); } catch (e) { return `${when} ${n}: threw ${(e as Error).message}`; }
      if (!fired) continue;
      const touched = d.picked[1] !== null || d.checked[1]!.size > 0 || d.typed[1] !== null || d.cursor[1] !== 0;
      if (when === "read" && touched) return `${when} ${n}: a key went on to tab 2 (door said ${r.result})`;
      if (r.result === "sent") {
        const mine = specs[0]!.multi ? [...d.checked[0]!].sort() : d.picked[0];
        const chosen = specs[0]!.multi ? [...answer.picks].sort() : answer.picks[0];
        if (JSON.stringify(mine) !== JSON.stringify(chosen)) return `${when} ${n}: the door said sent, tab 1 holds ${JSON.stringify(mine)}, not ${JSON.stringify(chosen)}`;
      }
    }
    return null;
  };
  await run("a terminal key before a read sends no key to the other tab, and no answer throws", async () => (await sweep(SWEEP, ans([2]), "read")) ?? (await sweep(MULTI4, ans([1, 3]), "read")));
  await run("a terminal key between a read and a key never makes the door say sent for an answer that went to another tab", async () => {
    for (const when of ["readDone", "key"] as const) {
      const bad = (await sweep(SWEEP, ans([2]), when)) ?? (await sweep(MULTI4, ans([1, 3]), when));
      if (bad) return bad;
    }
    return null;
  });
  await run("a multi-select send that stops takes his text back too", async () => {
    const d = new Dialog(MULTI, "enterIgnored");
    const r = await f.answerStep(d, await step(d), ans([0], "and a text that wraps over a few lines of a narrow pane"));
    if (r.result !== "stopped") return `result ${r.result}`;
    if (d.typed[0] !== null) return `the row still holds "${d.typed[0]}"`;
    d.glitch = "none";
    const r2 = await f.answerStep(d, await step(d), ans([0], "short"));
    return r2.result === "sent" ? null : `second: ${r2.result}`;
  });
  // WHAT HE REALLY TYPES (check 3): "-1" and "- yes" were read by tmux as its own flags, a last ";" ended tmux's command, and "[ ] none" read as a box
  const TYPED = ["-1", "- yes", "-foo", "--help", "-t x", "-l", "--", "yes;", "use foo;", "a; b;", ";", "[ ] none", "[x] all", "a;b"];
  await run("text he would really type arrives exactly on a single and a multi tab: a dash first, a semicolon last, a box first", async () => {
    for (const cols of [61, 200]) for (const [name, specs] of [["single", ONE], ["multi", MULTI]] as const) for (const t of TYPED) {
      const d = new Dialog(specs); d.cols = cols;
      const bad = await through(d, [ans([], t)]);
      if (bad) return `${name}, ${cols} columns, "${t}": ${bad}`;
      const w = want(d, [t]);
      if (w) return `${name}, ${cols} columns, "${t}": ${w}`;
    }
    return null;
  });
  // the arguments the door hands tmux, run on a real tmux with `cat` behind it: what cat gets is what he typed
  await run("the keys tmux is given type his text exactly, a dash first and a semicolon last included", async () => {
    if (!Bun.which("tmux")) return null;
    const sock = `frage-typed-${process.pid}`;
    const file = join(tmpdir(), `${sock}.out`);
    const tmux = async (...a: string[]): Promise<void> => { const p = Bun.spawn(["tmux", "-L", sock, ...a], { stdout: "ignore", stderr: "ignore" }); await p.exited; };
    const BS = String.fromCharCode(92);
    const texts = [...TYPED, `a${BS};`, `a${BS}${BS};`, `x${BS}${BS}y`, `b${BS}`, "#{pane_id};", "日本;", ";;"];
    try {
      await tmux("-f", "/dev/null", "new-session", "-d", "-s", "t", "-x", "200", "-y", "10", `cat > ${file}`);
      await Bun.sleep(300);
      for (const t of texts) { await tmux(...f.typeArgs("t", t)); await tmux("send-keys", "-t", "t", "Enter"); }
      await Bun.sleep(300);
    } finally { await tmux("kill-server"); }
    const got = readFileSync(file, "utf8").split("\n");
    rmSync(file, { force: true });
    const i = texts.findIndex((t, k) => got[k] !== t);
    return i < 0 ? null : `typed ${JSON.stringify(texts[i])}, the pane got ${JSON.stringify(got[i])}`;
  });
  // WHAT THE DOOR SAYS WHEN A KEY WENT ASTRAY (check 3, row 273): "not sent" is untrue once a key may have reached the seat
  await run("a stop that found the dialog on another tab says a key reached it only when one was pressed", async () => {
    for (const [specs, answer] of [[SWEEP, ans([2])], [MULTI4, ans([1, 3])]] as const) for (const when of ["read", "readDone", "key"] as const) for (let n = 0; n < 60; n++) {
      const d = new Dialog(specs);
      const st = await step(d);
      d.reads = 0; d.nkeys = 0;
      let fired = false;
      d.hook = (at, k) => { if (!fired && at === when && k === n) { fired = true; d.tab = 1; } };
      const r = await f.answerStep(d, st, answer);
      if (!fired || r.result !== "stopped") continue;
      if (("reached" in r) !== d.keys.length > 0) return `${when} ${n}: ${d.keys.length} keys were pressed and the door says ${JSON.stringify(r)}`;
    }
    return null;
  });
  await run("an Enter that landed on the end of the dialog and ended it is not called sent", async () => {
    let hit = 0;
    for (let n = 0; n < 60; n++) {
      const d = new Dialog(SWEEP);
      const st = await step(d);
      d.reads = 0; d.nkeys = 0;
      let fired = false;
      d.hook = (at, k) => { if (!fired && at === "key" && k === n) { fired = true; d.tab = SWEEP.length; } };
      const r = await f.answerStep(d, st, ans([2]));
      if (!fired || d.mode !== "closed") continue;
      hit++;
      if (r.result === "sent" || !("reached" in r)) return `key ${n}: the dialog was submitted without two tabs and the door says ${JSON.stringify(r)}`;
    }
    return hit > 0 ? null : "no moment ended the dialog: the claim saw nothing";
  });

  // THE WAY BACK (owner 4.11.): from a later tab or the review he goes back to a question he answered and chooses again; the seat gets the new
  // answer and the other answers stand. The dialog's own keys do it (Left/Right from an option row), and each is read back.
  const tabOf = (d: Dialog): number => d.tab;
  const answerAll = async (d: Dialog, answers: QuestionAnswer[]): Promise<string | null> => {
    for (let i = 0; i < answers.length; i++) {
      const st = await step(d);
      const r = await f.answerStep(d, st, answers[i]!);
      if (r.result !== "sent") return `step ${i}: ${r.result} ${(r as { why?: string }).why ?? ""}`;
    }
    return null;
  };
  const submitReview = async (d: Dialog): Promise<string | null> => {
    const st = await step(d);
    if (st.kind !== "review") return `the card shows ${st.kind} ${st.active}, not the review`;
    const r = await f.answerStep(d, st, "submit");
    return r.result === "sent" ? null : `review: ${r.result}`;
  };
  await run("he goes back from the review to an answered question and chooses again: the new answer reaches the seat, the others stand", async () => {
    for (const cols of [200, 61]) {
      const d = new Dialog(FOUR); d.cols = cols;
      let bad = await answerAll(d, [ans([0]), ans([0, 2], "x y"), ans([], "my text"), ans([1])]);
      if (bad) return `${cols}: ${bad}`;
      // the review → question 1 (the first), a new choice; the dialog moves on to the next tab, and he is walked on to the review again
      let st = await step(d);
      let r = await f.goStep(d, st, 0);
      if (r.result !== "moved" || d.tab !== 0) return `${cols}: go to 0: ${r.result} ${(r as { why?: string }).why ?? ""}, tab ${d.tab}`;
      st = await step(d);
      if (st.active !== 0 || st.answered?.picks[0] !== 0 || st.question!.options[0]!.label !== "Big bang") return `${cols}: the question reads ${JSON.stringify(st.answered)} / "${st.question!.options[0]!.label}"`;
      r = await f.answerStep(d, st, ans([1]), 4);
      if (r.result !== "sent" || tabOf(d) !== 4) return `${cols}: answer: ${r.result}, then the dialog stands on tab ${d.tab}`;
      // the multi tab: it shows its boxes and its text; the new answer has other boxes and no text
      st = await step(d);
      r = await f.goStep(d, st, 1);
      st = await step(d);
      if (r.result !== "moved" || JSON.stringify(st.answered) !== JSON.stringify({ picks: [0, 2], text: "x y" })) return `${cols}: the multi tab shows ${JSON.stringify(st.answered)}`;
      r = await f.answerStep(d, st, ans([1]), 4);
      if (r.result !== "sent" || tabOf(d) !== 4) return `${cols}: multi answer: ${r.result} ${(r as { why?: string }).why ?? ""}, tab ${d.tab}`;
      // the tab answered by text: an option replaces it (the text stays in the row), and a new text replaces the old one
      st = await step(d); r = await f.goStep(d, st, 2); st = await step(d);
      if (st.answered?.text !== "my text") return `${cols}: the text tab shows ${JSON.stringify(st.answered)}`;
      r = await f.answerStep(d, st, ans([0]), 4);
      if (r.result !== "sent" || tabOf(d) !== 4) return `${cols}: option over text: ${r.result}`;
      st = await step(d); r = await f.goStep(d, st, 2); st = await step(d);
      r = await f.answerStep(d, st, ans([], "new text"), 4);
      if (r.result !== "sent" || tabOf(d) !== 4) return `${cols}: new text over the old: ${r.result} ${(r as { why?: string }).why ?? ""}`;
      bad = await submitReview(d);
      if (bad) return `${cols}: ${bad}`;
      const w = want(d, ["Phased", "Android", "new text", "Later"]);
      if (w) return `${cols}: ${w}`;
    }
    return null;
  });
  await run("going back from a question not answered yet walks on to it again", async () => {
    const d = new Dialog(FOUR);
    let bad = await answerAll(d, [ans([0]), ans([1]), ans([1])]);
    if (bad) return bad;
    let st = await step(d);
    if (st.active !== 3) return `the card shows ${st.active}`;
    const r = await f.goStep(d, st, 1);
    if (r.result !== "moved") return `go: ${r.result}`;
    st = await step(d);
    const r2 = await f.answerStep(d, st, ans([2]), 3);
    if (r2.result !== "sent" || d.tab !== 3) return `after the answer the dialog stands on tab ${d.tab}`;
    bad = await answerAll(d, [ans([0])]);
    if (bad) return bad;
    bad = await submitReview(d);
    return bad ?? want(d, ["Big bang", "Web", "Call me", "Today"]);
  });
  await run("the way back moves only to an earlier answered question of the card on the pane, and presses nothing else", async () => {
    const d = new Dialog(FOUR);
    const bad = await answerAll(d, [ans([0]), ans([1])]);
    if (bad) return bad;
    const st = await step(d);                       // tab 2, not answered
    const keys0 = d.keys.length;
    for (const to of [2, 3, 4, -1, 1.5]) {          // itself, forward, the review, out of range
      const r = await f.goStep(d, st, to);
      if (r.result !== "refused" || d.keys.length !== keys0) return `to ${to}: ${r.result}, ${d.keys.length - keys0} keys`;
    }
    // forward is never a way back, even to a question that has an answer
    const d4 = new Dialog(FOUR);
    if (await answerAll(d4, [ans([0]), ans([1]), ans([0]), ans([1])])) return "setup";
    d4.tab = 1; d4.cursor[1] = 0;
    const k4 = d4.keys.length;
    const r4 = await f.goStep(d4, await step(d4), 3);
    if (r4.result !== "refused" || d4.keys.length !== k4) return `forward to an answered question: ${r4.result}, ${d4.keys.length - k4} keys`;
    // a card of another tab (the terminal moved on) is not this pane
    const old = await step(d);
    d.tab = 1;
    const r = await f.goStep(d, old, 0);
    if (r.result !== "refused" || d.keys.length !== keys0) return `another tab on the pane: ${r.result}, ${d.keys.length - keys0} keys`;
    // an unanswered question in between cannot be gone back to
    const d2 = new Dialog(FOUR, "none", 3); d2.picked[0] = 0; d2.by[0] = "pick";
    const r2 = await f.goStep(d2, await step(d2), 1);
    if (r2.result !== "refused" || d2.keys.length) return `an unanswered question: ${r2.result}, ${d2.keys.length} keys`;
    // a terminal key at any moment of the walk: only the tab and the cursor are ever pressed, and what the door says is true
    for (const when of ["read", "readDone", "key"] as const) for (let n = 0; n < 24; n++) {
      const d3 = new Dialog(FOUR);
      if (await answerAll(d3, [ans([0]), ans([1]), ans([0])])) return "setup";
      const st3 = await step(d3);
      d3.reads = 0; d3.nkeys = 0; d3.keys.length = 0;
      let fired = false;
      d3.hook = (at, k) => { if (!fired && at === when && k === n) { fired = true; d3.tab = 2; } };
      const r3 = await f.goStep(d3, st3, 0);
      const odd = d3.keys.filter((k) => !["Left", "Right", "Up", "Down"].includes(k));
      if (odd.length) return `${when} ${n}: ${odd.join(",")} was pressed`;
      // (a key of his in the milliseconds after the last read cannot be told; every other moment can)
      if (r3.result === "moved" && d3.tab !== 0 && when !== "readDone") return `${when} ${n}: the door says moved, the pane stands on tab ${d3.tab}`;
    }
    return null;
  });
  await run("a frame that does not read for a moment in the middle of the way back does not end it", async () => {
    for (const blink of [1, 2, 3]) {
      const d = new Dialog(FOUR);
      const bad = await answerAll(d, [ans([0]), ans([1]), ans([0]), ans([1])]);
      if (bad) return bad;
      d.blinkOnTab = blink;
      let st = await step(d);
      let r = await f.goStep(d, st, 0);
      if (r.result !== "moved" || d.tab !== 0) return `${blink} blink(s): go: ${r.result} ${(r as { why?: string }).why ?? ""}, tab ${d.tab}`;
      st = await step(d);
      r = await f.answerStep(d, st, ans([0]), 4);
      if (r.result !== "sent" || tabOf(d) !== 4) return `${blink} blink(s): the answer walked on to tab ${d.tab}: ${r.result}`;
    }
    return null;
  });
  await run("Left and Right need the cursor on an option row: from the text row or the Next row the cursor is brought there first", async () => {
    for (const row of [1, 2]) {
      const d = new Dialog(FOUR);
      const bad = await answerAll(d, [ans([0]), ans([1]), ans([0])]);
      if (bad) return bad;
      d.cursor[3] = row;                              // tab 4 (When) has two options: row 2 is the text row
      const r = await f.goStep(d, await step(d), 0);
      if (r.result !== "moved" || d.tab !== 0) return `cursor on row ${row}: ${r.result} ${(r as { why?: string }).why ?? ""}, tab ${d.tab}`;
    }
    const m = new Dialog(FOUR, "none", 2);
    m.picked[0] = 0; m.by[0] = "pick"; m.checked[1]!.add(0); m.cursor[1] = 4;
    const r = await f.goStep(m, await step(m), 0);
    return r.result === "moved" && m.tab === 0 ? null : `from the multi tab's Next row: ${r.result}, tab ${m.tab}`;
  });
  await run("an answered tab reads as the seat wrote it: no check mark in a label, the answer given back, the card the same", async () => {
    const d = new Dialog(FOUR);
    const first = await step(d);
    let bad = await answerAll(d, [ans([1]), ans([0, 2], "and  a   gap"), ans([], "two  spaces here"), ans([0])]);
    if (bad) return bad;
    for (const [to, answered] of [[0, { picks: [1], text: null }], [1, { picks: [0, 2], text: "and  a   gap" }], [2, { picks: [], text: "two  spaces here" }], [3, { picks: [0], text: null }]] as const) {
      d.tab = to; d.cursor[to] = 0;
      const st = await step(d);
      if (JSON.stringify(st.answered) !== JSON.stringify(answered)) return `tab ${to}: answered ${JSON.stringify(st.answered)}`;
      if (st.question!.options.some((o) => o.label.includes("✔"))) return `tab ${to}: a label reads "${st.question!.options.map((o) => o.label).join(" | ")}"`;
      if (to === 0 && st.sig !== first.sig) return "the card of the first tab changed once it was answered";
    }
    // a label that ends in the mark itself is not taken for an answer on a tab not answered yet, and two marks are no reading
    const odd: Spec[] = [{ header: "Odd", question: "Which?", multi: false, options: [["Done ✔", "x"], ["Other", "y"]] }, { header: "Two", question: "Second?", multi: false, options: [["A", "a"], ["B", "b"]] }];
    const o = new Dialog(odd);
    const st = await step(o);
    if (st.question!.options[0]!.label !== "Done ✔" || st.answered !== null) return `an unanswered label with the mark reads "${st.question!.options[0]!.label}"`;
    bad = await answerAll(o, [ans([1])]);
    o.tab = 0; o.cursor[0] = 0;
    return bad ?? ((await f.readStep(o)) === null ? null : "a tab with two marks was read");
  });
  await run("an answer to a tab answered before is told from one that went to another tab", async () => {
    const SW3 = (): Dialog => { const d = new Dialog(SWEEP); for (let i = 0; i < 3; i++) { d.picked[i] = 0; d.by[i] = "pick"; } d.tab = 0; return d; };
    for (const when of ["read", "readDone", "key"] as const) for (let n = 0; n < 40; n++) {
      const d = SW3();
      const st = await step(d);
      d.reads = 0; d.nkeys = 0;
      let fired = false;
      d.hook = (at, k) => { if (!fired && at === when && k === n) { fired = true; d.tab = 1; } };
      let r;
      try { r = await f.answerStep(d, st, ans([2])); } catch (e) { return `${when} ${n}: threw ${(e as Error).message}`; }
      if (fired && r.result === "sent" && d.picked[0] !== 2) return `${when} ${n}: the door said sent, tab 1 holds ${d.picked[0]}`;
    }
    return null;
  });
  // ORDER 6: a text or a label that wraps survives the way back (the pane can't tell a wrap from a space, and draws the mark on the first line)
  await run("a wrapped text on a multi tab, sent untouched from the way back, arrives exactly as it was", async () => {
    for (const [cols, text] of [[61, "x".repeat(120)], [61, "日本語".repeat(22)], [49, `https://example.com/a/${"segment/".repeat(14)}end`], [61, `${"x".repeat(51)} yyyy`]] as const) {
      const d = new Dialog(WRAP_MULTI3); d.cols = cols;
      const bad = await answerAll(d, [ans([], text), ans([0]), ans([0])]);
      if (bad) return `${cols} columns: ${bad}`;
      const r0 = await f.goStep(d, await step(d), 0);
      if (r0.result !== "moved") return `${cols} columns: the way back ${r0.result} ${(r0 as { why?: string }).why ?? ""}`;
      const st = await step(d);
      if (!st.answered || st.answered.text === null || st.answered.text.replace(/\s/g, "") !== text.replace(/\s/g, "")) return `${cols} columns: the card shows ${JSON.stringify(st.answered)}`;
      const r = await f.answerStep(d, st, ans(st.answered.picks, st.answered.text), 3);
      if (r.result !== "sent") return `${cols} columns: ${r.result} ${(r as { why?: string }).why ?? ""}`;
      if (d.typed[0] !== text) return `${cols} columns: the seat now holds ${JSON.stringify(d.typed[0])}`;
      // and a text he changed arrives as he typed it
      d.tab = 0; d.cursor[0] = 0;
      const st2 = await step(d);
      const typed = `${text.slice(0, 60)} changed`;
      const r2 = await f.answerStep(d, st2, ans([], typed), 3);
      if (r2.result !== "sent" || d.typed[0] !== typed) return `${cols} columns: a changed text: ${r2.result}, the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("a text he did not touch stays in the row whatever the width did", async () => {
    const url = `https://example.com/a/very/long/path/${"segment/".repeat(4)}s`;
    for (const tabs of [WRAP_MULTI3, WRAP_SINGLE3]) for (const text of ["x".repeat(56), url, `${"x".repeat(55)} yyyy`, "wd0 wd1 wd2 wd3 wd4 wd5 wd6 wd7 wd8 wd9 wd0 wd1 wd2 wd3 wd"]) for (const [a, b] of [[61, 120], [120, 61], [61, 137]] as const) {
      const d = new Dialog(tabs); d.cols = a;
      const bad = await answerAll(d, [ans([], text), ans([0]), ans([0])]);
      if (bad) return `${a}: ${bad}`;
      if ((await f.goStep(d, await step(d), 0)).result !== "moved") return `${a}: no way back`;
      const st = await step(d);
      if (!st.answered?.text) return `${a}: the card shows no text`;
      d.cols = b;
      const k0 = d.keys.length;
      const r = await f.answerStep(d, st, ans(st.answered.picks, st.answered.text), 3);
      if (r.result !== "sent" || d.typed[0] !== text) return `${a} to ${b}, ${text.slice(0, 12)}: ${r.result}, the seat holds ${JSON.stringify(d.typed[0])}`;
      if (d.keys.slice(k0).some((k) => k === "BSpace" || k.startsWith("text:"))) return `${a} to ${b}: the row was touched`;
    }
    return null;
  });
  await run("a text one or two cells past the row comes back whole, and no Return sends it cut", async () => {
    const words = (n: number): string => Array.from({ length: 60 }, (_, i) => `wd${i % 10}`).join(" ").slice(0, n);
    for (const [cols, a, b] of [[61, 57, 58], [49, 45, 46], [120, 116, 117]] as const) for (const n of [a, b]) for (const text of ["x".repeat(n), words(n)]) {
      if (text !== text.trim()) continue;
      const d = new Dialog(WRAP_SINGLE3); d.cols = cols;
      const bad = await answerAll(d, [ans([], text), ans([0]), ans([0])]);
      if (bad) return `${cols}, ${n}: ${bad}`;
      if ((await f.goStep(d, await step(d), 0)).result !== "moved") return `${cols}, ${n}: no way back`;
      const st = await step(d);
      if (st.answered?.text !== text) return `${cols}, ${n}: the card shows ${JSON.stringify(st.answered?.text)}`;
      const r = await f.answerStep(d, st, ans([], st.answered.text), 3);
      if (r.result !== "sent" || d.typed[0] !== text) return `${cols}, ${n}: ${r.result}, the seat holds ${JSON.stringify(d.typed[0])}`;
      // the terminal brought him here, so the card read the row without its tail: the cut text he sends back leaves the row whole, first Return
      d.tab = 0; d.cursor[0] = 0;
      const cut = await step(d);
      if (cut.answered?.text === text) return `${cols}, ${n}: the pane did not cut this one`;
      d.cursor[0] = d.specs[0]!.options.length;
      const r2 = await f.answerStep(d, cut, ans([], cut.answered!.text!), 3);
      if (r2.result !== "sent" || d.typed[0] !== text) return `${cols}, ${n}, cut: ${r2.result} ${(r2 as { why?: string }).why ?? ""}, the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("he changes one thing and no space he did not type goes with it", async () => {
    const url = `https://example.com/a/very/long/path/${"segment/".repeat(11)}end?x=1`;
    for (const [cols, text] of [[120, url], [61, "x".repeat(56)], [61, url], [49, url], [120, "日本語".repeat(44)]] as const) for (const tabs of [WRAP_MULTI3, WRAP_SINGLE3]) {
      const d = new Dialog(tabs); d.cols = cols;
      const bad = await answerAll(d, [ans([], text), ans([0]), ans([0])]);
      if (bad) return `${cols}: ${bad}`;
      if ((await f.goStep(d, await step(d), 0)).result !== "moved") return `${cols}: no way back`;
      const st = await step(d);
      if (st.answered?.text !== text) return `${cols}: the card shows ${JSON.stringify(st.answered?.text)}`;
      const r = await f.answerStep(d, st, ans([], `${st.answered.text} more`), 3);
      if (r.result !== "sent" || d.typed[0] !== `${text} more`) return `${cols}: ${r.result} ${(r as { why?: string }).why ?? ""}, the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    // a sentence keeps its spaces where it wrapped
    const sentence = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    const d = new Dialog(WRAP_SINGLE3); d.cols = 61;
    if (await answerAll(d, [ans([], sentence), ans([0]), ans([0])])) return "setup";
    await f.goStep(d, await step(d), 0);
    const st = await step(d);
    return st.answered?.text === sentence ? null : `the sentence reads ${JSON.stringify(st.answered?.text)}`;
  });
  await run("his own check mark in his text stays where the pane draws none", async () => {
    const own = `${"y".repeat(50)} ✔ rest of my sentence goes on here`;
    for (const tabs of [WRAP_SINGLE3, WRAP_MULTI3]) {
      const d = new Dialog(tabs); d.cols = 61;
      const bad = await answerAll(d, [ans([], own), ans([0]), ans([0])]);
      if (bad) return `first answer: ${bad}`;
      if ((await f.goStep(d, await step(d), 0)).result !== "moved") return "no way back";
      const st = await step(d);
      if (st.answered?.text !== own) return `the card shows ${JSON.stringify(st.answered?.text)}`;
      const r = await f.answerStep(d, st, ans([], `${own} more`), 3);
      if (r.result !== "sent" || d.typed[0] !== `${own} more`) return `changed: ${r.result}, the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("a text whose tail stands over the Next row is a dialog like any other", async () => {
    for (const n of [53, 54]) {
      const d = new Dialog(WRAP_MULTI3); d.cols = 61;
      const text = "x".repeat(n);
      const bad = await answerAll(d, [ans([], text), ans([0]), ans([0])]);
      if (bad) return `${n}: ${bad}`;
      if (d.typed[0] !== text) return `${n}: the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("a seat with a title rule under its dialog is still asked and answered", async () => {
    for (const rule of ["─".repeat(40), `${"─".repeat(20)} local-command-caveat output ─`, ` ${"t".repeat(56)} ─`]) {
      const footer = "Enter to select · Tab/Arrow keys to navigate · Esc to cancel";
      if (!f.dialogFooter([footer, rule])) return `the footer over ${rule} does not read`;
      if (!f.reviewFooter(["Ready to submit your answers?", "❯ 1. Submit answers", "  2. Cancel", rule])) return `the review over ${rule} does not read`;
    }
    if (f.dialogFooter(["Enter to select · Tab/Arrow keys to navigate · Esc to cancel", "⏺ words under it"])) return "words under the footer read as the dialog";
    return null;
  });
  await run("no walk ever presses Shift+Tab, the key that approves a drawn edit and moves a seat's mode", async () => {
    const d = new Dialog(FOUR);
    if (await answerAll(d, [ans([0]), ans([1]), ans([0]), ans([1])])) return "setup";
    d.keys.length = 0;
    if ((await f.goStep(d, await step(d), 0)).result !== "moved") return "no way back";
    if (d.keys.includes("BTab") || !d.keys.includes("Left")) return `the way back pressed ${d.keys.join(" ")}`;
    return null;
  });
  await run("a frame that does not read for a moment, as after a turned phone, does not stop an answer", async () => {
    for (const blinks of [1, 2, 4]) for (const tabs of [WRAP_MULTI3, WRAP_SINGLE3]) {
      const d = new Dialog(tabs); d.cols = 61;
      const text = "x".repeat(56);
      if (await answerAll(d, [ans([], text), ans([0]), ans([0])])) return "setup";
      if ((await f.goStep(d, await step(d), 0)).result !== "moved") return "no way back";
      const st = await step(d);
      d.cols = 137; d.blink = blinks;
      const r = await f.answerStep(d, st, ans(st.answered!.picks, st.answered!.text), 3);
      if (r.result !== "sent") return `${blinks} frames: ${r.result} ${(r as { why?: string }).why ?? ""}`;
      if (d.typed[0] !== text) return `${blinks} frames: the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("the walk presses no key once the dialog has ended", async () => {
    for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14]) {
      const d = new Dialog(FOUR);
      if (await answerAll(d, [ans([0]), ans([1]), ans([0]), ans([1])])) return "setup";
      const st = await step(d);
      d.reads = 0; d.keys.length = 0;
      let ended = -1;
      d.hook = (at, i) => { if (at === "read" && i === n && d.mode === "open") { d.mode = "closed"; ended = d.keys.length; } };
      const r = await f.goStep(d, st, 0);
      d.hook = null;
      if (ended >= 0) {
        if (d.keys.length !== ended) return `the dialog ended at read ${n}: ${d.keys.length - ended} keys after it (${d.keys.slice(ended).join(" ")})`;
        if (r.result === "moved") return `the dialog ended at read ${n}: the door says moved`;
      }
    }
    return null;
  });
  await run("a wrapped sentence on a single tab comes back as an answer, and typing it again or changing it goes through", async () => {
    const sentence = Array.from({ length: 22 }, (_, i) => `word${i}`).join(" ").slice(0, 154);
    for (const cols of [61, 49, 120]) for (const change of [false, true]) {
      const d = new Dialog(WRAP_SINGLE3); d.cols = cols;
      const bad = await answerAll(d, [ans([], sentence), ans([0]), ans([0])]);
      if (bad) return `${cols} columns: ${bad}`;
      const r0 = await f.goStep(d, await step(d), 0);
      if (r0.result !== "moved") return `${cols} columns: the way back ${r0.result} ${(r0 as { why?: string }).why ?? ""}`;
      const st = await step(d);
      if (JSON.stringify(st.answered) !== JSON.stringify({ picks: [], text: sentence })) return `${cols} columns: the card shows ${JSON.stringify(st.answered)}`;
      const typed = change ? `${sentence.slice(0, 100)} and more` : sentence;
      const r = await f.answerStep(d, st, ans([], typed), 3);
      if (r.result !== "sent" || d.typed[0] !== typed || d.by[0] !== "text") return `${cols} columns, ${change ? "changed" : "again"}: ${r.result} ${(r as { why?: string }).why ?? ""}; the seat holds ${JSON.stringify(d.typed[0])}`;
    }
    return null;
  });
  await run("a chosen option whose label wraps comes back marked, with no check mark in its text and the same card", async () => {
    for (const [cols, n] of [[61, 60], [49, 48], [120, 130]] as const) {
      const label = Array.from({ length: 50 }, (_, i) => `lab${i}`).join(" ").slice(0, n).trimEnd();
      const d = new Dialog([{ header: "One", question: "First one?", multi: false, options: [[label, "d"], ["Plain", "d"]] }, A3("Two", "Second?"), A3("Three", "Third?")]); d.cols = cols;
      const first = await step(d);
      const bad = await answerAll(d, [ans([0]), ans([0]), ans([0])]);
      if (bad) return `${cols} columns: ${bad}`;
      const r0 = await f.goStep(d, await step(d), 0);
      if (r0.result !== "moved") return `${cols} columns: the way back ${r0.result} ${(r0 as { why?: string }).why ?? ""}`;
      const st = await step(d);
      if (JSON.stringify(st.answered) !== JSON.stringify({ picks: [0], text: null })) return `${cols} columns: the card shows ${JSON.stringify(st.answered)}`;
      if (st.question!.options[0]!.label !== label || st.sig !== first.sig) return `${cols} columns: the label reads ${JSON.stringify(st.question!.options[0]!.label)}`;
    }
    return null;
  });
  // POINT 1 OF CHECK 4: a next tab taller than the pane has the strip scrolled out of it, so the step cannot be read — but the seat asks on
  await run("a good send whose next tab is taller than the pane is sent, with no stop", async () => {
    const d = new Dialog(TALL); d.tallFrom = 1;
    const r = await f.answerStep(d, await step(d), ans([0]));
    if (r.result !== "sent" || d.tab !== 1 || d.picked[0] !== 0) return `result ${JSON.stringify(r)}, tab ${d.tab}`;
    // ... and a dialog that is really gone is still no "sent" (the Enter that ended it)
    const g = new Dialog(TALL); g.tallFrom = 1;
    g.hook = (at, k) => { if (at === "key" && k === 0) { g.tab = 2; } };
    const r2 = await f.answerStep(g, await step(g), ans([0]));
    return r2.result === "sent" ? `a closed dialog was called sent: ${JSON.stringify(r2)}` : null;
  });
  // POINT 2 OF CHECK 4: Claude Code takes a backslash before Enter as a new line
  await run("a text that ends in a backslash is refused before any key on a tab where Enter ends it, and arrives on a multi tab", async () => {
    const BS = String.fromCharCode(92);
    const q = (await step(new Dialog(ONE))).question!;
    for (const t of [BS, `a${BS}`, `C:${BS}path${BS}`, `${BS}${BS}`]) if (f.checkAnswer(q, ans([], t)).ok) return `${JSON.stringify(t)} passed the door on a single tab`;
    if (!f.checkAnswer(q, ans([], `a${BS}b`)).ok) return "a backslash inside a text is refused";
    for (const t of [BS, `a${BS}`, `C:${BS}path${BS}`]) {
      const d = new Dialog(MULTI);
      const bad = await through(d, [ans([], t)]);
      if (bad) return `multi, "${t}": ${bad}`;
      const w = want(d, [t]);
      if (w) return `multi, "${t}": ${w}`;
    }
    return null;
  });
  return out;
}

import { askNotice } from "../src/frage";
describe("what he reads when an answer did not go", () => {
  test("a stop that may have reached the seat does not say 'Not sent'; one that did not, does", () => {
    expect(askNotice({ result: "stopped", reached: true })).toBe("It may have reached another question — look at the terminal.");
    expect(askNotice({ result: "stopped" })).toBe("Not sent — answer in the terminal.");
    expect(askNotice({ result: "refused" })).toBe("Too late — nothing sent.");
    expect(askNotice({ result: "sent" })).toBeNull();
    // the way back moved the tab and answered nothing: no toast
    expect(askNotice({ result: "moved" })).toBeNull();
  });
});

describe("recorded frames of real Claude Code", () => {
  const p = (n: string) => real.parseAskScreen(F[n]!);
  test("a single-select question: its tab, text, options and descriptions, and the cursor", () => {
    expect(p("two_q1_single")).toMatchObject({ headers: ["One", "Many"], submitTab: true, active: 0, view: "question", question: "Pick one", multiSelect: false,
      options: [{ label: "A", description: "Option A." }, { label: "B", description: "Option B." }], cursor: { kind: "option", index: 0 } });
  });
  test("a multi-select tab: the boxes, the typed row and the Submit row", () => {
    expect(p("two_q2_cursor_submit")).toMatchObject({ active: 1, multiSelect: true, options: [{ label: "X", checked: true }, { label: "Y", checked: false }], cursor: { kind: "submit" } });
    expect(p("single_multi_typed")).toMatchObject({ other: { text: "extra bit", checked: true }, cursor: { kind: "other", index: 2 } });
  });
  test("\"Next\" ends a multi-select tab while another question follows", () => {
    expect(p("three_q1")).toMatchObject({ headers: ["Release", "Platforms", "When"], active: 1, multiSelect: true, cursor: { kind: "option", index: 0 } });
  });
  test("a long question and a wrapped description read as one text each", () => {
    const v = p("single_long_narrow")!;
    expect(v.question.startsWith("Which release should we ship next? We have three candidates")).toBe(true);
    expect(v.options.map((o) => o.label)).toEqual(["Stable 2.4", "Beta 3.0", "Hotfix 2.4.1"]);
    expect(v.options[0]!.description).toContain("it does not add any of the new features".slice(0, 20));
  });
  test("the review tab names every answer as the transcript will carry it, and warns when one is open", () => {
    expect(p("two_review")).toMatchObject({ view: "review", review: [{ question: "Pick one", answer: "A" }, { question: "Pick many", answer: "X" }], unanswered: false });
    expect(p("single_multi_review")).toMatchObject({ view: "review", review: [{ question: "Pick letters", answer: "P, extra bit" }] });
    expect(p("two_submit_unanswered")).toMatchObject({ view: "review", unanswered: true });
  });
  test("the older frame of 2.1.296 reads too", () => {
    expect(p("ask_2_1_296")).toMatchObject({ headers: ["Urlaub"], submitTab: false, question: "Berg oder Meer?" });
  });
  test("a picker and the rewind list are no question", () => {
    expect(p("other_model_picker")).toBeNull();
    expect(p("other_rewind")).toBeNull();
  });
});

describe("the answer, through a simulated dialog", () => {
  test("every claim holds on the real file", async () => {
    const got = await claims(real);
    expect(Object.fromEntries(Object.entries(got).filter(([, v]) => v !== null))).toEqual({});
    expect(Object.keys(got).length).toBe(51);
  });
  test("the live state names a dialog by the same footer: wrapped, with the Vim hint, and the review without one", async () => {
    for (const footer of ["one", "wrap2", "wrap3", "vim"] as const) {
      const d = new Dialog(THREE); d.footer = footer;
      expect(readFrame((await d.screen())!).shape).toBe("dialog");
    }
    const r = new Dialog(THREE, "none", 3);
    for (let i = 0; i < 3; i++) { r.picked[i] = 0; r.by[i] = "pick"; r.checked[1]!.add(0); }
    expect(readFrame((await r.screen())!).shape).toBe("dialog");
  });
});

// --- the mutants: one needle swapped in a copy of frage.ts; the named claim must turn red -----------------------------------
const SOURCE = readFileSync(join(import.meta.dir, "frage.ts"), "utf8");
const MUTANTS: { name: string; claim: string; also?: string[]; needle: string; with: string; more?: [string, string][] }[] = [
  { name: "a single answer takes the row below its own", claim: "one choice reaches the seat exactly",
    needle: "const row = a.text !== null ? q.options.length : a.picks[0]!;", with: "const row = a.text !== null ? q.options.length : a.picks[0]! + 1;" },
  { name: "a box is toggled whatever it shows", claim: "several choices reach the seat exactly, in option order",
    needle: "if (at.options[j]?.checked !== should) {", with: "if (true) {" },
  { name: "his own text is never typed", claim: "his own text reaches the seat exactly",
    needle: "if (!(await p.type(a.text))) return stop(\"the text was not typed\");\n      typed = true;\n      const shown = await until(p, (x) => !here(x) || showsText(x, a.text!));", with: "const shown = null as AskView | null | undefined; typed = true;" },
  { name: "the typed text of a multi tab is dropped", claim: "choices and his own text reach the seat together",
    needle: "if (a.text !== null && !unchanged) {\n      const at = await cursorTo(p, step, q.options.length);", with: "if (false) {\n      const at = await cursorTo(p, step, q.options.length);" },
  { name: "the review is not sent", claim: "several questions are answered a tab at a time, and the review is sent last",
    needle: "if (!(await p.press(\"Enter\"))) return stop(\"Enter was not pressed\");\n    if ((await gone()) === undefined) return stop(\"the dialog did not close\");", with: "if ((await gone()) === undefined) return stop(\"the dialog did not close\");" },
  { name: "the read moves to another tab to look", claim: "looking presses no key and leaves his tab where it was",
    needle: "export async function readStep(p: FragePane): Promise<AskStep | null> {\n  const f", with: "export async function readStep(p: FragePane): Promise<AskStep | null> {\n  await p.press(\"Left\");\n  const f" },
  { name: "the footer must stand on one line", claim: "a footer that wraps onto two or three lines, or carries the Vim hint, is still a question",
    needle: "return /\\bEsc to cancel\\s*$/.test(l.slice(i).join(\" \").replace(/\\s+/g, \" \").trim());", with: "return /\\bEsc to cancel\\s*$/.test(l[i]!.trim());" },
  { name: "a review that wraps does not read", claim: "four tabs, questions of 90 characters and more, on the phone's columns, with two spaces in a text",
    needle: "else if (into && review.length) { const r = review[review.length - 1]!; r[into] = joinWrapped([r[into], bare]); }\n      else return null;", with: "else return null;" },
  { name: "a text that wraps is read by its first line", claim: "his own text up to the limit arrives whole, wrapped or not",
    needle: "const otherText = joinRow([otherParts.label, ...otherParts.desc], textWidth(other));", with: "const otherText = otherParts.label;" },
  { name: "his text is not taken back from the row when a send stops", claim: "a send that stops leaves nothing in the row, so the next send is not added to it",
    needle: "return stop((await takeBack(p, a.text!)) ? why : `${why}; his text could not be taken back`, hit);\n  };", with: "return stop(why);\n  };" },
  { name: "a row that holds text is typed into", claim: "a row that already holds text is not added to",
    needle: "if (a.text !== null && holdsText && !answeredBefore) return stop(", with: "if (false) return stop(" },
  { name: "no dialog at all is taken for an answered one", claim: "a question that is gone gets no key",
    also: ["another dialog (a picker, the rewind list) gets no key"],
    needle: "if (!v0) return { result: \"refused\", why: \"no question stands open\" };", with: "if (!v0) return { result: \"sent\", answer: \"\" };" },
  { name: "the step on the pane is not compared with the card's before the first key", claim: "another question, even with the same shape, gets no key",
    needle: "if (!now || now.sig !== step.sig) return", with: "if (!now) return" },
  { name: "a cursor that missed its row presses Enter anyway", claim: "a cursor that lands wrong sends nothing",
    needle: "if (moved === undefined || moved === null) return null;", with: "if (moved === undefined || moved === null) return v;",
    more: [[": v.cursor?.index === row)", ": true)"]] },
  { name: "a text is compared with the row as typed, a wrapped row never matches", claim: "his own text that wraps inside a word arrives whole: a URL, x × 500, Japanese text, on the phone's columns and wide ones",
    needle: "cmp(v.other.text) === cmp(text)", with: "v.other.text === text" },
  { name: "a wrapped label is cut where it wraps", claim: "a question, a label and a description that wrap read as the seat wrote them, and a width change does not change the card",
    also: ["a one-question multi-select with a wrapped label is sent (its review says what the card said)"],
    needle: "if (!isOther) while (k < r.lines.length && r.lines[k]!.style === r.labelStyle) k++;", with: "if (!isOther) {}" },
  { name: "wrapped Japanese gets a space where the wrap was", claim: "a question, a label and a description that wrap read as the seat wrote them, and a width change does not change the card",
    needle: "CJK.test(lastCh(out)) && CJK.test(Array.from(t)[0]!) ? out + t :", with: "false ? out + t :" },
  { name: "a key goes on after the pane shows another tab", claim: "a terminal key before a read sends no key to the other tab, and no answer throws",
    needle: "if (!here(v)) return \"moved\";\n    if (v.view !== \"question\" || !v.cursor) return null;", with: "if (v.view !== \"question\" || !v.cursor) return null;" },
  { name: "Enter is pressed without a last read of the step", claim: "a terminal key before a read sends no key to the other tab, and no answer throws",
    needle: "return here(v) && want(v) ? v : null; };", with: "return v; };" },
  { name: "a send that went to another tab is called sent", claim: "a terminal key between a read and a key never makes the door say sent for an answer that went to another tab",
    needle: "if (left && (!left.done[step.active] || (left.active !== null && left.active !== step.active + 1))) return stop(", with: "if (false) return stop(" },
  { name: "a multi-select take-back does not go back to the text row", claim: "a multi-select send that stops takes his text back too",
    needle: "if (q.multiSelect && here0!.cursor?.kind !== \"other\") {", with: "if (false) {" },
  { name: "the review is sent whatever the cursor stands on", claim: "the review is sent only with the cursor on Submit",
    needle: "if (v0.reviewCursor !== 1) return stop(\"the cursor is not on Submit\");", with: "" },
  { name: "only a newline is a control character", claim: "a text with a control character is refused before any key",
    needle: "const CONTROL = /[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]/;", with: "const CONTROL = /[\\n\\r]/;" },
  { name: "every number in a colour sequence reads as a background", claim: "his colours are read by their parameters: a foreground 38;5;48 is no background",
    needle: "const setsBg = (tok: string): boolean => bgEffect(tok) === \"set\";", with: "const setsBg = (tok: string): boolean => tok.slice(2, -1).split(\";\").some((x) => /^(?:4[0-7]|10[0-7]|48)$/.test(x));" },
  { name: "the last numbered row is taken for the \"Type something\" row, whatever it says", claim: "a frame without the \"Type something\" row is no question",
    needle: "if (!PLACEHOLDER.test(other.label.trim()) && !other.cursor && other.checked !== true && !doneHere) return null;", with: "" },
  { name: "a text that starts with a dash is given to tmux as a flag", claim: "the keys tmux is given type his text exactly, a dash first and a semicolon last included",
    needle: "\"-l\", \"--\", text.endsWith(", with: "\"-l\", text.endsWith(" },
  { name: "a text that ends in a semicolon is given to tmux as the end of its command", claim: "the keys tmux is given type his text exactly, a dash first and a semicolon last included",
    needle: "\"--\", text.endsWith(\";\") ?", with: "\"--\", false ?" },
  { name: "a text that starts like a box is read as a box on a single-select tab", claim: "text he would really type arrives exactly on a single and a multi tab: a dash first, a semicolon last, a box first",
    needle: "if (tail.checked !== null && numbered.slice(0, -1).every((r) => r.checked === null)) {", with: "if (false) {" },
  { name: "a stop says a key reached the seat even when none was pressed", claim: "a stop that found the dialog on another tab says a key reached it only when one was pressed",
    needle: "...(hit && sentKeys > 0 ?", with: "...(hit ?" },
  { name: "a stop never says a key reached the seat", claim: "a stop that found the dialog on another tab says a key reached it only when one was pressed",
    needle: "...(hit && sentKeys > 0 ?", with: "...(false ?" },
  { name: "a dialog that an Enter ended is called sent", claim: "an Enter that landed on the end of the dialog and ended it is not called sent",
    needle: "return stop(\"the dialog closed — look at the terminal\", true);\n  }", with: "return { result: \"sent\", answer: answerText(q, a) };\n  }" },
  { name: "the cursor is not brought to an option row before Left or Right", claim: "Left and Right need the cursor on an option row: from the text row or the Next row the cursor is brought there first",
    needle: "if (cur.kind === \"question\" && v!.cursor?.kind !== \"option\") {", with: "if (false) {" },
  { name: "after the answer the dialog is not walked on to where he was", claim: "he goes back from the review to an answered question and chooses again: the new answer reaches the seat, the others stand",
    also: ["going back from a question not answered yet walks on to it again"],
    needle: "if (then !== undefined && left &&", with: "if (false && left &&" },
  { name: "a frame that does not read for a moment ends the walk between tabs", claim: "a frame that does not read for a moment in the middle of the way back does not end it",
    needle: "const moved = await until(p, (x) => { const st = stepOf(x); return st !== null && st.active !== cur.active; });", with: "const moved = await until(p, (x) => x === null || stepOf(x)?.active !== cur.active);" },
  { name: "the way back goes forward too", claim: "the way back moves only to an earlier answered question of the card on the pane, and presses nothing else",
    needle: "to < 0 || to >= step.active ||", with: "to < 0 ||" },
  { name: "the way back goes to a question without an answer", claim: "the way back moves only to an earlier answered question of the card on the pane, and presses nothing else",
    needle: "|| !step.done[to]) return { result: \"refused\"", with: ") return { result: \"refused\"" },
  { name: "the way back does not look at which card is on the pane", claim: "the way back moves only to an earlier answered question of the card on the pane, and presses nothing else",
    needle: "if (here0.sig !== step.sig) return { result: \"refused\", why: \"another question stands open\" };", with: "" },
  { name: "an earlier text stays in the row when a new text is typed", claim: "he goes back from the review to an answered question and chooses again: the new answer reaches the seat, the others stand",
    needle: "&& !(await clearRow(p, step))) return stop(", with: "&& false) return stop(" },
  { name: "the check mark stays in a label of an answered tab", claim: "an answered tab reads as the seat wrote it: no check mark in a label, the answer given back, the card the same",
    needle: "opts[at]!.label = opts[at]!.label.replace(mark, \"\"); ", with: "" },
  { name: "an answer on a tab answered before is called sent wherever Enter went", claim: "an answer to a tab answered before is told from one that went to another tab",
    needle: "if (left && (!left.done[step.active] || (left.active !== null && left.active !== step.active + 1))) return stop(", with: "if (left && !left.done[step.active]) return stop(" },
  { name: "a next tab taller than the pane is called a closed dialog", claim: "a good send whose next tab is taller than the pane is sent, with no stop",
    needle: "if (pane.asking && (await pane.asking())) return { result: \"sent\", answer: answerText(q, a) };", with: "" },
  { name: "a text ending in a backslash goes to the pane", claim: "a text that ends in a backslash is refused before any key on a tab where Enter ends it, and arrives on a multi tab",
    needle: "if (typeof text === \"string\" && !q.multiSelect && text.endsWith(String.fromCharCode(92))) return", with: "if (false) return" },
  { name: "a mark on the first line of a wrapped label stays in the label", claim: "a chosen option whose label wraps comes back marked, with no check mark in its text and the same card",
    needle: "const wrapMark = answeredSingle && k > 0 && FIRST_MARK.test(r.label);", with: "const wrapMark = false;" },
  { name: "whether he changed it is judged from how the pane draws it now", claim: "a text he did not touch stays in the row whatever the width did",
    needle: "answeredBefore && shown.has(a.text) && typeof v0.answered?.text === \"string\" && sameInRow(v0.answered.text, a.text)", with: "answeredBefore && v0.answered?.text === a.text" },
  { name: "the way back leaves the cursor off the row", claim: "a text one or two cells past the row comes back whole, and no Return sends it cut",
    needle: "if (st.kind === \"question\" && typeof st.answered?.text === \"string\" && v.cursor?.kind !== \"other\") await cursorTo(p, st, st.question!.options.length);", with: "" },
  { name: "a cut text is a changed text", claim: "a text one or two cells past the row comes back whole, and no Return sends it cut",
    needle: "return long.length - short.length <= 2 && short.every((c, i) => c === long[i]);", with: "return long.length === short.length && short.every((c, i) => c === long[i]);" },
  { name: "every wrap reads as a space", claim: "he changes one thing and no space he did not type goes with it",
    needle: "|| inWord ? t : ` ${t}`;", with: "? t : ` ${t}`;" },
  { name: "every full line breaks in a word", claim: "he changes one thing and no space he did not type goes with it",
    needle: "const inWord = full && cells(/\\S+$/.exec(prev)?.[0] ?? \"\") + cells(/^\\S+/.exec(t)?.[0] ?? \"\") > row;", with: "const inWord = full;" },
  { name: "a first line that ends in the mark is the mark on every tab", claim: "his own check mark in his text stays where the pane draws none",
    needle: "const answeredSingle = act !== null && !!empty.done[act] && numbered[0]?.checked === null;", with: "const answeredSingle = true;" },
  { name: "a tail over the Next row is no dialog", claim: "a text whose tail stands over the Next row is a dialog like any other",
    needle: "(?:Submit|Next)\\S{0,2}\\s*$/;", with: "(?:Submit|Next)\\s*$/;" },
  { name: "one frame that does not read stops the cursor", claim: "a frame that does not read for a moment, as after a turned phone, does not stop an answer",
    needle: "return (await until(p, (x) => x !== null, READABLE_MS)) ?? null;", with: "const f = await p.screen(); return f === null ? null : parseAskScreen(f);" },
  { name: "a title rule hides the dialog", claim: "a seat with a title rule under its dialog is still asked and answered",
    needle: "return l.length && TITLE_RULE.test(l[l.length - 1]!) ? l.slice(0, -1) : l;", with: "return l;" },
  { name: "a title as wide as the pane hides the dialog", claim: "a seat with a title rule under its dialog is still asked and answered",
    needle: "const TITLE_RULE = /^\\s*─{3,}(?:\\s.*\\s─+)?\\s*$|^.*\\s─\\s*$/;", with: "const TITLE_RULE = /^\\s*─{3,}(?:\\s.*\\s─+)?\\s*$/;" },
  { name: "the way back presses Shift+Tab", claim: "no walk ever presses Shift+Tab, the key that approves a drawn edit and moves a seat's mode",
    needle: "const BACK_KEY = \"Left\";", with: "const BACK_KEY = \"BTab\";" },
  { name: "the walk does not read before its key", claim: "the walk presses no key once the dialog has ended",
    needle: "if (!cur || !same(cur.headers)) return \"the dialog changed while moving between the questions\";\n    if (cur.active === to) return null;", with: "if (cur && cur.active === to) return null;\n    if (!cur) { await p.press(\"Left\"); return \"gone\"; }" },
  { name: "a text he left untouched is cleared and typed again", claim: "a wrapped text on a multi tab, sent untouched from the way back, arrives exactly as it was",
    needle: "const unchanged = a.text !== null && answeredBefore &&", with: "const unchanged = false && a.text !== null && answeredBefore &&" },
  { name: "a typed row with no mark is no answer", claim: "a wrapped sentence on a single tab comes back as an answer, and typing it again or changing it goes through",
    needle: "} else if (!PLACEHOLDER.test(otherText.trim()) && otherText.trim() !== \"\") {", with: "} else if (false) {" },
];
describe("each claim has a mutant that turns it red", () => {
  const dir = mkdtempSync(join(tmpdir(), "frage-mutant-"));
  test.each(MUTANTS.map((m, i) => [m.name, i] as const))("%s", async (_name, i) => {
    const m = MUTANTS[i]!;
    expect(SOURCE.includes(m.needle)).toBe(true);
    const file = join(dir, `frage-mutant-${i}.ts`);
    let src = SOURCE.replace(m.needle, m.with);
    for (const [n, w] of m.more ?? []) { expect(src.includes(n)).toBe(true); src = src.replace(n, w); }
    writeFileSync(file, src);
    const got = await claims((await import(file)) as Frage);
    for (const c of [m.claim, ...(m.also ?? [])]) {
      expect(Object.keys(got)).toContain(c);
      expect(got[c], `the mutant "${m.name}" left "${c}" green`).not.toBeNull();
    }
  });
  test("the claims all stay green on the real file after the mutants ran", async () => {
    rmSync(dir, { recursive: true, force: true });
    expect(Object.values(await claims(real)).filter((v) => v !== null)).toEqual([]);
  });
});
