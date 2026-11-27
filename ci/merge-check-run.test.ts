// DER RUNNER AM HELFER (ci/merge-check-run.sh): ci/merge-check.ts#runOnHelper schickt ihn als Text
// auf stdin — `sh -s -- <sha> <units>`, stdin: Bun.file(runner) —, also ist $0 dort `sh` und nennt
// keinen Pfad. Ein `$0`-nales `. "$(dirname "$0")/ci-busy.sh"` suchte im cwd (das Home des Helfers)
// und starb mit Exit 2, bevor active, run.lock und ein Urteil entstanden (dash gemessen). Hier
// fährt der Runner so, wie der Check ihn startet: per stdin, in einem leeren cwd, gegen eine
// CI_HOME-Attrappe mit repo.git. Er muss bis in ein Urteil kommen und von den Gesetzen geführt
// werden (audit-wait); ein Kandidat ohne ci-busy.sh läuft ohne sie weiter, statt zu sterben.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { redOf } from "./merge-check";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const RUNNER = join(import.meta.dir, "merge-check-run.sh");

const git = (args: string[], dir?: string): void => {
  const r = Bun.spawnSync(["git", ...(dir ? ["-C", dir] : []), "-c", "user.name=t", "-c", "user.email=t@t", ...args]);
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
};

// eine CI_HOME-Attrappe mit repo.git; der Baum des Commits trägt ci/ci-busy.sh nur, wenn mitLaws
const fixture = (mitLaws: boolean): { home: string; ciHome: string; sha: string } => {
  const home = mkdtempSync(join(tmpdir(), "mc-run-")); dirs.push(home);
  const ciHome = join(home, "ci");
  mkdirSync(ciHome, { recursive: true });
  const bare = join(ciHome, "repo.git");
  git(["init", "-q", "--bare", "-b", "main", bare]);
  const seed = join(home, "seed");
  mkdirSync(join(seed, "ci"), { recursive: true });
  if (mitLaws) writeFileSync(join(seed, "ci", "ci-busy.sh"), readFileSync(join(import.meta.dir, "ci-busy.sh"), "utf8"));
  writeFileSync(join(seed, "leer.txt"), "\n");
  git(["init", "-q", "-b", "main", seed]);
  git(["add", "-A"], seed);
  git(["commit", "-q", "-m", "baum"], seed);
  git(["push", "-q", bare, "main"], seed);
  const sha = Bun.spawnSync(["git", "-C", seed, "rev-parse", "HEAD"]).stdout.toString().trim();
  return { home, ciHome, sha };
};

const drive = async (f: { home: string; ciHome: string; sha: string }, env: Record<string, string> = {}):
Promise<{ out: string; err: string; code: number }> => {
  const p = Bun.spawn(["sh", "-s", "--", f.sha, "-"], {
    stdin: Bun.file(RUNNER), stdout: "pipe", stderr: "pipe", cwd: f.home,
    env: { ...process.env, CI_HOME: f.ciHome, MERGE_CHECK_SCRATCH: join(f.home, "scratch"), ...env },
  });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { out, err, code: await p.exited };
};

// Der Runner läuft nur am Helfer (Linux): er braucht flock und `date +%s%3N`, die macOS nicht hat; dort liefe er in eine Frist,
// ohne etwas über den Fix zu sagen. Die Check-Stufe local fährt diese Datei am Linux-Helfer.
describe.skipIf(process.platform !== "linux")("der Runner läuft so, wie runOnHelper ihn startet (stdin, $0=sh)", () => {
  test("er liest seine Markengesetze aus dem ausgecheckten Baum und kommt bis ins Urteil", async () => {
    const r = await drive(fixture(true));
    expect(r.err).not.toContain("cannot open"); // gestorben wäre er am `. ./ci-busy.sh`, Exit 2
    expect(r.out).toContain("run "); // das Vorspiel (run.lock, active, Marke) kam durch
    expect(r.code).toBe(3); // rot, aber ein Urteil: der Baum trägt kein package.json
    expect(r.out).toContain("bun install schlug fehl");
  });
  test("ein Kandidat ohne ci-busy.sh stirbt nicht am Lesen — der Check läuft ohne die Gesetze", async () => {
    const r = await drive(fixture(false));
    expect(r.err).not.toContain("ci-busy");
    expect(r.code).toBe(3);
    expect(r.out).toContain("bun install schlug fehl");
  });
  test("eine frische Audit-Marke lässt ihn sichtbar warten, eine veraltete kommt durch", async () => {
    const f = fixture(true);
    mkdirSync(join(f.ciHome, "busy"), { recursive: true });
    writeFileSync(join(f.ciHome, "busy", "audit"), `${process.pid} ${Math.floor(Date.now() / 1000)} 1\n`);
    // die Fristen auf Testkürze gedreht: nach ~2 s gilt die Marke als veraltet, der Check kommt durch
    const r = await drive(f, { CI_BUSY_AUDIT_STALE_S: "2", CI_BUSY_AUDIT_GRACE_S: "1", CI_BUSY_AUDIT_POLL_S: "1" });
    expect(r.code).toBe(3);
    expect(r.out).toContain("wartet auf das laufende Audit");
    expect(r.out.split("wartet auf das laufende Audit").length - 1).toBe(1); // EINmal, nicht je Poll
    expect(r.out).toContain("bun install schlug fehl"); // gewartet, dann doch gefahren
  });
});

// DAS TOR VOR DEN TEILEN (ci/merge-check-run.sh, „DAS TOR VOR DEN TEILEN“): tsc, build und pins laufen vor gate, review, local
// und den Shards. Ein rotes Tor endet sofort rot, die Zeile nennt das Tor und seinen Ausschnitt, und kein Teil startet; ein grünes
// lässt alle starten, und was der Check heute urteilt (Unit-Tests rot = rot, ihr Wackler-Nachlauf, ohne große Units die kleinen
// Shards neben local) urteilt er weiter gleich. Der Baum ist eine Attrappe: jedes Tor und jeder Teil schreibt in $MC_TRACE, dass er
// lief, und wird rot, wenn $MC_RED ihn nennt.
const ARBEIT = ["gate", "review", "isolated", "units"];
// JEDE SUITE DES REPOS LÄUFT IM CHECK (27.11., Mangel 443): ./e2e-postland-audit.sh lief in keinem Check und keinem Audit und war
// vier Tage rot, ohne dass es jemand sah. Die Attrappe trägt darum je Wrapper `e2e-*.sh` dieses Repos einen Stand-in, abgeleitet aus
// dem Baum, nicht aus einer Liste: ein neuer Wrapper, den der Runner nicht fährt, macht den grünen Fall unten rot. e2e-stage.sh ist
// keine Suite: er legt nur die Instanz an, und die anderen Wrapper lesen ihn mit `.` ein.
const KEIN_WRAPPER = new Set(["e2e-stage.sh"]);
const WRAPPER = readdirSync(join(import.meta.dir, "..")).filter((f) => /^e2e-.*\.sh$/.test(f) && !KEIN_WRAPPER.has(f)).sort();
const wrapperName = (f: string): string => f.replace(/^e2e-/, "").replace(/\.sh$/, "");
const teilFixture = (): { home: string; ciHome: string; sha: string; trace: string } => {
  const home = mkdtempSync(join(tmpdir(), "mc-tor-")); dirs.push(home);
  const ciHome = join(home, "ci");
  mkdirSync(ciHome, { recursive: true });
  const bare = join(ciHome, "repo.git");
  git(["init", "-q", "--bare", "-b", "main", bare]);
  const seed = join(home, "seed");
  for (const d of ["ci", "e2e", "fake"]) mkdirSync(join(seed, d), { recursive: true });
  for (const f of ["ci-busy.sh", "keep-runs.sh", "unit-tests.ts", "wackler.ts"])
    writeFileSync(join(seed, "ci", f), readFileSync(join(import.meta.dir, f), "utf8"));
  writeFileSync(join(seed, "package.json"), JSON.stringify({ name: "attrappe", private: true,
    scripts: { typecheck: "sh fake/tor.sh tsc", build: "sh fake/tor.sh build", test: "bun test ./ci" } }));
  // die Ausgabe eines roten Tors, wie das echte sie schreibt
  writeFileSync(join(seed, "fake", "tor.sh"), [
    'echo "$1" >> "$MC_TRACE"',
    '[ "$MC_RED" = "$1" ] || exit 0',
    'case $1 in',
    "  tsc) echo \"server.ts(3,1): error TS2304: Cannot find name 'x'.\" ;;",
    '  build) echo "error: Could not resolve: \\"./fehlt\\"" ;;',
    'esac',
    'exit 2', ""].join("\n"));
  writeFileSync(join(seed, "e2e", "pins.ts"), [
    'import { appendFileSync } from "node:fs";',
    'appendFileSync(process.env.MC_TRACE!, "pins\\n");',
    'if (process.env.MC_RED === "pins") { console.log(`${Array.from({ length: 6 }, (_, i) => `PASS  pin ${i}: a named rollout error`).join("\\n")}\\nFAIL  ein Pin hält  (gelöscht)\\n\\n1 FAILURES`); process.exit(1); }',
    'console.log("ALL PASS");', ""].join("\n"));
  // die großen Units der Attrappe, je eine auf einem der vier Audit-Shards
  writeFileSync(join(seed, "e2e", "ctx.ts"), [
    'export const SHARD_UNITS = ["core", "lanes", "programs", "watch"].map((unit) => ({ unit, seconds: 10 }));',
    'export const shardPlan = (_n: number, _skip?: ReadonlySet<string>) => new Map(SHARD_UNITS.map((u, i) => [u.unit, i + 1]));', ""].join("\n"));
  writeFileSync(join(seed, "ci", "einheit.test.ts"), [
    'import { appendFileSync } from "node:fs";',
    'import { expect, test } from "bun:test";',
    'test("eine Einheit", () => { appendFileSync(process.env.MC_TRACE!, "units\\n"); expect(process.env.MC_RED).not.toBe("unit"); });', ""].join("\n"));
  const teil = (f: string, name: string): void => {
    writeFileSync(join(seed, f), `#!/bin/sh\necho "${name} \${FLEET_E2E_SHARD:-}" >> "$MC_TRACE"\n`);
    chmodSync(join(seed, f), 0o755);
  };
  teil("e2e-claude-gate.sh", "gate");
  teil("e2e-clean-review.sh", "review");
  teil("e2e-isolated.sh", "isolated");
  for (const f of WRAPPER) if (!existsSync(join(seed, f))) teil(f, wrapperName(f));
  writeFileSync(join(seed, "leer.txt"), "\n");
  git(["init", "-q", "-b", "main", seed]);
  git(["add", "-A"], seed);
  git(["commit", "-q", "-m", "baum"], seed);
  git(["push", "-q", bare, "main"], seed);
  const sha = Bun.spawnSync(["git", "-C", seed, "rev-parse", "HEAD"]).stdout.toString().trim();
  return { home, ciHome, sha, trace: join(home, "trace") };
};
const fahre = async (red: string, big = "-"): Promise<{ out: string; code: number; trace: string[] }> => {
  const f = teilFixture();
  const p = Bun.spawn(["sh", "-s", "--", f.sha, big], {
    stdin: Bun.file(RUNNER), stdout: "pipe", stderr: "pipe", cwd: f.home,
    env: { ...process.env, CI_HOME: f.ciHome, MERGE_CHECK_SCRATCH: join(f.home, "scratch"), MC_TRACE: f.trace, MC_RED: red },
  });
  const [out] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  return { out, code, trace: existsSync(f.trace) ? readFileSync(f.trace, "utf8").trim().split("\n").filter(Boolean) : [] };
};
const lief = (trace: string[], name: string): boolean => trace.some((l) => l.split(" ")[0] === name);

describe.skipIf(process.platform !== "linux")("das Tor vor den Teilen", () => {
  const faelle = [
    { tor: "tsc", vorher: [], ausschnitt: "server.ts(3,1): error TS2304: Cannot find name 'x'." },
    { tor: "build", vorher: ["tsc"], ausschnitt: 'error: Could not resolve: "./fehlt"' },
    { tor: "pins", vorher: ["tsc", "build"], ausschnitt: "FAIL  ein Pin hält  (gelöscht)" },
  ];
  for (const { tor, vorher, ausschnitt } of faelle) {
    test(`ein rotes ${tor} endet sofort rot, nennt das Tor mit seinem Ausschnitt und startet keinen Teil`, async () => {
      const r = await fahre(tor, "core,lanes,programs,watch");
      expect(r.code).toBe(1);
      expect(r.out).toMatch(new RegExp(`^merge-check red \\d+ — Tor ${tor} rot \\(rc=\\d+\\), kein Teil gestartet$`, "m"));
      expect(r.out).toContain(`fail tor-${tor} ${ausschnitt}`);
      // die Zeile, die ci/merge-check.ts daraus macht: das Tor und sein Ausschnitt
      expect(redOf(r.out).why).toBe(`rot: Tor ${tor} rot (rc=${tor === "pins" ? 1 : 2}), kein Teil gestartet — ${ausschnitt}`);
      // die Tore davor liefen grün, die danach nicht mehr, und kein Teil (gate, review, Shards, Unit-Tests) startete
      expect(r.trace.filter((l) => ["tsc", "build", "pins"].includes(l))).toEqual([...vorher, tor]);
      for (const teil of ARBEIT) expect(lief(r.trace, teil)).toBe(false);
      expect(r.out).not.toMatch(/^job (local|gate|review|[sa]\d) /m);
      expect(r.out).toMatch(new RegExp(`^job tor-${tor} rc=[1-9]\\d* ms=\\d+ limit=300000$`, "m"));
    }, 60_000);
  }
  test("ein grünes Tor lässt alle Teile starten: gate, review, local und die vier Audit-Shards, und der Check ist grün", async () => {
    const r = await fahre("", "core,lanes,programs,watch");
    expect(r.out).toMatch(/^merge-check green \d+$/m);
    expect(r.code).toBe(0);
    expect(r.trace.slice(0, 3)).toEqual(["tsc", "build", "pins"]); // das Tor zuerst, vor jedem Teil
    for (const teil of ARBEIT) expect(lief(r.trace, teil)).toBe(true);
    // jeder Wrapper des Repos lief (der Stand-in von e2e-claude-gate.sh schreibt „gate“, der von e2e-clean-review.sh „review“)
    const lauf = (f: string): string => ({ "e2e-claude-gate.sh": "gate", "e2e-clean-review.sh": "review" } as Record<string, string>)[f] ?? wrapperName(f);
    expect(WRAPPER.filter((f) => !lief(r.trace, lauf(f)))).toEqual([]);
    expect(WRAPPER).toContain("e2e-postland-audit.sh");
    expect(r.trace.filter((l) => l.startsWith("isolated ")).map((l) => l.split(" ")[1]).sort()).toEqual(["1/4", "2/4", "3/4", "4/4"]);
    for (const tor of ["tsc", "build", "pins"]) expect(r.out).toMatch(new RegExp(`^job tor-${tor} rc=0 ms=\\d+ limit=300000$`, "m"));
    for (const job of ["local", "gate", "review", "a1", "a2", "a3", "a4"]) expect(r.out).toMatch(new RegExp(`^job ${job} rc=0 `, "m"));
  }, 60_000);
  test("ein Kandidat ohne große Units fährt nach dem Tor weiter local neben den kleinen Shards s1–s3", async () => {
    const r = await fahre("");
    expect(r.out).toMatch(/^merge-check green \d+$/m);
    expect(r.trace.filter((l) => l.startsWith("isolated ")).map((l) => l.split(" ")[1]).sort()).toEqual(["1/3", "2/3", "3/3"]);
    for (const job of ["local", "s1", "s2", "s3"]) expect(r.out).toMatch(new RegExp(`^job ${job} rc=0 `, "m"));
    expect(r.out).not.toMatch(/^job a\d /m);
  }, 60_000);
  test("ein roter Unit-Test macht den Check weiter rot, und sein Wackler-Nachlauf fährt die Unit-Tests ohne das Tor", async () => {
    const r = await fahre("unit");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^job local rc=1 /m);
    expect(r.out).toMatch(/^merge-check red \d+ — local $/m);
    expect(r.out).toContain("wackler local nachlauf die Unit-Tests wie im Lauf");
    expect(r.out).toMatch(/^wackler-pruefung local rot rot .*eine Einheit$/m);
    // das Tor lief einmal, die Unit-Tests dreimal: im Lauf und in beiden Nachläufen
    expect(r.trace.filter((l) => l === "tsc")).toHaveLength(1);
    expect(r.trace.filter((l) => l === "units")).toHaveLength(3);
  }, 120_000);
});
