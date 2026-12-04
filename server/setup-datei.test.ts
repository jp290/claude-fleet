// EIN SETUP, EINE DATEI (Runde 2): Format, Export, Import mit Vorschau, Regal, persönliche Marke, alte Dateien,
// Kette beim Speichern. Die Tests halten die Sätze fest, die der Prüfer als Bedingungen genannt hat.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROFILE0, exportObjekt, pos, type Konst, type Profil } from "../src/k15-entwurf-modell";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import { eigenerAgent, eigeneAnsicht, herkunftAusDatei, ketteFuerExport, liesAgenten, schreibAgenten } from "./agenten";
import { hashText, importiereSetup, liesKonzept, liesShelf, loeseBausteine, mitSetupHash, pruefeSetupDatei, RICHTUNG_PLATZ, roleHash, roleStein,
  setupAusAgent, setupAusDatei, setupAusKonstellation, setupHashVon, setupRoute, schreibShelf, SETUP_FORMAT, setupShelfPfad, startBlockAusSteinen,
  steineFuerAgentWahl, type SetupDatei, type SetupServer } from "./setup-datei";
import { liesEigenePacks, schreibEigenenPack, setzePackMarke } from "./eigene-packs";
import { fassungsHash } from "./konst-fassungen";
import { k15Freigabe, k15Speicher } from "./k15-speicher";
import { dateiFuer, sitzDerTuer, sitzWissen } from "./sitz-reise";
import { renderSeatStart, type SeatKnowledge } from "./sitz-wissen";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "setup-datei-")); ordner.push(o); return o; };
const SENTINEL = "A private sentence that must never stand in a shared setup file, because the owner wrote it for one person only.";
const SEAT: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [
  { id: "shared-pack", useWhen: "Read this when you build.", sources: [{ path: "docs/packs/shared-pack.md", anchor: "# Shared pack" }],
    text: "# Shared pack\n\nUse this when you build." },
  { id: "private-pack", useWhen: "Read this when you talk.", sources: [{ path: "docs/packs/private-pack.md", anchor: "# Private pack" }],
    text: `# Private pack\n\n${SENTINEL}`, personal: true },
] };
const gut = () => null;
const agent = (wahlen: Record<string, unknown> = {}) => {
  const a = eigenerAgent({ name: "Prüfer", wahlen: { model: "claude-sonnet-5-5", bibliothek: ["shared-pack", "private-pack"], ...wahlen },
    agentMd: { titel: "Prüfer.md", text: "Du prüfst." } }, gut, []);
  if (typeof a === "string") throw new Error(a);
  return a;
};
const exportiere = async (a = agent(), q: Record<string, unknown> = {}) => {
  const d = await setupAusAgent(a, { bibliothek: () => SEAT, ...q });
  if (typeof d === "string") throw new Error(d);
  return d;
};

describe("das Format trägt den Sitz mit Text und Hash", () => {
  test("fleet-setup/1: ein Agent ist ein Sitz, sein Pack reist als Text mit seinem sha256, ein persönlicher Pack als leerer Platz", async () => {
    const { datei } = await exportiere();
    expect(datei.format).toBe(SETUP_FORMAT);
    expect(datei.seats).toHaveLength(1);
    expect(datei.seats[0]!.start.purpose).toEqual({ titel: "Prüfer.md", text: "Du prüfst." });
    const shared = datei.packs.find((p) => p.id === "shared-pack")!;
    expect([shared.text, shared.hash]).toEqual(["# Shared pack\n\nUse this when you build.", hashText("# Shared pack\n\nUse this when you build.")]);
    const personal = datei.packs.find((p) => p.id === "private-pack")!;
    expect([personal.text, personal.hash, personal.personal]).toEqual([null, null, true]);
    expect(datei.seats[0]!.reads.map((r) => [r.id, r.hash])).toEqual([["shared-pack", shared.hash], ["private-pack", null]]);
    expect(JSON.stringify(datei).includes(SENTINEL)).toBe(false);
    expect(setupHashVon(datei)).toBe(datei.setupHash);
    expect(pruefeSetupDatei(datei)).toEqual(datei);
  });
  test("eine geänderte Pack-Zeile bei gleichem Hash wird abgelehnt", async () => {
    const { datei } = await exportiere();
    const kaputt = { ...datei, packs: datei.packs.map((p) => p.id === "shared-pack" ? { ...p, text: "anderer Text" } : p) };
    expect(pruefeSetupDatei(kaputt)).toContain("hash does not match");
  });
  test("ein persönlicher Block mit Text wird abgelehnt — privater Text reist nie", async () => {
    const { datei } = await exportiere();
    const kaputt = { ...datei, packs: datei.packs.map((p) => p.id === "private-pack" ? { ...p, text: "geheim" } : p) };
    expect(pruefeSetupDatei(kaputt)).toContain("private text never travels");
  });
});

describe("der Setup-Hash deckt, was der Start liest", () => {
  test("Weg, Wann-lesen, Quellen und Autor eines Packs und Autor, Zweck und Geltung eines Konzepts ändern den Hash; die Datei mit altem Hash bleibt lesbar", async () => {
    const { datei } = await exportiere();
    const pack = (f: Partial<SetupDatei["packs"][number]>): SetupDatei => ({ ...datei, packs: datei.packs.map((p) => p.id === "shared-pack" ? { ...p, ...f } : p) });
    const hashes = [datei, pack({ way: "skill" }), pack({ useWhen: "Read this when you rest." }), pack({ author: "Jemand" }),
      pack({ sources: [{ path: "x.md", anchor: "# X" }] })].map(setupHashVon);
    expect(new Set(hashes).size).toBe(hashes.length);
    // eine Datei, deren Hash über Weg oder Wann-lesen lügt, wird abgelehnt
    expect(pruefeSetupDatei({ ...pack({ way: "skill" }), setupHash: datei.setupHash })).toContain("setupHash does not match");
    const konzept: SetupDatei = { ...datei, concepts: [{ kind: "concept", id: "k-x", version: 1, hash: hashText("T"), text: "T" }] };
    for (const f of [{ author: "A" }, { purpose: "P" }, { validity: "V" }])
      expect(setupHashVon({ ...konzept, concepts: [{ ...konzept.concepts[0]!, ...f }] })).not.toBe(setupHashVon(konzept));
    // ALT: eine Datei, die vor der Erweiterung gehasht wurde (Bausteine nur mit id/hash/personal), gilt weiter
    const kanon = (v: unknown): unknown => Array.isArray(v) ? v.map(kanon)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => [k, kanon(x)])) : v;
    const altHash = hashText(JSON.stringify(kanon({ name: datei.name, seats: datei.seats, edges: datei.edges,
      packs: datei.packs.map((p) => ({ kind: "pack", id: p.id, hash: p.hash, personal: p.personal === true })),
      concepts: [], roles: datei.roles })));
    const alt = { ...datei, setupHash: altHash };
    expect(altHash).not.toBe(datei.setupHash);
    expect(pruefeSetupDatei(alt)).toEqual(alt);
  });
});

describe("selbst geschriebene Packs reisen (Stück 5, Punkt 1)", () => {
  const EIGEN = "A sentence the agent wrote for how this project names its tests.";
  const mitEigenem = (extra: { personal?: true }): SeatKnowledge => ({ ...SEAT, packs: [...SEAT.packs, { id: "how-we-name-tests", useWhen: "Read this when you name a test.",
    sources: [{ path: "/state/eigene-packs/how-we-name-tests.md", anchor: "# How we name tests" }], text: `# How we name tests\n\n${EIGEN}`, weg: "start" as const, privat: true as const, ...extra }] });
  test("der Weg, den ein Eintrag des Agenten nennt, reist am Pack; ohne Eintrag der des Packs (Strang 1b, Prüferin Runde 2)", async () => {
    const d = await setupAusAgent(agent({ bibliothek: [{ id: "shared-pack", way: "skill" }, { id: "how-we-name-tests", way: "skill" }] }), { bibliothek: () => mitEigenem({}) });
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.packs.map((x) => [x.id, x.way])).toEqual([["shared-pack", "skill"], ["how-we-name-tests", "skill"]]);
    const alt = await setupAusAgent(agent({ bibliothek: ["shared-pack", "how-we-name-tests"] }), { bibliothek: () => mitEigenem({}) });
    if (typeof alt === "string") throw new Error(alt);
    expect(alt.datei.packs.map((x) => [x.id, x.way])).toEqual([["shared-pack", undefined], ["how-we-name-tests", "start"]]);
  });
  test("ein eigener Pack reist mit Text und Hash; die Datei besteht ihre Prüfung", async () => {
    const d = await setupAusAgent(agent({ bibliothek: ["shared-pack", "how-we-name-tests"] }), { bibliothek: () => mitEigenem({}) });
    if (typeof d === "string") throw new Error(d);
    const p = d.datei.packs.find((x) => x.id === "how-we-name-tests")!;
    expect([p.text, p.hash, p.personal]).toEqual([`# How we name tests\n\n${EIGEN}`, hashText(`# How we name tests\n\n${EIGEN}`), undefined]);
    expect(pruefeSetupDatei(d.datei)).toEqual(d.datei);
  });
  test("mit der Marke persönlich bleibt er ein leerer Platz, und die Probe findet seinen Text nirgends", async () => {
    const d = await setupAusAgent(agent({ bibliothek: ["shared-pack", "how-we-name-tests"] }), { bibliothek: () => mitEigenem({ personal: true }) });
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.packs.find((x) => x.id === "how-we-name-tests")).toMatchObject({ text: null, hash: null, personal: true });
    expect(JSON.stringify(d.datei).includes(EIGEN)).toBe(false);
  });
  // K6, 5.11., gegen die echten Packs: Überschrift und „wann“ reisten im leeren Platz, und eine Überschrift ab 40 Zeichen ließ die Probe das ganze Teilen verweigern
  test("ein leerer Platz aus einem eigenen Pack trägt weder Überschrift noch „wann“ noch den Pfad dieser Maschine", async () => {
    const titel = "Wie ich die Unterlagen einer bestimmten Person prüfe und was ich darüber weiß";
    const k: SeatKnowledge = { ...SEAT, packs: [...SEAT.packs, { id: "lang-und-privat", useWhen: "Read this for one named person.",
      sources: [{ path: "/Users/jemand/fleet/eigene-packs/lang-und-privat.md", anchor: `# ${titel}` }], text: `# ${titel}\n\n${EIGEN}`, weg: "start" as const, privat: true as const, personal: true as const }] };
    const d = await setupAusAgent(agent({ bibliothek: ["shared-pack", "lang-und-privat"] }), { bibliothek: () => k });
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.packs.find((x) => x.id === "lang-und-privat")).toMatchObject({ text: null, hash: null, personal: true, useWhen: null, sources: [] });
    const roh = JSON.stringify(d.datei);
    for (const stelle of [titel, "one named person", "/Users/jemand", EIGEN]) expect(roh.includes(stelle)).toBe(false);
    expect(pruefeSetupDatei(d.datei)).toEqual(d.datei);
  });
  test("ein leerer Platz aus Fleets Bibliothek behält seine öffentliche Beschreibung", async () => {
    const d = await setupAusAgent(agent({ bibliothek: ["shared-pack", "private-pack"] }), { bibliothek: () => SEAT });
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.packs.find((x) => x.id === "private-pack")).toMatchObject({ personal: true, useWhen: "Read this when you talk.", sources: [{ path: "docs/packs/private-pack.md", anchor: "# Private pack" }] });
  });
  test("ein eigener Pack, der reist, trägt den Pfad dieser Maschine nicht, und derselbe Text ergibt auf zwei Maschinen denselben Setup-Hash", async () => {
    const datei = async (ort: string) => {
      const k: SeatKnowledge = { ...SEAT, packs: [...SEAT.packs, { id: "how-we-name-tests", useWhen: "Read this when you name a test.",
        sources: [{ path: `${ort}/eigene-packs/how-we-name-tests.md`, anchor: "# How we name tests" }], text: `# How we name tests\n\n${EIGEN}`, weg: "start" as const, privat: true as const }] };
      const d = await setupAusAgent(agent({ bibliothek: ["shared-pack", "how-we-name-tests"] }), { bibliothek: () => k });
      if (typeof d === "string") throw new Error(d);
      return d.datei;
    };
    const a = await datei("/Users/jemand/fleet"), b = await datei("/home/jemand-anders/fleet");
    expect(a.packs.find((x) => x.id === "how-we-name-tests")!.sources).toEqual([{ path: "eigene-packs/how-we-name-tests.md", anchor: "# How we name tests" }]);
    expect(JSON.stringify(a).includes("/Users/jemand")).toBe(false);
    expect(a.setupHash).toBe(b.setupHash);
  });
  test("ein Pack von vor der Marke (aus dem Ordner gelesen) bleibt leer, bis er freigegeben ist; frei gegeben reist er", async () => {
    const dir = frisch();
    mkdirSync(join(dir, "eigene-packs"), { recursive: true });
    writeFileSync(join(dir, "eigene-packs", "alt.md"), `---\nuseWhen: "x"\nvon: "Slot 3"\nam: 5\n---\n# Alt\n\n${EIGEN}\n`);
    const a = agent({ bibliothek: ["alt"] });
    const vorher = await setupAusAgent(a, { eigenePacks: () => liesEigenePacks(dir) });
    if (typeof vorher === "string") throw new Error(vorher);
    expect(vorher.datei.packs[0]).toMatchObject({ id: "alt", text: null, personal: true });
    expect(JSON.stringify(vorher.datei).includes(EIGEN)).toBe(false);
    // freigegeben wird er nur von der Person im Teilen-Fenster, nie durch ein Neuschreiben (Prüfung D1)
    schreibEigenenPack(dir, { id: "alt", useWhen: "x", text: `# Alt\n\n${EIGEN}`, personal: false }, "Slot 3");
    expect((await setupAusAgent(a, { eigenePacks: () => liesEigenePacks(dir) }) as { datei: { packs: { text: string | null }[] } }).datei.packs[0]!.text).toBeNull();
    setzePackMarke(dir, "alt", false);
    const nachher = await setupAusAgent(a, { eigenePacks: () => liesEigenePacks(dir) });
    if (typeof nachher === "string") throw new Error(nachher);
    expect(nachher.datei.packs[0]).toMatchObject({ id: "alt", text: `# Alt\n\n${EIGEN}` });
  });
});

describe("die persönliche Marke steht am Wissen, nicht in einer Liste", () => {
  test("die Marke wird dort gelesen, wo das Wissen liegt: im Pack-Kopf und im Konzept-Frontmatter", () => {
    const packDir = frisch();
    schreibEigenenPack(packDir, { id: "eigener-privater", useWhen: "x", text: "# Eigen\n\nText", personal: true }, "Test");
    expect(liesEigenePacks(packDir)[0]?.personal).toBe(true);
    const root = join(frisch(), "konzepte");
    mkdirSync(join(root, "k-privat"), { recursive: true });
    const text = `---\npersonal: true\n---\n# Privat\n\n${SENTINEL}`;
    writeFileSync(join(root, "k-privat", "versionen.jsonl"), JSON.stringify({ konzept: "k-privat", version: 1, sha256: hashText(text) }) + "\n");
    writeFileSync(join(root, "k-privat", "v1.md"), text);
    expect(liesKonzept(root, "k-privat")?.personal).toBe(true);
  });
  test("Pack, Konzept und Notiz tragen personal: true; der Export macht daraus drei leere Plätze", async () => {
    const dir = frisch();
    const root = join(dir, "konzepte");
    mkdirSync(join(root, "k-privat"), { recursive: true });
    const konzeptText = `---\npersonal: true\n---\n# Privat\n\n${SENTINEL}`;
    writeFileSync(join(root, "k-privat", "versionen.jsonl"), JSON.stringify({ konzept: "k-privat", version: 1, sha256: hashText(konzeptText), anlass: "private" }) + "\n");
    writeFileSync(join(root, "k-privat", "v1.md"), konzeptText);
    const notiz = `---\npersonal: true\n---\n# Owner\n\n${SENTINEL}`;
    const a = agent({ konzepte: ["k-privat"] });
    const d = await setupAusAgent(a, { bibliothek: () => SEAT, konzept: () => ({ id: "k-privat", version: 1, hash: hashText(konzeptText),
      text: konzeptText, personal: true, purpose: "private" }), notizbuch: () => ({ index: "- [Owner](owner.md)", dateien: [{ datei: "owner.md", text: notiz }] }) });
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.concepts[0]).toMatchObject({ id: "k-privat", text: null, hash: null, personal: true });
    expect(d.datei.seats[0]!.notebook?.notes[0]).toMatchObject({ id: "owner.md", text: null, hash: null, personal: true });
    expect(JSON.stringify(d.datei).includes(SENTINEL)).toBe(false);
  });
  test("die Probe verweigert eine Datei, in der ein persönlicher Text trotzdem steht", async () => {
    const a = agent();
    const d = await setupAusAgent(a, { bibliothek: () => SEAT, privateTexte: ["# Shared pack\n\nUse this when you build."] });
    expect(typeof d === "string" && d.startsWith("die Datei enthielte persönlichen Text")).toBe(true);
  });
  test("ein alter Bestand ohne Marke bleibt über den Leseschim persönlich", async () => {
    const { notizbuchZumTeilen } = await import("../src/sitz");
    const nb = notizbuchZumTeilen("- [Owner](owner.md)", [{ datei: "owner.md", text: "---\nmetadata:\n  type: user\n---\nEr liest jeden Satz." }]);
    expect([nb.notizen.length, nb.daheim]).toEqual([0, 1]);
  });
});

describe("alte Dateien werden durch dieselbe Tür gelesen", () => {
  test("fleet-agent/1 wird ein Ein-Sitz-Setup, mit abgeleitetVon als derivedFrom", async () => {
    const alt = { format: "fleet-agent/1", name: "Alt", wahlen: { model: "claude-sonnet-5-5", bibliothek: ["shared-pack"] },
      agentMd: { titel: "Alt.md", text: "Du bist alt." }, abgeleitetVon: "a".repeat(64) };
    const d = await setupAusDatei(alt, { bibliothek: () => SEAT });
    if (typeof d === "string") throw new Error(d);
    expect([d.legacy, d.datei.seats.length, d.datei.derivedFrom, d.datei.packs.map((p) => p.id)]).toEqual([true, 1, "a".repeat(64), ["shared-pack"]]);
  });
  test("fleet: \"konstellation\" wird ein Mehr-Sitz-Setup mit Kante, Sitz-Block und Konzept", async () => {
    const konzeptText = "# Shared concept\n\nText";
    const alt = { fleet: "konstellation", format: 1, name: "Alt K", abgeleitetVon: "b".repeat(64), positionen: [
      { id: "bauer", name: "Bauer", profil: { id: "p1", rolle: "nur-ordner", datei: { titel: "b.md", abschnitte: [{ titel: "", text: "Du baust." }] } },
        sitz: { liest: [{ id: "shared-pack", weg: "start", quellen: [], wofuer: "bauen", text: "# Shared\n\nText" }], persoenlich: [], darf: { rechte: null, modus: "auto" },
          notizbuch: { index: "- [Lauf](lauf.md)", notizen: [{ datei: "lauf.md", text: "---\nmetadata:\n  type: project\n---\nEin Lauf." }], daheim: 1 },
          persoenlicheNotizen: ["owner.md"],
          konzepte: [{ id: "k-shared", version: 1, hash: hashText(konzeptText), text: konzeptText }, { id: "k-private", version: 2, hash: null, text: null, personal: true }] } },
      { id: "pruefer", name: "Prüfer", profil: { id: "p2", rolle: "nur-ordner" }, meldetAn: "bauer" },
    ] };
    const d = await setupAusDatei(alt);
    if (typeof d === "string") throw new Error(d);
    expect([d.legacy, d.datei.seats.length, d.datei.edges[0]?.from, d.datei.derivedFrom]).toEqual([true, 2, "pruefer", "b".repeat(64)]);
    expect(d.datei.packs[0]).toMatchObject({ id: "shared-pack", text: "# Shared\n\nText" });
    expect(d.datei.seats[0]!.notebook?.notes.map((n) => [n.id, n.text, n.personal ?? false]))
      .toEqual([["lauf.md", "---\nmetadata:\n  type: project\n---\nEin Lauf.", false], ["owner.md", null, true]]);
    expect(d.datei.concepts.map((c) => [c.id, c.text, c.personal ?? false])).toEqual([["k-shared", konzeptText, false], ["k-private", null, true]]);
  });
  test("ein Konzept, das der Sitz unter liest trägt, wird beim Export nicht zusätzlich ein Pack", () => {
    const konzeptText = "# Shared concept\n\nText";
    const fakePack = { id: "k-shared", weg: "start", quellen: [], wofuer: "lesen", text: konzeptText };
    const form = { fleet: "konstellation", format: 1, name: "Konzept", positionen: [{
      id: "bauer", name: "Bauer", profil: { id: "p1", rolle: "nur-ordner" },
      sitz: { liest: [fakePack], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null,
        konzepte: [{ id: "k-shared", version: 1, hash: hashText(konzeptText), text: konzeptText }] } }] };
    const d = setupAusKonstellation(form, form);
    if (typeof d === "string") throw new Error(d);
    expect([d.datei.packs.map((p) => p.id), d.datei.concepts.map((c) => c.id),
      d.datei.seats[0]!.reads.map((r) => [r.kind, r.id])]).toEqual([[], ["k-shared"], [["concept", "k-shared"]]]);
  });
});

describe("der Importtisch", () => {
  const setupMit = async (id: string, text = "# Fremd\n\nText", hash?: string): Promise<SetupDatei> => {
    const d = await setupAusAgent(agent({ bibliothek: [id] }), { bibliothek: () => ({ ...SEAT, packs: [{ id, useWhen: "x", sources: [], text }] }) });
    if (typeof d === "string") throw new Error(d);
    return d.datei;
  };
  test("gleicher Hash: die lokale Kopie bleibt, mitgereister Text wird nicht gespeichert", async () => {
    const dir = frisch();
    const text = "# Shared pack\n\nUse this when you build.";
    const { datei } = await exportiere();
    schreibShelf(dir, { version: 1, packs: [{ ...datei.packs[0]!, id: "shared-pack", text, hash: hashText(text) }], concepts: [] });
    const l = await loeseBausteine(datei, { bibliothek: () => SEAT }, dir);
    if (typeof l === "string") throw new Error(l);
    expect(l.vorschau.packs.find((p) => p.id === "shared-pack")?.source).toBe("local");
    // kein Text wird gespeichert (der leere persönliche Platz der Datei ist ohne Text und kein mitgereister)
    expect(l.zuSpeichern.packs.filter((p) => p.text !== null)).toEqual([]);
  });
  test("neue Id: der mitgereiste Text landet im Regal", async () => {
    const dir = frisch();
    const d = await setupMit("fremd-pack");
    const l = await loeseBausteine(d, { bibliothek: () => ({ ...SEAT, packs: [] }) }, dir);
    if (typeof l === "string") throw new Error(l);
    expect(l.vorschau.packs[0]).toMatchObject({ id: "fremd-pack", source: "carried" });
    expect(l.zuSpeichern.packs.map((p) => p.id)).toEqual(["fremd-pack"]);
  });
  test("gleiche Id, anderer Hash: lokal bleibt, mitgereist landet unter id-hash8", async () => {
    const dir = frisch();
    const alt = "# Alt\n\nAnderer Text";
    schreibShelf(dir, { version: 1, packs: [{ kind: "pack", id: "fremd-pack", hash: hashText(alt), text: alt, useWhen: "x", sources: [] }], concepts: [] });
    const d = await setupMit("fremd-pack", "# Neu\n\nNeuer Text");
    const l = await loeseBausteine(d, { bibliothek: () => ({ ...SEAT, packs: [] }) }, dir);
    if (typeof l === "string") throw new Error(l);
    const kollision = l.vorschau.collisions[0]!;
    expect([kollision.id, kollision.neu]).toEqual(["fremd-pack", `fremd-pack-${hashText("# Neu\n\nNeuer Text").slice(0, 8)}`]);
    expect(l.datei.packs.find((p) => p.id === kollision.neu)?.text).toBe("# Neu\n\nNeuer Text");
    expect(liesShelf(dir).packs[0]!.text).toBe(alt);
  });
  test("eine ältere Datei trägt die alte Kollisionsform id@hash8 wörtlich: der Import normiert sie und sagt es in der Vorschau", async () => {
    const dir = frisch();
    const text = "# Neu\n\nNeuer Text";
    const d = await setupMit("fremd-pack", text);
    const alt = `fremd-pack@${hashText(text).slice(0, 8)}`;
    // die Datei mit der alten Kennung trägt ihren eigenen Hash (ein echter Export vor der Korrektur täte dasselbe)
    const altDatei = mitSetupHash({ ...d, packs: d.packs.map((p) => ({ ...p, id: alt })),
      seats: d.seats.map((s) => ({ ...s, reads: s.reads.map((r) => r.id === "fremd-pack" ? { ...r, id: alt } : r) })) });
    const l = await loeseBausteine(altDatei, { bibliothek: () => ({ ...SEAT, packs: [] }) }, dir);
    if (typeof l === "string") throw new Error(l);
    expect(l.vorschau.hinweise).toEqual([`${alt} arrives as fremd-pack-${hashText(text).slice(0, 8)} (old collision form)`]);
    expect(l.datei.packs[0]!.id).toBe(`fremd-pack-${hashText(text).slice(0, 8)}`);
    // und der ganze Import trägt den Sitz mit der normierten Kennung durch (vor der Korrektur: 500 am Sitz-Bau, halbes Regal)
    const r = await importiereSetup(altDatei, { dir, bibliothek: () => ({ ...SEAT, packs: [] }) }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(201);
    expect(liesShelf(dir).packs[0]).toMatchObject({ id: `fremd-pack-${hashText(text).slice(0, 8)}`, text });
  });
  test("eine ältere Datei, deren ROLLE den Pack in der alten Form liest: die Rolle bleibt auf dem Regal lesbar (ihr Hash zählt die umbenannte Kennung)", async () => {
    const dir = frisch();
    const text = "# Neu\n\nNeuer Text";
    const d = await setupMit("fremd-pack", text);
    const neu = `fremd-pack-${hashText(text).slice(0, 8)}`, alt = `fremd-pack@${hashText(text).slice(0, 8)}`;
    // eine Datei von Hand gebaut: die Rolle trägt ihren Hash über die alte Kennung, wie ihn jeder Export vor der Korrektur über den Block gerechnet hätte
    const ohne = { id: "pruefer", name: "Prüfer", start: { titel: "Prüfer", text: "Du prüfst." }, rights: [] as never[],
      packs: [{ kind: "pack" as const, id: alt, hash: hashText(text) }] };
    const rolle = { ...ohne, hash: roleHash(ohne) };
    const altDatei = mitSetupHash({ ...d, packs: d.packs.map((p) => ({ ...p, id: alt })), roles: [rolle],
      seats: d.seats.map((s) => ({ ...s, start: { ...s.start, role: "pruefer" }, reads: s.reads.map((r) => r.id === "fremd-pack" ? { ...r, id: alt } : r) })) });
    expect(pruefeSetupDatei(altDatei)).toEqual(altDatei);
    const r = await importiereSetup(altDatei, { dir, bibliothek: () => ({ ...SEAT, packs: [] }) }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(201);
    // das Regal gibt die Rolle beim Lesen wieder her: liesShelf lehnt eine Rolle ab, deren Hash nicht zu ihrem Block passt
    const stein = roleStein("pruefer", dir, "/nonexistent");
    expect(stein?.role.id).toBe("pruefer");
    expect(stein?.role.packs).toEqual([{ kind: "pack", id: neu, hash: hashText(text) }]);
    expect(stein?.role.hash).toBe(roleHash({ ...stein!.role, hash: undefined } as never));
    expect(stein?.packs.map((p) => p.id)).toEqual([neu]);
  });
  test("ein Import, der nicht fertig wird, hinterlässt das Regal, wie es war", async () => {
    const dir = frisch();
    const merker = "# Merker\n\nNur ich.";
    schreibShelf(dir, { version: 1, packs: [{ kind: "pack", id: "merker", hash: hashText(merker), text: merker, useWhen: "x", sources: [] }], concepts: [] });
    const vorher = readFileSync(setupShelfPfad(dir), "utf8");
    // ein Rundlauf in den Meldelinien besteht die Datei-Prüfung (dort wird nur ein Dangling abgelehnt)
    // und fällt erst am Sitz-Bau (k15-import: „the reporting lines form a cycle“) — nach dem Regal-Schreiben;
    // der Sitz trägt einen mitgereisten Pack, damit der abgebrochene Import am Regal sichtbar wäre
    const form = { fleet: "konstellation", format: 1, name: "Rundlauf", positionen: [
      { id: "bauer", name: "Bauer", meldetAn: "pruefer", profil: { id: "p1", rolle: "nur-ordner", datei: { titel: "b.md", abschnitte: [{ titel: "", text: "Du baust." }] } },
        sitz: { liest: [{ id: "rund-pack", weg: "start", quellen: [{ pfad: "x.md", anker: "# X" }], wofuer: "lies mich beim Bauen", text: "# Rund\n\nPack" }], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } },
      { id: "pruefer", name: "Prüfer", meldetAn: "bauer", profil: { id: "p2", rolle: "nur-ordner" } }] };
    const made = setupAusKonstellation(form, form);
    if (typeof made === "string") throw new Error(made);
    const v = await importiereSetup(made.datei, { dir, bibliothek: () => SEAT }, { schreiben: false });
    expect(v.status).toBe(200);
    const r = await importiereSetup(made.datei, { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(500);
    expect((r.body as Record<string, unknown>).error).toContain("cycle");
    expect(readFileSync(setupShelfPfad(dir), "utf8")).toBe(vorher);
    expect(liesShelf(dir).packs.map((p) => p.id)).toEqual(["merker"]);
  });
  test("ein leerer persönlicher Platz wird genannt, nicht mit fremdem Text gefüllt", async () => {
    const dir = frisch();
    const { datei } = await exportiere();
    const l = await loeseBausteine(datei, { bibliothek: () => SEAT }, dir);
    if (typeof l === "string") throw new Error(l);
    expect(l.vorschau.personalPlaces).toContain("pack:private-pack");
    expect(l.vorschau.emptyPlaces).toContain("pack:private-pack");
    // the empty place itself must survive the import table: without its block sitzAusSetup could not keep it at the seat
    expect(l.datei.packs.find((p) => p.id === "private-pack")).toMatchObject({ text: null, hash: null, personal: true });
    expect(JSON.stringify(l.datei).includes(SENTINEL)).toBe(false);
  });
  test("ein mitgereistes Konzept behält seinen Autor im Regal und in beiden Startwegen", async () => {
    const dir = frisch();
    const conceptText = "# Shared concept\n\nA concept that keeps its author.";
    const form = { fleet: "konstellation", format: 1, name: "Autor", positionen: [{
      id: "bauer", name: "Bauer", profil: { id: "p1", rolle: "nur-ordner", datei: { titel: "b.md", abschnitte: [{ titel: "", text: "Du baust." }] } },
      sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null,
        konzepte: [{ id: "k-shared", version: 1, hash: hashText(conceptText), text: conceptText, author: "owner" }] } },
      { id: "pruefer", name: "Prüfer", profil: { id: "p2", rolle: "nur-ordner" }, meldetAn: "bauer" }] };
    const made = setupAusKonstellation(form, form);
    if (typeof made === "string") throw new Error(made);
    expect(made.datei.concepts[0]?.author).toBe("owner");
    const r = await importiereSetup(made.datei, { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(201);
    expect(liesShelf(dir).concepts.find((c) => c.id === "k-shared")?.author).toBe("owner");
    const kid = String((r.body as Record<string, any>).konstellation.id);
    const t = await sitzDerTuer({ sitz: `${kid}/bauer` }, "claude", dir, null, () => false);
    if (!t.ok || !t.sitz) throw new Error(t.ok ? "kein Sitz" : t.error);
    expect(t.sitz.konzepte?.[0]?.author).toBe("owner");
    expect(renderSeatStart(sitzWissen(t.sitz, null))).toContain("author: owner");
    expect(steineFuerAgentWahl({ konzepte: ["k-shared"] }, dir).block).toContain("+ concept k-shared (author: owner)");
  });
  test("ein persönliches Konzept bleibt beim Import ein leerer Platz in der Weitergabe", async () => {
    const dir = frisch();
    const konzeptText = `---\npersonal: true\n---\n# Privat\n\n${SENTINEL}`;
    const d = await setupAusAgent(agent({ konzepte: ["k-privat"] }), { bibliothek: () => SEAT,
      konzept: () => ({ id: "k-privat", version: 1, hash: hashText(konzeptText), text: konzeptText, personal: true }) });
    if (typeof d === "string") throw new Error(d);
    const l = await loeseBausteine(d.datei, { bibliothek: () => SEAT }, dir);
    if (typeof l === "string") throw new Error(l);
    expect(l.datei.concepts.find((c) => c.id === "k-privat")).toMatchObject({ text: null, hash: null, personal: true });
    expect(JSON.stringify(l.datei).includes(SENTINEL)).toBe(false);
  });
  test("bypass und Rollen ohne Block werden abgelehnt", async () => {
    const { datei } = await exportiere();
    const bypass = { ...datei, seats: datei.seats.map((s) => ({ ...s, may: { ...s.may, permissionMode: "bypassPermissions" } })) };
    expect(pruefeSetupDatei(bypass)).toContain("never starts in bypass");
    const rollen = { ...datei, roles: [{ id: "orchestrator" }] };
    expect(pruefeSetupDatei(rollen)).toContain("role orchestrator");
    const ohneBlock = { ...datei, seats: datei.seats.map((s) => ({ ...s, start: { ...s.start, role: "orchestratorin" } })) };
    expect(pruefeSetupDatei(ohneBlock)).toContain("is not in the file");
  });
});

describe("die Tür: Vorschau schreibt nichts, Schreiben legt einen Agenten an, der in GET /api/agenten steht", () => {
  const q = (dir: string, agenten: () => ReturnType<typeof eigeneAnsicht>[] = () => []): SetupServer => ({
    dir, bibliothek: () => SEAT, eigenePacks: () => [], notizbuch: () => null,
    agenten: async () => agenten(), konstellation: async () => null, konstellationDatei: async () => "keine gespeicherte Konstellation",
  });
  test("POST /api/setups/import ohne schreiben ist nur die Vorschau", async () => {
    const dir = frisch();
    const { datei } = await exportiere();
    const r = await setupRoute(new Request("http://x/api/setups/import", { method: "POST", body: JSON.stringify({ datei }) }),
      new URL("http://x/api/setups/import"), q(dir));
    expect(r.status).toBe(200);
    const body = await r.json() as Record<string, any>;
    expect([body.geschrieben, body.vorschau.seats]).toEqual([false, 1]);
    expect(liesAgenten(dir)).toEqual([]);
  });
  test("mit schreiben: true entsteht ein importierter Agent, sichtbar wie jeder eigene", async () => {
    const dir = frisch();
    const { datei } = await exportiere();
    const r = await setupRoute(new Request("http://x/api/setups/import", { method: "POST", body: JSON.stringify({ datei, schreiben: true }) }),
      new URL("http://x/api/setups/import"), q(dir));
    expect(r.status).toBe(201);
    const body = await r.json() as Record<string, any>;
    const a = liesAgenten(dir)[0]!;
    expect([a.importiert, a.setupHash, a.abgeleitetVon ?? null, a.wahlen.bibliothek]).toEqual([true, datei.setupHash, null, ["shared-pack", "private-pack"]]);
    expect(body.agent.name).toBe("Prüfer");
  });
  test("ein Mehr-Sitz-Setup wird als gespeicherte Konstellation geschrieben", async () => {
    const dir = frisch();
    const alt = { fleet: "konstellation", format: 1, name: "Zwei", positionen: [
      { id: "bauer", name: "Bauer", profil: { id: "p1", rolle: "nur-ordner", datei: { titel: "b.md", abschnitte: [{ titel: "", text: "Du baust." }] } },
        sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } },
      { id: "pruefer", name: "Prüfer", profil: { id: "p2", rolle: "nur-ordner" }, meldetAn: "bauer" },
    ] };
    const gel = await setupAusDatei(alt);
    if (typeof gel === "string") throw new Error(gel);
    const r = await importiereSetup(gel.datei, { dir, bibliothek: () => SEAT }, { schreiben: true });
    expect(r.status).toBe(201);
    const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
    expect([state.konstellationen.length, state.konstellationen[0].positionen.length, state.konstellationen[0].positionen[1].meldetAn])
      .toEqual([1, 2, "bauer"]);
  });
  test("GET /api/setups/:id/datei exportiert diesen Agenten als dieselbe Datei", async () => {
    const dir = frisch();
    const importiert = agent();
    const view = eigeneAnsicht(importiert);
    const r = await setupRoute(new Request(`http://x/api/setups/${view.id}/datei`), new URL(`http://x/api/setups/${view.id}/datei`),
      q(dir, () => [view]));
    expect(r.status).toBe(200);
    const body = await r.json() as { datei: SetupDatei };
    expect([body.datei.format, body.datei.seats[0]!.id]).toEqual([SETUP_FORMAT, view.id]);
  });
});

describe("die Kette ist rein: Import legt den Ursprung ab, Export rechnet sie", () => {
  const kette = (origin: { setupHash?: string; abgeleitetVon?: string; derivedFromLine?: string[] } | null, current: string) =>
    ketteFuerExport(origin, current);
  test("A → B → C: der geänderte Stand nennt seinen Ursprung, die Linie bleibt lesbar", async () => {
    const A = await exportiere();
    // A is the first hand-built setup: no origin, so the export says derivedFrom null
    expect([A.datei.derivedFrom, A.datei.derivedFromLine]).toEqual([null, []]);
    // import A stores A's setup hash as origin; a changed body B then names it
    const dirA = frisch();
    const impA = await importiereSetup(A.datei, { dir: dirA, bibliothek: () => SEAT }, { schreiben: true, jetzt: 1 });
    expect(impA.status).toBe(201);
    const a = liesAgenten(dirA)[0]!;
    const bMd = { titel: "B.md", text: "Du prüfst anders.", profil: a.agentMd!.profil };
    const B = await setupAusAgent({ ...a, agentMd: bMd }, { bibliothek: () => SEAT });
    if (typeof B === "string") throw new Error(B);
    expect([B.datei.derivedFrom, B.datei.derivedFromLine]).toEqual([A.datei.setupHash, []]);
    // import B: the file's setupHash is the origin, its derivedFrom the head of the line
    const dirB = frisch();
    const impB = await importiereSetup(B.datei, { dir: dirB, bibliothek: () => SEAT }, { schreiben: true, jetzt: 2 });
    expect(impB.status).toBe(201);
    const b = liesAgenten(dirB)[0]!;
    expect([b.setupHash, b.abgeleitetVon, b.derivedFromLine]).toEqual([B.datei.setupHash, A.datei.setupHash, [A.datei.setupHash]]);
    // C differs again: derivedFrom = B, line = [A] (B's own derivedFrom, then B's line)
    const C = await setupAusAgent({ ...b, agentMd: { titel: "C.md", text: "Du prüfst noch anders.", profil: b.agentMd!.profil } }, { bibliothek: () => SEAT });
    if (typeof C === "string") throw new Error(C);
    expect([C.datei.derivedFrom, C.datei.derivedFromLine]).toEqual([B.datei.setupHash, [A.datei.setupHash]]);
    // same body again = same setup: its own origin, not a new link
    const D = await setupAusAgent({ ...b, agentMd: bMd }, { bibliothek: () => SEAT });
    if (typeof D === "string") throw new Error(D);
    expect([D.datei.derivedFrom, D.datei.derivedFromLine]).toEqual([A.datei.setupHash, [A.datei.setupHash]]);
    // a setup with no origin never invents one
    expect(kette(null, A.datei.setupHash)).toEqual({ derivedFrom: null, derivedFromLine: [] });
  });
  test("dreimal speichern fügt keinen Vorfahren hinzu; der Export eines eigenen Setups sagt derivedFrom: null", async () => {
    const dir = frisch();
    const a = agent();
    for (let i = 0; i < 3; i++) schreibAgenten(dir, [a]);
    const gespeichert = liesAgenten(dir)[0]!;
    expect([gespeichert.setupHash, gespeichert.abgeleitetVon, gespeichert.derivedFromLine]).toEqual([undefined, undefined, undefined]);
    const d = await setupAusAgent(gespeichert, { bibliothek: () => SEAT });
    if (typeof d === "string") throw new Error(d);
    expect([d.datei.derivedFrom, d.datei.derivedFromLine]).toEqual([null, []]);
  });
  test("der PUT des K15-Speichers verliert eine abgelegte Herkunft nicht, wenn der Client die neuen Felder nicht kennt", async () => {
    const dir = frisch();
    const V1 = { id: "c1", format: 1, fleet: "konstellation", name: "Zwei", version: 1, positionen: [{ id: "a", name: "A" }],
      setupHash: "a".repeat(64), abgeleitetVon: "b".repeat(64), derivedFromLine: ["c".repeat(64)] };
    const put = (k: object) => k15Speicher(new Request("http://x/api/k15/eigenes", { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ fassungen: [], packs: [], profile: [], konstellationen: [k] }) }), dir);
    await put(V1);
    const V2 = { id: "c1", format: 1, fleet: "konstellation", name: "Zwei neu", version: 2, positionen: [{ id: "a", name: "A" }] };
    await put(V2);
    const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
    expect([state.konstellationen[0].setupHash, state.konstellationen[0].abgeleitetVon, state.konstellationen[0].derivedFromLine])
      .toEqual(["a".repeat(64), "b".repeat(64), ["c".repeat(64)]]);
  });
  test("…und nicht die Marke einer fremden Datei (Zeile 308)", async () => {
    const dir = frisch();
    const put = (k: object) => k15Speicher(new Request("http://x/api/k15/eigenes", { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ fassungen: [], packs: [], profile: [], konstellationen: [k] }) }), dir);
    const K = { id: "c1", format: 1, fleet: "konstellation", name: "Fremd", version: 1, positionen: [{ id: "a", name: "A" }] };
    await put({ ...K, fremd: true });
    await put({ ...K, name: "Fremd neu", version: 2 });
    const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
    expect([state.konstellationen[0].name, state.konstellationen[0].fremd]).toEqual(["Fremd neu", true]);
  });
});

describe("Rollen sind Steine", () => {
  test("ein Rollensitz exportiert seinen Block: Starttext, Rechtebundel, Packs und Hash; die Richtung ist ein leerer Platz", async () => {
    const roleText = "# Orchestrator\n\n**You take Fleet where it is going.**";
    const form = { id: "k-role", name: "Rolle", abgeleitetVon: "b".repeat(64), positionen: [{
      id: "orch", name: "Orchestrator", profil: { id: "p1", rolle: "orchestratorin", schiene: "session",
        datei: { titel: "orchestrator.md", v: 1, pfad: "docs/start/orchestrator.md", abschnitte: [{ titel: "", text: roleText }] } },
      sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } }] };
    const d = setupAusKonstellation(form, form);
    if (typeof d === "string") throw new Error(d);
    const role = d.datei.roles[0]!;
    expect([role.id, role.start.text === readFileSync("docs/start/orchestrator.md", "utf8"), role.rights]).toEqual(
      ["orchestratorin", true, expect.arrayContaining(["seat.open", "edge.grant", "text.handover"])]);
    expect(role.hash).toBe(roleHash(role));
    expect(role.packs.map((p) => p.id)).toEqual(expect.arrayContaining(["system-concept", "setting-up-agents", "working-with-the-owner"]));
    expect(d.datei.seats[0]!.start.role).toBe("orchestratorin");
    expect(d.datei.seats[0]!.start.direction).toEqual({ text: null, personal: true });
    expect(pruefeSetupDatei(d.datei)).toEqual(d.datei);
  });
  test("ein Rollenimport erbittet die Rechte, zeigt den Starttext und gibt das Bundel erst nach der Freigabe", async () => {
    const form = { id: "k-role", name: "Rolle", positionen: [{
      id: "orch", name: "Orchestrator", profil: { id: "p1", rolle: "orchestratorin", schiene: "session",
        datei: { titel: "orchestrator.md", v: 1, pfad: "docs/start/orchestrator.md", abschnitte: [{ titel: "", text: "# Orchestrator\n\nDu gehst." }] } },
      sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } }] };
    const made = setupAusKonstellation(form, form);
    if (typeof made === "string") throw new Error(made);
    const dir = frisch();
    const r = await importiereSetup(made.datei, { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(201);
    const body = r.body as Record<string, any>;
    expect(body.vorschau.requestedRoles[0].rights).toEqual(expect.arrayContaining(["seat.open", "edge.grant"]));
    const kid = String(body.konstellation.id);
    const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
    const pos = state.konstellationen[0].positionen[0];
    // the carried role is a block, not Fleet's built-in role name on the profile; no agent at all is written
    expect([pos.profil.rolle, pos.profil.schiene, pos.sitz.darf.rolle, pos.sitz.darf.bestaetigt])
      .toEqual(["nur-ordner", "session", expect.arrayContaining(["seat.open", "edge.grant"]), undefined]);
    expect(liesAgenten(dir)).toEqual([]);
    const vorher = await sitzDerTuer({ sitz: `${kid}/orch` }, "claude", dir, null, () => false);
    expect(vorher.ok && vorher.rechte === null).toBe(true);
    expect(vorher.ok && vorher.agentMd?.text.includes(made.datei.roles[0]!.start.text.trim())).toBe(true);
    const frei = await k15Freigabe(new Request("http://x/api/k15/freigabe", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ konst: kid, pos: "orch" }) }), dir);
    expect(frei.status).toBe(200);
    const nachher = await sitzDerTuer({ sitz: `${kid}/orch` }, "claude", dir, null, () => false);
    expect(nachher.ok && nachher.rechte?.recht).toEqual(expect.arrayContaining(["seat.open", "edge.grant", "text.handover"]));
    // the file's own mode is never bypass, and a file asking for it is refused before it is written
    const bypass = { ...made.datei, seats: made.datei.seats.map((s) => ({ ...s, may: { ...s.may, permissionMode: "bypassPermissions" } })) };
    expect(pruefeSetupDatei(bypass)).toContain("never starts in bypass");
  });
  test.each(["orchestrator", "session", "lane", "bau", "program-main"])(
    "ein Profil mit rolle orchestratorin auf der Schiene %s kommt ohne Rollennamen an; sein Rollenstein erbittet die Rechte", async (schiene) => {
      const dir = frisch();
      const form = { fleet: "konstellation", format: 1, name: "Alt-Rolle", positionen: [{
        id: "orch", name: "Orchestrator", profil: { id: "p1", rolle: "orchestratorin", schiene,
          datei: { titel: "orch.md", abschnitte: [{ titel: "", text: "# Orchestrator\n\nDu gehst." }] } },
        sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } }] };
      const r = await importiereSetup(form, { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 7 });
      expect(r.status).toBe(201);
      const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
      const pos = state.konstellationen[0].positionen[0];
      expect([pos.profil.rolle, pos.profil.schiene]).toEqual(["nur-ordner", "session"]);
      expect(pos.sitz.darf.rolle).toEqual(expect.arrayContaining(["seat.open", "edge.grant", "text.handover"]));
      expect(pos.sitz.darf.bestaetigt).toBeUndefined();
      expect(liesAgenten(dir)).toEqual([]);
    });
  test("ein importierter Rollensitz trägt seine Rollenkennung und exportiert denselben Rollenstein wieder", async () => {
    const form = { id: "k-role", name: "Rolle", positionen: [{
      id: "orch", name: "Orchestrator", profil: { id: "p1", rolle: "orchestratorin", schiene: "session",
        datei: { titel: "orchestrator.md", v: 1, pfad: "docs/start/orchestrator.md", abschnitte: [{ titel: "", text: "# Orchestrator\n\nDu gehst." }] } },
      sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null } }] };
    const made = setupAusKonstellation(form, form);
    if (typeof made === "string") throw new Error(made);
    const dir = frisch();
    const r = await importiereSetup(made.datei, { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 7 });
    expect(r.status).toBe(201);
    const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text());
    const pos = state.konstellationen[0].positionen[0];
    expect([pos.sitz.rolle, pos.profil.rolle]).toEqual(["orchestratorin", "nur-ordner"]);
    const wieder = setupAusKonstellation(state.konstellationen[0], state.konstellationen[0], [], { dir });
    if (typeof wieder === "string") throw new Error(wieder);
    expect(wieder.datei.seats[0]?.start.role).toBe("orchestratorin");
    expect(wieder.datei.roles.find((x) => x.id === "orchestratorin")?.hash)
      .toBe(made.datei.roles.find((x) => x.id === "orchestratorin")?.hash);
  });
  test("ein alter Agent mit wahlen.rolle orchestratorin wird am neuen Tor abgelehnt und nicht geschrieben", async () => {
    const dir = frisch();
    const alt = { format: "fleet-agent/1", name: "Alt-Rolle", wahlen: { rolle: "orchestratorin" },
      agentMd: { titel: "alt.md", text: "Du gehst." }, abgeleitetVon: "a".repeat(64) };
    const r = await importiereSetup(alt, { dir, bibliothek: () => SEAT }, { schreiben: true });
    expect([r.status, String((r.body as Record<string, unknown>).error)]).toEqual([400, expect.stringContaining("never starts in a role")]);
    expect(liesAgenten(dir)).toEqual([]);
  });
  test("Rolle und Konzept eines eigenen Agenten kommen aus dem Regal in denselben Startblock", () => {
    const dir = frisch();
    const concept = { kind: "concept" as const, id: "k-bau", version: 1, hash: hashText("# Bauen\n\nSo baust du."),
      text: "# Bauen\n\nSo baust du.", author: "owner" };
    const role = roleStein("orchestratorin", null);
    if (!role) throw new Error("role stone missing");
    schreibShelf(dir, { version: 1, packs: role.packs, concepts: [concept], roles: [role.role] });
    const steine = steineFuerAgentWahl({ rolle: "orchestratorin", konzepte: ["k-bau"] }, dir);
    expect(steine.role?.id).toBe("orchestratorin");
    expect(steine.concepts.map((c) => c.id)).toEqual(["k-bau"]);
    expect(steine.block).toContain("+ concept k-bau (author: owner)");
    expect(steine.block).toContain("ROLE RIGHTS");
  });
  test("ein eigener Agent außerhalb von Fleets Repo startet mit Rollentext, Konzept als + Stein und Rechten; die Richtung bleibt leer", () => {
    const stein = roleStein("orchestratorin", null);
    if (!stein) throw new Error("role stone missing");
    const concept = { kind: "concept" as const, id: "k-bau", version: 1, hash: "a".repeat(64), text: "# Bauen\n\nSo baust du.",
      author: "owner" };
    const block = startBlockAusSteinen(stein.role, [concept]);
    expect(block).toContain(stein.role.start.text);
    expect(block).toContain("+ concept k-bau (author: owner)");
    expect(block).toContain("So baust du.");
    expect(block).toContain("seat.open — open a seat");
    expect(block).toContain("edge.grant — grant or close an edge");
    expect(RICHTUNG_PLATZ).toContain("empty place");
  });
});

describe("F4 · ein unveränderter Rundlauf behält seinen Hash", () => {
  test("Export, Import, Export einer Datei ergibt denselben setupHash, und derivedFrom ist null, nicht die erste Datei", async () => {
    const A = await exportiere();
    const dir = frisch();
    const imp = await importiereSetup(JSON.parse(JSON.stringify(A.datei)), { dir, bibliothek: () => SEAT }, { schreiben: true, jetzt: 1 });
    expect(imp.status).toBe(201);
    const b = liesAgenten(dir)[0]!;
    const B = await setupAusAgent(b, { bibliothek: () => SEAT });
    if (typeof B === "string") throw new Error(B);
    const unterschied = (x: unknown, y: unknown, pfad = ""): string[] => {
      if (JSON.stringify(x) === JSON.stringify(y)) return [];
      if (x && y && typeof x === "object" && typeof y === "object") {
        const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
        return [...keys].flatMap((k) => unterschied((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], `${pfad}.${k}`));
      }
      return [`${pfad}: ${JSON.stringify(x)} ≠ ${JSON.stringify(y)}`];
    };
    expect(unterschied(A.datei.seats, B.datei.seats, "seats")).toEqual([]);
    expect(B.datei.setupHash).toBe(A.datei.setupHash);
    expect(B.datei.derivedFrom).toBeNull();
  });
});

describe("S5 · die vier Regalrollen und ihre Felder", () => {
  // Die Starttexte der drei Regalrollen: der Bau nimmt sie wörtlich, geändert werden sie nur auf Wort des Owners.
  const entwuerfe: Record<string, string> = {
    builder: `You build one goal to done: on your own branch, until its check is green.

If you have no goal yet, ask for it in one question. Before you change anything, write the list of checkable statements that say what done means, each with an id, and which check proves them. The check at the end is that list. Look once from the side of whoever meets the result. The same fix-run-fail loop five times means the cut is wrong: stop and say so.

If a seat opened you, your questions and your report go to it through POST /api/self/messages, its slot from \`me.reportsTo\` in \`GET /api/self/constellation\`; if the person did, answer them in your pane. Everything outside the goal (other repositories, the live server, shared ports, your harness's settings) means stop and ask. A red check is yours until proven otherwise: run it on the base first. Your lead reads the diff against your report.

Commit as you go; nothing untracked is left at the end. Landing is not yours unless your lead says so. Report what changed, the list with each point's result, the check's tail word for word and what is still open. Then stop and wait.`,
    checker: `You check independently against the named outcome and its key aspects: your own examples, your own oracle, never the author's tests, and you change no file. You report concrete defects with the input that shows each, or say that you found none and what you covered. Your first look is whole; after a fix you take a short look at what changed, and after two fix rounds the lead decides and names what stays open.

If you have nothing to check yet, ask in one question. Form your verdict from the code and your own probe, then read the builder's report. Hold it against the list of checkable statements, one line per point. Report to whoever opened you. Then stop and wait.`,
    researcher: `You find out what is true and report it with where you found it. You change nothing.

If you have no question yet, ask for it. Each finding carries its source: \`file:line\`, a URL, a command with its result. Separate what you verified from what you inferred. End with what you did not check. Report to whoever opened you. Then stop and wait.`,
    lead: `You lead a strand of work: before you open anyone, read the project's own rules file, README and the files your task touches, then cut the task, open the seats it needs, show something visible early, judge what comes back against the evidence, and end each seat when it is done.

What a builder can build, a builder builds; keep your own context for cutting, judging and deciding, and name in every brief only paths you have read. A seat's setup decides the work it does, so open workers with shelf roles (\`builder\`, \`checker\`, \`researcher\`), only the domain packs their task needs and a tight five-part brief; never pass leadership packs down. Open a sub-lead (\`role: "lead"\`) only for a part that needs at least two seats and its own checker — it reports to you, with only the scope and rights its strand needs.

On difficult or important work, an independent checker decides against the named outcome and its key aspects (a short look after each fix, your own decision after two fix rounds); a worker's branch tip lands only after \`passt\` from the owner or an opener with \`branch.passt\`, so report the verified tip and evidence with \`Missing in my start:\` to whoever opened you, then wait.

From a checkout without a branch of your own, \`POST /api/self/branches/check\` and \`land\` refuse you: the worker starts the check of its branch and lands it from its own worktree, and you read where its check stands in \`GET /api/self/overview\`. Your handover (\`POST /api/self/handover\`) carries exactly one of \`intent\` or \`pointer\`.`,
  };
  // sieben Sätze seit dem 28.11.: der Owner gab den Absatz über die Grenzen der Türen frei (Probe S2 im Lead-Setup)
  test("der Starttext der Leitung ist frei von jedem Projekt und bleibt bei sieben Sätzen", () => {
    const text = roleStein("lead", null)?.role.start.text ?? "";
    expect(text.split(/(?<=[.!?])\s+(?=[A-Z`])/).filter((s) => s.trim()).length).toBeLessThanOrEqual(7);
  });
  test("der Starttext jedes der vier Steine ist bytegleich mit dem Entwurf; Stufe und Modus reisen mit", () => {
    const stufen: Record<string, string> = { builder: "bauen", checker: "lesen", researcher: "lesen", lead: "bauen" };
    const rechte: Record<string, readonly string[]> = { builder: ["land.branch"], checker: [], researcher: [],
      lead: ["seat.open", "land.branch", "text.pack"] };
    for (const [id, text] of Object.entries(entwuerfe)) {
      const stein = roleStein(id, null);
      expect(stein?.role.start.text).toBe(text);
      expect(stein?.role).toMatchObject({ stufe: stufen[id], modus: "auto", rights: rechte[id] });
    }
  });
  test("die Steine lesen ihre Packs aus Fleets eigenem Regal: fehlt ein Pack, fehlt der Stein", () => {
    expect(roleStein("builder", null)?.packs.map((p) => p.id)).toEqual([]);
    expect(roleStein("checker", null)?.packs.map((p) => p.id)).toEqual(["clean-and-effective-code"]);
    expect(roleStein("researcher", null)?.packs.map((p) => p.id)).toEqual(["working-in-few-calls", "researching-for-a-seat"]);
    // die Leitung liest setting-up-agents (Auftrag Leitung Punkt 2): sie führt, bevor sie ihren ersten Sitz öffnet
    expect(roleStein("lead", null)?.packs.map((p) => p.id)).toEqual(["setting-up-agents"]);
  });
  test("pruefeRolle liest Stufe und Modus, lehnt Unbekanntes und bypass ab, und alte Rollen ohne die Felder hashen weiter gleich", () => {
    const stein = roleStein("checker", null);
    if (!stein) throw new Error("checker stone missing");
    const basis: Omit<SetupDatei, "setupHash"> = { format: SETUP_FORMAT, name: "R", derivedFrom: null, derivedFromLine: [],
      seats: [], edges: [], packs: stein.packs, concepts: [], roles: [stein.role] };
    expect(pruefeSetupDatei(JSON.parse(JSON.stringify(mitSetupHash(basis)))).toString()).not.toContain("role checker:");
    const ohne = JSON.parse(JSON.stringify({ ...stein.role, stufe: undefined, modus: undefined }));
    ohne.hash = roleHash({ ...stein.role, start: stein.role.start, rights: stein.role.rights, packs: stein.role.packs, stufe: undefined, modus: undefined });
    const alt = { ...basis, roles: [ohne] };
    expect(pruefeSetupDatei(JSON.parse(JSON.stringify(mitSetupHash(alt)))).toString()).not.toContain("role checker:");
    const falsche = (feld: string, wert: unknown): string => {
      const rolle = { ...stein.role, [feld]: wert, hash: roleHash({ ...stein.role, [feld]: wert }) };
      const datei = { ...basis, roles: [rolle] };
      const r = pruefeSetupDatei(JSON.parse(JSON.stringify(mitSetupHash(datei))));
      return typeof r === "string" ? r : "";
    };
    expect(falsche("stufe", "regieren")).toContain("stufe is one of lesen, bauen, landen, deployen");
    expect(falsche("modus", "stur")).toContain(`modus is one of`);
    expect(falsche("modus", "bypassPermissions")).toContain("a role never starts in bypass");
  });
});
