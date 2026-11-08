// THE WORKPLACES CUT (e2e/lanes-lifecycle.ts#workplacesChecks): four ranges of server.ts, run as text with stubs. It lives here, not
// inside the check, so ci/schnitte-vorprobe.ts cuts exactly what the check cuts (Mangel 323): measured 06.11. 10:49, merge check of
// branch/packs-moment-bau, job a4 — a new module constant in the range ended the module with `ReferenceError: MomentBuch is not
// defined` after an hour, while the pre-test, which did not know this cut, was green. No harness import: the pre-test loads this
// without an instance.
//
// EVERY ANCHOR STANDS AT A LINE START. `indexOf` on the bare text found the first mention, and a comment that named an anchor
// ("see function knownRepos()") moved the cut into the comment. A start or end that is not at a line start does not count.
export const WORKPLACES_BLOCKS: readonly (readonly [string, string])[] = [
  ["function knownRepos()", "async function slotCommits("],
  ["function testinstanzPathIdentity(", "async function testinstanzTarget("],
  ["function testinstanzFact(", "async function testinstanzReadSource("],
  ["interface WtEntry {", "// the real risk behind a destructive action"],
];

function lineStart(source: string, anchor: string, from: number): number {
  for (let i = source.indexOf(anchor, from); i >= 0; i = source.indexOf(anchor, i + 1))
    if (i === 0 || source[i - 1] === "\n") return i;
  return -1;
}

export function workplacesCut(source: string): string {
  return "const testinstanzBusy = new Set<string>();\n" + WORKPLACES_BLOCKS.map(([from, to]) => {
    const first = lineStart(source, from, 0), last = first < 0 ? -1 : lineStart(source, to, first + from.length);
    if (first < 0 || last <= first) throw new Error(`workplaces source fixture cannot resolve ${from}`);
    return source.slice(first, last);
  }).join("\n");
}

// The names the cut is handed, in order: the check passes its fixtures in this order, the pre-test neutral stand-ins (WORKPLACES_LEER).
export const WORKPLACES_PARAMS = ["slots", "DISPATCH_REPO", "gitRead", "testinstanzCommand", "existsSync", "realpathSync", "statSync",
  "lstatSync", "HOST", "commandJobs", "laneSuiteJobs", "mergeLast", "mergeParked", "serverRuns", "runningPostLandAudit", "auditQueue",
  "auditQueueGroups", "auditCmdFor", "repoCanon", "localFailNames", "POSTLAND_AUDIT_FILE", "validAuditRow", "helperClaims",
  "auditShardRuns", "coverKey", "auditClaimableSince", "standContext"] as const;
const CONTEXT_KEYS = "REPO_DIR, HELPER_UPDATE_REPO, BOOT_HEAD, bootHeadReady, INSTANCE_NAME, INSTANCE_LINKS, INSTANCE_SOURCE, SNAPSHOT_MIRROR, "
  + "helperDevices, helperUpdates, repoBases, instanceNameFrom, repoGraph, roleOf, readFileSync, resolve, dirname, pins, expandCwd";

export interface WorkplacesMade { repo: unknown; read: unknown; observations: unknown; checks: unknown; audits: unknown }
export function workplacesFactory(code: string): (...args: unknown[]) => WorkplacesMade {
  const js = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
  return new Function(...WORKPLACES_PARAMS, `const { ${CONTEXT_KEYS} } = standContext;\n${js}\n`
    + "return { repo: workplaceRepo, read: workplaces, observations: workplaceCheckObservations, checks: workplaceChecks, audits: workplaceAuditReading };") as
    (...args: unknown[]) => WorkplacesMade;
}

// Neutral stand-ins for the pre-test: it builds the cut and evaluates its top level (where a module constant stands), and calls nothing.
export function workplacesLeer(): unknown[] {
  const leer = () => undefined;
  const map = new Set(["commandJobs", "laneSuiteJobs", "mergeLast", "mergeParked", "serverRuns", "auditQueue", "helperClaims", "auditShardRuns", "auditClaimableSince"]);
  const fn = new Set(["gitRead", "testinstanzCommand", "existsSync", "realpathSync", "statSync", "lstatSync", "auditQueueGroups", "auditCmdFor",
    "repoCanon", "localFailNames", "validAuditRow", "coverKey"]);
  return WORKPLACES_PARAMS.map((n) => n === "standContext"
    ? { bootHeadReady: Promise.resolve(), helperDevices: new Map(), helperUpdates: new Map(), repoBases: {}, pins: [], INSTANCE_LINKS: [],
      instanceNameFrom: leer, repoGraph: leer, roleOf: leer, readFileSync: leer, resolve: leer, dirname: leer, expandCwd: leer }
    : n === "slots" ? [] : map.has(n) ? new Map() : fn.has(n) ? leer : "");
}
