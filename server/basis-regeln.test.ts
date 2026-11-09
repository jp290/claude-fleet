// Der Leser der Regeldateien eines neuen Branchs: er liest, was der Baum hat, von dem der Branch abzweigt, nicht den Checkout.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { regelnAusBasis } from "./basis-regeln";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "basis-regeln-")));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const git = (...args: string[]) => {
  const p = Bun.spawnSync(["git", "-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { stdout: "pipe", stderr: "pipe" });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
};
const schreibe = (rel: string, text: string) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); };

git("init", "-q", "-b", "main");
schreibe("CLAUDE.md", "BASE rules\n@docs/import.md\n");
schreibe("docs/import.md", "BASE import\n");
schreibe(".claude/rules/a.md", "BASE rule a\n");
schreibe("README", "x\n");
git("add", "-A");
git("commit", "-q", "-m", "base");
// der Checkout danach: ungesichert geändert, eine neue Datei, eine kopierte
schreibe("CLAUDE.md", "DIRTY rules\n");
schreibe("AGENTS.md", "UNTRACKED agents\n");
schreibe(".claude/rules/b.md", "UNTRACKED rule b\n");
schreibe("CLAUDE.local.md", "COPIED local\n");

describe("die Regeldateien aus dem Baum, von dem der Branch abzweigt", () => {
  const l = regelnAusBasis(dir, "main", new Set(["CLAUDE.local.md"]))!;
  test("eine geänderte Datei liest wie im Baum, eine neue gibt es nicht, ein Import kommt mit", () => {
    expect(l.lies(join(dir, "CLAUDE.md"))?.toString()).toBe("BASE rules\n@docs/import.md\n");
    expect(l.lies(join(dir, "AGENTS.md"))).toBeNull();
    expect(l.lies(join(dir, "docs/import.md"))?.toString()).toBe("BASE import\n");
    expect(l.lies(join(dir, "README"))?.toString()).toBe("x\n");
  });
  test("was der Start kopiert und was außerhalb des Repos liegt, liest die Platte", () => {
    expect(l.lies(join(dir, "CLAUDE.local.md"))).toBeUndefined();
    expect(l.lies(join(dir, "..", "elsewhere", "CLAUDE.md"))).toBeUndefined();
  });
  test("ein Regelordner nennt die Dateien des Baums, nicht die neuen des Checkouts", () => {
    expect(l.liste(join(dir, ".claude/rules"))).toEqual(["a.md"]);
    expect(l.liste(join(dir, "..", "elsewhere"))).toBeUndefined();
  });
  test("das Repo unter einem anderen Namen desselben Ordners (macOS: /var und /private/var) ist dasselbe Repo", () => {
    const l2 = regelnAusBasis(dir.replace(/^\/private\/var\//, "/var/"), "main")!;
    expect(l2.lies(join(dir, "AGENTS.md"))).toBeNull();
    expect(l2.lies(join(dir, "CLAUDE.md"))?.toString()).toStartWith("BASE");
  });
  // Prüfer 3b, D7: `@../aussen.md` im CLAUDE.md zeigt vom Worktree <repo>.worktrees/<b> aus auf <repo>.worktrees/aussen.md, nicht neben das Repo
  test("ein Import, der das Repo verlässt, zeigt dorthin, wohin er vom Worktree aus zeigt; einer im Repo bleibt ein Pfad des Repos", () => {
    const wt = `${dir}.worktrees/neu`, lw = regelnAusBasis(dir, "main", new Set(), undefined, wt)!;
    expect(lw.importZiel(join(dir, "CLAUDE.md"), "../aussen.md")).toBe(`${dir}.worktrees/aussen.md`);
    expect(lw.importZiel(join(dir, "docs/import.md"), "../../aussen.md")).toBe(`${dir}.worktrees/aussen.md`);
    expect(lw.importZiel(join(dir, "CLAUDE.md"), "docs/import.md")).toBe(join(dir, "docs/import.md"));
    expect(lw.importZiel(join(dir, "docs/import.md"), "../CLAUDE.md")).toBe(join(dir, "CLAUDE.md"));
    expect(lw.importZiel(join(dir, "CLAUDE.md"), "/abs/x.md")).toBe("/abs/x.md");
    // eine Datei außerhalb des Repos (die importierte selbst) löst von ihrem eigenen Ort auf, wie der Lader
    expect(lw.importZiel(`${dir}.worktrees/aussen.md`, "weiter.md")).toBe(`${dir}.worktrees/weiter.md`);
    // ohne Worktree wie bisher vom Checkout aus
    expect(l.importZiel(join(dir, "CLAUDE.md"), "../aussen.md")).toBe(join(dir, "..", "aussen.md"));
  });
  test("ein Ref, den git nicht kennt, gibt keinen Leser", () => {
    expect(regelnAusBasis(dir, "no-such-ref")).toBeNull();
    expect(regelnAusBasis(dir, "--output=x")).toBeNull();
  });
});
