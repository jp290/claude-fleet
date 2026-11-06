# Setting up an agent

Read this before you set up an agent or a constellation. It covers what to decide and what has worked here.

## The five parts

Every agent gets five things when it starts. Decide the ones that matter for this work and leave the rest at
their defaults. The start window shows what fills each part as stones (a purpose, a context pack, a rule file, a
right) and settings (harness, model, effort).

- **Who:** harness, model and effort. Choose for the work. Does it need judgment, breadth, speed or low cost? What
  this machine can run right now: `GET /api/self/harnesses` with your self token. Pass model and effort explicitly on
  every open and every succession; a seat without them inherits a default you didn't choose. Before you say a model or a capability is
  missing, ask the harness itself: its own inventory (for Claude, `claude --model <id> -p` with a
  control probe) and one mechanical probe. Env keys and app folders prove nothing, and Fleet accepts any model id
  that fits its pattern, so a wrong id dies in the pane, not at the route. Switching a living Claude pane is a
  pair: the slot's model route and `/model` typed into the pane itself. Claude Code also saves that `/model` as
  the default in the user's own `settings.json`; read its `model` afterwards and set it back.
- **Start:** what the agent is told first. An agent that works for someone else gets the connecting piece below. An
  agent the owner will talk to needs a sentence, or nothing at all. There is no goal field.
- **Reads:** its role if it has one, the project's rules, and pointers to knowledge. Point instead of pasting. Leave
  out what it doesn't need, because everything in its start takes attention away from the task.
- **May:** its rights and its permission mode. Keep them pragmatic: block only what has real consequences. An act
  that only the owner's token can do stays with you. A setup someone else shared starts with the classifier on,
  never in bypass, until the owner has looked at it.
- **Works with:** who gives it work, whom it reports to and when it ends. Each event has one reporter, and only
  results and stops come to you.

## One agent or two

One well set-up agent is the default. A second seat earns its place only if it brings one of these:

- an independent check
- another model
- other rights
- more breadth than one agent can hold

If you can't name which of the four it brings, set up one agent.

## The connecting piece

Whatever you hand an agent (a task, a card, a message) has at most five parts:

- **Why:** who it is for and what they can do afterwards.
- **Goal:** the result, and how anyone can tell it is done.
- **What you need to know:** facts and pointers it can't find on its own, plus known traps.
- **Limit:** only if there is a real one.
- **Back to:** where the result goes.

It never says how to do the work.

## Before you hand it over

- Run every command, path and wake-up in the brief yourself.
- Say what the agent may decide on its own. Without that sentence, a good agent asks instead of building.
- When the result replaces a text that exists, name that text's path; a seat that doesn't know it finds it after
  its first plan. When the material it reads is a cut tree, say so: otherwise a missing file reads as a finding.
- When the work needs a read its classifier may take for a credential, such as the token of a test instance whose
  real window it must open (`.testinstanz.token` in the instance's folder, `docs/testinstanz.md`), say in the brief
  that it may and where. A refused seat stands on a question in its pane and shows only as quiet.
- A clock time in a brief reads as the seat's limit. Say what the time is: when you look in, or a real limit.
- Write for the model that gets it. A weaker or less familiar model needs more about the situation and more
  material, not more prohibitions.
- Ask for a report that carries its evidence: file and line, a short excerpt, the command and its result. A claim
  without them sends whoever receives it back to search.
- Ask it to say at the end, in one sentence, what was missing from its start.
- Say what it does after its report. If the work ends there, write "then stop and wait"; a seat that isn't told
  goes looking for more. Never forbid a handover: when Fleet says its context is due, it hands over its open work,
  and a seat that may not runs full.
- A seat that starts outside the repo, in its own setup, gets no hint from Fleet's context threshold until you give it
  one. What it does get since 3.11.: a mailbox message from another seat that reaches it at 25 % of its window or more
  (and at least 100k tokens) carries one line, once per occupant, that names the door (`$FLEET_SELF_URL`, the header
  `x-fleet-self-token`, the body field `intent`) and asks it to hand over before it starts on the message, with what the
  message asks for in the handover. The owner's own words bring no line, Fleet's own notes bring none, and a MAIN gets none.
  So tell such a seat when to hand over, or give it a threshold; the line alone is a nudge at the next order, not a brake.
- Say in one sentence when it stops and reports instead of searching on, for example "If the test only turns green
  with a change to server.ts, stop and report." A stop turns a failure into a planned outcome.

## Leading the work

A lead sets up the seats a task needs, tells each what it needs, and holds what comes back against the task. Three
things decide whether that work is excellent:

- **Never call your own work done.** Someone else looks: a checker you set up, independent (its own examples, its own
  oracle, never the author's tests), free to say "no defects found, and this is what I covered". After you fix what it
  found, it looks again. The loop ends when the checker finds nothing, not when you do. In the first trial of these
  doors the lead fixed three real defects and stopped there; nobody looked at the fix.
- **What must hold on every turn stands in the purpose you give, never in a skill.** A skill is opened only when its
  one-line description names the moment, and never for a rule: in that trial the lead never opened the three skills it
  was given. So a lead's purpose says it: you lead; you never call your own work done; you set up the checker
  yourself; it looks again after each fix. Four sentences are enough.
- **Sharpen the order before you give it.** An order to another seat is the connecting piece above, compiled against
  your own context (`sharpen3`: why, goal with its done-when, what it needs to know, limit, back to). The owner wants
  agents to sharpen each other's orders; a vague order costs a round.

### The doors of leading

The mechanics: open the checker through `POST /api/self/seats/open` with the model and effort you chose, in a role you
formed (`POST /api/self/roles`) when it needs rights or a start text of its own; write through the mailbox (the door names
its cap and its rules itself; a message may be a short probe before the report: answer it, then report); when its work is done, tell it to end its seat (`POST /api/self/retire`) so your cap of live seats
stays free. Everything you give a seat shows in the owner's start brief as a + line with you as its author. The bodies
of these doors are in `fleet-doors`. A seat that shows as quiet while mail waits for it may be standing on a question
in its pane: look at the pane before you wait longer.

### Two texts from the trial

A purpose for a lead, from the trial, four sentences: "You lead this task. You never call your own work done: you set
up an independent checker through Fleet's seat and role doors, fix what it finds, and it looks again after each fix.
You give every seat you open a sharpened order with a done-when. You end a seat when its work is done."

A start text for a checker's role, three sentences: "You check independently: your own examples, your own oracle,
never the author's tests, and you change no file. You report concrete defects with the input that shows each, or say
that you found none and what you covered. You look again after every fix until you find nothing."

## How seats start today

- **A free session in its own folder:** `POST /api/slots/<n>/open` with cwd, label, model and effort. Its purpose and its
  packs go in at the door; they show as + lines in its start brief.
- **A branch session with a task:** `POST /api/branches/open`, or `POST /api/self/branches/open` from a session.
  Open it with your own self token, never with the owner credential: a branch session opened the other way has no
  mailbox back to you, and you none to it (the door's 409 names the rules). If the worktree holds an earlier conversation, the open resumes it; pass `"fresh": true` for a new start.
- **A model from another provider:** pi, inside the bwrap fence, in rounds. One round is one run with the task and
  the last verdict, and report and verdict are stored as files. The cost of a round is the sum of `cost.total` over
  the `message_end` lines of its `pi.jsonl`; report it per run. A pi call with tools started from a Claude session's
  shell is blocked by the classifier. The owner starts it or sets a rule; you don't work around it.
- **Reporting back:** `./ctl.sh send --orchestrator <file>`, so a report goes in one piece (the door names the cap). A lane gets a 409 there; its result arrives as a fleet-report.
  Session-to-session traffic goes through this mailbox, never through Claude Code's own cross-session messages,
  which type into the pane and show the whole coordination in the owner's chat.
- A mailbox message reaches the session's pane after about a minute, with sender and full text; a session with its
  own worktree gets it with its next bundle. The slot's delivery setting decides (`server/zustellung.ts`).

## Seeing what a start costs

Measure a start in tokens, not bytes. The usage of the first assistant turn in the session's transcript
(`~/.claude/projects/<cwd-slug>/<sessionId>.jsonl`: input plus cache creation plus cache read) is the whole
start; the cache-read part is the shared prefix of Claude Code itself, the cache-creation part is ours. The byte
size of a brief or a start window is not its context.

## Two examples

- **One agent.** A free session whose whole setup is a purpose of a few sentences, given at the door, with no role
  card. It starts with far fewer tokens than a seat with a role.
- **Two seats.** A builder and a checker for a server change. The builder is a model from another provider, working
  in rounds through pi. The checker is a Claude seat on the machine that holds the real transcripts, the only one
  that can test against them. The second seat brings another model, an independent check and access the builder
  doesn't have.
