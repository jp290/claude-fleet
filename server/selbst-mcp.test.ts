// DIE SIEBEN SELBST-TÜREN ALS MCP-WERKZEUGE (server/selbst-mcp.ts): der Test startet den Server als Prozess und fährt ihn
// über stdio, wie ein Harness es täte — gegen eine Stub-Tür, die jede Anfrage aufschreibt und wörtlich antwortet.
// GEFORDERT vom Auftrag: die Prozesszeile (/proc/<pid>/cmdline) und JEDE Ausgabe enthalten das Test-Token nicht; jede
// Abweisung kommt im Wortlaut der Tür; die Werkzeugbeschreibungen stehen zusammen unter 3 KB; genau sieben Werkzeuge.
import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fleetSelbstEintrag, fleetSelbstMcpConfig, fleetSelbstTools, SELBST_MCP_NAME } from "./selbst-mcp";

// DAS TEST-TOKEN: erfunden, eindeutig auffindbar, kein Token dieses Rechners.
const TOKEN = "test-token-selbst-mcp-0f4b9c17e2d8a561";
const seen: { method: string; path: string; token: string | null; body: unknown }[] = [];
const door = Bun.serve({
  port: 0,
  fetch: async (req) => {
    const u = new URL(req.url);
    let body: unknown = null;
    try { body = JSON.parse(await req.text()) as unknown; } catch { /* a GET has none */ }
    seen.push({ method: req.method, path: `${u.pathname}${u.search}`, token: req.headers.get("x-fleet-self-token"), body });
    const verbatim = JSON.stringify({ door: "answer", path: u.pathname, saw: body });
    if (u.pathname === "/api/self/context/unknown-id") return new Response('{"error":"unknown-id","reason":"no pack carries this id"}', { status: 404 });
    if (u.pathname === "/api/self/messages" && req.method === "POST") return new Response('{"ok":true,"id":"m-1"}', { status: 200 });
    return new Response(verbatim, { status: 200, headers: { "content-type": "application/json" } });
  },
});
afterAll(() => door.stop(true));

const URL_BASE = `http://127.0.0.1:${door.port}`;
const ENV = { ...process.env, FLEET_SELF_TOKEN: TOKEN, FLEET_SELF_URL: URL_BASE,
  HTTP_PROXY: "", HTTPS_PROXY: "", http_proxy: "", https_proxy: "", NO_PROXY: "*", no_proxy: "*" };
const allOut: string[] = [];

// ONE long-lived server process, driven over stdio as a harness would: the stub door lives in THIS process, so every
// round-trip must stay asynchronous — a blocking wait would deadlock the door (its fetch runs on this same loop).
let child: ReturnType<typeof spawn> | null = null;
let childErr = "";
let lines: string[] = [];
let waiter: (() => void) | null = null;
function server(): ReturnType<typeof spawn> {
  if (child) return child;
  child = spawn(process.execPath, [join(import.meta.dir, "selbst-mcp.ts")], { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
  child.stdout!.on("data", (d: Buffer) => {
    lines.push(...d.toString("utf8").split("\n").filter((l) => l.trim() !== ""));
    const w = waiter; waiter = null; w?.();
  });
  child.stderr!.on("data", (d: Buffer) => { childErr += d.toString("utf8"); });
  return child;
}
async function ask(line: string): Promise<string> {
  const c = server();
  c.stdin!.write(`${line}\n`);
  const had = lines.length;
  while (lines.length === had) await new Promise<void>((r) => { waiter = r; });
  return lines.shift()!;
}
afterAll(() => { child?.kill(); door.stop(true); });
const rpc = (method: string, params?: unknown, id: unknown = 1): string => JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
const one = (o: string): { result?: { content?: { text: string }[]; isError?: boolean; structuredContent?: unknown }; error?: { code: number; message: string } } => {
  const out = JSON.parse(o) as { result?: { content?: { text: string }[]; isError?: boolean; structuredContent?: unknown }; error?: { code: number; message: string } };
  allOut.push(o);
  return out;
};
const call = async (name: string, args?: unknown): Promise<{ content?: { text: string }[]; isError?: boolean; structuredContent?: unknown; code?: number; message?: string }> => {
  const r = one(await ask(rpc("tools/call", { name, arguments: args ?? {} })));
  return r.error ? { code: r.error.code, message: r.error.message } : (r.result ?? {}) as { content?: { text: string }[]; isError?: boolean; structuredContent?: unknown };
};

describe("the fleet self doors as MCP tools", () => {
  test("exactly seven tools, their descriptions together under 3 KB", () => {
    const tools = fleetSelbstTools();
    expect(tools.map((t) => t.name)).toEqual(["status", "read_messages", "send_message", "write_handover", "succeed", "open_seat", "borrow_pack"]);
    const bytes = tools.reduce((n, t) => n + Buffer.byteLength(t.description, "utf8"), 0);
    expect(bytes).toBeLessThan(3072);
  });

  test("initialize answers the asked protocol version; the seven carry name, description and schema", async () => {
    const init = one(await ask(rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } })));
    expect(init.result ? (init.result as { protocolVersion?: string }).protocolVersion : undefined).toBe("2025-06-18");
    const initOld = one(await ask(rpc("initialize", { protocolVersion: "2099-01-01" })));
    expect(initOld.result ? (initOld.result as { protocolVersion?: string }).protocolVersion : undefined).toBe("2025-06-18");
    const list = one(await ask(rpc("tools/list")));
    const tools = (list.result as { tools?: { name: string; description: string; inputSchema: unknown }[] })?.tools ?? [];
    expect(tools.length).toBe(7);
    for (const t of tools) { expect(t.description.length).toBeGreaterThan(0); expect((t.inputSchema as { type?: string }).type).toBe("object"); }
  });

  test("status calls GET /api/self with the token header and returns the answer verbatim, parsed beside it", async () => {
    seen.length = 0;
    const r = await call("status");
    expect(r.isError).toBe(false);
    expect(seen[0]).toMatchObject({ method: "GET", path: "/api/self", token: TOKEN });
    expect(r.content?.[0]?.text).toBe(JSON.stringify({ door: "answer", path: "/api/self", saw: null }));
    expect(r.structuredContent).toEqual({ door: "answer", path: "/api/self", saw: null });
  });

  test("read_messages carries unread as a query; the POST tools pass the body through untouched", async () => {
    seen.length = 0;
    await call("read_messages", { unread: true });
    expect(seen[0]?.path).toBe("/api/self/messages?unread=1");
    await call("read_messages", {});
    expect(seen[1]?.path).toBe("/api/self/messages");
    const body = { to: { kind: "role", role: "orchestrator" }, payload: { kind: "text", text: "hello" }, idempotencyKey: "k1" };
    const sent = await call("send_message", body);
    expect(sent.isError).toBe(false);
    expect(seen[2]).toMatchObject({ method: "POST", path: "/api/self/messages", body });
    expect(sent.content?.[0]?.text).toBe('{"ok":true,"id":"m-1"}');
    for (const [name, args] of [["write_handover", { intent: "what holds" }], ["succeed", { intent: "done", label: "x" }], ["open_seat", { cwd: "~/arbeit", purpose: "p" }]] as const) {
      seen.length = 0;
      await call(name, args);
      expect(seen[0]).toMatchObject({ method: "POST", path: `/api/self/${name === "write_handover" ? "handover" : name === "succeed" ? "succeed" : "seats/open"}`, body: args });
    }
  });

  test("borrow_pack calls GET /api/self/context/<id>; a refusal comes back in the door's own words, marked", async () => {
    seen.length = 0;
    await call("borrow_pack", { id: "who-it-is-for" });
    expect(seen[0]).toMatchObject({ method: "GET", path: "/api/self/context/who-it-is-for", token: TOKEN });
    const refused = await call("borrow_pack", { id: "unknown-id" });
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0]?.text).toBe('{"error":"unknown-id","reason":"no pack carries this id"}');
    expect(refused.structuredContent).toBeUndefined();
  });

  test("borrow_pack refuses a path-unsafe id before any door is called; an unknown tool is -32602", async () => {
    seen.length = 0;
    for (const bad of ["../person", "a/b", "a b", "", "a?b", "%2e%2e"]) {
      const r = await call("borrow_pack", { id: bad });
      expect(r.isError).toBe(true);
    }
    expect(seen.length).toBe(0);
    const unknown = one(await ask(rpc("tools/call", { name: "no-such-tool", arguments: {} })));
    expect(unknown.error?.code).toBe(-32602);
  });

  test("a line that parses to no object answers -32600 and the next ping still comes (Prüfer: sie stürzte den Server)", async () => {
    for (const bad of ["null", "5", "\"a string\"", "true"]) {
      const r = one(await ask(bad));
      expect(r.error?.code).toBe(-32600);
      expect(r.result).toBeUndefined();
    }
    // the server never ended or blocked: the ping right after is answered
    const ping = one(await ask(rpc("ping", undefined, 99)));
    expect(ping.result).toEqual({});
    expect(ping.error).toBeUndefined();
  });

  test("without credentials the server makes no call and says so; batching is gone, notifications stay silent", async () => {
    seen.length = 0;
    const r = spawnSync(process.execPath, [join(import.meta.dir, "selbst-mcp.ts")], {
      input: `${rpc("tools/call", { name: "status" })}\n`,
      env: { ...ENV, FLEET_SELF_TOKEN: "" }, encoding: "utf8", timeout: 30_000,
    });
    allOut.push(r.stdout, r.stderr);
    const out = JSON.parse(r.stdout.trim()) as { result?: { content?: { text: string }[]; isError?: boolean } };
    expect(out.result?.isError).toBe(true);
    expect(out.result?.content?.[0]?.text).toContain("FLEET_SELF_TOKEN");
    expect(seen.length).toBe(0);
    const batch = one(await ask(JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }])));
    expect(batch.error?.code).toBe(-32600);
    // a notification (no id at all) stays silent: it occupies no line of stdout
    const before = lines.length;
    server().stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    await new Promise<void>((r2) => setTimeout(r2, 150));
    expect(lines.length).toBe(before);
    const bogus = one(await ask("this is not json"));
    expect(bogus.error?.code).toBe(-32700);
  });

  test("THE TOKEN STAYS HIDDEN: not in the process line, not in any output byte", () => {
    // the LIVE server this file drove all along, as a harness would hold it: the evidence is its process line, every
    // byte of stdout this file parsed, and the stderr of the whole run — none carries the token
    const c = server();
    // Linux reads /proc; the Mac has none, so there `ps` gives the same line another process can read
    const cmdline = process.platform === "linux" ? readFileSync(`/proc/${c.pid}/cmdline`, "utf8")
      : spawnSync("ps", ["-ww", "-o", "command=", "-p", String(c.pid)], { encoding: "utf8" }).stdout;
    expect(cmdline).toContain("selbst-mcp.ts");
    for (const out of [...allOut, childErr]) expect(out.includes(TOKEN)).toBe(false);
    expect(cmdline.includes(TOKEN)).toBe(false);
  });
});

describe("fleetSelbstEintrag: who carries the server", () => {
  const opts = { command: "/usr/bin/bun", file: "/fleet/server/selbst-mcp.ts", beimStart: false };
  const entry = { name: SELBST_MCP_NAME, command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"] };
  test("the opener's own choice (weglassen.selbstMcp) carries it in every harness; the deny list wins", () => {
    for (const beimStart of [false, true]) {
      const o = { ...opts, beimStart };
      expect(fleetSelbstEintrag({ selbstMcp: true }, o)).toEqual(entry);
      expect(fleetSelbstEintrag({ mcp: ["figma"], selbstMcp: true }, o)).toEqual(entry);
      expect(fleetSelbstEintrag({ mcp: ["figma", "fleet-self"], selbstMcp: true }, o)).toBeNull();
      expect(fleetSelbstEintrag({ mcpServers: true, selbstMcp: true }, o)).toBeNull();
    }
  });
  test("beimStart (agy): the seats that never made an MCP choice carry it; a stored deny-list seat keeps its line", () => {
    const on = { ...opts, beimStart: true };
    expect(fleetSelbstEintrag(null, on)).toEqual(entry);
    expect(fleetSelbstEintrag({}, on)).toEqual(entry);
    expect(fleetSelbstEintrag({ mcpServers: true }, on)).toBeNull();
    expect(fleetSelbstEintrag({ mcp: ["fleet-self"] }, on)).toBeNull();
    expect(fleetSelbstEintrag({ mcp: ["playwright"] }, on)).toBeNull(); // a deliberate Wahl stays without it until it chooses
  });
  test("claude, codex: only the choice — a stored deny-list never turns it on", () => {
    expect(fleetSelbstEintrag(null, opts)).toBeNull();
    expect(fleetSelbstEintrag({}, opts)).toBeNull();
    expect(fleetSelbstEintrag({ mcp: [] }, opts)).toBeNull();
    expect(fleetSelbstEintrag({ mcp: ["playwright"] }, opts)).toBeNull();
    expect(fleetSelbstEintrag({ mcp: ["playwright", "fleet-self"] }, opts)).toBeNull();
  });
  test("a stored seat with a deny list keeps its codex line byte for byte (the extracted CODEX spawnCmd)", () => {
    const source = readFileSync(join(import.meta.dir, "../server.ts"), "utf8");
    const start = source.indexOf("  spawnCmd: (o) => {", source.indexOf("const CODEX_HARNESS: Harness"));
    const arrow = source.slice(start + "  spawnCmd: ".length, source.indexOf("\n  },", start) + 4);
    const deps = { codexPermissionsFrom: () => ({ sandbox: "read-only", approval: "never" }), realpathSync: (p: string) => p,
      shellSingleQuote: (s: string) => `'${s.replaceAll("'", "'\\''")}'`, CODEX_TEXT_LANE_MCP: "", PATH_EXPORT: "", SHELL: "/bin/sh",
      selbstMcpEintrag: (w: never) => fleetSelbstEintrag(w, { command: "/usr/bin/bun", file: "/fleet/server/selbst-mcp.ts", beimStart: false }) };
    const line = new Function(...Object.keys(deps), `return (${arrow});`)(...Object.values(deps)) as (o: Record<string, unknown>) => string;
    const base = { sessionId: "s", resume: false, model: null, effort: null, cwd: "/w", browserMcp: false,
      permissions: { sandbox: "read-only", approval: "never" } };
    const stored = line({ ...base, weglassen: { mcp: ["playwright"] } });
    expect(stored).toBe(line(base)); // the deny-list seat: byte for byte the line it had
    expect(stored.includes("fleet-self")).toBe(false);
    const chosen = line({ ...base, weglassen: { selbstMcp: true } });
    expect(chosen).toContain("mcp_servers.fleet-self.command=");
    expect(chosen).toContain(`env_vars=${JSON.stringify(["FLEET_SELF_TOKEN", "FLEET_SELF_URL"])}`); // the names, never values
    expect(line({ ...base, weglassen: { mcp: ["fleet-self"], selbstMcp: true } })).toBe(stored); // deny wins
  });
  test("the agy config is the shape `agy mcp add` wrote on this machine", () => {
    expect(JSON.parse(fleetSelbstMcpConfig(entry))).toEqual({ mcpServers: { "fleet-self": { command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"], disabled: false } } });
  });
});
