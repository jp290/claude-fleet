// The explorer tree of a seat folder WITHOUT git. In a repository the tree is `git ls-files` (server.ts, /api/tree): the
// repo's own answer to "which files are mine". A plain folder (an analysis folder, an agent's folder) has no such answer, so
// the route answered 400 and the board drew "not a git repo" where the files should be. This walk is the folder's answer:
//   · inside the folder only — a symlink is never descended, and a symlinked FILE is listed only while its target stays inside
//   · hidden entries and the heavy folders a plain folder tends to carry (node_modules, caches, virtualenvs) are not walked
//   · bounded like the picker's search (dir-explorer.ts#readdirSoon): every readdir is async and races a short timeout, the
//     walk as a whole races a deadline and a count of folders, and the answer SAYS which bound ended it (`partial`)
//   · the same TREE_CAP as the repo tree; the walk keeps counting past it, so `total` is a count, not a guess
import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { TREE_CAP, findSlow, knownSlow, readdirSoon } from "./dir-explorer";

// not walked even when visible: each is a folder that is generated, not written, and is routinely thousands of files
export const FOLDER_TREE_SKIP = new Set(["node_modules", "__pycache__", "venv", "bower_components", "Pods", "DerivedData"]);
export const FOLDER_TREE_MS = 3000;     // wall clock for the whole walk
export const FOLDER_TREE_DIRS = 4000;   // folders read
const FANOUT = 16;                       // folders read at once

export interface FolderTree {
  files: string[]; total: number; capped: boolean;
  // false = no bound stopped the walk; otherwise which one did. Folders that did not answer count apart, in `unread`:
  // the walk is complete only when `partial` is false AND `unread` is 0, else `total` is "at least"
  partial: false | "time" | "dirs";
  // folders left out by rule (hidden, generated) and symlinks not listed
  skipped: number;
  // folders that did not answer: unreadable, or slower than a read may take (their files are missing, not excluded)
  unread: number;
}

export async function folderTree(root: string, opts: { maxMs?: number; maxDirs?: number } = {}): Promise<FolderTree> {
  const deadline = Date.now() + (opts.maxMs ?? FOLDER_TREE_MS);
  const maxDirs = opts.maxDirs ?? FOLDER_TREE_DIRS;
  const files: string[] = [];
  let total = 0, skipped = 0, unread = 0, visited = 0;
  let partial: FolderTree["partial"] = false;
  const queue: string[] = [""]; // relative folder paths, "" = the root
  const inside = (p: string) => p === root || p.startsWith(`${root}/`);
  // a read abandoned at the deadline still resolves later; once the answer is out it changes nothing
  let done = false;
  const add = (rel: string) => { if (done) return; total++; if (files.length < TREE_CAP) files.push(rel); };
  const readOne = async (rel: string) => {
    const abs = rel ? join(root, rel) : root;
    if (knownSlow(abs)) { unread++; return; }
    const entries = await readdirSoon(abs);
    if (done) return;
    if (entries === "slow") { findSlow.set(abs, Date.now()); unread++; return; }
    if (entries === null) { unread++; return; }
    for (const e of entries) {
      const sub = rel ? `${rel}/${e.name}` : e.name;
      if (e.name.startsWith(".")) { if (e.isDirectory()) skipped++; continue; }
      if (e.isDirectory()) {
        if (FOLDER_TREE_SKIP.has(e.name)) skipped++;
        else if (!done) queue.push(sub);
      } else if (e.isFile()) add(sub);
      else if (e.isSymbolicLink()) {
        // listed only as a file that stays inside; a linked folder is never walked (a loop, or a way out)
        const target = await realpath(join(abs, e.name)).catch(() => null);
        const st = target && inside(target) ? await stat(target).catch(() => null) : null;
        if (st?.isFile()) add(sub); else skipped++;
      }
    }
  };
  while (queue.length) {
    if (Date.now() >= deadline) { partial = "time"; break; }
    if (visited >= maxDirs) { partial = "dirs"; break; }
    const batch = queue.splice(0, Math.min(FANOUT, maxDirs - visited));
    visited += batch.length;
    const left = deadline - Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = await Promise.race([
      Promise.all(batch.map(readOne)).then(() => false),
      new Promise<boolean>((r) => { timer = setTimeout(() => r(true), Math.max(0, left)); }),
    ]);
    clearTimeout(timer);
    if (late) { partial = "time"; break; }
  }
  done = true;
  if (partial) skipped += queue.length;
  const listed = files.slice().sort();
  return { files: listed, total, capped: total > listed.length, partial, skipped, unread };
}
