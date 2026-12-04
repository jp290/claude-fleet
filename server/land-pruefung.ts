// DIE LAND-PRÜFUNG: ein Land, das ein Wort der lokalen Namensliste neu auf main bringt, wird abgewiesen, und die Abweisung nennt Datei,
// Zeile und Spalte, nie das Wort. Dasselbe für ein neues datiertes Owner-Zitat (die Form „[Zitat entfernt]“) in einer Datei, die veröffentlicht
// wird (server/veroeffentlichung.ts#istPositiv). Sie läuft auf dieser Maschine, weil nur hier die Liste liegt; darum kann sie nicht im
// Merge-Check stehen, der auf dem Helfer läuft.
//
// WAS ZÄHLT: die Zahl je Wort über das ganze Land. Steigt sie nicht, bringt das Land nichts Neues: eine umgebrochene oder verschobene alte
// Zeile bleibt grün, und die Prüfung geht ohne Bereinigung live. Steigt sie, stehen alle hinzugefügten Zeilen mit diesem Wort in der Abweisung.
// WELCHE ABSCHNITTE: `ersetzen` (Maschinen, Adressen, Konten), `entscheiden` (der Projektname), `veroeffentlichungEntscheide.umsetzen.entfernen`
// (was der Owner aus der Veröffentlichung entfernt hat, Personen eingeschlossen). Ein Eintrag mit `landFrei` (sein Grund als Text) zählt hier in keinem
// Abschnitt: die Veröffentlichung ersetzt ihn weiter, darum gehört er nicht nach `bleibt`. `bleibt` nicht: diese Wörter hat der Owner ausdrücklich freigegeben.
// SCHREIBWEISE: Groß und Klein zählen gleich, wie in der Veröffentlichung. WORTGRENZEN wie die Liste es sagt: `entscheiden` und `entfernen`
// mit `wort` nur als ganzes Wort (ein kurzes Wort steckt sonst in vielen anderen); Buchstabe und Ziffer gelten als Wortinneres, der
// Unterstrich nicht, damit `wort_x` trifft. Alles andere auch mitten im Wort, weil ein kürzerer Name in einem längeren steckt.
//
// BINÄR: eine Zeile mit einem Steuerzeichen ist binär, gleich was git von der Datei sagt; ebenso eine, in der mehr als jedes achte Zeichen ein Byte war, das kein
// UTF-8 ist (eine Latin-1-Zeile mit einem Umlaut bleibt Text). Dort zählt ein Treffer wie im Text, aber nur in einem Lauf von mindestens 12 Zeichen, die keine
// Binärzeichen sind: zufällige Bytes treffen sonst den kürzesten Eintrag, und niemand kann das herausnehmen (gemessen auf 400 MB Zufall mit der echten Liste:
// 0 in einem solchen Lauf). Ein eingebetteter Pfad oder Name ist so ein Lauf, auch mit Umlaut oder Tab.
//
// GRENZEN, die so gewollt oder bekannt sind (Mangel 314, Zahlen vom 5.11.):
// - Autor und Committer liest die Prüfung nicht: 101 von den letzten 500 Commits auf main tragen ein Wort der Liste in allen vier Identitätsfeldern, alle dieselbe
//   Identität. Sie zu prüfen machte heute jedes dieser Lands rot.
// - Die Zahl lässt sich tauschen: wer eine Stelle entfernt, darf dieselbe an anderer Stelle bringen. So geht die Prüfung ohne Bereinigung live; 2719 von 3070
//   Treffern im Baum liegen unter docs, und jeder davon kann eine neue Stelle in einem Pack bezahlen. Ist ein Wort vom Baum, endet der Tausch für dieses Wort von selbst.
//
// NICHTS HIER DARF EIN WORT AUSGEBEN: kein Fund trägt seinen Text, jeder Pfad geht maskiert hinaus (ein Dateiname kann das Wort tragen).
import { lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { istPositiv } from "./veroeffentlichung";

export interface GitAntwort { readonly out: string; readonly code: number }
export type GitLesen = (dir: string, ...args: string[]) => Promise<GitAntwort>;

export const LISTE = "namen.json";
export const SCHALTER = "land-pruefung-aus.json";
const SCHALTER_MAX_MS = 24 * 3_600_000;
export const MIN_LAENGE = 3; // wie server/bindung.ts#bindungsNamen
const MASKE = "[…]";
const MIN_LAUF = 12;
const MAX_ORTE = 10; // die Abweisung geht auch in das Urteil einer Lane, dort auf 600 Zeichen gekürzt: darum steht der Ausweg vorn

const ZITAT = /(?<![\p{L}\p{N}])owner\s+\d{1,2}\.\d{1,2}\./giu;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const eintragMuster = (name: string, teil: boolean): string => {
  const kern = name.trim().split(/\s+/).map(escapeRe).join("\\s+");
  return teil ? kern : `(?<![\\p{L}\\p{N}])${kern}(?![\\p{L}\\p{N}])`;
};

interface Eintrag { name?: unknown; landFrei?: unknown; art?: unknown }
/** Ein Eintrag der Liste: sein Name, ob er auch mitten im Wort zählt, und seine Art (der Eintrag `art`, sonst der Abschnitt). Die Datengrenze
 *  an den Türen baut daraus ihr eigenes, strengeres Muster und nennt die Art, nie das Wort (server/namen-grenze.ts). */
export interface ListenEintrag { readonly name: string; readonly teil: boolean; readonly art: string }
export type Liste = { stand: "keine" } | { stand: "kaputt" } | { stand: "da"; woerter: number; muster: RegExp; eintraege: readonly ListenEintrag[] };

/** Die Liste dieser Maschine. Nur eine fehlende Datei heißt: ein frischer Klon. Alles andere, was niemanden schützt, ist kaputt: ein leerer Abschnitt der falschen Form,
 *  ein Eintrag ohne Namen, null brauchbare Wörter, ein toter Link oder ein Ordner ohne Leserecht. Dann weiß niemand, was sie schützen sollte. */
/** `mitLandFrei`: auch die Einträge mit `landFrei` — sie dürfen auf main stehen, nicht aber zu einem Modell, das keinen persönlichen Text trägt. */
export function liesListe(dir: string, mitLandFrei = false): Liste {
  const pfad = join(dir, LISTE);
  try {
    lstatSync(pfad);
  } catch (e) {
    return (e as { code?: string }).code === "ENOENT" ? { stand: "keine" } : { stand: "kaputt" };
  }
  try {
    const roh: unknown = JSON.parse(readFileSync(pfad, "utf8"));
    if (roh === null || typeof roh !== "object" || Array.isArray(roh)) return { stand: "kaputt" };
    const r = roh as { ersetzen?: unknown; entscheiden?: unknown; veroeffentlichungEntscheide?: { umsetzen?: { entfernen?: unknown } } };
    const eintraege: { name: string; teil: boolean; art: string }[] = [];
    // ein Abschnitt der falschen Form oder ein Eintrag ohne Namen wäre still ungeschützt
    const lies = (abschnitt: unknown, teil: (e: Eintrag & { wort?: unknown }) => boolean, art: string): boolean => {
      if (abschnitt === undefined) return true;
      if (!Array.isArray(abschnitt)) return false;
      for (const e of abschnitt as (Eintrag & { wort?: unknown })[]) {
        if (typeof e?.name !== "string") return false;
        if (!mitLandFrei && typeof e.landFrei === "string" && e.landFrei.trim()) continue;
        if (e.name.trim().length >= MIN_LAENGE) eintraege.push({ name: e.name, teil: teil(e), art: typeof e.art === "string" && e.art.trim() ? e.art.trim() : art });
      }
      return true;
    };
    if (!lies(r.ersetzen, () => true, "ersetzen") || !lies(r.entscheiden, () => false, "entscheiden")
      || !lies(r.veroeffentlichungEntscheide?.umsetzen?.entfernen, (e) => e.wort !== true, "entfernen")) return { stand: "kaputt" };
    if (!eintraege.length) return { stand: "kaputt" };
    const alle = [...eintraege].sort((a, b) => b.name.length - a.name.length);
    return { stand: "da", woerter: alle.length, muster: new RegExp(alle.map((e) => eintragMuster(e.name, e.teil)).join("|"), "giu"), eintraege: alle };
  } catch {
    return { stand: "kaputt" };
  }
}

export const maskiere = (text: string, muster: RegExp | null): string => muster ? text.replace(muster, MASKE) : text;

type Schalter = { stand: "keiner" } | { stand: "an"; bis: string; warum: string } | { stand: "falsch"; warum: string };

/** Der Ausweg, wenn die Prüfung selbst falsch liegt: eine Datei neben der Liste, mit Grund und Ende, höchstens 24 Stunden nach dem Schreiben der Datei. Die Grenze gilt ab
 *  dem Schreiben und nicht ab dem Lesen: sonst schläft ein falsches Jahr und schaltet die Prüfung später ab, ohne dass jemand gefragt hat. Eine falsche Datei sagt es. */
export function liesSchalter(dir: string, jetzt: number): Schalter {
  const pfad = join(dir, SCHALTER);
  let geschrieben: number, roh: { bis?: unknown; warum?: unknown } | null;
  try {
    geschrieben = statSync(pfad).mtimeMs;
    roh = JSON.parse(readFileSync(pfad, "utf8")) as typeof roh;
  } catch (e) {
    return (e as { code?: string }).code === "ENOENT" ? { stand: "keiner" } : { stand: "falsch", warum: "it can't be read as JSON" };
  }
  const bis = typeof roh?.bis === "string" ? Date.parse(roh.bis) : NaN;
  if (!Number.isFinite(bis)) return { stand: "falsch", warum: "`bis` is no date" };
  if (typeof roh?.warum !== "string" || roh.warum.trim().length < 10) return { stand: "falsch", warum: "`warum` needs at least 10 characters" };
  // eine Zeit der Datei in der Zukunft (touch -t) schöbe die 24 Stunden beliebig weit hinaus; eine Minute Spiel für Uhr und Dateisystem
  if (geschrieben - jetzt > 60_000) return { stand: "falsch", warum: "the file's time lies in the future, so nobody can tell when it was written" };
  if (bis - geschrieben > SCHALTER_MAX_MS) return { stand: "falsch", warum: "`bis` lies more than 24 h after the file was written" };
  if (bis <= jetzt) return { stand: "falsch", warum: "`bis` has passed" };
  // die Zeit neu geschrieben: `bis` geht in Antwort und Log, und Date.parse nimmt auch Text in Klammern
  return { stand: "an", bis: new Date(bis).toISOString(), warum: roh.warum.trim() };
}

export interface Fund { readonly art: "wort" | "zitat"; readonly ort: string }
interface Treffer extends Fund { readonly schluessel: string }

class Zaehler {
  private readonly netto = new Map<string, number>();
  private readonly orte: Treffer[] = [];
  zaehle(art: Fund["art"], schluessel: string, wie: 1 | -1, ort?: string): void {
    const k = `${art}\0${schluessel}`;
    this.netto.set(k, (this.netto.get(k) ?? 0) + wie);
    if (wie === 1 && ort) this.orte.push({ art, schluessel: k, ort });
  }
  /** Die Orte der Wörter und Zitate, deren Zahl über das ganze Land steigt. */
  funde(): Fund[] {
    return this.orte.filter((t) => (this.netto.get(t.schluessel) ?? 0) > 0).map(({ art, ort }) => ({ art, ort }));
  }
}

const schluessel = (m: string): string => m.toLowerCase().replace(/\s+/g, " ");

// ein Steuerzeichen außer Tab, Seitenvorschub und Wagenrücklauf; U+FFFD ist ein Byte, das kein UTF-8 ist
const STEUER = /[\x00-\x08\x0b\x0e-\x1f\x7f]/;
const FREMD = /\ufffd/g;
const istBinaer = (zeile: string): boolean => STEUER.test(zeile) || (zeile.match(FREMD)?.length ?? 0) * 8 > zeile.length;
const LAUF = new RegExp(`[^\\x00-\\x08\\x0a-\\x0b\\x0d-\\x1f\\x7f\\ufffd]{${MIN_LAUF},}`, "g");
/** Die Läufe, in denen ein Treffer einer binären Zeile zählt, als [Anfang, Ende). */
const laeufe = (zeile: string): [number, number][] => [...zeile.matchAll(LAUF)].map((l) => [l.index, l.index + l[0].length]);

function zeileZaehlen(z: Zaehler, zeile: string, wie: 1 | -1, pfad: string, nr: number, muster: RegExp | null): void {
  const sichtbar = maskiere(pfad, muster);
  if (muster) {
    const lauf = istBinaer(zeile) ? laeufe(zeile) : null;
    for (const m of zeile.matchAll(muster)) {
      if (lauf && !lauf.some(([a, e]) => a <= m.index && m.index + m[0].length <= e)) continue;
      z.zaehle("wort", schluessel(m[0]), wie, `${sichtbar}:${nr}:${m.index + 1}`);
    }
  }
  if (istPositiv(pfad)) for (const m of zeile.matchAll(ZITAT))
    z.zaehle("zitat", schluessel(m[0]), wie, `${sichtbar}:${nr}:${m.index + 1}`);
}

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, "\"": 34, "\\": 92 };
/** Git setzt einen Pfad mit Tab, Zeilenende oder Anführungszeichen in C-Schreibweise. Roh würde die Maske ihn nicht erkennen, und das Wort ginge hinaus. */
function cPfad(roh: string): string {
  const bytes: number[] = [];
  const quelle = Buffer.from(roh, "utf8");
  for (let i = 0; i < quelle.length; i++) {
    if (quelle[i] !== 92 || i + 1 >= quelle.length) { bytes.push(quelle[i]!); continue; }
    const c = String.fromCharCode(quelle[i + 1]!);
    if (/[0-3]/.test(c) && i + 3 < quelle.length) { bytes.push(parseInt(quelle.subarray(i + 1, i + 4).toString("latin1"), 8)); i += 3; continue; }
    bytes.push(ESCAPES[c] ?? quelle[i + 1]!);
    i++;
  }
  return Buffer.from(bytes).toString("utf8");
}
const pfadAus = (zeile: string): string => {
  const roh = zeile.slice(4).replace(/\t$/, "");
  const p = roh.startsWith("\"") && roh.endsWith("\"") ? cPfad(roh.slice(1, -1)) : roh;
  return p === "/dev/null" ? "" : p.slice(2);
};

/** Liest einen Patch mit `--unified=0`: die Köpfe zählen die Zeilen eines Hunks ab, damit eine Inhaltszeile „++ x“ nie als Kopf gilt. */
function patchZaehlen(z: Zaehler, patch: string, muster: RegExp | null): void {
  let alt = "", neu = "", minus = 0, plus = 0, zeileNeu = 0, zeileAlt = 0;
  for (const zeile of patch.split("\n")) {
    if (minus > 0 && zeile.startsWith("-")) { zeileZaehlen(z, zeile.slice(1), -1, alt, zeileAlt++, muster); minus--; continue; }
    if (plus > 0 && zeile.startsWith("+")) { zeileZaehlen(z, zeile.slice(1), 1, neu, zeileNeu++, muster); plus--; continue; }
    if (zeile.startsWith("--- ")) { alt = pfadAus(zeile); continue; }
    if (zeile.startsWith("+++ ")) { neu = pfadAus(zeile); continue; }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(zeile);
    if (hunk) { zeileAlt = Number(hunk[1]); minus = hunk[2] === undefined ? 1 : Number(hunk[2]); zeileNeu = Number(hunk[3]); plus = hunk[4] === undefined ? 1 : Number(hunk[4]); }
  }
}

/** Ein neuer Dateiname, der das Wort trägt, bringt es ebenso auf main; ein gelöschter nimmt es weg. Umbenennen ist beides und zählt netto nichts. */
function pfadeZaehlen(z: Zaehler, nameStatus: string, muster: RegExp | null): void {
  if (!muster) return;
  const teile = nameStatus.split("\0");
  for (let i = 0; i + 1 < teile.length; i += 2) {
    const status = teile[i]!.trim(), pfad = teile[i + 1]!;
    if (status !== "A" && status !== "D") continue;
    for (const m of pfad.matchAll(muster))
      z.zaehle("wort", schluessel(m[0]), status === "A" ? 1 : -1, `${maskiere(pfad, muster)} (file name)`);
  }
}

// Ein Commit-Text hat keine alte Zeile: was hier steht, ist immer neu. Das Format trennt mit NUL, das in keinem Commit-Text stehen kann.
function nachrichtenFunde(log: string, muster: RegExp | null): Fund[] {
  if (!muster) return [];
  const out: Fund[] = [];
  const teile = log.split("\0");
  for (let i = 0; i + 1 < teile.length; i += 2) {
    const sha = teile[i]!.trim().slice(0, 12);
    teile[i + 1]!.split("\n").forEach((zeile, n) => {
      for (const m of zeile.matchAll(muster)) out.push({ art: "wort", ort: `commit ${sha} message, line ${n + 1}:${m.index + 1}` });
    });
  }
  return out;
}

/** Alles, was der Schritt von `von` nach `nach` auf main brächte. `nachrichten`: auch die Commit-Texte dieses Bereichs. */
export async function pruefeBereich(lesen: GitLesen, repo: string, von: string, nach: string, muster: RegExp | null, nachrichten: boolean): Promise<Fund[] | { fehler: string }> {
  const form = ["-c", "core.quotePath=false", "diff", "--no-renames", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
  const [patch, namen, log] = await Promise.all([
    lesen(repo, ...form, "--unified=0", "--text", von, nach),
    lesen(repo, ...form, "--name-status", "-z", von, nach),
    nachrichten ? lesen(repo, "log", "--format=%H%x00%B%x00", `${von}..${nach}`) : Promise.resolve({ out: "", code: 0 }),
  ]);
  if (patch.code !== 0 || namen.code !== 0 || log.code !== 0) return { fehler: "git could not read the change" };
  const z = new Zaehler();
  patchZaehlen(z, patch.out, muster);
  pfadeZaehlen(z, namen.out, muster);
  return [...z.funde(), ...nachrichtenFunde(log.out, muster)];
}

const AUSWEG = "If the check itself is wrong: docs/packs/running-fleet.md, Landing.";
/** Die Abweisung: zuerst der Ausweg und was gefunden wurde, dann die Orte, damit ein gekürztes Urteil beides noch sagt. Sie nennt kein Wort und kein Zitat. `vorweg`: ein falscher Schalter. */
export function abweisung(funde: readonly Fund[], vorweg = ""): string {
  const woerter = funde.filter((f) => f.art === "wort"), zitate = funde.filter((f) => f.art === "zitat");
  const orte = (l: readonly Fund[]): string => {
    const gezeigt = l.slice(0, MAX_ORTE).map((f) => f.ort).join(", ");
    return l.length > MAX_ORTE ? `${gezeigt} and ${l.length - MAX_ORTE} more` : gezeigt;
  };
  return [
    `land check, nothing moved: ${woerter.length} word and ${zitate.length} quotation places.`,
    ...(vorweg ? [vorweg] : []),
    AUSWEG,
    ...(woerter.length ? [`This brings a word from this machine's names list onto main at ${orte(woerter)} (file:line:column; the word is never named). Take it out there.`] : []),
    ...(zitate.length ? [`This adds a dated owner quotation to a file that gets published at ${orte(zitate)}. Say the rule without the date and his words; they may stand in docs/neuaufbau/ and the other folders off the publication's list.`] : []),
  ].join(" ");
}

export const KEINE_LISTE = `land check: this machine has no ${LISTE}, so nothing is checked here; lands go on as before`;
export const NICHT_LESBAR = `land check, nothing moved: ${LISTE} could not be read or protects no word, so nobody knows what it should protect. Repair the file, or if that can't wait: docs/packs/running-fleet.md, Landing.`;

export const REPO_UNKLAR = "land check, nothing moved: git could not tell which repository this is. Try again; if it stays: docs/packs/running-fleet.md, Landing.";

export interface RepoLesen {
  /** Die Wurzel des Checkouts; darf werfen. */
  wurzel(dir: string): Promise<string | null>;
  /** Der gemeinsame Git-Ordner dieser Wurzel, oder null. */
  gemeinsam(wurzel: string): Promise<string | null>;
}
/** Ob ein Land in Fleets eigenem Repo steht. Nur eine lesbare Wurzel mit einem anderen gemeinsamen Ordner heißt „nicht Fleet“: ein Fehler von git
 *  (getötet nach 30 s, ein Spawn-Fehler) schaltete die Prüfung sonst still ab, und was dann durchgeht, holt niemand zurück. */
export async function istFleet(repo: string, l: RepoLesen, fleetGemeinsam: string): Promise<boolean | "unklar"> {
  const wurzel = await l.wurzel(repo).catch(() => null);
  if (!wurzel) return "unklar";
  const gemeinsam = await l.gemeinsam(wurzel).catch(() => null);
  return gemeinsam === null ? "unklar" : gemeinsam === fleetGemeinsam;
}

export interface LandPruefungDeps {
  lesen: GitLesen;
  /** Ob das Repo Fleets ist (istFleet); fehlt es, gilt die Prüfung. */
  gilt?(repo: string): Promise<boolean | "unklar">;
  dir: string;
  now(): number;
  /** Eine Zeile im Audit-Log und im Server-Log. Sie trägt nie ein Wort. */
  sage(art: "land_pruefung_rot" | "land_pruefung_aus" | "land_pruefung_keine_liste", detail: string): void;
}
export interface Urteil {
  /** Die Abweisung, oder null: das Land geht weiter. */
  readonly stop: string | null;
  /** Was das Land dem sagt, der landet, ohne es aufzuhalten. */
  readonly hinweis: string | null;
}
// ein Mal je Server-Leben: ein fremder Klon soll es wissen, nicht bei jedem Land wieder hören
let keineListeGesagt = false;
export const vergissGesagt = (): void => { keineListeGesagt = false; };

export async function landPruefung(d: LandPruefungDeps, repo: string, von: string, nach: string, nachrichten: boolean): Promise<Urteil> {
  const gilt = d.gilt ? await d.gilt(repo) : true;
  if (gilt === false) return { stop: null, hinweis: null };
  const liste = liesListe(d.dir);
  if (liste.stand === "keine") {
    if (keineListeGesagt) return { stop: null, hinweis: null };
    keineListeGesagt = true;
    d.sage("land_pruefung_keine_liste", KEINE_LISTE);
    return { stop: null, hinweis: KEINE_LISTE };
  }
  const muster = liste.stand === "da" ? liste.muster : null;
  const schalter = liesSchalter(d.dir, d.now());
  if (schalter.stand === "an") {
    const hinweis = `land check is off until ${schalter.bis}: ${muster ? maskiere(schalter.warum, muster) : `the reason is in ${SCHALTER}`}`;
    d.sage("land_pruefung_aus", `${nach.slice(0, 12)} ${hinweis}`);
    return { stop: null, hinweis };
  }
  const falsch = schalter.stand === "falsch" ? `${SCHALTER} is not in force: ${schalter.warum}.` : "";
  if (liste.stand === "kaputt") return { stop: [NICHT_LESBAR, falsch].filter(Boolean).join(" "), hinweis: null };
  // nach der Liste und dem Schalter: ohne Liste schützt hier nichts, und unter dem Schalter ist er der Ausweg, den die Abweisung nennt
  if (gilt === "unklar") return { stop: [REPO_UNKLAR, falsch].filter(Boolean).join(" "), hinweis: null };
  const funde = await pruefeBereich(d.lesen, repo, von, nach, muster, nachrichten);
  if ("fehler" in funde) return { stop: `land check, nothing moved: ${funde.fehler}. Try again; if it stays: docs/packs/running-fleet.md, Landing.`, hinweis: null };
  if (!funde.length) return { stop: null, hinweis: falsch || null };
  d.sage("land_pruefung_rot", `${nach.slice(0, 12)} ${funde.filter((f) => f.art === "wort").length} word and ${funde.filter((f) => f.art === "zitat").length} quotation places`);
  return { stop: abweisung(funde, falsch), hinweis: null };
}
