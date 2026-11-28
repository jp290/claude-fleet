// Mangel 380: ein Merge-Check, dessen Server unter ihm endete, hinterlässt ein Wort, das der nächste Start schreibt. Jedes Leben ist ein
// eigener Serverprozess (server/branches.drive.ts) mit dem Boot-Abgleich des echten Starts (server.ts#settleLostChecks); der Check ist eine
// Attrappe von ci/merge-check.ts, die so lange lebt, wie der Test es will. Gelesen wird, was die Orchestratorin liest: GET /api/branches und
// die Zeilen in merge-checks.jsonl.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { abschliessen, type LaufMarke, markeSetzen, markenLesen } from "./check-verlust";
import { type Answer, branchTestkit, commitIn, get, LIFE_DEADLINE_MS, post, rowsOf, sh } from "./branches-testkit";
import { tempOrdner } from "./temp-ordner";

const tempDir = tempOrdner();

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
// ein zweites Kit, dessen `cleanup` ein Test selbst ruft: was danach noch lebt, hätte der Testlauf zurückgelassen
const verwaist = branchTestkit();
afterAll(verwaist.cleanup);

// eine Attrappe des Merge-Checks: wartet auf <repo>/go, schreibt dann ein rotes Urteil wie ci/merge-check.ts. Ihr Server startet sie
// als eigenes Kind, das sein Ende überlebt (server.ts#startBranchCheck), und kein `cleanup` kennt sie: darum endet sie selbst, sobald
// ihr Repo weg ist (das Kit räumte auf) oder die Frist eines Tests um ist (der Lauf starb vor dem Aufräumen)
const WARTET = "import { appendFileSync, existsSync } from \"node:fs\";\n"
  + "const [branch, , base] = process.argv.slice(2);\n"
  + "const git = (...a: string[]) => Bun.spawnSync([\"git\", ...a]).stdout.toString().trim();\n"
  + `const bis = Date.now() + ${LIFE_DEADLINE_MS * 3};\n`
  + "while (!existsSync(\"go\")) { if (!existsSync(\".git\") || Date.now() > bis) process.exit(0); await Bun.sleep(50); }\n"
  + "appendFileSync(`${git(\"rev-parse\", \"--path-format=absolute\", \"--git-common-dir\")}/merge-checks.jsonl`, JSON.stringify({ at: Date.now(), branch, base, tip: git(\"rev-parse\", branch!), main: git(\"rev-parse\", \"main\"), verdict: \"red\", mergeable: false, why: \"Attrappe\" }) + \"\\n\");\n";

async function begonnen(stub: string, kit: { fixture: typeof fixture; life: typeof life } = { fixture, life }) {
  const { fixture: neu, life: leben } = kit;
  const f = neu();
  mkdirSync(join(f.repo, "ci"));
  writeFileSync(join(f.repo, "ci/merge-check.ts"), stub);
  sh(f.repo, "add", "ci/merge-check.ts");
  sh(f.repo, "commit", "-q", "-m", "merge-check");
  const [made] = await leben(f, [post("/api/branches", { repo: f.repo, name: "Verlust" })]);
  const tip = commitIn(String(made?.body.path), "v.txt", "Arbeit");
  const [started] = await leben(f, [post("/api/branches/check", { repo: f.repo, branch: "branch/verlust" })]);
  expect(started).toMatchObject({ status: 202, body: { tip } });
  const common = join(f.repo, ".git");
  const marken = readdirSync(join(common, "merge-checks.laufend"));
  expect(marken).toHaveLength(1);
  const pid = Number(marken[0]!.replace(".json", ""));
  return { f, tip, common, pid };
}
const ledger = (common: string): Record<string, unknown>[] => !existsSync(join(common, "merge-checks.jsonl")) ? []
  : readFileSync(join(common, "merge-checks.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const checkOf = (a: Answer | undefined, repo: string) => rowsOf(a!, repo).branches.find((b) => b.branch === "branch/verlust")?.check;
async function tot(pid: number): Promise<void> {
  for (let i = 0; i < 100; i++) { try { process.kill(pid, 0); } catch { return; } await Bun.sleep(50); }
  throw new Error(`pid ${pid} lebt noch`);
}

describe("ein Merge-Check, den niemand mehr führt, sagt es", () => {
  test("stirbt der Check mit seinem Server, schreibt der nächste Start „lost“ mit dem Grund, und das Board zeigt es", async () => {
    const { f, tip, common, pid } = await begonnen(WARTET);
    // was der Watchdog am 14.11. tat: der Server ist weg (das Leben ist zu Ende), und sein Kind stirbt mit
    process.kill(pid, "SIGKILL");
    await tot(pid);
    const [view] = await life(f, [get("/api/branches")],
      { FLEET_BOOT_CAUSE: "watchdog", FLEET_BOOT_WHY: "health: mem=1692MB over 1536MB" });
    const check = checkOf(view, f.repo);
    expect(check?.state).toBe("uncheckable");
    expect(check?.why).toContain("verloren: der Check (pid ");
    expect(check?.why).toContain("der Server, der ihn startete, endete unter ihm (Watchdog-Neustart: health: mem=1692MB over 1536MB)");
    const rows = ledger(common);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ branch: "branch/verlust", tip, base: "main", verdict: "lost", mergeable: false, exit: 3, lost: { pid } });
    expect(readdirSync(join(common, "merge-checks.laufend"))).toEqual([]);
    // ein weiterer Start schreibt keine zweite Zeile
    const [again] = await life(f, [get("/api/branches")]);
    expect(checkOf(again, f.repo)?.state).toBe("uncheckable");
    expect(ledger(common)).toHaveLength(1);
  }, LIFE_DEADLINE_MS * 3);

  test("überlebt der Check seinen Server, läuft er auf dem Board weiter, und sein eigenes Urteil bleibt", async () => {
    const { f, common, pid } = await begonnen(WARTET);
    const [during] = await life(f, [get("/api/branches")]);
    expect(checkOf(during, f.repo)?.state).toBe("running");
    writeFileSync(join(f.repo, "go"), "");
    await tot(pid);
    const [after] = await life(f, [get("/api/branches")]);
    expect(checkOf(after, f.repo)).toEqual({ state: "red", at: expect.any(Number), why: "Attrappe" });
    expect(ledger(common).map((r) => r.verdict)).toEqual(["red"]);
    expect(readdirSync(join(common, "merge-checks.laufend"))).toEqual([]);
  }, LIFE_DEADLINE_MS * 3);

  test("endet der Check bei laufendem Server ohne Zeile, schreibt der Server sie selbst", async () => {
    const f = fixture();
    mkdirSync(join(f.repo, "ci"));
    writeFileSync(join(f.repo, "ci/merge-check.ts"), "process.exit(1);\n");
    sh(f.repo, "add", "ci/merge-check.ts");
    sh(f.repo, "commit", "-q", "-m", "merge-check");
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Verlust" })]);
    commitIn(String(made?.body.path), "v.txt", "Arbeit");
    const file = join(f.repo, ".git", "merge-checks.jsonl");
    const [started, waited, view] = await life(f, [post("/api/branches/check", { repo: f.repo, branch: "branch/verlust" }),
      { until: file, ms: 10_000, enthaelt: "\"lost\"" }, get("/api/branches")]);
    expect(started?.status).toBe(202);
    expect(waited?.status).toBe(200);
    expect(checkOf(view, f.repo)?.why).toContain("der Check-Prozess endete mit exit 1 ohne eigene Zeile");
  }, LIFE_DEADLINE_MS * 2);

  // 27.11.: ein Unit-Lauf ließ `bun ci/merge-check.ts branch/verlust` aus …/fleet-branches-*/f2/repo 5 h 28 min mit ppid 1 laufen
  test("endet ein Test nach dem Start der Attrappe, ohne sie zu lösen, lebt sie nach dem Aufräumen nicht weiter", async () => {
    const { pid } = await begonnen(WARTET, verwaist);
    verwaist.cleanup();
    try { await tot(pid); } finally { try { process.kill(pid, "SIGKILL"); } catch { /* schon tot */ } }
  }, LIFE_DEADLINE_MS * 3);
});

describe("die Verlustzeile entsteht nur, wenn der Lauf keine eigene schrieb", () => {
  const m: LaufMarke = { branch: "branch/x", tip: "a".repeat(40), base: "main", pid: 4242, startedAt: 1_000, server: 1 };
  const mit = (rows: Record<string, unknown>[]) => {
    const common = tempDir("check-verlust-");
    writeFileSync(join(common, "merge-checks.jsonl"), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
    markeSetzen(common, m);
    return common;
  };
  test("der Check las eine neuere Spitze und schrieb sein Urteil für sie: keine Verlustzeile", () => {
    const common = mit([{ at: 2_000, branch: "branch/x", tip: "b".repeat(40), verdict: "green", mergeable: true }]);
    expect(abschliessen(common, m, "Grund", 3_000)).toBeNull();
    expect(markenLesen(common)).toEqual([]);
    expect(ledger(common)).toHaveLength(1);
  });
  test("der Check brach ab, bevor er die Spitze las (Zeile ohne Tip): sein Fehler bleibt das letzte Wort", () => {
    const common = mit([{ at: 2_000, branch: "branch/x", verdict: "error", mergeable: false, exit: 3, why: "rev-parse main scheiterte" }]);
    expect(abschliessen(common, m, "Grund", 3_000)).toBeNull();
    expect(ledger(common).map((r) => r.verdict)).toEqual(["error"]);
  });
  test("eine Zeile vor dem Start des Laufs oder eines anderen Branches zählt nicht", () => {
    const common = mit([{ at: 500, branch: "branch/x", tip: m.tip, verdict: "green", mergeable: true },
      { at: 2_000, branch: "branch/xy", tip: m.tip, verdict: "red", mergeable: false }]);
    expect(abschliessen(common, m, "Grund", 3_000)).toMatchObject({ verdict: "lost", branch: "branch/x", tip: m.tip });
    expect(ledger(common).map((r) => r.verdict)).toEqual(["green", "red", "lost"]);
  });
});
