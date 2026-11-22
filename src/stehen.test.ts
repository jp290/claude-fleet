// Why a seat stands, without a server (src/stehen.ts): Claude Code's presence file read, the kind decided from presence and screen,
// one episode per stand, and the sentence the board and the notice carry.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NUR_GEFALTET_RE, getipptLesen, getipptSchreiben } from "../server/getippt";
import { SAFEGUARD_RE, STEH_SATZ, praesenzAus, stehArtAus, stehHinweisText, stehSchritt, type Praesenz } from "./stehen";

// the shape 2.1.325 writes (one live file, read 16.11.), cwd and name shortened
const DATEI = JSON.stringify({ pid: 4242, sessionId: "00000000-aaaa", cwd: "/x", startedAt: 1, kind: "interactive", tmux: "s4:@474.%474",
  status: "waiting", waitingFor: "dialog open", updatedAt: 20, statusUpdatedAt: 10 });
// the safeguard pause as 2.1.325 builds it (title "Session paused", the two options of ikt()); not a measured screen
const SAFEGUARD = ` Session paused\n Claude's safeguards flagged this request [cyber].\n\n ❯ 1. Switch to Opus 4.8\n   2. Edit prompt and retry with Opus 5.5\n\n Esc to cancel\n`;
const warte = (waitingFor: string | null): Praesenz => ({ pid: 1, sessionId: "a", tmuxSession: "s1", status: "waiting", waitingFor, at: 0 });

describe("praesenzAus", () => {
  test("reads pid, session, its tmux session, status and what it waits for", () => {
    expect(praesenzAus(DATEI)).toEqual({ pid: 4242, sessionId: "00000000-aaaa", tmuxSession: "s4", status: "waiting", waitingFor: "dialog open", at: 10 });
  });
  test("a file cut mid-write or without status says nothing", () => {
    expect(praesenzAus(DATEI.slice(0, 40))).toBeNull();
    expect(praesenzAus(JSON.stringify({ pid: 1, sessionId: "a" }))).toBeNull();
  });
});

describe("stehArtAus", () => {
  test("a seat that works or idles stands on nothing", () => {
    for (const status of ["busy", "idle", "shell"]) expect(stehArtAus({ ...warte(null), status }, SAFEGUARD, false, false)).toBeNull();
    expect(stehArtAus(null, SAFEGUARD, false, false)).toBeNull();
  });
  test("the safeguard pause by its option, any other dialog as a dialog", () => {
    expect(SAFEGUARD_RE.test(SAFEGUARD)).toBe(true);
    expect(stehArtAus(warte("dialog open"), SAFEGUARD, false, false)).toBe("safeguard");
    expect(stehArtAus(warte("dialog open"), " /usage\n Current session  12%\n", false, false)).toBe("dialog");
    expect(stehArtAus(warte("worker request"), null, false, false)).toBe("dialog");
  });
  test("a seat that only quotes the options in its text is no safeguard pause", () => {
    expect(SAFEGUARD_RE.test("⏺ It offered 1. Edit prompt and retry, which I did not choose\n")).toBe(false);
  });
  test("a permission question the screen could not read stands as one; one it read has its own path", () => {
    expect(stehArtAus(warte("permission prompt"), "", false, false)).toBe("frage");
    expect(stehArtAus(warte("permission prompt"), "", true, false)).toBeNull();
    expect(stehArtAus(warte("dialog open"), "", false, true)).toBeNull();
    expect(stehArtAus(warte("input needed"), "", false, false)).toBe("eingabe");
  });
});

describe("stehSchritt", () => {
  test("told once per stand once it held the notice time; another kind is a new stand", () => {
    let s = stehSchritt(undefined, 7, "dialog", 0, 180_000, true);
    expect(s.melden).toBe(false);
    s = stehSchritt(s.episode, 7, "dialog", 180_000, 180_000, true);
    expect(s.melden).toBe(true);
    expect(stehSchritt(s.episode, 7, "dialog", 900_000, 180_000, true).melden).toBe(false);
    const neu = stehSchritt(s.episode, 7, "safeguard", 900_000, 0, true);
    expect([neu.melden, neu.episode?.seit]).toEqual([true, 900_000]);
    expect(stehSchritt(s.episode, 7, null, 900_000, 0, true).episode).toBeUndefined();
  });
  test("with nobody to tell the clock runs on and the notice comes once someone is there", () => {
    const s = stehSchritt(undefined, 7, "composer", 0, 0, false);
    expect(s.melden).toBe(false);
    expect(stehSchritt(s.episode, 7, "composer", 5_000, 0, true)).toEqual({ episode: { openedAt: 7, art: "composer", seit: 0, gemeldet: true }, melden: true });
  });
});

describe("the sentences", () => {
  test("every kind has one board sentence and one notice; the notice names slot, since and what to do", () => {
    for (const art of Object.keys(STEH_SATZ) as (keyof typeof STEH_SATZ)[]) {
      expect(STEH_SATZ[art].text.length).toBeGreaterThan(10);
      const t = stehHinweisText({ slot: 3, label: "Prüfer", art, seit: 0, now: 4 * 60_000 });
      expect(t).toStartWith("[fleet · standing notice] Slot 3 (Prüfer) has been standing since ");
      expect(t).toContain("(4 min)");
      expect(t).toContain("This notice comes once per stand.");
    }
    expect(stehHinweisText({ slot: 3, label: null, art: "composer", seit: 0, now: 0 })).toContain("Pressing Enter in that pane sends it.");
    expect(stehHinweisText({ slot: 3, label: null, art: "dialog", seit: 0, now: 0, anOwner: "No Orchestratorin is live, so this reaches you" }))
      .toContain("No Orchestratorin is live, so this reaches you: Someone has to choose in that pane.");
  });
});

describe("the book of what Fleet typed (server/getippt.ts)", () => {
  test("survives a write and a read; an unreadable file is an empty book", () => {
    const file = join(mkdtempSync(join(tmpdir(), "getippt-")), "fleet-getippt.json");
    expect(getipptLesen(file).size).toBe(0);
    getipptSchreiben(file, new Map([[5, { openedAt: 11, at: 12, header: "[h] ", text: "[h] ab" }]]));
    expect([...getipptLesen(file)]).toEqual([[5, { openedAt: 11, at: 12, header: "[h] ", text: "[h] ab" }]]);
  });
  test("a folded field is one of only folded pastes", () => {
    expect(NUR_GEFALTET_RE.test("[Pasted text #1 +40 lines]")).toBe(true);
    expect(NUR_GEFALTET_RE.test("[Pasted text #1 +40 lines] [Pasted text #2]")).toBe(true);
    expect(NUR_GEFALTET_RE.test("bitte [Pasted text #1 +40 lines]")).toBe(false);
    expect(NUR_GEFALTET_RE.test("")).toBe(false);
  });
});
