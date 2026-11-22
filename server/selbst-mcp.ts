// DIE FLEET-SELBST-TÜREN ALS MCP-WERKZEUGE (Strang „fleet-self als MCP“, Richtung Schritt 13: kein Token in einer
// Prozesszeile; Schritt 3: ein Sitz findet seine Türen). Ein kleiner stdio-MCP-Server, den ein Harness als Kind startet:
// sieben Werkzeuge, jedes ruft GENAU die bestehende Selbst-Tür (docs/self-api.md) und gibt ihre Antwort wörtlich zurück,
// auch eine Abweisung. Der Server hat keine Rechte eigener Art — die Tür bleibt der Ort, an dem geprüft wird.
// DAS TOKEN: der Server liest FLEET_SELF_TOKEN und FLEET_SELF_URL aus seiner eigenen Umgebung (die Pane exportiert beide,
// server/selbst-zeile.ts#selfExport; agy zieht sein Kind hinter dem Zaun auf, server.ts#AGY_HARNESS). Es steht so nie in
// einer Kommandozeile, nie in einer Werkzeugantwort, nie in einem Log — dieser Server schreibt außer JSON-RPC-Antworten
// auf stdout nichts und auf stderr nur Zeilen ohne Werte.
// DAS PROTOKOLL: JSON-RPC 2.0 über stdio, eine Nachricht je Zeile, keine eingebetteten Newlines, nichts auf stdout, was
// keine MCP-Nachricht ist (Spec 2025-06-18, basic/transports). Batching ist in 2025-06-18 entfernt; ein Array auf der
// Zeile bekommt -32600. Ohne neue Abhängigkeit: Bun und node:readline, sonst nichts.
// VERDRAHTUNG: fleetSelbstEintrag baut den einen Server-Eintrag, den jede Harness-Konfiguration trägt (agy: die eigene
// mcp_config.json im Sitz-Zustand, server/agy-zustand.ts; Claude: dasselbe --mcp-config wie die Packs der Gründung;
// Codex: -c-Overrides auf der Zeile). Für agy gilt er beim Start (der Zaun trägt die Umgebung weiter, agentEnv false
// heißt nur, dass pi seine Variable nicht mitkommt); für Claude und Codex nur auf Wunsch der Öffnerin — ihre Wahl, die
// `weglassen.mcp` nennt, gilt als das Verlangen, und `fleet-self` in der Liste nimmt ihn wieder heraus. Vorgabe wird das
// erst, wenn der Start gemessen ist.
import { createInterface } from "node:readline";

/** Der Name des Servers in jeder Harness-Konfiguration; die Werkzeuge heißen `<harness>_fleet-self_<tool>`. */
export const SELBST_MCP_NAME = "fleet-self";
export const SELBST_MCP_VERSION = "1.0.0";

/** Was eine stored Wahl über MCP weiß (structurell, damit dieses Modul server/weglassen.ts nicht zieht). */
export interface SelbstMcpWahl { readonly mcpServers?: true; readonly mcp?: readonly string[]; readonly selbstMcp?: true }

/** Der eine Server-Eintrag für eine Harness-Konfiguration, oder null. Die Wahl der Öffnerin ist `selbstMcp: true`
 *  (server/weglassen.ts) — die Liste `mcp` heißt „verbiete die Werkzeuge dieser Server", sie schaltet nichts ein.
 *  - herausgenommen: die Kindsitz-Schnitt (`mcpServers: true`, server/kindsitz-schnitt.ts) und jedes Mal, wenn die
 *    Liste `mcp` `fleet-self` nennt — die Verbotsliste gewinnt gegen die eigene Wahl.
 *  - `selbstMcp: true`: der Eintrag kommt, in jedem Harness — die eine Wahl, die ihn trägt.
 *  - `beimStart` (agy): der Eintrag kommt sonst für jeden Sitz, der nie eine MCP-Wahl traf (`null`, `{}`) — ein
 *    agy-Sitz bekommt den Server beim Start. Eine gespeicherte Wahl MIT Liste (ein Kind, dessen Öffnerin bewusst
 *    über MCP entschied) bleibt ohne ihn, bis sie ihn wählt: kein Start-Hash ändert sich still.
 *  - sonst (Claude, Codex): nur die Wahl. */
export function fleetSelbstEintrag(w: SelbstMcpWahl | null, o: { command: string; file: string; beimStart: boolean }):
  { name: string; command: string; args: string[] } | null {
  if (w?.mcpServers === true) return null;
  if ((w?.mcp ?? []).includes(SELBST_MCP_NAME)) return null;
  if (w?.selbstMcp === true) return { name: SELBST_MCP_NAME, command: o.command, args: [o.file] };
  if (o.beimStart && !Array.isArray(w?.mcp)) return { name: SELBST_MCP_NAME, command: o.command, args: [o.file] };
  return null;
}

/** Die mcp_config.json für den eigenen agy-Zustand (gemessen an `agy mcp add`: `$HOME/.gemini/config/mcp_config.json`). */
export function fleetSelbstMcpConfig(eintrag: { name: string; command: string; args: string[] }): string {
  return JSON.stringify({ mcpServers: { [eintrag.name]: { command: eintrag.command, args: [...eintrag.args], disabled: false } } });
}

/** Pack-Ids sind Pfadsegmente: nur Buchstaben, Ziffern, Punkt, Unterstrich, Bindestrich — kein /, ?, #, %, kein `..`,
 *  weil der Punkt nicht anführend steht. Das ist Routing-Korrektheit, keine Rechteprüfung; die Tür bleibt der Ort der
 *  Urteile (unbekannte Id: 404 `unknown-id`, fremdes Program: 409 — alles ihr Wortlaut). */
const PACK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

interface SelbstTool {
  readonly name: string; readonly description: string;
  readonly inputSchema: { readonly type: "object"; readonly properties?: Record<string, unknown>; readonly required?: readonly string[] };
  readonly method: "GET" | "POST";
  readonly path: (a: Record<string, unknown>) => string;
  readonly body?: (a: Record<string, unknown>) => unknown;
  readonly timeoutMs: number;
}

const BODY = (a: Record<string, unknown>): unknown => a; // die Tür prüft die Schlüssel selbst, mit eigenen 400s im Wortlaut

/** Die sieben Werkzeuge, in der Ordnung des Auftrags: Status, Post lesen, Post senden, Übergabe schreiben, Nachfolge,
 *  Sitz öffnen, ein Pack leihen. Die Beschreibungen stehen zusammen unter 3 KB (server/selbst-mcp.test.ts hält das fest). */
export function fleetSelbstTools(): readonly SelbstTool[] {
  return [
    {
      name: "status", method: "GET", timeoutMs: 30_000,
      description: "Read your Fleet position (GET /api/self): role, receiver, lineage, standing handover, and what waits on you. Takes no arguments.",
      inputSchema: { type: "object", properties: {} },
      path: () => "/api/self",
    },
    {
      name: "read_messages", method: "GET", timeoutMs: 30_000,
      description: "Read your Fleet mailbox (GET /api/self/messages). unread:true asks for unread mail only; default is everything addressed to you.",
      inputSchema: { type: "object", properties: { unread: { type: "boolean", description: "only unread mail" } } },
      path: (a) => `/api/self/messages${a.unread === true ? "?unread=1" : ""}`,
    },
    {
      name: "send_message", method: "POST", timeoutMs: 60_000, body: BODY,
      description: "Send a Fleet message (POST /api/self/messages). Give the door's body as arguments: to (an address object), payload, idempotencyKey, optional replyTo. A refusal comes back in the door's own words.",
      inputSchema: { type: "object" },
      path: () => "/api/self/messages",
    },
    {
      name: "write_handover", method: "POST", timeoutMs: 30_000, body: BODY,
      description: "Write your standing handover (POST /api/self/handover): intent (free text, what holds) or pointer (a dated, tracked file path#anchor). Overwrites the previous one.",
      inputSchema: { type: "object" },
      path: () => "/api/self/handover",
    },
    {
      name: "succeed", method: "POST", timeoutMs: 600_000, body: BODY,
      description: "Hand your seat to a successor (POST /api/self/succeed): intent names what holds, optional label, carry, model, effort. This ends your session — call it only when your work stands at a good point.",
      inputSchema: { type: "object" },
      path: () => "/api/self/succeed",
    },
    {
      name: "open_seat", method: "POST", timeoutMs: 120_000, body: BODY,
      description: "Open a new seat in a folder (POST /api/self/seats/open). Give the door's body as arguments: cwd required, plus harness, model, purpose, goal, rechte, bibliothek, role and the door's other fields. The door refuses what you may not pass, in its own words.",
      inputSchema: { type: "object" },
      path: () => "/api/self/seats/open",
    },
    {
      name: "borrow_pack", method: "GET", timeoutMs: 60_000,
      description: "Borrow a context pack by id (GET /api/self/context/<id>): id like who-it-is-for. The pack text comes back with its sources; a refusal names the rule.",
      inputSchema: { type: "object", properties: { id: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" } }, required: ["id"] },
      path: (a) => `/api/self/context/${a.id as string}`,
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------
// DIE TÜR RUFT DER SERVER; DER SERVER ENTSCHEIDET NICHTS. Die Antwort (auch 401/409/404) geht wörtlich zurück.
// ---------------------------------------------------------------------------------------------------------
interface TuerAntwort { readonly status: number; readonly text: string; readonly isError: boolean }

async function callDoor(o: { method: "GET" | "POST"; path: string; body: unknown; timeoutMs: number }): Promise<TuerAntwort> {
  const token = process.env.FLEET_SELF_TOKEN ?? "";
  const url = (process.env.FLEET_SELF_URL ?? "").replace(/\/+$/, "");
  if (!token || !url) return { status: 0, isError: true, text: "FLEET_SELF_TOKEN and FLEET_SELF_URL are missing from this seat's environment; the MCP server carries no credential of its own." };
  let res: Response;
  try {
    res = await fetch(`${url}${o.path}`, {
      method: o.method,
      headers: { "x-fleet-self-token": token, ...(o.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      redirect: "manual", // the header follows no redirect: it belongs to this door's origin alone
      signal: AbortSignal.timeout(o.timeoutMs),
    });
  } catch (e) {
    return { status: 0, isError: true, text: `fleet door unreachable: ${(e as Error).message}` };
  }
  let text: string;
  try { text = await res.text(); } catch (e) {
    return { status: res.status, isError: true, text: `fleet door answered HTTP ${res.status}, body unreadable: ${(e as Error).message}` };
  }
  if (text === "") return { status: res.status, isError: res.status >= 400, text: `fleet door answered HTTP ${res.status} with no body` };
  return { status: res.status, text, isError: res.status >= 400 };
}

function toolResult(answer: TuerAntwort): { content: { type: "text"; text: string }[]; isError: boolean; structuredContent?: unknown } {
  let structured: unknown;
  try { structured = JSON.parse(answer.text) as unknown; } catch { /* the door's words are not JSON */ }
  return {
    content: [{ type: "text", text: answer.text }],
    isError: answer.isError,
    ...(structured !== undefined && !answer.isError ? { structuredContent: structured } : {}),
  };
}

async function runTool(name: string, args: unknown): Promise<{ content: { type: "text"; text: string }[]; isError: boolean; structuredContent?: unknown } | null> {
  const tool = fleetSelbstTools().find((t) => t.name === name);
  if (!tool) return null;
  const a = (args === null || args === undefined || typeof args !== "object" || Array.isArray(args) ? {} : args) as Record<string, unknown>;
  if (name === "borrow_pack" && (typeof a.id !== "string" || !PACK_ID_RE.test(a.id)))
    return { content: [{ type: "text", text: `id must match ${PACK_ID_RE.source} — it names one path segment of GET /api/self/context/<id>` }], isError: true };
  return toolResult(await callDoor({ method: tool.method, path: tool.path(a), body: tool.body?.(a), timeoutMs: tool.timeoutMs }));
}

// ---------------------------------------------------------------------------------------------------------
// DAS PROTOKOLL: JSON-RPC 2.0, eine Nachricht je Zeile. Der Server führt keinen Zustand: initialize antwortet,
// notifications bleiben stumm, unbekannte Methoden bekommen -32601, ein Array (Batching, 2025-06-18 entfernt)
// bekommt -32600. Eine Antwort des Clients (wir senden keine Requests) bleibt stumm.
// ---------------------------------------------------------------------------------------------------------
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const LATEST: string = PROTOCOL_VERSIONS[0];

type Incoming = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown; result?: unknown; error?: unknown };

function initializeResult(params: unknown): { protocolVersion: string; capabilities: { tools: Record<string, never> };
  serverInfo: { name: string; title: string; version: string } } {
  const asked = typeof (params as { protocolVersion?: unknown } | null)?.protocolVersion === "string"
    ? (params as { protocolVersion: string }).protocolVersion : null;
  return {
    protocolVersion: (PROTOCOL_VERSIONS as readonly string[]).includes(asked ?? "") ? asked! : LATEST,
    capabilities: { tools: {} },
    serverInfo: { name: SELBST_MCP_NAME, title: "Fleet self doors", version: SELBST_MCP_VERSION },
  };
}

async function handle(msg: Incoming): Promise<{ jsonrpc: "2.0"; id: unknown; result?: unknown; error?: { code: number; message: string } } | null> {
  // ein geparster Wert, der kein Objekt ist (null, eine Zahl, ein String), ist keine gültige Anfrage: -32600, id null —
  // die Antwort, die die Spec verlangt, wenn keine id zu erkennen ist. Kein Zugriff auf Felder des Werts, kein Sturz.
  if (msg === null || typeof msg !== "object") return { jsonrpc: "2.0" as const, id: null, error: { code: -32600, message: "invalid request: a line carries one JSON-RPC object" } };
  const isRequest = msg.method !== undefined && "id" in msg && msg.id !== null && msg.id !== undefined;
  const isNotification = msg.method !== undefined && !isRequest;
  if (!isRequest && !isNotification) return null; // a client's response to a request we never sent
  if (isNotification) return null; // notifications/initialized and every other one: stumm
  const id = msg.id;
  if (msg.method === "initialize") return { jsonrpc: "2.0" as const, id, result: initializeResult(msg.params) };
  if (msg.method === "ping") return { jsonrpc: "2.0" as const, id, result: {} };
  if (msg.method === "tools/list") return { jsonrpc: "2.0" as const, id,
    result: { tools: fleetSelbstTools().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } };
  if (msg.method === "tools/call") {
    const p = (msg.params ?? {}) as { name?: unknown; arguments?: unknown };
    if (typeof p.name !== "string") return { jsonrpc: "2.0" as const, id, error: { code: -32602, message: "tools/call needs a tool name" } };
    const out = await runTool(p.name, p.arguments);
    if (!out) return { jsonrpc: "2.0" as const, id, error: { code: -32602, message: `unknown tool: ${p.name}` } };
    return { jsonrpc: "2.0" as const, id, result: out };
  }
  return { jsonrpc: "2.0" as const, id, error: { code: -32601, message: `method not found: ${msg.method}` } };
}

/** One line of stdin → at most one line of stdout, in order. A malformed or failing line answers its JSON-RPC error
 *  and never ends or blocks the server (Prüfer: die Zeile `null` stürzte ihn ab, das folgende ping kam nie). */
async function handleLine(line: string, write: (s: string) => void): Promise<void> {
  const t = line.trim();
  if (t === "") return;
  let msg: unknown;
  try { msg = JSON.parse(t) as unknown; } catch {
    write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })}\n`);
    return;
  }
  try {
    if (Array.isArray(msg)) { // batching was removed in 2025-06-18
      write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batching was removed from the protocol" } })}\n`);
      return;
    }
    const out = await handle(msg as Incoming);
    if (out) write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    // a tool or method that throws answers -32603; the server reads its next line
    write(`${JSON.stringify({ jsonrpc: "2.0", id: (msg as Incoming)?.id ?? null, error: { code: -32603, message: `internal error: ${(e as Error).message}` } })}\n`);
  }
}

export function main(): void {
  console.error(`fleet-self: the Fleet self doors as MCP tools; credentials come from FLEET_SELF_TOKEN and FLEET_SELF_URL in the environment`);
  let chain: Promise<void> = Promise.resolve(); // answers leave in request order
  const rl = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  rl.on("line", (line) => { chain = chain.then(() => handleLine(line, (s) => process.stdout.write(s))); });
  rl.on("close", () => { void chain.then(() => process.exit(0)); });
  process.on("SIGTERM", () => process.exit(0));
}

if (import.meta.main) main();
