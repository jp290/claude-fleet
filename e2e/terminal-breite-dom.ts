// THE TERMINAL STAYS AT THE WIDTH IT IS DRAWN AT, IN A REAL BROWSER (server/fenster-groesse.ts, src/client.ts#Pane.onSize).
// The real client bundle in Chromium against a fixture server that stands in for one seat's tmux window: it keeps the
// window's size, sets it on a connect and on POST /resize the way server.ts does (through the same leaf), and on every
// change redraws the "program": a divider exactly as wide as the window. A terminal whose columns are not the window's
// shows that divider broken or short — what the owner saw on the board.
//   A · two viewers of one seat (1440 desk, 390 phone, one tab each): a viewer that is not the window's size any more
//       takes the window's size and asks nothing back; a press on the other one takes the window back; a viewer that
//       gave way and reconnects does not take it.
//   B · Chat ↔ Terminal with the width limit on, one viewer: switching the view leaves the window's size as it is.
// Driven by e2e/dom.ts; `bun e2e/terminal-breite-dom.ts [shots-dir]` runs it alone and exits 1 on a red claim.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export const TERMINAL_BREITE_CLAIM = {
  a_gibt_nach: "A: a second viewer of another width takes the window; the first viewer's terminal then has exactly the window's columns, and it asks nothing back",
  a_nimmt_zurueck: "A: a press in the first viewer takes the window back to its own size, and the second viewer then has exactly the window's columns",
  a_kein_kampf: "A: a viewer that gave way reconnects without taking the window, and over the whole run the window changed only at the three human acts",
  a_spaeter_akt: "A: a viewer that held the window and lost its line asks for nothing while it is away, even when its box moves, and when it comes back after the other viewer was used it takes that viewer's size and leaves the window as it is",
  a_eigene_antwort: "A: one viewer whose box moves twice more while its answers are on the way (each 750 ms late, longer than its ask debounce) still asks for its last box: the window ends at its fit",
  a_geklemmt: "A: one viewer that asked for fewer rows than the server allows (clamped to 10) has not given way: its next box change is asked for",
  b_ansicht: "B: with the width limit on, four switches between chat and terminal leave the window's size as it was, and the terminal still has exactly the window's columns",
} as const;
export type TerminalBreiteClaim = keyof typeof TERMINAL_BREITE_CLAIM;
export interface TerminalBreiteResult { claims: Record<TerminalBreiteClaim, boolean>; facts: Record<string, unknown> }

interface Leaf {
  tellSize(clients: Iterable<Sock>, cols: number, rows: number, but?: Sock): void;
  connectSetsSize(a: { cols: number; rows: number; force: boolean; passive: boolean; windowCols: number; windowRows: number; others: number }): boolean;
}
interface SockData { page: string; cols: number; rows: number; force: boolean; passive: boolean; push: boolean; share?: string }
interface Sock { data: SockData; send(m: string | Uint8Array): unknown; close(code?: number): unknown }

// the leaf the server decides with; a tree without it (the base of this fix) decides as server.ts did there: a connect of
// another size sets the window, and nobody is told
async function loadLeaf(sourceRoot: string): Promise<Leaf> {
  try { return await import(resolve(sourceRoot, "server/fenster-groesse.ts")) as Leaf; } catch {
    return { tellSize: () => undefined,
      connectSetsSize: (a) => !!a.cols && !!a.rows && (a.force || a.cols !== a.windowCols || a.rows !== a.windowRows) };
  }
}

export async function runTerminalBreiteDom(sourceRoot: string, artifacts?: string): Promise<TerminalBreiteResult> {
  const scratch = resolve(tmpdir(), `fleet-terminal-breite-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  if (artifacts) mkdirSync(artifacts, { recursive: true });
  const leaf = await loadLeaf(sourceRoot);
  const built = await Bun.build({ entrypoints: [resolve(sourceRoot, "src/client.ts")], target: "browser" });
  if (!built.success) { rmSync(scratch, { recursive: true, force: true }); throw new Error(built.logs.join("\n")); }
  const appJs = await built.outputs[0]!.text();
  const indexHtml = readFileSync(resolve(sourceRoot, "public/index.html"), "utf8");

  // ---- the seat: one window, its viewers, what changed it ----
  const win = { cols: 200, rows: 50 };
  // as server.ts: POST /resize clamps; `frameDelay` stands for the round trip a real answer takes; a host in `held`
  // gets no socket (its line is down)
  let frameDelay = 0;
  const held = new Set<string>();
  const clients = new Set<Sock>();
  const changes: { at: number; cols: number; rows: number; by: string; how: string }[] = [];
  const asks: { at: number; page: string; how: string; cols: number; rows: number }[] = [];
  const DIV = "─";
  const screen = () => new TextEncoder().encode(`\x1b[H\x1b[2J${DIV.repeat(win.cols)}\r\n window ${win.cols}x${win.rows}\r\n${DIV.repeat(win.cols)}\r\n`);
  const repaint = () => { for (const c of clients) c.send(screen()); };
  const setWindow = (cols: number, rows: number, by: string, how: string, but?: Sock) => {
    win.cols = cols; win.rows = rows;
    changes.push({ at: Date.now(), cols, rows, by, how });
    if (frameDelay) { const d = frameDelay; setTimeout(() => leaf.tellSize(clients, cols, rows, but), d); }
    else leaf.tellSize(clients, cols, rows, but);
  };
  const now = Date.now();
  const slots = () => Array.from({ length: 16 }, (_, i) => i === 0
    ? { id: 1, cwd: "/fixture/r1", repo: "/fixture/r1", label: "Bauer", openedAt: 1001, lastOutput: now, harness: "claude",
      model: "claude-haiku-5-5", ctx: { usedTokens: 40_000, windowTokens: 200_000, pct: 20 }, git: { branch: "main", dirty: 0, ahead: 0, behind: 0 } }
    : { id: i + 1, cwd: null, label: null, lastOutput: 0 });
  const server = Bun.serve<SockData, never>({
    hostname: "127.0.0.1", port: 0,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const page = (req.headers.get("host") ?? "").split(":")[0]!;
      if (url.pathname === "/ws/1") {
        if (held.has(page)) return new Response("held", { status: 503 });
        const n = (k: string) => Number(url.searchParams.get(k) ?? 0) | 0;
        const data: SockData = { page, cols: n("cols"), rows: n("rows"), force: url.searchParams.get("force") === "1",
          passive: url.searchParams.get("passive") === "1", push: url.searchParams.get("push") === "1" };
        return srv.upgrade(req, { data }) ? undefined : new Response("upgrade failed", { status: 400 });
      }
      if (req.method === "POST" && url.pathname === "/resize") {
        const raw = await req.json() as { cols: number; rows: number };
        const body = { cols: Math.min(300, Math.max(20, raw.cols | 0)), rows: Math.min(200, Math.max(10, raw.rows | 0)) };
        asks.push({ at: Date.now(), page, how: "resize", cols: body.cols, rows: body.rows });
        if (body.cols !== win.cols || body.rows !== win.rows) { setWindow(body.cols, body.rows, page, "resize"); repaint(); }
        return Response.json({ ok: true, cols: body.cols, rows: body.rows });
      }
      if (req.method !== "GET") return Response.json({ ok: true });
      if (url.pathname === "/" ) return new Response(indexHtml, { headers: { "content-type": "text/html" } });
      if (url.pathname === "/app.js") return new Response(appJs, { headers: { "content-type": "text/javascript" } });
      if (url.pathname === "/api/sessions") return Response.json({ now: Date.now(), chips: [], tasks: [], slots: slots(), instance: { name: "mac" }, programs: [] });
      if (url.pathname === "/api/harnesses") return Response.json({ harnesses: [], defaultModel: "claude-haiku-5-5", modelRegistry: [] });
      if (/^\/[\w.-]+\.(css|svg|png|webmanifest|woff2?)$/.test(url.pathname)) {
        const file = Bun.file(resolve(sourceRoot, "public", url.pathname.slice(1)));
        if (await file.exists()) return new Response(file);
      }
      if (url.pathname === "/api/slots/1/transcript") return Response.json({ entries: [], total: 0, source: "fixture.jsonl" });
      return Response.json({ error: "fixture: not served" }, { status: 404 });
    },
    websocket: {
      open(ws) {
        const d = ws.data;
        asks.push({ at: Date.now(), page: d.page, how: d.passive ? "connect-passive" : "connect", cols: d.cols, rows: d.rows });
        const others = [...clients].length;
        clients.add(ws as unknown as Sock);
        if (leaf.connectSetsSize({ cols: d.cols, rows: d.rows, force: d.force, passive: d.passive, windowCols: win.cols, windowRows: win.rows, others })) {
          setWindow(d.cols, d.rows, d.page, "connect", ws as unknown as Sock);
          ws.send(screen());
          for (const c of clients) if (c !== (ws as unknown as Sock)) c.send(screen());
        } else {
          if (d.push && (d.cols !== win.cols || d.rows !== win.rows)) leaf.tellSize([ws as unknown as Sock], win.cols, win.rows);
          ws.send(screen());
        }
      },
      close(ws) { clients.delete(ws as unknown as Sock); },
      message() {},
    },
  });
  const origin = (host: string) => `http://${host}:${server.port}`;

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { server.stop(true); rmSync(scratch, { recursive: true, force: true }); throw new Error("terminal width DOM probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
  const browser = Bun.spawn([executable, "--headless", "--password-store=basic", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    "--remote-debugging-port=0", `--user-data-dir=${scratch}/profile`, "about:blank"], { stdout: "ignore", stderr: "pipe" });
  let socket: WebSocket | undefined;
  try {
    let startupLog = "";
    let startupTimer: ReturnType<typeof setTimeout> | undefined;
    const endpoint = await Promise.race([
      (async () => { for await (const chunk of browser.stderr) { startupLog += new TextDecoder().decode(chunk); const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(startupLog); if (m) return m[1]; }
        throw new Error("browser exited before CDP endpoint: " + startupLog); })(),
      new Promise<never>((_, reject) => { startupTimer = setTimeout(() => reject(new Error("browser CDP startup timeout: " + startupLog)), 45000); }),
    ]).finally(() => clearTimeout(startupTimer));
    socket = new WebSocket(String(endpoint));
    await new Promise<void>((ok, bad) => { socket!.onopen = () => ok(); socket!.onerror = () => bad(new Error("CDP connection failed")); });
    let serial = 0;
    const loaded = new Map<string, () => void>();
    const pending = new Map<number, { ok: (v: Record<string, unknown>) => void; bad: (e: Error) => void }>();
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Record<string, unknown>>((ok, bad) => {
      const id = ++serial;
      const timeout = setTimeout(() => { pending.delete(id); bad(new Error("CDP timeout: " + method)); }, 30000);
      pending.set(id, { ok: (v) => { clearTimeout(timeout); ok(v); }, bad: (e) => { clearTimeout(timeout); bad(e); } });
      socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; error?: unknown; result?: Record<string, unknown>; method?: string; sessionId?: string };
      if (msg.id !== undefined) {
        const waiting = pending.get(msg.id); if (!waiting) return;
        pending.delete(msg.id);
        if (msg.error) waiting.bad(new Error(JSON.stringify(msg.error))); else waiting.ok(msg.result ?? {});
        return;
      }
      if (msg.method === "Page.loadEventFired" && msg.sessionId) { const fire = loaded.get(msg.sessionId); loaded.delete(msg.sessionId); fire?.(); }
      if (msg.method === "Page.javascriptDialogOpening" && msg.sessionId) void send("Page.handleJavaScriptDialog", { accept: false }, msg.sessionId).catch(() => undefined);
    };

    // one viewer: a tab of its own, its own host name so the fixture can tell its asks apart
    const openViewer = async (host: string, width: number, height: number, phone: boolean, store: Record<string, string>) => {
      const targetId = String((await send("Target.createTarget", { url: "about:blank" })).targetId);
      const sid = String((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
      await send("Page.enable", {}, sid); await send("Runtime.enable", {}, sid);
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: phone }, sid);
      if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }, sid);
      await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sid);
      const evaluate = async <T>(expression: string): Promise<T> => {
        const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sid);
        if (r.exceptionDetails) throw new Error("terminal width DOM probe: evaluate failed: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
        return (r.result as { value: T }).value;
      };
      const navigate = async (to: string) => {
        const done = new Promise<void>((ok) => { loaded.set(sid, ok); });
        await send("Page.navigate", { url: to }, sid);
        await Promise.race([done, Bun.sleep(15000)]);
      };
      const wait = async (condition: string, ms = 8000) => evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + ${ms};
        const tick = () => { let v = false; try { v = !!(${condition}); } catch {} if (v) return ok(true); if (Date.now() > until) return ok(false); setTimeout(tick, 20); }; tick(); })`);
      // the board with this store, loaded fresh
      const load = async (with_: Record<string, string>) => {
        await navigate(`${origin(host)}/blank`);
        await evaluate(`(() => { localStorage.clear(); ${Object.entries(with_).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join(" ")} })()`);
        await navigate(`${origin(host)}/`);
        if (!await wait(`document.querySelector('#panes .pane .xterm-screen')`, 15000)) throw new Error(`terminal width DOM probe ${host}: no terminal`);
      };
      await load(store);
      // the terminal's columns as they stand on the screen: the screen's width over one cell's
      const screenPx = () => evaluate<number>(`document.querySelector('#panes .pane .xterm-screen').getBoundingClientRect().width`);
      const press = async () => {
        const at = await evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector('#panes .pane .xterm-screen').getBoundingClientRect();
          return { x: b.left + Math.min(b.width, innerWidth) / 2, y: b.top + 40 }; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 }, sid);
      };
      const shot = async (name: string) => {
        if (!artifacts) return;
        const png = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sid);
        writeFileSync(resolve(artifacts, `${name}.png`), Buffer.from(String(png.data), "base64"));
      };
      // the pane's box changed by the page itself (no human act): the ResizeObserver's way, not a window resize
      const box = (css: string) => evaluate(`(() => { const p = document.querySelector('#panes .pane'); p.style.cssText = ${JSON.stringify(css)}; })()`);
      return { sid, targetId, evaluate, wait, screenPx, press, shot, load, box, leave: () => navigate(`${origin(host)}/blank`) };
    };
    const settle = async (ms = 1400) => { await Bun.sleep(ms); };
    const own = (host: string) => asks.find((a) => a.page === host && a.how.startsWith("connect"))!;
    const facts: Record<string, unknown> = {};
    const claims = {} as Record<TerminalBreiteClaim, boolean>;

    // ---- A · two viewers ----
    const desk = "127.0.0.1", phone = "localhost";
    const view = JSON.stringify({ layout: 1, panes: [1], focused: 0 });
    // a viewer's fit: its last ask so far (the connect, then the settling resize once the page is laid out)
    const fitOf = (host: string) => { const l = asks.filter((x) => x.page === host).at(-1)!; return { cols: l.cols, rows: l.rows }; };
    const deskAt = Date.now();
    const a = await openViewer(desk, 1440, 900, false, { "fleet.view": view, "fleet.board": "0" });
    await settle();
    const aFit = fitOf(desk);
    // a cell's width in this viewer, read while its terminal stands at its own fit
    const aCell = await a.screenPx() / aFit.cols;
    facts.deskFit = aFit;
    const phoneOpenAt = Date.now();
    const b = await openViewer(phone, 390, 844, true, { "fleet.view": view, "fleet.board": "0" });
    await settle(2000);
    const bFit = fitOf(phone);
    const bCell = await b.screenPx() / bFit.cols;
    facts.phoneFit = bFit;
    const colsA = async () => Math.round(await a.screenPx() / aCell);
    const colsB = async () => Math.round(await b.screenPx() / bCell);
    const since = (host: string, at: number) => asks.filter((x) => x.page === host && x.at > at).map((x) => `${x.how} ${x.cols}x${x.rows}`);
    const phoneAt = own(phone).at;
    const afterPhone = { window: `${win.cols}x${win.rows}`, deskCols: await colsA(), deskAsks: since(desk, phoneAt) };
    facts.afterPhone = afterPhone;
    await a.shot("a1-desk-after-phone"); await b.shot("a1-phone");
    claims.a_gibt_nach = win.cols === bFit.cols && win.rows === bFit.rows && afterPhone.deskCols === win.cols && afterPhone.deskAsks.length === 0;

    const pressAt = Date.now();
    await a.press();
    await settle(2000);
    const afterPress = { window: `${win.cols}x${win.rows}`, deskCols: await colsA(), phoneCols: await colsB(), phoneAsks: since(phone, pressAt) };
    facts.afterPress = afterPress;
    await a.shot("a2-desk-after-press"); await b.shot("a2-phone-after-press");
    claims.a_nimmt_zurueck = win.cols === aFit.cols && win.rows === aFit.rows && afterPress.deskCols === win.cols
      && afterPress.phoneCols === win.cols && afterPress.phoneAsks.length === 0;

    // the phone's line drops (the fixture ends its socket) and it comes back on its own
    const dropAt = Date.now();
    for (const c of clients) if (c.data.page === phone) c.close(1011);
    const back = await b.wait(`true`, 10) && await (async () => { const until = Date.now() + 15000;
      while (Date.now() < until) { if (asks.some((x) => x.page === phone && x.at > dropAt && x.how.startsWith("connect"))) return true; await Bun.sleep(50); } return false; })();
    await settle(2000);
    const afterDrop = { back, window: `${win.cols}x${win.rows}`, phoneCols: await colsB(), phoneAsks: since(phone, dropAt) };
    facts.afterDrop = afterDrop;
    await b.shot("a3-phone-after-reconnect");
    facts.changes = changes.map((c) => `${c.how} ${c.by} ${c.cols}x${c.rows}`);
    // the three human acts: the desk opens, the phone opens, the press on the desk. Every change of the window is made
    // by the viewer of the act before it, and the phone's reconnect makes none
    const actor = (at: number) => at >= pressAt ? desk : at >= phoneOpenAt ? phone : at >= deskAt ? desk : "";
    const wrongHands = changes.filter((c) => c.by !== actor(c.at)).map((c) => `${c.how} ${c.by} ${c.cols}x${c.rows}`);
    facts.wrongHands = wrongHands;
    claims.a_kein_kampf = back && wrongHands.length === 0 && !changes.some((c) => c.at > dropAt)
      && win.cols === aFit.cols && win.rows === aFit.rows && afterDrop.phoneCols === win.cols;
    // the phone takes the window, loses its line, and while it is away the desk is used
    const phoneTapAt = Date.now();
    await b.press();
    await settle(2000);
    const phoneHeld = `${win.cols}x${win.rows}`;
    held.add(phone);
    for (const c of clients) if (c.data.page === phone) c.close(1011);
    await settle(600);
    const awayAt = Date.now();
    await b.box("width: 300px; right: auto;");
    await settle(1200);
    const awayAsks = since(phone, awayAt);
    await b.box("");
    const deskAgainAt = Date.now();
    await a.press();
    await settle(1500);
    const releaseAt = Date.now();
    held.delete(phone);
    const phoneBack = await (async () => { const until = Date.now() + 20000;
      while (Date.now() < until) { if (asks.some((x) => x.page === phone && x.at > releaseAt && x.how.startsWith("connect"))) return true; await Bun.sleep(50); } return false; })();
    await settle(2000);
    const late = { phoneHeld, phoneBack, awayAsks, window: `${win.cols}x${win.rows}`, phoneCols: await colsB(), deskCols: await colsA(),
      changes: changes.filter((c) => c.at > releaseAt).map((c) => `${c.how} ${c.by} ${c.cols}x${c.rows}`) };
    facts.late = late;
    await b.shot("a4-phone-back-after-desk");
    claims.a_spaeter_akt = phoneHeld === `${bFit.cols}x${bFit.rows}` && phoneBack && awayAsks.length === 0 && late.changes.length === 0
      && win.cols === aFit.cols && win.rows === aFit.rows && late.phoneCols === win.cols && late.deskCols === win.cols;
    void phoneTapAt; void deskAgainAt;
    await b.leave();
    await Bun.sleep(300);

    // ---- B · chat <-> terminal, width limit on, one viewer (the desk's tab, loaded again) ----
    const solo = desk;
    const c = a;
    await c.load({ "fleet.view": view, "fleet.board": "0", "fleet.termlimit": "1" });
    await settle(2000);
    const cFit = fitOf(solo);
    const cCell = await c.screenPx() / cFit.cols;
    const before = `${win.cols}x${win.rows}`;
    const changesBefore = changes.length;
    const switchAt = Date.now();
    await c.shot("b0-terminal");
    const toggle = `document.querySelector('#panes .pane .viewtoggle').click()`;
    const viewOf = `document.querySelector('#panes .pane').classList.contains('chat') ? 'chat' : 'term'`;
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await c.evaluate(toggle);
      await settle(1200);
      seen.push(`${await c.evaluate<string>(viewOf)} ${win.cols}x${win.rows}`);
      if (i === 0) await c.shot("b1-chat");
    }
    await settle(800);
    await c.shot("b2-terminal-again");
    const afterSwitch = { fit: cFit, before, seen, after: `${win.cols}x${win.rows}`, termCols: Math.round(await c.screenPx() / cCell),
      changes: changes.slice(changesBefore).map((x) => `${x.how} ${x.by} ${x.cols}x${x.rows}`), asks: since(solo, switchAt) };
    facts.afterSwitch = afterSwitch;
    // ---- one viewer, its own answer late: the box moves again while the answer is on the way ----
    const lastAsk = () => asks.filter((x) => x.page === solo && x.how === "resize").at(-1);
    const askAfter = async (at: number, ms = 4000) => { const until = Date.now() + ms;
      while (Date.now() < until) { const l = lastAsk(); if (l && l.at > at) return l; await Bun.sleep(20); } return null; };
    frameDelay = 750;
    const moveAt = Date.now();
    await c.box("width: 600px; right: auto;");
    const firstAsk = await askAfter(moveAt);
    const secondAt = Date.now();
    await c.box("width: 450px; right: auto;");
    await askAfter(secondAt);
    const thirdAt = Date.now();
    await c.box("width: 350px; right: auto;");
    await settle(3500);
    const finalFit = await c.evaluate<number>(`Math.round(document.querySelector('#panes .pane').getBoundingClientRect().width)`);
    const ownAns = { firstAsk: firstAsk && `${firstAsk.cols}x${firstAsk.rows}`, last: lastAsk() && `${lastAsk()!.cols}x${lastAsk()!.rows}`,
      window: `${win.cols}x${win.rows}`, termCols: Math.round(await c.screenPx() / cCell), paneWidth: finalFit };
    facts.ownAnswer = ownAns;
    const askedLastBox = (lastAsk()?.at ?? 0) > thirdAt;
    facts.ownAnswerLastBoxAsked = askedLastBox;
    claims.a_eigene_antwort = !!firstAsk && askedLastBox && ownAns.window === ownAns.last && ownAns.termCols === win.cols;
    frameDelay = 0;
    const resetAt = Date.now();
    await c.box("");
    // the box back at its fit asks once; the low box waits for that ask, or a loaded host lands it after lowAt and it reads as the
    // low box's ask (nightly 5.12. on the helper: lowAsk 109x54, the 109x10 ask came after it)
    await askAfter(resetAt);
    await settle(800);
    // ---- one viewer, rows below the server's floor ----
    const lowAt = Date.now();
    await c.box("height: 90px; bottom: auto;");
    const lowAsk = await askAfter(lowAt);
    await settle(1200);
    const backAt = Date.now();
    await c.box("");
    const backAsk = await askAfter(backAt, 3000);
    await settle(800);
    facts.clamped = { lowAsk: lowAsk && `${lowAsk.cols}x${lowAsk.rows}`, backAsk: backAsk && `${backAsk.cols}x${backAsk.rows}`, window: `${win.cols}x${win.rows}`,
      asks: asks.filter((x) => x.page === solo && x.at > resetAt).map((x) => `+${x.at - resetAt}ms ${x.how} ${x.cols}x${x.rows}`), lowAt: lowAt - resetAt, backAt: backAt - resetAt };
    claims.a_geklemmt = !!lowAsk && lowAsk.rows === 10 && !!backAsk && backAsk.rows > 10 && win.rows === backAsk.rows;

    claims.b_ansicht = seen.length === 4 && seen[0]!.startsWith("chat") && seen[3]!.startsWith("term")
      && afterSwitch.changes.length === 0 && afterSwitch.after === before && afterSwitch.termCols === Number(afterSwitch.after.split("x")[0]);
    return { claims, facts };
  } finally {
    socket?.close();
    browser.kill();
    await browser.exited.catch(() => undefined);
    server.stop(true);
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "..");
  const result = await runTerminalBreiteDom(root, process.argv[2]);
  let red = 0;
  for (const [k, text] of Object.entries(TERMINAL_BREITE_CLAIM)) {
    const ok = result.claims[k as TerminalBreiteClaim];
    if (!ok) red++;
    console.log(`${ok ? "PASS" : "FAIL"} terminal width DOM: ${text}`);
  }
  console.log(JSON.stringify(result.facts));
  process.exit(red ? 1 : 0);
}
