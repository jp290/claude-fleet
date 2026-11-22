// The pure half of ACP-25: what a harness's rendered composer currently holds, read off one
// `tmux capture-pane -p -e` frame. Pure so the three measured frames (2026-08-22, claude 2.1.240,
// codex-cli 0.147.0, pi 0.84.0) can be pinned deterministically in the suite; server.ts wires it to
// the pane. The forms and their evidence are documented at Harness.composer in server.ts.
// A glyph form may add two measured facts of its TUI (agy 1.5.14, docs at server.ts#AGY_HARNESS): `ruled` — the glyph row is the
// first row inside the last two full-width rules, because the TUI paints the same glyph on a menu row below the composer; and
// `placeholder` — the hint the TUI paints in an EMPTY field in a colour, not dim, so the field holding only it counts as empty.
export type ComposerForm = { kind: "glyph"; re: RegExp; ruled?: boolean; placeholder?: RegExp } | { kind: "rules" };

// agy's composer (Google's Antigravity CLI), MEASURED 2026-11-22 (agy 1.5.14, 140×44, `capture-pane -p -e`, the frames pinned in
// server/composer-agy.test.ts): the glyph `>` and one blank, continuation rows indented two cells, the field closed by a rule. An
// empty field shows its mode's hint in grey (SGR 90, not dim: "Auto mode: …", "Plan mode: …", "Accept-edits mode: …", each
// "(shift+tab to cycle)"), or the bare glyph in the default mode and after a turn; the slash menu paints `> /add-dir` BELOW the
// field, so the field is the first row inside the last two rules. A draft of the person is any other text there. A paste shows
// whole, one row per line.
export const AGY_COMPOSER: ComposerForm = { kind: "glyph", re: /^>/, ruled: true,
  placeholder: /^(?:Auto|Plan|Accept-edits) mode: .* \(shift\+tab to cycle\)$/ };

const SGR_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
const RULE_RE = /^─{8,}$/;
// What a human sees as CONTENT on one raw line: SGR state is tracked, and text painted while the
// dim attribute (param 2 — `\e[2m`, `\e[1;2m`, also `\e[2m\e[39m…`) is on is dropped until a reset
// (0, 22 or bare `\e[m`). That is the measured placeholder/hint form in Claude ("Try …", "Press up
// to edit queued messages") and Codex ("Summarize recent commits"); typed or pasted text is never dim.
type Cell = { ch: string; dim: boolean; reverse: boolean; blankPart: boolean };
// every printed character of one raw row with the SGR state it was painted in
const cells = (raw: string): Cell[] => {
  const out: Cell[] = [];
  let dim = false;
  let reverse = false;
  let i = 0;
  const append = (part: string) => {
    const blankPart = /^\s*$/.test(part);
    for (const ch of part) out.push({ ch, dim, reverse, blankPart });
  };
  for (const m of raw.matchAll(/\x1b\[([0-9;?]*)([A-Za-z])/g)) {
    append(raw.slice(i, m.index));
    i = (m.index ?? 0) + m[0].length;
    if (m[2] !== "m") continue;
    // in order: tmux writes a reverse cell followed by a dim one as "\e[7mP\e[0;2mress" (reset, then dim), and the
    // arguments of an extended colour (38;5;n, 38;2;r;g;b) are no attributes
    const params = m[1] === "" ? ["0"] : m[1].split(";");
    for (let k = 0; k < params.length; k++) {
      const p = params[k];
      if (p === "38" || p === "48" || p === "58") { k += params[k + 1] === "5" ? 2 : params[k + 1] === "2" ? 4 : 0; continue; }
      if (p === "0" || p === "") { dim = false; reverse = false; }
      if (p === "2") dim = true;
      if (p === "22") dim = false;
      if (p === "7") reverse = true;
      if (p === "27") reverse = false;
    }
  }
  append(raw.slice(i));
  return out;
};
const shown = (c: Cell): boolean => !c.dim && !(c.reverse && c.blankPart);
const text = (row: readonly Cell[]): string => row.filter(shown).map((c) => c.ch).join("");
const rendered = (raw: string): string => text(cells(raw));
// A FIELD THAT SHOWS ONLY A HINT IS EMPTY (Mangel 73, measured 15.10. on Claude Code 2.1.300 in throwaway tmux panes and
// in Slot 2's replayed stream): Claude Code paints its placeholder ("Try …", "Press up to edit queued messages") word by
// word and jumps over the gaps, so the cells between the dim words stay plain blanks — the row read "     ". With the
// cursor on the hint its first letter is reverse and not dim (Claude Code's placeholder renderer: invert(t[0]) +
// dim(t.slice(1))). So a row whose dim cells hold text and whose shown cells are blanks, or that one reverse letter right
// before the dim text, holds nothing.
const content = (row: readonly Cell[]): string => {
  const hint = row.some((c) => c.dim && c.ch.trim() !== "");
  const onlyHint = row.every((c, k) => !shown(c) || c.ch.trim() === "" || (c.reverse && row[k + 1]?.dim === true));
  return hint && onlyHint ? "" : text(row);
};
// ACP-25's residue reader predates exact rollback and intentionally normalizes the prompt's NBSP.
// ACP-26 uses rendered() directly so an owner NBSP can never compare equal to Fleet's ordinary space.
const visible = (raw: string): string => rendered(raw).replace(/\u00a0/g, " ");

// The glyph row of a glyph form: the lowest row the glyph starts, or for a `ruled` form the first row inside the last two
// rules, and only if the glyph starts it. -1: no composer on this frame.
function glyphRow(form: ComposerForm & { kind: "glyph" }, plain: readonly string[]): number {
  if (form.ruled) {
    const rules: number[] = [];
    plain.forEach((l, i) => { if (RULE_RE.test(l.trim())) rules.push(i); });
    if (rules.length < 2) return -1;
    const [top, bottom] = rules.slice(-2);
    return top + 1 < bottom && form.re.test(plain[top + 1]) ? top + 1 : -1;
  }
  let i = plain.length - 1;
  while (i >= 0 && !form.re.test(plain[i])) i--;
  return i;
}
// a field whose one row holds exactly the form's placeholder holds nothing
const ohneHinweis = (form: ComposerForm, rows: string[]): string[] =>
  form.kind === "glyph" && form.placeholder && rows.length === 1 && form.placeholder.test(rows[0].trim()) ? [""] : rows;

// "" = the composer is on screen and empty · text = its residue · null = no composer on this frame.
export function composerResidue(form: ComposerForm, frame: string): string | null {
  const raw = frame.split("\n");
  const plain = raw.map((l) => l.replace(SGR_RE, ""));
  if (form.kind === "glyph") {
    const i = glyphRow(form, plain);
    if (i < 0) return null;
    return ohneHinweis(form, [visible(raw[i]).replace(form.re, "").trim()])[0];
  }
  const rules: number[] = [];
  plain.forEach((l, i) => { if (RULE_RE.test(l.trim())) rules.push(i); });
  if (rules.length < 2) return null;
  const [top, bottom] = rules.slice(-2);
  return raw.slice(top + 1, bottom).map(visible).join("\n").trim();
}

// THE WHOLE INPUT BUFFER, as rendered — composerResidue's question ("what does the composer still
// hold?") asked of EVERY visual row, not only the glyph row. Measured 2026-09-14 on codex-cli
// 0.153.4 in throwaway panes (docs/messungen/2026-09-14-inbox-nudge-composer-h1-diskriminator.md):
// the painted composer IS the input buffer — a repaint with no input keeps it, one appended byte
// lands behind the full payload — and the live "composer still holds 129 chars" was a 193-char
// buffer whose glyph row wraps at 129. composerResidue reports the first row only and cannot see a
// buffer whose first row is empty. This reader is lenient where composerRows is strict: rollback
// must refuse an unknown frame, a residue read must not turn one into "unobservable". The region is
// the glyph row plus every following two-space-indented row up to the first blank row or rule;
// rows are joined without a separator, so where the TUI swallowed one at a wrap the count is low by
// at most one per row boundary — never high.
// "" = the composer is on screen and empty · text = its contents · null = no composer on this frame.
export function composerBuffer(form: ComposerForm, frame: string): string | null {
  if (form.kind === "rules") return composerResidue(form, frame);
  const raw = frame.split("\n");
  const plain = raw.map((l) => l.replace(SGR_RE, ""));
  const i = glyphRow(form, plain);
  if (i < 0) return null;
  const rows = [visible(raw[i]).replace(form.re, "").trim()];
  for (let j = i + 1; j < raw.length; j++) {
    const t = plain[j].trim();
    if (t === "" || RULE_RE.test(t) || !plain[j].startsWith("  ")) break;
    rows.push(visible(raw[j]).trim());
  }
  return ohneHinweis(form, rows).join("").trim();
}

// The exact-region half of ACP-26. Unlike composerResidue, this reader does NOT trim content:
// rollback is allowed to compare Fleet's complete payload only, so an owner byte before or after
// it must remain visible as a difference. Measured on claude 2.1.240 and codex-cli 0.147.0, glyph
// composers reserve one cell after the glyph and two cells on each visual continuation row. Pi
// 0.84.0 has no glyph or continuation chrome; its complete input is between the last two rules.
// A glyph region ends at the first empty row (Codex's mention popup is below it) or a rule.
// null means this frame does not expose the declared composer at all.
export function composerRows(form: ComposerForm, frame: string): string[] | null {
  const raw = frame.split("\n");
  const plain = raw.map((l) => l.replace(SGR_RE, ""));
  if (form.kind === "rules") {
    const rules: number[] = [];
    plain.forEach((l, i) => { if (RULE_RE.test(l.trim())) rules.push(i); });
    if (rules.length < 2) return null;
    const [top, bottom] = rules.slice(-2);
    return raw.slice(top + 1, bottom).map(rendered);
  }

  const i = glyphRow(form, plain);
  if (i < 0) return null;
  // The measured glyph forms always own exactly one separator cell (Claude paints NBSP, Codex a
  // normal space). Refusing an unknown rendering is safer than guessing where owner content starts.
  // Glyph and separator are found among the cells, whatever their SGR: Claude Code 2.1.300 paints both dim while a
  // turn runs (measured 15.10.), 2.1.296 did not
  const row = cells(raw[i]);
  const glyph = [...(form.re.exec(plain[i])?.[0] ?? "")].length;
  const separator = row[glyph]?.ch;
  // agy paints an empty field as its bare glyph (capture-pane trims the blank after it): nothing after the glyph is no content
  if (!(separator === " " || separator === "\u00a0" || (separator === undefined && form.ruled))) return null;
  const rows = [content(row.slice(glyph + 1))];
  for (let j = i + 1; j < raw.length; j++) {
    const t = plain[j].trim();
    if (RULE_RE.test(t)) break;
    if (t === "") {
      // Codex places one blank row between the composer and its status / `$`-mention overlay. An
      // owner can also insert a blank input row. Treat the suffix as chrome only when EVERY
      // nonblank row has one of the two measured overlay forms or the measured model/effort/status
      // form; any other text below the blank makes the composer unobservable and forbids erase.
      const chrome = plain.slice(j + 1).map((line) => line.trim()).filter(Boolean);
      const known = (line: string): boolean => line === "no matches"
        || line === "Press enter to insert or esc to close"
        || /^\S+ (?:minimal|low|medium|high|xhigh|max|ultra) · \S/.test(line);
      if (chrome.every(known)) break;
      // A BLANK INPUT ROW between two paragraphs (Mangel 62, measured 14.10. on Claude Code 2.1.296: an owner message
      // of two paragraphs that Esc put back): every row up to the composer's bottom rule is a "  " continuation
      // row, at least one — the blank belongs to the input, not to the end of it
      if (paragraphBreak(plain, j)) { rows.push(""); continue; }
      return null;
    }
    const row = rendered(raw[j]);
    if (!row.startsWith("  ")) return null;
    rows.push(row.slice(2));
  }
  return ohneHinweis(form, rows);
}

function paragraphBreak(plain: readonly string[], blank: number): boolean {
  const below = plain.slice(blank + 1);
  const rule = below.findIndex((l) => RULE_RE.test(l.trim()));
  if (rule < 0) return false;
  const rows = below.slice(0, rule).filter((l) => l.trim() !== "");
  return rows.length > 0 && rows.every((l) => l.startsWith("  "));
}

// The TUI can omit exactly one payload separator (a space or a newline) where it lays one logical
// input across visual rows. Reconstruct against the KNOWN payload rather than joining heuristically:
// every displayed byte must occur in order, every omitted boundary must be a payload byte, and the
// walk must consume the whole payload. Appended, prepended, edited, placeholder or extra-whitespace
// content therefore fails. The erased count still comes from the original payload because those
// omitted separators remain characters in the TUI's input buffer.
export function composerHoldsExactly(rows: readonly string[], payload: string): boolean {
  if (payload.length === 0 || rows.length === 0) return false;
  const walk = (i: number, pos: number): boolean => {
    if (i === rows.length) return pos === payload.length;
    if (!payload.startsWith(rows[i], pos)) return false;
    const next = pos + rows[i].length;
    if (i === rows.length - 1) return next === payload.length;
    if (walk(i + 1, next)) return true;
    const separator = payload[next];
    return (separator === " " || separator === "\n") && walk(i + 1, next + 1);
  };
  return walk(0, 0);
}

export type DeliveryComposerResidue = {
  kind: "exact-payload" | "collapsed-paste";
  visibleChars: number;
};

// Claude Code folds a long paste into one placeholder, and the "+M lines" half is optional: a
// one-line payload (or a newer TUI) shows only "[Pasted text #27]" — measured live 2026-10-09 12:54
// on Slot 4, a 2437-char fleet-event that read "partial" and was never submitted.
export function composerCollapsedPaste(rows: readonly string[], header: string): string | null {
  if (!header) return null;
  const parts = rows.join("").match(/\[Pasted ?text ?#(\d+)(?: ?\+(\d+) ?lines)?\]$/);
  const label = parts ? `[Pasted text #${parts[1]}${parts[2] === undefined ? "" : ` +${parts[2]} lines`}]` : null;
  const display = label ? header + label : null;
  return display && composerHoldsExactly(rows, display) ? display : null;
}

// A placeholder hides the payload, so its frame proves arrival only when it HOLDS: exactly
// "<header>[Pasted text #N…]" (one placeholder, composerCollapsedPaste), unchanged across reads
// for COLLAPSED_PASTE_SETTLE_MS. A paste that arrives in pieces ("#27", then "#28" beside it) changes
// the frame inside that second and restarts the clock; any other frame stops it.
export const COLLAPSED_PASTE_SETTLE_MS = 1000;
export function composerSettledPaste(header: string, settleMs = COLLAPSED_PASTE_SETTLE_MS):
  (rows: readonly string[] | null, at: number) => boolean {
  let held: { display: string; since: number } | null = null;
  return (rows, at) => {
    const display = rows ? composerCollapsedPaste(rows, header) : null;
    if (!display) { held = null; return false; }
    if (held?.display !== display) held = { display, since: at };
    return at - held.since >= settleMs;
  };
}

export function composerDeliveryResidue(rows: readonly string[], payload: string,
  collapsedDisplay: string | null): DeliveryComposerResidue | null {
  const visibleChars = rows.reduce((n, row) => n + row.length, 0);
  if (composerHoldsExactly(rows, payload)) return { kind: "exact-payload", visibleChars };
  if (collapsedDisplay && composerHoldsExactly(rows, collapsedDisplay))
    return { kind: "collapsed-paste", visibleChars };
  return null;
}

// THE PRE-SUBMIT HALF, and it answers a different question than the two readers above: not "is this
// exactly Fleet's payload" (rollback, which must be exact because it erases) but "has the whole
// payload ARRIVED yet". Measured 2026-08-30 on event e1ff06ac9911f854e752d71a: the receiver pane
// submitted a turn that ended mid-sentence ("… x-fleet-self-token from"), because the pre-Enter
// wait only required the composer to be non-empty — a paste still streaming reads exactly like a
// finished one. Three answers, and the middle one is the whole point:
//   "complete"  every payload byte is rendered (a tail of pure whitespace is not evidence of a
//               missing byte: capture-pane trims trailing blanks off every row).
//   "partial"   what is on screen is a PROPER PREFIX of the payload — provably still arriving, so
//               Enter would submit a truncated turn. The only state that may block a submit.
//   "differs"   anything else — a collapsed-paste placeholder, owner bytes, a foreign rendering.
//               Completeness is then unprovable, never disproven, and the caller must fall back to
//               its existing post-Enter acceptance contract rather than invent either verdict.
export type ComposerArrival = "complete" | "partial" | "differs";
export function composerArrival(rows: readonly string[], payload: string): ComposerArrival {
  if (payload.length === 0 || rows.length === 0) return "differs";
  // same walk as composerHoldsExactly (one omitted separator per visual row boundary), but it
  // keeps the FURTHEST position all rows can reach instead of demanding the end. Memoized on
  // (row, position): without it the two-way branch is exponential in the row count.
  const seen = new Set<string>();
  let best = -1;
  const walk = (i: number, pos: number): void => {
    const key = `${i}:${pos}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (i === rows.length) { if (pos > best) best = pos; return; }
    if (!payload.startsWith(rows[i], pos)) return;
    const next = pos + rows[i].length;
    walk(i + 1, next);
    const separator = payload[next];
    if (separator === " " || separator === "\n") walk(i + 1, next + 1);
  };
  walk(0, 0);
  if (best < 0) return "differs";
  return payload.slice(best).trim() === "" ? "complete" : "partial";
}
