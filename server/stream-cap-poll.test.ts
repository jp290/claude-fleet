// DER SITZ-STROM UNDAUERHAFTER ABGABE (Prüfung 1, D1): die Kappe darf dem Board nie schlechter
// gehen als gar keine — ein laufender Sitz mit stetiger Ausgabe behält eine lebende, ganze Sicht.
// Der erste Deckel-Schnitt (stream-cap.test.ts) rief pruneStreamFile EINMAL; dieser Test hebt den
// echten poll()-Takt aus server.ts (nach der Konvention der Text-Proben: afterSeed, broadcast und
// poll als Text, alles andere Attrappe) und treibt ihn über viele Ticks mit anhaltender Ausgabe
// über die Kappe. Behauptet wird der Vertrag aus der Prüfung:
//   · kein wiederholter Schnitt (Niedrigwasser: die Kappe schneidet auf 75 %, nicht auf sich selbst),
//   · kein 1-Byte-Rahmen und kein CLEAR-Sturm (die Leser-Offsets folgen dem Schnitt),
//   · die Rahmen zusammen ergeben EXAKT die geschriebenen Bytes — nichts übersprungen, nichts
//     doppelt, und das Scrollback der Clients bleibt unberührt (kein CLEAR, kein Replay).
// Ein Ausstoß ÜBER dem Niedrigwasser in einem einzigen Tick darf sich doppeln (wie beim Seed:
// höchstens eine doppelte Zeile, nie eine fehlende) — der Antrieb hier hält sich daran.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneStreamFile, streamLowWater, streamMax } from "./stream-cap";

const ROOT = join(import.meta.dir, "..");
const source = readFileSync(join(ROOT, "server.ts"), "utf8");
const section = (from: string, to: string): string => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Strom-Takt fehlt in server.ts: ${from} -> ${to}`);
  return source.slice(start, end);
};
// die drei echten Funktionen, in der Reihenfolge des Quelltexts — Typen trägt der Transpiler weg,
// freie Namen kommen als Fabrik-Parameter herein (die Attrappen der Probe).
const compiled = new Bun.Transpiler({ loader: "ts" }).transformSync([
  section("function afterSeed(ws: ServerWebSocket", "// A reseed's capture and the stream position"),
  section("function broadcast(s: Slot, from: number", "const pollingSlots"),
  section("async function poll(): Promise<void>", "async function listDirs"),
].join("\n"));

const depsFor = (dir: string, streamFile: string, ws: { data: { ready: boolean; seedUntil: number; queue: { from: number; chunk: Uint8Array }[] }; sent: Uint8Array[]; send(c: Uint8Array): void }, tmuxLog: string[]) => {
  const CLEAR = new TextEncoder().encode("CLEAR-MARKER");
  const occupant = { slot: 1, openedAt: 1 };
  const slot = { id: 1, offset: 0, titleCarry: "text" as string, quietUntil: 0, lastOutput: 0,
    clients: new Set([ws]) };
  const deps = {
    slots: [slot],
    pollingSlots: new Set<number>(),
    slotStreamOccupant: () => occupant,
    sameSlotStreamOccupant: () => true,
    occupantStreamPath: () => streamFile,
    existingTmuxTarget: async () => ({ paneId: "p1" }),
    sess: () => "s1",
    slotTeardownInflight: new Set<number>(),
    tmux: (...args: string[]): Promise<{ out: string }> => { tmuxLog.push(args.join(" ")); return Promise.resolve({ out: "" }); },
    pruneStreamFile,
    streamLowWater,
    streamMax,
    STREAM_DIR: dir,
    logError: () => {},
    scanTitleOnly: (_bytes: Uint8Array, carry: string) => ({ carry, titleOnly: false }),
    CLEAR,
    stat,
  };
  const factory = new Function(...Object.keys(deps), `${compiled}\nreturn { poll, broadcast, afterSeed };`);
  return { ...(factory(...Object.values(deps)) as { poll: () => Promise<void> }), slot, CLEAR };
};

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const withCap = async (value: string, fn: () => Promise<void>): Promise<void> => {
  const old = process.env.FLEET_STREAM_MAX_BYTES;
  process.env.FLEET_STREAM_MAX_BYTES = value;
  try { await fn(); } finally {
    if (old === undefined) delete process.env.FLEET_STREAM_MAX_BYTES; else process.env.FLEET_STREAM_MAX_BYTES = old;
  }
};

// deterministische Zeilen variabler Länge (10–130 B, je mit \n) — gleichförmige Zeilen zeigen nur
// das eine Symptom (stilles Überspringen), variable auch den CLEAR-Sturm der Prüfung.
const drive = (ticks: number): string[] => {
  let seed = 42;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const chunks: string[] = [];
  for (let t = 0; t < ticks; t++) {
    let s = "";
    const lines = 1 + Math.floor(rnd() * 3);
    for (let l = 0; l < lines; l++) {
      const len = 10 + Math.floor(rnd() * 121) - 1; // ohne das \n
      s += `t${t}l${l} ${"x".repeat(Math.max(4, len - `t${t}l${l} `.length))}\n`;
    }
    chunks.push(s);
  }
  return chunks;
};

describe("stream-cap am poll-Takt: stetige Ausgabe über die Kappe", () => {
  test("viele Ticks über der Kappe: kein Schnitt-Sturm, kein CLEAR, Bytes genau einmal", async () => {
    await withCap("3000", async () => {
      const dir = mkdtempSync(join(tmpdir(), "stream-cap-poll-"));
      dirs.push(dir);
      const streamFile = join(dir, "s1-1-abcdef.raw");
      const tmuxLog: string[] = [];
      const ws = { data: { ready: true, seedUntil: 0, queue: [] as { from: number; chunk: Uint8Array }[] },
        sent: [] as Uint8Array[], send(c: Uint8Array) { this.sent.push(c); } };
      const d = depsFor(dir, streamFile, ws, tmuxLog);
      const chunks = drive(200);
      let full = "";
      for (const c of chunks) {
        appendFileSync(streamFile, c); // das Rohr: cat >> ...
        full += c;
        await d.poll();
      }
      const frames = ws.sent.filter((f) => f !== d.CLEAR);
      const clears = ws.sent.length - frames.length;
      const text = frames.map((f) => Buffer.from(f).toString("utf8")).join("");
      // 1) kein CLEAR-Sturm: der Sitz läuft, kein Neustart — die Sicht bleibt stehen
      expect(clears).toBe(0);
      // 2) kein 1-Byte-Rahmen: jede Zeile kommt ganz an (kürzeste Zeile sind 10 B)
      for (const f of frames) expect(f.length).toBeGreaterThanOrEqual(8);
      // 3) nichts übersprungen, nichts doppelt: die Rahmen ergeben byte-genau die Ausgabe
      expect(text).toBe(full);
      // 4) kein Schnitt-Sturm: Niedrigwasser — nach einem Schnitt wächst die Datei erst wieder
      //    über die Kappe (25 % von 3000 = 750 B ≈ 11 Ticks), bevor der nächste fällt
      const reap = join(dir, "reap.jsonl");
      const rows = existsSync(reap) ? readFileSync(reap, "utf8").trim().split("\n").length : 0;
      expect(rows).toBeGreaterThan(0); // die Kappe hat überhaupt gegriffen
      expect(rows).toBeLessThanOrEqual(45);
      // 5) die Offsets folgen dem Schnitt bis zum Schluss: die letzten Zeilen kommen genau an
      ws.sent.length = 0;
      const tail = "ENDE-1 xxxx\nENDE-2 xxxx\nENDE-3 xxxx\n";
      appendFileSync(streamFile, tail);
      await d.poll();
      expect(Buffer.from(ws.sent[ws.sent.length - 1]).toString("utf8")).toBe(tail);
    });
  });

  test("der Schnitt verschiebt den Seed-Horizont mit: der Sitz behält genau den Stoff, den der Seed nicht deckt", async () => {
    await withCap("3000", async () => {
      const dir = mkdtempSync(join(tmpdir(), "stream-cap-seed-"));
      dirs.push(dir);
      const streamFile = join(dir, "s1-1-abcdef.raw");
      const tmuxLog: string[] = [];
      const line = (n: number): string => `zeile ${String(n).padStart(3, "0")} ${"y".repeat(49)}\n`; // 60 B
      const ws = { data: { ready: true, seedUntil: 0, queue: [] as { from: number; chunk: Uint8Array }[] },
        sent: [] as Uint8Array[], send(c: Uint8Array) { this.sent.push(c); } };
      const d = depsFor(dir, streamFile, ws, tmuxLog);
      const alt = Array.from({ length: 50 }, (_, i) => line(i + 1)).join(""); // 3000 B
      writeFileSync(streamFile, alt);
      // der Zustand nach einer Öffnung mitten im Takt: der Capture-Seed deckt alle 3000 B
      // (seedUntil in ALT-Koordinaten), aber poll() hat nur bis 2400 gelesen — Zeilen 41–50
      // liegen im Seed UND noch im Lesefenster. Genau diese Naht muss der Schnitt überleben.
      d.slot.offset = 2400;
      ws.data.seedUntil = 3000;
      const neu = Array.from({ length: 10 }, (_, i) => line(i + 51)).join("");
      appendFileSync(streamFile, neu); // 3600 B, über der Kappe
      await d.poll();
      const reap = join(dir, "reap.jsonl");
      expect(existsSync(reap)).toBe(true);
      const removed = (JSON.parse(readFileSync(reap, "utf8").trim().split("\n")[0]) as { bytes: number }).bytes;
      expect(removed).toBeGreaterThan(0);
      // genau ein Datenrahmen, kein CLEAR — und sein Stoff ist EXAKT das, was der Seed nicht
      // deckte (Zeilen 51–60): nichts aus dem Schnitt doppelt, nichts vom Fenster vergessen
      expect(ws.sent.length).toBe(1);
      expect(ws.sent[0] !== d.CLEAR).toBe(true);
      expect(Buffer.from(ws.sent[0]).toString("utf8")).toBe(neu);
    });
  });
});
