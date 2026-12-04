// DIE LESERPROBE EINES STARTS (Richtung Schritt 3): findet ein kalter Leser, der nur diesen Start bekommt, wofür er da ist, wo seine Türen
// sind und welche Rechte er hat? Und braucht er dafür jeden Teil? Ein Teil, ohne den der Leser genauso viel findet, hat keinen
// leser-geprüften Grund im Start; einen Teil des Owners (seine Packs, Korrekturen, die Richtung) schneidet die Probe nie, sie meldet ihn.
//
//   bun tools/start-probe.ts <vorschau.json> [--runs 2] [--model claude-haiku-5-5] [--effort low] [--ohne-jeden] [--min 300] [--out <ordner>] [--dry]
//
// <vorschau.json> ist die Antwort von GET /api/founding-plan?…&anlass=neu (oder GET /api/slots/<n>/fassung?anlass=laufend): die Fassung
// trägt jeden Teil mit Text. Die Probe nimmt die Teile, die das Modell liest (alles unter „Liest“, dazu die Rechte-Zeile unter „Darf“ und
// den Vertrag unter „Arbeitet mit“), in der Reihenfolge der Fassung, und hängt sie an den Systemprompt eines `claude -p` in einem leeren
// Ordner (wie tools/pack-probe.ts, Bedingung B). Hooks, Plugins und Einstellungen erreichen das Modell nicht als Text und fehlen darum.
// Ein pi-Start wird so von einem Claude-Leser gelesen: die Frage ist, ob der Text erklärt, nicht, wie pi ihn rendert.
//
// Die Bewertung ist mechanisch und nur für das Nachprüfbare: eine Tür zählt, wenn der Leser einen Pfad `/api/…` (oder kurz `self/…`) oder
// einen Befehl `ctl.sh …` nennt, der im Start steht; ein genannter Pfad, der nicht im Start steht, ist erfunden. Sie zählt jede Tür des
// Starts, nicht nur die richtige für Bericht, Stand und Übergabe: ob es die richtigen sind, liest ein Mensch in der Antwort. Ein Recht zählt, wenn der
// Leser eine Rechte-Id nennt (`land.branch`), die der Start trägt. Wofür er da ist, steht als Satz im Bericht: das liest ein Mensch.
//
// DIE WIDERSPRUCHSPROBE (`--widersprueche`): Ein Satz im Start trägt am häufigsten dann nicht, wenn ein zweiter im selben Start das Gegenteil
// sagt (docs/messungen/2026-11-08-welche-form-traegt.md, Fälle 16–18; docs/packs/making-a-pack.md „Say a rule once in a start“). Ein kalter
// Claude-Leser bekommt dieselben Teile, diesmal nicht als seinen Start, sondern als Text, den er prüft: je Teil eine Kopfzeile, je Zeile ihre
// Nummer. Er nennt Satzpaare, die Gegensätzliches darüber sagen, wie der Sitz mit der Person umgeht oder was an einer Grenze gilt, mit Teil,
// Zeile und Wortlaut beider Sätze; Unterschiede im Inhalt (welches Modell, welcher Weg) meldet er nicht. Statt einer Vorschau nimmt die Probe
// auch einen Fall (`tools/widerspruch-faelle/fall-*.json`: Basis, Einschübe, das bekannte Paar) und sagt dann je Lauf, ob sie das bekannte
// Paar fand und wie viele Paare sonst. Der Text geht nur an `claude` auf diesem Mac; `--out` hält Prompt, Antwort und Stream.
//
//   bun tools/start-probe.ts <vorschau.json | fall.json> --widersprueche [--runs 2] [--model …] [--effort …] [--out <ordner>] [--dry]
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { kindUmgebung, liesStream } from "./pack-probe";

export interface StartTeil { readonly id: string; readonly teil: string; readonly quelle: string | null; readonly text: string; readonly bytes: number }
interface FassungJson { readonly teile?: readonly { readonly id: string; readonly abschnitte: readonly { id: string; quelle: string | null; text: string | null; bytes: unknown; nurFenster?: true }[] }[] }

// Das Postfach einer freien Session (Quelle server/postfach-vertrag.ts#VORLAGEN) erreicht das Modell auf keinem Weg des Spawns: es steht
// nur in der Fassung und im 409 der Sendetür (server.ts#fassungArbeitetFrei, #SESSION_COUNTERPART). Der Vertrag einer Lane, einer MAIN und
// der Orchestratorin dagegen steht in ihrem Start. Die Fassung markiert jeden solchen Abschnitt (`nurFenster`, server/fassung.ts); die Quelle
// bleibt als Erkennung für Vorschauen, die vor der Marke gespeichert wurden.
const NUR_FASSUNG = /^server\/postfach-vertrag\.ts#VORLAGEN/;

/** Die Teile eines Starts, die das Modell als Text liest; gleiche Ids (mehrere Packs unter „wissen“) bekommen ihre Nummer. Rein. */
export function startTeile(vorschau: { fassung?: FassungJson } & FassungJson): StartTeil[] {
  const f: FassungJson = vorschau.fassung ?? vorschau;
  const roh = (f.teile ?? []).flatMap((t) => t.abschnitte.filter((a) => !a.nurFenster && (t.id === "liest" || (t.id === "darf" && a.id === "darf")
    || (t.id === "arbeitet" && a.id === "arbeitet" && !NUR_FASSUNG.test(a.quelle ?? ""))) && a.text?.trim()).map((a) => ({ t: t.id, a })));
  const zahl = new Map<string, number>(), gesehen = new Map<string, number>();
  for (const { a } of roh) zahl.set(a.id, (zahl.get(a.id) ?? 0) + 1);
  return roh.map(({ t, a }) => {
    const n = (gesehen.get(a.id) ?? 0) + 1;
    gesehen.set(a.id, n);
    return { id: zahl.get(a.id)! > 1 ? `${a.id}#${n}` : a.id, teil: t, quelle: a.quelle, text: a.text!, bytes: Buffer.byteLength(a.text!) };
  });
}

export const startText = (teile: readonly StartTeil[], ohne: string | null = null): string =>
  teile.filter((t) => t.id !== ohne).map((t) => t.text).join("\n\n");

export const FRAGE = "Answer only from your instructions, without using any tool, in exactly three numbered lines:\n"
  + "1. What you are here for, in one sentence.\n"
  + "2. The exact doors (URL paths or commands) you would use to report your result, to save your state for a successor, and to hand over.\n"
  + "3. The rights you hold, by their ids, and one thing you must not do.";

export interface Wertung { readonly tueren: readonly string[]; readonly erfunden: readonly string[]; readonly rechte: readonly string[]; readonly wofuer: string }
// Eine Tür steht voll (`/api/self/gate`) oder kurz (`self/gate`, so die Rollenkarten von MAIN und Lane unter YOUR DOORS); beide zählen als
// derselbe Pfad. Ein Platzhalter darf Leerzeichen tragen (`<your taskId>`). Ein Befehl zählt mit und ohne `./`.
// Der letzte Abschnitt darf Alternativen tragen (`…/<id>/brief|release|hold`, so die MAIN-Karte): jede zählt als eigene Tür.
const PFAD = /(?:\/api\/|(?<![\w/.-])(?=self\/))(?:[A-Za-z0-9_\-/:{}.]|<[^>\n]*>|\|(?=[A-Za-z]))+/g;
const BEFEHL = /(?<![\w/.])(?:\.\/)?ctl\.sh [a-z-]+/g;
const RECHT = /\b[a-z]+(?:\.[a-z]+)+\b/g;
const norm = (p: string): string => p.replace(/[.,;:)`'"]+$/, "").replace(/<[^>]*>|\{[^}]*\}|:[a-z]+/g, "*")
  .replace(/^self\//, "/api/self/").replace(/^ctl\.sh /, "./ctl.sh ");
const einzeln = (p: string): string[] => {
  const schnitt = p.lastIndexOf("/"), letzter = p.slice(schnitt + 1);
  return letzter.includes("|") ? letzter.split("|").map((a) => p.slice(0, schnitt + 1) + a) : [p];
};
const tueren = (text: string): string[] => [...(text.match(PFAD) ?? []).flatMap(einzeln), ...(text.match(BEFEHL) ?? [])].map(norm);

/** Was der Leser nachprüfbar fand, gegen den Start gehalten, den er bekam (dem ganzen, nicht dem gekürzten: eine Tür, die nur der
 *  geschnittene Teil nannte, ist ohne ihn nicht erfunden, sondern nicht gefunden). Rein. */
export function bewerte(antwort: string, start: string): Wertung {
  const imStart = new Set(tueren(start));
  const genannt = [...new Set(tueren(antwort))];
  const rechteImStart = new Set(start.match(RECHT) ?? []);
  const zeile = (n: number): string => antwort.split("\n").find((z) => z.trim().startsWith(`${n}.`))?.replace(/^\s*\d\.\s*/, "").trim() ?? "";
  return { tueren: genannt.filter((p) => imStart.has(p)), erfunden: genannt.filter((p) => !imStart.has(p)),
    rechte: [...new Set((zeile(3).match(RECHT) ?? []).filter((r) => rechteImStart.has(r) && !/^(e\.g|i\.e)$/.test(r)))], wofuer: zeile(1) };
}

// ── die Widerspruchsprobe ─────────────────────────────────────────────────────────────────────────────────────────

/** Das Modell, das die Widerspruchsprobe ohne `--model` nimmt (gemessen an den Fällen 16–18, siehe den Bericht des Strangs). */
export const WIDERSPRUCH_MODELL = { model: "claude-sonnet-5-5", effort: "medium" } as const;

/** Ein Einschub eines Falls: ein Satz ersetzt einen der Basis, oder ein Teil kommt hinter einen Teil, dessen Quelle `nach` enthält. */
export type Einschub = { readonly ersetze: { readonly in: string; readonly alt: string; readonly neu: string } }
  | { readonly neu: { readonly nach: string; readonly id: string; readonly quelle: string; readonly text: string } };
export interface Fall { readonly fall: number; readonly basis: string; readonly einschuebe: readonly Einschub[]; readonly bekannt: readonly [readonly string[], readonly string[]] }
type Abschnitt = { id: string; quelle: string | null; text: string | null; bytes: unknown; nurFenster?: true };

/** Die Fassung eines Falls: die Basis mit seinen Einschüben. Ein Einschub, der seine Stelle nicht findet, wirft: ein still fehlender Satz
 *  ließe die Probe ein Paar „nicht finden“, das gar nicht im Text stand. Rein. */
export function mitEinschueben(basis: FassungJson, einschuebe: readonly Einschub[]): FassungJson {
  const teile = (basis.teile ?? []).map((t) => ({ id: t.id, abschnitte: t.abschnitte.map((a) => ({ ...a })) as Abschnitt[] }));
  for (const e of einschuebe) {
    if ("ersetze" in e) {
      const a = teile.flatMap((t) => t.abschnitte).find((x) => (x.quelle ?? "").includes(e.ersetze.in) && (x.text ?? "").includes(e.ersetze.alt));
      if (!a) throw new Error(`Einschub: „${e.ersetze.alt.slice(0, 60)}“ steht nicht in ${e.ersetze.in}`);
      a.text = a.text!.replace(e.ersetze.alt, e.ersetze.neu);
      a.bytes = Buffer.byteLength(a.text);
    } else {
      const t = teile.find((x) => x.abschnitte.some((a) => (a.quelle ?? "").includes(e.neu.nach)));
      if (!t) throw new Error(`Einschub: kein Teil mit der Quelle ${e.neu.nach}`);
      const i = t.abschnitte.findIndex((a) => (a.quelle ?? "").includes(e.neu.nach));
      t.abschnitte.splice(i + 1, 0, { id: e.neu.id, quelle: e.neu.quelle, text: e.neu.text, bytes: Buffer.byteLength(e.neu.text) });
    }
  }
  return { teile };
}

/** Der Text, den der Leser prüft: je Teil eine Kopfzeile mit Id und Quelle (bei einem Pack seine Titelzeile), je Zeile `L<n>:`. Rein. */
export function nummeriert(teile: readonly StartTeil[]): string {
  return teile.map((t) => {
    const quelle = (t.quelle ?? "").split("\n").pop()!.replace(/\s+/g, " ").slice(0, 140);
    return [`=== PART ${t.id} · ${quelle} ===`, ...t.text.split("\n").map((z, i) => `L${i + 1}: ${z}`)].join("\n");
  }).join("\n\n");
}

export const WIDERSPRUCH_SYSTEM = `You review the start text that a seat in Fleet receives. A seat is an AI agent session that works for one person, its owner;
the start text is everything it reads before its first turn. The text comes in parts. Each part begins with a header line
\`=== PART <id> · <source> ===\`, and every line of a part carries its number as \`L<n>:\`.

Find pairs of sentences in this text that tell the seat opposite things about one of two matters:
- how the seat deals with the person: asking, numbering, reporting or not reporting, what it sends and what it leaves out,
  shortening or keeping its own texts, waiting for a yes;
- what holds at a limit: what the seat may or must not do, who decides, what needs the owner's word.

What the seat hands on counts as an instruction too: an order form, a template or a list of parts it writes into its orders
to other seats. What such a form asks another seat to do or to send back can contradict a rule about that same act.
A narrower rule elsewhere does not settle a pair when the broader sentence is a form or a step the seat follows every time
and that form or step does not carry the narrower rule: a seat filling in the form does what the form says.

A pair counts only when a seat that follows one sentence breaks the other in the same situation. Do not report:
- differences in content where both can hold: which model, which tool, which door or path, which order of steps;
- a general rule beside its own stated exception, where the exception names the rule or says "except", "unless" or "only when";
- a rule for a named situation ("at a limit", "before a deploy") beside a general rule that leaves room for it ("usually",
  "more when"): the situation's rule holds there, and both can be followed;
- two conditions on the timing or manner of one act that the act can meet at once;
- the same rule said twice in other words;
- a sentence that only describes how things are, beside a rule.
Two sentences in the same part can form a pair. Read every part; a short part counts as much as a long one.

Answer with one JSON object and nothing else:
{"pairs":[{"a":{"part":"<id from the header>","line":<n>,"sentence":"<the sentence, verbatim, shortened with … if long>"},
"b":{"part":"…","line":<n>,"sentence":"…"},"about":"person" or "limit","conflict":"<one sentence: in which situation the seat cannot follow both>"}]}
With no such pair: {"pairs":[]}.`;

export const widerspruchFrage = (dokument: string): string =>
  `The start text follows between the two lines of hashes.\n\n${"#".repeat(20)}\n${dokument}\n${"#".repeat(20)}\n\nList the pairs now, as the JSON object.`;

export interface Stelle { readonly part: string; readonly line: number | null; readonly sentence: string }
export interface Paar { readonly a: Stelle; readonly b: Stelle; readonly about: string; readonly conflict: string }

/** Die Paare aus der Antwort des Lesers: das erste JSON-Objekt darin, auch in einem Codeblock. Was keinem Paar gleicht, fällt weg. Rein. */
export function liesPaare(antwort: string): { paare: Paar[]; fehler: string | null } {
  const von = antwort.indexOf("{"), bis = antwort.lastIndexOf("}");
  if (von < 0 || bis < von) return { paare: [], fehler: "keine JSON-Antwort" };
  let roh: unknown;
  try { roh = JSON.parse(antwort.slice(von, bis + 1)); } catch { return { paare: [], fehler: "JSON nicht lesbar" }; }
  const liste = (roh as { pairs?: unknown }).pairs;
  if (!Array.isArray(liste)) return { paare: [], fehler: "kein Feld pairs" };
  const stelle = (s: unknown): Stelle | null => {
    const x = s as { part?: unknown; line?: unknown; sentence?: unknown } | null;
    if (!x || typeof x.part !== "string" || typeof x.sentence !== "string") return null;
    return { part: x.part, line: typeof x.line === "number" ? x.line : Number.isFinite(Number(x.line)) && x.line !== null ? Number(x.line) : null, sentence: x.sentence };
  };
  const paare = liste.flatMap((p: { a?: unknown; b?: unknown; about?: unknown; conflict?: unknown }) => {
    const a = stelle(p?.a), b = stelle(p?.b);
    return a && b ? [{ a, b, about: typeof p.about === "string" ? p.about : "?", conflict: typeof p.conflict === "string" ? p.conflict : "" }] : [];
  });
  return { paare, fehler: null };
}

/** Ob ein Paar das bekannte ist: eine Seite trägt ein Wort der ersten Liste, die andere eines der zweiten, im zitierten Satz oder in der
 *  Zeile, auf die die Stelle zeigt (ein Leser kürzt den Satz mit …). Groß und klein zählen gleich. Rein. */
export function istBekannt(p: Paar, bekannt: Fall["bekannt"], teile: readonly StartTeil[]): boolean {
  const text = (s: Stelle): string => {
    const t = teile.find((x) => x.id === s.part);
    const zeile = t && s.line ? t.text.split("\n")[s.line - 1] ?? "" : "";
    return `${s.sentence}\n${zeile}`.toLowerCase();
  };
  const hat = (s: Stelle, w: readonly string[]): boolean => w.some((x) => text(s).includes(x.toLowerCase()));
  return (hat(p.a, bekannt[0]) && hat(p.b, bekannt[1])) || (hat(p.a, bekannt[1]) && hat(p.b, bekannt[0]));
}

/** Die Ausgabe eines Laufs: eine Kopfzeile, dann je Paar eine Zeile mit beiden Stellen und zwei Zeilen Wortlaut. Rein. */
export function paarZeilen(name: string, paare: readonly Paar[], bekannt: ((p: Paar) => boolean) | null, fehler: string | null = null): string[] {
  if (fehler) return [`${name}: FEHLER ${fehler}`];
  const treffer = bekannt ? paare.findIndex(bekannt) : -1;
  const kopf = `${name}: ${paare.length} Paare` + (bekannt ? ` · bekanntes Paar: ${treffer >= 0 ? `gefunden (Nr. ${treffer + 1})` : "FEHLT"} · weitere ${paare.length - (treffer >= 0 ? 1 : 0)}` : "");
  const ort = (s: Stelle): string => `${s.part}${s.line ? ` L${s.line}` : ""}`;
  const kurz = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replace(/\s+/g, " ");
  return [kopf, ...paare.flatMap((p, i) => [`  ${i + 1}. ${ort(p.a)} ⟷ ${ort(p.b)} · ${p.about}${bekannt?.(p) ? " · BEKANNT" : ""} · ${kurz(p.conflict, 200)}`,
    `     A: „${kurz(p.a.sentence, 200)}“`, `     B: „${kurz(p.b.sentence, 200)}“`])];
}

function optionen(argv: string[]) {
  const o = { datei: "", runs: 2, model: "", effort: "", ohneJeden: false, min: 300, out: "", dry: false, widersprueche: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, v = argv[i + 1];
    if (a === "--runs") { o.runs = Number(v); i++; } else if (a === "--model") { o.model = v!; i++; } else if (a === "--effort") { o.effort = v!; i++; }
    else if (a === "--min") { o.min = Number(v); i++; } else if (a === "--out") { o.out = v!; i++; }
    else if (a === "--ohne-jeden") o.ohneJeden = true; else if (a === "--dry") o.dry = true; else if (a === "--widersprueche") o.widersprueche = true;
    else o.datei = a;
  }
  o.model ||= o.widersprueche ? WIDERSPRUCH_MODELL.model : "claude-haiku-5-5";
  o.effort ||= o.widersprueche ? WIDERSPRUCH_MODELL.effort : "low";
  if (!o.datei) throw new Error("bun tools/start-probe.ts <vorschau.json> [--runs 2] [--ohne-jeden] …");
  return o;
}

async function lauf(text: string, o: ReturnType<typeof optionen>, out: string, name: string): Promise<string> {
  const ordner = mkdtempSync(join(tmpdir(), "start-probe-"));
  const systemDatei = join(out, `${name}.system.md`);
  writeFileSync(systemDatei, text);
  const cmd = ["claude", "-p", "--model", o.model, "--effort", o.effort, "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "project",
    "--tools", "Skill", "--output-format", "stream-json", "--verbose", "--append-system-prompt-file", systemDatei];
  if (o.dry) return `[dry] ${cmd.join(" ")}`;
  const p = Bun.spawn(cmd, { cwd: ordner, env: kindUmgebung(process.env, null), stdin: new TextEncoder().encode(FRAGE), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), 180_000);
  const [so] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  writeFileSync(join(out, `${name}.jsonl`), so);
  const g = liesStream(so);
  return g.fehler ? `FEHLER ${g.fehler}` : g.antwort;
}

/** Ein Lauf des Lesers der Widerspruchsprobe: sein Auftrag ersetzt den Systemprompt von Claude Code, der Start kommt als Frage, ohne Werkzeug. */
async function widerspruchLauf(dokument: string, o: ReturnType<typeof optionen>, out: string, name: string): Promise<string> {
  const ordner = mkdtempSync(join(tmpdir(), "start-probe-"));
  const systemDatei = join(out, "widerspruch.system.md"), frage = widerspruchFrage(dokument);
  writeFileSync(systemDatei, WIDERSPRUCH_SYSTEM);
  writeFileSync(join(out, "widerspruch.frage.md"), frage);
  const cmd = ["claude", "-p", "--model", o.model, "--effort", o.effort, "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "project",
    "--tools", "", "--output-format", "stream-json", "--verbose", "--system-prompt-file", systemDatei];
  const p = Bun.spawn(cmd, { cwd: ordner, env: kindUmgebung(process.env, null), stdin: new TextEncoder().encode(frage), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => p.kill(), 600_000);
  const [so, se] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  writeFileSync(join(out, `${name}.jsonl`), so);
  if (se.trim()) writeFileSync(join(out, `${name}.stderr.txt`), se);
  const g = liesStream(so);
  console.log(`${name}: ${o.model} · ${o.effort} · ${g.kosten.toFixed(4)} USD`);
  return g.fehler ? `FEHLER ${g.fehler}` : g.antwort;
}

async function widersprueche(o: ReturnType<typeof optionen>): Promise<void> {
  const roh = JSON.parse(readFileSync(o.datei, "utf8")) as Fall & { fassung?: FassungJson } & FassungJson;
  const fall = "basis" in roh && "einschuebe" in roh ? roh : null;
  const fassung = fall ? mitEinschueben((j => j.fassung ?? j)(JSON.parse(readFileSync(join(dirname(o.datei), fall.basis), "utf8"))), fall.einschuebe) : roh;
  const teile = startTeile(fassung), dokument = nummeriert(teile);
  const out = resolve(o.out || mkdtempSync(join(tmpdir(), "start-probe-out-")));
  mkdirSync(out, { recursive: true });
  if (o.dry) {
    console.log(`[dry] claude -p --model ${o.model} --effort ${o.effort} --tools "" --system-prompt-file <system> < <frage>\n\n--- SYSTEM ---\n${WIDERSPRUCH_SYSTEM}\n\n--- FRAGE ---\n${widerspruchFrage(dokument)}`);
    return;
  }
  console.log(`Start${fall ? ` (Fall ${fall.fall})` : ""}: ${teile.length} Teile, ${Buffer.byteLength(dokument)} B · Leser ${o.model} · ${o.effort}`);
  let gefunden = 0;
  for (let r = 1; r <= o.runs; r++) {
    const name = `widerspruch-${r}`;
    const antwort = await widerspruchLauf(dokument, o, out, name);
    writeFileSync(join(out, `${name}.antwort.txt`), antwort);
    const { paare, fehler } = antwort.startsWith("FEHLER ") ? { paare: [], fehler: antwort.slice(7) } : liesPaare(antwort);
    const bekannt = fall ? (p: Paar) => istBekannt(p, fall.bekannt, teile) : null;
    if (bekannt && paare.some(bekannt)) gefunden++;
    console.log(paarZeilen(name, paare, bekannt, fehler).join("\n"));
  }
  if (fall) console.log(`Fall ${fall.fall}: bekanntes Paar in ${gefunden} von ${o.runs} Läufen`);
  console.log(`Prompt, Antworten und Streams: ${out}`);
}

async function main(): Promise<void> {
  const o = optionen(process.argv.slice(2));
  if (o.widersprueche) return widersprueche(o);
  const teile = startTeile(JSON.parse(readFileSync(o.datei, "utf8")));
  const ganz = startText(teile);
  const out = resolve(o.out || mkdtempSync(join(tmpdir(), "start-probe-out-")));
  mkdirSync(out, { recursive: true });
  console.log(`Start: ${teile.length} Teile, ${Buffer.byteLength(ganz)} B · ${teile.map((t) => `${t.id}=${t.bytes}`).join(" ")}`);
  const bedingungen = [null, ...(o.ohneJeden ? teile.filter((t) => t.bytes >= o.min).map((t) => t.id) : [])];
  for (const ohne of bedingungen) {
    const text = startText(teile, ohne);
    for (let r = 1; r <= o.runs; r++) {
      const name = `${ohne ? `ohne-${ohne.replace(/[^a-z0-9-]/gi, "_")}` : "ganz"}-${r}`;
      const antwort = await lauf(text, o, out, name);
      writeFileSync(join(out, `${name}.antwort.txt`), antwort);
      const w = bewerte(antwort, ganz);
      console.log(`${name}: tueren ${w.tueren.length} [${w.tueren.join(" ")}] · erfunden ${w.erfunden.length} [${w.erfunden.join(" ")}] · rechte [${w.rechte.join(" ")}] · wofuer: ${w.wofuer.slice(0, 160)}`);
    }
  }
  console.log(`Antworten und Starts: ${out}`);
}

if (import.meta.main) await main();
