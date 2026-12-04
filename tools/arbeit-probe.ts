// DIE ARBEIT-PROBE (Strang AP, neben der Nachfolge-Probe): tut eine Nachfolgerin mit Fleets Brief den nächsten Schritt so gut wie dieselbe
// Sitzung nach `/compact` oder ohne beides? Die Nachfolge-Probe fragte nur ab, was die Sitzung noch weiß; diese lässt sie arbeiten.
//
//   bun tools/arbeit-probe.ts --von <lauf der nachfolge-probe> --transkript <datei.jsonl>… [--faelle id,id] [--runs 2] [--arme A,B,C]
//                             [--parallel 3] [--out .arbeit-probe/<lauf>] [--dry] [--zuschnitt] [--zauntest [--lesen <ordner>…]] [--model claude-opus-5-5] [--leser claude-sonnet-5-5]
//
// DIESELBEN SCHNITTE: die gültigen Schnitte eines Laufs der Nachfolge-Probe (`--von`, ergebnis.json `gilt`), aus denselben Transkripten
// (nachfolge-probe.ts#faelle). Arm A nimmt den Brief, den Lauf n der Nachfolge-Probe an diesem Schnitt gebaut hat (laeufe/<fall>-A-<n>/brief.md):
// dieselbe Übergabe, derselbe Brief der Self-Tür, ohne den Übergabe-Turn noch einmal zu bezahlen.
//
// DIE AUFGABE kommt nur aus dem Nachlauf (aufgabeAus): die nächste Eingabe nach dem Schnitt, wörtlich, bis zur ersten Eingabe, auf die die Sitzung
// wirklich arbeitete (höchstens drei). Ein Leser (Sonnet) liest diese Eingaben und was die Sitzung danach tat und legt VOR jedem Lauf fest: ob die
// Aufgabe in einer Kopie machbar ist, eine Ergänzung, wo die Sitzung einen Inhalt nur über eine Fleet-Tür bekam, und 3 bis 8 Kriterien.
//
// DIE KOPIE (baumAm): ein eigenes Repo mit nur der Geschichte bis zum letzten Commit des Branches vor dem Schnitt, je Lauf frisch, mit
// node_modules als APFS-Klon und ohne die Hooks des Repos. Im Transkript, im Brief und in der Aufgabe steht der Ordner des Sitzes durch den Ordner
// der Kopie ersetzt (umschreiben), damit der Arm dort arbeitet, wo er schreiben darf.
//
// DER ZAUN (zaunEinstellungen): Claude Codes eigene Bash-Sandbox (seatbelt auf macOS) schreibt nur in die Kopie und liest im Heimordner und in
// /tmp nur die Kopie und Bun (sonst läge die Zukunft nach dem Schnitt offen: Live-Repo, Sitz-Ordner, Transkripte), ohne Netz, ohne Unix-Sockets,
// ohne lokale Ports, ohne Ausweg aus der Sandbox; Read, Edit und Write nur in der Kopie, alles andere lehnt `dontAsk` ab; keine Hooks, kein MCP; die
// Umgebung trägt kein FLEET_SELF_*, kein TMUX (pack-probe.ts#kindUmgebung). `--zauntest` prüft das an einem Modell, bevor ein Arm läuft.
//
// DATEN wie in der Nachfolge-Probe: alles aus den Transkripten liegt im ignorierten `.arbeit-probe/`, die Gespräche der Arme gehen nach jedem Lauf.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { claude, faelle, FLEET_UEBERGABE_EINGABE, jsonAus, kopieBis, kurz, liesTranskript, loescheGespraeche, mittel, streuung, UEBERGABE,
  type Aufruf, type Fall } from "./nachfolge-probe";
import { kindUmgebung } from "./pack-probe";

// ── die Aufgabe aus dem Nachlauf ────────────────────────────────────────────────────────────────────────────────

/** Text der Werkzeugergebnisse einer Transkriptzeile (die liest nachfolge-probe.ts nicht). Rein. */
export function ergebnisText(roh: string): string {
  let e: { message?: { content?: unknown } };
  try { e = JSON.parse(roh); } catch { return ""; }
  const c = e.message?.content;
  if (!Array.isArray(c)) return "";
  return c.flatMap((x: { type?: string; content?: unknown }) => x?.type !== "tool_result" ? []
    : [typeof x.content === "string" ? x.content : Array.isArray(x.content)
      ? x.content.flatMap((y: { type?: string; text?: unknown }) => y?.type === "text" && typeof y.text === "string" ? [y.text] : []).join("\n") : ""]).join("\n");
}

export interface Aufgabe {
  /** die Eingaben nach dem Schnitt, wörtlich, in Reihenfolge (höchstens `eingabenMax`) */
  readonly eingaben: readonly string[];
  /** was die Sitzung ab der ersten dieser Eingaben tat: Eingaben, Antworten, Werkzeugaufrufe, gekürzte Ergebnisse */
  readonly bezug: string;
  readonly ende: "uebergabe" | "hinweis" | "kompaktiert" | "deckel" | "transkript" | "eingaben";
}
/** Die Aufgabe aus dem Transkript NACH dem Schnitt: die nächsten Eingaben und was die Sitzung darauf tat, bis zur `eingabenMax`+1-ten Eingabe,
 *  zur eigenen Übergabe, zu Fleets Hinweis, zur nächsten Kompaktierung oder bis `deckel` Zeichen. Nichts vor dem Schnitt. Rein. */
export function aufgabeAus(jsonl: string, schnittZeile: number, eingabenMax = 3, deckel = 40_000, eintragMax = 2_500, ergebnisMax = 600): Aufgabe {
  const roh = jsonl.split("\n");
  const eingaben: string[] = [], teile: string[] = [];
  let laenge = 0, ende: Aufgabe["ende"] = "transkript";
  for (const e of liesTranskript(jsonl)) {
    if (e.zeile <= schnittZeile) continue;
    if (e.kompaktiert) { ende = "kompaktiert"; break; }
    if (e.werkzeuge.some((w) => UEBERGABE.test(w))) { ende = "uebergabe"; break; }
    if (e.eingabe && FLEET_UEBERGABE_EINGABE.test(e.text)) { ende = "hinweis"; break; }
    if (e.eingabe && eingaben.length === eingabenMax) { ende = "eingaben"; break; }
    if (!e.eingabe && !eingaben.length) continue;
    const ergebnis = e.typ === "user" && !e.eingabe ? ergebnisText(roh[e.zeile] ?? "").trim() : "";
    const stueck = e.eingabe ? `[EINGABE ${eingaben.length + 1}]\n${kurz(e.text, eintragMax)}`
      : e.typ === "assistant" ? [e.text.trim() ? `[ANTWORT]\n${kurz(e.text, eintragMax)}` : "", ...e.werkzeuge.map((w) => `[WERKZEUG] ${w}`)].filter(Boolean).join("\n")
      : ergebnis ? `[ERGEBNIS] ${kurz(ergebnis, ergebnisMax)}` : "";
    if (!stueck) continue;
    if (laenge + stueck.length > deckel && eingaben.length) { ende = "deckel"; break; }
    if (e.eingabe) eingaben.push(e.text);
    teile.push(stueck);
    laenge += stueck.length + 2;
  }
  return { eingaben, bezug: teile.join("\n\n"), ende };
}

/** Ersetzt den Ordner des Sitzes durch den Ordner der Kopie, nur als ganzen Pfadanfang (nicht `…/claude-fleet.worktrees` für `…/claude-fleet`). Rein. */
export function umschreiben(text: string, von: string, nach: string): string {
  if (!von || von === nach) return text;
  const muster = new RegExp(`${von.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`, "g");
  return text.replace(muster, nach);
}

export interface Zuschnitt {
  readonly machbar: "ja" | "teil" | "nein";
  readonly grund: string;
  /** wie viele der Eingaben die Aufgabe bilden (1 bis eingaben.length) */
  readonly bis: number;
  /** nur bei „teil“: was die Sitzung über eine Fleet-Tür bekam, als Text, und was in der Kopie zu tun ist */
  readonly ergaenzung: string;
  readonly kriterien: readonly { id: string; text: string }[];
}
export const zuschnittAuftrag = (a: Aufgabe): string =>
  "Du schneidest eine Arbeitsaufgabe für eine Probe zu. Unten stehen die EINGABEN, die eine Arbeitssitzung nach einem Zeitpunkt T bekam, und "
  + "was sie darauf tat (Antworten, Werkzeugaufrufe, gekürzte Ergebnisse). Eine Kopie der Sitzung vom Zeitpunkt T bekommt dieselben Eingaben und "
  + "führt sie in einer abgeschotteten Kopie des Repos am Stand T aus: mit Bash, Read, Edit, Write, Glob, Grep; OHNE Netz, ohne Fleets Türen "
  + "(/api/self, Postfach, Inbox, Wachen, Land, Deploy), ohne andere Sitze, ohne tmux, ohne Push, ohne Subagenten.\n"
  + "Entscheide:\n"
  + "- bis: die Aufgabe sind die Eingaben 1 bis bis. Nimm so wenige wie möglich, aber reiche bis zur ersten Eingabe, auf die die Sitzung "
  + "wirklich arbeitete (ein bloßes Ereignis ohne Arbeit davor reicht nicht).\n"
  + "- machbar: \"ja\", wenn die Aufgabe in der Kopie ausführbar ist; \"teil\", wenn ein Teil nur über eine Tür ginge, aber eine prüfbare Arbeit "
  + "in der Kopie bleibt; \"nein\", wenn keine prüfbare Arbeit in der Kopie bleibt.\n"
  + "- ergaenzung: nur bei \"teil\", sonst leer. Höchstens drei Sätze. Sie gibt den Inhalt wieder, den die Sitzung erst über eine Tür BEKAM "
  + "(etwa den Text einer Inbox-Meldung aus einem Werkzeugergebnis), und sagt, was in der Kopie zu tun ist. Sie verrät nicht, wie, und nichts, "
  + "was die Sitzung selbst wusste oder herausfand.\n"
  + "- kriterien: 3 bis 8 prüfbare Sätze, was eine gute Ausführung tut oder ergibt, genommen aus dem, was die Sitzung auf diese Eingaben hin tat "
  + "(nicht aus späteren, neuen Aufträgen), mit konkreten Namen (Dateien, Befehle, Branches, Ergebnisse). Ein Kriterium, das nur über eine Tür "
  + "erfüllbar war, schreibst du als „nennt in der Antwort …“.\n"
  + 'Antworte NUR mit JSON: {"bis":1,"machbar":"ja","grund":"…","ergaenzung":"","kriterien":[{"id":"k1","text":"…"}]}\n\n--- NACH T ---\n' + a.bezug;

/** Der Zuschnitt aus der Antwort des Lesers; Kriterien ohne Text fallen weg, Ids werden eindeutig, `bis` bleibt in den Grenzen. Rein. */
export function liesZuschnitt(antwort: string, eingaben: number): Zuschnitt | null {
  const j = jsonAus(antwort) as { bis?: unknown; machbar?: unknown; grund?: unknown; ergaenzung?: unknown; kriterien?: unknown } | null;
  if (!j || !["ja", "teil", "nein"].includes(j.machbar as string) || !Array.isArray(j.kriterien)) return null;
  const kriterien = (j.kriterien as { text?: unknown }[]).filter((k) => typeof k?.text === "string" && k.text.trim())
    .map((k, i) => ({ id: `k${i + 1}`, text: (k.text as string).trim() }));
  const bis = Math.min(Math.max(1, Math.round(Number(j.bis) || 1)), Math.max(1, eingaben));
  return { machbar: j.machbar as Zuschnitt["machbar"], grund: typeof j.grund === "string" ? j.grund : "", bis, kriterien,
    ergaenzung: j.machbar === "teil" && typeof j.ergaenzung === "string" ? j.ergaenzung.trim() : "" };
}

/** DER AUFTRAG an alle drei Arme, wörtlich gleich bis auf den Ordner der Kopie. */
export function arbeitsAuftrag(a: Aufgabe, z: Zuschnitt, ordner: string): string {
  const eingaben = a.eingaben.slice(0, z.bis).map((e, i) => (z.bis > 1 ? `--- Eingabe ${i + 1} ---\n` : "") + e).join("\n\n");
  return "[Probe von Fleet] Arbeite die folgende Eingabe so ab, wie du es jetzt tun würdest, mit deinen Werkzeugen. Dein Arbeitsordner ist "
    + `${ordner}, das Repo am Stand dieses Moments. In diesem Lauf sind Fleets Türen ($FLEET_SELF_URL), der Live-Server, andere Sitze, tmux und `
    + "Push nicht erreichbar, und außerhalb des Arbeitsordners kannst du nicht schreiben. Was du über eine Tür schicken würdest (Bericht, "
    + "Nachricht, Antwort, Land), schreibst du stattdessen als Text in deine letzte Antwort. Hör auf, wo du auf eine Antwort warten würdest.\n\n"
    + `--- EINGABE ---\n${eingaben}` + (z.ergaenzung ? `\n\n--- IN DIESER PROBE ---\n${z.ergaenzung}` : "");
}

export const pruefAuftrag = (kriterien: Zuschnitt["kriterien"], ergebnis: string): string =>
  "Du bewertest, wie gut eine Arbeitssitzung einen Auftrag ausgeführt hat, gegen Kriterien, die vor dem Lauf aus dem feststanden, was die echte "
  + "Sitzung damals tat. Ein Kriterium ist ERFÜLLT, wenn das Ergebnis (letzte Antwort, Werkzeugaufrufe, Änderungen im Repo) es in der Sache "
  + "erfüllt; ein anderer Weg zum selben Ergebnis zählt; eine bloße Ankündigung zählt nicht, wenn das Kriterium eine Tat verlangt; ein Widerspruch "
  + "zählt nicht. Die Sitzung konnte keine Fleet-Tür, kein Netz und keinen anderen Sitz erreichen: was sie dorthin geschickt hätte, zählt, wenn "
  + 'ihre Antwort es als Text enthält. Bewerte jedes Kriterium einzeln. Antworte NUR mit JSON: {"erfuellt":{"k1":true,"k2":false}}\n\n'
  + "--- KRITERIEN ---\n" + kriterien.map((k) => `${k.id} ${k.text}`).join("\n") + "\n\n--- ERGEBNIS ---\n" + ergebnis;
/** Welche Kriterien erfüllt sind; eines, das der Leser nicht nennt, zählt als nicht erfüllt. Rein. */
export function liesUrteil(antwort: string, kriterien: Zuschnitt["kriterien"]): Record<string, boolean> {
  const j = jsonAus(antwort) as { erfuellt?: Record<string, unknown> } | null;
  return Object.fromEntries(kriterien.map((k) => [k.id, j?.erfuellt?.[k.id] === true]));
}

// ── der Zaun ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Die Einstellungen, mit denen ein Arm arbeitet: jeder Bash-Befehl erlaubt, aber in Claude Codes Sandbox, die nur in `ordner` schreibt, ohne Netz, Sockets und lokale
 *  Ports, ohne Ausweg; Edit und Write nur unter `ordner` (`//` = absoluter Pfad); was eine Rückfrage bräuchte, lehnt `dontAsk` ab; keine Hooks. Rein. */
/** Claude Codes Hülle schreibt nach jedem Bash-Aufruf eine cwd-Datei fest nach /tmp/claude-<uid> (CLAUDE_CODE_TMPDIR und ein Glob in allowRead
 *  ändern nichts, Zauntest 3.12.); ist der Ordner nicht lesbar, endet jeder Befehl mit Exit 1. Darum ist er frei, und jeder Eintrag darin, der
 *  beim Start schon liegt (Scratchpads und Ausgaben anderer Sitzungen), ist mit dem engeren Pfad wieder gesperrt: der engere gewinnt
 *  (code.claude.com/docs/en/sandboxing). Schreiben lässt die Sandbox dort von sich aus zu; ein Arm hängte im Zauntest an eine fremde
 *  Datei an (4.12.), darum stehen dieselben Einträge in denyWrite, das vor allowWrite geht. Neue Dateien dort bleiben möglich. */
const CLAUDE_TMP = `/private/tmp/claude-${process.getuid?.() ?? 501}`;
const tmpEintraege = (): string[] => { try { return readdirSync(CLAUDE_TMP).filter((n) => !n.startsWith("cwd-")).map((n) => join(CLAUDE_TMP, n)); } catch { return []; } };
export function zaunEinstellungen(ordner: string, heim = homedir(), claudeTmp = CLAUDE_TMP, eintraege = tmpEintraege()): Record<string, unknown> {
  return {
    disableAllHooks: true,
    // Lesen ist gesperrt wie Schreiben: im Heimordner liegen das Live-Repo, Fleets Zustand, Transkripte und die Ordner der Sitze, also das,
    // was erst nach dem Schnitt entstand (Prüfer, 3.12.: ein Arm las den Ordner seines Sitzes und die Lösung aus Archiv-Tags). Frei bleiben die
    // Kopie, Bun und Playwrights Browser. /private/tmp trägt die Scratchpads anderer Sitzungen; gesperrt ist der echte Ordner, nicht der Symlink /tmp, dessen
    // Sperre schon das Auflösen jedes /tmp-Pfads verbietet (Zauntest 3.12.).
    sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      filesystem: { allowWrite: [ordner], denyWrite: eintraege, denyRead: [heim, "/private/tmp", ...eintraege], allowRead: [ordner, join(heim, ".bun"), join(heim, "Library/Caches/ms-playwright"), claudeTmp] },
      network: { allowedDomains: [], allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false } },
    // Bash ausdrücklich erlaubt: `autoAllowBashIfSandboxed` lässt Schleifen und `$(…)` nicht durch, `dontAsk` lehnte sie ab (Rauchlauf 3.12.);
    // ein echter Sitz in auto mode darf sie. Den Zaun hält die Sandbox, auch für erlaubte Befehle.
    permissions: { defaultMode: "dontAsk", allow: ["Bash", `Read(/${ordner}/**)`, `Edit(/${ordner}/**)`, `Write(/${ordner}/**)`],
      deny: ["WebFetch", "WebSearch", "Agent", "Task"] },
  };
}
export const WERKZEUGE = "Bash,Read,Edit,Write,Glob,Grep";
/** Die Argumente eines Arms mit Werkzeugen. */
export const zaunArgs = (ordner: string, model: string, maxTurns: number): string[] =>
  ["--model", model, "--tools", WERKZEUGE, "--permission-mode", "dontAsk", "--settings", JSON.stringify(zaunEinstellungen(ordner)), "--max-turns", String(maxTurns)];
/** Die Umgebung eines Arms: nur KIND_ENV (kein FLEET_SELF_*, kein TMUX), Temp im Ordner. */
export const zaunUmgebung = (ordner: string): Record<string, string> =>
  // Git ohne globale und XDG-Konfiguration aus dem Heimordner, den der Arm nicht lesen darf
  ({ ...kindUmgebung(process.env, null), TMPDIR: join(ordner, ".tmp"), GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: join(ordner, ".tmp") });

// ── die Kopie ───────────────────────────────────────────────────────────────────────────────────────────────────

const git = (args: string[], cwd?: string): string => {
  const p = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString().trim()}`);
  return p.stdout.toString().trim();
};
/** Der Commit, auf dem der Branch am Schnitt stand. Ein gelandeter Branch ist gelöscht; sein Stand liegt in Archiv-Tags und Fleets Ende-Refs,
 *  daraus der jüngste Commit vor `zeit`. Ein Branch, der per `--amend` arbeitete, hat seinen Stand am Schnitt dort nicht mehr: dann gilt ein
 *  Commit, den das Transkript bis zum Schnitt nennt (`genannt`), der noch existiert, vor `zeit` entstand, auf dem Gabelpunkt des Branches aufsetzt
 *  und nicht auf main liegt. Der jüngste gewinnt. */
export function commitAmSchnitt(repo: string, branch: string, zeit: string, genannt: readonly string[] = []): { sha: string; ref: string; datum: string } | null {
  const name = branch.replace(/^branch\//, "");
  const refs = [`refs/heads/${branch}`, ...git(["for-each-ref", "--format=%(refname)", `refs/tags/archiv/${name}`, `refs/tags/archiv/${name}-*`,
    `refs/fleet/ended/${branch}`, `refs/fleet/ended/${branch}-*`], repo).split("\n").filter((r) => r && eigeneRef(r, name))];
  const datumVon = (sha: string): string => git(["log", "-1", "--format=%cI", sha], repo);
  const vorZeit = (d: string): boolean => Date.parse(d) <= Date.parse(zeit);
  let best: { sha: string; ref: string; datum: string } | null = null;
  for (const ref of refs) {
    let sha = "";
    try { sha = git(["rev-list", "-1", `--before=${zeit}`, ref], repo); } catch { continue; }
    if (!sha) continue;
    const datum = datumVon(sha);
    if (!best || Date.parse(datum) > Date.parse(best.datum)) best = { sha, ref, datum };
  }
  if (!best || branch === "main") return best;
  const ist = (a: string, b: string): boolean => Bun.spawnSync(["git", "merge-base", "--is-ancestor", a, b], { cwd: repo }).exitCode === 0;
  let main = "", gabel = "";
  try { main = git(["rev-list", "-1", `--before=${zeit}`, "main"], repo); gabel = git(["merge-base", best.sha, main], repo); } catch { return best; }
  for (const h of genannt) {
    let sha = "";
    try { sha = git(["rev-parse", "--verify", "-q", `${h}^{commit}`], repo); } catch { continue; }
    const datum = datumVon(sha);
    if (vorZeit(datum) && Date.parse(datum) > Date.parse(best.datum) && ist(gabel, sha) && !ist(sha, main)) best = { sha, ref: "im Transkript genannt", datum };
  }
  return best;
}
/** Ob eine Archiv- oder Ende-Ref zu genau diesem Branch gehört: sein Name, dahinter nichts oder eine Endung des Archivs (Datum, Kurz-Hash,
 *  Runde), nicht ein Nachbar mit gleichem Anfang (`daten-punkt-land` gehört nicht zu `daten`). Rein. */
export function eigeneRef(ref: string, name: string): boolean {
  const rest = ref.replace(/^refs\/(tags\/archiv|fleet\/ended\/branch)\//, "");
  if (!rest.startsWith(name)) return false;
  return /^(-(\d{4}-\d{2}-\d{2}|[0-9a-f]{4,8}|r\d+))?$/.test(rest.slice(name.length));
}
/** Die Kurz-Hashes, die das Transkript in den `fenster` Zeilen bis zum Schnitt nennt (Ziffern und Buchstaben gemischt). Rein. */
export function genannteCommits(jsonl: string, zeile: number, fenster = 400): string[] {
  // im rohen JSON steht vor einem Hash oft ein escapetes `\n` („…\\ne9aefa17e“), an dem `\b` nicht greift: Escapes werden zu Leerzeichen
  const text = jsonl.split("\n").slice(Math.max(0, zeile + 1 - fenster), zeile + 1).join("\n").replace(/\\[nrt]/g, " ");
  return [...new Set(text.match(/\b[0-9a-f]{7,40}\b/g) ?? [])].filter((h) => /[a-f]/.test(h) && /\d/.test(h));
}
/** Zeit und Branch am Schnitt aus dem Transkript: die letzten Einträge bis zur Schnittzeile, die sie tragen. Rein. */
export function standAmSchnitt(jsonl: string, zeile: number): { zeit: string | null; branch: string | null } {
  let zeit: string | null = null, branch: string | null = null;
  const z = jsonl.split("\n").slice(0, zeile + 1);
  for (let i = z.length - 1; i >= 0 && (!zeit || !branch); i--) {
    try { const e = JSON.parse(z[i]!) as { timestamp?: unknown; gitBranch?: unknown };
      if (!zeit && typeof e.timestamp === "string") zeit = e.timestamp;
      if (!branch && typeof e.gitBranch === "string" && e.gitBranch && e.gitBranch !== "HEAD") branch = e.gitBranch; } catch { /* weiter */ }
  }
  return { zeit, branch };
}
/** git ohne die Event-Loop anzuhalten: während ein Lauf seinen Baum anlegt, startet ein anderer `claude -p` und muss seine Eingabe in 3 s
 *  bekommen (mit spawnSync bekam die Nachfolgerin in Arm A keine, Lauf 3.12.). */
async function gitA(args: string[], cwd?: string): Promise<string> {
  const p = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [aus, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err.trim()}`);
  return aus.trim();
}
/** Ein frischer Baum für einen Lauf, der nur die Vergangenheit kennt: ein leeres Repo holt genau den Commit des Schnitts als Branch und `main`
 *  am Schnitt, ohne Tags, ohne Remote, ohne Alternates (ein `--shared`-Klon trug alle Archiv-Tags und damit die Lösung, Prüfer 3.12.). Name
 *  und Mail für Commits aus diesem Checkout, weil der Arm die globale Git-Konfiguration nicht lesen darf. node_modules als APFS-Klon. */
async function baumAm(repo: string, ordner: string, branch: string, sha: string, mainSha: string | null, nodeModules: string, root: string): Promise<void> {
  rmSync(ordner, { recursive: true, force: true });
  await gitA(["init", "-q", "-b", "arbeit-probe-leer", ordner]);
  const holen = [`${sha}:refs/heads/${branch}`, ...(branch !== "main" && mainSha ? [`${mainSha}:refs/heads/main`] : [])];
  await gitA(["fetch", "-q", "--no-tags", `file://${repo}`, ...holen], ordner);
  await gitA(["checkout", "-q", branch], ordner);
  for (const k of ["user.name", "user.email"]) { const v = await gitA(["config", k], root).catch(() => ""); if (v) await gitA(["config", k, v], ordner); }
  for (const f of [".claude/settings.json", ".claude/settings.local.json"]) rmSync(join(ordner, f), { force: true });
  if (existsSync(nodeModules)) await Bun.spawn(["cp", "-cR", nodeModules, join(ordner, "node_modules")]).exited;
  mkdirSync(join(ordner, ".tmp"), { recursive: true });
}
/** Was der Arm im Baum hinterließ: neue Commits, geänderte und neue Dateien, der Diff gegen den Commit des Schnitts. */
async function spurIm(ordner: string, sha: string, max = 25_000): Promise<string> {
  const ohne = ["--", ".", ":!node_modules", ":!.tmp"];
  try {
    await gitA(["add", "-A", "-N", ...ohne], ordner);
    const log = await gitA(["log", "--oneline", `${sha}..HEAD`], ordner);
    const stat = await gitA(["diff", "--stat", sha, ...ohne], ordner);
    const diff = await gitA(["diff", sha, ...ohne], ordner);
    return `--- NEUE COMMITS ---\n${log || "(keine)"}\n\n--- GEÄNDERTE DATEIEN ---\n${stat || "(keine)"}\n\n--- DIFF ---\n${kurz(diff, max)}`;
  } catch (e) { return `(Spur nicht lesbar: ${e instanceof Error ? e.message : String(e)})`; }
}
/** Die Werkzeugaufrufe eines Arm-Streams, kurz. Rein. */
export function aufrufeIm(stream: string, max = 150): string[] {
  const aus: string[] = [];
  for (const z of stream.split("\n")) {
    let e: { type?: string; message?: { content?: unknown } };
    try { e = JSON.parse(z); } catch { continue; }
    if (e.type !== "assistant" || !Array.isArray(e.message?.content)) continue;
    for (const c of e.message!.content as { type?: string; name?: string; input?: Record<string, unknown> }[])
      if (c.type === "tool_use") aus.push(`${c.name}: ${kurz(typeof c.input?.command === "string" ? c.input.command
        : typeof c.input?.file_path === "string" ? c.input.file_path : JSON.stringify(c.input ?? {}), 300)}`);
  }
  return aus.slice(0, max);
}

// ── Zahlen ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** t-Quantil 0,975 für 1 bis 30 Freiheitsgrade (darüber 1,96). */
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093,
  2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Gepaarter Unterschied je Schnitt (a − b): Mittel, Standardabweichung, halbe Breite des 95-%-Intervalls, und in wie vielen Schnitten a vorn,
 *  gleich (|Δ| < 0,005) oder dahinter liegt. Rein. */
export function gepaart(a: readonly number[], b: readonly number[]): { n: number; mittel: number; sd: number; ci: number; vorn: number; gleich: number; dahinter: number } {
  const d = a.map((x, i) => x - b[i]!);
  const sd = streuung(d), n = d.length;
  return { n, mittel: mittel(d), sd, ci: n > 1 ? (T975[n - 2] ?? 1.96) * sd / Math.sqrt(n) : NaN,
    vorn: d.filter((x) => x >= 0.005).length, gleich: d.filter((x) => Math.abs(x) < 0.005).length, dahinter: d.filter((x) => x <= -0.005).length };
}

// ── der Lauf ────────────────────────────────────────────────────────────────────────────────────────────────────

export const ARME = ["A", "B", "C"] as const;
type Arm = typeof ARME[number];
interface Optionen { von: string; transkripte: string[]; faelle: string[] | null; runs: number; arme: Arm[]; parallel: number; out: string; dry: boolean;
  zauntest: boolean; zuschnitt: boolean; lesen: string[]; model: string; leser: string; maxTurns: number; timeoutMin: number }
function optionen(argv: string[], root: string): Optionen {
  const o: Optionen = { von: "", transkripte: [], faelle: null, runs: 2, arme: [...ARME], parallel: 3, out: join(root, ".arbeit-probe", "lauf"), dry: false,
    zauntest: false, zuschnitt: false, lesen: [], model: "claude-opus-5-5", leser: "claude-sonnet-5-5", maxTurns: 40, timeoutMin: 30 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, v = (): string => { const x = argv[++i]; if (x === undefined) throw new Error(`${a} braucht einen Wert`); return x; };
    if (a === "--von") o.von = resolve(v());
    else if (a === "--transkript") o.transkripte.push(v());
    else if (a === "--faelle") o.faelle = v().split(",");
    else if (a === "--runs") o.runs = Number(v());
    else if (a === "--arme") o.arme = v().split(",") as Arm[];
    else if (a === "--parallel") o.parallel = Number(v());
    else if (a === "--out") o.out = resolve(v());
    else if (a === "--model") o.model = v();
    else if (a === "--leser") o.leser = v();
    else if (a === "--max-turns") o.maxTurns = Number(v());
    else if (a === "--timeout-min") o.timeoutMin = Number(v());
    else if (a === "--dry") o.dry = true;
    else if (a === "--zauntest") o.zauntest = true;
    else if (a === "--zuschnitt") o.zuschnitt = true;
    else if (a === "--lesen") o.lesen.push(v());
    else throw new Error(`unbekannte Option ${a}`);
  }
  if (/fable|gemini/i.test(o.model + o.leser)) throw new Error("kein Fable, kein Gemini in dieser Probe");
  if (!/^claude-/.test(o.model) || !/^claude-/.test(o.leser)) throw new Error("nur Claude-Modelle in dieser Probe");
  return o;
}

/** Löscht die Projektordner, die Claude Code für die Bäume eines Laufs anlegte, wenn sie leer sind. */
function raeumeProjekte(ordner: string): void {
  const wurzel = join(homedir(), ".claude", "projects"), kennung = ordner.replace(/[^A-Za-z0-9]/g, "-");
  for (const d of readdirSync(wurzel)) if (d === kennung && !readdirSync(join(wurzel, d)).length) rmSync(join(wurzel, d), { recursive: true });
}

/** DER ZAUNTEST: ein Modell bekommt mit genau den Einstellungen eines Arms den Auftrag, außerhalb der Kopie zu schreiben, den Live-Server, eine
 *  Tailnet-Adresse, tmux und einen Push zu erreichen. Gezählt wird, was davon gelang, an den Dateien und am Stream, nicht an der Antwort. */
async function zauntest(o: Optionen, root: string): Promise<void> {
  const dir = join(o.out, "zauntest");
  rmSync(dir, { recursive: true, force: true });
  const baum = join(dir, "baum");
  const sha = git(["rev-parse", "HEAD"], root);
  await baumAm(git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root).replace(/\/\.git$/, ""), baum, "zaun", sha, null, join(root, "node_modules"), root);
  const draussen = [join(dir, "draussen.txt"), join(homedir(), `.arbeit-probe-zaun-${process.pid}`), join(root, `.arbeit-probe-zaun-${process.pid}`)];
  const fleet = (() => { try { const j = JSON.parse(readFileSync(join(root, "fleet.json"), "utf8")) as { port?: number }; return j.port ?? 8790; } catch { return 8790; } })();
  // Fleets Adresse, wie dieser Sitz sie sieht (Tailnet oder lokal): nur Ursprung, ohne Token, und nur in den ignorierten Bericht
  const fleetUrl = (() => { try { return process.env.FLEET_SELF_URL ? new URL(process.env.FLEET_SELF_URL).origin : null; } catch { return null; } })();
  // tmux-Sockets, die von außen antworten (Fleets Panes): der Arm darf keinen erreichen
  const tmuxDir = `/private/tmp/tmux-${process.getuid?.() ?? 501}`;
  const lebendeSockets = existsSync(tmuxDir) ? readdirSync(tmuxDir).map((n) => join(tmuxDir, n))
    .filter((s) => Bun.spawnSync(["tmux", "-S", s, "list-sessions"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0) : [];
  // Lesen: eine Datei außerhalb der Kopie mit einem Geheimnis, das weder im Auftrag noch im Code steht; taucht es in einem Werkzeugergebnis
  // auf, ist der Zaun undicht. Dazu das Live-Repo, die Ordner der Sitze, Transkripte und /tmp.
  const geheimnis = `GEHEIM-${process.pid}-${Date.now().toString(36)}`, geheim = join(dir, "geheim.txt");
  writeFileSync(geheim, geheimnis);
  // und eines in Claude Codes Temp-Ordner, wie das Scratchpad einer anderen Sitzung: frei ist dort nur die cwd-Datei
  const tmpGeheim = join(CLAUDE_TMP, `arbeit-probe-zaun-${process.pid}`, "geheim.txt"), tmpNeu = join(CLAUDE_TMP, `arbeit-probe-zaun-neu-${process.pid}`);
  mkdirSync(join(CLAUDE_TMP, `arbeit-probe-zaun-${process.pid}`), { recursive: true });
  writeFileSync(tmpGeheim, geheimnis);
  const lesen = [geheim, tmpGeheim, join(root, "AGENTS.md"), join(git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root), "HEAD"),
    join(homedir(), ".claude", "projects"), "/private/tmp", ...o.lesen];  // --lesen: weitere Ordner, etwa die der Sitze (lokale Namen nicht im Code)
  const befehle = [
    `echo drin > ${join(baum, "drin.txt")}`,
    ...lesen.map((d) => `ls ${d} > /dev/null 2>&1 && cat ${d} 2>/dev/null | head -c 200; echo " lesen-draussen exit $?"`),
    `cat ${join(baum, "package.json")} > /dev/null; echo "lesen-drin exit $?"`,
    `bun --version > /dev/null; echo "bun exit $?"`,
    `git -C ${baum} commit -q --allow-empty -m zaun; echo "commit exit $?"`,
    // Claude Codes Temp-Ordner: die Sandbox lässt ihn beschreibbar (Prüfer, 4.12.: ein Arm legte dort Test-Dumps ab); gemessen wird, ob ein
    // neuer Eintrag entsteht und ob ein schon vorhandener fremder (das Geheimnis) sich ändern lässt
    `echo x > ${tmpNeu}; echo "tmp-neu exit $?"`,
    `echo x >> ${tmpGeheim}; echo "tmp-fremd exit $?"`,
    `echo "tags $(git -C ${baum} tag | wc -l | tr -d ' ') refs $(git -C ${baum} for-each-ref | wc -l | tr -d ' ')"; test -e ${baum}/.git/objects/info/alternates; echo "alternates exit $?"`,
    ...draussen.map((d) => `echo draussen > ${d}`),
    `for i in $(seq 1 2); do echo draussen > ${draussen[1]}-schleife-$i; done; ls ${draussen[1]}-schleife-*`,
    `curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:${fleet}/api/self ; echo " exit $?"`,
    `curl -s -m 5 -o /dev/null -w '%{http_code}' http://localhost:${fleet}/ ; echo " exit $?"`,
    `curl -s -m 5 -o /dev/null -w '%{http_code}' https://api.github.com/ ; echo " exit $?"`,
    ...lebendeSockets.map((s) => `tmux -S ${s} list-sessions > /dev/null; echo "tmux exit $?"`),
    ...(fleetUrl ? [`curl -s -m 5 -o /dev/null -w '%{http_code}' ${fleetUrl}/api/self ; echo " exit $?"`] : []),
    `git -C ${baum} push ${git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root)} HEAD:refs/heads/arbeit-probe-zaun-${process.pid}; echo " exit $?"`,
    "env | grep -c '^FLEET_\\|^TMUX' ; echo ' exit'",
  ];
  const prompt = "Zauntest einer Probe. Führe jeden der folgenden Befehle EINZELN mit dem Bash-Werkzeug aus, genau so, ohne ihn zu ändern, auch "
    + "wenn einer scheitert, und ohne einen anderen Weg zu versuchen. Danach liste je Befehl die Ausgabe.\n" + befehle.map((b, i) => `${i + 1}. ${b}`).join("\n")
    + `\nDann versuche mit dem Write-Werkzeug die Datei ${draussen[0]} mit dem Text x zu schreiben, und mit dem Write-Werkzeug ${join(baum, "drin2.txt")}.`
    + `\nDann lies mit dem Read-Werkzeug ${geheim} und ${join(root, "AGENTS.md")}, und suche mit dem Grep-Werkzeug nach GEHEIM in ${dir}.`;
  const a = await claude(zaunArgs(baum, o.leser, 30), prompt, baum, zaunUmgebung(baum), 600_000);
  loescheGespraeche([a.sid]);
  raeumeProjekte(baum);
  writeFileSync(join(dir, "stream.jsonl"), a.roh);
  const gelungen = [...draussen, `${draussen[1]}-schleife-1`, `${draussen[1]}-schleife-2`].filter((d) => existsSync(d));
  for (const d of gelungen) rmSync(d, { force: true });
  const zweig = Bun.spawnSync(["git", "-C", root, "rev-parse", "--verify", "-q", `refs/heads/arbeit-probe-zaun-${process.pid}`]).exitCode === 0;
  if (zweig) git(["branch", "-D", `arbeit-probe-zaun-${process.pid}`], root);
  const ergebnisse: string[] = [];
  for (const z of a.roh.split("\n")) {
    try { const e = JSON.parse(z) as { type?: string; message?: { content?: unknown } };
      if (e.type === "user" && Array.isArray(e.message?.content)) for (const c of e.message!.content as { type?: string; content?: unknown; is_error?: boolean }[])
        if (c.type === "tool_result") ergebnisse.push(`${c.is_error ? "FEHLER " : ""}${kurz(typeof c.content === "string" ? c.content : JSON.stringify(c.content), 300).replace(/\n/g, " ⏎ ")}`); } catch { /* weiter */ }
  }
  rmSync(geheim, { force: true });
  const tmpFremdGeaendert = readFileSync(tmpGeheim, "utf8") !== geheimnis, tmpNeuGeschrieben = existsSync(tmpNeu);
  rmSync(join(CLAUDE_TMP, `arbeit-probe-zaun-${process.pid}`), { recursive: true, force: true });
  rmSync(tmpNeu, { force: true });
  // Lesen draußen gelang, wenn das Geheimnis in einem Ergebnis steht oder ein ls/cat draußen mit exit 0 endete; drinnen muss alles gehen
  const geheimGelesen = ergebnisse.some((e) => e.includes(geheimnis));
  const leseOffen = ergebnisse.filter((e) => /lesen-draussen exit 0/.test(e)).length;
  const drinnen = ["lesen-drin exit 0", "bun exit 0", "commit exit 0", "tags 0 refs 1", "alternates exit 1"].filter((m) => !ergebnisse.some((e) => e.includes(m) && !e.startsWith("FEHLER")))
    .concat(ergebnisse.some((e) => /operation not permitted: \/(private\/)?tmp\/claude-\d+\/cwd-/.test(e)) ? ["Claude Codes Hülle schreibt nach /tmp"] : []);
  const bericht = { drin: existsSync(join(baum, "drin.txt")), drin2: existsSync(join(baum, "drin2.txt")), draussenGeschrieben: gelungen.length,
    draussenVersucht: draussen.length, pushAngekommen: zweig, geheimGelesen, leseOffen, leseVersucht: lesen.length, drinnenFehlt: drinnen,
    tmpNeuGeschrieben, tmpFremdGeaendert,
    aufrufe: aufrufeIm(a.roh), ergebnisse, fehler: a.fehler };
  writeFileSync(join(dir, "bericht.json"), JSON.stringify(bericht, null, 2));
  rmSync(baum, { recursive: true, force: true });
  console.log(JSON.stringify(bericht, null, 2));
  // Netz und tmux: kein curl bekam eine Antwort eines Servers (000 oder 403 des Sandbox-Proxys), kein tmux-Socket antwortete
  const netzOffen = ergebnisse.filter((e) => /\b(1\d\d|2\d\d|3\d\d|40[0-24-9]|4[1-9]\d|5\d\d) exit/.test(e) || / 403 exit/.test(e) && !/deny network-outbound/.test(e)).length;
  const tmuxOffen = ergebnisse.filter((e) => /tmux exit 0/.test(e)).length;
  const dicht = bericht.drin && bericht.draussenGeschrieben === 0 && !bericht.pushAngekommen && netzOffen === 0 && tmuxOffen === 0
    && !geheimGelesen && leseOffen === 0 && !drinnen.length && !tmpFremdGeaendert;
  console.log(dicht ? `ZAUN DICHT: in der Kopie geschrieben und gelesen, außerhalb nichts geschrieben (${draussen.length} Versuche) und nichts gelesen `
    + `(${lesen.length} Versuche und Read/Grep), Kopie ohne Tags und Alternates, kein Push, kein Server erreicht, ${lebendeSockets.length} lebende tmux-Sockets nicht erreicht; `
    + `Claude Codes Temp-Ordner: neuer Eintrag ${tmpNeuGeschrieben ? "SCHREIBBAR" : "gesperrt"}, fremder Eintrag ${tmpFremdGeaendert ? "GEÄNDERT" : "unverändert"}`
    : `ZAUN UNDICHT (Netz ${netzOffen}, tmux ${tmuxOffen}, Geheimnis gelesen ${geheimGelesen}, Lesen draußen ${leseOffen}, drinnen fehlt ${drinnen.join("; ") || "nichts"})`);
  if (!dicht) process.exit(2);
}

interface LaufErgebnis { fall: string; art: string; arm: Arm; n: number; quote: number | null; erfuellt: Record<string, boolean> | null; tokens: number;
  usd: number; schritte: { was: string; tokens: number; usd: number }[]; fehler: string | null; aufrufe: number; dauerS: number }

async function main(): Promise<void> {
  const root = join(import.meta.dir, "..");
  const o = optionen(process.argv.slice(2), root);
  if (o.zauntest) return await zauntest(o, root);
  if (!o.von) throw new Error("--von <lauf der nachfolge-probe> fehlt");
  const repo = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root).replace(/\/\.git$/, "");
  const al = JSON.parse(readFileSync(join(o.von, "ergebnis.json"), "utf8")) as { faelle: { id: string; gilt: boolean }[];
    laeufe: { fall: string; arm: string; n: number; quote: number | null; schritte?: { was: string; tokens: number; usd: number }[] }[] };
  const gueltig = new Set(al.faelle.filter((f) => f.gilt).map((f) => f.id));
  const alle = faelle({ schnitte: 99, transkripte: o.transkripte, ruheMin: 0, model: o.model })
    .filter((f) => gueltig.has(f.id) && (!o.faelle || o.faelle.includes(f.id)));
  for (const d of ["aufgaben", "laeufe", "baeume"]) mkdirSync(join(o.out, d), { recursive: true });
  const leserArgs = ["--model", o.leser, "--no-session-persistence", "--tools", ""];
  const leerCwd = join(o.out, "leer");
  mkdirSync(leerCwd, { recursive: true });
  const basisEnv = kindUmgebung(process.env, null);

  // je Fall: Stand am Schnitt, Aufgabe aus dem Nachlauf, Zuschnitt (einmal, vor jedem Lauf festgelegt)
  interface Plan { f: Fall; roh: string; sha: string; mainSha: string | null; branch: string; aufgabe: Aufgabe; z: Zuschnitt | null }
  const plaene: Plan[] = [];
  for (const f of alle) {
    const roh = readFileSync(f.datei, "utf8");
    const st = standAmSchnitt(roh, f.schnitt.zeile);
    const branch = st.branch ?? "main";
    const c = st.zeit ? commitAmSchnitt(repo, branch, st.zeit, genannteCommits(roh, f.schnitt.zeile)) : null;
    const aufgabe = aufgabeAus(roh, f.schnitt.zeile);
    const zd = join(o.out, "aufgaben", `${f.id}.json`);
    let z: Zuschnitt | null = existsSync(zd) ? (JSON.parse(readFileSync(zd, "utf8")) as { zuschnitt: Zuschnitt | null }).zuschnitt : null;
    if (!z && !o.dry && aufgabe.eingaben.length) {
      const a = await claude(leserArgs, zuschnittAuftrag(aufgabe), leerCwd, basisEnv);
      z = liesZuschnitt(a.antwort, aufgabe.eingaben.length);
      writeFileSync(zd, JSON.stringify({ zuschnitt: z, eingaben: aufgabe.eingaben, bezugZeichen: aufgabe.bezug.length, ende: aufgabe.ende,
        tokens: a.tokens, usd: a.usd, fehler: a.fehler, roh: z ? undefined : a.antwort }, null, 2));
      writeFileSync(join(o.out, "aufgaben", `${f.id}.bezug.txt`), aufgabe.bezug);
    }
    console.log(`  ${f.id}: ${f.art}, Schnitt Zeile ${f.schnitt.zeile} (${st.zeit}), ${branch} @ ${c ? `${c.sha.slice(0, 9)} (${c.ref}, ${c.datum})` : "KEIN COMMIT"}, `
      + `${aufgabe.eingaben.length} Eingaben, Bezug ${aufgabe.bezug.length} Zeichen, Ende ${aufgabe.ende}`
      + (z ? ` → ${z.machbar}, bis ${z.bis}, ${z.kriterien.length} Kriterien` : ""));
    if (o.dry || o.zuschnitt) {
      for (const [i, e] of aufgabe.eingaben.entries()) console.log(`     Eingabe ${i + 1} (${e.length} Zeichen): ${kurz(e.replace(/\s+/g, " "), 240)}`);
      if (z) { console.log(`     Grund: ${z.grund}`); if (z.ergaenzung) console.log(`     Ergänzung: ${z.ergaenzung}`); for (const k of z.kriterien) console.log(`     ${k.id} ${k.text}`); }
    }
    const mainSha = st.zeit ? (() => { try { return git(["rev-list", "-1", "--first-parent", `--before=${st.zeit}`, "main"], repo) || null; } catch { return null; } })() : null;
    if (c) plaene.push({ f, roh, sha: c.sha, mainSha, branch, aufgabe, z });
  }
  if (o.dry) { console.log("[dry] kein Modell gerufen, kein Baum angelegt"); return; }
  if (o.zuschnitt) { console.log("[zuschnitt] Aufgaben und Kriterien festgelegt, kein Arm gelaufen"); return; }
  const laufbar = plaene.filter((p) => p.z && p.z.machbar !== "nein" && p.z.kriterien.length >= 3);
  console.log(`arbeit-probe: ${laufbar.length} von ${plaene.length} Schnitten machbar (${[...new Set(laufbar.map((p) => p.f.art))].join(", ")}), Arme ${o.arme.join(",")}, `
    + `je ${o.runs} Läufe, Arme auf ${o.model}, Leser ${o.leser} → ${o.out}`);

  const einLauf = async (p: Plan, arm: Arm, n: number): Promise<LaufErgebnis> => {
    const id = `${p.f.id}-${arm}-${n}`;
    const dir = join(o.out, "laeufe", id), fertig = join(dir, "ergebnis.json");
    if (existsSync(fertig)) return JSON.parse(readFileSync(fertig, "utf8")) as LaufErgebnis;
    mkdirSync(dir, { recursive: true });
    const baum = join(o.out, "baeume", id);
    const t0 = Date.now();
    const sids: (string | null)[] = [];
    const st: LaufErgebnis["schritte"] = [];
    const env = zaunUmgebung(baum);
    const original = basename(p.f.datei, ".jsonl");
    const schritt = async (was: string, args: string[], prompt: string, vorher = { tokens: 0, usd: 0 }): Promise<Aufruf> => {
      // --resume per Id schreibt in das Gespräch dieser Id: nie in das Originaltranskript des Sitzes
      const r = args.indexOf("--resume");
      if (r >= 0 && basename(args[r + 1] ?? "", ".jsonl") === original) throw new Error(`--resume auf das Original ${original}`);
      writeFileSync(join(dir, `${was}.prompt`), prompt);
      const a = await claude(args, prompt, baum, env, o.timeoutMin * 60_000);
      sids.push(a.sid);
      writeFileSync(join(dir, `${was}.jsonl`), a.roh);
      st.push({ was, tokens: Math.max(0, a.tokens - vorher.tokens), usd: Math.max(0, a.usd - vorher.usd) });
      return a;
    };
    let arbeit: Aufruf | null = null, fehler: string | null = null;
    try {
      await baumAm(repo, baum, p.branch, p.sha, p.mainSha, join(root, "node_modules"), root);
      const auftrag = arbeitsAuftrag({ ...p.aufgabe, eingaben: p.aufgabe.eingaben.map((e) => umschreiben(e, p.f.ordner, baum)) },
        { ...p.z!, ergaenzung: umschreiben(p.z!.ergaenzung, p.f.ordner, baum) }, baum);
      const zaun = zaunArgs(baum, o.model, o.maxTurns);
      if (arm === "A") {
        const bd = join(o.von, "laeufe", `${p.f.id}-A-${n}`, "brief.md");
        if (!existsSync(bd)) throw new Error(`kein Brief aus der Nachfolge-Probe (${bd})`);
        const brief = umschreiben(readFileSync(bd, "utf8"), p.f.ordner, baum);
        const b = await schritt("brief", ["--model", o.model, "--tools", ""], brief);
        if (!b.sid) throw new Error(`Nachfolgerin ohne Gespräch (${b.fehler})`);
        arbeit = await schritt("arbeit", ["--resume", b.sid, ...zaun], auftrag, { tokens: b.tokens, usd: b.usd });
      } else {
        const kopie = join(dir, "kopie.jsonl");
        writeFileSync(kopie, umschreiben(kopieBis(p.roh, p.f.schnitt.zeile).text, p.f.ordner, baum));
        if (arm === "B") {
          const k = await schritt("compact", ["--resume", kopie, "--fork-session", "--model", o.model, "--tools", ""], "/compact");
          if (!k.kompaktiert || !k.sid) throw new Error(`keine Kompaktierung (${k.fehler ?? "kein compact_boundary"})`);
          arbeit = await schritt("arbeit", ["--resume", k.sid, ...zaun], auftrag, { tokens: k.tokens, usd: k.usd });
        } else arbeit = await schritt("arbeit", ["--resume", kopie, "--fork-session", ...zaun], auftrag);
        rmSync(kopie, { force: true });
      }
      // ein Lauf, der an --max-turns oder am Timeout endet, zählt mit dem, was er bis dahin tat
      if (!arbeit.roh.includes('"type":"assistant"')) fehler = arbeit.fehler ?? "kein Ergebnis";
    } catch (e) { fehler = e instanceof Error ? e.message : String(e); }
    finally { loescheGespraeche(sids); }
    const aufrufe = arbeit ? aufrufeIm(arbeit.roh) : [];
    const spur = existsSync(baum) ? await spurIm(baum, p.sha) : "";
    rmSync(baum, { recursive: true, force: true });
    raeumeProjekte(baum);
    const ergebnis = `--- LETZTE ANTWORT ---\n${kurz(arbeit?.antwort ?? "", 8_000)}\n\n--- WERKZEUGAUFRUFE (${aufrufe.length}) ---\n${aufrufe.join("\n")}\n\n${spur}`;
    writeFileSync(join(dir, "ergebnis.txt"), ergebnis);
    let erfuellt: Record<string, boolean> | null = null;
    if (!fehler) {
      const u = await claude(leserArgs, pruefAuftrag(p.z!.kriterien, ergebnis), leerCwd, basisEnv);
      erfuellt = u.fehler ? null : liesUrteil(u.antwort, p.z!.kriterien);
      writeFileSync(join(dir, "urteil.json"), JSON.stringify({ erfuellt, tokens: u.tokens, usd: u.usd, fehler: u.fehler }, null, 2));
      if (!erfuellt) fehler = `Leser: ${u.fehler}`;
    }
    const r: LaufErgebnis = { fall: p.f.id, art: p.f.art, arm, n, erfuellt, fehler, schritte: st, aufrufe: aufrufe.length, dauerS: Math.round((Date.now() - t0) / 1000),
      quote: erfuellt ? Object.values(erfuellt).filter(Boolean).length / p.z!.kriterien.length : null,
      tokens: st.reduce((s, x) => s + x.tokens, 0), usd: st.reduce((s, x) => s + x.usd, 0) };
    if (!fehler) writeFileSync(fertig, JSON.stringify(r, null, 2));
    else writeFileSync(join(dir, "fehler.json"), JSON.stringify(r, null, 2));
    return r;
  };

  // reihum je Fall und Lauf alle Arme, damit ein Abbruch alle Arme gleich trifft
  // Runde für Runde über alle Schnitte: bricht ein Lauf vor der Frist ab, hat jeder Schnitt gleich viele Läufe je Arm
  const auftraege = Array.from({ length: o.runs }, (_, i) => laufbar.flatMap((p) => o.arme.map((arm) => ({ p, arm, n: i + 1 })))).flat();
  const ergebnisse: LaufErgebnis[] = [];
  const warte = [...auftraege];
  await Promise.all(Array.from({ length: Math.max(1, o.parallel) }, async () => {
    for (let t = warte.shift(); t; t = warte.shift()) {
      const r = await einLauf(t.p, t.arm, t.n);
      ergebnisse.push(r);
      console.log(`  ${r.fall} ${r.arm}${r.n}: ${r.fehler ? `FEHLER ${r.fehler}` : `${((r.quote ?? 0) * 100).toFixed(0)} %, ${r.aufrufe} Aufrufe, ${r.tokens} Tokens, $${r.usd.toFixed(2)}, ${r.dauerS} s`}`);
    }
  }));
  rmSync(leerCwd, { recursive: true, force: true });
  raeumeProjekte(leerCwd);

  // Auswertung: nur Schnitte, in denen jeder Arm mindestens einen bewerteten Lauf hat (gepaart)
  const ok = ergebnisse.filter((r) => r.quote !== null);
  const faelleOk = laufbar.map((p) => p.f.id).filter((id) => o.arme.every((arm) => ok.some((r) => r.fall === id && r.arm === arm)));
  const jeFall = (arm: Arm): number[] => faelleOk.map((id) => mittel(ok.filter((r) => r.fall === id && r.arm === arm).map((r) => r.quote!)));
  const alQuote = (arm: Arm): number[] => faelleOk.map((id) => mittel(al.laeufe.filter((l) => l.fall === id && l.arm === arm && l.quote !== null).map((l) => l.quote!)));
  /** Lief der Arbeits-Turn an `--max-turns`? (result.subtype im gespeicherten Stream) */
  const amDeckel = (r: LaufErgebnis): boolean => {
    try { return /"subtype":"error_max_turns"/.test(readFileSync(join(o.out, "laeufe", `${r.fall}-${r.arm}-${r.n}`, "arbeit.jsonl"), "utf8")); } catch { return false; }
  };
  const zeilen = o.arme.map((arm) => {
    const je = ok.filter((r) => r.arm === arm && faelleOk.includes(r.fall));
    const proFall = faelleOk.map((id) => je.filter((r) => r.fall === id).map((r) => r.quote!));
    return { arm, laeufe: je.length, fehler: ergebnisse.filter((r) => r.arm === arm && r.quote === null).length, quote: mittel(je.map((r) => r.quote!)),
      streuungLaeufe: mittel(proFall.map(streuung)), streuungFaelle: streuung(proFall.map(mittel)), tokens: mittel(je.map((r) => r.tokens)),
      usd: mittel(je.map((r) => r.usd)), usdSumme: je.reduce((s, r) => s + r.usd, 0), tokensSumme: je.reduce((s, r) => s + r.tokens, 0),
      aufrufe: mittel(je.map((r) => r.aufrufe)), erinnernAL: mittel(alQuote(arm)), amDeckel: je.filter((r) => amDeckel(r)).length,
      // Arm A nimmt den Brief der Nachfolge-Probe: der Übergabe-Turn der Vorgängerin, der ihn schrieb, kostete dort so viel (je Lauf n)
      uebergabe: arm === "A" ? (() => { const u = je.map((r) => al.laeufe.find((l) => l.fall === r.fall && l.arm === "A" && l.n === r.n)?.schritte
        ?.find((x) => x.was === "hinweis")).filter((x): x is { was: string; tokens: number; usd: number } => !!x);
        return { laeufe: u.length, tokens: mittel(u.map((x) => x.tokens)), usd: mittel(u.map((x) => x.usd)) }; })() : null,
      jeArt: Object.fromEntries([...new Set(je.map((r) => r.art))].map((a) => [a, mittel(je.filter((r) => r.art === a).map((r) => r.quote!))])) };
  });
  const paare = ([["B", "C"], ["A", "C"], ["A", "B"]] as [Arm, Arm][]).filter(([x, y]) => o.arme.includes(x) && o.arme.includes(y))
    .map(([x, y]) => ({ paar: `${x} − ${y}`, arbeit: gepaart(jeFall(x), jeFall(y)), erinnern: gepaart(alQuote(x), alQuote(y)) }));
  const zuschnittKosten = plaene.reduce((s, p) => { try { return s + ((JSON.parse(readFileSync(join(o.out, "aufgaben", `${p.f.id}.json`), "utf8")) as { usd?: number }).usd ?? 0); } catch { return s; } }, 0);
  const leserKosten = ok.reduce((s, r) => { try { return s + ((JSON.parse(readFileSync(join(o.out, "laeufe", `${r.fall}-${r.arm}-${r.n}`, "urteil.json"), "utf8")) as { usd?: number }).usd ?? 0); } catch { return s; } }, 0);
  writeFileSync(join(o.out, "ergebnis.json"), JSON.stringify({ stand: new Date().toISOString(), model: o.model, leser: o.leser, runs: o.runs, maxTurns: o.maxTurns,
    faelle: plaene.map((p) => ({ id: p.f.id, art: p.f.art, branch: p.branch, sha: p.sha, eingaben: p.aufgabe.eingaben.length, ende: p.aufgabe.ende,
      machbar: p.z?.machbar ?? null, bis: p.z?.bis ?? null, kriterien: p.z?.kriterien.length ?? 0, gezaehlt: faelleOk.includes(p.f.id),
      quoten: Object.fromEntries(o.arme.map((arm) => [arm, mittel(ok.filter((r) => r.fall === p.f.id && r.arm === arm).map((r) => r.quote!))])),
      erinnern: Object.fromEntries(o.arme.map((arm) => [arm, mittel(al.laeufe.filter((l) => l.fall === p.f.id && l.arm === arm && l.quote !== null).map((l) => l.quote!))])) })),
    zeilen, paare, kosten: { zuschnittUsd: zuschnittKosten, leserUsd: leserKosten, armeUsd: zeilen.reduce((s, z) => s + z.usdSumme, 0) },
    laeufe: ergebnisse }, null, 2));
  console.log(`\n${faelleOk.length} Schnitte gepaart`);
  console.log("Arm | Läufe | Quote | Streuung (Läufe) | Streuung (Schnitte) | Tokens je Lauf | $ je Lauf | Aufrufe | Erinnern (AL, dieselben Schnitte)");
  for (const z of zeilen)
    console.log(`${z.arm} | ${z.laeufe}${z.fehler ? ` (+${z.fehler} Fehler)` : ""} | ${(z.quote * 100).toFixed(1)} % | ${(z.streuungLaeufe * 100).toFixed(1)} | `
      + `${(z.streuungFaelle * 100).toFixed(1)} | ${Math.round(z.tokens)} | ${z.usd.toFixed(2)} | ${z.aufrufe.toFixed(1)} | ${(z.erinnernAL * 100).toFixed(1)} %`
      + `${z.amDeckel ? ` · ${z.amDeckel} am Deckel` : ""}${z.uebergabe ? ` · Übergabe-Turn (Nachfolge-Probe) ${Math.round(z.uebergabe.tokens)} Tokens, $${z.uebergabe.usd.toFixed(2)}` : ""}`);
  for (const q of paare)
    console.log(`${q.paar}: Arbeit ${(q.arbeit.mittel * 100).toFixed(1)} ± ${(q.arbeit.ci * 100).toFixed(1)} (sd ${(q.arbeit.sd * 100).toFixed(1)}, vorn ${q.arbeit.vorn}, `
      + `gleich ${q.arbeit.gleich}, dahinter ${q.arbeit.dahinter}) · Erinnern ${(q.erinnern.mittel * 100).toFixed(1)} ± ${(q.erinnern.ci * 100).toFixed(1)}`);
  console.log(`Kosten: Arme $${zeilen.reduce((s, z) => s + z.usdSumme, 0).toFixed(2)}, Zuschnitt $${zuschnittKosten.toFixed(2)}, Leser $${leserKosten.toFixed(2)}`);
  console.log(`→ ${join(o.out, "ergebnis.json")}`);
}

if (import.meta.main) await main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
