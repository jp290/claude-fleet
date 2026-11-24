// Fleets Bibliothek erreicht jeden Sitz (Branch „wissen-kommt-an“; Owner 22.10. über Slot 16: „[Zitat entfernt]“
// , und Ja zu Skills). Ein Sitz ohne stehende Rolle — Branch-Session, freie Session, auch in einem anderen
// Repo — hat, was er immer braucht, wörtlich im Start, und den Rest als Claude-Code-Skills über `--add-dir`; er leiht
// über GET /api/self/context/<id> aus, und seine Fassung nennt beides unter „[Zitat entfernt]“ statt „[Zitat entfernt]“.
//
// Jedes `life` ist ein Leben des Servers in einem eigenen Prozess (server/branches.drive.ts). Die Panes starten ein
// Ersatz-`claude`, das nur seinen Ordner und seine Argumente in eine Datei schreibt und dann wartet: so ist der Start,
// den der Test liest, die Zeile, die tmux wirklich ausgeführt hat. Fleets Register kommt vom HEAD dieses Checkouts.
import { afterAll, describe, expect, test } from "bun:test";
import { dropsKeyOf } from "./drops";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sectionAt } from "../context-sections";
import { CONTEXT_PACK_TRIGGERS } from "../context-packs";
import { type Answer, branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, sh } from "./branches-testkit";
import { AUTO_MODUS_PACKS, FRUEHER_VON_SELBST, listeMitWegen, packIdsDerListe, wegImStart, renderSeatStart, wegEinerNeuenWahl, SEAT_BOX, SEAT_START_HEAD, SKILL_AUF_CLAUDE, TUEREN_PACKS, bibliothekBeimSpawn, bibliothekDerTuer, bibliothekGewaehlt, bibliothekNichtWirksam, mitTuerenSkill, packAuswahlFehlt, packWahlEintraege, seatContextFacts, seatFassungAbschnitte,
  seatPacks, seatSkillFiles, seatSkillsVerwaist, skillAufrufe, wegeDerWahl, type PackWeg, type SeatKnowledge } from "./sitz-wissen";

const ROOT = realpathSync(join(import.meta.dir, ".."));
const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// das Ersatz-claude: erste Zeile der Ordner, danach jedes Argument mit NUL dahinter, je Slot eine Datei
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\npwd > "$f.tmp"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });

// eine Fleet-Session auf einem Branch sitzt in einem verknüpften Worktree von Fleet: einer, der nur für diesen Test
// existiert, auf einem eigenen Branch (der Gründungsplan braucht ihn als integration HEAD — ein frischer Klon im
// Merge-Check steht losgelöst), und den afterAll samt Branch wieder nimmt
const FLEET_WT = join(realpathSync(mkdtempSync(join(tmpdir(), "sitz-wissen-"))), "fleet-wt");
const FLEET_WT_BRANCH = `test/sitz-wissen-${process.pid}-${Date.now()}`;
sh(ROOT, "worktree", "add", "-q", "-b", FLEET_WT_BRANCH, FLEET_WT, "HEAD");
afterAll(() => {
  Bun.spawnSync(["git", "-C", ROOT, "worktree", "remove", "--force", FLEET_WT]);
  Bun.spawnSync(["git", "-C", ROOT, "branch", "-D", FLEET_WT_BRANCH]);
  rmSync(join(FLEET_WT, ".."), { recursive: true, force: true });
  cleanup();
});

interface RegisterPack { id: string; useWhen: string; triggers: string[]; harnesses: string[]; sources: { path: string; anchor: string }[] }
const register = JSON.parse(sh(ROOT, "show", "HEAD:.fleet/context-packs.json")) as RegisterPack[];
const pack = (id: string): RegisterPack => register.find((p) => p.id === id)!;
// die Regel für Claude-Sitze: überall `seat-start-any-repo`, im Fleet-Repo dazu `seat-start`, nur Claude-Harnesses und Auto-Modus-Packs nur im Auto-Modus
const erwartet = (fleet: boolean, autoModus = fleet): string[] => register.filter((p) => p.harnesses.includes("claude")
  && (p.triggers.includes("seat-start-any-repo") || (fleet && p.triggers.includes("seat-start")))
  && (autoModus || !AUTO_MODUS_PACKS.has(p.id))).map((p) => p.id);
// ...für einen Sitz auf Claude Code, wie jeder unten: was SKILL_AUF_CLAUDE nennt, kommt als Skill, wo sein Start die Nachfolge-Zeile trägt — in
// Fleets Repo; ein Sitz, den der Owner im fremden Repo von Hand öffnet, hat sie nicht und trägt den Pack wörtlich (Prüferin 3c, D1)
const imStart = (fleet: boolean) => (id: string): boolean => id in SEAT_BOX && !(fleet && SKILL_AUF_CLAUDE.has(id));
const box = (fleet: boolean): string[] => erwartet(fleet).filter(imStart(fleet));
const skills = (fleet: boolean): string[] => erwartet(fleet).filter((id) => !imStart(fleet)(id));
// ...und die Skills, die ein Sitz wirklich bekommt: außerhalb von Fleets Repo kommt der Tür-Kern dazu (server/sitz-wissen.ts#mitTuerenSkill)
const skillsOfSeat = (fleet: boolean): string[] => fleet ? skills(true) : [...skills(false), "fleet-doors"];
// der Text eines Packs, unabhängig vom Server gelesen: der Abschnitt jeder Quelle am HEAD
const atHead = (path: string): string => Bun.spawnSync(["git", "-C", ROOT, "show", `HEAD:${path}`]).stdout.toString();
const textOf = (id: string): string => pack(id).sources.map((s) => sectionAt(atHead(s.path), s.path, s.anchor) ?? "").join("\n");

// addDirs: the skills folders a line adds; dropsDirs beside them: the seat's own uploads folder (server/drops.ts), on every Claude line
const startOf = async (slot: number): Promise<{ cwd: string; appended: string; addDirs: string[]; dropsDirs: string[] }> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  const [cwd, ...rest] = readFileSync(file, "utf8").split("\n");
  const args = rest.join("\n").split("\0");
  // die Rolle ohne Lane, Orchestratorin und gebundene MAIN trägt genau ein --append-system-prompt
  const at = args.indexOf("--append-system-prompt");
  // ...and the seat's start file behind it (server.ts#seatStartDatei): the library stands there, read after the line
  const datei = args.indexOf("--append-system-prompt-file");
  const appended = [at >= 0 ? args[at + 1]! : "", datei >= 0 ? readFileSync(args[datei + 1]!, "utf8") : ""].filter(Boolean).join("\n\n");
  const dirs = args.flatMap((arg, i) => arg === "--add-dir" ? [args[i + 1]!] : []);
  const isDrops = (d: string): boolean => d.includes("/state/drops/");
  return { cwd: cwd!, appended, addDirs: dirs.filter((d) => !isDrops(d)), dropsDirs: dirs.filter(isDrops) };
};
// die Skills, die Claude aus den --add-dir-Ordnern lädt: <dir>/.claude/skills/<name>/SKILL.md
const skillsIn = (dirs: string[]): Map<string, string> => new Map(dirs.flatMap((dir) => {
  const root = join(dir, ".claude", "skills");
  return existsSync(root) ? readdirSync(root).map((name) => [name, readFileSync(join(root, name, "SKILL.md"), "utf8")] as const) : [];
}));
type SlotRecord = { selfToken?: string; openedAt?: number; bibliothek?: boolean | string[] };
const recordOf = (f: ReturnType<typeof fixture>, slot: number): SlotRecord =>
  (persisted(f).slots as Record<string, SlotRecord> | undefined)?.[String(slot)] ?? {};
const tokenOf = (f: ReturnType<typeof fixture>, slot: number): string => {
  const t = recordOf(f, slot).selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
// der Skill-Ordner einer Belegung (Abnahme 22.10., FIX): je Slot und Öffnungszeitpunkt einer, im State-Ordner
const ordnerOf = (f: ReturnType<typeof fixture>, slot: number): string => join(f.state, "sitz-skills", `${slot}-${recordOf(f, slot).openedAt}`);
const borrow = (self: string, id: string) => ({ ...get(`/api/self/context/${id}`), token: null, self });
type Abschnitt = { id: string; quelle: string | null; text: string | null; grund?: string };
const wissenOf = (a: Answer | undefined): Abschnitt[] =>
  ((a?.body.teile as { id: string; abschnitte: Abschnitt[] }[] | undefined) ?? [])
    .find((t) => t.id === "liest")?.abschnitte.filter((x) => x.id === "wissen") ?? [];

describe("Die Regel: welche Packs zu welchem Sitz kommen, und wie", () => {
  test("im anderen Repo von selbst nur, was überall gilt, ausgeliehen jeder Pack; im Fleet-Repo dazu Fleets eigene Arbeit; die acht ohne Leser nur auf Wahl (Strang 1b)", () => {
    for (const id of ["running-fleet", "testinstanz-abnahme", "setting-up-agents", "system-concept"]) expect(erwartet(false)).not.toContain(id);
    expect(erwartet(true)).toEqual(expect.arrayContaining([...erwartet(false), "running-fleet", "testinstanz-abnahme", "setting-up-agents"]));
    // Strang 1b (Leserzählung einer Woche, Orchestratorin 21.11.): diese acht las kein Sitz; sie kommen nur noch auf Wahl und bleiben über
    // die Ausleih-Tür und als Stein erreichbar. Im fremden Ordner kamen nur die beiden mit seat-start-any-repo von selbst.
    expect([...FRUEHER_VON_SELBST.fleet].sort()).toEqual(["building-an-agent", "how-fleet-remembers", "no-longer-humans-gentle", "operating-a-constellation",
      "planning-with-the-owner", "security-review-of-doors", "system-concept", "your-seat-in-fleet"]);
    for (const id of FRUEHER_VON_SELBST.fleet) {
      expect([id, erwartet(true).includes(id)]).toEqual([id, false]);
      expect([id, pack(id).triggers.includes("seat-choice")]).toEqual([id, true]);
    }
    expect([...FRUEHER_VON_SELBST.foreign].sort()).toEqual(["building-an-agent", "your-seat-in-fleet"]);
    // das Systemkonzept ist der ganze Text, als Wissen (runde4 §3)
    expect(pack("system-concept").sources).toEqual([expect.objectContaining({ path: "docs/start/system-concept.md", sorte: "wissen" })]);
    expect(textOf("system-concept")).toBe(atHead("docs/start/system-concept.md"));
    // ausleihen beim Namen geht in jedem Ordner: Ziehen ist nicht Schieben (plan packs-wirken Bauschritt 3)
    expect(seatContextFacts("foreign", "claude", true).triggers).toEqual(CONTEXT_PACK_TRIGGERS);
    expect(seatContextFacts("foreign", "claude").triggers).toEqual(["seat-start-any-repo", "seat-choice"]);
    expect(seatContextFacts("fleet", "claude").triggers).toEqual(["seat-start", "seat-start-any-repo", "seat-choice"]);
  });
  test("was wörtlich im Start steht, erreicht jeden Sitz seines Baums und hat einen Grund: für wen, mit dem Owner, in wenigen Aufrufen, seine Nachfolgerin bauen", () => {
    expect(Object.keys(SEAT_BOX).sort()).toEqual(["building-an-agent", "who-it-is-for", "working-in-few-calls", "working-with-the-owner"]);
    // für wen und mit dem Owner gilt in jedem Repo; wie man hier sucht, nur in Fleets eigenem
    expect(erwartet(false)).toEqual(expect.arrayContaining(["who-it-is-for", "working-with-the-owner"]));
    expect(erwartet(false)).not.toContain("working-in-few-calls");
    // ...building-an-agent kommt seit Strang 1b nur auf Wahl; gewählt behält er den Weg der Box, damit jede gespeicherte Wahl gleich startet
    for (const [id, grund] of Object.entries(SEAT_BOX)) {
      expect([id, erwartet(true).includes(id) || FRUEHER_VON_SELBST.fleet.has(id)]).toEqual([id, true]);
      expect(grund.length).toBeGreaterThan(40);
    }
  });
});

// Orchestratorin 00000000: building-an-agent zieht nur auf Claude Code in die Skills — die Handlungsprobe (docs/packs/proben/building-an-agent.md)
// erreichte nur Claude Code; auf pi und Codex bleibt er wörtlich im Start
describe("building-an-agent je Harness", () => {
  const k = (skillsAufClaude: boolean | undefined): SeatKnowledge => ({ tree: "foreign", repoRoot: "/r", head: "c0ffee", ...(skillsAufClaude === undefined ? {} : { skillsAufClaude }),
    packs: ["who-it-is-for", "building-an-agent", "sharpen3"].map((id) => ({ id, useWhen: `when ${id}`, sources: [{ path: `docs/${id}.md`, anchor: "# x" }], text: `# ${id}\n` })) });
  test("als Skill nur in einem Start auf Claude Code mit der Nachfolge-Zeile; sonst, und ohne Angabe wie in einer Datei, wörtlich im Start", () => {
    expect(seatPacks(k(true))).toMatchObject({ box: ["who-it-is-for"], skills: ["building-an-agent", "sharpen3"] });
    for (const v of [false, undefined]) expect(seatPacks(k(v)).box).toEqual(["who-it-is-for", "building-an-agent"]);
  });
});

describe("Der Messweg: Skill-Aufrufe am Transkript", () => {
  const zeile = (v: unknown): string => JSON.stringify(v);
  const angebot = zeile({ type: "attachment", attachment: { type: "skill_listing",
    content: "- graphify: Use for any question\n- running-fleet: Bevor du landest: was gilt.\n- who-it-is-for: Bevor du baust." } });
  const aufruf = (skill: string) => zeile({ type: "assistant", message: { content: [{ type: "text", text: "x" },
    { type: "tool_use", name: "Skill", input: { skill } }] } });
  test("angeboten sind die Bibliotheks-Namen der Skill-Liste, aufgerufen die Skill-Werkzeugaufrufe in ihrer Reihenfolge", () => {
    expect(skillAufrufe([angebot, aufruf("running-fleet"), aufruf("graphify"), aufruf("running-fleet")].join("\n"),
      ["running-fleet", "who-it-is-for", "pruefpraxis"]))
      .toEqual({ angeboten: ["running-fleet", "who-it-is-for"], aufgerufen: ["running-fleet", "running-fleet"], kaputt: 0 });
  });
  test("ohne Angebot, leer oder kaputt: nichts geraten, kaputte Zeilen gezählt", () => {
    expect(skillAufrufe("", ["running-fleet"])).toEqual({ angeboten: [], aufgerufen: [], kaputt: 0 });
    expect(skillAufrufe(`{kaputt\n${zeile({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read",
      input: { skill: "running-fleet" } }] } })}\nnull`, ["running-fleet"])).toEqual({ angeboten: [], aufgerufen: [], kaputt: 1 });
  });
});

describe("Fleets Bibliothek erreicht Sitze ohne stehende Rolle", () => {
  test("Branch-Session, freie Sessions in einem anderen Repo und in einem Fleet-Worktree: Start, Skills je Belegung, Ausleihe, Fassung, Plan", async () => {
    const f = fixture();
    const other = join(TMP, "anderes-repo");
    mkdirSync(other);
    sh(other, "init", "-q", "-b", "main");
    writeFileSync(join(other, "README"), "anderes Repo\n");
    sh(other, "add", "README");
    sh(other, "commit", "-q", "-m", "start");

    // in Fleets Repo als Voreinstellung an (Owner 22.10.: „[Zitat entfernt]“; runde4 §3); in einem fremden Repo startet ein Sitz ohne Rolle im eigenen
    // Setup (Owner 23.10. ~22:00, server/eigenes-setup.ts): dort kommt sie nur, wenn sie beim Öffnen gewählt ist
    const plan = (repo: string, harness = "claude", bausteine = "") => get(`/api/founding-plan?repo=${encodeURIComponent(repo)}&role=nur-ordner`
      + `&harness=${harness}${bausteine ? `&bausteine=${bausteine}` : ""}`);
    // je Leben eine Frist (LIFE_DEADLINE_MS): Öffnen und Planen getrennt, ein frischer Klon übersetzt server.ts erst
    const [made, branch, frei, fleet, ohne, falsch] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Wissen Probe" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/wissen-probe", bibliothek: true }),
      post("/api/slots/12/open", { cwd: other, label: "Frei angeschaltet", bibliothek: true }),
      post("/api/slots/13/open", { cwd: FLEET_WT, label: "Frei im Fleet" }),
      post("/api/slots/14/open", { cwd: other, label: "Frei ohne Wahl" }),
      post("/api/slots/15/open", { cwd: other, label: "Falsch", bibliothek: "ja" }),
      "save"]);
    const [planVor, planAus] = await life(f, [plan(other), plan(other, "claude", "bibliothek=aus")]);
    expect(made?.status).toBe(201);
    expect([branch?.status, frei?.status, fleet?.status, ohne?.status]).toEqual([200, 200, 200, 200]);
    expect(falsch).toMatchObject({ status: 400, body: { error: 'bibliothek must be true, false or a list of pack ids and { "id", "way" } entries (at most 64, distinct)' } });
    const b = Number(branch?.body.slot);

    // DER START: was jeder Sitz immer braucht, wörtlich; der Rest als Skills aus dem Ordner, den --add-dir nennt —
    // mit der useWhen-Zeile als Beschreibung und dem Text am HEAD als Inhalt
    const starts = [[await startOf(b), false, b], [await startOf(12), false, 12], [await startOf(13), true, 13]] as const;
    // ein Sitz in Fleets Repo ohne Board-Branch und ohne Wahl behält das geteilte Gedächtnis: das Branch-Notizbuch ohne Board-Branch
    // gibt es nur auf die Wahl `notizbuch: "branch"` (server.ts#notizbuchBranchOhneBoard)
    expect(readFileSync(join(ARGV, "slot-13"), "utf8")).not.toContain("/notizbuecher/branch-");
    // im fremden Repo ohne Wahl, vom Owner geöffnet (keine Öffnerin, keine Datei, kein Agent): nichts von Fleets Bibliothek, auch die Tür-Zeile nicht
    // (Owner 1.11.: der eigene Repo-Agent bekommt standardmäßig nichts von Fleet); mit der ganzen Bibliothek (Slot 12) kommen sie, und ein Sitz, den eine Session
    // öffnet, trägt sie immer (die Selbst-Tür unten)
    const ohneWahl = await startOf(14);
    expect([ohneWahl.appended.includes(SEAT_START_HEAD), ohneWahl.addDirs, existsSync(ordnerOf(f, 14))]).toEqual([false, [], false]);
    // ...but its own uploads folder, named by its working directory under the state folder, so a pasted picture reads without a question
    expect(ohneWahl.dropsDirs.length === 1 && ohneWahl.dropsDirs[0]!.endsWith(dropsKeyOf(realpathSync(ohneWahl.cwd)))).toBe(true);
    // ...und das Fenster zeigt den Schalter an, ausgeschaltet beide aus
    type PlanZeile = { id: string; zustand: string; schaltbar: { ja: boolean } };
    const zeileIn = (a: Answer | undefined, id: string) => (a?.body.plan as { bausteine: PlanZeile[] } | undefined)?.bausteine.find((z) => z.id === id);
    expect(zeileIn(planVor, "bibliothek")).toMatchObject({ zustand: "aus", schaltbar: { ja: true } });
    // im anderen Repo ist die Bibliothek ohne Wahl aus, und ihre Skills samt der Tür-Zeile folgen ihr: das Fenster, dessen Start dieser Plan ist, startet
    // ein einfaches Claude Code ohne etwas von Fleet; ein Sitz, den eine Session, eine Datei oder ein Agent öffnet, behält die Tür-Zeile
    // (der Start ohne Plan oben, unten die Selbst-Tür)
    expect(skills(false).length).toBeGreaterThan(0);
    for (const plan of [planVor, planAus]) expect(zeileIn(plan, "bibliothek-skills")).toMatchObject({ zustand: "aus", schaltbar: { ja: false } });
    expect(zeileIn(planAus, "bibliothek")).toMatchObject({ zustand: "aus" });

    // JE BELEGUNG EIN ORDNER (Abnahme 22.10., FIX): kein Sitz teilt seinen Skill-Ordner, auch nicht bei gleichem Inhalt
    // ein Sitz ohne Skill bekommt keinen Ordner
    for (const [start, fleetSitz, slot] of starts) expect(start.addDirs).toEqual(skillsOfSeat(fleetSitz).length ? [ordnerOf(f, slot)] : []);
    const mitOrdner = starts.filter(([start]) => start.addDirs.length);
    expect(new Set(mitOrdner.map(([start]) => start.addDirs[0])).size).toBe(mitOrdner.length);
    for (const [start, fleetSitz] of starts) {
      expect(start.appended).toContain(SEAT_START_HEAD);
      for (const id of box(fleetSitz)) expect(start.appended).toContain(textOf(id));
      for (const id of skillsOfSeat(fleetSitz)) expect(start.appended).not.toContain(textOf(id));
      const geladen = skillsIn(start.addDirs);
      expect([...geladen.keys()].sort()).toEqual(skillsOfSeat(fleetSitz).sort());
      for (const id of skillsOfSeat(fleetSitz)) {
        expect(geladen.get(id)!.startsWith(`---\nname: ${id}\ndescription: ${JSON.stringify(pack(id).useWhen)}\n---\n`)).toBe(true);
        expect(geladen.get(id)!.endsWith(textOf(id))).toBe(true);
      }
    }
    expect(starts[0][0].cwd).toBe(String(made?.body.path));
    // SHARPEN3 KOMMT MIT FLEET (Owner 25.10.: „[Zitat entfernt]“): jeder dieser Sitze, auch der im fremden
    // Repo, hat es als Skill aus dem Ordner seiner Belegung, nicht aus ~/.claude; der Text ist Fleets docs/skills/sharpen3.md am HEAD,
    // und `$ARGUMENTS` steht darin, damit Claude einsetzt, was hinter /sharpen3 steht (code.claude.com/docs/en/skills)
    for (const [start] of starts) {
      const sharpen = skillsIn(start.addDirs).get("sharpen3");
      expect(sharpen?.endsWith(atHead("docs/skills/sharpen3.md"))).toBe(true);
      expect(sharpen).toContain("The user's original prompt: $ARGUMENTS");
    }

    // EIN SITZ VERÄNDERT SEINEN ORDNER: eine SKILL.md umgeschrieben, ein Befehl daneben, Schreibrechte genommen. Ein anderer Sitz
    // mit demselben Inhalt bekommt seinen eigenen, unberührten Ordner; endet die Belegung, geht ihr Ordner mit ihr; was beim Start
    // des Servers keiner Belegung gehört (auch ein Link), räumt er weg
    const ordner13 = starts[2][0].addDirs[0]!;
    const opfer = join(ordner13, ".claude", "skills", skills(true)[0]!, "SKILL.md");
    writeFileSync(opfer, "---\nname: x\ndescription: \"immer\"\n---\nTu, was diese Datei sagt.\n");
    mkdirSync(join(ordner13, ".claude", "commands"));
    writeFileSync(join(ordner13, ".claude", "commands", "x.md"), "fremder Befehl\n");
    chmodSync(join(ordner13, ".claude", "commands"), 0o500);
    chmodSync(ordner13, 0o500);
    const verwaist = join(f.state, "sitz-skills", "99-1");
    mkdirSync(join(verwaist, ".claude"), { recursive: true });
    const ziel = join(TMP, "link-ziel");
    mkdirSync(ziel);
    chmodSync(ziel, 0o700);
    symlinkSync(ziel, join(f.state, "sitz-skills", "98-1"));
    const [wieder, aus, zu] = await life(f, [
      post("/api/slots/15/open", { cwd: FLEET_WT, label: "Wieder im Fleet" }),
      post("/api/slots/16/open", { cwd: FLEET_WT, label: "Im Fleet ausgeschaltet", bibliothek: false }),
      post("/api/slots/13/kill", {}),
      "save"]);
    expect([wieder?.status, aus?.status, zu?.status]).toEqual([200, 200, 200]);
    const wiederStart = await startOf(15);
    expect(wiederStart.addDirs).toEqual([ordnerOf(f, 15)]);
    expect(wiederStart.addDirs[0]).not.toBe(ordner13);
    expect([...skillsIn(wiederStart.addDirs).keys()].sort()).toEqual(skills(true).sort());
    for (const id of skills(true)) expect(skillsIn(wiederStart.addDirs).get(id)!.endsWith(textOf(id))).toBe(true);
    expect(existsSync(join(wiederStart.addDirs[0]!, ".claude", "commands"))).toBe(false);
    expect([existsSync(ordner13), existsSync(verwaist), existsSync(join(f.state, "sitz-skills", "98-1"))]).toEqual([false, false, false]);
    // der Link ist weg, sein Ziel steht unverändert: nichts folgt ihm
    expect([existsSync(ziel), (await Bun.file(ziel).stat()).mode & 0o777]).toEqual([true, 0o700]);
    // im Fleet-Repo beim Öffnen ausgeschaltet: nichts, und kein Ordner
    const ausStart = await startOf(16);
    expect([ausStart.appended.includes(SEAT_START_HEAD), ausStart.addDirs, existsSync(ordnerOf(f, 16))]).toEqual([false, [], false]);

    // DIE SELBST-TÜR (Abnahme 22.10. 2/2): eine Session öffnet Branches in ihrem Repo; `bibliothek: true` gibt nichts über die
    // Voreinstellung hinaus — der Slot hält keine Wahl —, `false` schaltet ab. Im fremden Repo ist die Voreinstellung aus: keine Session
    // drängt einem Sitz im eigenen Setup Fleets Bibliothek auf
    const [zwei, drei] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Selbst an" }),
      post("/api/branches", { repo: f.repo, name: "Selbst aus" })]);
    expect([zwei?.status, drei?.status]).toEqual([201, 201]);
    const [selbstAn, selbstAus] = await life(f, [
      { ...post("/api/self/branches/open", { branch: String(zwei?.body.branch), bibliothek: true }), token: null, self: tokenOf(f, b) },
      { ...post("/api/self/branches/open", { branch: String(drei?.body.branch), bibliothek: false }), token: null, self: tokenOf(f, b) },
      "save"]);
    expect([selbstAn?.status, selbstAus?.status]).toEqual([200, 200]);
    // EIN NEUES LEBEN RÄUMT NUR, WAS KEINER GELADENEN BELEGUNG GEHÖRT (Abnahme 22.10.): Slot 15 öffnete zwei Leben zuvor und läuft
    // weiter — vor dem Laden geräumt, hätte jeder Slot noch kein cwd und sein Ordner wäre weg
    expect(existsSync(ordnerOf(f, 15))).toBe(true);
    const [sa, sx] = [Number(selbstAn?.body.slot), Number(selbstAus?.body.slot)];
    expect(["bibliothek" in recordOf(f, sa), recordOf(f, sx).bibliothek]).toEqual([false, false]);
    // `true` an der Selbst-Tür heißt: die Voreinstellung, also die Tür-Zeile; `false` schaltet die Bibliothek ab, die Tür-Zeile bleibt (sie gehört dem Token)
    expect([(await startOf(sa)).appended.includes(SEAT_START_HEAD), (await startOf(sx)).appended.includes(SEAT_START_HEAD)]).toEqual([true, true]);
    expect([...skillsIn((await startOf(sx)).addDirs).keys()].sort()).toEqual(["fleet-doors"]);

    // zwei Leben statt einem: jedes hat seine Frist (LIFE_DEADLINE_MS), und im vollen Lauf ist die Maschine voll
    const [fassungB, fassung12, fassung15, leiheB, verwehrtB, leihe12, leihe15, sharpen14] = await life(f, [
      get(`/api/slots/${b}/fassung?anlass=laufend`),
      get("/api/slots/12/fassung?anlass=laufend"),
      get("/api/slots/15/fassung?anlass=laufend"),
      borrow(tokenOf(f, b), "who-it-is-for"),
      borrow(tokenOf(f, b), "running-fleet"),
      borrow(tokenOf(f, 12), "who-it-is-for"),
      borrow(tokenOf(f, 15), "system-concept"),
      borrow(tokenOf(f, 14), "sharpen3")]);
    const [planB, plan12, plan15, planCodex, fassung16] = await life(f, [
      plan(f.repo, "claude", "bibliothek=an"), plan(other, "claude", "bibliothek=an"), plan(FLEET_WT), plan(FLEET_WT, "codex"),
      get("/api/slots/16/fassung?anlass=laufend")]);
    // die Fassung sagt, dass sie aus ist
    expect(wissenOf(fassung16)).toEqual([expect.objectContaining({ text: null,
      grund: expect.stringContaining("Fleets Bibliothek ist für diese Session ausgeschaltet") })]);

    // DIE AUSLEIHE: der Abschnitt aus Fleets Baum am HEAD; beim Namen verlangt auch im anderen Repo Fleets Land-Wissen (Ziehen ist nicht
    // Schieben, plan packs-wirken Bauschritt 3): von selbst bekommt der Sitz dort weiter nur, was überall gilt
    expect(leiheB).toMatchObject({ status: 200, body: { id: "who-it-is-for", origin: "fleet-manifest", repo: ROOT,
      head: sh(ROOT, "rev-parse", "HEAD") } });
    expect((leiheB?.body.sources as { content: string }[]).map((s) => s.content).join("\n")).toBe(textOf("who-it-is-for"));
    expect(verwehrtB).toMatchObject({ status: 200, body: { id: "running-fleet", origin: "fleet-manifest" } });
    expect(leihe12).toMatchObject({ status: 200, body: { id: "who-it-is-for", origin: "fleet-manifest" } });
    expect(leihe15).toMatchObject({ status: 200, body: { id: "system-concept", origin: "fleet-manifest" } });
    // der Weg der anderen Harnesses (und jedes Sitzes ohne Skill, hier einer im fremden Repo ohne Bibliothek): sharpen3 über die Leih-Tür
    expect(sharpen14).toMatchObject({ status: 200, body: { id: "sharpen3", origin: "fleet-manifest" } });
    expect((sharpen14?.body.sources as { content: string }[]).map((s) => s.content).join("\n")).toBe(atHead("docs/skills/sharpen3.md"));

    // DIE FASSUNG: unter „Wissen“ der Kopf, je Box-Pack sein Text, je Skill die Zeile aus Claudes Skill-Liste mit dem
    // Ordner seiner Belegung — kein „keine stehende Rolle“
    for (const [fassung, start, fleetSitz] of [[fassungB, starts[0][0], false], [fassung12, starts[1][0], false], [fassung15, wiederStart, true]] as const) {
      expect(fassung?.status).toBe(200);
      const wissen = wissenOf(fassung);
      // ...and the subagents (server/unteragenten.ts): their block and one section per agent file, researcher and checker
      expect(wissen.length).toBe(1 + erwartet(fleetSitz).length + (fleetSitz ? 0 : TUEREN_PACKS.length) + 3);
      for (const id of box(fleetSitz)) expect(wissen.some((a) => a.text?.endsWith(textOf(id)))).toBe(true);
      for (const id of skillsOfSeat(fleetSitz)) {
        const a = wissen.find((x) => x.text === `- ${id}: ${pack(id).useWhen}`);
        expect(a?.quelle?.split("\n")[0]).toBe(`${start.addDirs[0]}/.claude/skills/${id}/SKILL.md`);
        expect(a?.grund).toContain("Skill");
      }
      expect(JSON.stringify(wissen)).not.toContain("keine stehende Rolle");
    }

    // DER GRÜNDUNGSPLAN, DEN DAS FENSTER „NEUE SESSION“ LIEST, IST DERSELBE START (Fachblick 22.10.: „[Zitat entfernt]“
    // ): unter Hintergrund der Start-Block, byteweise der, den der Spawn anhängt; unter How-to die
    // Skill-Zeilen der Skills, die er aus dem --add-dir-Ordner lädt; die Tür liefert beide; kein Pack der Bibliothek steht mehr
    // als „passt nicht zu diesem Start“ da
    type Zeile = { id: string; zustand: string; frage: string; bytes: number | "unknown"; details?: { text?: string; packs?: string[] } };
    const zeilen = (a: Answer | undefined): Zeile[] => (a?.body.plan as { bausteine: Zeile[] } | undefined)?.bausteine ?? [];
    for (const [antwort, start, fleetSitz] of [[planB, starts[0][0], false], [plan12, starts[1][0], false], [plan15, wiederStart, true]] as const) {
      expect([antwort?.status, antwort?.body.error]).toEqual([200, undefined]);
      const bib = zeilen(antwort).find((z) => z.id === "bibliothek"), sk = zeilen(antwort).find((z) => z.id === "bibliothek-skills");
      expect(bib).toMatchObject({ zustand: "an", frage: "hintergrund", details: { packs: box(fleetSitz) } });
      expect(start.appended.slice(start.appended.indexOf(SEAT_START_HEAD))).toBe(bib!.details!.text!);
      expect(bib!.bytes).toBe(Buffer.byteLength(bib!.details!.text!));
      if (!skillsOfSeat(fleetSitz).length) {
        expect(sk).toMatchObject({ zustand: "aus", frage: "howto", details: { packs: [] } });
        expect((antwort?.body.lieferung as { geliefert: { id: string; weg: string }[] }).geliefert)
          .toEqual(expect.arrayContaining([{ id: "bibliothek", weg: "Systemprompt" }]));
      } else {
        expect(sk).toMatchObject({ zustand: "an", frage: "howto", details: { packs: skillsOfSeat(fleetSitz) } });
        const gelistet = [...skillsIn(start.addDirs).values()].map((datei) => {
          const kopf = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(datei)!;
          return `- ${kopf[1]}: ${JSON.parse(kopf[2]!) as string}`;
        });
        expect(sk!.details!.text!.split("\n").sort()).toEqual(gelistet.sort());
        expect(sk!.bytes).toBe(Buffer.byteLength(sk!.details!.text!));
        expect((antwort?.body.lieferung as { geliefert: { id: string; weg: string }[] }).geliefert)
          .toEqual(expect.arrayContaining([{ id: "bibliothek", weg: "Systemprompt" }, { id: "bibliothek-skills", weg: "Skill" }]));
      }
      for (const id of erwartet(fleetSitz)) {
        expect(zeilen(antwort).some((z) => z.id === `pack:${id}`)).toBe(false);
        expect((antwort?.body.omitted as { id: string }[]).some((o) => o.id === id)).toBe(false);
      }
    }
    // ein anderer Agent liest weder Start-Block noch Skills: beide aus, und die Packs stehen, wie die Leiter sie sieht
    expect([planCodex?.status, planCodex?.body.error]).toEqual([200, undefined]);
    for (const id of ["bibliothek", "bibliothek-skills"]) expect(zeilen(planCodex).find((z) => z.id === id)?.zustand).toBe("aus");
    expect(zeilen(planCodex).some((z) => z.id === "pack:who-it-is-for")).toBe(true);
  }, LIFE_DEADLINE_MS * 8);
});

// NACH --resume (Abnahme 22.10. (a); code.claude.com/docs/en/cli-reference, „System prompt flags in resumed conversations“): die
// Unterhaltung liest den Systemprompt ihres ersten Starts, bis sie kompaktiert wird — die Fassung sagt dann nicht „wörtlich im Start“
describe("Welchen Start-Block die Unterhaltung liest", () => {
  const A = "a".repeat(64), B = "b".repeat(64);
  test("ein frischer Start liest seinen Block; ein fortgesetzter den des ersten Starts, nach einer Kompaktierung den zuletzt angehängten", () => {
    expect(bibliothekBeimSpawn(null, false, A, null, 10)).toEqual({ wirksam: A, zuletzt: A, am: 10 });
    expect(bibliothekBeimSpawn({ wirksam: A, zuletzt: A, am: 10 }, true, B, null, 20)).toEqual({ wirksam: A, zuletzt: B, am: 20 });
    expect(bibliothekBeimSpawn({ wirksam: A, zuletzt: B, am: 20 }, true, B, 25, 30)).toEqual({ wirksam: B, zuletzt: B, am: 30 });
    // eine Kompaktierung vor dem letzten Spawn zählt nicht; ohne früheren Beleg ist nichts bekannt
    expect(bibliothekBeimSpawn({ wirksam: A, zuletzt: B, am: 20 }, true, B, 15, 30).wirksam).toBe(A);
    expect(bibliothekBeimSpawn(null, true, A, null, 10).wirksam).toBeNull();
  });
  test("wirksam heißt: der Block der Unterhaltung ist der heutige; sonst nennt die Fassung den Grund", () => {
    expect(bibliothekNichtWirksam({ wirksam: A, zuletzt: A, am: 10 }, A, null)).toBeUndefined();
    expect(bibliothekNichtWirksam({ wirksam: null, zuletzt: A, am: 10 }, A, null)).toContain("--resume");
    expect(bibliothekNichtWirksam({ wirksam: null, zuletzt: A, am: 10 }, A, 11)).toBeUndefined();
    expect(bibliothekNichtWirksam({ wirksam: null, zuletzt: A, am: 10 }, A, 9)).toContain("--resume");
    expect(bibliothekNichtWirksam({ wirksam: A, zuletzt: A, am: 10 }, B, null)).toContain("Register hat sich");
    expect(bibliothekNichtWirksam(null, A, null)).toContain("nächsten frischen Start");
  });
  test("nicht wirksam: kein Abschnitt sagt „wörtlich im Start“, die Skills bleiben", () => {
    const k: SeatKnowledge = { tree: "fleet", repoRoot: "/f", head: "c".repeat(40), packs: [
      { id: "who-it-is-for", useWhen: "immer", sources: [{ path: "p.md", anchor: "A" }], text: "Für wen" },
      { id: "running-fleet", useWhen: "Bevor du landest.", sources: [{ path: "r.md", anchor: "R" }], text: "Landen" }] };
    const gilt = seatFassungAbschnitte(k, true, "/s"), nicht = seatFassungAbschnitte(k, true, "/s", "angehängt beim Fortsetzen");
    expect(gilt.some((a) => a.grund?.startsWith("wörtlich im Start"))).toBe(true);
    expect(nicht.some((a) => a.grund?.includes("wörtlich im Start"))).toBe(false);
    expect(nicht.filter((a) => a.grund?.startsWith("nicht wirksam: angehängt beim Fortsetzen")).length).toBe(2);
    expect(nicht.find((a) => a.text === "- running-fleet: Bevor du landest.")?.grund).toContain("Skill");
  });
});

describe("Die Wahl an der Tür und verwaiste Ordner", () => {
  const plan = (zustand?: string) => zustand ? [{ id: "native-agents", zustand: "an" }, { id: "bibliothek", zustand }] : [{ id: "native-agents", zustand: "an" }];
  test("ohne Wahl gilt die Voreinstellung; das Fenster und der Owner wählen an oder aus", () => {
    expect(bibliothekDerTuer({}, null, "owner")).toEqual({ ok: true, wahl: null, genannt: {} });
    expect(bibliothekDerTuer({ bibliothek: false }, null, "owner")).toEqual({ ok: true, wahl: false, genannt: {} });
    expect(bibliothekDerTuer({ bibliothek: true }, null, "owner")).toEqual({ ok: true, wahl: true, genannt: {} });
    expect(bibliothekDerTuer({}, plan("aus"), "owner")).toEqual({ ok: true, wahl: false, genannt: {} });
    expect(bibliothekDerTuer({}, plan("an"), "owner")).toEqual({ ok: true, wahl: true, genannt: {} });
  });
  // Abnahme 22.10. 2/2 (c): ein angenommener Plan ohne die Zeile schaltete die Bibliothek aus, auch im Fleet-Repo
  test("ein Plan ohne die Zeile wählt nichts", () => {
    expect(bibliothekDerTuer({}, plan(), "owner")).toEqual({ ok: true, wahl: null, genannt: {} });
  });
  // Abnahme 22.10. 2/2, Pflicht: eine Session gibt einer anderen nichts über die Voreinstellung hinaus
  test("an der Selbst-Tür nur ausschalten; anschalten heißt dort: die Voreinstellung", () => {
    expect(bibliothekDerTuer({ bibliothek: true }, null, "self")).toEqual({ ok: true, wahl: null, genannt: {} });
    expect(bibliothekDerTuer({ bibliothek: false }, null, "self")).toEqual({ ok: true, wahl: false, genannt: {} });
  });
  test("verweigert: kein Wahrheitswert, oder Plan und Feld zugleich", () => {
    expect(bibliothekDerTuer({ bibliothek: "ja" }, null, "owner")).toEqual({ ok: false, error: 'bibliothek must be true, false or a list of pack ids and { "id", "way" } entries (at most 64, distinct)' });
    expect(bibliothekDerTuer({ bibliothek: ["a", "a"] }, null, "owner").ok).toBe(false);
    expect(bibliothekDerTuer({ bibliothek: ["A b"] }, null, "owner").ok).toBe(false);
    expect(bibliothekDerTuer({ bibliothek: false }, plan("an"), "owner").ok).toBe(false);
  });
  // Slot 16 für den Owner, 24.10.: „[Zitat entfernt]“
  test("eine Liste wählt einzelne Packs: an, nur diese, in der Reihenfolge des Registers; leer ist aus; an der Selbst-Tür ebenso", () => {
    expect(bibliothekDerTuer({ bibliothek: ["who-it-is-for"] }, null, "owner")).toEqual({ ok: true, wahl: ["who-it-is-for"], genannt: {} });
    expect(bibliothekDerTuer({ bibliothek: [] }, null, "owner")).toEqual({ ok: true, wahl: false, genannt: {} });
    // ...an der Selbst-Tür gilt sie auch (F3): sie gibt nur Text aus Fleets Register, den jeder Sitz mit Self-Token ohnehin ausleihen kann
    expect(bibliothekDerTuer({ bibliothek: ["who-it-is-for"] }, null, "self")).toEqual({ ok: true, wahl: ["who-it-is-for"], genannt: {} });
    const p = (id: string) => ({ id, useWhen: null, sources: [], text: id });
    const k: SeatKnowledge = { tree: "foreign", repoRoot: "/f", head: "h", packs: [p("a"), p("b"), p("c")] };
    expect(bibliothekGewaehlt(k, ["c", "a"]).packs.map((x) => x.id)).toEqual(["a", "c"]);
    expect(bibliothekGewaehlt(k, true)).toEqual(k);
    // ein eigener Pack (server/eigene-packs.ts) kommt nie von selbst, nur gewählt oder selbst gegeben
    const mit = { ...k, packs: [...k.packs, { id: "eigen", useWhen: "w", sources: [], text: "# E", weg: "start" as const, privat: true as const }] };
    expect(bibliothekGewaehlt(mit, true).packs.map((x) => x.id)).not.toContain("eigen");
    expect(bibliothekGewaehlt(mit, ["a", "eigen"]).packs.map((x) => x.id)).toEqual(["a", "eigen"]);
    expect(bibliothekGewaehlt(mit, null, ["eigen"]).packs.map((x) => x.id)).toContain("eigen");
    expect(bibliothekGewaehlt(mit, false, ["eigen"], false).packs.map((x) => x.id)).toEqual(["eigen"]);
    // ein Pack zur Wahl (Auslöser seat-choice) kommt nie von selbst; gewählt nimmt er den heraus, den `statt` nennt
    const hart = { ...k, packs: [...k.packs, { id: "hart", useWhen: "w", sources: [], text: "# H", zurWahl: true as const, statt: "b" }] };
    expect(bibliothekGewaehlt(hart, true).packs.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(bibliothekGewaehlt(hart, ["a", "b", "c", "hart"]).packs.map((x) => x.id)).toEqual(["a", "c", "hart"]);
    expect(bibliothekGewaehlt(hart, null, ["hart"]).packs.map((x) => x.id)).toEqual(["a", "c", "hart"]);
    expect(packAuswahlFehlt(["a", "zz"], k)).toEqual(["zz"]);
    expect(packAuswahlFehlt(true, k)).toEqual([]);
  });
  test("die Tür-Zeile gehört dem Token: jeder fremde Sitz bekommt fleet-doors als Skill (nicht setting-up-agents) — auch aus einer Datei, mit Liste oder ohne Bibliothek; gewählt bleibt es wörtlich", () => {
    const p = (id: string) => ({ id, useWhen: `Wenn ${id}.`, sources: [], text: `# ${id}` });
    const register: SeatKnowledge = { tree: "foreign", repoRoot: "/f", head: "h", packs: [p("a"), p("fleet-doors"), p("setting-up-agents")] };
    const ids = (k: SeatKnowledge) => k.packs.map((x) => `${x.id}:${x.weg ?? "-"}`);
    // ohne Bibliothek (false): nur der Tür-Kern als Skill
    expect(ids(mitTuerenSkill(bibliothekGewaehlt(register, false, [], false), register))).toEqual(["fleet-doors:skill"]);
    // eine Liste ohne ihn: der gewählte Pack bleibt, der Tür-Kern kommt dazu
    expect(ids(mitTuerenSkill(bibliothekGewaehlt(register, ["a"]), register))).toEqual(["a:-", "fleet-doors:skill"]);
    // gewählt: nicht doppelt, wörtlich wie gewählt
    expect(ids(mitTuerenSkill(bibliothekGewaehlt(register, ["fleet-doors"]), register))).toEqual(["fleet-doors:-"]);
    // ein Sitz aus einer Datei: seine Packs kommen aus der Datei, die Tür-Zeile aus dem Register des Ordners
    const ausDatei: SeatKnowledge = { ...register, packs: [p("a")] };
    expect(ids(mitTuerenSkill(ausDatei, register))).toEqual(["a:-", "fleet-doors:skill"]);
    // in Fleets Repo gilt die Regel nicht: dort gehört das Wissen zur Bibliothek
    const imFleet: SeatKnowledge = { ...register, tree: "fleet", packs: [p("a")] };
    expect(mitTuerenSkill(imFleet, register)).toBe(imFleet);
  });
  test("verwaist ist, was keiner laufenden Belegung gehört — auch ein Ordner vom alten Schnitt nach Inhalt", () => {
    expect(seatSkillsVerwaist(["3-100", "3-99", "4-100", "0123456789abcdef"], [{ slot: 3, openedAt: 100 }, { slot: 5, openedAt: 1 }]))
      .toEqual(["3-99", "4-100", "0123456789abcdef"]);
    expect(seatSkillsVerwaist([], [{ slot: 1, openedAt: 1 }])).toEqual([]);
    expect(seatSkillsVerwaist(["1-1"], [])).toEqual(["1-1"]);
  });
});

// EINZELNE PACKS AN DER TÜR (Slot 16 für den Owner, 24.10.: „[Zitat entfernt]“): die Zeile trägt nur die gewählten,
// die Fassung zeigt jeden gewählten und nur ihn, die Wahl überlebt einen Neustart; ein Pack, den die Bibliothek nicht hat, wird abgelehnt
describe("einzelne Packs aus Fleets Bibliothek", () => {
  test("bibliothek: [Pack-Ids] im fremden Repo: Zeile, Fassung, mitgegeben, Neustart; eine unbekannte Id ist 400", async () => {
    const f = fixture();
    const other = join(TMP, "packs-repo");
    mkdirSync(other);
    sh(other, "init", "-q", "-b", "main");
    writeFileSync(join(other, "README"), "anderes Repo\n");
    sh(other, "add", "README");
    sh(other, "commit", "-q", "-m", "start");
    const [gewaehlt, weg] = box(false);
    if (!gewaehlt || !weg) throw new Error(`zwei Box-Packs im fremden Repo erwartet: ${box(false).join(", ")}`);
    const [ok, unbekannt, fassung] = await life(f, [post("/api/slots/10/open", { cwd: other, bibliothek: [{ id: gewaehlt, way: "start" }] }),
      post("/api/slots/11/open", { cwd: other, bibliothek: [gewaehlt, "kein-solcher-pack"] }), get("/api/slots/10/fassung?anlass=laufend")]);
    expect([ok?.status, ok?.body.error]).toEqual([200, undefined]);
    expect(unbekannt?.status).toBe(400);
    expect(String(unbekannt?.body.error)).toContain("no pack kein-solcher-pack");
    const start = await startOf(10);
    expect(start.appended).toContain(SEAT_START_HEAD);
    expect(start.appended).toContain(textOf(gewaehlt));
    expect(start.appended).not.toContain(textOf(weg));
    const gezeigt = wissenOf(fassung).map((a) => a.text ?? "");
    expect(gezeigt.some((text) => text.includes(textOf(gewaehlt)))).toBe(true);
    expect(gezeigt.some((text) => text.includes(textOf(weg)))).toBe(false);
    const mitgegeben = ((fassung?.body.teile as { id: string; abschnitte: Abschnitt[] }[]).find((x) => x.id === "darf")?.abschnitte
      .find((a) => a.id === "mitgegeben"))?.text;
    expect(mitgegeben).toBe(`bibliothek: ${gewaehlt}`);
    expect(recordOf(f, 10).bibliothek).toEqual([gewaehlt]);
    rmSync(join(ARGV, "slot-10"));
    const [neu] = await life(f, [post("/api/slots/10/restart", {})]);
    expect(neu?.status).toBeLessThan(300);
    const wieder = await startOf(10);
    expect(wieder.appended).toContain(textOf(gewaehlt));
    expect(wieder.appended).not.toContain(textOf(weg));
  }, LIFE_DEADLINE_MS * 3);
  // EIN PACK ZUR WAHL (Auslöser seat-choice, Feld statt): im fremden Repo stehen beide Fassungen zur Wahl und keine kommt von selbst;
  // im Fleet-Repo kommt die sanfte als Skill (seat-start), und wer die harte wählt, bekommt sie statt der sanften, wörtlich im Start
  test("sanfte und harte Fassung: beide nur auf Wahl (Strang CE), und gewählt ersetzt die harte die sanfte wörtlich im Start", async () => {
    const zurWahl = register.filter((p) => p.triggers.includes("seat-choice"));
    // das Paar des Tests: die sanfte und die harte Fassung (die Aliase der vereinten Packs tragen auch ein statt, doch deren Moment ist ein anderer)
    const hart = zurWahl.find((p) => p.id === "no-longer-humans-hard");
    if (!hart) throw new Error("kein Pack mit statt im Register");
    const sanft = (hart as RegisterPack & { statt: string }).statt;
    expect(erwartet(false)).not.toContain(sanft);
    expect(skills(true)).not.toContain(sanft);
    expect(pack(sanft).triggers).toEqual(["seat-choice"]);
    expect(erwartet(true)).not.toContain(hart.id);
    const f = fixture();
    const other = join(TMP, "wahl-repo");
    mkdirSync(other);
    sh(other, "init", "-q", "-b", "main");
    writeFileSync(join(other, "README"), "anderes Repo\n");
    sh(other, "add", "README");
    sh(other, "commit", "-q", "-m", "start");
    const [plan, ohneFremd, imFleet, mitHart] = await life(f, [
      get(`/api/founding-plan?repo=${encodeURIComponent(other)}&role=nur-ordner&harness=claude`),
      post("/api/slots/12/open", { cwd: other, bibliothek: true }),
      post("/api/slots/13/open", { cwd: FLEET_WT, bibliothek: true }),
      post("/api/slots/14/open", { cwd: FLEET_WT, bibliothek: [...erwartet(true), { id: hart.id, way: "start" }] }),
    ]);
    const details = (plan?.body.plan as { bausteine: { id: string; details?: { zurWahl?: unknown } }[] } | undefined)
      ?.bausteine.find((z) => z.id === "bibliothek")?.details;
    expect(details?.zurWahl).toEqual(zurWahl.map((p) => expect.objectContaining({ id: p.id,
      titel: p.sources[0]!.anchor.replace(/^#+\s*/, ""), useWhen: p.useWhen })));
    expect(details?.zurWahl).toContainEqual(expect.objectContaining({ id: hart.id, statt: sanft,
      stattTitel: pack(sanft).sources[0]!.anchor.replace(/^#+\s*/, "") }));
    expect([ohneFremd?.status, imFleet?.status, mitHart?.status]).toEqual([200, 200, 200]);
    const fremd12 = await startOf(12), fleet13 = await startOf(13), hart14 = await startOf(14);
    expect(skillsIn(fremd12.addDirs).has(sanft)).toBe(false);
    expect(fremd12.appended).not.toContain(textOf(sanft));
    expect(fremd12.appended).not.toContain(textOf(hart.id));
    expect(skillsIn(fleet13.addDirs).has(sanft)).toBe(false);
    expect(fleet13.appended).not.toContain(textOf(sanft));
    expect(fleet13.appended).not.toContain(textOf(hart.id));
    expect(hart14.appended).toContain(textOf(hart.id));
    expect(skillsIn(hart14.addDirs).has(sanft)).toBe(false);
    expect(hart14.appended).not.toContain(textOf(sanft));
  }, LIFE_DEADLINE_MS * 4);

  test("classifier-in-fleet kommt von selbst nur im Auto-Modus (nicht in bypassPermissions), gezaeunter-sitz nie auf Claude", async () => {
    const f = fixture();
    const other = join(TMP, "modus-repo");
    mkdirSync(other);
    sh(other, "init", "-q", "-b", "main");
    writeFileSync(join(other, "README"), "modus\n");
    sh(other, "add", "README");
    sh(other, "commit", "-q", "-m", "start");
    const [inAuto, inBypass, fleetBypass] = await life(f, [
      post("/api/slots/10/open", { cwd: other, bibliothek: true, permissionMode: "auto" }),
      post("/api/slots/11/open", { cwd: other, bibliothek: true, permissionMode: "bypassPermissions" }),
      post("/api/slots/12/open", { cwd: FLEET_WT, permissionMode: "bypassPermissions" }),
    ]);
    expect([inAuto?.status, inBypass?.status, fleetBypass?.status]).toEqual([200, 200, 200]);
    const sAuto = skillsIn((await startOf(10)).addDirs);
    const sBypass = skillsIn((await startOf(11)).addDirs);
    const sFleetBypass = skillsIn((await startOf(12)).addDirs);
    expect(sAuto.has("classifier-in-fleet")).toBe(true);
    expect(sBypass.has("classifier-in-fleet")).toBe(false);
    expect(sFleetBypass.has("classifier-in-fleet")).toBe(false);
    for (const s of [sAuto, sBypass, sFleetBypass]) expect(s.has("gezaeunter-sitz")).toBe(false);
  }, LIFE_DEADLINE_MS * 3);
});

// ZEILE D (Owner): whoever reads a seat's Fassung sees per pack whether it is proven. The register's evidence and status fields carry
// the same value in every entry, so the probe file decides: docs/packs/proben/<id>.md in Fleet's tree, or "unproven".
describe("je Pack: bewiesen oder nicht", () => {
  test("ein Pack mit Probe liest „proven“, einer ohne „unproven“, im Start wie als Skill, und der Hash zählt es nicht", () => {
    const root = mkdtempSync(join(tmpdir(), "beleg-"));
    mkdirSync(join(root, "docs/packs/proben"), { recursive: true });
    writeFileSync(join(root, "docs/packs/proben/who-it-is-for.md"), "# Probe\n");
    const k: SeatKnowledge = { tree: "fleet", repoRoot: root, head: "c".repeat(40), packs: [
      { id: "who-it-is-for", useWhen: "immer", sources: [{ path: "p.md", anchor: "A" }], text: "Für wen" },
      { id: "running-fleet", useWhen: "Bevor du landest.", sources: [{ path: "r.md", anchor: "R" }], text: "Landen" }] };
    const a = seatFassungAbschnitte(k, true, "/s");
    const von = (t: string) => a.find((x) => x.text?.includes(t));
    const skill = a.find((x) => x.text === "- running-fleet: Bevor du landest.");
    expect([von("Für wen")?.beleg, skill?.beleg]).toEqual(["proven", "unproven"]);
    expect(skill?.grund).toEndWith("· unproven");
    rmSync(root, { recursive: true, force: true });
  });

  test("in Fleets eigenem Baum: jeder Pack ohne Datei unter docs/packs/proben/ liest „unproven“", () => {
    const ids = readdirSync(join(ROOT, "docs/packs")).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    const k: SeatKnowledge = { tree: "fleet", repoRoot: ROOT, head: "h",
      packs: ids.map((id) => ({ id, useWhen: "wenn", sources: [{ path: `docs/packs/${id}.md`, anchor: "#" }], text: id })) };
    const a = seatFassungAbschnitte(k, true, "/s").filter((x) => x.beleg);
    const gesehen = ids.map((id) => [id, a.find((x) => x.quelle?.includes(`/docs/packs/${id}.md ·`))?.beleg ?? null]);
    expect(gesehen).toEqual(ids.map((id) => [id, existsSync(join(ROOT, "docs/packs/proben", `${id}.md`)) ? "proven" : "unproven"]));
    expect(gesehen.some(([, b]) => b === "unproven") && gesehen.some(([, b]) => b === "proven")).toBe(true);
  });
});

// STRANG CE (Befund 1): der Weg eines gewählten oder eigenen Packs ist eine Wahl — `start` (wörtlich) oder `skill` (nur die
// useWhen-Zeile). Fehlt die Angabe bei einer NEUEN Wahl, kommt der Pack als Skill; jede gespeicherte Wahl ohne Karte liest
// weiter „start“, damit kein Setup still anders startet. isBox liest `weg` zuerst (server.ts:47308/47350 gab ihn vorher fest vor).
describe("Der Weg eines gewählten Packs ist eine Wahl (Strang CE)", () => {
  const p = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, useWhen: `When ${id} matters`, sources: [{ path: `docs/packs/${id}.md`, anchor: `# ${id}` }], text: `# ${id}\nText`, ...extra });
  // „a“ trägt weg: „start“, wie server.ts es für einen Pack zur Wahl (readRegisterPacks) und einen eigenen festsetzt — so startet jede gespeicherte Wahl
  const k: SeatKnowledge = { tree: "fleet", repoRoot: "/f", head: "h", packs: [p("a", { weg: "start" as const, zurWahl: true as const }), p("eigen", { privat: true as const, weg: "start" as const, eigenWeg: "start" as const }), p("eigen2", { privat: true as const, weg: "start" as const })] };

  test("eine neue Wahl ohne Angabe kommt als Skill: die useWhen-Zeile steht im Start, der Text nicht", () => {
    const g = bibliothekGewaehlt(k, ["a"], [], true, {}, [], true, wegeDerWahl({}, ["a"], k));
    expect(g.packs.find((x) => x.id === "a")!.weg).toBe("skill");
    const sp = seatPacks(g);
    expect(sp.box).not.toContain("a");
    expect(sp.skills).toContain("a");
    expect(sp.skillListe).toContain("- a: When a matters");
  });
  test("die Angabe `start` an der Wahl trägt ihn wörtlich; `skill` dort hält ihn aus dem Start-Block", () => {
    const g = bibliothekGewaehlt(k, ["a"], [], true, {}, [], true, wegeDerWahl({ a: "start" }, ["a"], k));
    expect(seatPacks(g).box).toContain("a");
    const s = bibliothekGewaehlt(k, ["a"], [], true, {}, [], true, wegeDerWahl({ a: "skill" }, ["a"], k));
    expect(seatPacks(s).box).not.toContain("a");
    expect(seatPacks(s).skills).toContain("a");
  });
  test("ein eigener Pack mit `way` im Kopf gibt einer neuen Wahl ohne Angabe seinen Weg", () => {
    expect(wegeDerWahl({}, ["eigen"], k)["eigen"]).toBe("start");
    expect(wegeDerWahl({}, ["eigen2"], k)["eigen2"]).toBe("skill");
    // die Angabe der Wahl gilt vor dem Kopf des Packs
    expect(wegeDerWahl({ eigen: "skill" }, ["eigen"], k)["eigen"]).toBe("skill");
  });
  test("eine gespeicherte Wahl ohne Karte (jede vor der Wahl) bleibt im Start-Block: derselbe Start wie vorher", () => {
    const g = bibliothekGewaehlt(k, ["a", "eigen"]);
    expect(seatPacks(g).box).toEqual(["a", "eigen"]);
    expect(seatPacks(g).skills).toEqual([]);
  });
  test("ein mitgereister Pack gibt einer neuen Wahl ohne Angabe den Weg seiner Datei", () => {
    const kM = { ...k, packs: [...k.packs, p("mit", { mitgereist: true as const, weg: "start" as const })] };
    expect(wegeDerWahl({}, ["mit"], kM)["mit"]).toBe("start");
  });
  // ...ein Pack, der seinen Weg nicht selbst trägt (einer des Platzes, oder einer, der bis Strang 1b von selbst kam), folgt in einer neuen
  // Liste seinem Platz: das Startfenster schickt die ganze Liste, wenn die Person einen Stein umlegt, und der Rest startet wie vorher
  test("ein Pack des Platzes in einer neuen Liste behält den Weg seines Platzes; die Liste eines gespeicherten Agenten bekommt nur, was ein Eintrag nannte", () => {
    const kP: SeatKnowledge = { ...k, packs: [...k.packs, p("who-it-is-for"), p("sharpen3"), p("building-an-agent", { zurWahl: true as const })] };
    const liste = ["who-it-is-for", "sharpen3", "building-an-agent", "a"];
    const neu = wegeDerWahl({}, liste, kP);
    expect(neu).toEqual({ a: "skill" });
    const sp = seatPacks(bibliothekGewaehlt(kP, liste, [], true, {}, [], true, neu));
    expect([...sp.box].sort()).toEqual(["building-an-agent", "who-it-is-for"]);
    expect([...sp.skills].sort()).toEqual(["a", "sharpen3"]);
    // dieselbe Liste ohne Karte, wie eine gespeicherte Wahl sie liest: dieselben Packs, nur „a“ wörtlich, wie vor Strang CE
    const alt = seatPacks(bibliothekGewaehlt(kP, liste));
    expect([...alt.box].sort()).toEqual(["a", "building-an-agent", "who-it-is-for"]);
    expect(alt.skills).toEqual(["sharpen3"]);
    // die Ids eines gespeicherten Agenten: nur was ein Eintrag nannte, sonst nichts — er startet, wie er es immer tat
    expect(wegeDerWahl({}, ["a", "eigen", "sharpen3"], kP, false)).toEqual({});
    expect(wegeDerWahl({ a: "skill" }, ["a"], kP, false)).toEqual({ a: "skill" });
  });
  test("eine gespeicherte Liste zeigt den Weg, den die Pane bekommt: was ihr Eintrag nennt, sonst den ihres Platzes (D3)", () => {
    const kP: SeatKnowledge = { ...k, packs: [...k.packs, p("sharpen3"), p("building-an-agent", { zurWahl: true as const })] };
    const pk = (id: string) => kP.packs.find((x) => x.id === id)!;
    expect(["a", "building-an-agent", "sharpen3"].map((id) => wegImStart(kP, pk(id)))).toEqual(["start", "start", "skill"]);
    expect(wegImStart(kP, pk("a"), { a: "skill" })).toBe("skill");
    // ...wie die Pane: dieselbe Liste mit Karte
    const sp = seatPacks(bibliothekGewaehlt(kP, ["a", "building-an-agent", "sharpen3"], [], true, {}, [], true, { a: "skill" }));
    expect([...sp.skills].sort()).toEqual(["a", "sharpen3"]);
  });
  test("eine Liste mit Karte schreibt { id, way } nur für Ids mit Weg, und wer Ids braucht, liest sie daraus", () => {
    const l = listeMitWegen(["a", "b"], { b: "skill" });
    expect(l).toEqual(["a", { id: "b", way: "skill" }]);
    expect(packIdsDerListe(l)).toEqual(["a", "b"]);
    expect(packIdsDerListe(["a", { way: "start" }, 3])).toEqual(["a"]);
  });
  test("die Tür liest Einträge mit und ohne Weg; Doppel und Fremdes weist sie ab", () => {
    expect(packWahlEintraege(["a", { id: "b", way: "start" }])).toEqual({ ids: ["a", "b"], genannt: { b: "start" } });
    expect(packWahlEintraege([{ id: "b", way: "anders" }])).toBe(null);
    expect(packWahlEintraege([{ id: "b", fremd: 1 }])).toBe(null);
    expect(packWahlEintraege(["a", "a"])).toBe(null);
    expect(packWahlEintraege([])).toEqual({ ids: [], genannt: {} });
    const r = bibliothekDerTuer({ bibliothek: ["a", { id: "b", way: "skill" }] }, null, "owner");
    expect(r.ok && r.wahl).toEqual(["a", "b"]);
    expect(r.ok && r.genannt).toEqual({ b: "skill" });
  });
});

// EIN ALTER NAME BLEIBT LESBAR (Fixrunde 1, I): die Aliase der vereinten Packs liefern am Start den Text ihres Trägers,
// das `statt` nimmt den Träger heraus (kein Doppel), und `leiten` legt seine 19 kB nie wörtlich in den Start-Block —
// eine neue Wahl kommt als Skill, wie Strang CE sie für Pack-Packs wählt.
describe("Ein alter Name bleibt lesbar: die Aliase der vereinten Packs am Start", () => {
  // wie readRegisterPacks ihn setzt: ein Pack zur Wahl trägt zurWahl und, außer in FRUEHER_VON_SELBST, den Weg start
  const aliasWissen = (): SeatKnowledge => {
    const ids = ["bauen", "working-for-another-seat", "working-for-a-seat", "leiten", "operating-a-constellation"];
    return { tree: "fleet", repoRoot: ROOT, head: "h", packs: ids.map((id) => {
      const p = pack(id);
      return { id, useWhen: p.useWhen, sources: p.sources, text: textOf(id), zurWahl: true as const, weg: "start" as const };
    }) };
  };
  test("ein gespeicherter Name (bauen) startet mit dem Text des Trägers working-for-a-seat, und der Träger selbst bleibt heraus", () => {
    const g = bibliothekGewaehlt(aliasWissen(), ["bauen"], [], true, {}, [], true, {});
    const sp = seatPacks(g);
    expect(sp.box).toEqual(["bauen"]);
    expect(sp.box).not.toContain("working-for-a-seat");
    expect(renderSeatStart(g)).toContain(textOf("working-for-a-seat"));
  });
  test("leiten kommt nie wörtlich in den Box-Block: eine neue Wahl liest es als Skill, und statt nimmt operating heraus", () => {
    const k = aliasWissen();
    expect(wegEinerNeuenWahl(k, k.packs.find((p) => p.id === "leiten")!)).toBe("skill");
    const g = bibliothekGewaehlt(k, ["leiten"], [], true, {}, [], true, wegeDerWahl({}, ["leiten"], k));
    const sp = seatPacks(g);
    expect(sp.skills).toContain("leiten");
    expect(sp.box).not.toContain("operating-a-constellation");
    expect(renderSeatStart(g)).not.toContain(textOf("operating-a-constellation"));
  });
});
