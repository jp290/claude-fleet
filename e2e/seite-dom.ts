// THE PERSON'S PAGE AS A DASHBOARD, IN A REAL BROWSER (src/seite.ts, public/seite.html; server/seiten.ts draws the view). The real bundle behind a
// fixture origin, the view from the real seitenAnsicht, at 1440×900 and 390×844. No instance: it reads nothing but the bundle and the page.
// Driven by e2e/dom.ts; FLEET_E2E_SEITE_SHOTS names a folder for its pictures. The page's content is made up.
//
// What it holds the page to (25.11.: one screen, clicked through, everything at a glance), and the two renderer
// defects of 25.11. that live in the client: a changed answer after a network error goes as a new send, and a resting seat is said in his words.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export interface SeiteDomResult { width: number; height: number; claims: Record<string, boolean>; facts: Record<string, unknown> }
export const SEITE_CLAIM = {
  blick: "the overview fits the window without a page scroll: „Entscheiden“ names how many questions wait and every section that holds more than questions has its card",
  klick: "a click on „Jetzt entscheiden“ opens the first open question with its choices; a section card opens its own area; the way back leads to the overview; the window never scrolls",
  schluessel: "after a send lost to the network, the same answers go again under the same key; a changed choice goes under a new key and carries the new choice (defect 2)",
  ruht: "a resting seat is said in German by its name before he sends and Senden stays off; a refusal because the seat rests reads in German, never the server's English (defect 3)",
} as const;

const L = "5e17e0000000000000000001";
const PAGE = {
  title: "Gartenhaus",
  note: "Das Fundament ist gegossen. Zwei Fragen warten auf dich.",
  sections: [
    { title: "Dach", state: "Die Balken liegen.", asks: [
      { id: "deckung", question: "Womit decken wir das Dach?", kind: "pick", choices: [{ label: "Blech", then: "Lieferung Freitag.", recommended: true }, { label: "Holzschindeln", then: "Zwei Wochen später." }] },
      { id: "rinne", question: "Eine Regenrinne dazu?", kind: "yesno", yes: "Ich bestelle sie mit.", no: "Später." }] },
    { title: "Arbeiten", projects: [
      { name: "Fundament", status: "fertig", state: "Gegossen und trocken." },
      { name: "Wände", status: "läuft", state: "Zwei von vier stehen." },
      { name: "Strom", status: "ruht", state: "Erst nach dem Dach." }] },
    { title: "Zum Öffnen", links: [{ label: "Bauplan", href: "plan.md" }, { label: "Wetter", href: "https://wetter.example.org/" }] },
  ],
};

export async function runSeiteDom(sourceRoot: string, artifacts?: string): Promise<SeiteDomResult[]> {
  const scratch = resolve(tmpdir(), `fleet-seite-dom-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  if (artifacts) mkdirSync(artifacts, { recursive: true });
  const built = await Bun.build({ entrypoints: [resolve(sourceRoot, "src/seite.ts")], target: "browser" });
  if (!built.success) { rmSync(scratch, { recursive: true, force: true }); throw new Error(built.logs.join("\n")); }
  const js = await built.outputs[0]!.text();
  const html = readFileSync(resolve(sourceRoot, "public/seite.html"), "utf8");
  const { inhaltDerTuer, seitenAnsicht, SEITE_SCHEMA } = await import(resolve(sourceRoot, "server/seiten.ts")) as typeof import("../server/seiten");
  const inhalt = inhaltDerTuer(PAGE);
  if (!inhalt.ok) throw new Error(inhalt.error);
  // the fixture's state: whether the seat runs, and what each POST of an answer meets
  let live = true;
  let antworten: ((body: Record<string, unknown>) => "netz" | "ruht" | "ok") = () => "ok";
  const posts: Record<string, unknown>[] = [];
  const ansicht = () => seitenAnsicht({ schema: SEITE_SCHEMA, linie: L, rev: 1, at: Date.now() - 60_000, von: { slot: 3, openedAt: 1, name: "Planer" },
    inhalt: inhalt.value, gesendet: [] }, { name: "Planer", live });

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("seite DOM probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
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
      if (msg.method !== "Fetch.requestPaused" || !msg.params) return;
      const { requestId, request } = msg.params as { requestId: string; request: { url: string; method: string; postData?: string } };
      const p = new URL(request.url).pathname;
      if (request.method === "POST" && p === `/api/seiten/${L}/antwort`) {
        const body = JSON.parse(request.postData ?? "{}") as Record<string, unknown>;
        posts.push(body);
        const was = antworten(body);
        if (was === "netz") return void send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => undefined);
        if (was === "ruht") { live = false; return void json(requestId, { refusal: "seat-resting", error: "the seat of this page is not running right now — nothing was sent; try again once it runs" }, 409); }
        return void json(requestId, { ok: true, existing: false, message: "m-1", to: 3 });
      }
      if (p === "/blank") return void reply(requestId, 200, "<!doctype html><title>blank</title>", "text/html");
      if (p === `/seite/${L}`) return void reply(requestId, 200, html, "text/html");
      if (p === "/seite.js") return void reply(requestId, 200, js, "text/javascript");
      if (p === `/api/seiten/${L}`) return void json(requestId, ansicht());
      return void json(requestId, { error: "fixture: not served" }, 404);
    };
    const evaluate = async <T>(expression: string): Promise<T> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error("seite DOM probe: evaluate failed: " + JSON.stringify(r.exceptionDetails).slice(0, 300));
      return (r.result as { value: T }).value;
    };
    const navigate = async (to: string) => {
      const done = new Promise<void>((ok) => { loaded = ok; });
      await send("Page.navigate", { url: to });
      await Promise.race([done, Bun.sleep(15000)]);
    };
    const wait = async (condition: string, ms = 8000) => evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + ${ms};
      const tick = () => { let v = false; try { v = !!(${condition}); } catch {} if (v) return ok(true); if (Date.now() > until) return ok(false); setTimeout(tick, 20); }; tick(); })`);
    const shot = async (name: string, width: number) => {
      if (!artifacts) return;
      const png = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(resolve(artifacts, `${name}-${width}.png`), Buffer.from(String(png.data), "base64"));
    };
    const click = (sel: string) => evaluate<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
    const still = () => evaluate<boolean>("document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth");
    const say = () => evaluate<string>("document.querySelector('.say')?.textContent ?? ''");
    const bis = async (ok: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await Bun.sleep(20); return ok(); };
    const results: SeiteDomResult[] = [];
    let targetId = "";
    for (const [width, height, phone] of [[1440, 900, false], [390, 844, true]] as const) {
      const claims: Record<string, boolean> = {}, facts: Record<string, unknown> = {};
      if (targetId) { const old = targetId; sessionId = undefined; await send("Target.closeTarget", { targetId: old }).catch(() => undefined); }
      targetId = String((await send("Target.createTarget", { url: "about:blank" })).targetId);
      sessionId = String((await send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
      await send("Fetch.enable", { patterns: [{ urlPattern: "http://fleet.fixture/*" }] });
      await send("Page.enable"); await send("Runtime.enable");
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: phone });
      if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      live = true; antworten = () => "ok"; posts.length = 0;
      await navigate("http://fleet.fixture/blank");
      await evaluate("localStorage.clear()");
      await navigate(`http://fleet.fixture/seite/${L}`);
      if (!await wait("document.querySelector('.card.decide')", 15000))
        throw new Error(`seite DOM probe ${width}: no overview: ` + await evaluate<string>("document.body.innerHTML.slice(0, 400)"));

      // 1 · the overview at a glance
      const blick = await evaluate<{ offen: string; karten: string[] }>(`({ offen: document.querySelector('.card.decide .cn')?.textContent ?? '',
        karten: [...document.querySelectorAll('.card:not(.decide) .ct')].map((e) => e.textContent) })`);
      facts.blick = blick;
      claims[SEITE_CLAIM.blick] = await still() && blick.offen === "2 offen" && JSON.stringify(blick.karten) === JSON.stringify(["Dach", "Arbeiten", "Zum Öffnen"]);
      await shot("ueberblick", width);

      // 2 · click through: decide, a section, back
      await click(".card.decide .primary");
      const frage = await wait("document.querySelector('.qview .q')?.textContent === 'Womit decken wir das Dach?' && document.querySelectorAll('.qview .choice').length === 2");
      const s1 = await still();
      await shot("entscheiden", width);
      await evaluate("location.hash = ''");
      await wait("document.querySelector('.card.decide')");
      await click(".card.k-projects .chead");
      const bereich = await wait("document.querySelector('.top h1')?.textContent === 'Arbeiten' && document.querySelectorAll('.pcard').length === 3");
      const s2 = await still();
      await shot("bereich", width);
      if (phone) await click(".top .back"); else await click(".rail .ritem[href='#']");
      const zurueck = await wait("document.querySelector('.card.decide') && !document.querySelector('.board')");
      facts.klick = { frage, bereich, zurueck, s1, s2 };
      claims[SEITE_CLAIM.klick] = frage && bereich && zurueck && s1 && s2;

      // 3 · defect 2: the network loses the send; the same answers keep their key, a changed choice takes a new one
      await evaluate("location.hash = 'entscheiden/deckung'");
      await wait("document.querySelectorAll('.qview .choice').length === 2");
      antworten = () => "netz";
      await click(".qview .choice");
      await click(".bar .send");
      await bis(() => posts.length === 1);
      await wait("document.querySelector('.say.err')");
      await click(".bar .send");
      await bis(() => posts.length === 2);
      await wait("document.querySelector('.say.err') && !document.querySelector('.bar .send').disabled");
      antworten = () => "ok";
      await evaluate("document.querySelectorAll('.qview .choice')[1].click()");
      await click(".bar .send");
      await wait("document.querySelector('.say.ok')");
      const keys = posts.map((b) => String(b.idempotencyKey));
      const letzte = (posts[2]?.answers as { ask: string; choice?: string }[] | undefined)?.[0];
      facts.schluessel = { keys, letzte, say: await say() };
      claims[SEITE_CLAIM.schluessel] = posts.length === 3 && keys[0] === keys[1] && keys[2] !== keys[0] && letzte?.choice === "Holzschindeln";

      // 4 · defect 3: the seat comes to rest at his send; then the page says so before he sends
      posts.length = 0;
      antworten = () => "ruht";
      await evaluate("location.hash = 'entscheiden/rinne'");
      await wait("document.querySelector('.qview .q')?.textContent === 'Eine Regenrinne dazu?'");
      const jaNein = await evaluate<string[]>("[...document.querySelectorAll('.qview .choice .cl')].map((e) => e.textContent)");
      await click(".qview .choice");
      await click(".bar .send");
      await wait("document.querySelector('.say.stale')");
      const abgelehnt = await say();
      const ausVorher = await evaluate<{ disabled: boolean; text: string }>("(async () => { location.hash = 'entscheiden/deckung'; await new Promise((r) => setTimeout(r, 120)); return { disabled: document.querySelector('.bar .send').disabled, text: document.querySelector('.qview .rest')?.textContent ?? '' }; })()");
      await shot("ruht", width);
      facts.ruht = { jaNein, abgelehnt, ausVorher };
      claims[SEITE_CLAIM.ruht] = abgelehnt.startsWith("Nicht gesendet: Planer ruht gerade") && !/not running|seat/i.test(abgelehnt)
        && ausVorher.disabled && ausVorher.text.startsWith("Planer ruht gerade") && JSON.stringify(jaNein) === '["Ja","Nein"]';
      results.push({ width, height, claims, facts });
    }
    return results;
  } finally {
    try { socket?.close(); } catch { /* gone */ }
    browser.kill();
    await browser.exited.catch(() => undefined);
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const results = await runSeiteDom(resolve(import.meta.dir, ".."), process.env.FLEET_E2E_SEITE_SHOTS || undefined);
  let bad = 0;
  for (const r of results) for (const [claim, ok] of Object.entries(r.claims)) { if (!ok) bad++; console.log(`${ok ? "ok  " : "FAIL"} seite DOM ${r.width}x${r.height}: ${claim}${ok ? "" : ` ${JSON.stringify(r.facts)}`}`); }
  process.exit(bad ? 1 : 0);
}
