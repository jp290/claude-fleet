import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { CONVERSATION_ID, CONVERSATION_LINES, scratchInstance } from "../tools/perf-probe";
import { perfRebuild, perfRebuilds, REBUILD_SURFACES } from "../src/perfmarks";

// Captured on 2026-10-05 at 256c7e5c; sessions recaptured on 2026-10-06 after path normalization,
// with unchanged server source. The two client rows were recaptured on 2026-10-10 at fd62bab1,
// after the lands of 15e946f3 (live lane view in src/board.ts) and b60f83c2 (composer drafts)
// outgrew the 2026-10-05 ceilings on main itself. The table is a report, not a gate: a value past
// its ceiling prints, it does not turn red. Bun.gzipSync is the compression used by server/transport.ts.
// THE SESSIONS ROW IS A GATE since 2026-11-24 (defect row 422, the Orchestratorin's word): the payload
// budget in e2e/tasks.ts now weighs only the rows its probe adds, because in a whole run the board it
// polled carried what other modules left (16 219 B against 8 761 B alone), so this fixed board is the
// one absolute ceiling of the poll every open tab reads every 2 s. Recaptured on main e092d4c95 with
// this branch: 7 906 B inside ./e2e-isolated.sh (FLEET_E2E_MODULES=bytes), 7 821 B alone (the
// wrapper's instance name and env), after the first tick. The 6 190 B of 2026-10-06 grew by fields
// that each argued their bytes against the old 14 KiB headroom. The ceiling is +10 % as above:
// ~790 B, about three occupied slot facts' worth of new fields across 16 rows.
export const BYTE_BUDGETS = [
  { scenario: "app.js gzip", baseline: 396941, ceiling: 436636 },
  { scenario: "index.html raw", baseline: 376719, ceiling: 414391 },
  { scenario: "/api/sessions 16 slots, no events", baseline: 7906, ceiling: 8697 },
  { scenario: "transcript after=0, 24 fixed turns", baseline: 5921, ceiling: 6514 },
] as const;

type ByteCheck = (name: string, ok: boolean, detail?: string) => void;

export async function run(check: ByteCheck): Promise<void> {
  const fx = await scratchInstance();
  try {
    const bundle = join(fx.dir, "public/app.js");
    // THE BOARD AFTER ITS FIRST TICK: deployGap, bundleStale and deployFactsAt are null on a fresh boot and filled by the
    // first tick (357 B together, measured 2026-11-24): a poll in that window read 7 464 B, every later one 7 821 B. The
    // gate below weighs the board a phone polls, so it reads once the tick has run (bounded; the check names a timeout).
    let sessionsResponse = await fx.get("/api/sessions");
    for (const until = Date.now() + 10_000; Date.now() < until;) {
      if ((await sessionsResponse.clone().json() as { deployFactsAt?: unknown }).deployFactsAt != null) break;
      await Bun.sleep(250);
      sessionsResponse = await fx.get("/api/sessions");
    }
    const sessions = await sessionsResponse.json() as { slots: { cwd: string | null }[]; events?: unknown; tasks: unknown[] };
    const transcriptResponse = await fx.get("/api/slots/1/transcript?after=0");
    const transcriptRaw = await transcriptResponse.text();
    const transcript = JSON.parse(transcriptRaw) as { entries: { n: number; role: string; blocks: { t: string; text?: string }[] }[]; total: number; source: string | null };
    check("bytes: sessions fixture is exactly 16 slots, eight occupied, no tasks",
      sessionsResponse.ok && sessions.slots.length === 16 && sessions.slots.filter((s) => s.cwd).length === 8 && sessions.tasks.length === 0);
    check("bytes: after=0 reads all 24 fixed conversation turns from the pinned fixture",
      transcriptResponse.ok && transcript.total === 24 && transcript.entries.length === 24
      && transcript.source === `${CONVERSATION_ID}.jsonl`
      && transcript.entries.every((e, i) => e.n === i + 1 && e.role === (i % 2 ? "assistant" : "user")
        && e.blocks[0]?.text === (JSON.parse(CONVERSATION_LINES[i]!) as { message: { content: { text: string }[] } }).message.content[0]!.text));
    check("bytes: transcript contains no host scratch paths", !transcriptRaw.includes(fx.dir) && !transcriptRaw.includes(realpathSync(fx.dir)));
    delete sessions.events;
    // The scratch prefix has host-dependent length, including /private on macOS.
    let sessionsRaw = JSON.stringify(sessions);
    for (const prefix of [...new Set([fx.dir, realpathSync(fx.dir)])].sort((a, b) => b.length - a.length)) {
      sessionsRaw = sessionsRaw.replaceAll(prefix, "/fleet-byte-fixture");
    }
    const values = [Bun.gzipSync(readFileSync(bundle)).length, readFileSync(join(fx.dir, "public/index.html")).length,
      Buffer.byteLength(sessionsRaw), Buffer.byteLength(transcriptRaw)];
    const rows = BYTE_BUDGETS.map((b, i) => ({ ...b, value: values[i]!, difference: values[i]! - b.baseline }));
    const table = ["Sessions paths normalized: scratch prefixes → /fleet-byte-fixture; events excluded. Transcript source is the fixed filename.", "scenario | basis B | value B | difference B | ceiling B",
      ...rows.map((r) => `${r.scenario} | ${r.baseline} | ${r.value} | ${r.difference >= 0 ? "+" : ""}${r.difference} | ${r.ceiling}`)].join("\n");
    console.log(table);
    const board = rows[2]!;
    check("bytes: the fixed 16-slot board's sessions poll stays under its ceiling, events aside",
      board.value <= board.ceiling, `${board.value} B against ${board.ceiling} B (basis ${board.baseline} B)`);
    for (const surface of REBUILD_SURFACES) {
      const before = perfRebuilds()[surface]; perfRebuild(surface);
      const single = perfRebuilds()[surface] - before;
      perfRebuild(surface); perfRebuild(surface);
      const doubled = perfRebuilds()[surface] - before - single;
      check(`perf rebuilds: ${surface} counts one and two calls exactly`, single === 1 && doubled === 2,
        `single=${single}, double=${doubled}`);
    }
    const expected = perfRebuilds().renderSlots;
    const copy = perfRebuilds(); copy.renderSlots = -1;
    check("perf rebuilds: a reader cannot mutate the counters", perfRebuilds().renderSlots === expected);
  } catch (error) { check("bytes: fixture measurement completed", false, String(error)); }
  finally { await fx.stop(); }
}

if (import.meta.main) {
  let failed = 0;
  await run((name, ok, detail = "") => {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n${detail}` : ""}`);
    if (!ok) failed++;
  });
  console.log(failed ? `${failed} FAILED` : "ALL PASS");
  if (failed) process.exitCode = 1;
}
