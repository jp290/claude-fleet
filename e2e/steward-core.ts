// The steward principal, first half: its scoped token, the reduced fleet-wide reads, the
// deploy-gap / transcript-size / bundle-staleness facts, transcript redaction, the owner-only
// 403s, typed+capped sends across an audit rotation, the journal and the P3 digest.
import { DONE_LOOKING_PROSE, STALLED_PROSE } from "../lane-signals";
import { WORKER_CONTRACTS } from "../src/protocol";
import { roleDefaultsFor } from "../model-register";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { CONTINUITY_REGIME_START, CONTINUITY_SOURCES, CONTINUITY_WINDOW_MS, type ContinuitySummary } from "../continuity";
import { BASE, REPO, ROOT, check, get, paneEnv, plantScreen, plogRead, post, readText, restartSrv, stopSrv, tmuxOut } from "./harness";
import type { Ctx, StewardCtx } from "./ctx";
import { settleForMerge, waitMerge } from "./lane-helpers";
import { newPlantedSid } from "./restart";
import { readLedger } from "../server/persist";

export type DigJ = {
  now?: number; prior?: { kind?: string } | null; slots?: { id: number }[];
  digest?: { conditions?: Record<string, string>; changed?: string[]; attention?: string[] } | null;
  digestAt?: number | null; digestAge?: number | null; digestStatus?: string; waitMs?: number; error?: string;
  gate?: { lock: { pid: number | null; alive: boolean | null; heldMs: number; state: string } | null;
    reports: { slot: number; label: string | null; phase: string; suite: string; exitCode: number | null; at: number }[] } | null;
};

export async function run(ctx: Ctx): Promise<StewardCtx> {
  const gapGit = (...a: string[]) => Bun.spawnSync(["git", "-C", ctx.gapRepo, ...a]);
  const auditRead = async (): Promise<{ ts: number; event: string; slot?: number; detail?: string }[]> =>
    (await Bun.file(ctx.auditPath).text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const stewTokRes = await get("/api/steward/token");
  const stewTokJ = (await stewTokRes.json()) as { token?: string };
  check("owner can read the steward token", stewTokRes.ok && !!stewTokJ.token, JSON.stringify(stewTokJ));
  const STEW = stewTokJ.token ?? "";
  const stewH = { "content-type": "application/json", authorization: `Bearer ${STEW}` };
  const stewGet = (path: string) => fetch(BASE + path, { headers: stewH });
  const stewPost = (path: string, body: unknown) =>
    fetch(BASE + path, { method: "POST", headers: stewH, body: JSON.stringify(body) });

  const lnStew = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
  await post(`/api/slots/${lnStew.slot}/rename`, { label: "⚙ steward" });

  // --- reads: fleet-wide, but reduced (no share secrets, no thinking/tool-result payloads) ---
  const stewSessRes = await stewGet("/api/steward/sessions");
  const stewSessJ = (await stewSessRes.json()) as { slots: { id: number; cwd: string | null; label: string | null }[] };
  check("steward token reads /api/steward/sessions", stewSessRes.ok && Array.isArray(stewSessJ.slots), JSON.stringify(stewSessJ).slice(0, 200));
  check("steward sessions payload carries no share secret field",
    !JSON.stringify(stewSessJ).includes("password"));

  // --- deploy-gap fact (P-4): landing is NOT deploying. The server stamped ctx.gapRepo's HEAD at
  //     its own boot; every read compares it against that repo's CURRENT head, so a commit that
  //     lands after boot is visible as a gap without anyone having to remember to look. ---
  type Gap = { bootHead: string | null; head: string | null; behindCount: number | null; codeBehind: boolean | null };
  const readGap = async (path: string) => ((await (await stewGet(path)).json()) as { deployGap?: Gap }).deployGap;
  const gap0 = await readGap("/api/steward/sessions");
  check("deploy-gap: a just-booted server is level with its repo (behind 0, no code behind)",
    !!gap0 && /^[0-9a-f]{40}$/.test(gap0.bootHead ?? "") && gap0.head === gap0.bootHead
      && gap0.behindCount === 0 && gap0.codeBehind === false, JSON.stringify(gap0));
  writeFileSync(`${ctx.gapRepo}/HANDOFF.md`, "docs-only change\n");
  gapGit("add", "-A");
  gapGit("commit", "-qm", "docs: handoff");
  const gap1 = await readGap("/api/steward/sessions");
  check("deploy-gap: a docs-only commit after boot counts as behind but NOT code-behind",
    gap1?.behindCount === 1 && gap1.codeBehind === false && gap1.head !== gap1.bootHead,
    JSON.stringify(gap1));
  // CLIENT-only code is not the SERVER being behind: src/client.ts and public/ reach a browser
  // through `bun run build`, which is what bundleStale below reports. This case has to sit BETWEEN
  // the docs commit and the server one, because codeBehind is the net diff bootHead..HEAD — once
  // server.ts is in that diff every later read is true and would pass for the wrong reason.
  mkdirSync(`${ctx.gapRepo}/src`, { recursive: true });
  mkdirSync(`${ctx.gapRepo}/public`, { recursive: true });
  // src/client.ts is a bundle entry by package.json (planted with the repo in restart.ts), and it
  // is the only route by which src/backoff.ts becomes client code two commits down — the same shape
  // the real repo has at src/client.ts:7. Assembled, not spelled: e2e-stage.sh would resolve a
  // literal relative specifier in THIS file against e2e/ and refuse to boot the instance.
  const gapImport = (spec: string): string => `import ${JSON.stringify(spec)};`;
  writeFileSync(`${ctx.gapRepo}/src/client.ts`,
    `${gapImport("./backoff")}\n// the bundle's source changed\n`);
  writeFileSync(`${ctx.gapRepo}/public/index.html`, "<!-- and the page it is served from -->\n");
  gapGit("add", "-A");
  gapGit("commit", "-qm", "feat(client): touch the bundle sources only");
  const gapC = await readGap("/api/steward/sessions");
  check("deploy-gap: a CLIENT-only commit counts as behind but NOT code-behind (bundleStale's job)",
    gapC?.behindCount === 2 && gapC.codeBehind === false && gapC.head !== gapC.bootHead,
    JSON.stringify(gapC));
  // The two the hand-kept allowlist was MISSING until 2026-09-01, in their own commit so the claim
  // is about them and not carried by client.ts: src/helper.ts is a bundle entry (package.json builds
  // public/helper.js from it) and src/backoff.ts rides into app.js through src/client.ts. server.ts
  // imports neither — its only src/ import is the protocol — so a land of either read codeBehind:true
  // and asked for a restart that would have changed nothing. Since 2026-09-07 neither is WRITTEN
  // DOWN anywhere: the graph places both, which is why the fixture had to grow one.
  writeFileSync(`${ctx.gapRepo}/src/helper.ts`, "// the portal bundle's own entry\n");
  writeFileSync(`${ctx.gapRepo}/src/backoff.ts`, "// bundled into app.js through src/client.ts\n");
  gapGit("add", "-A");
  gapGit("commit", "-qm", "feat(client): the other two bundle sources");
  const gapH = await readGap("/api/steward/sessions");
  check("deploy-gap: src/helper.ts and src/backoff.ts are CLIENT sources too, not a server restart",
    gapH?.behindCount === 3 && gapH.codeBehind === false && gapH.head !== gapH.bootHead,
    JSON.stringify(gapH));
  // …and the counter-proof: the one src/ file the fixture's server.ts imports IS a deploy. Without
  // this row the section only proves that everything can be classified away.
  writeFileSync(`${ctx.gapRepo}/src/protocol.ts`, "// shared with the server\n");
  gapGit("add", "-A");
  gapGit("commit", "-qm", "feat: a src file the server imports");
  const gapP = await readGap("/api/steward/sessions");
  check("deploy-gap: a src/ file the fixture's server.ts imports still flags code-behind",
    gapP?.behindCount === 4 && gapP.codeBehind === true, JSON.stringify(gapP));
  writeFileSync(`${ctx.gapRepo}/server.ts`, "// changed after the server booted\n");
  gapGit("add", "-A");
  gapGit("commit", "-qm", "feat: touch server.ts");
  const gap2 = await readGap("/api/steward/sessions");
  check("deploy-gap: a commit touching code flips codeBehind (bootHead stays pinned to boot)",
    gap2?.behindCount === 5 && gap2.codeBehind === true && gap2.bootHead === gap0?.bootHead,
    JSON.stringify(gap2));
  // Hand ctx.gapRepo back BARE. The bundle-staleness section below is this fact's twin, owns the
  // same repo, and its first check asserts the cannot-tell state — "starts with neither a public/
  // nor a src/". Planting those two directories up here to exercise the client allowlist broke
  // four of its checks before this cleanup existed.
  rmSync(`${ctx.gapRepo}/src`, { recursive: true, force: true });
  rmSync(`${ctx.gapRepo}/public`, { recursive: true, force: true });
  gapGit("add", "-A");
  gapGit("commit", "-qm", "chore: hand the gap repo back bare");
  // this is the last commit this repo takes, so it is the head every later read must agree with
  const gapBare = await readGap("/api/steward/sessions");
  check("deploy-gap: removing the planted client files is still not code-behind on its own account",
    gapBare?.behindCount === 6 && gapBare.codeBehind === true, JSON.stringify(gapBare));
  // --- context-size proxy (docs/steward-pulse-v2.md phase B): how full is a session? The
  //     deterministic stand-in is its transcript JSONL's size. Slot 2 carries the uuid planted
  //     through the state file at the restart above plus a transcript of a known size; the fresh
  //     steward lane is UNPINNED (FLEET_CMD=true pins nothing) and must therefore read null —
  //     the newest-by-mtime fallback is deliberately NOT used here, a flapping subject would be
  //     worse than no fact. ---
  type TFact = { bytes: number; mtime: number } | null;
  const tfSlots = ((await (await stewGet("/api/steward/sessions")).json()) as
    { slots: { id: number; cwd: string | null; transcriptFact: TFact }[] }).slots;
  const tfPinned = tfSlots.find((s) => s.id === 2)?.transcriptFact;
  check("transcript fact: a pinned slot reports its transcript's exact bytes + a plausible mtime",
    tfPinned?.bytes === ctx.plantedTranscriptBytes && typeof tfPinned?.mtime === "number"
      && Math.abs(Date.now() - tfPinned.mtime) < 10 * 60_000, JSON.stringify(tfPinned));
  const tfUnpinned = tfSlots.find((s) => s.id === lnStew.slot)?.transcriptFact;
  check("transcript fact: an UNPINNED active slot is null (no mtime-fallback guess), never a 0",
    tfUnpinned === null, JSON.stringify(tfUnpinned));
  check("transcript fact: an empty slot is null and the field is present on every slot",
    tfSlots.every((s) => "transcriptFact" in s) && tfSlots.filter((s) => !s.cwd).every((s) => s.transcriptFact === null),
    JSON.stringify(tfSlots.map((s) => [s.id, s.transcriptFact?.bytes ?? null])));

  // --- the fixture's IDENTITY, asserted as itself rather than through the fact above. The uuid in
  //     restart.ts was a CONSTANT until 2026-09-09, and the path it names is built from slot 2's
  //     cwd — which on a helper IS $HOME. Two suite runs on one host therefore shared ONE file, and
  //     whichever reached the rmSync below first deleted the other's fixture; the loser read
  //     transcriptFact = null and failed the check above with a detail that could only say "null".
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

  // --- context FILL: the same question one field further, on the OWNER's poll. The proxy above is
  //     bytes and says so („[Zitat entfernt]“); this reads claude's own
  //     `message.usage` out of the pinned transcript and divides by the slot's model's window.
  //     Shares this section's fixture: slot 2 is the one PINNED slot in the suite, and the state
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
    // (b) an UNPINNED active slot: null for the same reason transcriptFact refuses the fallback —
    //     a fact that silently swaps subject is worse than no fact.
    check("context fill: an UNPINNED active slot is null (no newest-by-mtime guess)",
      noUsage.find((s) => s.id === lnStew.slot)?.ctx === null,
      JSON.stringify(noUsage.find((s) => s.id === lnStew.slot)?.ctx));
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
      // (d) …and the STEWARD sees the same number. Until 2026-09-17 /api/steward/sessions carried
      //     transcriptFact and no `ctx` at all, so the one principal whose whole job is watching
      //     sessions could see how big a transcript was and never how full a context is (notiz
      //     76862eb3). Asserted as EQUALITY against the owner poll, not as „[Zitat entfernt]“:
      //     a second derivation on this route is exactly the drift this repo has paid for elsewhere.
      const stewFills = ((await (await stewGet("/api/steward/sessions")).json()) as
        { slots: { id: number; cwd: string | null; ctx: Fill }[] }).slots;
      const stewFilled = stewFills.find((x) => x.id === 2)?.ctx;
      check("context fill: the steward view serves the SAME ctx as the owner poll, field for field",
        JSON.stringify(stewFilled) === JSON.stringify(filled) && stewFilled?.pct === 75.2,
        `steward=${JSON.stringify(stewFilled)} poll=${JSON.stringify(filled)}`);
      check("context fill: the steward view carries ctx on EVERY slot and answers null for an empty one",
        stewFills.every((x) => "ctx" in x) && stewFills.filter((x) => !x.cwd).every((x) => x.ctx === null),
        JSON.stringify(stewFills.map((x) => [x.id, x.ctx?.pct ?? null])));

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
      const stewStall = ((await (await stewGet("/api/steward/sessions")).json()) as { slots: StallRow[] })
        .slots.find((x) => x.id === 2)?.apiStall;
      check("api error: the steward view serves the SAME apiStall as the owner poll",
        JSON.stringify(stewStall) === JSON.stringify(row?.apiStall), `steward=${JSON.stringify(stewStall)}`);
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
      const stewCleared = ((await (await stewGet("/api/steward/sessions")).json()) as { slots: StallRow[] })
        .slots.find((x) => x.id === 2);
      check("api error: the steward view answers apiStall null (present, not omitted) once cleared",
        stewCleared?.apiStall === null, JSON.stringify(stewCleared?.apiStall));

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
  if (ctx.plantedTranscript) (await import("node:fs")).rmSync(ctx.plantedTranscript, { force: true });

  // --- bundle-staleness fact: deployGap's twin. public/*.js are gitignored BUILD artifacts, so
  //     landed client code stays invisible in the UI until `bun run build` runs (it cost an hour
  //     on 2026-07-25). Exercised against ctx.gapRepo (FLEET_REPO_DIR), which starts with neither a
  //     public/ nor a src/ — i.e. in the cannot-tell state. ---
  type Bundle = { appJsMtime: number | null; shareJsMtime: number | null; helperJsMtime: number | null;
    hubJsMtime: number | null; k15JsMtime: number | null; srcNewestMtime: number | null; stale: boolean | null };
  const readBundle = async (path: string) =>
    ((await (await stewGet(path)).json()) as { bundleStale?: Bundle }).bundleStale;
  const bSet = (rel: string, secs: number) => utimesSync(`${ctx.gapRepo}/${rel}`, secs, secs);
  const T = Math.floor(Date.now() / 1000);
  const bs0 = await readBundle("/api/steward/sessions");
  check("bundle-staleness: no bundle and no src/ reads as cannot-tell (all null, never 'fresh')",
    bs0?.appJsMtime === null && bs0.shareJsMtime === null && bs0.srcNewestMtime === null
      && bs0.stale === null, JSON.stringify(bs0));
  mkdirSync(`${ctx.gapRepo}/public`, { recursive: true });
  mkdirSync(`${ctx.gapRepo}/src`, { recursive: true });
  writeFileSync(`${ctx.gapRepo}/src/client.ts`, "// source\n");
  writeFileSync(`${ctx.gapRepo}/public/app.js`, "// bundle\n");
  writeFileSync(`${ctx.gapRepo}/public/share.js`, "// bundle\n");
  writeFileSync(`${ctx.gapRepo}/public/helper.js`, "// bundle\n");
  writeFileSync(`${ctx.gapRepo}/public/hub.js`, "// bundle\n");
  writeFileSync(`${ctx.gapRepo}/public/k15.js`, "// bundle\n");
  writeFileSync(`${ctx.gapRepo}/public/seite.js`, "// bundle\n");
  bSet("src/client.ts", T - 100);
  bSet("public/app.js", T - 50);
  bSet("public/share.js", T - 50);
  bSet("public/helper.js", T - 50);
  bSet("public/hub.js", T - 50);
  bSet("public/k15.js", T - 50);
  bSet("public/seite.js", T - 50);
  const bs1 = await readBundle("/api/steward/sessions");
  check("bundle-staleness: bundles built AFTER the newest source read fresh (stale=false)",
    bs1?.stale === false && bs1.appJsMtime === (T - 50) * 1000 && bs1.shareJsMtime === (T - 50) * 1000
      && bs1.helperJsMtime === (T - 50) * 1000 && bs1.hubJsMtime === (T - 50) * 1000
      && bs1.srcNewestMtime === (T - 100) * 1000, JSON.stringify(bs1));
  // a NESTED source file flips it — the walk is recursive, so a change in src/<subdir>/ cannot
  // hide behind an untouched top level (the whole point: a false 'fresh' costs another blind hour)
  mkdirSync(`${ctx.gapRepo}/src/sub`, { recursive: true });
  writeFileSync(`${ctx.gapRepo}/src/sub/deep.ts`, "// landed after the last build\n");
  bSet("src/sub/deep.ts", T - 10);
  const bs2 = await readBundle("/api/steward/sessions");
  check("bundle-staleness: a nested src file newer than the bundles flips stale to true",
    bs2?.stale === true && bs2.srcNewestMtime === (T - 10) * 1000, JSON.stringify(bs2));
  // the unknown direction, as with deploy-gap: a MISSING bundle must go null, not report the
  // one bundle it can see and call the answer complete
  rmSync(`${ctx.gapRepo}/public/app.js`, { force: true });
  const bs3 = await readBundle("/api/steward/sessions");
  check("bundle-staleness: an absent bundle yields nulls, never a verdict from the other bundles",
    bs3?.appJsMtime === null && bs3.stale === null && bs3.shareJsMtime === (T - 50) * 1000
      && bs3.helperJsMtime === (T - 50) * 1000 && bs3.hubJsMtime === (T - 50) * 1000
      && bs3.srcNewestMtime === (T - 10) * 1000, JSON.stringify(bs3));
  writeFileSync(`${ctx.gapRepo}/public/app.js`, "// bundle\n");
  bSet("public/app.js", T - 50); // leave it STALE for the digest-mirror check below

  const stewBriefRes = await stewGet(`/api/steward/slots/${lnStew.slot}/brief`);
  check("steward token reads a lane's brief", stewBriefRes.ok, String(stewBriefRes.status));
  const stewTrRes = await stewGet(`/api/steward/slots/${lnStew.slot}/transcript`);
  check("steward token reads a lane's transcript", stewTrRes.ok, String(stewTrRes.status));

  // --- transcript REDACTION value-assertions (server.ts steward transcript route): the steward
  // is a fleet-wide reader, so its transcript view must strip claude's private thinking blocks
  // and clamp long tool_result payloads to 400 chars — a `.ok` check alone (above) passes even
  // if both guards are deleted. Plant a transcript with a KNOWN thinking block + an oversize
  // tool_result into the lane cwd's claude project dir, then read it back through the route.
  // The project dir slug matches server.ts's projDir(); the cwd is a unique throwaway worktree
  // path, so this file cannot collide with any real project and is removed right after. ---
  {
    const projDir = `${process.env.HOME}/.claude/projects/${lnStew.cwd.replace(/[^a-zA-Z0-9]/g, "-")}`;
    const THINK_MARKER = "THINKING_SECRET_MUST_BE_REDACTED_zzq";
    const VISIBLE_MARKER = "visible-assistant-answer-marker";
    // tool_result: head marker within the first 400 chars (kept), tail marker past 400 (trimmed off)
    const toolContent = `TOOLHEAD_${"x".repeat(500)}_TOOLTAIL_MARKER_MUST_BE_TRIMMED_${"z".repeat(200)}`;
    // `cwd` on each entry: the lane has no pinned session id, so the route reaches this file
    // through transcriptFile's fallback, which now requires the file to name THIS cwd as its own
    // (the project-dir slug is lossy — see e2e/history.ts's slug-collision block). A real claude
    // transcript records it; a fixture without it is a file the server is right to refuse.
    const jsonl =
      JSON.stringify({ type: "assistant", cwd: lnStew.cwd, timestamp: "2026-01-01T00:00:00Z",
        message: { content: [{ type: "thinking", thinking: THINK_MARKER }, { type: "text", text: VISIBLE_MARKER }] } }) + "\n" +
      JSON.stringify({ type: "user", cwd: lnStew.cwd, timestamp: "2026-01-01T00:00:01Z",
        message: { content: [{ type: "tool_result", content: toolContent }] } }) + "\n";
    await Bun.write(`${projDir}/planted-redaction.jsonl`, jsonl);
    try {
      const redRes = await stewGet(`/api/steward/slots/${lnStew.slot}/transcript`);
      const redJ = (await redRes.json()) as { entries: { role: string; blocks: { t: string; text: string }[] }[] };
      const raw = JSON.stringify(redJ);
      const allBlocks = redJ.entries.flatMap((e) => e.blocks);
      // positive control: the planted entries actually flowed through (else the redaction asserts are vacuous)
      check("redaction: planted transcript is served (positive control)",
        redRes.ok && allBlocks.some((b) => b.t === "text" && b.text.includes(VISIBLE_MARKER)), raw.slice(0, 200));
      // guard 1 — thinking stripped: no thinking block, and the secret text appears nowhere
      check("steward transcript strips claude's thinking blocks (no t:thinking, secret text absent)",
        !allBlocks.some((b) => b.t === "thinking") && !raw.includes(THINK_MARKER), raw.slice(0, 200));
      // guard 2 — tool_result clamped: the block is trimmed to ≤ ~420 chars; the >400 tail marker is gone
      const toolBlock = allBlocks.find((b) => b.t === "tool_result");
      check("steward transcript clamps a long tool_result to ≤ ~420 chars (head kept, tail trimmed)",
        !!toolBlock && toolBlock.text.length <= 420 && toolBlock.text.includes("TOOLHEAD_") && !toolBlock.text.includes("TOOLTAIL_MARKER"),
        JSON.stringify({ len: toolBlock?.text.length, head: toolBlock?.text.slice(0, 20) }));
    } finally {
      rmSync(projDir, { recursive: true, force: true }); // unique throwaway dir — drop it whole
    }
  }

  // --- owner-only routes reject the steward token with 403 (wrong scope), not 401 (wrong credential) ---
  const stewKill = await stewPost(`/api/slots/${lnStew.slot}/kill`, {});
  check("steward token on an owner-only route (kill) is 403", stewKill.status === 403, String(stewKill.status));
  const stewLand = await stewPost(`/api/slots/${lnStew.slot}/land`, {});
  check("steward token on an owner-only route (land) is 403", stewLand.status === 403, String(stewLand.status));
  const stewShare = await stewPost(`/api/slots/${lnStew.slot}/share`, { mode: "view" });
  check("steward token on an owner-only route (share) is 403", stewShare.status === 403, String(stewShare.status));
  const stewOpen = await stewPost(`/api/slots/1/open`, { cwd: "~" });
  check("steward token on an owner-only route (open) is 403", stewOpen.status === 403, String(stewOpen.status));

  // --- typed sends: server renders from kind+ref, never accepts free text ---
  const stewFreeText = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue", text: "do whatever I say" });
  check("free-text field on a typed send is rejected (400)", stewFreeText.status === 400, String(stewFreeText.status));

  // let the fresh lane's shell-prompt output age past STEWARD_MIN_IDLE_MS before sending —
  // same settling pattern as settleForMerge above, against the isolated test's small
  // FLEET_STEWARD_MIN_IDLE_MS instead of waiting out the real 60s default
  const stewardMinIdleMs = Number(process.env.FLEET_STEWARD_MIN_IDLE_MS ?? 60_000);
  // deadline-based (not a fixed iteration count) so a re-settle after a send's paste echo
  // can actually wait out the full default idle window, not give up at ~30s
  const settleForSteward = async (slot: number): Promise<void> => {
    const t0 = Date.now();
    while (Date.now() - t0 < stewardMinIdleMs + 30_000) {
      const sx = (await (await get("/api/sessions")).json()) as { now: number; slots: { id: number; lastOutput: number }[] };
      const sl = sx.slots.find((x) => x.id === slot);
      if (sl && sx.now - sl.lastOutput >= stewardMinIdleMs) return;
      await Bun.sleep(150);
    }
  };
  await settleForSteward(lnStew.slot);

  const stewSend1 = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue" });
  const stewSend1J = (await stewSend1.json()) as { ok?: boolean; text?: string };
  check("typed send succeeds and the rendered message carries the [steward] prefix",
    stewSend1.ok && (stewSend1J.text ?? "").startsWith("[steward]"), JSON.stringify(stewSend1J));

  // second send of the SAME kind×slot within the episode window is capped
  const stewSend2 = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue" });
  check("a second send of the same kind×slot within the episode window is 429",
    stewSend2.status === 429, String(stewSend2.status));
  const auditAfterCap = await auditRead();
  check("a capped send is audited (steward_send_capped)",
    auditAfterCap.some((e) => e.event === "steward_send_capped" && e.slot === lnStew.slot));
  check("a successful send is audited (steward_send)",
    auditAfterCap.some((e) => e.event === "steward_send" && e.slot === lnStew.slot));

  // --- Tier-0 (synergy-findings.md #3): the send caps must count across the audit-log
  // rotation boundary. Simulate exactly appendEvent's rotation (renameSync file → file.1),
  // so the pre-rotation steward_send now lives ONLY in .1 — the caps must still see it
  // there, not reset toward zero because the live file is fresh/absent. ---
  await Bun.sleep(300); // let the fire-and-forget audit chain flush before renaming
  renameSync(ctx.auditPath, `${ctx.auditPath}.1`);
  // stewSend1's paste echo reset the target pane's idle clock — wait it out again so the
  // attempt reaches the cap gates (canDeliver runs before them) instead of 409ing on busy
  await settleForSteward(lnStew.slot);
  const stewRotSend = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue" });
  const stewRotSendJ = (await stewRotSend.json()) as { error?: string; ok?: boolean };
  check("episode cap survives an audit rotation — pre-rotation send still counted from .1 (429)",
    stewRotSend.status === 429 && !stewRotSendJ.ok && (stewRotSendJ.error ?? "").includes("episode"),
    `${stewRotSend.status} ${JSON.stringify(stewRotSendJ)}`);
  // hourly "should refuse" across the same boundary: top .1 up with a cap's worth (server
  // default 10) of recent steward_send lines — exactly what .1 holds right after a real
  // mid-window rotation — then a DIFFERENT kind (immune to the episode cap) must still be
  // refused by the hourly counter. The refused attempt pasted nothing, so the pane is idle.
  const preForge = await readText(`${ctx.auditPath}.1`);
  const forged = Array.from({ length: 10 }, () =>
    JSON.stringify({ ts: Date.now(), event: "steward_send", slot: lnStew.slot, detail: "state_relay:merge_resolved" })).join("\n");
  await Bun.write(`${ctx.auditPath}.1`, `${preForge}${forged}\n`);
  const stewHourlyRot = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "lifecycle_op", ref: "handoff" });
  const stewHourlyRotJ = (await stewHourlyRot.json()) as { error?: string; ok?: boolean };
  check("hourly cap survives an audit rotation — a cap's worth of pre-rotation sends still refuses (429)",
    stewHourlyRot.status === 429 && !stewHourlyRotJ.ok && (stewHourlyRotJ.error ?? "").includes("hourly"),
    `${stewHourlyRot.status} ${JSON.stringify(stewHourlyRotJ)}`);
  await Bun.write(`${ctx.auditPath}.1`, preForge); // drop the forged lines so later real sends aren't hourly-capped

  // --- Tier-0 (synergy-findings.md #1): the master stop and quiet hours now reach the steward's
  // OWN /api/steward/send, not just the scheduled-auto surface. canDeliver runs BEFORE the send
  // caps, so a paused/quiet fleet returns 409 (its own reason) rather than the 429 episode cap
  // already held above — and the distinct error string proves WHICH gate fired (not "not idle"). ---
  await post("/api/autos/switch", { on: false });
  const stewKilled = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue" });
  const stewKilledJ = (await stewKilled.json()) as { error?: string; ok?: boolean };
  check("master stop (autosOn=false) blocks a direct steward send — no delivery (409, 'paused')",
    stewKilled.status === 409 && !stewKilledJ.ok && (stewKilledJ.error ?? "").includes("paused"),
    `${stewKilled.status} ${JSON.stringify(stewKilledJ)}`);
  await post("/api/autos/switch", { on: true });

  const stewQh = new Date().getHours();
  await post("/api/autos/quiet", { start: stewQh, end: (stewQh + 2) % 24 });
  const stewQuietBlocked = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "continue_nudge", ref: "continue" });
  const stewQuietBlockedJ = (await stewQuietBlocked.json()) as { error?: string; ok?: boolean };
  check("quiet hours now mute a direct steward send too — no delivery (409, 'quiet hours')",
    stewQuietBlocked.status === 409 && !stewQuietBlockedJ.ok && (stewQuietBlockedJ.error ?? "").includes("quiet hours"),
    `${stewQuietBlocked.status} ${JSON.stringify(stewQuietBlockedJ)}`);
  await post("/api/autos/quiet", { start: null });

  // --- scope: unknown kind, unknown ref, and slot 2 (not the steward's own slot) for autos ---
  const stewBadKind = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "not_a_kind", ref: "x" });
  check("an unknown kind is rejected (400)", stewBadKind.status === 400, String(stewBadKind.status));
  const stewBadRef = await stewPost("/api/steward/send", { slot: lnStew.slot, kind: "lifecycle_op", ref: "not_a_ref" });
  check("an unrecognized ref is rejected (400)", stewBadRef.status === 400, String(stewBadRef.status));

  const stewAutoRes = await stewPost("/api/steward/autos", { text: "steward self check-in", inSec: 3600, slot: 2 });
  const stewAutoJ = (await stewAutoRes.json()) as { ok?: boolean; auto?: { id: string; slot: number } };
  check("steward's own autos route lands on the steward's OWN slot regardless of a spoofed `slot` field",
    stewAutoRes.ok && stewAutoJ.auto?.slot === lnStew.slot, JSON.stringify(stewAutoJ));
  if (stewAutoJ.auto) await post(`/api/autos/${stewAutoJ.auto.id}/delete`, {});
  const stewPerp = await stewPost("/api/steward/autos", { text: "steward immortal", inSec: 5, everySec: 10, perpetual: true });
  check("steward cannot mint a perpetual auto (owner-only, 403)", stewPerp.status === 403, String(stewPerp.status));
  const stewSwitch = await stewPost("/api/autos/switch", { on: false });
  check("steward cannot flip the global automation kill-switch (out of scope, 403)", stewSwitch.status === 403, String(stewSwitch.status));
  const stewQuiet = await stewPost("/api/autos/quiet", { start: 0, end: 6 });
  check("steward cannot set quiet hours (owner-only, 403)", stewQuiet.status === 403, String(stewQuiet.status));

  // --- an unknown steward token is unauthorized like any other unrecognized credential ---
  const wrongStew = await fetch(BASE + "/api/steward/sessions", { headers: { authorization: "Bearer " + "0".repeat(32) } });
  check("an unknown steward-shaped token is 401 (falls through to the owner gate)", wrongStew.status === 401, String(wrongStew.status));

  // --- self-token regression: the pre-existing self-autos route is untouched by the steward lane ---
  const stewSelfTok = (await paneEnv(`s${lnStew.slot}`, "FLEET_SELF_TOKEN")) ?? "";
  const selfRegRes = await fetch(BASE + "/api/self/autos", {
    method: "POST",
    headers: { "content-type": "application/json", "x-fleet-self-token": stewSelfTok },
    body: JSON.stringify({ text: "self regression after steward lane build", inSec: 3600 }),
  });
  const selfRegJ = (await selfRegRes.json()) as { ok?: boolean; auto?: { id: string; slot: number } };
  check("self-autos route still works unchanged for a lane that also happens to be labeled steward",
    selfRegRes.ok && selfRegJ.auto?.slot === lnStew.slot, JSON.stringify(selfRegJ));
  if (selfRegJ.auto) await post(`/api/autos/${selfRegJ.auto.id}/delete`, {});

  // --- FLEET_STEWARD_TOKEN is baked into the ⚙ steward pane's spawn env (bake-at-spawn, keyed
  // on the steward label) so the Rundgang can self-serve /api/steward/* without the owner token.
  // Env is only injectable at spawn: the lane above was spawned label-less then relabeled, so
  // the token appears only after the pane (re)spawns WITH the label set — identical semantics to
  // FLEET_SELF_TOKEN. Force a self-heal respawn to observe it. ---
  await tmuxOut("kill-session", "-t", `s${lnStew.slot}`);
  for (let i = 0; i < 80; i++) {
    if ((await tmuxOut("has-session", "-t", `s${lnStew.slot}`)).code === 0) break;
    await Bun.sleep(100);
  }
  // paneEnv retries the send-keys until the marked line renders, so no fixed sleep has to
  // guess how long the just-respawned shell needs before it will accept input
  const bakedStewTok = await paneEnv(`s${lnStew.slot}`, "FLEET_STEWARD_TOKEN");
  check("FLEET_STEWARD_TOKEN is baked into a steward-labeled pane's spawn env and equals the steward token",
    bakedStewTok === STEW && STEW.length === 32, `baked=[${bakedStewTok}] steward=[${STEW}]`);

  // a non-steward slot never carries the steward token
  const plainStewTok = await paneEnv("s2", "FLEET_STEWARD_TOKEN");
  check("FLEET_STEWARD_TOKEN absent for a non-steward slot", plainStewTok === "", `[${plainStewTok}]`);

  // --- steward journal: the typed durable pulse ledger (POST/GET /api/steward/journal), the
  // delta anchor that survives /clear. The route acks without awaiting the append chain and
  // stamps the response separately from the record, so an exact unique note identifies each
  // append at the tail; the response ts is not the stored record's identity. ---
  const jNote = `e2e-journal:${crypto.randomUUID()}`;
  const jSettled = async (ts: number | undefined, note: string): Promise<void> => {
    if (ts === undefined) {
      check("steward journal precondition: the POST carried its server-stamped ts before the tail wait", false,
        "the POST did not acknowledge the append — the reads below run unanchored");
      return;
    }
    // The 30 s monotonic deadline starts after the POST ack and measures the server's queued
    // append chain becoming readable under co-resident shard load, not timestamp equality.
    const appendDeadline = performance.now() + 30_000;
    let last: { ts?: number; note?: string } | undefined;
    while (performance.now() < appendDeadline) {
      const readBudget = appendDeadline - performance.now();
      if (readBudget <= 0) break;
      const signal = AbortSignal.timeout(Math.ceil(readBudget));
      try {
        last = ((await (await fetch(BASE + "/api/steward/journal?tail=1", { headers: stewH, signal })).json()) as
          { records?: { ts?: number; note?: string }[] }).records?.[0];
      } catch (error) {
        if (signal.aborted) break;
        throw error;
      }
      if (last?.note === note && typeof last.ts === "number" && performance.now() <= appendDeadline) return;
      const remaining = appendDeadline - performance.now();
      if (remaining > 0) await Bun.sleep(Math.min(50, remaining));
    }
    check("steward journal precondition: the just-anchored record reached the tail before the reads that follow", false,
      `expected tail note ${note}, POST ts ${ts}, last observed ${last === undefined ? "absent" : JSON.stringify(last)} at the 30 s append-chain deadline`);
  };
  const jPost1 = await stewPost("/api/steward/journal", { counts: { "healthy-running": 3, "stalled-dirty": 1 }, decisions_surfaced: 1, changed: true, note: `${jNote}:record` });
  const jPost1J = (await jPost1.json()) as { ok?: boolean; ts?: number };
  check("steward journal accepts a typed record", jPost1.ok && jPost1J.ok === true && typeof jPost1J.ts === "number", JSON.stringify(jPost1J));
  await jSettled(jPost1J.ts, `${jNote}:record`);
  const jGet1J = (await (await stewGet("/api/steward/journal?tail=1")).json()) as { records: { kind?: string; counts?: Record<string, number>; decisions_surfaced?: number; changed?: boolean; ts?: number }[] };
  const r1 = jGet1J.records?.[0];
  check("steward journal returns the record it stored, server-stamped",
    r1?.kind === "rundgang" && r1?.counts?.["stalled-dirty"] === 1 && r1?.decisions_surfaced === 1 && r1?.changed === true && typeof r1?.ts === "number",
    JSON.stringify(jGet1J).slice(0, 200));

  // typed choke-point: malformed bodies are rejected, no free-text leaks into the ledger
  check("steward journal rejects non-object counts (400)", (await stewPost("/api/steward/journal", { counts: "all clear", decisions_surfaced: 0, changed: false })).status === 400);
  check("steward journal rejects non-number count values (400)", (await stewPost("/api/steward/journal", { counts: { x: "many" }, decisions_surfaced: 0, changed: false })).status === 400);
  check("steward journal rejects a missing changed flag (400)", (await stewPost("/api/steward/journal", { counts: { x: 1 }, decisions_surfaced: 0 })).status === 400);

  // owner token is out of scope for the steward journal, same 404 as the other steward routes
  check("owner token on the steward journal route is out of scope (404)", (await get("/api/steward/journal?tail=1")).status === 404);

  // --- commit-cursor fact layer (step 2): every rundgang record carries a SERVER-stamped
  // per-lane map {head, base, landed, repo} keyed by branch, plus the primary checkout keyed
  // by ITS branch. The map is computed server-side at write time; a body-supplied `lanes` key
  // is ignored like every other unvalidated field (never-spread). ---
  const laneGit = (dir: string, ...a: string[]) => Bun.spawnSync(["git", "-C", dir, ...a]).stdout.toString().trim();
  const lnStewBranch = ((await (await get("/api/sessions")).json()) as { slots: { id: number; worktree: { branch: string } | null }[] })
    .slots.find((x) => x.id === lnStew.slot)?.worktree?.branch ?? "";
  const jInject = await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false,
    lanes: { evil: { head: "deadbeef", landed: true } }, note: `${jNote}:lanes` });
  const jInjectJ = (await jInject.json()) as { ok?: boolean; ts?: number };
  check("journal POST carrying a body-supplied lanes key is still accepted", jInject.ok, String(jInject.status));
  await jSettled(jInjectJ.ts, `${jNote}:lanes`);
  type LaneRec = { kind?: string; lanes?: Record<string, { head?: string | null; base?: string | null; landed?: boolean; repo?: string }> };
  const jLanesRec = ((await (await stewGet("/api/steward/journal?tail=1")).json()) as { records: LaneRec[] }).records?.[0];
  check("rundgang record carries the SERVER-stamped lane map with the lane's real HEAD sha",
    jLanesRec?.lanes?.[lnStewBranch]?.head === laneGit(lnStew.cwd, "rev-parse", "HEAD")
    && typeof jLanesRec?.lanes?.[lnStewBranch]?.base === "string"
    // realpath-insensitive (macOS /var → /private/var): compare the repo by its basename path
    && (jLanesRec?.lanes?.[lnStewBranch]?.repo ?? "").endsWith("/testrepo"),
    JSON.stringify(jLanesRec?.lanes ?? {}).slice(0, 300));
  check("body-supplied lanes are IGNORED (no injected branch in the stored map)",
    !!jLanesRec?.lanes && !("evil" in jLanesRec.lanes), JSON.stringify(jLanesRec?.lanes ?? {}).slice(0, 200));
  const primaryBranch = laneGit(REPO, "rev-parse", "--abbrev-ref", "HEAD");
  const repoA = ((await (await get("/api/sessions")).json()) as { slots: { id: number; worktree: { repo: string } | null }[] })
    .slots.find((x) => x.id === lnStew.slot)?.worktree?.repo ?? "";
  check("lane map includes the primary checkout keyed by its repo and branch (owner-side lands observable)",
    jLanesRec?.lanes?.[`${repoA}:${primaryBranch}`]?.head === laneGit(REPO, "rev-parse", "HEAD"),
    JSON.stringify({ key: `${repoA}:${primaryBranch}`, keys: Object.keys(jLanesRec?.lanes ?? {}) }));

  // two lane repos whose primaries sit on the SAME branch: a bare branch key let whichever repo's
  // git answered first take it and dropped the other, and sinceLastLook then diffed one repo's HEAD
  // against the other's (audits e900ed30, 5c82734f, 2026-10-10). A second repo of this module, one
  // open lane on it, then both primaries must stand in the map, each with its own HEAD and repo.
  const repoBDir = `${REPO}.stewardlanemap`;
  spawnSync("git", ["init", "-q", "-b", primaryBranch, repoBDir]);
  for (const [k, v] of [["user.email", "e2e@test"], ["user.name", "e2e"], ["commit.gpgsign", "false"]])
    spawnSync("git", ["-C", repoBDir, "config", k, v]);
  writeFileSync(`${repoBDir}/base.txt`, "base\n");
  laneGit(repoBDir, "add", "base.txt");
  laneGit(repoBDir, "commit", "-qm", "base");
  const repoBHead0 = laneGit(repoBDir, "rev-parse", "HEAD");
  const lnB = (await (await post("/api/lanes", { repo: repoBDir })).json()) as { slot: number };
  const repoB = ((await (await get("/api/sessions")).json()) as { slots: { id: number; worktree: { repo: string } | null }[] })
    .slots.find((x) => x.id === lnB.slot)?.worktree?.repo ?? "";
  const jTwo = (await (await stewPost("/api/steward/journal", { counts: { "healthy-running": 2 }, decisions_surfaced: 0, changed: false, note: `${jNote}:tworepos` })).json()) as { ts?: number };
  await jSettled(jTwo.ts, `${jNote}:tworepos`);
  const twoLanes = ((await (await stewGet("/api/steward/journal?tail=1")).json()) as { records: LaneRec[] }).records?.[0]?.lanes ?? {};
  const pA = twoLanes[`${repoA}:${primaryBranch}`], pB = twoLanes[`${repoB}:${primaryBranch}`];
  check("lane map keeps BOTH primary checkouts of two lane repos on the same branch, each with its own HEAD and repo",
    !!repoA && !!repoB && repoA !== repoB
    && pA?.head === laneGit(REPO, "rev-parse", "HEAD") && pA?.repo === repoA
    && pB?.head === repoBHead0 && pB?.repo === repoB,
    JSON.stringify({ repoA, repoB, keys: Object.keys(twoLanes), pA, pB }));

  // --- 🧭 steward digest (P3 demand-triggered bounded-wait): prior/slots are computed FRESH
  // every call; only the `digest` field is cached {digest, computedAt}. A GET triggers the
  // worker only on a stale cache, races it against a caller-chosen ?wait (default ~30s, clamped
  // ≤60s), and returns fresh-if-ready else the last snapshot (or null on cold cache) + digestAt/
  // digestAge. The slow FLEET_DIGEST_CMD stand-in sleeps $DIR/digestdelay s to bound the race. ---
  const setDigestDelay = (s: number) => Bun.write(`${REPO.replace(/\/[^/]+$/, "")}/digestdelay`, String(s));

  // (a) cold cache + ?wait=0: returns instantly with fresh prior/slots and a null digest+age,
  //     and STARTS the worker in the background (which will populate the cache).
  await setDigestDelay(3);
  const coldT = Date.now();
  const coldRes = await stewGet("/api/steward/digest?wait=0");
  const coldMs = Date.now() - coldT;
  const coldJ = (await coldRes.json()) as DigJ;
  // digestStatus rides every one of these: a null digest used to mean three different things at
  // once, and "a run is still going" is the one a reader must not confuse with "nothing to report".
  check("steward digest ?wait=0 on a cold cache returns instantly with fresh prior/slots and a null digest marked pending",
    coldRes.ok && coldMs < 1500 && coldJ.digest === null && coldJ.digestAt === null && coldJ.digestAge === null
    && coldJ.digestStatus === "pending" && coldJ.error === undefined
    && coldJ.waitMs === 0 && Array.isArray(coldJ.slots) && coldJ.slots.length > 0
    && coldJ.prior?.kind === "rundgang" && typeof coldJ.now === "number",
    JSON.stringify({ coldMs, digest: coldJ.digest, digestAt: coldJ.digestAt, digestStatus: coldJ.digestStatus, slots: coldJ.slots?.length, prior: coldJ.prior?.kind }));

  // (c-i) a second GET while the worker is still in flight, ?wait < worker time → joins the same
  //       inflight (no second spawn), times out, returns the still-null snapshot bounded by wait.
  const midT = Date.now();
  const midJ = (await (await stewGet("/api/steward/digest?wait=1")).json()) as DigJ;
  const midMs = Date.now() - midT;
  check("steward digest ?wait below worker time returns the stale snapshot bounded by wait, still marked pending",
    midJ.digest === null && midJ.waitMs === 1000 && midMs >= 900 && midMs < 2500 && midJ.digestStatus === "pending",
    JSON.stringify({ midMs, digest: midJ.digest, waitMs: midJ.waitMs, digestStatus: midJ.digestStatus }));

  // (b)+(c-ii) once the in-flight worker completes it writes the cache; a later GET returns the
  //   now-cached fresh digest INSTANTLY. digestAge >> the worker's 3s run proves it is the cached
  //   snapshot, not a fresh run (delay is set to 0 first so a stray miss couldn't slow this call).
  await new Promise((r) => setTimeout(r, 4500)); // 3s worker delay + spawn margin on a loaded box
  await setDigestDelay(0);
  const warmT = Date.now();
  const warmJ = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
  const warmMs = Date.now() - warmT;
  check("steward digest returns the now-cached fresh digest instantly after the worker completes",
    warmMs < 1500 && warmJ.digest?.conditions?.["1"] === "healthy-running"
    && warmJ.digest?.changed?.length === 1 && warmJ.digest?.changed?.[0] === "slot 1 committed"
    && Array.isArray(warmJ.digest?.attention) && warmJ.digest?.attention.length === 0
    && typeof warmJ.digestAt === "number" && typeof warmJ.digestAge === "number" && (warmJ.digestAge ?? 0) >= 3000
    && warmJ.digestStatus === "fresh" && warmJ.error === undefined,
    JSON.stringify({ warmMs, digest: warmJ.digest, digestAge: warmJ.digestAge, digestStatus: warmJ.digestStatus }));
  // prior is recomputed FRESH each call, and since P-1a it is kind-FILTERED: a parked outcome
  // resolving into the journal between the two calls can no longer move the anchor, so the kind
  // is asserted exactly. now/slots must be fresh alongside the cached digest.
  check("steward digest carries the deterministic payload (fresh prior + slots) alongside the cached verdict",
    Array.isArray(warmJ.slots) && warmJ.slots.length > 0 && warmJ.prior?.kind === "rundgang" && typeof warmJ.now === "number",
    JSON.stringify({ slots: warmJ.slots?.length, prior: warmJ.prior?.kind, now: typeof warmJ.now }));
  // the deploy-gap fact rides the digest too, and like sinceLastLook it is ROUTE-computed: it
  // must be the same fact the sessions route served, not something the worker could shape.
  const gapDigest = await readGap("/api/steward/digest?wait=0");
  check("steward digest serves the same route-computed deploy-gap as the sessions route",
    gapDigest?.behindCount === 6 && gapDigest.codeBehind === true
    && gapDigest.head === gapBare?.head && gapDigest.bootHead === gap0?.bootHead,
    JSON.stringify(gapDigest));
  // same for the bundle-staleness twin: route-computed, so the digest serves the identical fact
  // (the sessions section left ctx.gapRepo's bundles older than its newest source)
  const bundleDigest = await readBundle("/api/steward/digest?wait=0");
  check("steward digest serves the same route-computed bundle-staleness as the sessions route",
    bundleDigest?.stale === true && bundleDigest.appJsMtime === bs3?.shareJsMtime
      && bundleDigest.srcNewestMtime === bs3?.srcNewestMtime, JSON.stringify(bundleDigest));

  // --- the GATE fact on the digest (docs/agent-visibility-2026-08-06.md §4 rank 2). It hung on
  // /api/steward/sessions alone under a comment declaring the blindness closed, while the pulse's
  // ritual makes exactly ONE call and it is this one — so the closed hole was open at its only
  // consumer. Two halves, and both are asserted because they fail differently: the LOCK is a
  // measurement against the mutex this very wrapper is holding (the identity is known here
  // independently, from process.ppid — it is not taken from the answer under test), and the
  // REPORTS are a lane's own hearsay, asserted as "the same object the sessions route serves",
  // never as a second hand-rolled projection. Route-computed like its neighbours above: read with
  // ?wait=0, so a dead digest worker cannot take the gate down with it. ---
  {
    const lnGate = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    let selfTok = "";
    let selfTokStateReadable = false;
    let selfTokStateError = "";
    for (let i = 0; i < 60 && !/^[0-9a-f]{32}$/.test(selfTok); i++) {
      // same race as security.ts's selfTokenOf: openSlot mints the credential and queues
      // saveState BEFORE it awaits the pane spawn, so the file can lag the route by a hair
      try {
        selfTok = (JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as
          { slots?: Record<string, { selfToken?: string }> }).slots?.[String(lnGate.slot)]?.selfToken ?? "";
        selfTokStateReadable = true;
      } catch (e) { selfTokStateError = e instanceof Error ? e.message : String(e); }
      if (!/^[0-9a-f]{32}$/.test(selfTok)) await Bun.sleep(50);
    }
    check("(gate setup precondition) fleet state is readable for the lane selfToken fixture",
      selfTokStateReadable, selfTokStateError);
    const intent = await fetch(`${BASE}/api/self/verify-intent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-fleet-self-token": selfTok },
      body: JSON.stringify({ phase: "running", suite: "./e2e-isolated.sh" }),
    });
    check("(gate setup) the throwaway lane reported a verify phase — otherwise the pins below assert an empty list",
      intent.ok, `${intent.status} ${await intent.text()}`);
    const gateDigest = ((await (await stewGet("/api/steward/digest?wait=0")).json()) as DigJ).gate;
    const gateSess = ((await (await stewGet("/api/steward/sessions")).json()) as { gate?: DigJ["gate"] }).gate;
    // `state` is deliberately NOT asserted: it is derived from alive + heldMs against a 20-minute
    // overdue threshold, and this section runs late enough in a loaded run to cross it — pinning
    // it would buy nothing and cost a flake.
    check("the pulse's one call sees the suite mutex — the same holder the filesystem named to this wrapper",
      gateDigest?.lock?.pid === process.ppid && gateDigest.lock.alive === true
      && gateDigest.lock.heldMs > 0,
      JSON.stringify({ lock: gateDigest?.lock, ppid: process.ppid }));
    check("the pulse's one call sees the live verify intents, with the reporting lane's own slot and suite",
      gateDigest?.reports.some((r) => r.slot === lnGate.slot && r.phase === "running"
        && r.suite === "./e2e-isolated.sh" && r.exitCode === null) === true,
      JSON.stringify(gateDigest?.reports));
    // one computed answer, not two: the digest must not grow a second projection that can drift
    // from the one the sessions route (and the owner board) already serves. heldMs is excluded on
    // purpose — it is elapsed time and MUST differ between two back-to-back reads.
    check("the digest's gate is the same computed fact the sessions route serves, not a second projection",
      JSON.stringify(gateDigest?.reports) === JSON.stringify(gateSess?.reports)
      && gateDigest?.lock?.pid === gateSess?.lock?.pid && gateDigest?.lock?.alive === gateSess?.lock?.alive,
      JSON.stringify({ digest: gateDigest, sessions: gateSess }));

    // --- the digest's own STATUS: what a null `digest` MEANS. A worker that dies must report as
    // an ERROR, never as the same null a still-running worker produces — an advisory channel that
    // goes quiet without a word is indistinguishable from one with nothing to report
    // (docs/autonomy-map-2026-08-06.md §6.1, the cost paragraph). The stand-in exits non-zero on
    // $DIR/digestfail. Note WHY the failure has to be forced through a steward MOVE: the TTL is
    // now wider than the whole suite, so a fresh window would simply re-serve the good verdict and
    // this pin would assert nothing. Moving the steward home is the one cache-drop the route
    // already owns (a verdict is bound to the cwd it was computed in), and this section is the
    // last user of the warm cache, so it can be spent here and re-warmed at the end. ---
    const failFlag = `${REPO.replace(/\/[^/]+$/, "")}/digestfail`;
    const beforeFail = (await (await stewGet("/api/steward/digest?wait=0")).json()) as DigJ;
    check("(fail setup) the cache is serving a fresh verdict, so the failing run below has to displace one",
      beforeFail.digestStatus === "fresh" && beforeFail.digest !== null,
      JSON.stringify({ digestStatus: beforeFail.digestStatus }));
    await Bun.write(failFlag, "1");
    await post(`/api/slots/${lnStew.slot}/rename`, { label: "not-steward" }); // never two ⚙ at once
    await post(`/api/slots/${lnGate.slot}/rename`, { label: "⚙ steward" });
    const failJ = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
    check("a DEAD digest worker reports as an error, never as the same null a running one produces",
      failJ.digestStatus === "failed" && failJ.digest === null
      && typeof failJ.error === "string" && failJ.error.includes("exited 7"),
      JSON.stringify({ digestStatus: failJ.digestStatus, error: failJ.error }));
    // and the failure must not HOLD the window: at a TTL wider than the pulse interval a poisoned
    // cache would silence the channel for the rest of it — a worse failure than the one the TTL
    // was widened to fix. Same steward home as the failing run, so only the error rule can be
    // what lets this retry through.
    await Bun.write(failFlag, "0");
    const retryJ = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
    check("a failed run never counts as fresh — the next GET retries instead of serving the error for the whole window",
      retryJ.digestStatus === "fresh" && retryJ.digest?.conditions?.["1"] === "healthy-running"
      && retryJ.error === undefined, JSON.stringify({ digestStatus: retryJ.digestStatus, error: retryJ.error }));

    // put the section back exactly as it was found: the steward home returns to lnStew (which
    // drops the cache again, by the same cwd rule), the throwaway lane dies — taking its verify
    // report with it — and one last run re-warms the cache the sections below read with ?wait=0.
    await post(`/api/slots/${lnGate.slot}/rename`, { label: "not-steward" });
    await post(`/api/slots/${lnStew.slot}/rename`, { label: "⚙ steward" });
    await post(`/api/slots/${lnGate.slot}/kill`, {});
    const rewarmJ = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
    check("(teardown) the steward home is back on its own lane with a fresh verdict, and the dead lane's report is gone",
      rewarmJ.digestStatus === "fresh" && rewarmJ.digest !== null
      && !(rewarmJ.gate?.reports ?? []).some((r) => r.slot === lnGate.slot),
      JSON.stringify({ digestStatus: rewarmJ.digestStatus, reports: rewarmJ.gate?.reports }));
  }

  // --- the CONTINUITY fact on the digest (continuity.ts holds the derivation + its unit tests):
  // per-slot time-to-next-action over a bounded window and which surface resolved each wait.
  // Route-computed like its two neighbours above — a FACT, so it must survive a dead digest
  // worker and must not be shapeable by the model. Display rung: nothing consumes it.
  // The journal is read on both sides of the GET because an auto can log a prompt mid-call, so
  // the accounting identity is asserted as a RANGE rather than a racy equality. ---
  const plogBefore = await plogRead();
  const contJ = (await (await stewGet("/api/steward/digest?wait=0")).json()) as DigJ & { continuity?: ContinuitySummary };
  const plogAfter = await plogRead();
  const c = contJ.continuity;
  const liveCount = (rs: { ts: number; source: string }[]) =>
    rs.filter((e) => e.ts >= CONTINUITY_REGIME_START && (CONTINUITY_SOURCES as readonly string[]).includes(e.source)).length;
  const liveSlots = (rs: { ts: number; slot: number; source: string }[]) =>
    new Set(rs.filter((e) => e.ts >= CONTINUITY_REGIME_START && (CONTINUITY_SOURCES as readonly string[]).includes(e.source))
      .map((e) => e.slot)).size;
  check("steward digest serves the route-computed continuity summary (7d window, per-source + per-slot)",
    !!c && c.windowMs === CONTINUITY_WINDOW_MS && c.regimeStart === CONTINUITY_REGIME_START
    && c.from === c.now - c.windowMs && typeof c.now === "number"
    && CONTINUITY_SOURCES.every((s) => typeof c.bySource?.[s]?.n === "number")
    && Array.isArray(c.slots) && c.slots.every((s) => typeof s.slot === "number" && s.n > 0 && s.medianMs !== null),
    JSON.stringify({ windowMs: c?.windowMs, from: c?.from, now: c?.now, slots: c?.slots?.length, bySource: c?.bySource }));
  // EVERY live journal record is accounted for exactly once — measured, or named as an exclusion.
  // A record that silently disappeared would make the fleet look more continuous than it is.
  check("continuity on the digest accounts for every live journal record (measured + excluded, none dropped)",
    !!c && c.overall.n + c.excluded.total >= liveCount(plogBefore) && c.overall.n + c.excluded.total <= liveCount(plogAfter)
    && c.excluded.total === c.excluded.noPrior + c.excluded.quietHours,
    JSON.stringify({ n: c?.overall.n, excluded: c?.excluded, live: [liveCount(plogBefore), liveCount(plogAfter)] }));
  // this suite's journal is written fresh this run, so each slot's FIRST record is the one gap
  // nobody can know — one unknown per slot, excluded and counted, never a 0ms response
  check("continuity on the digest excludes each slot's first record as unknown, never as a zero gap",
    !!c && c.excluded.noPrior >= liveSlots(plogBefore) && c.excluded.noPrior <= liveSlots(plogAfter)
    && c.outOfScope.preRegime === 0 && c.outOfScope.nonLiveSource === 0 && c.outOfScope.malformed === 0,
    JSON.stringify({ noPrior: c?.excluded.noPrior, slots: [liveSlots(plogBefore), liveSlots(plogAfter)], outOfScope: c?.outOfScope }));
  // the unknown direction is the load-bearing one: with the repo unreadable the counts must go
  // NULL ("cannot tell"), never fall back to 0/false, which would read as "deployed"
  rmSync(`${ctx.gapRepo}/.git`, { recursive: true, force: true });
  const gapUnknown = await readGap("/api/steward/sessions");
  check("deploy-gap: an unreadable repo yields nulls, never a false 'deployed'",
    gapUnknown?.behindCount === null && gapUnknown.codeBehind === null && gapUnknown.head === null
    && gapUnknown.bootHead === gap0?.bootHead, JSON.stringify(gapUnknown));
  rmSync(ctx.gapRepo, { recursive: true, force: true });

  // PLACEMENT, measured 2026-09-22 on helper run 36e593c703d0: this section's restartSrv
  // (arming FLEET_RATE_LIMIT_RESUME) re-stamps the server's bootHead from FLEET_REPO_DIR — and
  // the deploy-gap fixture's six commits have already moved that head by the time it fires, so a
  // restart BEFORE the two bootHead-anchored checks made `bootHead === gap0.bootHead` false and
  // turned both red ('steward digest serves the same route-computed deploy-gap…', 'an unreadable
  // repo yields nulls…'). Both checks read nothing after their own section — so this section runs
  // here, after the gap repo is torn down, where the module's next restart (verify's SLOW_V)
  // sits anyway. The claude text-form check stays with the apiStall family: it restarts nothing.
  // --- rate_limit on pi-zai: the pane is the only sensor (pi writes no transcript error mark).
  //     Line form measured on slot 3 (2026-09-22, lane fleet/260922090356-1eec). The timestamp is
  //     Z.AI's own server clock, UTC+8 — verified against that session's own post-reset turn
  //     (11:31:26Z), which refutes both the CEST and the UTC reading of the same line. ---
  if (process.env.FLEET_PI_ZAI_AGENT_DIR) {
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
  }

  // (c2) anti-drift (docs/perception-layer.md §3): the worker is handed the done-looking rule in
  // prose, and auto-③ fires on a deterministic predicate. The prompt line is COMPOSED from the
  // same clause list the predicate iterates, so the specification cannot drift away from the
  // implementation without this failing — asserted against the prompt the worker actually got.
  const digestPrompt = await Bun.file(`${REPO.replace(/\/[^/]+$/, "")}/digestprompt`).text();
  check("the digest worker's done-looking rule is the predicate's own clause list, verbatim",
    digestPrompt.includes(DONE_LOOKING_PROSE),
    JSON.stringify(digestPrompt.split("\n").find((l) => l.includes("done-looking")) ?? ""));
  // the same assurance for `stalled`, which arrived with a rider: `stalled-dirty` was the LAST
  // hand-written condition rule in this prompt, and it is now composed from the clause list too.
  // So the check is two-sided — the composed line is present, and no hand-written second version of
  // the rule survives anywhere in the prompt to quietly contradict it.
  check("the digest worker's stalled rule is the predicate's own clause list, verbatim",
    digestPrompt.includes(STALLED_PROSE),
    JSON.stringify(digestPrompt.split("\n").find((l) => l.includes("→ stalled")) ?? ""));
  // Matched on the RULE ARROW rather than on a count of the word: this prompt also embeds the prior
  // journal record and the slots JSON, either of which may legitimately carry "stalled-dirty" as a
  // recorded condition VALUE. Counting occurrences would make this fail on the suite's own history.
  const dirtyRules = digestPrompt.split("\n").filter((l) => l.includes("→ stalled-dirty"));
  check("no hand-written stalled-dirty rule survives beside the composed one",
    dirtyRules.length === 1 && dirtyRules[0].includes(STALLED_PROSE), JSON.stringify(dirtyRules));
  // the worker cannot report a condition it was never given a word for — `stalled` must be in the
  // enumerated list it picks from, or clampDigest silently rewrites every use of it to "unknown"
  // "stalled" is a prefix of "stalled-dirty", so the vocabulary line is matched on the separators
  // the list is joined with — otherwise this passes on stalled-dirty alone and asserts nothing
  const vocab = digestPrompt.split("\n").find((l) => l.includes("from exactly:")) ?? "";
  check("the digest's condition vocabulary offers stalled as its own condition, beside stalled-dirty",
    vocab.includes("/ stalled /") && vocab.includes("/ stalled-dirty /"), JSON.stringify(vocab));

  // (d) ?wait is clamped to [0, 60s] — observable via the echoed waitMs (cache is fresh, so these
  //     return instantly): an over-max value is capped to 60s, a non-numeric falls back to ~30s.
  const clampJ = (await (await stewGet("/api/steward/digest?wait=9999")).json()) as DigJ;
  check("steward digest clamps an over-max ?wait to 60s", clampJ.waitMs === 60000, JSON.stringify({ waitMs: clampJ.waitMs }));
  const defJ = (await (await stewGet("/api/steward/digest?wait=notanumber")).json()) as DigJ;
  check("steward digest falls back to the ~30s default on a non-numeric ?wait", defJ.waitMs === 30000, JSON.stringify({ waitMs: defJ.waitMs }));

  check("owner token on the steward digest route is out of scope (404)", (await get("/api/steward/digest")).status === 404);
  // no steward slot → 404 (rename the steward slot away, probe, restore)
  await post(`/api/slots/${lnStew.slot}/rename`, { label: "not-steward" });
  check("steward digest without a steward slot is 404", (await stewGet("/api/steward/digest")).status === 404);
  await post(`/api/slots/${lnStew.slot}/rename`, { label: "⚙ steward" });

  // --- commit-cursor fact layer (step 3): the digest serves sinceLastLook — the deterministic
  // per-lane delta vs the prior rundgang record's stamped map. Route-computed with ?wait=0, so
  // it never depends on the digest worker/cache being alive. ---
  type SLL = { new: string[]; advanced: { branch: string; commits: number; shortstat: string; from: string; to: string }[];
    landed: string[]; vanishedUnlanded: string[]; rewritten: { branch: string }[] } | null;
  const getSLL = async (): Promise<SLL> =>
    ((await (await stewGet("/api/steward/digest?wait=0")).json()) as DigJ & { sinceLastLook?: SLL }).sinceLastLook ?? null;
  // anchor a fresh prior (stamps the lane at its current HEAD), then commit → advanced
  const jAnchorA = (await (await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false, note: `${jNote}:anchorA` })).json()) as { ts?: number };
  await jSettled(jAnchorA.ts, `${jNote}:anchorA`);
  writeFileSync(`${lnStew.cwd}/cursor-probe.txt`, "commit-cursor probe\n");
  laneGit(lnStew.cwd, "add", "cursor-probe.txt");
  laneGit(lnStew.cwd, "commit", "-qm", "cursor probe");
  const sllAdv = await getSLL();
  check("sinceLastLook.advanced names the committed lane with commit count 1 + a real shortstat",
    sllAdv?.advanced.some((a) => a.branch === lnStewBranch && a.commits === 1 && a.shortstat.includes("1 file")) === true,
    JSON.stringify(sllAdv).slice(0, 300));
  // the step from an OLD record (primary keyed by its bare branch) to the qualified key, with the
  // second repo's lane from the lane-map checks still open: the old entry is diffed against ITS
  // OWN repo's checkout — repo B advanced by one commit is `advanced` under B's key, and nothing
  // is reported as new, landed, gone or rewritten for either primary.
  laneGit(repoBDir, "commit", "-q", "--allow-empty", "-m", "owner-side advance");
  writeFileSync("steward-journal.jsonl", `${JSON.stringify({ ts: Date.now(), kind: "rundgang", counts: {}, decisions_surfaced: 0, changed: false,
    lanes: { [primaryBranch]: { head: repoBHead0, base: null, landed: true, repo: repoB } } })}\n`, { flag: "a" });
  const sllOld = await getSLL();
  const primaryKeys = [primaryBranch, `${repoA}:${primaryBranch}`, `${repoB}:${primaryBranch}`];
  check("sinceLastLook re-keys an old record's bare-branch primary by its own repo: advanced in that repo, nothing false for the other",
    sllOld !== null
    && sllOld.advanced.some((a) => a.branch === `${repoB}:${primaryBranch}` && a.from === repoBHead0
      && a.to === laneGit(repoBDir, "rev-parse", "HEAD") && a.commits === 1)
    && !sllOld.advanced.some((a) => a.branch !== `${repoB}:${primaryBranch}` && primaryKeys.includes(a.branch))
    && !sllOld.rewritten.some((r) => primaryKeys.includes(r.branch))
    && ![...sllOld.landed, ...sllOld.vanishedUnlanded].some((b) => primaryKeys.includes(b))
    && !sllOld.new.includes(`${repoB}:${primaryBranch}`),
    JSON.stringify(sllOld).slice(0, 600));
  await post(`/api/slots/${lnB.slot}/kill`, {});
  // a prior record WITHOUT lanes (pre-feature) → sinceLastLook null, never a fake-empty diff
  writeFileSync("steward-journal.jsonl",
    `${JSON.stringify({ ts: Date.now(), kind: "rundgang", counts: {}, decisions_surfaced: 0, changed: false })}\n`, { flag: "a" });
  check("a prior record without lanes yields sinceLastLook null (honest, not fake-empty)", (await getSLL()) === null);
  // fresh prior with the commit stamped; then land the branch owner-side + open a new lane
  const jAnchorB = (await (await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false, note: `${jNote}:anchorB` })).json()) as { ts?: number };
  await jSettled(jAnchorB.ts, `${jNote}:anchorB`);
  const lv = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
  const lvBranch = ((await (await get("/api/sessions")).json()) as { slots: { id: number; worktree: { branch: string } | null }[] })
    .slots.find((x) => x.id === lv.slot)?.worktree?.branch ?? "";
  writeFileSync(`${lv.cwd}/vanish.txt`, "unlanded work\n");
  laneGit(lv.cwd, "add", "vanish.txt");
  laneGit(lv.cwd, "commit", "-qm", "vanish work");
  laneGit(REPO, "merge", "-q", lnStewBranch); // owner-side land of the lane's commits into the integration branch
  const sllLand = await getSLL();
  check("sinceLastLook.landed reports a branch merged into the integration branch since the prior record",
    sllLand?.landed.includes(lnStewBranch) === true, JSON.stringify(sllLand).slice(0, 300));
  check("sinceLastLook.new reports a lane opened since the prior record",
    sllLand?.new.includes(lvBranch) === true, JSON.stringify({ lvBranch, new: sllLand?.new }));
  // stamp a prior that includes the unlanded lane, then tear its slot down WITHOUT merging →
  // vanishedUnlanded (the "sessions vanished" insurance); amend the landed lane's head →
  // rewritten (prior head no longer an ancestor), flagged honestly with no fake delta
  const jAnchorC = (await (await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false, note: `${jNote}:anchorC` })).json()) as { ts?: number };
  await jSettled(jAnchorC.ts, `${jNote}:anchorC`);
  await post(`/api/slots/${lv.slot}/kill`, {});
  laneGit(lnStew.cwd, "commit", "--amend", "-qm", "cursor probe rewritten");
  const sllGone = await getSLL();
  check("sinceLastLook.vanishedUnlanded flags a gone, unmerged lane (the vanished-sessions insurance)",
    sllGone?.vanishedUnlanded.includes(lvBranch) === true, JSON.stringify(sllGone).slice(0, 300));
  check("sinceLastLook.rewritten flags an amended (rebased) lane honestly instead of faking a delta",
    sllGone?.rewritten.some((r) => r.branch === lnStewBranch) === true, JSON.stringify(sllGone?.rewritten));

  // --- the LEDGER delta on the digest (docs/mining-2026-07-26.md finding 5: the two red post-land
  // audits were seen by nobody because the pulse's one gathering call carried neither trail). Same
  // anchor as sinceLastLook — the prior rundgang record — and a WHITELIST projection: the owner-only
  // trails keep their own routes, the steward sees result/timing/branch facts and nothing else. ---
  type LedgersJ = { since: number | null; auditConfigured: boolean;
    audits: { at: number; result: string; mainSha: string; covers: string[]; reason?: string;
      adjudication?: { verdict: string; at: number; by: string; note?: string } }[];
    outcomes: { ts: number; branch: string; disposition: string; verified: boolean | null;
      shadow: { verdict: string | null; raw: boolean } | null }[] } | undefined;
  const getLedgers = async (): Promise<LedgersJ> =>
    ((await (await stewGet("/api/steward/digest?wait=0")).json()) as DigJ & { ledgers?: LedgersJ }).ledgers;
  const staleAt = Date.now() - 5000; // written BEFORE the anchor → must not appear in the delta
  writeFileSync("post-land-audits.jsonl", `${JSON.stringify({ at: staleAt, startedAt: staleAt, ms: 1,
    repo: REPO, main: "main", mainSha: "staleshaaaa", result: "green", cmd: "x", exitCode: 0,
    out: "STALE SUITE OUTPUT", covers: [{ branch: "stale-lane" }] })}\n`, { flag: "a" });
  await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false });
  await Bun.sleep(50);
  const freshAt = Date.now();
  writeFileSync("post-land-audits.jsonl", `${JSON.stringify({ at: freshAt, startedAt: freshAt, ms: 2,
    repo: REPO, main: "main", mainSha: "freshshaaaa", result: "red", cmd: "./e2e-isolated.sh", exitCode: 1,
    out: "6 FAILURES IN THE SUITE TAIL", covers: [{ branch: "ledger-lane" }] })}\n`, { flag: "a" });
  writeFileSync("lane-outcomes.jsonl", `${JSON.stringify({ ts: freshAt, branch: "ledger-lane", base: "b",
    headSha: "h", disposition: "landed", model: null, briefHash: "briefhashsecret", shortstat: "",
    commitCount: 1, filesTouched: ["server.ts"], e2eTouched: false, verified: true, sessionMs: null,
    ownerPrompts: 0, resolvedConflict: false, repairRounds: 0, confirmedByHuman: false,
    review: { state: "none" },
    cleanReviewShadow: { verdict: "would_stop", at: freshAt, model: "m", notes: "n", raw: false } })}\n`, { flag: "a" });
  const led = await getLedgers();
  check("the digest carries a ledger delta anchored on the prior rundgang record (audits + outcomes)",
    !!led && typeof led.since === "number" && led.audits.length === 1 && led.audits[0].result === "red"
    && led.audits[0].mainSha === "freshshaaaa" && led.audits[0].covers[0] === "ledger-lane"
    // the delta property, asserted rather than a row count: a terminal row still being assembled by
    // an earlier section must never appear either, and NOTHING older than the anchor may
    && led.outcomes.every((o) => o.ts > (led.since ?? 0))
    && led.outcomes.some((o) => o.branch === "ledger-lane" && o.disposition === "landed"),
    JSON.stringify(led).slice(0, 400));
  const ledLane = led?.outcomes.find((o) => o.branch === "ledger-lane");
  check("the ledger delta reports the ② shadow verdict (a would_stop is the pulse's section-1 signature)",
    ledLane?.shadow?.verdict === "would_stop" && ledLane.shadow?.raw === false && ledLane.verified === true,
    JSON.stringify(ledLane));
  // the projection is a WHITELIST: neither the audit's byte-heavy suite tail nor the outcome row's
  // brief hash / touched files may ride through to this principal — those stay owner-only.
  check("the ledger projection carries no suite output, brief hash or file list (owner-only fields stay owner-only)",
    !!led && !JSON.stringify(led).includes("6 FAILURES") && !JSON.stringify(led).includes("briefhashsecret")
    && !JSON.stringify(led).includes("filesTouched"), JSON.stringify(led).slice(0, 400));
  // tier 2 is unconfigured in this suite → the flag says so, so the pulse's "land with no audit row"
  // rule stays honestly disarmed instead of firing on an unarmed sensor
  check("the ledger delta states whether the post-land audit is configured at all",
    led?.auditConfigured === false, JSON.stringify({ auditConfigured: led?.auditConfigured }));
  // --- ADJUDICATION on the projection. This is what makes the pulse's audit rule decidable at all:
  // "a red audit whose land has not since been resolved" cannot be evaluated from a row that has no
  // field for a judgement, so an un-adjudicated red is the section-1 candidate and an adjudicated
  // one is closed and stays quiet. Both halves are asserted — a projection that always carried the
  // field, or never did, would leave the rule exactly as undecidable as before.
  check("an UNADJUDICATED red reaches the steward as such — nothing to say it was ruled on",
    led?.audits[0]?.result === "red" && led.audits[0].adjudication === undefined,
    JSON.stringify(led?.audits[0]));
  const adjRes = await post("/api/post-land-audits/adjudicate",
    { at: freshAt, verdict: "stale-test", note: "fixture went stale, not a regression" });
  check("the owner can adjudicate that red row (owner-token route, keyed on the row's `at`)",
    adjRes.ok, `${adjRes.status} ${(await adjRes.text()).slice(0, 160)}`);
  const adjLed = await getLedgers();
  const adjRow = adjLed?.audits.find((a) => a.at === freshAt);
  check("...and the judgement rides ON the digest row — verdict, by whom, and one line of why",
    adjRow?.adjudication?.verdict === "stale-test" && adjRow.adjudication.by === "owner"
    && (adjRow.adjudication.note ?? "").includes("fixture went stale"),
    JSON.stringify(adjRow));
  check("adjudicating did NOT launder the red into a pass — the projection still reads `red`",
    adjRow?.result === "red" && adjRow.mainSha === "freshshaaaa", JSON.stringify(adjRow));
  // an unusable anchor (a prior whose ts is not a number) → since:null + the last few rows, never a
  // fake-empty delta. Same honesty stance as sinceLastLook's null. The expectation is this section's
  // OWN two rows, never a row count: the cold window is the newest few rows of a ledger every earlier
  // module in this instance cwd shares (an `=== 2` read 5 on 2026-10-10, preview a4297f006a38, when
  // deploy-facts left three real rows behind). freshshaaaa is the newest row; staleshaaaa predates
  // the last USABLE anchor, so a delta quietly falling back to that anchor would drop it.
  writeFileSync("steward-journal.jsonl",
    `${JSON.stringify({ ts: "not-a-number", kind: "rundgang", counts: {}, decisions_surfaced: 0, changed: false })}\n`, { flag: "a" });
  const coldLed = await getLedgers();
  // the window's size, read off the instance ledger with the server's own reader: watch.ts and
  // restart.ts append their rows here first. 5 is server.ts#LEDGER_COLD_ROWS.
  const ledgerRows = (await readLedger("post-land-audits.jsonl")).rows.length;
  check("an unusable anchor yields since:null and the last few rows, never a fake-empty ledger delta",
    coldLed?.since === null && coldLed.audits.some((a) => a.mainSha === "freshshaaaa")
    && coldLed.audits.some((a) => a.mainSha === "staleshaaaa") && coldLed.audits.length === Math.min(ledgerRows, 5),
    JSON.stringify({ since: coldLed?.since, ledgerRows, audits: coldLed?.audits.map((a) => a.mainSha) }));
  await stewPost("/api/steward/journal", { counts: { "healthy-running": 1 }, decisions_surfaced: 0, changed: false });
  // the trails themselves stay owner-only — the digest projection is the steward's ONLY view of them
  check("steward token on the post-land audit trail is still out of scope (403)",
    (await stewGet("/api/post-land-audits")).status === 403);
  check("steward token on the lane-outcome trail is still out of scope (403)",
    (await stewGet("/api/lane-outcomes")).status === 403);

  // --- A LIVE MERGE JOB READS "running", NEVER "interrupted" (server.ts#stewardMergeView) ------
  //     mergeJob's FIRST act, before its first await, is a durable-intent row that says
  //     "interrupted … the server was interrupted mid-run" — it exists so a restart inside the run
  //     leaves a record instead of a hole. Until 2026-09-17 this view read that row while the job
  //     was still running: on 2026-09-02 the digest carried "land gate running" in gate.reports and
  //     the attention "slot 8 merge status is interrupted" about the SAME slot. Both halves are
  //     measured here, against one lane: the planted intent with no job (still interrupted), and a
  //     job that is genuinely in flight (running). The gate is driven by a verify stand-in that
  //     sleeps and then FAILS, so the job is observable for seconds and nothing lands. ---
  {
    const SLOW_V = `${ROOT}/slowverify-steward`;
    writeFileSync(SLOW_V, "#!/bin/sh\nsleep 2\necho 'slowverify FAIL'\nexit 1\n", { mode: 0o755 });
    chmodSync(SLOW_V, 0o755);
    // an executable fixture has to establish that it EXECUTES, and with WHICH verdict — a
    // stand-in that exited green would land the lane and measure a different section's fact
    check("fixture: the sleeping verify stand-in runs and exits RED (nothing this section does can land)",
      spawnSync("/bin/sh", ["-c", `'${SLOW_V}'`]).status === 1, SLOW_V);

    const lm = (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    const lmBranch = ((await (await get("/api/sessions")).json()) as { slots: { id: number; worktree: { branch: string } | null }[] })
      .slots.find((x) => x.id === lm.slot)?.worktree?.branch ?? "";
    writeFileSync(`${lm.cwd}/merge-view-probe.txt`, "a lane with something to land\n");
    laneGit(lm.cwd, "add", "merge-view-probe.txt");
    laneGit(lm.cwd, "commit", "-qm", "merge-view probe");
    check("fixture: the merge-view lane exists, names a branch and has a commit to land",
      lmBranch !== "" && laneGit(lm.cwd, "rev-list", "--count", `${primaryBranch}..HEAD`) === "1",
      `${lmBranch} ahead=${laneGit(lm.cwd, "rev-list", "--count", `${primaryBranch}..HEAD`)}`);

    // THE INTERRUPTED HALF, planted through the one door the server itself uses — the state file,
    // exactly as e2e/restart.ts plants a session uuid. `conflicted` is deliberately absent: the ⏸
    // guard holds only a verdict that carries an agent's resolution (server.ts#carriedFromPendingVerdict),
    // so this row is re-runnable and the same lane can serve the running half below.
    await stopSrv();
    const stPath = `${ROOT}/fleet.json`;
    const stJ = JSON.parse(readFileSync(stPath, "utf8")) as { merges?: Record<string, unknown> };
    stJ.merges = { ...(stJ.merges ?? {}), [String(lm.slot)]: { status: "interrupted", landed: false,
      branch: lmBranch, at: Date.now(),
      detail: "a merge run started here and never produced a verdict — the server was interrupted mid-run." } };
    writeFileSync(stPath, JSON.stringify(stJ, null, 2), { mode: 0o600 });
    await restartSrv({ FLEET_VERIFY_CMD: SLOW_V });

    type MergeRow = { status: string; detail: string; conflicted: string[]; at: number } | null;
    const stewRow = async (slot: number): Promise<{ merge: MergeRow } | undefined> =>
      ((await (await stewGet("/api/steward/sessions")).json()) as { slots: ({ id: number } & { merge: MergeRow })[] })
        .slots.find((x) => x.id === slot);
    const planted = (await stewRow(lm.slot))?.merge;
    check("merge view: a PERSISTED interrupted intent with no living job still reads 'interrupted'",
      planted?.status === "interrupted" && planted.detail.includes("never produced a verdict"),
      JSON.stringify(planted));

    // …and the same row while a job IS alive. The POST is deliberately not awaited first: the
    // reservation (mergeStart) is synchronous at the route's door, so the running window opens
    // before the response and this section must be able to read it there too.
    await settleForMerge(lm.slot);
    const mgP = post(`/api/slots/${lm.slot}/merge`, {});
    let running: MergeRow = null;
    let sawRunning = false;
    for (let i = 0; i < 400 && !sawRunning; i++) {
      const own = (await (await get(`/api/slots/${lm.slot}/merge`)).json()) as { running?: boolean };
      if (own.running) { sawRunning = true; running = (await stewRow(lm.slot))?.merge ?? null; break; }
      await Bun.sleep(50);
    }
    const mgJ = await mgP.then(async (r) => `${r.status} ${(await r.text()).slice(0, 160)}`);
    // the precondition as ITSELF: no live job means this section measured nothing, which is a
    // different sentence from "the view was wrong" and must never wear its words
    check("fixture: the merge job was observed in flight (the owner route's own `running`)",
      sawRunning, `merge POST → ${mgJ}`);
    check("merge view: while the job is in flight the steward view reads 'running', not the durable intent",
      running?.status === "running" && running.detail.includes("merge job is running"),
      JSON.stringify(running));
    // the digest reasons from THIS payload (server.ts#runStewardDigest passes stewardSlotsView) —
    // so the attention "slot N merge status is interrupted" is unreachable while a land runs,
    // because the word is not in the input any more
    check("merge view: the digest's own input carries no 'interrupted' for a slot that is landing",
      !JSON.stringify(running ?? {}).includes("interrupted"), JSON.stringify(running));

    const settled = await waitMerge(lm.slot);
    const after = (await stewRow(lm.slot))?.merge;
    check("merge view: once the job is gone the view is the persisted verdict again (the override is scoped to a LIVE job)",
      !!settled.last && settled.last.landed === false && after?.status === settled.last.status
        && after?.status !== "running",
      `${JSON.stringify(after)} vs ${JSON.stringify(settled.last).slice(0, 200)}`);

    await post(`/api/slots/${lm.slot}/kill`, {}); // leave the slot inventory as this module found it
    rmSync(SLOW_V, { force: true });
    await restartSrv(); // …and the suite's own verify command back on the server
  }

  // --- THE PULSE CARRIES THE MEASURED FILL, AND THE BAND (server.ts#renderStewardMessage) -------
  //     The DATA block said "Kontext-Indiz: N KB Transkript" — phase B's stand-in from before
  //     contextFill existed, and by its own rule not a percentage. A controller therefore had no
  //     way to hear its own 25/30 band from Fleet at all (notiz 76862eb3, slot 12, 2026-09-02).
  //     Three slots, three arms of the same line, one send each: measured and inside the band,
  //     measured and below it, and unmeasurable (the named KB fallback). The uuids go in through
  //     the state file — the same door e2e/restart.ts uses, and under FLEET_CMD=true the only one:
  //     a pane the server did not start as `claude` never pins a session id. ---
  {
    const pulseStPath = `${ROOT}/fleet.json`;
    const mkPulseLane = async (): Promise<{ slot: number; cwd: string }> =>
      (await (await post("/api/lanes", { repo: REPO })).json()) as { slot: number; cwd: string };
    const pIn = await mkPulseLane();    // inside the band
    const pUnder = await mkPulseLane(); // measured, below it
    const pUnk = await mkPulseLane();   // pinned, but nothing to measure
    const pulseSid = new Map<number, string>();
    await stopSrv();
    const pulseSt = JSON.parse(readFileSync(pulseStPath, "utf8")) as
      { slots?: Record<string, { sessionId?: string; model?: string }> };
    for (const l of [pIn, pUnder, pUnk]) {
      const sid = newPlantedSid();
      pulseSid.set(l.slot, sid);
      const rec = pulseSt.slots?.[String(l.slot)];
      // the SAME non-default 200k model the fill section pins, so every pct below is a hand-checked
      // number rather than one that only works against whatever FLEET_MODEL the wrapper passed
      if (rec) { rec.sessionId = sid; rec.model = ctx.plantedModel; }
    }
    writeFileSync(pulseStPath, JSON.stringify(pulseSt, null, 2), { mode: 0o600 });
    // the hourly send cap is FLEET-WIDE (10 by default) and this section spends three of it; raised
    // for its own restart only, so the cap's own checks above keep measuring the default. The
    // restart at the foot of this block takes it back off.
    await restartSrv({ FLEET_STEWARD_SENDS_PER_HOUR: "30" });

    // 30 % of the 200k window — inside the band and DELIBERATELY below the suite's migrate
    // thresholds (FLEET_MIGRATE_PCT / FLEET_LANE_MIGRATE_PCT = 44): a migrate nudge would paste
    // into the very pane this section is about to settle and measure.
    const usageLine = (used: number): string => JSON.stringify({ type: "assistant",
      timestamp: "2026-01-01T00:00:00Z", message: { usage: { input_tokens: used, output_tokens: 9_000_000 } } });
    const plantTranscript = (l: { slot: number; cwd: string }, body: string): string => {
      const dir = `${process.env.HOME}/.claude/projects/${l.cwd.replace(/[^a-zA-Z0-9]/g, "-")}`;
      mkdirSync(dir, { recursive: true });
      const file = `${dir}/${pulseSid.get(l.slot) ?? ""}.jsonl`;
      writeFileSync(file, body);
      return file;
    };
    const trIn = plantTranscript(pIn, `${usageLine(60_000)}\n`);      // 30.0 %
    const trUnder = plantTranscript(pUnder, `${usageLine(20_000)}\n`); // 10.0 %
    // 4 KiB of filler and NO usage record: pinned, so transcriptFact answers — and contextFill
    // cannot, which is the only state in which the KB line is allowed to speak.
    const trUnk = plantTranscript(pUnk, `${"x".repeat(4095)}\n`);

    type PFill = { pct: number } | null;
    const pollFill = async (slot: number, want: (f: PFill) => boolean): Promise<PFill> => {
      let f: PFill = null;
      for (let i = 0; i < 40; i++) {
        f = ((await (await get("/api/sessions")).json()) as { slots: { id: number; ctx: PFill }[] })
          .slots.find((x) => x.id === slot)?.ctx ?? null;
        if (want(f)) return f;
        await Bun.sleep(150);
      }
      return f;
    };
    const fIn = await pollFill(pIn.slot, (f) => f !== null);
    const fUnder = await pollFill(pUnder.slot, (f) => f !== null);
    const fUnk = await pollFill(pUnk.slot, () => true);
    check("fixture: the three pulse slots measure 30 % / 10 % / unmeasurable against one 200k window",
      fIn?.pct === 30 && fUnder?.pct === 10 && fUnk === null,
      `${JSON.stringify(fIn)} ${JSON.stringify(fUnder)} ${JSON.stringify(fUnk)}`);

    const PULSE_Q = "Traegt der Kontext den naechsten Schnitt noch?";
    const pulseLines = async (slot: number): Promise<{ lines: string[]; raw: string }> => {
      await settleForSteward(slot);
      const r = await stewPost("/api/steward/send", { slot, kind: "pulse", question: PULSE_Q });
      const j = (await r.json()) as { ok?: boolean; text?: string; error?: string };
      return { lines: (j.text ?? "").split("\n"), raw: `${r.status} ${JSON.stringify(j).slice(0, 200)}` };
    };

    const puIn = await pulseLines(pIn.slot);
    check("pulse: the DATA line carries the MEASURED fill, not the transcript-size stand-in",
      puIn.lines[3]?.endsWith(`· Kontext: ${fIn?.pct} %`) === true && fIn?.pct === 30, `${puIn.lines[3]} | ${puIn.raw}`);
    check("pulse: at the band the pulse says so — one fact line, and the lane's own handover rail",
      puIn.lines.length === 8 && puIn.lines[4] === "- Band: 25 % erreicht — Übergabe vorbereiten (fleet-report `handoff`, dann POST /api/self/succeed)"
      && puIn.lines[5] === `FRAGE: ${PULSE_Q}`, `${JSON.stringify(puIn.lines.slice(3, 6))} | ${puIn.raw}`);

    const puUnder = await pulseLines(pUnder.slot);
    check("pulse: below the band the number is still named and the band line is ABSENT",
      puUnder.lines.length === 7 && puUnder.lines[3]?.endsWith("· Kontext: 10 %") === true
      && puUnder.lines[4] === `FRAGE: ${PULSE_Q}` && !puUnder.lines.some((l) => l.startsWith("- Band:")),
      `${JSON.stringify(puUnder.lines.slice(3, 5))} | ${puUnder.raw}`);

    const puUnk = await pulseLines(pUnk.slot);
    check("pulse: an unmeasurable context falls back to the KB proxy BY NAME, never to an estimate",
      puUnk.lines.length === 7 && puUnk.lines[3]?.endsWith("· Kontext: unbekannt (4 KB Transkript)") === true
      && !puUnk.lines.some((l) => l.startsWith("- Band:")), `${puUnk.lines[3]} | ${puUnk.raw}`);

    for (const f of [trIn, trUnder, trUnk]) rmSync(f, { force: true });
    for (const l of [pIn, pUnder, pUnk]) await post(`/api/slots/${l.slot}/kill`, {});

    // …AND THE SECTION TAKES ITS OWN SENDS BACK OUT. Both caps are keyed by kind×SLOT NUMBER, and
    // slot numbers RECYCLE: killed above, these three become the next lanes the suite opens, and the
    // episode cap would refuse their new occupant's first pulse for ten minutes. Measured the first
    // time this section ran — e2e/steward-outcomes.ts's own pulse came back 429 "cap: 1 per kind×slot
    // per episode" on a slot number this block had used. So the rows go, exactly as the cap section
    // above drops its forged ones (same file, same reason), and the restart drops the in-memory half
    // of both caps with the process — a later module must meet the send budget this block found.
    const pulseSlots = new Set([pIn.slot, pUnder.slot, pUnk.slot]);
    for (const f of [ctx.auditPath, `${ctx.auditPath}.1`]) {
      if (!existsSync(f)) continue;
      const kept = readFileSync(f, "utf8").split("\n").filter((l) => {
        if (!l) return false;
        try {
          const r = JSON.parse(l) as { event?: string; slot?: number };
          return !(String(r.event).startsWith("steward_send") && pulseSlots.has(r.slot ?? -1));
        } catch { return true; } // a torn line is not this section's to drop
      });
      writeFileSync(f, kept.length ? `${kept.join("\n")}\n` : "");
    }
    await restartSrv();
    const leftovers = (await auditRead())
      .filter((r) => r.event.startsWith("steward_send") && pulseSlots.has(r.slot ?? -1)).length;
    check("pulse fixture: the section leaves no steward_send rows on the slot numbers it borrowed",
      leftovers === 0, `${leftovers} row(s) for slots ${[...pulseSlots].join(",")}`);
  }

  // Digest is steward-scoped, so its bounded Codex migration probe lives here rather than in
  // summary.ts. The controlled binary is the same fixture and every restart is restored before
  // steward-outcomes consumes this section's token/slot carry-over.
  const fakeCodex = `${ROOT}/fakecodex`;
  // the explicit codex-exec key: with no key the digest follows its register role, which is Claude
  // while Codex is paused (model-register.ts#HARNESS_AVAILABILITY)
  const digestCodexEnv = {
    FLEET_DIGEST_CMD: "",
    FLEET_WORKER_ROUTE_DIGEST: "codex-exec",
    FLEET_CODEX_EXEC_BIN: fakeCodex,
    FLEET_CODEX_EXEC_TIMEOUT_MS: "1500",
  };
  const codexRuns = (): number => {
    try { return readFileSync(`${ROOT}/codex-runs`, "utf8").split("\n").filter(Boolean).length; } catch { return 0; }
  };
  const digestTmpGone = (): boolean => {
    try {
      const out = readFileSync(`${ROOT}/codex-tmpout`, "utf8").trim();
      return !!out && !existsSync(dirname(out));
    } catch { return false; }
  };
  const setCodexMode = (mode: string) => Bun.write(`${ROOT}/codex-mode`, `${mode}\n`);
  try {
    await setCodexMode("digest");
    await restartSrv(digestCodexEnv);
    const codexDigestRes = await stewGet("/api/steward/digest?wait=30");
    const codexDigest = (await codexDigestRes.json()) as DigJ & { model?: string; backend?: unknown; usage?: unknown };
    const digestArgv = readFileSync(`${ROOT}/codex-argv`, "utf8").split("\n").filter(Boolean);
    const digestPrompt = readFileSync(`${ROOT}/codex-prompt`, "utf8");
    const digestSessions = (await tmuxOut("list-sessions", "-F", "#{session_name}")).out.split("\n").filter(Boolean);
    check("Codex digest preserves the steward response contract without adding backend or usage fields",
      codexDigestRes.ok && codexDigest.digestStatus === "fresh"
      && codexDigest.digest?.conditions?.["1"] === "healthy-running"
      && codexDigest.digest?.changed?.[0] === "codex digest change"
      && Array.isArray(codexDigest.digest?.attention) && codexDigest.backend === undefined && codexDigest.usage === undefined,
      `${codexDigestRes.status} ${JSON.stringify(codexDigest).slice(0, 300)}`);
    check("Codex digest pins the register model/medium/read-only/ephemeral and receives its complete marked payload only on stdin",
      digestArgv[digestArgv.indexOf("-m") + 1] === roleDefaultsFor({ status: "available" }).digestExec.id
      && digestArgv[digestArgv.indexOf("-c") + 1] === 'model_reasoning_effort=medium'
      && digestArgv[digestArgv.indexOf("-s") + 1] === "read-only" && digestArgv.includes("--ephemeral")
      && digestPrompt.includes(WORKER_CONTRACTS.digest.mark)
      && digestPrompt.includes("## prior journal record") && digestPrompt.includes("## current slots")
      && digestPrompt.includes('"conditions": {"<slotId>": "<condition>"}')
      && !digestArgv.some((a) => a.includes(WORKER_CONTRACTS.digest.mark))
      && !digestSessions.some((name) => name.startsWith("sum-")),
      `argv=${digestArgv.join(" ")} bytes=${Buffer.byteLength(digestPrompt)} sessions=${digestSessions.join(",")}`);
    check("codex worker removes its fresh tmp directory after digest success", digestTmpGone());

    await setCodexMode("malformed");
    await restartSrv(digestCodexEnv); // clears the prior success cache so the worker runs again
    const badDigestRes = await stewGet("/api/steward/digest?wait=30");
    const badDigest = (await badDigestRes.json()) as DigJ;
    check("a malformed Codex digest answer remains the caller's named failed state",
      badDigestRes.ok && badDigest.digestStatus === "failed" && badDigest.digest === null
      && badDigest.error === "worker returned no digest object",
      `${badDigestRes.status} ${JSON.stringify(badDigest).slice(0, 240)}`);
    check("codex worker removes its fresh tmp directory after malformed digest output", digestTmpGone());

    await setCodexMode("digest");
    const beforeDigestStandin = codexRuns();
    await restartSrv({ ...digestCodexEnv, FLEET_DIGEST_CMD: `${ROOT}/fakedigest` });
    const standinDigest = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
    check("FLEET_DIGEST_CMD stays ahead of the Codex route",
      standinDigest.digestStatus === "fresh" && standinDigest.digest?.changed?.[0] === "slot 1 committed"
      && codexRuns() === beforeDigestStandin,
      `${JSON.stringify(standinDigest).slice(0, 220)} codexRuns=${codexRuns()}/${beforeDigestStandin}`);

    const beforeDigestRollback = codexRuns();
    await restartSrv({ ...digestCodexEnv, FLEET_WORKER_ROUTE_DIGEST: "claude", FLEET_WORKER_HARNESS: "codex" });
    const rollbackDigest = (await (await stewGet("/api/steward/digest?wait=30")).json()) as DigJ;
    check("FLEET_WORKER_ROUTE_DIGEST=claude selects the old session lane without a Codex fallback",
      rollbackDigest.digestStatus === "failed"
      && (rollbackDigest.error ?? "").includes('harness "codex" cannot host a worker session')
      && codexRuns() === beforeDigestRollback,
      `${JSON.stringify(rollbackDigest).slice(0, 260)} codexRuns=${codexRuns()}/${beforeDigestRollback}`);
  } finally {
    await restartSrv({ PATH: `${ROOT}:${process.env.PATH ?? ""}` });
  }

  return { token: STEW, stewGet, stewPost, slot: lnStew.slot, cwd: lnStew.cwd, settleForSteward };
}
