// DIE ROLLEN, DIE FLEET VON ANFANG AN INS REGAL LEGT (Stück S5): auf frischem Zustand nennt GET /api/self/roles
// Builder, Checker und Researcher, und ein Sitz öffnet den Checker über POST /api/self/seats/open, ohne Rechte zu nennen —
// das Kind startet auf Stufe „lesen“ (es ändert mit seinen Werkzeugen keine Datei), und sein Brief sagt die Stufe und den
// Zaun („… held only by Claude Code. The owner's key bypasses them.“). Die Steine liegen im Code (server/setup-datei.ts
// #builtinRolle); die Schicht darunter steht in server/selbst-sitze.test.ts.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { regalRollen } from "./selbst-sitze";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`no self token for slot ${slot}`);
  return t;
};
const as = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const slotRow = (f: Fixture, slot: number): Record<string, any> => (persisted(f).slots as Record<string, Record<string, any>>)[String(slot)]!;
const teil = (a: Answer | undefined, teilId: string, abschnittId: string): string | null =>
  ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
    .find((t) => t.id === teilId)?.abschnitte.find((x) => x.id === abschnittId)?.text ?? null;
const wurzel = (f: Fixture): string => dirname(f.repo);
const ordner = (f: Fixture, name: string): string => { const d = join(wurzel(f), name); mkdirSync(d, { recursive: true }); return d; };
const ROLES = "/api/self/roles", OPEN = "/api/self/seats/open";

/** Eine Öffnerin ohne Bundel mit seat.open, so wie jede Probe hier sie aufsetzt. */
const oeffnerin = async (f: Fixture, env: Record<string, string>): Promise<string> => {
  const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, rechte: { buendel: "none" } })], env);
  expect(opened?.status).toBe(200);
  await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })], env);
  return tokenOf(f, 1);
};

describe("das Regal von Anfang an", () => {
  // FALTE S5: Die drei Regalrollen nennen ihre Rechte: der Builder, was er zum Bauen und Berichten braucht,
  // Checker und Researcher nur Lesendes. Das Übergaberecht trägt jedes Rollenbundel an den Türen
  // (server/tuer-rechte.ts#bundelMitRolle), es steht nicht in der Rolle.
  test("die drei nennen ihre Rechte: der Builder landet seinen eigenen Zweig, Checker und Researcher tragen kein Recht", () => {
    const [builder, checker, researcher] = regalRollen();
    expect(builder).toMatchObject({ id: "builder", rights: ["land.branch"] });
    expect(checker).toMatchObject({ id: "checker", rights: [] });
    expect(researcher).toMatchObject({ id: "researcher", rights: [] });
  });
  test("GET /api/self/roles nennt auf frischem Zustand die vier: builder, checker, researcher, lead — der Builder mit seinem Bundel, keine Bildnerin", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const self = await oeffnerin(f, env);
    const [liste] = await life(f, [as(self, get(ROLES))], env);
    expect(liste?.status).toBe(200);
    const rollen = liste?.body.roles as { id: string; name: string; rights: string[]; packs: string[]; address: { kind: string; role: string }; hash: string; von?: string }[];
    expect(rollen.map((r) => [r.id, r.name, r.rights])).toEqual([["builder", "Builder", ["land.branch"]], ["checker", "Checker", []], ["researcher", "Researcher", []], ["lead", "Lead", ["seat.open", "land.branch", "text.pack"]]]);
    for (const r of rollen) {
      expect(r.address).toEqual({ kind: "role", role: r.id });
      expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.von).toBeUndefined();
    }
    expect(rollen.map((r) => r.packs)).toEqual([[], ["clean-and-effective-code"], ["working-in-few-calls", "researching-for-a-seat"], ["setting-up-agents"]]);
    // eine gebildete Rolle kommt daneben, ohne die vier zu verdrängen
    await life(f, [post("/api/slots/1/rechte", { grant: ["role.form"] })], env);
    const [gebildet, nachher] = await life(f, [as(self, post(ROLES, { name: "Prüfer", text: "Du prüfst." })), as(self, get(ROLES))], env);
    expect(gebildet?.status).toBe(201);
    expect((nachher?.body.roles as { id: string; von?: string }[]).map((r) => [r.id, r.von ?? null]))
      .toEqual([["builder", null], ["checker", null], ["researcher", null], ["lead", null], ["prufer", "the session in slot 1"]]);
  }, LIFE_DEADLINE_MS * 4);

  test("ein Sitz öffnet den Checker, ohne Rechte zu nennen: das Kind trägt die Rolle und startet auf „lesen“", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const pruef = ordner(f, "pruef");
    const self = await oeffnerin(f, env);
    const [prueft] = await life(f, [as(self, post(OPEN, { cwd: pruef, goal: "Prüfe, was der Bauer baute.", role: "checker" }))], env);
    expect(prueft?.status).toBe(200);
    expect(prueft?.body.rolle).toEqual({ id: "checker", name: "Checker", address: { kind: "role", role: "checker" } });
    expect((prueft?.body.rechte as { stufe: string }).stufe).toBe("lesen");
    const slot = Number(prueft?.body.slot);
    const row = slotRow(f, slot);
    // Stufe UND Modus der Rolle: „lesen“ für die Werkzeuge, auto als Arbeitsweise
    expect([row.rechte?.stufe, row.permissionMode, row.rolleStein?.id, row.rolleStein?.von]).toEqual(["lesen", "auto", "checker", "built into Fleet"]);
    // DER BRIEF, WO EIN SITZ IHN LIEST: die Stufe sagt, was gesperrt ist, der Zaunsatz sagt, dass über die Shell nur die Regeln halten
    const [fassung] = await life(f, [get(`/api/slots/${slot}/fassung?anlass=laufend`)], env);
    const darf = teil(fassung, "darf", "darf") ?? "";
    expect(darf).toContain("FLEET RIGHTS (level");
    expect(darf).toContain("held only by Claude Code");
    // DER BRIEF NENNT DAS BUNDEL DER ROLLE, WIE DIE TÜREN ES HALTEN (FALTE S5, Befund des Checkers): kein seat.open,
    // die Quelle ist die Rolle — derselbe Wurf wie GET /api/self und verlangeRecht
    expect(darf).toContain("Source: role checker");
    expect(darf).not.toContain("seat.open");
    const rolle = teil(fassung, "liest", "rolle") ?? "";
    expect(rolle).toContain("FLEET ROLE (checker, author: built into Fleet)");
    expect(rolle).toContain("You check independently");
    expect(rolle).toContain("ROLE RIGHTS (step 2 bundle, granted to this seat): none");
  }, LIFE_DEADLINE_MS * 4);

  test("builder und researcher öffnen ebenso; der Builder darf Dateien ändern, der Researcher nicht", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const bau = ordner(f, "bau"), forschung = ordner(f, "forschung");
    const self = await oeffnerin(f, env);
    // der Builder trägt land.branch in seiner Rolle — eine Öffnerin öffnet kein Kind, das weiter ist als sie selbst
    // (server/kind-weite.ts), also trägt sie es auch, wie die Leitung in der Vorlage (server/vorlagen.ts#LEITUNG_ERBITTET)
    await life(f, [post("/api/slots/1/rechte", { grant: ["land.branch"] })], env);
    const [baut, forscht] = await life(f, [as(self, post(OPEN, { cwd: bau, goal: "Baue das Ziel fertig.", role: "builder" })),
      as(self, post(OPEN, { cwd: forschung, goal: "Finde heraus, was wahr ist.", role: "researcher" }))], env);
    expect([baut?.status, forscht?.status]).toEqual([200, 200]);
    expect((baut?.body.rechte as { stufe: string }).stufe).toBe("bauen");
    expect((forscht?.body.rechte as { stufe: string }).stufe).toBe("lesen");
    expect(slotRow(f, Number(baut?.body.slot)).rolleStein?.id).toBe("builder");
    expect(slotRow(f, Number(forscht?.body.slot)).rolleStein?.id).toBe("researcher");
  }, LIFE_DEADLINE_MS * 4);

  test("die eigenen Rollen von Fleet bleiben, wie sie sind: lane und Orchestratorin öffnet ein Sitz nicht", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const self = await oeffnerin(f, env);
    const [lane, orch] = await life(f, [as(self, post(OPEN, { cwd: wurzel(f), role: "lane" })), as(self, post(OPEN, { cwd: wurzel(f), role: "orchestratorin" }))], env);
    expect([lane?.status, orch?.status]).toEqual([409, 409]);
    expect(String(lane?.body.error)).toContain("Fleet's own roles");
  }, LIFE_DEADLINE_MS * 3);
});
