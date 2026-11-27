// PRÜF-GEDÄCHTNIS (Owner 29.10.: „[Zitat entfernt]“).
//
// Ein SIEGEL sagt: auf dem Baum T liefen diese Units, grün oder rot, auf dieser Maschine, in diesem Lauf. Es hängt als Git-Note am
// BAUM-Objekt (nicht am Commit): ein Squash-Land macht einen neuen Commit mit demselben Baum, und der Baum ist, was die Suite sieht.
//   · Wo es steht: refs/notes/fleet/seal/<maschine>. Jede Maschine schreibt nur ihren eigenen Ref, darum gibt es keinen Merge-Konflikt.
//     Was vom Hub kommt, landet unter refs/notes/fleet/seal-hub/<maschine>, nie über einen eigenen Ref: ein Abruf überschreibt nichts.
//   · Wie es reist: der Schreiber schiebt seinen Ref zum Hub (pushSiegel), die andere Seite holt ihn (holeSiegel) — fleet-sync.sh holt ihn
//     ebenfalls. Ohne Hub bleibt das Siegel lokal; das ist kein Fehler.
//   · Was es deckt: nur seine eigenen Units (deckung). Ein Siegel mit Baum T deckt nichts für Baum T'. Für jede Unit entscheidet das
//     NEUESTE Siegel, das sie nennt: ist es rot, ist die Unit ungedeckt (ein Rot wird neu gelaufen, es zählt nie als „schon geprüft“).
//   · Was NICHT reist: ein Urteil (Adjudikation) — es steht in keiner Siegel-Zeile, und ein Feld, das ein Siegel nicht kennt, wird beim
//     Lesen verworfen. Plattform und bun-Version stehen im Siegel und werden angezeigt. Ungebunden ist der Standard: nur eine ausdrücklich markierte Unit
//     (e2e/ctx.ts#ShardUnit.plattformGebunden, heute keine) verlangt ein Siegel der Plattform des Fragenden (deckung).
//   · Wessen Check zählt (Owner 30.10.): auf einem Server MIT Audit-Befehl deckt ein FREMDES Check-Siegel (Ref einer anderen Maschine, tiefe "check") nie eine
//     Unit für Abrechnung, audit-tip und Deploy-Tor — nur ein fremdes Audit-Siegel und eigene Siegel jeder Tiefe tun es; ein Server OHNE Audit-Befehl nimmt fremde Siegel jeder
//     Tiefe (deckung/opts.ohneFremdeChecks). Ohne diese Regel hielt der Check des WH den Mac für „schon auditiert“, und der WH wartete ewig auf ein Siegel des Macs.
//   · VERTRAUEN: ein Siegel kann schreiben, wer auf den Hub pushen kann; das Deploy-Tor glaubt ihm so, wie es heute dem Helfer glaubt,
//     und jedes Siegel nennt seinen Lauf (Maschine + Run-Ordner), damit „grün“ nachprüfbar bleibt.
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

export const SIEGEL_REF = "refs/notes/fleet/seal";
export const SIEGEL_HUB_REF = "refs/notes/fleet/seal-hub";
const MACHINE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const UNIT = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TREE = /^[0-9a-f]{40}$/;
const MAX_LINES_PER_TREE = 200;

export type SiegelTiefe = "check" | "audit";
export interface Siegel {
  v: 1;
  tree: string;
  /** die Units, die dieser Lauf wirklich lief (e2e/ctx.ts#SHARD_UNITS) */
  units: string[];
  tiefe: SiegelTiefe;
  ergebnis: "green" | "red";
  /** wer es ausgeführt hat — der Name, der im Anzeigetext steht */
  maschine: string;
  plattform: { os: string; arch: string; bun: string };
  /** der Lauf, damit „grün“ nachprüfbar bleibt: Run-Ordner (Basisname) oder Job */
  lauf: string;
  at: number;
  /** nur beim Lesen gesetzt (leseSiegel): der Ref einer ANDEREN Maschine hat es geschrieben. Steht in keiner Note. */
  fremd?: true;
}
/** eine Quelle der zusammengesetzten Deckung: wer welche Units wann lief */
export interface SiegelQuelle {
  maschine: string; lauf: string; tiefe: SiegelTiefe; units: string[]; at: number;
  plattform: { os: string; arch: string; bun: string };
}
export interface Deckung {
  /** geforderte Units, die ein grünes Siegel deckt */
  gedeckt: string[];
  /** geforderte Units ohne Deckung: genau das muss noch laufen */
  luecke: string[];
  quellen: SiegelQuelle[];
}

/** Der Name dieser Maschine im Siegel: FLEET_MACHINE (lokale Bindung), sonst der Hostname. */
export function maschinenName(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.FLEET_MACHINE ?? "").trim() || hostname().split(".")[0] || "maschine";
  const clean = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return MACHINE.test(clean) ? clean : "maschine";
}
export const plattformHier = (): Siegel["plattform"] => ({ os: process.platform, arch: process.arch, bun: Bun.version });

// DIE TABELLE: dieses Modul importiert nichts aus e2e/ — die Fixture- und Scratch-Server der e2e-Suite kopieren server/ ohne e2e/, und ein Import von
// "../e2e/ctx" ließ sie beim Start sterben (Check 30.10., Run 1030020630-eece66ec). Es liest den Quelltext von e2e/ctx.ts beim Laden selbst; fehlt die Datei oder
// ist sie nicht lesbar, ist die Tabelle null: dann gibt es keine geschuldeten Units, keine Deckung und kein Ja am Deploy-Tor (fail closed), und der Server läuft sonst weiter.
// `mutant`: die Unit steht nur in einem Modus in der Tabelle (Mutanten-Scheiben, nachts; `auditOnly`, die Unit-Tests im vollen Audit) und ist nie geschuldet
interface Einheit { unit: string; mutant: boolean; gebunden: boolean }
/** Die Einträge von SHARD_UNITS aus dem Quelltext einer Tabelle; null, wenn der Block fehlt oder leer ist. */
export function tabelleAusQuelltext(text: string): Einheit[] | null {
  const start = text.indexOf("export const SHARD_UNITS");
  if (start < 0) return null;
  const open = text.indexOf("= [", start);
  const end = open < 0 ? -1 : text.indexOf("\n];", open);
  if (open < 0 || end < 0) return null;
  const found = [...text.slice(open, end).matchAll(/\{\s*unit:\s*"([a-z0-9-]+)"([^}]*)\}/g)]
    .map((m): Einheit => ({ unit: m[1]!, mutant: /mutantsOf:|auditOnly:\s*true/.test(m[2]!), gebunden: /plattformGebunden:\s*true/.test(m[2]!) }));
  return found.length ? found : null;
}
/** Die Unit-Namen (mit „!“ für plattformGebunden), sortiert, aus dem Quelltext einer Tabelle; null, wenn sie nicht lesbar ist. */
export function einheitenAusQuelltext(text: string): string[] | null {
  return tabelleAusQuelltext(text)?.map((e) => e.unit + (e.gebunden ? "!" : "")).sort() ?? null;
}
const LAUFENDE_TABELLE: Einheit[] | null = (() => {
  try { return tabelleAusQuelltext(readFileSync(join(import.meta.dir, "..", "e2e", "ctx.ts"), "utf8")); } catch { return null; }
})();

/** Die Units einer Suite ohne Mutanten-Scheiben, ohne die geskippten (die Tabelle eines Laufs, e2e/ctx.ts#unitsOfRun). Ohne lesbare Tabelle: keine. */
export const geforderteUnits = (skip: readonly string[] = []): string[] =>
  (LAUFENDE_TABELLE ?? []).filter((u) => !u.mutant && !skip.includes(u.unit)).map((u) => u.unit);

/** Eine Zeile aus einer Note, streng gelesen. Unbekannte Felder (etwa ein Urteil) fallen weg; Unlesbares ist null. Ohne `tiefe` (alt) gilt das Siegel als Check, die vorsichtigere Art. */
export function siegelAusZeile(line: string): Siegel | null {
  let raw: unknown;
  try { raw = JSON.parse(line); } catch { return null; }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const p = r.plattform as Record<string, unknown> | undefined;
  if (r.v !== 1 || typeof r.tree !== "string" || !TREE.test(r.tree)
    || !Array.isArray(r.units) || r.units.length > 200 || !r.units.every((u) => typeof u === "string" && UNIT.test(u))
    || (r.tiefe !== undefined && r.tiefe !== "check" && r.tiefe !== "audit") || (r.ergebnis !== "green" && r.ergebnis !== "red")
    || typeof r.maschine !== "string" || !MACHINE.test(r.maschine)
    || !p || typeof p.os !== "string" || typeof p.arch !== "string" || typeof p.bun !== "string"
    || typeof r.lauf !== "string" || !r.lauf || r.lauf.length > 200
    || typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
  return { v: 1, tree: r.tree, units: [...new Set(r.units as string[])], tiefe: r.tiefe ?? "check", ergebnis: r.ergebnis, maschine: r.maschine,
    plattform: { os: p.os.slice(0, 20), arch: p.arch.slice(0, 20), bun: p.bun.slice(0, 20) }, lauf: r.lauf, at: r.at };
}

/** `plattform`: die des Fragenden (Standard: diese Maschine); `gebunden`: ob eine Unit plattformgebunden ist (Standard: die Markierung in ShardUnit). */
export interface PlattformRegel { plattform?: string; gebunden?: (unit: string) => boolean;
  /** ein Server MIT Audit-Befehl: ein grünes Check-Siegel einer anderen Maschine (`fremd`) deckt nichts, sein eigenes Audit bleibt geschuldet */
  ohneFremdeChecks?: boolean }
const istPlattformGebunden = (unit: string): boolean => LAUFENDE_TABELLE?.some((u) => u.unit === unit && u.gebunden) === true;

/**
 * Was die Siegel zu den geforderten Units decken. Nur ein grünes Siegel deckt; für jede Unit gilt das NEUESTE Siegel, das sie nennt
 * (ist es rot, bleibt sie in der Lücke). Mit `ohneFremdeChecks` zählt ein grünes Check-Siegel einer anderen Maschine nicht. Die Quellen sind die Siegel, die wirklich etwas beitragen, je mit ihrem Beitrag.
 */
export function deckung(siegel: readonly Siegel[], gefordert: readonly string[], opts: PlattformRegel = {}): Deckung {
  const hier = opts.plattform ?? plattformHier().os;
  const gebunden = opts.gebunden ?? istPlattformGebunden;
  const zaehlt = (s: Siegel): boolean => !(opts.ohneFremdeChecks && s.fremd && s.tiefe === "check" && s.ergebnis === "green");
  const neuesteZuerst = siegel.filter(zaehlt).sort((a, b) => b.at - a.at);
  const gedeckt: string[] = [];
  const luecke: string[] = [];
  const beitrag = new Map<Siegel, string[]>();
  for (const unit of gefordert) {
    // DIE PLATTFORM-REGEL: ungebunden ist der Standard, ein Siegel jeder Plattform deckt die Unit. Nur eine ausdrücklich gebundene Unit
    // (ShardUnit.plattformGebunden) zählt allein das Siegel der Plattform des Fragenden; ein Siegel der anderen deckt sie nicht, und der Fragende fährt sie.
    const passt = (s: Siegel): boolean => !gebunden(unit) || s.plattform.os === hier;
    const massgeblich = neuesteZuerst.find((s) => s.units.includes(unit) && passt(s));
    if (massgeblich && massgeblich.ergebnis === "green") {
      gedeckt.push(unit);
      beitrag.set(massgeblich, [...(beitrag.get(massgeblich) ?? []), unit]);
    } else luecke.push(unit);
  }
  const quellen = [...beitrag].map(([s, units]): SiegelQuelle => ({
    maschine: s.maschine, lauf: s.lauf, tiefe: s.tiefe, units, at: s.at, plattform: s.plattform })).sort((a, b) => a.at - b.at);
  return { gedeckt, luecke, quellen };
}

/** „geprüft am <Rechner>, <Tiefe>“ — der Satz für die zweite Fleet und das Deploy-Tor. */
export function geprueftAm(quellen: readonly SiegelQuelle[]): string {
  if (!quellen.length) return "";
  const tiefe = (t: SiegelTiefe): string => t === "audit" ? "voller Audit" : "Merge-Check";
  return "geprüft am " + quellen.map((q) => `${q.maschine}, ${tiefe(q.tiefe)} (${q.units.length} Units, ${q.lauf})`).join(" + ");
}

// ---- Git: Notes am Baum-Objekt ------------------------------------------------------------------------------------------------------

type Out = { code: number; out: string; err: string };
async function git(repo: string, args: string[], timeoutMs = 20_000): Promise<Out> {
  try {
    const p = Bun.spawn(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    const timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, timeoutMs);
    try {
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
      return { code: await p.exited, out: out.trim(), err: err.trim() };
    } finally { clearTimeout(timer); }
  } catch (e) { return { code: 1, out: "", err: e instanceof Error ? e.message : String(e) }; }
}

/** Der Baum eines Commits, oder null. */
export async function baumVon(repo: string, sha: string): Promise<string | null> {
  const r = await git(repo, ["rev-parse", "--verify", "--quiet", `${sha}^{tree}`]);
  return r.code === 0 && TREE.test(r.out) ? r.out : null;
}

// Schreiben nacheinander: zwei `notes append` auf denselben Ref gleichzeitig scheitern an git's Ref-Sperre.
let schreibKette: Promise<unknown> = Promise.resolve();

/** Hängt das Siegel an die Note seines Baums im Ref dieser Maschine. Gibt false zurück, wenn git es nicht nahm. */
export function schreibeSiegel(repo: string, s: Siegel, schreiber: string = maschinenName()): Promise<boolean> {
  const next = schreibKette.then(async () => {
    if (!MACHINE.test(schreiber) || !siegelAusZeile(JSON.stringify(s))) return false;
    const r = await git(repo, ["-c", "user.name=fleet", "-c", "user.email=fleet@localhost", "notes", `--ref=${SIEGEL_REF}/${schreiber}`,
      "append", "-m", JSON.stringify(s), s.tree]);
    return r.code === 0;
  });
  schreibKette = next.catch(() => false);
  return next;
}

/**
 * Alle Siegel zu einem Baum aus beiden Namensräumen (eigene Refs und die vom Hub geholten), ohne Doppelte.
 * `fremdFuer`: nur Siegel, die ein ANDERER Schreiber in den Hub gelegt hat — der Ref, nicht das Feld `maschine`, sagt, wessen Fleet es schrieb
 * (der Helfer, der einen Audit der einen Fleet fuhr, trägt den Namen der anderen). Der Hub-Abruf des eigenen Refs zählt nicht.
 * `nurEigene`: nur die Refs dieser Maschine, keine vom Hub geholten (ein Hub, der gerade nicht antwortet, ist kein Zeuge).
 * Jedes Siegel aus dem Ref einer anderen Maschine als `ich` (Standard: diese) trägt `fremd`.
 */
export async function leseSiegel(repo: string, tree: string, opts: { fremdFuer?: string; nurEigene?: true; ich?: string } = {}): Promise<Siegel[]> {
  if (!TREE.test(tree)) return [];
  const refs = await git(repo, ["for-each-ref", "--format=%(refname)", ...(opts.fremdFuer ? [`${SIEGEL_HUB_REF}/`] : opts.nurEigene ? [`${SIEGEL_REF}/`] : [`${SIEGEL_REF}/`, `${SIEGEL_HUB_REF}/`])]);
  if (refs.code !== 0 || !refs.out) return [];
  const seen = new Set<string>();
  const found: Siegel[] = [];
  const ich = opts.ich ?? maschinenName();
  for (const ref of refs.out.split("\n")) {
    const schreiber = ref.slice(ref.lastIndexOf("/") + 1);
    if (opts.fremdFuer && schreiber === opts.fremdFuer) continue;
    const note = await git(repo, ["notes", `--ref=${ref}`, "show", tree]);
    if (note.code !== 0) continue;
    for (const line of note.out.split("\n").slice(0, MAX_LINES_PER_TREE)) {
      const s = line.trim() ? siegelAusZeile(line.trim()) : null;
      if (!s || s.tree !== tree) continue;
      const key = `${s.maschine}\0${s.lauf}\0${s.tiefe}\0${s.ergebnis}\0${s.at}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(schreiber === ich ? s : { ...s, fremd: true });
    }
  }
  return found;
}

/** Schiebt den eigenen Ref zum Hub (nur Fast-Forward, nur der eigene Ref). Best effort: ohne Remote bleibt es lokal; ein gescheiterter Push wird gemeldet. */
export async function pushSiegel(repo: string, remote: string, schreiber: string = maschinenName()): Promise<boolean> {
  if (!remote) return false;
  const ref = `${SIEGEL_REF}/${schreiber}`;
  if ((await git(repo, ["rev-parse", "--verify", "--quiet", ref])).code !== 0) return false;
  const r = await git(repo, ["push", "--quiet", remote, `${ref}:${ref}`], 30_000);
  // A push the hub refuses or that fails is REPORTED, never swallowed: the other fleet only learns of this seal through it
  if (r.code !== 0) console.error(`pruef-siegel: push of ${ref} to ${remote} failed (exit ${r.code}): ${(r.err || r.out || "no answer").slice(0, 200)}`);
  return r.code === 0;
}

let zuletztGeholt = 0;
/** Holt die Siegel der anderen Maschinen vom Hub in den Hub-Namensraum. Höchstens einmal je `mindestensMs`. */
export async function holeSiegel(repo: string, remote: string, mindestensMs = 30_000): Promise<boolean> {
  if (!remote) return false;
  const now = Date.now();
  if (now - zuletztGeholt < mindestensMs) return true;
  zuletztGeholt = now;
  return (await git(repo, ["fetch", "--quiet", remote, `+${SIEGEL_REF}/*:${SIEGEL_HUB_REF}/*`], 30_000)).code === 0;
}
/** Nur für Tests: die Abrufsperre zurücksetzen. */
export const vergesseAbruf = (): void => { zuletztGeholt = 0; };

// DIE TABELLE, GEGEN DIE GEFRAGT WIRD: die geschuldeten Units kommen aus e2e/ctx.ts des LAUFENDEN Servers, nicht aus dem Zielbaum. Ein Baum, der eine neue
// Unit einführt, gälte sonst als gedeckt, weil der Server sie nicht kennt (fail-open). Darum vergleicht tabelleStimmt die MENGE DER UNIT-NAMEN samt
// plattformGebunden aus dem Quelltext von e2e/ctx.ts im Zielbaum mit der Tabelle, die dieser Prozess geladen hat: fehlt eine Unit, ist eine neu, oder ist die
// Plattform-Marke eine andere, deckt kein Siegel und es läuft die volle Prüfung. Eine geänderte Gewichtung (seconds), Kommentare und Leerraum ändern nichts —
// sonst schlösse jede solche Änderung das Tor (20 Commits in 30 Tagen). Ist die Tabelle des Zielbaums nicht lesbar, bleibt es zu. Ein Baum ohne
// e2e/ctx.ts ist keiner von Fleet (ein fremdes Repo): über den sagt die Tabelle nichts.
const LAUFENDE_EINHEITEN: string[] | null = LAUFENDE_TABELLE ? LAUFENDE_TABELLE.map((u) => u.unit + (u.gebunden ? "!" : "")).sort() : null;
export async function tabelleStimmt(repo: string, tree: string): Promise<boolean> {
  // ls-tree: Exit 0 und LEERE Ausgabe heißt „der Pfad fehlt im Baum“ (kein Fleet-Baum, ein Ja); jeder Fehler und jede Zeitüberschreitung ist ein Nein
  const r = await git(repo, ["ls-tree", tree, "--", "e2e/ctx.ts"]);
  if (r.code !== 0) return false;
  if (!r.out) return true;
  const blob = await git(repo, ["cat-file", "blob", r.out.split(/\s+/)[2] ?? ""]);
  if (blob.code !== 0) return false;
  const ziel = einheitenAusQuelltext(blob.out);
  return ziel !== null && LAUFENDE_EINHEITEN !== null && ziel.length === LAUFENDE_EINHEITEN.length && ziel.every((n, i) => n === LAUFENDE_EINHEITEN[i]);
}

/**
 * Der Plan eines Audits für einen Stand: was schon gedeckt ist und was noch läuft. `gefordert` sind die Units, die dieser Lauf schulden
 * würde. Ohne lesbaren Baum ist alles Lücke — nicht lesbar heißt ungeprüft. Der Plan ist die Frage eines Servers MIT Audit-Befehl: ein fremdes
 * Check-Siegel deckt darin nichts (deckung/ohneFremdeChecks).
 */
export async function planFuer(repo: string, sha: string, gefordert: readonly string[], opts: { nurEigene?: true } = {}): Promise<Deckung & { tree: string | null }> {
  const tree = await baumVon(repo, sha);
  if (!tree) return { tree: null, gedeckt: [], luecke: [...gefordert], quellen: [] };
  if (!(await tabelleStimmt(repo, tree))) return { tree, gedeckt: [], luecke: [...gefordert], quellen: [] };
  return { tree, ...deckung(await leseSiegel(repo, tree, opts.nurEigene ? { nurEigene: true } : {}), gefordert, { ohneFremdeChecks: true }) };
}
