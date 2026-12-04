// DAS TOR VOR JEDEM EXPORT: was Fleet zum Weitergeben baut — eine Setup-Datei (server/setup-datei.ts#setupRoute), die Datei einer
// Konstellation (server/sitz-reise.ts#dateiFuer), eine Rolle als Datei (setup-datei.ts#rolleAlsDatei), eine Agent-Datei
// (server/agenten.ts#agentDatei) — geht nicht hinaus, wenn sie ein Wort der Namensliste dieser Maschine trägt (server/namen-grenze.ts, in
// derselben Skelettform wie an den Türen zu fremden Modellen, keine zweite Liste) oder ein Token oder einen Schlüssel. Die Abweisung (409)
// nennt Feld, Zeile:Spalte und Art, nie den gefundenen Text. Owner- und Self-Tür rufen dieselbe Route, also dasselbe Tor.
//
// ANDERS ALS AN DEN TÜREN ZU EINEM SITZ zählt hier kein Vorkommen als „Leitung des Sitzes“ (namen-grenze.ts, `frei`): eine Datei, die
// die Maschine verlässt, trägt auch den Kontonamen in einem Pfad nicht hinaus.
//
// WAS HINAUSGEHT, ABER NICHT ABGEWIESEN WIRD — der Bildschirm und das Gespräch eines Slots (GET /api/slots/<n>/export, …/export/conversation)
// — geht durch `schwaerzer`: Geheimnisse, Host-Adresse, Home-Pfad und jedes Wort der Liste werden ersetzt, und die Antwort zählt, wie oft.
import { LISTE_REPARIEREN, listenPfad, MASKE, namenImWert, ohneNamen, type NamenOrt } from "./namen-grenze";
import type { Liste } from "./land-pruefung";

/** Was das Tor liest: die Namensliste dieser Maschine (namen-grenze.ts#namenListe) und die Geheimnisse, die genau so nie hinausgehen
 *  (das Token des Owners, die Self-Tokens der Sitze). Funktionen, gelesen erst beim Aufruf. `listenPfad`: wo die Liste liegt, wie die
 *  Abweisung ihn nennt (mit „[Zitat entfernt]“ statt des Home-Ordners). */
export interface ExportTorQuelle {
  readonly namen: () => Liste;
  readonly geheimnisse?: () => readonly string[];
  readonly listenPfad?: () => string;
}

// DIE FORM EINES ECHTEN GEHEIMNISSES: nur der Wert zählt, nicht ein Text, der die Tür beschreibt („x-fleet-self-token:%s“, „Bearer <token>“,
// „OWNER_TOKEN_HERE“, „Bearer /api/…“) — ein Pack, der lehrt, wie man ein Token schickt, reist. Gruppe 1, wo es eine gibt, ist der Vorsatz,
// der beim Schwärzen stehen bleibt. `generisch`: ein Vorsatz, den auch eine Beschreibung trägt (Umgebungszeile, JSON-Feld, Bearer, ?token=,
// x-fleet-self-token) — dort zählt der Wert nur, wenn er Buchstaben und Ziffern mischt (`echt`), wie jedes ausgegebene Token. Eine Form mit
// Herstellervorsatz (sk-ant-, ghp_, AKIA, AIza, xoxb- …) ist schon ein Token und sperrt ohne diese Bedingung.
// `block`: ein Block, der als Ganzes geht (ein privater Schlüssel bis zu seiner END-Zeile oder zum Ende des Texts).
interface GeheimnisMuster { readonly art: string; readonly re: RegExp; readonly block?: true; readonly generisch?: true }
export const GEHEIMNIS_MUSTER: readonly GeheimnisMuster[] = [
  { art: "a private key", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, block: true },
  { art: "an Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { art: "an API key", re: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/g },
  { art: "a GitHub token", re: /\b(?:ghp|gho|ghs|ghu|ghr|github_pat)_[A-Za-z0-9_]{20,}/g },
  { art: "a GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { art: "an npm token", re: /\bnpm_[A-Za-z0-9]{36,}/g },
  { art: "a Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { art: "an AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { art: "a Google API key", re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { art: "a JSON web token", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { art: "a token in an environment line", re: /\b((?:[A-Z][A-Z0-9_]*_)?(?:TOKEN|API_KEY|SECRET|PASSWORD)=["']?)[A-Za-z0-9_\-.+/=]{12,}/g, generisch: true },
  { art: "a token in a JSON field", re: /("(?:[A-Za-z_]*_)?(?:token|access_token|api_key|apiKey|secret|password)"\s*:\s*")[^"\\\s]{12,}/gi, generisch: true },
  { art: "a Fleet self token", re: /(x-fleet-self-token:\s*)[0-9a-f]{16,}/gi, generisch: true },
  { art: "a bearer token", re: /(\bBearer\s+)(?!\/)[A-Za-z0-9_\-.~+/]{16,}=*/gi, generisch: true },
  { art: "a token in a link", re: /([?&](?:token|access_token|api_key)=)[A-Za-z0-9_\-.~%]{12,}/g, generisch: true },
];
const MIN_GEHEIMNIS = 12;
const echt = (wert: string): boolean => /\d/.test(wert) && /[A-Za-z]/.test(wert);
// ein Schlüssel, der ein Geheimnis nennt: sein Wert zählt wie ein Token, wenn er eines sein könnte
const GEHEIMER_SCHLUESSEL = /^(?:[A-Za-z]*[_-])?(?:token|access_?token|api_?key|secret|password)$/i;

/** Jeder Fund der Muster in `text`: die Stelle des Werts (hinter dem Vorsatz), seine Länge mit Vorsatz, seine Art. */
function musterFunde(text: string): { index: number; wert: number; laenge: number; art: string; vorsatz: string }[] {
  const out: { index: number; wert: number; laenge: number; art: string; vorsatz: string }[] = [];
  for (const m of GEHEIMNIS_MUSTER) for (const t of text.matchAll(m.re)) {
    const vorsatz = t[1] ?? "";
    if (m.generisch && !echt(t[0].slice(vorsatz.length))) continue;
    out.push({ index: t.index, wert: t.index + vorsatz.length, laenge: t[0].length, art: m.art, vorsatz });
  }
  return out;
}

export interface ExportOrt { readonly feld: string; readonly zeile: number; readonly spalte: number; readonly art: string }

const zeileSpalte = (text: string, index: number): { zeile: number; spalte: number } => {
  const vor = text.slice(0, index), nl = vor.lastIndexOf("\n");
  return { zeile: vor.split("\n").length, spalte: index - nl };
};

// DER FELDPFAD DER ABWEISUNG (`seats[0].start.goal`): ein Schlüssel steht darin nur, wenn er selbst nichts trägt, was nicht hinausgeht —
// kein Token, kein genaues Geheimnis, kein Wort der Liste (bei einer kaputten Liste keiner); sonst seine Stelle unter den Schlüsseln
// seines Objekts („{key 2}“). So nennt die Abweisung nie, was sie abweist, auch nicht im Weg dorthin.
export type PfadTeil = number | { readonly k: string; readonly i: number };
export function feldAus(pfad: readonly PfadTeil[], q: { liste?: Liste | null; genau?: readonly string[] } = {}): string {
  const sicher = (k: string): boolean => {
    if (q.liste?.stand === "kaputt") return false;
    if (musterFunde(k).length || (q.genau ?? []).some((g) => g.length >= MIN_GEHEIMNIS && k.includes(g))) return false;
    return !(q.liste?.stand === "da" && namenImWert(k, q.liste).length);
  };
  let out = "";
  for (const t of pfad) {
    if (typeof t === "number") out += `[${t}]`;
    else { const k = sicher(t.k) ? t.k : `{key ${t.i}}`; out += out ? `.${k}` : k; }
  }
  return out || "text";
}

// jeder Text des Werts mit seinem Pfad; ein Schlüssel ist selbst Text (sein Fund trägt „, in the field name“)
function texte(wert: unknown, pfad: PfadTeil[] = [], out: { pfad: PfadTeil[]; text: string; schluessel?: true; geheimerSchluessel?: true }[] = []) {
  if (typeof wert === "string") out.push({ pfad, text: wert, ...(pfad.length && typeof pfad.at(-1) === "object" && GEHEIMER_SCHLUESSEL.test((pfad.at(-1) as { k: string }).k) ? { geheimerSchluessel: true as const } : {}) });
  else if (Array.isArray(wert)) wert.forEach((w, i) => texte(w, [...pfad, i], out));
  else if (wert && typeof wert === "object") Object.entries(wert).forEach(([k, v], i) => {
    const unter = [...pfad, { k, i }];
    out.push({ pfad: unter, text: k, schluessel: true });
    texte(v, unter, out);
  });
  return out;
}

/** Wo in `wert` ein Token oder Schlüssel steht: Feld, Zeile:Spalte und Art, nie der Wert. `genau`: Geheimnisse, die wörtlich nie hinausgehen;
 *  `liste`: damit auch der Feldpfad kein Wort der Liste nennt. */
export function geheimnisOrte(wert: unknown, genau: readonly string[] = [], liste: Liste | null = null): ExportOrt[] {
  const exakt = genau.filter((g) => g.length >= MIN_GEHEIMNIS);
  const out: ExportOrt[] = [];
  for (const { pfad, text, schluessel, geheimerSchluessel } of texte(wert)) {
    const art = (a: string) => schluessel ? `${a}, in the field name` : a;
    const hier: { i: number; art: string }[] = [];
    for (const g of exakt) for (let i = text.indexOf(g); i >= 0; i = text.indexOf(g, i + g.length)) hier.push({ i, art: art("a secret of this Fleet") });
    for (const f of musterFunde(text)) hier.push({ i: f.wert, art: art(f.art) });
    if (geheimerSchluessel && !hier.length && text.trim().length >= MIN_GEHEIMNIS && !/\s/.test(text.trim()) && echt(text))
      hier.push({ i: text.indexOf(text.trim()), art: "a value under a key that names a secret" });
    // je Feld in der Reihenfolge des Texts, eine Stelle einmal (ein genaues Geheimnis, das auch eine Form hat)
    const gesehen = new Set<number>();
    const feld = hier.length ? feldAus(pfad, { liste, genau: exakt }) : "";
    for (const h of hier.sort((x, y) => x.i - y.i)) if (!gesehen.has(h.i)) { gesehen.add(h.i); out.push({ feld, ...zeileSpalte(text, h.i), art: h.art }); }
  }
  return out;
}

const MAX_ORTE = 10;
const orteSatz = (orte: readonly ExportOrt[]): string => {
  const alle = orte.map((o) => `${o.feld} line ${o.zeile}:${o.spalte} (${o.art})`);
  return alle.slice(0, MAX_ORTE).join(", ") + (alle.length > MAX_ORTE ? ` and ${alle.length - MAX_ORTE} more` : "");
};
const ausNamen = (orte: readonly NamenOrt[]): ExportOrt[] => orte.flatMap((o) => o.funde.map((f) => ({ feld: o.feld, zeile: f.zeile, spalte: f.spalte, art: f.art })));

/** Der Satz bei einer Liste, die sich nicht liest: wo sie liegt und was zu tun ist. */
export const listeKaputt = (pfad: string): string =>
  `export gate, nothing leaves: this machine's names list (${pfad}) can't be read or protects no word, so no file can be checked against it; `
  + `${LISTE_REPARIEREN}, then export again`;
export interface ExportAbweisung { readonly error: string; readonly refusal: "secret" | "names-list" | "names-list-unreadable"; readonly orte: readonly ExportOrt[] }

/** DAS TOR: null, wenn `datei` hinausgehen darf; sonst die Abweisung, die Feld, Zeile:Spalte und Art nennt, nie den Text. Ein Token sperrt
 *  immer, auch ohne Liste. Ohne Liste (ein frischer Klon) prüft es keine Namen; eine kaputte Liste hält jede Datei an — niemand weiß dann,
 *  was sie schützen sollte. `was` nennt die Datei („this setup file“). */
export function exportTor(datei: unknown, q: ExportTorQuelle | undefined, was = "this file"): ExportAbweisung | null {
  const liste = q?.namen() ?? null;
  const geheim = geheimnisOrte(datei, q?.geheimnisse?.() ?? [], liste);
  if (geheim.length)
    return { error: `export gate, nothing leaves: ${orteSatz(geheim)} ${geheim.length === 1 ? "carries" : "carry"} a token or key, and ${was} `
      + `never carries one; take it out and export again (the value is never named here)`, refusal: "secret", orte: geheim };
  if (!liste || liste.stand === "keine") return null;
  if (liste.stand === "kaputt") return { error: listeKaputt(q?.listenPfad?.() ?? listenPfad()), refusal: "names-list-unreadable", orte: [] };
  const namen = ausNamen(namenImWert(datei, liste));
  if (!namen.length) return null;
  return { error: `export gate, nothing leaves: ${orteSatz(namen)} ${namen.length === 1 ? "carries" : "carry"} a word from this machine's names list, `
    + `and ${was} goes to another person; say it without the name and export again (the word is never named here)`, refusal: "names-list", orte: namen };
}

/** DER SCHWÄRZER FÜR WAS HINAUSGEHT, OHNE ABGEWIESEN ZU WERDEN (Bildschirm, Gespräch): die genauen Geheimnisse zuerst (das längste zuerst,
 *  damit ein Token, das ein anderes enthält, ganz genommen wird), dann die Muster, dann Host und Home, dann jedes Wort der Liste. Zählt, was er
 *  ersetzt hat — der Export sagt, wie viel er verbarg. `muster`: weitere Formen, die nur hier geschwärzt werden (server.ts#exportRedactor). */
export interface Schwaerzer { clean(t: string): string; hits(): number }
export function schwaerzer(q: { geheimnisse?: readonly string[]; host?: string | null; home?: string | null; namen?: Liste | null; muster?: readonly RegExp[] }): Schwaerzer {
  const exact: [string, string][] = (q.geheimnisse ?? []).filter((v) => v.length >= MIN_GEHEIMNIS).map((v) => [v, "[redacted]"]);
  if (q.host) exact.push([q.host, "<host>"]);
  exact.sort((a, b) => b[0].length - a[0].length);
  let n = 0;
  return {
    clean(t: string): string {
      let out = t;
      for (const [v, r] of exact) if (out.includes(v)) { n += out.split(v).length - 1; out = out.split(v).join(r); }
      // die Formen des Tors (ein privater Schlüssel als ganzer Block), von vorn nach hinten, keine Stelle zweimal
      let bei = 0, neu = "";
      for (const f of musterFunde(out).sort((a, b) => a.index - b.index || b.laenge - a.laenge)) {
        if (f.index < bei) continue;
        neu += out.slice(bei, f.index) + f.vorsatz + "[redacted]";
        bei = f.index + f.laenge;
        n++;
      }
      out = neu + out.slice(bei);
      for (const re of q.muster ?? []) out = out.replace(re, (_m: string, keep?: unknown) => { n++; return `${typeof keep === "string" ? keep : ""}[redacted]`; });
      if (q.home && out.includes(q.home)) { n += out.split(q.home).length - 1; out = out.split(q.home).join("~"); }
      if (q.namen && q.namen.stand !== "keine") {
        const ohne = ohneNamen(out, q.namen);
        if (ohne !== out) { n += q.namen.stand === "kaputt" ? 1 : ohne.split(MASKE).length - out.split(MASKE).length; out = ohne; }
      }
      return out;
    },
    hits: () => n,
  };
}

/** WAS VOM BILDSCHIRM GELESEN WIRD: der ganze Scrollback (`-S -`), als Text (`-p`), und mit `-J` jede am Pane-Rand umgebrochene Zeile wieder
 *  ganz — sonst stünde ein Token, das am Rand bricht, in zwei Hälften da, die keine Form mehr erkennt. */
export const bildschirmAufnahme = (ziel: string): string[] => ["capture-pane", "-t", ziel, "-p", "-J", "-S", "-"];

/** DER BILDSCHIRM EINES SLOTS ALS DATEI (GET /api/slots/<n>/export): der ganze Scrollback, geschwärzt, als helle Seite zum Drucken oder mit
 *  `txt` als Text zum Herunterladen. Kopf und Inhalt gehen durch denselben Schwärzer. */
export function bildschirmExport(scrollback: string, kopf: { name: string; slot: number; cwd: string }, format: "html" | "txt", r: Schwaerzer, jetzt = new Date()): Response {
  const inhalt = r.clean(scrollback);
  if (format === "txt")
    return new Response(inhalt + "\n", {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": `attachment; filename="fleet-s${kopf.slot}-${jetzt.toISOString().slice(0, 10)}.txt"`,
        "x-fleet-redacted": String(r.hits()),
      },
    });
  const esc = (t: string) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const name = esc(r.clean(kopf.name));
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${name} — Claude Fleet export</title>
<style>
  body { margin: 0; background: #fff; color: #1a1a1a;
    font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; }
  header { padding: 18px 24px 12px; border-bottom: 1px solid #ddd; }
  h1 { margin: 0 0 4px; font-size: 15px; }
  .meta { color: #666; font-size: 11px; }
  pre { margin: 0; padding: 14px 24px 30px; white-space: pre-wrap; word-break: break-word; }
  @media print { header { border-bottom-color: #999; } @page { margin: 14mm; } }
</style></head><body>
<header><h1>${name}</h1>
<div class="meta">slot ${kopf.slot} · ${esc(r.clean(kopf.cwd))} · exported ${jetzt.toLocaleString()}</div></header>
<pre>${esc(inhalt)}</pre>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "x-fleet-redacted": String(r.hits()) } });
}
