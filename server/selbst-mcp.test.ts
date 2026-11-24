// DIE ELF SELBST-TÜREN ALS MCP-WERKZEUGE (server/selbst-mcp.ts): der Test startet den Server als Prozess und fährt ihn
// über stdio, wie ein Harness es täte — gegen eine Stub-Tür, die jede Anfrage aufschreibt und wörtlich antwortet.
// GEFORDERT vom Auftrag: die Prozesszeile (/proc/<pid>/cmdline) und JEDE Ausgabe enthalten das Test-Token nicht; jede
// Abweisung kommt im Wortlaut der Tür; die Werkzeugbeschreibungen stehen zusammen unter 4 KB; genau elf Werkzeuge; jeder Pfad
// und jede Id wird VOR dem fetch geprüft (eine Absage ruft keine Tür); `page put_file` liest nur im Ordner des Servers, mit Deckel.
import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, symlinkSync, ftruncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fleetSelbstEintrag, fleetSelbstMcpConfig, fleetSelbstTools, readSeatFile, SELBST_MCP_NAME } from "./selbst-mcp";

// DAS TEST-TOKEN: erfunden, eindeutig auffindbar, kein Token dieses Rechners.
const TOKEN = "test-token-selbst-mcp-0f4b9c17e2d8a561";
const seen: { method: string; path: string; token: string | null; body: unknown; raw: Uint8Array; type: string | null }[] = [];
// one answer the next request gets instead of the stub's own (a redirect, an array, a seat without folder)
let answerNext: Response | null = null;
// the second origin a redirect points at: it must never see a request
const elsewhere: string[] = [];
const other = Bun.serve({ port: 0, fetch: (req) => { elsewhere.push(`${req.method} ${new URL(req.url).pathname} ${req.headers.get("x-fleet-self-token") ?? ""}`); return new Response("{}"); } });
afterAll(() => other.stop(true));
const door = Bun.serve({
  port: 0,
  maxRequestBodySize: 128 * 1024 * 1024,
  fetch: async (req) => {
    const u = new URL(req.url);
    const raw = new Uint8Array(await req.arrayBuffer());
    let body: unknown = null;
    try { body = JSON.parse(new TextDecoder().decode(raw)) as unknown; } catch { /* a GET has none; a file is bytes */ }
    seen.push({ method: req.method, path: `${u.pathname}${u.search}`, token: req.headers.get("x-fleet-self-token"), body, raw, type: req.headers.get("content-type") });
    if (answerNext) { const a = answerNext; answerNext = null; return a; }
    // GET /api/self names the seat's folder, as the real door does: `page put_file` reads only under it
    const verbatim = JSON.stringify({ door: "answer", path: u.pathname, saw: body, ...(u.pathname === "/api/self" ? { cwd: seat } : {}) });
    if (u.pathname === "/api/self/context/unknown-id") return new Response('{"error":"unknown-id","reason":"no pack carries this id"}', { status: 404 });
    if (u.pathname === "/api/self/seats/99/end") return new Response('{"error":"slot 99 is no seat you opened"}', { status: 409 });
    if (u.pathname === "/api/self/seite" && req.method === "PUT" && (body as { title?: unknown } | null)?.title === undefined)
      return new Response('{"error":"a page needs its title"}', { status: 400 });
    if (u.pathname === "/api/self/messages" && req.method === "POST") return new Response('{"ok":true,"id":"m-1"}', { status: 200 });
    if (u.pathname === "/api/self/vorgaengerin" && req.method === "GET") return new Response('{"predecessor":{"slot":1},"answers":[{"ts":"2026-01-01T00:00:00Z","chars":240,"text":"done"}]}', { status: 200, headers: { "content-type": "application/json" } });
    if (u.pathname === "/api/self/packs" && req.method === "POST" && (body as { id?: unknown } | null)?.id === "reserved-id")
      return new Response('{"error":"pack reserved-id belongs to Fleet register"}', { status: 400 });
    return new Response(verbatim, { status: 200, headers: { "content-type": "application/json" } });
  },
});
afterAll(() => door.stop(true));

const URL_BASE = `http://127.0.0.1:${door.port}`;
const ENV = { ...process.env, FLEET_SELF_TOKEN: TOKEN, FLEET_SELF_URL: URL_BASE,
  HTTP_PROXY: "", HTTPS_PROXY: "", http_proxy: "", https_proxy: "", NO_PROXY: "*", no_proxy: "*" };
const allOut: string[] = [];
// THE SEAT'S FOLDER: the one GET /api/self names (`cwd`), and `page put_file` reads only under it. The server itself runs
// one level up (in `base`), so the boundary is proven to come from the door, not from where a harness started it. Beside
// the folder a secret that lies outside, reachable only through a symlink or a ../ way out.
const base = realpathSync(mkdtempSync(join(tmpdir(), "selbst-mcp-")));
const seat = join(base, "seat");
mkdirSync(join(seat, "viewer"), { recursive: true });
mkdirSync(join(seat, ".git"));
const BIN = new Uint8Array([0, 255, 10, 13, 0x7b, 0x22, 1, 2, 3, 0x80]); // bytes that are no UTF-8 and no JSON
writeFileSync(join(seat, "viewer", "model.glb"), BIN);
writeFileSync(join(seat, ".env"), "SECRET=1");
writeFileSync(join(seat, ".git", "config"), "x");
writeFileSync(join(base, "outside.txt"), "outside");
symlinkSync(join(base, "outside.txt"), join(seat, "link-out"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

// ONE long-lived server process, driven over stdio as a harness would: the stub door lives in THIS process, so every
// round-trip must stay asynchronous — a blocking wait would deadlock the door (its fetch runs on this same loop).
let child: ReturnType<typeof spawn> | null = null;
let childErr = "";
let lines: string[] = [];
let waiter: (() => void) | null = null;
function server(): ReturnType<typeof spawn> {
  if (child) return child;
  child = spawn(process.execPath, [join(import.meta.dir, "selbst-mcp.ts")], { env: ENV, cwd: base, stdio: ["pipe", "pipe", "pipe"] });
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
  test("exactly fourteen tools, the eleven old ones first; every description, field descriptions included, together under 4 KB", () => {
    const tools = fleetSelbstTools();
    expect(tools.map((t) => t.name)).toEqual(["status", "read_messages", "send_message", "write_handover", "succeed", "open_seat", "borrow_pack",
      "inspect", "end_seat", "page", "watch", "vorgaengerin", "einrichten", "write_pack"]);
    const fieldWords = (o: unknown): number => o === null || typeof o !== "object" ? 0
      : Object.entries(o).reduce((n, [k, v]) => n + (k === "description" && typeof v === "string" ? Buffer.byteLength(v, "utf8") : fieldWords(v)), 0);
    const bytes = tools.reduce((n, t) => n + Buffer.byteLength(t.description, "utf8") + fieldWords(t.inputSchema), 0);
    expect(bytes).toBeLessThan(4096);
  });

  test("initialize answers the asked protocol version; all fourteen carry name, description and schema", async () => {
    const init = one(await ask(rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } })));
    expect(init.result ? (init.result as { protocolVersion?: string }).protocolVersion : undefined).toBe("2025-06-18");
    const initOld = one(await ask(rpc("initialize", { protocolVersion: "2099-01-01" })));
    expect(initOld.result ? (initOld.result as { protocolVersion?: string }).protocolVersion : undefined).toBe("2025-06-18");
    const list = one(await ask(rpc("tools/list")));
    const tools = (list.result as { tools?: { name: string; description: string; inputSchema: unknown }[] })?.tools ?? [];
    expect(tools.length).toBe(14);
    for (const t of tools) { expect(t.description.length).toBeGreaterThan(0); expect((t.inputSchema as { type?: string }).type).toBe("object"); }
  });

  test("status calls GET /api/self with the token header and returns the answer verbatim, parsed beside it", async () => {
    seen.length = 0;
    const r = await call("status");
    expect(r.isError).toBe(false);
    expect(seen[0]).toMatchObject({ method: "GET", path: "/api/self", token: TOKEN });
    expect(r.content?.[0]?.text).toBe(JSON.stringify({ door: "answer", path: "/api/self", saw: null, cwd: seat }));
    expect(r.structuredContent).toEqual({ door: "answer", path: "/api/self", saw: null, cwd: seat });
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

  test("read_messages markRead asks the door for unread mail and its receipt (?unread=1&read=1); without it nothing is marked", async () => {
    seen.length = 0;
    await call("read_messages", { markRead: true });
    await call("read_messages", { unread: true, markRead: true });
    await call("read_messages", { unread: true, markRead: false });
    expect(seen.map((x) => x.path)).toEqual(["/api/self/messages?unread=1&read=1", "/api/self/messages?unread=1&read=1", "/api/self/messages?unread=1"]);
  });

  test("the POST tools name their carrying fields and let every other field of the door through, untouched", async () => {
    const byName = Object.fromEntries(fleetSelbstTools().map((t) => [t.name, t]));
    for (const [name, fields] of [["send_message", ["to", "payload", "idempotencyKey", "replyTo"]], ["write_handover", ["intent", "pointer"]],
      ["succeed", ["intent", "label", "carry", "model", "effort"]], ["open_seat", ["cwd", "harness", "model", "effort", "purpose", "goal", "label", "role", "bibliothek", "rechte", "subagents"]]] as const) {
      const schema = byName[name]!.inputSchema;
      expect(Object.keys(schema.properties ?? {})).toEqual([...fields]);
      expect(schema.additionalProperties).toBe(true);
    }
    expect(byName.open_seat!.inputSchema.required).toEqual(["cwd"]);
    expect(byName.open_seat!.description).toContain("setting-up-agents");
    // BIBLIOTHEK, NICHT PACKS (Auftrag Leitung Punkt 4): das Schema nennt die drei Felder, die ein Modell sonst in
    // `packs` steckt — die Beschreibung sagt, wohin sie gehören, und die Tür antwortet bei einem Verwechseln mit einem Satz
    const bibliothek = (byName.open_seat!.inputSchema as { properties?: Record<string, { description?: string }> }).properties?.bibliothek;
    expect(bibliothek?.description).toContain("never packs");
    seen.length = 0;
    const body = { cwd: "~/arbeit", rechte: { "seat.open": false }, bibliothek: ["who-it-is-for"], subagents: [], unknownField: 1 };
    await call("open_seat", body);
    expect(seen[0]).toMatchObject({ method: "POST", path: "/api/self/seats/open", body });
  });

  test("inspect reads exactly one of the four read doors; any other what is refused before a door is called", async () => {
    seen.length = 0;
    for (const what of ["overview", "constellation", "harnesses", "branch"]) {
      const r = await call("inspect", { what });
      expect(r.isError).toBe(false);
    }
    expect(seen.map((x) => `${x.method} ${x.path}`)).toEqual(["GET /api/self/overview", "GET /api/self/constellation", "GET /api/self/harnesses", "GET /api/self/branch"]);
    expect(seen.every((x) => x.token === TOKEN)).toBe(true);
    seen.length = 0;
    for (const what of ["messages", "../person", "overview?x=1", "toString", "constructor", "", 1, null]) {
      const r = await call("inspect", { what });
      expect(r.isError).toBe(true);
    }
    expect((await call("inspect", {})).isError).toBe(true);
    expect(seen.length).toBe(0);
  });

  test("end_seat ends a seat you opened or yourself — exactly one of the two, the slot a whole number; the door's refusal verbatim", async () => {
    seen.length = 0;
    await call("end_seat", { slot: 7 });
    await call("end_seat", { slot: 7, openedAt: 1795420239279 });
    await call("end_seat", { self: true });
    expect(seen.map((x) => [x.method, x.path, x.body])).toEqual([["POST", "/api/self/seats/7/end", {}],
      ["POST", "/api/self/seats/7/end", { openedAt: 1795420239279 }], ["POST", "/api/self/retire", {}]]);
    const refused = await call("end_seat", { slot: 99 });
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0]?.text).toBe('{"error":"slot 99 is no seat you opened"}');
    seen.length = 0;
    for (const args of [{}, { self: false }, { slot: 7, self: true }, { slot: 0 }, { slot: -1 }, { slot: 1.5 }, { slot: "7" }, { slot: "7/../../retire" }, { slot: null }, { slot: 1e21 }]) {
      const r = await call("end_seat", args);
      expect(r.isError).toBe(true);
    }
    expect(seen.length).toBe(0);
  });

  test("page reads and writes your page; put_file sends a file of your folder as its exact bytes, or text; the door's refusal verbatim", async () => {
    seen.length = 0;
    await call("page", { action: "get" });
    const page = { title: "Stand", sections: [{ title: "Heute" }] };
    await call("page", { action: "put", page });
    await call("page", { action: "put_file", path: "viewer/model.glb", fromFile: "viewer/model.glb" });
    await call("page", { action: "put_file", path: "sheet.md", content: "# Blatt\n" });
    await call("page", { action: "delete_file", path: "viewer/" });
    expect(seen.map((x) => `${x.method} ${x.path}`)).toEqual(["GET /api/self/seite", "PUT /api/self/seite", "GET /api/self", "PUT /api/self/seite/dateien/viewer/model.glb",
      "PUT /api/self/seite/dateien/sheet.md", "DELETE /api/self/seite/dateien/viewer"]);
    expect(seen[1]!.body).toEqual(page);
    expect([...seen[3]!.raw]).toEqual([...BIN]);
    expect(seen[3]!.type).toBe("application/octet-stream");
    expect(new TextDecoder().decode(seen[4]!.raw)).toBe("# Blatt\n");
    const refused = await call("page", { action: "put", page: { sections: [] } });
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0]?.text).toBe('{"error":"a page needs its title"}');
  });

  test("page refuses an unsafe path and every file outside the seat's folder before a page door is called", async () => {
    seen.length = 0;
    for (const path of ["../a", ".env", "a/.git/x", "a%2fb", "%2e%2e/a", "a?b", "a#b", "a\\b", "", "a//b", "/abs", "a b", 5])
      expect((await call("page", { action: "delete_file", path })).isError).toBe(true);
    for (const fromFile of ["../outside.txt", join(base, "outside.txt"), "link-out", ".env", ".git/config", "viewer", "missing.bin", "", 7])
      expect((await call("page", { action: "put_file", path: "x.bin", fromFile })).isError).toBe(true);
    expect((await call("page", { action: "put_file", path: "x.bin", fromFile: "viewer/model.glb", content: "x" })).isError).toBe(true);
    expect((await call("page", { action: "put_file", path: "x.bin" })).isError).toBe(true);
    expect((await call("page", { action: "put", page: [] })).isError).toBe(true);
    expect((await call("page", { action: "drop" })).isError).toBe(true);
    // the only door asked is GET /api/self, for the folder; no file left this machine
    expect(seen.filter((x) => x.path !== "/api/self")).toEqual([]);
  });

  test("put_file reads no file when the door names no folder for the seat, and says so", async () => {
    seen.length = 0;
    answerNext = new Response('{"slot":4}', { status: 200 });
    const r = await call("page", { action: "put_file", path: "x.bin", fromFile: "viewer/model.glb" });
    expect(r.isError).toBe(true);
    expect(r.content?.[0]?.text).toContain("names no folder");
    answerNext = new Response('{"error":"unauthorized"}', { status: 401 });
    const r2 = await call("page", { action: "put_file", path: "x.bin", fromFile: "viewer/model.glb" });
    expect(r2.content?.[0]?.text).toBe('{"error":"unauthorized"}');
    expect(seen.map((x) => x.path)).toEqual(["/api/self", "/api/self"]);
  });

  test("a redirect is an error and is never followed with the token; an answer that is no object stays text only", async () => {
    elsewhere.length = 0;
    answerNext = new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${other.port}/api/self/overview` } });
    const r = await call("inspect", { what: "overview" });
    expect(r.isError).toBe(true);
    expect(elsewhere).toEqual([]);
    answerNext = new Response("[1,2]", { status: 200 });
    const arr = await call("inspect", { what: "harnesses" });
    expect(arr.isError).toBe(false);
    expect(arr.content?.[0]?.text).toBe("[1,2]");
    expect(arr.structuredContent).toBeUndefined();
  });

  test("readSeatFile reads a file of its folder; outside, hidden, a folder, a FIFO, missing or over 64 MiB is one sentence, no crash", () => {
    spawnSync("mkfifo", [join(seat, "pipe")]);
    expect(readSeatFile("viewer/model.glb", seat)).toEqual({ ok: true, bytes: BIN });
    expect(readSeatFile(join(seat, "viewer", "model.glb"), seat).ok).toBe(true); // an absolute path inside counts
    for (const f of ["../outside.txt", "link-out", ".env", ".git/config", "viewer", "missing", ".", "pipe"]) {
      const r = readSeatFile(f, seat);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
    const big = join(seat, "big.bin");
    const fd = openSync(big, "w"); ftruncateSync(fd, 64 * 1024 * 1024 + 1); closeSync(fd); // sparse: no 64 MiB written
    const r = readSeatFile("big.bin", seat);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("at most 67108864");
    rmSync(big);
  });

  test("watch subscribes with idleSec 0 unless named, passes the door's fields through; ack and read take a checked event id", async () => {
    seen.length = 0;
    await call("watch", { kind: "merge", target: 5 });
    await call("watch", { action: "watch", kind: "job", target: "0123456789ab", idleSec: 30, delivery: "inbox" });
    await call("watch", { action: "ack", eventId: "abc123" });
    await call("watch", { action: "read", eventId: "abc123" });
    expect(seen.map((x) => [x.method, x.path, x.body])).toEqual([
      ["POST", "/api/self/watch", { kind: "merge", target: 5, idleSec: 0 }],
      ["POST", "/api/self/watch", { kind: "job", target: "0123456789ab", idleSec: 30, delivery: "inbox" }],
      ["POST", "/api/self/events/abc123/ack", {}], ["GET", "/api/self/events/abc123", null]]);
    seen.length = 0;
    for (const args of [{ action: "ack" }, { action: "ack", eventId: "../x" }, { action: "ack", eventId: "ABC" }, { action: "read", eventId: "a/b" },
      { action: "ack", eventId: "a?b" }, { action: "ack", eventId: "x".repeat(65) }, { action: "unwatch" }])
      expect((await call("watch", args)).isError).toBe(true);
    expect(seen.length).toBe(0);
  });

  test("vorgaengerin, einrichten and write_pack call their self doors and forward answers and refusals verbatim", async () => {
    seen.length = 0;
    const prev = await call("vorgaengerin");
    expect(prev.isError).toBe(false);
    expect(seen[0]).toMatchObject({ method: "GET", path: "/api/self/vorgaengerin", token: TOKEN });
    expect(prev.structuredContent).toMatchObject({ predecessor: { slot: 1 } });

    seen.length = 0;
    await call("einrichten", {});
    await call("einrichten", { action: "get" });
    await call("einrichten", { purpose: "Stay brief.", packs: ["my-pack"], why: "owner rule" });
    await call("einrichten", { action: "set", ohne: ["who-it-is-for"], subagents: null });
    expect(seen.map((x) => [x.method, x.path, x.body])).toEqual([
      ["GET", "/api/self/einrichten", null],
      ["GET", "/api/self/einrichten", null],
      ["POST", "/api/self/einrichten", { purpose: "Stay brief.", packs: ["my-pack"], why: "owner rule" }],
      ["POST", "/api/self/einrichten", { ohne: ["who-it-is-for"], subagents: null }],
    ]);
    seen.length = 0;
    expect((await call("einrichten", { action: "drop" })).isError).toBe(true);
    expect(seen.length).toBe(0);

    seen.length = 0;
    const packBody = { id: "my-rules", useWhen: "When checking work.", text: "# My rules\n\nCheck first.", why: "keep rule", personal: false };
    const written = await call("write_pack", packBody);
    expect(written.isError).toBe(false);
    expect(seen[0]).toMatchObject({ method: "POST", path: "/api/self/packs", body: packBody });
    const refused = await call("write_pack", { id: "reserved-id", useWhen: "x", text: "# x" });
    expect(refused.isError).toBe(true);
    expect(refused.content?.[0]?.text).toBe('{"error":"pack reserved-id belongs to Fleet register"}');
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
