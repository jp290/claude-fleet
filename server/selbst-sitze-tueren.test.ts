// DER SITZ ÖFFNET EINEN SITZ IN EINEM ORDNER (POST /api/self/seats/open, Richtung Schritt 5, Owner 30.10.): dieselbe Öffnen-Tür wie die des
// Owners (server.ts#openSeatInFolder), dieselbe Deckelung wie die Branch-Tür (server/kind-weite.ts#kindNieWeiter). Jede Probe geht
// mit der Self-Token einer Session durch einen Server in eigenem Prozess (server/branches-testkit.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";

const { fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);

const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`no self token for slot ${slot}`);
  return t;
};
const as = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const slotRow = (f: Fixture, slot: number): Record<string, any> => (persisted(f).slots as Record<string, Record<string, any>>)[String(slot)]!;
const liest = (a: Answer | undefined, id: string): string | null =>
  ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
    .find((t) => t.id === "liest")?.abschnitte.find((x) => x.id === id)?.text ?? null;
const missing = (a: Answer | undefined, id: string): void => {
  expect({ status: a?.status, missing: a?.body.missingRight, door: typeof a?.body.door }).toEqual({ status: 409, missing: id, door: "string" });
  expect(String(a?.body.error)).toContain(`missing right \`${id}\``);
};
const OPEN = "/api/self/seats/open";
// die Wurzel der Probe: der Ordner der Fixture, in dem Repo und Ordner der Kinder liegen
const wurzel = (f: Fixture): string => dirname(f.repo);
const ordner = (f: Fixture, name: string): string => { const d = join(wurzel(f), name); mkdirSync(d, { recursive: true }); return d; };

describe("das Recht seat.open an der Ordner-Tür", () => {
  test("ohne das Recht 409 mit missingRight, mit der Zusage öffnet dieselbe Session einen Sitz im Ordner — und beide sind einander Gegenüber im Postfach", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const kind = ordner(f, "kind");
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, rechte: { buendel: "none" } })], env);
    expect(opened?.status).toBe(200);
    const self = tokenOf(f, 1);
    const [ohne] = await life(f, [as(self, post(OPEN, { cwd: kind, goal: "Prüfe die Texte." }))], env);
    missing(ohne, "seat.open");
    const [grant] = await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })], env);
    expect(grant?.status).toBe(200);

    const [mit] = await life(f, [as(self, post(OPEN, { cwd: kind, goal: "Prüfe die Texte.", label: "Prüfer", permissionMode: "plan",
      purpose: "Du prüfst nur und baust nichts um." }))], env);
    expect(mit?.status).toBe(200);
    const child = Number(mit?.body.slot);
    expect([mit?.body.cwd, mit?.body.goal, Number.isInteger(mit?.body.openedAt)]).toEqual([kind, "follows", true]);
    // er steht in diesem Ordner, hat den Zweck mit der Hand seiner Öffnerin und die erste Nachricht kommt mit ihrem Kopf
    const row = slotRow(f, child);
    expect([row.cwd, row.label, row.openedBy.slot, row.openedBy.cwd]).toEqual([kind, "Prüfer", 1, f.repo]);
    const [fassung] = await life(f, [get(`/api/slots/${child}/fassung?anlass=laufend`)], env);
    expect(liest(fassung, "eigenes")).toBe("PURPOSE (written for you by the session in slot 1):\nDu prüfst nur und baust nichts um.");

    // Gegenüber im Postfach, in beide Richtungen; ein Dritter ist es nicht
    // der Dritte ist ein pi-Sitz: zwei Claude-Sitze schreiben sich seit dem 30.10. auch ohne Paar (server/anthropic-post.test.ts)
    const [fremd] = await life(f, [post("/api/slots/3/open", { cwd: f.repo, harness: "pi" })], env);
    expect(fremd?.status).toBe(200);
    const childTok = tokenOf(f, child), fremdTok = tokenOf(f, 3);
    const send = (tok: string, slot: number, key: string) =>
      as(tok, post("/api/self/messages", { to: { kind: "session", slot }, payload: { kind: "text", text: "Hallo" }, idempotencyKey: key }));
    const [hin, zurueck, quer, an] = await life(f, [send(self, child, "k1"), send(childTok, 1, "k2"), send(fremdTok, child, "k3"), send(childTok, 3, "k4")], env);
    expect([hin?.status, zurueck?.status, quer?.status, an?.status]).toEqual([200, 200, 409, 409]);
    expect(String(quer?.body.error)).toContain("POST /api/self/seats/open");
  }, LIFE_DEADLINE_MS * 8);

  test("der Deckel hält auch gegen gleichzeitige Öffnungen: bei einem Kind Spielraum öffnet von dreien gleichzeitigen genau eine", async () => {
    const f = fixture();
    const server = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel(f), FLEET_SELF_SEAT_CAP: "1" });
    expect((await server.call("/api/slots/1/open", { body: { cwd: f.repo } })).status).toBe(200);
    let self: string | undefined;
    for (let i = 0; i < 50 && !self; i++) {
      self = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.["1"]?.selfToken;
      if (!self) await Bun.sleep(100);
    }
    if (!self) throw new Error("no self token for slot 1");
    const open = (name: string) => server.call(OPEN, { self, body: { cwd: ordner(f, name), goal: `Sitz ${name}.` } });
    const antworten = await Promise.all([open("p1"), open("p2"), open("p3")]);
    expect(antworten.map((a) => a.status).sort()).toEqual([200, 409, 409]);
    for (const a of antworten.filter((x) => x.status === 409)) expect(String(a.body.error)).toContain("FLEET_SELF_SEAT_CAP (1)");
  }, LIFE_DEADLINE_MS * 4);

  test("eine frische Fleet ohne Einstellung lässt fünf lebende Sitze zu, der sechste bekommt die 409", async () => {
    const f = fixture();
    const server = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel(f) });
    expect((await server.call("/api/slots/1/open", { body: { cwd: f.repo } })).status).toBe(200);
    let self: string | undefined;
    for (let i = 0; i < 50 && !self; i++) {
      self = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.["1"]?.selfToken;
      if (!self) await Bun.sleep(100);
    }
    if (!self) throw new Error("no self token for slot 1");
    const stati: number[] = [];
    let sechster: { status: number; body: Record<string, unknown> } | undefined;
    for (const name of ["p1", "p2", "p3", "p4", "p5", "p6"]) {
      const a = await server.call(OPEN, { self, body: { cwd: ordner(f, name), goal: `Sitz ${name}.` } });
      stati.push(a.status);
      sechster = a;
    }
    expect(stati).toEqual([200, 200, 200, 200, 200, 409]);
    expect(String(sechster?.body.error)).toContain("FLEET_SELF_SEAT_CAP (5)");
  }, LIFE_DEADLINE_MS * 8);

  test("ein Kind ist nie weiter: weder Modus noch Harness noch Rechte noch Label noch Ordner noch Zahl", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f), FLEET_SELF_SEAT_CAP: "2" };
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo })], env);
    expect(opened?.status).toBe(200);
    const self = tokenOf(f, 1);
    const draussen = dirname(wurzel(f)), ausgang = join(wurzel(f), "ausgang");
    symlinkSync(draussen, ausgang);
    const a = ordner(f, "a"), b = ordner(f, "b"), c = ordner(f, "c");
    const open = (body: Record<string, unknown>) => as(self, post(OPEN, body));
    const [bypass, codex, recht, rolleLabel, aussen, symlink, ohneOrdner, kein, eins, zwei, drei] = await life(f, [
      open({ cwd: a, permissionMode: "bypassPermissions" }), open({ cwd: a, harness: "codex" }),
      open({ cwd: a, rechte: { recht: ["fleet.deploy"] } }), open({ cwd: a, label: "Orchestrator (Kind)" }),
      open({ cwd: draussen }), open({ cwd: ausgang }), open({ goal: "x" }), open({ cwd: join(wurzel(f), "gibt-es-nicht") }),
      open({ cwd: a, goal: "Eins." }), open({ cwd: b, goal: "Zwei." }), open({ cwd: c, goal: "Drei." })], env);
    expect(bypass?.status).toBe(409);
    expect(String(bypass?.body.error)).toContain("wider than the opener's own");
    expect(codex?.status).toBe(409);
    expect(String(codex?.body.error)).toContain("harness codex is not yours");
    expect(recht?.status).toBe(409);
    expect(String(recht?.body.error)).toContain("rechte give fleet.deploy more than yours");
    expect(rolleLabel?.status).toBe(409);
    expect(String(rolleLabel?.body.error)).toContain("reads as a role");
    expect([aussen?.status, symlink?.status]).toEqual([409, 409]);
    expect(String(aussen?.body.error)).toContain("outside the root");
    expect(String(symlink?.body.error)).toContain("outside the root");
    expect([ohneOrdner?.status, kein?.status]).toEqual([400, 400]);
    // die Zahl: der Deckel steht bei zwei, der dritte lebende Sitz wird abgewiesen, mit der Zahl und dem Namen der Einstellung
    expect([eins?.status, zwei?.status, drei?.status]).toEqual([200, 200, 409]);
    expect(String(drei?.body.error)).toContain("FLEET_SELF_SEAT_CAP (2)");
    // nichts davon hat einen Sitz zurückgelassen: außer dem Öffner leben genau die zwei
    const lebende = Object.entries(persisted(f).slots as Record<string, { cwd?: string }>).filter(([, s]) => s.cwd).map(([id]) => Number(id));
    expect(lebende.sort()).toEqual([1, Number(eins?.body.slot), Number(zwei?.body.slot)].sort());
  }, LIFE_DEADLINE_MS * 4);

  test("ein Agent ohne die Rolle mit einem Label, das als die Rolle liest: der Satz nennt die Umbenennung, nie den Träger (Mangel 190)", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f), FLEET_SELF_SEAT_CAP: "2" };
    const [made, orch] = await life(f, [
      post("/api/agenten", { id: "nur-name", name: "Nur Name", wahlen: { model: "claude-haiku-5-5" } }),
      post("/api/slots/1/open", { cwd: f.repo, label: "Orchestrator" }),
    ], env);
    expect(made?.status).toBeLessThan(300);
    expect(orch?.status).toBe(200);
    // die Öffnerin ist die Trägerin selbst: „end that seat first“ sagte ihr, sich selbst zu beenden — darum nennt der Satz die Umbenennung
    const self = tokenOf(f, 1);
    const [abgelehnt] = await life(f, [as(self, post(OPEN, { cwd: ordner(f, "a"), agent: "nur-name", label: "Orchestrator (Kind)" }))], env);
    expect(abgelehnt?.status).toBe(409);
    const satz = String(abgelehnt?.body.error);
    expect(satz).toContain("name the seat otherwise");
    expect(satz).not.toContain("held by the seat");
  }, LIFE_DEADLINE_MS * 4);

  test("der Owner-Weg bleibt, wie er war: dieselbe Tür, ohne die Felder der Selbst-Tür", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    const [owner, ownerGoal] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }), post("/api/slots/2/open", { cwd: ordner(f, "owner"), goal: "Von mir." })], env);
    expect([owner?.status, ownerGoal?.status]).toEqual([200, 200]);
    // die Antwort der Owner-Tür trägt keine neuen Felder: Slot und Belegung nennt nur die Selbst-Tür
    expect(Object.keys(ownerGoal?.body ?? {})).not.toContain("slot");
    const row = slotRow(f, 2);
    expect(row.openedBy ?? null).toBeNull();
  }, LIFE_DEADLINE_MS * 3);

  test("Runde 2 · rollenbeschränkte Öffnerin, gefilterter Katalog GET /api/self/regal und packs+goal-Hinweis vor dem Gründungsplan", async () => {
    const f = fixture();
    const fleetRepo = join(import.meta.dir, "..");
    const proj = ordner(f, "proj");
    const env = { FLEET_SELF_SEAT_ROOT: "/" };
    const [br, sBuilder, sLead, sFleet] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Rolle Grenze" }),
      post("/api/slots/1/open", { cwd: f.repo, role: "builder" }),
      post("/api/slots/2/open", { cwd: f.repo, role: "lead" }),
      post("/api/slots/3/open", { cwd: fleetRepo }),
    ], env);
    expect([br?.status, sBuilder?.status, sLead?.status, sFleet?.status]).toEqual([201, 200, 200, 200]);
    const [grant] = await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })], env);
    expect(grant?.status).toBe(200);
    const tBuilder = tokenOf(f, 1), tLead = tokenOf(f, 2), tFleet = tokenOf(f, 3);
    const [
      bSeatLead, bBranchLead, lSeatOhneRolle, lSeatNullRechte, lSeatBuilder,
      regalFleet, regalForeign,
      mixForeign, mixFleet, orchOhnePacks,
    ] = await life(f, [
      as(tBuilder, post(OPEN, { cwd: proj, role: "lead" })),
      as(tBuilder, post("/api/self/branches/open", { branch: String(br?.body.branch), role: "lead" })),
      as(tLead, post(OPEN, { cwd: proj })),
      as(tLead, post(OPEN, { cwd: proj, rechte: null })),
      as(tLead, post(OPEN, { cwd: proj, role: "builder" })),
      as(tFleet, get("/api/self/regal")),
      as(tFleet, get(`/api/self/regal?cwd=${encodeURIComponent(proj)}`)),
      as(tFleet, post(OPEN, { cwd: proj, packs: ["setting-up-agents"], goal: "Do X" })),
      as(tFleet, post(OPEN, { cwd: fleetRepo, packs: ["clean-and-effective-code"], goal: "Do X" })),
      post("/api/slots/4/open", { cwd: fleetRepo, label: "Orchestrator", goal: "Do X" }),
    ], env);
    // Blocker 1 + Opus A-small: builder+seat.open hat kein text.pack → 409 an beiden Türen;
    // lead öffnet rollenloses Kind mit Schnitt (buendel: none, kein text.concept.annotation), explizites rechte:null → 409 mit Ausweg
    expect(bSeatLead?.status).toBe(409);
    expect(String(bSeatLead?.body.error)).toContain("rechte give text.pack more than yours");
    expect(bBranchLead?.status).toBe(409);
    expect(String(bBranchLead?.body.error)).toContain("rechte give text.pack more than yours");
    expect(lSeatOhneRolle?.status).toBe(200);
    expect(lSeatOhneRolle?.body.rechte).toMatchObject({ buendel: "none" });
    expect((lSeatOhneRolle?.body.rechte as { recht?: string[] })?.recht).not.toContain("text.concept.annotation");
    // B5: lead trägt setting-up-agents schon wörtlich im Start → kein doppeltes Moment an seats/open
    expect(lSeatOhneRolle?.body.moment).toBeUndefined();
    expect(lSeatNullRechte?.status).toBe(409);
    expect(String(lSeatNullRechte?.body.error)).toContain("rechte give text.concept.annotation more than yours");
    expect(String(lSeatNullRechte?.body.error)).toContain("shelf role");
    expect(lSeatBuilder?.status).toBe(200);
    // Blocker 2 + B6: GET /api/self/regal filtert nach Ordner, ohne Aliase, mit for-Marke und Rollen-Stufe/Summary
    expect([regalFleet?.status, regalForeign?.status]).toEqual([200, 200]);
    const fleetPacks = (regalFleet?.body.packs ?? []) as { id: string; for: string }[];
    const foreignPacks = (regalForeign?.body.packs ?? []) as { id: string; for: string }[];
    const fleetIds = fleetPacks.map((p) => p.id);
    const foreignIds = foreignPacks.map((p) => p.id);
    expect(fleetIds).toContain("made-with-love");
    // ein Pack mit nur `seat-start` (testinstanz-abnahme) fehlt im fremden Regal; made-with-love trägt dazu seat-choice: im fremden Ordner wählbar
    expect(fleetIds).toContain("testinstanz-abnahme");
    expect(foreignIds).not.toContain("testinstanz-abnahme");
    expect(foreignIds).toContain("made-with-love");
    expect(foreignPacks.find((p) => p.id === "clean-and-effective-code")?.for).toBe("worker");
    expect(foreignPacks.find((p) => p.id === "setting-up-agents")?.for).toBe("lead");
    expect(foreignPacks.find((p) => p.id === "security-review-of-doors")?.for).toBe("fleet");
    expect(((regalForeign?.body.roles ?? []) as { id: string; stufe: string; summary: string }[]).find((r) => r.id === "checker"))
      .toMatchObject({ stufe: "lesen", summary: expect.stringContaining("change no file") });
    for (const nicht of ["haltung-worker", "making-a-pack", "working-with-the-owner", "leiten", "bauen", "working-for-another-seat"]) {
      expect(fleetIds).not.toContain(nicht);
      expect(foreignIds).not.toContain(nicht);
    }
    // Blocker 3: packs+goal mit Bibliotheks-Id nennt sofort bibliothek; Orchestrator+goal ohne packs nennt bibliothek nicht
    expect(mixForeign?.status).toBe(400);
    expect(String(mixForeign?.body.error)).toContain("bibliothek");
    expect(mixFleet?.status).toBe(400);
    expect(String(mixFleet?.body.error)).toContain("bibliothek");
    expect(orchOhnePacks?.status).toBe(400);
    expect(String(orchOhnePacks?.body.error)).not.toContain("bibliothek");
  }, LIFE_DEADLINE_MS * 6);

  test("Auftrag H Punkt 2: lead öffnet eine Konstellations-Position ohne eigene Rolle im Rahmen seiner Rechte, nie weiter", async () => {
    const f = fixture();
    const proj = ordner(f, "konst-kind");
    const env = { FLEET_SELF_SEAT_ROOT: wurzel(f) };
    // Gespeicherte Konstellation mit drei Positionen ohne eigene Rolle: ohne eigenes Darf, engeres Darf (lesen), weiteres Darf (landen, vom Owner bestätigt)
    const speicher = {
      version: 1,
      fassungen: [],
      packs: [],
      profile: [],
      konstellationen: [{
        id: "k-lead",
        name: "Lead-Team",
        positionen: [
          {
            id: "leitung",
            name: "Leitung",
            sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, rolle: "lead", notizbuch: null },
          },
          {
            id: "mitarbeiter",
            name: "Mitarbeiter",
            sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus: "auto" }, notizbuch: null },
          },
          {
            id: "leser",
            name: "Leser",
            sitz: { liest: [], persoenlich: [], darf: { rechte: { stufe: "lesen", an: [], aus: [] }, modus: "auto" }, notizbuch: null },
          },
          {
            id: "zu-weit",
            name: "ZuWeit",
            sitz: { liest: [], persoenlich: [], darf: { rechte: { stufe: "landen", an: [], aus: [] }, modus: "auto", bestaetigt: true }, notizbuch: null },
          },
          {
            id: "deploy-recht",
            name: "DeployRecht",
            sitz: { liest: [], persoenlich: [], darf: { rechte: { stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] }, modus: "auto", bestaetigt: true }, notizbuch: null },
          },
        ],
      }],
    };
    // Konstellation in SPEICHER_DATEI ablegen, dann den Lead-Sitz darin öffnen
    writeFileSync(join(f.state, SPEICHER_DATEI), JSON.stringify(speicher));
    const [br, sLead] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Konst Branch" }),
      post("/api/slots/1/open", { cwd: f.repo, role: "lead", sitz: "k-lead/leitung" }),
    ], env);
    expect([br?.status, sLead?.status]).toEqual([201, 200]);
    // Extra Owner-Zusage am Lead (branch.passt) darf nicht in eine Position ohne eigenes Darf durchsickern
    const [grant] = await life(f, [post("/api/slots/1/rechte", { grant: ["branch.passt"] })], env);
    expect(grant?.status).toBe(200);
    const tLead = tokenOf(f, 1);

    const [sitzSeat, sitzBranch, sitzLeser, sitzZuWeit, sitzDeploy, sitzNullRechte] = await life(f, [
      as(tLead, post(OPEN, { cwd: proj, sitz: "mitarbeiter" })),
      as(tLead, post("/api/self/branches/open", { branch: String(br?.body.branch), sitz: "mitarbeiter" })),
      as(tLead, post(OPEN, { cwd: proj, sitz: "leser" })),
      as(tLead, post(OPEN, { cwd: proj, sitz: "zu-weit" })),
      as(tLead, post(OPEN, { cwd: proj, sitz: "deploy-recht" })),
      as(tLead, post(OPEN, { cwd: proj, sitz: "mitarbeiter", rechte: null })),
    ], env);

    // Position ohne Rolle und ohne eigenes Darf geht an beiden Selbst-Türen durch, mit buendel: "none", ohne text.concept.annotation und ohne Owner-Zusage branch.passt
    expect(sitzSeat?.status).toBe(200);
    expect(sitzSeat?.body.rechte).toMatchObject({ buendel: "none" });
    const seatRechte = (sitzSeat?.body.rechte as { recht?: string[] })?.recht ?? [];
    expect(seatRechte).not.toContain("text.concept.annotation");
    expect(seatRechte).not.toContain("branch.passt");
    expect(seatRechte).toEqual(expect.arrayContaining(["seat.open", "land.branch", "text.pack"]));

    expect(sitzBranch?.status).toBe(200);
    expect(sitzBranch?.body.rechte).toMatchObject({ buendel: "none" });
    const branchRechte = (sitzBranch?.body.rechte as { recht?: string[] })?.recht ?? [];
    expect(branchRechte).not.toContain("text.concept.annotation");
    expect(branchRechte).not.toContain("branch.passt");

    // Engeres eigenes Darf (lesen) geht durch, ebenfalls mit buendel: "none" und nie weiter als lead
    expect(sitzLeser?.status).toBe(200);
    expect(sitzLeser?.body.rechte).toMatchObject({ stufe: "lesen", buendel: "none" });
    expect((sitzLeser?.body.rechte as { recht?: string[] })?.recht ?? []).not.toContain("text.concept.annotation");

    // Weiteres Darf (landen oder fleet.deploy) und explizites rechte: null bleiben 409
    expect(sitzZuWeit?.status).toBe(409);
    expect(String(sitzZuWeit?.body.error)).toContain("landen");
    expect(sitzDeploy?.status).toBe(409);
    expect(String(sitzDeploy?.body.error)).toContain("fleet.deploy");
    expect(sitzNullRechte?.status).toBe(409);
    expect(String(sitzNullRechte?.body.error)).toContain("text.concept.annotation");
  }, LIFE_DEADLINE_MS * 4);
});
