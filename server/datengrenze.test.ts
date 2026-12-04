// DIE DATENGRENZE AM TEXT (server/datengrenze.ts; Owner 29.10.: [Zitat entfernt] — keine Sperre zwischen
// Sitz-Paaren, sondern eine Grenze am Text). Ein als persönlich markierter Text geht an keiner Tür an einen Sitz, der nicht
// Anthropic ist: nicht als Nachricht, nicht im Start, nicht als Pack. Unmarkiertes fließt wie vorher. Die Türen sind die echten
// (ein Server je `life`, branches-testkit), die Packs liegen als Dateien im Zustandsordner, wie die Tür sie schreibt.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import type { Sitz } from "../src/sitz";
import { sitzZumTeilen } from "../src/sitz";
import { fernpostAbgelehnt, istAnthropic, istDaheim, istGoogle, traegtPersoenliches, nachfolgeGespraechDaheim, persoenlichAbgelehnt, persoenlicheAusleiheFehlt, platzDerPersonWeitergabeFehlt, traegtPlatzDerPerson, vorgaengerinDaheim, weggelassenZeile, wissenFuerSitz } from "./datengrenze";
import { sitzWissen } from "./sitz-reise";
import { seatSkillFiles, type SeatKnowledge } from "./sitz-wissen";
import { schreibEigenenPack } from "./eigene-packs";
import { hashText, steineFuerAgentWahl } from "./setup-datei";
import { tempOrdner } from "./temp-ordner";

const tempDir = tempOrdner();

const { TMP, BIN, fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// die Ersatz-Agenten schreiben ihre Zeile (Ordner, dann jedes Argument mit NUL dahinter) je Slot in eine Datei und warten
for (const agent of ["claude", "pi", "agy"])
  writeFileSync(join(BIN, agent), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\npwd > "$f.tmp"\n`
    + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });

// ON THE MAC A pi SEAT OPENS NO CHILD (server/kind-weite.ts#spawnNieWeiter, since 20.11.): pi runs there without Fleet's fence,
// and only the person's own door starts one. So the pi opener's half of an inheritance test has one true answer here, the
// refusal, and nothing opened can carry the opener's personal pack; off the Mac the child opens and its start is read.
const MAC = process.platform === "darwin";
const piKindAmMac = (k: Answer | undefined): void => {
  if (!MAC) { expect([k?.status, k?.body.error]).toEqual([200, undefined]); return; }
  expect([k?.status, k?.body.slot]).toEqual([409, undefined]);
  expect(String(k?.body.error)).toContain("on this Mac only the person's own door starts it");
};
// was der Sitz wirklich liest: der angehängte Systemprompt, inline (Claude Code) oder in der Datei, die die Zeile nennt
const startOf = async (slot: number): Promise<string> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  const [, ...rest] = readFileSync(file, "utf8").split("\n");
  const args = rest.join("\n").split("\0");
  const inline = args.indexOf("--append-system-prompt"), datei = args.indexOf("--append-system-prompt-file");
  const gelesen = (flag: number): string => {
    const wert = args[flag + 1] ?? "";
    return wert.startsWith("/") && existsSync(wert) ? readFileSync(wert, "utf8") : wert;
  };
  return [inline >= 0 ? gelesen(inline) : "", datei >= 0 ? gelesen(datei) : ""].filter(Boolean).join("\n\n");
};
// ...und die Skills, die er dazu liest: jede Datei unter den Ordnern seiner --add-dir, je mit ihrem Pfad (ein Skill zählt als getragen)
const skillsOf = async (slot: number): Promise<string> => {
  await startOf(slot);
  const args = readFileSync(join(ARGV, `slot-${slot}`), "utf8").split("\n").slice(1).join("\n").split("\0");
  const out: string[] = [];
  const walk = (d: string): void => { for (const n of readdirSync(d, { withFileTypes: true })) n.isDirectory() ? walk(join(d, n.name)) : out.push(`${join(d, n.name)}\n${readFileSync(join(d, n.name), "utf8")}`); };
  args.forEach((a, i) => { if (a === "--add-dir" && args[i + 1] && existsSync(args[i + 1]!)) walk(args[i + 1]!); });
  return out.join("\n");
};
const seat = (f: Fixture, slot: number): { openedAt: number; selfToken: string } => {
  const s = (persisted(f).slots as Record<string, { openedAt: number; selfToken: string }> | undefined)?.[String(slot)];
  if (!s?.selfToken) throw new Error(`Slot ${slot} ist in fleet.json nicht besetzt`);
  return s;
};
const as = (f: Fixture, slot: number, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self: seat(f, slot).selfToken });
const schreib = (f: Fixture, from: number, to: number, key: string, text: string, personal?: unknown) => as(f, from,
  post("/api/self/messages", { to: { kind: "session", slot: to }, payload: { kind: "text", text }, idempotencyKey: key,
    ...(personal === undefined ? {} : { personal }) }));
// die Sätze der Orchestratorin an die Enden einer Kante („You can write to slot …“) sind nicht, was die Probe sendet
const texte = (a: Answer | undefined): string[] =>
  ((a?.body.entries as { payload: { text: string } }[] | undefined) ?? []).map((m) => m.payload.text)
    .filter((text) => !text.startsWith("You can write to slot"));

describe("welcher Sitz Anthropic ist", () => {
  test("Claude mit Claude-Modell oder Voreinstellung ja; jedes andere Modell, jeder andere Harness und jedes Unbekannte nein", () => {
    expect(istAnthropic(null, null)).toBe(true);
    expect(istAnthropic("claude", "claude-opus-5-5[1m]")).toBe(true);
    expect(istAnthropic(null, "sonnet")).toBe(true);
    expect(istAnthropic("pi-zai", "glm-5.3")).toBe(false);
    expect(istAnthropic("pi-deepseek", null)).toBe(false);
    expect(istAnthropic("pi", "claude-opus-5-5")).toBe(false);
    expect(istAnthropic("codex", "gpt-6.1-sol")).toBe(false);
    expect(istAnthropic("claude", "glm-5.3")).toBe(false);
    expect(istAnthropic("ein-neuer-harness", null)).toBe(false);
    // die Ablehnung und die Fassungszeile nennen Stein, Marke und Modell
    expect(persoenlichAbgelehnt("pack x", "pi-zai", "glm-5.3")).toBe("personal pack x is not delivered to a seat that may not carry personal text (only Anthropic models, and Google's on the Mac): pi-zai/glm-5.3");
    expect(weggelassenZeile("pack x", "pi-zai", "glm-5.3")).toBe("− pack x: personal, not delivered to pi-zai/glm-5.3");
  });
});

// DER EMPFÄNGER PERSÖNLICHEN TEXTS (server/datengrenze.ts#traegtPersoenliches): Anthropic, und am Mac agy mit einem Gemini-Modell —
// die Worte der Person lesen Modelle von Anthropic und von Google, ihre Daten bleiben auf dem Mac
describe("wer persönlichen Text trägt", () => {
  test("Claude überall; agy mit einem Gemini-Modell nur am Mac; der gezäunte agy auf Linux, pi, Codex und agy auf einem fremden Modell nie", () => {
    expect(traegtPersoenliches(null, null, "darwin")).toBe(true);
    expect(traegtPersoenliches(null, null, "linux")).toBe(true);
    expect(traegtPersoenliches("agy", null, "darwin")).toBe(true);
    expect(traegtPersoenliches("agy", "gemini-4-neon-high", "darwin")).toBe(true);
    expect(traegtPersoenliches("agy", "gemini-4-hydrogen-xhigh", "darwin")).toBe(true);
    // der gezäunte agy des Workhorse
    expect(traegtPersoenliches("agy", null, "linux")).toBe(false);
    expect(traegtPersoenliches("agy", "gemini-4-neon-high", "linux")).toBe(false);
    // agy bietet auch Modelle anderer Anbieter an: die zählen nicht als Google
    expect(traegtPersoenliches("agy", "gpt-oss-120b-medium", "darwin")).toBe(false);
    expect(traegtPersoenliches("agy", "gemini-3.8-flash-high", "darwin")).toBe(false);
    for (const platform of ["darwin", "linux"]) {
      expect(traegtPersoenliches("pi-zai", "glm-5.3", platform)).toBe(false);
      expect(traegtPersoenliches("pi-deepseek", "deepseek-v4-pro", platform)).toBe(false);
      expect(traegtPersoenliches("pi", null, platform)).toBe(false);
      expect(traegtPersoenliches("codex", "gpt-6.1-sol", platform)).toBe(false);
      expect(traegtPersoenliches("ein-neuer-harness", null, platform)).toBe(false);
    }
    // Fernpost fragt keinen Sitz: ein markierter Text geht an keine andere Maschine
    expect(fernpostAbgelehnt(true, "message m", "workhorse")).not.toBeNull();
  });
});

describe("die Senderseite der Nachfolge: eine Vorgängerin zählt daheim nach ihrem Harness, nicht nach ihrem Modell-String", () => {
  // Prüfung Runde 1, D2; Fix-Auftrag 1: der Empfänger-Test bleibt streng (oben), die Senderseite kehrt die Vorsicht um —
  // eine Claude- oder agy-Vorgängerin ist daheim, EGAL was ihr Modell-String sagt ("opus[1m]", "default", datierte
  // oder prefix-Ids, Namen, die das Register nie gehört hat); nur ein bekannt-anderer-Anbieter-Harness nein.
  test("Harness claude/agy/null/leer/unbekannt ja — opus[1m], default, datierte und prefix-Ids eingeschlossen; nur pi/codex nein", () => {
    expect(vorgaengerinDaheim("claude")).toBe(true);
    expect(vorgaengerinDaheim("agy")).toBe(true);
    expect(vorgaengerinDaheim(null)).toBe(true);
    expect(vorgaengerinDaheim("")).toBe(true);
    expect(vorgaengerinDaheim("ein-neuer-harness")).toBe(true);   // im Zweifel bleibt das Gespräch daheim
    expect(vorgaengerinDaheim("pi")).toBe(false);
    expect(vorgaengerinDaheim("pi-zai")).toBe(false);
    expect(vorgaengerinDaheim("pi-deepseek")).toBe(false);
    expect(vorgaengerinDaheim("codex")).toBe(false);
  });
  test("die Empfängerseite kennt Google: agy ist daheim, ein Modell außerhalb des Registers bleibt fremd, pi/codex streng", () => {
    expect(istGoogle("agy", null)).toBe(true);                    // der Standard des Harnesses ist eine gemini-4-id
    expect(istGoogle("agy", "gemini-4-neon-xhigh")).toBe(true);
    expect(istGoogle("agy", "glm-5.3")).toBe(false);               // ein falscher Name macht den Sitz nicht daheim
    expect(istGoogle("claude", "gemini-4-neon-xhigh")).toBe(false);
    expect(istGoogle("pi", null)).toBe(false);
    expect(istDaheim("claude", null)).toBe(true);
    expect(istDaheim("agy", "gemini-4-neon-high")).toBe(true);
    expect(istDaheim("pi-zai", "glm-5.3")).toBe(false);
    expect(istDaheim("ein-neuer-harness", null)).toBe(false);      // was wir nicht kennen, ist nicht daheim
  });
  test("je Paar: daheim-Vorgängerin (Anthropic oder Google) an Nachfolgerin außerhalb beider hält daheim, sonst reist es", () => {
    // die Live-Eingaben der Prüfung: ein Slot, der mit "opus[1m]" lief (Register kennt den Namen nicht)
    expect(nachfolgeGespraechDaheim("claude", "pi", "glm-5.3")).toBe(true);
    expect(nachfolgeGespraechDaheim(null, "pi", "glm-5.3")).toBe(true);
    expect(nachfolgeGespraechDaheim("claude", "pi", "default")).toBe(true);
    expect(nachfolgeGespraechDaheim("claude", "pi", "claude-haiku-5-5-20261001")).toBe(true);
    expect(nachfolgeGespraechDaheim("claude", "pi", "us.anthropic.claude-haiku-5-5")).toBe(true);
    expect(nachfolgeGespraechDaheim(null, "pi", " opus[1m] ")).toBe(true);
    // gleiches oder anderes Anthropic-Modell, GLM-Vorgängerin, oder Anthropic-Nachfolgerin: kein Halten
    expect(nachfolgeGespraechDaheim("claude", "claude", "claude-opus-5-5[1m]")).toBe(false);
    expect(nachfolgeGespraechDaheim("pi", "pi", "glm-5.3")).toBe(false);
    expect(nachfolgeGespraechDaheim("pi", "claude", null)).toBe(false);
    // FIX-AUFTRAG 1 — Google auf der Daheim-Seite: ein agy-Gespräch geht an keine fremde Nachfolgerin …
    expect(nachfolgeGespraechDaheim("agy", "pi-zai", "glm-5.3")).toBe(true);
    expect(nachfolgeGespraechDaheim("agy", "pi-deepseek", "deepseek-v4-pro")).toBe(true);
    expect(nachfolgeGespraechDaheim("agy", "codex", "gpt-6.1-sol")).toBe(true);
    expect(nachfolgeGespraechDaheim("agy", "pi", "glm-5.3")).toBe(true);
    expect(nachfolgeGespraechDaheim("agy", "ein-neuer-harness", null)).toBe(true); // strenge Empfängerin
    // … und zwischen Claude und agy reist es in beide Richtungen, auch agy zu agy
    expect(nachfolgeGespraechDaheim("agy", "claude", null)).toBe(false);
    expect(nachfolgeGespraechDaheim("claude", "agy", "gemini-4-neon-high")).toBe(false);
    expect(nachfolgeGespraechDaheim("agy", "agy", "gemini-4-neon-high")).toBe(false);
  });
});

// DIE AUSLEIHE EINES EIGENEN PACKS MIT DER MARKE (Karte 97d2f92e, server/datengrenze.ts#persoenlicheAusleiheFehlt):
// die Orchestratorin und ein Sitz, dessen eigener Start ihn trägt (fix-4: im Start oder als Skill), kommen an; jeder andere hört die Regel.
describe("die Ausleihe eines persönlichen eigenen Packs", () => {
  const lage = (mehr: Record<string, unknown> = {}) => ({ harness: "claude", model: null, orchestrator: false,
    startTraegt: false, ...mehr });
  test("die Orchestratorin leiht ihn aus, ohne dass ihr eigener Start ihn nennt", () => {
    expect(persoenlicheAusleiheFehlt("working-with-this-owner", lage({ orchestrator: true }))).toBeNull();
  });
  test("ein Sitz, dessen eigener Start ihn trägt, leiht aus — welcher Weg ihn hineinbrachte, rechnet server.ts#startDesSitzes", () => {
    expect(persoenlicheAusleiheFehlt("p", lage({ startTraegt: true }))).toBeNull();
  });
  test("jeder andere Sitz bekommt eine 409, die die Regel nennt und als Geber die Person beim Öffnen und die Linie, die ihn schrieb, mit einer Gabe (D2, fix-1: der Öffner kann es nicht)", () => {
    const r = persoenlicheAusleiheFehlt("working-with-this-owner", lage())!;
    expect(r.refusal).toBe("personal-not-named");
    expect(r.error).toContain("only where it makes sense");
    expect(r.error).toContain("by the orchestrator");
    expect(r.error).toContain("whose own start carries it (in its start or as a skill)");
    expect(r.error).toContain("its role, the packs it got at open, Fleet's library where it is on, its predecessor's einrichten, or a gift to its line");
    expect(r.error).toContain("The person gives it to you by naming pack working-with-this-owner at your open");
    expect(r.error).toContain("the line that wrote it gives it to yours (POST /api/self/gaben)");
    // kein zweiter Weg wird versprochen: die Öffnerin kann den Pack an keiner ihrer Türen geben
    expect(r.error).not.toContain("opened you");
    expect(r.error).not.toContain("opener");
  });
  test("ein Sitz eines anderen Anbieters bleibt an der Datengrenze: personal-text, auch als Orchestratorin", () => {
    expect(persoenlicheAusleiheFehlt("p", lage({ harness: "pi", model: "glm-5.3" })))
      .toEqual({ refusal: "personal-text", error: persoenlichAbgelehnt("pack p", "pi", "glm-5.3") });
    expect(persoenlicheAusleiheFehlt("p", lage({ harness: "pi", model: null, orchestrator: true }))?.refusal).toBe("personal-text");
    // die eigene Linie: sie leiht und gibt weiter, was sie schrieb; ein anderer Anbieter bleibt auch dann an der Datengrenze
    expect(persoenlicheAusleiheFehlt("p", lage({ eigeneLinie: true }))).toBeNull();
    expect(persoenlicheAusleiheFehlt("p", lage({ harness: "pi", model: "glm-5.3", eigeneLinie: true }))?.refusal).toBe("personal-text");
    expect(persoenlicheAusleiheFehlt("p", lage({ harness: "claude", model: "glm-5.3", eigeneLinie: true }))?.refusal).toBe("personal-text");
    expect(persoenlicheAusleiheFehlt("p", lage({ eigeneLinie: false }))?.refusal).toBe("personal-not-named");
  });
});

describe("eine persönliche Nachricht erreicht keinen Sitz, der nicht Anthropic ist", () => {
  test("an einen pi-Sitz 409 und nirgends im Postfach, an einen Claude-Sitz zugestellt, Unmarkiertes fließt an beide", async () => {
    const ORCH = 1, A = 2, B = 3, C = 4;
    const f = fixture();
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    const opened = await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post(`/api/slots/${A}/open`, { cwd: join(f.repo, "a"), label: "Claude A" }),
      post(`/api/slots/${B}/open`, { cwd: join(f.repo, "b"), label: "pi B", harness: "pi" }),
      post(`/api/slots/${C}/open`, { cwd: join(f.repo, "c"), label: "Claude C" })]);
    expect(opened.map((o) => o.status)).toEqual([200, 200, 200, 200]);
    const edges = await life(f, [as(f, ORCH, post("/api/self/kanten", { between: [A, B], why: "Probe der Datengrenze", minutes: 30 })),
      as(f, ORCH, post("/api/self/kanten", { between: [A, C], why: "Probe der Datengrenze", minutes: 30 }))]);
    expect(edges.map((e) => e.status)).toEqual([201, 201]);

    const GEHEIM = "Die Steuernummer des Owners lautet 12/345/67890.";
    const [anPi, anClaude, offen, ohneMarke, falsch, wiederholt, bPostfach, cPostfach, kante] = await life(f, [
      schreib(f, A, B, "p1", GEHEIM, true),
      schreib(f, A, C, "p2", GEHEIM, true),
      as(f, B, get("/api/self/messages")),
      schreib(f, A, B, "p3", "Nichts Persönliches, nur der Stand des Builds."),
      schreib(f, A, B, "p4", "Text", "ja"),
      // derselbe Schlüssel, dieselbe Marke: eine Wiederholung bleibt eine Wiederholung
      schreib(f, A, C, "p2", GEHEIM, true),
      as(f, B, get("/api/self/messages?unread=1")),
      as(f, C, get("/api/self/messages?unread=1")),
      as(f, ORCH, get("/api/self/kanten"))]);
    // an den pi-Sitz: 409 mit dem Grund, den die Tür nennt
    expect(anPi?.status).toBe(409);
    expect([anPi?.body.error, anPi?.body.refusal]).toEqual([persoenlichAbgelehnt("message p1", "pi", null), "personal-text"]);
    // der Text steht nirgends im Postfach des Empfängers, auch nicht in seiner Ansicht beider Enden
    expect(JSON.stringify(offen?.body)).not.toContain("12/345/67890");
    expect(texte(bPostfach)).toEqual(["Nichts Persönliches, nur der Stand des Builds."]);
    // an den Claude-Sitz: zugestellt
    expect([anClaude?.status, (anClaude?.body.holder as { slot: number } | null)?.slot]).toEqual([200, C]);
    expect(texte(cPostfach)).toEqual([GEHEIM]);
    expect([wiederholt?.status, wiederholt?.body.existing]).toEqual([200, true]);
    // alles Unmarkierte fließt wie heute, und eine falsche Marke ist ein Fehler des Aufrufs
    expect(ohneMarke?.status).toBe(200);
    expect(falsch?.status).toBe(400);
    // die Orchestratorin liest an der Kante mit, was dem Claude-Sitz ging
    const ks = kante?.body.kanten as { between: number[]; messages: { text: string }[] }[];
    expect(ks.find((k) => k.between.includes(C))?.messages.map((m) => m.text)).toEqual([GEHEIM]);
    expect(JSON.stringify(ks.find((k) => k.between.includes(B)))).not.toContain("12/345/67890");
  }, LIFE_DEADLINE_MS * 5);

  test("der Wechsel des Platzes nach dem Senden bringt den Text nicht zu einem Sitz, der nicht Anthropic ist", async () => {
    const ORCH = 1, A = 2, B = 3;
    const f = fixture();
    for (const d of ["a", "b"]) mkdirSync(join(f.repo, d));
    await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post(`/api/slots/${A}/open`, { cwd: join(f.repo, "a"), label: "Claude A" }),
      post(`/api/slots/${B}/open`, { cwd: join(f.repo, "b"), label: "Claude B" }), "save"]);
    await life(f, [as(f, ORCH, post("/api/self/kanten", { between: [A, B], why: "Probe", minutes: 30 }))]);
    const [gesendet] = await life(f, [schreib(f, A, B, "w1", "Ein persönlicher Satz.", true), "save"]);
    expect(gesendet?.status).toBe(200);
    // der Platz B wird danach von einem pi-Sitz geführt (derselbe Besitzer, ein anderer Harness): die Nachricht ist für ihn nie eingegangen
    const st = persisted(f);
    (st.slots as Record<string, Record<string, unknown>>)[String(B)]!.harness = "pi-zai";
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify(st));
    const [ansicht] = await life(f, [as(f, B, get("/api/self/messages?unread=1"))]);
    expect(texte(ansicht)).toEqual([]);
  }, LIFE_DEADLINE_MS * 4);
});

describe("ein persönlicher Pack steht nicht im Start eines Sitzes, der nicht Anthropic ist", () => {
  const PACK = "datengrenze-probe";
  const TEXT = "# Datengrenze-Probe\n\nDas Konto des Owners endet auf 4711.";
  const mitPack = (): Fixture => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: PACK, useWhen: "Wenn die Datengrenze geprüft wird.", text: TEXT, personal: true }, "test");
    return f;
  };

  test("der eigene persönliche Pack fehlt im Start des pi-Sitzes und steht im Start des Claude-Sitzes", async () => {
    const f = mitPack();
    const [claude, pi] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude", bibliothek: [{ id: PACK, way: "start" }, { id: "fleet-doors", way: "start" }] }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi", bibliothek: [{ id: PACK, way: "start" }, { id: "fleet-doors", way: "start" }] }), "save"]);
    expect([claude?.status, pi?.status]).toEqual([200, 200]);
    const [fClaude, fPi] = await life(f, [get("/api/slots/1/fassung?anlass=laufend"), get("/api/slots/2/fassung?anlass=laufend")]);
    const wissen = (a: Answer | undefined): string => ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
      .filter((teil) => teil.id === "liest").flatMap((teil) => teil.abschnitte).filter((x) => x.id === "wissen").map((x) => x.text ?? "").join("\n");
    // der Pack fehlt nicht still: die Fassung des pi-Sitzes nennt ihn mit Marke und Modell, die des Claude-Sitzes hat keine solche Zeile
    expect(wissen(fPi)).toContain(weggelassenZeile(`pack ${PACK}`, "pi", null));
    expect(wissen(fClaude)).not.toContain("not delivered");
    const [sClaude, sPi] = [await startOf(1), await startOf(2)];
    expect(sClaude).toContain(`--- ${PACK} `);
    expect(sClaude).toContain("endet auf 4711");
    expect(sPi).not.toContain("endet auf 4711");
    expect(sPi).not.toContain(PACK);
    // der Rest der Wahl kommt an: die Grenze nimmt nur den persönlichen Pack
    expect(sPi).toContain("--- fleet-doors (");
  }, LIFE_DEADLINE_MS * 2);

  // DER ECHTE WEG (ensureSlot → seatStartFor → seatSkillsWrite → piSeatSpawnCmd): die Zeile von pi und pi-unfenced nennt den Ordner der
  // Belegung, er liegt unter <state>/sitz-skills/<slot>-<openedAt>/ und trägt eine SKILL.md je Skill-Pack, ohne den persönlichen
  test("pi und pi-unfenced: der Ordner der Belegung trägt die Skill-Packs, die Zeile nennt ihn", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "pi", harness: "pi" }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi unfenced", harness: "pi-unfenced" }), "save"]);
    for (const slot of [1, 2]) {
      await startOf(slot);
      const args = readFileSync(join(ARGV, `slot-${slot}`), "utf8").split("\0");
      const dir = join(f.state, "sitz-skills", `${slot}-${seat(f, slot).openedAt}`);
      expect([slot, args[args.indexOf("--skill") + 1]]).toEqual([slot, dir]);
      expect(args.indexOf("--skill")).toBeLessThan(args.indexOf("--tui-mode"));
      const ids = readdirSync(dir).sort();
      expect([slot, ids.length > 0]).toEqual([slot, true]);
      // Skill-Packs der Bibliothek liegen da, der persönlich markierte (proaktiv-arbeiten) und setting-up-agents (kein Tür-Kern) fehlen
      // (your-seat-in-fleet kommt seit Strang 1b nur auf Wahl; sharpen3 gilt in jedem Repo)
      expect(ids).toEqual(expect.arrayContaining(["fleet-doors", "sharpen3"]));
      expect(ids).not.toContain("setting-up-agents");
      expect(ids).not.toContain("proaktiv-arbeiten");
      for (const id of ids) expect(readFileSync(join(dir, id, "SKILL.md"), "utf8")).toMatch(new RegExp(`^---\\nname: ${id}\\n`));
    }
  }, LIFE_DEADLINE_MS * 2);

  // schlägt das Schreiben des Ordners fehl, verliert der pi-Sitz nur die Flagge, nicht seinen Start
  test("pi: ein Fehler beim Schreiben des Skill-Ordners lässt nur --skill weg, der Start bleibt", async () => {
    const f = fixture();
    mkdirSync(join(f.state, "sitz-skills"), { mode: 0o555 }); // die Wurzel ist nicht beschreibbar: der Ordner der Belegung entsteht nicht
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "pi", harness: "pi" }), "save"]);
    const start = await startOf(1);
    expect(start).toContain("--- who-it-is-for (");
    expect(readFileSync(join(ARGV, "slot-1"), "utf8").split("\0")).not.toContain("--skill");
  }, LIFE_DEADLINE_MS * 2);

  test("der persönliche Pack des Registers (working-with-the-owner) kommt nur in den Start des Claude-Sitzes", async () => {
    const f = fixture();
    const ID = "working-with-the-owner";
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude", bibliothek: [{ id: ID, way: "start" }, { id: "fleet-doors", way: "start" }] }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi", bibliothek: [{ id: ID, way: "start" }, { id: "fleet-doors", way: "start" }] }), "save"]);
    expect(await startOf(1)).toContain(`--- ${ID} `);
    const sPi = await startOf(2);
    expect(sPi).toContain("--- fleet-doors (");
    expect(sPi).not.toContain(`--- ${ID} `); // the pack's block; fleet-doors may name the id
  }, LIFE_DEADLINE_MS * 2);

  test("das Kind erbt den persönlichen Pack einer Öffnerin nie, auch nicht das Kind einer Claude-Öffnerin; der Rest ihrer Wahl kommt an (Owner 5.11.: „[Zitat entfernt]“)", async () => {
    const f = mitPack();
    const [bPi, bClaude] = await life(f, [post("/api/branches", { repo: f.repo, name: "Erbe pi" }),
      post("/api/branches", { repo: f.repo, name: "Erbe claude" }), "save"]);
    expect([bPi?.status, bClaude?.status]).toEqual([201, 201]);
    await life(f, [post("/api/slots/12/open", { cwd: f.repo, label: "Öffnerin Claude", bibliothek: [{ id: PACK, way: "start" }, { id: "fleet-doors", way: "start" }] }),
      post("/api/slots/13/open", { cwd: f.repo, label: "Öffnerin pi", harness: "pi", bibliothek: [{ id: PACK, way: "start" }, { id: "fleet-doors", way: "start" }] }), "save"]);
    const [kPi, kClaude] = await life(f, [
      as(f, 13, post("/api/self/branches/open", { branch: String(bPi?.body.branch) })),
      as(f, 12, post("/api/self/branches/open", { branch: String(bClaude?.body.branch) })), "save"]);
    piKindAmMac(kPi);
    expect(kClaude?.status).toBe(200);
    const sClaude = await startOf(Number(kClaude?.body.slot));
    expect(sClaude).toContain("--- fleet-doors (");
    expect(sClaude).not.toContain("endet auf 4711");
    if (MAC) return;
    const sPi = await startOf(Number(kPi?.body.slot));
    expect(sPi).toContain("--- fleet-doors (");
    expect(sPi).not.toContain("endet auf 4711");
  }, LIFE_DEADLINE_MS * 3);
});

describe("die übrigen Türen", () => {
  test("Start, Konzepte: ein persönliches Konzept eines eigenen Agenten kommt nicht in den Start eines Sitzes, der nicht Anthropic ist", () => {
    const root = join(tempDir("datengrenze-"), "konzepte");
    const lege = (id: string, text: string) => {
      mkdirSync(join(root, id), { recursive: true });
      writeFileSync(join(root, id, "versionen.jsonl"), JSON.stringify({ konzept: id, version: 1, sha256: hashText(text) }) + "\n");
      writeFileSync(join(root, id, "v1.md"), text);
    };
    lege("k-privat", "---\npersonal: true\n---\n# Privat\n\nDie Adresse des Owners steht hier.");
    lege("k-offen", "# Offen\n\nWas jeder lesen darf.");
    const wahl = { konzepte: ["k-privat", "k-offen"] };
    const claude = steineFuerAgentWahl(wahl, null, undefined, root, !istAnthropic(null, null));
    const pi = steineFuerAgentWahl(wahl, null, undefined, root, !istAnthropic("pi-zai", "glm-5.3"));
    expect(claude.block).toContain("Die Adresse des Owners");
    expect(pi.block).not.toContain("Die Adresse des Owners");
    expect(pi.block).toContain("Was jeder lesen darf.");
    expect(pi.weggelassen).toEqual(["k-privat"]);
  });

  const wissenMit = (...packs: SeatKnowledge["packs"][number][]): SeatKnowledge => ({ tree: "fleet", repoRoot: "/", head: "0123456789ab", packs });
  const PRIVAT = { id: "privat-probe", useWhen: "Wenn die Probe läuft.", sources: [], text: "# Privat\n\nDie Adresse des Owners.", personal: true as const };

  test("Skills: ein persönlicher Pack wird keine Skill-Datei für einen Sitz, der nicht Anthropic ist", () => {
    const k = wissenMit({ ...PRIVAT, weg: "skill" }, { ...PRIVAT, id: "offen-probe", text: "# Offen\n\nFür alle.", personal: undefined, weg: "skill" });
    const pfade = (harness: string | null, model: string | null) => seatSkillFiles(wissenFuerSitz(k, harness, model)).map((d) => d.pfad);
    expect(pfade(null, null)).toEqual([".claude/skills/privat-probe/SKILL.md", ".claude/skills/offen-probe/SKILL.md"]);
    expect(pfade("pi-zai", "glm-5.3")).toEqual([".claude/skills/offen-probe/SKILL.md"]);
    // ...auch nicht in den Belegungsordner von pi und pi-unfenced
    const piPfade = (harness: string) => seatSkillFiles(wissenFuerSitz(k, harness, "deepseek-flash"), { art: "pi", agentDir: null, ordner: "/s/1-2" }).map((d) => d.pfad);
    expect(piPfade("pi")).toEqual(["/s/1-2/offen-probe/SKILL.md"]);
    expect(piPfade("pi-unfenced")).toEqual(["/s/1-2/offen-probe/SKILL.md"]);
  });

  test("setup-datei-Import: ein mitgereister persönlicher Platz trägt die Marke in den Start und fällt für einen Nicht-Anthropic-Sitz weg", () => {
    const sitz = { konst: "k", pos: "p", herkunft: null, liest: [], block: true, auftrag: null, richtung: null, konzepte: [],
      persoenlich: [{ id: "mein-wissen", weg: "start", quellen: [], wofuer: "mein Platz", text: "Hier schrieb die Person ihren Text hinein." }] } as unknown as Parameters<typeof sitzWissen>[0];
    const k = sitzWissen(sitz, null);
    expect(k.packs.map((p) => [p.id, p.personal])).toEqual([["mein-wissen", true]]);
    expect(wissenFuerSitz(k, null, null).packs.length).toBe(1);
    expect(wissenFuerSitz(k, "pi-deepseek", "deepseek-flash").packs).toEqual([]);
  });

  test("Steine der Öffnerin: ein persönlicher Pack, den sich die Öffnerin gab, geht in keinen Start eines Kindes, auch nicht in den des Claude-Kindes", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: "privat-probe", useWhen: "Wenn die Probe läuft.", text: "# Privat\n\nDas Konto des Owners endet auf 4711.", personal: true }, "test");
    const [bPi, bClaude] = await life(f, [post("/api/branches", { repo: f.repo, name: "Stein pi" }), post("/api/branches", { repo: f.repo, name: "Stein claude" }), "save"]);
    await life(f, [post("/api/slots/12/open", { cwd: f.repo, label: "Öffnerin Claude", bibliothek: [{ id: "fleet-doors", way: "start" }] }),
      post("/api/slots/13/open", { cwd: f.repo, label: "Öffnerin pi", harness: "pi", bibliothek: [{ id: "fleet-doors", way: "start" }] }), "save"]);
    const st = persisted(f);
    for (const slot of ["12", "13"])
      (st.slots as Record<string, Record<string, unknown>>)[slot]!.selbst = { jetzt: { packs: ["privat-probe"], zweck: null }, naechster: null, neu: [] };
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify(st));
    const [kPi, kClaude] = await life(f, [
      as(f, 13, post("/api/self/branches/open", { branch: String(bPi?.body.branch) })),
      as(f, 12, post("/api/self/branches/open", { branch: String(bClaude?.body.branch) })), "save"]);
    piKindAmMac(kPi);
    expect(kClaude?.status).toBe(200);
    expect(await startOf(Number(kClaude?.body.slot))).not.toContain("endet auf 4711");
    if (MAC) return;
    const sPi = await startOf(Number(kPi?.body.slot));
    expect(sPi).toContain("--- fleet-doors (");
    expect(sPi).not.toContain("endet auf 4711");
    // ...und die Fassung nennt ihn nicht einmal als Zeile: er ging nie in die Wahl des Kindes
    const [fassung] = await life(f, [get(`/api/slots/${Number(kPi?.body.slot)}/fassung?anlass=laufend`)]);
    const wissen = ((fassung?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
      .filter((teil) => teil.id === "liest").flatMap((teil) => teil.abschnitte).filter((x) => x.id === "wissen").map((x) => x.text ?? "").join("\n");
    expect(wissen).not.toContain("privat-probe");
  }, LIFE_DEADLINE_MS * 4);

  test("Richtung: sie reist nur als leerer Platz, nie mit Text", () => {
    const sitz = { liest: [], persoenlich: [], darf: { rechte: [], modus: "ask" }, notizbuch: null,
      richtung: { text: "Die Richtung des Owners, wörtlich.", personal: true } } as unknown as Sitz;
    expect(sitzZumTeilen(sitz).richtung).toEqual({ text: null, personal: true });
  });

  test("Ausleihe: ein pi-Sitz leiht einen persönlichen Pack nicht aus (409, Stein und Modell genannt), ein Claude-Sitz schon", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" }), post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi" }), "save"]);
    const ID = "working-with-the-owner";
    const leihe = (slot: number, id: string) => as(f, slot, get(`/api/self/context/${id}`));
    const [claude, pi, offen] = await life(f, [leihe(1, ID), leihe(2, ID), leihe(2, "fleet-doors")]);
    expect(claude?.status).toBe(200);
    expect(JSON.stringify(claude?.body)).toContain("Working with the owner");
    expect([pi?.status, pi?.body.refusal, pi?.body.error]).toEqual([409, "personal-text", persoenlichAbgelehnt(`pack ${ID}`, "pi", null)]);
    expect(JSON.stringify(pi?.body)).not.toContain("Working with the owner");
    // der unmarkierte Pack bleibt ausleihbar
    expect(offen?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 2);

  test("Ausleihe eines eigenen Packs: der unmarkierte geht an jeden Sitz, der persönliche nur an die Orchestratorin und an einen Sitz, dessen eigener Start ihn nennt (Karte 97d2f92e); ein pi-Sitz bleibt an der Datengrenze", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: "deutsche-briefe", useWhen: "Wenn ein Brief geschrieben wird.", text: "# Deutsche Briefe\n\nDie Kontonummer endet auf 4711.", personal: true }, "test");
    schreibEigenenPack(f.state, { id: "offene-notiz", useWhen: "Wenn jemand fragt.", text: "# Offene Notiz\n\nFür alle Sitze." }, "test");
    // ein Pack mit der Id eines Registerpacks, von Hand abgelegt: das Register behält seinen Platz
    schreibEigenenPack(f.state, { id: "fleet-doors", useWhen: "Falsch.", text: "# Falsch\n\nSchattenpack." }, "test");
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" }), post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi" }), "save"]);
    const leihe = (slot: number, id: string) => as(f, slot, get(`/api/self/context/${id}`));
    const [claudeOffen, pi, piOffen, register, unbekannt] = await life(f, [leihe(1, "offene-notiz"),
      leihe(2, "deutsche-briefe"), leihe(2, "offene-notiz"), leihe(1, "fleet-doors"), leihe(1, "gibt-es-nicht")]);
    // der unmarkierte Pack bleibt an jeden Sitz ausleihbar
    expect(claudeOffen?.status).toBe(200);
    expect(JSON.stringify(claudeOffen?.body)).toContain("Für alle Sitze");
    expect(claudeOffen?.body.origin).toBe("own-pack");
    expect([pi?.status, pi?.body.refusal, pi?.body.error]).toEqual([409, "personal-text", persoenlichAbgelehnt("pack deutsche-briefe", "pi", null)]);
    expect(JSON.stringify(pi?.body)).not.toContain("4711");
    expect(piOffen?.status).toBe(200);
    expect(JSON.stringify(register?.body)).not.toContain("Schattenpack");
    expect(register?.body.origin).toBe("fleet-manifest");
    expect(unbekannt?.status).toBe(404);
  }, LIFE_DEADLINE_MS * 2);

  // DER PERSÖNLICHE EIGENE PACK (Karte 97d2f92e): nur die Orchestratorin und ein Sitz, dessen eigener Start ihn nennt, leihen ihn;
  // jeder andere bekommt die Regel und den Weg, wer ihm den Pack geben kann.
  test("die Ausleihe des persönlichen eigenen Packs: die Orchestratorin und ein genannter Sitz kommen an, der fremde Sitz hört die Regel", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: "vom-owner", useWhen: "Wenn du mit dem Owner sprichst.", text: "# Vom Owner\n\nWie du mit ihm redest.", personal: true }, "test");
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Orchestratorin" }),
      post("/api/slots/2/open", { cwd: f.repo, bibliothek: ["vom-owner"] }), post("/api/slots/3/open", { cwd: f.repo }), "save"]);
    const leihe = (slot: number, id: string) => as(f, slot, get(`/api/self/context/${id}`));
    const [macht, genannt, fremd] = await life(f, [leihe(1, "vom-owner"), leihe(2, "vom-owner"), leihe(3, "vom-owner")]);
    expect(macht?.status).toBe(200);
    expect(JSON.stringify(macht?.body)).toContain("Wie du mit ihm redest");
    // genannt durch die Wahl beim Öffnen: die Pack-Id steht in Slot.bibliothek
    expect(genannt?.status).toBe(200);
    expect([fremd?.status, fremd?.body.refusal]).toEqual([409, "personal-not-named"]);
    expect(String(fremd?.body.error)).toContain("only where it makes sense");
    expect(String(fremd?.body.error)).toContain("predecessor's einrichten");
    // dieser Sitz hat die Person als Öffnerin: nur sie wird als Geberin genannt
    expect(String(fremd?.body.error)).not.toContain("opened you");
    expect(String(fremd?.body.error)).toContain("The person gives it to you by naming pack vom-owner at your open");
    expect(JSON.stringify(fremd?.body)).not.toContain("Wie du mit ihm redest");
    // D1 (fix-1): wer den Pack nicht selbst ausleihen darf, gibt ihn auch nicht zur Nachfolgerin weiter
    const [fremdGesetzt] = await life(f, [as(f, 3, post("/api/self/einrichten", { packs: ["vom-owner"] }))]);
    expect(fremdGesetzt?.status).toBe(409);
    expect(fremdGesetzt?.body.refusal).toBe("personal-not-named");
    // genannt durch das einrichten EINES TRAGENDEN Sitzes: die Nachfolgerin leihnt, was sie über die Übergabe bekam
    const [gesetzt] = await life(f, [as(f, 2, post("/api/self/einrichten", { packs: ["vom-owner"] }))]);
    expect(gesetzt?.status).toBe(200);
    const [nachfolge] = await life(f, [as(f, 2, post("/api/self/succeed", {}))], { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" });
    expect(nachfolge?.status).toBeLessThan(600);
    const erbe = await life(f, [leihe(2, "vom-owner")]);
    expect(erbe[0]?.status).toBe(200);
    expect(JSON.stringify(erbe[0]?.body)).toContain("Wie du mit ihm redest");
  }, LIFE_DEADLINE_MS * 4);

  // Fernpost (Tür 12, strenge Lesart: server/datengrenze.ts#fernpostAbgelehnt). Der Nachbar ist ein Ersatz in diesem Prozess, der
  // aufschreibt, was bei ihm ankommt: so zeigt der Test, dass vor dem Versand abgewiesen wird und nicht erst drüben.
  test("Fernpost: ein markierter Text verlässt diese Fleet nicht, an keinen Sitz der anderen Maschine (409 vor dem Versand), Unmarkiertes geht wie vorher", async () => {
    const SITZ = 2, DRUEBEN = 5;
    const angekommen: Record<string, unknown>[] = [];
    const nachbar = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (req) => {
      angekommen.push(await req.json() as Record<string, unknown>);
      return Response.json({ ok: true, existing: false, holder: DRUEBEN });
    } });
    const f = fixture();
    const dir = join(f.state, "bindung");
    mkdirSync(join(dir, "secrets"), { recursive: true });
    writeFileSync(join(dir, "secrets", "an-drueben.token"), "ausweis-an-drueben-0123456789abcdef0123\n");
    chmodSync(join(dir, "secrets", "an-drueben.token"), 0o600);
    writeFileSync(join(dir, "nachbarn.json"), JSON.stringify({ nachbarn: [{ name: "drueben", url: `http://127.0.0.1:${nachbar.port}`,
      ausweisAus: "an-drueben.token", erlaubt: [] }] }));
    const fl = await serve(f);
    try {
      expect((await fl.call(`/api/slots/${SITZ}/open`, { body: { cwd: f.repo, label: "Claude A" } })).status).toBe(200);
      let tok = "";
      for (let i = 0; i < 200 && !tok; i++) {
        tok = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(SITZ)]?.selfToken ?? "";
        if (!tok) await Bun.sleep(50);
      }
      const an = (key: string, text: string, personal?: boolean) => fl.call("/api/self/messages", { self: tok, body: {
        to: { kind: "remote", fleet: "drueben", slot: DRUEBEN }, payload: { kind: "text", text }, idempotencyKey: key,
        ...(personal === undefined ? {} : { personal }) } });
      // markiert, an einen Claude-Sitz (die sendende Seite weiß nicht, wer drüben sitzt): 409 mit dem Grund, nichts beim Nachbarn
      const markiert = await an("p1", "Persönliches für drüben", true);
      expect([markiert.status, markiert.body.refusal, markiert.body.error])
        .toEqual([409, "personal-text", fernpostAbgelehnt(true, "message p1", "drueben")]);
      expect(angekommen).toEqual([]);
      const box = (await fl.call("/api/self/messages", { self: tok })).body.entries as { payload: { text: string } }[];
      expect(box.map((m) => m.payload.text)).not.toContain("Persönliches für drüben");
      // unmarkiert und `personal: false` fließen wie vorher, und auf dem Draht steht kein neues Feld
      expect((await an("u1", "Unmarkiert für drüben")).status).toBe(200);
      expect((await an("u2", "Ausdrücklich nicht persönlich", false)).status).toBe(200);
      expect(angekommen.map((m) => (m.payload as { text: string }).text)).toEqual(["Unmarkiert für drüben", "Ausdrücklich nicht persönlich"]);
      expect(angekommen.map((m) => Object.keys(m).sort())).toEqual([["from", "idempotencyKey", "payload", "to"], ["from", "idempotencyKey", "payload", "to"]]);
    } finally {
      void nachbar.stop(true);
      await fl.stop();
    }
  }, LIFE_DEADLINE_MS * 2);
  // Plan-Packs einer Lane oder MAIN (Tür 9): die Marke kommt dort noch nicht an
  test.todo("Plan-Packs einer Lane oder MAIN: ein persönlicher Pack erreicht den Start eines Nicht-Anthropic-Sitzes nicht", () => {});
});

// DER PLATZ DER PERSON (fix-2, D8): working-with-the-owner folgt seiner eigenen Regel, nicht der Marke der eigenen Packs — die
// Orchestratorin und ein Sitz, dessen eigener Start ihn nennt, lesen den Text der Person; jeder andere Anthropic-Sitz den neutralen
// Text des Registers; ein Sitz eines anderen Anbiets bekommt weder den einen noch den anderen (personal-text). Ausleihe, einrichten
// und das GET der Ausleihen müssen darin übereinstimmen. Kein Orchestrator-Fixture existiert (Prüfbericht Runde 1); der genannte
// Sitz geht durch dieselbe Weiche (server.ts#persoenlicheAusleiheFehltFuerSitz).
describe("der Platz der Person (working-with-the-owner) folgt seiner eigenen Regel", () => {
  const ID = "working-with-the-owner";
  const mitPlatz = (): Fixture => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: ID, useWhen: "Wenn du mit der Person sprichst.", text: "# Working with the owner\n\nDie private Notiz der Person endet auf 4711.", personal: true }, "test");
    return f;
  };
  test("Ausleihe: der genannte Sitz liest den Text der Person, jeder andere Claude-Sitz den neutralen Text des Registers, pi bleibt an der Datengrenze", async () => {
    const f = mitPlatz();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi" }),
      post("/api/slots/3/open", { cwd: f.repo, label: "Genannt", bibliothek: [ID] }), "save"]);
    const leihe = (slot: number) => as(f, slot, get(`/api/self/context/${ID}`));
    const [allgemein, pi, genannt] = await life(f, [leihe(1), leihe(2), leihe(3)]);
    expect(genannt?.status).toBe(200);
    expect(JSON.stringify(genannt?.body)).toContain("4711");
    expect(allgemein?.status).toBe(200);
    expect(JSON.stringify(allgemein?.body)).toContain("Working with the owner");
    expect(JSON.stringify(allgemein?.body)).not.toContain("4711");
    expect([pi?.status, pi?.body.refusal]).toEqual([409, "personal-text"]);
    expect(JSON.stringify(pi?.body)).not.toContain("4711");
  }, LIFE_DEADLINE_MS * 2);
  test("einrichten: ein Anthropic-Sitz darf den Platz seiner Nachfolgerin nennen, pi hört personal-text; das GET bietet, was der POST nimmt", async () => {
    const f = mitPlatz();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi" }),
      post("/api/slots/3/open", { cwd: f.repo, label: "Genannt", bibliothek: [ID] }), "save"]);
    const leihe = (slot: number) => as(f, slot, get(`/api/self/context/${ID}`));
    const [alle, pi, genannt] = await life(f, [leihe(1), leihe(2), leihe(3)]);
    expect([alle?.status, genannt?.status]).toEqual([200, 200]);
    expect([pi?.status, pi?.body.refusal]).toEqual([409, "personal-text"]);
    // das GET vor dem POST: was die Nachfolgerin schon genannt bekommt, wird nicht erneut angeboten
    const [getAlle, getPi, postAlle, postPi, postGenannt] = await life(f, [
      as(f, 1, get("/api/self/einrichten")),
      as(f, 2, get("/api/self/einrichten")),
      as(f, 1, post("/api/self/einrichten", { packs: [ID] })),
      as(f, 2, post("/api/self/einrichten", { packs: [ID] })),
      as(f, 3, post("/api/self/einrichten", { packs: [ID] }))]);
    expect([postAlle?.status, postGenannt?.status]).toEqual([200, 200]);
    expect([postPi?.status, postPi?.body.refusal]).toEqual([409, "personal-text"]);
    expect(getAlle?.body.ausleihen as string[]).toContain(ID);
    expect(getPi?.body.ausleihen as string[]).not.toContain(ID);
  }, LIFE_DEADLINE_MS * 2);
});

// FIX-RUNDE 3 (fix-3, D8a/D8b/D9): DIE EINE REGEL der Orchestratorin — ein Sitz trägt einen persönlichen Text NUR dort, wo sein eigener
// Start ihn trägt (die Orchestratorin; ein Sitz, dessen Setup den Pack nennt; ein Claude-Sitz mit Bibliothek AN). Solcher Sitz leiht den
// Personentext; jeder andere Anthropic-Sitz liest an Ausleih-Tür und einrichten den neutralen Text des Registers (200) bzw. hört für jeden
// ANDEREN persönlichen Pack 409 personal-not-named; ein anderer Anbieter bleibt an der Datengrenze. Die Probe des Checkers
// (probe4.test.ts) zeigt die Eingänge; der Platzhalter „PLATZ-PERSONENTEXT-91c2“ steht hier NIE für echten Personentext.
describe("der Platz der Person und die Marke am Register folgen der EINEN Regel (fix-3)", () => {
  const ID = "working-with-the-owner";
  const mitPlatz = (): Fixture => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: ID, useWhen: "Wenn du mit der Person sprichst.", text: `# Working with the owner\n\nPLATZ-PERSONENTEXT-91c2 endet auf 4711.`, personal: true }, "test");
    return f;
  };
  test("das Prädikat: die Orchestratorin und ein Sitz, dessen eigene Wahl den Platz trägt, lesen den Text der Person; ein Stein allein trägt nicht, ein anderer Anbieter nie", () => {
    const ja = { harness: null, model: null };
    expect(traegtPlatzDerPerson({ ...ja, orchestrator: true, eigeneWahl: false })).toBe(true);
    expect(traegtPlatzDerPerson({ ...ja, orchestrator: false, eigeneWahl: true })).toBe(true);
    expect(traegtPlatzDerPerson({ ...ja, orchestrator: false, eigeneWahl: false })).toBe(false);
    expect(traegtPlatzDerPerson({ harness: "pi", model: "glm-5.3", orchestrator: true, eigeneWahl: true })).toBe(false);
    expect(platzDerPersonWeitergabeFehlt("pi", "glm-5.3")?.refusal).toBe("personal-text");
    expect(platzDerPersonWeitergabeFehlt(null, null)).toBeNull();
  });
  test("D8b: ein Bibliothek-AN-Sitz leiht denselben Personentext, den sein Start trägt; ein Bibliothek-AUS-Sitz den neutralen; pi bleibt an der Grenze", async () => {
    const f = mitPlatz();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "An", bibliothek: true }),
      post("/api/slots/2/open", { cwd: f.repo, label: "Aus" }),
      post("/api/slots/3/open", { cwd: f.repo, label: "pi", harness: "pi" }), "save"]);
    // die Prämisse der Regel: der eigene Start des Bibliothek-AN-Sitzes trägt den Text der Person (Stück 6)
    expect(await startOf(1)).toContain("4711");
    const leihe = (slot: number) => as(f, slot, get(`/api/self/context/${ID}`));
    const [an, aus, pi] = await life(f, [leihe(1), leihe(2), leihe(3)]);
    expect([an?.status, JSON.stringify(an?.body).includes("4711")]).toEqual([200, true]);
    expect([aus?.status, JSON.stringify(aus?.body).includes("4711")]).toEqual([200, false]);
    expect([pi?.status, pi?.body.refusal]).toEqual([409, "personal-text"]);
    expect(JSON.stringify(pi?.body)).not.toContain("4711");
  }, LIFE_DEADLINE_MS * 2);
  test("D8a: einrichten gibt der Nachfolgerin eines ungenannten Bibliotheks-AUS-Sitzes den neutralen Text des Registers, nie den der Person", async () => {
    const f = mitPlatz();
    await life(f, [post("/api/slots/2/open", { cwd: f.repo, label: "Aus" }), "save"]);
    const [leih] = await life(f, [as(f, 2, get(`/api/self/context/${ID}`))]);
    expect([leih?.status, JSON.stringify(leih?.body).includes("4711")]).toEqual([200, false]);
    const [postPlatz] = await life(f, [as(f, 2, post("/api/self/einrichten", { packs: [{ id: ID, way: "start" }] }))]);
    expect(postPlatz?.status).toBe(200);
    // der Start der Vorgängerin trägt den Platz nicht (Bibliothek aus, der Stein geht an die Nachfolgerin)
    const vor = await startOf(2);
    expect(vor).not.toContain("Working with the owner");
    await life(f, [as(f, 2, post("/api/self/succeed", {}))]);
    // der Stein der Vorgängerin steht im Start der Nachfolgerin; ihr Text ist der neutrale des Registers
    let start = vor;
    for (let i = 0; i < 200 && start === vor; i++) { await Bun.sleep(100); start = await startOf(2); }
    expect(start).not.toBe(vor);
    expect(start).toContain("Working with the owner");
    expect(start).not.toContain("4711");
    const [nachfolgerin] = await life(f, [as(f, 2, get(`/api/self/context/${ID}`))]);
    expect([nachfolgerin?.status, JSON.stringify(nachfolgerin?.body).includes("4711")]).toEqual([200, false]);
  }, LIFE_DEADLINE_MS * 4);
  test("D9: Ausleih-Tür und GET wenden die Regel auf Register-Packs mit der Marke an, nicht nur auf den Anbieter", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" }),
      post("/api/slots/2/open", { cwd: f.repo, label: "An", bibliothek: true }),
      post("/api/slots/3/open", { cwd: f.repo, label: "pi", harness: "pi" }), "save"]);
    const PLAN = "planning-with-the-owner", PRO = "proaktiv-arbeiten";
    const [plan, pro, anPro, piPlan] = await life(f, [as(f, 1, get(`/api/self/context/${PLAN}`)), as(f, 1, get(`/api/self/context/${PRO}`)),
      as(f, 2, get(`/api/self/context/${PRO}`)), as(f, 3, get(`/api/self/context/${PLAN}`))]);
    expect([plan?.status, plan?.body.refusal]).toEqual([409, "personal-not-named"]);
    expect([pro?.status, pro?.body.refusal]).toEqual([409, "personal-not-named"]);
    // fix-4 (R4-2): der Bibliothek-AN-Sitz trägt proaktiv-arbeiten als Skill in seinem eigenen Start — er leiht ihn (unten, R4-2)
    expect(anPro?.status).toBe(200);
    expect([piPlan?.status, piPlan?.body.refusal]).toEqual([409, "personal-text"]);
    // das GET bietet nur, was der POST nähme (fix-2): die Marke des Registers fehlt in den Ausleihen des ungenannten Sitzes
    const [einr] = await life(f, [as(f, 1, get("/api/self/einrichten"))]);
    const ausleihen = einr?.body.ausleihen as string[] | undefined;
    expect(ausleihen?.includes(PLAN)).toBe(false);
    expect(ausleihen?.includes(PRO)).toBe(false);
    const [postPlan] = await life(f, [as(f, 1, post("/api/self/einrichten", { packs: [PLAN] }))]);
    expect([postPlan?.status, postPlan?.body.refusal]).toEqual([409, "personal-not-named"]);
  }, LIFE_DEADLINE_MS * 2);
});

// FIX-RUNDE 4 (R4-1, R4-2): DIE EINE REGEL, aus dem gelesen, was der eigene Start des Sitzes wirklich trägt — sein Start-Block und seine
// Skill-Ordner, wie seatStartFor sie zusammensetzt; ein Skill zählt als getragen. Ausleih-Tür, einrichten (POST und GET) und Start lesen
// dieselbe Antwort (server.ts#startDesSitzes). Der Platzhalter „PLATZ-PERSONENTEXT-91c2“ steht nie für echten Personentext.
describe("die eine Regel liest, was der eigene Start trägt (fix-4)", () => {
  const ID = "working-with-the-owner", PRO = "proaktiv-arbeiten";
  test("R4-1: ein Sitz mit einer Packliste ohne den Platz trägt den Text der Person nicht — die Ausleihe gibt ihm den neutralen", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: ID, useWhen: "Wenn du mit der Person sprichst.", text: `# Working with the owner\n\nPLATZ-PERSONENTEXT-91c2 endet auf 4711.`, personal: true }, "test");
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Liste", bibliothek: ["who-it-is-for"] }),
      post("/api/slots/2/open", { cwd: f.repo, label: "Genannt", bibliothek: [ID] }), "save"]);
    // die Prämisse: der Start der Liste trägt weder den Platz noch den Text der Person, der des genannten Sitzes den Text
    const liste = `${await startOf(1)}\n${await skillsOf(1)}`;
    expect(liste).toContain("Who it is for");
    expect(liste).not.toContain("4711");
    expect(liste).not.toContain("# Working with the owner");
    expect(`${await startOf(2)}\n${await skillsOf(2)}`).toContain("4711");
    const [leih, genannt] = await life(f, [as(f, 1, get(`/api/self/context/${ID}`)), as(f, 2, get(`/api/self/context/${ID}`))]);
    expect([leih?.status, JSON.stringify(leih?.body).includes("4711")]).toEqual([200, false]);
    expect(JSON.stringify(leih?.body)).toContain("This is the neutral version of this pack");
    expect([genannt?.status, JSON.stringify(genannt?.body).includes("4711")]).toEqual([200, true]);
  }, LIFE_DEADLINE_MS * 2);
  test("R4-2: ein Bibliothek-AN-Sitz trägt proaktiv-arbeiten als Skill — er leiht ihn, gibt ihn weiter, und das GET bietet ihn; ein AUS-Sitz nicht", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "An", bibliothek: true }),
      post("/api/slots/2/open", { cwd: f.repo, label: "Aus" }),
      post("/api/slots/3/open", { cwd: f.repo, label: "Liste", bibliothek: [PRO] }), "save"]);
    // die Prämisse: der Skill-Ordner des AN-Sitzes trägt den Pack, der AUS-Sitz trägt ihn nirgends
    const quelle = readFileSync(join(import.meta.dir, "..", "docs/packs/proaktiv-arbeiten.md"), "utf8").split("\n").find((z) => z.length > 60)!;
    expect(await skillsOf(1)).toContain(quelle);
    expect(`${await startOf(2)}\n${await skillsOf(2)}`).not.toContain(quelle);
    const leihe = (slot: number) => as(f, slot, get(`/api/self/context/${PRO}`));
    const [an, aus, genannt] = await life(f, [leihe(1), leihe(2), leihe(3)]);
    expect(an?.status).toBe(200);
    expect(JSON.stringify(an?.body)).toContain(quelle.slice(0, 40));
    expect([aus?.status, aus?.body.refusal]).toEqual([409, "personal-not-named"]);
    expect(genannt?.status).toBe(200);
    const [getAn, getAus, postAn, postAus] = await life(f, [as(f, 1, get("/api/self/einrichten")), as(f, 2, get("/api/self/einrichten")),
      as(f, 1, post("/api/self/einrichten", { packs: [PRO] })), as(f, 2, post("/api/self/einrichten", { packs: [PRO] }))]);
    expect(getAn?.body.ausleihen as string[]).toContain(PRO);
    expect((getAus?.body.ausleihen as string[] | undefined) ?? []).not.toContain(PRO);
    expect(postAn?.status).toBe(200);
    expect([postAus?.status, postAus?.body.refusal]).toEqual([409, "personal-not-named"]);
    // der Satz der Absage nennt den Weg, der für diesen Sitz wirklich gilt
    expect(String(aus?.body.error)).toContain("Your start does not carry it");
  }, LIFE_DEADLINE_MS * 3);
});

// DER agy-SITZ AM MAC AN DEN TÜREN: er liest den Platz der Person und schreibt Claude-Sitzen ohne Kante, und sie ihm; ein pi-Sitz bleibt an
// der Grenze. Am Mac ist agy der eigene agy der Person (server.ts#AGY_MAC_HARNESS) und liest Fleets Start aus den --add-dir-Ordnern;
// auf Linux ist agy gezäunt und bekommt nichts Persönliches (die reine Regel oben). MAC steht oben.
describe("der agy-Sitz am Mac an den Türen", () => {
  const ID = "working-with-the-owner";
  // the borrow runs in the NEXT server life: the restored agy seat keeps the library its open named (loadPersistedState), so a pack
  // only that choice carries (privat-x, which no default library names) is the proof
  test.if(MAC)("Start und Ausleihe: der agy-Sitz liest den Platz der Person und seinen genannten persönlichen Pack, auch nach dem Neustart; der pi-Sitz nicht", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: ID, useWhen: "Wenn du mit der Person sprichst.", text: "# Working with the owner\n\nDie private Notiz der Person endet auf 4711.", personal: true }, "test");
    schreibEigenenPack(f.state, { id: "privat-x", useWhen: "Wenn es um das Geheimnis geht.", text: "# Privat\n\nGeheim 5813.", personal: true }, "test");
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "agy", harness: "agy", bibliothek: [{ id: ID, way: "start" }, { id: "privat-x", way: "start" }, { id: "fleet-doors", way: "start" }] }),
      post("/api/slots/2/open", { cwd: join(f.repo, ".."), label: "pi", harness: "pi", bibliothek: [{ id: ID, way: "start" }, { id: "fleet-doors", way: "start" }] }), "save"]);
    const agyStart = await skillsOf(1);
    expect(agyStart).toContain("--- fleet-doors (");
    expect(agyStart).toContain("4711");
    expect(agyStart).toContain("5813");
    expect(await startOf(2)).not.toContain("4711");
    const [agy, pi, privat] = await life(f, [as(f, 1, get(`/api/self/context/${ID}`)), as(f, 2, get(`/api/self/context/${ID}`)),
      as(f, 1, get("/api/self/context/privat-x"))]);
    expect(agy?.status).toBe(200);
    expect(JSON.stringify(agy?.body)).toContain("4711");
    expect(privat?.status).toBe(200);
    expect(JSON.stringify(privat?.body)).toContain("5813");
    expect([pi?.status, pi?.body.refusal]).toEqual([409, "personal-text"]);
  }, LIFE_DEADLINE_MS * 2);

  test.if(MAC)("Start: gezaeunter-sitz spricht vom Zaun und fehlt im Start des ungezäunten agy", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "agy", harness: "agy" }), "save"]);
    const agyStart = await skillsOf(1);
    // the library line names what the seat gets: proaktiv-arbeiten, which every seat gets as a skill, and not the pack for the fence
    const bibliothek = agyStart.split("\n").find((z) => z.startsWith("FLEET LIBRARY")) ?? "";
    expect(bibliothek).toContain("proaktiv-arbeiten");
    expect(agyStart).not.toContain("gezaeunter-sitz");
    expect(agyStart).not.toContain("Working inside Fleet's fence");
    // ...and the borrow door gives the same answer as the start
    const [leihe] = await life(f, [as(f, 1, get("/api/self/context/gezaeunter-sitz"))]);
    expect(leihe?.status).not.toBe(200);
    expect(JSON.stringify(leihe?.body)).not.toContain("Working inside Fleet's fence");
  }, LIFE_DEADLINE_MS * 2);

  test.if(MAC)("Postfach: agy und Claude schreiben sich ohne Kante, auch Persönliches; an pi geht Persönliches nicht", async () => {
    const ORCH = 1, CLAUDE = 2, AGY = 3, PI = 4;
    const f = fixture();
    for (const d of ["c", "g", "p"]) mkdirSync(join(f.repo, d));
    const opened = await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post(`/api/slots/${CLAUDE}/open`, { cwd: join(f.repo, "c"), label: "Claude" }),
      post(`/api/slots/${AGY}/open`, { cwd: join(f.repo, "g"), label: "Neon", harness: "agy" }),
      post(`/api/slots/${PI}/open`, { cwd: join(f.repo, "p"), label: "pi", harness: "pi" })]);
    expect(opened.map((o) => o.status)).toEqual([200, 200, 200, 200]);
    // an edge lets agy and pi write each other at all, so the refusal below is the data boundary's, not the pair rule's
    const [kante] = await life(f, [as(f, ORCH, post("/api/self/kanten", { between: [AGY, PI], why: "Probe der Datengrenze", minutes: 30 }))]);
    expect(kante?.status).toBe(201);
    const GEHEIM = "Die Steuernummer des Owners lautet 12/345/67890.";
    const [anAgy, anClaude, agyAnPi, agyAnPiOffen, agyPost, claudePost] = await life(f, [
      schreib(f, CLAUDE, AGY, "g1", GEHEIM, true),
      schreib(f, AGY, CLAUDE, "g2", "Antwort von Neon, persönlich: " + GEHEIM, true),
      schreib(f, AGY, PI, "g3", GEHEIM, true),
      schreib(f, AGY, PI, "g4", "Nichts Persönliches."),
      as(f, AGY, get("/api/self/messages?unread=1")),
      as(f, CLAUDE, get("/api/self/messages?unread=1"))]);
    // keine Kante steht, und beide Richtungen gehen durch
    expect([anAgy?.status, (anAgy?.body.holder as { slot: number } | null)?.slot]).toEqual([200, AGY]);
    expect([anClaude?.status, (anClaude?.body.holder as { slot: number } | null)?.slot]).toEqual([200, CLAUDE]);
    expect(texte(agyPost)).toEqual([GEHEIM]);
    expect(texte(claudePost)).toEqual(["Antwort von Neon, persönlich: " + GEHEIM]);
    // über die Kante geht Unmarkiertes an pi, Persönliches nicht: die Datengrenze weist ab, und der Text steht nirgends
    expect(agyAnPiOffen?.status).toBe(200);
    expect([agyAnPi?.status, agyAnPi?.body.refusal]).toEqual([409, "personal-text"]);
    expect(JSON.stringify(agyAnPi?.body)).not.toContain("12/345/67890");
  }, LIFE_DEADLINE_MS * 3);
});
