// DER VERLAUF JEDER ÄNDERUNG AN EINEM SETUP (Richtung Schritt 14: „Each change to a pack, a notebook, a role or a setup keeps who made it,
// when, why, and the text before it; one view shows how a setup changed over time, so improving a setup … can be followed and undone“).
// Bis hierher behielt nur ein Pack, den ein ANDERER Sitz überschrieb, seinen alten Text (server/eigene-packs.ts, `quer`); die eigene
// Überarbeitung eines Sitzes, eine neu gebildete Rolle, ein neuer Start für die Nachfolgerin und jede Notiz im Notizbuch behielten nichts.
//
// EIN MECHANISMUS FÜR ALLE ARTEN: jede Änderung ist eine Zeile in `aenderungen/zeilen.jsonl` im Zustandsordner (nie in einem Repo) mit Art,
// Ding, wer, wann, warum und den Hashes des Textes davor und danach; die Texte selbst liegen je einmal unter `aenderungen/texte/<sha256>`.
// Ein Text ist, was die Tür dieser Art schreibt: bei einem Pack JSON aus useWhen und Text, bei einer Rolle Name, Text, Rechte und Packs, bei
// einem Setup Zweck, Packs, ohne und Subagenten, bei einer Notiz die Datei selbst. Wer und wann setzt die Tür, warum der Schreiber (`why`,
// ein kurzer Satz, freiwillig: ein fehlendes Warum steht als null da und hält nichts auf). Zurückbringen schreibt den Text davor durch
// dieselbe Tür, die ihn schrieb, mit ihren Prüfungen; das gibt eine eigene Zeile mit `restores`.
//
// DIE DATENGRENZE: der Verlauf eines persönlichen Packs und eines Notizbuchs ist so persönlich wie sein Text (`personal`). Er liegt nur hier,
// kein Export und keine geteilte Datei liest diesen Ordner (server/setup-datei.ts kennt ihn nicht), und die Text-Tür gibt ihn keinem Sitz,
// der nicht Anthropic ist (server/datengrenze.ts, Tür 18).
//
// Dieses Modul liest und schreibt nur den eigenen Ordner und, beim Abgleich und Zurückbringen einer Notiz, das Notizbuch, das man ihm nennt.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const AENDERUNGEN_ORDNER = "aenderungen";
const ZEILEN_DATEI = "zeilen.jsonl";
const TEXTE = "texte";
const NOTIZBUECHER_DATEI = "notizbuecher.json";
/** wie lang ein Warum sein darf: ein Satz, keine Begründung über Absätze */
export const WHY_MAX = 300;
/** eine Notiz größer als das ist keine Notiz mehr; der Abgleich übergeht sie */
const NOTIZ_MAX_BYTES = 256_000;

/** `gabe`: ein eigener Pack, den ein Sitz der Linie eines anderen gab (server/pack-gaben.ts); ihr Ding ist `<Linie>/<Pack>`, und was gilt, ist ihre letzte Zeile */
export type AenderungArt = "pack" | "notiz" | "rolle" | "setup" | "agent" | "gabe";
export const AENDERUNG_ARTEN: readonly AenderungArt[] = ["pack", "notiz", "rolle", "setup", "agent", "gabe"];
export interface Wer {
  /** wie die Person es liest: „Slot 8“, „the owner“, „[Zitat entfernt]“ */
  readonly text: string;
  readonly slot: number | null;
  /** die Belegung: zwei Sitze nacheinander am selben Platz sind zwei Schreiber */
  readonly openedAt: number | null;
}
export interface Aenderung {
  readonly id: string;
  readonly art: AenderungArt;
  /** was sich änderte: die Pack-Id, die Rollen-Id, die Linie eines Sitzes (setup), der Pfad einer Notiz, die Agent-Id */
  readonly ding: string;
  /** wie die Person das Ding liest, wo die Kennung es nicht sagt (die Linie eines Setups: „the setup of slot 1“) */
  readonly name?: string;
  readonly at: number;
  readonly wer: Wer;
  readonly why: string | null;
  /** sha256 des Textes davor; null = es gab keinen (neu angelegt) */
  readonly vorher: string | null;
  /** sha256 des Textes danach; null = weg (gelöscht) */
  readonly nachher: string | null;
  readonly bytesVorher: number;
  readonly bytesNachher: number;
  /** wie viele Zeilen dazu kamen und wegfielen: die Größe der Änderung, wie ein Mensch sie liest */
  readonly zeilen: { readonly plus: number; readonly minus: number };
  /** der Text ist persönlich (ein persönlicher Pack, jede Notiz): er bleibt daheim */
  readonly personal: boolean;
  /** diese Änderung brachte den Text vor der Zeile mit dieser Kennung zurück */
  readonly restores?: string;
  /** zum ersten Mal gesehen, bevor Fleet den Verlauf führte, oder aus früheren Fassungen eingelesen: wer davor schrieb, weiß niemand */
  readonly basis?: true;
}

const ordner = (dir: string): string => join(dir, AENDERUNGEN_ORDNER);
const sha = (t: string): string => new Bun.CryptoHasher("sha256").update(t).digest("hex");
const HASH_RE = /^[0-9a-f]{64}$/;
const ID_RE = /^[0-9]{13}-[0-9a-f]{8}$/;

/** DAS WARUM AN DER TÜR: fehlt es, ist es null; sonst ein Satz auf einer Zeile. Rein. */
export function whyDerTuer(v: unknown): { ok: true; why: string | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, why: null };
  if (typeof v !== "string" || /[\r\n]/.test(v) || v.trim().length > WHY_MAX)
    return { ok: false, error: `why is one short sentence on one line (at most ${WHY_MAX} characters): why you change it` };
  return { ok: true, why: v.trim() || null };
}

/** Wie viele Zeilen dazu kamen und wegfielen (als Mengen gezählt: eine verschobene Zeile ist keine Änderung). Rein. */
export function zeilenDiff(vorher: string | null, nachher: string | null): { plus: number; minus: number } {
  const zaehl = (t: string | null): Map<string, number> => {
    const m = new Map<string, number>();
    for (const z of (t ?? "").split("\n")) if (z.trim()) m.set(z, (m.get(z) ?? 0) + 1);
    return m;
  };
  const a = zaehl(vorher), b = zaehl(nachher);
  let plus = 0, minus = 0;
  for (const [z, n] of b) plus += Math.max(0, n - (a.get(z) ?? 0));
  for (const [z, n] of a) minus += Math.max(0, n - (b.get(z) ?? 0));
  return { plus, minus };
}

function legeText(dir: string, text: string): string {
  const h = sha(text);
  const d = join(ordner(dir), TEXTE);
  const f = join(d, h);
  if (!existsSync(f)) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, f);
  }
  return h;
}
/** Ein Text des Verlaufs nach seinem Hash; null, wenn es ihn nicht gibt. */
export function textVon(dir: string, hash: string | null): string | null {
  if (!hash || !HASH_RE.test(hash)) return null;
  try { return readFileSync(join(ordner(dir), TEXTE, hash), "utf8"); } catch { return null; }
}

export interface Eintrag {
  art: AenderungArt; ding: string; name?: string; wer: Wer; why: string | null;
  vorher: string | null; nachher: string | null; personal: boolean; restores?: string; basis?: true;
}
let folge = 0;
/** EINE ÄNDERUNG FESTHALTEN: null, wenn sich nichts änderte (gleicher Text davor und danach). Schreibt synchron, wie die Türen ihre Datei. */
export function merkeAenderung(dir: string, e: Eintrag, at = Date.now()): Aenderung | null {
  if (e.vorher === e.nachher) return null;
  const vorher = e.vorher === null ? null : legeText(dir, e.vorher);
  const nachher = e.nachher === null ? null : legeText(dir, e.nachher);
  const id = `${String(Math.trunc(at)).padStart(13, "0").slice(-13)}-${sha(`${process.pid}:${folge++}:${at}:${e.ding}`).slice(0, 8)}`;
  const row: Aenderung = { id, art: e.art, ding: e.ding, ...(e.name ? { name: e.name } : {}), at, wer: e.wer, why: e.why, vorher, nachher,
    bytesVorher: e.vorher === null ? 0 : Buffer.byteLength(e.vorher), bytesNachher: e.nachher === null ? 0 : Buffer.byteLength(e.nachher),
    zeilen: zeilenDiff(e.vorher, e.nachher), personal: e.personal, ...(e.restores ? { restores: e.restores } : {}), ...(e.basis ? { basis: true as const } : {}) };
  mkdirSync(ordner(dir), { recursive: true, mode: 0o700 });
  appendFileSync(join(ordner(dir), ZEILEN_DATEI), `${JSON.stringify(row)}\n`, { mode: 0o600 });
  return row;
}

const zeileAus = (v: unknown): Aenderung | null => {
  const r = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
  const w = r?.wer && typeof r.wer === "object" ? r.wer as Record<string, unknown> : null;
  if (!r || !w || typeof r.id !== "string" || !ID_RE.test(r.id) || !AENDERUNG_ARTEN.includes(r.art as AenderungArt) || typeof r.ding !== "string"
    || typeof r.at !== "number" || typeof w.text !== "string") return null;
  const h = (x: unknown): string | null => typeof x === "string" && HASH_RE.test(x) ? x : null;
  const z = r.zeilen && typeof r.zeilen === "object" ? r.zeilen as Record<string, unknown> : {};
  return { id: r.id, art: r.art as AenderungArt, ding: r.ding, ...(typeof r.name === "string" ? { name: r.name } : {}), at: r.at,
    wer: { text: w.text, slot: typeof w.slot === "number" ? w.slot : null, openedAt: typeof w.openedAt === "number" ? w.openedAt : null },
    why: typeof r.why === "string" ? r.why : null, vorher: h(r.vorher), nachher: h(r.nachher),
    bytesVorher: typeof r.bytesVorher === "number" ? r.bytesVorher : 0, bytesNachher: typeof r.bytesNachher === "number" ? r.bytesNachher : 0,
    zeilen: { plus: typeof z.plus === "number" ? z.plus : 0, minus: typeof z.minus === "number" ? z.minus : 0 }, personal: r.personal === true,
    ...(typeof r.restores === "string" ? { restores: r.restores } : {}), ...(r.basis === true ? { basis: true as const } : {}) };
};
/** Alle Zeilen, älteste zuerst (nach Zeit; eingelesene frühere Fassungen stehen so vor den Zeilen, die Fleet schrieb). */
// gelesen wird je Stand der Datei einmal: der Abgleich im Git-Takt fragt je Notizbuch, und die Datei wächst nur
const gelesen = new Map<string, { size: number; mtimeMs: number; rows: readonly Aenderung[] }>();
export function alleAenderungen(dir: string): Aenderung[] {
  const datei = join(ordner(dir), ZEILEN_DATEI);
  let st: { size: number; mtimeMs: number };
  try { const s = statSync(datei); st = { size: s.size, mtimeMs: s.mtimeMs }; } catch { return []; }
  const hit = gelesen.get(datei);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return [...hit.rows];
  let roh: string;
  try { roh = readFileSync(datei, "utf8"); } catch { return []; }
  const rows = parseZeilen(roh);
  gelesen.set(datei, { ...st, rows });
  return [...rows];
}
function parseZeilen(roh: string): Aenderung[] {
  const out: Aenderung[] = [];
  for (const line of roh.split("\n")) {
    if (!line.trim()) continue;
    try { const r = zeileAus(JSON.parse(line)); if (r) out.push(r); } catch { /* eine zerrissene Zeile am Ende ist noch keine */ }
  }
  return out.map((r, i) => [r, i] as const).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]).map(([r]) => r);
}
export interface DingWahl { readonly art: AenderungArt; readonly ding: string; /** ein Ordner: jede Notiz darin */ readonly unter?: true }
const trifft = (r: Aenderung, w: DingWahl): boolean => r.art === w.art && (w.unter ? r.ding.startsWith(`${w.ding.replace(/\/+$/, "")}/`) : r.ding === w.ding);
/** DIE ANSICHT: die Änderungen der gewählten Dinge, neueste zuerst; ohne Wahl alle. */
export function liesAenderungen(dir: string, wahl: readonly DingWahl[] | null, max = 500): Aenderung[] {
  const alle = alleAenderungen(dir);
  return (wahl ? alle.filter((r) => wahl.some((w) => trifft(r, w))) : alle).reverse().slice(0, max);
}
export const aenderungVon = (dir: string, id: string): Aenderung | null => ID_RE.test(id) ? alleAenderungen(dir).find((r) => r.id === id) ?? null : null;
/** EIN ZURÜCKBRINGEN AN DER TÜR (`restores`): die Zeile gibt es, sie gehört zu genau diesem Ding, und was die Tür jetzt schreibt, ist ihr Text
 *  davor. So kann eine Zeile nur sagen, sie bringe etwas zurück, wenn sie es tut. Fehlt `restores`, ist es ein gewöhnliches Schreiben. */
export function pruefeRestores(dir: string, restores: unknown, art: AenderungArt, ding: string, nachherText: string):
  { ok: true; restores: string | null } | { ok: false; error: string } {
  if (restores === undefined || restores === null) return { ok: true, restores: null };
  const r = typeof restores === "string" ? aenderungVon(dir, restores) : null;
  if (!r || r.art !== art || r.ding !== ding) return { ok: false, error: `restores names no change of this ${art} (GET /api/self/verlauf lists them)` };
  // eine Rolle bringt ihre Packs zurück, wie sie heute sind (die Tür nimmt Kennungen): verglichen wird ohne deren Hashes
  const gleich = art === "rolle" ? rolleOhneHashes(textVon(dir, r.vorher)) === rolleOhneHashes(nachherText) : r.vorher === sha(nachherText);
  if (!gleich) return { ok: false, error: "restores brings back the text before that change — this body is another text" };
  return { ok: true, restores: r.id };
}
/** Der Hash des Textes, den ein Ding jetzt laut Verlauf hat; undefined = der Verlauf kennt es nicht. */
export function letzterStand(dir: string, art: AenderungArt, ding: string): string | null | undefined {
  const r = alleAenderungen(dir).filter((x) => x.art === art && x.ding === ding).at(-1);
  return r ? r.nachher : undefined;
}

// ---- Notizbücher ------------------------------------------------------------------------------------------------------------
// Claude Code schreibt Notizen mit seinen eigenen Werkzeugen, an keiner Tür Fleets vorbei. Fleet gleicht darum das Notizbuch eines Sitzes ab,
// wenn es ohnehin hinsieht (der Git-Takt, server.ts#tickNotizbuecher, und jede Ansicht des Verlaufs): eine Datei mit neuem Inhalt ist eine
// Änderung, zugeschrieben dem Sitz, dessen Notizbuch es ist; ein Warum hat eine Notiz nicht (null). Was in einem Notizbuch stand, als Fleet es
// zum ersten Mal sah, wird eine Zeile `basis`: wer es davor schrieb, weiß niemand.
const gesehen = new Map<string, { mtimeMs: number; size: number }>();
function bekannteNotizbuecher(dir: string): Set<string> {
  try {
    const v: unknown = JSON.parse(readFileSync(join(ordner(dir), NOTIZBUECHER_DATEI), "utf8"));
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch { return new Set(); }
}
function merkeNotizbuch(dir: string, pfad: string): void {
  const alle = bekannteNotizbuecher(dir);
  if (alle.has(pfad)) return;
  alle.add(pfad);
  mkdirSync(ordner(dir), { recursive: true, mode: 0o700 });
  const f = join(ordner(dir), NOTIZBUECHER_DATEI), tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify([...alle].sort(), null, 1), { mode: 0o600 });
  renameSync(tmp, f);
}
const notizDateien = (pfad: string): string[] => {
  try { return readdirSync(pfad).filter((n) => n.endsWith(".md") && !n.startsWith(".")).sort(); } catch { return []; }
};
/** DER ABGLEICH EINES NOTIZBUCHS: je geänderte, neue oder verschwundene Notiz eine Zeile; die neuen Zeilen zurück. Die Zeit einer Notiz ist die
 *  ihrer Datei (mtime), nicht die des Blicks, und `wer` bekommt sie: der Aufrufer schreibt eine Notiz, die vor der jetzigen Belegung entstand,
 *  nicht dieser zu. Eine verschwundene Notiz hat keine Datei mehr: ihre Zeit ist der Blick. */
export function notizbuchAbgleich(dir: string, pfad: string, werZu: Wer | ((mtimeMs: number) => Wer), jetzt = Date.now()): Aenderung[] {
  const wer = (ms: number): Wer => typeof werZu === "function" ? werZu(ms) : werZu;
  const erstes = !bekannteNotizbuecher(dir).has(pfad);
  const stand = new Map<string, string | null>();
  for (const r of alleAenderungen(dir)) if (r.art === "notiz" && r.ding.startsWith(`${pfad}/`)) stand.set(r.ding, r.nachher);
  const out: Aenderung[] = [];
  const da = new Set<string>();
  for (const name of notizDateien(pfad)) {
    const f = join(pfad, name);
    da.add(f);
    let st: { mtimeMs: number; size: number };
    try { const s = statSync(f); if (!s.isFile() || s.size > NOTIZ_MAX_BYTES) continue; st = { mtimeMs: s.mtimeMs, size: s.size }; } catch { continue; }
    const alt = gesehen.get(f);
    if (alt && alt.mtimeMs === st.mtimeMs && alt.size === st.size && stand.has(f)) continue;
    let text: string;
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    gesehen.set(f, st);
    const vorherHash = stand.get(f) ?? null;
    if (vorherHash === sha(text)) continue;
    const at = Math.min(jetzt, st.mtimeMs);
    const r = merkeAenderung(dir, { art: "notiz", ding: f, wer: erstes ? { text: "before Fleet kept history", slot: null, openedAt: null } : wer(at),
      why: erstes ? "first seen by Fleet: earlier changes were not kept" : null,
      vorher: vorherHash === null ? null : textVon(dir, vorherHash) ?? "", nachher: text, personal: true, ...(erstes ? { basis: true as const } : {}) }, at);
    if (r) out.push(r);
  }
  for (const [f, h] of stand) {
    if (h === null || da.has(f)) continue;
    gesehen.delete(f);
    const r = merkeAenderung(dir, { art: "notiz", ding: f, wer: wer(jetzt), why: null, vorher: textVon(dir, h) ?? "", nachher: null, personal: true }, jetzt);
    if (r) out.push(r);
  }
  merkeNotizbuch(dir, pfad);
  return out;
}
/** EINE NOTIZ ZURÜCKBRINGEN: der Text vor der Änderung `zeile` steht wieder in der Datei (gab es keinen, ist sie weg), und das ist eine eigene
 *  Zeile mit `restores`. Zuerst ein Abgleich, damit eine Änderung, die Fleet noch nicht sah, nicht verloren geht. */
export function notizZurueck(dir: string, pfad: string, zeile: Aenderung, wer: Wer, why: string | null, jetzt = Date.now()): Aenderung | { error: string } {
  if (zeile.art !== "notiz" || !zeile.ding.startsWith(`${pfad}/`) || zeile.ding.slice(pfad.length + 1).includes("/"))
    return { error: "this change is no note of this notebook" };
  notizbuchAbgleich(dir, pfad, wer, jetzt);
  const ziel = zeile.vorher === null ? null : textVon(dir, zeile.vorher);
  if (zeile.vorher !== null && ziel === null) return { error: "the text before this change is not kept here" };
  const jetztHash = letzterStand(dir, "notiz", zeile.ding) ?? null;
  const jetztText = jetztHash === null ? null : textVon(dir, jetztHash);
  if (ziel === null) rmSync(zeile.ding, { force: true });
  else {
    mkdirSync(pfad, { recursive: true });
    const tmp = `${zeile.ding}.${process.pid}.tmp`;
    writeFileSync(tmp, ziel);
    renameSync(tmp, zeile.ding);
    try { const s = statSync(zeile.ding); gesehen.set(zeile.ding, { mtimeMs: s.mtimeMs, size: s.size }); } catch { /* gleich wieder weg: der nächste Abgleich sieht es */ }
  }
  if (ziel === null) gesehen.delete(zeile.ding);
  return merkeAenderung(dir, { art: "notiz", ding: zeile.ding, wer, why, vorher: jetztText, nachher: ziel, personal: true, restores: zeile.id }, jetzt)
    ?? { error: "the note already holds the text before this change" };
}

// ---- Frühere Fassungen einlesen ----------------------------------------------------------------------------------------------
// Texte eines Packs von bevor Fleet einen Verlauf führte (eine Fassung je Datei, `<ISO-Zeit>-<hash>.md`, oder die Dateien, die der alte
// Quer-Verlauf schrieb, `<id>.<ms>.md`): sie werden die ersten Zeilen dieses Packs, `basis`, in ihrer Zeitfolge, vor jeder Zeile, die Fleet
// schrieb. Ein Text ohne eigenes useWhen bekommt das des Packs von heute. Einmal: eine Fassung, deren Zeit schon eine Zeile hat, bleibt weg.
const zeitAusName = (name: string): number | null => {
  const iso = /^(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})(\d{2})/.exec(name);
  if (iso) { const t = Date.parse(`${iso[1]}T${iso[2]}:${iso[3]}:${iso[4]}Z`); return Number.isFinite(t) ? t : null; }
  const ms = /\.(\d{13})\.md$/.exec(name);
  return ms ? Number(ms[1]) : null;
};
export function fruehereFassungenEinlesen(dir: string, packId: string, quelle: string, useWhenHeute: string, personal: boolean): Aenderung[] {
  let namen: string[];
  try { namen = readdirSync(quelle).filter((n) => n.endsWith(".md")); } catch { return []; }
  const schon = new Set(alleAenderungen(dir).filter((r) => r.art === "pack" && r.ding === packId).map((r) => r.at));
  const erste = alleAenderungen(dir).find((r) => r.art === "pack" && r.ding === packId)?.at ?? Infinity;
  const fassungen = namen.flatMap((n) => {
    const at = zeitAusName(n);
    if (at === null || at >= erste || schon.has(at)) return [];
    const roh = readFileSync(join(quelle, n), "utf8");
    const kopf = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(roh);
    const useWhen = kopf ? (() => { try { const z = /^useWhen: (.*)$/m.exec(kopf[1]!); return z ? JSON.parse(z[1]!) as string : useWhenHeute; } catch { return useWhenHeute; } })() : useWhenHeute;
    return [{ at, text: packText(typeof useWhen === "string" ? useWhen : useWhenHeute, (kopf ? kopf[2]! : roh).trim()) }];
  }).sort((a, b) => a.at - b.at);
  const out: Aenderung[] = [];
  let vorher: string | null = null;
  for (const f of fassungen) {
    const r = merkeAenderung(dir, { art: "pack", ding: packId, wer: { text: "before Fleet kept history", slot: null, openedAt: null },
      why: "an earlier text, read in from before Fleet kept history", vorher, nachher: f.text, personal, basis: true }, f.at);
    if (r) out.push(r);
    vorher = f.text;
  }
  return out;
}

// ---- Die Texte je Art ---------------------------------------------------------------------------------------------------------
/** der Text eines Packs im Verlauf: genau das, was die Tür schreibt */
export const packText = (useWhen: string, text: string): string => JSON.stringify({ useWhen, text }, null, 1);
export function packAusText(t: string | null): { useWhen: string; text: string } | null {
  try {
    const v: unknown = t === null ? null : JSON.parse(t);
    const r = v && typeof v === "object" ? v as Record<string, unknown> : null;
    return r && typeof r.useWhen === "string" && typeof r.text === "string" ? { useWhen: r.useWhen, text: r.text } : null;
  } catch { return null; }
}
/** der Text eines Setups (was die Nachfolgerin bekommt), so wie POST /api/self/einrichten ihn nimmt */
export const setupText = (s: { zweck: string | null; packs: readonly string[]; ohne: readonly string[]; unteragenten?: readonly string[] }): string =>
  JSON.stringify({ purpose: s.zweck, packs: s.packs, ohne: s.ohne, subagents: s.unteragenten ?? null }, null, 1);
/** der Text einer gebildeten Rolle: Name, Starttext, Rechte und die Packs mit dem Hash ihres Textes — ein Pack der Bibliothek, dessen Text sich
 *  änderte, ändert die Rolle, also ist ihr Neubilden eine Zeile. POST /api/self/roles nimmt die Packs als Kennungen (rolleBodyAusText). */
export const rolleText = (r: { name: string; start: { text: string }; rights: readonly string[]; packs: readonly { id: string; hash: string | null }[] }): string =>
  JSON.stringify({ name: r.name, text: r.start.text, rights: r.rights, packs: r.packs.map((p) => ({ id: p.id, hash: p.hash })) }, null, 1);
/** der Body für POST /api/self/roles aus dem Text einer Rolle im Verlauf (auch einer von vor den Hashes, mit Kennungen allein) */
export function rolleBodyAusText(t: string | null): Record<string, unknown> | null {
  const b = bodyAusText(t);
  if (!b) return null;
  const packs = Array.isArray(b.packs) ? b.packs.map((p: unknown) => p && typeof p === "object" && "id" in p ? (p as { id: unknown }).id : p) : b.packs;
  return { ...b, packs };
}
const rolleOhneHashes = (t: string | null): string => JSON.stringify(rolleBodyAusText(t));
export function bodyAusText(t: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = t === null ? null : JSON.parse(t);
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
}

/** Was die Ansicht von einer Zeile zeigt: wer, wann, warum, wie groß; nie den Text. */
export const zeileFuerAnsicht = (r: Aenderung, pfadKurz: (p: string) => string = (p) => p) => ({
  id: r.id, art: r.art, ding: r.art === "notiz" ? pfadKurz(r.ding) : r.ding, ...(r.name ? { name: r.name } : {}), at: r.at, when: new Date(r.at).toISOString(),
  who: r.wer.text, ...(r.wer.slot !== null ? { slot: r.wer.slot } : {}), ...(r.wer.openedAt !== null ? { openedAt: r.wer.openedAt } : {}),
  why: r.why, size: { before: r.bytesVorher, after: r.bytesNachher, lines: r.zeilen },
  kind: r.vorher === null ? "created" : r.nachher === null ? "removed" : "changed",
  ...(r.personal ? { personal: true } : {}), ...(r.restores ? { restores: r.restores } : {}), ...(r.basis ? { basis: true } : {}),
  // eine Gabe kommt auch zurück, wo es davor keine gab: dann heißt Zurückbringen, sie zurückzunehmen (server.ts#selfVerlaufTuer)
  canRestore: r.vorher !== null || r.art === "gabe" });

// EIN EINLESEN VON HAND (der Ordner früherer Fassungen liegt nur auf dem Mac): bun server/aenderungen.ts einlesen <zustand> <pack-id> <ordner>
if (import.meta.main) {
  const [cmd, zustand, packId, quelle] = process.argv.slice(2);
  if (cmd !== "einlesen" || !zustand || !packId || !quelle) {
    console.error("bun server/aenderungen.ts einlesen <state-dir> <pack-id> <folder of earlier texts>");
    process.exit(2);
  }
  const datei = join(zustand, "eigene-packs", `${packId}.md`);
  const roh = existsSync(datei) ? readFileSync(datei, "utf8") : "";
  const useWhen = (() => { try { const z = /^useWhen: (.*)$/m.exec(roh); return z ? JSON.parse(z[1]!) as string : ""; } catch { return ""; } })();
  const personal = !/^personal: false$/m.test(roh);
  const rows = fruehereFassungenEinlesen(zustand, packId, quelle, useWhen, personal);
  console.log(`${rows.length} earlier texts of ${packId} read in`);
}
