// Why a seat stands, without a server (src/stehen.ts): Claude Code's presence file read, the kind decided from presence and screen,
// one episode per stand, and the sentence the board and the notice carry.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NUR_GEFALTET_RE, getipptLesen, getipptSchreiben } from "../server/getippt";
import { SAFEGUARD_RE, STEH_SATZ, agyFehlerAus, agyUngestartetAus, anbieterFehlerAus, praesenzAus, stehArtAus, stehHinweisText, stehSatz, stehSchritt, stehWort, stehZusatz, type Praesenz } from "./stehen";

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

// A PI PANE AT REST (e2e-isolated.sh fake-pi painted as pi 1.0.2 paints, ACP-25): the composer between two rules, the
// readiness gauge under them; the frames' error lines are pi's own render of a given-up turn (pi 1.0.2 dist,
// chunk-ZSBPJAJ2.js) and the measured Z.ai limit of the night of 22.9. (slot 3, server/load.test.ts).
const REGEL = "─".repeat(40);
const gauge = "0.0%/1.0M (auto)  glm-5.3 • high";
const piRahmen = (...oben: string[]): string => `${oben.join("\n")}\n${REGEL}\n\n${REGEL}\n${gauge}\n`;
const LIMIT = (uhr: string): string =>
  `429 {"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset at 2026-09-22 ${uhr}"}`;

describe("anbieterFehlerAus", () => {
  test("the measured Z.ai limit line is the stand, and its reset reads as UTC+8, Z.ai's own server clock", () => {
    const f = anbieterFehlerAus(piRahmen("der Sitz arbeitete", LIMIT("18:19:39")));
    expect(f?.text).toBe(LIMIT("18:19:39"));
    expect(f?.resetAt).toBe(Date.parse("2026-09-22T10:19:39Z"));
  });
  test("pi's given-up forms from its own code: the retry-failed prefix and the message component's Error line", () => {
    const retry = anbieterFehlerAus(piRahmen(`Error: Retry failed after 4 attempts: ${LIMIT("18:19:39")}`));
    expect(retry?.resetAt).toBe(Date.parse("2026-09-22T10:19:39Z"));
    expect(anbieterFehlerAus(piRahmen("Error: 500 Internal Server Error"))?.resetAt).toBeNull();
    expect(anbieterFehlerAus(piRahmen("Error: Authentication Fails: Insufficient Balance."))).not.toBeNull();
    expect(anbieterFehlerAus(piRahmen("Error: 401 API key expired"))?.text).toBe("Error: 401 API key expired");
  });
  test("pi retrying by itself (its RetryStatusIndicator below the error) is not standing, and neither is a pane that went on", () => {
    expect(anbieterFehlerAus(piRahmen(LIMIT("18:19:39"), "Retrying (1/4) in 4s... (esc to cancel)"))).toBeNull();
    expect(anbieterFehlerAus(piRahmen("Error: 500 Internal Server Error", "", "The retry went through and this reply finished."))).toBeNull();
  });
  test("a quoted error (a ``` fence, tool output, a dialog box) is not a stand, and neither is a frame this read cannot place", () => {
    expect(anbieterFehlerAus(piRahmen("```", LIMIT("18:19:39"), "```"))).toBeNull();
    // a dialog open ABOVE the composer: the error is no longer the turn's visible end
    expect(anbieterFehlerAus(piRahmen("Error: 500 Internal Server Error", REGEL, " Pick a model", REGEL))).toBeNull();
    expect(anbieterFehlerAus("nur eine Regel\n" + REGEL + "\n" + gauge + "\n")).toBeNull();
  });
  test("a resting pi seat without an error is no stand", () => {
    expect(anbieterFehlerAus(piRahmen("Die Antwort des Sitzes."))).toBeNull();
    expect(anbieterFehlerAus(piRahmen())).toBeNull();
  });
});

// AN agy PANE AT ITS QUOTA, measured 23.11. at a live agy seat on the Mac (agy 1.5.14, 52 columns; the reply above it shortened,
// the error id cut): replies indented two cells, the error at column 0, the composer between two rules over agy's footer.
const AGY_REGEL = "─".repeat(52);
const AGY_FUSS = "? for shortcuts         auto · Gemini 4 Neon · xhigh";
const agyRahmen = (...oben: string[]): string => `${oben.join("\n")}\n\n${AGY_REGEL}\n>\n${AGY_REGEL}\n${AGY_FUSS}\n`;
const AGY_ANTWORT = ["  Der Bericht steht bereit. Warte auf den Rücklauf", "  des Subagenten.", "", "○ Thought for 31.2s (Initial hypothesis confirm...)",
  "● Explored 5 files (erbaue...) (ctrl+o to expand)", ""];
const AGY_KONTINGENT = ["⚠ Individual quota reached. Please upgrade your", "subscription to increase your limits. Resets in", "119h40m10s.",
  "Error ID: 00000000-90"];
// a message to the seat as agy paints it: one rule above, none below, its rows after the first indented
const agyNachricht = (...zeilen: string[]): string[] => ["", AGY_REGEL, `> ${zeilen[0]}`, ...zeilen.slice(1).map((z) => `  ${z}`), ""];
const GEMALT = Date.parse("2026-11-23T11:55:00Z");

describe("agyFehlerAus", () => {
  test("agy's quota: the stand, one sentence from its wrapped rows, and the return counted from the pane's paint", () => {
    const f = agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...AGY_KONTINGENT), GEMALT);
    expect(f?.text).toBe("Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 119h40m10s. Error ID: 00000000-90");
    expect(f?.resetAt).toBe(GEMALT + ((119 * 60 + 40) * 60 + 10) * 1000);
    // the board's sentence names the error and the return's day, the notice the whole text
    const satz = stehSatz({ art: "anbieter", seit: GEMALT, fehler: f!.text, resetAt: f!.resetAt }).text;
    expect(satz).toContain("“Individual quota reached. Please upgrade your subscription to increase");
    expect(satz).toMatch(/resets at [A-Z][a-z]{2} 28 Nov/);
    expect(stehHinweisText({ slot: 9, label: "Neon", art: "anbieter", seit: GEMALT, now: GEMALT + 4 * 60_000, fehler: f!.text, resetAt: f!.resetAt }))
      .toMatch(/Error ID: 00000000-90", its pane says the limit resets at [A-Z][a-z]{2} 28 Nov/);
  });
  test("an agy error with a code is a stand without a return", () => {
    const f = agyFehlerAus(agyRahmen(...AGY_ANTWORT, "⚠ Request contains an invalid argument.", "INVALID_ARGUMENT (code 400)", "Error ID: 7d1e2f00-3"), GEMALT);
    expect(f).toEqual({ text: "Request contains an invalid argument. INVALID_ARGUMENT (code 400) Error ID: 7d1e2f00-3", resetAt: null });
  });
  test("the message quoted is no stand: in a reply, in a message to it, in a box", () => {
    const eingerueckt = AGY_KONTINGENT.map((z) => `  ${z}`);
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, "  Mein Schirm endete so:", ...eingerueckt), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...agyNachricht("[fleet-delivery · Slot 9] Sein Schirm endete so:", ...AGY_KONTINGENT)), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, AGY_REGEL, ...AGY_KONTINGENT, AGY_REGEL), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, "```", ...AGY_KONTINGENT, "```"), GEMALT)).toBeNull();
  });
  test("a seat that went on after the error stands on nothing; a newer error round is the stand, with its own return", () => {
    const danach = [...AGY_KONTINGENT, ...agyNachricht("[fleet-delivery · mailbox message · Slot 9] Bitte prüfe X"), "● Explored 2 files (a.md, b.md)",
      "", "  Geprüft: X stimmt."];
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...danach), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...AGY_KONTINGENT, ...agyNachricht("[fleet-delivery · Slot 9] Bitte prüfe X")), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...AGY_KONTINGENT, "", "○ Thinking..."), GEMALT)).toBeNull();
    const zweite = ["⚠ Individual quota reached. Please upgrade your", "subscription to increase your limits. Resets in", "117h6m38s.", "Error ID: 00000000-92"];
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT, ...AGY_KONTINGENT, ...agyNachricht("[fleet-delivery · Slot 9] Bitte prüfe X"), ...zweite), GEMALT)?.resetAt)
      .toBe(GEMALT + ((117 * 60 + 6) * 60 + 38) * 1000);
  });
  test("each harness keeps its own read: agy's screen says nothing to pi's, pi's nothing to agy's", () => {
    expect(anbieterFehlerAus(agyRahmen(...AGY_ANTWORT, ...AGY_KONTINGENT))).toBeNull();
    expect(agyFehlerAus(piRahmen("der Sitz arbeitete", LIMIT("18:19:39")), GEMALT)).toBeNull();
    expect(agyFehlerAus(agyRahmen(...AGY_ANTWORT), GEMALT)).toBeNull();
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
  test("a provider stand carries its error's words; the same words are one stand, new words are a new one", () => {
    const detail = { fehler: LIMIT("18:19:39"), resetAt: Date.parse("2026-09-22T10:19:39Z") };
    const s = stehSchritt(undefined, 7, "anbieter", 0, 180_000, true, detail);
    expect([s.melden, s.episode]).toEqual([false, { openedAt: 7, art: "anbieter", seit: 0, gemeldet: false, fehler: detail.fehler, resetAt: detail.resetAt }]);
    expect(stehSchritt(s.episode, 7, "anbieter", 4 * 60_000, 180_000, true, detail)?.melden).toBe(true);
    // the same stand seen again: the episode holds
    const gesehen = s.episode!;
    expect(stehSchritt({ ...gesehen, gemeldet: true }, 7, "anbieter", 5 * 60_000, 180_000, true, detail).melden).toBe(false);
    // a new error round on the same seat: a new stand, told once it has held the time again
    const runde = { ...detail, fehler: "Error: 500 Internal Server Error", resetAt: null };
    const neu = stehSchritt({ ...gesehen, gemeldet: true }, 7, "anbieter", 6 * 60_000, 180_000, true, runde);
    expect([neu.melden, neu.episode?.seit, neu.episode?.fehler, neu.episode?.resetAt]).toEqual([false, 6 * 60_000, "Error: 500 Internal Server Error", null]);
    expect(stehSchritt(neu.episode, 7, "anbieter", 9 * 60_000, 180_000, true, runde).melden).toBe(true);
    // the same words with a reset computed anew (agy's duration from a later paint) stay the one stand and keep its first reset
    const spaeter = stehSchritt(s.episode, 7, "anbieter", 4 * 60_000, 180_000, true, { ...detail, resetAt: detail.resetAt + 5_000 });
    expect([spaeter.melden, spaeter.episode?.seit, spaeter.episode?.resetAt]).toEqual([true, 0, detail.resetAt]);
    // no other kind ever carries the words
    expect(stehSchritt(undefined, 7, "zaun", 0, 0, true, detail).episode?.fehler).toBeUndefined();
  });
});

describe("the sentences", () => {
  test("every kind has one board sentence and one notice; the notice names slot, since and what to do", () => {
    for (const art of Object.keys(STEH_SATZ) as (keyof typeof STEH_SATZ)[]) {
      expect(STEH_SATZ[art].text.length).toBeGreaterThan(10);
      const t = stehHinweisText({ slot: 3, label: "Prüfer", art, seit: 0, now: 4 * 60_000 });
      // a seat out of auto is not standing still: its notice says what it is
      expect(t).toStartWith(`[fleet · standing notice] Slot 3 (Prüfer) has been ${art === "modus" ? "out of auto" : "standing"} since `);
      expect(t).toContain("(4 min)");
      expect(t).toContain("This notice comes once per stand.");
    }
    expect(stehHinweisText({ slot: 3, label: null, art: "composer", seit: 0, now: 0 })).toContain("Pressing Enter in that pane sends it.");
    expect(stehHinweisText({ slot: 3, label: null, art: "dialog", seit: 0, now: 0, anOwner: "No Orchestratorin is live, so this reaches you" }))
      .toContain("No Orchestratorin is live, so this reaches you: Someone has to choose in that pane.");
  });
  test("the provider stand's sentence and notice name the error and, when the pane names it, the reset", () => {
    const resetAt = Date.parse("2026-09-22T10:19:39Z");
    const fehler = LIMIT("18:19:39");
    expect(stehSatz({ art: "safeguard" })).toBe(STEH_SATZ.safeguard);
    const satz = stehSatz({ art: "anbieter", fehler, resetAt });
    expect(satz.owner).toBe(true);
    // the card carries a bounded error; the notice below carries the whole line
    expect(satz.text).toContain("Usage limit reached for 5 hour");
    expect(satz.text).toContain("resets at 10:19");
    const lang = `Error: Retry failed after 4 attempts: ${"x".repeat(120)}`;
    const gekuerzt = stehSatz({ art: "anbieter", fehler: lang }).text;
    expect(gekuerzt).toContain("…");
    expect(gekuerzt.length).toBeLessThan(STEH_SATZ.anbieter.text.length + 3 + 74);
    const hinweis = stehHinweisText({ slot: 3, label: "Prüfer", art: "anbieter", seit: resetAt - 2 * 3600_000, now: resetAt - 2 * 3600_000 + 4 * 60_000, fehler, resetAt });
    expect(hinweis).toContain(`which it does not retry by itself: "${fehler}"`);
    expect(hinweis).toContain("its pane says the limit resets at 10:19");
    expect(stehHinweisText({ slot: 3, label: null, art: "anbieter", seit: 0, now: 0 }))
      .toContain("on its provider's API error, which it does not retry by itself. Fleet types nothing more there.");
  });
});

describe("an agy seat agy set back from auto (server/agy-modus.ts)", () => {
  test("one stand per fall, named by agy's own stamp; the board and the notice say what it is and what helps, and that Fleet goes on typing there", () => {
    const erst = stehSchritt(undefined, 7, "modus", 1000, 180_000, true, { fehler: "1202 15:55:58", resetAt: null });
    expect([erst.melden, erst.episode?.fehler]).toEqual([false, "1202 15:55:58"]);
    const spaeter = stehSchritt(erst.episode, 7, "modus", 181_000, 180_000, true, { fehler: "1202 15:55:58", resetAt: null });
    expect([spaeter.melden, spaeter.episode?.seit]).toEqual([true, 1000]);
    expect(stehSchritt(spaeter.episode, 7, "modus", 182_000, 180_000, true, { fehler: "1202 15:55:58", resetAt: null }).melden).toBe(false);
    // it fell again after someone brought auto back within one look: another stand
    const neu = stehSchritt(spaeter.episode, 7, "modus", 400_000, 180_000, true, { fehler: "1202 17:10:09", resetAt: null });
    expect([neu.episode?.seit, neu.episode?.gemeldet]).toEqual([400_000, false]);
    const satz = stehSatz({ art: "modus", seit: 0 });
    expect(satz.owner).toBe(true);
    expect(satz.text).toContain("Fell out of auto");
    expect(satz.text).toContain("shift+tab until the footer reads auto");
    expect(stehWort("modus")).toBe("Not auto");
    expect(stehWort("anbieter")).toBe("Stands");
    expect(stehZusatz({ art: "modus", seit: 0 })).not.toContain("Fleet types nothing more there");
    expect(stehZusatz({ art: "anbieter", seit: 0 })).toContain("Fleet types nothing more there");
    const hinweis = stehHinweisText({ slot: 7, label: "Betriebssystem", art: "modus", seit: 0, now: 12 * 60_000, fehler: "1202 15:55:58" });
    expect(hinweis).toContain("Slot 7 (Betriebssystem) has been out of auto since ");
    expect(hinweis).toContain("(12 min)");
    expect(hinweis).toContain("Fleet does not change the mode.");
    expect(hinweis).not.toContain("Fleet types nothing more there");
    expect(hinweis).toContain("If it is not yours to decide, tell the person.");
    expect(stehHinweisText({ slot: 7, label: null, art: "modus", seit: 0, now: 0, anOwner: "No Orchestratorin is live, so this reaches you" }))
      .toContain("No Orchestratorin is live, so this reaches you: In that pane, shift+tab walks agy's modes; press it until the footer reads auto. This notice");
  });
});

describe("an agy seat whose line started no agy", () => {
  // the lines the spawn prints in place of agy (server/agy-mac.ts, server.ts#agyPrepare), as the pane shows them under the shell's prompt
  const BELEGT = "agy: another agy seat runs in this folder and holds its conversation - agy not started. This pane is a plain shell.";
  const FEHLT = "agy: agy is not installed on this Mac (no agy on PATH) - agy not started. This pane is a plain shell.";
  test("the pane's own line is read, with its reason; a quoted line or a living agy is none", () => {
    expect(agyUngestartetAus(`${BELEGT}\nperson@mac agy-probe %\n`)).toBe("another agy seat runs in this folder and holds its conversation");
    expect(agyUngestartetAus(`${FEHLT}\n$ \n`)).toBe("agy is not installed on this Mac (no agy on PATH)");
    // agy indents every row it paints: the same words quoted in a reply are no stand
    expect(agyUngestartetAus(`  ${BELEGT}\n\n${"─".repeat(20)}\n>\n${"─".repeat(20)}\n? for shortcuts\n`)).toBeNull();
    expect(agyUngestartetAus(`? for shortcuts         auto · Gemini 4 Neon · low\n`)).toBeNull();
  });
  // agy without a login (measured 27.11. on agy 1.5.18: an agy seat in a test instance, whose HOME holds no agy login): agy
  // paints its login picker one cell in and waits there, no composer and no turn — the seat stood without a word (maengel 448)
  // the rows as tmux captured them (trailing blanks trimmed), the empty rows included
  const ANMELDUNG = ["", "     ▄▀▀▄", "    ▀▀▀▀▀▀", "   ▀▀▀▀▀▀▀▀", "  ▄▀▀    ▀▀▄", " ▄▀▀      ▀▀▄", "",
    " Welcome to the Antigravity CLI. You are currently not signed in.", "", " Select login method:", " > 1. Google OAuth",
    "   2. Use a Google Cloud project", "", "   ↑/↓ Navigate · enter Select", ""].join("\n");
  test("agy at its login picker is a seat that never started, with its reason; a quoted line under a composer is none (maengel 448)", () => {
    const reason = agyUngestartetAus(ANMELDUNG);
    expect(reason).toBe("agy is not signed in on this machine: it waits at its login picker");
    const satz = stehSatz({ art: "ungestartet", fehler: reason! });
    expect(satz.text).toContain("agy is not signed in");
    expect(satz.text).toContain("sign in to agy");
    expect(satz.owner).toBe(true);
    const hinweis = stehHinweisText({ slot: 4, label: null, art: "ungestartet", seit: 0, now: 0, fehler: reason });
    expect(hinweis).toContain("Sign in to agy once on this machine");
    expect(hinweis).toContain("waits at its login picker");
    expect(hinweis).not.toContain("plain shell");
    // agy wraps its own rows: in a narrow pane (52 columns were measured on 23.11.) the welcome row breaks, and it is the same stand
    const schmal = ["", " Welcome to the Antigravity CLI. You are currently", " not signed in.", "", " Select login method:",
      " > 1. Google OAuth", "   2. Use a Google Cloud project", "", "   ↑/↓ Navigate · enter Select", ""].join("\n");
    expect(agyUngestartetAus(schmal)).toBe(reason);
    expect(agyUngestartetAus(ANMELDUNG.replaceAll("\n", "\r\n"))).toBe(reason);
    // a pane that only QUOTES the picker is no stand, also mid-turn, when the footer is not `? for shortcuts` (Fleet-Lead's
    // check of 66492c749: a seat printing this very test file) — and neither is one that quotes the picker's own rows
    const zitatImTurn = ["● The picker said:", "  Welcome to the Antigravity CLI. You are currently not signed in. Select login method:", "",
      "● working...", "────", ">", "────", "esc to interrupt"].join("\n");
    expect(agyUngestartetAus(zitatImTurn)).toBeNull();
    const zitatMitZeilen = ["● The test file:", ANMELDUNG, "", "● working...", "────", ">", "────", "esc to interrupt"].join("\n");
    expect(agyUngestartetAus(zitatMitZeilen)).toBeNull();
    // the same words in a reply, under a living composer, are no stand
    const zitiert = `  Welcome to the Antigravity CLI. You are currently not signed in.\n  Select login method:\n\n${"─".repeat(20)}\n>\n${"─".repeat(20)}\n? for shortcuts\n`;
    expect(agyUngestartetAus(zitiert)).toBeNull();
  });
  test("its stand carries the reason, is told at once, and the board says what helps", () => {
    const reason = agyUngestartetAus(BELEGT)!;
    const s = stehSchritt(undefined, 7, "ungestartet", 1000, 0, true, { fehler: reason, resetAt: null });
    expect([s.melden, s.episode?.fehler]).toEqual([true, reason]);
    const satz = stehSatz({ art: "ungestartet", fehler: reason }).text;
    expect(satz).toContain("another agy seat holds this folder");
    expect(satz).toContain("open it in a folder of its own");
    expect(stehSatz({ art: "ungestartet", fehler: "agy is not installed on this Mac (no agy on PATH)" }).text).toContain("“agy is not installed on this Mac");
    const hinweis = stehHinweisText({ slot: 9, label: "Kaltprüfung", art: "ungestartet", seit: 0, now: 0, fehler: reason });
    expect(hinweis).toContain("Slot 9 (Kaltprüfung)");
    expect(hinweis).toContain("the door that opened it answered 200");
    expect(hinweis).toContain("open it again in a folder of its own");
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
