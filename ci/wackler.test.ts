// DER NACHLAUF DER WACKLER (Richtung Schritt 1: nach zweimaligem Grün erfolgt die Landung). Geprüft wird das Urteil aus der Ausgabe des
// Runners, das Lesen der Logs (was ein reines Test-Rot ist und was nachläuft), der Block des echten Runners gegen gestellte Jobs, und
// ein ganzer Merge-Check mit einer Attrappe des Runners: Zeile, why, Note und Siegel.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeCheck, siegelRotOf } from "./merge-check";
import { bunRotOf, e2eRotOf, nachlaufUrteilOf, rotDesJobs } from "./wackler";
import { leseSiegel } from "../server/pruef-siegel";

const job = (name: string, rc: number, ms = 1000, limit = 900_000): string => `job ${name} rc=${rc} ms=${ms} limit=${limit}`;
const out = (...l: string[]): string => `${l.join("\n")}\n`;

describe("nachlaufUrteilOf: zweimal grün ist grün, jedes Rot bleibt rot", () => {
  const rotA2 = [job("local", 0), job("gate", 0), job("review", 0), job("a1", 0), job("a2", 1)];
  test("grün-grün: der Check ist grün, und jede rote Prüfung steht als Wackler da", () => {
    const u = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job",
      "wackler-lauf a2 1 rc=0 ms=40000", "wackler-lauf a2 2 rc=0 ms=41000",
      "wackler-pruefung a2 grün grün reland: a land after ff-lost carries the first squash's body",
      "wackler-pruefung a2 grün grün (3b-note) the report's outsideSurface", "merge-check red 1300000 — a2"))!;
    expect(u.gruen).toBe(true);
    expect(u.wackler).toEqual(["a2: reland: a land after ff-lost carries the first squash's body", "a2: (3b-note) the report's outsideSurface"]);
    expect(u.ms).toBe(41000);
  });
  test("grün-rot und rot-rot: rot, und der Grund nennt den Nachlauf und die Prüfung", () => {
    const gr = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=0 ms=1", "wackler-lauf a2 2 rc=1 ms=1",
      "wackler-pruefung a2 grün rot reland: x", "merge-check red 9 — a2"))!;
    expect(gr.gruen).toBe(false);
    expect(gr.wackler).toEqual([]);
    expect(gr.grund).toBe("a2: im 2. Nachlauf rot (rc=1) — reland: x rot");
    const rr = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=1 ms=1", "wackler-lauf a2 2 rc=1 ms=1",
      "wackler-pruefung a2 rot rot reland: x", "merge-check red 9 — a2"))!;
    expect(rr.gruen).toBe(false);
    expect(rr.grund).toBe("a2: im 1. Nachlauf rot (rc=1) — reland: x rot");
  });
  test("ein Nachlauf mit rc 0, in dem die rote Prüfung gar nicht lief, ist kein Grün", () => {
    const u = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=0 ms=1", "wackler-lauf a2 2 rc=0 ms=1",
      "wackler-pruefung a2 grün fehlt reland: x", "merge-check red 9 — a2"))!;
    expect(u.gruen).toBe(false);
    expect(u.grund).toBe("a2: reland: x im Nachlauf grün/fehlt");
  });
  test("zwei grüne Nachläufe, die den Namen der roten Prüfung nirgends tragen: das Urteil sagt den Strukturfehler des Tests, nicht fehlt/fehlt", () => {
    // der Fall vom 22.11.: e2e/restart.ts vor 2195cb8bc gab seinen Namen nur im catch aus — die Nachläufe
    // endeten grün (rc 0, 0 FAILURES) und wurden trotzdem zweimal als fehlt/fehlt abgewiesen.
    const u = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=0 ms=40000", "wackler-lauf a2 2 rc=0 ms=41000",
      "wackler-pruefung a2 fehlt fehlt bound agent readiness: probe-start", "merge-check red 9 — a2"))!;
    expect(u.gruen).toBe(false);
    expect(u.wackler).toEqual([]);
    expect(u.grund).toContain("bound agent readiness: probe-start");
    expect(u.grund).toContain("Strukturfehler des Tests");
    expect(u.grund).toContain("grün");
    expect(u.grund).not.toContain("fehlt/fehlt");
    // ein Mischfall bleibt bei der alten Zeile: nur fehlt/fehlt über beiden grünen Läufen ist der Strukturfehler
    const halb = nachlaufUrteilOf(out(...rotA2, "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=0 ms=1", "wackler-lauf a2 2 rc=0 ms=1",
      "wackler-pruefung a2 fehlt grün reland: x", "merge-check red 9 — a2"))!;
    expect(halb.grund).toBe("a2: reland: x im Nachlauf fehlt/grün");
  });
  test("ein Rot, das kein Test-Rot ist (Zeitlimit), läuft nicht nach und bleibt rot", () => {
    const u = nachlaufUrteilOf(out(job("local", 124, 2_700_000, 2_700_000), job("a2", 1), "wackler kein — local: Zeitlimit",
      "merge-check red 9 — local a2"))!;
    expect(u).toMatchObject({ gruen: false, laeufe: [] });
    expect(u.grund).toBe("kein Nachlauf: local: Zeitlimit");
  });
  test("install, Checkout und fehlende Teile enden vor dem Nachlauf: kein Urteil, das Rot bleibt, wie der Runner es sagt", () => {
    expect(nachlaufUrteilOf(out("merge-check red 4000 — bun install schlug fehl (/x/install.log)"))).toBeNull();
    expect(nachlaufUrteilOf(out(job("local", 0), "merge-check green 9"))).toBeNull();
    expect(nachlaufUrteilOf(out(job("local", 1), "wackler kein — nicht jeder Teil meldete sich, ein Nachlauf belegte nichts",
      "merge-check red 9 — local"))!.gruen).toBe(false);
  });
  test("Rot in mehr als einem Teil: grün nur, wenn jeder rote Teil zweimal grün nachlief", () => {
    const zwei = [job("local", 1), job("gate", 0), job("review", 0), job("a1", 1), job("a2", 0),
      "wackler local nachlauf die Unit-Tests wie im Lauf", "wackler a1 nachlauf der ganze Job",
      "wackler-lauf local 1 rc=0 ms=5", "wackler-lauf local 2 rc=0 ms=6", "wackler-lauf a1 1 rc=0 ms=7"];
    const beide = nachlaufUrteilOf(out(...zwei, "wackler-lauf a1 2 rc=0 ms=8",
      "wackler-pruefung local grün grün x > y", "wackler-pruefung a1 grün grün probe: slot 3", "merge-check red 9 — local a1"))!;
    expect(beide).toMatchObject({ gruen: true, wackler: ["local: x > y", "a1: probe: slot 3"] });
    const einer = nachlaufUrteilOf(out(...zwei, "wackler-lauf a1 2 rc=1 ms=8",
      "wackler-pruefung local grün grün x > y", "wackler-pruefung a1 grün rot probe: slot 3", "merge-check red 9 — local a1"))!;
    expect(einer).toMatchObject({ gruen: false, wackler: [] });
    expect(einer.grund).toContain("a1: im 2. Nachlauf rot");
    // ein roter Teil, für den kein Nachlauf geplant war, hält den Check rot, auch wenn die anderen grün nachliefen
    const ohne = nachlaufUrteilOf(out(job("local", 1), job("a1", 1), "wackler local nachlauf die Unit-Tests wie im Lauf",
      "wackler-lauf local 1 rc=0 ms=5", "wackler-lauf local 2 rc=0 ms=6", "wackler-pruefung local grün grün x > y", "merge-check red 9 — local a1"))!;
    expect(ohne).toMatchObject({ gruen: false, grund: "kein Nachlauf für a1" });
  });
  test("ein grünes Siegel heißt weiter: diese Unit lief grün. Die Units eines Shards mit Wackler siegeln rot, auch geteilte", () => {
    const u = nachlaufUrteilOf(out(job("a1", 0), job("a2", 1), "wackler a2 nachlauf der ganze Job", "wackler-lauf a2 1 rc=0 ms=1",
      "wackler-lauf a2 2 rc=0 ms=1", "wackler-pruefung a2 grün grün reland: x", "merge-check red 9 — a2"));
    const units = new Map([["a1", ["core", "watch"]], ["a2", ["lanes", "watch"]]]);
    expect(siegelRotOf(u, units).sort()).toEqual(["lanes", "watch"]);
    expect(siegelRotOf(null, units)).toEqual([]);
  });
});

describe("was ein reines Test-Rot ist, und was nachläuft", () => {
  const bunLog = (body: string): string => `bun test v1.4.4 (x)\n${body}\n 40 pass\n 1 fail\n 90 expect() calls\nRan 41 tests across 3 files. [9.00s]\n`;
  test("bun test: die rote Prüfung, ohne die Zeit", () => {
    expect(bunRotOf(bunLog("ci/a.test.ts:\n(pass) a > b [1.00ms]\nserver/x.test.ts:\nerror: boom\n(fail) die Tür > wann jetzt [5148.04ms]")))
      .toEqual({ art: "bun", keys: ["die Tür > wann jetzt"] });
  });
  test("zwei Prozesse in einem Log: jede Zählung", () => {
    const zwei = bunLog("server/x.test.ts:\n(fail) a [1ms]") + bunLog("ci/y.test.ts:\n(fail) b [1ms]");
    expect(bunRotOf(zwei)).toEqual({ art: "bun", keys: ["a", "b"] });
  });
  // the shape of merge check 1110064304 (bun 1.4.2): a green process, then one with a red test that its summary block names a second time
  test("zwei Prozesse, der zweite mit dem Schlussblock „1 tests failed:“: eine rote Prüfung, nicht zwei", () => {
    const rot = "(fail) Schritt 3 nach Schritt 4: Klassifizierer > gehalten = geliefert, keine Marke [0.28ms]";
    const log = "bun test v1.4.2 (744846f84)\nci/a.test.ts:\n(pass) a [1.00ms]\n\n 1428 pass\n 0 fail\n 4000 expect() calls\nRan 1428 tests across 125 files. [1786.37s]\n"
      + `bun test v1.4.2 (744846f84)\nserver/geliefert-modus.test.ts:\n${rot}\n(todo) die übrigen Türen > Plan-Packs\n\n`
      + `1 tests failed:\n${rot}\n\n 1608 pass\n 1 skip\n 1 todo\n 1 fail\n 6493 expect() calls\nRan 1611 tests across 125 files. [1108.00s]\n`;
    expect(bunRotOf(log)).toEqual({ art: "bun", keys: ["Schritt 3 nach Schritt 4: Klassifizierer > gehalten = geliefert, keine Marke"] });
    // ...and a real mismatch still refuses: two reds in the run, the counts name one
    expect(bunRotOf(log.replace(`${rot}\n(todo)`, `${rot}\n(fail) noch eine [1ms]\n(todo)`))).toEqual({ kein: "bun test zählt 1 rote, das Log nennt 2" });
  });
  test("tsc, pins oder build rot, ein Fehler zwischen den Tests, ein abgebrochener Prozess: kein Nachlauf", () => {
    expect(bunRotOf("FAIL  Fleet writes no global plugin settings\n\n1 FAILURES\n")).toEqual({ kein: "rot ohne eine rote Prüfung von bun test (pins, tsc oder build)" });
    expect(bunRotOf("server.ts(3,1): error TS2304: Cannot find name 'x'.\n")).toMatchObject({ kein: expect.stringContaining("pins, tsc oder build") });
    expect(bunRotOf(bunLog("server/x.test.ts:\n(fail) a [1ms]").replace(" 1 fail\n", " 2 fail\n 1 error\n"))).toEqual({ kein: "1 Fehler außerhalb einer Prüfung" });
    expect(bunRotOf(`${bunLog("server/x.test.ts:\n(fail) a [1ms]")}bun test v1.4.4 (x)\nci/z.test.ts:\n`))
      .toEqual({ kein: "ein Lauf von bun test endete ohne seine Schlusszeile (2 gestartet, 1 beendet)" });
  });
  test("e2e: die roten Prüfungen, wenn die Suite mit ihrer Zählung endete", () => {
    const log = "PASS  a  (x)\nFAIL  reland: x  ({\"a\":1})\nFAIL  (3b-note) y\n\n2 FAILURES\n";
    expect(e2eRotOf(log)).toEqual({ art: "e2e", keys: ["reland: x", "(3b-note) y"] });
    // eine Suite, die vor ihrer Zählung starb, ist kein Test-Rot
    expect(e2eRotOf("FAIL  reland: x\n")).toMatchObject({ kein: expect.stringContaining("nicht mit ihrer Zählung") });
    expect(e2eRotOf("kept test instance for inspection: /x\n")).toEqual({ kein: "rot ohne eine FAIL-Zeile" });
  });
  test("Zeitlimit (124, 137 am Limit) und ein anderer Exit als 1 laufen nie nach", () => {
    const j = (rc: number, ms = 10) => ({ name: "a2", rc, ms, limitMs: 1_800_000 });
    expect(rotDesJobs(j(124), "")).toEqual({ kein: "Zeitlimit" });
    expect(rotDesJobs(j(137, 1_800_000), "")).toEqual({ kein: "Zeitlimit" });
    expect(rotDesJobs(j(2), "FAIL  x\n\n1 FAILURES\n")).toEqual({ kein: "Exit 2, kein Test-Rot" });
    expect(rotDesJobs(j(1), "FAIL  x\n\n1 FAILURES\n")).toMatchObject({ art: "e2e", keys: ["x"] });
  });
});

// Der Block des echten Runners (ci/merge-check-run.sh, von EXPECTED bis TOTAL) gegen einen gestellten Lauf: die Jobs stehen in
// $RUN/jobs, ihre Logs daneben, gate läuft als ganzer Job nach (sein Befehl in $RUN/gate.cmd), local als die Unit-Tests des Laufs
// ($RUN/unit-tests.cmd). Die Umgebung trägt CLAUDECODE, AGENT und REPL_ID, unter denen bun seine `(pass)`-Zeilen verschweigt.
describe("der Runner fährt den Nachlauf: zweimal, auf den Bändern dieses Laufs, in eigenen Zeilen", () => {
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  const sh = readFileSync(join(import.meta.dir, "merge-check-run.sh"), "utf8");
  const runFn = /^run\(\) \{\n[\s\S]*?\n\}\n/m.exec(sh)![0];
  const block = /^EXPECTED=[\s\S]*?\n(?=TOTAL=)/m.exec(sh)![0];
  function lauf(gate: string, flaky: "grün" | "einmal-rot" | "nachbar"): { out: string; code: number; run: string } {
    const dir = mkdtempSync(join(tmpdir(), "mc-wackler-"));
    dirs.push(dir);
    const run = join(dir, "run");
    mkdirSync(run);
    // die Testdatei des local-Jobs: grün, oder rot im zweiten der beiden Nachläufe (wer als zweiter kommt, per mkdir)
    const test = join(dir, "flaky.test.ts");
    writeFileSync(test, `import { test, expect } from "bun:test";\nimport { mkdirSync } from "node:fs";\n`
      + `test("wackelt", () => { let zweiter = false; try { mkdirSync(${JSON.stringify(join(dir, "zug-1"))}); } catch { zweiter = true; }`
      + ` expect(${flaky === "einmal-rot" ? "zweiter" : "false"}).toBe(false); });\n`);
    writeFileSync(join(run, "jobs"), out(job("local", 1), job("gate", 1, 1000, 60_000), job("review", 0)));
    // „nachbar“: der Prüfer-Fall (9.11.) — eine andere Datei desselben Prozesses ersetzt per mock.module, was der Test liest; der Test ist
    // in jedem vollen Lauf rot und allein grün
    let unitTests = `bun test ${test}`;
    if (flaky === "nachbar") {
      writeFileSync(join(dir, "shared.ts"), "export const answer = (): number => 42;\n");
      writeFileSync(join(dir, "a_mocks.test.ts"), `import { test, mock } from "bun:test";\nmock.module(${JSON.stringify(join(dir, "shared.ts"))}, () => ({ answer: () => 0 }));\ntest("a uses mock", () => {});\n`);
      writeFileSync(test, `import { test, expect } from "bun:test";\nimport { answer } from ${JSON.stringify(join(dir, "shared.ts"))};\ntest("wackelt", () => expect(answer()).toBe(42));\n`);
      unitTests = `bun test ${join(dir, "a_mocks.test.ts")} ${test}`;
    }
    writeFileSync(join(run, "unit-tests.cmd"), `${unitTests}\n`);
    writeFileSync(join(run, "local.log"), `bun test v1.4.4 (x)\n${test}:\n(fail) wackelt [3ms]\n 0 pass\n 1 fail\nRan 1 test across 1 file. [5ms]\n`);
    writeFileSync(join(run, "gate.log"), "PASS  eins\nFAIL  zwei  (x)\n\n1 FAILURES\n");
    const gateSh = join(dir, "gate.sh");
    writeFileSync(gateSh, `#!/bin/sh\nprintf '${gate}'\n`);
    chmodSync(gateSh, 0o755);
    writeFileSync(join(run, "gate.cmd"), `${gateSh}\n`);
    const script = `now_ms() { perl -MTime::HiRes=time -e 'printf "%d", time*1000'; }\nRUN=${run}; SCRATCH=${join(dir, "scratch")}; JOB_TIMEOUT_S=900\n`
      + `SMALL=0; PLAN=""; BANDS="7 8 9"\nred="local gate"\n${runFn}${block}`;
    const r = Bun.spawnSync(["sh", "-c", script], { cwd: join(import.meta.dir, ".."), env: { ...process.env, CLAUDECODE: "1", AGENT: "1", REPL_ID: "x" } });
    return { out: r.stdout.toString() + r.stderr.toString(), code: r.exitCode ?? -1, run };
  }
  test("beide grün: zwei Läufe je Teil als wackler-lauf, nie als job, und jede rote Prüfung grün in beiden", () => {
    const r = lauf("PASS  eins\\nPASS  zwei  (y)\\n\\nALL PASS\\n", "grün");
    expect(r.code).toBe(0);
    expect(r.out).toContain("wackler local nachlauf die Unit-Tests wie im Lauf");
    expect(r.out).toContain("wackler gate nachlauf der ganze Job");
    expect(r.out.match(/^wackler-lauf (local|gate) [12] rc=0 /gm)?.length).toBe(4);
    expect(r.out).not.toMatch(/^job /m);
    expect(r.out).toContain("wackler-pruefung local grün grün wackelt");
    expect(r.out).toContain("wackler-pruefung gate grün grün zwei");
    expect(nachlaufUrteilOf(readFileSync(join(r.run, "jobs"), "utf8") + r.out)).toMatchObject({ gruen: true, wackler: ["local: wackelt", "gate: zwei"] });
  }, 60_000);
  test("einer der beiden Nachläufe rot: das Urteil bleibt rot", () => {
    const r = lauf("PASS  eins\\nPASS  zwei\\n\\nALL PASS\\n", "einmal-rot");
    expect(r.out).toMatch(/^wackler-pruefung local (grün rot|rot grün) wackelt$/m);
    expect(nachlaufUrteilOf(readFileSync(join(r.run, "jobs"), "utf8") + r.out)!.gruen).toBe(false);
  }, 60_000);
  test("ein Rot, das von einer Nachbardatei kommt (mock.module), ist in jedem Nachlauf rot und nie ein Wackler", () => {
    const r = lauf("PASS  eins\\nPASS  zwei\\n\\nALL PASS\\n", "nachbar");
    expect(r.out).toContain("wackler-pruefung local rot rot wackelt");
    expect(nachlaufUrteilOf(readFileSync(join(r.run, "jobs"), "utf8") + r.out)!.gruen).toBe(false);
  }, 60_000);
  test("ein Nachlauf, in dem die rote Prüfung nicht vorkommt, belegt nichts", () => {
    const r = lauf("PASS  eins\\n\\nALL PASS\\n", "grün");
    expect(r.out).toContain("wackler-pruefung gate fehlt fehlt zwei");
    expect(nachlaufUrteilOf(readFileSync(join(r.run, "jobs"), "utf8") + r.out)!.gruen).toBe(false);
  }, 60_000);
});

// Der ganze Check mit einer Attrappe des Runners, die ausgibt, was der echte nach einem Nachlauf ausgibt
describe("ein ganzer Merge-Check: grün aus Wacklern lässt landen und nennt sie, ein Rot im Nachlauf nicht", () => {
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  function repo(runnerOut: string): { dir: string; g: (...a: string[]) => string; runner: string } {
    const dir = mkdtempSync(join(tmpdir(), "mc-wackler-e2e-"));
    dirs.push(dir);
    const g = (...a: string[]): string => {
      const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
      if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString().trim();
    };
    g("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "1\n");
    g("add", "-A");
    g("commit", "-q", "-m", "main");
    g("checkout", "-q", "-b", "bau/x");
    writeFileSync(join(dir, "x.txt"), "x\n");
    g("add", "-A");
    g("commit", "-q", "-m", "x");
    g("checkout", "-q", "main");
    g("remote", "add", "hub", join(dir, "helfer.git"));
    writeFileSync(join(dir, "ctl.sh"), "#!/bin/sh\ncat \"$(dirname \"$0\")/audits.json\"\n");
    chmodSync(join(dir, "ctl.sh"), 0o755);
    writeFileSync(join(dir, "audits.json"), JSON.stringify({ audits: [{ at: 1793110000000, result: "green", mainSha: g("rev-parse", "main") }] }));
    const runner = join(dir, "runner.sh");
    writeFileSync(runner, `#!/bin/sh\ncat <<'EOF'\n${runnerOut}EOF\n`);
    return { dir, g, runner };
  }
  const erst = [job("local", 0), job("gate", 0), job("review", 0), job("a1", 0), job("a2", 1, 1300000, 1800000),
    "a1 shard-unit core 600000 ms", "a2 shard-unit lanes 700000 ms",
    "fail a2 FAIL  reland: a land after ff-lost  ({\"ready\":true})", "wackler a2 nachlauf der ganze Job",
    "wackler-lauf a2 1 rc=0 ms=40000"];
  test("grün-grün: mergebar, exit 0, flakes und why nennen den Wackler, die Note auch, und nur die saubere Unit siegelt grün", async () => {
    const p = repo(out(...erst, "wackler-lauf a2 2 rc=0 ms=42000", "wackler-pruefung a2 grün grün reland: a land after ff-lost",
      "merge-check red 1400000 — a2"));
    const r = await mergeCheck({ repo: p.dir, branch: "bau/x", base: "main", runner: p.runner, env: { CI_HOME: join(p.dir, "ci"), FLEET_MACHINE: "probe" } });
    expect(r.code).toBe(0);
    expect(r.row).toMatchObject({ verdict: "green", mergeable: true, flakes: ["a2: reland: a land after ff-lost"],
      nachlauf: { gruen: true, ms: 42000, erstesRot: ["a2: FAIL  reland: a land after ff-lost  ({\"ready\":true})"] } });
    expect(r.row.fails).toBeUndefined();
    expect(String(r.row.why)).toContain("grün mit 1 Wackler (rot, dann zweimal grün auf demselben Baum — ein Defekt des Tests, für die Reparaturliste): a2: reland: a land after ff-lost");
    expect(p.g("notes", "--ref=merge-check", "show", "bau/x")).toContain("Wackler (rot, dann zweimal grün auf demselben Baum — ein Defekt des Tests): a2: reland: a land after ff-lost");
    const siegel = await leseSiegel(p.dir, String(r.row.tree));
    expect(siegel.map((s) => [s.ergebnis, s.units]).sort()).toEqual([["green", ["core"]], ["red", ["lanes"]]]);
  }, 60_000);
  test("grün-rot: rot wie heute, nicht mergebar, die why-Zeile sagt den Nachlauf dazu, und alles siegelt rot", async () => {
    const p = repo(out(...erst, "wackler-lauf a2 2 rc=1 ms=42000", "wackler-pruefung a2 grün rot reland: a land after ff-lost",
      "merge-check red 1400000 — a2"));
    const r = await mergeCheck({ repo: p.dir, branch: "bau/x", base: "main", runner: p.runner, env: { CI_HOME: join(p.dir, "ci"), FLEET_MACHINE: "probe" } });
    expect(r.code).toBe(1);
    expect(r.row).toMatchObject({ verdict: "red", mergeable: false, nachlauf: { gruen: false } });
    expect(r.row.flakes).toBeUndefined();
    expect(r.row.fails).toEqual(["a2: FAIL  reland: a land after ff-lost  ({\"ready\":true})"]);
    expect(String(r.row.why)).toBe("rot: a2 — FAIL  reland: a land after ff-lost  ({\"ready\":true}) · Wackler-Nachlauf: a2: im 2. Nachlauf rot (rc=1) — reland: a land after ff-lost rot");
    const siegel = await leseSiegel(p.dir, String(r.row.tree));
    expect(siegel.map((s) => [s.ergebnis, [...s.units].sort()])).toEqual([["red", ["core", "lanes"]]]);
  }, 60_000);
});
