// Das Push-Tor (tools/git-hooks/pre-push, installiert von tools/git-hooks/installieren.ts) an echten Temp-Repos: ein Push geht nur zum
// Hub oder zum Helfer; ein file://-Remote steht für das öffentliche Ziel und wird abgewiesen, außer aus einer Kopie, deren
// freigabe.json zum geschobenen Tip passt. Alles hier liegt in einem Temp-Ordner mit eigenem HOME; keine Git-Config außerhalb.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freigabe } from "../server/veroeffentlichung";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "push-tor-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const home = join(dir, "home");
mkdirSync(home);
// eine Umgebung ohne die Schalter dieser Maschine: kein Hub-Name, kein Helfer-Host, kein CI_HOME, keine globale Git-Config
const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(FLEET_|MERGE_CHECK_|CI_HOME$|GIT_)/.test(k) && k !== "HOME")) as Record<string, string>;
Object.assign(env, { HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "Agent", GIT_AUTHOR_EMAIL: "agent@example.invalid", GIT_COMMITTER_NAME: "Agent", GIT_COMMITTER_EMAIL: "agent@example.invalid" });

const git = (cwd: string, ...a: string[]): { code: number; out: string; err: string } => {
  const r = Bun.spawnSync(["git", "-C", cwd, ...a], { env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, out: r.stdout.toString().trim(), err: r.stderr.toString() };
};
const ok = (cwd: string, ...a: string[]): string => { const r = git(cwd, ...a); expect([a.join(" "), r.code, r.err.slice(-300)]).toEqual([a.join(" "), 0, r.err.slice(-300)]); return r.out; };
const bare = (name: string): string => { const p = join(dir, name); ok(dir, "init", "-q", "--bare", p); return p; };
const installieren = (repo: string): { code: number; out: string } => {
  const r = Bun.spawnSync(["bun", join(import.meta.dir, "git-hooks", "installieren.ts"), repo], { env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode ?? -1, out: r.stdout.toString() + r.stderr.toString() };
};
const refs = (repo: string): string => git(repo, "for-each-ref", "--format=%(refname) %(objectname)").out;

// das Arbeitsrepo mit seinen schon vorhandenen Hooks (wie graphifys post-checkout und post-commit), dem Hub und dem „öffentlichen“ Ziel
const arbeit = join(dir, "arbeit");
mkdirSync(arbeit);
ok(arbeit, "init", "-q", "-b", "main");
writeFileSync(join(arbeit, "a.txt"), "eins\n");
ok(arbeit, "add", "-A"); ok(arbeit, "commit", "-q", "-m", "feat: eins");
const hooks = join(arbeit, ".git", "hooks");
for (const h of ["post-checkout", "post-commit"]) { writeFileSync(join(hooks, h), `#!/bin/sh\n# ${h} eines anderen Werkzeugs\nexit 0\n`); chmodSync(join(hooks, h), 0o755); }
const vorher = Object.fromEntries(["post-checkout", "post-commit"].map((h) => [h, readFileSync(join(hooks, h), "utf8")]));
const hub = bare("hub.git"), oeffentlich = `file://${bare("oeffentlich.git")}`;
ok(arbeit, "remote", "add", "hub", hub);
ok(arbeit, "remote", "add", "github", oeffentlich);

describe("der Installer", () => {
  test("legt den Hook in den gemeinsamen Hook-Ordner, lässt die anderen Hooks, wie sie sind, und ist wiederholbar", () => {
    const r = installieren(arbeit);
    expect([r.code, r.out]).toEqual([0, `push-tor installiert: ${join(hooks, "pre-push")}\n`]);
    expect(readFileSync(join(hooks, "pre-push"), "utf8")).toBe(readFileSync(join(import.meta.dir, "git-hooks", "pre-push"), "utf8"));
    for (const h of ["post-checkout", "post-commit"]) expect(readFileSync(join(hooks, h), "utf8")).toBe(vorher[h]!);
    expect(installieren(arbeit).out).toContain("ist schon installiert");
  });
  test("überschreibt nie einen fremden pre-push-Hook", () => {
    const anderes = join(dir, "anderes");
    mkdirSync(anderes); ok(anderes, "init", "-q");
    writeFileSync(join(anderes, ".git", "hooks", "pre-push"), "#!/bin/sh\n# fremd\nexit 0\n");
    const r = installieren(anderes);
    expect(r.code).toBe(1);
    expect(r.out).toContain("fremder pre-push-Hook");
    expect(readFileSync(join(anderes, ".git", "hooks", "pre-push"), "utf8")).toBe("#!/bin/sh\n# fremd\nexit 0\n");
    // ein fremder Hook, der den Satz des Tors nur zitiert, ist kein eigener: erkannt wird nur die zweite Zeile
    const zitiert = "#!/bin/sh\n# mein eigener Hook\n# übernommen aus: # push-tor: Fleets pre-push hook\nexit 0\n";
    writeFileSync(join(anderes, ".git", "hooks", "pre-push"), zitiert);
    expect(installieren(anderes).code).toBe(1);
    expect(readFileSync(join(anderes, ".git", "hooks", "pre-push"), "utf8")).toBe(zitiert);
  });
});

describe("das Tor im Arbeitsrepo und seinen Worktrees", () => {
  test("zum Hub geht ein Push, per Name und per URL", () => {
    ok(arbeit, "push", "-q", "hub", "main");
    ok(arbeit, "push", "-q", hub, "HEAD:refs/heads/zwei");
    expect(refs(hub).split("\n").length).toBe(2);
  });
  test("zum öffentlichen Ziel geht nichts: nicht per Remote-Name, nicht per URL, nicht aus einem Worktree", () => {
    const n = git(arbeit, "push", "github", "main");
    expect(n.code).not.toBe(0);
    expect(n.err).toContain("push-tor: refused");
    expect(git(arbeit, "push", oeffentlich, "main").err).toContain("push-tor: refused");
    const wt = join(dir, "arbeit-wt");
    ok(arbeit, "worktree", "add", "-q", "-b", "zweig", wt);
    const w = git(wt, "push", oeffentlich, "zweig");
    expect([w.code === 0, w.err.includes("push-tor: refused")]).toEqual([false, true]);
    expect(refs(oeffentlich.slice("file://".length))).toBe("");
  });
  test("eine freigabe.json neben einem Checkout (kein bare Repo) öffnet nichts", () => {
    writeFileSync(join(dir, "freigabe.json"), "{}");
    expect(git(arbeit, "push", oeffentlich, "main").err).toContain("This repo is no cleaned copy");
    rmSync(join(dir, "freigabe.json"));
  });
  test("zum Helfer geht ein Push: der lokale ~/ci/repo.git und jedes ssh-Ziel auf dem Host des Hubs; ein anderer Host nicht", () => {
    const helfer = join(home, "ci", "repo.git");
    mkdirSync(join(home, "ci")); ok(dir, "init", "-q", "--bare", helfer);
    ok(arbeit, "push", "-q", helfer, "main:refs/mc/x");
    expect(refs(helfer)).toContain("refs/mc/x");
    // CI_HOME relativ (zum Repo, in dem der Hook läuft) und mit Schrägstrich am Ende: merge-check.ts löst es auf, der Hook auch
    for (const ci of ["../home/ci/", `${home}/ci//`]) {
      env.CI_HOME = ci;
      try { ok(arbeit, "push", "-q", helfer, `main:refs/mc/ci-${ci.length}`); } finally { delete env.CI_HOME; }
    }
    expect(refs(helfer).split("\n").length).toBe(3);
    // ssh ohne Netz: das Kommando führt den Befehl, den git über ssh schicken würde, lokal aus
    const ssh = join(dir, "ssh.sh");
    writeFileSync(ssh, "#!/bin/sh\neval \"cmd=\\${$#}\"\nexec sh -c \"$cmd\"\n"); chmodSync(ssh, 0o755);
    env.GIT_SSH_COMMAND = ssh;
    try {
      ok(arbeit, "remote", "set-url", "hub", `ssh://hub-host.invalid${hub}`);
      const ziel = bare("helfer-ssh.git");
      ok(arbeit, "push", "-q", `ssh://hub-host.invalid${ziel}`, "main:refs/mc/y");
      expect(refs(ziel)).toContain("refs/mc/y");
      const fremd = git(arbeit, "push", `ssh://anderer-host.invalid${bare("fremd-ssh.git")}`, "main");
      expect(fremd.err).toContain("push-tor: refused");
      env.MERGE_CHECK_HOST = "ci@helfer-host.invalid";
      ok(arbeit, "push", "-q", `ssh://helfer-host.invalid${ziel}`, "main:refs/mc/z");
    } finally {
      delete env.GIT_SSH_COMMAND; delete env.MERGE_CHECK_HOST;
      ok(arbeit, "remote", "set-url", "hub", hub);
    }
  });
  test("ein Ziel, das der Owner in der lokalen Git-Config freigibt (fleet.pushtor.erlaubt), geht", () => {
    const extra = bare("extra.git");
    ok(arbeit, "config", "--add", "fleet.pushtor.erlaubt", extra);
    ok(arbeit, "push", "-q", extra, "main");
    ok(arbeit, "config", "--unset-all", "fleet.pushtor.erlaubt");
    expect(git(arbeit, "push", extra, "main:refs/heads/nochmal").err).toContain("push-tor: refused");
  });
  test("fleet.pushtor.erlaubt zählt nur aus der Config des Repos: nicht aus git -c, nicht aus der Umgebung, nicht global", () => {
    const extra = bare("extra2.git");
    expect(git(arbeit, "-c", `fleet.pushtor.erlaubt=${extra}`, "push", extra, "main").err).toContain("push-tor: refused");
    env.GIT_CONFIG_COUNT = "1"; env.GIT_CONFIG_KEY_0 = "fleet.pushtor.erlaubt"; env.GIT_CONFIG_VALUE_0 = extra;
    try { expect(git(arbeit, "push", extra, "main").err).toContain("push-tor: refused"); }
    finally { delete env.GIT_CONFIG_COUNT; delete env.GIT_CONFIG_KEY_0; delete env.GIT_CONFIG_VALUE_0; }
    const global = join(dir, "global.gitconfig");
    writeFileSync(global, `[fleet "pushtor"]\n\terlaubt = ${extra}\n`);
    env.GIT_CONFIG_GLOBAL = global;
    try { expect(git(arbeit, "push", extra, "main").err).toContain("push-tor: refused"); } finally { env.GIT_CONFIG_GLOBAL = "/dev/null"; }
    expect(refs(extra)).toBe("");
  });
});

describe("das Tor in einer bereinigten Kopie", () => {
  // die Kopie, wie tools/veroeffentlichung.ts sie hinterlässt: <ziel>/mirror.git (bare, ohne Remote), bericht.json, freigabe.json
  const ziel = join(dir, "kopie"), mirror = join(ziel, "mirror.git");
  mkdirSync(ziel);
  ok(dir, "clone", "-q", "--mirror", "--no-local", arbeit, mirror);
  ok(mirror, "remote", "remove", "origin");
  for (const r of git(mirror, "for-each-ref", "--format=%(refname)").out.split("\n")) if (r !== "refs/heads/main") ok(mirror, "update-ref", "-d", r);
  ok(mirror, "tag", "-a", "v1", "-m", "v1", "main");
  writeFileSync(join(ziel, "bericht.json"), "{\"rest\": []}\n");
  const schreibeFreigabe = (): void => {
    const r = Object.fromEntries(refs(mirror).split("\n").map((l) => l.split(" ") as [string, string]));
    writeFileSync(join(ziel, "freigabe.json"), JSON.stringify(freigabe(r, { datei: "bericht.json", inhalt: readFileSync(join(ziel, "bericht.json")) })));
  };
  const ziel2 = (): string => { const p = bare(`oeffentlich-${Math.random().toString(36).slice(2)}.git`); return `file://${p}`; };

  test("ohne freigabe.json geht nichts hinaus", () => {
    expect(installieren(mirror).code).toBe(0);
    const r = git(mirror, "push", ziel2(), "main");
    expect([r.code === 0, r.err.includes("No freigabe.json")]).toEqual([false, true]);
  });
  test("mit passender freigabe.json gehen main und der freigegebene Tag hinaus, mit genau ihren Werten", () => {
    schreibeFreigabe();
    const z = ziel2();
    ok(mirror, "push", "-q", z, "refs/heads/main:refs/heads/main", "refs/tags/v1:refs/tags/v1");
    expect(refs(z.slice("file://".length))).toBe(refs(mirror));
  });
  test("ein anderer Tip als der freigegebene, ein Ref außerhalb der Freigabe und ein Löschen gehen nicht", () => {
    schreibeFreigabe();
    const tip = ok(mirror, "rev-parse", "main");
    const neu = ok(mirror, "commit-tree", `${tip}^{tree}`, "-p", tip, "-m", "nach der Freigabe");
    ok(mirror, "update-ref", "refs/heads/main", neu);
    try {
      const z = ziel2();
      expect(git(mirror, "push", z, "main").err).toContain("refs/heads/main");
      expect(git(mirror, "push", z, `${tip}:refs/heads/anders`).err).toContain("refs/heads/anders");
      expect(refs(z.slice("file://".length))).toBe("");
      // ein Ziel, das main schon hat (hineingeholt, nicht geschoben): Löschen ist kein Teil einer Freigabe
      ok(z.slice("file://".length), "fetch", "-q", "--no-tags", mirror, `${tip}:refs/heads/main`);
      expect(git(mirror, "push", z, ":refs/heads/main").err).toContain("deleting a ref");
      expect(refs(z.slice("file://".length))).toBe(`refs/heads/main ${tip}`);
    } finally { ok(mirror, "update-ref", "refs/heads/main", tip); }
  });
  test("ein Bericht, der nach der Freigabe geändert wurde, öffnet nichts mehr", () => {
    schreibeFreigabe();
    writeFileSync(join(ziel, "bericht.json"), "{\"rest\": [\"nachträglich\"]}\n");
    const r = git(mirror, "push", ziel2(), "main");
    expect([r.code === 0, r.err.includes("no longer has the hash")]).toEqual([false, true]);
    expect(existsSync(join(ziel, "freigabe.json"))).toBe(true);
  });
});
