// THE FILES OF A LINE (server/seiten-dateien.ts): a file is read only from inside the line's own folder, never through a symlink or a second hard
// link, and the key that opens them is bound to the line and to its time. The files are made up.
import { afterAll, describe, expect, test } from "bun:test";
import { linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byteBereich, dateienDer, dateiPfad, dateiSchluessel, dateiTyp, dateiKopf, istOrdner, vomDateiSandbox, KEY_MS, liesDatei, loescheDatei, schluesselGilt, schreibeDatei } from "./seiten-dateien";

const root = mkdtempSync(join(tmpdir(), "seiten-dateien-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const L = "a1".repeat(12), M = "b2".repeat(12);
const pfad = (raw: string): string[] => { const p = dateiPfad(raw); if (!p.ok) throw new Error(p.error); return p.value; };
const bytes = (s: string) => new TextEncoder().encode(s);
const text = (r: ReturnType<typeof liesDatei>) => r ? new TextDecoder().decode(r.bytes) : null;

describe("a file's path stays inside the line's folder", () => {
  test("a way up, a hidden name, an encoded slash, an empty segment and a foreign character are refused", () => {
    for (const raw of ["..", "../x", "a/../b", ".env", "a/.git/config", "a%2F..%2Fb", "%2e%2e/x", "a//b", "a\\b", "a b", "%zz", "x".repeat(101)])
      expect([raw, dateiPfad(raw).ok]).toEqual([raw, false]);
    expect(dateiPfad("viewer/model.glb")).toEqual({ ok: true, value: ["viewer", "model.glb"] });
    expect(dateiPfad("viewer/")).toEqual({ ok: true, value: ["viewer"] });
  });
  test("a file is written whole and read back; a folder is read as its index.html", () => {
    expect(schreibeDatei(root, L, pfad("viewer/index.html"), bytes("<h1>v</h1>"))).toMatchObject({ ok: true, value: { path: "viewer/index.html", neu: true } });
    expect(schreibeDatei(root, L, pfad("viewer/app.js"), bytes("1"))).toMatchObject({ ok: true });
    expect(schreibeDatei(root, L, pfad("bench.md"), bytes("# Bench"))).toMatchObject({ ok: true });
    expect(schreibeDatei(root, L, pfad("bench.md"), bytes("# Bench 2"))).toMatchObject({ ok: true, value: { neu: false } });
    expect(text(liesDatei(root, L, pfad("bench.md")))).toBe("# Bench 2");
    expect(liesDatei(root, L, pfad("viewer"))).toMatchObject({ path: "viewer/index.html", type: "text/html; charset=utf-8" });
    expect(istOrdner(root, L, pfad("viewer"))).toBe(true);
    expect(dateienDer(root, L).map((d) => d.path)).toEqual(["bench.md", "viewer/app.js", "viewer/index.html"]);
    // another line sees none of it
    expect(liesDatei(root, M, pfad("bench.md"))).toBeNull();
    // a file cannot become a folder, nor a folder a file
    expect(schreibeDatei(root, L, pfad("bench.md/x"), bytes("x"))).toEqual({ ok: false, error: "bench.md is a file of this line, so it cannot be a folder" });
    expect(schreibeDatei(root, L, pfad("viewer"), bytes("x"))).toEqual({ ok: false, error: "viewer is a folder of this line's files, not a file" });
  });
  test("a symlink on the way or as the file, and a second hard link, are never read", () => {
    const geheim = join(root, "geheim.txt");
    writeFileSync(geheim, "secret");
    const ordner = join(root, "seiten", "dateien", L);
    symlinkSync(geheim, join(ordner, "link.txt"));
    symlinkSync(root, join(ordner, "hinaus"));
    linkSync(geheim, join(ordner, "hart.txt"));
    expect(liesDatei(root, L, pfad("link.txt"))).toBeNull();
    expect(liesDatei(root, L, pfad("hinaus/geheim.txt"))).toBeNull();
    expect(liesDatei(root, L, pfad("hart.txt"))).toBeNull();
    expect(dateienDer(root, L).map((d) => d.path)).not.toContain("link.txt");
    // writing through a symlinked folder is refused, and nothing lands outside
    expect(schreibeDatei(root, L, pfad("hinaus/neu.txt"), bytes("x"))).toEqual({ ok: false, error: "a folder on this path is not a plain folder — nothing was written" });
    expect(loescheDatei(root, L, pfad("hinaus/geheim.txt"))).toBe(false);
    // the line's folder itself swapped for a symlink: nothing is read or written there
    const andere = join(root, "seiten", "dateien", M);
    mkdirSync(join(root, "woanders"), { recursive: true });
    writeFileSync(join(root, "woanders", "x.txt"), "x");
    symlinkSync(join(root, "woanders"), andere);
    expect(liesDatei(root, M, pfad("x.txt"))).toBeNull();
    expect(schreibeDatei(root, M, pfad("y.txt"), bytes("y"))).toEqual({ ok: false, error: "the line's folder is not a plain folder — nothing was written" });
  });
  test("a file where an empty folder stands, also in another case, is refused and leaves no hidden file behind", () => {
    const st = mkdtempSync(join(tmpdir(), "seiten-dateien-leer-"));
    try {
      const ordner = join(st, "seiten", "dateien", L);
      expect(schreibeDatei(st, L, pfad("leer/x.txt"), bytes("x")).ok).toBe(true);
      expect(loescheDatei(st, L, pfad("leer/x.txt"))).toBe(true);
      expect(schreibeDatei(st, L, pfad("leer"), bytes("y".repeat(1000)))).toEqual({ ok: false, error: "leer is a folder of this line's files, not a file" });
      const versteckt = (): string[] => readdirSync(ordner, { recursive: true }).map(String).filter((n) => n.split("/").pop()!.startsWith("."));
      expect(versteckt()).toEqual([]);
      // on a disk that ignores case, Leer names the same folder; on one that does not, it is a new file — either way nothing hidden stays
      const r = schreibeDatei(st, L, pfad("Leer"), bytes("z"));
      if (!r.ok) expect(r.error).toBe("Leer is a folder of this line's files, not a file");
      expect(versteckt()).toEqual([]);
    } finally { rmSync(st, { recursive: true, force: true }); }
  });
  test("a symlinked pages folder of the state is not followed", () => {
    const st = mkdtempSync(join(tmpdir(), "seiten-dateien-st-")), aussen = mkdtempSync(join(tmpdir(), "seiten-dateien-aussen-"));
    try {
      mkdirSync(join(aussen, "dateien", L), { recursive: true });
      writeFileSync(join(aussen, "dateien", L, "a.txt"), "outside");
      symlinkSync(aussen, join(st, "seiten"));
      expect(liesDatei(st, L, pfad("a.txt"))).toBeNull();
      expect(dateienDer(st, L)).toEqual([]);
    } finally { rmSync(st, { recursive: true, force: true }); rmSync(aussen, { recursive: true, force: true }); }
  });
  test("removing a folder removes the files in it", () => {
    expect(loescheDatei(root, L, pfad("viewer"))).toBe(true);
    expect(liesDatei(root, L, pfad("viewer/app.js"))).toBeNull();
  });
});

describe("the key opens one line's files for its time", () => {
  test("it opens its line now, not another line, not after it ran out, not when forged", () => {
    const now = 1_800_000_000_000;
    const k = dateiSchluessel(L, now);
    expect(schluesselGilt(L, k, now)).toBe(true);
    expect(schluesselGilt(L, k, now + KEY_MS - 1000)).toBe(true);
    expect(schluesselGilt(L, k, now + KEY_MS + 1000)).toBe(false);
    expect(schluesselGilt(M, k, now)).toBe(false);
    const [exp, sig] = k.split(".");
    expect(schluesselGilt(L, `${(parseInt(exp!, 36) + 3600).toString(36)}.${sig}`, now)).toBe(false);
    expect(schluesselGilt(L, `${exp}.${"A".repeat(32)}`, now)).toBe(false);
    expect(schluesselGilt(L, "x", now)).toBe(false);
  });
  test("a file is served in a sandbox of its own, never sniffed, with no referrer, and reaches only its key's folder", () => {
    const ordner = `http://h:1/seite/${L}/k/abc.def/`;
    const csp = dateiKopf(ordner)["content-security-policy"]!;
    expect(csp).toStartWith("sandbox allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).not.toContain("'self'");
    expect(csp).toContain(`connect-src ${ordner} data: blob:;`);
    expect(dateiKopf(ordner)).toMatchObject({ "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
  });
  test("only a read of a file at its key's address may come from the sandbox's opaque origin", () => {
    const a = `/seite/${L}/k/abc.def/viewer/model.glb`;
    expect(vomDateiSandbox("GET", "null", a)).toBe(true);
    expect(vomDateiSandbox("HEAD", "null", a)).toBe(true);
    expect(vomDateiSandbox("POST", "null", a)).toBe(false);
    expect(vomDateiSandbox("GET", "http://evil.example", a)).toBe(false);
    expect(vomDateiSandbox("GET", "null", "/api/sessions")).toBe(false);
    expect(vomDateiSandbox("GET", "null", `/seite/${L}/datei/viewer/model.glb`)).toBe(false);
    expect(vomDateiSandbox("GET", "null", `/seite/${L}`)).toBe(false);
  });
  test("file types follow the extension", () => {
    expect([dateiTyp("m.glb"), dateiTyp("a.HTML"), dateiTyp("x.unknown")]).toEqual(["model/gltf-binary", "text/html; charset=utf-8", "application/octet-stream"]);
  });
});

describe("a file answers one byte range, so a phone plays its video", () => {
  test("a start and an end, an open end, a suffix; the end is clamped to the file", () => {
    expect(byteBereich("bytes=0-1", 10)).toEqual({ start: 0, end: 1 });
    expect(byteBereich("bytes=4-", 10)).toEqual({ start: 4, end: 9 });
    expect(byteBereich("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(byteBereich("bytes=-30", 10)).toEqual({ start: 0, end: 9 });
    expect(byteBereich("bytes=5-500", 10)).toEqual({ start: 5, end: 9 });
    expect(byteBereich(`bytes=-${"9".repeat(20)}`, 10)).toEqual({ start: 0, end: 9 });
  });
  test("past the end, an empty suffix or an empty file is unsatisfiable (416)", () => {
    for (const h of ["bytes=10-", "bytes=10-12", "bytes=-0"]) expect([h, byteBereich(h, 10)]).toEqual([h, "unsatisfiable"]);
    expect(byteBereich("bytes=0-1", 0)).toBe("unsatisfiable");
  });
  test("no header, a malformed one, a reversed or several ranges serve the whole file", () => {
    for (const h of [null, "", "bytes=", "bytes=-", "bytes=3-1", "bytes=30-12", "bytes=0-1,4-5", "items=0-1", "bytes=a-b", "bytes=0x1-2", `bytes=${"9".repeat(30)}-`])
      expect([h, byteBereich(h, 10)]).toEqual([h, null]);
  });
});
