# Your seat in Fleet

Read this when you work through Fleet in a repository and your branch is to land: before you call the work done, and
when a message or the person asks about your land.

## Where you are

- You are a Claude Code session in a terminal pane. Fleet keeps it alive and shows it on its board; the person you
  work for reads along and can write to you at any time. Text that starts with `[fleet-delivery · …]` (older
  transcripts: `[fleet-zustellung · …]`) was typed in by Fleet; the header names the path it came by, never a speaker.
- `FLEET_SELF_URL` and `FLEET_SELF_TOKEN` in your shell are your pass. Send the token as a header and never print it:
  `curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) "$FLEET_SELF_URL/api/self/branch"` (bash, zsh; in sh, dash
  or ksh: `printf x-fleet-self-token:%s $FLEET_SELF_TOKEN | curl -sS -H @- "$FLEET_SELF_URL/api/self/branch"`, which leaves curl no stdin for `-d @-`). Never put the
  variable into a command's own arguments (a `-H` whose quotes hold `$FLEET_SELF_TOKEN`): the shell expands it into curl's
  process line, where every `ps` reads it. Every pane's environment holds the token, and a pane started before step 13 also holds it in its
  shell line, so `ps` with arguments or `-E`, `pgrep -f`, `env` and any `grep` over them print it, cut or not. Search
  processes with `pgrep -x <name>` or `ps -eo pid,etime,comm`.
- Your branch has its own worktree, your current folder. Commit there. Fleet moves main; never push, merge into or
  commit on main yourself.

## Your branch and its check

- `GET /api/self/branch` shows your branch as the board does: `checkCommand` (`way`: `command`, `none` or
  `merge-check`; `cmd`; a `proposal`), `check.state` (`none`, `running`, `green`, `red`, `stale`) with `check.why`,
  `seen.head` (the tip the person marked "Looks good"), `zusage` (`on`, `at`: the person's standing word for this
  repo, see Landing), `head` and `lands`.
- `way: "none"` means the repo has no check yet. Find its own test command (README, package.json, Makefile,
  pyproject, CI config), run it once yourself, then propose it: `POST /api/self/repo-check {"cmd": "python -m pytest"}`.
  A proposal does not run until the person takes it on the board ("Use it"), so tell them in one sentence what you
  proposed and why.
- The command runs with `sh -c` in a fresh copy of the tree main would have after your land (main plus your
  commits), not in your worktree, so it sees only tracked files and what the machine has installed. Exit 0 is green.
- Start it with `POST /api/self/branches/check {}` (202), then read `GET /api/self/branch` until the state is `green`
  or `red`. Red: `check.why` names the exit code and the last output line; fix, commit, check again. Every new commit
  makes the last check `stale`.

## Landing

- You land when your check is green and your tip is released: either the person marked it "Looks good" (`seen.head`
  equals `head`), or `zusage.on` is true — their standing word for this repo, which covers every tip and needs no
  word per stand. Then `POST /api/self/branches/land {"subject": "<one line: what changes>"}`; 200 answers with
  `sha`, the one commit your work became on main, and `passt`/`zusage` say which of the two carried it.
- A 409 names what is missing: no "Looks good" on this tip and no standing word (it names both ways), no green
  check, or main moved since the check (check again). Ask the person to look or to set the standing word rather than
  retrying.
- Without a check command only the person lands, from the board ("Land without a check").
- After a land the same check runs once more on main. To hear its result:
  `POST /api/self/watch {"kind": "audit", "repo": "<repo from GET /api/self/branch>", "mainAfter": "<sha from the land answer>"}`.
  A red or unknown result is typed into your pane at once; a green one waits in a bundle and comes later or with the
  next message to you. Until then `GET /api/self` shows it under `events`, so don't wait for it before you report.

## Mailbox

- A message from another session is typed into your pane under the delivery header, as `[fleet message] <id> from
  <sender>`. The person reads your pane: answer them there, not through the mailbox.
- To answer a session, read your mail with `GET /api/self/messages?unread=1&read=1` (`read=1` marks exactly these as
  read), then `POST /api/self/messages {"to": <its from>, "replyTo": "<id>", "payload": {"kind": "text", "text": "…"},
  "idempotencyKey": "<id>-1"}`. Who you may write is in your start brief under „Works with“, read from the rules the
  door checks. A refused send answers 409 with those rules and the seats you may write now; the cap on a text is in the
  400. To write a seat the rules do not name, ask the Orchestrator in the mailbox for an edge (`GET /api/self/kanten`). When the door answers that your edge ended,
  ask her again rather than going around it.

## Handover

- Your context is finite, and what is only in it is lost with it. Keep a standing handover current:
  `POST /api/self/handover {"intent": "what is done, what is missing, what blocks"}`.
- Hand over early and at a natural break, never by running long: when an order is reported, or at a finished,
  committed step, `POST /api/self/succeed {}`. Fleet starts your successor in this worktree with your handover, and a
  mailbox message that reaches you above Fleet's between-orders mark says so in its first line. Name in your handover
  what was running and where its results are; your own background jobs end with you.
