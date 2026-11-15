// Drops: WHERE a file the owner hands to a seat (POST /api/slots/:id/upload) lives — in the Fleet's state folder,
// `<state>/drops/<key of the seat's working directory>/`, never inside a repo or a worktree (direction step 8: a Fleet
// keeps its state, uploads included, in its own folder outside every repo; the checkout holds only code).
//
// What still holds from the reasons of the old place (`<cwd>/drops`, server.ts#DROP_DIR's history):
//   - every seat receives a picture, whatever repo it works in: the bytes no longer touch the repo, so no ignore rule
//     is needed anywhere and no repo can refuse one;
//   - nothing is ever deleted by SLOT NUMBER (the live server and a test instance share slot numbers): a folder is
//     named by the seat's working directory, and a test instance has a state folder of its own, so its drops stay in it;
//   - losing an upload needs a rule, not an accident: a folder carries the working directory it belongs to in `.cwd`,
//     and the disk keeper (server/platten-hueter.ts, rule drops) removes it only when that directory is gone and nothing
//     in the folder changed for 30 days. A worktree Fleet removes (a branch end, a land, an orphan's removal) first hands
//     the `drops/` an older Fleet left in it here (moveLegacyDrops), so that removal takes no upload with it.
//
// One folder per working directory, so a fenced pi seat (server/pi-zai-fence.ts) is given exactly its own folder to read
// and no other seat's. The key is readable (the path, slashes as dashes, its last 80 characters) and made unique by a
// hash of the whole real path: `/a-b/c` and `/a/b-c` read alike and must not share a folder.
//
// A leaf: node globals only, never server.ts.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// the folder under the state folder, and the name the old place used inside a seat's working directory
export const DROPS_DIR = "drops";
// the working directory a drops folder belongs to, one absolute real path; never served (DROP_NAME_RE refuses it)
export const DROPS_CWD_FILE = ".cwd";

const real = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };

// `<real state folder>/drops`: real, because the read route compares a path by equality and the state folder may sit
// behind a symlink (/tmp is /private/tmp on the Mac)
export const dropsRootOf = (stateDir: string): string => join(real(stateDir), DROPS_DIR);

export function dropsKeyOf(realCwd: string): string {
  const slug = realCwd.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80).replace(/^[-._]+/, "").replace(/-+$/, "") || "root";
  return `${slug}-${createHash("sha256").update(realCwd).digest("hex").slice(0, 12)}`;
}

export const dropsDirOf = (root: string, realCwd: string): string => join(root, dropsKeyOf(realCwd));

// the folder, made when missing (only the owner's account reads it), with its `.cwd`; returns the folder
export function ensureDropsDir(root: string, realCwd: string): string {
  const dir = dropsDirOf(root, realCwd);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const marker = join(dir, DROPS_CWD_FILE);
  if (!existsSync(marker)) {
    try { writeFileSync(marker, `${realCwd}\n`, { flag: "wx", mode: 0o600 }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  return dir;
}

// the working directory a drops folder names, or null when it names none (no `.cwd`, not an absolute path)
export function dropsCwdOf(dir: string): string | null {
  try {
    const cwd = readFileSync(join(dir, DROPS_CWD_FILE), "utf8").trim();
    return cwd.startsWith("/") && !cwd.includes("\n") ? cwd : null;
  } catch { return null; }
}

// THE OLD PLACE, EMPTIED INTO THE NEW ONE: every entry of `<realCwd>/drops` renamed into the seat's drops folder, then the
// empty `drops/` removed. All or nothing for the names: when one name exists at the target already, nothing moves. A rename
// keeps the bytes and their times (the keeper's 30 days count from the last change, not from the move); across file systems
// it fails, and the caller keeps what it would have removed. `moved` counts the entries (0: nothing there); `error` says
// why the rest stayed.
export function moveLegacyDrops(realCwd: string, root: string): { moved: number } | { error: string } {
  const from = join(realCwd, DROPS_DIR);
  let st;
  try { st = lstatSync(from); } catch { return { moved: 0 }; }
  if (!st.isDirectory()) return { error: `${from} is no folder` };
  // a state folder that is this very tree (a copy, a test server from a worktree, a Fleet before its move): its drops/ IS
  // the root, every entry another seat's folder, and nothing here is an old upload of this one
  if (real(from) === real(root)) return { moved: 0 };
  // ...and a state folder another server keeps in this tree (a test server from a linked worktree, server/state-rule.ts rule 2):
  // its entries are real folders that name their own working directory in `.cwd`. They belong to that state folder, which
  // goes with the tree like the rest of its state, so they stay where they are: never carried under another key (a planted
  // folder or symlink would steer a later upload), never under this tree's folder. A symlink is never one of them.
  const isKeyFolder = (n: string): boolean => {
    try { return lstatSync(join(from, n)).isDirectory() && lstatSync(join(from, n, DROPS_CWD_FILE)).isFile(); } catch { return false; }
  };
  let names: string[], to: string, keepsOthers = false;
  try {
    const all = readdirSync(from);
    if (all.length === 0) { rmdirSync(from); return { moved: 0 }; }
    names = all.filter((n) => !isKeyFolder(n));
    if (names.length === 0) return { moved: 0 };
    to = ensureDropsDir(root, realCwd);
    keepsOthers = names.length < all.length; // then drops/ stays: the rest of it is another state folder's
  } catch (e) { return { error: `${from} could not be read or its folder made: ${(e as Error).message}` }; }
  const clash = names.find((n) => n === DROPS_CWD_FILE || existsSync(join(to, n)));
  if (clash) return { error: `${join(to, clash)} exists already` };
  let moved = 0;
  try {
    for (const n of names) { renameSync(join(from, n), join(to, n)); moved++; }
    if (!keepsOthers) rmdirSync(from);
  } catch (e) {
    return { error: `moved ${moved} of ${names.length} uploads from ${from} to ${to}, then: ${(e as Error).message}` };
  }
  return { moved };
}
