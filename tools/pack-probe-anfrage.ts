// DER FESTE BEFEHL EINER PROBE MIT TÜR (tools/pack-probe-tor.ts): an seiner Stelle läuft nie ein Befehl des Kindes. Er bekommt den Plan
// des Tors als base64url (argv[2]), stellt jede Anfrage an die Attrappe und gibt die Antworten aus, wie curl sie ausgäbe. Er liest keine
// Datei, keine Umgebungsvariable und nichts von stdin; eine Adresse außerhalb der Attrappe des Plans lehnt er noch einmal ab.
import { trifftAttrappe, type Plan } from "./pack-probe-tor";

export async function fuehreAus(plan: Plan, schreib: (s: string) => void = (s) => process.stdout.write(s)): Promise<number> {
  let code = 0;
  for (const s of plan.schritte) {
    // && und || wie in der Shell: ein Schritt nach && läuft nur nach Erfolg, einer nach || nur nach einem Fehler
    if ((s.nach === "und" && code !== 0) || (s.nach === "oder" && code === 0)) continue;
    code = await schritt(s, plan.basis, schreib);
  }
  return code;
}
async function schritt(s: Plan["schritte"][number], basis: string, schreib: (s: string) => void): Promise<number> {
  if (s.art === "text") { schreib(s.text); return 0; }
  if (!trifftAttrappe(s.url, basis)) { schreib(`curl: only the self door is reachable, not ${s.url}\n`); return 7; }
  let r: Response;
  try {
    r = await fetch(s.url, { method: s.methode, headers: s.kopf, body: s.koerper ?? undefined, redirect: "manual",
      signal: AbortSignal.timeout(20_000) });
  } catch (e) { schreib(`curl: (7) Failed to connect: ${e instanceof Error ? e.message : String(e)}\n`); return 7; }
  const text = s.methode === "HEAD" ? "" : await r.text();
  if (s.kopfZeigen) schreib(`HTTP/1.1 ${r.status} ${r.statusText}\n${[...r.headers].map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n`);
  if (s.fail && r.status >= 400) { schreib(`curl: (22) The requested URL returned error: ${r.status}\n`); return 22; }
  if (s.koerperZeigen) schreib(text);
  if (s.status !== null) schreib(s.status.replace(/%\{(?:http_code|response_code)\}/g, String(r.status)));
  if (s.koerperZeigen && text && !text.endsWith("\n")) schreib("\n");
  return 0;
}

if (import.meta.main) {
  const roh = process.argv[2] ?? "";
  const plan = JSON.parse(Buffer.from(roh, "base64url").toString("utf8")) as Plan;
  process.exitCode = await fuehreAus(plan);
}
