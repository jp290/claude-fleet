// DIE DATENGRENZE AN DEN NAMEN (server/namen-grenze.ts; server/datengrenze.ts, Abschnitt „Namensliste“): ein Wort der Namensliste
// erreicht an keiner Tür einen Sitz, der keinen persönlichen Text trägt — markiert oder nicht. Wer schreibt, hört den Ort (Feld,
// Zeile:Spalte, Art), nie das Wort; was ausgeliefert wird, trägt „[…]“ an seiner Stelle. Die Liste ist eine Fixture dieses Tests,
// nie ~/.config/claude-fleet/namen.json: jeder Server liest sie aus FLEET_BINDUNG_DIR.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, sh, type Answer, type Fixture } from "./branches-testkit";
import { schreibEigenenPack } from "./eigene-packs";
import { liesListe } from "./land-pruefung";
import { listenPfad, MASKE, namenAbgewiesen, namenAnDerTuer, namenFunde, namenImWert, namenUnlesbar, NAMEN_UNLESBAR, NAMEN_WEGGEHALTEN, ohneNamen, ohneNamenTief, pfadOhneNamen } from "./namen-grenze";

const { TMP, BIN, SOCKETS, fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);

// DIE FIXTURE-LISTE: je Abschnitt ein Eintrag, einer mit `landFrei` (darf auf main, nicht zu einem fremden Modell)
const NAMEN = {
  ersetzen: [{ name: "kesselhaus-17", art: "hostname", ersatz: "host" }],
  entscheiden: [{ name: "Projekt Morgenrot", warum: "Probe" }],
  veroeffentlichungEntscheide: { umsetzen: { entfernen: [
    { name: "Quellwerk", art: "firma", wort: true, ersatz: "die Firma" },
    { name: "Zettelkasten Nord", landFrei: "Probe", ersatz: "x" }] } },
};
const WORT = /quellwerk|kesselhaus-17|projekt\s+morgenrot|zettelkasten\s+nord/i;
const listeIn = (dir: string, inhalt: unknown = NAMEN): string => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "namen.json"), typeof inhalt === "string" ? inhalt : JSON.stringify(inhalt));
  return dir;
};
const LISTE = liesListe(listeIn(join(TMP, "liste-rein")), true);
if (LISTE.stand !== "da") throw new Error("die Fixture-Liste liest sich nicht");

// die Ersatz-Agenten schreiben ihre Zeile (Ordner, dann jedes Argument mit NUL dahinter) je Slot in eine Datei und warten
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
for (const agent of ["claude", "pi"])
  writeFileSync(join(BIN, agent), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\npwd > "$f.tmp"\n`
    + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });
const startOf = async (slot: number): Promise<string> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  const args = readFileSync(file, "utf8").split("\n").slice(1).join("\n").split("\0");
  const gelesen = (flag: number): string => {
    const wert = args[flag + 1] ?? "";
    return wert.startsWith("/") && existsSync(wert) ? readFileSync(wert, "utf8") : wert;
  };
  return [args.indexOf("--append-system-prompt"), args.indexOf("--append-system-prompt-file")].filter((i) => i >= 0).map(gelesen).join("\n\n");
};
const alleDateien = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" })
  .map((p) => join(dir, p)).filter((p) => statSync(p).isFile()).map((p) => `${p}\n${readFileSync(p, "utf8")}`) : [];
const seat = (f: Fixture, slot: number): { openedAt: number; selfToken: string } => {
  const s = (persisted(f).slots as Record<string, { openedAt: number; selfToken: string }> | undefined)?.[String(slot)];
  if (!s?.selfToken) throw new Error(`Slot ${slot} ist in fleet.json nicht besetzt`);
  return s;
};
const as = (f: Fixture, slot: number, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self: seat(f, slot).selfToken });
const schreib = (f: Fixture, from: number, to: number, key: string, text: string, personal?: boolean) => as(f, from,
  post("/api/self/messages", { to: { kind: "session", slot: to }, payload: { kind: "text", text }, idempotencyKey: key,
    ...(personal === undefined ? {} : { personal }) }));
const roh = (a: Answer | undefined): string => JSON.stringify(a?.body ?? null);
const texte = (a: Answer | undefined): string[] =>
  ((a?.body.entries as { payload: { text: string } }[] | undefined) ?? []).map((m) => m.payload.text).filter((t) => !t.startsWith("You can write to slot"));

describe("die Regel an einem Text", () => {
  test("Funde nennen Zeile, Spalte und Art, jeder Abschnitt der Liste zählt, `landFrei` eingeschlossen, und Groß und Klein gelten gleich", () => {
    expect(namenFunde("Gruß an QUELLWERK\nund an projekt  morgenrot,\nkesselhaus-17 und Zettelkasten Nord", LISTE)).toEqual([
      { zeile: 1, spalte: 9, art: "firma" }, { zeile: 2, spalte: 8, art: "entscheiden" },
      { zeile: 3, spalte: 1, art: "hostname" }, { zeile: 3, spalte: 19, art: "entfernen" }]);
    // `wort`: nur das ganze Wort; ein Eintrag aus `ersetzen` auch mitten im Wort
    expect(namenFunde("Quellwerksiedlung", LISTE)).toEqual([]);
    expect(namenFunde("quellwerk-notizen", LISTE)).toHaveLength(1);
    expect(namenFunde("xkesselhaus-17x", LISTE)).toHaveLength(1);
    expect(namenFunde("Nichts davon steht hier.", LISTE)).toEqual([]);
  });
  test("jede Schreibweise einer Pack-Id, eines Branches, eines Ordners oder in CamelCase trifft; ein ganzes Wort auch an einer Grenze von klein zu groß oder vor einer Ziffer (Prüfung D2)", () => {
    for (const t of ["projekt-morgenrot", "projekt_morgenrot", "ProjektMorgenrot", "Projekt%20Morgenrot", "projektmorgenrot", "projekt.morgenrot"])
      expect([t, namenFunde(t, LISTE).map((f) => f.art)]).toEqual([t, ["entscheiden"]]);
    for (const t of ["quellwerkSite", "quellwerk2", "neuQuellwerk", "kesselhaus17", "KESSELHAUS_17"]) expect([t, namenFunde(t, LISTE).length]).toEqual([t, 1]);
    expect(namenFunde("Quellwerksiedlung", LISTE)).toEqual([]);
  });
  test("unsichtbare Zeichen, Vollbreite und Akzente tragen das Wort nicht vorbei, und Maske wie Ort rechnen in einer Zählung (Prüfung D6)", () => {
    for (const t of ["Quell\u200bwerk", "Quell\u00adwerk", "\uff31\uff55\uff45\uff4c\uff4c\uff57\uff45\uff52\uff4b", "Qu\u00e9llwerk", "Que\u0301llwerk"])
      expect([t, namenFunde(t, LISTE).length]).toEqual([t, 1]);
    expect(ohneNamen("a \uff31\uff55\uff45\uff4c\uff4c\uff57\uff45\uff52\uff4b b", LISTE)).toBe(`a ${MASKE} b`);
    // ein Zeichen, das klein geschrieben länger wird, verschiebt keine Stelle
    const lang = `${"\u0130".repeat(20)} /Users/someone 1234567 Quellwerk`;
    expect(namenFunde(lang, LISTE, ["/Users/someone"])).toHaveLength(1);
    expect(ohneNamen(lang, LISTE, ["/Users/someone"])).toBe(`${"\u0130".repeat(20)} /Users/someone 1234567 ${MASKE}`);
  });
  test("ein Zeichen jenseits von U+FFFF vor dem Wort verschiebt die Maske nicht, und ein Großbuchstabe mitten im Wort trägt es nicht vorbei (zweite Prüfung, N1 und N2)", () => {
    const vorn = "\u{1F916}".repeat(10);
    expect(ohneNamen(`${vorn} Quellwerk und mehr`, LISTE)).toBe(`${vorn} ${MASKE} und mehr`);
    expect(namenFunde(`\u{1F916} Quellwerk`, LISTE)).toEqual([{ zeile: 1, spalte: 4, art: "firma" }]);
    for (const t of ["QuellWerk", "quellWERK", "KesselHaus-17", "ProjektMorgenRot"]) expect([t, ohneNamen(t, LISTE)]).toEqual([t, MASKE]);
    expect(namenFunde("Quellwerksiedlung", LISTE)).toEqual([]);
  });
  test("ein Wert ohne Treffer kommt derselbe zurück, auch mit den Schlüsseln constructor und __proto__ (Prüfung D5)", () => {
    const wert = JSON.parse('{"constructor":1,"toString":"x","__proto__":{"a":[1,2]},"n":12345678901234567890}') as unknown;
    expect(ohneNamenTief(wert, LISTE)).toBe(wert);
    expect(Object.keys(ohneNamenTief({ constructor: "Quellwerk" }, LISTE) as object)).toEqual(["constructor"]);
  });
  test("die Maske ersetzt jedes Wort, ein Wert wird in jeder Zeichenkette und jedem Schlüssel maskiert, ein Pfad bleibt ein Pfad", () => {
    expect(ohneNamen("Quellwerk bei kesselhaus-17.", LISTE)).toBe(`${MASKE} bei ${MASKE}.`);
    expect(ohneNamenTief({ "quellwerk-notizen": ["Projekt Morgenrot", 3], ok: "frei" }, LISTE)).toEqual({ [`${MASKE}-notizen`]: [MASKE, 3], ok: "frei" });
    expect(pfadOhneNamen("/s/quellwerk-notizen/SKILL.md", LISTE)).toBe("/s/name-withheld-notizen/SKILL.md");
  });
  test("die Leitungen des Sitzes selbst zählen nicht, dasselbe Wort im Fließtext schon", () => {
    const frei = ["/Users/kesselhaus-17", "Users-kesselhaus-17", "kesselhaus-17:8790"];
    expect(namenFunde("cd /Users/kesselhaus-17/repo && curl http://kesselhaus-17:8790/api/self", LISTE, frei)).toEqual([]);
    expect(namenFunde("/state/fleets/Users-kesselhaus-17-claude-fleet", LISTE, frei)).toEqual([]);
    expect(namenFunde("frag kesselhaus-17 danach", LISTE, frei)).toEqual([{ zeile: 1, spalte: 6, art: "hostname" }]);
  });
  test("die Abweisung nennt Feld, Zeile, Spalte und Art und nie das Wort — auch nicht, wenn der Feldname es trägt", () => {
    const orte = namenImWert({ payload: { text: "a\nQuellwerk" }, label: "ok", "kesselhaus-17": "x" }, LISTE);
    expect(orte.map((o) => o.feld)).toEqual(["payload.text", `${MASKE}`]);
    const satz = namenAbgewiesen(orte, "pi/default, a seat that does not carry personal text");
    expect(satz).toContain("payload.text line 2:1 (firma)");
    expect(satz).toContain(`${MASKE} line 1:1 (hostname, in the field name)`);
    expect(satz).not.toMatch(WORT);
    expect(satz).not.toMatch(/\.\s+[A-Z]/);
  });
  test("ohne Liste fließt alles wie heute; eine kaputte Liste hält alles an, was zu einem solchen Sitz ginge", () => {
    const keine = liesListe(join(TMP, "gibt-es-nicht"), true), kaputt = liesListe(listeIn(join(TMP, "liste-kaputt"), "{}"), true);
    expect([keine.stand, kaputt.stand]).toEqual(["keine", "kaputt"]);
    expect(ohneNamen("Quellwerk", keine)).toBe("Quellwerk");
    expect(namenAnDerTuer({ goal: "Quellwerk" }, keine, "x")).toBeNull();
    expect(ohneNamen("irgendwas", kaputt)).toBe(NAMEN_WEGGEHALTEN);
    expect(namenAnDerTuer({ goal: "irgendwas" }, kaputt, "x")).toEqual({ error: NAMEN_UNLESBAR, refusal: "names-list-unreadable" });
  });
});

describe("Postfach, Ausleihe, Kanten-Ansicht und die übrigen Self-Türen", () => {
  test("an einen pi-Sitz 409 mit dem Ort, an einen Claude-Sitz zugestellt; was ein pi-Sitz an einer Self-Tür liest, trägt kein Wort; Unmarkiertes und Markiertes wie heute", async () => {
    const ORCH = 1, A = 2, B = 3, C = 4;
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")) };
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    schreibEigenenPack(f.state, { id: "quellwerk-notizen", useWhen: "Wenn Projekt Morgenrot ansteht.", text: "# Notizen\n\nDer Server heißt kesselhaus-17." }, "test");
    const opened = await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post(`/api/slots/${A}/open`, { cwd: join(f.repo, "a"), label: "Bote von Quellwerk" }),
      post(`/api/slots/${B}/open`, { cwd: join(f.repo, "b"), label: "pi B", harness: "pi" }),
      post(`/api/slots/${C}/open`, { cwd: join(f.repo, "c"), label: "Claude C" })], env);
    expect(opened.map((o) => o.status)).toEqual([200, 200, 200, 200]);
    const edges = await life(f, [as(f, ORCH, post("/api/self/kanten", { between: [A, B], why: "Probe der Namensgrenze", minutes: 30 })),
      as(f, ORCH, post("/api/self/kanten", { between: [A, C], why: "Probe der Namensgrenze", minutes: 30 }))], env);
    expect(edges.map((e) => e.status)).toEqual([201, 201]);

    const SATZ = "Bitte frag bei Quellwerk nach dem Stand.";
    const [anPi, anClaude, ohneWort, markiert, bPost, cPost, bLeiht, cLeiht, bKanten, bKonst, bUeber, orchKanten] = await life(f, [
      schreib(f, A, B, "n1", SATZ),
      schreib(f, A, C, "n2", SATZ),
      schreib(f, A, B, "n3", "Nur der Stand des Builds."),
      schreib(f, A, B, "n4", "Ein persönlicher Satz.", true),
      as(f, B, get("/api/self/messages")),
      as(f, C, get("/api/self/messages?unread=1")),
      as(f, B, get("/api/self/context/quellwerk-notizen")),
      as(f, C, get("/api/self/context/quellwerk-notizen")),
      as(f, B, get("/api/self/kanten")),
      as(f, B, get("/api/self/constellation")),
      as(f, B, get("/api/self/overview")),
      as(f, ORCH, get("/api/self/kanten"))], env);
    // Postfach, Senden: 409 vor dem Schreiben, der Satz nennt Feld, Zeile:Spalte und Art, nie das Wort
    expect([anPi?.status, anPi?.body.refusal]).toEqual([409, "names-list"]);
    expect(String(anPi?.body.error)).toContain("payload.text line 1:16 (firma)");
    expect(String(anPi?.body.error)).toContain("pi/default");
    expect(roh(anPi)).not.toMatch(WORT);
    // an den Claude-Sitz geht er, wie er ist
    expect(anClaude?.status).toBe(200);
    expect(texte(cPost)).toEqual([SATZ]);
    // ein Text ohne Wort fließt, ein markierter bleibt bei seiner eigenen Abweisung
    expect(ohneWort?.status).toBe(200);
    expect([markiert?.status, markiert?.body.refusal]).toEqual([409, "personal-text"]);
    expect(texte(bPost)).toEqual(["Nur der Stand des Builds."]);
    // Ausleihe: der Claude-Sitz liest den Pack, wie er ist; der pi-Sitz denselben Pack ohne die Wörter, auch in Id und useWhen
    expect(cLeiht?.status).toBe(200);
    expect(roh(cLeiht)).toContain("kesselhaus-17");
    expect(bLeiht?.status).toBe(200);
    expect(roh(bLeiht)).toContain(MASKE);
    expect(roh(bLeiht)).toContain("Der Server heißt");
    // Kanten-Ansicht, Konstellation, Übersicht: nichts davon trägt dem pi-Sitz ein Wort zu, auch nicht das Label des Boten
    for (const a of [bPost, bLeiht, bKanten, bKonst, bUeber]) expect([a?.status, roh(a).match(WORT)?.[0] ?? null]).toEqual([200, null]);
    // die Orchestratorin (Claude) liest an der Kante mit, was dem Claude-Sitz ging
    expect(roh(orchKanten)).toContain(SATZ);

    // Postfach, Ausliefern: derselbe Platz wird danach von einem pi-Sitz geführt — die Nachricht kommt an, ohne das Wort
    await life(f, ["save"], env);
    const st = persisted(f);
    (st.slots as Record<string, Record<string, unknown>>)[String(C)]!.harness = "pi-zai";
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify(st));
    const [cDanach, cKanten] = await life(f, [as(f, C, get("/api/self/messages")), as(f, C, get("/api/self/kanten"))], env);
    expect(texte(cDanach)).toEqual([`Bitte frag bei ${MASKE} nach dem Stand.`]);
    expect(roh(cDanach)).not.toMatch(WORT);
    expect(roh(cKanten)).not.toMatch(WORT);
  }, LIFE_DEADLINE_MS * 6);

  test("eine kaputte Liste: an den pi-Sitz geht nichts (409 beim Senden, 503 an seiner Tür), der Claude-Sitz arbeitet wie heute", async () => {
    const ORCH = 1, A = 2, B = 3;
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")) };
    for (const d of ["a", "b", "c"]) mkdirSync(join(f.repo, d));
    await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" }),
      post(`/api/slots/${A}/open`, { cwd: join(f.repo, "a"), label: "Claude A" }),
      post(`/api/slots/${B}/open`, { cwd: join(f.repo, "b"), label: "pi B", harness: "pi" })], env);
    await life(f, [as(f, ORCH, post("/api/self/kanten", { between: [A, B], why: "Probe", minutes: 30 }))], env);
    // jetzt geht die Liste kaputt: ein Abschnitt der falschen Form schützt niemanden
    listeIn(env.FLEET_BINDUNG_DIR, { ersetzen: "keine Liste" });
    const [an, bTuer, aTuer, neuerPi] = await life(f, [schreib(f, A, B, "k1", "Ganz harmlos."), as(f, B, get("/api/self/messages")), as(f, A, get("/api/self/messages")),
      post("/api/slots/5/open", { cwd: join(f.repo, "c"), label: "pi C", harness: "pi" })], env);
    expect([an?.status, an?.body.refusal, an?.body.error]).toEqual([409, "names-list-unreadable", namenUnlesbar(listenPfad(env.FLEET_BINDUNG_DIR))]);
    expect([neuerPi?.status, neuerPi?.body.refusal]).toEqual([409, "names-list-unreadable"]);
    expect([bTuer?.status, bTuer?.body.refusal]).toEqual([503, "names-list-unreadable"]);
    expect(aTuer?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 4);
});

describe("das Ziel an den Öffnen-Türen", () => {
  test("Sitz-Tür und Branch-Tür: ein pi-Sitz öffnet nicht mit einem Wort in Ziel oder Label (409 mit dem Ort), ein Claude-Sitz mit demselben Ziel schon", async () => {
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")) };
    sh(f.repo, "branch", "probe-ziel");
    const ZIEL = "Räum auf.\nDann schreib an Quellwerk.";
    const [piZiel, piLabel, piBranch, claude, ohneWort] = await life(f, [
      post("/api/slots/1/open", { cwd: f.repo, label: "pi", harness: "pi", goal: ZIEL }),
      post("/api/slots/2/open", { cwd: f.repo, label: "Bote von Quellwerk", harness: "pi" }),
      post("/api/branches/open", { repo: f.repo, branch: "probe-ziel", harness: "pi", goal: ZIEL }),
      post("/api/slots/3/open", { cwd: f.repo, label: "Claude", goal: ZIEL }),
      post("/api/slots/4/open", { cwd: f.repo, label: "pi frei", harness: "pi", goal: "Räum auf." }), "save"], env);
    for (const [a, ort] of [[piZiel, "goal line 2:17 (firma)"], [piLabel, "label line 1:10 (firma)"], [piBranch, "goal line 2:17 (firma)"]] as const) {
      expect([a?.status, a?.body.refusal]).toEqual([409, "names-list"]);
      expect(String(a?.body.error)).toContain(ort);
      expect(roh(a)).not.toMatch(WORT);
    }
    const slots = persisted(f).slots as Record<string, { cwd?: string | null }>;
    expect([slots["1"]?.cwd ?? null, slots["2"]?.cwd ?? null]).toEqual([null, null]);
    expect([claude?.status, ohneWort?.status]).toEqual([200, 200]);
  }, LIFE_DEADLINE_MS * 2);
});

describe("Start, Fassung und Skills", () => {
  test("der pi-Sitz liest seine Packs ohne die Wörter — Pack-Id, useWhen und Text, im Start, in der Fassung und in seinen Skill-Dateien; der Claude-Sitz liest sie, wie sie sind", async () => {
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")) };
    schreibEigenenPack(f.state, { id: "quellwerk-notizen", useWhen: "Wenn Projekt Morgenrot ansteht.", text: "# Notizen\n\nDer Server heißt kesselhaus-17." }, "test");
    schreibEigenenPack(f.state, { id: "lager-probe", useWhen: "Wenn Zettelkasten Nord gefragt ist.", text: "# Lager\n\nQuellwerk liefert dienstags." }, "test");
    const wahl = [{ id: "quellwerk-notizen", way: "start" }, { id: "lager-probe", way: "skill" }, { id: "fleet-doors", way: "start" }];
    for (const n of [7, 8]) rmSync(join(ARGV, `slot-${n}`), { force: true });
    const [claude, pi] = await life(f, [post("/api/slots/7/open", { cwd: f.repo, label: "Claude", bibliothek: wahl }),
      post("/api/slots/8/open", { cwd: f.repo, label: "pi", harness: "pi", bibliothek: wahl }), "save"], env);
    expect([claude?.status, pi?.status]).toEqual([200, 200]);
    const [sClaude, sPi] = [await startOf(7), await startOf(8)];
    expect(sClaude).toContain("quellwerk-notizen");
    expect(sClaude).toContain("kesselhaus-17");
    expect(sPi.match(WORT)?.[0] ?? null).toBeNull();
    expect(sPi).toContain(`--- ${MASKE}-notizen`);
    expect(sPi).toContain("Der Server heißt");
    // der Rest der Wahl kommt an
    expect(sPi).toContain("--- fleet-doors (");
    // Skills: der Ordner der Belegung trägt den Skill ohne die Wörter, in Pfad und Text
    const skills = alleDateien(join(f.state, "sitz-skills", `8-${seat(f, 8).openedAt}`));
    expect(skills.some((d) => d.includes("liefert dienstags"))).toBe(true);
    expect(skills.map((d) => d.match(WORT)?.[0] ?? null).filter(Boolean)).toEqual([]);
    // Fassung: die des pi-Sitzes zeigt auch dem Owner, was der Sitz liest; die des Claude-Sitzes, was er liest
    const [fClaude, fPi] = await life(f, [get("/api/slots/7/fassung?anlass=laufend"), get("/api/slots/8/fassung?anlass=laufend")], env);
    expect([fClaude?.status, fPi?.status]).toEqual([200, 200]);
    expect(roh(fClaude)).toMatch(WORT);
    expect(roh(fPi).match(WORT)?.[0] ?? null).toBeNull();
  }, LIFE_DEADLINE_MS * 3);
});

describe("der Nachfolge-Brief", () => {
  test("ein Claude-Sitz übergibt mit einem Wort in der Übergabe an eine pi-Nachfolgerin: die Pane bekommt den Brief ohne das Wort", async () => {
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")), FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };
    symlinkSync("/bin/bash", join(BIN, "pi-bash"));
    writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Claude" })], env);
    expect(opened?.status).toBe(200);
    const [uebergabe] = await life(f, [as(f, 1, post("/api/self/handover", { intent: "Weiter mit dem Angebot an Quellwerk, Schritt drei." }))], env);
    expect(uebergabe?.status).toBeLessThan(300);
    const [nachfolge, hist] = await life(f, [post("/api/slots/1/succeed", { harness: "pi" }), get("/api/slots/1/history")], env);
    expect(nachfolge?.status).toBeLessThan(300);
    const brief = (hist?.body.history as { text: string }[] | undefined)?.at(-1)?.text ?? "";
    expect(brief).toContain(`Weiter mit dem Angebot an ${MASKE}, Schritt drei.`);
    // was wirklich in der Pane steht (sendText, der Ausgang ins Pane), nicht nur die Ansicht
    const pane = Bun.spawnSync(["tmux", "-L", f.sock, "capture-pane", "-p", "-J", "-S", "-", "-t", "s1"], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } }).stdout.toString();
    expect(pane).toContain("Schritt drei");
    expect(pane.match(WORT)?.[0] ?? null).toBeNull();
  }, LIFE_DEADLINE_MS * 4);
});

describe("die Datei einer Lane", () => {
  test("eine pi-Lane: ihr Branch trägt kein Wort (409), und die AGENTS.override.md, die sie liest, geht nach einem Neustart ohne das Wort hinein (Prüfung D1)", async () => {
    const f = fixture();
    const env = { FLEET_BINDUNG_DIR: listeIn(join(f.state, "bindung")) };
    const [mitWort, lane] = await life(f, [post("/api/slots/5/open-worktree", { repo: f.repo, branch: "quellwerk-fix", harness: "pi" }),
      post("/api/slots/6/open-worktree", { repo: f.repo, branch: "lager-fix", harness: "pi" }), "save"], env);
    expect([mitWort?.status, mitWort?.body.refusal]).toEqual([409, "names-list"]);
    expect(String(mitWort?.body.error)).toContain("branch line 1:1 (firma)");
    expect(lane?.status).toBe(200);
    const datei = join(String(lane?.body.cwd), "AGENTS.override.md");
    expect(readFileSync(datei, "utf8").match(WORT)?.[0] ?? null).toBeNull();
    // eine Datei von vor der Grenze, mit einem Wort aus einer Pack-Tabelle: der nächste Spawn schreibt sie ohne es
    writeFileSync(datei, `${readFileSync(datei, "utf8")}\n| quellwerk-notizen | Projekt Morgenrot |\n`);
    const [restart] = await life(f, [post("/api/slots/6/restart", {}), "save"], env);
    expect(restart?.status).toBe(200);
    for (let i = 0; i < 100 && WORT.test(readFileSync(datei, "utf8")); i++) await Bun.sleep(100);
    const danach = readFileSync(datei, "utf8");
    expect(danach.match(WORT)?.[0] ?? null).toBeNull();
    expect(danach).toContain(`| ${MASKE}-notizen | ${MASKE} |`);
  }, LIFE_DEADLINE_MS * 3);
});

describe("Fernpost", () => {
  test("ein Wort der Liste verlässt diese Fleet nicht, an keinen Sitz der anderen Maschine (409 vor dem Versand); ein Text ohne Wort geht wie vorher", async () => {
    const angekommen: Record<string, unknown>[] = [];
    const nachbar = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (req) => {
      angekommen.push(await req.json() as Record<string, unknown>);
      return Response.json({ ok: true, existing: false, holder: 5 });
    } });
    const f = fixture();
    const dir = listeIn(join(f.state, "bindung"));
    mkdirSync(join(dir, "secrets"), { recursive: true });
    writeFileSync(join(dir, "secrets", "an-drueben.token"), "ausweis-an-drueben-0123456789abcdef0123\n", { mode: 0o600 });
    writeFileSync(join(dir, "nachbarn.json"), JSON.stringify({ nachbarn: [{ name: "drueben", url: `http://127.0.0.1:${nachbar.port}`, ausweisAus: "an-drueben.token", erlaubt: [] }] }));
    const fl = await serve(f);
    try {
      expect((await fl.call("/api/slots/2/open", { body: { cwd: f.repo, label: "Claude A" } })).status).toBe(200);
      let tok = "";
      for (let i = 0; i < 200 && !tok; i++) {
        tok = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.["2"]?.selfToken ?? "";
        if (!tok) await Bun.sleep(50);
      }
      const an = (key: string, text: string) => fl.call("/api/self/messages", { self: tok, body: {
        to: { kind: "remote", fleet: "drueben", slot: 5 }, payload: { kind: "text", text }, idempotencyKey: key } });
      const mitWort = await an("r1", "Gruß von Projekt Morgenrot");
      expect([mitWort.status, mitWort.body.refusal]).toEqual([409, "names-list"]);
      expect(String(mitWort.body.error)).toContain("payload.text line 1:10 (entscheiden)");
      expect(String(mitWort.body.error)).toContain('neighbour fleet "drueben" on another machine');
      expect(JSON.stringify(mitWort.body)).not.toMatch(WORT);
      expect(angekommen).toEqual([]);
      // ...auch im Schlüssel, der mit der Nachricht zum Nachbarn ginge (Prüfung D4)
      const imSchluessel = await an("quellwerk-1", "Gruß ohne Namen");
      expect([imSchluessel.status, imSchluessel.body.refusal]).toEqual([409, "names-list"]);
      expect(String(imSchluessel.body.error)).toContain("idempotencyKey line 1:1 (firma)");
      expect(angekommen).toEqual([]);
      expect((await an("r2", "Gruß ohne Namen")).status).toBe(200);
      expect(angekommen.map((m) => (m.payload as { text: string }).text)).toEqual(["Gruß ohne Namen"]);
    } finally {
      void nachbar.stop(true);
      await fl.stop();
    }
  }, LIFE_DEADLINE_MS * 2);
});
