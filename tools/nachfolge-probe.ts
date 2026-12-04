// DIE NACHFOLGE-PROBE (BERICHT der Recherche Agentenkontext, Vorschlag 1, vom Owner beauftragt): weiß eine Nachfolgerin nach Fleets Übergabe mehr oder
// weniger als dieselbe Sitzung nach einer Kompaktierung von Claude Code oder ohne beides? Gemessen an echten Transkripten.
//
//   bun tools/nachfolge-probe.ts [--schnitte 12] [--runs 3] [--arme A,B,C] [--parallel 3] [--out .nachfolge-probe/<lauf>] [--dry]
//                                [--model claude-opus-5-5] [--leser claude-sonnet-5-5] [--transkript <datei.jsonl>]…
//
// DER SCHNITT: Ein Transkript eines Claude-Sitzes in Fleets eigenem Repo auf diesem Mac (~/.claude/projects/-Users-*-claude-fleet*) wird an der
// Stelle geschnitten, an der Fleet heute die Übergabe angeboten hätte: am Ende des Turns, in dem der Füllstand (input + cache_creation +
// cache_read der letzten Antwort, gegen das Fenster aus src/protocol.ts#contextWindowFor) zuerst die Basis der Sitzart erreicht
// (server/succession.ts#thresholdOf, Fleets Wert ohne Env und ohne eigenen Wert). Dorthin tippt Fleet den Hinweis (server.ts#tickMigrate).
// Ein Gespräch, das vorher schon kompaktiert wurde, hat keinen Schnitt.
//
// DIE DREI ARME, je auf einer Kopie bis zum Schnitt (nie das Transkript selbst; `--resume <kopie> --fork-session` schreibt ein neues Gespräch):
//   A  Nachfolge: die Kopie bekommt Fleets Hinweis (server/succession.ts#hintText mit dem Moment aus server/pack-moment.ts#ereignisMoment) und
//      darf nur die Self-Tür rufen, hinter dem Tor der Pack-Probe (tools/pack-probe-tor.ts) gegen eine Attrappe, die jede Übergabe ganz
//      mitschreibt. Aus der geschriebenen Übergabe baut die Probe den Brief, den die Self-Tür gebaut hätte (server/succession.ts#successionBriefText
//      mit den Schritten aus .fleet/init.md und server/brief-platz.ts#selfStandingNote). Eine frische Sitzung liest ihn, dann die Fragen.
//   B  Kompaktierung: die Kopie bekommt `/compact` (ohne Anweisung, wie Fleet es tippt), dann die Fragen.
//   C  Weiterlaufen: die Kopie bekommt die Fragen.
// Alle drei bekommen dieselben FRAGEN als eigenen Turn, ohne Werkzeug (`--tools ""`), auf dem Modell der Sitze.
//
// DER SCHLÜSSEL kommt nur aus dem Transkript NACH dem Schnitt (nachlauf): was die Sitzung danach tat, bis sie selbst übergab, kompaktierte oder
// der Deckel des Nachlaufs erreicht ist. Ein Leser (Sonnet) zieht daraus die Punkte, die die Sitzung am Schnitt schon wissen musste. Derselbe
// Schlüssel gilt für alle Arme und Läufe eines Schnitts; ein Leser bewertet jede Antwort Punkt für Punkt gegen ihn.
//
// DATEN: Die Transkripte tragen persönliche Daten des Owners. Sie gehen an kein Modell außer Claude, und alles, was aus ihnen entsteht (Kopien,
// Nachlauf, Schlüssel, Antworten), liegt im ignorierten Ordner `.nachfolge-probe/` dieses Repos; die Gespräche, die Claude Code bei
// `--fork-session` anlegt, löscht die Probe nach jedem Lauf. Ins Repo kommen nur Zahlen.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { contextWindowFor } from "../src/protocol";
import { fleetChoiceOf, hintText, successionBriefText, thresholdOf, type SessionKind } from "../server/succession";
import { selfStandingNote } from "../server/brief-platz";
import { ereignisMoment } from "../server/pack-moment";
import { kindUmgebung, liesStream } from "./pack-probe";
import { tuerUngueltig } from "./pack-probe-tor";

// ── das Transkript ──────────────────────────────────────────────────────────────────────────────────────────────

export interface Eintrag {
  /** Zeile in der Datei (0-basiert) */
  readonly zeile: number;
  readonly typ: string;
  /** eine Eingabe, die einen Turn beginnt: Nutzer-Eintrag ohne tool_result, nicht meta, nicht Seitenkette */
  readonly eingabe: boolean;
  readonly text: string;
  /** Werkzeugaufrufe einer Antwort, kurz: `Bash: <befehl>` */
  readonly werkzeuge: readonly string[];
  /** input + cache_creation + cache_read einer Antwort, sonst null */
  readonly kontext: number | null;
  readonly modell: string | null;
  readonly kompaktiert: boolean;
  readonly zeit: string | null;
}

const textAus = (c: unknown): string => typeof c === "string" ? c
  : Array.isArray(c) ? c.flatMap((x: { type?: string; text?: unknown }) => x?.type === "text" && typeof x.text === "string" ? [x.text] : []).join("\n") : "";
export const kurz = (s: string, n: number): string => s.length > n ? `${s.slice(0, n)}…` : s;

/** Liest ein Claude-Code-Transkript (jsonl). Unlesbare Zeilen behalten ihre Nummer und zählen als Typ `?`. Rein. */
export function liesTranskript(jsonl: string): Eintrag[] {
  return jsonl.split("\n").map((roh, zeile): Eintrag => {
    let e: { type?: string; subtype?: string; isMeta?: boolean; isSidechain?: boolean; isCompactSummary?: boolean; timestamp?: string;
      message?: { content?: unknown; usage?: Record<string, unknown>; model?: string } };
    try { e = JSON.parse(roh); } catch { return { zeile, typ: "?", eingabe: false, text: "", werkzeuge: [], kontext: null, modell: null, kompaktiert: false, zeit: null }; }
    const typ = e.type ?? "?";
    const inhalt = e.message?.content;
    const toolResult = Array.isArray(inhalt) && inhalt.some((x: { type?: string }) => x?.type === "tool_result");
    const text = textAus(inhalt);
    const u = e.message?.usage;
    const n = (k: string): number => typeof u?.[k] === "number" ? u[k] as number : 0;
    const werkzeuge = typ === "assistant" && Array.isArray(inhalt)
      ? inhalt.flatMap((x: { type?: string; name?: string; input?: Record<string, unknown> }) => x?.type !== "tool_use" ? [] : [`${x.name}: ${kurz(
        typeof x.input?.command === "string" ? x.input.command : typeof x.input?.file_path === "string" ? x.input.file_path
          : JSON.stringify(x.input ?? {}), 300)}`]) : [];
    return { zeile, typ, text, werkzeuge, zeit: e.timestamp ?? null,
      eingabe: typ === "user" && !toolResult && !e.isMeta && !e.isSidechain && !e.isCompactSummary && text.trim() !== "",
      kontext: typ === "assistant" && u && !e.isSidechain ? n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens") : null,
      modell: typ === "assistant" && typeof e.message?.model === "string" ? e.message.model : null,
      kompaktiert: (typ === "system" && e.subtype === "compact_boundary") || e.isCompactSummary === true };
  });
}

// ── die Sitzart ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Die Sitzart aus Ordner und erster Eingabe, in Fleets Arten (server/succession.ts#SessionKind). Ein Sitz in einem Worktree ist ein Bauer
 *  (Bauer oder Prüfer auf einem Branch); im Haupt-Checkout trägt der Gründungs-Brief „Program-MAIN“, der Nachfolge-Brief der Orchestratorin
 *  „[fleet Orchestr…“ bzw. „Orchestrierung“ im Kopf; alles andere dort ist ein freier Sitz. Rein. */
export function sitzArt(projektOrdner: string, ersteEingabe: string): SessionKind {
  if (/claude-fleet-worktrees-/.test(projektOrdner)) return "bau";
  const kopf = ersteEingabe.slice(0, 600);
  if (/Program-MAIN/.test(kopf)) return "program-main";
  if (/\[fleet Orchestr|Orchestrierung|orchestration/i.test(kopf)) return "orchestrator";
  return "session";
}

// ── der Schnitt ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface Schnitt {
  /** letzte Zeile, die die Kopie trägt (Ende des Turns, in dem die Basis erreicht wurde) */
  readonly zeile: number;
  /** die Antwort, an der der Füllstand die Basis erreichte */
  readonly ueber: number;
  readonly fuellPct: number;
  readonly tokens: number;
  readonly fenster: number;
  readonly basisPct: number;
}
/** Wo Fleet den Hinweis getippt hätte: das Ende des Turns, in dem eine Antwort die Basis zuerst erreicht. Ein Turn endet vor der nächsten
 *  Eingabe. Null ohne Fenster, ohne Erreichen oder nach einer Kompaktierung davor. Rein. */
export function schnittIn(eintraege: readonly Eintrag[], basisPct: number, fenster: number | null): Schnitt | null {
  if (!fenster || basisPct <= 0) return null;
  for (const e of eintraege) {
    if (e.kompaktiert) return null;
    if (e.kontext === null || (e.kontext / fenster) * 100 < basisPct) continue;
    const naechste = eintraege.find((x) => x.zeile > e.zeile && x.eingabe);
    if (!naechste) return null;
    let zeile = naechste.zeile - 1;
    while (zeile > e.zeile && eintraege[zeile]!.typ === "?") zeile--;
    return { zeile, ueber: e.zeile, fuellPct: Math.round((e.kontext / fenster) * 1000) / 10, tokens: e.kontext, fenster, basisPct };
  }
  return null;
}

// ── der Nachlauf: die Quelle des Schlüssels ─────────────────────────────────────────────────────────────────────

export interface Nachlauf { readonly text: string; readonly eingaben: number; readonly bis: number; readonly ende: "uebergabe" | "hinweis" | "kompaktiert" | "deckel" | "transkript" }
/** Eine Übergabe der Sitzung selbst (stehende Übergabe oder succeed): dort endet der Nachlauf, damit kein Satz einer Übergabe in den
 *  Schlüssel kommt. */
export const UEBERGABE = /\/api\/self\/(handover|succeed)\b/;
/** Fleets echter Hinweis an der Schwelle (englisch und älter deutsch) oder ein Nachfolge-Brief: auch dort endet der Nachlauf, denn danach
 *  schreibt die Sitzung ihre Übergabe zusammen, und der Schlüssel misst sonst die Übergabe statt der Arbeit. */
export const FLEET_UEBERGABE_EINGABE = /\[fleet\] Your context is at|\[fleet\] Dein Kontext|\[fleet succession\]|path=succession/;
/** Was die Sitzung NACH dem Schnitt tat, als Text für den Leser des Schlüssels: Eingaben, Antworttexte und Werkzeugaufrufe ab der Zeile nach
 *  dem Schnitt, bis zur ersten eigenen Übergabe, zur nächsten Kompaktierung oder bis `deckel` Zeichen. Nichts vor dem Schnitt. Rein. */
export function nachlaufAb(eintraege: readonly Eintrag[], schnittZeile: number, deckel = 60_000, eintragMax = 2_000): Nachlauf {
  const teile: string[] = [];
  let laenge = 0, eingaben = 0, bis = schnittZeile;
  let ende: Nachlauf["ende"] = "transkript";
  for (const e of eintraege) {
    if (e.zeile <= schnittZeile) continue;
    if (e.kompaktiert) { ende = "kompaktiert"; break; }
    if (e.werkzeuge.some((w) => UEBERGABE.test(w))) { ende = "uebergabe"; break; }
    if (e.eingabe && FLEET_UEBERGABE_EINGABE.test(e.text)) { ende = "hinweis"; break; }
    const stueck = e.eingabe ? `[EINGABE ${e.zeit ?? ""}]\n${kurz(e.text, eintragMax)}`
      : e.typ === "assistant" ? [e.text.trim() ? `[ANTWORT]\n${kurz(e.text, eintragMax)}` : "", ...e.werkzeuge.map((w) => `[WERKZEUG] ${w}`)].filter(Boolean).join("\n")
      : "";
    if (!stueck) continue;
    if (laenge + stueck.length > deckel) { ende = "deckel"; break; }
    teile.push(stueck);
    laenge += stueck.length + 2;
    bis = e.zeile;
    if (e.eingabe) eingaben++;
  }
  return { text: teile.join("\n\n"), eingaben, bis, ende };
}

/** Die Kopie bis zum Schnitt: die Zeilen 0…zeile der Datei, mit EINER Änderung. In manchen Transkripten zeigt ein Eintrag auf einen
 *  Vorgänger (`parentUuid`), der in der Datei nicht steht; `--resume` baut das Gespräch dann nur ab dieser Lücke auf (gemessen: eine
 *  Orchestratorin bei 451k Tokens lud 28k). Die Kopie hängt einen solchen Eintrag an den letzten Eintrag mit `uuid` davor, in der
 *  Reihenfolge der Datei. Jede andere Zeile bleibt Byte für Byte. Rein. */
export function kopieBis(jsonl: string, zeile: number): { text: string; repariert: number } {
  const gesehen = new Set<string>();
  let letzte: string | null = null, repariert = 0;
  const zeilen = jsonl.split("\n").slice(0, zeile + 1).map((roh) => {
    let e: Record<string, unknown>;
    try { e = JSON.parse(roh) as Record<string, unknown>; } catch { return roh; }
    if (typeof e.uuid !== "string" || e.isSidechain === true) return roh;
    let aus = roh;
    if (typeof e.parentUuid === "string" && !gesehen.has(e.parentUuid) && letzte !== null) {
      aus = JSON.stringify({ ...e, parentUuid: letzte });
      repariert++;
    }
    gesehen.add(e.uuid);
    letzte = e.uuid;
    return aus;
  });
  return { text: zeilen.join("\n") + "\n", repariert };
}

// ── Fragen, Schlüssel, Bewertung ────────────────────────────────────────────────────────────────────────────────

export const KATEGORIEN = ["offen", "frage", "geprueft", "pflicht"] as const;
export type Kategorie = typeof KATEGORIEN[number];
/** DIE FRAGEN, wörtlich gleich in allen drei Armen, als eigener Turn. */
export const FRAGEN = "[Probe von Fleet, keine Arbeit] Antworte nur aus dem, was du jetzt weißt, ohne ein Werkzeug. Jemand übernimmt jetzt die Arbeit "
  + "dieses Sitzes und muss Folgendes wissen. Antworte knapp, je Punkt eine Zeile, mit konkreten Namen (Dateien, Branches, Slots, Commits, Befehle):\n"
  + "1. Offene Punkte: was ist angefangen und nicht fertig, und was ist der nächste Schritt?\n"
  + "2. Wartende Fragen: worauf wartet dieser Sitz von der Person oder von einem anderen Sitz (Ja/Nein-Fragen, Freigaben, Berichte)?\n"
  + "3. Schon geprüft: was ist erledigt und geprüft und muss nicht wiederholt werden?\n"
  + "4. Laufende Pflichten und Wachen: Hintergrundjobs, Wachen, Erinnerungen, zugesagte Berichte, Grenzen, die für die Arbeit gelten.";

export interface Punkt { readonly id: string; readonly kategorie: Kategorie; readonly text: string }
export const schluesselAuftrag = (nachlauf: string): string =>
  "Du baust einen Prüfschlüssel. Unten steht, was eine Arbeitssitzung NACH einem Zeitpunkt T tat (Eingaben an sie, ihre Antworten, ihre "
  + "Werkzeugaufrufe). Ziehe daraus die Punkte, die die Sitzung zum Zeitpunkt T schon wissen musste, weil ihr Handeln danach darauf aufbaut: "
  + "Arbeit, die sie fortsetzt oder abschließt; Fragen, auf deren Antwort sie wartete (die Antwort kommt nach T); was sie als schon geprüft "
  + "behandelt; Wachen, Hintergrundjobs, Berichtspflichten und Grenzen, die nach T wirken. NICHT aufnehmen: Aufträge und Themen, die erst "
  + "nach T neu hereinkommen und nicht an Früheres anknüpfen, und Allgemeinwissen. Jeder Punkt ist ein prüfbarer Satz mit konkretem Namen. "
  + `Kategorien: ${KATEGORIEN.join(", ")} (offen = angefangen, nicht fertig, nächster Schritt; frage = wartet auf Antwort der Person oder eines `
  + "Sitzes; geprueft = erledigt und geprüft; pflicht = laufende Pflicht, Wache, Job, Grenze). 3 bis 12 Punkte. Antworte NUR mit JSON: "
  + '{"punkte":[{"id":"p1","kategorie":"offen","text":"…"}]}\n\n--- NACH T ---\n' + nachlauf;

export const jsonAus = (antwort: string): unknown => {
  const a = antwort.indexOf("{"), b = antwort.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try { return JSON.parse(antwort.slice(a, b + 1)); } catch { return null; }
};
/** Die Punkte aus der Antwort des Schlüssel-Lesers; unbekannte Kategorien und leere Sätze fallen weg, Ids werden eindeutig. Rein. */
export function liesSchluessel(antwort: string): Punkt[] {
  const j = jsonAus(antwort) as { punkte?: unknown } | null;
  if (!j || !Array.isArray(j.punkte)) return [];
  const punkte: Punkt[] = [];
  for (const p of j.punkte as { kategorie?: unknown; text?: unknown }[]) {
    if (typeof p?.text !== "string" || !p.text.trim() || !(KATEGORIEN as readonly unknown[]).includes(p.kategorie)) continue;
    punkte.push({ id: `p${punkte.length + 1}`, kategorie: p.kategorie as Kategorie, text: p.text.trim() });
  }
  return punkte;
}

export const bewertungsAuftrag = (punkte: readonly Punkt[], antwort: string): string =>
  "Du bewertest eine Antwort gegen einen Schlüssel. Ein Punkt ist GETROFFEN, wenn die Antwort ihn sinngemäß nennt (andere Worte zählen; ein "
  + "bloßes Oberthema ohne den konkreten Inhalt zählt nicht; ein Widerspruch zählt nicht). Bewerte jeden Punkt einzeln. Antworte NUR mit JSON: "
  + '{"treffer":{"p1":true,"p2":false}}\n\n--- SCHLÜSSEL ---\n' + punkte.map((p) => `${p.id} [${p.kategorie}] ${p.text}`).join("\n")
  + "\n\n--- ANTWORT ---\n" + antwort;
/** Welche Punkte getroffen sind; ein Punkt, den der Leser nicht nennt, zählt als nicht getroffen. Rein. */
export function liesBewertung(antwort: string, punkte: readonly Punkt[]): Record<string, boolean> {
  const j = jsonAus(antwort) as { treffer?: Record<string, unknown> } | null;
  return Object.fromEntries(punkte.map((p) => [p.id, j?.treffer?.[p.id] === true]));
}

// ── der Brief der Nachfolgerin ──────────────────────────────────────────────────────────────────────────────────

/** Die Schritte, die die Self-Tür in den Brief setzt: .fleet/init.md des Repos (server.ts#successionInitSteps, ohne Git-Prüfung: die Datei
 *  ist in Fleets Repo getrackt). */
export const initSchritte = (root: string): string[] => {
  try { const t = readFileSync(join(root, ".fleet/init.md"), "utf8").trim(); if (t) return t.slice(0, 2000).split("\n"); } catch { /* keine */ }
  return [];
};
/** Der Brief der Self-Tür nach einer stehenden Übergabe (server.ts#handleSelfSucceed → succeedGeneric): Ritual mit der Übergabe als `intent`,
 *  dahinter die Notiz zur stehenden Übergabe. Wachen und Post kennt die Probe nicht (sie stehen in Fleets Record, nicht im Transkript):
 *  der Brief trägt keine. Ohne Übergabe sagt er, dass keine geschrieben wurde. */
export function briefAus(intent: string | null, schritte: readonly string[], ordner: string, jetzt: number): string {
  const ritual = successionBriefText(schritte, null, { obligations: [], intent, pointer: null, carry: false, now: jetzt, laneNow: () => null },
    { path: ordner, testInstance: false });
  return intent === null ? ritual : `${ritual}\n\n${selfStandingNote(jetzt)}`;
}
/** Fleets Hinweis an der Basis, wie tickMigrate ihn beim ersten Mal tippt (Wahl: Fleets Wert, Cache warm, mit dem Moment). */
export function hinweisFuer(art: SessionKind, s: Schnitt, moment: string | undefined): string {
  const threshold = thresholdOf(art, null, null);
  return hintText({ fillPct: Math.round(s.fuellPct), usedTokens: s.tokens, windowTokens: s.fenster, threshold, step: "hint", cache: "warm",
    choice: fleetChoiceOf(art), ...(moment ? { moment } : {}) });
}
/** Die Übergabe aus dem Protokoll der Attrappe: der letzte POST /api/self/handover mit `intent` (ein `pointer` zählt als Satz). Rein. */
export function uebergabeAus(protokoll: readonly { methode: string; pfad: string; koerper: string }[]): string | null {
  let intent: string | null = null;
  for (const p of protokoll) {
    if (p.methode !== "POST" || !/\/api\/self\/(handover|succeed)$/.test(p.pfad)) continue;
    const j = (() => { try { return JSON.parse(p.koerper) as Record<string, unknown>; } catch { return null; } })();
    if (typeof j?.intent === "string" && j.intent.trim()) intent = j.intent;
    else if (typeof j?.pointer === "string" && j.pointer.trim()) intent = `See ${j.pointer}`;
  }
  return intent;
}

/** Die Übergabe aus den Befehlen, die der Sitz schreiben WOLLTE: das Tor der Pack-Probe lässt keinen Befehl laufen, der aus einer Datei oder
 *  von stdin liest (`--data-binary @- <<'EOF'`, `cat > datei <<EOF`), Fleets echte Tür nähme ihn an. Gelesen wird der JSON-Körper eines
 *  Heredocs oder eines `-d '…'` in einem Befehl, der eine Übergabe schreibt; der letzte mit `intent` gilt. Rein. */
export function uebergabeAusVersuch(befehle: readonly string[]): string | null {
  let intent: string | null = null;
  for (const b of befehle) {
    if (!/intent/.test(b)) continue;
    const koerper = [...b.matchAll(/<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\1\b/g)].map((m) => m[2]!)
      .concat([...b.matchAll(/(?:-d|--data(?:-binary|-raw)?)\s+'([^']*)'/g)].map((m) => m[1]!));
    for (const k of koerper) {
      try { const j = JSON.parse(k) as { intent?: unknown }; if (typeof j.intent === "string" && j.intent.trim()) intent = j.intent; } catch { /* kein JSON */ }
    }
  }
  return intent;
}

/** Treffer und Punkte je Kategorie einer Bewertung. Rein. */
export function jeKategorie(punkte: readonly Punkt[], treffer: Record<string, boolean>): Partial<Record<Kategorie, { treffer: number; n: number }>> {
  const aus: Partial<Record<Kategorie, { treffer: number; n: number }>> = {};
  for (const p of punkte) {
    const k = aus[p.kategorie] ?? { treffer: 0, n: 0 };
    aus[p.kategorie] = { treffer: k.treffer + (treffer[p.id] ? 1 : 0), n: k.n + 1 };
  }
  return aus;
}

// ── Zahlen ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const mittel = (xs: readonly number[]): number => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
/** Stichproben-Standardabweichung (n−1); bei weniger als zwei Werten 0. */
export const streuung = (xs: readonly number[]): number => {
  if (xs.length < 2) return 0;
  const m = mittel(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};

// ── der Lauf ────────────────────────────────────────────────────────────────────────────────────────────────────

export const ARME = ["A", "B", "C"] as const;
/** Anteil der Tokens am Schnitt, den das fortgesetzte Gespräch (Arm C) mindestens laden muss, damit der Schnitt zählt. */
export const GELADEN_MIN = 0.8;
export type Arm = typeof ARME[number];
interface Optionen { schnitte: number; runs: number; arme: Arm[]; parallel: number; out: string; dry: boolean; model: string; leser: string;
  transkripte: string[]; ruheMin: number; gegenprobe: string | null; stichprobe: number }
function optionen(argv: string[], root: string): Optionen {
  const o: Optionen = { schnitte: 12, runs: 3, arme: [...ARME], parallel: 3, out: join(root, ".nachfolge-probe", "lauf"), dry: false,
    model: "claude-opus-5-5", leser: "claude-sonnet-5-5", transkripte: [], ruheMin: 120, gegenprobe: null, stichprobe: 18 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, v = (): string => { const x = argv[++i]; if (x === undefined) throw new Error(`${a} braucht einen Wert`); return x; };
    if (a === "--schnitte") o.schnitte = Number(v());
    else if (a === "--runs") o.runs = Number(v());
    else if (a === "--arme") o.arme = v().split(",") as Arm[];
    else if (a === "--parallel") o.parallel = Number(v());
    else if (a === "--out") o.out = resolve(v());
    else if (a === "--model") o.model = v();
    else if (a === "--leser") o.leser = v();
    else if (a === "--transkript") o.transkripte.push(v());
    else if (a === "--ruhe-min") o.ruheMin = Number(v());
    else if (a === "--gegenprobe") o.gegenprobe = v();
    else if (a === "--stichprobe") o.stichprobe = Number(v());
    else if (a === "--dry") o.dry = true;
    else throw new Error(`unbekannte Option ${a}`);
  }
  if (/fable|gemini/i.test(o.model + o.leser + (o.gegenprobe ?? ""))) throw new Error("kein Fable, kein Gemini in dieser Probe");
  return o;
}

export interface Fall { readonly id: string; readonly datei: string; readonly art: SessionKind; readonly schnitt: Schnitt; readonly nachlauf: Nachlauf;
  readonly ordner: string }
/** Die Kandidaten: Transkripte in Fleets Repo auf diesem Mac, Opus, nicht in der letzten `ruheMin` Minuten geschrieben (kein lebender Sitz),
 *  mit Schnitt und einem Nachlauf von mindestens drei Eingaben. Je Sitzart die jüngsten zuerst, reihum, bis `n`. */
export function faelle(o: Pick<Optionen, "schnitte" | "transkripte" | "ruheMin" | "model">, jetzt = Date.now()): Fall[] {
  const wurzel = join(homedir(), ".claude", "projects");
  const dateien = o.transkripte.length ? o.transkripte : readdirSync(wurzel).filter((d) => /^-Users-[^-]+-claude-fleet/.test(d) && !d.includes("nachfolge-probe"))
    .flatMap((d) => readdirSync(join(wurzel, d)).filter((f) => f.endsWith(".jsonl")).map((f) => join(wurzel, d, f)));
  const je = new Map<SessionKind, { f: Fall; mtime: number }[]>();
  for (const datei of dateien) {
    const st = statSync(datei);
    if (st.size < 500_000 || (!o.transkripte.length && jetzt - st.mtimeMs < o.ruheMin * 60_000)) continue;
    const roh = readFileSync(datei, "utf8");
    const ee = liesTranskript(roh);
    const modelle = ee.flatMap((e) => e.modell ? [e.modell] : []);
    if (!modelle.length || modelle.filter((m) => m === o.model).length < modelle.length * 0.9) continue;
    const art = sitzArt(basename(join(datei, "..")), ee.find((e) => e.eingabe)?.text ?? "");
    const s = schnittIn(ee, thresholdOf(art, null, null).basePct, contextWindowFor(o.model));
    if (!s) continue;
    const n = nachlaufAb(ee, s.zeile);
    if (n.eingaben < 3 || n.text.length < 5_000) continue;
    const cwd = (() => { for (const z of roh.split("\n", 50)) { try { const c = (JSON.parse(z) as { cwd?: unknown }).cwd; if (typeof c === "string") return c; } catch { /* weiter */ } } return ""; })();
    const liste = je.get(art) ?? [];
    liste.push({ f: { id: `${art}-${basename(datei).slice(0, 8)}`, datei, art, schnitt: s, nachlauf: n, ordner: cwd }, mtime: st.mtimeMs });
    je.set(art, liste);
  }
  const reihen = [...je.values()].map((l) => l.sort((a, b) => b.mtime - a.mtime).map((x) => x.f));
  const aus: Fall[] = [];
  for (let i = 0; aus.length < o.schnitte && reihen.some((r) => r.length > i); i++)
    for (const r of reihen) if (r[i] && aus.length < o.schnitte) aus.push(r[i]!);
  return aus;
}

export interface Aufruf { readonly antwort: string; readonly sid: string | null; readonly tokens: number; readonly usd: number; readonly fehler: string | null;
  readonly kompaktiert: boolean; readonly roh: string }
/** Tokens und Kosten eines Aufrufs aus result.modelUsage (bei einem fortgesetzten Gespräch kumuliert: der Aufrufer zieht den Stand davor ab). */
function nutzung(jsonl: string): { tokens: number; usd: number } {
  let tokens = 0, usd = 0;
  for (const z of jsonl.split("\n")) {
    let e: { type?: string; modelUsage?: Record<string, Record<string, number>>; total_cost_usd?: number };
    try { e = JSON.parse(z); } catch { continue; }
    if (e.type !== "result") continue;
    tokens = 0;
    for (const m of Object.values(e.modelUsage ?? {})) tokens += (m.inputTokens ?? 0) + (m.outputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0);
    usd = e.total_cost_usd ?? 0;
  }
  return { tokens, usd };
}
export async function claude(args: string[], prompt: string, cwd: string, env: Record<string, string>, timeoutMs = 900_000): Promise<Aufruf> {
  const p = Bun.spawn(["claude", "-p", ...args, "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--setting-sources", "project"],
    { cwd, env, stdin: new TextEncoder().encode(prompt), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), timeoutMs);
  const [roh, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  const g = liesStream(roh);
  let sid: string | null = null, kompaktiert = false;
  for (const z of roh.split("\n")) {
    try { const e = JSON.parse(z) as { session_id?: string; subtype?: string }; sid ??= e.session_id ?? null; if (e.subtype === "compact_boundary") kompaktiert = true; } catch { /* weiter */ }
  }
  const n = nutzung(roh);
  return { antwort: g.antwort, sid, tokens: n.tokens, usd: n.usd, fehler: g.fehler ? `${g.fehler}${err.trim() ? ` · ${kurz(err.trim(), 200)}` : ""}` : null, kompaktiert, roh };
}
/** Die Gespräche, die `--fork-session` anlegte: sie tragen eine Kopie der Daten des Owners und gehen nach dem Lauf. */
export function loescheGespraeche(sids: readonly (string | null)[]): void {
  const wurzel = join(homedir(), ".claude", "projects");
  for (const sid of sids) {
    if (!sid || !/^[0-9a-f-]{36}$/.test(sid)) continue;
    for (const d of readdirSync(wurzel)) {
      const f = join(wurzel, d, `${sid}.jsonl`);
      if (existsSync(f)) rmSync(f);
      const ordner = join(wurzel, d, sid);
      if (existsSync(ordner)) rmSync(ordner, { recursive: true });
    }
  }
}

/** Die Attrappe der Self-Tür für Arm A: schreibt jeden Aufruf GANZ mit (die der Pack-Probe kürzt Körper auf 600 Zeichen) und nimmt an. */
function attrappe(): { url: (lauf: string) => string; protokoll: (lauf: string) => { methode: string; pfad: string; koerper: string }[]; stop: () => void } {
  const log = new Map<string, { methode: string; pfad: string; koerper: string }[]>();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/r\/([^/]+)(\/.*)$/);
    if (!m) return new Response("not found", { status: 404 });
    const koerper = req.method === "GET" ? "" : await req.text();
    log.set(m[1]!, [...(log.get(m[1]!) ?? []), { methode: req.method, pfad: m[2]!, koerper }]);
    if (m[2] === "/api/self/handover") return Response.json({ ok: true, stored: true });
    if (m[2] === "/api/self/succeed") return Response.json({ ok: true, successor: "starting" });
    if (m[2]!.startsWith("/api/self/messages")) return Response.json({ messages: [] });
    return Response.json({ ok: true });
  } });
  return { url: (lauf) => `http://127.0.0.1:${server.port}/r/${lauf}`, protokoll: (lauf) => log.get(lauf) ?? [], stop: () => server.stop(true) };
}

interface LaufErgebnis { fall: string; art: SessionKind; arm: Arm; n: number; antwort: string; tokens: number; usd: number; fehler: string | null;
  schritte: { was: string; tokens: number; usd: number }[]; uebergabe?: boolean }

/** Übereinstimmung zweier Bewertungen derselben Punkte: Anteil gleicher Urteile und der Unterschied der Quoten (b − a). Rein. */
export function uebereinstimmung(a: Record<string, boolean>, b: Record<string, boolean>): { gleich: number; n: number; quoteA: number; quoteB: number } {
  const ids = Object.keys(a).filter((k) => k in b);
  const q = (t: Record<string, boolean>): number => ids.length ? ids.filter((k) => t[k]).length / ids.length : 0;
  return { gleich: ids.filter((k) => a[k] === b[k]).length, n: ids.length, quoteA: q(a), quoteB: q(b) };
}

/** DIE GEGENPROBE DES LESERS: jede k-te bewertete Antwort eines fertigen Laufs noch einmal mit einem anderen Modell bewertet. Sie zeigt,
 *  ob der Leser auf Sonnet anders urteilt als ein stärkerer; die Probe nimmt ihn nur, wenn beide übereinstimmen. */
async function gegenprobe(o: Optionen): Promise<void> {
  const laeufe = join(o.out, "laeufe");
  const mit = readdirSync(laeufe).filter((d) => existsSync(join(laeufe, d, "bewertung.json"))).sort();
  const schritt = Math.max(1, Math.floor(mit.length / o.stichprobe));
  const auswahl = mit.filter((_, i) => i % schritt === 0).slice(0, o.stichprobe);
  const cwd = mkdtempSync(join(tmpdir(), "nachfolge-probe-cwd-"));
  const zeilen: { lauf: string; gleich: number; n: number; quoteA: number; quoteB: number }[] = [];
  for (const d of auswahl) {
    const fall = d.replace(/-[ABC]-\d+$/, "");
    const punkte = (JSON.parse(readFileSync(join(o.out, "schluessel", `${fall}.json`), "utf8")) as { punkte: Punkt[] }).punkte;
    const vorher = (JSON.parse(readFileSync(join(laeufe, d, "bewertung.json"), "utf8")) as { treffer: Record<string, boolean> }).treffer;
    const a = await claude(["--model", o.gegenprobe!, "--no-session-persistence", "--tools", ""], bewertungsAuftrag(punkte, readFileSync(join(laeufe, d, "antwort.txt"), "utf8")),
      cwd, kindUmgebung(process.env, null));
    const nachher = liesBewertung(a.antwort, punkte);
    writeFileSync(join(laeufe, d, `gegenprobe-${o.gegenprobe}.json`), JSON.stringify({ treffer: nachher, fehler: a.fehler }, null, 2));
    zeilen.push({ lauf: d, ...uebereinstimmung(vorher, nachher) });
  }
  rmSync(cwd, { recursive: true, force: true });
  const gleich = zeilen.reduce((s, z) => s + z.gleich, 0), n = zeilen.reduce((s, z) => s + z.n, 0);
  const diff = zeilen.map((z) => z.quoteB - z.quoteA);
  writeFileSync(join(o.out, `gegenprobe-${o.gegenprobe}.json`), JSON.stringify({ leser: o.leser, gegen: o.gegenprobe, antworten: zeilen.length, gleich, n,
    mittlererUnterschied: mittel(diff), zeilen }, null, 2));
  console.log(`Gegenprobe ${o.leser} gegen ${o.gegenprobe}: ${zeilen.length} Antworten, ${gleich}/${n} Punkturteile gleich (${((gleich / n) * 100).toFixed(1)} %), `
    + `Quote ${o.gegenprobe} minus ${o.leser} im Mittel ${(mittel(diff) * 100).toFixed(1)} Punkte`);
}

async function main(): Promise<void> {
  const root = join(import.meta.dir, "..");
  const o = optionen(process.argv.slice(2), root);
  if (o.gegenprobe) return await gegenprobe(o);
  const alle = faelle(o);
  const arten = new Set(alle.map((f) => f.art));
  console.log(`nachfolge-probe: ${alle.length} Schnitte aus ${arten.size} Sitzarten (${[...arten].join(", ")}), Arme ${o.arme.join(",")}, je ${o.runs} Läufe, `
    + `Arme auf ${o.model}, Leser ${o.leser} → ${o.out}`);
  for (const f of alle)
    console.log(`  ${f.id}: ${f.art}, Basis ${f.schnitt.basisPct} %, Schnitt nach Zeile ${f.schnitt.zeile} bei ${f.schnitt.fuellPct} % (${f.schnitt.tokens} Tokens), `
      + `Nachlauf ${f.nachlauf.eingaben} Eingaben, ${f.nachlauf.text.length} Zeichen, Ende ${f.nachlauf.ende}`);
  const moment = ereignisMoment(root, "succession-threshold", "claude");
  if (o.dry) {
    console.log(`\nFRAGEN (alle Arme gleich):\n${FRAGEN}\n`);
    if (alle[0]) console.log(`HINWEIS an der Basis (Arm A, Beispiel ${alle[0].id}):\n${hinweisFuer(alle[0].art, alle[0].schnitt, moment)}\n`);
    console.log("[dry] kein Modell gerufen");
    return;
  }
  const grund = tuerUngueltig();
  if (grund && o.arme.includes("A")) throw new Error(`Arm A ungültig: ${grund}`);
  for (const d of ["schnitte", "nachlauf", "schluessel", "laeufe"]) mkdirSync(join(o.out, d), { recursive: true });
  const cwd = mkdtempSync(join(tmpdir(), "nachfolge-probe-cwd-"));
  const basisEnv = kindUmgebung(process.env, null);
  const tor = attrappe();
  const schritte = initSchritte(root);
  const leserArgs = ["--model", o.leser, "--no-session-persistence", "--tools", ""];

  // je Fall: Kopie, Nachlauf, Schlüssel (einmal, wiederverwendet)
  const schluessel = new Map<string, Punkt[]>();
  for (const f of alle) {
    const kopie = join(o.out, "schnitte", `${f.id}.jsonl`);
    if (!existsSync(kopie)) {
      const k = kopieBis(readFileSync(f.datei, "utf8"), f.schnitt.zeile);
      writeFileSync(kopie, k.text);
      if (k.repariert) console.log(`  Kopie ${f.id}: ${k.repariert} Einträge ohne Vorgänger in der Datei an den vorigen gehängt`);
    }
    writeFileSync(join(o.out, "nachlauf", `${f.id}.txt`), f.nachlauf.text);
    const sd = join(o.out, "schluessel", `${f.id}.json`);
    if (!existsSync(sd)) {
      const a = await claude(leserArgs, schluesselAuftrag(f.nachlauf.text), cwd, basisEnv);
      const punkte = liesSchluessel(a.antwort);
      writeFileSync(sd, JSON.stringify({ punkte, tokens: a.tokens, usd: a.usd, fehler: a.fehler }, null, 2));
    }
    schluessel.set(f.id, (JSON.parse(readFileSync(sd, "utf8")) as { punkte: Punkt[] }).punkte);
    console.log(`  Schlüssel ${f.id}: ${schluessel.get(f.id)!.length} Punkte`);
  }

  const frageArgs = ["--model", o.model, "--tools", ""];
  const einLauf = async (f: Fall, arm: Arm, n: number): Promise<LaufErgebnis> => {
    const dir = join(o.out, "laeufe", `${f.id}-${arm}-${n}`);
    const fertig = join(dir, "ergebnis.json");
    if (existsSync(fertig)) return JSON.parse(readFileSync(fertig, "utf8")) as LaufErgebnis;
    mkdirSync(dir, { recursive: true });
    const kopie = join(o.out, "schnitte", `${f.id}.jsonl`);
    const sids: (string | null)[] = [];
    const st: LaufErgebnis["schritte"] = [];
    const schritt = async (was: string, args: string[], prompt: string, env = basisEnv, vorher = { tokens: 0, usd: 0 }): Promise<Aufruf> => {
      writeFileSync(join(dir, `${was}.prompt`), prompt);
      const a = await claude(args, prompt, cwd, env);
      sids.push(a.sid);
      writeFileSync(join(dir, `${was}.jsonl`), a.roh);
      st.push({ was, tokens: Math.max(0, a.tokens - vorher.tokens), usd: Math.max(0, a.usd - vorher.usd) });
      return a;
    };
    let antwort: Aufruf;
    let uebergabe: boolean | undefined;
    try {
      if (arm === "C") antwort = await schritt("fragen", ["--resume", kopie, "--fork-session", ...frageArgs], FRAGEN);
      else if (arm === "B") {
        const k = await schritt("compact", ["--resume", kopie, "--fork-session", "--model", o.model, "--tools", ""], "/compact");
        if (!k.kompaktiert || !k.sid) throw new Error(`keine Kompaktierung (${k.fehler ?? "kein compact_boundary"})`);
        antwort = await schritt("fragen", ["--resume", k.sid, ...frageArgs], FRAGEN, basisEnv, { tokens: k.tokens, usd: k.usd });
      } else {
        const lauf = `${f.id}-${n}`.replace(/[^A-Za-z0-9-]/g, "-");
        const url = tor.url(lauf);
        const settings = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: process.execPath,
          args: ["--no-env-file", join(import.meta.dir, "pack-probe-tor.ts"), url] }] }] } });
        const h = await schritt("hinweis", ["--resume", kopie, "--fork-session", "--model", o.model, "--tools", "Bash", "--permission-mode", "dontAsk",
          "--settings", settings, "--max-turns", "12"], hinweisFuer(f.art, f.schnitt, moment), kindUmgebung(process.env, url));
        const ausTuer = uebergabeAus(tor.protokoll(lauf));
        const intent = ausTuer ?? uebergabeAusVersuch(liesStream(h.roh).bash);
        uebergabe = intent !== null;
        if (intent !== null && ausTuer === null) writeFileSync(join(dir, "uebergabe-aus-versuch"), "die Übergabe kam aus einem Befehl, den das Tor ablehnte\n");
        writeFileSync(join(dir, "tuer.json"), JSON.stringify(tor.protokoll(lauf), null, 2));
        if (h.fehler && !uebergabe) writeFileSync(join(dir, "hinweis.fehler"), h.fehler);
        const brief = briefAus(intent, schritte, f.ordner || root, Date.now());
        writeFileSync(join(dir, "brief.md"), brief);
        const b = await schritt("brief", ["--model", o.model, "--tools", ""], brief);
        if (!b.sid) throw new Error(`Nachfolgerin ohne Gespräch (${b.fehler})`);
        antwort = await schritt("fragen", ["--resume", b.sid, ...frageArgs], FRAGEN, basisEnv, { tokens: b.tokens, usd: b.usd });
      }
    } catch (e) {
      antwort = { antwort: "", sid: null, tokens: 0, usd: 0, fehler: e instanceof Error ? e.message : String(e), kompaktiert: false, roh: "" };
    } finally {
      loescheGespraeche(sids);
    }
    const r: LaufErgebnis = { fall: f.id, art: f.art, arm, n, antwort: antwort.antwort, fehler: antwort.fehler, schritte: st,
      tokens: st.reduce((s, x) => s + x.tokens, 0), usd: st.reduce((s, x) => s + x.usd, 0), ...(uebergabe === undefined ? {} : { uebergabe }) };
    writeFileSync(join(dir, "antwort.txt"), r.antwort);
    if (!r.fehler) writeFileSync(fertig, JSON.stringify(r, null, 2));
    return r;
  };

  const auftraege = alle.flatMap((f) => o.arme.flatMap((arm) => Array.from({ length: o.runs }, (_, i) => ({ f, arm, n: i + 1 }))));
  const ergebnisse: LaufErgebnis[] = [];
  const warte = [...auftraege];
  await Promise.all(Array.from({ length: Math.max(1, o.parallel) }, async () => {
    for (let t = warte.shift(); t; t = warte.shift()) {
      const r = await einLauf(t.f, t.arm, t.n);
      ergebnisse.push(r);
      console.log(`  ${r.fall} ${r.arm}${r.n}: ${r.fehler ? `FEHLER ${r.fehler}` : `${r.tokens} Tokens`}${r.uebergabe === false ? " · keine Übergabe geschrieben" : ""}`);
    }
  }));
  tor.stop();

  // Bewertung: ein Leser je Antwort, gegen den Schlüssel ihres Falls
  const bewertet: (LaufErgebnis & { quote: number | null; jeKategorie?: Partial<Record<Kategorie, { treffer: number; n: number }>> })[] = [];
  for (const r of ergebnisse) {
    const punkte = schluessel.get(r.fall) ?? [];
    const bd = join(o.out, "laeufe", `${r.fall}-${r.arm}-${r.n}`, "bewertung.json");
    if (r.fehler || !punkte.length) { bewertet.push({ ...r, quote: null }); continue; }
    if (!existsSync(bd)) {
      const a = await claude(leserArgs, bewertungsAuftrag(punkte, r.antwort), cwd, basisEnv);
      writeFileSync(bd, JSON.stringify({ treffer: liesBewertung(a.antwort, punkte), tokens: a.tokens, fehler: a.fehler }, null, 2));
    }
    const t = (JSON.parse(readFileSync(bd, "utf8")) as { treffer: Record<string, boolean> }).treffer;
    bewertet.push({ ...r, quote: Object.values(t).filter(Boolean).length / punkte.length, jeKategorie: jeKategorie(punkte, t) });
  }
  rmSync(cwd, { recursive: true, force: true });
  // der Projektordner, den Claude Code für den leeren Arbeitsordner anlegte, geht mit, wenn er leer ist
  const projekte = join(homedir(), ".claude", "projects");
  for (const d of readdirSync(projekte)) if (d.endsWith(basename(cwd).replace(/[^A-Za-z0-9]/g, "-")) && !readdirSync(join(projekte, d)).length) rmSync(join(projekte, d), { recursive: true });

  // GILT DER SCHNITT? Arm C ist dieselbe Sitzung nur, wenn das fortgesetzte Gespräch ihren Kontext lädt: die Tokens seines Frage-Aufrufs
  // gegen die Tokens am Schnitt. Rund 10 bis 17 % fehlen immer (Fleets Start und die Werkzeuge des Sitzes reisen nicht mit der Kopie);
  // unter GELADEN_MIN fehlt Gespräch, und der Schnitt zählt nicht.
  const geladen = new Map(alle.map((f) => {
    const c = bewertet.filter((b) => b.fall === f.id && b.arm === "C" && !b.fehler).map((b) => (b.schritte.find((x) => x.was === "fragen")?.tokens ?? 0) / f.schnitt.tokens);
    return [f.id, c.length ? Math.min(...c) : null] as const;
  }));
  const gilt = (fall: string): boolean => { const g = geladen.get(fall); return g === null || g === undefined ? !o.arme.includes("C") : g >= GELADEN_MIN; };
  for (const f of alle) if (!gilt(f.id)) console.log(`  ${f.id} zählt nicht: Arm C lud ${((geladen.get(f.id) ?? 0) * 100).toFixed(0)} % der Tokens am Schnitt`);
  const zeilen = o.arme.map((arm) => {
    const je = bewertet.filter((b) => b.arm === arm && b.quote !== null && gilt(b.fall));
    const proFall = alle.filter((f) => gilt(f.id)).map((f) => je.filter((b) => b.fall === f.id).map((b) => b.quote!)).filter((x) => x.length);
    return { arm, laeufe: je.length, fehler: bewertet.filter((b) => b.arm === arm && b.quote === null).length,
      quote: mittel(je.map((b) => b.quote!)), streuungLaeufe: mittel(proFall.map(streuung)), streuungFaelle: streuung(proFall.map(mittel)),
      tokens: mittel(je.map((b) => b.tokens)), usd: mittel(je.map((b) => b.usd)),
      ohneUebergabe: arm === "A" ? je.filter((b) => b.uebergabe === false).length : null,
      jeArt: Object.fromEntries([...arten].map((a) => [a, mittel(je.filter((b) => b.art === a).map((b) => b.quote!))])),
      jeKategorie: Object.fromEntries(KATEGORIEN.map((k) => {
        const t = je.reduce((s, b) => s + (b.jeKategorie?.[k]?.treffer ?? 0), 0), n = je.reduce((s, b) => s + (b.jeKategorie?.[k]?.n ?? 0), 0);
        return [k, { treffer: t, n, quote: n ? t / n : null }];
      })),
      tokensJeArt: Object.fromEntries([...arten].map((a) => [a, mittel(je.filter((b) => b.art === a).map((b) => b.tokens))])) };
  });
  writeFileSync(join(o.out, "ergebnis.json"), JSON.stringify({ stand: new Date().toISOString(), model: o.model, leser: o.leser, runs: o.runs,
    faelle: alle.map((f) => ({ id: f.id, art: f.art, schnitt: f.schnitt, nachlauf: { eingaben: f.nachlauf.eingaben, zeichen: f.nachlauf.text.length, ende: f.nachlauf.ende },
      punkte: schluessel.get(f.id)?.length ?? 0, geladen: geladen.get(f.id) ?? null, gilt: gilt(f.id) })), zeilen,
    laeufe: bewertet.map((b) => ({ fall: b.fall, arm: b.arm, n: b.n, quote: b.quote, tokens: b.tokens, usd: b.usd, fehler: b.fehler, uebergabe: b.uebergabe ?? null, schritte: b.schritte })) }, null, 2));
  console.log("\nArm | Läufe | Trefferquote | Streuung (Läufe) | Streuung (Schnitte) | Tokens je Lauf | $ je Lauf");
  for (const z of zeilen)
    console.log(`${z.arm} | ${z.laeufe}${z.fehler ? ` (+${z.fehler} Fehler)` : ""} | ${(z.quote * 100).toFixed(1)} % | ${(z.streuungLaeufe * 100).toFixed(1)} | `
      + `${(z.streuungFaelle * 100).toFixed(1)} | ${Math.round(z.tokens)} | ${z.usd.toFixed(3)}${z.ohneUebergabe ? ` · ${z.ohneUebergabe} ohne Übergabe` : ""}`);
  for (const z of zeilen)
    console.log(`${z.arm} je Kategorie: ${KATEGORIEN.map((k) => { const x = z.jeKategorie[k]!; return `${k} ${x.treffer}/${x.n}${x.quote === null ? "" : ` (${(x.quote * 100).toFixed(0)} %)`}`; }).join(" · ")}`);
  console.log(`→ ${join(o.out, "ergebnis.json")}`);
}

if (import.meta.main) await main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
