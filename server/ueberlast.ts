// THE OVERLOAD GUARD. On 15.11.2026 one seat's subagents ran up to nine headless browser test runs at once: 122
// processes and ~7.8 GB under one agent on an 8 GB Mac, load 45-100, swap 5 GB. Each process looked harmless; the seat's
// tree did not. The host brake (server.ts#measureHostBrake) only holds NEW lanes, so nothing touched the running runs, the
// server stopped answering, and the watchdog killed it again and again while it needed ~2.5 min to boot. A seat could not
// end another seat's processes either: the auto-mode classifier refuses it. So the guard is Fleet's own part, run by the
// server's tick. It reports to the person's own agent first, and acts alone only when that cannot work (the person,
// 15.11. through Mein Agent: report to the own agent first, unless the Mac is so loaded that even
// that fails; then it frees just enough room until it works):
//
//   observe   every tick: load5 and swap (the host brake's reading, its FLEET_TEST_HOST_PRESSURE file included), the
//             user's process count against kern.maxprocperuid, and memory and processes summed over each seat's tree.
//   report    load5 or swap over the warn line (or the process count at 90 % of the limit) for 2 min opens an incident:
//             one mailbox report from Fleet to every live seat that holds the right `host.relieve` (the owner grants it
//             per seat, no role bundle carries it): what was measured, the largest seat's tree, the orphans, the
//             proposed step and the door call for each. Nothing is asked or ended on this report alone.
//   trigger   POST /api/self/ueberlast {schritt, slot?} (server.ts, right host.relieve), while the incident is open:
//             `bitten` asks a seat to slow down (once per seat and incident, in its pane, path fleet-event), `waisen`
//             ends headless browsers whose parent is gone (ppid 1, older than 10 min), `beenden` ends a seat's test
//             runs (only while load5 and swap have stood over the hard line for 3 min), `keiner` answers with nothing.
//             Fleet executes on a fresh reading; the answer says what was done.
//   alone     only when nobody can answer: no awake seat holds the right, or no answer within 10 min (then it asks and
//             ends the orphans), or the hard line, whatever was answered: load5 over 40 AND swap over 85 % AND Fleet's
//             server not answering (the watchdog's probe, or its event loop running late: driftSampler) or in a restart
//             loop, all of it
//             for 3 min in a row (then it also ends the test runs of the largest seat that has any). Afterwards one
//             mailbox line says what it did, to the right's holders (asleep too), else to the Orchestratorin.
//   An incident lives in the server's memory: a restart during an overload opens a new one, so the report and the
//   question to a seat can come once more.
//   A seat with its processes ended is told what ended and how to start it again. The right's holders and the
//   Orchestratorin are never asked to slow down. The incident ends after 2 min below the warn line.
//
// WHAT IS NEVER ENDED. A seat's agent process and its pane shell, tmux, Fleet's server and everything outside a seat's
// tree (the server's own children, the watchdog, a test instance a seat detached), an MCP server and every run that holds
// one, every process of another user, and a server a seat's call keeps: a process that listens on a TCP port (a browser
// aside) or is a server, a test instance or Fleet's suite by its command line, unless a driver started it. A driver is a
// test runner, or a process that is no shell and no listener and started a headless browser itself (15.11.: browser-probe.ts
// spawned its browser and its own `bun …/server.ts` on port 0; that server goes with its run). Launchers between (a shell,
// `npm run`, `bun run`) are no drivers, so `npm run dev` with vite and a browser below stays. A stage-4 victim is a
// "test run": the tree under one of the agent's shells (a Bash tool call) that holds a headless browser or a known test
// runner and nothing kept. Ending test runs needs load5 and swap over the hard line for 3 min, whoever asks. An orphan is
// a headless browser whose parent is gone, unless it listens (someone may be attached) or belongs to an MCP server. A
// reading that cannot be taken ends nothing.
//
// A leaf: node/bun globals only, never server.ts. server.ts hands in the readers and the two ways to speak.

export type Proc = { pid: number; ppid: number; uid: number; rssKb: number; ageS: number; args: string };
export type Lage = { load5: number | null; swapPct: number | null; procs: number | null; procMax: number | null };
export type Antwort = { stumm: boolean; schleife: boolean; grund: string | null };
export type Sitz = { slot: number; label: string; panePid: number };

export type UeberlastSettings = {
  tickMs: number;
  warnLoad: number | null; warnSwapPct: number | null; warnHoldMs: number; procWarnPct: number;
  orphanMinAgeS: number;
  hardLoad: number; hardSwapPct: number; hardHoldMs: number; lagMs: number;
  loopKills: number; loopWindowMs: number; termGraceMs: number;
  answerMs: number;
};

const num = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
// a warn half is disarmed by `off` (as the host brake's); the hard line has no off: stage 4 needs all of it
const half = (raw: string | undefined, fallback: number): number | null =>
  raw !== undefined && /^(off|0)$/i.test(raw.trim()) ? null : num(raw, fallback);

// WHERE IT RUNS: FLEET_UEBERLAST=off never, =on always (a test's own server), unset the production server only: the
// machine's tmux socket, no e2e seat root (a test instance's seats are not the Mac's), macOS (the thresholds are the 8 GB
// Mac's numbers; the Linux helper was not part of the incident).
export function ueberlastSettings(o: { env: Record<string, string | undefined>; sock: string; platform: string }): UeberlastSettings | null {
  const e = o.env;
  const sw = (e.FLEET_UEBERLAST ?? "").trim().toLowerCase();
  if (sw === "off" || sw === "0") return null;
  if (sw !== "on" && !(o.sock === "claudefleet" && !e.FLEET_SELF_SEAT_ROOT && o.platform === "darwin")) return null;
  return {
    tickMs: num(e.FLEET_UEBERLAST_TICK_MS, 30_000),
    warnLoad: half(e.FLEET_UEBERLAST_WARN_LOAD, 25),
    // swap alone at 85 %, not the host brake's 70: a Mac's swap stays high long after its load fell (66.7 % at load5 5.3)
    warnSwapPct: half(e.FLEET_UEBERLAST_WARN_SWAP_PCT, 85),
    warnHoldMs: num(e.FLEET_UEBERLAST_WARN_HOLD_S, 120) * 1000,
    procWarnPct: num(e.FLEET_UEBERLAST_PROC_WARN_PCT, 90),
    orphanMinAgeS: num(e.FLEET_UEBERLAST_ORPHAN_MIN_AGE_S, 600),
    hardLoad: num(e.FLEET_UEBERLAST_HARD_LOAD, 40),
    hardSwapPct: num(e.FLEET_UEBERLAST_HARD_SWAP_PCT, 85),
    hardHoldMs: num(e.FLEET_UEBERLAST_HARD_HOLD_S, 180) * 1000,
    lagMs: num(e.FLEET_UEBERLAST_LAG_S, 10) * 1000,
    loopKills: num(e.FLEET_UEBERLAST_LOOP_KILLS, 2),
    loopWindowMs: num(e.FLEET_UEBERLAST_LOOP_WINDOW_S, 1200) * 1000,
    termGraceMs: num(e.FLEET_UEBERLAST_TERM_GRACE_MS, 5_000),
    answerMs: num(e.FLEET_UEBERLAST_ANSWER_S, 600) * 1000,
  };
}

// --- reading the process table -------------------------------------------------------------------------------------
// `ps -A -o pid= -o ppid= -o uid= -o rss= -o etime= -o args=`. The command lines carry the panes' self credentials: they
// stay in memory and are never logged or sent; what leaves this file is a label (scriptLabel) and counts.
export const PS_ARGS = ["-A", "-o", "pid=", "-o", "ppid=", "-o", "uid=", "-o", "rss=", "-o", "etime=", "-o", "args="];
export function etimeSeconds(t: string): number {
  let days = 0, rest = t.trim();
  const dash = rest.indexOf("-");
  if (dash >= 0) { days = Number(rest.slice(0, dash)); rest = rest.slice(dash + 1); }
  const parts = rest.split(":").map(Number);
  let s = 0;
  for (const p of parts) s = s * 60 + p;
  const v = s + days * 86400;
  return Number.isFinite(v) ? v : 0;
}
export function parsePs(text: string): Proc[] {
  const out: Proc[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), uid: Number(m[3]), rssKb: Number(m[4]), ageS: etimeSeconds(m[5]!), args: m[6]! });
  }
  return out;
}
// `lsof -nP -iTCP -sTCP:LISTEN -Fp`: one `p<pid>` line per listening process
export function parseLsofPids(text: string): Set<number> {
  const s = new Set<number>();
  for (const line of text.split("\n")) if (/^p\d+$/.test(line)) s.add(Number(line.slice(1)));
  return s;
}
// the watchdog's file (watchdog.sh#health_note, every probe and respawn): `at=… until=… unanswered_since=… kills=a,b`
export function parseWatchdogHealth(text: string, now: number, s: UeberlastSettings): Antwort {
  const f = new Map<string, string>();
  for (const kv of text.trim().split(/\s+/)) { const i = kv.indexOf("="); if (i > 0) f.set(kv.slice(0, i), kv.slice(i + 1)); }
  const until = Number(f.get("until")) * 1000, since = Number(f.get("unanswered_since")) * 1000;
  // a line past its `until` comes from a watchdog that stopped probing: it says nothing about now
  const fresh = Number.isFinite(until) && now <= until;
  const kills = (f.get("kills") ?? "").split(",").map((k) => Number(k) * 1000).filter((k) => Number.isFinite(k) && k > 0 && now - k <= s.loopWindowMs);
  const stumm = fresh && Number.isFinite(since) && since > 0;
  const schleife = kills.length >= s.loopKills;
  const grund = stumm ? `the watchdog's probe got no answer for ${Math.round((now - since) / 1000)} s`
    : schleife ? `the watchdog restarted it ${kills.length} times in ${Math.round(s.loopWindowMs / 60_000)} min` : null;
  return { stumm, schleife, grund };
}

// --- trees and what is in them ---------------------------------------------------------------------------------------
const SHELL = /^(-?(ba|z|da|k|fi)?sh)$/;
const exe = (args: string): string => (args.split(/\s+/)[0] ?? "").split("/").pop() ?? "";
export const isShell = (p: Proc): boolean => SHELL.test(exe(p.args));
// a browser by its program, the command line before its first option (an app path may hold spaces), and never a script
// host: `node …/chrome-devtools-mcp … --headless` is an MCP server, not a browser
const BROWSER = /(Chrom(e|ium)|chrome-headless-shell|headless_shell|firefox|WebKit)/i;
const SCRIPT_HOST = /^(node|bun|deno|python[\d.]*)$/;
const isBrowserPart = (p: Proc): boolean => {
  const head = p.args.split(/\s-/)[0] ?? "";
  return BROWSER.test(head) && !SCRIPT_HOST.test(exe(head));
};
// a browser's main process (its helpers carry --type=…); headless, as a test run starts it
export const isHeadlessBrowser = (p: Proc): boolean => isBrowserPart(p) && /--headless\b/.test(p.args) && !/--type=/.test(p.args);
// a test runner by its program and first argument, never by a word in a path or a script name (`…/mocha-tutorial/…/nodemon`,
// `bun test-api.ts` are none): `bun test`, `playwright test`, vitest, jest, mocha. macOS joins argv with spaces, so a folder
// with a space splits a path, and a runner word counts only in a runner's own place: the bare program name as the process
// itself (`vitest run`), or behind a script host a path that ends the way a runner is installed (`node_modules/.bin/jest`,
// `node_modules/jest/bin/jest.js`); `/Users/x/node vitest demo/…`, `…/node_modules/jest helpers/…` are none. A runner
// missed (a global install, `npx vitest` itself; its child is caught) only keeps more.
const NM_RUNNER = /(^|\/)node_modules\/(\.bin\/(vitest|jest|mocha|_mocha|playwright)|(vitest|jest|mocha)\/(bin\/)?(vitest|jest|mocha|_mocha)(\.(c|m)?js)?)$/;
const runnerName = (tok: string | undefined, bare: boolean): string | null => {
  const t = tok ?? "";
  if (bare && /^(vitest|jest|mocha|_mocha|playwright)$/.test(t)) return t;
  const m = NM_RUNNER.exec(t);
  return m ? (m[3] ?? m[6]!) : null;
};
export const isTestRunner = (p: Proc): boolean => {
  const t = p.args.split(/\s+/);
  if (/^(bun|(.*\/)?bin\/bun)$/.test(t[0] ?? "") && t[1] === "test") return true;
  const host = SCRIPT_HOST.test(exe(t[0] ?? ""));
  const prog = host ? runnerName(t[1], false) : runnerName(t[0], true), first = host ? t[2] : t[1];
  return prog !== null && (prog !== "playwright" || first === "test");
};
// what a Bash call that started it as its own command keeps standing: a server (Fleet's, a game's, a dev server), a test
// instance or Fleet's suite; an MCP server keeps its tree wherever it stands in it
const PROTECTED = /(\bserver\.(ts|js|mjs)\b|Bun\.serve|\bmcp\b|testinstanz|e2e-isolated)/i;
const MCP = /\bmcp\b/i;

export type Index = Map<number, Proc[]>;
export function childIndex(procs: readonly Proc[]): Index {
  const ix: Index = new Map();
  for (const p of procs) { const l = ix.get(p.ppid); if (l) l.push(p); else ix.set(p.ppid, [p]); }
  return ix;
}
export function subtree(ix: Index, byPid: Map<number, Proc>, root: number): Proc[] {
  const out: Proc[] = [];
  const seen = new Set<number>();
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const p = byPid.get(pid);
    if (p) out.push(p);
    for (const c of ix.get(pid) ?? []) if (c.pid !== pid) stack.push(c.pid);
  }
  return out;
}
// the agent: the pane's own process when it is no shell, else the pane shell's children that are no shell (paneAgentAt)
export function agentPids(ix: Index, byPid: Map<number, Proc>, panePid: number): number[] {
  const pane = byPid.get(panePid);
  if (!pane) return [];
  if (!isShell(pane)) return [panePid];
  return (ix.get(panePid) ?? []).filter((c) => !isShell(c)).map((c) => c.pid);
}

// a short name for a run that carries no command line: script names, then the browsers
export function scriptLabel(procs: readonly Proc[]): string {
  const names = new Map<string, number>();
  let browsers = 0;
  for (const p of procs) {
    if (isHeadlessBrowser(p)) { browsers++; continue; }
    if (isShell(p) || isBrowserPart(p)) continue;
    const script = (p.args.match(/[\w.-]+\.(ts|tsx|js|mjs|cjs|py|sh)\b/g) ?? []).find((s) => !/^snapshot-/.test(s));
    const name = script ?? (isTestRunner(p) && exe(p.args) === "bun" ? "bun test" : exe(p.args));
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  }
  const parts = [...names].map(([n, c]) => c > 1 ? `${n} ×${c}` : n);
  if (browsers) parts.push(`${browsers} headless browser${browsers > 1 ? "s" : ""}`);
  return parts.join(", ") || "processes";
}

export type Lauf = { rootPid: number; procs: Proc[]; rssKb: number; label: string; ageS: number };
export type Baum = { sitz: Sitz; procs: Proc[]; rssKb: number; agents: number[]; laeufe: Lauf[] };

// A test run under an agent: one of its shells (a Bash tool call) with a headless browser or a test runner in its tree,
// and nothing in it kept (WHAT IS NEVER ENDED above). `listening` null (lsof could not be read): no run qualifies.
export function laeufeOf(ix: Index, byPid: Map<number, Proc>, agents: readonly number[], uid: number, listening: Set<number> | null): Lauf[] {
  if (!listening) return [];
  const lauscht = (p: Proc): boolean => listening.has(p.pid) && !isBrowserPart(p);
  const treibt = (p: Proc): boolean => !isShell(p)
    && (isTestRunner(p) || (!lauscht(p) && (ix.get(p.pid) ?? []).some(isHeadlessBrowser)));
  const out: Lauf[] = [];
  for (const a of agents) for (const sh of ix.get(a) ?? []) {
    if (!isShell(sh)) continue;
    const tree = subtree(ix, byPid, sh.pid);
    if (tree.some((p) => p.uid !== uid)) continue;
    if (!tree.some((p) => isHeadlessBrowser(p) || isTestRunner(p))) continue;
    if (tree.some((p) => MCP.test(p.args))) continue;
    // a driver between the call's shell and a server means the server is the driver's own
    const vonTreiber = (p: Proc): boolean => {
      for (let q = byPid.get(p.ppid); q && q.pid !== sh.pid; q = byPid.get(q.ppid)) if (treibt(q)) return true;
      return false;
    };
    if (tree.some((p) => p.pid !== sh.pid && (lauscht(p) || PROTECTED.test(p.args)) && !vonTreiber(p))) continue;
    out.push({ rootPid: sh.pid, procs: tree, rssKb: tree.reduce((n, p) => n + p.rssKb, 0), label: scriptLabel(tree), ageS: sh.ageS });
  }
  return out;
}
export function baeume(procs: readonly Proc[], sitze: readonly Sitz[], uid: number, listening: Set<number> | null): Baum[] {
  const ix = childIndex(procs);
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  return sitze.filter((s) => byPid.has(s.panePid)).map((sitz) => {
    const tree = subtree(ix, byPid, sitz.panePid);
    const agents = agentPids(ix, byPid, sitz.panePid);
    return { sitz, procs: tree, rssKb: tree.reduce((n, p) => n + p.rssKb, 0), agents, laeufe: laeufeOf(ix, byPid, agents, uid, listening) };
  }).sort((a, b) => b.rssKb - a.rssKb || b.procs.length - a.procs.length);
}
// stage 3's orphans: a headless browser of this user whose parent is gone and that has lived past the minimum age, with
// its helpers; never one that is in a seat's tree (a seat's is not an orphan by definition, this only says it twice), one
// whose tree listens (a debugging port someone may be attached to) or names an MCP server. Ports unreadable: none.
export function waisen(procs: readonly Proc[], uid: number, minAgeS: number, listening: Set<number> | null): Lauf[] {
  if (!listening) return [];
  const ix = childIndex(procs);
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  return procs.filter((p) => p.ppid === 1 && p.uid === uid && p.ageS >= minAgeS && isHeadlessBrowser(p)).map((p) => {
    const tree = subtree(ix, byPid, p.pid).filter((q) => q.uid === uid);
    return { rootPid: p.pid, procs: tree, rssKb: tree.reduce((n, q) => n + q.rssKb, 0), label: scriptLabel(tree), ageS: p.ageS };
  }).filter((r) => !r.procs.some((q) => listening.has(q.pid) || MCP.test(q.args)));
}

// --- the stages ------------------------------------------------------------------------------------------------------
export type Vorfall = { seit: number; berichtAm: number | null; antwort: string | null; alleinAm: number | null; gefragt: Set<number> };
// druckSeit: since when load5 and swap stand over the hard line, the server's answer aside (the trigger's `beenden`)
export type Zustand = { warnSeit: number | null; hartSeit: number | null; druckSeit: number | null; ruhigSeit: number | null;
  stufe: number; vorfall: Vorfall | null };
export const neuerZustand = (): Zustand => ({ warnSeit: null, hartSeit: null, druckSeit: null, ruhigSeit: null, stufe: 1, vorfall: null });

export function warnJetzt(l: Lage, s: UeberlastSettings): boolean {
  return (s.warnLoad !== null && l.load5 !== null && l.load5 > s.warnLoad)
    || (s.warnSwapPct !== null && l.swapPct !== null && l.swapPct > s.warnSwapPct)
    || (l.procs !== null && l.procMax !== null && l.procMax > 0 && l.procs * 100 >= l.procMax * s.procWarnPct);
}
// the hard line's numbers, and with the server's answer all three halves, read each tick; an unreadable half is never "high"
export function druckHart(l: Pick<Lage, "load5" | "swapPct">, s: UeberlastSettings): boolean {
  return l.load5 !== null && l.load5 > s.hardLoad && l.swapPct !== null && l.swapPct > s.hardSwapPct;
}
export function hartJetzt(l: Lage, a: Antwort, s: UeberlastSettings): boolean {
  return druckHart(l, s) && (a.stumm || a.schleife);
}
export function bewerte(z: Zustand, l: Lage, a: Antwort, now: number, s: UeberlastSettings): { stufe2: boolean; stufe4: boolean } {
  z.warnSeit = warnJetzt(l, s) ? z.warnSeit ?? now : null;
  z.druckSeit = druckHart(l, s) ? z.druckSeit ?? now : null;
  z.hartSeit = hartJetzt(l, a, s) ? z.hartSeit ?? now : null;
  return { stufe2: z.warnSeit !== null && now - z.warnSeit >= s.warnHoldMs, stufe4: z.hartSeit !== null && now - z.hartSeit >= s.hardHoldMs };
}

export type Wer = "trigger" | "allein";
export type Ereignis =
  | { stufe: 1; lage: Lage }
  | { stufe: "bericht"; text: string }
  | { stufe: 2; slot: number; text: string; wer: Wer }
  | { stufe: 3; beendet: Lauf[]; wer: Wer }
  | { stufe: 4; slot: number; beendet: Lauf[]; text: string; wer: Wer }
  | { stufe: "nachher"; text: string };

export type Deps = {
  now(): number;
  // load5 and swap: the host brake's reading (server.ts#readHostPressure)
  druck(): { load5: number | null; swapPct: number | null };
  antwort(now: number): Antwort;
  // the most the server's event loop ran late since the last call, in ms (driftSampler)
  lag(): number;
  prozesse(): Promise<Proc[] | null>;
  lauscher(): Promise<Set<number> | null>;
  sitze(): Promise<Sitz[]>;
  // the awake seats that hold host.relieve: they get the report and could answer it; never asked to slow down
  empfaenger(): number[];
  // seats never asked to slow down besides those: every holder of the right, asleep too, and the Orchestratorin
  nieBitten(): ReadonlySet<number>;
  signal(pid: number, sig: "SIGTERM" | "SIGKILL"): void;
  sleep(ms: number): Promise<void>;
  anSitz(slot: number, text: string): Promise<void>;
  // one mailbox entry from Fleet to every holder of the right, asleep too, else to the Orchestratorin
  berichte(text: string): Promise<void>;
  log(line: string): void;
  uid: number;
  procMax: number | null;
  // never signalled, whatever a tree says: the server itself, its parent
  nie: ReadonlySet<number>;
};

const gb = (kb: number): string => `${(kb / 1048576).toFixed(1)} GB`;
const lageText = (l: Lage): string =>
  `load5 ${l.load5 === null ? "?" : Math.round(l.load5)}, swap ${l.swapPct === null ? "?" : Math.round(l.swapPct)} %`
  + (l.procs !== null && l.procMax ? `, ${l.procs}/${l.procMax} processes` : "");
const sitzName = (s: Sitz): string => s.label ? `slot ${s.slot} (${s.label})` : `slot ${s.slot}`;
const runsText = (runs: readonly Lauf[]): string => runs.map((r) => `${r.label} (shell pid ${r.rootPid})`).join("; ");
const sum = (runs: readonly Lauf[]): string =>
  `${runs.reduce((k, r) => k + r.procs.length, 0)} processes, ${gb(runs.reduce((k, r) => k + r.rssKb, 0))}`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const fehler = (e: unknown): string => e instanceof Error ? e.message : String(e);

export function bitteText(b: Baum, l: Lage): string {
  const runs = b.laeufe.length ? `, among them ${plural(b.laeufe.length, "test run")} (${b.laeufe.map((r) => r.label).join("; ")})` : "";
  return `[fleet] Fleet's overload guard: the Mac is overloaded (${lageText(l)}), and your seat's processes are the largest:`
    + ` ${b.procs.length} processes, ${gb(b.rssKb)}${runs}. Please slow down now: at most one browser or test run at a time,`
    + " and pause background agents that start more. Fleet ends test runs only if the Mac stays at its hard line for"
    + " minutes, and then tells you what it ended.";
}
export function beendetText(b: Baum, runs: readonly Lauf[], l: Lage, warum: string): string {
  return `[fleet] Fleet's overload guard ended ${plural(runs.length, "test run")} of this seat (${warum}; ${lageText(l)}):`
    + ` ${runsText(runs)}, ${sum(runs)}. Your agent, its other shells, the servers its calls started themselves and its MCP`
    + " servers were not touched; a server a test runner or a browser script started went with its run. The Bash calls that started these runs ended with a signal (exit 143 or 137). Start them again"
    + " with the same command once the Mac is calm, one browser or test run at a time.";
}

// WHAT ONE READING SHOWS: the trees of the seats, what may never be signalled, the orphans
type Bild = { l: Lage; procs: Proc[]; trees: Baum[]; schutz: Set<number>; orphans: Lauf[]; listening: Set<number> | null };
async function lies(d: Deps, s: UeberlastSettings, l: Lage, procs: Proc[]): Promise<Bild> {
  const sitze = await d.sitze();
  const listening = await d.lauscher();
  const trees = baeume(procs, sitze, d.uid, listening);
  // a seat's pane and agent are never signalled, whatever else a reading says
  const schutz = new Set<number>();
  for (const b of trees) { schutz.add(b.sitz.panePid); for (const p of b.agents) schutz.add(p); }
  const inSeats = new Set(trees.flatMap((b) => b.procs.map((p) => p.pid)));
  const orphans = waisen(procs, d.uid, s.orphanMinAgeS, listening).filter((r) => !inSeats.has(r.rootPid));
  return { l, procs, trees, schutz, orphans, listening };
}

// Ends the runs: TERM to every process that is still the one the reading saw (same pid, parent and command line), then
// KILL to those still there after termGraceMs. Never a pid in `nie`, never an agent or pane of a seat.
async function beende(d: Deps, s: UeberlastSettings, runs: readonly Lauf[], schutz: ReadonlySet<number>): Promise<void> {
  const same = async (): Promise<Map<number, Proc>> => new Map(((await d.prozesse()) ?? []).map((p) => [p.pid, p]));
  const want = runs.flatMap((r) => r.procs).filter((p) => !d.nie.has(p.pid) && !schutz.has(p.pid) && p.pid > 1 && p.uid === d.uid);
  const still = (now: Map<number, Proc>, p: Proc): boolean => { const q = now.get(p.pid); return !!q && q.ppid === p.ppid && q.args === p.args; };
  let now = await same();
  for (const p of want) if (still(now, p)) { try { d.signal(p.pid, "SIGTERM"); } catch { /* gone */ } }
  await d.sleep(s.termGraceMs);
  now = await same();
  for (const p of want) if (still(now, p)) { try { d.signal(p.pid, "SIGKILL"); } catch { /* gone */ } }
}

// THE THREE STEPS, the trigger's and the guard's alone; each returns its one sentence of what was done
async function bitte(z: Vorfall, d: Deps, bild: Bild, wer: Wer, out: Ereignis[], slot?: number): Promise<string> {
  const nie = new Set([...d.empfaenger(), ...d.nieBitten()]);
  const b = slot !== undefined ? bild.trees.find((t) => t.sitz.slot === slot) : bild.trees.find((t) => !nie.has(t.sitz.slot));
  if (!b) return slot !== undefined ? `slot ${slot} has no seat with processes` : "no seat to ask";
  if (nie.has(b.sitz.slot)) return `${sitzName(b.sitz)} is not asked: it reads these reports itself`;
  if (z.gefragt.has(b.sitz.slot)) return `${sitzName(b.sitz)} was asked already in this incident`;
  z.gefragt.add(b.sitz.slot);
  const text = bitteText(b, bild.l);
  out.push({ stufe: 2, slot: b.sitz.slot, text, wer });
  d.log(`[ueberlast] asking ${sitzName(b.sitz)} to slow down (${b.procs.length} processes, ${gb(b.rssKb)}; ${wer})`);
  try { await d.anSitz(b.sitz.slot, text); } catch (e) { return `asking ${sitzName(b.sitz)} failed: ${fehler(e)}`; }
  return `asked ${sitzName(b.sitz)} to slow down (${b.procs.length} processes, ${gb(b.rssKb)})`;
}
async function waisenEnde(d: Deps, s: UeberlastSettings, bild: Bild, wer: Wer, out: Ereignis[]): Promise<string> {
  if (!bild.orphans.length) return "no orphaned headless browser";
  await beende(d, s, bild.orphans, bild.schutz);
  out.push({ stufe: 3, beendet: bild.orphans, wer });
  const t = `ended ${plural(bild.orphans.length, "orphaned headless browser")} (${sum(bild.orphans)})`;
  d.log(`[ueberlast] ${t}: ${bild.orphans.map((r) => `pid ${r.rootPid}, ${Math.round(r.ageS / 60)} min old`).join("; ")} (${wer})`);
  return t;
}
async function laeufeEnde(d: Deps, s: UeberlastSettings, bild: Bild, wer: Wer, warum: string, out: Ereignis[], slot?: number): Promise<string> {
  const b = slot !== undefined ? bild.trees.find((t) => t.sitz.slot === slot) : bild.trees.find((t) => t.laeufe.length > 0);
  if (!b) return slot !== undefined ? `slot ${slot} has no seat with processes` : "no seat has a test run Fleet may end";
  if (!b.laeufe.length) return `${sitzName(b.sitz)} has no test run Fleet may end${bild.listening ? "" : " (listening ports unreadable)"}`;
  await beende(d, s, b.laeufe, bild.schutz);
  const text = beendetText(b, b.laeufe, bild.l, warum);
  out.push({ stufe: 4, slot: b.sitz.slot, beendet: b.laeufe, text, wer });
  const t = `ended ${plural(b.laeufe.length, "test run")} of ${sitzName(b.sitz)}: ${runsText(b.laeufe)}, ${sum(b.laeufe)}`;
  d.log(`[ueberlast] ${t} (${wer})`);
  try { await d.anSitz(b.sitz.slot, text); } catch (e) { return `${t}; telling the seat failed: ${fehler(e)}`; }
  return `${t}; the seat is told how to start them again`;
}

export function berichtText(bild: Bild, s: UeberlastSettings, nie: ReadonlySet<number>): string {
  const top = bild.trees[0];
  const ask = bild.trees.find((t) => !nie.has(t.sitz.slot));
  const end = bild.trees.find((t) => t.laeufe.length > 0);
  const seat = top ? `Largest seat: ${sitzName(top.sitz)}, ${top.procs.length} processes, ${gb(top.rssKb)}`
    + (top.laeufe.length ? `, ${plural(top.laeufe.length, "test run")} (${top.laeufe.map((r) => r.label).join("; ")})` : ", no test run Fleet may end") + "."
    : "No seat's tree could be read.";
  const orphans = bild.orphans.length ? ` Orphaned headless browsers: ${bild.orphans.length} (${sum(bild.orphans)}).` : "";
  const proposed = [ask ? `ask ${sitzName(ask.sitz)} to slow down` : "", bild.orphans.length ? "end the orphaned browsers" : ""].filter(Boolean).join(" and ");
  const steps = [ask ? `{"schritt":"bitten","slot":${ask.sitz.slot}} asks it to slow down` : "",
    bild.orphans.length ? `{"schritt":"waisen"} ends the orphaned browsers` : "",
    end ? `{"schritt":"beenden","slot":${end.sitz.slot}} ends the test runs of ${sitzName(end.sitz)} (only while load5 is over`
      + ` ${s.hardLoad} and swap over ${s.hardSwapPct} % for ${Math.round(s.hardHoldMs / 60_000)} min)` : "",
    `{"schritt":"keiner"} does nothing`].filter(Boolean).join(", ");
  return `[fleet] Fleet's overload guard: the Mac is overloaded (${lageText(bild.l)}). ${seat}${orphans}`
    + (proposed ? ` Proposed: ${proposed}.` : "") + ` Your choice, at POST /api/self/ueberlast: ${steps}.`
    + ` Without an answer in ${Math.round(s.answerMs / 60_000)} min Fleet asks and ends the orphans itself; it ends test runs`
    + " itself only if the Mac stops answering for minutes, and tells you afterwards.";
}

// ONE TICK. Returns what it did, in order, for the log and the tests.
export async function ueberlastRunde(z: Zustand, d: Deps, s: UeberlastSettings): Promise<Ereignis[]> {
  const out: Ereignis[] = [];
  const now = d.now();
  // the server's event loop running late is the same sign the watchdog's probe reads: requests wait as long. A tick
  // skipped while the last one still read the Mac is no lateness (driftSampler measures its own 1 s timer).
  const lag = d.lag();
  const procs = await d.prozesse();
  const l: Lage = { ...d.druck(), procs: procs ? procs.filter((p) => p.uid === d.uid).length : null, procMax: d.procMax };
  const w = d.antwort(now);
  const a: Antwort = w.stumm || lag <= s.lagMs ? w
    : { stumm: true, schleife: w.schleife, grund: `its event loop ran ${Math.round(lag / 1000)} s late` };
  const { stufe2, stufe4 } = bewerte(z, l, a, now, s);
  const stufe = stufe4 ? 4 : stufe2 ? 2 : 1;
  out.push({ stufe: 1, lage: l });
  if (stufe !== z.stufe) d.log(`[ueberlast] stage ${z.stufe} -> ${stufe}: ${lageText(l)}${a.grund ? `; server: ${a.grund}` : ""}`);
  z.stufe = stufe;
  // the incident: opened by the warn line held, closed after warnHoldMs below it
  z.ruhigSeit = warnJetzt(l, s) ? null : z.ruhigSeit ?? now;
  if (z.vorfall && z.ruhigSeit !== null && now - z.ruhigSeit >= s.warnHoldMs) {
    d.log(`[ueberlast] incident over: ${lageText(l)}`);
    z.vorfall = null;
  }
  if (stufe2 && !z.vorfall) z.vorfall = { seit: now, berichtAm: null, antwort: null, alleinAm: null, gefragt: new Set() };
  if (!z.vorfall || (!stufe2 && !stufe4)) return out;
  if (!procs) { d.log("[ueberlast] the process table could not be read: nothing reported, nothing ended"); return out; }
  const v = z.vorfall;
  const bild = await lies(d, s, l, procs);
  d.log(`[ueberlast] largest seats: ${bild.trees.slice(0, 3).map((b) => `${sitzName(b.sitz)} ${b.procs.length} processes ${gb(b.rssKb)}`).join("; ") || "none"}`);
  const empf = d.empfaenger();
  // the report, once per incident, to whoever holds the right
  if (v.berichtAm === null && empf.length && !stufe4) {
    const text = berichtText(bild, s, new Set([...empf, ...d.nieBitten()]));
    v.berichtAm = now;
    out.push({ stufe: "bericht", text });
    try { await d.berichte(text); } catch (e) { d.log(`[ueberlast] the report failed: ${fehler(e)}`); }
    return out;
  }
  // alone: the hard line, whatever was answered; or nobody who could answer; or no answer in time
  const warum = stufe4 ? `the Mac stopped answering: ${a.grund ?? "no answer"}`
    : !empf.length ? "no awake seat holds host.relieve to decide"
      : v.antwort === null && v.berichtAm !== null && now - v.berichtAm >= s.answerMs ? `no answer within ${Math.round(s.answerMs / 60_000)} min` : null;
  if (!warum || (!stufe4 && v.alleinAm !== null)) return out;
  v.alleinAm = now;
  const done = [await bitte(v, d, bild, "allein", out), await waisenEnde(d, s, bild, "allein", out)];
  if (stufe4) { z.hartSeit = now; done.push(await laeufeEnde(d, s, bild, "allein", warum, out)); }
  const text = `[fleet] Fleet's overload guard acted alone (${warum}; ${lageText(l)}): ${done.join("; ")}.`;
  out.push({ stufe: "nachher", text });
  try { await d.berichte(text); } catch (e) { d.log(`[ueberlast] the report afterwards failed: ${fehler(e)}`); }
  return out;
}

export const SCHRITTE = ["bitten", "waisen", "beenden", "keiner"] as const;
export type Schritt = typeof SCHRITTE[number];
// THE TRIGGER (POST /api/self/ueberlast): one step the right's holder chose, while an incident is open, on a fresh reading
export async function ueberlastSchritt(z: Zustand, d: Deps, s: UeberlastSettings, schritt: Schritt, slot?: number):
  Promise<{ ok: true; getan: string; ereignisse: Ereignis[] } | { ok: false; error: string }> {
  const v = z.vorfall;
  if (!v) return { ok: false, error: "no overload incident is open: the guard opens one when load5 or swap stays over its warn line for 2 min" };
  const out: Ereignis[] = [];
  // a step counts as the answer only once it passed its checks: a refused one leaves the guard's own wait running
  if (schritt === "keiner") { v.antwort = schritt; d.log("[ueberlast] trigger: nothing"); return { ok: true, getan: "nothing done; the guard acts alone now only at the hard line", ereignisse: out }; }
  // the hard criterion for ending processes stays, whoever asks: load5 and swap over the hard line now and for its hold.
  // Its third half, the server not answering, cannot hold while a seat reaches this door.
  if (schritt === "beenden") {
    const jetzt = d.druck(), now = d.now();
    const gehalten = z.druckSeit === null ? 0 : now - z.druckSeit;
    if (!druckHart(jetzt, s) || gehalten < s.hardHoldMs)
      return { ok: false, error: `test runs are ended only while load5 is over ${s.hardLoad} and swap over ${s.hardSwapPct} % for`
        + ` ${Math.round(s.hardHoldMs / 60_000)} min (now: ${lageText({ ...jetzt, procs: null, procMax: null })}, held ${Math.round(gehalten / 1000)} s): nothing ended` };
  }
  const procs = await d.prozesse();
  if (!procs) return { ok: false, error: "the process table could not be read: nothing done" };
  const l: Lage = { ...d.druck(), procs: procs.filter((p) => p.uid === d.uid).length, procMax: d.procMax };
  v.antwort = schritt;
  const bild = await lies(d, s, l, procs);
  const getan = schritt === "bitten" ? await bitte(v, d, bild, "trigger", out, slot)
    : schritt === "waisen" ? await waisenEnde(d, s, bild, "trigger", out)
      : await laeufeEnde(d, s, bild, "trigger", "the person's agent chose it", out, slot);
  return { ok: true, getan: `${getan} (${lageText(l)})`, ereignisse: out };
}

// --- the machine's readers, for server.ts ------------------------------------------------------------------------------
// THE SERVER'S OWN LATENESS: a 1 s timer measures how late it fires; lag() hands the most since its last call, the
// lateness still running included (a loop blocked right now), and starts over.
// performance.now, not the wall clock: a clock set forward is no lateness
export function driftSampler(everyMs = 1000, now: () => number = () => performance.now()): { lag(): number; stop(): void } {
  let last = now(), most = 0;
  const t = setInterval(() => { const n = now(); most = Math.max(most, n - last - everyMs); last = n; }, everyMs);
  (t as { unref?: () => void }).unref?.();
  return {
    lag: () => {
      const n = now(), running = n - last - everyMs;
      // lateness counted here is not counted again when the late timer fires
      if (running > 0) last = n - everyMs;
      const m = Math.max(most, running, 0); most = 0; return m;
    },
    stop: () => clearInterval(t),
  };
}
async function run(cmd: string[], timeoutMs: number): Promise<{ out: string; code: number | null } | null> {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
    const t = setTimeout(() => { try { p.kill(9); } catch { /* gone */ } }, timeoutMs);
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    clearTimeout(t);
    return { out, code };
  } catch { return null; }
}
export async function readProcs(timeoutMs = 15_000): Promise<Proc[] | null> {
  const r = await run(["ps", ...PS_ARGS], timeoutMs);
  return r && r.code === 0 ? parsePs(r.out) : null;
}
// lsof exits 1 when nothing listens; any output it gave still counts. No lsof, or killed at the time limit: null.
export async function readListening(uid: number, timeoutMs = 20_000): Promise<Set<number> | null> {
  const lsof = ["/usr/sbin/lsof", "/usr/bin/lsof", "/bin/lsof"].find((p) => { try { return Bun.file(p).size > 0; } catch { return false; } });
  if (!lsof) return null;
  const r = await run([lsof, "-nP", "-a", `-u${uid}`, "-iTCP", "-sTCP:LISTEN", "-Fp"], timeoutMs);
  return r && (r.code === 0 || (r.code === 1 && r.out.trim() === "")) ? parseLsofPids(r.out) : null;
}
export function readProcMax(platform: string): number | null {
  if (platform !== "darwin") return null;
  try {
    const p = Bun.spawnSync(["/usr/sbin/sysctl", "-n", "kern.maxprocperuid"]);
    const n = Number(new TextDecoder().decode(p.stdout).trim());
    return p.exitCode === 0 && n > 0 ? n : null;
  } catch { return null; }
}
