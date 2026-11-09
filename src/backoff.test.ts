// src/backoff.ts#quietSeatClose — the decision behind Zeile 235: an ask in the kill gap between two seats
// comes back as 1006 with no word from the server, and the socket never OPENED, so it paid no scrollback
// seed. It takes the quiet seat-coming path (re-asks at SEAT_ASK_AGAIN_MS under the SEAT_SOCKET_MS grace,
// red only when the grace runs out) instead of reding for RECONNECT_FIRST_MS. Bounded once per line-up:
// a quiet window already spent reds at once, so a dead slot cannot ask for ever and stay off red. A
// socket that HAD opened reds at once — a dead line must be felt at once (src/backoff.ts's design note).
import { describe, expect, test } from "bun:test";
import { SEAT_ENDED_CLOSE, quietSeatClose } from "./backoff";

describe("quietSeatClose", () => {
  test("the ask in the kill gap — 1006, never opened, nothing spent, no window running — takes the quiet seat-coming path", () => {
    expect(quietSeatClose(1006, false, false, false)).toBe(true);
  });
  test("a socket that had opened reds at once, even on 1006: a dead line must be felt at once", () => {
    expect(quietSeatClose(1006, true, false, false)).toBe(false);
  });
  test("a quiet window already spent reds at once: a dead slot cannot buy a fresh grace after its red", () => {
    expect(quietSeatClose(1006, false, true, false)).toBe(false);
  });
  test("a window already running is never restarted: the slot's own refusals must not chase the grace forever", () => {
    expect(quietSeatClose(1006, false, false, true)).toBe(false);
  });
  test("only a wordless close is quiet: the server's own 4000, a normal 1000 and a worded 4001 keep their own branches", () => {
    expect(quietSeatClose(SEAT_ENDED_CLOSE, false, false, false)).toBe(false);
    expect(quietSeatClose(1000, false, false, false)).toBe(false);
    expect(quietSeatClose(4001, false, false, false)).toBe(false);
    expect(quietSeatClose(1005, false, false, false)).toBe(false);
  });
});
