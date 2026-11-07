// DIE DATENGRENZE AM TEXT (Owner 29.10.: „[Zitat entfernt]“).
// Claude-Sitze (Anthropic) und pi-Sitze mit GLM oder DeepSeek arbeiten nebeneinander, Codex-Sitze sind ebenfalls nicht
// Anthropic; persönliche oder Firmen-Daten dürfen nie bei einem Nicht-Anthropic-Modell ankommen. Es gibt darum keine Sperre
// zwischen Sitz-Paaren, sondern eine Grenze am TEXT: was als persönlich markiert ist, geht an keiner Tür an einen Sitz, der
// nicht Anthropic ist. Unmarkiertes fließt wie vorher.
//
// DIE MARKE STEHT AM WISSEN SELBST (`personal: true` am Pack, am Konzept, an der Richtung, an der Notiz; server/setup-datei.ts, src/sitz.ts)
// und reist in fleet-setup/1 mit: die Datei trägt sie weiter, den Text nie. Eine Nachricht trägt sie zusätzlich (Body-Feld `personal`).
//
// DIE TÜREN, DIE EINEM SITZ TEXT ZUSTELLEN — jede prüft `istAnthropic`; rechts der Test in server/datengrenze.test.ts, der sie hält:
//   1. Start und Fassung, Packs       server.ts#seatStartFor → wissenFuerSitz; die Fassung nennt jeden weggelassenen Pack als Zeile
//                                     „− pack <id>: personal, not delivered to <harness>/<model>“
//                                       „der eigene persönliche Pack fehlt im Start des pi-Sitzes …“ · „… working-with-the-owner …“
//   2. Skills                         server/sitz-wissen.ts#seatSkillFiles über dasselbe wissenFuerSitz
//                                       „Skills: ein persönlicher Pack wird keine Skill-Datei …“
//   3. Steine der Vorgängerin         Slot.selbst.jetzt.packs, als `dazu` durch seatStartFor (server/selbst-einrichten.ts)
//                                       „Steine der Vorgängerin: …“
//   4. Start und Fassung, Konzepte    server/setup-datei.ts#steineFuerAgentWahl (ohnePersoenliches) über server.ts#agentSteineFuer
//                                       „Start, Konzepte: …“
//   5. Richtung                       trägt nur den leeren Platz (setup-datei.ts#RICHTUNG_PLATZ), nie Text: src/sitz.ts#sitzZumTeilen
//                                       „Richtung: sie reist nur als leerer Platz …“
//   6. setup-datei-Import             ein mitgereister persönlicher Platz (server/sitz-reise.ts#sitzWissen) trägt die Marke in den Start
//                                       „setup-datei-Import: …“ (der Export macht aus der Marke einen leeren Platz: setup-datei.test.ts)
//   7. Postfach, Senden               server.ts#sendMessageFor: 409 vor dem Schreiben
//                                       „… an einen pi-Sitz 409 und nirgends im Postfach …“
//   8. Postfach, Ausliefern           server.ts#messageInboundFor: Tick (tickPostfachZustellung), GET, Quittung
//                                       „der Wechsel des Platzes nach dem Senden …“
//   9. Kanten-Ansicht                 server.ts#kantenTuer, `view`: der Text einer Nachricht fehlt für einen solchen Sitz
//                                       im ersten Postfach-Test, letzte Zeilen („die Orchestratorin liest an der Kante mit“)
//  10. Branch-Packs-Erbe              server.ts#openBoardBranch → seatStartFor des Kindes
//                                       „das Kind einer pi-Öffnerin erbt den persönlichen Pack nicht …“
//  11. Ausleihe eines Packs           server.ts#contextBorrowRoute (GET /api/self/context/<id>): 409, refusal personal-text
//                                       „Ausleihe: ein pi-Sitz leiht einen persönlichen Pack nicht aus …“
//  12. Fernpost                       server.ts#sendMessageFor, Zweig `to.kind === "remote"`: 409 vor dem Versand an die Tür des
//                                     Nachbarn (server/nachbar-tuer.ts#sendeAnNachbar), refusal personal-text; Regel: fernpostAbgelehnt
//                                       „Fernpost: ein markierter Text verlässt diese Fleet nicht …“
//  13. Plan-Packs einer Lane oder MAIN (server/session-agents.ts#renderSessionAgents)   OFFEN: trägt die Marke nicht
//                                       test.todo „Plan-Packs einer Lane oder MAIN: …“
//  14. Nachfolge-Brief                server.ts#nachfolgeSteineFuer: die Steine der Vorgängerin stehen im Brief eines Harness ohne Fleets
//                                     Systemprompt als Text; ein persönlicher Pack dort als Zeile „− pack <id>: personal, …“
//                                       server/datengrenze-nachfolge.test.ts
//  15. Korrekturen des Owners         GET /api/self/konzepte/k-owner-korrekturen/leseansicht: UNMARKIERT GEWOLLT — die Korrekturen des
//                                     Owners gelten jedem Sitz (Entscheid der Leitung 29.10.); keine Marke, kein Code, kein Test
//  16. Übersicht für Agenten          GET /api/self/overview (server/lagebild.ts): TRÄGT KEINEN TEXT — keine Nachricht, kein Pane, kein
//                                     Transkript, kein Pack, keine Übergabe; Post als Zahl, die Rückfrage als „da, seit“. Namen, Zweck-Titel
//                                     und Branch-Namen: ohne das Recht overview.fleet nur der eigenen Linie, wie die Konstellationstür sie
//                                     demselben Aufrufer gibt; mit ihm (die Orchestratorin über ihr Bundel, sonst nur ein Sitz, dem der Owner
//                                     es über seine Tür gibt — nie ein Kind, nie eine gebildete Rolle, W3 Auftrag 14) jedes Sitzes außer den
//                                     eigenen des Owners, die außerhalb der Linie nur Platz und Zustand zeigen (lagebild.ts#OWNER_SITZ_FELDER).
//                                     Kein istAnthropic: Labels und Zweck-Titel tragen keine Marke, markierter Text geht nie mit, und wer
//                                     die ganze Flotte sieht, wählt der Owner je Sitz
//                                       server/lagebild-tuer.test.ts „[Zitat entfernt]“
//  17. Subagenten eines Sitzes        server.ts#seatStartFor → server/unteragenten.ts#unteragentAusStein: Agent-Dateien bekommt nur Claude Code,
//                                     ein Sitz, der nicht Anthropic ist, keinen persönlichen Pack in einer Rolle (Zeile „− pack … in subagent …“)
//                                       server/unteragenten-tuer.test.ts „ein pi-Sitz bekommt keine Agent-Datei …“, server/unteragenten.test.ts
// Nicht zugestellt wird an einen Sitz ohne diese Türen nichts: Notizbuch und Auto-Memory liest nur Claude Code (notizbuchFuerStart).
//
// Reine Antworten, sonst nichts: ob ein Sitz Anthropic ist, was die Ablehnung und die Fassungszeile sagen, und das Wissen, wie seine
// Grenze es lässt.
import { MODEL_ALIASES, MODEL_REGISTER, modelEntry } from "../model-register";
import type { SeatKnowledge } from "./sitz-wissen";

// Anthropic ist nur, was Fleets Claude-Harness mit einem Claude-Modell fährt: kein Harness-Name (leer = Claude Code) oder
// "claude", und ein Modell, das leer ist (dann gilt Claude Codes Voreinstellung), im Register unter "claude" steht oder dessen Alias
// auf ein solches zeigt. Alles andere zählt als NICHT Anthropic, auch ein Harness oder Modell, das wir nicht kennen:
// im Zweifel bleibt der Text daheim.
export function istAnthropic(harness: string | null | undefined, model: string | null | undefined): boolean {
  if (harness !== null && harness !== undefined && harness !== "" && harness !== "claude") return false;
  if (model === null || model === undefined || model === "") return true;
  const id = MODEL_ALIASES[model.trim().toLowerCase()] ?? model;
  return modelEntry("claude", id) !== undefined;
}

// DIE SENDERSEITE DER NACHFOLGE (Prüfung Runde 1, D2): für das GESPRÄCH einer VORGÄNGERIN gilt die umgekehrte
// Vorsicht. Der Empfänger-Test oben bleibt streng — was wir nicht kennen, ist kein Anthropic, der Text bleibt
// daheim. Auf der Senderseite zählt eine Vorgängerin als Anthropic, wenn ihr Harness Claude Code ist (oder
// unbekannt oder null — auch ein Harness-Name, den wir nie gehört haben), EGAL was der Modell-String sagt
// ("opus[1m]", "default", datierte oder prefix-Ids, Namen, die das Register nie gehört hat). Nur eine
// Vorgängerin auf einem Harness eines bekannt anderen Anbieters (pi, codex …) zählt als nicht-Anthropic, ihr
// Gespräch darf dann an eine nicht-Anthropic-Nachfolgerin weitergereicht werden.
const REGISTER_HARNESSES: ReadonlySet<string> = new Set(MODEL_REGISTER.map((e) => e.harness));
export function vorgaengerinAnthropic(harness: string | null | undefined): boolean {
  return harness === null || harness === undefined || harness === "" || harness === "claude" || !REGISTER_HARNESSES.has(harness);
}

/** Das Gespräch der Nachfolge je PAAR (Prüfung Runde 1, D1): eine Anthropic-Vorgängerin an eine
 *  nicht-Anthropic-Nachfolgerin — das Gespräch (Transkript-Rest, Zusammenfassung) bleibt daheim. Rein. */
export function nachfolgeGespraechDaheim(predHarness: string | null | undefined,
  succHarness: string | null | undefined, succModel: string | null | undefined): boolean {
  return vorgaengerinAnthropic(predHarness) && !istAnthropic(succHarness, succModel);
}

const sitzName = (harness: string | null | undefined, model: string | null | undefined): string => `${harness || "claude"}/${model || "default"}`;

/** Der Satz der Abweisung (409): welcher Stein (Pack, Konzept, Nachricht), die Marke, und Harness und Modell des Sitzes. */
export const persoenlichAbgelehnt = (stein: string, harness: string | null | undefined, model: string | null | undefined): string =>
  `personal ${stein} is not delivered to a non-Anthropic seat: ${sitzName(harness, model)}`;

/** Die Zeile der Fassung für einen Stein, der im Start fehlt: nicht still weg, sondern mit Grund. */
export const weggelassenZeile = (stein: string, harness: string | null | undefined, model: string | null | undefined): string =>
  `− ${stein}: personal, not delivered to ${sitzName(harness, model)}`;

/** Das Wissen eines Sitzes, wie es seine Grenze lässt: für einen Sitz, der nicht Anthropic ist, ohne jeden Pack mit der Marke.
 *  Rein. */
export function wissenFuerSitz(k: SeatKnowledge, harness: string | null | undefined, model: string | null | undefined): SeatKnowledge {
  return istAnthropic(harness, model) ? k : { ...k, packs: k.packs.filter((pack) => pack.personal !== true) };
}

// FERNPOST (Tür 12) — DIE LESART STEHT NUR HIER. Streng (Orchestratorin 31.10.; der Owner entscheidet noch zwischen streng und mild):
// für persönlichen Text zählt eine andere Maschine als „[Zitat entfernt]“, gleich welcher Sitz dort wartet — die sendende Fleet weist
// ihn ab, bevor etwas zum Nachbarn geht, und auf dem Draht reist darum keine Marke.
// Die milde Lesart („an einen Claude-Sitz drüben ja“) ändert diese eine Regel, braucht aber, was die sendende Fleet heute nicht weiß:
// Harness und Modell des Sitzes drüben. Ein Feld `personal` auf dem Draht weist eine ältere Fleet mit 400 ab
// (server/nachbar-tuer.ts#nimmNachbarAn liest nur from, to, payload, idempotencyKey, replyRef).
/** Die Regel der Tür: der Satz der Abweisung (409) für einen Text an einen Sitz der Fleet `fleet`, oder null, wenn er gehen darf.
 *  Streng: Unmarkiertes geht, Persönliches nie. Rein. */
export const fernpostAbgelehnt = (personal: boolean, stein: string, fleet: string): string | null =>
  personal ? `personal ${stein} does not leave this Fleet: neighbour fleet "${fleet}" is another machine, and personal text stays on this machine and with Anthropic`
    : null;
