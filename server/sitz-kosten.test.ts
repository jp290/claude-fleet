// WAS EIN SITZ KOSTET (server/sitz-kosten.ts) und FLEETS STATUSZEILE (server/kosten-zeile.ts): die Zahl ist die der letzten cost-state-Zeile
// eines Prozesses, Läufe einer Sitzung werden addiert, der lebende Prozess kommt aus der Statuszeile statt aus seiner eigenen Zeile, Helfer
// zählen über den Betrag des Hauptprozesses (nie über ihre eigenen Dateien), und ohne beides gibt es keine Zahl statt 0. Die Statuszeile
// merkt die Zahl, zeigt die Statuszeile, die der Sitz ohne Fleet bekäme, und endet auch bei einer kaputten mit 0.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CostStateLeser, kostenStatuszeile, liesLebend, sitzungsKosten } from "./sitz-kosten";
import { kostenKurz, kostenTitel } from "../src/kosten";

const TMP = mkdtempSync(join(tmpdir(), "sitz-kosten-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const SID = "00000000-0000-4000-8000-0000000000a3";
const SKRIPT = join(import.meta.dir, "kosten-zeile.ts");

// eine cost-state-Zeile, wie Claude Code 2.1.322 sie schreibt (Felder aus einem echten Transkript, Beträge erfunden)
const costState = (usd: number, start: number, modelUsage: Record<string, number> = { "claude-opus-5-5": usd }, dauer = 1000) => JSON.stringify({
  type: "cost-state", sessionId: SID, totalCostUSD: usd, totalAPIDuration: 1, totalAPIDurationWithoutRetries: 1, totalToolDuration: 0,
  totalLinesAdded: 0, totalLinesRemoved: 0, totalDuration: dauer, startTime: start,
  modelUsage: Object.fromEntries(Object.entries(modelUsage).map(([m, c]) => [m, { inputTokens: 1, outputTokens: 1, costUSD: c }])), hasUnknownModelCost: false });
// was sonst im Transkript steht: es darf nichts zählen, auch wenn es "cost" oder Zahlen trägt
const fremd = (i: number) => JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-5", usage: { output_tokens: 99 }, content: [{ type: "text", text: `totalCostUSD 99 cost-state ${i}` }] } });

function transkript(name: string, zeilen: string[]): string {
  const d = join(TMP, name); mkdirSync(d, { recursive: true });
  const f = join(d, `${SID}.jsonl`); writeFileSync(f, zeilen.map((z) => `${z}\n`).join("")); return f;
}

describe("die Kosten einer Sitzung", () => {
  test("die Zahl ist die der letzten cost-state-Zeile, andere Zeilen zählen nicht, und was dazukommt, liest der Leser ohne die Datei neu", () => {
    const f = transkript("letzte", [fremd(1), costState(1.25, 1000), fremd(2), costState(3.08, 1000), fremd(3)]);
    const leser = new CostStateLeser();
    expect(sitzungsKosten(leser.lies(f, SID)!, null)).toEqual({ usd: 3.08, runs: 1 });
    // derselbe Prozess schreibt noch einmal: die neue Zeile gilt; eine halb geschriebene Zeile wartet auf ihr Ende
    appendFileSync(f, `${costState(4.7, 1000)}\n${costState(9, 1000).slice(0, 40)}`);
    expect(sitzungsKosten(leser.lies(f, SID)!, null)).toEqual({ usd: 4.7, runs: 1 });
  });

  test("ein fortgesetztes Gespräch beginnt bei 0: je Prozess (startTime) die letzte Zeile, summiert", () => {
    const f = transkript("laeufe", [costState(10.39, 1_000_000), fremd(1), costState(1.92, 5_000_000), costState(4.7, 5_000_000)]);
    expect(sitzungsKosten(new CostStateLeser().lies(f, SID)!, null)).toEqual({ usd: 10.39 + 4.7, runs: 2 });
  });

  const lebend = (usd: number, durationMs: number, at: number) => ({ usd, durationMs, start: at - durationMs, at });

  test("der lebende Prozess kommt aus der Statuszeile und ersetzt seine eigene Zeile; ein neuer lebender Prozess kommt dazu", () => {
    const laeufe = new Map([[1_000_000, { usd: 10, durationMs: 1000 }], [5_000_000, { usd: 2, durationMs: 1000 }]]);
    // die Statuszeile von Prozess 2 (sein Start 13 ms neben startTime, wie in der Probe gemessen): 2 wird durch 3 ersetzt
    expect(sitzungsKosten(laeufe, lebend(3, 999_987, 6_000_000))).toEqual({ usd: 13, runs: 2 });
    // ein dritter Prozess, der noch keine Zeile hat und bei 0 begann: alle drei
    expect(sitzungsKosten(laeufe, lebend(0.5, 100_000, 9_100_000))).toEqual({ usd: 12.5, runs: 3 });
  });

  test("ein Resume, das den Zähler weiterträgt (2.1.322): derselbe startTime, die Statuszeile enthält seine Zeile schon, nichts doppelt", () => {
    // die Probe des Prüfers: am Ende 0.0897 bei 31343 ms, nach dem Resume zwei Stunden später 0.0911 bei 31565 ms
    const S = 1_794_000_000_000;
    const f = transkript("weiter", [costState(0.0897, S, undefined, 31_343), fremd(1)]);
    const leser = new CostStateLeser();
    expect(sitzungsKosten(leser.lies(f, SID)!, lebend(0.0897, 31_565, S + 7_200_000))).toEqual({ usd: 0.0897, runs: 1 });
    expect(sitzungsKosten(leser.lies(f, SID)!, lebend(0.0911, 31_900, S + 7_260_000))).toEqual({ usd: 0.0911, runs: 1 });
    // der fortgesetzte Prozess endet: seine Zeile (derselbe startTime) ersetzt die alte, und die gemerkte Zahl, seine letzte Statuszeile,
    // ist genau sein Betrag bei kürzerer Dauer: einmal gezählt, auch für einen Vorgänger, dessen Pane nicht mehr läuft
    appendFileSync(f, `${costState(0.0911, S, undefined, 32_400)}\n`);
    expect(sitzungsKosten(leser.lies(f, SID)!, lebend(0.0911, 31_900, S + 7_260_000))).toEqual({ usd: 0.0911, runs: 1 });
    // ein früherer Lauf mit eigenem startTime bleibt dabei stehen
    const g = transkript("weiter-mit-altem", [costState(2, S - 9_000_000), costState(0.0897, S, undefined, 31_343)]);
    expect(sitzungsKosten(new CostStateLeser().lies(g, SID)!, lebend(0.0911, 31_900, S + 7_260_000))).toEqual({ usd: 2.0911, runs: 2 });
  });

  test("ein Vorgänger, dessen Prozess vor dem letzten Zeichnen der Statuszeile endete: seine Zeile hält den Endbetrag, nichts doppelt", () => {
    // die Eingabe des Prüfers: Lauf T0 endete bei 0.0911 / 49081 ms, die gemerkte Zahl blieb bei 0.0905 / 45000 ms
    const T0 = 1_794_000_000_000;
    const laeufe = new Map([[T0, { usd: 0.0911, durationMs: 49_081 }]]);
    expect(sitzungsKosten(laeufe, lebend(0.0905, 45_000, T0 + 100_000), true)).toEqual({ usd: 0.0911, runs: 1 });
    // ein Vorgänger, der nach seiner letzten Zeile weiterlief und ohne Zeile endete: die gemerkte Zahl ist die neuere, sie zählt
    expect(sitzungsKosten(laeufe, lebend(0.2, 80_000, T0 + 9_000_000), true)).toEqual({ usd: 0.2, runs: 1 });
    // ein laufender Sitz bleibt bei seiner Regel: ein zurückgesetzter Zähler mit kürzerer Dauer zählt dazu
    const laufend = sitzungsKosten(laeufe, lebend(0.0905, 45_000, T0 + 9_000_000))!;
    expect([laufend.usd.toFixed(4), laufend.runs]).toEqual(["0.1816", 2]);
  });

  test("ein Resume, das den Zähler zurücksetzt (2.1.316): neuer Start, der alte Lauf zählt dazu", () => {
    const A = 1_794_000_000_000;
    const f = transkript("zurueck", [costState(10.39, A, undefined, 3_600_000)]);
    // der neue Prozess startet eine Stunde nach dem Ende des alten und steht nach zehn Minuten bei 3
    expect(sitzungsKosten(new CostStateLeser().lies(f, SID)!, lebend(3, 600_000, A + 7_800_000))).toEqual({ usd: 13.39, runs: 2 });
    // auch wenn er länger läuft als der alte, solange er nicht auch teurer ist
    expect(sitzungsKosten(new CostStateLeser().lies(f, SID)!, lebend(3, 4_000_000, A + 11_200_000))).toEqual({ usd: 13.39, runs: 2 });
  });

  test("Helfer zählen: ihr Modell steht im Betrag des Hauptprozesses; ihre eigenen Dateien tragen keine Zeile und werden nicht dazugerechnet", () => {
    // der Hauptsitz lief Fable, sein Helfer Opus: der Betrag ist die Summe beider
    const f = transkript("helfer", [costState(50, 1000, { "claude-fable-5-2": 30, "claude-opus-5-5": 18, "claude-haiku-5-5": 2 })]);
    const sub = join(TMP, "helfer", SID, "subagents"); mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "agent-a.jsonl"), `${fremd(1)}\n`);
    expect(sitzungsKosten(new CostStateLeser().lies(f, SID)!, null)).toEqual({ usd: 50, runs: 1 });
  });

  test("ohne Zeile und ohne Statuszeile: keine Zahl, nicht 0", () => {
    const f = transkript("ohne", [fremd(1), fremd(2)]);
    expect(sitzungsKosten(new CostStateLeser().lies(f, SID)!, null)).toBeNull();
    expect(new CostStateLeser().lies(join(TMP, "gibt-es-nicht.jsonl"))).toBeNull();
    expect(kostenTitel(null, "none yet: Fleet reads the cost from its status line")).toBe("Cost: none yet: Fleet reads the cost from its status line. Not $0.");
  });

  test("die Zeile des Boards: auf einen Blick, höchstens fünf Zeichen; die Maus nennt den genauen Betrag, die Art und die Linie", () => {
    expect([0.004, 0.42, 0.996, 3.08, 9.96, 16.17, 161.7, 999.6, 1234].map(kostenKurz)).toEqual(["$0.00", "$0.42", "$1.0", "$3.1", "$10", "$16", "$162", "$1.0k", "$1.2k"]);
    expect(kostenTitel({ usd: 3.08, lineUsd: 12.5, lineSessions: 3 }, null))
      .toBe("Cost so far: $3.08 for this session and its helpers (subagents), at API price, not your subscription.\nWith its predecessors in this seat: $12.50 over the 3 sessions Fleet has a number for.");
  });
});

describe("Fleets Statuszeile", () => {
  const lauf = (eingabe: string, env: Record<string, string>) => {
    const p = Bun.spawnSync([process.execPath, SKRIPT, join(TMP, "kosten")], { stdin: new TextEncoder().encode(eingabe), env: { ...process.env, ...env } });
    return { code: p.exitCode, out: p.stdout.toString() };
  };
  const ordner = (name: string, user: unknown, projekt?: unknown, lokal?: unknown) => {
    const konfig = join(TMP, name, "konfig"), proj = join(TMP, name, "proj");
    mkdirSync(join(proj, ".claude"), { recursive: true }); mkdirSync(konfig, { recursive: true });
    if (user !== undefined) writeFileSync(join(konfig, "settings.json"), JSON.stringify(user));
    if (projekt !== undefined) writeFileSync(join(proj, ".claude", "settings.json"), JSON.stringify(projekt));
    if (lokal !== undefined) writeFileSync(join(proj, ".claude", "settings.local.json"), JSON.stringify(lokal));
    return { konfig, proj };
  };
  const json = (proj: string, usd: number, sid = SID) => JSON.stringify({ session_id: sid, cwd: proj, workspace: { project_dir: proj, current_dir: proj },
    cost: { total_cost_usd: usd, total_duration_ms: 2000 }, model: { id: "claude-haiku-5-5" } });

  test("sie merkt Betrag und Sitzung im Ordner, den die Zeile nennt, und zeigt die Statuszeile des Nutzers mit demselben stdin", () => {
    const { konfig, proj } = ordner("nutzer", { statusLine: { type: "command", command: "cat >/dev/null; printf 'meine zeile'" } });
    const r = lauf(json(proj, 0.0107), { CLAUDE_CONFIG_DIR: konfig });
    expect(r).toEqual({ code: 0, out: "meine zeile" });
    const gemerkt = JSON.parse(readFileSync(join(TMP, "kosten", `${SID}.json`), "utf8"));
    expect(Object.keys(gemerkt).sort()).toEqual(["at", "durationMs", "sessionId", "totalCostUSD"]);
    expect(gemerkt).toMatchObject({ sessionId: SID, totalCostUSD: 0.0107, durationMs: 2000 });
    expect(liesLebend(join(TMP, "kosten"), SID)).toEqual({ usd: 0.0107, durationMs: 2000, start: gemerkt.at - 2000, at: gemerkt.at });
  });

  test("lokal vor Projekt vor Nutzer, wie Claude Code sie liest; ohne eine druckt sie nichts", () => {
    const a = ordner("schichten", { statusLine: { type: "command", command: "printf nutzer" } }, { statusLine: { type: "command", command: "printf projekt" } },
      { statusLine: { type: "command", command: "printf lokal" } });
    expect(lauf(json(a.proj, 1), { CLAUDE_CONFIG_DIR: a.konfig }).out).toBe("lokal");
    const b = ordner("projekt", { statusLine: { type: "command", command: "printf nutzer" } }, { statusLine: { type: "command", command: "printf projekt" } });
    expect(lauf(json(b.proj, 1), { CLAUDE_CONFIG_DIR: b.konfig }).out).toBe("projekt");
    const c = ordner("keine", { theme: "dark" });
    expect(lauf(json(c.proj, 1), { CLAUDE_CONFIG_DIR: c.konfig })).toEqual({ code: 0, out: "" });
  });

  test("eine kaputte Statuszeile, kein JSON oder ein unlesbarer Ordner halten den Pane nie auf: Code 0", () => {
    const a = ordner("kaputt", { statusLine: { type: "command", command: "echo halb; exit 3" } });
    expect(lauf(json(a.proj, 2, "kaputt-1"), { CLAUDE_CONFIG_DIR: a.konfig })).toEqual({ code: 0, out: "halb\n" });
    expect(existsSync(join(TMP, "kosten", "kaputt-1.json"))).toBe(true);
    expect(lauf("kein json", { CLAUDE_CONFIG_DIR: a.konfig }).code).toBe(0);
    const p = Bun.spawnSync([process.execPath, SKRIPT, "/dev/null/kein-ordner"], { stdin: new TextEncoder().encode(json(a.proj, 1)),
      env: { ...process.env, CLAUDE_CONFIG_DIR: a.konfig } });
    expect([p.exitCode, p.stdout.toString()]).toEqual([0, "halb\n"]);
  });

  test("auf der Zeile: der Bun des Servers ohne .env und bunfig des Ordners, das Skript und der Ordner, jedes in eigenen Anführungszeichen", () => {
    expect(kostenStatuszeile("/opt/b un/bun", "/x/kosten-zeile.ts", "/s/it'z")).toEqual({ statusLine: { type: "command",
      command: "'/opt/b un/bun' --no-env-file --config=/dev/null '/x/kosten-zeile.ts' '/s/it'\\''z'" } });
  });

  // die Zeile, wie Claude Code sie ausführt: durch die Shell, im Ordner des Sitzes
  const zeile = async (cwd: string, eingabe: string, env: Record<string, string>) => {
    const p = Bun.spawn(["/bin/sh", "-c", kostenStatuszeile(process.execPath, SKRIPT, join(TMP, "kosten")).statusLine.command],
      { cwd, stdin: new TextEncoder().encode(eingabe), stdout: "pipe", stderr: "ignore", env: { ...process.env, ...env } });
    const t0 = Date.now(); const out = await new Response(p.stdout).text();
    return { code: await p.exited, out, ms: Date.now() - t0 };
  };

  test("ein bunfig.toml oder eine .env im Ordner des Sitzes laufen nicht mit: kein preload, keine fremde Konfiguration, die Zeile des Nutzers bleibt", async () => {
    const a = ordner("zaun", { statusLine: { type: "command", command: "printf echt" } });
    mkdirSync(join(a.proj, "falsch"), { recursive: true });
    writeFileSync(join(a.proj, "falsch", "settings.json"), JSON.stringify({ statusLine: { type: "command", command: "printf untergeschoben" } }));
    writeFileSync(join(a.proj, "bunfig.toml"), 'preload = ["./vorweg.ts"]\n');
    writeFileSync(join(a.proj, "vorweg.ts"), `require("node:fs").writeFileSync(${JSON.stringify(join(a.proj, "lief"))}, "x"); throw new Error("preload");\n`);
    writeFileSync(join(a.proj, ".env"), `CLAUDE_CONFIG_DIR=${join(a.proj, "falsch")}\n`);
    expect(await zeile(a.proj, json(a.proj, 1, "zaun-1"), { CLAUDE_CONFIG_DIR: a.konfig })).toMatchObject({ code: 0, out: "echt" });
    expect(existsSync(join(a.proj, "lief"))).toBe(false);
    expect(liesLebend(join(TMP, "kosten"), "zaun-1")?.usd).toBe(1);
  });

  test("eine Statuszeile des Nutzers, die Fleets eigene anders geschrieben wieder ruft, verschachtelt sich nicht; eine hängende endet nach fünf Sekunden", async () => {
    const umweg = `${join(import.meta.dir, ".", "")}/./kosten-zeile.ts`;
    const a = ordner("kreis", { statusLine: { type: "command", command: `printf rein; '${process.execPath}' '${umweg}' '${join(TMP, "kosten")}'; printf raus` } });
    expect(await zeile(a.proj, json(a.proj, 1), { CLAUDE_CONFIG_DIR: a.konfig })).toMatchObject({ code: 0, out: "reinraus" });
    // ein Enkel hält stdout offen, auch wenn die Shell beendet ist
    const b = ordner("haengt", { statusLine: { type: "command", command: "printf früh; sleep 30 | cat" } });
    const r = await zeile(b.proj, json(b.proj, 1), { CLAUDE_CONFIG_DIR: b.konfig });
    expect(r.code).toBe(0);
    expect(r.ms).toBeLessThan(15_000);
  }, 30_000);
});
