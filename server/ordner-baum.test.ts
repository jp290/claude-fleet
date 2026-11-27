// DIE DATEIANSICHT IN EINEM ORDNER OHNE GIT (server/ordner-baum.ts an GET /api/tree): ein Sitz, dessen Ordner kein Repo ist,
// sieht im Baum die Dateien dieses Ordners und öffnet eine davon wie im Repo. Vorher antwortete die Route ohne `.git` mit 400.
// Der Lauf bleibt im Ordner (ein Symlink, der hinausführt, erscheint nicht), lässt schwere und versteckte Ordner aus, hält
// dieselbe Obergrenze wie im Repo und sagt, wenn sie greift. Im Repo bleibt der Baum `git ls-files`; die Schreib-Route grenzt
// so ein wie vorher.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, post } from "./branches-testkit";
import { folderTree } from "./ordner-baum";
import { TREE_CAP } from "./dir-explorer";
import { folderCount, folderLimits, folderNote } from "../src/ordner-text";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

function plainFolder(base: string): string {
  const dir = join(base, "ordner");
  const outside = join(base, "draussen");
  mkdirSync(join(dir, "notizen", "tief"), { recursive: true });
  mkdirSync(join(dir, "node_modules", "paket"), { recursive: true });
  mkdirSync(join(dir, ".cache"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(dir, "analyse.md"), "# Analyse\nerste Zeile\n");
  writeFileSync(join(dir, "notizen", "tief", "b.txt"), "b\n");
  writeFileSync(join(dir, "node_modules", "paket", "index.js"), "x\n");
  writeFileSync(join(dir, ".cache", "c"), "c\n");
  writeFileSync(join(outside, "geheim.txt"), "nicht hier\n");
  symlinkSync(outside, join(dir, "raus"));                           // ein Ordner-Link nach draußen
  symlinkSync(join(outside, "geheim.txt"), join(dir, "link.txt"));   // ein Datei-Link nach draußen
  symlinkSync(join(dir, "analyse.md"), join(dir, "drinnen.md"));     // ein Datei-Link, der im Ordner bleibt
  return dir;
}

describe("GET /api/tree in einem Ordner ohne Git", () => {
  test("listet die Dateien des Ordners, eine davon öffnet sich; kein Pfad zeigt hinaus; die Schreib-Route grenzt wie vorher ein", async () => {
    const f = fixture();
    const dir = plainFolder(dirname(f.repo));
    const [opened, tree, file, write] = await life(f, [
      post("/api/slots/1/open", { cwd: dir }),
      get("/api/tree?slot=1"),
      get(`/api/file?path=${encodeURIComponent(join(dir, "analyse.md"))}`),
      post("/api/file/write", { slot: 1, path: "analyse.md", text: "neu\n", baseHash: "0".repeat(64) })]);
    expect(opened?.status).toBe(200);
    expect(tree?.status).toBe(200);
    expect(tree?.body).toMatchObject({ source: "folder", capped: false, partial: false, unread: 0 });
    expect(tree?.body.files).toEqual(["analyse.md", "drinnen.md", "notizen/tief/b.txt"]);
    expect(tree?.body.total).toBe(3);
    const whole = tree?.body as unknown as Parameters<typeof folderCount>[0];
    expect(folderCount(whole)).toBe("3 files");
    expect(folderLimits(whole)).toEqual([]);
    expect(file?.status).toBe(200);
    expect(file?.body.text).toBe("# Analyse\nerste Zeile\n");
    expect(write?.status).toBe(400);
    expect(String(write?.body.error)).toContain("not in a git working tree");
  }, LIFE_DEADLINE_MS);

  test("im Repo bleibt der Baum `git ls-files`: eine ungetrackte Datei erscheint nicht", async () => {
    const f = fixture();
    writeFileSync(join(f.repo, "ungetrackt.txt"), "u\n");
    const [, tree] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }), get("/api/tree?slot=1")]);
    expect(tree?.status).toBe(200);
    expect(tree?.body).toMatchObject({ files: ["README"], total: 1, capped: false, source: "git" });
  }, LIFE_DEADLINE_MS);
});

describe("der Lauf durch den Ordner ist begrenzt und sagt es", () => {
  test("mehr Dateien als TREE_CAP: die ersten TREE_CAP, capped, und die gezählte Gesamtzahl", async () => {
    const f = fixture();
    const dir = join(dirname(f.repo), "viele");
    mkdirSync(dir);
    for (let i = 0; i < TREE_CAP + 7; i++) writeFileSync(join(dir, `d${String(i).padStart(5, "0")}.txt`), "");
    const t = await folderTree(dir);
    expect(t.files.length).toBe(TREE_CAP);
    expect(t.capped).toBe(true);
    expect(t.total).toBe(TREE_CAP + 7);
    expect(t.partial).toBe(false);
  });

  test("ein unlesbarer Ordner fehlt nicht stumm: `unread` zählt ihn; Links auf den Ordner selbst und im Kreis werden nicht betreten", async () => {
    const f = fixture();
    const dir = join(dirname(f.repo), "teils");
    mkdirSync(join(dir, "zu"), { recursive: true });
    writeFileSync(join(dir, "zu", "drin.txt"), "");
    writeFileSync(join(dir, "oben.txt"), "");
    symlinkSync(dir, join(dir, "selbst"));
    symlinkSync(join(dir, "k2"), join(dir, "k1"));
    symlinkSync(join(dir, "k1"), join(dir, "k2"));
    chmodSync(join(dir, "zu"), 0o000);
    try {
      const t = await folderTree(dir);
      expect(t.files).toEqual(["oben.txt"]);
      expect(t.unread).toBe(1);
      expect(t.partial).toBe(false);
      // ein ungelesener Ordner macht den Lauf unvollständig wie eine Grenze: Reiter, Fensterkopf und Karte sagen es
      expect(folderCount(t)).toBe("at least 1 file");
      expect(folderLimits(t)).toEqual(["1 folder could not be read"]);
      expect(folderNote(t)).toContain("1 folder could not be read");
    } finally { chmodSync(join(dir, "zu"), 0o755); }
  });

  test("eine abgelaufene Frist und eine Ordnergrenze beenden den Lauf, und die Antwort nennt es", async () => {
    const f = fixture();
    const dir = join(dirname(f.repo), "breit");
    for (let i = 0; i < 30; i++) { mkdirSync(join(dir, `o${i}`), { recursive: true }); writeFileSync(join(dir, `o${i}`, "f"), ""); }
    const byDirs = await folderTree(dir, { maxDirs: 5 });
    expect(byDirs.partial).toBe("dirs");
    expect(byDirs.files.length).toBeLessThan(30);
    const byTime = await folderTree(dir, { maxMs: 0 });
    expect(byTime.partial).toBe("time");
  });
});
