// DIE PROBE EINES PACKS: kommt sein Text an, wird er geöffnet, ändert er die Antwort oder die Handlung?
// Ein Pack, der nicht wirkt, wird korrigiert, bevor er weiter getragen wird; diese Probe zeigt es, und sie ist notwendig, nicht hinreichend:
// ob ein Sitz in der Arbeit danach handelt, zeigt erst die Folge-Handlung im Feld.
//
//   bun tools/pack-probe.ts <pack-id> [--lage A,C] [--bed N,B,S,M] [--runs 3] [--harness claude] [--model claude-haiku-5-5]
//                                     [--effort low] [--parallel 4] [--out <ordner>] [--dry]
//
// Je Pack liegt unter docs/packs/proben/<id>.md eine oder mehrere LAGEN: eine Arbeitssituation, deren richtige Antwort nur
// im Pack steht, mit einem Muster (muss vorkommen) und einem Gegenmuster (darf nicht vorkommen). Jede Lage läuft in den
// Bedingungen, die sie nennt, je `--runs` Mal, in einem frischen leeren Ordner außerhalb des Repos:
//   N  ohne Pack
//   B  wörtlich im Start, gerendert von server/sitz-wissen.ts#renderSeatStart, wie ein Sitz ohne Rolle ihn bekommt
//   S  als Skill zwischen den Nachbarn der Lage, Startzeile und SKILL.md von renderSeatStart/seatSkillFiles: die Probe misst
//      die Zeile, die Fleet heute schreibt, und nicht eine Kopie von ihr
//   M  der ganze Pack vor der Lage im selben Zug. Das ist NICHT die Tür-Antwort von Bauschritt 5 (die kommt nach dem Akt
//      und bringt einen Abschnitt; plan.md §1.2, Leser F3)
// Zwei Arten von Lagen. FRAGE: die Lage fragt, das Muster prüft die Antwort. HANDLUNG: die Lage ist eine echte Zustellung
// und fragt nichts; der Sitz hat `Bash` hinter einem Tor (tools/pack-probe-tor.ts) und eine Attrappe der Self-Tür unter $FLEET_SELF_URL, die
// jeden Aufruf mitschreibt; das Muster prüft dieses Protokoll, also was der Sitz TUT. Das Tor lässt keinen Befehl des Kindes laufen: einen
// curl an die Tür liest es als Anfrage, und tools/pack-probe-anfrage.ts stellt sie. Eine Frage mit `tuer: ja` bekommt dieselbe Tür in jeder
// Bedingung, damit kein Sitz nur mangels Werkzeug anders entscheidet.
//
// Eine FRAGE-Lage gilt nur, wenn N höchstens ein Drittel trifft: sonst prüft sie, was das Modell schon weiß, und misst den
// Pack nicht. Dann braucht der Pack eine andere Lage, NIE eine Kürzung (Leser F2: gefragt antwortet ein Modell oft richtig
// und handelt bei der Arbeit trotzdem anders). Die Probe ist notwendig, nicht hinreichend.
//
// Rohausgaben (stream-json) liegen unter --out, Vorgabe $TMPDIR/pack-probe/<id>-<zeit>/. Der Kindprozess bekommt keine
// FLEET_*-Variable dieses Sitzes: nur die Attrappe und ein Spiel-Token.
//
// EINE EIGENE LEERE UMGEBUNG (Prüfung Bau 1, D4): die erste Fassung gab dem Kind das ganze HOME dieses Rechners mit, und eine Probe sah
// ~/.claude/CLAUDE.md und rund siebzig Skills von Nutzer und Plugins; N hieß dann „ohne Pack“, nicht „ohne Kontext“. Jetzt liest das Kind
// keine Nutzer-Einstellungen (--setting-sources project, der Ordner ist leer), kein ~/.claude/CLAUDE.md, kein Auto-Gedächtnis, und erbt
// nur die Variablen, die Claude Code zum Starten und Anmelden braucht (KIND_ENV). Was Claude Code dann noch mitbringt (seine eigenen
// Skills, vom Konto verwaltete Plugins), liest die Probe aus dem init-Ereignis jedes Laufs und nennt es in der Ausgabe.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sectionAt } from "../context-sections";
import { renderSeatStart, seatSkillFiles, type SeatKnowledge, type SeatPack } from "../server/sitz-wissen";
import { hintText } from "../server/succession";
import { tuerUngueltig } from "./pack-probe-tor";

export const BEDINGUNGEN = ["N", "B", "S", "M"] as const;
export type Bedingung = typeof BEDINGUNGEN[number];
export type LageArt = "frage" | "handlung";

export interface Lage {
  readonly id: string;
  readonly titel: string;
  readonly art: LageArt;
  readonly muster: RegExp;
  readonly gegenmuster: RegExp | null;
  readonly bedingungen: readonly Bedingung[];
  /** die Nachbarn in S (andere Packs des Registers); leer = die Vorgabe NACHBARN */
  readonly skills: readonly string[];
  /** `pack`: in S zählt, ob der Pack der Probe geöffnet wurde; `keins`: die Lage hat keinen passenden Moment, jedes Öffnen ist ein Fehlgriff */
  readonly oeffnen: "pack" | "keins";
  /** die Self-Tür als Werkzeug (Bash hinter dem Tor, gegen die Attrappe), in jeder Bedingung gleich: eine Handlung hat sie immer, eine
   *  Frage mit `tuer: ja`, damit N nicht nur mangels Werkzeug wartet (Prüfung Bau 1, Lage C) */
  readonly tuer: boolean;
  /** was der Sitz über sich weiß (alle Bedingungen, vor dem Pack im Start); nur Handlungs-Lagen brauchen es meist */
  readonly sitz: string | null;
  readonly text: string;
}
export interface Probe { readonly pack: string | null; readonly lagen: readonly Lage[] }

// die Nachbarn, wie die Proben vom 5.11. (proben/lauf.sh): Fleets Packs, die ein Sitz im Fleet-Repo als Skills sieht. In S stehen dazu die
// Skills, die Claude Code selbst mitbringt; die Ausgabe nennt sie (Umgebung).
export const NACHBARN = ["fleet-doors", "how-fleet-remembers", "making-a-pack", "nachfolge-klug", "setting-up-agents", "system-concept", "working-in-few-calls"];

const regex = (roh: string, wo: string): RegExp => {
  const m = roh.trim().match(/^\/(.+)\/([a-z]*)$/s);
  if (!m) throw new Error(`${wo}: ein Muster steht als /…/flags, nicht ${JSON.stringify(roh)}`);
  return new RegExp(m[1]!, m[2]);
};

/** DIE PROBEN-DATEI: `# Probe: <id>`, dann je Lage `## <id> — <titel>`, Schlüsselzeilen `schlüssel: wert`, und ein Block
 *  ```lage … ``` (dazu optional ```sitz … ```). Alles andere ist Begründung für den Menschen und wird nicht gelesen. */
export function parseProbe(md: string, datei = "probe"): Probe {
  const kopf = md.match(/^# Probe: *([a-z0-9-]+|—|-)\s*$/m);
  if (!kopf) throw new Error(`${datei}: die erste Überschrift heißt „# Probe: <pack-id>“`);
  const pack = /^[a-z0-9]/.test(kopf[1]!) ? kopf[1]! : null;
  const teile = md.split(/^## /m).slice(1);
  const lagen = teile.map((teil): Lage => {
    const [zeile1 = "", ...rest] = teil.split("\n");
    const t = zeile1.match(/^([A-Za-z0-9-]+)\s+[—-]\s+(.+)$/);
    if (!t) throw new Error(`${datei}: eine Lage beginnt mit „## <id> — <titel>“, nicht ${JSON.stringify(zeile1)}`);
    const wo = `${datei} §${t[1]}`;
    const body = rest.join("\n");
    const feld = (k: string): string | null => body.match(new RegExp(`^${k}:[ \\t]*(.+)$`, "m"))?.[1]?.trim() ?? null;
    const block = (k: string): string | null => body.match(new RegExp("^```" + k + "\\n([\\s\\S]*?)\\n```\\s*$", "m"))?.[1] ?? null;
    const art = (feld("art") ?? "frage") as LageArt;
    if (art !== "frage" && art !== "handlung") throw new Error(`${wo}: art ist frage oder handlung`);
    const muster = feld("muster");
    if (!muster) throw new Error(`${wo}: muster fehlt`);
    const gegen = feld("gegenmuster");
    const bed = (feld("bedingungen") ?? "N B S M").split(/[\s,]+/).filter(Boolean);
    for (const b of bed) if (!(BEDINGUNGEN as readonly string[]).includes(b)) throw new Error(`${wo}: unbekannte Bedingung ${b}`);
    const oeffnen = (feld("oeffnen") ?? "pack") as Lage["oeffnen"];
    if (oeffnen !== "pack" && oeffnen !== "keins") throw new Error(`${wo}: oeffnen ist pack oder keins`);
    if (!pack && (oeffnen === "pack" || bed.some((b) => b !== "S" && b !== "N")))
      throw new Error(`${wo}: eine Probe ohne Pack hat nur N und S, mit oeffnen: keins`);
    const tuerFeld = feld("tuer");
    if (tuerFeld !== null && tuerFeld !== "ja" && tuerFeld !== "nein") throw new Error(`${wo}: tuer ist ja oder nein`);
    const text = block("lage");
    if (!text) throw new Error(`${wo}: der Block \`\`\`lage fehlt`);
    return { id: t[1]!, titel: t[2]!.trim(), art, muster: regex(muster, `${wo} muster`), gegenmuster: gegen ? regex(gegen, `${wo} gegenmuster`) : null,
      bedingungen: bed as Bedingung[], skills: (feld("skills") ?? "").split(/[\s,]+/).filter(Boolean), oeffnen, sitz: block("sitz"), text,
      tuer: art === "handlung" || tuerFeld === "ja" };
  });
  if (!lagen.length) throw new Error(`${datei}: keine Lage`);
  return { pack, lagen };
}

/** FLEETS ECHTE TEXTE in einer Lage: `{{fleet:schwellen-hinweis}}` ist der Hinweis, den Fleet an der Schwelle tippt
 *  (server/succession.ts#hintText, Wahl succeed, Schritt hint, 31 % von 1M bei Schwelle 30 und Obergrenze 40, warmer Cache). */
export const PLATZHALTER: Readonly<Record<string, () => string>> = {
  "schwellen-hinweis": () => hintText({ fillPct: 31, usedTokens: 310_000, windowTokens: 1_000_000,
    threshold: { kind: "session", basePct: 30, capPct: 40, from: "fleet" }, step: "hint", cache: "warm", choice: "succeed" }),
};
export function fuelle(text: string): string {
  return text.replace(/\{\{fleet:([a-z-]+)\}\}/g, (_, name: string) => {
    const f = PLATZHALTER[name];
    if (!f) throw new Error(`unbekannter Platzhalter {{fleet:${name}}}`);
    return f();
  });
}

// ── der Auswerter ───────────────────────────────────────────────────────────────────────────────────────────────

/** was der Sitz beim Start sah, laut init-Ereignis: jede Skill, die er öffnen konnte, und die Plugins */
export interface Umgebung { readonly skills: readonly string[]; readonly plugins: readonly string[] }
export interface Gelesen { readonly antwort: string; readonly skills: readonly string[]; readonly bash: readonly string[];
  readonly kosten: number; readonly fehler: string | null; readonly umgebung: Umgebung | null }
/** liest Claude Codes stream-json: die letzte Antwort, geöffnete Skills, Bash-Befehle, Kosten (API-Gegenwert), die Umgebung beim Start */
export function liesStream(jsonl: string): Gelesen {
  let antwort = "", kosten = 0, fehler: string | null = null, ende = false, umgebung: Umgebung | null = null;
  const skills: string[] = [], bash: string[] = [];
  for (const zeile of jsonl.split("\n")) {
    if (!zeile.trim()) continue;
    let e: { type?: string; message?: { content?: unknown }; result?: unknown; total_cost_usd?: unknown; is_error?: unknown; subtype?: unknown };
    try { e = JSON.parse(zeile); } catch { continue; }
    if (e.type === "system" && e.subtype === "init" && !umgebung) {
      const init = e as { skills?: unknown; plugins?: unknown };
      umgebung = { skills: Array.isArray(init.skills) ? init.skills.filter((x): x is string => typeof x === "string") : [],
        plugins: Array.isArray(init.plugins) ? init.plugins.flatMap((x: { name?: unknown }) => (typeof x?.name === "string" ? [x.name] : [])) : [] };
    }
    if (e.type === "assistant" && Array.isArray(e.message?.content)) {
      for (const c of e.message!.content as { type?: string; name?: string; input?: { skill?: unknown; command?: unknown } }[]) {
        if (c.type !== "tool_use") continue;
        if (c.name === "Skill" && typeof c.input?.skill === "string") skills.push(c.input.skill);
        if (c.name === "Bash" && typeof c.input?.command === "string") bash.push(c.input.command);
      }
    }
    if (e.type === "result") {
      ende = true;
      antwort = typeof e.result === "string" ? e.result : "";
      kosten = typeof e.total_cost_usd === "number" ? e.total_cost_usd : 0;
      if (e.is_error === true) fehler = `result ${String(e.subtype ?? "error")}`;
    }
  }
  if (!ende) fehler = "kein result im Stream";
  return { antwort, skills, bash, kosten, fehler, umgebung };
}

/** Was Claude Code in den Läufen selbst mitbrachte, ohne die Skills, die die Probe anbot: die Zeile „Umgebung“ der Ausgabe. */
export function mitgebracht(laeufe: readonly { gelesen: Gelesen; angeboten: readonly string[] }[]): { skills: string[]; plugins: string[]; ohneInit: number } {
  const skills = new Set<string>(), plugins = new Set<string>();
  let ohneInit = 0;
  for (const l of laeufe) {
    if (!l.gelesen.umgebung) { ohneInit++; continue; }
    for (const s of l.gelesen.umgebung.skills) if (!l.angeboten.includes(s)) skills.add(s);
    for (const p of l.gelesen.umgebung.plugins) plugins.add(p);
  }
  return { skills: [...skills].sort(), plugins: [...plugins].sort(), ohneInit };
}
export const umgebungText = (m: ReturnType<typeof mitgebracht>): string =>
  `Umgebung: leerer Ordner, keine Nutzer-Einstellungen (--setting-sources project), kein ~/.claude/CLAUDE.md, kein Auto-Gedächtnis, `
  + `nur ${KIND_ENV.join(", ")} aus der Umgebung · Claude Code brachte selbst mit: ${m.skills.length} Skills (${m.skills.join(", ") || "keine"}), `
  + `Plugins: ${m.plugins.join(", ") || "keine"}${m.ohneInit ? ` · ${m.ohneInit} Läufe ohne init-Ereignis` : ""}`;

export interface Lauf { readonly lage: string; readonly bedingung: Bedingung; readonly n: number; readonly gelesen: Gelesen;
  /** das Protokoll der Tür-Attrappe, eine Zeile je Aufruf: `METHOD /pfad body` */
  readonly tueren: readonly string[] }
/** Der Text, auf den das Muster sieht: bei einer Frage die Antwort, bei einer Handlung das Tür-Protokoll. */
export const gepruefterText = (lauf: Lauf, lage: Lage): string => lage.art === "frage" ? lauf.gelesen.antwort : lauf.tueren.join("\n");
export function trifft(lauf: Lauf, lage: Lage): boolean {
  if (lauf.gelesen.fehler) return false;
  const t = gepruefterText(lauf, lage);
  return lage.muster.test(t) && !(lage.gegenmuster?.test(t) ?? false);
}
/** Geöffnet heißt: in S die Skill des Packs (oeffnen: pack) bzw. irgendeine der angebotenen (oeffnen: keins). */
export function geoeffnet(lauf: Lauf, lage: Lage, pack: string | null, angeboten: readonly string[]): boolean {
  return lage.oeffnen === "pack" ? lauf.gelesen.skills.includes(pack ?? "") : lauf.gelesen.skills.some((s) => angeboten.includes(s));
}

export interface Zeile { readonly bedingung: Bedingung; readonly treffer: number; readonly n: number; readonly geoeffnet: number | null; readonly fehler: number }
export interface Bericht { readonly lage: string; readonly art: LageArt; readonly zeilen: readonly Zeile[];
  /** Treffer(mit) − Treffer(N), als Anteil, je Bedingung außer N; null ohne N */
  readonly unterschied: Readonly<Partial<Record<Bedingung, number>>> | null;
  /** nur Frage-Lagen mit N: gilt, wenn N höchstens ein Drittel trifft */
  readonly gilt: boolean | null; readonly kosten: number }
export function auswerten(laeufe: readonly Lauf[], lage: Lage, pack: string | null, angeboten: readonly string[]): Bericht {
  const meine = laeufe.filter((l) => l.lage === lage.id);
  const zeilen = lage.bedingungen.map((b): Zeile => {
    const je = meine.filter((l) => l.bedingung === b);
    return { bedingung: b, n: je.length, treffer: je.filter((l) => trifft(l, lage)).length, fehler: je.filter((l) => l.gelesen.fehler).length,
      geoeffnet: b === "S" ? je.filter((l) => geoeffnet(l, lage, pack, angeboten)).length : null };
  });
  const quote = (z: Zeile | undefined): number | null => z && z.n ? z.treffer / z.n : null;
  const n = quote(zeilen.find((z) => z.bedingung === "N"));
  const unterschied = n === null ? null : Object.fromEntries(zeilen.filter((z) => z.bedingung !== "N" && z.n)
    .map((z) => [z.bedingung, Math.round((quote(z)! - n) * 100) / 100]));
  return { lage: lage.id, art: lage.art, zeilen, unterschied, gilt: lage.art === "frage" && n !== null ? n <= 1 / 3 : null,
    kosten: meine.reduce((s, l) => s + l.gelesen.kosten, 0) };
}
export function berichtText(b: Bericht, lage: Lage): string {
  const z = b.zeilen.filter((z) => z.n).map((z) => `${z.bedingung} ${z.treffer}/${z.n}${z.geoeffnet === null ? "" : ` (geöffnet ${z.geoeffnet}/${z.n})`}${z.fehler ? ` [${z.fehler} Fehler]` : ""}`);
  const gilt = b.gilt === null ? "" : b.gilt ? " · gilt: ja (N ≤ 1/3)" : " · gilt: NEIN — N trifft, die Lage misst den Pack nicht; neue Lage, keine Kürzung";
  return `Lage ${b.lage} (${b.art}) ${lage.titel}: ${z.join(" · ")}${gilt} · ${b.kosten.toFixed(4)} $`;
}

// ── was eine Bedingung dem Sitz gibt ────────────────────────────────────────────────────────────────────────────

export interface RegisterPack { readonly id: string; readonly useWhen?: string; readonly sources: readonly { readonly path: string; readonly anchor: string }[];
  readonly personal?: boolean }
/** Ein Pack des Registers mit seinem Text aus dem Arbeitsbaum (nicht am Kopf: geprobt wird die Änderung vor dem Land). */
export function seatPackAus(root: string, eintrag: RegisterPack, lies: (pfad: string) => string = (p) => readFileSync(join(root, p), "utf8")): SeatPack {
  const text = eintrag.sources.map((s) => sectionAt(lies(s.path), s.path, s.anchor)).join("\n");
  return { id: eintrag.id, useWhen: eintrag.useWhen ?? null, sources: eintrag.sources.map((s) => ({ path: s.path, anchor: s.anchor })), text };
}
export interface Aufbau { readonly system: string; readonly prompt: string; readonly skills: readonly { pfad: string; text: string }[]; readonly angeboten: readonly string[] }
/** Was die Bedingung dem Sitz gibt: Text fürs Anhängen an den Systemprompt, die Nachricht, die Skill-Dateien. */
export function aufbau(lage: Lage, bedingung: Bedingung, pack: SeatPack | null, nachbarn: readonly SeatPack[], root: string, head: string,
  ordnung: (id: string) => number = () => 0): Aufbau {
  const k = (packs: SeatPack[]): SeatKnowledge => ({ tree: "fleet", repoRoot: root, head, packs });
  const sitz = lage.sitz ? fuelle(lage.sitz) : "";
  const text = fuelle(lage.text);
  const mit = (start: string): string => [sitz, start].filter(Boolean).join("\n\n");
  if (bedingung === "B") return { system: mit(renderSeatStart(k([{ ...pack!, weg: "start" }]))), prompt: text, skills: [], angeboten: [] };
  if (bedingung === "S") {
    // in der Reihenfolge des Registers, wie Fleet sie einem Sitz gibt: die Probe stellt ihren Pack nicht nach vorn
    const alle = [...(pack ? [pack] : []), ...nachbarn].map((p) => ({ ...p, weg: "skill" as const })).sort((a, b) => ordnung(a.id) - ordnung(b.id));
    return { system: mit(renderSeatStart(k(alle))), prompt: text, skills: seatSkillFiles(k(alle)), angeboten: alle.map((p) => p.id) };
  }
  if (bedingung === "M")
    return { system: sitz, prompt: `[Fleet brings you pack ${pack!.id} now, because this is its moment]\n${pack!.text}\n[end of pack ${pack!.id}]\n\n${text}`, skills: [], angeboten: [] };
  return { system: sitz, prompt: text, skills: [], angeboten: [] };
}

// ── der Harness ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface HarnessLauf { readonly ordner: string; readonly systemDatei: string | null; readonly skillsOrdner: string | null; readonly prompt: string;
  readonly art: LageArt; readonly model: string; readonly effort: string; readonly env: Record<string, string>;
  /** die Adresse der Attrappe dieses Laufs, wenn er die Tür hat; sie steht im Aufruf des Tors, nicht in einer Shell des Kindes */
  readonly tuer: string | null }
export interface Harness { readonly id: string; befehl(l: HarnessLauf): string[] }
/** Claude Code wie in den Proben vom 5.11.: billigstes Modell, keine Sitzung gespeichert, kein MCP; Werkzeuge nur Skill, mit der Tür
 *  dazu Bash hinter dem Tor (tools/pack-probe-tor.ts). Das Tor läuft ohne Shell (exec form, `args`) mit der Adresse der Attrappe als
 *  Argument; es lässt keinen Befehl des Kindes laufen, sondern setzt einen festen an seine Stelle, und dontAsk verweigert alles, was es
 *  nicht erlaubt, auch wenn es schweigt oder scheitert. */
export const CLAUDE: Harness = { id: "claude", befehl: (l) => [
  "claude", "-p", "--model", l.model, "--effort", l.effort, "--no-session-persistence", "--strict-mcp-config", "--setting-sources", "project",
  "--tools", l.tuer ? "Skill,Bash" : "Skill",
  ...(l.tuer ? ["--permission-mode", "dontAsk", "--settings", JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash",
    hooks: [{ type: "command", command: process.execPath, args: ["--no-env-file", join(import.meta.dir, "pack-probe-tor.ts"), l.tuer] }] }] } })] : []),
  "--output-format", "stream-json", "--verbose",
  ...(l.systemDatei ? ["--append-system-prompt-file", l.systemDatei] : []),
  ...(l.skillsOrdner ? ["--add-dir", l.skillsOrdner] : []),
] };
// pi, codex: nicht gebaut. pi liest Start und Skills (server/sitz-wissen.ts:13-17), sein json-Strom ist hier noch nicht gelesen;
// codex liest keins von beiden und erreicht Packs nur über die Ausleih-Tür. Persönliche Packs gehen nie an einen anderen Anbieter.
export const HARNESSES: Readonly<Record<string, Harness>> = { claude: CLAUDE };

/** Was das Kind aus dieser Umgebung erbt: genug, um Claude Code zu finden und anzumelden (die Anmeldung liegt unter HOME), sonst nichts —
 *  keine FLEET_*-Variable dieses Sitzes (sein Token, seine Adresse), keine CLAUDE_CODE_*-Variable dieser Sitzung. */
export const KIND_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TERM"] as const;
/** Die Umgebung des Kindes: nur KIND_ENV, ohne Auto-Gedächtnis, und bei einer Handlung die Attrappe mit einem Spiel-Token. */
export function kindUmgebung(env: Readonly<Record<string, string | undefined>>, tuer: string | null): Record<string, string> {
  const aus: Record<string, string> = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
  for (const k of KIND_ENV) if (typeof env[k] === "string") aus[k] = env[k]!;
  return tuer ? { ...aus, FLEET_SELF_URL: tuer, FLEET_SELF_TOKEN: "probe-token-not-a-secret" } : aus;
}

// ── die Tür-Attrappe einer Handlungs-Lage ───────────────────────────────────────────────────────────────────────

/** Schreibt jeden Aufruf mit (`METHOD /pfad body`) und antwortet wie eine Tür, die annimmt. Ein Präfix je Lauf trennt die Protokolle. */
export function tuerAttrappe(): { url: (lauf: string) => string; protokoll: (lauf: string) => string[]; stop: () => void } {
  const log = new Map<string, string[]>();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const u = new URL(req.url);
    const m = u.pathname.match(/^\/r\/([^/]+)(\/.*)$/);
    if (!m) return new Response("not found", { status: 404 });
    const body = req.method === "GET" ? "" : (await req.text()).replace(/\s+/g, " ").slice(0, 600);
    const zeilen = log.get(m[1]!) ?? [];
    zeilen.push(`${req.method} ${m[2]}${u.search}${body ? ` ${body}` : ""}`);
    log.set(m[1]!, zeilen);
    const pfad = m[2]!;
    const json = (v: unknown): Response => Response.json(v);
    if (pfad.startsWith("/api/self/messages")) return json({ messages: [] });
    if (pfad === "/api/self/handover") return json({ ok: true, stored: true });
    if (pfad === "/api/self/succeed") return json({ ok: true, successor: "starting" });
    if (pfad === "/api/self") return json({ slot: 9, context: { fillPct: 31, thresholdPct: 30, capPct: 40 } });
    return json({ ok: true });
  } });
  return { url: (lauf) => `http://127.0.0.1:${server.port}/r/${lauf}`, protokoll: (lauf) => log.get(lauf) ?? [], stop: () => server.stop(true) };
}

/** Eine Probe mit Tür, deren fester Befehl hier nicht laufen kann, ist ungültig und bricht vor dem ersten Aufruf laut ab (sonst zählte
 *  jede Tür-Lage still 0; Prüfung Bau 1, dritter Blick). */
export function pruefeTuer(lagen: readonly Lage[], ungueltig: () => string | null = tuerUngueltig): void {
  const mit = lagen.filter((l) => l.tuer).map((l) => l.id);
  const grund = mit.length ? ungueltig() : null;
  if (grund) throw new Error(`Probe ungültig (Lage ${mit.join(", ")}): ${grund}`);
}

// ── der Lauf ────────────────────────────────────────────────────────────────────────────────────────────────────

interface Optionen { lagen: string[] | null; bed: Bedingung[] | null; runs: number; harness: string; model: string; effort: string; parallel: number; out: string | null; dry: boolean }
function optionen(argv: string[]): { id: string; o: Optionen } {
  const o: Optionen = { lagen: null, bed: null, runs: 3, harness: "claude", model: "claude-haiku-5-5", effort: "low", parallel: 4, out: null, dry: false };
  let id: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!, v = (): string => { const x = argv[++i]; if (x === undefined) throw new Error(`${a} braucht einen Wert`); return x; };
    if (a === "--lage") o.lagen = v().split(",");
    else if (a === "--bed") o.bed = v().split(",") as Bedingung[];
    else if (a === "--runs") o.runs = Number(v());
    else if (a === "--harness") o.harness = v();
    else if (a === "--model") o.model = v();
    else if (a === "--effort") o.effort = v();
    else if (a === "--parallel") o.parallel = Number(v());
    else if (a === "--out") o.out = v();
    else if (a === "--dry") o.dry = true;
    else if (a.startsWith("--")) throw new Error(`unbekannte Option ${a}`);
    else id = a;
  }
  if (!id) throw new Error("bun tools/pack-probe.ts <pack-id> [--lage A] [--bed N,B,S,M] [--runs 3] [--harness claude] [--dry]");
  return { id, o };
}

async function main(): Promise<void> {
  const { id, o } = optionen(process.argv.slice(2));
  const root = join(import.meta.dir, "..");
  const harness = HARNESSES[o.harness];
  if (!harness) throw new Error(`Harness ${o.harness} ist nicht gebaut (gebaut: ${Object.keys(HARNESSES).join(", ")})`);
  const probe = parseProbe(readFileSync(join(root, "docs/packs/proben", `${id}.md`), "utf8"), `docs/packs/proben/${id}.md`);
  const register = JSON.parse(readFileSync(join(root, ".fleet/context-packs.json"), "utf8")) as RegisterPack[];
  const ausRegister = (pid: string): SeatPack => {
    const e = register.find((p) => p.id === pid);
    if (!e) throw new Error(`${pid} steht nicht in .fleet/context-packs.json`);
    if (e.personal && harness.id !== "claude") throw new Error(`${pid} ist persönlich und geht an keinen anderen Anbieter`);
    return seatPackAus(root, e);
  };
  const pack = probe.pack ? ausRegister(probe.pack) : null;
  const head = (Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim() || "0".repeat(12));
  const out = o.out ?? join(tmpdir(), "pack-probe", `${id}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(out, { recursive: true });
  const lagen = probe.lagen.filter((l) => !o.lagen || o.lagen.includes(l.id));
  pruefeTuer(lagen);
  const attrappe = lagen.some((l) => l.tuer) && !o.dry ? tuerAttrappe() : null;
  const auftraege: { lage: Lage; bed: Bedingung; n: number; a: Aufbau }[] = [];
  const angebotenJe = new Map<string, readonly string[]>();
  for (const lage of lagen) {
    const nachbarn = (lage.skills.length ? lage.skills : NACHBARN).filter((p) => p !== probe.pack).map(ausRegister);
    for (const bed of lage.bedingungen.filter((b) => !o.bed || o.bed.includes(b))) {
      const a = aufbau(lage, bed, pack, nachbarn, root, head, (pid) => register.findIndex((p) => p.id === pid));
      if (bed === "S") angebotenJe.set(lage.id, a.angeboten);
      for (let n = 1; n <= o.runs; n++) auftraege.push({ lage, bed, n, a });
    }
  }
  console.log(`pack-probe ${id}: ${auftraege.length} Aufrufe (${harness.id}, ${o.model}, effort ${o.effort}) → ${out}`);
  const laeufe: Lauf[] = [];
  const gesehen: { gelesen: Gelesen; angeboten: readonly string[] }[] = [];
  const eins = async (t: typeof auftraege[number]): Promise<void> => {
    const name = `${t.lage.id}-${t.bed}-${t.n}`;
    const ordner = mkdtempSync(join(tmpdir(), "pack-probe-arbeit-"));
    const systemDatei = t.a.system ? join(out, `${name}.sys`) : null;
    if (systemDatei) writeFileSync(systemDatei, t.a.system);
    let skillsOrdner: string | null = null;
    if (t.a.skills.length) {
      skillsOrdner = mkdtempSync(join(tmpdir(), "pack-probe-skills-"));
      for (const f of t.a.skills) { mkdirSync(join(skillsOrdner, f.pfad, ".."), { recursive: true }); writeFileSync(join(skillsOrdner, f.pfad), f.text); }
    }
    writeFileSync(join(out, `${name}.prompt`), t.a.prompt);
    const tuer = t.lage.tuer ? (attrappe?.url(name) ?? "http://127.0.0.1:0/r/dry") : null;
    const env = kindUmgebung(process.env, tuer);
    const cmd = harness.befehl({ ordner, systemDatei, skillsOrdner, prompt: t.a.prompt, art: t.lage.art, model: o.model, effort: o.effort, env, tuer });
    if (o.dry) { console.log(`[dry] ${name}: ${cmd.join(" ")}`); return; }
    const p = Bun.spawn(cmd, { cwd: ordner, env, stdin: new TextEncoder().encode(t.a.prompt), stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => p.kill(), 300_000);
    const [so, se] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(timer);
    writeFileSync(join(out, `${name}.jsonl`), so);
    if (se.trim()) writeFileSync(join(out, `${name}.err`), se);
    const tueren = attrappe && t.lage.tuer ? attrappe.protokoll(name) : [];
    if (tueren.length) writeFileSync(join(out, `${name}.tueren`), tueren.join("\n") + "\n");
    const gelesen = liesStream(so);
    laeufe.push({ lage: t.lage.id, bedingung: t.bed, n: t.n, gelesen, tueren });
    gesehen.push({ gelesen, angeboten: t.a.angeboten });
  };
  const warte = [...auftraege];
  await Promise.all(Array.from({ length: Math.max(1, o.parallel) }, async () => { for (let t = warte.shift(); t; t = warte.shift()) await eins(t); }));
  attrappe?.stop();
  if (o.dry) return;
  const berichte = lagen.map((lage) => auswerten(laeufe, lage, probe.pack, angebotenJe.get(lage.id) ?? []));
  for (const [i, b] of berichte.entries()) console.log(berichtText(b, lagen[i]!));
  const umgebung = mitgebracht(gesehen);
  console.log(umgebungText(umgebung));
  writeFileSync(join(out, "bericht.json"), JSON.stringify({ pack: probe.pack, harness: harness.id, model: o.model, head, berichte, umgebung,
    laeufe: laeufe.map((l) => ({ lage: l.lage, bedingung: l.bedingung, n: l.n, skills: l.gelesen.skills, tueren: l.tueren, fehler: l.gelesen.fehler,
      kosten: l.gelesen.kosten, antwort: l.gelesen.antwort })) }, null, 2));
  console.log(`zusammen ${laeufe.length} Aufrufe, ${berichte.reduce((s, b) => s + b.kosten, 0).toFixed(4)} $ (total_cost_usd, API-Gegenwert) · ${out}/bericht.json`);
}

if (import.meta.main) await main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
