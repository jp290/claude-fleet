// THE MODEL SWITCH ASKS ONLY FOR A PICK AND ITS APPLY, IN A REAL BROWSER (src/composer.ts#optSwitch). The real client bundle behind a
// fixture origin (as e2e/zuletzt-dom.ts), one agy seat in slot 1 on gemini-4-neon-high: agy has no /model in the session, so every
// Apply on its model asks "switching restarts it", and Switch restarts the session. At 1440×900 and 390×844 (the phone's own
// Model and effort popover only there). No instance and no harness import. Driven by e2e/dom.ts; run alone with
// `bun e2e/modell-frage-dom.ts [sourceRoot]`. FLEET_E2E_MODELLFRAGE_SHOTS names a folder for its pictures.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export interface ModellFrageDomResult { width: number; height: number; claims: Record<string, boolean>; facts: Record<string, unknown> }
export const MODELLFRAGE_CLAIM = {
  still: "no question without a pick and Apply: a sent message, an arriving answer, the running model moving and back, the record moving and a repaint open none, and nothing is switched",
  echt: "a pick and Apply ask exactly once and switch nothing; Switch then records the pick and restarts the seat, each once",
  vorbei: "a question whose pick is no longer pending does not stand: once the seat runs the picked model, the repaint shows no question over the field and switches nothing",
  doppelt: "a double-click on Apply asks and nothing more: its second click, landing where Switch now stands, restarts nothing",
  neustart: "the restart question offers no „Don't ask again“: a restart is asked every time",
  insel: "on the phone, Model and effort closed without its Apply forgets its pick: the switch reads the running model again and the popover's Apply is not ready",
} as const;

const RUNNING = "gemini-4-neon-high", PICK = "gemini-4-neon-medium";
const AGY = { id: "agy", permissions: { status: "unsupported" }, role: "agent", default: false, note: null, commands: [], effortLevels: [],
  supports: { resume: true, transcript: false, model: true, effort: false, selfSchedule: false, container: false, chat: true },
  models: ["gemini-4-neon-low", PICK, RUNNING, "gemini-4-neon-xhigh", "gemini-4-argon-low"] };
const CLAUDE = { id: "claude", permissions: { status: "unsupported" }, role: "agent", default: true, note: null, commands: [],
  supports: { resume: true, transcript: true, model: true, effort: true, selfSchedule: true, container: false, chat: true },
  models: ["claude-opus-5-5"], effortLevels: ["low", "medium", "high"] };

export async function runModellFrageDom(sourceRoot: string, artifacts?: string): Promise<ModellFrageDomResult[]> {
  const scratch = resolve(tmpdir(), `fleet-modellfrage-dom-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  if (artifacts) mkdirSync(artifacts, { recursive: true });
  const built = await Bun.build({ entrypoints: [resolve(sourceRoot, "src/client.ts")], target: "browser" });
  if (!built.success) { rmSync(scratch, { recursive: true, force: true }); throw new Error(built.logs.join("\n")); }
  const appJs = await built.outputs[0]!.text();
  const indexHtml = readFileSync(resolve(sourceRoot, "public/index.html"), "utf8");
  // the seat as the server would answer: its record, the model its own conversation names, the conversation
  const seat = { record: RUNNING as string | null, observed: RUNNING as string | null, entries: [] as unknown[] };
  const switches: { path: string; body: string }[] = [];
  const reset = () => {
    const t = Date.now();
    seat.record = RUNNING; seat.observed = RUNNING; switches.length = 0;
    seat.entries = [
      { n: 0, role: "user", ts: new Date(t - 120_000).toISOString(), blocks: [{ t: "text", text: "Start the cross test?" }] },
      { n: 1, role: "assistant", ts: new Date(t - 100_000).toISOString(), blocks: [{ t: "text", text: "Ready when you are." }] },
    ];
  };
  const slots = () => Array.from({ length: 16 }, (_, i) => i === 0
    ? { id: 1, cwd: "/fixture/neon", repo: "/fixture/neon", label: "Neon", openedAt: 1000, harness: "agy", model: seat.record, lastOutput: Date.now() - 60_000,
      git: { branch: "main", dirty: 0, ahead: 0, behind: 0 } }
    : { id: i + 1, cwd: null, label: null, lastOutput: 0 });

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("model question DOM probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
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
      const { requestId, request } = msg.params as { requestId: string; request: { url: string; method: string; postData?: string } };
      const url = new URL(request.url), p = url.pathname;
      if (request.method !== "GET") {
        if (p === "/api/slots/1/model" || p === "/api/slots/1/restart") switches.push({ path: p, body: request.postData ?? "" });
        if (p === "/send") {
          const text = String((JSON.parse(request.postData ?? "{}") as { text?: string }).text ?? "");
          seat.entries.push({ n: seat.entries.length, role: "user", ts: new Date().toISOString(), blocks: [{ t: "text", text }] });
        }
        return void json(requestId, p === "/api/slots/1/restart" ? { ok: true, resumed: true } : { ok: true });
      }
      if (p === "/" || p === "/blank") return void reply(requestId, 200, p === "/" ? indexHtml : "<!doctype html><title>blank</title>", "text/html");
      if (p === "/app.js") return void reply(requestId, 200, appJs, "text/javascript");
      if (p === "/api/sessions") return void json(requestId, { now: Date.now(), chips: [], tasks: [], slots: slots(), instance: { name: "mac" }, programs: [] });
      if (p === "/api/harnesses") return void json(requestId, { harnesses: [CLAUDE, AGY], defaultModel: "claude-opus-5-5", modelRegistry: [] });
      if (p === "/api/slots/1/transcript") {
        const after = Number(url.searchParams.get("after") ?? 0);
        return void json(requestId, { entries: seat.entries.slice(after), total: seat.entries.length, source: "agy.jsonl", ...(seat.observed ? { model: seat.observed } : {}) });
      }
      return void json(requestId, { error: "fixture: not served" }, 404);
    };
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("model question DOM probe: evaluate failed: " + expression.replace(/\s+/g, " ").slice(0, 160));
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
    const key = async (k: string, code: string, vk: number, text?: string) => {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    };
    const SW = `document.querySelector('#compopts .optswrap.model')`;
    const ASK = `document.querySelector('#compopts .optpop.model.open .optconfirm')`;
    // what the person sees: the question over the field, and what the switch's face reads
    const seen = () => evaluate<{ ask: boolean; face: string; staged: boolean; skip: boolean; open: boolean }>(`(() => { const a = ${ASK}, w = ${SW};
      return { ask: !!a && a.getClientRects().length > 0, face: w?.querySelector('.optval')?.textContent ?? '', staged: !!w?.classList.contains('staged'),
        skip: !!a?.querySelector('.cfskip') && a.querySelector('.cfskip').getClientRects().length > 0, open: !!document.querySelector('#compopts .optpop.model.open') }; })()`);
    const faceIs = (model: string) => wait(`${SW}?.querySelector('.optval')?.textContent.startsWith(${JSON.stringify(model)}) && !${SW}.classList.contains('staged')`, 8000);
    const openSwitch = async () => {
      await evaluate(`${SW}.querySelector('.optsw').click()`);
      await wait(`document.querySelector('#compopts .optpop.model.open .cmdmodel')`, 3000);
    };
    const pickAndApply = async (model: string) => {
      await openSwitch();
      const ids = await evaluate<string[]>(`[...document.querySelectorAll('#compopts .optpop.model.open .cmdmodel')].map((b) => b.dataset.id)`);
      if (!ids.includes(model)) throw new Error(`model question DOM probe: ${model} not in the open list: ${JSON.stringify(ids)} ${JSON.stringify(await seen())}`);
      await evaluate(`[...document.querySelectorAll('#compopts .optpop.model.open .cmdmodel')].find((b) => b.dataset.id === ${JSON.stringify(model)}).click()`);
      await evaluate(`document.querySelector('#compopts .optpop.model.open .cmdapply').click()`);
      return wait(ASK, 2000);
    };
    // the switch's own button closes its popover and forgets what was staged in it
    const closeSwitch = async () => { if ((await seen()).open) await evaluate(`${SW}.querySelector('.optsw').click()`); await Bun.sleep(150); };
    const settle = (ms: number) => Bun.sleep(ms);
    const results: ModellFrageDomResult[] = [];
    let targetId = "";
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const claims: Record<string, boolean> = {}, facts: Record<string, unknown> = {};
      reset();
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
      if (!await wait(`document.querySelector('.pane .viewtoggle')?.style.display === 'flex'`, 15000)) throw new Error(`model question DOM probe ${width}: the pane offers no conversation view`);
      await evaluate(`document.querySelector('.pane .viewtoggle').click()`);
      if (!await faceIs(RUNNING)) throw new Error(`model question DOM probe ${width}: no model switch on ${RUNNING}: ` + await evaluate<string>(`document.getElementById('compopts')?.innerHTML.slice(0, 300) ?? 'no #compopts'`));

      // 1 · nothing opens the question on its own
      const quiet: Record<string, boolean> = {};
      await evaluate(`document.getElementById('input').focus()`);
      await send("Input.insertText", { text: "Very nice so far." });
      if (phone) await evaluate(`document.getElementById('send').click()`); else await key("Enter", "Enter", 13, "\r");
      quiet.sent = await wait(`[...document.querySelectorAll('.pane.chat .msg')].some((m) => m.textContent.includes('Very nice so far.'))`, 8000);
      quiet.afterSend = !(await seen()).ask;
      seat.entries.push({ n: seat.entries.length, role: "assistant", ts: new Date().toISOString(), blocks: [{ t: "text", text: "Noted, starting." }] });
      quiet.answered = await wait(`[...document.querySelectorAll('.pane.chat .msg')].some((m) => m.textContent.includes('Noted, starting.'))`, 8000);
      quiet.afterAnswer = !(await seen()).ask;
      seat.observed = PICK;
      quiet.movedSeen = await faceIs(PICK);
      quiet.afterMove = !(await seen()).ask;
      seat.observed = RUNNING;
      quiet.backSeen = await faceIs(RUNNING);
      seat.record = "gemini-4-neon-low"; // the record moves, the conversation still names RUNNING
      await settle(2500);
      seat.record = RUNNING;
      await settle(2500);
      quiet.afterRecord = !(await seen()).ask;
      await evaluate(`window.dispatchEvent(new Event('resize'))`);
      await settle(300);
      quiet.afterRepaint = !(await seen()).ask;
      facts.still = { ...quiet, switches: [...switches] };
      claims[MODELLFRAGE_CLAIM.still] = Object.values(quiet).every(Boolean) && switches.length === 0;
      await shot(`modellfrage-still-${width}`);

      // 2 · the real switch: a pick, Apply, the question once, Switch
      const asked = await pickAndApply(PICK);
      const one = await evaluate<number>(`document.querySelectorAll('#compopts .optconfirm').length`);
      const before = switches.length;
      await shot(`modellfrage-frage-${width}`);
      const restartBox = await seen();
      await evaluate(`${ASK}.querySelector('.cmdapply').click()`);
      const went = await wait(`!(${ASK})`, 5000);
      for (let i = 0; i < 100 && switches.length < 2; i++) await settle(20);
      await settle(300);
      facts.echt = { asked, one, before, went, switches: [...switches] };
      claims[MODELLFRAGE_CLAIM.echt] = asked && one === 1 && before === 0 && went && switches.length === 2
        && switches[0]!.path === "/api/slots/1/model" && JSON.parse(switches[0]!.body).model === PICK && switches[1]!.path === "/api/slots/1/restart";
      facts.neustart = restartBox;
      claims[MODELLFRAGE_CLAIM.neustart] = asked && restartBox.ask && !restartBox.skip;
      await closeSwitch();

      // 3 · the question outlives no pick: the seat comes to run the picked model while it stands
      reset();
      await faceIs(RUNNING);
      const asked3 = await pickAndApply(PICK);
      seat.record = PICK; seat.observed = PICK; // what another door (or the seat itself) switched to meanwhile
      const repainted = await wait(`!${SW}.classList.contains('staged')`, 8000);
      await settle(300);
      const after3 = await seen();
      await shot(`modellfrage-vorbei-${width}`);
      facts.vorbei = { asked3, repainted, after3, switches: [...switches] };
      claims[MODELLFRAGE_CLAIM.vorbei] = asked3 && repainted && !after3.ask && switches.length === 0;
      await closeSwitch();

      // 4 · a double-click on Apply (a mouse's) — its second click lands where Switch now stands
      if (!phone) {
        reset();
        await faceIs(RUNNING);
        await openSwitch();
        await settle(300); // the popover takes the pointer once it stands
        await evaluate(`[...document.querySelectorAll('#compopts .optpop.model.open .cmdmodel')].find((b) => b.dataset.id === ${JSON.stringify(PICK)}).click()`);
        const at = await evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('#compopts .optpop.model.open .cmdapply').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
        for (const clickCount of [1, 2]) {
          await send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount });
          await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount });
        }
        await settle(600);
        const after4 = await seen();
        facts.doppelt = { at, after4, switches: [...switches] };
        claims[MODELLFRAGE_CLAIM.doppelt] = after4.ask && switches.length === 0;
        await closeSwitch();
      }

      // 5 · the phone's Model and effort: a mark, then closed without its Apply
      if (phone) {
        reset();
        await faceIs(RUNNING);
        await evaluate(`document.getElementById('mpill').click()`);
        await wait(`document.body.classList.contains('mopen')`, 3000);
        await evaluate(`document.getElementById('mdirect').click()`);
        const shown = await wait(`document.querySelector('#mdirpop .mshsegs[data-field="model"] button')`, 3000);
        await evaluate(`document.querySelector('#mdirpop .mshsegs[data-field="model"] button[data-v="${PICK}"]').click()`);
        const marked = await wait(`!document.querySelector('#mdirpop .mdapply').disabled`, 2000);
        await evaluate(`document.getElementById('mname').click()`); // the island closes, Apply never pressed
        await wait(`!document.body.classList.contains('mopen')`, 3000);
        await settle(300);
        const face = await seen();
        await evaluate(`document.getElementById('mpill').click()`);
        await wait(`document.body.classList.contains('mopen')`, 3000);
        await evaluate(`document.getElementById('mdirect').click()`);
        await wait(`document.querySelector('#mdirpop .mdapply')`, 3000);
        const ready = await evaluate<boolean>(`!document.querySelector('#mdirpop .mdapply').disabled`);
        await shot(`modellfrage-insel-${width}`);
        facts.insel = { shown, marked, face, ready, switches: [...switches] };
        claims[MODELLFRAGE_CLAIM.insel] = shown && marked && face.face.startsWith(RUNNING.split(" ")[0]!) && !face.staged && !ready && !face.ask && switches.length === 0;
      }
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

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? resolve(import.meta.dir, ".."));
  const results = await runModellFrageDom(root, process.env.FLEET_E2E_MODELLFRAGE_SHOTS || undefined);
  let red = 0;
  for (const r of results) for (const [claim, ok] of Object.entries(r.claims)) {
    if (!ok) red++;
    console.log(`${ok ? "ok  " : "RED "} ${r.width}x${r.height}: ${claim}${ok ? "" : `\n     ${JSON.stringify(r.facts)}`}`);
  }
  console.log(red ? `${red} red` : "all green");
  process.exit(red ? 1 : 0);
}
