// THE DOOR'S TWO FUNCTIONS IN server.ts, cut out as text and run with stubs (as about twenty test files do): what a read keeps of the
// step he was shown, and that no door call reads or presses before the last key from the board's terminal can have shown in the pane.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KEY_SHOWN_MS, keyShownIn } from "./frage";

const src = readFileSync(join(import.meta.dir, "..", "server.ts"), "utf8");
const cut = (from: string): string => {
  const at = src.indexOf(from);
  if (at < 0) throw new Error(`${from} is not in server.ts`);
  const end = src.indexOf("\n}\n", at);
  return src.slice(at, end + 3);
};
type Step = { sig: string; answered: { picks: number[]; text: string | null } | null };
function door(o: { turn: string; steps: (Step | null)[] }) {
  const calls: string[] = [];
  const askSteps = new Map<number, { occupant: { openedAt: number; sessionId: string | null }; step: Step; shown: Set<string> }>();
  const pane = { pane: {}, ok: true, keys: { pressed: 0, typed: 0 } };
  const stubs = {
    askSteps,
    askPaneOf: async () => { calls.push("pane"); return pane; },
    boardKeyShown: async () => { calls.push("wait"); },
    liveReader: { read: async () => ({ turn: o.turn }) },
    readStep: async () => o.steps.shift() ?? null,
    audit: () => {},
    goStep: async () => ({ result: "moved", active: 0 }),
    answerStep: async () => ({ result: "sent", answer: "x" }),
    checkAnswer: () => ({ ok: true, answer: { picks: [0], text: null } }),
  };
  const names = Object.keys(stubs);
  const js = new Bun.Transpiler({ loader: "ts" });
  const make = (text: string) => new Function(...names, `${js.transformSync(text)}\nreturn ${/async function (\w+)/.exec(text)![1]};`)(...names.map((n) => (stubs as Record<string, unknown>)[n]));
  return { calls, askSteps, read: make(cut("async function readQuestionOf(")), answer: make(cut("async function answerQuestionOf(")) };
}
const seat = { id: 3, openedAt: 1, sessionId: "a" };
const TEXT = `${"x".repeat(55)} yyyy`;
const answered: Step = { sig: "same", answered: { picks: [], text: TEXT } };

describe("the door's record of a step", () => {
  test("one frame that does not read keeps what he was shown", async () => {
    const d = door({ turn: "asking", steps: [answered, null, { sig: "same", answered: { picks: [], text: TEXT.replace(" ", "") } }] });
    await d.read(seat);
    expect((await d.read(seat)).open).toBe(false);
    expect(d.askSteps.get(seat.id)?.shown.has(TEXT)).toBe(true);
    await d.read(seat);
    expect(d.askSteps.get(seat.id)?.shown.has(TEXT)).toBe(true);
  });
  test("a tap on the same card after that frame is still answered by what the pane shows", async () => {
    const d = door({ turn: "asking", steps: [answered, null] });
    await d.read(seat);
    await d.read(seat);
    expect((await d.answer(seat, "same", { answer: { picks: [0], text: null } })).result).toBe("sent");
  });
  test("a read that finds no dialog ends the step", async () => {
    const d = door({ turn: "ready", steps: [] });
    d.askSteps.set(seat.id, { occupant: { openedAt: 1, sessionId: "a" }, step: answered, shown: new Set([TEXT]) });
    expect((await d.read(seat)).open).toBe(false);
    expect(d.askSteps.has(seat.id)).toBe(false);
  });
});

describe("a key from the board's terminal and the door", () => {
  test("a read waits for the key before it looks at the pane", async () => {
    const d = door({ turn: "asking", steps: [answered] });
    await d.read(seat);
    expect(d.calls.slice(0, 2)).toEqual(["wait", "pane"]);
  });
  test("an answer waits for the key before it looks at the pane", async () => {
    const d = door({ turn: "asking", steps: [answered] });
    await d.read(seat);
    d.calls.length = 0;
    await d.answer(seat, "same", { answer: { picks: [0], text: null } });
    expect(d.calls.slice(0, 2)).toEqual(["wait", "pane"]);
  });
  test("the wait is what is left of the time a key takes to show, and nothing without a key", () => {
    expect(keyShownIn(undefined, 5000)).toBe(0);
    expect(keyShownIn(5000, 5000)).toBe(KEY_SHOWN_MS);
    expect(keyShownIn(5000, 5000 + KEY_SHOWN_MS - 40)).toBe(40);
    expect(keyShownIn(5000, 5000 + KEY_SHOWN_MS)).toBe(0);
    expect(keyShownIn(5000, 4000)).toBe(KEY_SHOWN_MS); // a clock set back never makes it longer
  });
});
