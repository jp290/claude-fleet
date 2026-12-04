// DIE LEISTE SAGT „ARBEITET“, SOLANGE EIN SUBAGENT LÄUFT (Strang Y: ein Sitz, dessen Agent läuft, steht in der Fleet-UI
// nicht als ruhend). Geprüft wird der ganze Weg, den der Punkt nimmt: der Rahmen
// unter dem Eingabefeld und das Transkript (server/live-state.ts) → der Blick je Sitz (server/hintergrund-leiste.ts) → der Zustand
// der Zeile (src/client.ts#slotState). Die Rahmen sind echte Fußzeilen (server/hintergrund-leiste.fixtures.json, 2.1.333;
// die alten aus server/live-state.fixtures.json, 2.1.310), damit das nächste Claude-Code-Update den Fehler nicht still zurückbringt.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { combine, emptyTail, foldLine, readFrame, type TailState } from "./live-state";
import { createHintergrundLeiste } from "./hintergrund-leiste";
import { feldBlick } from "../src/stehen";
import neu from "./hintergrund-leiste.fixtures.json";
import alt from "./live-state.fixtures.json";

const N = neu.frames as Record<string, string>;
const A = alt.frames as Record<string, string>;
const fold = (lines: object[]): TailState => lines.reduce<TailState>((t, l, i) => foldLine(t, JSON.stringify(l), i + 1), emptyTail());

// slotState aus src/client.ts, so wie e2e/slots.ts ihn heraushebt: der reine Teil, ohne DOM
const client = readFileSync(new URL("../src/client.ts", import.meta.url), "utf8");
const von = client.indexOf("const SLEEP_MS ="), bis = client.indexOf("// \"how long since this session", von);
type Zeile = { lastOutput: number; hintergrund?: number };
const slotState = new Function(new Bun.Transpiler({ loader: "ts" }).transformSync(
  "const RECENT_MS = 5000;\n" + client.slice(von, bis).replace(/^export /gm, "")) + "\nreturn slotState;")() as
  (s: Zeile, now: number, awake: boolean) => string;

const NOW = Date.parse("2026-12-01T15:15:04Z");
// der Sitz aus dem Bild: sein Zug ist seit Minuten fertig, sein Pane ist nicht im Blick
const RUHIG = NOW - 10 * 60_000;
async function leiste(frame: string, tail: TailState = emptyTail()): Promise<{ state: string; agents: number; shells: number }> {
  const bg = combine(readFrame(frame), tail, NOW).background;
  const blick = createHintergrundLeiste({ sitze: () => [{ id: 2, openedAt: 7 }], lesen: async () => bg, now: () => NOW, frischMs: 15_000 });
  await blick.tick();
  const n = blick.agents(2, 7);
  return { state: slotState({ lastOutput: RUHIG, ...(n > 0 ? { hintergrund: n } : {}) }, NOW, false), agents: bg.agents, shells: bg.shells };
}

describe("die Leiste und was neben dem Zug läuft", () => {
  test("alt (2.1.310, „⏺ main“): ein Subagent läuft → arbeitet; nichts läuft → ruht", async () => {
    expect(await leiste(A.bg_shell_agent!)).toEqual({ state: "work", agents: 1, shells: 1 });
    expect(await leiste(A.bg_none!)).toEqual({ state: "rest", agents: 0, shells: 0 });
  });
  test("neu (2.1.333): ein Subagent wartet auf seine Shell, der Zug ist fertig → arbeitet", async () => {
    expect(await leiste(N.agent_waiting_idle!)).toEqual({ state: "work", agents: 1, shells: 3 });
    expect(await leiste(N.shells_agent_waiting_working!)).toEqual({ state: "work", agents: 1, shells: 2 });
  });
  test("neu mit „· 3 background tasks“ statt Shells: der Subagent zählt, die Shells sind der Rest", async () => {
    expect(await leiste(N.tasks_agent_working!)).toEqual({ state: "work", agents: 1, shells: 2 });
  });
  test("der Fuß aus dem Bild des Owners vom 1.12.: gelbe Warnzeile, „[Zitat entfernt]“, „[Zitat entfernt]“ → arbeitet", async () => {
    expect(await leiste(N.owner_1_12!)).toEqual({ state: "work", agents: 1, shells: 2 });
  });
  test("ruhig ohne Hintergrund, mit und ohne gelbe Warnzeile → ruht; „← 8 agents“ ist nicht der Sitz", async () => {
    expect(await leiste(N.warnline_quiet_done!)).toEqual({ state: "rest", agents: 0, shells: 0 });
    expect(await leiste(N.quiet_working!)).toEqual({ state: "rest", agents: 0, shells: 0 });
  });
  test("nur Shells → ruht (ein Hintergrund-Befehl allein ist keine Arbeit)", async () => {
    expect(await leiste(N.shell_only_working!)).toEqual({ state: "rest", agents: 0, shells: 1 });
  });

  describe("ohne Fußzeile (ein Dialog) bleibt das Transkript", () => {
    const start = { type: "user", isSidechain: false, timestamp: "2026-12-01T14:51:25Z",
      message: { role: "user", content: [{ tool_use_id: "toolu_a", type: "tool_result", content: [{ type: "text", text: "Async agent launched successfully." }] }] },
      toolUseResult: { isAsync: true, status: "async_launched", agentId: "a0000000000000005" } };
    const meldung = (text: string) => ({ type: "queue-operation", operation: "enqueue", content: text });
    const dialog = (alt.frames as Record<string, string>).ask!;
    test("„wartet auf seine eigene Hintergrundarbeit“ ist kein Ende: der Subagent läuft weiter", async () => {
      expect(await leiste(dialog, fold([start, meldung(neu.notifications.interim)]))).toMatchObject({ state: "work", agents: 1 });
    });
    test("erst die Meldung „finished“ beendet ihn", async () => {
      expect(await leiste(dialog, fold([start, meldung(neu.notifications.interim), meldung(neu.notifications.final)])))
        .toMatchObject({ state: "rest", agents: 0 });
    });
  });

  test("ein Blick zählt nur für seinen Sitz und nur, solange er frisch ist", async () => {
    let jetzt = NOW;
    const blick = createHintergrundLeiste({ sitze: () => [{ id: 2, openedAt: 7 }], lesen: async () => ({ agents: 1 }), now: () => jetzt, frischMs: 15_000 });
    await blick.tick();
    expect(blick.agents(2, 7)).toBe(1);
    expect(blick.agents(2, 8)).toBe(0);
    jetzt += 15_001;
    expect(blick.agents(2, 7)).toBe(0);
  });
});

describe("„Stands“ über einem leeren Feld endet beim nächsten Blick (src/stehen.ts#feldBlick)", () => {
  test("ein Sitz, der eben sprach: ohne Stand kein Blick, mit Stand nur lesen, nie drücken", () => {
    expect(feldBlick(false, 20_000, 60_000)).toBe("nichts");
    expect(feldBlick(true, 20_000, 60_000)).toBe("lesen");
  });
  test("ein ruhiger Sitz wird geprüft wie bisher", () => {
    expect(feldBlick(false, 61_000, 60_000)).toBe("pruefen");
    expect(feldBlick(true, 61_000, 60_000)).toBe("pruefen");
    expect(feldBlick(false, null, 60_000)).toBe("pruefen");
  });
});
