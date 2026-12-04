// A SEAT'S OWN agy CONVERSATION, FOUND BY IDENTITY — the small module behind server.ts#AGY_HARNESS's
// `conversation` and `context` seams (the same two seams codex and pi drive). The format is
// measured, not invented: _material/agy-format.md (2026-11-21, two live seats). Everything the
// measurement does not name answers "kein Gespräch gefunden" (null), never a guess — a seat whose
// conversation cannot be NAMED keeps the empty view it always had, and a wrong transcript never
// shows instead.
//
// §A, THE IDENTITY (never newest-by-mtime): the state's antigravity-cli folder holds the SQLite
// index conversation_summaries.db (WAL — opened readonly with a short busy_timeout, never
// ?immutable=1, which would ignore the -wal and hide a running conversation before its checkpoint;
// fallback history.jsonl) naming conversation_id, workspace_uris and parent_conversation_id. A
// seat's conversation is a MAIN one (parent_conversation_id ""), in ITS folder (workspace_uris as
// file:// URIs), and CREATED after the seat opened — created >= openedAt - 5000, read from the
// transcript's FIRST step, because the index's own creation column is unmeasured. Two survivors in
// the window are ambiguity, not a licence: exactly one, or null.
// §B, THE FILE: brain/<id>/.system_generated/logs/transcript_full.jsonl (avoids truncated_fields),
// fallback transcript.jsonl. The context level is the newest PLANNER_RESPONSE's
// input_tokens + cache_read_tokens (server/conversation-read.ts#agyUsedTokens).
//
// Pure reads only: this module never writes a byte into the state it reads — on Linux that state is
// the seat's own fence home, on the Mac the person's own ~/.gemini.
import { Database } from "bun:sqlite";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { agyUsedTokens } from "./conversation-read";

// the conversation_id is a UUID (§A) — the one shape that may build a path here or ride a start line
export const agyIdOk = (conversationId: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId);

// the transcript file of ONE pinned conversation id: the id names its folder, so no mtime and no
// recency ever takes part. Not the measured UUID form, or a path a sessionId must not build: no
// file, never a guess.
export function agyTranskriptDatei(cliDir: string, conversationId: string): string | null {
  if (!agyIdOk(conversationId)) return null;
  const logs = `${cliDir}/brain/${conversationId}/.system_generated/logs`;
  for (const name of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const file = `${logs}/${name}`;
    try { if (statSync(file).isFile()) return file; } catch { /* next name */ }
  }
  return null;
}

// workspace_uris carries file:// URIs (`["file:///Users/someone/claude-fleet"]`): compared decoded
// and EXACT — a prefix match would tie a seat to every conversation of its parent folders. A BROKEN
// URI ("file:///p/100%zz": decodeURIComponent raises URIError on a malformed escape) is no folder:
// it matches nothing and throws nothing — this runs inside the tick.
const uriPfad = (u: string): string | null => {
  if (!u.startsWith("file://")) return u;
  try { return decodeURIComponent(u.slice("file://".length)); } catch { return null; }
};
const imOrdner = (workspaces: string[], cwd: string): boolean => workspaces.some((w) => uriPfad(w) === cwd);

interface AgyKandidat { id: string; workspaces: string[] }

// THE INDEX (§A). Readonly, 500 ms busy timeout, and any failure — no file, no table, a column the
// measurement does not name, a longer lock — hands over to the measured fallback below. A readable
// db that names no matching row is a real "none", not a failure: no fallback re-ask on top.
function kandidatenDb(cliDir: string): AgyKandidat[] | null {
  let db: InstanceType<typeof Database> | null = null;
  try {
    db = new Database(`${cliDir}/conversation_summaries.db`, { readonly: true });
    db.exec("PRAGMA busy_timeout = 500");
    const rows = db.query("SELECT conversation_id, workspace_uris, parent_conversation_id FROM conversation_summaries").all() as
      { conversation_id?: unknown; workspace_uris?: unknown; parent_conversation_id?: unknown }[];
    const out: AgyKandidat[] = [];
    for (const r of rows) {
      if (typeof r.conversation_id !== "string") continue;
      if (r.parent_conversation_id !== "") continue; // main conversations only: subagents get their own id
      let workspaces: string[] = [];
      if (typeof r.workspace_uris === "string" && r.workspace_uris.trim() !== "") {
        try {
          const w: unknown = JSON.parse(r.workspace_uris);
          if (Array.isArray(w)) workspaces = w.filter((x): x is string => typeof x === "string");
        } catch { /* unparseable: matches no folder, exactly like an absent one */ }
      }
      out.push({ id: r.conversation_id, workspaces });
    }
    return out;
  } catch {
    return null;
  } finally {
    if (db !== null) try { db.close(); } catch { /* best effort */ }
  }
}

// THE FALLBACK (§A): one row per prompt, { timestamp, workspace, conversationId }. A conversation's
// creation is its FIRST row. The file spans a whole state's history (on the Mac the person's every
// folder), so only the last AGY_HISTORIE_BYTES are read — a candidate must be created after the
// seat opened anyway, and that part of the file is the newest part. history names no parent: a
// subagent conversation surfacing here makes its window ambiguous (null), never a wrong pick.
const AGY_HISTORIE_BYTES = 8 * 1024 * 1024;
function kandidatenHistorie(cliDir: string): AgyKandidat[] | null {
  let text: string;
  let fd: number | null = null;
  try {
    fd = openSync(`${cliDir}/history.jsonl`, "r");
    const size = statSync(`${cliDir}/history.jsonl`).size;
    const from = Math.max(0, size - AGY_HISTORIE_BYTES);
    const buf = Buffer.alloc(size - from);
    const n = readSync(fd, buf, 0, buf.length, from);
    text = buf.toString("utf8", 0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) try { closeSync(fd); } catch { /* best effort */ }
  }
  const first = new Map<string, AgyKandidat>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let row: { timestamp?: unknown; workspace?: unknown; conversationId?: unknown };
    try { row = JSON.parse(line) as typeof row; } catch { continue; }
    if (typeof row.conversationId !== "string" || first.has(row.conversationId)) continue;
    first.set(row.conversationId, { id: row.conversationId,
      workspaces: typeof row.workspace === "string" ? [row.workspace] : [] });
  }
  return [...first.values()];
}

// the conversation's creation is its transcript's FIRST step (§A; the index's own creation column is
// unmeasured). The head alone is read: a transcript grows to megabytes, its first line does not.
// No created_at, no parseable first line — no conversation.
function ersteSchrittZeit(file: string): number | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(64 * 1024);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const line = buf.toString("utf8", 0, n).split("\n", 1)[0] ?? "";
    const row = JSON.parse(line) as Record<string, unknown>;
    if (typeof row.created_at !== "string") return null;
    const at = Date.parse(row.created_at);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) try { closeSync(fd); } catch { /* best effort */ }
  }
}

export interface AgyGespraech { id: string; transcript: string; createdAt: number }

// the slack §A names: the seat opened at `openedAt`, agy creates the conversation at its first
// prompt — always after that, minus clock skew between Fleet's clock and agy's own timestamps.
const AGY_BIND_SLACK_MS = 5000;
// bounds the disk work only (one tiny head read per candidate); it never decides. More survivors
// than one are ambiguity anyway.
const AGY_KANDIDATEN_MAX = 50;

// DER PROZESS-KNOTEN AM MAC (Fix-Auftrag 1, gemessen von der Orchestratorin 22.11., agy 1.5.x): dort teilen sich ALLE
// agy-Läufe des Personen-Homes dasselbe ~/.gemini — auch das Terminal der Person im selben Ordner. Die Lock-Dateien in
// presence/ sind 0 Byte groß; was den lebenden Gesprächs-Prozess trägt, ist das OFFENE HANDLE: der lebende agy hält
// seine Lock-Datei offen, lsof -t nannte dafür genau eine PID (Befehl agy, Kind der zsh der Pane, Enkel von tmux), für
// ein beendetes Gespräch niemanden. Also fragt sitzProzess nach dem HALTER (lsof -t <datei>, kurze Zeitgrenze; scheitert
// lsof, hängt es oder nennt es nichts: keine Bindung) und bindet nur, wenn GENAU EIN Halter im Prozessbaum der Pane
// liegt — zwei eigene oder ein fremder Halter bleiben ungebunden, wie bisher. `eigeneProzesse` ist der Prozessbaum der
// Pane (server.ts#paneBaumPids); der Aufrufer reicht ihn nur dort, wo der Zustandsordner nicht schon privat ist (am
// Linux-Zaun gehört er dem Sitz allein, da zählt nur §A) — und nur, solange die Pane steht: ohne Baum bindet nichts.
// Die Halter-Abfrage ist einspeisbar (halterVon); der Standard fragt lsof asynchron mit Zeitgrenze — der Tick blockiert
// höchstens eine Zeitgrenze lang, alle Kandidaten gleichzeitig.
const AGY_LSOF_MS = 2000;
const LSOF_PFAD = "/usr/sbin/lsof";
/** ein lsof-Lauf mit Zeitgrenze: seine Ausgabe und sein Ende, oder null, wenn er nicht startete oder hing */
export async function lsofLauf(args: string[]): Promise<{ out: string; rc: number } | null> {
  try {
    // by its full path where the system keeps it: a server started with a PATH without /usr/sbin (launchd, a test kit) would
    // otherwise find no lsof and bind nothing
    // -O: no helper children (a hung mount cannot leave one holding the pipe); the read itself is bounded too, then SIGKILL
    const proc = Bun.spawn([existsSync(LSOF_PFAD) ? LSOF_PFAD : "lsof", "-O", ...args], { stdout: "pipe", stderr: "ignore", timeout: AGY_LSOF_MS, killSignal: "SIGKILL" });
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const frist = new Promise<null>((r) => { uhr = setTimeout(() => r(null), AGY_LSOF_MS + 500); });
    const ergebnis = await Promise.race([Promise.all([new Response(proc.stdout).text(), proc.exited]), frist]);
    clearTimeout(uhr);
    if (ergebnis === null) { try { proc.kill("SIGKILL"); } catch { /* already gone */ } return null; }
    return { out: ergebnis[0], rc: ergebnis[1] };
  } catch {
    return null; // lsof fehlt oder startet nicht
  }
}
export async function lsofHalter(file: string): Promise<number[]> {
  const lauf = await lsofLauf(["-t", file]);
  // nichts gefunden (lsof meldet das mit 1), getötet, gescheitert oder nicht gestartet: kein Halter, keine Bindung, nie ein Rat
  if (!lauf || lauf.rc !== 0) return [];
  return [...new Set(lauf.out.split("\n").map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

async function sitzProzess(id: string, cliDir: string, eigene: ReadonlySet<number>,
  halterVon: (file: string) => Promise<number[]>): Promise<boolean> {
  let halter: number[];
  try { halter = await halterVon(`${cliDir}/presence/${id}.lock`); }
  catch { return false; } // eine Abfrage, die selbst wirft, knüpft nicht
  return halter.length === 1 && eigene.has(halter[0]!);
}

/** der Sitzs eigene Hauptgespräch in seinem Ordner, nach dem Öffnen entstanden — oder null; mit
 *  `eigeneProzesse` (der Prozessbaum der Pane) nur, was sich über GENAU EINEN Halter im eigenen Baum
 *  knüpfen lässt (halterVon einspeisbar, Standard lsofHalter) */
export async function agyGespraech(o: { cliDir: string; cwd: string; openedAt: number;
  eigeneProzesse?: ReadonlySet<number>; halterVon?: (file: string) => Promise<number[]> }): Promise<AgyGespraech | null> {
  const kandidaten = kandidatenDb(o.cliDir) ?? kandidatenHistorie(o.cliDir);
  if (!kandidaten) return null;
  const grenze = o.openedAt - AGY_BIND_SLACK_MS;
  // §A zuerst (pur, ohne Prozess): Ordner, Transkript, Erstellzeit — was hier fällt, kostet keine Abfrage
  const imFenster: { id: string; file: string; erstellt: number }[] = [];
  for (const k of kandidaten.filter((k) => imOrdner(k.workspaces, o.cwd)).slice(0, AGY_KANDIDATEN_MAX)) {
    const file = agyTranskriptDatei(o.cliDir, k.id);
    if (!file) continue; // without a transcript there is nothing Fleet can read, whatever the index says
    const erstellt = ersteSchrittZeit(file);
    if (erstellt === null || erstellt < grenze) continue;
    imFenster.push({ id: k.id, file, erstellt });
  }
  if (!imFenster.length) return null;
  if (!o.eigeneProzesse) {
    // am Linux-Zaun ist der Zustandsordner des Sitzes allein: §A entscheidet, genau einer oder keiner
    return imFenster.length === 1 ? { id: imFenster[0]!.id, transcript: imFenster[0]!.file, createdAt: imFenster[0]!.erstellt } : null;
  }
  // ein fremdes Gespräch (das Terminal der Person, ein anderer agy-Aufruf) knüpft nicht an den eigenen
  // Prozess: die Halter-Frage geht an alle Überlebenden gleichzeitig, der Tick zahlt eine Zeitgrenze, nie n
  const halterVon = o.halterVon ?? lsofHalter;
  const gefundene = (await Promise.all(imFenster.map(async (e) =>
    ({ ...e, eigener: await sitzProzess(e.id, o.cliDir, o.eigeneProzesse!, halterVon) }))))
    .filter((e) => e.eigener);
  // exactly one — a second seat's conversation in the same window stays unread rather than guessed
  return gefundene.length === 1 ? { id: gefundene[0]!.id, transcript: gefundene[0]!.file, createdAt: gefundene[0]!.erstellt } : null;
}

/** DAS NACHBINDEN (Mac, Slot 1 am 23.11.): derselbe agy-Prozess beginnt nach `/login` oder einem neuen Gespräch von Hand
 *  ein neues Gespräch, und die gebundene Kennung nennt dann eines, das niemand mehr schreibt. Ein neues Gespräch kommt nur,
 *  wenn der eigene Prozessbaum die Lock des gebundenen NICHT mehr hält und die eines anderen Gesprächs des Ordners hält,
 *  genau eines, nach denselben Regeln wie die erste Bindung (agyGespraech). Hält er die alte noch, ist nichts eindeutig
 *  oder fehlt der Baum (der Linux-Zaun, eine verschwundene Pane): null, die alte Bindung bleibt. */
export async function agyNachbindung(o: { cliDir: string; cwd: string; openedAt: number; gebunden: string;
  eigeneProzesse?: ReadonlySet<number>; halterVon?: (file: string) => Promise<number[]> }): Promise<AgyGespraech | null> {
  if (!o.eigeneProzesse || !agyIdOk(o.gebunden)) return null;
  const halterVon = o.halterVon ?? lsofHalter;
  if (await sitzProzess(o.gebunden, o.cliDir, o.eigeneProzesse, halterVon)) return null;
  const neu = await agyGespraech(o);
  return neu && neu.id !== o.gebunden ? neu : null;
}

// THE CONTEXT LEVEL, tail-read under the same bounded contract as codex's readCodexContext: the
// NEWEST parseable PLANNER_RESPONSE names the numerator (input + cache read, one line, both
// counters), a torn last line is walked past. A parseable response without usable counters is
// absence — walking back would serve an older turn's level as the current one.
const AGY_SCHWANZ_BYTES = 512 * 1024;
export function readAgyKontext(file: string, size: number): number | null {
  const from = Math.max(0, size - AGY_SCHWANZ_BYTES);
  let text: string;
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(size - from);
    const n = readSync(fd, buf, 0, buf.length, from);
    text = buf.toString("utf8", 0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) try { closeSync(fd); } catch { /* best effort */ }
  }
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"PLANNER_RESPONSE"')) continue;
    let row: Record<string, unknown>;
    try { row = JSON.parse(lines[i]!) as typeof row; }
    catch { continue; } // torn first tail line — walk back to the completed one
    if (row.type !== "PLANNER_RESPONSE" || row.source !== "MODEL") continue;
    const used = agyUsedTokens(row);
    if (used !== null) return used;
    return null;
  }
  return null;
}
