// A START FROM THE START WINDOW AGAINST THIS INSTANCE (owner 24.10., src/start-fenster.ts; the build: K15 Runde 5, owner 17.10. „[Zitat entfernt]“
// ). A click on a free place opens the start window; a start there
// gives a session whose door took the Fassung the start brief showed (server.ts#fassungGezeigtPruefung: a hash that moved is a 409).
// Nothing here is stubbed: like e2e/slots.ts#runRightsDom the staged server answers every request; the probe's
// own part is named — the bundles are built from `sourceRoot` and handed to the page in place of the served /app.js, /k15.js, /k15.css
// and /sitzung.css, so a mutant tree is measured against the same server.
// The session lives on FLEET_E2E_REPO (a fixture repo, Mangel 91) and is killed again at the end. Driven by e2e/dom.ts.
import { mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export interface K15StartLiveResult { claims: Record<string, boolean>; facts: Record<string, unknown> }
export interface K15StartLiveMutant { name: string; claim: keyof typeof K15_START_LIVE_CLAIM; file: string; needle: string; with: string }

export const K15_START_LIVE_CLAIM = {
  opens: "a click on a free place of the bar opens the start window with the repo's own agent — the old start window does not open",
  fenster: "Start in the start window, on the fixture repo as the repo's agent with „+ Rights“, gives a session on that place in that repo: the door took the Fassung the start brief showed (no 409), and the session's held start Fassung carries the rights sentence",
  closes: "after the start the window is gone, and the place it started stands with a session",
} as const;

// each mutant must turn its claim red; a needle that left the source throws
export const K15_START_LIVE_MUTANTS: readonly K15StartLiveMutant[] = [
  { name: "a free place opens no window", claim: "opens", file: "src/client.ts",
    needle: `row.onclick = () => openK15Entwurf({ slot: s.id });`, with: `row.onclick = () => undefined;` },
  { name: "the start window sends a Fassung its start brief did not show", claim: "fenster", file: "src/start-fenster.ts",
    // the open start's carry (the branch start beside it carries its own since it reads the branch's preview): this test starts /open
    needle: "...(a.fassungsHash && !rolle ? { fassung: a.fassungsHash } : {}), wahl: { ...wahl, ...(ziel ? { goal: ziel } : {}) }",
    with: "...(a.fassungsHash && !rolle ? { fassung: \"0\".repeat(64) } : {}), wahl: { ...wahl, ...(ziel ? { goal: ziel } : {}) }" },
];

// WHERE A PERSON PRESSES A FREE PLACE: its words „free · start a session“ (line 1 of src/client.ts#emptyRow; the press bubbles to the
// row's own onclick). Never the row's centre: with a last seat's line under it the centre lies on that line, which opens the reader.
const freeWords = (slot: number) => `document.querySelector('.slot.empty[data-slot="${slot}"] > .r1 .lbl')`;
// what the place carried when it was pressed: whether a last seat's line stood under its words, and what lies at the row's centre
const platzAt = (slot: number) => `(() => { const row = document.querySelector('.slot.empty[data-slot="${slot}"]'); if (!row) return null;
  const r = row.getBoundingClientRect(); const mitte = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { lastSeat: !!row.querySelector('.r2.lastseat'), mitte: mitte?.closest('.lastseat') ? 'lastseat' : mitte?.closest('.r1') ? 'r1' : mitte?.className ?? null }; })()`;

export async function runK15StartLiveDom(o: { base: string; token: string; repo: string; sourceRoot: string; mutate?: K15StartLiveMutant }): Promise<K15StartLiveResult> {
  const scratch = resolve(tmpdir(), `fleet-k15-start-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  const m = o.mutate;
  const mutantPath = m ? resolve(o.sourceRoot, m.file) : null;
  let applied = !m;
  const plugins = m ? [{ name: "k15-start-mutant", setup(build: Bun.PluginBuilder) {
    build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (path !== mutantPath) return;
      const source = readFileSync(path, "utf8");
      applied ||= source.includes(m.needle);
      return { contents: source.replace(m.needle, m.with), loader: "ts" };
    });
  } }] : [];
  const bundle = async (entry: string) => {
    const b = await Bun.build({ entrypoints: [resolve(o.sourceRoot, entry)], target: "browser", plugins });
    if (!b.success) throw new Error(b.logs.join("\n"));
    return b.outputs[0]!.text();
  };
  const appJs = await bundle("src/client.ts");
  const k15Js = await bundle("src/k15-entwurf.ts");
  const k15Css = readFileSync(resolve(o.sourceRoot, "public/k15.css"), "utf8");
  const sitzungCss = readFileSync(resolve(o.sourceRoot, "public/sitzung.css"), "utf8");
  if (!applied) { rmSync(scratch, { recursive: true, force: true }); throw new Error(`k15 start mutant: needle not in ${m?.file}: ${m?.needle.slice(0, 80)}`); }

  const OH = { "content-type": "application/json", authorization: `Bearer ${o.token}` };
  const own = (method: string, path: string, body?: unknown) =>
    fetch(o.base + path, { method, headers: OH, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  type Row = { id: number; cwd: string | null; openedAt?: number; harness?: string; model?: string | null; effort?: string;
    worktree?: { repo: string; branch: string } | null; repo?: string | null };
  const rows = async (): Promise<Row[]> => ((await (await own("GET", "/api/sessions")).json()) as { slots: Row[] }).slots;
  const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
  const claims: Record<string, boolean> = {};
  const facts: Record<string, unknown> = { mutant: m?.name ?? null };
  // one free place: the start window's session takes it, is read back and killed
  const free = (await rows()).find((r) => r.id <= 16 && !r.cwd);
  if (!free) { rmSync(scratch, { recursive: true, force: true }); throw new Error("k15 start: no free band slot"); }
  facts.slot = free.id;

  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("k15 start probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
  const browser = Bun.spawn([executable, "--headless", "--password-store=basic", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--remote-debugging-port=0", `--user-data-dir=${scratch}/profile`, "about:blank"], { stdout: "ignore", stderr: "pipe" });
  let socket: WebSocket | undefined;
  // THE FIXTURE REPO MUST BE CHOOSABLE: the window offers the repos of running sessions and the pinned ones (src/k15-zustand.ts#repoZeilen),
  // „Repo hinzufügen“ pins (POST /api/pins). The repo is pinned here as the owner adds one, and unpinned again; a full list
  // (server.ts#MAX_PINS) would push out another pin, so then nothing runs
  let pinned = false;
  try {
    const before = ((await (await own("GET", "/api/dirs?path=~")).json()) as { pins?: string[] }).pins ?? [];
    if (!before.includes(o.repo)) {
      if (before.length >= 20) throw new Error(`k15 start: ${before.length} pins, pinning the fixture repo would push one out`);
      pinned = (await own("POST", "/api/pins", { path: o.repo, on: true })).ok;
      if (!pinned) throw new Error("k15 start: the fixture repo could not be pinned");
    }
    let log = "";
    const endpoint = await Promise.race([
      (async () => { for await (const c of browser.stderr) { log += new TextDecoder().decode(c); const x = /DevTools listening on (ws:\/\/\S+)/.exec(log); if (x) return x[1]!; } throw new Error("browser exited: " + log); })(),
      Bun.sleep(45000).then(() => { throw new Error("browser CDP startup timeout: " + log); }),
    ]);
    socket = new WebSocket(endpoint);
    await new Promise<void>((ok, bad) => { socket!.onopen = () => ok(); socket!.onerror = () => bad(new Error("CDP connection failed")); });
    let serial = 0, sessionId: string | undefined;
    const pending = new Map<number, (v: Record<string, unknown>) => void>();
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((ok, bad) => {
      const id = ++serial;
      const t = setTimeout(() => { pending.delete(id); bad(new Error("CDP timeout: " + method)); }, 30000);
      pending.set(id, (v) => { clearTimeout(t); ok(v); });
      socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const served: Record<string, { body: string; type: string }> = {
      "/app.js": { body: appJs, type: "text/javascript" }, "/k15.js": { body: k15Js, type: "text/javascript" }, "/k15.css": { body: k15Css, type: "text/css" },
      "/sitzung.css": { body: sitzungCss, type: "text/css" } };
    socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) { pending.get(msg.id)?.(msg.error ? { error: msg.error } : msg.result ?? {}); pending.delete(msg.id); return; }
      if (msg.method === "Page.javascriptDialogOpening") { void send("Page.handleJavaScriptDialog", { accept: false }).catch(() => undefined); return; }
      // the substituted responses: the bundles and the stylesheet of the tree under test instead of the served ones
      if (msg.method === "Fetch.requestPaused" && msg.params) {
        const { requestId, request } = msg.params as { requestId: string; request: { url: string } };
        const f = served[new URL(request.url).pathname];
        if (!f) { void send("Fetch.continueRequest", { requestId }).catch(() => undefined); return; }
        void send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: f.type }],
          body: Buffer.from(f.body).toString("base64") }).catch(() => undefined);
      }
    };
    const target = await send("Target.createTarget", { url: "about:blank" });
    sessionId = String((await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId);
    await send("Fetch.enable", { patterns: ["/app.js", "/k15.js", "/k15.css", "/sitzung.css"].map((p) => ({ urlPattern: `${o.base}${p}*` })) });
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const evaluate = async <T>(expression: string): Promise<T | null> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      return r.exceptionDetails ? null : (r.result as { value: T }).value;
    };
    const wait = async (condition: string, ms = 8000): Promise<boolean> => !!await evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + ${ms};
      const tick = () => { let v = false; try { v = !!(${condition}); } catch {} if (v) return ok(true); if (Date.now() > until) return ok(false); setTimeout(tick, 50); }; tick(); })`);
    // a real pointer on the element's centre, as the owner's click. The point has to hold still over two frames: the preview
    // that follows a choice re-lays the window out, and a point measured before it lands beside the target — the Rights switch
    // went 23 px left with the column and the release hit its tile (the fixture rig waits the same way, k15-start-dom.ts#pointOf)
    const clickAt = (expression: string) => evaluate<{ x: number; y: number } | null>(`(() => { const e = ${expression}; if (!e) return null;
      e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const click = async (expression: string): Promise<boolean> => {
      let at = await clickAt(expression);
      for (let i = 0; i < 20 && at; i++) {
        await Bun.sleep(50);
        const again = await clickAt(expression);
        if (again && again.x === at.x && again.y === at.y) { at = again; break; }
        at = again;
      }
      if (!at) return false;
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      await Bun.sleep(120);
      return true;
    };
    await send("Page.navigate", { url: `${o.base}/?token=${o.token}` });
    await wait(`document.querySelector('.slot.empty[data-slot="${free.id}"]')`, 15000);
    const repos = JSON.stringify([o.repo, real(o.repo)]);

    // 1. the free place opens the start window; on the fixture repo the repo's agent with „Rights“ switched on (Builds) starts there, and
    // the door takes the Fassung its start brief showed. The press lands on the place's words „free · start a session“, as a person's
    // does: a place whose last seat ended inside the window carries a second line (src/zuletzt.ts#lastSeatLine) that reads that seat's
    // conversation, and the row's centre then lies on that line — a press there opens the reader, rightly, and no start window
    facts.platz = await evaluate(platzAt(free.id));
    await click(freeWords(free.id));
    const fenster = await wait(`document.querySelector('#shell-found.k15sitz .sf.s1 .sfag.repoag')`, 10000);
    if (fenster) {
      await click(`[...document.querySelectorAll('#shell-found .sfrepo')].find((r) => (${repos}).includes(r.dataset.repo))`);
      await wait(`(${repos}).includes(document.querySelector('#shell-found .sfrepo.sel')?.dataset.repo) && document.querySelector('#shell-found .sfag.repoag')`, 10000);
      await click(`document.querySelector('#shell-found .sfag.repoag')`);
      // „+ Rights“ is the switch on the Rights stone since the window's tiles (owner 26.10.): the old addon chips
      // (.sfaddon) went with the old window, so this step clicked nothing and the start carried no rights at all
      await click(`document.querySelector('#shell-found .sftile[data-b="rights"] .sfsw')`);
      await wait(`document.querySelector('#shell-found .sftile[data-b="rights"] .sfsw')?.getAttribute('aria-checked') === 'true'`, 5000);
    }
    const bereit = fenster && await wait(`document.querySelector('#shell-found .sftile[data-b="rights"]') && !document.querySelector('#shell-found .sfsheet.laedt')
      && document.querySelector('#shell-found .sfgo') && !document.querySelector('#shell-found .sfgo').disabled`, 15000);
    facts.fenster = await evaluate(`({ repo: document.querySelector('#shell-found .sfrepo.sel')?.dataset.repo ?? null,
      banner: document.querySelector('#shell-found .sfbanner h3')?.textContent ?? null, hint: document.querySelector('#shell-found .sfhint')?.textContent ?? null })`);
    if (bereit) await click(`document.querySelector('#shell-found .sfgo')`);
    const fensterZu = bereit && await wait(`!document.querySelector('#shell-found')`, 20000);
    if (!fensterZu) facts.fensterStehen = await evaluate(`document.querySelector('#shell-found .sfhint')?.textContent ?? null`);
    const amOrt = (await rows()).find((r) => r.id === free.id);
    const gehalten = amOrt?.cwd ? await (await own("GET", `/api/slots/${free.id}/fassung?anlass=laufend`)).json().catch(() => null) as
      { teile?: { id: string; abschnitte: { id: string; text?: string | null }[] }[]; festgehalten?: unknown } | null : null;
    const rechteSatz = gehalten?.teile?.find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === "darf")?.text ?? null;
    facts.fensterSlot = { cwd: amOrt?.cwd ?? null, rechteSatz: rechteSatz?.slice(0, 160) ?? null, festgehalten: !!gehalten?.festgehalten };
    claims.fenster = fensterZu && !!amOrt?.cwd && real(amOrt.cwd) === real(o.repo)
      && !!rechteSatz?.startsWith("FLEET SERVER RIGHTS (checked at Fleet's doors):") && rechteSatz.includes("seat.open — open a seat");

    // the window is open on a free place with the repo's agent; the old start window does not open
    claims.opens = fenster && !!await evaluate<boolean>(`!document.querySelector('.fdgo, .fdkind')`);
    claims.closes = fensterZu && !!amOrt?.cwd;
    return { claims, facts };
  } finally {
    socket?.close();
    browser.kill();
    // the started session goes again: its place, and a lane's worktree on the fixture repo
    const row = (await rows().catch(() => [] as Row[])).find((r) => r.id === free.id);
    if (row?.cwd) {
      await own("POST", `/api/slots/${free.id}/kill`, {}).catch(() => undefined);
      if (row.worktree) Bun.spawnSync(["git", "worktree", "remove", "--force", row.cwd], { cwd: row.worktree.repo });
    }
    if (pinned) await own("POST", "/api/pins", { path: o.repo, on: false }).catch(() => undefined);
    rmSync(scratch, { recursive: true, force: true });
  }
}

// THE START WINDOW'S ROLE SENTENCE AGAINST THE SEAT IT STARTS (PRUEFUNG-4, Zeile 191 a/b/c and the raw-id banner): the
// window may say only what the start of THIS agent in THIS folder will carry. Four inputs, each measured twice — the
// banner in the page, and the Fassung of the seat the same start opens (GET /api/slots/<n>/fassung): a saved role id
// that names no shelf role says the plain words and starts no stone; a shelf role in Fleet's own repo starts without the
// stone (server.ts#agentSteineFuer) and says the plain words; a shelf role in another repo starts with its stone and the
// page promises only that — the role by its name („Checker“, never the raw id, Zeile 151), its start text, no first
// message and no mode (a shelf role carries neither: server/setup-datei.ts#SetupRole); a copy of Fleet's own role starts
// with its stone and the page names it „Orchestrator“. Nothing here is stubbed: the staged server answers, the window
// starts real seats, they are killed again. Driven by e2e/dom.ts.
export const K15_ROLLE_SATZ_CLAIM = {
  gone: "an agent whose saved role names no shelf role opens with the plain words, and the seat it starts carries no role stone",
  tree: "an agent with a shelf role opened in Fleet's own repo starts without the role stone, and the page says the plain words",
  text: "an agent with a shelf role in another repo starts with the role's stone, and the page says only that — its role by its name and its start text, no first message, no mode",
  name: "a saved agent of Fleet's own role starts with the stone, and the page names it „Orchestrator“, never the raw id",
} as const;
export interface K15RolleSatzMutant { name: string; claim: keyof typeof K15_ROLLE_SATZ_CLAIM; file: string; needle: string; with: string }
export const K15_ROLLE_SATZ_MUTANTS: readonly K15RolleSatzMutant[] = [
  { name: "the page names a role that has no stone in the start", claim: "gone", file: "src/start-wahl.ts",
    needle: `a && rolle && stein && a.rolleLabel`, with: `rolle` },
  { name: "the page promises the role without reading the Fassung", claim: "tree", file: "src/start-fenster.ts",
    needle: `!!f && abschnitt(f, "liest", "rolle") !== null`, with: `f !== undefined` },
  { name: "the page promises first message and mode from the role", claim: "text", file: "src/start-wahl.ts",
    needle: `and reads its start text. `, with: `: its first message and its mode come from the role, and it brings what it carries whole. ` },
  { name: "the page names the role by its raw id", claim: "name", file: "src/start-wahl.ts",
    needle: `„${"${a.rolleLabel}"}“`, with: `„${"${rolle}"}“` },
];

export async function runK15RolleSatzDom(o: { base: string; token: string; repo: string; fleetRepo: string; sourceRoot: string; mutate?: K15RolleSatzMutant }): Promise<K15StartLiveResult> {
  const scratch = resolve(tmpdir(), `fleet-k15-satz-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(scratch, { recursive: true });
  const m = o.mutate;
  const mutantPath = m ? resolve(o.sourceRoot, m.file) : null;
  let applied = !m;
  const plugins = m ? [{ name: "k15-satz-mutant", setup(build: Bun.PluginBuilder) {
    build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
      if (path !== mutantPath) return;
      const source = readFileSync(path, "utf8");
      applied ||= source.includes(m.needle);
      return { contents: source.replace(m.needle, m.with), loader: "ts" };
    });
  } }] : [];
  const bundle = async (entry: string) => {
    const b = await Bun.build({ entrypoints: [resolve(o.sourceRoot, entry)], target: "browser", plugins });
    if (!b.success) throw new Error(b.logs.join("\n"));
    return b.outputs[0]!.text();
  };
  const appJs = await bundle("src/client.ts");
  const k15Js = await bundle("src/k15-entwurf.ts");
  const k15Css = readFileSync(resolve(o.sourceRoot, "public/k15.css"), "utf8");
  const sitzungCss = readFileSync(resolve(o.sourceRoot, "public/sitzung.css"), "utf8");
  if (!applied) { rmSync(scratch, { recursive: true, force: true }); throw new Error(`k15 satz mutant: needle not in ${m?.file}: ${m?.needle.slice(0, 80)}`); }
  const OH = { "content-type": "application/json", authorization: `Bearer ${o.token}` };
  const own = (method: string, path: string, body?: unknown) =>
    fetch(o.base + path, { method, headers: OH, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const rows = async (): Promise<{ id: number; cwd: string | null }[]> => ((await (await own("GET", "/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] }).slots;
  const executable = process.env.FLEET_E2E_BROWSER ?? Bun.which("chromium") ?? Bun.which("chromium-browser") ?? Bun.which("google-chrome") ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!Bun.file(executable).size) { rmSync(scratch, { recursive: true, force: true }); throw new Error("k15 satz probe needs Chromium (FLEET_E2E_BROWSER): " + executable); }
  const browser = Bun.spawn([executable, "--headless", "--password-store=basic", "--no-sandbox", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--remote-debugging-port=0", `--user-data-dir=${scratch}/profile`, "about:blank"], { stdout: "ignore", stderr: "pipe" });
  let socket: WebSocket | undefined;
  const claims: Record<string, boolean> = {};
  const facts: Record<string, unknown> = { mutant: m?.name ?? null, faelle: [] as unknown[] };
  const agents: string[] = [];
  const pins: string[] = [];
  // the one place this probe starts its seats on: the cleanup closes that place and no other, because every
  // other open place belongs to the instance (the base fixture's slots 1 and 2, which later modules read)
  let place: number | null = null;
  try {
    const before = ((await (await own("GET", "/api/dirs?path=~")).json()) as { pins?: string[] }).pins ?? [];
    for (const repo of [o.repo, o.fleetRepo]) {
      if (before.includes(repo)) continue;
      if (before.length + pins.length >= 20) throw new Error(`k15 satz: ${before.length} pins, pinning would push one out`);
      if ((await own("POST", "/api/pins", { path: repo, on: true })).ok) pins.push(repo);
    }
    let log = "";
    const endpoint = await Promise.race([
      (async () => { for await (const c of browser.stderr) { log += new TextDecoder().decode(c); const x = /DevTools listening on (ws:\/\/\S+)/.exec(log); if (x) return x[1]!; } throw new Error("browser exited: " + log); })(),
      Bun.sleep(45000).then(() => { throw new Error("browser CDP startup timeout: " + log); }),
    ]);
    socket = new WebSocket(endpoint);
    await new Promise<void>((ok, bad) => { socket!.onopen = () => ok(); socket!.onerror = () => bad(new Error("CDP connection failed")); });
    let serial = 0, sessionId: string | undefined;
    const pending = new Map<number, (v: Record<string, unknown>) => void>();
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Record<string, unknown>>((ok, bad) => {
      const id = ++serial;
      const t = setTimeout(() => { pending.delete(id); bad(new Error("CDP timeout: " + method)); }, 30000);
      pending.set(id, (v) => { clearTimeout(t); ok(v); });
      socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const served: Record<string, { body: string; type: string }> = {
      "/app.js": { body: appJs, type: "text/javascript" }, "/k15.js": { body: k15Js, type: "text/javascript" }, "/k15.css": { body: k15Css, type: "text/css" },
      "/sitzung.css": { body: sitzungCss, type: "text/css" } };
    socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) { pending.get(msg.id)?.(msg.error ? { error: msg.error } : msg.result ?? {}); pending.delete(msg.id); return; }
      if (msg.method === "Page.javascriptDialogOpening") { void send("Page.handleJavaScriptDialog", { accept: false }).catch(() => undefined); return; }
      if (msg.method === "Fetch.requestPaused" && msg.params) {
        const { requestId, request } = msg.params as { requestId: string; request: { url: string } };
        const f = served[new URL(request.url).pathname];
        if (!f) { void send("Fetch.continueRequest", { requestId }).catch(() => undefined); return; }
        void send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: f.type }],
          body: Buffer.from(f.body).toString("base64") }).catch(() => undefined);
      }
    };
    const target = await send("Target.createTarget", { url: "about:blank" });
    sessionId = String((await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId);
    await send("Fetch.enable", { patterns: ["/app.js", "/k15.js", "/k15.css", "/sitzung.css"].map((p) => ({ urlPattern: `${o.base}${p}*` })) });
    await send("Page.enable"); await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const evaluate = async <T>(expression: string): Promise<T | null> => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      return r.exceptionDetails ? null : (r.result as { value: T }).value;
    };
    const wait = async (condition: string, ms = 8000): Promise<boolean> => !!await evaluate<boolean>(`new Promise((ok) => { const until = Date.now() + ${ms};
      const tick = () => { let v = false; try { v = !!(${condition}); } catch {} if (v) return ok(true); if (Date.now() > until) return ok(false); setTimeout(tick, 50); }; tick(); })`);
    const clickAt = (expression: string) => evaluate<{ x: number; y: number } | null>(`(() => { const e = ${expression}; if (!e) return null;
      e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const click = async (expression: string): Promise<boolean> => {
      let at = await clickAt(expression);
      for (let i = 0; i < 20 && at; i++) {
        await Bun.sleep(50);
        const again = await clickAt(expression);
        if (again && again.x === at.x && again.y === at.y) { at = again; break; }
        at = again;
      }
      if (!at) return false;
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      await Bun.sleep(120);
      return true;
    };
    await send("Page.navigate", { url: `${o.base}/?token=${o.token}` });
    // tap the page's own agenten fetches: what the window's list really got (status, body) — 401s from a hand-rolled
    // Bearer probe say nothing, the page authenticates by its cookie
    await evaluate(`window.__fetchlog = []; const __of = window.fetch; window.fetch = (p, i) => __of(p, i).then((r) => {
      if (String(p).includes("/api/agenten")) { const c = r.clone(); c.text().then((t) => window.__fetchlog.push({ url: String(p), status: r.status, body: t.slice(0, 400) })).catch(() => {}); } return r; })`);
    const free = (await rows()).find((r) => r.id <= 16 && !r.cwd);
    if (!free) throw new Error("k15 satz: no free band slot");
    place = free.id;
    await wait(`document.querySelector('.slot.empty[data-slot="${free.id}"]')`, 15000);
    // one case = one agent, one repo, one start: the banner in the window, then the Fassung of the seat it opened
    const fall = async (wort: string, wahlen: Record<string, unknown>, repo: string): Promise<
      { kopf: string | null; satz: string | null; stein: string | null; modus: unknown; amOrt: boolean; zu: boolean; gezeigt: boolean; diagnose?: Record<string, unknown> | null }> => {
      const name = `satz-${wort}-${Date.now().toString(36)}`;
      const gemacht = await (await own("POST", "/api/agenten", { name, wahlen })).json() as { agent?: { id: string }; error?: string };
      if (!gemacht?.agent?.id) throw new Error(`k15 satz ${wort}: the agent could not be saved: ${gemacht?.error ?? "no id"}`);
      agents.push(gemacht.agent.id);
      // the case before killed this place's seat: the board says so only after its poll, so the probe waits for the
      // empty place before it clicks — a click on a place still shown occupied opens nothing
      await wait(`document.querySelector('.slot.empty[data-slot="${free.id}"]')`, 15000);
      const platz = await evaluate(platzAt(free.id));
      await click(freeWords(free.id));
      const fenster = await wait(`document.querySelector('#shell-found.k15sitz .sf.s1 .sfag.repoag')`, 10000);
      const repos = JSON.stringify([repo]);
      facts.fenster = fenster;
      await click(`[...document.querySelectorAll('#shell-found .sfrepo')].find((r) => (${repos}).includes(r.dataset.repo))`);
      const repoSel = await wait(`(${repos}).includes(document.querySelector('#shell-found .sfrepo.sel')?.dataset.repo)`, 8000);
      if (!repoSel) facts.repoSel = await evaluate(`({ zeilen: [...document.querySelectorAll('#shell-found .sfrepo')].map((r) => r.dataset.repo), sel: document.querySelector('#shell-found .sfrepo.sel')?.dataset.repo ?? null })`);
      // the saved agent stands behind „Show N more“ (start-fenster.ts#BEREIT_ZUERST): the window shows the first four
      // ready rows — the repo agent and Fleet's templates — so the probe opens the whole list before it reads the banner
      await click(`document.querySelector('#shell-found .sfmehr')`);
      await click(`[...document.querySelectorAll('#shell-found .sfag')].find((a) => a.querySelector('.sfagn')?.textContent === ${JSON.stringify(name)})`);
      const gezeigt = await wait(`document.querySelector('#shell-found .sfbanner') && !document.querySelector('#shell-found .sfsheet.laedt') && document.querySelector('#shell-found .sfgo') && !document.querySelector('#shell-found .sfgo').disabled`, 15000);
      const banner = await evaluate(`({ kopf: document.querySelector('#shell-found .sfbanner h3')?.textContent ?? null,
        satz: document.querySelector('#shell-found .sfbanner p')?.textContent ?? null })`) as { kopf: string | null; satz: string | null };
      let gestartet = false;
      if (gezeigt && banner.kopf !== null) gestartet = await click(`document.querySelector('#shell-found .sfgo')`);
      const zu = gestartet && await wait(`!document.querySelector('#shell-found')`, 20000);
      const amOrt = (await rows()).find((r) => r.id === free.id);
      const fassung = amOrt?.cwd ? await (await own("GET", `/api/slots/${free.id}/fassung?anlass=laufend`)).json().catch(() => null) as
        { teile?: { id: string; abschnitte: { id: string; text?: string | null }[] }[]; wahlen?: { permissionMode?: unknown } } | null : null;
      const stein = fassung?.teile?.find((t) => t.id === "liest")?.abschnitte.find((a) => a.id === "rolle")?.text ?? null;
      const stand: { kopf: string | null; satz: string | null; stein: string | null; modus: unknown; amOrt: boolean; zu: boolean; gezeigt: boolean; diagnose?: Record<string, unknown> | null } =
        { kopf: banner.kopf, satz: banner.satz, stein, modus: fassung?.wahlen?.permissionMode ?? null, amOrt: !!amOrt?.cwd, zu, gezeigt };
      if (!gezeigt) stand.diagnose = await evaluate(`(async () => ({ fenster: !!document.querySelector('#shell-found.k15sitz'),
        rows: [...document.querySelectorAll('#shell-found .sfag')].map((r) => ({ agent: r.dataset.agent ?? null, bereit: r.dataset.bereit ?? null, name: r.querySelector('.sfagn')?.textContent ?? null })),
        laedt: !!document.querySelector('#shell-found .sfsheet.laedt'), hint: document.querySelector('#shell-found .sfhint')?.textContent?.slice(0, 300) ?? null,
        fetchlog: window.__fetchlog ?? [] }))()`);
      (facts.faelle as unknown[]).push({ wort, ...stand, cwd: amOrt?.cwd ?? null, platz });
      if (amOrt?.cwd) await own("POST", `/api/slots/${free.id}/kill`, {}).catch(() => undefined);
      await own("DELETE", `/api/agenten/${encodeURIComponent(gemacht.agent.id)}`, {}).catch(() => undefined);
      return stand;
    };
    const PLAIN = "It brings what it carries whole.";
    // 191-a: the saved id names no shelf role — the plain words, and no stone in the seat
    const a = await fall("gone", { rolle: "gibts-nicht" }, o.repo);
    claims.gone = a.gezeigt && !!a.kopf?.endsWith(": starts as it was saved") && !!a.satz?.startsWith(PLAIN)
      && !a.stein?.includes("FLEET ROLE (gibts-nicht");
    // 191-b: the shelf role in Fleet's own repo — the seat starts without the stone, the page says the plain words
    const b = await fall("tree", { rolle: "checker" }, o.fleetRepo);
    claims.tree = b.gezeigt && !!b.kopf?.endsWith(": starts as it was saved") && !!b.satz?.startsWith(PLAIN)
      && !b.stein?.includes("FLEET ROLE (checker") && b.modus === null;
    // 191-c: the shelf role in another repo — the stone stands, and the page promises only the role's text: no first message, no mode
    const c = await fall("text", { rolle: "checker" }, o.repo);
    claims.text = c.gezeigt && !!c.kopf?.endsWith(": starts with its role")
      && !!c.satz?.startsWith("It starts with the role „Checker“ and reads its start text.")
      && !c.satz.includes("mode") && !c.satz.includes("first message")
      && !!c.stein?.includes("FLEET ROLE (checker") && c.modus === null;
    // the raw id never shows: Fleet's own role by the person's name for it (Zeile 151)
    const d = await fall("orch", { rolle: "orchestratorin" }, o.repo);
    claims.name = d.gezeigt && !!d.kopf?.endsWith(": starts with its role") && !!d.satz?.startsWith("It starts with the role „Orchestrator“ and reads its start text.")
      && !(d.kopf + d.satz).includes("orchestratorin") && !!d.stein?.includes("FLEET ROLE (orchestratorin");
    return { claims, facts };
  } finally {
    socket?.close();
    browser.kill();
    // a case that threw between its start and its own kill leaves its seat on `place`; the first occupied
    // place would be slot 1, and summary.ts met it closed in the nightly of 9.–11.11.
    const row = place === null ? undefined : (await rows().catch(() => [] as { id: number; cwd: string | null }[])).find((r) => r.id === place);
    if (row?.cwd) await own("POST", `/api/slots/${row.id}/kill`, {}).catch(() => undefined);
    for (const id of agents) await own("DELETE", `/api/agenten/${encodeURIComponent(id)}`, {}).catch(() => undefined);
    for (const p of pins) await own("POST", "/api/pins", { path: p, on: false }).catch(() => undefined);
    rmSync(scratch, { recursive: true, force: true });
  }
}
