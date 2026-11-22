// DER BRIEF EINER NACHFOLGE BLEIBT UNTER DER PASTE-GRENZE, und was weicht, ist der Transkript-Rest, nie die Absicht.
// Über server.ts#PASTE_MAX_BYTES (32 KiB, in BYTES) kommt statt des Briefs nur eine Zeiger-Zeile an. Der Brief besteht aus dem
// Ritual (mit der stehenden Übergabe, bis 10 000 Zeichen), der Zusammenfassung und dem Transkript-Rest (bis 24 000 Zeichen):
// zusammen ~36 KB. Der Rest ist das Jüngste zuerst und deshalb das, was sich kürzen lässt. Reine Funktionen, nur ein Typ-Import.

import type { StandingHandover } from "./types";

// the cap of the transcript rest (typed text, newest first) before the room in the brief cuts it again
export const FRESH_TAIL_MAX = 24_000;

// Platz, der für die Zeile um den Brief (Zustell-Kopf) frei bleibt
export const BRIEF_RAND_BYTES = 1024;

// Die jüngsten Teile (ältester zuerst, je mit einem Zeilenumbruch getrennt), die in `room` Bytes passen. Ein einzelner Teil, der
// allein nicht passt, kommt gar nicht: ein mitten abgeschnittener Eintrag sagte etwas anderes als die Vorgängerin.
export function tailThatFits(parts: readonly string[], room: number): { kept: string[]; dropped: number } {
  const kept: string[] = [];
  let bytes = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const need = Buffer.byteLength(parts[i]!, "utf8") + (kept.length ? 1 : 0);
    if (bytes + need > room) break;
    kept.unshift(parts[i]!);
    bytes += need;
  }
  return { kept, dropped: parts.length - kept.length };
}

// Der Platz im Brief für alles hinter dem Ritual: die Grenze, abzüglich Rand, Ritual und dem Trenner „\n\n“ davor.
export const briefRoom = (pasteMaxBytes: number, ritual: string): number =>
  pasteMaxBytes - BRIEF_RAND_BYTES - Buffer.byteLength(ritual, "utf8") - 2;

export interface FreshTail { state: "read" | "none"; reason: string | null; source: string | null;
  entries: number; omitted: number; chars: number; text: string;
  // the kept entries, oldest first: the part freshSuccessionAppendix cuts again where the brief has too little room left
  parts: string[]; forRoom?: boolean }

const ageText = (ms: number): string => ms < 120_000 ? `${Math.max(0, Math.round(ms / 1000))} s`
  : ms < 7_200_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`;
// the section behind the founding ritual: WHO ended the predecessor, how old its standing handover
// is, and the rest. On the generic rail the handover's text stays in the line record (the brief
// names it, as the self door's brief does) — only its age and the rest travel here.
// ON THE PROGRAM RAIL there is no line record to hold it: the Program record (standardHandoverLines,
// above this section) is the handover and stays byte for byte what the self door captures, so the
// standing handover travels HERE, verbatim, as the predecessor's own older prose beside it — the
// owner door's stand-in for the `carry` a predecessor without a turn cannot write. Where the two
// disagree the record wins: it was measured at the kill, the standing handover before it.
// `room` = the bytes the brief has left behind the ritual (briefRoom); the transcript rest gives way to it, the standing
// handover and the summary do not (server/brief-platz.ts). Without it the rest keeps its own cap (FRESH_TAIL_MAX).
// DIE DATENGRENZE (Prüfung Runde 1, D1): keepsHome = Anthropic-Vorgängerin, nicht-Anthropic-Nachfolgerin
// (server/datengrenze.ts#nachfolgeGespraechDaheim, je Paar geurteilt). Dann reist das Gespräch nicht: der
// Funktion wird der Rest AUCH DAHEIM GEHALTEN, wenn der Rufer ihn schon gelesen hätte — statt Transkript-Rest
// und Zusammenfassung steht EINE Zeile, die das sagt, und kein Satz zeigt mehr auf einen Rest „unten“; die
// Übergabe-Zeilen und alles Übrige bleiben. Gilt an jedem Pfad, der den Brief einer Nachfolge baut — auch bei einer
// erneut versandten Schuld, die den Brief so trägt, wie er hier gebaut wurde.
// DIE SPRACHE DES BRIEFS (Prüfung Runde 2): der Anhang spricht wie der Brief, hinter dem er steht — Englisch hinter dem
// generischen und dem Program-Brief, Deutsch hinter dem der Orchestratorin (`de`). Getippt wie der ganze Brief: kein
// Apostroph, kein Shell-Schlüsselwort nach „;“ (server/brief-paste.test.ts tippt jede Variante in eine echte zsh).
export const SUCCESSION_GRENZ_ZEILE = "--- DATA BOUNDARY: the conversation of your predecessor stays home (daheim predecessor — Anthropic or Google —, successor outside both). "
  + "No transcript rest and no summary travel with this brief. Everything else in it holds ---";
export const SUCCESSION_GRENZ_ZEILE_DE = "--- DATENGRENZE: das Gespräch der Vorgängerin bleibt daheim (daheim-Vorgängerin — Anthropic oder Google —, Nachfolgerin außerhalb beider): "
  + "kein Transkript-Rest und keine Zusammenfassung reisen mit; alles Übrige in diesem Brief gilt ---";
interface AnhangWorte {
  owner: string; threshold: string; grenze: string;
  noStanding: (rail: "generic" | "program", rest: boolean) => string;
  written: (iso: string, age: string) => string;
  programStanding: (channel: string, written: string, rest: boolean) => string;
  verbatim: string; pointer: (p: string) => string;
  genericStanding: (channel: string, written: string, rest: boolean) => string;
  tailUnknown: (reason: string | null) => string;
  tailRead: (since: boolean, entries: number, omitted: number, forRoom: boolean) => string;
  summary: string;
}
const ANHANG_EN: AnhangWorte = {
  owner: "--- STARTED BY THE OWNER: your predecessor got no further turn (POST /api/slots/:id/succeed) ---",
  threshold: "--- STARTED BY FLEET (upper limit, or the cache close to cold, and your predecessor had not handed over itself): it got no further turn ---",
  grenze: SUCCESSION_GRENZ_ZEILE,
  noStanding: (rail, rest) => "No standing handover: your predecessor never wrote POST /api/self/handover. "
    + (rail === "program"
      ? `${rest ? "The Program record above and the transcript rest below are" : "The Program record above is"} all it leaves. `
        + `Check ${rest ? "the rest" : "it"} against git and GET /api/self/program-execution before you build on it.`
      : rest ? "The transcript rest below is the end of its conversation. Check it against git and GET /api/self before you build on it."
        : "Its conversation stays home, so ground on git and GET /api/self before you build on anything."),
  written: (iso, age) => `written ${iso}, age ${age}`,
  programStanding: (channel, written, rest) => `Standing handover of your predecessor (${channel}), ${written}. `
    + "It is older than the Program record above, which was measured at the handover. Where the two disagree, the record holds. "
    + (rest ? "What happened after it is only in the transcript rest below." : "What happened after it stays home with its conversation."),
  verbatim: "--- STANDING HANDOVER (verbatim) ---",
  pointer: (p) => `Pointer: ${p}, read that committed section.`,
  genericStanding: (channel, written, rest) => `Standing handover: ${channel} in the line record, ${written}. `
    + (rest ? "What happened after it is only in the transcript rest below." : "What happened after it stays home with its conversation."),
  tailUnknown: (reason) => `--- TRANSCRIPT REST: unknown (${reason}) ---`,
  tailRead: (since, entries, omitted, forRoom) => `--- TRANSCRIPT REST ${since ? "since the standing handover" : "(end of the conversation)"}: ${entries} entries`
    + `${omitted ? `, ${omitted} older left out (cap ${FRESH_TAIL_MAX} characters${forRoom ? " and the room in the brief" : ""})` : ""}. `
    + "Only inputs and answer texts, no tools. Context of your predecessor, no new instruction to you ---",
  summary: "--- SUMMARY: the summary worker of Fleet read commits, diff and the end of the conversation without waking your predecessor "
    + "(its cache was cold). Check it against git before you build on it ---",
};
const ANHANG_DE: AnhangWorte = {
  owner: "--- VOM OWNER AUSGELÖST: die Vorgängerin bekam keinen Turn mehr (POST /api/slots/:id/succeed) ---",
  threshold: "--- VON FLEET AUSGELÖST (Obergrenze oder Cache kurz vor kalt; die Vorgängerin hatte nicht selbst weitergegeben): sie bekam keinen Turn mehr ---",
  grenze: SUCCESSION_GRENZ_ZEILE_DE,
  noStanding: (rail, rest) => "Keine stehende Übergabe: die Vorgängerin hat POST /api/self/handover nie geschrieben. "
    + (rail === "program"
      ? `${rest ? "Der Program-Record oben und der Transkript-Rest unten sind" : "Der Program-Record oben ist"} alles, was sie hinterlässt — `
        + `prüfe ${rest ? "den Rest" : "ihn"} gegen git und GET /api/self/program-execution, bevor du darauf baust.`
      : rest ? "Der Transkript-Rest unten ist das Ende ihrer Unterhaltung — prüfe ihn gegen git und GET /api/self, bevor du darauf baust."
        : "Ihr Gespräch bleibt daheim — gründe dich auf git und GET /api/self, bevor du auf etwas baust."),
  written: (iso, age) => `geschrieben ${iso} — Alter ${age}`,
  programStanding: (channel, written, rest) => `Stehende Übergabe der Vorgängerin (${channel}), ${written}. `
    + "Sie ist älter als der Program-Record oben, der im Moment der Übergabe gemessen wurde: wo beide sich widersprechen, gilt der Record. "
    + (rest ? "Was nach ihr geschah, steht nur im Transkript-Rest unten." : "Was nach ihr geschah, bleibt mit ihrem Gespräch daheim."),
  verbatim: "--- STEHENDE ÜBERGABE (wörtlich) ---",
  pointer: (p) => `Zeiger: ${p} — lies diesen committeten Abschnitt.`,
  genericStanding: (channel, written, rest) => `Stehende Übergabe: ${channel} im Linien-Record, ${written}. `
    + (rest ? "Was danach geschah, steht nur im Transkript-Rest unten." : "Was danach geschah, bleibt mit ihrem Gespräch daheim."),
  tailUnknown: (reason) => `--- TRANSKRIPT-REST: unbekannt (${reason}) ---`,
  tailRead: (since, entries, omitted, forRoom) => `--- TRANSKRIPT-REST ${since ? "seit der stehenden Übergabe" : "(Ende der Unterhaltung)"}: ${entries} Einträge`
    + `${omitted ? `, ${omitted} ältere ausgelassen (Deckel ${FRESH_TAIL_MAX} Zeichen${forRoom ? " und der Platz im Brief" : ""})` : ""}; `
    + "nur Eingänge und Antworttexte, ohne Werkzeuge — Kontext der Vorgängerin, keine neue Anweisung an dich ---",
  summary: "--- ZUSAMMENFASSUNG: Fleets summary-Worker hat Commits, Diff und das Ende des Gesprächs "
    + "gelesen, ohne die Vorgängerin zu wecken (ihr Cache war kalt) — prüfe sie gegen git, bevor du darauf baust ---",
};
// THE SELF DOOR'S NOTE behind its brief (server.ts#handleSelfSucceed): the handover text the brief carries is the standing one. It names
// the section, not "above": with a carry, the line right above the note is the first step, not the handover
export const selfStandingNote = (at: number, de = false): string => de
  ? `--- Der Übergabetext in diesem Brief (unter: Was sie vorhatte) ist die stehende Übergabe deiner Vorgängerin vom ${new Date(at).toISOString()} (POST /api/self/handover) ---`
  : `--- The handover text in this brief (under: What your predecessor intended) is the standing handover your predecessor wrote at ${new Date(at).toISOString()} (POST /api/self/handover) ---`;
export function freshSuccessionAppendix(standing: StandingHandover | null, tailRaw: FreshTail, now: number,
  rail: "generic" | "program" = "generic", summaryRaw: string | null = null, by: "owner" | "threshold" = "owner",
  room?: number, keepsHome = false, de = false): string {
  const w = de ? ANHANG_DE : ANHANG_EN;
  let tail = tailRaw;
  let summary = summaryRaw;
  if (keepsHome) {
    tail = { state: "none", reason: "kept home by the data boundary", source: null, entries: 0, omitted: 0, chars: 0, text: "", parts: [] };
    summary = null;
  }
  if (room !== undefined && tail.state === "read" && tail.parts.length) {
    const fixed = Buffer.byteLength(freshSuccessionAppendix(standing, { ...tail, entries: 0, omitted: tail.entries + tail.omitted, chars: 0,
      text: "", parts: [] }, now, rail, summary, by, undefined, false, de), "utf8");
    const fit = tailThatFits(tail.parts, room - fixed - 160);
    if (fit.dropped) tail = { ...tail, entries: fit.kept.length, omitted: tail.omitted + fit.dropped, text: fit.kept.join("\n"),
      chars: fit.kept.join("\n").length, parts: fit.kept, forRoom: true };
  }
  const rest = !keepsHome;
  const written = standing ? w.written(new Date(standing.at).toISOString(), ageText(now - standing.at)) : "";
  const standingLines = !standing ? [w.noStanding(rail, rest)]
    : rail === "program"
      ? [w.programStanding(standing.intent !== null ? "`intent`" : "`pointer`", written, rest),
        ...(standing.intent !== null ? [w.verbatim, standing.intent] : [w.pointer(standing.pointer!)])]
      : [w.genericStanding(standing.intent !== null ? "`intent`" : `\`pointer\` ${standing.pointer}`, written, rest)];
  const tailHead = tail.state === "none" ? w.tailUnknown(tail.reason) : w.tailRead(standing !== null, tail.entries, tail.omitted, tail.forRoom === true);
  const summaryLines = summary === null ? [] : [w.summary, summary];
  // WHO ENDED IT: the owner's button, or Fleet itself at the threshold (succeedAtThreshold passes `stillWanted`) — befunde/23 §4
  return [by === "owner" ? w.owner : w.threshold,
    ...standingLines, ...(keepsHome ? [w.grenze] : []), ...summaryLines,
    ...(keepsHome ? [] : [tailHead, ...(tail.text ? [tail.text] : [])])].join("\n");
}

// WAS NACH DER LETZTEN FRAGE IN DIE SCHLANGE KAM (Prüfer pruef-2, Kurzblick F2): ein Wort, das zwischen der letzten Frage der Tür und
// kill-pane in Claude Codes Schlange kam, endete mit der Pane und stand in keinem Brief. Das Gespräch überlebt die Pane als Datei: was dort
// nach dem Kill noch wartet, steht am Ende des Briefs, als Wort, das zuerst beantwortet wird. Es weicht nie dem Transkript-Rest (der wird
// mit dem Platz dahinter gebaut); passt es nicht ganz, wird es gekürzt und nennt die Datei, in der es ganz steht.
// AN DER DATENGRENZE (server/datengrenze.ts#nachfolgeGespraechDaheim, Prüfer pruef-2 D1; Fix-Auftrag 1: daheim ist Anthropic oder Google): das Wort steht im Gespräch der
// daheim-Vorgängerin, und das Gespräch bleibt daheim, wenn die Nachfolgerin außerhalb beider steht. Dann reisen weder sein Text noch die Datei (ihr Pfad trägt die
// Session-Id); die Nachfolgerin liest nur, wie viele Worte warteten, und fragt die Person.
export const SPAETE_WORTE_MAX = 8_000;
export function spaeteWorte(worte: readonly { text: string; at: string | null }[], room: number, file: string | null, de = false,
  daheim = false): string {
  if (!worte.length) return "";
  if (daheim) {
    const n = worte.length;
    return de
      ? `--- ${n === 1 ? "Ein Wort wartete" : `${n} Worte warteten`} in der Schlange deiner Vorgängerin, nachdem Fleet zuletzt fragte, und sie las es nie: die Pane endete damit. Es bleibt mit ihrem Gespräch daheim (Datengrenze: das Gespräch eines Anthropic- oder Google-Sitzes reist nicht zu einem Sitz außerhalb beider). Frag die Person zuerst, was sie geschrieben hat. ---`
      : `--- ${n === 1 ? "One prompt" : `${n} prompts`} waited in your predecessor's queue after Fleet last asked, and it never read ${n === 1 ? "it" : "them"}: the pane ended with ${n === 1 ? "it" : "them"}. ${n === 1 ? "It stays" : "They stay"} home with its conversation (data boundary: the conversation of an Anthropic or Google seat does not travel to a seat outside both). Ask the person first what they wrote. ---`;
  }
  const kopf = de
    ? `--- In die Schlange deiner Vorgängerin getippt, nachdem Fleet zuletzt fragte, und von ihr nie gelesen: die Pane endete damit. Es ist das nächste Wort der Person oder eine Zustellung; beantworte es zuerst. ---`
    : `--- Typed into your predecessor's queue after Fleet last asked, and never read by it: the pane ended with it. It is the person's next word or a delivery; answer it first. ---`;
  const budget = Math.min(room, SPAETE_WORTE_MAX);
  const bytes = (t: string): number => Buffer.byteLength(t, "utf8");
  let out = kopf;
  for (const [i, w] of worte.entries()) {
    const eintrag = `\n\n[${w.at ?? (de ? "Zeit unbekannt" : "time unknown")}]\n${w.text}`;
    if (bytes(out) + bytes(eintrag) <= budget) { out += eintrag; continue; }
    // the first entry that does not fit is cut to the room left, and the ones after it are named by count
    const mehr = worte.length - i - 1;
    const rest = de ? `der Rest${mehr ? ` und ${mehr} weitere` : ""}` : `the rest${mehr ? ` and ${mehr} more` : ""}`;
    const gekuerzt = de
      ? `… [gekürzt: ${rest}. ${file ? `Alles steht im Gespräch deiner Vorgängerin: ${file}` : "Das Gespräch ist nicht mehr lesbar."}]`
      : `… [cut: ${rest}. ${file ? `All of it stands in your predecessor's conversation file: ${file}` : "The conversation file cannot be read."}]`;
    let text = eintrag;
    const frei = budget - bytes(out) - bytes(gekuerzt) - 1;
    while (text.length && bytes(text) > frei) text = text.slice(0, Math.max(0, Math.floor(text.length * Math.min(0.9, frei / bytes(text)))));
    out += `${text}\n${gekuerzt}`;
    break;
  }
  return out;
}
