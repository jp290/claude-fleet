// DIE RECHTE AN FLEETS TÜREN, als eine Schicht (Richtung Schritt 2, Owner 2026-10-26: „[Zitat entfernt]“ und „[Zitat entfernt]“). Diese Datei hält die Ids' Bedeutung, die Rollenbundel
// und die eine additive Regel: wirksam = Rollenbundel ∪ Zusagen des Sitzes. Ein Sitz in einer Regal- oder gebildeten
// Rolle hält statt des Bundels seiner Ansprüche das Bundel seiner Rolle (FALTE S5, bundelMitRolle). Die Türen selbst
// prüfen mit server.ts#verlangeRecht, damit eine Abweisung immer dasselbe Feld und denselben Satz trägt.
import { RECHTE_STANDARD, type RechtId, type Rechte } from "../session-rechte";
import { rechteSatz } from "./rechte";

// Jedes Recht in einer Zeile, die ein Fremder im Startbrief versteht: was es erlaubt, nicht wie es heißt.
export const RECHT_WAS: Readonly<Record<RechtId, string>> = {
  "seat.open": "open a seat",
  "land.branch": "land its own branch",
  "land.program": "land a Program row",
  "fleet.deploy": "deploy Fleet",
  "edge.grant": "grant or close an edge",
  "text.handover": "write the handover its successor reads",
  "text.pack": "write a context pack another seat can read",
  "text.concept.version": "publish a concept version",
  "text.concept.annotation": "annotate a concept",
  "text.program": "write its Program's text",
  "setup.save": "save an agent as its own setup",
  "setup.export": "export a setup as one file",
  "setup.import": "import a setup file",
  "role.form": "form a role of its own",
  "branch.passt": "give „passt“ on the tip of a seat it opened, so that seat may land it",
  "overview.fleet": "see every seat that runs in Fleet",
  "host.relieve": "get the overload guard's report and choose its step: ask a seat to slow down, end orphaned browsers or a seat's test runs",
  "owner.bot": "be the owner's own bot: his Info offers a page that holds only the chat with this seat",
};

// DIE RECHTE, DIE NUR DER OWNER GIBT (W3 Auftrag 14): über seine Tür (POST /api/slots/<n>/rechte { grant | revoke }) einem Sitz, sonst nie — kein Kind
// bekommt es (kindNieWeiter weist es im Body ab und vererbt es nicht), keine gebildete Rolle trägt es (rolleFormen). Die Orchestratorin trägt
// overview.fleet in ihrem Bundel nur für sich: ein Kind von ihr, vielleicht ein pi-Sitz, sähe sonst Namen und Zwecke jedes Sitzes, was der Owner nie wählte.
export const RECHTE_NUR_DURCH_OWNER: readonly RechtId[] = ["overview.fleet", "host.relieve", "owner.bot"];
/** Die Zusage, wie sie die Tür des Owners einem Sitz gibt: die Rechte, die er hat, plus diese. */
// NUR DIE MARKE „[Zitat entfernt]“ AUF EINEM SITZ OHNE RECHTE (Rechte.nurMarke): sie setzt keine Stufe, sonst läse seine Nachfolge eine neue Zeile und dürfte weniger als er.
export const mitZusage = (vorher: Rechte | null, rechte: readonly RechtId[]): Rechte => {
  const nurMarke = (!vorher || vorher.nurMarke === true) && rechte.every((x) => x === "owner.bot");
  return { stufe: vorher?.stufe ?? RECHTE_STANDARD, an: vorher?.an ?? [], aus: vorher?.aus ?? [],
    recht: [...new Set([...(vorher?.recht ?? []), ...rechte])], ...(vorher?.buendel ? { buendel: vorher.buendel } : {}), ...(nurMarke ? { nurMarke: true as const } : {}) };
};
/** Die Rechte eines Sitzes, wie jede Weitergabe sie liest (Kind öffnen, Agent oder Konstellation speichern): die Marke „mein Bot“ allein ist kein Recht, das ein Sitz
 *  hat, also gibt es nichts weiter, und ein Kind startet wie das des Sitzes ohne Marke. Hält der Sitz echte Rechte neben der Marke, gelten sie (ohneOwnerRechte nimmt die Marke dann aus). */
export const ohneMarke = (r: Rechte | null | undefined): Rechte | null => (r?.nurMarke ? null : r ?? null);
/** Was ein Sitz über eine Self-Tür weitergeben darf: seine wirksamen Rechte ohne die, die nur der Owner gibt (RECHTE_NUR_DURCH_OWNER). Seine eigene Tür deckelt damit
 *  einen gespeicherten Agenten und eine Konstellation; die Tür des Owners nimmt sie weiter, mit seinem Schlüssel. */
export const weitergebbareRechte = (rechte: Rechte | null | undefined, rollen: readonly RechtRolle[], rolle: RolleBundel | null = null): Set<RechtId> =>
  new Set([...wirksameMitRolle(rechte, rollen, rolle)].filter((id) => !RECHTE_NUR_DURCH_OWNER.includes(id)));
/** Rechte ohne die, die nur der Owner gibt: was ein Kind von seiner Öffnerin erben kann. */
export function ohneOwnerRechte(r: Rechte | null): Rechte | null {
  if (!r?.recht?.some((x) => RECHTE_NUR_DURCH_OWNER.includes(x))) return r;
  return { ...r, recht: r.recht.filter((x) => !RECHTE_NUR_DURCH_OWNER.includes(x)) };
}

// Die Rollen, die ein Sitz gleichzeitig tragen kann (Steward auf einer Lane, Lane als gebundene MAIN, …).
// Die Reihenfolge ist die der Abweisung: Orchestratorin, Program-MAIN, Lane, Steward, sonst generic.
export type RechtRolle = "orchestrator" | "program-main" | "lane" | "steward" | "generic";
export const RECHT_ROLLEN: readonly RechtRolle[] = ["orchestrator", "program-main", "lane", "steward"];

// DAS ÜBERGABERECHT TRÄGT JEDES BUNDEL FLEETS, AUCH `buendel: "none"`, AUSSER DEM STEWARD (FALTE S5; Richtung Schritt 4; Orchestratorin 8.11.):
// ein Sitz, der sich nicht übergeben darf, läuft voll und verliert Arbeit; wer einen Sitz enden lassen will, hat `retire`. Übergabe ist keine
// Macht über andere: der Nachfolger startet an derselben Stelle mit denselben Grenzen. Ein Recht bleibt es trotzdem. Der Steward ist eine
// stehende Rolle, die nicht wandert: er trägt das Recht nicht, so sagen Zeile, GET /api/self und Tür dasselbe (missingRight).
export const UEBERGABE_RECHT: RechtId = "text.handover";
const uebergabeFuer = (rollen: readonly RechtRolle[]): RechtId[] => rollen.includes("steward") ? [] : [UEBERGABE_RECHT];
// ...auch nicht, wenn er zugleich eine Lane ist (deren Bundel es trägt) oder der Owner es ihm zusagte (Prüfer Runde 5, D6): die Tür weist ihn
// als stehende Rolle ab, also führt es kein Bundel und keine Zusage als wirksam
const ohneUebergabeDesStewards = (ids: readonly RechtId[], rollen: readonly RechtRolle[]): RechtId[] =>
  rollen.includes("steward") ? ids.filter((x) => x !== UEBERGABE_RECHT) : [...ids];

// Jede Zelle stammt aus einer Prüfung, die heute schon an der Tür steht; die Matrix in
// server/rechte-tueren.test.ts hält sie fest. Nichts, was eine Rolle heute tut, fehlt hier.
export const ROLLEN_BUENDEL: Readonly<Record<RechtRolle, readonly RechtId[]>> = {
  orchestrator: ["seat.open", "land.branch", "text.handover", "text.pack", "text.concept.annotation", "edge.grant", "overview.fleet"],
  "program-main": ["seat.open", "land.branch", "land.program", "text.handover", "text.pack",
    "text.concept.version", "text.concept.annotation", "text.program"],
  lane: ["land.branch", "text.handover", "text.pack", "text.concept.version", "text.concept.annotation"],
  steward: ["land.branch", "fleet.deploy", "text.pack", "text.concept.annotation"],
  generic: ["seat.open", "land.branch", "text.handover", "text.pack", "text.concept.annotation"],
};

// Das Rollenbundel eines Sitzes: `none` ersetzt es bis auf das Übergaberecht, das kein Bundel außer dem des Stewards verliert (Owner-Korrektur
// kein-brief-verbietet-uebergabe; Richtung Schritt 4, Entwurf rechte.md 1), sonst die Vereinigung aller Ansprüche.
// Ein Sitz ohne Anspruch ist generic, genau wie server.ts#isSeat ihn liest.
export function buendelFuer(rollen: readonly RechtRolle[], rechte: Rechte | null | undefined): RechtId[] {
  if (rechte?.buendel === "none") return uebergabeFuer(rollen);
  const claims = rollen.length ? rollen : ["generic" as const];
  return ohneUebergabeDesStewards([...new Set(claims.flatMap((r) => ROLLEN_BUENDEL[r]))], rollen);
}

// Die eine additive Regel: ein Recht des Rollenbundels oder eine Zusage des Owners. Zusagen nehmen nichts weg.
export function wirksameRechte(rechte: Rechte | null | undefined, rollen: readonly RechtRolle[]): Set<RechtId> {
  return new Set(ohneUebergabeDesStewards([...buendelFuer(rollen, rechte), ...(rechte?.recht ?? [])], rollen));
}

/** Die Rolle eines Sitzes, wie die Türen sie lesen: Kennung und die Rechte ihres Steins auf dem Regal
 *  (server.ts#rolleBundelVon — gebildet, eingebaut oder vom Owner bestätigt). */
export interface RolleBundel { id: string; rechte: readonly RechtId[] }


// DAS BUNDEL EINES SITZES IN EINER REGAL- ODER GEBILDETEN ROLLE (FALTE S5: „die Rolle IST das Bundel des Kindes“):
// die Rechte der Rolle und das Übergaberecht, daneben die Ansprüche aus Fleets eigenen Rollen, falls der Platz
// so eine trägt (ein Worktree, das Steward-Label). Kein Bundel generic mehr: was die Rolle nicht trägt, ruht,
// bis der Owner es zusagt. `buendel: „[Zitat entfernt]“` ersetzt auch dieses Bundel wie jedes andere, bis auf das Übergaberecht.
// Ohne Rolle gilt das Bundel der Ansprüche (buendelFuer), wie bisher.
export function bundelMitRolle(rechte: Rechte | null | undefined, rollen: readonly RechtRolle[], rolle: RolleBundel | null): RechtId[] {
  if (!rolle) return buendelFuer(rollen, rechte);
  if (rechte?.buendel === "none") return uebergabeFuer(rollen);
  const ansprueche = rollen.filter((r) => r !== "generic");
  return ohneUebergabeDesStewards([...new Set([...rolle.rechte, ...uebergabeFuer(rollen), ...(ansprueche.length ? buendelFuer(ansprueche, rechte) : [])])], rollen);
}

// Die eine additive Regel, mit der Rolle des Sitzes: wirksam = Bundel (der Rolle oder der Ansprüche) ∪ Zusagen.
export function wirksameMitRolle(rechte: Rechte | null | undefined, rollen: readonly RechtRolle[], rolle: RolleBundel | null): Set<RechtId> {
  return new Set(ohneUebergabeDesStewards([...bundelMitRolle(rechte, rollen, rolle), ...(rechte?.recht ?? [])], rollen));
}

// DIE HARNESSES MIT FLEETS EIGENEM LESEZAUN: pi-zai und pi-deepseek startet Fleet hinter einem Lesezaun (server/pi-zai-fence.ts, sandbox-exec
// auf macOS, bwrap auf Linux); baut er sich nicht, startet kein pi (server.ts#PI_ZAI_FENCE_FAILED). Mängel 342: ihr Startbrief sagte, es gebe keinen.
// je Harness der Zaun, den die Plattform wirklich baut (pi-deepseek nur bwrap: server.ts#PI_DEEPSEEK_HARNESS)
const FLEET_LESEZAUN: ReadonlyMap<string, string> = new Map([["pi-zai", "sandbox-exec on macOS, bwrap on Linux"], ["pi-deepseek", "bwrap, on Linux only"], ["agy", "bwrap, on Linux only"]]);
// agy's fence is bwrap, which the Mac does not have: there agy runs as the person's own, unfenced (server.ts#AGY_MAC_HARNESS)
const lesezaunHier = (harness: string, platform: string = process.platform): boolean =>
  FLEET_LESEZAUN.has(harness) && !(harness === "agy" && platform === "darwin");

// Was GET /api/self und der Startbrief lesen: dieselbe Rechnung, getrennt nach Herkunft, damit ein Sitz sieht,
// was seine Rolle gibt und was der Owner ihm zusätzlich zugesagt hat.
export function rechteAnsicht(rechte: Rechte | null | undefined, rollen: readonly RechtRolle[], harness: string, rolle: RolleBundel | null = null) {
  const bundle = bundelMitRolle(rechte, rollen, rolle);
  const zusagen = [...(rechte?.recht ?? [])];
  // In einer Rolle reist ihr Bundel im Start als Zusage (server/selbst-sitze.ts#mitRolleRechten) — die Ansicht zählt
  // es nicht doppelt: granted bleibt, was über das Bundel der Rolle hinaus zugesagt wurde.
  const granted = rolle ? zusagen.filter((id) => !bundle.includes(id)) : zusagen;
  const effective = [...new Set([...bundle, ...zusagen])];
  return { role: rolle?.id ?? (rollen.join("+") || "generic"), bundle, granted, effective, noFence: harness !== "claude" && !lesezaunHier(harness) };
}

// DIE TÜR, MIT DER EIN SITZ OHNE STEHENDE ROLLE BERICHTET (Schritt 3, Leserprobe 08.11.; Orchestratorin 00000000, 00000000): sein gelieferter
// Start nannte sie nirgends — die Regeln des Postfachs stehen nur in der Fassung und im 409 der Sendetür, die Tür selbst nur in Skills —,
// also fand ein Leser der Prüferin aus „Lead with builders“, die „Report to whoever opened you“ liest, keine. Sie geht mit der Rechte-Zeile,
// denn die ist, was Fleet einem solchen Sitz wirklich übergibt (server.ts#serverRechteZeile); Lane, MAIN und Orchestratorin nennen ihre
// Türen in ihrem eigenen Vertrag. Sie nennt, WEM er berichtet: dem Sitz, der ihn öffnete (sein Slot steht beim Öffnen fest, Slot.openedBy),
// sonst der Person in seiner Pane, und über das Postfach erreicht er die Orchestratorin. Nur ein Sitz, der jemanden hat, bekommt sie
// (PostfachWem); der eigene Agent der Person, von Hand gestartet, bekommt keine.
export interface PostfachWem { readonly oeffner: number | null }
export function postfachZeile(wem: PostfachWem): string {
  const an = wem.oeffner !== null
    ? `you report to the seat that opened you, slot ${wem.oeffner}: {"to": {"kind": "session", "slot": ${wem.oeffner}}`
    : `you report to the person in your pane; through the mailbox you reach the Orchestrator: {"to": {"kind": "role", "role": "orchestrator"}`;
  return `FLEET MAILBOX: ${an}, "idempotencyKey": "<one per message>", "payload": {"kind": "text", "text": "…"}} with POST /api/self/messages at $FLEET_SELF_URL with -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN), never the token itself in a command; read yours with GET /api/self/messages?unread=1. A refusal names whom else you may write.`;
}
// ...und die Türen, mit denen er seiner Nachfolgerin sein Setup gibt und übergibt, dieselben, die docs/packs/building-an-agent.md erklärt:
// kommt der Pack nur als Skill, verlor ein Leser ohne diese Zeile handover und succeed, mit ihr fand er alle vier (Leserprobe 08.11.,
// Orchestratorin 00000000: „only if a rerun with the pack as skill-only then loses no doors“).
// Mit den Bodies und dem Moment (Handlungsprobe 8.11., docs/packs/proben/building-an-agent.md, A2): mit der Zeile davor schrieben ein Leser
// ohne Pack und einer mit Skill je 0 von 3 einen Body, den die Tür annimmt, und 8 von 9 starteten die Nachfolgerin im selben Zug; mit dieser je 3 von 3, keiner.
export const NACHFOLGE_ZEILE = 'FLEET SUCCESSION: what your successor should do differently goes into its setup: POST /api/self/einrichten {"purpose": "<sentences>", "packs": ["<ids>"]}, and a how-to of your own first with POST /api/self/packs {"id": "<kebab-id>", "useWhen": "<one line: when to read it>", "text": "# <title>\\n…"}. Write your handover with POST /api/self/handover {"intent": "<text>"}; start your successor with POST /api/self/succeed only when your work is at a good point, never in the middle of a request.';

// Die Zeilen des Startbriefs. Die erste nennt jedes wirksame Recht mit seiner Bedeutung, nicht nur seine Id; ein Sitz ohne stehende Rolle
// mit jemandem zum Schreiben (`postfach`) liest darunter seine Sendetür und seine Türen zur Nachfolge; setzt der Start die vier Schalter, folgt ihre Stufe als eigener Satz; die letzte sagt, wo
// Fleet keinen Zaun setzt. Alles ist Text, keine Prüfung: geprüft wird an der Tür.
export function rechteZeilen(rechte: Rechte | null | undefined, rollen: readonly RechtRolle[], harness: string, rolle: RolleBundel | null = null,
  postfach: PostfachWem | null = null): string[] {
  const view = rechteAnsicht(rechte, rollen, harness, rolle);
  // owner.bot steht nicht darin: die Marke ist die Seite des Owners, kein Recht, das der Sitz benutzt, und was er liest, ändert sie nicht
  const liest = view.effective.filter((id) => id !== "owner.bot");
  const rights = liest.length
    ? liest.map((id) => `${id} — ${RECHT_WAS[id]}`).join("; ")
    : "none";
  const rightsLine = `FLEET SERVER RIGHTS (checked at Fleet's doors): ${rights}. Source: role ${view.role} + ${view.granted.filter((id) => id !== "owner.bot").length} grant(s).`;
  // DIE VIER SCHALTER, sobald der Start sie setzt (nur Claude Code liest sie, darum dieselbe Grenze wie der Zaun): eine Stufe
  // ändert die Regeln dieses Starts, also nennt der Brief sie. Ohne diese Zeile trüge eine Vorschau mit „Nur lesen“ denselben
  // „darf“-Satz wie eine ohne Wahl, und der Startbrief fiele über `rj !== rn` auf keinen Rechte-Block (src/start-brief.ts:182f;
  // main rot am 28.10., „[Zitat entfernt]“). Der Satz ist der, den die Session selbst im Systemprompt liest.
  const schalter = rechte && harness === "claude" && !rechte.nurMarke ? [rechteSatz(rechte)] : [];
  const fence = lesezaunHier(harness)
    ? `FLEET'S READ FENCE: Fleet starts ${harness} behind its own read fence (${FLEET_LESEZAUN.get(harness)}), which closes the owner's home except your working folder and ${harness === "agy" ? "your own agy state" : "pi's own state"}; if the fence cannot be built, ${harness === "agy" ? "agy" : "pi"} does not start. Only the server rights above are checked at Fleet's doors.`
    : view.noFence
    ? `FLEET SETS NO HARNESS FENCE for this seat: ${harness} applies its own rules; only the server rights above are checked at Fleet's doors.`
    : "FLEET'S FENCE: the four start switches are Claude Code permission rules, not server checks; file edits and shell commands beyond them are held only by Claude Code. The owner's key bypasses them.";
  return [rightsLine, ...(postfach ? [postfachZeile(postfach), NACHFOLGE_ZEILE] : []), ...schalter, fence];
}
