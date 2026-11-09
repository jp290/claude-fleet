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
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function optionen(argv: string[]) {
  const o = { datei: "", runs: 2, model: "claude-haiku-5-5", effort: "low", ohneJeden: false, min: 300, out: "", dry: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, v = argv[i + 1];
    if (a === "--runs") { o.runs = Number(v); i++; } else if (a === "--model") { o.model = v!; i++; } else if (a === "--effort") { o.effort = v!; i++; }
    else if (a === "--min") { o.min = Number(v); i++; } else if (a === "--out") { o.out = v!; i++; }
    else if (a === "--ohne-jeden") o.ohneJeden = true; else if (a === "--dry") o.dry = true; else o.datei = a;
  }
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

async function main(): Promise<void> {
  const o = optionen(process.argv.slice(2));
  const teile = startTeile(JSON.parse(readFileSync(o.datei, "utf8")));
  const ganz = startText(teile);
  const out = o.out || mkdtempSync(join(tmpdir(), "start-probe-out-"));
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
