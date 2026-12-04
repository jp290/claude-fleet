// DIE DATENGRENZE AM TEXT (Owner 29.10.: „[Zitat entfernt]“).
// Claude-Sitze (Anthropic) und pi-Sitze mit GLM oder DeepSeek arbeiten nebeneinander, Codex-Sitze sind ebenfalls nicht
// Anthropic; persönliche oder Firmen-Daten dürfen nie bei einem Nicht-Anthropic-Modell ankommen. Es gibt darum keine Sperre
// zwischen Sitz-Paaren, sondern eine Grenze am TEXT: was als persönlich markiert ist, geht an keiner Tür an einen Sitz, der
// nicht Anthropic ist. Unmarkiertes fließt wie vorher.
//
// DIE MARKE STEHT AM WISSEN SELBST (`personal: true` am Pack, am Konzept, an der Richtung, an der Notiz; server/setup-datei.ts, src/sitz.ts)
// und reist in fleet-setup/1 mit: die Datei trägt sie weiter, den Text nie. Eine Nachricht trägt sie zusätzlich (Body-Feld `personal`).
//
// DIE TÜREN, DIE EINEM SITZ TEXT ZUSTELLEN — jede prüft `traegtPersoenliches` (Anthropic, und am Mac agy mit einem Gemini-Modell);
// rechts der Test in server/datengrenze.test.ts, der sie hält:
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
//  18. Verlauf                       server.ts#verlaufVerwehrt (GET /api/self/verlauf, …/<id>): Zeilen und Texte eines Packs, der persönlich
//                                     ist oder war, nach der Regel der Ausleih-Tür (nie an einen Sitz, der nicht Anthropic ist: 409, refusal
//                                     personal-text); der Platz der Person nur, wo der Start ihren Text trägt (not-the-persons-place);
//                                     eine Notiz nur dem Sitz, dessen Notizbuch es ist. Der Verlauf liegt nur im Zustandsordner
//                                     (server/aenderungen.ts), kein Export liest ihn
//                                       server/aenderungen-tuer.test.ts „… der Export trägt keinen Verlauf“
// Nicht zugestellt wird an einen Sitz ohne diese Türen nichts: Notizbuch und Auto-Memory liest nur Claude Code (notizbuchFuerStart).
//
// DIE NAMENSLISTE (server/namen-grenze.ts; ein unmarkierter Eintrag der Liste gehört nicht in die Transkripte eines
// GLM-Sitzes). Ein Wort aus ~/.config/claude-fleet/namen.json erreicht einen Sitz, der nicht traegtPersoenliches, an keiner Tür, markiert
// oder nicht. Statt einer Prüfung je Tür halten es drei Ausgänge, durch die jede der Türen oben ihren Text gibt, und drei Türen eines
// Schreibenden; rechts der Test in server/datengrenze-namen.test.ts:
//   A. HTTP-Ausgang                   server.ts#namenAmAusgang: jede Antwort an das Self-Token eines solchen Sitzes, als Wert maskiert —
//                                     Ausleihe (11), Postfach lesen (8), Kanten-Ansicht (9), Verlauf (18), Übersicht (16), Konstellation,
//                                     Korrekturen (15), einrichten, Vorgängerin und jede andere Self-Tür; dazu Fassung und Verlauf des Slots
//                                     an der Owner-Tür, damit sie zeigen, was der Sitz bekam
//                                       „[Zitat entfernt]“ · „[Zitat entfernt]“
//   B. Pane-Ausgang                   server.ts#sendText: alles, was Fleet tippt — das Ziel jeder Öffnung, Post (8), Nachfolge-Brief (14),
//                                     Ereignisse, Karten, auch was der Owner über das Board schickt
//                                       „[Zitat entfernt]“ (liest die Pane selbst) · „[Zitat entfernt]“ nach dem Wechsel des Platzes
//   C. Start-Ausgang                  server.ts (die Startdatei der Zeile, startText) und seatStartFor (Skill- und Agent-Dateien in Pfad und
//                                     Text, Fassungszeilen): Packs (1–4, 10, 17) mit Id, useWhen und Text, Zweck, Labels, Rollenblock;
//                                     dazu die AGENTS.override.md einer Lane (13: Plan-Packs, Quellen), neu geschrieben wie wiederhergestellt
//                                       „Start, Fassung und Skills“ · „die Datei einer Lane“
//   D. Postfach, Senden               server.ts#sendMessageFor: 409 vor dem Schreiben, refusal names-list
//   E. Fernpost                       server.ts#sendMessageFor, Zweig remote: 409 vor dem Versand, gleich wer drüben sitzt (die andere
//                                     Maschine hat keine Liste, die es dort hielte)
//   F. Ziel an den Öffnen-Türen       server.ts#openSeatInFolderInnen und #openBoardBranch (Owner- und Self-Tür gehen durch beide) und
//                                     die Lane-Tür open-worktree: Ziel, Aufgabe, Label, Zweck, Branch und Ordner, 409 vor dem Spawn
//                                       „das Ziel an den Öffnen-Türen“ · „die Datei einer Lane“
// Der Abgleich ist strenger als der des Lands: Text und Eintrag treffen sich in einer Skelettform (namen-grenze.ts#skelett), so dass auch
// Pack-Id, Branch, CamelCase, Null-Breite und Vollbreite treffen. Offen: Buchstaben anderer Schriften, die nur gleich aussehen.
// Die Abweisung nennt Feld, Zeile:Spalte und die Art des Eintrags, nie das Wort (namenAbgewiesen), wie server/land-pruefung.ts. Was nicht
// gemeint ist: der Kontoname im Home-Pfad und die Adresse der Tür ($FLEET_SELF_URL) zählen in genau diesen Vorkommen nicht
// (server.ts#namenFrei), sonst zerbräche jeder Pfad eines pi-Sitzes am Mac. Offen: Fleets eigene Arbeiter (server.ts#WORKER_HARNESS,
// eigener Paste-Weg) und was ein Sitz in seinem Ordner selbst liest; der Workhorse hat keine Liste (siehe server/namen-grenze.ts).
//
// Reine Antworten, sonst nichts: ob ein Sitz auf der Daheim-Seite der Grenze steht (Anthropic oder Google), was die Ablehnung und die
// Fassungszeile sagen, und das Wissen, wie seine Grenze es lässt.
import { MODEL_ALIASES, MODEL_REGISTER, modelEntry } from "../model-register";
import type { SeatKnowledge } from "./sitz-wissen";

// DAHEIM (Anthropic) ist nur, was Fleets Claude-Harness mit einem Claude-Modell fährt: kein Harness-Name (leer = Claude Code) oder
// "claude", und ein Modell, das leer ist (dann gilt Claude Codes Voreinstellung), im Register unter "claude" steht oder dessen Alias
// auf ein solches zeigt. Alles andere zählt als NICHT daheim, auch ein Harness oder Modell, das wir nicht kennen:
// im Zweifel bleibt der Text daheim.
export function istAnthropic(harness: string | null | undefined, model: string | null | undefined): boolean {
  if (harness !== null && harness !== undefined && harness !== "" && harness !== "claude") return false;
  if (model === null || model === undefined || model === "") return true;
  const id = MODEL_ALIASES[model.trim().toLowerCase()] ?? model;
  return modelEntry("claude", id) !== undefined;
}

// DAHEIM (Google), dieselbe Form wie für Anthropic (Regel der Person über die Orchestratorin, Fix-Auftrag 1: ihre Worte dürfen
// Modelle von Anthropic und von Google lesen, nie ein Modell eines anderen Anbieters): nur der agy-Harness, und ein Modell, das
// leer ist (dann gilt der eigene Standard des Harnesses, eine gemini-4-id) oder im Register unter "agy" steht. Der Empfänger-Test
// bleibt streng: was wir nicht kennen, ist nicht daheim, wenn es empfängt.
export function istGoogle(harness: string | null | undefined, model: string | null | undefined): boolean {
  if (harness !== "agy") return false;
  if (model === null || model === undefined || model === "") return true;
  const id = MODEL_ALIASES[model.trim().toLowerCase()] ?? model;
  return modelEntry("agy", id) !== undefined;
}

// DER EMPFÄNGER PERSÖNLICHEN TEXTS AN JEDER TÜR (oben 1–18): ein Anthropic-Sitz, und auf dem Mac ein agy-Sitz mit einem Gemini-Modell
// (istGoogle) — die Worte der Person dürfen Modelle von Anthropic und von Google lesen, und die Daten der Person bleiben auf dem Mac.
// Ein agy-Sitz auf Linux (der gezäunte agy des Workhorse, server.ts#AGY_HARNESS) bekommt sie darum nicht, ebensowenig pi, Codex, ein
// agy-Sitz auf einem Modell eines anderen Anbieters (agy bietet auch solche an) oder ein Harness, den wir nicht kennen. Rein.
export const traegtPersoenliches = (harness: string | null | undefined, model: string | null | undefined,
  platform: string = process.platform): boolean => istAnthropic(harness, model) || (platform === "darwin" && istGoogle(harness, model));

// Die Empfängerseite der Nachfolge: Anthropic und Google stehen auf derselben Seite — ein Sitz dort ist daheim.
export const istDaheim = (harness: string | null | undefined, model: string | null | undefined): boolean =>
  istAnthropic(harness, model) || istGoogle(harness, model);

// DIE SENDERSEITE DER NACHFOLGE (Prüfung Runde 1, D2; Google seit Fix-Auftrag 1 auf derselben Seite): für das GESPRÄCH einer
// VORGÄNGERIN gilt die umgekehrte Vorsicht. Der Empfänger-Test oben bleibt streng — was wir nicht kennen, ist nicht daheim, der
// Text bleibt daheim. Auf der Senderseite zählt eine Vorgängerin als daheim, wenn ihr Harness Claude Code oder agy ist (oder
// unbekannt oder null — auch ein Harness-Name, den wir nie gehört haben), EGAL was der Modell-String sagt ("opus[1m]",
// "default", datierte oder prefix-Ids, Namen, die das Register nie gehört hat). Nur eine Vorgängerin auf einem Harness eines
// bekannt anderen Anbieters (pi, codex …) zählt als nicht-daheim, ihr Gespräch darf dann an eine nicht-daheim-Nachfolgerin
// weitergereicht werden.
const REGISTER_HARNESSES: ReadonlySet<string> = new Set(MODEL_REGISTER.map((e) => e.harness));
export function vorgaengerinDaheim(harness: string | null | undefined): boolean {
  return harness === null || harness === undefined || harness === "" || harness === "claude" || harness === "agy" || !REGISTER_HARNESSES.has(harness);
}

/** Das Gespräch der Nachfolge je PAAR (Prüfung Runde 1, D1; Google auf der Daheim-Seite): eine daheim-Vorgängerin (Anthropic
 *  oder Google) an eine Nachfolgerin außerhalb beider — das Gespräch (Transkript-Rest, Zusammenfassung, der späte Wortlaut)
 *  bleibt daheim. Rein. */
export function nachfolgeGespraechDaheim(predHarness: string | null | undefined,
  succHarness: string | null | undefined, succModel: string | null | undefined): boolean {
  return vorgaengerinDaheim(predHarness) && !istDaheim(succHarness, succModel);
}

const sitzName = (harness: string | null | undefined, model: string | null | undefined): string => `${harness || "claude"}/${model || "default"}`;

/** Der Satz der Abweisung (409): welcher Stein (Pack, Konzept, Nachricht), die Marke, und Harness und Modell des Sitzes. Er nennt die
 *  Grenze, die traegtPersoenliches zieht: ein Sitz, der persönlichen Text nicht tragen darf (nicht nur „nicht Anthropic“: am Mac trägt
 *  ihn auch ein agy-Sitz auf einem Gemini-Modell). */
export const persoenlichAbgelehnt = (stein: string, harness: string | null | undefined, model: string | null | undefined): string =>
  `personal ${stein} is not delivered to a seat that may not carry personal text (only Anthropic models, and Google's on the Mac): ${sitzName(harness, model)}`;

/** Die Zeile der Fassung für einen Stein, der im Start fehlt: nicht still weg, sondern mit Grund. */
export const weggelassenZeile = (stein: string, harness: string | null | undefined, model: string | null | undefined): string =>
  `− ${stein}: personal, not delivered to ${sitzName(harness, model)}`;

/** EIN PACK MIT DER MARKE (Karte 97d2f92e; fix-4): ein Sitz trägt einen persönlichen Text nur, wo sein eigener Start ihn trägt. Er wird
 *  darum nur ausgeliehen und weitergegeben von der Orchestratorin und von einem Sitz, dessen eigener Start ihn trägt (`startTraegt`: im
 *  Start-Block oder als Skill — durch seine Rolle, die Packs, die er beim Öffnen bekam, Fleets Bibliothek, wo sie an ist, oder das einrichten
 *  seiner Vorgängerin; server.ts#startDesSitzes rechnet es aus dem Start, wie seatStartFor ihn zusammensetzt). Jeder andere Sitz bekommt eine
 *  Absage, die die Regel nennt und wer ihm den Pack geben kann: die Person, beim Öffnen (der Öffner kann es nicht — seine Türen weisen einen
 *  eigenen Pack ab). Sitze anderer Anbieter bleiben an der Datengrenze: personal-text, wie an jeder anderen Tür.
 *  DIE EIGENE LINIE: einen eigenen Pack, den seine eigene Linie schrieb, leiht
 *  ein Sitz auch und gibt ihn seiner Nachfolgerin, gelesen aus Fleets Herkunft am Pack und der Linie des Sitzes, nie aus dem Body
 *  (`eigeneLinie`, server.ts#packDerEigenenLinie). Rein. */
export function persoenlicheAusleiheFehlt(id: string, lage: { harness: string | null | undefined; model: string | null | undefined;
  orchestrator: boolean; startTraegt: boolean; eigeneLinie?: boolean }): { refusal: string; error: string } | null {
  if (!traegtPersoenliches(lage.harness, lage.model)) return { refusal: "personal-text", error: persoenlichAbgelehnt(`pack ${id}`, lage.harness, lage.model) };
  if (lage.orchestrator || lage.startTraegt || lage.eigeneLinie === true) return null;
  return { refusal: "personal-not-named", error: `pack ${id} is marked personal and is borrowed only where it makes sense: by the orchestrator, by a seat whose own start carries it (in its start or as a skill) — through its role, the packs it got at open, Fleet's library where it is on, its predecessor's einrichten, or a gift to its line —, or by the line that wrote it (Fleet's record of who wrote the pack names this seat's line). `
    + `Your start does not carry it, and your line did not write it. The person gives it to you by naming pack ${id} at your open (bibliothek), or the line that wrote it gives it to yours (POST /api/self/gaben); no borrow reaches you before.` };
}

/** DER PLATZ DER PERSON AM EIGENEN START (fix-3, D8a/D8b; fix-4, R4-1): ein Sitz trägt den Text der Person genau dort, wo sein eigener Start
 *  ihn trägt — die Orchestratorin; ein Sitz, dessen eigene Wahl den Platz trägt (`eigeneWahl`: die Liste an seiner Tür nennt ihn, oder seine
 *  Bibliothek ist ohne Liste an — und die Vorgängerin nahm ihn nicht über `ohne` heraus). Jeder andere Anthropic-Sitz liest den neutralen Text
 *  des Registers — auch, wenn ihm seine Vorgängerin den Platz über einrichten nannte: der Stein gibt ihm den Platz, den Text wählt sein eigener
 *  Start (server.ts#seatStartFor entscheidet es dort, und Ausleih-Tür und Fassung lesen dieselbe Antwort). Rein. */
export function traegtPlatzDerPerson(lage: { harness: string | null | undefined; model: string | null | undefined;
  orchestrator: boolean; eigeneWahl: boolean }): boolean {
  return traegtPersoenliches(lage.harness, lage.model) && (lage.orchestrator || lage.eigeneWahl);
}

/** DER PLATZ DER PERSON (fix-2, D8): working-with-the-owner ist der Platz der Person in jedem Start und folgt seiner eigenen Regel, nicht
 *  der Marke der eigenen Packs — die Orchestratorin und ein Sitz, dessen eigene Wahl ihn trägt, lesen den Text der Person; jeder andere
 *  Anthropic-Sitz den neutralen Text des Registers; ein Sitz eines anderen Anbiets bekommt weder den einen noch den anderen Text und keinen
 *  Weg zu ihm. Beim Weitergeben an die Nachfolgerin zählt darum nur die Datengrenze: ein Anthropic-Sitz darf den Platz nennen — welchen Text
 *  die Nachfolgerin liest, entscheidet ihr eigener Start (traegtPlatzDerPerson, fix-3 D8a: ein Sitz, der den Platz nicht selbst nach der
 *  Regel trägt, gibt den neutralen Text weiter, nie den der Person) —, ein Sitz eines anderen Anbiets bekommt personal-text. Rein. */
export function platzDerPersonWeitergabeFehlt(harness: string | null | undefined, model: string | null | undefined):
  { refusal: string; error: string } | null {
  return traegtPersoenliches(harness, model) ? null : { refusal: "personal-text", error: persoenlichAbgelehnt("pack working-with-the-owner", harness, model) };
}

/** Das Wissen eines Sitzes, wie es seine Grenze lässt: für einen Sitz, der keinen persönlichen Text trägt, ohne jeden Pack mit der Marke.
 *  Rein. */
export function wissenFuerSitz(k: SeatKnowledge, harness: string | null | undefined, model: string | null | undefined): SeatKnowledge {
  return traegtPersoenliches(harness, model) ? k : { ...k, packs: k.packs.filter((pack) => pack.personal !== true) };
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
