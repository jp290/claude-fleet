// The 🔍 review agent (owner click) and auto-③ (the server running it itself on a done-looking
// lane) — every guard rail asserted as a fact via the stand-in's per-cwd spawn log.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { BASE, REPO, ROOT, stopSrv, check, get, post, paneEnv, reviewRunsFor, lastReviewPromptFor, restartSrv, until, UntilTimeout } from "./harness";
import { MERGE_IDLE_MS, settleForMerge, waitMerge } from "./lane-helpers";
import { DONE_LOOKING_RULES, laneWatchSignal, type LaneSignalView } from "../lane-signals";
import { MODEL_DEFAULTS } from "../model-register";
import type { Ctx } from "./ctx";

export async function run(ctx: Ctx): Promise<void> {
  // --- 🔍 review agent (FLEET_REVIEW_CMD points at a stand-in). Owner-only, click-only,
  // cached on the exact git state. The stand-in appends one line to ./reviewruns per spawn,
  // so "served from the cache" is checked as a FACT (no second spawn), not inferred from the
  // payload. Its answer is deliberately worst-last and carries one uncited claim — the server
  // must rank by impact and drop the finding that cites no line. ---
  {
    interface RvFinding { title: string; file: string; line: number | null; impact: string; cost: string; basis: string }
    const rv = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    // spawns are counted FOR THIS LANE (the stand-in logs its cwd): auto-③ reviews other
    // done-looking lanes on its own schedule, so a global count would race
    const reviewRuns = (): number => reviewRunsFor(rv.cwd);
    // a lane with BOTH a committed change (base...HEAD) and uncommitted work — the review's scope
    await Bun.write(`${rv.cwd}/review-target.txt`, "line one\n");
    spawnSync("git", ["-C", rv.cwd, "add", "review-target.txt"]);
    spawnSync("git", ["-C", rv.cwd, "commit", "-qm", "lane change to review"]);
    await Bun.write(`${rv.cwd}/review-dirty.txt`, "uncommitted\n");
    const runs0 = reviewRuns();
    const rv0 = (await (await get(`/api/slots/${rv.slot}/review`)).json()) as { cached: boolean; findings?: unknown };
    check("review GET before any run → cache miss", rv0.cached === false && rv0.findings === undefined, JSON.stringify(rv0));
    check("review GET never spawns the agent", reviewRuns() === runs0, `${reviewRuns()} vs ${runs0}`);
    const rv1res = await post(`/api/slots/${rv.slot}/review`, {});
    const rv1 = (await rv1res.json()) as { findings: RvFinding[]; notes: string; scope: string;
      cached: boolean; raw: boolean; head: string | null };
    check("review POST returns findings through the stand-in",
      rv1res.ok && rv1.raw === false && rv1.cached === false, JSON.stringify(rv1).slice(0, 160));
    check("review spawned the agent exactly once", reviewRuns() === runs0 + 1, `${reviewRuns()} vs ${runs0}`);
    check("review ranks findings by impact, worst first",
      rv1.findings.map((f) => f.impact).join(",") === "high,low", JSON.stringify(rv1.findings.map((f) => f.impact)));
    check("review drops a finding that cites no line",
      rv1.findings.length === 2 && !rv1.findings.some((f) => f.title === "uncited claim"), JSON.stringify(rv1.findings));
    check("every finding cites file:line and states cost + basis",
      rv1.findings.every((f) => !!f.file && typeof f.line === "number" && !!f.cost
        && (f.basis === "verified" || f.basis === "inferred")), JSON.stringify(rv1.findings));
    check("review reports its scope and what it could not check",
      rv1.scope.includes("lane") && rv1.notes === "diff truncated", `${rv1.scope} | ${rv1.notes}`);
    check("review pins the git state it ran on", /^[0-9a-f]{40}$/.test(rv1.head ?? ""), String(rv1.head));
    const rv2 = (await (await post(`/api/slots/${rv.slot}/review`, {})).json()) as { cached: boolean; findings: RvFinding[] };
    check("second review POST on an unchanged tree is a cache hit",
      rv2.cached === true && rv2.findings.length === 2, JSON.stringify(rv2).slice(0, 120));
    check("cache hit served without a second spawn", reviewRuns() === runs0 + 1, `${reviewRuns()} vs ${runs0}`);
    const rv3 = (await (await get(`/api/slots/${rv.slot}/review`)).json()) as { cached: boolean; stale: boolean };
    check("review GET now serves the cache", rv3.cached === true && rv3.stale === false, JSON.stringify(rv3));
    // an inactive slot — derived, not hardcoded: by this point in the suite the low slot ids
    // are held by lanes the earlier blocks opened
    const idle = ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
      .slots.find((x) => x.cwd === null);
    check("review rejects an inactive slot",
      !!idle && (await post(`/api/slots/${idle.id}/review`, {})).status === 400, JSON.stringify(idle));
    // owner-only: the guest share surface has no review endpoint at all
    const gRev = await fetch(BASE + `/s/${ctx.shIntId}/review`, { headers: { cookie: ctx.shICookie } });
    check("guest share has no review endpoint", !gRev.ok && gRev.status !== 200, String(gRev.status));
    const gRevPost = await fetch(BASE + `/s/${ctx.shIntId}/review`, { method: "POST", headers: { cookie: ctx.shICookie } });
    check("guest share cannot POST a review either", !gRevPost.ok && gRevPost.status !== 200, String(gRevPost.status));
    // a recycled slot must never serve the previous session's review (a leaked entry would come
    // back as cached:true/stale:true on the new lane's first GET)
    await post(`/api/slots/${rv.slot}/kill`, {});
    const rvNew = await post(`/api/slots/${rv.slot}/open-worktree`, { repo: REPO, branch: "e2e-review-recycle" });
    const rvNewBody = await rvNew.text();
    check("recycled slot re-opens a fresh lane", rvNew.ok, rvNewBody);
    let rvNewCwd = "";
    try { rvNewCwd = (JSON.parse(rvNewBody) as { cwd?: string }).cwd ?? ""; } catch { /* asserted above */ }
    const rvAfter = (await (await get(`/api/slots/${rv.slot}/review`)).json()) as { cached: boolean; findings?: unknown };
    check("recycled slot does not serve the previous session's review",
      rvAfter.cached === false && rvAfter.findings === undefined, JSON.stringify(rvAfter));
    // a lane with nothing changed answers without spending a model call at all
    const rvEmpty = (await (await post(`/api/slots/${rv.slot}/review`, {})).json()) as { findings: RvFinding[]; notes: string };
    check("empty diff answers with no findings and no spawn",
      rvEmpty.findings.length === 0 && reviewRunsFor(rvNewCwd) === 0,
      `${JSON.stringify(rvEmpty.notes)} runs=${reviewRunsFor(rvNewCwd)}`);
    await post(`/api/slots/${rv.slot}/kill`, {});
  }

  // --- context delivery ("[Zitat entfernt]", 2026-07-29): the most-changed files that
  // existed BEFORE the lane touched them ride the prompt in full; everything the server declines
  // to include is NAMED. Asserted against the prompt the stand-in actually received — the only
  // place the built prompt is observable. Four cases, each a distinct guard:
  //   M ride-along · A excluded · symlink skipped unread (the .env canary) · oversize named. ---
  {
    const cx = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    // M: modify the LAST line region of a 24-line seed file — line 1 is outside any diff context
    // window, so finding it in the prompt proves the FULL file rode, not just the hunks
    spawnSync("sh", ["-c", `echo ctxmod-appended >> '${cx.cwd}/ctx-mod.txt'`]);
    // A: lane-authored file — its whole story is already in the diff; must NOT ride as context
    await Bun.write(`${cx.cwd}/ctx-added.txt`, "brand new lane file\n");
    // T: replace a tracked file with a symlink at the lane's own copied-in .env — the guard must
    // see the symlink via lstat and skip it UNREAD, or the canary leaks into a displayable prompt
    spawnSync("sh", ["-c", `rm '${cx.cwd}/ctx-linked.txt' && ln -s '${cx.cwd}/.env' '${cx.cwd}/ctx-linked.txt'`]);
    // M but oversized (~36KB seed > REVIEW_CONTEXT_FILE_CAP): named, content absent
    spawnSync("sh", ["-c", `echo ctxbig-appended >> '${cx.cwd}/ctx-big.txt'`]);
    spawnSync("git", ["-C", cx.cwd, "add", "-A"]);
    spawnSync("git", ["-C", cx.cwd, "commit", "-qm", "context-delivery fixtures"]);
    const cxRes = await post(`/api/slots/${cx.slot}/review`, {});
    check("context: review runs on the fixture lane", cxRes.ok, String(cxRes.status));
    const p = lastReviewPromptFor(cx.cwd);
    check("context: the stand-in captured this lane's prompt", p.length > 0, `len=${p.length}`);
    check("context: a modified pre-existing file rides IN FULL — a line no diff hunk carries is present",
      p.includes("## full current files") && p.includes("ctx-mod.txt (") && p.includes("ctxmod-1\nctxmod-2"),
      p.slice(p.indexOf("## full current files"), p.indexOf("## full current files") + 200));
    check("context: a lane-authored file is NOT re-delivered as context",
      !p.includes("--- ctx-added.txt ("), "found a context block for the A-status file");
    check("context: a symlink is skipped unread — named, and the .env canary is absent",
      p.includes("ctx-linked.txt — omitted (symlink") && !p.includes("SECRET=1"),
      p.includes("SECRET=1") ? "CANARY LEAKED" : "no symlink omission marker");
    check("context: an oversized file is named, its content absent",
      p.includes("ctx-big.txt — omitted (too large") && !p.includes("ctxbig-2000"),
      p.slice(0, 0) || "marker or absence failed");
    check("context: the basis contract admits full-file grounding",
      p.includes("the diff or a provided full file"), "contract line missing");
    await post(`/api/slots/${cx.slot}/kill`, {});
  }

  // --- auto-③ (docs/perception-layer.md §4): the server runs the reviewer ITSELF on a lane that
  // has gone done-looking, so findings exist before the owner looks. Advisory: nothing reads the
  // result to decide anything. The guard rails are the design, so each is asserted as a FACT via
  // the stand-in's per-cwd spawn log — lanes only, never ⚙ steward, at most one spawn per git
  // state. The harness shrinks the idle gate (FLEET_AUTO_REVIEW_IDLE_MS) and the tick
  // (FLEET_AUTO_REVIEW_MS) so this is observable inside the suite's budget. ---
  {
    // (A) the subject: a lane that commits, then goes quiet — clean tree, ahead of its base
    const ar = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${ar.cwd}/auto-review.txt`, "work the server should review by itself\n");
    spawnSync("git", ["-C", ar.cwd, "add", "auto-review.txt"]);
    spawnSync("git", ["-C", ar.cwd, "commit", "-qm", "auto-review lane work"]);
    // (B) an identical lane wearing the ⚙ steward label — a planning pane's diff is not lane work
    const as = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    await Bun.write(`${as.cwd}/steward-side.txt`, "planning pane, not lane work\n");
    spawnSync("git", ["-C", as.cwd, "add", "steward-side.txt"]);
    spawnSync("git", ["-C", as.cwd, "commit", "-qm", "steward-labelled lane work"]);
    await post(`/api/slots/${as.slot}/rename`, { label: "⚙ steward" });
    // (C) a NON-lane slot that otherwise satisfies every clause: a clone with an upstream, one
    // commit ahead, clean tree. No worktree → no lane diff to review, so ③ must never fire.
    const plainRepo = `${REPO}.autoplain`;
    spawnSync("git", ["clone", "-q", REPO, plainRepo]);
    spawnSync("git", ["-C", plainRepo, "config", "user.email", "t@t"]);
    spawnSync("git", ["-C", plainRepo, "config", "user.name", "t"]);
    await Bun.write(`${plainRepo}/plain.txt`, "ahead of origin\n");
    spawnSync("git", ["-C", plainRepo, "add", "plain.txt"]);
    spawnSync("git", ["-C", plainRepo, "commit", "-qm", "plain slot work"]);
    const freeSlot = ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
      .slots.find((x) => x.cwd === null);
    const openPlain = freeSlot ? await post(`/api/slots/${freeSlot.id}/open`, { cwd: plainRepo }) : null;
    check("auto-③ setup: a non-lane slot sits on a clean repo one commit ahead of its upstream",
      !!openPlain?.ok, `${freeSlot?.id} ${openPlain?.status}`);

    // the git fact cache refreshes on the 10s tickGit, so the first auto-③ can only land after it
    let arCached = false;
    try {
      arCached = await until(async () =>
        ((await (await get(`/api/slots/${ar.slot}/review`)).json()) as { cached: boolean }).cached === true,
      { timeoutMs: 40_000, stepMs: 1000, what: `auto-③ cache to hold for ${ar.cwd}` });
    } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
    check("auto-③ reviewed the done-looking lane with no owner click at all", arCached,
      `runs=${reviewRunsFor(ar.cwd)}`);
    check("auto-③ spawned the reviewer exactly once for that git state", reviewRunsFor(ar.cwd) === 1,
      String(reviewRunsFor(ar.cwd)));
    // the served predicate agrees with what the trigger did — same function, one source.
    // doneLooking rides on the steward view, which is steward-token-scoped (owner token → 403).
    const svTok = ((await (await get("/api/steward/token")).json()) as { token: string }).token;
    const sv = (await (await fetch(BASE + "/api/steward/sessions",
      { headers: { authorization: `Bearer ${svTok}` } })).json()) as
      { slots: { id: number; doneLooking: boolean; doneLookingSince: number | null }[] };
    const dl = (id: number): boolean | undefined => sv.slots.find((x) => x.id === id)?.doneLooking;
    const dls = (id: number): number | null | undefined => sv.slots.find((x) => x.id === id)?.doneLookingSince;
    check("done-looking is served as a fact: true for the lane, false for ⚙ steward and the non-lane slot",
      dl(ar.slot) === true && dl(as.slot) === false && dl(freeSlot?.id ?? -1) === false,
      JSON.stringify({ lane: dl(ar.slot), steward: dl(as.slot), plain: dl(freeSlot?.id ?? -1) }));
    // tier 2 rides alongside: a timestamp in the past for the lane the trigger fired on, null for
    // the slots the predicate does not classify at all
    check("done-looking-since is served next to it: a past timestamp for the lane, null for ⚙ steward / non-lane",
      typeof dls(ar.slot) === "number" && (dls(ar.slot) as number) <= Date.now()
      && dls(as.slot) === null && dls(freeSlot?.id ?? -1) === null,
      JSON.stringify({ lane: dls(ar.slot), steward: dls(as.slot), plain: dls(freeSlot?.id ?? -1) }));
    // several more ticks on an UNCHANGED tree: the cache key, not a timer, decides
    await Bun.sleep(5000);
    check("auto-③ does not spawn again while the git state is unchanged", reviewRunsFor(ar.cwd) === 1,
      String(reviewRunsFor(ar.cwd)));
    check("auto-③ never runs on the ⚙ steward slot", reviewRunsFor(as.cwd) === 0, String(reviewRunsFor(as.cwd)));
    check("auto-③ never runs on a non-lane slot", reviewRunsFor(plainRepo) === 0, String(reviewRunsFor(plainRepo)));

    // (D) the terminal outcome row carries the review AND whether it described what ended up here:
    // killed straight away → the auto-review's key still matches the tree it ran on
    await post(`/api/slots/${ar.slot}/kill`, {});
    const arRec = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
      { outcomes: { branch: string | null; review?: { state?: string; findings?: unknown[]; head?: string | null } }[] })
      .outcomes.find((o) => o.branch === ar.branch);
    check("outcome row of an auto-reviewed lane carries the review with state:covered",
      arRec?.review?.state === "covered" && (arRec.review.findings?.length ?? 0) === 2
      && /^[0-9a-f]{40}$/.test(arRec.review.head ?? ""), JSON.stringify(arRec?.review ?? null).slice(0, 200));
    await post(`/api/slots/${as.slot}/kill`, {});
    if (freeSlot) await post(`/api/slots/${freeSlot.id}/kill`, {});

    // (E) IDENTITY: a review that finishes AFTER its slot was recycled must not be filed under the
    // lane that now holds the slot. killSlot clears the cache, but the write happens later — so the
    // job freezes {cwd, branch, key} at start and re-checks them before writing. Same bug class as
    // the mergeInflight identity check. Also asserts the honest terminal state for a lane that ends
    // WHILE a review runs: "inflight" — not awaited (a land must not block on an advisory agent),
    // not collapsed into "none".
    const ctl = REPO.replace(/\/[^/]+$/, "");
    await Bun.write(`${ctl}/reviewdelay`, "6"); // the stand-in stays in flight for 6s
    const idl = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${idl.cwd}/identity.txt`, "reviewed while the slot gets recycled\n");
    spawnSync("git", ["-C", idl.cwd, "add", "identity.txt"]);
    spawnSync("git", ["-C", idl.cwd, "commit", "-qm", "identity-case lane work"]);
    // deliberately NOT awaited here — it is still running below. Settled into a value at once, so a
    // transport error while it waits is a red row further down, never an unhandled rejection
    const idlFirst = post(`/api/slots/${idl.slot}/review`, {}).then(
      async (r) => ({ status: r.status, body: (await r.json().catch(() => null)) as { findings?: unknown } | null }),
      (e: unknown) => ({ status: 0, body: { error: e instanceof Error ? e.message : String(e) } as { findings?: unknown } }));
    // the reviewer RUNNING is the fact the fixed 1.5 s paced: the kill below must land while the
    // job is in flight, and the stand-in appends its cwd at spawn (reviewdelay=6 s keeps it there)
    try {
      await until(() => reviewRunsFor(idl.cwd) > 0,
        { timeoutMs: 15_000, stepMs: 100, what: `the reviewer for ${idl.cwd} to spawn` });
    } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
    await post(`/api/slots/${idl.slot}/kill`, {}); // recycle the slot out from under the running review
    const idlRec = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
      { outcomes: { branch: string | null; review?: { state: string } }[] })
      .outcomes.find((o) => o.branch === idl.branch);
    check("outcome: a lane that ends while a review is running records review.state \"inflight\"",
      idlRec?.review?.state === "inflight", JSON.stringify(idlRec?.review ?? null));
    const idlNew = (await (await post(`/api/slots/${idl.slot}/open-worktree`,
      { repo: REPO, branch: "e2e-review-identity" })).json()) as { cwd?: string };
    // the completion barrier is the first POST's own answer, not a clock: server.ts#reviewResponse
    // answers only after `await job.p`, and job.p (server.ts#startReview) is the chain whose .then
    // holds the cache write under test. A fixed sleep read the cache BEFORE a slower review reached
    // that write, so a misfiling server passed; this wait lasts exactly as long as the review does.
    // A review that FAILED never reached the write either — that is a fixture miss, and says so.
    const idlFirstRes = await idlFirst;
    check("identity-case fixture: the recycled slot's first review ran to completion before the cache is read",
      idlFirstRes.status === 200 && Array.isArray(idlFirstRes.body?.findings),
      `${idlFirstRes.status} ${JSON.stringify(idlFirstRes.body).slice(0, 160)}`);
    const idlAfter = (await (await get(`/api/slots/${idl.slot}/review`)).json()) as { cached: boolean };
    check("a review completing after a slot recycle is NOT filed under the new lane",
      idlAfter.cached === false, `${JSON.stringify(idlAfter)} newCwd=${idlNew.cwd}`);
    await post(`/api/slots/${idl.slot}/kill`, {});
    await Bun.write(`${ctl}/reviewdelay`, "0");

    // (F) A FAILED review is a NON-EVENT: the predicate is level-triggered (a finished lane stays
    // idle+clean+ahead forever), so without a per-git-state attempt cap a broken reviewer would
    // spawn a fresh agent every tick, on every done-looking lane at once. Exactly one attempt.
    await Bun.write(`${ctl}/reviewfail`, "1");
    const fl = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    await Bun.write(`${fl.cwd}/failing.txt`, "the reviewer will fail on this\n");
    spawnSync("git", ["-C", fl.cwd, "add", "failing.txt"]);
    spawnSync("git", ["-C", fl.cwd, "commit", "-qm", "failing-review lane work"]);
    for (let i = 0; i < 30 && reviewRunsFor(fl.cwd) === 0; i++) await Bun.sleep(1000);
    await Bun.sleep(6000); // several more auto ticks on the SAME unchanged git state
    check("auto-③ attempts a failing review exactly once per git state (no retry storm)",
      reviewRunsFor(fl.cwd) === 1, String(reviewRunsFor(fl.cwd)));
    const flGet = (await (await get(`/api/slots/${fl.slot}/review`)).json()) as { cached: boolean };
    check("a failed auto-③ caches nothing and changes no state", flGet.cached === false, JSON.stringify(flGet));
    await post(`/api/slots/${fl.slot}/kill`, {});
    spawnSync("rm", ["-f", `${ctl}/reviewfail`]);
  }

  // --- (G) AN UNKNOWN FACT IS NOT PERMISSION TO FIRE. The trigger reads CACHED facts
  // (laneSignalView: gitInfo/aliveInfo/gitOpInfo + lastOutput). killSlot leaves gitInfo behind for
  // tickGit's `if (!s.cwd)` branch to reap up to 10s later and resets lastOutput to 0, so a slot
  // recycled inside that window used to serve the PREVIOUS lane's {dirty:0, ahead:N} — and since
  // tickGit refreshes alive/gitOp BEFORE gitInfo within one pass, a brand-new EMPTY lane could
  // read done-looking mid-tick and get an auto-③ that reviewed a diff which does not exist yet
  // ("no code changes in scope"). That review then surfaced on the lane's outcome row as
  // state:"superseded" — the intermittent failure signature. openSlot now drops gitInfo too.
  // Asserted on the FACT, not on the rare mid-tick window: the recycled slot must never serve the
  // donor's git reading. Both post-fix answers are named exactly (absent, or the NEW lane's own
  // zero-ahead reading), so a tick landing between the open and the read cannot make it flap —
  // while the pre-fix answer (the donor's branch, one commit ahead) fails either way. ---
  {
    const svTok = ((await (await get("/api/steward/token")).json()) as { token: string }).token;
    type SvGit = { branch: string; dirty: number; ahead: number } | null;
    const svGit = async (slot: number): Promise<SvGit | undefined> =>
      ((await (await fetch(BASE + "/api/steward/sessions",
        { headers: { authorization: `Bearer ${svTok}` } })).json()) as { slots: { id: number; git: SvGit }[] })
        .slots.find((x) => x.id === slot)?.git;

    const donor = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${donor.cwd}/donor.txt`, "one commit, so the cached reading is distinguishable\n");
    spawnSync("git", ["-C", donor.cwd, "add", "donor.txt"]);
    spawnSync("git", ["-C", donor.cwd, "commit", "-qm", "recycle-guard donor work"]);
    // non-tautology guard: without a CACHED clean+ahead reading for this slot there would be
    // nothing for the recycled lane to inherit, and the assertion below would pass vacuously
    let donorGit: SvGit | undefined;
    for (let i = 0; i < 60; i++) {
      donorGit = await svGit(donor.slot);
      if (donorGit?.ahead === 1 && donorGit.dirty === 0) break;
      await Bun.sleep(500);
    }
    check("recycle guard setup: the donor lane's git facts are CACHED as clean + 1 ahead (non-tautology guard)",
      donorGit?.ahead === 1 && donorGit?.dirty === 0 && donorGit?.branch === donor.branch, JSON.stringify(donorGit));

    await post(`/api/slots/${donor.slot}/kill`, {}); // killSlot leaves gitInfo for the next tick to reap
    const rcBranch = "e2e-recycle-facts";
    const rcOpen = await post(`/api/slots/${donor.slot}/open-worktree`, { repo: REPO, branch: rcBranch });
    const rcCwd = ((await rcOpen.json()) as { cwd?: string }).cwd ?? "";
    const rcGit = await svGit(donor.slot);
    check("a recycled slot never serves the PREVIOUS lane's git facts (unknown, or the new lane's own — never inherited)",
      rcOpen.ok && rcGit?.branch !== donor.branch && (rcGit == null || (rcGit.branch === rcBranch && rcGit.ahead === 0)),
      `${JSON.stringify(rcGit)} donor=${donor.branch}`);
    // …and the harm that reading caused: an auto-③ filed against a lane with nothing in it yet
    await Bun.sleep(4000); // several auto-③ ticks (FLEET_AUTO_REVIEW_MS=1000 here)
    const rcRev = (await (await get(`/api/slots/${donor.slot}/review`)).json()) as { cached: boolean };
    check("auto-③ never reviews a freshly recycled, still-empty lane (no phantom 'no code changes' review)",
      reviewRunsFor(rcCwd) === 0 && rcRev.cached === false, `runs=${reviewRunsFor(rcCwd)} ${JSON.stringify(rcRev)}`);
    await post(`/api/slots/${donor.slot}/kill`, {});
  }

  // --- (G2) `stalled` SERVED AS A FACT (briefs/lane-stalled-fact.md) — section G's polarity twin.
  // G proves an unknown fact never becomes permission to ACT; this proves the same discipline for a
  // fact that is an ACCUSATION. The state has no other word in the fleet: a lane that is alive, has
  // committed nothing and has stopped cannot be done-looking by construction (that needs ahead>0),
  // so before this it read as healthy-running while it held a dispatcher slot shut.
  // Nothing acts on this — there is no tick, no kill, no nudge behind it. What is asserted here is
  // exactly that it is COMPUTED and SERVED, on the right slots and on no others. The harness shrinks
  // FLEET_STALLED_IDLE_MS (30 min in production) so the clock is observable inside the budget. ---
  {
    const svTok = ((await (await get("/api/steward/token")).json()) as { token: string }).token;
    type SvSlot = { id: number; stalled: boolean; stalledSince: number | null; doneLooking: boolean;
      observed: boolean; lastOutput: number; git?: { ahead: number } | null };
    const svAll = async (): Promise<SvSlot[]> =>
      ((await (await fetch(BASE + "/api/steward/sessions",
        { headers: { authorization: `Bearer ${svTok}` } })).json()) as { slots: SvSlot[] }).slots;
    const svSlot = async (slot: number): Promise<SvSlot | undefined> =>
      (await svAll()).find((x) => x.id === slot);
    // …and the OWNER poll, the route this fact was lifted onto on 2026-09-17. Both keys are OPTIONAL
    // on purpose: they are omitted when there is nothing to say (server.ts#stalledFacts and the row
    // literal), so `undefined` here is the served answer "not known to be stalled", not a gap.
    type PollSlot = { id: number; stalled?: boolean; stalledSince?: number };
    const pollSlot = async (slot: number): Promise<PollSlot | undefined> =>
      ((await (await get("/api/sessions")).json()) as { slots: PollSlot[] }).slots.find((x) => x.id === slot);

    // (a) the subject: a lane that never commits anything and simply goes quiet
    const sl = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    // (b) the same state wearing the ⚙ steward label — a planning pane is not a stalled lane
    const ss = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    await post(`/api/slots/${ss.slot}/rename`, { label: "⚙ steward" });
    // (c) a NON-lane slot in the same shape: a plain clone, clean, nothing ahead, no worktree
    const stalledPlain = `${REPO}.stalledplain`;
    spawnSync("git", ["clone", "-q", REPO, stalledPlain]);
    const freeStalled = ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] })
      .slots.find((x) => x.cwd === null);
    const openStalled = freeStalled ? await post(`/api/slots/${freeStalled.id}/open`, { cwd: stalledPlain }) : null;
    check("stalled setup: a non-lane slot sits on a clean clone with nothing ahead", !!openStalled?.ok,
      `${freeStalled?.id} ${openStalled?.status}`);

    // EVERY pane here must SPEAK before it falls silent, or the fixture tests nothing: this harness
    // runs FLEET_CMD=true, so a freshly opened pane emits no bytes at all and `lastOutput` stays 0 —
    // which is exactly the "never observed" state the predicate refuses to accuse (measured: the
    // first version of this block failed here, with observed:false and idleMs 1.79e12). A real lane
    // paints within a second of spawning; the probe reproduces that, and only then does going quiet
    // mean what the fact says it means. paneEnv is the sanctioned way to make a pane render — it
    // retries send-keys until the marked line appears.
    // A RENDERED PANE IS NOT AN OBSERVED PANE, and that gap is why this is a loop and not a probe:
    // ensureSlot sets `quietUntil = now + 1500` when it starts piping, and poll() streams output
    // inside that window WITHOUT stamping lastOutput — the repaint tmux just caused is not the
    // session doing work (server.ts, both lines). A probe fired inside the window therefore renders,
    // satisfies paneEnv, and still leaves lastOutput at 0. The shape that loses is one probe behind
    // a fixed sleep: each pane's window starts at ITS OWN open, so under machine load the single
    // probe is still inside it, `observed` never flips, and the poll below — which waits on
    // `stalled`, a predicate `observed` gates — spins out and reports the setup failure four times
    // over. That is the sixth flake family, ~4-5 % of runs (docs/verify-tiering.md §11.2c).
    // So: re-fire the probe PER ROUND, and take the exit condition from the SERVER's view
    // (observed/lastOutput), never from paneEnv's return value. The bound is an upper limit, not the
    // load-bearing wait — reaching it fails the named setup check instead of running the rest of the
    // block against a pane that never spoke.
    const panes = [sl.slot, ss.slot, ...(freeStalled ? [freeStalled.id] : [])];
    const spoke: number[] = [];
    const rendered: number[] = [];
    const spokeBy = Date.now() + 60_000;
    while (spoke.length < panes.length && Date.now() < spokeBy) {
      for (const target of panes) {
        if (spoke.includes(target)) continue; // an observed pane is left alone: its idle clock runs now
        if ((await paneEnv(`s${target}`, "HOME", 5_000)) !== null && !rendered.includes(target)) rendered.push(target);
      }
      for (const v of await svAll())
        if (panes.includes(v.id) && !spoke.includes(v.id) && v.observed === true && v.lastOutput > 0) spoke.push(v.id);
      if (spoke.length < panes.length) await Bun.sleep(500);
    }
    check("stalled setup: every pane in this block produced output before going quiet",
      spoke.length === panes.length, `observed=[${spoke}] rendered=[${rendered}] of [${panes}]`);

    // the git facts ride the 10s tickGit, and the idle clock is the shrunk threshold on top
    let slView: SvSlot | undefined;
    try {
      await until(async () => { slView = await svSlot(sl.slot); return slView?.stalled === true; },
        { timeoutMs: 40_000, stepMs: 1000, what: `slot s${sl.slot} to serve stalled:true` });
    } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
    // non-tautology guard first: name the precondition, so a silent pane fails as a SETUP problem
    // rather than looking like the predicate is broken
    check("stalled setup: the lane's output was observed, so idle means idle and not 'never spoke'",
      slView?.observed === true && (slView?.lastOutput ?? 0) > 0,
      JSON.stringify({ observed: slView?.observed, lastOutput: slView?.lastOutput }));
    check("stalled is served as a fact for a lane that is alive, has committed nothing, and went quiet",
      slView?.stalled === true, JSON.stringify(slView));
    // the mutual exclusion the clause lists guarantee, observed on the live server rather than in a
    // fixture: this lane has nothing to review, so the other predicate must be silent about it
    check("a stalled lane is NOT done-looking — the two predicates never both hold",
      slView?.stalled === true && slView?.doneLooking === false, JSON.stringify(slView));
    check("stalled-since is served next to it as a past timestamp, not a boolean's shadow",
      typeof slView?.stalledSince === "number" && (slView.stalledSince as number) <= Date.now(),
      JSON.stringify(slView?.stalledSince));
    // THE CARRIER (2026-09-17). A fact whose only stated purpose is being SEEN had exactly one
    // route, and that route needs FLEET_STEWARD_TOKEN, which a pane gets only while it is labelled
    // `⚙ steward` — there was none, so nobody could look. It now also rides the owner poll, which
    // every MAIN and the board already read. Read here, immediately after the steward view above and
    // on a pane that is not moving: ONE derivation (server.ts#stalledFacts) served on two routes
    // must never be able to answer differently about the same lane in the same state.
    const pollStalled = await pollSlot(sl.slot);
    check("the stalled lane is visible as `stalled` on the OWNER poll, not only on the steward route",
      pollStalled?.stalled === true, JSON.stringify(pollStalled));
    check("the owner poll carries the timestamp tier beside it, as a past timestamp",
      typeof pollStalled?.stalledSince === "number" && (pollStalled.stalledSince as number) <= Date.now(),
      JSON.stringify(pollStalled));
    // the two exclusions, read at the same instant as the positive case above
    const ssView = await svSlot(ss.slot);
    const plainView = freeStalled ? await svSlot(freeStalled.id) : undefined;
    check("stalled is never claimed about ⚙ steward or a non-lane slot, and neither is stalled-since",
      ssView?.stalled === false && ssView?.stalledSince === null
      && plainView?.stalled === false && plainView?.stalledSince === null,
      JSON.stringify({ steward: ssView, plain: plainView }));
    // the same two exclusions on the poll, where "false" is spelled as ABSENCE — the data-saver rule
    // `harness`/`effort` follow. Both rows must still BE in the payload: a missing key is the answer,
    // a missing row would mean this check measured nothing.
    const pollSteward = await pollSlot(ss.slot);
    const pollPlain = freeStalled ? await pollSlot(freeStalled.id) : undefined;
    check("the owner poll claims stalled about neither ⚙ steward nor a non-lane slot — the key is absent, which reads as false",
      !!pollSteward && pollSteward.stalled === undefined && pollSteward.stalledSince === undefined
      && !!pollPlain && pollPlain.stalled === undefined && pollPlain.stalledSince === undefined,
      JSON.stringify({ steward: pollSteward, plain: pollPlain }));

    // (d) THE FACT IS LEVEL-TRIGGERED, NOT LATCHED: the moment the lane has something to show, it is
    // done-looking's business again and this fact must go quiet by itself. A `stalled` that stuck
    // once set would accuse a lane that had gone back to work.
    await Bun.write(`${sl.cwd}/unstalled.txt`, "the lane commits, so it is no longer empty\n");
    spawnSync("git", ["-C", sl.cwd, "add", "unstalled.txt"]);
    spawnSync("git", ["-C", sl.cwd, "commit", "-qm", "the stalled lane produces work"]);
    let after: SvSlot | undefined;
    try {
      // wait for what the check reads, not for half of it: `stalled` alone also goes false on fresh
      // pane output (its clock clause) before Fleet's git read has seen the commit, and then
      // `stalledSince` is still set and the poll below still says stalled (lauf 3 on 27eb9e73c,
      // idleMs 91, git.ahead 0). `stalledSince` turns null only once a non-clock clause fails.
      // The clause meant here is the commit (`git.ahead > 0`), not a dead pane or a failed git read.
      await until(async () => {
        after = await svSlot(sl.slot);
        return after?.stalled === false && after?.stalledSince === null && (after?.git?.ahead ?? 0) > 0;
      },
        { timeoutMs: 40_000, stepMs: 1000, what: `slot s${sl.slot} to clear stalled` });
    } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
    check("stalled clears itself once the lane has committed something (level-triggered, never latched)",
      after?.stalled === false && after?.stalledSince === null && (after?.git?.ahead ?? 0) > 0, JSON.stringify(after));
    // the SECOND half of the carrier proof, and the one that keeps the first from being a payload
    // that simply always says `stalled`: the same lane one commit later violates the `git.ahead===0`
    // clause, and the poll must drop BOTH keys for it while the row itself stays.
    const pollAfter = await pollSlot(sl.slot);
    check("a lane that violates a stalled clause (ahead>0) carries neither key on the owner poll",
      !!pollAfter && pollAfter.stalled === undefined && pollAfter.stalledSince === undefined,
      JSON.stringify(pollAfter));

    await post(`/api/slots/${sl.slot}/kill`, {});
    await post(`/api/slots/${ss.slot}/kill`, {});
    if (freeStalled) await post(`/api/slots/${freeStalled.id}/kill`, {});
    spawnSync("rm", ["-rf", stalledPlain]);
  }

  // --- (H) A FAILED GIT READ IS NOT "NOTHING TO REVIEW". runReview reads the lane's diff with two
  // git calls; both used to collapse a NON-ZERO EXIT into the same value as a genuinely empty diff
  // (`committed`/`uncommitted` stay ""), and the empty-tree early return then answered a fully
  // successful, non-raw, EMPTY review — byte-identical to a real clean one. startReview caches it,
  // and outcomeReview files it on the lane's row as `superseded` coverage. So one transient git
  // failure permanently records "reviewed, nothing found" about a lane nobody reviewed.
  // That is this suite's known intermittent signature (section G's comment) reached by a SECOND
  // route: G fixed the phantom TRIGGER (a recycled slot's stale git facts); this is the phantom
  // PAYLOAD, and it needs no race at all — any failing read does it.
  // Made deterministic by breaking exactly the ref the lane recorded as its base, AFTER the lane
  // has committed real work: `git diff <base>...HEAD` then exits non-zero on a clean tree with a
  // real diff, which is the observed failure's fingerprint (fallback scope + dirty:0 + a resolvable
  // base at kill time). Own repo — renaming the shared REPO's branch would break later sections.
  {
    const hbRepo = `${REPO}.reviewbase`;
    spawnSync("git", ["init", "-q", "-b", "main", hbRepo]);
    spawnSync("git", ["-C", hbRepo, "config", "user.email", "t@t"]);
    spawnSync("git", ["-C", hbRepo, "config", "user.name", "t"]);
    spawnSync("git", ["-C", hbRepo, "config", "commit.gpgsign", "false"]);
    await Bun.write(`${hbRepo}/seed.txt`, "seed\n");
    spawnSync("git", ["-C", hbRepo, "add", "seed.txt"]);
    spawnSync("git", ["-C", hbRepo, "commit", "-qm", "seed"]);
    const hb = (await (await post("/api/lanes", { repo: hbRepo })).json()) as { slot: number; cwd: string; branch: string };
    await Bun.write(`${hb.cwd}/real-work.txt`, "real committed work the reviewer must not call empty\n");
    spawnSync("git", ["-C", hb.cwd, "add", "real-work.txt"]);
    for (let i = 0; i < 12; i++) {
      spawnSync("git", ["-C", hb.cwd, "commit", "-qm", "reviewbase lane work"]);
      if (spawnSync("git", ["-C", hb.cwd, "log", "--oneline", "-1"]).stdout.toString().includes("reviewbase lane work")) break;
      await Bun.sleep(300);
    }
    // the lane recorded base "main" at creation; rename it so that ONE read fails while the tree
    // itself stays clean and its diff stays real
    spawnSync("git", ["-C", hbRepo, "branch", "-m", "main", "gone-main"]);
    const hbRunsBefore = reviewRunsFor(hb.cwd);
    const hbPost = await post(`/api/slots/${hb.slot}/review`, {});
    const hbBody = (await hbPost.json()) as { error?: string; notes?: string; findings?: unknown[]; scope?: string };
    check("a review whose base diff FAILS is not answered as an empty clean review",
      hbPost.status === 500 && (hbBody.error ?? "").length > 0
      && hbBody.notes === undefined && hbBody.findings === undefined,
      `${hbPost.status} ${JSON.stringify(hbBody).slice(0, 240)}`);
    check("...and it spawns no reviewer either (a tree it could not read is not a subject)",
      reviewRunsFor(hb.cwd) === hbRunsBefore, `${hbRunsBefore} -> ${reviewRunsFor(hb.cwd)}`);
    const hbGet = (await (await get(`/api/slots/${hb.slot}/review`)).json()) as { cached: boolean; notes?: string };
    check("a failed read caches NOTHING — the next reader is told there is no review, not an empty one",
      hbGet.cached === false, JSON.stringify(hbGet).slice(0, 240));
    // the outcome row is where the phantom did its damage: it must say "nothing covered this",
    // never a `superseded` row carrying findings:[] that reads as a clean review
    spawnSync("git", ["-C", hbRepo, "branch", "-m", "gone-main", "main"]); // restore, so the row's own base reads work
    await post(`/api/slots/${hb.slot}/kill`, {});
    const hbRec = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
      { outcomes: { branch: string | null; review?: { state: string; notes?: string } }[] })
      .outcomes.find((o) => o.branch === hb.branch);
    check("a failed read never becomes coverage on the outcome row (state:none, no phantom superseded)",
      hbRec?.review?.state === "none", JSON.stringify(hbRec?.review ?? null).slice(0, 240));
  }

  // --- (O) THE REVIEW A ROW ASKS FOR (Task.review = "advisory"). Owner 2026-09-12: ③ per task, not
  // per fleet. Measured on a server whose fleet-wide tick is OFF (FLEET_AUTO_REVIEW_MS=0) — the live
  // setting — so every spawn below is the per-row door and nothing else. The stand-in's per-cwd
  // spawn log is the fact, as in (A)–(F). Mutations each check names: registering the opt-in tick
  // without its row filter (the control lane gets a run), filing nothing (no event), deduping on the
  // commit sha instead of the diff (the amend spawns again), gating the land on a verdict. ---
  {
    await restartSrv({ FLEET_AUTO_REVIEW_MS: "0", FLEET_REVIEW_OPTIN_TICK_MS: "1000" });
    const ctl = REPO.replace(/\/[^/]+$/, "");
    type ORow = { id: string; review?: string; status: string };
    type OEvent = { id: string; kind: string; receiverSlot: number | null; status: string; delivery?: string;
      subjectSlot?: number; subjectBranch?: string; payload?: Record<string, unknown> };
    const oRow = async (id: string): Promise<ORow | undefined> =>
      ((await (await get("/api/tasks")).json()) as { tasks: ORow[] }).tasks.find((t) => t.id === id);
    const oReviews = async (taskId: string): Promise<OEvent[]> =>
      ((await (await get("/api/events")).json()) as { events: OEvent[] }).events
        .filter((e) => e.kind === "lane-review" && e.payload?.taskId === taskId);
    const oMake = async (text: string, extra: Record<string, unknown> = {}): Promise<Response> =>
      post("/api/tasks", { text, kind: "auftrag", repo: REPO, ...extra });
    const oGit = (dir: string, ...a: string[]): number => {
      for (let i = 0; i < 8; i++) {
        if (spawnSync("git", ["-C", dir, ...a]).status === 0) return 0;
        spawnSync("sleep", ["0.25"]);
      }
      return 1;
    };
    // a dispatched lane with one commit of its own — the shape auto-③ reviews
    const oLane = async (id: string, file: string): Promise<{ slot: number; cwd: string; branch: string } | null> => {
      const slot = ((await (await post(`/api/tasks/${id}/dispatch`, {})).json()) as { slot?: number }).slot;
      if (typeof slot !== "number") return null;
      let cwd = "", branch = "";
      for (let i = 0; i < 60 && !(cwd && branch); i++) {
        const sl = ((await (await get("/api/sessions")).json()) as
          { slots: { id: number; cwd: string | null; worktree?: { branch: string } | null }[] }).slots.find((x) => x.id === slot);
        cwd = sl?.cwd ?? ""; branch = sl?.worktree?.branch ?? "";
        if (!(cwd && branch)) await Bun.sleep(100);
      }
      if (!cwd) return null;
      await Bun.write(`${cwd}/${file}`, `work in ${file} the row asked a reviewer to read\n`);
      return oGit(cwd, "add", file) === 0 && oGit(cwd, "commit", "-qm", `${file} lane work`) === 0
        ? { slot, cwd, branch } : null;
    };

    // (4) THE DOOR REFUSES AN UNKNOWN VALUE, naming the allowed ones — at filing and at the board's route
    const oBadCreate = await oMake("review opt-in: a value nobody defined", { review: "yes" });
    const oBadCreateText = await oBadCreate.text();
    const oPlainRes = await oMake("review opt-in: the control row, no field");
    const oPlain = ((await oPlainRes.json()) as { task?: ORow }).task;
    const oBadSet = await post(`/api/tasks/${oPlain?.id}/review`, { review: "sometimes" });
    const oBadSetText = await oBadSet.text();
    const oEmptySet = await post(`/api/tasks/${oPlain?.id}/review`, {});
    check("review opt-in (4): an unknown review value is 400 naming `none, advisory` — at POST /api/tasks and at the board's review route — and no row carries it",
      oBadCreate.status === 400 && oBadCreateText.includes("review must be one of: none, advisory")
        && oBadSet.status === 400 && oBadSetText.includes("none, advisory") && oEmptySet.status === 400
        && !!oPlain && (await oRow(oPlain.id))?.review === undefined,
      `create=${oBadCreate.status}:${oBadCreateText} set=${oBadSet.status}:${oBadSetText} empty=${oEmptySet.status}`);

    // (6) THE BOARD'S ROUTE writes and clears the field the ③ haken shows; a notiz has no lane to review
    const oOpted = ((await (await oMake("review opt-in: the row that asks for ③", { review: "advisory" })).json()) as { task?: ORow }).task;
    const oToggleOn = await post(`/api/tasks/${oPlain?.id}/review`, { review: "advisory" });
    const oOnRow = await oRow(oPlain?.id ?? "");
    const oToggleOff = await post(`/api/tasks/${oPlain?.id}/review`, { review: "none" });
    const oOffRow = await oRow(oPlain?.id ?? "");
    const oNote = ((await (await post("/api/tasks", { text: "review opt-in: a note", kind: "notiz" })).json()) as { task?: ORow }).task;
    const oNoteSet = await post(`/api/tasks/${oNote?.id}/review`, { review: "advisory" });
    check("review opt-in (6): filing stores review:advisory; the board route sets it and `none` removes the field again; a notiz is 409",
      oOpted?.review === "advisory" && (await oRow(oOpted.id))?.review === "advisory"
        && oToggleOn.status === 200 && oOnRow?.review === "advisory"
        && oToggleOff.status === 200 && oOffRow !== undefined && !("review" in oOffRow)
        && oNoteSet.status === 409,
      `opted=${JSON.stringify(oOpted?.review)} on=${oToggleOn.status}:${oOnRow?.review} off=${oToggleOff.status}:${JSON.stringify(oOffRow)} note=${oNoteSet.status}`);
    if (oNote) await post(`/api/tasks/${oNote.id}/delete`, {});

    // (1) BOTH ROWS RUN IN A LANE with the fleet-wide tick off: the opted row's lane is reviewed, the
    // control row's lane is not — the kill switch stays closed for every lane that did not ask
    const oA = oOpted ? await oLane(oOpted.id, "optin-review.txt") : null;
    const oB = oPlain ? await oLane(oPlain.id, "optin-control.txt") : null;
    check("review opt-in setup: both rows were dispatched into lanes that committed work",
      !!oA && !!oB, `opted=${JSON.stringify(oA)} control=${JSON.stringify(oB)}`);
    let oEvents: OEvent[] = [];
    // the git fact cache refreshes on the 10s tickGit, so done-looking can only hold after it
    if (oA) {
      try {
        await until(async () => { oEvents = await oReviews(oOpted!.id); return oEvents.length > 0; },
          { timeoutMs: 45_000, stepMs: 1000, what: `lane-review event for ${oOpted?.id}` });
      } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
    }
    await Bun.sleep(4000); // several more opt-in ticks, on both lanes
    check("review opt-in (1): with FLEET_AUTO_REVIEW_MS=0 the opted row's lane got EXACTLY ONE reviewer, the control row's lane none",
      !!oA && !!oB && reviewRunsFor(oA.cwd) === 1 && reviewRunsFor(oB.cwd) === 0,
      `opted=${oA ? reviewRunsFor(oA.cwd) : "-"} control=${oB ? reviewRunsFor(oB.cwd) : "-"}`);

    // (2) THE VERDICT IS FILED to the owner inbox (no Program on this row), with its model, the diff
    // it read and whether that is still the lane's diff — and exactly once
    const oEv = oEvents[0];
    const oP = (oEv?.payload ?? {}) as { diffSha?: unknown; head?: unknown; model?: unknown; describedThisDiff?: unknown;
      findingCount?: unknown; findings?: unknown[]; programId?: unknown; raw?: unknown };
    check("review opt-in (2): one lane-review event in the owner inbox names the lane, the model, the diff sha (patch-id), describedThisDiff:true and the findings",
      oEvents.length === 1 && oEv?.receiverSlot === null && oEv.status === "inbox" && oEv.delivery === "inbox"
        && oEv.subjectSlot === oA?.slot && oEv.subjectBranch === oA?.branch
        && typeof oP.diffSha === "string" && /^[0-9a-f]{40}$/.test(oP.diffSha)
        && typeof oP.head === "string" && /^[0-9a-f]{40}$/.test(oP.head)
        && typeof oP.model === "string" && oP.model.length > 0
        && oP.describedThisDiff === true && oP.raw === false && oP.programId === null
        && oP.findingCount === 2 && (oP.findings?.length ?? 0) === 2,
      JSON.stringify(oEvents).slice(0, 400));

    // (3) ONE VERDICT PER DIFF: an amend moves HEAD (and the tree's cache key) while the diff is the
    // same — no second reviewer, no second event
    const oHeadBefore = oA ? spawnSync("git", ["-C", oA.cwd, "rev-parse", "HEAD"]).stdout.toString().trim() : "";
    const oAmend = oA ? oGit(oA.cwd, "commit", "--amend", "--no-edit", "--date=2001-01-01T00:00:00") : 1;
    const oHeadAfter = oA ? spawnSync("git", ["-C", oA.cwd, "rev-parse", "HEAD"]).stdout.toString().trim() : "";
    await Bun.sleep(7000); // idle gate (1.5 s) plus several opt-in ticks on the amended tree
    check("review opt-in (3): an amend that keeps the diff moves HEAD but spawns no second reviewer and files no second verdict",
      oAmend === 0 && oHeadBefore !== oHeadAfter && !!oA && reviewRunsFor(oA.cwd) === 1
        && (await oReviews(oOpted?.id ?? "")).length === 1,
      `amend=${oAmend} head ${oHeadBefore.slice(0, 8)}->${oHeadAfter.slice(0, 8)} runs=${oA ? reviewRunsFor(oA.cwd) : "-"} events=${(await oReviews(oOpted?.id ?? "")).length}`);

    // …and the outcome row carries the same verdict, as it always has
    if (oA) await post(`/api/slots/${oA.slot}/kill`, {});
    if (oB) await post(`/api/slots/${oB.slot}/kill`, {});
    const oRec = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
      { outcomes: { branch: string | null; review?: { state?: string; patchId?: string | null; findings?: unknown[] } }[] })
      .outcomes.find((o) => o.branch === oA?.branch);
    check("review opt-in (1b): the opted lane's outcome row carries the verdict (covered) with the same diff sha the event named",
      oRec?.review?.state === "covered" && oRec.review.patchId === oP.diffSha && (oRec.review.findings?.length ?? 0) === 2,
      JSON.stringify(oRec?.review ?? null).slice(0, 240));

    // (5) NO GATE: an opted row whose reviewer FAILS (no verdict at all) still lands
    await Bun.write(`${ctl}/reviewfail`, "1");
    const oC = ((await (await oMake("review opt-in: a row that lands without any verdict", { review: "advisory" })).json()) as { task?: ORow }).task;
    const oCLane = oC ? await oLane(oC.id, "optin-nogate.txt") : null;
    let oLanded = false;
    if (oCLane) {
      await settleForMerge(oCLane.slot);
      await post(`/api/slots/${oCLane.slot}/merge`, {});
      await waitMerge(oCLane.slot);
      const oCRec = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as
        { outcomes: { branch: string | null; disposition?: string; review?: { state?: string } }[] })
        .outcomes.find((o) => o.branch === oCLane.branch);
      oLanded = oCRec?.disposition === "landed" && oCRec.review?.state !== "covered" && oCRec.review?.state !== "superseded";
    }
    spawnSync("rm", ["-f", `${ctl}/reviewfail`]);
    check("review opt-in (5): a row that asked for ③ lands with NO verdict on record — the review gates nothing",
      !!oCLane && oLanded && (await oReviews(oC?.id ?? "")).length === 0,
      `lane=${JSON.stringify(oCLane)} landed=${oLanded} events=${(await oReviews(oC?.id ?? "")).length}`);

    // Card defaults and the same text-only reviewer: no new review worker or land gate.
    const proofEnv = { FLEET_VERIFY_CMD_REPOS: JSON.stringify({ [REPO]: `${ctl}/fakeverify` }), FLEET_AUTO_REVIEW_MS: "0" };
    await restartSrv(proofEnv);
    const card = { ziel: "code.txt gets one useful line", done: "code.txt contains useful", surface: { files: ["code.txt"], symbols: [] },
      verify: `${ctl}/fakeverify`, verboten: ["kein Deploy"], size: "gross" };
    try {
      const header = (size: string): string => `ROLLE: ${MODEL_DEFAULTS.worker.harness}/${MODEL_DEFAULTS.worker.id}/${MODEL_DEFAULTS.worker.effort}\nGROESSE: ${size}\nFLAECHE: code.txt\nDONE: ${card.done}\nVERIFY: ${card.verify}\nVERBOTEN: kein Deploy\n\n${card.ziel}`;
      const textRow = ((await (await oMake(header("mittel"))).json()) as { task: ORow }).task;
      const noneRow = ((await (await oMake(header("mittel"), { review: "none" })).json()) as { task: ORow }).task;
      const smallRow = ((await (await oMake(header("klein"), { card: { ...card, size: "klein" } })).json()) as { task: ORow }).task;
      await Bun.write(`${ctl}/ansatz-card`, `#!/bin/sh\ncat >/dev/null\nprintf '{"result":"{}"}'\n`);
      spawnSync("chmod", ["+x", `${ctl}/ansatz-card`]);
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0", FLEET_REVIEW_OPTIN_TICK_MS: "1000", FLEET_CARD_MS: "100", FLEET_CARD_CMD: `${ctl}/ansatz-card` });
      await until(async () => (await oRow(textRow.id))?.review === "advisory", { timeoutMs: 15_000, what: "text card review default" });
      check("ansatz default: text card mittel asks advisory; klein and explicit none stay absent after sweep/restart",
        (await oRow(textRow.id))?.review === "advisory" && (await oRow(smallRow.id))?.review === undefined
          && (await oRow(noneRow.id))?.review === undefined, "card defaults");
      const smallText = ((await (await oMake(header("klein"))).json()) as { task: ORow }).task;
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0", FLEET_CARD_MS: "0" });
      const sent = ((await (await oMake(header("mittel"))).json()) as { task: ORow }).task;
      const sentLane = await oLane(sent.id, "sent-before-card.txt");
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0", FLEET_CARD_MS: "100", FLEET_CARD_CMD: `${ctl}/ansatz-card` });
      await Bun.sleep(1500);
      check("ansatz default: text klein unchanged; sent row is never adopted", (await oRow(smallText.id))?.review === undefined
        && (await oRow(sent.id))?.review === undefined, "pending small / already sent");
      if (sentLane) await post(`/api/slots/${sentLane.slot}/kill`, {});
      const free = ((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] }).slots.find((x) => !x.cwd)!;
      await post(`/api/slots/${free.id}/open`, { cwd: REPO, label: "approach-main" });
      const pg = ((await (await post("/api/programs", { title: "approach review", intent: "answer approach", successCriterion: "answer visible",
        nonGoals: [], decisions: [], evidence: [], openQuestions: [] })).json()) as { program: { id: string } }).program;
      await post(`/api/programs/${pg.id}/confirm`, {}); await post(`/api/programs/${pg.id}/activate`, {});
      await stopSrv();
      const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as { slots: Record<string, { openedAt: number; sessionId: string | null; selfToken: string }>; programs: { id: string; main?: unknown }[] };
      const main = state.slots[String(free.id)]!;
      state.programs.find((x) => x.id === pg.id)!.main = { slot: free.id, openedAt: main.openedAt, sessionId: main.sessionId, boundAt: Date.now() };
      await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(state));
      const original = readFileSync(`${ctl}/fakereview`, "utf8");
      const at = original.lastIndexOf("printf '");
      await Bun.write(`${ctl}/fakereview`, original.slice(0, at) + `if [ -f "${ctl}/ansatz-answer" ]; then cat "${ctl}/ansatz-answer"; else\n` + original.slice(at) + "\nfi\n");
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0", FLEET_REVIEW_OPTIN_TICK_MS: "1000" });
      const self = (path: string, body?: unknown): Promise<Response> => fetch(BASE + path, { method: body === undefined ? "GET" : "POST",
        headers: { "x-fleet-self-token": main.selfToken, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const authorRes = await self("/api/self/tasks", { text: card.ziel, kind: "auftrag", card });
      const author = ((await authorRes.json()) as { task?: ORow }).task;
      const ownerAuthor = ((await (await oMake(card.ziel, { card })).json()) as { task?: ORow }).task;
      check("ansatz default: author card gross asks advisory at both create doors", authorRes.ok && author?.review === "advisory"
        && ownerAuthor?.review === "advisory", `self=${authorRes.status}`);
      const ownerNone = ((await (await oMake(card.ziel, { card, review: "none" })).json()) as { task?: ORow }).task;
      check("ansatz default: explicit none overrides even a gross author card", !!ownerNone && ownerNone.review === undefined, "none");
      const answer = async (ansatz: string, anker: string | null): Promise<void> => {
        await Bun.write(`${ctl}/ansatz-answer`, JSON.stringify({ result: JSON.stringify({ findings: [], notes: "", ansatz,
          begruendung: ansatz === "ueberdenken" ? "Die Änderung verfehlt den genannten Anker." : "", anker }) }));
      };
      await answer("ok", null);
      const lane = author ? await oLane(author.id, "approach.txt") : null;
      const waitReview = async (count: number): Promise<OEvent[]> => {
        let events: OEvent[] = [];
        await until(async () => { events = await oReviews(author?.id ?? ""); return events.length >= count; }, { timeoutMs: 45_000, what: `approach verdict ${count}` });
        return events;
      };
      const okEvents = await waitReview(1);
      const prompt = lane ? lastReviewPromptFor(lane.cwd) : "";
      check("ansatz prompt: exact ZIEL/DONE/FLAECHE and binary question reach the stand-in; ok is recorded",
        prompt.includes(`ZIEL: ${card.ziel}`) && prompt.includes(`DONE: ${card.done}`) && prompt.includes("FLAECHE:\ncode.txt")
          && prompt.includes('"ok|ueberdenken"') && okEvents[0]?.payload?.ansatz === "ok", "prompt and verdict");
      const change = async (n: number): Promise<void> => { if (lane) { await Bun.write(`${lane.cwd}/approach.txt`, `revision ${n}\n${n === 2 ? "++ b/phantom.txt\n" : ""}`);
        oGit(lane.cwd, "add", "approach.txt"); oGit(lane.cwd, "commit", "-qm", `approach revision ${n}`); } };
      await answer("ueberdenken", "phantom.txt"); await change(2);
      const unanchored = await waitReview(2);
      check("ansatz parser: a fake file header in a hunk is no real diff path and becomes ok", unanchored[1]?.payload?.ansatz === "ok", "rejected phantom path");
      await answer("invalid", null); await change(25);
      const unknown = await waitReview(3);
      check("ansatz parser: an invalid verdict stays unmeasured", unknown[2]?.payload?.ansatz === undefined, "no invented ok");
      await answer("ueberdenken", `DONE: ${card.done}`); await change(3);
      const anchored = await waitReview(4); const verdict = anchored[3]!;
      check("ansatz parser: exact DONE anchor records ueberdenken and one reason", verdict.payload?.ansatz === "ueberdenken"
        && verdict.payload.anker === `DONE: ${card.done}` && verdict.payload.begruendung === "Die Änderung verfehlt den genannten Anker.", "literal anchor");
      const projection = async (): Promise<string> => (await self("/api/self/program-execution")).text();
      check("ansatz obligation: MAIN projection exposes an open answer", (await projection()).includes(`"eventId":"${verdict.id}"`)
        && (await projection()).includes('"answerOwed":true'), "open projection");
      const ownerComment = await post(`/api/tasks/${author?.id}/comment`, { text: `Ansatz ${verdict.id}: Ich behalte diesen Ansatz.` });
      check("ansatz answer: owner comment does not close MAIN obligation", ownerComment.ok && (await projection()).includes('"answerOwed":true'), "MAIN only");
      const wrong = await self(`/api/self/tasks/${author?.id}/comment`, { text: `Ansatz ${okEvents[0]!.id}: Ich prüfe das.` });
      check("ansatz answer: an ok event cannot close the obligation", wrong.status === 400, `status=${wrong.status}`);
      await answer("ueberdenken", "approach.txt"); await change(4);
      const outside = (await waitReview(5))[4]!;
      check("ansatz parser: real diff file outside FLAECHE records ueberdenken", outside.payload?.ansatz === "ueberdenken"
        && outside.payload.anker === "approach.txt", "outside scope");
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0", FLEET_REVIEW_OPTIN_TICK_MS: "1000" });
      if (lane) await settleForMerge(lane.slot);
      await post(`/api/programs/${pg.id}/promotion`, { policy: { v: 1, selfLand: "green-only" } });
      // THE DOOR'S OWN PREDICATE before the land, read from the door's own inputs. restartSrv returns
      // on the first /api/sessions 200, while the boot tickGit is still walking the slots, and until
      // it reaches this lane `alive`, `git` and `gitOp` are null — the door (selfLandTaskForMain,
      // rung 12) then answers 409 `not done-looking (no signal)`, correctly: unknown is never
      // permission. settleForMerge tests only the idle clock. Measured: trail isolated-* 06.–10.10.,
      // 12 of 26 runs red, the 409 coming back in ~1 s; forced by dropping the boot tickGit, the
      // door read {alive:null, gitOp:null, git:null, idleMs:557}. Same wait as programs.ts#m1WaitDoor.
      let doorFacts = "no row";
      let doorReady = false;
      if (lane) {
        const svTok = ((await (await get("/api/steward/token")).json()) as { token: string }).token;
        try {
          doorReady = await until(async () => {
            const res = await fetch(BASE + "/api/steward/sessions", { headers: { authorization: `Bearer ${svTok}` } });
            const row = res.ok ? ((await res.json()) as { slots: (LaneSignalView & { id: number })[] }).slots.find((x) => x.id === lane.slot) : undefined;
            if (!row) { doorFacts = res.ok ? `slot ${lane.slot} has no row` : `steward view ${res.status}`; return false; }
            doorFacts = JSON.stringify({ failing: DONE_LOOKING_RULES.filter((r) => !r.holds(row, MERGE_IDLE_MS)).map((r) => r.prose),
              alive: row.alive, gitOp: row.gitOp, git: row.git, idleMs: row.idleMs, merge: row.merge });
            return laneWatchSignal(row, MERGE_IDLE_MS) === "done-looking";
          }, { timeoutMs: 30_000, stepMs: 250, what: `slot ${lane.slot} done-looking at the land door`, last: () => doorFacts });
        } catch (e) { if (!(e instanceof UntilTimeout)) throw e; }
      }
      check("ansatz land setup: the lane's own done-looking predicate holds at the door after the restart", doorReady, doorFacts);
      const land = await self(`/api/self/tasks/${author?.id}/land`, {}); const landText = await land.text();
      if (lane) await waitMerge(lane.slot);
      check("ansatz land: unanswered ueberdenken blocks nothing and is in MAIN land response", land.ok && landText.includes('"running":true')
        && landText.includes(`"eventId":"${outside.id}"`) && landText.includes('"answerOwed":true') && (await oRow(author?.id ?? ""))?.status === "done", land.ok ? `status=${land.status}` : `status=${land.status} ${landText.slice(0, 600)} door=${doorFacts}`);
      const outcomes = ((await (await get("/api/lane-outcomes?limit=1000")).json()) as { outcomes: { branch: string; ansatzReviews?: { eventId: string; changedAfterReview: boolean | null }[] }[] }).outcomes;
      check("ansatz action sensor: outcome retains historical revised verdict", outcomes.find((o) => o.branch === lane?.branch)?.ansatzReviews
        ?.find((e) => e.eventId === verdict.id)?.changedAfterReview === true, "durable outcome");
      const final = await oReviews(author?.id ?? "");
      check("ansatz action sensor: revised diff is true, final unchanged diff false", final.find((e) => e.id === verdict.id)?.payload?.changedAfterReview === true
        && final.find((e) => e.id === outside.id)?.payload?.changedAfterReview === false, "content identities");
      const closed = await self(`/api/self/tasks/${author?.id}/comment`, { text: `Ansatz ${verdict.id}: Ich behalte diesen Ansatz.` });
      await self(`/api/self/tasks/${author?.id}/comment`, { text: `Ansatz ${outside.id}: Der zusätzliche Pfad ist erforderlich.` });
      await restartSrv({ ...proofEnv, FLEET_AUTO_REVIEW_MS: "0" });
      check("ansatz obligation: MAIN sentence closes and persists across restart", closed.ok && !(await projection()).includes('"answerOwed":true')
        && (await oReviews(author?.id ?? "")).find((e) => e.id === verdict.id)?.payload?.answer !== undefined, `status=${closed.status}`);
      await Bun.write(`${ctl}/fakereview`, original); spawnSync("rm", ["-f", `${ctl}/ansatz-answer`, `${ctl}/ansatz-card`]);
      await post(`/api/slots/${free.id}/kill`, {});
      for (const row of [textRow, noneRow, smallRow, smallText, sent, ownerAuthor, ownerNone]) if (row) await post(`/api/tasks/${row.id}/delete`, {});
    } finally {
      // TEARDOWN, as a check: every row this block minted around the card's ZIEL must leave it closed,
      // even when a check or `until` above fell. The loop above runs only on the happy path and only
      // over the rows it names; a row it missed stays open in the shared instance, where e2e/tasks.ts
      // later reads it as its own ("backlog nudge setup: the only open row …", red 6/6 unsharded runs
      // since 2026-10-07). The row it found was the MAIN's own `author` row: when "ansatz land" was
      // refused (409) it stayed `sent` on a live lane and fell back to `pending` when a later kill
      // detached it. So `sent` counts as open here: a row still `sent` loses its lane first (the
      // kill hands it back to `pending`), then every pending or queued one is deleted. Mutation:
      // drop the kill and delete loops on that path and the row stays open; the check falls.
      type CardRow = ORow & { text?: string; slot?: number | null; card?: { ziel?: string } | null };
      const cardRows = async (): Promise<CardRow[]> => ((await (await get("/api/tasks")).json()) as { tasks: CardRow[] }).tasks
        .filter((t) => (t.text ?? "").includes(card.ziel) || t.card?.ziel === card.ziel);
      const isOpen = (t: CardRow): boolean => t.status === "pending" || t.status === "queued";
      const cardLeft = (await cardRows()).filter((t) => isOpen(t) || t.status === "sent");
      for (const t of cardLeft) if (t.status === "sent" && typeof t.slot === "number") await post(`/api/slots/${t.slot}/kill`, {});
      for (const t of (await cardRows()).filter(isOpen)) await post(`/api/tasks/${t.id}/delete`, {});
      const cardOpen = (await cardRows()).filter((t) => isOpen(t) || t.status === "sent");
      check("ansatz teardown: no row with the card's ZIEL is still pending, queued or sent after its block",
        cardOpen.length === 0,
        JSON.stringify({ left: cardLeft.map((t) => ({ id: t.id, status: t.status })), open: cardOpen.map((t) => ({ id: t.id, status: t.status })) }));
    }

    for (const id of [oOpted?.id, oPlain?.id, oC?.id]) if (id) await post(`/api/tasks/${id}/delete`, {});
    for (const e of [...await oReviews(oOpted?.id ?? "")]) await post(`/api/events/${e.id}/ack`, {});
    await restartSrv();
  }
}
