// A PAGE FOR THE PERSON (direction step 12): a seat writes content, never code; Fleet serves it at `/seite/<line>` behind the owner's login, and
// the person answers several questions on it and sends them once, as one mailbox message to the seat's line.
//
// THE PAGE BELONGS TO THE LINE (Slot.linie), not to one occupant: a successor on the line writes the same page, and the file outlives a restart
// because it lies in the state folder (`seiten/<line>.json`), never in fleet.json. What the person sent stays on the page file too, so the page shows
// what he already answered for the version he saw.
//
// THE CONTENT IS DATA. Every text is plain text and the page puts it in with textContent; a link is http(s) or a path on this Fleet. The loader is
// closed: an unknown field is a 400 with one sentence, so a writer learns the shape from the refusal. Pure apart from the two file helpers.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SEITE_SCHEMA = "fleet.seite/v1";
export const SEITE_LINIE_RE = /^[0-9a-f]{24}$/;
const ASK_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The address of a line's page on this Fleet. */
export const seitenAdresse = (linie: string): string => `/seite/${linie}`;

// the limits, named once: the door's refusals and docs/self-api.md read them from here
export const SEITE_GRENZEN = {
  bytes: 64_000, sections: 30, perSection: 20, choices: 6, title: 120, short: 500, text: 4000, label: 80, href: 2000, answer: 4000, kept: 20,
  date: 24, status: 40,
  // what of ONE answer message the seat's own text may take (page title, every section title, question and longest choice): the rest of the
  // mailbox's cap is his, so a page answered whole always fits and a refusal at his send can only be about his words
  seatInMessage: 4000,
} as const;

/** A link: http(s), a path on this Fleet, or a file of the line's own (`plan.md`, `viewer/`), which the page opens behind his login. */
export interface SeiteLink { readonly label: string; readonly href: string }
/** One choice: its label, the one sentence of what then happens, a detail, and whether it is the advice. */
export interface SeiteWahl { readonly label: string; readonly then?: string; readonly detail?: string; readonly recommended?: true }
/** HOW A QUESTION IS ANSWERED: one of its choices (`pick`), yes or no (`yesno`), his own words (`text`), or not at all (`none`, an item to read). */
export type SeiteArt = "pick" | "yesno" | "text" | "none";
export interface SeiteFrage {
  readonly id: string; readonly question: string; readonly detail?: string; readonly kind?: SeiteArt;
  readonly choices?: readonly SeiteWahl[];
  /** yesno: what then happens on yes and on no, and which of the two is the advice */
  readonly yes?: string; readonly no?: string; readonly recommended?: "yes" | "no";
  readonly placeholder?: string; readonly links?: readonly SeiteLink[];
}
/** A dated line: what came new, an idea, a decision. A bare string is a line without a date (round 1). */
export interface SeiteEintrag { readonly date?: string; readonly title?: string; readonly text: string }
/** A PROJECT CARD, the same fields on every card: its state as a mark, what it is for, where it stands, what came new, what is next, what is open. */
export interface SeiteProjekt {
  readonly name: string; readonly status: string; readonly for?: string; readonly state: string; readonly details?: string;
  readonly new?: readonly (string | SeiteEintrag)[]; readonly next?: string; readonly open?: string; readonly links?: readonly SeiteLink[];
}
export interface SeiteAbschnitt {
  readonly title: string; readonly state?: string; readonly new?: readonly (string | SeiteEintrag)[];
  readonly asks?: readonly SeiteFrage[]; readonly projects?: readonly SeiteProjekt[]; readonly items?: readonly SeiteEintrag[];
  readonly links?: readonly SeiteLink[];
}
export interface SeiteInhalt { readonly title: string; readonly note?: string; readonly sections: readonly SeiteAbschnitt[] }
/** One answer to one question: a choice of its labels, his own words, or both. */
export interface SeiteAntwortZeile { readonly ask: string; readonly choice?: string; readonly text?: string }
/** One answer as the page file keeps it: with the question's text as he read it (`q`), so a later version that asks the same still shows it answered. */
export interface SeiteGesendeteZeile extends SeiteAntwortZeile { readonly q?: string }
/** One send: what he answered, for which version, and the message it became. */
export interface SeiteGesendet { readonly rev: number; readonly at: number; readonly key: string; readonly message: string; readonly answers: readonly SeiteGesendeteZeile[] }
export interface Seite {
  readonly schema: typeof SEITE_SCHEMA; readonly linie: string; readonly rev: number; readonly at: number;
  /** who wrote this version: the occupant and how the person reads the seat */
  readonly von: { readonly slot: number; readonly openedAt: number; readonly name: string };
  readonly inhalt: SeiteInhalt; readonly gesendet: readonly SeiteGesendet[];
  /** the seat's last write that the door refused, while this version stays: the page names it above the content */
  readonly fehler?: { readonly at: number; readonly error: string };
}

type Ok<T> = { ok: true; value: T } | { ok: false; error: string };
const rec = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const fremd = (r: Record<string, unknown>, keys: readonly string[], wo: string): string | null => {
  const extra = Object.keys(r).filter((k) => !keys.includes(k));
  return extra.length ? `${wo} takes only ${keys.join(", ")} — not ${extra.join(", ")}` : null;
};
// eslint-disable-next-line no-control-regex
const STEUER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// A ONE-LINE FIELD (a title, a question, a choice, a link's label) carries no line break and no tab: these texts stand in the owner's message
// around his choices, and a break inside one would let a seat write a line in the shape of his answer under his name (Checker, 19.11.)
const UMBRUCH = /[\t\n\r\u2028\u2029]/;
function text(v: unknown, wo: string, max: number, pflicht: boolean, zeile = false): Ok<string | undefined> {
  if (v === undefined && !pflicht) return { ok: true, value: undefined };
  if (typeof v !== "string" || !v.trim()) return { ok: false, error: `${wo} must be a non-empty string` };
  if (v.length > max) return { ok: false, error: `${wo} has ${v.length} characters, at most ${max}` };
  if (STEUER.test(v)) return { ok: false, error: `${wo} carries a control character — plain text and line breaks only` };
  if (zeile && UMBRUCH.test(v)) return { ok: false, error: `${wo} is one line — no line break or tab` };
  return { ok: true, value: v.trim() };
}
// a file of the line's own, as the content names it: the rules of server/seiten-dateien.ts#dateiPfad, an optional trailing slash for a folder
const DATEI_LINK = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\/){0,7}[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\/?$/;
/** A link the page may carry: http or https, a path on this Fleet, or a file of the line's own. Never javascript:, data: or a protocol-relative `//host`. */
export function linkErlaubt(href: string): boolean {
  // no whitespace or control character anywhere: a browser drops a tab or a break inside a URL, and "/\t/host" became "//host" (Checker, 19.11.)
  if (/[\s\u0000-\u001f\u007f\\]/.test(href)) return false;
  if (DATEI_LINK.test(href) && href.length <= 300) return true;
  try {
    // a path stays on this Fleet: resolved against a stand-in origin it must keep that origin
    if (href.startsWith("/")) return new URL(href, "http://fleet.invalid").origin === "http://fleet.invalid";
    const u = new URL(href);
    return (u.protocol === "https:" || u.protocol === "http:") && !!u.hostname;
  } catch { return false; }
}
/** Whether a link names a file of the line's own rather than an address. Pure. */
export const istDateiLink = (href: string): boolean => DATEI_LINK.test(href);

const liste = (v: unknown, wo: string): Ok<unknown[] | undefined> => v === undefined ? { ok: true, value: undefined }
  : Array.isArray(v) && v.length <= SEITE_GRENZEN.perSection ? { ok: true, value: v } : { ok: false, error: `${wo} must be a list of at most ${SEITE_GRENZEN.perSection}` };
function linksAus(v: unknown, wo: string): Ok<SeiteLink[]> {
  const G = SEITE_GRENZEN;
  const l0 = liste(v, wo);
  if (!l0.ok) return l0;
  const links: SeiteLink[] = [];
  for (const [j, x] of (l0.value ?? []).entries()) {
    const lw = `${wo}[${j}]`;
    const l = rec(x);
    if (!l) return { ok: false, error: `${lw} must be an object: {label, href}` };
    const fl = fremd(l, ["label", "href"], lw);
    if (fl) return { ok: false, error: fl };
    const lb = text(l.label, `${lw}.label`, G.label, true, true);
    if (!lb.ok) return lb;
    if (typeof l.href !== "string" || l.href.length > G.href || !linkErlaubt(l.href))
      return { ok: false, error: `${lw}.href must be an http or https address, a path on this Fleet starting with /, or a file of this line (plan.md, viewer/)` };
    links.push({ label: lb.value!, href: l.href });
  }
  return { ok: true, value: links };
}
/** A dated line; a bare string is allowed where round 1 allowed it (`new`). */
function eintraegeAus(v: unknown, wo: string, nackt: boolean): Ok<(string | SeiteEintrag)[]> {
  const G = SEITE_GRENZEN;
  const l0 = liste(v, wo);
  if (!l0.ok) return l0;
  const out: (string | SeiteEintrag)[] = [];
  for (const [j, x] of (l0.value ?? []).entries()) {
    const ew = `${wo}[${j}]`;
    if (typeof x === "string" && nackt) {
      const t = text(x, ew, G.text, true);
      if (!t.ok) return t;
      out.push(t.value!);
      continue;
    }
    const e = rec(x);
    if (!e) return { ok: false, error: `${ew} must be an object: {date?, title?, text}${nackt ? ", or a string" : ""}` };
    const fe = fremd(e, ["date", "title", "text"], ew);
    if (fe) return { ok: false, error: fe };
    const d = text(e.date, `${ew}.date`, G.date, false, true);
    if (!d.ok) return d;
    const ti = text(e.title, `${ew}.title`, G.title, false, true);
    if (!ti.ok) return ti;
    const t = text(e.text, `${ew}.text`, G.text, true);
    if (!t.ok) return t;
    out.push({ ...(d.value ? { date: d.value } : {}), ...(ti.value ? { title: ti.value } : {}), text: t.value! });
  }
  return { ok: true, value: out };
}

const ARTEN: readonly SeiteArt[] = ["pick", "yesno", "text", "none"];
function frageAus(a0: unknown, aw: string, ids: Set<string>): Ok<SeiteFrage> {
  const G = SEITE_GRENZEN;
  const a = rec(a0);
  if (!a) return { ok: false, error: `${aw} must be an object: {id, question, kind?, detail?, choices?, yes?, no?, recommended?, placeholder?, links?}` };
  const fa = fremd(a, ["id", "question", "kind", "detail", "choices", "yes", "no", "recommended", "placeholder", "links"], aw);
  if (fa) return { ok: false, error: fa };
  if (typeof a.id !== "string" || !ASK_ID_RE.test(a.id)) return { ok: false, error: `${aw}.id must be 1 to 40 lowercase letters, digits or dashes` };
  if (ids.has(a.id)) return { ok: false, error: `${aw}.id „${a.id}“ is already used on this page — every question has its own id` };
  ids.add(a.id);
  if (a.kind !== undefined && !ARTEN.includes(a.kind as SeiteArt)) return { ok: false, error: `${aw}.kind is one of ${ARTEN.join(", ")}, or left out` };
  // without a kind it is what round 1 made of it: choices make a pick, none make his own words
  const kind: SeiteArt = (a.kind as SeiteArt | undefined) ?? (a.choices !== undefined ? "pick" : "text");
  const q = text(a.question, `${aw}.question`, G.short, true, true);
  if (!q.ok) return q;
  const d = text(a.detail, `${aw}.detail`, G.text, false);
  if (!d.ok) return d;
  const ph = text(a.placeholder, `${aw}.placeholder`, G.label, false, true);
  if (!ph.ok) return ph;
  if (ph.value && (kind === "none")) return { ok: false, error: `${aw}.placeholder belongs to a question he answers in words — kind ${kind} has no field` };
  const links = linksAus(a.links, `${aw}.links`);
  if (!links.ok) return links;
  const nur = (felder: string[], wofuer: string): string | null => {
    const da = felder.filter((k) => a[k] !== undefined);
    return da.length ? `${aw}.${da[0]} belongs to ${wofuer}, not to kind ${kind}` : null;
  };
  let choices: SeiteWahl[] | undefined;
  let yesno: { yes?: string; no?: string; recommended?: "yes" | "no" } = {};
  if (kind === "pick") {
    const n = nur(["yes", "no", "recommended"], "kind yesno");
    if (n) return { ok: false, error: n };
    if (!Array.isArray(a.choices) || a.choices.length < 2 || a.choices.length > G.choices)
      return { ok: false, error: `${aw}.choices must be a list of 2 to ${G.choices} choices, or left out for an answer in his own words` };
    choices = [];
    const labels = new Set<string>();
    for (const [k, c0] of a.choices.entries()) {
      const cw = `${aw}.choices[${k}]`;
      const c = rec(c0);
      if (!c) return { ok: false, error: `${cw} must be an object: {label, then?, detail?, recommended?}` };
      const fc = fremd(c, ["label", "then", "detail", "recommended"], cw);
      if (fc) return { ok: false, error: fc };
      const l = text(c.label, `${cw}.label`, G.label, true, true);
      if (!l.ok) return l;
      if (labels.has(l.value!)) return { ok: false, error: `${cw}.label „${l.value}“ stands twice in this question` };
      labels.add(l.value!);
      const th = text(c.then, `${cw}.then`, G.short, false, true);
      if (!th.ok) return th;
      const cd = text(c.detail, `${cw}.detail`, G.short, false);
      if (!cd.ok) return cd;
      if (c.recommended !== undefined && c.recommended !== true) return { ok: false, error: `${cw}.recommended is true or left out` };
      choices.push({ label: l.value!, ...(th.value ? { then: th.value } : {}), ...(cd.value ? { detail: cd.value } : {}), ...(c.recommended ? { recommended: true as const } : {}) });
    }
    if (choices.filter((c) => c.recommended).length > 1) return { ok: false, error: `${aw}.choices recommends more than one choice` };
  } else if (kind === "yesno") {
    const n = nur(["choices"], "kind pick");
    if (n) return { ok: false, error: n };
    const y = text(a.yes, `${aw}.yes`, G.short, false, true);
    if (!y.ok) return y;
    const no = text(a.no, `${aw}.no`, G.short, false, true);
    if (!no.ok) return no;
    if (a.recommended !== undefined && a.recommended !== "yes" && a.recommended !== "no") return { ok: false, error: `${aw}.recommended is "yes", "no" or left out` };
    yesno = { ...(y.value ? { yes: y.value } : {}), ...(no.value ? { no: no.value } : {}), ...(a.recommended ? { recommended: a.recommended as "yes" | "no" } : {}) };
  } else {
    const n = nur(["choices", "yes", "no", "recommended"], kind === "text" ? "a question with choices" : "a question he answers");
    if (n) return { ok: false, error: n };
  }
  return { ok: true, value: { id: a.id, question: q.value!, ...(a.kind !== undefined ? { kind } : {}), ...(d.value ? { detail: d.value } : {}),
    ...(choices ? { choices } : {}), ...yesno, ...(ph.value ? { placeholder: ph.value } : {}), ...(links.value.length ? { links: links.value } : {}) } };
}

function projektAus(p0: unknown, pw: string): Ok<SeiteProjekt> {
  const G = SEITE_GRENZEN;
  const p = rec(p0);
  if (!p) return { ok: false, error: `${pw} must be an object: {name, status, state, for?, details?, new?, next?, open?, links?}` };
  const fp = fremd(p, ["name", "status", "for", "state", "details", "new", "next", "open", "links"], pw);
  if (fp) return { ok: false, error: fp };
  const name = text(p.name, `${pw}.name`, G.title, true, true);
  if (!name.ok) return name;
  const status = text(p.status, `${pw}.status`, G.status, true, true);
  if (!status.ok) return status;
  const felder: Record<string, string> = {};
  for (const k of ["for", "state", "details", "next", "open"] as const) {
    const t = text(p[k], `${pw}.${k}`, G.text, k === "state");
    if (!t.ok) return t;
    if (t.value) felder[k] = t.value;
  }
  const neu = eintraegeAus(p.new, `${pw}.new`, true);
  if (!neu.ok) return neu;
  const links = linksAus(p.links, `${pw}.links`);
  if (!links.ok) return links;
  return { ok: true, value: { name: name.value!, status: status.value!, ...(felder.for ? { for: felder.for } : {}), state: felder.state!,
    ...(felder.details ? { details: felder.details } : {}), ...(neu.value.length ? { new: neu.value } : {}), ...(felder.next ? { next: felder.next } : {}),
    ...(felder.open ? { open: felder.open } : {}), ...(links.value.length ? { links: links.value } : {}) } };
}

/** THE CONTENT AS THE DOOR TAKES IT. Pure. */
export function inhaltDerTuer(body: unknown): Ok<SeiteInhalt> {
  const G = SEITE_GRENZEN;
  const r = rec(body);
  if (!r) return { ok: false, error: "the body must be an object: {title, note?, sections: [...]}" };
  const bytes = Buffer.byteLength(JSON.stringify(r));
  if (bytes > G.bytes) return { ok: false, error: `the page has ${bytes} bytes, at most ${G.bytes}` };
  const f0 = fremd(r, ["title", "note", "sections"], "the page");
  if (f0) return { ok: false, error: f0 };
  const title = text(r.title, "title", G.title, true, true);
  if (!title.ok) return title;
  const note = text(r.note, "note", G.short, false);
  if (!note.ok) return note;
  if (!Array.isArray(r.sections) || !r.sections.length || r.sections.length > G.sections)
    return { ok: false, error: `sections must be a list of 1 to ${G.sections} sections` };
  const ids = new Set<string>();
  const sections: SeiteAbschnitt[] = [];
  for (const [i, raw] of r.sections.entries()) {
    const wo = `sections[${i}]`;
    const s = rec(raw);
    if (!s) return { ok: false, error: `${wo} must be an object: {title, state?, new?, asks?, projects?, items?, links?}` };
    const f = fremd(s, ["title", "state", "new", "asks", "projects", "items", "links"], wo);
    if (f) return { ok: false, error: f };
    const st = text(s.title, `${wo}.title`, G.title, true, true);
    if (!st.ok) return st;
    const state = text(s.state, `${wo}.state`, G.text, false);
    if (!state.ok) return state;
    const neu = eintraegeAus(s.new, `${wo}.new`, true);
    if (!neu.ok) return neu;
    const items = eintraegeAus(s.items, `${wo}.items`, false);
    if (!items.ok) return items;
    const asksL = liste(s.asks, `${wo}.asks`), projL = liste(s.projects, `${wo}.projects`);
    if (!asksL.ok) return asksL;
    if (!projL.ok) return projL;
    const asks: SeiteFrage[] = [];
    for (const [j, a0] of (asksL.value ?? []).entries()) {
      const a = frageAus(a0, `${wo}.asks[${j}]`, ids);
      if (!a.ok) return a;
      asks.push(a.value);
    }
    const projects: SeiteProjekt[] = [];
    for (const [j, p0] of (projL.value ?? []).entries()) {
      const p = projektAus(p0, `${wo}.projects[${j}]`);
      if (!p.ok) return p;
      projects.push(p.value);
    }
    const links = linksAus(s.links, `${wo}.links`);
    if (!links.ok) return links;
    sections.push({ title: st.value!, ...(state.value ? { state: state.value } : {}), ...(neu.value.length ? { new: neu.value } : {}),
      ...(asks.length ? { asks } : {}), ...(projects.length ? { projects } : {}), ...(items.value.length ? { items: items.value as SeiteEintrag[] } : {}),
      ...(links.value.length ? { links: links.value } : {}) });
  }
  const inhalt: SeiteInhalt = { title: title.value!, ...(note.value ? { note: note.value } : {}), sections };
  const last = sitzImText(inhalt);
  if (last > G.seatInMessage)
    return { ok: false, error: `the questions' own text makes ${last} characters in his answer message, at most ${G.seatInMessage} — shorten titles and questions or split the page, so that he can answer all of it in one send` };
  return { ok: true, value: inhalt };
}

/** The kind of a question, as round 1 read it when none is named. Pure. */
export const artDer = (f: SeiteFrage): SeiteArt => f.kind ?? (f.choices ? "pick" : "text");
/** THE CHOICES HE HAS: a pick's own, Yes and No for yesno (with their consequence and the advice), none for words or an item to read. Pure. */
export function wahlenDer(f: SeiteFrage): readonly SeiteWahl[] {
  const art = artDer(f);
  if (art === "pick") return f.choices ?? [];
  if (art !== "yesno") return [];
  return [{ label: "Yes", ...(f.yes ? { then: f.yes } : {}), ...(f.recommended === "yes" ? { recommended: true as const } : {}) },
    { label: "No", ...(f.no ? { then: f.no } : {}), ...(f.recommended === "no" ? { recommended: true as const } : {}) }];
}
// his choice's line in the message: the label, and what then happens as the seat wrote it
const wahlZeile = (w: SeiteWahl): string => `→ ${w.label}${w.then ? ` — ${w.then}` : ""}`;

/** What of a message answering every question the seat's own text takes: the header line, and per question its section, question and longest
 *  choice. antwortText writes exactly these lines; his words come on top. Pure. */
export function sitzImText(inhalt: SeiteInhalt): number {
  const voll: SeiteAntwortZeile[] = [];
  const seite = { schema: SEITE_SCHEMA, linie: "", rev: 999_999, at: 0, von: { slot: 0, openedAt: 0, name: "" }, inhalt, gesendet: [] } as Seite;
  for (const { frage } of fragenDer(inhalt)) {
    const laengste = wahlenDer(frage).reduce<SeiteWahl | undefined>((m, c) => !m || wahlZeile(c).length > wahlZeile(m).length ? c : m, undefined);
    voll.push({ ask: frage.id, ...(laengste ? { choice: laengste.label } : {}) });
  }
  return antwortText(seite, voll).length;
}

/** Every question of a page he can answer, with the section it stands in; an item to read (`none`) is no question. Pure. */
export const fragenDer = (inhalt: SeiteInhalt): { frage: SeiteFrage; abschnitt: string }[] =>
  inhalt.sections.flatMap((s) => (s.asks ?? []).filter((frage) => artDer(frage) !== "none").map((frage) => ({ frage, abschnitt: s.title })));

/** THE ANSWER AS THE DOOR TAKES IT, held against the version he saw. Pure. */
export function antwortDerTuer(body: unknown, seite: Seite): Ok<{ key: string; answers: SeiteAntwortZeile[] }> & { refusal?: "page-changed" } {
  const r = rec(body);
  if (!r) return { ok: false, error: "the body must be an object: {rev, idempotencyKey, answers: [...]}" };
  const f = fremd(r, ["rev", "idempotencyKey", "answers"], "the answer");
  if (f) return { ok: false, error: f };
  if (typeof r.idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(r.idempotencyKey))
    return { ok: false, error: "idempotencyKey must be 8 to 80 letters, digits, dashes or underscores, one per send" };
  if (r.rev !== seite.rev) return { ok: false, refusal: "page-changed", error: `the page changed since you opened it (version ${seite.rev}, you saw ${String(r.rev)}) — nothing was sent; reload, your words stay` };
  if (!Array.isArray(r.answers) || !r.answers.length) return { ok: false, error: "answers must name at least one question" };
  const fragen = new Map(fragenDer(seite.inhalt).map((x) => [x.frage.id, x.frage]));
  const gesehen = new Set<string>();
  const answers: SeiteAntwortZeile[] = [];
  for (const [i, a0] of r.answers.entries()) {
    const wo = `answers[${i}]`;
    const a = rec(a0);
    if (!a) return { ok: false, error: `${wo} must be an object: {ask, choice?, text?}` };
    const fa = fremd(a, ["ask", "choice", "text"], wo);
    if (fa) return { ok: false, error: fa };
    const frage = typeof a.ask === "string" ? fragen.get(a.ask) : undefined;
    if (!frage) return { ok: false, error: `${wo}.ask names no question on this page` };
    if (gesehen.has(frage.id)) return { ok: false, error: `${wo}.ask „${frage.id}“ is answered twice` };
    gesehen.add(frage.id);
    if (a.choice !== undefined && (typeof a.choice !== "string" || !wahlenDer(frage).some((c) => c.label === a.choice)))
      return { ok: false, error: `${wo}.choice is not one of the choices of „${frage.question}“` };
    if (a.text !== undefined && (typeof a.text !== "string" || a.text.length > SEITE_GRENZEN.answer || STEUER.test(a.text)))
      return { ok: false, error: `${wo}.text must be plain text of at most ${SEITE_GRENZEN.answer} characters` };
    const t = typeof a.text === "string" ? a.text.trim() : "";
    if (a.choice === undefined && !t) return { ok: false, error: `${wo} carries neither a choice nor words` };
    answers.push({ ask: frage.id, ...(a.choice !== undefined ? { choice: a.choice as string } : {}), ...(t ? { text: t } : {}) });
  }
  return { ok: true, value: { key: r.idempotencyKey, answers } };
}

/** THE MESSAGE HIS ANSWER BECOMES: the page and version, then per question its section and question, his choice with what then happens, and his
 *  words as he wrote them. Pure. */
export function antwortText(seite: Seite, answers: readonly SeiteAntwortZeile[]): string {
  const alle = fragenDer(seite.inhalt);
  const nach = new Map(alle.map((x) => [x.frage.id, x]));
  const teile = answers.map((a) => {
    const x = nach.get(a.ask)!;
    const w = a.choice !== undefined ? wahlenDer(x.frage).find((c) => c.label === a.choice) : undefined;
    return [`${x.abschnitt} — ${x.frage.question}`, ...(w ? [wahlZeile(w)] : a.choice ? [`→ ${a.choice}`] : []), ...(a.text ? [a.text] : [])].join("\n");
  });
  return [`Answers from your page „${seite.inhalt.title}“ (version ${seite.rev}, ${answers.length} of ${alle.length} questions):`, ...teile].join("\n\n");
}

// --- the file, one per line, in the state folder -----------------------------------------------------------------------------------------------
const ordner = (stateDir: string): string => join(stateDir, "seiten");
const datei = (stateDir: string, linie: string): string => join(ordner(stateDir), `${linie}.json`);

function seiteAus(v: unknown, linie: string): Seite | null {
  const r = rec(v);
  const von = rec(r?.von);
  if (!r || r.schema !== SEITE_SCHEMA || r.linie !== linie || !Number.isInteger(r.rev) || (r.rev as number) < 1 || typeof r.at !== "number"
    || !von || !Number.isInteger(von.slot) || typeof von.openedAt !== "number" || typeof von.name !== "string" || !Array.isArray(r.gesendet)) return null;
  const inhalt = inhaltDerTuer(r.inhalt);
  if (!inhalt.ok) return null;
  const f = rec(r.fehler);
  const fehler = f && typeof f.at === "number" && typeof f.error === "string" ? { fehler: { at: f.at, error: f.error } } : {};
  return { schema: SEITE_SCHEMA, linie, rev: r.rev as number, at: r.at, von: { slot: von.slot as number, openedAt: von.openedAt, name: von.name },
    inhalt: inhalt.value, ...fehler, gesendet: (r.gesendet as SeiteGesendet[]).filter((g) => rec(g) && Number.isInteger(g.rev) && typeof g.key === "string"
      && typeof g.message === "string" && Array.isArray(g.answers)) };
}
/** The page of a line, or null when it has none (or its file is unreadable: a broken file is no page, and the next write replaces it). */
export function liesSeite(stateDir: string, linie: string): Seite | null {
  if (!SEITE_LINIE_RE.test(linie)) return null;
  try { return seiteAus(JSON.parse(readFileSync(datei(stateDir, linie), "utf8")), linie); } catch { return null; }
}
/** The lines that have a page, read once at boot. */
export function seitenLinien(stateDir: string): Set<string> {
  try {
    return new Set(readdirSync(ordner(stateDir)).flatMap((n) => {
      const m = /^([0-9a-f]{24})\.json$/.exec(n);
      return m ? [m[1]!] : [];
    }));
  } catch { return new Set(); }
}
export function schreibeSeite(stateDir: string, seite: Seite): void {
  mkdirSync(ordner(stateDir), { recursive: true, mode: 0o700 });
  const ziel = datei(stateDir, seite.linie);
  const tmp = `${ziel}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(seite, null, 1)}\n`, { mode: 0o600 });
  renameSync(tmp, ziel);
}
export function loescheSeite(stateDir: string, linie: string): boolean {
  if (!SEITE_LINIE_RE.test(linie)) return false;
  try { rmSync(datei(stateDir, linie)); return true; } catch { return false; }
}

/** A new version from the door: same content keeps its version (nothing to answer anew), other content counts one up. Pure. */
export function neueFassung(alt: Seite | null, linie: string, inhalt: SeiteInhalt, von: Seite["von"], at: number): { seite: Seite; neu: boolean; schreiben: boolean } {
  // the same content again keeps its version; a refused write before it is over now, so its note goes
  if (alt && JSON.stringify(alt.inhalt) === JSON.stringify(inhalt)) {
    if (!alt.fehler) return { seite: alt, neu: false, schreiben: false };
    const { fehler: _weg, ...ohne } = alt;
    return { seite: ohne, neu: false, schreiben: true };
  }
  return { seite: { schema: SEITE_SCHEMA, linie, rev: (alt?.rev ?? 0) + 1, at, von, inhalt, gesendet: alt?.gesendet ?? [] }, neu: true, schreiben: true };
}
/** The page as it stands, with the seat's refused write named: the last good version stays and shows. Pure. */
export const mitFehler = (seite: Seite, error: string, at: number): Seite => ({ ...seite, fehler: { at, error } });
/** The page with one more send, the oldest beyond the cap dropped; each answer keeps the question's text as he read it. Pure. */
export const mitGesendet = (seite: Seite, g: SeiteGesendet): Seite => {
  const frage = new Map(fragenDer(seite.inhalt).map((x) => [x.frage.id, x.frage.question]));
  const answers = g.answers.map((a) => frage.has(a.ask) ? { ...a, q: frage.get(a.ask)! } : a);
  return { ...seite, gesendet: [...seite.gesendet, { ...g, answers }].slice(-SEITE_GRENZEN.kept) };
};

/** WHETHER A RESEND IS THE SAME SEND: the answers he sends under a key he used before, held against what that key sent. A changed answer under an
 *  old key is a new send, never the old message again (renderer defect 2, 25.11.: the client said „sent" with his new choice while the seat got
 *  the old one). Pure. */
export function selbeSendung(alt: readonly SeiteAntwortZeile[], roh: unknown): boolean {
  if (!Array.isArray(roh) || roh.length !== alt.length) return false;
  const norm = (a: { ask?: unknown; choice?: unknown; text?: unknown }) =>
    JSON.stringify([a.ask, a.choice ?? null, typeof a.text === "string" && a.text.trim() ? a.text.trim() : null]);
  const vorher = new Set(alt.map(norm));
  return roh.every((x) => !!rec(x) && vorher.has(norm(x as Record<string, unknown>)));
}

/** WHAT THE PERSON'S PAGE READS: the content (a yesno question with its two choices spelled out, so the page draws every choice alike), per question
 *  what he already sent, and the seat's last refused write.
 *  AN ANSWER HOLDS ACROSS VERSIONS while the seat asks the same: same id, same question text, and his choice still one of its choices. A seat that
 *  changes only a state line no longer reopens what he answered (renderer defect 1, 25.11.); a seat that rewords the question asks anew. A send
 *  from before the question's text was kept counts for its own version only. The newest send of a question wins. Pure. */
export function seitenAnsicht(seite: Seite, sitz: { name: string; live: boolean }): Record<string, unknown> {
  const beantwortet: Record<string, { at: number; choice?: string; text?: string }> = {};
  const jetzt = new Map(fragenDer(seite.inhalt).map((x) => [x.frage.id, x.frage]));
  for (const g of seite.gesendet) for (const a of g.answers) {
    const f = jetzt.get(a.ask);
    if (!f) continue;
    const gilt = g.rev === seite.rev || (a.q === f.question && (a.choice === undefined || wahlenDer(f).some((c) => c.label === a.choice)));
    if (gilt) beantwortet[a.ask] = { at: g.at, ...(a.choice ? { choice: a.choice } : {}), ...(a.text ? { text: a.text } : {}) };
  }
  const page: SeiteInhalt = { ...seite.inhalt, sections: seite.inhalt.sections.map((s) => s.asks
    ? { ...s, asks: s.asks.map((f) => ({ ...f, kind: artDer(f), ...(artDer(f) === "yesno" ? { choices: wahlenDer(f) } : {}) })) } : s) };
  return { address: seitenAdresse(seite.linie), rev: seite.rev, at: seite.at, seat: sitz, page, sent: beantwortet,
    ...(seite.fehler ? { refused: seite.fehler } : {}) };
}
