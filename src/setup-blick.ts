// DAS SETUP AUF EINEN BLICK (Strang V, Bau 1): in Info direkt unter dem Namen der Session vier Zeilen — Agent, Role, Reads,
// Reports to — und darunter „All five parts“, das an derselben Stelle aufklappt: Who · Start · Reads · May · Works with.
// Die vier Zeilen lesen das Feld `kurz` der Fassung (server/fassung-kurz.ts) und zerlegen keinen Text; was Fleet nicht kennt, ist null
// und steht als „not set“ da. Die fünf Teile zeigen die Abschnitte derselben Fassung (GET /api/slots/:id/fassung?anlass=laufend).
// Eine Spalte für das Wort, eine für den Wert, eine für den Pfeil, über alle Zeilen gleich (public/index.html, .bblick).
import type { FassungKurz } from "../server/fassung-kurz";
import type { UmfeldAbschnitt, UmfeldTeil } from "./fassung-umfeld-zeilen";
import { modelLabel, modelName } from "./modelname";

export type { FassungKurz };
export interface BlickDaten {
  readonly kurz: FassungKurz;
  readonly teile: readonly UmfeldTeil[];
  readonly hash: string;
}
export interface BlickOrt {
  readonly key: string;
  /** the session's delivery as the head's Delivery row reads it (src/board.ts#deliveryRow) */
  readonly zustellung: "gebuendelt" | "direkt";
  /** what comes at the foot of the open parts (the Setup tab's rows, once it is gone); null = nothing */
  readonly fuss?: ((wohin: HTMLElement) => void) | null;
}

const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const NICHT = "not set";
// what Fleet KNOWS is absent (no standing role) has one word, in the four rows and in the parts alike; „not set“ stays for what no one chose
const KEINE = "none";
// the Fassung's tools line keeps its words for the hash (server.ts: „alle eingebauten“, „keine eingebauten“); the English view says them in English
const TOOLS_WORT: Readonly<Record<string, string>> = { "alle eingebauten": "all built-in", "keine eingebauten": "no built-in tools" };
const HARNESS: Record<string, string> = { claude: "Claude Code", codex: "Codex", pi: "pi", agy: "Antigravity" };
const harnessWort = (h: string | null): string => h ? HARNESS[h] ?? (h.startsWith("pi-") ? `pi · ${h.slice(3)}` : h) : NICHT;
const mehrzahl = (n: number, wort: string): string => `${n} ${wort}${n === 1 ? "" : "s"}`;

// which parts are open, and which first message is shown whole: per occupant, across repaints
const offen = new Set<string>(), ganz = new Set<string>();
export const blickOffen = (key: string): boolean => offen.has(key);

/** one row: the word, the value (one or two lines, or chips), the arrow; a row with an arrow is a button that opens the parts at `teil` */
function zeile(wort: string, wert: (Node | string)[], titel: string, klick: (() => void) | null, cls = "bbrow"): HTMLElement {
  const r = mk(klick ? "button" : "div", cls);
  if (klick) { (r as HTMLButtonElement).type = "button"; r.addEventListener("click", klick); }
  r.appendChild(mk("span", "bbk", wort));
  const v = mk("span", "bbv");
  v.append(...wert);
  r.appendChild(v);
  r.appendChild(mk("span", "bbpfeil", klick ? "›" : ""));
  if (titel) r.title = titel;
  return r;
}
const eins = (text: string, cls = "bbv1"): HTMLElement => mk("span", cls, text);

// --- the four rows ---
function agentZeile(k: FassungKurz): { wert: (Node | string)[]; titel: string } {
  const effort = k.effort ?? k.effortLaeuft;
  const modell = k.modell ? modelName(k.modell) : `model ${NICHT}`;
  return {
    wert: [eins(`${modell} · ${effort ?? `effort ${NICHT}`}`), eins(`${harnessWort(k.harness)} · ${k.modus ?? `mode ${NICHT}`}`, "bbv2")],
    titel: [k.modell ? `Model: ${k.modell}` : "No model chosen at the start: the harness or your own settings decide",
      k.effort ? `Effort: ${k.effort}, set at the start` : k.effortLaeuft ? `Effort: ${k.effortLaeuft}, as the conversation runs it — none was set at the start`
        : "No effort set at the start, and the conversation names none yet",
      k.modus ? `Permission mode: ${k.modus}` : "Fleet sets no permission mode for this session"].join("\n"),
  };
}
function rolleZeile(k: FassungKurz): { wert: (Node | string)[]; titel: string } {
  const mehr = k.rechteMehr > 0 ? `+${mehrzahl(k.rechteMehr, "right")}` : "";
  const zweite = [k.rolle?.satz ?? "", mehr].filter(Boolean).join(" · ");
  return {
    wert: [eins(k.rolle?.name ?? KEINE), ...(zweite ? [eins(zweite, "bbv2")] : [])],
    titel: k.rolle ? `Role: ${k.rolle.id}${mehr ? `\n${mehr} beyond the role, granted to this session` : ""}`
      : `No standing role: a free session${mehr ? `\n${mehr} granted to this session` : ""}`,
  };
}
const packName = (p: FassungKurz["packs"][number]): string => p.titel ?? p.id;
function packsZeile(k: FassungKurz): { wert: (Node | string)[]; titel: string } {
  const chips = mk("span", "bbchips");
  for (const p of k.packs) {
    const c = mk("span", "bbchip", packName(p));
    c.title = `${p.id}${p.beleg ? ` · ${p.beleg}` : ""}`;
    chips.appendChild(c);
  }
  return { wert: [eins(k.packs.length ? mehrzahl(k.packs.length, "pack") : "no packs"), ...(k.packs.length ? [chips] : [])],
    titel: "The context packs this session's start carries" };
}
function anZeile(k: FassungKurz): { wert: (Node | string)[]; titel: string } {
  const an = k.berichtetAn;
  return {
    wert: [eins(an ? an.name : NICHT), ...(k.ende ? [eins(k.ende, "bbv2")] : [])],
    titel: an ? (an.slot === null ? "It reports to you, in its pane" : `It reports to slot ${an.slot}`) : "Fleet knows no one this session reports to",
  };
}

// --- the five parts ---
const abschnitt = (teile: readonly UmfeldTeil[], teil: string, id: string): UmfeldAbschnitt[] =>
  teile.find((t) => t.id === teil)?.abschnitte.filter((a) => a.id === id) ?? [];
const kB = (b: number): string => b < 1000 ? `${b} B` : `${(b / 1000).toFixed(1)} kB`;
const titelVon = (a: UmfeldAbschnitt | undefined): string => a ? [a.text ?? a.grund ?? "", a.quelle ? `Source: ${a.quelle}` : ""].filter(Boolean).join("\n\n") : "";

function teileBox(d: BlickDaten, o: BlickOrt): HTMLElement {
  const { kurz: k, teile } = d;
  const box = mk("div", "bbteile");
  const kopf = (wort: string, id: string) => { const h = mk("div", "bbteilkopf", wort); h.dataset.teil = id; box.appendChild(h); };
  const reihe = (wort: string, wert: (Node | string)[], titel = "") => box.appendChild(zeile(wort, wert, titel, null, "bbrow bbteilrow"));

  kopf("Who", "wer");
  reihe("Harness", [harnessWort(k.harness)]);
  reihe("Model", [`${k.modell ? modelLabel(k.modell) : NICHT} · effort ${k.effort ?? (k.effortLaeuft ? `${k.effortLaeuft} (running)` : NICHT)}`], k.modell ?? "");
  const ordner = abschnitt(teile, "wer", "ordner")[0];
  if (ordner?.text) reihe("Folder", [ordner.text.split(" — ")[0]!], titelVon(ordner));

  kopf("Start", "aufgabe");
  const aufgabe = abschnitt(teile, "aufgabe", "aufgabe").filter((a) => a.text);
  const erste = aufgabe.map((a) => a.text!.trim()).join("\n\n");
  if (erste) {
    const key = `${o.key}:aufgabe`;
    const t = mk("button", `bbnachricht${ganz.has(key) ? " ganz" : ""}`, erste);
    t.type = "button";
    t.title = ganz.has(key) ? "Show less" : "Show the whole first message";
    t.addEventListener("click", () => {
      if (ganz.has(key)) ganz.delete(key); else ganz.add(key);
      t.classList.toggle("ganz", ganz.has(key));
      t.title = ganz.has(key) ? "Show less" : "Show the whole first message";
    });
    reihe("First message", [t]);
  } else reihe("First message", [eins("none held", "bbleer")], titelVon(abschnitt(teile, "aufgabe", "aufgabe")[0]));

  kopf("Reads", "liest");
  reihe("Role", [k.rolle ? k.rolle.name : KEINE], titelVon(abschnitt(teile, "liest", "rolle")[0]));
  const packs = mk("span", "bbliste");
  k.packs.forEach((p, i) => {
    packs.append(`${i ? ", " : ""}${packName(p)}`);
    if (p.beleg === "proven") packs.appendChild(mk("span", "bbbeleg", " proven"));
  });
  reihe("Packs", k.packs.length ? [packs] : ["none"]);
  const zweck = [...abschnitt(teile, "liest", "zweck"), ...abschnitt(teile, "liest", "eigenes")].find((a) => a.text);
  reihe("Purpose", [zweck ? "written" : "none written"], titelVon(zweck));
  const regeln = abschnitt(teile, "liest", "projektregeln")[0];
  const dateien = regeln?.dateien ?? [];
  reihe("Rules", [dateien.length ? dateien.map((f) => `${f.pfad.split("/").pop()} · ${kB(f.bytes)}`).join(", ") : "none"], titelVon(regeln));

  kopf("May", "darf");
  reihe("Mode", [k.modus ?? NICHT]);
  const rechte = abschnitt(teile, "darf", "darf")[0];
  const erstes = (rechte?.text ?? "").split("\n")[0]!;
  reihe("In Fleet", [erstes.includes("): ") ? erstes.slice(erstes.indexOf("): ") + 3) : erstes || NICHT], titelVon(rechte));
  const werkzeuge = abschnitt(teile, "darf", "werkzeuge")[0];
  const tools = (werkzeuge?.text ?? "").split("\n")[0]!.replace(/^--tools\s+/, "");
  if (tools) reihe("Tools", [TOOLS_WORT[tools] ?? tools.replace(/,(?=\S)/g, ", ")],
    TOOLS_WORT[tools] ? [`Fleet's start line ${TOOLS_WORT[tools] === "all built-in" ? "gives no --tools list: Claude Code brings all its built-in tools" : "turns every built-in tool off"}`,
      werkzeuge?.quelle ? `Source: ${werkzeuge.quelle}` : ""].filter(Boolean).join("\n\n") : titelVon(werkzeuge));

  kopf("Works with", "arbeitet");
  reihe("Reports to", [k.berichtetAn ? `${k.berichtetAn.name}${k.berichtetAn.slot !== null ? ` · Slot ${k.berichtetAn.slot}` : ""}` : NICHT]);
  reihe("Delivery", [o.zustellung === "gebuendelt" ? "by mailbox, bundled" : "by mailbox, direct"]);
  reihe("Ends", [k.ende ?? NICHT], titelVon(abschnitt(teile, "arbeitet", "schwelle")[0]));
  if (o.fuss) { const f = mk("div", "bbfuss"); o.fuss(f); box.appendChild(f); }
  return box;
}

/** the box under the session's name; `null` while the Fassung is not read yet draws the four words with „reading…“, so nothing moves when it comes */
export function blickBox(d: BlickDaten | null, o: BlickOrt): HTMLElement {
  const box = mk("div", "bblick");
  box.dataset.key = o.key;
  const auf = offen.has(o.key);
  let teileEl: HTMLElement | null = null;
  const alle = mk("button", "bballe");
  const zeige = (an: boolean, teil?: string) => {
    if (!d) return;
    if (an) offen.add(o.key); else offen.delete(o.key);
    alle.setAttribute("aria-expanded", String(an));
    alle.classList.toggle("on", an);
    if (an && !teileEl) { teileEl = teileBox(d, o); box.appendChild(teileEl); }
    if (!an && teileEl) { teileEl.remove(); teileEl = null; }
    if (an && teil) teileEl?.querySelector(`[data-teil="${teil}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const z = d ? { agent: agentZeile(d.kurz), rolle: rolleZeile(d.kurz), packs: packsZeile(d.kurz), an: anZeile(d.kurz) } : null;
  const leer = { wert: [eins("reading…", "bbv1 bbleer")], titel: "" };
  box.append(
    zeile("Agent", (z?.agent ?? leer).wert, z?.agent.titel ?? "", d ? () => zeige(true, "wer") : null),
    zeile("Role", (z?.rolle ?? leer).wert, z?.rolle.titel ?? "", d ? () => zeige(true, "liest") : null),
    zeile("Reads", (z?.packs ?? leer).wert, z?.packs.titel ?? "", d ? () => zeige(true, "liest") : null),
    zeile("Reports to", (z?.an ?? leer).wert, z?.an.titel ?? "", d ? () => zeige(true, "arbeitet") : null),
  );
  alle.type = "button";
  alle.append(mk("span", "bballew", "All five parts"), mk("span", "bballeh", d ? `start ${d.hash.slice(0, 8)}` : ""), mk("span", "bbpfeil", "›"));
  alle.title = "Who · Start · Reads · May · Works with — what this session was started with";
  alle.disabled = !d;
  alle.addEventListener("click", () => zeige(!offen.has(o.key)));
  box.appendChild(alle);
  if (auf) zeige(true);
  return box;
}
