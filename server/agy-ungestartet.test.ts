// EVERY LINE BY WHICH AN agy START GIVES UP IS READ AS A STAND (direction step 6; 25.11.: two agy checkers stood as plain
// shells behind a 200, unseen). The spawn lines print one such line into the pane instead of starting agy (server/agy-mac.ts
// on the Mac, server.ts#AGY_HARNESS and server/agy-zustand.ts behind the Linux fence); src/stehen.ts#agyUngestartetAus turns
// it into the stand `ungestartet`, which the board shows and the opener is told. This test collects every such line from
// the code, so a line added later that the reader misses fails here instead of standing silent at a 200.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agyUngestartetAus } from "../src/stehen";

const ROOT = join(import.meta.dir, "..");
// the files that build an agy seat's spawn line
const QUELLEN = ["server.ts", "server/agy-mac.ts", "server/agy-zustand.ts"];
// a string literal that starts with `agy: `, in any quote; a server log line (console.error) never reaches the pane
const LITERAL = /(["'`])(agy: (?:(?!\1)[^\\]|\\.)*)\1/g;

function paneZeilen(): { wo: string; zeile: string }[] {
  const out: { wo: string; zeile: string }[] = [];
  for (const datei of QUELLEN) {
    readFileSync(join(ROOT, datei), "utf8").split("\n").forEach((text, i) => {
      if (/console\.(error|log|warn)\(/.test(text)) return;
      for (const m of text.matchAll(LITERAL)) out.push({ wo: `${datei}:${i + 1}`, zeile: m[2].replace(/\$\{[^}]*\}/g, "/x/y") });
    });
  }
  return out;
}

describe("an agy start that gives up says so", () => {
  test("every line Fleet's agy start prints instead of agy is read as `ungestartet`, with its reason", () => {
    const zeilen = paneZeilen();
    // the scan finds the lines it is meant to hold (Mac: busy, lock, not installed; both: folder path; Linux: fence, token,
    // busy and failed state, the start) — a scan that finds nothing proves nothing
    expect(zeilen.length).toBeGreaterThanOrEqual(9);
    const nichtGelesen = zeilen.filter(({ zeile }) => !agyUngestartetAus(`${zeile}\nsh-3.2$ \n`));
    expect(nichtGelesen).toEqual([]);
    for (const { zeile } of zeilen) expect(agyUngestartetAus(zeile)!.length).toBeGreaterThan(10);
  });
});
