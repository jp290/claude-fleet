// DIE DATENGRENZE AN DEN NAMEN (server/datengrenze.ts, Abschnitt „Namensliste“): ein Wort der Namensliste dieser Maschine
// (~/.config/claude-fleet/namen.json, gelesen wie die Land-Prüfung es liest, server/land-pruefung.ts#liesListe, hier mit den
// `landFrei`-Einträgen) erreicht keinen Sitz, der keinen persönlichen Text trägt (datengrenze.ts#traegtPersoenliches). Ohne sie kann
// ein Eintrag der Liste in die Transkripte eines GLM-Sitzes bei einem anderen Anbieter kommen: in einer Nachricht oder
// in Pack-Ids einer Tabelle. Die Marke `personal` hält das nicht, wenn niemand den Text markiert.
//
// ZWEI ANTWORTEN: wer schreibt (Postfach, Fernpost, das Ziel an einer Öffnen-Tür), hört eine Abweisung, die den Ort nennt (Feld,
// Zeile:Spalte, die Art des Eintrags) und nie das Wort, wie die Land-Prüfung; was ausgeliefert wird (eine Antwort an der Self-Tür,
// ein Text ins Pane, der Start, die Skills), geht mit „[…]“ an der Stelle des Worts.
//
// DIE LEITUNGEN DES SITZES SELBST (`frei`): die Liste trägt auch Kennungen, die Fleet jedem Sitz für seine Arbeit gibt und die er in
// seiner eigenen Umgebung ohnehin liest — den Kontonamen im Home-Pfad (in jedem cwd, in jedem Zustandsordner, auch als Slug
// „Users-<konto>“) und die Adresse in $FLEET_SELF_URL. Ein Treffer, der ganz in einem solchen Vorkommen liegt, zählt nicht: sonst wäre
// jeder Pfad und jede Tür-URL eines pi-Sitzes am Mac zerbrochen. Dasselbe Wort im Fließtext zählt.
//
// OHNE LISTE (ein frischer Klon, der Workhorse) prüft hier nichts; EINE KAPUTTE LISTE hält alles zurück, was an einen solchen Sitz ginge:
// niemand weiß dann, was sie schützen sollte. NICHTS HIER GIBT EIN WORT AUS.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { LISTE, MIN_LAENGE, liesListe, type Liste } from "./land-pruefung";
import { bindungsOrdner } from "./nachbarn";

export const MASKE = "[…]";
const MAX_ORTE = 10;
const MIN_FREI = 3;

/** Die Liste des Ordners `dir`, neu gelesen, sobald die Datei sich ändert (Inode, Größe, Zeit). */
const zwischen = new Map<string, { schluessel: string; liste: Liste }>();
export function namenListe(dir: string): Liste {
  let schluessel: string;
  try {
    const st = statSync(join(dir, LISTE));
    schluessel = `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch (e) {
    schluessel = (e as { code?: string }).code === "ENOENT" ? "keine" : `fehler:${Date.now()}`;
  }
  const da = zwischen.get(dir);
  if (da && da.schluessel === schluessel) return da.liste;
  const liste = liesListe(dir, true);
  zwischen.set(dir, { schluessel, liste });
  return liste;
}

export interface NamenFund { readonly zeile: number; readonly spalte: number; readonly art: string }
type Da = Extract<Liste, { stand: "da" }>;

// DIE SKELETTFORM: Text und Einträge werden gleich gefaltet, bevor sie sich treffen — Kompatibilitätszeichen zerlegt (Vollbreite, Ligaturen,
// das Kelvin-Zeichen), klein, ohne Akzente und ohne unsichtbare Formatzeichen (Null-Breite, weiches Trennzeichen), und jeder Trenner
// (Leerraum, „-“, „_“, „.“, „%20“) wie jede Grenze von klein zu groß oder zwischen Buchstabe und Ziffer wird ein Leerzeichen. So trifft ein
// Eintrag aus zwei Wörtern auch seine Schreibweise als Pack-Id, Branch, Ordner oder CamelCase, und ein ganzes Wort auch in „nameSite“ und
// „name2“. Jede Stelle des Skeletts kennt ihre Stelle im Original: Maske, Zeile und Spalte rechnen in EINER Zählung.
interface Skelett { readonly text: string; readonly von: readonly number[]; readonly bis: readonly number[] }
const TRENNER = /[\s_\-.]/u, FORMAT = /\p{Cf}/u, MARKEN = /\p{M}/gu, MARKE = /\p{M}/u;
const KLEIN = /\p{Ll}/u, GROSS = /\p{Lu}/u, BUCHSTABE = /\p{L}/u, ZIFFER = /\p{N}/u;
// ENTESCAPT (`entescapt`): ein Text, der selbst JSON oder einen Quelltext trägt, schreibt einen Umbruch als „\n“ und ein Zeichen als
// „\u0051“ — auch doppelt („\\n“). In dieser zweiten Lesart ist ein Lauf von Backslashes vor n, r oder t ein Trenner und vor u mit vier
// Hexziffern das Zeichen selbst; `treffer` sucht in beiden Lesarten, denn „C:\nordwerk“ kann auch ein Pfad sein.
export function skelett(text: string, entescapt = false): Skelett {
  let out = "";
  const von: number[] = [], bis: number[] = [];
  const raum = (a: number, b: number): void => {
    if (!out || out.endsWith(" ")) return;
    out += " "; von.push(a); bis.push(b);
  };
  let vorher = "";
  for (let i = 0; i < text.length;) {
    if (text.startsWith("%20", i)) { raum(i, i + 3); i += 3; vorher = " "; continue; }
    let ch: string, ende: number;
    const esc = entescapt && text[i] === "\\" ? /^\\+(?:([nrt])|u([0-9a-fA-F]{4}))/.exec(text.slice(i, i + 16)) : null;
    if (esc?.[1]) { raum(i, i + esc[0].length); i += esc[0].length; vorher = " "; continue; }
    if (esc?.[2]) { ch = String.fromCharCode(parseInt(esc[2], 16)); ende = i + esc[0].length; }
    else { ch = String.fromCodePoint(text.codePointAt(i)!); ende = i + ch.length; }
    if (FORMAT.test(ch)) { i = ende; continue; }
    if (TRENNER.test(ch)) { raum(i, ende); i = ende; vorher = " "; continue; }
    if (KLEIN.test(vorher) && GROSS.test(ch) || BUCHSTABE.test(vorher) && ZIFFER.test(ch) || ZIFFER.test(vorher) && BUCHSTABE.test(ch)) raum(i, i);
    for (const z of ch.normalize("NFKD").toLowerCase().normalize("NFKD").replace(MARKEN, "")) {
      if (TRENNER.test(z)) raum(i, ende);
      // ein Zeichen jenseits von U+FFFF sind zwei Code-Einheiten: jede bekommt ihren Platz in der Karte, sonst verrutscht jede Maske dahinter
      else if (!FORMAT.test(z)) { out += z; for (let k = 0; k < z.length; k++) { von.push(i); bis.push(ende); } }
    }
    if (!MARKE.test(ch)) vorher = ch;
    i = ende;
  }
  return { text: out, von, bis };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
interface Muster { readonly alle: RegExp; readonly je: readonly { re: RegExp; art: string }[] }
const muster = new WeakMap<Da, Muster>();
function musterDer(liste: Da): Muster {
  const da = muster.get(liste);
  if (da) return da;
  const je = liste.eintraege.map((e) => {
    // zwischen JEDEM Zeichen darf ein Trenner stehen: ein Wort trifft auch, wo die Skelettform es an einem Großbuchstaben teilte („QuellWerk“)
    const kern = [...skelett(e.name).text.replaceAll(" ", "")].map(escapeRe).join(" ?");
    return { quelle: e.teil ? kern : `(?<![\\p{L}\\p{N}])${kern}(?![\\p{L}\\p{N}])`, laenge: kern.length, art: e.art };
  }).filter((e) => e.laenge > 0).sort((a, b) => b.laenge - a.laenge);
  const m: Muster = { alle: new RegExp(je.map((e) => e.quelle).join("|") || "(?!)", "gu"), je: je.map((e) => ({ re: new RegExp(`^(?:${e.quelle})$`, "u"), art: e.art })) };
  muster.set(liste, m);
  return m;
}

/** Die Treffer in `text`, die nicht ganz in einer Leitung des Sitzes liegen: ihre Stelle im Original [index, ende) und ihre Art. */
function treffer(text: string, liste: Da, frei: readonly string[]): { index: number; ende: number; art: string }[] {
  if (!text) return [];
  const m = musterDer(liste);
  const out: { index: number; ende: number; art: string }[] = [];
  // beide Lesarten (skelett, ENTESCAPT); die zweite nur, wo der Text einen Backslash trägt
  for (const sk of /\\/.test(text) ? [skelett(text), skelett(text, true)] : [skelett(text)]) {
    const stellen: [number, number][] = [];
    for (const f of frei) {
      const k = skelett(f).text.trim();
      if (k.length < MIN_FREI) continue;
      for (let i = sk.text.indexOf(k); i >= 0; i = sk.text.indexOf(k, i + 1)) stellen.push([i, i + k.length]);
    }
    for (const t of sk.text.matchAll(m.alle)) {
      const a = t.index, b = t.index + t[0].length;
      if (stellen.some(([fa, fb]) => fa <= a && b <= fb)) continue;
      const index = sk.von[a]!, ende = sk.bis[b - 1]!;
      // dieselbe Stelle in beiden Lesarten einmal; eine, die eine schon gefundene überlappt, geht in ihr auf
      const da = out.find((o) => o.index < ende && index < o.ende);
      if (da) { da.index = Math.min(da.index, index); da.ende = Math.max(da.ende, ende); continue; }
      out.push({ index, ende, art: m.je.find((e) => e.re.test(t[0]))?.art ?? "name" });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}

/** Wo in `text` ein Wort der Liste steht (Zeile und Spalte ab 1, die Art), nie welches. */
export function namenFunde(text: string, liste: Da, frei: readonly string[] = []): NamenFund[] {
  const t = treffer(text, liste, frei);
  if (!t.length) return [];
  const anfaenge = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) anfaenge.push(i + 1);
  return t.map(({ index, art }) => {
    let z = 0;
    while (z + 1 < anfaenge.length && anfaenge[z + 1]! <= index) z++;
    return { zeile: z + 1, spalte: index - anfaenge[z]! + 1, art };
  });
}

/** Wo die Liste dieser Maschine liegt, wie ein Satz sie nennt: mit „~“ statt des Home-Ordners. */
export const listenPfad = (dir: string = bindungsOrdner()): string => {
  const p = join(dir, LISTE), h = homedir();
  return p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p;
};
/** Was eine Liste wieder lesbar macht — jeder Fall, den land-pruefung.ts#liesListe kaputt nennt. */
export const LISTE_REPARIEREN = `repair it: readable valid JSON with an object at the top, each section (ersetzen, entscheiden, `
  + `veroeffentlichungEntscheide.umsetzen.entfernen) a list, each entry with a "name" text, and at least one name of ${MIN_LAENGE} or more characters`;
/** Der Satz bei einer kaputten Liste an den Türen zu einem Sitz ohne persönlichen Text; NAMEN_UNLESBAR nennt die Liste dieses Prozesses. */
export const namenUnlesbar = (pfad: string): string => `data boundary: this machine's names list (${pfad}) can't be read or protects no word, so nothing `
  + `reaches a seat that does not carry personal text; ${LISTE_REPARIEREN}`;
export const NAMEN_UNLESBAR = namenUnlesbar(listenPfad());
export const NAMEN_WEGGEHALTEN = `[Fleet withheld this text: ${NAMEN_UNLESBAR}]`;

/** Der Text, wie ihn ein Sitz ohne persönlichen Text bekommt: jedes Wort der Liste als „[…]“. Ohne Liste unverändert, mit einer kaputten
 *  Liste nur der Satz, dass er zurückgehalten wurde. Rein bis auf das Lesen der Liste durch den Aufrufer. */
export function ohneNamen(text: string, liste: Liste, frei: readonly string[] = []): string {
  if (liste.stand === "keine") return text;
  if (liste.stand === "kaputt") return NAMEN_WEGGEHALTEN;
  const t = treffer(text, liste, frei);
  if (!t.length) return text;
  let out = "", bei = 0;
  for (const { index, ende } of t) {
    if (ende <= bei) continue;
    out += text.slice(bei, Math.max(bei, index)) + MASKE;
    bei = ende;
  }
  return out + text.slice(bei);
}

/** Dasselbe für einen JSON-Wert: jede Zeichenkette und jeder Schlüssel. Ein Schlüssel, der durch die Maske mit einem anderen
 *  zusammenfiele, behält eine Nummer, damit nichts still verloren geht. Ohne Treffer kommt derselbe Wert zurück (===). */
export function ohneNamenTief(wert: unknown, liste: Liste, frei: readonly string[] = []): unknown {
  if (liste.stand === "keine") return wert;
  if (typeof wert === "string") return ohneNamen(wert, liste, frei);
  if (Array.isArray(wert)) {
    const neu = wert.map((w) => ohneNamenTief(w, liste, frei));
    return neu.every((w, i) => w === wert[i]) ? wert : neu;
  }
  if (wert === null || typeof wert !== "object") return wert;
  // ein Objekt ohne Prototyp: ein Schlüssel „constructor“ oder „__proto__“ ist dort ein Schlüssel wie jeder andere
  const out: Record<string, unknown> = Object.create(null);
  let anders = false;
  for (const [k, v] of Object.entries(wert)) {
    const name = ohneNamen(k, liste, frei);
    let schluessel = name;
    for (let n = 2; Object.hasOwn(out, schluessel); n++) schluessel = `${name} ${n}`;
    const w = ohneNamenTief(v, liste, frei);
    if (schluessel !== k || w !== v) anders = true;
    out[schluessel] = w;
  }
  return anders ? out : wert;
}

/** Ein Pfad, wie ihn ein Sitz ohne persönlichen Text bekommt: dieselbe Maske, aber ohne Zeichen, die ein Dateisystem oder ein
 *  Skill-Name nicht mag. */
export const pfadOhneNamen = (pfad: string, liste: Liste, frei: readonly string[] = []): string =>
  liste.stand === "da" ? ohneNamen(pfad, liste, frei).replaceAll(MASKE, "name-withheld") : pfad;

export interface NamenOrt { readonly feld: string; readonly funde: readonly NamenFund[] }

/** Jedes Feld eines Werts, das ein Wort der Liste trägt, mit seinem Pfad (`payload.text`, `goal`); der Pfad selbst maskiert. */
export function namenImWert(wert: unknown, liste: Da, frei: readonly string[] = [], feld = ""): NamenOrt[] {
  if (typeof wert === "string") {
    const funde = namenFunde(wert, liste, frei);
    return funde.length ? [{ feld: feld || "text", funde }] : [];
  }
  const unter = (k: string): string => {
    const name = ohneNamen(k, liste, frei);
    return feld ? `${feld}.${name}` : name;
  };
  if (Array.isArray(wert)) return wert.flatMap((w, i) => namenImWert(w, liste, frei, feld ? `${feld}[${i}]` : `[${i}]`));
  if (wert === null || typeof wert !== "object") return [];
  return Object.entries(wert).flatMap(([k, v]) => [
    ...namenFunde(k, liste, frei).length ? [{ feld: unter(k), funde: namenFunde(k, liste, frei).map((f) => ({ ...f, art: `${f.art}, in the field name` })) }] : [],
    ...namenImWert(v, liste, frei, unter(k)),
  ]);
}

/** Die Abweisung in einem Satz: die Orte (Feld, Zeile:Spalte, Art) und wohin es nicht geht, nie das Wort. `wohin` nennt den Empfänger. */
export function namenAbgewiesen(orte: readonly NamenOrt[], wohin: string): string {
  const alle = orte.flatMap((o) => o.funde.map((f) => `${o.feld} line ${f.zeile}:${f.spalte} (${f.art})`));
  const gezeigt = alle.slice(0, MAX_ORTE).join(", ") + (alle.length > MAX_ORTE ? ` and ${alle.length - MAX_ORTE} more` : "");
  return `data boundary, nothing sent: ${gezeigt} ${alle.length === 1 ? "carries" : "carry"} a word from this machine's names list, `
    + `and such a word does not go to ${wohin}; say it without the name, or send it to a seat that carries personal text (the word is never named here)`;
}

/** Was die Tür eines Schreibenden antwortet: die Abweisung, oder null, wenn der Wert gehen darf. Ohne Liste geht alles; eine kaputte Liste
 *  hält alles an. Rein bis auf das Lesen der Liste durch den Aufrufer. */
export function namenAnDerTuer(wert: unknown, liste: Liste, wohin: string, frei: readonly string[] = []): { error: string; refusal: string } | null {
  if (liste.stand === "keine") return null;
  if (liste.stand === "kaputt") return { error: NAMEN_UNLESBAR, refusal: "names-list-unreadable" };
  const orte = namenImWert(wert, liste, frei);
  return orte.length ? { error: namenAbgewiesen(orte, wohin), refusal: "names-list" } : null;
}
