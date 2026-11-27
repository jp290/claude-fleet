// THE UNIT SUITE IN THE FULL AUDIT (direction step 1: "nothing lands or stays on main without the whole suite having run
// on it"). Until 27.11. the unit tests (ci/unit-tests.ts#unitTestCommand) ran only in a merge check's `local` job; the
// full audit after a land and the nightly ran ./e2e-isolated.sh alone, so a commit that reached main without a merge check
// was never unit-tested afterwards. Now every full audit a helper runs carries `unitSuite: true` in its scope, the helper
// daemon turns it into FLEET_E2E_UNIT_SUITE=1, and the runner puts the unit `unit-suite` (e2e/ctx.ts#SHARD_UNITS) into
// its table: one shard runs exactly the command a merge check's `local` job runs, and every test becomes a check.
//
// WHAT THE ROW SAYS rests on evidence: the runner prints the COUNTS LINE below once, after its verdict, where the
// shard's tail always keeps it (the daemon sends the last 40 lines, server/proc.ts#retainRunOutput keeps the end of 4 KB
// after the FAIL lines it favours; the module's summary check stands in front of the trail checks and of every FAIL
// line, where that cut can drop it). A row whose scope asked for the unit suite but whose tails carry no counts line
// says `unitSuite: true` without `unitTests` — asked, not shown — and an older row carries neither.
//
// The merge check never sets the variable: its plan, its jobs and its seals are the ones it had (e2e/ctx.ts#unitsOfRun).
// This module imports nothing: e2e/unit-suite.ts writes the line, server.ts reads it, and a fixture server that copies
// server/ without e2e/ still loads it (server/pruef-siegel.ts says why that matters).

/** the feature a helper daemon declares when it turns `unitSuite: true` into FLEET_E2E_UNIT_SUITE=1 (helper-daemon/daemon.ts) */
export const AUDIT_UNIT_SUITE_FEATURE = "audit-unit-suite";
/** the variable the runner reads (fleet-e2e.ts); the daemon sets it, nothing else does */
export const UNIT_SUITE_ENV = "FLEET_E2E_UNIT_SUITE";

export interface AuditScope { skipUnits?: string[]; domMutants?: true; unitSuite?: true }
export interface UnitTestCount { ran: number; failed: number }

const SUMMARY_PREFIX = "unit-suite: the unit set of ci/unit-tests.ts ran";
/** the name of the module's last check; its PASS/FAIL line carries the counts into the shard's tail */
export const unitSuiteSummary = (c: UnitTestCount & { files: number }): string =>
  `${SUMMARY_PREFIX} — ${c.ran} tests in ${c.files} files, ${c.failed} failed`;
// never a PASS/FAIL/QUAR line: it is no check, and server.ts#postLandAuditChecks counts only those
const COUNTS_PREFIX = "unit-suite counts: ";
/** the line the runner prints after its verdict (fleet-e2e.ts), the one the row reads */
export const unitSuiteCountsLine = (c: UnitTestCount & { files: number }): string =>
  `${COUNTS_PREFIX}ran=${c.ran} failed=${c.failed} files=${c.files}`;
const COUNTS_LINE = /^unit-suite counts: ran=(\d+) failed=(\d+) files=\d+$/;

/** the counts of the counts line in a run's output, or null when no such line is there */
export function unitTestsOfTail(text: string): UnitTestCount | null {
  for (const line of text.replaceAll("\r", "").split("\n").reverse()) {
    const m = COUNTS_LINE.exec(line);
    if (m) return { ran: Number(m[1]), failed: Number(m[2]) };
  }
  return null;
}

/** the counts over every shard tail that carries one (one shard holds the unit), null when none does */
export function unitTestsOfTails(tails: readonly string[]): UnitTestCount | null {
  const found = tails.map(unitTestsOfTail).filter((c): c is UnitTestCount => c !== null);
  return found.length ? { ran: found.reduce((a, c) => a + c.ran, 0), failed: found.reduce((a, c) => a + c.failed, 0) } : null;
}

/**
 * The scope a device is handed: the trigger's scope as far as the device can honour it. A device without the
 * skip feature gets none (as before: the full run, larger than asked); a device without AUDIT_UNIT_SUITE_FEATURE gets
 * the scope without `unitSuite` — its run is today's run, and its row then says nothing about unit tests.
 */
export function scopeForDevice(scope: AuditScope, takes: { skipUnits: boolean; unitSuite: boolean }): AuditScope {
  if (!takes.skipUnits) return {};
  const { unitSuite, ...rest } = scope;
  return unitSuite && takes.unitSuite ? { ...rest, unitSuite } : rest;
}

/** whether a device can run a shard of a run frozen with `scope`: every field needs its feature */
export const deviceHonoursScope = (scope: AuditScope, takes: { skipUnits: boolean; unitSuite: boolean }): boolean =>
  (!(scope.skipUnits?.length || scope.domMutants) || takes.skipUnits) && (!scope.unitSuite || takes.unitSuite);

/** the row's two fields: `unitSuite` when the scope asked for it, `unitTests` when a tail showed the counts */
export function unitSuiteRowFields(scope: AuditScope | undefined, tails: readonly string[]):
  { unitSuite?: true; unitTests?: UnitTestCount } {
  if (!scope?.unitSuite) return {};
  const counts = unitTestsOfTails(tails);
  return { unitSuite: true, ...(counts ? { unitTests: counts } : {}) };
}
