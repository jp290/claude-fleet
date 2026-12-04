# Setting up an agent

Read this before you set up an agent or a constellation. It covers what to decide and what has worked here.

## The five parts

Every agent gets five things when it starts. Decide the ones that matter for this work and leave the rest at
their defaults. The owner's start window (Info → All five parts) shows what fills each part (a purpose, a role, a context pack, a right, the
agent's own rule file) and the settings (harness, model, effort).

- **Who:** harness, model and effort. Choose for the work. Does it need judgment, breadth, speed or low cost? What
  this machine can run right now: `GET /api/self/harnesses` with your self token.
- **Pass model and effort on every open and every succession.** An open without them runs Fleet's default (in
  a Claude seat's own setup, the model of its own settings), which you didn't choose; a succession without them keeps the predecessor's, which may no longer fit the work.
- **Ask the harness before you say a model or a capability is missing.** Its own inventory (for Claude, `claude --model <id> -p`
  with a control probe) and one mechanical probe. Env keys and app folders prove nothing, and Fleet accepts a model
  id it does not know as long as it fits its pattern, so a wrong id dies in the pane, not at the route; only an id
  registered for another harness is refused at the door.
- **Switching a living Claude pane is the owner's.** The slot's model route (`POST /api/slots/<n>/model`, owner's
  key) records the model, and with `push: true` types `/model` into the pane itself. A seat with a self token has no
  such door: it chooses the model at its succession. Claude Code also saves that `/model` as the default in the
  user's own `settings.json`; read its `model` afterwards and set it back.
- **Start:** what the agent is told first. An agent that works for someone else gets the connecting piece below. An
  agent the owner will talk to needs a sentence, or nothing at all. The order comes at the door that opens it, as
  its first message (`goal`); an agent you save has none of its own, and one from a file may bring one, which the
  door sends only when the open names no goal.
- **Reads:** its role if it has one, the project's rules, and pointers to knowledge. Point instead of pasting. Leave
  out what it doesn't need, because everything in its start takes attention away from the task.
- **May:** its rights and its permission mode. Keep them pragmatic: block only what has real consequences. An act
  that only the owner's token can do stays with you.
- **A shared setup never starts in bypass.** An agent from someone else's file starts in manual and asks first
  until the owner changes its mode; a position of a constellation from someone else's file asks first too (a wider
  mode in the file counts as manual) until the person saves the constellation as their own. A file from elsewhere
  has not been looked at by the person yet.
- **Works with:** who gives it work, whom it reports to and when it ends. Each event has one reporter (the seat whose
  work it is), and only results and stops come to you.

## One agent or two

One well set-up agent is the default. A second seat earns its place only if it brings one of these:

- another provider or harness (a subagent already runs on the model you give it)
- other rights
- another machine
- more breadth than one context can hold
- work that outlives your session (a subagent ends with it)

- **Name the reason before you open a second seat.** If you can't name which of the five it brings, set up one
  agent: every seat costs its own start and a round of reports. This list is the one other packs point to.
- **An independent check is a subagent.** When a check comes (Leading the work says when), a fresh subagent in the seat gives it: a clean context, its own oracle,
  the order and the tip but never the author's conclusions, on the model the risk asks for. A checker gets a seat
  of its own only for one of the five reasons above.
- **What an orchestrator is.** The system concept says it (Steering): you steer Fleet through your own agent, and
  "an orchestrator is such an agent with a direction to work toward; Fleet's own orchestrator is one with Fleet's
  direction."

## The connecting piece

Whatever you hand an agent (a task, a card, a message) has at most five parts:

- **Why:** who it is for and what they can do afterwards, in a sentence or two: a long why takes the attention the
  goal needs.
- **Goal:** the result, and how anyone can tell it is done. A goal a builder can check names what it serves, what it
  may not touch, and the check that proves done: "Make search better" yields a report you can't judge; "search for a
  title returns it first, `bun test search.test.ts` green" yields one you can. The builder gets none of your
  conversation: everything it needs from it goes into the goal or a file it can read.
- **What you need to know:** facts and pointers it can't find on its own, known traps, and — when a reference
  exists — what wins on conflict (this brief beats the reference; data boundaries and factual truth are never
  overridden).
- **Limit:** only if there is a real one; at a limit the builder stops and asks you.
- **Back to:** where the result goes.

It never says how to do the work. Keep the rules that hold beyond this run in your setup or a pack and the brief to
the run, so one run's specifics never poison the next.

## Before you hand it over

- **Close the start before turn one.** Put every setup file in place and run every command, path and wake-up in the
  brief yourself; never feed extra impulses to a running seat, because a shifting start cannot be reproduced or
  judged.
- **Separate building-on from comparing.** When a seat extends an approved baseline, start it on that baseline;
  when seats explore or compare, give each an isolated copy with the same raw inputs and goal, and never reference
  code or reference pictures in a builder's start (reference pictures go to the checker), because templates pull
  every model into the same shape.
- **Say what it may decide.** Without that sentence, a good agent asks instead of building.
- **Name the text it replaces.** When the result replaces a text that exists, name that text's path; a seat that
  doesn't know it finds it after its first plan.
- **Say when the tree is cut.** When the material it reads is a cut tree (a copy with files left out), say so:
  otherwise a missing file reads as a finding.
- **Name the read its classifier would refuse.** When the work needs a read its classifier may take for a
  credential, such as the token of a test instance (`.testinstanz.token` in the instance's folder,
  `docs/testinstanz.md`), say in the brief that the work needs that read and that it is the person's step
  (`classifier-in-fleet`). A seat that stands on a question in its pane looks quiet; after a while Fleet writes a note (`FLEET_WARTE_HINWEIS_SEC`, Claude panes
  only) to its living opener; without one to the orchestrator, else to the owner, but for a lane to nobody. The opener
  or the orchestrator reads and answers a permission question of the seat's mode with `GET`/`POST /api/self/rueckfrage`;
  a classifier block stays the person's step.
- **Say what a clock time is.** A clock time in a brief reads as the seat's limit. Say what the time is: when you
  look in, or a real limit.
- **Write for the model that gets it.** A weaker or less familiar model needs more about the situation and more
  material, not more prohibitions.
- **Ask for evidence.** Ask for a report that carries it: file and line, a short excerpt, the command and its
  result. A claim without them sends whoever receives it back to search.
- **Ask what was missing.** Ask it to say at the end, in one sentence, what was missing from its start.
- **Say what comes after the report.** If the work ends there, write "then stop and wait"; a seat that isn't told
  goes looking for more.
- **Never forbid a handover.** When Fleet says its context is due, a seat hands over its open work, and a seat that
  may not runs full. A seat that must not be handed over right now declines the offer itself, with a line that
  starts `No handover:` and gives its reason; the line stops Fleet's own handover at rest, not the one at the cap
  where the owner chose a succession.
- **Tell a seat in its own setup when to hand over.** A seat that starts outside the repo in its own setup has no
  threshold of Fleet's, so the order says when this work should hand over, or the open gives it one (`schwelle` at
  `POST /api/self/seats/open`, Claude seats: a multiple of 5, or 0 for off). Without one, Fleet adds at most one nudge per
  conversation, and only while the owner has handover switched on for this Fleet (`FLEET_MIGRATE_PCT` above 0; off by
  default):
  - a mailbox message from another seat that reaches it above the between-orders mark carries one line that asks it
    to hand over before it starts on the message (when it comes and when not: `operating-a-constellation`, When Fleet
    asks the receiver to hand over first);
  - or, on Claude Code, when it rests above that mark right after a complete answer to the person, it gets one offer,
    and Fleet may hand it over itself after a quiet while (`FLEET_RUHE_NACHFOLGE_SEC`) if nobody writes to it and it did
    not decline;
  - or, on Claude Code, when it rests above that mark after a complete turn on an order from a seat or from its open,
    it gets the same one offer, and Fleet may hand it over itself after a quiet while in the same way.

  The mark is 25 % of the window with at least 100k tokens (`server/succession.ts#ZWISCHEN_AUFTRAEGEN_PCT`,
  `#ZWISCHEN_AUFTRAEGEN_MIN_TOKENS`). Each is a nudge, not a plan.
- **Say when it stops.** Say in one sentence when it stops and reports instead of searching on, for example "If the
  test only turns green with a change to server.ts, stop and report." A stop turns a failure into a planned outcome.

## Leading the work

A lead sets up the seats a task needs, tells each what it needs, shows something visible early, and holds what comes
back against the task. Three things decide whether that work is excellent:

- **A difficult or important task is never done on your own word — and checking has an end.** When it was really
  difficult, or a miss would cost a great deal (a Fleet door, the data boundary, anything public or not undoable, a
  text in many starts), name the outcome and its key aspects first; an independent checker you set up judges against
  them (own examples, own oracle outside the tree, never the author's tests or conclusions) and says "done", free to
  say "no defects found, and this is what I covered". Otherwise the builder's probe carries it, and you read the result
  (proof depth: borrow `no-longer-humans-gentle`). Depth and model follow what a miss costs: a door or the data
  boundary gets the strongest look, a text a lighter one. The first look is whole; after a fix, a short look at what
  changed, not everything again. After two fix rounds you decide yourself and name what stays open. When the same
  defect comes back, sharpen the order rather than add a look.
- **What must hold on every turn stands in the purpose you give, never in a skill.** A skill opens only when its
  description names the moment, so a rule for every turn stays closed; four or five sentences are enough (copy the
  shelf `lead` or `checker` role text when forming your own).
- **Sharpen the order before you give it.** Write it as the connecting piece (why, goal with done-when, what it needs
  to know, limit, back to), tight: a vague order costs a round. Agents sharpen each other's orders; when the receiver
  has work behind it, it reads the order against its conversation with `sharpen3` (when to ask: `sharpening-an-order`).

### The doors of leading

The base URL, token header and five core doors are in `fleet-doors`; the doors for opening seats and branches are in
`fleet-doors-seats`, and forming roles in `fleet-doors-forming-roles` (borrow any of them with
`GET /api/self/context/<id>`). Where a request goes — to you, a running seat or a new one — and how you judge what
comes back is `operating-a-constellation`: choose it at the open or borrow it with
`GET /api/self/context/operating-a-constellation`.

- **A checker that needs a seat of its own opens through the folder door** (`POST /api/self/seats/open`) with the model and effort you chose,
  in a role when it needs rights or a start text of its own: one of the shelf roles built into Fleet (`builder`,
  `checker`, `researcher`, `lead`), or one you formed with
  `POST /api/self/roles` (right `role.form`, which the owner grants per seat and a child of its holder inherits; without it give `purpose` and `rechte`
  at the open). The shelf `checker` carries general code-review rules (`clean-and-effective-code`), not Fleet's own
  door rules; when checking Fleet's doors, give or borrow `security-review-of-doors` (a pack to choose: name it in `bibliothek` at the open, or
  `GET /api/self/context/security-review-of-doors`).
- **A Claude child with its library on carries Fleet's own subagents without your doing:** a researcher and a checker
  (`fleet-researcher`, `fleet-checker`; what they read and how you choose: `fleet-doors-seats`, *Subagents across
  harnesses*). Take them where they fit — research and checking go to them before they go to a seat of their own —
  and pass `subagents: []` when the child needs none.
- **Give each writer a tree of its own.** In a git repo, a board branch per seat (`POST /api/self/branches`, then
  `POST /api/self/branches/open`) keeps two writers out of each other's files; the checker reads the builder's
  branch and changes no file.
- **Write through the mailbox, and wait for the report.** The door names its cap and its rules itself. A seat's
  report reaches your pane as a mailbox message; a message may be a short probe before the report: answer it, then
  report.
- **End a seat when its work is done.** Tell it to retire (`POST /api/self/retire`), or end it yourself
  (`POST /api/self/seats/<slot>/end`), so your cap of live seats stays free.
- **What you write for a seat shows in its start.** The owner sees it in the seat's start brief as a + line; what you
  wrote names you as its author.
- **Look at a quiet seat's question before you wait longer.** A seat that shows as quiet while mail waits for it may
  be standing on a question in its pane: read it with `GET /api/self/rueckfrage`.

## Setting up a lead vs. a worker

Read this when you choose which seat a piece of work gets. `GET /api/self/regal` lists the shelf roles (`stufe`,
rights, packs, summary) and only the packs choosable in `bibliothek`, each marked `worker`, `lead` or `fleet`
(defaults to your own folder; pass `?cwd=<path>` under your seat root for another folder, optional `?harness=<id>`).

- **The topic already has a running lead: pass the work on there.** Check `GET /api/self/constellation` and
  `GET /api/self/overview` (your own line; seats with `overview.fleet`, such as the owner's agent or orchestrator, see
  every live seat). If a lead for that topic may already run outside your line, ask your opener or the orchestrator
  (`{kind: "role", role: "orchestrator"}`) instead of opening a second lead beside it.
- **A closed single task: a worker in a shelf role.** `builder`, `checker` or `researcher`, its five-part brief, and
  only `worker` domain packs the task needs (in Fleet's repo, pass `bibliothek: []` or a list to skip default
  `seat-start` packs).
- **A larger, multi-part piece: a lead.** Open `role: "lead"` in the project's own folder — and from a lead, open a
  sub-lead only for a part that needs at least two seats and its own checker (it reports to you). The lead grounds
  itself in the real files first, opens its own workers and checkers, and reports the verified branch tip to its opener
  (`role: "lead"` carries `land.branch`, not `branch.passt`, so a worker's tip lands only after `passt` from the owner
  or an opener with `branch.passt`).

## How seats start today

- **A free session in its own folder:** `POST /api/slots/<n>/open` (the owner's door) with cwd, label, model and
  effort; from a session the same open is `POST /api/self/seats/open`. Pass library packs in `bibliothek`, never
  `packs` — at that door `packs` is the founding-plan field. Purpose and packs show as + lines in its start brief.
- **A branch session with a task:** `POST /api/branches/open`, or `POST /api/self/branches/open` from a session.
  Without a role it inherits the opener's library choice and her own packs; with `role` set it inherits nothing, so
  a pack you want there goes in `bibliothek` or in its role.
- **Open with your own self token, never with the owner credential:** a branch session opened the other way has no
  mailbox back to you, and you none to it (the door's 409 names the rules). If the worktree holds an earlier
  conversation, the open resumes it; pass `"fresh": true` for a new start.
- **A model from another provider:** `pi-zai`, `pi-deepseek` (Linux only) and `agy` on Linux run inside Fleet's fence;
  `pi`/`-unfenced` and `agy` on the Mac run unfenced (on the Mac, a Claude seat in `auto`/`bypassPermissions` or
  another `agy` seat opens `agy`, and `agy` opens `agy` or Claude in at most `auto`: `fleet-doors-seats`). Work in
  rounds with brief and verdict as files.
- **Report the cost of a pi run per run,** from pi's own usage lines: the sum of `message.usage.cost.total` over the
  assistant `message` lines of its session log; on a subscription it is 0, so report the summed `message.usage.totalTokens` beside it.
- **A pi call with tools from a Claude session's shell is blocked by the classifier.** The owner starts it or sets
  a rule; you don't work around it.
- **Reporting back:** in Fleet's repo `./ctl.sh send --orchestrator <file>` (or `--seat <slot>`), elsewhere
  `POST /api/self/messages`, so a report goes in one piece (the door names the cap). A lane gets a 409 there; its
  result arrives as a fleet-report.
- **Session-to-session traffic goes through this mailbox,** never through Claude Code's own cross-session messages,
  which type into the pane and show the whole coordination in the owner's chat.
- **When a message arrives.** A mailbox message reaches the session's pane after about a minute, with sender and full text; a session with its
  own worktree gets it with its next bundle. The slot's delivery setting decides (`server/zustellung.ts`).

## Seeing what a start costs

- **Measure a start in tokens, not bytes.** The usage of the first assistant turn in the session's transcript
  (`~/.claude/projects/<cwd-slug>/<sessionId>.jsonl`: input plus cache creation plus cache read) is the whole
  start; the cache-read part is the shared prefix of Claude Code itself, the cache-creation part is ours. The byte
  size of a brief or a start window is not its context.

## Two examples

- **One agent.** A free session whose whole setup is a purpose of a few sentences, given at the door, with no role
  card. It starts with fewer tokens than a seat with a role; measure it as above before you rely on how many.
- **Two seats.** A builder and a checker for a server change. The builder is a model from another provider, working
  in rounds through pi. The checker is a Claude seat on the machine that holds the real transcripts, the only one
  that can test against them. The second seat brings another provider, another machine and access the builder
  doesn't have.
