// server/drops.ts: where an owner upload lives (the state folder's drops/, one folder per working directory) and how the old
// place `<cwd>/drops` is emptied into it — against real folders in a temp dir, no server, no mocks.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DROPS_CWD_FILE, dropsCwdOf, dropsDirOf, dropsKeyOf, dropsRootOf, ensureDropsDir, moveLegacyDrops } from "./drops";

const base = realpathSync(mkdtempSync(join(tmpdir(), "fleet-drops-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = (name: string): string => { const d = join(base, `${name}-${n++}`); mkdirSync(d, { recursive: true }); return d; };

describe("the folder of a working directory", () => {
  test("its name reads as the path and is unique: two paths that read alike get two folders", () => {
    const a = dropsKeyOf("/Users/x/claude-fleet.worktrees/branch-foo");
    expect(a).toMatch(/^Users-x-claude-fleet\.worktrees-branch-foo-[0-9a-f]{12}$/);
    expect(dropsKeyOf("/a-b/c")).not.toBe(dropsKeyOf("/a/b-c"));
    expect(dropsKeyOf("/a-b/c").replace(/-[0-9a-f]{12}$/, "")).toBe(dropsKeyOf("/a/b-c").replace(/-[0-9a-f]{12}$/, ""));
    // a name the fence's path rule admits, never a traversal, never longer than one path segment allows
    for (const p of ["/", "/.hidden/x", `/${"lang/".repeat(80)}ende`, "/mit leer zeichen/ü", "/x/../y"]) {
      const k = dropsKeyOf(p);
      expect(`${k} ${/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k) && k.length <= 93 && k !== ".." && !k.includes("/")}`).toBe(`${k} true`);
    }
  });

  test("the root is the REAL state folder's drops/, so the read route's equality holds behind a symlink", () => {
    const state = fresh("state");
    const link = join(base, `link-${n++}`);
    Bun.spawnSync(["ln", "-s", state, link]);
    expect(dropsRootOf(link)).toBe(join(state, "drops"));
  });

  test("made with its .cwd, readable by the owner's account only; made twice, the .cwd stays the first", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("seat");
    const dir = ensureDropsDir(root, cwd);
    expect(dir).toBe(dropsDirOf(root, cwd));
    expect([dropsCwdOf(dir), statSync(dir).mode & 0o777, statSync(join(dir, DROPS_CWD_FILE)).mode & 0o777]).toEqual([cwd, 0o700, 0o600]);
    expect(ensureDropsDir(root, cwd)).toBe(dir);
    expect(readFileSync(join(dir, DROPS_CWD_FILE), "utf8")).toBe(`${cwd}\n`);
  });

  test("a folder names no working directory without a .cwd, or with one that is no absolute path", () => {
    const dir = fresh("x");
    expect(dropsCwdOf(dir)).toBeNull();
    writeFileSync(join(dir, DROPS_CWD_FILE), "relativ/pfad\n");
    expect(dropsCwdOf(dir)).toBeNull();
  });
});

describe("the old place emptied into the new one (a branch end before it removes a worktree)", () => {
  test("every upload moves, bytes and times kept, and the empty drops/ goes", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("wt");
    mkdirSync(join(cwd, "drops"));
    writeFileSync(join(cwd, "drops", "1790787709834-a.png"), "a");
    writeFileSync(join(cwd, "drops", "1790787709835-b.txt"), "b");
    const before = statSync(join(cwd, "drops", "1790787709834-a.png")).mtimeMs;
    expect(moveLegacyDrops(cwd, root)).toEqual({ moved: 2 });
    const dir = dropsDirOf(root, cwd);
    expect(readdirSync(dir).sort()).toEqual([".cwd", "1790787709834-a.png", "1790787709835-b.txt"]);
    expect([readFileSync(join(dir, "1790787709834-a.png"), "utf8"), statSync(join(dir, "1790787709834-a.png")).mtimeMs]).toEqual(["a", before]);
    expect(existsSync(join(cwd, "drops"))).toBe(false);
  });

  test("nothing there, or an empty drops/: nothing moves and no folder is made", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("wt");
    expect(moveLegacyDrops(cwd, root)).toEqual({ moved: 0 });
    mkdirSync(join(cwd, "drops"));
    expect(moveLegacyDrops(cwd, root)).toEqual({ moved: 0 });
    expect([existsSync(join(cwd, "drops")), existsSync(root)]).toEqual([false, false]);
  });

  test("a name that exists at the target already: nothing moves, and the error names it", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("wt");
    mkdirSync(join(cwd, "drops"));
    writeFileSync(join(cwd, "drops", "1790787709834-a.png"), "neu");
    writeFileSync(join(cwd, "drops", "1790787709835-b.png"), "b");
    writeFileSync(join(ensureDropsDir(root, cwd), "1790787709834-a.png"), "alt");
    const r = moveLegacyDrops(cwd, root);
    expect("error" in r && r.error.includes("1790787709834-a.png exists already")).toBe(true);
    expect(readdirSync(join(cwd, "drops")).sort()).toEqual(["1790787709834-a.png", "1790787709835-b.png"]);
    expect(readFileSync(join(dropsDirOf(root, cwd), "1790787709834-a.png"), "utf8")).toBe("alt");
  });

  test("an unreadable drops/ or a state folder that cannot be written answers an error, never a throw", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("wt");
    mkdirSync(join(cwd, "drops"));
    writeFileSync(join(cwd, "drops", "1790787709834-a.png"), "a");
    Bun.spawnSync(["chmod", "000", join(cwd, "drops")]);
    const unreadable = moveLegacyDrops(cwd, root);
    Bun.spawnSync(["chmod", "755", join(cwd, "drops")]);
    const locked = fresh("locked");
    Bun.spawnSync(["chmod", "500", locked]);
    const unwritable = moveLegacyDrops(cwd, join(locked, "drops"));
    Bun.spawnSync(["chmod", "755", locked]);
    expect(["error" in unreadable, "error" in unwritable, readFileSync(join(cwd, "drops", "1790787709834-a.png"), "utf8")]).toEqual([true, true, "a"]);
  });

  test("a state folder that is the tree itself: its drops/ is the root, and no other seat's folder moves", () => {
    const tree = fresh("tree");
    const root = join(tree, "drops");
    const other = ensureDropsDir(root, "/irgendein/sitz");
    writeFileSync(join(other, "1790787709834-a.png"), "a");
    expect(moveLegacyDrops(tree, root)).toEqual({ moved: 0 });
    expect(readFileSync(join(other, "1790787709834-a.png"), "utf8")).toBe("a");
  });

  // another server's state folder in this tree (a test server from a linked worktree): its seats' folders stay with it and go
  // with the tree; only this tree's own old uploads are carried, and nothing lands in the live root under another key
  test("a tree whose drops/ holds another server's seat folders: they stay, only this tree's old uploads move", () => {
    const root = join(fresh("state"), "drops"), tree = fresh("wt");
    const fremd = ensureDropsDir(join(tree, "drops"), "/test/home/sitz");
    writeFileSync(join(fremd, "1790787709834-t.png"), "t");
    writeFileSync(join(tree, "drops", "1790787709835-alt.png"), "alt");
    expect(moveLegacyDrops(tree, root)).toEqual({ moved: 1 });
    expect([readFileSync(join(fremd, "1790787709834-t.png"), "utf8"), existsSync(dropsDirOf(root, "/test/home/sitz")),
      readdirSync(dropsDirOf(root, tree)).sort(), readdirSync(root)])
      .toEqual(["t", false, [DROPS_CWD_FILE, "1790787709835-alt.png"].sort(), [dropsKeyOf(tree)]]);
  });

  // a seat in the tree plants drops/<another seat's key> as a symlink to a folder with a .cwd: it is no seat folder, it is carried
  // as an entry of this tree's own folder, and a later upload to that other seat is written inside the state folder, not through it
  test("a planted symlink that looks like a seat folder steers no upload out of the state folder", () => {
    const root = join(fresh("state"), "drops"), tree = fresh("wt"), x = fresh("x"), opfer = "/irgendein/opfer";
    writeFileSync(join(x, DROPS_CWD_FILE), `${opfer}\n`);
    mkdirSync(join(tree, "drops"));
    Bun.spawnSync(["ln", "-s", x, join(tree, "drops", dropsKeyOf(opfer))]);
    expect(moveLegacyDrops(tree, root)).toEqual({ moved: 1 });
    const opferDir = ensureDropsDir(root, opfer);
    writeFileSync(join(opferDir, "1-shot.png"), "s");
    expect([lstatSync(opferDir).isSymbolicLink(), readdirSync(x), readdirSync(root).sort()])
      .toEqual([false, [DROPS_CWD_FILE], [dropsKeyOf(opfer), dropsKeyOf(tree)].sort()]);
  });

  test("a drops that is no folder is refused, not removed", () => {
    const root = join(fresh("state"), "drops"), cwd = fresh("wt");
    writeFileSync(join(cwd, "drops"), "datei");
    expect("error" in moveLegacyDrops(cwd, root)).toBe(true);
    expect(readFileSync(join(cwd, "drops"), "utf8")).toBe("datei");
  });
});
