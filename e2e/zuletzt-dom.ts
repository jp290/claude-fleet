// WHO SAT LAST ON A FREE PLACE, IN A REAL BROWSER (src/zuletzt.ts; e2e/zuletzt.ts holds the server half). The real client bundle behind a
// fixture origin (as e2e/uebergabe.ts): the line on the free place, the read-only sheet, the price before a start again and the one write
// it makes, at 1440×900 and in the phone's drawer at 390×844. No instance and no harness import: it reads nothing but the bundle and the
// page. Driven by e2e/dom.ts; FLEET_E2E_ZULETZT_SHOTS names a folder for its pictures.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

// ---- THE DOM: the real bundle behind a fixture origin ----
export interface ZuletztDomResult { width: number; height: number; claims: Record<string, boolean>; facts: Record<string, unknown> }
export const ZULETZT_CLAIM = {
  zeile: "a free place whose last seat ended inside the window keeps „free · start a session“ and shows exactly one more line: its name, „ended 2 h ago“ and „read“; a free place without one shows nothing more",
  lesen: "„read“ opens a sheet with its name, „ended 2 h ago · read only“ and „start again“, its messages as the chat sets them and its tool calls as one quiet line; Esc closes it",
  preis: "„start again“ first names the price (its size in tokens and the cold cache) and writes nothing; „start“ makes the one owner write POST …/last-seat/resume and closes the sheet",
  passt: "the line is one line UNDER „free · start a session“, which stays whole (not cut to „f…“), inside the bar, nothing runs over sideways",
} as const;

export async function runZuletztDom(sourceRoot: string, artifacts?: string): Promise<ZuletztDomResult[]> {
  const scratch = resolve(tmpdir(), `fleet-zuletzt-dom-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  if (artifacts) mkdirSync(artifacts, { recursive: true });
  const built = await Bun.build({ entrypoints: [resolve(sourceRoot, "src/client.ts")], target: "browser" });
  if (!built.success) { rmSync(scratch, { recursive: true, force: true }); throw new Error(built.logs.join("\n")); }
  const appJs = await built.outputs[0]!.text();
  const indexHtml = readFileSync(resolve(sourceRoot, "public/index.html"), "utf8");
  const SLOT = 3, MIN = 60_000;
  const now = Date.now();
  const writes: { method: string; path: string }[] = [];
  const slots = () => Array.from({ length: 16 }, (_, i) => {
    const id = i + 1;
    if (id <= 2) return { id, cwd: `/fixture/r${id}`, repo: `/fixture/r${id}`, label: id === 1 ? "Orchestrator" : "Bauer", openedAt: 1000 + id,
      lastOutput: now - id * MIN, model: "claude-opus-5-5[1m]", ctx: { usedTokens: 40_000, windowTokens: 1_000_000, pct: 4 }, git: { branch: "main", dirty: 0, ahead: 0, behind: 0 } };
    return { id, cwd: null, label: null, lastOutput: 0, ...(id === SLOT ? { lastSeat: { name: "Super FleetBot", endedAt: now - 2 * 60 * MIN } } : {}) };
  });
  const transcript = { entries: [
    { n: 0, role: "user", ts: new Date(now - 3 * 60 * MIN).toISOString(), blocks: [{ t: "text", text: "Was stand am Ende im Sitz?" }] },
    { n: 1, role: "assistant", ts: new Date(now - 3 * 60 * MIN).toISOString(), blocks: [{ t: "tool", text: "", name: "Bash" }, { t: "tool", text: "", name: "Read" }] },
    { n: 2, role: "assistant", ts: new Date(now - 2 * 60 * MIN).toISOString(), blocks: [{ t: "text", text: "The **last** answer of the seat." }] },
  ], total: 3, source: "fixture.jsonl" };
  const info = { slot: SLOT, name: "Super FleetBot", endedAt: now - 2 * 60 * MIN, tokens: 182_400, windowTokens: 1_000_000, cache: "cold", readable: true, resume: { ok: true } };

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("zuletzt DOM probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
  const browser = Bun.spawn([executable, "--headless", "--password-store=basic", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking",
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
    let serial = 0, sessionId: string | undefined;
    let loaded: (() => void) | null = null;
    const pending = new Map<number, { ok: (v: Record<string, unknown>) => void; bad: (e: Error) => void }>();
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((ok, bad) => {
      const id = ++serial;
      const timeout = setTimeout(() => { pending.delete(id); bad(new Error("CDP timeout: " + method)); }, 30000);
      pending.set(id, { ok: (v) => { clearTimeout(timeout); ok(v); }, bad: (e) => { clearTimeout(timeout); bad(e); } });
      socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const reply = (requestId: string, status: number, body: string, type = "application/json") =>
      send("Fetch.fulfillRequest", { requestId, responseCode: status, responseHeaders: [{ name: "content-type", value: type }],
        body: Buffer.from(body).toString("base64") }).catch(() => undefined);
    const json = (requestId: string, value: unknown, status = 200) => reply(requestId, status, JSON.stringify(value));
    socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; error?: unknown; result?: Record<string, unknown>; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) {
        const waiting = pending.get(msg.id); if (!waiting) return;
        pending.delete(msg.id);
        if (msg.error) waiting.bad(new Error(JSON.stringify(msg.error))); else waiting.ok(msg.result ?? {});
        return;
      }
      if (msg.method === "Page.loadEventFired") { const fire = loaded; loaded = null; fire?.(); return; }
      if (msg.method === "Page.javascriptDialogOpening") { void send("Page.handleJavaScriptDialog", { accept: false }).catch(() => undefined); return; }
      if (msg.method !== "Fetch.requestPaused" || !msg.params) return;
      const { requestId, request } = msg.params as { requestId: string; request: { url: string; method: string } };
      const p = new URL(request.url).pathname;
      if (request.method !== "GET") {
        if (p.includes("/last-seat")) writes.push({ method: request.method, path: p });
        return void json(requestId, p === `/api/slots/${SLOT}/last-seat/resume` ? { ok: true, slot: SLOT, resumed: "fixture" } : { ok: true });
      }
      if (p === "/" || p === "/blank") return void reply(requestId, 200, p === "/" ? indexHtml : "<!doctype html><title>blank</title>", "text/html");
      if (p === "/app.js") return void reply(requestId, 200, appJs, "text/javascript");
      if (p === "/api/sessions") return void json(requestId, { now: Date.now(), chips: [], tasks: [], slots: slots(), instance: { name: "mac" }, programs: [] });
      if (p === `/api/slots/${SLOT}/last-seat`) return void json(requestId, info);
      if (p === `/api/slots/${SLOT}/last-seat/transcript`) return void json(requestId, new URL(request.url).searchParams.get("after") === "0" ? transcript : { entries: [], total: 3, source: "fixture.jsonl" });
      return void json(requestId, { error: "fixture: not served" }, 404);
    };
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("zuletzt DOM probe: evaluate failed: " + expression.replace(/\s+/g, " ").slice(0, 120));
      return (r.result as { value: T }).value;
    };
    const navigate = async (to: string) => {
      const done = new Promise<void>((ok) => { loaded = ok; });
      await send("Page.navigate", { url: to });
      await Promise.race([done, Bun.sleep(15000)]);
    };
    const wait = async (condition: string, ms = 8000) => evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + ${ms};
      const tick = () => { let v = false; try { v = !!(${condition}); } catch {} if (v) return ok(true); if (Date.now() > until) return ok(false); setTimeout(tick, 20); }; tick(); })`);
    const shot = async (name: string) => {
      if (!artifacts) return;
      const png = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(resolve(artifacts, `${name}.png`), Buffer.from(String(png.data), "base64"));
    };
    const ROW = `document.querySelector('#slots .slot[data-slot="${SLOT}"]')`;
    const txt = (sel: string) => `((e) => e ? e.innerText.replace(/\\s+/g, ' ').trim() : null)(${sel})`;
    const results: ZuletztDomResult[] = [];
    let targetId = "";
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const claims: Record<string, boolean> = {}, facts: Record<string, unknown> = {};
      writes.length = 0;
      if (targetId) { const old = targetId; sessionId = undefined; await send("Target.closeTarget", { targetId: old }).catch(() => undefined); }
      targetId = String((await send("Target.createTarget", { url: "about:blank" })).targetId);
      sessionId = String((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
      await send("Fetch.enable", { patterns: [{ urlPattern: "http://fleet.fixture/*" }] });
      await send("Page.enable"); await send("Runtime.enable");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };` });
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: phone });
      if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      await navigate("http://fleet.fixture/blank");
      await evaluate(`(() => { localStorage.clear(); localStorage.setItem('fleet.view', JSON.stringify({ layout: 1, panes: [1], focused: 0 })); localStorage.setItem('fleet.board', '0'); })()`);
      await navigate("http://fleet.fixture/");
      if (!await wait(`${ROW}?.querySelector('.lastseat')`, 15000))
        throw new Error(`zuletzt DOM probe ${width}: no last-seat line: ` + await evaluate<string>(`(${ROW}?.outerHTML ?? document.getElementById('slots')?.innerHTML ?? 'no #slots').slice(0, 400)`));
      if (phone) { await evaluate("document.getElementById('menu').click()"); await Bun.sleep(400); }
      // 1 · the line
      const line = await evaluate<{ r1: string | null; r2: string | null; lines: number; other: boolean; fits: boolean; under: boolean; whole: boolean }>(`(() => { const r = ${ROW};
        const side = document.getElementById('slots').getBoundingClientRect(), l2 = r.querySelector('.lastseat');
        const fits = [...r.querySelectorAll('*')].every((x) => { const b = x.getBoundingClientRect(); return b.width === 0 || (b.right <= side.right + 0.5 && b.left >= side.left - 0.5); });
        const lines = new Set([...l2.children].map((x) => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2))).size;
        return { r1: ${txt(`r.querySelector('.r1')`)}, r2: ${txt(`l2`)}, lines, other: !!document.querySelector('#slots .slot[data-slot="4"] .lastseat'), fits,
          under: l2.getBoundingClientRect().top >= r.querySelector('.r1').getBoundingClientRect().bottom - 0.5,
          whole: ((b) => b.scrollWidth <= b.clientWidth)(r.querySelector('.r1 .lbl')) }; })()`);
      facts.line = line;
      claims[ZULETZT_CLAIM.zeile] = line.r1 === `${SLOT} free · start a session` && line.r2 === "Super FleetBot ended 2 h ago read" && !line.other;
      claims[ZULETZT_CLAIM.passt] = line.fits && line.lines === 1 && line.under && line.whole;
      await shot(`zuletzt-zeile-${width}`);
      // 2 · read
      await evaluate(`${ROW}.querySelector('.lastseat .lsbtn').click()`);
      const sheetOk = await wait(`document.querySelector('.lsreader .msg.assistant')`, 5000);
      const SHEET = `(() => { const s = document.querySelector('.lsreader');
        return { head: ${txt(`s?.querySelector('.lshead')`)}, msgs: [...(s?.querySelectorAll('.msg') ?? [])].map((m) => m.className + ': ' + m.querySelector('.mbody').innerText.trim()),
          tools: ${txt(`s?.querySelector('.lstools')`)}, strong: !!s?.querySelector('.msg.assistant .mbody strong, .msg.assistant .mbody b') }; })()`;
      const sheet = await evaluate<{ head: string | null; msgs: string[]; tools: string | null; strong: boolean }>(SHEET);
      await shot(`zuletzt-lesen-${width}`);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      const closed = await wait(`!document.querySelector('.lsreader')`, 2000);
      facts.sheet = { ...sheet, closed };
      claims[ZULETZT_CLAIM.lesen] = sheetOk && closed && sheet.head === "Super FleetBot ended 2 h ago · read only start again close"
        && sheet.msgs.join(" | ") === "msg user: Was stand am Ende im Sitz? | msg assistant: The last answer of the seat." && sheet.tools === "2 tool calls" && sheet.strong;
      // 3 · the price, then the one write
      if (phone && !await evaluate<boolean>("document.body.classList.contains('drawer')")) { await evaluate("document.getElementById('menu').click()"); await Bun.sleep(400); }
      await evaluate(`${ROW}.querySelector('.lastseat .lsbtn').click()`);
      await wait(`document.querySelector('.lsreader .msg.assistant')`, 5000);
      await evaluate(`[...document.querySelectorAll('.lshead .lsbtn')].find((b) => b.textContent === 'start again').click()`);
      await wait(`document.querySelector('.lshead .lsprice')?.textContent.includes('tokens')`, 5000);
      const priced = await evaluate<string | null>(txt(`document.querySelector('.lshead')`));
      const before = writes.length;
      await shot(`zuletzt-preis-${width}`);
      await evaluate(`[...document.querySelectorAll('.lshead .lsbtn')].find((b) => b.textContent === 'start').click()`);
      for (let i = 0; i < 100 && writes.length === before; i++) await Bun.sleep(20);
      const gone = await wait(`!document.querySelector('.lsreader')`, 3000);
      facts.price = { priced, before, writes: [...writes], gone };
      claims[ZULETZT_CLAIM.preis] = priced === "Super FleetBot 182k tokens, read again with a cold cache start cancel" && before === 0
        && writes.length === 1 && writes[0]!.method === "POST" && writes[0]!.path === `/api/slots/${SLOT}/last-seat/resume` && gone;
      results.push({ width, height, claims, facts });
    }
    return results;
  } finally {
    socket?.close();
    browser.kill();
    await browser.exited.catch(() => undefined);
    rmSync(scratch, { recursive: true, force: true });
  }
}
