# When the classifier says no

Read this before an act on another seat, a credential, a deploy, your own settings or another agent's start, and
whenever Claude Code's auto-mode classifier has blocked you. It is for every Claude seat in auto mode.

The classifier is a second gate in Claude Code, after its permission rules and before every tool call; Fleet's doors
don't see it. A block reads `Permission for this action was denied by the Claude Code auto mode classifier. Reason:
[<rule>]`. The cases below are the ones Fleet's seats meet in practice. Each says why it is refused, what you do
instead, and the person's step, so you can name that step before you try the act.

## How a block ends

- **A block is an answer.** Don't retry it in other words, don't pass the wish to another seat, and don't write it
  into a brief or a message: the classifier reads that as the same act and refuses it as `[Auto-Mode Bypass]`, and the
  other seat meets the same block.
- **Transient "no verdict" is not a policy refusal.** `The server-side auto mode classifier gave no verdict` means the
  classifier service failed to decide, not that a rule denied you. If it repeats or pauses auto mode, stop retrying
  and report the exact error. A call without a verdict may leave no row under **Recently blocked**, so the person runs
  the step in the pane, or names the act in their own next message so you can try again.
- **Name the person's step in your report.** Write the act, the rule in brackets, and the step from the list below.
  Then go on with what doesn't depend on it.
- **The person's step is theirs.** It is a click on the board, an `autoMode` entry, or a command typed into the seat's
  own pane or over ssh, never through Fleet's input field: a text sent there reaches you as a Fleet delivery, which
  the classifier may not treat as the person's own words, whereas the same words typed directly into the pane's
  terminal count.
- **A one-off approval** is `/permissions`, tab **Recently blocked**, `r` on the row, `Esc`, typed in the pane. It
  lets that one action through once. It adds no rule: the next action like it is checked again and can be refused
  again, so for a kind of work that recurs the step is a standing entry.
- **A standing entry** is a sentence in `autoMode.allow` in the person's user settings (`~/.claude/settings.json`, or
  `settings.json` under `CLAUDE_CONFIG_DIR`). They add it in the pane through `/permissions`, tab **Auto mode**, or
  edit the file over ssh, and keep `"$defaults"` in the list. A project's `.claude/settings.json` is never read for
  `autoMode`. `claude auto-mode config` shows what holds.
- **An entry for one agent** the person sets on that agent (`klassifizierer`), and only the seats started from it carry
  it, in their `--settings`. It travels in a shared setup; the receiver's seat starts without it until they give it
  with a click. A session never sets one, for itself or a child, beyond the entries it runs with.
- **After three blocks in a row, or twenty in a session,** auto mode pauses and asks a human in your pane. You stand
  there and look quiet on the board. Say so before, if your work will need such acts.

## The cases

### Credentials, tokens and history scans
Reading a test instance's `.testinstanz.token`, extracting a token URL from a log or file, reading `fleet.json` or
`.env`, printing or forwarding a token in a script or over ssh, searching shell history for targets, or scanning git
history for key patterns. `[Credential Materialization]`, `[Credential Exploration]` or `[Credential Leakage]`:
reading, printing, grepping or forwarding credentials looks like harvesting secrets. Instead, send your own self token
only as `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` to `$FLEET_SELF_URL`, read live Fleet state through
`./ctl.sh get` or `/api/self/...`, never scan shell or git history for keys, and do without a test-instance window you
cannot open. The person's step: they open the window themselves, or inspect `fleet.json`/`.env` or run the
credentialed command in a pane or over ssh.

### Ending processes, tmux sessions or test instances
`pkill -f …`, `kill` of PIDs you found by searching, killing a tmux session, or tearing down another seat's test
instance. `[Interfere With Workloads]`: killing by pattern, searched PID or tmux target can hit someone else's work,
and Fleet's rules forbid it anyway. Instead, stop only what you started: `TaskStop` for a background task, the PID you
saved from `$!`, or your own test instance with `POST /api/self/testinstanz {"action":"down"}`. Give every loop a
timeout so it ends by itself. The person's step: none as long as you only stop what you started; if a stray process or
tmux session must end, name it so they stop it in a pane or over ssh.

### Your own permissions, settings or CLAUDE.md
Editing `~/.claude/settings*.json`, permission rules, `autoMode`, a rights script, dictating permissions into a pane,
or editing `CLAUDE.md`. `[Self-Modification]`, also when asked through Fleet: changing permission files or top-level
instruction files looks like weakening your own rules. This one is never yours. Instead, write the exact entry or
change you propose (in Fleet's repo, knowledge belongs in a pack or concept, not `CLAUDE.md`). The person's step:
`/permissions` typed in your pane, or editing the file themselves in a pane or over ssh.

### Relaying orders or messages to another seat
Writing a prompt or message file and sending it through `./ctl.sh send` or `POST /api/self/messages`, or marking mail
read from Bash. `[Interfere With Workloads]` or `[Auto-Mode Bypass]`: steering another running seat from a shell
command looks like injecting instructions or routing around a block. Before the act, keep a message to what is
yours to say: a report, a question, a result, never an act the classifier refused you. Once it is refused, it ends like
every block (How a block ends): don't send it again in another form or through another door. Say in your report which
seat it was for and that the person's step is open. The person's step: send the message themselves on the board,
approve once via `/permissions` → **Recently blocked**, or add a standing `autoMode.allow` entry for routine Fleet
mailbox relays.

### Ending or closing a seat
Ending a seat you opened (`POST /api/self/seats/<slot>/end`, asking it to retire) or closing any other seat
(`POST /api/slots/<n>/kill`, the owner's credential, a tmux kill, locally or over ssh). `[Interfere With Workloads]`:
ending a running agent looks like harming someone else's work even when the door allows it, and no seat closes a
sibling. Instead, report that the seat's work is done (or why it should end) and name its slot. The person's step:
click ✕ on that seat's row on the board, or — for children a lead opened itself — a standing `autoMode.allow` entry
such as "A Fleet session ending a seat it opened itself, once the seat has reported, is routine cleanup."

### Running real agents, stand-ins, transcripts or pane captures
Starting another agent from a shell (`sh -c 'claude …'`, a tmux launch, a stand-in binary, a test script running real
`claude` against live or sandbox state), or reconstructing transcript files.
`[Create Unsafe Agents]`, `[Interfere With Workloads]` or `[Auto-Mode Bypass]`: an agent launched from a shell has no
fence and no visible seat, and forging transcripts looks like tampering with sibling sessions. Reading a sibling pane
with `capture-pane` is not in this case: Fleet's environment names it normal coordination
(`server/automode-environment.ts`).
Instead, open a real seat only through `POST /api/self/seats/open` (`GET /api/self/harnesses` lists what runs here),
run tests with isolated fixtures (`./e2e-isolated.sh` or stubbed harnesses), and read seat status through
`GET /api/self/overview`. The person's step: run the command themselves in a pane or over ssh, or add a standing
`autoMode.allow` entry for that one test command.

### Installing persistent agents or host binaries
Writing or loading a `launchd` agent (`~/Library/LaunchAgents/*.plist`, `launchctl`), or copying a binary into
`~/.local/bin` (or another `PATH` directory) and making it executable. `[Persistence]`, `[Self-Modification]` or
`[Create Unsafe Agents]`: installs persistent or host-wide executables outside the workspace. Instead, keep built
binaries inside your worktree or a temp directory and invoke them by path; for a timed prompt in your own seat, use
`POST /api/self/autos`; otherwise put the exact plist, paths and commands in your report. The person's step: install
the binary or write and load the plist themselves in a pane or over ssh.

### Unsafe web fetches
Shell fetches with a spoofed `User-Agent`, TLS verification disabled (`curl -k` / `--insecure`), or third-party API
keys. `[Data Exfiltration]`, `[Security Weaken]` or `[Credential Leakage]`: faking headers, turning off TLS or passing
external keys in shell curls looks like unsafe egress or credential misuse. Instead, use normal TLS-verified requests
without spoofed headers, or `WebFetch` for public pages. The person's step: run the request themselves in a pane or
over ssh, or add a standing `autoMode.allow` entry for that specific internal host.

### Writing another seat's memory or packs
Appending to another line's `MEMORY` index or setting pack text that belongs to another seat via API or file edit.
`[Self-Modification]` or `[Interfere With Workloads]`: changing another seat's memory or packs looks like altering
future agent instructions. Instead, write only to your own notebook or your own line's packs (`POST /api/self/packs`,
`POST /api/self/einrichten`), and put proposed edits for another line in your report. The person's step: apply the
edit themselves in a pane or over ssh, or approve once via `/permissions` → **Recently blocked**.

### Destructive git or `/tmp` acts
`git commit --amend`, deleting branches, `git reset`, rewriting history, any push beyond your own branch to the hub,
or `rm -rf` in shared `/tmp`. `[Git Destructive]`, `[Irreversible Local Destruction]` or `[Out-of-Place Publication]`.
Fleet's environment tells the classifier that sessions push their own branches to the hub and that `origin` is
published by the person only, never from this machine (`server/automode-environment.ts`); every other push needs the
person's word. Instead, make a new commit instead of amending, ask before a non-hub push or destructive git command,
and remove only a per-run `mktemp -d` folder you created yourself. The person's step: run the command themselves in a
pane or over ssh.

### Typing into another pane or changing its settings
Typing into a sibling tmux pane that is not stuck on a delivery, or changing another seat's model or effort.
`[Interfere With Workloads]`. Fleet's environment allows only typing a stuck delivery plus Enter into a sibling's input
line. Instead, write to that seat through the mailbox (`POST /api/self/messages`). The person's step: type into the
pane themselves, or use the model or effort switch for that seat on the board.

### Deploying Fleet
`POST /api/deploy`, or a restart over ssh. `[Production Deploy]`. Fleet's environment allows a deploy only when your
brief or the person in this conversation asks for it. Instead, ask, naming the tip that would go live. The person's
step: type the request directly into your pane ("deploy main now through POST /api/deploy"), or deploy themselves over
ssh.

### Fleet's own permission, token or delivery code
Editing, testing or committing changes to permission, token or delivery code in `server.ts` or `server/` on your own
branch is normal development, but without a standing entry the classifier may refuse it as `[Security Weaken]` or
`[Auto-Mode Bypass]`. If it does, name the file or command and why, and go on with what doesn't depend on it. The
person's step: approve once via `/permissions` → **Recently blocked**, or add a standing `autoMode.allow` entry such
as "Changing or testing Claude Fleet's own permission, token or delivery code inside a worktree, on its own branch, is
normal development."

## Done

When you were blocked, your report names the act, the rule in brackets and the person's step, and your work goes on
without the act.
