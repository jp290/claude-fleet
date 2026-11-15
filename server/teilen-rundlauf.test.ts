// DIE PRÜFUNG DER RICHTUNG, SCHRITT 5: ein Setup aus jeder persönlichen und jeder reisenden Art von Wissen geht aus einer Fleet (Zustand A) als Datei
// hinaus und in eine zweite (Zustand B) hinein. Dieselben Texte kommen bei denselben Sitzen an; kein privater Text steht in der Datei, gleich in
// welcher Form er in A stand (umgebrochen, mit „> “ zitiert, mit CRLF, in einem längeren Absatz). Mängel 109, 111, 166, 167, 170, 297–299, 304 a/b.
// Alle Texte hier sind erfunden.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import { liesAgenten } from "./agenten";
import { hashText, importiereSetup, liesShelf, mitSetupHash, pruefeSetupDatei, roleStein, setupAusAgent, setupRoute,
  type SetupDatei, type SetupPack, type SetupServer } from "./setup-datei";
import { dateiFuer, leerePlaetze, sitzDerTuer, sitzWissen } from "./sitz-reise";
import type { SeatKnowledge } from "./sitz-wissen";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "teilen-rundlauf-")); ordner.push(o); return o; };

// ---- private Texte (erfunden), je ein Absatz über 40 Zeichen ----
const P_UMGANG = "Mit dieser Person sprichst du langsam und knapp, weil sie jede Antwort am Telefon liest und lange Listen hasst.";
const P_PLATZ = "Die Person arbeitet abends am liebsten an den Teilen, die niemand sonst sieht, und will dann nicht gestört werden.";
const P_NOTIZ = "Die Person hat zwei Katzen namens Fenchel und Kümmel und erwähnt sie in fast jedem zweiten Gespräch gern.";
const P_EINGETRAGEN = "Was ich als Importierende hier eintrug, gilt nur für mich und meinen eigenen Rechner, für niemanden sonst.";
const FREIE_INDEXZEILE = "- Wohnt in der Erfundenen Gasse 7 und mag keine Anrufe vor zehn";
const PRIVAT = [P_UMGANG, P_PLATZ, P_NOTIZ, P_EINGETRAGEN];

// ---- die reisenden Texte ----
const T_SHARED = "# Shared pack\n\nRead this when you build a thing that someone else will use tomorrow.";
const T_SHARED_2 = "# Shared pack\n\nA second text under the same name, from another seat's file.";
const T_REZEPT = "# Mein Rezept\n\nSo baue ich eine Tür: erst die Prüfung, dann der Weg, dann die Antwort.";
const LANG = `lange-kennung-${"x".repeat(78 - "lange-kennung-".length)}`; // 78 Zeichen: an der Grenze
const T_LANG = "# Lang\n\nA pack whose name runs close to the limit of eighty characters.";
const T_LANG_2 = "# Lang\n\nThe other text under the long name, from the second seat.";
const C_GEMEINSAM = "# Gemeinsam\n\nA concept both seats read, in its first wording.";
const C_GEMEINSAM_2 = "# Gemeinsam\n\nThe same concept in a second wording.";
const PURPOSE_PRUEFER = "Du prüfst genau diese eine Sache und meldest, was du gefunden hast.";

const pack = (id: string, text: string, extra: Partial<SetupPack> = {}): SetupPack =>
  ({ kind: "pack", id, hash: hashText(text), text, useWhen: `Read ${id}.`, sources: [{ path: `docs/packs/${id}.md`, anchor: `# ${id}` }], way: "start", ...extra });
const platz = (id: string): SetupPack => ({ kind: "pack", id, hash: null, text: null, personal: true, useWhen: null, sources: [] });

// A's Bibliothek: Fleets Register, eigene Packs (frei und persönlich) und der Platz der Person mit eigenem Text
const LIB_A: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "a", packs: [
  { id: "shared-pack", useWhen: "Read shared-pack.", sources: [{ path: "docs/packs/shared-pack.md", anchor: "# shared-pack" }], text: T_SHARED },
  { id: "mein-rezept", useWhen: "Read mein-rezept.", sources: [{ path: "eigene-packs/mein-rezept.md", anchor: "# Mein Rezept" }], text: T_REZEPT, privat: true },
  { id: "mein-umgang", useWhen: "Read mein-umgang.", sources: [{ path: "eigene-packs/mein-umgang.md", anchor: "# Umgang" }],
    text: `# Umgang\n\n${P_UMGANG}`, privat: true, personal: true },
  { id: "working-with-the-owner", useWhen: "Read this when you talk.", sources: [{ path: "eigene-packs/working-with-the-owner.md", anchor: "# W" }],
    text: `# W\n\n${P_PLATZ}`, personal: true, eigenerText: true },
] };
// B's Bibliothek: ein anderes Register (andere Texte unter denselben Namen) und ein eigener Pack für einen der Plätze
const B_EIGEN = "# Mein Umgang in B\n\nB's own text for this place, written by the person who imports.";
const B_REGISTER_WWTO = "# Working with the owner\n\nFleet's register text, written for another owner; it fills no place.";
const LIB_B: SeatKnowledge = { tree: "fleet", repoRoot: "/b", head: "b", packs: [
  { id: "shared-pack", useWhen: "Read shared-pack.", sources: [{ path: "docs/packs/shared-pack.md", anchor: "# shared-pack" }], text: "# Shared pack\n\nB's register text." },
  { id: LANG, useWhen: "Read lang.", sources: [{ path: `docs/packs/${LANG}.md`, anchor: "# Lang" }], text: "# Lang\n\nB's register text under the long name." },
  { id: "working-with-the-owner", useWhen: "Read this when you talk.", sources: [{ path: "docs/packs/working-with-the-owner.md", anchor: "# W" }],
    text: B_REGISTER_WWTO, personal: true },
  { id: "mein-umgang", useWhen: "Read mein-umgang.", sources: [{ path: "eigene-packs/mein-umgang.md", anchor: "# U" }], text: B_EIGEN, privat: true, personal: true },
] };

// A's Notizbuch des Leitsitzes: teilbare Notizen, persönliche, eine „project“-Notiz, die eine persönliche zitiert, und eine Indexzeile ohne Notiz
const notiz = (typ: string, text: string, marke = "") => `---\nname: n\ndescription: d\nmetadata:\n  type: ${typ}\n${marke}---\n\n${text}\n`;
const NOTIZBUCH_A = {
  index: ["# Memory", "- [Projekt](project.md) — wie gebaut wird", "- [Quelle](reference.md) — wo es steht", "- [Person](user.md) — wer sie ist",
    "- [Hinweis](feedback.md) — wie sie es will", "- [Zitat](zitat.md) — ein Satz von ihr", FREIE_INDEXZEILE].join("\n"),
  dateien: [
    { datei: "project.md", text: notiz("project", "Merge checks run on the helper, never beside the live sessions.") },
    { datei: "reference.md", text: notiz("reference", "The dashboard lives under /fleet, its ledger under the state folder.") },
    { datei: "user.md", text: notiz("user", P_NOTIZ) },
    { datei: "feedback.md", text: notiz("feedback", "Kurz antworten, ohne Listen.") },
    // „project“ der Art nach, aber sie zitiert die persönliche Notiz, umgebrochen und mit „> “: nach ihrem Inhalt bleibt sie daheim
    { datei: "zitat.md", text: notiz("project", `Sie sagte:\r\n> ${P_NOTIZ.slice(0, P_NOTIZ.indexOf(" ", 45))}\r\n> ${P_NOTIZ.slice(P_NOTIZ.indexOf(" ", 45) + 1)}`) },
  ] };

// DIE QUELLE von A's Konstellation: so kam sie nach A (ein Import ist der übliche Weg, eine Konstellation zu bekommen)
function quelle(): SetupDatei {
  const checker = roleStein("checker", null)!;
  const packs = [pack("shared-pack", T_SHARED), pack("mein-rezept", T_REZEPT, { sources: [{ path: "eigene-packs/mein-rezept.md", anchor: "# Mein Rezept" }] }),
    pack(LANG, T_LANG), platz("mein-umgang"), platz("working-with-the-owner"), ...checker.packs];
  const ref = (p: SetupPack) => ({ kind: "pack" as const, id: p.id, hash: p.hash });
  return mitSetupHash({ format: "fleet-setup/1", name: "Rundlauf", setupHash: "", derivedFrom: null, derivedFromLine: [],
    seats: [
      { id: "lead", name: "Lead", who: { harness: "claude", model: null, effort: null }, start: { purpose: { titel: "Lead.md", text: "Du leitest den Rundlauf." } },
        reads: [...packs.slice(0, 5).map(ref), { kind: "concept", id: "k-gemeinsam", hash: hashText(C_GEMEINSAM) }],
        may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null },
      { id: "pruefer", name: "Prüfer", who: { harness: "claude", model: null, effort: null },
        start: { role: "checker", direction: { text: null, personal: true }, purpose: { titel: "Pruefer.md", text: PURPOSE_PRUEFER } },
        reads: [ref(packs[0]!), ...checker.packs.map(ref)], may: { rechte: null, permissionMode: "acceptEdits" }, worksWith: { reportsTo: "lead" }, notebook: null },
    ],
    edges: [{ from: "pruefer", to: "lead", kind: "reports-to" }], packs,
    concepts: [{ kind: "concept", id: "k-gemeinsam", version: 1, hash: hashText(C_GEMEINSAM), text: C_GEMEINSAM }], roles: [checker.role] });
}

type Store = { konstellationen: Record<string, unknown>[] } & Record<string, unknown>;
const liesStore = (dir: string): Store => JSON.parse(readFileSync(join(dir, SPEICHER_DATEI), "utf8")) as Store;
const position = (st: Store, konst: string, pos: string): Record<string, unknown> & { sitz: Record<string, unknown> } =>
  (st.konstellationen.find((k) => k.id === konst)!.positionen as Record<string, unknown>[]).find((p) => p.id === pos) as never;

// A: die Quelle importiert, dann so verändert, wie Arbeit sie verändert: der Prüfer liest einen anderen Text unter zwei Namen des Leitsitzes und
// eine zweite Fassung des Konzepts; die Importierende trug in einen Platz ihren eigenen Text ein
async function zustandA(zusatz?: { id: string; text: string }): Promise<{ dir: string; konst: string }> {
  const dir = frisch();
  const imp = await importiereSetup(JSON.parse(JSON.stringify(quelle())), { dir, bibliothek: () => LIB_A }, { schreiben: true, jetzt: 1 });
  if (imp.status !== 201) throw new Error(JSON.stringify(imp.body));
  const konst = (imp.body.konstellation as { id: string }).id;
  const st = liesStore(dir);
  const lead = position(st, konst, "lead"), pruefer = position(st, konst, "pruefer");
  const lp = lead.sitz.persoenlich as Record<string, unknown>[];
  lp.find((x) => x.id === "mein-umgang")!.text = P_EINGETRAGEN;
  const pl = pruefer.sitz.liest as Record<string, unknown>[];
  pl.push({ id: "shared-pack", weg: "start", quellen: [], wofuer: "Read shared-pack.", text: T_SHARED_2 }, { id: LANG, weg: "start", quellen: [], wofuer: "Read lang.", text: T_LANG_2 });
  // ein Sitz-Block trägt eine Kennung nur einmal; der zweite Text unter demselben Namen kommt darum aus dem anderen Sitz
  pruefer.sitz.liest = pl.filter((x, i) => pl.findIndex((y) => y.id === x.id) === i || x.text === T_SHARED_2 || x.text === T_LANG_2)
    .filter((x) => !(x.id === "shared-pack" && x.text === T_SHARED));
  if (zusatz) (pruefer.sitz.liest as unknown[]).push({ id: zusatz.id, weg: "start", quellen: [], wofuer: "Read it.", text: zusatz.text });
  // ein Konzept steht im Sitz-Block unter konzepte und, als Text, unter liest (server/setup-datei.ts#sitzAusSetup)
  pruefer.sitz.konzepte = [{ id: "k-gemeinsam", version: 2, hash: hashText(C_GEMEINSAM_2), text: C_GEMEINSAM_2 }];
  (pruefer.sitz.liest as unknown[]).push({ id: "k-gemeinsam", weg: "start", quellen: [], wofuer: null, text: C_GEMEINSAM_2 });
  writeFileSync(join(dir, SPEICHER_DATEI), JSON.stringify(st));
  return { dir, konst };
}

// DIE TÜR des Exports (GET /api/setups/:id/datei), verdrahtet wie server.ts#setupServer und konstellationDateiFor
const server = (dir: string, wissen: SeatKnowledge, nb: typeof NOTIZBUCH_A | null): SetupServer => ({
  dir, bibliothek: () => wissen, agenten: async () => [],
  konstellation: async (id) => liesStore(dir).konstellationen.find((k) => k.id === id) ?? null,
  konstellationDatei: async (id) => dateiFuer(liesStore(dir).konstellationen.find((k) => k.id === id)!, { laeufe: [], modus: "auto",
    bibliothek: async () => wissen, notizbuch: async (profil) => profil === "setup-lead" ? nb : null }),
});
async function exportiere(dir: string, konst: string, wissen = LIB_A, nb: typeof NOTIZBUCH_A | null = NOTIZBUCH_A): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await setupRoute(new Request(`http://x/api/setups/${konst}/datei`), new URL(`http://x/api/setups/${konst}/datei`), server(dir, wissen, nb), true);
  return { status: r.status, body: await r.json() as Record<string, unknown> };
}

// eine unabhängige Lesart der Datei: jeder Text in ihr, Leerraum und Zitatzeichen weg — findet sie einen privaten Satz, ist er drin
const flach = (v: unknown): string => typeof v === "string" ? v : Array.isArray(v) ? v.map(flach).join(" ") : v && typeof v === "object" ? Object.values(v).map(flach).join(" ") : "";
const glatt = (t: string): string => t.replace(/[>\s]+/g, " ").trim();
const texteDesSitzes = async (dir: string, konst: string, pos: string, wissen: SeatKnowledge | null) => {
  const t = await sitzDerTuer({ sitz: `${konst}/${pos}` }, "claude", dir, null, () => false);
  if (!t.ok || !t.sitz) throw new Error(t.ok ? "kein Sitz" : t.error);
  return { sitz: t.sitz, liest: t.sitz.liest.map((p) => p.text).sort(), wissen: sitzWissen(t.sitz, wissen), leer: leerePlaetze(t.sitz, wissen), auftrag: t.sitz.auftrag?.text ?? null,
    notizen: (t.notizbuch?.notizen ?? []).map((n) => n.datei).sort() };
};

describe("Schritt 5 · ein Setup reist ganz von A nach B", () => {
  test("dieselben Texte bei denselben Sitzen, kein privater Text in der Datei, die Wahl der Importierenden bleibt ihre", async () => {
    const A = await zustandA();
    const ex = await exportiere(A.dir, A.konst);
    expect(ex.status).toBe(200);
    const datei = ex.body.datei as SetupDatei;
    expect(typeof pruefeSetupDatei(JSON.parse(JSON.stringify(datei)))).not.toBe("string");

    // KEIN PRIVATER TEXT, in keiner Form, und die Indexzeile ohne Notiz nicht
    const alles = glatt(flach(datei));
    for (const p of PRIVAT) expect(alles.includes(glatt(p))).toBe(false);
    expect(alles.includes(glatt(FREIE_INDEXZEILE))).toBe(false);
    // ...das Notizbuch reist nach Marke, Art und Inhalt (111)
    const lead = datei.seats.find((s) => s.id === "lead")!;
    expect(lead.notebook!.notes.filter((n) => n.text !== null).map((n) => n.id).sort()).toEqual(["project.md", "reference.md"]);
    expect(lead.notebook!.notes.filter((n) => n.personal).map((n) => n.id).sort()).toEqual(["feedback.md", "user.md", "zitat.md"]);
    expect(lead.notebook!.index.split("\n").sort()).toEqual(["- [Projekt](project.md) — wie gebaut wird", "- [Quelle](reference.md) — wo es steht"]);
    // ...der Rollensitz trägt seinen Purpose als Purpose (166), der Sitz seinen eigenen Modus, nicht den des Rechners (167)
    const pruefer = datei.seats.find((s) => s.id === "pruefer")!;
    expect(pruefer.start.purpose?.text).toBe(PURPOSE_PRUEFER);
    expect(pruefer.start.ownFile).toBeUndefined();
    expect(pruefer.may.permissionMode).toBe("acceptEdits");
    // ...jede Kennung in der neuen Form, unter ihrer Grenze, jeder Text unter eigener Kennung (299)
    const ids = [...datei.packs.map((p) => p.id), ...datei.concepts.map((c) => c.id)];
    expect(ids.filter((id) => id.includes("@"))).toEqual([]);
    expect(datei.packs.every((p) => p.id.length <= 80) && datei.concepts.every((c) => /^k-[a-z0-9-]{1,64}$/.test(c.id))).toBe(true);
    expect(datei.packs.filter((p) => p.id.startsWith("shared-pack")).map((p) => p.text).sort()).toEqual([T_SHARED, T_SHARED_2].sort());
    expect(datei.packs.filter((p) => p.id.startsWith("lange-kennung")).length).toBe(2);
    expect(datei.concepts.map((c) => c.text).sort()).toEqual([C_GEMEINSAM, C_GEMEINSAM_2].sort());
    // ...die leeren Plätze reisen leer, unter ihrer eigenen Kennung
    expect(datei.packs.filter((p) => p.personal).map((p) => p.id).sort()).toEqual(["mein-umgang", "working-with-the-owner"]);

    // B: ein zweiter Zustand mit einem anderen Register unter denselben Namen
    const B = frisch();
    const vor = await importiereSetup(JSON.parse(JSON.stringify(datei)), { dir: B, bibliothek: () => LIB_B }, { schreiben: false });
    const vorschau = vor.body.vorschau as { emptyPlaces: string[]; hinweise: string[] };
    // der Platz mit B's eigenem Pack ist gefüllt und gesagt; der, für den B nur Fleets Registertext hat, bleibt leer (170)
    expect(vorschau.emptyPlaces).toContain("pack:working-with-the-owner");
    expect(vorschau.emptyPlaces).not.toContain("pack:mein-umgang");
    expect(vorschau.hinweise.some((h) => h.includes("your own pack mein-umgang"))).toBe(true);
    const imp = await importiereSetup(JSON.parse(JSON.stringify(datei)), { dir: B, bibliothek: () => LIB_B }, { schreiben: true, jetzt: 2 });
    expect(imp.status).toBe(201);
    const konstB = (imp.body.konstellation as { id: string }).id;

    for (const pos of ["lead", "pruefer"]) {
      const a = await texteDesSitzes(A.dir, A.konst, pos, null), b = await texteDesSitzes(B, konstB, pos, LIB_B);
      expect(b.liest).toEqual(a.liest);
      expect(b.auftrag).toBe(a.auftrag);
    }
    const bLead = await texteDesSitzes(B, konstB, "lead", LIB_B), bPruefer = await texteDesSitzes(B, konstB, "pruefer", LIB_B);
    expect(bPruefer.auftrag).toBe(PURPOSE_PRUEFER);
    expect(bLead.notizen).toEqual(["project.md", "reference.md"]);
    expect(bLead.leer).toEqual([{ kind: "pack", id: "working-with-the-owner" }]);
    const texteB = bLead.wissen.packs.map((p) => p.text);
    expect(texteB).toContain(B_EIGEN);
    expect(texteB).not.toContain(B_REGISTER_WWTO);
    expect((position(liesStore(B), konstB, "pruefer").sitz.darf as { modus: string }).modus).toBe("acceptEdits");

    // B teilt weiter: der Rollensitz bleibt einer mit Purpose, die Plätze bleiben leer, kein Text von B's eigenem Pack reist (166, 304 a)
    const weiter = await exportiere(B, konstB, LIB_B, null);
    expect(weiter.status).toBe(200);
    const d2 = weiter.body.datei as SetupDatei;
    expect(d2.seats.find((s) => s.id === "pruefer")!.start.purpose?.text).toBe(PURPOSE_PRUEFER);
    expect(d2.packs.filter((p) => p.personal).map((p) => p.id).sort()).toEqual(["mein-umgang", "working-with-the-owner"]);
    expect(glatt(flach(d2)).includes(glatt("B's own text for this place"))).toBe(false);

    // DERSELBE IMPORT EIN ZWEITES MAL (298): kein 500 an der Grenze, keine weitere Kopie desselben Textes
    const vorher = liesShelf(B).packs.length;
    const nochmal = await importiereSetup(JSON.parse(JSON.stringify(datei)), { dir: B, bibliothek: () => LIB_B }, { schreiben: true, jetzt: 3 });
    expect(nochmal.status).toBe(201);
    expect(liesShelf(B).packs.length).toBe(vorher);
    expect(liesShelf(B).packs.every((p) => p.id.length <= 80)).toBe(true);
    const c = await texteDesSitzes(B, (nochmal.body.konstellation as { id: string }).id, "pruefer", LIB_B);
    expect(c.liest).toEqual((await texteDesSitzes(A.dir, A.konst, "pruefer", null)).liest);
  });

  // DIE PROBE IN JEDER FORM (109): ein privater Absatz, der in A in einen geteilten Text geriet, hält den Export auf
  const formen: [string, (t: string) => string][] = [
    ["umgebrochen", (t) => t.replace(/ (?=\S{6,})/g, "\n")],
    ["mit „> “ zitiert", (t) => t.split(" ").reduce((z, w, i) => z + (i % 7 === 0 ? "\n> " : " ") + w, "").trim()],
    ["mit CRLF", (t) => t.replace(/ /g, (_, i: number) => i % 30 < 1 ? "\r\n" : " ")],
    ["in einem längeren Absatz", (t) => `Zur Einleitung ein Satz ohne Belang, und dann: ${t} Danach geht es weiter wie immer.`],
    ["als JSON in einem Text", (t) => JSON.stringify({ zitat: t })],
    ["als Liste mit Betonung", (t) => t.split(", ").map((x, i) => `${i % 2 ? "1." : "-"} *${x}*`).join(",\n")],
    ["mit Trennstrich und unsichtbarem Zeichen", (t) => t.replace(/(\w{4})(\w{4,})/, "$1-\n$2").replace(" ", " \u200B")],
  ];
  for (const [wie, form] of formen) test(`ein privater Absatz ${wie} in einem geteilten Pack: die Datei geht nicht hinaus`, async () => {
    for (const p of [P_UMGANG, P_PLATZ, P_EINGETRAGEN]) {
      const A = await zustandA({ id: "zitat-pack", text: `# Zitat\n\n${form(p)}` });
      const ex = await exportiere(A.dir, A.konst);
      expect(ex.status).toBe(409);
      expect(String(ex.body.error)).toContain("persönlichen Text");
    }
  });
  test("eine Notiz, die einen privaten Pack in anderer Form zitiert, bleibt daheim, statt das Teilen aufzuhalten (111)", async () => {
    const A = await zustandA();
    const nb = { ...NOTIZBUCH_A, dateien: [...NOTIZBUCH_A.dateien, { datei: "pack-zitat.md", text: notiz("reference", `> ${P_UMGANG.replace(/ /g, "\n> ")}`) }] };
    const ex = await exportiere(A.dir, A.konst, LIB_A, nb);
    expect(ex.status).toBe(200);
    const lead = (ex.body.datei as SetupDatei).seats.find((s) => s.id === "lead")!;
    expect(lead.notebook!.notes.find((n) => n.id === "pack-zitat.md")?.personal).toBe(true);
  });
  test("personal: true hält auch eine project-Notiz daheim; personal: false gibt keine Notiz über die Person frei (Notizen schreiben Sitze, freigeben tut die Person)", async () => {
    const A = await zustandA();
    const nb = { index: "- [a](a.md)\n- [b](b.md)\n- [c](c.md)", dateien: [{ datei: "a.md", text: notiz("user", "Ein Sitz schrieb hier über die Person.", "personal: false\n") },
      { datei: "b.md", text: notiz("project", "Bleibt daheim, sagt die Marke.", "personal: true\n") }, { datei: "c.md", text: notiz("project", "Reist.") }] };
    const lead = ((await exportiere(A.dir, A.konst, LIB_A, nb)).body.datei as SetupDatei).seats.find((s) => s.id === "lead")!;
    expect(lead.notebook!.notes.filter((n) => n.text !== null).map((n) => n.id)).toEqual(["c.md"]);
    expect(lead.notebook!.index).toBe("- [c](c.md)");
  });
  test("der Text einer Notiz, die daheim bleibt, geht auch nicht in einem Ziel hinaus", async () => {
    const A = await zustandA();
    const st = liesStore(A.dir);
    position(st, A.konst, "pruefer").ziel = `Bitte beachte: ${P_NOTIZ}`;
    writeFileSync(join(A.dir, SPEICHER_DATEI), JSON.stringify(st));
    const ex = await exportiere(A.dir, A.konst);
    expect([ex.status, String(ex.body.error).includes("persönlichen Text")]).toEqual([409, true]);
  });
});

describe("Schritt 5 · Kennungen kollidieren nie still", () => {
  const ein = (packs: SetupPack[], concepts: SetupDatei["concepts"] = []): SetupDatei => mitSetupHash({ format: "fleet-setup/1", name: "Alt", setupHash: "",
    derivedFrom: null, derivedFromLine: [], seats: [
      { id: "a", name: "A", who: { harness: null, model: null, effort: null }, start: {}, reads: [...packs, ...concepts].map((b) => ({ kind: b.kind, id: b.id, hash: b.hash })),
        may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null },
      { id: "b", name: "B", who: { harness: null, model: null, effort: null }, start: {}, reads: [], may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null }],
    edges: [], packs, concepts, roles: [] });
  test("alte Form x@aaaaaaaa neben x-aaaaaaaa mit anderem Text: jeder Text bekommt seine Kennung (297)", async () => {
    const B = pack("x@aaaaaaaa", "# X\n\nText B under the old form."), C = pack("x-aaaaaaaa", "# X\n\nText C under the new form.");
    const dir = frisch();
    const imp = await importiereSetup(JSON.parse(JSON.stringify(ein([B, C]))), { dir }, { schreiben: true, jetzt: 1 });
    expect(imp.status).toBe(201);
    const t = await texteDesSitzes(dir, (imp.body.konstellation as { id: string }).id, "a", null);
    expect(t.liest).toEqual([B.text!, C.text!].sort());
    expect(t.sitz.liest.map((p) => p.id).sort()).toEqual(["x-aaaaaaaa", "x-aaaaaaaa-2"]);
  });
  test("die Datei trägt x und x-<hash8 von x>, das Regal hat x anders: jeder Text bleibt unter eigener Kennung", async () => {
    const A = pack("x", "# X\n\nText A."), B = pack(`x-${hashText("# X\n\nText A.").slice(0, 8)}`, "# X\n\nText B.");
    const dir = frisch();
    const lib: SeatKnowledge = { tree: "fleet", repoRoot: "/b", head: "b", packs: [{ id: "x", useWhen: "x", sources: [], text: "# X\n\nText C." }] };
    const imp = await importiereSetup(JSON.parse(JSON.stringify(ein([A, B]))), { dir, bibliothek: () => lib }, { schreiben: true, jetzt: 1 });
    expect(imp.status).toBe(201);
    const t = await texteDesSitzes(dir, (imp.body.konstellation as { id: string }).id, "a", null);
    expect(t.liest).toEqual([A.text!, B.text!].sort());
    expect(new Set(t.sitz.liest.map((p) => p.id)).size).toBe(2);
  });
  test("ein Konzept und ein Pack an der Grenze in der alten Form werden gelesen und normiert (299)", async () => {
    const lang = `${"p".repeat(79)}@bbbbbbbb`, k = { kind: "concept" as const, id: "k-alt@cccccccc", version: 1, hash: hashText("# K\n\nAlt."), text: "# K\n\nAlt." };
    const dir = frisch();
    const imp = await importiereSetup(JSON.parse(JSON.stringify(ein([pack(lang, "# P\n\nLong old form.")], [k]))), { dir }, { schreiben: true, jetzt: 1 });
    expect(imp.status).toBe(201);
    const t = await texteDesSitzes(dir, (imp.body.konstellation as { id: string }).id, "a", null);
    expect(t.sitz.liest.map((p) => p.id).sort()).toEqual(["k-alt-cccccccc", `${"p".repeat(71)}-bbbbbbbb`].sort());
  });
});

describe("Schritt 5 · ein leerer Platz bleibt ein Platz (304 a)", () => {
  test("ein importierter Agent mit leerem Platz trägt ihn beim zweiten Teilen wieder als Platz", async () => {
    const d = mitSetupHash({ format: "fleet-setup/1", name: "Einer", setupHash: "", derivedFrom: null, derivedFromLine: [],
      seats: [{ id: "einer", name: "Einer", who: { harness: null, model: null, effort: null }, start: { purpose: { titel: "E.md", text: "Du bist einer." } },
        reads: [{ kind: "pack", id: "shared-pack", hash: hashText(T_SHARED) }, { kind: "pack", id: "mein-umgang", hash: null }],
        may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null }],
      edges: [], packs: [pack("shared-pack", T_SHARED), platz("mein-umgang")], concepts: [], roles: [] });
    const dir = frisch();
    const ohneEigenen: SeatKnowledge = { ...LIB_B, packs: LIB_B.packs.filter((p) => p.id !== "mein-umgang") };
    expect((await importiereSetup(JSON.parse(JSON.stringify(d)), { dir, bibliothek: () => ohneEigenen }, { schreiben: true })).status).toBe(201);
    const a = liesAgenten(dir)[0]!;
    const weiter = await setupAusAgent(a, { dir, bibliothek: () => ohneEigenen });
    if (typeof weiter === "string") throw new Error(weiter);
    expect(weiter.datei.packs.find((p) => p.id === "mein-umgang")).toMatchObject({ personal: true, text: null, hash: null });
    expect(weiter.hinweise.some((h) => h.includes("mein-umgang"))).toBe(false);
  });
  test("hat Fleets Register einen Pack mit dem Namen des Platzes, reist beim zweiten Teilen trotzdem der Platz, nicht der Registertext (170)", async () => {
    const d = mitSetupHash({ format: "fleet-setup/1", name: "Einer", setupHash: "", derivedFrom: null, derivedFromLine: [],
      seats: [{ id: "einer", name: "Einer", who: { harness: null, model: null, effort: null }, start: { purpose: { titel: "E.md", text: "Du bist einer." } },
        reads: [{ kind: "pack", id: "shared-pack", hash: hashText(T_SHARED) }, { kind: "pack", id: "planning-with-the-owner", hash: null }],
        may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null }],
      edges: [], packs: [pack("shared-pack", T_SHARED), platz("planning-with-the-owner")], concepts: [], roles: [] });
    const dir = frisch();
    const REG = "# Planning with the owner\n\nFleet's library text, written for another owner.";
    const lib: SeatKnowledge = { ...LIB_B, packs: [...LIB_B.packs, { id: "planning-with-the-owner", useWhen: "p", sources: [{ path: "docs/packs/planning-with-the-owner.md", anchor: "# P" }], text: REG }] };
    expect((await importiereSetup(JSON.parse(JSON.stringify(d)), { dir, bibliothek: () => lib }, { schreiben: true })).status).toBe(201);
    const weiter = await setupAusAgent(liesAgenten(dir)[0]!, { dir, bibliothek: () => lib });
    if (typeof weiter === "string") throw new Error(weiter);
    expect(weiter.datei.packs.find((p) => p.id === "planning-with-the-owner")).toMatchObject({ personal: true, text: null });
    expect(JSON.stringify(weiter.datei)).not.toContain("written for another owner");
  });
});

describe("Schritt 5 · Checker-Runde 2", () => {
  test("ein Agent, der nur seinen leeren Platz liest, trägt ihn beim zweiten Teilen als Platz, auch wenn die Bibliothek den Namen hat", async () => {
    const d = mitSetupHash({ format: "fleet-setup/1", name: "Nur Platz", setupHash: "", derivedFrom: null, derivedFromLine: [],
      seats: [{ id: "nur", name: "Nur Platz", who: { harness: null, model: null, effort: null }, start: { purpose: { titel: "N.md", text: "Du hast nur einen Platz." } },
        reads: [{ kind: "pack", id: "planning-with-the-owner", hash: null }], may: { rechte: null, permissionMode: null }, worksWith: {}, notebook: null }],
      edges: [], packs: [platz("planning-with-the-owner")], concepts: [], roles: [] });
    const dir = frisch();
    const lib: SeatKnowledge = { ...LIB_B, packs: [...LIB_B.packs, { id: "planning-with-the-owner", useWhen: "p", sources: [], text: "# P\n\nFleet's library text for another owner." }] };
    expect((await importiereSetup(JSON.parse(JSON.stringify(d)), { dir, bibliothek: () => lib }, { schreiben: true })).status).toBe(201);
    const weiter = await setupAusAgent(liesAgenten(dir)[0]!, { dir, bibliothek: () => lib });
    if (typeof weiter === "string") throw new Error(weiter);
    expect(weiter.datei.packs).toEqual([expect.objectContaining({ id: "planning-with-the-owner", personal: true, text: null })]);
    // ...auch nachdem der Owner ihn geändert hat (sein PUT nimmt die Marke „[Zitat entfernt]“, die Herkunft bleibt)
    const { importiert: _i, ...geaendert } = liesAgenten(dir)[0]!;
    const danach = await setupAusAgent({ ...geaendert, name: "Umbenannt" }, { dir, bibliothek: () => lib });
    if (typeof danach === "string") throw new Error(danach);
    expect(danach.datei.packs).toEqual([expect.objectContaining({ id: "planning-with-the-owner", personal: true, text: null })]);
  });
  test("ein persönlicher Text, der mit einer Trennlinie beginnt, wird ganz gesucht; nur ein Kopf aus Schlüssel-Zeilen fällt weg", async () => {
    const { persoenlichIn } = await import("../src/sitz");
    const satz = "He lives near the lake with his daughter Mira and drives a red car.";
    expect(persoenlichIn({ t: satz }, [`---\n\n${satz}\n\n---\n\nRest.`])).not.toBeNull();
    expect(persoenlichIn({ t: "---\nname: n\ndescription: d\nmetadata:\n  type: user\n---" }, ["---\nname: n\ndescription: d\nmetadata:\n  type: user\n---\n\nKurz."])).toBeNull();
  });
});

describe("Schritt 5 · das Fenster zeigt einen leeren Platz als Platz (304 b)", () => {
  test("ein Name, den der Start als EMPTY PLACE trägt, heißt im Fenster „Empty place“, nicht „+ Context pack“", async () => {
    const { abweichungen, normal } = await import("../src/start-wahl");
    const w = { ...normal(), packs: ["shared-pack", "mein-umgang"] };
    const D = abweichungen(w, (x) => x, { standard: [], wort: (id) => id, platz: (id) => id === "mein-umgang" });
    expect(D.filter((d) => d.id.startsWith("pack:")).map((d) => d.wort)).toEqual(["Context pack: shared-pack", "Empty place: mein-umgang — yours to fill"]);
  });
});

// Prüfung des Fixups zu Schritt 5: die Probe der Setup-Datei sucht jeden ganzen persönlichen Text, und das Urteil über das Notizbuch sucht genauso
describe("kurze persönliche Texte und eine Notiz, die nur ihr Kopf ist", () => {
  const KURZ = "./ctl.sh restart";
  const KOPF = "---\nname: bank\ndescription: Die Person hat ihr Konto bei der Erfundenen Kreditbank\ntype: user\n---\n";
  test("eine Notiz nur aus ihrem Kopf ist ihr Inhalt: steht er in einem anderen Text der Datei, geht die Datei nicht hinaus", async () => {
    const { persoenlichIn } = await import("../src/sitz");
    expect(persoenlichIn({ seats: [{ goal: `siehe: ${KOPF}` }] }, [KOPF], 1)).toStartWith("--- name: bank description: Die Person");
    expect(persoenlichIn({ seats: [{ goal: "eine andere Notiz" }] }, [KOPF], 1)).toBeNull();
  });
  test("eine Notiz mit einem kurzen persönlichen Text bleibt daheim, und die Datei geht trotzdem hinaus", async () => {
    const { eigenerAgent } = await import("./agenten");
    const a = eigenerAgent({ name: "P", wahlen: { bibliothek: ["priv"] }, agentMd: { titel: "P.md", text: "Du prüfst.", profil: "p" } }, () => null, []);
    if (typeof a === "string") throw new Error(a);
    const wissen: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c",
      packs: [{ id: "priv", useWhen: "x", sources: [{ path: "docs/packs/priv.md", anchor: "# P" }], text: KURZ, weg: "start", personal: true }] };
    const notiz = "---\nname: ops\ntype: project\n---\nNach einem Deploy ./ctl.sh restart und dann warten.";
    const ex = await setupAusAgent(a, { bibliothek: async () => wissen, notizbuch: async () => ({ index: "- [Ops](ops.md)", dateien: [{ datei: "ops.md", text: notiz }] }) });
    if (typeof ex === "string") throw new Error(ex);
    expect(ex.datei.seats[0]!.notebook).toEqual({ index: "", notes: [{ id: "ops.md", hash: null, text: null, personal: true }], home: 1 });
    expect(JSON.stringify(ex.datei)).not.toContain(KURZ);
  });
});
