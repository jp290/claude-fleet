// A PAGE FOR THE PERSON, its client (server/seiten.ts; built to public/seite.js, package.json#scripts.build). public/seite.html is the shell and
// carries no content: this reads /api/seiten/<line> behind the owner's login and sends his answers to all questions in one POST. Every text a
// seat wrote goes in through textContent or the shared renderer (src/md.ts), never as markup. Nothing loads from outside.
//
// Two views share the shell: the page at /seite/<line>, and a sheet of the line at /seite/<line>/blatt/<path>.md, whose Markdown is read from the
// line's files behind the same login (server/seiten-dateien.ts) and drawn with tables. A file of the line that is no sheet opens in its own tab.
import type { SeiteAbschnitt, SeiteEintrag, SeiteInhalt, SeiteLink, SeiteProjekt, SeiteWahl } from "../server/seiten";
import { mdInline, mdInto } from "./md";

type Art = "pick" | "yesno" | "text" | "none";
type Frage = NonNullable<SeiteAbschnitt["asks"]>[number] & { kind: Art };
/** what GET /api/seiten/<line> answers (server/seiten.ts#seitenAnsicht): every question carries its kind, a yesno its two choices */
interface Ansicht {
  readonly rev: number; readonly at: number; readonly seat: { readonly name: string; readonly live: boolean };
  readonly page: SeiteInhalt; readonly sent: Record<string, { at: number; choice?: string; text?: string }>;
  readonly refused?: { readonly at: number; readonly error: string };
}
interface Entwurf { choice?: string; text?: string }

(() => {
  const teile = location.pathname.split("/");
  const linie = teile[2] || "";
  const blatt = teile[3] === "blatt" ? teile.slice(4).join("/") : null;
  const api = `/api/seiten/${linie}`;
  const draftKey = `fleet.seite.${linie}`;
  const page = document.getElementById("page") as HTMLElement, bar = document.getElementById("bar") as HTMLElement;
  const say = document.getElementById("say") as HTMLElement, sendBtn = document.getElementById("send") as HTMLButtonElement;
  let view: Ansicht | null = null;            // what the server answered
  let drafts: Record<string, Entwurf> = {};   // ask id -> {choice?, text?}: his unsent answers, kept on this device
  const again = new Set<string>();            // sent questions he opened to answer anew
  let sendKey: string | null = null;          // one key per send; a retry of the same send reuses it
  let sending = false;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e;
  };
  // a text a seat wrote: paragraphs at blank lines, each a line of prose with bold, links and bare addresses (src/md.ts#mdInline)
  const paras = (cls: string, text: string) => {
    const d = el("div", cls);
    for (const p of String(text).split(/\n\s*\n/)) { const e = el("p"); mdInline(e, p); d.append(e); }
    return d;
  };
  const prose = (tag: "span" | "p" | "div", cls: string, text: string) => { const e = el(tag, cls); mdInline(e, text); return e; };
  // today a time, another day its date and time, in the phone's own way of writing them
  const time = (ms: number) => { const d = new Date(ms), today = d.toDateString() === new Date().toDateString();
    return d.toLocaleString([], today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const loadDrafts = () => { try { drafts = JSON.parse(localStorage.getItem(draftKey) || "{}") || {}; } catch { drafts = {}; } };
  const saveDrafts = () => { try { localStorage.setItem(draftKey, JSON.stringify(drafts)); } catch { /* private mode: drafts live in this tab only */ } };
  const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

  // A LINK: an address as it stands, or a file of the line's own — a sheet opens in this frame, anything else behind the login's redirect
  const istDatei = (href: string) => !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("/");
  const ziel = (href: string) => !istDatei(href) ? href
    : href.endsWith(".md") ? `/seite/${linie}/blatt/${href}` : `/seite/${linie}/datei/${href}`;
  function linkRow(links: readonly SeiteLink[]) {
    const ls = el("div", "links");
    for (const l of links) { const a = el("a", "", l.label); a.href = ziel(l.href); a.target = "_blank"; a.rel = "noopener noreferrer"; ls.append(a); }
    return ls;
  }
  // a dated line (new, an idea, a decision); a bare string is a line without a date
  function eintraege(cls: string, list: readonly (string | SeiteEintrag)[]) {
    const ul = el("ul", cls);
    for (const n of list) {
      const e = typeof n === "string" ? { text: n } as SeiteEintrag : n;
      const li = el("li");
      if (e.date) li.append(el("span", "date", e.date));
      if (e.title) li.append(el("b", "et", e.title));
      li.append(prose("span", "etext", e.text));
      ul.append(li);
    }
    return ul;
  }

  function message(text: string, link?: { label: string; href: string }) {
    bar.hidden = true;
    page.replaceChildren();
    const d = el("p", "empty", text);
    if (link) { d.append(" "); const a = el("a", "", link.label); a.href = link.href; d.append(a); }
    page.append(d);
    document.title = "Fleet";
  }

  const alleFragen = (): Frage[] => view ? view.page.sections.flatMap((s) => (s.asks || []) as Frage[]) : [];
  const asks = (): Frage[] => alleFragen().filter((a) => a.kind !== "none");
  const isOpen = (id: string) => !view!.sent[id] || again.has(id);
  const filled = (id: string) => { const d = drafts[id]; return !!d && (!!d.choice || !!(d.text && d.text.trim())); };
  const ready = () => asks().filter((a) => isOpen(a.id) && filled(a.id));

  function paintBar(text?: string, kind?: string) {
    const open = asks().filter((a) => isOpen(a.id));
    bar.hidden = !open.length && !text;
    const n = ready().length;
    sendBtn.disabled = sending || n === 0;
    sendBtn.hidden = !open.length;
    sendBtn.textContent = n > 1 ? `Send ${n} answers` : "Send";
    say.className = `say${kind ? ` ${kind}` : ""}`;
    say.textContent = text || (open.length ? `${n} of ${open.length} answered` : "");
  }

  function paintChoice(a: Frage, c: SeiteWahl, list: HTMLElement, d: Entwurf) {
    const b = el("button", "choice");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(d.choice === c.label));
    const t = el("span");
    t.append(el("span", "cl", c.label));
    if (c.recommended) t.append(" ", el("span", "rec", "recommended")); // the space is where the line may break (WebKit breaks nowhere else before it)
    if (c.then) t.append(prose("span", "then", c.then));
    if (c.detail) t.append(prose("span", "cd", c.detail));
    b.append(el("span", "dot"), t);
    b.onclick = () => {
      const cur = drafts[a.id] || {};
      drafts[a.id] = { ...cur, choice: cur.choice === c.label ? undefined : c.label };
      saveDrafts();
      for (const x of list.children) x.setAttribute("aria-checked", String(x === b && drafts[a.id].choice === c.label));
      paintBar();
    };
    return b;
  }

  function paintAsk(a: Frage, first: boolean) {
    const box = el("div", `ask${first ? " first" : ""}${a.kind === "none" ? " info" : ""}`);
    box.append(el("p", "q", a.question));
    if (a.detail) box.append(paras("detail", a.detail));
    if (a.links) box.append(linkRow(a.links));
    if (a.kind === "none") return box;
    const sent = view!.sent[a.id];
    if (sent && !again.has(a.id)) {
      const row = el("div", "sent");
      const s = el("span");
      s.append(el("b", "", `Sent ${time(sent.at)}`), sent.choice ? ` · ${sent.choice}` : "", sent.text ? ` · ${sent.text}` : "");
      const b = el("button", "again", "Answer again");
      b.type = "button";
      b.onclick = () => { again.add(a.id); paint(); };
      row.append(s, b);
      box.append(row);
      return box;
    }
    const d = drafts[a.id] || {};
    if (a.choices && (a.kind === "pick" || a.kind === "yesno")) {
      const list = el("div", a.kind === "yesno" ? "choices two" : "choices");
      list.setAttribute("role", "radiogroup");
      list.setAttribute("aria-label", a.question);
      for (const c of a.choices) list.append(paintChoice(a, c, list, d));
      box.append(list);
    }
    const ta = el("textarea");
    const words = a.kind !== "text";
    ta.rows = words ? 1 : 3;
    ta.maxLength = 4000;
    ta.placeholder = a.placeholder ?? (words ? "Your words (optional)" : "Your answer");
    ta.setAttribute("aria-label", words ? `Your words on: ${a.question}` : `Your answer to: ${a.question}`);
    ta.value = d.text || "";
    ta.oninput = () => { drafts[a.id] = { ...(drafts[a.id] || {}), text: ta.value }; saveDrafts(); paintBar(); };
    box.append(ta);
    return box;
  }

  // A PROJECT CARD: the same fields in the same order on every card
  const MARKE: Record<string, string> = { runs: "runs", running: "runs", waits: "waits", "waits for you": "waits", waiting: "waits", rests: "rests", resting: "rests" };
  function paintProject(p: SeiteProjekt) {
    const card = el("div", "project");
    const head = el("div", "phead");
    head.append(el("h3", "", p.name), el("span", `status ${MARKE[p.status.toLowerCase()] ?? "other"}`, p.status));
    card.append(head);
    if (p.for) card.append(paras("for", p.for));
    card.append(paras("pstate", p.state));
    if (p.details) card.append(paras("details", p.details));
    if (p.new) { card.append(el("div", "label", "New")); card.append(eintraege("new", p.new)); }
    if (p.next) { card.append(el("div", "label", "Next")); card.append(paras("next", p.next)); }
    if (p.open) { card.append(el("div", "label", "Open")); card.append(paras("open", p.open)); }
    if (p.links) card.append(linkRow(p.links));
    return card;
  }

  function paint() {
    const v = view!;
    document.title = v.page.title;
    page.replaceChildren();
    page.append(el("h1", "", v.page.title));
    const meta = el("div", "meta", `${v.seat.name} · updated ${time(v.at)} · version ${v.rev}`);
    if (!v.seat.live) meta.append(" · ", el("span", "off", "not running"));
    page.append(meta);
    // BROKEN CONTENT NEVER BLANKS THE PAGE: the version before it stands, and this says what the seat's last change got wrong
    if (v.refused) {
      const r = el("div", "refused");
      r.append(el("b", "", `The seat's change at ${time(v.refused.at)} was not taken. `), el("span", "", `This is the version before it. Fleet said: ${v.refused.error}`));
      page.append(r);
    }
    if (v.page.note) page.append(paras("note", v.page.note));
    const open = asks().filter((a) => !v.sent[a.id]).length;
    if (open) { const w = el("p", "waits"); w.append(el("b", "", `${open} ${open === 1 ? "question waits" : "questions wait"} for you`)); page.append(w); }
    for (const s of v.page.sections) {
      const sec = el("section");
      sec.append(el("h2", "", s.title));
      if (s.state) sec.append(paras("state", s.state));
      if (s.new) { sec.append(el("div", "label", "New")); sec.append(eintraege("new", s.new)); }
      if (s.asks) { for (const [i, a] of (s.asks as Frage[]).entries()) sec.append(paintAsk(a, i === 0 && !s.state && !s.new)); }
      if (s.projects) for (const p of s.projects) sec.append(paintProject(p));
      if (s.items) sec.append(eintraege("items", s.items));
      if (s.links) sec.append(linkRow(s.links));
      page.append(sec);
    }
    paintBar();
  }

  async function load() {
    let r: Response;
    try { r = await fetch(api, { headers: { accept: "application/json" }, cache: "no-store" }); }
    catch { return view ? paintBar("Fleet can't be reached right now — this is what you last saw.", "err") : message("Fleet can't be reached right now."); }
    if (r.status === 401) return message("Log in to Fleet on this device first.", { label: "Open Fleet", href: "/" });
    if (r.status === 404) return message("There is no page at this address.");
    if (!r.ok) return view ? paintBar("This page can't be read right now — this is what you last saw.", "err") : message("This page can't be read right now.");
    view = await r.json() as Ansicht;
    // a draft for a question that no longer stands goes
    const ids = new Set(asks().map((a) => a.id));
    for (const id of Object.keys(drafts)) if (!ids.has(id)) delete drafts[id];
    saveDrafts();
    paint();
  }

  sendBtn.onclick = async () => {
    const list = ready();
    if (!list.length || sending) return;
    sending = true;
    sendKey = sendKey || newKey();
    paintBar("Sending…");
    const answers = list.map((a) => {
      const d = drafts[a.id];
      return { ask: a.id, ...(d.choice ? { choice: d.choice } : {}), ...(d.text && d.text.trim() ? { text: d.text } : {}) };
    });
    let r: Response, body: { refusal?: string; error?: string } = {};
    try {
      r = await fetch(`${api}/antwort`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ rev: view!.rev, idempotencyKey: sendKey, answers }) });
      body = await r.json().catch(() => ({}));
    } catch { sending = false; return paintBar("Not sent — Fleet can't be reached. Your words stay; send again.", "err"); }
    sending = false;
    if (!r.ok) {
      if (r.status === 409 && body.refusal === "page-changed") { sendKey = null; await load(); return paintBar("The page changed since you opened it. Your words stay — check and send again.", "err"); }
      if (r.status === 401) return paintBar("Not sent — log in to Fleet on this device first.", "err");
      return paintBar(`Not sent — ${body.error || `error ${r.status}`}`, "err");
    }
    for (const a of list) { delete drafts[a.id]; again.delete(a.id); }
    saveDrafts();
    sendKey = null;
    await load();
    paintBar(`Sent ${answers.length === 1 ? "1 answer" : `${answers.length} answers`} to ${view!.seat.name}.`, "ok");
  };

  // A SHEET of the line: its Markdown, read behind the login, drawn with the shared renderer; the way back to the page above it
  async function loadSheet(pfad: string) {
    bar.hidden = true;
    let r: Response;
    try { r = await fetch(`/seite/${linie}/datei/${pfad}`, { cache: "no-store" }); }
    catch { return message("Fleet can't be reached right now."); }
    if (r.status === 401) return message("Log in to Fleet on this device first.", { label: "Open Fleet", href: "/" });
    if (!r.ok) return message("There is no sheet at this address.", { label: "Back to the page", href: `/seite/${linie}` });
    const text = await r.text();
    page.replaceChildren();
    const back = el("a", "back", "← Back to the page");
    back.href = `/seite/${linie}`;
    const doc = el("article", "sheet");
    mdInto(doc, text);
    page.append(back, doc);
    document.title = doc.querySelector(".mdh")?.textContent || pfad;
  }

  if (!/^[0-9a-f]{24}$/.test(linie)) { message("There is no page at this address."); return; }
  if (blatt !== null) { loadSheet(blatt); return; }
  loadDrafts();
  load();
})();
