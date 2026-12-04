// Strang AG: was ein frischer Start eines Sitzes kostet, ist sein Kontext am Ende seines ersten Zugs (server/start-zug.ts).
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { START_ZUG_LEER, startZugTokens, startZugWeiter } from "./start-zug";

const prompt = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: text } });
const ergebnis = () => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "ok" }] } });
const meta = () => JSON.stringify({ type: "user", isMeta: true, message: { role: "user", content: "<local-command-caveat>" } });
const antwort = (k: number, sidechain = false) => JSON.stringify({ type: "assistant", ...(sidechain ? { isSidechain: true } : {}),
  message: { usage: { input_tokens: 3, cache_creation_input_tokens: 1_000, cache_read_input_tokens: k * 1000 - 1_003, output_tokens: 500 } } });
const zeilen = (...z: string[]) => z.map((x) => `${x}\n`).join("");

describe("der Start eines Sitzes: sein Kontext am Ende des ersten Zugs", () => {
  test("bis zum zweiten echten Prompt zählt die jüngste Antwort; Werkzeugergebnisse, Meta-Zeilen und Helfer beenden den Zug nicht", () => {
    const t = zeilen(meta(), prompt("[fleet-delivery · succession brief] …"), antwort(62), ergebnis(), antwort(80, true), antwort(91), ergebnis(), antwort(100),
      prompt("nächster Auftrag"), antwort(140));
    const s = startZugWeiter(START_ZUG_LEER, t, Buffer.byteLength(t));
    expect(s.fertig).toBe(true);
    expect(s.tokens).toBe(100_000);
  });
  test("eine Antwort ohne Nutzung (die synthetische bei einem API-Fehler) überschreibt den Start nicht", () => {
    const leer = JSON.stringify({ type: "assistant", message: { model: "<synthetic>", usage: { input_tokens: 0, cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0, output_tokens: 0 } } });
    const t = zeilen(prompt("start"), antwort(100), leer, prompt("weiter"));
    expect(startZugWeiter(START_ZUG_LEER, t, Buffer.byteLength(t)).tokens).toBe(100_000);
  });
  test("im ersten Zug ist der Start der jüngste Stand; eine angefangene Zeile liest das nächste Stück", () => {
    const a = zeilen(prompt("start"), antwort(60)) + antwort(70).slice(0, 20);
    const s1 = startZugWeiter(START_ZUG_LEER, a, Buffer.byteLength(a));
    expect([s1.fertig, s1.tokens]).toEqual([false, 60_000]);
    const b = `${antwort(70).slice(20)}\n`;
    expect(startZugWeiter(s1, b, Buffer.byteLength(b)).tokens).toBe(70_000);
  });
  test("aus der Datei: stückweise, nach dem ersten Zug fest", () => {
    const dir = mkdtempSync(join(tmpdir(), "start-zug-"));
    try {
      const f = join(dir, "s.jsonl");
      writeFileSync(f, zeilen(prompt("start"), antwort(60)));
      expect(startZugTokens(f)).toBe(60_000);
      appendFileSync(f, zeilen(antwort(95), prompt("weiter"), antwort(300)));
      expect(startZugTokens(f)).toBe(95_000);
      appendFileSync(f, zeilen(antwort(400)));
      expect(startZugTokens(f)).toBe(95_000);
      expect(startZugTokens(join(dir, "fehlt.jsonl"))).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
