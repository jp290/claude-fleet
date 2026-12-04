import { describe, expect, test } from "bun:test";
import { connectSetsSize, sizeFrame, tellSize, type SizeSocket } from "./fenster-groesse";

const sock = (data: SizeSocket["data"]) => { const got: string[] = []; return { data, got, send: (m: string) => { got.push(m); } }; };

describe("one tmux window, several viewers", () => {
  test("every other owner socket that hears text frames is told the size; the asker, a guest and a plain reader are not", () => {
    const asker = sock({ push: true }), other = sock({ push: true }), guest = sock({ push: true, share: "s1" }), plain = sock({});
    tellSize([asker, other, guest, plain], 56, 53, asker);
    expect(other.got).toEqual([sizeFrame(56, 53)]);
    expect(JSON.parse(other.got[0]!)).toEqual({ t: "size", cols: 56, rows: 53 });
    expect([asker.got, guest.got, plain.got]).toEqual([[], [], []]);
  });

  const base = { cols: 168, rows: 54, force: false, passive: false, windowCols: 56, windowRows: 53, others: 1 };
  test("a connect with a human act behind it sets a window of another size", () => {
    expect(connectSetsSize(base)).toBe(true);
  });
  test("a passive connect leaves the window to the viewer attached before it", () => {
    expect(connectSetsSize({ ...base, passive: true })).toBe(false);
  });
  test("a passive connect alone on the seat, or with the window's size unknown, sets it: nobody to lose to", () => {
    expect(connectSetsSize({ ...base, passive: true, others: 0 })).toBe(true);
    expect(connectSetsSize({ ...base, passive: true, windowCols: 0, windowRows: 0 })).toBe(true);
  });
  test("the reload button sets it even at the same size; a connect at the window's size or without one does not", () => {
    expect(connectSetsSize({ ...base, cols: 56, rows: 53, force: true })).toBe(true);
    expect(connectSetsSize({ ...base, cols: 56, rows: 53 })).toBe(false);
    expect(connectSetsSize({ ...base, cols: 0, rows: 0 })).toBe(false);
  });
});
