// DER RUNNER AM HELFER (ci/merge-check-run.sh): ci/merge-check.ts#runOnHelper schickt ihn als Text
// auf stdin — `sh -s -- <sha> <units>`, stdin: Bun.file(runner) —, also ist $0 dort `sh` und nennt
// keinen Pfad. Ein `$0`-nales `. "$(dirname "$0")/ci-busy.sh"` suchte im cwd (das Home des Helfers)
// und starb mit Exit 2, bevor active, run.lock und ein Urteil entstanden (dash gemessen). Hier
// fährt der Runner so, wie der Check ihn startet: per stdin, in einem leeren cwd, gegen eine
// CI_HOME-Attrappe mit repo.git. Er muss bis in ein Urteil kommen und von den Gesetzen geführt
// werden (audit-wait); ein Kandidat ohne ci-busy.sh läuft ohne sie weiter, statt zu sterben.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
