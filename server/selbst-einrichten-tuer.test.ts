// EINE SESSION RICHTET IHRE NACHFOLGERIN EIN (server/selbst-einrichten.ts, server/eigene-packs.ts): sie schreibt einen Pack, setzt ihn und
// einen Zweck für ihren nächsten Start und übergibt; die Nachfolgerin hat beides im Systemzusatz, das Board zählt die Steine, und Info → Setup
// zeigt jede neue Zeile als + gegenüber der Vorgängerin (src/start-brief.ts#gegenVorgaengerin). Gemessen an der Zeile, mit der tmux die Pane
// startete, an GET /api/sessions und an der Fassung derselben Session. Die Fixture ist ein fremdes Repo, also eigenes Setup (Bibliothek aus).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gegenVorgaengerin, type Fassung } from "../src/start-brief";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { schreibEigenenPack } from "./eigene-packs";

const { SOCKETS, BIN, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

function startzeile(f: Fixture, cwd: string): string {
  const r = Bun.spawnSync(["tmux", "-L", f.sock, "list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_start_command}"],
    { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  const zeile = r.stdout.toString().split("\n").find((z) => z.startsWith(`${cwd}\t`));
  if (!zeile) throw new Error(`keine Pane in ${cwd}: ${r.stdout.toString()}${r.stderr.toString()}`);
  const z = zeile.slice(cwd.length + 1).replace(/^"|"$/g, "").replace(/\\(.)/g, "$1").replaceAll("'\\''", "'");
  // ...and the seat's start file the line names (server.ts#seatStartDatei): library and purpose stand there
  const datei = /--append-system-prompt-file '([^']+)'/.exec(z)?.[1];
  return datei ? `${z}\n${readFileSync(datei, "utf8")}` : z;
}
// ...and a skill in the occupancy's library folder on that line (claude loads <dir>/.claude/skills of every --add-dir, server.ts#seatSkillsDir)
function skillDatei(zeile: string, id: string): string {
  const dir = /--add-dir '([^']*\/sitz-skills\/[^']+)'/.exec(zeile)?.[1];
  if (!dir) throw new Error(`kein Skill-Ordner auf der Zeile: ${zeile.slice(0, 400)}`);
  return readFileSync(join(dir, ".claude", "skills", id, "SKILL.md"), "utf8");
}
const selfToken = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error("kein Self-Token");
  return t;
};
const als = (self: string, step: ReturnType<typeof post> | ReturnType<typeof get>) => ({ ...step, token: null, self });
const offen = (a: Answer | undefined): void => {
  if (a?.status !== 200 && a?.status !== 201) throw new Error(`Öffnen schlug fehl: ${JSON.stringify(a)}`);
};
const PACK = { id: "mein-agent", useWhen: "Wenn du mit deinem Nutzer an seiner Rezeptsammlung arbeitest.",
  text: "# Mein Agent\n\nDu hilfst bei einer Rezeptsammlung.\nJedes Rezept bekommt eine eigene Datei." };
const ZWECK = "Du bist der Rezept-Agent deines Nutzers.\nDu schreibst kurz und auf Deutsch.";
const kurz = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };

describe("eine Session baut ihre Nachfolgerin", () => {
  test("eine Nachfolge startet jeden gewählten Pack auf dem Weg, den ihre Vorgängerin bekam (Strang 1b, Prüferin D1)", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: ["fleet-doors", "system-concept"] }), "save"]);
    offen(opened);
    // ...read at once: a succession clears the predecessor's skill folder
    const alsSkill = (zeile: string): void => {
      expect(zeile).not.toContain("--- system-concept (");
      expect(skillDatei(zeile, "system-concept").length).toBeGreaterThan(0);
    };
    alsSkill(startzeile(f, f.repo));
    const [nachfolge] = await life(f, [als(selfToken(f, 1), post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    alsSkill(startzeile(f, f.repo));
    expect((persisted(f).slots as Record<string, { bibliothekWege?: unknown }>)["1"]?.bibliothekWege).toEqual({ "fleet-doors": "skill", "system-concept": "skill" });
  }, LIFE_DEADLINE_MS);
  test("Pack schreiben, mit Zweck setzen, übergeben: die Nachfolgerin trägt beides, das Board zählt zwei Steine, Setup zeigt + Zeilen", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo })]);
    offen(opened);
    const self = selfToken(f, 1);
    const [pack, register, gesetzt, fremd, unbekannt, ansicht, neustart] = await life(f, [
      als(self, post("/api/self/packs", PACK)),
      als(self, post("/api/self/packs", { ...PACK, id: "made-with-love" })),
      als(self, post("/api/self/einrichten", { purpose: ZWECK, packs: [PACK.id] })),
      als(self, post("/api/self/einrichten", { model: "claude-opus-5-5" })),
      als(self, post("/api/self/einrichten", { packs: ["gibt-es-nicht"] })),
      als(self, get("/api/self/einrichten")),
      post("/api/slots/1/restart", {})]);
    expect(pack?.status).toBe(200);
    expect(pack?.body.pack).toMatchObject({ id: PACK.id, titel: "Mein Agent" });
    expect(register?.status).toBe(400);
    expect(gesetzt?.status).toBe(200);
    expect(gesetzt?.body.zeilen).toEqual([`+ Pack ${PACK.id}`, "+ Zweck: Du bist der Rezept-Agent deines Nutzers."]);
    expect(fremd?.status).toBe(400);
    expect(String(fremd?.body.error)).toContain("only adds text");
    expect(unbekannt?.status).toBe(400);
    // ein Sitz im eigenen Setup ohne Bibliothekswahl startet ohne Fleets Subagenten, und einrichten nennt keine (Prüfung Bau 6, D3)
    expect(ansicht?.body.naechster).toEqual({ purpose: ZWECK, packs: [PACK.id], ohne: [], subagents: [] });
    // ein Neustart behält den Start dieser Belegung: nichts davon auf der Zeile
    expect(neustart?.status).toBeLessThan(300);
    expect(startzeile(f, f.repo)).not.toContain("PURPOSE (written for you by your predecessor");
    expect(startzeile(f, f.repo)).not.toContain("Du hilfst bei einer Rezeptsammlung.");

    const [nachfolge] = await life(f, [als(self, post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    const zeile = startzeile(f, f.repo);
    // Zeile und Startdatei, Zeile für Zeile: der Zweck wörtlich, der neu gewählte Pack ohne Weg als Skill (Strang CE) — die Zeile
    // trägt seinen Text nicht, die Skill-Datei der Belegung trägt ihn
    for (const teil of ["PURPOSE (written for you by your predecessor in this slot):", ...ZWECK.split("\n")]) expect(zeile).toContain(teil);
    expect(zeile).not.toContain(`--- ${PACK.id} (`);
    expect(zeile).not.toContain("Du hilfst bei einer Rezeptsammlung.");
    const skill = skillDatei(zeile, PACK.id);
    for (const teil of [PACK.useWhen, "Du hilfst bei einer Rezeptsammlung.", "Jedes Rezept bekommt eine eigene Datei."]) expect(skill).toContain(teil);

    const [sessions, fassung, wieder] = await life(f, [get("/api/sessions"), get("/api/slots/1/fassung?anlass=laufend"),
      als(selfToken(f, 1), get("/api/self/einrichten"))]);
    const reihe = (sessions?.body.slots as { id: number; gaveItself?: string[] }[]).find((s) => s.id === 1);
    expect(reihe?.gaveItself).toEqual([PACK.id, "purpose"]);
    expect(wieder?.body.jetzt).toEqual({ purpose: ZWECK, packs: [PACK.id], ohne: [], subagents: [] });
    // Info → Setup: dieselbe Vergleichsfunktion wie das Startfenster, die Vorgängerin an der Stelle von „normal“
    const vorher = fassung?.body.vorgaengerin as Fassung | undefined;
    expect(vorher).toBeTruthy();
    const neu = gegenVorgaengerin(fassung!.body as unknown as Fassung, vorher!, f.repo);
    // der Pack kam als Skill (Strang CE): Setup zeigt ihn als + Zeile unter den Skills, mit seinem Moment
    const pz = neu.find((b) => b.key === `skill:${PACK.id}`), zz = neu.find((b) => b.key === "zweck");
    expect(pz?.zeichen).toBe("+");
    expect(zz?.zeichen).toBe("+");
    expect(pz?.diff?.every((z) => z.z === "+")).toBe(true);
    expect(pz?.diff?.some((z) => z.t.includes(PACK.useWhen))).toBe(true);
    expect(zz?.diff?.map((z) => z.t)).toEqual(["PURPOSE (written for you by your predecessor in this slot):", ...ZWECK.split("\n")]);
  }, LIFE_DEADLINE_MS * 4);

  test("eine Lane richtet sich nicht selbst ein: ihre Karte bestimmt ihren Start", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo })]);
    offen(opened);
    const self = selfToken(f, 1);
    const stand = persisted(f);
    (stand.slots as Record<string, Record<string, unknown>>)["1"]!.worktree = { repo: f.repo, branch: "fleet/lane-probe" };
    await Bun.write(`${f.state}/fleet.json`, JSON.stringify(stand));
    const [lane, laneAnsicht] = await life(f, [als(self, post("/api/self/einrichten", { purpose: ZWECK })), als(self, get("/api/self/einrichten"))]);
    expect(lane?.status).toBe(409);
    // D6 (fix-1): das GET der Ausleihen steht hinter derselben Schwelle wie der POST
    expect(laneAnsicht?.status).toBe(409);
  }, LIFE_DEADLINE_MS * 2);

  // OHNE (Auftrag 5, T5): ein Sitz nimmt einen Pack, den er von selbst bekam, aus dem Start seiner Nachfolgerin; was seine Öffnerin
  // ausdrücklich nannte, bleibt und die Tür antwortet 409. Die Nachfolgerin trägt ihn nicht mehr, und ihr Brief nennt das Wegfallene.
  test("ohne nimmt einen Standardpack aus dem Start der Nachfolgerin; ein von der Öffnerin genannter bleibt mit 409", async () => {
    const f = fixture();
    // ein Sitz mit der Bibliothek an (eigenes Setup: nur mit Wahl): who-it-is-for, working-in-few-calls und working-with-the-owner stehen im Start
    const [a, b] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: true }),
      post("/api/slots/2/open", { cwd: f.repo, bibliothek: ["working-with-the-owner"] })]);
    offen(a); offen(b);
    const [gesetzt, unbekannt, zuviel] = await life(f, [
      als(selfToken(f, 1), post("/api/self/einrichten", { ohne: ["working-with-the-owner"] })),
      als(selfToken(f, 1), post("/api/self/einrichten", { ohne: ["gibt-es-nicht"] })),
      als(selfToken(f, 2), post("/api/self/einrichten", { ohne: ["working-with-the-owner"] }))]);
    expect(gesetzt?.status).toBe(200);
    expect(gesetzt?.body.zeilen).toEqual(["− Pack working-with-the-owner"]);
    // D3 (fix-1): der Start trägt die Id nicht — 409 mit der Id, nicht ein stilles 200 und auch kein 400 mehr
    expect(unbekannt?.status).toBe(409);
    expect(unbekannt?.body.refusal).toBe("ohne-not-carried");
    expect(String(unbekannt?.body.error)).toContain("pack gibt-es-nicht is not in your start");
    // was die Öffnerin ausdrücklich nannte, bleibt
    expect(zuviel?.status).toBe(409);
    expect(String(zuviel?.body.error)).toContain("your opener named pack working-with-the-owner explicitly");
    const [nachfolge] = await life(f, [als(selfToken(f, 1), post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    const zeile = startzeile(f, f.repo);
    const kasten = zeile.split("\n").filter((z) => z.startsWith("--- "));
    expect(kasten.some((z) => z.startsWith("--- working-with-the-owner"))).toBe(false);
    expect(kasten.some((z) => z.startsWith("--- who-it-is-for"))).toBe(true);
    // D5 (fix-1): die Nachfolgerin sieht den schon geltenden Wegfall nicht wieder als neue − Zeile
    const [ansichtNach] = await life(f, [als(selfToken(f, 1), get("/api/self/einrichten"))]);
    expect(ansichtNach?.body.zeilen).toEqual([]);
  }, LIFE_DEADLINE_MS * 4);

  // D1 + D3 (fix-1): ein persönlicher eigener Pack fährt nur, wenn der Sitz ihn selbst ausleihen darf; ohne nimmt nur,
  // was der Start wirklich trägt — die Wahl des Sitzes (hier: eigenes Setup ohne Wahl) und sein Harness zählen.
  test("ein persönlicher Pack fährt nur über einen Sitz, der ihn tragen darf; ohne eine ungetragene Id ist 409", async () => {
    const f = fixture();
    schreibEigenenPack(f.state, { id: "vom-owner", useWhen: "Wenn du mit dem Owner sprichst.", text: "# Vom Owner\n\nWie du mit ihm redest.", personal: true }, "test");
    const [eins, zwei] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }),
      post("/api/slots/2/open", { cwd: f.repo, bibliothek: ["vom-owner"] })]);
    offen(eins); offen(zwei);
    const [abgewiesen, ohneLeer] = await life(f, [
      als(selfToken(f, 1), post("/api/self/einrichten", { packs: ["vom-owner"] })),
      als(selfToken(f, 1), post("/api/self/einrichten", { ohne: ["building-an-agent"] }))]);
    // D1: der Sitz darf den Pack nicht einmal ausleihen — dieselbe 409 wie an der Ausleih-Tür
    expect(abgewiesen?.status).toBe(409);
    expect(abgewiesen?.body.refusal).toBe("personal-not-named");
    // D3: die Bibliothek ist hier aus (eigenes Setup ohne Wahl), der Start trägt den Pack nicht
    expect(ohneLeer?.status).toBe(409);
    expect(ohneLeer?.body.refusal).toBe("ohne-not-carried");
    expect(String(ohneLeer?.body.error)).toContain("pack building-an-agent is not in your start");
    // ein Sitz, den die Öffnung nennt, gibt ihn weiter; seine Nachfolgerin leiht ihn
    const [übergeben] = await life(f, [als(selfToken(f, 2), post("/api/self/einrichten", { packs: ["vom-owner"] }))]);
    expect(übergeben?.status).toBe(200);
    const [nachfolgeZwei] = await life(f, [als(selfToken(f, 2), post("/api/self/succeed", {}))], kurz);
    expect(nachfolgeZwei?.status).toBeLessThan(600);
    const [erbe] = await life(f, [als(selfToken(f, 2), get("/api/self/context/vom-owner"))]);
    expect(erbe?.status).toBe(200);
    expect(JSON.stringify(erbe?.body)).toContain("Wie du mit ihm redest");
  }, LIFE_DEADLINE_MS * 4);

  // EINE AUSLEIHE GEHT ZUR NACHFOLGERIN MIT (Auftrag 5, T6): was diese Belegung ausgeliehen hat, bietet GET an, und der POST
  // übernimmt es wie jeden anderen Pack; der Start der Nachfolgerin trägt ihn.
  test("GET bietet die Ausleihen dieser Belegung an, der POST übernimmt einen, der Start der Nachfolgerin trägt ihn", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo })]);
    offen(opened);
    const self = selfToken(f, 1);
    const LEIHPACK = { id: "mein-leih-pack", useWhen: "Wenn du mich vertrittst.", text: "# Mein Leih Pack\n\nWas ich gelesen habe, reist mit." };
    const [geschrieben, geliehen] = await life(f, [als(self, post("/api/self/packs", LEIHPACK)),
      als(self, get("/api/self/context/mein-leih-pack"))]);
    expect(geschrieben?.status).toBe(200);
    expect(geliehen?.status).toBe(200);
    const [ansicht] = await life(f, [als(self, get("/api/self/einrichten"))]);
    expect(ansicht?.body.ausleihen).toEqual(["mein-leih-pack"]);
    expect(String(ansicht?.body.nimmtMit)).toContain("POST /api/self/einrichten");
    const [übernommen, wieder] = await life(f, [als(self, post("/api/self/einrichten", { packs: ["mein-leih-pack"] })),
      als(self, get("/api/self/einrichten"))]);
    expect(übernommen?.status).toBe(200);
    // was schon für die Nachfolgerin gesetzt ist, wird nicht erneut angeboten
    expect(wieder?.body.ausleihen).toEqual([]);
    const [nachfolge] = await life(f, [als(self, post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    const zeile = startzeile(f, f.repo);
    // eine neue Wahl ohne Weg: der Pack reist als Skill mit (Strang CE), sein Text steht in der Skill-Datei, nicht auf der Zeile
    expect(zeile).not.toContain("--- mein-leih-pack (");
    expect(zeile).not.toContain("Was ich gelesen habe, reist mit.");
    expect(skillDatei(zeile, "mein-leih-pack")).toContain("Was ich gelesen habe, reist mit.");
  }, LIFE_DEADLINE_MS * 4);
});

// EIN HARNESS OHNE FLEETS SYSTEMPROMPT (Owner 26.10.: „[Zitat entfernt]“):
// der Zweck und der Pack der Vorgängerin erreichen die Nachfolgerin im Übergabebrief, je Stein eine + Zeile mit Autor.
describe("einrichten auf einem Harness ohne Fleets Systemprompt", () => {
  test("eine pi-Sitz richtet sich ein; die Nachfolgerin liest Zweck und Pack als + Zeilen mit Autor im Brief", async () => {
    const f = fixture();
    // Der Ersatz-pi muss auf beiden Plattformen als „pi“ gelesen werden (server.ts#paneAgentAt): Linux nimmt den
    // Skriptnamen, macOS den Namen des Interpreter-Links. Ein Link namens pi-bash gibt beiden den Anfang „pi“.
    symlinkSync("/bin/bash", join(BIN, "pi-bash"));
    writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    const PACK = { id: "mein-pi-agent", useWhen: "Wenn du für mich arbeitest.", text: "# Mein Pi Agent\n\nLies die README vor dem ersten Schritt." };
    const ZWECK = "Du arbeitest für mich, nicht für Fleet.";
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi" })]);
    offen(opened);
    const self = selfToken(f, 1);
    const [pack, gesetzt] = await life(f, [als(self, post("/api/self/packs", PACK)),
      als(self, post("/api/self/einrichten", { purpose: ZWECK, packs: [PACK.id, "fleet-doors"], ohne: ["who-it-is-for"] }))]);
    expect(pack?.status).toBe(200);
    expect(gesetzt?.status).toBe(200);
    expect(gesetzt?.body.zeilen).toEqual([`+ Pack ${PACK.id}`, "+ Pack fleet-doors", "− Pack who-it-is-for", "+ Zweck: Du arbeitest für mich, nicht für Fleet."]);
    const [nachfolge, hist] = await life(f, [als(self, post("/api/self/succeed", {})), get("/api/slots/1/history")], kurz);
    expect(nachfolge?.status).toBeLessThan(300);
    const brief = (hist?.body.history as { text: string }[] | undefined)?.at(-1)?.text ?? "";
    for (const teil of ["YOUR PREDECESSOR'S STONES", `+ purpose (author: your predecessor in this slot)`, ZWECK,
      `+ context pack ${PACK.id} (author: your predecessor in this slot)`, PACK.text,
      "+ context pack fleet-doors (author: your predecessor in this slot)", "# Fleet's doors", "POST /api/self/einrichten",
      "− pack who-it-is-for (author: your predecessor in this slot, POST /api/self/einrichten ohne)"]) expect(brief).toContain(teil);
    // ...und die Fassung zeigt denselben Stein mit Autor, damit Info → Setup die + Zeile hat
    const [fassung] = await life(f, [get("/api/slots/1/fassung?anlass=laufend")]);
    const wissen = ((fassung?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
      .find((t) => t.id === "liest")?.abschnitte.filter((a) => a.id === "wissen") ?? [];
    // ...die neu gewählten Packs kamen ohne Weg als Skill (Strang CE): nicht im Start-Block, sondern im Skill-Ordner der Belegung,
    // den pi mit --skill liest (server/datengrenze.test.ts); der Brief oben trägt sie weiter mit Autor (docs/neuaufbau/maengel.md)
    expect(wissen.some((a) => a.text?.includes(PACK.text))).toBe(false);
    const openedAt = (persisted(f).slots as Record<string, { openedAt?: number }>)["1"]?.openedAt;
    const ordner = join(f.state, "sitz-skills", `1-${openedAt}`);
    expect(readFileSync(join(ordner, PACK.id, "SKILL.md"), "utf8")).toContain(PACK.text);
    expect(readFileSync(join(ordner, "fleet-doors", "SKILL.md"), "utf8")).toContain("# Fleet's doors");
  }, LIFE_DEADLINE_MS * 4);

  test("a pi seat preserves its opening purpose, bibliothek and pack ways across succession", async () => {
    const f = fixture();
    if (!existsSync(join(BIN, "pi-bash"))) symlinkSync("/bin/bash", join(BIN, "pi-bash"));
    writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    const purpose = "You are the lead. Delegate implementation to builders.";
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "pi", purpose, bibliothek: ["fleet-doors", "system-concept"] }), "save"]);
    offen(opened);
    const before = (persisted(f).slots as Record<string, { agentMd?: { text?: string }; bibliothek?: unknown; bibliothekWege?: unknown }>)["1"];
    expect(before?.agentMd?.text).toBe(purpose);
    expect(before?.bibliothek).toEqual(["fleet-doors", "system-concept"]);
    expect(before?.bibliothekWege).toEqual({ "fleet-doors": "skill", "system-concept": "skill" });

    const [nachfolge] = await life(f, [als(selfToken(f, 1), post("/api/self/succeed", {})), "save"], kurz);
    expect(nachfolge?.status).toBeLessThan(300);
    const after = (persisted(f).slots as Record<string, { agentMd?: { text?: string }; bibliothek?: unknown; bibliothekWege?: unknown }>)["1"];
    expect(after?.agentMd?.text).toBe(purpose);
    expect(after?.bibliothek).toEqual(["fleet-doors", "system-concept"]);
    expect(after?.bibliothekWege).toEqual({ "fleet-doors": "skill", "system-concept": "skill" });
    const line = startzeile(f, f.repo);
    const file = /--append-system-prompt '([^']+)'/.exec(line)?.[1];
    expect(file).toBeTruthy();
    expect(readFileSync(file!, "utf8")).toContain(purpose);
  }, LIFE_DEADLINE_MS * 4);

  test("a codex seat preserves weglassen.selbstMcp across open and succession and drops claude-only weglassen fields", async () => {
    const f = fixture();
    if (!existsSync(join(BIN, "codex-bash"))) symlinkSync("/bin/bash", join(BIN, "codex-bash"));
    writeFileSync(join(BIN, "codex"), `#!${join(BIN, "codex-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    const env = { ...kurz, FLEET_HARNESS_RESUME: "codex" };
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, harness: "codex", weglassen: { selbstMcp: true, claudeMd: true } }), "save"], env);
    offen(opened);
    const beforeOpenedAt = (persisted(f).slots as Record<string, { openedAt?: number }>)["1"]?.openedAt;
    expect((persisted(f).slots as Record<string, { weglassen?: unknown }>)["1"]?.weglassen).toEqual({ selbstMcp: true });
    expect(startzeile(f, f.repo)).toContain("mcp_servers.fleet-self.command=");

    const [nachfolge] = await life(f, [als(selfToken(f, 1), post("/api/self/succeed", {})), "save"], env);
    expect(nachfolge?.status === 200 || (nachfolge?.status === 500 && !!nachfolge?.body.debt)).toBe(true);
    const afterSlot = (persisted(f).slots as Record<string, { openedAt?: number; weglassen?: unknown }>)["1"];
    expect(afterSlot?.openedAt).not.toBe(beforeOpenedAt);
    expect(afterSlot?.weglassen).toEqual({ selbstMcp: true });
    expect(startzeile(f, f.repo)).toContain("mcp_servers.fleet-self.command=");
  }, LIFE_DEADLINE_MS * 4);
});
