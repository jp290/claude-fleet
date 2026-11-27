// Process and output hygiene, lifted out of server.ts unchanged: the byte-capped retention every
// captured run log passes through, and the depth-bounded process-tree kill that both the verify
// gate and the post-land audit escalate with. Neither has anything to do with the callers' own
// budgets (VERIFY_OUT_CAP, POSTLAND_AUDIT_OUT_CAP, HELPER_TAIL_CAP, DEPLOY_OUT_CAP stay with them).
// A leaf like every other module here: node/bun globals and nothing else, never server.ts.

// --- what a capped run log must still be able to SAY -------------------------------------------
// Both places that store a command's output (this gate's `verify.out` and the post-land audit
// row's `out`) used to build `out + err` and keep the last N *chars*. Measured cost of that on the
// only two RED audit rows on record (2026-07-26, data-audit-2026-07-27 item 6): 4096 chars kept,
// 33 result lines, ALL of them PASS, plus the trailing "6 FAILURES". The suite prints `FAIL <name>`
// interleaved among ~860 checks and only the COUNT at the end, so a tail-slice keeps the 4% that
// says nothing — WHICH checks failed on that run is unrecoverable from any artifact. The same
// defect sat on the verify gate, where a red run that cannot name its failing check is worse.
// So retention here is signal-first, not position-first:
//   · stdout and stderr are kept as SEPARATE labelled sections. Concatenate-then-tail-slice let a
//     chatty stderr silently displace the entire stdout verdict, and nothing enforces a quiet
//     stderr — a stderr flood is exactly what a broken run produces.
//   · inside a section the failure-shaped lines are taken FIRST (newest first, at most half the
//     budget), then the tail — a verdict/summary lives at the end. Gaps are MARKED, never closed
//     silently: a reader must be able to tell a whole log from a retained window.
//   · the budget is counted in BYTES, which is what the comments always claimed (String.length is
//     UTF-16 code units), and every cut lands on a line or a UTF-8 sequence boundary, so a blind
//     slice can no longer split a surrogate pair.
const FAIL_LINE = /\b(FAIL|FAILED|FAILURES?|ERROR|AssertionError|not ok)\b|^\s*(✗|✘|×|error:)/;
// the prefix of e2e/repair-evidence.ts#EVIDENCE_PREFIX (a server file imports nothing from e2e/; ci/repair-proof.test.ts
// runs that file's line through retainRunOutput, so the two cannot drift apart unnoticed)
const EVIDENCE_LINE = /^repair-evidence \{/;
const ELIDE_COST = 32; // an "… [N lines elided]" marker, charged up front so markers cannot bust the cap
const STDERR_MARK = "--- stderr ---";
const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();
export const byteLen = (s: string): number => utf8.encode(s).length;
// last `budget` BYTES of s, rewound off any continuation byte (0b10xxxxxx) so the cut never lands
// inside a multi-byte sequence — the only place a raw byte slice is still used
function tailBytes(s: string, budget: number): string {
  if (budget <= 0) return "";
  const b = utf8.encode(s);
  if (b.length <= budget) return s;
  let start = b.length - budget;
  while (start < b.length && (b[start]! & 0xc0) === 0x80) start++;
  return utf8Dec.decode(b.subarray(start));
}
function retainSection(text: string, budget: number): string {
  if (budget <= 0) return "";
  if (byteLen(text) <= budget) return text;
  const lines = text.split("\n");
  const cost = lines.map((l) => byteLen(l) + 1); // +1: the newline that rejoins it
  const keep = new Set<number>();
  let used = ELIDE_COST; // the one gap the tail always leaves under the failure lines
  const take = (i: number, reserveGap: boolean): boolean => {
    if (keep.has(i)) return true;
    if (used + cost[i]! + (reserveGap ? ELIDE_COST : 0) > budget) return false;
    keep.add(i);
    used += cost[i]! + (reserveGap ? ELIDE_COST : 0);
    return true;
  };
  const half = Math.floor(budget / 2);
  // the run's own evidence line first (e2e/repair-evidence.ts): a red needle probe names its gone needles in it, the
  // merge check reads them back out of this row, and in a 4-shard row the red shard's section comes first, where
  // neither the FAIL pass nor the tail reaches it. Inside the same half the FAIL lines share.
  for (let i = lines.length - 1; i >= 0; i--)
    if (EVIDENCE_LINE.test(lines[i]!) && used + cost[i]! + ELIDE_COST <= half) take(i, true);
  for (let i = lines.length - 1; i >= 0 && used < half; i--) if (FAIL_LINE.test(lines[i]!)) take(i, true);
  for (let i = lines.length - 1; i >= 0; i--) if (!take(i, false)) break;
  const idx = [...keep].sort((a, b) => a - b);
  if (!idx.length) return tailBytes(text, budget); // one line longer than the whole budget
  const elide = (n: number): string => `… [${n} line${n === 1 ? "" : "s"} elided]`;
  const parts: string[] = [];
  let prev = -1;
  for (const i of idx) {
    if (i > prev + 1) parts.push(elide(i - prev - 1));
    parts.push(lines[i]!);
    prev = i;
  }
  if (prev < lines.length - 1) parts.push(elide(lines.length - 1 - prev));
  return parts.join("\n");
}
// The one retention both capture sites use. Returns a single string (the stored field stays a
// string), but stdout and stderr are separated by a marker line instead of run together.
export function retainRunOutput(out: string, err: string, cap: number): string {
  if (!err.trim()) return retainSection(out, cap);
  if (!out.trim()) return retainSection(err, cap);
  const budget = Math.max(0, cap - byteLen(STDERR_MARK) - 2);
  // stderr gets a QUARTER of the budget unless it is smaller; whatever stdout does not use flows
  // back to it. The asymmetry is the point: the verdict is on stdout.
  const errBudget = Math.min(byteLen(err), Math.max(Math.floor(budget / 4), Math.min(256, budget)));
  const keptOut = retainSection(out, budget - errBudget);
  const keptErr = retainSection(err, budget - byteLen(keptOut));
  return `${keptOut}\n${STDERR_MARK}\n${keptErr}`;
}

// A signal sent to the process this server spawned reaches THAT process and nothing under it —
// and on Linux that process is not the verify chain. `sh -c "<one simple command>"` is EXEC'd by
// macOS's /bin/sh (bash's last-command optimisation) but FORKED by dash, so the staffel in fire()
// below was terminating a shell with the whole chain still running underneath it, holding the
// inherited stdout pipe open. Measured 2026-08-30 on the Debian 13 workhorse: a gate whose wait
// budget expired after 5 000 ms returned at 30 015 ms — the stand-in's own exit — which is exactly
// the "server blocked on an answer it has promised never to use" that the staffel exists to end.
//
// The descendants are collected BEFORE the parent is signalled: an orphan reparents to init and
// `pgrep -P` can no longer name it. Depth-bounded and pid-deduped — this walks the tree of a
// process we have already decided to kill, never the machine.
const KILL_TREE_MAX_DEPTH = 8;
export async function descendantPids(root: number): Promise<ProcessIdentity[]> {
  const found: number[] = [];
  let level = [root];
  for (let depth = 0; depth < KILL_TREE_MAX_DEPTH && level.length > 0; depth++) {
    const next: number[] = [];
    for (const pid of level) {
      const g = Bun.spawn(["pgrep", "-P", String(pid)], { stdout: "pipe", stderr: "ignore" });
      const out = await new Response(g.stdout).text();
      await g.exited;
      for (const line of out.split("\n")) {
        const kid = Number(line.trim());
        if (kid > 0 && kid !== root && !found.includes(kid)) { found.push(kid); next.push(kid); }
      }
    }
    level = next;
  }
  // each one as the process it is now, so a later stage can tell it from a stranger under the same number; a pid that ended
  // between the walk and this read is gone already and drops out
  const ids = await identitiesOf(found);
  return found.flatMap((pid) => ids.get(pid) ?? []);
}
// The pid list a staffel signals is taken ONCE, by its FIRST stage, and both stages then signal
// that same list. Re-walking at the SIGKILL stage finds nothing: the parent is already gone by
// then and its children have reparented to init, where `pgrep -P <dead parent>` can no longer name
// them. That is not hypothetical — a chain that IGNORES the term (`trap '' TERM`, the shape a real
// gate has while blocked in `wait`) survived the whole staffel that way, which is the very case
// the escalation exists for.
// Each stage signals only the pids that still carry the start they had at the walk (maengel 438): the SIGKILL stage comes
// seconds after the term, a process of the list that ended in between has freed its number, and under load the counter can
// hand it on. The start alone, not the program: a chain's shells exec their commands between the stages, which keeps pid and
// start and changes the program, and a stranger under the same number AND the same start second would need the counter to
// come round within one second. The root is the server's own child: Bun reaps it itself and signals it only while it runs.
export async function killProcessTree(
  p: { pid: number; kill(sig?: number): void }, sig: number, tree: Promise<ProcessIdentity[]>,
): Promise<void> {
  const kids = await tree;
  const now = kids.length ? await identitiesOf(kids.map((k) => k.pid)) : new Map<number, ProcessIdentity>();
  try { p.kill(sig); } catch { /* already gone */ }
  for (const kid of kids) {
    if (now.get(kid.pid)?.birth !== kid.birth) continue;
    try { process.kill(kid.pid, sig); } catch { /* already gone */ }
  }
}

// --- a process by more than its number --------------------------------------------------------
// A pid is only a number: once its process has ended and been reaped, the next process may get it, and under load the counter
// wraps within minutes (26.11.: about 14 000 pids in 30 s on the Mac, where it wraps at 99 999). A kill by a number kept over
// time can then end a stranger, a seat's pane included (maengel 438). The identity is the pid with its start time and its
// program, read by `ps` as server.ts#processBirthFingerprint reads the start (LC_ALL=C, so the English names hold). The
// program name, never the command line: a pane's command line carries its credentials. Between the check and the kill lie a
// few milliseconds, too short for the counter to come round to the same number again.
export interface ProcessIdentity { pid: number; birth: string; comm: string }
const LSTART = String.raw`([A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4})`;
const BIRTH_RE = new RegExp(`^${LSTART} +(\\S.*)$`);
const PID_BIRTH_RE = new RegExp(`^\\s*(\\d+) +${LSTART} +(\\S.*)$`);
export function processIdentity(pid: number): ProcessIdentity | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  let p: ReturnType<typeof Bun.spawnSync>;
  try { p = Bun.spawnSync(["ps", "-o", "lstart=", "-o", "comm=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" }, stdout: "pipe", stderr: "ignore" }); }
  catch { return null; }
  if (p.exitCode !== 0) return null;
  const m = BIRTH_RE.exec(new TextDecoder().decode(p.stdout).trim());
  return m ? { pid, birth: m[1]!.replace(/\s+/g, " "), comm: m[2]!.trim() } : null;
}
/** Does the pid still name the process that was recorded? */
export function isSameProcess(id: ProcessIdentity | null): boolean {
  if (!id) return false;
  const now = processIdentity(id.pid);
  return now !== null && now.birth === id.birth && now.comm === id.comm;
}
/** Sends `sig` only to the process recorded: a pid that now names another process, or none, is left alone. True when it sent. */
export function killIfSame(id: ProcessIdentity | null, sig: NodeJS.Signals | number): boolean {
  if (!id || !isSameProcess(id)) return false;
  try { process.kill(id.pid, sig); return true; } catch { return false; }
}
/** The identities of many pids in one `ps` call, without blocking: a pid that names no process now is missing from the map. */
export async function identitiesOf(pids: number[]): Promise<Map<number, ProcessIdentity>> {
  const ids = new Map<number, ProcessIdentity>();
  const want = pids.filter((pid) => Number.isInteger(pid) && pid > 0);
  if (!want.length) return ids;
  let out = "";
  try {
    const p = Bun.spawn(["ps", "-o", "pid=", "-o", "lstart=", "-o", "comm=", "-p", want.join(",")], { env: { ...process.env, LC_ALL: "C" }, stdout: "pipe", stderr: "ignore" });
    out = await new Response(p.stdout).text();
    await p.exited;
  } catch { return ids; }
  for (const line of out.split("\n")) {
    const m = PID_BIRTH_RE.exec(line);
    const pid = m ? Number(m[1]) : 0;
    if (m && want.includes(pid)) ids.set(pid, { pid, birth: m[2]!.replace(/\s+/g, " "), comm: m[3]!.trim() });
  }
  return ids;
}
