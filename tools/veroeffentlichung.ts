#!/usr/bin/env bun
// EINE BEREINIGTE KOPIE VON FLEETS GESCHICHTE, die der Owner ansehen kann, bevor er veröffentlicht. Nichts verlässt die Maschine:
// ein frischer Mirror-Klon ohne Remote, ein Geheimnis-Scan über die ganze Geschichte, git filter-repo mit --replace-text und
// --replace-message aus der Bindung (~/.config/claude-fleet/namen.json, server/bindung.ts), derselbe Scan danach, ein Bericht.
// Die Entscheidungen des Owners (namen.json, veroeffentlichungEntscheide.umsetzen) setzt der Lauf um, statt sie nur zu melden:
// Wörter aus der ganzen Geschichte entfernen (Inhalt, Nachrichten, Pfade), alle Bilder und Aufnahmen entfernen, nur bestimmte Refs
// behalten, eine Mailmap anwenden. Zu jeder gibt der Bericht eine Probe: dieselbe Zählung über die ganze Geschichte vorher und nachher.
//
//   bun tools/veroeffentlichung.ts <ziel> [--quelle <repo>] [--bindung <ordner>] [--weiter] [--repack] [--ohne-bauen]
//
// <ziel>     ein neuer Ordner außerhalb von Fleets Checkout und seinen Worktrees; der Klon liegt in <ziel>/mirror.git
// --quelle   das Repo, das geklont wird (Default: der Haupt-Checkout dieses Repos); es wird nur gelesen
// --bindung  der Ordner mit namen.json (Default: ~/.config/claude-fleet)
// --weiter   auch dann umschreiben, wenn der Scan vorher ein bekanntes Geheimnis oder einen privaten Schlüssel findet
// --repack   nach filter-repo ein volles, begrenztes Repack (server/veroeffentlichung.ts#repackBefehl); ohne es keines
// Ergebnis: <ziel>/bericht.md und <ziel>/bericht.json. Kein Geheimnis steht darin, nur Art, Ort und ein Hash-Präfix.
// In die Kopie gehen nur refs/heads/main und die Tags, die die Bindung freigibt. Der Scan danach sieht Inhalte (auch die Textteile
// von Blobs mit NUL), Nachrichten, Identitäten und Pfade; bleibt etwas, das nicht bleiben darf, hält der Lauf an. Nur ein sauberer
// Lauf schreibt <ziel>/freigabe.json, und nur mit ihr lässt der pre-push-Hook der Kopie (tools/git-hooks/pre-push) einen Push hinaus.
// Exit: 0 fertig und freigegeben · 2 angehalten (Geheimnis vorher oder Rest danach) · 1 Fehler
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { installiere } from "./git-hooks/installieren";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { BINDUNG_DIR } from "../server/bindung";
import { dateiCallbackPython, wortlautZeilen, BILD_BLOB_CALLBACK, bildMagie, bildPfadRegex, DATA_URI_ERSETZUNG, ersetzungsDatei, funde, GEHEIM_ARTEN, geheimWerte, HALT_ARTEN, istBildPfad, mailmapDatei, pfadArt, pfadMitWort,
  positivRegex, refBleibt, scanSetup, ZITAT_PYTHON, type Ersetzung, type ScanSetup, type Umsetzen,
  freigabe, identitaeten, identitaetFunde, kopieRefs, offenerRest, pfadFunde, repackBefehl, REST_INHALT_ARTEN, textTeile, wertHash, type Rest } from "../server/veroeffentlichung";
import { stateDirFor } from "../server/state-rule";

const args = process.argv.slice(2);
const opt = (name: string): string | null => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1] ?? null; };
const zielArg = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--quelle" && args[i - 1] !== "--bindung");
if (!zielArg) { console.error("usage: bun tools/veroeffentlichung.ts <ziel> [--quelle <repo>] [--bindung <ordner>] [--weiter]"); process.exit(1); }

const run = (cmd: string[], cwd?: string): string => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  if (r.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} … exit ${r.exitCode}: ${r.stderr.toString().trim().slice(-400)}`);
  return r.stdout.toString();
};
const tilde = (p: string): string => p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
const lies = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };

const quelle = realpathSync(opt("--quelle") ?? dirname(run(["git", "-C", import.meta.dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]).trim()));
const ziel = resolve(zielArg);
for (const verboten of [quelle, `${quelle}.worktrees`])
  if (ziel === verboten || ziel.startsWith(`${verboten}/`)) { console.error(`refused: ${ziel} liegt in ${verboten}`); process.exit(1); }
const mirror = join(ziel, "mirror.git");
if (existsSync(mirror)) { console.error(`refused: ${mirror} gibt es schon — der Lauf braucht einen frischen Klon`); process.exit(1); }
const filterRepo = ["git-filter-repo", "/opt/homebrew/bin/git-filter-repo"].find((c) => Bun.which(c) || existsSync(c));
if (!filterRepo) { console.error("refused: git-filter-repo nicht gefunden"); process.exit(1); }

// DIE BINDUNG: was ersetzt wird, was der Owner entscheidet, wo die Geheimnisse liegen, deren Werte der Scan exakt sucht
// geprueft: Funde einer Halt-Art, die ein Mensch angesehen hat (eine Test-Fixture, kein Geheimnis), je mit dem Hash-Präfix des Funds
// veroeffentlichungEntscheide.umsetzen: was der Owner entschieden hat und das Skript umsetzt (server/veroeffentlichung.ts#Umsetzen)
interface Namen { ersetzen?: (Ersetzung & { art?: string })[]; bleibt?: { name: string }[]; entscheiden?: { name: string; warum?: string }[]; geheimnisDateien?: string[];
  geprueft?: { hash: string; wo?: string; warum?: string }[]; veroeffentlichungEntscheide?: { umsetzen?: Umsetzen } }
const bindung = resolve(opt("--bindung") ?? BINDUNG_DIR);
const namen = JSON.parse(lies(join(bindung, "namen.json")) ?? "null") as Namen | null;
if (!namen?.ersetzen?.length) { console.error(`refused: keine Namen in ${join(bindung, "namen.json")} ("ersetzen")`); process.exit(1); }
const umsetzen: Umsetzen = namen.veroeffentlichungEntscheide?.umsetzen ?? {};
let refsKopie: string[];
try { refsKopie = kopieRefs(umsetzen.refs); } catch (e) { console.error(`refused: ${(e as Error).message}`); process.exit(1); }
// die Identitäten, die der Owner als Ziel seiner Mailmap gewählt hat: nur sie dürfen in der Kopie stehen
const freigegebeneIdentitaeten = new Set((umsetzen.mailmap ?? []).map((m) => m.neu));
const entfernen = (umsetzen.entfernen ?? []).filter((e) => e.name.length > 0);
// Wörter, die auch Dateien mit dem Wort im Pfad entfernen (ein kurzes ganzes Wort ist ein Pfad-Teil anderer Wörter: dort bleibt alles)
const pfadWorte = entfernen.filter((e) => !e.wort).map((e) => e.name);
// the secrets lie in the source checkout's state folder (server/state-dir.ts); a checkout that still holds its own counts too
const quelleZustand = stateDirFor(quelle);
const geheim = geheimWerte({ fleetJson: lies(join(quelleZustand, "fleet.json")) ?? lies(join(quelle, "fleet.json")),
  env: [lies(join(quelleZustand, ".env")), quelleZustand === quelle ? null : lies(join(quelle, ".env"))].filter((t) => t !== null).join("\n") || null,
  dateien: (namen.geheimnisDateien ?? []).flatMap((p) => { const t = lies(tilde(p)); return t === null ? [] : [{ pfad: p, text: t }]; }) });
const setup = scanSetup(namen.ersetzen, (namen.entscheiden ?? []).map((e) => e.name), geheim, entfernen);

// --- der Scan -------------------------------------------------------------------------------------------------------
interface Art { blobs: number; nachrichten: number; vorkommen: number; verschiedene: number; beispiele: { obj: string; wert: string | null }[] }
// probe: die Zählungen, an denen der Bericht zeigt, dass eine Entscheidung gegriffen hat (über die ganze Geschichte des geprüften Klons)
interface Probe { fassungen: Record<string, number>; hauptDateien: Record<string, number>; commits: number; refs: Record<string, number>; pfade: number; pfadMitWort: Record<string, number>; bildPfade: number; bildBlobs: number; bildMib: number;
  bildMagie: Record<string, number>; identitaeten: [string, number][] }
// rest: was nicht bleiben darf (Inhalte, Nachrichten, Identitäten, Pfade, Refs), je Art und Wert einmal mit dem ersten Ort; zählt nur nachher
interface Scan { arten: Record<string, Art>; werte: Record<string, Record<string, number>>; halt: Record<string, string[]>; binaer: { anzahl: number; mib: number };
  objekte: number; textMib: number; dauerS: number; probe: Probe; rest: Rest[] }

// git cat-file --batch als Strom: Kopfzeile `<sha> <type> <size>`, dann size Bytes und ein \n; Chunks nur einmal zusammengesetzt
async function* objekte(repo: string, shas: string[]): AsyncGenerator<{ sha: string; type: string; data: Uint8Array }> {
  const p = Bun.spawn(["git", "-C", repo, "cat-file", "--batch"], { stdin: new Blob([`${shas.join("\n")}\n`]), stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader();
  const chunks: Uint8Array[] = [];
  let have = 0;
  const fill = async (n: number): Promise<boolean> => {
    while (have < n) { const r = await reader.read(); if (r.done) return false; chunks.push(r.value); have += r.value.length; }
    return true;
  };
  const take = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const c = chunks[0]!, k = Math.min(c.length, n - off);
      out.set(c.subarray(0, k), off); off += k;
      if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k);
    }
    have -= n;
    return out;
  };
  const zeile = async (): Promise<string | null> => {
    for (;;) {
      let n = 0;
      for (const c of chunks) { const i = c.indexOf(10); if (i >= 0) return new TextDecoder().decode(take(n + i + 1)).slice(0, -1); n += c.length; }
      if (!(await fill(have + 1))) return null;
    }
  };
  for (;;) {
    const kopf = await zeile();
    if (kopf === null) break;
    const [sha, type, size] = kopf.split(" ");
    if (type === "missing" || !sha || !type) continue;
    const n = Number(size);
    if (!(await fill(n + 1))) break;
    const data = take(n); take(1);
    yield { sha, type, data };
  }
  await p.exited;
}

async function scan(repo: string, s: ScanSetup): Promise<Scan> {
  const t0 = Date.now();
  const liste = run(["git", "-C", repo, "cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype)"]).trim().split("\n")
    .map((l) => l.split(" ")).filter(([, t]) => t === "blob" || t === "commit" || t === "tag").map(([sha]) => sha!);
  const arten: Record<string, Art & { set: Set<string> }> = {};
  const werte: Record<string, Record<string, number>> = {};
  let binaer = 0, binaerBytes = 0, textBytes = 0;
  const magie: Record<string, number> = {};
  const dec = new TextDecoder();
  const rest = new Map<string, Rest>();
  const merke = (art: string, wert: string, wo: string): void => { const k = `${art}\u0000${wert}`; if (!rest.has(k)) rest.set(k, { art, wert, wo }); };
  for await (const o of objekte(repo, liste)) {
    let text: string;
    if (o.type === "blob") {
      const art = bildMagie(o.data);
      if (art) magie[art] = (magie[art] ?? 0) + 1;
      // ein Blob mit NUL irgendwo (nicht nur am Anfang: UTF-16 nach langem ASCII-Vorlauf) wird über seine Textteile gelesen;
      // der Text-Ersatz von filter-repo trifft darin keinen Namen, er bliebe
      if (o.data.includes(0)) { binaer++; binaerBytes += o.data.length; text = textTeile(o.data); }
      else { text = dec.decode(o.data); textBytes += o.data.length; }
    } else {
      // der ganze Commit oder Tag samt Kopf: Autor, Committer und Tagger zählen mit, an ihnen zeigt sich die Mailmap
      text = dec.decode(o.data);
      textBytes += o.data.length;
      for (const id of identitaeten(text)) for (const f of identitaetFunde(id, s, freigegebeneIdentitaeten)) merke(f.art, f.wert, `${o.type}:${o.sha}`);
    }
    const gesehen = new Set<string>();
    for (const f of funde(text, s)) {
      if (REST_INHALT_ARTEN.has(f.art)) merke(f.art, f.wert, `${o.type}:${o.sha}`);
      const a = arten[f.art] ??= { blobs: 0, nachrichten: 0, vorkommen: 0, verschiedene: 0, beispiele: [], set: new Set() };
      a.vorkommen++; a.set.add(f.wert);
      // Namen, Entscheidungswörter und Adressen sind keine Geheimnisse: ihre Werte stehen mit ihrer Zahl im Bericht
      if (!GEHEIM_ARTEN.has(f.art)) { const w = (werte[f.art] ??= {}); w[f.wert] = (w[f.wert] ?? 0) + 1; }
      if (gesehen.has(f.art)) continue;
      gesehen.add(f.art);
      if (o.type === "blob") a.blobs++; else a.nachrichten++;
      if (a.beispiele.length < 3) a.beispiele.push({ obj: `${o.type}:${o.sha}`, wert: GEHEIM_ARTEN.has(f.art) && f.art !== "geheimnis-exakt" ? null : f.wert });
    }
  }
  // ...und die Pfade selbst: eine .env, eine fleet.json, ein Schlüssel, je mit dem Commit, der ihn anlegte; dazu jeder Pfad, der nicht bleiben darf
  const eintraege = pfadEintraege(repo);
  const pfade = new Map<string, { commit: string; pfad: string }[]>();
  for (const e of eintraege) {
    for (const f of pfadFunde(e.pfad, s)) merke(f.art, f.wert, `commit:${e.commit}`);
    const art = pfadArt(e.pfad);
    if (!art) continue;
    const liste = pfade.get(art) ?? [];
    if (!liste.some((x) => x.pfad === e.pfad)) liste.push({ commit: e.commit, pfad: e.pfad });
    pfade.set(art, liste);
  }
  const ergebnis: Record<string, Art> = {};
  for (const [k, a] of Object.entries(arten)) ergebnis[k] = { blobs: a.blobs, nachrichten: a.nachrichten, vorkommen: a.vorkommen, verschiedene: a.set.size, beispiele: a.beispiele };
  for (const [k, l] of pfade) ergebnis[k] = { blobs: l.length, nachrichten: 0, vorkommen: l.length, verschiedene: new Set(l.map((x) => x.pfad)).size,
    beispiele: l.slice(0, 3).map((x) => ({ obj: `commit:${x.commit}`, wert: x.pfad })) };
  const halt = Object.fromEntries(HALT_ARTEN.map((k) => [k, [...(arten[k]?.set ?? [])]]));
  // jeder Ref, der nicht in die Kopie gehört
  for (const r of run(["git", "-C", repo, "for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean))
    if (!refBleibt(r, refsKopie)) merke("ref", r, "ref");
  return { arten: ergebnis, werte, halt, binaer: { anzahl: binaer, mib: +(binaerBytes / 1048576).toFixed(1) }, objekte: liste.length,
    textMib: +(textBytes / 1048576).toFixed(1), dauerS: Math.round((Date.now() - t0) / 1000), probe: probe(repo, magie, eintraege), rest: [...rest.values()] };
}

// JEDER PFAD, DER JE IN EINEM BAUM STAND, mit dem Objekt dahinter: aus jedem Commit gegen jeden Elter (-m) und der Wurzel gegen nichts (--root).
// Nicht rev-list --objects: das nennt ein Objekt nur unter dem ersten Pfad, ein zweiter Pfad mit gleichem Inhalt fehlte, ein Gitlink ganz.
interface PfadEintrag { commit: string; pfad: string; obj: string }
function pfadEintraege(repo: string): PfadEintrag[] {
  const out: PfadEintrag[] = [];
  let commit = "";
  for (const l of run(["git", "-C", repo, "-c", "core.quotePath=false", "log", "--all", "--no-renames", "--raw", "-m", "--root", "--no-abbrev", "--format=@%H"]).split("\n")) {
    if (l.startsWith("@")) { commit = l.slice(1); continue; }
    const tab = l.indexOf("\t");
    if (!l.startsWith(":") || tab < 0) continue;
    const teile = l.slice(0, tab).split(" ");
    if (teile[4]?.startsWith("D")) continue;
    out.push({ commit, pfad: unquote(l.slice(tab + 1)), obj: teile[3]! });
  }
  return out;
}
// git setzt einen Pfad mit Steuerzeichen, Anführungszeichen oder Backslash in Anführungszeichen und maskiert ihn wie C
function unquote(p: string): string {
  if (!p.startsWith('"') || !p.endsWith('"')) return p;
  const bytes: number[] = [];
  const t = p.slice(1, -1);
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== "\\") { bytes.push(...new TextEncoder().encode(t[i]!)); continue; }
    const c = t[++i]!;
    if (/[0-7]/.test(c)) { bytes.push(parseInt(t.slice(i, i + 3), 8)); i += 2; }
    else bytes.push(({ n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11 } as Record<string, number>)[c] ?? c.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

// die Zählungen der Entscheidungen, über alle Refs des Repos: Commits, Refs, Pfade (jeder, der je in einem Baum stand), Bilder, Identitäten
function probe(repo: string, magie: Record<string, number>, eintraege: readonly PfadEintrag[]): Probe {
  const pfadWoerter = pfadWorte.map((w) => w.toLowerCase());
  const pfade = new Set<string>(), bilder = new Set<string>();
  for (const e of eintraege) {
    pfade.add(e.pfad);
    if (istBildPfad(e.pfad)) bilder.add(e.obj);
  }
  const bildPfade = [...pfade].filter(istBildPfad).length;
  const groesse = (() => {
    if (!bilder.size) return 0;
    const r = Bun.spawnSync(["git", "-C", repo, "cat-file", "--batch-check=%(objectsize)"], { stdin: new Blob([`${[...bilder].join("\n")}\n`]), stdout: "pipe" });
    return r.stdout.toString().split("\n").reduce((a, n) => a + (Number(n) || 0), 0);
  })();
  const refs: Record<string, number> = {};
  for (const r of run(["git", "-C", repo, "for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean)) { const k = r.split("/").slice(0, 2).join("/"); refs[k] = (refs[k] ?? 0) + 1; }
  const id = new Map<string, number>();
  for (const l of run(["git", "-C", repo, "log", "--all", "--format=%an <%ae>%n%cn <%ce>"]).split("\n").filter(Boolean)) id.set(l, (id.get(l) ?? 0) + 1);
  for (const l of run(["git", "-C", repo, "for-each-ref", "refs/tags", "--format=%(taggername) %(taggeremail)"]).split("\n").filter((x) => x.trim().length > 1)) id.set(l, (id.get(l) ?? 0) + 1);
  const haupt: Record<string, number> = {};
  const hauptRef = Bun.spawnSync(["git", "-C", repo, "rev-parse", "--verify", "-q", "refs/heads/main"], { stdout: "pipe" }).stdout.toString().trim();
  if (hauptRef) for (const p of run(["git", "-C", repo, "ls-tree", "-r", "--name-only", hauptRef]).split("\n").filter(Boolean)) {
    const k = p.includes("/") ? p.split("/").slice(0, p.startsWith("docs/") ? 2 : 1).join("/") : "(Wurzel)"; haupt[k] = (haupt[k] ?? 0) + 1;
  }
  const fassungen: Record<string, number> = {};
  for (const pfad of umsetzen.nurLetzteFassung ?? []) fassungen[pfad] = new Set(eintraege.filter((e) => e.pfad === pfad).map((e) => e.obj)).size;
  return { fassungen, hauptDateien: haupt, commits: Number(run(["git", "-C", repo, "rev-list", "--all", "--count"]).trim()), refs, pfade: pfade.size,
    pfadMitWort: Object.fromEntries(pfadWoerter.map((w) => [w, [...pfade].filter((p) => p.toLowerCase().includes(w)).length])),
    bildPfade, bildBlobs: bilder.size, bildMib: +(groesse / 1048576).toFixed(1), bildMagie: magie,
    identitaeten: [...id].sort((a, b) => b[1] - a[1]) };
}

// das Beispiel eines Blobs bekommt einen Commit und einen Pfad: der erste Commit (neueste zuerst), der ihn schrieb
function orte(repo: string, scans: Scan[]): Map<string, { commit: string; pfad: string }> {
  const gesucht = new Set(scans.flatMap((s) => Object.values(s.arten).flatMap((a) => a.beispiele.map((b) => b.obj)))
    .filter((o) => o.startsWith("blob:")).map((o) => o.slice(5)));
  const m = new Map<string, { commit: string; pfad: string }>();
  let commit = "";
  for (const l of run(["git", "-C", repo, "log", "--all", "--no-renames", "--raw", "--no-abbrev", "--format=@%H"]).split("\n")) {
    if (l.startsWith("@")) { commit = l.slice(1); continue; }
    const tab = l.indexOf("\t"), neu = l.split(" ")[3];
    if (l.startsWith(":") && tab >= 0 && neu && gesucht.has(neu) && !m.has(neu)) m.set(neu, { commit, pfad: l.slice(tab + 1) });
  }
  return m;
}

const kib = (p: string): number => Number(run(["du", "-sk", p]).split("\t")[0]);
const schritt = (was: string): void => console.log(`${new Date().toISOString().slice(11, 19)} ${was}`);

// --- der Lauf -------------------------------------------------------------------------------------------------------
const t0 = Date.now();
mkdirSync(ziel, { recursive: true, mode: 0o700 });
// eine Freigabe gilt nur für den Lauf, der sie schrieb: eine ältere im selben Ziel fällt, bevor etwas anderes geschieht
const freigabeDatei = join(ziel, "freigabe.json");
rmSync(freigabeDatei, { force: true });
schritt(`Klon ${quelle} → ${mirror}`);
run(["git", "clone", "--quiet", "--mirror", "--no-local", quelle, mirror]);
const ohneRemotes = (): string[] => {
  for (const r of run(["git", "-C", mirror, "remote"]).split("\n").filter(Boolean)) run(["git", "-C", mirror, "remote", "remove", r]);
  return run(["git", "-C", mirror, "remote"]).split("\n").filter(Boolean);
};
// der eine Remote des Klons (origin, der lokale Pfad der Quelle) bleibt bis nach filter-repo: an ihm erkennt es den frischen Klon
// der Stash der Quelle ist der geteilte Stapel laufender Sessions, keine Geschichte: er kommt mit dem Mirror und geht nur dort weg
if (run(["git", "-C", mirror, "for-each-ref", "--format=%(refname)", "refs/stash"]).trim()) run(["git", "-C", mirror, "update-ref", "-d", "refs/stash"]);
const groesseVorher = kib(mirror);
schritt(`Scan vorher (${geheim.size} bekannte Geheimnis-Werte aus fleet.json, .env und der Bindung)`);
const vorher = await scan(mirror, setup);
// die Orte der Beispiele von vorher jetzt: nach dem Umschreiben gibt es diese Blobs nicht mehr (die Commits stehen in der Quelle)
const ortVorher = orte(mirror, [vorher]);
const geprueft = new Set((namen.geprueft ?? []).map((g) => g.hash));
// ein bekannter echter Wert hält immer an; Schlüssel-Formen nur, solange einer nicht als geprüft in der Bindung steht
const ungeprueft = Object.fromEntries(HALT_ARTEN.map((k) => [k, (vorher.halt[k] ?? []).filter((w) => k === "geheimnis-exakt" || !geprueft.has(w))]));
const echt = HALT_ARTEN.filter((k) => ungeprueft[k]!.length > 0);
let nachher: Scan | null = null, groesseNachher: number | null = null, filterS: number | null = null, repackGelaufen: string | null = null;
if (echt.length && !args.includes("--weiter")) {
  ohneRemotes();
  schritt(`ANGEHALTEN vor dem Umschreiben: ${echt.join(", ")} in der Geschichte — siehe bericht.md`);
}
else {
  const datei = join(ziel, "ersetzungen.txt");
  // die Wörter, die der Owner entfernt, ersetzt der Lauf mit; Bilder verlieren auch ihre Nutzlast in Text (data:-Adressen)
  const ersetzungen = ersetzungsDatei([...namen.ersetzen, ...entfernen.map((e) => ({ name: e.name, ersatz: e.ersatz ?? "REDACTED", wort: e.wort }))]);
  writeFileSync(datei, `${umsetzen.bilder ? DATA_URI_ERSETZUNG : ""}${wortlautZeilen(umsetzen.woertlich, umsetzen.regex, umsetzen.zitatTexte)}${ersetzungen}`, { mode: 0o600 });
  chmodSync(datei, 0o600);
  const filterArgs = ["--replace-text", datei, "--replace-message", datei];
  // Dateien, deren Pfad ein entferntes Wort nennt, und alle Bilder: ganz aus der Geschichte (--invert-paths wählt alles andere)
  // mit Positivliste bleibt nur, was auf sie passt und kein entferntes Wort im Pfad trägt und kein Bild ist; sonst fällt weg, was ein Wort nennt oder ein Bild ist
  const wegPfade = [...(pfadWorte.length ? [pfadMitWort(pfadWorte)] : []), ...(umsetzen.bilder ? [bildPfadRegex()] : [])];
  if (umsetzen.positivliste) filterArgs.push("--path-regex", positivRegex({ woerter: pfadWorte, bilder: umsetzen.bilder }));
  else if (wegPfade.length) filterArgs.push("--invert-paths", ...wegPfade.flatMap((r) => ["--path-regex", r]));
  // ein Blob, der ein Bild ist, fällt samt Pfaden weg; in jedem Text-Blob und jeder Nachricht werden wörtliche Owner-Zitate ersetzt
  const blobCode = [umsetzen.zitate ? ZITAT_PYTHON : "", umsetzen.bilder ? BILD_BLOB_CALLBACK : "",
    umsetzen.zitate ? "if b'\\x00' not in blob.data[:8000]:\n  blob.data = _zitate(blob.data)" : ""].filter(Boolean).join("\n");
  if (blobCode) filterArgs.push("--blob-callback", blobCode);
  // erst auf den Betreff kürzen, dann die Zitat-Regel auf ihn (ein Zitat im Betreff geht, der Rumpf mit seinen Zitaten ist weg)
  const nachrichtCode = [umsetzen.zitate ? ZITAT_PYTHON : "", umsetzen.nachrichtErsteZeile ? "message = message.split(b'\\n', 1)[0].rstrip() + b'\\n'" : "",
    umsetzen.zitate ? "return _zitate(message)" : "return message"].filter(Boolean).join("\n");
  if (umsetzen.zitate || umsetzen.nachrichtErsteZeile) filterArgs.push("--message-callback", nachrichtCode);
  if (umsetzen.mailmap?.length) {
    const mm = join(ziel, "mailmap.txt");
    writeFileSync(mm, mailmapDatei(umsetzen.mailmap), { mode: 0o600 });
    filterArgs.push("--mailmap", mm);
  }
  // nur refs/heads/main und die freigegebenen Tags gehen in die Kopie, ob die Bindung Refs nennt oder nicht
  {
    const weg = run(["git", "-C", mirror, "for-each-ref", "--format=%(refname)"]).split("\n").filter((r) => r && !refBleibt(r, refsKopie));
    schritt(`Refs: ${weg.length} fallen weg, ${refsKopie.join(" und ")} bleiben`);
    const p = Bun.spawnSync(["git", "-C", mirror, "update-ref", "--stdin"], { stdin: new Blob([weg.map((r) => `delete ${r}\n`).join("")]), stderr: "pipe" });
    if (p.exitCode !== 0) throw new Error(`update-ref: ${p.stderr.toString().trim().slice(-300)}`);
  }
  schritt(`git filter-repo (${namen.ersetzen.length} Namen, ${entfernen.length} entfernte Wörter${umsetzen.positivliste ? ", Positivliste" : ""}${umsetzen.zitate ? ", Owner-Zitate" : ""}${umsetzen.bilder ? ", Bilder" : ""}${umsetzen.mailmap ? ", Mailmap" : ""}, nur ${refsKopie.join(" und ")})`);
  const tf = Date.now();
  // erst die älteren Fassungen bestimmter Dateien (ein eigener Lauf: --file-info-callback verträgt sich nicht mit den anderen Callbacks)
  const letzte: Record<string, string> = {};
  for (const pfad of umsetzen.nurLetzteFassung ?? []) {
    const r = Bun.spawnSync(["git", "-C", mirror, "rev-parse", "--verify", "-q", `refs/heads/main:${pfad}`], { stdout: "pipe" });
    if (r.exitCode === 0) letzte[pfad] = r.stdout.toString().trim();
  }
  if (Object.keys(letzte).length || umsetzen.dateien?.length) {
    if (Object.keys(letzte).length) schritt(`nur die Fassung von main bleibt: ${Object.keys(letzte).join(", ")}`);
    if (umsetzen.dateien?.length) schritt(`${umsetzen.dateien.length} Dateien in jeder Fassung umgebaut: ${umsetzen.dateien.map((d) => d.pfad).join(", ")}`);
    run([filterRepo, "--file-info-callback", dateiCallbackPython(letzte, umsetzen.dateien)], mirror);
    filterArgs.push("--force");
  }
  run([filterRepo, ...filterArgs], mirror);
  // filter-repo packt mit dem Standard-Fenster neu (Lauf 3: 711 MiB statt 82); ein volles Repack fände die Deltas wieder, brachte aber
  // den Rechner an seine Grenze (Lauf 5: 44 min, Load 13). Darum nur auf Wunsch und begrenzt; der Scan danach hängt nicht daran.
  const repack = repackBefehl(mirror, args.includes("--repack"));
  if (repack) {
    repackGelaufen = repack.slice(3).join(" ");
    schritt(repackGelaufen);
    try { run(repack); } catch (e) { schritt(`Repack gescheitert, die Kopie bleibt ungepackt: ${(e as Error).message.slice(0, 200)}`); }
  }
  filterS = Math.round((Date.now() - tf) / 1000);
  const bleiben = ohneRemotes();
  if (bleiben.length) throw new Error(`Remotes nach dem Umschreiben: ${bleiben.join(", ")}`);
  groesseNachher = kib(mirror);
  schritt("Scan nachher");
  nachher = await scan(mirror, setup);
}
const ort = orte(mirror, nachher ? [nachher] : []);

// was der Owner entscheidet, am Stand von main der Kopie: die Wörter der Bindung, die Bilder (kein Text-Scan sieht in sie hinein)
const main = run(["git", "-C", mirror, "rev-parse", "--verify", "-q", "refs/heads/main"]).trim();
const grep = (muster: string, opts: string[]): string[] => {
  const r = Bun.spawnSync(["git", "-C", mirror, "grep", "-l", ...opts, "-e", muster, main], { stdout: "pipe" });
  return r.stdout.toString().split("\n").filter(Boolean).map((l) => l.slice(main.length + 1));
};
const entscheiden = (namen.entscheiden ?? []).map((e) => ({ name: e.name, warum: e.warum ?? "", dateien: grep(`\\b${e.name}\\b`, ["-i", "-P"]) }));
const bilder = run(["git", "-C", mirror, "ls-tree", "-r", "--name-only", main]).split("\n").filter((p) => /\.(png|jpe?g|gif|webp|svg|mp4|mov|webm|cast)$/i.test(p));
const bleibt = (namen.bleibt ?? []).map((b) => ({ name: b.name, dateien: grep(b.name, ["-i", "-F"]).length }));

// Verweise auf Entferntes: ein Pfad in einer Datei von main, der in der Kopie nicht mehr steht (ein Pack, das auf docs/messungen zeigt)
const baum = new Set(run(["git", "-C", mirror, "ls-tree", "-r", "--name-only", main]).split("\n").filter(Boolean));
const ordner = new Set([...baum].flatMap((p) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
const verweise: Record<string, string[]> = {};
if (umsetzen.positivliste) {
  const g = Bun.spawnSync(["git", "-C", mirror, "grep", "-nIoP", "--no-color", "-e", "\\b(docs|attic|briefs|beweise|lerntisch|studio-kit|arbeitskreis-atlas)/[A-Za-z0-9_./-]+", main], { stdout: "pipe", maxBuffer: 256 * 1024 * 1024 });
  for (const l of g.stdout.toString().split("\n")) {
    const m = /^[^:]+:([^:]+):\d+:(.*)$/.exec(l);
    if (!m) continue;
    const pfad = m[2]!.replace(/[.,;:)]+$/, "").replace(/\/$/, "");
    if (baum.has(pfad) || ordner.has(pfad) || /[*<>{]/.test(pfad)) continue;
    (verweise[m[1]!] ??= []).push(pfad);
  }
}

// ein Link in einer Markdown-Datei von main (README, Packs, Start-Doku …), dessen Ziel in der Kopie nicht steht
const links: Record<string, string[]> = {};
if (umsetzen.positivliste) {
  const g = Bun.spawnSync(["git", "-C", mirror, "grep", "-nIoP", "--no-color", "-e", "\\]\\(\\K[^)#\\s]+", main, "--", "*.md"], { stdout: "pipe", maxBuffer: 256 * 1024 * 1024 });
  for (const l of g.stdout.toString().split("\n")) {
    const m = /^[^:]+:([^:]+):\d+:(.*)$/.exec(l);
    if (!m || /^[a-z][a-z0-9+.-]*:/i.test(m[2]!) || m[2]!.startsWith("/")) continue;
    const ziel1 = join(dirname(m[1]!), m[2]!).replace(/^\.\//, "");
    if (!baum.has(ziel1) && !ordner.has(ziel1.replace(/\/$/, ""))) (links[m[1]!] ??= []).push(m[2]!);
  }
}

// Build und Unit-Tests auf der Kopie: ein normaler Klon ohne Remote, die Pakete aus der Quelle (nur gelesen), ein leeres HOME ohne Bindung und ohne Zugang zu Fleet
interface Rot { datei: string; test: string; grund: string; ursache: "fehlende-datei" | "sonst" }
interface Gebaut { build: { exit: number; ende: string } | null; test: { exit: number; pass: number; fail: number; dauerS: number; rot: Rot[]; log: string } | null }
async function bauen(): Promise<Gebaut> {
  const ansicht = join(ziel, "ansicht");
  if (!existsSync(ansicht)) { run(["git", "clone", "--quiet", mirror, ansicht]); run(["git", "-C", ansicht, "remote", "remove", "origin"]); rmSync(join(ansicht, ".git", "logs"), { recursive: true, force: true }); }
  installiere(ansicht);
  const pakete = [join(quelle, "node_modules"), join(dirname(run(["git", "-C", import.meta.dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]).trim()), "node_modules")].find((d) => existsSync(d));
  if (pakete && !existsSync(join(ansicht, "node_modules"))) symlinkSync(pakete, join(ansicht, "node_modules"));
  const home = join(ziel, "home"); mkdirSync(home, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^FLEET_/.test(k) && k !== "HOME")) as Record<string, string>;
  env.HOME = home;
  const b = Bun.spawnSync(["bun", "run", "build"], { cwd: ansicht, env, stdout: "pipe", stderr: "pipe" });
  const build = { exit: b.exitCode ?? -1, ende: (b.stdout.toString() + b.stderr.toString()).trim().split("\n").slice(-6).join("\n") };
  schritt(`Build auf der Kopie: exit ${build.exit}`);
  const log = join(ziel, "unit-tests.log"), t1 = Date.now();
  const p = Bun.spawn(["bun", "test", "./server", "./ci", "./src", "./session-blocks.test.ts"], { cwd: ansicht, env, stdout: Bun.file(log), stderr: Bun.file(log) });
  const timer = setTimeout(() => p.kill(), 45 * 60_000);
  const exit = await p.exited;
  clearTimeout(timer);
  const text = lies(log) ?? "";
  const rot: Rot[] = [];
  let datei = "", fehler = "";
  for (const l of text.split("\n")) {
    const h = /^(\S+\.test\.ts):$/.exec(l);
    if (h) { datei = h[1]!; fehler = ""; continue; }
    if (/^(error|Error|\w*Error):/.test(l.trim()) && !fehler) fehler = l.trim().slice(0, 200);
    const f = /^\(fail\) (.*?)(?: \[[\d.]+m?s\])?$/.exec(l);
    if (f) { rot.push({ datei, test: f[1]!.slice(0, 160), grund: fehler, ursache: /ENOENT|no such file|Cannot find module|Could not resolve|not found|unknown revision|bad object|Not a valid object/i.test(fehler) ? "fehlende-datei" : "sonst" }); fehler = ""; }
  }
  const pass = Number(/(\d+) pass/.exec(text)?.[1] ?? 0), fail = Number(/(\d+) fail/.exec(text)?.[1] ?? 0);
  schritt(`Unit-Tests auf der Kopie: ${pass} grün, ${fail} rot (exit ${exit})`);
  return { build, test: { exit, pass, fail, dauerS: Math.round((Date.now() - t1) / 1000), rot, log } };
}
// was danach nicht bleiben darf und kein Mensch als geprüft eingetragen hat: hält an, und es gibt keine Freigabe und keine Ansicht
const offen = nachher ? offenerRest(nachher.rest, geprueft) : [];
const umgeschriebenOhneRest = nachher !== null && offen.length === 0 && !(echt.length && !args.includes("--weiter"));
const gebaut: Gebaut = umsetzen.positivliste && umgeschriebenOhneRest && !args.includes("--ohne-bauen") ? await bauen() : { build: null, test: null };

const bericht = { quelle, mirror, dauerS: Math.round((Date.now() - t0) / 1000), filterRepoS: filterS, remotes: run(["git", "-C", mirror, "remote"]).trim() || null,
  groesseMib: { vorher: +(groesseVorher / 1024).toFixed(1), nachher: groesseNachher === null ? null : +(groesseNachher / 1024).toFixed(1) },
  angehalten: echt.length && !args.includes("--weiter") ? echt : null, ungeprueft, geprueft: geprueft.size, geheimnisWerte: geheim.size, vorher, nachher, entscheiden, bilder, bleibt, verweise, links, gebaut, umgesetzt: { entfernen: entfernen.map((e) => e.name), bilder: !!umsetzen.bilder, refs: umsetzen.refs ?? null, mailmap: umsetzen.mailmap?.length ?? 0, repack: repackGelaufen } };
Object.assign(bericht, { rest: offen.map((r) => ({ art: r.art, wo: r.wo, hash: r.wert.startsWith("sha256:") ? r.wert : wertHash(r.wert),
  wert: GEHEIM_ARTEN.has(r.art) ? null : r.wert })) });
writeFileSync(join(ziel, "bericht.json"), JSON.stringify(bericht, null, 2), { mode: 0o600 });

// ein Beispiel: Commit und Pfad, dazu der Text des Funds, wenn er kein Geheimnis ist (Namen, Adressen, die Quelle eines bekannten Werts)
const beispiel = (art: string, b: { obj: string; wert: string | null }, orte: Map<string, { commit: string; pfad: string }>): string => {
  const [typ, sha] = b.obj.split(":") as [string, string];
  if (art.startsWith("datei-")) return `${sha.slice(0, 9)} ${b.wert}`;
  const o = typ === "blob" ? orte.get(sha) : null;
  const wo = typ !== "blob" ? `${sha.slice(0, 9)} (Nachricht)` : o ? `${o.commit.slice(0, 9)} ${o.pfad}` : `blob ${sha.slice(0, 9)} (nur in einem Merge)`;
  return b.wert ? `${wo} — ${b.wert}` : wo;
};
// je Entscheidung eine Zählung über die ganze Geschichte, vorher und nachher: hat sie gegriffen?
function proben(): string[] {
  const v = vorher.probe, n = nachher?.probe;
  const zahl = (x: number | undefined): string => x === undefined ? "–" : String(x);
  const wo = (r: Record<string, number> | undefined): string => r ? Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${c}`).join(" · ") || "keine" : "–";
  const vorkommen = (sc: Scan | null, w: string): number | undefined => sc ? sc.werte.entfernt?.[w.toLowerCase()] ?? 0 : undefined;
  const zeilen = ["## Proben: hat die Entscheidung gegriffen? (Zahlen über die ganze Geschichte)", "", "| Entscheidung | vorher | nachher |", "|---|---|---|"];
  const ne = (sc: Scan | null): string => sc ? `${sc.arten.entfernt?.blobs ?? 0} Dateiinhalte (Blobs) · ${sc.arten.entfernt?.nachrichten ?? 0} Commit- und Tag-Texte` : "–";
  if (entfernen.length) zeilen.push(`| Objekte mit einem entfernten Wort, getrennt | ${ne(vorher)} | ${ne(nachher)} |`);
  const ipN = (sc: Scan | null, k: string): string => sc ? `${sc.arten[k]?.blobs ?? 0} Dateiinhalte · ${sc.arten[k]?.nachrichten ?? 0} Texte` : "–";
  for (const k of ["ip-tailnet", "ip-privat", "ip-oeffentlich"]) zeilen.push(`| Adressen der Art ${k} | ${ipN(vorher, k)} | ${ipN(nachher, k)} |`);
  for (const e of entfernen) zeilen.push(`| „${e.name}“ in Inhalten, Nachrichten, Autor-Zeilen (${e.wort ? "ganzes Wort" : "jede Schreibweise"}) | ${vorkommen(vorher, e.name)} | ${zahl(vorkommen(nachher, e.name))} |`,
    ...e.wort ? [] : [`| Pfade, die „${e.name}“ nennen | ${v.pfadMitWort[e.name.toLowerCase()]} | ${zahl(n?.pfadMitWort[e.name.toLowerCase()])} |`]);
  if (umsetzen.zitate) {
    const z = (sc: Scan | null): string => sc ? `${sc.arten["owner-zitat"]?.blobs ?? 0} Dateiinhalte · ${sc.arten["owner-zitat"]?.nachrichten ?? 0} Commit- und Tag-Texte (${sc.arten["owner-zitat"]?.vorkommen ?? 0} Zitate)` : "–";
    zeilen.push(`| Wörtliche Owner-Zitate („owner … „…“ in einer Zeile) | ${z(vorher)} | ${z(nachher)} |`);
  }
  for (const pfad of umsetzen.nurLetzteFassung ?? []) zeilen.push(`| Fassungen von ${pfad} in der Geschichte | ${v.fassungen[pfad]} | ${zahl(n?.fassungen[pfad])} |`);
  if (umsetzen.positivliste) {
    const d = (r: Record<string, number> | undefined): string => r ? `${Object.values(r).reduce((a, b) => a + b, 0)} Dateien: ${Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${c}`).join(" · ")}` : "–";
    zeilen.push(`| Positivliste: Dateien in main nach Ordner | ${d(v.hauptDateien)} | ${d(n?.hauptDateien)} |`);
  }
  if (umsetzen.bilder) zeilen.push(`| Bilder und Aufnahmen: Pfade mit Bild-Endung | ${v.bildPfade} | ${zahl(n?.bildPfade)} |`,
    `| … Blobs dahinter (MiB) | ${v.bildBlobs} (${v.bildMib}) | ${n ? `${n.bildBlobs} (${n.bildMib})` : "–"} |`,
    `| … Blobs, die an den ersten Bytes ein Bild sind, gleich unter welchem Namen | ${wo(v.bildMagie)} | ${wo(n?.bildMagie)} |`,
    `| … Bilder in Text (data:-Adressen mit Nutzlast) | ${vorher.werte["bild-data-uri"]?.["data-uri"] ?? 0} | ${nachher ? nachher.werte["bild-data-uri"]?.["data-uri"] ?? 0 : "–"} |`);
  if (umsetzen.refs) zeilen.push(`| Refs (nur ${umsetzen.refs.join(" und ")}) | ${wo(v.refs)} | ${wo(n?.refs)} |`);
  if (umsetzen.mailmap) zeilen.push(`| Mailmap: verschiedene Identitäten (Autor, Committer, Tagger) | ${v.identitaeten.length} | ${zahl(n?.identitaeten.length)} |`);
  zeilen.push(`| Commits | ${v.commits} | ${zahl(n?.commits)} |`, `| Pfade, die je in einem Baum standen | ${v.pfade} | ${zahl(n?.pfade)} |`, "");
  zeilen.push("Identitäten vorher:", ...v.identitaeten.map(([a, c]) => `- ${a}: ${c}`), "", "Identitäten nachher:", ...(n?.identitaeten ?? []).map(([a, c]) => `- ${a}: ${c}`));
  return zeilen;
}

// Verweise auf Entferntes und Build/Tests auf der Kopie
function kopie(): string[] {
  const z = ["## Auf der Kopie: Build, Unit-Tests, Verweise auf Entferntes"];
  z.push(gebaut.build ? `- Build (\`bun run build\`): exit ${gebaut.build.exit}${gebaut.build.exit ? `\n\`\`\`\n${gebaut.build.ende}\n\`\`\`` : ""}` : "- Build: nicht gelaufen");
  if (gebaut.test) {
    const t = gebaut.test, fehl = t.rot.filter((r) => r.ursache === "fehlende-datei");
    z.push(`- Unit-Tests (\`bun test ./server ./ci ./src ./session-blocks.test.ts\`): ${t.pass} grün, ${t.fail} rot, ${t.dauerS} s, exit ${t.exit}; Log ${t.log}`,
      `- Rot, weil etwas Entferntes fehlt (Datei oder Commit): ${fehl.length}`, ...fehl.slice(0, 60).map((r) => `  - ${r.datei} — ${r.test} — ${r.grund}`),
      `- Rot aus anderem Grund: ${t.rot.length - fehl.length}`, ...t.rot.filter((r) => r.ursache === "sonst").slice(0, 60).map((r) => `  - ${r.datei} — ${r.test} — ${r.grund}`));
  } else z.push("- Unit-Tests: nicht gelaufen");
  const v = Object.entries(verweise);
  z.push(`- Verweise auf Entferntes (Pfade in Dateien von main, die in der Kopie nicht mehr stehen): ${v.reduce((a, [, l]) => a + new Set(l).size, 0)} verschiedene in ${v.length} Dateien`,
    ...v.sort((a, b) => b[1].length - a[1].length).slice(0, 80).map(([f, l]) => `  - ${f}: ${[...new Set(l)].slice(0, 5).join(", ")}${new Set(l).size > 5 ? " …" : ""}`));
  const k = Object.entries(links);
  z.push(`- Links in Markdown-Dateien, deren Ziel in der Kopie nicht steht: ${k.reduce((a, [, l]) => a + new Set(l).size, 0)} verschiedene in ${k.length} Dateien`,
    ...k.sort((a, b) => b[1].length - a[1].length).slice(0, 80).map(([f, l]) => `  - ${f}: ${[...new Set(l)].slice(0, 5).join(", ")}${new Set(l).size > 5 ? " …" : ""}`));
  return z;
}

const alleArten = [...new Set([...Object.keys(vorher.arten), ...Object.keys(nachher?.arten ?? {})])].sort();
const md = [
  `# Bereinigte Kopie: ${mirror}`, "",
  `Quelle ${quelle} (nur gelesen) · Lauf ${bericht.dauerS} s${filterS === null ? "" : `, davon filter-repo und Repack ${filterS} s`} · Größe ${bericht.groesseMib.vorher} MiB → ${bericht.groesseMib.nachher ?? "–"} MiB · Remotes: ${bericht.remotes ?? "keine"}`,
  `Scan vorher ${vorher.dauerS} s über ${vorher.objekte} Objekte (${vorher.textMib} MiB Text, ${vorher.binaer.anzahl} Binärdateien mit ${vorher.binaer.mib} MiB ungelesen) · ${geheim.size} bekannte Geheimnis-Werte exakt gesucht`,
  bericht.angehalten ? `\n**Angehalten vor dem Umschreiben:** ${bericht.angehalten.map((k) => `${k} (${ungeprueft[k]!.join(", ")})`).join("; ")}. Ist ein Fund eine Fixture, gehört sein Hash nach "geprueft" in die Bindung.` : "",
  nachher ? (offen.length ? `\n**Angehalten nach dem Umschreiben, keine Freigabe:** ${offen.length} Funde, die nicht bleiben dürfen. Ist einer geprüft und darf bleiben, gehört sein Hash nach "geprueft" in die Bindung.\n${
    offen.slice(0, 80).map((r) => `- ${r.art} — ${r.wo.slice(0, 50)} — ${GEHEIM_ARTEN.has(r.art) ? "" : `${r.wert} — `}${r.wert.startsWith("sha256:") ? r.wert : wertHash(r.wert)}`).join("\n")}${offen.length > 80 ? "\n- …" : ""}\n`
    : "\nNach dem Umschreiben bleibt nichts, was nicht bleiben darf (Inhalte, Textteile von Binärdateien, Nachrichten, Identitäten, Pfade, Refs): freigegeben.\n") : "",
  `Halt-Arten: ${HALT_ARTEN.map((k) => `${k} ${(vorher.halt[k] ?? []).length} (davon geprüft ${(vorher.halt[k] ?? []).filter((w) => geprueft.has(w)).length})`).join(" · ")}`, "",
  "| Art | vorher (Blobs/Nachrichten/verschiedene) | nachher | Beispiele vorher (Commits der Quelle) | Beispiele nachher (Commits der Kopie) |", "|---|---|---|---|---|",
  ...alleArten.map((k) => {
    const v = vorher.arten[k], n = nachher?.arten[k];
    const zahl = (a: Art | undefined): string => a ? `${a.blobs}/${a.nachrichten}/${a.verschiedene}` : "0";
    const bsp = (a: Art | undefined, o: Map<string, { commit: string; pfad: string }>): string => a?.beispiele.map((b) => beispiel(k, b, o)).join("<br>") ?? "";
    return `| ${k} | ${zahl(v)} | ${nachher ? zahl(n) : "–"} | ${bsp(v, ortVorher)} | ${bsp(n, ort)} |`;
  }),
  "", "Namen je Vorkommen in der ganzen Geschichte (vorher → nachher):",
  ...Object.entries(vorher.werte.name ?? {}).sort((a, b) => b[1] - a[1]).map(([w, c]) => `- ${w}: ${c} → ${nachher?.werte.name?.[w] ?? 0}`),
  "", "Adressen nachher (Vorkommen; die Ersatzadressen der Bindung sind 10.0.0.x und 192.168.0.x):",
  ...(["ip-tailnet", "ip-privat", "ip-oeffentlich"] as const).map((k) => `- ${k}: ${Object.entries((nachher ?? vorher).werte[k] ?? {}).sort((a, b) => b[1] - a[1]).map(([w, c]) => `${w} ${c}`).join(", ") || "keine"}`),
  "", ...proben(),
  ...(umsetzen.positivliste ? ["", ...kopie()] : []),
  "", "## Entscheidungen des Owners (Stand main der Kopie)",
  ...entscheiden.map((e) => `- **${e.name}** (${e.warum}): ${e.dateien.length} Dateien${e.dateien.length ? ` — ${e.dateien.slice(0, 8).join(", ")}${e.dateien.length > 8 ? " …" : ""}` : ""}; in der Geschichte ${(nachher ?? vorher).werte.entscheiden?.[e.name.toLowerCase()] ?? 0} Vorkommen`),
  `- **Bilder und Aufnahmen** (kein Text-Scan sieht hinein): ${bilder.length} Dateien in main${bilder.length ? ` — ${bilder.slice(0, 10).join(", ")}${bilder.length > 10 ? " …" : ""}` : ""}`,
  ...bleibt.map((b) => `- bleibt laut Bindung: ${b.name} in ${b.dateien} Dateien von main`),
].join("\n");
writeFileSync(join(ziel, "bericht.md"), `${md}\n`, { mode: 0o600 });
console.log(md);

// DIE FREIGABE: nur ein Lauf, der umgeschrieben hat und nach dem nichts übrig ist, schreibt sie; der Hook der Kopie liest sie bei jedem Push
installiere(mirror);
const sauber = umgeschriebenOhneRest;
if (sauber) {
  const refs = Object.fromEntries(run(["git", "-C", mirror, "for-each-ref", "--format=%(refname) %(objectname)"]).split("\n").filter(Boolean).map((l) => l.split(" ") as [string, string]));
  writeFileSync(freigabeDatei, `${JSON.stringify(freigabe(refs, { datei: "bericht.json", inhalt: readFileSync(join(ziel, "bericht.json")) }), null, 2)}\n`, { mode: 0o600 });
  schritt(`freigegeben: ${freigabeDatei} (main ${refs["refs/heads/main"]?.slice(0, 12)})`);
} else if (nachher) schritt(`ANGEHALTEN nach dem Umschreiben: ${offen.length} Funde, die nicht bleiben dürfen — siehe bericht.md, keine Freigabe`);
process.exit(sauber ? 0 : 2);
