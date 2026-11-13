// WHO SAT LAST ON A FREE PLACE (server/zuletzt-am-platz.ts, src/zuletzt.ts): a free place names the seat that sat there last, shows
// what it ended with, and can start it again when that makes sense. Two halves:
//   · run(): this instance. An end writes the record; a planted occupant with its conversation is named after a Fleet restart; a seat's
//     pass gets the 409 that names the missing right at all three doors; the owner reads the conversation (only the occupant's own file)
//     and starts it again on the same session id in the same place; the line is gone while a seat sits there, replaced after a new
//     open and its end, and gone after the window.
//   · e2e/zuletzt-dom.ts: the same in a real browser, driven by e2e/dom.ts.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { BASE, check, get, post, restartSrv, ROOT, stopSrv, until } from "./harness";

type Row = { id: number; cwd: string | null; label: string | null; openedAt?: number; lastSeat?: { name: string; endedAt: number } };
const rows = async (): Promise<Row[]> => ((await (await get("/api/sessions")).json()) as { slots: Row[] }).slots;
const rowOf = async (slot: number): Promise<Row | undefined> => (await rows()).find((r) => r.id === slot);
const fleetJson = () => JSON.parse(readFileSync(`${ROOT}/fleet.json`, "utf8")) as { slots: Record<string, { sessionId?: string | null; selfToken?: string; cwd?: string }> };

export async function run(): Promise<void> {
  const HOUR = 3_600_000;
  const free = (await rows()).filter((r) => r.id >= 9 && r.id <= 16 && !r.cwd).map((r) => r.id);
  check("last seat — PROBE: three free places for the probe", free.length >= 3, JSON.stringify(free));
  if (free.length < 3) return;
  const [A, OLD, YOUNG] = free as [number, number, number];
  const scratch = realpathSync(mkdtempSync(`${tmpdir()}/fleet-e2e-zuletzt-`));
  const projects = `${scratch}/projects`, cwd = `${scratch}/seat`, other = `${scratch}/other`;
  mkdirSync(cwd, { recursive: true }); mkdirSync(other, { recursive: true });
  const dir = `${projects}/${cwd.replace(/[^a-zA-Z0-9]/g, "-")}`;
  mkdirSync(dir, { recursive: true });
  try {
    // 1 · AN END WRITES THE RECORD: a seat opened and ended here names itself on its free place, by its label
    const opened = await post(`/api/slots/${A}/open`, { cwd: other, label: "Zuletzt Probe" });
    check("last seat: a seat opens on the probe place", opened.ok, `${opened.status} ${await opened.clone().text()}`);
    const at = (await rowOf(A))?.openedAt ?? 0;
    const killed = await post(`/api/slots/${A}/kill`, {});
    const after = await rowOf(A);
    const hist = readFileSync(`${ROOT}/start-historie.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const ende = hist.find((r) => r.art === "nachtrag" && r.slot === A && r.openedAt === at && r.ende) as { ende?: { why?: string; label?: string } } | undefined;
    check("last seat: its end is written to its start row, and its free place names it by its label right after the kill",
      killed.ok && after?.cwd === null && after?.lastSeat?.name === "Zuletzt Probe" && Math.abs((after?.lastSeat?.endedAt ?? 0) - Date.now()) < 60_000
        && ende?.ende?.label === "Zuletzt Probe" && typeof ende?.ende?.why === "string",
      JSON.stringify({ killed: killed.status, after, ende }));

    // 2 · A PLANTED OCCUPANT WITH ITS CONVERSATION, read after a restart: the start history is the one record, so the line survives it
    const sid = crypto.randomUUID(), decoy = crypto.randomUUID(), now = Date.now();
    const line = (type: "user" | "assistant", text: string, extra: Record<string, unknown> = {}) => `${JSON.stringify({ type, cwd, sessionId: sid,
      timestamp: new Date(now - 2 * HOUR).toISOString(), message: { role: type, content: [{ type: "text", text }], ...extra } })}\n`;
    writeFileSync(`${dir}/${sid}.jsonl`, line("user", "What stood at the end of this seat?")
      + line("assistant", "The last answer of the planted seat.", { model: "claude-opus-5-5", usage: { input_tokens: 2000, cache_creation_input_tokens: 0, cache_read_input_tokens: 180_000, output_tokens: 40 } }));
    // a neighbour's newer file in the same folder: no door may hand it out as this seat's conversation
    writeFileSync(`${dir}/${decoy}.jsonl`, `${JSON.stringify({ type: "user", cwd, sessionId: decoy, timestamp: new Date().toISOString(),
      message: { role: "user", content: [{ type: "text", text: "a NEIGHBOUR's conversation" }] } })}\n`);
    await stopSrv();
    // each planted row is its place's NEWEST start (openedAt after now): an earlier probe of the same run may have ended a seat there
    const start = (slot: number, openedAt: number, endedAt: number, label: string, sessionId: string | null) =>
      `${JSON.stringify({ art: "start", slot, openedAt, at: openedAt, cwd, label: null, harness: "claude", model: "claude-opus-5-5", effort: null })}\n`
      + `${JSON.stringify({ art: "nachtrag", slot, openedAt, ende: { at: endedAt, why: "owner", label, sessionId, permissionMode: null } })}\n`;
    // the planted seat was opened by another seat: a start again must bring its opener back
    const opener = { slot: 1, openedAt: 4242, cwd: other, linie: "0123456789abcdef01234567" };
    appendFileSync(`${ROOT}/start-historie.jsonl`, start(A, now + 1, now - HOUR, "Super Probe", sid)
      + start(OLD, now + 2, now - 25 * HOUR, "Too old", sid) + start(YOUNG, now + 3, now - 23 * HOUR, "Still here", null));
    appendFileSync(`${ROOT}/start-historie.jsonl`, `${JSON.stringify({ art: "nachtrag", slot: A, openedAt: now + 1, openedBy: opener })}\n`);
    await restartSrv({ FLEET_CLAUDE_PROJECTS_DIR: projects });
    const back = await until(async () => (await rowOf(A))?.lastSeat?.name === "Super Probe", { timeoutMs: 10_000, what: "the planted last seat after the restart" }).catch(() => false);
    const [rA, rOld, rYoung] = [await rowOf(A), await rowOf(OLD), await rowOf(YOUNG)];
    check("last seat: after a Fleet restart the place names the newest occupant from the start history; the window is 24 h — 23 h ago stays, 25 h ago is gone",
      !!back && rA?.lastSeat?.name === "Super Probe" && rYoung?.lastSeat?.name === "Still here" && rOld?.lastSeat === undefined,
      JSON.stringify({ rA, rOld, rYoung }));

    // 3 · A SEAT'S PASS GETS THE 409 THAT NAMES THE MISSING RIGHT, at each door, alone or beside nothing else
    const seat = Object.values(fleetJson().slots).find((s) => s.cwd && s.selfToken);
    const self = async (path: string, method = "GET") => {
      const r = await fetch(BASE + path, { method, headers: { "x-fleet-self-token": seat?.selfToken ?? "", ...(method === "POST" ? { "content-type": "application/json" } : {}) },
        ...(method === "POST" ? { body: "{}" } : {}) });
      return { status: r.status, body: await r.json().catch(() => null) as { error?: string; missingRight?: string } | null };
    };
    const refusals = [await self(`/api/slots/${A}/last-seat`), await self(`/api/slots/${A}/last-seat/transcript`), await self(`/api/slots/${A}/last-seat/resume`, "POST")];
    check("last seat: a seat's pass gets 409 at the info, the conversation and the start again door, naming the missing right, and no transcript",
      !!seat && refusals.every((r) => r.status === 409 && r.body?.missingRight === "owner" && (r.body.error ?? "").startsWith("missing right")
        && !JSON.stringify(r.body).includes("planted seat")),
      JSON.stringify(refusals));
    check("last seat: the place is still free after the refused start again", (await rowOf(A))?.cwd === null, "");

    // 4 · THE OWNER READS IT — only this occupant's own file — and sees the price of a start again
    const info = await (await get(`/api/slots/${A}/last-seat`)).json() as { name?: string; tokens?: number | null; cache?: string; resume?: { ok: boolean; reason?: string } };
    check("last seat: the owner's info names it, its size in tokens and that its cache is cold, and allows a start again",
      info.name === "Super Probe" && typeof info.tokens === "number" && info.tokens > 100_000 && info.cache === "cold" && info.resume?.ok === true,
      JSON.stringify(info));
    const tr = await (await get(`/api/slots/${A}/last-seat/transcript?after=0`)).json() as { entries?: { blocks: { text: string }[] }[]; source?: string | null };
    const texts = (tr.entries ?? []).flatMap((e) => e.blocks.map((b) => b.text)).join(" | ");
    check("last seat: the owner's read shows this occupant's conversation and nothing of the neighbour's newer file",
      (tr.source ?? "").startsWith(sid) && texts.includes("The last answer of the planted seat.") && !texts.includes("NEIGHBOUR"),
      `${tr.source} ${texts.slice(0, 200)}`);
    const tooOld = await get(`/api/slots/${OLD}/last-seat`);
    check("last seat: after the window the door knows nobody on that place either", tooOld.status === 404, String(tooOld.status));
    const noSid = await (await get(`/api/slots/${YOUNG}/last-seat`)).json() as { resume?: { ok: boolean; reason?: string } };
    check("last seat: an occupant without a known conversation is named but not offered a start again, with the reason",
      noSid.resume?.ok === false && (noSid.resume.reason ?? "").includes("conversation"), JSON.stringify(noSid));

    // 5 · START AGAIN: the same conversation, resumed in the same place; while a seat sits there the line is gone
    const res = await post(`/api/slots/${A}/last-seat/resume`, {});
    const rb = await res.json() as { ok?: boolean; resumed?: string | null; error?: string };
    const live = await rowOf(A);
    const pinned = fleetJson().slots[String(A)]?.sessionId ?? null;
    const by = (fleetJson().slots[String(A)] as { openedBy?: { slot?: number; linie?: string } | null } | undefined)?.openedBy ?? null;
    check("last seat: the started-again seat has its opener back, as it was before its end (not the owner)",
      by?.slot === opener.slot && by?.linie === opener.linie, JSON.stringify(by));
    check("last seat: the owner's start again opens the same place in its folder on the same conversation (session id resumed)",
      res.ok && rb.resumed === sid && live?.cwd === cwd && pinned === sid && live?.label === "Super Probe",
      JSON.stringify({ status: res.status, rb, live: { cwd: live?.cwd, label: live?.label }, pinned }));
    check("last seat: while a seat sits on the place there is no line, and the door knows nobody",
      live?.lastSeat === undefined && (await get(`/api/slots/${A}/last-seat`)).status === 404, JSON.stringify(live?.lastSeat));

    // 6 · A NEW OPEN THERE REPLACES IT: end the resumed seat, open another one, end that — the place names the newer one only
    await post(`/api/slots/${A}/kill`, {});
    await post(`/api/slots/${A}/open`, { cwd: other, label: "The next one" });
    const during = await rowOf(A);
    await post(`/api/slots/${A}/kill`, {});
    const last = await rowOf(A);
    check("last seat: after a new open there the old line is gone, and once that seat ends the place names it instead",
      during?.lastSeat === undefined && last?.lastSeat?.name === "The next one", JSON.stringify({ during: during?.lastSeat, last: last?.lastSeat }));
  } finally {
    for (const s of [A, OLD, YOUNG]) if ((await rowOf(s))?.cwd) await post(`/api/slots/${s}/kill`, {});
    await restartSrv();
    rmSync(scratch, { recursive: true, force: true });
  }
}
