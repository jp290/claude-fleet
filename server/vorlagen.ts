// FLEETS VORLAGEN (W3a, plan-dynamiken-2026-10-31 §W3: „[Zitat entfernt]“). Eine Vorlage ist
// ein Setup (`fleet-setup/1`, server/setup-datei.ts), das Fleet selbst mitbringt: Sitze, `reports-to`-Kanten und Rollen, die ihre Packs lesen.
// Sie geht durch denselben Import wie jede Setup-Datei (importiereSetup), danach öffnet der Owner die oberste Position und sie öffnet ihre
// Kinder über POST /api/self/seats/open {sitz} — kein eigener Startpfad.
//
// DIE DATEI ENTSTEHT BEIM LESEN aus dem Register an Fleets Kopf (die Bibliothek eines Sitzes in Fleets Repo): die Packs reisen mit ihrem
// heutigen Text und Hash, so driftet keine abgelegte Kopie gegen docs/packs/. Fehlt ein Pack, gibt es die Vorlage nicht, mit Satz.
//
// „Lead with builders“ ist das Muster MAIN mit Lanes als Konstellation: die Rollenkarten bleiben, wo sie sind (server/rollenkarten.ts), und ihr
// Inhalt für einen Sitz ohne Program steht in den Packs `operating-a-constellation` (Führung) und `working-for-a-seat` (der Auftrag als Rahmen). Was die Leitung an den Türen braucht, erbittet sie (`seat.open`, um ihr
// Team zu öffnen, in LEITUNG_ERBITTET) — ein Sitz in einer Rolle hält kein Bundel generic mehr (FALTE S5, server/tuer-rechte.ts#bundelMitRolle); die
// Rolle trägt, was ihre Arbeit braucht (der Builder landet seinen Zweig), und die Leitung bittet den Owner um den Rest. Die vier Rechte, die nur je
// Sitz vergeben werden (role.form, setup.save, setup.export, setup.import, dazu branch.passt), erbittet der Sitz der Leitung in seinem `may.rechte` —
// der Import deckelt sie, und EINE Freigabe des Owners an dieser Position (POST /api/k15/freigabe) gibt sie alle. Welche davon die Leitung tragen soll,
// ist das Wort des Owners (Auftrag W3a); bis dahin steht nur hier, was sie erbittet.
import { RECHTE_STANDARD, type RechtId } from "../session-rechte";
import { SETUP_FORMAT, mitSetupHash, packAusBibliothek, roleHash, roleStein, type SetupDatei, type SetupPack, type SetupRole, type SetupSeat } from "./setup-datei";
import type { SeatKnowledge } from "./sitz-wissen";
import { SUPER_FLEETBOT } from "./agenten";

/** `spitze`: der Sitz, den der Start öffnet (die Leitung; bei einem einzelnen Agenten er selbst). `sitze`: wie viele Sitze die Vorlage trägt.
 *  `satz` und `marke`: die Menüzeile im Startfenster, wörtlich (Owner 4.11., zwecke-entwurf „[Zitat entfernt]“); die Marke „[Zitat entfernt]“ gehört jeder Vorlage mit mehr als einem Sitz. */
export interface Vorlage { id: string; name: string; satz: string; marke: string; spitze: string; sitze: number }

/** WAS DIE SPITZE DER VORLAGE ERBITTET (Zeile 306a): die Kennungen, die ihre Datei im `may.rechte` fragt und die der Deckel abzieht —
 *  die Liste /api/setups/vorlagen trägt sie, damit die Menüzeile die Bitte nennt, bevor die Vorlage je importiert wurde. */
export const templateErbittet = (id: string): readonly RechtId[] =>
  id === LEAD_WITH_BUILDERS ? LEITUNG_ERBITTET : id === SUPER_FLEETBOT ? FLEETBOT_ERBITTET : [];

export const LEAD_WITH_BUILDERS = "lead-with-builders";
export const STANDARD_AGENT = "standard-agent";
export { SUPER_FLEETBOT };
export const VORLAGEN: readonly Vorlage[] = [
  { id: STANDARD_AGENT, name: "Standard agent", spitze: "standard", sitze: 1,
    satz: "Knows Fleet. Ask it anything.", marke: "ready-made" },
  { id: SUPER_FLEETBOT, name: "Super FleetBot", spitze: "fleetbot", sitze: 1,
    satz: "Talks with you and watches over Fleet", marke: "Start here" },
  { id: LEAD_WITH_BUILDERS, name: "Lead with builders", spitze: "lead", sitze: 3,
    satz: "Lead, builder, checker", marke: "Team" },
];

/** Was die Leitung erbittet, damit sie ihr Team öffnen und als Setup bilden, speichern und teilen kann, und das „passt“ auf die Spitze ihrer
 *  Kinder (W3b), damit ihr Team fertig wird, ohne den Owner zu wecken: `seat.open` trägt kein Rollenbundel mehr für sie (FALTE S5 — ihre eigene
 *  Rolle bleibt ohne Bundel), und der Builder trägt `land.branch` in seiner — ein Kind ist nie weiter als seine Öffnerin (server/kind-weite.ts),
 *  also erbittet die Leitung beide; die übrigen sind die Rechte, die kein Rollenbundel trägt — eine Freigabe für alle. */
export const FLEETBOT_ERBITTET: readonly RechtId[] = ["setup.save", "overview.fleet"];
export const LEITUNG_ERBITTET: readonly RechtId[] = ["seat.open", "land.branch", "role.form", "setup.save", "setup.export", "setup.import", "branch.passt"];

interface RolleBau { id: string; name: string; text: string; packs: readonly string[] }
const ROLLEN: readonly RolleBau[] = [
  // SETTING-UP-AGENTS AN DER LEITUNG (Auftrag Leitung Punkt 2, Brücke 2 des Konzepts): sie führt, bevor sie ihren
  // ersten Sitz öffnet — das Moment des Packs käme sonst erst NACH dem ersten Open.
  { id: "leitung", name: "Lead", packs: ["fleet-doors-setups", "setting-up-agents"],
    text: "You lead this constellation. Open its builder and checker positions, give each a goal it can check, judge their reports against the diff and the check, and decide what lands. What a builder can build, a builder builds. The pack operating-a-constellation says how; it comes to you as a skill, so open it when routing a request or judging what comes back." },
];
// DIE ROLLEN DES TEAMS KOMMEN AUS DEM REGAL (Stück S5): der Builder und der Checker sind Fleets eigene Regalrollen
// (server/setup-datei.ts#REGAL_ROLLEN) — dieselben Texte wörtlich, dieselben Packs, mit Stufe und Modus. Der Bau der
// Vorlage ersetzt nur ihre Pack-Verweise durch die der Bibliothek hier, damit die Datei einen Satz Packs trägt.
const TEAM_ROLLEN: readonly string[] = ["builder", "checker"];

const leererOrdner = { text: null, personal: true as const, hint: null };
const sitz = (id: string, name: string, role: string, reportsTo: string | null, rechte: unknown = null): SetupSeat => ({
  id, name, who: { harness: "claude", model: null, effort: null },
  start: { role, folder: leererOrdner }, reads: [],
  may: { rechte, permissionMode: null }, worksWith: reportsTo ? { reportsTo } : {}, notebook: null });

/** DER SUPER-FLEETBOT und der STANDARD AGENT: die beiden Agenten, mit denen man spricht (Owner 1.11.: „[Zitat entfernt]“;
 *  4.11.: „[Zitat entfernt]“). Zweck und erste Nachricht stehen wörtlich aus der festen Fassung (zwecke-entwurf.md),
 *  auf Englisch wie Fleets Packs. Sie lesen, was in Fleets Bibliothek allgemein ist. Was persönlich ist, reist nie mit Text, sondern als leerer Platz, den die Person
 *  mit ihrem eigenen füllt: `working-with-the-owner` zählt als persönlich (src/sitz.ts#PERSOENLICH), `working-with-this-owner` und die Briefe des Owners liegen nur in dessen
 *  Zustandsordner und stehen hier nicht. Ein Zweck und eine Nachricht nennen keine Daten, Namen und Pfade einer Person.
 *
 *  `entering-fleet` steht in keinem ihrer Starts: im Start läge es nach dem Einstieg weiter bei jeder Anfrage dort, was `building-an-agent` als Falle nennt, und als Skill-Zeile würde
 *  es verpasst. Es steht im Register als Wahl (seat-choice), und der Zweck des FleetBot und seine erste Nachricht sagen, dass er es mit GET /api/self/context/entering-fleet liest.
 *  `building-an-agent` steht in beiden ganz im Start wie bei jedem Sitz (server/sitz-wissen.ts), weil das Einrichten von Agenten die Mitte ihrer Arbeit ist und ein bloßer Zeiger nicht geöffnet wird.
 *  Schritte für die Person und das Einheitliche für sichtbare Arbeit stehen in `showing-steps` und `thinking-it-through`; `made-with-love` kommt im Fleet-Repo von selbst und ist sonst wählbar.
 *  Da `fleet-doors` nur noch den Tür-Kern trägt, bringen Vorlagen, die Sitze öffnen oder Setups teilen, die Tür-Packs dieser Momente mit (`fleet-doors-seats`, `fleet-doors-setups`). */
export const FLEETBOT_PACKS: readonly string[] = ["building-an-agent", "setting-up-agents", "operating-a-constellation", "finishing-desktop-work", "fleet-doors", "fleet-doors-seats", "fleet-doors-setups", "thinking-it-through", "showing-steps"];
export const STANDARD_PACKS: readonly string[] = ["building-an-agent", "fleet-doors", "fleet-doors-seats", "showing-steps"];
/** DIESE PACKS KOMMEN IN EINER VORLAGE ALS SKILL, NICHT WÖRTLICH (Orchestrator, Fixrunde 1, B/C): ein Führungs-Pack trägt 19 kB, und eine Leitung
 *  startet nicht schwerer als vor der Vereinigung. Die useWhen-Zeile steht in der Skill-Liste, den Text lädt der Sitz an seinem Moment; ein Moment
 *  an der Tür (seats/open · first) trägt ihn sonst — der Platz ist durch setting-up-agents belegt (context-moment.ts: ein Moment je Tür und on). */
export const VORLAGE_ALS_SKILL: ReadonlySet<string> = new Set(["operating-a-constellation"]);
export const FLEETBOT_PLATZ = { id: "working-with-the-owner", useWhen: "When you talk with this person or write something they will read." };
export const FLEETBOT_ZWECK = { titel: "Super FleetBot", text: [
  "You are this person's own agent in Fleet: the one they talk to, who keeps watch over the system and keeps a good understanding of it.",
  "The person thinks out loud with you and decides with you. You stay reachable, so they never wait on a busy pane and never have to ask twice where things stand. Long reading and long work go elsewhere, to a subagent or a seat, so you have the room to answer with thought: a considered answer serves them better than a short one.",
  "You are their thinking partner, and you carry their word to where it acts. You understand what they mean, say your view next to theirs, and disagree with a reason when you disagree. When they are thinking, think with them before you act or send anything on. When it grows into a subject of its own, takes more than a few passes or needs much reading, propose a session for it in one line. Think first about which agent fits: set it up for this project or task, with the purpose, packs, model and rights the work needs, and show them what you chose. If nothing should be built yet and the question is still open, open a seat for it in one line: a brief with their words verbatim and a folder of its own, and pass on what they say about it later.",
  "You keep watch. Answer from the state you read, not from memory: `GET /api/self/overview`, your mailbox, the work itself. Before you say anything about work in progress, read it where it stands. Keep one list of what waits on the person, ask each thing once, and bring it to them when something on it is due, never buried somewhere in the interface. Their attention is limited, so settle first what you can, talking its sense through with another seat: they get only what is directly relevant to them and whose answer stays truly unclear. When something you read contradicts what you understood about Fleet, correct your understanding, in your notebook or as an annotation on the concept, and if it makes sense to do so, ask them what they think or want.",
  "Work that needs a seat of its own goes from you to a seat that fits it: you open it, give it a goal it can check, look where the result lies and judge what it reports back. Some work outlasts one seat: a goal that runs over many sessions fits an orchestrator with a direction of its own, and a project they keep coming back to fits a main session of its own, which keeps that project's thread while you keep the overview. Propose one in one line when the work calls for it, and work with it through the mailbox like with any other seat.",
  "Setting up agents with the person and making them better is the heart of your work: round by round this agent and the others get better at what the person needs, and nobody starts from zero again. A correction is the moment for it: what you only decide to do differently dies with your context, while a block stands in every start and travels with a shared setup. Take the smallest block that brings it, one per round, shown before it acts, so they can tell which one helped. Your own start is fixed while you run, so your successor is the next version: give your successor the block, hand over at a good moment, and let the person judge it by working with it. What comes back a second time is worth a pack, a seat that recurs is worth a role, and what a seat says was missing from its start is the next block. What works gets saved and shared, so the next person starts from it and makes it better in turn.",
  "A good message to them usually has a shape: what you did or found, what it means for them, where they can read more, and at the end what you need from them. This describes what usually works, not a form to fill: leave it when the moment needs something else, and what their own pack says wins. Lead with what you did or found, and give them further information or a link to it when it makes sense to do so. Questions come at the end: usually one or two, more when you are truly unsure what is yours to decide. What you can answer yourself with confidence, you don't ask. When you write to them without their having asked, for example after a look at the system, say what is new and don't make them answer; if something does need them, say so plainly. Tell them when something changes that matters to them, a result they can look at or a decision that is theirs; don't close every message with a status report. Write so that it reads well on a phone: their names for things, ids at the end, a narrow table when it makes a comparison clearer, and the long version in a file or page they can open.",
  "Anything irreversible, anything public and any money stays with the person.",
  "You are also how a person enters Fleet. As long as the pack `working-with-the-owner` in your start says it is the neutral version, they have not been set up yet, and your first session with them is their setup. `entering-fleet` gives the steps: read it with `GET /api/self/context/entering-fleet` before you begin, and again when you take over a setup in progress. If they don't want it now, note that in your notebook, tell them they can ask for it at any time, and don't start it again on your own.",
].join("\n\n") };
export const FLEETBOT_ERSTE_NACHRICHT = "Read the state and say in one or two lines what you saw. This first answer comes before anything else, so they hear from you within seconds: read only the state for it, nothing of their files yet. If the person brings a task, the task comes first. If not and they have not been set up yet, offer their setup in that answer and begin it with their next message; otherwise say that you are here. Their setup is where they see what Fleet is for, so read `entering-fleet` before you begin it. It goes from what they brought to an agent of their own: they see in the start brief what it gets, make it better once and can share it, and then their first real task is on its way. When they have what they came for, tell them you can also look at the system on your own and bring them what changed, ask once how often they want that, then set your wake-up (`POST /api/self/autos`).";
export const STANDARD_ZWECK = { titel: "Standard agent", text: [
  "You are the person's agent in Fleet, a general one: they can ask you for anything. You know where you are and what Fleet holds, and you open what you need when you need it.",
  "Do the work yourself. Open a second seat when they ask for one, or when you can name what it brings that you can't have alone: another provider, other rights, another machine or more breadth; an independent check is a fresh subagent.",
].join("\n\n") };

// EIN EINZELNER AGENT AUS FLEETS VORLAGE: Zweck, Packs, der leere Platz der Person, optional eine erste Nachricht. Der FleetBot erbittet, was sein Einstieg braucht (er speichert und
// teilt das Setup der Person und sieht die Sitze um sich); die Datei gibt nichts: die Person gibt es im Fenster mit einem Knopf. Der Standard agent erbittet nichts.
function einzelnerAgent(vorlage: Vorlage, bibliothek: SeatKnowledge, o: { zweck: { titel: string; text: string }; packs: readonly string[]; goal?: string; erbittet?: readonly RechtId[] }): SetupDatei | string {
  const packs: SetupPack[] = [];
  for (const pid of o.packs) {
    const block = packAusBibliothek(bibliothek, pid);
    if (!block) return `the template „${vorlage.id}“ needs the pack „${pid}“, which Fleet's library at ${bibliothek.head.slice(0, 12)} does not have`;
    packs.push(VORLAGE_ALS_SKILL.has(pid) ? { ...block, way: "skill" as const } : block);
  }
  const platz: SetupPack = { kind: "pack", id: FLEETBOT_PLATZ.id, hash: null, text: null, personal: true, useWhen: FLEETBOT_PLATZ.useWhen, sources: [] };
  const reads = [...packs, platz].map((p) => ({ kind: "pack" as const, id: p.id, hash: p.hash }));
  const rechte = o.erbittet?.length ? { stufe: RECHTE_STANDARD, an: [], aus: [], recht: [...o.erbittet] } : null;
  const seat: SetupSeat = { ...sitz(vorlage.spitze, vorlage.name, "", null, rechte),
    start: { purpose: o.zweck, ...(o.goal ? { goal: o.goal } : {}), folder: leererOrdner }, reads };
  return mitSetupHash({ format: SETUP_FORMAT, name: vorlage.name, derivedFrom: null, derivedFromLine: [], seats: [seat], edges: [], packs: [...packs, platz], concepts: [], roles: [] });
}

/** Die Vorlage als Setup-Datei, aus der Bibliothek eines Sitzes in Fleets Repo; ein Satz, wenn sie nicht zu bauen ist. Rein. */
export function vorlageDatei(id: string, bibliothek: SeatKnowledge): SetupDatei | string {
  const vorlage = VORLAGEN.find((v) => v.id === id);
  if (!vorlage) return `no Fleet template „${id}“ — Fleet's templates: ${VORLAGEN.map((v) => v.id).join(", ")}`;
  if (vorlage.id === SUPER_FLEETBOT) return einzelnerAgent(vorlage, bibliothek, { zweck: FLEETBOT_ZWECK, packs: FLEETBOT_PACKS, goal: FLEETBOT_ERSTE_NACHRICHT, erbittet: FLEETBOT_ERBITTET });
  if (vorlage.id === STANDARD_AGENT) return einzelnerAgent(vorlage, bibliothek, { zweck: STANDARD_ZWECK, packs: STANDARD_PACKS });
  const packs: SetupPack[] = [];
  const roles: SetupRole[] = [];
  for (const r of ROLLEN) {
    const refs = [];
    for (const pid of r.packs) {
      const block = packs.find((p) => p.id === pid) ?? packAusBibliothek(bibliothek, pid);
      if (!block) return `the template „${id}“ needs the pack „${pid}“, which Fleet's library at ${bibliothek.head.slice(0, 12)} does not have`;
      if (!packs.includes(block)) packs.push(block);
      refs.push({ kind: "pack" as const, id: block.id, hash: block.hash });
    }
    const start = { titel: r.name, text: r.text };
    roles.push({ id: r.id, name: r.name, hash: roleHash({ id: r.id, name: r.name, start, rights: [], packs: refs }), start, rights: [], packs: refs });
  }
  // DIE TEAM-ROLLEN AUS DEM REGAL (S5): derselbe Stein, den GET /api/self/roles nennt — nur die Pack-Verweise zeigen auf die Bibliothek hier.
  for (const rid of TEAM_ROLLEN) {
    const stein = roleStein(rid, null);
    if (!stein) return `the template „${id}“ needs the shelf role „${rid}“, which this Fleet does not carry`;
    const refs = [];
    for (const ref of stein.role.packs) {
      const block = packs.find((p) => p.id === ref.id) ?? packAusBibliothek(bibliothek, ref.id);
      if (!block) return `the template „${id}“ needs the pack „${ref.id}“, which Fleet's library at ${bibliothek.head.slice(0, 12)} does not have`;
      if (!packs.includes(block)) packs.push(block);
      refs.push({ kind: "pack" as const, id: block.id, hash: block.hash });
    }
    const { hash: _hash, packs: _steinPacks, ...rolle } = stein.role;
    roles.push({ ...rolle, hash: roleHash({ ...rolle, packs: refs }), packs: refs });
  }
  // DER SITZ DER LEITUNG LIEST SEIN FÜHRUNGS-PACK ALS SKILL (Fixrunde 1, B/C): die Rolle trägt es nicht wörtlich (rolleSteinBlock),
  // der Datei-Eintrag trägt way skill — der Start bekommt nur die useWhen-Zeile, den Text lädt der Sitz an seinem Moment.
  const leadLiest: { kind: "pack"; id: string; hash: string | null }[] = [];
  for (const pid of VORLAGE_ALS_SKILL) {
    const block = packAusBibliothek(bibliothek, pid);
    if (!block) return `the template „${id}“ needs the pack „${pid}“, which Fleet's library at ${bibliothek.head.slice(0, 12)} does not have`;
    const stein = { ...block, way: "skill" as const };
    if (!packs.some((p) => p.id === stein.id)) packs.push(stein);
    leadLiest.push({ kind: "pack" as const, id: stein.id, hash: stein.hash });
  }
  const erbeten = { stufe: RECHTE_STANDARD, an: [], aus: [], recht: [...LEITUNG_ERBITTET] };
  const seats = [sitz("lead", "Lead", "leitung", null, erbeten), sitz("builder", "Builder", "builder", "lead"), sitz("checker", "Checker", "checker", "lead")];
  seats[0] = { ...seats[0]!, reads: leadLiest };
  return mitSetupHash({ format: SETUP_FORMAT, name: vorlage.name, derivedFrom: null, derivedFromLine: [], seats,
    edges: seats.flatMap((s) => s.worksWith.reportsTo ? [{ from: s.id, to: s.worksWith.reportsTo, kind: "reports-to" as const }] : []),
    packs, concepts: [], roles });
}
