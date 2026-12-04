// Mangel 351 (Z 362): geparkte Owner-Sendungen überleben einen Fleet-Neustart, statt still im Speicher
// verloren zu gehen. Zwei getrennte `life()`-Läufe über dasselbe `fleet.json` spielen den echten
// Server-Neustart nach: Life 1 parkt die Sendung hinter einem Entwurf im Composer, Life 2 lädt sie
// aus `fleet.json`, liefert sie nach dem Leeren des Composers aus und räumt den Eintrag von der Platte.
import { afterAll, afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Fixture } from "./branches-testkit";
import { parkedSendsForDisk, restoreParkedSends, type PersistedParkedSend } from "./parked-sends";

const ROOT = join(import.meta.dir, "..");
const serverSrc = readFileSync(join(ROOT, "server.ts"), "utf8");
const sliceServer = (from: string, to: string): string => {
  const start = serverSrc.indexOf(from), end = serverSrc.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`Abschnitt fehlt in server.ts: ${from} -> ${to}`);
  return serverSrc.slice(start, end);
};
const compiledAutoPark = new Bun.Transpiler({ loader: "ts" }).transformSync([
  sliceServer("function advanceAuto(", "function inQuietHours("),
  sliceServer("let autoTickBusy = false;", "// tasks currently mid-spawn"),
  sliceServer("const PARKED_SEND_MAX_PER_SLOT", "// --- THE OWNER HINT FOR A HELD COMPOSER"),
].join("\n"));

class AutoSendRefused extends Error {}
class AutoSendComposerOccupied extends AutoSendRefused {
  constructor(readonly chars: number) { super(`composer occupied (${chars} chars) — nothing typed`); }
}
class AutoSendNotAccepted extends Error { readonly acceptance = "not-observed" as const; }
class AutoDeliveryCancelled extends Error {}

function autoParkWelt() {
  const now = Date.now();
  const slot = { id: 4, cwd: "/fixture/auto", openedAt: 100, sessionId: "sess-a",
    lastOutput: now - 10_000, label: "auto", history: [] as unknown[], selfToken: "tok-a", harness: null };
  const auto = { id: "a1", slot: 4, slotOpenedAt: 100, text: "einmaliger Wecker",
    everySec: null as number | null, idleSec: 0, runsLeft: 1, perpetual: false,
    enabled: true, nextAt: now - 1_000, lastRun: null as number | null, lastResult: null as string | null };
  const autos = [auto];
  const typed: string[] = [];
  let nextErr: Error | null = null;
  const deps = {
    autosOn: true, autos, slots: [slot],
    slotFrom: (id: number) => (id === slot.id ? slot : null),
    tickModelScan: async () => {},
    canDeliver: async () => ({ ok: true as const }),
    harnessOf: () => ({ id: "default" }),
    AUTO_GRACE_MS: 600_000, MAX_HISTORY: 100,
    sendText: async (s: typeof slot, text: string, _submit: boolean, opts: { beforeSend?: (cur: typeof slot) => Promise<void> }) => {
      await opts.beforeSend?.(s);
      if (nextErr) { const e = nextErr; nextErr = null; throw e; }
      typed.push(text);
      return { acceptance: "observed" as const };
    },
    SendRefused: AutoSendRefused, SendComposerOccupied: AutoSendComposerOccupied,
    SendNotAccepted: AutoSendNotAccepted, DeliveryCancelled: AutoDeliveryCancelled,
    slotStreamOccupant: (s: typeof slot) => (s.cwd ? { slot: s.id, openedAt: s.openedAt, selfToken: s.selfToken } : null),
    sameSlotStreamOccupant: (s: typeof slot, o: { slot: number; openedAt: number; selfToken: string }) =>
      !!s.cwd && s.id === o.slot && s.openedAt === o.openedAt && s.selfToken === o.selfToken,
    holdBackoffMs: () => 1_000,
    randomBytes: (n: number) => Buffer.alloc(n, 3),
    audit: () => {}, logError: () => {}, logPrompt: () => {}, ownerKopfNachTippen: () => {}, saveHistory: () => {},
    saveState: () => {}, saveStateNow: async () => {},
  };
  const api = new Function("deps", `with (deps) { ${compiledAutoPark}\nreturn { tickAutos, tickParkedSends, parkedSends }; }`)(deps) as {
    tickAutos: () => Promise<void>;
    tickParkedSends: () => Promise<void>;
    parkedSends: { fleet?: { key: string } }[];
  };
  return {
    auto, autos, typed, api,
    failNext: (e: Error) => { nextErr = e; },
    tickAutos: async () => { await api.tickAutos(); await Bun.sleep(5); },
    tickParked: async () => { await api.tickParkedSends(); await Bun.sleep(5); },
  };
}
afterEach(() => setSystemTime());

const kit = branchTestkit();
afterAll(kit.cleanup);

const FRAMES = join(kit.TMP, "frames");
mkdirSync(FRAMES, { recursive: true });
symlinkSync(process.execPath, join(kit.BIN, "claude-agent"));
writeFileSync(join(kit.TMP, "ersatz.js"), `const fs = require("node:fs"), path = require("node:path");
const f = path.join(${JSON.stringify(FRAMES)}, process.cwd().split("/").slice(-3).join("_"));
let last = null;
setInterval(() => { let c = ""; try { c = fs.readFileSync(f, "utf8").trimEnd(); } catch {}
  if (c !== last) { last = c; process.stdout.write("\\x1b[H\\x1b[2J" + c + "\\n"); } }, 200);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", (d) => fs.appendFileSync(f + ".getippt", d));
`);
writeFileSync(join(kit.BIN, "claude"), `#!/bin/sh\nexec "${join(kit.BIN, "claude-agent")}" "${join(kit.TMP, "ersatz.js")}"\n`, { mode: 0o755 });

const ENTWURF = "❯ ein Entwurf des Owners\n";
const LEER = "⏺ bereit\n";
const SLOT = 2;
const zeige = (datei: string, text: string) => ({ datei, text, ms: 1500 });
const frameOf = (f: Fixture, slot: number): string => {
  const s = (persisted(f).slots as Record<string, { cwd?: string }> | undefined)?.[String(slot)];
  if (!s?.cwd) throw new Error(`Slot ${slot} ist in fleet.json nicht besetzt`);
  return join(FRAMES, s.cwd.split("/").slice(-3).join("_"));
};

describe("Geparkte Sendungen überleben einen Fleet-Neustart (Mangel 351)", () => {
  test("Owner-Send mit whenFree wird über einen Server-Neustart gehalten und nach dem Leeren des Composers getippt", async () => {
    const f = kit.fixture();
    const dir = join(f.repo, "sitz");
    mkdirSync(dir);
    const [opened] = await kit.life(f, [post(`/api/slots/${SLOT}/open`, { cwd: dir, label: "Parkplatz" })]);
    expect(opened?.status).toBe(200);
    const frame = frameOf(f, SLOT);
    const getippt = `${frame}.getippt`;

    // Life 1: Composer trägt einen Entwurf -> POST /send mit whenFree parkt mit 202.
    const [, parked] = await kit.life(f, [
      zeige(frame, ENTWURF),
      post("/send", { slot: SLOT, text: "Nach dem Neustart ankommen", submit: true, whenFree: true }),
    ], { FLEET_AUTOS_TICK_MS: "250" });
    expect(parked?.status).toBe(202);
    const receipt = parked?.body.receipt as { sendId?: string; delivery?: string } | undefined;
    expect(receipt?.delivery).toBe("parked");
    const sendId = receipt?.sendId;
    if (typeof sendId !== "string" || !sendId) throw new Error(`sendId fehlt: ${JSON.stringify(parked?.body)}`);
    expect((persisted(f) as { parkedSends?: { sendId: string }[] }).parkedSends?.map((p) => p.sendId)).toEqual([sendId]);

    // Life 2 (echter Server-Neustart, neues Prozess-Gedächtnis aus fleet.json):
    // Quittung steht noch als parked; nach dem Leeren des Composers tippt tickParkedSends den Text.
    const r2 = await kit.life(f, [
      get(`/send/${sendId}`),                                                                      // 0: nach Neustart noch geparkt
      zeige(frame, LEER),                                                                          // 1: Entwurf geleert
      { geparkt: true },                                                                           // 2: tickParkedSends läuft
      { until: getippt, enthaelt: "Nach dem Neustart ankommen", ms: 8000 },                        // 3: Text landet in der Pane
      get(`/send/${sendId}`),                                                                      // 4: Quittung steht als delivered
    ], { FLEET_AUTOS_TICK_MS: "250", FLEET_ACCEPT_WAIT_MS: "200" });
    expect([r2[0]?.status, r2[3]?.status, r2[4]?.status]).toEqual([200, 200, 200]);
    expect((r2[0]?.body.receipt as { delivery?: string } | undefined)?.delivery).toBe("parked");
    expect((r2[4]?.body.receipt as { delivery?: string } | undefined)?.delivery).toBe("delivered");
    expect(readFileSync(getippt, "utf8")).toContain("Nach dem Neustart ankommen");
    // nach Zustellung liegt kein geparkter Eintrag mehr in fleet.json
    expect((persisted(f) as { parkedSends?: unknown[] }).parkedSends).toBeUndefined();
  }, LIFE_DEADLINE_MS * 4);

  test("Serialisierung und Wiederherstellung: nur Owner-Einträge auf Platte, kaputte Zeilen werden ohne Wurf verworfen", () => {
    const base: PersistedParkedSend = {
      sendId: "s1",
      occupant: { slot: 2, openedAt: 1000, selfToken: "tok" },
      receiver: { slot: 2, openedAt: 1000, sessionId: "sess-1" },
      text: "Hallo",
      submit: true,
      parkedAt: 1000,
      deadlineAt: 2000,
      holds: 1,
      nextProbeAt: 1500,
      draftChars: 12,
    };
    const disk = parkedSendsForDisk([base, { ...base, sendId: "fleet-1", fleet: { key: "postfach:2" } }]);
    expect(disk).toEqual([base]);
    const restored = restoreParkedSends([
      base,
      { ...base }, // doppelte sendId -> ignoriert
      { ...base, sendId: "s2" },
      { ...base, sendId: "s3" }, // über maxPerSlot=2 -> ignoriert
      { sendId: "kaputt", occupant: { slot: 0 } },
      null,
    ], 2);
    expect(restored.map((p) => p.sendId)).toEqual(["s1", "s2"]);
  });

  test("der Absender eines Sitzes übersteht die Platte; ein unlesbarer fällt allein weg, der Eintrag bleibt", () => {
    const base: PersistedParkedSend = {
      sendId: "v1", occupant: { slot: 2, openedAt: 1000, selfToken: "tok" }, receiver: { slot: 2, openedAt: 1000, sessionId: "sess-1" },
      text: "Hallo", submit: true, parkedAt: 1000, deadlineAt: 2000, holds: 1, nextProbeAt: 1500, draftChars: 12,
    };
    const mit = { ...base, von: { slot: 5, openedAt: 900 } };
    expect(restoreParkedSends(JSON.parse(JSON.stringify(parkedSendsForDisk([mit]))), 2)).toEqual([mit]);
    expect(parkedSendsForDisk([base])[0]).not.toHaveProperty("von");
    expect(restoreParkedSends([{ ...base, von: { slot: "5", openedAt: 900 } }], 2)).toEqual([base]);
  });

  test("geparkter One-Shot nach SendNotAccepted (uncertain): wird verbraucht und nie ein zweites Mal getippt", async () => {
    const w = autoParkWelt();
    // 1. Entwurf im Composer -> One-Shot parkt
    w.failNext(new AutoSendComposerOccupied(15));
    await w.tickAutos();
    expect(w.api.parkedSends).toHaveLength(1);
    expect(w.auto.enabled).toBe(true);

    // 2. Entwurf geleert, geparkter Paste wirft SendNotAccepted (möglicherweise schon getippt -> uncertain)
    setSystemTime(new Date(Date.now() + 2_000));
    w.failNext(new AutoSendNotAccepted("prompt not accepted"));
    await w.tickParked();
    expect(w.api.parkedSends).toHaveLength(0);
    expect(w.auto.enabled).toBe(false);
    expect(w.auto.runsLeft).toBe(0);
    expect(w.auto.lastResult).toContain("uncertain");

    // 3. Nächster tickAutos darf denselben One-Shot nicht ein zweites Mal tippen
    await w.tickAutos();
    expect(w.typed).toHaveLength(0);
  });

  test("geparkter One-Shot, den der Owner abschaltet, wird nicht mehr getippt", async () => {
    const w = autoParkWelt();
    w.failNext(new AutoSendComposerOccupied(10));
    await w.tickAutos();
    expect(w.api.parkedSends).toHaveLength(1);

    // Owner schaltet den Wecker ab, während er geparkt wartet
    w.auto.enabled = false;
    setSystemTime(new Date(Date.now() + 2_000));
    await w.tickParked();
    expect(w.api.parkedSends).toHaveLength(0);
    expect(w.typed).toHaveLength(0);
  });

  test("geparkter One-Shot nach 2-h-TTL: endet einmalig sichtbar als verworfen und parkt nicht endlos neu", async () => {
    const w = autoParkWelt();
    w.failNext(new AutoSendComposerOccupied(20));
    await w.tickAutos();
    expect(w.api.parkedSends).toHaveLength(1);

    // 2 h TTL verstreicht, während der Entwurf steht -> dropped verbraucht den One-Shot
    setSystemTime(new Date(Date.now() + 2 * 60 * 60_000 + 1_000));
    await w.tickParked();
    expect(w.api.parkedSends).toHaveLength(0);
    expect(w.auto.enabled).toBe(false);
    expect(w.auto.runsLeft).toBe(0);
    expect(w.auto.lastResult).toContain("expired");

    // Nächster tickAutos zündet und parkt ihn nicht erneut
    w.failNext(new AutoSendComposerOccupied(20));
    await w.tickAutos();
    expect(w.api.parkedSends).toHaveLength(0);
    expect(w.typed).toHaveLength(0);
  });
});
