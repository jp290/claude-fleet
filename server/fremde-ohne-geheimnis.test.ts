// FREMDE HARNESSES BEKOMMEN KEINE GEHEIMNISSE IN DEN WORKTREE (Regel des Owners: seine Daten bleiben bei Anthropic und Google, nie beim
// Modell eines anderen Anbieters; Mein Agent 1.12.: „[Zitat entfernt]“
// 
// ). Gemessen am Baum, den die Tür auscheckt, und an der Zeile, mit der tmux die Pane wirklich startete: das
// Ersatz-codex schreibt seine Argumente. Jedes `life` ist ein Leben des Servers in eigenem Prozess (branches.drive.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, sh, type Fixture } from "./branches-testkit";
import { outsideStateDirOf } from "./state-rule";

const { TMP, BIN, SOCKETS, fixture, life, serve, cleanup } = branchTestkit();
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// das Ersatz-codex: die Versionsprobe der Tür beantwortet es, sonst schreibt es seine Argumente je Ordner und wartet
writeFileSync(join(BIN, "codex"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex-cli 0.160.0"; exit 0; fi\n`
  + `f="${ARGV}/codex-$(basename "$PWD")"\n: > "$f.tmp"\nfor a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`,
  { mode: 0o755 });
afterAll(cleanup);
// Codex ist in Fleets Register pausiert (model-register.ts#HARNESS_AVAILABILITY); für diese Proben wieder offen, ohne je ein Modell zu fragen
const CODEX_OFFEN = { FLEET_HARNESS_RESUME: "codex" };

// was Fleet einem Claude-Baum aus dem Checkout kopiert (server/pi-zai-fence.ts#PRIVATE_SCAFFOLD ohne CLAUDE.md): hier nur Attrappen
const GERUEST = [".env", "OWNER.md", ".claude/settings.local.json"];
function mitGeruest(f: Fixture): void {
  writeFileSync(join(f.repo, ".gitignore"), `${GERUEST.join("\n")}\n`);
  sh(f.repo, "add", ".gitignore");
  sh(f.repo, "commit", "-q", "-m", "ignore");
  writeFileSync(join(f.repo, ".env"), "ATTRAPPE=nicht-geheim\n");
  writeFileSync(join(f.repo, "OWNER.md"), "Attrappe\n");
  mkdirSync(join(f.repo, ".claude"));
  writeFileSync(join(f.repo, ".claude/settings.local.json"), "{}\n");
}
const kopien = (path: string): string[] => GERUEST.filter((x) => existsSync(join(path, x)));
const argsVon = async (cwd: string): Promise<string[]> => {
  const file = join(ARGV, `codex-${basename(cwd)}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  if (!existsSync(file)) throw new Error(`codex startete nicht in ${cwd}`);
  return readFileSync(file, "utf8").split("\0").filter(Boolean);
};
const sandboxAuf = (args: string[]): string | null => { const i = args.indexOf("--sandbox"); return i >= 0 ? args[i + 1] ?? null : null; };
type Gespeichert = { harness?: string; selfToken?: string; cwd?: string };
const slotOf = (f: Fixture, slot: number): Gespeichert => (persisted(f).slots as Record<string, Gespeichert> | undefined)?.[String(slot)] ?? {};
const als = (self: string, step: ReturnType<typeof post>) => ({ ...step, token: null, self });

describe("1. die private Kopie bekommt nur Claude Code", () => {
  test("ein neuer Baum: Claude bekommt .env, OWNER.md und settings.local.json, Codex und pi keine davon", async () => {
    const f = fixture();
    mitGeruest(f);
    const [claude, codex, pi] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Claude Baum" }),
      post("/api/branches", { repo: f.repo, name: "Codex Baum", harness: "codex" }),
      post("/api/branches", { repo: f.repo, name: "Pi Baum", harness: "pi" })]);
    expect([claude?.status, codex?.status, pi?.status]).toEqual([201, 201, 201]);
    expect(kopien(String(claude?.body.path))).toEqual(GERUEST);
    expect(kopien(String(codex?.body.path))).toEqual([]);
    expect(kopien(String(pi?.body.path))).toEqual([]);
  }, LIFE_DEADLINE_MS * 2);

  test("ein Baum, in dem vorher Claude arbeitete: öffnet Codex ihn, ist die Kopie vor dem Start weg; die Datei im Checkout bleibt", async () => {
    const f = fixture();
    mitGeruest(f);
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Wechsel" })]);
    const path = String(made?.body.path);
    expect(kopien(path)).toEqual(GERUEST);
    const [auf] = await life(f, [post("/api/branches/open", { repo: f.repo, branch: "branch/wechsel", harness: "codex" }), "save"], CODEX_OFFEN);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    await argsVon(path);
    expect(kopien(path)).toEqual([]);
    expect(kopien(f.repo)).toEqual(GERUEST);
  }, LIFE_DEADLINE_MS * 2);
});

describe("2. die Branch-Tür weist einen Harness ab, der keine Branches darf", () => {
  test("die Owner-Tür: pi-unfenced und pi-zai-unfenced mit dem Grund, und kein Sitz entsteht", async () => {
    const f = fixture();
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Tuer" })]);
    expect(made?.status).toBe(201);
    const antworten = await life(f, [
      post("/api/branches/open", { repo: f.repo, branch: "branch/tuer", harness: "pi-unfenced" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/tuer", harness: "pi-zai-unfenced" }), "save"]);
    for (const [a, h] of [[antworten[0], "pi-unfenced"], [antworten[1], "pi-zai-unfenced"]] as const) {
      expect(a?.status).toBe(400);
      expect(String(a?.body.error)).toBe(`harness ${h} is main-session only — it may not work on a branch, so the branch door does not open it`);
    }
    expect(Object.values((persisted(f).slots ?? {}) as Record<string, Gespeichert>).filter((s) => s.cwd)).toEqual([]);
  }, LIFE_DEADLINE_MS * 2);

  test("die Self-Tür: ein Claude-Sitz öffnet keinen solchen Harness auf einem Branch (am Mac agy, auf Linux pi-unfenced)", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6" };
    const [leit, made] = await life(f, [
      post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions" }),
      post("/api/branches", { repo: f.repo, name: "Kind" }), "save"], env);
    expect([leit?.status, made?.status]).toEqual([200, 201]);
    const harness = process.platform === "darwin" ? "agy" : "pi-unfenced";
    const [kind] = await life(f, [als(String(slotOf(f, 1).selfToken), post("/api/self/branches/open", { branch: "branch/kind", harness, goal: "x" })), "save"], env);
    expect(kind?.status).toBe(400);
    expect(String(kind?.body.error)).toBe(`harness ${harness} is main-session only — it may not work on a branch, so the branch door does not open it`);
  }, LIFE_DEADLINE_MS * 3);
});

describe("3. Codex startet in workspace-write, mehr nur, wenn die Öffnung es nennt", () => {
  test("ohne Angabe workspace-write auf der Zeile, mit permissions danger-full-access genau das", async () => {
    const f = fixture();
    const [eng, weit] = await life(f, [
      post("/api/branches", { repo: f.repo, name: "Eng" }), post("/api/branches", { repo: f.repo, name: "Weit" })]);
    const [a, b] = await life(f, [
      post("/api/branches/open", { repo: f.repo, branch: "branch/eng", harness: "codex" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/weit", harness: "codex",
        permissions: { sandbox: "danger-full-access", approval: "never" } }), "save"], CODEX_OFFEN);
    expect([a?.status, a?.body.error, b?.status, b?.body.error]).toEqual([200, undefined, 200, undefined]);
    expect(sandboxAuf(await argsVon(String(eng?.body.path)))).toBe("workspace-write");
    expect(sandboxAuf(await argsVon(String(weit?.body.path)))).toBe("danger-full-access");
  }, LIFE_DEADLINE_MS * 2);
});

// Fixrunde 1 (Fleet-Lead): die Regel hängt am Ort — ein verlinkter Worktree eines Repos —, nicht an der Tür
describe("Fixrunde 1: die Kopie folgt dem Harness an jedem Ort, und Fleet löscht nur seine eigene Kopie", () => {
  test("F1 Ordner-Tür und Self-Tür: Codex in einem Worktree, der Kopien trägt, findet keine mehr", async () => {
    const f = fixture();
    mitGeruest(f);
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", ...CODEX_OFFEN };
    const [eins, zwei, leit] = await life(f, [post("/api/branches", { repo: f.repo, name: "Ordner" }),
      post("/api/branches", { repo: f.repo, name: "Selbst" }),
      post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions" }), "save"], env);
    expect([eins?.status, zwei?.status, leit?.status]).toEqual([201, 201, 200]);
    const ordner = String(eins?.body.path), selbst = String(zwei?.body.path);
    expect([kopien(ordner), kopien(selbst)]).toEqual([GERUEST, GERUEST]);
    const [owner, self] = await life(f, [post("/api/slots/2/open", { cwd: ordner, harness: "codex" }),
      als(String(slotOf(f, 1).selfToken), post("/api/self/seats/open", { cwd: selbst, harness: "codex", goal: "x" })), "save"], env);
    expect([owner?.status, owner?.body.error, self?.status, self?.body.error]).toEqual([200, undefined, 200, undefined]);
    await argsVon(ordner);
    await argsVon(selbst);
    expect([kopien(ordner), kopien(selbst), kopien(f.repo)]).toEqual([[], [], GERUEST]);
  }, LIFE_DEADLINE_MS * 3);

  // Fixrunde 2 nimmt die Ausweitung zurück (Variante e): Claude bekommt Kopien nur, wo Fleet den Baum auscheckt, wie auf main
  test("F2 Claude nach Codex: ein Board-Branch, erst mit Codex offen, dann mit Claude, bekommt beim Öffnen keine Kopie zurück; ebenso ein mit Codex angelegter", async () => {
    const f = fixture();
    mitGeruest(f);
    const [wechsel, angelegt] = await life(f, [post("/api/branches", { repo: f.repo, name: "Hin und her" }),
      post("/api/branches", { repo: f.repo, name: "Erst Codex", harness: "codex" })]);
    const pfad = String(wechsel?.body.path);
    const [codex] = await life(f, [post("/api/branches/open", { repo: f.repo, branch: "branch/hin-und-her", harness: "codex" }), "save"], CODEX_OFFEN);
    expect([codex?.status, codex?.body.error]).toEqual([200, undefined]);
    await argsVon(pfad);
    expect([kopien(pfad), kopien(String(angelegt?.body.path))]).toEqual([[], []]);
    const [aus] = await life(f, [post(`/api/slots/${Number(codex?.body.slot)}/kill`, {}), "save"]);
    expect(aus?.status).toBe(200);
    const [claude, claude2] = await life(f, [post("/api/branches/open", { repo: f.repo, branch: "branch/hin-und-her" }),
      post("/api/branches/open", { repo: f.repo, branch: "branch/erst-codex" }), "save"]);
    expect([claude?.status, claude?.body.error, claude2?.status, claude2?.body.error]).toEqual([200, undefined, 200, undefined]);
    expect([kopien(pfad), kopien(String(angelegt?.body.path))]).toEqual([[], []]);
  }, LIFE_DEADLINE_MS * 4);

  test("F3 eigene Dateien: ein Worktree des Owners mit eigener .env — Codex öffnet dort nicht, nennt Datei und Grund, und nichts wird gelöscht", async () => {
    const f = fixture();
    mitGeruest(f);
    const eigen = join(dirname(f.repo), "eigener-baum");
    sh(f.repo, "worktree", "add", "-q", "-b", "eigen", eigen);
    writeFileSync(join(eigen, ".env"), "EIGENE=des-owners\n");
    writeFileSync(join(eigen, "OWNER.md"), readFileSync(join(f.repo, "OWNER.md")));
    const [auf] = await life(f, [post("/api/slots/2/open", { cwd: eigen, harness: "codex" }), "save"], CODEX_OFFEN);
    expect(auf?.status).toBe(400);
    expect(String(auf?.body.error)).toBe("this tree carries private file .env that is not Fleet's copy (not equal to the checkout's) — harness codex gets "
      + "no private file, and Fleet deletes none it did not put there, so it does not open here: move them out of the tree, or open a Claude seat here");
    expect(String(auf?.body.error)).not.toContain("des-owners");
    expect(readFileSync(join(eigen, ".env"), "utf8")).toBe("EIGENE=des-owners\n");
    expect(kopien(eigen)).toEqual([".env", "OWNER.md"]);
    expect(slotOf(f, 2).cwd).toBeUndefined();
  }, LIFE_DEADLINE_MS * 2);
});

// Fixrunde 2 (Fleet-Lead): EIN Ort für jeden Start (openSlot und ensureSlot restart/heal/wake), die Wurzel ist repoRootOf(cwd), ein Fleet-Baum
// ist nur, was gits Register des primären Checkouts nennt; Variante e: Claude bekommt Kopien nur beim Auschecken durch Fleet
const zurueck = (pfad: string, repo: string): void => {
  for (const x of GERUEST) { mkdirSync(dirname(join(pfad, x)), { recursive: true }); writeFileSync(join(pfad, x), readFileSync(join(repo, x))); }
};
// die Pane endet von außen, wie ein Absturz (lagebild-audit.test.ts#paneWeg): nur die Selbstheilung baut sie wieder
const paneWeg = (f: Fixture, slot: number): number =>
  Bun.spawnSync(["tmux", "-u", "-L", f.sock, "kill-session", "-t", `s${slot}`], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } }).exitCode ?? -1;
describe("Fixrunde 2: eine Prüfung an jedem Start, gits Register als Ort", () => {
  test("D1 Ordner-Tür Codex, dann Ordner-Tür Claude in denselben Baum, dann Neustart Codex: nie eine Kopie in Codex' Baum", async () => {
    const f = fixture();
    mitGeruest(f);
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Geteilt", harness: "codex" })]);
    const pfad = String(made?.body.path);
    expect(kopien(pfad)).toEqual([]);
    const [codex, claude] = await life(f, [post("/api/slots/2/open", { cwd: pfad, harness: "codex" }),
      post("/api/slots/3/open", { cwd: pfad }), "save"], CODEX_OFFEN);
    expect([codex?.status, codex?.body.error, claude?.status, claude?.body.error]).toEqual([200, undefined, 200, undefined]);
    await argsVon(pfad);
    expect(kopien(pfad)).toEqual([]);
    const [neu] = await life(f, [post("/api/slots/2/restart", {}), "save"], CODEX_OFFEN);
    expect([neu?.status, neu?.body.error]).toEqual([200, undefined]);
    expect(kopien(pfad)).toEqual([]);
  }, LIFE_DEADLINE_MS * 3);

  test("D1 d) Codex öffnet nicht in einem Baum, in dem ein Claude-Sitz mit seinen Kopien arbeitet, und dessen Dateien bleiben", async () => {
    const f = fixture();
    mitGeruest(f);
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Belegt" })]);
    const pfad = String(made?.body.path);
    expect(kopien(pfad)).toEqual(GERUEST);
    const [claude, codex] = await life(f, [post("/api/slots/2/open", { cwd: pfad }),
      post("/api/slots/3/open", { cwd: pfad, harness: "codex" }), "save"], CODEX_OFFEN);
    expect([claude?.status, claude?.body.error]).toEqual([200, undefined]);
    expect(codex?.status).toBe(400);
    expect(String(codex?.body.error)).toBe("a Claude seat (slot 2) works in this tree with its private files .env, OWNER.md, .claude/settings.local.json — harness "
      + "codex gets no private file, and Fleet pulls none from under a working seat, so it does not open here: open it in another tree, or close slot 2 first");
    expect(kopien(pfad)).toEqual(GERUEST);
    expect(slotOf(f, 3).cwd).toBeUndefined();
  }, LIFE_DEADLINE_MS * 2);

  test("D2 Neustart, Wecken und Heilen eines Codex-Sitzes fragen dieselbe Prüfung: eine Kopie, die inzwischen im Baum liegt, ist danach weg", async () => {
    const f = fixture();
    mitGeruest(f);
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Neustart" })]);
    const pfad = String(made?.body.path);
    const [auf] = await life(f, [post("/api/slots/2/open", { cwd: pfad, harness: "codex" }), "save"], CODEX_OFFEN);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    await argsVon(pfad);
    expect(kopien(pfad)).toEqual([]);
    // restart
    zurueck(pfad, f.repo);
    const [neu] = await life(f, [post("/api/slots/2/restart", {}), "save"], CODEX_OFFEN);
    expect([neu?.status, neu?.body.error]).toEqual([200, undefined]);
    expect(kopien(pfad)).toEqual([]);
    // heal: die Pane endet von außen, und die Selbstheilung eines laufenden Servers (healAlleSlots; FLEET_NACHBAR_HEAL wie lagebild-audit) baut sie neu
    await argsVon(pfad);
    zurueck(pfad, f.repo);
    const argv = join(ARGV, `codex-${basename(pfad)}`);
    expect(paneWeg(f, 2)).toBe(0);
    rmSync(argv);
    const srv = await serve(f, { FLEET_NACHBAR_HEAL: "1", ...CODEX_OFFEN });
    try {
      for (let i = 0; i < 300 && !existsSync(argv); i++) await Bun.sleep(50);
    } finally { await srv.stop(); }
    expect(existsSync(argv)).toBe(true);
    expect(kopien(pfad)).toEqual([]);
    // wake: ein Codex-Ersatz hat keine Sitzungs-Id und kein Rollout, die /sleep annähme; Sitzung und Schlaf stehen darum so in fleet.json, wie sleepSlot sie schreibt
    await argsVon(pfad);
    expect(paneWeg(f, 2)).toBe(0);
    rmSync(argv);
    const stand = JSON.parse(readFileSync(join(f.state, "fleet.json"), "utf8")) as { slots: Record<string, Record<string, unknown>> };
    const sitzung = crypto.randomUUID(); // ein Schlaf gilt nur für die Sitzung, für die er genommen wurde; Codex behält nur eine UUID
    stand.slots["2"]!.sessionId = sitzung;
    stand.slots["2"]!.sleeping = { at: Date.now(), sessionId: sitzung, transcript: join(f.state, "attrappe.jsonl") };
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify(stand));
    zurueck(pfad, f.repo);
    // der Ersatz ist kein Agent, auf den das Wecken wartet: es antwortet nach seinem Spawn „agent not running“; geprüft wird der Spawn selbst
    await life(f, [post("/api/slots/2/wake", {}), "save"], CODEX_OFFEN);
    await argsVon(pfad);
    expect(kopien(pfad)).toEqual([]);
  }, LIFE_DEADLINE_MS * 6);

  test("D3 Codex in einem Unterordner eines Worktrees: die Kopien in dessen Wurzel sind weg", async () => {
    const f = fixture();
    mitGeruest(f);
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Mit Unterordner" })]);
    const pfad = String(made?.body.path);
    expect(kopien(pfad)).toEqual(GERUEST);
    const unter = join(pfad, "unter");
    mkdirSync(unter);
    const [auf] = await life(f, [post("/api/slots/2/open", { cwd: unter, harness: "codex" }), "save"], CODEX_OFFEN);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    await argsVon(unter);
    expect(kopien(pfad)).toEqual([]);
    expect(kopien(f.repo)).toEqual(GERUEST);
  }, LIFE_DEADLINE_MS * 2);

  test("D4 ein Ordner, dessen .git-Datei auf das Repo zeigt, den gits Register aber nicht nennt: Claude bekommt dort keine Kopie, Codex nimmt dort nichts weg", async () => {
    const f = fixture();
    mitGeruest(f);
    const falsch = join(dirname(f.repo), "falsch"), gitdir = join(dirname(f.repo), "falsch-gitdir");
    mkdirSync(falsch);
    mkdirSync(gitdir);
    writeFileSync(join(gitdir, "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(gitdir, "commondir"), `${join(f.repo, ".git")}\n`);
    writeFileSync(join(falsch, ".git"), `gitdir: ${gitdir}\n`);
    expect(sh(falsch, "rev-parse", "--git-common-dir")).toBe(join(f.repo, ".git"));
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", ...CODEX_OFFEN };
    const [claude] = await life(f, [post("/api/slots/2/open", { cwd: falsch }), "save"], env);
    expect([claude?.status, claude?.body.error]).toEqual([200, undefined]);
    expect(kopien(falsch)).toEqual([]);
    writeFileSync(join(falsch, ".env"), readFileSync(join(f.repo, ".env")));
    const [codex] = await life(f, [post("/api/slots/3/open", { cwd: falsch, harness: "codex" }), "save"], env);
    expect([codex?.status, codex?.body.error]).toEqual([200, undefined]);
    await argsVon(falsch);
    expect(kopien(falsch)).toEqual([".env"]);
  }, LIFE_DEADLINE_MS * 3);
});

// FLEETS EIGENES REPO GIBT KEINE .env WEITER (Fleet-Lead 2.12.): ctl.sh und testinstanz.sh fragen den Zustandsordner, der Merge-Check
// läuft im frischen Klon ohne sie, und Bun lüde sie in jedes `bun test` im Baum (ihr einer Leser fragt den Zustandsordner selbst: Mangel 456).
// Was Fleet für sein eigenes Repo hält, hängt am Ordner seiner server.ts. Der Server dieser Proben läuft darum aus einer KOPIE dieses
// Checkouts im Temp-Ordner (Fixrunde 1 D3: kein Zweig, kein Worktree-Eintrag und kein Hook im echten Repo): mit eigenem `git init` ist
// sie Fleets Checkout mit eigenem Objektspeicher, ohne .git der Server einer Testinstanz. Die Bindung liegt wie live im Zustandsordner.
const FLEET = join(import.meta.dir, "..");
// EINE Kopie je Lauf (65 MB), in zwei Gestalten: mit eigenem `git init` Fleets Checkout, ohne .git der Server einer Testinstanz.
// Jede Probe verlangt ihre Gestalt selbst, so hält sie auch allein gefahren und in jeder Reihenfolge.
const KOPIE = join(TMP, "fleet-kopie");
function fleetKopie(gestalt: "checkout" | "instanz"): string {
  if (!existsSync(KOPIE)) {
    const ls = Bun.spawnSync(["git", "-C", FLEET, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { stdin: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
    if (ls.exitCode === 0) {
      for (const rel of ls.stdout.toString().split("\0").filter(Boolean)) {
        if (!lstatSync(join(FLEET, rel), { throwIfNoEntry: false })) continue; // getrackt, im Arbeitsbaum gelöscht
        mkdirSync(dirname(join(KOPIE, rel)), { recursive: true });
        cpSync(join(FLEET, rel), join(KOPIE, rel));
      }
    } else cpSync(FLEET, KOPIE, { recursive: true, filter: (src) => !/\/(node_modules|\.git|\.env[^/]*|fleet\.json[^/]*)$/.test(src) }); // ein Auszug ohne git
    symlinkSync(join(FLEET, "node_modules"), join(KOPIE, "node_modules"));
  }
  const hatGit = existsSync(join(KOPIE, ".git"));
  if (gestalt === "checkout" && !hatGit) {
    sh(KOPIE, "init", "-q", "-b", "main");
    sh(KOPIE, "add", ".gitignore", "AGENTS.md");
    sh(KOPIE, "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "Fleets Checkout, als Kopie");
  }
  if (gestalt === "instanz" && hatGit) {
    rmSync(join(KOPIE, ".git"), { recursive: true, force: true });
    rmSync(`${KOPIE}.worktrees`, { recursive: true, force: true });
  }
  return KOPIE;
}
const BINDUNG = "ATTRAPPE_BINDUNG=nicht-geheim\n";
// der Zustandsordner trägt wie live die Bindung und OWNER.md (server/state-dir.ts); eine Attrappe, kein Wert des Besitzers
function mitBindung(f: Fixture): void {
  writeFileSync(join(f.state, ".env"), BINDUNG);
  writeFileSync(join(f.state, "OWNER.md"), "Attrappe\n");
}
// ein git, das genau eine Frage nicht beantwortet, solange die Marke liegt: die nach dem Objektspeicher, an der Fleet sein eigenes Repo erkennt
const GIT_KAPUTT = join(TMP, "git-kaputt");
// ...und das, solange die zweite Marke liegt, die Datei, die sie nennt, unlesbar macht (ein Ordner an ihrer Stelle: das hält auch für root).
// So wird die Bindung erst NACH dem Boot unlesbar; vorher lüde der Server sie nicht und startete gar nicht (server/state-env.ts).
const BINDUNG_ZU = join(TMP, "bindung-zu");
const ECHTES_GIT = Bun.which("git")!;
writeFileSync(join(BIN, "git"), `#!/bin/sh\nif [ -e '${GIT_KAPUTT}' ]; then for a in "$@"; do [ "$a" = "--git-common-dir" ] && exit 1; done; fi\n`
  + `if [ -e '${BINDUNG_ZU}' ]; then p=$(cat '${BINDUNG_ZU}'); rm -f "$p" 2>/dev/null; mkdir -p "$p"; fi\nexec '${ECHTES_GIT}' "$@"\n`, { mode: 0o755 });

describe("Fleets eigenes Repo gibt keine .env in einen neuen Baum, ein fremdes Repo schon", () => {
  test("ein Baum von Fleets eigenem Checkout trägt keine .env; ein fremdes Repo mit gitignorierter .env gibt sie einem Claude-Sitz weiter und keinem anderen", async () => {
    const fleet = fleetKopie("checkout");
    const f = fixture();
    mitGeruest(f);
    mitBindung(f);
    const [eigen, claude, codex] = await life(f, [
      post("/api/slots/5/open-worktree", { repo: fleet, branch: "eigener-baum" }),
      post("/api/slots/6/open-worktree", { repo: f.repo, branch: "fremd-claude" }),
      post("/api/slots/7/open-worktree", { repo: f.repo, branch: "fremd-codex", harness: "codex" }), "save"], CODEX_OFFEN, fleet);
    expect([eigen?.status, eigen?.body.error, claude?.status, claude?.body.error, codex?.status, codex?.body.error])
      .toEqual([200, undefined, 200, undefined, 200, undefined]);
    // Fleets eigener Baum: keine .env; OWNER.md kommt wie bisher aus dem Zustandsordner mit, die Kopie lief also
    const baum = String(eigen?.body.cwd);
    expect(existsSync(join(baum, "AGENTS.md"))).toBe(true);
    expect(kopien(baum)).toEqual(["OWNER.md"]);
    // das fremde Repo: der Claude-Sitz bekommt die gitignorierte .env, Codex nichts
    expect(kopien(String(claude?.body.cwd))).toEqual(GERUEST);
    expect(kopien(String(codex?.body.cwd))).toEqual([]);
  }, LIFE_DEADLINE_MS * 2);

  // Fixrunde 1 D2 b: ein Fehler fällt in die geschlossene Richtung
  test("scheitert git an der Frage, wessen Repo das ist, bekommt der Baum von Fleets Checkout die Bindung aus dem Zustandsordner trotzdem nicht", async () => {
    const fleet = fleetKopie("checkout");
    const f = fixture();
    mitBindung(f);
    try {
      // die Marke liegt erst nach dem Boot: der Server kennt sein Repo, und die Frage scheitert, während er den Baum anlegt
      const [, eigen] = await life(f, [{ datei: GIT_KAPUTT, text: "x", ms: 0 },
        post("/api/slots/5/open-worktree", { repo: fleet, branch: "baum-bei-git-fehler" }), "save"], {}, fleet);
      expect([eigen?.status, eigen?.body.error]).toEqual([200, undefined]);
      expect(kopien(String(eigen?.body.cwd))).toEqual(["OWNER.md"]);
    } finally { rmSync(GIT_KAPUTT, { force: true }); }
  }, LIFE_DEADLINE_MS * 2);

  // Fixrunde 1 D2 a: die Kopie der Bindung, die ein früherer Checkout in einem Baum ließ, wandert nicht weiter
  test("eine .env, die der Bindung im Zustandsordner Byte für Byte gleicht, kommt in keinen Baum, auch aus einem fremden Repo nicht, mit und ohne .worktreeinclude", async () => {
    const f = fixture();
    mitGeruest(f);
    mitBindung(f);
    writeFileSync(join(f.repo, ".env"), BINDUNG);
    const zweites = join(dirname(f.repo), "mit-liste");
    mkdirSync(zweites);
    sh(zweites, "init", "-q", "-b", "main");
    writeFileSync(join(zweites, ".gitignore"), ".env\nOWNER.md\n");
    writeFileSync(join(zweites, ".worktreeinclude"), ".env\nOWNER.md\n");
    sh(zweites, "add", ".gitignore", ".worktreeinclude");
    sh(zweites, "commit", "-q", "-m", "start");
    writeFileSync(join(zweites, ".env"), BINDUNG);
    writeFileSync(join(zweites, "OWNER.md"), "Attrappe\n");
    const [fest, liste] = await life(f, [post("/api/slots/5/open-worktree", { repo: f.repo, branch: "gleiche-kopie" }),
      post("/api/slots/6/open-worktree", { repo: zweites, branch: "gleiche-kopie" }), "save"]);
    expect([fest?.status, fest?.body.error, liste?.status, liste?.body.error]).toEqual([200, undefined, 200, undefined]);
    expect(kopien(String(fest?.body.cwd))).toEqual(["OWNER.md", ".claude/settings.local.json"]);
    expect(kopien(String(liste?.body.cwd))).toEqual(["OWNER.md"]);
  }, LIFE_DEADLINE_MS * 2);

  // Fixrunde 2 (fail closed): eine unlesbare Bindung lässt sich mit nichts vergleichen, also gilt jede .env als ihre Kopie
  test("lässt sich die Bindung im Zustandsordner nicht lesen, kommt keine .env in einen neuen Baum", async () => {
    const f = fixture();
    mitGeruest(f);
    mitBindung(f);
    try {
      const [, lane] = await life(f, [{ datei: BINDUNG_ZU, text: join(f.state, ".env"), ms: 0 },
        post("/api/slots/5/open-worktree", { repo: f.repo, branch: "bindung-unlesbar" }), "save"]);
      expect([lane?.status, lane?.body.error]).toEqual([200, undefined]);
      expect(lstatSync(join(f.state, ".env")).isDirectory()).toBe(true);
      expect(kopien(String(lane?.body.cwd))).toEqual(["OWNER.md", ".claude/settings.local.json"]);
    } finally { rmSync(BINDUNG_ZU, { force: true }); }
  }, LIFE_DEADLINE_MS * 2);

  // Fixrunde 1 D1 und Fixrunde 2 R1: ein Server ohne git zählt jeden Ordner unter sich zu Fleets Baum (server.ts#fleetBaumVon), auch ein
  // fremdes Repo unter home/, und kennt eine andere Fleet nicht als seine. Deren Repo erkennt er an ihrem Zustandsordner.
  test("in einer Testinstanz (Server ohne git): ein Baum einer Fleet mit gealterter .env-Kopie gibt sie nicht weiter, ein fremdes Repo unter ihrem home/ gibt seine einem Claude-Sitz", async () => {
    const instanz = fleetKopie("instanz");
    const git = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      sh(dir, "init", "-q", "-b", "main");
      writeFileSync(join(dir, ".gitignore"), ".env\nOWNER.md\n");
      sh(dir, "add", ".gitignore");
      sh(dir, "commit", "-q", "-m", "start");
    };
    // die andere Fleet: ihr Hauptcheckout, ihr Zustandsordner dort, wo die Regel ihn hinlegt (server/state-rule.ts), und ein Baum von ihr,
    // in dem ein früherer Checkout eine Kopie der Bindung ließ, die seither von der Bindung abweicht
    const haupt = join(TMP, "andere-fleet"), baum = join(TMP, "andere-fleet.worktrees", "alt"), heim = join(TMP, "heim");
    git(haupt);
    sh(haupt, "worktree", "add", "-q", "-b", "alt", baum);
    writeFileSync(join(baum, ".env"), "ATTRAPPE_BINDUNG=gealtert\n");
    writeFileSync(join(baum, "OWNER.md"), "Attrappe\n");
    const zustand = outsideStateDirOf(haupt, heim);
    mkdirSync(zustand, { recursive: true });
    writeFileSync(join(zustand, ".env"), BINDUNG);
    const fremd = join(instanz, "home", "fremd");
    git(fremd);
    writeFileSync(join(fremd, ".env"), "ATTRAPPE=nicht-geheim\n");
    const f = fixture();
    const [vonFleet, vonFremd] = await life(f, [post("/api/slots/5/open-worktree", { repo: baum, branch: "aus-altem-baum" }),
      post("/api/slots/6/open-worktree", { repo: fremd, branch: "fremd-in-instanz" }), "save"], { FLEET_ZUSTAND_HEIM: heim }, instanz);
    expect([vonFleet?.status, vonFleet?.body.error, vonFremd?.status, vonFremd?.body.error]).toEqual([200, undefined, 200, undefined]);
    // OWNER.md kam mit, die Kopie lief also; die gealterte .env blieb, wo sie war
    expect(kopien(String(vonFleet?.body.cwd))).toEqual(["OWNER.md"]);
    expect(String(vonFremd?.body.cwd).startsWith(`${instanz}/`)).toBe(true);
    expect(kopien(String(vonFremd?.body.cwd))).toEqual([".env"]);
  }, LIFE_DEADLINE_MS * 2);
});
