// e2e for claude-fleet: run from the repo root with the server already up.
//   bun fleet-e2e.ts
//   bun fleet-e2e.ts --shard k/n      (or FLEET_E2E_SHARD=k/n — the wrapper passes no argv)
//   bun fleet-e2e.ts --modules a,b    (or FLEET_E2E_MODULES=a,b — same reason)
//   FLEET_E2E_SKIP_UNITS=dom bun fleet-e2e.ts   (env only; combinable with --shard, never with --modules)
// Creates slots 1+2, kills them, and restarts the `srv` tmux session along the way.
//
// This file is the RUNNER only: the checks live in e2e/*.ts, one module per check family, and
// run here in exactly the order the single-file suite ran them (the suite is one sequential
// session against one server — order is load-bearing). Shared plumbing is e2e/harness.ts; the
// handful of fixtures that outlive their own section travel in the explicit context objects of
// e2e/ctx.ts. Check names are unchanged, so the "which check failed" contract is unchanged too.
//
// SHARDS. Every step below is tagged with the UNIT it belongs to (e2e/ctx.ts#SHARD_UNITS: the
// smallest set of modules that share a fixture, a server-state plant or a handed-on return value).
// `--shard k/n` runs only the units e2e/ctx.ts#shardPlan assigns to shard k, IN THIS SAME ORDER —
// no flag runs every step, byte-for-byte the sequence below. The trail family runs in every shard
// (it audits its own process's rows). Each shard needs its own server instance: e2e-isolated.sh
// derives SOCK/PORT/DIR from $$, so `FLEET_E2E_SHARD=k/n ./e2e-isolated.sh` per shard is enough.
//
// MODULES — one step per module, which is what lets the cut be finer than a unit. `--modules a,b`
// runs those modules plus the TRANSITIVE CLOSURE of what their fixtures need
// (suite-modules.ts#modulePlanFor), in this same order, and prints one reasoned SKIP line for every
// module it leaves out. It is a LANE PREVIEW: a filtered green says only that the checks that ran
// passed, so the land gate and the post-land audit never set it (pinned), and a filtered RED alone
// does not distinguish a product failure from missing setup. Both filters at once is refused —
// nobody has measured that. Contract and the fixture record: docs/verify-tiering.md §16.
import { REPO, ROOT, SOCK, check, failures, post, quarantineLine, evidenceLines, results } from "./e2e/harness";
import { UNIT_SUITE_ENV } from "./server/audit-unit-suite";
import { baseFixtureRepo } from "./e2e/base-fixture";
import { DOM_MUTANT_SLICES, newCtx, parseShard, selectSkipUnits, shardPlan, SHARD_UNITS, unitsOfRun, type LaneCtx, type StewardCtx } from "./e2e/ctx";
import { FIXTURES, MODULE_FIXTURES, selectModules } from "./suite-modules";
import * as contextPacks from "./e2e/context-packs";
import * as contextPlan from "./e2e/context-plan";
import * as modelScan from "./e2e/model-scan";
import * as apiStall from "./e2e/api-stall";
import * as tmuxLocale from "./e2e/tmux-locale";
import * as prompts from "./e2e/prompts";
import * as bytes from "./e2e/bytes";
import * as auth from "./e2e/auth";
import * as dirsPins from "./e2e/dirs-pins";
import * as slots from "./e2e/slots";
import * as dom from "./e2e/dom";
import * as history from "./e2e/history";
import * as summary from "./e2e/summary";
import * as transport from "./e2e/transport";
import * as autos from "./e2e/autos";
import * as share from "./e2e/share";
import * as lanesBasic from "./e2e/lanes-basic";
import * as review from "./e2e/review";
import * as watch from "./e2e/watch";
import * as deliveryClass from "./e2e/delivery-class";
import * as attention from "./e2e/attention";
import * as lanesLifecycle from "./e2e/lanes-lifecycle";
import * as merge from "./e2e/merge";
import * as laneRisk from "./e2e/lane-risk";
import * as explorer from "./e2e/explorer";
import * as drops from "./e2e/drops";
import * as landProvenance from "./e2e/land-provenance";
import * as ctl from "./e2e/ctl";
import * as concurrency from "./e2e/concurrency";
import * as unitSuite from "./e2e/unit-suite";
import * as selfToken from "./e2e/self-token";
import * as laneSuite from "./e2e/lane-suite";
import * as verifyRules from "./e2e/verify-rules";
import * as programs from "./e2e/programs";
import * as refAdvance from "./e2e/ref-advance";
import * as outcomes from "./e2e/outcomes";
import * as landDurability from "./e2e/land-durability";
import * as tasks from "./e2e/tasks";
import * as intake from "./e2e/intake";
import * as sweep from "./e2e/sweep";
import * as restart from "./e2e/restart";
import * as stewardCore from "./e2e/steward-core";
import * as stewardOutcomes from "./e2e/steward-outcomes";
import * as security from "./e2e/security";
import * as verifyQueue from "./e2e/verify-queue";
import * as deployFacts from "./e2e/deploy-facts";
import * as errors from "./e2e/errors";
import * as hostHygiene from "./e2e/host-hygiene";
import * as stateSnapshot from "./e2e/state-snapshot";
import * as trace from "./e2e/trace";
import * as konzepte from "./e2e/konzepte";
import * as roleAddress from "./e2e/role-address";
import * as stuckDelivery from "./e2e/stuck-delivery";
import * as trail from "./e2e/trail";

// the suite kills slots 1-3 and restarts srv — a bare `bun fleet-e2e.ts` must never
// hit the live fleet by accident. The isolated wrappers set FLEET_SOCK to their own socket.
if (SOCK === "claudefleet" && !process.env.FLEET_E2E_ALLOW_LIVE)
  throw new Error("refusing to run against live socket 'claudefleet' — use ./e2e-isolated.sh (or set FLEET_E2E_ALLOW_LIVE=1)");

// --shard k/n on argv wins over FLEET_E2E_SHARD; a malformed value is an error, never "all".
const shardArg = ((): string | undefined => {
  const i = process.argv.indexOf("--shard");
  if (i >= 0) return process.argv[i + 1] ?? "";
  const eq = process.argv.find((a) => a.startsWith("--shard="));
  return eq ? eq.slice("--shard=".length) : process.env.FLEET_E2E_SHARD || undefined;
})();
const shard = shardArg === undefined ? null : parseShard(shardArg);
if (shardArg !== undefined && !shard)
  throw new Error(`--shard wants k/n with 1 ≤ k ≤ n, got '${shardArg}'`);

// --modules a,b on argv wins over FLEET_E2E_MODULES. An UNSET or empty variable is "no filter", the
// same shape --shard has above; a value that is present but names nothing usable is an error, never
// a smaller run.
const modulesArg = ((): string | undefined => {
  const i = process.argv.indexOf("--modules");
  if (i >= 0) return process.argv[i + 1] ?? "";
  const eq = process.argv.find((a) => a.startsWith("--modules="));
  return eq ? eq.slice("--modules=".length) : process.env.FLEET_E2E_MODULES || undefined;
})();

// FLEET_E2E_SKIP_UNITS=a,b takes whole units out of the TABLE the run is cut from — env only, because
// the one writer is the helper daemon (a `quiet`/`deploy` audit claim's `skipUnits`), and e2e/pins.ts
// holds that no wrapper and no watchdog line assigns it. Unset or empty is no skip, byte for byte. Its
// refusals (a malformed value, an unknown unit, together with --modules) are one pure decision,
// e2e/ctx.ts#selectSkipUnits, pinned like selectModules' below.
const skipped = selectSkipUnits({ raw: process.env.FLEET_E2E_SKIP_UNITS || undefined, modulesGiven: modulesArg !== undefined });
if (skipped.refusal) throw new Error(skipped.refusal);
const skip = skipped.skip;
// The units this run holds: the shard's share of the (skip-reduced) plan under --shard, every unit
// but the skipped ones under a skip alone, `null` ("no unit filter") with neither.
// In the mutant mode (the nightly) the table also holds the slices of dom's mutants (e2e/ctx.ts#unitsOfRun).
const domMutants = process.env.FLEET_E2E_DOM_MUTANTS === "1";
// …and in the unit-suite mode (every full audit, server/audit-unit-suite.ts) the unit `unit-suite`, the unit tests of a
// merge check's `local` job. Without it no plan holds that unit, and an unfiltered run passes its step by (e2e/unit-suite.ts).
const unitSuiteMode = process.env[UNIT_SUITE_ENV] === "1";
const myUnits: ReadonlySet<string> | null = shard
  ? new Set([...shardPlan(shard.n, skip ?? undefined, domMutants, unitSuiteMode)].filter(([, s]) => s === shard.k).map(([u]) => u))
  : skip
    ? new Set(unitsOfRun(domMutants, skip, unitSuiteMode).map((u) => u.unit))
    : null;
// Every refusal is one pure decision (suite-modules.ts#selectModules) so that each of them is a
// pinned fact rather than a line of this file nothing ever executes: a malformed value, both cuts at
// once, an unknown name, an unsatisfiable read, and a selection needing the lane block without
// FLEET_E2E_REPO. None of them falls back to a smaller run.
const { plan, refusal } = selectModules({
  raw: modulesArg, shardGiven: shard !== null, repoSet: REPO !== "",
});
if (refusal) throw new Error(refusal);
const laneModules = new Set(MODULE_FIXTURES.filter((m) => m.lane).map((m) => m.module));
// The modules that will actually run: the plan's closure under --modules, the shard's units under
// --shard, every unit's but the skipped ones' under a skip alone, everything without any. `null` is "no filter", which is what the base fixture below
// and the step loop ask about.
const willRun: ReadonlySet<string> | null = plan
  ? new Set(plan.run)
  : myUnits
    ? new Set(SHARD_UNITS.filter((u) => myUnits.has(u.unit)).flatMap((u) => u.modules))
    : null;

// A RUN WITHOUT THE BROWSER PROBES STARTS NO BROWSER. Every check that starts one sits in e2e/dom.ts,
// and every probe resolves its Chromium through FLEET_E2E_BROWSER first (and WebKit through
// FLEET_E2E_PLAYWRIGHT) — e2e/pins.ts holds both. A run whose modules leave `dom` out points them at
// a path that cannot run, so a browser probe that slipped into another module fails there as its own
// PROBE line instead of starting a browser, and the flag-less run is untouched.
const NO_BROWSER = "/nonexistent/fleet-e2e-dom-not-selected";
if (willRun && !willRun.has("dom")) {
  process.env.FLEET_E2E_BROWSER = NO_BROWSER;
  process.env.FLEET_E2E_PLAYWRIGHT = NO_BROWSER;
}

const ctx = newCtx();
// the two fixtures the single-file suite passed between sections as local variables
const lc: LaneCtx = { lnSlot: 0, lnPath: "" };
let sc: StewardCtx | null = null;

// ONE STEP PER MODULE, in the suite's original order; `lane` marks the steps of the worktree-lane
// block (skipped without FLEET_E2E_REPO, exactly as the `if (REPO)` bracket did). The comments are
// the sections' own — they explain the ORDER, which is why the order is kept even inside a shard or
// a module selection. `alsoIn` names further units the step belongs to: it runs once in a shard
// holding ANY of them, and its time counts to the first of them that shard holds. `module` is the
// step's family name as suite-modules.ts#MODULE_FIXTURES knows it — the two lists are a must-agree
// pair (membership, order and the `lane` flag), and e2e/pins.ts holds them to it.
interface Step { unit: string; alsoIn?: readonly string[]; lane?: true; module: string; run: () => Promise<void> }
// What a module that needs the StewardCtx does when steward-core did not run. The module plan makes
// that impossible (security and steward-outcomes read `sc.*`, which only steward-core writes), so
// this is the plan failing as ITSELF rather than as a check dereferencing null.
const need = <T>(v: T | null, who: string): T => {
  if (v === null) throw new Error(`${who} needs the StewardCtx that steward-core hands on, and steward-core did not run: the module plan is wrong, not the check`);
  return v;
};
const steps: Step[] = [
  // --- the context-pack planning rules (pure) plus their seams (server-backed since B2a): the
  // founding-plan route and the three doors' `packs` field need the instance, so the module owns
  // its own unit instead of riding the no-server pure one. Still the FIRST step — the pure half
  // of the module always ran first, and its server half changes no state another module reads.
  { unit: "context-packs", module: "context-packs", run: async () => {
    await contextPacks.run(check);
  } },
  { unit: "pure", module: "context-plan", run: async () => {
    await contextPlan.run(check);
  } },
  { unit: "pure", module: "model-scan", run: async () => {
    await modelScan.run(check);
  } },
  { unit: "pure", module: "api-stall", run: async () => {
    await apiStall.run(check);
  } },
  { unit: "pure", module: "prompts", run: async () => {
    await prompts.run();
  } },

  { unit: "tmux-locale", module: "tmux-locale", run: async () => {
    await tmuxLocale.run();
  } },

  { unit: "bytes", module: "bytes", run: async () => {
    await bytes.run(check);
  } },

  // --- auth, request guards, the ✨ enhance surface, and the directory/pin API ---
  { unit: "auth", module: "auth", run: async () => {
    await auth.run();
  } },
  { unit: "auth", module: "dirs-pins", run: async () => {
    await dirsPins.run();
  } },

  // --- slots, streaming, export, prompt history/log, transcript, brief, ✨ summary ---
  { unit: "core", module: "slots", run: async () => {
    await slots.run();
  } },
  // --- every check that starts a browser (e2e/dom.ts), its own unit so a run can leave them out.
  // Right after slots.ts, inside whose run() they used to sit: the one probe that measures this
  // instance (runRightsDom) still meets slots 1+2 open, as it did there and as the base fixture
  // plants them for a run without slots.ts. The rest serve the bundle behind a fixture origin.
  { unit: "dom", module: "dom", run: async () => {
    await dom.run();
  } },
  // …and its mutants, in slices that are units of their own in the mutant mode, so a sharded nightly
  // spreads them over its shards (e2e/ctx.ts#DOM_MUTANT_SLICES); without the mode each step runs nothing
  ...Array.from({ length: DOM_MUTANT_SLICES }, (_, i) => ({ unit: `dom-mutants-${i + 1}`, module: "dom", run: async () => {
    await dom.runMutants(i + 1, DOM_MUTANT_SLICES);
  } })),
  { unit: "core", module: "history", run: async () => {
    await history.run();
  } },
  { unit: "core", module: "summary", run: async () => {
    await summary.run();
  } },

  // --- transport: gzip, the app.js cache-buster chain, the per-connection byte ledger.
  // Needs an active slot 1 (for the ws.send half) and leaves no state behind — it restores the
  // bundle fixture it writes into this instance's public/ copy.
  { unit: "core", module: "transport", run: async () => {
    await transport.run();
  } },

  // --- scheduled prompts: one-shots, perpetuals, the kill-switch, quiet hours ---
  { unit: "core", module: "autos", run: async () => {
    await autos.run(ctx);
  } },

  // --- session sharing: guests, comments, mode flips, the reopen regression ---
  { unit: "core", module: "share", run: async () => {
    await share.run(ctx);
  } },

  // --- worktree lanes (Phase A/B/C). Uses a throwaway git repo from FLEET_E2E_REPO ---
  { unit: "lanes", lane: true, module: "lanes-basic", run: async () => {
    await lanesBasic.run(lc);
  } },
  { unit: "core", lane: true, module: "review", run: async () => {
    await review.run(ctx);
  } },
  // the outbound side of the same predicate — right after the section that establishes it
  { unit: "watch", lane: true, module: "watch", run: async () => {
    await watch.run();
  } },
  { unit: "delivery-class", lane: true, module: "delivery-class", run: async () => {
    await deliveryClass.run();
  } },
  // the owner-facing twin of the clarification edge watch.run() establishes: MAIN→owner attention.
  // Next to it because it plants the same kind of Program/MAIN binding fixture and tears it down.
  { unit: "attention", lane: true, module: "attention", run: async () => {
    await attention.run();
  } },
  { unit: "lanes", lane: true, module: "lanes-lifecycle", run: async () => {
    await lanesLifecycle.run(lc);
  } },
  { unit: "lanes", lane: true, module: "merge", run: async () => {
    await merge.run(lc);
  } },
  { unit: "lane-risk", lane: true, module: "lane-risk", run: async () => {
    await laneRisk.run();
  } },
  // the board's grundbedienung: the two commit lists' routes, and the explorer's own interaction
  // probes. In the lane block because both halves need a LANE — two disjoint commit lists exist
  // nowhere else — and it opens and kills its own slot, so it shares no fixture with its neighbours.
  { unit: "explorer", lane: true, module: "explorer", run: async () => {
    await explorer.run();
  } },
  // the upload surface. In the lane block because its whole point is a property of a WORKTREE
  // (an untracked drop blocks the land), on its own slot and its own branch, and it tears both
  // down again — so it shares no fixture with the sections around it.
  { unit: "drops", lane: true, module: "drops", run: async () => {
    await drops.run();
  } },
  // in `lanes`: its tier-2-OFF checks read the post-land-audit ledger as EMPTY, and watch.ts and
  // delivery-class.ts plant rows there that only merge.ts deletes (e2e/ctx.ts#SHARD_UNITS)
  { unit: "lanes", lane: true, module: "land-provenance", run: async () => {
    await landProvenance.run();
  } },
  // the controller's own verb layer, measured against the routes it wraps. Here because it LANDS
  // lanes and hand-starts a queued row — the same fixtures the two neighbours above and below use —
  // and because it must run while a receiver session can still be opened beside them. It opens and
  // kills every slot it uses and leaves no watch, lock or lane behind.
  { unit: "ctl", lane: true, module: "ctl", run: async () => {
    await ctl.run();
  } },
  { unit: "concurrency", lane: true, module: "concurrency", run: async () => {
    await concurrency.run();
  } },
  // in `programs` and `core-tasks` too: its lane token is the one hand-on programs.run() and
  // tasks.run() read (e2e/ctx.ts#SHARD_UNITS)
  { unit: "core", alsoIn: ["programs", "core-tasks"], lane: true, module: "self-token", run: async () => {
    await selfToken.run(ctx);
  } },
  // the LANE-SUITE half of the remote helper portal — right after the self-token family whose
  // credential drives it. It now restarts the scratch server once to prove claimWas/endedAt hydration
  // and remains before programs.run(); it opens and kills its own lanes and leaves no offer behind.
  { unit: "lane-suite", lane: true, module: "lane-suite", run: async () => {
    await laneSuite.run();
  } },
  { unit: "verify-rules", lane: true, module: "verify-rules", run: async () => {
    await verifyRules.run();
  } },
  // Programs are planning-session artifacts above lanes. They use both the plain session and the
  // surviving lane self-token established immediately above, and restart the scratch server once.
  { unit: "programs", lane: true, module: "programs", run: async () => {
    await programs.run(ctx);
  } },
  { unit: "ref-advance", lane: true, module: "ref-advance", run: async () => {
    await refAdvance.run();
  } },
  // `core-tasks`, together with tasks: it leaves the Program of its restart probe CONFIRMED, and
  // tasks.run() below reuses exactly that row (the first --shard run found the edge).
  { unit: "core-tasks", lane: true, module: "outcomes", run: async () => {
    await outcomes.run();
  } },
  // what the merge/land path can still say after the process running it was killed. Last in the
  // lane block on purpose: it restarts srv several times, so it must not sit between two sections
  // that share a live fixture — and it runs after outcomes.run() so its terminal rows never land
  // inside another module's ledger reads.
  { unit: "land-durability", lane: true, module: "land-durability", run: async () => {
    await landDurability.run();
  } },

  // --- task queue + dispatch gates, the public share host ---
  { unit: "core-tasks", module: "tasks", run: async () => {
    await tasks.run(ctx);
  } },
  { unit: "core", module: "intake", run: async () => {
    await intake.run(ctx);
  } },

  // --- the deterministic cleanliness sweep (tools/review-sweep.ts). Directly after the task family because
  // its --queue half mints rows through the same owner route those checks exercise — and it deletes
  // every row it minted again, so the sections after it see the queue the tasks family left behind.
  { unit: "sweep", module: "sweep", run: async () => {
    await sweep.run();
  } },

  // --- file permissions, kill semantics, restart persistence, the audit log ---
  { unit: "core", module: "restart", run: async () => {
    await restart.run(ctx);
  } },

  // --- the suite mutex from the writer's side: e2e-stage.sh against a private lock dir, and every
  // wrapper's boot probe against a port that never answers. It needs no server.
  { unit: "verify-queue", module: "verify-queue", run: async () => {
    await verifyQueue.run();
  } },

  // --- the deploy facts on the owner's poll. Like restart.run(), it points the server at a fixture
  // repo (FLEET_REPO_DIR) for a few checks and restarts srv back to the wrapper's env afterwards, so
  // it must not sit between two sections sharing a live fixture.
  { unit: "deploy-facts", module: "deploy-facts", run: async () => {
    await deployFacts.run();
  } },

  // --- the server's own thrown errors, on the owner's poll. Next to deployFacts for the same
  // reason as its neighbours: it restarts srv three times and it briefly breaks two state-write
  // paths on purpose, so it must not sit between two sections sharing a live fixture. It repairs
  // both and leaves the server on the wrapper's env, exactly as it found it.
  { unit: "errors", module: "errors", run: async () => {
    await errors.run();
  } },

  // --- host hygiene: the disk-space admission, the host brake and the scratch reap. It creates and
  // kills no slot.
  { unit: "host-hygiene", module: "host-hygiene", run: async () => {
    await hostHygiene.run();
  } },

  // --- the state snapshot trail. Boots its OWN scratch instance (its rotation half needs a
  // process-wide FLEET_AUDIT_ROTATE_BYTES the suite's srv must not get), so it touches no fixture here.
  { unit: "state-snapshot", module: "state-snapshot", run: async () => {
    await stateSnapshot.run();
  } },
  // --- the trace projection (trace-index.ts). Same reason as its neighbour: it boots its OWN scratch
  // instance over ledgers it writes itself (three audit generations), so it touches no fixture here.
  { unit: "trace", module: "trace", run: async () => {
    await trace.run();
  } },
  // --- the konzept ledger (konzept-ledger.ts). Same reason as its two neighbours: it boots its OWN
  // scratch instance with a planted Program binding and a konzept root it owns, so it touches no fixture here.
  { unit: "konzepte", module: "konzepte", run: async () => {
    await konzepte.run();
  } },
  // --- the role address "orchestrator" and its conflict: opens, renames and kills three vacant
  // slots of its own and needs nothing another module wrote — only that no slot holds the role yet
  { unit: "role-address", module: "role-address", run: async () => {
    await roleAddress.run();
  } },
  { unit: "stuck-delivery", module: "stuck-delivery", run: async () => {
    await stuckDelivery.run();
  } },

  // --- steward principal: scoped token, typed+capped sends, read-only fleet-wide access ---
  { unit: "core", module: "steward-core", run: async () => {
    sc = await stewardCore.run(ctx);
  } },
  { unit: "core", module: "steward-outcomes", run: async () => {
    await stewardOutcomes.run(need(sc, "steward-outcomes"));
  } },
  // --- the security perimeter: the pre-auth route pin, the principal × dangerous-route denial
  // matrix, credential revocation, and secret hygiene. Runs LAST — it needs every principal the
  // suite has minted (guest cookie, lane selfToken, steward token) alive at once.
  { unit: "core", module: "security", run: async () => {
    await security.run(ctx, need(sc, "security"));
  } },
  // --- the unit tests of a merge check's `local` job, only in a full audit (FLEET_E2E_UNIT_SUITE=1). Their counts are
  // printed after the verdict below, where the audit row reads them (server/audit-unit-suite.ts). It touches no
  // fixture: it runs in the source tree, not against this instance.
  { unit: "unit-suite", module: "unit-suite", run: async () => {
    await unitSuite.run(ROOT, check);
  } },
];

// every step names a unit the table knows — the table is what a shard is computed from
{
  const known = new Set(SHARD_UNITS.map((u) => u.unit));
  const stray = steps.flatMap((s) => [s.unit, ...(s.alsoIn ?? [])]).filter((u) => !known.has(u));
  if (stray.length) throw new Error(`runner steps name units missing from e2e/ctx.ts#SHARD_UNITS: ${stray.join(", ")}`);
}

// THE SELECTION, PRINTED IN FULL — BEFORE the first step, so it is on the log while the run is
// still going and survives a run that dies in the middle (the plan is what a reader needs most
// then). Never as PASS/FAIL lines: a skip is not a check, and a counter that read it as one would
// report a green for work nobody did (server.ts#postLandAuditChecks counts `PASS `/`FAIL ` line
// prefixes). The skips stay out of the durable trail for the same reason: a row without check/ok
// is damage, and a filtered run's per-check denominators stay correct precisely because only the
// checks that RAN wrote rows (docs/verify-tiering.md §16).
if (plan) {
  console.log(`modules: named=[${plan.named.join(" ")}] → running ${plan.run.length} of ${MODULE_FIXTURES.length}: [${plan.run.join(" ")}]`);
  for (const p of plan.pulled) console.log(`modules: +${p.module} — ${p.why}`);
  for (const f of plan.planted) console.log(`modules: planted ${f.fixture} — ${f.how}`);
  if (willRun && !willRun.has("slots") && !plan.planted.some((f) => f.fixture === "server:slots-1-2-open"))
    console.log("modules: planted server:slots-1-2-open — "
      + `${FIXTURES.find((f) => f.name === "server:slots-1-2-open")?.synthesized ?? ""}`
      + " (no selected module reads it; planted anyway, exactly as a shard without `core` does)");
  for (const sk of plan.skipped)
    console.log(`SKIP  ${sk.module} — ${laneModules.has(sk.module) && !REPO ? "the worktree-lane block needs FLEET_E2E_REPO, which is unset" : sk.why}`);
}

// THE SKIP, ONE LINE, before the first step for the same reason as the plan above: a log of a run
// that left a unit out says so from its head, whatever the run then does. Not a PASS/FAIL/SKIP line
// either — it names units, not checks, and nothing counts it.
if (skip)
  console.log(`skip-units: [${SHARD_UNITS.filter((u) => skip.has(u.unit)).map((u) => u.unit).join(" ")}]`
    + " not run (FLEET_E2E_SKIP_UNITS) — their checks are unmeasured in this run, not passed");

// A SHARD THE PLAN LEAVES WITHOUT A UNIT says so from the head of its log, and the trail then does not
// demand rows from checks that never existed (e2e/trail.ts#run). Not a PASS/FAIL/SKIP line: it names a
// shard, not a check. Only the plan's emptiness counts — a shard that holds units and wrote no trail
// is still a red.
const emptyShard = shard && myUnits!.size === 0 ? `${shard.k}/${shard.n}` : undefined;
if (emptyShard)
  console.log(`shard ${emptyShard}: EMPTY — the plan leaves it no unit, so no unit check runs here and the three trail checks`
    + " that read earlier checks' rows (durable trail, phases sum, phases not vacuous) are not run — unmeasured, not passed");

const unitMs = new Map<string, number>();
const moduleMs = new Map<string, number>();
let completed = false;
try {

// THE BASE FIXTURE OF A FILTERED RUN THAT SKIPS slots.ts. The whole suite opens slot 1 and slot 2
// in its first server-touching family (slots.ts, the same two calls) and never closes them
// before restart.ts — so every module in between meets an open PLAIN slot 2 and uses it as its
// non-worktree negative control (`/api/slots/2/diff|land|shelve|risk|commit|merge` → 400). A run
// that skips slots.ts must re-create that world or those controls measure "no such slot" instead:
// `--shard 2/4` on 2026-09-13 failed `shelve rejects a non-worktree slot` exactly so.
// The CONDITION is "slots.ts is not running", which in shard mode is exactly the old
// `!myUnits.has("core")` (slots.ts belongs to `core` and to no other unit) and in module mode is
// the fixture `server:slots-1-2-open` the plan reports as planted. The flag-less run reaches this
// state through slots.run() as before and plants nothing.
// Slot 1's cwd is a throwaway repository the runner makes, not `~/claude-fleet`: behind Fleet's fence
// HOME carries no such name, and the runner's own tree carries the Game-Maker fixture
// (e2e/base-fixture.ts).
if (willRun && !willRun.has("slots")) {
  const o1 = await post("/api/slots/1/open", { cwd: baseFixtureRepo() });
  const o2 = await post("/api/slots/2/open", { cwd: "~" });
  if (!o1.ok || !o2.ok) throw new Error(`base fixture: slot 1 → ${o1.status}, slot 2 → ${o2.status}`);
}

for (const step of steps) {
  if (step.lane && !REPO) continue;
  if (plan && !plan.run.includes(step.module)) continue;
  const owner = [step.unit, ...(step.alsoIn ?? [])].find((u) => !myUnits || myUnits.has(u));
  if (!owner) continue;
  const t0 = Date.now();
  await step.run();
  unitMs.set(owner, (unitMs.get(owner) ?? 0) + (Date.now() - t0));
  moduleMs.set(step.module, (moduleMs.get(step.module) ?? 0) + (Date.now() - t0));
}

// --- the run's own per-check trail. Last on purpose: it compares its row count against every
// check the suite has recorded, so it must see all of them.
await trail.run({ emptyShard });
completed = true;
} finally {
  // A late section may still throw, but it must not erase the checks that already ran. Printing in
  // finally preserves that evidence; the original error is deliberately rethrown by try/finally.
  if (!completed && results.length) console.log(results.join("\n"));
}

// the reminder goes HERE, not with the plan above: a reader who judges a run by its tail must meet
// the fact that this one was filtered within a few lines of `ALL PASS`.
if (plan)
  console.log(`modules: ${plan.run.length} of ${MODULE_FIXTURES.length} modules ran, ${plan.skipped.length} skipped`
    + " — a FILTERED run is a PREVIEW: it says only that the checks below passed, it is never a gate,"
    + " and a red one alone does not distinguish a product failure from missing setup");

// the shard's own measurement, BEFORE the results so the tail stays what every reader judges by
if (shard) {
  const ran = SHARD_UNITS.filter((u) => myUnits!.has(u.unit)).map((u) => u.unit);
  console.log(`shard ${shard.k}/${shard.n}: units=[${ran.join(" ")}]`);
  for (const u of ran) console.log(`shard-unit ${u} ${unitMs.get(u) ?? 0} ms`);
}
// every run, sharded or not, so the next full run measures each module without an extra run
for (const [m, ms] of moduleMs) console.log(`module ${m} ${ms} ms`);
console.log(results.join("\n"));
// a quarantined failure is named right above the tail, never only far up in the list: it does not
// decide the verdict below, and a reader of the tail must still meet it (e2e/harness.ts#check)
if (quarantineLine()) console.log(quarantineLine());
console.log(failures() ? `\n${failures()} FAILURES` : "\nALL PASS");
// WHAT A RED NEEDLE PROBE FOUND GONE (e2e/repair-evidence.ts): one JSON line each, after the verdict, so it stands in
// the shard's 40-line tail, and server/proc.ts#retainSection keeps it in the row's 4 KB. A green run writes none.
for (const l of evidenceLines) console.log(l);
// …and the unit tests' counts (e2e/unit-suite.ts), after the verdict for the same reason: the audit row reads them off
// the shard's tail (server/audit-unit-suite.ts#unitTestsOfTail). Only a run that ran the unit set prints it.
if (unitSuite.countsLine()) console.log(unitSuite.countsLine());
process.exit(failures() ? 1 : 0);
