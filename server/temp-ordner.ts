// A test file's own temp folders (Mängel 374): every call makes one under $TMPDIR, and the file removes all of them after its
// last test, so a run of the unit suite leaves nothing behind it created. Call `tempOrdner()` once at the top of a test file;
// a call inside a test registers its afterAll too late.
import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function tempOrdner(): (praefix: string) => string {
  const angelegt: string[] = [];
  afterAll(() => { for (const d of angelegt.splice(0)) rmSync(d, { recursive: true, force: true }); });
  return (praefix) => {
    const d = mkdtempSync(join(tmpdir(), praefix));
    angelegt.push(d);
    return d;
  };
}
