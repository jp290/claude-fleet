// EINRICHTEN „JETZT“ (server/einrichten-jetzt.ts, plan 2 T10): wer es trifft — ein Sitz, der sich mitten in der Arbeit einen Pack gibt und ihn
// im selben Gespräch lesen soll, nicht erst bei seiner Nachfolge. Gemessen an einem echten Testserver mit Ersatz-claude, der seine Zeile
// mitschreibt: die Tür antwortet, die Fassung sagt „nicht wirksam“, bis Fleet nach der Runde neu startet; die neue Zeile setzt das Gespräch
// fort (--resume derselben Id) mit --system-prompt-snapshot off und der Startdatei, die den Pack trägt; danach gilt der Block, und Fleet
// tippt die Zeile, die das sagt. Dazu der Ablauf allein (nachDerRunde) und die reinen Teile der Tür.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { JETZT_AUSSTEHEND, JETZT_GILT, jetztAenderung, jetztGescheitertZeile, jetztMarke, jetztZeile, nachDerRunde, warumNichtAmPrompt, type JetztSchritte } from "./einrichten-jetzt";
import { autorenDesStarts, einrichtenDerTuer, mitJetzt, mitNaechstem, ohneVonDir, SELBST_AUTOR, selbstDerNachfolge, slotSelbstGeladen, zweckBlock, zweckVonDir } from "./selbst-einrichten";
import { bibliothekBeimSpawn, SEAT_START_HEAD } from "./sitz-wissen";
import { slotSpawnFrom } from "./session-start";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";

describe("der Ablauf nach der Runde", () => {
  const schritte = (o: { ruhtAb: number; aktuell?: () => boolean; neustart?: JetztSchritte["neustart"] }) => {
    let uhr = 0;
    const log: string[] = [];
    const d: JetztSchritte = {
      aktuell: o.aktuell ?? (() => true),
      jetzt: () => uhr,
      schlafe: async (ms) => { uhr += ms; log.push(`schlafe ${ms}`); },
      ruht: async () => uhr >= o.ruhtAb ? null : "the turn is still running",
      neustart: o.neustart ?? (async () => { log.push("neustart"); return { ok: true }; }),
      zustellen: async () => { log.push("zeile"); return { ok: true }; },
    };
    return { d, log };
  };
  test("erst die Gnadenfrist, dann warten, bis die Pane ruht, dann Neustart und Zeile — nie mitten in der Runde", async () => {
    const { d, log } = schritte({ ruhtAb: 5_000 });
    expect(await nachDerRunde(d, { gnadeMs: 2_000, taktMs: 1_000, warteMs: 60_000 })).toEqual({ art: "neu", zugestellt: true });
    expect(log).toEqual(["schlafe 2000", "schlafe 1000", "schlafe 1000", "schlafe 1000", "neustart", "zeile"]);
  });
  test("eine andere Belegung oder eine neuere Tür: kein Neustart; eine Runde, die nicht endet: kein Neustart, mit Grund", async () => {
    let n = 0;
    const weg = schritte({ ruhtAb: 0, aktuell: () => ++n < 2 });
    expect((await nachDerRunde(weg.d, { gnadeMs: 10, taktMs: 10, warteMs: 100 })).art).toBe("nicht");
    expect(weg.log).not.toContain("neustart");
    const lang = schritte({ ruhtAb: Infinity });
    const r = await nachDerRunde(lang.d, { gnadeMs: 0, taktMs: 60_000, warteMs: 120_000 });
    expect(r).toEqual({ art: "nicht", grund: "the turn did not end within 2 min — the block holds at the next restart of this occupancy" });
    const kaputt = schritte({ ruhtAb: 0, neustart: async () => ({ ok: false, grund: "the pane is gone or changed" }) });
    expect(await nachDerRunde(kaputt.d, { gnadeMs: 0, taktMs: 1, warteMs: 1 })).toEqual({ art: "nicht", grund: "the pane is gone or changed" });
    expect(kaputt.log).not.toContain("zeile");
  });
});

describe("die reinen Teile der Tür", () => {
  test("wann: jetzt oder naechster, sonst 400; jetzt allein nimmt den gesetzten nächsten Start", () => {
    expect(einrichtenDerTuer({ packs: ["a"], wann: "sofort" }, null)).toMatchObject({ ok: false });
    expect(einrichtenDerTuer({ packs: ["a"] }, null)).toMatchObject({ ok: true, jetzt: false });
    expect(einrichtenDerTuer({ packs: ["a"], wann: "naechster" }, null)).toMatchObject({ ok: true, jetzt: false });
    const gesetzt = mitNaechstem(null, { packs: ["a"], zweck: null, ohne: [] });
    expect(einrichtenDerTuer({ wann: "jetzt" }, gesetzt)).toEqual({ ok: true, jetzt: true, naechster: { packs: ["a"], zweck: null, ohne: [] } });
    expect(einrichtenDerTuer({}, gesetzt)).toMatchObject({ ok: false });
  });
  test("mitJetzt: der Start gilt für diese Belegung, frisch hält die Zeit, eine spätere Tür ohne jetzt behält sie, die Nachfolgerin trägt sie nicht", () => {
    const s = mitJetzt(null, { packs: ["a"], zweck: "Z", ohne: [] }, 42);
    expect(s).toEqual({ jetzt: { packs: ["a"], zweck: "Z", ohne: [] }, naechster: null, neu: ["a", "purpose"], frisch: 42, laeuft: { packs: [], zweck: null, ohne: [] },
      vonDir: ["a", "purpose"] });
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(mitNaechstem(s, { packs: ["a", "b"], zweck: "Z", ohne: [] })?.frisch).toBe(42);
    expect(selbstDerNachfolge(s)?.frisch).toBeUndefined();
    // ein geerbter Pack, den der neue Start nicht mehr trägt, verliert seinen Autor
    const geerbt = { jetzt: { packs: ["x", "y"], zweck: null, ohne: [] }, naechster: null, neu: [], geerbt: { x: "the session in slot 3", y: "the session in slot 3" } };
    expect(mitJetzt(geerbt, { packs: ["x"], zweck: null, ohne: [] }, 7).geerbt).toEqual({ x: "the session in slot 3" });
  });
  test("ein frischer Spawn liest den Block auch im fortgesetzten Gespräch; der Beleg des Spawns trägt die Zeit der Tür", () => {
    const alt = { wirksam: "a".repeat(64), zuletzt: "a".repeat(64), am: 1 };
    expect(bibliothekBeimSpawn(alt, true, "b".repeat(64), null, 2).wirksam).toBe("a".repeat(64));
    expect(bibliothekBeimSpawn(alt, true, "b".repeat(64), null, 2, true).wirksam).toBe("b".repeat(64));
    expect(slotSpawnFrom({ role: "generic", openedAt: 5, frisch: 9 }, 5)).toEqual({ role: "generic", openedAt: 5, frisch: 9 });
    expect(slotSpawnFrom({ role: "generic", openedAt: 5 }, 5)).toEqual({ role: "generic", openedAt: 5 });
  });
  test("die getippte Zeile nennt, was gilt, ohne Anführungszeichen", () => {
    expect(jetztZeile(["+ Pack mein-agent"])).toContain("Your start block holds now: + Pack mein-agent.");
    expect(jetztZeile(["~ Zweck: it's \"x\""])).not.toMatch(/["'`]/);
    expect(jetztZeile(["+ Zweck: The probe word is ALBATROS."])).toContain("The probe word is ALBATROS. Background");
  });
});

describe("die Fix-Runde (Prüfung Bau 7): warten am leeren Prompt, nur was sich ändert, ein Plan, der einen Neustart des Servers übersteht", () => {
  test("D1: eine Frage, eine Auswahl oder Text in der Eingabezeile halten den Neustart an; am leeren Prompt ruht die Pane", () => {
    expect(warumNichtAmPrompt({ blocked: "claude permission question", frage: false, eingabe: null })).toBe("claude permission question on the screen");
    expect(warumNichtAmPrompt({ blocked: null, frage: true, eingabe: "1. Yes" })).toBe("an open question (AskUserQuestion) on the screen");
    expect(warumNichtAmPrompt({ blocked: null, frage: false, eingabe: "halb getippt" })).toBe("text in the composer");
    expect(warumNichtAmPrompt({ blocked: null, frage: false, eingabe: "" })).toBeNull();
    expect(warumNichtAmPrompt({ blocked: null, frage: false, eingabe: null })).toBeNull();
  });
  test("D1: der Ablauf meldet je Takt, worauf er wartet", async () => {
    let uhr = 0;
    const gehoert: (string | null)[] = [];
    await nachDerRunde({ aktuell: () => true, jetzt: () => uhr, schlafe: async (ms) => { uhr += ms; },
      ruht: async () => uhr >= 3 ? null : "an open question (AskUserQuestion) on the screen", wartet: (w) => { gehoert.push(w); },
      neustart: async () => ({ ok: true }), zustellen: async () => ({ ok: true }) }, { gnadeMs: 1, taktMs: 1, warteMs: 100 });
    expect(gehoert).toEqual(["an open question (AskUserQuestion) on the screen", "an open question (AskUserQuestion) on the screen", null]);
  });
  test("D2: nur was sich ändert; ein entfernter Pack ist ein entfernter, der Zweck bleibt, wie er war", () => {
    expect(jetztAenderung({ packs: ["kennwort"], zweck: "ALBATROS" }, { packs: [], zweck: "ALBATROS" }, ["fleet-checker"]))
      .toEqual({ neu: [], entfernt: ["kennwort"], zweck: false, unteragenten: false });
    expect(jetztAenderung({ packs: [], zweck: null }, { packs: ["a"], zweck: "Z", unteragenten: [] }, ["fleet-checker"]))
      .toEqual({ neu: ["a"], entfernt: [], zweck: true, unteragenten: true });
  });
  test("D2: eine zweite Tür vor dem Neustart behält den Start, den das Gespräch liest; der Zustand trägt ihn", () => {
    const eins = mitJetzt({ jetzt: { packs: ["alt"], zweck: null, ohne: [] }, naechster: null, neu: [] }, { packs: ["a"], zweck: null, ohne: [] }, 1);
    expect(eins.laeuft).toEqual({ packs: ["alt"], zweck: null, ohne: [] });
    const zwei = mitJetzt(eins, { packs: ["b"], zweck: null, ohne: [] }, 2, true);
    expect(zwei.laeuft).toEqual({ packs: ["alt"], zweck: null, ohne: [] });
    expect(mitJetzt(zwei, { packs: ["c"], zweck: null, ohne: [] }, 3, false).laeuft).toEqual({ packs: ["b"], zweck: null, ohne: [] });
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(zwei)))).toEqual(zwei);
  });
  test("D7: scheitert der Neustart, nachdem Fleet die Pane beendet hat, oder kommt in ihr kein Agent hoch, ist er gescheitert, nicht neu", async () => {
    const lauf = (n: Awaited<ReturnType<JetztSchritte["neustart"]>>, z: Awaited<ReturnType<JetztSchritte["zustellen"]>>) => nachDerRunde({
      aktuell: () => true, jetzt: () => 0, schlafe: async () => {}, ruht: async () => null, neustart: async () => n, zustellen: async () => z,
    }, { gnadeMs: 0, taktMs: 1, warteMs: 100 });
    expect(await lauf({ ok: false, grund: "the new pane did not read the start", gestoppt: true }, { ok: true })).toEqual({ art: "gescheitert", grund: "the new pane did not read the start" });
    expect(await lauf({ ok: false, grund: "the pane is gone or changed" }, { ok: true })).toEqual({ art: "nicht", grund: "the pane is gone or changed" });
    expect(await lauf({ ok: true }, { ok: false, grund: "pane never showed its ready marker within 3s", lebt: false })).toEqual({ art: "gescheitert", grund: "pane never showed its ready marker within 3s" });
    expect(await lauf({ ok: true }, { ok: false, grund: "send failed" })).toEqual({ art: "neu", zugestellt: false, grund: "send failed" });
    expect(jetztGescheitertZeile({ slot: 4, label: "Probe", grund: "pane never showed\nits ready marker", an: "owner" }))
      .toBe("Slot 4 (Probe): Fleet restarted the pane for POST /api/self/einrichten (wann jetzt), and the restart failed (pane never showed its ready marker). No agent runs in that pane now. Restarting it is the owner's: ↻ on the board, or the owner's door POST /api/slots/4/restart.");
  });
  test("D9: die Zeile an eine Öffnerin nennt keine Tür, die ihr Self-Token nicht hat: der Neustart ist der des Owners", () => {
    const zeile = jetztGescheitertZeile({ slot: 4, label: null, grund: "pane never showed its ready marker", an: "oeffnerin" });
    expect(zeile).toStartWith("Slot 4: Fleet restarted the pane for POST /api/self/einrichten (wann jetzt), and the restart failed (pane never showed its ready marker).");
    expect(zeile).not.toContain("/api/slots/");
    expect(zeile).toContain("Restarting it is the owner's (↻ on the board)");
    expect(zeile).toContain("ask the owner to restart it");
  });
  test("D10: beginnt ein Neustart ein neues Gespräch, liest der Start die Steine wie nach einer Nachfolge; alles andere bleibt", () => {
    const selbst = mitJetzt({ jetzt: { packs: [], zweck: null, ohne: [] }, naechster: null, neu: [] }, { packs: ["mein"], zweck: "MEINS", ohne: [] }, 7);
    expect(autorenDesStarts(selbst)).toEqual({ mein: SELBST_AUTOR });
    const neu = ohneVonDir(selbst);
    expect(autorenDesStarts(neu)).toEqual({});
    expect(zweckBlock("MEINS", zweckVonDir(neu))).toContain("written for you by your predecessor in this slot");
    const { vonDir: _v, ...rest } = selbst;
    expect(neu).toEqual(rest);
    expect(ohneVonDir(neu)).toBe(neu);
  });
  test("D8: nach wann jetzt ist die Session die Autorin ihrer Steine; ihre Nachfolgerin liest „your predecessor“", () => {
    const vorg = { jetzt: { packs: ["von-vorg"], zweck: "VORG", ohne: [] }, naechster: null, neu: ["von-vorg", "purpose"] };
    const eins = mitJetzt(vorg, { packs: ["von-vorg", "mein"], zweck: "VORG", ohne: [] }, 1);
    expect(autorenDesStarts(eins)).toEqual({ mein: SELBST_AUTOR });
    expect(zweckVonDir(eins)).toBe(false);
    const zwei = mitJetzt(eins, { packs: ["mein"], zweck: "MEINS", ohne: [] }, 2);
    expect(zweckVonDir(zwei)).toBe(true);
    expect(zweckBlock("MEINS", zweckVonDir(zwei))).toContain("written by you in this conversation");
    expect(autorenDesStarts(mitNaechstem(zwei, { packs: [], zweck: null, ohne: [] }))).toEqual({ mein: SELBST_AUTOR });
    expect(slotSelbstGeladen(JSON.parse(JSON.stringify(zwei)))).toEqual(zwei);
    const nachfolge = selbstDerNachfolge(zwei);
    expect(autorenDesStarts(nachfolge)).toEqual({});
    expect(zweckVonDir(nachfolge)).toBe(false);
    expect(zweckBlock("MEINS", zweckVonDir(nachfolge))).toContain("written for you by your predecessor in this slot");
  });
  test("D3: ohne geplanten Neustart verspricht die Marke ihn nicht, sondern sagt, wann der Block gilt", () => {
    expect(jetztMarke({ geplant: true, warum: null, grund: null })).toBe(JETZT_AUSSTEHEND);
    expect(jetztMarke({ geplant: true, warum: "the turn is still running", grund: null })).toContain("Fleet wartet: the turn is still running");
    const nicht = jetztMarke({ geplant: false, warum: null, grund: "the turn did not end within 120 min" });
    expect(nicht).not.toContain("sobald die laufende Runde endet");
    expect(nicht).toContain("the turn did not end within 120 min");
    expect(nicht).toContain("beim nächsten Neustart dieser Belegung");
  });
});

const { SOCKETS, BIN, PROJECTS, fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);
// ein Ersatz-claude, der jede Zeile mitschreibt und Claudes Eingabezeile ❯ zeigt (dann tippt Fleet hinein), und den Fleets Lebensprobe für
// einen Agenten hält
const ZEILEN = join(BIN, "..", "claude-zeilen.log");
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
// ...und der auf einen Schalter hin eine Frage zeigt (MODUS/frage: ein AskUserQuestion-Dialog, dessen Marke in Spalte 0 steht), bis der Test
// ihn wegnimmt. Eine laufende Runde lässt sich hier nicht zeigen: der Testserver hält jede Pane für still (server/nachbar.drive.ts).
// Ein Ersatz, dessen Pane Fleet beim Neustart schließt, lebt weiter (gemessen: bis zu fünf zugleich), und mit einer gemeinsamen Marke nahm er der
// neuen Pane die Frage weg (D1/D2 rot in sechs von sieben Läufen der ganzen Datei). Darum merkt sich jeder Ersatz selbst, ob er die Frage
// zeigt (.gezeigt-<pid>), schreibt seine pid und die seiner Schleife in MODUS/pids, und jeder Fall beendet nach sich, was er gestartet hat.
const MODUS = join(BIN, "..", "modus");
mkdirSync(MODUS, { recursive: true });
const DIALOG = "\\033[2J\\033[H Shall I go on with the export?\\n\\n❯ 1. Yes\\n  2. No\\n\\nEnter to select · ↑/↓ to navigate · Esc to cancel\\n";
// ...und auf MODUS/stumm nie seine Eingabezeile zeigt: so sieht eine Pane aus, in der nach dem Neustart kein Agent hochkam (D7)
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho "$*" >> "${ZEILEN}"\necho bereit\nif [ -f "${MODUS}/stumm" ]; then echo stumm; else echo "❯ "; fi\n`
  + `( while :; do\n`
  + `  if [ -f "${MODUS}/frage" ] && [ ! -f "${MODUS}/.gezeigt-$$" ]; then printf '${DIALOG}'; touch "${MODUS}/.gezeigt-$$"; fi\n`
  + `  if [ ! -f "${MODUS}/frage" ] && [ -f "${MODUS}/.gezeigt-$$" ]; then rm -f "${MODUS}/.gezeigt-$$"; printf '\\033[2J\\033[H❯ \\n'; fi\n`
  + `  sleep 0.2\ndone ) &\n`
  + `echo "$$ $!" >> "${MODUS}/pids"\n`
  + `exec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });

// JEDER FALL BEENDET, WAS ER STARTET: vor ihm ist der Schalter leer, nach ihm lebt kein Ersatz und keine Schleife mehr (gezählt, nicht vermutet)
// ...und nur, solange die pid noch ein Ersatz dieses Laufs ist (sein Befehl nennt BIN): eine wiederverwendete pid gehört einem fremden Prozess
const lebt = (pid: number): boolean => Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)]).stdout.toString().includes(BIN);
beforeEach(() => { for (const n of readdirSync(MODUS)) rmSync(join(MODUS, n), { force: true }); });
afterEach(async () => {
  const datei = join(MODUS, "pids");
  const pids = existsSync(datei) ? readFileSync(datei, "utf8").split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  for (const pid of pids.filter(lebt)) { try { process.kill(pid, "SIGTERM"); } catch { /* schon beendet */ } }
  for (const ende = Date.now() + 3_000; pids.some(lebt) && Date.now() < ende;) await Bun.sleep(50);
  for (const pid of pids.filter(lebt)) { try { process.kill(pid, "SIGKILL"); } catch { /* schon beendet */ } }
  await Bun.sleep(50);
  expect(pids.filter(lebt)).toEqual([]);
  for (const n of readdirSync(MODUS)) rmSync(join(MODUS, n), { force: true });
});

const selfToken = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error("kein Self-Token");
  return t;
};
const als = (self: string, step: ReturnType<typeof post> | ReturnType<typeof get>) => ({ ...step, token: null, self });
const PACK = { id: "jetzt-probe", useWhen: "Wenn du an der Probe arbeitest.", text: "# Jetzt-Probe\n\nDas Losungswort ist KORMORAN." };
const env = { FLEET_MERGE_IDLE_MS: "500", FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "3000" };
type Abschnitt = { key?: string; titel?: string; text?: string; grund?: string };
const packAbschnitt = (a: Answer | undefined): Abschnitt | undefined =>
  ((a?.body.teile as { abschnitte?: Abschnitt[] }[] | undefined) ?? []).flatMap((t) => t.abschnitte ?? []).find((x) => x.text?.includes("KORMORAN"));

describe("die Tür an einem echten Server", () => {
  test("wann jetzt: Fassung „nicht wirksam“, dann der Neustart im selben Gespräch mit dem Schalter, dann gilt der Block, und die Zeile steht in der Pane", async () => {
    const f = fixture();
    const [opened] = await life(f, [post("/api/slots/1/open", { cwd: f.repo })], env);
    expect(opened?.status).toBeLessThan(300);
    const sid = (persisted(f).slots as Record<string, { sessionId?: string }>)["1"]?.sessionId;
    expect(sid).toBeTruthy();
    // das Gespräch gibt es: Claude Code hätte sein Transkript geschrieben, und nur dann setzt Fleet es fort
    const proj = join(PROJECTS, f.repo.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, `${sid}.jsonl`), "{}\n");
    const self = selfToken(f, 1);
    const [pack, gesetzt, vorher, neu, nachher, ansicht, nochmal] = await life(f, [
      als(self, post("/api/self/packs", PACK)),
      als(self, post("/api/self/einrichten", { packs: [{ id: PACK.id, way: "start" }], wann: "jetzt" })),
      get("/api/slots/1/fassung?anlass=laufend"),
      // gewartet auf das Zeichen des Servers, nicht auf das des Ersatzes: der Ersatz schreibt seine Zeile, sobald tmux ihn startet, der Server
      // vermerkt den Spawn (Slot.spawn.frisch, das „nicht wirksam“ löscht) erst, wenn tmux new-session zurückkam; unter Last las die Fassung
      // dazwischen. Die Zeile „restarted“ im Audit steht nach dem Spawn, dem gehaltenen Start und der getippten Zeile.
      { until: join(f.state, "audit.jsonl"), ms: 30_000, enthaelt: '"detail":"restarted' },
      get("/api/slots/1/fassung?anlass=laufend"),
      als(self, get("/api/self/einrichten")),
      als(self, post("/api/self/einrichten", { wann: "jetzt" })),
      { until: join(f.state, "nie-da"), ms: 2_500 },
    ], env);
    expect(pack?.status).toBe(200);
    expect(gesetzt?.status).toBe(200);
    expect(gesetzt?.body).toMatchObject({ zeilen: [`+ Pack ${PACK.id}`], gilt: JETZT_GILT, jetzt: { packs: [PACK.id] } });
    // bis zum Neustart: der Block steht in der Fassung, und sie sagt, dass er noch nicht gilt — und, wie jeder Pack, ob er bewiesen ist:
    // ein eigener Pack hat keine Probe unter docs/packs/proben/ (server/sitz-wissen.ts#mitBeleg)
    expect(packAbschnitt(vorher)?.grund).toBe(`nicht wirksam: ${JETZT_AUSSTEHEND} · unproven`);
    expect(neu?.status).toBe(200);
    // die neue Zeile: dasselbe Gespräch, der Schalter, und die Startdatei trägt den Pack
    const zeilen = readFileSync(ZEILEN, "utf8").trim().split("\n");
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toContain(`--session-id ${sid}`);
    expect(zeilen[0]).not.toContain("--system-prompt-snapshot");
    expect(zeilen[1]).toContain(`--resume ${sid}`);
    expect(zeilen[1]).toContain("--system-prompt-snapshot off");
    const datei = /--append-system-prompt-file (\S+)/.exec(zeilen[1]!)?.[1];
    const startDatei = datei && existsSync(datei) ? readFileSync(datei, "utf8") : "";
    expect(startDatei).toContain("KORMORAN");
    // D8: den Pack schrieb sich die Session selbst in diesem Gespräch, und ihr Start sagt es so
    expect(startDatei).toContain(`author: ${SELBST_AUTOR}`);
    expect(startDatei).not.toContain("your predecessor");
    // danach gilt er: die Fassung sagt es ohne „nicht wirksam“
    expect(packAbschnitt(nachher)?.grund ?? "").not.toContain("nicht wirksam");
    expect(ansicht?.body.jetzt).toMatchObject({ packs: [PACK.id] });
    // dasselbe noch einmal: nichts ist anders, also kein zweiter Neustart
    expect(nochmal?.body.gilt).toBe("now: nothing differs from the start this conversation reads — no restart");
    expect(readFileSync(ZEILEN, "utf8").trim().split("\n")).toHaveLength(2);
    const tmux = (...args: string[]) => Bun.spawnSync(["tmux", "-L", f.sock, ...args], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
    expect(tmux("capture-pane", "-p", "-J", "-t", "s1").stdout.toString()).toContain("Your start block holds now: + Pack jetzt-probe.");
    const st = (persisted(f).slots as Record<string, { selbst?: { frisch?: number }; spawn?: { frisch?: number } }>)["1"];
    expect(st?.spawn?.frisch).toBe(st?.selbst?.frisch);
  }, LIFE_DEADLINE_MS * 3);
});

// DIE FIX-RUNDE AN EINEM ECHTEN SERVER (Prüfung Bau 7, D1–D3): ein Server, der lebt, bis der Test ihn beendet, damit der Test zwischen den
// Türen die Schalter des Ersatz-claude umlegen kann
const zeilenZahl = (): number => existsSync(ZEILEN) ? readFileSync(ZEILEN, "utf8").trim().split("\n").filter(Boolean).length : 0;
const bis = async (fertig: () => boolean, ms: number): Promise<boolean> => {
  for (const ende = Date.now() + ms; Date.now() < ende; await Bun.sleep(100)) if (fertig()) return true;
  return fertig();
};
const abschnitte = (body: Record<string, unknown>): Abschnitt[] =>
  ((body.teile as { abschnitte?: Abschnitt[] }[] | undefined) ?? []).flatMap((t) => t.abschnitte ?? []);
type Server = Awaited<ReturnType<typeof serve>>;
async function sitzMitGespraech(f: Fixture, srv: Server): Promise<string> {
  const opened = await srv.call("/api/slots/1/open", { body: { cwd: f.repo } });
  expect(opened.status).toBeLessThan(300);
  const sid = (persisted(f).slots as Record<string, { sessionId?: string }>)["1"]?.sessionId;
  const proj = join(PROJECTS, f.repo.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, `${sid}.jsonl`), "{}\n");
  return selfToken(f, 1);
}
const schalter = (name: "frage" | "stumm", an: boolean) => an ? writeFileSync(join(MODUS, name), "") : rmSync(join(MODUS, name), { force: true });
// gewartet wird auf das Zeichen, nicht auf eine Zeit: die Pane zeigt die Frage (ihr Ersatz setzte seine Marke), und ein Neustart ist fertig,
// wenn seine Zeile im Audit steht (sie kommt nach dem Spawn und nach der getippten Zeile; die Zeile des Ersatz-claude kommt schon im Spawn)
const frageSteht = (): boolean => readdirSync(MODUS).some((n) => n.startsWith(".gezeigt-"));
const neustarts = (f: Fixture): number => existsSync(join(f.state, "audit.jsonl"))
  ? readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter((z) => z.includes('"einrichten_jetzt"') && z.includes('"detail":"restarted')).length : 0;

// die Zeile über einen gescheiterten Neustart dieses Slots in einer Antwort der Postfach-Türen (Absender, Anschrift, Text)
type Zeile = { id: string; from: Record<string, unknown>; to: Record<string, unknown>; payload: { text: string } };
const gescheitertZeile = (body: Record<string, unknown>, slot: number): Zeile | undefined =>
  ((body.entries ?? body.messages ?? []) as Zeile[]).find((m) => m.payload?.text?.startsWith(`Slot ${slot}`) && m.payload.text.includes("the restart failed"));
describe("die Fix-Runde an einem echten Server", () => {
  test("D1: eine offene Frage auf dem Schirm hält den Neustart an, die Fassung sagt warum; ist sie weg, kommt er", async () => {
    rmSync(ZEILEN, { force: true });
    const f = fixture(), srv = await serve(f, env);
    try {
      const self = await sitzMitGespraech(f, srv);
      schalter("frage", true);
      expect(await bis(frageSteht, 5_000)).toBe(true);
      expect((await srv.call("/api/self/packs", { body: PACK, self })).status).toBe(200);
      expect((await srv.call("/api/self/einrichten", { body: { packs: [{ id: PACK.id, way: "start" }], wann: "jetzt" }, self })).status).toBe(200);
      // weit über Gnadenfrist und Ruhe hinaus: die Pane ist still, aber die Frage steht
      await Bun.sleep(5_000);
      expect(zeilenZahl()).toBe(1);
      const wartend = abschnitte((await srv.call("/api/slots/1/fassung?anlass=laufend")).body).find((a) => a.text?.includes("KORMORAN"));
      expect(wartend?.grund ?? "").toContain("Fleet wartet:");
      expect(wartend?.grund ?? "").toMatch(/question|composer/);
      schalter("frage", false);
      expect(await bis(() => zeilenZahl() === 2, 15_000)).toBe(true);
      expect(readFileSync(ZEILEN, "utf8")).toContain("--system-prompt-snapshot off");
    } finally { schalter("frage", false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("D2: solange der Neustart aussteht, trägt nur der Block „nicht wirksam“, der sich ändert; ein entfernter Pack gilt bis dahin", async () => {
    rmSync(ZEILEN, { force: true });
    const f = fixture(), srv = await serve(f, env);
    try {
      const self = await sitzMitGespraech(f, srv);
      expect((await srv.call("/api/self/packs", { body: PACK, self })).status).toBe(200);
      expect((await srv.call("/api/self/einrichten", { body: { packs: [{ id: PACK.id, way: "start" }], purpose: "Arbeite an der Probe.", wann: "jetzt" }, self })).status).toBe(200);
      expect(await bis(() => zeilenZahl() === 2, 15_000)).toBe(true);
      // D8: den Zweck schrieb sich die Session selbst, und ihr neuer Start sagt es so
      const zweite = readFileSync(ZEILEN, "utf8").trim().split("\n")[1] ?? "";
      const datei = /--append-system-prompt-file (\S+)/.exec(zweite)?.[1];
      expect(datei && existsSync(datei) ? readFileSync(datei, "utf8") : "").toContain("PURPOSE (written by you in this conversation, POST /api/self/einrichten wann jetzt):\nArbeite an der Probe.");
      expect(await bis(() => neustarts(f) === 1, 15_000)).toBe(true);
      // der Pack und der Zweck gelten; nun steht eine Frage auf dem Schirm (sie hält den Neustart an), und der Sitz nimmt den Pack heraus
      schalter("frage", true);
      expect(await bis(frageSteht, 5_000)).toBe(true);
      const weg = await srv.call("/api/self/einrichten", { body: { packs: [], purpose: "Arbeite an der Probe.", wann: "jetzt" }, self });
      expect(weg.body.zeilen).toEqual([`− Pack ${PACK.id}`]);
      await Bun.sleep(1_500);
      const teile = abschnitte((await srv.call("/api/slots/1/fassung?anlass=laufend")).body);
      const markiert = teile.filter((a) => (a.grund ?? "").includes("nicht wirksam"));
      // höchstens der Kopf der Bibliothek ändert sich (er nennt die Packs); der Zweck und alles andere gelten weiter
      expect(markiert.filter((a) => !(a.text ?? "").startsWith(SEAT_START_HEAD)).map((a) => (a.text ?? "").slice(0, 40))).toEqual([]);
      expect(teile.some((a) => (a.text ?? "").includes("Arbeite an der Probe."))).toBe(true);
      // der entfernte Pack steht da, und er gilt noch
      expect(teile.find((a) => a.text?.includes("KORMORAN"))?.grund ?? "").toContain("gilt noch");
      schalter("frage", false);
      expect(await bis(() => zeilenZahl() === 3 && neustarts(f) === 2, 15_000)).toBe(true);
      const danach = abschnitte((await srv.call("/api/slots/1/fassung?anlass=laufend")).body);
      expect(danach.some((a) => /nicht wirksam|gilt noch/.test(a.grund ?? ""))).toBe(false);
      expect(danach.some((a) => a.text?.includes("KORMORAN"))).toBe(false);
    } finally { schalter("frage", false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("D7: kommt nach dem Neustart kein Agent hoch, sagen Audit und Fassung „gescheitert“, und der Owner bekommt eine Zeile", async () => {
    rmSync(ZEILEN, { force: true });
    const f = fixture(), srv = await serve(f, env);
    try {
      const self = await sitzMitGespraech(f, srv);
      schalter("stumm", true); // die nächste Pane zeigt nie ihren Prompt
      expect((await srv.call("/api/self/packs", { body: PACK, self })).status).toBe(200);
      expect((await srv.call("/api/self/einrichten", { body: { packs: [{ id: PACK.id, way: "start" }], wann: "jetzt" }, self })).status).toBe(200);
      const zeilen = () => existsSync(join(f.state, "audit.jsonl")) ? readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter((z) => z.includes('"einrichten_jetzt"')) : [];
      expect(await bis(() => zeilen().some((z) => z.includes("told the owner")), 20_000)).toBe(true);
      expect(zeilen().some((z) => z.includes('"detail":"restart failed: pane never showed its ready marker'))).toBe(true);
      expect(zeilen().some((z) => z.includes('"detail":"restarted'))).toBe(false);
      expect(zeilenZahl()).toBe(2);
      const pack = abschnitte((await srv.call("/api/slots/1/fassung?anlass=laufend")).body).find((a) => a.text?.includes("KORMORAN"));
      expect(pack?.grund ?? "").toContain("der Neustart, den Fleet dafür machte, ist gescheitert (pane never showed its ready marker");
      // der Sitz kam von der Tür des Owners, niemand öffnete ihn: die Zeile geht an den Owner, eine, mit dem Slot und was zu tun ist
      const post = JSON.stringify((await srv.call("/api/messages?to=role:orchestrator")).body);
      expect(post.match(/Slot 1: Fleet restarted the pane for POST \/api\/self\/einrichten \(wann jetzt\), and the restart failed/g)?.length).toBe(1);
      // ...von Fleet, nicht vom Sitz, in dessen Pane kein Agent läuft; und dem Owner nennt sie seine Tür
      const zeile = gescheitertZeile((await srv.call("/api/messages?to=role:orchestrator")).body, 1);
      expect(zeile?.from).toEqual({ kind: "role", role: "fleet" });
      // ...die auch die Orchestratorin liest (role:orchestrator): der Neustart ist der des Owners, die Route seine Tür (D12)
      expect(zeile?.payload.text).toContain("Restarting it is the owner's: ↻ on the board, or the owner's door POST /api/slots/1/restart.");
      expect(zeile?.payload.text).not.toMatch(/; restart it/);
      // der Owner startet die Pane neu, nun kommt der Agent hoch: die Fassung sagt nicht mehr „[Zitat entfernt]“, und der Pack gilt.
      // D10: das Transkript ist weg, also beginnt ein neues Gespräch, und dessen Start nennt den Pack nicht als „[Zitat entfernt]“
      schalter("stumm", false);
      rmSync(join(PROJECTS, f.repo.replace(/[^a-zA-Z0-9]/g, "-")), { recursive: true, force: true });
      const neu = await srv.call("/api/slots/1/restart", { body: {} });
      expect(neu.status).toBeLessThan(300);
      expect(neu.body.resumed).toBe(false);
      expect(await bis(() => zeilenZahl() === 3, 15_000)).toBe(true);
      const dritte = readFileSync(ZEILEN, "utf8").trim().split("\n")[2] ?? "";
      expect(dritte).not.toContain("--resume");
      const datei = /--append-system-prompt-file (\S+)/.exec(dritte)?.[1];
      const start = datei && existsSync(datei) ? readFileSync(datei, "utf8") : "";
      expect(start).toContain("KORMORAN");
      expect(start).toContain("author: your predecessor in this slot");
      expect(start).not.toContain(SELBST_AUTOR);
      let danach = "";
      for (const ende = Date.now() + 10_000; Date.now() < ende; await Bun.sleep(200)) {
        danach = abschnitte((await srv.call("/api/slots/1/fassung?anlass=laufend")).body).find((a) => a.text?.includes("KORMORAN"))?.grund ?? "";
        if (!danach.includes("gescheitert")) break;
      }
      expect(danach).not.toContain("gescheitert");
      expect(danach).toContain("wörtlich im Start");
    } finally { schalter("stumm", false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("D9: öffnete ein Sitz den gescheiterten, bekommt er die Zeile von Fleet, und sie nennt keine Tür, die er nicht hat", async () => {
    rmSync(ZEILEN, { force: true });
    const f = fixture(), srv = await serve(f, { ...env, FLEET_SELF_SEAT_ROOT: dirname(f.repo) });
    try {
      const oeffnerin = await sitzMitGespraech(f, srv);
      const kindOrdner = join(dirname(f.repo), "kind-d9");
      mkdirSync(kindOrdner, { recursive: true });
      const offen = await srv.call("/api/self/seats/open", { body: { cwd: kindOrdner, goal: "x", permissionMode: "auto" }, self: oeffnerin });
      expect(offen.status).toBeLessThan(300);
      const kindSlot = Number((offen.body as { slot?: number }).slot);
      expect(kindSlot).toBeGreaterThan(1);
      const kind = selfToken(f, kindSlot);
      schalter("stumm", true);
      expect((await srv.call("/api/self/packs", { body: PACK, self: kind })).status).toBe(200);
      expect((await srv.call("/api/self/einrichten", { body: { packs: [{ id: PACK.id, way: "start" }], wann: "jetzt" }, self: kind })).status).toBe(200);
      const audit = () => existsSync(join(f.state, "audit.jsonl")) ? readFileSync(join(f.state, "audit.jsonl"), "utf8") : "";
      expect(await bis(() => audit().includes("told the opener (slot 1)"), 20_000)).toBe(true);
      const zeile = gescheitertZeile((await srv.call("/api/self/messages", { self: oeffnerin })).body, kindSlot);
      expect(zeile?.from).toEqual({ kind: "role", role: "fleet" });
      expect(zeile?.to).toMatchObject({ slot: 1 });
      expect(zeile?.payload.text).toContain("Restarting it is the owner's (↻ on the board)");
      expect(zeile?.payload.text).not.toContain("/api/slots/");
      // wer antwortet, erreicht keine Pane ohne Agent: Fleets Absender nimmt keine Antwort
      const antwort = await srv.call("/api/self/messages", { body: { to: zeile?.from, payload: { kind: "text", text: "ok" }, idempotencyKey: "d9-antwort", replyTo: zeile?.id }, self: oeffnerin });
      expect(antwort.status).toBe(409);
    } finally { schalter("stumm", false); await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  test("D3: ein ausstehender Neustart übersteht einen Neustart des Fleet-Servers: der neue Server zieht ihn auf und macht ihn", async () => {
    rmSync(ZEILEN, { force: true });
    const f = fixture();
    const eins = await serve(f, env);
    let zwei: Server | null = null;
    try {
      const self = await sitzMitGespraech(f, eins);
      schalter("frage", true);
      expect(await bis(frageSteht, 5_000)).toBe(true);
      expect((await eins.call("/api/self/packs", { body: PACK, self })).status).toBe(200);
      expect((await eins.call("/api/self/einrichten", { body: { packs: [{ id: PACK.id, way: "start" }], wann: "jetzt" }, self })).status).toBe(200);
      await eins.stop();
      zwei = await serve(f, env);
      const wartend = abschnitte((await zwei.call("/api/slots/1/fassung?anlass=laufend")).body).find((a) => a.text?.includes("KORMORAN"));
      expect(wartend?.grund ?? "").toContain(JETZT_AUSSTEHEND);
      expect(zeilenZahl()).toBe(1);
      schalter("frage", false);
      expect(await bis(() => zeilenZahl() === 2, 15_000)).toBe(true);
      expect(readFileSync(ZEILEN, "utf8").trim().split("\n")[1]).toContain("--system-prompt-snapshot off");
    } finally { schalter("frage", false); await eins.stop().catch(() => {}); await zwei?.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});
