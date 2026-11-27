// A PAGE FOR THE PERSON, its client (server/seiten.ts; built to public/seite.js, package.json#scripts.build). public/seite.html is the shell and
// carries no content: this reads /api/seiten/<line> behind the owner's login and sends his answers to all questions in one POST. Every text a
// seat wrote goes in through textContent or the shared renderer (src/md.ts), never as markup. Nothing loads from outside.
//
// A DASHBOARD, NOT A PAGE TO SCROLL (25.11.: one screen, clicked through, everything at a
// glance). The window is one screen high. Its areas: the overview (every area as a card, what waits for him first), „Entscheiden" (every question
// he can answer, one at a time, all sent in one go), and one area per section of the page in the seat's order. On a desk a rail holds the areas;
// on a phone the overview is the way in and each area opens over it with a way back. Long text opens in a sheet at the side (phone: from below).
// The area lives in the address (#entscheiden, #entscheiden/<id>, #b<n>), so the back gesture walks back through them.
//
// Two views share the shell: the dashboard at /seite/<line>, and a sheet of the line at /seite/<line>/blatt/<path>.md, whose Markdown is read from
// the line's files behind the same login (server/seiten-dateien.ts). Inside the dashboard a Markdown file of the line opens in the side sheet.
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
type Marke = "waits" | "runs" | "rests" | "done" | "other";

(() => {
  const teile = location.pathname.split("/");
  const linie = teile[2] || "";
  const blatt = teile[3] === "blatt" ? teile.slice(4).join("/") : null;
  const api = `/api/seiten/${linie}`;
  const draftKey = `fleet.seite.${linie}`;
  const app = document.getElementById("app") as HTMLElement;
  let view: Ansicht | null = null;            // what the server answered
  let drafts: Record<string, Entwurf> = {};   // ask id -> {choice?, text?}: his unsent answers, kept on this device
  const again = new Set<string>();            // sent questions he opened to answer anew
  // ONE KEY PER SEND OF ONE SET OF ANSWERS: a retry of the same answers reuses it, so a send that arrived before a timeout is not sent twice; any
  // change to a draft drops it, so changed answers are a new send and never come back as „sent" under the old one (renderer defect 2, 25.11.)
  let sendKey: string | null = null;
  let sending = false;
  let meldung: { text: string; kind: "err" | "ok" | "stale" | "" } | null = null;

  // ---- small helpers ----
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e;
  };
  const knopf = (cls: string, text: string, onclick: (ev: MouseEvent) => void, label?: string) => {
    const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; if (label) b.setAttribute("aria-label", label); return b;
  };
  // a text a seat wrote: paragraphs at blank lines, each a line of prose with bold, links and bare addresses (src/md.ts#mdInline)
  const paras = (cls: string, text: string) => {
    const d = el("div", cls);
    for (const p of String(text).split(/\n\s*\n/)) { const e = el("p"); mdInline(e, p); d.append(e); }
    return d;
  };
  const prose = (tag: "span" | "p" | "div", cls: string, text: string) => { const e = el(tag, cls); mdInline(e, text); return e; };
  const flach = (t: string) => t.replace(/\s+/g, " ").replace(/\*\*/g, "").trim();
  // today a time, another day its date and time
  const time = (ms: number) => { const d = new Date(ms), today = d.toDateString() === new Date().toDateString();
    return d.toLocaleString("de-DE", today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const loadDrafts = () => { try { drafts = JSON.parse(localStorage.getItem(draftKey) || "{}") || {}; } catch { drafts = {}; } };
  const saveDrafts = () => { try { localStorage.setItem(draftKey, JSON.stringify(drafts)); } catch { /* private mode: drafts live in this tab only */ } };
  const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const setDraft = (id: string, d: Entwurf) => { drafts[id] = d; sendKey = null; saveDrafts(); };
  // THE ICONS, our own fixed drawing, built with DOM calls: the client sources carry no HTML sink (e2e/security.ts §7)
  type Form = readonly [string, Readonly<Record<string, string>>];
  const ICON: Record<string, readonly Form[]> = {
    ueberblick: [["rect", { x: "3", y: "3", width: "7", height: "7", rx: "1.5" }], ["rect", { x: "14", y: "3", width: "7", height: "7", rx: "1.5" }], ["rect", { x: "3", y: "14", width: "7", height: "7", rx: "1.5" }], ["rect", { x: "14", y: "14", width: "7", height: "7", rx: "1.5" }]],
    entscheiden: [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M8.5 12.5l2.5 2.5 4.5-5" }]],
    projects: [["path", { d: "M12 3l9 5-9 5-9-5 9-5z" }], ["path", { d: "M3 13l9 5 9-5" }]],
    links: [["path", { d: "M14 4h6v6" }], ["path", { d: "M20 4l-9 9" }], ["path", { d: "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" }]],
    new: [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M12 7v5l3 2" }]],
    items: [["path", { d: "M8 6h12M8 12h12M8 18h12" }], ["circle", { cx: "4", cy: "6", r: "1" }], ["circle", { cx: "4", cy: "12", r: "1" }], ["circle", { cx: "4", cy: "18", r: "1" }]],
    text: [["path", { d: "M6 3h9l4 4v14H6z" }], ["path", { d: "M9 12h7M9 16h7" }]],
    asks: [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5" }], ["circle", { cx: "12", cy: "17", r: ".6" }]],
    close: [["path", { d: "M6 6l12 12M18 6L6 18" }]],
    back: [["path", { d: "M15 5l-7 7 7 7" }]],
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const zeichnung = (name: string, strich = "1.7"): SVGSVGElement => {
    const svg = document.createElementNS(SVG_NS, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": strich, "stroke-linecap": "round",
      "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    for (const [tag, attrs] of ICON[name] ?? ICON.text!) {
      const e = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      svg.append(e);
    }
    return svg;
  };
  const icon = (name: string) => { const s = el("span", "ic"); s.setAttribute("aria-hidden", "true"); s.append(zeichnung(name)); return s; };

  // ---- the content as he reads it ----
  const alleFragen = (): Frage[] => view ? view.page.sections.flatMap((s) => (s.asks || []) as Frage[]) : [];
  const asks = (): Frage[] => alleFragen().filter((a) => a.kind !== "none");
  const isOpen = (id: string) => !view!.sent[id] || again.has(id);
  const filled = (id: string) => { const d = drafts[id]; return !!d && (!!d.choice || !!(d.text && d.text.trim())); };
  const ready = () => asks().filter((a) => isOpen(a.id) && filled(a.id));
  const offene = () => asks().filter((a) => isOpen(a.id));
  const abschnittVon = (id: string) => view!.page.sections.find((s) => (s.asks || []).some((a) => a.id === id));
  // Yes and No are the server's labels (they stand in his message to the seat); he reads them in his language
  const wahlText = (a: Frage, label: string) => a.kind === "yesno" ? (label === "Yes" ? "Ja" : label === "No" ? "Nein" : label) : label;

  const MARKE: Record<string, Marke> = { runs: "runs", running: "runs", "läuft": "runs", laeuft: "runs", aktiv: "runs", active: "runs",
    waits: "waits", "waits for you": "waits", waiting: "waits", wartet: "waits", "wartet auf dich": "waits",
    rests: "rests", resting: "rests", ruht: "rests", pausiert: "rests", paused: "rests",
    done: "done", fertig: "done", erledigt: "done", finished: "done" };
  const marke = (status: string): Marke => MARKE[status.trim().toLowerCase()] ?? "other";
  const ZUSTAND: Record<Marke, string> = { waits: "wartet auf dich", runs: "läuft", rests: "ruht", done: "fertig", other: "" };
  const zustand = (status: string) => ZUSTAND[marke(status)] || status;
  const REIHE: readonly Marke[] = ["waits", "runs", "other", "done", "rests"];
  const gewogen = (ps: readonly SeiteProjekt[]) => [...ps].sort((a, b) => REIHE.indexOf(marke(a.status)) - REIHE.indexOf(marke(b.status)));
  const zahl = (m: Marke, n: number) => m === "runs" ? (n === 1 ? "1 läuft" : `${n} laufen`) : m === "waits" ? (n === 1 ? "1 wartet" : `${n} warten`)
    : m === "rests" ? (n === 1 ? "1 ruht" : `${n} ruhen`) : m === "done" ? `${n} fertig` : `${n} weitere`;
  const eintrag = (n: string | SeiteEintrag): SeiteEintrag => typeof n === "string" ? { text: n } : n;
  // what a section is mostly about: it names its icon and what its card shows
  const artVon = (s: SeiteAbschnitt): string => s.projects?.length ? "projects" : s.links?.length && !s.new?.length && !s.items?.length ? "links"
    : s.new?.length ? "new" : s.items?.length ? "items" : (s.asks || []).some((a) => (a as Frage).kind !== "none") && !s.state ? "asks" : "text";
  const offenIn = (s: SeiteAbschnitt) => ((s.asks || []) as Frage[]).filter((a) => a.kind !== "none" && isOpen(a.id)).length;

  // A LINK: an address as it stands, or a file of the line's own — a Markdown file opens in the side sheet, anything else in its own tab
  const istDatei = (href: string) => !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("/");
  const ziel = (href: string) => !istDatei(href) ? href
    : href.endsWith(".md") ? `/seite/${linie}/blatt/${href}` : `/seite/${linie}/datei/${href}`;
  const linkArt = (href: string) => {
    if (istDatei(href)) { const m = /\.([a-z0-9]{1,5})\/?$/i.exec(href); return href.endsWith("/") ? "Ordner" : href.endsWith(".md") ? "Blatt" : m ? m[1]!.toUpperCase() : "Datei"; }
    if (href.startsWith("/seite/")) return "Seite";
    if (href.startsWith("/")) return "Fleet";
    try { return new URL(href).hostname.replace(/^www\./, ""); } catch { return "Link"; }
  };
  function linkZeile(l: SeiteLink, cls = "lrow") {
    const a = el("a", cls);
    a.href = ziel(l.href);
    const md = istDatei(l.href) && l.href.endsWith(".md");
    if (!md) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    else a.onclick = (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return; ev.preventDefault(); oeffneDatei(l.label, l.href, a); };
    a.append(icon(md ? "text" : "links"), el("span", "ll", l.label), el("span", "lk", linkArt(l.href)));
    return a;
  }
  function linkListe(links: readonly SeiteLink[]) { const d = el("div", "llist"); for (const l of links) d.append(linkZeile(l)); return d; }
  function eintraege(list: readonly (string | SeiteEintrag)[], cls = "elist") {
    const ul = el("ul", cls);
    for (const n of list) {
      const e = eintrag(n), li = el("li");
      li.append(el("span", "date", e.date || ""));
      const t = el("div", "et");
      if (e.title) t.append(el("b", "", e.title));
      t.append(prose("span", "etext", e.text));
      li.append(t);
      ul.append(li);
    }
    return ul;
  }

  // ---- the address: which area is open ----
  type Ort = { area: "ueberblick" } | { area: "entscheiden"; id?: string } | { area: "abschnitt"; n: number };
  function ort(): Ort {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === "entscheiden" || h.startsWith("entscheiden/")) return { area: "entscheiden", id: h.slice(12) || undefined };
    const m = /^b(\d+)$/.exec(h);
    if (m && view && Number(m[1]) < view.page.sections.length) return { area: "abschnitt", n: Number(m[1]) };
    return { area: "ueberblick" };
  }
  let fokusNachWechsel = false;
  const gehe = (hash: string) => { fokusNachWechsel = true; if (blattOffen) schliesseBlatt(true); if (location.hash.slice(1) === hash) paint(); else location.hash = hash; };

  // ---- the sheet: long text, a project whole, a file of the line — at the side on a desk, from below on a phone ----
  let blattOffen: { opener: HTMLElement | null } | null = null;
  const sheet = el("div", "sheetwrap");
  sheet.hidden = true;
  function oeffneBlatt(titel: string, fill: (into: HTMLElement) => void | Promise<void>, opener: HTMLElement | null) {
    const panel = el("aside", "sheet");
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-label", titel);
    const kopf = el("div", "shead");
    const zu = knopf("close", "", () => schliesseBlatt(), "Schließen");
    zu.append(zeichnung("close", "1.8"));
    kopf.append(el("h2", "", titel), zu);
    const body = el("div", "sbody");
    panel.append(kopf, body);
    const scrim = el("div", "scrim");
    scrim.onclick = () => schliesseBlatt();
    sheet.replaceChildren(scrim, panel);
    sheet.hidden = false;
    app.inert = true;
    if (!blattOffen) history.pushState({ blatt: true }, "", location.href);
    blattOffen = { opener };
    void fill(body);
    zu.focus();
  }
  function schliesseBlatt(ohneZurueck = false) {
    if (!blattOffen) return;
    const o = blattOffen.opener;
    blattOffen = null;
    sheet.hidden = true;
    sheet.replaceChildren();
    app.inert = false;
    if (!ohneZurueck && history.state?.blatt) history.back();
    if (o && o.isConnected) o.focus();
  }
  async function oeffneDatei(titel: string, href: string, opener: HTMLElement) {
    oeffneBlatt(titel, async (body) => {
      body.append(el("p", "muted", "Wird geladen …"));
      let r: Response;
      try { r = await fetch(`/seite/${linie}/datei/${href}`, { cache: "no-store" }); }
      catch { body.replaceChildren(el("p", "muted", "Fleet ist gerade nicht erreichbar.")); return; }
      if (!r.ok) { body.replaceChildren(el("p", "muted", "Diese Datei gibt es nicht mehr.")); return; }
      const doc = el("article", "doc");
      mdInto(doc, await r.text());
      ohneDoppelTitel(doc, titel);
      const neu = el("a", "newtab", "In eigenem Tab öffnen");
      neu.href = ziel(href); neu.target = "_blank"; neu.rel = "noopener noreferrer";
      body.replaceChildren(doc, neu);
    }, opener);
  }
  // the sheet's head names the file; its own first heading saying the same again goes
  const ohneDoppelTitel = (doc: HTMLElement, titel: string) => { const h = doc.querySelector(".mdh"); if (h && h === doc.firstElementChild && flach(h.textContent || "") === flach(titel)) h.remove(); };
  function oeffneProjekt(p: SeiteProjekt, opener: HTMLElement) {
    oeffneBlatt(p.name, (b) => {
      const m = marke(p.status);
      b.append(el("span", `pill ${m}`, zustand(p.status)));
      if (p.for) b.append(paras("pfor", p.for));
      b.append(el("div", "label", "Stand"), paras("ptext", p.state));
      if (p.details) b.append(paras("ptext muted", p.details));
      if (p.open) b.append(el("div", "label", "Offen"), paras("ptext", p.open));
      if (p.next) b.append(el("div", "label", "Als Nächstes"), paras("ptext", p.next));
      if (p.new) b.append(el("div", "label", "Neu"), eintraege(p.new));
      if (p.links) b.append(el("div", "label", "Zum Öffnen"), linkListe(p.links));
    }, opener);
  }
  window.addEventListener("popstate", () => { if (blattOffen) schliesseBlatt(true); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && blattOffen) { e.preventDefault(); schliesseBlatt(); } });

  // ---- the frame ----
  function message(text: string, link?: { label: string; href: string }) {
    app.className = "app msg";
    const d = el("p", "empty", text);
    if (link) { d.append(" "); const a = el("a", "", link.label); a.href = link.href; d.append(a); }
    app.replaceChildren(d);
    document.title = "Fleet";
  }

  function rail(o: Ort) {
    const v = view!;
    const r = el("nav", "rail");
    r.setAttribute("aria-label", "Bereiche");
    const kopf = el("div", "rhead");
    kopf.append(el("div", "rtitle", v.page.title));
    const sitz = el("div", "rseat");
    sitz.append(el("span", `sdot ${v.seat.live ? "runs" : "rests"}`), el("span", "", `${v.seat.name} · ${v.seat.live ? "läuft" : "ruht"} · Stand ${time(v.at)}`));
    kopf.append(sitz);
    r.append(kopf);
    const eintrag = (hash: string, ic: string, text: string, an: boolean, badge?: number, rest?: string) => {
      const a = el("a", `ritem${an ? " on" : ""}`);
      a.href = `#${hash}`;
      if (an) a.setAttribute("aria-current", "page");
      a.append(icon(ic), el("span", "rl", text));
      if (badge) a.append(el("span", "badge", String(badge)));
      else if (rest === "•") a.append(el("span", "rdot"));
      else if (rest) a.append(el("span", "rn", rest));
      a.onclick = (ev) => { ev.preventDefault(); gehe(hash); };
      return a;
    };
    r.append(eintrag("", "ueberblick", "Überblick", o.area === "ueberblick"));
    if (asks().length) r.append(eintrag("entscheiden", "entscheiden", "Entscheiden", o.area === "entscheiden", offene().length, "✓"));
    r.append(el("div", "rsep"));
    // a section that holds only questions is no area of its own: its questions stand in „Entscheiden", under its title
    v.page.sections.forEach((s, i) => {
      if (artVon(s) === "asks") return;
      const n = s.projects?.length || s.links?.length || s.new?.length || s.items?.length || 0;
      r.append(eintrag(`b${i}`, artVon(s), s.title, o.area === "abschnitt" && o.n === i, undefined, offenIn(s) ? "•" : n ? String(n) : ""));
    });
    return r;
  }

  function kopf(titel: string, eyebrow: string | null, zurueck: boolean) {
    const h = el("header", "top");
    if (zurueck) { const b = knopf("back", "", () => gehe(""), "Zurück zum Überblick");
      b.append(zeichnung("back", "2")); h.append(b); }
    const t = el("div", "ttl");
    if (eyebrow) t.append(el("div", "eyebrow", eyebrow));
    const h1 = el("h1", "", titel);
    h1.tabIndex = -1;
    t.append(h1);
    h.append(t);
    return h;
  }

  // ---- the overview: every area as a card, what waits for him first ----
  function ueberblick(): HTMLElement {
    const v = view!;
    const wrap = el("div", "area over");
    const h = kopf(v.page.title, null, false);
    const meta = el("div", "meta");
    meta.append(el("span", `sdot ${v.seat.live ? "runs" : "rests"}`), el("span", "", `${v.seat.name} · ${v.seat.live ? "läuft" : "ruht"} · Stand ${time(v.at)}`));
    h.querySelector(".ttl")!.append(meta);
    wrap.append(h);
    const body = el("div", "abody");
    if (v.refused) {
      const r = knopf("refused", "", (ev) => oeffneBlatt("Änderung nicht übernommen", (b) => {
        b.append(paras("ptext", `${v.seat.name} wollte die Seite um ${time(v.refused!.at)} ändern. Fleet hat das nicht angenommen, deshalb steht hier noch die Fassung davor.`));
        b.append(el("div", "label", "Was Fleet dem Sitz sagte"), el("p", "mono", v.refused!.error));
      }, ev.currentTarget as HTMLElement));
      r.append(el("span", "sdot waits"), el("span", "", `Die letzte Änderung von ${v.seat.name} (${time(v.refused.at)}) wurde nicht übernommen`), el("span", "chev", "›"));
      body.append(r);
    }
    if (v.page.note) {
      const n = el("div", "note");
      const p = prose("p", "", flach(v.page.note));
      n.append(p);
      // two lines at most; „Ganz lesen" only where the two lines really cut it
      const ganz = knopf("more", "Ganz lesen", (ev) => oeffneBlatt(v.page.title, (b) => b.append(paras("ptext", v.page.note!)), ev.currentTarget as HTMLElement));
      ganz.hidden = true;
      n.append(ganz);
      requestAnimationFrame(() => { ganz.hidden = p.scrollHeight <= p.clientHeight + 1; });
      body.append(n);
    }
    const grid = el("div", "grid");
    if (asks().length) grid.append(entscheidKarte());
    // a section that holds only questions has no card of its own: its questions stand in „Entscheiden", and the rail still names it
    v.page.sections.forEach((s, i) => { if (artVon(s) !== "asks") grid.append(abschnittKarte(s, i)); });
    body.append(grid);
    wrap.append(body);
    return wrap;
  }

  function entscheidKarte() {
    const of = offene(), n = of.length, bereit = ready().length;
    const c = el("section", `card decide${n ? " warm" : ""}`);
    const hd = el("a", "chead");
    hd.href = "#entscheiden";
    hd.onclick = (ev) => { ev.preventDefault(); gehe("entscheiden"); };
    hd.append(icon("entscheiden"), el("span", "ct", "Entscheiden"), el("span", "cn", n ? `${n} offen` : "erledigt"), el("span", "chev", "›"));
    c.append(hd);
    const big = el("div", "big");
    if (n) big.append(el("span", "num", String(n)));
    big.append(el("span", "", n === 1 ? "Frage wartet auf dich" : n ? "Fragen warten auf dich" : "Keine offene Frage"));
    c.append(big);
    if (bereit) c.append(el("p", "ready", bereit === 1 ? "1 Antwort bereit, noch nicht gesendet" : `${bereit} Antworten bereit, noch nicht gesendet`));
    const list = el("div", "qlist");
    for (const a of of) {
      const row = el("a", `qrow${filled(a.id) ? " filled" : ""}`);
      row.href = `#entscheiden/${a.id}`;
      row.onclick = (ev) => { ev.preventDefault(); gehe(`entscheiden/${a.id}`); };
      const t = el("span", "qt");
      t.append(el("span", "qs", abschnittVon(a.id)?.title ?? ""), el("span", "qq", a.question));
      const rec = (a.choices || []).find((x) => x.recommended);
      if (rec && !filled(a.id)) t.append(el("span", "qr", `Empfohlen: ${wahlText(a, rec.label)}`));
      if (filled(a.id)) t.append(el("span", "qr ok", `Bereit: ${drafts[a.id]!.choice ? wahlText(a, drafts[a.id]!.choice!) : "deine Worte"}`));
      row.append(el("span", `qdot${filled(a.id) ? " filled" : ""}`), t, el("span", "chev", "›"));
      list.append(row);
    }
    c.append(list);
    const go = knopf(n ? "primary" : "ghost wide", n ? (bereit ? "Weiter zum Senden" : "Jetzt entscheiden") : "Gesendete ansehen", () => gehe(n && !bereit ? `entscheiden/${of[0]!.id}` : "entscheiden"));
    c.append(go);
    return c;
  }

  // one line that says what a section holds: projects by state, links by count, the newest of what is new
  function zusammenfassung(s: SeiteAbschnitt): string {
    if (s.projects?.length) return REIHE.map((m) => [m, s.projects!.filter((p) => marke(p.status) === m).length] as const).filter(([, n]) => n).map(([m, n]) => zahl(m, n)).join(" · ");
    if (s.links?.length && !s.new?.length && !s.items?.length) return s.links.length === 1 ? s.links[0]!.label : `${s.links.length} zum Öffnen`;
    if (s.new?.length) { const e = eintrag(s.new[s.new.length - 1]!); return flach(`${e.date ? `${e.date} ` : ""}${e.title ? `${e.title} — ` : ""}${e.text}`); }
    if (s.items?.length) return s.items.length === 1 ? flach(s.items[0]!.title || s.items[0]!.text) : `${s.items.length} Einträge`;
    if (s.state) return flach(s.state);
    const a = (s.asks || []) as Frage[];
    return a.length === 1 ? flach(a[0]!.question) : `${a.length} Punkte`;
  }

  function abschnittKarte(s: SeiteAbschnitt, i: number) {
    const c = el("section", `card k-${artVon(s)}`);
    const hd = el("a", "chead");
    hd.href = `#b${i}`;
    hd.onclick = (ev) => { ev.preventDefault(); gehe(`b${i}`); };
    const offen = offenIn(s);
    // a question waiting in this section is a quiet dot here: the one count stands at „Entscheiden"
    const punkt = el("span", "rdot"); punkt.title = "Eine Frage hier wartet auf dich"; punkt.setAttribute("aria-label", punkt.title);
    hd.append(icon(artVon(s)), el("span", "ct", s.title), offen ? punkt : el("span", "cn", ""), el("span", "chev", "›"));
    c.append(hd);
    c.append(el("p", "sum", zusammenfassung(s)));
    const prev = el("div", "prev");
    const MAX = 4;
    if (s.projects?.length) {
      const ps = gewogen(s.projects);
      for (const p of ps.slice(0, MAX)) {
        const r = el("button", "prow"); r.type = "button";
        r.append(el("span", `sdot ${marke(p.status)}`), el("span", "pn", p.name), el("span", `ps ${marke(p.status)}`, zustand(p.status)));
        r.onclick = () => oeffneProjekt(p, r);
        prev.append(r);
      }
      if (ps.length > MAX) prev.append(mehr(i, ps.length - MAX));
    } else if (s.links?.length && artVon(s) === "links") {
      for (const l of s.links.slice(0, MAX)) prev.append(linkZeile(l, "lrow small"));
      if (s.links.length > MAX) prev.append(mehr(i, s.links.length - MAX));
    } else if (s.new?.length || s.items?.length) {
      const list = (s.new?.length ? [...s.new].reverse() : s.items!).map(eintrag);
      for (const e of list.slice(0, 3)) {
        const r = el("div", "erow");
        if (e.date) r.append(el("span", "date", e.date));
        r.append(el("span", "etx", flach(e.title ? `${e.title} — ${e.text}` : e.text)));
        prev.append(r);
      }
      if (list.length > 3) prev.append(mehr(i, list.length - 3));
    } else if (s.state) {
      prev.append(prose("p", "clamp", flach(s.state)));
    }
    if (prev.children.length) c.append(prev);
    return c;
  }
  const mehr = (i: number, n: number) => { const a = el("a", "morelink", `${n} weitere`); a.href = `#b${i}`; a.onclick = (ev) => { ev.preventDefault(); gehe(`b${i}`); }; return a; };

  // ---- a section as its own area ----
  function abschnittArea(i: number): HTMLElement {
    const v = view!, s = v.page.sections[i]!;
    const wrap = el("div", "area sect");
    wrap.append(kopf(s.title, v.page.title, true));
    const body = el("div", "abody");
    if (s.state) body.append(paras("lead", s.state));
    const answerable = ((s.asks || []) as Frage[]).filter((a) => a.kind !== "none");
    if (answerable.length) {
      const g = el("div", "group");
      g.append(el("div", "label", "Fragen"));
      for (const a of answerable) {
        const row = el("a", "qrow line");
        row.href = `#entscheiden/${a.id}`;
        row.onclick = (ev) => { ev.preventDefault(); gehe(`entscheiden/${a.id}`); };
        const st = isOpen(a.id) ? (filled(a.id) ? "bereit" : "offen") : "gesendet";
        row.append(el("span", `qdot ${st === "gesendet" ? "sent" : st === "bereit" ? "filled" : ""}`), el("span", "qq", a.question), el("span", `qst ${st}`, st), el("span", "chev", "›"));
        g.append(row);
      }
      body.append(g);
    }
    for (const a of ((s.asks || []) as Frage[]).filter((x) => x.kind === "none")) {
      const box = el("div", "info");
      box.append(el("p", "iq", a.question));
      if (a.detail) box.append(paras("muted", a.detail));
      if (a.links) box.append(linkListe(a.links));
      body.append(box);
    }
    if (s.projects?.length) {
      const board = el("div", "board");
      for (const m of REIHE) {
        const ps = s.projects.filter((p) => marke(p.status) === m);
        if (!ps.length) continue;
        const col = el("div", `col ${m}`);
        const t = { waits: "Wartet auf dich", runs: "Läuft", rests: "Ruht", done: "Fertig", other: "Weitere" }[m];
        const ch = el("div", "colhead");
        ch.append(el("span", `sdot ${m}`), el("span", "", t), el("span", "cnum", String(ps.length)));
        col.append(ch);
        for (const p of ps) {
          const k = el("button", `pcard ${m}`); k.type = "button";
          const top = el("span", "pctop");
          top.append(el("span", "pn", p.name));
          if (m === "other") top.append(el("span", "pill other", p.status));
          top.append(el("span", "chev", "›"));
          k.append(top, el("span", "pst", flach(p.state)));
          if (p.open || p.next) k.append(el("span", "pnext", flach(p.open ? `Offen: ${p.open}` : `Als Nächstes: ${p.next}`)));
          k.onclick = () => oeffneProjekt(p, k);
          col.append(k);
        }
        board.append(col);
      }
      body.append(board);
    }
    if (s.new?.length) { const g = el("div", "group"); g.append(el("div", "label", "Neu"), eintraege([...s.new].reverse())); body.append(g); }
    if (s.items?.length) {
      const g = el("div", "group");
      const list = el("div", "ilist");
      for (const e of s.items) {
        const r = el("button", "irow"); r.type = "button";
        if (e.date) r.append(el("span", "date", e.date));
        const t = el("span", "it");
        if (e.title) t.append(el("b", "", e.title));
        t.append(el("span", "etx", flach(e.text)));
        r.append(t);
        r.onclick = () => oeffneBlatt(e.title || s.title, (b) => { if (e.date) b.append(el("div", "label", e.date)); b.append(paras("ptext", e.text)); }, r);
        list.append(r);
      }
      g.append(list);
      body.append(g);
    }
    if (s.links?.length) { const g = el("div", "group"); if (artVon(s) !== "links") g.append(el("div", "label", "Zum Öffnen")); g.append(linkListe(s.links)); body.append(g); }
    wrap.append(body);
    return wrap;
  }

  // ---- deciding: one question at a time, every ready answer sent in one go ----
  function entscheidenArea(wunsch?: string): HTMLElement {
    const v = view!;
    const alle = asks();
    const of = alle.filter((a) => isOpen(a.id)), gesendet = alle.filter((a) => !isOpen(a.id));
    const reihe = alle;
    const a = reihe.find((x) => x.id === wunsch) ?? of[0] ?? null;
    const wrap = el("div", "area decide-area");
    wrap.append(kopf("Entscheiden", v.page.title, true));
    const split = el("div", "split");
    // the list of questions (a desk shows it beside the question; a phone steps through with ‹ ›)
    const list = el("nav", "qnav");
    list.setAttribute("aria-label", "Fragen");
    const gruppe = (titel: string, fr: Frage[]) => {
      if (!fr.length) return;
      list.append(el("div", "label", titel));
      for (const f of fr) {
        const r = el("a", `qrow${a && f.id === a.id ? " on" : ""}`);
        r.href = `#entscheiden/${f.id}`;
        if (a && f.id === a.id) r.setAttribute("aria-current", "true");
        r.onclick = (ev) => { ev.preventDefault(); gehe(`entscheiden/${f.id}`); };
        const st = isOpen(f.id) ? (filled(f.id) ? "filled" : "") : "sent";
        const t = el("span", "qt");
        t.append(el("span", "qs", abschnittVon(f.id)?.title ?? ""), el("span", "qq", f.question));
        if (st === "filled") t.append(el("span", "qr ok", `Bereit: ${drafts[f.id]!.choice ? wahlText(f, drafts[f.id]!.choice!) : "deine Worte"}`));
        if (st === "sent") { const s = v.sent[f.id]!; t.append(el("span", "qr", `Gesendet ${time(s.at)}${s.choice ? ` · ${wahlText(f, s.choice)}` : ""}`)); }
        r.append(el("span", `qdot ${st}`), t);
        list.append(r);
      }
    };
    // one list in the page's order, the same order the stepper counts in; each row says whether it is open, ready or sent
    gruppe("Fragen", alle);
    const pane = el("div", "qpane");
    if (!a) {
      const e = el("div", "done");
      e.append(icon("entscheiden"), el("p", "big2", "Keine offene Frage."));
      if (gesendet.length) e.append(el("p", "muted", "Wähle links eine gesendete Frage, um deine Antwort zu sehen oder neu zu antworten."));
      pane.append(e);
      // a phone has no list beside the question: it reaches the sent ones from here
      const ph = el("div", "phonelist");
      for (const f of gesendet) { const r = el("a", "qrow"); r.href = `#entscheiden/${f.id}`; r.onclick = (ev) => { ev.preventDefault(); gehe(`entscheiden/${f.id}`); };
        const sd = v.sent[f.id]!;
        const t = el("span", "qt"); t.append(el("span", "qq", f.question), el("span", "qr", `Gesendet ${time(sd.at)}${sd.choice ? ` · ${wahlText(f, sd.choice)}` : ""}`));
        r.append(el("span", "qdot sent"), t, el("span", "chev", "›")); ph.append(r); }
      pane.append(ph);
    } else pane.append(frageAnsicht(a, reihe));
    split.append(list, pane);
    wrap.append(split);
    wrap.append(sendeLeiste());
    return wrap;
  }

  function frageAnsicht(a: Frage, reihe: Frage[]): HTMLElement {
    const v = view!;
    const box = el("div", "qview");
    const i = reihe.indexOf(a);
    const step = el("div", "step");
    const eb = el("span", "qs", abschnittVon(a.id)?.title ?? "");
    if (!isOpen(a.id)) eb.append(el("span", "qsent", "gesendet"));
    step.append(eb);
    const nav = el("span", "stepnav");
    const zu = (j: number) => () => gehe(`entscheiden/${reihe[j]!.id}`);
    const prev = knopf("stepb", "‹", zu(i - 1), "Vorige Frage"); prev.disabled = i <= 0;
    const next = knopf("stepb", "›", zu(i + 1), "Nächste Frage"); next.disabled = i >= reihe.length - 1;
    nav.append(prev, el("span", "stepn", `Frage ${i + 1} von ${reihe.length}`), next);
    step.append(nav);
    box.append(step);
    const scroll = el("div", "qscroll");
    // a resting seat is said where he starts to answer, not only under it (defect 3, 25.11.)
    if (!v.seat.live && isOpen(a.id)) scroll.append(el("p", "rest", `${v.seat.name} ruht gerade. Deine Antworten bleiben hier; senden geht, sobald ${v.seat.name} wieder läuft.`));
    const q = el("h2", "q", a.question);
    scroll.append(q);
    if (a.detail) scroll.append(paras("detail", a.detail));
    if (a.links) scroll.append(linkListe(a.links));
    const sent = v.sent[a.id];
    if (sent && !again.has(a.id)) {
      const row = el("div", "receipt");
      const s = el("div", "rtext");
      s.append(el("b", "", `Gesendet ${time(sent.at)}`));
      if (sent.choice) s.append(el("span", "rc", wahlText(a, sent.choice)));
      if (sent.text) s.append(el("span", "rw", sent.text));
      row.append(icon("entscheiden"), s, knopf("ghost", "Neu antworten", () => { again.add(a.id); paint(); }));
      scroll.append(row);
      box.append(scroll);
      return box;
    }
    const d = drafts[a.id] || {};
    if (a.choices && (a.kind === "pick" || a.kind === "yesno")) {
      const list = el("div", a.kind === "yesno" ? "choices two" : "choices");
      list.setAttribute("role", "radiogroup");
      list.setAttribute("aria-label", a.question);
      for (const c of a.choices) list.append(wahl(a, c, list, d));
      scroll.append(list);
    }
    const ta = el("textarea");
    const words = a.kind !== "text";
    ta.rows = words ? 1 : 3;
    ta.maxLength = 4000;
    ta.placeholder = a.placeholder ?? (words ? "Deine Worte dazu (freiwillig)" : "Deine Antwort");
    ta.setAttribute("aria-label", words ? `Deine Worte zu: ${a.question}` : `Deine Antwort auf: ${a.question}`);
    ta.value = d.text || "";
    const hoehe = () => { ta.style.height = "auto"; ta.style.height = `${Math.min(ta.scrollHeight + 2, words ? 132 : 200)}px`; };
    ta.oninput = () => { setDraft(a.id, { ...(drafts[a.id] || {}), text: ta.value }); hoehe(); paintBar(); markiereListe(a.id); };
    requestAnimationFrame(hoehe);
    scroll.append(ta);
    box.append(scroll);
    return box;
  }

  function wahl(a: Frage, c: SeiteWahl, list: HTMLElement, d: Entwurf) {
    const b = el("button", "choice");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(d.choice === c.label));
    const t = el("span", "ctext");
    const kopfzeile = el("span", "chd");
    kopfzeile.append(el("span", "cl", wahlText(a, c.label)));
    if (c.recommended) kopfzeile.append(el("span", "rec", "empfohlen"));
    t.append(kopfzeile);
    if (c.then) t.append(prose("span", "then", c.then));
    if (c.detail) t.append(prose("span", "cd", c.detail));
    b.append(el("span", "dot"), t);
    b.onclick = () => {
      const cur = drafts[a.id] || {};
      setDraft(a.id, { ...cur, choice: cur.choice === c.label ? undefined : c.label });
      for (const x of list.children) x.setAttribute("aria-checked", String(x === b && drafts[a.id]!.choice === c.label));
      paintBar();
      markiereListe(a.id);
    };
    return b;
  }
  // the list beside the question follows his choice without redrawing the question (the focus stays where he is)
  function markiereListe(id: string) {
    const f = asks().find((x) => x.id === id);
    const row = app.querySelector<HTMLElement>(`.qnav .qrow[href="#entscheiden/${CSS.escape(id)}"]`);
    if (!f || !row) return;
    row.querySelector(".qdot")!.className = `qdot${filled(id) ? " filled" : ""}`;
    row.querySelector(".qr.ok")?.remove();
    if (filled(id)) row.querySelector(".qt")!.append(el("span", "qr ok", `Bereit: ${drafts[id]!.choice ? wahlText(f, drafts[id]!.choice!) : "deine Worte"}`));
  }

  let barSay: HTMLElement | null = null, barSend: HTMLButtonElement | null = null, barNext: HTMLButtonElement | null = null;
  function sendeLeiste() {
    const bar = el("div", "bar");
    barSay = el("div", "say");
    barSay.setAttribute("role", "status");
    barNext = knopf("ghost next", "Nächste Frage", () => { const n = naechsteOffene(); if (n) gehe(`entscheiden/${n.id}`); });
    barSend = knopf("send", "Senden", () => void senden());
    bar.append(barSay, barNext, barSend);
    return bar;
  }
  const aktuelleFrage = () => { const o = ort(); return o.area === "entscheiden" ? (o.id ?? offene()[0]?.id) : undefined; };
  const naechsteOffene = () => { const of = offene(), cur = aktuelleFrage(), i = of.findIndex((x) => x.id === cur);
    return [...of.slice(i + 1), ...of.slice(0, Math.max(i, 0))].find((x) => !filled(x.id) && x.id !== cur); };
  function paintBar() {
    if (!barSay || !barSend || !barNext) return;
    const v = view!, open = offene(), n = ready().length;
    barSend.hidden = !open.length;
    barSend.disabled = sending || n === 0 || !v.seat.live;
    barSend.textContent = n > 1 ? `${n} Antworten senden` : n === 1 && open.length > 1 ? "1 Antwort senden" : "Senden";
    barNext.hidden = !open.length || !naechsteOffene();
    let text = meldung?.text ?? "", kind = meldung?.kind ?? "";
    // a resting seat cannot take his answer: said before he presses, in his language, and his answers stay on this device (defect 3, 25.11.)
    // above an open question the resting seat is said once already; elsewhere the bar says it
    if (!text && !v.seat.live && open.length && !app.querySelector(".qview .rest")) { text = `${v.seat.name} ruht gerade. Senden geht, sobald ${v.seat.name} wieder läuft.`; kind = "stale"; }
    if (!text && open.length) text = n ? `${n} von ${open.length} offenen beantwortet` : open.length === 1 ? "1 Frage offen" : `${open.length} Fragen offen`;
    barSay.className = `say${kind ? ` ${kind}` : ""}`;
    barSay.textContent = text;
  }
  const melde = (text: string, kind: "err" | "ok" | "stale" | "") => { meldung = { text, kind }; paintBar(); };

  // ---- painting ----
  function paint() {
    const v = view!;
    const o = ort();
    document.title = v.page.title;
    const main = el("main", "main");
    main.id = "main";
    barSay = barSend = barNext = null;
    main.append(o.area === "entscheiden" ? entscheidenArea(o.id) : o.area === "abschnitt" ? abschnittArea(o.n) : ueberblick());
    app.className = `app at-${o.area}`;
    app.replaceChildren(rail(o), main);
    paintBar();
    // a click into another area puts the focus on its title, so a screen reader and the keyboard start there; the first paint takes no focus
    if (fokusNachWechsel) { fokusNachWechsel = false; app.querySelector<HTMLElement>(".top h1")?.focus({ preventScroll: true }); }
  }

  async function load() {
    let r: Response;
    try { r = await fetch(api, { headers: { accept: "application/json" }, cache: "no-store" }); }
    catch { return view ? melde("Fleet ist gerade nicht erreichbar — das ist der zuletzt gesehene Stand.", "err") : message("Fleet ist gerade nicht erreichbar."); }
    if (r.status === 401) return message("Melde dich zuerst auf diesem Gerät bei Fleet an.", { label: "Fleet öffnen", href: "/" });
    if (r.status === 404) return message("Unter dieser Adresse gibt es keine Seite.");
    if (!r.ok) return view ? melde("Die Seite ist gerade nicht lesbar — das ist der zuletzt gesehene Stand.", "err") : message("Die Seite ist gerade nicht lesbar.");
    try { view = await r.json() as Ansicht; } catch { return view ? melde("Die Seite ist gerade nicht lesbar.", "err") : message("Die Seite ist gerade nicht lesbar."); }
    // a draft for a question that no longer stands goes
    const ids = new Set(asks().map((a) => a.id));
    for (const id of Object.keys(drafts)) if (!ids.has(id)) delete drafts[id];
    saveDrafts();
    if (!blattOffen) paint();
  }

  // the words he reads when a send did not go through: never the server's English, always what he can do now
  async function senden() {
    const list = ready();
    if (!list.length || sending) return;
    sending = true;
    sendKey = sendKey || newKey();
    melde("Wird gesendet …", "");
    const answers = list.map((a) => {
      const d = drafts[a.id]!;
      return { ask: a.id, ...(d.choice ? { choice: d.choice } : {}), ...(d.text && d.text.trim() ? { text: d.text } : {}) };
    });
    let r: Response, body: { refusal?: string; error?: string } = {};
    try {
      r = await fetch(`${api}/antwort`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ rev: view!.rev, idempotencyKey: sendKey, answers }) });
      body = await r.json().catch(() => ({}));
    } catch { sending = false; return melde("Nicht gesendet — Fleet ist nicht erreichbar. Deine Antworten bleiben; sende noch einmal.", "err"); }
    sending = false;
    if (!r.ok) {
      if (r.status === 409 && body.refusal === "key-reused") { sendKey = null; return void senden(); }
      if (r.status === 409 && body.refusal === "page-changed") { sendKey = null; meldung = null; await load(); return melde(`Nichts gesendet: ${view!.seat.name} hat die Seite inzwischen geändert. Du siehst jetzt den neuen Stand; prüfe deine Antworten und sende neu.`, "stale"); }
      if (r.status === 409 && body.refusal === "seat-resting") { meldung = null; await load(); return melde(`Nicht gesendet: ${view!.seat.name} ruht gerade. Deine Antworten bleiben hier; senden geht, sobald ${view!.seat.name} wieder läuft.`, "stale"); }
      if (r.status === 401) return melde("Nicht gesendet — melde dich zuerst auf diesem Gerät bei Fleet an.", "err");
      if (r.status === 400) return melde("Nicht gesendet — Fleet hat die Antwort nicht angenommen. Kürze deine Worte oder sende in zwei Teilen.", "err");
      return melde(`Nicht gesendet — Fleet antwortete mit Fehler ${r.status}. Deine Antworten bleiben.`, "err");
    }
    for (const a of list) { delete drafts[a.id]; again.delete(a.id); }
    saveDrafts();
    sendKey = null;
    meldung = null;
    await load();
    melde(`${answers.length === 1 ? "1 Antwort" : `${answers.length} Antworten`} an ${view!.seat.name} gesendet.`, "ok");
  }

  // A SHEET of the line as its own address: its Markdown, read behind the login, drawn with the shared renderer; the way back to the page
  async function loadSheet(pfad: string) {
    let r: Response;
    try { r = await fetch(`/seite/${linie}/datei/${pfad}`, { cache: "no-store" }); }
    catch { return message("Fleet ist gerade nicht erreichbar."); }
    if (r.status === 401) return message("Melde dich zuerst auf diesem Gerät bei Fleet an.", { label: "Fleet öffnen", href: "/" });
    if (!r.ok) return message("Unter dieser Adresse gibt es kein Blatt.", { label: "Zur Seite", href: `/seite/${linie}` });
    const text = await r.text();
    app.className = "app reader";
    const top = el("header", "top");
    const back = el("a", "back", "");
    back.href = `/seite/${linie}`;
    back.setAttribute("aria-label", "Zur Seite");
    back.append(zeichnung("back", "2"));
    const doc = el("article", "doc");
    mdInto(doc, text);
    const titel = doc.querySelector(".mdh")?.textContent || pfad;
    ohneDoppelTitel(doc, titel);
    // the page it belongs to names it above, so a sheet opened in a tab of its own says where „back" leads
    let seite = "Blatt";
    try { const v = await fetch(api, { headers: { accept: "application/json" }, cache: "no-store" }); if (v.ok) seite = ((await v.json()) as Ansicht).page.title || seite; } catch { /* the sheet stands without it */ }
    back.setAttribute("aria-label", `Zur Seite „${seite}“`);
    const t = el("div", "ttl"); t.append(el("div", "eyebrow", seite), el("h1", "", titel));
    top.append(back, t);
    const body = el("div", "abody"); body.append(doc);
    const main = el("main", "main"); main.append(top, body);
    app.replaceChildren(main);
    document.title = titel;
  }

  document.body.append(sheet);
  if (!/^[0-9a-f]{24}$/.test(linie)) { message("Unter dieser Adresse gibt es keine Seite."); return; }
  if (blatt !== null) { void loadSheet(blatt); return; }
  window.addEventListener("hashchange", () => { meldung = meldung?.kind === "ok" || meldung?.kind === "err" ? meldung : null; if (view) paint(); });
  // a page left open since the morning reads anew when he comes back to it; his drafts stay (renderer finding 4, 25.11.)
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && view && !sending) void load(); });
  loadDrafts();
  void load();
})();
