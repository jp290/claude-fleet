// DER MOMENT IN DER TÜR-ANTWORT (packs-wirken, Bauschritt 5): wer meets it — eine Leitung, die mit seats/open einen Sitz öffnet und genau
// dann liest, wie man die Arbeit führt; ein Sitz, dessen Land mit 409 abgewiesen wird und in der Antwort liest, was er jetzt tut; ein
// Claude-Sitz an seiner Schwelle, dessen Hinweis die Zahlen des Caches und „make durable first“ trägt. Je Tür ein echter Testserver
// (server/branches-testkit.ts, Ersatz-claude), dazu das Register selbst: jeder Moment trifft seinen Abschnitt, höchstens 2 kB.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { momentCut, momentIssues, momentLieferung, MOMENT_MAX_BYTES, type RegisterEintrag } from "../context-moment";
import { contextWindowFor } from "../src/protocol";
import { branchTestkit, commitIn, get, LIFE_DEADLINE_MS, persisted, post, sh, type Answer, type Fixture } from "./branches-testkit";
import { ereignisMoment, momentAus, MomentBuch, momentFeld } from "./pack-moment";
import { hintText } from "./succession";
import { mitSetupHash } from "./setup-datei";

const ROOT = join(import.meta.dir, "..");
const { PROJECTS, BIN, fixture, life, serve, cleanup } = branchTestkit();
const SITZ_ORDNER: string[] = [];
afterAll(() => { for (const d of SITZ_ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
// wie server/schwelle-hinweis.test.ts: ein Ersatz-claude, den Fleets Lebensprobe für einen Agenten hält, damit der Hinweis hinausgeht
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
// das Zeichen ❯ ist Claudes Eingabezeile (server.ts#CLAUDE_READY_FRAME): erst dann tippt Fleet das Ziel eines neuen Sitzes hinein
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho bereit\necho "❯ "\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });

const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const as = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const register = JSON.parse(readFileSync(join(ROOT, ".fleet/context-packs.json"), "utf8")) as RegisterEintrag[];
const lies = (p: string): string | null => existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), "utf8") : null;
type Moment = { pack: string; section: string; text: string; rest: string };
const momentOf = (a: Answer | undefined): Moment | undefined => a?.body.moment as Moment | undefined;

describe("das Register: drei Momente, jeder trifft seinen Abschnitt", () => {
  test("seats/open bringt §Leading the work, das Land-409 §When the land door refuses, die Schwelle §In the turn the hint arrives — je höchstens 2 kB", () => {
    const tuer = momentLieferung(register, { door: "POST /api/self/seats/open" }, "first", "claude", lies);
    const land = momentLieferung(register, { door: "POST /api/self/branches/land" }, "refusal", "claude", lies);
    const schwelle = momentLieferung(register, { event: "succession-threshold" }, "first", "claude", lies);
    expect([tuer?.pack, land?.pack, schwelle?.pack]).toEqual(["setting-up-agents", "running-fleet", "nachfolge-klug"]);
    expect(tuer?.text).toContain("never done on your own word");
    expect(land?.text).toContain("POST /api/self/branches/check");
    expect(schwelle?.text).toContain("Be done before 55 minutes");
    expect(schwelle?.text).toContain("Make durable first");
    for (const l of [tuer!, land!, schwelle!]) expect(Buffer.byteLength(l.text)).toBeLessThanOrEqual(MOMENT_MAX_BYTES);
    // seine Unterabschnitte kommen nicht mit: die Türen und die zwei Texte aus dem Versuch stehen nur im ganzen Pack
    expect(tuer?.text).not.toContain("The mechanics:");
    // eine Tür, die keinen Moment trägt, und eine Verweigerung, wo das Register first sagt: nichts
    expect(momentLieferung(register, { door: "POST /api/self/seats/open" }, "refusal", "claude", lies)).toBeNull();
  });

  // D1 (Prüfer Bau 3): nachfolge-klug gilt nur für Claude (harnesses ["claude"]); seine Zahlen sind Claudes Cache und Preis. Ein Pi-Sitz an der
  // Schwelle bekommt den Hinweis ohne sie; die Tür-Momente nennen alle Harnesses und kommen auf jedem an
  test("ein Moment kommt nur an einen Harness, für den sein Pack gilt: ein GLM-Sitz an der Schwelle bekommt nachfolge-klug nicht", () => {
    expect(momentLieferung(register, { event: "succession-threshold" }, "first", "pi-zai", lies)).toBeNull();
    expect(ereignisMoment(ROOT, "succession-threshold", "pi-zai")).toBeUndefined();
    expect(ereignisMoment(ROOT, "succession-threshold", "pi-deepseek")).toBeUndefined();
    // ein Sitz ohne Harness ist Claude (context-plan.ts#resolveContextHarness), und Claude bekommt ihn
    expect(ereignisMoment(ROOT, "succession-threshold", null)).toStartWith("From the pack nachfolge-klug (In the turn the hint arrives):");
    expect(ereignisMoment(ROOT, "succession-threshold", "claude")).toContain("Make durable first");
    for (const h of ["pi-zai", "codex", "container"]) {
      expect(momentAus(ROOT, { door: "POST /api/self/seats/open" }, "first", h)?.pack).toBe("setting-up-agents");
      expect(momentAus(ROOT, { door: "POST /api/self/branches/land" }, "refusal", h)?.pack).toBe("running-fleet");
    }
    // ein Pack ohne harnesses gilt nirgends, auch sein Moment nicht; und das Buch merkt eine Belegung nicht, der nichts gegeben wurde
    const ohne = register.map((p) => p.id === "running-fleet" ? { ...p, harnesses: undefined } : p);
    expect(momentLieferung(ohne, { door: "POST /api/self/branches/land" }, "refusal", "claude", lies)).toBeNull();
    const buch = new MomentBuch();
    const fremd = join(ROOT, `.moment-leer-${process.pid}`);
    expect(momentFeld(buch, fremd, "1:1", "POST /api/self/seats/open", "first", "claude")).toEqual({});
    // ein Sitz, der denselben Pack schon wörtlich im Start trägt (`role: „[Zitat entfernt]“`), bekommt das Moment nicht ein zweites Mal
    expect(momentFeld(buch, ROOT, "1:2", "POST /api/self/seats/open", "first", "claude", new Set(["setting-up-agents"]))).toEqual({});
    expect(momentFeld(buch, ROOT, "1:1", "POST /api/self/seats/open", "first", "pi-zai").moment?.pack).toBe("setting-up-agents");
  });

  test("der Validator: unbekannte Tür, falsches on, ein Abschnitt über 2 kB, ein getipptes Ereignis mit Apostroph", () => {
    const text = "# P\n\n## Klein\n\nkurz.\n\n### Unter\n\nmehr.\n\n## Gross\n\n" + "x".repeat(2100) + "\n\n## Getippt\n\nit's\n";
    const sections = [{ path: "p.md", text }];
    expect(momentIssues({ door: "POST /api/self/seats/open", anchor: "## Klein", on: "first" }, sections)).toEqual([]);
    expect(momentCut(text, "p.md", "## Klein")).toBe("## Klein\n\nkurz.");
    expect(momentIssues({ door: "POST /api/x", anchor: "## Klein", on: "later" }, sections)).toEqual([
      "moment: door must be one of POST /api/self/seats/open, POST /api/self/branches/land", "moment: on must be first or refusal"]);
    expect(momentIssues({ door: "POST /api/self/seats/open", anchor: "## Gross", on: "first" }, sections)[0]).toContain("at most 2048");
    expect(momentIssues({ event: "succession-threshold", anchor: "## Getippt", on: "first" }, sections)[0]).toContain("typed into the pane");
    expect(momentIssues({ event: "succession-threshold", anchor: "## Fehlt", on: "first" }, sections)[0]).toContain("no heading inside");
  });

  test("der Hinweis trägt den Moment nur, wenn er übergibt: Compact bekommt ihn nicht", () => {
    const moment = momentAus(ROOT, { event: "succession-threshold" }, "first", null);
    expect(moment).not.toBeNull();
    const facts = { fillPct: 31, usedTokens: 310_000, windowTokens: 1_000_000, threshold: { kind: "session" as const, basePct: 30, capPct: 40, from: "fleet" as const },
      step: "hint" as const, cache: "warm" as const, moment: "From the pack nachfolge-klug (x): y" };
    expect(hintText({ ...facts, choice: "succeed" })).toEndWith(" From the pack nachfolge-klug (x): y");
    expect(hintText({ ...facts, choice: "compact" })).not.toContain("nachfolge-klug");
  });
});

describe("die Antwort von POST /api/self/seats/open", () => {
  test("die erste Öffnung einer Belegung trägt §Leading the work, die zweite nicht mehr", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const env = { FLEET_SELF_SEAT_ROOT: wurzel };
    await life(f, [post("/api/slots/1/open", { cwd: f.repo })], env);
    await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })], env);
    const lead = tokenOf(f, 1);
    const [erste, zweite] = await life(f, [as(lead, post("/api/self/seats/open", { cwd: ordner("bau"), goal: "Baue es." })),
      as(lead, post("/api/self/seats/open", { cwd: ordner("pruef"), goal: "Prüfe es." }))], env);
    expect([erste?.status, zweite?.status]).toEqual([200, 200]);
    expect(momentOf(erste)).toMatchObject({ pack: "setting-up-agents", section: "Leading the work", rest: "GET /api/self/context/setting-up-agents" });
    expect(momentOf(erste)?.text).toContain("never done on your own word");
    expect(momentOf(zweite)).toBeUndefined();
    // die Owner-Tür öffnet ohne Öffnerin: kein Moment
    const [owner] = await life(f, [post("/api/slots/9/open", { cwd: ordner("owner") })], env);
    expect(owner?.status).toBe(200);
    expect(momentOf(owner)).toBeUndefined();
  }, LIFE_DEADLINE_MS * 6);
});

describe("die Antwort von POST /api/self/branches/land", () => {
  test("die erste Verweigerung einer Belegung trägt §When the land door refuses, die zweite nur noch den Grund", async () => {
    const f = fixture();
    const [made, opened] = await life(f, [post("/api/branches", { repo: f.repo, name: "Moment" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/moment" })]);
    expect(opened?.status).toBe(200);
    const self = tokenOf(f, Number(opened?.body.slot));
    commitIn(String(made?.body.path), "a.txt", "Arbeit");
    const land = as(self, post("/api/self/branches/land", { subject: "Moment: erste Charge" }));
    const [eins, zwei] = await life(f, [land, land]);
    expect([eins?.status, zwei?.status]).toEqual([409, 409]);
    expect(String(eins?.body.error)).toBe(String(zwei?.body.error));
    expect(momentOf(eins)).toMatchObject({ pack: "running-fleet", section: "When the land door refuses", rest: "GET /api/self/context/running-fleet" });
    expect(momentOf(eins)?.text).toContain("Never retry the same land unchanged");
    expect(momentOf(zwei)).toBeUndefined();
  }, LIFE_DEADLINE_MS * 6);

  // Prüfer Bau 3, dritter Blick: die häufige Verweigerung „„passt“ gilt <alt>, die Spitze ist <neu>“ (branch-land.ts#notSeen) trifft das
  // Stichwort eines Punkts im Abschnitt, und genau einen: den, der sagt, was jetzt zu tun ist
  test("„passt“ auf einer älteren Spitze: die Verweigerung trifft genau den Punkt „Nobody has seen this tip“", async () => {
    const f = fixture();
    const [made, opened] = await life(f, [post("/api/branches", { repo: f.repo, name: "Alt" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/alt" })]);
    const self = tokenOf(f, Number(opened?.body.slot));
    const path = String(made?.body.path);
    const alt = commitIn(path, "a.txt", "Arbeit");
    expect((await life(f, [post("/api/branches/seen", { repo: f.repo, branch: "branch/alt", head: alt })]))[0]?.status).toBe(200);
    commitIn(path, "b.txt", "mehr");
    const [abgewiesen] = await life(f, [as(self, post("/api/self/branches/land", { subject: "Alt: eins" }))]);
    expect(abgewiesen?.status).toBe(409);
    const fehler = String(abgewiesen?.body.error);
    expect(fehler).toStartWith(`„passt“ gilt ${alt.slice(0, 8)}, die Spitze ist`);
    // die Punkte des Abschnitts mit ihren Stichworten (die Backticks in der Klammer nach dem Titel); „…“ steht für beliebigen Text
    const punkte = (momentOf(abgewiesen)?.text ?? "").split(/\n- /).slice(1).map((p) => p.replace(/\s+/g, " "));
    const trifft = (stichwort: string): boolean => {
      let ab = 0;
      for (const teil of stichwort.split("…").map((t) => t.trim()).filter(Boolean)) { const i = fehler.indexOf(teil, ab); if (i < 0) return false; ab = i + teil.length; }
      return true;
    };
    const getroffen = punkte.filter((p) => [...(/^\*\*[^*]+\*\* \(([^)]*)\)/.exec(p)?.[1] ?? "").matchAll(/`([^`]+)`/g)].some((m) => trifft(m[1]!)));
    expect(getroffen.length).toBe(1);
    expect(getroffen[0]).toStartWith("**Nobody has seen this tip**");
    expect(getroffen[0]).toContain("Tell that seat (`POST /api/self/messages`) which tip waits, and wait.");
  }, LIFE_DEADLINE_MS * 6);

  // N1 (Prüfer Bau 3, zweiter Blick): der Satz zu „umgeschrieben“ nennt einen Wert, den der Sitz wirklich liest. Ein Branch, nach seinem Land
  // auf main zurückgesetzt, folgt dem Moment wörtlich: `tip` des letzten Eintrags in `lands` aus GET /api/self/branch, `git merge -s ours`
  // — und die Verweigerung „[Zitat entfernt]“ ist weg. `sha` (der Commit auf main) hilft nicht, und das sagt der Satz auch.
  test("ein umgeschriebener Branch folgt dem Moment: tip aus lands hineinmergen hebt die 409 auf, sha nicht", async () => {
    const f = fixture();
    const [made, opened] = await life(f, [post("/api/branches", { repo: f.repo, name: "Zurueck" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/zurueck" })]);
    expect(opened?.status).toBe(200);
    const self = tokenOf(f, Number(opened?.body.slot));
    const path = String(made?.body.path);
    const gelandet = commitIn(path, "a.txt", "Arbeit");
    const [eins] = await life(f, [post("/api/branches/land", { repo: f.repo, branch: "branch/zurueck", subject: "Zurueck: eins", unchecked: true })]);
    expect(eins?.status).toBe(200);
    // umgeschrieben wie nach einem Rebase: der Branch steht auf main, das den Squash trägt, und arbeitet weiter
    sh(path, "reset", "-q", "--hard", "main");
    commitIn(path, "b.txt", "weiter");
    const land = as(self, post("/api/self/branches/land", { subject: "Zurueck: zwei" }));
    const [abgewiesen, sicht] = await life(f, [land, as(self, get("/api/self/branch"))]);
    expect(abgewiesen?.status).toBe(409);
    expect(String(abgewiesen?.body.error)).toContain("umgeschrieben");
    const satz = (momentOf(abgewiesen)?.text ?? "").replace(/\s+/g, " ");
    expect(satz).toContain("Read it as `tip` of the last entry in `lands` (`GET /api/self/branch`), not `sha`");
    expect(satz).toContain("`git merge -s ours <tip>`");
    const letzter = (sicht?.body.lands as { sha: string; tip: string }[]).at(-1)!;
    expect(letzter.tip).toBe(gelandet);
    expect(letzter.sha).not.toBe(gelandet);
    // sha steht schon in der Geschichte (main trägt ihn): nichts ändert sich, die 409 bleibt
    sh(path, "merge", "-q", "--no-edit", letzter.sha);
    const [mitSha] = await life(f, [land]);
    expect(String(mitSha?.body.error)).toContain("umgeschrieben");
    // der Tip, wie der Satz sagt: die Verweigerung „umgeschrieben“ ist weg (jetzt fehlt nur das „passt“)
    sh(path, "merge", "-q", "-s", "ours", "--no-edit", letzter.tip);
    const [mitTip] = await life(f, [land]);
    expect(mitTip?.status).toBe(409);
    expect(String(mitTip?.body.error)).not.toContain("umgeschrieben");
    expect(String(mitTip?.body.error)).toContain("passt");
  }, LIFE_DEADLINE_MS * 6);
});

describe("der Schwellen-Hinweis", () => {
  test("ein Sitz über seiner Basis bekommt den Hinweis mit den Zahlen von nachfolge-klug und make durable first", async () => {
    const f = fixture();
    const srv = await serve(f, { FLEET_MIGRATE_PCT: "35", FLEET_TEST_MIGRATE_TICK_MS: "300" });
    try {
      // ein freier Sitz auf Fleets Basis in Fleets Repo (wie server/schwelle-hinweis.test.ts#sitzAufFleetsBasis)
      const cwd = join(ROOT, `.moment-sitz-${process.pid}`);
      mkdirSync(cwd, { recursive: true });
      SITZ_ORDNER.push(cwd);
      expect((await srv.call("/api/slots/1/open", { body: { cwd, label: "moment" } })).status).toBe(200);
      let row: { sessionId: string } | null = null;
      for (let i = 0; i < 100 && !row; i++, await Bun.sleep(100)) {
        const r = ((persisted(f).slots ?? {}) as Record<string, { cwd?: string; sessionId?: string }>)["1"];
        if (r?.cwd === cwd && r.sessionId) row = { sessionId: r.sessionId };
      }
      if (!row) throw new Error("der Sitz hat kein Gespräch");
      const model = "claude-opus-5-5", window = contextWindowFor(model)!;
      const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${row.sessionId}.jsonl`), `${JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
        message: { model, content: [{ type: "text", text: "Schritt fertig." }], usage: { input_tokens: Math.round(window * 0.37),
          cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 1 } } } })}\n`);
      const verlauf = join(f.state, "streams", "s1.history.json");
      let hinweis: string | null = null;
      for (let i = 0; i < 120 && !hinweis; i++, await Bun.sleep(100))
        hinweis = existsSync(verlauf) ? (JSON.parse(readFileSync(verlauf, "utf8")) as { text: string; source?: string }[])
          .find((h) => h.source === "fleet" && h.text.includes("Your context is at"))?.text ?? null : null;
      expect(hinweis).not.toBeNull();
      expect(hinweis).toContain("From the pack nachfolge-klug (In the turn the hint arrives):");
      expect(hinweis).toContain("Be done before 55 minutes");
      expect(hinweis).toContain("Make durable first");
      expect(hinweis).not.toMatch(/\n/);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
});

describe("der Moment für einen Sitz, den ein Sitz öffnete (opened-by-seat)", () => {
  const NOTIZ = "[Fleet, not part of your order: From the pack working-for-a-seat (The first message from the seat that opened you):";
  const SHARPEN = "Run /sharpen3 on this whole message, word for word, show your refined order, then do it.";
  // was in die Pane eines Platzes getippt wurde und `wort` trägt (der Verlauf des Platzes), oder null nach `ms`
  const getippt = async (f: Fixture, slot: number, wort: string, ms = 15_000): Promise<string | null> => {
    const verlauf = join(f.state, "streams", `s${slot}.history.json`);
    for (let t = 0; t < ms; t += 100, await Bun.sleep(100)) {
      const x = existsSync(verlauf) ? (JSON.parse(readFileSync(verlauf, "utf8")) as { text: string }[]).find((h) => h.text.includes(wort))?.text : undefined;
      if (x) return x;
    }
    return null;
  };
  const leitung = async (f: Fixture, srv: Awaited<ReturnType<typeof serve>>, body: Record<string, unknown>): Promise<string> => {
    expect((await srv.call("/api/slots/1/open", { body })).status).toBe(200);
    expect((await srv.call("/api/slots/1/rechte", { body: { grant: ["seat.open"] } })).status).toBe(200);
    return tokenOf(f, 1);
  };

  test("mit Ziel: die Notiz steht vor dem Auftrag, die sharpen3-Zeile bleibt die letzte; ein Sitz der Owner-Tür bekommt sie nicht (D3)", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const srv = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel });
    try {
      const lead = await leitung(f, srv, { cwd: f.repo });
      const auftrag = `Zähle die Zeilen.\n${SHARPEN}`;
      const kind = await srv.call("/api/self/seats/open", { self: lead, body: { cwd: ordner("fuer-dich"), goal: auftrag } });
      expect(kind.status).toBe(200);
      expect((await srv.call("/api/slots/9/open", { body: { cwd: ordner("owner-sitz"), goal: "Zähle die Wörter." } })).status).toBe(200);
      const zumKind = await getippt(f, kind.body.slot as number, "Zähle die Zeilen.");
      expect(zumKind).not.toBeNull();
      const [vorspann, ...rest] = zumKind!.split("\n\n");
      expect(vorspann!.startsWith("[opened by the session in slot 1 through POST /api/self/seats/open")).toBe(true);
      expect(vorspann).toContain(NOTIZ);
      expect(vorspann).toContain("End every report with the line Missing in my start:");
      expect(vorspann).not.toMatch(/\n/);
      // der Auftrag folgt wörtlich, und nichts steht hinter seiner letzten Zeile
      expect(rest.join("\n\n")).toBe(auftrag);
      expect(zumKind!.endsWith(SHARPEN)).toBe(true);
      const zumOwnerSitz = await getippt(f, 9, "Zähle die Wörter.");
      expect(zumOwnerSitz).not.toBeNull();
      expect(zumOwnerSitz).not.toContain("working-for-a-seat");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("ohne Ziel: die erste Postfach-Nachricht der Öffnerin bringt die Notiz vorn (D2)", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const srv = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel, FLEET_POSTFACH_MS: "300" });
    try {
      const lead = await leitung(f, srv, { cwd: f.repo });
      const kind = await srv.call("/api/self/seats/open", { self: lead, body: { cwd: ordner("ohne-ziel") } });
      expect(kind.status).toBe(200);
      const slot = kind.body.slot as number;
      // die Pane steht, bevor die Nachricht kommt (wie eine Leitung, die erst nach dem Start schreibt)
      for (let i = 0; i < 100 && !((persisted(f).slots ?? {}) as Record<string, { sessionId?: string }>)[String(slot)]?.sessionId; i++) await Bun.sleep(100);
      const m = await srv.call("/api/self/messages", { self: lead, body: { to: { kind: "session", slot }, payload: { kind: "text", text: "Dein Auftrag: zähle die Dateien." },
        idempotencyKey: `moment-${process.pid}` } });
      expect(m.status).toBeLessThan(300);
      const zumKind = await getippt(f, slot, "zähle die Dateien.");
      expect(zumKind).not.toBeNull();
      expect(zumKind).toContain(NOTIZ);
      expect(zumKind!.indexOf(NOTIZ)).toBeLessThan(zumKind!.indexOf("[fleet message]"));
      expect(zumKind!.trimEnd().endsWith("Dein Auftrag: zähle die Dateien.")).toBe(true);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // die Pane sitzt (wie eine Leitung, die erst nach dem Start schreibt), dann eine Nachricht der Session `von` an `slot`, wie sie getippt wurde
  const sitzt = async (f: Fixture, slot: number): Promise<void> => {
    for (let i = 0; i < 100 && !((persisted(f).slots ?? {}) as Record<string, { sessionId?: string }>)[String(slot)]?.sessionId; i++) await Bun.sleep(100);
  };
  const schreibe = async (f: Fixture, srv: Awaited<ReturnType<typeof serve>>, von: string, slot: number, text: string): Promise<string | null> => {
    const m = await srv.call("/api/self/messages", { self: von, body: { to: { kind: "session", slot }, payload: { kind: "text", text },
      idempotencyKey: `moment-${process.pid}-${text}` } });
    expect(m.status).toBeLessThan(300);
    return getippt(f, slot, text);
  };

  test("ohne Ziel auf einer Pane, deren Annahme niemand sieht: die Notiz kommt einmal, die zweite Nachricht der Öffnerin kommt ohne sie (D11)", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const srv = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel, FLEET_POSTFACH_MS: "300" });
    try {
      const lead = await leitung(f, srv, { cwd: f.repo });
      const kind = await srv.call("/api/self/seats/open", { self: lead, body: { cwd: ordner("einmal") } });
      expect(kind.status).toBe(200);
      const slot = kind.body.slot as number;
      await sitzt(f, slot);
      // das Ersatz-claude zeichnet keine Eingabezeile: die Annahme ist „unobservable“ wie bei pi, Codex und einem Container, nichts wird gelesen
      const erste = await schreibe(f, srv, lead, slot, "Erstens: zähle die Dateien.");
      expect(erste).toContain(NOTIZ);
      const zweite = await schreibe(f, srv, lead, slot, "Zweitens: zähle die Ordner.");
      expect(zweite).not.toBeNull();
      expect(zweite).not.toContain("working-for-a-seat");
      const ungelesen = (persisted(f).messages as { entries: { payload: { text?: string }; readBy: unknown }[] }).entries
        .filter((m) => m.payload.text?.startsWith("Erstens") && m.readBy === null).length;
      expect(ungelesen).toBe(1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("ohne Ziel, und die Öffnerin übergibt, bevor sie schreibt: die erste Nachricht ihrer Nachfolgerin bringt die Notiz (D2)", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const srv = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel, FLEET_POSTFACH_MS: "300", FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" });
    try {
      const lead = await leitung(f, srv, { cwd: f.repo });
      expect((await srv.call("/api/slots/1/rechte", { body: { grant: ["seat.open", "text.handover"] } })).status).toBe(200);
      const kind = await srv.call("/api/self/seats/open", { self: lead, body: { cwd: ordner("nach-der-nachfolge") } });
      expect(kind.status).toBe(200);
      const slot = kind.body.slot as number;
      await sitzt(f, slot);
      const vorher = (persisted(f).slots as Record<string, { openedAt: number }>)["1"]!.openedAt;
      expect((await srv.call("/api/self/succeed", { self: lead, body: {} })).status).toBeLessThan(300);
      for (let i = 0; i < 100 && (persisted(f).slots as Record<string, { openedAt: number }>)["1"]?.openedAt === vorher; i++) await Bun.sleep(100);
      const erbin = tokenOf(f, 1);
      expect(erbin).not.toBe(lead);
      const zumKind = await schreibe(f, srv, erbin, slot, "Von der Nachfolgerin: zähle die Zeilen.");
      expect(zumKind).toContain(NOTIZ);
      expect(zumKind!.indexOf(NOTIZ)).toBeLessThan(zumKind!.indexOf("[fleet message]"));
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 6);

  test("eine Position aus einem Setup ohne goal: ihr Ziel aus der Datei kommt mit der Notiz davor (D1)", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    const srv = await serve(f, { FLEET_SELF_SEAT_ROOT: wurzel });
    try {
      // das Setup entsteht hier: eine Leitung und eine Position „finder“ ohne eigenes Ziel in der Datei, sonst nichts (der Finder läuft auf dem Ersatz-claude)
      const ohneRechte = { rechte: { stufe: "bauen", an: [], aus: [] }, permissionMode: null };
      const datei = mitSetupHash({
        format: "fleet-setup/1", name: "Zwei Positionen: lead und finder", derivedFrom: null, derivedFromLine: [],
        seats: [
          { id: "lead", name: "Lead", who: { harness: null, model: "claude-opus-5-5", effort: "high" },
            start: { purpose: { titel: "Purpose", text: "You lead this task and open the finder." }, folder: { text: null, personal: true, hint: "lead" } },
            reads: [], may: ohneRechte, worksWith: {}, notebook: null },
          { id: "finder", name: "Finder", who: { harness: null, model: "claude-haiku-5-5", effort: "low" },
            start: { goal: "Goal: list at most three defects, most severe first.", folder: { text: null, personal: true, hint: "finder" } },
            reads: [], may: ohneRechte, worksWith: { reportsTo: "lead" }, notebook: null },
        ],
        edges: [{ from: "finder", to: "lead", kind: "reports-to" }], packs: [], concepts: [], roles: [],
      } as never);
      const imp = await srv.call("/api/setups/import", { body: { datei, schreiben: true } });
      expect(imp.status).toBeLessThan(300);
      const konst = (imp.body.konstellation as { id: string }).id;
      const lead = await leitung(f, srv, { sitz: `${konst}/lead`, cwd: ordner("lead") });
      const finder = await srv.call("/api/self/seats/open", { self: lead, body: { sitz: "finder", cwd: ordner("finder") } });
      expect(finder.status).toBe(200);
      const zumFinder = await getippt(f, finder.body.slot as number, "you are the seat „finder“");
      expect(zumFinder).not.toBeNull();
      expect(zumFinder).toContain(NOTIZ);
      expect(zumFinder!.indexOf(NOTIZ)).toBeLessThan(zumFinder!.indexOf("[Fleet: you are the seat „finder“"));
      expect(zumFinder!.split("\n\n")[0]).not.toMatch(/\n/);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
});
