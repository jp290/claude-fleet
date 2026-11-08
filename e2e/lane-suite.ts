// e2e for LANE SUITES IN THE REMOTE HELPER PORTAL (server.ts, grep `LaneSuiteJob`) — the second
// job kind: a lane hands its own `./e2e-isolated.sh` PREVIEW to another machine instead of holding
// this box's single suite mutex for it.
//
// WHY IT LIVES IN THE MAIN RUNNER and not beside e2e/helper-portal.ts in the postland harness.
// That module needs `FLEET_POSTLAND_AUDIT_CMD`, because an audit job IS the tier-2 queue and the
// queue is unreachable without it. A lane-suite job needs no such env at all — the LANE offers it —
// so the constraint that forced its sibling into a hand-started harness does not apply here, and
// the placement rule that does apply says put it where something actually runs it: the post-land
// audit fires `./e2e-isolated.sh` ~9 min after every land, while `./e2e-postland-audit.sh` runs
// only when a human starts it ("kein Gate faehrt sie, also rottet sie unbemerkt", once for months).
//
// THE ONE INVARIANT UNDER TEST is the owner's, unchanged from the audit half — work is taken over,
// never doubled, never lost — plus the one this cut adds and that no other check in this repo can
// see: THE TREE THAT LEAVES IS THE LANE'S WORKING TREE. A bundle of HEAD is the plausible wrong
// implementation, and it fails SILENTLY: the suite runs, it passes, and it answers a question about
// code the lane has not got. (LS.3) is that assertion.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { AUTOS_TICK_MS, BASE, REPO, ROOT, UntilTimeout, until, check, get, plogRead, post, restartSrv, stopSrv, tmuxOut } from "./harness";
import { laneSuiteWatchMessage } from "../lane-signals";
import { openLane, type Lane } from "./lane-helpers";
import { suiteMeter, calmCase, laneDisplayName, laneTail, laneTitleOf, meterKind, meterLine, shortTitle, type MeterInput } from "../src/suitemeter";
import { CHECK_KIND, RUN_STATE } from "../src/board-words";
import { DAEMON_FEATURES, modulesEnv } from "../helper-daemon/daemon";
import { localProofFor, verificationProportionFor, type LocalProof, type LocalProofContext } from "../verify-proportion";
import { modulePlanFor, SERVER_MODULE_ANCHORS } from "../suite-modules";
import { fleetEventFrom } from "../server/types";

interface HelperJob {
  id: string; kind?: string; repo: string; main: string; branches: string[]; covers: number;
  oldestAt: number; claim: { name: string; claimedAt: number; expiresAt: number } | null;
  localRunning: boolean; untracked?: number; modules?: string[]; shard?: string;
}
interface HelperJobs { claimTimeoutMs: number; configured: boolean; jobs: HelperJob[] }
interface ClaimedJob {
  id: string; kind?: string; repo: string; main: string; mainSha: string; treeSha?: string;
  branch?: string; untracked?: number; claimedAt: number; expiresAt: number; name: string;
  modules?: string[]; shard?: string;
}
interface OfferView {
  id: string; state: string; branch: string; offeredAt: number; modules?: string[];
  commitSha: string | null; treeSha: string | null; untracked: number | null;
  claim: { name: string; claimedAt: number; expiresAt: number } | null;
  // `remote` and `treeSha` are OPTIONAL here on purpose, and it is the same rule
  // e2e/helper-portal.ts states about its own row type: what is under test is that the server
  // WRITES the provenance, and a type that made the field mandatory would let a server that never
  // wrote it take the module down with a TypeError instead of failing the named check. Measured:
  // stripping the remote block from laneSuiteView did exactly that until this line was written.
  result: {
    exitCode: number | null; result: string; reason?: string; tail?: string; trail?: string;
    checks?: { ran: number; failed: number } | null;
    // OPTIONAL for the same reason `remote` is, and it is the field (LS.4b) is about: a server that
    // stopped writing the names must fail the named check, not take the module down with a TypeError.
    fails?: string[];
    remote?: { name: string; claimedAt: number; reportedAt: number; clonedSha?: string;
      reason?: string; timeoutMs?: number;
      artifact?: { bytes: number; sha256: string; url: string } };
    treeSha?: string; ms?: number;
  } | null;
  // present on a SHARDED offer only (LS.shard) — OPTIONAL for the reason `remote` is
  shards?: { k: number; n: number; jobId: string; state: string; result?: string; ms?: number; name?: string }[];
}
interface HelperPresenceView {
  online: boolean; name: string | null; mode: string | null; lastSeenAgeMs: number | null;
  takesModules?: boolean;
}
interface OfferPayload {
  offer: OfferView | null; existing?: boolean; mayRunLocally?: boolean; error?: string;
  reason?: string;
  waitPolicy?: { freeMs: number; heldMs: number };
  suiteLock?: unknown;
  // OPTIONAL for the same reason `remote` is above: what is under test is that the server SENDS the
  // presence reading, and a mandatory field would let a server that stopped sending it take the
  // module down with a TypeError instead of failing the named check.
  helper?: HelperPresenceView;
}
// The event rows as GET /api/events carries them (the full trail; the poll carries a projected cut). Every field past `id` is OPTIONAL for the reason
// this module states about `remote` above: what is under test is that the SERVER writes them, and a
// mandatory field would let a server that stopped writing one take the module down with a TypeError
// instead of failing the named check.
interface EventRow {
  id: string; kind?: string; delivery?: string; status?: string; watchId?: string | null;
  receiverSlot?: number | null; receiverOpenedAt?: number | null; receiverIdleSec?: number;
  receiverSessionId?: string | null;
  subjectJobId?: string;
  payload?: { result?: string; branch?: string; exitCode?: number | null; fails?: string[];
    failCount?: number; tail?: string; reason?: string };
}
interface RedPreviewRow {
  eventId?: string; jobId?: string; at?: number; status?: string; branch?: string; result?: string;
  exitCode?: number | null; fails?: string[]; failCount?: number; tail?: string; door?: string;
  job?: { slot?: number; state?: string; helper?: string | null; treeSha?: string | null } | null;
}
interface PersistedLaneSuiteJob {
  id: string; state: string; offeredAt: number; claim: unknown; modules?: string[];
  claimWas?: { deviceId: string; name: string; claimedAt: number; expiresAt: number };
  endedAt?: number;
  // the VERDICT as it sits on disk — unknown, because (LS.6c) is about a row whose shape the
  // server does not vouch for: what is asserted there is that it comes back null, not its fields
  result?: unknown;
}

const DEVICE = "lanesuitedev01";     // matches the server's /^[a-z0-9]{8,32}$/
const DEVICE_NAME = "lane-suite box";
const OFFER_WIRE_KEYS = "id,state,branch,offeredAt,commitSha,treeSha,untracked,claim,result";
const keysOf = (value: unknown): string =>
  value && typeof value === "object" ? Object.keys(value).join(",") : "";
const persistedLaneSuiteJob = (id: string): PersistedLaneSuiteJob | undefined => {
  try {
    const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { laneSuiteJobs?: PersistedLaneSuiteJob[] };
    return state.laneSuiteJobs?.find((job) => job.id === id);
  } catch { return undefined; }
};

// A body reader that CANNOT take the run down. Every route below is expected to answer JSON, but a
// mutation under test can make one throw and answer a 500 with a non-JSON body — and a bare
// `.json()` then dies inside the module, which reads as "the suite crashed" rather than as the
// named check that was actually violated. A probe that could not run must fail as ITSELF.
const bodyOf = async <T>(res: Response): Promise<T & { error?: string }> => {
  const text = await res.text();
  try { return JSON.parse(text) as T & { error?: string }; }
  catch { return { error: `non-JSON answer (HTTP ${res.status}): ${text.slice(0, 160)}` } as T & { error?: string }; }
};

const git = (cwd: string, ...args: string[]): string =>
  spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).stdout?.toString().trim() ?? "";

// the lane's own scoped credential, read out of the persisted state. `openSlot` mints it and queues
// saveState BEFORE it awaits the pane spawn, so the route can answer a hair before the file carries
// it — poll for the shape, and a timeout still returns the last value read so a genuine absence
// fails its own check instead of hiding in a retry.
async function selfTokenOf(slot: number): Promise<string> {
  let seen = "";
  for (let i = 0; i < 60; i++) {
    try {
      seen = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
        { slots?: Record<string, { selfToken?: string }> }).slots?.[String(slot)]?.selfToken ?? "";
    } catch { /* mid-write */ }
    if (/^[0-9a-f]{32}$/.test(seen)) return seen;
    await Bun.sleep(50);
  }
  return seen;
}

export async function run(): Promise<void> {
  {
    const known = (branch: string): LocalProofContext["target"] =>
      ({ state: "known", branch, sha: "a".repeat(40), via: "laneBaseRef" });
    const checks = { "e2e/tasks.ts": 'export function run() { check("task spec", true); }' };
    const context = (branch: string): LocalProofContext => ({ target: known(branch), footprint: { checks } });
    const main = localProofFor(["e2e/tasks.ts"], context("main"));
    const integration = localProofFor(["e2e/tasks.ts"], context("overhaul"));
    check("(LP.spec main) the same covered diff on main defaults to a full preview",
      main.preview?.default === "full" && main.modules === undefined && main.preview.reason.includes("main-bound"),
      JSON.stringify(main));
    check("(LP.spec closure) a non-main target defaults to the exact transitive fixture closure",
      integration.preview?.default === "modules"
        && JSON.stringify(integration.modules) === '["slots","share","self-token","outcomes","tasks"]'
        && JSON.stringify(integration.preview.plan) === JSON.stringify(modulePlanFor(["tasks"])), JSON.stringify(integration));
    const before = "function laneSuiteView(j: {state:string}) {\n  return { state: j.state };\n}\n";
    const after = before.replace("state: j.state", "state: String(j.state)");
    const anchor = SERVER_MODULE_ANCHORS.find((a) => a.symbol === "laneSuiteView")!;
    const source = (checkSource: string, beforeSource = before, afterSource = after, patch = "@@ -2 +2 @@"): LocalProofContext =>
      ({ target: known("overhaul"), footprint: {
        server: { before: beforeSource, after: afterSource, patch }, checks: { "e2e/lane-suite.ts": checkSource },
      } });
    const call = `export function run() { check(${JSON.stringify(anchor.check)}, true); }`;
    const covered = localProofFor(["server.ts"], source(call));
    check("(LP.spec symbol) a changed server symbol requires its executable source and named check anchor",
      covered.preview?.coverage.state === "covered" && JSON.stringify(covered.modules) === '["lane-suite"]'
        && covered.preview.coverage.anchors[0]?.source === "server.ts#laneSuiteView", JSON.stringify(covered));
    const commented = localProofFor(["server.ts"], source(`// ${call}`));
    check("(LP.spec comment) a check anchor present only in comments cannot prove coverage",
      commented.preview?.default === "full" && commented.preview.coverage.state === "unknown"
        && commented.preview.reason.includes("missing executable check anchor"), JSON.stringify(commented));
    const unproven = localProofFor(["server.ts"], source(call,
      before.replaceAll("laneSuiteView", "unproven"), after.replaceAll("laneSuiteView", "unproven")));
    check("(LP.spec unknown symbol) an unmapped symbol is named in the full fallback",
      unproven.preview?.default === "full" && unproven.preview.reason.includes("server.ts#unproven"), JSON.stringify(unproven));
    const seam = localProofFor(["server.ts"], source(call, before + "const globalSeam = 1;\n",
      after + "const globalSeam = 2;\n", "@@ -4 +4 @@"));
    check("(LP.spec seam) changed globals cannot borrow an adjacent function's coverage",
      seam.preview?.default === "full" && seam.preview.reason.includes("global or unrecognized"), JSON.stringify(seam));
    const unknown = localProofFor(["e2e/tasks.ts"], { ...context("overhaul"),
      target: { state: "unknown", via: "laneBaseRef", reason: "no target metadata" } });
    check("(LP.spec unknown target) missing target provenance keeps a covered diff full",
      unknown.preview?.default === "full" && unknown.modules === undefined && unknown.preview.reason.includes("no target metadata"),
      JSON.stringify(unknown));
    const wrapper = localProofFor(["e2e-isolated.sh"], context("overhaul"));
    check("(LP.spec wrapper) a wrapper is a named full fallback even on a non-main target",
      wrapper.preview?.default === "full" && wrapper.preview.reason.includes("e2e-isolated.sh"), JSON.stringify(wrapper));
    const docs = localProofFor(["docs/guide.md"], context("main"));
    check("(LP.spec docs) docs-only still owes install,pins and no preview",
      docs.preview?.default === "none" && docs.isolatedPreview === false && docs.steps.join(",") === "install,pins", JSON.stringify(docs));
    check("(LP.spec gates) preview selection never makes source work docs-proportional",
      verificationProportionFor(["e2e/tasks.ts"]).proportional === false
        && verificationProportionFor(["server.ts"]).proportional === false
        && verificationProportionFor(["docs/guide.md"]).proportional === true);
  }

  // ===== (LS.meter) THE SUITE METER'S STATION MODEL, RUN — no server, no DOM ====================
  // src/suitemeter.ts decides which station every suite row sits at on the board's thermometer and
  // how its lane is named. The rules are the owner's reading of the meter: one ball per wire row,
  // at the station its run is AT, the lane named so two lanes never read alike.
  {
    const base: MeterInput = { instance: "example-host", gate: null, audit: null, offers: [], devices: [], slots: [] };
    const at = (m: ReturnType<typeof suiteMeter>) => m.balls.map((b) => `${b.station}:${b.name}:${b.tone}`).sort().join(" ");
    const none = suiteMeter(base);
    check("(LS.meter) a server that sends no gate yields NO balls and an UNKNOWN lock (null), never 'free'",
      none.balls.length === 0 && none.lock === null, JSON.stringify(none));
    const free = suiteMeter({ ...base, gate: { lock: null, reports: [] } });
    check("(LS.meter) a served gate with no lock dir is 'free' and draws nothing",
      free.balls.length === 0 && free.lock === "free", JSON.stringify(free));
    const rep = (slot: number, phase: string, exitCode: number | null = null) =>
      ({ slot, label: `L${slot}`, phase, suite: "e2e-isolated", exitCode, at: slot, origin: "lane", branch: null });
    const phases = suiteMeter({ ...base, gate: { lock: null,
      reports: [rep(1, "waiting"), rep(2, "running"), rep(3, "done", 0), rep(4, "failed", 1)] } });
    check("(LS.meter) a lane's own phases sit at wait / run / done, green and red told apart",
      at(phases) === "done:Slot 3:ok done:Slot 4:red run:Slot 2:plain wait:Slot 1:plain", at(phases));
    check("(LS.meter) a failed run says its exit code beside the suite",
      phases.balls.find((b) => b.slot === 4)?.what === "e2e-isolated · exit 1",
      JSON.stringify(phases.balls.find((b) => b.slot === 4)));
    const running = suiteMeter({ ...base, gate: { lock: null, reports: [rep(2, "running")] } });
    const done = suiteMeter({ ...base, gate: { lock: null, reports: [rep(2, "done", 0)] } });
    check("(LS.meter) one run keeps ONE key from running to done — the ball moves, it is not replaced",
      running.balls[0]?.key === done.balls[0]?.key && running.balls[0].station !== done.balls[0].station,
      `${running.balls[0]?.key} → ${done.balls[0]?.key}`);
    const offers = suiteMeter({ ...base,
      slots: [{ id: 5, label: null, branch: "fleet/260918203940-4198" }, { id: 6, label: "Queue", branch: "fleet/x-aaaa" }],
      offers: [
        { slot: 5, branch: "fleet/260918203940-4198", state: "open", device: null, at: 1, result: null },
        { slot: 6, branch: "fleet/x-aaaa", state: "claimed", device: "workhorse", at: 2, result: null },
        { slot: 7, branch: "fleet/y-bbbb", state: "reported", device: "workhorse", at: 3, result: "red" },
      ] });
    check("(LS.meter) offers: open waits, claimed runs on the helper, a red report lands red in done",
      at(offers) === "done:Slot 7:red helper:Slot 6:plain wait:Slot 5:plain", at(offers));
    const referenced = suiteMeter({ ...base, slots: [{ id: 17, label: "Build", branch: "fleet/x-aaaa", letter: "3A" }],
      gate: { lock: null, reports: [rep(17, "running")] } }).balls[0];
    check("(LS.meter) a lane uses its worktree letter, not a slot-number threshold or branch tail",
      referenced.name === "3A" && phases.balls[0].name === "Slot 1", referenced.name);
    check("(LS.meter) each run kind has an owner word and an English explanation",
      meterKind("land check").label === "Land check" && meterKind("land check").title.includes("before")
        && meterLine(referenced, 1000, true).at(-1) === "Preview"
        && meterKind("post-land check").label === "Check after land", meterLine(referenced, 1000).join(" · "));
    let meterClient = "", meterClientError = "";
    try { meterClient = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/src/board.ts`, "utf8"); }
    catch (e) { meterClientError = e instanceof Error ? e.message : String(e); }
    // The lane names live in client.ts (laneBandNames), the model that consumes them in board.ts
    // (meterModel) since the client split; the probe runs both halves together, unexported.
    let bandBalls: ReturnType<typeof suiteMeter>["balls"] = [];
    try {
      const namesSrc = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/src/client.ts`, "utf8");
      const namesStart = namesSrc.indexOf("const bandLetter =");
      const namesEnd = namesSrc.indexOf("// THE FOUR STATES A ROW", namesStart);
      const modelStart = meterClient.indexOf("export function meterModel()");
      const modelEnd = meterClient.indexOf("export const METER_TITLE", modelStart);
      if (namesStart < 0 || namesEnd < 0 || modelStart < 0 || modelEnd < 0) throw new Error("meter model or lane names missing");
      const source = (namesSrc.slice(namesStart, namesEnd) + meterClient.slice(modelStart, modelEnd)).replace(/^export /gm, "");
      const js = new Bun.Transpiler({ loader: "ts" }).transformSync(source);
      const fleet = [
        { id: 17, cwd: "/repo", label: "Main", worktree: null },
        { id: 18, cwd: "/lane-5a", label: "L18", worktree: { branch: "fleet/x-aaaa", letter: "A" } },
        { id: 19, cwd: "/lane-4a", label: "L19", worktree: { branch: "fleet/y-bbbb", letter: "A" } },
      ];
      const stacksOf = () => [
        { anchor: { id: 5 }, lanes: [fleet[1]] },
        { anchor: { id: 4 }, lanes: [fleet[2]] },
      ];
      const runModel = new Function("suiteMeter", "fleet", "stacksOf", "instanceName", "gateInfo",
        "postLandLive", "meterSuites", "helperDevicesInfo", "meterChecks", `${js}\nreturn meterModel();`);
      bandBalls = (runModel(suiteMeter, fleet, stacksOf, "example-host",
        { lock: null, reports: [rep(17, "running"), rep(18, "running"), rep(19, "running")] },
        null, [], [], []) as ReturnType<typeof suiteMeter>).balls;
    } catch (e) { meterClientError = e instanceof Error ? e.message : String(e); }
    check("(LS.meter) Checks uses each lane's full sidebar name when both stored letters are A",
      bandBalls.find((b) => b.slot === 18)?.name === "5A"
        && bandBalls.find((b) => b.slot === 19)?.name === "4A"
        && bandBalls.find((b) => b.slot === 17)?.name === "Slot 17",
      meterClientError || bandBalls.map((b) => `${b.slot}:${b.name}`).join(" "));
    // ONE LINE PER RUN since ab6c00d5 (owner 2026-10-08): the row's words are src/board.ts#runSentence,
    // whose kind word is meterKind(...).label; the hover keeps meterKind(...).title. Counted over code
    // with whole-line comments stripped, so a commented-out anchor cannot satisfy it.
    const meterCode = meterClient.replace(/^[ \t]*\/\/.*$/gm, "");
    const sentenceCode = /^function runSentence\(b: MeterBall\): string \{[\s\S]*?^\}/m.exec(meterCode)?.[0] ?? "";
    const meterWords = {
      sentenceLabel: /const kind = [^\n]*meterKind\(b\.kind\)\.label;/.test(sentenceCode)
        && /return `\$\{kind\} /.test(sentenceCode),
      rowUsesSentence: /el\("span", "w", runSentence\(b\)\)/.test(meterCode),
      hoverTitle: /line\.title = `[^`\n]*\$\{meterKind\(b\.kind\)\.title\}`/.test(meterCode),
    };
    check("(LS.meter) the right tab uses the row words and explains them on hover",
      !meterClientError && Object.values(meterWords).every(Boolean),
      meterClientError || `dead: ${Object.entries(meterWords).filter(([, ok]) => !ok).map(([k]) => k).join(",") || "-"}`);
    check("(LS.meter) an unlabelled lane is named by its branch's four hex, the part lanes do NOT share",
      laneTail("fleet/260918203940-4198") === "4198"
      && laneTail("fleet/260918-aepfel-oel-und-strassen-abcd") === "abcd"
      && laneTail("feature/login") === "feature/login",
      `${laneTail("fleet/260918203940-4198")} ${laneTail("fleet/260918-aepfel-oel-und-strassen-abcd")} ${laneTail("feature/login")}`);
    // === A TASK LANE'S NAME IN WORDS (owner 37439a62: „[Zitat entfernt]“; cdf43028: „[Zitat entfernt]“
    // ). The title is DERIVED from the founding card on every read —
    // its [TITEL] bracket, else its goal's first sentence, else the task text's own [TITEL] — and a
    // lane with nothing to derive from is named exactly as before.
    const longZiel = "[OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380] Owner woertlich: \"[Zitat entfernt]\".";
    check("(LS.title) a card goal that opens with [TITEL] is titled by the bracket, not by its prose",
      laneTitleOf(longZiel, "ROLLE: x") === "OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380",
      String(laneTitleOf(longZiel, "ROLLE: x")));
    check("(LS.title) a plain card goal is titled by its first sentence",
      laneTitleOf("Eine Session ohne Git hat eine Seitenleiste. Danach mehr.", "[ANDERS] x") === "Eine Session ohne Git hat eine Seitenleiste",
      String(laneTitleOf("Eine Session ohne Git hat eine Seitenleiste. Danach mehr.", "[ANDERS] x")));
    check("(LS.title) without a card goal the task text's leading [TITEL] is the fallback",
      laneTitleOf(null, "[OWNER-AUFTRAG 30.09. · Native Terminalfragen]\nOwner hat …") === "OWNER-AUFTRAG 30.09. · Native Terminalfragen"
        && laneTitleOf("", "[X]\n") === "X", String(laneTitleOf(null, "[OWNER-AUFTRAG 30.09. · Native Terminalfragen]\nOwner hat …")));
    check("(LS.title) RUECKFALL: no goal and no leading [TITEL] derives nothing — never the 'ROLLE:' head",
      laneTitleOf(null, "ROLLE: codex/gpt-6.1-sol/high\nZIEL: …") === null && laneTitleOf(undefined, undefined) === null
        && laneTitleOf(null, "text with a later [bracket]") === null, String(laneTitleOf(null, "ROLLE: codex/gpt-6.1-sol/high")));
    const cut = shortTitle("OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380");
    check("(LS.title) the short title is ~32 characters with an ellipsis; a short one is untouched",
      cut.length === 32 && cut.endsWith("…") && shortTitle("Kurz") === "Kurz", `${cut} (${cut.length})`);
    // === A SHOUTED [TITEL] READS IN SENTENCE CASE (owner 02.10.: „[Zitat entfernt]“ reads like
    // shouting). Display only: the derivation the server ships stays the card's own words (above).
    check("(LS.calm) a capitalised [TITEL] becomes 'Oberflaeche · I1 …' — abbreviations and words with digits stay",
      cut === "Oberflaeche · I1 stufe 1 + helf…"
        && calmCase("OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380") === "Oberflaeche · I1 stufe 1 + helfer-anzeige · ersetzt e7ded380",
      `${cut} / ${calmCase("OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380")}`);
    const calmCases: [string, string][] = [
      ["FLEET-BETRIEB · MAIN-WAHL UND UI (KLEIN)", "Fleet-Betrieb · MAIN-Wahl und UI (klein)"],
      ["DIE ZUSTELLUNG HÄLT, WAS DER KOPF SAGT · base overhaul", "Die zustellung hält, was der kopf sagt · base overhaul"],
      ["A/B-REPLAY LUNA · example-project · S5b-3p · OWNER-AUFTRAG 30.09.", "A/B-Replay luna · example-project · S5b-3p · Owner-Auftrag 30.09."],
    ];
    check("(LS.calm) every '·' part starts upper case, a hyphen part follows its upper-case head, MAIN/UI/A/B/S5b-3p/30.09. stay",
      calmCases.every(([a, b]) => calmCase(a) === b), JSON.stringify(calmCases.map(([a]) => calmCase(a))));
    check("(LS.calm) should-reject: a title already in mixed case is never touched — sentence case is for shouting only",
      ["Eine Session ohne Git hat eine Seitenleiste", "Demo 2 — (F1) Panel-Demo: Zeitstrahl unten", "Owner-Auftrag 30.09. · Native Terminalfragen"]
        .every((t) => calmCase(t) === t),
      calmCase("Demo 2 — (F1) Panel-Demo: Zeitstrahl unten"));
    check("(LS.calm) should-reject: the derived title itself keeps the card's capitals — calm case is the display's, never stored",
      laneTitleOf(longZiel, "ROLLE: x") === "OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE · ersetzt e7ded380",
      String(laneTitleOf(longZiel, "ROLLE: x")));
    check("(LS.title) the name is '<Lane-Referenz> · <Kurztitel>', and the reference alone without a title",
      laneDisplayName("3A", "Kurz") === "3A · Kurz" && laneDisplayName("3A", null) === "3A", laneDisplayName("3A", "Kurz"));
    const titled = suiteMeter({ ...base, slots: [{ id: 17, label: "⎇ task x-aaaa", branch: "fleet/261001-x-aaaa", letter: "3A",
      title: "OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE" }], gate: { lock: null, reports: [rep(17, "running")] },
      offers: [{ slot: 17, branch: "fleet/261001-x-aaaa", state: "claimed", device: "workhorse", at: 1, result: null }] }).balls;
    check("(LS.title) Checks rows name a titled lane '3A · <Kurztitel>' and carry the full title for the tooltip",
      titled.length === 2 && titled.every((b) => b.name === "3A · Oberflaeche · I1 stufe 1 + helf…"
        && b.title === "OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE"), JSON.stringify(titled.map((b) => [b.name, b.title])));
    check("(LS.title) …and the four hex leave the visible row (tooltip only) — but stay on an untitled lane, as before",
      titled.every((b) => !meterLine(b, 1000, true).includes("aaaa")) && meterLine(referenced, 1000, true)[0] === "aaaa",
      `${JSON.stringify(meterLine(titled[0]!, 1000, true))} / ${JSON.stringify(meterLine(referenced, 1000, true))}`);
    const landedWait = (title: string | null) => suiteMeter({ ...base, slots: [{ id: 17, label: null, branch: "fleet/b-2222", letter: "3A", title }],
      audit: { running: null, waiting: [{ repo: "r", main: "main", branch: "fleet/b-2222", mainAfter: "f00", at: 11 }], stats: null } }).balls[0]?.what;
    check("(LS.title) a folded land names its lane by title; untitled it keeps the four hex beside the name",
      landedWait("Kurz") === "after the land of 3A · Kurz" && landedWait(null) === "after the land of 3A (2222)",
      `${landedWait("Kurz")} / ${landedWait(null)}`);
    // the WIRE half: the server derives the title on the poll from the founding card and ships it;
    // the sidebar swaps only a dispatcher-written ⎇ label for it, never a hand-given one
    let titleWire = "", titleWireError = "";
    try {
      const src = dirname(realpathSync(`${ROOT}/node_modules`));
      titleWire = readFileSync(`${src}/server.ts`, "utf8");
      const cli = readFileSync(`${src}/src/client.ts`, "utf8");
      const start = cli.indexOf("export function laneLabel(");
      const end = cli.indexOf("\n}\n", start);
      if (start < 0 || end < 0) throw new Error("laneLabel missing from src/client.ts");
      const js = new Bun.Transpiler({ loader: "ts" }).transformSync(cli.slice(start, end + 3).replace(/^export /, ""));
      const laneLabel = new Function("shortTitle", "baseName", `${js}\nreturn laneLabel;`)(shortTitle,
        (p: string) => p.split("/").pop() ?? p) as (s: Record<string, unknown>) => string;
      const lane = { cwd: "/w/x", worktree: { branch: "fleet/261001-x-aaaa" }, taskTitle: "OBERFLAECHE · I1 STUFE 1 + HELFER-ANZEIGE" };
      const got = [laneLabel({ ...lane, label: "⎇ task x-aaaa" }), laneLabel({ ...lane, label: "Mein Name" }),
        laneLabel({ ...lane, label: "⎇ task x-aaaa", taskTitle: undefined }), laneLabel({ ...lane, label: null })];
      if (JSON.stringify(got) !== JSON.stringify(["Oberflaeche · I1 stufe 1 + helf…", "Mein Name", "⎇ task x-aaaa", "Oberflaeche · I1 stufe 1 + helf…"]))
        titleWireError = `sidebar labels: ${JSON.stringify(got)}`;
    } catch (e) { titleWireError = e instanceof Error ? e.message : String(e); }
    check("(LS.title) the sidebar shows the short title in place of the ⎇ label, keeps a hand label and falls back without a title",
      titleWireError === "", titleWireError || "laneLabel");
    check("(LS.title) the poll derives taskTitle from the founding card for a lane (no stored title)",
      /const title = s\.worktree \? laneTitleOf\(t\.card\?\.ziel, t\.text\) : null;/.test(titleWire)
        && /\.\.\.\(title \? \{ taskTitle: title \} : \{\}\)/.test(titleWire), titleWireError || "server.ts slot row");

    const holder = suiteMeter({ ...base, gate: { lock: { pid: 4242, alive: true, state: "overdue" }, reports: [] } });
    check("(LS.meter) a HELD mutex nobody named still puts a ball in 'run' — an empty run station would say 'nothing runs'",
      holder.lock === "overdue" && at(holder) === "run:Fleet:warn"
        && holder.balls[0].what === "pid 4242", JSON.stringify(holder));
    const named = suiteMeter({ ...base, gate: { lock: { pid: 4242, alive: true }, reports: [rep(2, "running")] } });
    check("(LS.meter) …but not beside a run that IS named — no phantom second holder",
      named.lock === "held" && at(named) === "run:Slot 2:plain", at(named));
    const stale = suiteMeter({ ...base, gate: { lock: { pid: 4242, alive: false }, reports: [] } });
    check("(LS.meter) should NOT draw a holder for a STALE lock — a finished suite's leftover dir is an idle machine",
      stale.lock === "stale" && stale.balls.length === 0, JSON.stringify(stale));
    const live = { running: { phase: "running" as const, repo: "claude-fleet", main: "main", mainSha: "abcdef0123456789",
      startedAt: 10, covers: ["fleet/a-1111"] }, waiting: [{ repo: "r", main: "main", branch: "fleet/b-2222", mainAfter: "f00", at: 11 }],
      stats: null };
    const serverAuditRow = { slot: null, label: "claude-fleet", phase: "running", suite: "e2e-isolated", exitCode: null,
      at: 9, origin: "server", branch: null };
    const audit = suiteMeter({ ...base, audit: live, gate: { lock: { pid: 1, alive: true }, reports: [serverAuditRow] } });
    check("(LS.meter) the post-land audit is ONE ball in 'run' (its slotless lock row steps aside), its folded land waits",
      at(audit) === "run:post-land check:plain wait:post-land check:plain"
        && audit.balls.find((b) => b.station === "run")?.what === "main@abcdef01"
        && audit.balls.find((b) => b.station === "wait")?.what === "after the land of Lane 2222 (2222)", JSON.stringify(audit.balls));
    // lands waiting for the same post-land run ARE that one run: a held Workhorse drew 130 deploys as
    // 130 balls under one key (owner 19.10.)
    const deploys = Array.from({ length: 130 }, (_, i) => ({ repo: "r", main: "main", branch: "fleet/deploy",
      mainAfter: `d${i}`, at: 100 + i, hold: "disk-space-held" as const }));
    const piled = suiteMeter({ ...base, audit: { running: null, stats: null, waiting: [...deploys,
      { repo: "r", main: "main", branch: "fleet/b-2222", mainAfter: "f00", at: 50 },
      { repo: "r", main: "next", branch: "fleet/c-3333", mainAfter: "f01", at: 60 }] } }).balls;
    const pile = piled.find((b) => b.key === "audit:wait:r:main");
    check("(LS.meter) waiting lands are ONE ball per repo and main, clocked from the oldest, saying when the disk holds them",
      piled.length === 2 && pile?.station === "wait" && pile.at === 50 && pile.what.startsWith("131 lands since ")
        && pile.what.endsWith(" · waiting for disk space")
        && piled.find((b) => b.key === "audit:wait:r:next")?.what === "after the land of Lane 3333 (3333)", JSON.stringify(piled));
    const onHelper = suiteMeter({ ...base, audit: live,
      devices: [{ name: "workhorse", claims: [{ kind: "audit", repo: "claude-fleet", ref: "main", expiresAt: 0 }] }] });
    check("(LS.meter) an audit a helper holds sits at 'helper' and names the device as its PLACE",
      onHelper.balls.find((b) => b.key === "audit:run")?.station === "helper"
        && onHelper.balls.find((b) => b.key === "audit:run")?.where === "workhorse", JSON.stringify(onHelper.balls));

    // === WHERE EACH RUN IS (owner, 2026-09-20: the meter is fleet-wide, so every ball must say
    // which machine it is on). The station answered it only by implication, and the one row that
    // did name a device carried it in `what`, the field the column truncates first.
    check("(LS.meter) a run on this box is placed at THIS fleet's own instance name",
      suiteMeter({ ...base, gate: { lock: null, reports: [rep(2, "running")] } }).balls[0]?.where === "example-host",
      JSON.stringify(suiteMeter({ ...base, gate: { lock: null, reports: [rep(2, "running")] } }).balls[0]));
    // an unnamed fleet says "this machine" rather than inventing a name two hosts could share —
    // the same rule FLEET_INSTANCE itself follows (src/protocol.ts#instanceNameFrom)
    check("(LS.meter) a fleet the operator never named places its runs at 'this machine', never at a made-up name",
      suiteMeter({ ...base, instance: null, gate: { lock: null, reports: [rep(2, "running")] } }).balls[0]?.where === "this machine",
      JSON.stringify(suiteMeter({ ...base, instance: null, gate: { lock: null, reports: [rep(2, "running")] } }).balls[0]));
    const placed = suiteMeter({ ...base, offers: [
      { slot: 5, branch: "fleet/x-aaaa", state: "open", device: null, at: 1, result: null },
      { slot: 6, branch: "fleet/y-bbbb", state: "claimed", device: "workhorse", at: 2, result: null }] });
    check("(LS.meter) an offer nobody took is placed 'unclaimed' — never at this machine, where it is NOT running",
      placed.balls.find((b) => b.slot === 5)?.where === "unclaimed"
        && placed.balls.find((b) => b.slot === 6)?.where === "workhorse",
      JSON.stringify(placed.balls.map((b) => [b.slot, b.where])));
    check("(LS.meter) every ball carries a place — none is served with an empty one",
      [...placed.balls, ...suiteMeter({ ...base, audit: live, gate: { lock: { pid: 1, alive: true },
        reports: [serverAuditRow] } }).balls].every((b) => b.where.length > 0), "a ball with where: ''");

    // === THE TICKET LINE AT THE MUTEX. e2e-stage.sh queues rather than races, and nothing on any
    // surface said how long that line was: a hand-started ./e2e-isolated.sh takes a ticket and files
    // no verify-intent, so a 20-minute hold used to be drawn with an empty waiting station behind it.
    const q = (n: number, pid: number, alive: boolean, position: number, sinceMs: number | null = 1000) =>
      ({ n, pid, alive, sinceMs, position });
    const queued = suiteMeter({ ...base, slots: [{ id: 5, label: null, branch: "fleet/x-aaaa", letter: "5A" },
      { id: 6, label: null, branch: "fleet/x-bbbb", letter: "6B" }], gate: {
      lock: { pid: 900, alive: true, owner: { slot: 5, branch: "fleet/x-aaaa" } }, reports: [],
      queue: [{ ...q(1, 901, true, 1), owner: { slot: 6, branch: "fleet/x-bbbb" } }, q(2, 902, true, 2)] } });
    check("(LS.meter) waiters name their slot and branch and say whose run is ahead",
      queued.balls.filter((b) => b.station === "wait").length === 2
        && queued.balls.some((b) => b.name === "6B" && b.branch === "fleet/x-bbbb"
          && b.what === "waiting behind 5A · place 1/2")
        && queued.balls.some((b) => b.what === "waiting behind 6B · place 2/2"),
      JSON.stringify(queued.balls.map((b) => [b.station, b.what])));
    const firstWaiter = queued.balls.find((b) => b.name === "6B");
    check("(LS.meter) a narrow row reads branch, wait state, then kind",
      firstWaiter !== undefined && meterLine(firstWaiter, Date.now(), true)[0] === "bbbb"
        && meterLine(firstWaiter, Date.now(), true)[1] === "waiting behind 5A"
        && meterLine(firstWaiter, Date.now(), true)[2].startsWith("for ")
        && meterLine(firstWaiter, Date.now(), true).at(-1) === "Queued check run",
      JSON.stringify(firstWaiter && meterLine(firstWaiter, Date.now(), true)));
    const ownedHolder = queued.balls.find((b) => b.station === "run");
    check("(LS.meter) an unreported holder uses the same board name and branch as its lock owner",
      ownedHolder?.name === "5A" && ownedHolder.branch === "fleet/x-aaaa", JSON.stringify(ownedHolder));
    check("(LS.meter) missing owner metadata stays explicit instead of borrowing another lane",
      queued.balls.some((b) => b.name === "run 902" && b.branch === null), JSON.stringify(queued.balls));
    // a ticket whose process is gone is the wrappers' to reap, not this reader's to hide: it is
    // still part of what the directory says, and a silently dropped one would make the line look
    // shorter than the next contender will find it
    const orphan = suiteMeter({ ...base, gate: { lock: null, reports: [], queue: [q(3, 903, false, 0)] } });
    check("(LS.meter) a ticket whose process is gone is SHOWN and said to be gone, never silently dropped",
      orphan.balls.length === 1 && orphan.balls[0].tone === "warn"
        && /process gone/.test(orphan.balls[0].what), JSON.stringify(orphan.balls));
    check("(LS.meter) a server that sends no queue draws no waiters — absent is 'not reported', not 'nobody waits'",
      suiteMeter({ ...base, gate: { lock: { pid: 900, alive: true }, reports: [rep(2, "running")] } })
        .balls.filter((b) => b.kind === "queued check run").length === 0, "a phantom waiter");

    // === (LS.names) THE PRÜFUNGEN ROWS NAME A LANE BY BAND AND KURZTITEL (owner 26.09., note cdf43028:
    // „[Zitat entfernt]“). Two halves, each run from its source
    // and each run again on a mutant that brings the old naming back — a claim the mutant leaves green
    // would not be about the naming. The model: a waiter behind a TITLED lane says "waiting behind 0A",
    // the reference alone, while its own name carries the title. The board: the row's lane is
    // "0B <Kurztitel>", the branch's four hex only in the tooltip — visible for a lane without a band.
    let meterSrc = "", namesError = "";
    try { meterSrc = readFileSync(`${dirname(realpathSync(`${ROOT}/node_modules`))}/src/suitemeter.ts`, "utf8"); }
    catch (e) { namesError = e instanceof Error ? e.message : String(e); }
    const titledQueue = (src: string): string[] => {
      // the module's one import (its words, src/board-words.ts) is handed in: a Function body takes no import
      const js = new Bun.Transpiler({ loader: "ts" }).transformSync(src.replace(/^import [^\n]*$/gm, "").replace(/^export /gm, ""));
      const meter = new Function("CHECK_KIND", `${js}\nreturn suiteMeter;`)(CHECK_KIND) as typeof suiteMeter;
      const lane = (id: number, letter: string, tail: string) =>
        ({ id, label: null, branch: `fleet/261009-x-${tail}`, letter, title: `Titel von ${letter} mit genug Worten zum Kuerzen` });
      return meter({ ...base, slots: [lane(5, "0A", "aaaa"), lane(6, "0B", "bbbb"), lane(7, "0C", "cccc")], gate: {
        lock: { pid: 900, alive: true, owner: { slot: 5, branch: "fleet/261009-x-aaaa" } }, reports: [],
        queue: [{ ...q(1, 901, true, 1), owner: { slot: 6, branch: "fleet/261009-x-bbbb" } },
          { ...q(2, 902, true, 2), owner: { slot: 7, branch: "fleet/261009-x-cccc" } }] } })
        .balls.filter((b) => b.station === "wait").map((b) => `${b.name} | ${b.what}`);
    };
    const queueSays = (got: string[]) => JSON.stringify(got) === JSON.stringify([
      `0B · ${shortTitle("Titel von 0B mit genug Worten zum Kuerzen")} | waiting behind 0A · place 1/2`,
      `0C · ${shortTitle("Titel von 0C mit genug Worten zum Kuerzen")} | waiting behind 0B · place 2/2`]);
    const queueMutants = [
      ["let ahead = holderSlot !== null ? refOf(holderSlot) : holderName;", "let ahead = holderName;"],
      ["if (t.alive) ahead = t.owner?.slot !== null && t.owner?.slot !== undefined ? refOf(t.owner.slot) : name;", "if (t.alive) ahead = name;"],
    ].map(([from, to]) => meterSrc.replace(from, to));
    let queueGot: string[] = [], queueMutantsRed = false;
    try {
      queueGot = titledQueue(meterSrc);
      queueMutantsRed = queueMutants.every((m) => m !== meterSrc) && queueMutants.every((m) => { try { return !queueSays(titledQueue(m)); } catch { return false; } });
    } catch (e) { namesError ||= e instanceof Error ? e.message : String(e); }
    check("(LS.names) a waiter behind a titled lane says 'waiting behind 0A' — the reference alone, its own name keeps the title (mutants red)",
      !namesError && queueSays(queueGot) && queueMutantsRed, namesError || `${JSON.stringify(queueGot)} mutantsRed=${queueMutantsRed}`);

    // the board half: runWho and waitWord are cut from src/board.ts with laneWords, and run against a
    // stand-in el(); nameWithoutModel is the sidebar's rule (src/client.ts#laneLabel) restated
    type StandIn = { cls: string; kids: (string | StandIn)[]; append: (...k: (string | StandIn)[]) => void; textContent: string };
    const fakeEl = (_tag: string, cls: string, text?: string): StandIn => {
      const n: StandIn = { cls, kids: text === undefined ? [] : [text], append: (...k) => { n.kids.push(...k); },
        get textContent() { return n.kids.map((k) => typeof k === "string" ? k : k.textContent).join(""); } };
      return n;
    };
    const nameWithoutModel = (s: { label: string | null; worktree?: unknown; taskTitle?: string | null }) =>
      s.worktree && s.taskTitle && (!s.label || s.label.startsWith("⎇ ")) ? shortTitle(s.taskTitle) : s.label ?? "";
    const sliceOf = (src: string, from: string, to: string) => {
      const a = src.indexOf(from), b = src.indexOf(to, a);
      if (a < 0 || b < 0) throw new Error(`${from} missing from src/board.ts`);
      return src.slice(a, b);
    };
    const boardNames = (src: string) => {
      const code = sliceOf(src, "function waitBehind(", "// \"e2e-isolated\" broke at its hyphen")
        + sliceOf(src, "export function laneWords(", "\n}\n") + "\n}\n" + sliceOf(src, "export function branchDay(", "\n}\n") + "\n}\n";
      const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code.replace(/^export /gm, ""));
      return new Function("el", "nameWithoutModel", "shortTitle", "RUN_STATE", `${js}\nreturn { runWho, waitWord };`)(fakeEl, nameWithoutModel, shortTitle, RUN_STATE) as {
        runWho: (s: Record<string, unknown>, band: string | undefined) => StandIn; waitWord: (b: Record<string, unknown>) => string };
    };
    const TITLE = "Lupe Referenzen erklaeren und an der Stelle zeigen";
    const rowsOf = (src: string) => {
      const { runWho, waitWord } = boardNames(src);
      const wt = (tail: string) => ({ branch: `fleet/261009-lupe-referenzen-${tail}` });
      const who = (s: Record<string, unknown>, band?: string) => { const n = runWho(s, band); return { ref: (n.kids[0] as StandIn).textContent, text: n.textContent }; };
      return {
        titled: who({ id: 21, cwd: "/w", label: "⎇ 261009-lupe-referenzen-3a52", worktree: wt("3a52"), taskTitle: TITLE }, "0B"),
        untitled: who({ id: 22, cwd: "/w", label: "⎇ 261009-lupe-referenzen-4b63", worktree: wt("4b63"), taskTitle: null }, "0C"),
        hand: who({ id: 23, cwd: "/w", label: "Mein Name", worktree: wt("5c74"), taskTitle: null }, "0D"),
        bandless: who({ id: 24, cwd: "/w", label: "⎇ 261009-lupe-referenzen-6d85", worktree: wt("6d85"), taskTitle: null }),
        wait: waitWord({ station: "wait", what: "waiting behind 0A · place 1/2" }),
        waitUnnamed: waitWord({ station: "wait", what: "waiting behind run 902 · place 2/2" }),
      };
    };
    const rowsSay = (r: ReturnType<typeof rowsOf>) =>
      r.titled.ref === "0B" && r.titled.text === `0B ${shortTitle(TITLE)}`
      && r.untitled.ref === "0C" && r.untitled.text === "0C lupe referenzen" && r.hand.text === "0D Mein Name"
      && ![r.titled, r.untitled, r.hand].some((x) => /3a52|4b63|5c74/.test(x.text))
      && r.bandless.ref === "24" && r.bandless.text.includes("6d85")
      && r.wait === "waiting behind 0A" && r.waitUnnamed === "waiting";
    const boardMutants = [
      [/const name = !band \? nameWithoutModel\(s\)[\s\S]*?: nameWithoutModel\(s\);/, "const name = nameWithoutModel(s);"],
      ["return q ? q[1] : null;", "return null;"],
    ].map(([from, to]) => meterClient.replace(from as string | RegExp, to as string));
    let rows: ReturnType<typeof rowsOf> | null = null, boardMutantsRed = false;
    try {
      rows = rowsOf(meterClient);
      boardMutantsRed = boardMutants.every((m) => m !== meterClient) && boardMutants.every((m) => { try { return !rowsSay(rowsOf(m)); } catch { return false; } });
    } catch (e) { namesError ||= e instanceof Error ? e.message : String(e); }
    // the row is built from these two and its hover carries the branch: the anchors, comments stripped
    const rowWiring = {
      who: /const who = s\?\.cwd \? runWho\(s, bands\.get\(s\.id\)\)/.test(meterCode),
      wait: /el\("span", "w", `\$\{kind\} \$\{b\.station === "wait" \? waitWord\(b\) : RUN_STATE\.running\}`\)/.test(meterCode),
      hoverBranch: /line\.title = `\$\{b\.title \? [^\n]*\$\{runSentence\(b\)\} · \$\{b\.branch \?\? "branch not reported"\}/.test(meterCode),
    };
    check("(LS.names) a Checks row names its lane '0B <Kurztitel>' and says 'waiting behind 0A'; the four hex stand in the hover, visible only without a band (mutants red)",
      !namesError && rows !== null && rowsSay(rows) && boardMutantsRed && Object.values(rowWiring).every(Boolean),
      namesError || `${JSON.stringify(rows)} mutantsRed=${boardMutantsRed} dead=${Object.entries(rowWiring).filter(([, ok]) => !ok).map(([k]) => k).join(",") || "-"}`);
  }

  if (!REPO) return; // the runner only calls this inside its REPO block, but say so rather than throw

  // the portal's own credential, read once through the OWNER route — the only place it is handed out
  const helperToken = (await bodyOf<{ token?: string }>(await get("/api/helper/token"))).token ?? "";
  const HH = { "x-fleet-helper-token": helperToken };
  const hget = (path: string): Promise<Response> => fetch(BASE + path, { headers: HH });
  const hpost = (path: string, body: unknown): Promise<Response> =>
    post(path, body, { ...HH, "content-type": "application/json" });
  const jobs = async (): Promise<HelperJob[]> =>
    (await bodyOf<HelperJobs>(await hget(`/api/helper/jobs?deviceId=${DEVICE}`))).jobs ?? [];
  // the artefact rail is the one route on this perimeter that takes BYTES and not JSON
  const hpostRaw = (path: string, body: string): Promise<Response> =>
    fetch(BASE + path, { method: "POST", headers: { ...HH, "content-type": "text/plain; charset=utf-8" }, body });

  const selfPost = (path: string, token: string | undefined, body: unknown = {}): Promise<Response> =>
    fetch(BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token !== undefined ? { "x-fleet-self-token": token } : {}) },
      body: JSON.stringify(path === "/api/self/suite-offer"
        ? { owedReason: "asserted-contract", ...body as Record<string, unknown> } : body),
    });
  const selfGet = (path: string, token: string): Promise<Response> =>
    fetch(BASE + path, { headers: { "x-fleet-self-token": token } });
  const offerOf = async (token: string): Promise<OfferPayload> =>
    await bodyOf<OfferPayload>(await selfGet("/api/self/suite-offer", token));
  const gateOf = async (token: string): Promise<{ helper?: HelperPresenceView; localProof?: LocalProof & { offerBody?: { modules?: string[] } }; verify?: { cmd: string } | null; error?: string }> =>
    await bodyOf<{ helper?: HelperPresenceView; localProof?: LocalProof & { offerBody?: { modules?: string[] } }; verify?: { cmd: string } | null }>(await selfGet("/api/self/gate", token));
  // ONE heartbeat, sent immediately before an offer is MINTED. The offer door refuses to mint while
  // nothing is beating (LS.0), and the harness runs with a deliberately short online window
  // (FLEET_DEVICE_ONLINE_MS in e2e-isolated.sh) so that refusal is observable at all — which means
  // a beat from earlier in this module is not a standing permission and must not be treated as one.
  const beat = (): Promise<Response> => hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME });

  // THE RAIL'S TWO READ SURFACES. `events` is the owner poll's own array — the same rows the board
  // renders — and `reds` is the route this cut adds. Both are read fresh on every call: a snapshot
  // taken once and compared twice would turn a row that arrived late into a row that never came.
  const eventsOf = async (): Promise<EventRow[]> =>
    (await bodyOf<{ events?: EventRow[] }>(await get("/api/events"))).events ?? [];
  const suiteEventsFor = async (job: string): Promise<EventRow[]> =>
    (await eventsOf()).filter((e) => e.kind === "lane-suite" && e.subjectJobId === job);
  const redsOf = async (): Promise<RedPreviewRow[]> =>
    (await bodyOf<{ reds?: RedPreviewRow[] }>(await get("/api/lane-suite/reds"))).reds ?? [];

  // the audit ledger, counted in LINES. The main runner boots with no FLEET_POSTLAND_AUDIT_CMD, so
  // the file is typically absent — absent is 0 rows, which is exactly the quantity (LS.5) compares.
  const auditLines = (): number => {
    try { return readFileSync(`${ROOT}/post-land-audits.jsonl`, "utf8").split("\n").filter(Boolean).length; }
    catch { return 0; }
  };

  const ln: Lane = await openLane(REPO, "suiteoffer");
  const laneTok = await selfTokenOf(ln.slot);
  check("(LS) setup: the offering lane carries its own scoped credential",
    /^[0-9a-f]{32}$/.test(laneTok), `slot=${ln.slot} tok=${laneTok.slice(0, 8)}…`);
  // THE FIXTURE THE WHOLE MODULE TURNS ON: work the lane has NOT committed, plus an untracked file.
  // Nothing else in this suite hands a dirty tree to anything.
  const DIRTY = "the uncommitted line the helper must see";
  await Bun.write(`${ln.cwd}/suiteoffer.txt`, `suiteoffer work\n${DIRTY}\n`);
  await Bun.write(`${ln.cwd}/scratch-untracked.txt`, "never travels\n");
  check("(LS) setup: the lane's tree is dirty and carries one untracked file",
    git(ln.cwd, "status", "--porcelain").split("\n").filter(Boolean).length === 2,
    JSON.stringify(git(ln.cwd, "status", "--porcelain")));

  // ===== (LS.1) THE OFFER DOOR — the fifth lane-only route ======================================
  // The two scope rules of the /api/self family run in OPPOSITE directions, so which one a new
  // route joins is a decision, not a default. This one is lane-only: its answer is about a lane's
  // own working tree. A recognized non-lane credential must therefore get 409 and never 401 —
  // 401 would send a session hunting for a token it already holds.
  const sess = await bodyOf<{ slots: { id: number; cwd: string | null }[] }>(await get("/api/sessions"));
  const freeSlot = sess.slots.find((s) => !s.cwd)?.id ?? 0;
  check("(LS) setup: a free slot is available to stand in as a PLAIN (non-lane) session",
    freeSlot > 0, JSON.stringify(sess.slots.map((s) => s.id + (s.cwd ? "*" : ""))));
  await post(`/api/slots/${freeSlot}/open`, { cwd: "~" });
  const plainTok = await selfTokenOf(freeSlot);
  const plainOffer = await selfPost("/api/self/suite-offer", plainTok);
  const plainBody = await bodyOf<OfferPayload>(plainOffer);
  check("(LS) a PLAIN session's credential is refused 409 'not a lane' — never 401",
    plainOffer.status === 409 && (plainBody.error ?? "").includes("not a lane"),
    `${plainOffer.status} ${JSON.stringify(plainBody)}`);
  check("(LS) an unknown self token is refused 401, and a missing one too",
    (await selfPost("/api/self/suite-offer", "0".repeat(32))).status === 401
      && (await selfPost("/api/self/suite-offer", undefined)).status === 401);
  await post(`/api/slots/${freeSlot}/kill`, {});

  // ===== (LS.0) NO MACHINE, NO OFFER ============================================================
  // The rulebook tells a lane to hand its preview to the portal "if a helper device is online", and
  // until this cut a lane could not ask: the register is the OWNER's panel. So a lane in a fleet
  // where nothing was beating got an open job back and then waited out SUITE_OFFER_WAIT_FREE_MS
  // (180 s) for a claim that could not arrive. The rule is now answerable in one round trip.
  //
  // THE PRECONDITION IS MEASURED, NOT ASSUMED. Another module (e2e/watch.ts) enrols a device
  // earlier in this run, and the window is short but not zero — so this block first establishes
  // that nothing is inside it, and if something is, IT fails as itself rather than dressing a
  // timing accident up as a broken door.
  const gate0 = await gateOf(laneTok);
  check("(LS.0) precondition: no helper device is inside the online window at this point in the run",
    gate0.helper !== undefined && gate0.helper.online === false,
    `helper=${JSON.stringify(gate0.helper)}`);
  check("(LS.0) …and the gate carries the presence object itself — a lane can read it without the board",
    gate0.helper !== undefined && typeof gate0.helper.online === "boolean"
      && "name" in gate0.helper && "mode" in gate0.helper && "lastSeenAgeMs" in gate0.helper,
    JSON.stringify(gate0.helper));
  const t0 = Date.now();
  const dryRes = await selfPost("/api/self/suite-offer", laneTok);
  const dry = await bodyOf<OfferPayload>(dryRes);
  const dryMs = Date.now() - t0;
  check("(LS.0) THE OFFER IS REFUSED WITH A REASON, not with 180 s of silence — 200, offer:null",
    dryRes.status === 200 && dry.offer === null && dry.reason === "no helper online" && dryMs < 2000,
    `${dryRes.status} in ${dryMs}ms ${JSON.stringify(dry).slice(0, 200)}`);
  check("(LS.0) …and the refusal carries the same presence reading the gate served",
    dry.helper?.online === false, JSON.stringify(dry.helper));
  check("(LS.0) …and NOTHING was minted: a refused offer leaves no job on the portal",
    !(await jobs()).some((j) => j.kind === "lane-suite"),
    JSON.stringify((await jobs()).map((j) => `${j.kind}:${j.id}`)));

  // …and now a machine beats. The SAME call, the same lane, one heartbeat apart.
  check("(LS.0) setup: a stand-in device registers and is heard from",
    (await beat()).ok);
  const gate1 = await gateOf(laneTok);
  check("(LS.0) the gate flips to online and NAMES the machine that made it true",
    gate1.helper?.online === true && gate1.helper.name === DEVICE_NAME
      && (gate1.helper.lastSeenAgeMs ?? 1e9) < 5000,
    JSON.stringify(gate1.helper));

  const offer1Res = await selfPost("/api/self/suite-offer", laneTok);
  const offer1 = await bodyOf<OfferPayload>(offer1Res);
  check("(LS) the lane offers its preview suite and gets an open job back",
    offer1Res.ok && /^[0-9a-f]{12}$/.test(offer1.offer?.id ?? "") && offer1.offer?.state === "open"
      && offer1.offer.branch === ln.branch && offer1.existing === false,
    `${offer1Res.status} ${JSON.stringify(offer1.offer)}`);
  const jobId = offer1.offer?.id ?? "";
  // (LS.m) THE BOARD'S SUITE METER reads offers off the owner poll (server.ts#suiteOffersView): an
  // offer that never reached /api/sessions is a suite the owner cannot see waiting for a helper.
  const meterRow = async () => ((await (await get("/api/sessions")).json()) as
    { suiteOffers?: { slot: number; branch: string; state: string; device: string | null; result: string | null }[] })
    .suiteOffers?.find((r) => r.slot === ln.slot && r.branch === ln.branch);
  const mOpen = await meterRow();
  check("(LS.m) the owner poll carries the OPEN offer — no device, no result",
    mOpen?.state === "open" && mOpen.device === null && mOpen.result === null, JSON.stringify(mOpen));
  const offer2 = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
  check("(LS) a second offer returns the SAME job rather than minting a rival",
    offer2.existing === true && offer2.offer?.id === jobId, JSON.stringify(offer2).slice(0, 200));
  const read1 = await offerOf(laneTok);
  check("(LS) the lane reads its own offer back, with the waiting policy and the suite lock",
    read1.offer?.id === jobId && read1.waitPolicy?.freeMs === 180000 && read1.waitPolicy.heldMs === 800000
      && "suiteLock" in read1,
    JSON.stringify({ id: read1.offer?.id, wait: read1.waitPolicy }));

  // ===== (LS.2) ONE JOB LIST, TWO SOURCES =======================================================
  // The portal listed the audit queue and nothing else — `helperJobsView` had a single loop over
  // `auditQueue`, which is precisely why the owner's lane-suite run „[Zitat entfernt]“. The job
  // below reaches the same list through the second source, and `kind` is the whole difference the
  // other machine sees. (The audit side's `kind:"audit"` is asserted in e2e/helper-portal.ts, where
  // an audit job can exist at all.)
  const listed = (await jobs()).find((j) => j.id === jobId);
  check("(LS) THE OFFER IS IN THE PORTAL'S JOB LIST, marked kind:'lane-suite'",
    listed?.kind === "lane-suite" && listed.main === ln.branch && listed.claim === null,
    JSON.stringify(listed));
  check("(LS) …and it covers no land and claims no local run — a preview is neither",
    listed?.covers === 0 && listed.localRunning === false && listed.branches.join(",") === ln.branch,
    JSON.stringify({ covers: listed?.covers, localRunning: listed?.localRunning, branches: listed?.branches }));

  // ===== (LS.3) THE TREE THAT LEAVES IS THE WORKING TREE ========================================
  // Measured before it was built (design doc §3.1): `git stash create` writes a commit object and
  // LEAVES THE STASH STACK ALONE, which is the only reason it may be used here at all — CLAUDE.md
  // forbids bare `git stash`/`pop` because the stack is shared between the main checkout and every
  // worktree. All three halves are asserted: the uncommitted work travels, the stack is untouched,
  // and the transient ref the bundle needed is gone again.
  const stashBefore = git(ln.cwd, "stash", "list").split("\n").filter(Boolean).length;
  const claimRes = await hpost("/api/helper/claim", { jobId, deviceId: DEVICE });
  const claim = await bodyOf<{ job?: ClaimedJob }>(claimRes);
  check("(LS) the claim names the commit it took, its TREE, the clone branch and the untracked count",
    claimRes.ok && claim.job?.kind === "lane-suite" && /^[0-9a-f]{40}$/.test(claim.job.mainSha)
      && /^[0-9a-f]{40}$/.test(claim.job.treeSha ?? "") && claim.job.branch === `fleet-suite/${jobId}`
      && claim.job.untracked === 1 && claim.job.name === DEVICE_NAME,
    `${claimRes.status} ${JSON.stringify(claim).slice(0, 300)}`);
  const mClaimed = await meterRow();
  check("(LS.m) …then CLAIMED, naming the helper that runs it",
    mClaimed?.state === "claimed" && mClaimed.device === DEVICE_NAME, JSON.stringify(mClaimed));
  check("(LS) claiming an already-claimed preview is a 409 — even for the device that holds it",
    (await hpost("/api/helper/claim", { jobId, deviceId: DEVICE })).status === 409);
  const stashAfter = git(ln.cwd, "stash", "list").split("\n").filter(Boolean).length;
  check("(LS) THE STASH STACK IS UNTOUCHED — it is shared with the main checkout and every worktree",
    stashAfter === stashBefore, `before=${stashBefore} after=${stashAfter}`);
  check("(LS) the transient bundle ref is deleted again — no stray branch in the shared git dir",
    !git(ln.cwd, "show-ref").includes("fleet-suite"),
    git(ln.cwd, "show-ref").split("\n").filter((l) => l.includes("fleet-suite")).join(" | ") || "none");

  const bundleRes = await hget(`/api/helper/bundle/${jobId}`);
  const bytes = new Uint8Array(await bundleRes.arrayBuffer());
  const bundlePath = `${REPO}-lanesuite.bundle`;
  const clonePath = `${REPO}-lanesuite-clone`;
  await Bun.write(bundlePath, bytes);
  spawnSync("rm", ["-rf", clonePath]);
  // `-b` is not cosmetic: a bundle whose only ref is not HEAD clones WITHOUT A WORKING TREE and
  // says nothing about why (design doc M6). The branch name comes from the claim, never rebuilt here.
  const cloned = spawnSync("git", ["clone", "-q", "-b", claim.job?.branch ?? "", bundlePath, clonePath]);
  const clonedFile = ((): string => {
    try { return readFileSync(`${clonePath}/suiteoffer.txt`, "utf8"); } catch { return ""; }
  })();
  check("(LS) the bundle downloads and `git clone -b` produces a real working tree",
    bundleRes.ok && bytes.length > 0 && cloned.status === 0 && clonedFile !== "",
    `status=${bundleRes.status} bytes=${bytes.length} clone=${cloned.status} err=${cloned.stderr?.toString().trim().slice(0, 160)}`);
  check("(LS) THE UNCOMMITTED WORK TRAVELLED — the helper's tree carries what the lane never committed",
    clonedFile.includes(DIRTY),
    `file=${JSON.stringify(clonedFile.slice(0, 120))} head=${spawnSync("git", ["-C", clonePath, "log", "--oneline", "-1"]).stdout?.toString().trim()}`);
  check("(LS) …and the clone's tree is EXACTLY the tree the claim named (content-addressed, so it cannot drift)",
    git(clonePath, "rev-parse", "HEAD^{tree}") === claim.job?.treeSha,
    `clone=${git(clonePath, "rev-parse", "HEAD^{tree}")} claim=${claim.job?.treeSha}`);
  const untrackedInClone = existsSync(`${clonePath}/scratch-untracked.txt`);
  check("(LS) untracked files did NOT travel, and the job says how many stayed behind",
    !untrackedInClone && (await jobs()).find((j) => j.id === jobId)?.untracked === 1,
    `present=${untrackedInClone} untracked=${(await jobs()).find((j) => j.id === jobId)?.untracked}`);

  // ===== (LS.4) THE VERDICT NEVER TOUCHES THE AUDIT LEDGER ======================================
  // `post-land-audits.jsonl` answers joins over `mainSha`/`covers[].mainAfter`. A preview row has
  // neither — it would not FAIL those joins, it would answer them wrong. The positive control (an
  // audit report DOES add exactly one row) is in e2e/helper-portal.ts, where audit jobs exist.
  const ledgerBefore = auditLines();
  const TRAIL = "isolated-20260826T1200Z-9191";
  const resultRes = await hpost("/api/helper/result", {
    jobId, exitCode: 0, trail: TRAIL,
    tail: "PASS  a remote check\nPASS  another remote check\nALL PASS",
    // A MALFORMED clone sha, deliberately. The field arrives off the network, and the server's job
    // is to store a measurement or nothing at all — a rejected value that got stored anyway would
    // be worse than the absence it replaced, because the ledger reads the field as a measurement.
    clonedSha: "not-a-sha",
  });
  const resultBody = await bodyOf<{ kind?: string; result?: string }>(resultRes);
  check("(LS) the preview verdict is accepted and answers as its own kind",
    resultRes.ok && resultBody.kind === "lane-suite" && resultBody.result === "green",
    `${resultRes.status} ${JSON.stringify(resultBody)}`);
  check("(LS) THE AUDIT LEDGER DID NOT MOVE — a preview is not a post-land audit row",
    auditLines() === ledgerBefore, `before=${ledgerBefore} after=${auditLines()}`);
  const mDone = await meterRow();
  check("(LS.m) …then REPORTED green, still naming the helper after the claim is released",
    mDone?.state === "reported" && mDone.result === "green" && mDone.device === DEVICE_NAME, JSON.stringify(mDone));
  check("(LS) reporting released the job from the portal's list",
    !(await jobs()).some((j) => j.id === jobId), JSON.stringify((await jobs()).map((j) => `${j.kind}:${j.id}`)));

  // ===== (LS.5) THE RETURN PATH, WITH ITS PROVENANCE ============================================
  // The exit code and the tail were TYPED IN by a human on another machine (src/helper.ts#doReport
  // validates only /^-?\d+$/). A verdict served without the device name and the timestamps is the
  // one sentence a lane report may never write — "./e2e-isolated.sh green", full stop.
  const reported = await offerOf(laneTok);
  const verdict = reported.offer?.result;
  check("(LS) the lane reads its verdict back: state, exit code, checks and the trail id",
    reported.offer?.state === "reported" && verdict?.result === "green" && verdict.exitCode === 0
      && verdict.checks?.ran === 2 && verdict.checks.failed === 0 && verdict.trail === TRAIL,
    JSON.stringify({ state: reported.offer?.state, r: verdict?.result, e: verdict?.exitCode, c: verdict?.checks, t: verdict?.trail }));
  // …and a GREEN verdict names no failure. The field is PRESENT and EMPTY, which is the honest pair:
  // `result` says green, and an empty list is a measurement, not a missing one. (LS.4b) is the twin.
  check("(LS) a green preview carries an EMPTY fails[] — present, and never an invented name",
    Array.isArray(verdict?.fails) && verdict.fails.length === 0, JSON.stringify(verdict?.fails));
  // The negative half of the 2026-08-29 class-fix (its positive half is in e2e/helper-portal.ts and
  // e2e/helper-daemon.ts): a clone sha that is not one is DROPPED, and absence is what the reader
  // then sees — never the string that was sent.
  check("(LS) a malformed clone sha is refused into ABSENCE, not stored as if it were a measurement",
    verdict?.remote !== undefined && !("clonedSha" in verdict.remote),
    JSON.stringify(verdict?.remote));
  check("(LS) …MARKED REMOTE: the device name and both timestamps travel with the number",
    verdict?.remote?.name === DEVICE_NAME && verdict.remote.claimedAt === claim.job?.claimedAt
      && verdict.remote.reportedAt >= verdict.remote.claimedAt,
    JSON.stringify(verdict?.remote));
  // …and the question the tree sha exists to answer: has MY tree moved since I gave it away? The
  // commit sha wanders with the clock even on identical content (design doc M8); the tree sha does
  // not, so the lane recomputes it the same way the server took it.
  const freshCommit = git(ln.cwd, "stash", "create");
  const freshTree = git(ln.cwd, "rev-parse", `${freshCommit}^{tree}`);
  check("(LS) the verdict names the TREE it is about, and the lane can re-derive it from its own tree",
    verdict?.treeSha === claim.job?.treeSha && freshTree === verdict?.treeSha && /^[0-9a-f]{40}$/.test(freshTree),
    `verdict=${verdict?.treeSha?.slice(0, 8)} claim=${claim.job?.treeSha?.slice(0, 8)} fresh=${freshTree.slice(0, 8)} `
    + `(commit re-derived ${freshCommit.slice(0, 8)} vs claimed ${claim.job?.mainSha.slice(0, 8)} — the commit sha `
    + `carries a whole-second timestamp and may or may not differ; only the tree sha is asserted)`);

  // ===== (LS.4b) A RED PREVIEW MUST NAME WHAT FAILED ============================================
  // MEASURED 2026-09-05 on S2 (lane slot 5, job c893717a): a Workhorse preview came back RED after
  // 27 minutes — 1 of 3717 checks — and WHICH one was not answerable from this box. `tail` is
  // HELPER_TAIL_CAP bytes and a real ./e2e-isolated.sh ENDS in its trail checks, so on a run that
  // size the FAIL lines sit hundreds of kilobytes above the retained window. The lane ran the whole
  // suite locally to find out, i.e. the offer cost exactly the run it exists to save.
  //
  // THE REPORT BELOW CARRIES NO `fails` KEY, deliberately — that is what a portal report typed by a
  // human sends (src/helper.ts#doReport) and what any daemon from before 3974883 sends. So this
  // section measures the SERVER's own parser (`localFailNames`, the one the local audit path uses)
  // and not a field passed through: delete that call in reportLaneSuite and these checks go red.
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const redOfferRes = await selfPost("/api/self/suite-offer", laneTok);
  const redOffer = await bodyOf<OfferPayload>(redOfferRes);
  const redJob = redOffer.offer?.id ?? "";
  check("(LS.4b) setup: the lane offers a tree whose preview will come back RED",
    redOfferRes.ok && /^[0-9a-f]{12}$/.test(redJob) && redJob !== jobId,
    `${redOfferRes.status} ${JSON.stringify(redOffer.offer).slice(0, 160)}`);
  check("(LS.4b) setup: the stand-in device claims it",
    (await hpost("/api/helper/claim", { jobId: redJob, deviceId: DEVICE })).ok, redJob);
  // two spaces after FAIL and the harness's `  (detail)` suffix on one of them — the exact shape
  // e2e/harness.ts prints, because a parser that only handles the tidy line is not the one needed
  const RED_TAIL = "PASS  a check that held\n"
    + "FAIL  the land gate refuses a dirty tree  (want=0 got=2)\n"
    + "FAIL  the drift probe answers UNKNOWN as UNKNOWN\n2 FAILURES";
  const redRes = await hpost("/api/helper/result", { jobId: redJob, exitCode: 1, tail: RED_TAIL });
  const redBody = await bodyOf<{ result?: string; artifactAt?: number }>(redRes);
  check("(LS.4b) the red verdict is accepted and hands back the ROW KEY an upload must name",
    redRes.ok && redBody.result === "red" && typeof redBody.artifactAt === "number",
    `${redRes.status} ${JSON.stringify(redBody)}`);
  const redVerdict = (await offerOf(laneTok)).offer?.result;
  check("(LS.4b) THE LANE READS THE NAMES: fails[] carries the check names, detail suffix cut",
    redVerdict?.result === "red" && redVerdict.fails?.length === 2
      && redVerdict.fails[0] === "the land gate refuses a dirty tree"
      && redVerdict.fails[1] === "the drift probe answers UNKNOWN as UNKNOWN",
    JSON.stringify({ r: redVerdict?.result, fails: redVerdict?.fails }));
  check("(LS.4b) …beside the count, not instead of it — a name and a number about the same run",
    redVerdict?.checks?.ran === 3 && redVerdict.checks.failed === 2 && redVerdict.exitCode === 1,
    JSON.stringify(redVerdict?.checks));

  // …AND THE WHOLE LOG BEHIND THEM. `fails[]` names the checks; the artefact rail is where the
  // output AROUND them lives. Until 2026-09-06 the daemon's uploader hung on `auditAt`, a key only
  // an AUDIT receipt carries, so a preview's suite.log died in that daemon's own `finally` on the
  // other machine. Same rail, same route, and still no ledger row — the two facts are independent.
  const REDLOG = `${RED_TAIL}\n`.repeat(64);
  const redSha = createHash("sha256").update(Buffer.from(REDLOG, "utf8")).digest("hex");
  const redUp = await hpostRaw(`/api/helper/artifact/${redJob}?at=${redBody.artifactAt ?? 0}`, REDLOG);
  const redUpBody = await bodyOf<{ artifact?: { bytes?: number; sha256?: string }; result?: string }>(redUp);
  check("(LS.4b) THE PREVIEW'S OWN suite.log UPLOADS, and the receipt echoes the verdict UNCHANGED",
    redUp.ok && redUpBody.artifact?.sha256 === redSha
      && redUpBody.artifact.bytes === Buffer.byteLength(REDLOG, "utf8") && redUpBody.result === "red",
    `${redUp.status} ${JSON.stringify(redUpBody)}`);
  const withArt = (await offerOf(laneTok)).offer?.result?.remote?.artifact;
  check("(LS.4b) …and the offer NAMES it — size, digest and the one route that serves the bytes",
    withArt?.sha256 === redSha && withArt.bytes === Buffer.byteLength(REDLOG, "utf8")
      && withArt.url === `/api/post-land-audits/artifact?at=${redBody.artifactAt ?? 0}`,
    JSON.stringify(withArt));
  check("(LS.4b) a log naming a verdict this preview never gave is 404, never filed onto the newest",
    (await hpostRaw(`/api/helper/artifact/${redJob}?at=1234567890123`, "x")).status === 404);
  check("(LS.4b) THE AUDIT LEDGER STILL DID NOT MOVE — the rail cannot reach it either",
    auditLines() === ledgerBefore, `before=${ledgerBefore} after=${auditLines()}`);

  // ===== (LS.8) THE VERDICT HAS A RAIL — a red preview no longer falls into an unread file ======
  // MEASURED TWICE on 2026-09-11 (jobs 968a80797a57 and 4b5599e7c78c). A reported RED landed in
  // `fleet.json#laneSuiteJobs` and then NOTHING happened: no board element reads that map, the
  // adjudication door is an AUDIT door and a preview is a job, and no watch can fire on it because
  // a lane may not subscribe (/api/self/watch answers a lane 409). The only channel left was the
  // lane writing the red into its own terminal report — so a red the lane did not mention, or did
  // not live to mention, was indistinguishable from a green. The first of the two lay two hours
  // unread; the second was seen only because that lane happened to be disciplined.
  //
  // The same gap has a LANE-facing half, measured 2026-09-12 at slot 4: unable to subscribe, a lane
  // polled GET /api/self/suite-offer turn after turn at the cost of its whole context per poll.
  //
  // THE TWO ROWS BELOW ARE THE FIX, and the asymmetry between them is the whole design. Both come
  // out of ONE mint (server.ts#mintLaneSuiteEvents) at the ONE place a preview verdict is ever
  // written (reportLaneSuite), which is why (LS.9) can prove the negative by construction.
  //
  // NOTHING HERE ASSERTS A DELIVERED PANE. This harness runs FLEET_CMD=true, so no pane is alive to
  // type into and the transport tick turns a pending row `receiver-gone` — which is the transport
  // working, not the rail failing. What is under test is that the ROW EXISTS, names the right
  // receiver, and carries the verdict; the status is printed, never asserted.
  const greenEvents = await suiteEventsFor(jobId);
  const greenLane = greenEvents.find((e) => e.receiverSlot === ln.slot);
  check("(LS.8) A GREEN PREVIEW REACHES THE OFFERING LANE — exactly one row, addressed to its pane",
    greenEvents.length === 1 && greenLane !== undefined && greenLane.delivery === "pane"
      && greenLane.receiverSlot === ln.slot,
    `${greenEvents.length} row(s): ${JSON.stringify(greenEvents.map((e) => ({ r: e.receiverSlot, d: e.delivery, s: e.status })))}`);
  // `idleSec: 0` is the measured half of it (2026-09-07, slot 10): a WORKING session never reaches
  // the 60 s default, so a row that waits for rest is a row that never arrives. And `watchId: null`
  // is the structural half — nobody subscribed, because a lane cannot.
  check("(LS.8) …and it waits for NO IDLE and holds NO watch: the two things a lane could not have",
    greenLane?.receiverIdleSec === 0 && greenLane.watchId === null,
    JSON.stringify({ idleSec: greenLane?.receiverIdleSec, watchId: greenLane?.watchId, status: greenLane?.status }));
  check("(LS.8) …carrying the verdict itself, not a pointer to it: result, exit code and the branch",
    greenLane?.payload?.result === "green" && greenLane.payload.exitCode === 0
      && greenLane.payload.branch === ln.branch && greenLane.payload.tail === "ALL PASS",
    JSON.stringify(greenLane?.payload));
  // THE COUNTER-DIRECTION of the same row, and the one that makes "no gate" checkable: a GREEN
  // preview files NOTHING for the owner. If it did, the rail would be noise within a day and the
  // reds route would stop being a list of things that need eyes.
  check("(LS.8) A GREEN PREVIEW FILES NOTHING FOR THE OWNER — no inbox row, and the reds list ignores it",
    !greenEvents.some((e) => e.receiverSlot === null)
      && !(await redsOf()).some((r) => r.jobId === jobId),
    JSON.stringify((await redsOf()).map((r) => `${r.jobId}:${r.result}`)));

  // …and the red one, which gets BOTH rows. The owner row is the one that does not depend on the
  // lane being well-behaved, or alive.
  const redEvents = await suiteEventsFor(redJob);
  const redLane = redEvents.find((e) => e.receiverSlot === ln.slot);
  const redOwner = redEvents.find((e) => e.receiverSlot === null);
  check("(LS.8) A RED PREVIEW REACHES THE LANE **AND** THE OWNER — two rows, one job, two receivers",
    redEvents.length === 2 && redLane?.delivery === "pane" && redOwner?.delivery === "inbox"
      && redOwner.receiverOpenedAt === null && redOwner.watchId === null,
    `${redEvents.length} row(s): ${JSON.stringify(redEvents.map((e) => ({ r: e.receiverSlot, d: e.delivery, s: e.status })))}`);
  // THE POINT OF THE OWNER ROW: `inbox` is not a pending state, so the transport tick never touches
  // it and no pane can turn it terminal. It is closed by a human reading it, and by nothing else.
  check("(LS.8) …and the owner's row is OUT OF THE TRANSPORT: status `inbox`, no receiver occupant to lose",
    redOwner?.status === "inbox" && redOwner.receiverSlot === null
      && (redOwner.receiverSessionId === undefined || redOwner.receiverSessionId === null),
    JSON.stringify({ status: redOwner?.status, slot: redOwner?.receiverSlot, sess: redOwner?.receiverSessionId }));
  check("(LS.8) …and both rows name WHAT failed, not merely that something did",
    redLane?.payload?.result === "red" && redLane.payload.exitCode === 1
      && redLane.payload.fails?.length === 2
      && redLane.payload.fails[0] === "the land gate refuses a dirty tree"
      && redOwner?.payload?.fails?.length === 2 && redOwner.payload.tail === "2 FAILURES",
    JSON.stringify({ lane: redLane?.payload, owner: redOwner?.payload }));
  // THE SAMPLE IS LABELLED AS ONE. `fails` is capped at LANE_SUITE_EVENT_FAILS_MAX because this row
  // rides the 2 s `/api/sessions` poll under a measured 14 KiB budget (e2e/tasks.ts), so on a real
  // 4000-check suite it is three names out of twelve — and `failCount` is what keeps that honest.
  // Here the two are equal (2 of 2), which is exactly why the check asserts the FIELD and not a
  // difference: a payload that dropped the count would still look right on this fixture.
  check("(LS.8) …and the TRUE failure count rides beside the sample, on both rows",
    redLane?.payload?.failCount === 2 && redOwner?.payload?.failCount === 2
      && greenLane?.payload?.failCount === 0,
    JSON.stringify({ lane: redLane?.payload?.failCount, owner: redOwner?.payload?.failCount,
      green: greenLane?.payload?.failCount }));
  // THE TWO ZEROES ARE DIFFERENT SENTENCES. `failCount === 0` on a GREEN means there were none; on
  // a RED it means the parser found no name in the retained tail — which is the exact state that
  // bought `fails[]` (2026-09-05, job c893717a: red 1 of 3717, and WHICH one was unanswerable from
  // this box). The hint is RENDERED here rather than source-scanned, because that is the only way
  // to see the sentence a pane would actually receive.
  const hintGreen = laneSuiteWatchMessage("j", { id: "e", kind: "lane-suite",
    payload: { result: "green", branch: "b", exitCode: 0, fails: [], failCount: 0, tail: "ALL PASS" } });
  const hintRedBlind = laneSuiteWatchMessage("j", { id: "e", kind: "lane-suite",
    payload: { result: "red", branch: "b", exitCode: 1, fails: [], failCount: 0, tail: "1 FAILURES" } });
  const hintRedCut = laneSuiteWatchMessage("j", { id: "e", kind: "lane-suite",
    payload: { result: "red", branch: "b", exitCode: 1, fails: ["a", "b", "c"], failCount: 12, tail: "12 FAILURES" } });
  check("(LS.8) the pane hint keeps a green's zero apart from a red whose names could not be read",
    hintGreen.includes("no failures") && !hintGreen.includes("could not be read")
      && hintRedBlind.includes("NO failing check name could be read"),
    `green=${JSON.stringify(hintGreen.slice(0, 130))} redBlind=${JSON.stringify(hintRedBlind.slice(0, 150))}`);
  check("(LS.8) …and a TRUNCATED list says so: the true count first, the sample named as a sample",
    hintRedCut.includes("12 failure(s), 3 named here") && hintRedCut.includes("the rest are on the job")
      && hintRedCut.length < 800,
    `${hintRedCut.length}B ${JSON.stringify(hintRedCut.slice(0, 180))}`);

  // ===== (LS.8b) THE STATE IS READABLE WITHOUT THE LANE ==========================================
  // The route reads the OWNER ROWS and joins the job, never the other way round: `laneSuiteJobs` is
  // bounded at LANE_SUITE_KEEP settled offers, so a busy fleet evicts a red out from under an owner
  // who has not looked yet. An open inbox row is never pruned (pruneFleetEvents drops terminal rows
  // only), which is what makes "still open" a durable fact rather than a lucky one.
  const reds = await redsOf();
  const mine = reds.find((r) => r.jobId === redJob);
  check("(LS.8b) THE OPEN RED PREVIEWS ARE A ROUTE: it names this job, its branch and its failures",
    mine !== undefined && mine.result === "red" && mine.branch === ln.branch
      && mine.eventId === redOwner?.id && mine.fails?.length === 2 && mine.failCount === 2
      && mine.status === "inbox",
    `${reds.length} red(s): ${JSON.stringify(reds.map((r) => `${r.jobId}:${r.result}:${r.status}`))}`);
  check("(LS.8b) …with the lane side JOINED, not assumed — which slot offered it and which machine ran it",
    mine?.job?.slot === ln.slot && mine.job.state === "reported" && mine.job.helper === DEVICE_NAME,
    JSON.stringify(mine?.job));
  // THE DOOR IS NAMED ON THE ROW, and it says what acknowledging does NOT do. A preview gates
  // nothing today, and a reader who mistook this list for an adjudication queue would be wrong in
  // the one direction this slice must not move.
  check("(LS.8b) …and the row names its own door and disclaims authority in the same sentence",
    (mine?.door ?? "").includes("/api/events/") && (mine?.door ?? "").includes("gates nothing"),
    JSON.stringify(mine?.door));
  // ACKNOWLEDGING IS WHAT CLOSES IT — the same door every other owner-inbox row uses, so there is
  // no second lifecycle to keep right. After the ack the row is terminal and leaves the list; the
  // fact that it HAPPENED stays on the event.
  const ackRes = await post(`/api/events/${redOwner?.id ?? ""}/ack`, {});
  const ackBody = await bodyOf<{ ok?: boolean; event?: { status?: string } }>(ackRes);
  check("(LS.8b) THE RED IS QUITTIERBAR: one ack closes the row through the ordinary owner door",
    ackRes.ok && ackBody.ok === true && ackBody.event?.status === "acknowledged",
    `${ackRes.status} ${JSON.stringify(ackBody).slice(0, 200)}`);
  check("(LS.8b) …and an acknowledged red leaves the OPEN list while the event itself remains",
    !(await redsOf()).some((r) => r.jobId === redJob)
      && (await suiteEventsFor(redJob)).some((e) => e.receiverSlot === null && e.status === "acknowledged"),
    JSON.stringify((await redsOf()).map((r) => r.jobId)));

  // ===== (LS.6) THE MUTEX: withdrawing is what gives the suite back ==============================
  // "I run it locally" must be a transition the server witnessed, not an intention in a pane —
  // otherwise nothing stops the tree being measured twice, which is the invariant the whole portal
  // exists for. So: withdraw returns 200 and that 200 is the permission; afterwards the job is
  // simply not there to claim.
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const offer3 = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
  const job3 = offer3.offer?.id ?? "";
  check("(LS) a settled offer does not block a new one — the lane may offer the next tree",
    offer3.existing === false && job3 !== jobId, JSON.stringify(offer3.offer).slice(0, 160));
  const wireGet = await offerOf(laneTok);
  const wd = await selfPost("/api/self/suite-offer/withdraw", laneTok);
  const wdBody = await bodyOf<OfferPayload>(wd);
  check("(LS) withdrawing an OPEN offer succeeds, and that 200 is the permission to run locally",
    wd.ok && wdBody.mayRunLocally === true && wdBody.offer?.state === "withdrawn",
    `${wd.status} ${JSON.stringify(wdBody.offer)}`);
  // The POST carries `waitPolicy` since 2026-09-13 (the saturated wait, server.ts#suiteOfferWait):
  // the one key added deliberately, and named here so any OTHER drift still fails this check.
  check("(LS.6) the GET, POST and free-withdraw wire shapes stay byte-for-byte closed over their keys",
    keysOf(wireGet) === "offer,waitPolicy,suiteLock,helper" && keysOf(wireGet.offer) === OFFER_WIRE_KEYS
      && keysOf(offer3) === "offer,existing,helper,waitPolicy" && keysOf(offer3.offer) === OFFER_WIRE_KEYS
      && keysOf(wdBody) === "ok,offer,mayRunLocally" && keysOf(wdBody.offer) === OFFER_WIRE_KEYS,
    JSON.stringify({ get: keysOf(wireGet), getOffer: keysOf(wireGet.offer), post: keysOf(offer3),
      postOffer: keysOf(offer3.offer), withdraw: keysOf(wdBody), withdrawOffer: keysOf(wdBody.offer) }));
  const withdrawnOnDisk = persistedLaneSuiteJob(job3);
  check("(LS.6) a FREE withdrawal persists its end without inventing a former claim",
    withdrawnOnDisk?.state === "withdrawn" && withdrawnOnDisk.claim === null
      && !("claimWas" in withdrawnOnDisk) && typeof withdrawnOnDisk.endedAt === "number"
      && withdrawnOnDisk.endedAt >= withdrawnOnDisk.offeredAt,
    JSON.stringify(withdrawnOnDisk));
  const claimWithdrawn = await hpost("/api/helper/claim", { jobId: job3, deviceId: DEVICE });
  check("(LS) A WITHDRAWN OFFER CANNOT BE CLAIMED — 404, and it is off the list",
    claimWithdrawn.status === 404 && !(await jobs()).some((j) => j.id === job3),
    `${claimWithdrawn.status} ${JSON.stringify(await bodyOf(claimWithdrawn))}`);
  check("(LS) withdrawing when there is no open offer is a 404, not a silent ok",
    (await selfPost("/api/self/suite-offer/withdraw", laneTok)).status === 404);

  // …and the other direction: while a machine really is running it, withdrawing is REFUSED, because
  // a 200 there would authorize the second run. Abandoning is the deliberate override (design doc
  // §5.3): a lane must be able to stop waiting on a helper that took the job and went quiet.
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const offer4 = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
  const job4 = offer4.offer?.id ?? "";
  const claim4 = await hpost("/api/helper/claim", { jobId: job4, deviceId: DEVICE });
  const claim4Body = await bodyOf<{ job?: ClaimedJob }>(claim4);
  check("(LS) setup: the fourth offer is claimed", claim4.ok, `${claim4.status}`);
  const wdHeld = await selfPost("/api/self/suite-offer/withdraw", laneTok);
  const wdHeldBody = await bodyOf<OfferPayload>(wdHeld);
  check("(LS) withdrawing a CLAIMED offer is refused — a 200 here would authorize a second run",
    wdHeld.status === 409 && (wdHeldBody.error ?? "").includes(DEVICE_NAME),
    `${wdHeld.status} ${JSON.stringify(wdHeldBody).slice(0, 200)}`);
  const wdAbandon = await selfPost("/api/self/suite-offer/withdraw", laneTok, { abandon: true });
  const wdAbandonBody = await bodyOf<OfferPayload>(wdAbandon);
  check("(LS) …and abandoning it deliberately succeeds, so a silent helper cannot deadlock the lane",
    wdAbandon.ok && wdAbandonBody.offer?.state === "abandoned" && wdAbandonBody.mayRunLocally === true,
    `${wdAbandon.status} ${JSON.stringify(wdAbandonBody.offer)}`);
  check("(LS.6) the claimed-withdraw wire stays closed while the durable row keeps holder provenance",
    keysOf(wdAbandonBody) === "ok,offer,mayRunLocally" && keysOf(wdAbandonBody.offer) === OFFER_WIRE_KEYS
      && !("claimWas" in (wdAbandonBody.offer ?? {})) && !("endedAt" in (wdAbandonBody.offer ?? {})),
    JSON.stringify({ withdraw: keysOf(wdAbandonBody), offer: keysOf(wdAbandonBody.offer) }));
  const abandonedOnDisk = persistedLaneSuiteJob(job4);
  check("(LS.6) a CLAIMED abandonment persists the holder, claim lifetime and end while clearing the live claim",
    abandonedOnDisk?.state === "abandoned" && abandonedOnDisk.claim === null
      && abandonedOnDisk.claimWas?.deviceId === DEVICE && abandonedOnDisk.claimWas.name === DEVICE_NAME
      && abandonedOnDisk.claimWas.claimedAt === claim4Body.job?.claimedAt
      && abandonedOnDisk.claimWas.expiresAt === claim4Body.job?.expiresAt
      && keysOf(abandonedOnDisk.claimWas) === "deviceId,name,claimedAt,expiresAt"
      && typeof abandonedOnDisk.endedAt === "number" && abandonedOnDisk.endedAt >= abandonedOnDisk.offeredAt,
    JSON.stringify({ response: claim4Body.job, persisted: abandonedOnDisk }));
  const lateResult = await hpost("/api/helper/result", { jobId: job4, exitCode: 0, tail: "ALL PASS" });
  check("(LS) a verdict arriving after the lane abandoned the job is refused — the lane owns the tree again",
    lateResult.status === 409, `${lateResult.status} ${JSON.stringify(await bodyOf(lateResult))}`);

  await restartSrv();
  await beat();
  const hydrationSave = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
  const hydrationSaveId = hydrationSave.offer?.id ?? "";
  const hydrationWithdraw = await selfPost("/api/self/suite-offer/withdraw", laneTok);
  const withdrawnAfterRestart = persistedLaneSuiteJob(job3);
  const abandonedAfterRestart = persistedLaneSuiteJob(job4);
  check("(LS.6) BOTH terminal records hydrate across a server restart and survive the next full state write",
    /^[0-9a-f]{12}$/.test(hydrationSaveId) && hydrationWithdraw.ok
      && withdrawnAfterRestart?.state === "withdrawn" && withdrawnAfterRestart.claim === null
      && !("claimWas" in withdrawnAfterRestart) && typeof withdrawnAfterRestart.endedAt === "number"
      && abandonedAfterRestart?.state === "abandoned" && abandonedAfterRestart.claim === null
      && abandonedAfterRestart.claimWas?.deviceId === DEVICE
      && abandonedAfterRestart.claimWas.name === DEVICE_NAME
      && abandonedAfterRestart.claimWas.claimedAt === claim4Body.job?.claimedAt
      && abandonedAfterRestart.claimWas.expiresAt === claim4Body.job?.expiresAt
      && typeof abandonedAfterRestart.endedAt === "number",
    JSON.stringify({ save: hydrationSaveId, free: withdrawnAfterRestart, held: abandonedAfterRestart }));

  // ===== (LS.6c) A MALFORMED VERDICT ON DISK MUST NOT TAKE THE OWNER POLL DOWN ==================
  // Measured, not imagined: a helper preview on 2026-09-20 died with "TypeError: undefined is not
  // an object (evaluating 'j.result.remote.reportedAt')" in suiteOffersView, because loadState
  // restored any persisted job whose id/cwd/state were strings and the meter's view then
  // dereferenced its verdict on the 2 s poll. ONE unreadable row 500'd /api/sessions for every
  // client of the fleet — the widest blast radius a sight-only surface can have.
  {
    const bad = "ffffffffffff";
    // the file is edited with the server STOPPED, as the pile fixture below does: a state write of the running server
    // between this write and the restart put its own rows back over it — the row was gone after the restart, or the
    // cleaned one back (merge-check runs 1019103236 and 1018194605)
    await stopSrv();
    const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { laneSuiteJobs?: Record<string, unknown>[] };
    const rows = state.laneSuiteJobs ?? [];
    rows.push({ id: bad, slot: 1, slotOpenedAt: Date.now(), repo: REPO, cwd: REPO, branch: "fleet/broken",
      offeredAt: Date.now(), state: "reported", commitSha: null, treeSha: null, untracked: null, claim: null,
      // the shape of an older generation: a verdict with NO remote block at all
      result: { exitCode: 0, result: "green", tail: "ALL PASS", checks: null, fails: [], ms: 1 } });
    state.laneSuiteJobs = rows;
    await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(state));
    await restartSrv();
    const poll = await get("/api/sessions");
    check("(LS.6c) a persisted verdict without a remote block does not break the owner poll",
      poll.ok, `status=${poll.status}`);
    const back = persistedLaneSuiteJob(bad);
    check("(LS.6c) the row survives the restart, its unreadable verdict does not",
      back?.state === "reported" && back.result === null, JSON.stringify(back?.result));
    // …and it LEAVES no fixture behind: a reported job with no verdict reads as an owed run to
    // every later consumer of this state (the program execution view's land door among them), so
    // the row is removed and the server restarted before the next module sees the file.
    await stopSrv();
    const cleaned = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { laneSuiteJobs?: Record<string, unknown>[] };
    cleaned.laneSuiteJobs = (cleaned.laneSuiteJobs ?? []).filter((j) => j.id !== bad);
    await Bun.write(`${ROOT}/fleet.json`, JSON.stringify(cleaned));
    await restartSrv();
    check("(LS.6c) the fixture row is gone again, so no later module inherits an owed preview",
      persistedLaneSuiteJob(bad) === undefined, JSON.stringify(persistedLaneSuiteJob(bad)));
  }

  // ===== (LS.7) THE LANE DISAPPEARS =============================================================
  // There is no drain behind a preview: its only interested party is one lane, and that lane can
  // land or be killed while the offer sits open. Identity is slot + openedAt, never the bare slot id.
  const gone: Lane = await openLane(REPO, "suitegone");
  const goneTok = await selfTokenOf(gone.slot);
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const goneOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", goneTok));
  const goneId = goneOffer.offer?.id ?? "";
  check("(LS) setup: a second lane offers its preview too",
    /^[0-9a-f]{12}$/.test(goneId), JSON.stringify(goneOffer.offer).slice(0, 160));
  await post(`/api/slots/${gone.slot}/kill`, {});
  for (let i = 0; i < 60; i++) {
    const sx = await bodyOf<{ slots: { id: number; cwd: string | null }[] }>(await get("/api/sessions"));
    if (!sx.slots.find((x) => x.id === gone.slot)?.cwd) break;
    await Bun.sleep(100);
  }
  const claimGone = await hpost("/api/helper/claim", { jobId: goneId, deviceId: DEVICE });
  const goneErr = (await bodyOf(claimGone)).error ?? "";
  // TWO refusals are correct here and which one is observed is a race with the 15 s lapse sweep:
  // 404 if the sweep already reaped the offer, 409 if the claim got there first and the liveness
  // check refused it. What is NOT negotiable is the SENTENCE — an offer whose lane was killed must
  // not be described as one the lane withdrew, which is what a shared terminal state made it say
  // on this module's first run.
  check("(LS) an offer whose LANE IS GONE is refused and reaped — nobody spends 13 min on it",
    (claimGone.status === 404 || claimGone.status === 409) && goneErr.includes("is gone")
      && !(await jobs()).some((j) => j.id === goneId),
    `${claimGone.status} ${JSON.stringify(goneErr)}`);

  // ===== (LS.9) THE COUNTER-PROBES — the rail must stay SILENT for everything that is not a verdict
  // A rail that fires on a non-event is worse than no rail: within a week the list is noise and the
  // owner stops reading it, which puts the red back where it was. So the three non-verdict endings
  // a preview has are measured HERE rather than argued from the code — a withdrawal, an abandonment
  // and a lane that died holding an offer.
  //
  // The first two are the jobs (LS.6) already ended: job3 was withdrawn free, job4 was abandoned
  // while the stand-in device held it. Neither ever carried a result, and the mint is reachable
  // from exactly one caller (reportLaneSuite, the only writer of a LaneSuiteResult) — so the
  // absence below is structural rather than a filter somebody has to keep remembering. That is the
  // reason it is worth asserting: the day a second mint site appears, this is what fails.
  check("(LS.9) A WITHDRAWN OFFER RAISES NOTHING — no lane row, no owner row, nothing on the reds list",
    (await suiteEventsFor(job3)).length === 0 && !(await redsOf()).some((r) => r.jobId === job3),
    `events=${JSON.stringify(await suiteEventsFor(job3))} reds=${JSON.stringify((await redsOf()).map((r) => r.jobId))}`);
  check("(LS.9) …and neither does an ABANDONED one, though a machine really was running it",
    (await suiteEventsFor(job4)).length === 0 && !(await redsOf()).some((r) => r.jobId === job4),
    `events=${JSON.stringify(await suiteEventsFor(job4))} reds=${JSON.stringify((await redsOf()).map((r) => r.jobId))}`);
  check("(LS.9) …and an offer whose LANE WAS KILLED raises nothing either — it was reaped, never reported",
    (await suiteEventsFor(goneId)).length === 0,
    JSON.stringify(await suiteEventsFor(goneId)));
  // …AND THE RED ROW SURVIVED THE RESTART (LS.6) — the check that makes the new hydration branch
  // (server/types.ts#fleetEventFrom, `kind === "lane-suite"`) non-vacuous. A validator that
  // rejected the persisted shape would DROP the row at the next boot, and the drop is silent: the
  // reds list would simply be empty again, which is byte-for-byte the failure this slice removes.
  // The row asserted here was acknowledged in (LS.8b), so what is proven is that it hydrates WITH
  // its payload and its terminal state, not merely that something with the right id came back.
  const survived = (await suiteEventsFor(redJob)).find((e) => e.receiverSlot === null);
  check("(LS.9) THE OWNER'S RED ROW HYDRATES ACROSS THE RESTART, payload and terminal state intact",
    survived?.status === "acknowledged" && survived.delivery === "inbox"
      && survived.payload?.result === "red" && survived.payload.fails?.length === 2
      && survived.payload.failCount === 2
      && survived.payload.branch === ln.branch && survived.payload.tail === "2 FAILURES",
    JSON.stringify({ status: survived?.status, payload: survived?.payload }));

  // ===== (LS.9b) A VERDICT FOR A SLOT THAT IS NO LONGER THE OFFERER ==============================
  // Slot ids are recycled, so `openedAt` is the only thing separating the lane that made an offer
  // from whoever holds that number now, and a preview verdict typed into the WRONG session would be
  // worse than none: it is a green about a tree that session never handed over.
  //
  // The refusal that produces the non-delivery is the CLAIM's, one layer up: `expireHelperClaims`
  // runs at the top of every result POST and reaps an offer whose occupation is gone, which clears
  // the live claim — so the verdict never reaches the mint at all. That is the honest reading of
  // this check and it is stated rather than dressed up: what is proven is that the occupation is
  // gone, the verdict is refused BY NAME, and NOTHING was minted for that job.
  const recycled: Lane = await openLane(REPO, "suiterecycle");
  const recycledTok = await selfTokenOf(recycled.slot);
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const recycledOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", recycledTok));
  const recycledJob = recycledOffer.offer?.id ?? "";
  const recycledClaim = await hpost("/api/helper/claim", { jobId: recycledJob, deviceId: DEVICE });
  check("(LS.9b) setup: a lane offers its preview and the stand-in device really claims it",
    /^[0-9a-f]{12}$/.test(recycledJob) && recycledClaim.ok,
    `job=${recycledJob} claim=${recycledClaim.status}`);
  await post(`/api/slots/${recycled.slot}/kill`, {});
  for (let i = 0; i < 60; i++) {
    const sx = await bodyOf<{ slots: { id: number; cwd: string | null }[] }>(await get("/api/sessions"));
    if (!sx.slots.find((x) => x.id === recycled.slot)?.cwd) break;
    await Bun.sleep(100);
  }
  const orphanRes = await hpost("/api/helper/result", { jobId: recycledJob, exitCode: 1, tail: "FAIL  something\n1 FAILURES" });
  const orphanErr = (await bodyOf(orphanRes)).error ?? "";
  check("(LS.9b) THE VERDICT IS REFUSED BY NAME, never typed into whoever holds that slot number now",
    orphanRes.status === 409 && orphanErr.includes("no live claim"),
    `${orphanRes.status} ${JSON.stringify(orphanErr)}`);
  check("(LS.9b) …and NOTHING was minted for it: not a pane row, and not an owner row either",
    (await suiteEventsFor(recycledJob)).length === 0
      && !(await redsOf()).some((r) => r.jobId === recycledJob),
    `events=${JSON.stringify(await suiteEventsFor(recycledJob))}`);

  // ===== (LS.9c) THE ONE SENTENCE THE BRIEF OWES A LANE ==========================================
  // The lane-facing half of this gap was a POLL: unable to subscribe, a lane read
  // GET /api/self/suite-offer turn after turn at the cost of its whole context per poll, and then
  // apologised for it. A delivery nobody is told about is only half a fix, so the founding brief
  // says it — and says it in the exit footer, which is the part of the brief every non-clarify lane
  // gets. Read out of the SERVER's own text rather than a copy, so a reworded footer fails here.
  const footerSrc = readFileSync(`${ROOT}/server.ts`, "utf8");
  const footer = footerSrc.slice(footerSrc.indexOf("function laneExitFooter("));
  const footerText = footer.slice(0, footer.indexOf("\n`;"));
  check("(LS.9c) the founding brief tells a lane the result COMES TO IT, and not to poll for it",
    footerText.includes("/api/self/suite-offer") && /[Dd]o not poll/.test(footerText)
      && footerText.includes("delivered into this pane"),
    JSON.stringify(footerText.slice(Math.max(0, footerText.indexOf("/api/self/suite-offer") - 120),
      footerText.indexOf("/api/self/suite-offer") + 160)));

  // ===== (LS.11) A RED GOES TO THE LANE'S LIVE PROGRAM MAIN, NOT TO THE OWNER ====================
  // The receiver fork of the mint (server.ts#mintLaneSuiteEvents) resolved widest-first: the
  // offering lane's Program. A lane that reports to a coordinator does not park its red on the
  // owner — the owner row is the fallback for a lane with NOWHERE else to go, and the measured
  // 2026-09-22 pile showed exactly what parking every red there costs. The binding is planted
  // rather than bootstrapped (the founding act is e2e/programs.ts's subject): what the fork reads
  // is programOccupancy — slot + openedAt of a living occupation — and a plain open session on a
  // free slot is exactly that. Addressing is asserted, never a pending status: the planted MAIN
  // has no agent, so the transport tick may terminate the pane row on its own schedule, which is
  // the transport working, not this rail failing.
  {
    const pileProgramRes = await post("/api/programs", {
      title: "Lane-suite MAIN routing probe",
      intent: "A program lane's red preview is its MAIN's to see first.",
      successCriterion: "The red row is addressed to the MAIN slot and no owner row exists.",
      nonGoals: [], decisions: [], evidence: [], openQuestions: [] });
    const pileProgram = ((await pileProgramRes.json()) as { program?: { id: string } }).program?.id ?? "";
    await post(`/api/programs/${pileProgram}/confirm`, {});
    await post(`/api/programs/${pileProgram}/activate`, {});
    const freeSlot = ((await (await get("/api/sessions")).json()) as
      { slots: { id: number; cwd: string | null }[] }).slots.find((s) => !s.cwd)?.id ?? 0;
    const mainOpen = await post(`/api/slots/${freeSlot}/open`, { cwd: REPO, label: "lanesuite-main" });
    let mainOpenedAt = 0;
    for (let i = 0; i < 50 && !mainOpenedAt; i++) {
      try {
        mainOpenedAt = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
          { slots?: Record<string, { openedAt?: number }> }).slots?.[String(freeSlot)]?.openedAt ?? 0;
      } catch { /* atomic state rename can race this read; retry */ }
      if (!mainOpenedAt) await Bun.sleep(100);
    }
    await stopSrv();
    const pileState = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { programs?: { id: string; main?: unknown }[] };
    for (const p of pileState.programs ?? []) if (p.id === pileProgram)
      p.main = { slot: freeSlot, openedAt: mainOpenedAt, sessionId: null, boundAt: Date.now() };
    writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(pileState, null, 2), { mode: 0o600 });
    await restartSrv();
    const pileTask = (await (await post("/api/tasks", { text: "lane-suite MAIN routing probe lane",
      repo: REPO, programId: pileProgram })).json()) as { task: { id: string } };
    const pileDispatch = await post(`/api/tasks/${pileTask.task.id}/dispatch`, {});
    const pileSlot = ((await pileDispatch.json()) as { slot?: number }).slot ?? 0;
    const pileTok = pileSlot ? await selfTokenOf(pileSlot) : "";
    check("(LS.11) setup: an activated program with a planted live MAIN, and a program-bound lane with a token",
      pileProgramRes.ok && !!pileProgram && mainOpen.ok && mainOpenedAt > 0 && pileSlot > 0 && !!pileTok,
      JSON.stringify({ program: pileProgram, main: [freeSlot, mainOpenedAt], lane: pileSlot, tok: !!pileTok }));
    await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
    const mainOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", pileTok));
    const mainJob = mainOffer.offer?.id ?? "";
    const mainClaim = await hpost("/api/helper/claim", { jobId: mainJob, deviceId: DEVICE });
    const mainRed = await hpost("/api/helper/result", { jobId: mainJob, exitCode: 1,
      tail: "FAIL  something\\n1 FAILURES" });
    const mainRows = await suiteEventsFor(mainJob);
    check("(LS.11) A PROGRAM LANE'S RED IS ADDRESSED TO ITS LIVE MAIN — two pane rows, and NO owner row, on the reds list, nowhere",
      /^[0-9a-f]{12}$/.test(mainJob) && mainClaim.ok && mainRed.ok
        && mainRows.length === 2
        && mainRows.some((e) => e.receiverSlot === pileSlot && e.delivery === "pane")
        && mainRows.some((e) => e.receiverSlot === freeSlot && e.delivery === "pane")
        && !mainRows.some((e) => e.receiverSlot === null)
        && !(await redsOf()).some((r) => r.jobId === mainJob),
      `${mainRed.status} rows=${JSON.stringify(mainRows.map((e) => ({ r: e.receiverSlot, d: e.delivery, s: e.status })))}`);

    // t | event | exclusive owner
    // 0 | red on HEAD | this program lane
    // 1 | green on HEAD | this program lane
    // 2 | newer red on another tree | this program lane
    {
      const mainTok = await selfTokenOf(freeSlot);
      await stopSrv();
      const state = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as {
        laneSuiteJobs?: Record<string, unknown>[]; merges?: Record<string, unknown>;
        slots?: Record<string, { cwd?: string; worktree?: { branch?: string } }>;
      };
      const lane = state.slots?.[String(pileSlot)];
      const headTree = git(lane?.cwd ?? "", "rev-parse", "HEAD^{tree}");
      const otherTree = spawnSync("git", ["-C", lane?.cwd ?? "", "mktree"],
        { input: "", encoding: "utf8" }).stdout.trim();
      const originalJobs = state.laneSuiteJobs ?? [];
      const red = originalJobs.find((j) => j.id === mainJob);
      const originalMerges = state.merges ?? {};
      const t = Date.now();
      const redId = "a1a1a1a1a1a1";
      const greenId = "b2b2b2b2b2b2";
      const mutationId = "c3c3c3c3c3c3";
      state.merges = { ...originalMerges, [String(pileSlot)]: {
        status: "blocked", landed: false, detail: "preview pointer fixture", branch: lane?.worktree?.branch, at: t,
      } };
      state.laneSuiteJobs = [...originalJobs.filter((j) => j.id !== mainJob),
        { ...red, id: redId, offeredAt: t, treeSha: headTree }];
      writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(state));
      await restartSrv();
      const next = async (): Promise<{ phase?: string; nextAction?: string } | undefined> => {
        const view = await bodyOf<{ programs?: { tasks?: { rows?: { id: string; phase?: string; nextAction?: string }[] } }[] }>(
          await selfGet("/api/self/program-execution", mainTok));
        return view.programs?.flatMap((p) => p.tasks?.rows ?? []).find((r) => r.id === pileTask.task.id);
      };
      const owed = await next();
      check("(LS.tree) a red on the current HEAD tree points at the owed preview",
        !!red && /^[0-9a-f]{40}$/.test(headTree) && otherTree !== headTree
          && owed?.phase === "REVIEWABLE" && (owed.nextAction ?? "").includes(`ran red (job ${redId})`),
        JSON.stringify({ headTree, otherTree, owed }));
      await stopSrv();
      const settled = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as typeof state;
      const redResult = red?.result as Record<string, unknown> | undefined;
      settled.laneSuiteJobs = [...(settled.laneSuiteJobs ?? []),
        { ...red, id: greenId, offeredAt: t + 1, treeSha: headTree,
          result: { ...redResult, result: "green", exitCode: 0, tail: "ALL PASS", fails: [], treeSha: headTree } },
        { ...red, id: mutationId, offeredAt: t + 2, treeSha: otherTree,
          result: { ...redResult, treeSha: otherTree } }];
      writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(settled));
      await restartSrv();
      const clear = await next();
      check("(LS.tree) green on HEAD settles its earlier red; a NEWER red mutation on another tree leaves NO red pointer",
        clear?.phase === "REVIEWABLE" && !!clear.nextAction && !clear.nextAction.includes("isolated suite preview"),
        JSON.stringify({ headTree, otherTree, clear }));
      await stopSrv();
      const clean = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as typeof state;
      clean.laneSuiteJobs = originalJobs;
      clean.merges = originalMerges;
      writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(clean));
      await restartSrv();
    }

    // ===== (LS.12) THE PROXY DOORS — the owner and the lane's own MAIN offer a LIVE lane's tree ====
    // Owner 2026-09-29, after nine local e2e runs queued up to 2 h on this box's mutex while the
    // workhorse sat empty: a lane whose harness has no quota left cannot ask, and a MAIN that wants
    // its lane's tree measured before the land had no door either. Two doors now reach the SAME
    // anlage as the lane's own (server.ts#laneSuiteOfferDoor): the tree, repo and branch come from
    // the lane's row, the verdict lands on the lane's job. What is under test: each door mints WITH
    // modules, the lane and both proxies read the one verdict, a second offer is the first one, and
    // every refusal — above all the program bracket on the MAIN door, which the mutation probe for
    // this cut removes.
    {
      const mainTok = await selfTokenOf(freeSlot);
      const laneRow = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
        { slots?: Record<string, { openedAt?: number; cwd?: string | null; worktree?: { branch?: string } | null }> })
        .slots?.[String(pileSlot)];
      const diskRow = (id: string): Record<string, unknown> | undefined => {
        try {
          return ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as { laneSuiteJobs?: Record<string, unknown>[] })
            .laneSuiteJobs ?? []).find((j) => j.id === id);
        } catch { return undefined; }
      };
      const diskRows = (): number => {
        try { return ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as { laneSuiteJobs?: unknown[] }).laneSuiteJobs ?? []).length; }
        catch { return -1; }
      };
      // …and a lane of ANOTHER program, the target the MAIN must be refused on
      const otherProgram = ((await (await post("/api/programs", {
        title: "Lane-suite foreign program", intent: "A lane the probe MAIN does not own.",
        successCriterion: "Its tree is never offered by another program's MAIN.",
        nonGoals: [], decisions: [], evidence: [], openQuestions: [] })).json()) as { program?: { id: string } }).program?.id ?? "";
      await post(`/api/programs/${otherProgram}/confirm`, {});
      await post(`/api/programs/${otherProgram}/activate`, {});
      const otherTask = (await (await post("/api/tasks", { text: "lane-suite foreign program lane",
        repo: REPO, programId: otherProgram })).json()) as { task?: { id: string } };
      const otherSlot = ((await (await post(`/api/tasks/${otherTask.task?.id}/dispatch`, {})).json()) as
        { slot?: number }).slot ?? 0;
      check("(LS.12) setup: the MAIN carries its own credential, the program lane its row, and a lane of another program exists",
        /^[0-9a-f]{32}$/.test(mainTok) && (laneRow?.openedAt ?? 0) > 0 && !!laneRow?.cwd && !!laneRow?.worktree?.branch
          && !!otherProgram && otherSlot > 0 && otherSlot !== pileSlot,
        JSON.stringify({ main: freeSlot, tok: !!mainTok, lane: laneRow, otherProgram, otherSlot }));
      const beatAsDaemon = (): Promise<Response> =>
        hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, features: [...DAEMON_FEATURES] });
      const ownerDoor = (slot: number | string): string => `/api/slots/${slot}/suite-offer`;
      const mainDoor = (slot: number | string): string => `/api/self/lanes/${slot}/suite-offer`;

      // --- (1) THE OWNER'S DOOR --------------------------------------------------------------------
      await beatAsDaemon();
      const ownerNonLane = await post(ownerDoor(freeSlot), {});
      const ownerNonLaneErr = (await bodyOf<OfferPayload>(ownerNonLane)).error ?? "";
      check("(LS.12 owner) a slot that is not a lane is refused 409 — the MAIN's own plain slot has no lane tree",
        ownerNonLane.status === 409 && ownerNonLaneErr.includes("not a live lane"),
        `${ownerNonLane.status} ${ownerNonLaneErr}`);
      const rowsBefore = diskRows();
      const ownerBad = await post(ownerDoor(pileSlot), { modules: ["security", "nope-module"] });
      const ownerBadErr = (await bodyOf<OfferPayload>(ownerBad)).error ?? "";
      check("(LS.12 owner) an unknown module is refused 400, naming it — and nothing is minted",
        ownerBad.status === 400 && ownerBadErr.includes("nope-module") && diskRows() === rowsBefore,
        `${ownerBad.status} ${ownerBadErr} rows ${rowsBefore}→${diskRows()}`);
      const ownerRes = await post(ownerDoor(pileSlot), { modules: ["security", "lane-suite"] });
      const ownerOffer = await bodyOf<OfferPayload>(ownerRes);
      const ownerJob = ownerOffer.offer?.id ?? "";
      const ownerDisk = diskRow(ownerJob);
      check("(LS.12 owner) the owner's door mints the LANE's job: its slot + openedAt, its branch and cwd, the modules in the runner's order",
        ownerRes.ok && ownerOffer.existing === false && /^[0-9a-f]{12}$/.test(ownerJob)
          && JSON.stringify(ownerOffer.offer?.modules) === '["lane-suite","security"]'
          && ownerDisk?.slot === pileSlot && ownerDisk.slotOpenedAt === laneRow?.openedAt
          && ownerDisk.branch === laneRow?.worktree?.branch && ownerDisk.cwd === laneRow?.cwd
          && ownerDisk.programId === pileProgram,
        `${ownerRes.status} ${JSON.stringify(ownerOffer.offer).slice(0, 200)} disk=${JSON.stringify(ownerDisk).slice(0, 240)}`);
      const laneSees = await offerOf(pileTok);
      check("(LS.12 owner) …and it IS the lane's open offer: the lane reads it on its own door",
        laneSees.offer?.id === ownerJob && laneSees.offer.state === "open",
        JSON.stringify(laneSees.offer).slice(0, 200));
      const mainAgain = await bodyOf<OfferPayload>(await selfPost(mainDoor(pileSlot), mainTok, { modules: ["lane-suite"] }));
      const laneAgain = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", pileTok));
      check("(LS.12) a second offer while one is open returns THAT one with existing:true — on the MAIN's door and on the lane's",
        mainAgain.existing === true && mainAgain.offer?.id === ownerJob
          && laneAgain.existing === true && laneAgain.offer?.id === ownerJob,
        JSON.stringify({ main: [mainAgain.existing, mainAgain.offer?.id], lane: [laneAgain.existing, laneAgain.offer?.id], ownerJob }));
      const ownerClaim = await hpost("/api/helper/claim", { jobId: ownerJob, deviceId: DEVICE });
      const ownerGreen = await hpost("/api/helper/result", { jobId: ownerJob, exitCode: 0, tail: "PASS  proxied\nALL PASS" });
      const verdictOnLane = await offerOf(pileTok);
      const verdictOwner = await bodyOf<OfferPayload>(await get(ownerDoor(pileSlot)));
      const verdictMain = await bodyOf<OfferPayload>(await selfGet(mainDoor(pileSlot), mainTok));
      check("(LS.12 owner) the verdict lands on the lane's job: the lane reads it, and so do the owner and the MAIN on their GET",
        ownerClaim.ok && ownerGreen.ok
          && [verdictOnLane, verdictOwner, verdictMain].every((v) => v.offer?.id === ownerJob
            && v.offer.state === "reported" && v.offer.result?.result === "green"
            && JSON.stringify(v.offer.modules) === '["lane-suite","security"]'),
        JSON.stringify([verdictOnLane, verdictOwner, verdictMain].map((v) => [v.offer?.id, v.offer?.state, v.offer?.result?.result])));

      // --- (2) THE MAIN'S DOOR ---------------------------------------------------------------------
      await beatAsDaemon();
      const mainBad = await selfPost(mainDoor(pileSlot), mainTok, { modules: ["nope-module"] });
      const mainBadErr = (await bodyOf<OfferPayload>(mainBad)).error ?? "";
      check("(LS.12 main) an unknown module is refused 400 on the MAIN's door too",
        mainBad.status === 400 && mainBadErr.includes("nope-module"), `${mainBad.status} ${mainBadErr}`);
      const mainRes = await selfPost(mainDoor(pileSlot), mainTok, { modules: ["lane-suite"] });
      const mainOffer2 = await bodyOf<OfferPayload>(mainRes);
      const mainJob2 = mainOffer2.offer?.id ?? "";
      const mainDisk = diskRow(mainJob2);
      check("(LS.12 main) the bound MAIN mints its own program lane's job, with the lane's identity and its modules",
        mainRes.ok && mainOffer2.existing === false && /^[0-9a-f]{12}$/.test(mainJob2) && mainJob2 !== ownerJob
          && JSON.stringify(mainOffer2.offer?.modules) === '["lane-suite"]'
          && mainDisk?.slot === pileSlot && mainDisk.slotOpenedAt === laneRow?.openedAt && mainDisk.cwd === laneRow?.cwd,
        `${mainRes.status} ${JSON.stringify(mainOffer2).slice(0, 240)}`);
      const mainClaim2 = await hpost("/api/helper/claim", { jobId: mainJob2, deviceId: DEVICE });
      const mainGreen2 = await hpost("/api/helper/result", { jobId: mainJob2, exitCode: 0, tail: "PASS  proxied by main\nALL PASS" });
      const laneRead2 = await offerOf(pileTok);
      const mainRead2 = await bodyOf<OfferPayload>(await selfGet(mainDoor(pileSlot), mainTok));
      check("(LS.12 main) …and the lane reads that verdict on its own door, the MAIN on its GET",
        mainClaim2.ok && mainGreen2.ok
          && laneRead2.offer?.id === mainJob2 && laneRead2.offer.result?.result === "green"
          && mainRead2.offer?.id === mainJob2 && mainRead2.offer.state === "reported",
        JSON.stringify({ lane: [laneRead2.offer?.id, laneRead2.offer?.result?.result], main: [mainRead2.offer?.id, mainRead2.offer?.state] }));

      // --- THE REFUSALS ----------------------------------------------------------------------------
      await beatAsDaemon(); // a taker is beating, so a refusal below can only be the SCOPE's
      const foreignRows = diskRows();
      const foreign = await selfPost(mainDoor(otherSlot), mainTok, {});
      const foreignErr = (await bodyOf<OfferPayload>(foreign)).error ?? "";
      const foreignRead = await bodyOf<OfferPayload>(await get(ownerDoor(otherSlot)));
      check("(LS.12 main) a MAIN is refused 409 on a lane of ANOTHER program — and that lane has no offer afterwards",
        foreign.status === 409 && foreignErr.includes("not a lane of program")
          && diskRows() === foreignRows && foreignRead.offer === null,
        `${foreign.status} ${foreignErr} rows ${foreignRows}→${diskRows()} offer=${JSON.stringify(foreignRead.offer)?.slice(0, 80)}`);
      const mainOnSelf = await selfPost(mainDoor(freeSlot), mainTok, {});
      check("(LS.12 main) a MAIN naming a slot that is not a lane (its own) is refused 409",
        mainOnSelf.status === 409, `${mainOnSelf.status} ${(await bodyOf(mainOnSelf)).error}`);
      const laneAsCaller = await selfPost(mainDoor(pileSlot), pileTok, {});
      const laneAsCallerErr = (await bodyOf<OfferPayload>(laneAsCaller)).error ?? "";
      check("(LS.12 main) a LANE calling the MAIN's door is refused 409 — even for its own slot — never 401",
        laneAsCaller.status === 409 && laneAsCallerErr.includes("a lane may not"),
        `${laneAsCaller.status} ${laneAsCallerErr}`);
      check("(LS.12 main) an unknown self token is refused 401 on the MAIN's door",
        (await selfPost(mainDoor(pileSlot), "0".repeat(32))).status === 401);

      // --- THE LANE'S COMMAND JOBS, READ BY ITS MAIN (Mangel 143) -----------------------------------
      // GET /api/self/jobs/:id answers the offering lane and the bound MAIN of that lane's program —
      // exact occupation on both sides — and nobody else: a MAIN reading a lane of another program and
      // a lane reading a sibling's job get the same 404 a guessed id gets. Read only: withdraw stays 409.
      const otherTok = await selfTokenOf(otherSlot);
      const laneCmdId = (await bodyOf<{ jobId?: string }>(
        await selfPost("/api/self/jobs", pileTok, { cmd: "./e2e-security.sh" }))).jobId ?? "";
      const otherCmdId = (await bodyOf<{ jobId?: string }>(
        await selfPost("/api/self/jobs", otherTok, { cmd: "./e2e-security.sh" }))).jobId ?? "";
      const mainReads = await selfGet(`/api/self/jobs/${laneCmdId}`, mainTok);
      const mainReadsBody = await bodyOf<{ job?: { id?: string; cmd?: string; branch?: string; state?: string } }>(mainReads);
      check("(LS.12 jobs) the bound MAIN reads its program lane's command job on GET /api/self/jobs/:id — id, cmd, branch, state",
        /^[0-9a-f]{12}$/.test(laneCmdId) && mainReads.status === 200 && mainReadsBody.job?.id === laneCmdId
          && mainReadsBody.job.cmd === "./e2e-security.sh" && mainReadsBody.job.branch === laneRow?.worktree?.branch
          && mainReadsBody.job.state === "open",
        `${mainReads.status} ${JSON.stringify(mainReadsBody).slice(0, 200)}`);
      const readable: string[] = [];
      for (const [who, id, tok] of [["the MAIN, on another program's lane", otherCmdId, mainTok],
        ["a lane of another program", laneCmdId, otherTok], ["the program lane, on another program's lane", otherCmdId, pileTok]]) {
        const r = await selfGet(`/api/self/jobs/${id}`, tok);
        const e = (await bodyOf(r)).error ?? "";
        if (r.status !== 404 || e !== "no such command job on this session") readable.push(`${who}: ${r.status} ${e.slice(0, 80)}`);
      }
      const mainWithdraws = await selfPost(`/api/self/jobs/${laneCmdId}/withdraw`, mainTok);
      check("(LS.12 jobs) every other reader gets 404 — a MAIN on another program's lane, a lane on a sibling's job — and the MAIN may not withdraw (409)",
        /^[0-9a-f]{12}$/.test(otherCmdId) && readable.length === 0 && mainWithdraws.status === 409,
        `${readable.join(" · ")} withdraw=${mainWithdraws.status}`);
      await selfPost(`/api/self/jobs/${laneCmdId}/withdraw`, pileTok);
      await selfPost(`/api/self/jobs/${otherCmdId}/withdraw`, otherTok);

      // --- ONE ANLAGE: all three doors call the same function, and nothing else mints a row ------
      const srv = readFileSync(`${ROOT}/server.ts`, "utf8");
      check("(LS.12) one anlage: laneSuiteOfferDoor is declared once and called by exactly three doors, and it holds the only minting laneSuiteJobs.set",
        (srv.match(/\blaneSuiteOfferDoor\(/g) ?? []).length === 4
          && (srv.match(/laneSuiteJobs\.set\(job\.id, job\)/g) ?? []).length === 1
          && srv.indexOf("laneSuiteJobs.set(job.id, job)") > srv.indexOf("async function laneSuiteOfferDoor(")
          && srv.indexOf("laneSuiteJobs.set(job.id, job)") < srv.indexOf("function laneSuiteProxyTarget("),
        `calls=${(srv.match(/\blaneSuiteOfferDoor\(/g) ?? []).length} sets=${(srv.match(/laneSuiteJobs\.set\(job\.id, job\)/g) ?? []).length}`);

      if (otherSlot) await post(`/api/slots/${otherSlot}/kill`, {});
      if (otherTask.task) await post(`/api/tasks/${otherTask.task.id}/delete`, {});
      await post(`/api/programs/${otherProgram}/complete`, {});
    }
    await post(`/api/slots/${pileSlot}/kill`, {});
    await post(`/api/slots/${freeSlot}/kill`, {});
    await post(`/api/tasks/${pileTask.task.id}/delete`, {});
    await post(`/api/programs/${pileProgram}/complete`, { force: true });
  }

  // ===== (LS.mod) THE NARROWED PREVIEW — `modules` at the door, FLEET_E2E_MODULES on the daemon ====
  // MEASURED 2026-09-28 (Befund 3d3816fb): the helper claimed 29 of 29 offers within a minute, and six
  // runs still queued on this box. Three were narrowed previews (`FLEET_E2E_MODULES=<m>
  // ./e2e-isolated.sh`, what /api/self/gate's localProof.modules recommends) the offer door could not
  // carry, and one an ./e2e-claude-gate.sh no allowlist named. Three claims, each with its refusal:
  //   (1) the door takes `modules` only as known check-module names; a refused body leaves no row;
  //   (2) a narrowed job is shown and claimed only by a device declaring lane-suite-modules — an
  //       older daemon would run the FULL suite and file it as the narrowed answer — and the daemon's
  //       fork turns the claim into FLEET_E2E_MODULES and nothing else;
  //   (3) the jobs door takes the two land-gate suites, and the harness ban beside them is unchanged.
  // The stand-in device plays BOTH daemon generations, one heartbeat apart: `features` is not sticky
  // (every beat replaces it), which is the same property that takes the job away from a daemon rolled
  // back to an older tree. It beats with the daemon's OWN DAEMON_FEATURES, never a spelled copy — so
  // a daemon whose list stopped naming the server's string fails here, not on the work-horse.
  {
    const MOD_FEATURE = "lane-suite-modules";
    const beatAsDaemon = (): Promise<Response> =>
      hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, features: [...DAEMON_FEATURES] });
    const offerRows = (): number => {
      try { return ((JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as { laneSuiteJobs?: unknown[] }).laneSuiteJobs ?? []).length; }
      catch { return -1; }
    };

    // --- (1) THE DOOR ------------------------------------------------------------------------------
    await beatAsDaemon(); // a taker is beating, so a refusal below can only be the BODY's
    const rowsBefore = offerRows();
    const shapes: [string, unknown, string][] = [
      ["a bare string", "security", "must be an array"],
      ["an empty list", [], "is empty"],
      ["an unknown name, named back", ["security", "nope-module"], "nope-module"],
      ["a comma smuggling a second word", ["security,lane-suite"], "security,lane-suite"],
      ["an env assignment", ["FLEET_TOKEN=x"], "FLEET_TOKEN=x"],
    ];
    const notRefused: string[] = [];
    for (const [what, modules, needle] of shapes) {
      const r = await selfPost("/api/self/suite-offer", laneTok, { modules });
      const e = (await bodyOf<OfferPayload>(r)).error ?? "";
      if (r.status !== 400 || !e.includes("modules") || !e.includes(needle)) notRefused.push(`${what}: ${r.status} ${e.slice(0, 100)}`);
    }
    check("(LS.mod 1) the offer door refuses every malformed `modules` with 400, naming the field and the offending name",
      notRefused.length === 0, notRefused.join(" · "));
    const afterRefusals = await offerOf(laneTok);
    check("(LS.mod 1) …and a refused body minted NOTHING: no row on disk, no open offer on the lane",
      offerRows() === rowsBefore && afterRefusals.offer?.state !== "open",
      `rows ${rowsBefore}→${offerRows()} state=${afterRefusals.offer?.state}`);

    // --- THE MINT REFUSAL: somebody is beating, but nobody who takes a narrowed preview ---------------
    await beat(); // the older daemon: its heartbeat names no features at all
    const gateOld = await gateOf(laneTok);
    const noTaker = await selfPost("/api/self/suite-offer", laneTok, { modules: ["lane-suite", "security"] });
    const noTakerBody = await bodyOf<OfferPayload>(noTaker);
    check("(LS.mod 2) with only an older daemon beating, a NARROWED offer is refused with its own reason — 200, offer:null",
      noTaker.status === 200 && noTakerBody.offer === null
        && noTakerBody.reason === "no helper online takes a narrowed preview"
        && noTakerBody.helper?.online === true && noTakerBody.helper.takesModules === false
        && gateOld.helper?.online === true && gateOld.helper.takesModules === false,
      `${noTaker.status} ${JSON.stringify(noTakerBody).slice(0, 240)} gate=${JSON.stringify(gateOld.helper)}`);
    await beatAsDaemon();
    const gateNew = await gateOf(laneTok);
    check("(LS.mod 2) the daemon code's own feature list is what flips the gate's takesModules — no config line involved",
      DAEMON_FEATURES.includes(MOD_FEATURE) && gateNew.helper?.online === true && gateNew.helper.takesModules === true,
      `features=[${DAEMON_FEATURES}] helper=${JSON.stringify(gateNew.helper)}`);

    const modRes = await selfPost("/api/self/suite-offer", laneTok, { modules: ["security", "lane-suite", "security"] });
    const modOffer = await bodyOf<OfferPayload>(modRes);
    const modJob = modOffer.offer?.id ?? "";
    check("(LS.mod 1) a narrowed offer is minted and carries its modules deduplicated, in the runner's order",
      modRes.ok && modOffer.existing === false && /^[0-9a-f]{12}$/.test(modJob)
        && JSON.stringify(modOffer.offer?.modules) === '["lane-suite","security"]',
      `${modRes.status} ${JSON.stringify(modOffer.offer).slice(0, 240)}`);
    // the full offer's keys are held byte for byte in (LS.6); the narrowed one is exactly those plus one
    check("(LS.mod 1) …its view is the closed full-offer key set plus `modules`, and the row on disk carries the same list",
      keysOf(modOffer.offer) === "id,state,branch,offeredAt,modules,commitSha,treeSha,untracked,claim,result"
        && JSON.stringify(persistedLaneSuiteJob(modJob)?.modules) === '["lane-suite","security"]',
      `keys=${keysOf(modOffer.offer)} disk=${JSON.stringify(persistedLaneSuiteJob(modJob)?.modules)}`);

    // --- (2) THE HANDSHAKE, on both doors, with the same device one heartbeat apart --------------------
    await beat(); // rolled back to an older tree: the feature is gone on this very beat
    const oldList = await jobs();
    const oldClaim = await hpost("/api/helper/claim", { jobId: modJob, deviceId: DEVICE });
    const oldClaimErr = (await bodyOf(oldClaim)).error ?? "";
    check("(LS.mod 2) an older daemon is NOT SHOWN the narrowed job",
      !oldList.some((j) => j.id === modJob), JSON.stringify(oldList.map((j) => `${j.kind}:${j.id}`)));
    check("(LS.mod 2) …and its claim by id is refused 409 ON THAT GROUND — the job stays open for a daemon that can run it",
      oldClaim.status === 409 && oldClaimErr.includes(MOD_FEATURE) && (await offerOf(laneTok)).offer?.state === "open",
      `${oldClaim.status} ${JSON.stringify(oldClaimErr)}`);
    await beatAsDaemon();
    const newListed = (await jobs()).find((j) => j.id === modJob);
    check("(LS.mod 2) a daemon declaring the feature is shown the job, WITH the modules it is about to run",
      newListed?.kind === "lane-suite" && JSON.stringify(newListed.modules) === '["lane-suite","security"]',
      JSON.stringify(newListed));
    const modClaim = await hpost("/api/helper/claim", { jobId: modJob, deviceId: DEVICE });
    const modClaimed = await bodyOf<{ job?: ClaimedJob }>(modClaim);
    check("(LS.mod 2) …and its claim carries the list — the one thing the daemon may turn into the suite's env",
      modClaim.ok && modClaimed.job?.kind === "lane-suite"
        && JSON.stringify(modClaimed.job.modules) === '["lane-suite","security"]',
      `${modClaim.status} ${JSON.stringify(modClaimed).slice(0, 240)}`);
    // THE DAEMON'S FORK, run on exactly what the claim carried, and on every shape it must refuse
    const env = modulesEnv(modClaimed.job?.kind, modClaimed.job?.modules);
    const forks: [string, boolean][] = [
      ["the claim becomes FLEET_E2E_MODULES and nothing else", JSON.stringify(env) === '{"FLEET_E2E_MODULES":"lane-suite,security"}'],
      ["a job without modules adds nothing", JSON.stringify(modulesEnv("lane-suite", undefined)) === "{}"],
      ["an audit with modules is refused — tier 2 is never filtered",
        modulesEnv("audit", ["security"]) === null && modulesEnv(undefined, ["security"]) === null],
      ["a command job with modules is refused", modulesEnv("command", ["security"]) === null],
      ["an empty list, a non-array and a comma word are refused", modulesEnv("lane-suite", []) === null
        && modulesEnv("lane-suite", "security") === null && modulesEnv("lane-suite", ["security,auth"]) === null],
    ];
    check("(LS.mod 2) helper-daemon/daemon.ts#modulesEnv makes a narrowed claim FLEET_E2E_MODULES alone and refuses every other shape",
      forks.every(([, ok]) => ok), forks.filter(([, ok]) => !ok).map(([n]) => n).join(" · ") || JSON.stringify(env));
    const modResult = await hpost("/api/helper/result", { jobId: modJob, exitCode: 0, tail: "PASS  a narrowed check\nALL PASS" });
    const modRead = await offerOf(laneTok);
    check("(LS.mod 1) the lane reads its verdict with the modules it is about beside it",
      modResult.ok && modRead.offer?.id === modJob && modRead.offer.state === "reported"
        && modRead.offer.result?.result === "green" && JSON.stringify(modRead.offer.modules) === '["lane-suite","security"]',
      JSON.stringify({ status: modResult.status, state: modRead.offer?.state, modules: modRead.offer?.modules, r: modRead.offer?.result?.result }));

    {
      const fixture = `${ROOT}/preview-default-repo`;
      const foreign = `${ROOT}/preview-default-foreign`;
      const lanes: Lane[] = [];
      const command = (cwd: string, ...args: string[]) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      const commit = (cwd: string) => {
        const added = command(cwd, "add", "-A");
        const committed = command(cwd, "commit", "-qm", "preview default fixture");
        check("(LP.api fixture) fixture changes commit before the gate reads them", added.status === 0 && committed.status === 0,
          committed.stderr.slice(0, 160));
      };
      const seed = (cwd: string) => {
        mkdirSync(cwd, { recursive: true });
        command(cwd, "init", "-q", "-b", "main");
        command(cwd, "config", "user.name", "Fleet E2E");
        command(cwd, "config", "user.email", "e2e@example.invalid");
        command(cwd, "config", "commit.gpgsign", "false");
      };
      const attach = async (repo: string, base: string) => {
        const selected = await bodyOf<{ ok?: boolean; repo?: string; base?: string }>(
          await post("/api/repo-base", { repo, branch: base }));
        check("(LP.api fixture) the isolated repo-base door accepts the intended integration target",
          selected.ok === true && selected.repo === repo && selected.base === base, JSON.stringify(selected));
        const lane = await bodyOf<Lane>(await post("/api/lanes", { repo }));
        check("(LP.api fixture) the lane is attached to its explicit integration target", !!lane.cwd && !!lane.slot,
          JSON.stringify({ slot: lane.slot, error: lane.error }));
        lanes.push(lane);
        const token = await selfTokenOf(lane.slot);
        const sessions = await bodyOf<{ slots?: { id: number; worktree?: { base?: string } }[] }>(
          await get("/api/sessions"));
        const bound = sessions.slots?.find((s) => s.id === lane.slot)?.worktree?.base;
        check("(LP.api fixture) the newly recorded lane target matches the isolated repo-base selection",
          bound === base, JSON.stringify({ expected: base, recorded: bound }));
        return { lane, token };
      };
      try {
        seed(fixture);
        mkdirSync(`${fixture}/e2e`, { recursive: true });
        writeFileSync(`${fixture}/fleet-e2e.ts`, "// Fleet chain sentinel\n");
        writeFileSync(`${fixture}/e2e/tasks.ts`, 'export function run() { check("task spec", true); }\n');
        writeFileSync(`${fixture}/e2e/lane-suite.ts`, readFileSync(`${ROOT}/e2e/lane-suite.ts`, "utf8"));
        const source = "function laneSuiteView(j: {state:string}) {\n  return { state: j.state };\n}\n"
          + "function unproven() {\n  return 1;\n}\n";
        writeFileSync(`${fixture}/server.ts`, source);
        commit(fixture);
        command(fixture, "branch", "overhaul");
        const m = await attach(fixture, "main");
        const n = await attach(fixture, "overhaul");
        for (const { lane } of [m, n]) {
          writeFileSync(`${lane.cwd}/e2e/tasks.ts`, 'export function run() { check("task changed", true); }\n');
          commit(lane.cwd);
        }
        const mainGate = await gateOf(m.token);
        const nonMainGate = await gateOf(n.token);
        // the expected closure is computed, not literal, so the next fixture edge added to
        // suite-modules.ts cannot rot this check the way the tasks→share edge did
        const tasksClosure = modulePlanFor(["tasks"]).run;
        check("(LP.api main) main-bound preview defaults to the full offer",
          mainGate.localProof?.preview?.target.state === "known" && mainGate.localProof.preview.target.branch === "main"
            && mainGate.localProof.preview.default === "full" && mainGate.localProof.modules === undefined
            && JSON.stringify(mainGate.localProof.offerBody) === "{}", JSON.stringify(mainGate.localProof));
        check("(LP.api target) the same committed diff on a non-main target defaults to its fixture closure",
          nonMainGate.localProof?.preview?.target.state === "known" && nonMainGate.localProof.preview.target.branch === "overhaul"
            && nonMainGate.localProof.preview.default === "modules"
            && JSON.stringify(nonMainGate.localProof.modules) === JSON.stringify(tasksClosure)
            && JSON.stringify(nonMainGate.localProof.offerBody) === JSON.stringify({ modules: tasksClosure })
            && mainGate.localProof?.preview?.diff?.treeSha === nonMainGate.localProof.preview.diff?.treeSha,
          JSON.stringify(nonMainGate.localProof));
        for (const [token, proof] of [[m.token, mainGate.localProof], [n.token, nonMainGate.localProof]] as const) {
          await beatAsDaemon();
          const minted = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", token, proof?.offerBody));
          check("(LP.api offer) posting the ready default mints its exact modules with tree provenance still unknown",
            !!minted.offer?.id && minted.offer.state === "open"
              && JSON.stringify(minted.offer.modules) === JSON.stringify(proof?.modules)
              && minted.offer.commitSha === null && minted.offer.treeSha === null && minted.offer.untracked === null
              && minted.offer.result === null, JSON.stringify(minted.offer));
          const claimed = await bodyOf<{ job?: ClaimedJob }>(await hpost("/api/helper/claim",
            { jobId: minted.offer?.id, deviceId: DEVICE }));
          check("(LP.api claim) the actual helper claim freezes the gate's exact commit, tree and modules",
            claimed.job?.id === minted.offer?.id && claimed.job?.kind === "lane-suite"
              && claimed.job.mainSha === proof?.preview?.diff?.headSha
              && claimed.job.treeSha === proof?.preview?.diff?.treeSha && claimed.job.untracked === 0
              && JSON.stringify(claimed.job.modules) === JSON.stringify(proof?.modules), JSON.stringify(claimed.job));
          const withdrawn = await selfPost("/api/self/suite-offer/withdraw", token, { abandon: true });
          const ended = await offerOf(token);
          check("(LP.api offer) fixture claim is abandoned without inventing a green measurement",
            withdrawn.ok && ended.offer?.id === minted.offer?.id && ended.offer?.state === "abandoned"
              && ended.offer.result === null && ended.offer.treeSha === proof?.preview?.diff?.treeSha,
            JSON.stringify(ended.offer));
        }
        await beat();
        const incapable = await gateOf(n.token);
        const refused = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", n.token, incapable.localProof?.offerBody));
        check("(LP.api helper) takesModules=false preserves the default and refuses its offer without minting",
          incapable.helper?.takesModules === false && incapable.localProof?.preview?.default === "modules"
            && refused.offer === null && refused.reason === "no helper online takes a narrowed preview", JSON.stringify(refused));
        writeFileSync(`${n.lane.cwd}/server.ts`, source.replace("state: j.state", "state: String(j.state)"));
        commit(n.lane.cwd);
        const symbol = await gateOf(n.token);
        check("(LP.api symbol) a real server diff is mapped by its source and executable check anchors",
          symbol.localProof?.preview?.coverage.state === "covered"
            && symbol.localProof.preview.coverage.anchors.some((a) => a.source === "server.ts#laneSuiteView")
            && JSON.stringify(symbol.localProof.modules) === JSON.stringify(modulePlanFor(["tasks", "lane-suite"]).run),
          JSON.stringify(symbol.localProof));
        writeFileSync(`${n.lane.cwd}/server.ts`, source.replace("return 1", "return 2"));
        commit(n.lane.cwd);
        const unmapped = await gateOf(n.token);
        check("(LP.api unknown symbol) an uncovered real symbol yields a named full fallback",
          unmapped.localProof?.preview?.default === "full" && unmapped.localProof.preview.reason.includes("server.ts#unproven")
            && JSON.stringify(unmapped.localProof.offerBody) === "{}", JSON.stringify(unmapped.localProof));
        command(fixture, "branch", "-m", "overhaul", "gone-overhaul");
        const stale = await gateOf(n.token);
        check("(LP.api unknown target) a stale branch target cannot borrow the lane's baseSha as a branch",
          stale.localProof?.preview?.target.state === "unknown" && stale.localProof.preview.default === "full"
            && stale.localProof.preview.reason.includes("unknown land target") && JSON.stringify(stale.localProof.offerBody) === "{}",
          JSON.stringify(stale.localProof));
        const docs = await attach(fixture, "main");
        mkdirSync(`${docs.lane.cwd}/docs`, { recursive: true });
        writeFileSync(`${docs.lane.cwd}/docs/guide.md`, "docs-only\n");
        commit(docs.lane.cwd);
        const docsGate = await gateOf(docs.token);
        check("(LP.api docs) a real docs-only diff has no ready offer and still proves install,pins",
          docsGate.localProof?.isolatedPreview === false && docsGate.localProof.steps.join(",") === "install,pins"
            && docsGate.localProof.preview?.default === "none" && docsGate.localProof.offerBody === undefined,
          JSON.stringify(docsGate.localProof));
        writeFileSync(`${fixture}/server.ts`, source.replace("return 1", "return 2"));
        commit(fixture);
        const mainTip = command(fixture, "rev-parse", "HEAD").stdout.trim();
        const rebased = command(docs.lane.cwd, "rebase", "main");
        check("(LP.api rebase fixture) the docs lane rebases over main's server change",
          rebased.status === 0, rebased.stderr.slice(0, 160));
        const rebasedDocs = await gateOf(docs.token);
        check("(LP.api rebase docs) inherited main files do not widen the lane's local proof",
          rebasedDocs.localProof?.steps.join(",") === "install,pins"
            && JSON.stringify(Object.keys(rebasedDocs.localProof.classifiedAs)) === '["docs/guide.md"]'
            && rebasedDocs.localProof.preview?.diff?.baseSha === mainTip
            && rebasedDocs.localProof.isolatedPreview === false
            && rebasedDocs.localProof.offerBody === undefined,
          JSON.stringify(rebasedDocs.localProof));
        writeFileSync(`${docs.lane.cwd}/server.ts`, source.replace("return 1", "return 3"));
        commit(docs.lane.cwd);
        const ownServer = await gateOf(docs.token);
        check("(LP.api rebase server) a lane's own server change still requires the full local chain",
          ownServer.localProof?.steps.join(",") === "install,pins,tsc,build,clean-review,security,claude-gate"
            && Object.hasOwn(ownServer.localProof.classifiedAs, "server.ts")
            && ownServer.localProof.preview?.diff?.baseSha === mainTip
            && ownServer.localProof.preview.default === "full"
            && JSON.stringify(ownServer.localProof.offerBody) === "{}",
          JSON.stringify(ownServer.localProof));
        seed(foreign);
        writeFileSync(`${foreign}/seed.txt`, "foreign\n");
        commit(foreign);
        const f = await attach(foreign, "main");
        const foreignGate = await gateOf(f.token);
        check("(LP.api foreign) a foreign repo keeps its own verify contract and has no preview default",
          foreignGate.localProof?.steps.length === 0 && foreignGate.localProof.isolatedPreview === false
            && foreignGate.localProof.offerBody === undefined && foreignGate.localProof.preview === undefined
            && (foreignGate.verify === null || !!foreignGate.localProof.note?.includes(foreignGate.verify?.cmd ?? "")),
          JSON.stringify(foreignGate.localProof));
      } finally {
        for (const lane of lanes) if (lane.slot) await post(`/api/slots/${lane.slot}/kill`, {});
        for (const repo of [fixture, foreign]) {
          if (existsSync(`${repo}/.git`)) {
            const cleared = await bodyOf<{ ok?: boolean; repo?: string; base?: string | null }>(
              await post("/api/repo-base", { repo, branch: "" }));
            check("(LP.api fixture) only the scratch repo's integration configuration is cleared",
              cleared.ok === true && cleared.repo === repo && cleared.base === null, JSON.stringify(cleared));
          }
          rmSync(repo, { recursive: true, force: true });
        }
      }
    }

    // --- THE RESTORE: a narrowed row the table no longer admits is DROPPED at boot, never widened -----
    // Planted as THIS lane's own OPEN offer (its slot and openedAt), so that a restore which kept it
    // would hand it straight back from the offer door — a row on another slot would be reaped by the
    // sweep and look absent either way, which would be a check that measures nothing.
    const bad = "eeeeeeeeeeee";
    await stopSrv();
    const st = JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { laneSuiteJobs?: Record<string, unknown>[]; slots?: Record<string, { openedAt?: number }> };
    const lnOpenedAt = st.slots?.[String(ln.slot)]?.openedAt ?? 0;
    (st.laneSuiteJobs ??= []).push({ id: bad, slot: ln.slot, slotOpenedAt: lnOpenedAt, repo: REPO, cwd: ln.cwd,
      branch: ln.branch, modules: ["a-module-that-was-renamed"], offeredAt: Date.now(), state: "open",
      commitSha: null, treeSha: null, untracked: null, claim: null, result: null });
    writeFileSync(`${ROOT}/fleet.json`, JSON.stringify(st, null, 2), { mode: 0o600 });
    await restartSrv();
    const afterBoot = await offerOf(laneTok);
    check("(LS.mod 1) a persisted narrowed row whose modules no longer validate is DROPPED at boot — not re-offered, not widened",
      lnOpenedAt > 0 && afterBoot.offer?.id === modJob && afterBoot.offer.state === "reported",
      JSON.stringify({ openedAt: lnOpenedAt, offer: afterBoot.offer?.id, state: afterBoot.offer?.state, modules: afterBoot.offer?.modules }));

    // --- (3) THE JOBS DOOR takes the land-gate suites and lets the offering session reclaim them ---
    await beatAsDaemon();
    const olderPreview = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
    const olderPreviewId = olderPreview.offer?.id ?? "";
    const notTaken: string[] = [];
    const commandIds: string[] = [];
    for (const cmd of ["./e2e-claude-gate.sh", "./e2e-clean-review.sh"]) {
      const r = await selfPost("/api/self/jobs", laneTok, { cmd });
      const b = await bodyOf<{ jobId?: string; job?: { cmd?: string; argv?: string[]; state?: string } }>(r);
      if (!r.ok || b.job?.cmd !== cmd || JSON.stringify(b.job.argv) !== JSON.stringify([cmd]) || b.job.state !== "open")
        notTaken.push(`${cmd}: ${r.status} ${JSON.stringify(b).slice(0, 120)}`);
      if (b.jobId) commandIds.push(b.jobId);
    }
    check("(LS.mod 3) the jobs door takes ./e2e-claude-gate.sh and ./e2e-clean-review.sh, each as its own one-word argv",
      notTaken.length === 0, notTaken.join(" · "));
    const notBanned: string[] = [];
    for (const cmd of ["./claude", "./e2e-claude-gate.sh && claude", "codex ./e2e-clean-review.sh"]) {
      const r = await selfPost("/api/self/jobs", laneTok, { cmd });
      const e = (await bodyOf(r)).error ?? "";
      if (r.status !== 400 || !e.includes("agent harness")) notBanned.push(`${cmd}: ${r.status} ${e.slice(0, 100)}`);
    }
    check("(LS.mod 3) …and an agent harness named beside them is still refused 400 by the ban, before the allowlist",
      notBanned.length === 0, notBanned.join(" · "));

    const [freeId, heldId] = commandIds;
    const unknown = await selfPost(`/api/self/jobs/${"f".repeat(12)}/withdraw`, laneTok);
    const unknownBody = await bodyOf(unknown);
    check("(LS.cmd) an unknown command-job id answers 404 with its own reason",
      unknown.status === 404 && unknownBody.error === "no such command job",
      `${unknown.status} ${JSON.stringify(unknownBody)}`);
    const foreignSlot = freeSlot;
    await post(`/api/slots/${foreignSlot}/open`, { cwd: ROOT });
    const foreignTok = await selfTokenOf(foreignSlot);
    const foreign = await selfPost(`/api/self/jobs/${freeId}/withdraw`, foreignTok);
    const foreignBody = await bodyOf(foreign);
    check("(LS.cmd) a different live session cannot withdraw the lane's job: 409 with a session reason",
      foreign.status === 409 && (foreignBody.error ?? "").includes("another session"),
      `${foreign.status} ${JSON.stringify(foreignBody)}`);

    const freeWithdraw = await selfPost(`/api/self/jobs/${freeId}/withdraw`, laneTok);
    const freeBody = await bodyOf<{ ok?: boolean; mayRunLocally?: boolean; job?: { state?: string } }>(freeWithdraw);
    const freeRead = await bodyOf<{ job?: { state?: string } }>(await selfGet(`/api/self/jobs/${freeId}`, laneTok));
    check("(LS.cmd) the offering lane withdraws its OPEN command: 200, durable withdrawn and local permission",
      freeWithdraw.status === 200 && freeBody.ok === true && freeBody.mayRunLocally === true
        && freeBody.job?.state === "withdrawn" && freeRead.job?.state === "withdrawn",
      `${freeWithdraw.status} ${JSON.stringify({ freeBody, freeRead })}`);
    const daemonSha = git(ROOT, "rev-parse", "HEAD");
    const capableBeat = await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, daemonSha });
    const priorityList = await jobs();
    const gateJob = priorityList.find((j) => j.id === heldId);
    const previewJob = priorityList.find((j) => j.id === olderPreviewId);
    check("(LS.cmd priority) GET /api/helper/jobs lists a newer command BEFORE the older lane-suite offer",
      capableBeat.ok && olderPreview.offer?.state === "open"
        && previewJob?.kind === "lane-suite" && gateJob?.kind === "command"
        && previewJob.oldestAt < gateJob.oldestAt && priorityList[0]?.id === heldId,
      JSON.stringify(priorityList.map((j) => ({ id: j.id, kind: j.kind, at: j.oldestAt }))));
    const priorityWithdraw = await selfPost("/api/self/suite-offer/withdraw", laneTok);
    check("(LS.cmd priority) the older preview can still be withdrawn independently of the command",
      priorityWithdraw.ok && (await bodyOf<OfferPayload>(priorityWithdraw)).mayRunLocally === true,
      `preview=${olderPreviewId}`);
    check("(LS.cmd) a withdrawn command is no longer in helperJobsView or claimable",
      capableBeat.ok && !(await jobs()).some((j) => j.id === freeId)
        && (await hpost("/api/helper/claim", { jobId: freeId, deviceId: DEVICE })).status === 404,
      `job=${freeId}`);

    const heldClaim = await hpost("/api/helper/claim", { jobId: heldId, deviceId: DEVICE });
    check("(LS.cmd) setup: a command-capable helper claims the second job",
      heldClaim.ok && (await bodyOf<{ job?: { kind?: string } }>(heldClaim)).job?.kind === "command",
      `${capableBeat.status} ${heldClaim.status}`);
    const refused = await selfPost(`/api/self/jobs/${heldId}/withdraw`, laneTok);
    const refusedBody = await bodyOf(refused);
    check("(LS.cmd) a claimed command refuses withdrawal with 409 and names its helper",
      refused.status === 409 && (refusedBody.error ?? "").includes(DEVICE_NAME),
      `${refused.status} ${JSON.stringify(refusedBody)}`);
    const abandoned = await selfPost(`/api/self/jobs/${heldId}/withdraw`, laneTok, { abandon: true });
    const abandonedBody = await bodyOf<{ ok?: boolean; mayRunLocally?: boolean; job?: { state?: string } }>(abandoned);
    check("(LS.cmd) explicit abandon settles the claimed command and grants local permission",
      abandoned.status === 200 && abandonedBody.ok === true && abandonedBody.mayRunLocally === true
        && abandonedBody.job?.state === "abandoned" && !(await jobs()).some((j) => j.id === heldId)
        && (await hpost("/api/helper/claim", { jobId: heldId, deviceId: DEVICE })).status === 404,
      `${abandoned.status} ${JSON.stringify(abandonedBody)}`);
    const savedCommands = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
      { commandJobs?: { id: string; state: string; claim: unknown; previousClaim?: { deviceId: string;
        name: string; claimedAt: number; expiresAt: number }; settledAt?: number }[] }).commandJobs ?? [];
    const savedFree = savedCommands.find((j) => j.id === freeId);
    const savedHeld = savedCommands.find((j) => j.id === heldId);
    check("(LS.cmd) both withdrawals persist; only abandonment retains the former helper claim",
      savedFree?.state === "withdrawn" && savedFree.claim === null && savedFree.previousClaim === undefined
        && typeof savedFree.settledAt === "number" && savedHeld?.state === "abandoned"
        && savedHeld.claim === null && savedHeld.previousClaim?.deviceId === DEVICE
        && savedHeld.previousClaim.name === DEVICE_NAME && typeof savedHeld.settledAt === "number",
      JSON.stringify({ free: savedFree, held: savedHeld }));

    const mainOffer = await bodyOf<{ jobId?: string }>(await selfPost("/api/self/jobs", foreignTok,
      { cmd: "./e2e-security.sh" }));
    const mainWithdraw = await selfPost(`/api/self/jobs/${mainOffer.jobId}/withdraw`, foreignTok);
    const mainBody = await bodyOf<{ mayRunLocally?: boolean; job?: { state?: string } }>(mainWithdraw);
    check("(LS.cmd) the same withdraw door accepts the offering MAIN session",
      /^[0-9a-f]{12}$/.test(mainOffer.jobId ?? "") && mainWithdraw.status === 200
        && mainBody.job?.state === "withdrawn" && mainBody.mayRunLocally === true,
      `${mainWithdraw.status} ${JSON.stringify(mainBody)}`);
    await post(`/api/slots/${foreignSlot}/kill`, {});

    const paneLane = await bodyOf<Lane>(await post("/api/lanes", { repo: REPO, harness: "pi" }));
    const paneToken = await selfTokenOf(paneLane.slot);
    const paneSelf = await bodyOf<{ position?: { role?: string }; slot?: number }>(
      await selfGet("/api/self", paneToken));
    check("(LS.cmd rail) fixture: a distinct pi lane has a current scoped credential",
      paneSelf.slot === paneLane.slot && paneSelf.position?.role === "lane" && paneLane.slot !== ln.slot);
    const commandEvents = async (id: string): Promise<EventRow[]> =>
      (await bodyOf<{ events?: EventRow[] }>(await get("/api/events"))).events
        ?.filter((e) => e.kind === "command-job" && e.subjectJobId === id) ?? [];
    const commandHistory = async (id: string) =>
      (await bodyOf<{ history?: { text: string }[] }>(
        await get(`/api/slots/${paneLane.slot}/history`))).history
        ?.filter((h) => h.text.includes(` ${id} reached terminal result=`)) ?? [];
    const offerCommand = async () => {
      await hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME,
        features: [...DAEMON_FEATURES], daemonSha: git(ROOT, "rev-parse", "HEAD") });
      const offered = await bodyOf<{ jobId?: string }>(
        await selfPost("/api/self/jobs", paneToken, { cmd: "./e2e-security.sh" }));
      const id = offered.jobId ?? "";
      const claimed = await hpost("/api/helper/claim", { jobId: id, deviceId: DEVICE });
      check("(LS.cmd rail) fixture: the helper claims the lane's command", claimed.ok && !!id,
        `${claimed.status} job=${id}`);
      return id;
    };
    try {
      await restartSrv({ FLEET_HARNESS_AUTOMATION: "1" });
      await selfGet("/api/self", paneToken);
      const deniedWatch = await selfPost("/api/self/watch", paneToken, { kind: "job", target: "0".repeat(12) });
      check("(LS.cmd rail) a lane still cannot subscribe", deniedWatch.status === 409);
      for (const [result, exitCode] of [["green", 0], ["red", 1]] as const) {
        const id = await offerCommand();
        const reported = await hpost("/api/helper/result", { jobId: id, exitCode, artifacts: [],
          tail: exitCode === 0 ? "ALL PASS" : "FAIL  command rail fixture\n1 FAILURES" });
        const duplicate = await hpost("/api/helper/result", { jobId: id, exitCode, artifacts: [] });
        let history = await commandHistory(id);
        for (let i = 0; i < 150 && history.length === 0; i++) {
          await Bun.sleep(100);
          history = await commandHistory(id);
        }
        const events = await commandEvents(id);
        const event = events[0];
        const prompts = (await plogRead()).filter((p) => p.slot === paneLane.slot
          && p.text.includes(` ${id} reached terminal result=`));
        check(`(LS.cmd rail) ${result} reaches the offering pane exactly once without a watch`,
          reported.ok && duplicate.status === 409 && events.length === 1
            && event?.watchId === null && event.delivery === "pane" && event.receiverIdleSec === 0
            && event.receiverSlot === paneLane.slot && event.payload?.result === result
            && event.payload.exitCode === exitCode && history.length === 1
            && prompts.length === 1 && prompts[0]?.openedAt === event.receiverOpenedAt
            && history[0]?.text.includes(`result=${result};`),
          JSON.stringify({ reported: reported.status, duplicate: duplicate.status, events, history: history.length }));
        check(`(LS.cmd rail) ${result} hydrates with and without a watch`,
          !!event && fleetEventFrom(event)?.id === event.id
            && fleetEventFrom({ ...event, watchId: "abcd1234" })?.id === event.id,
          JSON.stringify({ automatic: fleetEventFrom(event), watched: fleetEventFrom({ ...event, watchId: "abcd1234" }) }));
        check(`(LS.cmd rail) ${result} hydration rejects malformed watch and receiver identities`,
          !!event && fleetEventFrom({ ...event, watchId: "invalid!" }) === null
            && fleetEventFrom({ ...event, watchId: undefined }) === null
            && fleetEventFrom({ ...event, receiverOpenedAt: 0 }) === null
            && fleetEventFrom({ ...event, receiverSlot: null, receiverOpenedAt: null, receiverSessionId: null }) === null);
        const onDisk = () => (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
          { events?: EventRow[] }).events?.find((e) => e.id === event?.id);
        let persisted = onDisk();
        for (let i = 0; i < 100 && persisted?.status !== "delivered"; i++) {
          await Bun.sleep(50);
          persisted = onDisk();
        }
        check(`(LS.cmd rail) ${result} is durably delivered before restart`,
          !!event && persisted?.id === event.id && persisted.status === "delivered",
          JSON.stringify({ eventId: event?.id, persisted }));
        const beforePid = readFileSync(`${ROOT}/fleet.pid`, "utf8").trim();
        await restartSrv({ FLEET_HARNESS_AUTOMATION: "1" });
        const afterPid = readFileSync(`${ROOT}/fleet.pid`, "utf8").trim();
        const afterSelf = await bodyOf<{ slot?: number; position?: { role?: string } }>(
          await selfGet("/api/self", paneToken));
        check(`(LS.cmd rail) ${result} fixture restarts the server and preserves the lane occupant`,
          /^[0-9]+$/.test(beforePid) && /^[0-9]+$/.test(afterPid) && beforePid !== afterPid
            && afterSelf.slot === paneLane.slot && afterSelf.position?.role === "lane",
          JSON.stringify({ beforePid, afterPid, slot: afterSelf.slot, role: afterSelf.position?.role }));
        await Bun.sleep(2 * AUTOS_TICK_MS + 2000);
        const restoredEvents = await commandEvents(id);
        const restoredHistory = await commandHistory(id);
        const restoredPrompts = (await plogRead()).filter((p) => p.slot === paneLane.slot
          && p.text.includes(` ${id} reached terminal result=`));
        check(`(LS.cmd rail) ${result} is not replayed after restart`,
          restoredEvents.length === 1 && restoredEvents[0]?.id === event?.id
            && restoredEvents[0]?.status === "delivered" && restoredHistory.length === 1
            && restoredPrompts.length === 1,
          JSON.stringify({ events: restoredEvents, history: restoredHistory.length, prompts: restoredPrompts.length }));
        if (event) await selfPost(`/api/self/events/${event.id}/ack`, paneToken);
      }
      await tmuxOut("send-keys", "-t", `s${paneLane.slot}`, "owner draft");
      let screen = await tmuxOut("capture-pane", "-t", `s${paneLane.slot}`, "-p", "-J");
      for (let i = 0; i < 50 && !screen.out.includes("owner draft"); i++) {
        await Bun.sleep(100);
        screen = await tmuxOut("capture-pane", "-t", `s${paneLane.slot}`, "-p", "-J");
      }
      check("(LS.cmd rail) fixture: an owner draft holds pane delivery", screen.out.includes("owner draft"));
      const pendingId = await offerCommand();
      const pendingReport = await hpost("/api/helper/result", { jobId: pendingId, exitCode: 0, artifacts: [] });
      await Bun.sleep(2 * AUTOS_TICK_MS + 2000);
      const pending = (await commandEvents(pendingId))[0];
      check("(LS.cmd rail) fixture: the terminal verdict is pending for the original occupant",
        pendingReport.ok && pending?.status === "pending" && (await commandHistory(pendingId)).length === 0);
      const staleId = await offerCommand();
      const before = await bodyOf<{ slots?: { id: number; openedAt?: number }[] }>(await get("/api/sessions"));
      const oldOpenedAt = before.slots?.find((s) => s.id === paneLane.slot)?.openedAt;
      await post(`/api/slots/${paneLane.slot}/kill`, {});
      const replacement = await post(`/api/slots/${paneLane.slot}/open`, { cwd: REPO, harness: "pi" });
      const replacementToken = await selfTokenOf(paneLane.slot);
      const after = await bodyOf<{ slots?: { id: number; openedAt?: number }[] }>(await get("/api/sessions"));
      const newOpenedAt = after.slots?.find((s) => s.id === paneLane.slot)?.openedAt;
      check("(LS.cmd rail) fixture: the offering slot has a different occupant",
        replacement.ok && typeof oldOpenedAt === "number" && typeof newOpenedAt === "number"
          && oldOpenedAt !== newOpenedAt && replacementToken !== paneToken);
      const staleReport = await hpost("/api/helper/result", { jobId: staleId, exitCode: 0, artifacts: [] });
      await Bun.sleep(2 * AUTOS_TICK_MS + 2000);
      check("(LS.cmd rail) a late verdict never reaches the replacement occupant",
        staleReport.status === 409 && (await commandEvents(staleId)).length === 0
          && (await commandHistory(staleId)).length === 0,
        `status=${staleReport.status} job=${staleId}`);
      const replacedEvents = await commandEvents(pendingId);
      check("(LS.cmd rail) a pending verdict is never pasted into the replacement pane",
        replacedEvents.length === 1 && replacedEvents[0]?.receiverOpenedAt === oldOpenedAt
          && replacedEvents[0]?.status === "receiver-gone" && (await commandHistory(pendingId)).length === 0,
        JSON.stringify(replacedEvents));
    } finally {
      await post(`/api/slots/${paneLane.slot}/kill`, {});
      await restartSrv();
    }
  }

  // ===== (LS.shard) A FULL PREVIEW THAT OUTLASTS ONE CLAIM WINDOW STILL GETS A VERDICT ===========
  // MEASURED 2026-10-02 (docs/verify-tiering.md §14, "Die volle Lane-Vorschau"): a full
  // ./e2e-isolated.sh is 55–70 min since 2026-09-26, the helper claim lapses at
  // HELPER_CLAIM_TIMEOUT_MS = 45 min, and the two full previews offered that night (lanes 24 and 19)
  // both ended `unknown — nothing was measured` at 2 702 s / 2 708 s, after which each lane ran the
  // hour locally. The post-land audit of the same suite already runs as three 11–22 min shards on the
  // same helper, so the full preview now does too (server.ts#laneSuiteShardCount).
  // The window here is 8 s instead of 45 min — the property under test is that the PREVIEW may take
  // longer than ONE window as long as no SHARD does, which no clock length changes. Three claims:
  //   (a) a full offer with a shard-capable device beating is split into FLEET_AUDIT_SHARDS jobs, and
  //       the whole-suite id is not claimable; with only an older daemon beating it stays whole;
  //   (b) a preview whose first claim and last report lie MORE than one claim window apart ends GREEN,
  //       with the counts of all shards — never `unknown — nothing was measured`;
  //   (c) a shard that lapses makes the merge `unknown` and NAMES that shard — n−1 greens never speak
  //       for the missing one — and the lane is told either way.
  {
    const SHARD_CLAIM_MS = 8000;
    await restartSrv({ FLEET_AUDIT_SHARDS: "3", FLEET_HELPER_CLAIM_TIMEOUT_MS: String(SHARD_CLAIM_MS),
      FLEET_HELPER_SWEEP_MS: "1000" });
    const beatAsDaemon = (): Promise<Response> =>
      hpost("/api/helper/device", { deviceId: DEVICE, name: DEVICE_NAME, features: [...DAEMON_FEATURES] });
    // The lane's earlier preview rows are still open debts — a pane row ends only when its RECEIVER
    // acknowledges it — and the per-slot delivery cap would turn this block's two lane rows into
    // budget skips. The lane acks them first, so a missing row below can only be this block's own.
    for (const e of await eventsOf())
      if (e.receiverSlot === ln.slot && !["acknowledged", "receiver-gone", "subject-gone"].includes(e.status ?? ""))
        await selfPost(`/api/self/events/${e.id}/ack`, laneTok);
    const portal = await bodyOf<HelperJobs>(await hget(`/api/helper/jobs?deviceId=${DEVICE}`));
    check("(LS.shard) setup: the server restarts with FLEET_AUDIT_SHARDS=3 and an 8 s claim window, and the daemon's own feature list names audit-shard",
      portal.claimTimeoutMs === SHARD_CLAIM_MS && DAEMON_FEATURES.includes("audit-shard"),
      `claimTimeoutMs=${portal.claimTimeoutMs} features=[${DAEMON_FEATURES}]`);

    // --- (a) THE COUNTER-PROBE FIRST: an older daemon (no features) beating keeps the offer WHOLE ---
    await beat();
    const wholeOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
    const wholeId = wholeOffer.offer?.id ?? "";
    check("(LS.shard a) with only a device that cannot run a shard beating, the full offer stays WHOLE — no `shards`, one listed job",
      wholeOffer.offer?.state === "open" && wholeOffer.offer.shards === undefined
        && keysOf(wholeOffer.offer) === OFFER_WIRE_KEYS,
      JSON.stringify(wholeOffer.offer).slice(0, 240));
    check("(LS.shard a) setup: the whole offer is withdrawn again (open, so 200)",
      (await selfPost("/api/self/suite-offer/withdraw", laneTok)).ok, `job=${wholeId}`);

    await beatAsDaemon();
    const shOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
    const shId = shOffer.offer?.id ?? "";
    const shardIds = (shOffer.offer?.shards ?? []).map((x) => x.jobId);
    check("(LS.shard a) with a shard-capable device beating, the full offer is minted as 3 shards, each open, with its own 12-hex job id",
      shOffer.offer?.state === "open" && shardIds.length === 3 && new Set(shardIds).size === 3
        && shardIds.every((id) => /^[0-9a-f]{12}$/.test(id) && id !== shId)
        && (shOffer.offer?.shards ?? []).every((x, i) => x.k === i + 1 && x.n === 3 && x.state === "open"),
      JSON.stringify(shOffer.offer?.shards));
    const listedShards = (await jobs()).filter((j) => shardIds.includes(j.id));
    check("(LS.shard a) the portal lists the three SHARD jobs — kind lane-suite, `shard` k/3 — and not the whole-suite id",
      listedShards.length === 3 && listedShards.every((j) => j.kind === "lane-suite" && j.main === ln.branch)
        && listedShards.map((j) => j.shard).sort().join(",") === "1/3,2/3,3/3"
        && !(await jobs()).some((j) => j.id === shId),
      JSON.stringify((await jobs()).filter((j) => j.kind === "lane-suite").map((j) => `${j.id}:${j.shard}`)));
    const wholeClaim = await hpost("/api/helper/claim", { jobId: shId, deviceId: DEVICE });
    check("(LS.shard a) the whole-suite id of a sharded offer is refused 409 — nobody may run the tree whole beside its shards",
      wholeClaim.status === 409 && ((await bodyOf(wholeClaim)).error ?? "").includes("3 shards"), `${wholeClaim.status}`);
    await beat(); // the older daemon again, one heartbeat: features are not sticky
    const oldClaim = await hpost("/api/helper/claim", { jobId: shardIds[0], deviceId: DEVICE });
    const oldList = await jobs();
    check("(LS.shard a) a device whose last heartbeat did not declare audit-shard neither sees nor claims a shard",
      oldClaim.status === 409 && ((await bodyOf(oldClaim)).error ?? "").includes("audit-shard")
        && !oldList.some((j) => shardIds.includes(j.id)),
      `${oldClaim.status} listed=${oldList.filter((j) => shardIds.includes(j.id)).length}`);
    await beatAsDaemon();

    // --- (b) THE PREVIEW OUTLASTS ONE CLAIM WINDOW, NO SHARD DOES ------------------------------------
    const c1Res = await hpost("/api/helper/claim", { jobId: shardIds[0], deviceId: DEVICE });
    const c1 = await bodyOf<{ job?: ClaimedJob }>(c1Res);
    const firstClaimAt = c1.job?.claimedAt ?? Date.now();
    check("(LS.shard b) the first shard claim takes the tree once and answers with `shard` 1/3 and the PARENT's clone branch",
      c1Res.ok && c1.job?.id === shardIds[0] && c1.job.shard === "1/3" && c1.job.kind === "lane-suite"
        && c1.job.branch === `fleet-suite/${shId}` && /^[0-9a-f]{40}$/.test(c1.job.treeSha ?? ""),
      `${c1Res.status} ${JSON.stringify(c1).slice(0, 260)}`);
    const shBundle = await hget(`/api/helper/bundle/${shardIds[0]}`);
    check("(LS.shard b) the shard id downloads the run's bundle; the whole-suite id has none",
      shBundle.ok && (await shBundle.arrayBuffer()).byteLength > 0
        && (await hget(`/api/helper/bundle/${shId}`)).status === 409, `${shBundle.status}`);
    const SHARD_TAIL = (n: number): string => `PASS  shard check one\nPASS  shard check two\nALL PASS (${n} checks)`;
    const r1 = await bodyOf<{ result?: string; shard?: string; pending?: number; previewResult?: string; artifactAt?: number }>(
      await hpost("/api/helper/result", { jobId: shardIds[0], exitCode: 0, tail: SHARD_TAIL(2) }));
    const between = await offerOf(laneTok);
    check("(LS.shard b) one shard's green is THAT shard's answer — 2 pending, no preview verdict yet, the offer still claimed",
      r1.result === "green" && r1.shard === "1/3" && r1.pending === 2 && r1.previewResult === undefined
        && typeof r1.artifactAt === "number" && between.offer?.state === "claimed" && between.offer.result === null,
      JSON.stringify({ r1, state: between.offer?.state, result: between.offer?.result }));
    // the remaining two are claimed late — after more than half a window — so that the first claim and
    // the last report lie MORE than one window apart while each shard stays well inside its own
    await Bun.sleep(Math.round(SHARD_CLAIM_MS * 0.6));
    const c2 = await hpost("/api/helper/claim", { jobId: shardIds[1], deviceId: DEVICE });
    const c3 = await hpost("/api/helper/claim", { jobId: shardIds[2], deviceId: DEVICE });
    check("(LS.shard b) setup: shards 2/3 and 3/3 are claimed inside the run's window",
      c2.ok && c3.ok, `${c2.status} ${c3.status}`);
    const held = await selfPost("/api/self/suite-offer/withdraw", laneTok);
    check("(LS.shard b) while a shard is held, withdrawing without abandon is 409 naming the helper — work is taken over, never doubled",
      held.status === 409 && ((await bodyOf(held)).error ?? "").includes(DEVICE_NAME), `${held.status}`);
    const outlast = firstClaimAt + SHARD_CLAIM_MS + 500 - Date.now();
    if (outlast > 0) await Bun.sleep(outlast);
    const r2 = await hpost("/api/helper/result", { jobId: shardIds[1], exitCode: 0, tail: SHARD_TAIL(2) });
    const r3Res = await hpost("/api/helper/result", { jobId: shardIds[2], exitCode: 0, tail: SHARD_TAIL(2) });
    const r3 = await bodyOf<{ result?: string; previewResult?: string }>(r3Res);
    check("(LS.shard b) setup: both late shards report inside their OWN windows; the last answer carries the merged previewResult",
      r2.ok && r3Res.ok && r3.result === "green" && r3.previewResult === "green",
      `${r2.status} ${r3Res.status} ${JSON.stringify(r3)}`);
    const done = await offerOf(laneTok);
    const dv = done.offer?.result;
    const span = (dv?.remote?.reportedAt ?? 0) - firstClaimAt;
    check("(LS.shard b) A PREVIEW LONGER THAN ONE CLAIM WINDOW ENDS GREEN — first claim to verdict exceeds the window, and the verdict is not `unknown — nothing was measured`",
      done.offer?.state === "reported" && dv?.result === "green" && dv.exitCode === 0
        && span > SHARD_CLAIM_MS && !(dv.reason ?? "").includes("nothing was measured")
        && dv.remote?.name === DEVICE_NAME,
      JSON.stringify({ state: done.offer?.state, result: dv?.result, reason: dv?.reason, span, window: SHARD_CLAIM_MS }));
    check("(LS.shard b) …the merge counts every shard's checks, and each shard ran inside its own window",
      dv?.checks?.ran === 6 && dv.checks.failed === 0 && (done.offer?.shards ?? []).length === 3
        && (done.offer?.shards ?? []).every((x) => x.state === "reported" && x.result === "green"
          && typeof x.ms === "number" && x.ms < SHARD_CLAIM_MS),
      JSON.stringify({ checks: dv?.checks, shards: done.offer?.shards }));
    const greenEvents = await suiteEventsFor(shId);
    check("(LS.shard b) the lane is told ONCE, on the parent job, with the merged green",
      greenEvents.filter((e) => e.receiverSlot === ln.slot).length === 1
        && greenEvents.find((e) => e.receiverSlot === ln.slot)?.payload?.result === "green",
      JSON.stringify(greenEvents.map((e) => ({ to: e.receiverSlot, r: e.payload?.result, s: e.status }))));

    // --- (c) A LAPSED SHARD: the merge is unknown, names the shard, and the lane is still told -------
    await beatAsDaemon();
    const lapOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
    const lapId = lapOffer.offer?.id ?? "";
    const lapShards = (lapOffer.offer?.shards ?? []).map((x) => x.jobId);
    const l1 = await hpost("/api/helper/claim", { jobId: lapShards[0], deviceId: DEVICE });
    const l1r = await hpost("/api/helper/result", { jobId: lapShards[0], exitCode: 0, tail: SHARD_TAIL(2) });
    const l2 = await hpost("/api/helper/claim", { jobId: lapShards[1], deviceId: DEVICE });
    check("(LS.shard c) setup: a second sharded offer — shard 1/3 green, shard 2/3 claimed and never reported, 3/3 never claimed",
      lapShards.length === 3 && l1.ok && l1r.ok && l2.ok, `${l1.status} ${l1r.status} ${l2.status}`);
    let lapped: OfferPayload | null = null;
    try {
      lapped = await until(async () => {
        const o = await offerOf(laneTok);
        return o.offer?.id === lapId && o.offer.state !== "claimed" ? o : null;
      }, { timeoutMs: SHARD_CLAIM_MS + 10_000, what: "the sharded preview with a lapsed shard to settle" });
    } catch (e) {
      if (!(e instanceof UntilTimeout)) throw e; // the check below reports the miss
    }
    const lv = lapped?.offer?.result;
    check("(LS.shard c) A LAPSED SHARD MAKES THE PREVIEW `unknown`, NAMING IT — two of three never read as green",
      lapped?.offer?.state === "lapsed" && lv?.result === "unknown" && lv.exitCode === null
        && (lv.reason ?? "").includes("shard 2/3 lapsed") && (lv.reason ?? "").includes("shard 3/3 ")
        && lv.remote?.reason === "timeout" && lv.remote.timeoutMs === SHARD_CLAIM_MS,
      JSON.stringify({ state: lapped?.offer?.state, result: lv?.result, reason: lv?.reason, remote: lv?.remote }));
    const late = await hpost("/api/helper/result", { jobId: lapShards[1], exitCode: 0, tail: SHARD_TAIL(2) });
    check("(LS.shard c) …a late verdict from the lapsed shard is refused 409 — the settled unknown stays the one answer",
      late.status === 409, `${late.status}`);
    let lapEvent: EventRow | undefined;
    try {
      lapEvent = await until(async () => (await suiteEventsFor(lapId)).find((e) => e.receiverSlot === ln.slot),
        { timeoutMs: 5000, what: "the lane row for the lapsed sharded preview" });
    } catch (e) {
      if (!(e instanceof UntilTimeout)) throw e;
    }
    check("(LS.shard c) …and the lane is TOLD, through the sweep's mint queue, with result unknown — never left waiting",
      lapEvent?.payload?.result === "unknown", JSON.stringify(lapEvent?.payload));

    await restartSrv(); // back to the suite's own env: FLEET_AUDIT_SHARDS unset, the default window
  }

  // ===== (LS.10) THE OWNER ROW CLOSES ITSELF WHEN THE LANE IS GONE ===============================
  // MEASURED 2026-09-22: 16 open red previews sat in the owner inbox although every lane behind
  // them was long gone — the row's only lifecycle was a human ack. The sweep
  // (server.ts#markFleetEventsSubjectGone) now closes an inbox row whose subject occupation ended:
  // terminal subject-gone, the named "lane gone" reason in the trail, off the reds list. The row
  // below is minted while the lane is ALIVE — the measured shape: the verdict arrived, the lane
  // ended afterwards, and nobody was left to ack anything.
  await beat(); // the mint gate wants a machine that is beating NOW (LS.0)
  const pileOffer = await bodyOf<OfferPayload>(await selfPost("/api/self/suite-offer", laneTok));
  const pileJob = pileOffer.offer?.id ?? "";
  check("(LS.10) setup: the lane offers one more preview and the stand-in device claims and REDS it",
    /^[0-9a-f]{12}$/.test(pileJob)
      && (await hpost("/api/helper/claim", { jobId: pileJob, deviceId: DEVICE })).ok
      && (await hpost("/api/helper/result", { jobId: pileJob, exitCode: 1, tail: RED_TAIL })).ok,
    `job=${pileJob}`);
  const pileOwner = (await suiteEventsFor(pileJob)).find((e) => e.receiverSlot === null);
  check("(LS.10) …and while the lane lives, its red sits OPEN in the owner inbox, on the reds list",
    pileOwner?.status === "inbox" && (await redsOf()).some((r) => r.jobId === pileJob),
    JSON.stringify({ status: pileOwner?.status, reds: (await redsOf()).map((r) => r.jobId) }));
  await post(`/api/slots/${ln.slot}/kill`, {});
  const pileClosed = (await suiteEventsFor(pileJob)).find((e) => e.receiverSlot === null);
  // The sweep itself runs synchronously INSIDE the kill route — the row is terminal before the
  // route answers — but its trail line does not travel with it: audit() is deliberately
  // fire-and-forget (server/audit-log.ts, server/persist.ts#queueEventWrite — a wedged disk must
  // never block the request path), so the line lands on audit.jsonl an awaitable moment AFTER the
  // kill has returned. MEASURED 2026-09-22: a red run read {"status":"subject-gone","trail":
  // false,"reds":[]} — row already closed, file read ~137 ms after the kill still without the
  // line (docs/verify-tiering.md §11.2ae). The statement is unchanged: the read waits on the
  // FACT (harness until), it does not race the writer; a line that never appears is still red.
  let pileTrail = false;
  try {
    await until(() => readFileSync(`${ROOT}/audit.jsonl`, "utf8").split("\n")
        .some((l) => l.includes(`"event":"fleet_event_subject_gone"`) && l.includes(pileOwner?.id ?? "never")
          && l.includes("lane gone")),
      { timeoutMs: 10_000, what: "the owner row's subject-gone trail line" });
    pileTrail = true;
  } catch (e) {
    if (!(e instanceof UntilTimeout)) throw e; // the check below reports the miss: trail:false
  }
  check("(LS.10) THE LANE DIES, THE ROW CLOSES ITSELF: subject-gone with the named lane-gone reason in the trail, never acknowledged, off the reds list",
    pileClosed?.status === "subject-gone"
      && !(await redsOf()).some((r) => r.jobId === pileJob) && pileTrail,
    JSON.stringify({ status: pileClosed?.status, trail: pileTrail,
      reds: (await redsOf()).map((r) => r.jobId) }));

  // cleanup: the scratch clone and bundle (the offering lane's slot is already killed above)
  spawnSync("rm", ["-rf", clonePath]);
  spawnSync("rm", ["-f", bundlePath]);
}
