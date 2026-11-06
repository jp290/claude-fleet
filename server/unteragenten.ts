// ROLLEN ALS SUBAGENTEN (Plan 2 §2.2, T7): ein Subagent startet frisch und bekommt nur seinen Prompt; Fleets Start-Block des
// Sitzes bekommt er nicht (code.claude.com/docs/en/sub-agents: „Subagents receive only this system prompt plus basic environment
// details“). Die Packs, die für seine Arbeit geschrieben sind (wie man für einen Sitz recherchiert, wie man Fleets Türen angreift),
// erreichten also den Sitz, nicht den Subagenten, der die Arbeit tut. Darum rendert Fleet eine Rolle als Claude-Code-Agent-Datei
// in den Ordner der Belegung, den der Start mit `--add-dir` bekommt: Name = Rollen-Kennung, Beschreibung = wofür, Körper =
// Starttext der Rolle und ihre Packs wörtlich („[Zitat entfernt]“, ebd.).
//
// ZWEI WEGE, je nachdem, ob sich der Inhalt in der laufenden Session ändern kann (Agent-Dateien in einem `--add-dir` liest Claude
// Code nur beim Start, Skills dort lädt es live neu; ebd. und code.claude.com/docs/en/skills):
// - KÖRPER (Weg A): eine Rolle aus Fleets Code (die Regalrollen, server/setup-datei.ts#REGAL_ROLLEN) ändert sich nur mit Fleets
//   Code; ihr Text steht im Körper, und der Sitz sieht davon nichts als die Beschreibung im Agent-Werkzeug.
// - SKILL (Weg A′): eine hier gebildete oder importierte Rolle kann ihre Bildnerin neu bilden. Ihr Text steht im Skill
//   `fleet-role-<id>`, den die Agent-Datei unter `skills:` vorlädt; Fleet schreibt ihn neu, wenn die Rolle neu gebildet wird, und der
//   nächste Subagent liest den neuen Text. Preis: der Sitz sieht eine Zeile mehr in seiner Skill-Liste (ein Skill mit
//   `disable-model-invocation` lässt sich nicht vorladen, ebd.).
//
// Rechte gelten nicht: ein Subagent arbeitet mit den Werkzeugen und dem Token des Sitzes. Eine Rolle der Stufe „lesen“ verliert Write, Edit
// und NotebookEdit (`disallowedTools`), behält aber Bash — ein Prüfer braucht es für Tests, und Bash kann schreiben (Prüfung Bau 6: `touch`
// lief 2/2). Dass sie keine Datei ändert, ist also eine Anweisung, kein Zaun; Beschreibung und Startzeile sagen das (LESEND_SATZ).
// DER NAME (Prüfung Bau 6, D1): eine Agent-Datei des Projekts (.claude/agents/researcher.md) gewinnt gegen eine gleichnamige im --add-dir, gemessen
// 2/2. Darum heißt Fleets Agent `fleet-<rollen-id>` (agentName): ein Name, den kein Projekt zufällig trägt, und der Start nennt genau ihn.
// DIE DATENGRENZE (server/datengrenze.ts): Agent-Dateien liest nur Claude Code; ein Sitz, der nicht Anthropic ist, bekommt keine
// Datei, und ein persönlicher Pack geht in keine Rolle eines solchen Sitzes. Rein bis auf rolleSkillSchreiben.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RoleStein, SetupPack } from "./setup-datei";

/** Die Rollen, die jeder Claude-Sitz mit eingeschalteter Bibliothek als Subagenten bekommt, wenn niemand eine Liste nennt. */
export const FLEET_UNTERAGENTEN: readonly string[] = ["researcher", "checker"];
/** Wofür Fleets eigene Rollen als Subagenten taugen: die Beschreibung, nach der der Sitz wählt. Die Starttexte bleiben die der Rollen. */
const WOFUER: Readonly<Record<string, string>> = {
  researcher: "Use for research: finding out what is true in code, docs or on the web, each finding with its source.",
  checker: "Use for an independent check of work someone built: its own examples and oracle, concrete defects with the input that shows each.",
  builder: "Use to build one goal to done on the current branch, until its check is green.",
};
/** Was eine Rolle der Stufe „lesen“ als Subagent ist: ohne Schreibwerkzeuge, mit Bash, das Fleet nicht einzäunt. */
export const LESEND_SATZ = "It is told to change no file; Fleet sets no fence for its Bash.";
/** Der Name, unter dem Claude Code den Subagenten ruft (subagent_type) und unter dem seine Datei liegt. */
export const agentName = (id: string): string => `fleet-${id}`;
const ROLLE_ID = /^[a-z][a-z0-9-]{0,79}$/;
const MAX = 8;
/** Was ein Sitz nennt: eine Liste von Rollen-Kennungen, je eine einmal, höchstens acht; leer = keine Subagenten. Rein. */
export function unteragentenWahl(v: unknown): { ok: true; wahl: string[] } | { ok: false; error: string } {
  if (!Array.isArray(v) || v.length > MAX || !v.every((x): x is string => typeof x === "string" && ROLLE_ID.test(x)) || new Set(v).size !== v.length)
    return { ok: false, error: `subagents is a list of distinct role ids (at most ${MAX}), for example ["researcher", "checker"] — [] gives none` };
  return { ok: true, wahl: [...v] };
}

export interface Unteragent {
  readonly id: string; readonly name: string; readonly von: string;
  readonly weg: "body" | "skill";
  /** der Starttext und die Packs, wie der Subagent sie liest */
  readonly text: string;
  readonly packs: readonly string[];
  readonly beschreibung: string;
  readonly lesend: boolean;
}

const packAbschnitt = (p: SetupPack): string =>
  `--- pack ${p.id} (${p.sources.map((q) => `${q.path} · ${q.anchor}`).join(" + ")}) ---\n${p.text}`;
const ersterSatz = (text: string): string => (text.trim().split(/\n\s*\n/)[0] ?? "").replace(/\s+/g, " ").match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? text.trim().slice(0, 160);

/** Eine Rolle als Subagent. `eingebaut`: der Stein liegt in Fleets Code (Weg A), sonst Weg A′. `ohnePersoenliches`: der Sitz ist nicht
 *  Anthropic — dann bleibt jeder persönliche Pack draußen und steht als Zeile in `weggelassen`. Ein Pack ohne Text fehlt ebenso. Rein. */
export function unteragentAusStein(stein: RoleStein, von: string, eingebaut: boolean, ohnePersoenliches: boolean):
  { agent: Unteragent; weggelassen: string[] } {
  const weggelassen: string[] = [];
  const packs = stein.packs.filter((p) => {
    if (p.text === null) { weggelassen.push(`− pack ${p.id} in subagent ${stein.role.id}: ${p.personal === true ? "personal, its text stays with its person" : "no text here"}`); return false; }
    if (p.personal === true && ohnePersoenliches) { weggelassen.push(`− pack ${p.id} in subagent ${stein.role.id}: personal, not delivered to this seat's model`); return false; }
    return true;
  });
  const kopf = `FLEET ROLE ${stein.role.id} (${stein.role.name}, ${von}). You run as a subagent of a seat in Fleet: the seat that called you is whoever opened you, and your last message is your report to it.`;
  const text = [kopf, stein.role.start.text.trim(), ...packs.map(packAbschnitt)].join("\n\n");
  const lesend = stein.role.stufe === "lesen";
  const beschreibung = `${WOFUER[stein.role.id] ?? ersterSatz(stein.role.start.text)}${lesend ? ` ${LESEND_SATZ}` : ""} (Fleet role ${stein.role.name})`;
  return { agent: { id: stein.role.id, name: stein.role.name, von, weg: eingebaut ? "body" : "skill", text, packs: packs.map((p) => p.id),
    beschreibung, lesend }, weggelassen };
}

export const rolleSkillName = (id: string): string => `fleet-role-${id}`;
const rolleSkillPfad = (id: string): string => `.claude/skills/${rolleSkillName(id)}/SKILL.md`;
/** Der Skill eines Subagenten auf Weg A′: Starttext und Packs; die Beschreibung sagt dem Sitz, dass er nicht seiner ist. */
export const rolleSkillText = (a: Unteragent): string =>
  `---\nname: ${rolleSkillName(a.id)}\ndescription: ${JSON.stringify(`The start text and packs of your subagent ${a.id}, preloaded into it. Not for you to open: call the subagent ${agentName(a.id)} instead.`)}\n---\n${a.text}\n`;
/** Die Agent-Datei: Name, Beschreibung, bei „lesen“ ohne Schreibwerkzeuge, bei Weg A′ mit dem vorgeladenen Skill; der Körper ist der
 *  Text (Weg A) oder ein Satz, der auf den Skill zeigt. Kein `model`: der Subagent läuft auf dem Modell, das Claude Code ihm gibt. */
export function agentDateiText(a: Unteragent): string {
  return ["---", `name: ${agentName(a.id)}`, `description: ${JSON.stringify(a.beschreibung)}`,
    ...(a.lesend ? ["disallowedTools: Write, Edit, NotebookEdit"] : []),
    ...(a.weg === "skill" ? ["skills:", `  - ${rolleSkillName(a.id)}`] : []), "---",
    a.weg === "body" ? a.text : `FLEET ROLE ${a.id} (${a.name}, ${a.von}). Your role's start text and packs are in the preloaded skill ${rolleSkillName(a.id)}: they are your instructions.`,
  ].join("\n") + "\n";
}
export const agentPfad = (id: string): string => `.claude/agents/${agentName(id)}.md`;
/** Die Dateien, relativ zum Ordner der Belegung (server/sitz-wissen.ts#seatSkillsDir). */
export function unteragentDateien(agents: readonly Unteragent[]): { pfad: string; text: string }[] {
  return agents.flatMap((a) => [{ pfad: agentPfad(a.id), text: agentDateiText(a) },
    ...(a.weg === "skill" ? [{ pfad: rolleSkillPfad(a.id), text: rolleSkillText(a) }] : [])]);
}

/** Die + Zeile je Subagent, wie Start, seats/open und einrichten sie zeigen. */
export const unteragentZeile = (a: Unteragent): string =>
  `+ subagent ${agentName(a.id)} (role ${a.name}, ${a.von}${a.weg === "skill" ? ", its text in the skill " + rolleSkillName(a.id) : ""}${a.lesend ? "; without Write and Edit, its Bash unfenced" : ""}): ${a.packs.length ? a.packs.map((id) => `+ pack ${id}`).join(", ") : "no packs"}`;
// DER BLOCK ZEIGT, WAS STARTET: je Subagent seine + Zeile, wie Info → Setup sie führt. Dass er für den Aufruf nötig ist, ist NICHT gezeigt
// (Bau 6 und seine Prüfung, Haiku 5.5, n = 3, eine Recherche-Aufgabe ohne genannten Agenten): nur die Agent-Dateien riefen 2/3 researcher
// (1/3 Explore), mit dem Block 3/3 — ein Lauf von dreien ist Rauschen; mit den Namen fleet-<id> und diesem kürzeren Block wieder 2/3 und 3/3.
// Die Beschreibungen stehen nicht darin: Claude Code listet sie selbst im Agent-Werkzeug. So kostet der Block für researcher und checker
// 223 Tokens im ersten Zug (545 B; vorher 814 B, etwa 290 Tokens). Was das Modell nicht weiß, steht im Kopf: dass ein Fork trägt, was der Sitz trägt.
export const UNTERAGENTEN_KOPF = "YOUR SUBAGENTS (server/unteragenten.ts): Claude Code agents Fleet gave this seat, each starting with its role's text "
  + "and packs, which you don't carry. Call one by its name; a fork carries what you carry instead.";
/** Der Block im Start; leer ohne Subagenten. Rein. */
export function unteragentenBlock(agents: readonly Unteragent[]): string {
  if (!agents.length) return "";
  return [UNTERAGENTEN_KOPF, ...agents.map(unteragentZeile)].join("\n");
}

/** WEG A′ ZUR LAUFZEIT: eine Rolle wurde neu gebildet; ihr Skill im Ordner einer laufenden Belegung wird ersetzt (atomar), und der nächste
 *  Subagent dieser Session liest den neuen Text. Die Agent-Datei bleibt: Claude Code liest sie in einem --add-dir nur beim Start. */
export function rolleSkillSchreiben(ordner: string, a: Unteragent): void {
  const ziel = `${ordner}/${rolleSkillPfad(a.id)}`;
  mkdirSync(dirname(ziel), { recursive: true });
  writeFileSync(`${ziel}.${process.pid}.tmp`, rolleSkillText(a));
  renameSync(`${ziel}.${process.pid}.tmp`, ziel);
}
