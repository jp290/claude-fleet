import { readFileSync, renameSync, writeFileSync } from "node:fs";

// WHAT FLEET TYPED AND NO ONE SAW TAKEN (maengel 383). Measured 15.11.: the server was killed between a delivery's paste and its
// Enter; Claude Code had folded the whole text, head included, into "[Pasted text #1 …]", so after the restart the field showed no
// Fleet head, the in-memory record of the send was gone, and the message stood 5½ h as if it were the person's draft. This book
// survives a restart: a slot's entry is written before a headed paste and goes once the send ends, whatever its answer: it
// covers a server that dies in between, and a send not taken whose text stays in the field. It holds the typed text
// (header and body, 0600 in the state folder like the messages themselves), because the field is compared row by row. A field that shows
// only folded pastes on an occupant with an entry holds Fleet's text (server.ts#fleetRestPruefen).
export interface Getippt { openedAt: number; at: number; header: string | null; text: string }
export function getipptLesen(file: string): Map<number, Getippt> {
  const out = new Map<number, Getippt>();
  try {
    const d = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    for (const [k, v] of Object.entries(d)) {
      const e = v as Partial<Getippt> | null;
      if (/^\d+$/.test(k) && typeof e?.openedAt === "number" && typeof e.at === "number" && typeof e.text === "string"
        && (e.header === null || typeof e.header === "string"))
        out.set(Number(k), { openedAt: e.openedAt, at: e.at, header: e.header ?? null, text: e.text });
    }
  } catch { /* none yet, or unreadable: nothing is known, which is how it was before */ }
  return out;
}
export function getipptSchreiben(file: string, book: ReadonlyMap<number, Getippt>): void {
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(book)), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch { /* a full disk loses the record, never the send */ }
}
// THE FOLDED FIELD: Claude Code shows a long paste as "[Pasted text #n +m lines]"; a field of nothing else (blanks between) is
// a paste whose words Fleet cannot read
export const NUR_GEFALTET_RE = /^(?:\s*\[Pasted text #\d+(?: \+\d+ lines)?\])+\s*$/;
