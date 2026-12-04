// EIN SETUP, EINE DATEI (docs/start/direction.md Schritt 3; docs/start/system-concept.md, „The base system“).
// Diese Datei ist die eine reisende Form: `fleet-setup/1` mit Sitzen, Kanten und Bausteinen (Packs, Konzepten, Rollen).
// Sie baut auf den vorhandenen Speichern auf (server/agenten.ts, server/k15-speicher.ts, server/sitz-reise.ts):
// Agent, Profil und Konstellation werden beim Export zu einem Objekt, beim Import wieder in die vorhandenen Formen
// geschrieben. Kein neuer Startpfad, keine Migration. Die Bausteine liegen in einem Regal im Zustandsverzeichnis;
// das Regal hält nur Blöcke, nie Sitze oder Kanten.
//
// DIE MARKE „personal“ STEHT AM WISSEN: ein persönlicher Pack, ein persönliches Konzept oder eine persönliche Notiz
// reist als leerer Platz (`text: null, hash: null, personal: true`), nie als Text. Die alten Listen (src/sitz.ts
// #PERSOENLICH, NOTIZ_TEILBAR) sind nur noch der Leseschim für alte Bestände.
//
// DIE KETTE IST REIN (Runde 3): Import und Kopie legen den Ursprung ab (`server/agenten.ts#herkunftAusDatei`), ein Export
// rechnet `derivedFrom`/`derivedFromLine` aus Ursprung und aktuellem Körper (`ketteFuerExport`), ein Speichern schreibt
// keinen Link. Der Setup-Hash dieses Schritts ist der kanonische Hash des Setup-Körpers; die zwei finalen Hashes sind
// Schritt 4, und diese Datei lässt ihnen den Körper und die Felder bereit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CONTEXT_PACKS } from "../context-packs";
import { PROFILE0, exportObjekt, type Konst, type Profil, type Quelle } from "../src/k15-entwurf-modell";
import { importKonst } from "../src/k15-import";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import { frontMatterFlag, istPersoenlich, notizbuchUrteil, persoenlichFund, rechteGedeckelt, type ProbePfad } from "../src/sitz";
import { exportTor, feldAus, type ExportTorQuelle } from "./export-tor";
import { istRechtId, istStufe, RECHTE_STANDARD, rechteAus, type Rechte, type RechteStufe, type RechtId } from "../session-rechte";
import { PERMISSION_MODES, type PermissionModeWahl } from "./eigenes-setup";
import { KLASSIFIZIERER_MAX, klassifiziererDerTuer } from "./klassifizierer";
import { AGENT_FORMAT, agentAusDatei, eigenerAgent, eigeneAnsicht, herkunftAusDatei, ketteFuerExport,
  agentText, liesAgenten, packHashesVon, relativerHinweis, schreibAgenten, type Agent, type AgentAnsicht, type Herkunft, type Wahlen } from "./agenten";
import { merkeAenderung } from "./aenderungen";
import { agentMdText } from "./agentmd";
import { PRIVATER_OWNER_PACK_ID, setzePackMarke, type EigenerPack } from "./eigene-packs";
import { merkeFassungen } from "./konst-fassungen";
import { ORCHESTRATOR_PACK_QUELLEN, ORCHESTRATOR_ROLE_PATH, ORCHESTRATOR_START_PATH, readOrchestratorStartParts } from "./orchestrator-start";
import { LANE_ROLE_CARD, MAIN_ROLE_CARD } from "./rollenkarten";
import { RECHT_WAS, ROLLEN_BUENDEL } from "./tuer-rechte";
import { templateErbittet, VORLAGEN, vorlageDatei } from "./vorlagen";
import { eigenerText, packIdsDerListe, packWahlEintraege, type SeatKnowledge, type SeatPack } from "./sitz-wissen";

export const SETUP_FORMAT = "fleet-setup/1";
export const SETUP_ROUTE = "/api/setups";
export const SETUP_SHELF_DATEI = "setup-bausteine.json";
export const MAX_SETUP_SEATS = 24;
const HEX64 = /^[0-9a-f]{64}$/;
const PACK_ID = /^[a-z0-9][a-z0-9._-]{0,79}(?:@[0-9a-f]{8})?$/;
const CONCEPT_ID = /^k-[a-z0-9-]{1,64}$/;
/** ein Konzept in einer älteren Datei kann die alte Kollisionsform `k-x@hash8` tragen (Mängel 299): sie wird gelesen und beim Import normiert */
const CONCEPT_ID_DATEI = /^k-[a-z0-9-]{1,64}(?:@[0-9a-f]{8})?$/;
/** die längste Kennung, die eine Datei trägt: 80 Zeichen und die alte Form `@hash8` */
const MAX_ID_DATEI = 89;
/** die längste Kennung an einem Sitz: ein Pack (src/sitz.ts#PACK_ID), ein Konzept (src/sitz.ts#KONZEPT_ID) */
const MAX_PACK_ID = 80, MAX_KONZEPT_ID = 66;
/** DIE KOLLISIONSFORM (Mängel 297–299): `<id>-<hash8>`, so gekürzt, dass sie unter `max` bleibt, dann `-2`, `-3` … ebenfalls gekürzt. Export und Import
 *  rechnen dieselbe Reihe; die erste freie gilt. */
export const kollisionsKandidaten = (id: string, hash: string | null, max: number): string[] => {
  const h = `-${(hash ?? "personal").slice(0, 8)}`, basis = `${id.slice(0, max - h.length)}${h}`;
  return [basis, ...Array.from({ length: 98 }, (_, i) => `${basis.slice(0, max - String(i + 2).length - 1)}-${i + 2}`)];
};
export const kollisionsId = (id: string, hash: string | null, max: number, vergeben: ReadonlySet<string>): string =>
  kollisionsKandidaten(id, hash, max).find((x) => !vergeben.has(x)) ?? `${id.slice(0, max - 14)}-${Date.now()}`;
/** DIE BAUSTEINE EINES EXPORTS: je (Kennung, Hash) ein Block; die Verweise darauf sind Objekte, die `fertig` umbenennt. Teilen sich zwei Texte eine
 *  Kennung, behält ein persönlicher Platz sie (die Person füllt ihn bei dieser Kennung), sonst der erste, und jeder andere bekommt die Kollisionsform.
 *  Ein Rollenstein, der einen umbenannten Pack liest, bekommt danach seinen Hash neu (roleHash zählt die Kennung). */
export function bausteinSammler() {
  const packs: SetupPack[] = [], concepts: SetupConcept[] = [], refs: SetupKnowledgeRef[] = [];
  const ursprung = new Map<string, string>();
  const add = <B extends SetupPack | SetupConcept>(liste: B[], b: B): SetupKnowledgeRef => {
    if (!liste.some((x) => x.id === b.id && x.hash === b.hash)) liste.push({ ...b });
    const ref: SetupKnowledgeRef = { kind: b.kind, id: b.id, hash: b.hash };
    refs.push(ref);
    return ref;
  };
  return { packs, concepts, ursprung,
    pack: (p: SetupPack): SetupKnowledgeRef => add(packs, p),
    konzept: (c: SetupConcept): SetupKnowledgeRef => add(concepts, c),
    fertig: (roles: SetupRole[]): void => {
      for (const [liste, max] of [[packs, MAX_PACK_ID], [concepts, MAX_KONZEPT_ID]] as const) {
        const vergeben = new Set<string>(liste.map((x) => x.id));
        for (const id of [...vergeben]) {
          const gruppe = (liste as (SetupPack | SetupConcept)[]).filter((x) => x.id === id);
          if (gruppe.length < 2) continue;
          const bleibt = gruppe.find((x) => x.personal === true) ?? gruppe[0]!;
          for (const b of gruppe) if (b !== bleibt) {
            const neu = kollisionsId(id, b.hash, max, vergeben);
            vergeben.add(neu);
            for (const r of refs) if (r.kind === b.kind && r.id === id && r.hash === b.hash) r.id = neu;
            ursprung.set(neu, id);
            b.id = neu;
          }
        }
      }
      for (const r of roles) { const { hash: _h, ...ohne } = r; r.hash = roleHash(ohne); }
    } };
}

const rec = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v)) : null;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
export const hashText = (text: string): string => sha(text);
/** Die Kennung, unter der ein Pack des Regals an einer Tür gewählt wird: die alte Kollisionsform `id@hash8` (Regale vor dieser Korrektur) hat an der Tür keinen
 *  Platz (sie ist auch ein Ordnername unter skills/), dort heißt sie `id-hash8`. Jede andere Kennung bleibt, wie sie ist. */
export const tuerPackId = (id: string): string => id.replace(/@([0-9a-f]{8})$/, "-$1");

// kanonisch: Schlüssel sortiert, Arrays in ihrer Reihenfolge. Dieselbe Form hat schon server/konst-fassungen.ts.
const kanon = (v: unknown): unknown => Array.isArray(v) ? v.map(kanon)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, x]) => [k, kanon(x)])) : v;

export interface SetupQuelle { path: string; anchor: string }
export interface SetupKnowledgeRef { kind: "pack" | "concept"; id: string; hash: string | null }
export interface SetupPack {
  kind: "pack"; id: string; hash: string | null; text: string | null; personal?: true;
  useWhen: string | null; sources: SetupQuelle[]; author?: string; way?: "start" | "skill";
}
export interface SetupConcept {
  kind: "concept"; id: string; version: number | null; hash: string | null; text: string | null; personal?: true;
  author?: string; purpose?: string; validity?: string;
}
export interface SetupNote { id: string; hash: string | null; text: string | null; personal?: true }
export interface SetupNotebook { index: string; notes: SetupNote[]; home: number }
/** Der leere Platz der Richtung: sie gehört der Person, nicht dem geteilten Setup. */
export interface SetupDirection { text: null; personal: true }
/** Der leere Platz des Ordners: wer die Datei annimmt, wählt ihn beim Start. Der Hinweis ist der Pfad relativ zur Sitz-Wurzel des Absenders (null: er lag außerhalb). */
export interface SetupFolder { text: null; personal: true; hint: string | null }
/** EIN ROLLENSTEIN: Starttext, Bundel der Server-Rechte (Schritt 2), die Packs, die die Rolle liest, und sein Hash. */
export interface SetupRole {
  id: string; name: string; hash: string;
  start: { titel: string; text: string };
  rights: RechtId[];
  packs: SetupKnowledgeRef[];
  /** STUFE UND MODUS, DIE EIN TRÄGER DER ROLLE STARTET (Stück S5), wo die Tür keine nennt — null/fehlt: die Tür entscheidet wie bisher. */
  stufe?: RechteStufe | null;
  modus?: PermissionModeWahl | null;
}
export interface SetupSeat {
  id: string; name: string;
  who: { harness: string | null; model: string | null; effort: string | null };
  /** goal: was dem Sitz zuerst gesagt wird (das Ziel seiner Öffnung); die eine Aufgabe mit dem Fertig-wenn bleibt am Setup (`task`) */
  start: { purpose?: { titel: string; text: string }; role?: string; direction?: SetupDirection; ownFile?: { titel: string; text: string }; goal?: string; folder?: SetupFolder;
    /** die Übergabe-Schwelle in Prozent (0 = aus), mit der der Sitz startet; fehlt sie, gilt die der Fleet */
    threshold?: number };
  reads: SetupKnowledgeRef[];
  /** `klassifizierer`: Einträge für den Klassifizierer des Auto-Modus (server/klassifizierer.ts); die Datei erbittet sie, der Empfänger gibt sie selbst */
  may: { rechte: unknown; permissionMode: string | null; plan?: Record<string, unknown>; klassifizierer?: string[] };
  worksWith: { reportsTo?: string };
  notebook: SetupNotebook | null;
}
export interface SetupEdge { from: string; to: string; kind: "reports-to" }
export interface SetupDatei {
  format: typeof SETUP_FORMAT;
  name: string;
  setupHash: string;
  derivedFrom: string | null;
  derivedFromLine: string[];
  seats: SetupSeat[];
  edges: SetupEdge[];
  packs: SetupPack[];
  concepts: SetupConcept[];
  roles: SetupRole[];
  task?: unknown;
  runs?: unknown[];
}
export interface SetupShelf { version: 1; packs: SetupPack[]; concepts: SetupConcept[]; roles?: SetupRole[] }
export interface RoleStein { role: SetupRole; packs: SetupPack[] }

const str = (v: unknown, max: number): string | null => typeof v === "string" && v.length <= max ? v : null;
const hashOrNull = (v: unknown): string | null | undefined => v === null || v === undefined ? null : typeof v === "string" && HEX64.test(v) ? v : undefined;
const noteId = (v: unknown): string | null => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$/.test(v) && v !== "MEMORY.md" ? v : null;

export { relativerHinweis };
/** Die Übergabe-Schwelle, wie die Tür sie liest (server/types.ts#handoverPctOk): 0 oder ein Vielfaches von 5 von 5 bis 95. */
const schwelleOk = (n: unknown): n is number => n === 0 || (typeof n === "number" && Number.isInteger(n) && n >= 5 && n <= 95 && n % 5 === 0);

function quellenAus(v: unknown): SetupQuelle[] | null {
  if (!Array.isArray(v) || v.length > 8) return null;
  const out: SetupQuelle[] = [];
  for (const x of v) {
    const r = rec(x); const path = str(r?.path, 300), anchor = str(r?.anchor, 300);
    if (!r || path === null || anchor === null) return null;
    out.push({ path, anchor });
  }
  return out;
}

/** Der Setup-Körper, den der Hash deckt: alles, was reist und was der Start liest. Ein Baustein geht mit seinem Text-Hash ein und mit jedem
 *  Feld, das den Start formt (Pack: `way`, `useWhen`, Quellen, Autor; Konzept: Autor, Zweck, Geltung); kein Lauf, keine eigene Herkunft. */
export function setupKoerper(d: SetupDatei): Record<string, unknown> {
  return {
    name: d.name,
    seats: d.seats,
    edges: d.edges,
    packs: d.packs.map((p) => ({ kind: "pack", id: p.id, hash: p.hash, personal: p.personal === true,
      way: p.way ?? "start", useWhen: p.useWhen, sources: p.sources, ...(p.author !== undefined ? { author: p.author } : {}) })),
    concepts: d.concepts.map((c) => ({ kind: "concept", id: c.id, version: c.version, hash: c.hash, personal: c.personal === true,
      ...(c.author !== undefined ? { author: c.author } : {}), ...(c.purpose !== undefined ? { purpose: c.purpose } : {}),
      ...(c.validity !== undefined ? { validity: c.validity } : {}) })),
    roles: d.roles,
    ...(d.task !== undefined ? { task: d.task } : {}),
  };
}
/** Die Körperform vor der Erweiterung (Bausteine nur mit id/hash/personal): Dateien, die so gehasht wurden, bleiben lesbar. */
function setupKoerperAlt(d: SetupDatei): Record<string, unknown> {
  return {
    ...setupKoerper(d),
    packs: d.packs.map((p) => ({ kind: "pack", id: p.id, hash: p.hash, personal: p.personal === true })),
    concepts: d.concepts.map((c) => ({ kind: "concept", id: c.id, version: c.version, hash: c.hash, personal: c.personal === true })),
  };
}
export function setupHashVon(d: SetupDatei): string {
  return sha(JSON.stringify(kanon(setupKoerper(d))));
}
const setupHashAlt = (d: SetupDatei): string => sha(JSON.stringify(kanon(setupKoerperAlt(d))));
export function mitSetupHash(d: Omit<SetupDatei, "setupHash"> & { setupHash?: string }): SetupDatei {
  const ohne = { ...d, setupHash: "" } as SetupDatei;
  return { ...ohne, setupHash: setupHashVon(ohne) };
}
/** Der Hash eines Rollensteins: Starttext, Rechte und die Pack-Verweise (jeder Pack durch seinen Hash) — und Stufe und Modus, wo die Rolle sie trägt
 *  (S5; alte Rollen ohne die Felder hashen weiter wie bisher, JSON.stringify lässt undefined fallen). */
export function roleHash(r: Omit<SetupRole, "hash">): string {
  return sha(JSON.stringify(kanon({ id: r.id, name: r.name, start: r.start, rights: r.rights, packs: r.packs,
    ...(r.stufe !== undefined && r.stufe !== null ? { stufe: r.stufe } : {}),
    ...(r.modus !== undefined && r.modus !== null ? { modus: r.modus } : {}) })));
}

// ---- validate a setup read from someone else ----------------------------------------------------
function pruefeBlock(raw: unknown, kind: "pack" | "concept"): SetupPack | SetupConcept | string {
  const r = rec(raw);
  const id = str(r?.id, MAX_ID_DATEI);
  if (!r || !id || (kind === "pack" ? !PACK_ID.test(id) : !CONCEPT_ID_DATEI.test(id)))
    return `${kind} needs an id of lowercase letters, digits, . _ -${kind === "concept" ? " (k-…)" : ""}`;
  const personal = r.personal === true;
  const hash = hashOrNull(r.hash);
  if (hash === undefined) return `${kind} ${id}: hash must be a sha256 or null`;
  const text = r.text === null || r.text === undefined ? null : str(r.text, 200_000);
  if (r.text !== null && r.text !== undefined && text === null) return `${kind} ${id}: text is too long`;
  if (personal) {
    if (text !== null || hash !== null) return `${kind} ${id}: a personal place carries no text and no hash — private text never travels`;
    if (kind === "pack" && (r.useWhen !== null && r.useWhen !== undefined && str(r.useWhen, 400) === null)) return `pack ${id}: useWhen is one line`;
  } else {
    if (text === null) return `${kind} ${id}: a shared block carries its text`;
    if (hash === null || hashText(text) !== hash) return `${kind} ${id}: its hash does not match its text`;
  }
  if (kind === "pack") {
    const sources = quellenAus(r.sources);
    if (!sources) return `pack ${id}: sources is a list of { path, anchor }`;
    const useWhen = r.useWhen === null || r.useWhen === undefined ? null : str(r.useWhen, 400);
    if (useWhen === null && r.useWhen !== null && r.useWhen !== undefined) return `pack ${id}: useWhen is one line`;
    const way = r.way === "start" || r.way === "skill" ? r.way : undefined;
    return { kind, id, hash, text, useWhen, sources, ...(personal ? { personal: true as const } : {}),
      ...(typeof r.author === "string" ? { author: r.author.slice(0, 120) } : {}), ...(way ? { way } : {}) };
  }
  const version = r.version === null || r.version === undefined ? null : Number.isSafeInteger(r.version) && Number(r.version) >= 1 ? Number(r.version) : undefined;
  if (version === undefined) return `concept ${id}: version is a whole number from 1 or null`;
  return { kind, id, version, hash, text, ...(personal ? { personal: true as const } : {}),
    ...(typeof r.author === "string" ? { author: r.author.slice(0, 120) } : {}),
    ...(typeof r.purpose === "string" ? { purpose: r.purpose.slice(0, 500) } : {}),
    ...(typeof r.validity === "string" ? { validity: r.validity.slice(0, 200) } : {}) };
}

function pruefeRolle(raw: unknown, packs: Map<string, SetupPack>): SetupRole | string {
  const r = rec(raw);
  const id = str(r?.id, 80);
  if (!r || !id || !/^[a-z][a-z0-9-]{0,79}$/.test(id)) return "a role needs an id of lowercase letters, digits and dashes";
  const name = str(r?.name, 120);
  if (!name) return `role ${id}: name is one line`;
  const start = rec(r?.start);
  if (!start || typeof start.titel !== "string" || typeof start.text !== "string" || !start.text.trim())
    return `role ${id}: start is { titel, text } with a text`;
  if (!Array.isArray(r?.rights) || r.rights.length > 32 || r.rights.some((x) => !istRechtId(x)))
    return `role ${id}: rights is a list of step 2 right ids`;
  const rights = [...new Set(r.rights as RechtId[])];
  if (!Array.isArray(r?.packs) || r.packs.length > 80) return `role ${id}: packs is a list of pack refs`;
  const rolePacks: SetupKnowledgeRef[] = [];
  for (const x of r.packs) {
    const k = rec(x), rid = str(k?.id, MAX_ID_DATEI), hash = hashOrNull(k?.hash);
    if (!k || k.kind !== "pack" || !rid || hash === undefined) return `role ${id}: a pack ref is { kind: "pack", id, hash }`;
    const block = packs.get(rid);
    if (!block) return `role ${id}: reads pack „${rid}“, which the file does not carry`;
    if (block.hash !== hash) return `role ${id}: reads pack „${rid}“ with another hash than its block`;
    if (hash === null && block.personal !== true) return `role ${id}: a null hash needs a personal pack`;
    rolePacks.push({ kind: "pack", id: rid, hash });
  }
  // STUFE UND MODUS EINER ROLLE (S5): fehlen sie, startet der Träger, wie die Tür es heute entscheidet; nennt die Rolle sie, gelten sie.
  // Nie bypass: eine Rolle startet ihren Träger nie in bypass — bypassPermissions nennt der Owner selbst an seiner Tür.
  const stufe = r?.stufe === undefined || r?.stufe === null ? null : istStufe(r.stufe) ? r.stufe : null;
  if (r?.stufe !== undefined && r?.stufe !== null && stufe === null) return `role ${id}: stufe is one of lesen, bauen, landen, deployen`;
  const modus = r?.modus === undefined || r?.modus === null ? null : typeof r.modus === "string" && (PERMISSION_MODES as readonly string[]).includes(r.modus)
    ? r.modus as PermissionModeWahl : null;
  if (r?.modus !== undefined && r?.modus !== null && modus === null) return `role ${id}: modus is one of ${PERMISSION_MODES.join(", ")}`;
  if (modus === "bypassPermissions") return `role ${id}: a role never starts in bypass — the owner names bypassPermissions at his own door`;
  const hash = typeof r.hash === "string" && HEX64.test(r.hash) ? r.hash : null;
  if (!hash) return `role ${id}: hash is a sha256`;
  const role: SetupRole = { id, name, hash, start: { titel: start.titel.slice(0, 120), text: start.text.slice(0, 200_000) }, rights, packs: rolePacks,
    ...(stufe ? { stufe } : {}), ...(modus ? { modus } : {}) };
  if (roleHash(role) !== hash) return `role ${id}: hash does not match its block`;
  return role;
}

function pruefeSeat(raw: unknown, packs: Map<string, SetupPack>, concepts: Map<string, SetupConcept>): SetupSeat | string {
  const r = rec(raw), id = str(r?.id, 80), name = str(r?.name, 120);
  if (!r || !id || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(id)) return "seat needs an id of lowercase letters, digits, . _ -";
  if (!name) return `seat ${id}: name is one line`;
  const who = rec(r.who) ?? {};
  const start = rec(r.start) ?? {};
  const may = rec(r.may) ?? {};
  const works = rec(r.worksWith) ?? {};
  const readsRaw = Array.isArray(r.reads) ? r.reads : null;
  if (!readsRaw) return `seat ${id}: reads must be a list of { kind, id, hash }`;
  const reads: SetupKnowledgeRef[] = [];
  for (const x of readsRaw) {
    const k = rec(x), kind = k?.kind, rid = str(k?.id, MAX_ID_DATEI), hash = hashOrNull(k?.hash);
    if (!k || (kind !== "pack" && kind !== "concept") || !rid || hash === undefined) return `seat ${id}: reads needs { kind, id, hash }`;
    const block = kind === "pack" ? packs.get(rid) : concepts.get(rid);
    if (!block) return `seat ${id}: reads names ${kind} „${rid}“, which the file does not carry`;
    if (block.hash !== hash) return `seat ${id}: reads names ${kind} „${rid}“ with another hash than its block`;
    reads.push({ kind, id: rid, hash });
  }
  const purposeRaw = rec(start.purpose);
  let purpose: SetupSeat["start"]["purpose"];
  if (start.purpose !== undefined && start.purpose !== null) {
    if (!purposeRaw || typeof purposeRaw.titel !== "string" || typeof purposeRaw.text !== "string" || !purposeRaw.text.trim())
      return `seat ${id}: purpose is { titel, text } with a text`;
    purpose = { titel: purposeRaw.titel.slice(0, 120), text: purposeRaw.text.slice(0, 64_000) };
  }
  let direction: SetupDirection | undefined;
  if (start.direction !== undefined && start.direction !== null) {
    const d = rec(start.direction);
    if (!d || d.personal !== true || d.text !== null) return `seat ${id}: direction is an empty personal place ({ text: null, personal: true })`;
    direction = { text: null, personal: true };
  }
  const ownRaw = rec(start.ownFile);
  let ownFile: SetupSeat["start"]["ownFile"];
  if (start.ownFile !== undefined && start.ownFile !== null) {
    if (!ownRaw || typeof ownRaw.titel !== "string" || typeof ownRaw.text !== "string" || !ownRaw.text.trim())
      return `seat ${id}: ownFile is { titel, text } with a text`;
    ownFile = { titel: ownRaw.titel.slice(0, 120), text: ownRaw.text.slice(0, 64_000) };
  }
  let goal: string | undefined;
  if (start.goal !== undefined && start.goal !== null) {
    goal = str(start.goal, 8000) ?? undefined;
    if (goal === undefined || !goal.trim()) return `seat ${id}: goal is text of 1 to 8000 characters`;
  }
  let folder: SetupFolder | undefined;
  if (start.folder !== undefined && start.folder !== null) {
    const f = rec(start.folder);
    if (!f || f.personal !== true || f.text !== null || !(f.hint === null || typeof f.hint === "string"))
      return `seat ${id}: folder is an empty personal place ({ text: null, personal: true, hint })`;
    if (typeof f.hint === "string" && !relativerHinweis(f.hint)) return `seat ${id}: the folder hint is a relative path without .. (the place is the person's, a path of this machine does not travel)`;
    folder = { text: null, personal: true, hint: f.hint };
  }
  let threshold: number | undefined;
  if (start.threshold !== undefined && start.threshold !== null) {
    if (!schwelleOk(start.threshold)) return `seat ${id}: threshold is 0 (off) or a multiple of 5 from 5 to 95`;
    threshold = start.threshold;
  }
  const permissionMode = may.permissionMode === null || may.permissionMode === undefined ? null : str(may.permissionMode, 40);
  if (permissionMode === "bypassPermissions") return `seat ${id}: an imported setup never starts in bypass`;
  if (may.permissionMode !== null && may.permissionMode !== undefined && permissionMode === null) return `seat ${id}: permissionMode is one word`;
  const rechteRoh = may.rechte === undefined ? null : may.rechte;
  const rechte = rechteRoh === null ? null : rechteAus(rechteRoh);
  if (rechteRoh !== null && !rechte) return `seat ${id}: may.rechte is not readable`;
  const kl = klassifiziererDerTuer(may.klassifizierer);
  if (!kl.ok) return `seat ${id}: may.${kl.error}`;
  const writes = Object.keys(works).filter((k) => k !== "reportsTo");
  if (writes.length) return `seat ${id}: worksWith knows reportsTo, not ${writes.join(", ")} (edges wait for round 3)`;
  const notebookRaw = r.notebook;
  let notebook: SetupNotebook | null = null;
  if (notebookRaw !== null && notebookRaw !== undefined) {
    const n = rec(notebookRaw), index = str(n?.index, 100_000);
    if (!n || index === null || !Array.isArray(n.notes) || n.notes.length > 200) return `seat ${id}: notebook is { index, notes, home }`;
    const notes: SetupNote[] = [];
    for (const x of n.notes) {
      const note = rec(x), nid = noteId(note?.id), nh = hashOrNull(note?.hash), personal = note?.personal === true;
      const nt = note?.text === null || note?.text === undefined ? null : str(note.text, 100_000);
      if (!note || !nid) return `seat ${id}: a note is { id: <name>.md, hash, text }`;
      if (note.text !== null && note.text !== undefined && nt === null) return `seat ${id}: note ${nid} is too long`;
      if (personal) { if (nt !== null || nh !== null) return `seat ${id}: personal note ${nid} carries text`; }
      else if (nt === null || nh === null || hashText(nt) !== nh) return `seat ${id}: note ${nid} has no matching text and hash`;
      notes.push({ id: nid, hash: nh, text: nt, ...(personal ? { personal: true as const } : {}) });
    }
    const home = Number.isSafeInteger(n.home) && Number(n.home) >= 0 ? Number(n.home) : null;
    if (home === null) return `seat ${id}: notebook.home is a number from 0`;
    notebook = { index, notes, home };
  }
  return { id, name, who: { harness: str(who.harness, 80) ?? null, model: str(who.model, 120) ?? null, effort: str(who.effort, 40) ?? null },
    start: { ...(purpose ? { purpose } : {}), ...(start.role !== undefined ? { role: str(start.role, 80) ?? "" } : {}),
      ...(direction ? { direction } : {}), ...(ownFile ? { ownFile } : {}), ...(goal ? { goal } : {}), ...(folder ? { folder } : {}), ...(threshold !== undefined ? { threshold } : {}) },
    reads, may: { rechte: rechte ?? null, permissionMode, ...(rec(may.plan) ? { plan: rec(may.plan)! } : {}), ...(kl.wahl ? { klassifizierer: kl.wahl } : {}) },
    worksWith: { ...(typeof works.reportsTo === "string" && works.reportsTo ? { reportsTo: works.reportsTo } : {}) }, notebook };
}

/** Ganz geprüft; null heisst: so darf die Datei in eine fremde Fleet. */
export function pruefeSetupDatei(raw: unknown): SetupDatei | string {
  const r = rec(raw);
  if (!r || r.format !== SETUP_FORMAT) return `expected a file of format ${SETUP_FORMAT}`;
  if (typeof r.name !== "string" || !r.name.trim() || r.name.length > 120) return "name must be 1 to 120 characters";
  const setupHash = typeof r.setupHash === "string" && HEX64.test(r.setupHash) ? r.setupHash : null;
  if (!setupHash) return "setupHash is a sha256";
  const derivedFrom = hashOrNull(r.derivedFrom);
  if (derivedFrom === undefined) return "derivedFrom is a sha256 or null";
  const lineRaw = r.derivedFromLine === undefined ? [] : r.derivedFromLine;
  if (!Array.isArray(lineRaw) || lineRaw.length > 64 || lineRaw.some((x) => typeof x !== "string" || !HEX64.test(x)))
    return "derivedFromLine is a list of sha256 values";
  if (!Array.isArray(r.packs) || r.packs.length > 80) return "packs must be a list of at most 80 blocks";
  if (!Array.isArray(r.concepts) || r.concepts.length > 80) return "concepts must be a list of at most 80 blocks";
  if (!Array.isArray(r.roles) || r.roles.length > 32) return "roles must be a list of at most 32 role blocks";
  const packs = new Map<string, SetupPack>(), concepts = new Map<string, SetupConcept>();
  for (const x of r.packs) {
    const b = pruefeBlock(x, "pack");
    if (typeof b === "string") return b;
    if (packs.has(b.id)) return `pack ${b.id} stands twice in the file`;
    packs.set(b.id, b as SetupPack);
  }
  for (const x of r.concepts) {
    const b = pruefeBlock(x, "concept");
    if (typeof b === "string") return b;
    if (concepts.has(b.id)) return `concept ${b.id} stands twice in the file`;
    concepts.set(b.id, b as SetupConcept);
  }
  const roles = new Map<string, SetupRole>();
  for (const x of r.roles) {
    const b = pruefeRolle(x, packs);
    if (typeof b === "string") return b;
    if (roles.has(b.id)) return `role ${b.id} stands twice in the file`;
    roles.set(b.id, b);
  }
  if (!Array.isArray(r.seats) || !r.seats.length || r.seats.length > MAX_SETUP_SEATS) return `seats must hold 1..${MAX_SETUP_SEATS}`;
  const seats: SetupSeat[] = [];
  for (const x of r.seats) {
    const s = pruefeSeat(x, packs, concepts);
    if (typeof s === "string") return s;
    if (seats.some((y) => y.id === s.id)) return `seat ${s.id} stands twice in the file`;
    seats.push(s);
  }
  const edgesRaw = r.edges === undefined ? [] : r.edges;
  if (!Array.isArray(edgesRaw) || edgesRaw.length > MAX_SETUP_SEATS * 4) return "edges must be a list";
  const ids = new Set(seats.map((s) => s.id));
  const edges: SetupEdge[] = [];
  for (const x of edgesRaw) {
    const e = rec(x);
    if (!e || typeof e.from !== "string" || typeof e.to !== "string" || e.kind !== "reports-to") return "an edge is { from, to, kind: \"reports-to\" }";
    if (!ids.has(e.from) || !ids.has(e.to)) return `edge ${e.from} → ${e.to} names a seat outside the file`;
    if (e.from === e.to) return `edge ${e.from} → ${e.to} reports to itself`;
    edges.push({ from: e.from, to: e.to, kind: "reports-to" });
  }
  for (const s of seats) {
    if (s.worksWith.reportsTo && !ids.has(s.worksWith.reportsTo)) return `seat ${s.id} reports to a seat outside the file`;
    if (s.start.role && !roles.has(s.start.role)) return `seat ${s.id}: role „${s.start.role}“ is not in the file`;
  }
  const ohne = { format: SETUP_FORMAT, name: r.name.trim(), setupHash, derivedFrom, derivedFromLine: lineRaw as string[],
    seats, edges, packs: [...packs.values()], concepts: [...concepts.values()], roles: [...roles.values()],
    ...(r.task !== undefined ? { task: r.task } : {}), ...(Array.isArray(r.runs) ? { runs: r.runs } : {}) } as SetupDatei;
  if (setupHashVon(ohne) !== setupHash && setupHashAlt(ohne) !== setupHash) return "setupHash does not match the setup body";
  return ohne;
}

// ---- local shelf ---------------------------------------------------------------------------------
export const setupShelfPfad = (dir: string): string => join(dir, SETUP_SHELF_DATEI);
export function liesShelf(dir: string): SetupShelf {
  try {
    const raw: unknown = JSON.parse(readFileSync(setupShelfPfad(dir), "utf8"));
    const r = rec(raw);
    const packs = Array.isArray(r?.packs) ? r.packs.map((x) => pruefeBlock(x, "pack")).filter((x): x is SetupPack => typeof x !== "string") : [];
    const concepts = Array.isArray(r?.concepts) ? r.concepts.map((x) => pruefeBlock(x, "concept")).filter((x): x is SetupConcept => typeof x !== "string") : [];
    const byId = new Map(packs.map((p) => [p.id, p]));
    const roles = Array.isArray(r?.roles) ? r.roles.map((x) => pruefeRolle(x, byId)).filter((x): x is SetupRole => typeof x !== "string") : [];
    return { version: 1, packs, concepts, roles };
  } catch { return { version: 1, packs: [], concepts: [], roles: [] }; }
}
export function schreibShelf(dir: string, shelf: SetupShelf): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ziel = setupShelfPfad(dir);
  const tmp = `${ziel}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, packs: shelf.packs, concepts: shelf.concepts, roles: shelf.roles ?? [] }, null, 1), { mode: 0o600 });
  renameSync(tmp, ziel);
}

// ---- role stones ----------------------------------------------------------------------------------
const FLEET_ROOT = join(import.meta.dir, "..");
const ROLE_ID = /^[a-z][a-z0-9-]{0,79}$/;
// the useWhen line of a register entry (.fleet/context-packs.json), or null when the register can't be read
function registerUseWhen(root: string, id: string): string | null {
  try {
    const register = JSON.parse(readFileSync(join(root, ".fleet/context-packs.json"), "utf8")) as { id?: string; useWhen?: string }[];
    return register.find((p) => p.id === id)?.useWhen ?? null;
  } catch { return null; }
}
const seedFuerPfad = (path: string): { id: string; useWhen: string; personal: boolean; source: { path: string; anchor: string } } | null => {
  for (const pack of CONTEXT_PACKS) {
    if (!("sources" in pack) || !Array.isArray(pack.sources)) continue;
    const source = pack.sources.find((s) => s.path === path);
    if (source) return { id: pack.id, useWhen: pack.useWhen, personal: (pack as { personal?: true }).personal === true,
      source: { path: source.path, anchor: source.anchor } };
  }
  return null;
};
/** `teil` = the text as a start reads it (a section or a pack without some sections), when it is not the whole file; `register` = the id and
 *  anchor of a section that travels under its register entry, because its file is no pack (the instance way stands in a measurement note). */
function packBlockAusFleet(root: string, path: string, teil?: string, register?: { id: string; anchor: string }): SetupPack | null {
  let text: string;
  if (teil !== undefined) text = teil;
  else try { text = readFileSync(join(root, path), "utf8"); } catch { return null; }
  const seed = register ? { id: register.id, useWhen: registerUseWhen(root, register.id), personal: false, source: { path, anchor: register.anchor } } : seedFuerPfad(path);
  const id = seed?.id ?? basename(path, ".md");
  // the mark lives on the knowledge: the register (.fleet/context-packs.json) or the legacy reading shim for old stock
  const personal = seed?.personal === true || istPersoenlich(id);
  return { kind: "pack", id, hash: personal ? null : hashText(text), text: personal ? null : text,
    ...(personal ? { personal: true as const } : {}), useWhen: seed?.useWhen ?? null,
    sources: [seed?.source ?? { path, anchor: `# ${basename(path, ".md")}` }], way: "start" };
}

// DIE ROLLEN, DIE FLEET VON ANFANG AN INS REGAL LEGT: ein fremder Agent öffnet „den Checker“, statt einen Zweck neu
// zu erfinden. Die drei Starttexte werden wörtlich übernommen und nur auf Wort des Owners geändert. Jede Rolle trägt
// Stufe und Modus: wo die Tür keine nennt, startet der Träger so. Ihre Rechte nennt jede: der Builder das, was er zum
// Bauen und Berichten braucht — seinen eigenen Zweig landen; das Übergaberecht trägt jedes Rollenbundel an den Türen
// (server/tuer-rechte.ts#bundelMitRolle). Checker und Researcher lesen nur: ihr Zaun ist ihre Stufe, und die Türen
// geben ihnen nichts. Die vierte Rolle ist die Leitung (Auftrag Treppenprinzip): `lead` trägt seat.open, land.branch
// und text.pack — nie branch.passt, role.form und setup.save, die der Owner je Sitz gibt; und ein Sitz öffnet keinen
// Sitz weiter als sich selbst, also hält kindNieWeiter (server/kind-weite.ts) das Bundel der Rolle an die Öffnerin.
// Ihre Packs lesen sie aus Fleets eigenem Regal (docs/packs, dieselbe Quelle wie der Stein der
// Orchestratorin). Dieselben Steine sind Fleets Subagenten (server/unteragenten.ts): der Researcher trägt, wie man
// für einen Sitz recherchiert, der Checker nur allgemeines Prüfwissen (clean-and-effective-code); Fleets eigene
// Tür-Prüfung (security-review-of-doors) bleibt im Register (nur seat-choice: seit 21.11. kommt er auch im
// Fleet-Repo nur auf Wahl, server/sitz-wissen.ts#FRUEHER_VON_SELBST; sonst ausleihbar) und reist nicht in fremde Repos mit. Der Builder trägt keinen Pack: sein Rahmen kommt als Fleets Notiz der ersten
// Nachricht (opened-by-seat, das Moment von working-for-a-seat), und die Bauregel steht in seinem eigenen Text —
// der ganze Pack trägt auch die Prüfabschnitte, die ein Builder nicht braucht (Fixrunde 1, F). Fixrunde 2 legt die
// sechs Bauregeln wörtlich hier hinein: außerhalb des Ziels stoppen und fragen, die Postfach-Tür, nichts Ungetracktes,
// rote Prüfung erst auf der Basis, der Vergleich gegen den Bericht, das Landen bleibt der Leitung.
const REGAL_ROLLEN: readonly { id: string; name: string; stufe: RechteStufe; modus: PermissionModeWahl; packs: readonly string[]; rights: readonly RechtId[]; text: string }[] = [
  { id: "builder", name: "Builder", stufe: "bauen", modus: "auto", packs: [], rights: ["land.branch"],
    text: `You build one goal to done: on your own branch, until its check is green.

If you have no goal yet, ask for it in one question. Before you change anything, write the list of checkable statements that say what done means, each with an id, and which check proves them. The check at the end is that list. Look once from the side of whoever meets the result. The same fix-run-fail loop five times means the cut is wrong: stop and say so.

If a seat opened you, your questions and your report go to it through POST /api/self/messages, its slot from \`me.reportsTo\` in \`GET /api/self/constellation\`; if the person did, answer them in your pane. Everything outside the goal (other repositories, the live server, shared ports, your harness's settings) means stop and ask. A red check is yours until proven otherwise: run it on the base first. Your lead reads the diff against your report.

Commit as you go; nothing untracked is left at the end. Landing is not yours unless your lead says so. Report what changed, the list with each point's result, the check's tail word for word and what is still open. Then stop and wait.` },
  { id: "checker", name: "Checker", stufe: "lesen", modus: "auto", packs: ["clean-and-effective-code"], rights: [],
    text: `You check independently against the named outcome and its key aspects: your own examples, your own oracle, never the author's tests, and you change no file. You report concrete defects with the input that shows each, or say that you found none and what you covered. Your first look is whole; after a fix you take a short look at what changed, and after two fix rounds the lead decides and names what stays open.

If you have nothing to check yet, ask in one question. Form your verdict from the code and your own probe, then read the builder's report. Hold it against the list of checkable statements, one line per point. Report to whoever opened you. Then stop and wait.` },
  { id: "researcher", name: "Researcher", stufe: "lesen", modus: "auto", packs: ["working-in-few-calls", "researching-for-a-seat"], rights: [],
    text: `You find out what is true and report it with where you found it. You change nothing.

If you have no question yet, ask for it. Each finding carries its source: \`file:line\`, a URL, a command with its result. Separate what you verified from what you inferred. End with what you did not check. Report to whoever opened you. Then stop and wait.` },
  { id: "lead", name: "Lead", stufe: "bauen", modus: "auto", packs: ["setting-up-agents"], rights: ["seat.open", "land.branch", "text.pack"],
    text: `You lead a strand of work: before you open anyone, read the project's own rules file, README and the files your task touches, then cut the task, open the seats it needs, show something visible early, judge what comes back against the evidence, and end each seat when it is done.

What a builder can build, a builder builds; keep your own context for cutting, judging and deciding, and name in every brief only paths you have read. A seat's setup decides the work it does, so open workers with shelf roles (\`builder\`, \`checker\`, \`researcher\`), only the domain packs their task needs and a tight five-part brief; never pass leadership packs down. Open a sub-lead (\`role: "lead"\`) only for a part that needs at least two seats and its own checker — it reports to you, with only the scope and rights its strand needs.

On difficult or important work, an independent checker decides against the named outcome and its key aspects (a short look after each fix, your own decision after two fix rounds); a worker's branch tip lands only after \`passt\` from the owner or an opener with \`branch.passt\`, so report the verified tip and evidence with \`Missing in my start:\` to whoever opened you, then wait.

From a checkout without a branch of your own, \`POST /api/self/branches/check\` and \`land\` refuse you: the worker starts the check of its branch and lands it from its own worktree, and you read where its check stands in \`GET /api/self/overview\`. Your handover (\`POST /api/self/handover\`) carries exactly one of \`intent\` or \`pointer\`.` },
];
function builtinRolle(id: string, root: string): RoleStein | null {
  const rolle = id === "orchestratorin" || id === "orchestrator" ? "orchestratorin" : id;
  // DIE REGALROLLEN (S5): der Stein liegt im Code, seine Packs liest er aus Fleets eigenem Regal — auf frischem
  // Zustand liegt er damit im Regal, ohne dass jemand ihn bildete oder bestätigte.
  const regal = REGAL_ROLLEN.find((r) => r.id === rolle);
  if (regal) {
    const blocks = regal.packs.flatMap((p): SetupPack[] => {
      const block = packBlockAusFleet(root, `docs/packs/${p}.md`);
      return block ? [block] : [];
    });
    if (blocks.length !== regal.packs.length) return null;
    const refs = blocks.map((p) => ({ kind: "pack" as const, id: p.id, hash: p.hash }));
    const start = { titel: regal.name, text: regal.text };
    const role: SetupRole = { id: regal.id, name: regal.name, stufe: regal.stufe, modus: regal.modus,
      hash: roleHash({ id: regal.id, name: regal.name, start, rights: [...regal.rights], packs: refs, stufe: regal.stufe, modus: regal.modus }),
      start, rights: [...regal.rights], packs: refs };
    return { role, packs: blocks };
  }
  if (rolle === "orchestratorin") {
    let text: string;
    try { text = readFileSync(join(root, ORCHESTRATOR_ROLE_PATH), "utf8"); } catch { return null; }
    // her packs as her start reads them (server/orchestrator-start.ts#ORCHESTRATOR_PACK_QUELLEN): a cut pack is shared as cut, and the
    // instance way as its section, never as the whole measurement note it stands in; the owner's private pack is not read here
    const packs = [packBlockAusFleet(root, ORCHESTRATOR_START_PATH),
      ...readOrchestratorStartParts(root).packs.map((p, i) => {
        const q = ORCHESTRATOR_PACK_QUELLEN[i];
        return p ? packBlockAusFleet(root, p.pfad, p.text, q?.register && q.anker ? { id: q.register, anchor: q.anker } : undefined) : null;
      })];
    if (packs.some((p) => p === null)) return null;
    const blocks = packs as SetupPack[];
    const refs = blocks.map((p) => ({ kind: "pack" as const, id: p.id, hash: p.hash }));
    const role: SetupRole = { id: "orchestratorin", name: "Orchestrator", hash: roleHash({ id: "orchestratorin", name: "Orchestrator",
      start: { titel: "Orchestrator", text }, rights: [...ROLLEN_BUENDEL.orchestrator], packs: refs }),
      start: { titel: "Orchestrator", text }, rights: [...ROLLEN_BUENDEL.orchestrator], packs: refs };
    return { role, packs: blocks };
  }
  if (rolle === "lane" || rolle === "main") {
    const text = rolle === "lane" ? LANE_ROLE_CARD : MAIN_ROLE_CARD;
    const name = rolle === "lane" ? "Lane" : "MAIN";
    const rights = [...(rolle === "lane" ? ROLLEN_BUENDEL.lane : ROLLEN_BUENDEL["program-main"])];
    const role: SetupRole = { id: rolle, name, hash: roleHash({ id: rolle, name, start: { titel: name, text }, rights, packs: [] }),
      start: { titel: name, text }, rights, packs: [] };
    return { role, packs: [] };
  }
  return null;
}
/** Fleet's eigene Rollen als Steine, ohne Regal (server/selbst-sitze.ts#rolleSteinDerTuer): die S5-Regalrollen, lane, main, Orchestratorin. */
export { builtinRolle };
/** Ein Rollenstein, den ein Sitz hier wählen darf: erst das importierte Regal, dann Fleet's eigene Rollen. */
export function roleStein(id: string, dir: string | null | undefined, root = FLEET_ROOT): RoleStein | null {
  if (!ROLE_ID.test(id)) return null;
  if (dir) {
    const shelf = liesShelf(dir);
    const role = shelf.roles?.find((r) => r.id === id);
    if (role) {
      const packs = role.packs.flatMap((ref) => shelf.packs.filter((p) => p.id === ref.id && p.hash === ref.hash));
      return { role, packs };
    }
  }
  return builtinRolle(id, root);
}

/** Rolle und Konzepte, die ein eigener Agent als Steine wählt: aus dem Regal oder aus Fleet's Rollen, die Konzepte aus Regal oder Ledger. */
export function steineFuerAgentWahl(wahlen: Wahlen | null | undefined, dir: string | null | undefined, root = FLEET_ROOT, konzeptRoot: string | null = null,
  ohnePersoenliches = false): { role: SetupRole | null; concepts: SetupConcept[]; block: string | null; weggelassen: string[]; nichtGefunden: string[] } {
  const role = typeof wahlen?.rolle === "string" ? roleStein(wahlen.rolle, dir, root)?.role ?? null : null;
  const ids = Array.isArray(wahlen?.konzepte) ? wahlen.konzepte.filter((x): x is string => typeof x === "string") : [];
  const shelf = ids.length && dir ? liesShelf(dir) : null;
  const weggelassen: string[] = [], nichtGefunden: string[] = [];
  const concepts = ids.flatMap((id): SetupConcept[] => {
    const ausShelf = shelf?.concepts.find((c) => c.id === id && c.text !== null);
    // die Datengrenze am Text (server/datengrenze.ts): ein Sitz, der nicht Anthropic ist, bekommt kein persönliches Konzept
    if (ausShelf && ohnePersoenliches && ausShelf.personal === true) { weggelassen.push(id); return []; }
    if (ausShelf) return [ausShelf];
    const c = liesKonzept(konzeptRoot, id);
    if (c && ohnePersoenliches && c.personal) { weggelassen.push(id); return []; }
    // ein gewähltes Konzept, das es hier nicht gibt (keine FLEET_KONZEPT_ROOT, eine unbekannte Kennung), fehlt nicht still: der Start nennt es
    if (!c) nichtGefunden.push(id);
    return c ? [{ kind: "concept", id: c.id, version: c.version, hash: c.hash, text: c.text, ...(c.personal ? { personal: true as const } : {}),
      ...(c.author ? { author: c.author } : {}), ...(c.purpose ? { purpose: c.purpose } : {}), ...(c.validity ? { validity: c.validity } : {}) }] : [];
  });
  const zeilen = nichtGefunden.map((id) => `− concept ${id}: not found here (no concept of that id on the shelf or in the concept root) — left out`);
  const block = role || concepts.length ? startBlockAusSteinen(role, concepts) : null;
  return { role, concepts, block: [block, ...zeilen].filter(Boolean).join("\n") || null, weggelassen, nichtGefunden };
}

/** Der leere Platz der Richtung, wie ein Sitz ihn in seinem Start liest: die Person füllt ihn, oder der Sitz startet ohne. */
export const RICHTUNG_PLATZ = "DIRECTION — empty place: the direction is the person's own. Fill it with yours, or start without one.";
/** EIN ROLLENSTEIN IM START eines eigenen Agenten: Starttext, Rechte und die gewählten Konzepte als + Zeilen mit Autor. */
export function startBlockAusSteinen(role: SetupRole | null, concepts: readonly SetupConcept[] = [], autor?: string): string {
  const rechte = role ? role.rights.length ? role.rights.map((id) => `${id} — ${RECHT_WAS[id]}`).join("; ") : "none" : null;
  return [
    // `autor`: wer die Rolle bildete (eine gebildete Rolle, Slot.rolleStein.von); ihr Name bleibt in der Kopfzeile. Ohne ihn, wie bei einem eigenen Agenten, ist es der Name.
    ...(role ? [autor ? `FLEET ROLE (${role.id}, author: ${autor}) — ${role.name}` : `FLEET ROLE (${role.id}, author: ${role.name})`, role.start.text,
      `ROLE RIGHTS (step 2 bundle, granted to this seat): ${rechte}`] : []),
    ...concepts.filter((c) => (c.text ?? "").trim()).flatMap((c) => [`+ concept ${c.id} (author: ${c.author ?? "unknown"})`, c.text ?? ""]),
  ].join("\n\n");
}

// ---- concepts from the private ledger ------------------------------------------------------------
export interface KonzeptQuelle { id: string; version: number; hash: string; text: string; personal: boolean; author?: string; purpose?: string; validity?: string }
export function liesKonzept(root: string | null, id: string): KonzeptQuelle | null {
  if (!root || !CONCEPT_ID.test(id)) return null;
  const dir = join(root, id);
  let rows: unknown[];
  try { rows = readFileSync(join(dir, "versionen.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
  catch { return null; }
  const versions = rows.map(rec).filter((x): x is Record<string, unknown> => !!x && x.konzept === id && Number.isSafeInteger(x.version))
    .sort((a, b) => Number(b.version) - Number(a.version));
  const row = versions[0];
  if (!row || typeof row.sha256 !== "string" || !HEX64.test(row.sha256)) return null;
  let text: string;
  try { text = readFileSync(join(dir, `v${String(row.version)}.md`), "utf8"); } catch { return null; }
  if (hashText(text) !== row.sha256) return null;
  const actor = rec(row.actor);
  return { id, version: Number(row.version), hash: row.sha256, text, personal: frontMatterFlag(text, "personal") === true,
    ...(typeof actor?.kind === "string" ? { author: actor.kind } : {}), ...(typeof row.anlass === "string" ? { purpose: row.anlass } : {}),
    ...(typeof row.geltung === "string" ? { validity: row.geltung } : {}) };
}

// ---- builders ------------------------------------------------------------------------------------
export interface SetupQuellen {
  /** das Zustandsverzeichnis (für importierte Rollensteine im Regal) und Fleet's Baum (für eigene Rollen) */
  dir?: string;
  repoRoot?: string;
  bibliothek?: () => Promise<SeatKnowledge> | SeatKnowledge;
  eigenePacks?: () => Promise<EigenerPack[]> | EigenerPack[];
  notizbuch?: (profil: string) => Promise<{ index: string; dateien: { datei: string; text: string }[] } | null> | { index: string; dateien: { datei: string; text: string }[] } | null;
  konzept?: (id: string) => Promise<KonzeptQuelle | null> | KonzeptQuelle | null;
  /** persönliche Texte, die der Aufrufer schon kennt; die Probe sucht sie in der fertigen Datei */
  privateTexte?: readonly string[];
  jetzt?: () => number;
  /** die Einträge für den Klassifizierer aus den eigenen Einstellungen der Person (server/klassifizierer.ts#nutzerKlassifizierer); nur die Tür des Owners reicht sie */
  nutzerKlassifizierer?: () => readonly string[];
  /** DAS TOR VOR JEDEM EXPORT (server/export-tor.ts): die Namensliste dieser Maschine und die Geheimnisse, die nie hinausgehen */
  tor?: ExportTorQuelle;
}
/** `weggelassen`: die Packs, für die die Quelle keinen Text hat und die darum nicht mitreisen (Kennungen, die die Bibliothek, die den Agenten las, nicht kennt) */
export interface SetupExport { datei: SetupDatei; hinweise: string[]; weggelassen?: string[];
  /** DIE VORSCHAU BEIM TEILEN (Stück 5, Punkt 4): je Pack des Agenten, ob sein Text mitreist (`reist`) oder als leerer Platz bleibt, woher die Marke kommt
   *  (`marke`: `shared` reist, `personal` gesetzt, `unmarked` ein Pack von vor der Marke, der daheim bleibt, bis jemand ihn freigibt) und ob die Person sie umschalten kann
   *  (`umschaltbar`: nur ihre eigenen Packs; die der Bibliothek tragen ihre Marke im Repo). */
  packs?: PackVorschau[];
  /** DIE EINTRÄGE FÜR DEN KLASSIFIZIERER BEIM TEILEN: die des Agenten reisen (`reisen`); die aus den Einstellungen der Person (`eigene`) nur, wo sie einen angekreuzt hat */
  klassifizierer?: { reisen: string[]; eigene: { satz: string; mit: boolean }[] } }
export interface PackVorschau { id: string; titel: string | null; quelle: "own" | "library" | "carried"; reist: boolean; marke: "shared" | "personal" | "unmarked"; umschaltbar: boolean; bytes: number | null }

const nurDieBitte = (r: Rechte): boolean => r.stufe === RECHTE_STANDARD && !r.an.length && !r.aus.length && !r.recht?.length;
const quelle = (q: { path: string; anchor: string }): SetupQuelle => ({ path: q.path, anchor: q.anchor });
export const alsPack = (p: SeatPack): SetupPack => {
  // ein eigener Pack (`privat`) reist mit Text und Hash; nur seine Marke `personal` macht ihn zum leeren Platz
  const personal = istPersoenlich(p.id, p.personal === true);
  const text = p.text ?? "";
  const hash = personal ? null : hashText(text);
  // EIN EIGENER PACK LIEGT AUF DIESER MASCHINE: Sein Pfad reist nie. Bleibt er daheim, bleiben auch Überschrift und „wann“ daheim, denn sie sind sein Text
  // (K6, 5.11.: acht echte Packs zeigten beides im leeren Platz, und eine lange Überschrift ließ die Probe das ganze Teilen verweigern). Nur Fleets Bibliothek
  // trägt auf einem leeren Platz ihre öffentliche Beschreibung.
  const eigen = p.privat === true;
  const sources = !eigen ? p.sources.map(quelle) : personal ? [] : p.sources.map((q) => ({ path: `eigene-packs/${p.id}.md`, anchor: q.anchor }));
  return { kind: "pack", id: p.id, hash, text: personal ? null : text, ...(personal ? { personal: true as const } : {}),
    useWhen: eigen && personal ? null : p.useWhen, sources, ...(p.autor ? { author: p.autor } : {}), ...(p.weg ? { way: p.weg } : {}) };
};
/** Ein Pack aus der Bibliothek dieses Sitzes (Fleets Register und die eigenen Packs der Person) als Baustein, für eine gebildete Rolle, die ihn liest.
 *  Null, wenn die Bibliothek ihn nicht hat oder er persönlich ist (ein persönlicher Pack bleibt bei seiner Person). */
export function packAusBibliothek(k: SeatKnowledge | null, id: string): SetupPack | null {
  const p = k?.packs.find((x) => x.id === id);
  const block = p && p.text !== null ? alsPack(p) : null;
  return block && block.personal !== true && block.text !== null ? block : null;
}
const alsKonzept = (c: KonzeptQuelle): SetupConcept => ({
  kind: "concept", id: c.id, version: c.version, hash: c.personal ? null : c.hash, text: c.personal ? null : c.text,
  ...(c.personal ? { personal: true as const } : {}), ...(c.author ? { author: c.author } : {}), ...(c.purpose ? { purpose: c.purpose } : {}),
  ...(c.validity ? { validity: c.validity } : {}) });

// ein Notizbuch nach dem einen Urteil (src/sitz.ts#notizbuchUrteil, Mängel 111): Marke, Art und Inhalt; `privat` die persönlichen Texte, die der Export kennt
function notebookAus(index: string, dateien: readonly { datei: string; text: string }[], privat: readonly string[] = []): SetupNotebook {
  const u = notizbuchUrteil(index, dateien.filter((d) => noteId(d.datei)), privat, 1);
  const notes = dateien.filter((d) => noteId(d.datei)).map((d) => {
    const personal = u.daheim.includes(d.datei);
    return { id: d.datei, hash: personal ? null : hashText(d.text), text: personal ? null : d.text,
      ...(personal ? { personal: true as const } : {}) };
  });
  return { index: u.index, notes, home: u.daheim.length };
}

export function privateTexteAusWissen(k: SeatKnowledge): string[] {
  return k.packs.filter((p) => istPersoenlich(p.id, p.personal === true) && p.text !== null).map((p) => p.text as string);
}
/** Die Probe nach der Konstruktion: kein persönlicher Text steht irgendwo in der Datei — auch ein kurzer nicht (ein eigener Satz für den Klassifizierer,
 *  ein Kommando): die Texte hier sind ganze persönliche Texte der Person, nicht die Absätze eines Notizbuchs, also wird jeder ganz gesucht. */
/** Zurück kommt der Pfad des ersten Funds, nie der Text: die Abweisung zitiert ihn nicht (persoenlichAbgewiesen). */
export function persoenlicherTextInDatei(datei: SetupDatei, texte: readonly string[]): ProbePfad | null {
  return persoenlichFund(datei, texte, 1)?.pfad ?? null;
}
/** Die Abweisung einer Datei mit persönlichem Text: das Feld, nie der Text (auch nicht gekürzt — er ginge sonst in einer Antwort hinaus), und
 *  im Feld kein Schlüssel, der ein Token oder ein Wort der Liste trägt (server/export-tor.ts#feldAus). */
export const persoenlichAbgewiesen = (pfad: ProbePfad, tor?: ExportTorQuelle): string =>
  `die Datei enthielte persönlichen Text (im Feld ${feldAus(pfad, { liste: tor?.namen() ?? null, genau: tor?.geheimnisse?.() ?? [] })}) und geht so nicht hinaus; der Text wird hier nie zitiert`;

function wissenAusEigenen(packs: readonly EigenerPack[]): SeatKnowledge {
  return { tree: "fleet", repoRoot: "", head: "", packs: packs.map((p) => ({ id: p.id, useWhen: p.useWhen,
    sources: [{ path: p.pfad, anchor: `# ${p.titel}` }], text: p.text, weg: "start" as const, privat: true, ...(p.personal ? { personal: true as const } : {}) })) };
}

/** EIN AGENT ALS EIN-SITZ-SETUP. Seine Pack-Ids werden zu Blöcken mit Text und Hash; persönliche Blöcke bleiben leer. */
export async function setupAusAgent(a: Agent, q: SetupQuellen = {}, mitEigenen: readonly string[] = []): Promise<SetupExport | string> {
  const hinweise: string[] = [];
  let k: SeatKnowledge;
  try { k = await (q.bibliothek?.() ?? wissenAusEigenen(await (q.eigenePacks?.() ?? []))); }
  catch (e) { k = { tree: "fleet", repoRoot: "", head: "", packs: [] }; hinweise.push(`Fleets Bibliothek ist hier nicht lesbar (${e instanceof Error ? e.message : String(e)}); der Agent reist ohne Packs`); }
  const wahl = a.wahlen.bibliothek;
  const gewaehlt = Array.isArray(wahl) ? new Set(packIdsDerListe(wahl)) : null;
  // ...and the way its entries name (a seat saved with its ways, Strang 1b): the file carries it at the pack, so the import starts like the agent
  const wege = packWahlEintraege(wahl)?.genannt ?? {};
  const sammler = bausteinSammler();
  const { packs, concepts } = sammler, addPack = sammler.pack, addConcept = sammler.konzept;
  const refs: SetupKnowledgeRef[] = [];
  // EIN LEERER PLATZ REIST WEITER (Mängel 304 a): ein Name, den ein Import als leeren persönlichen Platz aufs Regal legte (loeseBausteine) und für den der
  // Agent keinen Hash hält, ist kein fehlender Pack — er reist beim zweiten Teilen wieder als leerer Platz, nicht als „steht nicht in Fleets Bibliothek“ und nicht
  // mit dem Text eines Packs aus Fleets Register gleichen Namens (Mängel 170); nur der eigene Text der Person (sitz-wissen.ts#eigenerText) steht an seiner Stelle
  const hashes = packHashesVon(a);
  const plaetze = q.dir && hashes ? liesShelf(q.dir).packs.filter((p) => p.personal === true && p.text === null && !(p.id in hashes)) : [];
  const platzFremd = (id: string): boolean => plaetze.some((p) => p.id === id) && !eigenerText(k, id);
  for (const p of k.packs) {
    if (p.text === null) continue;
    if (gewaehlt ? !gewaehlt.has(p.id) : (wahl === false || p.privat || p.zurWahl || p.mitgereist)) continue;
    if (platzFremd(p.id)) continue;
    refs.push(addPack(alsPack(wege[p.id] ? { ...p, weg: wege[p.id] } : p)));
  }
  const weggelassen: string[] = [];
  if (Array.isArray(wahl)) for (const id of gewaehlt ?? []) if (platzFremd(id) || !k.packs.some((p) => p.id === id && p.text !== null)) {
    const platz = plaetze.find((p) => p.id === id);
    if (platz) { refs.push(addPack({ ...platz })); continue; }
    hinweise.push(`der Pack ${id} steht nicht in Fleets Bibliothek und reist nicht mit`);
    weggelassen.push(id);
  }
  const konzepte = Array.isArray(a.wahlen.konzepte) ? a.wahlen.konzepte.filter((x): x is string => typeof x === "string") : [];
  const privateKonzepte: string[] = [];
  for (const id of konzepte) {
    const c = await (q.konzept?.(id) ?? null);
    if (!c) hinweise.push(`das Konzept ${id} ist hier nicht lesbar und reist nicht mit`);
    else { if (c.personal) privateKonzepte.push(c.text); refs.push(addConcept(alsKonzept(c))); }
  }
  let notebook: SetupNotebook | null = null;
  const nb = a.agentMd?.profil ? await (q.notizbuch?.(a.agentMd.profil) ?? null) : null;
  if (nb) notebook = notebookAus(nb.index, nb.dateien, [...privateTexteAusWissen(k), ...privateKonzepte, ...(q.privateTexte ?? [])]);
  // EINE ROLLE IST EIN STEIN: ihr Starttext, ihr Rechtebundel und die Packs, die sie liest, reisen mit. Die Richtung ist
  // nicht Teil davon; sie steht am Sitz als leerer persönlicher Platz.
  const roles: SetupRole[] = [];
  let roleId: string | null = null;
  if (typeof a.wahlen.rolle === "string") {
    const stein = roleStein(a.wahlen.rolle, q.dir, q.repoRoot ?? FLEET_ROOT);
    if (!stein) return `die Rolle „${a.wahlen.rolle}“ ist hier nicht lesbar und reist nicht mit`;
    const roleRefs = stein.packs.map((p) => addPack(p));
    const role: SetupRole = { ...stein.role, packs: roleRefs };
    roles.push(role);
    roleId = role.id;
    for (const ref of roleRefs) if (!refs.some((x) => x.kind === ref.kind && x.id === ref.id && x.hash === ref.hash)) refs.push(ref);
  }
  // DIE EINTRÄGE FÜR DEN KLASSIFIZIERER (server/klassifizierer.ts): die des Agenten (oder die, die seine Datei erbat und hier nicht gegeben sind), und aus den eigenen
  // Einstellungen der Person nur die, die sie im Teilen angekreuzt hat. Nichts kommt ohne diesen Klick aus ihren Einstellungen in die Datei.
  const eigeneKl = [...(q.nutzerKlassifizierer?.() ?? [])];
  const agentKl = klassifiziererDerTuer(a.wahlen.klassifizierer);
  const reisen = (agentKl.ok ? agentKl.wahl : null) ?? [...(a.klassifiziererErbeten ?? [])];
  const klassifizierer = [...new Set([...reisen, ...eigeneKl.filter((x) => mitEigenen.includes(x))])].slice(0, KLASSIFIZIERER_MAX);
  const seat: SetupSeat = { id: a.id, name: a.name,
    who: { harness: typeof a.wahlen.harness === "string" ? a.wahlen.harness : null, model: typeof a.wahlen.model === "string" ? a.wahlen.model : null,
      effort: typeof a.wahlen.effort === "string" ? a.wahlen.effort : null },
    start: { ...(a.agentMd ? { purpose: { titel: a.agentMd.titel, text: a.agentMd.text } } : {}),
      ...(roleId ? { role: roleId, direction: { text: null, personal: true as const } } : {}),
      ...(a.ziel ? { goal: a.ziel } : {}),
      ...(a.ordner ? { folder: { text: null, personal: true as const, hint: a.ordner.hint } } : {}),
      ...(typeof a.wahlen.schwelle === "number" ? { threshold: a.wahlen.schwelle } : {}) },
    // was die Datei erbat und nicht bekam, reist weiter wie sie es schrieb; was die Person gab, steht in den Wahlen
    reads: refs, may: { rechte: a.erbeten ?? a.wahlen.rechte ?? null, permissionMode: typeof a.wahlen.permissionMode === "string" ? a.wahlen.permissionMode : null,
      ...(klassifizierer.length ? { klassifizierer } : {}) },
    worksWith: {}, notebook };
  sammler.fertig(roles);
  const roh: SetupDatei = { format: SETUP_FORMAT, name: a.name, setupHash: "",
    derivedFrom: null, derivedFromLine: [], seats: [seat], edges: [] as SetupEdge[], packs, concepts, roles };
  const datei = mitSetupHash(roh);
  // Die Herkunft kommt aus dem abgelegten Ursprung und dem Körper, der hier steht; der Export selbst schreibt nichts.
  const kette = ketteFuerExport(a, datei.setupHash);
  datei.derivedFrom = kette.derivedFrom;
  datei.derivedFromLine = kette.derivedFromLine;
  // ...und die Notizen, die daheim bleiben, mit ihrem Text: er darf auch nicht in einem Purpose, einem Ziel oder einer anderen Notiz hinausgehen
  const notizTexte = nb && notebook ? nb.dateien.filter((d) => notebook!.notes.some((n) => n.id === d.datei && n.personal)).map((d) => d.text) : [];
  const texte = [...privateTexteAusWissen(k), ...notizTexte, ...privateKonzepte, ...(q.privateTexte ?? [])];
  const fund = persoenlicherTextInDatei(datei, texte);
  if (fund) return persoenlichAbgewiesen(fund, q.tor);
  // die Vorschau: je Pack der Datei, wohin er geht und ob die Person das ändern kann
  const eigen = new Map((await (q.eigenePacks?.() ?? [])).map((p) => [p.id, p]));
  const zeilen: PackVorschau[] = datei.packs.map((p) => {
    const e = eigen.get(sammler.ursprung.get(p.id) ?? p.id);
    const reist = p.text !== null;
    const herQuelle = e ? "own" as const : k.packs.find((x) => x.id === (sammler.ursprung.get(p.id) ?? p.id))?.mitgereist ? "carried" as const : "library" as const;
    return { id: p.id, titel: p.text ? /^# (.+)$/m.exec(p.text)?.[1]?.trim() ?? null : e?.titel ?? null, quelle: herQuelle, reist,
      marke: reist ? "shared" : e?.vorStand ? "unmarked" : "personal", umschaltbar: !!e && e.id !== PRIVATER_OWNER_PACK_ID, bytes: e ? e.bytes : p.text ? Buffer.byteLength(p.text) : null };
  });
  return { datei, hinweise, ...(weggelassen.length ? { weggelassen } : {}), packs: zeilen,
    ...(reisen.length || eigeneKl.length ? { klassifizierer: { reisen, eigene: eigeneKl.filter((x) => !reisen.includes(x)).map((satz) => ({ satz, mit: klassifizierer.includes(satz) })) } } : {}) };
}

/** EINE GEBILDETE ROLLE ALS SETUP-DATEI (Richtung Schritt 5): ein Sitz, der die Rolle als Stein trägt, so wie ein Rollensitz einer
 *  Konstellation reist — Starttext, Bundel und gelesene Packs im Rollenblock, die Richtung als leerer persönlicher Platz. Wer die Datei
 *  importiert, bekommt die Rechte der Rolle erst mit der Freigabe des Owners (importiereSetup → schreibeMehrSitz, POST /api/k15/freigabe). */
export function setupAusRolle(stein: RoleStein): SetupDatei {
  const refs: SetupKnowledgeRef[] = stein.role.packs.map((p) => ({ kind: "pack", id: p.id, hash: p.hash }));
  const seat: SetupSeat = { id: stein.role.id, name: stein.role.name, who: { harness: null, model: null, effort: null },
    start: { role: stein.role.id, direction: { text: null, personal: true as const } }, reads: refs,
    may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null };
  return mitSetupHash({ format: SETUP_FORMAT, name: stein.role.name, setupHash: "", derivedFrom: null, derivedFromLine: [],
    seats: [seat], edges: [], packs: stein.packs, concepts: [], roles: [stein.role] });
}
/** DIE ROLLE ALS DATEI AN DER TÜR (GET /api/self/roles/<id>): dieselbe Probe wie jede Setup-Datei — ihr Starttext und ihre Packs dürfen keinen
 *  persönlichen Text der Bibliothek oder des Aufrufers tragen (ganz gesucht, ab einem Zeichen) — und dasselbe Tor (Namen, Tokens). */
export async function rolleAlsDatei(stein: RoleStein, q: SetupQuellen = {}): Promise<{ status: number; body: unknown }> {
  const datei = setupAusRolle(stein);
  let texte: string[] = [...(q.privateTexte ?? [])];
  try { if (q.bibliothek) texte = [...privateTexteAusWissen(await q.bibliothek()), ...texte]; }
  catch (e) { return { status: 409, body: { error: `Fleets Bibliothek ist hier nicht lesbar (${e instanceof Error ? e.message : String(e)}); ohne sie prüft niemand die Rolle auf persönlichen Text` } }; }
  const fund = persoenlicherTextInDatei(datei, texte);
  if (fund) return { status: 409, body: { error: persoenlichAbgewiesen(fund, q.tor), refusal: "personal-text" } };
  const tor = exportTor(datei, q.tor, "a role file");
  return tor ? { status: 409, body: { error: tor.error, refusal: tor.refusal } } : { status: 200, body: datei };
}

/** EINE GESPEICHERTE KONSTELLATION (die alte dateiFuer-Form) ALS SETUP. */
export function setupAusKonstellation(datei: Record<string, unknown>, form: Record<string, unknown>, hinweise: string[] = [],
  q: Pick<SetupQuellen, "dir" | "repoRoot"> = {}): SetupExport | string {
  const positionen = Array.isArray(datei.positionen) ? datei.positionen.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
  if (!positionen.length) return "die gespeicherte Konstellation hat keine lesbaren Positionen";
  const roles: SetupRole[] = [];
  const sammler = bausteinSammler();
  const { packs, concepts } = sammler, addPack = sammler.pack, addConcept = sammler.konzept;
  const seats: SetupSeat[] = [], edges: SetupEdge[] = [];
  for (const p of positionen) {
    const id = typeof p.id === "string" ? p.id : null;
    if (!id) return "eine Position hat keine lesbare Kennung";
    const name = typeof p.name === "string" ? p.name : id;
    const profil = rec(p.profil) ?? {};
    const abw = rec(p.abweichend) ?? {};
    const sitz = rec(p.sitz) ?? {};
    const darf = rec(sitz.darf) ?? {};
    const md = agentMdText(profil.datei);
    const own = agentMdText(p.eigeneDatei);
    const refs: SetupKnowledgeRef[] = [];
    const liest = Array.isArray(sitz.liest) ? sitz.liest.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
    // Ein Konzept reist als Konzeptblock, nicht zusätzlich als Pack aus der Kopie, die der Sitz unter `liest` liest:
    // sonst stünde sein Text nach einem zweiten Import zweimal im Start.
    const konzeptIds = new Set((Array.isArray(sitz.konzepte) ? sitz.konzepte : []).flatMap((x) => {
      const id = rec(x)?.id;
      return typeof id === "string" ? [id] : [];
    }));
    for (const x of liest) {
      const pid = typeof x.id === "string" ? x.id : null;
      const text = typeof x.text === "string" ? x.text : null;
      if (!pid || text === null || konzeptIds.has(pid)) continue;
      const quellen = Array.isArray(x.quellen) ? x.quellen.map(rec).filter((y): y is Record<string, unknown> => !!y)
        .map((y) => ({ path: typeof y.pfad === "string" ? y.pfad : "", anchor: typeof y.anker === "string" ? y.anker : "" })) : [];
      refs.push(addPack({ kind: "pack", id: pid, hash: hashText(text), text,
        useWhen: typeof x.wofuer === "string" ? x.wofuer : null, sources: quellen,
        ...(typeof x.author === "string" ? { author: x.author } : {}),
        ...(x.weg === "start" || x.weg === "skill" ? { way: x.weg } : {}) }));
    }
    const persoenlich = Array.isArray(sitz.persoenlich) ? sitz.persoenlich.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
    for (const x of persoenlich) {
      const pid = typeof x.id === "string" ? x.id : null;
      if (!pid) continue;
      const quellen = Array.isArray(x.quellen) ? x.quellen.map(rec).filter((y): y is Record<string, unknown> => !!y)
        .map((y) => ({ path: typeof y.pfad === "string" ? y.pfad : "", anchor: typeof y.anker === "string" ? y.anker : "" })) : [];
      refs.push(addPack({ kind: "pack", id: pid, hash: null, text: null, personal: true,
        useWhen: typeof x.wofuer === "string" ? x.wofuer : null, sources: quellen,
        ...(typeof x.author === "string" ? { author: x.author } : {}),
        ...(x.weg === "start" || x.weg === "skill" ? { way: x.weg } : {}) }));
    }
    const konzepte = Array.isArray(sitz.konzepte) ? sitz.konzepte.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
    for (const x of konzepte) {
      const cid = typeof x.id === "string" ? x.id : null;
      if (!cid) continue;
      const personal = x.personal === true, text = typeof x.text === "string" ? x.text : null;
      if (!personal && text === null) continue;
      refs.push(addConcept({ kind: "concept", id: cid, version: typeof x.version === "number" ? x.version : null,
        hash: personal ? null : hashText(text as string), text: personal ? null : text,
        ...(personal ? { personal: true as const } : {}),
        ...(typeof x.author === "string" ? { author: x.author } : {}),
        ...(typeof x.purpose === "string" ? { purpose: x.purpose } : {}) }));
    }
    // EIN ROLLENSITZ TRÄGT SEINEN ROLLENSTEIN: Starttext, Rechtebundel und die Packs, die die Rolle liest. Die Richtung
    // bleibt ihr eigener leerer Platz und steht nicht im Rollenstein.
    const roleId = typeof sitz.rolle === "string" && sitz.rolle
      ? sitz.rolle : typeof profil.rolle === "string" && profil.rolle !== "nur-ordner" ? profil.rolle : null;
    let role: SetupRole | null = null;
    if (roleId) {
      const stein = roleStein(roleId, q.dir, q.repoRoot ?? FLEET_ROOT);
      if (!stein) hinweise.push(`${name}: die Rolle „${roleId}“ ist hier nicht lesbar und reist ohne Rollenstein`);
      else {
        const roleRefs = stein.packs.map((p) => addPack(p));
        role = { ...stein.role, packs: roleRefs };
        for (const ref of roleRefs) if (!refs.some((x) => x.kind === ref.kind && x.id === ref.id && x.hash === ref.hash)) refs.push(ref);
        const schon = roles.find((r) => r.id === role!.id);
        if (!schon) roles.push(role);
        else role = schon;
      }
    }
    const nb = rec(sitz.notizbuch);
    let notebook: SetupNotebook | null = null;
    if (nb) {
      const notizen = Array.isArray(nb.notizen) ? nb.notizen.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
      const dateien = notizen.flatMap((x) => typeof x.datei === "string" && typeof x.text === "string" && noteId(x.datei) ? [{ datei: x.datei, text: x.text }] : []);
      // dasselbe Urteil wie jeder Export (Mängel 111): auch was im Sitz-Block mitreiste, wird nach Marke, Art und Inhalt gelesen, nicht nur weitergereicht
      const u = notizbuchUrteil(typeof nb.index === "string" ? nb.index : "", dateien);
      const notes: SetupNote[] = dateien.map((x): SetupNote => u.daheim.includes(x.datei) ? { id: x.datei, hash: null, text: null, personal: true }
        : { id: x.datei, hash: hashText(x.text), text: x.text });
      const daheim = Array.isArray(sitz.persoenlicheNotizen) ? sitz.persoenlicheNotizen.filter((x): x is string => typeof x === "string") : [];
      for (const id of daheim) if (!notes.some((n) => n.id === id)) notes.push({ id, hash: null, text: null, personal: true });
      notebook = { index: u.index, notes,
        home: (Number.isSafeInteger(nb.daheim) && Number(nb.daheim) >= 0 ? Number(nb.daheim) : daheim.length) + dateien.filter((x) => u.daheim.includes(x.datei)).length };
    }
    const wert = (k: "agent" | "modell" | "effort"): string | null => {
      const v = abw[k] ?? profil[k];
      return typeof v === "string" ? v : null;
    };
    // Was der Import selbst auffüllt, reist nicht als Wahl der Datei zurück (F4, der Rundlauf einer unveränderten Datei behält seinen Hash): der Modus „auto“ IST der Standard
    // einer Position, der Plan der Schiene „session“ ohne Werte ist der Standard eines Profils, und der Starttext der Rolle steht im Profil, weil der Import ihn dorthin
    // schrieb (schreibeMehrSitz) — er ist kein Purpose der Datei. Die Normalisierung steht beim Schreiben der Datei, nicht im Hash: die Hashes schon geschriebener Dateien gelten weiter.
    // EIN ROLLENSITZ MIT PURPOSE (Mängel 166): der Import legt den Purpose in die eigene Datei, weil das Profil den Starttext der Rolle trägt, und
    // markiert ihn dort (PURPOSE_PFAD); so reist er als Purpose zurück und nicht als eigene Datei
    const ownAlsPurpose = !!role && !!own && rec(p.eigeneDatei)?.pfad === PURPOSE_PFAD;
    const purposeDerDatei = md && !(role && md.text === role.start.text) ? md : ownAlsPurpose ? own : null;
    const modus = typeof darf.modus === "string" ? darf.modus : null;
    const planDerDatei = profil.schiene !== undefined || profil.werte !== undefined ? { schiene: profil.schiene, werte: profil.werte ?? {},
      schalter: profil.schalter ?? {}, autonomie: profil.autonomie ?? null, einV: profil.einV ?? 1, rechteV: profil.rechteV ?? 1 } : null;
    const seat: SetupSeat = { id, name,
      who: { harness: wert("agent"), model: wert("modell"), effort: wert("effort") },
      start: { ...(purposeDerDatei ? { purpose: { titel: purposeDerDatei.titel, text: purposeDerDatei.text } } : {}),
        ...(role ? { role: role.id, direction: { text: null, personal: true as const } } : {}),
        ...(own && !ownAlsPurpose ? { ownFile: { titel: own.titel, text: own.text } } : {}),
        ...(typeof p.ziel === "string" && p.ziel.trim() ? { goal: p.ziel } : {}),
        ...(schwelleOk(profil.uebergabeAb ?? profil.schwelle) ? { threshold: (profil.uebergabeAb ?? profil.schwelle) as number } : {}),
        ...(rec(p.ordner) ? { folder: { text: null, personal: true as const, hint: typeof rec(p.ordner)!.hint === "string" ? String(rec(p.ordner)!.hint) : null } } : {}) },
      reads: refs,
      may: { rechte: darf.rechte ?? p.rechte ?? null, permissionMode: modus === "auto" ? null : modus,
        ...(planDerDatei && JSON.stringify(kanon(planDerDatei)) !== JSON.stringify(kanon(PLAN_STANDARD)) ? { plan: planDerDatei } : {}) },
      worksWith: typeof p.meldetAn === "string" ? { reportsTo: p.meldetAn } : {}, notebook };
    seats.push(seat);
    if (typeof p.meldetAn === "string") edges.push({ from: id, to: p.meldetAn, kind: "reports-to" });
  }
  sammler.fertig(roles);
  const roh: SetupDatei = { format: SETUP_FORMAT,
    name: typeof form.name === "string" ? form.name : typeof datei.name === "string" ? datei.name : "Imported",
    setupHash: "", derivedFrom: null, derivedFromLine: [],
    seats, edges, packs, concepts, roles, ...(form.aufgabe ?? datei.aufgabe ? { task: form.aufgabe ?? datei.aufgabe } : {}),
    ...(Array.isArray(datei.laeufe) ? { runs: datei.laeufe } : {}) };
  const fertig = mitSetupHash(roh);
  // die Herkunft: der in der gespeicherten Konstellation abgelegte Ursprung, nicht ihr letzter Fassungs-Hash
  const herkunft: Herkunft = typeof form.setupHash === "string" && HEX64.test(form.setupHash)
    ? herkunftAusDatei({ setupHash: form.setupHash, derivedFrom: typeof form.abgeleitetVon === "string" ? form.abgeleitetVon : null,
      derivedFromLine: Array.isArray(form.derivedFromLine) ? form.derivedFromLine.filter((x): x is string => typeof x === "string") : [] })
    : typeof form.abgeleitetVon === "string" && HEX64.test(form.abgeleitetVon) ? { setupHash: form.abgeleitetVon } : {};
  const kette = ketteFuerExport(herkunft, fertig.setupHash);
  fertig.derivedFrom = kette.derivedFrom;
  fertig.derivedFromLine = kette.derivedFromLine;
  return { datei: fertig, hinweise };
}

/** ALTE DATEIEN: fleet-agent/1 und fleet: "konstellation" werden durch dieselbe Tür gelesen. */
export async function setupAusDatei(raw: unknown, q: SetupQuellen = {}): Promise<{ datei: SetupDatei; hinweise: string[]; legacy: boolean; weggelassen?: string[] } | string> {
  const r = rec(raw);
  if (!r) return "expected a JSON object";
  if (r.format === SETUP_FORMAT) {
    const d = pruefeSetupDatei(r);
    return typeof d === "string" ? d : { datei: d, hinweise: [], legacy: false };
  }
  if (r.format === AGENT_FORMAT) {
    const a = agentAusDatei(r, {}, () => null, []);
    if (typeof a === "string") return a;
    const d = await setupAusAgent(a.agent, q);
    return typeof d === "string" ? d : { datei: d.datei, hinweise: ["alte Agent-Datei fleet-agent/1 als Ein-Sitz-Setup gelesen", ...d.hinweise], legacy: true,
      ...(d.weggelassen ? { weggelassen: d.weggelassen } : {}) };
  }
  if (r.fleet === "konstellation") {
    const d = setupAusKonstellation(r, r, ["alte Konstellationsdatei fleet: \"konstellation\" als Setup gelesen"], q);
    return typeof d === "string" ? d : { datei: d.datei, hinweise: d.hinweise, legacy: true };
  }
  return `expected ${SETUP_FORMAT}, ${AGENT_FORMAT} or a fleet: "konstellation" file`;
}

// der Plan eines Profils, das der Import mit seinen Standardwerten anlegt (schreibeMehrSitz): er reist nicht als Wahl der Datei
const PLAN_STANDARD = { schiene: "session", werte: {}, schalter: {}, autonomie: null, einV: 1, rechteV: 1 };

// ---- import: preview, then write -----------------------------------------------------------------
export interface SetupVorschau {
  format: typeof SETUP_FORMAT; name: string; seats: number;
  /** der Setup-Hash der Datei: die Gleichheit zweier Fleets, im Fenster sichtbar (Stück 5, Punkt 5) */
  setupHash: string;
  packs: { id: string; hash: string | null; source: "local" | "carried" | "collision" | "personal" }[];
  concepts: { id: string; hash: string | null; source: "local" | "carried" | "collision" | "personal" }[];
  /** je Sitz Name, Rolle und Ziel, damit die Vorschau die Sitze nennt und nicht nur zählt; die Kanten dazu */
  seatList: { id: string; name: string; role: string | null; goal: string | null;
    /** was die Datei dem Sitz sonst zu lesen gibt und mit welchem Modus und welcher Schwelle er startet: alles, was die Person vor dem Schreiben sehen soll (Prüfung Stück 5, D5) */
    purpose: { titel: string; text: string } | null; ownFile: { titel: string; text: string } | null; mode: string | null; threshold: number | null }[];
  edges: SetupEdge[];
  personalPlaces: string[]; emptyPlaces: string[];
  collisions: { kind: "pack" | "concept" | "role"; id: string; neu: string }[];
  /** die Rechte, die der Import erbittet: die des Sitzes und je Rolle ihr Bundel */
  requestedRights: unknown[];
  requestedRoles: { id: string; name: string; rights: RechtId[]; text?: string }[];
  /** die Einträge für den Klassifizierer, die die Datei erbittet: ein Import gibt keinen, die Person gibt sie im Fenster */
  requestedClassifier: string[];
  hinweise: string[];
}
export interface Loesung { datei: SetupDatei; vorschau: SetupVorschau; zuSpeichern: SetupShelf }
export interface SetupImportAntwort { status: number; body: Record<string, unknown> }

const alsShelfPack = (p: SeatPack): SetupPack => alsPack(p);

async function lokalePacks(dir: string, q: SetupQuellen): Promise<{ packs: SetupPack[]; wissen: SeatKnowledge | null }> {
  const shelf = liesShelf(dir).packs;
  let k: SeatKnowledge | null = null;
  try { k = await (q.bibliothek?.() ?? null); } catch { /* shelf remains */ }
  // a pack the shelf brought shows up in the knowledge too (server.ts#seatKnowledgeFor): it is already in `shelf`, once
  const ausWissen = k ? k.packs.filter((p) => p.text !== null && p.mitgereist !== true).map(alsShelfPack) : [];
  return { packs: [...shelf, ...ausWissen], wissen: k };
}

/** Der Importtisch: gleicher Hash = lokale Kopie; neuer Id = mitgereister Text; gleicher Id, anderer Hash = id-hash8 (Kollisionsform, die src/sitz.ts#PACK_ID an einem Sitz besteht).
 * Eine ältere Datei kann die alte Form `id@hash8` wörtlich tragen (Export vor dieser Korrektur): sie wird vor jedem Vergleich normiert. */
export async function loeseBausteine(d: SetupDatei, q: SetupQuellen, dir: string): Promise<Loesung | string> {
  // EINE ÄLTERE DATEI MIT `id@hash8` WÖRTLICH (Export vor dieser Korrektur) fiel an src/sitz.ts#PACK_ID beim Sitz-Bau:
  // die Vorschau nannte `fleet-doors@ea89735f`, der Schreib-Lauf antwortete 500, das Regal blieb halb geschrieben
  // (Prüfung Schritt 6, D1). Der Import normiert die Kennung vor jedem Vergleich auf die Türform `id-hash8` —
  // dieselbe Umbenennung, die tuerPackId an einer Tür vollzieht — und nennt sie in der Vorschau.
  // ...und die neue Kennung ist frei vergeben (Mängel 297): trägt die Datei schon `x-aaaaaaaa` mit anderem Text, wird `x@aaaaaaaa` zu `x-aaaaaaaa-2`,
  // nie still zu demselben Namen. Eine Kennung bezeichnet in der Datei genau einen Block (pruefeSetupDatei), also reicht die Kennung als Schlüssel.
  const ALT = /^([a-z0-9][a-z0-9._-]{0,79})@([0-9a-f]{8})$/;
  const umbenannt = new Map<string, string>();
  const fest = new Set([...d.packs, ...d.concepts].map((b) => b.id).filter((id) => !ALT.test(id)));
  for (const b of [...d.packs, ...d.concepts]) {
    const m = ALT.exec(b.id);
    if (!m) continue;
    const neu = kollisionsId(m[1]!, m[2]!, b.kind === "pack" ? MAX_PACK_ID : MAX_KONZEPT_ID, fest);
    fest.add(neu);
    umbenannt.set(b.id, neu);
  }
  const sauber = (id: string): string => umbenannt.get(id) ?? id;
  d = {
    ...d,
    packs: d.packs.map((p) => ({ ...p, id: sauber(p.id) })),
    concepts: d.concepts.map((c) => ({ ...c, id: sauber(c.id) })),
    seats: d.seats.map((s) => ({ ...s, reads: s.reads.map((r) => ({ ...r, id: sauber(r.id) })) })),
    // der Hash einer Rolle zählt ihre Pack-Verweise MIT der Kennung (roleHash): wo die Umbenennung einen Verweis ändert, wird er neu gerechnet — sonst
    // lehnt liesShelf die Rolle beim Lesen still ab (Blick Schritt 6, N1)
    roles: d.roles.map((r) => {
      const packs = r.packs.map((ref) => ({ ...ref, id: sauber(ref.id) }));
      if (packs.every((ref, i) => ref.id === r.packs[i]!.id)) return { ...r, packs };
      const { hash: _alt, ...ohne } = r;
      return { ...ohne, packs, hash: roleHash({ ...ohne, packs }) };
    }),
  };
  const { packs: lokal, wissen } = await lokalePacks(dir, q);
  const shelf = liesShelf(dir);
  const neuPacks: SetupPack[] = [], neuConcepts: SetupConcept[] = [], leereAufRegal: SetupPack[] = [];
  const map = new Map<string, string>();
  const vorschau: SetupVorschau = { format: SETUP_FORMAT, name: d.name, setupHash: d.setupHash, seats: d.seats.length, packs: [], concepts: [],
    seatList: d.seats.map((s) => ({ id: s.id, name: s.name, role: s.start.role ?? null, goal: s.start.goal ?? null,
      purpose: s.start.purpose ? { titel: s.start.purpose.titel, text: s.start.purpose.text } : null, ownFile: s.start.ownFile ? { titel: s.start.ownFile.titel, text: s.start.ownFile.text } : null,
      mode: s.may.permissionMode ?? null, threshold: s.start.threshold ?? null })), edges: d.edges.map((e) => ({ ...e })),
    personalPlaces: d.seats.flatMap((s) => s.start.folder ? [`folder:${s.id}`] : []), emptyPlaces: d.seats.flatMap((s) => s.start.folder ? [`folder:${s.id}`] : []),
    collisions: [], requestedRights: [...d.seats.flatMap((s) => s.may.rechte ? [s.may.rechte] : []), ...d.roles.map((r) => r.rights)],
    requestedClassifier: [...new Set(d.seats.flatMap((s) => s.may.klassifizierer ?? []))],
    requestedRoles: d.roles.map((r) => ({ id: r.id, name: r.name, rights: [...r.rights], text: r.start.text })),
    hinweise: [...umbenannt.entries()].map(([alt, neu]) => `${alt} arrives as ${neu} (old collision form)`), };
  const packKey = (id: string, hash: string | null): string => `pack|${id}|${hash ?? "personal"}`;
  // ...auch die Kennungen der Datei selbst: eine Kollisionsform darf keinen Namen nehmen, den ein anderer Block der Datei trägt
  const idsPack = new Set([...lokal.map((p) => p.id), ...neuPacks.map((p) => p.id), ...d.packs.map((p) => p.id)]);
  for (const p of d.packs) {
    const k = packKey(p.id, p.hash);
    if (p.personal) {
      vorschau.personalPlaces.push(`pack:${p.id}`);
      // GEFÜLLT WIRD ER NUR MIT DEM EIGENEN TEXT DER PERSON (Mängel 170, server/sitz-wissen.ts#eigenerText) — dieselbe Regel wie beim Start, und die Vorschau sagt es
      const eigen = eigenerText(wissen, p.id);
      if (eigen) vorschau.hinweise.push(`pack:${p.id} — your own pack ${p.id} fills this personal place`);
      if (!eigen) {
        vorschau.emptyPlaces.push(`pack:${p.id}`);
        // ...und das Regal merkt sich den leeren Platz: die Tür weiß, dass der Name gewollt leer ist, und der Sitz liest ihn nicht (weggelassen)
        if (!shelf.packs.some((x) => x.id === p.id)) leereAufRegal.push({ ...p });
      }
      map.set(k, p.id);
      vorschau.packs.push({ id: p.id, hash: null, source: "personal" });
      continue;
    }
    const gleich = lokal.find((x) => x.id === p.id && x.hash === p.hash);
    if (gleich) {
      map.set(k, gleich.id);
      vorschau.packs.push({ id: gleich.id, hash: gleich.hash, source: "local" });
      // DER TEXT DER DATEI BLEIBT AUF DEM REGAL, auch wo die Bibliothek denselben Pack hat: Fleets Register gibt manchen nur im eigenen Repo
      // (seat-start), und ein Sitz aus dieser Datei in einem anderen Ordner liest ihn sonst nirgends (server.ts#seatKnowledgeFor). Im Register
      // steht der Pack weiter vorn, das Regal ersetzt ihn dort nie; es trägt nur denselben Text mit demselben Hash.
      if (p.text !== null && !shelf.packs.some((x) => x.id === gleich.id && x.hash === p.hash)) neuPacks.push({ ...p, id: gleich.id });
      continue;
    }
    const anders = lokal.find((x) => x.id === p.id && x.hash !== p.hash);
    // DERSELBE TEXT KAM SCHON EINMAL UNTER DER KOLLISIONSFORM (Mängel 298): ein zweiter Import erkennt die Regal-Kopie am Hash, statt eine weitere anzulegen
    const kopie = anders ? shelf.packs.find((x) => x.hash === p.hash && x.text !== null && kollisionsKandidaten(p.id, p.hash, MAX_PACK_ID).includes(x.id)) : undefined;
    if (kopie) {
      map.set(k, kopie.id);
      vorschau.collisions.push({ kind: "pack", id: p.id, neu: kopie.id });
      vorschau.packs.push({ id: kopie.id, hash: kopie.hash, source: "local" });
      continue;
    }
    if (anders) {
      // die Kollisionsform bleibt in der Kennzeichen-Schreibweise von src/sitz.ts#PACK_ID und unter ihrer Länge, sonst fällt der Sitz-Bau (D1, Mängel 298)
      const id = kollisionsId(p.id, p.hash, MAX_PACK_ID, idsPack);
      idsPack.add(id);
      const block = { ...p, id };
      neuPacks.push(block);
      map.set(k, id);
      vorschau.collisions.push({ kind: "pack", id: p.id, neu: id });
      vorschau.packs.push({ id, hash: block.hash, source: "collision" });
      continue;
    }
    const block = { ...p };
    neuPacks.push(block);
    idsPack.add(block.id);
    map.set(k, block.id);
    vorschau.packs.push({ id: block.id, hash: block.hash, source: "carried" });
  }
  // EINE ROLLE BRAUCHT IHRE PACKS AUF DEM REGAL: liesShelf prüft jede Rolle gegen die Packs des Regals, und roleStein liest den Text von dort. Ein Pack,
  // den die Bibliothek des Empfängers schon hat (source local), stünde sonst nirgends auf dem Regal, und die Rolle fiele still heraus. Er wandert mit
  // seinem Hash aufs Regal, es sei denn, das Regal trägt unter derselben Kennung schon einen anderen (ihn zu ersetzen risse die Rollen heraus, die ihn lesen).
  for (const ref of d.roles.flatMap((r) => r.packs)) {
    if (ref.hash === null || shelf.packs.some((x) => x.id === ref.id && x.hash === ref.hash) || neuPacks.some((x) => x.id === ref.id && x.hash === ref.hash)) continue;
    const block = d.packs.find((x) => x.id === ref.id && x.hash === ref.hash && x.personal !== true && x.text !== null);
    if (block) neuPacks.push({ ...block });
  }
  const lokalKonzepte: SetupConcept[] = [...shelf.concepts];
  for (const c of d.concepts) {
    const ausLedger = await (q.konzept?.(c.id) ?? null);
    const da = lokalKonzepte.find((x) => x.id === c.id)
      ?? (ausLedger ? { kind: "concept" as const, id: ausLedger.id, version: ausLedger.version,
        hash: ausLedger.personal ? null : ausLedger.hash, text: ausLedger.personal ? null : ausLedger.text,
        ...(ausLedger.personal ? { personal: true as const } : {}),
        ...(ausLedger.author ? { author: ausLedger.author } : {}), ...(ausLedger.purpose ? { purpose: ausLedger.purpose } : {}),
        ...(ausLedger.validity ? { validity: ausLedger.validity } : {}) } : null);
    const k = `concept|${c.id}|${c.hash ?? "personal"}`;
    if (c.personal) {
      vorschau.personalPlaces.push(`concept:${c.id}`);
      if (!da || da.personal !== true || da.text === null) vorschau.emptyPlaces.push(`concept:${c.id}`);
      map.set(k, c.id);
      vorschau.concepts.push({ id: c.id, hash: null, source: "personal" });
      continue;
    }
    if (da && da.hash === c.hash) {
      map.set(k, da.id);
      vorschau.concepts.push({ id: da.id, hash: da.hash, source: "local" });
      continue;
    }
    const kopie = da && da.hash !== c.hash ? lokalKonzepte.find((x) => x.hash === c.hash && kollisionsKandidaten(c.id, c.hash, MAX_KONZEPT_ID).includes(x.id)) : undefined;
    if (kopie) {
      map.set(k, kopie.id);
      vorschau.collisions.push({ kind: "concept", id: c.id, neu: kopie.id });
      vorschau.concepts.push({ id: kopie.id, hash: kopie.hash, source: "local" });
      continue;
    }
    if (da && da.id === c.id && da.hash !== c.hash) {
      // wie beim Pack: die Form muss src/sitz.ts#KONZEPT_ID bestehen (höchstens `k-` + 64 Zeichen)
      const id = kollisionsId(c.id, c.hash, MAX_KONZEPT_ID, new Set([...lokalKonzepte.map((x) => x.id), ...neuConcepts.map((x) => x.id), ...d.concepts.map((x) => x.id)]));
      const block = { ...c, id };
      neuConcepts.push(block);
      map.set(k, id);
      vorschau.collisions.push({ kind: "concept", id: c.id, neu: id });
      vorschau.concepts.push({ id, hash: block.hash, source: "collision" });
      continue;
    }
    const block = { ...c };
    neuConcepts.push(block);
    map.set(k, block.id);
    vorschau.concepts.push({ id: block.id, hash: block.hash, source: "carried" });
  }
  const um = (refs: readonly SetupKnowledgeRef[]): SetupKnowledgeRef[] => refs.map((ref) => {
    const id = map.get(`${ref.kind}|${ref.id}|${ref.hash ?? "personal"}`);
    if (!id) return ref;
    // ...auch eine Regal-Kopie unter der Kollisionsform (Mängel 298) trägt ihren Hash weiter
    const block = ref.kind === "pack" ? [...d.packs, ...neuPacks, ...lokal.filter((x) => x.hash === ref.hash)].find((x) => x.id === id)
      : [...d.concepts, ...neuConcepts, ...lokalKonzepte.filter((x) => x.hash === ref.hash)].find((x) => x.id === id);
    return { kind: ref.kind, id, hash: block?.hash ?? null };
  });
  // EINE ROLLE MIT EINER KENNUNG, DIE DAS REGAL SCHON MIT ANDEREM TEXT TRÄGT (Prüfung W3a Runde 1, Befund 4): das Regal ersetzt Rollen nach der Kennung,
  // und ein laufender Sitz liest seine Rolle beim Namen (roleStein). Die Rolle der Datei bekommt darum eine eigene Kennung `<id>-<hash8>`, die Sitze der
  // Datei zeigen auf sie, und die Vorschau nennt es als Kollision; gleicher Hash ist dieselbe Rolle
  const rollenNeu = new Map<string, string>();
  const rollenIds = new Set((shelf.roles ?? []).map((r) => r.id));
  const roles = d.roles.map((r): SetupRole => {
    const da = shelf.roles?.find((x) => x.id === r.id);
    if (!da || da.hash === r.hash) return r;
    const { hash: _alt, ...ohne } = r;
    // ...und eine Kopie, die ein früherer Import schon umbenannt hat, ist dieselbe Rolle, wenn ihr Inhalt gleich ist (der Hash zählt die Kennung mit): kein
    // zweites Exemplar, die Sitze zeigen auf sie (Runde 2, R2-2)
    const kopie = shelf.roles?.find((x) => x.id !== r.id && x.hash === roleHash({ ...ohne, id: x.id }));
    if (kopie) {
      rollenNeu.set(r.id, kopie.id);
      vorschau.collisions.push({ kind: "role", id: r.id, neu: kopie.id });
      return kopie;
    }
    const id = kollisionsId(r.id, r.hash, 71, rollenIds);
    rollenIds.add(id);
    rollenNeu.set(r.id, id);
    vorschau.collisions.push({ kind: "role", id: r.id, neu: id });
    return { ...ohne, id, hash: roleHash({ ...ohne, id }) };
  });
  const rolleUm = (id: string | undefined): string | undefined => id === undefined ? id : rollenNeu.get(id) ?? id;
  vorschau.seatList = vorschau.seatList.map((x) => ({ ...x, role: x.role === null ? null : rolleUm(x.role) ?? null }));
  vorschau.requestedRoles = vorschau.requestedRoles.map((x) => ({ ...x, id: rolleUm(x.id)! }));
  const seats = d.seats.map((s) => ({ ...s, reads: um(s.reads), ...(s.start.role !== undefined ? { start: { ...s.start, role: rolleUm(s.start.role) } } : {}) }));
  // DIE LEEREN PERSÖNLICHEN PLÄTZE BLEIBEN IN DER DATEI, die der Import weitergibt: sie werden nicht gespeichert (nur der
  // mitgereiste Text landet im Regal), aber sitzAusSetup braucht den Block, um den Platz am Sitz leer anzulegen.
  const persoenlichePacks = d.packs.filter((p) => p.personal === true);
  const persoenlicheKonzepte = d.concepts.filter((c) => c.personal === true);
  const datei: SetupDatei = { ...d, seats, roles, packs: [...persoenlichePacks, ...neuPacks,
    ...lokal.filter((p) => vorschau.packs.some((v) => v.source === "local" && v.id === p.id) && !neuPacks.some((n) => n.id === p.id))],
    concepts: [...persoenlicheKonzepte, ...neuConcepts, ...lokalKonzepte.filter((c) => vorschau.concepts.some((v) => v.source === "local" && v.id === c.id))] };
  return { datei, vorschau, zuSpeichern: { version: 1, packs: [...neuPacks, ...leereAufRegal], concepts: neuConcepts, roles } };
}

async function k15Lesen(dir: string): Promise<Record<string, unknown>> {
  try {
    const r = rec(JSON.parse(readFileSync(join(dir, SPEICHER_DATEI), "utf8")));
    return r ?? { fassungen: [], packs: [], profile: [], konstellationen: [] };
  } catch { return { fassungen: [], packs: [], profile: [], konstellationen: [] }; }
}
function schreibeAtomar(ziel: string, text: string): void {
  mkdirSync(join(ziel, ".."), { recursive: true, mode: 0o700 });
  const tmp = `${ziel}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, ziel);
}

async function schreibeEinSitz(d: SetupDatei, original: SetupDatei, dir: string, hinweise: string[], vorlage?: string): Promise<Record<string, unknown>> {
  const seat = d.seats[0]!;
  // EINE ROLLE REIST ALS BLOCK IN EINER KONSTELLATION, NIE ALS DER EINGEBAUTE ROLLENNAME EINES EIN-SITZ-AGENTEN.
  // importiereSetup schickt einen Rollensitz ohnehin durch schreibeMehrSitz; dieser Riegel hält den Weg auch für einen
  // künftigen Aufrufer zu (die Starttür liest eine Rolle nur als Block, sitz.darf.rolle).
  if (seat.start.role) throw new Error("a seat with a role travels as a constellation with its role block, never as a one-seat agent");
  const packIds = seat.reads.filter((r) => r.kind === "pack").map((r) => tuerPackId(r.id));
  const conceptIds = seat.reads.filter((r) => r.kind === "concept").map((r) => r.id);
  const recht = rechteAus(seat.may.rechte);
  // Eine Datei erbittet Rechte, sie gibt keine: die Stufe über „bauen“, die Befehle und jede Zusage (recht) kommen nicht an (behalten: leer) und stehen im
  // Hinweis; der Owner setzt sie selbst — sein PUT auf den Agenten nimmt die Marke „[Zitat entfernt]“ (eine Freigabe, POST /api/k15/freigabe, gibt es nur je Position).
  const deckel = recht ? rechteGedeckelt(recht, new Set()) : null;
  if (deckel?.gedeckelt.length) hinweise.push(`die Rechte aus der Datei über „bauen“ (${deckel.gedeckelt.join(", ")}) kommen gedeckelt an; der Owner setzt sie mit PUT /api/agenten/<id>`);
  const wahlen: Wahlen = {
    ...(seat.who.harness ? { harness: seat.who.harness } : {}), ...(seat.who.model ? { model: seat.who.model } : {}),
    ...(seat.who.effort ? { effort: seat.who.effort } : {}), ...(seat.may.permissionMode ? { permissionMode: seat.may.permissionMode } : {}),
    // FLEETS VORLAGE ERBITTET NUR: Bleibt nach dem Deckel nichts als die Bitte, trägt ihr Agent keine Rechte. Sonst setzte ein leeres „bauen“ eine Stufe, die der Sitz vorher
    // nicht hatte, und die Marke „mein Bot“ (Rechte.nurMarke) läse sich als Recht, in der Datei, im Kind und in der Nachfolge (server/bot-erkannt.test.ts). Die Bitte liegt in `erbeten`.
    ...(deckel && !(vorlage && deckel.gedeckelt.length && nurDieBitte(deckel.rechte)) ? { rechte: deckel.rechte } : {}),
    ...(packIds.length ? { bibliothek: packIds } : {}), ...(conceptIds.length ? { konzepte: conceptIds } : {}),
    ...(seat.start.threshold !== undefined ? { schwelle: seat.start.threshold } : {}),
  };
  const eigene = liesAgenten(dir);
  const vergeben = ["repo", "orchestratorin", ...eigene.map((a) => a.id)];
  const herkunft = herkunftAusDatei(original);
  const a = eigenerAgent({ name: d.name, wahlen,
    ...(seat.start.purpose ? { agentMd: { titel: seat.start.purpose.titel, text: seat.start.purpose.text } } : {}) },
    () => null, vergeben, Date.now(), { ...herkunft, importiert: true, ...(vorlage ? { vorlage } : { fremd: true as const, fragtErst: true as const }),
      // erste Nachricht, Ordner-Hinweis und die erbetenen Rechte kommen an wie bei einem Team; die Rechte warten auf die Person
      mit: { ...(seat.start.goal ? { ziel: seat.start.goal } : {}), ...(seat.start.folder ? { ordner: { hint: seat.start.folder.hint } } : {}),
        ...(recht && deckel?.gedeckelt.length && rec(seat.may.rechte) ? { erbeten: rec(seat.may.rechte)! } : {}),
        // die Einträge für den Klassifizierer: erbeten, nie gegeben (server/klassifizierer.ts); der Sitz startet ohne sie, bis die Person sie gibt
        ...(seat.may.klassifizierer?.length ? { klassifiziererErbeten: seat.may.klassifizierer } : {}) },
      // der Agent behält je Pack die Kennung UND den Hash der Datei: sein Start liest den Text mit diesem Hash (server.ts#packsNachHash)
      packHashes: Object.fromEntries(seat.reads.flatMap((r) => r.kind === "pack" && r.hash ? [[tuerPackId(r.id), r.hash]] : [])) });
  if (typeof a === "string") throw new Error(a);
  schreibAgenten(dir, [...eigene, a]);
  // ein Agent aus einer Sitz-Datei ist eine Zeile im Verlauf wie jeder gespeicherte (server/aenderungen.ts)
  merkeAenderung(dir, { art: "agent", ding: a.id, name: a.name, wer: { text: "an import of a setup file", slot: null, openedAt: null },
    why: "imported from a setup file", vorher: null, nachher: agentText(a), personal: false });
  // was die Datei erbat und nicht ankam, mit der Tür, die es gibt (nur wenn etwas fiel)
  const erbeten = recht && deckel?.gedeckelt.length ? { erbetenRechte: { agent: a.id, stufe: recht.stufe, ...(recht.recht?.length ? { recht: [...recht.recht] } : {}),
    door: `PUT /api/agenten/${a.id}` } } : {};
  if (seat.may.klassifizierer?.length) hinweise.push(`die Datei erbittet ${seat.may.klassifizierer.length} Einträge für den Klassifizierer; der Sitz startet ohne sie, bis der Owner sie gibt (PUT /api/agenten/${a.id})`);
  return { agent: eigeneAnsicht(a), ...erbeten, ...(seat.may.klassifizierer?.length ? { erbetenKlassifizierer: { agent: a.id, eintraege: [...seat.may.klassifizierer], door: `PUT /api/agenten/${a.id}` } } : {}) };
}

/** die Marke einer eigenen Datei, die der Purpose eines Rollensitzes ist (Mängel 166): der Export liest sie als Purpose, nicht als eigene Datei */
const PURPOSE_PFAD = "setup-purpose";
function quelleAusText(titel: string, text: string, pfad = "setup"): Quelle {
  const t = titel.trim() || "Purpose";
  return { titel: t, v: 1, pfad, abschnitte: [{ titel: "", text }] };
}
function sitzAusSetup(seat: SetupSeat, d: SetupDatei): Record<string, unknown> {
  const pack = (id: string) => d.packs.find((p) => p.id === id);
  const concept = (id: string) => d.concepts.find((c) => c.id === id);
  const role = seat.start.role ? d.roles.find((r) => r.id === seat.start.role) : null;
  const reads = [...seat.reads, ...(role?.packs ?? [])].filter((r, i, a) => a.findIndex((x) => x.kind === r.kind && x.id === r.id && x.hash === r.hash) === i);
  const liest = reads.filter((r) => r.kind === "pack").flatMap((r) => {
    const p = pack(r.id);
    const personal = !!p && (p.personal === true || istPersoenlich(p.id));
    return p && p.text !== null && !personal ? [{ id: p.id, weg: p.way ?? "start",
      quellen: p.sources.map((s) => ({ pfad: s.path, anker: s.anchor })), wofuer: p.useWhen, text: p.text,
      ...(p.author ? { author: p.author } : {}) }] : [];
  });
  const persoenlich = reads.filter((r) => r.kind === "pack").flatMap((r) => {
    const p = pack(r.id);
    const personal = !!p && (p.personal === true || istPersoenlich(p.id));
    return p && personal ? [{ id: p.id, weg: p.way ?? "start", quellen: p.sources.map((s) => ({ pfad: s.path, anker: s.anchor })),
      wofuer: p.useWhen, text: null, ...(p.author ? { author: p.author } : {}) }] : [];
  });
  // Konzepte laufen in dieser Runde als Text unter liest mit; ihr eigener Baustein steht im Regal.
  for (const r of reads.filter((x) => x.kind === "concept")) {
    const c = concept(r.id);
    if (c && c.text !== null && !c.personal) liest.push({ id: c.id, weg: "start", quellen: [], wofuer: c.purpose ?? null, text: c.text,
      ...(c.author ? { author: c.author } : {}) });
  }
  const nb = seat.notebook ? { index: seat.notebook.index,
    notizen: seat.notebook.notes.filter((n) => !n.personal && n.text !== null).map((n) => ({ datei: n.id, text: n.text as string })), daheim: seat.notebook.home } : null;
  const persoenlicheNotizen = seat.notebook?.notes.filter((n) => n.personal).map((n) => n.id) ?? [];
  const konzepte = reads.filter((r) => r.kind === "concept").flatMap((r) => {
    const c = concept(r.id);
    return c ? [{ id: c.id, version: c.version, hash: c.hash, text: c.text, ...(c.personal ? { personal: true as const } : {}),
      ...(c.author ? { author: c.author } : {}), ...(c.purpose ? { purpose: c.purpose } : {}) }] : [];
  });
  return { liest, persoenlich, darf: { rechte: seat.may.rechte ?? null, modus: seat.may.permissionMode ?? "auto",
      ...(role ? { rolle: [...role.rights] } : {}) }, notizbuch: nb,
    ...(role ? { rolle: role.id } : {}),
    ...(seat.start.direction || role ? { richtung: { text: null, personal: true as const } } : {}),
    ...(konzepte.length ? { konzepte } : {}), ...(persoenlicheNotizen.length ? { persoenlicheNotizen } : {}) };
}

const PLAN_ROLES: ReadonlySet<string> = new Set(["lane", "main", "orchestratorin", "nur-ordner"]);
/** `marke`: wer die Konstellation schreibt, wenn nicht ein Import (der Autor und der Satz im Speicher); ohne sie ist es ein Import. */
export async function schreibeMehrSitz(d: SetupDatei, original: Parameters<typeof herkunftAusDatei>[0], dir: string, jetzt: number,
  marke: { autor: string; satz: string; fremd?: true } = { autor: "setup", satz: "imported" }): Promise<Record<string, unknown>> {
  const roleOf = (s: SetupSeat): SetupRole | null => s.start.role ? d.roles.find((r) => r.id === s.start.role) ?? null : null;
  // A ROLE STAYS A BLOCK: its start text and sitz.darf.rolle travel; the profile never takes the built-in Orchestratorin name,
  // because the start door maps `rolle` alone to Fleet's bypass track. Other plan roles (lane/main) keep their id only so a
  // re-export can find the same role block; the role's rights still come from sitz.darf.rolle after the owner's confirmation.
  const profilRolle = (role: SetupRole | null): Profil["rolle"] =>
    role && role.id !== "orchestratorin" && PLAN_ROLES.has(role.id) ? role.id as Profil["rolle"] : "nur-ordner";
  const profile = d.seats.map((s): Profil => {
    const role = roleOf(s);
    return { id: `setup-${s.id}`, name: s.name, glyph: "file", v: 1, kurz: "", satz: "", autor: "setup",
      rolle: profilRolle(role), schiene: "session",
      agent: s.who.harness ?? null, modell: s.who.model ?? null, effort: s.who.effort ?? null,
      schwelle: s.start.threshold ?? null, schalter: {}, nativ: null, einV: 1, rechteV: 1, werte: {}, autonomie: null,
      ...(role ? { datei: quelleAusText(role.name, role.start.text) }
        : s.start.purpose ? { datei: quelleAusText(s.start.purpose.titel, s.start.purpose.text) } : {}) };
  });
  const positionen = d.seats.map((s) => {
    const role = roleOf(s);
    const own = s.start.ownFile ? quelleAusText(s.start.ownFile.titel, s.start.ownFile.text)
      : role && s.start.purpose ? quelleAusText(s.start.purpose.titel, s.start.purpose.text, PURPOSE_PFAD) : null;
    return { id: s.id, name: s.name, profil: profile.find((p) => p.id === `setup-${s.id}`)!,
      ...(s.worksWith.reportsTo ? { meldetAn: s.worksWith.reportsTo } : {}), sitz: sitzAusSetup(s, d),
      ...(own ? { eigeneDatei: own } : {}),
      ...(s.start.goal ? { ziel: s.start.goal } : {}), ...(s.start.folder ? { ordner: { hint: s.start.folder.hint } } : {}) };
  });
  const herkunft = herkunftAusDatei(original);
  const roh = { fleet: "konstellation", format: 1, name: d.name, version: 1, satz: marke.satz, autor: marke.autor, positionen,
    ...herkunft, ...(d.task !== undefined ? { aufgabe: d.task } : {}),
    ...(Array.isArray(d.runs) ? { laeufe: d.runs } : {}) };
  const imp = importKonst(JSON.stringify(roh), PROFILE0, jetzt);
  if (typeof imp === "string") throw new Error(imp);
  const k = imp.k as Konst & { setupHash?: string; derivedFromLine?: string[] };
  k.setupHash = herkunft.setupHash;
  k.abgeleitetVon = herkunft.abgeleitetVon;
  k.derivedFromLine = [...(herkunft.derivedFromLine ?? [])];
  const alt = await k15Lesen(dir);
  const altProfile = Array.isArray(alt.profile) ? alt.profile.map(rec).filter((x): x is Record<string, unknown> => !!x) : [];
  const neue = imp.neueProfile.filter((p) => !altProfile.some((x) => x.id === p.id));
  const alleProfile = [...PROFILE0, ...altProfile as unknown as Profil[], ...neue];
  // EINE FREMDE DATEI FRAGT ZUERST (Stück 5, Punkt 6): die Konstellation trägt die Marke, bis die Person sie selbst speichert; ihre Sitze starten, wo die Datei „auto“ nennt, in manual (sitzDerTuer)
  const form = { id: k.id, ...exportObjekt({ ebene: "konst", voll: true, konst: [k], k, profile: alleProfile, q: null, p: alleProfile[0]! }),
    ...herkunft, ...(marke.fremd ? { fremd: true as const } : {}) };
  const konstellationen = [...(Array.isArray(alt.konstellationen) ? alt.konstellationen : []), form]
    .filter((x, i, a) => a.findIndex((y) => rec(y)?.id === rec(x)?.id) === i);
  schreibeAtomar(join(dir, SPEICHER_DATEI), JSON.stringify({ ...alt, profile: [...altProfile, ...neue], konstellationen }));
  await merkeFassungen([form], dir, jetzt);
  return { konstellation: { id: k.id, name: d.name, seats: d.seats.length } };
}

/** EIN IMPORT: erst die Vorschau (kein Schreiben), dann `schreiben: true`. */
export async function importiereSetup(raw: unknown, q: SetupQuellen & { dir: string }, opts: { schreiben?: boolean; jetzt?: number; vorlage?: string } = {}): Promise<SetupImportAntwort> {
  const gel = await setupAusDatei(raw, q);
  if (typeof gel === "string") return { status: 400, body: { error: gel } };
  // EINTRÄGE FÜR DEN KLASSIFIZIERER REISEN MIT EINEM EINZELNEN AGENTEN: eine Position eines Teams hat noch keinen Ort, an dem die Person sie gibt — die Datei
  // geht nicht durch, statt sie still fallen zu lassen
  if ((gel.datei.seats.length > 1 || gel.datei.seats.some((x) => !!x.start.role)) && gel.datei.seats.some((x) => x.may.klassifizierer?.length))
    return { status: 400, body: { error: "classifier entries (may.klassifizierer) travel with a one-seat agent without a role; a team seat or a role seat carries none yet" } };
  const loes = await loeseBausteine(gel.datei, q, q.dir);
  if (typeof loes === "string") return { status: 400, body: { error: loes } };
  const vorschau = { ...loes.vorschau, hinweise: [...gel.hinweise, ...loes.vorschau.hinweise] };
  if (!opts.schreiben) return { status: 200, body: { geschrieben: false, vorschau } };
  const shelf = liesShelf(q.dir);
  const shelfDatei = setupShelfPfad(q.dir);
  const vorher = existsSync(shelfDatei) ? readFileSync(shelfDatei, "utf8") : null;
  const hinweise = [...vorschau.hinweise];
  try {
    // das Regal hält je (Kennung, Hash) einen Text: ein zweiter Import mit derselben Kennung und anderem Hash ersetzt den ersten nicht
    schreibShelf(q.dir, { version: 1, packs: [...shelf.packs.filter((p) => !loes.zuSpeichern.packs.some((n) => n.id === p.id && n.hash === p.hash)), ...loes.zuSpeichern.packs],
      concepts: [...shelf.concepts.filter((c) => !loes.zuSpeichern.concepts.some((n) => n.id === c.id)), ...loes.zuSpeichern.concepts],
      roles: [...(shelf.roles ?? []).filter((r) => !loes.zuSpeichern.roles?.some((n) => n.id === r.id)), ...(loes.zuSpeichern.roles ?? [])] });
    // A role seat travels as a seat of a constellation, even when it is the only seat: the owner confirms its rights at
    // POST /api/k15/freigabe on that position, and an imported role never starts in bypass.
    const mitRolle = loes.datei.seats.some((s) => !!s.start.role);
    const geschrieben = loes.datei.seats.length === 1 && !mitRolle
      ? await schreibeEinSitz(loes.datei, gel.datei, q.dir, hinweise, opts.vorlage)
      : await schreibeMehrSitz(loes.datei, gel.datei, q.dir, opts.jetzt ?? Date.now(), { autor: "setup", satz: "imported", ...(opts.vorlage ? {} : { fremd: true as const }) });
    // `weggelassen`: die Packs, die der Sitz nicht liest, weil die Datei keinen Text für sie hat (die Bibliothek des Lesers kennt sie nicht, oder es ist ein
    // persönlicher Platz des Absenders, für den hier kein eigener Text steht): beim Namen, damit der Owner sie sieht
    const weggelassen = [...new Set([...(gel.weggelassen ?? []), ...loes.vorschau.emptyPlaces.filter((x) => x.startsWith("pack:")).map((x) => x.slice(5))])];
    return { status: 201, body: { geschrieben: true, vorschau: { ...vorschau, hinweise }, ...geschrieben, ...(weggelassen.length ? { weggelassen } : {}) } };
  } catch (e) {
    // EIN IMPORT, DER NICHT FERTIG WIRD, HINTERLÄSST DAS REGAL, WIE ES WAR (Prüfung Schritt 6, D1): die Rollen
    // brauchen ihre Packs auf dem Regal (roleStein liest den Text von dort), darum steht es, bevor der letzte
    // Sitz steht; wer beim Sitz-Bau fliegt, stellt die alten Bytes wieder her, damit kein halber Import bleibt.
    if (vorher === null) rmSync(shelfDatei, { force: true });
    else schreibeAtomar(shelfDatei, vorher);
    return { status: 500, body: { error: e instanceof Error ? e.message : String(e) } };
  }
}

// ---- doors ---------------------------------------------------------------------------------------
export interface SetupServer extends SetupQuellen {
  dir: string;
  /** die alte dateiFuer-Form einer gespeicherten Konstellation, mit ihren Sitz-Blöcken */
  konstellationDatei: (id: string, repo: string | null) => Promise<{ datei: Record<string, unknown>; hinweise: string[] } | string>;
  konstellation: (id: string) => Promise<Record<string, unknown> | null>;
  agenten: () => Promise<readonly AgentAnsicht[]>;
}
const antwort = (body: unknown, status = 200): Response => Response.json(body, { status });
// DAS TOR (server/export-tor.ts): eine Setup-Datei mit einem Wort der Namensliste oder einem Token geht nicht hinaus, an der Tür des Owners wie an der Self-Tür
const torOder = (d: SetupExport, q: SetupQuellen): Response => {
  const tor = exportTor(d.datei, q.tor, "a setup file");
  return tor ? antwort({ error: tor.error, refusal: tor.refusal }, 409) : antwort(d);
};
const VORLAGEN_PFAD = "vorlagen";
async function vorlageAusBibliothek(id: unknown, q: SetupServer): Promise<SetupDatei | string> {
  if (typeof id !== "string") return "vorlage is the id of one of Fleet's templates (GET /api/setups/vorlagen)";
  if (!q.bibliothek) return "Fleet's library is not readable here, so no template can be built";
  try { return vorlageDatei(id, await q.bibliothek()); } catch (e) { return `Fleet's library could not be read (${e instanceof Error ? e.message : String(e)})`; }
}

// `ownerTuer`: nur der Aufruf von der Tür des Owners; die Self-Tür ruft ohne, ihr Import einer Vorlage trägt keine Herkunft (server/agenten.ts#SUPER_FLEETBOT)
export async function setupRoute(req: Request, url: URL, q: SetupServer, ownerTuer = false): Promise<Response> {
  const rest = url.pathname.slice(SETUP_ROUTE.length).split("/").filter(Boolean).map(decodeURIComponent);
  if (rest.length === 2 && rest[1] === "datei" && req.method === "GET") {
    const id = rest[0]!;
    const agent = (await q.agenten()).find((a) => a.id === id && a.art === "eigen");
    if (agent) {
      // ANGEKREUZT, NUR AN DER TÜR DES OWNERS: die Einträge aus den Einstellungen der Person kommen nur mit ihrem Klick in die Datei; eine Session sieht und nimmt keinen
      const d = await setupAusAgent(agent, ownerTuer ? q : { ...q, nutzerKlassifizierer: undefined }, ownerTuer ? url.searchParams.getAll("klassifizierer") : []);
      return typeof d === "string" ? antwort({ error: d }, 409) : torOder(d, q);
    }
    const form = await q.konstellation(id);
    if (!form) return antwort({ error: `no own agent and no saved constellation „${id}“` }, 404);
    const alte = await q.konstellationDatei(id, url.searchParams.get("repo"));
    if (typeof alte === "string") return antwort({ error: alte }, 409);
    const d = setupAusKonstellation(alte.datei, form, alte.hinweise, q);
    return typeof d === "string" ? antwort({ error: d }, 409) : torOder(d, q);
  }
  // DIE MARKE EINES EIGENEN PACKS UMSCHALTEN, aus der Vorschau beim Teilen (Stück 5, Punkt 4): nur an der Tür des Owners, nur ein Pack dieses Agenten, nur ein eigener
  if (rest.length === 3 && rest[1] === "packs" && req.method === "PUT") {
    if (!ownerTuer) return antwort({ error: "the mark of a pack is set at the owner's door" }, 403);
    const body = rec(await req.json().catch(() => null));
    if (!body || typeof body.personal !== "boolean" || Object.keys(body).length !== 1) return antwort({ error: "expected { personal: true | false }" }, 400);
    const agent = (await q.agenten()).find((a) => a.id === rest[0] && a.art === "eigen");
    if (!agent) return antwort({ error: `no own agent „${rest[0]}“` }, 404);
    const liste = Array.isArray(agent.wahlen.bibliothek) ? packIdsDerListe(agent.wahlen.bibliothek) : [];
    if (!liste.includes(rest[2]!)) return antwort({ error: `„${rest[2]}“ is not one of this agent's packs` }, 404);
    const r = setzePackMarke(q.dir, rest[2]!, body.personal);
    if (r === "privat") return antwort({ error: `„${rest[2]}“ is the owner's private pack and stays home` }, 409);
    if (!r) return antwort({ error: `„${rest[2]}“ is not a pack of your own — Fleet's library packs carry their mark in the repo` }, 404);
    return antwort({ ok: true, id: r.id, personal: r.personal === true, vorStand: r.vorStand === true });
  }
  // FLEETS VORLAGEN (server/vorlagen.ts): die Liste, eine als Datei, und der Import mit `vorlage` statt `datei` — dieselbe Prüfung, dasselbe Schreiben.
  // `erbittet`: was die Spitze erbittet (Zeile 306a), damit die Menüzeile es nennt, bevor die Vorlage je importiert wurde
  if (rest[0] === VORLAGEN_PFAD && req.method === "GET" && rest.length === 1)
    return antwort({ vorlagen: VORLAGEN.map((v) => ({ ...v, erbittet: [...templateErbittet(v.id)], datei: `${SETUP_ROUTE}/${VORLAGEN_PFAD}/${v.id}/datei`, import: { vorlage: v.id } })) });
  if (rest[0] === VORLAGEN_PFAD && req.method === "GET" && rest.length === 3 && rest[2] === "datei") {
    const d = await vorlageAusBibliothek(rest[1]!, q);
    if (typeof d === "string") return antwort({ error: d }, 404);
    const tor = exportTor(d, q.tor, "a template file");
    return tor ? antwort({ error: tor.error, refusal: tor.refusal }, 409) : antwort(d);
  }
  if (rest.length === 1 && rest[0] === "import" && req.method === "POST") {
    const body = rec(await req.json().catch(() => null));
    if (!body || !("datei" in body) === !("vorlage" in body)) return antwort({ error: "expected { datei, schreiben? } or { vorlage, schreiben? }" }, 400);
    // nur der Vorlagenweg kennt die 404; ein Text unter `datei` geht wie vorher an die Prüfung (400 „expected a JSON object“)
    const vorlage = "vorlage" in body ? await vorlageAusBibliothek(body.vorlage, q) : null;
    if (typeof vorlage === "string") return antwort({ error: vorlage }, 404);
    const datei = vorlage ?? body.datei;
    const r = await importiereSetup(datei, q, { schreiben: body.schreiben === true, ...(ownerTuer && vorlage ? { vorlage: body.vorlage as string } : {}) });
    return antwort(r.body, r.status);
  }
  return antwort({ error: "not found" }, 404);
}

