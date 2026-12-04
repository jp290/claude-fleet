// Keine automatische Eingabe beantwortet Claude Codes Rechte-Frage (server.ts#CLAUDE_PERMISSION_QUESTION). Gemessen am
// 22.10.2026 auf der Testinstanz :8997: eine Postfach-Zustellung an einen Sitz an „Do you want to create beweis2.txt?“
// wurde getippt, Enter wählte „1. Yes“, die Datei entstand. Hier: dieselbe Frage (ohne Eingabezeile auf dem Schirm, wie
// damals) in einer echten Pane; Postfach-Takt und Owner-Tür tippen nichts, und ist die Frage weg, kommt die Nachricht an.
// Der Ersatz-claude ist bun unter dem Namen claude-agent (so zählt er als lebender Agent, wie in testinstanz.sh): er zeigt,
// was in seiner Rahmen-Datei steht (benannt nach Fixture, Repo und Worktree, damit sich zwei Tests keine teilen), und schreibt jede Zeile, die in die Pane getippt und abgeschickt wird, in `.getippt`.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import { AGENTENSICHT, BASH_FRAGE, SCHMAL_FRAGE, WRITE_FRAGE } from "./warte-hinweis.fixtures";
import { sendFailureMessage, sendFailureToastMs } from "../src/pendingsend";

const { TMP, BIN, SOCKETS, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const FRAMES = join(TMP, "frames");
mkdirSync(FRAMES);
symlinkSync(process.execPath, join(BIN, "claude-agent"));
writeFileSync(join(TMP, "ersatz.js"), `const fs = require("node:fs"), path = require("node:path");
const f = path.join(${JSON.stringify(FRAMES)}, process.cwd().split("/").slice(-3).join("_"));
let last = null;
setInterval(() => { let c = ""; try { c = fs.readFileSync(f, "utf8").trimEnd(); } catch {}
  if (c !== last) { last = c; process.stdout.write("\\x1b[H\\x1b[2J" + c + "\\n"); } }, 200);
// roh, damit eine einzelne Taste (die „1“ oder Esc der Freigabe-Tür) ankommt und nicht auf ein Enter wartet
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", (d) => fs.appendFileSync(f + ".getippt", d));
`);
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nexec "${join(BIN, "claude-agent")}" "${join(TMP, "ersatz.js")}"\n`, { mode: 0o755 });

const ENTWURF = "❯ ein Entwurf des Owners\n";
const FERTIG = "⏺ Die Frage ist beantwortet, die Session arbeitet weiter.\n";
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot} in fleet.json`);
  return t;
};
const opened = (a: Answer | undefined): { slot: number; frame: string } => {
  if (a?.status !== 200) throw new Error(`Öffnen schlug fehl: ${JSON.stringify(a)}`);
  return { slot: Number(a.body.slot), frame: join(FRAMES, String(a.body.cwd).split("/").slice(-3).join("_")) };
};
const zeige = (datei: string, text: string) => ({ datei, text, ms: 1500 });
const pause = (ms: number) => ({ until: join(TMP, "gibt-es-nie"), ms });

describe("eine Pane an der Rechte-Frage bekommt nichts getippt", () => {
  test("Postfach und Owner-Tür tippen nichts, solange die Frage steht; danach kommt die Nachricht an", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;

    const r = await life(f, [
      zeige(S.frame, WRITE_FRAGE),                                                                             // 0
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Kurze Frage von der Leitung: wie weit bist du?" }, idempotencyKey: "k1" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 1
      post("/send", { slot: S.slot, text: "vom Owner, während die Frage steht" }),                              // 2
      { ausgabe: S.slot, vorMs: 10_000 },                                                                      // 3: die Pane ist still
      { postfach: true }, { until: getippt, ms: 5000 },                                                        // 4–5
      zeige(S.frame, FERTIG),                                                                                  // 6: beantwortet
      { postfach: true }, { until: getippt, ms: 10_000 },                                                      // 7–8
      post("/send", { slot: S.slot, text: "vom Owner, danach" }),                                               // 9
    ], { FLEET_POSTFACH_FENSTER_SEC: "0" });
    expect(r[1]?.status).toBe(200);
    expect(r[2]?.status).toBe(409);
    expect(String(r[2]?.body.error)).toContain("gate=blocked-screen: claude permission question — nothing typed");
    expect(r[5]?.status).toBe(408);
    expect(r[8]?.status).toBe(200);
    expect(r[9]?.status).toBe(200);
    const text = existsSync(getippt) ? readFileSync(getippt, "utf8") : "";
    expect(text).toContain("Kurze Frage von der Leitung: wie weit bist du?");
    expect(text).toContain("vom Owner, danach");
    expect(text).not.toContain("während die Frage steht");
  }, LIFE_DEADLINE_MS * 3);

  // Eine Nachricht, die hinter einem Entwurf geparkt wurde, fragt canDeliver nicht mehr (tickParkedSends): steht inzwischen
  // die Frage auf dem Schirm, darf auch sie nicht tippen (die Prüfung in sendText); ist die Frage beantwortet, kommt sie an.
  test("eine geparkte Nachricht tippt nicht in die Frage, die inzwischen steht, und kommt nach der Antwort an", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;

    const r = await life(f, [
      zeige(S.frame, ENTWURF),                                                                                 // 0
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Geparkte Frage von der Leitung." }, idempotencyKey: "k2" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 1
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, pause(2000),                                     // 2–4: geparkt hinter dem Entwurf
      zeige(S.frame, WRITE_FRAGE), { geparkt: true }, { until: getippt, ms: 3000 },                            // 5–7
      zeige(S.frame, FERTIG), { geparkt: true }, { until: getippt, ms: 8000 },                                 // 8–10
    ], { FLEET_POSTFACH_FENSTER_SEC: "0", FLEET_AUTOS_TICK_MS: "250" });
    expect(r[1]?.status).toBe(200);
    expect(r[7]?.status).toBe(408);
    expect(r[10]?.status).toBe(200);
    expect(readFileSync(getippt, "utf8")).toContain("Geparkte Frage von der Leitung.");
    // sie lief wirklich über den Parkweg: geparkt hinter dem Entwurf (die Zustellung danach belegt `.getippt`). Die
    // Schlusszeile des Parkens kommt, wenn das Parken vor dem Ende dieses Lebens schloss: das Leben wartet seit
    // persist.ts#eventsWritten auf seine Ereigniszeilen, also darf sie dastehen, aber nach der ersten
    const rows = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string; slot?: number; phase?: string })
      .filter((x) => x.slot === S.slot && x.event === "send_parked");
    expect([["entry"], ["entry", "end"]]).toContainEqual(rows.map((x) => String(x.phase)));
  }, LIFE_DEADLINE_MS * 3);

  // Was dort getippt wird, startet neue Sitzungen in seiner Liste (Auftrag 7: 40 Irrläufer). Der gemessene Schirm, in einer echten Pane.
  test("eine Pane in Claude Codes Agentenansicht bekommt nichts getippt; danach kommt die Nachricht an", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;
    const r = await life(f, [
      zeige(S.frame, AGENTENSICHT),                                                                            // 0
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Frage an die Ansicht." }, idempotencyKey: "k-ansicht" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 1
      post("/send", { slot: S.slot, text: "vom Owner, in der Ansicht" }),                                       // 2
      { ausgabe: S.slot, vorMs: 10_000 },                                                                      // 3
      { postfach: true }, { until: getippt, ms: 5000 },                                                        // 4–5
      zeige(S.frame, FERTIG),                                                                                  // 6
      { postfach: true }, { until: getippt, ms: 10_000 },                                                      // 7–8
    ], { FLEET_POSTFACH_FENSTER_SEC: "0" });
    expect(r[1]?.status).toBe(200);
    expect(r[2]?.status).toBe(409);
    expect(String(r[2]?.body.error)).toBe("gate=blocked-screen: claude agent view — nothing typed");
    expect(sendFailureMessage(409, r[2]?.body)).toBe("The session is in Claude Code's agent view — press Esc in the terminal to bring it back; nothing was typed");
    expect(r[5]?.status).toBe(408);
    expect(r[8]?.status).toBe(200);
    const text = readFileSync(getippt, "utf8");
    expect(text).toContain("Frage an die Ansicht.");
    expect(text).not.toContain("vom Owner, in der Ansicht");
  }, LIFE_DEADLINE_MS * 3);

  // Abnahme f4b37685e: am Handy stellt das Board das Fenster schmal, und Claude Code (Ink) bricht die Frage dann selbst um,
  // mit echtem Zeilenumbruch, den -J nicht zusammenfügt. Hier der GEMESSENE Schirm (40 Spalten, claude 2.1.308) in einer
  // 40 Spalten breiten Pane. Er trägt oben die eigene Auftragszeile mit ❯ in Spalte 0, die Fleet als Entwurf läse — darum
  // prüft der Test den GRUND: die Owner-Tür sagt blocked-screen (nicht „[Zitat entfernt]“), und der Postfach-Takt
  // versucht gar nichts (keine send-Zeile, nichts geparkt). Der Warte-Hinweis nennt die ganze Frage. Das Eingabefeld des
  // Boards zeigt für die abgewiesene Sendung den Satz aus src/pendingsend.ts.
  test("der gemessene, von Ink umbrochene Schirm in 40 Spalten: nichts getippt, der Hinweis nennt die ganze Frage", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;
    const tmux = (...args: string[]) => Bun.spawnSync(["tmux", "-L", f.sock, ...args], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
    expect(tmux("resize-window", "-t", `s${S.slot}`, "-x", "40", "-y", "40").exitCode).toBe(0);

    const r = await life(f, [
      zeige(S.frame, SCHMAL_FRAGE),                                                                            // 0
      post("/send", { slot: S.slot, text: "1" }),                                                              // 1: die „1“ im Eingabefeld
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Frage von der Leitung an die schmale Pane." }, idempotencyKey: "k3" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 2
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, { until: getippt, ms: 5000 },                    // 3–5
      { warte: 0 }, { warte: 180_000 },                                                                        // 6–7
    ], { FLEET_POSTFACH_FENSTER_SEC: "0" });
    // die Frage stand wirklich auf zwei Zeilen: auch mit -J steht sie auf keiner ganz
    const schirm = tmux("capture-pane", "-p", "-J", "-t", `s${S.slot}`).stdout.toString();
    expect(schirm).toContain(" Do you want to create");
    expect(schirm).not.toContain("Do you want to create 2026-10-22-lang.md?");
    expect(r[1]?.status).toBe(409);
    expect(String(r[1]?.body.error)).toBe("gate=blocked-screen: claude permission question — nothing typed");
    // UI-Abnahme 22.10.: der Satz nennt die Tasten und steht 6 s; die übrigen Toasts behalten ihre Dauer
    const satz = sendFailureMessage(409, r[1]?.body);
    expect(satz).toBe("The session waits at a permission question — answer it in the terminal (1 or Esc); nothing was typed");
    expect(sendFailureToastMs(satz)).toBe(6000);
    // …die Vertrauensfrage ebenso (fremdes-repo-rund, Punkt 3): ihr Satz nennt die Wahl und ist am Telefon genauso lang
    expect(sendFailureToastMs(sendFailureMessage(409, { error: "gate=blocked-screen: claude trust dialog — nothing typed",
      receipt: { delivery: "refused" } }))).toBe(6000);
    expect(sendFailureToastMs(sendFailureMessage(400, { error: "slot not active" }))).toBeUndefined();
    expect(r[2]?.status).toBe(200);
    expect(r[5]?.status).toBe(408);
    expect(existsSync(getippt)).toBe(false);
    const rows = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string; slot?: number; path?: string });
    expect(rows.filter((x) => x.slot === S.slot && (x.event === "send_parked" || (x.event === "send" && x.path === "postfach")))).toEqual([]);
    expect((r[7]?.body.geschrieben as unknown[] | undefined)?.length).toBe(1);
    const hinweis = ((persisted(f).messages as { entries?: { payload: { text: string } }[] } | undefined)?.entries ?? [])
      .find((m) => m.payload.text.startsWith("[fleet · waiting notice]"));
    expect(hinweis?.payload.text).toContain('"Create file · Do you want to create 2026-10-22-lang.md?"');
  }, LIFE_DEADLINE_MS * 3);

  // Prüfung 8, 5.11.: dieser Schirm, ein Sitz mit Titel an der Rechte-Frage und kein Prompt in der Pane, wurde auf main getippt: Enter wählte „1. Yes“, die Datei entstand.
  test("ein Sitz mit Titel trägt unter dem Dialog eine Regel: Owner-Tür und Postfach tippen trotzdem nichts", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;
    const r = await life(f, [
      zeige(S.frame, `${WRITE_FRAGE.trimEnd()}\n${"─".repeat(60)} pruef acht ─\n`),                            // 0
      post("/send", { slot: S.slot, text: "vom Owner, während die Frage steht" }),                              // 1
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Frage von der Leitung an den Sitz mit Titel." }, idempotencyKey: "k-titel" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 2
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, { until: getippt, ms: 5000 },                    // 3–5
    ], { FLEET_POSTFACH_FENSTER_SEC: "0" });
    expect(r[1]?.status).toBe(409);
    expect(String(r[1]?.body.error)).toBe("gate=blocked-screen: claude permission question — nothing typed");
    expect(r[2]?.status).toBe(200);
    expect(r[5]?.status).toBe(408);
    expect(existsSync(getippt)).toBe(false);
  }, LIFE_DEADLINE_MS * 3);

  // Prüfung 8, 5.11. (k2-main.log): „Exit plan mode?“ hat keine Tastenleiste; auf main holten Owner-Tür und Postfach den Sitz aus dem Plan-Modus.
  test("„Exit plan mode?“ ohne Prompt auf dem Schirm: Owner-Tür und Postfach tippen nichts, danach kommt die Nachricht an", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;
    const r = await life(f, [
      zeige(S.frame, `  80\n\n${"─".repeat(90)}\n Exit plan mode?\n\n  Claude wants to exit plan mode\n\n  ❯ 1. Yes, and switch to default (ask each time) for this session\n    2. No\n`), // 0
      post("/send", { slot: S.slot, text: "vom Owner, während die Frage steht" }),                              // 1
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Frage von der Leitung an den Sitz im Plan-Modus." }, idempotencyKey: "k-plan" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 2
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, { until: getippt, ms: 5000 },                    // 3–5
      zeige(S.frame, FERTIG),                                                                                  // 6
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, { until: getippt, ms: 8000 },                    // 7–9
    ], { FLEET_POSTFACH_FENSTER_SEC: "0" });
    expect(r[1]?.status).toBe(409);
    expect(String(r[1]?.body.error)).toBe("gate=blocked-screen: claude permission question — nothing typed");
    expect(sendFailureMessage(409, r[1]?.body)).toBe("The session waits at a permission question — answer it in the terminal (1 or Esc); nothing was typed");
    expect(r[2]?.status).toBe(200);
    expect(r[5]?.status).toBe(408);
    expect(r[9]?.status).toBe(200);
    expect(readFileSync(getippt, "utf8")).toContain("Frage von der Leitung an den Sitz im Plan-Modus.");
  }, LIFE_DEADLINE_MS * 3);

  // Owner 22.10. 08:30: der Öffner (oder die Orchestratorin) gibt eine wartende Frage BEWUSST frei oder lehnt ab. Bewusst
  // heißt (Abnahme 76c28e2a2): erst den ganzen Dialog lesen (GET, mit Befehl), dann mit dessen Kennung wählen; ein anderer
  // Dialog — dieselbe Frage mit anderem Befehl — bekommt nichts getippt. Die Orchestratorin auch bei Sitzen ohne Öffner (Owner 30.10.).
  test("die Freigabe-Tür: lesen, an den Dialog gebunden, Öffner, und die Orchestratorin auch bei Sitzen ohne Öffner", async () => {
    const f = fixture();
    const ORCH = 9;
    const [, lead, , fremd, orch] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" }),
      post("/api/branches", { repo: f.repo, name: "Fremd" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/fremd" }),
      post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" })],
    // the Orchestratorin's open waits for her pane's input line before it types her card (boot grace 4 s + READY_WAIT_MS 20 s);
    // this stand-in shows none, so with the defaults the open alone took 24 s and the life ended at the testkit's 30 s on the Mac.
    // Her card is not this test's subject: short waits, the same outcome (no card), well inside the life
    { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "1000" });
    const L = opened(lead), F = opened(fremd);
    expect(orch?.status).toBe(200);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;
    const RM = BASH_FRAGE.replace(/^ mkdir -p sub && touch sub\/x\.txt$/m, " rm -rf ~/claude-fleet");
    const lies = (von: number, slot: number) => ({ method: "GET", path: `/api/self/rueckfrage?slot=${slot}`, token: null, self: tokenOf(f, von) });
    const tuer = (von: number, body: Record<string, unknown>) => ({ ...post("/api/self/rueckfrage", body), token: null, self: tokenOf(f, von) });

    const r = await life(f, [
      zeige(S.frame, BASH_FRAGE),                                                                              // 0
      lies(L.slot, S.slot),                                                                                    // 1: der Öffner liest
      lies(F.slot, S.slot),                                                                                    // 2: fremd
      tuer(F.slot, { slot: S.slot, kennung: "$1.kennung", wahl: "freigeben" }),                                // 3: fremd
      tuer(S.slot, { slot: S.slot, kennung: "$1.kennung", wahl: "freigeben" }),                                // 4: der Sitz selbst
      tuer(L.slot, { slot: S.slot, kennung: "$1.kennung", wahl: "vielleicht" }),                               // 5
      tuer(L.slot, { slot: S.slot, kennung: "$1.kennung", wahl: "freigeben" }),                                // 6: „1“
      zeige(S.frame, RM),                                                                                      // 7: die nächste Bash-Frage
      tuer(L.slot, { slot: S.slot, kennung: "$1.kennung", wahl: "freigeben" }),                                // 8: alte Kennung
      lies(ORCH, S.slot),                                                                                      // 9: Orchestratorin, Sitz mit Öffner
      tuer(ORCH, { slot: S.slot, kennung: "$9.kennung", wahl: "ablehnen" }),                                   // 10: Esc
      zeige(F.frame, BASH_FRAGE),                                                                              // 11: Sitz ohne Öffnerin
      lies(ORCH, F.slot), tuer(ORCH, { slot: F.slot, kennung: "$12.kennung", wahl: "freigeben" }),             // 12–13: die Orchestratorin darf, der Sitz hat keine Öffnerin
      zeige(S.frame, FERTIG), tuer(L.slot, { slot: S.slot, kennung: "$9.kennung", wahl: "freigeben" }),        // 14–15
      pause(800),
    ]);
    expect(r[1]?.status).toBe(200);
    expect(r[1]?.body).toMatchObject({ slot: S.slot, frage: "Bash command · Do you want to proceed?" });
    expect(String(r[1]?.body.dialog)).toContain("mkdir -p sub && touch sub/x.txt");
    expect([2, 3, 4, 5, 6].map((k) => r[k]?.status)).toEqual([409, 409, 409, 400, 200]);
    expect(r[8]?.status).toBe(409);
    expect(String(r[8]?.body.error)).toBe("another dialog is on screen: „Bash command · Do you want to proceed?“ — read it again with GET (a resized pane redraws it too) — nothing typed");
    // Abnahme ca46648f5: keine 409-Antwort nennt eine Kennung — mit ihr ließe sich ohne Lesen freigeben
    for (const a of r.filter((x) => x.status === 409)) expect(JSON.stringify(a.body)).not.toMatch(/[0-9a-f]{16}/);
    expect(String(r[9]?.body.dialog)).toContain("rm -rf ~/claude-fleet");
    expect(r[9]?.body.kennung).not.toBe(r[1]?.body.kennung);
    expect(r[10]?.status).toBe(200);
    expect([r[12]?.status, r[13]?.status]).toEqual([200, 200]);
    expect(r[15]?.status).toBe(409);
    expect(String(r[15]?.body.error)).toBe("no permission question on screen — nothing typed");
    expect(readFileSync(getippt, "utf8")).toBe("1\x1b");
    expect(readFileSync(`${F.frame}.getippt`, "utf8")).toBe("1");
    const rows = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string; slot?: number; detail?: string })
      .filter((x) => x.event === "rueckfrage_antwort" && x.slot === S.slot).map((x) => x.detail);
    expect(rows).toContain(`freigeben by slot ${L.slot} (opener) kennung=${String(r[1]?.body.kennung)}: Bash command · Do you want to proceed?`);
    expect(rows).toContain(`ablehnen by slot ${ORCH} (orchestrator) kennung=${String(r[9]?.body.kennung)}: Bash command · Do you want to proceed?`);
  }, LIFE_DEADLINE_MS * 3);

  // Owner 30.10.: gibt es keine Orchestratorin, bleibt die Tür für einen Sitz ohne Öffner zu: ihn sieht nur der Owner
  test("ohne Orchestratorin lässt die Tür einen Sitz ohne Öffner niemandem offen, und es wird nichts getippt", async () => {
    const f = fixture();
    const [, lead, , frei] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" }),
      post("/api/branches", { repo: f.repo, name: "Frei" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/frei" })]);
    const L = opened(lead), F = opened(frei);
    const r = await life(f, [zeige(F.frame, BASH_FRAGE),
      { method: "GET", path: `/api/self/rueckfrage?slot=${F.slot}`, token: null, self: tokenOf(f, L.slot) },
      { ...post("/api/self/rueckfrage", { slot: F.slot, kennung: "0123456789abcdef", wahl: "freigeben" }), token: null, self: tokenOf(f, L.slot) },
      pause(500)]);
    expect([r[1]?.status, r[2]?.status]).toEqual([409, 409]);
    expect(existsSync(`${F.frame}.getippt`)).toBe(false);
  }, LIFE_DEADLINE_MS * 3);

  // Ablösung der Orchestratorin, Schritt (a): wer die Adresse hält (mail.relay), liest und beantwortet die Frage eines Sitzes ohne Öffner wie bisher sie;
  // fleet.doors öffnet diese Tür nicht
  test("ein Sitz mit mail.relay liest und beantwortet die Frage eines Sitzes ohne Öffner, einer mit fleet.doors nicht", async () => {
    const f = fixture();
    const [, halter, , tueren, , frei] = await life(f, [post("/api/branches", { repo: f.repo, name: "Halter" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/halter" }),
      post("/api/branches", { repo: f.repo, name: "Tueren" }), post("/api/branches/open", { repo: f.repo, branch: "branch/tueren" }),
      post("/api/branches", { repo: f.repo, name: "Frei" }), post("/api/branches/open", { repo: f.repo, branch: "branch/frei" })]);
    const H = opened(halter), T = opened(tueren), F = opened(frei);
    const lies = (von: number) => ({ method: "GET", path: `/api/self/rueckfrage?slot=${F.slot}`, token: null, self: tokenOf(f, von) });
    const tuer = (von: number, kennung: string) => ({ ...post("/api/self/rueckfrage", { slot: F.slot, kennung, wahl: "freigeben" }), token: null, self: tokenOf(f, von) });
    const r = await life(f, [post(`/api/slots/${H.slot}/rechte`, { grant: ["mail.relay"] }), post(`/api/slots/${T.slot}/rechte`, { grant: ["fleet.doors"] }),
      zeige(F.frame, BASH_FRAGE), lies(T.slot), tuer(T.slot, "0123456789abcdef"),                           // 2–4
      lies(H.slot), tuer(H.slot, "$5.kennung"), pause(800)]);                                                // 5–6
    expect([r[0]?.status, r[1]?.status]).toEqual([200, 200]);
    expect([r[3]?.status, r[4]?.status, r[5]?.status, r[6]?.status]).toEqual([409, 409, 200, 200]);
    expect(String(r[3]?.body.error)).toContain("only the seat's opener, or the holder of the Orchestrator address");
    expect(readFileSync(`${F.frame}.getippt`, "utf8")).toBe("1");
  }, LIFE_DEADLINE_MS * 3);

  // Folgestück 30.10. (R5): steht die Orchestratorin selbst an einer Frage, antwortet ihr die Tür nicht zu sich selbst — der Owner antwortet
  test("die Orchestratorin fragt die Tür nach sich selbst: 409, nichts getippt", async () => {
    const f = fixture();
    const ORCH = 9;
    const [orch] = await life(f, [post(`/api/slots/${ORCH}/open`, { cwd: f.repo, label: "🎛 Orchestratorin" })]);
    expect(orch?.status).toBe(200);
    const frame = join(FRAMES, String(orch?.body.cwd).split("/").slice(-3).join("_"));
    const self = tokenOf(f, ORCH);
    const r = await life(f, [zeige(frame, BASH_FRAGE),
      { method: "GET", path: `/api/self/rueckfrage?slot=${ORCH}`, token: null, self },
      { ...post("/api/self/rueckfrage", { slot: ORCH, kennung: "0123456789abcdef", wahl: "freigeben" }), token: null, self }, pause(500)]);
    expect([r[1]?.status, r[2]?.status]).toEqual([409, 409]);
    expect(String(r[1]?.body.error)).toContain("no other live session");
    expect(existsSync(`${frame}.getippt`)).toBe(false);
  }, LIFE_DEADLINE_MS * 3);

  // Abnahme ca46648f5: ein Dialog, höher als die Pane (ein 40-Zeilen-Befehl in 30 Zeilen), verliert oben seinen Anfang;
  // dann gibt es nichts zu lesen und nichts zu binden, GET und POST antworten 409 mit dem Grund, nichts getippt
  test("ein Dialog, höher als die Pane, wird weder gezeigt noch freigegeben", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const tmux = (...args: string[]) => Bun.spawnSync(["tmux", "-L", f.sock, ...args], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
    expect(tmux("resize-window", "-t", `s${S.slot}`, "-x", "100", "-y", "30").exitCode).toBe(0);
    const hoch = [`${"─".repeat(60)}`, " Bash command", " Run a long script", "╌".repeat(60), " rm -rf ~/claude-fleet",
      ...Array.from({ length: 40 }, (_, i) => ` echo zeile ${i}`), "╌".repeat(60), " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "",
      " Esc to cancel · Tab to amend"].join("\n");
    const zuHoch = "the dialog is taller than the pane — its top is not on screen, so it cannot be read whole or bound; answer it in the terminal or widen the pane and read again";
    const r = await life(f, [
      zeige(S.frame, hoch),
      { method: "GET", path: `/api/self/rueckfrage?slot=${S.slot}`, token: null, self: tokenOf(f, L.slot) },
      { ...post("/api/self/rueckfrage", { slot: S.slot, kennung: "0123456789abcdef", wahl: "freigeben" }), token: null, self: tokenOf(f, L.slot) },
      pause(500),
    ]);
    expect(tmux("capture-pane", "-p", "-J", "-t", `s${S.slot}`).stdout.toString()).not.toContain("rm -rf");
    expect([r[1]?.status, r[1]?.body.error]).toEqual([409, zuHoch]);
    expect([r[2]?.status, r[2]?.body.error]).toEqual([409, `${zuHoch} — nothing typed`]);
    expect(existsSync(`${S.frame}.getippt`)).toBe(false);
  }, LIFE_DEADLINE_MS * 3);

  // Abnahme 9d7f7d588: in copy-mode schluckt tmux die Taste; die Tür sagt dann nicht ok, sondern 409 mit Grund
  test("eine Pane in copy-mode bekommt keine Taste, und die Tür sagt nicht ok", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const tmux = (...args: string[]) => Bun.spawnSync(["tmux", "-L", f.sock, ...args], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
    const self = tokenOf(f, L.slot);
    const [, gelesen] = await life(f, [zeige(S.frame, BASH_FRAGE), { method: "GET", path: `/api/self/rueckfrage?slot=${S.slot}`, token: null, self }]);
    expect(gelesen?.status).toBe(200);
    expect(tmux("copy-mode", "-t", `s${S.slot}`).exitCode).toBe(0);
    const [antwort] = await life(f, [{ ...post("/api/self/rueckfrage", { slot: S.slot, kennung: gelesen?.body.kennung, wahl: "freigeben" }), token: null, self }, pause(500)]);
    expect(antwort?.status).toBe(409);
    expect(String(antwort?.body.error)).toBe("the pane is in copy mode (someone is scrolling it) — leave copy mode, then read again — nothing typed");
    expect(existsSync(`${S.frame}.getippt`)).toBe(false);
  }, LIFE_DEADLINE_MS * 3);

  // Mangel 291 (Z 302): ein gebündelter Eintrag an einer blockierenden Anzeige wird gehalten (delivery_bundle_refused),
  // nicht verworfen (delivery_bundle_dropped), und kommt nach der Antwort ohne erneutes Einreihen an.
  test("ein gebündelter Eintrag an der Rechte-Frage wird gehalten statt verworfen und kommt nach der Antwort an", async () => {
    const f = fixture();
    const [, lead] = await life(f, [post("/api/branches", { repo: f.repo, name: "Leitung" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/leitung" })]);
    const L = opened(lead);
    const [, seat] = await life(f, [post("/api/branches", { repo: f.repo, name: "Sitz" }),
      { ...post("/api/branches/open", { repo: f.repo, branch: "branch/sitz" }), self: tokenOf(f, L.slot) }]);
    const S = opened(seat);
    const getippt = `${S.frame}.getippt`;

    const r = await life(f, [
      post(`/api/slots/${S.slot}/zustellung`, { zustellung: "gebuendelt" }),                                    // 0
      zeige(S.frame, WRITE_FRAGE),                                                                             // 1
      { ...post("/api/self/messages", { to: { kind: "session", slot: S.slot },
        payload: { kind: "text", text: "Gebündelt hinter Frage: muss warten." }, idempotencyKey: "k-buendel-1" }),
        token: null, self: tokenOf(f, L.slot) },                                                               // 2
      { ausgabe: S.slot, vorMs: 10_000 }, { postfach: true }, pause(2500),                                     // 3–5: Bündelfrist (1 s) läuft an der Frage ab
      zeige(S.frame, FERTIG), { until: getippt, enthaelt: "Gebündelt hinter Frage: muss warten.", ms: 8000 },  // 6–7: ohne zweiten Postfach-Takt
    ], { FLEET_POSTFACH_FENSTER_SEC: "0", FLEET_DELIVERY_BUNDLE_SEC: "1" });
    expect([r[0]?.status, r[2]?.status, r[7]?.status]).toEqual([200, 200, 200]);
    expect(readFileSync(getippt, "utf8")).toContain("Gebündelt hinter Frage: muss warten.");
    const rows = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string; slot?: number; reason?: string })
      .filter((x) => x.slot === S.slot && (x.event === "delivery_bundle_refused" || x.event === "delivery_bundle_dropped"));
    expect(rows.some((x) => x.event === "delivery_bundle_refused" && String(x.reason).includes("gate=blocked-screen:"))).toBe(true);
    expect(rows.some((x) => x.event === "delivery_bundle_dropped")).toBe(false);
  }, LIFE_DEADLINE_MS * 3);
});
