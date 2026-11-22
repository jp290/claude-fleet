// THE CHOICES OF THE START WINDOW (src/start-fenster.ts), without DOM: what the user picks on top of `claude` by hand, how the
// preview door and the start door read it, and what differs from normal. Normal is the empty choice: the door sets nothing, and the
// session starts like `claude` in that folder (server/eigenes-setup.ts#EIGENES_SETUP_MINIMUM). The field names are the doors'
// (server.ts#startVonAdresse for the preview, the open and branch doors for the start).
import { agentWort } from "./k15-agent";
import { RECHT_WAS } from "../server/tuer-rechte";
import type { RechtId } from "../session-rechte";
export type Stufe = "lesen" | "bauen" | "landen" | "deployen";
export interface Wahl {
  // the harness it starts on (GET /api/harnesses), by the server's id; null = the default adapter (Claude Code), which the door keeps as "no
  // harness chosen" (server.ts#harnessIdOf). Model and effort are judged BY this harness, so a choice of another one clears them
  harness: string | null;
  model: string | null; effort: string | null; permissionMode: string | null;
  // PLAN FIRST (owner 25.10. 19:50: „[Zitat entfernt]“ a switch of its own beside „[Zitat entfernt]“): it starts in Claude Code's plan mode, and the
  // door reads it as permissionMode "plan"; Asks you keeps its own choice
  planFirst: boolean;
  // off = weglassen.claudeMd + rules: the owner's ~/.claude/CLAUDE.md and ~/.claude/rules stay out
  eigeneRegeln: boolean;
  // off = notizbuch "aus": Claude Code's memory of this folder stays out
  gedaechtnis: boolean;
  // off = weglassen.hooks (they go only all together)
  hooks: boolean;
  pluginsAus: string[]; agentenAus: string[];
  // THE MCP SERVERS IT MAY NOT USE (owner 26.10.: the servers at one place, Connectors as a choice), by Claude Code's key
  // (claude_ai_Gmail, plugin_playwright_playwright): weglassen.mcp denies their tools; the server itself still starts (server/weglassen.ts)
  mcpAus: string[];
  // the built-in tools it may use; null = all of them
  tools: string[] | null;
  // the first message, typed into the pane once Claude Code is ready; null = none, "" = switched on and still empty
  aufgabe: string | null;
  // bibliothek: all of Fleet's library (an agent saved before its packs came one by one); rechte: the level of its rights
  // `recht`: the single rights the person gave on the agent's page, beside the level; they stay through a change of the model or the level, and go with the switch of the stone
  bibliothek: boolean; rechte: Stufe | null; recht: string[];
  // THE CONTEXT PACKS IT GETS, one by one (owner 25.10.: „[Zitat entfernt]“): null = as this place gives them
  // (Fleet's repo: its library; elsewhere none), a list = exactly these, from Fleet's library and the packs sessions wrote
  // (server/eigene-packs.ts); the door takes the list as `bibliothek` (server/sitz-wissen.ts#bibliothekDerTuer)
  packs: string[] | null;
  // a board name for its own branch (POST /api/branches, then /api/branches/open); null = it works in the checkout
  branch: string | null;
  // its own notebook, one per branch; the door takes it only with a branch of its own
  notizbuch: boolean;
  schwelle: number | null;
  // A SLIM START (server/schlank-am-board.ts): a new free session on Claude Code opens with it on and leaves out only dead weight, the
  // built-in tools no seat uses and the topic packs the place gives; each part the choice names holds. false = as every saved agent starts
  schlank: boolean;
}
export const NORMAL: Readonly<Wahl> = Object.freeze({ harness: null, model: null, effort: null, permissionMode: null, planFirst: false, eigeneRegeln: true, gedaechtnis: true,
  hooks: true, pluginsAus: [], agentenAus: [], mcpAus: [], tools: null, aufgabe: null, bibliothek: false, rechte: null, recht: [], packs: null, branch: null, notizbuch: false,
  schwelle: null, schlank: false });
export const normal = (): Wahl => ({ ...NORMAL, pluginsAus: [], agentenAus: [], mcpAus: [] });

// what each level blocks at the start (session-rechte.ts#RECHTE_BEFEHLE): editing files, landing, deploying, throwing a working copy
// away; its shell stays free, so it can still run commands and commit
export const STUFEN: readonly { id: Stufe; wort: string; satz: string }[] = [
  { id: "lesen", wort: "Looks only", satz: "Can't edit files, land or deploy; its shell commands still run." },
  { id: "bauen", wort: "Builds", satz: "Edits files and commits; you land its work." },
  { id: "landen", wort: "May land", satz: "Edits files and may land its work itself." },
  { id: "deployen", wort: "May deploy", satz: "May also redeploy Fleet and throw working copies away." },
];
export const MODI: readonly { id: string | null; wort: string; satz: string }[] = [
  { id: null, wort: "Your setting", satz: "Fleet sets no mode; it starts as your Claude Code is set." },
  { id: "manual", wort: "Before changes", satz: "Asks you before every change it makes." },
  { id: "acceptEdits", wort: "Before commands", satz: "Edits files on its own; asks before commands." },
  { id: "auto", wort: "On its own", satz: "Works on its own; a safety check stops risky steps." },
  { id: "plan", wort: "Only plans", satz: "Only plans, and changes nothing." },
  { id: "dontAsk", wort: "Never asks", satz: "Never asks; what isn't allowed is refused." },
  { id: "bypassPermissions", wort: "No limits", satz: "Never asks; only deny rules still stop it." },
];
// WHAT HOLDS WITHOUT A CHOICE (W3 Auftrag 21, Queue ae423df4): the mode the start brief names (darf/modus, server/fassung-umfeld.ts#eigenerStartModus),
// as "On its own · your setting"; when it names none, "Your setting" and never an assumed Manual (the window said "Before changes" while the seat ran in auto)
export function ohneWahl(wirk: string | null): { id: string | null; wort: string; satz: string; label: string } {
  const m = MODI.find((x) => x.id !== null && x.id === wirk) ?? MODI[0]!;
  return { ...m, label: m.id === null ? m.wort : `${m.wort} · your setting` };
}
// ASKS YOU OFFERS FOUR (owner 25.10. 19:50): when it stops to ask; planning is „[Zitat entfernt]“. No limits is a fifth, only as a choice and never as a default
// (owner 1.11.: „[Zitat entfernt]“)
export const FRAGT: readonly string[] = ["manual", "acceptEdits", "auto", "dontAsk", "bypassPermissions"];

function weglassen(w: Wahl): Record<string, unknown> | null {
  const o: Record<string, unknown> = {};
  if (!w.eigeneRegeln) { o.claudeMd = true; o.rules = true; }
  if (!w.hooks) o.hooks = true;
  if (w.pluginsAus.length) o.plugins = [...w.pluginsAus];
  if (w.agentenAus.length) o.agents = [...w.agentenAus];
  if (w.mcpAus.length) o.mcp = [...w.mcpAus];
  return Object.keys(o).length ? o : null;
}
// the fields both doors share; the notebook only where a branch carries it. Packs chosen one by one go as a list (`bibliothek`,
// „only these packs“), none of them as false
function felder(w: Wahl, mitBranch: boolean): Record<string, unknown> {
  const wg = weglassen(w);
  const liste = w.packs ? (w.packs.length ? [...new Set(w.packs)] : false) : null;
  const modus = w.planFirst ? "plan" : w.permissionMode;
  return { ...(modus ? { permissionMode: modus } : {}), ...(wg ? { weglassen: wg } : {}),
    ...(w.tools ? { tools: [...w.tools] } : {}), ...(!w.gedaechtnis ? { notizbuch: "aus" } : mitBranch && w.notizbuch ? { notizbuch: "branch" } : {}),
    ...(w.rechte ? { rechte: { stufe: w.rechte, an: [], aus: [], ...(w.recht.length ? { recht: [...w.recht] } : {}) } } : {}), ...(liste !== null ? { bibliothek: liste } : w.bibliothek ? { bibliothek: true } : {}),
    ...(w.schwelle !== null ? { schwelle: w.schwelle } : {}), ...(w.schlank && !harnessWahl(w) ? { schlank: true } : {}) };
}
// THE PREVIEW: the query fields of GET /api/founding-plan (server.ts#startVonAdresse) for this choice; a branch's notebook has no
// preview here (the door needs the branch's own worktree), so it stays out of it
export function vorschau(w: Wahl): Record<string, string> {
  const f = felder(w, false), q: Record<string, string> = {}, h = harnessWahl(w);
  if (h) q.harness = h;
  if (w.model) q.model = w.model;
  if (w.effort) q.effort = w.effort;
  for (const [k, v] of Object.entries(f)) q[k] = typeof v === "string" ? v : Array.isArray(v) ? v.join(",") : JSON.stringify(v);
  return q;
}
// THE THREE BESIDE THE CHOICE, AS BOTH START DOORS TAKE THEM (src/start-tuer.ts#Dreier: /api/slots/:id/open and /api/branches/open): the
// harness first — it is what the model and the effort are judged by —, then what only it can hold. A start that showed another harness
// than this would be a start of another agent, so the window sends exactly what its picker shows
export function dreier(w: Wahl): { harness?: string; model?: string; effort?: string } {
  const h = harnessWahl(w);
  return { ...(h ? { harness: h } : {}), ...(w.model ? { model: w.model } : {}), ...(w.effort ? { effort: w.effort } : {}) };
}
// THE START: the body fields beside cwd/plan/fassung, for the open door or the branch door
export function tuer(w: Wahl): Record<string, unknown> {
  const f = felder(w, w.branch !== null);
  const ziel = w.aufgabe?.trim();
  return { ...f, ...(ziel ? { goal: ziel } : {}) };
}

// THE CONTEXT PACKS IT GETS: the list it carries, else the library whole (an agent saved before packs came one by one), else what the place
// gives. A pack that takes another's place (trigger seat-choice, `statt`) never comes with it: the server drops the replaced one
// (server/sitz-wissen.ts#bibliothekGewaehlt), and so does this
export interface PackPlatz { id: string; statt?: string }
export function packsAktiv(w: Wahl, ort: readonly string[], ganz: readonly string[], katalog: readonly PackPlatz[]): string[] {
  const liste = w.packs ?? (w.bibliothek ? [...ganz] : [...ort]);
  const weg = new Set(katalog.flatMap((p) => p.statt && liste.includes(p.id) ? [p.statt] : []));
  return liste.filter((id) => !weg.has(id));
}
// A SWITCH FLIPPED: on takes out the variant it replaces or that replaces it, off brings back the variant this place gives; the list keeps
// `reihe` (the library's order, own packs after it), and the same as the place gives is no choice at all
export function schaltePack(w: Wahl, id: string, ort: readonly string[], ganz: readonly string[], katalog: readonly PackPlatz[], reihe: readonly string[]): void {
  const aktiv = packsAktiv(w, ort, ganz, katalog), an = aktiv.includes(id), statt = katalog.find((p) => p.id === id)?.statt;
  const varianten = new Set([...(statt ? [statt] : []), ...katalog.filter((p) => p.statt === id).map((p) => p.id)]);
  const neu = an ? [...aktiv.filter((x) => x !== id), ...(statt && ort.includes(statt) ? [statt] : [])]
    : [...aktiv.filter((x) => !varianten.has(x)), id];
  setzePacks(w, neu, ort, reihe);
}
// exactly these packs, in the library's order; the same as the place gives is no choice at all
export function setzePacks(w: Wahl, neu: readonly string[], ort: readonly string[], reihe: readonly string[]): void {
  const platz = (x: string) => { const i = reihe.indexOf(x); return i < 0 ? reihe.length : i; };
  const liste = [...new Set(neu)].sort((a, b) => platz(a) - platz(b));
  w.bibliothek = false;
  w.packs = liste.length === ort.length && liste.every((x) => ort.includes(x)) ? null : liste;
}

// WHAT DIFFERS FROM NORMAL, one entry per choice, in the order the window shows them: + added, − left out, ~ changed
export interface Abweichung { id: string; zeichen: "+" | "−" | "~"; wort: string }
// `ort`: the packs this place gives without a choice, and a pack's name as a person reads it
// `platz`: a name the start carries as an empty personal place of an imported file (server/sitz-reise.ts#leererPackPlatzZeile) — it is a place to fill, not a pack
export function abweichungen(w: Wahl, modellWort: (id: string) => string = (x) => x,
  ort: { standard: readonly string[]; wort: (id: string) => string; platz?: (id: string) => boolean } = { standard: [], wort: (x) => x }): Abweichung[] {
  const D: Abweichung[] = [];
  // another harness is another program, not a setting of Claude Code: it stands first among the changes (src/k15-agent.ts#agentWort)
  const h = harnessWahl(w);
  if (h) D.push({ id: "harness", zeichen: "~", wort: `Harness: ${agentWort(h)}` });
  if (w.model || w.effort) D.push({ id: "model", zeichen: "~", wort: `Model: ${w.model ? modellWort(w.model) : "your default"}${w.effort ? `, ${w.effort} effort` : ""}` });
  if (!w.eigeneRegeln) D.push({ id: "rules", zeichen: "−", wort: "Your rules left out" });
  if (!w.gedaechtnis) D.push({ id: "memory", zeichen: "−", wort: "Memory off" });
  const aus = w.pluginsAus.length + w.agentenAus.length + toolsAus(w.tools);
  if (aus) D.push({ id: "skills", zeichen: "~", wort: `Skills & tools: ${aus} out` });
  if (w.mcpAus.length) D.push({ id: "connectors", zeichen: "−", wort: `Connectors: ${w.mcpAus.length} left out` });
  if (w.permissionMode) D.push({ id: "permissions", zeichen: "~", wort: `Asks you: ${MODI.find((m) => m.id === w.permissionMode)?.wort ?? w.permissionMode}` });
  if (w.planFirst) D.push({ id: "plan", zeichen: "+", wort: "Plan first" });
  if (!w.hooks) D.push({ id: "hooks", zeichen: "−", wort: "Hooks off" });
  if (w.aufgabe !== null) D.push({ id: "task", zeichen: "+", wort: "First task" });
  if (w.bibliothek && w.packs === null) D.push({ id: "knowledge", zeichen: "+", wort: "Fleet's library" });
  if (w.packs) {
    for (const id of w.packs) if (!ort.standard.includes(id))
      D.push({ id: `pack:${id}`, zeichen: "+", wort: ort.platz?.(id) ? `Empty place: ${id} — yours to fill` : `Context pack: ${ort.wort(id)}` });
    for (const id of ort.standard) if (!w.packs.includes(id)) D.push({ id: `pack:${id}`, zeichen: "−", wort: `Context pack: ${ort.wort(id)}` });
  }
  if (w.rechte) D.push({ id: "rights", zeichen: "+", wort: ["Rights: " + (STUFEN.find((s) => s.id === w.rechte)?.wort ?? w.rechte), ...erbetenWorte({ recht: w.recht })].join(" · ") });
  if (w.branch !== null) D.push({ id: "branch", zeichen: "+", wort: "Branch & land" });
  if (w.branch !== null && w.notizbuch) D.push({ id: "notebook", zeichen: "+", wort: "Own notebook" });
  if (w.schwelle !== null) D.push({ id: "succession", zeichen: "~", wort: `Succession at ${w.schwelle} %` });
  return D;
}
// Claude Code's built-in tools that stand at the start with their schema, as measured in .fleet/werkzeug-schemas.json (claude 2.1.309,
// 23.10.); the others stand there by name only and load through ToolSearch
export const TOOLS: readonly string[] = ["Artifact", "SendFeedback", "Workflow", "AskUserQuestion", "Agent", "ScheduleWakeup", "Bash",
  "ReportFindings", "Read", "Skill", "ToolSearch", "ListAgents", "Edit", "Write"];
// how many of them a tool list leaves out: a list may also name tools that stand by name only (a slim start's, .fleet/sitz-werkzeuge.json)
export const toolsAus = (tools: readonly string[] | null): number => tools ? TOOLS.filter((t) => !tools.includes(t)).length : 0;

// A SAVED AGENT (server/agenten.ts) carries its choices under the doors' names. What the window can set comes back as a Wahl; what it
// can't (a role, a profile, a seat of the old window, an agent file, an imported file's extras) stays in `fremd`, and such an agent
// starts whole, by its id. A task is never part of an agent: it comes at the door.
export function wahlenVon(w: Wahl): Record<string, unknown> {
  const h = harnessWahl(w);
  return { ...(h ? { harness: h } : {}), ...(w.model ? { model: w.model } : {}), ...(w.effort ? { effort: w.effort } : {}), ...felder(w, true) };
}
// was der Standard ist: die Tür hält "no harness chosen" als eins, nicht als zwei, die auseinanderlaufen (server.ts#harnessIdOf)
const STD_HARNESS = "claude";
// the harness as a choice: the standard adapter is no choice at all
const harnessWahl = (w: Wahl): string | null => !w.harness || w.harness === STD_HARNESS ? null : w.harness;
const STUFE_IDS: readonly string[] = STUFEN.map((s) => s.id);
const packIds = (v: unknown): string[] | null => Array.isArray(v)
  && v.every((x) => typeof x === "string" || !!x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string")
  ? v.map((x) => typeof x === "string" ? x : (x as { id: string }).id) : null;
const texte = (v: unknown): string[] | null => Array.isArray(v) && v.every((x) => typeof x === "string") ? [...v] as string[] : null;
export function wahlAus(wahlen: Record<string, unknown>): { wahl: Wahl; fremd: string[] } {
  const w = normal(), fremd: string[] = [];
  for (const [k, v] of Object.entries(wahlen)) {
    if (v === undefined || v === null) continue;
    if (k === "harness" && typeof v === "string") w.harness = !v || v === STD_HARNESS ? null : v;
    else if (k === "model" && typeof v === "string") w.model = v;
    else if (k === "effort" && typeof v === "string") w.effort = v;
    else if (k === "permissionMode" && v === "plan") w.planFirst = true;
    else if (k === "permissionMode" && typeof v === "string") w.permissionMode = v;
    else if (k === "tools" && texte(v)) w.tools = texte(v);
    // true: the library whole, as an agent saved before 25.10. carries it; false: no packs at all, wherever it starts
    else if (k === "bibliothek" && v === true) w.bibliothek = true;
    else if (k === "bibliothek" && v === false) w.packs = [];
    // a list: exactly these packs, as it was saved (an agent saved with its packs came back as foreign, held whole, until 25.10.)
    // ...whose entries are ids or { id, way } (the way the seat it was saved from had, server/sitz-wissen.ts#listeMitWegen)
    else if (k === "bibliothek" && packIds(v)) w.packs = packIds(v);
    else if (k === "schwelle" && typeof v === "number") w.schwelle = v;
    else if (k === "schlank" && typeof v === "boolean") w.schlank = v;
    else if (k === "notizbuch" && v === "aus") w.gedaechtnis = false;
    else if (k === "notizbuch" && v === "branch") w.notizbuch = true;
    else if (k === "rechte" && v && typeof v === "object" && STUFE_IDS.includes(String((v as Record<string, unknown>).stufe))
      && !texte((v as Record<string, unknown>).an)?.length && !texte((v as Record<string, unknown>).aus)?.length) {
      w.rechte = (v as { stufe: Stufe }).stufe;
      w.recht = texte((v as Record<string, unknown>).recht) ?? [];
    }
    else if (k === "weglassen" && v && typeof v === "object") {
      const o = v as Record<string, unknown>, rest = Object.keys(o).filter((x) => !["claudeMd", "rules", "hooks", "plugins", "agents", "mcp"].includes(x));
      if (rest.length || (o.claudeMd === true) !== (o.rules === true)) { fremd.push(k); continue; }
      if (o.claudeMd === true) w.eigeneRegeln = false;
      if (o.hooks === true) w.hooks = false;
      w.pluginsAus = texte(o.plugins) ?? [];
      w.agentenAus = texte(o.agents) ?? [];
      w.mcpAus = texte(o.mcp) ?? [];
    } else fremd.push(k);
  }
  return { wahl: w, fremd };
}
// the same agent, field by field (the window's „not saved yet“); a task and a branch come at the door, beside any agent
export const gleich = (a: Wahl, b: Wahl): boolean => JSON.stringify(wahlenVon(a)) === JSON.stringify(wahlenVon(b));

// ---------- an agent with a purpose of its own (agentMd): the window can't edit it, but it must not lose it ----------
export interface ZweckText { titel: string; text: string; profil: string }
/** What a save sends: the choices of the window and the purpose the agent carries, so a copy or a changed agent keeps it. */
export function speicherBody(name: string, w: Wahl, zweck: ZweckText | null): Record<string, unknown> {
  return { name, wahlen: wahlenVon(w), ...(zweck ? { agentMd: { titel: zweck.titel, text: zweck.text, profil: zweck.profil } } : {}) };
}
/** A start of choices that differ from the saved agent would leave its purpose behind: the start waits for the save. */
export const ZWECK_ERST_SPEICHERN = "Save the change first: this agent carries a purpose, and a start with a changed choice would leave it behind.";
export function zweckHaelt(zweck: ZweckText | null, alsGespeicherterAgent: boolean): string | null {
  return zweck && !alsGespeicherterAgent ? ZWECK_ERST_SPEICHERN : null;
}

// ---------- a file asks, it gives nothing (Stück 5, Punkte 3, 5 and 6) ----------
/** The rights a file asks for, in words for the person: the level, then each right. `erbeten` is the rights object as the file wrote it. */
/** the deckel's command ids (session-rechte.ts#RECHTE_BEFEHLE) in the window's English — a position whose file asks a level over „bauen“
 *  names exactly these (Zeile 306b), never a raw German id */
const BEFEHL_WAS: Readonly<Record<string, string>> = { dateien: "edit files", landen: "land its work", deploy: "redeploy Fleet", verwerfen: "throw working copies away" };
export function erbetenWorte(erbeten: Record<string, unknown> | null | undefined): string[] {
  if (!erbeten) return [];
  const stufe = STUFEN.find((x) => x.id === erbeten.stufe);
  const recht = Array.isArray(erbeten.recht) ? erbeten.recht.filter((x): x is string => typeof x === "string") : [];
  return [...(stufe && recht.length === 0 ? [stufe.wort.toLowerCase()] : []), ...recht.map((r) => RECHT_WAS[r as RechtId] ?? BEFEHL_WAS[r] ?? r)];
}
// ZEILE 191: the role a saved agent's start carries at the doors. server/agenten.ts#agentAnDerTuer passes `rolle` through for one
// of the owner's own and refuses it for one imported or saved from a seat („[Zitat entfernt]“) — so a copy of Fleet's own
// role starts with it while its page said „[Zitat entfernt]“. Null where the doors refuse the role or none is carried.
export const rolleImStart = (a: { readonly wahlen: Record<string, unknown>; readonly importiert?: true; readonly vonSitz?: number } | null): string | null => {
  if (!a || a.importiert === true || typeof a.vonSitz === "number") return null;
  const r = a.wahlen.rolle;
  return typeof r === "string" && r ? r : null;
};
/** THE BANNER OF A SAVED AGENT OPENED WHOLE (start-fenster.ts#banner, its `fremd` branch): the head and the sentence about its
 *  start — what the start carries, in one sentence (Zeile 191). `eingebaut` is Fleet's own role itself, which opens no page of
 *  its own; its words stand in case it ever does. `stein` says the role stone stands in THIS start in THIS folder (the
 *  Fassung's "liest › rolle" with text) — without it a saved role id says the plain words, whatever the shelf makes of it. */
export function gespeichertSatz(a: { readonly name: string; readonly wahlen: Record<string, unknown>; readonly importiert?: true; readonly vonSitz?: number;
  readonly rolleLabel?: string | null } | null,
  eingebaut = false, stein = false): { kopf: string; satz: string } {
  const rolle = rolleImStart(a);
  if (a && eingebaut) return { kopf: `${a.name}: a role of Fleet's`, satz: "It reads its role, Fleet's direction and your corrections, and its role sets how it works. " };
  // ZEILE 191: the page says exactly what THIS agent in THIS folder will carry — the role sentence only where the stone
  // stands in the Fassung the door takes (src/start-fenster.ts#banner reads it from the preview), and the role by its
  // name for the person, never the raw id (Zeile 151). No mode and no first message are promised: a shelf role carries
  // neither here (server/setup-datei.ts#SetupRole) — only Fleet's own role, the branch above, starts with both. Where the
  // stone doesn't stand — the saved id names no shelf role, or Fleet's own tree starts a Claude seat without agent
  // stones — the plain words hold (server.ts#agentSteineFuer, fassungFuerSlot's "liest › rolle").
  if (a && rolle && stein && a.rolleLabel) return { kopf: `${a.name}: starts with its role`,
    satz: `It starts with the role „${a.rolleLabel}“ and reads its start text. ` };
  return { kopf: `${a?.name ?? "The agent"}: starts as it was saved`, satz: "It brings what it carries whole. " };
}
/** GIVE THE RIGHTS A FILE ASKED FOR (Zeile 309): the saved side takes them whole; on the page the named rights arrive and the level
 *  follows only where the person had not changed it — a level they chose and have not saved stays theirs, never silently reset. */
export function rechteGegeben(wahl: Wahl, basis: Wahl, gegeben: { rechte: Stufe | null; recht: readonly string[] }): void {
  const stufeUnveraendert = wahl.rechte === basis.rechte;
  // Zeile 309-recht: dieselbe Regel für die einzelnen Rechte — eine Liste, die die Person auf der Seite änderte und noch nicht
  // speicherte, bleibt ihre; nur eine unberührte folgt dem, was sie gab
  const rechtUnveraendert = JSON.stringify(wahl.recht) === JSON.stringify(basis.recht);
  basis.rechte = gegeben.rechte; basis.recht = [...gegeben.recht];
  if (stufeUnveraendert) wahl.rechte = gegeben.rechte;
  if (rechtUnveraendert) wahl.recht = [...gegeben.recht];
}
/** An agent from a foreign file asks first: where the file says auto or nothing, the window shows what the start does (manual). True when it changed the choice. */
const WEITER_ALS_MANUAL: readonly string[] = ["dontAsk", "acceptEdits", "auto", "bypassPermissions"];
/** What the import preview says of the mode a file names: an agent from a file never starts wider than manual, so the preview names what it will do, not what the file wants. */
export function modusWort(modus: string): string {
  return WEITER_ALS_MANUAL.includes(modus) ? `the file names ${modus}; it starts in manual until you change that` : `starts in ${modus}`;
}
export function fragtErstWahl(w: Wahl, fragtErst: boolean): boolean {
  if (!fragtErst || (w.permissionMode !== null && !WEITER_ALS_MANUAL.includes(w.permissionMode)) || w.planFirst) return false;
  w.permissionMode = "manual";
  return true;
}
/** The hash line of a setup file, in the share preview and in the import preview alike: it says what the hash is for. The hash is the first 12 characters of the file's own. */
export function hashWort(hash: string): string {
  return `setup hash ${hash.slice(0, 12)} — the same hash in another Fleet means the same setup`;
}
/** The setup hash a file carries, or null when it carries none. */
export function dateiHash(datei: unknown): string | null {
  const h = datei && typeof datei === "object" ? (datei as { setupHash?: unknown }).setupHash : null;
  return typeof h === "string" && h ? h : null;
}
/** The line under a pack in the share preview: where it goes and why. */
export function packWort(p: { reist: boolean; marke: "shared" | "personal" | "unmarked"; quelle: "own" | "library" | "carried" }): string {
  if (p.reist) return p.quelle === "own" ? "travels with its text" : p.quelle === "carried" ? "came with a file you imported, travels with its text" : "from Fleet's library, travels with its text";
  if (p.marke === "unmarked") return "written before packs could travel, so it stays home until you free it";
  return p.quelle === "own" ? "marked personal: stays home, an empty place for whoever imports the file" : "personal: stays home, an empty place in the file";
}
