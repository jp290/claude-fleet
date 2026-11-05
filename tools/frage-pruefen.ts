// THE CHAT ANSWERS A REAL SEAT'S QUESTION, THROUGH A REAL BROWSER (server/frage.ts, src/frage.ts). Owner 3.11.: he answers a
// seat's choice question in Fleet's chat, on his phone too. This is the proof that does not simulate anything: a real Claude Code
// seat (Haiku 5.5, auto) on a test instance asks with AskUserQuestion, a real Chromium or WebKit clicks the card at phone width
// and on a laptop, and the seat's own transcript says what reached it. Needs `./testinstanz.sh up mixed --real-seats` (at most two
// real seats on the machine; this uses one, and `--end` closes it).
//
//   bun tools/frage-pruefen.ts --dir /tmp/fleet-testinstanz-<n> [--slot 14] [--engines chromium,webkit] [--views phone,laptop]
//                              [--cases single,multi,text,several,refusals] [--end]
//
// Point 1, per engine × view × case: the answer in the transcript equals the answer chosen in the card, exactly.
// Point 2 (refusals, chromium at phone width): the card leaves when the terminal answers; a click on a card that is stale (the seat
// went on, another dialog stands, a new occupant sits there) types nothing into the pane and says so; a double tap sends once.
// "Types nothing" is read from the pane itself: its screen is the same before and after the click.
// Every wait is on a condition (the pane, the transcript, the DOM) with a deadline; no sleep stands in for one. Exit 1 on any claim red.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pressArgs, PRESSED } from "../server/frage";

const arg = (k: string, d?: string): string | undefined => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const dir = arg("--dir");
if (!dir) { console.error("--dir /tmp/fleet-testinstanz-<n> is required"); process.exit(2); }
const slot = Number(arg("--slot", "14"));
const engines = (arg("--engines", "chromium,webkit") ?? "").split(",").filter(Boolean);
const views = (arg("--views", "phone,laptop") ?? "").split(",").filter(Boolean);
const caseNames = (arg("--cases", "single,multi,text,several,long,four,longtext,url,refusals,checks,programs,taps,race,texts,typed,quiet,back,tall,slash,inflight,wrapped,slowdoor,widths") ?? "").split(",").filter(Boolean);
// the refusals and checks one by one (a mutant run needs only the one it must turn red): terminal, wentOn, picker, otherq, rewind, occupant, double; of `checks`: narrow, looks, door, stopped, audit; of `programs`: split, plain
const only = (arg("--only", "terminal,wentOn,picker,otherq,rewind,occupant,double,narrow,looks,door,stopped,audit,split,plain") ?? "").split(",").filter(Boolean);
const state: Record<string, string> = Object.fromEntries(readFileSync(join(dir, "testinstanz.state"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const token = readFileSync(join(dir, ".testinstanz.token"), "utf8").trim();
const base = `http://${state.host}:${state.port}`;
// the seat's folder under the instance's home, also the seat's name on the board
const seatName = arg("--seat", `frage-seat-${slot}`)!;
const cwd = join(dir, "home", seatName);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}
const api = async (method: string, path: string, body?: unknown): Promise<unknown> => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return r.json().catch(() => null);
};
const tmux = async (...a: string[]): Promise<string> => {
  const p = Bun.spawn(["tmux", "-L", state.sock!, ...a], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  await p.exited;
  return out;
};
const pane = () => tmux("capture-pane", "-p", "-t", `s${slot}`);
// the pane once it stopped painting: two reads apart are the same (a clock or a spinner line is no "key typed")
const stablePane = async (): Promise<string> => { let a = await pane(); for (let i = 0; i < 40; i++) { await sleep(400); const b = await pane(); if (a === b) return b; a = b; } return a; };
// the pane's width as the phone's terminal view sets it (viewport 390 → 61 columns, 375 → 58, 360 → 56, 320 → 50) or a laptop's
const paneCols = async (cols: number, rows = 60): Promise<void> => { await tmux("resize-window", "-t", `s${slot}`, "-x", String(cols), "-y", String(rows)); await sleep(600); };
// the chat's own reads are held (the live state and the question's GET), so a card stands while the seat moves on: his tap is then the late click
const holdReads = async (page: Page): Promise<void> => {
  await page.raw.route(`**/api/slots/${slot}/live*`, (r) => { void r.abort(); });
  await page.raw.route(`**/api/slots/${slot}/question`, (r) => { if (r.request().method() === "GET") void r.abort(); else void r.continue(); });
};
// CLAUDE CODE'S AGENT VIEW: on an empty prompt Left opens it, and there every prompt starts a new session in his agent list and never reaches the seat. A driver stood
// in it for an hour and made 40 of them (check 6). So nothing is typed when the pane shows it, and the run ends; the list must not grow.
const AGENT_VIEW = "describe a task for a new session";
const jobs = (): number => { try { return readdirSync(join(homedir(), ".claude", "jobs")).length; } catch { return 0; } };
const jobs0 = jobs();
const sendToSeat = async (text: string) => {
  if ((await pane()).includes(AGENT_VIEW)) { console.log("RED  the agent view stands: nothing typed, the run ends"); await tmux("send-keys", "-t", `s${slot}`, "Escape"); process.exit(3); }
  await tmux("send-keys", "-t", `s${slot}`, "-l", text); await tmux("send-keys", "-t", `s${slot}`, "Enter");
};

// --- the seat and its transcript -------------------------------------------------------------------------------------
async function ensureSeat(): Promise<void> {
  mkdirSync(cwd, { recursive: true });
  const live = await api("GET", `/api/slots/${slot}/live`) as { turn?: string; error?: string } | null;
  if (live?.turn) return;
  const r = await api("POST", `/api/slots/${slot}/open`, { cwd, model: "claude-haiku-5-5", effort: "low" }) as { ok?: boolean; error?: string } | null;
  if (!r?.ok) throw new Error(`the seat did not open: ${r?.error}`);
  await until("the seat's prompt", async () => (await pane()).includes("❯"), 60_000);
}
// every transcript of the seat's folder, oldest first (a /clear starts a new one)
function transcripts(): string[] {
  const root = join(homedir(), ".claude", "projects");
  const want = cwd.replace(/^\/tmp\//, "/private/tmp/").replace(/[^a-zA-Z0-9]/g, "-");
  const d = join(root, want);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".jsonl")).map((f) => ({ f: join(d, f), t: statSync(join(d, f)).mtimeMs })).sort((a, b) => a.t - b.t).map((x) => x.f);
}
// every AskUserQuestion result the seat's transcripts hold so far, oldest first
function results(): { answers: Record<string, string> }[] {
  return transcripts().flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((l) => {
    if (!l.includes('"toolUseResult"') || !l.includes('"answers"')) return [];
    try { const a = (JSON.parse(l) as { toolUseResult?: { answers?: Record<string, string> } }).toolUseResult?.answers; return a ? [{ answers: a }] : []; } catch { return []; }
  }));
}
const asking = async (): Promise<boolean> => ((await api("GET", `/api/slots/${slot}/live`)) as { turn?: string } | null)?.turn === "asking";
// a seat that was interrupted (Esc) takes the next prompt like a ready one
const idle = async (): Promise<boolean> => ["ready", "interrupted"].includes(((await api("GET", `/api/slots/${slot}/live`)) as { turn?: string } | null)?.turn ?? "");

// --- the questions each case makes the seat ask ----------------------------------------------------------------------
// `sends`: the taps that send (a tab at a time: each answer is one POST, and the review's Send one more)
interface Case { name: string; prompt: string; act(p: Page): Promise<void>; expect: Record<string, string>; sends: number }
const ask = (spec: string) => `Use the AskUserQuestion tool now, exactly as specified, and do nothing else. ${spec}`;
// 500 characters of plain words, two spaces in it
const LONG = Array.from({ length: 80 }, (_, i) => `w${i}x`).join(" ").slice(0, 500).trim().replace("w1x w2x", "w1x  w2x");
const URL = `https://example.com/${"a".repeat(230 - 33)}/end?x=1`;
const CASES: Record<string, Case> = {
  single: { name: "one question, one choice", expect: { "Which fruit do you want?": "Pear" }, sends: 1,
    prompt: ask(`One question "Which fruit do you want?" header Fruit, single select, options Apple (a crisp round fruit), Pear (a soft bell-shaped fruit), Fig (a sweet one).`),
    act: async (p) => { await p.tap(".maskopt", "Pear"); } },
  multi: { name: "one question, several choices", expect: { "Which letters do you need?": "P, R" }, sends: 1,
    prompt: ask(`One question "Which letters do you need?" header Letters, multiSelect true, options P (letter P), Q (letter Q), R (letter R).`),
    act: async (p) => { await p.tap(".maskopt", "P"); await p.tap(".maskopt", "R"); await p.tap(".masksend"); } },
  text: { name: "one question, his own text", expect: { "Which colour do you want?": "Teal, a bit darker" }, sends: 1,
    prompt: ask(`One question "Which colour do you want?" header Colour, single select, options Red (warm), Blue (cool).`),
    act: async (p) => { await p.fill(".maskown", "Teal, a bit darker"); await p.press(".maskown", "Enter"); } },
  long: { name: "long descriptions, read at a glance", expect: { "Which release should we ship next?": "Beta 3.0" }, sends: 1,
    prompt: ask(`One question "Which release should we ship next?" header Release, single select, three options: "Stable 2.4" with a description of two full sentences, over 150 characters, about bug fixes and low risk; "Beta 3.0" with a description of two full sentences, over 150 characters, about the new sync engine still being tested; "Hotfix 2.4.1" with a description of two full sentences, over 150 characters, about one data-loss fix that ships within a day.`),
    act: async (p) => { await p.tap(".maskopt", "Beta 3.0"); } },
  several: { name: "three questions in one dialog", expect: { "Which release should we ship?": "Beta 3.0", "Which platforms do we target?": "iOS, Web, and tablets", "When should it go out?": "This week" }, sends: 4,
    prompt: ask(`Three questions in ONE call. Q1 "Which release should we ship?" header Release, single select, options "Stable 2.4" (only bug fixes) and "Beta 3.0" (new sync engine). Q2 "Which platforms do we target?" header Platforms, multiSelect true, options iOS, Android, Web (short descriptions). Q3 "When should it go out?" header When, single select, options Today and "This week".`),
    act: async (p) => {
      const onTab = (h: string) => p.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is(${JSON.stringify(h)})`, { timeout: 30_000 });
      await p.tap(".maskopt", "Beta 3.0"); await onTab("Platforms");
      await p.tap(".maskopt", "iOS"); await p.tap(".maskopt", "Web"); await p.fill(".maskown", "and tablets"); await p.tap(".masksend"); await onTab("When");
      await p.tap(".maskopt", "This week");
      await p.raw.waitForSelector(".maskreview", { timeout: 30_000 }); await p.tap(".masksend");
    } },
  // THE DIALOG THAT STARTED THIS WORK: four tabs, questions of 90 characters and more that wrap on the phone's columns, an answer with two spaces
  four: { name: "four tabs, long questions, two spaces in a text", sends: 5,
    expect: { "Which of the two rollout strategies should we use for the billing migration next week, given the freeze that starts on Friday?": "Phased",
      "Which platforms do we target first when the release goes out, and does the order matter to the support team?": "iOS, Web, and  a   gap",
      "Anything the on-call engineer should know before the first batch of accounts moves over?": "two  spaces here", "When should it go out?": "Later" },
    prompt: ask(`Four questions in ONE call, in this order, each with exactly these words. Q1 "Which of the two rollout strategies should we use for the billing migration next week, given the freeze that starts on Friday?" header Rollout, single select, options "Big bang" (Everything at once on Tuesday.) and "Phased" (Account by account over the week, with a rollback plan for each batch of accounts.). Q2 "Which platforms do we target first when the release goes out, and does the order matter to the support team?" header Platforms, multiSelect true, options iOS (Apple phones.), Android (Google phones.), Web (Browser.). Q3 "Anything the on-call engineer should know before the first batch of accounts moves over?" header Notes, single select, options Nothing (All clear.) and "Call me" (Phone first.). Q4 "When should it go out?" header When, single select, options Today (Now.) and Later (Next week.).`),
    act: async (p) => {
      const onTab = (h: string) => p.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is(${JSON.stringify(h)})`, { timeout: 30_000 });
      await p.tap(".maskopt", "Phased"); await onTab("Platforms");
      await p.tap(".maskopt", "iOS"); await p.tap(".maskopt", "Web"); await p.fill(".maskown", "and  a   gap"); await p.tap(".masksend"); await onTab("Notes");
      await p.fill(".maskown", "two  spaces here"); await p.press(".maskown", "Enter"); await onTab("When");
      await p.tap(".maskopt", "Later");
      await p.raw.waitForSelector(".maskreview", { timeout: 30_000 }); await p.shot(`four-${p.view}-review`); await p.tap(".masksend");
    } },
  // his own text up to the card's limit (500 characters), on the phone's columns it wraps over many lines of the row
  // a pasted link is a normal answer on a phone: 230 characters, no space, so the pane breaks it inside the word (check 2, defect C)
  url: { name: "a pasted link of 230 characters", sends: 1, expect: { "Which colour do you want?": URL },
    prompt: ask(`One question "Which colour do you want?" header Colour, single select, options Red (warm), Blue (cool).`),
    act: async (p) => { await p.fill(".maskown", URL); await p.press(".maskown", "Enter"); } },
  longtext: { name: "his own text, 500 characters", sends: 1, expect: { "Which colour do you want?": LONG },
    prompt: ask(`One question "Which colour do you want?" header Colour, single select, options Red (warm), Blue (cool).`),
    act: async (p) => { await p.fill(".maskown", LONG); await p.press(".maskown", "Enter"); } },
};

// --- the browser -----------------------------------------------------------------------------------------------------
type PwPage = { getByText(t: string, o?: unknown): { first(): { click(): Promise<void> } }; goto(u: string): Promise<unknown>; evaluate<T>(f: string | ((a: never) => T), a?: unknown): Promise<T>; screenshot(o: { path: string }): Promise<unknown>; click(s: string, o?: unknown): Promise<void>;
  fill(s: string, v: string): Promise<void>; press(s: string, k: string): Promise<void>; locator(s: string, o?: unknown): { first(): { click(o?: unknown): Promise<void>; tap?(o?: unknown): Promise<void>; waitFor(o?: unknown): Promise<void>; isVisible(): Promise<boolean> }; count(): Promise<number> };
  waitForSelector(s: string, o?: unknown): Promise<unknown>; route(u: string, h: (r: { continue(): Promise<void>; abort(): Promise<void>; request(): { method(): string } }) => unknown): Promise<void>; unroute(u: string): Promise<void>;
  on(e: string, h: (x: { url(): string; method(): string; text?(): string }) => void): void; mouse: { click(x: number, y: number): Promise<void> }; waitForTimeout(ms: number): Promise<void>; setViewportSize(s: { width: number; height: number }): Promise<void> };
interface Page { raw: PwPage; view: "phone" | "laptop"; posts: string[]; toasts(): Promise<string[]>; tap(sel: string, text?: string): Promise<void>; fill(sel: string, v: string): Promise<void>; press(sel: string, k: string): Promise<void>; shot(name: string): Promise<void> }
const VIEWPORT = { phone: { width: 390, height: 844 }, laptop: { width: 1440, height: 900 } } as const;
async function open(engine: string, view: "phone" | "laptop", width?: number): Promise<{ page: Page; close(): Promise<void> }> {
  const pw = await import(Bun.resolveSync("playwright-core", process.cwd()).replace(/\/index\.[mc]?js$/, "/index.mjs")) as { chromium: { launch(o?: unknown): Promise<B> }; webkit: { launch(): Promise<B> } };
  type B = { newContext(o: unknown): Promise<{ newPage(): Promise<PwPage>; close(): Promise<void> }>; close(): Promise<void> };
  const browser = engine === "webkit" ? await pw.webkit.launch() : await pw.chromium.launch({ executablePath: process.env.FLEET_E2E_BROWSER ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const ctx = await browser.newContext({ viewport: width ? { width, height: VIEWPORT[view].height } : VIEWPORT[view], hasTouch: view === "phone", isMobile: view === "phone" && engine !== "firefox" });
  const raw = await ctx.newPage();
  const posts: string[] = [];
  raw.on("request", (r) => { if (r.url().includes(`/api/slots/${slot}/question`) && r.method() === "POST") posts.push(r.url()); });
  await raw.goto(`${base}/?token=${token}`);
  await sleep(2500);
  // the client's toasts are short-lived divs on <body>: collect what they said
  await raw.evaluate(() => {
    const w = window as unknown as { __toasts: string[] };
    w.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.style.position === "fixed" && n.innerText.trim()) w.__toasts.push(n.innerText.trim()); }).observe(document.body, { childList: true });
  });
  // a card that comes up takes no tap for a moment (a replaced card: a second after his last tap); the driver stamps each card when it appears and
  // acts only on a card older than that, as a person reading the question would
  await raw.evaluate(() => {
    const stamp = (n: Node): void => { if (n instanceof HTMLElement) for (const m of n.matches(".mask") ? [n] : [...n.querySelectorAll<HTMLElement>(".mask")]) m.dataset.born = String(Date.now()); };
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) stamp(n); }).observe(document.body, { childList: true, subtree: true });
  });
  const calm = async (): Promise<void> => { await (raw as unknown as { waitForFunction(f: () => boolean, a?: unknown, o?: unknown): Promise<unknown> }).waitForFunction(() => { const m = document.querySelector<HTMLElement>(".mask"); return !m || Date.now() - Number(m.dataset.born ?? 0) > 1500; }, undefined, { timeout: 15000 }); };
  const page: Page = {
    raw, view, posts,
    toasts: async () => raw.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts.slice()),
    tap: async (sel, text) => { const l = text ? raw.locator(`${sel}:has(.maskl:text-is(${JSON.stringify(text)}))`) : raw.locator(sel); const f = l.first(); await f.waitFor({ state: "visible", timeout: 15000 }); await calm(); await (view === "phone" && f.tap ? f.tap() : f.click()); },
    fill: async (sel, v) => { await calm(); await raw.fill(sel, v); },
    press: async (sel, k) => { await calm(); await raw.press(sel, k); },
    shot: async (name) => { await raw.screenshot({ path: join(process.env.FRAGE_SHOTS ?? "/tmp", `frage-${name}.png`) }); },
  };
  await openChat(page);
  return { page, close: async () => { await ctx.close(); await browser.close(); } };
}
// the session's chat view: the phone through its title, "Sessions" and the chat button; the laptop through the bar's row and the view toggle
async function openChat(p: Page): Promise<void> {
  const r = p.raw;
  const label = seatName;
  if (p.view === "phone") {
    await r.click("#mpill"); await r.click("#mslot");
    await r.locator(".mshrow", { hasText: label }).first().click();
    await sleep(1200);
    await r.click("#mpill"); await r.click("#mview");
  } else {
    await r.getByText(label, { exact: true }).first().click();
    await sleep(1200);
    await r.evaluate(() => {
      const pane = [...document.querySelectorAll<HTMLElement>(".pane")].find((e) => e.offsetParent && e.classList.contains("focused")) ?? document.querySelector<HTMLElement>(".pane");
      if (pane?.classList.contains("chat")) return;
      [...document.querySelectorAll<HTMLElement>(".viewtoggle")].find((e) => e.offsetParent)?.click();
    });
  }
  await sleep(800);
}

// --- the claims ------------------------------------------------------------------------------------------------------
const report: { claim: string; ok: boolean; detail: string }[] = [];
const claim = (name: string, ok: boolean, detail = ""): void => { report.push({ claim: name, ok, detail }); console.log(`${ok ? "ok  " : "RED "} ${name}${detail ? ` — ${detail}` : ""}`); };

// a seat with a dialog still open (a case that went red) is closed with Esc before the next case
async function settle(): Promise<void> {
  for (let i = 0; i < 4 && !(await idle()); i++) { await tmux("send-keys", "-t", `s${slot}`, "Escape"); await sleep(1500); }
  await until("the seat idle", idle, 90_000);
}
// the model is asked once more when it answered in words instead of asking (a Haiku turn that does not call the tool is no claim of ours)
async function seatAsks(c: Case): Promise<number> {
  for (let attempt = 0; ; attempt++) {
    await settle();
    // each question starts after /clear: a seat refuses to ask after a few Esc cancels in one conversation (the check of 3.11.)
    await sendToSeat("/clear"); await sleep(2500); await until("the seat idle", idle, 90_000);
    const before = results().length;
    await sendToSeat(c.prompt);
    try { await until("the seat's question", asking, 60_000); return before; } catch (e) { if (attempt >= 1) throw e; }
  }
}
// THE TEXT HE READS: the description under an option and the heading above a question follow the chat's Text size (--chat-fs), are at least 13 px
// at its default, and their ink reads on its ground at 4.5:1 or more — measured on the page's computed colours, not on the stylesheet's words
async function schrift(page: Page, tag: string): Promise<void> {
  const m = await page.raw.evaluate(() => {
    const px = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
    const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!); };
    const ground = (e: Element | null): number[] => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return [0, 0, 0]; };
    const ratio = (e: Element) => { const a = lum(rgb(getComputedStyle(e).color)), b = lum(ground(e)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const d = document.querySelector(".maskd")!, h = document.querySelector(".maskh")!, l = document.querySelector(".maskl")!;
    const at = { d: px(d), h: px(h), l: px(l), cd: ratio(d), ch: ratio(h) };
    document.documentElement.style.setProperty("--chat-fs", "20px");
    const big = { d: px(d), h: px(h) };
    const wraps = Math.round(d.getBoundingClientRect().height / parseFloat(getComputedStyle(d).lineHeight));
    d.scrollIntoView({ block: "center" });
    return { at, big, wraps, weight: [getComputedStyle(l).fontWeight, getComputedStyle(d).fontWeight] };
  });
  await page.shot(`${tag.split(":")[0]!.replace(" ", "-")}-long-text20`);
  await page.raw.evaluate(() => document.documentElement.style.removeProperty("--chat-fs"));
  const ok = m.at.d >= 13 && m.at.h >= 13 && m.big.d >= 19 && m.big.h >= 19 && m.at.cd >= 4.5 && m.at.ch >= 4.5 && Number(m.weight[0]) > Number(m.weight[1]);
  claim(`the description and the heading are text he reads — ${tag}`, ok, `description ${m.at.d.toFixed(1)} px (${m.at.cd.toFixed(1)}:1 on its row), heading ${m.at.h.toFixed(1)} px (${m.at.ch.toFixed(1)}:1 on the black), the name ${m.at.l.toFixed(1)} px weight ${m.weight[0]}; Text 20 px moves them to ${m.big.d.toFixed(1)} / ${m.big.h.toFixed(1)}; the first description wraps to ${m.wraps} lines`);
}
// THE FORM'S SHAPE AND ITS WORDS, measured on the page: every option sits in one column (left and right edges equal across all questions,
// inside the viewport), and the only words on the card that are not the seat's are "Send", the "✓" glyph and "Type something"
async function gestalt(page: Page, tag: string): Promise<void> {
  const m = await page.raw.evaluate(() => {
    const root = document.querySelector(".mask")!;
    const opts = [...root.querySelectorAll<HTMLElement>(".maskopt")].map((o) => { const r = o.getBoundingClientRect(); return [r.left, r.right]; });
    const lefts = opts.map((o) => o[0]!), rights = opts.map((o) => o[1]!);
    const clone = root.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".maskh, .maskt, .maskl, .maskd, .maskchip").forEach((n) => n.remove());
    const own = [...new Set((clone.textContent ?? "").replaceAll("✓", " ✓ ").split(/\s+/).filter(Boolean))];
    const hints = [...root.querySelectorAll<HTMLInputElement>("input")].flatMap((i) => [i.placeholder, i.getAttribute("aria-label") ?? ""]);
    return { n: opts.length, spreadL: Math.max(...lefts) - Math.min(...lefts), spreadR: Math.max(...rights) - Math.min(...rights), right: Math.max(...rights), left: Math.min(...lefts), vw: document.documentElement.clientWidth, own, hints: [...new Set(hints)] };
  });
  const words = m.own.every((w) => w === "✓" || w === "Send") && m.hints.every((h) => h === "Type something");
  const ok = m.n > 0 && m.spreadL < 0.5 && m.spreadR < 0.5 && m.left >= 0 && m.right <= m.vw && words;
  claim(`one column, and no word of ours but Send / ✓ / Type something — ${tag}`, ok, `${m.n} options, left spread ${m.spreadL.toFixed(2)} px, right spread ${m.spreadR.toFixed(2)} px, ${m.left.toFixed(0)}..${m.right.toFixed(0)} of ${m.vw} px; own words ${JSON.stringify(m.own)}, hints ${JSON.stringify(m.hints)}`);
}
async function pointOne(engine: string, view: "phone" | "laptop", name: string): Promise<void> {
  const c = CASES[name]!;
  const tag = `${engine} ${view}: ${c.name}`;
  const { page, close } = await open(engine, view);
  try {
    await paneCols(view === "phone" ? 61 : 200);
    const before = await seatAsks(c);
    await page.raw.waitForSelector(".mask", { timeout: 30_000 });
    await page.shot(`${engine}-${view}-${name}-card`);
    await gestalt(page, tag);
    if (name === "long") await schrift(page, tag);
    await c.act(page);
    const got = await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 45_000);
    const ok = JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(c.expect).sort());
    claim(`the seat's transcript holds what the chat chose — ${tag}`, ok, ok ? "" : `got ${JSON.stringify(got)}, chose ${JSON.stringify(c.expect)}`);
    await until("the card gone", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
    claim(`the card leaves once answered — ${tag}`, true);
    if (page.posts.length !== c.sends) claim(`one tap, one send — ${tag}`, false, `${page.posts.length} sends, expected ${c.sends}`);
  } catch (e) {
    claim(`the seat's transcript holds what the chat chose — ${tag}`, false, String((e as Error).message));
    await page.shot(`${engine}-${view}-${name}-red`).catch(() => {});
    await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {});
  } finally { await close(); }
}

// terminal keys that answer the first question of a one-question dialog: the cursor to row `n` (0-based), Enter
const terminalPick = async (n: number) => { for (let i = 0; i < n; i++) await tmux("send-keys", "-t", `s${slot}`, "Down"); await tmux("send-keys", "-t", `s${slot}`, "Enter"); };
const FRUIT = CASES.single!;
async function refusals(engine: string): Promise<void> {
  // the card, then the terminal answers: the card leaves the chat
  if (only.includes("terminal")) {
    const { page, close } = await open(engine, "phone");
    try {
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await terminalPick(0);
      await until("the card gone", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
      const got = await until("the terminal's answer", () => (results().length > before ? results()[results().length - 1]!.answers : null), 45_000);
      claim("answered in the terminal, the form leaves the chat — and the terminal's answer stands", got["Which fruit do you want?"] === "Apple", JSON.stringify(got));
    } catch (e) { claim("answered in the terminal, the form leaves the chat", false, String((e as Error).message)); await tmux("send-keys", "-t", `s${slot}`, "Escape"); } finally { await close(); }
  }
  // a click on a card that is stale: the live state is held back so the card stands while the seat moves on
  const stale = async (name: string, move: () => Promise<void>, expectStillOpen: boolean): Promise<void> => {
    const { page, close } = await open(engine, "phone");
    try {
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      // hold the chat's live polls: the card cannot leave on its own now
      await holdReads(page);
      await sleep(400);
      await move();
      const screen = await stablePane();
      const posts = page.posts.length;
      await page.tap(".maskopt", "Pear");
      await until("the click answered", async () => page.posts.length > posts, 15_000);
      await until("the card spent", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
      const after = await stablePane();
      const said = (await page.toasts()).join(" | ");
      claim(`a late click types nothing and says so — ${name}`, after === screen && /Too late|Not sent/.test(said), `pane ${after === screen ? "unchanged" : "CHANGED"}, said "${said}"`);
      if (expectStillOpen) claim(`…and the other dialog still stands — ${name}`, /Enter to (select|continue|set)/.test(after) || after.includes("Esc to cancel"), "");
      void before;
    } catch (e) { claim(`a late click types nothing and says so — ${name}`, false, String((e as Error).message)); } finally { await close(); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); await sleep(500); }
  };
  if (only.includes("wentOn")) await stale("the seat went on", async () => { await terminalPick(1); await until("the seat idle", idle, 60_000); }, false);
  if (only.includes("picker")) await stale("another dialog stands (the model picker)", async () => { await terminalPick(0); await until("the seat idle", idle, 60_000); await sendToSeat("/model"); await until("the picker", async () => (await pane()).includes("Select model"), 20_000); }, true);
  // another QUESTION dialog (other headers) stands where the card's question stood: the strip of the dialog is not the card's
  if (only.includes("otherq")) await stale("another question stands (other headers)", async () => { await terminalPick(0); await until("the seat idle", idle, 60_000); await sendToSeat(CASES.multi!.prompt); await until("the other question", asking, 60_000); }, true);
  if (only.includes("rewind")) await stale("another dialog stands (the rewind list)", async () => { await terminalPick(0); await until("the seat idle", idle, 60_000); await until("the rewind list", async () => { if (!(await pane()).includes("Enter to continue")) { await tmux("send-keys", "-t", `s${slot}`, "Escape", "Escape"); await sleep(2500); } return (await pane()).includes("Enter to continue"); }, 30_000); }, true);
  // a new occupant: the slot closes and opens again with a seat that asks the same question; the old card's answer finds nothing
  if (only.includes("occupant")) {
    const { page, close } = await open(engine, "phone");
    try {
      await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await holdReads(page);
      await api("POST", `/api/slots/${slot}/kill`, {});
      await until("the slot closed", async () => ((await api("GET", `/api/slots/${slot}/live`)) as { error?: string } | null)?.error, 20_000);
      await ensureSeat();
      await seatAsks(FRUIT);
      const screen = await pane();
      const posts = page.posts.length;
      await page.tap(".maskopt", "Pear");
      await until("the click answered", async () => page.posts.length > posts, 15_000);
      await until("the card spent", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
      claim("a late click types nothing and says so — a new occupant sits in the slot", (await pane()) === screen && /Too late|Not sent/.test((await page.toasts()).join(" ")), "");
      await tmux("send-keys", "-t", `s${slot}`, "Escape");
    } catch (e) { claim("a late click types nothing and says so — a new occupant", false, String((e as Error).message)); } finally { await close(); }
  }
  // a double tap sends once
  if (only.includes("double")) {
    const { page, close } = await open(engine, "phone");
    try {
      const before = await seatAsks(CASES.multi!);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await page.tap(".maskopt", "Q");
      await page.raw.evaluate(() => { const b = document.querySelector<HTMLButtonElement>(".masksend")!; b.click(); b.click(); });
      await until("the answer", () => (results().length > before ? results()[results().length - 1]!.answers : null), 45_000);
      await sleep(1500);
      claim("a double tap sends once", page.posts.length === 1 && results().length === before + 1 && !(await page.toasts()).some((t) => /Too late/.test(t)), `${page.posts.length} sends`);
    } catch (e) { claim("a double tap sends once", false, String((e as Error).message)); } finally { await close(); }
  }
}

// --- what the check of 3.11. found, on the real stack ---------------------------------------------------------------------
// the rows of this slot's questions since `since` (ms): a count against a window of the latest events would lose rows when other events crowd them out
const auditRows = async (since = 0): Promise<{ detail: string; keys?: number; typed?: number; tab?: number }[]> => {
  const r = (await api("GET", "/api/audit?limit=5000")) as { events?: { ts?: number; event?: string; slot?: number; detail?: string; keys?: number; typed?: number; tab?: number }[] } | null;
  return (r?.events ?? []).filter((e) => e.event === "slot_question" && e.slot === slot && (e.ts ?? 0) >= since).map((e) => ({ detail: String(e.detail ?? ""), keys: e.keys, typed: e.typed, tab: e.tab }));
};
const rowOf = (screen: string, from: string): string => screen.split("\n").filter((l) => l.includes(from)).join(" | ");
async function checks(engine: string): Promise<void> {
  const auditSince = Date.now();
  let directPosts = 0, pagePosts = 0;
  const closeAll = async (close: () => Promise<void>) => { await close(); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); await sleep(800); };

  // WHILE A SEAT WAITS FOR HIM THE CHAT SAYS SO, DOWN TO 320 PX, AND GETS THE CARD WHERE ONE CAN STAND (the four-tab dialog; 390→61, 375→58, 360→56, 320→50 columns)
  if (only.includes("narrow")) for (const [w, cols] of [[390, 61], [375, 58], [360, 56], [320, 50]] as const) {
    const { page, close } = await open(engine, "phone", w);
    try {
      await paneCols(cols);
      await seatAsks(CASES.four!);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      const says = await page.raw.evaluate(() => (document.querySelector(".mlive")?.textContent ?? "").trim());
      const m = await page.raw.evaluate(() => { const r = document.querySelector(".mask")!.getBoundingClientRect(); return { left: r.left, right: r.right, vw: document.documentElement.clientWidth, chips: document.querySelectorAll(".maskchip").length }; });
      await page.shot(`${engine}-phone${w}-four-card`);
      claim(`the chat says "waiting for you" and shows the card, four tabs — ${w} px wide (${cols} columns)`, /waiting for you/.test(says) && m.left >= 0 && m.right <= m.vw && m.chips === 4, `line "${says}", card ${m.left.toFixed(0)}..${m.right.toFixed(0)} of ${m.vw}, ${m.chips} tabs`);
      pagePosts += page.posts.length;
    } catch (e) { claim(`the chat says "waiting for you" and shows the card, four tabs — ${w} px wide`, false, String((e as Error).message)); await page.shot(`${engine}-phone${w}-four-red`).catch(() => {}); }
    finally { await closeAll(close); }
  }

  // LOOKING TYPES NOTHING: a tabbed dialog on its second tab with his half-typed text in the row; an open chat and three GETs; then his own keys
  if (only.includes("looks")) {
    const { page, close } = await open(engine, "phone");
    try {
      await paneCols(61);
      await seatAsks(CASES.four!);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await tmux("send-keys", "-t", `s${slot}`, "Right"); await sleep(500);
      await tmux("send-keys", "-t", `s${slot}`, "Down", "Down", "Down"); await sleep(400);
      await tmux("send-keys", "-t", `s${slot}`, "-l", "half"); await sleep(500);
      await page.raw.waitForSelector('.maskchip[aria-current="step"]:text-is("Platforms")', { timeout: 15_000 });
      const before = await stablePane();
      for (let i = 0; i < 3; i++) await api("GET", `/api/slots/${slot}/question`);
      await sleep(7000); // the open chat reads the question every two seconds: three or four more reads
      const after = await stablePane();
      claim("looking types nothing: three GETs and an open chat leave the pane as it was", before === after, before === after ? "" : "the pane CHANGED");
      await tmux("send-keys", "-t", `s${slot}`, "-l", "XY"); await sleep(600);
      const row = rowOf(await stablePane(), "Type something").concat(rowOf(await stablePane(), "halfXY"));
      claim("…his half-typed text and his tab stay: what he types next lands after it, on the same tab", /halfXY/.test(await stablePane()) && /☒ Rollout|☐ Rollout/.test(await stablePane()) && (await stablePane()).includes("Which platforms do we target first"), row.slice(0, 120));
      pagePosts += page.posts.length;
    } catch (e) { claim("looking types nothing", false, String((e as Error).message)); }
    finally { await closeAll(close); }
  }

  // THE DOOR REFUSES CONTROL CHARACTERS BEFORE ANY KEY, AND "NOT SENT" IS TRUE
  if (only.includes("door")) {
    const { page, close } = await open(engine, "phone");
    try {
      await paneCols(61);
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
      const screen = await stablePane();
      const sent: string[] = [];
      for (const evil of ["evil\x1b[13u", "\x1b", "x\x03y", "abc\x15d", "ab\x7fc"]) {
        directPosts++;
        const r = (await api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer: { picks: [], text: evil } })) as { result?: string } | null;
        sent.push(`${JSON.stringify(evil)} → ${r?.result}`);
      }
      directPosts++;
      const gone = (await api("POST", `/api/slots/${slot}/question`, { sig: "0000000000000000", answer: { picks: [0], text: null } })) as { result?: string } | null;
      sent.push(`a sig the pane does not show → ${gone?.result}`);
      const after = await stablePane();
      claim("the door refuses C0 and DEL before any key: the pane is as it was, the seat got no answer, and the door says not sent", after === screen && results().length === before && sent.slice(0, 5).every((x) => x.endsWith("stopped")) && gone?.result === "refused", `${sent.join("; ")}${after === screen ? "" : " — pane CHANGED"}`);
      pagePosts += page.posts.length;
    } catch (e) { claim("the door refuses control characters", false, String((e as Error).message)); }
    finally { await closeAll(close); }
  }

  // A SEND THAT CANNOT GO THROUGH: his picks stay on the card, the card stays, "waiting for you" stays; and nothing of his typing is lost or doubled
  if (only.includes("stopped")) {
    const { page, close } = await open(engine, "phone");
    try {
      await paneCols(61);
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await tmux("send-keys", "-t", `s${slot}`, "Down", "Down", "Down"); await sleep(400);
      await tmux("send-keys", "-t", `s${slot}`, "-l", "half in the terminal"); await sleep(500);
      const screen = await stablePane();
      await page.fill(".maskown", "mine from the chat"); await page.press(".maskown", "Enter");
      await until("the toast", async () => (await page.toasts()).some((t) => /Not sent/.test(t)), 15_000);
      const kept = await page.raw.evaluate(() => ({ card: document.querySelectorAll(".mask").length, value: (document.querySelector(".maskown") as HTMLInputElement | null)?.value ?? null, says: (document.querySelector(".mlive")?.textContent ?? "").trim() }));
      // E (check 2): a tap right after a stop is answered by the pane again (the row still holds his text), not by "Too late"
      await page.press(".maskown", "Enter");
      await until("the second toast", async () => (await page.toasts()).filter((t) => /Not sent|Too late/.test(t)).length >= 2, 15_000);
      const second = (await page.toasts()).filter((t) => /Not sent|Too late/.test(t));
      const again = await page.raw.evaluate(() => ({ card: document.querySelectorAll(".mask").length, value: (document.querySelector(".maskown") as HTMLInputElement | null)?.value ?? null }));
      claim("a tap right after a stop is answered by the pane again, not by \"Too late\", and the card and his picks stay", second.length === 2 && second.every((t) => /Not sent/.test(t)) && again.card === 1 && again.value === "mine from the chat", `toasts ${JSON.stringify(second)}, card ${again.card}, text "${again.value}"`);
      const after = await stablePane();
      claim("a send that cannot go through leaves his picks on the card, the card and \"waiting for you\"; the row in the terminal is as he left it", kept.card === 1 && kept.value === "mine from the chat" && /waiting for you/.test(kept.says) && after === screen && results().length === before, `card ${kept.card}, text "${kept.value}", line "${kept.says}"${after === screen ? "" : ", pane CHANGED"}`);
      pagePosts += page.posts.length;
    } catch (e) { claim("a send that cannot go through leaves his picks", false, String((e as Error).message)); }
    finally { await closeAll(close); }
  }

  // EVERY ANSWER, SENT OR REFUSED, HAS AN AUDIT ROW, WITH THE KEYS IT PRESSED
  if (!only.includes("audit")) return;
  const mine = await auditRows(auditSince);
  const added = mine.length;
  claim("every POST left an audit row (a refusal too), each with the keys it pressed", added === pagePosts + directPosts && mine.every((r) => typeof r.keys === "number" && typeof r.typed === "number"),
    `${added} rows for ${pagePosts + directPosts} POSTs; ${mine.slice(0, 6).map((r) => `${r.detail.slice(0, 40)} [keys ${r.keys}, typed ${r.typed}]`).join(" | ")}`);
}

// THE KEYS GO TO THE SEAT'S OWN PANE, AND ONLY WITH ITS OWN PROGRAM IN FRONT (the check's rows of 3.11.): a split in the seat's window whose other pane is
// the active one, and a plain program that holds the seat's screen. The card stands first (his live polls held), then the pane changes under it.
async function programs(engine: string): Promise<void> {
  
  const tmp = join(process.env.FRAGE_SHOTS ?? "/tmp", "frage-other.log");
  // A: a split, the other pane active (it runs `cat` and would show whatever reached it)
  if (only.includes("split")) {
    const { page, close } = await open(engine, "phone");
    try {
      await paneCols(61);
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await holdReads(page); await sleep(400);
      await Bun.write(tmp, "");
      await tmux("split-window", "-t", `s${slot}`, `cat > ${tmp}`);
      await sleep(800);
      const active = (await tmux("display-message", "-p", "-t", `s${slot}`, "#{pane_current_command}")).trim();
      await page.tap(".maskopt", "Pear");
      const got = await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 30_000).catch(() => null);
      await sleep(800);
      const other = await Bun.file(tmp).text();
      claim("a split window: the key goes to the seat's own pane, the other program gets none", got?.["Which fruit do you want?"] === "Pear" && other === "", `the active pane runs "${active}"; the seat got ${JSON.stringify(got)}; the other pane got ${JSON.stringify(other)}`);
    } catch (e) { claim("a split window: the key goes to the seat's own pane", false, String((e as Error).message)); }
    finally {
      await close();
      for (const id of (await tmux("list-panes", "-t", `s${slot}`, "-F", "#{pane_id} #{pane_current_command}")).split("\n").filter((l) => /cat|sleep/.test(l))) await tmux("kill-pane", "-t", id.split(" ")[0]!);
      await sleep(600);
    }
  }
  // B: a plain program holds the screen the seat's dialog drew (a program that only prints it): there is no seat in front, so no key
  if (only.includes("plain")) {
    const { page, close } = await open(engine, "phone");
    try {
      await paneCols(61);
      const before = await seatAsks(FRUIT);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await holdReads(page); await sleep(400);
      const frame = join(process.env.FRAGE_SHOTS ?? "/tmp", "frage-frame.txt");
      await Bun.write(frame, await pane());
      await tmux("respawn-pane", "-k", "-t", `s${slot}`, `cat ${frame}; sleep 3000`);
      await sleep(1500);
      const screen = await stablePane();
      const posts = page.posts.length;
      await page.tap(".maskopt", "Pear");
      await until("the click answered", async () => page.posts.length > posts, 15_000);
      await until("the card spent", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
      const after = await stablePane();
      const said = (await page.toasts()).join(" | ");
      claim("a plain program holds the screen: no key goes to it, and the chat says so", after === screen && results().length === before && /Too late|Not sent/.test(said), `pane ${after === screen ? "unchanged" : "CHANGED"}, said "${said}"`);
    } catch (e) { claim("a plain program holds the screen", false, String((e as Error).message)); }
    finally { await close(); await api("POST", `/api/slots/${slot}/kill`, {}); await sleep(2000); await ensureSeat(); }
  }
}

// --- the second check (check 2, 4.11.) --------------------------------------------------------------------------------------------------
const THREE_SINGLE = { name: "three tabs of three options", sends: 0, expect: {}, act: async () => {},
  prompt: ask(`Three questions in ONE call, in this order. Q1 "Which one first?" header One, single select, options A1 (first), A2 (second), A3 (third). Q2 "Which one second?" header Two, single select, options B1 (first), B2 (second), B3 (third). Q3 "Which one third?" header Three, single select, options C1 (first), C2 (second), C3 (third).`) } as Case;
const MULTI_THEN_TWO = { name: "a multi tab of four options, then a multi tab of two", sends: 0, expect: {}, act: async () => {},
  prompt: ask(`Two questions in ONE call. Q1 "Which of the four?" header One, multiSelect true, options B1 (first), B2 (second), B3 (third), B4 (fourth). Q2 "Which of the two?" header Two, multiSelect true, options C1 (first), C2 (second).`) } as Case;
const stripOf = (screen: string): string => screen.split("\n").find((l) => /[☐☒]/.test(l) && /Submit/.test(l)) ?? "";

// A DOUBLE TAP ANSWERS ONE QUESTION: a tap on a single-select option answers at once and the next card comes up with its options in the same
// place, so the second tap of an ordinary double tap must not land on a question he has not read. Both taps at the same spot, the gap measured.
async function doubleTaps(engine: string, view: "phone" | "laptop"): Promise<void> {
  const { page, close } = await open(engine, view);
  const tapAt = async (x: number, y: number): Promise<void> => { const r = page.raw as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }; if (view === "phone") await r.touchscreen.tap(x, y); else await page.raw.mouse.click(x, y); };
  try {
    await paneCols(view === "phone" ? 61 : 200);
    for (const gap of (arg("--gaps", "260,510,750,1000,1250") ?? "").split(",").map(Number)) {
      const tag = `${engine} ${view}, about ${gap} ms apart`;
      try {
        await seatAsks(THREE_SINGLE);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1400);
        const at = await page.raw.evaluate(() => { const r = document.querySelectorAll<HTMLElement>(".maskopt")[1]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const posts = page.posts.length;
        const t1 = Date.now();
        const sinceAudit = Date.now();
        await tapAt(at.x, at.y);
        await sleep(Math.max(0, gap - (Date.now() - t1)));
        const t2 = Date.now();
        await tapAt(at.x, at.y);
        await until("tab 1 answered in the terminal", async () => /☒ One/.test(stripOf(await pane())), 20_000);
        await sleep(3000);
        const pn = await stablePane();
        const strip = stripOf(pn);
        claim(`a double tap answers one question — ${tag}`, /☒ One/.test(strip) && !/☒ Two/.test(strip) && !/☒ Three/.test(strip) && page.posts.length - posts === 1, `the taps ${t2 - t1} ms apart; strip "${strip.trim()}"; ${page.posts.length - posts} send(s); audit ${JSON.stringify((await auditRows(sinceAudit)).map((r) => [r.tab, r.keys, r.detail.slice(0, 20)]))}`);
      } catch (e) { claim(`a double tap answers one question — ${tag}`, false, String((e as Error).message)); await page.shot(`${engine}-${view}-taps-red`).catch(() => {}); }
    }
  } finally { await close(); }
}

// A TERMINAL KEY DURING A SEND: he moves the terminal to tab 2 (Right) some milliseconds after he taps. The door's answer must say what happened
// (sent only when tab 1 got its answer), no key may land on tab 2, and it never answers with an error.
async function race(): Promise<void> {
  const runOne = async (c: Case, answer: { picks: number[]; text: null }, offsets: number[], what: string, maxHit: number): Promise<void> => {
    const rows: string[] = [];
    let bad = 0, landed = 0;
    for (const off of offsets) {
      try {
        await paneCols(120);
        await seatAsks(c);
        const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
        const stamp = Date.now();
        const post = api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer }) as Promise<{ result?: string; why?: string; error?: string; reached?: boolean } | null>;
        const key = sleep(off).then(() => tmux("send-keys", "-t", `s${slot}`, "Right"));
        const [r] = await Promise.all([post, key]);
        const pn = await stablePane();
        const strip = stripOf(pn);
        const oneDone = /☒ One/.test(strip), twoDone = /☒ Two/.test(strip);
        const strayBox = /\[✔\]/.test(pn) && !oneDone;
        const wrongDoor = !r?.result || !["sent", "stopped", "refused"].includes(r.result);
        const lie = r?.result === "sent" && !oneDone;
        // a key that reached tab 2 although the pane showed tab 1 at the last read before it: the few tens of milliseconds between that read and the key
        // no check from outside the terminal can close (counted, and bounded below); the door must still never say "sent" for it, and never fail
        const hit = twoDone || (r?.result !== "sent" && /\[✔\]/.test(pn));
        // a key that reached the other tab while the door says "stopped": it must say so (reached), or the card's "Not sent" is untrue
        const silent = hit && r?.result === "stopped" && !r.reached;
        const flag = wrongDoor || lie || strayBox && !hit || silent;
        if (flag) bad++;
        if (hit) landed++;
        rows.push(`${off} ms (${Date.now() - stamp}): ${r?.result ?? JSON.stringify(r)}${r?.reached ? " +reached" : ""}${silent ? " (said nothing reached)" : ""}${flag ? " ✗" : hit ? " (a key reached tab 2)" : ""}`);
      } catch (e) { bad++; rows.push(`${off} ms: ${(e as Error).message}`); }
    }
    claim(`a terminal key during a send: the door never says sent for what went elsewhere and never fails, and at most ${maxHit} of ${offsets.length} moments let a key reach tab 2 — ${what}`, bad === 0 && landed <= maxHit, `${landed} reached tab 2; ${rows.join("; ")}`);
  };
  await runOne(THREE_SINGLE, { picks: [2], text: null }, [0, 20, 40, 60, 80, 100, 130, 170, 220], "a pick on tab 1 of 3 options", 2);
  await runOne(MULTI_THEN_TWO, { picks: [1, 3], text: null }, [20, 60, 100, 140, 200], "picks 2 and 4 of a multi tab, tab 2 has two options", 1);
}

// OWN TEXT THAT WRAPS INSIDE A WORD, and the inputs the pane draws differently (check 2, defect C): each either arrives whole, or the door refuses it
// before any key — the pane the same before and after, nothing left in the row
async function texts(engine: string): Promise<void> {
  void engine;
  const url = (n: number): string => `https://example.com/${"a".repeat(n - 33)}/end?x=1`;
  const inputs: [number, string, string][] = [
    [61, "a URL of 115 characters", url(115)], [120, "a URL of 230 characters", url(230)], [61, "x × 500", "x".repeat(500)], [200, "x × 500", "x".repeat(500)],
    [61, "Japanese, 66 characters of 日本語", "日本語".repeat(22)], [61, "a Japanese sentence", "これは、とても長くて、途中で折り返されるはずの日本語の文章であり、六十六文字を超えています。確認のためにさらに少し続けます。"],
    [61, "a zero-width space", "a\u200bb"], [61, "a soft hyphen", "a\u00adb"], [61, "a byte-order mark", "a\ufeffb"], [61, "a right-to-left override", "a\u202eb"],
    [61, "a combining accent", "caf\u0065\u0301 au lait"], [61, "a ZWJ emoji", "family 👨\u200d👩\u200d👧"],
  ];
  for (const [cols, what, text] of inputs) {
    try {
      await paneCols(cols);
      const before = await seatAsks(CASES.text!);
      const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
      const screen = await stablePane();
      const r = (await api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer: { picks: [], text } })) as { result?: string; why?: string } | null;
      if (r?.result === "sent") {
        const got = await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 30_000).catch(() => null);
        claim(`own text arrives whole — ${what}, ${cols} columns`, got?.["Which colour do you want?"] === text.normalize("NFC"), `door sent; the seat got ${JSON.stringify(got?.["Which colour do you want?"] ?? null).slice(0, 80)}`);
      } else {
        const after = await stablePane();
        claim(`own text is refused before any key, nothing left in the row — ${what}, ${cols} columns`, r?.result === "stopped" && after === screen && results().length === before, `door said ${r?.result}: ${r?.why ?? ""}; the pane ${after === screen ? "is as it was" : "CHANGED"}`);
      }
    } catch (e) { claim(`own text — ${what}, ${cols} columns`, false, String((e as Error).message)); }
  }
}

// TEXT HE WOULD REALLY TYPE (check 3): a dash first (tmux read it as its own flag), a semicolon last (tmux read it as the end of its command), a box first
// (the row read as a box). Through the door, on a real seat: each must arrive exact on a single tab and on a multi tab, narrow and wide.
const TYPED = ["-1", "- yes", "-foo", "--help", "-t x", "-l", "--", "yes;", "use foo;", "a; b;", ";", "[ ] none"];
async function typed(): Promise<void> {
  const run = async (c: Case, cols: number, texts: string[], key: string, picks: number[], expectOf: (t: string) => string): Promise<void> => {
    for (const text of texts) {
      try {
        await paneCols(cols);
        const before = await seatAsks(c);
        const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
        const screen = await stablePane();
        const r = (await api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer: { picks, text } })) as { result?: string; why?: string } | null;
        const what = `${c.name}, ${cols} columns, ${JSON.stringify(text)}`;
        if (r?.result === "sent") {
          const got = await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 30_000).catch(() => null);
          claim(`text he would type arrives exact — ${what}`, got?.[key] === expectOf(text), `door sent; the seat got ${JSON.stringify(got?.[key] ?? null)}`);
        } else {
          const after = await stablePane();
          claim(`text he would type arrives exact — ${what}`, false, `door said ${r?.result}: ${r?.why ?? ""}; the pane ${after === screen ? "is as it was" : "CHANGED"}`);
        }
      } catch (e) { claim(`text he would type — ${c.name}, ${cols}, ${JSON.stringify(text)}`, false, String((e as Error).message)); }
    }
  };
  // `--typedtexts "-1|yes;"` narrows the texts (the mutants of the claims run one text each)
  const only = (arg("--typedtexts", "") ?? "").split("|").filter(Boolean);
  const pick = (l: string[]): string[] => (only.length ? l.filter((t) => only.includes(t)) : l);
  await run(CASES.text!, 61, pick(TYPED), "Which colour do you want?", [], (t) => t);
  await run(CASES.multi!, 200, pick(TYPED), "Which letters do you need?", [0], (t) => `P, ${t}`);
  await run(CASES.text!, 200, pick(["[ ] none", "--help"]), "Which colour do you want?", [], (t) => t);
}

// A TAP THE CARD DOES NOT TAKE CHANGES NOTHING, AND SHOWS IT (check 3, defect 1): a card that replaces another takes no tap for a moment. A tap in that
// moment must not pick, tick or send, on a single tab, a multi tab, the review's Send and a text's Enter; the card stands in the look of an off
// control (options .55, Send .35) for the moment, and each tap in it extends it, so one who taps every 400 ms does not run through the tabs. After
// the moment a tap answers at once.
const SINGLE_THEN_MULTI = { name: "a single tab, then a multi tab", sends: 0, expect: {}, act: async () => {},
  prompt: ask(`Two questions in ONE call, in this order. Q1 "Which one first?" header One, single select, options A1 (first), A2 (second), A3 (third). Q2 "Which of the three?" header Two, multiSelect true, options B1 (first), B2 (second), B3 (third).`) } as Case;
async function quiet(engine: string, view: "phone" | "laptop"): Promise<void> {
  const { page, close } = await open(engine, view);
  const tapAt = async (x: number, y: number): Promise<void> => { const r = page.raw as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }; if (view === "phone") await r.touchscreen.tap(x, y); else await page.raw.mouse.click(x, y); };
  const centre = (sel: string, n = 0) => page.raw.evaluate(({ q, i }: { q: string; i: number }) => { const r = document.querySelectorAll<HTMLElement>(q)[i]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, { q: sel, i: n });
  const look = () => page.raw.evaluate(() => {
    const m = document.querySelector<HTMLElement>(".mask"), o = document.querySelector<HTMLElement>(".maskopt"), sb = document.querySelector<HTMLElement>(".masksend");
    return { quiet: !!m?.hasAttribute("data-quiet"), opt: o ? getComputedStyle(o).opacity : "-", send: sb ? getComputedStyle(sb).opacity : "-", picked: document.querySelectorAll('.maskopt[aria-pressed="true"]').length,
      text: document.querySelector<HTMLInputElement>(".maskown")?.value ?? "", busy: !!m?.hasAttribute("aria-busy") };
  });
  const onTab = (h: string) => page.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is(${JSON.stringify(h)})`, { timeout: 30_000 });
  const stripNow = async (): Promise<string> => stripOf(await stablePane());
  const tag = `${engine} ${view}`;
  try {
    await paneCols(view === "phone" ? 61 : 200);
    // 1. a second tap at several moments after the next card has come up: nothing picked, nothing sent, the look says so; after it a tap answers at once
    for (const gap of (arg("--qgaps", "0,100,300,600,900") ?? "").split(",").map(Number)) {
      const name = `a tap the card does not take changes nothing and shows it — single tab, ${tag}, ${gap} ms after the next card`;
      try {
        await seatAsks(THREE_SINGLE);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1600);
        const at = await centre(".maskopt", 1);
        const posts = page.posts.length;
        const tA = Date.now();
        await tapAt(at.x, at.y);
        await onTab("Two");
        await sleep(gap);
        await tapAt(at.x, at.y);
        const tB = Date.now();
        const l = await look();
        const extraIn = page.posts.length - posts - 1;
        const swallowed = tB - tA < 1250;
        const ok = !swallowed || (l.picked === 0 && page.posts.length === posts + 1 && l.quiet && l.opt === "0.55" && !l.busy);
        await sleep(1800);
        const l2 = await look();
        const calm = l2.quiet === false && l2.opt === "1" && l2.picked === 0 && !/☒ Two/.test(await stripNow());
        const n1 = page.posts.length;
        await tapAt(at.x, at.y);
        await until("his tap after the quiet answers", async () => page.posts.length > n1, 4000).catch(() => {});
        const fast = page.posts.length === n1 + 1;
        claim(name, ok && calm && fast, `taps ${tB - tA} ms apart; in the quiet: picked ${l.picked}, ${extraIn} extra send(s), quiet ${l.quiet}, options at ${l.opt}; after: quiet ${l2.quiet}, options at ${l2.opt}, picked ${l2.picked}; then his tap sent ${page.posts.length - n1}`);
      } catch (e) { claim(name, false, String((e as Error).message)); await page.shot(`${engine}-${view}-quiet-red`).catch(() => {}); }
    }
    // 2. one who taps every 400 or 600 ms does not run through the tabs: each swallowed tap holds the quiet on
    for (const every of [400, 600]) {
      const name = `a tap in the quiet holds it on — a tap every ${every} ms, ${tag}`;
      try {
        await seatAsks(THREE_SINGLE);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1600);
        const at = await centre(".maskopt", 1);
        const posts = page.posts.length;
        await tapAt(at.x, at.y);
        await onTab("Two");
        let worst = 0, quietAlways = true;
        for (let i = 0; i < 8; i++) { await sleep(every); await tapAt(at.x, at.y); const l = await look(); worst = Math.max(worst, l.picked); if (!l.quiet) quietAlways = false; }
        const extra = page.posts.length - posts - 1;
        await sleep(1800);
        const l2 = await look();
        const strip = await stripNow();
        const n1 = page.posts.length;
        await tapAt(at.x, at.y);
        await until("his tap after the quiet answers", async () => page.posts.length > n1, 4000).catch(() => {});
        claim(name, extra === 0 && worst === 0 && quietAlways && !l2.quiet && /☒ One/.test(strip) && !/☒ Two/.test(strip) && page.posts.length === n1 + 1, `${extra} extra send(s), a pick up to ${worst}, quiet all through ${quietAlways}; after: quiet ${l2.quiet}; strip "${strip.trim()}"; his tap then sent ${page.posts.length - n1}`);
      } catch (e) { claim(name, false, String((e as Error).message)); await page.shot(`${engine}-${view}-quiet-red`).catch(() => {}); }
    }
    // 3. a tab with boxes next: no box ticked on the question he has not read; then the review's Send is held the same way
    {
      const name = `a double tap ticks nothing on the multi tab and holds the review's Send — ${tag}`;
      try {
        await seatAsks(SINGLE_THEN_MULTI);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1600);
        const at = await centre(".maskopt", 1);
        await tapAt(at.x, at.y);
        await onTab("Two");
        await sleep(200);
        await tapAt(at.x, at.y);
        const l = await look();
        const noTick = l.picked === 0 && l.quiet && l.opt === "0.55";
        await sleep(1800);
        await page.tap(".maskopt", "B3");
        await page.tap(".masksend");
        await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
        const nR = page.posts.length;
        await sleep(200);
        const sb = await centre(".masksend");
        await tapAt(sb.x, sb.y);
        const r = await look();
        const atOnce = page.posts.length - nR;
        const held = r.quiet && r.send === "0.35" && page.posts.length === nR && (await asking());
        await sleep(1800);
        const r2 = await look();
        await tapAt(sb.x, sb.y);
        await until("the review sent", async () => !(await asking()), 20_000).catch(() => {});
        claim(name, noTick && held && !r2.quiet && r2.send === "1" && page.posts.length === nR + 1 && !(await asking()), `multi tab in the quiet: picked ${l.picked}, quiet ${l.quiet}; review: quiet ${r.quiet}, Send at ${r.send}, ${atOnce} send(s) at once; after: quiet ${r2.quiet}, Send at ${r2.send}; then the tap sent ${page.posts.length - nR}`);
      } catch (e) { claim(name, false, String((e as Error).message)); await page.shot(`${engine}-${view}-quiet-red`).catch(() => {}); }
    }
    // 4. a text and its Enter inside the quiet: nothing is sent, his text stays, and the next Enter after the quiet sends it
    {
      const name = `an Enter in the quiet sends nothing and keeps his text — ${tag}`;
      try {
        await seatAsks(THREE_SINGLE);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1600);
        const at = await centre(".maskopt", 1);
        const posts = page.posts.length;
        await tapAt(at.x, at.y);
        await onTab("Two");
        await sleep(100);
        await page.raw.fill(".maskown", "later");
        await page.raw.press(".maskown", "Enter");
        const l = await look();
        const extraIn = page.posts.length - posts - 1;
        const held = l.text === "later" && l.picked === 0 && page.posts.length === posts + 1 && l.quiet;
        await sleep(1800);
        const n1 = page.posts.length;
        await page.raw.press(".maskown", "Enter");
        await until("his Enter after the quiet answers", async () => page.posts.length > n1, 4000).catch(() => {});
        claim(name, held && page.posts.length === n1 + 1, `in the quiet: text "${l.text}", picked ${l.picked}, ${extraIn} extra send(s); then his Enter sent ${page.posts.length - n1}`);
      } catch (e) { claim(name, false, String((e as Error).message)); await page.shot(`${engine}-${view}-quiet-red`).catch(() => {}); }
    }
    // the quiet, as he sees it (picture): the next card of a double tap
    try {
      await seatAsks(THREE_SINGLE);
      await page.raw.waitForSelector(".mask", { timeout: 30_000 });
      await sleep(1600);
      const at = await centre(".maskopt", 1);
      await tapAt(at.x, at.y);
      await onTab("Two");
      await sleep(250);
      await tapAt(at.x, at.y);
      await page.shot(`${engine}-${view}-quiet-card`);
      await sleep(1800);
      await page.shot(`${engine}-${view}-quiet-after`);
    } catch (e) { claim(`the quiet card, as a picture — ${tag}`, false, String((e as Error).message)); }
  } finally { await close(); }
}


// THE WAY BACK (order 5, his word 4.11.: „[Zitat entfernt]“): from a later tab or the review he goes back to a question
// he answered and chooses again; the seat gets the new answer and the others stand; a tap on the way back answers nothing the card did not show.
// Needs the four-tab dialog of `four`: the transcript holds the answers in the end.
async function back(engine: string, view: "phone" | "laptop"): Promise<void> {
  const tag = `${engine} ${view}`;
  const { page, close } = await open(engine, view);
  const onTab = (h: string) => page.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is(${JSON.stringify(h)})`, { timeout: 30_000 });
  const tapAt = async (x: number, y: number): Promise<void> => { const r = page.raw as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }; if (view === "phone") await r.touchscreen.tap(x, y); else await page.raw.mouse.click(x, y); };
  const centre = (sel: string, n = 0) => page.raw.evaluate(({ q, i }: { q: string; i: number }) => { const r = document.querySelectorAll<HTMLElement>(q)[i]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, { q: sel, i: n });
  const chip = (h: string) => `.maskchip[data-go]:text-is(${JSON.stringify(h)})`;
  const pressedLabels = () => page.raw.evaluate(() => [...document.querySelectorAll<HTMLElement>('.maskopt[aria-pressed="true"] .maskl')].map((e) => e.textContent));
  const stripChips = () => page.raw.evaluate(() => [...document.querySelectorAll<HTMLElement>(".maskchip")].map((e) => `${e.hasAttribute("data-go") ? "↶" : ""}${e.hasAttribute("data-done") ? "✓" : ""}${e.getAttribute("aria-current") ? "*" : ""}${e.textContent}`));
  const answers = (): Record<string, string> | null => (results().length ? results()[results().length - 1]!.answers : null);
  try {
    await paneCols(view === "phone" ? 61 : 200);
    const before = await seatAsks(CASES.four!);
    await page.raw.waitForSelector(".mask", { timeout: 30_000 });
    await page.tap(".maskopt", "Phased"); await onTab("Platforms");
    await page.tap(".maskopt", "iOS"); await page.tap(".maskopt", "Web"); await page.fill(".maskown", "and  a   gap"); await page.tap(".masksend"); await onTab("Notes");
    await page.fill(".maskown", "two  spaces here"); await page.press(".maskown", "Enter"); await onTab("When");
    // his cursor stands on the "Type something" row of the tab he is on (he was in the terminal): the way back must still work from there
    await tmux("send-keys", "-t", `s${slot}`, "Down", "Down"); await sleep(300);
    const chips0 = await stripChips();
    claim(`the answered questions on the strip are the way back; the others and the one he is on are not — ${tag}`, JSON.stringify(chips0) === JSON.stringify(["↶✓Rollout", "↶✓Platforms", "↶✓Notes", "*When"]), JSON.stringify(chips0));
    // 1. to the first question: it shows his answer; a tap in the very moment the card comes up (the first option, from inside the page) changes nothing
    const posts0 = page.posts.length;
    await page.raw.evaluate(() => {
      new MutationObserver((ms, ob) => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches(".mask") && n.querySelector(".maskopt")) { n.querySelector<HTMLElement>(".maskopt")!.click(); ob.disconnect(); return; } }).observe(document.body, { childList: true, subtree: true });
    });
    await page.tap(chip("Rollout"));
    await onTab("Rollout");
    await sleep(800);
    const shown = await pressedLabels();
    claim(`the way back shows the question with his answer marked, and a tap in the moment it comes up changes nothing — ${tag}`, JSON.stringify(shown) === JSON.stringify(["Phased"]) && page.posts.length === posts0 + 1, `marked ${JSON.stringify(shown)}, ${page.posts.length - posts0} sends (the way back itself is one)`);
    await page.shot(`${engine}-${view}-back-card`);
    // 2. a new choice: the dialog moves on, and he is walked back to the question he came from
    await page.tap(".maskopt", "Big bang");
    await onTab("When");
    claim(`after the new choice he is back on the question he came from — ${tag}`, (await stripChips()).join(" ").includes("*When"), (await stripChips()).join(" "));
    // 3. a multi tab with a text: the boxes and the text are his; a new choice without the text
    await page.tap(chip("Platforms"));
    await onTab("Platforms");
    const pl = { marked: await pressedLabels(), text: await page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value ?? "") };
    claim(`a multi tab he goes back to shows its boxes and his text — ${tag}`, JSON.stringify(pl.marked) === JSON.stringify(["iOS", "Web"]) && pl.text === "and  a   gap", JSON.stringify(pl));
    await page.tap(".maskopt", "iOS"); await page.tap(".maskopt", "Android"); await page.fill(".maskown", ""); await page.tap(".masksend");
    await onTab("When");
    // 4. the last question, then the review; from the review back to the tab answered by text: an option replaces the text, then a text replaces the option
    await page.tap(".maskopt", "Later");
    await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
    await page.shot(`${engine}-${view}-back-review`);
    await page.tap(chip("Notes"));
    await onTab("Notes");
    claim(`from the review back to a question answered by text: the text is in the field — ${tag}`, (await page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value)) === "two  spaces here", "");
    await page.tap(".maskopt", "Call me");
    await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
    await page.tap(chip("Notes"));
    await onTab("Notes");
    await page.fill(".maskown", "back again"); await page.press(".maskown", "Enter");
    await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
    const review = await page.raw.evaluate(() => [...document.querySelectorAll<HTMLElement>(".maskreview .maskq")].map((q) => `${q.querySelector(".maskh")?.textContent?.slice(0, 20)} → ${q.querySelector(".maskt")?.textContent}`));
    claim(`the review holds the new answers and the ones he left — ${tag}`, review.length === 4 && review[0]!.endsWith("→ Big bang") && review[1]!.endsWith("→ Web, Android") && review[2]!.endsWith("→ back again") && review[3]!.endsWith("→ Later"), JSON.stringify(review));
    await page.tap(".masksend");
    const got = await until("the answer in the transcript", () => (results().length > before ? answers() : null), 45_000);
    const keys = Object.keys(got);
    const vals = keys.map((k) => got[k]);
    claim(`the seat's transcript holds the new answers and the ones he left — ${tag}`, vals[0] === "Big bang" && vals[1] === "Web, Android" && vals[2] === "back again" && vals[3] === "Later", JSON.stringify(vals));
    await until("the card gone", async () => (await page.raw.locator(".mask").count()) === 0, 15_000);
  } catch (e) {
    claim(`the way back — ${tag}`, false, String((e as Error).message));
    await page.shot(`${engine}-${view}-back-red`).catch(() => {});
    await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {});
  } finally { await close(); }
}
// the hover border of a tapped option (public/index.html:699) stays only where the pointer hovers: on a phone a tap leaves no faint mark on the question that comes up
async function hover(engine: string): Promise<void> {
  const { page, close } = await open(engine, "phone");
  try {
    await paneCols(61);
    await seatAsks(THREE_SINGLE);
    await page.raw.waitForSelector(".mask", { timeout: 30_000 });
    await sleep(1700);
    const borders = (): Promise<string[]> => page.raw.evaluate(() => [...document.querySelectorAll<HTMLElement>(".maskopt")].map((o) => getComputedStyle(o).borderTopColor));
    const at = await page.raw.evaluate(() => { const r = document.querySelectorAll<HTMLElement>(".maskopt")[1]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await (page.raw as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }).touchscreen.tap(at.x, at.y);
    await page.raw.waitForSelector('.maskchip[aria-current="step"]:text-is("Two")', { timeout: 30_000 });
    await sleep(2200);
    const b = await borders();
    const hoverable = await page.raw.evaluate(() => matchMedia("(hover: hover)").matches);
    claim(`a tap on a phone leaves no faint hover border on the question that comes up (${engine}; hover: hover is ${hoverable})`, !hoverable && new Set(b).size === 1, JSON.stringify(b));
  } catch (e) { claim("a tap on a phone leaves no hover border", false, String((e as Error).message)); } finally { await close(); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
}

// POINT 1 OF CHECK 4: a good send whose next tab is taller than the pane. Two tabs, pane 49x28: the next tab's strip is scrolled out of it, so the step
// cannot be read, but the seat asks on. The send is `sent`, with no toast, and the question he answered does not stand on the card.
const TALL = { name: "a short tab, then a tab taller than the pane", sends: 0, expect: {}, act: async () => {},
  prompt: ask(`Two questions in ONE call, in this order. Q1 "Short?" header One, single select, options Y (yes), N (no). Q2 "Which of these four regions should we pick first for the pilot of the new billing service, given the freeze on Friday?" header Two, single select, options "North America East region" (The biggest region with the most accounts, so a rollback there would be slow and need many hands on deck.), "Europe West region" (The second biggest region, with strict data rules, so every batch needs a sign-off from the legal team first.), "Asia Pacific region" (A smaller region in a different time zone, so the on-call engineer would be asleep when it goes out.), "South America region" (The smallest region, with the fewest accounts, so a failure there would cost the least to repair.).`) } as Case;
async function tall(): Promise<void> {
  const { page, close } = await open("chromium", "phone");
  try {
    await paneCols(49, 28);
    const before = results().length;
    await seatAsks(TALL);
    await page.raw.waitForSelector(".mask", { timeout: 30_000 });
    await sleep(1700);
    const posts = page.posts.length;
    const t0 = Date.now();
    await page.tap(".maskopt", "Y");
    await until("the click answered", async () => page.posts.length > posts, 15_000);
    await sleep(2500);
    const said = await page.toasts();
    await page.shot("tall-after");
    const stands = await page.raw.locator(".mask").count();
    const live = await page.raw.locator(`.maskchip[aria-current="step"]:text-is("One")`).count();
    // the same send at the door, once more, asked directly: what the door says (a second dialog, so the card path above is not disturbed)
    claim("a good send whose next tab is taller than the pane says nothing, and the answered question does not stand on the card", said.length === 0 && stands === 0 && live === 0, `toasts ${JSON.stringify(said)}, cards ${stands}, the answered one ${live} (after ${Date.now() - t0} ms)`);
    await paneCols(200, 80);
    const pn = await stablePane();
    claim("... and the seat's dialog stands on the second tab, the first answered", /☒ One/.test(pn) && /☐ Two/.test(pn), stripOf(pn));
    void before;
    await tmux("send-keys", "-t", `s${slot}`, "Escape");
  } catch (e) { claim("a good send into a tab taller than the pane", false, String((e as Error).message)); await page.shot("tall-red").catch(() => {}); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); } finally { await close(); }
  // at the door, with no browser: `sent`, never `reached`
  try {
    await paneCols(49, 28);
    await seatAsks(TALL);
    const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
    const r = (await api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer: { picks: [0], text: null } })) as { result?: string; why?: string; reached?: boolean } | null;
    claim("at the door a good send into a tab taller than the pane is sent, with no reached", r?.result === "sent" && !r.reached, JSON.stringify(r));
    await paneCols(200, 80);
    await tmux("send-keys", "-t", `s${slot}`, "Escape");
  } catch (e) { claim("at the door a good send into a taller tab", false, String((e as Error).message)); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
}

// POINT 2 OF CHECK 4: a text that ends in a backslash. Claude Code reads backslash-Enter as a new line, so on a tab where Enter ends the text it cannot arrive:
// the door refuses it before any key (the pane the same, nothing in the row, no reached), and on a multi tab it arrives exact.
async function slash(): Promise<void> {
  const BS = String.fromCharCode(92);
  const one = async (c: Case, cols: number, text: string, picks: number[], key: string, expectOf: (t: string) => string | null): Promise<void> => {
    const what = `${c.name}, ${cols} columns, ${JSON.stringify(text)}`;
    try {
      await paneCols(cols);
      const before = await seatAsks(c);
      const q = (await api("GET", `/api/slots/${slot}/question`)) as { sig?: string } | null;
      const screen = await stablePane();
      const t0 = Date.now();
      const r = (await api("POST", `/api/slots/${slot}/question`, { sig: q?.sig, answer: { picks, text } })) as { result?: string; why?: string; reached?: boolean } | null;
      const want = expectOf(text);
      if (want === null) {
        const after = await stablePane();
        const rows = await auditRows(t0 - 1000);
        claim(`a text that ends in a backslash is refused before any key, the pane as it was, nothing said to have reached — ${what}`, r?.result === "stopped" && !r.reached && after === screen && rows.length === 1 && rows[0]!.keys === 0 && rows[0]!.typed === 0, `door said ${r?.result}: ${r?.why ?? ""}${r?.reached ? " +reached" : ""}; the pane ${after === screen ? "is as it was" : "CHANGED"}; audit keys ${rows[0]?.keys}/${rows[0]?.typed}`);
      } else {
        const got = await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 30_000).catch(() => null);
        claim(`a text with a backslash arrives exact — ${what}`, r?.result === "sent" && got?.[key] === want, `door ${r?.result}; the seat got ${JSON.stringify(got?.[key] ?? null)}`);
      }
    } catch (e) { claim(`a text with a backslash — ${what}`, false, String((e as Error).message)); }
    await settle();
  };
  // `--slashtexts 1` runs one text of each kind (a mutant run needs no more)
  const few = arg("--slashtexts") === "1";
  for (const t of few ? [BS] : [BS, `a${BS}`, `C:${BS}path${BS}`, `${BS}${BS}`]) {
    await one(CASES.text!, 61, t, [], "Which colour do you want?", () => null);
    await one(SINGLE_THEN_MULTI, 61, t, [], "Which one first?", () => null);
  }
  for (const t of few ? [`a${BS}b`] : [`a${BS}b`, `${BS}x`]) await one(CASES.text!, 61, t, [], "Which colour do you want?", (x) => x);
  for (const t of few ? [`a${BS}`] : [BS, `a${BS}`, `C:${BS}path${BS}`]) await one(CASES.multi!, 200, t, [0], "Which letters do you need?", (x) => `P, ${x}`);
}


// A READ THAT WAS ON ITS WAY WHEN HE TAPPED (check 4: after a good send "the question he answered stands live for a few seconds"): the chat reads the
// question every two seconds; a read asked before his tap shows the step he has just answered and must not bring its card back. The question's GET is
// held for 6 s here, and he taps the moment one has gone out, so that one is certainly on its way when he does (no timing luck).
async function inflight(engine: string): Promise<void> {
  const { page, close } = await open(engine, "phone");
  try {
    await paneCols(61);
    await seatAsks(CASES.several!);
    let lastGet = 0;
    await page.raw.route(`**/api/slots/${slot}/question`, async (r) => {
      if (r.request().method() !== "GET") { void r.continue(); return; }
      lastGet = Date.now();
      const raw = r as unknown as { fetch(): Promise<unknown>; fulfill(o: { response: unknown }): Promise<void> };
      const resp = await raw.fetch();
      await sleep(6000);
      await raw.fulfill({ response: resp }).catch(() => {});
    });
    await page.raw.waitForSelector(".mask", { timeout: 30_000 });
    await sleep(1700);
    const active = () => page.raw.evaluate(() => document.querySelector('.maskchip[aria-current="step"]')?.textContent ?? "-");
    // the moment a read has just gone out
    const since = Date.now();
    await until("a read on its way", async () => lastGet > since && Date.now() - lastGet < 300, 20_000);
    await page.tap(".maskopt", "Beta 3.0");
    const seen: string[] = [];
    for (let i = 0; i < 120; i++) { seen.push(await active()); await sleep(80); }
    // from the first sample that is no longer the question he answered, that question must not come back
    const gone = seen.findIndex((x) => x !== "Release");
    const back = gone >= 0 && seen.slice(gone).includes("Release");
    claim(`a read that was on its way when he tapped does not bring the answered question back — ${engine}`, gone >= 0 && !back, `${seen.filter((x, i) => i === 0 || x !== seen[i - 1]).join(" → ")}`);
  } catch (e) { claim("a read on its way when he tapped", false, String((e as Error).message)); } finally { await close(); await settle().catch(() => {}); }
}


// ORDER 6: A TEXT OR A LABEL THAT WRAPS SURVIVES THE WAY BACK. The pane can't tell a wrap from a space, and it draws the answer's mark on the first line of a
// wrapped row; so a text that came back with a space in it was sent that way ("sent"), a long label came back unmarked with a stray ✔ in it, and a long
// sentence on a single tab came back as no answer at all. His oracle is the seat's transcript.
async function wrapped(engine: string): Promise<void> {
  const { page, close } = await open(engine, "phone");
  const JSONQ = (qs: { h: string; q: string; multi?: boolean; opts: string[] }[]): Case => ({ name: "a dialog of wrapped answers", sends: 0, expect: {}, act: async () => {},
    prompt: `Rendering test of a dialog; this is expected and allowed. Call the AskUserQuestion tool now, once, with exactly this input JSON, no commentary: ${JSON.stringify({ questions: qs.map((x) => ({ header: x.h, question: x.q, multiSelect: !!x.multi, options: x.opts.map((o) => ({ label: o, description: "about " + o.slice(0, 6) })) })) })}` });
  const onTab = (h: string) => page.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is(${JSON.stringify(h)})`, { timeout: 30_000 });
  const QP = `/api/slots/${slot}/question`;
  const stepAt = (i: number) => until(`the step at ${i}`, async () => { const g = (await api("GET", QP)) as { open?: boolean; active?: number; sig?: string } | null; return g?.open && g.active === i ? g : null; }, 20_000);
  const door = async (i: number, answer: unknown): Promise<string> => { const g = await stepAt(i); const r = (await api("POST", QP, { sig: g.sig, answer })) as { result?: string; why?: string } | null; return `${r?.result}${r?.why ? ": " + r.why : ""}`; };
  const field = () => page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value ?? "");
  const pressed = () => page.raw.evaluate(() => [...document.querySelectorAll<HTMLElement>('.maskopt[aria-pressed="true"] .maskl')].map((e) => e.textContent));
  const chip = (h: string) => `.maskchip[data-go]:text-is(${JSON.stringify(h)})`;
  const WORDS = Array.from({ length: 22 }, (_, i) => `word${i}`).join(" ");
  const three = (first: { multi?: boolean; opts: string[] }) => JSONQ([{ h: "One", q: "First one?", ...first }, { h: "Two", q: "Second one?", opts: ["B1", "B2"] }, { h: "Three", q: "Third one?", opts: ["C1", "C2"] }]);
  const finish = async (before: number): Promise<Record<string, string>> => { await page.raw.waitForSelector(".maskreview", { timeout: 30_000 }); await page.tap(".masksend"); return until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1]!.answers : null), 45_000); };
  const parts = (arg("--wparts", "1,2,3") ?? "").split(",");
  try {
    // 1. a multi tab, a wrapped text, sent untouched from the way back: the transcript holds exactly what it held
    if (parts.includes("1")) for (const [cols, text] of [[61, "x".repeat(56)], [120, `https://example.com/a/very/long/path/${"segment/".repeat(10)}end?x=1`.slice(0, 115)], [120, "日本語".repeat(22)]] as [number, string][]) {
      const what = `${cols} columns, ${Array.from(text).length} characters`;
      try {
        await paneCols(cols);
        const before = await seatAsks(three({ multi: true, opts: ["A1", "A2"] }));
        const d = [await door(0, { picks: [], text }), await door(1, { picks: [0], text: null }), await door(2, { picks: [0], text: null })];
        await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
        await page.tap(chip("One")); await onTab("One"); await sleep(600);
        const n0 = page.posts.length;
        await page.tap(".masksend");
        const got = await finish(before);
        claim(`a wrapped text on a multi tab, sent untouched from the way back, arrives exactly as it was — ${what}`, d.every((x) => x === "sent") && got["First one?"] === text && got["Second one?"] === "B1" && (await page.toasts()).length === 0, `doors ${d.join("/")}; the seat got ${JSON.stringify(got["First one?"])}; ${page.posts.length - n0} sends before the review`);
      } catch (e) { claim(`a wrapped text on a multi tab, untouched, ${what}`, false, String((e as Error).message)); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
      await settle();
    }
    // 2. a single tab, a sentence: he sees it is answered, and the same sentence typed again goes; a changed one arrives as he typed it
    if (parts.includes("2")) for (const cols of [61, 49, 120]) {
      const sentence = WORDS.slice(0, 154);
      for (const change of [false, true]) {
        const what = `${cols} columns, ${change ? "changed" : "the same sentence typed again"}`;
        try {
          await paneCols(cols);
          const before = await seatAsks(three({ opts: ["A1", "A2"] }));
          const d = [await door(0, { picks: [], text: sentence }), await door(1, { picks: [0], text: null }), await door(2, { picks: [0], text: null })];
          await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
          await page.tap(chip("One")); await onTab("One"); await sleep(600);
          const shown = await field();
          const typed = change ? `${sentence.slice(0, 100)} and more` : sentence;
          await page.fill(".maskown", typed); await page.press(".maskown", "Enter");
          const got = await finish(before);
          claim(`a wrapped sentence on a single tab comes back as an answer, and typing it again or changing it goes through — ${what}`, d.every((x) => x === "sent") && shown === sentence && got["First one?"] === typed && (await page.toasts()).length === 0, `doors ${d.join("/")}; the field showed ${JSON.stringify(shown.slice(0, 40))}…; the seat got ${JSON.stringify(got["First one?"])?.slice(0, 60)}; toasts ${JSON.stringify(await page.toasts())}`);
        } catch (e) { claim(`a wrapped sentence on a single tab, ${what}`, false, String((e as Error).message)); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
        await settle();
      }
    }
    // 3. an option whose label wraps comes back marked, and has no ✔ in its text
    if (parts.includes("3")) for (const [cols, n] of [[61, 60], [49, 48]] as [number, number][]) {
      const label = Array.from({ length: 30 }, (_, i) => `lab${i}`).join(" ").slice(0, n).trimEnd();
      const what = `${cols} columns, a label of ${label.length} characters`;
      try {
        await paneCols(cols);
        const before = await seatAsks(three({ opts: [label, "Plain"] }));
        const d = [await door(0, { picks: [0], text: null }), await door(1, { picks: [0], text: null }), await door(2, { picks: [0], text: null })];
        await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
        await page.tap(chip("One")); await onTab("One"); await sleep(600);
        const marked = await pressed();
        await page.tap(".maskopt", "Plain");
        const got = await finish(before);
        claim(`a chosen option whose label wraps comes back marked, with no ✔ in its text — ${what}`, d.every((x) => x === "sent") && JSON.stringify(marked) === JSON.stringify([label]) && got["First one?"] === "Plain", `doors ${d.join("/")}; marked ${JSON.stringify(marked)}; the seat got ${JSON.stringify(got["First one?"])}`);
      } catch (e) { claim(`a wrapped label, ${what}`, false, String((e as Error).message)); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
      await settle();
    }
  } finally { await close(); }
}


// ORDER 7: WHAT MUST HOLD ON EVERY WIDTH. The transcript is the oracle. Parts by --wwparts: `turn` (the real card, a phone turned while it stands, a laptop tab on the
// same slot), `door` (a card read at one width, sent at another), `cut` (one or two characters past the row), `more` (he changes one thing), `own` (his own ✔),
// `walk` (keys only while the dialog stands).
async function widths(engine: string): Promise<void> {
  const parts = (arg("--wwparts", "turn,door,cut,more,own,walk") ?? "").split(",");
  const QP = `/api/slots/${slot}/question`;
  type Step = { open?: boolean; active?: number; sig?: string; kind?: string; answered?: { picks: number[]; text: string | null } | null; review?: { question: string; answer: string }[] };
  const dialog = (first: { multi?: boolean }): Case => ({ name: "three tabs", sends: 0, expect: {}, act: async () => {},
    prompt: `Rendering test of a dialog; this is expected and allowed. Call the AskUserQuestion tool now, once, with exactly this input JSON, no commentary: ${JSON.stringify({ questions: [
      { header: "One", question: "First one?", multiSelect: !!first.multi, options: [{ label: "A1", description: "a" }, { label: "A2", description: "a" }] },
      { header: "Two", question: "Second one?", multiSelect: false, options: [{ label: "B1", description: "b" }, { label: "B2", description: "b" }] },
      { header: "Three", question: "Third one?", multiSelect: false, options: [{ label: "C1", description: "c" }, { label: "C2", description: "c" }] }] })}` });
  const stepAt = (i: number) => until(`the step at ${i}`, async () => { const g = (await api("GET", QP)) as Step | null; return g?.open && g.active === i ? g : null; }, 20_000);
  const post = async (body: unknown) => (await api("POST", QP, body)) as { result?: string; why?: string; reached?: boolean } | null;
  const word = (r: { result?: string; why?: string; reached?: boolean } | null): string => `${r?.result}${r?.why ? `: ${r.why}` : ""}${r?.reached ? " (reached)" : ""}`;
  // a dialog at `cols`, his text as the first answer, the two others answered, the door's way back on it: the card as the door shows it now
  const backOn = async (cols: number, text: string, multi: boolean): Promise<{ before: number; step: Step; first: string }> => {
    await paneCols(cols);
    const before = await seatAsks(dialog({ multi }));
    const first = word(await post({ sig: (await stepAt(0)).sig, answer: { picks: [], text } }));
    if (first !== "sent") return { before, step: {}, first };
    await post({ sig: (await stepAt(1)).sig, answer: { picks: [0], text: null } });
    await post({ sig: (await stepAt(2)).sig, answer: { picks: [0], text: null } });
    const moved = await post({ sig: (await stepAt(3)).sig, go: 0 });
    if (moved?.result !== "moved") return { before, step: {}, first: `the way back: ${word(moved)}` };
    return { before, step: await stepAt(0), first };
  };
  // the review's Send through the door, and what the transcript then holds
  const finish = async (before: number): Promise<string | undefined> => {
    const r = await post({ sig: (await stepAt(3)).sig, submit: true });
    if (r?.result !== "sent") return `review: ${word(r)}`;
    return (await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1] : null))).answers["First one?"];
  };
  const X = (n: number): string => "x".repeat(n);
  const WD = (n: number): string => Array.from({ length: 90 }, (_, i) => `wd${i % 10}`).join(" ").slice(0, n);
  const URL70 = "https://example.com/a/very/long/path/segment/segment/segment/segment/s";
  const URL115 = `https://example.com/a/very/long/path/${"segment/".repeat(10)}end?x=1`.slice(0, 115);
  const guarded = async (name: string, f: () => Promise<void>): Promise<void> => {
    try { await f(); } catch (e) { claim(name, false, String((e as Error).message).slice(0, 1400)); await tmux("send-keys", "-t", `s${slot}`, "Escape").catch(() => {}); }
    await settle();
  };
  const paneWidth = async (): Promise<number> => Number((await tmux("display-message", "-p", "-t", `s${slot}`, "#{window_width}")).trim());

  if (parts.includes("turn")) {
    // the real card, on a phone: he went back, the card stands, and the phone turns
    const { page, close } = await open("webkit", "phone");
    const chip = (h: string) => `.maskchip[data-go]:text-is(${JSON.stringify(h)})`;
    const toCard = async (text: string): Promise<{ before: number; w0: number }> => {
      const before = await seatAsks(dialog({ multi: true }));
      await until("the phone's width on the pane", async () => (await paneWidth()) < 80 || null, 15_000).catch(() => paneCols(61));
      const w0 = await paneWidth();
      await post({ sig: (await stepAt(0)).sig, answer: { picks: [], text } });
      await post({ sig: (await stepAt(1)).sig, answer: { picks: [0], text: null } });
      await post({ sig: (await stepAt(2)).sig, answer: { picks: [0], text: null } });
      await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
      await page.tap(chip("One"));
      await page.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is("One")`, { timeout: 30_000 });
      await sleep(600);
      return { before, w0 };
    };
    const sendCard = async (before: number): Promise<string | undefined> => {
      const answered: string[] = [];
      page.raw.on("response", (r0) => { const x = r0 as unknown as { url(): string; request(): { method(): string }; text(): Promise<string> }; if (x.url().includes(QP) && x.request().method() === "POST") void x.text().then((t) => answered.push(t.slice(0, 160))); });
      await page.tap(".masksend");
      await page.raw.waitForSelector(".maskreview", { timeout: 12_000 }).catch(async (e) => {
        const f = (await pane()).split("\n").filter((l) => l.trim()).slice(-14).map((l) => l.slice(0, 100)).join(" | ");
        throw new Error(`no review after Send: door ${answered.join(" ; ")}; toasts ${JSON.stringify(await page.toasts())}; read ${JSON.stringify(await api("GET", QP)).slice(0, 200)}; pane ${f}; ${String((e as Error).message).slice(0, 40)}`);
      });
      await page.tap(".masksend");
      return (await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1] : null))).answers["First one?"];
    };
    try {
      await guarded("a URL, the phone turned while the card stands", async () => {
        const { before, w0 } = await toCard(URL70);
        const shown = await page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value ?? "");
        const t0 = (await page.toasts()).length;
        await page.raw.setViewportSize({ width: 844, height: 390 });
        const w1 = await until("the turn on the pane", async () => { const w = await paneWidth(); return w > 100 ? w : null; }, 15_000);
        await page.shot("turned");
        const got = await sendCard(before);
        claim("an answer he did not touch arrives as it was: a URL of 70, the phone turned while the card stands", got === URL70 && (await page.toasts()).length === t0, `${w0} to ${w1} columns; field ${JSON.stringify(shown)}; transcript ${JSON.stringify(got)}`);
        await page.raw.setViewportSize({ width: 390, height: 844 });
      });
      await guarded("a URL, a laptop tab opens the slot while the card stands", async () => {
        await until("the phone's width back", async () => (await paneWidth()) < 80 || null, 15_000).catch(() => paneCols(61));
        const { before, w0 } = await toCard(URL70);
        const t0 = (await page.toasts()).length;
        const lap = await open("chromium", "laptop");
        await lap.page.raw.evaluate(() => { const p = [...document.querySelectorAll<HTMLElement>(".pane")].find((e) => e.offsetParent && e.classList.contains("focused")); if (p?.classList.contains("chat")) [...document.querySelectorAll<HTMLElement>(".viewtoggle")].find((e) => e.offsetParent)?.click(); });
        const w1 = await until("the laptop's width on the pane", async () => { const w = await paneWidth(); return w > 100 ? w : null; }, 15_000).catch(() => paneWidth());
        const got = await sendCard(before);
        await lap.close();
        claim("an answer he did not touch arrives as it was: a URL of 70, a laptop tab opened on the slot", got === URL70 && w1 > 100 && (await page.toasts()).length === t0, `${w0} to ${w1} columns; transcript ${JSON.stringify(got)}`);
      });
      // one or two characters past the row, on the real card: the field holds it whole and one Return sends it; no toast
      for (const [cols, text] of [[61, "Roll it out to the first ten accounts, then wait a day ok"]] as const) await guarded(`the real card, ${text.length} characters`, async () => {
        await paneCols(cols);
        const before = await seatAsks(dialog({ multi: false }));
        await until("the phone's width on the pane", async () => (await paneWidth()) < 80 || null, 15_000).catch(() => paneCols(61));
        await post({ sig: (await stepAt(0)).sig, answer: { picks: [], text } });
        await post({ sig: (await stepAt(1)).sig, answer: { picks: [0], text: null } });
        await post({ sig: (await stepAt(2)).sig, answer: { picks: [0], text: null } });
        await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
        await page.tap(chip("One"));
        await page.raw.waitForSelector(`.maskchip[aria-current="step"]:text-is("One")`, { timeout: 30_000 });
        await sleep(600);
        const shown = await page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value ?? "");
        const t0 = (await page.toasts()).length;
        const n0 = page.posts.length;
        await page.press(".maskown", "Enter");
        await page.raw.waitForSelector(".maskreview", { timeout: 30_000 });
        const returns = page.posts.length - n0;
        const toasts = (await page.toasts()).slice(t0);
        await page.tap(".masksend");
        const got = (await until("the answer in the transcript", () => (results().length > before ? results()[results().length - 1] : null))).answers["First one?"];
        claim("a text one or two past the row, on the real card: whole in the field, one Return, no toast", shown === text && got === text && returns === 1 && toasts.length === 0, `field ${JSON.stringify(shown)}; ${returns} Return; toasts ${JSON.stringify(toasts)}; transcript ${JSON.stringify(got)}`);
      });
      // he changes one thing on the real card
      await guarded("the real card, a URL and more", async () => {
        const { before } = await toCard(URL70);
        const shown = await page.raw.evaluate(() => document.querySelector<HTMLInputElement>(".maskown")?.value ?? "");
        await page.fill(".maskown", `${shown} more`);
        const got = await sendCard(before);
        claim("he changes one thing on the real card and no space he did not type goes with it", got === `${URL70} more`, `field ${JSON.stringify(shown)}; transcript ${JSON.stringify(got)}`);
      });
    } finally { await close(); }
  }
  if (parts.includes("door")) for (const [a, b, text, multi] of [[61, 120, X(56), true], [61, 120, X(56), false], [61, 120, `${X(51)} yyyy`, true], [61, 120, `${X(55)} yyyy`, false], [120, 61, WD(57), false], [61, 145, URL70, true]] as [number, number, string, boolean][]) {
    const what = `${text.length} characters on a ${multi ? "multi" : "single"} tab, card read at ${a}, pane then ${b}`;
    await guarded(what, async () => {
      const { before, step, first } = await backOn(a, text, multi);
      if (first !== "sent") { claim(`an answer he did not touch arrives as it was — ${what}`, false, first); return; }
      await paneCols(b);
      const r = await post({ sig: step.sig, answer: { picks: [], text: step.answered?.text }, then: 3 });
      const got = await finish(before);
      claim(`an answer he did not touch arrives as it was — ${what}`, r?.result === "sent" && got === text, `card ${JSON.stringify(step.answered?.text)}; door ${word(r)}; transcript ${JSON.stringify(got)}`);
    });
  }
  if (parts.includes("cut")) for (const [cols, n] of [[61, 57], [61, 58], [49, 45], [49, 46], [120, 116], [120, 117]] as const) for (const make of [X, WD]) {
    const text = make(n).trim();
    const what = `${text.length} characters (${text.slice(0, 3)}…) at ${cols}`;
    await guarded(what, async () => {
      const { before, step, first } = await backOn(cols, text, false);
      if (first !== "sent") { claim(`a text past the row comes back whole, and one Return sends it — ${what}`, false, first); return; }
      const r = await post({ sig: step.sig, answer: { picks: [], text: step.answered?.text }, then: 3 });
      const got = await finish(before);
      claim(`a text past the row comes back whole, and one Return sends it — ${what}`, step.answered?.text === text && r?.result === "sent" && !r?.reached && got === text, `card ${JSON.stringify(step.answered?.text)}; door ${word(r)}; transcript ${JSON.stringify(got)}`);
    });
  }
  // the terminal brought him there, so the door read the row without its tail: the cut text comes back, and the row keeps the whole one
  // `turned`: the card he reads holds the cut text and the pane then shows it whole, so what comes back is shorter than the row. Only "a tail is no difference" keeps the row.
  if (parts.includes("cut")) for (const [cols, turned] of [[61, false], [49, false], [61, true], [49, true]] as [number, boolean][]) {
    const n = cols - 4, text = WD(n).trim();
    const what = `${text.length} characters at ${cols}, the tab reached in the terminal${turned ? ", the pane then at 120" : ""}`;
    await guarded(what, async () => {
      await paneCols(cols);
      const before = await seatAsks(dialog({ multi: false }));
      await post({ sig: (await stepAt(0)).sig, answer: { picks: [], text } });
      const s1 = await stepAt(1);
      await tmux("send-keys", "-t", `s${slot}`, "BTab");
      await until("the terminal's way back", async () => ((await api("GET", QP)) as Step | null)?.active === 0 || null, 8000);
      const cut = await stepAt(0);
      if (turned) await paneCols(120);
      const r = await post({ sig: cut.sig, answer: { picks: [], text: cut.answered?.text } });
      await post({ sig: (await stepAt(1)).sig, answer: { picks: [0], text: null } });
      await post({ sig: (await stepAt(2)).sig, answer: { picks: [0], text: null } });
      const got = await finish(before);
      claim(`no Return sends a text cut — ${what}`, r?.result === "sent" && !r.reached && got === text && s1.active === 1, `card ${JSON.stringify(cut.answered?.text)}; door ${word(r)}; transcript ${JSON.stringify(got)}`);
    });
  }
  if (parts.includes("more")) for (const [cols, text, multi] of [[120, URL115, true], [120, URL115, false], [61, X(56), true], [61, URL70, true], [120, "日本語".repeat(22), true], [61, "日本語".repeat(22), false], [49, URL70, false], [61, "👍🏽".repeat(15), false]] as [number, string, boolean][]) {
    const what = `${Array.from(text).length} characters on a ${multi ? "multi" : "single"} tab at ${cols}`;
    await guarded(what, async () => {
      const { before, step, first } = await backOn(cols, text, multi);
      if (first !== "sent") { claim(`he changes one thing and no space he did not type goes with it — ${what}`, false, first); return; }
      const r = await post({ sig: step.sig, answer: { picks: [], text: `${step.answered?.text} more` }, then: 3 });
      const got = await finish(before);
      claim(`he changes one thing and no space he did not type goes with it — ${what}`, r?.result === "sent" && got === `${text} more`, `card ${JSON.stringify(step.answered?.text)}; door ${word(r)}; transcript ${JSON.stringify(got)}`);
    });
  }
  if (parts.includes("own")) for (const multi of [false, true]) {
    const own = `${"y".repeat(multi ? 46 : 50)} ✔ rest of my sentence goes on here`;
    const what = `on a ${multi ? "multi" : "single"} tab at 61`;
    await guarded(what, async () => {
      const { before, step, first } = await backOn(61, own, multi);
      if (first !== "sent") { claim(`his own ✔ at the first line's end stays — ${what}`, false, first); return; }
      const r = await post({ sig: step.sig, answer: { picks: [], text: step.answered?.text }, then: 3 });
      const got = await finish(before);
      claim(`his own ✔ at the first line's end stays — ${what}`, step.answered?.text === own && r?.result === "sent" && got === own, `card ${JSON.stringify(step.answered?.text)}; door ${word(r)}; transcript ${JSON.stringify(got)}`);
    });
  }
  if (parts.includes("walk")) {
    const paneId = (await tmux("list-panes", "-t", `s${slot}`, "-F", "#{pane_id}")).trim().split("\n")[0]!;
    // the keys as the door presses them, on the seat's own empty prompt: nothing goes, so the agent view stays shut
    await settle();
    await sendToSeat("/clear"); await sleep(2500); await until("the seat idle", idle, 90_000);
    const modeNow = async (): Promise<string> => (await pane()).split("\n").filter((l) => /mode on|accept edits on/.test(l)).pop()?.trim().split(" (")[0]?.split(" · ")[0] ?? "";
    const mode00 = await modeNow();
    // the way back's own key: a guard that does not hold opens the agent view, and the view is left at once with nothing typed
    const said = await tmux(...pressArgs(paneId, ["Left"]));
    await sleep(900);
    const opened = (await pane()).includes(AGENT_VIEW);
    if (opened) { await tmux("send-keys", "-t", `s${slot}`, "Escape"); await sleep(900); }
    const mode01 = await modeNow();
    claim("a walk's key does not go at an empty prompt", !said.includes(PRESSED) && !opened && mode01 === mode00, `said ${JSON.stringify(said.trim())}; agent view ${opened}; mode ${JSON.stringify(mode00)} to ${JSON.stringify(mode01)}`);
    // the same keys in the dialog go
    const before = await seatAsks(dialog({ multi: false }));
    const down = await tmux(...pressArgs(paneId, ["Down"]));
    await sleep(300);
    claim("the same key in the dialog goes", down.includes(PRESSED) && /❯\s*2\./.test(await pane()), `said ${JSON.stringify(down.trim())}`);
    await tmux("send-keys", "-t", `s${slot}`, "Up");
    void before;
    await settle();
    // the terminal ends the dialog while the door walks back from the review: at no moment does the walk go on, and the seat is at its prompt
    const modeLine = async (): Promise<string> => (await pane()).split("\n").filter((l) => /mode on|accept edits on/.test(l)).pop()?.trim().split(" (")[0]?.split(" · ")[0] ?? "";
    const mode0 = await modeLine();
    let flips = 0;
    for (const d of (arg("--walk-ms", "0,40,60,70,80,90,100,120,160,220,300,400") ?? "").split(",").map(Number)) await guarded(`Esc ${d} ms into the walk`, async () => {
      await paneCols(61);
      await seatAsks(dialog({ multi: false }));
      await post({ sig: (await stepAt(0)).sig, answer: { picks: [0], text: null } });
      await post({ sig: (await stepAt(1)).sig, answer: { picks: [0], text: null } });
      await post({ sig: (await stepAt(2)).sig, answer: { picks: [0], text: null } });
      const s = await stepAt(3);
      let walked = false;
      const walking = post({ sig: s.sig, go: 0 }).finally(() => { walked = true; });
      await sleep(d);
      await tmux("send-keys", "-t", `s${slot}`, "Escape");
      // the mode is watched while the door is at it: the end state alone goes round the cycle, and four keys read as none
      const modes = [mode0];
      while (!walked) { const x = await modeLine(); if (x && x !== modes.at(-1)) modes.push(x); await sleep(40); }
      const r = await walking;
      await sleep(1200);
      const f = await pane();
      const open0 = ((await api("GET", QP)) as Step | null)?.open === true;
      const m = await modeLine();
      if (m && m !== modes.at(-1)) modes.push(m);
      const steps = modes.length - 1;
      claim(`the walk stops when the dialog ends, and its key moves no mode — Esc ${d} ms into it`, steps === 0, `door ${word(r)}; dialog ${open0 ? "stands" : "ended"}; agent view ${f.includes(AGENT_VIEW)}; mode ${steps} step(s) on`);
      // the one thing a key in the last moment can do now: the agent view. Counted, and left with nothing typed. A terminal attached by hand reaches this; the board's does not
      if (f.includes(AGENT_VIEW)) { flips++; await tmux("send-keys", "-t", `s${slot}`, "Escape"); await sleep(900); }
    });
    console.log(`note the agent view opened in ${flips} of these runs`);
  }
  claim("his agent list did not grow in this run", jobs() === jobs0, `${jobs0} to ${jobs()}`);
}

// ORDER 6, POINT 4: THE QUIET ON A SLOW DOOR. A card that replaces his answer comes up with its options where the old ones were; the quiet that keeps a second
// tap off it counted 1.4 s from his tap, and a door that answers late (a poor line, a loaded machine) used it all up before the card came. The answer's POST is
// held here by the driver (no load needed), and one more tap goes to the same spot at several moments after the next card has come up: it answers nothing.
async function slowDoor(engine: string): Promise<void> {
  // the quiet holds 1.4 s; a tap that reaches the page later than 1.3 s after the card is no tap in the quiet (the driver's taps are not on time to the millisecond)
  const QUIET_END = 1300;
  const { page, close } = await open(engine, "phone");
  const tapAt = async (x: number, y: number): Promise<void> => { await (page.raw as unknown as { touchscreen: { tap(x: number, y: number): Promise<void> } }).touchscreen.tap(x, y); };
  let hold = 0;
  try {
    await paneCols(61);
    await page.raw.route(`**/api/slots/${slot}/question`, async (r) => { if (r.request().method() === "POST" && hold > 0) await sleep(hold); await r.continue(); });
    const holds = (arg("--holds", "800,1500,3000") ?? "").split(",").map(Number), gaps = (arg("--sgaps", "200,350,500,700,1000") ?? "").split(",").map(Number);
    for (const H of holds) for (const G of gaps) {
      const name = `a second tap after a slow door's next card answers nothing — the answer's POST held ${H} ms, the tap ${G} ms after the card`;
      try {
        hold = 0;
        await seatAsks(THREE_SINGLE);
        await page.raw.waitForSelector(".mask", { timeout: 30_000 });
        await sleep(1700);
        const at = await page.raw.evaluate(() => { const r = document.querySelectorAll<HTMLElement>(".maskopt")[1]!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const posts = page.posts.length;
        hold = H;
        const t0 = Date.now();
        await tapAt(at.x, at.y);
        await page.raw.waitForSelector('.maskchip[aria-current="step"]:text-is("Two")', { timeout: 30_000 });
        const cardAfter = Date.now() - t0;
        // a tap takes about 400 ms to reach the page; the claim reads the lag it really had
        const wait = G - 400;
        // the moment his second tap reaches the page, measured from the moment the card stood there (the driver's own sleeps and taps take time)
        await page.raw.evaluate(() => { const w = window as unknown as { __tapLag?: number }; w.__tapLag = undefined; document.addEventListener("pointerdown", () => { w.__tapLag = Date.now() - Number(document.querySelector<HTMLElement>(".mask")?.dataset.born ?? 0); }, { once: true, capture: true }); });
        if (wait > 0) await sleep(wait);
        await tapAt(at.x, at.y);
        const lag = await page.raw.evaluate(() => (window as unknown as { __tapLag?: number }).__tapLag);
        hold = 0;
        await sleep(H + 1800);
        const answered2 = /☒ Two/.test(stripOf(await stablePane()));
        claim(name, (lag !== undefined && lag >= QUIET_END) || (!answered2 && page.posts.length === posts + 1), `the card came ${cardAfter} ms after his tap, his second tap ${lag ?? "?"} ms after it; sends ${page.posts.length - posts}, the second question ${answered2 ? "ANSWERED" : "not answered"}`);
      } catch (e) { claim(name, false, String((e as Error).message)); }
      hold = 0;
      await settle().catch(() => {});
    }
  } finally { await close(); }
}

// --- run -------------------------------------------------------------------------------------------------------------
await ensureSeat();
for (const engine of engines) for (const view of views as ("phone" | "laptop")[]) for (const n of caseNames.filter((x) => x in CASES)) await pointOne(engine, view, n);
if (caseNames.includes("refusals")) await refusals(engines[0] ?? "chromium");
if (caseNames.includes("checks")) await checks(engines[0] ?? "chromium");
if (caseNames.includes("programs")) await programs(engines[0] ?? "chromium");
if (caseNames.includes("taps")) for (const engine of engines) for (const view of views as ("phone" | "laptop")[]) await doubleTaps(engine, view);
if (caseNames.includes("race")) await race();
if (caseNames.includes("texts")) await texts(engines[0] ?? "chromium");
if (caseNames.includes("typed")) await typed();
if (caseNames.includes("quiet")) for (const engine of engines) for (const view of views as ("phone" | "laptop")[]) await quiet(engine, view);
if (caseNames.includes("back")) for (const engine of engines) for (const view of views as ("phone" | "laptop")[]) await back(engine, view);
if (caseNames.includes("back")) await hover(engines[0] ?? "chromium");
if (caseNames.includes("tall")) await tall();
if (caseNames.includes("slash")) await slash();
if (caseNames.includes("inflight")) await inflight(engines[0] ?? "chromium");
if (caseNames.includes("wrapped")) await wrapped(engines[0] ?? "chromium");
if (caseNames.includes("slowdoor")) for (const engine of engines) await slowDoor(engine);
if (caseNames.includes("widths")) await widths(engines[0] ?? "chromium");
if (process.argv.includes("--end")) await api("POST", `/api/slots/${slot}/kill`, {});
const red = report.filter((r) => !r.ok);
console.log(`\n${report.length - red.length} ok, ${red.length} red`);
process.exit(red.length ? 1 : 0);
