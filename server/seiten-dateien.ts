// THE FILES OF A LINE (direction step 12, round 2): what a seat publishes beside its page — a sheet in Markdown, a finished HTML page, an image, a
// folder such as a 3D viewer (html + js + glb). The seat writes each file through its door (PUT /api/self/seite/dateien/<path>); Fleet keeps them
// in its state folder, one folder per line (`seiten/dateien/<line>/`), and serves them only to the owner.
//
// HOW THE OWNER OPENS ONE. A seat's HTML carries the seat's script. Run on the board's own origin it could act as the owner (send, kill, land), so
// a file is never served there as a document of the board: every file response carries `Content-Security-Policy: sandbox allow-scripts`, which gives
// the document an opaque origin of its own. Such a document sends no cookie of the board, so its own subresources (viewer.js, model.glb) could not
// be gated by his login. The address carries the gate instead: /seite/<line>/datei/<path> stands behind the owner gate and only redirects to
// /seite/<line>/k/<key>/<path>, where <key> is a signature over the line and an expiry with a secret that lives in this process alone. A key opens
// files of its one line, only to read, for KEY_MS, and dies with a restart; the page's next click hands out a fresh one.
//
// THE FOLDER IS THE BOUNDARY. A path is segments of letters, digits, `.`, `_` and `-` that never start with a dot (no `..`, no hidden file), and the
// file is opened only when no part of its way is a symlink, it is a regular file and it has one link (a hard link to a file elsewhere has two).
// Pure apart from the file helpers; the secret is the one module state.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DATEI_GRENZEN = { file: 64 * 1024 * 1024, line: 256 * 1024 * 1024, files: 500, depth: 8, segment: 100, path: 300 } as const;
/** how long a key from the owner's click opens the line's files */
export const KEY_MS = 12 * 60 * 60_000;
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const LINIE_RE = /^[0-9a-f]{24}$/;

type Ok<T> = { ok: true; value: T } | { ok: false; error: string };

/** A file's path as the door and the address take it: the raw text after the prefix, each segment percent-decoded once. Pure. */
export function dateiPfad(raw: string): Ok<string[]> {
  // one trailing slash names a folder (its index.html), as a browser writes it
  if (raw.endsWith("/")) raw = raw.slice(0, -1);
  if (!raw) return { ok: false, error: "the path names no file" };
  if (raw.length > DATEI_GRENZEN.path * 3) return { ok: false, error: `the path is longer than ${DATEI_GRENZEN.path} characters` };
  const segs: string[] = [];
  for (const enc of raw.split("/")) {
    let s: string;
    try { s = decodeURIComponent(enc); } catch { return { ok: false, error: "the path carries a broken percent escape" }; }
    if (!s) return { ok: false, error: "the path has an empty segment (a doubled or trailing /)" };
    if (s.length > DATEI_GRENZEN.segment || !SEGMENT_RE.test(s))
      return { ok: false, error: `„${s.slice(0, 40)}“ is no file name here — letters, digits, ., _ and - only, not starting with a dot` };
    segs.push(s);
  }
  if (segs.length > DATEI_GRENZEN.depth) return { ok: false, error: `the path is ${segs.length} folders deep, at most ${DATEI_GRENZEN.depth}` };
  if (segs.join("/").length > DATEI_GRENZEN.path) return { ok: false, error: `the path is longer than ${DATEI_GRENZEN.path} characters` };
  return { ok: true, value: segs };
}

const TYPEN: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8", json: "application/json", md: "text/markdown; charset=utf-8", txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", ico: "image/x-icon", glb: "model/gltf-binary", gltf: "model/gltf+json", bin: "application/octet-stream",
  wasm: "application/wasm", pdf: "application/pdf", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg",
  wav: "audio/wav", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", obj: "text/plain; charset=utf-8", stl: "model/stl",
};
/** The content type a file is served with, by its extension; an unknown one is plain bytes. Pure. */
export const dateiTyp = (name: string): string => TYPEN[/\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** The address of a file with its key: /seite/<line>/k/<key>/<path>. */
export const SCHLUESSEL_ADRESSE = /^\/seite\/([0-9a-f]{24})\/k\/([^/]{1,64})\/(.+)$/;
/** Whether a request may come from the opaque origin a served file runs in: only to read, only a file at an address with a key. The board's
 *  cross-site guard refuses every other foreign origin; this one carries no cookie and gets nothing the key does not open. Pure. */
export const vomDateiSandbox = (method: string, origin: string | null, pfad: string): boolean =>
  origin === "null" && (method === "GET" || method === "HEAD") && SCHLUESSEL_ADRESSE.test(pfad);

/** The headers every file of a line is served with: its own opaque origin, nothing from outside, no referrer, never sniffed. `ordner` is the
 *  absolute address of the key's folder (http://<host>/seite/<line>/k/<key>/): the document may load and fetch from there and nowhere else —
 *  WebKit matches no 'self' in a sandboxed document, and naming the folder keeps the rest of Fleet (its /api) out of reach in every engine. Pure. */
export function dateiKopf(ordner: string): Record<string, string> {
  const q = `${ordner} data: blob:`;
  return {
    "content-security-policy": `sandbox allow-scripts allow-popups allow-downloads; default-src ${q}; script-src ${ordner} 'unsafe-inline' 'wasm-unsafe-eval' blob:; `
      + `style-src ${ordner} 'unsafe-inline'; img-src ${q}; media-src ${q}; connect-src ${q}; font-src ${ordner} data:; `
      + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "private, no-store",
    // the sandboxed document has an opaque origin, so its own fetch of model.glb is cross-origin; the key in the path is the gate, not the origin
    "access-control-allow-origin": "*",
    // …and its own subresources come from that opaque origin too, so a same-site policy would refuse the viewer its own script (measured 19.11.)
    "cross-origin-resource-policy": "cross-origin",
  };
}

/** The one byte range a request asks for (`Range: bytes=a-b`, `a-` or `-n`), for a file of `size` bytes: `null` serves the whole file (no header,
 *  a malformed one or several ranges, which RFC 9110 lets a server ignore), `"unsatisfiable"` is a 416. Safari on the iPhone plays a video only
 *  from a server that answers ranges. Pure. */
export function byteBereich(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  const m = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    const n = Number(m[2]); // a suffix longer than the file (even past 2^53) is the whole file
    if (n === 0 || size === 0) return "unsatisfiable";
    return { start: Number.isSafeInteger(n) ? Math.max(0, size - n) : 0, end: size - 1 };
  }
  const start = Number(m[1]), end = m[2] === "" ? size - 1 : Number(m[2]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || (m[2] !== "" && end < start)) return null;
  if (start >= size) return "unsatisfiable";
  return { start, end: Math.min(end, size - 1) };
}

// --- the key -------------------------------------------------------------------------------------------------------------------------------------
const SECRET = randomBytes(32);
const sig = (linie: string, exp: number): string => createHmac("sha256", SECRET).update(`fleet.seite.datei:${linie}:${exp}`).digest("base64url").slice(0, 32);
/** A key that opens the line's files until now + KEY_MS. */
export const dateiSchluessel = (linie: string, now: number): string => { const exp = Math.floor((now + KEY_MS) / 1000); return `${exp.toString(36)}.${sig(linie, exp)}`; };
/** Whether a key opens this line's files now. */
export function schluesselGilt(linie: string, key: string, now: number): boolean {
  const m = /^([0-9a-z]{1,10})\.([A-Za-z0-9_-]{32})$/.exec(key);
  if (!m || !LINIE_RE.test(linie)) return false;
  const exp = parseInt(m[1]!, 36);
  if (!Number.isSafeInteger(exp) || exp * 1000 < now || exp * 1000 > now + KEY_MS + 60_000) return false;
  const a = Buffer.from(m[2]!), b = Buffer.from(sig(linie, exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

// --- the folder ----------------------------------------------------------------------------------------------------------------------------------
const wurzel = (stateDir: string): string => join(stateDir, "seiten", "dateien");
const ordnerDer = (stateDir: string, linie: string): string => join(wurzel(stateDir), linie);

/** Every step from the state folder's `seiten` to the file is a real folder, never a symlink; false when one is missing. */
function wegOhneLink(stateDir: string, linie: string, segs: readonly string[], bisVor: number): boolean {
  let p = ordnerDer(stateDir, linie);
  try {
    for (const q of [join(stateDir, "seiten"), wurzel(stateDir), p]) { const st = lstatSync(q); if (st.isSymbolicLink() || !st.isDirectory()) return false; }
    for (const s of segs.slice(0, bisVor)) {
      p = join(p, s);
      const st = lstatSync(p);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    }
    return true;
  } catch { return false; }
}

export interface DateiEintrag { readonly path: string; readonly bytes: number }
/** The line's files, path and size, sorted; a symlink or anything that is not a plain file is left out. */
export function dateienDer(stateDir: string, linie: string): DateiEintrag[] {
  if (!LINIE_RE.test(linie)) return [];
  const out: DateiEintrag[] = [];
  const gehe = (dir: string, rel: string[], tiefe: number): void => {
    if (tiefe > DATEI_GRENZEN.depth) return;
    let namen: string[];
    try { namen = readdirSync(dir); } catch { return; }
    for (const n of namen.sort()) {
      if (!SEGMENT_RE.test(n)) continue;
      const p = join(dir, n);
      let st;
      try { st = lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) gehe(p, [...rel, n], tiefe + 1);
      else if (st.isFile()) out.push({ path: [...rel, n].join("/"), bytes: st.size });
    }
  };
  if (wegOhneLink(stateDir, linie, [], 0)) gehe(ordnerDer(stateDir, linie), [], 1);
  return out;
}

/** WRITE ONE FILE of the line, whole, in place of what stood there. */
export function schreibeDatei(stateDir: string, linie: string, segs: readonly string[], bytes: Uint8Array): Ok<{ path: string; bytes: number; neu: boolean }> {
  if (!LINIE_RE.test(linie)) return { ok: false, error: "this seat holds no line" };
  if (bytes.byteLength > DATEI_GRENZEN.file) return { ok: false, error: `the file has ${bytes.byteLength} bytes, at most ${DATEI_GRENZEN.file}` };
  const pfad = segs.join("/");
  const alle = dateienDer(stateDir, linie);
  const vorher = alle.find((d) => d.path === pfad);
  if (!vorher && alle.length >= DATEI_GRENZEN.files) return { ok: false, error: `the line has ${alle.length} files, at most ${DATEI_GRENZEN.files} — remove some first` };
  const summe = alle.reduce((n, d) => n + d.bytes, 0) - (vorher?.bytes ?? 0) + bytes.byteLength;
  if (summe > DATEI_GRENZEN.line) return { ok: false, error: `the line's files would make ${summe} bytes, at most ${DATEI_GRENZEN.line} — remove some first` };
  // a file where a folder must go (or a folder where the file must go) is one sentence, never a silent replacement
  if (alle.some((d) => d.path.startsWith(`${pfad}/`))) return { ok: false, error: `${pfad} is a folder of this line's files, not a file` };
  for (let i = 1; i < segs.length; i++) {
    const davor = segs.slice(0, i).join("/");
    if (alle.some((d) => d.path === davor)) return { ok: false, error: `${davor} is a file of this line, so it cannot be a folder` };
  }
  mkdirSync(ordnerDer(stateDir, linie), { recursive: true, mode: 0o700 });
  if (!wegOhneLink(stateDir, linie, [], 0)) return { ok: false, error: "the line's folder is not a plain folder — nothing was written" };
  let dir = ordnerDer(stateDir, linie);
  for (const s of segs.slice(0, -1)) {
    dir = join(dir, s);
    try { mkdirSync(dir, { mode: 0o700 }); } catch { /* it stands already; the check below says whether it is a folder */ }
  }
  if (!wegOhneLink(stateDir, linie, segs, segs.length - 1)) return { ok: false, error: "a folder on this path is not a plain folder — nothing was written" };
  const ziel = join(dir, segs[segs.length - 1]!);
  let st; try { st = lstatSync(ziel); } catch { /* nothing there yet */ }
  // an empty folder, or one whose name differs only in case on a disk that ignores case, is no file either
  if (st?.isDirectory()) return { ok: false, error: `${pfad} is a folder of this line's files, not a file` };
  if (st?.isSymbolicLink()) rmSync(ziel);
  // the hidden temp file never outlives a failed write: the quota does not count it, so a leftover would be space nobody pays for
  const tmp = join(dir, `.${segs[segs.length - 1]}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmp, bytes, { mode: 0o600, flag: "wx" });
    renameSync(tmp, ziel);
  } catch (e) {
    rmSync(tmp, { force: true });
    return { ok: false, error: `the file could not be written (${(e as NodeJS.ErrnoException).code ?? "error"}) — nothing was written` };
  }
  return { ok: true, value: { path: pfad, bytes: bytes.byteLength, neu: !vorher } };
}

/** REMOVE ONE FILE, or a whole folder of the line's files with every file in it. True when something went. */
export function loescheDatei(stateDir: string, linie: string, segs: readonly string[]): boolean {
  if (!LINIE_RE.test(linie) || !wegOhneLink(stateDir, linie, segs, segs.length - 1)) return false;
  const ziel = join(ordnerDer(stateDir, linie), ...segs);
  try { lstatSync(ziel); } catch { return false; }
  rmSync(ziel, { recursive: true, force: true });
  return true;
}

/** Whether the path names a folder of the line's files (served as its index.html, addressed with a trailing slash). */
export const istOrdner = (stateDir: string, linie: string, segs: readonly string[]): boolean =>
  LINIE_RE.test(linie) && segs.length > 0 && wegOhneLink(stateDir, linie, segs, segs.length);

/** Remove all of a line's files. */
export function loescheAlleDateien(stateDir: string, linie: string): void {
  if (LINIE_RE.test(linie) && wegOhneLink(stateDir, linie, [], 0)) rmSync(ordnerDer(stateDir, linie), { recursive: true, force: true });
}

/** READ ONE FILE to serve it: a folder means its index.html. Null for anything outside the rules — missing, a symlink on the way, not a plain file,
 *  a second hard link. */
export function liesDatei(stateDir: string, linie: string, segs: readonly string[]): { bytes: Uint8Array; type: string; path: string } | null {
  if (!LINIE_RE.test(linie)) return null;
  let teile = [...segs];
  try {
    if (teile.length && wegOhneLink(stateDir, linie, teile, teile.length)) teile = [...teile, "index.html"];
  } catch { /* not a folder */ }
  if (!teile.length) teile = ["index.html"];
  if (!wegOhneLink(stateDir, linie, teile, teile.length - 1)) return null;
  const p = join(ordnerDer(stateDir, linie), ...teile);
  let fd: number;
  try { fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW); } catch { return null; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > DATEI_GRENZEN.file) return null;
    // the way is held again after the open: a folder swapped for a symlink in between is caught here
    if (!wegOhneLink(stateDir, linie, teile, teile.length - 1)) return null;
    const bytes = readFileSync(fd);
    return { bytes, type: dateiTyp(teile[teile.length - 1]!), path: teile.join("/") };
  } catch { return null; } finally { closeSync(fd); }
}
