// DIE FASSUNG EINES AGENTEN (docs/agent-objekt.md, Schnitt 1): alles, was eine Session beim Start
// bekommt, in den fünf Teilen Wer · Aufgabe · Liest · Darf · Arbeitet mit/endet, mit einem sha256
// über den Inhalt ALLER fünf Teile. Was Claude Code selbst mitbringt, steht getrennt daneben und
// gehört nicht in den Hash.
//
// Dieses Modul ist rein: es liest keine Datei, ruft keinen Server und schreibt nichts. Die Bausteine
// kommen aus den Funktionen, die auch der Spawn benutzt (server.ts#fassungFuerSlot); hier werden sie
// nur in die eine Form gebracht, die die Route zeigt, und gehasht. Fehlt eine Quelle, steht der
// Abschnitt mit `unknown` und einem Grund da — nie als leere Zeile und nie weggelassen.
import type { GelieferteBytes } from "./geliefert-bytes";
import { createHash } from "node:crypto";
import type { Notizbuch } from "./notizbuch";
import type { AgentBezug } from "./agenten";

export type FassungAnlass = "neu" | "laufend" | "nachfolge";
export type FassungByte = number | "unknown";

/** Die Reihenfolge unter „Liest“ ist die Ladereihenfolge. Übergabe gibt es nur bei einer Nachfolge;
 *  Gedächtnis (Claudes Auto-Memory) lädt zwischen Wissen und Übergabe. „richtung“ trägt nur die
 *  Orchestratorin (ihr erster Startteil); für jede andere Rolle fehlt der Abschnitt, ohne als
 *  `unknown` aufzutauchen. „systemzusatz“ ist, was Fleet selbst an den Systemprompt hängt (Listenschnitt, Auto-Mode-Zeile). */
export const LIEST_REIHENFOLGE = ["richtung", "rolle", "systemzusatz", "projektregeln", "wissen", "korrekturen", "gedaechtnis", "uebergabe", "eigenes", "zweck"] as const;
export type LiestAbschnittId = (typeof LIEST_REIHENFOLGE)[number];
/** Abschnitte, die nur eine Rolle trägt: fehlen sie, wird kein `unknown` erfunden. „korrekturen“ sind die Owner-Korrekturen eines Sitzes ohne Rolle
 *  in Fleets Repo: der Stein seines Starts, oder der Zeiger auf ihre Tür, wo die Tür abweist (server.ts#fassungKorrekturZeiger); die anderen Rollen bekommen das Heft im Brief. „[Zitat entfernt]“ trägt
 *  nur ein Sitz, dem seine Vorgängerin einen schrieb (server/selbst-einrichten.ts). */
export const OPTIONALE_LIEST: ReadonlySet<LiestAbschnittId> = new Set(["richtung", "korrekturen", "zweck"]);

export interface FassungAbschnittEingang {
  readonly id: string;
  readonly quelle: string | null;
  readonly aenderbar: boolean | "unknown";
  /** null = die Quelle fehlt; dann nennt `grund` warum, und `bytes` ist "unknown" */
  readonly text?: string | null;
  /** nur setzen, wenn die Bytes nicht die des Textes sind (z. B. ein leerer Ankerblock mit 0) */
  readonly bytes?: FassungByte;
  readonly grund?: string;
  /** die Dateien, die dieser Abschnitt als geladen zeigt (Pfad und Bytes), in Ladereihenfolge */
  readonly dateien?: readonly { readonly pfad: string; readonly bytes: number; readonly eigentum?: "owner" }[];
  /** nur „projektregeln“ ohne eine Datei am Start: die Regeldateien mit `paths:`, die Claude Code erst mit einer passenden Datei liest. Anzeige wie `quelle`:
   *  sie laden nicht am Start, also zählen sie nicht in den Hash (hashInhalt) */
  readonly nachgeladen?: readonly { readonly pfad: string; readonly text: string; readonly eigentum?: "owner" }[];
  /** nur „gedaechtnis“: das Notizbuch des Setups, eigen, geteilt oder aus (server/notizbuch.ts) */
  readonly notizbuch?: Notizbuch;
  /** gehört dem Owner (seine eigenen Claude-Code-Dateien): zählt im Hash, ist aber nicht Teil des teilbaren Setups und reist nicht mit */
  readonly eigentum?: "owner";
  /** der Teil von `text`, den der Hash zählt, wenn der Rest lebende Anzeige ist: die Paare unter „Arbeitet mit“ ändern sich mit der
   *  Flotte, nicht mit dem Setup (W1), und ein Hash, der an ihnen hinge, wiche zwischen Vorschau, Start und laufendem Sitz ab */
  readonly hashText?: string;
  /** nur ein Pack unter „Wissen“: ob er eine Probe hat (docs/packs/proben/<id>.md, Owner, Zeile D). Anzeige wie `grund`: der Hash zählt sie nicht */
  readonly beleg?: PackBeleg;
  /** NUR IM FENSTER (Orchestratorin 00000000): kein Spawn-Weg gibt diesen Text dem Modell; die Fassung zeigt ihn, damit die Person sieht, was
   *  Fleet prüft, und die Leserprobe (tools/start-probe.ts) liest ihn nicht. Anzeige wie `beleg`: der Hash zählt sie nicht */
  readonly nurFenster?: true;
}
export type PackBeleg = "proven" | "unproven";

export interface FassungAbschnitt {
  readonly id: string;
  readonly quelle: string | null;
  readonly aenderbar: boolean | "unknown";
  readonly bytes: FassungByte;
  readonly text: string | null;
  readonly grund?: string;
  readonly dateien?: readonly { readonly pfad: string; readonly bytes: number; readonly eigentum?: "owner" }[];
  readonly nachgeladen?: readonly { readonly pfad: string; readonly text: string; readonly eigentum?: "owner" }[];
  readonly notizbuch?: Notizbuch;
  readonly eigentum?: "owner";
  readonly hashText?: string;
  readonly beleg?: PackBeleg;
  /** NUR IM FENSTER (Orchestratorin 00000000): kein Spawn-Weg gibt diesen Text dem Modell; die Fassung zeigt ihn, damit die Person sieht, was
   *  Fleet prüft, und die Leserprobe (tools/start-probe.ts) liest ihn nicht. Anzeige wie `beleg`: der Hash zählt sie nicht */
  readonly nurFenster?: true;
}

export interface FassungTeil {
  readonly id: "wer" | "aufgabe" | "liest" | "darf" | "arbeitet";
  readonly abschnitte: readonly FassungAbschnitt[];
}

export interface FassungEingang {
  readonly slot: number;
  readonly anlass: FassungAnlass;
  readonly wer: readonly FassungAbschnittEingang[];
  readonly aufgabe: readonly FassungAbschnittEingang[];
  readonly liest: readonly FassungAbschnittEingang[];
  readonly darf: readonly FassungAbschnittEingang[];
  readonly arbeitet: readonly FassungAbschnittEingang[];
  /** was Claude Code selbst mitbringt (claudeCodeStart); liegt NEBEN der Fassung, nicht im Hash */
  readonly claudeCode?: unknown;
  /** der Agent, aus dem dieser Start kommt, mit dem Satz seiner Herkunft (server/agenten.ts#herkunftSatz); null/fehlt = keiner */
  readonly agent?: (AgentBezug & { readonly satz: string }) | null;
  /** DER SETUP-HASH, AUS DEM DIESER START KAM (Richtung Schritt 4: „der Start-Hash nennt seinen Setup-Hash“): der eines
   *  gespeicherten Agenten oder einer importierten Datei. Liegt NEBEN dem Hash wie `agent` und `claudeCode` — er nennt
   *  nur, woraus der Start kam; der Start-Hash bleibt der über das, was hier startet. Fehlt = ohne gespeichertes Setup. */
  readonly setupHash?: string;
  /** WAS DER SPAWN ÜBERGIBT (server.ts#spawnZeile, #geliefertVon): die Zeile, die Startdatei und die Skill-Dateien, wie die Zeile sie gleich
   *  bekommt, je als sha256 und darüber einer. Fehlt = dieser Start hat keine eigene Zeile (eine Lane: sie hat ihren Plan-Hash). */
  readonly geliefert?: Geliefert | null;
}

/** sha256 über das, was die Zeile eines Starts übergibt: `zeile` ist die Kommandozeile des Harness ohne die Werte, die nur die Belegung
 *  benennen (Sitzungs-Id, Postfach- und Skill-Ordner, Remote-Name), `start` die Datei, die sie nennt, `skills` die Dateien ihres Skill-Ordners. */
export interface Geliefert { readonly hash: string; readonly zeile: string; readonly start: string | null; readonly skills: string;
  /** wie viele dieser Bytes das Modell liest (server/geliefert-bytes.ts): die Startzahl des Fensters. Neben dem Hash, nie darin. */
  readonly bytes?: GelieferteBytes }

export interface Fassung {
  readonly slot: number;
  readonly anlass: FassungAnlass;
  readonly teile: readonly FassungTeil[];
  readonly hash: string;
  /** getrennt vom Hash: was Claude Code selbst mitbringt, null für einen anderen Harness */
  readonly claudeCode: unknown;
  /** sagt es ausdrücklich, damit kein Leser claudeCode versehentlich in den Hash rechnet */
  readonly hashUmfasst: "fuenf-teile" | "fuenf-teile-und-geliefert";
  /** was die Zeile dieses Starts übergibt; im Hash, wo es da ist (hashUmfasst „fuenf-teile-und-geliefert“) */
  readonly geliefert?: Geliefert;
  /** der Agent, aus dem dieser Start kommt, mit seinem Hash und „copy of“ — neben dem Hash wie claudeCode: sein Name erreicht die Session
   *  nicht, und was er wählt, steht schon in den Teilen. Fehlt, wenn der Start aus keinem Agenten kam. */
  readonly agent?: AgentBezug & { readonly satz: string };
  /** der Setup-Hash, aus dem dieser Start kam (gespeicherter Agent oder importierte Datei); fehlt = ohne gespeichertes Setup */
  readonly setupHash?: string;
}

export const textAbschnitt = (id: string, quelle: string | null, text: string, aenderbar: boolean | "unknown" = true,
  bytes?: FassungByte, dateien?: readonly { readonly pfad: string; readonly bytes: number }[],
  grund?: string): FassungAbschnittEingang => ({ id, quelle, aenderbar, text, ...(bytes !== undefined ? { bytes } : {}),
    ...(dateien?.length ? { dateien } : {}), ...(grund ? { grund } : {}) });

export const unknownAbschnitt = (id: string, grund: string, quelle: string | null = null): FassungAbschnittEingang =>
  ({ id, quelle, aenderbar: "unknown", text: null, bytes: "unknown", grund });

const byteLength = (text: string): number => Buffer.byteLength(text);

function normalisiere(a: FassungAbschnittEingang): FassungAbschnitt {
  const text = typeof a.text === "string" ? a.text : null;
  const bytes = a.bytes ?? (text !== null ? byteLength(text) : "unknown");
  const notizbuch = { ...(a.notizbuch ? { notizbuch: a.notizbuch } : {}), ...(a.eigentum ? { eigentum: a.eigentum } : {}), ...(a.beleg ? { beleg: a.beleg } : {}),
    ...(a.nurFenster ? { nurFenster: true as const } : {}),
    ...(text !== null && a.hashText !== undefined && a.hashText !== text ? { hashText: a.hashText } : {}) };
  // Eine fehlende Quelle bleibt ein Abschnitt: unknown, Grund, nie leer.
  if (text === null)
    return { id: a.id, quelle: a.quelle, aenderbar: a.aenderbar, bytes: "unknown", text: null,
      grund: a.grund?.trim() || "keine Quelle — der Grund wurde nicht genannt", ...(a.dateien?.length ? { dateien: a.dateien } : {}), ...notizbuch };
  return { id: a.id, quelle: a.quelle, aenderbar: a.aenderbar, bytes, text, ...(a.grund?.trim() ? { grund: a.grund } : {}),
    ...(a.dateien?.length ? { dateien: a.dateien } : {}), ...(a.nachgeladen?.length ? { nachgeladen: a.nachgeladen } : {}), ...notizbuch };
}

// kanonisch: Schlüssel sortiert, damit derselbe Inhalt denselben Hash ergibt, unabhängig von der
// Reihenfolge, in der ein Aufrufer seine Felder gebaut hat.
export const kanon = (v: unknown): unknown => Array.isArray(v) ? v.map(kanon)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v)
    .filter(([, x]) => x !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, x]) => [k, kanon(x)])) : v;

// DER HASH HÄNGT AM INHALT, NICHT AM ORT. `quelle` und die Pfade in `dateien` sind Anzeige (woher
// der Inhalt kommt); zwei Checkouts mit demselben Inhalt — auch über einen Symlink erreicht —
// ergeben denselben Hash. Von den Dateien zählen nur ihre Bytes und ihre Reihenfolge. Der `grund`
// eines fehlenden Abschnitts ist ebenfalls Anzeige: fehlt die Quelle, ist `text` null, und das
// genügt, um den Abschnitt als fehlend zu hashen, ohne einen lokalen Pfad in den Hash zu tragen.
// Vom Notizbuch zählt nur, ob es eigen, geteilt oder aus ist; sein Ordner ist Anzeige wie `quelle`. Ob ein Abschnitt dem Owner gehört,
// zählt mit: dasselbe Hook-Skript im Repo oder in den eigenen Dateien ist ein anderes Setup. Die Marke an einer Datei ist Anzeige.
// `hashText` steht für `text`, wo ein Abschnitt lebende Anzeige trägt: dann zählen nur sein Text und seine Bytes.
const hashInhalt = (a: FassungAbschnitt): unknown => ({
  id: a.id, aenderbar: a.aenderbar, bytes: a.hashText !== undefined ? byteLength(a.hashText) : a.bytes, text: a.hashText ?? a.text,
  ...(a.dateien ? { dateien: a.dateien.map((datei) => datei.bytes) } : {}),
  ...(a.notizbuch ? { notizbuch: a.notizbuch.art } : {}),
  ...(a.eigentum ? { eigentum: a.eigentum } : {}),
});

/** sha256 über den Inhalt der fünf Teile in kanonischer Form — claudeCode und Anlass gehören nicht dazu. Mit `geliefert` (dem Hash dessen,
 *  was die Zeile übergibt) der sha256 über beide: ein gezeigter Hash, der passt, heißt dann auch, dass die Zeile dieselben Bytes bekommt. */
export function fassungsHash(teile: readonly FassungTeil[], geliefert: string | null = null): string {
  const teileHash = createHash("sha256").update(JSON.stringify(kanon(teile.map((t) =>
    ({ id: t.id, abschnitte: t.abschnitte.map(hashInhalt) }))))).digest("hex");
  return geliefert === null ? teileHash : createHash("sha256").update(`${teileHash}\n${geliefert}`).digest("hex");
}
/** der Hash einer Fassung aus ihren Teilen und dem, was sie geliefert nennt: so prüft ein Leser eine gelesene Fassung */
export const fassungsHashVon = (f: Pick<Fassung, "teile" | "geliefert">): string => fassungsHash(f.teile, f.geliefert?.hash ?? null);

function teil(id: FassungTeil["id"], eingang: readonly FassungAbschnittEingang[]): FassungTeil {
  return { id, abschnitte: eingang.map(normalisiere) };
}

/** DIE ÜBERGABE ZÄHLT EINMAL (Mangel 138): die Nachfolgerin bekommt ihre Übergabe im ersten Brief, und der steht unter „Aufgabe“. Steht der Text
 *  der Übergabe dort wörtlich, bleibt er unter „[Zitat entfernt]“ sichtbar, mit 0 Bytes und dem Satz, wo er gezählt ist; die Summe der Fassung nennt ihn so
 *  einmal. Steht er dort nicht (ein Brief, der nur auf sie zeigt), zählt er hier wie bisher. */
function einmalGezaehlt(a: FassungAbschnittEingang, aufgabe: readonly FassungAbschnittEingang[]): FassungAbschnittEingang {
  const text = a.id === "uebergabe" && typeof a.text === "string" ? a.text.trim() : "";
  if (!text || a.bytes !== undefined || !aufgabe.some((x) => typeof x.text === "string" && x.text.includes(text))) return a;
  return { ...a, bytes: 0, quelle: `${a.quelle ?? "Übergabe"} — steht wörtlich im ersten Brief unter „Aufgabe“ und zählt dort` };
}

/**
 * Baut die Fassung aus den Bausteinen des Spawns. Unter „Liest“ gilt die Ladereihenfolge; bei
 * `laufend` fällt die Übergabe weg, auch wenn ein Aufrufer eine mitgibt. Jeder fehlende Abschnitt
 * wird durch `unknown` mit Grund ersetzt.
 */
export function baueFassung(e: FassungEingang): Fassung {
  const vorhanden = new Map<string, FassungAbschnittEingang[]>();
  for (const a of e.liest.map((a) => einmalGezaehlt(a, e.aufgabe))) vorhanden.set(a.id, [...(vorhanden.get(a.id) ?? []), a]);
  const reihenfolge = e.anlass === "nachfolge" ? LIEST_REIHENFOLGE : LIEST_REIHENFOLGE.filter((id) => id !== "uebergabe");
  const liest: FassungAbschnittEingang[] = reihenfolge.flatMap((id) => vorhanden.get(id)
    ?? (OPTIONALE_LIEST.has(id) ? [] : [unknownAbschnitt(id,
      id === "uebergabe" ? "keine Übergabe gefunden (kein stehender Record, kein handoff-Report)"
        : id === "gedaechtnis" ? "kein Auto-Memory für diese Session"
        : `keine Quelle für „${id}“ genannt`)]));
  const teile = [
    teil("wer", e.wer),
    teil("aufgabe", e.aufgabe),
    teil("liest", liest),
    teil("darf", e.darf),
    teil("arbeitet", e.arbeitet),
  ];
  return { slot: e.slot, anlass: e.anlass, teile, hash: fassungsHash(teile, e.geliefert?.hash ?? null),
    claudeCode: e.claudeCode ?? null, hashUmfasst: e.geliefert ? "fuenf-teile-und-geliefert" : "fuenf-teile", ...(e.geliefert ? { geliefert: e.geliefert } : {}),
    ...(e.agent ? { agent: e.agent } : {}),
    ...(e.setupHash ? { setupHash: e.setupHash } : {}) };
}

/**
 * Führt Abschnitte eines Teils nach, die sich nach dem Start ändern dürfen (Schwelle, Warmhalten): ein Abschnitt mit derselben id wird
 * ersetzt, einer, den die Fassung nicht trägt, nicht angehängt (ein Start von vor diesem Abschnitt bleibt, wie er war). Der Hash wird neu
 * gerechnet; `geaendert` nennt die ids, deren Inhalt sich bewegt hat. Bewegt sich nur lebende Anzeige (`hashText`), steht sie neu da,
 * und Hash und `geaendert` bleiben.
 */
/** `weg`: sections of this part that no longer hold and leave it (the folder trust of a running seat whose entry is gone, server.ts). */
export function fuehreNach(f: Fassung, teilId: FassungTeil["id"], neu: readonly FassungAbschnittEingang[], weg: readonly string[] = []): { fassung: Fassung; geaendert: string[] } {
  const ersatz = new Map(neu.map((a) => [a.id, normalisiere(a)]));
  const geaendert: string[] = [];
  let angezeigt = false;
  const teile = f.teile.map((t) => t.id !== teilId ? t : { ...t, abschnitte: t.abschnitte.flatMap((a) => {
    if (weg.includes(a.id)) { geaendert.push(a.id); return []; }
    const n = ersatz.get(a.id);
    if (!n) return [a];
    if (JSON.stringify(kanon(hashInhalt(n))) !== JSON.stringify(kanon(hashInhalt(a)))) geaendert.push(a.id);
    else if (JSON.stringify(kanon(n)) !== JSON.stringify(kanon(a))) angezeigt = true;
    return [n];
  }) });
  return geaendert.length ? { fassung: { ...f, teile, hash: fassungsHash(teile, f.geliefert?.hash ?? null) }, geaendert }
    : angezeigt ? { fassung: { ...f, teile }, geaendert } : { fassung: f, geaendert };
}
