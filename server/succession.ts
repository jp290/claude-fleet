// Neuaufbau K9 · Session-Nachfolge (docs/neuaufbau/befunde/07-nachfolge.md, S1). Owner 13.10.: „[Zitat entfernt]“
// , „[Zitat entfernt]“. Bauleitung 13.10.:
// Die Einstellung einer Session gilt für die ganze Linie im Slot (Frage 2, Standard Ja).
//
// Reine Logik: kein tmux, kein Spawn, kein Server-Zustand. server.ts hält die Slots und ruft diese
// Funktionen dort, wo eine Besetzung geht und die nächste im selben Slot kommt (respawnInPlace für die
// generische und die Program-Schiene beider Türen, restartLaneSession für die Lane), und dort, wo die
// Owner-Tür ihre Vorschau liest (ownerSucceedPreview).
import { basename } from "node:path";
import { instanceSourceFrom } from "../src/protocol";
import { keepCacheTextOk, type HandoverSetting, type LineageAutoTarget, type LineageObligationRef, type LineageWatchTarget } from "./types";

export interface Occupation { slot: number; openedAt: number }

// DIE EINSTELLUNG GEHÖRT DER LINIE IM SLOT: Schwelle, Hinweis und Warmhalten, die der Owner für eine
// Session gesetzt hat, gehen auf jede Nachfolgerin im selben Slot über, gleich über welche Tür sie kam.
// Nur ein frisches Öffnen (openSlot ohne Nachfolge) beginnt auf den Fleet-Werten. Eine Einstellung,
// die eine andere Besetzung nennt, ist nicht die der gehenden Session und geht nicht mit.
export function ownSetting(setting: HandoverSetting | null, at: Occupation): HandoverSetting | null {
  return setting && setting.occupant.slot === at.slot && setting.occupant.openedAt === at.openedAt ? setting : null;
}
export function settingForSuccessor(setting: HandoverSetting | null, to: Occupation, now: number): HandoverSetting | null {
  return setting ? { ...setting, setAt: now, occupant: { slot: to.slot, openedAt: to.openedAt } } : null;
}

// WAS DIE NACHFOLGERIN BEKOMMT, in einem Satz für den Knopf „Neue Session jetzt“ (GET
// /api/slots/:id/succeed → `says`). Die Fakten sind die der Vorschau: ob die Tür jetzt geht, die
// stehende Übergabe mit ihrem Alter und der Transkript-Rest seit ihr (ohne Übergabe: seit Beginn).
export interface SucceedPreviewFacts {
  refusal: { reason: string } | null;
  rail: "program" | "generic";
  standingHandover: { ageMs: number } | null;
  tail: { state: "read" | "none"; entries: number; omitted: number } | null;
  // ohne stehende Übergabe bei kaltem Cache: Fleets summary-Worker fasst das Gespräch zusammen (server.ts#successionSummary)
  summary?: boolean;
}
const REFUSAL_WORDS: Record<string, string> = {
  "not-active": "no session runs here",
  asleep: "the session is asleep, wake it first",
  "slot-changing": "the slot is starting or ending right now",
  lane: "a lane hands over from its own session, with a handover report",
  "game-maker": "a game-maker MAIN hands over only through its game state, from its own session",
  "in-flight": "a succession is already running",
  busy: "it is working right now; once it is idle, it works",
  "pointer-uncommitted": "the pointer of its standing handover names no committed file any more",
  "setting-changed": "the setting just changed",
  "occupant-changed": "another session runs there now",
};
export function agoText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just written";
  if (min < 90) return `${min} min old`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h old`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} old`;
}
const entriesText = (n: number): string => `${n} ${n === 1 ? "entry" : "entries"}`;
export function successorSentence(p: SucceedPreviewFacts): string {
  if (p.refusal) return `Not possible right now: ${REFUSAL_WORDS[p.refusal.reason] ?? p.refusal.reason}.`;
  const parts: string[] = [];
  if (p.rail === "program") parts.push("the Program record");
  if (p.standingHandover) parts.push(`the standing handover (${agoText(p.standingHandover.ageMs)})`);
  if (p.summary) parts.push("a summary of the conversation (the session is not woken for it)");
  const read = p.tail?.state === "read";
  if (read && p.tail && p.tail.entries > 0)
    parts.push(`${entriesText(p.tail.entries)} of transcript tail${p.tail.omitted > 0 ? ` (${p.tail.omitted} older left out)` : ""}`);
  const got = parts.length === 0 ? "only its start brief"
    : parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
  const notes: string[] = [];
  if (!p.standingHandover) notes.push("the session wrote no handover");
  if (!read) notes.push("Fleet cannot read the transcript");
  return `The successor gets ${got}${notes.length ? `; ${notes.join(", ")}` : ""}.`;
}

// DIE WACHEN UND WIEDERHOLUNGEN LAUFEN WEITER (Mangel 100; Owner 17.10.: „[Zitat entfernt]“
// 
// ). Aus dem Ziel, das der Linien-Record je Pflicht trägt, wird der Body der Tür, durch
// die die Vorgängerin sie selbst angelegt hat (server.ts#createWatchForSlot, #createAutoForSlot): dieselben Prüfungen,
// und ein schon erledigtes Ziel feuert dort sofort. Ein Ereignis und ein Bericht bleiben Lese-Pflichten (null).
// `laneNow`: wer jetzt in einem Slot sitzt — eine Lane-Wache gilt nur derselben Lane, nicht der nächsten im Slot.
export type RearmStep =
  | { door: "watch"; body: Record<string, unknown> }
  | { door: "auto"; body: Record<string, unknown>; perpetual: boolean }
  | { skip: string };
export type LaneNow = (slot: number) => { cwd: string; branch: string } | null;
const isWatchTarget = (t: LineageWatchTarget | LineageAutoTarget): t is LineageWatchTarget => "kind" in t;
export const REARM_SPENT = "already spent";
export function rearmStepOf(o: LineageObligationRef, now: number, laneNow: LaneNow): RearmStep | null {
  if ((o.kind !== "watch" && o.kind !== "auto") || o.rearmed !== undefined || o.notRearmed !== undefined) return null;
  const t = o.target;
  if (!t) return { skip: "its target did not survive the handover" };
  if (isWatchTarget(t)) {
    const arm = { ...(t.idleSec !== undefined ? { idleSec: t.idleSec } : {}), ...(t.delivery ? { delivery: t.delivery } : {}) };
    if (t.kind === "audit") return { door: "watch", body: { kind: "audit", repo: t.repo, mainAfter: t.mainAfter, ...arm } };
    if (t.kind === "deploy") return { door: "watch", body: { kind: "deploy", deployId: t.deployId, ...arm } };
    if (t.kind === "job") return { door: "watch", body: { kind: "job", target: t.jobId, ...arm } };
    const lane = laneNow(t.target);
    if (!lane || lane.cwd !== t.targetCwd || lane.branch !== t.targetBranch)
      return { skip: "the lane no longer runs there" };
    return { door: "watch", body: { kind: t.kind, target: t.target, ...arm } };
  }
  if (t.runsLeft <= 0) return { skip: REARM_SPENT };
  if (t.enabled === false) return { skip: "it was paused" };
  const inSec = t.nextAt === undefined ? null : Math.max(1, Math.ceil((t.nextAt - now) / 1000));
  if (t.everySec === null) {
    if (inSec === null) return { skip: "its time did not survive the handover" };
    return { door: "auto", body: { text: t.text, everySec: null, idleSec: t.idleSec, inSec }, perpetual: false };
  }
  const perpetual = t.perpetual === true;
  return { door: "auto", perpetual, body: { text: t.text, everySec: t.everySec, idleSec: t.idleSec,
    ...(perpetual ? { perpetual: true } : { runs: t.runsLeft }), ...(inSec !== null ? { inSec } : {}) } };
}

// DER BRIEF SAGT ES IN WORTEN (Mangel 95): was wieder scharf wird, mit Ziel; was nicht, mit Grund; was offen blieb;
// und was die Vorgängerin vorhatte: ihre Absicht steht selbst im Brief (Bauleitung 17.10.: „[Zitat entfernt]“
// ; höchstens LINEAGE_INTENT_MAX Zeichen, der Loader lässt keine längere zu), je Zeile eingerückt, damit
// keine ihrer Zeilen wie ein Schritt „1. …“ aussieht. Gebaut, solange die Vorgängerin noch steht
// (server.ts#succeedGeneric), aus denselben Schritten, die das Binden danach ausführt. Eine abgelaufene Erinnerung
// ist keine Pflicht mehr und steht nicht im Brief, nur im Record.
// POST, DIE DIE NACHFOLGERIN NICHT SELBST FINDET (Owner 03.11., Auftrag 2 Punkt 2): eine Nachricht, die ihre Vorgängerin nach ihrer Übergabe
// bekam (getippt in den Sekunden zwischen Übergabe und Ende, von der Vorgängerin quittiert, darum in keiner Liste Ungelesener), und eine
// Nachricht, die die Übergabe nur bei ihrer Kennung nennt. Der Brief nennt beide mit Absender, Zeit und Anfang des Textes und sagt, wo der
// ganze Text liegt. Es ist keine Post, die die Nachfolgerin nicht schon lesen dürfte: die Adressen der Vorgängerin sind ihre (Mangel 79).
// `late`: after the reference time (read by the predecessor, or typed into its pane and never receipted); `named`: its handover names the id.
// A mail it names always has a row. The reference time is its standing handover, or, when it handed over in the body of the succeed call
// (no standing handover), the last BRIEF_MAIL_WINDOW_MS before the call.
export interface BriefMail { id: string; from: string; at: number; text: string; late: boolean; named?: boolean }
export interface BriefMailFacts { since: number; standing: boolean; omitted: number }
export const BRIEF_MAIL_WINDOW_MS = 10 * 60_000;
export interface HandoverFacts {
  obligations: readonly LineageObligationRef[];
  mail?: readonly BriefMail[];
  mailFacts?: BriefMailFacts;
  intent: string | null;
  pointer: string | null;
  carry: boolean;
  now: number;
  laneNow: LaneNow;
}
const BRIEF_LIST_MAX = 10;
const durationText = (sec: number): string => {
  if (sec < 60) return `${sec} s`;
  const min = Math.round(sec / 60);
  return min < 120 ? `${min} min` : `${Math.round(min / 60)} h`;
};
// 80 characters, counted as a person counts them (graphemes, Mangel 222): a cut never splits a family emoji, a flag, a skin tone or a letter
// from its combining accent; it stays whole or goes whole
const GRAPHEME = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const autoPreview = (text: string): string => {
  const one = Array.from(GRAPHEME.segment(text.replace(/\s+/g, " ").trim()), (g) => g.segment);
  return one.length > 80 ? `${one.slice(0, 80).join("")}…` : one.join("");
};
// DIE ZWEI SPRACHEN DES BRIEFS (Auftrag K8/K11 Punkt 2): der generische Brief ist Englisch, wie Fleets übrige Texte;
// der Brief der Orchestratorin bleibt Deutsch (Rolle, Sprache bleibt). Die Zeilen sind Daten (Kennungen, Ziele), das
// Framing um sie ist es, was `de` wählt. Rein.
// DER SHELL-SATZ (Auftrag Wachen Punkt 6/V5, Prüfung Runde 1 D4 — unser Text, geht wörtlich in den Bericht): er sagt
// nur, was Fleet WEISS — Hintergrundjobs und Wachen in der eigenen Shell der Vorgängerin sieht Fleet NICHT; die
// Nachfolgerin prüft, ob die, die die Übergabe nennt, noch laufen (Prüfung Runde 2, D4: kein „starte sie neu“ — ein
// nohup/disown kann die Pane überleben, und ein zweiter Start liefe neben dem ersten). KEINE Behauptung, dass sie
// endeten, und keine, dass die Übergabe sie nennt. Er steht in JEDEM Nachfolge-Brief (handoverLines
// hängt ihn an, die Rollen-Briefe tragen ihn neben dem Übernahme-Satz); der noneArmed-Satz über Fleets eigene
// Wachen meint nur noch diese.
export const SUCCESSION_SHELL_JOBS = "Background jobs and watches your predecessor started in its own shell are invisible to Fleet. "
  + "Check whether any the handover names still run.";
export const SUCCESSION_SHELL_JOBS_DE = "Hintergrundjobs und Wachen, die die Vorgängerin in ihrer eigenen Shell gestartet hat, sieht Fleet nicht. "
  + "Prüfe, ob welche, die die Übergabe nennt, noch laufen.";
interface BriefWorte {
  armed: string; noneArmed: string; lost: string; skipped: (skip: string) => string;
  countEventOne: string; countEventMany: string; countReportOne: string; countReportMany: string; and: string;
  shellJobs: string;
  listMore: (n: number) => string;
  openOne: (was: string) => string; openMany: (was: string) => string;
  mailNamed: string; mailAfterStanding: (since: string | null) => string; mailAfterWindow: (min: number) => string;
  mailUnknown: string; mailOmitted: (n: number) => string; mailDoor: string; mailRow: (m: BriefMail) => string;
  intentOn: string; intentPointer: (p: string) => string; intentCarry: string; intentNone: string;
  labelNullWatch: (id: string) => string; labelNullAuto: (id: string) => string;
  labelAudit: (h: string, repo: string) => string; labelDeploy: (id: string) => string; labelJob: (id: string) => string;
  labelMerge: (b: string, slot: number) => string; labelLane: (b: string, slot: number) => string;
  labelReminder: (left: string | null) => string; labelRepeat: (every: string, endless: boolean, left: number) => string;
  quote: (t: string) => string;
}
const WORTE_EN: BriefWorte = {
  armed: "Fleet arms for you again:",
  // DIE EIGENEN SIND GEMEINT (Auftrag Wachen Punkt 6): dieser Satz zählt nur Fleets eigene Autos und Watches — was die
  // Vorgängerin in ihrer Shell startete, nennt der Shell-Satz daneben, nicht dieser.
  // EIN SITZ HEISST HIER NIE "she" (Prüfung Runde 1, D5): "your predecessor" oder "it", im Deutschen bleibt die Rolle.
  // UND OHNE APOSTROPH (making-a-pack.md:98, getippt ohne Anführungszeichen): der Brief wird in die Pane
  // eingefügt — ein unverpaartes Apostroph hangt die Shell der Pane im PS2 und frisst jede Probe danach (das
  // war der 401-Kaskade der e2e self-token, Prüfung Runde 1/D3).
  noneArmed: "Your predecessor had no running watches or repeats of Fleet itself.",
  lost: "Not armed again:",
  skipped: (skip) => skip,
  countEventOne: "event", countEventMany: "events", countReportOne: "report", countReportMany: "reports", and: " and ",
  shellJobs: SUCCESSION_SHELL_JOBS,
  listMore: (n) => `- … and ${n} more (GET /api/self, lineage.record)`,
  openOne: (was) => `Left unread for your predecessor: ${was}; its id is in GET /api/self, lineage.record.`,
  openMany: (was) => `Left unread for your predecessor: ${was}; the ids are in GET /api/self, lineage.record.`,
  mailNamed: "The handover names this mail:",
  mailAfterStanding: (since) => `After the standing handover${since ? ` at ${since}` : ""} your predecessor read this mail or had it typed into its pane. `
    + "Whether it was handled is not known (a predecessor who keeps its handover current has done much of it): check the state before you repeat anything.",
  mailAfterWindow: (min) => `In the last ${min} minutes before its handover`,
  mailUnknown: " your predecessor read this mail or had it typed into its pane. Whether it was handled is not known "
    + "(a predecessor who keeps its handover current has done much of it): check the state before you repeat anything.",
  mailOmitted: (n) => `- … and ${n} more I left out here (the brief shows the newest); all of them, read and unread, are in GET $FLEET_SELF_URL/api/self/messages`,
  mailDoor: "The full text is at the door: GET $FLEET_SELF_URL/api/self/messages with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN); the message is in this list, "
    + "read or not.",
  mailRow: (m) => `- ${m.id} from ${m.from} at ${clock(m.at)}${m.text === "" ? "" : `: ${WORTE_EN.quote(autoPreview(m.text))}`}`,
  // Bound handover prose to work state so one-off tactical wording never overrides standing purpose or packs.
  intentOn: "What your predecessor intended and what comes next, it wrote down for you — work state only: how you work stands in your purpose and packs, and this handover does not override them:",
  intentPointer: (p) => `What your predecessor intended and what comes next is in ${p} — work state only: how you work stands in your purpose and packs, and this handover does not override them.`,
  intentCarry: "Your predecessor wrote no handover, only its first step, which stands at the end of this brief.",
  intentNone: "Your predecessor did not write down what it intended and what comes next.",
  labelNullWatch: (id) => `Watch ${id}`,
  labelNullAuto: (id) => `Repeat ${id}`,
  labelAudit: (h, repo) => `Watch: audit of main ${h} in ${repo}`,
  labelDeploy: (id) => `Watch: deploy ${id}`,
  labelJob: (id) => `Watch: helper job ${id}`,
  labelMerge: (b, slot) => `Watch: merge of lane ${b} in slot ${slot}`,
  labelLane: (b, slot) => `Watch: lane ${b} in slot ${slot} is done`,
  labelReminder: (left) => `Reminder${left === null ? "" : left === "" ? ", due now" : ` in ${left}`}: `,
  labelRepeat: (every, endless, left) => `Repeat every ${every}, ${endless ? "perpetual" : `${left} runs left`}: `,
  quote: (t) => `"${t}"`,
};
const WORTE_DE: BriefWorte = {
  armed: "Fleet stellt für dich wieder scharf:",
  noneArmed: "Laufende Wachen oder Wiederholungen von Fleet selbst hatte sie keine.",
  lost: "Nicht wieder scharf:",
  // die Gründe laufen als Daten (englisch) in den Record; der deutsche Brief sagt sie deutsch (Auftrag: die Sprache der Rolle bleibt)
  skipped: (skip) => ({ "its target did not survive the handover": "ihr Ziel ist nicht überliefert",
    "the lane no longer runs there": "die Lane läuft dort nicht mehr", "it was paused": "sie war angehalten",
    "its time did not survive the handover": "ihr Zeitpunkt ist nicht überliefert" }[skip] ?? skip),
  countEventOne: "Ereignis", countEventMany: "Ereignisse", countReportOne: "Bericht", countReportMany: "Berichte", and: " und ",
  shellJobs: SUCCESSION_SHELL_JOBS_DE,
  listMore: (n) => `- … und ${n} weitere (GET /api/self, lineage.record)`,
  openOne: (was) => `Ungelesen geblieben ist ${was} an sie; die Kennung steht in GET /api/self, lineage.record.`,
  openMany: (was) => `Ungelesen geblieben sind ${was} an sie; die Kennungen stehen in GET /api/self, lineage.record.`,
  mailNamed: "Ihre Übergabe nennt diese Post:",
  mailAfterStanding: (since) => `Nach ihrer stehenden Übergabe${since ? ` von ${since}` : ""} hat sie diese Post gelesen oder in ihre Pane getippt bekommen. `
    + "Ob sie erledigt ist, ist nicht bekannt (eine Vorgängerin, die ihre Übergabe laufend hält, hat vieles davon schon getan): prüfe am Stand, bevor du etwas wiederholst.",
  mailAfterWindow: (min) => `In den letzten ${min} Minuten vor ihrer Übergabe`,
  mailUnknown: " hat sie diese Post gelesen oder in ihre Pane getippt bekommen. Ob sie erledigt ist, ist nicht bekannt "
    + "(eine Vorgängerin, die ihre Übergabe laufend hält, hat vieles davon schon getan): prüfe am Stand, bevor du etwas wiederholst.",
  mailOmitted: (n) => `- … und ${n} weitere ließ ich hier aus (der Brief zeigt die neuesten); alle stehen, gelesen und ungelesen, in GET $FLEET_SELF_URL/api/self/messages`,
  mailDoor: "Den ganzen Text liest du an der Tür: GET $FLEET_SELF_URL/api/self/messages mit -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN); die Nachricht steht in dieser Liste, "
    + "gelesen oder nicht.",
  mailRow: (m) => `- ${m.id} von ${m.from} um ${clock(m.at)}${m.text === "" ? "" : `: ${WORTE_DE.quote(autoPreview(m.text))}`}`,
  intentOn: "Was sie vorhatte und was als Nächstes kommt, hat sie dir aufgeschrieben — nur der Stand der Arbeit: wie du arbeitest, steht in deinem Zweck und deinen Packs, und diese Übergabe setzt sie nicht außer Kraft:",
  intentPointer: (p) => `Was sie vorhatte und was als Nächstes kommt, steht in ${p} — nur der Stand der Arbeit: wie du arbeitest, steht in deinem Zweck und deinen Packs, und diese Übergabe setzt sie nicht außer Kraft.`,
  intentCarry: "Deine Vorgängerin hat keine Übergabe geschrieben, nur ihren ersten Schritt; er steht am Ende dieses Briefs.",
  intentNone: "Deine Vorgängerin hat nicht aufgeschrieben, was sie vorhatte und was als Nächstes zu tun ist.",
  labelNullWatch: (id) => `Wache ${id}`,
  labelNullAuto: (id) => `Wiederholung ${id}`,
  labelAudit: (h, repo) => `Wache: Audit von main ${h} in ${repo}`,
  labelDeploy: (id) => `Wache: Deploy ${id}`,
  labelJob: (id) => `Wache: Helfer-Auftrag ${id}`,
  labelMerge: (b, slot) => `Wache: Merge der Lane ${b} in Slot ${slot}`,
  labelLane: (b, slot) => `Wache: Lane ${b} in Slot ${slot} ist fertig`,
  labelReminder: (left) => `Erinnerung${left === null ? "" : left === "" ? ", jetzt fällig" : ` in ${left}`}: `,
  labelRepeat: (every, endless, left) => `Wiederholung alle ${every}, ${endless ? "ohne Ende" : `noch ${left} Mal`}: `,
  quote: (t) => `„${t}“`,
};
function obligationLabel(o: LineageObligationRef, now: number, w: BriefWorte): string {
  const t = o.target;
  if (!t) return o.kind === "watch" ? w.labelNullWatch(o.id) : w.labelNullAuto(o.id);
  if (isWatchTarget(t)) {
    if (t.kind === "audit") return w.labelAudit(t.mainAfter.slice(0, 8), basename(t.repo));
    if (t.kind === "deploy") return w.labelDeploy(t.deployId);
    if (t.kind === "job") return w.labelJob(t.jobId);
    return t.kind === "merge" ? w.labelMerge(t.targetBranch, t.target)
      : w.labelLane(t.targetBranch, t.target);
  }
  const text = w.quote(autoPreview(t.text));
  if (t.everySec === null) {
    const left = t.nextAt === undefined ? null : Math.ceil((t.nextAt - now) / 1000);
    return w.labelReminder(left === null ? null : left > 0 ? durationText(left) : "") + text;
  }
  return w.labelRepeat(durationText(t.everySec), t.perpetual === true, t.runsLeft) + text;
}
const listed = (rows: string[], w: BriefWorte): string[] => rows.length <= BRIEF_LIST_MAX ? rows
  : [...rows.slice(0, BRIEF_LIST_MAX), w.listMore(rows.length - BRIEF_LIST_MAX)];
const countText = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const clock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)} UTC`;
// Die Tür steht in jedem Brief mit Adresse und Header: ohne sie schickte eine Nachfolgerin im eigenen Setup ihr Token an eine geratene Adresse
// (`GET /api/self` allein hat keine) und fand die Nachricht nicht, die ihre Übergabe nur bei der Kennung nannte.
export const DOOR_LINE = "Your door to Fleet: $FLEET_SELF_URL with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN); both are in your "
  + "shell environment. Never guess an address, and never put the token anywhere else, a command line included.";
export const DOOR_LINE_DE = "Deine Tür zu Fleet: $FLEET_SELF_URL mit -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN); beide stehen in deiner "
  + "Shell-Umgebung. Rate keine Adresse, und setze das Token nirgends sonst hin, auch in keine Befehlszeile.";
export function mailLines(mail: readonly BriefMail[], facts: BriefMailFacts | undefined, w: BriefWorte): string[] {
  const omitted = facts?.omitted ?? 0;
  if (!mail.length && !omitted) return [];
  const named = mail.filter((m) => m.named === true || !m.late), after = mail.filter((m) => m.late && m.named !== true);
  const since = facts ? clock(facts.since) : null;
  const whenText = facts?.standing === false ? `${w.mailAfterWindow(Math.round(BRIEF_MAIL_WINDOW_MS / 60_000))}${w.mailUnknown}`
    : w.mailAfterStanding(since);
  return [
    ...(named.length ? [w.mailNamed, ...named.map(w.mailRow)] : []),
    ...(after.length ? [whenText, ...after.map(w.mailRow)] : []),
    ...(omitted ? [w.mailOmitted(omitted)] : []),
    w.mailDoor,
  ];
}
export function handoverLines(f: HandoverFacts, de = false): string[] {
  const w = de ? WORTE_DE : WORTE_EN;
  const armed: string[] = [];
  const lost: string[] = [];
  for (const o of f.obligations) {
    const step = rearmStepOf(o, f.now, f.laneNow);
    if (!step) continue;
    if (!("skip" in step)) armed.push(`- ${obligationLabel(o, f.now, w)}`);
    // eine abgelaufene Erinnerung ist keine Pflicht mehr und steht nicht im Brief, nur im Record
    else if (step.skip !== REARM_SPENT) lost.push(`- ${obligationLabel(o, f.now, w)} — ${w.skipped(step.skip)}`);
  }
  const events = f.obligations.filter((o) => o.kind === "inbox").length;
  const reports = f.obligations.filter((o) => o.kind === "report").length;
  const open = [events ? countText(events, w.countEventOne, w.countEventMany) : "", reports ? countText(reports, w.countReportOne, w.countReportMany) : ""]
    .filter(Boolean).join(w.and);
  return [
    ...(armed.length ? [w.armed, ...listed(armed, w)] : lost.length ? [] : [w.noneArmed]),
    ...(lost.length ? [w.lost, ...listed(lost, w)] : []),
    ...(open ? [events + reports === 1 ? w.openOne(open) : w.openMany(open)] : []),
    ...mailLines(f.mail ?? [], f.mailFacts, w),
    ...(f.intent ? [w.intentOn, ...f.intent.split("\n").map((l) => `  ${l}`)]
      : [f.pointer ? w.intentPointer(f.pointer) : f.carry ? w.intentCarry : w.intentNone]),
    // DER SHELL-SATZ (Auftrag Wachen Punkt 6), auf jedem Harness: was die Vorgängerin in ihrer Shell startete, starb mit ihrer
    // Pane; die Übergabe nennt es. Fleets eigene Wachen zählt der Satz darüber (noneArmed/armed), nicht dieser.
    w.shellJobs,
  ];
}
// DER ÜBERNAHME-SATZ (Auftrag K8/K11 Punkt 1): hinter den Schritten JEDES
// Nachfolge-Briefs, auf jedem Harness, auch wenn ein Repo-eigenes .fleet/init.md die Schritte ersetzt. Die Person sieht
// nach der Nachfolge, ohne zu fragen, wer übernommen hat und wo es steht.
export const SUCCESSION_TAKEOVER = "When you have read your handover, tell the person in one or two lines that you took over, where things stand and what comes next. "
  + "If the handover leaves something unclear, or you could not confirm it, say so. Ask nothing the handover already answers. Then carry on.";
// DER HINWEIS DANEBEN (Punkt 4, Prüfung Runde 1 und 2 D6 — unser Text, geht wörtlich in den Bericht): die Tür, an der die
// Nachfolgerin die letzten zwei großen Antworten ihrer Vorgängerin liest (server/nachfolge-tuer.ts). Nach der Übergabe
// lesen; wo beide sich unterscheiden, zählt die JÜNGERE — nicht die Übergabe schlechthin, denn Antworten NACH der
// Übergabe sind jünger als sie. Beide Zeiten stehen an derselben Tür im selben Format: ts je Antwort und
// predecessor.handoverWrittenAt, die Zeit, zu der die Übergabe GESCHRIEBEN wurde (der Linien-Record trägt sie als
// writtenAt; lineage.record.at ist die Nachfolge und auf der Owner-Tür jünger als jede Antwort). Eine Verweigerung der
// Datengrenze hält sie nicht auf. Getippt wie der ganze Brief: kein Apostroph, kein Shell-Schlüsselwort nach „[Zitat entfernt]“
// (server/brief-paste.test.ts tippt ihn in eine echte zsh).
// Jedes Byte zählt gegen die Brief-Diät des Program-MAIN (e2e/programs.ts, BRIEF_SUCCESSION_ONE_MAX).
export const SUCCESSION_PREDECESSOR_HINT = "After your handover, read the last two large answers your predecessor gave the person: "
  + "GET $FLEET_SELF_URL/api/self/vorgaengerin (with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)). Each answer carries its ts there, "
  + "predecessor.handoverWrittenAt the time your handover was written; where they differ, the younger one counts. "
  + "If the door refuses or finds nothing, carry on from your handover.";
// WAS MIT DEM ORDNER DES SITZES GESCHIEHT (Richtung Schritt 11: „ein Ende eines Sitzes sagt, was
// mit seinem Ordner geschieht“). Der Nachfolger arbeitet im selben Ordner; der Brief nennt den
// Ordner und sagt NUR, was für jeden Entfernungs-Weg stimmt (Prüfung 1, D5): die alten Sätze
// („Fleet entfernt nie einen Ordner, den es nicht selbst angelegt hat“, „jeder Abgang steht in
// einem reap.jsonl“) wurden im selben Baum widerlegt — /api/worktrees/discard entfernt mit
// `git worktree remove --force` auch einen Ordner, den Fleet nicht angelegt hat (server.ts), und
// scratch-reap.sh (_remove) wie das Schließen einer Lane (Server macht die Stream- und
// History-Dateien platt) loggen ihren Abgang nicht in einem reap.jsonl. Weniger sagen, statt zu
// versprechen, was diese Wege nicht halten. Läuft der Sitz in einer Testinstanz, gilt dazu deren
// TTL: was die Instanz selbst angelegt hat, geht mit ihr, wenn down/reap sie räumen (seit
// Schritt 11 mit Log-Zeile, ci/testinstanz-reap.test.ts). Ein Repo-Ordner der Person ist in
// beiden Fällen nie gemeint.
export interface FolderFacts { path: string; testInstance: boolean }
// OB DIESER SERVER EINE TESTINSTANZ IST: das Zeichen ist FLEET_INSTANCE_SOURCE, das testinstanz.sh setzt (server.ts#INSTANCE_SOURCE, das Band
// des Boards). FLEET_INSTANCE ist der Name jeder Instanz, auch der Haupt-Instanzen, und FLEET_SELF_SEAT_ROOT setzt keine Testinstanz, eine
// Haupt-Instanz aber darf es: beide sagten einer Nachfolgerin auf einer Haupt-Instanz, ihr Sitz laufe in einer Testinstanz. Rein.
export const istTestinstanz = (env: Readonly<Record<string, string | undefined>>): boolean => instanceSourceFrom(env.FLEET_INSTANCE_SOURCE) !== null;
export function folderLine(f: FolderFacts): string {
  return "Dein Arbeitsordner bleibt, wie er ist: " + f.path + "."
    + (f.testInstance
      ? " Dieser Sitz läuft in einer Testinstanz: was die Instanz unter ihrem Zuhause angelegt hat, "
        + "geht mit ihr, wenn deren Zeit abläuft (testinstanz.sh down/reap); dein Repo-Ordner außerhalb ist davon nie betroffen."
      : "");
}
export function successionBriefText(steps: readonly string[], carry: string | null, f: HandoverFacts,
  folder: FolderFacts | null = null): string {
  return [
    "[fleet succession] Your predecessor ended on this slot; you take over its work.",
    DOOR_LINE,
    ...handoverLines(f),
    ...(folder ? ["", folderLine(folder)] : []),
    "Begin exactly in this order:",
    ...steps,
    "",
    SUCCESSION_TAKEOVER,
    SUCCESSION_PREDECESSOR_HINT,
    ...(carry ? ["", "The first thing your predecessor would do next:", carry] : []),
  ].join("\n");
}

// AGENT, MODELL UND EFFORT DER NEUEN SESSION (K16 Runde C, Owner 16.10. 21:1x: „[Zitat entfernt]“
// ), aus dem Body der
// Owner-Tür. Vorgabe sind die bisherigen; wer den Agenten wechselt und Modell oder Effort nicht nennt, bekommt die Vorgabe
// des neuen Agenten (null), nicht das Modell des alten. `current.harness` ist die aufgelöste Kennung (harnessOf(…).id).
// Ob Agent, Modell und Effort zusammenpassen, prüft server.ts mit den Prüfungen des Öffnens (harnessIdOf, modelOf, effortOf).
export interface SpawnPick { harness: string; model: string | null; effort: string | null }
export type SpawnPickInput = { ok: true; pick: SpawnPick; changed: boolean } | { ok: false; error: string };
export function successorSpawnOf(body: Record<string, unknown> | null, current: SpawnPick): SpawnPickInput {
  const field = (k: "harness" | "model" | "effort"): { given: boolean; value: string | null } | null => {
    const v = body?.[k];
    if (v === undefined) return { given: false, value: null };
    if (v === null || typeof v === "string") return { given: true, value: v === null || v.trim() === "" ? null : v.trim() };
    return null;
  };
  const h = field("harness"), m = field("model"), e = field("effort");
  if (!h || !m || !e) return { ok: false, error: "harness, model and effort are strings (or null for the default)" };
  const harness = h.given && h.value !== null ? h.value : current.harness;
  const switched = harness !== current.harness;
  const pick: SpawnPick = { harness, model: m.given ? m.value : switched ? null : current.model,
    effort: e.given ? e.value : switched ? null : current.effort };
  return { ok: true, pick, changed: switched || pick.model !== current.model || pick.effort !== current.effort };
}

// DER CACHE EINER SESSION (S2, Owner 13.10.: „[Zitat entfernt]“
// ). Gelesen aus dem Transkript (server.ts#deliveryCacheReading): der letzte echte Modellaufruf,
// die Stufe des Caches (1 h oder 5 min) und eine Kompaktierung danach. Warm bis zum Ende der Stufe,
// dann kalt: Ein Turn schreibt den ganzen Kontext neu. Hat Claude nach dem letzten Aufruf kompaktiert,
// ist der alte Cache verbraucht und der Kontext klein; dann heißt es „kompaktiert“, nicht „kalt“.
// Für Pi-Sitze (DeepSeek, GLM) trägt `tier` die QUELLE der gemessenen Dauer statt einer Claude-Stufe
// (server/pi-cache.ts): eine Stunde, sechs Stunden — oder gar keine Messung („unknown“).
export type CacheState = "warm" | "kalt" | "kompaktiert" | "unbekannt";
export interface CacheView { state: CacheState; lastCallAt: number | null; ttlSec: number; coldAt: number | null }
export function cacheView(lastCallAt: number | null, ttlSec: number, compactedAt: number | null, now: number): CacheView {
  if (lastCallAt === null) return { state: "unbekannt", lastCallAt, ttlSec, coldAt: null };
  const coldAt = lastCallAt + ttlSec * 1000;
  if (compactedAt !== null && compactedAt >= lastCallAt) return { state: "kompaktiert", lastCallAt, ttlSec, coldAt };
  return { state: now < coldAt ? "warm" : "kalt", lastCallAt, ttlSec, coldAt };
}

// WARMHALTEN: EIN SCHALTER, EINE ENTSCHEIDUNG. Bis S1 gab es zwei Wege (der Owner-Schalter über der
// Schwelle mit Nachfolge, der Default gebundener MAINs ohne). Jetzt hält eine Session, deren Schalter
// an ist, ihren Cache warm: `idleMin` Minuten nach dem letzten Modellaufruf ein kurzer Turn, solange
// der Cache noch lebt. Gedeckelt ohne eigenen Turn (`warmMax`) und je Stunde (`hourCap`). Die Übergabe
// an der Schwelle ist S3. `on` ist der Schalter, der gilt: der eigene der Session, sonst der Fleet-Wert
// für ihre Art (server.ts#keepCacheFleetOn).
export interface WarmFacts {
  on: boolean; asleep: boolean; pinned: boolean;
  // "1h" | "5m" (Claude), "codex", "unknown" — oder die Quelle einer gemessenen Pi-Dauer
  lastCallAt: number | null; tier: string; compactedAt: number | null;
  // der Cache-Stand ist der eines pi-Sitzes: nur dann heißt `tier` „Quelle einer Dauer“ statt „Claude-Stufe“. Bei Claude
  // heißt „unknown“ „kein cache_creation-Beleg im Tail“, und dieser Sitz entscheidet wie vorher.
  pi?: boolean;
  idleMin: number; lifetimeMin: number;
  warmTurns: number; warmMax: number; warmLastHour: number; hourCap: number;
}
export type WarmReason = "off" | "asleep" | "unpinned" | "no-usage" | "cache-5m" | "cache-long" | "cache-unknown"
  | "compacted" | "before-duration" | "expired" | "warm-cap" | "hour-cap" | "due";
export interface WarmDecision { act: "warm" | null; reason: WarmReason; lastUsageAt: number | null; dueAt: number | null }
export function warmDecision(f: WarmFacts, now: number): WarmDecision {
  const no = (reason: WarmReason, lastUsageAt: number | null = null, dueAt: number | null = null): WarmDecision =>
    ({ act: null, reason, lastUsageAt, dueAt });
  if (!f.on) return no("off");
  if (f.asleep) return no("asleep");
  if (!f.pinned) return no("unpinned");
  const last = f.lastCallAt;
  if (last === null) return no("no-usage");
  // eine 5-min-Stufe ist vor jedem Warm-Turn verfallen, eine Kompaktierung hat den Cache verbraucht
  if (f.tier === "5m") return no("cache-5m", last);
  // WARMHALTEN NUR, WO ES ETWAS HÄLT. Eine gemessene Dauer von Stunden (DeepSeek: sechs, gemessen
  // 29.10.) braucht keinen Puls — der nächste Besitzer-Turn kommt lange vor dem Ablauf, und ein
  // Warm-Turn verbrauchte nur Tokens. Ein ungemessener Anbieter (GLM: keine Messung auf dieser
  // Maschine) ist gar keine Grundlage für einen Turn; beide bleiben ohne Warm-Turn, nie mit einem
  // geratenen TTL. Kurz genug für einen Puls ~1 min vor Ablauf sind nur die Stufen bis zu einer Stunde.
  if (f.pi) {
    if (f.tier === "unknown") return no("cache-unknown", last);
    if (f.tier !== "1h" && f.tier !== "codex") return no("cache-long", last);
  }
  if (f.compactedAt !== null && f.compactedAt >= last) return no("compacted", last);
  const dueAt = last + f.idleMin * 60_000;
  if (now < dueAt) return no("before-duration", last, dueAt);
  if (now >= last + f.lifetimeMin * 60_000) return no("expired", last, dueAt);
  if (f.warmTurns >= f.warmMax) return no("warm-cap", last, dueAt);
  if (f.warmLastHour >= f.hourCap) return no("hour-cap", last, dueAt);
  return { act: "warm", reason: "due", lastUsageAt: last, dueAt };
}

// DER TEXT DES WARM-TURNS (S2b, Owner 13.10.: „[Zitat entfernt]“
// ). Was PATCH …/handover `keepCacheText` speichert: null, leer oder der Fleet-Text selbst
// heißt Fleet-Standard und speichert nichts. Sonst nur Text (types.ts#keepCacheTextOk) und keine
// Zugangsdaten dieser Fleet: Der Text steht in fleet.json und wird in die Pane getippt. `credentials`
// sind die Werte, die der Server kennt (server.ts#knownCredentials); kürzere als
// CREDENTIAL_MIN_CHARS zählen nicht, ein Env-Wert wie „1“ stünde sonst in jedem Text.
const CREDENTIAL_MIN_CHARS = 12;
export type WarmTextInput = { ok: true; text: string | null } | { ok: false; refusal: "bad-keep-cache-text" | "keep-cache-secret" };
export function warmTextInput(v: unknown, fleetText: string, credentials: readonly string[]): WarmTextInput {
  if (v === null) return { ok: true, text: null };
  if (typeof v !== "string") return { ok: false, refusal: "bad-keep-cache-text" };
  const text = v.trim();
  if (!text || text === fleetText) return { ok: true, text: null };
  if (!keepCacheTextOk(text)) return { ok: false, refusal: "bad-keep-cache-text" };
  if (credentials.some((c) => c.length >= CREDENTIAL_MIN_CHARS && text.includes(c))) return { ok: false, refusal: "keep-cache-secret" };
  return { ok: true, text };
}

// AN DER SCHWELLE (S3, docs/neuaufbau/befunde/07-nachfolge.md §4). Owner 13.10.: „[Zitat entfernt]“
// 
// . Jede Art Session
// hat eine Basis und eine Obergrenze. An der Basis bekommt sie den Hinweis, auch mitten in der Arbeit, und
// wählt den Punkt selbst; an der Obergrenze oder bei kaltem Cache über der Basis ist die Handlung fällig.
// Bauleitung 14.10.: Die Env verschiebt die Basis ihrer Schiene, die Orchestratorin behält ihre Zeile (das
// Owner-Wort ist jünger als der Env-Wert 40); der eigene Wert einer Session ist ihre Basis; die Obergrenze
// liegt immer CAP_GAP_PCT darüber.
export type SessionKind = "orchestrator" | "program-main" | "bau" | "lane" | "session";
// Owner 03.11.: „[Zitat entfernt]“; ein Bauer und ein freier Sitz haben 30, die
// Obergrenze liegt wie immer 5 darüber (ein Bauer auf Fleets Tabelle bekommt bei 35 % die fällige Handlung, nicht erst bei 45).
const FLEET_BASE_PCT: Record<SessionKind, number> = { orchestrator: 45, "program-main": 40, bau: 30, lane: 37, session: 30 };
export const CAP_GAP_PCT = 5;
export interface Threshold { kind: SessionKind; basePct: number; capPct: number; from: "session" | "env" | "fleet" | "setup" }
// Harnesses on Fleet's handover band: Claude, the pi adapters and agy. All three expose readable context and
// conversation seams, while Fleet's default choice stays hint-only (one nudge per conversation) so a seat that
// compacts itself stays free to decide when to hand over. Codex stays off because it compacts natively; container
// has no readable usage file; unknown harnesses stay off until their readers exist.
export function onHandoverBand(harnessId: string): boolean {
  return harnessId === "claude" || harnessId.startsWith("pi") || harnessId === "agy";
}
// WARUM AN DIESER SESSION KEINE SCHWELLE FEUERT (server.ts#successionThresholdOff), in der Reihenfolge, in
// der der Takt die Gründe prüft. Reine Logik: der Aufrufer liest Warten, Pin und Harness am Slot.
export type ThresholdOff = "waiting" | "unpinned" | "harness" | "fleet" | "rail" | "session" | "setup";
export function thresholdOffOf(f: { awaitingOwner: boolean; pinned: boolean; harness: string;
  fleetPct: number; threshold: Threshold }): ThresholdOff | null {
  if (f.awaitingOwner) return "waiting";
  if (!f.pinned) return "unpinned";
  if (!onHandoverBand(f.harness)) return "harness";
  if (f.fleetPct <= 0) return "fleet";        // der Hauptschalter: ohne ihn wird gar kein Takt registriert
  if (f.threshold.basePct <= 0) return f.threshold.from === "session" ? "session" : f.threshold.from === "setup" ? "setup" : "rail";
  return null;
}
// `envPct`: der Env-Wert der Schiene, null = nicht gesetzt; 0 schaltet die Schiene ab (basePct 0).
// `ownPct`: der eigene Wert der Session (HandoverSetting.thresholdPct), null = keiner; 0 = „Aus“ für diese Session
// (K9 S3c, Owner 14.10.: „[Zitat entfernt]“): Basis 0, also weder Hinweis noch Handlung.
// `eigenesSetup`: die Session startete im eigenen Setup (server/eigenes-setup.ts#eigenesSetup). Dort ist die Übergabe aus, bis
// die Tür eine Schwelle wählt (Slot 16 für den Owner, 24.10.: „[Zitat entfernt]“) — kein Hinweis in die Pane.
export function thresholdOf(kind: SessionKind, envPct: number | null, ownPct: number | null, eigenesSetup = false): Threshold {
  const env = kind === "orchestrator" ? null : envPct;
  const basePct = ownPct ?? (eigenesSetup ? 0 : env ?? FLEET_BASE_PCT[kind]);
  return { kind, basePct, capPct: basePct > 0 ? basePct + CAP_GAP_PCT : 0,
    from: ownPct !== null ? "session" : eigenesSetup ? "setup" : env !== null ? "env" : "fleet" };
}
// "below": nichts; "hint": zwischen Basis und Obergrenze bei warmem Cache, die Session wählt den Punkt;
// "due": an der Obergrenze oder kalt über der Basis, die Handlung ist fällig. `cooling`: Der Cache ist noch
// warm, wird es aber bald nicht mehr sein (cacheCooling) — das zählt wie kalt, denn danach käme jede Handlung
// zu spät: Compact läse den ganzen Kontext neu, und Claude Code kompaktiert vorher selbst.
export type ThresholdStep = "below" | "hint" | "due";
export function thresholdStep(fillPct: number, t: Threshold, cache: CacheState, cooling = false): ThresholdStep {
  if (t.basePct <= 0 || fillPct < t.basePct) return "below";
  return fillPct >= t.capPct || cache === "kalt" || cooling ? "due" : "hint";
}
// KURZ VOR KALT (S3b): Claude Code kompaktierte hier 12 von 12 ruhenden Sessions 53–54 min nach dem letzten
// Aufruf selbst („Compacted while idle, before the prompt cache expired“, ab 204k Tokens), bei einer Stufe
// von 60 min. Fleet handelt darum COOLING_LEAD_MS vor dem Ende der Stufe, bei 60 min nach 50 min Ruhe; eine
// kurze Stufe bekommt ein Fünftel ihrer Länge als Vorlauf.
export const COOLING_LEAD_MS = 10 * 60_000;
export function cacheCooling(v: CacheView, now: number): boolean {
  return v.state === "warm" && v.coldAt !== null && now >= v.coldAt - Math.min(COOLING_LEAD_MS, (v.ttlSec * 1000) / 5);
}

// DIE WAHL AN DER SCHWELLE (S3b, Owner 13.10.: „[Zitat entfernt]“):
// Was Fleet tut, wenn die Handlung fällig ist. Eine Lane wählt nur Hinweis oder Compact, denn sie gibt mit
// ihrem eigenen handoff-Report weiter, und die Owner-Tür verweigert sie.
export type ThresholdChoice = "hint" | "compact" | "succeed";
export function choicesFor(kind: SessionKind): readonly ThresholdChoice[] {
  return kind === "lane" ? ["hint", "compact"] : ["hint", "compact", "succeed"];
}
// DER FLEET-WERT: NUR DER HINWEIS, für jede Art (Owner 07.08.: „[Zitat entfernt]“
// ; 18.10., Z132: „[Zitat entfernt]“ auf „[Zitat entfernt]“
// ). Fleet stößt an, die Session gibt selbst weiter. Bis zum Rückfall-Umbau (befunde/23, Vorschlag „[Zitat entfernt]“
// ) ersetzt Fleet eine Session nur, wenn sie oder der Owner „[Zitat entfernt]“ ausdrücklich wählt; Compact ebenso.
export function fleetChoiceOf(_kind: SessionKind): ThresholdChoice {
  return "hint";
}
// CLAUDE CODES EIGENE KOMPAKTIERUNG IST DER RÜCKFALL, wo Fleet an der Obergrenze nicht selbst handelt (Bauleitung 18.10.,
// Option b): aus nur bei einer Schwelle über 0 UND einer Wahl, mit der Fleet dort handelt (succeed, compact). Bei „hint“
// bleibt sie an, sonst liefe eine Session, die den einen Hinweis überhört, bis ans Fensterende. Gelesen beim Start der
// Session (server.ts#ensureSlot, session-start.ts#startAspects): eine laufende Session behält ihre Startzeile.
export function autoCompactOff(basePct: number, choice: ThresholdChoice): boolean {
  return basePct > 0 && choice !== "hint";
}
// null = der Fleet-Wert, er wird nicht gespeichert; jede andere Wahl, auch „hint“, gilt nur für diese Session
export type ChoiceInput = { ok: true; choice: ThresholdChoice | null } | { ok: false; refusal: "bad-at-threshold" | "lane-succeed" };
export function choiceInput(v: unknown, kind: SessionKind): ChoiceInput {
  if (v === null) return { ok: true, choice: null };
  if (v !== "hint" && v !== "compact" && v !== "succeed") return { ok: false, refusal: "bad-at-threshold" };
  if (!choicesFor(kind).includes(v)) return { ok: false, refusal: "lane-succeed" };
  return { ok: true, choice: v };
}

// DIE HANDLUNG (S3b, §4): Fleet handelt nur an einer RUHENDEN Session, nie mitten im Turn, und erst nachdem
// der Hinweis angekommen ist, der die Handlung nennt und um die stehende Übergabe bittet — es sei denn, der
// Owner hat den Hinweis für diese Session abgeschaltet. Je Gespräch höchstens eine Handlung je `retryMs`.
// KALT (K16 Runde C, Owner 16.10. 21:1x: „[Zitat entfernt]“): Unter der
// Obergrenze handelt Fleet an einer kalten Session nicht selbst, die Ansicht bietet „[Zitat entfernt]“ an
// (`cold-offer`). An der Obergrenze bleibt die Notbremse; ist der Cache dort kalt, entfällt nur ihr Vorab-Hinweis.
export interface ActFacts { choice: ThresholdChoice; step: ThresholdStep; resting: boolean; hinted: boolean; hintOn: boolean;
  cold: boolean; atCap: boolean; actedAt: number | null; retryMs: number; now: number }
export type ActReason = "choice-hint" | "not-due" | "cold-offer" | "hint-first" | "acted" | "working" | "due";
export interface ActDecision { act: "compact" | "succeed" | null; reason: ActReason }
export function actDecision(f: ActFacts): ActDecision {
  const no = (reason: ActReason): ActDecision => ({ act: null, reason });
  if (f.choice === "hint") return no("choice-hint");
  if (f.step !== "due") return no("not-due");
  if (f.cold && !f.atCap) return no("cold-offer");
  if (f.hintOn && !f.hinted && !f.cold) return no("hint-first");
  if (f.actedAt !== null && f.now - f.actedAt < f.retryMs) return no("acted");
  if (!f.resting) return no("working");
  return { act: f.choice, reason: "due" };
}
// EIN BESCHÄFTIGT GEFUNDENER SITZ IST KEINE HANDLUNG: Fand Fleets eigene Tat den Sitz arbeitend (die Tür der Nachfolge antwortet „busy“,
// /compact wartet, weil er wieder arbeitet oder im Hintergrund etwas läuft), hat Fleet nichts getan. Der Versuch bleibt nicht stehen, die
// Pause von `retryMs` beginnt nicht, die Fakten zeigen keine Handlung, und ruht der Sitz wirklich, handelt der nächste Takt. Unter Last
// hielt die Ruheprobe einen druckenden Sitz für ruhend, die Tür wies zu Recht ab, und der abgewiesene Versuch hielt ihn 15 Minuten fest.
// Jeder andere Ausgang (getippt, neue Session, eine andere Abweisung, ein Fehler) bleibt die Handlung des Gesprächs.
export interface ActRun { sessionId: string; at: number; act: "compact" | "succeed"; outcome: string }
// `refusal`: null when the act happened, else the name of what refused it: the owner door's 409 reason (server.ts#handleOwnerSucceed,
// „busy“ from ownerSucceedBusy) or the paste guard of /compact („[Zitat entfernt]“ = it works again, „[Zitat entfernt]“ = a background task runs)
export interface ActResult { outcome: string; refusal: string | null }
export const BUSY_REFUSALS: readonly string[] = ["busy", "background"];
export function actAfter(run: ActRun, result: ActResult): ActRun | null {
  return result.refusal !== null && BUSY_REFUSALS.includes(result.refusal) ? null : { ...run, outcome: result.outcome };
}

// DAS BUDGET DER HINWEISE je Gespräch: höchstens `max`, `cooldownMs` auseinander. Zwischen Basis und
// Obergrenze kommt nur der erste; weitere nur, wenn die Handlung fällig ist. Ein neues Gespräch im Slot
// (/clear, eine Nachfolge) beginnt bei null. Prozess-lokal wie zuvor migrateTried: ein Neustart vergisst
// die Zählung, statt Automatik-Absicht in einen neuen Prozess zu tragen.
// `claim` prüft und reserviert in einem Schritt, ohne await: Der Tick fragt es NACH seinen awaits, und
// ein Hinweis, der inzwischen angekommen oder noch unterwegs ist, wird nicht ein zweites Mal getippt
// (08.10.: zwei Hinweise 307 ms auseinander bei 900 s Abstand).
// `pct`: der Füllstand, bei dem der letzte angekommene Hinweis geschrieben wurde (die Übergabe-Ansicht nennt ihn)
// EINMAL (K16 Runde C, Owner 16.10. 19:3x: „[Zitat entfernt]“; 21:1x: „[Zitat entfernt]“
// ): ein Hinweis je Gespräch, und keiner in eine kalte
// Session (`due` mit cache „kalt“), denn der läse den ganzen Kontext neu.
export const MAX_NUDGES = 1;
// `gaveUp` heißt: das Budget dieses Gesprächs ist mit seinem einen Hinweis verbraucht (due() fragt nicht
// wieder). Was das Lagebild „aufgegeben“ nennt, liest es aus `gaveUpAt`: dem Mal des Ticks, der das
// Gespräch an der Obergrenze fand, nachdem sein Hinweis verklungen war, ohne Übergabe (server.ts#tickMigrate).
export interface HintAttempt { sessionId: string; nudges: number; lastAt: number; gaveUp: boolean; gaveUpAt?: number; pct?: number }
export interface HintClaim { slot: number; attempt: HintAttempt }
export interface HintRow extends HintAttempt { slot: number }
const hintRowValid = (v: unknown): v is HintRow => {
  const r = v as Partial<HintRow> | null;
  return !!r && typeof r === "object" && Number.isInteger(r.slot) && (r.slot as number) > 0 && typeof r.sessionId === "string" && r.sessionId !== ""
    && Number.isInteger(r.nudges) && (r.nudges as number) >= 0 && typeof r.lastAt === "number" && Number.isFinite(r.lastAt)
    && typeof r.gaveUp === "boolean"
    && (r.gaveUpAt === undefined || (typeof r.gaveUpAt === "number" && Number.isFinite(r.gaveUpAt)))
    && (r.pct === undefined || (typeof r.pct === "number" && Number.isFinite(r.pct)));
};
export class HintLedger {
  private readonly tried = new Map<number, HintAttempt>();
  private readonly pending = new Set<string>();
  constructor(readonly max: number, readonly cooldownMs: number) {}
  // der Stand DIESES Gesprächs; null = es hat noch keinen Hinweis bekommen
  of(slot: number, sessionId: string): HintAttempt | null {
    const a = this.tried.get(slot);
    return a && a.sessionId === sessionId ? a : null;
  }
  due(slot: number, sessionId: string, step: ThresholdStep, now: number, cache: CacheState): boolean {
    if (step === "below" || cache === "kalt" || this.pending.has(`${slot}:${sessionId}`)) return false;
    const a = this.of(slot, sessionId);
    if (!a) return true;
    if (a.gaveUp || a.nudges >= this.max) return false;
    if (a.lastAt && now - a.lastAt < this.cooldownMs) return false;
    return step === "due" || a.nudges === 0;
  }
  claim(slot: number, sessionId: string, step: ThresholdStep, now: number, cache: CacheState): HintClaim | null {
    if (!this.due(slot, sessionId, step, now, cache)) return null;
    this.pending.add(`${slot}:${sessionId}`);
    const a = this.of(slot, sessionId);
    return { slot, attempt: a ? { ...a } : { sessionId, nudges: 0, lastAt: 0, gaveUp: false } };
  }
  // angekommen: gezählt; `gaveUp` sagt, ob damit das Budget dieses Gesprächs erschöpft ist
  delivered(c: HintClaim, at: number, pct?: number): { nudges: number; gaveUp: boolean } {
    const a = { ...(this.of(c.slot, c.attempt.sessionId) ?? c.attempt) };
    a.nudges++;
    a.lastAt = at;
    if (pct !== undefined) a.pct = pct;
    const gaveUp = !a.gaveUp && a.nudges >= this.max;
    if (gaveUp) a.gaveUp = true;
    this.tried.set(c.slot, a);
    return { nudges: a.nudges, gaveUp };
  }
  // DER TICK MARKIERT DAS AUFGEBEN (Strang D „Das Lagebild stimmt“): der Maler `gaveUpAt` steht einmal
  // im Gespräch — jeder weitere Tick liest ihn und bucht nicht erneut, und ein Neustart trägt ihn im
  // Zustand weiter (snapshot/restore). Ein neues Gespräch im Slot beginnt ohne Mal.
  markGaveUp(slot: number, sessionId: string, at: number): void {
    const a = this.of(slot, sessionId);
    if (a && a.gaveUpAt === undefined) this.tried.set(slot, { ...a, gaveUpAt: at });
  }
  // fehlgeschlagen: nicht gezählt, aber der nächste Versuch wartet den Abstand ab
  failed(c: HintClaim, at: number): void {
    this.tried.set(c.slot, { ...(this.of(c.slot, c.attempt.sessionId) ?? c.attempt), lastAt: at });
  }
  release(c: HintClaim): void { this.pending.delete(`${c.slot}:${c.attempt.sessionId}`); }
  // dasselbe Gespräch unter einer neuen Kennung (Claude Codes Rollover) zählt weiter
  moveSession(slot: number, from: string, to: string): void {
    const a = this.of(slot, from);
    if (a) this.tried.set(slot, { ...a, sessionId: to });
  }
  // WAS EIN GESPRÄCH SCHON BEKAM, ÜBERSTEHT EINEN NEUSTART (Mangel 219: dieselbe Frage mehrmals an eine Session stört): ein Deploy startet Fleet
  // etwa zehnmal am Tag neu, und ohne den Stand fragte Fleet ein volles Gespräch danach noch einmal. Gespeichert wird nur,
  // was angekommen ist (`nudges`, `lastAt`, `gaveUp`, `pct`), nie ein laufender Anspruch; `live` sagt, welches Gespräch noch auf seinem Slot sitzt.
  snapshot(live: (slot: number, sessionId: string) => boolean): HintRow[] {
    return [...this.tried].filter(([slot, a]) => live(slot, a.sessionId)).map(([slot, a]) => ({ slot, ...a }));
  }
  restore(rows: unknown): void {
    for (const r of Array.isArray(rows) ? rows : []) if (hintRowValid(r)) {
      const { slot, ...a } = r;
      this.tried.set(slot, a);
    }
  }
}

// DER HINWEIS, ein Text je Wahl (S3; Fleet-Wert seit S3b-2: neue Session, die Lane nur Hinweis). Er nennt
// Füllstand, Schwelle und Obergrenze und was dann geschieht, und bittet um die stehende Übergabe — statt drei
// Texten je Schiene. Bei „nur Hinweis“ unterscheidet sich nur der Ausgang, weil die Türen verschieden sind:
// Eine Lane gibt mit ihrem handoff-Report weiter (server.ts#succeedLane), jede andere Session mit der
// stehenden Übergabe, die auch die Owner-Tür ohne Turn liest (server.ts#handleOwnerSucceed).
export interface HintFacts { fillPct: number; usedTokens: number; windowTokens: number; threshold: Threshold; step: ThresholdStep;
  cache: CacheState; choice: ThresholdChoice;
  // der Name des Agenten, der beim Compact zusammenfasst (default „Claude“, damit der Claude-Text unverändert bleibt);
  // ein pi-Sitz liest „Pi“ statt „Claude“
  agent?: string;
  // DER MOMENT (context-moment.ts, Register nachfolge-klug): der Abschnitt, den Fleet beim ersten Hinweis an diese Belegung mitgibt, als
  // eine getippte Zeile — die Zahlen des Caches und was zuerst dauerhaft wird (Leser F1: der Hinweis wird erweitert, nicht neu gebaut)
  moment?: string }
export function hintText(f: HintFacts): string {
  const t = hintTextOhneMoment(f);
  return f.choice !== "compact" ? mitMoment(t, f.moment) : t;
}
/** Eine getippte Übergabe-Zeile (der Hinweis oder die ruhende Zeile) mit dem Moment dahinter, wenn es einen gibt. */
export const mitMoment = (zeile: string, moment: string | undefined): string => moment ? `${zeile} ${moment}` : zeile;
function hintTextOhneMoment(f: HintFacts): string {
  const lane = f.threshold.kind === "lane";
  const why = f.step !== "due" ? "" : f.fillPct >= f.threshold.capPct ? " The cap is reached."
    : f.cache === "kalt" ? " Your cache is cold: every further turn reads the whole context again."
    : " Your cache will be cold soon.";
  const head = `[fleet] Your context is at ${f.fillPct}% (${f.usedTokens} of ${f.windowTokens} tokens in the window). `
    + `The threshold of ${lane ? "this lane" : "this session"} is ${f.threshold.basePct} %, the cap ${f.threshold.capPct} %.${why} `;
  const token = "the header -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN), never the token itself in a command";
  const handover = `a standing handover (POST /api/self/handover, \`intent\` OR \`pointer\`, ${token})`;
  const when = `From ${f.threshold.capPct} % or shortly before your cache goes cold`;
  if (f.choice === "compact")
    return `${head}${when} Fleet types \`/compact\` as soon as you are idle: ${f.agent ?? "Claude"} summarizes the conversation and you keep working. `
      + `${lane ? "Commit your state first." : `Write what the summary must not lose into ${handover} first.`}`;
  // DIE SESSION GIBT SELBST WEITER (Owner 07.08.: „[Zitat entfernt]“; 18.10.: die
  // Session ruft die Übergabe auf, nicht das System): Fleets neue Session ist nur der Rückfall
  if (f.choice === "succeed")
    return `${head}Hand over yourself. ${CORRECTED_IN_A_PACK} Write ${handover} now and keep it current; ${NATURAL_BREAK}, `
      + `when nothing is running, call POST /api/self/succeed (without a body it takes your standing handover). `
      + `Only if you do not, Fleet opens a new session itself ${f.threshold.capPct > f.fillPct ? `from ${f.threshold.capPct} %` : "now"} `
      + `or shortly before your cache goes cold, as soon as you are idle.`;
  const opening = `${head}Fleet does not hand over itself, you choose the point`;
  if (lane)
    return `${opening}. ${CORRECTED_IN_A_PACK} Finish the current slice and commit, file a fleet-report with status \`handoff\` `
      + `and then hand over with POST /api/self/succeed (${token}) to a fresh session on this worktree.`;
  return `${opening}: hand over ${NATURAL_BREAK}, and do not run on to the cap. ${CORRECTED_IN_A_PACK} Write a standing handover `
    + "(POST /api/self/handover, `intent` OR `pointer`) and keep it current: with it the owner can open a new session at any time "
    + `without sending you a turn. Then call POST /api/self/succeed. Both doors take the ${token}. ${ABLEHNEN}`;
}
// DIE KORREKTUR GEHÖRT IN DEN PACK (Owner 5.11. ~10:45: „[Zitat entfernt]“). Zwischen
// Korrektur und Pack fällt sie durch (Probe 5.11.: 0 von 3 Sitzen schrieben im selben Zug, mit dem Satz im Start wie ohne); die Übergabe kommt von selbst
// und braucht keine Erkennung. Gemessen 6.11. (docs/packs/proben/korrektur-satz.md, Haiku low, je 5): ein Sitz, zweimal korrigiert und nur im
// Notizbuch, schreibt am Schwellen-Hinweis mit dem Halbsatz 5/5 einen Pack vor succeed, ohne ihn 0/5. Getippt: kein Anführungszeichen, kein Apostroph.
export const CORRECTED_IN_A_PACK = "Before you do: is everything you were corrected on in a pack, not only in your notebook?";
// DER NATÜRLICHE PUNKT (Owner 01.11.: „[Zitat entfernt]“): früh und an einer Pause, nie durch Weiterlaufen bis zur Obergrenze.
const NATURAL_BREAK = "at your next natural break (when your current order is reported, or at a finished, committed step inside the work)";

// ZWISCHEN ZWEI AUFTRÄGEN (Owner 22.10.: „[Zitat entfernt]“, 01.11. wie oben, 03.11.: „[Zitat entfernt]“, „[Zitat entfernt]“): kommt eine Postfach-Nachricht VON EINEM ANDEREN SITZ zu einem Sitz, dessen
// Kontext an oder über dieser Marke steht, nennt der Kopf der Zustellung eine Zeile dazu: Übergabe schreiben und weitergeben, bevor er die
// Nachricht anfängt, damit eine frische Nachfolgerin sie nimmt. Sie erreicht den Bauer, den freien Sitz und einen Sitz im
// eigenen Setup (dort feuert sonst nichts, das Board zeigt weiter nur seine Kosten). Nicht für die Orchestratorin (zwischenAuftraegenSitz
// nimmt sie aus), nicht für einen MAIN (er ruht in der heutigen Richtung
// und liest über seine Program-Adresse, nicht über das Postfach; Entscheid der Orchestratorin 03.11.), nicht für ein Wort des Owners
// (der Kopf prüft den Absender, server.ts#deliveryHeader), nicht für eine Notiz, die Fleet selbst schrieb und die keine Arbeit trägt
// (server/postfach-zustellen.ts#postfachFleetNotiz), nicht für eine Lane (sie gibt mit ihrem handoff-Report weiter), nicht für einen Sitz
// mit eigener Schwelle des Owners oder mit der Wahl Compact, nicht für einen Sitz, an dem ein anderer Grund die Übergabe ausschaltet
// (Warten auf den Owner, Harness außerhalb des Bands, Schiene aus, Env 0), nicht, wenn der Owner den Hinweis für diese Session
// ausschaltete, nicht ohne messbaren Füllstand und nicht unter ZWISCHEN_AUFTRAEGEN_MIN_TOKENS: die Marke bleibt Prozent, aber ein kleines
// Fenster schickt seinen Sitz nicht gleich beim Start zur Übergabe. Höchstens EINMAL je Besatzer (server.ts#zwischenZeileGegeben, wie der
// Schwellen-Hinweis; Owner 16.10.: „[Zitat entfernt]“).
// Kein Apostroph, kein Anführungszeichen: die Zeile wird getippt.
export const ZWISCHEN_AUFTRAEGEN_PCT = 25;
export const ZWISCHEN_AUFTRAEGEN_MIN_TOKENS = 100_000;
// KALT UND GROSS: unter der Marke hat ein Sitz den Kontext, aber ist sein Cache kalt und hält er so viele Tokens oder mehr, schreibt sein erster
// Aufruf alles neu in den Cache, und jeder weitere liest es: ein frischer Start ist billiger als dieses kalte Wiederlesen (gemessen an einem
// Sitz bei 22,8 %: 221k neu geschrieben, dann 69 Aufrufe bei rund 269k, seine Nachfolgerin lief bei rund 60k). Dieselbe Zeile, dieselben
// Ausnahmen, dasselbe Einmal je Besatzer; nur die Marke ist hier der kalte Cache mit diesen Tokens statt der Prozent.
export const ZWISCHEN_AUFTRAEGEN_KALT_MIN_TOKENS = 135_000;
// FLEETS BASIS EINES BAUERS (W3 Auftrag 17, W16-2; Entscheid der Orchestratorin 01.11.): ein Bauer oder ein freier Sitz, dessen Basis
// Fleets Wert ist (Env oder Fleet), mit einer Wahl, die übergibt. Das gilt NUR NOCH für die ruhende Zeile unten (Owner 03.11.: ruhende
// Sitzungen und Warmhalten bleiben, wie sie sind). Die Zeile zwischen zwei Aufträgen nimmt seit 03.11. alle Arten außer Lane und Orchestratorin (seit 05.11.),
// siehe zwischenAuftraegenSitz.
export function aufFleetsBauerBasis(t: Threshold, choice: ThresholdChoice): boolean {
  return (t.kind === "bau" || t.kind === "session") && (t.from === "env" || t.from === "fleet") && t.basePct > 0 && choice !== "compact";
}
// DER SITZ DER ZEILE ZWISCHEN ZWEI AUFTRÄGEN (Owner 03.11., siehe oben): jede Art außer der Lane, ohne eigene Schwelle des Owners, nicht
// Compact, und ohne Abschaltgrund bis auf das eigene Setup (dort ist die Schwelle aus, bis die Tür eine wählt, die Zeile trifft ihn trotzdem).
// Die Marke ist der Owner-Wille für jeden Sitz, der Arbeit von einem anderen Sitz bekommt. Die Orchestratorin bleibt draußen (Owner 05.11., er
// nahm sein 25 von 03.11. für sie zurück: bis 40 oder 45 %, bis die Übergabe besser trägt; ihre Basis 45 sagt es ihr), ein MAIN ebenso (siehe oben).
export function zwischenAuftraegenSitz(t: Threshold, choice: ThresholdChoice, off: ThresholdOff | null): boolean {
  return t.kind !== "lane" && t.kind !== "program-main" && t.kind !== "orchestrator" && t.from !== "session" && choice !== "compact" && (off === null || off === "setup");
}
// DIE ZEILE ZÄHLT ALS GEGEBEN, wenn sie im Feld des Sitzes blieb: etwas wurde getippt (`pasted`), und das Zurückrollen nach einem nicht angenommenen Paste
// hat das Feld nicht geleert. Nach „cleared“ hat der Sitz sie nie gesehen und bekommt sie mit der nächsten Zustellung.
export const lineStaysInField = (pasted: number, failure: { rollback: string | null } | null): boolean => pasted > 0 && failure?.rollback !== "cleared";
export function betweenOrdersLine(f: { fillPct: number | null; usedTokens: number | null; threshold: Threshold; choice: ThresholdChoice;
  off: ThresholdOff | null; nudge: boolean; cacheCold: boolean }): string | null {
  if (!zwischenAuftraegenSitz(f.threshold, f.choice, f.off) || !f.nudge || f.fillPct === null || f.usedTokens === null) return null;
  if (f.fillPct >= ZWISCHEN_AUFTRAEGEN_PCT && f.usedTokens >= ZWISCHEN_AUFTRAEGEN_MIN_TOKENS) return betweenOrdersText(f.fillPct);
  if (f.cacheCold && f.usedTokens >= ZWISCHEN_AUFTRAEGEN_KALT_MIN_TOKENS) return betweenOrdersText(f.fillPct, f.usedTokens);
  return null;
}
// DER TEXT DER ZEILE (getippt: kein Anführungszeichen, kein Apostroph). Er sagt, wie die Tür erreicht wird, denn ein Sitz im eigenen
// Setup oder eine Orchestratorin kennt die Form der Tür nicht von selbst (zwei Prüfer, 03.11.: wer sie kannte, übergab; wer nicht, tat es
// nicht): Adresse $FLEET_SELF_URL, Header x-fleet-self-token mit $FLEET_SELF_TOKEN, Feld intent. Und er verlangt, dass die Übergabe trägt,
// was die Nachricht verlangt, nicht nur ihre Kennung: die Nachfolgerin liest die Nachricht nicht selbst.
// `coldTokens`: the cold receiver under the mark (ZWISCHEN_AUFTRAEGEN_KALT_MIN_TOKENS), whose reason is its cold cache, not its percent.
export function betweenOrdersText(fillPct: number, coldTokens?: number): string {
  return (coldTokens === undefined
    ? `[fleet] Your context is at ${fillPct} %, at or above the between-orders mark of ${ZWISCHEN_AUFTRAEGEN_PCT} %. `
    : `[fleet] Your context is at ${fillPct} % with ${Math.round(coldTokens / 1000)}k tokens, and your cache has gone cold: `
      + "a fresh start is cheaper than rereading all of it. ")
    + `Before you start on this message, hand over, so a fresh successor takes it. ${CORRECTED_IN_A_PACK} `
    + `First POST $FLEET_SELF_URL/api/self/handover with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) and the body field intent. `
    + "Write into intent what this message asks for, in your own words, together with its id and the sender: not the id alone, "
    + "your successor reads your intent and not this message. "
    + `Then POST $FLEET_SELF_URL/api/self/succeed with the same header and no body. ${ABLEHNEN}`;
}

// DAS ANGEBOT AN DER PAUSE (Richtung „Harden the foundation“, Schritt 2: „a full seat is offered a succession at a point where it makes sense,
// so it saves tokens without losing work: at the pause right after a complete answer to the person, from the between-orders mark on“). Bisher
// kam die Zeile an einen ruhenden Sitz erst kurz vor dem Kaltwerden des Caches (die ruhende Zeile unten, rund 50 Minuten später), und eine
// Orchestratorin, ein MAIN oder ein Sitz im eigenen Setup bekam sie nie. Das Angebot ist DER EINE Hinweis des Gesprächs (MAX_NUDGES, das
// Hinweisbuch): wer es bekam, bekommt weder den Basis-Hinweis noch die ruhende Zeile noch die Zeile zwischen zwei Aufträgen, und wer eine
// davon bekam, bekommt es nicht. Das Wort der Person geht vor: es wird nur in ein leeres Feld eines ruhenden Sitzes getippt, nie geparkt, und
// sagt, zuerst zu antworten, wenn die Person inzwischen schrieb (server.ts#tickMigrate, die Selbst-Tür lehnt die Nachfolge ab, solange ein
// Prompt in Claude Codes Warteschlange steht).
// DIE MARKE je Art: die Marke zwischen zwei Aufträgen, ausser wo ein Wort eine andere setzt — die Orchestratorin bei ihrer Basis (der Owner
// setzt sie bei 40 bis 45 %), eine Session mit eigener Schwelle des Owners bei dieser. Keine Lane (sie gibt mit ihrem handoff-Report weiter), nicht
// Compact, kein Sitz, an dem ein Grund ausser dem eigenen Setup die Übergabe ausschaltet (Warten, Harness, Hauptschalter, Schiene
// aus, „Aus“ des Owners); nicht unter ZWISCHEN_AUFTRAEGEN_MIN_TOKENS.
// `fleetMark`: the mark where no word sets one (the between-orders mark; Fleet's own succession at rest reads its setting, ruheNachfolge below)
export function pauseMarkPct(t: Threshold, choice: ThresholdChoice, off: ThresholdOff | null, fleetMark = ZWISCHEN_AUFTRAEGEN_PCT): number | null {
  if (t.kind === "lane" || choice === "compact" || (off !== null && off !== "setup")) return null;
  if (t.from === "session" || t.kind === "orchestrator") return t.basePct > 0 ? t.basePct : null;
  return fleetMark;
}

// FLEETS EIGENE NACHFOLGE IN DER RUHE: schreibt niemand mehr an einen Sitz und ist sein Kontext voll, lohnt das Warmhalten nicht, und Fleet
// übergibt ihn, statt auf eine Antwort zu warten, die nicht kommt. Ein Sitz ab seiner Marke, der sein eines Angebot bekam,
// ruht, dessen Cache gleich kalt wird oder es schon ist, und an den seit der Ruhezeit niemand schrieb, wird von Fleet übergeben, wenn keine
// Antwort kam: auch mit eigener Schwelle (Mein Agent) und im eigenen Setup. Nie eine Lane (ihr handoff-Report), nie ein Sitz mit Warmhalten,
// nie wo der Owner selbst gewählt hat, was an der Schwelle geschieht (`ownChoice`: sein Hinweis, Compact oder Nachfolge gelten wie gesetzt; die
// Nachfolge handelt schon actDecision), nie wo ein Grund ausser dem eigenen Setup die Übergabe ausschaltet (pauseMarkPct). Marke und Ruhezeit
// sind Einstellungen Fleets (server.ts#RUHE_NACHFOLGE_PCT/_SEC); Ruhezeit 0 schaltet es aus. Rein.
export const RUHE_NACHFOLGE_SEC_DEFAULT = 15 * 60;
// LANGES WARTEN (wartet ein Sitz lange, etwa aufs Workhorse, wird sein Cache kalt, und eine Nachfolge kostet weniger als ihn warm zu halten;
// Orchestratorin fbc9d04a: aus abgeleiteten Zeichen, kein neues Feld). Wartet ein ruhender Sitz absehbar lange, senkt das die Marke
// von seiner Basis auf „deutlich über einem frischen Start“, für das Angebot an der Pause wie für Fleets Nachfolge in der Ruhe; sonst bleibt
// alles, wie es ist. Die zwei Zeichen liest server.ts#langesWarten: die Maschine, auf die sein Auftrag oder Audit wartet, ist aus (eine scharfe
// job- oder audit-Wache ohne Claim, gestellt nach seinem neuesten echten Prompt, und kein Helfer nimmt gerade an: maschineAus); die Nachtruhe beginnt, bevor sein Cache kalt würde, oder läuft schon
// (nachtruheNaht; Orchestratorin 6ab23c74: das Angebot kommt an der letzten Pause vor ihrem Beginn, denn in ihr tippt Fleet keinen Hinweis,
// und die Nachfolge nach der Ruhezeit darf in sie fallen). Ein schon kalter Cache ist kein Zeichen (dieselbe Nachricht: an einem kalten Sitz
// war gerade keine Pause; er bekommt die Postfach-Zeile, wenn ihm das nächste Mal geschrieben wird). Die Marke ist eine Einstellung
// (server.ts#RUHE_LANG_TOKENS); ihr Vorgabewert steht gemessen 08.11. über 187 Claude-Starts in Fleets Repo, 7 Tage: erster Zug Median 33k,
// p90 51k, Maximum 63k Tokens; 80k ist rund 1,5 × p90.
// DIE MARKE LIEGT ÜBER DEM START DIESES SITZES (Strang AG: ein Sitz übergibt nicht immer wieder): der Fleet-Lead
// in Slot 2 übergab am 02.12. rund 16 Mal, je bei 8 bis 14 %, denn sein frischer Start kostet selbst um 100k (server/start-zug.ts misst ihn), und
// 80k lag darunter. Die gesenkte Marke ist darum höchstens so tief wie LANG_START_FAKTOR × der gemessene Start des Sitzes oder seiner
// Vorgängerin (langMarke); die Einstellung bleibt ihr Boden.
export type LangesWarten = "maschine-aus" | "nachtruhe";
export const RUHE_LANG_TOKENS_DEFAULT = 80_000;
/** DIE MASCHINE IST AUS (Mängel 460): eine scharfe job- oder audit-Wache dieser Besetzung, der keine Maschine zugesagt hat (`wachen`: ihr
 *  `created`), und kein Helfer nimmt gerade an. Sie zählt nur, wenn die Besetzung sie nach dem neuesten echten Prompt ihres Gesprächs gestellt
 *  hat: dann war sie der letzte Akt ihres Zugs, und der Sitz wartet nur noch auf sie. Eine ältere Wache (eine geerbte, die Fleet bei der
 *  Nachfolge neu setzt) senkt die Marke nicht mehr, sobald jemand dem Sitz geschrieben hat; sonst ging ein Sitz mitten im Gespräch zur
 *  Nachfolge, weil irgendwo eine Wache auf eine ausgeschaltete Maschine stand (Fleet-Lead 2.12.). `promptAt` null (keiner gelesen): nie. Rein. */
export function maschineAus(f: { wachen: readonly number[]; helferNimmtAn: boolean; promptAt: number | null }): boolean {
  const p = f.promptAt;
  return !f.helferNimmtAn && p !== null && f.wachen.some((created) => created > p);
}
/** Der Prompt, gegen den maschineAus eine Wache misst. Fleets eigene Übergabe-Zeilen (`angebot`, istUebergabeAngebot: das Angebot an der
 *  Pause, der Hinweis an der Schwelle, die ruhende Zeile) schreiben dem Sitz nichts: sie verdecken nur den Prompt davor, und den hält
 *  `vorAngebot` (null/undefined: nicht bekannt, etwa nach einem Neustart: die Wache zählt nicht). Sonst nähme das Angebot an der Pause, das ein
 *  wartender Sitz eben bekam, Fleets Nachfolge in der Ruhe ihren Grund. Ausnahme `zwischenZeile`: hat das Gespräch die Zeile zwischen zwei
 *  Aufträgen bekommen, kam ein Angebot hinter einer Nachricht, und die Nachricht zählt. `merken`: der Prompt ist echt, der Aufrufer darf ihn für
 *  ein späteres Angebot halten, aber nur aus einem frisch gelesenen Gespräch (server.ts#merkeEchtenPrompt). Rein. */
export function wachePrompt(prompt: { at?: number | null; angebot?: boolean } | null | undefined, vorAngebot: number | null | undefined,
  zwischenZeile: boolean): { promptAt: number | null; merken: boolean } {
  if (!prompt) return { promptAt: null, merken: false };
  if (prompt.angebot && !zwischenZeile) return { promptAt: vorAngebot ?? null, merken: false };
  return { promptAt: prompt.at ?? null, merken: true };
}
/** WAS DAS WARTEN LANG MACHT, aus einem Stand des Gesprächs (`prompt`: sein neuester Prompt, wie server/live-state.ts ihn las). server.ts
 *  fragt es zweimal: im ersten Gang von tickMigrate aus dem zuletzt gelesenen Stand, und vor dem Tippen des Angebots an der Pause noch einmal aus
 *  dem frischen, in dem die Person ihren neuen Prompt schon geschrieben haben kann; dann zählt eine ältere Wache nicht mehr (Mängel 460).
 *  `nachtruhe` wird nur gefragt, wenn die Maschine nicht aus ist. `ungelesen`: nur im ersten Gang, wenn Fleet das Gespräch noch nie gelesen hat
 *  (nach einem Neustart, ein Sitz, den kein Board offen hat): dann plant eine Wache ohne Maschine das gesenkte Angebot trotzdem, denn erst der
 *  zweite Gang liest das Gespräch, und der entscheidet aus dem frischen Stand. Rein. */
export function langesWartenVon(f: { wachen: readonly number[]; helferNimmtAn: boolean; prompt: { at?: number | null; angebot?: boolean } | null | undefined;
  vorAngebot: number | null | undefined; zwischenZeile: boolean; nachtruhe: () => boolean; ungelesen?: boolean }): LangesWarten | null {
  const { promptAt } = wachePrompt(f.prompt, f.vorAngebot, f.zwischenZeile);
  if (f.wachen.length && (f.ungelesen ? !f.helferNimmtAn : maschineAus({ wachen: f.wachen, helferNimmtAn: f.helferNimmtAn, promptAt }))) return "maschine-aus";
  return f.nachtruhe() ? "nachtruhe" : null;
}
/** Das Angebot an der Pause, das getippt wird: das im ersten Gang geplante (`geplant`) nur, wenn der frisch gelesene Stand des Gesprächs
 *  dieselbe Zeile ergibt (`frisch`, pauseOfferLine mit langesWartenVon aus dem frischen Stand). Sonst in diesem Takt keins: ein Angebot,
 *  das nur ein überholter Prompt trug, kommt nicht (Mängel 460), und eins mit anderem Grund plant der nächste Takt neu. Rein. */
export const frischesPauseAngebot = (geplant: string, frisch: string | null): string | null => frisch === geplant ? frisch : null;
// eine Nachfolge lohnt beim langen Warten erst, wenn sie ein Drittel des Kontexts spart; 1,5 wie der Vorgabewert über dem p90 der Starts
export const LANG_START_FAKTOR = 1.5;
/** Die gesenkte Marke in Tokens: die Einstellung (0 = nie gesenkt), aber nie unter LANG_START_FAKTOR × dem gemessenen Start (null: nicht
 *  gemessen, dann gilt die Einstellung allein). Rein. */
export function langMarke(langTokens: number, startTokens: number | null | undefined): number {
  if (langTokens <= 0) return 0;
  return startTokens && startTokens > 0 ? Math.max(langTokens, Math.ceil(LANG_START_FAKTOR * startTokens)) : langTokens;
}
// EINMAL JE LINIE UND GRUND (Strang AG): „Fleet offers this once“ galt je Gespräch, und der Nachfolger erbt die Wache, die das Warten lang
// macht; jeder neue Sitz bekam dasselbe Angebot wieder. Fleet merkt sich je Slot, wem es das Angebot des langen Wartens gab und warum
// (server.ts#langBuch); eine Nachfolge auf derselben Linie bekommt es für diesen Grund nicht noch einmal, solange er anhält. Die normale Marke
// gilt für sie weiter. Endet der Grund (das Warten ist kein langes mehr oder ein anderes), verfällt der Eintrag.
// `zuletzt`: die jüngste Besetzung, die den Grund erbte (eine Linie ohne Linien-Id, etwa ein Program-MAIN, erkennt ihre nächste daran)
export interface LangAngebot { warum: LangesWarten; openedAt: number; lineageId: string | null; zuletzt?: number }
/** Was der Eintrag für die Besetzung `jetzt` heisst, während `lang` das Warten lang macht: `geerbt` ist der Grund, für den ihre Linie schon
 *  übergab (oder null), `eintrag` was im Buch bleibt (null: es verfällt). `vonOpenedAt`: die Vorgängerin, die ihr den Linien-Record schrieb. Rein. */
export function langBuchStand(e: LangAngebot | null, jetzt: { openedAt: number; lineageId: string | null; vonOpenedAt: number | null },
  lang: LangesWarten | null): { geerbt: LangesWarten | null; eintrag: LangAngebot | null } {
  if (!e || lang !== e.warum) return { geerbt: null, eintrag: null };
  if (jetzt.openedAt === e.openedAt) return { geerbt: null, eintrag: e };
  const nachfolgerin = jetzt.openedAt > e.openedAt
    && ((e.lineageId !== null && jetzt.lineageId === e.lineageId) || jetzt.vonOpenedAt === e.openedAt
      || (e.zuletzt !== undefined && (jetzt.openedAt === e.zuletzt || jetzt.vonOpenedAt === e.zuletzt)));
  if (!nachfolgerin) return { geerbt: null, eintrag: null };
  const lineageId = jetzt.lineageId ?? e.lineageId;
  const zuletzt = Math.max(e.zuletzt ?? 0, jetzt.openedAt);
  return { geerbt: e.warum, eintrag: lineageId === e.lineageId && zuletzt === e.zuletzt ? e : { ...e, lineageId, zuletzt } };
}
/** Die Nachtruhe (Owners lokale Stunden, server.ts#quietHours) läuft um `now`, oder sie beginnt innerhalb von `cacheMs` danach: ein Cache, der
 *  jetzt geschrieben wurde, würde erst in ihr kalt. Ohne Nachtruhe nie. Rein (lokale Zeit wie server.ts#inQuietHours). */
export function nachtruheNaht(now: number, quiet: { start: number; end: number } | null, cacheMs: number): boolean {
  if (!quiet) return false;
  const h = new Date(now).getHours();
  if (quiet.start < quiet.end ? h >= quiet.start && h < quiet.end : h >= quiet.start || h < quiet.end) return true;
  const beginn = new Date(now);
  beginn.setHours(quiet.start, 0, 0, 0);
  if (beginn.getTime() <= now) beginn.setDate(beginn.getDate() + 1);
  return beginn.getTime() - now <= cacheMs;
}
// EIN NEIN ZÄHLT (Orchestratorin 6ab23c74: „a seat that declines the offer in its answer is not handed over by Fleet for that occupant“; f83f85ff:
// „[Zitat entfernt]“). Das Angebot ist jede getippte Übergabe-Zeile Fleets, die
// server/succession.ts schreibt: der Hinweis an der Schwelle, die Zeile zwischen zwei Aufträgen (hinter dem Kopf einer Zustellung), das Angebot an
// der Pause und die ruhende Zeile. Jede nennt den einen Weg abzulehnen (ABLEHNEN): eine Zeile der Antwort, die mit ABLEHNUNG beginnt und einen Grund
// gibt (istAblehnung; server/live-state.ts#TailState.angebotAbgelehnt liest sie aus dem Gespräch). Ein „später“ oder ein Nein ohne diese Zeile
// lehnt nicht ab. Die Bremse an der Kappe (actDecision) bleibt, wie sie ist, und eine neue Besetzung bekommt ihr eigenes Angebot.
export const ABLEHNUNG = "No handover:";
// getippt: kein Anführungszeichen, kein Apostroph
export const ABLEHNEN = `If you decline, write one line in your answer that starts with ${ABLEHNUNG} and gives your reason. `
  + "Without that line Fleet may hand you over itself once you rest and nobody writes to you.";
/** Eine Antwort lehnt ab, wenn eine ihrer Zeilen mit ABLEHNUNG beginnt (Markdown davor zählt nicht) und danach ein Grund steht. Rein. */
export const istAblehnung = (text: string): boolean =>
  text.split("\n").some((z) => { const r = z.replace(/^[\s>*_`#-]+/, ""); return r.startsWith(ABLEHNUNG) && /[\p{L}\p{N}]/u.test(r.slice(ABLEHNUNG.length)); });
export const UEBERGABE_ANGEBOT_ANFAENGE = ["[fleet] Your context is at ", "[fleet] You have just answered the person"] as const;
const ZUSTELL_KOPF = "[fleet-delivery · ";
export function istUebergabeAngebot(text: string): boolean {
  let t = text.trimStart();
  if (t.startsWith(ZUSTELL_KOPF)) { const ende = t.indexOf("] "); t = ende < 0 ? "" : t.slice(ende + 2).trimStart(); }
  return UEBERGABE_ANGEBOT_ANFAENGE.some((a) => t.startsWith(a));
}
export interface RuheFacts { threshold: Threshold; choice: ThresholdChoice; ownChoice: ThresholdChoice | null; off: ThresholdOff | null;
  fleetMarkPct: number; fillPct: number; usedTokens: number; keepCache: boolean;
  // when the one offer of this conversation arrived (the hint ledger), or null: none came; `betweenGiven`: it got the between-orders line,
  // which is that one offer too (its time is not kept, so the rest counts from the newest prompt alone)
  offeredAt: number | null; betweenGiven: boolean;
  // the newest real prompt of the conversation, whoever wrote it (server/live-state.ts, prompt.at); null: none read
  promptAt: number | null; resting: boolean; cache: CacheView; restSec: number; now: number;
  // what makes the wait long now (server.ts#langesWarten), or null; `langTokens`: the lowered mark's setting, in tokens;
  // `startTokens`: what a fresh start of this seat costs (server/start-zug.ts); `langGeerbt`: the reason its line already handed over for (langBuchStand)
  lang?: LangesWarten | null; langTokens?: number; startTokens?: number | null; langGeerbt?: LangesWarten | null;
  // the seat declined the offer with the line it names: its no (server/live-state.ts#TailState.angebotAbgelehnt)
  abgelehnt?: boolean }
export type RuheReason = "off" | "lane" | "keep-cache" | "own-choice" | "below-mark" | "no-offer" | "declined" | "working" | "warm" | "recent" | "due";
export function ruheNachfolge(f: RuheFacts): { act: boolean; reason: RuheReason } {
  const no = (reason: RuheReason) => ({ act: false, reason });
  if (f.restSec <= 0) return no("off");
  if (f.threshold.kind === "lane") return no("lane");
  if (f.keepCache) return no("keep-cache");
  if (f.ownChoice !== null) return no("own-choice");
  const mark = pauseMarkPct(f.threshold, f.choice, f.off, f.fleetMarkPct);
  if (mark === null || !(ueberMarke(mark, f.fillPct, f.usedTokens) || langUeber(f) !== null)) return no("below-mark");
  if (f.offeredAt === null && !f.betweenGiven) return no("no-offer");
  if (f.abgelehnt) return no("declined");
  if (!f.resting) return no("working");
  if (!(f.cache.state === "kalt" || cacheCooling(f.cache, f.now))) return no("warm");
  const since = Math.max(f.offeredAt ?? 0, f.promptAt ?? 0);
  if (f.promptAt === null || f.now - since < f.restSec * 1000) return no("recent");
  return { act: true, reason: "due" };
}
const ueberMarke = (mark: number, fillPct: number, usedTokens: number): boolean => fillPct >= mark && usedTokens >= ZWISCHEN_AUFTRAEGEN_MIN_TOKENS;
type LangFakten = { usedTokens: number; lang?: LangesWarten | null; langTokens?: number; startTokens?: number | null; langGeerbt?: LangesWarten | null };
// the long wait lowers the mark here: its reason and the mark in tokens, or null (no long wait, its line already handed over for it, under the mark)
function langUeber(f: LangFakten): { warum: LangesWarten; mark: number } | null {
  if (!f.lang || f.langTokens === undefined || f.langGeerbt === f.lang) return null;
  const mark = langMarke(f.langTokens, f.startTokens);
  return mark > 0 && f.usedTokens >= mark ? { warum: f.lang, mark } : null;
}
export type PauseOfferFacts = { fillPct: number | null; usedTokens: number | null; threshold: Threshold; choice: ThresholdChoice;
  off: ThresholdOff | null; lang?: LangesWarten | null; langTokens?: number; startTokens?: number | null; langGeerbt?: LangesWarten | null };
/** Das Angebot an der Pause und, wenn das lange Warten es brachte, sein Grund (server.ts bucht ihn in langBuch). Rein. */
export function pauseOffer(f: PauseOfferFacts): { text: string; lang: LangesWarten | null } | null {
  const mark = pauseMarkPct(f.threshold, f.choice, f.off);
  if (mark === null || f.fillPct === null || f.usedTokens === null) return null;
  if (ueberMarke(mark, f.fillPct, f.usedTokens)) return { text: pauseOfferText(f.fillPct, mark, f.threshold.kind === "program-main"), lang: null };
  const lang = langUeber({ ...f, usedTokens: f.usedTokens });
  return lang ? { text: pauseOfferText(f.fillPct, mark, f.threshold.kind === "program-main", { warum: lang.warum, usedTokens: f.usedTokens, langTokens: lang.mark }),
    lang: lang.warum } : null;
}
export const pauseOfferLine = (f: PauseOfferFacts): string | null => pauseOffer(f)?.text ?? null;
const LANG_GRUND: Record<LangesWarten, string> = {
  "maschine-aus": "the machine your job or audit waits on is off",
  nachtruhe: "night rest begins before your cache would go cold",
};
// getippt: kein Anführungszeichen, kein Apostroph. Ein Program-MAIN übergibt ohne intent (sein Program-Record ist die Übergabe).
export function pauseOfferText(fillPct: number, markPct: number, programMain = false,
  lang: { warum: LangesWarten; usedTokens: number; langTokens: number } | null = null): string {
  const how = programMain
    ? "Your Program record is your handover: make your state durable there, then POST $FLEET_SELF_URL/api/self/succeed with "
      + "-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) and no body."
    : "First POST $FLEET_SELF_URL/api/self/handover with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) and the body field intent: "
      + "what is open, what comes next, and the ids of mail still to do. Then POST $FLEET_SELF_URL/api/self/succeed with the same header and no body.";
  const k = (n: number): string => `${Math.round(n / 1000)}k`;
  const lage = lang
    ? `[fleet] You have just answered the person, and what you wait on will take long: ${LANG_GRUND[lang.warum]}. Your context holds `
      + `${k(lang.usedTokens)} tokens (${fillPct} %), clearly more than a fresh start (mark ${k(lang.langTokens)}), and a cache that waits goes cold. `
    : `[fleet] You have just answered the person, and your context is at ${fillPct} %, at or above the mark of ${markPct} % for a handover `
      + "between two orders. ";
  return lage + "This pause is a good point to hand over: a fresh successor starts lighter and keeps your work. "
    + "If the person has written to you meanwhile, answer them first and hand over afterwards. "
    + `If something runs that lives only in this conversation, let it finish first. ${CORRECTED_IN_A_PACK} ${how} Fleet offers this once. ${ABLEHNEN}`;
}

// An own-setup seat has no Fleet threshold (basePct 0, off "setup"), so neither hintText nor restingHandoverLine fires.
// At rest after a complete non-person turn (mailbox order, opening goal, seat via owner door) from the between-orders
// mark (25 %, 100k), Fleet offers a handover once without setting a threshold or cutting into a working, interrupted
// or person-led turn (a complete answer to the person uses pauseOfferLine instead).
export function ownSetupOfferLine(f: { fillPct: number | null; usedTokens: number | null; threshold: Threshold; choice: ThresholdChoice;
  off: ThresholdOff | null; personOrder: boolean; working: boolean; answered: boolean }): string | null {
  if (f.off !== "setup" || f.threshold.basePct > 0) return null;
  const mark = pauseMarkPct(f.threshold, f.choice, f.off);
  if (mark === null || f.fillPct === null || f.usedTokens === null) return null;
  if (f.working || !f.answered || f.personOrder) return null;
  return ueberMarke(mark, f.fillPct, f.usedTokens) ? ownSetupOfferText(f.fillPct, mark) : null;
}
// Typed into the pane: no apostrophes, no double quotes, no line breaks.
export function ownSetupOfferText(fillPct: number, markPct: number): string {
  return `[fleet] Your context is at ${fillPct} %, at or above the between-orders mark of ${markPct} %. `
    + "Fleet sets no threshold for your own setup and does not hand over while you work, you choose the point: "
    + `hand over ${NATURAL_BREAK}. `
    + "If the person has written to you meanwhile, answer them first and hand over afterwards. "
    + `If something runs that lives only in this conversation, let it finish first. ${CORRECTED_IN_A_PACK} `
    + "First POST $FLEET_SELF_URL/api/self/handover with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) and the body field intent: "
    + "what is open, what comes next, and the ids of mail still to do. "
    + `Then POST $FLEET_SELF_URL/api/self/succeed with the same header and no body. Fleet offers this once. ${ABLEHNEN}`;
}

// RUHEND ÜBER DER MARKE, DER CACHE KÜHLT (W3 Auftrag 16, Punkt 5): Slot 1 wurde am 01.11. um 06:57 bei 349k Tokens im Ruhezustand
// von Claude Code kompaktiert, unter seiner Basis, wo der Übergabe-Takt bis dahin gar nicht hinsah. Dieselbe Erkennung wie über der
// Basis (cacheCooling, KURZ VOR KALT oben), nur ab der Marke zwischen zwei Aufträgen: der ruhende Sitz bekommt die Übergabe-Zeile, solange
// eine Übergabe noch den warmen Cache liest. Nur die Zeile, nie eine Handlung: Fleets Compact oder neue Session bleiben an der Basis.
// Nur auf Fleets eigener Basis eines Bauers (aufFleetsBauerBasis, W16-2): keine Lane, keine eigene Schwelle, nicht Compact, keine Rolle.
// DIE OBERE KANTE DES RUHE-BANDES bleibt, wo sie war (Owner 03.11.: ruhende Sitzungen bleiben, wie sie sind). Für einen Bauer und einen freien
// Sitz auf Fleets Tabelle reichte das Band bis zur Basis, die die Tabelle VOR dem 03.11. gab (40); seit die Tabelle 30 gibt, endete es bei 30.
// Ein Env-Wert, eine Orchestratorin, ein MAIN und eine Lane behalten ihre Basis als Kante, wie auf main.
export const RUHEND_OBEN_FLEET_PCT = 40;
export const ruhendOben = (t: Threshold): number =>
  (t.kind === "bau" || t.kind === "session") && t.from === "fleet" ? Math.max(t.basePct, RUHEND_OBEN_FLEET_PCT) : t.basePct;
export function restingHandoverLine(f: { fillPct: number; usedTokens: number; threshold: Threshold; cooling: boolean;
  choice: ThresholdChoice }): string | null {
  if (!aufFleetsBauerBasis(f.threshold, f.choice) || !f.cooling
    || f.fillPct < ZWISCHEN_AUFTRAEGEN_PCT || f.fillPct >= ruhendOben(f.threshold)
    || f.usedTokens < ZWISCHEN_AUFTRAEGEN_MIN_TOKENS) return null;
  return `[fleet] Your context is at ${f.fillPct} %, at or above the between-orders mark of ${ZWISCHEN_AUFTRAEGEN_PCT} %, `
    + "you are resting, and your cache goes cold in a few minutes. Rather than let this conversation be compacted while idle, "
    + "write your handover now (POST /api/self/handover) and call POST /api/self/succeed, so a fresh successor takes the next order. "
    + `${CORRECTED_IN_A_PACK} `
    + `Both doors take the header -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN), never the token itself in a command. ${ABLEHNEN}`;
}

// DIE CONTEXT-ZEILE DER ORCHESTRATORIN (S3c; Bauleitung 14.10.: „[Zitat entfernt]“ auf 45/50
// umschreiben). Ihre Rollenkarte nennt die Zeile der Tabelle, aus der sie kommt, statt einer zweiten Zahl:
// Hinweis an der Basis, Übergabe an der Obergrenze, solange der Cache warm ist. ASCII wie die übrige Karte.
export function orchestratorContextLine(t: Threshold): string {
  return `--- CONTEXT --- From ${t.basePct} % Fleet writes you a hint; up to ${t.capPct} % you keep working while your cache `
    + `is warm, and you choose the point of handover yourself. Your values are in GET /api/self -> context.`;
}
