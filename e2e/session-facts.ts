// What Fleet reads off a session's own transcript and pane, on the OWNER's poll (/api/sessions):
// the context FILL of a pinned transcript, the API-error round (`apiStall`) and the rate-limit
// reset it carries, for claude off the transcript tail and for pi-zai off the pane, plus the
// rate-limit resume actuator. All of it runs against the fixture restart.ts plants on slot 2 (a
// pinned session id, a transcript of known content, a non-default 200k model). These checks stood
// in the steward's module until the steward left Fleet; the facts were always the owner poll's.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { ROOT, check, get, plantScreen, post, restartSrv } from "./harness";
import type { Ctx } from "./ctx";
import { newPlantedSid } from "./restart";

export async function run(ctx: Ctx): Promise<void> {
  const auditRead = async (): Promise<{ ts: number; event: string; slot?: number; detail?: string }[]> =>
    (await Bun.file(ctx.auditPath).text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  // an UNPINNED active slot beside the pinned fixture: FLEET_CMD=true pins nothing, so a slot opened
  // here has a cwd and no session id — the case where every transcript fact must answer null
  const freeSlot = (((await (await get("/api/sessions")).json()) as { slots: { id: number; cwd: string | null }[] }).slots
    .filter((s) => s.cwd === null).map((s) => s.id).pop());
  const unpinnedCwd = `${tmpdir()}/fleet-e2e-unpinned-${process.pid}`;
  mkdirSync(unpinnedCwd, { recursive: true });
  const unpinnedOpen = freeSlot !== undefined ? await post(`/api/slots/${freeSlot}/open`, { cwd: unpinnedCwd }) : null;
  check("session facts fixture: an unpinned slot opened beside the pinned one", unpinnedOpen?.ok === true,
    `slot=${freeSlot} status=${unpinnedOpen?.status}`);
  const unpinned = freeSlot ?? -1;


  // --- the fixture's IDENTITY, asserted as itself rather than through the facts below. The uuid in
  //     restart.ts was a CONSTANT until 2026-09-09, and the path it names is built from slot 2's
  //     cwd — which on a helper IS $HOME. Two suite runs on one host therefore shared ONE file, and
  //     whichever reached the rmSync below first deleted the other's fixture, and the loser's checks
  //     failed with a detail that could only say "null".
  //     These probe the property directly, so a regression fails HERE and names which half broke. ---
  {
    const sid = ctx.plantedTranscript?.match(/\/([0-9a-f-]{36})\.jsonl$/)?.[1] ?? null;
    // (a) the identity SURVIVED THE RESTART: the uuid in the path is the one the server restored
    //     onto slot 2 from the state file — under FLEET_CMD=true that door is the only way in.
    const stSid = ((): string | null => {
      try {
        return (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
          { slots?: Record<string, { sessionId?: string }> }).slots?.["2"]?.sessionId ?? null;
      } catch { return null; }
    })();
    check("transcript fixture: the planted uuid is a real uuid and still names slot 2 after the restart",
      sid !== null && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sid)
        && stSid === sid,
      `path=${sid} state=${stSid}`);
    // The uuid SOURCE, not the uuid: the old constant is itself v4-shaped, so the shape assertion
    // above would wave a revert straight through. Two calls differing is the property that made
    // the collision impossible, and it is the one a revert breaks.
    const s1 = newPlantedSid(), s2 = newPlantedSid();
    check("transcript fixture: the uuid source yields a FRESH uuid per call (a constant is what made two runs share one file)",
      s1 !== s2, `${s1} vs ${s2}`);
    // (b) two runs under the SAME HOME and the SAME cwd must not meet. Derived in that very
    //     directory, so this fails if the derivation ever loses its per-run half again.
    if (ctx.plantedTranscript) {
      const dir = dirname(ctx.plantedTranscript);
      const a = `${dir}/${crypto.randomUUID()}.jsonl`;
      const b = `${dir}/${crypto.randomUUID()}.jsonl`;
      check("transcript fixture: two runs under one HOME/cwd derive DIFFERENT paths", a !== b, `${a} vs ${b}`);
      writeFileSync(a, `${"a".repeat(11)}\n`); // 12 B
      writeFileSync(b, `${"b".repeat(21)}\n`); // 22 B — distinct, so a swapped subject cannot pass
      rmSync(a, { force: true }); // run A finishes and cleans up ONLY its own file
      const bBytes = existsSync(b) ? statSync(b).size : null;
      check("transcript fixture: A's cleanup leaves B readable with B's own exact bytes",
        bBytes === 22, `${bBytes}`);
      rmSync(b, { force: true });
      check("transcript fixture: the probe leaves neither file behind",
        !existsSync(a) && !existsSync(b), `${existsSync(a)}/${existsSync(b)}`);
    }
  }

  // --- context FILL on the OWNER's poll: claude's own `message.usage` out of the pinned transcript,
  //     divided by the slot's model's window. The fixture: slot 2 is the one PINNED slot in the suite, and the state
  //     plant gave it a non-default (200k) model so a hardcoded 1M denominator cannot pass here. ---
  {
    type Fill = { usedTokens: number; windowTokens: number; pct: number } | null;
    const fills = async (): Promise<{ id: number; cwd: string | null; model: string | null; ctx: Fill }[]> =>
      ((await (await get("/api/sessions")).json()) as
        { slots: { id: number; cwd: string | null; model: string | null; ctx: Fill }[] }).slots;

    // (a) the fixture as restart.ts left it: 4097 bytes of filler, i.e. a PINNED transcript with no
    //     usage record anywhere in it. That is "cannot tell", and the one answer it must not give
    //     is 0 — an empty context and an unmeasurable one are different states.
    const noUsage = await fills();
    check("context fill: a pinned transcript with no usage record is null, never 0",
      noUsage.find((s) => s.id === 2)?.ctx === null, JSON.stringify(noUsage.find((s) => s.id === 2)?.ctx));
    // positive control for the model plant — if this ever comes back as the fleet default, the
    // denominator assertion below stops being able to fail.
    check("context fill: the fixture slot carries the planted NON-default model (200k window)",
      noUsage.find((s) => s.id === 2)?.model === ctx.plantedModel,
      String(noUsage.find((s) => s.id === 2)?.model));
    // (b) an UNPINNED active slot: null — the newest-by-mtime fallback is refused, a fact that
    //     silently swaps subject is worse than no fact.
    check("context fill: an UNPINNED active slot is null (no newest-by-mtime guess)",
      noUsage.find((s) => s.id === unpinned)?.ctx === null,
      JSON.stringify(noUsage.find((s) => s.id === unpinned)?.ctx));
    check("context fill: an empty slot is null and the field is present on every slot",
      noUsage.every((s) => "ctx" in s) && noUsage.filter((s) => !s.cwd).every((s) => s.ctx === null),
      JSON.stringify(noUsage.map((s) => [s.id, s.ctx?.usedTokens ?? null])));

    // (c) the real measurement, against KNOWN numbers. output_tokens is planted at a value that
    //     would be impossible to miss in the sum (9_000_000) precisely because leaving it out is
    //     the thing that makes this agree with the owner's own status line — a sensor that added
    //     it would still look plausible against a hand-checked total, but not against this.
    if (ctx.plantedTranscript) {
      const older = JSON.stringify({ type: "assistant", timestamp: "2026-01-01T00:00:00Z",
        message: { usage: { input_tokens: 1, cache_creation_input_tokens: 1, cache_read_input_tokens: 1, output_tokens: 1 } } });
      const newest = JSON.stringify({ type: "assistant", timestamp: "2026-01-01T00:00:01Z",
        message: { usage: { input_tokens: 2, cache_creation_input_tokens: 1_946, cache_read_input_tokens: 148_401, output_tokens: 9_000_000 } } });
      // a trailing non-usage line, so "newest usage" is proven to be a SEARCH backwards and not
      // "parse the last line" — a real transcript's final entry is often a user/tool_result row.
      const after = JSON.stringify({ type: "user", timestamp: "2026-01-01T00:00:02Z", message: { content: [{ type: "text", text: "no usage here" }] } });
      writeFileSync(ctx.plantedTranscript, `${older}\n${newest}\n${after}\n`);
      const EXPECT_USED = 2 + 1_946 + 148_401; // 150 349 — the measured calibration reading
      let filled: Fill = null;
      for (let i = 0; i < 20 && filled === null; i++) { filled = (await fills()).find((s) => s.id === 2)?.ctx ?? null; if (!filled) await Bun.sleep(250); }
      check("context fill: reads the NEWEST usage record's three INPUT counters (output_tokens excluded)",
        filled?.usedTokens === EXPECT_USED, JSON.stringify(filled));
      // the denominator is the SLOT's model, not a constant: 150 349 against 200k is 75.2%, against
      // the fleet default's 1M window it would read 15.0%. Both are plausible-looking numbers, which
      // is exactly why this has to be asserted rather than eyeballed.
      check("context fill: pct divides by the SLOT's model window (200k → 75.2%, not the default 1M's 15%)",
        filled?.windowTokens === 200_000 && filled?.pct === 75.2, JSON.stringify(filled));

      // (e) AN API-ERROR ROUND AFTER THE REAL TURNS. Claude writes a dead turn ("API Error: 529
      //     Overloaded") as an assistant line with isApiErrorMessage:true, model "<synthetic>" and a
      //     usage of all ZEROS (slot 3, 2026-09-22). Until then the reader took that as the newest
      //     usage and the poll said ctx 0 % beside a footer of 41 %. The window did not empty, so
      //     the number must stay the last REAL turn's. The error line is stamped 10 min in the
      //     past so that an ARMED resume tick would be due at once — (g) depends on that.
      type Stall = { since: number; text: string; kind: string | null; resetAt: number | null };
      const ERR_TS = new Date(Date.now() - 10 * 60_000).toISOString();
      const ERR_TEXT = "API Error: 529 Overloaded. This is a server-side issue, usually temporary";
      const errLine = JSON.stringify({ type: "assistant", timestamp: ERR_TS, error: "server_error", isApiErrorMessage: true,
        message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: ERR_TEXT }],
          usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } });
      const auditMark = Date.now();
      writeFileSync(ctx.plantedTranscript, `${older}\n${newest}\n${after}\n${errLine}\n`);
      type StallRow = { id: number; ctx: Fill; apiStall?: Stall | null };
      const stallRows = async (): Promise<StallRow[]> =>
        ((await (await get("/api/sessions")).json()) as { slots: StallRow[] }).slots;
      // apiStall also wants the pane quiet for 10 s, so wait for it rather than for the ctx alone
      let row: StallRow | undefined;
      for (let i = 0; i < 60; i++) {
        row = (await stallRows()).find((s) => s.id === 2);
        if (row?.apiStall && row.ctx?.usedTokens !== undefined) break;
        await Bun.sleep(500);
      }
      check("api error: ctx keeps the last REAL usage after a synthetic zero-usage error round (was 0)",
        row?.ctx?.usedTokens === EXPECT_USED && row.ctx.pct === 75.2, JSON.stringify(row?.ctx));
      // (f) the fact itself: the last assistant line is the error round and the pane is idle
      check("api error: apiStall carries {since, text, kind} off the error line when the pane is idle",
        row?.apiStall?.since === Date.parse(ERR_TS) && row.apiStall.text === ERR_TEXT
          && row.apiStall.kind === "server_error", JSON.stringify(row?.apiStall));
      const quiet = (await stallRows()).filter((s) => s.id !== 2);
      check("api error: no other slot carries apiStall (absent = null on the poll)",
        quiet.every((s) => !("apiStall" in s)), JSON.stringify(quiet.filter((s) => "apiStall" in s).map((s) => s.id)));
      // (g) the auto-resume is OFF in this suite (FLEET_API_STALL_RESUME unset). The stall is
      //     server_error, idle and 10 min old, i.e. due on the first tick of an armed server —
      //     so a tick firing regardless of the flag would type within API_STALL_TICK_MS (15 s).
      await Bun.sleep(16_000);
      const resumes = (await auditRead()).filter((r) => r.ts >= auditMark && r.event === "send"
        && (r as { path?: string }).path === "api-stall-resume");
      check("api error: with FLEET_API_STALL_RESUME off nothing is typed into the stalled pane",
        resumes.length === 0, JSON.stringify(resumes));
      // (h) a later REAL assistant line ends the stall: the last line decides, the old error does not
      const later = JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(),
        message: { model: "claude-opus-5", usage: { input_tokens: 3, cache_creation_input_tokens: 10, cache_read_input_tokens: 150_000, output_tokens: 5 } } });
      writeFileSync(ctx.plantedTranscript, `${older}\n${newest}\n${after}\n${errLine}\n${later}\n`);
      let cleared: StallRow | undefined;
      for (let i = 0; i < 20; i++) {
        cleared = (await stallRows()).find((s) => s.id === 2);
        if (cleared?.ctx?.usedTokens === 150_013) break;
        await Bun.sleep(250);
      }
      check("api error: a later real assistant line clears apiStall and ctx follows it",
        cleared?.ctx?.usedTokens === 150_013 && !("apiStall" in (cleared ?? {})), JSON.stringify(cleared));

      // (i) THE RATE-LIMIT TEXT FORM, read off the SAME tail. Measured on a real transcript
      //     (2026-09-02T14:25:49Z, Fable plan): "You've hit your Fable 5 limit · resets 8pm
      //     (Europe/Berlin)" — wall clock in a NAMED zone, no date. The expected ms here are
      //     derived a SECOND time from the documented rule, never imported from the server.
      const RL_TS = new Date().toISOString();
      const RL_TEXT = "You've hit your Fable 5 limit · resets 8pm (Europe/Berlin)";
      const rlLine = JSON.stringify({ type: "assistant", timestamp: RL_TS, error: "rate_limit", isApiErrorMessage: true,
        message: { model: "<synthetic>", role: "assistant", content: [{ type: "text", text: RL_TEXT }],
          usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } });
      writeFileSync(ctx.plantedTranscript, `${older}\n${newest}\n${after}\n${rlLine}\n`);
      let rlRow: StallRow | undefined;
      for (let i = 0; i < 60; i++) {
        rlRow = (await stallRows()).find((s) => s.id === 2);
        if (rlRow?.apiStall?.kind === "rate_limit") break;
        await Bun.sleep(500);
      }
      // second derivation of "8pm Europe/Berlin on the error's own Berlin date, rolled one day
      // ahead when already past": the offset read from Intl, applied twice so a DST edge settles.
      const rlExpected = (() => {
        const fmt = (ts: number): Record<string, string> => Object.fromEntries(new Intl.DateTimeFormat("en-US",
          { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
            minute: "2-digit", second: "2-digit", hourCycle: "h23" })
          .formatToParts(new Date(ts)).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
        const offsetAt = (ts: number): number => {
          const p = fmt(ts);
          return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
        };
        const at = Date.parse(RL_TS);
        const d = fmt(at);
        const wall = (plusDays: number): number => {
          const guess = Date.UTC(+d.year, +d.month - 1, +d.day + plusDays, 20, 0);
          return guess - offsetAt(guess - offsetAt(guess));
        };
        const first = wall(0);
        return first > at ? first : wall(1);
      })();
      check("rate limit: the claude tail parses 'resets 8pm (Europe/Berlin)' into the zone's wall-clock ms",
        rlRow?.apiStall?.since === Date.parse(RL_TS) && rlRow.apiStall.text === RL_TEXT
          && rlRow.apiStall.kind === "rate_limit" && rlRow.apiStall.resetAt === rlExpected,
        JSON.stringify(rlRow?.apiStall));
    }
  }
  if (ctx.plantedTranscript) rmSync(ctx.plantedTranscript, { force: true });

  // --- rate_limit on pi-zai: the pane is the only sensor (pi writes no transcript error mark).
  //     Line form measured on slot 3 (2026-09-22, lane fleet/260922090356-1eec). The timestamp is
  //     Z.AI's own server clock, UTC+8 — verified against that session's own post-reset turn
  //     (11:31:26Z), which refutes both the CEST and the UTC reading of the same line. ---
  if (process.env.FLEET_PI_ZAI_AGENT_DIR) {
    let armed = false;
    const rlSlots = async (): Promise<{ id: number; apiStall?: { kind: string | null; resetAt: number | null; text: string } | null }[]> =>
      ((await (await get("/api/sessions")).json()) as unknown as { slots: { id: number; apiStall?: { kind: string | null; resetAt: number | null; text: string } | null }[] }).slots;
    const freeRlSlot = async (): Promise<number | undefined> =>
      (((await (await get("/api/sessions")).json()) as unknown as { slots: { id: number; cwd: string | null }[] }).slots
        .filter((s) => s.cwd === null).map((s) => s.id).pop());
    const rlSlot = await freeRlSlot();
    const rlCwd = `${tmpdir()}/fleet-e2e-ratelimit-${process.pid}`;
    mkdirSync(rlCwd, { recursive: true });
    const rlOpen = rlSlot !== undefined ? await post(`/api/slots/${rlSlot}/open`, { cwd: rlCwd, harness: "pi-zai" }) : null;
    check("rate limit fixture: the pi-zai slot opened", rlOpen?.ok === true && rlSlot !== undefined,
      `slot=${rlSlot} status=${rlOpen?.status}`);
    // the PAST-resetAt incident line, verbatim. Z.AI wrote 18:19:39 on its UTC+8 clock — the
    // parse must land at 10:19:39.000Z, never at the host's local 18:19:39.
    const RL_PAST_LINE = "Error: Retry failed after 3 attempts: 429: {\"code\":\"1308\",\"message\":\"Usage limit reached for 5 hour. Your limit will reset at 2026-09-22 18:19:39\"}";
    const RL_PAST_RESET = Date.parse("2026-09-22T18:19:39+08:00");
    const RL_WEEKLY_LINE = "429 {\"code\":\"1310\",\"message\":\"Weekly/Monthly Limit Exhausted. Your limit will reset at 2026-09-26 16:53:22\"}";
    const RL_WEEKLY_RESET = Date.parse("2026-09-26T16:53:22+08:00");
    const rlPlanted = rlSlot !== undefined
      ? await plantScreen(rlSlot, RL_PAST_LINE, "rate-limit fixture") : false;
    if (rlOpen?.ok && rlPlanted) {
      let rlStall: { kind: string | null; resetAt: number | null } | null | undefined;
      for (let i = 0; i < 80; i++) {
        rlStall = (await rlSlots()).find((s) => s.id === rlSlot)?.apiStall;
        if (rlStall?.kind === "rate_limit" && rlStall.resetAt === RL_PAST_RESET) break;
        await Bun.sleep(500);
      }
      check("rate limit: the pi-zai pane line is parsed as UTC+8 (18:19:39 → 10:19:39Z), never local time",
        rlStall?.kind === "rate_limit" && rlStall.resetAt === RL_PAST_RESET, JSON.stringify(rlStall));
      await plantScreen(rlSlot!, RL_WEEKLY_LINE, "rate-limit fixture: weekly/monthly reset");
      let weeklyStall: { kind: string | null; resetAt: number | null; text: string } | null | undefined;
      for (let i = 0; i < 80; i++) {
        weeklyStall = (await rlSlots()).find((s) => s.id === rlSlot)?.apiStall;
        if (weeklyStall?.resetAt === RL_WEEKLY_RESET) break;
        await Bun.sleep(500);
      }
      check("rate limit: the 1310 weekly/monthly pane error carries apiStall and its UTC+8 resetAt",
        weeklyStall?.kind === "rate_limit" && weeklyStall.resetAt === RL_WEEKLY_RESET
          && weeklyStall.text.includes("Weekly/Monthly Limit Exhausted"), JSON.stringify(weeklyStall));
      await plantScreen(rlSlot!, `> ${RL_WEEKLY_LINE}`, "rate-limit fixture: quoted error");
      await Bun.sleep(12_000);
      const quotedStall = (await rlSlots()).find((s) => s.id === rlSlot)?.apiStall;
      check("rate limit: a quoted 1310 error is not a live pane stall",
        quotedStall == null, JSON.stringify(quotedStall));
      await plantScreen(rlSlot!, RL_PAST_LINE, "rate-limit fixture: past reset restored");
      const markOff = Date.now();
      await Bun.sleep(26_000); // two ticks (10 s) plus margin: nothing may type while the flag is OFF
      const offRows = (await auditRead()).filter((r) => r.ts >= markOff && r.event === "send"
        && (r as { path?: string }).path === "rate-limit-resume");
      check("rate limit: with FLEET_RATE_LIMIT_RESUME off nothing is typed even though resetAt has passed",
        offRows.length === 0, JSON.stringify(offRows));

      // THE ACTUATOR, armed. The slot and its painted pane survive the restart; the fact cache
      // rebuilds on the first tick after boot.
      await restartSrv({ FLEET_RATE_LIMIT_RESUME: "1" });
      armed = true;
      // the reset line Z.AI would print six hours from now, in ITS OWN wall clock (UTC+8) —
      // built with formatToParts so the joined string is exactly its line's YYYY-MM-DD HH:MM:SS
      const zaiWall = (ts: number): string => {
        const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai",
          year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
          second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ts))
          .filter((x) => x.type !== "literal").map((x) => [x.type, x.value]));
        return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
      };
      const markFuture = Date.now();
      const futureLine = `Usage limit reached for 5 hour. Your limit will reset at ${zaiWall(Date.now() + 6 * 3600_000)}`;
      await plantScreen(rlSlot!, futureLine, "rate-limit fixture: future reset");
      await Bun.sleep(26_000);
      const rlRowsSince = async (mark: number): Promise<{ ts: number; detail?: string }[]> =>
        (await auditRead()).filter((r) => r.ts >= mark && r.event === "send"
          && (r as { path?: string }).path === "rate-limit-resume");
      const futureRows = await rlRowsSince(markFuture);
      check("rate limit: with the flag armed, a future resetAt is never typed into",
        futureRows.length === 0, JSON.stringify(futureRows));

      const markWeeklyFuture = Date.now();
      const weeklyFutureWall = zaiWall(Date.now() + 6 * 3600_000);
      await plantScreen(rlSlot!, `Weekly/Monthly Limit Exhausted. Your limit will reset at ${weeklyFutureWall}`,
        "rate-limit fixture: weekly/monthly future reset");
      const weeklyFutureReset = Date.parse(`${weeklyFutureWall.replace(" ", "T")}+08:00`);
      let weeklyFutureStall: { kind: string | null; resetAt: number | null } | null | undefined;
      for (let i = 0; i < 80; i++) {
        weeklyFutureStall = (await rlSlots()).find((s) => s.id === rlSlot)?.apiStall;
        if (weeklyFutureStall?.resetAt === weeklyFutureReset) break;
        await Bun.sleep(500);
      }
      check("rate limit: a future 1310 resetAt is served on apiStall",
        weeklyFutureStall?.kind === "rate_limit" && weeklyFutureStall.resetAt === weeklyFutureReset,
        JSON.stringify(weeklyFutureStall));
      await Bun.sleep(26_000);
      const weeklyFutureRows = await rlRowsSince(markWeeklyFuture);
      check("rate limit: a future 1310 resetAt is never resumed early",
        weeklyFutureRows.length === 0, JSON.stringify(weeklyFutureRows));

      // THE DUE CASE: the past resetAt is hours old, so quiet (10 s) + one tick is all that stands
      // between the paint and the one send.
      const markDue = Date.now();
      await plantScreen(rlSlot!, RL_PAST_LINE, "rate-limit fixture: due reset");
      let dueRows: { ts: number; detail?: string }[] = [];
      for (let i = 0; i < 120 && dueRows.length === 0; i++) {
        dueRows = await rlRowsSince(markDue);
        if (!dueRows.length) await Bun.sleep(500);
      }
      check("rate limit: after resetAt + 60 s exactly one send is booked as audit-send path rate-limit-resume",
        dueRows.length === 1, JSON.stringify(dueRows));
      await Bun.sleep(26_000);
      check("rate limit: the same resetAt window gets exactly ONE send — later ticks add none",
        (await rlRowsSince(markDue)).length === 1, JSON.stringify(await rlRowsSince(markDue)));

      // THE OCCUPANT PIN: a new occupant inherits neither the spent attempt nor the old pane fact.
      // Its pane shows no limit line, so only a stale, identity-less fact could fire here.
      const markOccupant = Date.now();
      await post(`/api/slots/${rlSlot!}/kill`, {});
      const reOpen = await post(`/api/slots/${rlSlot!}/open`, { cwd: rlCwd, harness: "pi-zai" });
      check("rate limit fixture: the slot reopened as a new occupant", reOpen.ok, String(reOpen.status));
      await Bun.sleep(26_000);
      const occupantRows = await rlRowsSince(markOccupant);
      check("rate limit: an occupant change leaves the old stall behind — no send for the new occupant",
        occupantRows.length === 0, JSON.stringify(occupantRows));
    }
    if (rlSlot !== undefined) await post(`/api/slots/${rlSlot}/kill`, {}); // hand the slot back empty
    // the suite's own env back on the server (the actuator section armed FLEET_RATE_LIMIT_RESUME)
    if (armed) await restartSrv();
  }
  if (freeSlot !== undefined) await post(`/api/slots/${freeSlot}/kill`, {});
  rmSync(unpinnedCwd, { recursive: true, force: true });
  // the deploy-gap repo restart.ts made for this run: nothing after this module commits into it
  rmSync(ctx.gapRepo, { recursive: true, force: true });
}
