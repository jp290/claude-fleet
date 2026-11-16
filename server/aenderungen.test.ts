// DER EINE VERLAUF (server/aenderungen.ts), ohne Server: frühere Fassungen eines Packs werden seine ersten Zeilen, ein Notizbuch, das Fleet zum ersten
// Mal sieht, bekommt Basis-Zeilen statt erfundener Schreiber, eine gelöschte Notiz ist eine Zeile und kommt zurück, und das Warum blockiert nie.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fruehereFassungenEinlesen, liesAenderungen, notizbuchAbgleich, notizZurueck, packAusText, textVon, whyDerTuer } from "./aenderungen";
import { schreibEigenenPack } from "./eigene-packs";

const root = mkdtempSync(join(tmpdir(), "fleet-aenderungen-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const frisch = (): string => { const d = join(root, `z${++n}`); mkdirSync(d); return d; };
const sitz = (slot: number, openedAt: number) => ({ text: `Slot ${slot}`, slot, openedAt });

describe("frühere Fassungen eines Packs", () => {
  test("werden seine ersten Zeilen, in ihrer Zeitfolge und vor jeder Zeile, die Fleet schrieb; ein zweites Einlesen fügt nichts hinzu", () => {
    const d = frisch(), quelle = join(d, "fassungen");
    mkdirSync(quelle);
    writeFileSync(join(quelle, "2026-10-29T232544-973888cc3a.md"), "# Mein Pack\n\nDie erste Fassung.\n");
    writeFileSync(join(quelle, "2026-11-01T110735-6cbb20d154.md"), "# Mein Pack\n\nDie zweite Fassung.\n");
    schreibEigenenPack(d, { id: "mein-pack", useWhen: "Wenn es passt.", text: "# Mein Pack\n\nHeute.", personal: true }, "Slot 6", Date.parse("2026-11-10T10:00:00Z"));
    const rows = fruehereFassungenEinlesen(d, "mein-pack", quelle, "Wenn es passt.", true);
    expect(rows).toHaveLength(2);
    expect(fruehereFassungenEinlesen(d, "mein-pack", quelle, "Wenn es passt.", true)).toHaveLength(0);
    const alle = liesAenderungen(d, [{ art: "pack", ding: "mein-pack" }]).reverse();
    expect(alle.map((r) => [r.basis === true, r.personal])).toEqual([[true, true], [true, true], [false, true]]);
    expect(packAusText(textVon(d, alle[0]!.nachher))?.text).toBe("# Mein Pack\n\nDie erste Fassung.");
    expect(alle[1]!.vorher).toBe(alle[0]!.nachher);
  });
});

describe("das Notizbuch", () => {
  test("beim ersten Blick sind die Notizen Basis; danach gehört eine Änderung dem Sitz, dessen Notizbuch es ist; eine gelöschte Notiz kommt zurück", () => {
    const d = frisch(), nb = join(d, "notizbuch");
    mkdirSync(nb);
    writeFileSync(join(nb, "alt.md"), "Stand vorher.\n");
    const erste = notizbuchAbgleich(d, nb, sitz(4, 100), 1000);
    expect(erste.map((r) => [r.basis, r.why])).toEqual([[true, "first seen by Fleet: earlier changes were not kept"]]);
    expect(notizbuchAbgleich(d, nb, sitz(4, 100), 1001)).toEqual([]);
    rmSync(join(nb, "alt.md"));
    const weg = notizbuchAbgleich(d, nb, sitz(4, 100), 1002);
    expect(weg.map((r) => [r.nachher, r.wer.text, r.why, r.personal])).toEqual([[null, "Slot 4", null, true]]);
    const zurueck = notizZurueck(d, nb, weg[0]!, sitz(4, 100), "doch gebraucht", 1003);
    if ("error" in zurueck) throw new Error(zurueck.error);
    expect([zurueck.restores, zurueck.why]).toEqual([weg[0]!.id, "doch gebraucht"]);
    expect(readFileSync(join(nb, "alt.md"), "utf8")).toBe("Stand vorher.\n");
    // ...und der nächste Abgleich sieht darin keine neue Änderung
    expect(notizbuchAbgleich(d, nb, sitz(4, 100), 1004)).toEqual([]);
    expect(existsSync(join(d, "aenderungen", "zeilen.jsonl"))).toBe(true);
  });
});

describe("das Warum", () => {
  test("fehlt es, ist es null; ein Satz wird getrimmt; mehrere Zeilen oder mehr als ein Satz weist die Tür ab", () => {
    expect(whyDerTuer(undefined)).toEqual({ ok: true, why: null });
    expect(whyDerTuer("  kürzer  ")).toEqual({ ok: true, why: "kürzer" });
    expect(whyDerTuer("eins\nzwei").ok).toBe(false);
    expect(whyDerTuer("x".repeat(301)).ok).toBe(false);
  });
});
