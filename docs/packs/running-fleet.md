# Running Fleet

Read this before you land, deploy, judge a red audit, touch the helper, or act on a live session or test
instance. It covers how these acts work here and the traps that have cost real time.

Fleet runs on the machine you are working on. A land, a deploy or a kill reaches every session on it, so each of
these acts has one door, and the door tells you when it refuses. Use the door, read its answer, and act once.

## Landing

- **The merge check runs against the entry's base.** The land door compares your check with the board entry's
  `chargeBase` (the tip of the last land, else the entry's base, else main), as text. A check against a resolved
  `main` SHA counts as stale and the land answers 409, and so does one run with a short SHA of the right commit.
  Read the field with `./ctl.sh get /api/branches` and pass exactly that value as `--base`, or let the board door
  `POST /api/branches/check {repo, branch}` do it: it computes the base itself, answers 202, and the verdict
  comes as a line in `<git-common-dir>/merge-checks.jsonl`, which the land door reads, and as a git note under
  `refs/notes/merge-check`. `repo` in the land and check bodies is the checkout's path;
  a bare repo name answers 400 `not a directory`. A branch session has a self door there:
  `POST /api/self/branches/check` starts the check of its own branch and computes the base itself (another branch
  answers 403). A repair stays the owner's door: `POST /api/branches/check { repair: true }`; the self door answers it 409.
- **Wait for the verdict by its tip, not by the clock.** A check takes minutes and the file keeps every earlier
  line of the same branch. The verdict for your check is the line whose `tip` is the branch tip you checked and
  whose `main` is the main it ran against; a wake-up after a fixed time reads the line before it.
- **A flake no longer holds a land; a real red still does.** When the check's run is red, it re-runs what went red twice
  on the same candidate tree, each time in the company it was red in (the unit tests as they ran, a red e2e job whole); both green
  makes the check green, and its row (`flakes`), its `why`, its note and the card name each such test as a flake, a defect
  of the test for the repair list. Any red in a re-run, a time limit, a red outside a test (pins, tsc, build, install) or
  more than ten red tests: red as before. The land's answer and its record carry `flakes`. The shard a flake was in
  seals red, so the audit after the land runs it again.
- **The check replays commits, not merges.** `ci/merge-check.ts#candidateOf` sets the branch's commits one by one
  onto main and skips merge commits (`--no-merges`), so a conflict you resolved in a merge of main comes back at
  the commit that caused it. Before its first land, rebase a branch onto main instead.
- **After a land, the branch grows from the landed tip.** `chargeBase` becomes the tip that landed. A branch reset
  or rebased onto main since no longer holds that tip, and land and check answer 409 "Branch seit der letzten
  Charge umgeschrieben" (`server/branch-land.ts#chargeRewritten`); no door resets the base. Merge the landed tip
  back in; a commit on top or a merge of main leaves the 409, because the squash put only its tree on main. If the
  charge conflicts with main, merging main in does not help the check (it skips the merge): rebuild the charge as a
  merge of the landed tip with main, plus one commit on top that carries the finished tree. The land squashes by default (land form `squash`), so only the finished tree counts.
- **Main moves under a long branch.** A brief for a branch that will take more than an hour says it: rebase before
  the check, and renumber your rows in the defect list if main took those numbers. A brief's list of tests is what a builder
  runs, so it names `server/*.test.ts` whole; a list of neighbours let a false red through to a check that cost 24 minutes.
- **A red main lands only a proved repair.** While the last audit is red, the land door refuses every check that
  wasn't run as a repair, even a green one. The owner's door starts one as a repair:
  `POST /api/branches/check { repo, branch, repair: true }`. The check then has to prove it, and the proof is its
  own: it reads the red audit's failing checks (`post-land-audits.jsonl`, `fails`) and looks in the candidate tree
  for the files that name those checks literally (`ci/repair-proof.ts`). A branch that changes other files is not
  a repair — its row says `repair: false` and why, and it stays unmergeable. A fix on the product side (a page, a
  door) proves itself only when it touches the file that names the check as well; otherwise the owner judges the
  audit himself. `bun ci/merge-check.ts <branch> --base main --repair` is the same check by hand. Every other
  branch waits for the next green audit, and a landed repair carries `repair` in its land record.
- **The board door runs the checkout's runner, not the branch's.** `POST /api/branches/check` starts
  `<repo>/ci/merge-check.ts` from the checkout the body names. A branch that changes the runner is checked from its
  own worktree, `bun ci/merge-check.ts <branch> --base main`, or its first check runs the old runner. The
  cut-function pre-check (below) is part of that script, so the first check of a change to it runs without it.
- **A dirty main checkout refuses a land.** The land ends with a fast-forward of the main checkout, and an
  uncommitted edit to a file the land touches stops it: the branch land door answers 409 `main wurde nicht bewegt: …`
  with git's own list of the files (`server/branch-land.ts`, `server.ts#advanceIntegration`); a lane's merge says
  `dirty-main` and names up to five paths (`server.ts#dirtyMainStop`). Only the overlap counts. Commit an edit in the main checkout right away.
- **Commit doc analysis on main before a branch touches the same docs.** A branch starts from committed HEAD and
  doesn't see uncommitted work in the main checkout; a land over it loses that work without a conflict.
- **The merge check runs only what the footprint owes; the audit runs everything.** A change that alters a
  behaviour (a door that now answers 409) can pass its check and turn the audit red where another module pins the
  old answer. Before a land that changes a door, grep `e2e/` for the old answer. One module runs locally with
  `FLEET_E2E_MODULES=<a,b> ./e2e-isolated.sh` (the module names are in `e2e/ctx.ts#SHARD_UNITS`).
  `./e2e-isolated.sh` takes no arguments: `--modules` is ignored and the whole suite runs; only `FLEET_E2E_MODULES`
  selects. A run you start by hand refuses with exit 3 (`NOT started — CI is busy`) while a check or an audit runs on
  this machine, and a second suite of the same seat waits for the first and refuses after a while (`ci/ci-busy.sh`): start it
  again when they end. A merge
  check that starts during a helper audit waits for it. A full audit on a helper also runs the unit tests of the merge
  check's `local` job (the unit `unit-suite`, in the plan only with `FLEET_E2E_UNIT_SUITE=1`, which the daemon sets from
  the audit's scope); `./ctl.sh audits` then shows `unit tests N ran/M failed` on its row, counted in its checks.
- **A weight in the shard table reshuffles the whole plan.** `e2e/ctx.ts#SHARD_UNITS` is split greedily by
  `seconds`, so one changed weight can move a dozen units to another shard and run modules in a new order in the
  same instance. Before you commit a weight, diff `shardPlan` old against new and name the modules that now run
  before one that counts the instance's absolute state.
- **Gate fixtures cut `server.ts` as text.** `e2e/gate-schnitte.ts` slices `openSlot`, `ensureSlot`, `respawnInPlace`,
  `respawnLost`, `rebindLaneAnchors` and the succession closure `=> openSlot(...)` out of the source and runs them
  in a scope of its own; `fleet-e2e-harness.ts` imports and runs them. A new slot map, a new `carried*` variable or
  any new name that `ensureSlot`, `openSlot` or
  the closure calls belongs in that scope too (a missing one has cost three check runs), and the
  closure must not contain `"),\n"` before its end, because the cut stops there. `./e2e-claude-gate.sh` runs these
  fixtures, and the merge check runs it as its job `gate`; on a red there, read that job's log for the fixture.
  The same cut happens in about twenty more files (`rg -l 'new Function\(' e2e server ci`; `e2e/history.ts`
  and `e2e/context-plan.ts` among them), which the check runs in its other jobs: a new name called
  inside a cut function needs its stub there as well. Local tests and pins stay green on such a name, and only the
  helper's gate shows it.
- **`bun ci/schnitte-vorprobe.ts` runs the cuts that need no instance, in about 3 seconds, before you report.** It covers the gate
  fixtures (`paneAgentAt`, the first model turn, `openSlot`'s spawn, `ensureSlot`/`openSlot` permissions; they live in
  `e2e/gate-schnitte.ts`), `e2e/api-stall.ts`, `e2e/context-plan.ts` with `e2e/context-borrow.ts`, the instance-free parts of
  `e2e/history.ts`, `e2e/host-hygiene.ts` and `e2e/slots.ts` (perf marks), `e2e/lanes-lifecycle.ts#workplacesChecks`
  (through `e2e/workplaces-schnitt.ts`), `e2e/pins.ts`, and every `server/*.test.ts` and `ci/*.test.ts` that cuts
  text. It prints `fail <cut>: <claim>`; a name a cut function calls without a stub shows as `ReferenceError: <name> is not
  defined`, and the stub goes into the fixture the line names. Exit 1 is red, 3 means it could not run and checked nothing. The
  merge check runs the same script first, on the candidate's tree, before it pushes the candidate or starts a job: red there is a
  verdict in seconds, the big jobs do not run, and the row's `fails` carry the lines. It runs against the `node_modules` of the checkout
  that holds them: a candidate whose `package.json` or `bun.lock` differs from that checkout's gets "not run" naming the file (the big
  jobs install anew), never red. Red means a claim is false, nothing else: a claim named in `e2e/quarantine.json` is listed as
  `quar` and not counted, a child that ends at its limit or by a signal makes the whole run "not run" (exit 3), and bun's directory leads the
  `PATH` whatever shell started the server (the tool folders `~/.local/bin`, `~/.bun/bin` and the Homebrew ones follow at the end). A run that ends before its closing line `schnitte-vorprobe green|red`, or whose temp is not writable, is "not run" too. A cut in a file this list does not name
  (`e2e/tasks.ts`, `e2e/programs.ts`, the rest of `e2e/lanes-lifecycle.ts` and of `e2e/slots.ts` …) sits between calls to a booted
  instance and is covered only by its unit: run it with `FLEET_E2E_MODULES=<name> ./e2e-isolated.sh`, or leave it to the check.
- **Land under a quiet host.** Lands die at the verify budget once the load average climbs past about 30 and pass
  below 20; the owner set the line at a 5-minute load under 25. Before you land into a busy host, find orphaned
  suite leftovers first (a parent wrapper that is gone, a tmux server nobody uses) and end them by PID or socket,
  never by name pattern, and never touch a test instance. Between 20 and 25, name the load driver in your report:
  a finite job such as a measurement is fine, leftovers are not. `./ctl.sh merges` must show nothing in flight.
- **Braces in every refspec.** The shell here is zsh, which reads `$SHA:refs/...` as a history modifier and eats
  the `:r`. Write `"${SHA}:refs/heads/x"` and `"${SHA}:path"`, and after a push to the hub confirm with
  `git ls-remote <hub> refs/heads/main`.
- **A land check stands on this machine, because only here lies the list.** `server/land-pruefung.ts` reads the step main
  would take in Fleet's own repo, at every land and already at the check door, and answers 409 with `file:line:column`, never
  the word. It refuses a word from `~/.config/claude-fleet/namen.json` when the land raises that word's number (`ersetzen`,
  `entscheiden`, `umsetzen.entfernen`; not `bleibt`, and no entry with `landFrei`), and a new dated owner quotation in a file the publication carries
  (`server/veroeffentlichung.ts#istPositiv`). Old lines don't count, moved ones neither. Take it out, commit and check again;
  a commit text counts when it reaches main, so reword the commit.
- **When the land check itself is wrong, you get out without the owner.** Write
  `~/.config/claude-fleet/land-pruefung-aus.json` with `{ "bis": "<ISO time, at most 24 h after you write it>", "warum": "<what
  is wrong, at least 10 characters>" }`. Every land reads it, with no restart. A wrong file does not count, and the refusal says
  why. Under a valid one, the door you called says so in its answer (`landPruefung`), and every land writes the audit row
  `land_pruefung_aus`. The board shows nothing, so tell the orchestrator you set it, and delete the file once the fix is deployed.
  It is not for a word you would rather keep: that goes to the orchestrator, who keeps the list.
- **A landed branch ends by itself, and comes back in three steps.** Once nothing has been added since its land and
  no session, open point or ignored upload holds it, the server stops its test instance (unless someone is looking)
  and removes its worktree, git branch and board entry (`server/branch-ende.ts`). To bring one back:
  1. Run `git branch <branch> refs/fleet/ended/<branch>` in the repo.
  2. Put it on the board with `POST /api/branches` `{ repo, name, branch }`. `branch` is required: without it the
     door makes a second branch `branch/<slug>-xxxx` and leaves the old one without an entry.
  3. Write its notepad back with `POST /api/branches/note` `{ repo, branch, text, rev }`. `text` is `record.text` from
     that branch's line in `<state dir>/branch-ends.jsonl`; `rev` is the one step 2 answered (0), not `record.rev`,
     which answers 409.

  Its lands do not come back, so a restored branch ends again only after its next land.

### When the land door refuses

A 409 from `POST /api/self/branches/land` means nothing landed. Its `error` names the reason; act on it, then land
again. Never retry the same land unchanged.

- **No green check on this tip, a check against another base, or main moved since** (`kein Merge-Check`, `prüfte
  gegen`, `weitergelaufen`, `neu prüfen`): check again (`POST /api/self/branches/check`), wait until
  `GET /api/self/branch` shows a verdict for this very tip, then land.
- **The check is not mergeable** (`nicht mergebar`): fix the failing checks it names in a new commit and check
  again. While the last audit is red, only a proved repair lands.
- **Nobody has seen this tip** (`noch kein „passt“`, `„passt“ gilt`): the owner, or the seat that opened you, says
  „passt“ on a tip; every new commit needs a new one. Tell that seat (`POST /api/self/messages`) which tip waits,
  and wait. No check was read yet: say of yours only what `GET /api/self/branch` shows.
- **Rewritten since the last land** (`umgeschrieben`): the tip you last landed is not in your history. Read it as `tip`
  of the last entry in `lands` (`GET /api/self/branch`), not `sha`, and merge it in: `git merge -s ours <tip>` if
  main already gave you its changes. A commit on top or a merge of main leaves the 409.
- **Nothing to merge** (`nichts zu mergen`): no commit since the last land. Commit your work, or report it is on main.
- **Main did not move** (`main wurde nicht bewegt`): the fast-forward failed. Check again; if git names files in
  main's checkout, report the error.
- **A land check names `file:line:column`**: take that word or quotation out, commit, check again.
- **Another land is running** (`gerade eine Charge`): wait a minute and land again.
- **No check command** (`no check command`): propose one with `POST /api/self/repo-check { cmd }`.

The same refusal twice means your act does not fix it: report the `error` and your tip to the seat that opened you.

## Deploying

- **Trigger a deploy once.** `POST /api/deploy` answers 202 with `stage: "restarting"` on success; the verdict
  comes with the next boot at `GET /api/deploys` (`ok`, `hitTarget`). A loop that waits for a 200 deploys again
  and again. Stop on every answer and read it. A 409 is a refusal at `stage: "preflight"`, and its `reason` names
  the blocker: a deploy already building or in flight, a land, audit, succession or founding in flight, an
  unreadable HEAD, or a tip not audited yet (then `next` says what to do). A failed build is a 500 at
  `stage: "build"`, and the running server is untouched. Act on the reason; a loop over any 409 can wait forever.
- **An unaudited tip doesn't wait for the night.** With helper audits, the full audit after a land waits for a
  quiet window or the nightly run (`server.ts#AUDIT_QUIET_MS`, `#AUDIT_NIGHTLY_AT`). The deploy door doesn't wait:
  it goes out on the youngest green-audited ancestor's word when every land since then passed the full gate
  (`unaudited: gate-only`, `server.ts#deployGateOnlyOf`), and otherwise answers 409; either way it queues the tip's
  full audit at once (`server.ts#deployAuditOf`). A direct commit or a land that ran only the docs or source gate
  breaks that chain, and the deploy then waits for the tip's own audit. A red tip without a verdict queues
  nothing: judge it first.
- **Check the helper's claims yourself.** The server refuses a deploy while a local audit, a land or a succession
  is in flight, but it does not see a helper that has just claimed the shards of a waiting audit. In the same
  command as the deploy, read `./ctl.sh audits --last 1` (the `live:` line must say idle) and the tail of
  `audit.jsonl` for a `helper_claim` without a later `helper_result`. On a hit, don't fire.
- **Never end srv by hand.** The deploy door checks lands, audits, successions and foundings first
  (`server.ts#deployBlocker`); killing the srv tmux session checks nothing and ends a running land without a
  verdict.
- **`ok: null` at `GET /api/deploys` is never a pass.** The next boot writes the verdict; null means it couldn't be
  established, for example after a restart outside the deploy door.
- **A change to `watchdog.sh` takes effect only when the watchdog service restarts.** The running loop doesn't
  reread its file, and a deploy restarts srv, not the watchdog. Restarting the service leaves a running srv
  alone; its label is in the personal pack `this-machine`. The orchestrator reads it; a free seat carries it when the person names it at its open, through its predecessor's `einrichten`, or as a gift to its line (`POST /api/self/gaben`); a lane, a MAIN and a seat on another provider never reach it (`server/datengrenze.ts#persoenlicheAusleiheFehlt`).
- **A deploy resets every pane's idle clock.** The boot stamps each slot's last output with the boot time, because
  unknown is never permission (`server.ts`, `boot-slot-rehydration`). Evidence that hangs on an idle window is
  gone after a deploy; ask the seats that measure one before you deploy.

## Judging red audits

- **The same failure in two audits in a row gets a repair now, not another verdict.**
- **Check a green audit by its `ms` and its PASS lines, not by the word.** `checks.ran: 0` with `result: green`
  measured nothing, and zero PASS lines mean it crashed or never started; only `ms` tells the two apart.
- **An audit runs under a longer path than a merge check.** On the helper an audit shard works under
  `/var/lib/fleet-helper/work/run-…/tmp`, a merge check under `~/ci/runs/…`, so a test whose screen depends on the
  path's length (a prompt that wraps) can be red only in the audit. Rerun it with `TMPDIR` as long as the audit's
  before you call it a flake (tmux-locale, 24.10.).
- **A red seen only in the nightly is reproduced by rebuilding its shard.** Ask `e2e/ctx.ts#shardPlan(n, skip, domMutants, unitSuite)` which units that shard held (the nightly plans with the DOM mutants and, from 27.11., the unit suite on), then run exactly those on this Mac: `FLEET_E2E_SHARD=1/1` with `FLEET_E2E_SKIP_UNITS` naming every other unit (and `FLEET_E2E_DOM_MUTANTS=1` or `FLEET_E2E_UNIT_SUITE=1` where the shard had them). The summary repair of 12.11. found its cause that way.

A red audit without a verdict stays with the owner, and he wants out of that loop. The orchestrator judges it
through her own door, `POST /api/self/post-land-audits/adjudicate {at, verdict, note}` (`at` is the audit row's
`at`; the note has room for the evidence: the check's name, the rerun's line, the fix SHA). The row names her slot
as `by`. Every other session gets a 409 there; a MAIN raises attention instead. The owner door,
`POST /api/post-land-audits/adjudicate`, stamps `by: "owner"`: a verdict typed there with the owner credential
reads as his.

- A reading subagent builds the history per failing check from `post-land-audits.jsonl` and
  `audit-adjudications.jsonl`: green again later, a fix commit, name still in the tree, a known flake family. You
  read the deviations from the owner's precedent and post each line.
- **Only the owner's `flake` carries.** For 14 days a flake verdict from the owner door applies itself to every
  later red with the same single signature (`server.ts#carryFlakeReading`), so a flake there without a proven
  cause hides a return. A verdict through the orchestrator's door never carries; each red needs its own. Either
  way, intermittent red without fix and cause is `unknowable`; `stale-test` where the owner already judged that
  signature so; mixed rows are `real`.
- A repair candidate goes to a lane as material, not as a verdict.

## The helper

- **An audit waits at least four hours after the last full one, and never by day.** `server.ts#auditCadenceOf` holds a land's audit
  until the last measured full audit is `AUDIT_QUIET_MS` (4 h) old, and a quiet run never starts inside
  `AUDIT_QUIET_DAY` (08–22 local by default), so it may wait for the evening or the nightly run; `./ctl.sh status`
  names the hold. A deploy releases its tip's audit at once by itself; the orchestrator or a MAIN releases one at once
  with `POST /api/self/repos/audit-tip` (any other seat gets 409).
- **A daemon update drains the helper.** `POST /api/helper/devices/<id>/update` lets nothing else start until
  `running` is 0, then restarts the daemon. Queue it when `./ctl.sh merges` is empty, best right after a green
  audit, and bundle setting changes into one update, because they take effect only on restart. Watch
  `helperDevices[].daemonSha` on `/api/sessions` until it shows the target.
- **Read the audit state, don't wait for it.** On a helper-only audit deployment a waiting audit never runs on the
  Mac, and an audit that only the new daemon may claim can't go idle before the update. "First idle, then update"
  deadlocks there.
- Facts about this machine's helper, its address, waking and power, are local knowledge,
  in the personal pack `this-machine`.

## Acting on live sessions and instances

- **An overloaded Mac is the overload guard's, not yours** (`server/ueberlast.ts`, `server.ts#tickUeberlast`; its
  lines start `[ueberlast]` in `server.log`, its rows are `ueberlast` in `audit.jsonl`). Above load5 25 or swap 85 % for
  2 min it sends one report to the seats holding the right `host.relieve` (the owner grants it, for the person's own
  agent): the largest seat's process tree, the orphaned headless browsers, and a door call per step. That seat chooses
  at `POST /api/self/ueberlast {schritt: bitten|waisen|beenden|keiner, slot?}`, and Fleet executes; `beenden` only while
  load5 is over 40 and swap over 85 % for 3 min. The guard acts alone only when nobody can answer: no awake holder, or
  no answer in 10 min (then it asks the seat and ends the orphans), or
  above load5 40 and swap 85 % with the server unanswering or in a restart loop for 3 min (then it also ends the test
  runs of the largest seat: the trees of Bash calls that hold a headless browser or a test runner). A seat's agent and
  pane, a server its call started itself (through `npm run` or `bun run` too; one a test runner or a browser's
  driver started goes with its run), and MCP servers stay. The ended seat learns what ended and how to start it
  again. Under the same load the watchdog waits longer: 300 s more grace after a respawn, and 20 unanswered probes
  instead of 3 (memory over its line still 3; `watchdog.sh`, THE HOST UNDER LOAD). Thresholds are `FLEET_UEBERLAST_*` and `FLEET_WATCHDOG_*` settings;
  `FLEET_UEBERLAST=off` turns the guard off. Don't end another seat's processes yourself: the classifier refuses it.
- **Never `git checkout --` or `git reset` in another seat's worktree.** Finished uncommitted work is the normal
  state of a working branch, and either command deletes it. Probe with `git stash push -- <file>` and `stash pop`,
  or on a copy.
- **A watch message is a server predicate, not the seat's report.** It says the seat looks done (idle, clean,
  ahead); read the pane before you act on it. Pass `idleSec: 0`: the doors default it to 60, and a working seat
  that lands and closes never sits idle for 60 s (`ctl.sh watch` sets 0 itself). Acknowledge events with
  `./ctl.sh events --ack`, because each unacknowledged one holds
  delivery budget.
- **Read the session's own brief first.** Before `POST /api/slots/<n>/model` or any other act on a session that
  isn't yours, read its pane for younger owner words. The owner credential carries no speaker, so your act looks
  like his, and a brief he gave that session beats your record of his policy. If they disagree, the question goes
  to him.
- **A lane that waits hours on its MAIN may wait on an unsent line.** Read the MAIN's input line, the `❯` between
  the two rules at the bottom. A pasted delivery that was never sent goes out with one Enter. An occupied composer
  blocks every delivery, your own included: `grep -c 'composer occupied' server.log`, and check your own line.
- **Write to a seat through the mailbox, as its counterpart.** Who you may write is in your start brief under „Works with“;
  a refused send answers 409 with the rules and the seats you may write now. The orchestrator writes a seat the rules do not
  name only as a reply, with `replyTo` on a message from its current occupant.
  After the target seat hands over, the door decides. As its branch counterpart, address the new `openedAt` or
  leave it out (that names the session in the slot now); the old one answers a 409 about unbound sessions, which
  points the wrong way. As the orchestrator replying with `replyTo`, keep the `openedAt` the parent came from: the
  successor holds its predecessor's address, and the new one answers 409 "replyTo names no message addressed to
  this sender".
- **Let two seats talk directly with an edge, when they ask and a pi or Codex seat stands at one end.** Two Claude
  seats without a standing role need none. A round through you costs them an hour; an edge lets
  two plain sessions write each other, both ways, until a time: `POST /api/self/kanten {"between": [<a>, <b>],
  "why": "…", "minutes": 60}` (without `minutes` an hour, at most a day). It frees writing and nothing else, and
  only between sessions you may write yourself, never a lane or a MAIN. Both hear it in one sentence with its end,
  and the board shows `↔ <slot>` on both rows. `GET /api/self/kanten` lists every edge with every message it let
  through: read it before you judge what the two agreed. `DELETE /api/self/kanten/<id>` closes one early.
- **Acknowledge a message once you have acted on it.** `POST /api/self/messages/<id>/read` marks it. The unread
  list is what you and your successor read as open work (`./state.sh --brief`, line `own-messages`), and dozens
  of unacknowledged messages hide the one that matters. An unacknowledged message also comes back: the postfach
  types every unread message again into the pane of a new session in the slot, your successor or you after
  `/clear`.
- **Reply in one call.** `./ctl.sh reply <id> <file|-> --log <plan.md>` sends to the message's sender with `replyTo`, marks it read and appends one line to your log; an id prefix is enough.
- **A seat in auto mode can stall on a question.** After three classifier denials in a row, or twenty in a
  session, Claude Code pauses auto mode and asks a human (code.claude.com/docs/en/permission-modes, "When auto
  mode falls back"); Fleet shows only a `lastOutput` that keeps aging. Before you call a quiet seat dead, read
  the bottom of its pane (`capture-pane -p` on tmux session `s<slot>`, on Fleet's tmux socket). A test that
  needs a permission prompt runs in manual mode (`--permission-mode default`): there the prompt is the mode's,
  not a classifier's call.
- **Set a test instance's TTL at `up`.** `./testinstanz.sh up --ttl <min>` is the only place the expiry is set;
  `refresh` and `fixtures` leave it and no command extends it. A re-up builds a new instance with new fixtures and a
  new token (unless `FLEET_TI_TOKEN` carries the old one), and `./testinstanz.sh fixtures` replants only the standard
  fixtures; what was set by hand, only the session that did it knows. A branch that waits for the owner's look the next morning needs a TTL that covers the
  wait.
- **A real test seat lives only as long as its instance.** It ends with the instance's expiry, and every claim made
  after that reads red "seat idle", which looks like a defect in the work. Check the time left before a run that uses
  one. The machine holds two real seats across all instances, so a checker's brief says which seats already stand.
- **A real test seat writes the person's own settings.** Its `/model` and `/effort` go to `~/.claude/settings.json`,
  and the instance doesn't fence that, so a plain `claude` started meanwhile gets the test's model. A brief with such
  rows says so: read the value before the run and set it back after.
- **A race is measured through the path the person's key really takes.** A driver that presses with `tmux send-keys`
  skips the board's way in (`server.ts`, `s.inputChain`), so what it finds or misses says nothing about their key. Press
  through the board's socket.
- **Stop a test instance through its door.** `./testinstanz.sh down` refuses while a connection is open, because
  an open connection is somebody looking, most likely the owner's tab. Never kill one by tmux socket or PID. Age and
  the fact that no lane needs it don't prove nobody looks.

## The public copy

- **A tool cleans Fleet's history for the public copy, and you leave it as it is.** `tools/veroeffentlichung.ts` sits in
  the repository, under `tools/`. It clones `--quelle <repo>`, rewrites the clone with the lists of the local binding,
  read from `~/.config/claude-fleet` (`server/bindung.ts#BINDUNG_DIR`, or `--bindung <dir>`), scans before and after
  and writes a report; `--weiter` goes on rewriting when the scan before it finds a known secret or a private key,
  `--repack` adds a bounded full repack, `--ohne-bauen` skips build and tests on the copy. Only `refs/heads/main` and the
  tags the binding releases go into the copy. The scan after reads contents (binary blobs by their text parts),
  messages, identities and paths; whatever is left that may not stay stops the run with exit 2, and only a clean run
  writes `<target>/freigabe.json`. The lists stay on this machine: nothing from them goes into a commit, a
  report or a message.
- **A push leaves only toward the hub or the helper.** The pre-push hook `tools/git-hooks/pre-push` (installed with
  `bun tools/git-hooks/installieren.ts`, which never overwrites a foreign pre-push hook) refuses every other target,
  except from a cleaned copy whose `freigabe.json` names each pushed ref with exactly the pushed value. The tool puts
  the same hook into every copy it builds. Another target is the owner's word in this repo's own config
  (`fleet.pushtor.erlaubt`), and only the owner sets it. The hook guards against accidents, not against intent: when it
  refuses your push, stop and ask the owner.
- **Probe the cleaning on one commit before you ask for a push, about 45 seconds.** `git clone --depth 1` your branch,
  name the branch `main` in the clone (`git branch -m main`; the tool reads `refs/heads/main`), run the tool on it, then
  `git -C <target>/mirror.git grep -c "Zitat entf" main -- README.md docs/packs docs/start docs/self-api.md`. It must
  print nothing. A hit is a passage where the cleaning cut a quotation of the owner, and a stranger or her agent reads
  a gap there. Rewrite the passage in your own words (a quoted word as reported speech, an API's form in backticks),
  commit and probe again.
- **A normal push adds to the public history and never rewrites it.** `vorlauf.py` (in the orchestrator's folder
  `veroeffentlichung/paket-lauf-10/`, its header names the arguments) puts each cleaned commit since the public head
  on top of that head, and `scan-neu.py` scans the new range for secrets and for the names of the binding. The push is
  the owner's.
- **`tsc` runs in a worktree.** The main checkout has no TypeScript installed. After `bun install --frozen-lockfile`
  run `./node_modules/.bin/tsc -p . --noEmit`.
- **A worktree whose `node_modules` is a symlink checks main in the DOM rig.** `e2e/dom.ts` takes its source from the
  symlink's real path, which is the main checkout. Install in the worktree when a DOM verdict must be about your branch.

## Reading state without leaking

- **Where things stand in one call.** `./ctl.sh status` prints seats, merge checks, lands, the audit, helpers and unread messages one line each (`--full` adds the message texts); what it cannot read says UNKNOWN.

- **Print named fields only.** A pane's command line exports its self credential, so `ps` with arguments and any
  `grep` over them prints tokens, cut or not. Search processes with `pgrep -x <name>` or `ps -eo pid,etime,comm`,
  and take their origin from `lsof -a -p <pid> -d cwd -Fn`. Read JSON by the field you chose beforehand and skip
  every key with `token` or `secret` in its name.
- **Prove a leak with a request.** The served directory of a file server is in its `--directory` argument, not its
  cwd. Before you report one as exposing the checkout, request a sensitive path and look for a 404.
- **A write door commits.** A decision route (accept, reject, land, release) is write-once, so a diagnostic call
  with a dummy body is the act. On a 400, print the response body and fix the input; a decision reason stays under
  500 characters. Before you probe a door for a refusal, prove the refusal's precondition with a GET, and point
  `repo` at a fixture, never at the real checkout.
