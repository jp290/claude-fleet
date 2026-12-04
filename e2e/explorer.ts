// The board's GRUNDBEDIENUNG: clicking a commit, and finding a file.
//
// Two halves, and they are deliberately different KINDS of proof:
//
//   PART A — the ROUTES the two commit lists depend on, as real requests with real status codes.
//     The board shows two commit lists and they are NOT served by one route. Measured here rather
//     than reasoned about, because the answer decided the whole design: the per-slot commit-diff
//     route recomputes `base..HEAD` and checks membership, so a commit from the SECOND list
//     ("already in main") is a 404 there — correctly — while the repo-wide route serves it 200.
//     A regression that quietly widened either membership rule would show up here first.
//
//   PART B — the CLICK ITSELF. Everything the owner does with these surfaces is an interaction,
//     and a regex over src/client.ts proves neither where a click goes nor what survives the 3s
//     board repaint. The path decoder and the tree/search are imported from src/gitpath.ts and
//     src/filetree.ts and called directly; the real PAINT block is cut out of src/client.ts,
//     transpiled, and RUN against a small DOM stand-in built here — same method as
//     e2e/outcomes.ts's kProgress, extended with just enough `document` for a row to be built
//     and clicked. Every precondition of that method (node_modules exposes the source, the block
//     is extractable, it evaluates) is its OWN check, so a probe that could not be set up fails
//     as itself rather than as the thing it was supposed to measure.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BASE, REPO, ROOT, check, get, post } from "./harness";
import { gitUnquote, porcelainPath } from "../src/gitpath";
import { matchTree, treeOf } from "../src/filetree";
import { folderCount, folderLimits } from "../src/ordner-text";

// --- the DOM stand-in -------------------------------------------------------------------------
// Only what the explorer block touches. It is a stand-in, not an emulation: no layout, no event
// bubbling, no CSS. What it DOES model is the two things the checks below are about — a node tree
// you can read back, and an onclick you can fire.
interface StubNode {
  tag: string; className: string; textContent: string; title: string;
  children: StubNode[]; style: Record<string, string>; dataset: Record<string, string>;
  value: string; type: string; placeholder: string; spellcheck: boolean; autocomplete: string;
  selectionStart: number | null;
  draggable: boolean;
  onclick: (() => void) | null; oninput: (() => void) | null; onscroll: (() => void) | null;
  onfocus: (() => void) | null; onblur: (() => void) | null;
  ondragstart: ((e: unknown) => void) | null;
  ondragover: ((e: unknown) => void) | null; ondrop: ((e: unknown) => void) | null;
  parentElement: StubNode | null; disabled: boolean;
  closest(selector: string): StubNode | null;
  querySelector(selector: string): StubNode | null;
  click(): void;
  scrollTop: number; focused: boolean;
  appendChild(n: StubNode): StubNode;
  append(...n: (StubNode | string)[]): void;
  replaceChildren(...n: (StubNode | string)[]): void;
  before(n: StubNode): void; after(n: StubNode): void; remove(): void;
  classList: { toggle(c: string, on: boolean): void; add(c: string): void; remove(c: string): void; contains(c: string): boolean };
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  focus(): void;
  setSelectionRange(a: number, b: number): void;
  attrs: Record<string, string>;
}
function makeNode(tag: string): StubNode {
  const n: StubNode = {
    tag, className: "", textContent: "", title: "", children: [], style: {}, dataset: {},
    value: "", type: "", placeholder: "", spellcheck: false, autocomplete: "",
    selectionStart: 0, draggable: false, onclick: null, oninput: null, onscroll: null, onfocus: null, onblur: null,
    ondragstart: null, ondragover: null, ondrop: null, parentElement: null, disabled: false,
    scrollTop: 0, focused: false, attrs: {},
    appendChild(c) { c.parentElement = n; n.children.push(c); return c; },
    append(...c) { for (const child of c) { const node = typeof child === "string" ? makeNode("text") : child;
      if (typeof child === "string") node.textContent = child; n.appendChild(node); } },
    replaceChildren(...c) { n.children = []; n.append(...c); },
    setAttribute(k, v) { n.attrs[k] = v; },
    getAttribute(k) { return n.attrs[k] ?? null; },
    focus() { n.focused = true; n.onfocus?.(); },
    setSelectionRange(a) { n.selectionStart = a; },
    closest(s) { return s.split(", ").some((q) => q.slice(1).split(".").every((c) => n.className.split(" ").includes(c)))
      ? n : n.parentElement?.closest(s) ?? null; },
    querySelector(s) {
      for (const c of n.children) { if (c.closest(s) === c) return c; const found = c.querySelector(s); if (found) return found; }
      return null;
    },
    click() { if (!n.disabled) n.onclick?.(); },
    before(c) { n.parentElement?.appendChild(c); }, after(c) { n.parentElement?.appendChild(c); },
    remove() { if (n.parentElement) n.parentElement.children = n.parentElement.children.filter((c) => c !== n); },
    classList: {
      toggle(c, on) { const classes = new Set(n.className.split(" ").filter(Boolean));
        if (on) classes.add(c); else classes.delete(c); n.className = [...classes].join(" "); },
      add(c) { this.toggle(c, true); }, remove(c) { this.toggle(c, false); },
      contains(c) { return n.className.split(" ").includes(c); },
    },
  };
  return n;
}
// every row the paint produced, flattened, in visual order — the order a reader tabs through
const rowsOf = (n: StubNode): StubNode[] =>
  n.children.flatMap((c) => [
    ...(c.tag === "button" && c.className.includes("fxrow") ? [c] : []), ...rowsOf(c),
  ]);
const textOf = (n: StubNode): string =>
  n.textContent + n.children.map(textOf).join("");

export async function run(): Promise<void> {
  // ============================ PART A — the two routes ======================================
  // A lane whose base branch has history of its own, so the board's two commit lists are both
  // non-empty and provably disjoint.
  spawnSync("git", ["-C", REPO, "commit", "--allow-empty", "-qm", "explorer: base history A"]);
  spawnSync("git", ["-C", REPO, "commit", "--allow-empty", "-qm", "explorer: base history B"]);
  const ln = (await (await post("/api/lanes", { repo: REPO })).json()) as
    { slot: number; cwd: string; branch: string };
  const contentMarker = "fleet explorer contents cap marker";
  await Bun.write(`${ln.cwd}/explorer-lane.txt`, Array.from({ length: 230 }, (_, i) =>
    `${contentMarker} ${i + 1}\n`).join(""));
  spawnSync("git", ["-C", ln.cwd, "add", "explorer-lane.txt"]);
  for (let i = 0; i < 12; i++) {
    spawnSync("git", ["-C", ln.cwd, "commit", "-qm", "explorer: the lane's own commit"]);
    if (spawnSync("git", ["-C", ln.cwd, "log", "--oneline", "-1"]).stdout.toString()
      .includes("explorer: the lane's own commit")) break;
    await Bun.sleep(300);
  }
  interface BriefC { hash: string; subject: string }
  interface Brief { branch: string | null; laneBase: string | null; laneScoped: boolean;
    commits: BriefC[]; repoCommits: BriefC[]; files: string[] }
  const brief = (await (await get(`/api/slots/${ln.slot}/brief`)).json()) as Brief;
  check("explorer precondition: the board shows TWO non-empty, disjoint commit lists for a lane",
    brief.laneScoped && brief.commits.length > 0 && brief.repoCommits.length > 0
    && !brief.commits.some((c) => brief.repoCommits.some((r) => r.hash === c.hash)),
    JSON.stringify({ own: brief.commits.map((c) => c.hash), repo: brief.repoCommits.map((c) => c.hash) }));
  const own = brief.commits[0]?.hash ?? "";
  const inBase = brief.repoCommits[0]?.hash ?? "";

  const g1 = await get(`/api/slots/${ln.slot}/commit-diff?hash=${own}`);
  const g1b = (await g1.json()) as { hash?: string; diff?: string; files?: string[] };
  check("commit group 1 (this lane's own) opens on the per-slot route — hash, diff and file list",
    g1.status === 200 && g1b.hash === own && !!g1b.diff && (g1b.files ?? []).includes("explorer-lane.txt"),
    `${g1.status} ${JSON.stringify(g1b).slice(0, 160)}`);
  // The rejection the second list would hit if it used the first list's route. It is CORRECT — the
  // route's whole point is that a hash must be one this slot's own list offered — and it is the
  // reason the board sends group 2 somewhere else instead of to a route that would 404 it.
  const g2slot = await get(`/api/slots/${ln.slot}/commit-diff?hash=${inBase}`);
  check("commit group 2 (already in the base branch) is REFUSED by the per-slot route, 404",
    g2slot.status === 404 && /not a commit of this slot/.test(await g2slot.text()), String(g2slot.status));

  const sess = (await (await get("/api/sessions")).json()) as
    { slots: { id: number; cwd: string | null; repo?: string | null; worktree?: { repo: string } | null }[] };
  const slotRow = sess.slots.find((s) => s.id === ln.slot);
  const wtRepo = slotRow?.worktree?.repo ?? "";
  const kr = (await (await get("/api/commits")).json()) as { repos: string[] };
  // repoOfSlot() in src/client.ts sends exactly this string. If knownRepos() ever stopped holding
  // a lane's PARENT repo, the second list's rows would 400 — so the join is asserted, not assumed.
  check("the repo string the board can send for a lane is one /api/commits accepts",
    !!wtRepo && kr.repos.includes(wtRepo), JSON.stringify({ wtRepo, repos: kr.repos }));
  const g2 = await get(`/api/commit-diff?repo=${encodeURIComponent(wtRepo)}&hash=${inBase}`);
  const g2b = (await g2.json()) as { hash?: string; diff?: string; files?: string[] };
  check("commit group 2 opens on the repo-wide route — the lens the board actually sends it to",
    g2.status === 200 && g2b.hash === inBase, `${g2.status} ${JSON.stringify(g2b).slice(0, 160)}`);
  const cmList = (await (await get(`/api/commits?repo=${encodeURIComponent(wtRepo)}`)).json()) as
    { commits: { hash: string }[]; branch: string | null };
  check("every commit in group 2 is in the list that lens renders — no row can select nothing",
    brief.repoCommits.every((c) => cmList.commits.some((x) => x.hash === c.hash)),
    JSON.stringify({ want: brief.repoCommits.map((c) => c.hash), got: cmList.commits.map((c) => c.hash) }));
  // the counter-probe: the LANE's own commit is not in the base branch, so the repo-wide route
  // must refuse it. Without this, "both routes answer 200" could be true of one over-wide route.
  const g1wide = await get(`/api/commit-diff?repo=${encodeURIComponent(wtRepo)}&hash=${own}`);
  check("the repo-wide route refuses a commit that is only on the lane — the two lists stay separate",
    g1wide.status === 404, String(g1wide.status));

  // the tree, and the two states the card has to tell apart from a real listing
  const tr = (await (await get(`/api/tree?slot=${ln.slot}`)).json()) as
    { root?: string; files?: string[]; total?: number; capped?: boolean; error?: string };
  check("the explorer tree lists this lane's tracked files, uncapped, with a total",
    (tr.files ?? []).includes("explorer-lane.txt") && tr.capped === false
    && tr.total === (tr.files ?? []).length, JSON.stringify({ n: tr.files?.length, capped: tr.capped }));
  const cleanBeforeContents = spawnSync("git", ["-C", ln.cwd, "status", "--porcelain"]).stdout.toString();
  const contentsRes = await get(`/api/contents?slot=${ln.slot}&q=${encodeURIComponent(contentMarker)}`);
  const contents = await contentsRes.json() as { matches?: { path: string; line: number; text: string }[];
    capped?: boolean; timedOut?: boolean; limit?: number; error?: string };
  check("Contents: git grep returns path + line and the global hit cap is explicit",
    contentsRes.status === 200 && contents.matches?.length === 200 && contents.limit === 200
    && contents.capped === true && contents.timedOut === false
    && contents.matches[0]?.path === "explorer-lane.txt" && contents.matches[0]?.line === 1,
    `${contentsRes.status} ${JSON.stringify({ n: contents.matches?.length, capped: contents.capped,
      first: contents.matches?.[0], error: contents.error })}`);
  const cleanAfterContents = spawnSync("git", ["-C", ln.cwd, "status", "--porcelain"]).stdout.toString();
  check("Contents is read-only: the capped search leaves the slot worktree byte-for-byte clean in git",
    cleanBeforeContents === "" && cleanAfterContents === cleanBeforeContents,
    JSON.stringify({ before: cleanBeforeContents, after: cleanAfterContents }));
  const unauthContents = await fetch(`${BASE}/api/contents?slot=${ln.slot}&q=marker`);
  check("Contents is owner-authenticated: the same read without the owner token is refused",
    unauthContents.status === 401 && /unauthorized/.test(await unauthContents.text()), String(unauthContents.status));
  const badContents = await get(`/api/contents?slot=${ln.slot}&q=${encodeURIComponent("bad\nquery")}`);
  check("Contents rejects invalid input by name: the error names q",
    badContents.status === 400 && /\bq\b/.test(await badContents.text()), String(badContents.status));
  const foreignContents = await get("/api/contents?slot=99999&q=marker");
  check("Contents rejects a foreign slot by name: the error names slot 99999",
    foreignContents.status === 400 && /slot 99999/.test(await foreignContents.text()), String(foreignContents.status));
  const createdPath = "x3 nested/empty 'file.txt";
  const createRes = await post("/api/file/create", { slot: ln.slot, path: createdPath });
  const created = await createRes.json() as { ok?: boolean; ran?: string; afterwards?: string; sessionActive?: boolean };
  const createdStatus = spawnSync("git", ["-C", ln.cwd, "status", "--porcelain", "--", createdPath]).stdout.toString();
  check("Explorer create: empty file with intermediate directories, without git add, and an activity hint",
    createRes.status === 200 && created.ok === true && created.ran === `git '-C' '${realpathSync(ln.cwd)}' 'rev-parse' '--is-inside-work-tree'`
    && created.afterwards === `empty file at ${createdPath}; not added to git`
    && typeof created.sessionActive === "boolean" && readFileSync(`${ln.cwd}/${createdPath}`).length === 0
    && createdStatus.startsWith("?? "), `${createRes.status} ${JSON.stringify(created)} ${createdStatus}`);
  writeFileSync(`${ln.cwd}/${createdPath}`, "keep existing bytes");
  const existsRes = await post("/api/file/create", { slot: ln.slot, path: createdPath });
  check("Explorer create refuses an existing path, preserving its bytes",
    existsRes.status === 409 && readFileSync(`${ln.cwd}/${createdPath}`, "utf8") === "keep existing bytes",
    `${existsRes.status} ${await existsRes.text()}`);
  const untrackedDelete = await post("/api/file/delete", { slot: ln.slot, path: createdPath });
  check("Explorer delete refuses an untracked file with a reason and keeps its bytes",
    untrackedDelete.status === 409 && /untracked.*no recovery/.test(await untrackedDelete.text())
    && readFileSync(`${ln.cwd}/${createdPath}`, "utf8") === "keep existing bytes", String(untrackedDelete.status));
  spawnSync("git", ["-C", ln.cwd, "add", "--", createdPath]);
  spawnSync("git", ["-C", ln.cwd, "commit", "-qm", "explorer: tracked write fixture"]);
  const conflictMove = await post("/api/file/move", { slot: ln.slot, path: createdPath, to: "explorer-lane.txt" });
  check("Explorer move refuses an occupied destination without changing either file",
    conflictMove.status === 409 && readFileSync(`${ln.cwd}/${createdPath}`, "utf8") === "keep existing bytes"
    && readFileSync(`${ln.cwd}/explorer-lane.txt`, "utf8").includes(contentMarker), String(conflictMove.status));
  const movedPath = "moved 'file.txt";
  const moveRes = await post("/api/file/move", { slot: ln.slot, path: createdPath, to: movedPath });
  const moved = await moveRes.json() as typeof created;
  const stagedMove = spawnSync("git", ["-C", ln.cwd, "diff", "--cached", "--name-status"]).stdout.toString();
  check("Explorer move: git mv stages a rename, preserves bytes and names the exact command and aftermath",
    moveRes.status === 200 && moved.ok === true
    && moved.ran === `git '-C' '${realpathSync(ln.cwd)}' '--literal-pathspecs' 'mv' '--' 'x3 nested/empty '\\''file.txt' 'moved '\\''file.txt'`
    && moved.afterwards === `${createdPath} moved to ${movedPath}; rename staged in git`
    && typeof moved.sessionActive === "boolean" && !existsSync(`${ln.cwd}/${createdPath}`)
    && readFileSync(`${ln.cwd}/${movedPath}`, "utf8") === "keep existing bytes" && stagedMove.startsWith("R100\t"),
    `${moveRes.status} ${JSON.stringify(moved)} ${stagedMove}`);
  spawnSync("git", ["-C", ln.cwd, "commit", "-qm", "explorer: moved write fixture"]);
  const deleteRes = await post("/api/file/delete", { slot: ln.slot, path: movedPath });
  const deleted = await deleteRes.json() as typeof created;
  check("Explorer delete: git rm removes only the tracked file and stages its deletion",
    deleteRes.status === 200 && deleted.ok === true
    && deleted.ran === `git '-C' '${realpathSync(ln.cwd)}' '--literal-pathspecs' 'rm' '--' 'moved '\\''file.txt'`
    && deleted.afterwards === `${movedPath} removed from the worktree; deletion staged in git`
    && typeof deleted.sessionActive === "boolean" && !existsSync(`${ln.cwd}/${movedPath}`)
    && spawnSync("git", ["-C", ln.cwd, "diff", "--cached", "--name-status"]).stdout.toString() === `D\t${movedPath}\n`,
    `${deleteRes.status} ${JSON.stringify(deleted)}`);
  spawnSync("git", ["-C", ln.cwd, "commit", "-qm", "explorer: deleted write fixture"]);
  const writeAudit = await (await get("/api/audit?limit=1000")).json() as
    { events: { event: string; slot: number; detail: string }[] };
  for (const detail of [`create · ${createdPath}`, `move · ${createdPath} → ${movedPath}`, `delete · ${movedPath}`]) {
    check(`Explorer writes audit exactly one successful act: ${detail}`,
      writeAudit.events.filter((e) => e.event === "file_write" && e.slot === ln.slot && e.detail === detail).length === 1);
  }

  // A DETACHED HEAD keeps the card: `brief.branch` is the STRING "HEAD" there, not null, so the
  // `if (brief.branch)` gate the card sits behind stays truthy. Measured, because the comment at
  // that gate says a detached HEAD loses the card — and the tree route serves it either way.
  spawnSync("git", ["-C", ln.cwd, "checkout", "-q", "--detach"]);
  const bDet = (await (await get(`/api/slots/${ln.slot}/brief`)).json()) as Brief;
  const trDet = await get(`/api/tree?slot=${ln.slot}`);
  check("a DETACHED-HEAD session keeps a branch string and a readable tree — the card is not lost",
    bDet.branch === "HEAD" && trDet.status === 200,
    JSON.stringify({ branch: bDet.branch, tree: trDet.status }));
  spawnSync("git", ["-C", ln.cwd, "checkout", "-q", ln.branch]);
  await post(`/api/slots/${ln.slot}/kill`, {});

  // ============================ PART B — the interaction =====================================
  // The source under test, resolved through the node_modules symlink back to the tree this
  // instance was staged from (e2e/outcomes.ts:719 resolves it the same way).
  let cliSrc = "";
  try {
    cliSrc = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/src/client.ts`, "utf8");
  } catch { cliSrc = ""; }
  check("explorer precondition: node_modules exposes src/client.ts for the interaction probes",
    cliSrc.length > 1000, `${cliSrc.length} bytes`);
  let htmlSrc = "";
  try { htmlSrc = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/public/index.html`, "utf8"); }
  catch { htmlSrc = ""; }
  const dragListCss = htmlSrc.replace(/\/\*[\s\S]*?\*\//g, "")
    .match(/#shell-files\.fxdragging \.shelllist\s*\{([^}]+)\}/)?.[1] ?? "";
  check("Explorer drag CSS restores tree hit targets while the overlay lets composer drops through",
    /pointer-events:\s*auto\s*;/.test(dragListCss)
    && /#shell-files\.fxdragging\s*\{[^}]*pointer-events:\s*none\s*;/.test(htmlSrc.replace(/\/\*[\s\S]*?\*\//g, "")), dragListCss || "drag CSS unavailable");

  const fxSrc = cliSrc.slice(cliSrc.indexOf("interface PaintOpts"), cliSrc.indexOf("export async function loadTree"))
    .replace(/^export /gm, "");
  // the decoder and the tree are the imports above; what is asserted about client.ts is that it
  // SHIPS those same modules — a copy re-inlined there would leave the suite measuring dead code
  check("explorer precondition: the paint block is extractable, and client.ts takes the decoder and the tree from the modules under test",
    fxSrc.includes("function paintTree") && fxSrc.includes("function fxStatusOf")
    && fxSrc.includes("function fxTreeOf")
    && /import \{[^}]*\bporcelainPath\b[^}]*\} from "\.\/gitpath"/.test(cliSrc)
    && /import \{[^}]*\bmatchTree\b[^}]*\} from "\.\/filetree"/.test(cliSrc),
    JSON.stringify({ explorer: fxSrc.length }));

  // What the cut-out block needs from the rest of client.ts, supplied here so the REAL code runs
  // unchanged. `el` is client.ts's own builder, re-stated against the stand-in above; `matchTree`
  // is the imported module itself, handed in as the free identifier the paint reads it by.
  const PRELUDE = `
    const document = { createElement: (t) => makeNode(t) };
    // src/icons.ts#icon, reduced to a node the stand-in can hold; the tree only appends it
    function icon(name) { const n = makeNode("svg"); n.className = "ico"; n.attrs.name = name; return n; }
    function el(tag, className, text) {
      const e = document.createElement(tag);
      if (className) e.className = className;
      if (text !== undefined) e.textContent = text;
      return e;
    }
  `;
  type Painter = (into: StubNode, root: unknown, o: Record<string, unknown>) => void;
  interface RiskSpec { title: string; body: StubNode[]; buttons: { label: string; disabled?: boolean }[] }
  const risk: { spec: RiskSpec | null; resolve: ((ok: boolean) => void) | null; active: boolean;
    calls: { url: string; body: Record<string, unknown> }[]; response: Record<string, unknown>; ok: boolean;
    keys: ((e: { key: string; stopPropagation: () => void }) => void) | null } = {
    spec: null, resolve: null, active: true, calls: [], response: { ran: "server command", afterwards: "server aftermath", sessionActive: true },
    ok: true, keys: null,
  };
  let realAsk: ((spec: RiskSpec) => Promise<boolean>) | null = null;
  const dialogBody = makeNode("body");
  try {
    const dialogSrc = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/src/dialog.ts`, "utf8");
    realAsk = new Function("document", "HTMLElement", new Bun.Transpiler({ loader: "ts" })
      .transformSync(dialogSrc.replace(/^export /gm, "")) + "\nreturn askRisk;")(
      { body: dialogBody, createElement: makeNode, activeElement: null, addEventListener: () => {}, removeEventListener: () => {} },
      class {}) as (spec: RiskSpec) => Promise<boolean>;
  } catch (e) { check("explorer dialog precondition", false, String(e)); }
  check("explorer dialog precondition: the real askRisk helper evaluates against the DOM stand-in", !!realAsk, "dialog helper unavailable");
  if (!realAsk) return;
  const ask = (spec: RiskSpec) => {
    risk.spec = spec;
    const answer = realAsk(spec);
    risk.resolve = (ok) => {
      const buttons = spec.body[0].closest(".panel")?.querySelector(".riskbtns")?.children;
      buttons?.[ok ? 1 : 0]?.click();
    };
    return answer;
  };
  const writePost = async (url: string, body: Record<string, unknown>) => {
    risk.calls.push({ url, body }); return { ok: risk.ok, status: risk.ok ? 200 : 409, json: async () => risk.response };
  };
  interface Cut {
    gitUnquote: (s: string) => string;
    porcelainPath: (s: string) => string;
    treeOf: (paths: string[]) => unknown;
    matchTree: (paths: string[], q: string) => string[];
    paintTree: Painter;
    fxStatusOf: (lines: string[], untracked: boolean) => Map<string, string>;
    fxTreeOf: (paths: string[]) => unknown;
    fxPathDrop: (raw: string) => { slot: number; path: string } | null;
    fxAppendPath: (text: string, path: string) => string;
    fxMoveDrop: (slot: number, tracked: string[], folder: string, e: unknown) => { slot: number; path: string } | null;
    fxWrite: (slot: number, root: string, kind: string, path: string, to?: string) =>
      Promise<{ ran?: string; afterwards?: string; error?: string } | null>;
  }
  let cut: Cut | null = null;
  let cutErr = "";
  try {
    const ts = new Bun.Transpiler({ loader: "ts" });
    const painted = new Function("makeNode", "matchTree", "treeOf", "porcelainPath", "askRisk", "post", "sessionActive", "window",
      `${PRELUDE}\n${ts.transformSync(fxSrc)}\n` + "return { paintTree, fxStatusOf, fxTreeOf, fxPathDrop, fxAppendPath, fxMoveDrop, fxWrite };")(
      makeNode, matchTree, treeOf, porcelainPath, ask, writePost, () => risk.active,
      { addEventListener: (_: string, fn: typeof risk.keys) => { risk.keys = fn; }, removeEventListener: () => { risk.keys = null; } }) as
      Omit<Cut, "gitUnquote" | "porcelainPath" | "treeOf" | "matchTree">;
    cut = { gitUnquote, porcelainPath, treeOf, matchTree, ...painted };
  } catch (e) { cutErr = e instanceof Error ? e.message : String(e); }
  check("explorer precondition: the extracted block evaluates against the DOM stand-in",
    !!cut, cutErr || "ok");
  if (!cut) return; // every check below would report a client defect it never measured

  const dropped = cut.fxPathDrop(JSON.stringify({ slot: 7, path: "src/client.ts" }));
  check("drop: the private explorer payload becomes only a slot-bound relative path in composer text",
    dropped?.slot === 7 && dropped.path === "src/client.ts"
    && cut.fxAppendPath("please inspect", dropped.path) === "please inspect\nsrc/client.ts",
    JSON.stringify({ dropped, text: dropped ? cut.fxAppendPath("please inspect", dropped.path) : null }));
  check("drop: malformed or desktop-shaped data is refused, never treated as a repo path",
    cut.fxPathDrop(JSON.stringify({ slot: 7, path: "bad\npath" })) === null
    && cut.fxPathDrop(JSON.stringify({ slot: 0, path: "src/client.ts" })) === null
    && cut.fxPathDrop("") === null, "invalid payloads accepted");

  const dropEvent = (slot: number, path: string, types = ["application/x-fleet-explorer-path"]) => ({
    dataTransfer: { types, getData: () => JSON.stringify({ slot, path }), dropEffect: "" },
    preventDefault: () => {}, stopPropagation: () => {},
  });
  check("Move drop accepts only a tracked file from the same slot, with a different destination",
    cut.fxMoveDrop(7, ["src/client.ts"], "e2e", dropEvent(7, "src/client.ts"))?.path === "src/client.ts"
    && cut.fxMoveDrop(7, ["src/client.ts"], "e2e", dropEvent(8, "src/client.ts")) === null
    && cut.fxMoveDrop(7, ["src/client.ts"], "e2e", dropEvent(7, "src/new.ts")) === null
    && cut.fxMoveDrop(7, ["src/client.ts"], "src", dropEvent(7, "src/client.ts")) === null
    && cut.fxMoveDrop(7, ["src/client.ts"], "e2e", dropEvent(7, "src/client.ts", ["Files"])) === null,
    "foreign, untracked, same-path or desktop data accepted");
  // the dialog names each kind in English (card 3e6342e2); the kind stays the internal route word
  const WORD: Record<string, string> = { "New file": "New file", Rename: "Rename", Move: "Move", Delete: "Delete" };
  for (const kind of ["New file", "Rename", "Move", "Delete"]) {
    risk.active = kind !== "Rename";
    const before = risk.calls.length;
    const changing = cut.fxWrite(7, "/repo", kind, "src/old 'name.ts", "e2e/new.ts");
    const body = risk.spec?.body[0];
    const input = body?.querySelector(".fxwriteinput");
    if (input && kind === "Rename") { input.value = "new 'name.ts"; input.oninput?.(); }
    const preview = body?.querySelector(".fxwriterow")?.children[1]?.textContent ?? "";
    const expected = kind === "New file" ? "git '-C' '/repo' 'rev-parse' '--is-inside-work-tree'"
      : `git '-C' '/repo' '--literal-pathspecs' '${kind === "Delete" ? "rm" : "mv"}' '--' 'src/old '\\''name.ts'`
        + (kind === "Delete" ? "" : kind === "Rename" ? " 'src/new '\\''name.ts'" : " 'e2e/new.ts'");
    check(`${kind}: one pending risk question names the exact command and four risk rows before any write`,
      dialogBody.children.length === 1 && risk.calls.length === before && risk.spec?.title.startsWith(WORD[kind]) === true && preview === expected
      && ["Runs", "Where", "Afterwards", "Stays"].every((label) => body?.children.some((r) => r.children[0]?.textContent === label))
      && risk.spec?.buttons.map((b) => b.label).join("|") === `Cancel|${WORD[kind]}`
      && !!body?.querySelector(".ocwarn") === risk.active, JSON.stringify({ preview, expected, body: body && textOf(body) }));
    risk.resolve?.(true);
    const result = await changing;
    const call = risk.calls.at(-1);
    check(`${kind}: confirmation sends exactly one X3a request and returns the server aftermath`,
      risk.calls.length === before + 1 && call?.url === `/api/file/${kind === "New file" ? "create" : kind === "Delete" ? "delete" : "move"}`
      && call.body.slot === 7 && call.body.path === (kind === "New file" ? "e2e/new.ts" : "src/old 'name.ts")
      && (kind === "Rename" ? call.body.to === "src/new 'name.ts" : kind === "Move" ? call.body.to === "e2e/new.ts" : !("to" in call.body))
      && result?.afterwards === "server aftermath" && risk.keys === null && dialogBody.children.length === 0, JSON.stringify({ call, result }));
  }
  const beforeCancel = risk.calls.length;
  const cancelMove = cut.fxWrite(7, "/repo", "Move", "src/client.ts", "e2e/client.ts");
  risk.keys?.({ key: "Escape", stopPropagation: () => {} });
  check("Move dialog: Escape cancels through askRisk and leaves the write boundary untouched",
    await cancelMove === null && risk.calls.length === beforeCancel && risk.keys === null, String(risk.calls.length));
  const invalidWrite = cut.fxWrite(7, "/repo", "New file", "");
  const pathInput = risk.spec?.body[0].querySelector(".fxwriteinput");
  if (pathInput) { pathInput.value = "../outside"; pathInput.oninput?.(); }
  check("New file dialog: blank and escaping paths cannot enable confirmation",
    risk.spec?.buttons[1].disabled === true && pathInput?.getAttribute("aria-invalid") === "true"
    && pathInput.closest(".panel")?.querySelector(".riskbtn.primary")?.disabled === true, "invalid path enabled");
  risk.resolve?.(false); await invalidWrite;
  risk.ok = false; risk.response = { error: "destination already exists" };
  const refusedMove = cut.fxWrite(7, "/repo", "Move", "src/client.ts", "e2e/client.ts");
  risk.resolve?.(true);
  check("Move dialog: a server refusal is returned by name, without inventing a success aftermath",
    (await refusedMove)?.error === "destination already exists", "refusal lost");
  risk.ok = true; risk.response = { ran: "server command", afterwards: "server aftermath", sessionActive: true };

  // --- B1: the path decoder, against the shapes git was MEASURED to emit (2026-08-20) ---
  check("GITPATH: a space makes git quote a porcelain path — and it is decoded back",
    cut.porcelainPath('?? "untracked file.txt"') === "untracked file.txt",
    cut.porcelainPath('?? "untracked file.txt"'));
  check("GITPATH: \\NNN is an octal BYTE — the escapes spell UTF-8 and decode as one character",
    cut.porcelainPath(' M "umlaut-\\303\\244\\303\\266\\303\\274.txt"') === "umlaut-äöü.txt",
    cut.porcelainPath(' M "umlaut-\\303\\244\\303\\266\\303\\274.txt"'));
  check("GITPATH: a rename resolves to the file that still EXISTS, not to the arrow",
    cut.porcelainPath('R  "old name.txt" -> "new name.txt"') === "new name.txt",
    cut.porcelainPath('R  "old name.txt" -> "new name.txt"'));
  // the counter-probe for the rename rule: the arrow is only read when the STATUS says rename.
  // A file may legitimately be named `a -> b`, and git does not quote it for that.
  check("GITPATH: ` -> ` in a plain modified path is part of the NAME, not a rename arrow",
    cut.porcelainPath(" M a -> b.txt") === "a -> b.txt", cut.porcelainPath(" M a -> b.txt"));
  check("GITPATH: an unquoted path is returned untouched — the common case costs nothing",
    cut.porcelainPath("M  src/client.ts") === "src/client.ts" && cut.gitUnquote("plain.txt") === "plain.txt",
    cut.porcelainPath("M  src/client.ts"));

  // --- B2: the search, as a function of the real file list ---
  const FILES = ["e2e/pins.ts", "e2e/harness.ts", "src/client.ts", "src/shell.ts",
    "docs/verify-tiering.md", "server.ts", "dir with space/nested file.txt"];
  check("search: a PATH fragment finds the file — the question the explorer could not answer",
    cut.matchTree(FILES, "e2e/pins").length === 1 && cut.matchTree(FILES, "e2e/pins")[0] === "e2e/pins.ts",
    JSON.stringify(cut.matchTree(FILES, "e2e/pins")));
  check("search: terms are ANDed in any order, and case is ignored",
    JSON.stringify(cut.matchTree(FILES, "PINS e2e")) === JSON.stringify(cut.matchTree(FILES, "e2e pins")),
    JSON.stringify(cut.matchTree(FILES, "PINS e2e")));
  check("search: a fragment matching several files returns all of them, shortest path first",
    JSON.stringify(cut.matchTree(FILES, "src/")) === JSON.stringify(["src/shell.ts", "src/client.ts"]),
    JSON.stringify(cut.matchTree(FILES, "src/")));
  check("search: a query nothing matches returns nothing — never a silent fallback to everything",
    cut.matchTree(FILES, "zzzz-no-such-thing").length === 0 && cut.matchTree(FILES, "   ").length === 0,
    JSON.stringify(cut.matchTree(FILES, "zzzz-no-such-thing")));

  // --- B3: the CLICK. A row is built by the real paint and then fired. ---
  const openState = { picked: null as string | null };
  const folders = new Set<string>();
  const paint = (into: StubNode, q: string, capped = false) => cut!.paintTree(into, cut!.treeOf(FILES), {
    open: folders, query: q, all: FILES, capped, shown: FILES.length, total: capped ? 99 : FILES.length,
    onPick: (rel: string) => { openState.picked = rel; },
    picked: () => openState.picked,
  } as unknown as Record<string, unknown>);

  const box = makeNode("div");
  paint(box, "");
  const dirRows = rowsOf(box).filter((r) => r.className.includes("fxdir"));
  check("tree: the top level renders FOLDERS, collapsed, and says so on the row itself",
    dirRows.length === 4 && dirRows.every((r) => r.getAttribute("aria-expanded") === "false")
    && dirRows.every((r) => r.children.some((c) => c.className === "fxtwist shut")),
    JSON.stringify(dirRows.map((r) => textOf(r))));
  // rowsOf() already filters by tag, so it cannot answer this — ask the CONTAINER instead, or the
  // check would pass by construction on a paint that emitted nothing but divs.
  const rowish = box.children.filter((c) => c.className.includes("fxrow"));
  check("tree: rows are <button>s — tabbable and Enter/Space-activatable without a key handler",
    rowish.length > 0 && rowish.every((r) => r.tag === "button"),
    JSON.stringify(rowish.map((r) => r.tag)));

  let dragged = "";
  const actionBox = makeNode("div");
  cut.paintTree(actionBox, cut.treeOf(["src/client.ts"]), {
    open: new Set(["src"]), query: "", all: ["src/client.ts"], capped: false, shown: 1, total: 1,
    onPick: () => { /* not exercised here */ }, picked: () => null,
    onDrag: (rel: string) => { dragged = rel; }, actions: () => makeNode("button"),
    onDrop: (folder: string, e: unknown) => { const source = cut?.fxMoveDrop(7, ["src/client.ts"], folder, e); dragged = source ? folder : ""; },
  } as unknown as Record<string, unknown>);
  const draggable = rowsOf(actionBox).find((r) => r.title === "src/client.ts");
  draggable?.ondragstart?.({});
  check("tree action row: the file remains a real button, gains a sibling action, and drags its full path",
    draggable?.tag === "button" && draggable.draggable === true && dragged === "src/client.ts"
    && actionBox.children.some((c) => c.className === "fxline" && c.children.length === 2),
    JSON.stringify({ tag: draggable?.tag, draggable: draggable?.draggable, dragged,
      lines: actionBox.children.map((c) => [c.className, c.children.length]) }));
  const folderDrop = rowsOf(actionBox).find((r) => r.className.includes("fxdir"));
  folderDrop?.ondrop?.(dropEvent(7, "other.ts"));
  check("tree folder: dropping an untracked path fires no move trigger", dragged === "", dragged);

  // click a folder → it opens, in place, and its children appear
  const e2eRow = dirRows.find((r) => textOf(r).includes("e2e"));
  check("interaction precondition: the e2e folder row was built and carries a click target",
    !!e2eRow?.onclick, JSON.stringify(dirRows.map((r) => textOf(r))));
  e2eRow?.onclick?.();
  check("click: a folder row EXPANDS in place and its files become visible",
    folders.has("e2e") && rowsOf(box).some((r) => textOf(r).includes("pins.ts"))
    && rowsOf(box).some((r) => r.className.includes("fxdir") && r.getAttribute("aria-expanded") === "true"),
    JSON.stringify(rowsOf(box).map((r) => textOf(r))));

  // …and the keyboard is not dropped by the repaint that the fold triggers. Without this, opening a
  // folder with Enter detached the focused row and the next Tab restarted at the top of the page.
  check("click: folding hands focus back to the SAME row — the keyboard stays in the tree",
    rowsOf(box).some((r) => r.className.includes("fxdir") && textOf(r).includes("e2e") && r.focused),
    JSON.stringify(rowsOf(box).filter((r) => r.focused).map((r) => textOf(r))));

  // click a FILE → the pick fires with the full relative path, and the row is marked as open
  const pinsRow = rowsOf(box).find((r) => r.title === "e2e/pins.ts");
  check("interaction precondition: the file row was built and carries its full path as its title",
    !!pinsRow?.onclick, JSON.stringify(rowsOf(box).map((r) => r.title)));
  pinsRow?.onclick?.();
  check("click: a file row opens EXACTLY that path — not its basename, not its folder",
    openState.picked === "e2e/pins.ts", String(openState.picked));
  check("click: the opened file is MARKED in the list, distinctly from the keyboard cursor",
    rowsOf(box).some((r) => r.title === "e2e/pins.ts" && r.className.includes("fxpicked"))
    && !rowsOf(box).some((r) => r.title !== "e2e/pins.ts" && r.className.includes("fxpicked")),
    JSON.stringify(rowsOf(box).filter((r) => r.className.includes("fxpicked")).map((r) => r.title)));

  // --- B4: THE BOARD REPAINT. The 3s repaint builds a NEW card; what the reader did must survive.
  // This is the check the whole per-cwd keying exists for: paint into a FRESH container, exactly
  // as renderBoard does, and assert the state is still theirs.
  const fresh = makeNode("div");
  paint(fresh, "");
  check("refresh: a repaint into a fresh container does NOT fold the open folder shut",
    rowsOf(fresh).some((r) => r.title === "e2e/pins.ts")
    && rowsOf(fresh).some((r) => r.className.includes("fxdir") && r.getAttribute("aria-expanded") === "true"),
    JSON.stringify(rowsOf(fresh).map((r) => textOf(r))));
  check("refresh: a repaint keeps the opened file marked — the selection is not swapped or lost",
    rowsOf(fresh).some((r) => r.title === "e2e/pins.ts" && r.className.includes("fxpicked")),
    JSON.stringify(rowsOf(fresh).filter((r) => r.className.includes("fxpicked")).map((r) => r.title)));

  // ...and the same for a search in progress: the query is module state, so the repaint that
  // lands mid-typing re-renders the FILTERED list rather than dropping back to the whole tree.
  const typed = makeNode("div");
  paint(typed, "pins");
  const hits = rowsOf(typed);
  check("search: typing filters the list to the matches, as a flat path list",
    hits.length === 1 && hits[0].title === "e2e/pins.ts" && hits[0].className.includes("fxhit"),
    JSON.stringify(hits.map((r) => r.title)));
  const typedAgain = makeNode("div");
  paint(typedAgain, "pins");
  check("refresh: a repaint DURING a search re-renders the same filtered list, not the whole tree",
    rowsOf(typedAgain).length === 1 && rowsOf(typedAgain)[0].title === "e2e/pins.ts",
    JSON.stringify(rowsOf(typedAgain).map((r) => r.title)));
  check("search: a hit row still opens exactly its own path",
    (() => { openState.picked = null; rowsOf(typedAgain)[0]?.onclick?.(); return openState.picked; })()
      === "e2e/pins.ts", String(openState.picked));

  // --- B5: the two empty answers, which are different facts ---
  const noneUncapped = makeNode("div");
  paint(noneUncapped, "zzzz-no-such-thing", false);
  check("empty: with the WHOLE tree delivered, no match says plainly that nothing matches",
    rowsOf(noneUncapped).length === 0 && /nothing matches/.test(textOf(noneUncapped))
    && !/may exist outside/.test(textOf(noneUncapped)), textOf(noneUncapped));
  const noneCapped = makeNode("div");
  paint(noneCapped, "zzzz-no-such-thing", true);
  check("empty: with a CAPPED tree, no match says the server sent only part — TREE_CAP is not hidden",
    rowsOf(noneCapped).length === 0 && /may exist outside/.test(textOf(noneCapped))
    && /99/.test(textOf(noneCapped)), textOf(noneCapped));
  const someCapped = makeNode("div");
  paint(someCapped, "pins", true);
  check("empty: with a CAPPED tree, even a HIT says what the search could not reach",
    rowsOf(someCapped).length === 1 && /searched only the first/.test(textOf(someCapped)),
    textOf(someCapped));

  // --- B6: two repos do not share one reader's state (the open-folder set is per cwd) ---
  const otherFolders = new Set<string>();
  const other = makeNode("div");
  cut.paintTree(other, cut.treeOf(["src/other.ts", "e2e/other.ts"]), {
    open: otherFolders, query: "", all: ["src/other.ts", "e2e/other.ts"],
    capped: false, shown: 2, total: 2,
    onPick: () => { /* not exercised here */ }, picked: () => null,
  } as unknown as Record<string, unknown>);
  check("panes: a SECOND repo's tree starts collapsed — one pane's open folders are not the other's",
    rowsOf(other).every((r) => r.getAttribute("aria-expanded") !== "true") && folders.has("e2e"),
    JSON.stringify({ other: rowsOf(other).map((r) => textOf(r)), first: [...folders] }));

  // --- B7: the GIT STATE in the tree (X1). The lines are shaped exactly as the brief delivers
  // them — `git status --porcelain`, whose untracked NEW folder is one line ending in `/`.
  const LINES = [" M src/client.ts", "?? src/new-notes.md", "?? scratch/", "M  e2e/pins.ts"];
  const stOn = cut.fxStatusOf(LINES, true);
  const stOff = cut.fxStatusOf(LINES, false);
  check("git state: every status line becomes path → XY, the untracked folder kept as ONE `dir/` entry",
    stOn.size === 4 && stOn.get("src/client.ts") === " M" && stOn.get("src/new-notes.md") === "??"
    && stOn.get("scratch/") === "??" && stOn.get("e2e/pins.ts") === "M ",
    JSON.stringify([...stOn]));
  check("git state: with Untracked OFF the ?? lines are gone — and only they",
    stOff.size === 2 && !stOff.has("src/new-notes.md") && !stOff.has("scratch/") && stOff.has("src/client.ts"),
    JSON.stringify([...stOff]));
  const GFILES = [...FILES, "src/new-notes.md", "scratch/"];
  const gFolders = new Set<string>(["src"]);
  const gPaint = (into: StubNode, extra: Record<string, unknown> = {}) => cut!.paintTree(into, cut!.fxTreeOf(GFILES), {
    open: gFolders, query: "", all: GFILES, capped: false, shown: FILES.length, total: FILES.length,
    status: stOn, onPick: () => { /* not exercised here */ }, picked: () => null, ...extra,
  } as unknown as Record<string, unknown>);
  const gBox = makeNode("div");
  gPaint(gBox);
  const badge = (r: StubNode | undefined) => r?.children.find((c) => c.className.startsWith("fxst"));
  const newRow = rowsOf(gBox).find((r) => r.title.startsWith("src/new-notes.md"));
  const modRow = rowsOf(gBox).find((r) => r.title.startsWith("src/client.ts"));
  const plainRow = rowsOf(gBox).find((r) => r.title === "src/shell.ts");
  check("tree: an UNTRACKED file is shown by default, dimmed, and marked `?`",
    !!newRow && newRow.className.includes("fxuntr") && badge(newRow)?.textContent === "?"
    && badge(newRow)?.className.includes("fxnew") === true,
    JSON.stringify({ cls: newRow?.className, badge: badge(newRow)?.textContent }));
  check("tree: a modified file carries `M` and is NOT dimmed; an unchanged one carries nothing",
    !!modRow && !modRow.className.includes("fxuntr") && badge(modRow)?.textContent === "M"
    && badge(modRow)?.className.includes("fxmod") === true && !!plainRow && !badge(plainRow),
    JSON.stringify({ mod: [modRow?.className, badge(modRow)?.textContent], plain: plainRow?.children.map((c) => c.className) }));
  const gDirs = rowsOf(gBox).filter((r) => r.className.includes("fxdir"));
  const dotted = (name: string) => gDirs.find((r) => textOf(r).includes(name))?.children.some((c) => c.className === "fxdot");
  check("tree: a folder holding a change carries the dot, a clean folder does not",
    dotted("src") === true && dotted("e2e") === true && dotted("docs") === false,
    JSON.stringify(gDirs.map((r) => [textOf(r), r.children.map((c) => c.className)])));
  const scratch = rowsOf(gBox).filter((r) => r.title.startsWith("scratch/"));
  check("tree: an untracked NEW folder is ONE row `scratch/`, not a folder that opens onto nothing",
    scratch.length === 1 && scratch[0].className.includes("fxfile") && !scratch[0].className.includes("fxdir")
    && textOf(scratch[0]).startsWith("scratch/") && !gDirs.some((r) => textOf(r).startsWith("scratch")),
    JSON.stringify(scratch.map((r) => [r.className, textOf(r)])));
  const offBox = makeNode("div");
  cut.paintTree(offBox, cut.fxTreeOf(FILES), {
    open: gFolders, query: "", all: FILES, capped: false, shown: FILES.length, total: FILES.length,
    status: stOff, onPick: () => { /* not exercised here */ }, picked: () => null,
  } as unknown as Record<string, unknown>);
  check("tree: with Untracked OFF no `?` row is painted anywhere",
    !rowsOf(offBox).some((r) => r.className.includes("fxuntr") || badge(r)?.textContent === "?")
    && rowsOf(offBox).some((r) => badge(r)?.textContent === "M"),
    JSON.stringify(rowsOf(offBox).map((r) => r.title)));

  // the Changed filter: exactly what git status names, flat, each with its mark
  const chBox = makeNode("div");
  gPaint(chBox, { changedOnly: true });
  const chRows = rowsOf(chBox);
  check("Changed: the list is EXACTLY the four status paths, flat, in path order, each marked",
    JSON.stringify(chRows.map((r) => r.title.split(" — ")[0]))
      === JSON.stringify(["e2e/pins.ts", "scratch/", "src/client.ts", "src/new-notes.md"])
    && chRows.every((r) => r.className.includes("fxhit") && !!badge(r)),
    JSON.stringify(chRows.map((r) => r.title)));
  const chQ = makeNode("div");
  // `e2e` matches two TRACKED files, one of them changed — only the changed one may come back
  gPaint(chQ, { changedOnly: true, query: "e2e" });
  check("Changed + search: the query narrows the changed list, never widens it to the tree",
    rowsOf(chQ).length === 1 && rowsOf(chQ)[0].title.startsWith("e2e/pins.ts"),
    JSON.stringify(rowsOf(chQ).map((r) => r.title)));
  const chClean = makeNode("div");
  gPaint(chClean, { changedOnly: true, status: new Map() });
  check("Changed: a clean tree paints NO rows and says it is clean — never a fallback to everything",
    rowsOf(chClean).length === 0 && /nothing changed/.test(textOf(chClean)), textOf(chClean));
  const chCap = makeNode("div");
  gPaint(chCap, { changedOnly: true, statusMore: 7 });
  check("Changed: a status list the server capped says how many lines it did not send",
    /7 more/.test(textOf(chCap)) && /200 status lines/.test(textOf(chCap)), textOf(chCap));

  const root = makeNode("div"), tools = makeNode("div"), list = makeNode("div"), detail = makeNode("div"), foot = makeNode("div");
  const sub = makeNode("div"), close = makeNode("button"); sub.className = "shellsub"; close.className = "shellclose";
  root.append(sub, close, tools, list, detail, foot);
  const shell = { root, tools, list, detail, foot, close: () => {}, isOpen: () => true,
    setCloseGuard: () => {}, setRows: () => {}, select: () => {}, showDetail: () => {} };
  const files = { tracked: ["src/client.ts", "e2e/pins.ts"], status: ["?? note.txt"], reads: 0 };
  const longPath = "attic/arbeit/very-long-parent/another-long-folder/distinct-file.ts";
  const tree = () => ({ root: "/repo", files: files.tracked, total: files.tracked.length, capped: false });
  const maps = { fxTree: new Map([["/repo", tree()]]), fxGit: new Map(), fxUntracked: new Map(),
    fxChanged: new Map(), fxContents: new Map(), fxContentQuery: new Map(), fxQuery: new Map(), fxTreeAt: new Map() };
  const deps = { ...maps, ...cut, openShell: () => shell, askRisk: ask, sessionActive: () => risk.active,
    loadTree: async () => { files.reads++; maps.fxTree.set("/repo", tree()); },
    loadGit: async () => { maps.fxGit.set("/repo", { lines: files.status, total: files.status.length, branch: "test" }); },
    post: async (url: string, body: Record<string, unknown>) => {
      const res = await writePost(url, body);
      if (url.endsWith("/move")) files.tracked = files.tracked.map((p) => p === body.path ? String(body.to) : p);
      else if (url.endsWith("/delete")) files.tracked = files.tracked.filter((p) => p !== body.path);
      else files.status.push(`?? ${body.path}`);
      return res;
    },
    api: async () => ({ ok: true, json: async () => ({ matches: [{ path: longPath, line: 9, text: "needle" }], capped: false, timedOut: false, limit: 200 }) }),
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    folderCount, folderLimits,
  };
  const actionSrc = cliSrc.slice(cliSrc.indexOf("function fxActions("), cliSrc.indexOf("// The card's search box"));
  const viewSrc = cliSrc.slice(cliSrc.indexOf("export function fxView("), cliSrc.indexOf("// The search box, built"));
  const explorerSrc = cliSrc.slice(cliSrc.indexOf("export function openExplorer("), cliSrc.indexOf("// DIE STEINE DES STARTS"));
  let openExplorer: ((slot: number, cwd: string) => void) | null = null;
  try {
    const ts = new Bun.Transpiler({ loader: "ts" });
    openExplorer = new Function("makeNode", "deps", `${PRELUDE}
      const { fxTree, fxGit, fxUntracked, fxChanged, fxContents, fxContentQuery, fxQuery, fxTreeAt,
        openShell, askRisk, sessionActive, loadTree, loadGit, post, api, window, matchTree, treeOf, porcelainPath,
        folderCount, folderLimits } = deps;
      let fxShell = null, fxMenu = null;
      function closeFxMenu() { fxMenu?.panel.remove(); fxMenu = null; }
      const fxOpenSet = () => new Set(["src", "e2e"]);
      const baseName = (p) => p.split("/").pop(), fmtSince = () => "now", isMobile = () => false;
      const requestAnimationFrame = (fn) => fn(), setInterval = () => undefined;
      const mentionExplorerPath = () => {}, copyText = () => {}, openReview = () => {}, showFileView = () => {};
      ${ts.transformSync([fxSrc, actionSrc, viewSrc, explorerSrc].join("\n").replace(/^export /gm, ""))}
      return openExplorer;`)(makeNode, deps) as (slot: number, cwd: string) => void;
    openExplorer?.(7, "/repo");
  } catch (e) { check("explorer window interaction precondition", false, String(e)); }
  check("explorer window interaction precondition: real openExplorer renders its tree and New file button",
    !!openExplorer && rowsOf(list).some((r) => r.title === "src/client.ts") && tools.children.some((b) => b.textContent === "New file"), textOf(root));
  if (!openExplorer) return;
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  await settle();
  const gesture = { preventDefault: () => {}, stopPropagation: () => {} };
  const click = (b: StubNode | undefined | null) => (b?.onclick as ((e: unknown) => void) | null)?.(gesture);
  const fileMenu = (path: string) => {
    const line = list.children.find((n) => n.children[0]?.title.split(" — ")[0] === path);
    click(line?.children[1]?.children[0]); return line?.querySelector(".fxmenu");
  };
  const untrackedMenu = fileMenu("note.txt");
  check("Explorer menu offers no Delete, Move or Rename for an untracked file",
    !!untrackedMenu && !untrackedMenu.children.some((b) => ["Delete", "Move", "Rename"].includes(b.textContent)), untrackedMenu ? textOf(untrackedMenu) : "missing");
  const menu = fileMenu("src/client.ts");
  check("Explorer tracked-file menu offers Rename, Move and Delete",
    ["Rename", "Move", "Delete"].every((label) => menu?.children.some((b) => b.textContent === label)), menu ? textOf(menu) : "missing");
  const readsBefore = files.reads, callsBefore = risk.calls.length;
  rowsOf(list).find((r) => r.title.startsWith("e2e/ —"))?.ondrop?.(dropEvent(7, "src/client.ts"));
  check("Explorer folder drop opens Move without writing or refreshing before confirmation",
    risk.spec?.title === "Move — src/client.ts" && files.reads === readsBefore && risk.calls.length === callsBefore, risk.spec?.title ?? "missing");
  risk.resolve?.(false); await settle();
  check("Explorer cancelled drop preserves its source row and read/write counts",
    rowsOf(list).some((r) => r.title === "src/client.ts") && files.reads === readsBefore && risk.calls.length === callsBefore, String(files.reads));
  rowsOf(list).find((r) => r.title.startsWith("e2e/ —"))?.ondrop?.(dropEvent(7, "src/client.ts"));
  risk.resolve?.(true); await settle();
  check("Explorer confirmed drop re-reads the tree, paints the moved row and displays server Afterwards",
    files.reads === readsBefore + 1 && rowsOf(list).some((r) => r.title === "e2e/client.ts")
    && !rowsOf(list).some((r) => r.title === "src/client.ts") && textOf(root).includes("Afterwards: server aftermath"), textOf(root));
  click(tools.children.find((b) => b.textContent === "New file"));
  const newInput = risk.spec?.body[0].querySelector(".fxwriteinput");
  if (newInput) { newInput.value = "fresh.txt"; newInput.oninput?.(); }
  risk.resolve?.(true); await settle();
  check("Explorer New file button re-reads and shows the new file as untracked",
    files.reads === readsBefore + 2 && rowsOf(list).some((r) => r.title.startsWith("fresh.txt —") && r.className.includes("fxuntr"))
    && risk.calls.at(-1)?.url === "/api/file/create", textOf(list));
  const moveMenu = fileMenu("e2e/client.ts");
  click(moveMenu?.children.find((b) => b.textContent === "Move"));
  check("Explorer Move button opens the same risk dialog as a folder drop",
    risk.spec?.title === "Move — e2e/client.ts" && files.reads === readsBefore + 2, risk.spec?.title ?? "missing");
  risk.resolve?.(false); await settle();
  const renameMenu = fileMenu("e2e/client.ts");
  click(renameMenu?.children.find((b) => b.textContent === "Rename"));
  const renameInput = risk.spec?.body[0].querySelector(".fxwriteinput");
  if (renameInput) { renameInput.value = "renamed.ts"; renameInput.oninput?.(); }
  risk.resolve?.(true); await settle();
  check("Explorer Rename button keeps the directory and re-reads the renamed row",
    files.reads === readsBefore + 3 && risk.calls.at(-1)?.body.to === "e2e/renamed.ts"
    && rowsOf(list).some((r) => r.title === "e2e/renamed.ts") && !rowsOf(list).some((r) => r.title === "e2e/client.ts"), textOf(list));
  const deleteMenu = fileMenu("e2e/renamed.ts");
  click(deleteMenu?.children.find((b) => b.textContent === "Delete"));
  check("Explorer Delete button waits for confirmation with its tracked source still visible",
    risk.spec?.title === "Delete — e2e/renamed.ts" && files.reads === readsBefore + 3
    && rowsOf(list).some((r) => r.title === "e2e/renamed.ts"), textOf(list));
  risk.resolve?.(true); await settle();
  check("Explorer Delete confirmation re-reads and removes the tracked source row",
    files.reads === readsBefore + 4 && risk.calls.at(-1)?.url === "/api/file/delete"
    && !rowsOf(list).some((r) => r.title === "e2e/renamed.ts"), textOf(list));
  click(tools.children.flatMap((n) => [n, ...n.children]).find((b) => b.textContent === "Contents"));
  const search = tools.children.find((n) => n.tag === "input");
  if (search) { search.value = "needle"; search.oninput?.(); }
  await Bun.sleep(220);
  const hit = rowsOf(list).find((r) => r.className.includes("fxcontent"));
  check("Contents hit starts with its distinct filename and retains the complete path and line in its title",
    hit?.children[0]?.textContent === "distinct-file.ts" && textOf(hit.children[0]).endsWith("another-long-folder/")
    && hit.title === `${longPath}:9`, hit ? textOf(hit) : "missing");
}
