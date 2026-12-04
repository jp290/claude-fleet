// DIE ABLÖSUNG DER ORCHESTRATORIN, SCHRITT (a) (operativ funktioniert alles wie vorher): ihre Aufgaben hängen an zwei
// Rechten, die nur der Owner gibt. mail.relay: die Adresse {kind:„[Zitat entfernt]“} löst auf den einen lebenden Sitz mit der Zusage auf (Post ohne
// Opener, Rückfragen, MAIN-Bitten, Programm-Post ohne MAIN, der Modell-Scan, ctl.sh send --orchestrator) und er schreibt den privaten Pack des
// Owners. fleet.doors: ein rotes Audit beurteilen, Merges und Audit über ganz Fleet, Gaben zwischen anderen Linien zurücknehmen, Kanten. Jede Probe
// zeigt den neuen Halter, einen Sitz ohne das Recht und den Fall ohne jeden Halter. Alles an den Türen eines Servers in eigenem Prozess (branches-testkit),
// außer dem Modell-Scan: der läuft nur im Takt eines gestarteten Servers, sein Versand ist hier mit eigener Fixture geschnitten.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import { RECHTE_NUR_DURCH_OWNER, ROLLEN_BUENDEL } from "./tuer-rechte";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

type Sitz = { selfToken?: string; openedAt: number; rechte?: { recht?: string[] } | null };
const sitz = (f: Fixture, slot: number): Sitz => (persisted(f).slots as Record<string, Sitz>)[String(slot)]!;
const tokenOf = (f: Fixture, slot: number): string => {
  const t = sitz(f, slot)?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const ordner = (f: Fixture, name: string): string => { const d = join(f.repo, "..", `abl-${name}`); mkdirSync(d, { recursive: true }); return d; };
let schluessel = 0;
const anRolle = (self: string, text: string) => als(self, post("/api/self/messages",
  { to: { kind: "role", role: "orchestrator" }, payload: { kind: "text", text }, idempotencyKey: `abl-${++schluessel}` }));
const ungelesen = (self: string) => als(self, get("/api/self/messages?unread=1"));
type Msg = { id: string; from: { kind: string; role?: string; slot?: number }; payload: { text: string } };
const texte = (a: Answer | undefined): string[] => ((a?.body.entries as Msg[] | undefined) ?? []).map((m) => m.payload.text);
const halter = (a: Answer | undefined) => ({ status: a?.status, holder: (a?.body.holder as { slot?: number } | null)?.slot ?? null, escalatedTo: a?.body.escalatedTo ?? null });
const QUICK = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "1000" };
const ROLLE_NEIN = "this door answers the Orchestratorin, a seat the owner gave fleet.doors and a bound Program-MAIN only";
const PRIVAT = { id: "working-with-this-owner", useWhen: "Wenn du mit dem Owner sprichst.", personal: true, text: "# Owner\n\nABLOESUNG-PROBE: kein echter Text." };

// vier Sitze, wie der Owner sie öffnet (kein Opener): 1 und 4 gewöhnliche Sitze, 2 bekommt mail.relay, 3 fleet.doors
async function vierSitze(f: Fixture): Promise<Record<"a" | "relay" | "tueren" | "b", string>> {
  const offen = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "a"), label: "Sitz A" }),
    post("/api/slots/2/open", { cwd: ordner(f, "relay"), label: "Mein Agent" }),
    post("/api/slots/3/open", { cwd: ordner(f, "tueren"), label: "Fleet-Lead" }),
    post("/api/slots/4/open", { cwd: ordner(f, "b"), label: "Sitz B" }), "save"]);
  expect(offen.slice(0, 4).map((a) => a.status)).toEqual([200, 200, 200, 200]);
  return { a: tokenOf(f, 1), relay: tokenOf(f, 2), tueren: tokenOf(f, 3), b: tokenOf(f, 4) };
}

describe("die zwei Rechte gibt nur der Owner", () => {
  test("kein Kind erbt sie, keine Rolle außer der Orchestratorin trägt eines, und mail.relay trägt kein Bundel", () => {
    expect(RECHTE_NUR_DURCH_OWNER).toContain("mail.relay");
    expect(RECHTE_NUR_DURCH_OWNER).toContain("fleet.doors");
    for (const [rolle, bundel] of Object.entries(ROLLEN_BUENDEL)) {
      expect(bundel, rolle).not.toContain("mail.relay");
      expect(bundel.includes("fleet.doors"), rolle).toBe(rolle === "orchestrator");
    }
  });
});

describe("mail.relay: die Adresse der Orchestratorin bekommt einen neuen Halter", () => {
  test("ohne Halter empfängt der Owner; mit der Zusage kommt die Post beim Sitz an, nur bei ihm, er antwortet; zwei Zusagen sind wieder der Owner", async () => {
    const f = fixture();
    const t = await vierSitze(f);
    const A = sitz(f, 1).openedAt;
    const r = await life(f, [
      anRolle(t.a, "ABL vor der Zusage"),                                                          // 0
      post("/api/slots/2/rechte", { grant: ["mail.relay"] }),                                      // 1
      anRolle(t.a, "ABL nach der Zusage"),                                                         // 2
      ungelesen(t.relay), ungelesen(t.b), ungelesen(t.tueren),                                     // 3–5
      als(t.relay, post("/api/self/messages", { to: { kind: "session", slot: 1, openedAt: A }, replyTo: "$2.message.id",
        payload: { kind: "text", text: "ABL Antwort des Halters" }, idempotencyKey: "abl-antwort" })),  // 6
      ungelesen(t.a),                                                                              // 7
      post("/api/slots/4/rechte", { grant: ["mail.relay"] }),                                      // 8
      anRolle(t.a, "ABL zwei Halter"),                                                             // 9
      post("/api/slots/4/rechte", { revoke: ["mail.relay"] }),                                     // 10
      anRolle(t.a, "ABL wieder einer"),                                                            // 11
      als(t.relay, get("/api/self")),                                                              // 12
    ]);
    expect(halter(r[0])).toEqual({ status: 200, holder: null, escalatedTo: "owner" });
    expect(r[1]?.status).toBe(200);
    expect(halter(r[2])).toEqual({ status: 200, holder: 2, escalatedTo: null });
    // die Post der Adresse gehört, wer sie hält, auch die ungelesene von vorher — wie bisher, wenn eine Orchestratorin neu begann
    // (messageInboundFor löst beim Lesen auf); der Owner hat sie in seinem Postfach gesehen
    expect(texte(r[3]).sort()).toEqual(["ABL nach der Zusage", "ABL vor der Zusage"]);
    expect(texte(r[4])).toEqual([]);
    expect(texte(r[5])).toEqual([]);
    expect(r[6]?.status).toBe(200);
    const antwort = (r[7]?.body.entries as Msg[]).find((m) => m.payload.text === "ABL Antwort des Halters");
    expect(antwort?.from).toEqual({ kind: "role", role: "orchestrator" });
    expect(halter(r[9])).toEqual({ status: 200, holder: null, escalatedTo: "owner" });
    expect(halter(r[11])).toEqual({ status: 200, holder: 2, escalatedTo: null });
    // der Halter bleibt ein gewöhnlicher Sitz: keine Rolle Orchestratorin, keine ihrer Türen
    expect((r[12]?.body.position as { role?: string }).role).toBe("generic");
    expect((r[12]?.body.rechte as { effective: string[] }).effective).not.toContain("fleet.doors");
  }, LIFE_DEADLINE_MS * 3);

  test("der Halter schreibt den privaten Pack des Owners, ein Sitz mit fleet.doors und einer ohne Recht nicht", async () => {
    const f = fixture();
    const t = await vierSitze(f);
    const r = await life(f, [post("/api/slots/2/rechte", { grant: ["mail.relay"] }), post("/api/slots/3/rechte", { grant: ["fleet.doors"] }),
      als(t.tueren, post("/api/self/packs", PRIVAT)), als(t.b, post("/api/self/packs", PRIVAT)), als(t.relay, post("/api/self/packs", PRIVAT)),
      // zwei Zusagen: die Adresse löst auf niemanden auf, also schreibt auch keiner der beiden den Pack
      post("/api/slots/4/rechte", { grant: ["mail.relay"] }), als(t.relay, post("/api/self/packs", PRIVAT)), als(t.b, post("/api/self/packs", PRIVAT))]);
    expect(r.map((a) => a.status)).toEqual([200, 200, 400, 400, 200, 200, 400, 400]);
    expect(String(r[2]?.body.error)).toContain("only the Orchestratorin or a seat the owner gave mail.relay writes it");
  }, LIFE_DEADLINE_MS * 2);

  test("solange keine Zusage steht, hält die Orchestratorin die Adresse; mit ihr geht sie an den neuen Halter, und ihr Sitz liest und schreibt unter seiner Sitzungsadresse weiter", async () => {
    const f = fixture();
    const offen = await life(f, [post("/api/slots/9/open", { cwd: ordner(f, "orch"), label: "🎛 Orchestratorin" }),
      post("/api/slots/1/open", { cwd: ordner(f, "a") }), post("/api/slots/2/open", { cwd: ordner(f, "relay"), label: "Mein Agent" }), "save"], QUICK);
    expect(offen.slice(0, 3).map((a) => a.status)).toEqual([200, 200, 200]);
    const o = tokenOf(f, 9), a = tokenOf(f, 1), relay = tokenOf(f, 2);
    const r = await life(f, [
      anRolle(a, "ABL an sie"), als(o, get("/api/self/merges")),                                   // 0–1
      post("/api/slots/2/rechte", { grant: ["mail.relay"] }),                                      // 2
      anRolle(a, "ABL an den neuen Halter"), ungelesen(o), anRolle(o, "ABL von ihr an die Adresse"), // 3–5
      als(o, get("/api/self/merges")), als(relay, get("/api/self/merges")), ungelesen(relay),      // 6–8
    ], QUICK);
    expect(halter(r[0])).toEqual({ status: 200, holder: 9, escalatedTo: null });
    expect([r[1]?.status, r[1]?.body.scope]).toEqual([200, "fleet"]);
    expect(halter(r[3])).toEqual({ status: 200, holder: 2, escalatedTo: null });
    expect(r[4]?.status).toBe(200);
    expect(texte(r[4])).not.toContain("ABL an den neuen Halter");
    expect(halter(r[5])).toEqual({ status: 200, holder: 2, escalatedTo: null });
    // ihre Türen bleiben bei ihr, bis ihr Sitz endet; der Halter von mail.relay bekommt keine
    expect([r[6]?.status, r[6]?.body.scope]).toEqual([200, "fleet"]);
    expect(r[7]?.status).toBe(409);
    expect(texte(r[8])).toEqual(expect.arrayContaining(["ABL an den neuen Halter", "ABL von ihr an die Adresse"]));
  }, LIFE_DEADLINE_MS * 3);

  test("Programm-Post ohne MAIN und die Bitte einer MAIN gehen an den Halter, er beantwortet sie; ohne Halter wartet sie beim Owner", async () => {
    for (const mitHalter of [true, false]) {
      const f = fixture();
      const t = await vierSitze(f);
      const [prog, ohne] = await life(f, [post("/api/programs", { title: "Ablösung", intent: "die Bitte einer MAIN erreicht den Halter",
        successCriterion: "sie kommt an", nonGoals: [], decisions: [], evidence: [], openQuestions: [] }),
      post("/api/programs", { title: "Ohne MAIN", intent: "Post an ein Programm ohne MAIN", successCriterion: "sie kommt an",
        nonGoals: [], decisions: [], evidence: [], openQuestions: [] })]);
      const id = String((prog?.body.program as { id: string }).id), ohneId = String((ohne?.body.program as { id: string }).id);
      // Slot 4 wird die gebundene MAIN des ersten Programms, das zweite ist aktiv ohne MAIN (wie server/rechte-tueren.test.ts)
      const now = Date.now(), state = persisted(f);
      state.programs = (state.programs as { id: string }[]).map((p) => p.id === id
        ? { ...p, status: "active", confirmedAt: now - 300, activatedAt: now - 200, main: { slot: 4, openedAt: sitz(f, 4).openedAt, sessionId: null, boundAt: now - 100 } }
        : p.id === ohneId ? { ...p, status: "active", confirmedAt: now - 300, activatedAt: now - 200, main: null } : p);
      writeFileSync(join(f.state, "fleet.json"), JSON.stringify(state, null, 2));
      const r = await life(f, [
        ...(mitHalter ? [post("/api/slots/2/rechte", { grant: ["mail.relay"] })] : [get("/api/sessions")]),   // 0
        als(t.b, post("/api/self/attention", { kind: "decision", text: "ABL Bitte der MAIN" })),               // 1
        als(t.b, post("/api/self/messages", { to: { kind: "program", id: ohneId }, payload: { kind: "text", text: "ABL an ein Programm ohne MAIN" },
          idempotencyKey: "abl-prog", programId: id })),                                                         // 2
        ungelesen(t.relay),                                                                                     // 3
      ]);
      expect(r[1]?.status).toBe(200);
      expect((r[1]?.body.request as { stage: string }).stage).toBe(mitHalter ? "orchestrator" : "owner");
      expect(halter(r[2])).toEqual(mitHalter ? { status: 200, holder: 2, escalatedTo: "orchestrator" } : { status: 200, holder: null, escalatedTo: "owner" });
      if (mitHalter) expect(texte(r[3])).toContain("ABL an ein Programm ohne MAIN");
      // eine gebundene MAIN sieht die Merges ihres Repos; gibt der Owner ihr fleet.doors, sieht sie sie über ganz Fleet
      if (!mitHalter) {
        const m = await life(f, [als(t.b, get("/api/self/merges")), post("/api/slots/4/rechte", { grant: ["fleet.doors"] }), als(t.b, get("/api/self/merges"))]);
        expect([m[0]?.status, m[0]?.body.scope, m[2]?.status, m[2]?.body.scope]).toEqual([200, "repo", 200, "fleet"]);
        continue;
      }
      const bitte = String(r[1]?.body.id);
      const antwort = await life(f, [{ ...post(`/api/attention/${bitte}/answer`, { text: "ABL ja" }), token: null, self: t.a },
        { ...post(`/api/attention/${bitte}/answer`, { text: "ABL ja" }), token: null, self: t.tueren },
        { ...post(`/api/attention/${bitte}/answer`, { text: "ABL ja" }), token: null, self: t.relay }]);
      expect(antwort.map((a) => a.status)).toEqual([401, 401, 200]);
    }
  }, LIFE_DEADLINE_MS * 8);

  test("die Zusage überlebt die Nachfolge des Sitzes: die Nachfolgerin hält Adresse und Türen", async () => {
    const f = fixture();
    const t = await vierSitze(f);
    const vorher = sitz(f, 2).openedAt;
    const [g1, g2, nachfolge] = await life(f, [post("/api/slots/2/rechte", { grant: ["mail.relay"] }), post("/api/slots/3/rechte", { grant: ["fleet.doors"] }),
      als(t.relay, post("/api/self/succeed", { intent: "weiter" }))], QUICK);
    expect([g1?.status, g2?.status]).toEqual([200, 200]);
    expect(nachfolge?.status === 200 || String(nachfolge?.body.error).startsWith("successor stands on slot 2")).toBe(true);
    expect(sitz(f, 2).openedAt).not.toBe(vorher);
    expect(sitz(f, 2).rechte?.recht).toContain("mail.relay");
    const [tN] = await life(f, [als(t.tueren, post("/api/self/succeed", { intent: "weiter" }))], QUICK);
    expect(tN?.status === 200 || String(tN?.body.error).startsWith("successor stands on slot 3")).toBe(true);
    expect(sitz(f, 3).rechte?.recht).toContain("fleet.doors");
    const r = await life(f, [anRolle(t.a, "ABL nach der Nachfolge"), als(tokenOf(f, 3), get("/api/self/merges"))]);
    expect(halter(r[0])).toEqual({ status: 200, holder: 2, escalatedTo: null });
    expect([r[1]?.status, r[1]?.body.scope]).toEqual([200, "fleet"]);
  }, LIFE_DEADLINE_MS * 4);
});

describe("fleet.doors: die Türen der Orchestratorin", () => {
  test("ohne das Recht 409 wie bisher ein Sitz, der nicht die Orchestratorin ist; mit ihm Merges über Fleet, Urteil, Audit und Kanten; mail.relay öffnet keine", async () => {
    const f = fixture();
    const t = await vierSitze(f);
    const tueren = (self: string) => [als(self, get("/api/self/merges")), als(self, post("/api/self/post-land-audits/adjudicate", {})),
      als(self, post("/api/self/repos/audit-tip", {})), als(self, post("/api/self/kanten", { between: [1, 4], why: "ABL Kante", minutes: 5 }))];
    const r = await life(f, [post("/api/slots/2/rechte", { grant: ["mail.relay"] }),        // 0
      ...tueren(t.tueren), ...tueren(t.relay),                                                  // 1–4, 5–8
      post("/api/slots/3/rechte", { grant: ["fleet.doors"] }),                                 // 9
      ...tueren(t.tueren),                                                                      // 10–13
      als(t.tueren, get("/api/self/kanten")), als(t.relay, get("/api/self/kanten")), als(t.a, get("/api/self/kanten"))]); // 14–16
    for (const i of [1, 5]) {
      expect([r[i]?.status, String(r[i]?.body.error).startsWith(ROLLE_NEIN)]).toEqual([409, true]);
      expect([r[i + 1]?.status, String(r[i + 1]?.body.error)]).toEqual([409, "adjudication is the Orchestratorin's, a fleet.doors holder's or the owner's — a Program-MAIN raises attention, every other session has no role here"]);
      expect([r[i + 2]?.status, String(r[i + 2]?.body.error).startsWith(ROLLE_NEIN)]).toEqual([409, true]);
      expect([r[i + 3]?.status, r[i + 3]?.body.missingRight]).toEqual([409, "edge.grant"]);
    }
    expect([r[10]?.status, r[10]?.body.scope]).toEqual([200, "fleet"]);
    // die Tür ist offen: was jetzt antwortet, ist der Körper, nicht die Rolle
    // (ein Baum ohne eigenen main-Zweig, wie der des Merge-Checks, lässt audit-tip mit 409 und `why` antworten:
    // auch das ist der Körper; die Rolle antwortet nur mit `error`)
    for (const i of [11, 12]) {
      expect(r[i]?.status).not.toBe(401);
      expect(String(r[i]?.body.error)).not.toContain("no role here");
      expect(String(r[i]?.body.error).startsWith(ROLLE_NEIN)).toBe(false);
    }
    expect(r[13]?.status).toBe(201);
    const kanten = (a: Answer | undefined) => ((a?.body.kanten as { between: number[] }[] | undefined) ?? []).map((k) => k.between);
    expect(kanten(r[14])).toEqual([[1, 4]]);
    expect(kanten(r[15])).toEqual([]);
    expect(kanten(r[16])).toEqual([[1, 4]]);
  }, LIFE_DEADLINE_MS * 3);

  test("eine Gabe zwischen zwei anderen Linien nimmt zurück, wer fleet.doors hält; ohne das Recht und mit mail.relay 409", async () => {
    const f = fixture();
    const t = await vierSitze(f);
    const PACK = { id: "abl-probe", useWhen: "Wenn du die Ablösung prüfst.", personal: true, text: "# Probe\n\nABLOESUNG-PROBE: kein echter Text." };
    const [schrieb, gabe] = await life(f, [als(t.a, post("/api/self/packs", PACK)), als(t.a, post("/api/self/gaben", { pack: PACK.id, an: 4, why: "ABL Probe" }))]);
    expect([schrieb?.status, gabe?.status]).toEqual([200, 201]);
    const change = String(gabe?.body.change);
    const zurueck = (self: string) => als(self, post(`/api/self/verlauf/${change}/zurueck`, { why: "ABL zurück" }));
    const r = await life(f, [post("/api/slots/2/rechte", { grant: ["mail.relay"] }), zurueck(t.tueren), zurueck(t.relay),
      post("/api/slots/3/rechte", { grant: ["fleet.doors"] }), zurueck(t.tueren)]);
    expect([r[1]?.status, r[1]?.body.refusal, r[2]?.status, r[2]?.body.refusal]).toEqual([409, "not-your-gift", 409, "not-your-gift"]);
    expect(r[4]?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 3);
});

// DER MODELL-SCAN läuft nur im Takt eines gestarteten Servers (tickAutos, einmal am Tag): sein Versand wird hier mit den echten Auflösern aus
// server.ts geschnitten und über eigene Sitze gefahren — an wen er tippt, mit mail.relay, mit dem Label allein, ohne jeden Halter
describe("der Hinweis des Modell-Scans geht an den Halter der Adresse", () => {
  const SRC = readFileSync(join(import.meta.dir, "..", "server.ts"), "utf8");
  const schnitt = (start: string, ende: string): string => {
    const i = SRC.indexOf(start);
    if (i < 0) throw new Error(`nicht gefunden: ${start}`);
    const j = SRC.indexOf(ende, i);
    if (j < 0) throw new Error(`kein Ende nach ${start}`);
    return SRC.slice(i, j + ende.length);
  };
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync([
    schnitt("function deliveryRecipient(address: DeliveryAddress)", "\n}\n"),
    schnitt("function orchestratorLabelHolders(): Slot[] {", "\n}\n"),
    schnitt("function orchestratorinSitz(): Slot | null {", "\n}\n"),
    schnitt("function weiterleitungsKandidaten(): Slot[] {", "\n}\n"),
    schnitt("function weiterleitungsHalter(): Slot | null {", "\n}\n"),
    schnitt("const tickModelScan = makeModelScanTick({", "\n});\n"),
  ].join("\n"));
  type S = { id: number; cwd: string | null; label: string | null; worktree: null; openedAt: number; history: unknown[]; rechte: { recht: string[] } | null };
  const fahre = async (slots: S[]): Promise<{ an: number[]; zugestellt: boolean }> => {
    const an: number[] = [];
    let zugestellt = false;
    const deps = {
      slots, programs: [], boundProgramsForMain: () => [], isOrchestratorLabel: (l: string | null) => !!l && /orchestrat/i.test(l),
      slotFrom: (id: number) => slots.find((s) => s.id === id) ?? null, modelScanState: {}, scanModels: async () => ({ harnesses: [] }), saveStateNow: async () => {},
      DeliveryCancelled: class extends Error {}, MAX_HISTORY: 50, saveHistory: () => {}, logPrompt: () => {}, logError: () => {}, audit: () => {},
      makeModelScanTick: (o: { send: (m: string) => Promise<boolean> }) => o.send,
      sendText: async (s: S, _m: string, _sub: boolean, o: { beforeSend: (c: S) => Promise<void> }) => { an.push(s.id); await o.beforeSend(s); return { acceptance: "accepted" }; },
    };
    const send = new Function("deps", `with (deps) { ${code}\nreturn tickModelScan; }`)(deps) as (m: string) => Promise<boolean>;
    zugestellt = await send("Modell-Vorschlag (lokaler Cache; Register unveraendert): codex newlyAvailable=[\"probe\"]");
    return { an, zugestellt };
  };
  const s = (id: number, label: string | null, recht: string[] = []): S => ({ id, cwd: `/probe/${id}`, label, worktree: null, openedAt: id * 10, history: [], rechte: recht.length ? { recht } : null });
  test("mit mail.relay an den Halter, sonst an die Orchestratorin, ohne beide an niemanden (der Takt meldet es beim nächsten Scan wieder)", async () => {
    expect(await fahre([s(1, "Sitz"), s(2, "Mein Agent", ["mail.relay"]), s(6, "🎛 Orchestratorin")])).toEqual({ an: [2], zugestellt: true });
    expect(await fahre([s(1, "Sitz"), s(2, "Mein Agent", ["fleet.doors"]), s(6, "🎛 Orchestratorin")])).toEqual({ an: [6], zugestellt: true });
    expect(await fahre([s(1, "Sitz"), s(2, "Mein Agent", ["fleet.doors"])])).toEqual({ an: [], zugestellt: false });
    expect(await fahre([s(1, "Sitz", ["mail.relay"]), s(2, "Mein Agent", ["mail.relay"])])).toEqual({ an: [], zugestellt: false });
  });
});
