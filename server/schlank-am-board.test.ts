// EIN SCHLANKER START AM BOARD (server/schlank-am-board.ts): das Startfenster schickt `schlank: true`, und die Tür startet ohne die Werkzeuge, die kein
// Sitz benutzt, und ohne die Fach-Packs des Orts; Subagenten, Plugins und MCP-Server bleiben, und ohne das Feld startet sie wie bisher. Ein echter Server, ein Ersatz-`claude`, das seine Argumente aufschreibt;
// gelesen wird die Zeile, die tmux wirklich ausgeführt hat, der gespeicherte Slot und der Hash, den die Vorschau zeigt und die Tür gegenprüft.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, persisted } from "./branches-testkit";
import { CLAUDE_CODE_MESSUNG, CLAUDE_CODE_MESSUNG_SCHLANK } from "../session-blocks";
import { packDateien, packSkills, type Fassung } from "../src/start-brief";
import type { BibliothekWahl, PackWeg } from "./sitz-wissen";
import { schlankDerTuer, schlankeBibliothek, schlankeTools } from "./schlank-am-board";

const BAU = (JSON.parse(readFileSync(join(import.meta.dir, "../.fleet/sitz-werkzeuge.json"), "utf8")) as { bau: string[] }).bau;

describe("die Wahl, rein", () => {
  test("nur true schaltet ihn an; fehlt das Feld, gilt der volle Start", () => {
    expect([schlankDerTuer(undefined), schlankDerTuer(null), schlankDerTuer(false), schlankDerTuer(true)])
      .toEqual([{ ok: true, an: false }, { ok: true, an: false }, { ok: true, an: false }, { ok: true, an: true }]);
    expect(schlankDerTuer("ja").ok).toBe(false);
  });
  test("schlank: die Werkzeuge der bauenden Sitze, wo der Body keine nennt", () => {
    expect([schlankeTools(true, undefined, ["Bash"]), schlankeTools(true, ["Read"], ["Bash"]), schlankeTools(true, [], ["Bash"]), schlankeTools(false, undefined, ["Bash"])])
      .toEqual([["Bash"], ["Read"], [], undefined]);
  });
  test("schlank: wo der Ort die Bibliothek gäbe und der Body keine nennt, nur der Platz der Person, im Wortlaut", () => {
    const ohne: { ok: true; wahl: BibliothekWahl | null; genannt: Record<string, PackWeg> } = { ok: true, wahl: null, genannt: {} };
    expect(schlankeBibliothek(true, undefined, ohne, true)).toEqual({ ok: true, wahl: ["working-with-the-owner"], genannt: { "working-with-the-owner": "start" } });
    // ein eigenes Setup gibt keine, und was der Body nennt, gilt
    expect(schlankeBibliothek(true, undefined, ohne, false)).toBe(ohne);
    const liste = { ok: true as const, wahl: ["who-it-is-for"], genannt: {} };
    expect(schlankeBibliothek(true, ["who-it-is-for"], liste, true)).toBe(liste);
    expect(schlankeBibliothek(false, undefined, ohne, true)).toBe(ohne);
  });
});

for (const n of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC)/.test(n)) delete process.env[n];
const k = branchTestkit();
afterAll(() => k.cleanup());
const REC = join(k.TMP, "rec");
mkdirSync(REC);
writeFileSync(join(k.BIN, "claude"), `#!/bin/sh\nd=${REC}/$$; mkdir -p $d; : > $d/args; for a in "$@"; do printf '%s\\0' "$a" >> $d/args; done; pwd > $d/cwd\nexec sleep 600\n`, { mode: 0o755 });
// die Einstellungen der Person, wie Fleet sie unter diesem Kit liest (claudeConfigDir): ein Plugin an, eins aus
writeFileSync(join(k.TMP, "settings.json"), JSON.stringify({ enabledPlugins: { "an@markt": true, "aus@markt": false } }));

let f = k.fixture();
let server: Awaited<ReturnType<typeof k.serve>> | null = null;
let platz = 0;
beforeEach(async () => { await server?.stop(); f = k.fixture(); server = await k.serve(f); platz = 0; });
afterAll(() => server?.stop());
const call: Awaited<ReturnType<typeof k.serve>>["call"] = (path, init) => server!.call(path, init);
const ordner = (n: string): string => { const d = join(f.repo, n); mkdirSync(d, { recursive: true }); return d; };
const zeile = async (cwd: string): Promise<string[]> => {
  for (let i = 0; i < 100; i++) {
    for (const p of readdirSync(REC)) {
      const d = join(REC, p);
      if (existsSync(join(d, "cwd")) && readFileSync(join(d, "cwd"), "utf8").trim() === cwd) return readFileSync(join(d, "args"), "utf8").split("\0").slice(0, -1);
    }
    await Bun.sleep(100);
  }
  throw new Error(`kein Start in ${cwd}`);
};
const wert = (args: string[], flag: string): string | null => { const at = args.indexOf(flag); return at >= 0 ? args[at + 1]! : null; };
const settings = (args: string[]): Record<string, unknown> => JSON.parse(wert(args, "--settings") ?? "{}");
const slotVon = (slot: number): Record<string, unknown> => (persisted(f).slots as Record<string, Record<string, unknown>>)[String(slot)]!;
const vorschau = async (cwd: string, q = ""): Promise<string> => {
  const v = await call(`/api/founding-plan?repo=${encodeURIComponent(cwd)}&role=nur-ordner&anlass=neu${q}`);
  expect([v.status, v.body.error]).toEqual([200, undefined]);
  return String(v.body.fassungsHash);
};
const oeffne = async (cwd: string, body: Record<string, unknown>): Promise<{ slot: number; args: string[]; status: number; body: Record<string, unknown> }> => {
  const slot = ++platz;
  const a = await call(`/api/slots/${slot}/open`, { body: { cwd, ...body } });
  return { slot, status: a.status, body: a.body, args: a.status === 200 ? await zeile(cwd) : [] };
};

describe("die Zahl im Kopf des Startfensters", () => {
  // die Person urteilt über den Start nach dieser Zahl: sie zählt den schlanken nach seiner eigenen Messung, nicht nach der des vollen
  test("ein schlanker Start zählt Claude Codes Teil nach seiner eigenen Messung, der volle nach der von bisher", async () => {
    const cwd = ordner("zahl");
    const lies = async (q: string) => (await call(`/api/founding-plan?repo=${encodeURIComponent(cwd)}&role=nur-ordner&anlass=neu${q}`)).body as
      { claudeCode: { messung: { tokens: number; gilt: boolean; quelle: string } }; startSumme: { tokens: number; claudeCodeTokens: number } };
    const [voll, schlank] = [await lies(""), await lies("&schlank=true")];
    expect([voll.claudeCode.messung.tokens, voll.claudeCode.messung.gilt]).toEqual([CLAUDE_CODE_MESSUNG.generic.tokens, true]);
    expect([schlank.claudeCode.messung.tokens, schlank.claudeCode.messung.gilt, schlank.startSumme.claudeCodeTokens])
      .toEqual([CLAUDE_CODE_MESSUNG_SCHLANK.tokens, true, CLAUDE_CODE_MESSUNG_SCHLANK.tokens]);
    // ohne gemessene Quelle ist der Unterschied der Zahlen der der beiden Messungen und dessen, was der Schnitt Fleet nimmt
    expect(voll.startSumme.tokens - schlank.startSumme.tokens).toBeGreaterThanOrEqual(CLAUDE_CODE_MESSUNG.generic.tokens - CLAUDE_CODE_MESSUNG_SCHLANK.tokens);
  }, 30_000);
});

describe("die Ordner-Tür der Person", () => {
  test("schlank: die Werkzeugliste; Plugins, MCP-Server, Bibliothek und Subagenten wie bisher; der Hash der Vorschau ist der des Starts", async () => {
    const cwd = ordner("schlank");
    const hash = await vorschau(cwd, "&schlank=true");
    // der Hash ohne das Feld ist ein anderer, und die Tür nimmt den schlanken nicht für einen Start ohne
    expect(await vorschau(cwd)).not.toBe(hash);
    expect((await call(`/api/slots/${platz + 1}/open`, { body: { cwd, fassung: hash } })).status).toBe(409);
    const s = await oeffne(cwd, { schlank: true, fassung: hash });
    expect([s.status, s.body.error]).toEqual([200, undefined]);
    expect(wert(s.args, "--tools")).toBe(BAU.join(","));
    expect(s.args).not.toContain("--strict-mcp-config");
    expect(settings(s.args).enabledPlugins).toBeUndefined();
    const vCwd = ordner("voll");
    const v = await oeffne(vCwd, { fassung: await vorschau(vCwd) });
    expect([v.status, v.body.error]).toEqual([200, undefined]);
    expect(v.args).not.toContain("--tools");
    // außer den Werkzeugen startet er wie einer ohne das Feld: dieselbe Bibliothek, dieselben Subagenten
    const [slot, voll] = [slotVon(s.slot), slotVon(v.slot)];
    expect([slot.bibliothek ?? null, slot.selbst ?? null]).toEqual([voll.bibliothek ?? null, voll.selbst ?? null]);
    // the running seat shows the same start as the preview did
    const fa = await call(`/api/slots/${s.slot}/fassung?anlass=laufend`);
    expect((fa.body as { hash?: string }).hash).toBe(hash);
  }, 30_000);
  test("was die Wahl nennt, gilt neben schlank: eine eigene Werkzeugliste, eine eigene Bibliothek", async () => {
    const s = await oeffne(ordner("genannt"), { schlank: true, tools: ["Bash", "Read"], bibliothek: false });
    expect([s.status, s.body.error]).toEqual([200, undefined]);
    expect(wert(s.args, "--tools")).toBe("Bash,Read");
    expect(slotVon(s.slot).bibliothek).toBe(false);
    expect((await call(`/api/slots/${++platz}/open`, { body: { cwd: ordner("falsch"), schlank: "ja" } })).status).toBe(400);
  }, 30_000);
});

describe("Fleets Repo", () => {
  // die Vorschau liest den Ordner nur, geöffnet wird hier nichts: ohne Wahl gibt Fleets Repo die Bibliothek, schlank nur den Platz der Person
  test("schlank gibt von der Bibliothek nur working-with-the-owner, im Start und nicht als Skill; ohne das Feld die ganze", async () => {
    const fleet = join(import.meta.dir, "..");
    const packs = async (q: string) => {
      const v = await call(`/api/founding-plan?repo=${encodeURIComponent(fleet)}&role=nur-ordner&anlass=neu${q}`);
      expect([v.status, v.body.error]).toEqual([200, undefined]);
      // what the pane gets, as the start window reads it (src/start-brief.ts): the packs in full, and those waiting as skills
      const fa = v.body.fassung as Fassung;
      return { start: packDateien(fa).map((x) => x.id), skill: packSkills(fa).map((x) => x.id) };
    };
    const [schlank, voll] = [await packs("&schlank=true"), await packs("")];
    expect(schlank).toEqual({ start: ["working-with-the-owner"], skill: [] });
    expect(voll.start).toContain("working-with-the-owner");
    expect(voll.start.length + voll.skill.length).toBeGreaterThan(1);
  }, 30_000);
});

describe("die Branch-Tür", () => {
  test("schlank trägt dieselbe Werkzeugliste in den Worktree des Branches; ohne das Feld bleibt sie, wie sie war", async () => {
    const zweig = async (name: string): Promise<string> => {
      const b = await call("/api/branches", { body: { repo: f.repo, name } });
      expect([b.status, b.body.error]).toEqual([201, undefined]);
      return String(b.body.branch);
    };
    const schlank = await call("/api/branches/open", { body: { repo: f.repo, branch: await zweig("Schlank"), schlank: true } });
    expect([schlank.status, schlank.body.error]).toEqual([200, undefined]);
    const s = slotVon(Number(schlank.body.slot));
    const args = await zeile(String(s.cwd));
    expect(wert(args, "--tools")).toBe(BAU.join(","));
    expect(args).not.toContain("--strict-mcp-config");
    const voll = await call("/api/branches/open", { body: { repo: f.repo, branch: await zweig("Voll") } });
    expect([voll.status, voll.body.error]).toEqual([200, undefined]);
    const v = slotVon(Number(voll.body.slot));
    expect(await zeile(String(v.cwd))).not.toContain("--tools");
    expect([s.bibliothek ?? null, s.selbst ?? null]).toEqual([v.bibliothek ?? null, v.selbst ?? null]);
  }, 40_000);
});

describe("ein gespeicherter Agent", () => {
  test("trägt schlank, wenn er so gespeichert wurde, und startet dann schlank; einer ohne das Feld startet wie bisher", async () => {
    const mit = await call("/api/agenten", { body: { name: "Schlank", wahlen: { schlank: true } } });
    expect([mit.status, mit.body.error]).toEqual([201, undefined]);
    const s = await oeffne(ordner("agent-schlank"), { agent: (mit.body.agent as { id: string }).id });
    expect([s.status, s.body.error]).toEqual([200, undefined]);
    expect(wert(s.args, "--tools")).toBe(BAU.join(","));
    const ohne = await call("/api/agenten", { body: { name: "Voll", wahlen: { model: "claude-haiku-5-5" } } });
    expect([ohne.status, ohne.body.error]).toEqual([201, undefined]);
    const v = await oeffne(ordner("agent-voll"), { agent: (ohne.body.agent as { id: string }).id });
    expect([v.status, v.body.error]).toEqual([200, undefined]);
    expect(v.args).not.toContain("--tools");
    expect((await call("/api/agenten", { body: { name: "Falsch", wahlen: { schlank: "ja" } } })).status).toBe(400);
  }, 30_000);
});
