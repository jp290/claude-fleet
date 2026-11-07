// server/machine-state.ts — step 12 "the person sees the machines' state": the pure readings
// behind the board's three machine lines (disk, backup, the last full audit). The disk numbers
// come from measureHostDiskSpace and the helper's heartbeat report; this module holds what can be
// tested without a machine: the backup status file's line format, and when a nightly audit reads
// as lapsed.

// THE BACKUP STATUS FILE. The path is the setting FLEET_BACKUP_STATUS; the writer is the owner's
// backup job, and its one line is the contract both sides share:
//   OK <date> <time> <generation> <size>     — ran, this generation, this size
//   FEHLT <date> <time> <reason>             — stopped; the reason is free text and shown as it stands
// with `ÜBERFÄLLIG` in front when the job itself considers the backup overdue. The board shows the
// line; a stopped backup (FEHLT, overdue, missing file, unreadable file, or a line that does not
// speak the format) turns the line red.
//
// A STOPPED JOB CANNOT SAY SO. The job re-stamps the file on every run (hourly), so the stamp's age
// is the proof it is running: an OK line older than BACKUP_STALE_MS (or in a file nobody has written
// for that long) is `stale` — red, "stopped since <the stamp>". A stamp that does not parse as a real
// local date and time, or lies in the future, is `malformed` — never ok.

export type BackupKind = "unset" | "missing" | "unreadable" | "malformed" | "stale" | "ok" | "fehlt" | "ueberfaellig";

export interface BackupStatusView {
  kind: BackupKind;
  red: boolean;
  line: string;          // what the board shows: the file's line, or why there is none
  when: string | null;   // the line's date+time, when the format carried one
  detail: string | null; // generation+size (ok) or the reason (fehlt)
  measuredAt: number;
}

export const BACKUP_LINE_CAP = 160;
// the job runs every hour; three hours without a fresh stamp is proof it does not run
export const BACKUP_STALE_MS = 3 * 3_600_000;
// a stamp this far ahead of the clock is skew, not proof of anything
const BACKUP_FUTURE_SLACK_MS = 10 * 60_000;

// "2026-11-07 14:49" as the local time it names, or null when it is not a real date and time
export function stampMs(when: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(when);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const t = new Date(y, mo - 1, d, h, mi);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d || t.getHours() !== h || t.getMinutes() !== mi) return null;
  return t.getTime();
}

export function parseBackupLine(raw: string): { kind: "ok" | "fehlt" | "ueberfaellig"; when: string; detail: string } | null {
  let line = raw.trim();
  let overdue = false;
  if (line.startsWith("ÜBERFÄLLIG")) {
    overdue = true;
    const rest = line.slice("ÜBERFÄLLIG".length).trim();
    // the mark alone upgrades nothing — the rest must still be a line the format speaks
    if (!rest) return null;
    line = rest;
  }
  const parts = line.split(/\s+/);
  const word = parts[0];
  if (word === "OK") {
    if (parts.length !== 5) return null;
    return { kind: overdue ? "ueberfaellig" : "ok", when: `${parts[1]} ${parts[2]}`, detail: `${parts[3]} ${parts[4]}` };
  }
  if (word === "FEHLT") {
    if (parts.length < 4) return null;
    return { kind: overdue ? "ueberfaellig" : "fehlt", when: `${parts[1]} ${parts[2]}`, detail: parts.slice(3).join(" ") };
  }
  return null;
}

export function readBackupStatus(path: string | undefined, now: number,
  read: (path: string) => string, mtimeOf?: (path: string) => number): BackupStatusView {
  if (!path)
    return { kind: "unset", red: false, line: "no backup status path set (FLEET_BACKUP_STATUS)", when: null, detail: null, measuredAt: now };
  let text: string;
  try {
    text = read(path);
  } catch (e) {
    const missing = (e as { code?: string }).code === "ENOENT";
    return { kind: missing ? "missing" : "unreadable", red: true,
      line: missing ? "the backup status file is missing" : "the backup status file cannot be read",
      when: null, detail: null, measuredAt: now };
  }
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  const parsed = parseBackupLine(first);
  if (!parsed)
    return { kind: "malformed", red: true, line: first.trim().slice(0, BACKUP_LINE_CAP), when: null, detail: null, measuredAt: now };
  const shown = first.trim().slice(0, BACKUP_LINE_CAP);
  // FEHLT / ÜBERFÄLLIG are the running job's own word and stay red as they stand
  if (parsed.kind !== "ok")
    return { kind: parsed.kind, red: true, line: shown, when: parsed.when, detail: parsed.detail, measuredAt: now };
  const stamp = stampMs(parsed.when);
  if (stamp === null || stamp > now + BACKUP_FUTURE_SLACK_MS)
    return { kind: "malformed", red: true, line: shown, when: null, detail: null, measuredAt: now };
  let fileAt: number | null = null;
  try { fileAt = mtimeOf ? mtimeOf(path) : null; } catch { /* no file age: the stamp alone speaks */ }
  if (now - stamp > BACKUP_STALE_MS || (fileAt !== null && now - fileAt > BACKUP_STALE_MS))
    return { kind: "stale", red: true, line: shown, when: parsed.when, detail: parsed.detail, measuredAt: now };
  return { kind: "ok", red: false, line: shown, when: parsed.when, detail: parsed.detail, measuredAt: now };
}

// THE NIGHTLY TESTS (the board's third line). The full run — the one with the dom unit and its
// mutants — is the nightly; it runs only when it is DUE: the clock queues it once a night, per repo,
// and only if the repo's main moved since the last nightly (server.ts#auditClockTick). So a day
// without a new main has no nightly, and that is not a stop. The line is red exactly when something
// stopped: the clock queued a night's run and none was measured after it (LAPSED), or the newest
// measured one came back red / without a result. Otherwise it says when the last one measured, and —
// when the clock found main unchanged — that nothing changed since. One line per audited repo, so no
// repo's green stands over another's red.
export const NIGHTLY_LAPSE_GRACE_MS = 4 * 3_600_000; // the queue's wait for a helper plus the run's own ~25 minutes

export interface NightlyRepoInput {
  repo: string;                 // the repo's path; the view shows its basename
  row: { at: number; result: string; checks?: { ran: number; failed: number } | null } | null; // its newest nightly row
  queuedAt: number | null;      // when the clock last queued this repo's nightly (null: never in this run of the server)
  unchangedAt: number | null;   // when the clock last found main equal to the newest nightly's tip
}
export interface NightlyAuditView {
  repo: string;
  at: number | null;    // the newest nightly row's time, or null when none has run
  result: "green" | "red" | "unknown" | "not-applicable" | null;
  checks: number | null;
  lapsed: boolean;      // a night's run was queued and none was measured after it
  unchanged: boolean;   // the clock found main unchanged since that row: no new nightly was due
  red: boolean;
}
export interface NightlyAuditsView {
  clockRuns: boolean;   // this deployment runs the nightly clock at all
  nightlyAt: string;    // "HH:MM"
  repos: NightlyAuditView[];
  red: boolean;         // any repo's line is red
}

export function nightlyAuditsView(args: {
  repos: NightlyRepoInput[];
  clockRuns: boolean;
  now: number;
  nightlyAt: { h: number; m: number };
}): NightlyAuditsView {
  const { repos, clockRuns, now, nightlyAt } = args;
  const views = repos.map((r): NightlyAuditView => {
    const lapsed = r.queuedAt !== null && (r.row === null || r.row.at < r.queuedAt) && now >= r.queuedAt + NIGHTLY_LAPSE_GRACE_MS;
    const result = r.row === null ? null
      : r.row.result === "green" || r.row.result === "red" || r.row.result === "unknown" || r.row.result === "not-applicable"
        ? r.row.result : "unknown";
    const unchanged = r.row !== null && r.unchangedAt !== null && r.unchangedAt >= r.row.at;
    return { repo: r.repo.split("/").filter(Boolean).pop() ?? r.repo, at: r.row?.at ?? null, result,
      checks: r.row?.checks ? r.row.checks.ran : null, lapsed, unchanged,
      red: lapsed || result === "red" || result === "unknown" };
  });
  return { clockRuns, repos: views, red: views.some((v) => v.red),
    nightlyAt: `${String(nightlyAt.h).padStart(2, "0")}:${String(nightlyAt.m).padStart(2, "0")}` };
}

// The newest nightly row of each repo, from the audit trail's lines (the board's third line at boot).
// Read line by line, newest first: a torn or unreadable line is skipped and never costs the rows
// before it — a torn last line used to hide every nightly, and the board started with no row at all.
export function newestNightlyPerRepo<R extends { repo: string; trigger?: string }>(
  lines: string[], valid: (raw: unknown) => R | null, canon: (repo: string) => string): Map<string, R> {
  const out = new Map<string, R>();
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const r = valid(JSON.parse(lines[i]));
      if (r && r.trigger === "nightly" && !out.has(canon(r.repo))) out.set(canon(r.repo), r);
    } catch { /* an unreadable line is skipped */ }
  }
  return out;
}
