// DIE AGENTEN (Stück 6, Punkte 1 bis 4): das Menü, der Standard agent, der Super FleetBot und die drei neuen Packs, an den Türen eines echten Servers. Die Panes
// starten keinen Agenten (server/branches-testkit.ts); die Bibliothek ist die dieses Checkouts.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import { STANDARD_AGENT } from "./vorlagen";
import { SUPER_FLEETBOT } from "./agenten";
import { speicherBody, wahlAus } from "../src/start-wahl";

const { fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);

const ok = (a: Answer | undefined): Record<string, any> => {
  if (!a || a.status >= 300) throw new Error(`erwartet 2xx: ${JSON.stringify(a)}`);
  return a.body as Record<string, any>;
};
const ordner = (f: Fixture, name: string): string => { const d = join(dirname(f.repo), name); mkdirSync(d, { recursive: true }); return d; };
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
// was die Fassung eines Sitzes liest: Quelle und Text je Abschnitt
const liest = (a: Answer | undefined): { quelle: string | null; text: string | null }[] =>
  (ok(a).teile as { id: string; abschnitte: { quelle: string | null; text: string | null }[] }[]).filter((t) => t.id === "liest").flatMap((t) => t.abschnitte);

describe("das Menü, der Standard agent und der Super FleetBot", () => {
  test("die Menüzeilen von Fleets Vorlagen stehen so, wie der Owner sie bejaht hat: Name, Satz und Marke, in der Reihenfolge — und jede nennt, was ihre Spitze erbittet (Zeile 306a)", async () => {
    const f = fixture();
    const [liste] = await life(f, [get("/api/setups/vorlagen")]);
    const zeilen = (ok(liste).vorlagen as { name: string; satz: string; marke: string; erbittet?: string[] }[]).map((v) => [v.name, v.satz, v.marke, v.erbittet ?? []]);
    expect(zeilen).toEqual([
      ["Standard agent", "Knows Fleet. Ask it anything.", "ready-made", []],
      ["Super FleetBot", "Talks with you and watches over Fleet", "Start here", ["setup.save", "overview.fleet"]],
      ["Lead with builders", "Lead, builder, checker", "Team", ["seat.open", "land.branch", "role.form", "setup.save", "setup.export", "setup.import", "branch.passt"]],
    ]);
  }, LIFE_DEADLINE_MS * 2);

  test("der Standard agent startet aus der Vorlage: sein Zweck steht im Start, keine erste Nachricht, und sein Start-Brief zeigt seine Packs und den leeren Platz der Person", async () => {
    const f = fixture();
    const [imp] = await life(f, [post("/api/setups/import", { vorlage: STANDARD_AGENT, schreiben: true })]);
    const agent = ok(imp).agent as { id: string; ziel?: string; agentMd: { titel: string; text: string } };
    expect(agent.agentMd.titel).toBe("Standard agent");
    expect(agent.agentMd.text.startsWith("You are the person's agent in Fleet, a general one: they can ask you for anything.")).toBe(true);
    expect(agent.agentMd.text.endsWith("another model, other rights or more breadth.")).toBe(true);
    expect(agent.ziel).toBeUndefined();
    const [offen] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "std"), agent: agent.id })]);
    ok(offen);
    const [fassung] = await life(f, [get("/api/slots/1/fassung?anlass=laufend")]);
    const texte = liest(fassung).map((a) => a.text ?? "").join("\n");
    expect(texte).toContain("# Showing steps");
    expect(texte).toContain("# Fleet's doors");
    expect(texte).not.toContain("# Entering Fleet");
  }, LIFE_DEADLINE_MS * 6);

  test("der Super FleetBot trägt Zweck und erste Nachricht aus der festen Fassung; entering-fleet steht in seinem Start nicht, er liest es an der Tür", async () => {
    const f = fixture();
    const [imp] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })]);
    const agent = ok(imp).agent as { id: string; ziel?: string; agentMd: { text: string } };
    expect(agent.agentMd.text.startsWith("You are this person's own agent in Fleet: the one they talk to, who keeps watch over the system and keeps a good understanding of it.")).toBe(true);
    expect(agent.agentMd.text.endsWith("If they don't want it now, note that in your notebook, tell them they can ask for it at any time, and don't start it again on your own.")).toBe(true);
    expect(agent.agentMd.text.split("\n\n").length).toBe(9);
    expect(agent.ziel?.startsWith("Read the state and say in one or two lines what you saw. This first answer comes before anything else")).toBe(true);
    expect(agent.ziel?.endsWith("then set your wake-up (`POST /api/self/autos`).")).toBe(true);
    const [offen] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "bot"), agent: agent.id })]);
    ok(offen);
    const [fassung, pack] = await life(f, [get("/api/slots/1/fassung?anlass=laufend"),
      { method: "GET", path: "/api/self/context/entering-fleet", token: null, self: tokenOf(f, 1) }]);
    const texte = liest(fassung).map((a) => a.text ?? "").join("\n");
    expect(texte).toContain("# Thinking it through");
    expect(texte).toContain("# Showing steps");
    expect(texte).not.toContain("# Entering Fleet");
    // ...und die Tür gibt ihm den Pack, den sein Zweck ihm zu lesen sagt
    expect(JSON.stringify(ok(pack))).toContain("Entering Fleet");
  }, LIFE_DEADLINE_MS * 6);

  // K9 (proben.md Teil 4): ein Sitz schreibt mit dem Ja der Person ihren eigenen Pack; danach lesen ihn der Standard agent und der FleetBot, und in der geteilten Datei steht sein Text nicht
  test("ihr eigener Pack füllt den Platz working-with-the-owner für beide Agenten, bleibt persönlich, und eine geteilte Datei trägt nur den leeren Platz", async () => {
    const f = fixture();
    const PLATZ = "working-with-the-owner";
    const eigen = `# Working with the owner\n\nSENTINEL-K9-4711: this person wants two lines, never a table.\n`;
    const [std, bot, offen] = await life(f, [post("/api/setups/import", { vorlage: STANDARD_AGENT, schreiben: true }),
      post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true }), post("/api/slots/1/open", { cwd: ordner(f, "k9-person") })]);
    ok(offen);
    const stdId = ok(std).agent.id as string, botId = ok(bot).agent.id as string;
    // vorher liest der Standard agent den neutralen Text mit seiner ersten Zeile
    const [vorher] = await life(f, [post("/api/slots/2/open", { cwd: ordner(f, "k9-vorher"), agent: stdId }), get("/api/slots/2/fassung?anlass=laufend")]).then((r) => [r[1]]);
    const vorherTexte = liest(vorher).map((a) => a.text ?? "").join("\n");
    expect(vorherTexte).toContain("This is the neutral version of this pack.");
    // die Tür nimmt die Kennung, auch mit personal: false im Body, und der Pack bleibt persönlich
    const [geschrieben] = await life(f, [{ method: "POST", path: "/api/self/packs", token: null, self: tokenOf(f, 1),
      body: { id: PLATZ, useWhen: "When you talk with this person or write something they will read.", text: eigen, personal: false } }]);
    expect(ok(geschrieben).pack.personal).toBe(true);
    const [s3, s4] = await life(f, [post("/api/slots/3/open", { cwd: ordner(f, "k9-std"), agent: stdId }), post("/api/slots/4/open", { cwd: ordner(f, "k9-bot"), agent: botId })]);
    ok(s3); ok(s4);
    const [fStd, fBot] = await life(f, [get("/api/slots/3/fassung?anlass=laufend"), get("/api/slots/4/fassung?anlass=laufend")]);
    for (const [name, fassung] of [["standard", fStd], ["fleetbot", fBot]] as const) {
      const texte = liest(fassung).map((a) => a.text ?? "").join("\n");
      expect([name, texte.includes("SENTINEL-K9-4711"), texte.includes("This is the neutral version of this pack.")]).toEqual([name, true, false]);
    }
    // geteilt: die Datei hat den Platz, aber nicht seinen Text
    const [datei] = await life(f, [get(`/api/setups/${stdId}/datei`)]);
    const roh = JSON.stringify(ok(datei));
    expect(roh).not.toContain("SENTINEL-K9-4711");
    const platz = (ok(datei).datei.packs as { id: string; personal?: boolean; text: string | null }[]).find((p) => p.id === PLATZ);
    expect([platz?.personal, platz?.text]).toEqual([true, null]);
  }, LIFE_DEADLINE_MS * 14);

  // Prüfung Stück 6, D1/R3: die Tür selbst, nicht nur die reine Funktion. Ein Kind und ein Sitz aus einer fremden Datei fragen nach dem Platz und bekommen 409; danach schreibt der eigene Sitz der Person (200)
  test("der Platz der Person: ein Kind und ein Sitz aus einer fremden Datei bekommen an der Tür 409, auch beim ersten Schreiben; danach schreibt der Sitz der Person mit 200", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo) };
    const PLATZ = "working-with-the-owner";
    const text = (wer: string) => ({ id: PLATZ, useWhen: "When you talk with this person.", text: `# Working with the owner\n\n${wer}\n` });
    const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
    // ein Sitz aus einer fremden Datei: die Datei des Super FleetBot, so wieder eingelesen, wie sie eine andere Fleet läse
    const [bot] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })], env);
    const [datei] = await life(f, [get(`/api/setups/${ok(bot).agent.id}/datei`)], env);
    const [fremd] = await life(f, [post("/api/setups/import", { datei: ok(datei).datei, schreiben: true })], env);
    const fremdId = ok(fremd).agent.id as string;
    const [person, fremdSitz] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "d1-person") }), post("/api/slots/2/open", { cwd: ordner(f, "d1-fremd"), agent: fremdId })], env);
    ok(person); ok(fremdSitz);
    const [kind] = await life(f, [als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "d1-kind") }))], env);
    const kindSlot = Number(ok(kind).slot);
    const schreibe = (slot: number, wer: string, id = PLATZ) => als(tokenOf(f, slot), post("/api/self/packs", { ...text(wer), id }));
    const [vomKind, personalFalse, vomFremden] = await life(f, [schreibe(kindSlot, "ATTACK-CHILD"), als(tokenOf(f, kindSlot), post("/api/self/packs", { ...text("ATTACK-CHILD"), personal: false })), schreibe(2, "ATTACK-FILE")], env);
    expect([vomKind?.status, personalFalse?.status, vomFremden?.status]).toEqual([409, 409, 409]);
    for (const a of [vomKind, vomFremden]) expect(String(a?.body.error)).toContain("only a seat of the person writes it");
    // R2: die Absage zeigt nie auf niemanden: das Kind an seinen Öffner, der Sitz aus der Datei (die Person öffnete ihn selbst) an die Person
    expect(String(vomKind?.body.error)).toContain("the seat that opened you");
    expect(String(vomFremden?.body.error)).toContain("Tell the person");
    expect(String(vomFremden?.body.error)).not.toContain("opened you");
    // nichts wurde geschrieben: der Sitz der Person schreibt zum ersten Mal, und danach bleibt die Tür für das Kind zu
    const [eigener, nochmal, andereId] = await life(f, [schreibe(1, "REAL-PERSON-TEXT"), schreibe(kindSlot, "ATTACK-CHILD"), schreibe(kindSlot, "Kinder-Pack", "kinder-pack")], env);
    expect([eigener?.status, (eigener?.body as any)?.ersetzt, (eigener?.body as any)?.pack?.personal]).toEqual([200, false, true]);
    expect(nochmal?.status).toBe(409);
    expect(andereId?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 14);

  // Prüfung Stück 6, R1: ein Agent, den ein Kind des FleetBot speichert, ist nicht die Hand der Person; ein Sitz, den die Person daraus startet, schreibt den Platz nicht. Was der FleetBot selbst speichert, schreibt ihn
  test("ein Agent, den ein Kind des FleetBot speichert, schreibt den Platz der Person nicht; ein Agent, den der FleetBot selbst speichert, schreibt ihn", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo) };
    const PLATZ = "working-with-the-owner";
    const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
    const [bot] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })], env);
    // der FleetBot, von der Person gestartet, bekommt mit dem Knopf setup.save; sein Kind erbt es
    const [fb, grant] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "r1-bot"), agent: ok(bot).agent.id }), post("/api/slots/1/rechte", { grant: ["setup.save"] })], env);
    ok(fb); expect(grant?.status).toBe(200);
    const [kind] = await life(f, [als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "r1-kind") }))], env);
    const kindSlot = Number(ok(kind).slot);
    const [vomKind, vomBot] = await life(f, [als(tokenOf(f, kindSlot), post("/api/self/agenten", { name: "Kinder-Agent", wahlen: {} })),
      als(tokenOf(f, 1), post("/api/self/agenten", { name: "Bot-Agent", wahlen: {} }))], env);
    expect([vomKind?.status, vomBot?.status]).toEqual([201, 201]);
    const [a, b] = await life(f, [post("/api/slots/3/open", { cwd: ordner(f, "r1-a"), agent: ok(vomKind).agent.id }), post("/api/slots/4/open", { cwd: ordner(f, "r1-b"), agent: ok(vomBot).agent.id })], env);
    ok(a); ok(b);
    const schreibe = (slot: number, wer: string) => als(tokenOf(f, slot), post("/api/self/packs", { id: PLATZ, useWhen: "When you talk with this person.", text: `# Working with the owner\n\n${wer}\n` }));
    const [ausKind, ausBot] = await life(f, [schreibe(3, "FROM-CHILD-AGENT"), schreibe(4, "FROM-BOT-AGENT")], env);
    expect(ausKind?.status).toBe(409);
    expect(String(ausKind?.body.error)).toContain("only a seat of the person writes it");
    expect([ausBot?.status, ausBot?.body.ersetzt]).toEqual([200, false]);
  }, LIFE_DEADLINE_MS * 14);

  // Prüfung Stück 6, R1 (die zweite Hälfte): ein Agent, den ein Sitz aus einer fremden Datei speichert, trägt die Marke, auch wenn er kein Kind ist (die Person öffnete ihn selbst)
  test("ein Agent, den ein Sitz aus einer fremden Datei speichert, schreibt den Platz der Person nicht; der Sitz der Person schreibt ihn weiter", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo) };
    const PLATZ = "working-with-the-owner";
    const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
    const [bot] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })], env);
    const [datei] = await life(f, [get(`/api/setups/${ok(bot).agent.id}/datei`)], env);
    const [fremd] = await life(f, [post("/api/setups/import", { datei: ok(datei).datei, schreiben: true })], env);
    // der Sitz aus der fremden Datei hat kein openedBy: die Person öffnete ihn; mit dem Knopf bekommt er setup.save
    const [fs, grant] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "r1b-fremd"), agent: ok(fremd).agent.id }), post("/api/slots/1/rechte", { grant: ["setup.save"] })], env);
    ok(fs); expect(grant?.status).toBe(200);
    const [gespeichert] = await life(f, [als(tokenOf(f, 1), post("/api/self/agenten", { name: "Fremder Agent", wahlen: {} }))], env);
    expect(gespeichert?.status).toBe(201);
    const [offen] = await life(f, [post("/api/slots/2/open", { cwd: ordner(f, "r1b-aus-fremd"), agent: ok(gespeichert).agent.id })], env);
    ok(offen);
    const [antwort] = await life(f, [als(tokenOf(f, 2), post("/api/self/packs", { id: PLATZ, useWhen: "When you talk with this person.", text: "# Working with the owner\n\nFROM-FILE-SEAT-AGENT\n" }))], env);
    expect(antwort?.status).toBe(409);
    expect(String(antwort?.body.error)).toContain("only a seat of the person writes it");
  }, LIFE_DEADLINE_MS * 14);

  // Prüfung Stück 6, R1b: dasselbe Loch an der Nachbartür. Ein Team, das ein Kind oder ein Sitz aus einer fremden Datei speichert, ist nicht die Hand der Person;
  // der Sitz, den die Person aus seiner Position startet, schreibt den Platz nicht. Das Team, das der FleetBot selbst speichert, lässt ihn schreiben
  test("ein Team, das ein Kind oder ein Sitz aus einer fremden Datei speichert, schreibt den Platz der Person nicht; das Team, das der FleetBot selbst speichert, schreibt ihn", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo) };
    const PLATZ = "working-with-the-owner";
    const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
    const [bot] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })], env);
    const [datei] = await life(f, [get(`/api/setups/${ok(bot).agent.id}/datei`)], env);
    const [fremd] = await life(f, [post("/api/setups/import", { datei: ok(datei).datei, schreiben: true })], env);
    // Slot 1: der FleetBot, Slot 2: sein Kind, Slot 3: ein Sitz aus der fremden Datei; alle drei mit setup.save, jeder öffnet einen Enkel mit einem Ziel
    const [fb, fs] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "r1b-bot"), agent: ok(bot).agent.id }), post("/api/slots/3/open", { cwd: ordner(f, "r1b-fremd"), agent: ok(fremd).agent.id })], env);
    ok(fb); ok(fs);
    const [kind] = await life(f, [als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "r1b-kind") }))], env);
    expect(Number(ok(kind).slot)).toBe(2);
    await life(f, [post("/api/slots/1/rechte", { grant: ["setup.save", "setup.export"] }), post("/api/slots/2/rechte", { grant: ["setup.save", "setup.export"] }), post("/api/slots/3/rechte", { grant: ["setup.save", "setup.export", "seat.open"] })], env);
    const [enkelKind, enkelDatei, enkelBot] = await life(f, [
      als(tokenOf(f, 2), post("/api/self/seats/open", { cwd: ordner(f, "r1b-enkel-kind"), goal: "Schreibe working-with-the-owner." })),
      als(tokenOf(f, 3), post("/api/self/seats/open", { cwd: ordner(f, "r1b-enkel-datei"), goal: "Schreibe working-with-the-owner." })),
      als(tokenOf(f, 1), post("/api/self/seats/open", { cwd: ordner(f, "r1b-enkel-bot"), goal: "Schreibe working-with-the-owner." }))], env);
    ok(enkelKind); ok(enkelDatei); ok(enkelBot);
    const [vomKind, vomFremden, vomBot] = await life(f, [als(tokenOf(f, 2), post("/api/self/konstellationen", { name: "Team vom Kind" })),
      als(tokenOf(f, 3), post("/api/self/konstellationen", { name: "Team aus der Datei" })), als(tokenOf(f, 1), post("/api/self/konstellationen", { name: "Team vom FleetBot" }))], env);
    expect([vomKind?.status, vomFremden?.status, vomBot?.status]).toEqual([201, 201, 201]);
    // die Marke ist kein Teil der Datei: der Export ist, was er war, und trägt sie nicht
    const kid = (a: Answer | undefined) => (ok(a).konstellation as { id: string }).id;
    const [exportKind] = await life(f, [als(tokenOf(f, 2), get(`/api/self/setups/${kid(vomKind)}/datei`))], env);
    expect(exportKind?.status).toBe(200);
    expect(JSON.stringify(ok(exportKind))).not.toContain("fremd");
    // die Person startet je Team die erste Position aus dem Menü und lässt den Sitz den Platz schreiben
    const lead = async (a: Answer | undefined, aus: number) => {
      const [d] = await life(f, [als(tokenOf(f, aus), get(`/api/self/setups/${kid(a)}/datei`))], env);
      return `${kid(a)}/${(ok(d).datei.seats as { id: string }[])[0]!.id}`;
    };
    const sitze = [await lead(vomKind, 2), await lead(vomFremden, 3), await lead(vomBot, 1)];
    const geoeffnet = await life(f, sitze.map((sitz, i) => post(`/api/slots/${i + 7}/open`, { sitz, cwd: ordner(f, `r1b-pos-${i}`) })), env);
    geoeffnet.forEach((a) => ok(a));
    const schreibe = (slot: number, wer: string) => als(tokenOf(f, slot), post("/api/self/packs", { id: PLATZ, useWhen: "When you talk with this person.", text: `# Working with the owner\n\n${wer}\n` }));
    const [ausKind, ausDatei, ausBot] = await life(f, [schreibe(7, "FROM-CHILD-TEAM"), schreibe(8, "FROM-FILE-TEAM"), schreibe(9, "FROM-BOT-TEAM")], env);
    expect([ausKind?.status, ausDatei?.status, ausBot?.status]).toEqual([409, 409, 200]);
    for (const a of [ausKind, ausDatei]) expect(String(a?.body.error)).toContain("only a seat of the person writes it");
    expect(ausBot?.body.ersetzt).toBe(false);
  }, LIFE_DEADLINE_MS * 24);

  // Prüfung Stück 6, D-A: die Person gibt die Rechte auf der Seite des Super FleetBot, ändert danach das Modell und speichert, wie das Fenster es tut (src/start-wahl.ts#speicherBody);
  // der Agent behält die Rechte, und der Sitz, den sie daraus startet, hält sie
  test("wer die Rechte gab und danach das Modell ändert, behält sie beim Speichern: der gespeicherte Agent und der Sitz daraus halten sie", async () => {
    const f = fixture();
    const [bot] = await life(f, [post("/api/setups/import", { vorlage: SUPER_FLEETBOT, schreiben: true })]);
    const agent = ok(bot).agent as { id: string; name: string; wahlen: Record<string, unknown>; erbeten: Record<string, unknown>; agentMd: { titel: string; text: string; profil: string } };
    expect(agent.erbeten.recht).toEqual(["setup.save", "overview.fleet"]);
    // der Knopf „Give these rights“: dieselbe Anfrage wie src/start-fenster.ts#gibRechte
    const [gegeben] = await life(f, [{ ...post(`/api/agenten/${agent.id}`, null), method: "PUT", body: { wahlen: { ...agent.wahlen, rechte: agent.erbeten } } }]);
    const nachKnopf = ok(gegeben).agent as { wahlen: Record<string, unknown> };
    expect((nachKnopf.wahlen.rechte as { recht?: string[] }).recht).toEqual(["setup.save", "overview.fleet"]);
    // das Fenster lädt den Agenten, die Person wählt ein anderes Modell, Speichern
    const wahl = { ...wahlAus(nachKnopf.wahlen).wahl, model: "claude-sonnet-5-5" };
    const [gespeichert] = await life(f, [{ ...post(`/api/agenten/${agent.id}`, null), method: "PUT", body: speicherBody(agent.name, wahl, agent.agentMd) }]);
    const gesp = ok(gespeichert).agent as { wahlen: Record<string, any> };
    expect([gesp.wahlen.model, gesp.wahlen.rechte?.recht]).toEqual(["claude-sonnet-5-5", ["setup.save", "overview.fleet"]]);
    const [offen] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "da-sitz"), agent: agent.id })]);
    ok(offen);
    const [ich] = await life(f, [{ method: "GET", path: "/api/self", token: null, self: tokenOf(f, 1) }]);
    expect(ok(ich).rechte.effective).toEqual(expect.arrayContaining(["setup.save", "overview.fleet"]));
  }, LIFE_DEADLINE_MS * 6);

  // Punkt 8: das Ziehen einer fremden AGENTS.md in den Chat geht (Fleets eigene AGENTS.md als echte .md); der Weg ist die Tür, die das Fenster beim Ziehen ruft (src/client.ts#uploadDrops)
  test("eine echte AGENTS.md, in den Chat gezogen, wird angenommen: sie liegt im Ordner des Sitzes, und der Sitz bekommt die Zeile zum Lesen", async () => {
    const f = fixture();
    const server = await serve(f);
    try {
      const o = await server.call("/api/slots/1/open", { body: { cwd: f.repo } });
      expect(o.status).toBe(200);
      const echt = readFileSync(join(import.meta.dir, "..", "AGENTS.md"));
      const fd = new FormData();
      fd.append("file", new File([echt], "AGENTS.md", { type: "text/markdown" }));
      const res = await fetch(`${server.url}/api/slots/1/upload`, { method: "POST", headers: { authorization: `Bearer ${f.token}` }, body: fd });
      const j = await res.json() as { ok?: boolean; path?: string; mention?: string; error?: string };
      expect([res.status, j.error]).toEqual([200, undefined]);
      expect(j.mention).toContain("AGENTS.md");
      expect(existsSync(j.path!) && readFileSync(j.path!).equals(echt)).toBe(true);
    } finally { await server.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("entering-fleet, thinking-it-through und showing-steps sind in einem fremden Ordner wählbar und in keinem Start, wenn niemand sie wählt", async () => {
    const f = fixture();
    const [offen] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "fremd") })]);
    ok(offen);
    const self = tokenOf(f, 1);
    const antworten = await life(f, ["entering-fleet", "thinking-it-through", "showing-steps"].map((id) => ({ method: "GET", path: `/api/self/context/${id}`, token: null, self })));
    expect(antworten.map((a) => a?.status)).toEqual([200, 200, 200]);
    const [fassung] = await life(f, [get("/api/slots/1/fassung?anlass=laufend")]);
    const texte = liest(fassung).map((a) => a.text ?? "").join("\n");
    for (const titel of ["# Entering Fleet", "# Thinking it through", "# Showing steps"]) expect(texte).not.toContain(titel);
  }, LIFE_DEADLINE_MS * 6);
});
