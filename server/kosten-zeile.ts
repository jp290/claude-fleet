// FLEETS STATUSZEILE FÜR EINEN CLAUDE-SITZ (server/sitz-kosten.ts#kostenStatuszeile setzt sie auf das --settings der Zeile).
//
// Claude Code reicht jeder Statuszeile bei jedem Neuzeichnen ein JSON auf stdin, darin `cost.total_cost_usd`: der laufende Zähler dieses
// Prozesses, Helfer (Subagenten) eingeschlossen, derselbe, den es beim Ende als `cost-state`-Zeile ins Transkript schreibt. Das Transkript
// trägt die Zahl erst, wenn der Prozess endet; darum liest Fleet sie hier, solange er läuft.
//
// Zwei Dinge, in dieser Reihenfolge, und keins von beiden darf den Pane stören:
//   1. die Zahl merken: <dir>/<session_id>.json mit Sitzungs-Id, Betrag, Laufzeit des Prozesses und Zeitpunkt, sonst nichts;
//   2. die Statuszeile zeigen, die der Sitz ohne Fleet bekäme (server/statuszeile-lesen.ts, nur lesend), mit demselben stdin; ohne eine
//      druckt sie nichts.
// Jeder Fehler endet still mit Code 0: eine kaputte Statuszeile darf keinen Sitz am Starten oder Arbeiten hindern.
//
// Eigenständig, ohne Import aus dem Server: sie läuft bei jedem Neuzeichnen, und jeder geladene Modulbaum kostet dort Zeit.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { verketteteStatuszeile } from "./statuszeile-lesen";

/** Wie lange die verkettete Statuszeile laufen darf, bevor Fleet sie beendet und den Pane ohne sie lässt. */
const KETTE_MS = 5_000;
const SITZUNG_RE = /^[A-Za-z0-9-]{1,64}$/;

type Eingang = { session_id?: unknown; cwd?: unknown; workspace?: { project_dir?: unknown; current_dir?: unknown };
  cost?: { total_cost_usd?: unknown; total_duration_ms?: unknown } };

/** Die Zahl aus dem stdin, oder null, wenn er keine trägt. Rein. */
export function kostenAusEingang(e: Eingang | null): { sessionId: string; totalCostUSD: number; durationMs: number | null } | null {
  if (!e || typeof e !== "object") return null;
  const sid = e.session_id, usd = e.cost?.total_cost_usd, dauer = e.cost?.total_duration_ms;
  if (typeof sid !== "string" || !SITZUNG_RE.test(sid)) return null;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return null;
  return { sessionId: sid, totalCostUSD: usd, durationMs: typeof dauer === "number" && Number.isFinite(dauer) && dauer >= 0 ? dauer : null };
}

/** Merkt die Zahl, wenn sie sich bewegt hat: atomar (tmp + rename), damit der Server nie eine halbe Datei liest. */
export function merke(dir: string, k: NonNullable<ReturnType<typeof kostenAusEingang>>, now = Date.now()): void {
  const datei = join(dir, `${k.sessionId}.json`);
  try {
    const alt = JSON.parse(readFileSync(datei, "utf8")) as { totalCostUSD?: unknown; durationMs?: unknown; at?: unknown };
    // derselbe Betrag aus demselben Prozess: nichts zu schreiben (die Statuszeile zeichnet beim Streamen mehrmals je Sekunde).
    // Derselbe Prozess heißt: sein Start (at - durationMs) liegt nah am gemerkten; ein neuer Prozess derselben Sitzung schreibt immer.
    if (alt.totalCostUSD === k.totalCostUSD && typeof alt.at === "number" && typeof alt.durationMs === "number" && k.durationMs !== null
      && Math.abs((alt.at - alt.durationMs) - (now - k.durationMs)) < 60_000) return;
  } catch { /* keine oder unlesbare Datei: schreiben */ }
  mkdirSync(dir, { recursive: true });
  const tmp = `${datei}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ sessionId: k.sessionId, totalCostUSD: k.totalCostUSD, durationMs: k.durationMs, at: now }));
  renameSync(tmp, datei);
}

/** Gesetzt auf der verketteten Statuszeile: ruft sie, wie auch immer geschrieben, wieder dieses Skript, endet es sofort statt sich zu verschachteln. */
const IN_DER_KETTE = "FLEET_KOSTEN_ZEILE_KETTE";

async function kette(befehl: string, eingabe: string, cwd: string | null): Promise<void> {
  const p = Bun.spawn(["/bin/sh", "-c", befehl], { stdin: new TextEncoder().encode(eingabe), stdout: "pipe", stderr: "ignore",
    cwd: cwd && existsSync(cwd) ? cwd : undefined, env: { ...process.env, [IN_DER_KETTE]: "1" } });
  // die Grenze gilt dem Lesen, nicht nur der Shell: ein Enkel hält stdout offen, auch wenn /bin/sh beendet ist. Danach endet das Skript (process.exit)
  let t: ReturnType<typeof setTimeout> | undefined;
  const aus = new Promise<null>((r) => { t = setTimeout(() => { try { p.kill(); } catch { /* schon weg */ } r(null); }, KETTE_MS); });
  try {
    const text = await Promise.race([new Response(p.stdout).text(), aus]);
    if (text !== null) process.stdout.write(text);
  } finally { clearTimeout(t); }
}

if (import.meta.main && process.env[IN_DER_KETTE]) process.exit(0);
if (import.meta.main) {
  try {
    const dir = process.argv[2];
    const eingabe = await Bun.stdin.text();
    let e: Eingang | null = null;
    try { e = JSON.parse(eingabe) as Eingang; } catch { /* kein JSON: nichts zu merken, die Kette bekommt es trotzdem */ }
    try { const k = kostenAusEingang(e); if (dir && k) merke(dir, k); } catch { /* der Pane geht vor */ }
    const projekt = typeof e?.workspace?.project_dir === "string" ? e.workspace.project_dir : typeof e?.cwd === "string" ? e.cwd : null;
    const konfig = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
    const befehl = verketteteStatuszeile(projekt, konfig, import.meta.path);
    const cwd = typeof e?.workspace?.current_dir === "string" ? e.workspace.current_dir : typeof e?.cwd === "string" ? e.cwd : null;
    if (befehl) await kette(befehl, eingabe, cwd);
  } catch { /* still */ }
  process.exit(0);
}
