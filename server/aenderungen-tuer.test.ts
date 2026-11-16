// JEDE ÄNDERUNG BLEIBT NACHVOLLZIEHBAR (Richtung Schritt 14, server/aenderungen.ts), an den Türen eines echten Servers: ein Pack, eine Notiz, eine Rolle
// und ein Setup werden je dreimal von zwei Sitzen geändert; die eine Ansicht nennt alle zwölf Änderungen mit wer, wann und warum (die Notiz ohne
// Warum), jeder frühere Text kommt zurück, und ein Zurückbringen ist selbst eine Zeile. Ein Export eines Setups, das einen persönlichen Pack liest,
// trägt nichts aus dessen Verlauf, und ein Sitz, der nicht Anthropic ist, bekommt den persönlichen Text des Verlaufs nicht.
// Zwei Sitze: der Pack von zwei Plätzen (ein Sitz der Person überschreibt den Pack eines anderen, quer); Rolle, Setup und Notizbuch gehören einer Linie,
// also schreiben sie die Sitzin und ihre Nachfolgerin am selben Platz — zwei Belegungen, zwei Schreiber.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { setzePackMarke } from "./eigene-packs";

const { KIT_HOME, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

const ok = (a: Answer | undefined): Record<string, any> => {
  if (!a || a.status >= 300) throw new Error(`erwartet 2xx: ${JSON.stringify(a)}`);
  return a.body as Record<string, any>;
};
const ordner = (f: Fixture, name: string): string => { const d = join(f.repo, name); mkdirSync(d, { recursive: true }); return d; };
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const pack = (satz: string, why: string) => ({ id: "probe-pack", useWhen: "Wenn die Probe läuft.", text: `# Probe\n\n${satz}`, personal: true, why });
const rolle = (satz: string, why: string) => ({ name: "Prüferin", text: `Du prüfst. ${satz}`, why });
const kurz = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };
type Zeile = { id: string; art: string; ding: string; who: string; slot?: number; openedAt?: number; at: number; why: string | null; kind: string;
  size: { before: number; after: number; lines: { plus: number; minus: number } }; restores?: string; canRestore: boolean };

describe("jede Änderung an Pack, Notiz, Rolle und Setup behält wer, wann, warum und den Text davor", () => {
  test("je dreimal von zwei Sitzen: die Ansicht nennt alle zwölf, jeder frühere Text kommt zurück, der Export trägt keinen Verlauf", async () => {
    const f = fixture();
    // Slot 1 mit eigenem Notizbuch (das des Git-Branches) und dem Recht, eine Rolle zu bilden; Slot 2 ein anderer Sitz der Person; Slot 3 ein pi-Sitz
    ok((await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "eins"), notizbuch: "branch", rechte: { recht: ["role.form"] } }),
      post("/api/slots/2/open", { cwd: ordner(f, "zwei") }), post("/api/slots/3/open", { cwd: ordner(f, "drei"), harness: "pi" }), "save"]))[0]);
    const eins = tokenOf(f, 1), zwei = tokenOf(f, 2);
    // die erste Ansicht sieht das Notizbuch, solange es leer ist: was danach darin steht, schrieb dieser Sitz
    const [blick] = await life(f, [als(eins, get("/api/self/verlauf"))]);
    const things = ok(blick).things as { art: string; ding: string }[];
    const nb = things.find((t) => t.art === "notiz")?.ding.replace(/^~/, KIT_HOME);
    if (!nb) throw new Error(`kein Notizbuch in ${JSON.stringify(things)}`);
    const notiz = join(nb, "regel.md");
    const schreibeNotiz = (satz: string) => { mkdirSync(nb, { recursive: true }); writeFileSync(notiz, `---\nname: regel\n---\n\n${satz}\n`); };

    const schritte = await life(f, [
      als(eins, post("/api/self/packs", pack("Erster Satz.", "die erste Fassung"))),
      als(zwei, post("/api/self/packs", pack("Zweiter Satz.", "der zweite Sitz schärft nach"))),
      als(eins, post("/api/self/packs", pack("Dritter Satz.", "zurück zur Kürze"))),
      als(eins, post("/api/self/roles", rolle("Eins.", "die Rolle entsteht"))),
      als(eins, post("/api/self/roles", rolle("Zwei.", "genauer"))),
      als(eins, post("/api/self/einrichten", { purpose: "Zweck A.", packs: ["probe-pack"], why: "der erste Zweck" })),
      als(eins, post("/api/self/einrichten", { purpose: "Zweck B.", packs: ["probe-pack"], why: "der Zweck wird klarer" })),
    ]);
    for (const s of schritte) ok(s);
    schreibeNotiz("Notiz eins.");
    ok((await life(f, [als(eins, get("/api/self/verlauf"))]))[0]);
    // die zweite Notiz schreibt die Sitzin unmittelbar vor ihrer Übergabe: kein Blick dazwischen, und sie gehört trotzdem ihr, nicht der Nachfolgerin
    schreibeNotiz("Notiz zwei.");
    const vorAt = (persisted(f).slots as Record<string, { openedAt?: number }>)["1"]?.openedAt;

    // die Nachfolgerin am selben Platz ist der zweite Schreiber von Rolle, Setup und Notiz
    // the kit's stand-in claude answers no handover, so the door may answer 5xx (selbst-einrichten-tuer.test.ts): the new occupancy is the proof
    expect((await life(f, [als(eins, post("/api/self/succeed", {}))], kurz))[0]?.status).toBeLessThan(600);
    const nach = tokenOf(f, 1);
    expect(nach).not.toBe(eins);
    const nachAt = (persisted(f).slots as Record<string, { openedAt?: number }>)["1"]?.openedAt;
    expect(nachAt).not.toBe(vorAt);
    for (const s of await life(f, [als(nach, post("/api/self/roles", rolle("Drei.", "die Nachfolgerin übernimmt"))),
      als(nach, post("/api/self/einrichten", { purpose: "Zweck C.", packs: ["probe-pack"], why: "die Nachfolgerin gibt weiter" }))])) ok(s);
    schreibeNotiz("Notiz drei.");

    // DIE EINE ANSICHT: alle zwölf, neueste zuerst, mit wer, wann, warum und der Größe
    const [alle, meins] = await life(f, [get("/api/verlauf"), als(nach, get("/api/self/verlauf"))]);
    const zeilen = ok(alle).changes as Zeile[];
    expect(zeilen).toHaveLength(12);
    expect(zeilen.map((z) => z.at)).toEqual([...zeilen.map((z) => z.at)].sort((a, b) => b - a));
    const je = (art: string) => zeilen.filter((z) => z.art === art).reverse();
    for (const art of ["pack", "notiz", "rolle", "setup"]) expect(je(art)).toHaveLength(3);
    expect(je("pack").map((z) => [z.slot, z.why])).toEqual([[1, "die erste Fassung"], [2, "der zweite Sitz schärft nach"], [1, "zurück zur Kürze"]]);
    expect(je("rolle").map((z) => [z.openedAt, z.why])).toEqual([[vorAt, "die Rolle entsteht"], [vorAt, "genauer"], [nachAt, "die Nachfolgerin übernimmt"]]);
    expect(je("setup").map((z) => [z.openedAt, z.why])).toEqual([[vorAt, "der erste Zweck"], [vorAt, "der Zweck wird klarer"], [nachAt, "die Nachfolgerin gibt weiter"]]);
    // die Notiz hat kein Warum: Claude Code schreibt sie ohne Fleets Tür, Fleet sah sie beim Abgleich
    expect(je("notiz").map((z) => [z.openedAt, z.why, z.kind])).toEqual([[vorAt, null, "created"], [vorAt, null, "changed"], [nachAt, null, "changed"]]);
    for (const z of zeilen) {
      expect(z.who).toMatch(/^Slot [12]$/);
      expect(z.size.after).toBeGreaterThan(0);
    }
    expect(je("pack")[1]!.size.lines).toEqual({ plus: 1, minus: 1 });
    // die Ansicht des eigenen Setups: was die Nachfolgerin liest — ihr Pack, ihr Setup, ihr Notizbuch
    const eigene = ok(meins).changes as Zeile[];
    expect(new Set(eigene.map((z) => z.art))).toEqual(new Set(["pack", "setup", "notiz"]));
    expect(eigene).toHaveLength(9);

    // ZURÜCKBRINGEN: jeder frühere Text, durch die Tür, die ihn schrieb; jedes ist selbst eine Zeile mit `restores`
    const zurueck = (z: Zeile, why: string) => als(nach, post(`/api/self/verlauf/${z.id}/zurueck`, { why }));
    const texte = await life(f, [
      zurueck(je("pack")[2]!, "der zweite Satz war besser"), get("/api/self/context/probe-pack"),
      zurueck(je("rolle")[2]!, "zurück zu Zwei"), get("/api/self/roles"),
      zurueck(je("setup")[2]!, "zurück zu B"), als(nach, get("/api/self/einrichten")),
      zurueck(je("notiz")[2]!, "die zweite Notiz galt"),
    ].map((s) => "self" in s ? s : als(nach, s)));
    for (const t of texte) ok(t);
    expect(JSON.stringify(texte[1]?.body)).toContain("Zweiter Satz.");
    expect(readFileSync(notiz, "utf8")).toContain("Notiz zwei.");
    expect(texte[5]?.body.naechster).toMatchObject({ purpose: "Zweck B." });
    const [zweite] = await life(f, [get("/api/verlauf")]);
    const neu = ok(zweite).changes as Zeile[];
    expect(neu).toHaveLength(16);
    // die zweite Stufe: den Text vor der zweiten Änderung, also die erste Fassung
    for (const t of await life(f, [zurueck(je("pack")[1]!, "ganz zurück"), zurueck(je("rolle")[1]!, "ganz zurück"),
      zurueck(je("setup")[1]!, "ganz zurück"), zurueck(je("notiz")[1]!, "ganz zurück")])) ok(t);
    const [ende, rollen, setup] = await life(f, [get("/api/verlauf"), als(nach, get("/api/self/roles")), als(nach, get("/api/self/einrichten"))]);
    const letzte = ok(ende).changes as Zeile[];
    expect(letzte).toHaveLength(20);
    const restores = letzte.filter((z) => z.restores);
    expect(restores).toHaveLength(8);
    for (const z of restores) expect([z.slot, z.openedAt]).toEqual([1, nachAt]);
    expect(new Set(restores.map((z) => z.restores))).toEqual(new Set(["pack", "rolle", "setup", "notiz"].flatMap((a) => [je(a)[1]!.id, je(a)[2]!.id])));
    expect(readFileSync(notiz, "utf8")).toContain("Notiz eins.");
    expect(JSON.stringify(ok(rollen).roles)).not.toContain("Drei.");
    expect(ok(setup).naechster).toMatchObject({ purpose: "Zweck A." });
    const [packText] = await life(f, [als(nach, get(`/api/self/verlauf/${letzte.find((z) => z.art === "pack")!.id}`))]);
    expect(ok(packText).after).toContain("Erster Satz.");
    // eine Rolle zurückbringen bleibt bei ihrer Bildnerin: Slot 2 ist es nicht
    const [fremd] = await life(f, [als(zwei, post(`/api/self/verlauf/${je("rolle")[2]!.id}/zurueck`, {}))]);
    expect(fremd?.status).toBe(409);
    // ein Ding ohne Text davor bringt nichts zurück
    const [nichts] = await life(f, [als(nach, post(`/api/self/verlauf/${je("pack")[0]!.id}/zurueck`, {}))]);
    expect([nichts?.status, String(nichts?.body.error)]).toEqual([409, expect.stringContaining("no earlier text")]);

    // DIE DATENGRENZE: der Verlauf eines persönlichen Packs ist so persönlich wie sein Text — der pi-Sitz bekommt weder Text noch Zeilen
    const [piText, piZeilen] = await life(f, [als(tokenOf(f, 3), get(`/api/self/verlauf/${je("pack")[1]!.id}`)),
      als(tokenOf(f, 3), get("/api/self/verlauf?art=pack&ding=probe-pack"))]);
    expect([piText?.status, piText?.body.refusal]).toEqual([409, "personal-text"]);
    expect([piZeilen?.status, piZeilen?.body.refusal]).toEqual([409, "personal-text"]);
    for (const a of [piText, piZeilen]) expect(JSON.stringify(a?.body)).not.toMatch(/Satz\.|schärft/);
    // ...auch ein Pack, der erst reiste und den die Person danach persönlich machte: es zählt die Marke von heute, nicht die der Zeile
    const [frei] = await life(f, [als(nach, post("/api/self/packs", { id: "frei", useWhen: "Wenn es passt.", text: "# Frei\n\nGeheim später.", why: "reist" }))]);
    ok(frei);
    expect(setzePackMarke(f.state, "frei", true)).toMatchObject({ personal: true });
    const [piFrei] = await life(f, [als(tokenOf(f, 3), get(`/api/self/verlauf/${ok(frei).change}`))]);
    expect([piFrei?.status, piFrei?.body.refusal]).toEqual([409, "personal-text"]);
    expect(JSON.stringify(piFrei?.body)).not.toContain("Geheim später.");
    // DIE RECHTE: ein fremder Anthropic-Sitz ohne Rechte liest den Verlauf, wo er das Ding selbst lesen dürfte — den persönlichen Pack nicht
    // (die Ausleih-Tür sagt dasselbe), die Rolle nicht (ihre Datei braucht setup.export), das Setup einer anderen Linie nicht
    ok((await life(f, [post("/api/slots/4/open", { cwd: ordner(f, "vier") }), "save"]))[0]);
    const vier = tokenOf(f, 4);
    const [vPack, vLeihe, vRolle, vSetup, vEigen] = await life(f, [als(vier, get(`/api/self/verlauf/${je("pack")[1]!.id}`)),
      als(vier, get("/api/self/context/probe-pack")), als(vier, get("/api/self/verlauf?art=rolle&ding=pruferin")),
      als(vier, get(`/api/self/verlauf/${je("setup")[1]!.id}`)), als(vier, get("/api/self/verlauf"))]);
    expect([vPack?.status, vLeihe?.status, vRolle?.status, vSetup?.status]).toEqual([409, 409, 409, 409]);
    for (const a of [vPack, vRolle, vSetup]) expect(JSON.stringify(a?.body)).not.toMatch(/Satz\.|Zweck [ABC]|Du prüfst/);
    expect(ok(vEigen).changes).toEqual([]);
    // ...und der Export eines Setups, das den persönlichen Pack liest, trägt nichts aus dessen Verlauf
    const [agent] = await life(f, [post("/api/agenten", { name: "Leser", wahlen: { bibliothek: ["probe-pack"] }, why: "für den Export" })]);
    const [datei] = await life(f, [get(`/api/agenten/${ok(agent).agent.id}/datei`)]);
    const export_ = JSON.stringify(ok(datei));
    expect(export_).toContain("probe-pack");
    for (const satz of ["Erster Satz.", "Zweiter Satz.", "Dritter Satz.", "der zweite Sitz schärft nach", "aenderungen", ...letzte.map((z) => z.id)])
      expect(export_).not.toContain(satz);
  }, LIFE_DEADLINE_MS * 20);

  // DER PLATZ DER PERSON (working-with-the-owner) folgt an der Ausleih-Tür seiner eigenen Regel: ihren Text liest nur ein Start, der ihn trägt,
  // jeder andere Sitz den neutralen Text des Registers. Eine Nachfolgerin, der ihre Vorgängerin den Platz gab, liest darum auch seinen Verlauf nicht.
  test("der Verlauf des Platzes der Person geht nur, wo die Ausleih-Tür ihren Text gibt", async () => {
    const f = fixture();
    ok((await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "eins") }), post("/api/slots/4/open", { cwd: ordner(f, "vier") }), "save"]))[0]);
    const eins = tokenOf(f, 1), vier = tokenOf(f, 4);
    const platz = (satz: string, why: string) => ({ id: "working-with-the-owner", useWhen: "Wenn du mit der Person sprichst.", text: `# Platz\n\n${satz}`, why });
    for (const a of await life(f, [als(eins, post("/api/self/packs", platz("Text der Person eins.", "a"))),
      als(eins, post("/api/self/packs", platz("Text der Person zwei.", "b"))),
      als(vier, post("/api/self/einrichten", { purpose: "Weiter.", packs: ["working-with-the-owner"], why: "gib weiter" }))])) ok(a);
    expect((await life(f, [als(vier, post("/api/self/succeed", {}))], kurz))[0]?.status).toBeLessThan(600);
    const nach = tokenOf(f, 4);
    expect(nach).not.toBe(vier);
    const [leihe, liste, eigen, owner] = await life(f, [als(nach, get("/api/self/context/working-with-the-owner")),
      als(nach, get("/api/self/verlauf?art=pack&ding=working-with-the-owner")), als(nach, get("/api/self/verlauf")), get("/api/verlauf")]);
    expect(JSON.stringify(ok(leihe))).not.toContain("Text der Person");
    expect([liste?.status, liste?.body.refusal]).toEqual([409, "not-the-persons-place"]);
    expect((ok(eigen).changes as Zeile[]).filter((z) => z.ding === "working-with-the-owner")).toEqual([]);
    const zeilen = (ok(owner).changes as Zeile[]).filter((z) => z.ding === "working-with-the-owner");
    expect(zeilen).toHaveLength(2);
    const [text] = await life(f, [als(nach, get(`/api/self/verlauf/${zeilen[0]!.id}`))]);
    expect([text?.status, text?.body.refusal]).toEqual([409, "not-the-persons-place"]);
    for (const a of [liste, eigen, text]) expect(JSON.stringify(a?.body)).not.toContain("Text der Person");
  }, LIFE_DEADLINE_MS * 8);
});
