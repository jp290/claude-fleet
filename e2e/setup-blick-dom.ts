// THE SETUP AT A GLANCE, IN A REAL BROWSER (src/setup-blick.ts; server/fassung-kurz.ts holds the server half and its unit test). The real
// client bundle behind a fixture origin (as e2e/zuletzt-dom.ts): Info of a seat whose Fassung carries `kurz`, at 1280 × 800 and in the
// phone's Info window at 390 × 844. Its brief names no packs (the receipt is empty, as on every seat checked in Strang V), so a Reads row
// that shows them read the Fassung. A lane whose `kurz` knows no recipient and no effort says so. No instance and no harness import.
// Run alone with `bun e2e/setup-blick-dom.ts`; driven by e2e/dom.ts. FLEET_E2E_BLICK_SHOTS names a folder for its pictures.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export interface BlickDomResult { width: number; height: number; claims: Record<string, boolean>; facts: Record<string, unknown> }
export const BLICK_CLAIM = {
  vier: "right under the session's name and state stand four rows — Agent, Role, Reads, Reports to — with the model and effort, harness and mode, the role and its sentence with „+1 right“, the packs and whom it reports to and how it ends",
  packs: "Reads shows the packs of the Fassung as chips, though the brief's receipt names none",
  nichtGesetzt: "a lane whose Fassung knows no effort and no recipient says „effort not set“ and „not set“, and guesses neither",
  teile: "„All five parts“ opens in the same box: Who · Start · Reads · May · Works with in this order; the first message stands on two lines, one click shows it whole",
  passt: "the four rows lie in the first screen, no text in the box is cut off, and word, value and arrow each stand at one left edge across every row",
  einWort: "a free session's missing role has one word, „none“, in the four rows and in the parts alike",
  englisch: "the Tools row of the parts says the Fassung's „alle eingebauten“ in English, „all built-in“, and no German stands in the parts or their titles",
  einmal: "a re-read that the server answers with an error keeps the box as it was and asks once, not again at every repaint",
} as const;

const FIRST = "Card 7f3a: the bar shows a seat as idle while its subagents still run. Read the subagents' state from the transcript and keep the dot green until they end, then report with the unit test.";
const fassung = (slot: number, kurz: unknown, aufgabe: string | null, tools = "Bash,Read,Edit,Write") => ({
  slot, anlass: "laufend", hash: "d556f63f".padEnd(64, "0"), hashUmfasst: "fuenf-teile", claudeCode: null, festgehalten: null, wahlen: {}, kurz,
  teile: [
    { id: "wer", abschnitte: [{ id: "harness", quelle: "Slot.harness", aenderbar: true, bytes: 6, text: "claude" }] },
    { id: "aufgabe", abschnitte: [aufgabe ? { id: "aufgabe", quelle: "Slot.sitz.auftrag", aenderbar: false, bytes: aufgabe.length, text: aufgabe }
      : { id: "aufgabe", quelle: null, aenderbar: "unknown", bytes: "unknown", text: null, grund: "no queue row" }] },
    { id: "liest", abschnitte: [{ id: "projektregeln", quelle: "/fixture/r/AGENTS.md", aenderbar: true, bytes: 9400, text: "# AGENTS.md", dateien: [{ pfad: "/fixture/r/AGENTS.md", bytes: 9400 }] }] },
    { id: "darf", abschnitte: [{ id: "darf", quelle: "server/tuer-rechte.ts#rechteZeilen", aenderbar: true, bytes: 80,
      text: "FLEET SERVER RIGHTS (checked at Fleet's doors): land.branch — land its own branch. Source: role builder + 1 grant(s)." },
      { id: "werkzeuge", quelle: "server.ts#SESSION_TOOLS", aenderbar: false, bytes: 30, text: `--tools ${tools}\n--disallowedTools keine` }] },
    { id: "arbeitet", abschnitte: [{ id: "schwelle", quelle: "server/succession.ts", aenderbar: true, bytes: 40, text: "Handover at 37 % · due at 42 %" }] },
  ],
});
const SEAT_KURZ = { harness: "claude", modell: "claude-opus-5-5[1m]", effort: "high", effortLaeuft: "high", modus: "auto",
  rolle: { id: "builder", name: "Builder", satz: "You build one goal to done." }, rechteMehr: 1,
  packs: [{ id: "made-with-love", titel: "Made with love", beleg: "proven" }, { id: "fleet-doors", titel: "Fleet's doors", beleg: "unproven" }],
  berichtetAn: { slot: 2, name: "Fleet-Lead" }, ende: "retires once its opener accepts the work" };
// a free session: no standing role, Claude Code's built-in tools all on (the Fassung says „alle eingebauten“)
const FREE_KURZ = { harness: "claude", modell: "claude-opus-5-5[1m]", effort: null, effortLaeuft: null, modus: "auto", rolle: null, rechteMehr: 0,
  packs: [], berichtetAn: { slot: null, name: "you" }, ende: "hands over at 37 %" };
const LANE_KURZ = { harness: "claude", modell: "claude-opus-5-5[1m]", effort: null, effortLaeuft: null, modus: "auto",
  rolle: { id: "lane", name: "Lane", satz: "carries out one card and reports to its MAIN" }, rechteMehr: 0, packs: [],
  berichtetAn: null, ende: "ends once its branch lands" };

export async function runBlickDom(sourceRoot: string, artifacts?: string): Promise<BlickDomResult[]> {
  const scratch = resolve(tmpdir(), `fleet-blick-dom-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  if (artifacts) mkdirSync(artifacts, { recursive: true });
  const built = await Bun.build({ entrypoints: [resolve(sourceRoot, "src/client.ts")], target: "browser" });
  if (!built.success) { rmSync(scratch, { recursive: true, force: true }); throw new Error(built.logs.join("\n")); }
  const appJs = await built.outputs[0]!.text();
  const indexHtml = readFileSync(resolve(sourceRoot, "public/index.html"), "utf8");
  const SEAT = 3, LANE = 4, FREE = 5, now = Date.now();
  const slots = () => Array.from({ length: 8 }, (_, i) => {
    const id = i + 1;
    const base = { id, cwd: `/fixture/r${id}`, repo: "/fixture/r", openedAt: 1000 + id, lastOutput: now - 60_000, model: "claude-opus-5-5[1m]",
      ctx: { usedTokens: 40_000, windowTokens: 1_000_000, pct: 4 }, git: { branch: "main", dirty: 0, ahead: 0, behind: 0 } };
    if (id === 1) return { ...base, label: "Orchestrator" };
    if (id === 2) return { ...base, label: "Fleet-Lead" };
    if (id === SEAT) return { ...base, label: "Leisten-Fix", openedBy: { slot: 2, openedAt: 1002 } };
    if (id === FREE) return { ...base, label: "Grok-Auswertung" };
    if (id === LANE) return { ...base, label: "fixture-repo e970", worktree: { repo: "/fixture/r", path: "/fixture/r4", branch: "fleet/e970" } };
    return { id, cwd: null, label: null, lastOutput: 0 };
  });

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("setup-blick DOM probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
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
    let seatReads = 0, seatFails = false;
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
      if (request.method !== "GET") return void json(requestId, { ok: true });
      if (p === "/" || p === "/blank") return void reply(requestId, 200, p === "/" ? indexHtml : "<!doctype html><title>blank</title>", "text/html");
      if (p === "/app.js") return void reply(requestId, 200, appJs, "text/javascript");
      if (p === "/api/sessions") return void json(requestId, { now: Date.now(), chips: [], tasks: [], slots: slots(), instance: { name: "mac" }, programs: [] });
      if (p === `/api/slots/${SEAT}/fassung`) { seatReads++; return void json(requestId, seatFails ? { error: "fixture: proxy down" } : fassung(SEAT, SEAT_KURZ, FIRST), seatFails ? 502 : 200); }
      if (p === `/api/slots/${LANE}/fassung`) return void json(requestId, fassung(LANE, LANE_KURZ, null));
      if (p === `/api/slots/${FREE}/fassung`) return void json(requestId, fassung(FREE, FREE_KURZ, null, "alle eingebauten"));
      // the receipt names no packs, as on every seat Strang V checked
      if (/^\/api\/slots\/\d+\/brief$/.test(p)) return void json(requestId, { branch: "main", head: "1ea331e", worktree: null, sessionStart: null,
        uncommitted: 0, uncommittedFiles: [], files: [], filesTotal: 0, shortstat: "", commits: [], repoCommits: [], laneScoped: false, laneBase: null, commitsCap: 200,
        ahead: 0, behind: 0, setup: { profile: null, packs: [], packsFrom: null, omitted: [] } });
      return void json(requestId, { error: "fixture: not served" }, 404);
    };
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("setup-blick DOM probe: evaluate failed: " + expression.replace(/\s+/g, " ").slice(0, 120));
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
    const BOX = `document.querySelector('#board .bblick')`;
    const rows = `[...${BOX}.querySelectorAll(':scope > .bbrow')].map((r) => r.innerText.replace(/\\s+/g, ' ').replace(/ ›$/, '').trim())`;
    let targetId = "";
    const open = async (slot: number, width: number, height: number, phone: boolean) => {
      if (targetId) { const old = targetId; sessionId = undefined; await send("Target.closeTarget", { targetId: old }).catch(() => undefined); }
      targetId = String((await send("Target.createTarget", { url: "about:blank" })).targetId);
      sessionId = String((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
      await send("Fetch.enable", { patterns: [{ urlPattern: "http://fleet.fixture/*" }] });
      await send("Page.enable"); await send("Runtime.enable");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };` });
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: phone });
      if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      await navigate("http://fleet.fixture/blank");
      await evaluate(`(() => { localStorage.clear(); localStorage.setItem('fleet.view', JSON.stringify({ layout: 1, panes: [${slot}], focused: 0 })); localStorage.setItem('fleet.board', '1'); })()`);
      await navigate("http://fleet.fixture/");
      if (phone) {
        await wait(`document.getElementById('mpill')`, 10000);
        await Bun.sleep(400);
        await evaluate(`document.getElementById('mpill').click()`);
        await Bun.sleep(400);
        await evaluate(`[...document.querySelectorAll('button[aria-label="Info"]')].find((x) => !x.hidden)?.click()`);
      }
      if (!await wait(`${BOX}?.querySelector('.bballe:not(:disabled)')`, 15000))
        throw new Error(`setup-blick DOM probe ${width}: no box under the name: ` + await evaluate<string>(`(document.querySelector('#board .bhead')?.outerHTML ?? document.getElementById('board')?.innerText ?? 'no #board').slice(0, 400)`));
      // the phone's Info window slides in as the answer to the tap: the claims are read once it stands
      await evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + 5000; let a = NaN;
        const tick = () => { const l = ${BOX}.getBoundingClientRect().left; if (l === a && l < ${width}) return ok(true); a = l; if (Date.now() > until) return ok(false); setTimeout(tick, 150); }; tick(); })`);
    };
    const results: BlickDomResult[] = [];
    for (const [width, height, phone] of [[1280, 800, false], [390, 844, true]] as const) {
      const claims: Record<string, boolean> = {}, facts: Record<string, unknown> = {};
      await open(SEAT, width, height, phone);
      // 1 · the four rows, right under the name and its state line
      const vier = await evaluate<{ rows: string[]; under: boolean; chips: string[] }>(`(() => ({ rows: ${rows},
        under: ${BOX}.previousElementSibling?.classList.contains('bheadmeta') === true,
        chips: [...${BOX}.querySelectorAll('.bbchip')].map((c) => c.textContent) }))()`);
      facts.vier = vier;
      claims[BLICK_CLAIM.vier] = vier.under && vier.rows.join(" | ") === ["Agent Opus 5.5 · high Claude Code · auto", "Role Builder You build one goal to done. · +1 right",
        "Reads 2 packs Made with love Fleet's doors", "Reports to Fleet-Lead retires once its opener accepts the work"].join(" | ");
      claims[BLICK_CLAIM.packs] = vier.chips.join(",") === "Made with love,Fleet's doors";
      // 2 · fits the first screen, nothing cut, the columns flush
      const passt = await evaluate<{ bottom: number; cut: string[]; k: number[]; v: number[]; p: number[] }>(`(() => {
        const box = ${BOX}, left = (e) => Math.round(e.getBoundingClientRect().left * 2) / 2;
        const all = [...box.querySelectorAll('.bbrow')];
        return { bottom: box.querySelector('.bballe').getBoundingClientRect().bottom,
          cut: [...box.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.trim() && (e.scrollWidth > e.clientWidth + 1)).map((e) => e.className),
          k: [...new Set(all.map((r) => left(r.querySelector('.bbk'))))], v: [...new Set(all.map((r) => left(r.querySelector('.bbv'))))],
          p: [...new Set([...all, box.querySelector('.bballe')].map((r) => left(r.querySelector('.bbpfeil'))))] }; })()`);
      facts.passt = passt;
      await shot(`blick-${width}`);
      // 3 · the five parts, in the same box
      await evaluate(`${BOX}.querySelector('.bballe').click()`);
      await wait(`${BOX}.querySelector('.bbteile')`, 3000);
      const teile = await evaluate<{ heads: string[]; inBox: boolean; clamped: boolean; k: number[]; v: number[]; cut: string[] }>(`(() => {
        const box = ${BOX}, m = box.querySelector('.bbnachricht'), left = (e) => Math.round(e.getBoundingClientRect().left * 2) / 2;
        const all = [...box.querySelectorAll('.bbrow')];
        return { heads: [...box.querySelectorAll('.bbteilkopf')].map((h) => h.innerText.trim()), inBox: !!box.querySelector('.bbteile'),
          clamped: !!m && m.scrollHeight > m.clientHeight + 2 && Math.round(m.getBoundingClientRect().height / parseFloat(getComputedStyle(m).lineHeight)) === 2,
          k: [...new Set(all.map((r) => left(r.querySelector('.bbk'))))], v: [...new Set(all.map((r) => left(r.querySelector('.bbv'))))],
          cut: [...box.querySelectorAll('.bbteile *')].filter((e) => e.children.length === 0 && e.textContent.trim() && !e.classList.contains('bbnachricht') && e.scrollWidth > e.clientWidth + 1).map((e) => e.className) }; })()`);
      await shot(`blick-offen-${width}`);
      await evaluate(`${BOX}.querySelector('.bbnachricht').click()`);
      const whole = await evaluate<{ whole: boolean; text: string }>(`(() => { const m = ${BOX}.querySelector('.bbnachricht');
        return { whole: m.scrollHeight <= m.clientHeight + 1, text: m.textContent }; })()`);
      facts.teile = { ...teile, whole };
      claims[BLICK_CLAIM.teile] = teile.inBox && teile.heads.map((h) => h.toLowerCase()).join(" · ") === "who · start · reads · may · works with"
        && teile.clamped && whole.whole && whole.text === FIRST;
      claims[BLICK_CLAIM.passt] = passt.bottom <= height && passt.cut.length === 0 && passt.k.length === 1 && passt.v.length === 1 && passt.p.length === 1
        && teile.cut.length === 0 && teile.k.length === 1 && teile.v.length === 1 && teile.k[0] === passt.k[0] && teile.v[0] === passt.v[0];
      // 4 · a lane whose Fassung knows less
      await open(LANE, width, height, phone);
      const lane = await evaluate<string[]>(rows);
      facts.lane = lane;
      claims[BLICK_CLAIM.nichtGesetzt] = lane[0] === "Agent Opus 5.5 · effort not set Claude Code · auto" && lane[2] === "Reads no packs"
        && lane[3] === "Reports to not set ends once its branch lands";
      // 5 · a free session: the same word for its missing role in rows and parts, and English in the Tools row (once at 1280)
      if (!phone) {
        await open(FREE, width, height, phone);
        await evaluate(`${BOX}.querySelector('.bballe').click()`);
        await wait(`${BOX}.querySelector('.bbteile')`, 3000);
        const frei = await evaluate<{ box: string; teil: string; tools: string; deutsch: string[] }>(`(() => {
          const box = ${BOX}, wert = (r) => r ? r.querySelector('.bbv').innerText.replace(/\\s+/g, ' ').trim() : null;
          const teil = (w) => [...box.querySelectorAll('.bbteilrow')].find((r) => r.querySelector('.bbk').textContent === w);
          const rolle = [...box.querySelectorAll(':scope > .bbrow')].find((r) => r.querySelector('.bbk').textContent === 'Role');
          const t = box.querySelector('.bbteile');
          return { box: wert(rolle), teil: wert(teil('Role')), tools: wert(teil('Tools')),
            deutsch: [t.innerText, ...[...t.querySelectorAll('[title]')].map((e) => e.title)].filter((x) => /eingebaut|keine/.test(x)).map((x) => x.slice(0, 80)) }; })()`);
        facts.frei = frei;
        claims[BLICK_CLAIM.einWort] = frei.box === "none" && frei.teil === "none";
        claims[BLICK_CLAIM.englisch] = frei.tools === "all built-in" && frei.deutsch.length === 0;
      }
      // 6 · the seat's answer goes stale and the server fails the re-read: once at 1280 is enough
      if (!phone) {
        await open(SEAT, width, height, phone);
        seatFails = true; seatReads = 0;
        await evaluate(`(() => { const echt = Date.now.bind(Date); Date.now = () => echt() + 20000; })()`);
        // the next repaint (the session poll) finds the answer stale and reads again; the failed read must not repaint into the next one
        const until = Date.now() + 20000;
        while (seatReads === 0 && Date.now() < until) await Bun.sleep(100);
        await Bun.sleep(2000);
        const steht = await evaluate<boolean>(`!!${BOX}`);
        facts.einmal = { seatReads, steht };
        claims[BLICK_CLAIM.einmal] = seatReads >= 1 && seatReads <= 2 && steht;
        seatFails = false;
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
  const results = await runBlickDom(resolve(import.meta.dir, ".."), process.env.FLEET_E2E_BLICK_SHOTS || undefined);
  let red = 0;
  for (const r of results) for (const [claim, ok] of Object.entries(r.claims)) {
    if (!ok) red++;
    console.log(`${ok ? "PASS" : "FAIL"} setup-blick DOM ${r.width}x${r.height}: ${claim}${ok ? "" : `\n  ${JSON.stringify(r.facts)}`}`);
  }
  console.log(red ? `${red} red` : "all green");
  process.exit(red ? 1 : 0);
}
