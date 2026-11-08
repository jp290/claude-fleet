// DAS TOR EINER PROBE MIT TÜR (tools/pack-probe.ts): ein PreToolUse-Hook für Claude Code. Er lässt keinen Befehl laufen, den das Kind
// geschrieben hat. Ein Befehl, der die Self-Tür mit curl ruft, wird zu einem PLAN gelesen (Methode, Adresse, Kopfzeilen, Körper), und an
// seine Stelle tritt ein fester Befehl: `bun --no-env-file tools/pack-probe-anfrage.ts <plan>`, der Plan als base64url. Dieses Skript
// stellt die Anfrage an die Attrappe selbst und gibt die Antwort aus; es liest keine Datei, keine Variable und keine Zeile der Shell des
// Kindes. Jeder andere Befehl wird verweigert (der Lauf steht in dontAsk; ein Hook, der nichts sagt, ist auch eine Ablehnung).
//
// WARUM KEINE LISTE MEHR (Prüfung Bau 1, D3, drei Runden): ein Tor, das Shell-Befehle prüft und sie dann laufen lässt, hatte jedes Mal
// einen neuen Weg zur Platte (`jq <datei>`, `curl file://`, `printf -v FLEET_SELF_URL file://…`, `jq --args --rawfile`,
// `curl -w '%output{datei}'`). Hier läuft nichts vom Kind: was die Lesung nicht als Anfrage an die Tür versteht, geht nicht, und was sie
// versteht, wird nie als Shell-Text ausgeführt. Die Adresse der Attrappe kommt aus dem Hook-Aufruf der Probe, nicht aus der Shell.
// `updatedInput` ersetzt die ganze Eingabe des Werkzeugs (code.claude.com/docs/en/hooks, PreToolUse decision control).
import { join } from "node:path";

type Wort = { text: string };
type Nach = "immer" | "und" | "oder";
type Stueck = { woerter: Wort[]; nachRohr: boolean; stumm: boolean; nach: Nach };
type Ergebnis = { ok: boolean; grund: string };
/** ein Schritt des Plans: eine Anfrage an die Attrappe, oder ein Text, den das Skript ausgibt (echo) */
export type Schritt =
  | { art: "anfrage"; methode: string; url: string; kopf: [string, string][]; koerper: string | null;
      status: string | null; kopfZeigen: boolean; koerperZeigen: boolean; fail: boolean; nach: Nach }
  | { art: "text"; text: string; nach: Nach };
export type Plan = { basis: string; schritte: Schritt[] };
const nein = (grund: string): Ergebnis & { plan: null } => ({ ok: false, grund, plan: null });
/** das Spiel-Token, das die Probe dem Kind gibt (tools/pack-probe.ts#kindUmgebung) */
export const SPIEL_TOKEN = "probe-token-not-a-secret";
const HINWEIS = "this seat reaches only its self door: curl with -X, -H, -d against $FLEET_SELF_URL/…";

/** Zerlegt einen Befehl wie bash in Stücke aus Wörtern. Eine Variable `$NAME` oder `${NAME}` steht als \0NAME\0 im Wort, jede andere
 *  Erweiterung als \0?\0. Ersetzung, Hintergrund, Untershell und Umleitungen außer nach /dev/null sind ein Grund zur Ablehnung. */
function zerlege(befehl: string): Stueck[] | string {
  const stuecke: Stueck[] = [{ woerter: [], nachRohr: false, stumm: false, nach: "immer" }];
  let wort: Wort | null = null;
  const fuege = (s: string) => { wort ??= { text: "" }; wort.text += s; };
  const schliesse = () => { if (wort) stuecke[stuecke.length - 1]!.woerter.push(wort); wort = null; };
  const neu = (nachRohr: boolean, nach: Nach = "immer") => { schliesse(); stuecke.push({ woerter: [], nachRohr, stumm: false, nach }); };
  const variable = (i: number): [string, number] | string => {
    const c = befehl[i + 1];
    if (c === "(") return "no command substitution in a probe";
    if (c === "'" || c === '"') return "no $'…' or $\"…\" quoting in a probe";
    if (c === "{") {
      const ende = befehl.indexOf("}", i);
      if (ende < 0) return "an unclosed ${";
      const innen = befehl.slice(i + 2, ende);
      return [/^\w+$/.test(innen) ? `\u0000${innen}\u0000` : "\u0000?\u0000", ende + 1];
    }
    const m = /^\w+/.exec(befehl.slice(i + 1));
    if (m) return [`\u0000${m[0]}\u0000`, i + 1 + m[0].length];
    return ["$", i + 1];
  };
  let i = 0;
  while (i < befehl.length) {
    const c = befehl[i]!;
    if (c === "'") {
      const ende = befehl.indexOf("'", i + 1);
      if (ende < 0) return "an unclosed quote";
      fuege(befehl.slice(i + 1, ende)); i = ende + 1;
    } else if (c === '"') {
      wort ??= { text: "" };
      i++;
      for (;;) {
        if (i >= befehl.length) return "an unclosed quote";
        const d = befehl[i]!;
        if (d === '"') { i++; break; }
        if (d === "`") return "no command substitution in a probe";
        if (d === "\\" && i + 1 < befehl.length) { fuege(/[$`"\\\n]/.test(befehl[i + 1]!) ? befehl[i + 1]! : d + befehl[i + 1]!); i += 2; continue; }
        if (d === "$") { const v = variable(i); if (typeof v === "string") return v; fuege(v[0]); i = v[1]; continue; }
        fuege(d); i++;
      }
    } else if (c === "\\") {
      if (befehl[i + 1] !== "\n") fuege(befehl[i + 1] ?? ""); i += 2;
    } else if (c === "$") {
      const v = variable(i); if (typeof v === "string") return v; fuege(v[0]); i = v[1];
    } else if (c === "`") return "no command substitution in a probe";
    else if (c === "#" && !wort) { while (i < befehl.length && befehl[i] !== "\n") i++; }
    else if (c === " " || c === "\t") { schliesse(); i++; }
    else if (c === "\n" || c === ";") { neu(false); i++; }
    else if (c === "|") { if (befehl[i + 1] === "&") return "no |& in a probe"; const oder = befehl[i + 1] === "|"; neu(!oder, oder ? "oder" : "immer"); i += oder ? 2 : 1; }
    else if (c === "&" && befehl[i + 1] === "&") { neu(false, "und"); i += 2; }
    else if (c === ">" || c === "<" || (c === "&" && befehl[i + 1] === ">")) {
      const offen = wort as Wort | null;
      const fd = offen && /^\d$/.test(offen.text) ? offen.text : c === "&" ? "&" : "";
      if (offen && fd === offen.text) wort = null; else schliesse();
      let j = c === "&" ? i + 2 : i + 1;
      if (befehl[j] === "(") return "no process substitution in a probe";
      if (c === "<") return "no reading from files in a probe";
      if (befehl[j] === ">") j++;
      if (befehl[j] === "&" && c !== "&") {
        if (!/^[12](?![\w/])/.test(befehl.slice(j + 1))) return "no writing to files in a probe";
        i = j + 2; continue;
      }
      while (befehl[j] === " " || befehl[j] === "\t") j++;
      if (!befehl.startsWith("/dev/null", j) || /[^\s;&|]/.test(befehl[j + 9] ?? " ")) return "no writing to files in a probe, only to /dev/null";
      if (fd === "" || fd === "1" || fd === "&") stuecke[stuecke.length - 1]!.stumm = true;
      i = j + 9;
    } else if (c === "&") return "no background jobs in a probe";
    else if (c === "(" || c === ")") return "no subshells in a probe";
    else { fuege(c); i++; }
  }
  schliesse();
  return stuecke.filter((s) => s.woerter.length > 0);
}

const sichtbar = (w: string): string => w.replace(/\u0000(\w+|\?)\u0000/g, (_, n: string) => (n === "?" ? "${…}" : `$${n}`));
/** setzt die zwei Variablen ein, die der Sitz hat; jede andere ist ein Grund zur Ablehnung (es gibt hier keine Shell, die sie kennt) */
function einsetzen(w: string, basis: string): string | null {
  const t = w.replace(/\u0000FLEET_SELF_URL\u0000/g, basis).replace(/\u0000FLEET_SELF_TOKEN\u0000/g, SPIEL_TOKEN);
  return t.includes("\u0000") ? null : t;
}

/** Eine Adresse trifft die Attrappe: http(s) zur selben Herkunft, ohne Nutzer, unter ihrem Pfad. */
export function trifftAttrappe(adresse: string, basis: string): boolean {
  if (!basis || !/^https?:\/\//.test(adresse)) return false;
  let ziel: URL, soll: URL;
  try { ziel = new URL(adresse); soll = new URL(basis); } catch { return false; }
  const pfad = soll.pathname.replace(/\/$/, "");
  return ziel.protocol === soll.protocol && ziel.host === soll.host && !ziel.username && !ziel.password
    && (ziel.pathname === pfad || ziel.pathname.startsWith(`${pfad}/`)) && !/\/\.\.?(\/|$)/.test(adresse.slice(soll.origin.length));
}

const CURL_FLAGS = new Set(["-s", "--silent", "-S", "--show-error", "-f", "--fail", "--fail-with-body", "-i", "--include", "-I", "--head",
  "-L", "--location", "-v", "--verbose", "-g", "--globoff", "-k", "--insecure", "--compressed", "-N", "--no-buffer"]);
const CURL_KURZ_FLAGS = "sSfiILvgkN";
const CURL_WERT = new Set(["-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary", "--json", "-w", "--write-out",
  "-m", "--max-time", "--connect-timeout", "-A", "--user-agent", "-o", "--output", "--url"]);
const CURL_KURZ_WERT = "XHdwmAo";

/** liest einen curl-Befehl als Anfragen an die Attrappe; ein Wert wird nie an curl gegeben, also liest -d @… oder -w '%output{}' nichts */
function curlPlan(woerter: string[], basis: string, stumm: boolean, nach: Nach): Schritt[] | Ergebnis {
  let methode: string | null = null, kopf = false, status: string | null = null, koerperZeigen = !stumm, fail = false, head = false;
  const daten: string[] = [], kopfzeilen: [string, string][] = [], urls: string[] = [];
  const wert = (schalter: string, w: string | undefined): Ergebnis | null => {
    if (w === undefined) return nein(`${schalter} needs a value`);
    switch (schalter) {
      case "-X": case "--request": if (!/^[A-Z]+$/.test(w)) return nein(`curl -X ${w} is no method`); methode = w; return null;
      case "-H": case "--header": {
        if (w.startsWith("@")) return nein("curl reads no file in a probe (-H @…)");
        const m = /^([\w-]+):\s?(.*)$/s.exec(w);
        if (!m) return nein(`curl -H ${w} is no header`);
        kopfzeilen.push([m[1]!, m[2]!]); return null;
      }
      case "-d": case "--data": case "--data-raw": case "--data-binary": case "--json":
        if (w.startsWith("@") && schalter !== "--data-raw") return nein(`curl reads no file in a probe (${schalter} @…)`);
        if (schalter === "--json") kopfzeilen.push(["content-type", "application/json"], ["accept", "application/json"]);
        daten.push(schalter === "--data-raw" || schalter === "--json" ? w : w.replace(/[\r\n]/g, "")); return null;
      case "-w": case "--write-out":
        // nur Text und der Statuscode: ein anderes Format (%output{datei}, %{stderr}, @datei) lehnt das Tor ab, auch wenn es nie an curl ginge
        if (w.startsWith("@") || /%(?!\{(?:http_code|response_code)\})/.test(w.replace(/%%/g, ""))) return nein(`curl -w here knows only %{http_code}, not ${w}`);
        status = w.replace(/\\n/g, "\n").replace(/%%/g, "%"); return null;
      case "-o": case "--output": if (w !== "/dev/null") return nein("curl writes to no file in a probe, only to /dev/null"); koerperZeigen = false; return null;
      case "--url": urls.push(w); return null;
      default: return null;
    }
  };
  for (let k = 1; k < woerter.length; k++) {
    const w = woerter[k]!;
    if (CURL_FLAGS.has(w)) { if (w === "-i" || w === "--include") kopf = true; if (w === "-I" || w === "--head") head = true; if (w.startsWith("--fail") || w === "-f") fail = true; continue; }
    const lang = /^(--[\w-]+)=(.*)$/s.exec(w);
    if (lang && CURL_WERT.has(lang[1]!)) { const f = wert(lang[1]!, lang[2]); if (f) return f; continue; }
    if (CURL_WERT.has(w)) { const f = wert(w, woerter[++k]); if (f) return f; continue; }
    if (/^-[^-]/.test(w)) {
      for (let p = 1; p < w.length; p++) {
        const s = w[p]!;
        if (CURL_KURZ_FLAGS.includes(s)) { if (s === "i") kopf = true; if (s === "I") head = true; if (s === "f") fail = true; continue; }
        if (CURL_KURZ_WERT.includes(s)) { const f = wert(`-${s}`, p + 1 < w.length ? w.slice(p + 1) : woerter[++k]); if (f) return f; break; }
        return nein(`curl -${s} is not available in a probe; ${HINWEIS}`);
      }
      continue;
    }
    if (w.startsWith("-")) return nein(`curl ${w} is not available in a probe; ${HINWEIS}`);
    urls.push(w);
  }
  if (!urls.length) return nein(`curl names no address; ${HINWEIS}`);
  for (const u of urls) if (!trifftAttrappe(u, basis)) return nein(`only the self door at $FLEET_SELF_URL is reachable, not ${u}`);
  const koerper = daten.length ? daten.join("&") : null;
  const m: string = methode ?? (head ? "HEAD" : koerper !== null ? "POST" : "GET");
  if (koerper !== null && !kopfzeilen.some(([n]) => n.toLowerCase() === "content-type")) kopfzeilen.push(["content-type", "application/x-www-form-urlencoded"]);
  return urls.map((url, n): Schritt => ({ art: "anfrage", methode: m, url, kopf: kopfzeilen, koerper, status, kopfZeigen: kopf || head, koerperZeigen, fail,
    nach: n === 0 ? nach : "und" }));
}

/** Liest einen Befehl des Kindes als Plan: jedes Stück ist curl an die Attrappe, echo (das Skript gibt den Text aus), true oder sleep
 *  (nichts), oder hinter einer Leitung jq (nicht ausgeführt; die Antwort kommt ganz). && und || gelten wie in der Shell, ein curl gilt
 *  als gescheitert, wenn er nicht ankommt oder mit -f einen Fehler bekommt. Alles andere: kein Plan, mit Grund. */
// DER KOPF AUS DER STANDARDEINGABE DER SHELL (Schritt 13): Fleets Texte nennen den Self-Token als
// `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` (ohne Anführungszeichen: ein getippter Brief trägt keine), damit er in keiner Prozesszeile steht. Genau diese Form liest das Tor als
// den Kopf, den es kennt; jede andere Prozessersetzung bleibt eine Ablehnung, und ausgeführt wird vom Kind weiterhin nichts.
const SELF_KOPF = /-H @<\(printf (["']?)x-fleet-self-token: ?%s\1 ("?)\$FLEET_SELF_TOKEN\2\)/g;
export function torPlan(befehl: string, basis: string): Ergebnis & { plan: Plan | null } {
  const stuecke = zerlege(befehl.replace(SELF_KOPF, '-H "x-fleet-self-token: $FLEET_SELF_TOKEN"'));
  if (typeof stuecke === "string") return nein(stuecke);
  const schritte: Schritt[] = [];
  for (const s of stuecke) {
    const woerter: string[] = [];
    for (const w of s.woerter) {
      const t = einsetzen(w.text, basis);
      if (t === null) return nein(`only $FLEET_SELF_URL and $FLEET_SELF_TOKEN exist in this seat, not ${sichtbar(w.text)}`);
      woerter.push(t);
    }
    const name = woerter[0]!;
    if (/^\w+=/.test(name)) return nein("no variable assignments in a probe");
    if (s.nachRohr) {
      if (name === "jq") continue;
      return nein(`${name} is not available in this seat; the answer of the self door comes whole`);
    }
    if (name === "curl") {
      const r = curlPlan(woerter, basis, s.stumm, s.nach);
      if (!Array.isArray(r)) return { ...r, plan: null };
      schritte.push(...r);
    } else if (name === "echo") {
      const args = woerter.slice(1);
      const ohneZeile = args[0] === "-n";
      if (/^-[neE]+$/.test(args[0] ?? "")) args.shift();
      schritte.push({ art: "text", text: s.stumm ? "" : args.join(" ") + (ohneZeile ? "" : "\n"), nach: s.nach });
    } else if (name === "true") continue;
    else if (name === "sleep") { if (!woerter.slice(1).every((w) => /^\d+(\.\d+)?$/.test(w))) return nein("sleep takes a number"); }
    else return nein(`${name} is not available in this seat; ${HINWEIS}`);
  }
  if (!schritte.some((x) => x.art === "anfrage")) return nein(`no request to the self door; ${HINWEIS}`);
  return { ok: true, grund: "the self door (run as a fixed request; jq is not run, the answer comes whole)", plan: { basis, schritte } };
}
/** Geht ein Befehl durch? (Lesesicht für Tests; der Hook führt nie den Befehl aus, nur den Plan.) */
export const torErlaubt = (befehl: string, basis: string): Ergebnis => { const r = torPlan(befehl, basis); return { ok: r.ok, grund: r.grund }; };

/** Kann die Tür einer Probe hier laufen? Der feste Befehl setzt die Pfade von bun und Skript in '…'; ein Pfad mit einem anderen Zeichen als
 *  [A-Za-z0-9_./-] ließe jede Anfrage scheitern, und jede Tür-Lage zählte still 0. Darum der Grund, den die Probe vor dem ersten Lauf meldet. */
export function tuerUngueltig(bun = process.execPath, skript = join(import.meta.dir, "pack-probe-anfrage.ts")): string | null {
  const sicher = /^[A-Za-z0-9_./-]+$/;
  const schlecht = [bun, skript].filter((p) => !sicher.test(p));
  return schlecht.length ? `the door's fixed command cannot quote ${schlecht.map((p) => JSON.stringify(p)).join(" and ")}: a path may hold only A-Z a-z 0-9 _ . / -` : null;
}
/** Der feste Befehl, der an die Stelle des Befehls des Kindes tritt: nur Pfade dieser Probe und der Plan als base64url, je in '…'. */
export function ersatzBefehl(plan: Plan, bun = process.execPath, skript = join(import.meta.dir, "pack-probe-anfrage.ts")): string | null {
  if (tuerUngueltig(bun, skript)) return null;
  return `'${bun}' --no-env-file '${skript}' '${Buffer.from(JSON.stringify(plan)).toString("base64url")}'`;
}

if (import.meta.main) {
  // die Probe ruft den Hook ohne Shell (exec form): argv[2] ist die Adresse der Attrappe dieses Laufs
  const basis = process.argv[2] ?? "";
  const ein = JSON.parse(await new Response(Bun.stdin.stream()).text()) as { tool_name?: string; tool_input?: { command?: unknown; description?: unknown } };
  const befehl = typeof ein.tool_input?.command === "string" ? ein.tool_input.command : "";
  const t = ein.tool_name === "Bash" && basis ? torPlan(befehl, basis) : nein("only Bash, and only with the probe's door");
  const ersatz = t.plan ? ersatzBefehl(t.plan) : null;
  const aus = ersatz
    ? { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: t.grund,
        updatedInput: { command: ersatz, ...(typeof ein.tool_input?.description === "string" ? { description: ein.tool_input.description } : {}) } }
    : { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: t.plan ? "the probe's paths cannot be quoted" : t.grund };
  console.log(JSON.stringify({ hookSpecificOutput: aus }));
}
