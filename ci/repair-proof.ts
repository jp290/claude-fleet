// DIE REPARATUR EINES ROTEN main — belegt, nicht behauptet (Karte cb1edfe3 der Mac-Queue, 27.10.; die
// Grenzen der Workhorse-Orchestratorin: „--repair bekommt nur ein Branch, dessen Änderung das rote Audit
// tatsächlich betrifft: Zeilen oder Dateien der roten Prüfungen, vom Check selbst belegt, nicht vom
// Aufrufer behauptet").
//
// Die Not: ist main einmal rot, antwortet jeder Merge-Check „nicht mergebar: main ist rot" — auch der
// Branch, der es repariert. `--repair` gab es dafür, aber die Tür reichte es nie weiter. Eine Flagge
// aus dem Body wäre die falsche Antwort: dann dürfte jeder Branch sich selbst zum Reparateur erklären.
// Darum entscheidet der CHECK, und zwar aus zwei Dingen, die er selbst lesen kann:
//   · der jüngsten roten Audit-Zeile auf main — ihre `fails` sind die Namen der roten Prüfungen;
//   · dem Kandidatenbaum — er nennt zu jedem Namen die Datei(en), in denen der Name WÖRTLICH oder in der
//     Escape-Form eines Quelltext-Strings steht (eine Nadel mit `"` oder `\` findet sonst nichts).
// Ein Name, den keine Datei nennt, ist nicht zugeordnet; ein Name, den zu viele nennen, ist keine
// Zuordnung. Beides ist „nicht belegt" und der Check läuft ohne repair.
//
// WIE BELASTBAR DAS IST (offen gesagt, weil es die Grenze der Tür ist): belegt ist damit, dass der
// Branch eine Datei ändert, die die rote Prüfung selbst nennt. Für die Prüfungen der Suite ist das die
// Datei, in der der Satz der Prüfung steht (e2e/slots.ts für „the words in the structure's rectangles …");
// eine Reparatur auf der PRODUKTSEITE (public/index.html), die den Satz nicht anfasst, belegt sich so
// NICHT und braucht das Urteil des Owners. Die Zuordnung ist also streng auf der Prüfseite und blind
// auf der Produktseite — die sichere Richtung: sie lässt eher eine echte Reparatur warten als eine
// falsche durch.
//
// WAS DER TESTLAUF SELBST BAUT (Auftrag 11 und 13, 3.11.): zwei Sorten Namen stehen in keinem Baum, kein Branch
// könnte sie je belegen, und die Tür klemmte. Eine Mutanten-Zeile setzt der Lauf aus Name und Satz zusammen
// (`… mutant: <Name> turns red: <Satz>`, `… MUTATION — <Name>: "<Satz>…" turns red`), eine Zählung schreibt er
// in die Klammer am Ende (`(271 needles, no browser)`). Weggelassen wird genau das, und nur, wenn der wörtliche
// Satz nirgends steht. Der Baum muss dann zeigen, dass der Lauf es baut: der Mutant steht als `name: "<Name>"` in
// seiner Liste, die Zählung als `<Satz> (${` im Template. Es zählen dabei nur Dateien unter e2e/ (die 9 Reste aller
// bisherigen Roten stehen alle dort), und was übrig bleibt, muss die Prüfung allein tragen: unter
// REPAIR_NEEDLE_MIN wird nicht gesucht, mehr als REPAIR_FILES_MAX Dateien bleiben keine Zuordnung.
//
// NUR DER BAUM DES KANDIDATEN: Ein Satz, der nur noch in main steht, belegt nichts. Sonst wäre das Löschen einer
// roten Prüfung ihre Reparatur, und nichts Späteres würde es merken (Prüfung 4, 3.11.).
//
// DIE NADEL-PROBE BELEGT SICH NUR DURCH IHRE NADELN (Fall vom 22.11., Strang „Ehrlicher Reparatur-Beleg“): die Probe
// (`dom mutants — PROBE: every mutant's needle still stands …`) ist rot, wenn eine Nadel eines Mutanten nicht mehr in
// ihrer Quelldatei steht. Ihre Reparatur liegt meist auf der Produktseite (am 22.11. src/k15-repo.ts), die e2e/dom.ts
// nie berührt; und dass ein Diff eine Datei berührt, beweist ohnehin nichts (ein Kommentar berührt sie auch). Für
// diese eine Prüfung zählt darum allein, was die Probe selbst misst, im Baum erneut gelesen, ohne Browser: der rote
// Lauf schreibt die Paare [Datei, Nadel], die er fehlend fand, als eigene Zeile nach seinem Urteil
// (e2e/repair-evidence.ts, `repair-evidence {…}`; server/proc.ts#retainSection behält sie in jeder Audit-Zeile), und
// belegt ist die Probe, wenn für JEDES Paar gilt: im gemessenen Baum des Audits fehlt die Nadel (sonst ist die Liste
// nicht die des Laufs), im Baum des Kandidaten steht sie wieder, und der Diff berührt ihre Datei (sonst brachte main sie
// zurück, nicht dieser Branch). Dazu muss der Satz der Probe im Kandidatenbaum stehen: wer die Prüfung löscht, bleibt
// ohne Beleg. Die Prüfseite allein (ein Diff auf e2e/dom.ts) belegt die Probe nicht mehr. Fail-closed: ohne
// Belegzeile (Audits von vor dieser Zeile), mit gekürzter Liste oder mit zwei verschiedenen Listen für denselben
// Namen gibt es kein Ja, und die Reparatur braucht das Urteil des Owners.
// GRENZE: gelesen werden die Nadeln, die der rote Lauf nannte. Bricht der Kandidat dabei eine ANDERE Nadel, sagt der
// Beleg trotzdem ja; der Merge-Check läuft die Unit dom nicht (ci/big-units.ts), und erst das nächste Audit wird rot.
import { evidenceOf } from "../e2e/repair-evidence";

export const REPAIR_NEEDLE_MIN = 16;
/** mehr Dateien als das nennen einen Namen — dann ist der Name keiner Datei zuzuordnen */
export const REPAIR_FILES_MAX = 8;
export const REPAIR_CHECKS_MAX = 40;

export interface RepairCheck {
  /** der Name der roten Prüfung, wie das Audit ihn trägt */
  name: string;
  /** das Stück des Namens, nach dem im Baum gesucht wurde (der Satz der Prüfung, sonst der Name) */
  needle: string;
  /** die Dateien des Baums, die `needle` nennen (wörtlich oder escaped) (leer = nicht belegt) */
  files: string[];
  touched: boolean;
  /** die Dateien der Nadeln, die der rote Lauf fehlend fand und die im Kandidatenbaum wieder stehen (nur die Nadel-Probe) */
  named?: string[];
  /** warum diese Prüfung nicht als behoben gilt — fehlt, wenn sie es ist */
  why?: string;
}

export interface RepairProof {
  ok: boolean;
  why: string;
  /** die roten Prüfungen, die das Audit nennt */
  red: number;
  checks: RepairCheck[];
  files: string[];
}

export interface RepairInput {
  /** die rote Audit-Zeile, die main rot hält (ci/merge-check.ts#mainAuditOf); null = main nicht rot */
  row: Record<string, unknown> | null;
  /** was der Branch gegen main ändert (git diff --name-only main..kandidat) */
  diff: readonly string[];
  /** die Dateien des Kandidatenbaums, die `needle` nennen — der Beleg selbst (wörtlich oder escaped) */
  namesIn: (needle: string) => readonly string[];
  /** der Text einer Datei im Baum des Kandidaten, null = nicht da (git cat-file blob <kandidat>:<Pfad>) */
  textIn?: (path: string) => string | null;
  /** der Text einer Datei im Baum, den das rote Audit gemessen hat (measuredShaOf), null = nicht da */
  textMeasured?: (path: string) => string | null;
}

// DER NAME DER NADEL-PROBE bis zu ihrer Zählung — die Zählung in der Klammer steht je Lauf anders.
export const PROBE_PREFIX = "dom mutants — PROBE: every mutant's needle still stands in its source file";

// DER BAUM, DEN DAS ROTE AUDIT GEMESSEN HAT: der Klon des Helfers, wenn er ihn nennt (ein abweichender gewinnt dort
// schon, server.ts#shardedAuditRowOf), sonst der Sha der Zeile
export function measuredShaOf(row: Record<string, unknown>): string {
  const remote = row.remote && typeof row.remote === "object" ? row.remote as Record<string, unknown> : {};
  const sha = (v: unknown): string => (typeof v === "string" && /^[0-9a-f]{40}$/.test(v) ? v : "");
  return sha(remote.clonedSha) || sha(row.mainSha);
}

const PFAD = /^[\w.][\w.@+-]*(\/[\w.@+-]+)*$/;
const kurz = (needle: string): string => (needle.length > 60 ? `${needle.slice(0, 60)}…` : needle);

// DIE NADELN DER PROBE, IM BAUM ERNEUT GELESEN: `named` (die Dateien der Nadeln), wenn jede wieder steht, sonst der Grund
export function needlesStandAgain(name: string, row: Record<string, unknown>, diff: ReadonlySet<string>,
  textIn: RepairInput["textIn"], textMeasured: RepairInput["textMeasured"]): { named: string[] } | { why: string } {
  const rowText = typeof row.out === "string" && row.out ? row.out : typeof row.tail === "string" ? row.tail : "";
  const eigene = evidenceOf(rowText).filter((e) => e.check === name);
  if (!eigene.length) return { why: "das rote Audit nennt die fehlenden Nadeln nicht (keine repair-evidence-Zeile des Laufs) — die Nadel-Probe belegt sich nur durch ihre Nadeln" };
  if (new Set(eigene.map((e) => JSON.stringify(e))).size > 1) return { why: "das rote Audit trägt verschiedene Listen fehlender Nadeln für diese Probe — keine davon belegt etwas" };
  const ev = eigene[0]!;
  if (!ev.needles.length || ev.needles.length < ev.gone) return { why: `das rote Audit nennt ${ev.needles.length} von ${ev.gone} fehlenden Nadeln — eine gekürzte Liste belegt nichts` };
  if (!textIn || !textMeasured) return { why: "die Bäume sind nicht lesbar — keine Nadel lässt sich erneut lesen" };
  const fehlt: string[] = [];
  for (const [file, needle] of ev.needles) {
    if (!PFAD.test(file)) return { why: `das rote Audit nennt ${JSON.stringify(file.slice(0, 80))}, keinen Pfad des Baums` };
    if (textMeasured(file)?.includes(needle)) return { why: `die Nadel steht im gemessenen Baum (${file}: ${kurz(needle)}) — die Liste ist nicht die des roten Laufs` };
    if (!textIn(file)?.includes(needle)) fehlt.push(`${file}: ${kurz(needle)}`);
    else if (!diff.has(file)) fehlt.push(`${file} trägt die Nadel schon auf main, dieser Branch bringt sie nicht zurück: ${kurz(needle)}`);
  }
  if (fehlt.length) return { why: `im Baum des Kandidaten steht nicht jede fehlende Nadel wieder (${fehlt.length} von ${ev.needles.length}): ${list(fehlt, 2)}` };
  return { named: [...new Set(ev.needles.map(([f]) => f))].sort() };
}

// Der Satz der Prüfung: alles nach dem ersten „: ". Davor steht die Familie („arbeitsorte DOM 1200x900
// lane"): sie ist im ausgebenden Modul wörtlich zu finden, aber sie bindet die Prüfung an ein Modul,
// nicht an ihren Satz — der Satz ist der genauere Beleg.
export function repairNeedleOf(name: string): string {
  const cut = name.indexOf(": ");
  const claim = cut >= 0 ? name.slice(cut + 2) : name;
  return (claim.length >= REPAIR_NEEDLE_MIN ? claim : name).trim();
}

// Der Name ohne das, was der Testlauf baut, und die Form, in der der Baum zeigen muss, dass der Lauf es baut —
// null, wenn der Name nichts davon trägt. Bewusst ohne den Rückfall von repairNeedleOf auf den ganzen Namen:
// bliebe zu wenig übrig, ist das ein Nein, keine breite Suche.
const MUTANT_ZEILE = [/^.+? mutant: (.+?) turns red: .+$/s, /^.+? MUTATION — (.+?): ".+" turns? red$/s];
const LAUF_ZAEHLUNG = / \(\d[^()]*\)$/;
export function repairNeedleOhneLauf(name: string): { rest: string; suche: string } | null {
  for (const form of MUTANT_ZEILE) {
    const hit = name.match(form);
    if (hit) { const rest = hit[1]!.trim(); return { rest, suche: `name: "${rest}"` }; }
  }
  const needle = repairNeedleOf(name);
  const rest = needle.replace(LAUF_ZAEHLUNG, "").trim();
  return rest === needle ? null : { rest, suche: `${rest} (\${` };
}
const unterE2e = (f: string): boolean => f.startsWith("e2e/");

const ZU_KURZ = "der Name ist zu kurz, um eine Datei zu belegen";
const short = (sha: string): string => sha.slice(0, 8);
const list = (a: readonly string[], max = 4): string => (a.length <= max ? a.join(", ") : `${a.slice(0, max).join(", ")} …`);

export function repairProofOf(i: RepairInput): RepairProof {
  const none = (why: string): RepairProof => ({ ok: false, why, red: 0, checks: [], files: [] });
  if (!i.row) return none("main ist nicht bekannt rot — es gibt nichts zu reparieren");
  const mainSha = typeof i.row.mainSha === "string" ? i.row.mainSha : "";
  const names = [...new Set((Array.isArray(i.row.fails) ? i.row.fails : [])
    .filter((n): n is string => typeof n === "string" && n.trim() !== ""))].slice(0, REPAIR_CHECKS_MAX);
  if (!names.length)
    return none(`der rote Audit ${mainSha ? short(mainSha) : "(ohne Sha)"} nennt keine roten Prüfungen — nichts, woran ein Branch sich halten könnte`);
  const diff = new Set(i.diff);
  const checks: RepairCheck[] = names.map((name) => {
    let needle = repairNeedleOf(name);
    if (needle.length < REPAIR_NEEDLE_MIN) return { name, needle, files: [], touched: false, why: ZU_KURZ };
    let files = [...new Set(i.namesIn(needle))];
    const ohneLauf = files.length ? null : repairNeedleOhneLauf(name);
    if (ohneLauf) {
      if (ohneLauf.rest.length < REPAIR_NEEDLE_MIN) return { name, needle: ohneLauf.rest, files: [], touched: false, why: `${ZU_KURZ}, sobald weg ist, was der Testlauf baut` };
      needle = ohneLauf.suche;
      files = [...new Set(i.namesIn(needle))];
    }
    if (files.length > REPAIR_FILES_MAX) return { name, needle, files, touched: false, why: `${files.length} Dateien nennen diese Prüfung — keine Zuordnung` };
    if (ohneLauf) files = files.filter(unterE2e);
    if (!files.length) return { name, needle, files, touched: false, why: "kein Quelltext nennt diese Prüfung" };
    // DIE NADEL-PROBE: belegt allein durch ihre Nadeln, im Baum erneut gelesen (needlesStandAgain); dass der Diff
    // eine Datei berührt, zählt für sie nicht. Oben steht schon: ohne ihren Satz im Kandidatenbaum kein Ja.
    if (name.startsWith(PROBE_PREFIX)) {
      const r = needlesStandAgain(name, i.row!, diff, i.textIn, i.textMeasured);
      return "named" in r ? { name, needle, files, touched: true, named: r.named } : { name, needle, files, touched: false, why: r.why };
    }
    const touched = files.some((f) => diff.has(f));
    return { name, needle, files, touched, ...(touched ? {} : { why: `der Diff berührt keine dieser Dateien (${list(files)})` }) };
  });
  // die Dateien, die den Beleg tragen: für die Nadel-Probe die ihrer Nadeln, nicht die ihres Satzes
  const files = [...new Set(checks.flatMap((c) => c.named ?? c.files))].sort();
  const open = checks.filter((c) => !c.touched);
  if (open.length)
    return { ok: false, red: names.length, checks, files,
      why: `nicht als Reparatur belegt: ${open.length} von ${checks.length} roten Prüfungen ohne Beleg: ${open.map((c) => `${c.why} — „${c.needle.slice(0, 120)}"`).join("; ")}` };
  const selbstBelegt = checks.filter((c) => c.named?.length);
  return { ok: true, red: names.length, checks, files,
    why: `der Branch behebt den roten Audit ${short(mainSha)}: ${checks.length} rote Prüfungen, belegt in ${files.length} Datei(en), jede davon im Diff (${list(files)})`
      + (selbstBelegt.length ? ` — die Nadeln, die der rote Lauf fehlend fand, stehen wieder (${list(selbstBelegt.flatMap((c) => c.named ?? []))})` : "") };
}
