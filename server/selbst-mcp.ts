// DIE FLEET-SELBST-TÜREN ALS MCP-WERKZEUGE (Strang „fleet-self als MCP“, Richtung Schritt 13: kein Token in einer
// Prozesszeile; Schritt 3: ein Sitz findet seine Türen). Ein kleiner stdio-MCP-Server, den ein Harness als Kind startet:
// vierzehn Werkzeuge, jedes ruft GENAU die bestehende Selbst-Tür (docs/self-api.md) und gibt ihre Antwort wörtlich zurück,
// auch eine Abweisung. Der Server hat keine Rechte eigener Art — die Tür bleibt der Ort, an dem geprüft wird.
// DAS TOKEN: der Server liest FLEET_SELF_TOKEN und FLEET_SELF_URL aus seiner eigenen Umgebung (die Pane exportiert beide,
// server/selbst-zeile.ts#selfExport; agy zieht sein Kind hinter dem Zaun auf, server.ts#AGY_HARNESS). Es steht so nie in
// einer Kommandozeile, nie in einer Werkzeugantwort, nie in einem Log — dieser Server schreibt außer JSON-RPC-Antworten
// auf stdout nichts und auf stderr nur Zeilen ohne Werte.
// DAS PROTOKOLL: JSON-RPC 2.0 über stdio, eine Nachricht je Zeile, keine eingebetteten Newlines, nichts auf stdout, was
// keine MCP-Nachricht ist (Spec 2025-06-18, basic/transports). Batching ist in 2025-06-18 entfernt; ein Array auf der
// Zeile bekommt -32600. Ohne neue Abhängigkeit: Bun, node:readline, node:fs und die Pfadregel der Tür (server/seiten-dateien.ts).
// VERDRAHTUNG: fleetSelbstEintrag baut den einen Server-Eintrag, den jede Harness-Konfiguration trägt (agy: die eigene
// mcp_config.json im Sitz-Zustand, server/agy-zustand.ts; Claude: dasselbe --mcp-config wie die Packs der Gründung;
// Codex: -c-Overrides auf der Zeile). Für agy gilt er beim Start (der Zaun trägt die Umgebung weiter, agentEnv false
// heißt nur, dass pi seine Variable nicht mitkommt); für Claude und Codex nur auf Wunsch der Öffnerin — ihre Wahl, die
// `weglassen.mcp` nennt, gilt als das Verlangen, und `fleet-self` in der Liste nimmt ihn wieder heraus. Vorgabe wird das
// erst, wenn der Start gemessen ist.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { DATEI_GRENZEN, dateiPfad } from "./seiten-dateien";

/** Der Name des Servers in jeder Harness-Konfiguration; die Werkzeuge heißen `<harness>_fleet-self_<tool>`. */
export const SELBST_MCP_NAME = "fleet-self";
export const SELBST_MCP_VERSION = "2.0.0";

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
/** Event-Ids, wie die Tür sie routet (server.ts `/^\/api\/self\/events\/([a-z0-9]+)\/ack$/`), mit Längendeckel. */
const EVENT_ID_RE = /^[a-z0-9]{1,64}$/;
/** Die vier Lese-Türen von `inspect`, ein festes Enum: kein freier Pfad erreicht den fetch. */
const INSPECT_PATHS = { overview: "/api/self/overview", constellation: "/api/self/constellation", harnesses: "/api/self/harnesses", branch: "/api/self/branch" } as const;

type Args = Record<string, unknown>;
/** Was ein Werkzeug an der Tür verlangt: Methode, Pfad, Body (JSON oder Bytes). Oder eine Absage VOR dem fetch, wenn ein
 *  Argument keinen sicheren Pfad ergäbe — Routing-Korrektheit, keine Rechteprüfung. */
type Anfrage = { method: "GET" | "POST" | "PUT" | "DELETE"; path: string; body?: unknown; bytes?: Uint8Array<ArrayBuffer> } | { refuse: string };

interface SelbstTool {
  readonly name: string; readonly description: string;
  readonly inputSchema: { readonly type: "object"; readonly properties?: Record<string, unknown>; readonly required?: readonly string[]; readonly additionalProperties?: boolean };
  readonly timeoutMs: number;
  readonly request: (a: Args) => Anfrage | Promise<Anfrage>;
}

const post = (path: string) => (a: Args): Anfrage => ({ method: "POST", path, body: a }); // die Tür prüft die Schlüssel selbst, mit eigenen 400s im Wortlaut
const without = (a: Args, ...keys: string[]): Args => Object.fromEntries(Object.entries(a).filter(([k]) => !keys.includes(k)));
const OBJ = { type: "object" } as const, STR = { type: "string" } as const, INT1 = { type: "integer", minimum: 1 } as const;

/** Eine Datei für `page put_file` lesen: nur unter `root`, dem Ordner, den Fleet für den Sitz führt (`cwd` aus GET
 *  /api/self — nicht der Ordner, in dem der Harness diesen Server startete: der ist in agy sein Zustand, anderswo
 *  ungewiss), nach Auflösung aller Symlinks, kein Segment mit Punkt vorn (.env, .git, .ssh), eine
 *  reguläre Datei, die Größe geprüft, BEVOR ein Byte gelesen wird (64 MiB, der Deckel der Tür). Jede Absage ist ein Satz ohne Sturz. */
export function readSeatFile(fromFile: string, root: string): { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; error: string } {
  let realRoot: string, real: string;
  try { realRoot = realpathSync(root); } catch { return { ok: false, error: `this server's folder ${root} cannot be resolved` }; }
  try { real = realpathSync(resolve(realRoot, fromFile)); } catch { return { ok: false, error: `fromFile ${fromFile} does not exist under ${realRoot}` }; }
  const rel = relative(realRoot, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel))
    return { ok: false, error: `fromFile must lie inside this seat's folder ${realRoot} (after symlinks); ${fromFile} does not` };
  if (rel.split(sep).some((seg) => seg.startsWith(".")))
    return { ok: false, error: "fromFile may not name a hidden file or pass through a hidden folder (a segment starting with a dot)" };
  let st: ReturnType<typeof statSync>;
  try { st = statSync(real); } catch (e) { return { ok: false, error: `fromFile cannot be read: ${(e as Error).message}` }; }
  if (!st.isFile()) return { ok: false, error: `fromFile ${fromFile} is not a regular file` };
  if (st.size > DATEI_GRENZEN.file) return { ok: false, error: `fromFile has ${st.size} bytes, the door takes at most ${DATEI_GRENZEN.file}` };
  // read through ONE descriptor that follows no symlink and never blocks (a FIFO swapped in opens at once), and only
  // when it is the very file looked at above (device and inode: a folder swapped for a symlink in between is refused);
  // never more than the size checked plus one byte, so a file grown after the look is refused, not read past the cap
  let fd: number | null = null;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const fst = fstatSync(fd);
    if (!fst.isFile() || fst.dev !== st.dev || fst.ino !== st.ino) return { ok: false, error: "fromFile changed while it was opened — nothing was sent" };
    const size = fst.size;
    if (size > DATEI_GRENZEN.file) return { ok: false, error: `fromFile has ${size} bytes, the door takes at most ${DATEI_GRENZEN.file}` };
    const buf = new Uint8Array(size + 1);
    let n = 0, got = 0;
    while (n < buf.length && (got = readSync(fd, buf, n, buf.length - n, n)) > 0) n += got;
    if (n > size) return { ok: false, error: "fromFile grew while it was read — nothing was sent" };
    return { ok: true, bytes: buf.slice(0, n) };
  } catch (e) {
    return { ok: false, error: `fromFile cannot be read: ${(e as Error).message}` };
  } finally { if (fd !== null) closeSync(fd); }
}

/** Der Pfad einer Seitendatei, nach der Regel der Tür selbst (server/seiten-dateien.ts#dateiPfad) und ohne `%`: kein
 *  Escape erreicht die URL, jedes Segment ist Buchstaben, Ziffern, `.`, `_`, `-` ohne Punkt vorn. */
function pagePath(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || raw === "") return { ok: false, error: "path names the file beside your page, like sheet.md or viewer/index.html" };
  if (/[%?#\\]/.test(raw)) return { ok: false, error: "path may not carry %, ?, # or \\ — segments of letters, digits, ., _ and - only" };
  const p = dateiPfad(raw);
  return p.ok ? { ok: true, value: p.value.join("/") } : { ok: false, error: p.error };
}

/** Der Ordner des Sitzes, wie die Tür ihn führt (GET /api/self → cwd); kann die Tür ihn nicht nennen, ihr Wortlaut. */
async function seatFolder(): Promise<{ ok: true; value: string } | { ok: false; error: string }> {
  const r = await callDoor({ method: "GET", path: "/api/self", timeoutMs: 30_000 });
  if (r.isError) return { ok: false, error: r.text };
  let cwd: unknown;
  try { cwd = (JSON.parse(r.text) as { cwd?: unknown }).cwd; } catch { /* not JSON */ }
  return typeof cwd === "string" && isAbsolute(cwd) ? { ok: true, value: cwd } : { ok: false, error: "GET /api/self names no folder for this seat, so no file of it is read" };
}

async function pageRequest(a: Args): Promise<Anfrage> {
  const action = a.action ?? "get";
  if (action === "get") return { method: "GET", path: "/api/self/seite" };
  if (action === "put") return a.page !== null && typeof a.page === "object" && !Array.isArray(a.page)
    ? { method: "PUT", path: "/api/self/seite", body: a.page } : { refuse: "action put needs page: the page object {title, note?, sections: [...]}" };
  if (action !== "put_file" && action !== "delete_file") return { refuse: "action is one of get, put, put_file, delete_file" };
  const p = pagePath(a.path);
  if (!p.ok) return { refuse: p.error };
  const path = `/api/self/seite/dateien/${p.value}`;
  if (action === "delete_file") return { method: "DELETE", path };
  if ((a.fromFile === undefined) === (a.content === undefined)) return { refuse: "put_file takes exactly one of fromFile (a file in your folder) or content (text)" };
  if (a.content !== undefined) return typeof a.content === "string"
    ? { method: "PUT", path, bytes: new TextEncoder().encode(a.content) } : { refuse: "content is the file's text" };
  if (typeof a.fromFile !== "string" || a.fromFile === "") return { refuse: "fromFile is a path in your folder" };
  const root = await seatFolder();
  if (!root.ok) return { refuse: root.error };
  const f = readSeatFile(a.fromFile, root.value);
  return f.ok ? { method: "PUT", path, bytes: f.bytes } : { refuse: f.error };
}

function endSeatRequest(a: Args): Anfrage {
  const hasSlot = a.slot !== undefined;
  if (hasSlot === (a.self === true)) return { refuse: "end_seat takes exactly one of slot (a seat you opened) or self:true (your own session)" };
  if (!hasSlot) return { method: "POST", path: "/api/self/retire", body: {} };
  if (typeof a.slot !== "number" || !Number.isSafeInteger(a.slot) || a.slot < 1) return { refuse: "slot is a whole number from 1" };
  return { method: "POST", path: `/api/self/seats/${a.slot}/end`, body: a.openedAt === undefined ? {} : { openedAt: a.openedAt } };
}

function einrichtenRequest(a: Args): Anfrage {
  if (a.action !== undefined && a.action !== "get" && a.action !== "set") return { refuse: "action is one of get, set" };
  const body = without(a, "action");
  if (a.action === "get" || (a.action === undefined && Object.keys(body).length === 0)) return { method: "GET", path: "/api/self/einrichten" };
  return { method: "POST", path: "/api/self/einrichten", body };
}

function watchRequest(a: Args): Anfrage {
  const action = a.action ?? "watch";
  if (action === "watch") {
    const body = without(a, "action", "eventId");
    return { method: "POST", path: "/api/self/watch", body: body.idleSec === undefined ? { ...body, idleSec: 0 } : body };
  }
  if (action !== "ack" && action !== "read") return { refuse: "action is one of watch, ack, read" };
  if (typeof a.eventId !== "string" || !EVENT_ID_RE.test(a.eventId)) return { refuse: `eventId must match ${EVENT_ID_RE.source}` };
  return action === "ack" ? { method: "POST", path: `/api/self/events/${a.eventId}/ack`, body: {} } : { method: "GET", path: `/api/self/events/${a.eventId}` };
}

/** Die vierzehn Werkzeuge: Status, Post lesen, Post senden, Übergabe schreiben, Nachfolge, Sitz öffnen, ein Pack leihen —
 *  und hinzu (v2) die Lese-Türen, ein Kind beenden, die eigene Seite, ein Watch, und (v3) die Vorgängerin lesen, das eigene Setup einrichten, ein Pack schreiben. Jedes ruft GENAU eine bestehende
 *  Selbst-Tür; keins trägt ein Recht. Beschreibungen samt Feldbeschreibungen zusammen unter 4 KB
 *  (server/selbst-mcp.test.ts hält das fest). Die POST-Schemas nennen die tragenden Felder und lassen jedes weitere
 *  Feld der Tür durch (additionalProperties). */
export function fleetSelbstTools(): readonly SelbstTool[] {
  return [
    {
      name: "status", timeoutMs: 30_000,
      description: "Read your Fleet position (GET /api/self): role, receiver, lineage, standing handover, and what waits on you. Takes no arguments.",
      inputSchema: { type: "object", properties: {} },
      request: () => ({ method: "GET", path: "/api/self" }),
    },
    {
      name: "read_messages", timeoutMs: 30_000,
      description: "Read your Fleet mailbox (GET /api/self/messages). unread:true asks for unread mail only; default is everything addressed to you. markRead:true returns your unread mail and marks exactly that read.",
      inputSchema: { type: "object", properties: { unread: { type: "boolean", description: "only unread mail" }, markRead: { type: "boolean", description: "unread mail, marked read" } } },
      request: (a) => ({ method: "GET", path: `/api/self/messages${a.markRead === true ? "?unread=1&read=1" : a.unread === true ? "?unread=1" : ""}` }),
    },
    {
      name: "send_message", timeoutMs: 60_000, request: post("/api/self/messages"),
      description: "Send a Fleet message (POST /api/self/messages). Give the door's body as arguments: to (an address object), payload, idempotencyKey, optional replyTo. A refusal comes back in the door's own words.",
      inputSchema: { type: "object", additionalProperties: true, required: ["to", "payload", "idempotencyKey"],
        properties: { to: { ...OBJ, description: '{"kind":"session","slot":6} or {"kind":"role","role":"orchestrator"}', properties: { kind: STR, slot: INT1, role: STR } },
          payload: { ...OBJ, description: '{"kind":"text","text":"…"}', properties: { kind: STR, text: STR } }, idempotencyKey: { ...STR, description: "new per message" }, replyTo: STR } },
    },
    {
      name: "write_handover", timeoutMs: 30_000, request: post("/api/self/handover"),
      description: "Write your standing handover (POST /api/self/handover): intent (free text, what holds) or pointer (a dated, tracked file path#anchor). Overwrites the previous one.",
      inputSchema: { type: "object", additionalProperties: true, properties: { intent: STR, pointer: STR } },
    },
    {
      name: "succeed", timeoutMs: 600_000, request: post("/api/self/succeed"),
      description: "Hand your seat to a successor (POST /api/self/succeed): intent names what holds, optional label, carry, model, effort. This ends your session — call it only when your work stands at a good point.",
      inputSchema: { type: "object", additionalProperties: true, properties: { intent: STR, label: STR, carry: STR, model: STR, effort: STR } },
    },
    {
      name: "open_seat", timeoutMs: 120_000, request: post("/api/self/seats/open"),
      description: "Open a new seat in a folder (POST /api/self/seats/open). Give the door's body as arguments: cwd required, plus the fields below and the door's others. Library packs go in bibliothek — never packs, which here is the founding-plan field; mixing them up answers 400 naming bibliothek. The door refuses what you may not pass, in its own words. Borrow setting-up-agents before your first open.",
      inputSchema: { type: "object", additionalProperties: true, required: ["cwd"],
        properties: { cwd: STR, harness: STR, model: STR, effort: STR, purpose: STR, goal: STR, label: STR, role: STR,
          bibliothek: { type: "array", items: STR, description: "library packs for its start (never packs)" },
          rechte: { type: "object", description: "the child's rights" }, subagents: { type: "array", items: STR, description: "subagent role ids, [] for none" } } },
    },
    {
      name: "borrow_pack", timeoutMs: 60_000,
      description: "Borrow a context pack by id (GET /api/self/context/<id>): id like who-it-is-for. The pack text comes back with its sources; a refusal names the rule.",
      inputSchema: { type: "object", properties: { id: { type: "string", pattern: PACK_ID_RE.source } }, required: ["id"] },
      request: (a) => typeof a.id === "string" && PACK_ID_RE.test(a.id) ? { method: "GET", path: `/api/self/context/${a.id}` }
        : { refuse: `id must match ${PACK_ID_RE.source} — it names one path segment of GET /api/self/context/<id>` },
    },
    {
      name: "inspect", timeoutMs: 30_000,
      description: "Read what runs around you (GET /api/self/<what>): overview (your line's seats: state, waits, context fill), constellation (who opened you, whom you opened, their addresses), harnesses (models and effort per harness, before open_seat), branch (your worktree branch and its check).",
      inputSchema: { type: "object", properties: { what: { type: "string", enum: Object.keys(INSPECT_PATHS) } }, required: ["what"] },
      request: (a) => typeof a.what === "string" && Object.hasOwn(INSPECT_PATHS, a.what)
        ? { method: "GET", path: INSPECT_PATHS[a.what as keyof typeof INSPECT_PATHS] } : { refuse: `what is one of ${Object.keys(INSPECT_PATHS).join(", ")}` },
    },
    {
      name: "end_seat", timeoutMs: 120_000, request: endSeatRequest,
      description: "End a seat you opened (POST /api/self/seats/<slot>/end, optional openedAt from its open), or your own session with self:true (POST /api/self/retire). Exactly one of the two.",
      inputSchema: { type: "object", properties: { slot: INT1, openedAt: { type: "integer" }, self: { type: "boolean" } } },
    },
    {
      name: "page", timeoutMs: 120_000, request: pageRequest,
      description: "Your page for the person (/api/self/seite): get; put with page {title, sections}; put_file with path and fromFile (a file in your folder, sent as bytes) or content; delete_file with path. Borrow fleet-doors-tools for the page's shape.",
      inputSchema: { type: "object", required: ["action"], properties: { action: { type: "string", enum: ["get", "put", "put_file", "delete_file"] },
        page: { ...OBJ, properties: { title: STR, note: STR, sections: { type: "array", items: { ...OBJ, properties: { title: STR } } } } }, path: STR, fromFile: STR, content: STR } },
    },
    {
      name: "watch", timeoutMs: 30_000, request: watchRequest,
      description: "Wait on a completion fact (POST /api/self/watch): kind lane, merge, audit, deploy or job, plus target and the door's fields; idleSec defaults to 0. ack (POST /api/self/events/<id>/ack) or read an event you got: action with eventId. Ack what you read.",
      inputSchema: { type: "object", additionalProperties: true, properties: { action: { type: "string", enum: ["watch", "ack", "read"] },
        kind: STR, target: { ...STR, description: "slot, or job id" }, idleSec: { type: "integer", minimum: 0 }, eventId: { type: "string", pattern: EVENT_ID_RE.source } } },
    },
    // Succession grounding and self-setup doors so fenced seats can read their predecessor, write packs and configure their successor without shell HTTP.
    {
      name: "vorgaengerin", timeoutMs: 30_000,
      description: "Read your predecessor's last two large answers (GET /api/self/vorgaengerin), with ts and handoverWrittenAt. Takes no arguments.",
      inputSchema: { type: "object", properties: {} },
      request: () => ({ method: "GET", path: "/api/self/vorgaengerin" }),
    },
    {
      name: "einrichten", timeoutMs: 30_000, request: einrichtenRequest,
      description: "Read or set your successor's setup (/api/self/einrichten): action get (or empty) reads current/next setup and borrowed packs; set (or fields below) updates purpose, packs, ohne, subagents, optional wann, why.",
      inputSchema: { type: "object", additionalProperties: true, properties: { action: { type: "string", enum: ["get", "set"] },
        purpose: { description: "text or null" }, packs: { type: "array" }, ohne: { type: "array", items: STR },
        subagents: { description: "role ids or null" }, wann: STR, why: STR } },
    },
    {
      name: "write_pack", timeoutMs: 30_000, request: post("/api/self/packs"),
      description: "Write or update a context pack of your own (POST /api/self/packs): id (kebab-id), useWhen (one line), text (markdown), optional why, personal.",
      inputSchema: { type: "object", additionalProperties: true, required: ["id", "useWhen", "text"],
        properties: { id: STR, useWhen: STR, text: STR, why: STR, personal: { type: "boolean" } } },
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------
// DIE TÜR RUFT DER SERVER; DER SERVER ENTSCHEIDET NICHTS. Die Antwort (auch 401/409/404) geht wörtlich zurück.
// ---------------------------------------------------------------------------------------------------------
interface TuerAntwort { readonly status: number; readonly text: string; readonly isError: boolean }

async function callDoor(o: { method: string; path: string; body?: unknown; bytes?: Uint8Array<ArrayBuffer>; timeoutMs: number }): Promise<TuerAntwort> {
  const token = process.env.FLEET_SELF_TOKEN ?? "";
  const url = (process.env.FLEET_SELF_URL ?? "").replace(/\/+$/, "");
  if (!token || !url) return { status: 0, isError: true, text: "FLEET_SELF_TOKEN and FLEET_SELF_URL are missing from this seat's environment; the MCP server carries no credential of its own." };
  const json = o.body !== undefined && o.bytes === undefined;
  let res: Response;
  try {
    res = await fetch(`${url}${o.path}`, {
      method: o.method,
      headers: { "x-fleet-self-token": token, ...(json ? { "content-type": "application/json" } : o.bytes ? { "content-type": "application/octet-stream" } : {}) },
      body: o.bytes ?? (json ? JSON.stringify(o.body) : undefined),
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
  // a redirect is no answer of this door (the header never follows it), so a 3xx counts as an error like a 4xx
  if (text === "") return { status: res.status, isError: res.status >= 300, text: `fleet door answered HTTP ${res.status} with no body` };
  return { status: res.status, text, isError: res.status >= 300 };
}

function toolResult(answer: TuerAntwort): { content: { type: "text"; text: string }[]; isError: boolean; structuredContent?: unknown } {
  let structured: unknown;
  try { structured = JSON.parse(answer.text) as unknown; } catch { /* the door's words are not JSON */ }
  return {
    content: [{ type: "text", text: answer.text }],
    isError: answer.isError,
    // structuredContent is an object in MCP 2025-06-18: an array or a bare value stays in the text alone
    ...(structured !== null && typeof structured === "object" && !Array.isArray(structured) && !answer.isError ? { structuredContent: structured } : {}),
  };
}

async function runTool(name: string, args: unknown): Promise<{ content: { type: "text"; text: string }[]; isError: boolean; structuredContent?: unknown } | null> {
  const tool = fleetSelbstTools().find((t) => t.name === name);
  if (!tool) return null;
  const a = (args === null || args === undefined || typeof args !== "object" || Array.isArray(args) ? {} : args) as Args;
  const r = await tool.request(a);
  if ("refuse" in r) return { content: [{ type: "text", text: r.refuse }], isError: true };
  return toolResult(await callDoor({ ...r, timeoutMs: tool.timeoutMs }));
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
