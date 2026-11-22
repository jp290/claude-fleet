// DIE TÜR DER NACHFOLGERIN (Auftrag K8/K11 Punkt 3+5) — zweistündig geprüft:
//  · der reine Kern (server/nachfolge-tuer.ts): letzte zwei große TEXT-Antworten, ungekürzt; die
//    Datengrenze je (Vorgängerin, Nachfolgerin)-Paar; der Satz der Abweisung, der beide nennt.
//  · die Route an der Instanz (branchTestkit, FLEET_CMD mit Ersatz-pi und Ersatz-claude, kein Owner-Schlüssel):
//    pi→pi beantwortet, Claude→GLM mit einem Satz abgewiesen, GLM→Claude beantwortet, eine Linie ohne
//    Vorgängerin findet nichts — und findet nie die Linie eines anderen Sitzes.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, commitIn, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { letzteAntworten, vorgaengerinAbgelehnt, vorgaengerinEntscheid, VORGAENGERIN_MIN_CHARS } from "./nachfolge-tuer";
import { SUCCESSION_PREDECESSOR_HINT, SUCCESSION_SHELL_JOBS, SUCCESSION_TAKEOVER } from "./succession";
import type { TEntry } from "./conversation-read";

// --- DER REINE KERN ---------------------------------------------------------

let n = 0;
const antwort = (text: string, ts = "2026-11-05T10:00:00Z"): TEntry => ({ n: ++n, role: "assistant", ts, blocks: [{ t: "text", text }] });
const user = (text: string): TEntry => ({ n: ++n, role: "user", ts: "2026-11-05T10:00:00Z", blocks: [{ t: "text", text }] });
const denk = (text: string): TEntry => ({ n: ++n, role: "assistant", ts: "2026-11-05T10:00:00Z", blocks: [{ t: "thinking", text }] });
const werkzeug = (text: string): TEntry => ({ n: ++n, role: "assistant", ts: "2026-11-05T10:00:00Z", blocks: [{ t: "tool", name: "bash", text }] });

describe("die letzten zwei großen Antworten (Punkt 3, ungekürzt)", () => {
  test("genau die letzten zwei großen TEXT-Antworten, in Gesprächsordnung; kleine, Denken und Werkzeuge zählen nicht", () => {
    const gross1 = "G".repeat(VORGAENGERIN_MIN_CHARS + 1);
    const gross2 = `${"H".repeat(1800)} Ende`;
    const entries = [
      antwort(gross1),                                        // groß, älter
      denk("Zwischenturn-Text als Denken gelegt — kommt nicht als Antwort"), // Denken bleibt draußen
      antwort("kurz"),                                        // unter der Schwelle
      werkzeug('{"cmd":"ls"}'),                               // Werkzeug bleibt draußen
      user("Die Frage der Person zählt nicht als Antwort"),   // Eingang, keine Antwort
      antwort(gross2),                                        // groß, die letzte
      antwort("winzig"),                                      // die letzte kleine verschiebt nichts
    ];
    const got = letzteAntworten(entries);
    expect(got).toHaveLength(2);
    expect(got[0]!.text).toBe(gross1);
    expect(got[1]!.text).toBe(gross2);
    expect(got[1]!.text).toContain("Ende");
    expect(got.every((a) => !a.text.includes("Denken"))).toBe(true);
    expect(got.every((a) => !a.text.includes("ls"))).toBe(true);
  });
  test("ungekürzt: ein Text über 1500 Zeichen bleibt ganz — der Schnitt des Knopfs gilt hier nicht", () => {
    const lang = `${"x".repeat(1500)}|${"y".repeat(600)}`;
    const got = letzteAntworten([antwort(lang)]);
    expect(got).toHaveLength(1);
    expect(got[0]!.text).toBe(lang);
    expect(got[0]!.chars).toBe(lang.length);
    expect(got[0]!.text).not.toContain("gekürzt");
  });
});

describe("die Datengrenze der Tür (Punkt 5, istAnthropic)", () => {
  const succ = (harness: string | null, model: string | null) => ({ successor: { harness, model }, predecessor: { harness: null, model: null } });
  test("Claude → GLM weist ab; GLM → Claude und pi → pi antworten", () => {
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: { harness: null, model: null } }).status).toBe(409);
    expect(vorgaengerinEntscheid({ successor: { harness: null, model: null }, predecessor: { harness: "pi", model: "glm-5.3" } }).status).toBe(200);
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "deepseek-v4" }, predecessor: { harness: "pi", model: "glm-5.3" } }).status).toBe(200);
  });
  test("eine Vorgängerin, die die Tür nicht benennen kann, zählt als Anthropic: der Text bleibt daheim", () => {
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: null }).status).toBe(409);
    // die SENDERSEITE (Prüfung Runde 1, D2) kehrt die Vorsicht um: eine benannte Vorgängerin mit unbekanntem
    // Harness zählt als Anthropic — im Zweifel bleibt das Gespräch daheim — und der Empfänger-Test bleibt streng
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: { harness: "unbekannt", model: null } }).status).toBe(409);
    // eine Anthropic-Nachfolgerin liest immer, auch bei unbenannter Vorgängerin
    expect(vorgaengerinEntscheid({ successor: { harness: "claude", model: null }, predecessor: null }).status).toBe(200);
  });
  test("die SENDERSEITE judged nach dem Harness, nicht nach dem Modell-String (D2, die Live-Eingaben der Prüfung)", () => {
    // ein Claude-Slot mit einem Namen, den das Register nie gehört hat, bleibt Anthropic: seine Unterhaltung geht an kein GLM
    for (const model of ["opus[1m]", "default", "Claude-Haiku-5-5", " claude-haiku-5-5 ", "claude-haiku-5-5-20261001", "us.anthropic.claude-haiku-5-5"])
      expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: { harness: null, model } }).status).toBe(409);
    // nur ein bekannt-anderer-Anbieter-Harness lässt sein Gespräch weiterreichen
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: { harness: "pi", model: "opus[1m]" } }).status).toBe(200);
  });
  test("der Satz der Abweisung nennt beide in der Form von persoenlichAbgelehnt — ein Satz", () => {
    const satz = vorgaengerinAbgelehnt({ harness: null, model: null }, { harness: "pi", model: "glm-5.3" });
    expect(satz).toBe("personal conversation of claude/default is not delivered to a seat outside Anthropic and Google: pi/glm-5.3");
    expect(satz.split(". ").length).toBe(1);
    const unbenannt = vorgaengerinAbgelehnt(null, { harness: "pi", model: null });
    expect(unbenannt).toContain("an unnamed predecessor (counted daheim)");
    expect(unbenannt).toContain(": pi/default");
  });
  test("FIX-AUFTRAG 1 — Google auf der Daheim-Seite: agy-Gespräche reisen nicht zu pi-zai, pi-deepseek oder codex, aber zu Claude und untereinander", () => {
    for (const fremd of ["pi-zai", "pi-deepseek", "codex", "pi"] as const) {
      const model = fremd === "pi-zai" ? "glm-5.3" : fremd === "pi-deepseek" ? "deepseek-v4-pro" : fremd === "codex" ? "gpt-6.1-sol" : "glm-5.3";
      expect(vorgaengerinEntscheid({ successor: { harness: fremd, model }, predecessor: { harness: "agy", model: "gemini-4-neon-xhigh" } }).status).toBe(409);
    }
    expect(vorgaengerinEntscheid({ successor: { harness: "claude", model: null }, predecessor: { harness: "agy", model: "gemini-4-neon-xhigh" } }).status).toBe(200);
    expect(vorgaengerinEntscheid({ successor: { harness: "agy", model: "gemini-4-neon-high" }, predecessor: { harness: "claude", model: null } }).status).toBe(200);
    expect(vorgaengerinEntscheid({ successor: { harness: "agy", model: "gemini-4-neon-high" }, predecessor: { harness: "agy", model: null } }).status).toBe(200);
    // und die alte Regel bleibt, je Paar: Claude → GLM weist ab, GLM → Claude und pi → pi antworten
    expect(vorgaengerinEntscheid({ successor: { harness: "agy", model: "gemini-4-neon-high" }, predecessor: { harness: "pi", model: "glm-5.3" } }).status).toBe(200);
    expect(vorgaengerinEntscheid({ successor: { harness: "pi", model: "glm-5.3" }, predecessor: { harness: "agy", model: null } }).status).toBe(409);
  });
});

// --- DIE ROUTE AN DER INSTANZ ------------------------------------------------

const { BIN, KIT_HOME, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const kurz = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };

// Ersatz-pi, wie server/datengrenze-nachfolge.test.ts: die Pane startet nie einen echten Agenten
symlinkSync("/bin/bash", join(BIN, "pi-bash"));
writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });

// Ein pi-Gespräch als Fixture (Format: server/conversation-read.ts#readPiSession, gemessen
// docs/messungen/2026-09-19-codex-pi-composer-anbindung.md §8) — KEINE echten Transkripte.
function piTranscript(repo: string, sessionId: string, gross1: string, gross2: string): string {
  const real = realpathSync(repo);
  const slug = `--${real.replace(/^\/+/, "").replaceAll("/", "-")}--`;
  const dir = join(KIT_HOME, ".config/claude-fleet/pi-agent/sessions", slug);
  mkdirSync(dir, { recursive: true });
  const zeile = (id: string, parent: string | null, role: string, content: unknown): string =>
    JSON.stringify({ type: "message", id, parentId: parent, timestamp: "2026-11-05T10:00:00Z", message: { role, content } });
  const zeilen = [
    JSON.stringify({ type: "session", id: sessionId, cwd: real }),
    zeile("m1", null, "user", [{ type: "text", text: "Wie steht der Audit?" }]),
    zeile("m2", "m1", "assistant", [{ type: "text", text: gross1 }]),
    zeile("m3", "m2", "assistant", [{ type: "thinking", thinking: "Mid-turn text stored as thinking — reached the person never." }]),
    zeile("m4", "m3", "user", [{ type: "text", text: "Danke. Und die Welle?" }]),
    zeile("m5", "m4", "assistant", [{ type: "text", text: gross2 }]),
    zeile("m6", "m5", "assistant", [{ type: "text", text: "kurz" }]),
  ];
  const file = join(dir, `2026-11-05T10-00-00_${sessionId}.jsonl`);
  writeFileSync(file, `${zeilen.join("\n")}\n`);
  return file;
}

const gross1 = `Erster großer Befund: ${"a".repeat(VORGAENGERIN_MIN_CHARS)} — mehr als die Schwelle, aber unter dem Knopf-Schnitt.`;
const gross2 = `Zweiter großer Befund: ${"b".repeat(1500)}|${"c".repeat(600)} — über den 1500-Zeichen-Schnitt des Knopfs hinaus.`;

// Eine Übergabe und die Sprache des neuen Briefs. Der Harness-Wechsel geht über die Owner-Tür (POST
// /api/slots/1/succeed, successorSpawnOf): die Selbst-Tür übernimmt Harness und Modell wörtlich (server.ts
// handleSelfSucceed: „[Zitat entfernt]“) — die pi→pi-Übergabe unten geht über die Selbst-Tür.
async function oeffneUndUebergibe(f: ReturnType<typeof fixture>, von: Record<string, unknown>, zu: Record<string, unknown>, mitOwner = false) {
  const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, ...von })]);
  expect(opened?.status).toBe(200);
  const vorgaengerinToken = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  const als = (step: ReturnType<typeof post> | ReturnType<typeof get>) => ({ ...step, token: null, self: vorgaengerinToken });
  const uebergabe = mitOwner ? post("/api/slots/1/succeed", zu) : als(post("/api/self/succeed", zu));
  const [nachfolge, hist] = await life(f, [uebergabe, get("/api/slots/1/history")], kurz);
  if (mitOwner) {
    // DER HARNESS-WECHSEL ÜBER DIE OWNER-TÜR kann in dieser Fixture den Gründungs-Brief als Nachfolge-Schuld zurückhalten
    // (delivery held (not-alive): die Alive-Probe verpasst den Ersatz-pi in der frischen Pane). Fleet nennt das Verhalten
    // selbst: die Nachfolgerin STEHT, Linien-Record und Token sind geschrieben (vor der Zustellung), der Brief liegt als
    // Schuld. Die Tür-Fälle hier hängen nicht an dem Brief — der Brief-Test fährt über die Selbst-Tür, die zustellt.
    const debt = (nachfolge?.body as { debt?: string } | undefined)?.debt;
    expect(nachfolge?.status === 200 || (nachfolge?.status === 500 && !!debt)).toBe(true);
  } else {
    expect(nachfolge?.status).toBeLessThan(300);
  }
  const brief = ((hist?.body.history as { text: string }[] | undefined) ?? []).at(-1)?.text ?? "";
  // der Selbst-Token der NACHFOLGERIN (nach dem Wechsel neu geschrieben) — die Tür braucht nur ihn, keinen Owner-Schlüssel
  const nachfolgerinToken = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  return { als: (step: ReturnType<typeof get>) => ({ ...step, token: null, self: nachfolgerinToken }), brief };
}

test("pi → pi: die Nachfolgerin liest die letzten zwei großen Antworten ungekürzt, nur mit ihrem Selbst-Token", async () => {
  const f = fixture();
  const { als, brief } = await oeffneUndUebergibe(f, { harness: "pi" }, {});
  expect(brief).toContain(SUCCESSION_TAKEOVER); // K8 am Brief, gleich mit
  expect(brief).toContain(SUCCESSION_SHELL_JOBS);
  // die Sitzung der Vorgängerin aus dem Linien-Record der Nachfolgerin (denselben die Route liest)
  const [selbst] = await life(f, [als(get("/api/self"))], kurz);
  const record = (selbst?.body as { lineage?: { record?: { from?: { sessionId?: string; cwd?: string } } } })?.lineage?.record;
  expect(record?.from?.sessionId).toBeTruthy();
  piTranscript(f.repo, record!.from!.sessionId!, gross1, gross2);
  const [tuer] = await life(f, [als(get("/api/self/vorgaengerin"))], kurz);
  expect(tuer?.status).toBe(200);
  const body = tuer?.body as { answers: { ts: string; chars: number; text: string }[]; source: string | null; reason: string | null; predecessor: Record<string, unknown> };
  expect(body.reason).toBeNull();
  expect(body.answers).toHaveLength(2);
  expect(body.answers[0]!.text).toBe(gross1);
  expect(body.answers[1]!.text).toBe(gross2); // ungekürzt: 2100+ Zeichen, nicht der 1500-Schnitt des Knopfs
  expect(body.answers[1]!.chars).toBe(gross2.length);
  expect(body.answers.some((a) => a.text.includes("Mid-turn"))).toBe(false);
  expect(body.answers.some((a) => a.text === "kurz")).toBe(false);
  expect(body.predecessor).toMatchObject({ sessionId: record!.from!.sessionId });
}, LIFE_DEADLINE_MS * 4);

test("Claude → GLM: die Tür verweigert mit einem Satz, der beide nennt (Fixture mit Ersatz-pi)", async () => {
  const f = fixture();
  const { als } = await oeffneUndUebergibe(f, {}, { harness: "pi", model: "glm-5.3", effort: null }, true);
  const [tuer] = await life(f, [als(get("/api/self/vorgaengerin"))], kurz);
  expect(tuer?.status).toBe(409);
  const satz = vorgaengerinAbgelehnt({ harness: null, model: null }, { harness: "pi", model: "glm-5.3" });
  expect(tuer?.body.error).toBe(satz);
  expect(tuer?.body.error).toContain("claude/default");
  expect(tuer?.body.error).toContain("pi/glm-5.3");
}, LIFE_DEADLINE_MS * 4);

test("GLM → Claude: die Nachfolgerin ist Anthropic und liest das Gespräch der GLM-Vorgängerin", async () => {
  const f = fixture();
  const { als } = await oeffneUndUebergibe(f, { harness: "pi", model: "glm-5.3" }, { harness: "claude", model: null, effort: null }, true);
  const [selbst] = await life(f, [als(get("/api/self"))], kurz);
  const record = (selbst?.body as { lineage?: { record?: { from?: { sessionId?: string } } } })?.lineage?.record;
  expect(record?.from?.sessionId).toBeTruthy();
  piTranscript(f.repo, record!.from!.sessionId!, gross1, gross2);
  const [tuer] = await life(f, [als(get("/api/self/vorgaengerin"))], kurz);
  expect(tuer?.status).toBe(200);
  const body = tuer?.body as { answers: { text: string }[] };
  expect(body.answers).toHaveLength(2);
  expect(body.answers[1]!.text).toBe(gross2);
}, LIFE_DEADLINE_MS * 4);

// DIE ZEIT DER ÜBERGABE (Prüfung Runde 2, D6): die Owner-Tür übergibt später als die stehende Übergabe geschrieben wurde,
// und Antworten dazwischen sind jünger als sie. Die Tür nennt neben dem ts jeder Antwort die Zeit, zu der die Übergabe
// GESCHRIEBEN wurde, im selben Format — nicht die der Nachfolge; der Linien-Record trägt sie als writtenAt.
test("owner door: the predecessor door names when the standing handover was written, not when the succession ran", async () => {
  const f = fixture();
  const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi" })]);
  expect(opened?.status).toBe(200);
  const vorgaengerinToken = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  const [stehend] = await life(f, [{ ...post("/api/self/handover", { intent: "Next: land the fix." }), token: null, self: vorgaengerinToken }], kurz);
  expect(stehend?.status).toBe(200);
  const geschrieben = (stehend?.body as { standingHandover: { at: number } }).standingHandover.at;
  await Bun.sleep(1200);
  const [nachfolge] = await life(f, [post("/api/slots/1/succeed", {})], kurz);
  expect(nachfolge?.status === 200 || (nachfolge?.status === 500 && !!(nachfolge?.body as { debt?: string }).debt)).toBe(true);
  const nachfolgerinToken = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  const als = (step: ReturnType<typeof get>) => ({ ...step, token: null, self: nachfolgerinToken });
  const [selbst, tuer] = await life(f, [als(get("/api/self")), als(get("/api/self/vorgaengerin"))], kurz);
  const record = (selbst?.body as { lineage?: { record?: { at: number; writtenAt?: number; intent: string | null } } })?.lineage?.record;
  expect(record?.intent).toBe("Next: land the fix.");
  expect(record!.at - geschrieben).toBeGreaterThan(1000);   // the succession is the younger time...
  expect(record?.writtenAt).toBe(geschrieben);               // ...and the record keeps the older one, the handover's own
  expect(tuer?.status).toBe(200);
  expect((tuer?.body as { predecessor: { handoverWrittenAt: string | null } }).predecessor.handoverWrittenAt)
    .toBe(new Date(geschrieben).toISOString());
  // what the hint tells the successor to compare is exactly this field
  expect(SUCCESSION_PREDECESSOR_HINT).toContain("predecessor.handoverWrittenAt");
}, LIFE_DEADLINE_MS * 5);

// ...und die Selbst-Tür ohne eigenen Kanal im Body trägt die stehende Übergabe weiter — mit IHRER Zeit, nicht der des Aufrufs.
test("self door: a succession that carries the standing handover keeps its write time as writtenAt", async () => {
  const f = fixture();
  const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi" })]);
  expect(opened?.status).toBe(200);
  const token = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  const als = (step: ReturnType<typeof post> | ReturnType<typeof get>, t: string) => ({ ...step, token: null, self: t });
  const [stehend] = await life(f, [als(post("/api/self/handover", { intent: "Next: land the fix." }), token)], kurz);
  const geschrieben = (stehend?.body as { standingHandover: { at: number } }).standingHandover.at;
  await Bun.sleep(1200);
  const [nachfolge] = await life(f, [als(post("/api/self/succeed", {}), token)], kurz);
  expect(nachfolge?.status).toBeLessThan(300);
  const heir = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
  const [selbst, tuer] = await life(f, [als(get("/api/self"), heir), als(get("/api/self/vorgaengerin"), heir)], kurz);
  const record = (selbst?.body as { lineage?: { record?: { at: number; writtenAt?: number; intent: string | null } } })?.lineage?.record;
  expect(record?.intent).toBe("Next: land the fix.");
  expect(record!.at - geschrieben).toBeGreaterThan(1000);
  expect(record?.writtenAt).toBe(geschrieben);
  expect((tuer?.body as { predecessor: { handoverWrittenAt: string | null } }).predecessor.handoverWrittenAt).toBe(new Date(geschrieben).toISOString());
}, LIFE_DEADLINE_MS * 5);

// DER ANHANG DER OWNER-TÜR SPRICHT WIE SEIN BRIEF (Prüfung Runde 2): hinter dem englischen generischen Brief englisch,
// hinter dem deutschen der Orchestratorin deutsch (server.ts#succeedGeneric reicht die Sprache an den Anhang).
test("owner door: the appendix is English behind the generic brief and German behind the Orchestratorin brief", async () => {
  const briefOf = async (label: string | null): Promise<string> => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi" }),
      ...(label ? [post("/api/slots/1/rename", { label })] : [])]);
    expect(opened?.status).toBe(200);
    const token = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]!.selfToken!;
    const [stehend] = await life(f, [{ ...post("/api/self/handover", { intent: "Next: land the fix." }), token: null, self: token }], kurz);
    expect(stehend?.status).toBe(200);
    const [, hist] = await life(f, [post("/api/slots/1/succeed", {}), get("/api/slots/1/history")], kurz);
    return ((hist?.body.history as { text: string }[] | undefined) ?? []).at(-1)?.text ?? "";
  };
  const generic = await briefOf(null);
  expect(generic).toContain("[fleet succession] Your predecessor ended on this slot");
  expect(generic).toContain("--- STARTED BY THE OWNER: your predecessor got no further turn");
  expect(generic).toContain("Standing handover: `intent` in the line record, written ");
  expect(generic).not.toContain("VOM OWNER AUSGELÖST");
  const orchestrator = await briefOf("🎛 Orchestrator");
  expect(orchestrator).toContain("[fleet Orchestrator succession]");
  expect(orchestrator).toContain("--- VOM OWNER AUSGELÖST: die Vorgängerin bekam keinen Turn mehr");
  expect(orchestrator).toContain("Stehende Übergabe: `intent` im Linien-Record, geschrieben ");
  expect(orchestrator).not.toContain("STARTED BY THE OWNER");
}, LIFE_DEADLINE_MS * 8);

test("ohne Vorgängerin auf der eigenen Linie findet die Tür nichts — und nie die Linie eines anderen Sitzes", async () => {
  const f = fixture();
  const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi" }), post("/api/slots/2/open", { cwd: f.repo, harness: "pi" })]);
  expect(opened?.status).toBe(200);
  const token = (persisted(f).slots as Record<string, { selfToken?: string }>)["2"]!.selfToken!;
  const [tuer] = await life(f, [{ ...get("/api/self/vorgaengerin"), token: null, self: token }], kurz);
  expect(tuer?.status).toBe(404);
  expect((tuer?.body as { error: string }).error).toContain("no predecessor on this line");
}, LIFE_DEADLINE_MS * 4);

test("der Brief der Nachfolgerin trägt Satz, Hinweis und Shell-Satz hinter den Schritten, auch mit eigenem .fleet/init.md (K8 am Brief)", async () => {
  const f = fixture();
  mkdirSync(join(f.repo, ".fleet"), { recursive: true });
  commitIn(f.repo, ".fleet/init.md", "Erst das Handbuch des Repos lesen.\nDann auf git gründen.");
  const { brief } = await oeffneUndUebergibe(f, { harness: "pi" }, {});
  // die Schritte des Repos gelten unverändert; der Übernahme-Satz und der Hinweis stehen dahinter, der Shell-Satz in den Übergabe-Zeilen
  expect(brief).toContain("Erst das Handbuch des Repos lesen.");
  expect(brief.indexOf(`Erst das Handbuch des Repos lesen.\nDann auf git gründen.\n\n${SUCCESSION_TAKEOVER}\n${SUCCESSION_PREDECESSOR_HINT}`)).toBeGreaterThanOrEqual(0);
  expect(brief).toContain(SUCCESSION_SHELL_JOBS);
  expect(brief).not.toContain("1. Read GET $FLEET_SELF_URL/api/self");
  expect(brief).not.toContain("1. Lies GET $FLEET_SELF_URL/api/self");
}, LIFE_DEADLINE_MS * 4);
