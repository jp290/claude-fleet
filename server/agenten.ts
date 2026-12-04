// EIN AGENT IST EIN GESPEICHERTES OBJEKT MIT NAMEN (docs/start/direction.md Schritt 3, „A setup travels whole“; Owner 24.10.: „[Zitat entfernt]“
// ). Er trägt die Wahlen, mit denen eine Tür einen Sitz öffnet, seine Agent-MD und, wenn er eine Kopie ist,
// `kopieVon` mit dem Hash des Originals. Aus ihm entsteht beim Start die Fassung (server/fassung.ts): sie zeigt ihn mit Namen und Hash.
//
// DIE WAHLEN STEHEN UNTER DEN NAMEN DER TÜRFELDER, nicht unter den fünf Überschriften der Fassung: `model`, `permissionMode`, `weglassen`
// … sind das Vokabular, das jede Tür schon liest. Welche Überschrift eine Wahl in der Ansicht bekommt, rechnet die Fassung; eine andere
// Gliederung der Ansicht braucht darum keine Migration dieser Datei. Eine Aufgabe gehört nicht zum Agenten: sie kommt an der Tür dazu.
//
// WOHER AGENTEN KOMMEN: eigene liegen in `<STATE_DIR>/agenten.json`; eingebaut sind der Agent des Repos und die Orchestratorin; die Profile
// und die Positionen der gespeicherten Konstellationen des Fensters „Neue Session“ (k15-eigenes.json) erscheinen als Agenten, die auf sie
// zeigen (`profil`, `sitz`), ohne dass dort etwas umgeschrieben wird: ein Start aus ihnen trägt genau die Felder, die die Tür schon kennt.
// Eingebaute und abgeleitete ändert man nicht, man kopiert sie; die Kopie ist ein eigener Agent mit allem, was sie trägt, ausgeschrieben.
//
// DER HASH deckt ab, was den Start formt: die Wahlen und die Agent-MD. Name, Kennung, Herkunft und Zeit sind Anzeige.
import { createHash } from "node:crypto";
import { merkeAenderung, pruefeRestores, whyDerTuer } from "./aenderungen";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { rechteGedeckelt } from "../src/sitz";
import { rechteAus, type RechtId } from "../session-rechte";
import { agentMdText, MAX_AGENTMD_BYTES, type AgentMd } from "./agentmd";
import { kanon, type Fassung } from "./fassung";
import { weiterAlsManual } from "./eigenes-setup";
import { klassifiziererDerTuer } from "./klassifizierer";
import { listeMitWegen, packIdsDerListe, type PackWeg } from "./sitz-wissen";
import { exportTor, type ExportTorQuelle } from "./export-tor";

export const AGENTEN_DATEI = "agenten.json";
export const AGENTEN_ROUTE = "/api/agenten";
export const AGENT_FORMAT = "fleet-agent/1";
export const MAX_AGENTEN = 100;

/** Die Wahlen, die jede Tür liest, mit ihrem Türnamen. */
export const WAHL_FELDER = ["harness", "model", "effort", "permissionMode", "rechte", "tools", "weglassen", "bibliothek", "konzepte", "notizbuch",
  "remote", "autoModeEnvironment", "schwelle", "klassifizierer", "schlank"] as const;
/** Bezüge auf einen Ort dieser Fleet: ein Profil oder eine Position des Fensters, oder die Rolle (nur die Orchestratorin ist eingebaut). */
export const BEZUG_FELDER = ["profil", "sitz", "rolle"] as const;
export type WahlFeld = (typeof WAHL_FELDER)[number] | (typeof BEZUG_FELDER)[number];
export type Wahlen = Partial<Record<WahlFeld, unknown>>;
const ALLE_FELDER: readonly string[] = [...WAHL_FELDER, ...BEZUG_FELDER];
/** Die Felder, die nur auf einen Ort dieser Fleet zeigen: ein eigener Agent trägt sie nicht ausgeschrieben, ein Export nie. */
const NUR_HIER: readonly WahlFeld[] = ["profil", "sitz"];
export const ROLLEN: Readonly<Record<string, { label: string; name: string }>> = { orchestratorin: { label: "Orchestrator", name: "Orchestrator" } };

/** Die Agent-MD eines Agenten. `profil` ist der Name, unter dem sie im Systemprompt steht und dessen Notizbuch der Sitz bekommt. */
export interface AgentMdTeil { readonly titel: string; readonly text: string; readonly profil: string }
export interface KopieVon { readonly id: string; readonly name: string; readonly hash: string }
export type AgentArt = "eigen" | "eingebaut" | "profil" | "position";

export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly wahlen: Wahlen;
  readonly agentMd: AgentMdTeil | null;
  readonly kopieVon?: KopieVon;
  /** der Hash, den die Datei trug, aus der er importiert wurde („derived from“) */
  readonly abgeleitetVon?: string;
  /** der Setup-Hash dieses Stands (Schritt 3; Schritt 4 macht ihn zum Setup-Hash) */
  readonly setupHash?: string;
  /** die Kette hinter abgeleitetVon, neueste zuerst */
  readonly derivedFromLine?: readonly string[];
  /** aus einer Datei gekommen und seither nicht vom Owner geändert: startet nie in bypass */
  readonly importiert?: true;
  /** die Vorlage von Fleet, aus der dieser Server ihn an der Tür des Owners gebaut hat; setzt nie eine Datei oder ein Körper (SUPER_FLEETBOT unten) */
  readonly vorlage?: string;
  /** DIE PACKS, DIE DIE DATEI NANNTE, MIT IHREM HASH ({ Kennung: sha256 des Textes }, nur die der Liste `wahlen.bibliothek`): ein Sitz aus diesem Agenten
   *  liest je Pack den Text mit diesem Hash — den des Registers, wenn er passt, sonst den vom Regal —, nicht den, den die Kennung im Ordner gerade
   *  hat (server.ts#packsNachHash). Ohne Eintrag gilt die Kennung allein. */
  readonly packHashes?: Readonly<Record<string, string>>;
  /** von der Session in diesem Slot gespeichert oder kopiert (Self-Tür, server/setup-tueren.ts) und seither nicht vom Owner
   *  geändert: dieselbe Wirkung wie `importiert` — startet nie in bypass, nie in einer Rolle, seine Rechte gedeckelt */
  readonly vonSitz?: number;
  /** DIE HERKUNFT AUS EINER FREMDEN DATEI ÜBERLEBT DAS SPEICHERN (Stück 5, Punkt 8): ein Agent, der aus einer Datei kam, die nicht Fleets Vorlage ist, und jede Kopie,
   *  jede Änderung des Owners und jedes Speichern eines Sitzes daraus bleiben „[Zitat entfernt]“. Es nimmt ihm nichts (die Marke `importiert` geht weiter, wenn der Owner ihn ändert), aber
   *  ein Sitz daraus ersetzt die eigenen Packs der Person nicht (server/pack-herkunft.ts). */
  readonly fremd?: true;
  /** EIN AGENT AUS EINER FREMDEN DATEI FRAGT ZUERST NACH (Stück 5, Punkt 6): solange diese Marke steht, startet er im Modus „manual“, wo die Datei „auto“ nennt oder nichts sagt.
   *  Sie kommt mit dem Import einer Datei, die nicht Fleets Vorlage ist (der Server setzt die Vorlage, nie eine Datei), wandert in jede Kopie und geht weg, wenn die Person den Modus
   *  ändert. Sie ist nicht im Hash: die Datei trägt sie nie. */
  readonly fragtErst?: true;
  /** WAS EINE EINZELNE SITZ-DATEI WIE EIN TEAM TRÄGT (Stück 5, Punkt 3): die erste Nachricht des Sitzes (ohne eigene Aufgabe im Fenster geht sie als `goal` an die Tür), der Ordner-Hinweis
   *  (ein relativer Pfad als Vorschlag; der Ordner selbst gehört der Person) und die Rechte, die die Datei erbat und nicht bekam (`erbeten`, wie die Datei sie schrieb: die Person gibt sie im Fenster). */
  readonly ziel?: string;
  readonly ordner?: { readonly hint: string | null };
  readonly erbeten?: Readonly<Record<string, unknown>>;
  /** die Einträge für den Klassifizierer, die die Datei erbat (server/klassifizierer.ts): ein Sitz startet ohne sie, bis die Person sie im Fenster gibt */
  readonly klassifiziererErbeten?: readonly string[];
  readonly am: number;
  readonly hash: string;
}
/** Was die Liste zeigt: der Agent, woher er kommt, und ob man ihn ändern kann. */
export interface AgentAnsicht extends Agent { readonly art: AgentArt; readonly aenderbar: boolean; readonly quelle: string;
  /** bei einer Position einer gespeicherten Konstellation: wie das Team heißt, wie viele Sitze es hat und ob diese Position oben steht (nichts meldet sie an), damit das Fenster eine Startzeile für das Team zeigt */
  readonly team?: { readonly konst: string; readonly name: string; readonly sitze: number; readonly spitze: boolean }
  /** die gespeicherte Rolle, wie die Person sie liest („Orchestrator“, „Checker“ — q.rollenName), nie die rohe Kennung (Zeile 151);
   *  null: die Kennung löst hier zu keinem Stein — das Fenster sagt die einfachen Worte (Zeile 191-a) */
  readonly rolleLabel?: string | null }
/** Was ein Slot von seinem Agenten trägt und die Fassung zeigt. */
export interface AgentBezug { readonly id: string; readonly name: string; readonly hash: string; readonly kopieVon?: KopieVon; readonly abgeleitetVon?: string;
  /** der Setup-Hash des Stands, aus dem dieser Agent kam (Import oder Kopie); Schritt 4: der Start nennt ihn als seinen Setup-Hash */
  readonly setupHash?: string }

const rec = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : null;
/** DIE HASHES EINES AGENTEN AUS EINER DATEI (Mängel 170): seine packHashes, und {} für einen, der aus einer Datei kam und keinen geteilten Pack trägt (eine leere
 *  Karte fällt beim Speichern weg). Woher er kam, sagen die Marken, die auch die Änderung des Owners behält (setupHash, abgeleitetVon, fremd); null = ein Agent von hier. */
export const packHashesVon = (a: { readonly packHashes?: Readonly<Record<string, string>>; readonly importiert?: true; readonly fremd?: true;
  readonly setupHash?: string; readonly abgeleitetVon?: string }): Readonly<Record<string, string>> | null =>
  a.packHashes ?? (a.importiert || a.fremd || a.setupHash || a.abgeleitetVon ? {} : null);
/** `packHashes` aus dem Speicher oder der Tür: Kennung → sha256, sonst nichts. Rein. */
export function packHashesAus(v: unknown): Record<string, string> | null {
  const r = rec(v);
  if (!r) return null;
  const out = Object.fromEntries(Object.entries(r).filter((e): e is [string, string] => typeof e[1] === "string" && /^[0-9a-f]{64}$/.test(e[1]) && ID_PACK.test(e[0])));
  return Object.keys(out).length ? out : null;
}
const ID_PACK = /^[a-z0-9][a-z0-9-]{0,79}$/;
const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
const ID_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Ohne leere Werte: ein Feld, das fehlt, und eines, das null ist, sind dieselbe Wahl. */
export function wahlenSauber(w: Wahlen): Wahlen {
  return Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined && v !== null)) as Wahlen;
}
/** Ein Ordner-Hinweis reist nur als relativer Pfad ohne `..`: ein Pfad dieser Maschine gehört nicht in eine Datei, die hinausgeht. */
export const relativerHinweis = (h: string): boolean => h.length > 0 && h.length <= 200 && !/^[/\\~]|^[A-Za-z]:|\0/.test(h) && !h.split(/[/\\]/).includes("..");
/** Was ein Agent über Wahlen und Zweck hinaus trägt; nur was da ist, geht in den Hash ein, so behalten alle Agenten ohne diese Felder ihren Hash. */
export interface AgentMit { readonly ziel?: string; readonly ordner?: { readonly hint: string | null }; readonly erbeten?: Readonly<Record<string, unknown>>;
  /** die Einträge für den Klassifizierer, die eine Datei erbat und hier noch nicht gegeben sind (server/klassifizierer.ts): die Person gibt sie im Fenster wie Rechte */
  readonly klassifiziererErbeten?: readonly string[] }
export const agentHash = (wahlen: Wahlen, agentMd: AgentMdTeil | null, mit: AgentMit = {}): string =>
  sha(JSON.stringify(kanon({ wahlen: wahlenSauber(wahlen), agentMd,
    ...(mit.ziel !== undefined ? { ziel: mit.ziel } : {}), ...(mit.ordner ? { ordner: mit.ordner } : {}), ...(mit.erbeten ? { erbeten: mit.erbeten } : {}),
    ...(mit.klassifiziererErbeten?.length ? { klassifiziererErbeten: mit.klassifiziererErbeten } : {}) })));
/** Die drei Felder aus einem Eingang (Speicher oder Import), geprüft: ein Satz, wenn eines nicht lesbar ist. */
export function agentMitAus(v: unknown): AgentMit | string {
  const r = rec(v) ?? {};
  const out: { ziel?: string; ordner?: { hint: string | null }; erbeten?: Record<string, unknown>; klassifiziererErbeten?: string[] } = {};
  if (r.ziel !== undefined && r.ziel !== null) {
    if (typeof r.ziel !== "string" || !r.ziel.trim() || r.ziel.length > 8000) return "ziel is text of 1 to 8000 characters";
    out.ziel = r.ziel;
  }
  const o = rec(r.ordner);
  if (r.ordner !== undefined && r.ordner !== null) {
    if (!o || !(o.hint === null || typeof o.hint === "string") || (typeof o.hint === "string" && !relativerHinweis(o.hint))) return "ordner is { hint }: a relative path without .., or null";
    out.ordner = { hint: o.hint };
  }
  const e = rec(r.erbeten);
  if (r.erbeten !== undefined && r.erbeten !== null) {
    const norm = e ? rechteAus(e) : null;
    if (!norm) return "erbeten is the rights as a file asks for them";
    out.erbeten = { ...norm };
  }
  const ke = klassifiziererDerTuer(r.klassifiziererErbeten);
  if (!ke.ok) return `klassifiziererErbeten: ${ke.error}`;
  if (ke.wahl) out.klassifiziererErbeten = ke.wahl;
  return out;
}
const mitVon = (a: AgentMit): AgentMit => ({ ...(a.ziel !== undefined ? { ziel: a.ziel } : {}), ...(a.ordner ? { ordner: a.ordner } : {}), ...(a.erbeten ? { erbeten: a.erbeten } : {}),
  ...(a.klassifiziererErbeten?.length ? { klassifiziererErbeten: a.klassifiziererErbeten } : {}) });
/** DIE KETTE IST EINE REINE REGEL (Schritt 3, Runde 3): ein Import (und eine Kopie) legt die Herkunft ab; ein Export rechnet
 *  aus ihr und dem aktuellen Körper, was „derived from“ sagt. Kein Speichern schreibt einen Link, kein Export schreibt etwas. */
export interface Herkunft {
  /** der Setup-Hash dessen, woraus dieser Stand kam */
  readonly setupHash?: string;
  /** dessen eigener „derived from“-Hash: der Kopf der Linie */
  readonly abgeleitetVon?: string;
  /** die Linie hinter ihm, neueste zuerst */
  readonly derivedFromLine?: readonly string[];
}
const HEX64 = /^[0-9a-f]{64}$/;
/** Der Kopf der Herkunft, dann ihre Linie; ohne Doppel, ohne Löcher. */
export function herkunftLinie(h: Herkunft | null | undefined): string[] {
  if (!h) return [];
  return [...new Set([...(h.abgeleitetVon ? [h.abgeleitetVon] : []), ...(h.derivedFromLine ?? [])])]
    .filter((x) => HEX64.test(x));
}
/** Was ein Import aus einer Datei als Herkunft ablegt: ihren Setup-Hash, ihre Linie, und ihr eigenes „derived from“ als Kopf. */
export function herkunftAusDatei(d: { setupHash?: string | null; derivedFrom?: string | null; derivedFromLine?: readonly string[] | null }): Herkunft {
  const setupHash = typeof d.setupHash === "string" && HEX64.test(d.setupHash) ? d.setupHash : undefined;
  const kopf = typeof d.derivedFrom === "string" && HEX64.test(d.derivedFrom) ? d.derivedFrom : undefined;
  const linie = herkunftLinie({ abgeleitetVon: kopf, derivedFromLine: d.derivedFromLine ?? [] });
  return { ...(setupHash ? { setupHash } : {}), ...(kopf ? { abgeleitetVon: kopf } : {}), ...(linie.length ? { derivedFromLine: linie } : {}) };
}
/** Der Export: gleicher Körper = derselbe Stand, seine eigene Herkunft; anderer Körper = der Ursprung als „derived from“ und
 *  dessen Kopf vor dessen Linie. Ohne Ursprung: kein „derived from“. `currentHash` ist der Hash des aktuellen Setup-Körpers. */
export function ketteFuerExport(origin: Herkunft | null | undefined, currentHash: string):
  { derivedFrom: string | null; derivedFromLine: string[] } {
  // Ein alter Bestand trug nur `abgeleitetVon`; er ist dann selbst der Ursprung, den der Export nennen kann.
  const ursprung = origin?.setupHash && HEX64.test(origin.setupHash) ? origin.setupHash
    : origin?.abgeleitetVon && HEX64.test(origin.abgeleitetVon) ? origin.abgeleitetVon : null;
  if (!ursprung) return { derivedFrom: null, derivedFromLine: [] };
  if (ursprung === currentHash)
    return { derivedFrom: origin?.abgeleitetVon ?? null, derivedFromLine: [...(origin?.derivedFromLine ?? [])].filter((x) => HEX64.test(x)) };
  return { derivedFrom: ursprung, derivedFromLine: herkunftLinie(origin) };
}
export const bezugVon = (a: Agent): AgentBezug => ({ id: a.id, name: a.name, hash: a.hash,
  ...(a.kopieVon ? { kopieVon: a.kopieVon } : {}), ...(a.abgeleitetVon ? { abgeleitetVon: a.abgeleitetVon } : {}),
  ...(a.setupHash ? { setupHash: a.setupHash } : {}) });
/** Der Satz, mit dem die Fassung die Herkunft nennt. */
// Trägt die Kopie den Namen, den sie bei der Kopie bekam („copy of <Name>“), steht er nur einmal da.
export const herkunftSatz = (b: AgentBezug): string => [
  b.kopieVon && b.name === `copy of ${b.kopieVon.name}` ? `Agent ${b.hash.slice(0, 12)}` : `${b.name} · ${b.hash.slice(0, 12)}`,
  b.kopieVon ? `copy of ${b.kopieVon.name} · ${b.kopieVon.hash.slice(0, 12)}` : null,
  b.abgeleitetVon ? `derived from ${b.abgeleitetVon.slice(0, 12)}` : null,
  // der Setup-Hash nennt das Setup, aus dem dieser Start kam (Richtung Schritt 4) — reine Anzeige, der Start-Hash bleibt der über den Start
  b.setupHash ? `setup ${b.setupHash.slice(0, 12)}` : null].filter(Boolean).join(" — ");

export function agentBezugGeladen(raw: unknown): AgentBezug | null {
  const r = rec(raw);
  if (!r || typeof r.id !== "string" || typeof r.name !== "string" || typeof r.hash !== "string") return null;
  const k = rec(r.kopieVon);
  const kopieVon = k && typeof k.id === "string" && typeof k.name === "string" && typeof k.hash === "string" ? { id: k.id, name: k.name, hash: k.hash } : null;
  return { id: r.id, name: r.name, hash: r.hash, ...(kopieVon ? { kopieVon } : {}), ...(typeof r.abgeleitetVon === "string" ? { abgeleitetVon: r.abgeleitetVon } : {}),
    ...(typeof r.setupHash === "string" && /^[0-9a-f]{64}$/.test(r.setupHash) ? { setupHash: r.setupHash } : {}) };
}

/** Prüft die Wahlen mit denselben Lesern wie die Tür (server.ts reicht sie herein); null = die Tür nähme sie an. */
export type WahlenPruefung = (w: Wahlen) => string | null;

/** NICHT DIE HAND DES OWNERS (Runde 3 des Schritts 4, Urteil zu faee8c0d): ein Agent aus einer Datei (`importiert`) oder aus der
 *  Hand einer Session (`vonSitz`) ist kein Setup des Owners. An jeder Tür, die einen Agenten öffnet, gilt für beide Marken
 *  dasselbe: nie bypass, nie eine Rolle — und die Rechte liegen gedeckelt im Speicher, wie bei einem Import
 *  (src/sitz.ts#rechteGedeckelt). Die Marke geht erst weg, wenn der Owner den Agenten ändert. */
/** WOHER DER EIGENE BOT KOMMT: Fleets eigene Vorlage, vom Server gebaut und an der Tür des Owners importiert (server/setup-datei.ts#setupRoute). Nur dieser Weg
 *  schreibt `vorlage`; eine Datei, ein Körper und die Self-Tür können sie nicht setzen, und eine Kopie erbt sie nicht. Der Name zählt nie, den ändert der Owner. */
export const SUPER_FLEETBOT = "super-fleetbot";
export const nichtVomOwner = (a: { readonly importiert?: true; readonly vonSitz?: number }): boolean =>
  a.importiert === true || typeof a.vonSitz === "number";
/** AUS EINER FREMDEN DATEI: die Marke `fremd`, und ein Agent von vor ihr, der importiert wurde und nicht Fleets Vorlage ist. */
export const agentIstFremd = (a: { readonly fremd?: true; readonly importiert?: true; readonly vorlage?: string }): boolean =>
  a.fremd === true || (a.importiert === true && a.vorlage === undefined);
/** Der Satz, der die Marke an der Tür nennt: woher der Agent kam, als Fremdes in der Hand des Owners. */
const herkunftDerMarke = (a: { readonly importiert?: true; readonly vonSitz?: number }): string =>
  a.importiert === true ? "came from a file and" : `was saved by the session in slot ${a.vonSitz} and`;

/** Der Deckel der Self-Tür (src/sitz.ts#rechteGedeckelt, dieselbe Funktion wie beim Import): die Befehle, die gefragte
 *  Rechte über „bauen“ hinaus erlauben. Was der Deckel sperrt, sagt die Antwort der Tür (gedeckelt). */
export function deckelDerWahl(rechte: unknown, behalten?: ReadonlySet<string>): string[] {
  const recht = rechte === undefined || rechte === null ? null : rechteAus(rechte);
  return recht ? rechteGedeckelt(recht, behalten).gedeckelt : [];
}

function agentMdAus(v: unknown, profilStandard: string): AgentMdTeil | null | string {
  if (v === undefined || v === null) return null;
  const r = rec(v);
  if (!r || typeof r.titel !== "string" || typeof r.text !== "string" || !r.text.trim()) return "agentMd must be { titel, text } with a text";
  if (Buffer.byteLength(r.text) > MAX_AGENTMD_BYTES) return `agentMd is larger than ${MAX_AGENTMD_BYTES / 1000} KB`;
  const profil = typeof r.profil === "string" && ID_RE.test(r.profil) ? r.profil : profilStandard;
  return { titel: r.titel.slice(0, 120), text: r.text, profil };
}

/** Die Wahlen eines Eingangs: nur bekannte Felder, ohne leere. */
function wahlenAus(v: unknown): Wahlen | string {
  if (v === undefined || v === null) return {};
  const r = rec(v);
  if (!r) return "wahlen must be an object with door fields";
  const fremd = Object.keys(r).filter((k) => !ALLE_FELDER.includes(k));
  if (fremd.length) return `wahlen knows ${ALLE_FELDER.join(", ")} — not ${fremd.join(", ")}`;
  return wahlenSauber(r as Wahlen);
}

/** Ein eigener Agent aus einem Eingang { id?, name, wahlen, agentMd? } — die Tür prüft die Wahlen, bevor er gespeichert wird. */
export function eigenerAgent(eingang: unknown, pruefe: WahlenPruefung, vergeben: readonly string[], am = Date.now(),
  herkunft: { kopieVon?: KopieVon; abgeleitetVon?: string; setupHash?: string; derivedFromLine?: readonly string[]; importiert?: true; vonSitz?: number; vorlage?: string; sitzRechte?: ReadonlySet<RechtId>; fremd?: true; fragtErst?: true;
    packHashes?: Readonly<Record<string, string>>; mit?: AgentMit } = {}): Agent | string {
  const r = rec(eingang);
  if (!r) return "expected { name, wahlen, agentMd? }";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name || name.length > 80) return "name must be 1 to 80 characters";
  const id = typeof r.id === "string" ? r.id : freieId(name, vergeben);
  if (!ID_RE.test(id)) return "id must be lowercase letters, digits and dashes";
  if (vergeben.includes(id)) return `an agent „${id}“ exists already`;
  const wahlen = wahlenAus(r.wahlen);
  if (typeof wahlen === "string") return wahlen;
  if (wahlen.profil !== undefined) return "a saved agent carries its Agent-MD itself (agentMd), not a profil reference";
  // eine Rolle ist ein Stein aus dem Regal, nicht nur Fleet's eingebaute: jede sichere Kennung darf hier stehen,
  // aufgelöst wird sie beim Start (server/setup-datei.ts#roleStein, server.ts#ensureSlot).
  if (wahlen.rolle !== undefined && !(typeof wahlen.rolle === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(wahlen.rolle)))
    return "rolle must be a role id of lowercase letters, digits and dashes";
  const md = agentMdAus(r.agentMd, id);
  if (typeof md === "string") return md;
  if (md && wahlen.sitz !== undefined) return "a seat of a constellation brings its Agent-MD from the file — no agentMd beside sitz";
  const fehler = pruefe(wahlen);
  if (fehler) return fehler;
  // die Rechte in der Form, die die Tür daraus liest: dieselben Rechte ergeben denselben Hash, wie auch immer sie geschrieben waren
  const recht = wahlen.rechte === undefined ? null : rechteAus(wahlen.rechte);
  if (recht) wahlen.rechte = recht;
  // DIE MARKE DER SELF-TÜR (server/setup-tueren.ts): was eine Session speichert, trägt seine Rechte gedeckelt in den
  // Speicher — dieselbe Funktion wie beim Import (src/sitz.ts#rechteGedeckelt). Der Deckel deckt auch die Zusagen (recht):
  // kein Agent aus der Hand einer Session gibt ein Recht, das sein neuer Owner nicht bestätigte. Die Marke selbst wirkt
  // an jeder Tür, die einen Agenten öffnet (nichtVomOwner unten); sie geht erst weg, wenn der Owner den Agenten ändert.
  if (herkunft.vonSitz !== undefined && wahlen.rechte !== undefined) {
    const gedeckelt = rechteAus(wahlen.rechte);
    if (gedeckelt) wahlen.rechte = rechteGedeckelt(gedeckelt, herkunft.sitzRechte).rechte;
  }
  // DIE EINTRÄGE FÜR DEN KLASSIFIZIERER SETZT NUR DIE HAND DER PERSON (server/klassifizierer.ts): eine Session, die speichert oder kopiert, trägt keinen
  if (herkunft.vonSitz !== undefined) delete wahlen.klassifizierer;
  else if (wahlen.klassifizierer !== undefined) {
    const k = klassifiziererDerTuer(wahlen.klassifizierer);
    if (!k.ok) return k.error;
    if (k.wahl) wahlen.klassifizierer = k.wahl; else delete wahlen.klassifizierer;
  }
  const { sitzRechte: _sitzRechte, packHashes: roh, mit: mitRoh, ...marken } = herkunft; // die Rechte der Speichernden gelten nur hier, sie gehören nicht zum Agenten
  // ein Hash gilt nur für eine Kennung, die die Liste dieses Agenten wirklich wählt
  const liste = Array.isArray(wahlen.bibliothek) ? packIdsDerListe(wahlen.bibliothek) : [];
  const hashes = packHashesAus(roh) ?? {};
  const packHashes = Object.fromEntries(Object.entries(hashes).filter(([k]) => liste.includes(k)));
  const mit = mitVon(mitRoh ?? {});
  return { id, name, wahlen, agentMd: md, ...marken, ...mit, ...(Object.keys(packHashes).length ? { packHashes } : {}), am, hash: agentHash(wahlen, md, mit) };
}
function freieId(name: string, vergeben: readonly string[]): string {
  const basis = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "agent";
  let id = basis, n = 2;
  while (vergeben.includes(id)) id = `${basis}-${n++}`;
  return id;
}

/** EINE KOPIE: derselbe Agent, mit dem, was `aenderung` anders macht (ein Feld auf null nimmt die Wahl weg), und „copy of“ mit dem Hash des
 *  Originals. Ein abgeleiteter Agent wird dabei ausgeschrieben: seine Agent-MD steht danach in der Kopie, nicht mehr im Profil. */
export function kopie(original: AgentAnsicht, aenderung: unknown, pruefe: WahlenPruefung, vergeben: readonly string[], am = Date.now(),
  marke: { vonSitz?: number; sitzRechte?: ReadonlySet<RechtId>; fremd?: true } = {}): Agent | string {
  const r = rec(aenderung) ?? {};
  const patch = rec(r.wahlen) ?? {};
  const fremd = Object.keys(patch).filter((k) => !ALLE_FELDER.includes(k));
  if (fremd.length) return `wahlen knows ${ALLE_FELDER.join(", ")} — not ${fremd.join(", ")}`;
  const { profil: _p, ...ohneProfil } = original.wahlen;
  const wahlen = { ...ohneProfil, ...patch };
  const agentMd = r.agentMd === undefined ? original.agentMd : r.agentMd;
  return eigenerAgent({ id: r.id, name: typeof r.name === "string" ? r.name : `copy of ${original.name}`, wahlen, agentMd }, pruefe, vergeben, am,
    // eine Kopie legt ihren Ursprung ab wie ein Import: den Stand, von dem sie kopiert, und dessen Kopf vor dessen Linie. „Derived from“
    // ist immer ein Setup-Hash; der Agent-Hash steht in keiner Datei und bleibt in „copy of“ (kopieVon).
    { kopieVon: { id: original.id, name: original.name, hash: original.hash },
      ...(original.setupHash ? { setupHash: original.setupHash } : {}), abgeleitetVon: original.abgeleitetVon,
      derivedFromLine: herkunftLinie(original), ...(original.packHashes ? { packHashes: original.packHashes } : {}),
      ...(original.fremd ? { fremd: true as const } : {}),
      // „fragt zuerst, bis die Person umstellt“: eine Kopie, die ein Sitz anlegt, ist nicht die Person (Prüfung Stück 5, D2), also fällt die Marke dort nie; nur eine Kopie des Owners mit anderem Modus nimmt sie weg
      ...(original.fragtErst && (marke.vonSitz !== undefined || !modusGeaendert(original.wahlen.permissionMode, patch.permissionMode, "permissionMode" in patch)) ? { fragtErst: true as const } : {}),
      mit: mitVon(original), ...marke });
}

/** Hat eine Änderung den Modus anders gesetzt als er stand (`gesetzt`: das Feld stand in der Änderung; null nimmt die Wahl weg)? Ohne das Feld: nein. */
function modusGeaendert(alt: unknown, neu: unknown, gesetzt: boolean): boolean {
  return gesetzt && (alt ?? null) !== (neu ?? null);
}
/** Hat eine Änderung (`wahlen` der PUT-Tür) die Einträge für den Klassifizierer anders gesetzt als sie standen? Ohne das Feld: nein. */
function klassifiziererGeaendert(alt: unknown, wahlen: unknown): boolean {
  const w = rec(wahlen);
  if (!w || !("klassifizierer" in w)) return false;
  const n = klassifiziererDerTuer(w.klassifizierer), v = klassifiziererDerTuer(alt);
  return JSON.stringify(v.ok ? v.wahl : null) !== JSON.stringify(n.ok ? n.wahl : null);
}
/** Hat eine Änderung (`wahlen` der PUT-Tür) die Rechte des Agenten anders gesetzt als sie standen? Ohne `wahlen` oder ohne `rechte` darin: nein. */
function rechteGeaendert(alt: unknown, wahlen: unknown): boolean {
  const w = rec(wahlen);
  if (!w || !("rechte" in w)) return false;
  const a = alt === undefined || alt === null ? null : rechteAus(alt), n = w.rechte === undefined || w.rechte === null ? null : rechteAus(w.rechte);
  return JSON.stringify(a) !== JSON.stringify(n);
}

// DER SPEICHER: eine Datei, atomar geschrieben; eine unlesbare Datei ist eine leere Liste, nie ein Fehler beim Start
export function liesAgenten(dir: string): Agent[] {
  let roh: unknown;
  try { roh = JSON.parse(readFileSync(join(dir, AGENTEN_DATEI), "utf8")); } catch { return []; }
  const liste = rec(roh)?.agenten;
  if (!Array.isArray(liste)) return [];
  return liste.flatMap((x): Agent[] => {
    const a = rec(x);
    if (!a || typeof a.id !== "string" || typeof a.name !== "string" || typeof a.am !== "number") return [];
    const wahlen = wahlenAus(a.wahlen);
    const md = agentMdAus(a.agentMd, a.id);
    if (typeof wahlen === "string" || typeof md === "string") return [];
    const b = agentBezugGeladen({ ...a, hash: "" });
    const mitRoh = agentMitAus(a);
    const mit = typeof mitRoh === "string" ? {} : mitRoh;
    return [{ id: a.id, name: a.name, wahlen, agentMd: md, ...mit, ...(b?.kopieVon ? { kopieVon: b.kopieVon } : {}),
      ...(typeof a.abgeleitetVon === "string" ? { abgeleitetVon: a.abgeleitetVon } : {}),
      ...(typeof a.setupHash === "string" && /^[0-9a-f]{64}$/.test(a.setupHash) ? { setupHash: a.setupHash } : {}),
      ...(Array.isArray(a.derivedFromLine) && a.derivedFromLine.every((x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x))
        ? { derivedFromLine: a.derivedFromLine as string[] } : {}),
      ...(a.importiert === true ? { importiert: true as const } : {}), ...(a.fremd === true ? { fremd: true as const } : {}),
      ...(a.fragtErst === true ? { fragtErst: true as const } : {}),
      ...(typeof a.vorlage === "string" && ID_RE.test(a.vorlage) ? { vorlage: a.vorlage } : {}),
      ...(packHashesAus(a.packHashes) ? { packHashes: packHashesAus(a.packHashes)! } : {}),
      ...(typeof a.vonSitz === "number" && Number.isInteger(a.vonSitz) && a.vonSitz > 0 ? { vonSitz: a.vonSitz } : {}),
      am: a.am, hash: agentHash(wahlen, md, mit) }];
  });
}
export function schreibAgenten(dir: string, agenten: readonly Agent[]): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ziel = join(dir, AGENTEN_DATEI);
  const roh = `${ziel}.${process.pid}.tmp`;
  writeFileSync(roh, JSON.stringify({ agenten }, null, 1), { mode: 0o600 });
  renameSync(roh, ziel);
}

// DIE EINGEBAUTEN: der Agent des Repos (ohne Rolle; er liest die AGENTS.md des Ordners, in dem er startet) und die Orchestratorin
const eingebaut = (id: string, name: string, wahlen: Wahlen, quelle: string): AgentAnsicht =>
  ({ id, name, wahlen, agentMd: null, am: 0, hash: agentHash(wahlen, null), art: "eingebaut", aenderbar: false, quelle });
export const EINGEBAUTE: readonly AgentAnsicht[] = [
  eingebaut("repo", "Repo agent", {}, "no role: reads the AGENTS.md of the repo it starts in"),
  eingebaut("orchestratorin", "Orchestrator", { rolle: "orchestratorin" }, "the Orchestrator role (role card from Fleet's repo)"),
];

// DIE ORCHESTRATORIN GEHÖRT FLEETS REPO: ihre Rolle, Richtung und Packs liegen in Fleets Baum. Ein fremdes Repo böte einen Sitz ohne ihre Texte an.
// Erkannt wird das wie an den anderen Türen am Objektspeicher (`git rev-parse --git-common-dir`), nicht am Pfad: ein Worktree von Fleet ist Fleet,
// eine Kopie ohne git ist es nicht. `fleetCommonDir` ist der Wert, den server.ts für sein eigenes Repo schon kennt.
async function istFleetsRepo(cwd: string, fleetCommonDir: string | null): Promise<boolean> {
  if (fleetCommonDir === null) return false;
  const p = Bun.spawn(["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { stdout: "pipe", stderr: "ignore" });
  const out = (await new Response(p.stdout).text()).trim();
  if (await p.exited !== 0 || !out) return false;
  const kanon = (pfad: string): string => { try { return realpathSync(pfad); } catch { return resolve(pfad); } };
  return kanon(out) === kanon(fleetCommonDir);
}

// DIE ABGELEITETEN aus dem Speicher des Fensters: je Profil mit Agent-MD und je Position einer gespeicherten Konstellation ein Agent, der auf sie
// zeigt. Was er trägt, sind die Felder, die das Fenster für ihn an die Tür schickt; seine Agent-MD liest die Tür wie bisher aus dem Profil.
export function abgeleitete(k15: unknown): AgentAnsicht[] {
  const r = rec(k15);
  const profile = Array.isArray(r?.profile) ? r.profile.map(rec) : [];
  const konst = Array.isArray(r?.konstellationen) ? r.konstellationen.map(rec) : [];
  const ausProfil = profile.flatMap((p): AgentAnsicht[] => {
    if (!p || typeof p.id !== "string") return [];
    const md = agentMdText(p.datei);
    if (!md) return [];
    const wert = (k: string): string | number | undefined => typeof p[k] === "string" && p[k] ? p[k] as string : typeof p[k] === "number" ? p[k] as number : undefined;
    const wahlen = wahlenSauber({ profil: p.id, harness: wert("agent"), model: wert("modell"), effort: wert("effort"), schwelle: wert("schwelle") });
    const agentMd = { titel: md.titel, text: md.text, profil: p.id };
    return [{ id: `profil:${p.id}`, name: typeof p.name === "string" ? p.name : p.id, wahlen, agentMd, am: 0, hash: agentHash(wahlen, agentMd),
      art: "profil", aenderbar: false, quelle: `Profil „${p.id}“ im Speicher des Fensters (k15-eigenes.json)` }];
  });
  const ausPosition = konst.flatMap((k): AgentAnsicht[] => {
    if (!k || typeof k.id !== "string" || !Array.isArray(k.positionen)) return [];
    return k.positionen.map(rec).flatMap((p): AgentAnsicht[] => {
      if (!p || typeof p.id !== "string") return [];
      const wahlen: Wahlen = { sitz: `${k.id}/${p.id}` };
      // Zeile 306: eine Position, deren Rechte aus der Datei noch auf die Freigabe der Person warten (bestaetigt fehlt), trägt sie
      // als `erbeten` — die Team-Zeile im Fenster sagt es, statt den Ein-Klick-Start daran vorbei zu führen.
      // Zeile 306b: nur, was der Deckel einer Datei wirklich abzieht — eine Bitte innerhalb „bauen“ trüge nichts, und
      // „refused at Fleet's doors“ löge. Zeile 306c: das noch nicht freigegebene Rollenbundel steht dabei.
      const darf = rec(rec(p.sitz)?.darf);
      const recht = darf && darf.bestaetigt !== true && darf.rechte ? rechteAus(darf.rechte) : null;
      const gedeckelt = recht ? rechteGedeckelt(recht, new Set()).gedeckelt : [];
      const rolle = darf && darf.bestaetigt !== true && Array.isArray(darf.rolle)
        ? darf.rolle.filter((x): x is string => typeof x === "string") : [];
      const erbetenRechte = [...new Set([...gedeckelt, ...rolle])];
      const erbeten = erbetenRechte.length ? { recht: erbetenRechte } : undefined;
      return [{ id: `sitz:${k.id}/${p.id}`, name: `${typeof k.name === "string" ? k.name : k.id} · ${typeof p.name === "string" ? p.name : p.id}`,
        wahlen, agentMd: null, ...(typeof k.abgeleitetVon === "string" ? { abgeleitetVon: k.abgeleitetVon } : {}), ...(k.fremd === true ? { importiert: true as const } : {}),
        ...(erbeten ? { erbeten } : {}), am: 0, hash: agentHash(wahlen, null, erbeten ? { erbeten } : {}),
        team: { konst: String(k.id), name: typeof k.name === "string" ? k.name : String(k.id), sitze: (k.positionen as unknown[]).length, spitze: typeof p.meldetAn !== "string" || !p.meldetAn },
        art: "position", aenderbar: false, quelle: `Position „${p.id}“ der gespeicherten Konstellation „${k.id}“` }];
    });
  });
  return [...ausProfil, ...ausPosition];
}
export const eigeneAnsicht = (a: Agent): AgentAnsicht => ({ ...a, art: "eigen", aenderbar: true,
  quelle: a.importiert ? "importiert, noch nicht vom Owner geändert"
    : typeof a.vonSitz === "number" ? `von der Session in Slot ${a.vonSitz} gespeichert, noch nicht vom Owner geändert — startet nie in bypass, ihre Rechte gedeckelt`
    : a.kopieVon ? `Kopie von „${a.kopieVon.name}“` : "eigener Agent" });

/** Alle Agenten: eingebaut, eigen, abgeleitet. */
export function katalog(dir: string, k15: unknown): AgentAnsicht[] {
  return [...EINGEBAUTE, ...liesAgenten(dir).map(eigeneAnsicht), ...abgeleitete(k15)];
}

// DIE TÜR: `agent: "<id>"` an POST /api/slots/:id/open und /api/branches/open. Die Wahlen des Agenten kommen ganz in den Body; ein Body, der daneben
// selbst eine Wahl setzt, wird abgelehnt — sonst startete etwas anderes, als die Fassung des Agenten zeigt. Was die Tür nicht liest, auch.
export interface AgentAnDerTuer { body: Record<string, unknown>; agent: AgentBezug | null; agentMd: AgentMd | null;
  /** die Rolle, die dieser Agent trägt (wahlen.rolle) — nur die Türen, die `rolle` lesen (Slot-Tür, Vorschau); an der Branch- und der
   *  Self-Tür kommt ein Agent mit Rolle gar nicht durch. Ohne die Angabe trägt der Agent keine Rolle. */
  rolle?: string;
  /** nichtVomOwner: er erbt kein bypass aus den Einstellungen des Nutzers (server.ts#modusDerOeffnung) */
  fremd?: true;
  /** er kam aus einer fremden Datei und fragt zuerst: nennt er keinen Modus, startet er nie weiter als manual (server.ts#modusDerOeffnung) */
  fragtErst?: true;
  /** aus Fleets Vorlage des eigenen Bots: die Tür des Owners gibt dem Sitz nach dem Start die Marke (server.ts#eigenerBotNachStart) */
  eigenerBot?: true }
export function agentAnDerTuer(body: Record<string, unknown>, liste: readonly AgentAnsicht[], tuerLiest: readonly WahlFeld[]):
  { ok: true; tuer: AgentAnDerTuer } | { ok: false; error: string } {
  const v = body.agent;
  if (v === undefined || v === null) return { ok: true, tuer: { body, agent: null, agentMd: null } };
  if (typeof v !== "string") return { ok: false, error: "agent must be the id of an agent (GET /api/agenten)" };
  const a = liste.find((x) => x.id === v);
  if (!a) return { ok: false, error: `no agent „${v}“ (GET /api/agenten)` };
  const daneben = ALLE_FELDER.filter((k) => body[k] !== undefined && body[k] !== null);
  if (daneben.length) return { ok: false, error: `agent „${a.id}“ carries its choices whole — ${daneben.join(", ")} beside it would start another setup than its Fassung shows; copy it (POST ${AGENTEN_ROUTE}/${encodeURIComponent(a.id)}/kopie) to change one` };
  const nichtGelesen = (Object.keys(a.wahlen) as WahlFeld[]).filter((k) => !tuerLiest.includes(k));
  if (nichtGelesen.length) return { ok: false, error: `this door does not read ${nichtGelesen.join(", ")} of agent „${a.id}“ — open it at POST /api/slots/:id/open` };
  if (nichtVomOwner(a) && a.wahlen.permissionMode === "bypassPermissions")
    return { ok: false, error: `agent „${a.id}“ ${herkunftDerMarke(a)} never starts in bypass` };
  if (nichtVomOwner(a) && a.wahlen.rolle !== undefined)
    return { ok: false, error: `agent „${a.id}“ ${herkunftDerMarke(a)} never starts in a role` };
  const { rolle, ...wahlen } = a.wahlen;
  const rolleLabel = typeof rolle === "string" ? ROLLEN[rolle]?.label : undefined;
  if (rolleLabel && body.label !== undefined && body.label !== null && body.label !== rolleLabel)
    return { ok: false, error: `agent „${a.id}“ is the role ${rolle}; its label is „${rolleLabel}“` };
  // die Agent-MD eines Profils liest die Tür weiter aus dem Profil (`profil`); die eines eigenen Agenten kommt von hier
  const agentMd: AgentMd | null = a.agentMd && wahlen.profil === undefined
    ? { profil: a.agentMd.profil, titel: a.agentMd.titel, text: a.agentMd.text, sha256: sha(a.agentMd.text), name: a.name } : null;
  const { agent: _a, ...rest } = body;
  // die erste Nachricht aus der Datei gilt, wenn der Start keine eigene mitbringt
  // ein Agent aus einer fremden Datei fragt zuerst, bis die Person den Modus ändert: nennt sie einen Modus, der weiter geht als manual (auto, acceptEdits, dontAsk), startet er in manual;
  // nennt sie keinen, entscheidet die Tür, was Claude Code sonst nähme (server.ts#modusDerOeffnung): ist es weiter als manual, manual, sonst (plan im Ordner) bleibt es dabei
  const fragt = a.fragtErst && wahlen.permissionMode !== undefined && weiterAlsManual(wahlen.permissionMode as string) ? { permissionMode: "manual" } : {};
  const ziel = a.ziel && rest.goal === undefined && rest.aufgabe === undefined ? { goal: a.ziel } : {};
  return { ok: true, tuer: { body: { ...rest, ...wahlen, ...fragt, ...ziel, ...(rolleLabel ? { label: rolleLabel } : {}) }, agent: bezugVon(a), agentMd,
    ...(typeof rolle === "string" ? { rolle } : {}), ...(nichtVomOwner(a) ? { fremd: true as const } : {}), ...(a.fragtErst ? { fragtErst: true as const } : {}), ...(a.vorlage === SUPER_FLEETBOT ? { eigenerBot: true as const } : {}) } };
}

// EINEN LAUFENDEN SITZ SPEICHERN: die Wahlen, mit denen sein Slot gestartet ist, unter den Türnamen; `nichtGetragen` nennt, was der Slot trägt
// und ein Agent nicht (es wäre sonst still verloren)
export interface SlotWahlen {
  readonly harness: string | null; readonly model: string | null; readonly effort: string | null; readonly permissionMode: string | null;
  readonly rechte: unknown; readonly tools: readonly string[] | null; readonly weglassen: unknown; readonly bibliothek: boolean | readonly string[] | null;
  /** der Weg je gewähltem Pack, mit dem der Sitz startete (Slot.bibliothekWege und die seiner eigenen Packs, Strang CE): die gespeicherte
   *  Liste schreibt ihn als { "id", "way" }, damit der Agent startet wie der Sitz */
  readonly bibliothekWege?: Readonly<Record<string, PackWeg>>;
  readonly notizbuchWahl: string | null; readonly remote: boolean; readonly autoModeEnvironment: boolean | null; readonly schwelle: number | null;
  /** die Einträge für den Klassifizierer, mit denen der Slot startete (Slot.klassifizierer); speichert eine Session, fallen sie weg (eigenerAgent) */
  readonly klassifizierer?: readonly string[] | null;
  readonly agentMd: AgentMd | null; readonly sitz: { konst: string; pos: string } | null; readonly rolle: string | null;
  readonly packMcp: readonly string[]; readonly worktree: boolean;
  /** der Sitz kam aus einer fremden Datei (ein Agent fremder Herkunft oder eine importierte Konstellation): was daraus gespeichert wird, bleibt fremd */
  readonly fremd?: boolean;
  /** was sich der Sitz selbst gab (Slot.selbst.jetzt, server/selbst-einrichten.ts): seine Packs und sein Zweck; `standardPacks`: die Packs, die seine Bibliothek ihm
   *  ohne Liste gibt, damit eine gespeicherte Liste dasselbe liest */
  readonly selbstPacks?: readonly string[]; readonly selbstZweck?: string | null; readonly standardPacks?: readonly string[];
  /** die gebildete Rolle (Slot.rolleStein), in der der Sitz startete: ein Agent trägt sie nicht, sie reist mit der Konstellation */
  readonly gebildeteRolle?: string | null;
}
export function wahlenAusSlot(s: SlotWahlen): { wahlen: Wahlen; agentMd: { titel: string; text: string; profil: string } | null; nichtGetragen: string[]; mitgenommen: string[] } {
  // WAS DER SITZ SICH SELBST GAB (Slot.selbst): seine Packs kommen zu seiner Bibliothek dazu, sein Zweck zu seiner Agent-MD — Speichern nimmt mit, was der Agent sich gegeben hat.
  // Bei einer Bibliothek ohne Liste ist die Liste die Voreinstellung (`standardPacks`) und die eigenen dazu, damit der gespeicherte Agent dasselbe liest.
  const selbstPacks = s.selbstPacks ?? [];
  const mitgenommen: string[] = [];
  let bibliothek: boolean | readonly (string | { id: string; way: PackWeg })[] | null = s.bibliothek;
  if (selbstPacks.length && !s.sitz) {
    const basis = Array.isArray(s.bibliothek) ? s.bibliothek : s.bibliothek === false ? [] : (s.standardPacks ?? []);
    bibliothek = [...new Set([...basis, ...selbstPacks])];
    mitgenommen.push(...selbstPacks.map((id) => `pack ${id}`));
  }
  if (Array.isArray(bibliothek) && s.bibliothekWege && Object.keys(s.bibliothekWege).length) bibliothek = listeMitWegen(packIdsDerListe(bibliothek), s.bibliothekWege);
  const wahlen = wahlenSauber({ harness: s.harness, model: s.model, effort: s.effort, permissionMode: s.permissionMode, rechte: (s.rechte as { nurMarke?: true } | null)?.nurMarke ? null : s.rechte,
    tools: s.tools, weglassen: s.weglassen, bibliothek, notizbuch: s.notizbuchWahl, remote: s.remote || null,
    autoModeEnvironment: s.autoModeEnvironment, schwelle: s.schwelle, klassifizierer: s.klassifizierer?.length ? [...s.klassifizierer] : null,
    sitz: s.sitz ? `${s.sitz.konst}/${s.sitz.pos}` : null, rolle: s.rolle });
  let agentMd = s.agentMd && !s.sitz ? { titel: s.agentMd.titel, text: s.agentMd.text, profil: s.agentMd.profil } : null;
  if (s.selbstZweck && !s.sitz) {
    agentMd = agentMd ? { ...agentMd, text: `${agentMd.text}\n\n${s.selbstZweck}` } : { titel: "Purpose", text: s.selbstZweck, profil: "" };
    mitgenommen.push("purpose");
  }
  return { wahlen, agentMd, mitgenommen, nichtGetragen: [...(s.packMcp.length ? [`die MCP-Server der Packs (${s.packMcp.join(", ")})`] : []),
    ...(s.worktree ? ["der Lane-Worktree"] : []),
    ...((selbstPacks.length || s.selbstZweck) && s.sitz ? ["what the seat gave itself (an agent that points at a seat of a constellation carries the seat's file, not text added later)"] : []),
    ...(s.gebildeteRolle ? [`die gebildete Rolle „${s.gebildeteRolle}“ (eine Agent-Datei trägt nie eine Rolle; sie reist mit der Konstellation: POST /api/self/konstellationen)`] : [])] };
}

// TEILEN: die Datei trägt den Agenten ganz (Wahlen und Agent-MD) und „derived from“ = seinen Hash hier. Bezüge auf diese Fleet gehen nie hinaus.
export function agentDatei(a: AgentAnsicht, tor?: ExportTorQuelle): { datei: Record<string, unknown>; hinweise: string[] } | string {
  if (a.wahlen.sitz !== undefined) return `agent „${a.id}“ is a seat of a constellation — share it with its constellation (GET /api/k15/konst/<id>/datei)`;
  if (a.wahlen.rolle !== undefined) return `agent „${a.id}“ is a role of this Fleet — a file never carries a role`;
  const { profil: _p, ...gewaehlt } = a.wahlen;
  // was die Datei erbat und hier nicht gegeben wurde, reist weiter, wie sie es schrieb (wie die Rechte einer Setup-Datei)
  const wahlen = gewaehlt.klassifizierer === undefined && a.klassifiziererErbeten?.length ? { ...gewaehlt, klassifizierer: [...a.klassifiziererErbeten] } : gewaehlt;
  const datei: Record<string, unknown> = { format: AGENT_FORMAT, name: a.name, wahlen,
    // der Name der Agent-MD reist mit: er steht im Systemprompt, also im Hash; ein Import behält ihn, wo er frei ist
    ...(a.agentMd ? { agentMd: { titel: a.agentMd.titel, text: a.agentMd.text, profil: a.agentMd.profil } } : {}),
    ...(a.kopieVon ? { kopieVon: { name: a.kopieVon.name, hash: a.kopieVon.hash } } : {}), abgeleitetVon: a.hash };
  // DAS TOR (server/export-tor.ts): ein Token oder Schlüssel, ein Wort der Namensliste sperrt die Datei; die Abweisung nennt Feld, Ort und Art
  const gesperrt = exportTor(datei, tor, "an agent file");
  if (gesperrt) return gesperrt.error;
  // was sonst nicht in eine geteilte Datei gehört, sagt die Antwort; entscheiden tut der Owner (wie server/sitz-reise.ts#dateiFuer)
  const text = JSON.stringify(datei);
  const name = hostname().split(".")[0]?.toLowerCase();
  const muster: [string, RegExp][] = [["ein Pfad auf einem Rechner", /\/Users\/|\/home\/|\/private\//], ["eine IP-Adresse", /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
    ...(name && name.length >= 4 ? [["der Name dieses Rechners", new RegExp(`\\b${name.replace(/[^a-z0-9-]/g, "")}\\b`, "i")] as [string, RegExp]] : [])];
  const hinweise = muster.flatMap(([was, re]) => { const m = re.exec(text); return m ? [`Vor dem Teilen ansehen: ${was} steht darin („${m[0].slice(0, 40)}“)`] : []; });
  return { datei, hinweise };
}

/** EIN IMPORT: ein eigener Agent mit „derived from“ und der Marke `importiert`. Er startet nie in bypass und nie in einer Rolle; seine Rechte
 *  kommen gedeckelt an (src/sitz.ts#rechteGedeckelt), bis der Owner ihn ändert. */
// `profileHier`: die Namen, unter denen hier schon eine Agent-MD steht (Agenten und Profile); ein solcher Name bekäme das Notizbuch eines anderen,
// darum nimmt der Import dann seine eigene Kennung
export function agentAusDatei(datei: unknown, ueber: unknown, pruefe: WahlenPruefung, vergeben: readonly string[], am = Date.now(),
  profileHier: readonly string[] = []):
  { agent: Agent; gedeckelt: string[] } | string {
  const d = rec(datei);
  if (!d || d.format !== AGENT_FORMAT) return `expected a file of format ${AGENT_FORMAT}`;
  if (typeof d.abgeleitetVon !== "string" || !/^[0-9a-f]{64}$/.test(d.abgeleitetVon)) return "the file carries no abgeleitetVon hash";
  const wahlen = wahlenAus(d.wahlen);
  if (typeof wahlen === "string") return wahlen;
  const hier = NUR_HIER.filter((k) => wahlen[k] !== undefined);
  if (hier.length) return `the file names ${hier.join(", ")} — places of another Fleet travel only with their constellation`;
  if (wahlen.rolle !== undefined) return "an imported agent never starts in a role";
  if (wahlen.permissionMode === "bypassPermissions") return "an imported agent never starts in bypass — the file asks for bypassPermissions";
  const md = rec(d.agentMd);
  const recht = wahlen.rechte === undefined ? null : rechteAus(wahlen.rechte);
  if (wahlen.rechte !== undefined && !recht) return "the rechte of the file are not readable";
  const deckel = recht ? rechteGedeckelt(recht) : null;
  // EINE DATEI GIBT KEINE EINTRÄGE FÜR DEN KLASSIFIZIERER: sie erbittet sie, und die Person gibt sie im Fenster (server/klassifizierer.ts)
  const kl = klassifiziererDerTuer(wahlen.klassifizierer);
  if (!kl.ok) return kl.error;
  delete wahlen.klassifizierer;
  const u = rec(ueber) ?? {};
  // „copy of“ der Datei nennt ein Original der anderen Fleet; hier zählt, wovon der Import abgeleitet ist
  const a = eigenerAgent({ id: u.id, name: typeof u.name === "string" ? u.name : d.name, wahlen: { ...wahlen, ...(deckel ? { rechte: deckel.rechte } : {}) },
    agentMd: md ? { titel: md.titel, text: md.text, ...(typeof md.profil === "string" && !profileHier.includes(md.profil) ? { profil: md.profil } : {}) } : null },
  pruefe, vergeben, am, { abgeleitetVon: d.abgeleitetVon, importiert: true, ...(kl.wahl ? { mit: { klassifiziererErbeten: kl.wahl } } : {}) });
  return typeof a === "string" ? a : { agent: a, gedeckelt: [...(deckel?.gedeckelt ?? []), ...(kl.wahl ? ["klassifizierer"] : [])] };
}

// WAS DER ORT DAZUGIBT (für das Startfenster: „hier dazu · Fleets Repo“): derselbe Agent startet in Fleets Repo mit mehr als in einem fremden.
// Abgelesen aus der Fassung, die die Vorschau für genau diesen Start gerechnet hat, nicht nachgerechnet: je Zugabe das Feld, was sie ist und
// warum. Im eigenen Setup gibt der Ort nichts dazu; was der Agent selbst wählt, ist keine Zugabe.
export type OrtModus = "fleet-sitz" | "eigenes-setup";
export interface OrtZugabe { readonly feld: string; readonly wert: string; readonly warum: string }
export interface Ort { readonly modus: OrtModus; readonly satz: string; readonly zugaben: readonly OrtZugabe[] }
export function ortZugaben(f: Fassung, wahlen: Wahlen, modus: OrtModus): Ort {
  if (modus === "eigenes-setup")
    return { modus, satz: "eigenes Setup: Fleet gibt nur mit, was der Agent wählt", zugaben: [] };
  const warum = "Fleets Repo: ein Sitz ohne Rolle bekommt das vom Ort";
  const abschnitt = (teil: string, id: string) => f.teile.find((t) => t.id === teil)?.abschnitte.find((a) => a.id === id);
  const text = (teil: string, id: string): string | null => abschnitt(teil, id)?.text ?? null;
  let einst: Record<string, unknown> = {};
  try { einst = rec(JSON.parse(text("darf", "einstellungen") ?? "{}")) ?? {}; } catch { /* keine lesbaren Einstellungen: keine Zugabe daraus */ }
  const zugaben: OrtZugabe[] = [];
  const modusText = text("darf", "modus");
  if (wahlen.permissionMode === undefined && modusText) zugaben.push({ feld: "permissionMode", wert: modusText, warum });
  const zusatz = text("liest", "systemzusatz");
  if (zusatz) zugaben.push({ feld: "systemzusatz", wert: `${Buffer.byteLength(zusatz)} B (Listenschnitt, AUTO-MODE-Zeile)`, warum });
  if (wahlen.bibliothek === undefined && f.teile.find((t) => t.id === "liest")?.abschnitte.some((a) => a.id === "wissen" && a.text))
    zugaben.push({ feld: "bibliothek", wert: "an", warum });
  if (wahlen.autoModeEnvironment === undefined && rec(einst.autoMode)?.environment !== undefined)
    zugaben.push({ feld: "autoModeEnvironment", wert: "an", warum });
  if (Array.isArray(einst.claudeMdExcludes) && einst.claudeMdExcludes.length)
    zugaben.push({ feld: "claudeMdExcludes", wert: einst.claudeMdExcludes.join(", "), warum: "Fleets Repo: die eigenen Regeln des Owners bleiben hier weg" });
  return { modus, satz: zugaben.length ? `Fleets Repo: ${zugaben.map((z) => z.feld).join(", ")} kommen vom Ort dazu` : "Fleets Repo: der Ort gibt nichts dazu", zugaben };
}

// WO ER SCHON LIEF (für „used here“ im Startfenster): je Agent der letzte Start in diesem Repo, aus der Start-Historie (server/start-historie.ts).
// Ein Start mit Agent zählt für ihn. Ein Start von vor den Agenten oder ohne Agent zählt für den, den er heute wäre: mit Profil für den
// Profil-Agenten, mit dem Label der Orchestratorin für sie, sonst für den Agenten des Repos. `ort` macht aus einem Pfad seine eine Form (realpath).
export interface HistorieZeile { readonly at: number; readonly cwd: string; readonly repo: string | null; readonly label: string | null;
  readonly profil: { readonly id: string } | null; readonly agent: { readonly id: string } | null }
export function zuletztHier(liste: readonly AgentAnsicht[], zeilen: readonly HistorieZeile[], repo: string, ort: (p: string) => string): Map<string, number> {
  const r = ort(repo);
  const hier = (z: HistorieZeile): boolean => (z.repo !== null && ort(z.repo) === r) || ort(z.cwd) === r || ort(z.cwd).startsWith(`${r}/`);
  const fuer = (z: HistorieZeile): string | null => z.agent ? z.agent.id : z.profil ? `profil:${z.profil.id}`
    : z.label === ROLLEN.orchestratorin!.label ? "orchestratorin" : "repo";
  const bekannt = new Set(liste.map((a) => a.id));
  const out = new Map<string, number>();
  for (const z of zeilen) {
    const id = fuer(z);
    if (id && bekannt.has(id) && hier(z) && z.at > (out.get(id) ?? -1)) out.set(id, z.at);
  }
  return out;
}

// DIE ROUTE: GET Liste · POST neu (oder `vonSlot` = einen laufenden Sitz speichern) · GET/PUT/DELETE …/:id · POST …/:id/kopie ·
// GET …/:id/datei · POST …/import. server.ts reicht, was nur es kennt, herein.
export interface AgentenServer {
  dir: string;
  /** DAS TOR VOR JEDEM EXPORT (server/export-tor.ts): Namensliste und Geheimnisse für GET …/<id>/datei; ohne es sperrt nur ein Token */
  tor?: ExportTorQuelle;
  k15: () => Promise<unknown>;
  pruefe: WahlenPruefung;
  slotWahlen: (slot: number) => SlotWahlen | null | Promise<SlotWahlen | null>;
  /** die Start-Historie und die eine Form eines Pfades, für `GET …?cwd=<repo>` */
  historie: () => Promise<readonly HistorieZeile[]>;
  ort: (p: string) => string;
  /** der Objektspeicher von Fleets eigenem Repo (`git rev-parse --git-common-dir`); null ohne git. Eine Funktion, gelesen erst beim
   *  Aufruf: e2e/lanes-lifecycle.ts übersetzt das Objekt in server.ts ohne die Konstante, an der es hängt. */
  fleetCommonDir: () => string | null;
  /** gesetzt, wenn die SELF-TÜR speichert oder kopiert (server/setup-tueren.ts#selfAgentenTuer): der Slot der Session, die
   *  schreibt. Alles, was diese Tür anlegt, trägt die Marke vonSitz — startet nie in bypass, nie in einer Rolle, seine
   *  Rechte gedeckelt wie bei einem Import — bis der Owner den Agenten ändert. Ohne die Marke (das Owner-Tor) bleibt alles, wie es war. */
  vonSitz?: number;
  /** die Belegung dieser Session (Slot.openedAt): der Verlauf nennt sie, damit zwei Sitze nacheinander am selben Platz zwei Schreiber sind */
  vonSitzOpenedAt?: number;
  /** DER NAME EINER ROLLE FÜR DIE PERSON (Zeile 151): `ROLLEN[id].label`, sonst der Name ihres Steins (server.ts hat
   *  roleStein und die Wurzeln). Null: die Kennung löst hier zu niemandem auf — das Fenster sagt dann die einfachen
   *  Worte, nie die rohe Kennung (Zeile 191-a). Eine Funktion, gelesen erst beim Aufruf, wie fleetCommonDir. */
  rollenName?: (rolle: string) => string | null;
  /** nur mit `vonSitz`: die schreibende Session ist ein Kind (ein Sitz hat sie geöffnet) oder ein Sitz aus einer fremden Datei. Was sie speichert, trägt die Marke `fremd`, die es schon gibt:
   *  ein Sitz, den die Person daraus startet, schreibt den Platz der Person nicht (Prüfung Stück 6, R1). Ein Agent, den der FleetBot der Person speichert, trägt sie nicht. */
  vonSitzFremd?: boolean;
  /** die wirksamen Rechte dieser Session (server/tuer-rechte.ts#wirksameRechte): was sie speichert, behält davon seine Zusagen; ohne sie fällt jede */
  sitzRechte?: ReadonlySet<RechtId>;
}
const antwort = (body: unknown, status = 200): Response => Response.json(body, { status });
/** DER TEXT EINES GESPEICHERTEN AGENTEN IM VERLAUF (server/aenderungen.ts): was PUT …/:id nimmt — Name, Wahlen, Zweck */
export const agentText = (a: Pick<Agent, "name" | "wahlen" | "agentMd">): string => JSON.stringify({ name: a.name, wahlen: a.wahlen, agentMd: a.agentMd }, null, 1);
export async function agentenRoute(req: Request, url: URL, q: AgentenServer, jetzt = Date.now): Promise<Response> {
  const rest = url.pathname.slice(AGENTEN_ROUTE.length).split("/").filter(Boolean).map(decodeURIComponent);
  const liste = katalog(q.dir, await q.k15());
  const eigene = liesAgenten(q.dir);
  // JEDES SPEICHERN IST EINE ZEILE IM VERLAUF: wer (der Sitz an der Self-Tür, sonst der Owner), wann, warum, der Text davor
  const merke = (vor: Agent | undefined, nach: Agent | undefined, why: string | null = null, restores: string | null = null) => {
    const id = (nach ?? vor)!.id;
    return merkeAenderung(q.dir, { art: "agent", ding: id, name: (nach ?? vor)!.name,
      wer: q.vonSitz === undefined ? { text: "the owner", slot: null, openedAt: null } : { text: `Slot ${q.vonSitz}`, slot: q.vonSitz, openedAt: q.vonSitzOpenedAt ?? null },
      why, vorher: vor ? agentText(vor) : null, nachher: nach ? agentText(nach) : null, personal: false, ...(restores ? { restores } : {}) }, jetzt());
  };
  const vergeben = liste.map((a) => a.id);
  const lies = async (): Promise<Record<string, unknown> | null> => rec(await req.json().catch(() => null));
  const voll = (): Response | null => eigene.length >= MAX_AGENTEN ? antwort({ error: `${MAX_AGENTEN} agents are the cap` }, 409) : null;
  if (!rest.length && req.method === "GET") {
    const cwd = url.searchParams.get("cwd");
    // die Rolle einer Zeile trägt ihren Namen für die Person mit (Zeile 151/191): das Fenster sagt „Orchestrator“, nie
    // „orchestratorin“ — und wo die Kennung hier keinen Stein löst, sagt das Fenster die einfachen Worte
    const nenne = (a: AgentAnsicht): AgentAnsicht => typeof a.wahlen.rolle === "string" && q.rollenName
      ? { ...a, rolleLabel: q.rollenName(a.wahlen.rolle) } : a;
    if (!cwd) return antwort({ agenten: liste.map(nenne) });
    const hier = await istFleetsRepo(q.ort(cwd), q.fleetCommonDir());
    const sichtbar = hier ? liste : liste.filter((a) => a.id !== "orchestratorin");
    const je = zuletztHier(sichtbar, await q.historie(), cwd, q.ort);
    return antwort({ agenten: sichtbar.map((a) => ({ ...nenne(a), zuletzt: je.get(a.id) ?? null })) });
  }
  if (!rest.length && req.method === "POST") {
    const body = await lies();
    if (!body) return antwort({ error: "expected { name, wahlen, agentMd? } or { name, vonSlot }" }, 400);
    const zuViel = voll();
    if (zuViel) return zuViel;
    let eingang: Record<string, unknown> = body, nichtGetragen: string[] = [], mitgenommen: string[] = [], fremd = false;
    if (body.vonSlot !== undefined) {
      const s = typeof body.vonSlot === "number" ? await q.slotWahlen(body.vonSlot) : null;
      if (!s) return antwort({ error: "vonSlot must be the number of an active slot" }, 400);
      const aus = wahlenAusSlot(s);
      eingang = { id: body.id, name: body.name, wahlen: aus.wahlen, agentMd: aus.agentMd };
      nichtGetragen = aus.nichtGetragen;
      mitgenommen = aus.mitgenommen;
      fremd = s.fremd === true;
    }
    const a = eigenerAgent(eingang, q.pruefe, vergeben, jetzt(), { ...(q.vonSitz === undefined ? {} : { vonSitz: q.vonSitz, ...(q.sitzRechte ? { sitzRechte: q.sitzRechte } : {}) }),
      ...(fremd || (q.vonSitz !== undefined && q.vonSitzFremd) ? { fremd: true as const } : {}) });
    if (typeof a === "string") return antwort({ error: a }, 400);
    schreibAgenten(q.dir, [...eigene, a]);
    const wy = whyDerTuer(body.why);
    merke(undefined, a, wy.ok ? wy.why : null);
    // DIE SELF-TÜR LEGT IHREN DECKEL DARÜBER (nichtVomOwner): die Antwort nennt, was er sperrte, wie es der Import tut
    const gedeckelt = q.vonSitz === undefined ? [] : [...deckelDerWahl((rec(eingang)?.wahlen as Wahlen | undefined)?.rechte, q.sitzRechte),
      ...((rec(eingang)?.wahlen as Wahlen | undefined)?.klassifizierer !== undefined ? ["klassifizierer"] : [])];
    return antwort({ agent: eigeneAnsicht(a), ...(mitgenommen.length ? { mitgenommen } : {}), ...(nichtGetragen.length ? { nichtGetragen } : {}), ...(gedeckelt.length ? { gedeckelt } : {}) }, 201);
  }
  if (rest.length === 1 && rest[0] === "import" && req.method === "POST") {
    const body = await lies();
    const zuViel = voll();
    if (zuViel) return zuViel;
    const profileHier = [...liste.flatMap((x) => x.agentMd ? [x.agentMd.profil] : []), ...liste.flatMap((x) => typeof x.wahlen.profil === "string" ? [x.wahlen.profil] : [])];
    const r = agentAusDatei(body?.datei, body, q.pruefe, vergeben, jetzt(), profileHier);
    if (typeof r === "string") return antwort({ error: r }, 400);
    schreibAgenten(q.dir, [...eigene, r.agent]);
    merke(undefined, r.agent, "imported from a setup file");
    return antwort({ agent: eigeneAnsicht(r.agent), ...(r.gedeckelt.length ? { gedeckelt: r.gedeckelt } : {}) }, 201);
  }
  const a = liste.find((x) => x.id === rest[0]);
  if (!a) return antwort({ error: `no agent „${rest[0] ?? ""}“` }, 404);
  if (rest.length === 1 && req.method === "GET") return antwort({ agent: a });
  if (rest.length === 1 && (req.method === "PUT" || req.method === "DELETE")) {
    if (!a.aenderbar) return antwort({ error: `agent „${a.id}“ is ${a.art === "eingebaut" ? "built in" : `read from its ${a.art}`} — copy it (POST ${AGENTEN_ROUTE}/${encodeURIComponent(a.id)}/kopie)` }, 409);
    const davor = eigene.find((x) => x.id === a.id);
    if (req.method === "DELETE") { schreibAgenten(q.dir, eigene.filter((x) => x.id !== a.id)); merke(davor, undefined); return antwort({ ok: true }); }
    const body = await lies();
    const wy = whyDerTuer(body?.why);
    if (!wy.ok) return antwort({ error: wy.error }, 400);
    // eine Änderung durch den Owner ist sein Blick auf einen importierten Agenten: danach trägt er die Marke nicht mehr
    const neu = eigenerAgent({ name: body?.name ?? a.name, wahlen: body?.wahlen ?? a.wahlen, agentMd: body?.agentMd === undefined ? a.agentMd : body.agentMd, id: a.id },
      q.pruefe, vergeben.filter((x) => x !== a.id), a.am, { ...(a.kopieVon ? { kopieVon: a.kopieVon } : {}),
        ...(a.setupHash ? { setupHash: a.setupHash } : {}), ...(a.abgeleitetVon ? { abgeleitetVon: a.abgeleitetVon } : {}),
        ...(a.derivedFromLine?.length ? { derivedFromLine: a.derivedFromLine } : {}), ...(a.packHashes ? { packHashes: a.packHashes } : {}),
        // woher er kam, bleibt durch die Änderung des Owners; eine Session, die ihn ändert, nimmt es
        ...(a.vorlage && q.vonSitz === undefined ? { vorlage: a.vorlage } : {}), ...(a.fremd ? { fremd: true as const } : {}),
        ...(a.fragtErst && (q.vonSitz !== undefined || !modusGeaendert(a.wahlen.permissionMode, rec(body?.wahlen)?.permissionMode, !!rec(body?.wahlen) && "permissionMode" in rec(body?.wahlen)!)) ? { fragtErst: true as const } : {}),
        // erste Nachricht und Ordner-Hinweis bleiben; was die Datei erbat, bleibt, bis die Person die Rechte ändert (gibt sie, ist es erfüllt)
        mit: { ...mitVon(a), ...(a.erbeten && !rechteGeaendert(a.wahlen.rechte, body?.wahlen) ? {} : { erbeten: undefined }),
          ...(a.klassifiziererErbeten && !klassifiziererGeaendert(a.wahlen.klassifizierer, body?.wahlen) ? {} : { klassifiziererErbeten: undefined }) } });
    if (typeof neu === "string") return antwort({ error: neu }, 400);
    const zurueck = pruefeRestores(q.dir, body?.restores, "agent", a.id, agentText(neu));
    if (!zurueck.ok) return antwort({ error: zurueck.error }, 409);
    // ein Speichern ändert nur den Körper; die abgelegte Herkunft bleibt, bis ein Import oder eine Kopie sie ersetzt
    schreibAgenten(q.dir, eigene.map((x) => x.id === a.id ? neu : x));
    merke(davor, neu, wy.why, zurueck.restores);
    return antwort({ agent: eigeneAnsicht(neu) });
  }
  if (rest.length === 2 && rest[1] === "kopie" && req.method === "POST") {
    const zuViel = voll();
    if (zuViel) return zuViel;
    const aenderung = await lies();
    const k = kopie(a, aenderung, q.pruefe, vergeben, jetzt(), q.vonSitz === undefined ? {} : { vonSitz: q.vonSitz, ...(q.sitzRechte ? { sitzRechte: q.sitzRechte } : {}), ...(q.vonSitzFremd ? { fremd: true as const } : {}) });
    if (typeof k === "string") return antwort({ error: k }, 400);
    schreibAgenten(q.dir, [...eigene, k]);
    merke(undefined, k, `a copy of ${a.name}`);
    // was Original und Änderung zusammen an Rechten fragen (null nimmt die Wahl weg): derselbe Deckel wie beim Speichern
    const patch = rec(aenderung)?.wahlen;
    const gefragt = patch && typeof patch === "object" && "rechte" in patch ? patch.rechte : a.wahlen.rechte;
    const gedeckelt = q.vonSitz === undefined ? [] : deckelDerWahl(gefragt, q.sitzRechte);
    return antwort({ agent: eigeneAnsicht(k), ...(gedeckelt.length ? { gedeckelt } : {}) }, 201);
  }
  if (rest.length === 2 && rest[1] === "datei" && req.method === "GET") {
    const d = agentDatei(a, q.tor);
    return typeof d === "string" ? antwort({ error: d }, 409) : antwort(d);
  }
  return antwort({ error: "not found" }, 404);
}
