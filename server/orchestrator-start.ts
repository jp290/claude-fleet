// DER START DER ORCHESTRATORIN — Richtung, Rolle, Systemkonzept und ihre Packs, mehr nicht: fünf ganz oder bis auf zwei Abschnitte, von
// einem sechsten nur der Abschnitt, den sie bei jeder Bitte braucht, und der Instanzweg als Abschnitt seiner Quelle (ORCHESTRATOR_PACK_QUELLEN).
//
// Der Owner will, dass sie mit einem kleinen, lesbaren Setup startet statt mit Rollenkarte, Box und
// Rollen-Render (TASK.md, Runde 1; vierte Fassung, Runde 4). Die acht Texte liegen im Repo und
// gehören ihrem Autor: dieses Modul liest sie, es schreibt keinen Wortlaut um. Spawn, Nachfolge und
// Fassung rufen dieselbe Lesefunktion, damit „was du siehst“ und „was startet“ dieselben Bytes sind.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sectionAt } from "../context-sections";
import { liesEigenePacks, PLATZ_DER_PERSON_ID, PRIVATER_OWNER_PACK_ID } from "./eigene-packs";

/** Der erste Startteil: die Richtung, in der die Orchestratorin arbeitet. */
export const ORCHESTRATOR_DIRECTION_PATH = "docs/start/direction.md";
export const ORCHESTRATOR_ROLE_PATH = "docs/start/orchestrator.md";
export const ORCHESTRATOR_START_PATH = "docs/start/system-concept.md";
/** die allgemeinen Packs aus dem Repo, je mit dem Teil, den ihr Start liest; `writing-for-agents` bleibt ein Verweis der Rolle. Der private Teil des Owners
 *  (working-with-this-owner) liegt NICHT hier: die Orchestratorin schreibt ihn selbst durch POST /api/self/packs in Fleet's
 *  Zustandsordner, und ihr Start liest ihn dort, wenn er existiert (owner 26.10.). Ausleihen darf ihn nur sie und ein Sitz,
 *  dessen eigener Start ihn trägt, im Start oder als Skill (server.ts#startDesSitzes); jeder andere Sitz hört das an der
 *  Ausleih-Tür (server/datengrenze.ts#persoenlicheAusleiheFehlt). */
/** Je Pack, was ihr Start von ihm liest (Entscheid der Orchestratorin 6.11. zu Frage 3, Bau 7): `nur` = dieser eine Abschnitt, unter dem
 *  Titel seines Packs; `ohne` = der Pack ohne diese Abschnitte. Der Wortlaut bleibt der der Datei, geschnitten wird nur an Überschriften.
 *  „Where a request goes“ fällt bei jeder Bitte des Owners an und gehört darum in den Start; „[Zitat entfernt]“ und „[Zitat entfernt]“
 *   braucht sie nur beim Messen und Öffnen, und andere Sitze tragen setting-up-agents weiter ganz. */
/** `anker` = nur dieser Abschnitt einer Datei, die kein Pack ist, so wie das Register (.fleet/context-packs.json) ihn schneidet
 *  (`sectionAt`), ohne fremden Titel: so liest sie den Instanzweg (`owner-instanzweg`), den ihre Probe als tragend gemessen hat. */
export interface OrchestratorPackQuelle { readonly pfad: string; readonly nur?: string; readonly ohne?: readonly string[]; readonly anker?: string;
  /** die Kennung im Register (.fleet/context-packs.json), unter der ein Abschnitt reist, dessen Datei kein Pack ist (server/setup-datei.ts) */
  readonly register?: string }
export const ORCHESTRATOR_PACK_QUELLEN: readonly OrchestratorPackQuelle[] = [
  { pfad: "docs/packs/setting-up-agents.md", ohne: ["## Seeing what a start costs", "## Two examples"] },
  { pfad: "docs/packs/operating-a-constellation.md", nur: "## Where a request goes" },
  { pfad: "docs/messungen/2026-10-04-pruefung-owner-gespraech-r1-r5.md", anker: "### Source section for the pack: working on another instance",
    register: "owner-instanzweg" },
  { pfad: "docs/packs/working-with-the-owner.md" },
  { pfad: "docs/packs/how-fleet-remembers.md" },
  { pfad: "docs/packs/who-it-is-for.md" },
  { pfad: "docs/packs/sharpening-an-order.md" },
];
export const ORCHESTRATOR_PACK_PATHS: readonly string[] = ORCHESTRATOR_PACK_QUELLEN.map((quelle) => quelle.pfad);

export interface OrchestratorStartDatei {
  readonly id: string;
  readonly pfad: string;
  readonly text: string;
  readonly bytes: number;
}

export interface OrchestratorStart {
  readonly direction: OrchestratorStartDatei;
  readonly rolle: OrchestratorStartDatei;
  readonly start: OrchestratorStartDatei;
  readonly packs: readonly OrchestratorStartDatei[];
  /** die Summe aller Startdateien — die Zahl, die der Owner mit `wc -c` gemessen hat */
  readonly bytes: number;
}

export interface OrchestratorStartTeile {
  readonly direction: OrchestratorStartDatei | null;
  readonly rolle: OrchestratorStartDatei | null;
  readonly start: OrchestratorStartDatei | null;
  /** the general packs (each as its start reads it), then the owner's private pack when it exists (never null for the private one) */
  readonly packs: readonly (OrchestratorStartDatei | null)[];
  /** warum eine Datei fehlt; leer = direction, role, system concept and the five general packs are read. A missing private pack is
   *  not a gap: without it the start is complete and says nothing is missing (owner 26.10.). */
  readonly fehlt: readonly string[];
}

function lese(repoRoot: string, id: string, pfad: string): OrchestratorStartDatei | null {
  try {
    const text = readFileSync(join(repoRoot, pfad), "utf8");
    return { id, pfad, text, bytes: Buffer.byteLength(text) };
  } catch {
    return null;
  }
}

/** Der Teil eines Packs, den ihr Start liest: ganz, ein Abschnitt unter dem Titel des Packs, oder ohne genannte Abschnitte. Ein `nur`, dessen
 *  Überschrift fehlt, ist eine Lücke (null), nie der ganze Pack; ein `ohne`, dessen Überschrift fehlt, schneidet nichts. Rein. */
export function orchestratorPackTeil(text: string, quelle: OrchestratorPackQuelle): string | null {
  if (quelle.anker) {
    const abschnitt = sectionAt(text, quelle.pfad, quelle.anker);
    return abschnitt ? `${abschnitt.trimEnd()}\n` : null;
  }
  if (quelle.nur) {
    const abschnitt = orchestratorRoleSection(text, quelle.nur);
    if (!abschnitt) return null;
    const titel = text.split("\n").find((zeile) => /^# /.test(zeile));
    return `${titel ? `${titel}\n\n` : ""}${abschnitt}\n`;
  }
  let rest = text;
  for (const ueberschrift of quelle.ohne ?? []) {
    const abschnitt = orchestratorRoleSection(rest, ueberschrift);
    if (abschnitt) rest = rest.replace(abschnitt, "");
  }
  return rest === text ? text : `${rest.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** Die Texte in ihrer Ordnung, die fehlenden ausgelassen (für Fassung und Beleg). */
export function orchestratorStartDateien(teile: OrchestratorStartTeile): readonly OrchestratorStartDatei[] {
  return [teile.direction, teile.rolle, teile.start, ...teile.packs]
    .filter((datei): datei is OrchestratorStartDatei => datei !== null);
}

/** DER PRIVATE PACK DES OWNERS, wenn er in Fleet's Zustand liegt (owner 26.10.: der persönliche Teil wird nicht veröffentlicht,
 *  die Orchestratorin bekommt ihn aber weiter). Ein fehlender oder unlesbarer Pack ist keine Lücke und wird nicht als `fehlt` gemeldet. */
function privaterOwnerPack(stateDir: string | null | undefined): OrchestratorStartDatei | null {
  if (!stateDir) return null;
  const pack = liesEigenePacks(stateDir).find((eigen) => eigen.id === PRIVATER_OWNER_PACK_ID);
  return pack ? { id: "pack-owner", pfad: pack.pfad, text: pack.text, bytes: pack.bytes } : null;
}

/** DER PLATZ DER PERSON (server/eigene-packs.ts#PLATZ_DER_PERSON_ID): hat die Person unter `working-with-the-owner` ihren eigenen Text geschrieben, liest
 *  die Orchestratorin ihn statt des neutralen aus dem Repo — so verspricht es docs/packs/fleet-doors-tools.md (POST /api/self/packs), und so gibt ihn
 *  die Ausleih-Tür (GET /api/self/context/working-with-the-owner). Ohne ihn bleibt der neutrale Text des Repos. */
const PLATZ_DER_PERSON_PFAD = "docs/packs/working-with-the-owner.md";
function platzDerPerson(stateDir: string | null | undefined): OrchestratorStartDatei | null {
  if (!stateDir) return null;
  const pack = liesEigenePacks(stateDir).find((eigen) => eigen.id === PLATZ_DER_PERSON_ID);
  return pack ? { id: "", pfad: pack.pfad, text: pack.text, bytes: pack.bytes } : null;
}

/** Die Texte einzeln, mit den fehlenden als `null` und ihrem Grund — nie eine leere Zeile. `stateDir` adds the owner's private
 *  pack when it exists there; without it the start is exactly the repo texts (owner 26.10.). */
/** `persoenlich` false: a seat of another provider than Anthropic (server/datengrenze.ts#traegtPersoenliches) — neither the owner's private pack nor the
 *  person's own place reaches it; it reads the repo's neutral texts only. */
export function readOrchestratorStartParts(repoRoot: string, stateDir: string | null = null, persoenlich = true): OrchestratorStartTeile {
  const direction = lese(repoRoot, "direction", ORCHESTRATOR_DIRECTION_PATH);
  const rolle = lese(repoRoot, "rolle", ORCHESTRATOR_ROLE_PATH);
  const start = lese(repoRoot, "start", ORCHESTRATOR_START_PATH);
  const platz = persoenlich ? platzDerPerson(stateDir) : null;
  const allgemein = ORCHESTRATOR_PACK_QUELLEN.map((quelle, index) => {
    if (platz && quelle.pfad === PLATZ_DER_PERSON_PFAD) return { ...platz, id: `pack-${index + 1}` };
    const datei = lese(repoRoot, `pack-${index + 1}`, quelle.pfad);
    const teil = datei ? orchestratorPackTeil(datei.text, quelle) : null;
    return datei && teil !== null ? { ...datei, text: teil, bytes: Buffer.byteLength(teil) } : null;
  });
  const privat = persoenlich ? privaterOwnerPack(stateDir) : null, packs = [...allgemein, ...(privat ? [privat] : [])];
  const fehlt: string[] = [];
  if (!direction) fehlt.push(ORCHESTRATOR_DIRECTION_PATH);
  if (!rolle) fehlt.push(ORCHESTRATOR_ROLE_PATH);
  if (!start) fehlt.push(ORCHESTRATOR_START_PATH);
  for (const [index, pack] of allgemein.entries()) if (!pack) {
    const quelle = ORCHESTRATOR_PACK_QUELLEN[index]!;
    const teil = quelle.nur ?? quelle.anker;
    fehlt.push(teil ? `${quelle.pfad} ${teil}` : quelle.pfad);
  }
  return { direction, rolle, start, packs, fehlt };
}

/** Die Texte ganz, oder der Grund, warum dieser Start nicht aus ihnen gebaut werden kann. */
export function readOrchestratorStart(repoRoot: string, stateDir: string | null = null):
  { readonly ok: true; readonly value: OrchestratorStart } | { readonly ok: false; readonly error: string } {
  const teile = readOrchestratorStartParts(repoRoot, stateDir);
  if (!teile.direction || !teile.rolle || !teile.start || teile.packs.some((pack) => pack === null))
    return { ok: false, error: `der Start der Orchestratorin ist nicht vollständig: ${teile.fehlt.join(", ")}` };
  const packs = teile.packs as readonly OrchestratorStartDatei[];
  return { ok: true, value: { direction: teile.direction, rolle: teile.rolle, start: teile.start, packs,
    bytes: [teile.direction, teile.rolle, teile.start, ...packs].reduce((sum, datei) => sum + datei.bytes, 0) } };
}

/** Der Text, den die Session bekommt: alle Startdateien in ihrer Ordnung, durch eine Leerzeile getrennt. */
export function renderOrchestratorStart(start: OrchestratorStart): string {
  return [start.direction.text, start.rolle.text, start.start.text, ...start.packs.map((pack) => pack.text)].join("\n\n");
}

/** Der erste fette Satz der Rolle — der Satz, der in der Fassung unter „Aufgabe“ steht. */
export function orchestratorRoleSentence(roleText: string): string {
  const line = roleText.split("\n").find((entry) => /^\*\*.+\*\*$/.test(entry.trim()));
  return (line ?? roleText.split("\n").find((entry) => entry.trim() && !entry.startsWith("#")) ?? "").trim().replace(/^\*\*|\*\*$/g, "");
}

/** Eine Markdown-Überschrift der Rolle, von ihrer Zeile bis zur nächsten Überschrift gleicher oder höherer Ebene. */
export function orchestratorRoleSection(roleText: string, heading: string): string {
  const lines = roleText.split("\n");
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) return "";
  const level = (heading.match(/^#+/) ?? [""])[0]!.length;
  let end = start + 1;
  while (end < lines.length) {
    const hit = /^(#{1,6})\s/.exec(lines[end]!);
    if (hit && hit[1]!.length <= level) break;
    end++;
  }
  return lines.slice(start, end).join("\n").trim();
}

/** Was unter „Arbeitet mit, endet“ steht: der Abschnitt der Rolle, der die Übergabe beschreibt. */
export function orchestratorWorkEnds(roleText: string): string {
  return orchestratorRoleSection(roleText, "## Handing over");
}

/** Der Start auch dann, wenn eine Quelle fehlt: die gelesenen Texte und EINE Zeile, die die Lücke nennt. */
export function renderOrchestratorStartParts(teile: OrchestratorStartTeile): string {
  const fehlt = teile.fehlt.length ? `--- MISSING --- ${teile.fehlt.join(", ")} (not readable in this tree)` : "";
  return [...orchestratorStartDateien(teile).map((datei) => datei.text), ...(fehlt ? [fehlt] : [])].join("\n\n");
}
