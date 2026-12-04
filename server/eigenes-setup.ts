// EIN SITZ IM EIGENEN SETUP (Owner 23.10. ~22:00: „[Zitat entfernt]“
// ). Ein Claude-Sitz ohne stehende Rolle, dessen Ordner nicht zu Fleets Repo gehört (server.ts#fleetBaumVon),
// startet wie ein `claude`, das sein Nutzer im selben Ordner von Hand startet. Fleet legt nur dazu, was es selbst braucht: die Pane,
// den PATH, `--session-id`/`--resume` und `FLEET_SELF_*`. Modell, Effort, Rechte, Bibliothek, Profil und Fernsteuerung kommen nur
// auf die Zeile, wenn sie am Sitz gewählt sind. Kein Listenschnitt, kein erzwungener permission-mode, keine Rollenzuschnitte
// (--tools, Notizbuch-Umleitung, Excludes). Sitze in Fleets eigenem Repo, Lanes und die Orchestratorin bleiben, wie sie sind.
//
// DER LISTENSCHNITT IST DIE LISTE DES OWNERS (Karte 3eddb803): Namen von seiner Maschine, darum nicht mehr in server.ts, sondern in der
// lokalen Bindung, gelesen wie Fleets andere lokale Dateien (`~/.config/claude-fleet/…`, Pfad über FLEET_LIST_CUT_FILE). Wer die Datei
// nicht hat, bekommt keinen Schnitt.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ClaudeStartRole } from "./session-start";

export type SessionListRole = "lane" | "main" | "orchestrator";
export type SessionListFrom = "user-command" | "fleet-command" | "synced-skill" | "bundled" | "user-agent";
export interface ListCutEntry { readonly name: string; readonly from: SessionListFrom; readonly keep?: readonly SessionListRole[] }

const FROM: readonly SessionListFrom[] = ["user-command", "fleet-command", "synced-skill", "bundled", "user-agent"];
const ROLES: readonly SessionListRole[] = ["lane", "main", "orchestrator"];
// der Name landet in --settings (JSON), in `--disallowedTools 'Agent(<name>)'` und in einer Zeile am Systemprompt: nur dieser Zeichensatz
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/;

/** Die Einträge einer Bindungsdatei, oder der Grund, warum sie keine sind. Rein. */
export function listCutFrom(raw: unknown): { ok: true; entries: ListCutEntry[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: "the list cut is no JSON array" };
  const entries: ListCutEntry[] = [];
  for (const [i, e] of raw.entries()) {
    const r = typeof e === "object" && e !== null ? e as Record<string, unknown> : null;
    if (!r || typeof r.name !== "string" || !NAME_RE.test(r.name)) return { ok: false, error: `entry ${i}: name missing or outside the charset` };
    if (typeof r.from !== "string" || !FROM.includes(r.from as SessionListFrom)) return { ok: false, error: `entry ${i}: from must be one of ${FROM.join(", ")}` };
    if (r.keep !== undefined && !(Array.isArray(r.keep) && r.keep.every((k) => typeof k === "string" && ROLES.includes(k as SessionListRole))))
      return { ok: false, error: `entry ${i}: keep must list roles of ${ROLES.join(", ")}` };
    entries.push({ name: r.name, from: r.from as SessionListFrom, ...(r.keep ? { keep: r.keep as SessionListRole[] } : {}) });
  }
  return { ok: true, entries };
}

/** Die Bindungsdatei, bei jedem Aufruf neu gelesen (ein Eintrag kommt ohne Neustart zurück). Keine Datei = kein Schnitt;
 *  eine kaputte Datei = kein Schnitt und ihr Grund in `error`. */
export function readListCut(path: string): { entries: ListCutEntry[]; error: string | null } {
  if (!existsSync(path)) return { entries: [], error: null };
  try {
    const got = listCutFrom(JSON.parse(readFileSync(path, "utf8")));
    return got.ok ? { entries: got.entries, error: null } : { entries: [], error: `${path}: ${got.error}` };
  } catch (e) {
    return { entries: [], error: `${path}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Startet dieser Spawn im eigenen Setup? Nur Claude, nur ein Sitz ohne stehende Rolle, nur außerhalb von Fleets Repo. Rein. */
export function eigenesSetup(f: { claude: boolean; role: ClaudeStartRole | null; fleetRepo: boolean }): boolean {
  return f.claude && f.role === "generic" && !f.fleetRepo;
}

// WAS FLEET IM EIGENEN SETUP NOCH SETZT, je Flag mit Grund: die Setup-Ansicht zeigt genau diese Zeilen (server.ts#fassungFleetStart)
export const EIGENES_SETUP_MINIMUM: readonly { readonly was: string; readonly warum: string }[] = [
  { was: "a terminal pane in your folder (tmux) with the environment of your login shell; the folder of the `claude` Fleet starts comes first in PATH",
    warum: "so Fleet can show the session, keep it alive and find `claude`, and you have in it what your terminal has" },
  { was: "--session-id or --resume", warum: "this id is how Fleet finds the conversation again, measures how full it is and continues it after a restart" },
  { was: "FLEET_SELF_TOKEN, FLEET_SELF_SLOT, FLEET_SELF_URL in the environment", warum: "the session's pass to Fleet: mailbox, handover and replies" },
  // the read rules of the owner's key (server/session-start.ts#keyReadDeny); their sentence (server/rechte.ts#SCHLUESSEL_SATZ) only beside other text
  { was: "deny rules in --settings against reading Fleet's fleet.json and .env, and, where Fleet adds other text to the system prompt, one sentence that says so",
    warum: "the owner's key in them opens every door of Fleet; the rules stop a plain read, a script that opens the file itself gets past them" },
];
export const EIGENES_SETUP_SATZ = "Own setup: this session starts like a `claude` you start yourself in this folder — with your "
  + "settings, skills, agents, rules and MCP servers. Fleet takes nothing away and adds only the following.";

/** DIE GITIGNORIERTEN DATEIEN EINES WORKTREES nach Claude Codes `.worktreeinclude` (code.claude.com/docs/en/worktrees, „Copy gitignored
 *  files into worktrees“): `.gitignore`-Syntax, kopiert wird nur, was ein Muster trifft UND gitignoriert ist. null = das Repo hat keine
 *  `.worktreeinclude`; Pfade relativ zum Repo. */
export async function worktreeIncludeFiles(root: string): Promise<string[] | null> {
  if (!existsSync(`${root}/.worktreeinclude`)) return null;
  const run = async (args: string[], stdin?: string): Promise<{ code: number; out: string }> => {
    const p = Bun.spawn(["git", "-C", root, ...args], { stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin), stdout: "pipe", stderr: "ignore" });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { code, out };
  };
  const matched = await run(["ls-files", "--others", "--ignored", "-z", `--exclude-from=${root}/.worktreeinclude`]);
  const candidates = matched.code === 0 ? matched.out.split("\0").filter(Boolean) : [];
  if (!candidates.length) return [];
  // check-ignore: exit 0 = at least one is ignored, 1 = none
  const ignored = await run(["check-ignore", "--stdin", "-z"], `${candidates.join("\0")}\0`);
  return ignored.code === 0 ? ignored.out.split("\0").filter(Boolean) : [];
}

/** IST DIESE DATEI DIE BINDUNG EINER FLEET (Fleet-Lead 2.12., Fixrunde 1 D2)? Die `.env` im Zustandsordner einer Fleet nennt ihre Adressen
 *  und kann ein Credential tragen. Eine Datei, die eine davon IST oder Byte für Byte einer gleicht, ist die Bindung oder eine Kopie von
 *  ihr: Fleet kopiert sie in keinen Baum, in welchem Repo sie auch liegt. So fällt ein Fehler in die geschlossene Richtung — scheitert
 *  git und Fleet erkennt sein eigenes Repo nicht, kommt die Bindung trotzdem nirgends hin. `zustandsOrdner`: die Ordner, deren `.env` zählt.
 *  WAS FLEET NICHT LESEN KANN, GILT ALS BINDUNG (Fixrunde 2): die Datei selbst, oder eine `.env` in einem der Ordner, die da ist und sich
 *  nicht lesen lässt. Nur ein Ordner ohne `.env` sagt „hier keine“. */
export function istBindung(datei: string, zustandsOrdner: readonly string[]): boolean {
  let bytes: Buffer;
  try { bytes = readFileSync(datei); } catch { return true; }
  return zustandsOrdner.some((ordner) => {
    try { return readFileSync(`${ordner}/.env`).equals(bytes); }
    catch (e) { return (e as NodeJS.ErrnoException).code !== "ENOENT"; }
  });
}

/** DER HAUPTCHECKOUT EINES BAUMS, GELESEN STATT GEFRAGT (Fixrunde 2): `.git` ist im Hauptcheckout ein Ordner und in einem verknüpften
 *  Worktree eine Datei, die auf `<Hauptcheckout>/.git/worktrees/<name>` zeigt. Kein git-Aufruf, die Antwort hält also auch, wenn git
 *  scheitert oder nicht antwortet. Geglaubt wird sie nur in die geschlossene Richtung (server.ts#privatesGeruestFuer: wer hier etwas
 *  Falsches hinschreibt, bekommt höchstens keine `.env`). null = weder das eine noch das andere. */
export function hauptcheckoutVon(baum: string): string | null {
  try {
    if (lstatSync(`${baum}/.git`).isDirectory()) return baum;
    const ziel = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(`${baum}/.git`, "utf8"))?.[1];
    const voll = ziel ? resolve(baum, ziel) : "";
    const i = voll.lastIndexOf("/.git/worktrees/");
    return i > 0 ? voll.slice(0, i) : null;
  } catch { return null; }
}

/** STEHT DIESER ORDNER? Nur „es gibt ihn nicht“ ist ein Nein; was sich nicht prüfen lässt, steht. */
export function ordnerSteht(ordner: string): boolean {
  try { lstatSync(ordner); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ENOENT"; }
}

/** KOPIERT DIE DATEIEN VON `.worktreeinclude` in einen Worktree wie `cp -a`: Modus, Zeiten und Symlinks bleiben (ein Link wird nicht
 *  aufgelöst, auch nicht einer aus dem Repo hinaus), was im Worktree schon liegt, bleibt. Ein eigener Prozess (tar | tar), damit ein
 *  node_modules mit 10⁴ Dateien den Server nicht anhält; der Start wartet auf das Ergebnis. COPYFILE_DISABLE: macOS' tar legt sonst
 *  ._-Dateien für erweiterte Attribute dazu. Gibt zurück, wie viele Pfade kopiert wurden. */
export async function kopiereWorktreeInclude(root: string, ziel: string, dateien: readonly string[]): Promise<number> {
  const fehlt = (await Promise.all(dateien.map((f) => lstat(`${ziel}/${f}`).then(() => null, () => f)))).filter((f): f is string => f !== null);
  if (!fehlt.length) return 0;
  const env = { ...process.env, COPYFILE_DISABLE: "1" };
  const pack = Bun.spawn(["tar", "-c", "-f", "-", "--null", "-T", "-"], { cwd: root, env,
    stdin: new TextEncoder().encode(`${fehlt.join("\0")}\0`), stdout: "pipe", stderr: "pipe" });
  const aus = Bun.spawn(["tar", "-x", "-p", "-f", "-"], { cwd: ziel, env, stdin: pack.stdout, stdout: "ignore", stderr: "pipe" });
  const [a, b, fa, fb] = await Promise.all([pack.exited, aus.exited, new Response(pack.stderr).text(), new Response(aus.stderr).text()]);
  if (a !== 0 || b !== 0) throw new Error(`.worktreeinclude: tar ${a}/${b} ${(fa + fb).trim().slice(0, 200)}`);
  return fehlt.length;
}

// WAS FLEET IM EIGENEN SETUP MITGIBT (Owner 23.10. ~22:30: „[Zitat entfernt]“
// ): standardmäßig nichts. Jede Zugabe ist eine Wahl an der Tür und steht als eigene Zeile „[Zitat entfernt]“, mit dem Namen
// des Türfelds; ohne Wahl ist der Text genau MITGEGEBEN_NICHTS. Ein Pack landet hier nur als seine MCP-Server auf der Zeile, darum heißt
// seine Zeile `mcp`. Die Übergabe-Schwelle steht nicht hier: sie kann sich nach dem Start ändern und hat ihren Abschnitt „schwelle“.
export const MITGEGEBEN_NICHTS = "nothing";

// DER BERECHTIGUNGSMODUS ALS WAHL AN DER TÜR (Feld `permissionMode`, Claude Codes eigener Name): die Werte, die `claude --help` (2.1.309)
// für `--permission-mode` nennt. Ohne Wahl setzt Fleet im eigenen Setup keinen, und es gilt der Default des Nutzers.
export const PERMISSION_MODES = ["acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan"] as const;
export type PermissionModeWahl = typeof PERMISSION_MODES[number];
/** Von eng nach weit: ein Modus weiter vorn fragt mehr (server/sitz-reise.ts: die Tür nimmt nie einen weiteren als den der Öffnerin). */
export const MODUS_RANG: readonly PermissionModeWahl[] = ["plan", "manual", "dontAsk", "acceptEdits", "auto", "bypassPermissions"];
/** Fragt der Modus weniger als manual (oder kennt der Rang ihn nicht)? Eine Datei aus fremder Hand darf nicht weiter als manual starten (Stück 5, Punkt 6). */
export const weiterAlsManual = (m: string | null | undefined): boolean => { const r = MODUS_RANG.findIndex((x) => x === m); return r < 0 || r > MODUS_RANG.indexOf("manual"); };
export function permissionModeDerTuer(v: unknown): { ok: true; wahl: PermissionModeWahl | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, wahl: null };
  return typeof v === "string" && (PERMISSION_MODES as readonly string[]).includes(v) ? { ok: true, wahl: v as PermissionModeWahl }
    : { ok: false, error: `permissionMode must be one of ${PERMISSION_MODES.join(", ")}` };
}
export interface EigenesSetupWahl {
  readonly model: string | null; readonly effort: string | null; readonly permissionMode: PermissionModeWahl | null; readonly rechte: string | null; readonly profil: string | null;
  /** ein Purpose, den die Tür als Text bekam (server/agentmd.ts#purposeDerTuer) */
  readonly purpose?: boolean;
  readonly bibliothek: boolean | readonly string[]; readonly notizbuch: "aus" | "branch" | null; readonly remote: boolean; readonly packMcp: readonly string[];
  readonly autoModeEnvironment: boolean; readonly tools: readonly string[] | null;
  /** die Einträge der Person für den Klassifizierer, die die Tür wählte (server/klassifizierer.ts) */
  readonly klassifizierer?: readonly string[] | null;
}

/** Je Zugabe eine Zeile, in der Reihenfolge der Türfelder; leer = nichts gewählt. Rein. */
export function eigenesSetupGewaehlt(o: EigenesSetupWahl): string[] {
  return [
    o.model ? `model: ${o.model}` : null,
    o.effort ? `effort: ${o.effort}` : null,
    o.permissionMode ? `permissionMode: ${o.permissionMode}` : null,
    o.tools ? `tools: ${o.tools.join(", ") || "no built-in tools"}` : null,
    o.rechte ? `rechte: ${o.rechte}` : null,
    Array.isArray(o.bibliothek) ? `bibliothek: ${o.bibliothek.join(", ")}` : o.bibliothek ? "bibliothek: on" : null,
    o.profil ? `profil: ${o.profil}` : null,
    o.purpose ? "purpose: written at the door" : null,
    o.notizbuch ? `notizbuch: ${o.notizbuch}` : null,
    o.remote ? "remote: on" : null,
    o.packMcp.length ? `mcp: ${o.packMcp.join(", ")}` : null,
    o.autoModeEnvironment ? "autoModeEnvironment: on" : null,
    o.klassifizierer?.length ? `klassifizierer: ${o.klassifizierer.length === 1 ? "1 entry" : `${o.klassifizierer.length} entries`}` : null,
  ].filter((z): z is string => z !== null);
}

/** Was Fleet auf einer Testinstanz mit echten Sitzen zusätzlich setzt: keine Wahl, darum unter Fleets Minimum (Owner-Regel 22.10.). */
export const EIGENES_SETUP_TESTINSTANZ = { was: "--permission-mode auto and deny rules (no further claude from the seat)",
  warum: "only on a test instance with real seats" } as const;

/** DIE WAHL `autoModeEnvironment` AN DER TÜR: Fleets Beschreibung seiner Umgebung für den Klassifizierer des Auto-Modus (session-start.ts
 *  #startAspects, autoMode.environment). true | false; ohne Feld keine Wahl (in Fleets Repo an, im eigenen Setup aus). */
export function umgebungDerTuer(v: unknown): { ok: true; wahl: boolean | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, wahl: null };
  return typeof v === "boolean" ? { ok: true, wahl: v } : { ok: false, error: "autoModeEnvironment must be true or false" };
}

// DIE EINGEBAUTEN WERKZEUGE ALS WAHL AN DER TÜR (Feld `tools`, Owner 23.10. ~23:40: „[Zitat entfernt]“
// ): eine Liste geht als `--tools` auf die Zeile und nimmt das Schema jedes anderen eingebauten Werkzeugs aus dem Kontext
// (eine Deny-Regel ließe es stehen, server.ts#SESSION_TOOLS). Ohne Wahl gilt im eigenen Setup jedes Werkzeug, wie bei claude von Hand.
// [] heißt: kein eingebautes Werkzeug. MCP-Werkzeuge gehören nicht hierher, sondern zu `weglassen.mcp`.
const TOOL_RE = /^[A-Z][A-Za-z0-9]{1,40}$/;
export function toolsDerTuer(v: unknown): { ok: true; wahl: readonly string[] | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, wahl: null };
  if (!Array.isArray(v) || !v.every((n) => typeof n === "string")) return { ok: false, error: "tools must be a list of Claude Code's built-in tool names" };
  const mcp = v.filter((n) => n.startsWith("mcp__"));
  if (mcp.length) return { ok: false, error: `tools names built-in tools only — leave out MCP tools with weglassen.mcp (${mcp.join(", ")})` };
  const falsch = v.filter((n) => !TOOL_RE.test(n));
  if (falsch.length) return { ok: false, error: `tools: not a built-in tool name: ${falsch.join(", ")}` };
  return { ok: true, wahl: [...new Set(v as string[])] };
}

// WAS DIE WERKZEUGE AM START KOSTEN (Owner 23.10.: „[Zitat entfernt]“): je eingebautem Werkzeug die Bytes seines Schemas aus einer abgelegten Messung
// (.fleet/werkzeug-schemas.json, Quelle und Version stehen darin). Nur Anzeige: die Zeile steht im Grund des Abschnitts „[Zitat entfernt]“, nicht im Hash.
export interface WerkzeugSchemas { readonly gemessen: string; readonly claude: string; readonly bytes: Readonly<Record<string, number>> }
const tsd = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
/** Ein Satz über die Schemas, die eine Liste (null = alle eingebauten) am Start lädt. Rein. */
export function werkzeugSchemaSatz(liste: readonly string[] | null, t: WerkzeugSchemas | null): string | null {
  if (!t) return null;
  const alle = Object.entries(t.bytes);
  const da = liste ? alle.filter(([name]) => liste.includes(name)) : alle;
  const ohne = liste ? liste.filter((name) => !(name in t.bytes)) : [];
  const summe = da.reduce((a, [, b]) => a + b, 0), voll = alle.reduce((a, [, b]) => a + b, 0);
  return [`Schemas at start: ${tsd(summe)} B of ${tsd(voll)} B (${da.map(([name, b]) => `${name} ${tsd(b)}`).join(", ") || "none"})`,
    ohne.length ? `deferred, only the name at start: ${ohne.join(", ")}` : null,
    `measured ${t.gemessen} on claude ${t.claude} (.fleet/werkzeug-schemas.json)`].filter(Boolean).join(" · ");
}
