// DIE VORPROBE DER SCHNITTE (Mangel 180). Testdateien schneiden Funktionen als Text aus server.ts und führen sie mit Stubs aus
// (`rg -l 'new Function\(' e2e server ci fleet-e2e-harness.ts`). Ein neuer Name in so einer Funktion macht den Check rot, ohne
// dass sich Verhalten ändert — und sonst erst nach einer Stunde in einem großen Job. Diese Vorprobe fährt die Schnitte, die sich
// ohne Instanz fahren lassen, in Sekunden: `bun ci/schnitte-vorprobe.ts [--root <Baum>]`. Der Merge-Check fährt sie zuerst
// (ci/merge-check.ts#vorprobeOf), ein Bausitz mit demselben Befehl vor seinem Check (docs/packs/running-fleet.md).
//
// Exit 0 grün · 1 rot (ein Anspruch falsch, oder ein Schnitt wirft — meist ein neuer Name ohne Stub) · 3 nicht fahrbar (der
// Baum fehlt etwas): 3 ist nie rot, es sagt nur, dass nichts geprüft wurde.
// Zeilen: `ok <schnitt> <n> Ansprüche <ms> ms` · `fail <schnitt>: <Anspruch> — <Detail>` · letzte `schnitte-vorprobe green|red <ms>`.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

type Report = (name: string, ok: boolean, detail?: string) => void;

// Ein Kindprozess, der am Zeitlimit oder durch ein Signal endet, hat nichts geurteilt: das ist „nicht fahrbar“ (Exit 3), nie rot.
// Ein Kind, das normal endet — auch mit falschen Ansprüchen —, urteilt.
export class NichtFahrbar extends Error {}
// EIN MODUL, DAS FEHLT (Mängel 313): ein Schnitt, dessen Datei dieser Baum nicht mehr hat (umbenannt, entfernt), prüft nichts und ist
// nicht fahrbar FÜR SICH — kein Rot, denn kein Anspruch ist falsch, und die übrigen Schnitte laufen. Die Zeile `na` nennt die Datei.
export class ModulFehlt extends Error {}
export function modul(root: string, rel: string): string {
  if (!existsSync(join(root, rel))) throw new ModulFehlt(`${rel} fehlt in diesem Baum (umbenannt oder entfernt?) — dieser Schnitt prüft nichts, bis SCHNITTE in ci/schnitte-vorprobe.ts den neuen Namen kennt`);
  return pathToFileURL(join(root, rel)).href;
}
// Bun gibt ein später gesetztes process.env.PATH nicht an Kinder weiter: die Umgebung geht ausdrücklich mit
const ownEnv = (): Record<string, string> => Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string"));
export const KIND_LIMIT_MS = 90_000;
export async function fahre(argv: string[], cwd: string, opts: { env?: Record<string, string>; limitMs?: number } = {}): Promise<{ out: string; err: string; exit: number }> {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: opts.env ?? ownEnv(), timeout: opts.limitMs ?? KIND_LIMIT_MS, killSignal: "SIGKILL" });
  const [out, err, exit] = [await new Response(p.stdout).text(), await new Response(p.stderr).text(), await p.exited];
  if (p.signalCode || exit === null || exit >= 128) throw new NichtFahrbar(`${argv.slice(1, 3).join(" ")} endete mit ${p.signalCode ?? `Exit ${exit}`} (Limit oder Signal), es hat nichts geurteilt`);
  return { out, err, exit };
}

// Ein Kind, das mit Exit n endet und keine Urteilszeile druckte: die Meldung nennt den Exit und die Zeile der Ausgabe, die ihn erklärt
// (die erste Fehlerzeile, sonst die letzten drei) und rät keine Ursache. Gemessen am 05.11. (src/queue.ts, ein Name ohne Stub in
// programFoundingState, programMark, bootstrapFailureMessage): pins endet dann mit Exit 1, ohne FAIL-Zeile, der ReferenceError steht
// nur auf stderr; dieselbe Form hätte aber auch jede andere Störung, die pins beendet.
export function ohneUrteil(wer: string, exit: number, out: string, err: string): string {
  const zeilen = `${out}\n${err}`.trim().split("\n");
  // „TypeError: …“ und Buns eigene Form „error: boom“ (ein geworfener String oder ein `throw new Error` im Hauptmodul, Mängel 317)
  const fehler = zeilen.find((l) => /^(\w*(Error|Exception)\b|error: )/.test(l.trim()));
  return `${wer} endete mit Exit ${exit} ohne Urteilszeile — Ausgabe: ${(fehler ?? zeilen.slice(-3).join(" | ")).slice(0, 300)}`;
}

// Temp muss beschreibbar sein: die Abschnitte legen Ordner an. Ein volles oder fehlendes Temp ist die Umgebung, kein falscher Anspruch.
export function tempPruefen(): void {
  try { rmSync(mkdtempSync(join(tmpdir(), "vorprobe-temp-")), { recursive: true, force: true }); }
  catch (e) { throw new NichtFahrbar(`Temp ${tmpdir()} nicht beschreibbar: ${e instanceof Error ? e.message : String(e)}`); }
}

// bun steht vorn im PATH, wo es den Prozess gestartet hat: pins und die Kinder rufen „bun“ beim Namen, und ein Server, der aus einer
// Shell ohne bun im PATH läuft, hätte sonst sieben falsche Rot gegeben. Hinten kommen die Werkzeugordner, in denen die pins ihre
// Werkzeuge erwarten (pi, tmux, bun): der Runner setzt dasselbe ($HOME/.bun/bin) — ein Server ohne sie im PATH gab auf dem Mac drei
// falsche Rot (pi-zai ×2, state.sh machine hygiene). Nur Ordner, die es gibt, nie vor dem, was schon im PATH steht.
export function pathMitBun(path: string | undefined, home: string | undefined = process.env.HOME): string {
  const have = (path ?? "").split(delimiter).filter(Boolean);
  const extra = [...(home ? [join(home, ".local/bin"), join(home, ".bun/bin")] : []), "/opt/homebrew/bin", "/usr/local/bin"]
    .filter((d) => existsSync(d) && !have.includes(d) && d !== dirname(process.execPath));
  return [dirname(process.execPath), ...have, ...extra].join(delimiter);
}

// die Umgebung eines Kindes, das e2e/harness.ts lädt: Port und Socket, die nie das lebende Fleet sind, und keine Phasen
const harnessEnv = (): Record<string, string> =>
  ({ PATH: pathMitBun(process.env.PATH), HOME: process.env.HOME ?? "", FLEET_PORT: "1", FLEET_SOCK: "schnitte-vorprobe", FLEET_E2E_PHASES: "0" });

// e2e/quarantine.json: bekannte Flakes laufen, zählen aber nicht — die Vorprobe urteilt wie die Suite (e2e/harness.ts#check, genauer Name)
export function quarantaene(root: string): Set<string> {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(join(root, "e2e/quarantine.json"), "utf8")); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw new NichtFahrbar(`e2e/quarantine.json nicht lesbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!Array.isArray(raw)) throw new NichtFahrbar("e2e/quarantine.json ist kein Array");
  return new Set(raw.flatMap((e) => (e && typeof e === "object" && typeof (e as { name?: unknown }).name === "string" ? [(e as { name: string }).name] : [])));
}
interface Gates {
  checkPaneAgentAtFixtures(source: string, report: (n: string, ok: boolean, d: string) => void): Promise<void>;
  checkCodexFirstTurnFixtures(source: string, client: string, report: (n: string, ok: boolean, d: string) => void): Promise<void>;
  checkCodexSpawnFixtures(source: string, report: (n: string, ok: boolean, d: string) => void): Promise<void>;
  codexPermissionSpawnClaims(source: string): Promise<Record<string, boolean>>;
}

// Ein Schnitt = eine Funktion in e2e/gate-schnitte.ts, die Text aus server.ts (und src/client.ts) schneidet. `stub` sagt, wohin der Stub
// gehört, wenn der Schnitt rot wird.
export interface Schnitt { name: string; stub: string; run: (g: Gates, server: string, client: string, report: Report, root: string) => Promise<void> }
export const SCHNITTE: Schnitt[] = [
  { name: "paneAgentAt", stub: "e2e/gate-schnitte.ts#checkPaneAgentAtFixtures",
    run: (g, server, _c, report) => g.checkPaneAgentAtFixtures(server, report) },
  { name: "readCodexFirstTurn", stub: "e2e/gate-schnitte.ts#checkCodexFirstTurnFixtures",
    run: (g, server, client, report) => g.checkCodexFirstTurnFixtures(server, client, report) },
  { name: "openSlot (Codex-Spawn)", stub: "e2e/gate-schnitte.ts#checkCodexSpawnFixtures",
    run: (g, server, _c, report) => g.checkCodexSpawnFixtures(server, report) },
  { name: "ensureSlot/openSlot (Codex-Rechte)", stub: "e2e/gate-schnitte.ts#codexPermissionSpawnClaims",
    run: async (g, server, _c, report) => { for (const [claim, pass] of Object.entries(await g.codexPermissionSpawnClaims(server))) report(claim, pass); } },
  // e2e/api-stall.ts und e2e/context-plan.ts (mit e2e/context-borrow.ts) laufen im Audit im Schritt „pure“ ohne Instanz: `run(check)` genügt
  { name: "api-stall", stub: "e2e/api-stall.ts (die Stubs des Fixtures)",
    run: async (_g, _s, _c, report, root) => { await (await import(modul(root, "e2e/api-stall.ts")) as { run(c: Report): Promise<void> }).run(report); } },
  { name: "context-plan, context-borrow", stub: "e2e/context-plan.ts oder e2e/context-borrow.ts (die Stubs des Fixtures)",
    run: async (_g, _s, _c, report, root) => { await (await import(modul(root, "e2e/context-plan.ts")) as { run(c: Report): Promise<void> }).run(report); } },
  // e2e/lanes-lifecycle.ts#workplacesChecks (Mangel 323): derselbe Schnitt (e2e/workplaces-schnitt.ts), gebaut und auf oberster Ebene
  // ausgewertet, wo eine neue Modul-Konstante steht; aufgerufen wird nichts, das braucht die Repos der Instanz
  { name: "workplaces (lanes-lifecycle)", stub: "e2e/workplaces-schnitt.ts (WORKPLACES_PARAMS, standContext) und e2e/lanes-lifecycle.ts#workplacesChecks",
    run: async (_g, server, _c, report, root) => {
      const w = await import(modul(root, "e2e/workplaces-schnitt.ts")) as {
        workplacesCut(s: string): string; workplacesFactory(c: string): (...a: unknown[]) => Record<string, unknown>; workplacesLeer(): unknown[] };
      const made = w.workplacesFactory(w.workplacesCut(server))(...w.workplacesLeer());
      for (const k of ["repo", "read", "observations", "checks", "audits"])
        report(`workplaces: der Schnitt liefert ${k}`, typeof made[k] === "function", typeof made[k]);
    } },
  // was e2e/harness.ts einliest (history, host-hygiene, die Perf-Marken in slots): in einem eigenen Prozess, der die Instanz nie sieht
  { name: "history, host-hygiene, perf-marks", stub: "e2e/history.ts, e2e/host-hygiene.ts oder e2e/slots.ts#runPerfMarks",
    run: async (_g, _s, _c, report, root) => {
      for (const f of ["e2e/harness.ts", "e2e/history.ts", "e2e/host-hygiene.ts", "e2e/slots.ts"]) modul(root, f);
      const { out, err, exit } = await fahre([process.execPath, join(root, "ci/schnitte-vorprobe.ts"), "--mit-harness", "--root", root], root, { env: harnessEnv() });
      for (const m of out.matchAll(/^claims (\d+)$/gm)) for (let i = 0; i < Number(m[1]); i++) report("test", true);
      for (const m of out.matchAll(/^fail (.*)$/gm)) report(m[1]!, false);
      for (const m of out.matchAll(/^na (.*)$/gm)) console.log(`na ${m[1]}`);
      if (exit !== 0 && !/^fail /m.test(out)) report(ohneUrteil("Kindprozess", exit, out, err), false);
    } },
  // DIE NADELN DER MUTANTEN (Mängel 408): jede Nadel steht noch in ihrer Datei, gelesen im Baum des Kandidaten, ohne Browser. Der
  // Merge-Check fährt die Unit dom nie (ci/big-units.ts), und ein Branch, der eine Nadel brach, landete grün, bis das Audit der Nacht
  // rot wurde. Je fehlende Nadel eine Zeile mit Familie, Mutant, Datei und Nadel. Eigener Prozess: die Listen der Mutanten laden
  // e2e/harness.ts mit, das Testport und -socket braucht.
  { name: "mutant needles", stub: "e2e/mutant-needles.ts (die Familien) oder die Datei, die die Zeile nennt: dort steht die Nadel nicht mehr",
    run: async (_g, _s, _c, report, root) => {
      modul(root, "e2e/mutant-needles.ts");
      const { out, err, exit } = await fahre([process.execPath, join(root, "ci/schnitte-vorprobe.ts"), "--nadeln", "--root", root], root, { env: harnessEnv() });
      const needles = Number(/^needles (\d+)$/m.exec(out)?.[1] ?? 0);
      const gone = [...out.matchAll(/^gone (.*)$/gm)].map((m) => m[1]!);
      for (let i = 0; i < needles - gone.length; i++) report("needle", true);
      for (const g of gone) report(`needle gone: ${g}`, false);
      if (exit !== 0 || !/^needles \d+$/m.test(out)) report(ohneUrteil("Nadel-Probe", exit, out, err), false);
    } },
  // e2e/pins.ts schneidet selbst sechs Funktionen (selfPosition, messageInboundFor, die /api/self-Routen, drei Stellen in src/queue.ts) und ist
  // der erste Befehl des local-Jobs; ohne Server, Sekunden
  { name: "pins", stub: "e2e/pins.ts",
    run: async (_g, _s, _c, report, root) => {
      modul(root, "e2e/pins.ts");
      const { out, err, exit } = await fahre([process.execPath, "e2e/pins.ts"], root);
      for (const m of out.matchAll(/^PASS /gm)) report("pin", true, m[0]);
      for (const m of out.matchAll(/^FAIL  (.*)$/gm)) report(m[1]!, false);
      if (exit !== 0 && !/^FAIL /m.test(out)) report(ohneUrteil("pins", exit, out, err), false);
    } },
  { name: "bun test der schneidenden *.test.ts", stub: "die Stubs der Testdatei, die in der Zeile steht",
    run: async (_g, _s, _c, report, root) => {
      const files = schneidendeTests(root);
      if (!files.length) return;
      // eigener Prozess: ein Test, der hängt oder den Prozess beendet, nimmt die Vorprobe nicht mit
      const { out, err, exit } = await fahre([process.execPath, "test", ...files], root);
      const text = `${out}\n${err}`;
      // bun druckt jede rote Prüfung zweimal (inline und in der Zusammenfassung): einmal zählen
      const fails = [...new Set([...text.matchAll(/^\(fail\) (.*)$/gm)].map((m) => m[1]!.replace(/ \[[\d.]+ms\]$/, "")))];
      const passed = Number(/^\s*(\d+) pass$/m.exec(text)?.[1] ?? 0);
      for (let i = 0; i < passed; i++) report("test", true);
      for (const f of fails) report(f, false);
      if (exit !== 0 && !fails.length) report(ohneUrteil("bun test", exit, out, err), false);
    } },
];

// die *.test.ts in server/ und ci/, die Funktionen als Text schneiden — gesucht, nicht aufgezählt, damit eine neue dazukommt
export function schneidendeTests(root: string): string[] {
  return ["server", "ci"].flatMap((d) => {
    try {
      return readdirSync(join(root, d)).filter((f) => f.endsWith(".test.ts") && readFileSync(join(root, d, f), "utf8").includes("new Function("))
        .map((f) => `${d}/${f}`);
    } catch { return []; }
  }).sort();
}

export interface Result { schnitt: string; claims: number; ms: number; fails: string[]; quar: string[]; na?: string }

// `serverText` ersetzt server.ts — für den Mutanten im Test (ci/schnitte-vorprobe.test.ts): derselbe Lauf auf geändertem Text
export async function vorprobe(root: string, schnitte: readonly Schnitt[] = SCHNITTE, serverText?: string): Promise<Result[]> {
  tempPruefen();
  const server = serverText ?? readFileSync(join(root, "server.ts"), "utf8");
  const client = readFileSync(join(root, "src/client.ts"), "utf8");
  const gates = await import(pathToFileURL(join(root, "e2e/gate-schnitte.ts")).href) as Gates;
  const out: Result[] = [];
  const quar = quarantaene(root);
  for (const s of schnitte) {
    const t = Date.now();
    const r: Result = { schnitt: s.name, claims: 0, ms: 0, fails: [], quar: [] };
    const report: Report = (name, ok, detail) => {
      r.claims++;
      if (ok) return;
      if (quar.has(name)) { r.quar.push(name); return; }
      const line = `${name}${detail ? ` — ${detail}` : ""}`;
      if (!r.fails.includes(line)) r.fails.push(line);
    };
    try { await s.run(gates, server, client, report, root); }
    catch (e) {
      if (e instanceof NichtFahrbar) throw e;
      if (e instanceof ModulFehlt) { r.na = e.message; r.ms = Date.now() - t; out.push(r); continue; }
      // ein Wurf mitten im Schnitt: meist ReferenceError, weil die geschnittene Funktion einen Namen ruft, den der Stub nicht kennt
      // „neuer Name“ sagt nur, wer wirklich einen unbekannten Namen sah (ReferenceError); jeder andere Wurf nennt, was geworfen wurde
      const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      r.fails.push(e instanceof ReferenceError
        ? `${msg} — ein neuer Name in der geschnittenen Funktion? sein Stub gehört nach ${s.stub}`
        : `${msg} — der Schnitt warf (${s.stub})`);
    }
    if (r.claims === 0 && r.fails.length === 0) r.fails.push(`kein Anspruch geprüft — der Schnitt lief leer (${s.stub})`);
    r.ms = Date.now() - t;
    out.push(r);
  }
  return out;
}

// Der Kindprozess: Dateien, die e2e/harness.ts einlesen. Port und Socket sind dort gesetzt, damit die Weigerung gegen das lebende Fleet
// nicht greift und nichts je eine Instanz erreicht; gefahren werden nur die Teile, die den Quelltext schneiden und keine Instanz fragen.
async function mitHarness(root: string): Promise<number> {
  if (!existsSync(join(root, "node_modules"))) { console.log("na history, host-hygiene, perf-marks: kein node_modules in diesem Baum"); return 0; }
  const harness = await import(pathToFileURL(join(root, "e2e/harness.ts")).href) as { results: string[]; failures(): number };
  const history = await import(pathToFileURL(join(root, "e2e/history.ts")).href) as { runHistoryProvenance(root: string, clientRoot: string): Promise<void> };
  const hygiene = await import(pathToFileURL(join(root, "e2e/host-hygiene.ts")).href) as { diskSpaceChecks(a: (n: string, ok: boolean, d?: string) => void, source: string): Promise<void> };
  const slots = await import(pathToFileURL(join(root, "e2e/slots.ts")).href) as { runPerfMarks(): Promise<void> };
  let claims = 0;
  const fails: string[] = [];
  const quar = quarantaene(root);
  const own = (name: string, ok: boolean, detail?: string): void => { claims++; if (!ok && !quar.has(name)) fails.push(`${name}${detail ? ` — ${detail}` : ""}`); };
  await history.runHistoryProvenance(root, root);
  await hygiene.diskSpaceChecks(own, readFileSync(join(root, "server.ts"), "utf8"));
  // runPerfMarks liest src/client.ts dort, wohin node_modules zeigt (so legt es die Instanz an); zeigt es auf einen anderen Baum, bliebe es ein Urteil über fremden Text
  if (dirname(realpathSync(join(root, "node_modules"))) === realpathSync(root)) await slots.runPerfMarks();
  else console.log("na runPerfMarks: node_modules dieses Baums zeigt auf einen anderen Baum, die Perf-Marken lasen dessen src/client.ts");
  claims += harness.results.length;
  fails.push(...harness.results.filter((r) => r.startsWith("FAIL")).map((r) => r.replace(/^FAIL\s+/, "")));
  console.log(`claims ${claims}`);
  for (const f of fails) console.log(`fail ${f}`);
  return 0;
}

// Der Kindprozess der Nadel-Probe: `needles <n>`, dann je fehlende Nadel `gone <Zeile>` (e2e/mutant-needles.ts#readNeedles)
async function nadeln(root: string): Promise<number> {
  const m = await import(pathToFileURL(join(root, "e2e/mutant-needles.ts")).href) as { readNeedles(root: string): { needles: number; gone: { line: string }[] } };
  const { needles, gone } = m.readNeedles(root);
  console.log(`needles ${needles}`);
  for (const g of gone) console.log(`gone ${g.line.replace(/\s+/g, " ")}`);
  return 0;
}

if (import.meta.main) process.env.PATH = pathMitBun(process.env.PATH);
if (import.meta.main && process.argv.includes("--nadeln")) {
  const ri = process.argv.indexOf("--root");
  process.exit(await nadeln(resolve(process.argv[ri + 1] ?? ".")));
} else if (import.meta.main && process.argv.includes("--mit-harness")) {
  const ri = process.argv.indexOf("--root");
  process.exit(await mitHarness(resolve(process.argv[ri + 1] ?? ".")).catch((e) => { console.log(`${e instanceof NichtFahrbar ? "na" : "fail"} ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`); return 0; }));
} else if (import.meta.main) {
  const argv = process.argv.slice(2);
  const ri = argv.indexOf("--root");
  const root = resolve(ri >= 0 ? argv[ri + 1] ?? "" : join(import.meta.dir, ".."));
  const t0 = Date.now();
  if (!existsSync(join(root, "server.ts")) || !existsSync(join(root, "e2e/gate-schnitte.ts"))) {
    console.log(`schnitte-vorprobe nicht fahrbar ${Date.now() - t0} — ${root} hat kein server.ts oder e2e/gate-schnitte.ts`);
    process.exit(3);
  }
  let results: Result[];
  try { results = await vorprobe(root); }
  catch (e) {
    console.log(`schnitte-vorprobe nicht fahrbar ${Date.now() - t0} — ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    process.exit(3);
  }
  for (const r of results) {
    if (r.na) { console.log(`na ${r.schnitt}: ${r.na}`); continue; }
    if (!r.fails.length) console.log(`ok ${r.schnitt} ${r.claims} Ansprüche ${r.ms} ms`);
    for (const q of r.quar) console.log(`quar ${r.schnitt}: ${q}`);
    // höchstens 8 je Schnitt: ein fehlender Stub bricht Dutzende Ansprüche, und die erste Zeile nennt ihn
    for (const f of r.fails.slice(0, 8)) console.log(`fail ${r.schnitt}: ${f}`);
    if (r.fails.length > 8) console.log(`fail ${r.schnitt}: … und ${r.fails.length - 8} weitere`);
  }
  const red = results.filter((r) => r.fails.length);
  console.log(`schnitte-vorprobe ${red.length ? "red" : "green"} ${Date.now() - t0}${red.length ? ` — ${red.map((r) => r.schnitt).join(", ")}` : ""}`);
  process.exit(red.length ? 1 : 0);
}
