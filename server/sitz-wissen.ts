// WAS EIN SITZ OHNE STEHENDE ROLLE AUS FLEETS BIBLIOTHEK BEKOMMT (Owner 22.10. über Slot 16: „[Zitat entfernt]“
// 
// ). Eine Branch-Session, eine freie Session, ein Sitz in einem anderen Repo bekam bis hierher keinen Pack.
// Lane, MAIN und Orchestratorin haben ihren eigenen Plan und bleiben, wie sie sind.
//
// EIN ZEIGER ALLEIN KOMMT NICHT AN: Claude-Lanes öffneten einen Pack-Zeiger 0 von 13 Mal
// (docs/messungen/2026-10-08-pack-zeiger-gelesen.md). Darum zwei Wege, je Pack entschieden:
// - BOX: was ein Sitz von seinem ersten Akt an braucht, steht wörtlich in seinem Start (SEAT_BOX).
// - SKILL: der Rest wird ein Skill (Owner-Ja 22.10. über Slot 16). Im Kontext steht nur die Beschreibung (die useWhen-Zeile),
//   den Text lädt die Session, wenn sie die Skill aufruft. Bei Claude Code schreibt Fleet die Skills in ein Verzeichnis und gibt
//   es mit `--add-dir` (Probe an claude 2.1.308: die Skill steht im init und wird über das Skill-Werkzeug geladen;
//   ohne `--add-dir` fehlt sie). Ob Claude sie aufruft, misst skillAufrufe am Transkript.
//   EIN pi-Sitz bekommt DIESELBEN Dateien unter `<agent-dir>/skills/<id>/SKILL.md`, in dem Agent-Verzeichnis, das sein Adapter
//   ihm gibt (server.ts#PI_ZAI_AGENT_DIR, #PI_DEEPSEEK_AGENT_DIR): pi nennt Name und Beschreibung im Systemprompt und lädt den
//   Text beim Aufruf, wie Claude (docs/configuration.md und docs/skills.md des installierten Pakets). Die Fassung zeigt sie ihm.
//   EIN agy-SITZ (beide Plattformen, id "agy") liest den Start-Block als Datei — in Teilen unter agys 24 000-Byte-Regelcap
//   (server/agy-zustand.ts#agyStartTeileWorte) —, aber KEINE Skill-Dateien. Ein Pack, der auf Claude Code und pi eine Skill
//   wäre, steht in seinem Start als AUSLEIH-ZEILE (leihZeile unten, Mängel 414): useWhen und die Tür, kein ganzer Text — der
//   würde jeden Start um Zehnerpotenzen KB wachsen lassen (Fleets Starts sind 35–56 KB), und die Tür ist eine Zeile, die das
//   fleet-self-Werkzeug des Sitzes ohnehin nennt (server/selbst-mcp.ts). Dasselbe gilt für jeden Harness ohne Start und ohne
//   Skills (codex): seine Start-Zeile liest kein Pane, seine Ausleih-Zeilen lügen nicht.
// Andere Harnesses lesen weder Start-Block noch Skills; sie leihen über GET /api/self/context/<id>. Ein pi-Sitz liest den
// Start-Block über `--append-system-prompt` (server.ts#piStartDatei).
//
// WELCHE PACKS (Owner 22.10. über Slot 16: „[Zitat entfernt]“
// , „[Zitat entfernt]“): einer aus Fleets Register (`.fleet/context-packs.json` im Fleet-Baum) erreicht einen solchen
// Sitz in JEDEM Repo, wenn er `seat-start-any-repo` trägt, im Fleet-Repo auch mit `seat-start`. Was Fleets eigene Arbeit
// ist (Landen, Deploy, Testinstanz, Agenten aufsetzen, das Systemkonzept), trägt `seat-start`: ein Sitz in einem anderen
// Repo bekommt nur Allgemeines, nie Fleets Betriebswissen. Welcher Pack welchen Auslöser trägt, steht im Register.
//
// Rein: kein Dateizugriff, kein git. Der Server misst, plant und schreibt (server.ts#seatKnowledgeFor, #seatStartFor).
import { CONTEXT_PACK_TRIGGERS, type ContextPackCapability, type ContextPackGroup, type ContextPackMode, type ContextPackTrigger } from "../context-packs";
import type { ContextPlanInput } from "../context-plan";
import { harnessFamilie } from "../session-blocks";
import { existsSync } from "node:fs";
import { textAbschnitt, unknownAbschnitt, type FassungAbschnittEingang, type PackBeleg } from "./fassung";
import type { SpawnBibliothek } from "./session-start";

export type SeatTree = "fleet" | "foreign";

// WO FLEETS REGISTER LIEGT: in Fleets eigenem Ordner an seinem HEAD (`head` null = jedes Mal lesen); ein Ordner ohne git (die Kopie einer
// Testinstanz) liest es im Repo, aus dem er kopiert wurde, an dem Commit, auf dem es beim Kopieren stand (testinstanz.sh setzt beide). Ohne
// das hatte eine Testinstanz keine Bibliothek: ihre Sitze starteten ohne Packs, und ihr Export trug leere Sitz-Blöcke (Schritt 5, Lauf 2)
export interface BibliothekQuelle { root: string; head: string | null }
export function bibliothekQuelle(eigen: string | null, kopie: { repo?: string; head?: string }): BibliothekQuelle | null {
  if (eigen) return { root: eigen, head: null };
  const repo = kopie.repo?.trim(), head = kopie.head?.trim();
  return repo && head && /^[0-9a-f]{40,64}$/.test(head) ? { root: repo, head } : null;
}

export const SEAT_TRIGGERS: Readonly<Record<SeatTree, readonly ContextPackTrigger[]>> = {
  // seat-choice: im Katalog jedes Sitzes, aber nur gewählt (bibliothekGewaehlt)
  fleet: ["seat-start", "seat-start-any-repo", "seat-choice"],
  foreign: ["seat-start-any-repo", "seat-choice"],
};

/** DIE PACKS, DIE BIS ZUM 21.11. VON SELBST KAMEN (Strang 1b, Leserzählung einer Woche: kein Sitz las sie), je Baum: seither nur auf Wahl.
 *  Eine gespeicherte Wahl, die einen nennt, las ihn als Pack des Platzes, mit dem Weg aus SEAT_BOX; darum trägt er als Wahl-Pack
 *  keinen Weg „start“ (server.ts#readRegisterPacks), und jedes gespeicherte Setup startet mit demselben Hash wie vorher. Im fremden
 *  Ordner kamen nur die beiden mit `seat-start-any-repo` von selbst; die übrigen waren dort schon Wahl-Packs mit „start“. */
export const FRUEHER_VON_SELBST: Readonly<Record<SeatTree, ReadonlySet<string>>> = {
  fleet: new Set(["your-seat-in-fleet", "building-an-agent", "how-fleet-remembers", "no-longer-humans-gentle", "planning-with-the-owner",
    "operating-a-constellation", "security-review-of-doors", "system-concept"]),
  foreign: new Set(["your-seat-in-fleet", "building-an-agent"]),
};

/** Kommt ein Pack in diesem Baum NUR auf Wahl? Er trägt seat-choice und keinen anderen Auslöser dieses Baums: ein Pack mit `seat-start`
 *  UND `seat-choice` (setting-up-agents) kommt im Fleet-Repo von selbst und ist im fremden Ordner wählbar. Rein. */
export const nurAufWahl = (triggers: readonly string[], tree: SeatTree): boolean =>
  triggers.includes("seat-choice") && !SEAT_TRIGGERS[tree].some((t) => t !== "seat-choice" && triggers.includes(t));

// WAS WÖRTLICH IM START STEHT, je Pack ein Satz, warum. Nach Pack-Id, nicht nach Pfad: die Bibliothek zieht um.
// who-it-is-for steht hier, weil einem Sitz an der Leiste genau das fehlte (Orchestratorin 22.10., runde4 §3).
// Gemessen am 22.10. (claude 2.1.308, Opus 5.5, Usage der ersten Antwort im selben Ordner, ohne Bibliothek 29 284 Tokens): ein
// Sitz in einem anderen Repo +1 985 (Box, keine Skill, kein --add-dir), im Fleet-Repo +1 997 (Box, fünf Skills).
export const SEAT_BOX: Readonly<Record<string, string>> = {
  "who-it-is-for": "Every seat builds something that someone meets. For whom is decided with the first step, and no later "
    + "moment tells the seat that a description would fit now.",
  "working-with-the-owner": "The owner writes to any seat directly and reads everything it writes, from the first message. "
    + "How to understand the owner comes too late if it loads only at the second misunderstanding.",
  "working-in-few-calls": "A seat's first act is a search. How to search, read and wait in few calls helps only before it, "
    + "and every call saved saves a read of the whole context (cost check 23.10.).",
  // Owner 25.10. über Slot 16: „[Zitat entfernt]“
  "building-an-agent": "Every session can build its successor with its user. As a skill, Haiku 5.5 did not call it even at the "
    + "right moment and wrote the request into Claude Code's memory instead of passing it on through the self door (probe 25.10.). "
    + "On Claude Code it comes as a skill: with the succession line that names the bodies and the moment, the skill acts as well as "
    + "the box (docs/packs/proben/building-an-agent.md, 8.11.), and every condition of that probe had the line; pi was not probed, "
    + "so there it stays in the start, as it does on Claude Code in a start without the line. Codex reads no library at all.",
};
// WAS AUF CLAUDE CODE ALS SKILL KOMMT, OBWOHL ES IN DER BOX STEHT (Orchestratorin 00000000: das Ja des Owners galt je Harness): die Probe
// erreichte nur Claude Code und gab jeder Bedingung die Nachfolge-Zeile, also zieht ein Pack nur in einem Start in die Skills, der beides ist
// (SeatKnowledge.skillsAufClaude); sonst bleibt er wörtlich im Start (Prüferin 3c, D1/D2: ohne die Zeile ist es der Fehlschlag vom 25.10.).
export const SKILL_AUF_CLAUDE: ReadonlySet<string> = new Set(["building-an-agent"]);

const SEAT_MODE: ContextPackMode = "mutating";
// what a seat honestly has: it reads tracked text through the borrow door, and git where it works
const SEAT_CAPABILITIES: readonly ContextPackCapability[] = ["tracked-source-read", "git-inspect"];

/** Die Fakten für Fleets Register. Beim Ausleihen öffnet ein Sitz jeden Auslöser, in jedem Ordner: wer einen Pack beim Namen
 *  verlangt, bekommt ihn (Ziehen ist nicht Schieben; plan packs-wirken §1.2 und Bauschritt 3: 9 Ausleihen am 5.11. verweigert
 *  `trigger-not-matched`, making-a-pack 6, how-fleet-remembers 3). Was ein Sitz von selbst bekommt, bleibt beim Baum (SEAT_TRIGGERS);
 *  Harness und persönliche Grenze gelten weiter (server.ts#contextBorrowRoute, server/datengrenze.ts). */
export function seatContextFacts(tree: SeatTree, harness: string | null, borrow = false): Omit<ContextPlanInput, "sourceTree"> {
  return { harness, mode: SEAT_MODE, capabilities: SEAT_CAPABILITIES,
    triggers: borrow ? CONTEXT_PACK_TRIGGERS : SEAT_TRIGGERS[tree] };
}

export interface SeatPack {
  readonly id: string;
  readonly useWhen: string | null;
  readonly sources: readonly { readonly path: string; readonly anchor: string }[];
  /** die Abschnitte aller Quellen am Kopf, wie die Ausleihe sie liefert; null, wenn eine Quelle nicht lesbar war */
  readonly text: string | null;
  /** nur ein mitgereister Pack (server/sitz-reise.ts): sein Weg aus der Datei; sonst entscheidet SEAT_BOX */
  readonly weg?: "start" | "skill";
  /** der Weg, den der Pack selbst trägt und den eine neue Wahl ohne eigene Angabe übernimmt: ein eigener Pack aus seinem Kopf
 *  (`way` in der Datei, server/eigene-packs.ts). Er formt keinen Start von selbst — eigene Packs kommen nur auf Wahl — und bleibt
 *  von `weg` getrennt, damit eine alte Wahl ohne Karte weiter „start“ liest. */
  readonly eigenWeg?: "start" | "skill";
  /** ein eigener Pack (server/eigene-packs.ts): seine Quelle ist eine Datei in Fleets Zustand, und er kommt nur, wenn er gewählt ist */
  readonly privat?: true;
  /** ein Pack des Registers mit dem Auslöser seat-choice: er steht im Katalog und kommt nur, wenn er gewählt ist */
  readonly zurWahl?: true;
  /** ein Pack, den eine importierte Setup-Datei mitbrachte (server/setup-datei.ts#liesShelf, „Regal“): sein Text ist der der Datei, mit dem Hash, den sie
   *  trug; er kommt nur, wenn er gewählt ist, und ersetzt nie einen Pack des Registers oder einen eigenen gleicher Kennung */
  readonly mitgereist?: true;
  /** sein Feld `statt`: wer ihn wählt, bekommt diesen Pack nicht */
  readonly statt?: string;
  /** ein Pack des Registers: seine Gruppe und sein Grund (`group`, `reason`), unter denen ihn das Startfenster zeigt */
  readonly gruppe?: ContextPackGroup;
  readonly grund?: string;
  /** wer ihn diesem Start gab (die Vorgängerin über POST /api/self/einrichten), für die + Zeile mit Autor */
  readonly autor?: string;
  /** die Marke am Wissen: sein Text bleibt in einer geteilten Datei daheim */
  readonly personal?: true;
  /** sein Text ist der eigene der Person: ihr Platz (eigene-packs.ts#PLATZ_DER_PERSON_ID) mit dem Text ihres eigenen Packs statt dem des Registers.
   *  Nur so ein Text (oder ein eigener Pack, `privat`) füllt einen leeren Platz eines mitgereisten Sitzes (eigenerText, unten) */
  readonly eigenerText?: true;
  /** ein eigener Pack, den ein anderer Sitz als der Schreibende ersetzt hat (server/pack-herkunft.ts): „Slot 5 · 2026-11-05 14:02“; der Start-Brief der Leser nennt es („changed by …“) */
  readonly geaendertVon?: string;
  /** ein Pack aus dem Register des Repos, in dem der Sitz arbeitet (server.ts#projektPacksFor): das Wissen des Projekts, wie eine Lane es liest; seine Quelle ist ein ganzer Pfad */
  readonly projekt?: true;
  /** nur ein Projekt-Pack: der Commit des Projekts, an dem er gelesen wurde (seine SKILL.md nennt ihn statt Fleets Kopf) */
  readonly kopf?: string;
}

// DER EIGENE TEXT DER PERSON, DIE IMPORTIERT (Mängel 170): ihr eigener Pack (`privat`) oder ihr Platz mit dem Text ihres eigenen Packs (`eigenerText`,
// server.ts#seatKnowledgeFor). Ein Pack aus Fleets Register füllt keinen Platz: er ist eine Voreinstellung, die für jemand anderen geschrieben ist,
// und die Person sähe nicht, dass ihr Sitz mit ihm startet
export const eigenerText = (eigene: SeatKnowledge | null, id: string): SeatPack | null =>
  eigene?.packs.find((x) => x.id === id && x.text !== null && (x.privat === true || x.eigenerText === true)) ?? null;
/** Der Zusatz in der Zeile eines Packs, den ein anderer Sitz ersetzt hat: kein Sitz überschreibt still, was ein anderer liest. */
export const geaendertZeile = (pack: Pick<SeatPack, "geaendertVon">): string => pack.geaendertVon ? ` — changed by ${pack.geaendertVon} (the earlier text is kept)` : "";

export interface SeatKnowledge {
  readonly tree: SeatTree;
  /** dieser Start ist einer auf Claude Code und nennt die Türen zur Nachfolge (tuer-rechte.ts#NACHFOLGE_ZEILE), server.ts#seatStartFor:
   *  nur dann zieht SKILL_AUF_CLAUDE einen Pack in die Skills. Fehlt es (eine Datei, ein Export, ein anderer Harness), bleibt die Box. */
  readonly skillsAufClaude?: boolean;
  /** Fleets Baum und sein Kopf, aus dem die Packs kommen */
  readonly repoRoot: string;
  readonly head: string;
  readonly packs: readonly SeatPack[];
}

const isBox = (k: SeatKnowledge, pack: SeatPack): boolean => pack.weg ? pack.weg === "start"
  : pack.id in SEAT_BOX && !(SKILL_AUF_CLAUDE.has(pack.id) && k.skillsAufClaude === true);
// ein Pack ohne lesbaren Text kommt weder in den Start noch als Skill: ein leerer Text wäre eine falsche Zusage
const boxOf = (k: SeatKnowledge): SeatPack[] => k.packs.filter((pack) => isBox(k, pack) && pack.text !== null);
const skillsOf = (k: SeatKnowledge): SeatPack[] => k.packs.filter((pack) => !isBox(k, pack) && pack.text !== null && pack.useWhen);
/** WAS EIN START WIRKLICH TRÄGT (fix-4): die Ids, die im Start-Block stehen oder als Skill-Datei geschrieben werden — ein Skill zählt als
 *  getragen; ein Pack ohne lesbaren Text trägt er nicht. Die Regel der persönlichen Packs liest daraus (server.ts#startDesSitzes). Rein. */
export const getragenImStart = (k: SeatKnowledge): string[] => [...boxOf(k), ...skillsOf(k)].map((pack) => pack.id);
const quelleOf = (pack: { sources: readonly { readonly path: string; readonly anchor: string }[] }): string =>
  pack.sources.map((source) => `${source.path} · ${source.anchor}`).join(" + ");
// wo eine Quelle liegt: im Fleet-Baum, oder — ein eigener Pack — schon ein ganzer Pfad
// OB EIN PACK BEWIESEN IST (Owner, Zeile D): eine Probe unter docs/packs/proben/<id>.md in Fleets Baum. Die Felder evidence und status des
// Registers tragen in allen Einträgen denselben Wert, also sagt nur die Datei etwas. Ein Pack ohne sie liest „[Zitat entfernt]“.
const belegVon = (k: SeatKnowledge, id: string): PackBeleg => existsSync(`${k.repoRoot}/docs/packs/proben/${id}.md`) ? "proven" : "unproven";
const mitBeleg = (k: SeatKnowledge, id: string, a: FassungAbschnittEingang): FassungAbschnittEingang => {
  const beleg = belegVon(k, id);
  return { ...a, beleg, grund: [a.grund, beleg].filter(Boolean).join(" · ") };
};
const quellPfad = (k: SeatKnowledge, path: string): string => path.startsWith("/") || path.startsWith("~") ? path : `${k.repoRoot}/${path}`;
const groesse = (bytes: number): string => bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(1).replace(".", ",")} kB`;

export const SEAT_START_HEAD = "FLEET LIBRARY (server/sitz-wissen.ts): Fleet's knowledge for your seat.";
// WANN EIN SITZ EINE SKILL ÖFFNET (plan packs-wirken §1.3, Bauschritt 2): eine Skill wird geöffnet, wenn das Modell zweifelt, nicht wenn
// ihre Beschreibung passt. Gemessen 5.11. mit Haiku 5.5 (tools/pack-probe.ts, Fleets echter Schwellen-Hinweis, nachfolge-klug unter sechs
// Nachbarn): mit der alten Zeile „As skills, open one when its description fits your moment (Skill tool)“ 2 von 3 geöffnet, mit diesem
// Satz 6 von 6; eine Lage ohne passenden Moment öffnete mit ihm 0 von 6. Nachmessen: bun tools/pack-probe.ts nachfolge-klug --lage C --bed S
// und bun tools/pack-probe.ts kontrolle.
export const SKILL_OEFFNEN = "When your moment matches one of their descriptions, open that skill before you act or answer, even if you think "
  + "you know: it holds what this Fleet does that a model cannot infer.";
// DIE AUSLEIH-ZEILE (Mängel 414): ein Harness ohne Skill-Dateien (agy, codex) bekommt den Pack, der auf Claude Code und pi
// eine Skill wäre, als eine Zeile mit seiner useWhen-Beschreibung und seiner Tür — kein ganzer Text (der Start wäre sonst
// ein Vielfaches; Fleets Starts sind 35–56 KB gegen agys 24 000 Bytes je Regelordner), kein Zeiger ohne Wann (ein Zeiger
// allein kam 0 von 13 Mal an, oben). Der Kopf des Start-Blocks nennt sie mit LEIH_OEFFNEN, jede Zeile ihre Tür.
export const LEIH_OEFFNEN = "When your moment matches one of the descriptions below, borrow that pack before you act or answer, even if you think "
  + "you know: it holds what this Fleet does that a model cannot infer.";
export const leihZeile = (pack: SeatPack): string => `- ${pack.id}: ${pack.useWhen} — borrow it at GET /api/self/context/${pack.id}.`;
// DER WEG, WIE EIN START SEINE SKILL-PACKS TRÄGT: als Skill-Dateien ("skill", Claude Code — der Kopf nennt sie), als Dateien,
// die pi selbst listet ("ohne" — der Kopf nennt sie nicht), oder als Ausleih-Zeilen ("leih" — kein Harness hier liest eine
// Skill-Datei: agy, codex). Rein.
export type SkillWeise = "skill" | "ohne" | "leih";
export const weiseVonOrt = (ort: SkillOrt | null): SkillWeise =>
  ort === null ? "leih" : ort.art === "pi" ? "ohne" : ort.art === "claude" ? "skill" : "leih";
/** Der Weg eines Harness ohne seinen SkillOrt (die Antwort einer Tür, die nur den Sitz kennt): dieselbe Tafel wie weiseVonOrt. */
export const weiseFuerHarness = (harness: string | null | undefined): SkillWeise => {
  const f = harnessFamilie(harness ?? "claude");
  return f === "claude" ? "skill" : f === "pi" ? "ohne" : "leih";
};
const headOf = (k: SeatKnowledge, weise: SkillWeise = "skill"): string => {
  const box = boxOf(k), skills = weise === "skill" ? skillsOf(k) : [], leih = weise === "leih" ? skillsOf(k) : [];
  return [SEAT_START_HEAD,
    box.length ? `In full below: ${box.map((pack) => pack.id).join(", ")}.` : "",
    skills.length ? `As skills: ${skills.map((pack) => pack.id).join(", ")}. ${SKILL_OEFFNEN}` : "",
    leih.length ? `To borrow: ${leih.map((pack) => pack.id).join(", ")}. ${LEIH_OEFFNEN}` : ""]
    .filter(Boolean).join(" ");
};
/** Ein Pack für `packBlock`: Kennung, Quellen, Text und wer ihn diesem Start gab. */
export interface PackBlockPack {
  readonly id: string;
  readonly sources: readonly { readonly path: string; readonly anchor: string }[];
  readonly text: string | null;
  readonly autor?: string;
  /** ein eigener Pack, den ein anderer Sitz als der Schreibende ersetzt hat: der Leser erfährt es in dem Text, den er bekommt, nicht nur die Person in der Fassung (Prüfung Stück 5, D7) */
  readonly geaendertVon?: string;
}
/** DER KOPF EINES PACKS, wie der Start ihn trägt: Kennung, Quelle und Autor im Kopf, dann der Text. Auch der Pack eines
 *  Rollensteins aus dem Regal (server/setup-datei.ts#SetupPack) zeigt hier seinen Autor, wie ein mitgereister Pack. */
export const packBlock = (pack: PackBlockPack): string => {
  const herkunft = [quelleOf(pack), pack.autor ? `author: ${pack.autor}` : "", pack.geaendertVon ? `changed by ${pack.geaendertVon}, the earlier text is kept` : ""].filter(Boolean).join(" · ");
  return `--- ${pack.id}${herkunft ? ` (${herkunft})` : ""} ---\n${pack.text}`;
};
const boxBlock = (pack: SeatPack): string => packBlock(pack);

/** Der Block für den Start: Kopf, dann die Box-Packs wörtlich, dann — nur auf „[Zitat entfernt]“ — die Ausleih-Zeilen; leer, wenn nichts
 *  zu diesem Sitz passt. "skill" = Claude Code (der Kopf nennt die Skills), "ohne" = pi (pi listet seine Skills selbst in
 *  seinem Systemprompt, darum nennt der Kopf keine), "leih" = agy und codex (keine Skill-Dateien; die Zeilen unten).
 *  server.ts#seatStartFor leitet den Weg aus dem SkillOrt des Sitzes ab (weiseVonOrt). */
export function renderSeatStart(k: SeatKnowledge, weise: SkillWeise = "skill"): string {
  if (!boxOf(k).length && (weise === "ohne" || !skillsOf(k).length)) return "";
  return [headOf(k, weise), ...boxOf(k).map(boxBlock), ...(weise === "leih" ? skillsOf(k).map(leihZeile) : [])].filter(Boolean).join("\n\n");
}

/** Der Ordner einer Belegung, bevor es sie gibt (Plan, Fassung vor dem Start): fest, damit auch der Plan-Hash die Skill-Dateien trägt. */
export const BELEGUNGSORDNER_PLATZ = "<Ordner dieser Belegung, entsteht beim Start>";
const skillZeile = (pack: SeatPack): string => `- ${pack.id}: ${pack.useWhen}`;
/** Was ein Sitz aus der Bibliothek bekommt, je Weg die Packs: wörtlich im Start, als Skill (mit der Zeile, die Claude in
 *  seiner Skill-Liste sieht). Der Gründungsplan zeigt damit, was der Spawn gibt. `withSkills` false = ein Harness, der
 *  keine Skill-Dateien liest (codex, container); ein pi-Sitz liest sie als `<agent-dir>/skills/` und darum true. */
/** Was ein Sitz aus der Bibliothek bekommt, je Weg die Packs: wörtlich im Start, als Skill (mit der Zeile, die Claude in
 *  seiner Skill-Liste sieht) oder — "leih", agy und codex — als Ausleih-Zeilen (leihZeile), die sein Start wirklich trägt.
 *  Der Gründungsplan zeigt damit, was der Spawn gibt: die Ids trägt jeder der drei Wege (auch pi — seine Skill-Dateien
 *  existieren, nur listet es sie selbst, deshalb steht "ohne" nur im Kopf des Start-Blocks, nie hier), nur der
 *  Zeilentext wechselt: Skill-Zeile oder Ausleih-Zeile. */
export function seatPacks(k: SeatKnowledge, weise: SkillWeise = "skill"): { box: string[]; skills: string[]; skillListe: string } {
  const skills = skillsOf(k);
  return { box: boxOf(k).map((pack) => pack.id), skills: skills.map((pack) => pack.id),
    skillListe: weise === "leih" ? skills.map(leihZeile).join("\n") : skills.map(skillZeile).join("\n") };
}

/** WAS DER START EINES KINDES TRÄGT, als + Zeilen gegen ein einfaches `claude` (Systemkonzept: „What you see is what starts“): je Pack,
 *  den der Spawn in den Start schrieb, sein Weg — wörtlich im Start, als Skill (Claude Code und pi lesen die Datei wirklich, „[Zitat entfernt]“
 *  zählt hier dazu) oder als Ausleih-Zeile ("leih", agy und codex) — und, wo ihn nicht die Bibliothek gab, woher er kommt
 *  (eine Rolle, das Register des Projekts, ein Autor). Die Antwort von POST /api/self/seats/open trägt sie. Rein. */
export function startZeilen(k: SeatKnowledge | null, rolle: { readonly name: string; readonly packs: readonly string[] } | null = null, weise: SkillWeise = "skill"): string[] {
  const woher = (pack: SeatPack): string => pack.projekt ? " · from the project's register" : pack.autor ? ` · author: ${pack.autor}` : "";
  // die Packs einer Rolle stehen in ihrem Block vor der Bibliothek (server.ts#rolleSteinBlock), und die Bibliothek lässt sie dann weg
  return [...(rolle?.packs ?? []).map((id) => `+ pack ${id} · in the start · from the role ${rolle!.name}`),
    ...(k ? boxOf(k).map((pack) => `+ pack ${pack.id} · in the start${woher(pack)}`) : []),
    ...(k && weise !== "leih" ? skillsOf(k).map((pack) => `+ pack ${pack.id} · as a skill${woher(pack)}`) : []),
    ...(k && weise === "leih" ? skillsOf(k).map((pack) => `+ pack ${pack.id} · on borrow (GET /api/self/context/${pack.id})${woher(pack)}`) : [])];
}

/** DER KATALOG FÜRS STARTFENSTER (Owner 25.10.: „[Zitat entfernt]“): je Pack, den
 *  die Bibliothek diesem Sitz geben kann, sein Titel (die erste Überschrift seines Texts), wann er passt, seine Größe, sein Weg —
 *  wörtlich im Start oder als Skill — und ob er ein Konzept ist (seine Quelle liegt unter docs/start/, wie Systemkonzept und Richtung)
 *  oder ein Werkzeug, das die Session auf Bitte ausführt (seine Quelle liegt unter docs/skills/, wie sharpen3; Owner 25.10.: „[Zitat entfernt]“
 *  ).
 *  Ein eigener Pack steht nicht darin (der Plan nennt ihn unter `eigene`), einer ohne lesbaren Text auch nicht. Rein. */
export interface KatalogPack {
  readonly id: string; readonly titel: string; readonly useWhen: string | null; readonly bytes: number;
  readonly weg: "start" | "skill"; readonly konzept: boolean; readonly werkzeug: boolean;
  /** der erste Absatz unter dem Titel, in den Worten des Packs („Read this when …“): der Satz, den das Fenster zeigt; die useWhen-Zeile
   *  steht im Register und ist für Claude geschrieben, oft auf Deutsch. null, wo kein kurzer Absatz folgt. */
  readonly satz: string | null;
  /** seine Gruppe und sein Grund aus dem Register: das Fenster zeigt ihn unter seiner Gruppe, mit dem Grund unter dem Namen */
  readonly gruppe?: ContextPackGroup; readonly grund?: string;
}
const ersterAbsatz = (text: string): string | null => {
  const nach = text.split(/^#\s+.+$/m)[1];
  const absatz = nach?.trim().split(/\n\s*\n/)[0]?.replace(/\s+/g, " ").trim() ?? "";
  return absatz && !/^[#\-*|>`]/.test(absatz) && absatz.length <= 280 ? absatz : null;
};
export function seatKatalog(k: SeatKnowledge): KatalogPack[] {
  return [...boxOf(k), ...skillsOf(k)].filter((pack) => !pack.privat && !pack.mitgereist).map((pack) => ({
    id: pack.id, titel: pack.text!.match(/^#\s+(.+?)\s*$/m)?.[1] ?? pack.id, useWhen: pack.useWhen,
    bytes: new TextEncoder().encode(pack.text!).length, weg: isBox(k, pack) ? "start" as const : "skill" as const,
    konzept: pack.sources.some((source) => source.path.startsWith("docs/start/")),
    werkzeug: pack.sources.some((source) => source.path.startsWith("docs/skills/")), satz: ersterAbsatz(pack.text!),
    ...(pack.gruppe ? { gruppe: pack.gruppe } : {}), ...(pack.grund ? { grund: pack.grund } : {}) }));
}

/** Eine SKILL.md: Name = Pack-Id, Beschreibung = useWhen (JSON-Zeichenkette ist gültiges YAML), dann die Quelle und
 *  der Text am Kopf. */
export function renderSkillFile(pack: SeatPack, head: string): string {
  return `---\nname: ${pack.id}\ndescription: ${JSON.stringify(pack.useWhen ?? "")}\n---\n`
    + `${pack.projekt ? "From the project's register" : "From Fleet's library"}: ${quelleOf(pack)} at commit ${(pack.kopf ?? head).slice(0, 12)}.${geaendertZeile(pack).replace(" — c", " C")}\n\n${pack.text}`;
}

/** WO DIE SKILLS EINES SITZES LIEGEN: Claude Code im Ordner seiner Belegung, den der Start mit `--add-dir` bekommt
 *  (`<ordner>/.claude/skills`); pi in `skills/` seines Agent-Verzeichnisses (docs/configuration.md des installierten
 *  Pakets: `<agent-dir>/skills/` — „User skills and supporting files“, ohne weitere Einstellung geladen).
 *  `agentDir: null` heißt: dieser pi-Adapter (pi, pi-unfenced) gibt seinem Sitz kein eigenes Agent-Verzeichnis (dort läge pi's
 *  Zuhause des Users, das Fleet nicht füllt). Seine Skills liegen dann in `ordner`, dem Ordner der Belegung in Fleets Zustand,
 *  den die Zeile mit `pi --skill` bekommt (pi findet `<id>/SKILL.md` darin rekursiv: dist/core/skills.js loadSkillsFromDirInternal);
 *  ohne `ordner` gibt es keine Datei (der Plan rechnet mit dem Platzhalter BELEGUNGSORDNER_PLATZ).
 *  `art: "agy"`: agy liest den Start-Block als Datei (in Teilen, server/agy-zustand.ts), aber keine Skill-Dateien — seine
 *  Skill-Packs reiten als Ausleih-Zeilen im Start (Mängel 414). `null` als Ganzes: der Harness liest weder Start-Block
 *  noch Skills (codex); auch er trägt die Ausleih-Zeilen in dem Start-Text, den er nicht liest — die Fassung sagt es ihm. */
export type SkillOrt = { readonly art: "claude" } | { readonly art: "pi"; readonly agentDir: string | null; readonly ordner?: string | null } | { readonly art: "agy" };
/** Der Ordner, unter dem dieses Harness seine Skills sucht; null = es liest keine (der Sitz bekommt keine Dateien). */
const skillBasis = (ort: SkillOrt | null): string | null =>
  ort === null || ort.art === "agy" ? null : ort.art === "claude" ? ".claude/skills" : ort.agentDir ? `${ort.agentDir}/skills` : ort.ordner ?? null;

/** Die Skill-Dateien dieses Sitzes, Kopf und Text für beide Harnesses aus demselben Renderer: relativ zum Verzeichnis,
 *  das `--add-dir` bekommt (Claude Code), oder absolut unter `skills/` im Agent-Verzeichnis des pi-Adapters. Leer, wenn
 *  dieses Harness keine Skills liest oder der Sitz keine Skill-Packs hat (Bibliothek aus). */
export function seatSkillFiles(k: SeatKnowledge, ort: SkillOrt = { art: "claude" }): { readonly pfad: string; readonly text: string }[] {
  const basis = skillBasis(ort);
  return basis ? skillsOf(k).map((pack) => ({ pfad: `${basis}/${pack.id}/SKILL.md`, text: renderSkillFile(pack, k.head) })) : [];
}

/** WAS FLEET IM AGENT-VERZEICHNIS EINES PI-SITZES RÄUMT, BEVOR ES NEU SCHREIBT: `skills/` dort gehört dem Adapter, nicht
 *  der Belegung — Fleet merkt sich in `<agent-dir>/fleet-skills.json`, was es schrieb, und nimmt beim nächsten Spawn nur,
 *  was nicht mehr dazugehört. Ein eigener Skill des Owners unter anderem Namen bleibt so stehen. Zwei Belegungen
 *  DESSELBEN Adapters teilen den Ordner und überschreiben einander: docs/neuaufbau/maengel.md, Mangel 153. */
export function piSkillsWeg(alt: readonly string[], jetzt: readonly string[]): string[] {
  const neu = new Set(jetzt);
  return alt.filter((id) => !neu.has(id));
}

/** DER SKILL-ORDNER GEHÖRT EINER BELEGUNG (Abnahme 22.10., FIX): Claude Code lädt Skills aus einem --add-dir in der laufenden
 *  Session neu (code.claude.com/docs/en/skills, „Edit a skill during a session“). Ein Ordner, den zwei Sitze teilen, wäre ein
 *  Weg von einem in den anderen; einer je Belegung trifft nur den Sitz, der ihn ändert, und sein nächster Spawn schreibt ihn neu. */
export const seatSkillsName = (slot: number, openedAt: number): string => `${slot}-${openedAt}`;
export const seatSkillsDir = (root: string, slot: number, openedAt: number): string => `${root}/${seatSkillsName(slot, openedAt)}`;
/** Was unter dem Wurzelordner keiner laufenden Belegung gehört: beim Start des Servers verwaist (ein Ende, das er nicht sah). */
export function seatSkillsVerwaist(names: readonly string[], belegt: readonly { readonly slot: number; readonly openedAt: number }[]): string[] {
  const lebt = new Set(belegt.map((b) => seatSkillsName(b.slot, b.openedAt)));
  return names.filter((name) => !lebt.has(name));
}

/** DIE WAHL DER BIBLIOTHEK: ganz an, ganz aus, oder nur diese Packs (Slot 16 für den Owner, 24.10.: „[Zitat entfernt]“
 *  ) — die Ids in der Reihenfolge der Tür, je eine einmal. Eine Liste schaltet die Bibliothek an und lässt jeden anderen Pack weg. */
export type BibliothekWahl = boolean | readonly string[];
/** DER WEG EINES PACKS IM START: wörtlich („[Zitat entfernt]“) oder als Skill („[Zitat entfernt]“, nur die useWhen-Zeile steht im Kontext). Der Weg steht
 *  heute an der Wahl, nicht am Pack des Registers — fehlt er an einer NEUEN Wahl, kommt der Pack als Skill (Strang CE, Owner-Freigabe
 *  21.11.: Sitze bleiben schlicht und ergänzen nur); jede gespeicherte Wahl ohne Angabe bleibt „[Zitat entfernt]“, damit kein Setup still
 *  anders startet. */
export type PackWeg = "start" | "skill";
const PACK_WEG_WERTE: readonly PackWeg[] = ["start", "skill"];
const packWegGeladen = (v: unknown): PackWeg | null =>
  typeof v === "string" && (PACK_WEG_WERTE as readonly string[]).includes(v) ? v as PackWeg : null;
/** Ein Weg je Pack-Id, wie er gespeichert ist oder eine Tür ihn angab; alles andere lädt als {}. Rein. */
export function wegeGeladen(v: unknown): Record<string, PackWeg> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, PackWeg> = {};
  for (const [id, weg] of Object.entries(v as Record<string, unknown>)) {
    const w = packWegGeladen(weg);
    if (!w || !PACK_ID.test(id)) return {};
    out[id] = w;
  }
  return out;
}
export interface PackWahlEintraege { readonly ids: readonly string[]; /** nur die Wege, die ein Eintrag ausdrücklich nannte */ readonly genannt: Readonly<Record<string, PackWeg>> }
/** EIN EINTRAG EINER PACK-WAHL AN EINER TÜR: eine Id, oder { "id", "way" } mit dem Weg dieses Packs in diesem Start (Strang CE).
 *  Lauter gültige Einträge, je Id eine einmal, höchstens PACKS_MAX; sonst null. Leer = „keine Packs“ (die Tür mappt auf aus). Rein. */
export function packWahlEintraege(v: unknown): PackWahlEintraege | null {
  if (!Array.isArray(v) || v.length > PACKS_MAX) return null;
  const ids: string[] = [];
  const genannt: Record<string, PackWeg> = {};
  for (const e of v) {
    let id: string, weg: PackWeg | null = null;
    if (typeof e === "string" && PACK_ID.test(e)) id = e;
    else if (e && typeof e === "object" && !Array.isArray(e)) {
      const r = e as Record<string, unknown>;
      const fremd = Object.keys(r).filter((k) => k !== "id" && k !== "way");
      if (fremd.length || typeof r.id !== "string" || !PACK_ID.test(r.id)) return null;
      if (r.way !== undefined && (weg = packWegGeladen(r.way)) === null) return null;
      id = r.id;
    } else return null;
    if (ids.includes(id)) return null;
    ids.push(id);
    if (weg) genannt[id] = weg;
  }
  return { ids, genannt };
}
/** DER WEG, DEN EINE NEUE WAHL OHNE ANGABE BEKOMMT (Strang CE): ein Pack, der seinen Weg selbst trägt, kommt als Skill, außer er nennt
 *  einen eigenen (ein mitgereister aus der Datei, ein eigener aus seinem Kopf, `eigenWeg`); das ist Befund 1, ein gewählter oder eigener Pack
 *  stand immer wörtlich im Start. Ein Pack ohne eigenen Weg (einer des Platzes, oder einer aus FRUEHER_VON_SELBST) kommt wie an seinem
 *  Platz (SEAT_BOX): eine Liste, die das Startfenster schickt, wenn die Person einen Stein umlegt, verschiebt sonst nichts. Rein. */
/** DER WEG, DEN EIN PACK IM START WIRKLICH BEKOMMT, bei der Karte einer gespeicherten Wahl (Slot.bibliothekWege, die Einträge eines
 *  Agenten): was die Karte nennt, sonst der seines Platzes, wie startZeilen ihn liest (isBox). Rein. */
export const wegImStart = (k: SeatKnowledge, pack: SeatPack, wege: Readonly<Record<string, PackWeg>> = {}): PackWeg =>
  wege[pack.id] ?? (isBox(k, pack) ? "start" : "skill");
/** DIE IDS EINER GESPEICHERTEN PACK-LISTE: eine Liste trägt Ids oder { "id", "way" } (packWahlEintraege), wer nur die Ids braucht, liest sie
 *  hier; ein Eintrag ohne Id fällt weg. Rein. */
export const packIdsDerListe = (v: readonly unknown[]): string[] => v.flatMap((e) => typeof e === "string" ? [e]
  : e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string" ? [(e as { id: string }).id] : []);
/** DIE LISTE, DIE EINE GESPEICHERTE WAHL MIT IHRER KARTE SCHREIBT: eine Id mit Weg als { "id", "way" }, die übrigen als Id — die Tür liest
 *  den Weg daraus wieder (packWahlEintraege, genannt gilt auch bei den Ids eines Agenten), so startet ein gespeicherter Sitz wie der laufende. Rein. */
export const listeMitWegen = (ids: readonly string[], wege: Readonly<Record<string, PackWeg>>): (string | { id: string; way: PackWeg })[] =>
  ids.map((id) => wege[id] ? { id, way: wege[id]! } : id);
export function wegEinerNeuenWahl(k: SeatKnowledge, pack: SeatPack): PackWeg {
  if (pack.mitgereist === true && pack.weg) return pack.weg;
  if (pack.weg === undefined) return isBox(k, pack) ? "start" : "skill";
  return pack.eigenWeg ?? "skill";
}
/** DER WEG JE GEWÄHLTEN PACK, WIE EINE NEUE WAHL IHN SPEICHERT (Strang CE): was ein Eintrag nannte, sonst für einen Pack, der seinen Weg
 *  selbst trägt, wegEinerNeuenWahl. Ein Pack ohne eigenen Weg bekommt keinen Eintrag: er folgt weiter seinem Platz, wie jede alte Wahl.
 *  `neu` false: die Ids eines gespeicherten Agenten, die ihre Tür weiterreicht — nur was ein Eintrag nannte, damit seine Wahl startet,
 *  wie sie es immer tat. Rein. */
export function wegeDerWahl(genannt: Readonly<Record<string, PackWeg>>, ids: readonly string[], k: SeatKnowledge, neu = true): Record<string, PackWeg> {
  const out: Record<string, PackWeg> = {};
  for (const id of ids) {
    const pack = k.packs.find((p) => p.id === id);
    const weg = genannt[id] ?? (neu && pack && (pack.weg !== undefined) ? wegEinerNeuenWahl(k, pack) : undefined);
    if (weg) out[id] = weg;
  }
  return out;
}
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
/** Hat diese Id die Form einer Pack-Id (kleine Buchstaben, Ziffern, Bindestrich) — nur so wird sie ein Ordnername unter `skills/`. */
export const packIdGueltig = (id: unknown): id is string => typeof id === "string" && PACK_ID.test(id);
const PACKS_MAX = 64;
/** Eine Liste aus einem Body oder dem Stand: lauter Pack-Ids, je eine einmal; sonst null. Leer ist „keine Packs“, also aus. Rein. */
export function packAuswahlVon(v: unknown): readonly string[] | false | null {
  if (!Array.isArray(v) || v.length > PACKS_MAX || !v.every((id): id is string => typeof id === "string" && PACK_ID.test(id))
    || new Set(v).size !== v.length) return null;
  return v.length ? [...v] : false;
}
/** Die Wahl aus dem Stand: ein Boolean oder eine gültige Liste; alles andere ist keine Wahl. Rein. */
export function bibliothekWahlGeladen(v: unknown): BibliothekWahl | null {
  return typeof v === "boolean" ? v : Array.isArray(v) ? packAuswahlVon(v) : null;
}

/** DIE WAHL AN EINER TÜR: `bibliothek` true | false | [Pack-Ids oder { "id", "way" }], oder die Zeile „bibliothek“ eines angenommenen Plans; null heißt,
 *  die Voreinstellung gilt (an, server.ts#seatLibraryOn). Ein Plan ohne diese Zeile wählt nichts. An der Selbst-Tür kann eine
 *  Session für eine andere nur abschalten, nie die ganze Bibliothek über die Voreinstellung hinaus anschalten (Abnahme 22.10. 2/2):
 *  `true` heißt dort die Voreinstellung. Eine Liste gilt auch dort (F3): sie gibt nur Text aus Fleets Register, den jeder Sitz mit Self-Token ohnehin
 *  über GET /api/self/context ausleiht, und sie schaltet nicht mehr an, sondern wählt aus. Ob jede Id in Fleets Bibliothek steht (und an dieser Tür
 *  keine private ist), prüft der Server am Register (packAuswahlFehlt). `genannt`: die Wege, die ein Eintrag ausdrücklich nannte — der
 *  Server löst die übrigen Neuwahlen zum Weg des Packs, sonst „skill“ (wegeDerWahl), und speichert die ganze Karte am Sitz. */
export function bibliothekDerTuer(body: Readonly<Record<string, unknown>>, plan: readonly { readonly id: string; readonly zustand: string }[] | null,
  tuer: "owner" | "self"): { ok: true; wahl: BibliothekWahl | null; genannt: Readonly<Record<string, PackWeg>> } | { ok: false; error: string } {
  const liste = Array.isArray(body.bibliothek) ? packWahlEintraege(body.bibliothek) : null;
  if (body.bibliothek !== undefined && typeof body.bibliothek !== "boolean" && liste === null)
    return { ok: false, error: `bibliothek must be true, false or a list of pack ids and { "id", "way" } entries (at most ${PACKS_MAX}, distinct)` };
  if (plan && body.bibliothek !== undefined)
    return { ok: false, error: "bibliothek and plan together are two choices — switch it in the plan as bausteine bibliothek=an|aus" };
  const zeile = plan?.find((row) => row.id === "bibliothek")?.zustand;
  const wahl = zeile !== undefined ? zeile === "an" : typeof body.bibliothek === "boolean" ? body.bibliothek
    : liste ? (liste.ids.length ? liste.ids : false) : null;
  return { ok: true, wahl: tuer === "self" && wahl === true ? null : wahl, genannt: liste?.genannt ?? {} };
}
/** Die Ids einer Liste, die Fleets Bibliothek für diesen Sitz nicht hat; leer = alle da. Rein. */
export function packAuswahlFehlt(wahl: BibliothekWahl | null, k: SeatKnowledge): string[] {
  const da = new Set(k.packs.map((pack) => pack.id));
  return Array.isArray(wahl) ? wahl.filter((id) => !da.has(id)) : [];
}
/** Darf dieser Pack an ein Kind weitergegeben werden, das eine Session öffnet? Nein, wenn er persönlich ist: ein eigener (privater), einer aus einer
 *  importierten Datei oder einer mit der Marke (Owner 5.11.: „[Zitat entfernt]“). Das sind dieselben, die die Selbst-Tür in
 *  `bibliothek` abweist (server.ts#packAuswahlAnDerTuer). Eine Id, die das Wissen nicht kennt, ist keine persönliche. Rein. */
export function packVererbbar(id: string, k: SeatKnowledge): boolean {
  const pack = k.packs.find((p) => p.id === id);
  return !pack || !(pack.privat || pack.mitgereist || pack.personal);
}

/** Packs, die von selbst nur in einem Claude-Sitz im Auto-Modus kommen (server/session-start.ts#autoModeZeile):
 *  ein Sitz in bypassPermissions, manual, plan, dontAsk, acceptEdits oder ohne Modus-Flag läuft nicht unter dem
 *  Klassifizierer. Gewählt (`bibliothek: [ids]`) oder ausgeliehen (`GET /api/self/context/<id>`) bleiben sie erreichbar. */
export const AUTO_MODUS_PACKS: ReadonlySet<string> = new Set(["classifier-in-fleet"]);

/** Die Bibliothek eines Sitzes, wie seine Wahl sie lässt: bei einer Liste nur ihre Packs, sonst jeder Pack des Registers, ein eigener
 *  oder einer zur Wahl nie von selbst; in der Reihenfolge des Katalogs. `dazu`: was der Sitz sich selbst gab (server/selbst-einrichten.ts),
 *  kommt immer dazu; `an` false = die Bibliothek ist für ihn aus, dann nur das. Ein gewählter Pack mit `statt` nimmt den genannten heraus,
 *  auch wenn die Liste ihn trägt: das Startfenster schickt die Standardpacks mit. `ohne`: was die Vorgängerin für die Nachfolgerin herausnahm
 *  (Auftrag 5, T5) — es nimmt nur aus dem, was die Bibliothek von selbst gibt; ein Pack aus `dazu` bleibt. `autoren`: wer einen Pack aus `dazu`
 *  gab, wenn nicht die Vorgängerin — ein geerbter Pack nennt die Öffnerin mit Slot; ein Pack, der schon einen Autor trägt, behält ihn.
 *  `autoModus`: läuft der Sitz wirklich im Auto-Modus (server/session-start.ts#autoModeZeile); sonst bleiben `AUTO_MODUS_PACKS` ohne Wahl weg.
 *  `wege`: der Weg je Pack, wie die gespeicherte Wahl ihn hält (Slot.bibliothekWege, SelbstStart.wege) — er gilt vor dem Weg des Packs
 *  (`weg`/`eigenWeg`) und vor SEAT_BOX (isBox liest `weg` zuerst, Befund 1). Eine Karte, die fehlt (jede alte Wahl), ändert nichts. Rein. */
export function bibliothekGewaehlt(k: SeatKnowledge, wahl: BibliothekWahl | null, dazu: readonly string[] = [], an = true,
  autoren: Readonly<Record<string, string>> = {}, ohne: readonly string[] = [], autoModus = true,
  wege: Readonly<Record<string, PackWeg>> = {}): SeatKnowledge {
  const ids = Array.isArray(wahl) ? new Set(wahl) : null, extra = new Set(dazu), hinweg = new Set(ohne);
  const da = k.packs.filter((pack) => extra.has(pack.id) || an && !hinweg.has(pack.id)
    && (ids ? ids.has(pack.id) : !pack.privat && !pack.zurWahl && !pack.mitgereist && (autoModus || !AUTO_MODUS_PACKS.has(pack.id))))
    .map((pack) => extra.has(pack.id) ? { ...pack, autor: pack.autor ?? autoren[pack.id] ?? "your predecessor in this slot" } : pack)
    .map((pack) => wege[pack.id] === undefined || pack.weg === wege[pack.id] ? pack : { ...pack, weg: wege[pack.id] });
  const stattIds = new Set(da.flatMap((pack) => pack.statt ? [pack.statt] : []));
  return { ...k, packs: da.filter((pack) => !stattIds.has(pack.id)) };
}

/** DIE TÜREN DES SELF-TOKENS FÜR JEDEN FREMDEN SITZ: ein Sitz außerhalb von Fleets Repo hält `FLEET_SELF_TOKEN` und
 *  `FLEET_SELF_URL` und bekommt darum den schmalen Tür-Kern (`fleet-doors`) als SKILL (im Kontext nur seine
 *  useWhen-Zeile, der Text erst beim Aufruf). Die Zeile gehört dem Token, nicht der Bibliothekswahl: sie kommt auch
 *  bei einer Liste ohne ihn, bei `bibliothek: false` und bei einem Sitz aus einer Datei (`sitz`). Ausnahme: das
 *  einfache Claude Code, das der Owner selbst öffnet (keine Öffnerin, keine Datei, kein Agent), bekommt sie nicht,
 *  bis er die Bibliothek anschaltet (server.ts#tuerenZeile). Gewählt (`bibliothek: [ids]`) steht der Pack wörtlich
 *  im Start und wird nicht doppelt. `setting-up-agents` reitet hier nicht mit: ein Sitz wählt oder leiht es vor dem
 *  Öffnen (`GET /api/self/context/setting-up-agents`); nur sein Moment (`## Leading the work`) kommt von selbst in der
 *  Antwort nach dem ersten `POST /api/self/seats/open` je Belegung (nicht an `branches/open`). `register`: das Wissen,
 *  aus dem die Packs kommen (bei einem Sitz aus einer Datei das Register des Ordners, nicht das, was die Datei
 *  mitbrachte). Rein. */
export const TUEREN_PACKS: readonly string[] = ["fleet-doors"];
export function mitTuerenSkill(gewaehlt: SeatKnowledge, register: SeatKnowledge): SeatKnowledge {
  if (gewaehlt.tree !== "foreign") return gewaehlt;
  const dazu = TUEREN_PACKS.flatMap((id) => {
    const pack = register.packs.find((p) => p.id === id);
    return pack?.text && pack.useWhen && !gewaehlt.packs.some((p) => p.id === id) ? [{ ...pack, weg: "skill" as const }] : [];
  });
  return dazu.length ? { ...gewaehlt, packs: [...gewaehlt.packs, ...dazu] } : gewaehlt;
}

/** „Wissen“ in der Fassung: der Kopf, je Box-Pack sein Text, je Skill die Zeile, die Claude in seiner Skill-Liste
 *  sieht, und auf agy je Skill-Pack seine Ausleih-Zeile (Mängel 414). Die Bytes eines Abschnitts sind die, die immer im Kontext stehen; was eine Skill beim Aufruf lädt, steht im
 *  Grund. `skillsDir` ist der Ordner, den der Start mit `--add-dir` bekommt; null vor dem Start (er gehört der Belegung). `nichtWirksam`: warum der Start-Block in der
 *  laufenden Unterhaltung (noch) nicht gilt — dann sagt die Fassung nicht „wörtlich im Start“. `skillOrt`: wo die Skills
 *  dieses Harness liegen (server/sitz-wissen.ts#SkillOrt) — für Claude Code im --add-dir-Ordner, für pi in `skills/`
 *  seines Agent-Verzeichnisses oder, ohne eins (pi, pi-unfenced), im Ordner der Belegung (`pi --skill`); "agy" liest den
 *  Start-Block als Teile, aber keine Skill-Dateien; null = ein Harness, der weder Start-Block noch Skills liest (codex). */
export function seatFassungAbschnitte(k: SeatKnowledge, claude: boolean, skillsDir: string | null,
  nichtWirksamFuer?: string | ((packId: string | null) => string | undefined), skillOrt: SkillOrt | null = null): FassungAbschnittEingang[] {
  // one reason for the whole block, or one per block (null = the head): a restart for einrichten wann jetzt marks only what changes
  const nw = (id: string | null): string | undefined => typeof nichtWirksamFuer === "function" ? nichtWirksamFuer(id) : nichtWirksamFuer;
  if (!claude && skillOrt === null) {
    // Ein Harness ohne Fleets Systemprompt bekommt die Steine seiner Vorgängerin im Übergabebrief, nicht als Start-Block
    // (Owner 2026-10-26: „[Zitat entfernt]“).
    // Die Fassung zeigt sie trotzdem hier, damit Info → Setup dieselbe + Zeile mit Autor hat wie bei Claude Code.
    const steine = k.packs.filter((pack) => pack.autor !== undefined && pack.text !== null);
    return [unknownAbschnitt("wissen", "dieser Harness liest weder Start-Block noch Skills; Fleets Packs leiht er über "
      + `GET /api/self/context/<id> aus (${k.packs.map((pack) => pack.id).join(", ") || "keiner passt"})`),
    ...steine.map((pack) => textAbschnitt("wissen", pack.sources.map((source) => `${quellPfad(k, source.path)} · ${source.anchor}`).join("\n"),
      boxBlock(pack), true, undefined, undefined, `im Übergabebrief: ${pack.autor}`))];
  }
  const box = boxOf(k);
  // pi liest seine Skills wie Claude Code (nur aus einem anderen Ordner): die Fassung zeigt sie ihm (Info → Setup),
  // statt sie zu verschweigen. Claude Code: der Ordner der Belegung; pi: `skills/` im Agent-Verzeichnis seines Adapters.
  const piBasis = claude ? null : skillBasis(skillOrt);
  const piOhneAgentDir = !claude && skillOrt?.art === "pi" && !skillOrt.agentDir;
  const skills = claude || piBasis !== null || piOhneAgentDir ? skillsOf(k) : [];
  // EIN agy-SITZ liest den Start-Block (als Teile), aber keine Skill-Dateien: die Fassung zeigt seine Skill-Packs als
  // die Ausleih-Zeilen, die sein Start wirklich trägt (Mängel 414), nicht als Skills, die es für ihn nicht gibt.
  const leih = !claude && skillOrt?.art === "agy" ? skillsOf(k) : [];
  if (!box.length && !skills.length && !leih.length)
    return [unknownAbschnitt("wissen", `kein lesbarer Pack in Fleets Bibliothek passt zu diesem Sitz (${k.tree === "fleet"
      ? "Fleet-Repo" : "anderes Repo"}, ${k.head.slice(0, 8)})`)];
  const skillsPfad = claude ? `${skillsDir ?? BELEGUNGSORDNER_PLATZ}/.claude/skills`
    : piBasis ?? BELEGUNGSORDNER_PLATZ;
  return [
    textAbschnitt("wissen", "server/sitz-wissen.ts#renderSeatStart", headOf(k, claude ? "skill" : weiseVonOrt(skillOrt)), false, undefined, undefined,
      nw(null) ? `nicht wirksam: ${nw(null)}` : undefined),
    ...box.map((pack) => mitBeleg(k, pack.id, textAbschnitt("wissen", pack.sources.map((source) => `${quellPfad(k, source.path)} · ${source.anchor}`).join("\n"),
      boxBlock(pack), true, undefined, undefined, nw(pack.id) ? `nicht wirksam: ${nw(pack.id)}`
        : `wörtlich im Start: ${SEAT_BOX[pack.id] ?? (pack.privat ? `ein eigener Pack, gewählt${geaendertZeile(pack)}` : pack.mitgereist ? "ein Pack aus einer importierten Setup-Datei, gewählt" : pack.zurWahl ? "ein Pack zur Wahl, gewählt" : pack.projekt ? "aus dem Register dieses Repos (.fleet/context-packs.json), wie eine Lane es liest" : "so mitgereist")}`))),
    ...skills.map((pack) => mitBeleg(k, pack.id, textAbschnitt("wissen", `${skillsPfad}/${pack.id}/SKILL.md\n`
      + pack.sources.map((source) => `${quellPfad(k, source.path)} · ${source.anchor}`).join("\n"),
      skillZeile(pack), true, undefined, undefined,
      `Skill: im Kontext steht diese Beschreibung, beim Aufruf lädt sie ${groesse(Buffer.byteLength(renderSkillFile(pack, k.head)))}${geaendertZeile(pack)}`))),
    ...leih.map((pack) => mitBeleg(k, pack.id, textAbschnitt("wissen", pack.sources.map((source) => `${quellPfad(k, source.path)} · ${source.anchor}`).join("\n"),
      leihZeile(pack), true, undefined, undefined,
      `auf Ausleihe: der Start trägt nur diese Zeile, den Text lädt GET /api/self/context/${pack.id}${geaendertZeile(pack)}`))),
  ];
}

/** WELCHEN START-BLOCK DIE UNTERHALTUNG LIEST (Abnahme 22.10. (a)): Claude Code hält den Systemprompt beim ersten Request einer
 *  Unterhaltung fest und behält ihn nach --resume, bis sie kompaktiert wird (code.claude.com/docs/en/cli-reference, „System
 *  prompt flags in resumed conversations“). Ein frischer Start liest seinen Block; ein fortgesetzter den des ersten Starts,
 *  oder — nach einer Kompaktierung seit dem letzten Spawn — den, den dieser angehängt hat. */
export function bibliothekBeimSpawn(prior: SpawnBibliothek | null, resume: boolean, sha: string, compactionAt: number | null, am: number,
  frisch = false): SpawnBibliothek {
  // `frisch`: the line carries --system-prompt-snapshot off (server/einrichten-jetzt.ts), so a resumed conversation reads this block too
  const wirksam = !resume || frisch ? sha : prior && compactionAt !== null && compactionAt > prior.am ? prior.zuletzt : prior?.wirksam ?? null;
  return { wirksam, zuletzt: sha, am };
}
/** Warum der Block `sha` in der laufenden Unterhaltung nicht gilt; undefined, wenn er gilt. */
export function bibliothekNichtWirksam(rec: SpawnBibliothek | null, sha: string, compactionAt: number | null): string | undefined {
  if (!rec) return "der letzte Start dieser Session hat keinen Block aus Fleets Bibliothek festgehalten; sie bekommt ihn mit dem nächsten frischen Start";
  if (rec.wirksam === sha || compactionAt !== null && compactionAt > rec.am && rec.zuletzt === sha) return undefined;
  return rec.zuletzt === sha
    ? "angehängt beim Fortsetzen (--resume); Claude Code liest bis zur nächsten Kompaktierung den Systemprompt vom ersten Start dieser Unterhaltung"
    : "Fleets Register hat sich seit dem Start dieser Session geändert; die Unterhaltung liest den Block ihres Starts";
}

/** DER MESSWEG: was ein Claude-Transkript (JSONL) über Fleets Skills sagt — welche ihm angeboten wurden (Anhang
 *  `skill_listing`) und welche es aufgerufen hat (tool_use `Skill`), in der Reihenfolge der Aufrufe. Gezählt werden nur
 *  Namen aus `ids`; eine kaputte Zeile wird übersprungen und gezählt, nie geraten. */
export function skillAufrufe(transcript: string, ids: readonly string[]): { angeboten: string[]; aufgerufen: string[]; kaputt: number } {
  const known = new Set(ids);
  const angeboten = new Set<string>();
  const aufgerufen: string[] = [];
  let kaputt = 0;
  for (const line of transcript.split("\n")) {
    if (!line.trim()) continue;
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { kaputt++; continue; }
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as { type?: unknown; attachment?: { type?: unknown; content?: unknown }; message?: { content?: unknown } };
    if (e.type === "attachment" && e.attachment?.type === "skill_listing" && typeof e.attachment.content === "string")
      for (const m of e.attachment.content.matchAll(/^- ([^:\n]+):/gm)) if (known.has(m[1]!)) angeboten.add(m[1]!);
    if (e.type === "assistant" && Array.isArray(e.message?.content))
      for (const part of e.message.content as { type?: unknown; name?: unknown; input?: { skill?: unknown } }[])
        if (part?.type === "tool_use" && part.name === "Skill" && typeof part.input?.skill === "string" && known.has(part.input.skill))
          aufgerufen.push(part.input.skill);
  }
  return { angeboten: [...angeboten], aufgerufen, kaputt };
}
