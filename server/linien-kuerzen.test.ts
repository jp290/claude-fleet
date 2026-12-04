// Strang AG (die Leiste links zeigt mehr als eine vorherige Session einer Linie): die globale Grenze der
// Linien-Records trifft ganze alte Linien, nie die Geschichte einer Linie, die ein Slot hält (server/linien-kuerzen.ts).
import { describe, expect, test } from "bun:test";
import { kuerzeLinien } from "./linien-kuerzen";

interface R { lineageId: string; at: number; supersededBy: { slot: number; openedAt: number } | null; to: { slot: number; openedAt: number } }
const JE_LINIE = 5, MAX = 100;
// eine Nachfolge wie server.ts#writeLineageHandover: der Kopf der Linie wird abgelöst, der neue Record kommt dazu, dann wird gekürzt
function nachfolge(alle: R[], linie: string, at: number, lebend: Set<string>): R[] {
  const to = { slot: 2, openedAt: at };
  const markiert = alle.map((r) => r.lineageId === linie && r.supersededBy === null ? { ...r, supersededBy: to } : r);
  return kuerzeLinien([...markiert, { lineageId: linie, at, supersededBy: null, to }], lebend, JE_LINIE, MAX);
}
const id = (n: number) => n.toString(16).padStart(24, "0");
// wie im Live-Zustand am 02.12.: 200 Köpfe von 200 Linien, keiner abgelöst
const koepfe = (n: number): R[] => Array.from({ length: n }, (_, i) => ({ lineageId: id(i + 1), at: 1_000 + i, supersededBy: null, to: { slot: 3, openedAt: 1_000 + i } }));

describe("die globale Grenze der Linien-Records", () => {
  test("bei mehr Köpfen als der Grenze behält eine lebende Linie nach jeder weiteren Nachfolge ihre Vorgängerinnen bis zur Grenze je Linie", () => {
    const lead = id(0xabc);
    const lebend = new Set([lead]);
    let alle = [...koepfe(200), { lineageId: lead, at: 900, supersededBy: null, to: { slot: 2, openedAt: 900 } }];
    for (let k = 1; k <= 8; k++) {
      alle = nachfolge(alle, lead, 5_000 + k, lebend);
      const linie = alle.filter((r) => r.lineageId === lead);
      expect(linie.length).toBe(Math.min(k + 1, JE_LINIE));
      expect(linie.filter((r) => r.supersededBy !== null).length).toBe(Math.min(k, JE_LINIE - 1));
      expect(alle.length).toBeLessThanOrEqual(MAX);
    }
  });
  test("eine Linie ohne lebenden Halter fällt zuerst weg, die am längsten ruhende zuerst, und ganz", () => {
    const lead = id(0xabc), andere = id(0xdef);
    const lebend = new Set([lead, andere]);
    // die andere lebende Linie ist älter als jede tote: sie bleibt trotzdem
    let alle: R[] = [{ lineageId: andere, at: 10, supersededBy: null, to: { slot: 4, openedAt: 10 } }, ...koepfe(150),
      { lineageId: lead, at: 900, supersededBy: null, to: { slot: 2, openedAt: 900 } }];
    alle = nachfolge(alle, andere, 20, lebend);
    alle = nachfolge(alle, lead, 6_000, lebend);
    expect(alle.filter((r) => r.lineageId === andere).length).toBe(2);
    expect(alle.filter((r) => r.lineageId === lead).length).toBe(2);
    expect(alle.length).toBe(MAX);
    const tot = alle.filter((r) => !lebend.has(r.lineageId));
    // die jüngsten toten Linien bleiben, die ältesten fielen
    expect(tot.map((r) => r.at)).toEqual(Array.from({ length: 96 }, (_, i) => 1_000 + 54 + i));
    // eine tote Linie mit Geschichte fällt ganz, nicht nur ihr Kopf
    const totMitGeschichte = id(0x777);
    const mit: R[] = [{ lineageId: totMitGeschichte, at: 1, supersededBy: { slot: 5, openedAt: 2 }, to: { slot: 5, openedAt: 1 } },
      { lineageId: totMitGeschichte, at: 2, supersededBy: null, to: { slot: 5, openedAt: 2 } }, ...koepfe(99)];
    expect(kuerzeLinien(mit, new Set(), JE_LINIE, MAX).some((r) => r.lineageId === totMitGeschichte)).toBe(false);
  });
  test("unter der Grenze fällt nichts; je Linie fällt nur Abgelöstes über ihren fünf", () => {
    const alle = koepfe(40);
    expect(kuerzeLinien(alle, new Set(), JE_LINIE, MAX)).toEqual(alle);
    const linie = id(0x1);
    const sieben: R[] = Array.from({ length: 7 }, (_, i) => ({ lineageId: linie, at: i, supersededBy: i < 6 ? { slot: 1, openedAt: i + 1 } : null,
      to: { slot: 1, openedAt: i } }));
    expect(kuerzeLinien(sieben, new Set(), JE_LINIE, MAX).map((r) => r.at)).toEqual([2, 3, 4, 5, 6]);
  });
});
