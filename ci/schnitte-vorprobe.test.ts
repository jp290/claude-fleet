// Die Vorprobe der Schnitte (Mangel 180) am echten server.ts: grün auf dem heutigen Stand, rot mit einem neuen Namen ohne Stub in
// ensureSlot / openSlot — und der Merge-Check fährt sie vor den großen Jobs: rot hält den Runner an, grün lässt ihn laufen, und
// ein Kandidat ohne Vorprobe läuft wie bisher.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mergeCheck, vorprobeOf } from "./merge-check";
import { fahre, NichtFahrbar, ohneUrteil, pathMitBun, SCHNITTE, vorprobe, type Schnitt } from "./schnitte-vorprobe";

// die Schnitte, die den Text von server.ts bekommen (die anderen lesen Dateien des Baums)
const ausText = SCHNITTE.filter((s) => !/^(api-stall|context-plan|history|pins|bun test)/.test(s.name));

const ROOT = join(import.meta.dir, "..");
// die Schlusszeile, die ein Skript druckt, das zu Ende urteilte (ohne sie ist vorprobeOf nicht gefahren)
const GRUEN = 'console.log("schnitte-vorprobe green 1");\n';
const ROTZ = 'console.log("schnitte-vorprobe red 1");\n';
const server = readFileSync(join(ROOT, "server.ts"), "utf8");
const failsOf = (r: Awaited<ReturnType<typeof vorprobe>>): string[] => r.flatMap((x) => x.fails.map((f) => `${x.schnitt}: ${f}`));

// ein neuer Name am Anfang der Funktion, wie ihn ein Bau-Schritt einführt
function mutant(fn: string, name: string): string {
  const at = server.indexOf(fn);
  const body = server.indexOf("{\n", server.indexOf(")", at)) + 2;
  expect(at).toBeGreaterThan(0);
  return `${server.slice(0, body)}  const ${name}_ = ${name}(1);\n${server.slice(body)}`;
}

describe("die Schnitte, ohne Instanz gefahren", () => {
  // pins und die schneidenden *.test.ts laufen im local-Job ohnehin selbst; hier fahren die Schnitte, die nur die Vorprobe fährt
  test("der heutige server.ts: jeder Schnitt grün, und jeder prüft etwas", async () => {
    const r = await vorprobe(ROOT, SCHNITTE.filter((s) => !/^(pins|bun test)/.test(s.name)));
    expect(failsOf(r)).toEqual([]);
    for (const x of r) expect(x.claims).toBeGreaterThan(0);
  }, 60_000);
  test("ein neuer Name in ensureSlot ohne Stub: rot, und die Zeile nennt den Namen", async () => {
    const r = await vorprobe(ROOT, ausText, mutant("async function ensureSlot(", "nameOhneStubEnsure"));
    const fails = failsOf(r);
    expect(fails.length).toBeGreaterThan(0);
    expect(fails.join("\n")).toContain("nameOhneStubEnsure");
  });
  test("ein neuer Name in openSlot ohne Stub: rot", async () => {
    const r = await vorprobe(ROOT, ausText, mutant("async function openSlot(", "nameOhneStubOpen"));
    expect(failsOf(r).join("\n")).toContain("nameOhneStubOpen");
  });
  test("ein neuer Name in paneAgentAt ohne Stub: rot", async () => {
    const r = await vorprobe(ROOT, ausText, mutant("async function paneAgentAt(", "nameOhneStubPane"));
    expect(failsOf(r).length).toBeGreaterThan(0);
  });
});

describe("der Merge-Check fährt die Vorprobe vor den großen Jobs", () => {
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  // ein Repo, dessen Kandidat eine Vorprobe mitbringt (`probe`: ihr Skript) oder keine; der Runner schreibt eine Marke, wenn er läuft
  // `paket`: die Paketdateien des Kandidaten gegen die des Baums, dessen node_modules die Vorprobe nutzt (hier dieser Checkout, das
  // Test-Repo hat keine eigenen): gleich, oder eine andere package.json / bun.lock im Kandidaten (ein Bausitz hebt ein Paket)
  function repo(probe: string | null, paket: "gleich" | "package.json" | "bun.lock" = "gleich"): { dir: string; runner: string; marker: string; rows: () => Record<string, unknown>[] } {
    const dir = mkdtempSync(join(tmpdir(), "mc-vorprobe-"));
    dirs.push(dir);
    const g = (...a: string[]): string => {
      const r = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
      if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr.toString()}`);
      return r.stdout.toString().trim();
    };
    g("init", "-q", "-b", "main");
    writeFileSync(join(dir, "a.txt"), "1\n");
    for (const f of ["package.json", "bun.lock"]) copyFileSync(join(ROOT, f), join(dir, f));
    g("add", "-A");
    g("commit", "-q", "-m", "main");
    g("remote", "add", "hub", "/pfad/zum/claude-fleet.git");
    g("checkout", "-q", "-b", "bau/x");
    if (probe !== null) { mkdirSync(join(dir, "ci")); writeFileSync(join(dir, "ci/schnitte-vorprobe.ts"), probe); }
    writeFileSync(join(dir, "x.txt"), "x\n");
    if (paket !== "gleich") writeFileSync(join(dir, paket), `${readFileSync(join(ROOT, paket), "utf8")}\n`);
    g("add", "-A");
    g("commit", "-q", "-m", "x");
    g("checkout", "-q", "main");
    const marker = join(dir, "runner-lief");
    const runner = join(dir, "runner.sh");
    writeFileSync(runner, `#!/bin/sh\ntouch "${marker}"\necho "merge-check green 1"\n`);
    chmodSync(runner, 0o755);
    return { dir, runner, marker, rows: () => readFileSync(join(dir, ".git", "merge-checks.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>) };
  }
  const ask = (p: { dir: string; runner: string }) =>
    mergeCheck({ repo: p.dir, branch: "bau/x", base: "main", runner: p.runner, env: { CI_HOME: join(p.dir, "ci-home") } });

  test("rote Vorprobe: Urteil rot ohne Runner, die roten Prüfungen stehen in der Zeile", async () => {
    const p = repo('console.log("fail ensureSlot/openSlot (Codex-Rechte): ensureSlot fresh uses the captured restrictive profile");\n' + ROTZ + 'process.exit(1);\n');
    const r = await ask(p);
    expect(r.code).toBe(1);
    expect(existsSync(p.marker)).toBe(false);
    expect(existsSync(join(p.dir, "ci-home", "repo.git"))).toBe(false); // nicht einmal geschoben
    expect(p.rows().at(-1)).toMatchObject({ verdict: "red", mergeable: false, exit: 1 });
    expect(String(p.rows().at(-1)!.why)).toContain("Vorprobe rot");
    expect(p.rows().at(-1)!.fails).toEqual(["ensureSlot/openSlot (Codex-Rechte): ensureSlot fresh uses the captured restrictive profile"]);
  });
  test("grüne Vorprobe: der Runner läuft, die Zeile nennt die Vorprobe", async () => {
    const p = repo(GRUEN + "process.exit(0);\n");
    const r = await ask(p);
    expect(existsSync(p.marker)).toBe(true);
    expect(r.row.vorprobe).toMatchObject({ ran: true, ok: true });
    expect(String(r.row.vorprobeLine)).toContain("Vorprobe grün");
  });
  test("ein Kandidat ohne Vorprobe (der erste Check, der sie einführt): der Runner läuft, 'nicht anwendbar' mit Grund", async () => {
    const p = repo(null);
    const r = await ask(p);
    expect(existsSync(p.marker)).toBe(true);
    expect(r.row.notApplicable).toEqual([expect.stringContaining("vorprobe: der Kandidat bringt ci/schnitte-vorprobe.ts nicht mit")]);
  });
  test("eine Vorprobe, die sich nicht fahren lässt (Exit 3), ist nie rot", async () => {
    const p = repo('console.log("schnitte-vorprobe nicht fahrbar 1 — kein server.ts");\nprocess.exit(3);\n');
    const r = await ask(p);
    expect(existsSync(p.marker)).toBe(true);
    expect(r.row.vorprobe).toMatchObject({ ran: false, ok: true });
    expect(String(r.row.notApplicable)).toContain("kein server.ts");
  });
  test("eine Vorprobe über dem Limit wird beendet und ist nicht rot", async () => {
    const p = repo("await Bun.sleep(60_000);\n");
    const sha = Bun.spawnSync(["git", "-C", p.dir, "rev-parse", "bau/x"]).stdout.toString().trim();
    const t = Date.now();
    const v = await vorprobeOf(sha, p.dir, 500);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(v).toMatchObject({ ran: false, ok: true });
  });

  // Ein Bausitz hebt ein Paket: die großen Jobs installieren es, die Vorprobe liefe gegen die alten Module. Eine Vorprobe, die dort
  // rot würde (hier ein Skript, das immer rot ist), darf dann nicht fahren; bei gleichen Dateien fährt sie wie heute.
  describe("eine andere Paketliste im Kandidaten", () => {
    const ROT = `console.log("fail neues Paket: Cannot find module");\n${ROTZ}process.exit(1);\n`;
    const sha = (p: { dir: string }) => Bun.spawnSync(["git", "-C", p.dir, "rev-parse", "bau/x"]).stdout.toString().trim();
    for (const datei of ["package.json", "bun.lock"] as const) {
      test(`andere ${datei}: nicht anwendbar mit der Datei im Grund, nicht rot`, async () => {
        const p = repo(ROT, datei);
        const v = await vorprobeOf(sha(p), p.dir);
        expect(v).toMatchObject({ ran: false, ok: true });
        expect(v.na).toContain(datei);
        const r = await ask(p);
        expect(existsSync(p.marker)).toBe(true); // die großen Jobs laufen wie bisher
        expect(r.row.vorprobe).toMatchObject({ ran: false, ok: true });
        expect(String(r.row.notApplicable)).toContain(datei);
      });
    }
    test("gleiche Paketdateien: die Vorprobe fährt, ein Mutant bleibt rot", async () => {
      const p = repo(ROT);
      expect(await vorprobeOf(sha(p), p.dir)).toMatchObject({ ran: true, ok: false, fails: ["neues Paket: Cannot find module"] });
      const r = await ask(p);
      expect(r.code).toBe(1);
      expect(existsSync(p.marker)).toBe(false);
    });
  });

  // Rot heißt nur noch: ein Anspruch ist falsch. Die Eingaben des Prüfers (Slot 2) am Tip 80b9f68f, je eine.
  describe("kein Rot aus der Umgebung", () => {
    const sha = (p: { dir: string }) => Bun.spawnSync(["git", "-C", p.dir, "rev-parse", "bau/x"]).stdout.toString().trim();

    // 1. Quarantäne: ein Baum aus Verweisen auf diesen, mit einem falschen Anspruch in api-stall und dem Namen in e2e/quarantine.json
    const NAME = "api-stall: measured Claude stream-abort fixture gets stream_interrupted without an error field";
    function stallBaum(quarantaene: string[]): string {
      const t = mkdtempSync(join(tmpdir(), "vp-quar-"));
      dirs.push(t);
      for (const f of readdirSync(ROOT)) if (f !== "e2e") symlinkSync(join(ROOT, f), join(t, f));
      mkdirSync(join(t, "e2e"));
      for (const f of readdirSync(join(ROOT, "e2e"))) if (!["api-stall.ts", "quarantine.json"].includes(f)) symlinkSync(join(ROOT, "e2e", f), join(t, "e2e", f));
      const stall = readFileSync(join(ROOT, "e2e/api-stall.ts"), "utf8");
      expect(stall).toContain('streamFact?.kind === "stream_interrupted"');
      writeFileSync(join(t, "e2e/api-stall.ts"), stall.replace('streamFact?.kind === "stream_interrupted"', 'streamFact?.kind === "nope"'));
      writeFileSync(join(t, "e2e/quarantine.json"), JSON.stringify(quarantaene.map((name) => ({ name, since: "2026-11-05", auditSha: "abcdef0", reason: "Test" }))));
      return t;
    }
    const stall = SCHNITTE.filter((x) => x.name === "api-stall");
    test("1. ein Anspruch in der Quarantäne zählt nicht und wird genannt; ein falscher außerhalb bleibt rot", async () => {
      const t = stallBaum([NAME]);
      const r = await vorprobe(t, stall);
      expect(r[0]!.fails).toEqual([]);
      expect(r[0]!.quar).toEqual([NAME]);
      const ohne = await vorprobe(stallBaum([]), stall);
      expect(ohne[0]!.fails.join("\n")).toContain("stream-abort fixture");
    });

    // 2. der Auszug hat einen Commit, auf jeder Maschine: auch mit einer Git-Config, die signiert, einen Hook fährt und keine Identität kennt
    test("2. HEAD im Auszug ist lesbar, auch unter einer Git-Config mit Signatur, Hook und ohne Identität", async () => {
      const home = mkdtempSync(join(tmpdir(), "vp-home-"));
      dirs.push(home);
      mkdirSync(join(home, "hooks"));
      writeFileSync(join(home, "hooks/pre-commit"), "#!/bin/sh\nexit 1\n");
      chmodSync(join(home, "hooks/pre-commit"), 0o755);
      writeFileSync(join(home, ".gitconfig"), `[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = /bin/false\n[user]\n\tuseConfigOnly = true\n[core]\n\thooksPath = ${join(home, "hooks")}\n`);
      const p = repo(`const r = Bun.spawnSync(["git", "rev-parse", "HEAD"]);\n${GRUEN}process.exit(r.exitCode === 0 ? 0 : 1);\n`);
      const was = process.env.HOME;
      process.env.HOME = home;
      try { expect(await vorprobeOf(sha(p), p.dir)).toMatchObject({ ran: true, ok: true }); }
      finally { process.env.HOME = was; }
    });

    // 3. bun steht vorn im PATH des Kindes (vorprobeOf), und das Skript selbst trägt es an seine Kinder weiter
    test("3. vorprobeOf gibt bun vorn im PATH weiter", async () => {
      const p = repo(`${GRUEN}process.exit((process.env.PATH ?? "").startsWith(${JSON.stringify(`${dirname(process.execPath)}:`)}) ? 0 : 1);\n`);
      expect(await vorprobeOf(sha(p), p.dir)).toMatchObject({ ran: true, ok: true });
    });
    test("3. Eingabe von Slot 2: env -i PATH=/usr/bin:/bin HOME=$HOME <bun> ci/schnitte-vorprobe.ts ist grün", async () => {
      const r = Bun.spawnSync(["env", "-i", "PATH=/usr/bin:/bin", `HOME=${process.env.HOME}`, process.execPath, "ci/schnitte-vorprobe.ts"], { cwd: ROOT });
      expect(r.stdout.toString().split("\n").filter((l) => l.startsWith("fail "))).toEqual([]);
      expect(r.exitCode).toBe(0);
    }, 60_000);

    // 3b. der Fund der Orchestratorin am Mac: pi liegt in $HOME/.local/bin, der Server startete ohne diesen Ordner im PATH
    test("3b. ein Werkzeug in $HOME/.local/bin wird auch bei nacktem PATH gefunden, und der PATH des Servers behält den Vorrang", () => {
      const home = mkdtempSync(join(tmpdir(), "vp-pi-"));
      dirs.push(home);
      mkdirSync(join(home, ".local/bin"), { recursive: true });
      writeFileSync(join(home, ".local/bin/pi"), "#!/bin/sh\n");
      chmodSync(join(home, ".local/bin/pi"), 0o755);
      const nackt = "/usr/bin:/bin";
      expect(Bun.which("pi", { PATH: nackt })).toBeNull();
      const path = pathMitBun(nackt, home);
      expect(Bun.which("pi", { PATH: path })).toBe(join(home, ".local/bin/pi"));
      expect(path.startsWith(`${dirname(process.execPath)}:${nackt}`)).toBe(true); // hinten angehängt, nichts verdrängt
      expect(pathMitBun(nackt, join(home, "gibt-es-nicht"))).not.toContain("gibt-es-nicht"); // Ordner, die fehlen, bleiben weg
    });

    // 4. ein Kind, das am Limit oder durch ein Signal endet, hat nichts geurteilt
    test("4. Signal und Limit eines Kindes sind nicht fahrbar, ein normales Ende mit falschem Anspruch urteilt", async () => {
      await expect(fahre(["sh", "-c", "kill -9 $$"], ROOT)).rejects.toBeInstanceOf(NichtFahrbar);
      await expect(fahre(["sleep", "5"], ROOT, { limitMs: 300 })).rejects.toBeInstanceOf(NichtFahrbar);
      expect(await fahre(["sh", "-c", "echo 'FAIL  x'; exit 1"], ROOT)).toMatchObject({ exit: 1, out: "FAIL  x\n" });
      const abbruch: Schnitt = { name: "abbruch", stub: "-", run: async () => { await fahre(["sh", "-c", "kill -9 $$"], ROOT); } };
      await expect(vorprobe(ROOT, [abbruch])).rejects.toBeInstanceOf(NichtFahrbar); // wird nicht zum Rot des Schnitts
    });

    // 5. die Note
    test("5. bei repair und roter Vorprobe steht der Grund, 'Vorprobe rot' einmal, dieselbe Prüfung einmal", async () => {
      const p = repo('console.log("fail pins: x");\nconsole.log("fail pins: x");\n' + ROTZ + 'process.exit(1);\n');
      const r = await mergeCheck({ repo: p.dir, branch: "bau/x", base: "main", runner: p.runner, repair: true, env: { CI_HOME: join(p.dir, "ci-home") } });
      expect(r.code).toBe(1);
      expect(r.row.fails).toEqual(["pins: x"]);
      expect(String(r.row.why)).not.toContain("weitere");
      const note = Bun.spawnSync(["git", "-C", p.dir, "notes", "--ref=merge-check", "show", sha(p)]).stdout.toString();
      // die Note hängt an der Spitze des Branches (row.tip), nicht am Kandidaten
      const tip = Bun.spawnSync(["git", "-C", p.dir, "notes", "--ref=merge-check", "show", String(r.row.tip)]).stdout.toString() || note;
      expect(tip.match(/Vorprobe rot/g)?.length).toBe(1);
      expect(tip).toMatch(/kein repair: .*Vorprobe/);
    });

    // A. ein Skript, das vor seiner Schlusszeile endet, hat nichts geurteilt: weder Grün noch Rot, sondern „nicht gefahren“
    test("A. process.exit(0) vor der Schlusszeile ist nicht grün; mit der Zeile bleibt Grün grün und Rot rot", async () => {
      const abgebrochen = repo('console.log("ok pins 1 Ansprüche 5 ms");\nprocess.exit(0);\n');
      expect(await vorprobeOf(sha(abgebrochen), abgebrochen.dir)).toMatchObject({ ran: false, ok: true });
      expect((await vorprobeOf(sha(abgebrochen), abgebrochen.dir)).na).toContain("Schlusszeile");
      const rotOhneSchluss = repo('process.exit(1);\n'); // ein Modul, das beim Import mit 1 endet, belegt keinen falschen Anspruch
      expect(await vorprobeOf(sha(rotOhneSchluss), rotOhneSchluss.dir)).toMatchObject({ ran: false, ok: true });
      const gruen = repo(GRUEN);
      expect(await vorprobeOf(sha(gruen), gruen.dir)).toMatchObject({ ran: true, ok: true });
      const rot = repo(`console.log("fail a: b");\n${ROTZ}process.exit(1);\n`);
      expect(await vorprobeOf(sha(rot), rot.dir)).toMatchObject({ ran: true, ok: false, fails: ["a: b"] });
    });

    // B. „ein neuer Name?“ sagt nur, wer einen unbekannten Namen sah
    test("B. ein Wurf im Abschnitt: ReferenceError nennt den neuen Namen, jeder andere Wurf nennt nur, was geworfen wurde", async () => {
      const wirft = (fehler: Error): Schnitt => ({ name: "wirft", stub: "e2e/x.ts", run: async () => { throw fehler; } });
      const ref = (await vorprobe(ROOT, [wirft(new ReferenceError("nameOhneStub is not defined"))]))[0]!.fails.join("\n");
      expect(ref).toContain("ReferenceError: nameOhneStub is not defined");
      expect(ref).toContain("neuer Name");
      const typ = (await vorprobe(ROOT, [wirft(new TypeError("x is not a function"))]))[0]!.fails.join("\n");
      expect(typ).toContain("TypeError: x is not a function");
      expect(typ).not.toContain("neuer Name");
      const eigen = (await vorprobe(ROOT, [wirft(new Error("ENOSPC: no space left on device"))]))[0]!.fails.join("\n");
      expect(eigen).toContain("ENOSPC");
      expect(eigen).not.toContain("neuer Name");
    });

    // C. unbeschreibbares Temp ist die Umgebung
    test("C. TMPDIR=/nonexistent: nicht fahrbar (Exit 3 im Skript), kein Rot in den Abschnitten", async () => {
      const was = process.env.TMPDIR;
      process.env.TMPDIR = "/nonexistent";
      try {
        const leer: Schnitt = { name: "leer", stub: "-", run: async (_g, _s, _c, report) => { report("x", true); } };
        await expect(vorprobe(ROOT, [leer])).rejects.toBeInstanceOf(NichtFahrbar);
      } finally { if (was === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = was; }
      const mitTemp = await vorprobe(ROOT, [{ name: "leer", stub: "-", run: async (_g, _s, _c, report) => { report("x", true); } }]);
      expect(mitTemp[0]!.fails).toEqual([]);
    });

    // D. Exit n ohne Urteilszeile bleibt rot, die Meldung nennt den Exit und die Fehlerzeile der Ausgabe und rät nichts
    test("D. die Meldung nennt den Exit und verweist auf die Ausgabe, ohne eine Ursache zu nennen", () => {
      const stderr = "1674 |   const marks = mark({ founding: V2 })\n\nReferenceError: nameOhneStub is not defined\n      at programMark (e2e/pins.ts:56:27)\n\nBun v1.4.2 (Linux x64)";
      const m = ohneUrteil("pins", 1, "PASS a\nPASS b\n", stderr);
      expect(m).toContain("pins endete mit Exit 1 ohne Urteilszeile");
      expect(m).toContain("ReferenceError: nameOhneStub is not defined"); // die Zeile, die ihn erklärt, nicht die letzten drei
      expect(m).not.toMatch(/neuer Name|Stub gehört/);
      expect(ohneUrteil("bun test", 2, "", "a\nb\nc\nd")).toContain("b | c | d"); // ohne Fehlerzeile: die letzten drei, wörtlich
    });
  });
});
