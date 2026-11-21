// EIN KINDSITZ IM EIGENEN SETUP STARTET MIT DEM, WAS ER RUFT (server/kindsitz-schnitt.ts): ein echter Server, ein Ersatz-`claude`, das seine
// Argumente aufschreibt; gelesen wird die Zeile, die tmux wirklich ausgeführt hat, und die Fassung, die der Server für den laufenden Sitz zeigt.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, persisted } from "./branches-testkit";
import { kindsitzSchnitt, weglassenAlsWahl } from "./kindsitz-schnitt";

const BAU = (JSON.parse(readFileSync(join(import.meta.dir, "../.fleet/sitz-werkzeuge.json"), "utf8")) as { bau: string[] }).bau;

describe("der Schnitt, rein", () => {
  const leer = { roh: undefined, rohTools: undefined, weglassen: null, tools: null, bau: ["Bash", "Read"], plugins: ["a@m", "b@m"] };
  test("ohne Wahl: die Liste, jedes Plugin aus, kein MCP-Server, und ein Satz, der jeden Teil und seinen Weg zurück nennt", () => {
    const s = kindsitzSchnitt(leer);
    expect(s.tools).toEqual(["Bash", "Read"]);
    expect(s.weglassen).toEqual({ plugins: ["a@m", "b@m"], mcpServers: true });
    expect(s.satz).toContain("Bash, Read");
    expect(s.satz).toContain("a@m, b@m");
    expect(s.satz).toContain("every MCP server");
  });
  test("was die Öffnerin nennt, gilt je Teil; eine leere Liste behält alles", () => {
    const s = kindsitzSchnitt({ ...leer, roh: { plugins: [], mcp: [] }, rohTools: ["Bash"], tools: ["Bash"] });
    expect([s.tools, s.weglassen, s.satz]).toEqual([["Bash"], null, null]);
    const nurMcp = kindsitzSchnitt({ ...leer, roh: { mcp: ["figma"] }, weglassen: { mcp: ["figma"] } });
    expect(nurMcp.weglassen).toEqual({ mcp: ["figma"], plugins: ["a@m", "b@m"] });
    expect(nurMcp.tools).toEqual(["Bash", "Read"]);
    expect(kindsitzSchnitt({ ...leer, roh: { claudeMd: true }, weglassen: { claudeMd: true } }).weglassen)
      .toEqual({ claudeMd: true, plugins: ["a@m", "b@m"], mcpServers: true });
  });
  test("als Türwahl ohne den Schalter des Schnitts", () => {
    expect(weglassenAlsWahl({ plugins: ["a@m"], mcpServers: true })).toEqual({ plugins: ["a@m"] });
    expect(weglassenAlsWahl({ mcpServers: true })).toBeNull();
    expect(weglassenAlsWahl({ hooks: true })).toEqual({ hooks: true });
  });
  test("ohne lesbare Werkzeugliste und ohne Plugins bleibt nur der MCP-Schnitt", () => {
    const s = kindsitzSchnitt({ ...leer, bau: null, plugins: [] });
    expect([s.tools, s.weglassen]).toEqual([null, { mcpServers: true }]);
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
beforeEach(async () => { await server?.stop(); f = k.fixture(); server = await k.serve(f, { FLEET_SELF_SEAT_ROOT: k.TMP, FLEET_SELF_SEAT_CAP: "9" }); platz = 0; });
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
const owner = async (name: string, body: Record<string, unknown> = {}): Promise<{ slot: number; token: string; args: string[]; body: Record<string, unknown> }> => {
  const cwd = ordner(name), slot = ++platz;
  const a = await call(`/api/slots/${slot}/open`, { body: { cwd, ...body } });
  expect([a.status, a.body.error]).toEqual([200, undefined]);
  return { slot, token: (persisted(f).slots as Record<string, { selfToken: string }>)[String(slot)]!.selfToken, args: await zeile(cwd), body: a.body };
};
const kind = async (token: string, name: string, body: Record<string, unknown> = {}): Promise<{ slot: number; args: string[]; body: Record<string, unknown> }> => {
  const cwd = ordner(name);
  const a = await call("/api/self/seats/open", { self: token, body: { cwd, ...body } });
  expect([a.status, a.body.error]).toEqual([200, undefined]);
  platz = Math.max(platz, Number(a.body.slot));
  return { slot: Number(a.body.slot), args: await zeile(cwd), body: a.body };
};
const abschnitt = (fassung: any, id: string): any => fassung.teile.flatMap((t: any) => t.abschnitte).find((a: any) => a.id === id);

describe("die Tür seats/open im eigenen Setup", () => {
  test("ohne Wahl trägt die Zeile die Werkzeugliste, --strict-mcp-config und das Plugin aus; die Antwort nennt es; die Fassung zeigt dieselbe Zeile", async () => {
    const o = await owner("oeffnerin");
    // a server of the child's repo that the strict line never starts: the Fassung must not list it as running
    writeFileSync(join(ordner("kind"), ".mcp.json"), JSON.stringify({ mcpServers: { repomcp: { command: "y" } } }));
    const c = await kind(o.token, "kind");
    expect(wert(c.args, "--tools")).toBe(BAU.join(","));
    expect(c.args).toContain("--strict-mcp-config");
    expect(settings(c.args).enabledPlugins).toEqual({ "an@markt": false });
    expect(String(c.body.weggelassen)).toContain("an@markt");
    expect(String(c.body.weggelassen)).toContain("every MCP server");
    // die Fassung des laufenden Kindes, wie das Startfenster sie liest: dieselben Teile wie auf der Zeile
    const fa = await call(`/api/slots/${c.slot}/fassung?anlass=laufend`);
    expect(fa.status).toBe(200);
    const fassung = fa.body as any;
    expect(fassung.festgehalten).not.toBeNull();
    expect(abschnitt(fassung, "werkzeuge").text).toContain(`--tools ${BAU.join(",")}`);
    expect(abschnitt(fassung, "mcp").text).toContain("--strict-mcp-config ja");
    expect(JSON.parse(abschnitt(fassung, "einstellungen").text).enabledPlugins).toEqual({ "an@markt": false });
    expect(abschnitt(fassung, "weggelassen").text).toContain("mcpServers: all");
    expect(abschnitt(fassung, "mcp-repo").text).toContain("none starts: Fleet's start line carries --strict-mcp-config");
    // what you see is what starts: the plugin the line turns off stands as off, not as on
    expect(abschnitt(fassung, "plugins").text).toContain("off on Fleet's start line (weglassen.plugins): an@markt");
    expect(abschnitt(fassung, "plugins").text).not.toContain("an@markt · on");
    // a restart loads the cut as it was saved: the respawn keeps it
    await server!.stop();
    server = await k.serve(f, { FLEET_SELF_SEAT_ROOT: k.TMP, FLEET_SELF_SEAT_CAP: "9" });
    const nachNeustart = await call(`/api/slots/${c.slot}/fassung?anlass=laufend`);
    expect(abschnitt(nachNeustart.body, "mcp").text).toContain("--strict-mcp-config ja");
    expect((persisted(f).slots as Record<string, { weglassen?: unknown }>)[String(c.slot)]!.weglassen).toEqual({ plugins: ["an@markt"], mcpServers: true });
    // the child saved as an agent: its choices go back through a door, without the switch no door takes
    const agent = await call("/api/agenten", { body: { name: "Kind", vonSlot: c.slot } });
    expect([agent.status, agent.body.error]).toEqual([201, undefined]);
  }, 30_000);
  test("der Hash, den die Tür vor dem Start rechnet, ist der des gehaltenen Starts: der Schnitt steht in beiden", async () => {
    const o = await owner("oeffnerin");
    const cwd = ordner("mit-hash");
    const vorab = await call("/api/self/seats/open", { self: o.token, body: { cwd, fassung: "0".repeat(64) } });
    expect(vorab.status).toBe(409);
    const hash = String(vorab.body.fassungsHash);
    // derselbe Ordner ohne Schnitt (alles genannt) trüge einen anderen Hash: der Schnitt ist Teil der Fassung
    const ohne = await call("/api/self/seats/open", { self: o.token, body: { cwd, tools: BAU, weglassen: { plugins: [], mcp: [] }, fassung: "0".repeat(64) } });
    expect(ohne.status).toBe(409);
    expect(ohne.body.fassungsHash).not.toBe(hash);
    const a = await call("/api/self/seats/open", { self: o.token, body: { cwd, fassung: hash } });
    expect([a.status, a.body.error]).toEqual([200, undefined]);
    const args = await zeile(cwd);
    expect(args).toContain("--strict-mcp-config");
    const fa = await call(`/api/slots/${a.body.slot}/fassung?anlass=laufend`);
    expect((fa.body as any).hash).toBe(hash);
  }, 30_000);
  test("tools und weglassen bringen Genanntes zurück, je Teil", async () => {
    const o = await owner("oeffnerin");
    const alles = await kind(o.token, "alles", { tools: ["Bash", "Read", "Artifact"], weglassen: { plugins: [], mcp: [] } });
    expect(wert(alles.args, "--tools")).toBe("Bash,Read,Artifact");
    expect(alles.args).not.toContain("--strict-mcp-config");
    expect(settings(alles.args).enabledPlugins).toBeUndefined();
    expect(alles.body.weggelassen).toBeUndefined();
    const mitMcp = await kind(o.token, "mit-mcp", { weglassen: { mcp: [] } });
    expect(wert(mitMcp.args, "--tools")).toBe(BAU.join(","));
    expect(mitMcp.args).not.toContain("--strict-mcp-config");
    expect(settings(mitMcp.args).enabledPlugins).toEqual({ "an@markt": false });
    expect(String(mitMcp.body.weggelassen)).not.toContain("MCP");
  }, 30_000);
  test("ein Sitz, den die Person öffnet, trägt nichts davon, und die Antwort ihrer Tür bleibt ohne den Satz", async () => {
    const o = await owner("person", { tools: undefined });
    expect(o.args).not.toContain("--tools");
    expect(o.args).not.toContain("--strict-mcp-config");
    expect(settings(o.args).enabledPlugins).toBeUndefined();
    expect(o.body.weggelassen).toBeUndefined();
    // its Fassung names the plugin as on, as the files say and the pane loads it
    const ohne = await call(`/api/slots/${o.slot}/fassung?anlass=laufend`);
    expect(abschnitt(ohne.body, "plugins").text).toContain("an@markt · on");
    expect(abschnitt(ohne.body, "plugins").text).not.toContain("Fleet's start line");
    // ...and a seat of the person that leaves the plugin out itself shows it off, as its line has it
    const mit = await owner("person-ohne-plugin", { weglassen: { plugins: ["an@markt"] } });
    expect(settings(mit.args).enabledPlugins).toEqual({ "an@markt": false });
    const mitF = await call(`/api/slots/${mit.slot}/fassung?anlass=laufend`);
    expect(abschnitt(mitF.body, "plugins").text).toContain("off on Fleet's start line (weglassen.plugins): an@markt");
    // the child cut's switch is no choice at the person's door: it answers as before
    const nein = await call(`/api/slots/${++platz}/open`, { body: { cwd: ordner("person-mcp"), weglassen: { mcpServers: true } } });
    expect(nein.status).toBe(400);
  }, 30_000);
});
