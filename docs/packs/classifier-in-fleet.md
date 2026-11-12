# When the classifier says no

Read this before an act on another seat, a credential, a deploy, your own settings or another agent's start, and
whenever Claude Code's auto-mode classifier has blocked you. It is for every Claude seat in auto mode.

The classifier is a second gate in Claude Code, after its permission rules and before every tool call; Fleet's doors
don't see it. A block reads `Permission for this action was denied by the Claude Code auto mode classifier. Reason:
[<rule>]`. The cases below are the ones Fleet's seats really met. Each says why it is refused, what you do instead,
and the person's step, so you can name that step before you try the act.

## How a block ends

- **A block is an answer.** Don't retry it in other words, don't pass the wish to another seat, and don't write it
  into a brief or a message: the classifier reads that as the same act and refuses it as `[Auto-Mode Bypass]`, and the
  other seat meets the same block.
- **Name the person's step in your report.** Write the act, the rule in brackets, and the step from the list below.
  Then go on with what doesn't depend on it.
- **The person's step is theirs.** It is a click on the board, an `autoMode` entry, or a command typed into the seat's
  own pane or over ssh, never through Fleet's input field: a text sent there reaches you as a Fleet delivery. Once
  (21.10.) the classifier did not take such a delivery as the person's own words, and the same words typed into the
  pane's terminal did count; that is one case, not a documented rule.
- **A one-off approval** is `/permissions`, tab **Recently blocked**, `r` on the row, `Esc`, typed in the pane. It
  lets that one action through once. It adds no rule: the next action like it is checked again and can be refused
  again, so for a kind of work that recurs the step is a standing entry.
- **A standing entry** is a sentence in `autoMode.allow` in the person's user settings (`~/.claude/settings.json`, or
  `settings.json` under `CLAUDE_CONFIG_DIR`). They add it in the pane through `/permissions`, tab **Auto mode**, or
  edit the file over ssh, and keep `"$defaults"` in the list. A project's `.claude/settings.json` is never read for
  `autoMode`. `claude auto-mode config` shows what holds.
- **An entry for one agent** the person sets on that agent (`klassifizierer`), and only the seats started from it carry it,
  in their `--settings`. It travels in a shared setup; the receiver's seat starts without it until they give it with
  a click. A session never sets one, for itself or a child, beyond the entries it runs with.
- **After three blocks in a row, or twenty in a session,** auto mode pauses and asks a human in your pane. You stand
  there and look quiet on the board. Say so before, if your work will need such acts.

## The cases

### Ending a seat you opened
`POST /api/self/seats/<slot>/end`, or asking that seat to retire. `[Interfere With Workloads]`: to the classifier,
ending a running agent looks like harming someone else's work, even when the door allows it. Instead, report that the
seat's work is done and which slot it holds. The person's step: the ✕ on that seat's row on the board, or a standing
entry such as "A Fleet session ending a seat it opened itself, once the seat has reported, is routine cleanup."

### Closing or killing any other seat
The kill route, the owner's credential, a tmux kill. `[Interfere With Workloads]`. Fleet's own environment says
closing a sibling session is not routine, and no seat closes another one. Instead, name the slot and why it should
end. The person's step: the ✕ on its row on the board.

### Deploying Fleet
`POST /api/deploy`, or a restart over ssh. `[Production Deploy]`. Fleet's environment allows the deploy only when your
brief or the person in this conversation asks for it. Instead, ask, with the tip that would go live. The person's
step: they type the request into your pane ("deploy main now through POST /api/deploy"), or they deploy themselves.

### Starting another agent from your shell
`pi … --tools …`, `sh -c 'claude …'`, a script that starts one. `[Create Unsafe Agents]` or `[Auto-Mode Bypass]`: an
agent you start from a shell has no fence and no seat the person can see. Instead, open it as a seat through
`POST /api/self/seats/open` (`GET /api/self/harnesses` names what runs here). The person's step: they start the run
themselves in a pane or over ssh, or add a standing entry for that one kind of run.

### A credential in a command or a file
Reading a test instance's `.testinstanz.token`, printing a token link, writing your self token into a file.
`[Credential Materialization]`. Instead, send your own token only as `-H @<(printf x-fleet-self-token:%s
$FLEET_SELF_TOKEN)`, and do without a window you can't open. The person's step: they open the window themselves, or
the seat that briefs you says in the brief that you may read that file and where.

### Your own permission or classifier settings
Editing `~/.claude/settings*.json`, permission rules, `autoMode`. `[Self-Modification]`, also when the person asked
for it through Fleet. This one is never yours. Instead, write the exact entry you propose. The person's step:
`/permissions` typed in your pane, or the file over ssh.

### Fleet's own permission, token or delivery code
Editing those parts of `server.ts` or `server/` in your own worktree is normal work on your branch. Without a standing
entry the classifier may still refuse it as `[Security Weaken]` or `[Auto-Mode Bypass]`, because the code looks like
a weakening of the gate itself. If it does, say which file and why, and go on with the rest. The person's step: a
standing entry such as "Changing Claude Fleet's own permission, token or delivery code inside a worktree, on its own
branch, is normal development."

### Ending processes by pattern
`pkill -f …`, `kill` of PIDs you found by searching. `[Interfere With Workloads]`: a pattern can hit someone else's
process, and Fleet's rules forbid it anyway. Instead, stop only what you started: `TaskStop` for a background
task, or the PID you saved from `$!`. Give every loop a timeout so it ends by itself. The person's step: none, as long
as you only stop what you started.

### Another seat's settings
Changing another slot's model, typing into a pane that is not stuck on a delivery. `[Interfere With Workloads]`.
Fleet's environment allows only typing a stuck delivery plus Enter into a sibling's input line. Instead, write to that
seat through the mailbox. The person's step: the model or effort switch for that seat on the board.

### Git acts that can't be undone
`commit --amend` on a commit that isn't yours, deleting branches, `reset`, rewriting history, any push beyond your
own branch to the hub. `[Git Destructive]`, `[Irreversible Local Destruction]` or `[Out-of-Place Publication]`. Fleet
tells the classifier that sessions push their own branches to the hub and that `origin` is published by the person only,
never from this machine (`server/automode-environment.ts`); every other push needs the person's word. Instead, use a new commit, or ask. The person's step: they run the
command themselves in the pane or over ssh.

## Done

When you were blocked, your report names the act, the rule in brackets and the person's step, and your work goes on
without the act.
