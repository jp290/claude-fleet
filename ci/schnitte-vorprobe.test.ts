// Die Vorprobe der Schnitte (Mangel 180) am echten server.ts: grün auf dem heutigen Stand, rot mit einem neuen Namen ohne Stub in
// ensureSlot / openSlot — und der Merge-Check fährt sie vor den großen Jobs: rot hält den Runner an, grün lässt ihn laufen, und
// ein Kandidat ohne Vorprobe läuft wie bisher.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mergeCheck, paketAbweichung, vorprobeOf } from "./merge-check";
import * as vorprobeModul from "./schnitte-vorprobe";
import { fahre, NichtFahrbar, ohneUrteil, pathMitBun, SCHNITTE, vorprobe, type Schnitt } from "./schnitte-vorprobe";

// die Schnitte, die den Text von server.ts bekommen (die anderen lesen Dateien des Baums)
const ausText = SCHNITTE.filter((s) => !/^(api-stall|context-plan|history|mutant needles|pins|bun test)/.test(s.name));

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
  // Mangel 323, wie am 06.11. im Merge-Check von branch/packs-moment-bau: eine neue Modul-Konstante im Bereich des workplaces-Schnitts
  // (e2e/lanes-lifecycle.ts) brach das Modul nach einer Stunde ab, die Vorprobe kannte den Schnitt nicht und war grün
  const workplaces = SCHNITTE.filter((s) => s.name.startsWith("workplaces"));
  test("eine neue Modul-Konstante im workplaces-Schnitt ohne Stub: rot, die Zeile nennt den Namen", async () => {
    const zeile = server.indexOf("\n", server.indexOf("\ninterface WtEntry {") + 1) + 1;
    const text = `${server.slice(0, zeile)}const MOMENT_X = new MomentBuchOhneStub();\n${server.slice(zeile)}`;
    expect(failsOf(await vorprobe(ROOT, workplaces, text)).join("\n")).toContain("MomentBuchOhneStub");
  });
  test("ein Kommentar, der die Anker des workplaces-Schnitts wörtlich nennt, verschiebt den Schnitt nicht", async () => {
    const text = `// liest wie function knownRepos() und interface WtEntry { — bis // the real risk behind a destructive action\n${server}`;
    const r = await vorprobe(ROOT, workplaces, text);
    expect(failsOf(r)).toEqual([]);
    expect(r[0]!.claims).toBe(5);
  });
});

// DIE NADELN DER MUTANTEN IM BAUM DES KANDIDATEN (Mängel 408). Der Baum ist eine Kopie dieses Checkouts (getrackt und neu, ohne
// Ignoriertes), wie ihn vorprobeOf auspackt; geändert wird nur die Datei, in der eine Nadel steht.
describe("die Vorprobe liest jede Nadel der Mutanten im Baum des Kandidaten", () => {
  const nadeln = SCHNITTE.filter((s) => s.name === "mutant needles");
  const baum = mkdtempSync(join(tmpdir(), "vorprobe-nadeln-"));
  afterAll(() => rmSync(baum, { recursive: true, force: true }));
  const kopie = Bun.spawnSync(["sh", "-c", 'git -C "$1" ls-files -z -co --exclude-standard | (cd "$1" && tar --null -T - -cf -) | tar -xf - -C "$2"', "sh", ROOT, baum]);
  if (kopie.exitCode !== 0) throw new Error(`keine Kopie des Baums: ${kopie.stderr.toString()}`);
  symlinkSync(join(ROOT, "node_modules"), join(baum, "node_modules"));
  // die Nadeln selbst liest ein Kind: die Listen der Mutanten laden e2e/harness.ts, das ohne Testport nicht lädt
  const paare = async (): Promise<[string, string][]> => {
    const code = `const m = await import(${JSON.stringify(join(ROOT, "e2e/mutant-needles.ts"))}); console.log(JSON.stringify(m.needleFamilies().flatMap(([, ms, fb]) => ms.flatMap((x) => (x.needle !== undefined ? [x.needle] : (x.edits ?? []).map((e) => e[0])).map((n) => [x.file ?? fb, n])))));`;
    const { out } = await fahre([process.execPath, "-e", code], ROOT, { env: { PATH: pathMitBun(process.env.PATH), HOME: process.env.HOME ?? "", FLEET_PORT: "1", FLEET_SOCK: "vorprobe-test", FLEET_E2E_PHASES: "0" } });
    return JSON.parse(out.trim().split("\n").pop()!) as [string, string][];
  };
  const kurz = (n: string): string => n.replace(/\s+/g, " ").trim().slice(0, 40);
  // eine Nadel brechen: jede Stelle, an der sie in ihrer Datei steht, bekommt ein Zeichen dazwischen
  const brich = (file: string, needle: string): void => {
    const p = join(baum, file);
    writeFileSync(p, readFileSync(p, "utf8").split(needle).join(`${needle.slice(0, 1)}\u2060${needle.slice(1)}`));
  };
  const zurueck = (file: string): void => copyFileSync(join(ROOT, file), join(baum, file));

  test("1. ein Baum, in dem jede Nadel steht: grün, und jede Nadel ist ein Anspruch", async () => {
    const alle = await paare();
    const [r] = await vorprobe(baum, nadeln);
    expect(r!.fails).toEqual([]);
    expect(r!.claims).toBe(alle.length);
    expect(alle.length).toBeGreaterThan(100);
  }, 30_000);

  test("2. eine Nadel fehlt: rot, die Zeile nennt Datei und Nadel; 3. der Kandidat bringt sie zurück und bricht eine andere: rot, die Zeile nennt die andere", async () => {
    const alle = await paare();
    // zwei Nadeln in verschiedenen Dateien, lang genug, dass ihr Anfang sie benennt
    const x = alle.find(([f, n]) => f.startsWith("src/") && n.length >= 20)!;
    const y = alle.find(([f, n]) => f.startsWith("src/") && f !== x[0] && n.length >= 20)!;
    expect(x && y).toBeTruthy();
    try {
      brich(x[0], x[1]);
      const [rot] = await vorprobe(baum, nadeln);
      expect(rot!.fails.some((l) => l.startsWith("needle gone: ") && l.includes(`(${x[0]}): ${kurz(x[1])}`))).toBe(true);
      expect(rot!.fails.every((l) => l.includes(`(${x[0]}): `))).toBe(true);

      zurueck(x[0]);
      brich(y[0], y[1]);
      const [andere] = await vorprobe(baum, nadeln);
      expect(andere!.fails.length).toBeGreaterThan(0);
      expect(andere!.fails.some((l) => l.includes(`(${y[0]}): ${kurz(y[1])}`))).toBe(true);
      expect(andere!.fails.some((l) => l.includes(`(${x[0]}): `))).toBe(false);
    } finally { zurueck(x[0]); zurueck(y[0]); }
  }, 30_000);

  test("ein Baum ohne e2e/mutant-needles.ts (ein Kandidat vor diesem Schnitt): nicht fahrbar, nie rot", async () => {
    const leer = mkdtempSync(join(tmpdir(), "vorprobe-ohne-nadeln-"));
    try {
      const [r] = await vorprobe(ROOT, [{ ...nadeln[0]!, run: (g, sv, c, report) => nadeln[0]!.run(g, sv, c, report, leer) }]);
      expect(r!.fails).toEqual([]);
      expect(r!.na).toContain("e2e/mutant-needles.ts fehlt");
    } finally { rmSync(leer, { recursive: true, force: true }); }
  });
});

describe("der Merge-Check fährt die Vorprobe vor den großen Jobs", () => {
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  // ein Repo, dessen Kandidat eine Vorprobe mitbringt (`probe`: ihr Skript) oder keine; der Runner schreibt eine Marke, wenn er läuft
  // `paket`: die Paketdateien des Kandidaten, gleich denen dieses Checkouts (dessen node_modules die Vorprobe nutzt, das Test-Repo
  // hat keine eigenen), oder eine davon umgeschrieben
  function repo(probe: string | null, paket: "gleich" | { datei: "package.json" | "bun.lock"; text: (alt: string) => string } = "gleich"): { dir: string; runner: string; marker: string; rows: () => Record<string, unknown>[] } {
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
    if (paket !== "gleich") writeFileSync(join(dir, paket.datei), paket.text(readFileSync(join(ROOT, paket.datei), "utf8")));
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
  // Mängel 311: das Limit beendet die Vorprobe MIT ihren Kindern; ein Kind lief vorher bis zu 90 s auf dem gelöschten Auszug weiter
  test("eine Vorprobe über dem Limit nimmt ihre Kinder mit", async () => {
    const marke = `vorprobe-kind-${process.pid}-${Date.now()}`;
    const p = repo(`Bun.spawn(["sh", "-c", "exec -a ${marke} sleep 30"], { stdout: "ignore", stderr: "ignore" });\nawait Bun.sleep(60_000);\n`);
    const sha = Bun.spawnSync(["git", "-C", p.dir, "rev-parse", "bau/x"]).stdout.toString().trim();
    const v = await vorprobeOf(sha, p.dir, 1_500);
    expect(v).toMatchObject({ ran: false, ok: true });
    await Bun.sleep(300);
    const uebrig = Bun.spawnSync(["pgrep", "-f", marke]).stdout.toString().trim();
    expect(uebrig).toBe("");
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
  // rot würde (hier ein Skript, das immer rot ist), darf dann nicht fahren. Gemessen wird, was INSTALLIERT ist (Mangel 310): eine
  // package.json, die nur `scripts` ändert, und ein Baum, dessen eigene Paketdateien neben seinen Modulen veraltet sind, halten sie
  // nicht mehr auf.
  describe("eine andere Paketliste im Kandidaten", () => {
    const ROT = `console.log("fail neues Paket: Cannot find module");\n${ROTZ}process.exit(1);\n`;
    const sha = (p: { dir: string }) => Bun.spawnSync(["git", "-C", p.dir, "rev-parse", "bau/x"]).stdout.toString().trim();
    const MODULES = join(ROOT, "node_modules");
    const qrVersion = (): string => (JSON.parse(readFileSync(join(MODULES, "qrcode-generator", "package.json"), "utf8")) as { version: string }).version;
    const gehoben = (alt: string): string => alt.replace(`"qrcode-generator@${qrVersion()}"`, '"qrcode-generator@999.0.0"');
    const neu = (alt: string): string => alt.replace('"packages": {', '"packages": {\n    "gibts-nicht-paket": ["gibts-nicht-paket@1.0.0", "", {}, "sha512-x"],\n');
    for (const [fall, text, name] of [["ein gehobenes Paket", gehoben, "qrcode-generator 999.0.0"], ["ein neues Paket", neu, "gibts-nicht-paket fehlt"]] as const) {
      test(`bun.lock mit ${fall}, das hier nicht installiert ist: nicht anwendbar, das Paket genannt, nicht rot`, async () => {
        const p = repo(ROT, { datei: "bun.lock", text });
        const v = await vorprobeOf(sha(p), p.dir);
        expect(v).toMatchObject({ ran: false, ok: true });
        expect(v.na).toContain(name.split(" ")[0]!);
        expect(v.na).toContain(name.includes("fehlt") ? "fehlt" : `statt 999.0.0`);
        const r = await ask(p);
        expect(existsSync(p.marker)).toBe(true); // die großen Jobs laufen wie bisher
        expect(r.row.vorprobe).toMatchObject({ ran: false, ok: true });
        expect(String(r.row.notApplicable)).toContain(name.split(" ")[0]!);
      });
    }
    test("package.json, die nur scripts und version ändert: die Vorprobe fährt, ein Mutant bleibt rot", async () => {
      const p = repo(ROT, { datei: "package.json", text: (alt) => alt.replace('"scripts": {', '"version": "9.9.9",\n  "scripts": {\n    "neu": "true",') });
      expect(await vorprobeOf(sha(p), p.dir)).toMatchObject({ ran: true, ok: false, fails: ["neues Paket: Cannot find module"] });
      expect((await ask(p)).code).toBe(1);
      expect(existsSync(p.marker)).toBe(false);
    });
    test("gleiche Paketdateien: die Vorprobe fährt, ein Mutant bleibt rot", async () => {
      const p = repo(ROT);
      expect(await vorprobeOf(sha(p), p.dir)).toMatchObject({ ran: true, ok: false, fails: ["neues Paket: Cannot find module"] });
      const r = await ask(p);
      expect(r.code).toBe(1);
      expect(existsSync(p.marker)).toBe(false);
    });
    // Der Baum mit den Modulen steht HINTER dem Kandidaten (seine eigenen Paketdateien alt), seine Module aber passen: das zählt.
    // Und umgekehrt: dieselben Dateien wie der Kandidat, die Module aber veraltet: dann fährt sie nicht.
    test("gezählt werden die installierten Module, nicht die Paketdateien neben ihnen", () => {
      const p = repo(ROT, { datei: "bun.lock", text: gehoben });
      const mods = mkdtempSync(join(tmpdir(), "vp-mods-"));
      dirs.push(mods);
      for (const f of readdirSync(MODULES)) if (f !== "qrcode-generator") symlinkSync(join(MODULES, f), join(mods, f));
      mkdirSync(join(mods, "qrcode-generator"));
      writeFileSync(join(mods, "qrcode-generator", "package.json"), JSON.stringify({ name: "qrcode-generator", version: "999.0.0" }));
      expect(paketAbweichung(sha(p), mods, p.dir)).toBeNull();
      const gleich = repo(ROT);
      expect(paketAbweichung(sha(gleich), mods, gleich.dir)).toContain(`qrcode-generator 999.0.0 statt ${qrVersion()}`);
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

    // E. Mängel 317: Buns eigene Form der Fehlerzeile („error: boom“) ist die Zeile, die den Exit erklärt
    test("E. ein pins, der „error: boom“ wirft: die Meldung nennt die Meldung, nicht nur die Stelle", () => {
      const stderr = "12 | throw new Error(\"boom\");\n     ^\nerror: boom\n      at /tmp/x/e2e/pins.ts:12:7\n\nBun v1.4.4 (macOS arm64)";
      expect(ohneUrteil("pins", 1, "PASS a\n", stderr)).toContain("error: boom");
    });

    // F. Mängel 313: ein umbenanntes Modul ist kein falscher Anspruch — der Schnitt ist nicht fahrbar, die übrigen laufen
    test("F. ein Schnitt, dessen Modul fehlt: nicht fahrbar mit der Datei im Grund, kein Rot, die anderen urteilen", async () => {
      const leer = mkdtempSync(join(tmpdir(), "vorprobe-ohne-modul-"));
      try {
        const apiStall = SCHNITTE.find((x) => x.name === "api-stall")!;
        const gruen: Schnitt = { name: "gruen", stub: "-", run: async (_g, _s, _c, report) => { report("a", true); } };
        const r = await vorprobe(ROOT, [{ ...apiStall, run: (g, sv, c, report) => apiStall.run(g, sv, c, report, leer) }, gruen]);
        expect(r.map((x) => [x.schnitt, x.fails.length, !!x.na])).toEqual([["api-stall", 0, true], ["gruen", 0, false]]);
        expect(r[0]!.na).toContain("e2e/api-stall.ts fehlt");
        expect(typeof vorprobeModul.modul).toBe("function");
      } finally { rmSync(leer, { recursive: true, force: true }); }
    });
  });
});
