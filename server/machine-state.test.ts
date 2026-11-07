import { describe, expect, test } from "bun:test";
import { BACKUP_STALE_MS, newestNightlyPerRepo, nightlyAuditsView, parseBackupLine, readBackupStatus } from "./machine-state";

// step 12 "the person sees the machines' state": the pure readings behind the board's three lines.
// The status file's line format is the contract the backup writer and the board share:
// `OK <date> <time> <generation> <size>` or `FEHLT <date> <time> <reason>`, with `ÜBERFÄLLIG` in
// front when overdue. Nothing here invents a verdict the file did not write.

describe("the backup status line format", () => {
  test("an OK line carries when and detail", () => {
    const p = parseBackupLine("OK 2026-11-12 03:40 gen-42 1.2G");
    expect(p).toEqual({ kind: "ok", when: "2026-11-12 03:40", detail: "gen-42 1.2G" });
  });
  test("a FEHLT line carries when and the whole reason, whatever its length", () => {
    const p = parseBackupLine("FEHLT 2026-11-12 03:40  disk full on the target");
    expect(p).toEqual({ kind: "fehlt", when: "2026-11-12 03:40", detail: "disk full on the target" });
  });
  test("an overdue line keeps the ÜBERFÄLLIG mark and parses as ok/fehlt under it", () => {
    expect(parseBackupLine("ÜBERFÄLLIG OK 2026-11-10 03:40 gen-40 1.2G"))
      .toEqual({ kind: "ueberfaellig", when: "2026-11-10 03:40", detail: "gen-40 1.2G" });
    expect(parseBackupLine("ÜBERFÄLLIG  FEHLT 2026-11-10 03:40 no space"))
      .toEqual({ kind: "ueberfaellig", when: "2026-11-10 03:40", detail: "no space" });
  });
  test("an OK line with missing parts, an unknown word, or an empty line is no reading", () => {
    expect(parseBackupLine("OK 2026-11-12 03:40 gen-42")).toBeNull();
    expect(parseBackupLine("2026-11-12 03:40 gen-42 1.2G")).toBeNull();
    expect(parseBackupLine("GUT 2026-11-12 03:40 gen-42 1.2G")).toBeNull();
    expect(parseBackupLine("")).toBeNull();
  });
  test("ÜBERFÄLLIG alone is no reading — the mark never upgrades garbage", () => {
    expect(parseBackupLine("ÜBERFÄLLIG")).toBeNull();
    expect(parseBackupLine("ÜBERFÄLLIG 2026-11-10")).toBeNull();
  });
});

describe("reading the status file the setting names", () => {
  // the status lines below are dated 2026-11-12 03:40 — "now" is 20 minutes later, local time, like the job's own clock
  const NOW = new Date(2026, 10, 12, 4, 0).getTime();
  test("no path set: not red — an unconfigured board is not a stopped backup", () => {
    const v = readBackupStatus(undefined, NOW, () => "OK 2026-11-12 03:40 gen-42 1.2G");
    expect(v.kind).toBe("unset");
    expect(v.red).toBe(false);
  });
  test("an OK line is not red", () => {
    const v = readBackupStatus("/x/backup.status", NOW, () => "OK 2026-11-12 03:40 gen-42 1.2G\n");
    expect(v.kind).toBe("ok");
    expect(v.red).toBe(false);
    expect(v.when).toBe("2026-11-12 03:40");
    expect(v.detail).toBe("gen-42 1.2G");
  });
  test("the file holds one line; blank lines around it are not a second reading", () => {
    const v = readBackupStatus("/x", NOW, () => "\nFEHLT 2026-11-12 03:40 no space\n");
    expect(v.kind).toBe("fehlt");
    expect(v.red).toBe(true);
  });
  test("a missing file turns the line red, an unreadable one too — and they are told apart", () => {
    const gone = (): string => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
    const denied = (): string => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); };
    expect(readBackupStatus("/x", NOW, gone).kind).toBe("missing");
    expect(readBackupStatus("/x", NOW, gone).red).toBe(true);
    expect(readBackupStatus("/x", NOW, denied).kind).toBe("unreadable");
    expect(readBackupStatus("/x", NOW, denied).red).toBe(true);
  });
  test("a line the format does not speak is red and shown capped, never parsed into a verdict", () => {
    const v = readBackupStatus("/x", NOW, () => `OK 2026-11-12 03:40 ${"x".repeat(500)}`);
    expect(v.kind).toBe("malformed");
    expect(v.red).toBe(true);
    expect(v.line.length).toBeLessThanOrEqual(160);
  });
  test("an overdue line is red and keeps the when/detail under the mark", () => {
    const v = readBackupStatus("/x", NOW, () => "ÜBERFÄLLIG OK 2026-11-10 03:40 gen-40 1.2G");
    expect(v.kind).toBe("ueberfaellig");
    expect(v.red).toBe(true);
    expect(v.when).toBe("2026-11-10 03:40");
  });
});

describe("a backup job that stopped cannot say so — the stamp's age says it (D1)", () => {
  const NOW = new Date(2026, 10, 7, 15, 0).getTime();
  const at = (h: number, m: number, d = 7): string => `2026-11-${String(d).padStart(2, "0")} ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const read = (text: string, mtime?: number) => readBackupStatus("/x", NOW, () => text, mtime === undefined ? undefined : () => mtime);
  test("an OK line from this hour is ok, not red", () => {
    const v = read(`OK ${at(14, 49)} 2026-11-07_1259.tar.zst.age 398.7MiB`);
    expect(v.kind).toBe("ok");
    expect(v.red).toBe(false);
  });
  test("an OK line older than the job's rhythm allows is red and says since when", () => {
    expect(BACKUP_STALE_MS).toBe(3 * 3_600_000);
    for (const text of [`OK 2026-10-01 03:00 g.age 398.7MiB`, `OK ${at(14, 49, 5)} g.age 398.7MiB`, `OK 1999-01-01 00:00 g 1MiB`]) {
      const v = read(text);
      expect(v.kind).toBe("stale");
      expect(v.red).toBe(true);
      expect(v.when).toBe(text.slice(3, 19));
    }
    expect(read(`OK ${at(11, 59)} g 1MiB`).kind).toBe("stale");
    expect(read(`OK ${at(12, 1)} g 1MiB`).kind).toBe("ok");
  });
  test("an OK line whose date and time do not parse is red and unreadable, never ok", () => {
    for (const text of ["OK foo bar baz qux", "OK 2026-13-45 99:99 g 1MiB", "OK 2026-02-30 10:00 g 1MiB", "OK 11/07/2026 14:49 g 1MiB"]) {
      const v = read(text);
      expect(v.kind).toBe("malformed");
      expect(v.red).toBe(true);
    }
  });
  test("a stamp in the future is no proof of a running job", () => {
    const v = read(`OK ${at(18, 0)} g 1MiB`);
    expect(v.kind).toBe("malformed");
    expect(v.red).toBe(true);
  });
  test("the file's own age counts too: a fresh stamp over a file nobody has written for hours is stopped", () => {
    expect(read(`OK ${at(14, 49)} g 1MiB`, NOW - 10 * 60_000).kind).toBe("ok");
    const v = read(`OK ${at(14, 49)} g 1MiB`, NOW - 5 * 3_600_000);
    expect(v.kind).toBe("stale");
    expect(v.red).toBe(true);
  });
  test("a FEHLT or overdue line stays the job's own word, whatever its age", () => {
    expect(read(`FEHLT ${at(14, 49)} no space`).kind).toBe("fehlt");
    expect(read(`ÜBERFÄLLIG OK ${at(14, 49)} g 1MiB`).kind).toBe("ueberfaellig");
  });
});

describe("the nightly tests line: red only when something stopped (D2, D3)", () => {
  const NIGHTLY = { h: 2, m: 0 };
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  // 2026-11-07 15:00 local; tonight's slot was 02:00 the same day
  const NOW = new Date(2026, 10, 7, 15, 0).getTime();
  const SLOT = new Date(2026, 10, 7, 2, 0).getTime();
  const green = (at: number) => ({ at, result: "green", checks: { ran: 3633, failed: 0 } });
  const view = (repos: Parameters<typeof nightlyAuditsView>[0]["repos"], clockRuns = true, now = NOW) =>
    nightlyAuditsView({ repos, clockRuns, now, nightlyAt: NIGHTLY });
  test("a day without a new main needs no nightly: yesterday's green row, no run queued tonight, is not red and says nothing changed", () => {
    const v = view([{ repo: "/r/claude-fleet", row: green(SLOT - DAY + 30 * 60_000), queuedAt: null, unchangedAt: SLOT }]);
    expect(v.repos[0]).toMatchObject({ repo: "claude-fleet", lapsed: false, red: false, unchanged: true, result: "green", checks: 3633 });
    expect(v.red).toBe(false);
  });
  test("a nightly was due (queued) and none was measured after it: lapsed and red once the grace is over", () => {
    const row = green(SLOT - DAY + 30 * 60_000);
    const late = view([{ repo: "/r/a", row, queuedAt: SLOT + 60_000, unchangedAt: null }]);
    expect(late.repos[0]).toMatchObject({ lapsed: true, red: true });
    expect(late.red).toBe(true);
    const early = view([{ repo: "/r/a", row, queuedAt: SLOT + 60_000, unchangedAt: null }], true, SLOT + HOUR);
    expect(early.repos[0]).toMatchObject({ lapsed: false, red: false });
  });
  test("a row measured after the queueing clears the lapse, however late it landed", () => {
    const v = view([{ repo: "/r/a", row: green(SLOT + 3 * HOUR), queuedAt: SLOT + 60_000, unchangedAt: null }]);
    expect(v.repos[0]).toMatchObject({ lapsed: false, red: false });
  });
  test("a night that was queued and never measured stays lapsed on later days, when main does not move to queue it again", () => {
    const v = view([{ repo: "/r/a", row: null, queuedAt: SLOT - 2 * DAY, unchangedAt: null }]);
    expect(v.repos[0]).toMatchObject({ lapsed: true, red: true, at: null });
  });
  test("a red or unknown result is red without a lapse", () => {
    for (const result of ["red", "unknown"]) {
      const v = view([{ repo: "/r/a", row: { at: SLOT + 60_000, result }, queuedAt: SLOT, unchangedAt: null }]);
      expect(v.repos[0]).toMatchObject({ red: true, lapsed: false });
    }
  });
  test("nothing queued, nothing measured, no clock: neutral — no repo line, not red (a deployment without the nightly clock has none to miss)", () => {
    const v = view([], false);
    expect(v).toMatchObject({ clockRuns: false, repos: [], red: false });
  });
  test("a repo the clock knows but never queued yet is a quiet line, not a lapse", () => {
    const v = view([{ repo: "/r/a", row: null, queuedAt: null, unchangedAt: null }]);
    expect(v.repos[0]).toMatchObject({ result: null, lapsed: false, red: false });
  });
  test("one line per repo: a red repo is not hidden behind another's later green", () => {
    const v = view([
      { repo: "/r/a", row: { at: SLOT + 10 * 60_000, result: "red" }, queuedAt: SLOT, unchangedAt: null },
      { repo: "/r/b", row: green(SLOT + 40 * 60_000), queuedAt: SLOT, unchangedAt: null },
      { repo: "/r/c", row: null, queuedAt: SLOT, unchangedAt: null },
    ]);
    expect(v.repos.map((x) => [x.repo, x.red])).toEqual([["a", true], ["b", false], ["c", true]]);
    expect(v.red).toBe(true);
  });
  test("it carries the schedule as HH:MM", () => {
    expect(view([]).nightlyAt).toBe("02:00");
  });
});

describe("the nightly rows at boot, from the audit trail (D6)", () => {
  const row = (repo: string, at: number, trigger = "nightly") => JSON.stringify({ repo, at, trigger, result: "green" });
  const parse = (raw: unknown) => (raw && typeof raw === "object" && "repo" in raw ? raw as { repo: string; at: number; trigger?: string } : null);
  const canon = (repo: string) => repo;
  test("the newest nightly of each repo, whatever rows of other kinds lie after it", () => {
    const lines = [row("/a", 1), row("/b", 2), row("/a", 3), row("/a", 4, "land"), row("/b", 5, "land")];
    const m = newestNightlyPerRepo(lines, parse, canon);
    expect([...m].map(([k, r]) => [k, r.at]).sort()).toEqual([["/a", 3], ["/b", 2]]);
  });
  test("a torn last line of the trail does not lose the nightly rows before it", () => {
    const lines = [row("/a", 1), row("/b", 2), '{"repo":"/a","at":9,"trig'];
    const m = newestNightlyPerRepo(lines, parse, canon);
    expect([...m].map(([k, r]) => [k, r.at]).sort()).toEqual([["/a", 1], ["/b", 2]]);
  });
  test("a line that parses but is no audit row is skipped, not trusted", () => {
    const m = newestNightlyPerRepo(["42", "null", row("/a", 1)], parse, canon);
    expect([...m].map(([k]) => k)).toEqual(["/a"]);
  });
});
