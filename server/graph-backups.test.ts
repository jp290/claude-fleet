// The lifetime of graphify's dated backups (server/graph-backups.ts): after Fleet's own rebuild the
// newest folders stay, older ones go, and only a folder holding nothing but graphify's own backup
// files is ever removed; every removal is one line in reap.jsonl.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphBackupKeep, GRAPH_BACKUP_KEEP_DEFAULT, pruneGraphBackups } from "./graph-backups";

const root = mkdtempSync(join(tmpdir(), "fleet-graph-backups-"));
const locked: string[] = [];
afterAll(() => {
  for (const f of locked) spawnSync("chflags", ["nouchg", f]);
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
function outDir(): string {
  const d = join(root, `out-${n++}`);
  mkdirSync(d);
  writeFileSync(join(d, "graph.json"), "{\"current\":true}");
  mkdirSync(join(d, "cache"));
  writeFileSync(join(d, "cache", "x.json"), "c");
  return d;
}
function backup(out: string, day: string, files = ["graph.json", "GRAPH_REPORT.md", "manifest.json", ".graphify_labels.json"]): string {
  const d = join(out, day);
  mkdirSync(d);
  for (const f of files) writeFileSync(join(d, f), `${day}:${f}`);
  return d;
}
const reapLines = (out: string) =>
  existsSync(join(out, "reap.jsonl")) ? readFileSync(join(out, "reap.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];

describe("pruneGraphBackups", () => {
  test("keeps the newest folders by date, removes the older ones and logs each with its bytes", () => {
    const out = outDir();
    const days = ["2026-08-04", "2026-10-30", "2026-11-12", "2026-11-13", "2026-11-14"];
    for (const d of days) backup(out, d);
    const r = pruneGraphBackups(out, 3);
    expect(r.removed.map((x) => x.path)).toEqual([join(out, "2026-10-30"), join(out, "2026-08-04")]);
    expect(r.kept).toBe(3);
    for (const d of ["2026-11-12", "2026-11-13", "2026-11-14"]) expect(existsSync(join(out, d, "graph.json"))).toBe(true);
    expect(existsSync(join(out, "2026-08-04"))).toBe(false);
    const lines = reapLines(out);
    expect(lines.map((l) => [l.path, l.kind, l.who])).toEqual([
      [join(out, "2026-10-30"), "graph-backup-prune", "fleet"],
      [join(out, "2026-08-04"), "graph-backup-prune", "fleet"],
    ]);
    const expectedBytes = ["graph.json", "GRAPH_REPORT.md", "manifest.json", ".graphify_labels.json"]
      .reduce((s, f) => s + `2026-08-04:${f}`.length, 0);
    expect(lines[1].bytes).toBe(expectedBytes);
    expect(statSync(join(out, "reap.jsonl")).mode & 0o777).toBe(0o600);
  });

  test("the current graph, the cache and every name that is not a date stay untouched", () => {
    const out = outDir();
    backup(out, "2026-01-01");
    for (const odd of ["2026-13-01", "2026-02-30", "2026-11-14-copy", "memory"]) backup(out, odd);
    pruneGraphBackups(out, 1);
    expect(readFileSync(join(out, "graph.json"), "utf8")).toBe("{\"current\":true}");
    expect(existsSync(join(out, "cache", "x.json"))).toBe(true);
    for (const odd of ["2026-13-01", "2026-02-30", "2026-11-14-copy", "memory", "2026-01-01"]) {
      expect(existsSync(join(out, odd))).toBe(true);
    }
  });

  test("a folder holding anything graphify does not copy is kept whole and reported", () => {
    const out = outDir();
    backup(out, "2026-11-14");
    const noted = backup(out, "2026-09-01");
    writeFileSync(join(noted, "my-notes.md"), "mine");
    const nested = backup(out, "2026-09-02");
    mkdirSync(join(nested, "graph.json.d"));
    const r = pruneGraphBackups(out, 1);
    expect(r.removed).toEqual([]);
    expect(r.refused.map((x) => x.path).sort()).toEqual([noted, nested].sort());
    expect(readFileSync(join(noted, "my-notes.md"), "utf8")).toBe("mine");
    expect(existsSync(join(noted, "graph.json"))).toBe(true);
    expect(reapLines(out)).toEqual([]);
  });

  test("a subfolder or symlink carrying a backup file's name keeps the folder untouched", () => {
    const out = outDir();
    backup(out, "2026-11-14");
    const sub = backup(out, "2026-09-03", ["GRAPH_REPORT.md"]);
    mkdirSync(join(sub, "graph.json"));
    writeFileSync(join(sub, "graph.json", "inner"), "inner");
    const linked = backup(out, "2026-09-04", ["GRAPH_REPORT.md"]);
    symlinkSync(join(root, "nowhere-else"), join(linked, "manifest.json"));
    const r = pruneGraphBackups(out, 1);
    expect(r.removed).toEqual([]);
    expect(r.refused.map((x) => x.path).sort()).toEqual([sub, linked].sort());
    expect(existsSync(join(sub, "GRAPH_REPORT.md"))).toBe(true);
    expect(readFileSync(join(sub, "graph.json", "inner"), "utf8")).toBe("inner");
    expect(existsSync(join(linked, "GRAPH_REPORT.md"))).toBe(true);
  });

  test("the copy of a semantic (LLM-built) graph always stays, however old", () => {
    const out = outDir();
    backup(out, "2026-11-14");
    const paid = backup(out, "2026-01-01", ["graph.json", "manifest.json", ".graphify_semantic_marker"]);
    const r = pruneGraphBackups(out, 1);
    expect(r.removed).toEqual([]);
    expect(r.refused.map((x) => x.path)).toEqual([paid]);
    expect(readFileSync(join(paid, "graph.json"), "utf8")).toBe("2026-01-01:graph.json");
  });

  test("a dated folder that is no backup does not take one of the kept places", () => {
    const out = outDir();
    const notes = backup(out, "2026-11-15", ["graph.json"]);
    writeFileSync(join(notes, "notes.md"), "mine");
    backup(out, "2026-11-14");
    backup(out, "2026-11-13");
    backup(out, "2026-11-12");
    const r = pruneGraphBackups(out, 2);
    expect(r.removed.map((x) => x.path)).toEqual([join(out, "2026-11-12")]);
    expect(existsSync(join(out, "2026-11-13", "graph.json"))).toBe(true);
    expect(existsSync(join(out, "2026-11-14", "graph.json"))).toBe(true);
    expect(readFileSync(join(notes, "notes.md"), "utf8")).toBe("mine");
  });

  test("a dated folder without graph.json is no backup: it stays and takes no kept place", () => {
    const out = outDir();
    const empty = join(out, "2026-11-15");
    mkdirSync(empty);
    const half = backup(out, "2026-11-14", ["GRAPH_REPORT.md"]);
    backup(out, "2026-11-13");
    backup(out, "2026-11-12");
    const r = pruneGraphBackups(out, 1);
    expect(r.removed.map((x) => x.path)).toEqual([join(out, "2026-11-12")]);
    expect(existsSync(join(out, "2026-11-13", "graph.json"))).toBe(true);
    expect(existsSync(empty)).toBe(true);
    expect(existsSync(join(half, "GRAPH_REPORT.md"))).toBe(true);
  });

  // a locked file (macOS `chflags uchg`) stops the removal half way: what did go is still logged
  test.skipIf(process.platform !== "darwin")("a removal that stops half way logs what it removed and keeps the rest", () => {
    const out = outDir();
    backup(out, "2026-11-14");
    const half = backup(out, "2026-01-01", ["GRAPH_REPORT.md", "graph.json", "manifest.json"]);
    // the keeper unlinks in readdir order, so the lock goes on the LAST entry: one file goes first
    const order = readdirSync(half);
    const lockedFile = join(half, order[order.length - 1]);
    expect(spawnSync("chflags", ["uchg", lockedFile]).status).toBe(0);
    locked.push(lockedFile);
    const r = pruneGraphBackups(out, 1);
    expect(r.removed).toEqual([]);
    expect(r.refused.map((x) => x.path)).toEqual([half]);
    expect(existsSync(lockedFile)).toBe(true);
    const lines = reapLines(out);
    expect(lines.length).toBe(1);
    expect(lines[0].path).toBe(half);
    expect(lines[0].partial).toBe(true);
    expect(lines[0].bytes).toBeGreaterThan(0);
  });

  test("a symlink named like a date is not followed and its target survives", () => {
    const out = outDir();
    const elsewhere = join(root, `target-${n++}`);
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "graph.json"), "keep me");
    symlinkSync(elsewhere, join(out, "2020-01-01"));
    backup(out, "2026-11-14");
    const r = pruneGraphBackups(out, 1);
    expect(r.removed).toEqual([]);
    expect(readFileSync(join(elsewhere, "graph.json"), "utf8")).toBe("keep me");
  });

  test("keep 0 removes nothing, and a missing folder is no error", () => {
    const out = outDir();
    backup(out, "2026-01-01");
    backup(out, "2026-01-02");
    expect(pruneGraphBackups(out, 0).removed).toEqual([]);
    expect(existsSync(join(out, "2026-01-01"))).toBe(true);
    expect(pruneGraphBackups(join(root, "nowhere"), 3)).toEqual({ removed: [], kept: 0, refused: [] });
  });
});

describe("graphBackupKeep", () => {
  test("unset or empty is the default, a positive number is taken, anything else switches it off", () => {
    expect(graphBackupKeep({})).toBe(GRAPH_BACKUP_KEEP_DEFAULT);
    expect(graphBackupKeep({ FLEET_GRAPH_BACKUP_KEEP: "" })).toBe(GRAPH_BACKUP_KEEP_DEFAULT);
    expect(graphBackupKeep({ FLEET_GRAPH_BACKUP_KEEP: "7" })).toBe(7);
    expect(graphBackupKeep({ FLEET_GRAPH_BACKUP_KEEP: "0" })).toBe(0);
    expect(graphBackupKeep({ FLEET_GRAPH_BACKUP_KEEP: "abc" })).toBe(0);
  });
});
