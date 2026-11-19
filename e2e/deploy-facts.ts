import type { DeployGap as Gap } from "../src/protocol";
// The two deploy facts on the OWNER's poll: is the running server the committed code, and is the
// built bundle the committed client. Both existed before this family — but only on /api/steward/*,
// so the one principal who can act on them could not see them.
//
// Everything here is driven through FLEET_REPO_DIR, which is what deployGap() and bundleStale()
// both read. A fixture repo therefore lets the facts be MADE true rather than waited for: the
// checks below commit into it and re-time its files, instead of asserting whatever the real
// checkout happens to look like while the suite runs.
//
// The facts are cached on the git tick (see refreshDeployFacts), so every assertion polls for the
// value it expects rather than reading once and hoping the tick already fired. The tick is 10 s in
// production; this module runs its servers at DEPLOY_FACTS_TICK_MS (FLEET_GIT_TICK_MS, a test knob
// with the default pinned in e2e/pins.ts), because every settle below otherwise out-waits most of a
// 10 s tick — ~70 s of this family on trail isolated-20260913T155454Z-52907. Polling for the value
// makes the check the same at any cadence; only the waiting shrinks.
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { BASE, check, get, paneEnv, post, restartSrv, ROOT } from "./harness";

const TMP = process.env.TMPDIR ?? "/tmp";
const DEPLOY_FACTS_TICK_MS = "2000";
const FIX = `${TMP}/fleet-e2e-deploy-${process.pid}`;

interface Bundle {
  appJsMtime: number | null; shareJsMtime: number | null; helperJsMtime: number | null;
  hubJsMtime: number | null; k15JsMtime: number | null; seiteJsMtime: number | null;
  srcNewestMtime: number | null; stale: boolean | null;
}
interface Facts { deployGap?: Gap | null; bundleStale?: Bundle | null; deployFactsAt?: number | null }
interface DeployWatchRow { id: string; kind: "deploy"; deployId: string; armed: boolean }
interface DeployEventRow {
  id: string; watchId: string; kind: "deploy-terminal"; subjectDeployId: string;
  payload: { ok: boolean | null; stage: string; hitTarget: boolean | null; bundleStale: boolean | null };
  status: string;
}

const facts = async (): Promise<Facts> => (await (await get("/api/sessions")).json()) as Facts;
const selfDeployWatch = (token: string, deployId: string): Promise<Response> =>
  fetch(`${BASE}/api/self/watch`, {
    method: "POST", headers: { "content-type": "application/json", "x-fleet-self-token": token },
    body: JSON.stringify({ kind: "deploy", deployId, idleSec: 0 }),
  });
const deployEvents = async (): Promise<DeployEventRow[]> =>
  (((await (await get("/api/events")).json()) as { events: unknown[] }).events as DeployEventRow[])
    .filter((e) => e.kind === "deploy-terminal");

// the tick is 10 s wide, so "not yet" and "wrong" are different answers. Poll for the expected
// shape and report the LAST reading on failure — a bare false would say nothing about which.
async function settle(want: (f: Facts) => boolean, ms = 14_000): Promise<Facts> {
  const until = Date.now() + ms;
  let last: Facts = {};
  for (;;) {
    last = await facts().catch(() => ({}) as Facts);
    if (want(last) || Date.now() > until) return last;
    await Bun.sleep(150);
  }
}

const git = (...args: string[]): void => {
  spawnSync("git", ["-C", FIX, ...args], { encoding: "utf8" });
};
const commit = (file: string, body: string): void => {
  writeFileSync(`${FIX}/${file}`, body);
  git("add", "-A");
  git("-c", "user.email=e2e@local", "-c", "user.name=e2e", "commit", "-m", `touch ${file}`);
};

export async function run(): Promise<void> {
  // planted in THIS process's env so every restartSrv below carries it (harness whitelist), and
  // restored before the module's last restart, so no later module inherits the fast tick
  const priorGitTick = process.env.FLEET_GIT_TICK_MS;
  process.env.FLEET_GIT_TICK_MS = DEPLOY_FACTS_TICK_MS;
  rmSync(FIX, { recursive: true, force: true });
  mkdirSync(`${FIX}/public`, { recursive: true });
  mkdirSync(`${FIX}/src`, { recursive: true });
  mkdirSync(`${FIX}/e2e`, { recursive: true });
  writeFileSync(`${FIX}/public/app.js`, "// bundle");
  writeFileSync(`${FIX}/public/share.js`, "// bundle");
  writeFileSync(`${FIX}/public/helper.js`, "// bundle");
  writeFileSync(`${FIX}/public/hub.js`, "// bundle");
  writeFileSync(`${FIX}/public/k15.js`, "// bundle");
  writeFileSync(`${FIX}/public/seite.js`, "// bundle");
  // The fixture carries a real IMPORT GRAPH, not just file names, because that is what the roles
  // are read off since 2026-09-07 (server/deploy-classify.ts). package.json#scripts.build names the
  // bundle entries — the same derivation the real repo uses, so a check here fails for the reason
  // the production classifier would fail. src/helper.ts and task-land-waves.ts do not exist yet;
  // they are committed further down, and the graph picks them up when they do.
  writeFileSync(`${FIX}/package.json`, JSON.stringify({
    scripts: { build: "bun build src/client.ts --outfile public/app.js && bun build src/helper.ts --outfile public/helper.js" },
  }));
  // The fixture's own import lines are ASSEMBLED from these, never spelled out below: e2e-stage.sh
  // scans every staged file for a relative specifier and refuses, fatally, to boot an instance
  // where one resolves to nothing. These specifiers are about ANOTHER repo, so they must not look
  // like this file's — and the scanner would be right to say so if they did.
  const WAVES_SPEC = "../task-land-waves";
  const MERGE_SPEC = "./merge-prompt";
  const sideEffect = (spec: string): string => `import ${JSON.stringify(spec)};`;
  writeFileSync(`${FIX}/src/client.ts`, `${sideEffect(WAVES_SPEC)}\n// source`);
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  commit("server.ts", "// v1");

  // ===== §1 the facts reach the owner's own poll at all — the whole point of this family =====
  await restartSrv({ FLEET_REPO_DIR: FIX });
  {
    const f = await settle((x) => x.deployGap != null);
    check("§1 /api/sessions carries deployGap — not steward-only any more",
      f.deployGap != null, JSON.stringify(f.deployGap));
    check("§1 /api/sessions carries bundleStale — its twin, same reason",
      f.bundleStale != null, JSON.stringify(f.bundleStale));
    check("§1 a server booted from HEAD reports no gap, and says so as false, not as null",
      f.deployGap?.behindCount === 0 && f.deployGap.codeBehind === false, JSON.stringify(f.deployGap));
    // WHEN the pair was measured, which is what tells a frozen cache from a fresh one. Two of
    // refreshDeployFacts' failure paths keep serving the previous reading in silence, so a pair
    // without this number cannot be judged at all (docs/messungen/2026-09-20-bundlestale-refresh-messfrage.md).
    check("§1 the pair carries WHEN it was measured — a number, and one that is not in the future",
      typeof f.deployFactsAt === "number" && f.deployFactsAt > 0 && f.deployFactsAt <= Date.now(),
      JSON.stringify({ at: f.deployFactsAt ?? null, now: Date.now() }));
    // …and it dates the READING, not the boot: stamped once at startup it would never move, which
    // is precisely the state this number exists to make visible.
    const firstAt = f.deployFactsAt ?? 0;
    const moved = await settle((x) => typeof x.deployFactsAt === "number" && x.deployFactsAt > firstAt, 30_000);
    check("§1 the measured-at ADVANCES with the tick — it dates the reading, never the boot",
      typeof moved.deployFactsAt === "number" && moved.deployFactsAt > firstAt,
      JSON.stringify({ first: firstAt, later: moved.deployFactsAt ?? null }));
  }

  // ===== §2 a commit the server has not booted =====
  // DOC-ONLY FIRST, on purpose: once a server-code commit is in the range it stays in it, so the
  // "a doc commit is not a deploy" claim can only be made while the range holds nothing else.
  commit("notes.md", "# just docs");
  const firstLand = spawnSync("git", ["-C", FIX, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  git("notes", "--ref=fleet/land", "add", "-m", JSON.stringify({ branch: "fleet/first", actor: { task: "aabbccdd" }, at: 1000 }), firstLand);
  {
    const f = await settle((x) => x.deployGap?.behindCount === 1);
    check("§2 a commit after boot is counted",
      f.deployGap?.behindCount === 1, JSON.stringify(f.deployGap));
    check("§2 a docs-only commit is NOT a deploy — restarting srv would change nothing",
      f.deployGap?.codeBehind === false, JSON.stringify(f.deployGap));
  }
  // the import is what makes merge-prompt.ts server code in §2b below; it resolves to nothing yet
  commit("server.ts", `${sideEffect(MERGE_SPEC)}\n// v2`);
  const secondLand = spawnSync("git", ["-C", FIX, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  git("notes", "--ref=fleet/land", "add", "-m", JSON.stringify({ branch: "fleet/second", actor: { task: "eeff0011" }, at: 2000, token: "SYNTHETIC_LAND_SECRET" }), secondLand);
  {
    const f = await settle((x) => x.deployGap?.codeBehind === true);
    check("§2 a server-code commit IS a deploy — this is the line the owner never saw",
      f.deployGap?.codeBehind === true && f.deployGap.behindCount === 2, JSON.stringify(f.deployGap));
    const landed = await settle((x) => x.deployGap?.lands?.length === 2);
    check("§2 deploy gap projects exactly the two fleet/land notes in newest-first order", JSON.stringify(landed.deployGap?.lands) === JSON.stringify([
      { sha: secondLand, branch: "fleet/second", task: "eeff0011", at: 2000, reasons: [] },
      { sha: firstLand, branch: "fleet/first", task: "aabbccdd", at: 1000, reasons: [] },
    ]) && landed.deployGap?.truncated === false, JSON.stringify(landed.deployGap));
    check("§2 deploy gap projection excludes unrelated raw note keys", !JSON.stringify(landed.deployGap).includes("SYNTHETIC_LAND_SECRET"));
    check("§2 the boot commit is still named, so the gap is attributable and not just a count",
      /^[0-9a-f]{40}$/.test(f.deployGap?.bootHead ?? ""), JSON.stringify(f.deployGap?.bootHead));
  }

  {
    git("notes", "--ref=fleet/land", "add", "-f", "-m", "malformed fixture note", firstLand);
    const malformed = await settle((x) => x.deployGap?.lands?.some((l) => l.sha === firstLand && l.branch === null) === true);
    const row = malformed.deployGap?.lands?.find((l) => l.sha === firstLand);
    check("§2 malformed land note stays a named SHA with null fields and reasons", row?.branch === null && row.task === null && row.at === null
      && row.reasons.length === 3, JSON.stringify(row));
    for (let i = 0; i < 21; i++) {
      git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", `land fixture ${i}`);
      git("notes", "--ref=fleet/land", "add", "-m", JSON.stringify({ branch: "fleet/capped", task: "11223344", at: 3000 + i }), "HEAD");
    }
    const capped = await settle((x) => x.deployGap?.truncated === true);
    check("§2 land list has a hard twenty-row cap and explicit truncation", capped.deployGap?.lands?.length === 20 && capped.deployGap.truncated === true,
      JSON.stringify({ count: capped.deployGap?.lands?.length, truncated: capped.deployGap?.truncated }));
  }

  // ===== §2b the suites' own code is not the server's =====
  // On a FRESH boot, because the §2 range now holds server.ts and can never read false again — a
  // claim about what does NOT count can only be made in a range that holds nothing else. What this
  // pins was measured live 2026-08-04: codeBehind:true over a range of HANDOFF.md +
  // e2e/verify-queue.ts, i.e. the deploy line warning about the suite files edited to check it.
  await restartSrv({ FLEET_REPO_DIR: FIX });
  {
    writeFileSync(`${FIX}/e2e/harness.ts`, "// checks");
    commit("fleet-e2e.ts", "// runner");
    const f = await settle((x) => x.deployGap?.behindCount === 1);
    check("§2b an e2e-only commit is NOT a deploy — the wrappers load the harness, srv never does",
      f.deployGap?.behindCount === 1 && f.deployGap.codeBehind === false, JSON.stringify(f.deployGap));
    // THE COUNTER-PROOF, and the near miss it guards: merge-prompt.ts is a top-level module sitting
    // right next to the runners, and server.ts imports it (planted in §2 above). Any rule of the
    // shape "a top-level .ts is harness" would pass the check above and silence a real gap here.
    commit("merge-prompt.ts", "// v2");
    const g = await settle((x) => x.deployGap?.codeBehind === true);
    check("§2b a top-level module the server imports is still a deploy, harness neighbours or not",
      g.deployGap?.codeBehind === true && g.deployGap.behindCount === 2, JSON.stringify(g.deployGap));
    // and it is a deploy because the graph PROVED it, not because nothing could be said about it:
    // an unknown path would set the same codeBehind, so the counter-proof is only worth something
    // while the unknown list is empty.
    check("§2b ...and it is PROVEN server code, not merely unclassifiable — the unknown list is empty",
      Array.isArray(g.deployGap?.codeBehindUnknown) && g.deployGap.codeBehindUnknown.length === 0,
      JSON.stringify(g.deployGap?.codeBehindUnknown));
  }

  // ===== §2c the roles are DERIVED from the import graph, and what cannot be derived says so =====
  // The maintenance form this replaced (two hand-kept allowlists) went unmaintained four times in
  // five weeks: src/helper.ts and src/backoff.ts until 2026-09-01, then task-land-waves.ts, then
  // fleet-e2e-harness.ts — every one a land whose whole diff was one file, reading codeBehind:true
  // for work that never touched the process. Fresh boot, then ONE cumulative range: the three
  // derivable paths must all leave it false, and only the underivable one may flip it.
  await restartSrv({ FLEET_REPO_DIR: FIX });
  {
    // (1) the file the finding was filed about: no line of server.ts mentions it, src/client.ts
    // imports it. Nobody wrote its name down anywhere — the graph is the whole reason it is known.
    commit("task-land-waves.ts", "// waves");
    const a = await settle((x) => x.deployGap?.behindCount === 1);
    check("§2c a module only the client bundle imports is NOT a deploy — derived, not listed",
      a.deployGap?.behindCount === 1 && a.deployGap.codeBehind === false, JSON.stringify(a.deployGap));
    // (2) regression on the two shapes the old lists DID carry: a bundle entry named by
    // package.json#scripts.build, and a single-file runner — here the SIXTH one, the name the
    // five-name list never grew to hold.
    commit("src/helper.ts", "// bundle entry");
    commit("fleet-e2e-harness.ts", "// the sixth runner");
    const b = await settle((x) => x.deployGap?.behindCount === 3);
    check("§2c a bundle entry and a sixth single-file runner are still NOT a deploy",
      b.deployGap?.behindCount === 3 && b.deployGap.codeBehind === false, JSON.stringify(b.deployGap));
    // (3) the third value. An orphan module is reachable from nothing nameable, and the honest
    // answer is neither "server" nor "fresh": it counts toward codeBehind exactly as the old
    // default-deny counted it, AND it is named, so the warning can be read as unproven.
    commit("orphan-tool.ts", "// imported by nobody");
    const c = await settle((x) => x.deployGap?.codeBehind === true);
    check("§2c an unreachable new module is never silently fresh — it still counts as a gap",
      c.deployGap?.codeBehind === true && c.deployGap.behindCount === 4, JSON.stringify(c.deployGap));
    check("§2c ...and it is named as UNKNOWN, not asserted to be server code — and it alone is",
      JSON.stringify(c.deployGap?.codeBehindUnknown) === JSON.stringify(["orphan-tool.ts"]),
      JSON.stringify(c.deployGap?.codeBehindUnknown));
  }

  // ===== §3 the bundle half: mtimes, not commits =====
  // Re-timed rather than rewritten: the fact is a comparison of mtimes, so driving the mtimes IS
  // driving the fact, and it needs no sleep to make one side older than the other.
  {
    const stamp = (when: Date, ...files: string[]): void => {
      for (const file of files) utimesSync(`${FIX}/public/${file}`, when, when);
    };
    const old = new Date(Date.now() - 60 * 60_000);
    stamp(old, "app.js", "share.js", "helper.js", "hub.js", "k15.js", "seite.js");
    const f = await settle((x) => x.bundleStale?.stale === true);
    check("§3 a bundle older than src/ is stale — landed client code invisible in the browser",
      f.bundleStale?.stale === true, JSON.stringify(f.bundleStale));
    const now = new Date();
    stamp(now, "app.js", "share.js", "helper.js", "hub.js", "k15.js", "seite.js");
    const g = await settle((x) => x.bundleStale?.stale === false);
    check("§3 rebuilding clears it — the fact follows the filesystem, it is not sticky",
      g.bundleStale?.stale === false, JSON.stringify(g.bundleStale));
    // helper.js is the THIRD bundle `bun run build` produces, and it was absent from BUNDLES until
    // 2026-09-01. Aged ALONE on purpose — app.js and share.js stay fresh, so a fact that does not
    // stat helper.js has nothing to answer true with, and this reads false: the FALSE FRESH the
    // BUNDLES comment names as the expensive direction.
    stamp(old, "helper.js");
    const h = await settle((x) => x.bundleStale?.stale === true);
    const hb = h.bundleStale;
    check("§3 helper.js alone, older than src/, is stale too — the portal bundle is not exempt",
      hb?.stale === true && hb.helperJsMtime !== null && hb.appJsMtime !== null
      && hb.helperJsMtime < hb.appJsMtime, JSON.stringify(hb));
    stamp(now, "helper.js");
    // k15.js (the K15 window, package.json#scripts.build) is the fifth bundle; aged alone like helper.js
    await settle((x) => x.bundleStale?.stale === false);
    stamp(old, "k15.js");
    const k = await settle((x) => x.bundleStale?.stale === true);
    const kb = k.bundleStale;
    check("§3 k15.js alone, older than src/, is stale too — the K15 window is not exempt",
      kb?.stale === true && kb.k15JsMtime !== null && kb.appJsMtime !== null && kb.k15JsMtime < kb.appJsMtime, JSON.stringify(kb));
    stamp(now, "k15.js");
  }

  // ===== §4 what it does NOT know is null, never false =====
  // The honesty rule both facts are built on: an unmeasurable answer must not read as "all clear",
  // which is exactly what a `false` would read as on the owner's board.
  {
    const bare = `${FIX}-notarepo`;
    rmSync(bare, { recursive: true, force: true });
    mkdirSync(bare, { recursive: true });
    await restartSrv({ FLEET_REPO_DIR: bare });
    const f = await settle((x) => x.deployGap != null && x.deployGap.bootHead === null);
    check("§4 no git repo → the gap is UNKNOWN (null), never a reassuring false",
      f.deployGap?.bootHead === null && f.deployGap.codeBehind === null && f.deployGap.behindCount === null
        && f.deployGap.lands === null && f.deployGap.truncated === null && f.deployGap.reasons.some((r) => r.reason === "boot-head-unreadable")
        // an unmeasured range names no unknown paths either: an EMPTY list would read as "we looked
        // and everything classified", which is the same reassuring lie one level down
        && f.deployGap.codeBehindUnknown === null,
      JSON.stringify(f.deployGap));
    check("§4 no bundle on disk → staleness is UNKNOWN too, and the mtimes say why",
      f.bundleStale?.stale === null && f.bundleStale.appJsMtime === null, JSON.stringify(f.bundleStale));
    rmSync(bare, { recursive: true, force: true });
  }

  // ===== §5 VERB 2: the verb that ACTS on the two facts above — and kills its own verifier ======
  // Everything above measures the facts. This section drives the deploy that closes them, and the
  // whole difficulty is that `tmux kill-session -t srv` ends the process serving the route: the
  // answer "did it work?" is structurally unavailable to the request that asked for it. So the
  // contract has three halves and each is checked as its own claim: the build is judged by the
  // living process, the response is `ok:null` and never a pass, and the NEXT BOOT writes the verdict.
  //
  // A REAL CYCLE, not a re-telling: the build stand-in really runs (and its effect on
  // bundleStale is what the verdict reads), the default restart command really kills this
  // instance's srv, and this suite plays the watchdog that brings it back. Every precondition —
  // a gap that is actually open, a bundle that is actually stale, a server that actually died —
  // is asserted as ITS OWN check, because a deploy against a closed gap would be vacuum-green.
  {
    const marker = `${ROOT}/deploy-inflight.json`;
    const receiverId = ((await (await get("/api/sessions")).json()) as
      { slots: { id: number; cwd: string | null }[] }).slots.find((s) => s.cwd === null)?.id ?? 0;
    const receiverOpen = receiverId ? await post(`/api/slots/${receiverId}/open`, { cwd: FIX }) : null;
    const receiverToken = receiverId ? await paneEnv(`s${receiverId}`, "FLEET_SELF_TOKEN") ?? "" : "";
    check("§5 deploy restart watch setup: a non-lane receiver has its scoped token before the kill",
      receiverOpen?.ok === true && /^[0-9a-f]{32}$/.test(receiverToken),
      JSON.stringify({ receiverId, open: receiverOpen?.status, tokenLength: receiverToken.length }));
    const buildRuns = (): number => {
      try { return readFileSync(`${FIX}/buildruns`, "utf8").split("\n").filter(Boolean).length; } catch { return 0; }
    };
    // the stand-in build: relative paths on purpose — it only works if the verb runs it in
    // REPO_DIR, and touching the bundles is exactly what a real `bun run build` does to the fact.
    const BUILD_OK = "printf 'run\\n' >> buildruns; touch public/app.js public/share.js public/helper.js public/hub.js";
    // Planted in THIS process's env so every restartSrv below carries them (the harness whitelist
    // is "every FLEET_* we did not compute ourselves" — a server-only variable would be dropped).
    // RESTORED, never deleted, at the end of the section: an earlier module (restart.ts) plants
    // FLEET_REPO_DIR here for exactly the same reason, and deleting it took the real checkout away
    // from every module after this one — 14 red checks, all of them saying `bootHead: null`.
    const priorRepoDir = process.env.FLEET_REPO_DIR;
    const priorBuildCmd = process.env.FLEET_DEPLOY_BUILD_CMD;
    process.env.FLEET_REPO_DIR = FIX;
    process.env.FLEET_DEPLOY_BUILD_CMD = BUILD_OK;
    const staleBundles = (): void => {
      const old = new Date(Date.now() - 60 * 60_000);
      utimesSync(`${FIX}/public/app.js`, old, old);
      utimesSync(`${FIX}/public/share.js`, old, old);
      utimesSync(`${FIX}/public/helper.js`, old, old);
      utimesSync(`${FIX}/public/hub.js`, old, old);
    };
    // open a gap the deploy has to close, and assert it is really open before asking for a deploy
    const openGap = async (body: string, label: string): Promise<boolean> => {
      commit("server.ts", body);
      staleBundles();
      const f = await settle((x) => x.deployGap?.bootHead !== x.deployGap?.head && x.bundleStale?.stale === true);
      const open = f.deployGap?.bootHead != null && f.deployGap.head != null
        && f.deployGap.bootHead !== f.deployGap.head && f.bundleStale?.stale === true;
      check(`§5 precondition (${label}): a gap IS open and the bundle IS stale before the deploy`,
        open, JSON.stringify({ gap: f.deployGap, bundle: f.bundleStale }));
      return open;
    };
    interface Row { at: number; id: string; by: string; stage: string; ok: boolean | null; target: string | null;
      bootHead: string | null; head: string | null; hitTarget: boolean | null; bundleStale: boolean | null;
      reason?: string; exitCode?: number | null }
    interface Deploys { deploys: Row[]; total: number; inFlight: { id: string } | null; blocked: string | null }
    const deploys = async (): Promise<Deploys> => (await (await get("/api/deploys")).json()) as Deploys;

    // --- §5a A FAILING BUILD NEVER TOUCHES THE SERVER ------------------------------------------
    // The one phase the living process can judge, so it is judged before anything is killed: an
    // unbuildable tree must leave the running server exactly where it was.
    await restartSrv({ FLEET_REPO_DIR: FIX, FLEET_DEPLOY_BUILD_CMD: "echo nope >&2; exit 3" });
    if (await openGap("// v3", "failing build")) {
      const before = buildRuns();
      const r = await post("/api/deploy", {});
      const b = (await r.json()) as { ok: unknown; stage?: string; exitCode?: number | null; reason?: string };
      check("§5a a failing build is reported as FAILED with its exit code, not swallowed",
        r.status === 500 && b.ok === false && b.stage === "build" && b.exitCode === 3,
        `${r.status} ${JSON.stringify(b).slice(0, 200)}`);
      check("§5a ...and the server is still alive — a failed build never reaches the kill",
        (await get("/api/sessions")).ok);
      const f = await settle((x) => x.deployGap?.bootHead !== x.deployGap?.head);
      check("§5a ...and the gap is untouched: nothing was deployed",
        f.deployGap?.bootHead !== f.deployGap?.head, JSON.stringify(f.deployGap));
      const d = await deploys();
      check("§5a the failure is on the ledger as stage=build, and NOTHING is in flight",
        d.deploys[0]?.stage === "build" && d.deploys[0]?.ok === false && d.inFlight === null
          && !existsSync(marker), JSON.stringify(d.deploys[0]).slice(0, 240));
      // this instance's build command is the FAILING one, which writes no run line: the stand-in
      // counter must therefore be unmoved — nothing was built and nothing pretended to be
      check("§5a nothing was built: the run counter is unmoved",
        buildRuns() === before, `${before} → ${buildRuns()}`);
    }

    // --- §5b THE RED PATH: a deploy that leaves bootHead != HEAD reports itself GESCHEITERT -----
    // The restart command fails, so the process that answered the request is STILL RUNNING the old
    // code — the exact shape of the threshold in docs/autonomy-verbs-2026-08-06.md §Verb 2, and the
    // one failure the verb must never end silently on. Without this check the verb is proven on the
    // happy path only.
    await restartSrv({ FLEET_REPO_DIR: FIX, FLEET_DEPLOY_RESTART_CMD: "echo no such session >&2; exit 7" });
    if (await openGap("// v4", "failing restart")) {
      const r = await post("/api/deploy", {});
      const b = (await r.json()) as { ok: unknown; stage?: string; id?: string };
      check("§5b the verb answers ok:null while it is still unverified — never a pass on the way out",
        r.status === 202 && b.ok === null && b.stage === "restarting" && typeof b.id === "string",
        `${r.status} ${JSON.stringify(b).slice(0, 200)}`);
      // the restart is fired after the response, so the verdict lands a moment later
      let row: Row | undefined;
      for (let i = 0; i < 60 && !row; i++) {
        row = (await deploys()).deploys.find((x) => x.id === b.id && x.stage === "restart");
        if (!row) await Bun.sleep(250);
      }
      check("§5b a deploy whose restart did not take is recorded FAILED — it does not end silently",
        row?.ok === false && /restart command failed/.test(row?.reason ?? ""),
        JSON.stringify(row).slice(0, 300));
      check("§5b ...and the row NAMES the residual gap: bootHead is still not HEAD",
        row?.bootHead != null && row.head != null && row.bootHead !== row.head,
        `${row?.bootHead} vs ${row?.head}`);
      check("§5b ...and the marker is cleared, so one failed restart cannot wedge the verb",
        !existsSync(marker) && (await deploys()).inFlight === null);
      const again = await post("/api/deploy", {});
      check("§5b the verb is usable again immediately after the failure (202, not a stuck 409)",
        again.status === 202, String(again.status));
      // it fails the same way (this instance's restart command is still the broken one) — let its
      // row land, then boot a normal instance for the section below
      await Bun.sleep(1500);
      await restartSrv({ FLEET_REPO_DIR: FIX });
    }

    // --- §5b2 A RESTART THAT EXITS 0 AND MISSES ITS SERVER (queue 84ecf66b) ---------------------
    // 1.11. 22:45: `kill-session -t srv` reached the srv of a second tmux server that had taken the socket path, exited 0, and
    // the server that answered the deploy lived on in the first one, so the deploy hung in flight. `true` is that command: it
    // succeeds and ends nothing. The server holds this instance's fleet.pid, so it ends exactly its own pid, and the next boot
    // (this suite plays the watchdog) judges the deploy and names the pid that survived.
    await restartSrv({ FLEET_REPO_DIR: FIX, FLEET_DEPLOY_RESTART_CMD: "true", FLEET_DEPLOY_SURVIVE_MS: "1500" });
    if (await openGap("// v4b", "restart that misses its server")) {
      const pidOf = (): number => { try { return Number.parseInt(readFileSync(`${ROOT}/fleet.pid`, "utf8").trim(), 10) || 0; } catch { return 0; } };
      const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
      const pid = pidOf();
      const r = await post("/api/deploy", {});
      const b = (await r.json()) as { ok: unknown; stage?: string; id?: string };
      check("§5b2 the deploy starts as usual (202, restarting)", r.status === 202 && b.stage === "restarting",
        `${r.status} ${JSON.stringify(b).slice(0, 200)}`);
      let gone = false;
      for (let i = 0; i < 80 && !gone; i++) { gone = pid > 0 && !alive(pid); if (!gone) await Bun.sleep(250); }
      check("§5b2 the server the restart missed ends its own pid instead of standing in flight", gone,
        `pid ${pid} ${alive(pid) ? "still alive after 20 s" : "unknown"}; marker ${existsSync(marker) ? "in flight" : "absent"}`);
      await restartSrv({ FLEET_REPO_DIR: FIX });
      let row: Row & { restartMissed?: { pid: number } } | undefined;
      for (let i = 0; i < 40 && !row; i++) {
        row = (await deploys()).deploys.find((x) => x.id === b.id) as typeof row;
        if (!row) await Bun.sleep(250);
      }
      check("§5b2 ...and the next boot judges that deploy: it reached its target, and the row names the pid that survived",
        row?.stage === "boot" && row.ok === true && row.hitTarget === true && row.restartMissed?.pid === pid
          && !existsSync(marker), JSON.stringify(row).slice(0, 300));
    }

    // --- §5c THE FULL GREEN CYCLE, verified by the process that came after ----------------------
    if (await openGap("// v5", "green cycle")) {
      const before = buildRuns();
      const r = await post("/api/deploy", {});
      const b = (await r.json()) as { ok: unknown; id?: string; target?: string };
      // The deploy's own timer kills srv 250 ms after this response. Subscribe before doing even
      // local check bookkeeping so this measures the marker-admission window rather than timing luck.
      const restartSubR = b.id ? await selfDeployWatch(receiverToken, b.id) : new Response(null, { status: 599 });
      const restartSub = await restartSubR.json().catch(() => ({})) as { watch?: DeployWatchRow; error?: string };
      check("§5c the verb accepts and names its target, still without claiming success",
        r.status === 202 && b.ok === null && /^[0-9a-f]{40}$/.test(b.target ?? ""),
        `${r.status} ${JSON.stringify(b).slice(0, 200)}`);
      check("§5c the build ran BEFORE the kill — one more run, in the deployed repo",
        buildRuns() === before + 1, `${before} → ${buildRuns()}`);
      check("§5c deploy watch subscribes while the durable marker is in flight, before srv dies",
        restartSubR.ok && restartSub.watch?.armed === true && restartSub.watch.deployId === b.id,
        `${restartSubR.status} ${JSON.stringify(restartSub)}`);
      // THE PRECONDITION OF EVERYTHING BELOW: the process really died. If it did not, the boot-side
      // verdict was never exercised and every check after this would be measuring nothing.
      let dead = false;
      for (let i = 0; i < 80 && !dead; i++) {
        dead = !(await get("/api/sessions").then((x) => x.ok).catch(() => false));
        if (!dead) await Bun.sleep(250);
      }
      check("§5c precondition: the restart command really killed the server serving the route",
        dead, "srv still answering — the boot-side verdict below would prove nothing");
      check("§5c the ONLY thing that crosses the restart is the durable marker on disk",
        existsSync(marker), marker);
      await restartSrv({ FLEET_REPO_DIR: FIX }); // this suite plays the watchdog
      const d = await deploys();
      const row = d.deploys.find((x) => x.id === b.id);
      check("§5c the NEXT BOOT wrote the verdict the dead process could not: ok, and green",
        row?.stage === "boot" && row.ok === true, JSON.stringify(row).slice(0, 300));
      check("§5c the verdict is the DONE criterion itself: bootHead == HEAD, target hit, bundle fresh",
        row?.bootHead != null && row.bootHead === row.head && row.hitTarget === true
          && row.bundleStale === false, JSON.stringify(row).slice(0, 300));
      check("§5c ...and the marker is consumed, so the next boot does not judge it a second time",
        !existsSync(marker) && d.inFlight === null, JSON.stringify(d.inFlight));
      let restartEvent: DeployEventRow | undefined;
      for (let i = 0; i < 120 && restartEvent?.status !== "delivered"; i++) {
        restartEvent = (await deployEvents()).find((e) => e.watchId === restartSub.watch?.id);
        if (restartEvent?.status !== "delivered") await Bun.sleep(100);
      }
      check("§5c deploy watch survives srv restart, then boot row level-mints and delivers exactly one event",
        restartEvent !== undefined && restartEvent.subjectDeployId === b.id && restartEvent.payload.ok === true
          && restartEvent.payload.stage === "boot" && restartEvent.payload.hitTarget === true
          && (await deployEvents()).filter((e) => e.watchId === restartSub.watch?.id).length === 1,
        JSON.stringify(restartEvent));
      const f = await settle((x) => x.deployGap?.behindCount === 0);
      check("§5c the fact the verb exists for now reads clear on the owner's own poll",
        f.deployGap?.behindCount === 0 && f.bundleStale?.stale === false,
        JSON.stringify({ gap: f.deployGap, bundle: f.bundleStale }));
    }

    // --- §5d THE BOOT-SIDE VERIFIER CAN SAY NO ---------------------------------------------------
    // A build command that exits 0 and produces no bundle: the restart takes, the gap closes, and
    // the deploy is STILL failed, because half the DONE is `bundleStale:false`. Proves the boot-side
    // verdict is a measurement and not a rubber stamp on "the process came back".
    await restartSrv({ FLEET_REPO_DIR: FIX, FLEET_DEPLOY_BUILD_CMD: "true" });
    if (await openGap("// v6", "build that builds nothing")) {
      const r = await post("/api/deploy", {});
      const b = (await r.json()) as { ok: unknown; id?: string };
      check("§5d a build that exits 0 is accepted — the verb cannot know yet that it built nothing",
        r.status === 202 && b.ok === null, `${r.status} ${JSON.stringify(b).slice(0, 160)}`);
      for (let i = 0; i < 80; i++) {
        if (!(await get("/api/sessions").then((x) => x.ok).catch(() => false))) break;
        await Bun.sleep(250);
      }
      await restartSrv({ FLEET_REPO_DIR: FIX });
      const row = (await deploys()).deploys.find((x) => x.id === b.id);
      check("§5d the boot verdict is FAILED even though the restart took and the gap closed",
        row?.stage === "boot" && row.ok === false && row.bootHead === row.head,
        JSON.stringify(row).slice(0, 300));
      check("§5d ...and it says which half failed: the bundle never reached public/",
        row?.bundleStale === true && /bundle is older than src/.test(row.reason ?? ""),
        JSON.stringify(row?.reason));
    }

    // --- §6 A RESTART NOBODY ANNOUNCED STILL LEAVES A ROW ---------------------------------------
    // The 2026-09-14 shape: a MAIN restarted srv by hand (`kill-session`, no marker), a different
    // commit booted, and the ledger said nothing — it read "nothing deployed since 14:33". restartSrv
    // IS that hand: it kills srv and boots it with no marker. Three boots — on the head the newest row
    // already names, after a commit, and on that same head again (a crash respawn) — and exactly ONE
    // row, on the moved head: neither silence nor a row per lap. Counted by the ledger's `total`
    // across all three, so a row minted by any boot is seen, not only the one this expects.
    {
      const headNow = (): string => spawnSync("git", ["-C", FIX, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
      const before = await deploys();
      const headA = headNow();
      check("§6 precondition: no marker, and the newest ledger row already names the head srv runs on",
        !existsSync(marker) && before.inFlight === null && before.deploys[0]?.bootHead === headA,
        JSON.stringify({ marker: existsSync(marker), newest: before.deploys[0], headA }).slice(0, 300));
      await restartSrv({ FLEET_REPO_DIR: FIX });
      const same = await deploys();
      check("§6 a markerless boot on the head the ledger already names writes nothing",
        same.total === before.total, `${before.total} → ${same.total}: ${JSON.stringify(same.deploys[0]).slice(0, 240)}`);
      commit("server.ts", "// v7 — restarted by hand");
      const headB = headNow();
      await restartSrv({ FLEET_REPO_DIR: FIX });
      const moved = await deploys();
      const row = moved.deploys[0];
      check("§6 a markerless boot on a NEW head appends exactly one row — the restart is no longer invisible",
        headB !== headA && moved.total === before.total + 1, `${before.total} → ${moved.total}, ${headA} → ${headB}`);
      check("§6 ...and it is the unattributed boot row: fresh id, by, stage, ok:null, no target, the booted head, the reason",
        row?.by === "unattributed" && row.stage === "boot" && row.ok === null && row.target === null
          && row.bootHead === headB && /^[0-9a-f]{8}$/.test(row.id) && !before.deploys.some((x) => x.id === row.id)
          && row.reason === "srv booted without a deploy marker — restarted outside POST /api/deploy",
        JSON.stringify(row).slice(0, 300));
      await restartSrv({ FLEET_REPO_DIR: FIX });
      const respawn = await deploys();
      check("§6 a respawn on that same head writes nothing more — one row per head, not one per lap",
        respawn.total === before.total + 1, `${before.total} → ${respawn.total}`);
      // CHARGE 2b (5): the watchdog's respawn on a NEW head is still a row (a different commit runs),
      // but it names the watchdog and its reason — never an unattributed, i.e. silent, deploy
      commit("server.ts", "// v8 — respawned by the watchdog");
      const headC = headNow();
      await restartSrv({ FLEET_REPO_DIR: FIX, FLEET_BOOT_CAUSE: "watchdog", FLEET_BOOT_WHY: "health: mem=1600MB over 1536MB" });
      const byWatchdog = await deploys();
      const wRow = byWatchdog.deploys[0];
      check("§6 a watchdog respawn on a new head is a row that names the watchdog and its reason, not an unattributed deploy",
        headC !== headB && byWatchdog.total === before.total + 2 && wRow?.by === "watchdog" && wRow.stage === "boot"
          && wRow.ok === null && wRow.target === null && wRow.bootHead === headC
          && wRow.reason === "watchdog respawn, no deploy — health: mem=1600MB over 1536MB",
        JSON.stringify(wRow).slice(0, 300));
    }

    // --- §7 A DEPLOY GOES LIVE ONLY ON A TIP THE FULL SUITE SAW ----------------------------------
    // Owner 2026-10-08 ~16:0x: „[Zitat entfernt]“
    // . The day's deploy 2bd1f716 put 39892114 live
    // although its audit row was red, because deployBlocker only asked whether an audit was RUNNING.
    // server.ts#deployAuditOf is the precondition: a row of post-land-audits.jsonl with
    // mainSha == target, full chain, green or red WITH an adjudication.
    // THE FIXTURE is a HELPER deployment (grace > 0) with a one-hour quiet window, so the audit this
    // section queues is offered only if the deploy released it past the cadence; nothing runs it
    // here, and this suite plays the helper over the portal routes WITHOUT registering a device (no
    // heartbeat, so no presence reading leaks into the modules after this one).
    // Since Z1 (2026-10-11, server.ts#auditCadenceOf) a land releases nothing and the quiet window
    // counts from the repo's last MEASURED audit, so the hour holds every tip this section measures
    // seconds apart: what releases a run here is the deploy (`deploy`) or the direct commit's door
    // (`audit-tip`), and the row's `trigger` says which. FLEET_AUDIT_QUIET_DAY "" makes that the same
    // reading at 15:00 and at 03:00.
    // …AND THE CLOCK'S OTHER HALF IS KEPT OUT, deliberately: a helper boot queues one `(nightly)` run per
    // night for every repo its ledger knows (server.ts#auditClockTick), and no knob turns that off —
    // FLEET_AUDIT_NIGHTLY_AT only moves the hour. The nightly is never offered to a device without
    // "audit-skip-units" (this section has no device at all), and it would ride on FIX's entry from the
    // first reboot on. So the section starts from a ledger that knows only FIX, with tonight's nightly
    // already on it (a fixture row: result unknown, no covers, measures nothing), under a NIGHTLY_AT
    // two minutes back — one slot spans the whole section. The ledger is restored at the end anyway.
    // The nightly itself is measured in e2e/helper-portal.ts (T.night).
    {
      const hhmm = (t: number): string => {
        const d = new Date(t);
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      };
      const AUD = { FLEET_REPO_DIR: FIX, FLEET_POSTLAND_AUDIT_CMD: "true", FLEET_AUDIT_HELPER_GRACE_MS: "60000",
        FLEET_AUDIT_QUIET_MS: "3600000", FLEET_AUDIT_MAX_WAIT_MS: "7200000", FLEET_AUDIT_SHARDS: "1",
        FLEET_AUDIT_QUIET_DAY: "", FLEET_AUDIT_NIGHTLY_AT: hhmm(Date.now() - 120_000) };
      const headNow = (): string => spawnSync("git", ["-C", FIX, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
      interface DeployAnswer { ok?: unknown; stage?: string; id?: string; reason?: string; next?: string;
        audit?: { mainAfter?: string; queued?: boolean; redAt?: number }; unaudited?: string }
      interface AuditJob { id: string; kind?: string; repo: string; claim: unknown; covers: number; branches: string[] }
      interface LedgerRow { at: number; mainSha: string; result: string; remote?: unknown; trigger?: string;
        reason?: string; checks?: { ran: number; failed: number } | null }
      interface DeployRowX extends Row { audit?: { at: number; result: string; adjudication?: string }; unaudited?: string }
      // THE LEDGERS THIS SECTION WRITES INTO, snapshotted: its audits are REAL rows (one per measured
      // tip, plus an adjudication), and later modules count those files — e2e/steward-core.ts asserts
      // an exact `audits.length`. A row left behind is this section rewriting another module's
      // fixture (the same rule as e2e/verify-queue.ts §7). Found 2026-10-10 when the `dom` cut put
      // deploy-facts and core in one shard: steward-core read three §7g rows. Restored below.
      const LEDGERS = ["post-land-audits.jsonl", "audit-adjudications.jsonl"].map((f) => `${ROOT}/${f}`);
      const ledgersBefore = LEDGERS.map((f) => existsSync(f) ? readFileSync(f, "utf8") : null);
      const fixGit = (...args: string[]): string => spawnSync("git", ["-C", FIX, ...args], { encoding: "utf8" }).stdout.trim();
      const seededAt = Date.now();
      writeFileSync(`${ROOT}/post-land-audits.jsonl`, `${JSON.stringify({ at: seededAt, startedAt: seededAt, ms: 0,
        repo: fixGit("rev-parse", "--show-toplevel"), main: fixGit("symbolic-ref", "--short", "HEAD"), mainSha: headNow(),
        result: "unknown", reason: "e2e deploy-facts §7 fixture: tonight's nightly is on the ledger already", cmd: "e2e fixture",
        exitCode: null, out: "", checks: null, covers: [], trigger: "nightly" })}\n`);
      await restartSrv(AUD);
      const helperToken = ((await (await get("/api/helper/token")).json()) as { token?: string }).token ?? "";
      const HH = { "x-fleet-helper-token": helperToken, "content-type": "application/json" };
      const DEV = "e2edeployaudit1";
      const fixRepo = FIX.split("/").pop();
      const deployAsk = async (body: unknown = {}): Promise<{ status: number; b: DeployAnswer }> => {
        const r = await post("/api/deploy", body);
        return { status: r.status, b: (await r.json().catch(() => ({}))) as DeployAnswer };
      };
      const auditJobs = async (): Promise<AuditJob[]> =>
        (((await (await fetch(`${BASE}/api/helper/jobs`, { headers: HH })).json()) as { jobs?: AuditJob[] }).jobs ?? [])
          .filter((j) => j.kind === "audit" && j.repo === fixRepo);
      const ledgerFor = (sha: string): LedgerRow[] => {
        try {
          return readFileSync(`${ROOT}/post-land-audits.jsonl`, "utf8").split("\n").filter(Boolean)
            .map((l) => JSON.parse(l) as LedgerRow).filter((r) => r.mainSha === sha);
        } catch { return []; }
      };
      // the helper's half: claim the offered job, report its exit — the row is written by that POST
      // `tail` overrides the stand-in's output — (b2) reports a green that ran nothing
      const measure = async (jobId: string, exitCode: number, tail?: string): Promise<number> => {
        const c = await post("/api/helper/claim", { jobId, deviceId: DEV }, HH);
        const r = await post("/api/helper/result", { jobId, exitCode,
          tail: tail ?? (exitCode === 0 ? "PASS  deploy tip (e2e)\nALL PASS" : "FAIL  deploy tip (e2e)\n1 failed") }, HH);
        return c.ok && r.ok ? 200 : c.ok ? r.status : c.status;
      };
      // every cover queued for `sha`, whatever the cadence says — the live view's `waiting`
      interface Waiting { repo: string; branch: string; mainAfter: string }
      const waitingFor = async (sha: string): Promise<Waiting[]> =>
        ((((await (await get("/api/sessions")).json()) as { postLandAuditLive?: { waiting?: Waiting[] } | null })
          .postLandAuditLive?.waiting) ?? []).filter((w) => w.repo === fixRepo && w.mainAfter === sha);
      // a 202 kills this srv 250 ms later: wait for that, then play the watchdog
      const rebootAfterDeploy = async (): Promise<void> => {
        for (let i = 0; i < 80; i++) {
          if (!(await get("/api/sessions").then((x) => x.ok).catch(() => false))) break;
          await Bun.sleep(250);
        }
        await restartSrv(AUD);
      };
      const deployRow = async (id: string | undefined): Promise<DeployRowX | undefined> =>
        ((await deploys()).deploys as DeployRowX[]).find((x) => x.id === id && x.stage === "boot");

      // (a) THE REFUSAL. MUTATION: delete PHASE 0 from server.ts#deployRun ⇒ 202, the srv restarts
      // onto a tip nobody measured ⇒ red. (This is the check that was red before the fix.)
      commit("server.ts", "// v8 — a tip nobody audited");
      const tipA = headNow();
      const a = await deployAsk();
      check("§7a POST /api/deploy on a tip with no audit row answers 409 tip not audited, queues its audit and names the way back",
        a.status === 409 && /^tip not audited — /.test(a.b.reason ?? "") && a.b.audit?.mainAfter === tipA
          && a.b.audit.queued === true && (a.b.next ?? "").includes(`"kind":"audit"`) && (a.b.next ?? "").includes(tipA),
        `${a.status} ${JSON.stringify(a.b).slice(0, 400)}`);
      if (a.status === 202) await rebootAfterDeploy();
      // (b) …at once: the quiet window is an hour, and the job is on the helper's list now. Since Z1 the
      // `deploy` arm is again the ONLY thing that can release it (the 2026-10-09 `no-land` arm is gone).
      // MUTATION: drop the `deploy` arm of server.ts#auditCadenceOf ⇒ the entry waits the hour ⇒ red.
      const again = await deployAsk();
      const jobA = (await auditJobs())[0];
      check("§7b the queued audit is offered NOW, past the hour-long quiet window — one cover, the deploy's own",
        !!jobA && jobA.claim === null && jobA.covers === 1 && JSON.stringify(jobA.branches) === JSON.stringify(["(deploy)"]),
        JSON.stringify(jobA));
      check("§7b a second deploy while it is queued is refused again and queues nothing twice",
        again.status === 409 && again.b.audit?.queued === true && /already queued/.test(again.b.reason ?? ""),
        `${again.status} ${JSON.stringify(again.b).slice(0, 300)}`);
      // (b2) A GREEN THAT RAN NOTHING IS NO AUDIT (Charge 3 condition 4, server.ts#unmeasuredGreenIsUnknown):
      // the helper reports exit 0 and not one PASS line — a runner that returned early, an empty module
      // list. The row is `unknown` with its reason, and the deploy of that tip is NOT stamped: it stays
      // refused and queues the tip's audit once more. MUTATION: return the row unchanged from
      // unmeasuredGreenIsUnknown ⇒ the row reads green ⇒ the first check is red. (The deploy stays 409
      // even then — server.ts#measuredGreen guards the reader as well, which the second check holds.)
      const emptyA = jobA ? await measure(jobA.id, 0, "the runner returned before its first module\n") : 0;
      const emptyRow = ledgerFor(tipA).at(-1);
      check("§7b2 a helper result with exit 0 and NO PASS line writes an `unknown` row naming checks.ran = 0 — never a green",
        emptyA === 200 && emptyRow?.result === "unknown" && (emptyRow.reason ?? "").includes("checks.ran = 0")
          && emptyRow.checks?.ran === 0 && emptyRow.trigger === "deploy" && !ledgerFor(tipA).some((r) => r.result === "green"),
        `measure=${emptyA} row=${String(JSON.stringify(emptyRow)).slice(0, 400)}`);
      const b2 = await deployAsk();
      if (b2.status === 202) await rebootAfterDeploy();
      const jobA2 = (await auditJobs())[0];
      check("§7b2 …and the deploy of that tip is not stamped by it: 409 tip not audited, the audit queued again and offered at once",
        b2.status === 409 && /^tip not audited — /.test(b2.b.reason ?? "") && b2.b.audit?.queued === true
          && /queued now/.test(b2.b.reason ?? "") && !!jobA2 && JSON.stringify(jobA2.branches) === JSON.stringify(["(deploy)"]),
        `${b2.status} ${JSON.stringify(b2.b).slice(0, 300)} job=${JSON.stringify(jobA2)}`);
      // (c) the helper measures it green ⇒ the deploy goes, and its ledger row names that audit — and the
      // audit row names what released it: `deploy`
      const measuredA = jobA2 ? await measure(jobA2.id, 0) : 0;
      const greenA = ledgerFor(tipA).find((r) => r.result === "green");
      const c = await deployAsk();
      if (c.status === 202) await rebootAfterDeploy();
      const rowC = await deployRow(c.b.id);
      check("§7c once the tip's full audit is GREEN the deploy goes, and its row names that audit",
        measuredA === 200 && !!greenA && c.status === 202 && rowC?.ok === true && rowC.target === tipA
          && rowC.audit?.result === "green" && rowC.audit.at === greenA.at && rowC.unaudited === undefined,
        `measure=${measuredA} green=${JSON.stringify(greenA)} deploy=${c.status} row=${JSON.stringify(rowC).slice(0, 300)}`);
      // MUTATION: stamp nothing on the helperResult row ⇒ red
      check("§7c …and that audit row says the DEPLOY released it (`trigger: deploy`)",
        greenA?.trigger === "deploy", JSON.stringify(greenA));
      // (d) RED: the refusal names the adjudication door and re-queues nothing; an adjudicated red goes
      commit("server.ts", "// v9 — a tip whose audit comes back red");
      const tipB = headNow();
      const d1 = await deployAsk();
      const jobB = (await auditJobs())[0];
      const measuredB = jobB ? await measure(jobB.id, 1) : 0;
      const redB = ledgerFor(tipB).find((r) => r.result === "red");
      const d2 = await deployAsk();
      check("§7d a RED tip without a verdict is refused, names the adjudication door and queues no second run",
        d1.status === 409 && measuredB === 200 && !!redB && d2.status === 409 && d2.b.audit?.queued === false
          && d2.b.audit.redAt === redB.at && /RED and nobody has adjudicated/.test(d2.b.reason ?? "")
          && (d2.b.next ?? "").includes("/api/post-land-audits/adjudicate") && (await auditJobs()).length === 0,
        `d1=${d1.status} measure=${measuredB} red=${JSON.stringify(redB)} d2=${d2.status} ${JSON.stringify(d2.b).slice(0, 300)}`);
      const judged = redB ? await post("/api/post-land-audits/adjudicate", { at: redB.at, verdict: "flake", note: "e2e deploy-facts §7d" }) : null;
      const d3 = await deployAsk();
      if (d3.status === 202) await rebootAfterDeploy();
      const rowD = await deployRow(d3.b.id);
      check("§7d …and once the red is adjudicated it counts as seen: the deploy goes, and its row carries the verdict",
        judged?.ok === true && d3.status === 202 && rowD?.target === tipB && rowD.audit?.result === "red"
          && rowD.audit.adjudication === "flake" && rowD.audit.at === redB?.at,
        `judge=${judged?.status} deploy=${d3.status} row=${JSON.stringify(rowD).slice(0, 300)}`);
      // (e) FORCE, the owner's: past an unmeasured tip, stamped — and, since Charge 3 condition 1
      // (2026-10-11), the tip it put live gets its full audit queued in the same request, released at
      // once: a forced deploy does not wait for it, but it never leaves the live tree unmeasured until
      // the night. MUTATION: drop the `startedAudit` line of server.ts#deployRun ⇒ nothing queued ⇒ red.
      commit("server.ts", "// v10 — forced live unaudited");
      const tipC = headNow();
      const e = await deployAsk({ force: true });
      const queuedOnForce = await waitingFor(tipC);
      if (e.status === 202) await rebootAfterDeploy();
      const rowE = await deployRow(e.b.id);
      check("§7e force with the owner token deploys an unaudited tip and the ledger row says `unaudited: forced`",
        e.status === 202 && e.b.unaudited === "forced"
          && rowE?.target === tipC && rowE.unaudited === "forced" && rowE.audit === undefined,
        `${e.status} ${JSON.stringify(e.b).slice(0, 200)} row=${String(JSON.stringify(rowE)).slice(0, 300)}`);
      const jobC = (await auditJobs())[0];
      const measuredC = jobC ? await measure(jobC.id, 0) : 0;
      check("§7e …and the forced tip's full audit was queued in the same request, as (deploy), offered at once after the restart and stamped `deploy`",
        queuedOnForce.length === 1 && queuedOnForce[0]?.branch === "(deploy)"
          && !!jobC && JSON.stringify(jobC.branches) === JSON.stringify(["(deploy)"]) && measuredC === 200
          && ledgerFor(tipC).some((r) => r.result === "green" && r.trigger === "deploy"),
        `queued=${JSON.stringify(queuedOnForce)} job=${JSON.stringify(jobC)} measure=${measuredC} rows=${JSON.stringify(ledgerFor(tipC)).slice(0, 300)}`);
      // (f) THE DIRECT COMMIT'S DOOR (2026-10-09): POST /api/repos/audit-tip queues the full audit of
      // the integration tip with no deploy attempt — once — and its guard sha queues nothing for a
      // commit that is not the tip. Counted off the live view's `waiting`, which lists every queued
      // cover whatever the cadence says. MUTATION: drop the `queuedFor` arm of
      // server.ts#deployAuditOf ⇒ the second call answers "queued now" and the tip holds two covers.
      interface TipAnswer { queued?: unknown; why?: string; state?: string; target?: string }
      const tipAsk = async (body: unknown = {}): Promise<{ status: number; b: TipAnswer }> => {
        const r = await post("/api/repos/audit-tip", body);
        return { status: r.status, b: (await r.json().catch(() => ({}))) as TipAnswer };
      };
      commit("server.ts", "// v11 — a direct commit no land carried");
      const tipD = headNow();
      const guard = await tipAsk({ sha: tipC });
      const guardQueued = (await waitingFor(tipD)).length + (await waitingFor(tipC)).length;
      check("§7f audit-tip with a guard sha that is not the integration tip answers 409 and queues nothing",
        guard.status === 409 && guard.b.queued === false && guard.b.target === tipD && guardQueued === 0,
        `${guard.status} ${JSON.stringify(guard.b).slice(0, 300)} waiting=${guardQueued}`);
      const f1 = await tipAsk({ sha: tipD });
      const afterF1 = await waitingFor(tipD);
      check("§7f audit-tip on an unaudited tip answers {queued:true, why} and queues its full audit once, as (audit-tip)",
        f1.status === 200 && f1.b.queued === true && /queued now/.test(f1.b.why ?? "") && f1.b.target === tipD
          && afterF1.length === 1 && afterF1[0]?.branch === "(audit-tip)",
        `${f1.status} ${JSON.stringify(f1.b).slice(0, 300)} waiting=${JSON.stringify(afterF1)}`);
      const f2 = await tipAsk();
      const afterF2 = await waitingFor(tipD);
      check("§7f a second audit-tip while that audit is queued answers queued:true and queues nothing twice",
        f2.status === 200 && f2.b.queued === true && /already queued/.test(f2.b.why ?? "") && afterF2.length === 1,
        `${f2.status} ${JSON.stringify(f2.b).slice(0, 300)} waiting=${JSON.stringify(afterF2)}`);
      // …RELEASED AT ONCE, under the hour (Charge 3 condition 2): FIX's last measured audit is tipC's,
      // seconds old, so the quiet window holds anything else for an hour — a direct commit passed no
      // land gate and keeps its own trigger. MUTATION: drop `tip: true` from the audit-tip cover in
      // server.ts#deployAuditOf ⇒ the cover keeps the quiet window, nothing is offered ⇒ red.
      const jobD = (await auditJobs())[0];
      const measuredD = jobD ? await measure(jobD.id, 0) : 0;
      check("§7f the audit-tip run is offered AT ONCE under the hour-long quiet window, and its row says `trigger: audit-tip`",
        !!jobD && JSON.stringify(jobD.branches) === JSON.stringify(["(audit-tip)"]) && measuredD === 200
          && ledgerFor(tipD).some((r) => r.result === "green" && r.trigger === "audit-tip"),
        `job=${JSON.stringify(jobD)} measure=${measuredD} rows=${JSON.stringify(ledgerFor(tipD)).slice(0, 300)}`);
      // …and once the helper measured that tip green there is nothing left to queue — which also
      // leaves the queue empty for every module after this one
      const f3 = await tipAsk();
      check("§7f once the tip's full audit is green audit-tip answers queued:false and nothing waits for it",
        measuredD === 200 && f3.status === 200 && f3.b.queued === false && f3.b.state === "seen"
          && (await waitingFor(tipD)).length === 0,
        `measure=${measuredD} job=${JSON.stringify(jobD)} ${f3.status} ${JSON.stringify(f3.b).slice(0, 300)}`);
      // (f2) …AND ON A LANDED TIP (Charge 4 E, 2026-10-12): every land queues a cover of its tip, and a
      // land's cover keeps the quiet window. The door used to count that cover as "already queued" and
      // released nothing — 09feee78 waited from 06:01 although audit-tip came at 06:36. The land's
      // cover is planted the way savePostLandAuditQueue writes it and read back at boot; tipD's green is
      // seconds old, so the hour holds it: WAITING. MUTATION: restore the old `queuedFor` filter of
      // server.ts#deployAuditOf (any cover of the tip) ⇒ "already queued as fleet/e2e-landed", no job ⇒ red.
      commit("server.ts", "// v11b — a tip a land carried");
      const tipL = headNow();
      writeFileSync(`${ROOT}/post-land-audit-queue.json`, JSON.stringify({ [fixGit("rev-parse", "--show-toplevel")]: {
        main: fixGit("symbolic-ref", "--short", "HEAD"), covers: [{ branch: "fleet/e2e-landed", mainAfter: tipL, at: Date.now() }] } }));
      await restartSrv(AUD);
      const heldL = await waitingFor(tipL);
      const jobsHeldL = await auditJobs();
      check("§7f2 setup: a land's cover of the tip is queued and the quiet window holds it — WAITING, nothing offered",
        heldL.length === 1 && heldL[0]?.branch === "fleet/e2e-landed" && jobsHeldL.length === 0,
        `waiting=${JSON.stringify(heldL)} jobs=${JSON.stringify(jobsHeldL)}`);
      const fL = await tipAsk({ sha: tipL });
      const afterL = await waitingFor(tipL);
      const jobL = (await auditJobs())[0];
      const measuredL = jobL ? await measure(jobL.id, 0) : 0;
      check("§7f2 audit-tip on a LANDED tip queues its own (audit-tip) cover beside the land's and the run is offered AT ONCE — RUNNING, row `trigger: audit-tip`",
        fL.status === 200 && fL.b.queued === true && /queued now/.test(fL.b.why ?? "")
          && JSON.stringify(afterL.map((w) => w.branch).sort()) === JSON.stringify(["(audit-tip)", "fleet/e2e-landed"])
          && !!jobL && JSON.stringify([...jobL.branches].sort()) === JSON.stringify(["(audit-tip)", "fleet/e2e-landed"])
          && measuredL === 200 && ledgerFor(tipL).some((r) => r.result === "green" && r.trigger === "audit-tip")
          && (await waitingFor(tipL)).length === 0,
        `${fL.status} ${JSON.stringify(fL.b).slice(0, 300)} waiting=${JSON.stringify(afterL)} job=${JSON.stringify(jobL)} measure=${measuredL}`);

      // (g) GATE-ONLY (owner-Ja 2026-10-09 21:2x): the audit never catches a tip that moves 41 times a
      // day, so a tip whose every land since the youngest GREEN-audited ancestor (tipL, just above)
      // passed a FULL land gate goes out stamped `unaudited: "gate-only"` with that ancestor. Since
      // Charge 3 condition 1 (2026-10-11) it no longer leaves the tip to the cadence: the same request
      // queues the tip's own `(deploy)` audit, released at once — the deploy does not wait for it, the
      // clock never leaves the live tree unmeasured until the night. The notes are written here the way
      // writeLandNote writes them. Every refusal after it keeps TODAY's text, byte for byte.
      // MUTATIONS, one per refusal, each turns its 409 into a 202 over a green anchor below it:
      // drop the red arm of server.ts#deployGateOnlyOf ⇒ (g2); drop its `class` test ⇒ (g3).
      // …and drop the `startedAudit` line of server.ts#deployRun ⇒ (g1)'s audit check is red.
      const gitIn = (...args: string[]): string =>
        spawnSync("git", ["-C", FIX, "-c", "user.email=e2e@local", "-c", "user.name=e2e", ...args], { encoding: "utf8" }).stdout.trim();
      const landNote = (after: string, before: string, cls: string): void => {
        gitIn("notes", "--ref=fleet/land", "add", "-f", "-m", JSON.stringify({
          branch: "e2e/gate-only", base: "main", mainBefore: before, mainAfter: after,
          verify: { cmd: "e2e", ok: true, out: "ALL PASS", at: Date.now(), mainSha: before, class: cls },
          confirmedByHuman: false, at: Date.now() }), after);
      };
      const TODAY_UNSEEN = "tip not audited — no full audit of this tip exists — its audit was queued now, released at once (trigger deploy)";
      const drain = async (): Promise<number> => {
        let n = 0;
        for (const j of await auditJobs()) if (await measure(j.id, 0) === 200) n++;
        return n;
      };
      // (g1) two full-gated lands above the green tipL ⇒ 202, stamped — and the tip's audit queued
      commit("server.ts", "// v12 — landed through a full gate");
      const g1 = headNow();
      landNote(g1, tipL, "full");
      commit("server.ts", "// v13 — landed through a full gate as well");
      const g2 = headNow();
      landNote(g2, g1, "full");
      const g = await deployAsk();
      const queuedOnGate = await waitingFor(g2);
      if (g.status === 202) await rebootAfterDeploy();
      const rowG = await deployRow(g.b.id);
      const gb = g.b as DeployAnswer & { gateOnly?: { ancestor?: string; lands?: string[] } };
      const rg = rowG as (DeployRowX & { gateOnly?: { ancestor?: string; auditAt?: number; lands?: string[] } }) | undefined;
      check("§7g a tip whose lands since the youngest green-audited ancestor all passed a FULL gate deploys without force: 202, `unaudited: gate-only` + the ancestor",
        g.status === 202 && gb.unaudited === "gate-only" && gb.gateOnly?.ancestor === tipL
          && rg?.ok === true && rg.target === g2 && rg.unaudited === "gate-only" && rg.audit === undefined
          && rg.gateOnly?.ancestor === tipL && typeof rg.gateOnly.auditAt === "number"
          && JSON.stringify(rg.gateOnly.lands) === JSON.stringify([g2, g1]),
        `${g.status} ${JSON.stringify(g.b).slice(0, 300)} row=${String(JSON.stringify(rowG)).slice(0, 400)}`);
      // …the audit it started: one (deploy) cover on the tip in the same request, offered at once after
      // the restart, and audit-tip on that tip finds it queued rather than queueing a second
      const auditG2 = await tipAsk({ sha: g2 });
      const jobG2 = (await auditJobs())[0];
      check("§7g …and the gate-only deploy QUEUED THE TIP'S OWN AUDIT in the same request: one (deploy) cover, offered at once, audit-tip finds it queued",
        queuedOnGate.length === 1 && queuedOnGate[0]?.branch === "(deploy)"
          && !!jobG2 && JSON.stringify(jobG2.branches) === JSON.stringify(["(deploy)"])
          && auditG2.b.queued === true && /already queued as \(deploy\)/.test(auditG2.b.why ?? ""),
        `queued=${JSON.stringify(queuedOnGate)} job=${JSON.stringify(jobG2)} audit-tip=${JSON.stringify(auditG2.b).slice(0, 200)}`);
      // (g2) a RED full audit without a verdict on a land in between ⇒ today's 409. The red is that very
      // deploy audit, measured red here.
      const redG2 = jobG2 ? await measure(jobG2.id, 1) : 0;
      commit("server.ts", "// v14 — full-gated, above a red nobody judged");
      const g3 = headNow();
      landNote(g3, g2, "full");
      const h = await deployAsk();
      if (h.status === 202) await rebootAfterDeploy();
      check("§7g a red, unadjudicated full audit between the tip and its green ancestor stays 409 with today's text",
        redG2 === 200 && ledgerFor(g2).some((r) => r.result === "red" && r.trigger === "deploy")
          && h.status === 409 && h.b.reason === TODAY_UNSEEN && h.b.audit?.queued === true && h.b.unaudited === undefined,
        `audit-tip=${JSON.stringify(auditG2.b).slice(0, 160)} red=${redG2} ${h.status} ${JSON.stringify(h.b).slice(0, 300)}`);
      const drainedG3 = await drain(); // g3 is now green-audited: the anchor of the next two
      // (g3) a docs-or-prose gate above that green anchor ⇒ today's 409
      commit("server.ts", "// v15 — landed through the docs chain");
      const g4 = headNow();
      landNote(g4, g3, "docs-or-prose");
      const k = await deployAsk();
      if (k.status === 202) await rebootAfterDeploy();
      check("§7g a docs-or-prose land gate between the tip and its green ancestor stays 409 with today's text",
        drainedG3 === 1 && ledgerFor(g3).some((r) => r.result === "green")
          && k.status === 409 && k.b.reason === TODAY_UNSEEN && k.b.unaudited === undefined,
        `drained=${drainedG3} ${k.status} ${JSON.stringify(k.b).slice(0, 300)}`);
      const drainedG4 = await drain();
      // (g4) a commit no land note carries (a direct commit) ⇒ today's 409
      commit("server.ts", "// v16 — a direct commit, no note");
      const g5 = headNow();
      const m5 = await deployAsk();
      if (m5.status === 202) await rebootAfterDeploy();
      const drainedG5 = await drain();
      check("§7g a commit without a land note above a green ancestor stays 409 with today's text, and the queue is empty after",
        drainedG4 === 1 && m5.status === 409 && m5.b.reason === TODAY_UNSEEN && m5.b.audit?.mainAfter === g5
          && drainedG5 === 1 && (await auditJobs()).length === 0 && (await waitingFor(g5)).length === 0,
        `drained=${drainedG4}/${drainedG5} ${m5.status} ${JSON.stringify(m5.b).slice(0, 300)}`);
      for (const [i, f] of LEDGERS.entries()) {
        const before = ledgersBefore[i];
        if (before === null || before === undefined) rmSync(f, { force: true });
        else writeFileSync(f, before);
      }
      await restartSrv({ FLEET_REPO_DIR: FIX });
    }

    if (priorRepoDir === undefined) delete process.env.FLEET_REPO_DIR;
    else process.env.FLEET_REPO_DIR = priorRepoDir;
    if (priorBuildCmd === undefined) delete process.env.FLEET_DEPLOY_BUILD_CMD;
    else process.env.FLEET_DEPLOY_BUILD_CMD = priorBuildCmd;
    if (receiverId) await post(`/api/slots/${receiverId}/kill`, {});
  }

  // back to the wrapper's own env for every module after this one
  if (priorGitTick === undefined) delete process.env.FLEET_GIT_TICK_MS;
  else process.env.FLEET_GIT_TICK_MS = priorGitTick;
  await restartSrv();
  rmSync(FIX, { recursive: true, force: true });
  check("§4 the real checkout is measurable again after the fixture is gone",
    (await settle((x) => x.deployGap?.bootHead != null)).deployGap?.bootHead != null);
}
