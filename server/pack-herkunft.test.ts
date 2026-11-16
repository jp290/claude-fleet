// WER EINEN EIGENEN PACK ÜBERSCHREIBEN DARF (Stück 5, Punkt 8): die Regel rein, und der Verlauf, der quer überschriebenen Text erhält
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eigenePacksDir, liesEigenePacks, PACK_VERLAUF_ORDNER, schreibEigenenPack, type PackHerkunft } from "./eigene-packs";
import { liesAenderungen, textVon } from "./aenderungen";
import { darfUeberschreiben, herkunftDesSchreibenden, type SchreibendeLage } from "./pack-herkunft";
import { renderSeatStart, renderSkillFile, type SeatKnowledge } from "./sitz-wissen";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const frisch = (): string => { const d = mkdtempSync(join(tmpdir(), "pack-herkunft-")); dirs.push(d); return d; };
const lage = (extra: Partial<SchreibendeLage> = {}): SchreibendeLage => ({ slot: 5, linie: "a".repeat(24), agent: null, fremd: false, ...extra });
const alt = (h?: PackHerkunft, von = "Slot 3") => ({ id: "mein-pack", von, ...(h ? { herkunft: h } : {}) });

describe("eigen heißt gleiche Linie oder gleicher gespeicherter Agent", () => {
  test("die gleiche Linie ersetzt still, auch als Nachfolgerin in einem anderen Slot", () => {
    expect(darfUeberschreiben(alt({ linie: "a".repeat(24) }), lage({ slot: 9 }))).toEqual({ ok: true, quer: false });
  });
  test("der gleiche gespeicherte Agent in einer anderen Linie ersetzt, und es gilt als quer", () => {
    expect(darfUeberschreiben(alt({ linie: "b".repeat(24), agent: "mein-agent" }), lage({ agent: "mein-agent" }))).toEqual({ ok: true, quer: true });
  });
  test("ein Sitz der Person ersetzt den Pack eines anderen Sitzes der Person, quer, und den Pack von vor der Marke, den die Person als ihren hat", () => {
    expect(darfUeberschreiben(alt({ linie: "b".repeat(24) }), lage())).toEqual({ ok: true, quer: true });
    expect(darfUeberschreiben(alt(undefined), lage())).toEqual({ ok: true, quer: true });
  });
  test("ein neuer Pack gehört dem, der ihn schreibt", () => {
    expect(darfUeberschreiben(null, lage({ fremd: true }))).toEqual({ ok: true, quer: false });
  });
});

describe("ein Kindsitz und ein Sitz aus einer fremden Datei ersetzen nur ihre eigenen", () => {
  test("ein fremder Sitz ersetzt nicht den Pack der Person; die 409 nennt, an wen der Vorschlag geht", () => {
    const e = darfUeberschreiben(alt({ linie: "b".repeat(24) }), lage({ fremd: true }), (l) => l === "b".repeat(24) ? 2 : null);
    expect(e.ok).toBe(false);
    if (e.ok) return;
    expect(e.anSlot).toBe(2);
    expect(e.error).toContain("the session in slot 2");
    expect(e.error).toContain('"slot":2');
  });
  test("auch den Pack von vor der Marke ersetzt er nicht; „Slot N“ in seiner von-Zeile ist keine Identität und nennt keinen Empfänger (D6)", () => {
    const e = darfUeberschreiben(alt(undefined, "Slot 3"), lage({ fremd: true }));
    expect(e).toMatchObject({ ok: false, anSlot: null });
    if (!e.ok) expect(e.error).toContain("the seat that wrote it");
  });
  test("D6: ein Kind oder ein Fremder, der den Slot übernahm, den ein alter Pack ohne Marke nennt, ersetzt ihn nicht; ein Sitz der Person auf demselben Slot schon", () => {
    expect(darfUeberschreiben(alt(undefined, "Slot 5"), lage({ slot: 5, fremd: true }))).toMatchObject({ ok: false });
    expect(darfUeberschreiben(alt(undefined, "Slot 5"), lage({ slot: 5 }))).toEqual({ ok: true, quer: false });
  });
  test("ein Sitz der Person ersetzt nicht, was ein fremder Sitz schrieb", () => {
    expect(darfUeberschreiben(alt({ linie: "c".repeat(24), fremd: true }), lage())).toMatchObject({ ok: false });
  });
  test("der fremde Sitz ersetzt seinen eigenen Pack, in seiner Linie", () => {
    expect(darfUeberschreiben(alt({ linie: "a".repeat(24), fremd: true }), lage({ fremd: true }))).toEqual({ ok: true, quer: false });
  });
  test("die Herkunft eines Sitzes nennt Linie, Agent und, ob er fremd ist", () => {
    expect(herkunftDesSchreibenden(lage({ agent: "x", fremd: true }))).toEqual({ linie: "a".repeat(24), agent: "x", fremd: true });
    expect(herkunftDesSchreibenden(lage())).toEqual({ linie: "a".repeat(24) });
  });
});

describe("quer überschrieben: der alte Text bleibt, und der Pack nennt, wer ihn änderte", () => {
  test("der Verlauf trägt den alten Text, der Pack die Zeile geaendertVon; die Herkunft des neuen Schreibers steht an ihm", () => {
    const d = frisch();
    schreibEigenenPack(d, { id: "mein-pack", useWhen: "x", text: "# Mein Pack\n\nAlter Satz." }, "Slot 3", 100, { herkunft: { linie: "b".repeat(24) } });
    schreibEigenenPack(d, { id: "mein-pack", useWhen: "x", text: "# Mein Pack\n\nNeuer Satz." }, "Slot 5", 200, { herkunft: { linie: "a".repeat(24) }, quer: { slot: 5 } });
    const p = liesEigenePacks(d)[0]!;
    expect(p.text).toBe("# Mein Pack\n\nNeuer Satz.");
    expect(p.geaendertVon).toMatchObject({ slot: 5, am: 200 });
    expect(p.herkunft).toEqual({ linie: "a".repeat(24) });
    // der Text davor steht im einen Verlauf (server/aenderungen.ts), mit dem Schreiber
    const [neu] = liesAenderungen(d, [{ art: "pack", ding: "mein-pack" }]);
    expect(neu).toMatchObject({ at: 200, wer: { text: "Slot 5" } });
    expect(textVon(d, neu!.vorher)).toContain("Alter Satz.");
    expect(existsSync(join(eigenePacksDir(d), PACK_VERLAUF_ORDNER))).toBe(false);
  });
  test("schreibt die eigene Linie wieder, ohne quer, verschwindet die Zeile „changed by“; ihr alter Text bleibt im Verlauf wie jeder (Richtung Schritt 14)", () => {
    const d = frisch();
    schreibEigenenPack(d, { id: "p", useWhen: "x", text: "# P\n\nEins." }, "Slot 3", 100, { herkunft: { linie: "b".repeat(24) } });
    schreibEigenenPack(d, { id: "p", useWhen: "x", text: "# P\n\nZwei." }, "Slot 3", 150, { herkunft: { linie: "b".repeat(24) } });
    expect(liesEigenePacks(d)[0]?.geaendertVon).toBeUndefined();
    const [zwei, eins] = liesAenderungen(d, [{ art: "pack", ding: "p" }]);
    expect([eins?.vorher, zwei?.wer.text]).toEqual([null, "Slot 3"]);
    expect(textVon(d, zwei!.vorher)).toContain("Eins.");
  });
  test("ein Verlaufsordner im Ordner der Packs ist kein Pack", () => {
    const d = frisch();
    schreibEigenenPack(d, { id: "p", useWhen: "x", text: "# P\n\nEins." }, "Slot 3", 100);
    schreibEigenenPack(d, { id: "p", useWhen: "x", text: "# P\n\nZwei." }, "Slot 5", 200, { quer: { slot: 5 } });
    expect(liesEigenePacks(d).map((x) => x.id)).toEqual(["p"]);
  });
});

describe("D7: der lesende Agent erfährt in dem Text, den er bekommt, dass ein anderer Sitz den Pack änderte", () => {
  const pack = (weg: "start" | "skill") => ({ id: "mein-pack", useWhen: "Wenn es passt.", sources: [{ path: "/p/mein-pack.md", anchor: "# Mein Pack" }], text: "# Mein Pack\n\nNeuer Satz.",
    weg, privat: true as const, geaendertVon: "Slot 5 · 2026-11-05 14:02" });
  const wissen = (weg: "start" | "skill"): SeatKnowledge => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [pack(weg)] });
  test("im Start (wörtlich) und in der Skill-Datei steht „changed by“, ohne den Satz zu verändern", () => {
    expect(renderSeatStart(wissen("start"))).toContain("changed by Slot 5 · 2026-11-05 14:02");
    expect(renderSkillFile(pack("skill"), "c0ffee")).toContain("hanged by Slot 5 · 2026-11-05 14:02");
    expect(renderSeatStart(wissen("start"))).toContain("Neuer Satz.");
  });
  test("ein Pack, den keiner änderte, sagt es nicht", () => {
    const { geaendertVon: _g, ...ohne } = pack("start");
    expect(renderSeatStart({ ...wissen("start"), packs: [ohne] })).not.toContain("changed by");
  });
});
