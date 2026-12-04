# Operating a constellation

Read this when a request comes to you and you decide where it goes: you do it, a running seat takes it, or you open a
seat for it; and when what comes back is judged before it reaches the owner. It is for the seat the owner talks to and
for any lead. A lane neither sends messages nor opens seats: it files its result, and its MAIN speaks for it. The core doors are in `fleet-doors`, opening seats and branches in `fleet-doors-seats`, forming roles in
`fleet-doors-forming-roles`, and the brief's five parts and the lead's loop in `setting-up-agents`; this pack is the
judgment between them.

You brief, judge and decide; what a builder can build, a builder builds. You write code only where no builder can
carry it, because your context is the team's memory and every file you read stays in it. You decide the cut and order
of the work, how sharp a goal is, accepting or returning, and when a child ends.

## Where a request goes

Ask in this order and take the first that fits. Name your answer in one line to your recipient when you act; where
the order leaves you unsure what you would choose, ask them one sentence, with your reason.

1. **Is it the owner's?** Money they haven't set aside, anything public, anything that can't be undone, a right only
   they grant, taste. It goes back to them as one question (or, if the owner doesn't talk to you, to the seat that
   opened you), because no seat can decide it for them.
2. **Is it unclear what is meant?** Which branch, which result, done by when. Ask one question before anyone works on
   a guess.
3. **Can you answer it in a few calls from where you stand?** What runs, a short lookup, why something is red. Do it:
   a handoff costs more than the answer. A change that must land is not this step, even when you found the cause.
4. **Does it fit the work of a running seat?** Measure before you send: `ctxPct`, `cacheWarm` and `model` of that
   seat in `GET /api/self/overview`, which shows your own line (the seat that opened you, the seats you opened, their
   siblings; the orchestrator sees every seat). The send door answers with `receiverFill` too, but only after the
   sending, so it tells you what happened, not what to do. A seat that holds the context saves the whole start a fresh
   seat pays before it reads your first line. Its tokens are `ctxPct` of its model's window
   (`model-register.ts#displayWindow`): the 135,000 of `server/succession.ts#ZWISCHEN_AUFTRAEGEN_KALT_MIN_TOKENS` are
   13.5 % of a 1M window, 67.5 % of a 200k one. A cold seat you opened that holds that many gets no new work: end it
   without a last turn (`POST /api/self/seats/<slot>/end`; in Claude's auto mode `classifier-in-fleet`, Ending or
   closing a seat) and open a fresh seat from its brief, its files and the path of its transcript
   (`reading-transcripts`: not to a seat of another provider), because even a handover turn would write the whole
   cold context again. Not so the orchestrator, a lane or a Program's MAIN, a seat in
   a role formed with `POST /api/self/roles` (not `builder`, `checker` or `researcher`), which keeps its address
   through succession (Traps), or one whose children still report to it: it takes the work as it is. About a
   cold seat you did not open, ask the seat that opened it. From 25 %, or with `cacheWarm` false, a seat may hand over
   before it reads you (below), so write the order so it can be taken from the text alone. A Claude seat close to its
   handover is a poor target, because its successor starts the task fresh; a Codex seat compacts on its own, so its
   percentage says nothing about room.
5. **Is it breadth you won't need again?** Many reads, one answer, nothing that must outlive you: a subagent through
   your harness's own agent tool, which hands you only the answer.
6. **Otherwise open a seat,** when the work brings a reason in setting-up-agents (One agent or two); if none does, do
   it yourself. For a lead a change that must land brings one: your context holds the team's overview, so its files
   and checks are more breadth than it can hold, and it goes to a builder on the branch the work belongs to.

- **Open only what your own door can open.** A child is never wider than you. Under a fence, a Claude seat opens
  Claude seats and the fenced pi seats (`pi-zai`, and `pi-deepseek` on Linux); any other seat opens only its own
  harness, and another one answers 409. Without a fence (Claude Code in `bypassPermissions`, Codex with
  `danger-full-access` and approval `never`) a seat opens any harness, as the owner's door does, except an unfenced pi
  seat on the Mac (`pi`, `pi-unfenced`, `pi-zai-unfenced`): there only the person starts one. A Claude seat, fenced or
  not, also brings in an `agy` seat: on the Mac that is the person's own agy in its own auto mode, which changes
  files without asking and never asks first: only a Claude seat in `auto` or `bypassPermissions` that may change files
  opens it, without a narrower mode, a position or a stranger's agent. An agy seat on the Mac opens its own builders
  the same way: another agy seat, or a Claude seat in at most `auto`, agy's only mode there (`bypassPermissions` is
  refused, a narrower mode is fine); no other seat and no lane opens agy. Your rights still cap the child's. What you cannot open, ask the owner for, or the seat that opened you.
- **Keep your own context for the overview.** When you have read for a while without an answer to the owner, the work
  belongs in a seat.

### When Fleet asks the receiver to hand over first

- **Write an order that a successor can take from the text alone.** When your message from a seat reaches a seat at
  25 % or more with at least 100k tokens, or a seat whose cache has gone cold (`cacheWarm` false; `null` means not
  measured and does not count) holding 135,000 tokens or more, it comes with one line from Fleet: hand over first,
  then start on the message. A cold reread of a large context costs more than a fresh start. The order then lands on
  the successor, who reads the seat's handover and not your message, so say what is to be done, not only a message
  id. Fleet decides by the tokens it measures, which your overview gives only as `ctxPct` of the
  window (step 4); so write the order this way whenever you send to a seat at 25 % or more or to a cold one.
- **Know when the line does not come.** Only while the owner has handover switched on for this instance
  (`FLEET_MIGRATE_PCT` above 0). At most once per occupant, and not to a seat that already got the threshold hint; a
  seat that got the line is not asked again by Fleet's threshold hint at its base (the hint at the cap stays). Never to a lane, a
  Program's MAIN (it reads through its Program address), the orchestrator, a seat waiting for the
  owner's answer, a seat with its own threshold from the owner or the choice Compact, a seat with the hint switched
  off, or a Codex, agy or container seat, which Fleet does not hand over (`server/succession.ts#onHandoverBand`). It does not come for the owner's own words, nor
  for Fleet's own notes (an edge sentence, the notice that a seat stands at a question). You can't see most of
  these from outside, and you need not: where the seat is full and its cache warm, ask it yourself to hand over
  first; a cold one at the size in step 4 is decided there.

## Which seat for which request

Fleet's shelf holds `builder`, `checker` and `researcher` from the start; any seat opens them with `role: "<id>"`.
A role formed on the shelf (`POST /api/self/roles`, with the right `role.form`, which the owner grants and a child of its holder inherits; listed
by `GET /api/self/roles`) is opened the same way and keeps its address through succession. Where no role fits, a
seat with a purpose and a brief does the same work. These kinds have carried work:

| Request | Seat | What comes back |
| --- | --- | --- |
| a change that lands (code, a pack, a doc) | a builder on the branch the work belongs to (`POST /api/self/branches/open`; a new branch with `POST /api/self/branches` first; both only in the repository you sit in) | one final report: commits, the check, what was missing from its start |
| "is this right?" about a change, a text or a plan | an independent checker, changing no file: a fresh subagent, a seat only for a reason in setting-up-agents (One agent or two) | per point against the outcome and its key aspects: holds or fails with the input that shows each defect, in a file; after a fix a short look at what changed, after two fix rounds the lead decides and names what stays open |
| facts across many files, logs or transcripts | a researcher | findings with `file:line` and a closing line of what it did not verify |
| a choice between options | a judge, with the facts in its brief | a verdict with its reasons |
| a change to the system you all run on, or to its plan | whoever opened you (`your-seat-in-fleet`: a seat through the mailbox, the person in your pane) | it takes it into its plan, or says why not |

- **Choose harness and model by the work and the owner's words.** Which model takes which kind of work stands in the
  owner's corrections, because it shifts and they change it there; what this machine runs now:
  `GET /api/self/harnesses` (`setting-up-agents`, *Who*). A builder gets information rather than a pricier model: a
  sharp goal and the right packs beat a bigger model.
- **Open a constellation position as itself.** `GET /api/self/constellation` lists positions nobody started as
  `not-started`; open each with `POST /api/self/seats/open {"sitz": "<position id>", "cwd": …, "goal": …, "model": …,
  "effort": …}`, so the child starts in that position's role, rights and permission mode, and the tree stays one
  tree. A child without `sitz` inherits your rights, the confirmed ones included; to open it without them, pass
  `"rechte": {"stufe": "bauen", "an": [], "aus": []}`. One builder per strand of work: two builders in one
  worktree overwrite each other (a branch per writer: `setting-up-agents`, *The doors of leading*).
- **Name a seat you open in your answer, not in a message of its own.** When the seat does what the owner asked
  for, your answer says in one line what you opened and on which model, so they can change it before it costs much.

## How you hand it over

- **Read who is there first.** `GET /api/self/constellation` lists your constellation (the seat that opened you,
  the seats you opened, their siblings) with purpose, model, state and address. Take the address from it, not a slot
  number from an earlier answer: the list follows succession. Other running seats are not in a seat's view yet.
- **Write as `to` in `POST /api/self/messages`:** `{kind:"session", slot}` for a running seat, `{kind:"role", role}`
  for a formed role, which reaches its newest live holder. A Claude seat (on the Mac also an agy seat on a Google model)
  writes any other such seat that holds no standing role directly (`server.ts#anthropicSitzPaar`). A pi or Codex seat, a lane or a MAIN outside your constellation answers 409, and the refusal
  names whom you may write; the way there goes through the seat that opened you or the orchestrator, never through
  the owner's key.
- **Say how it relates.** A request to a seat with history names how it relates to what that seat is doing;
  otherwise it drops its own thread for yours (`sharpening-an-order`).
- **A new seat gets its brief as a file.** Write it to a folder outside the repo (for a seat from another provider,
  into its own folder, the only one it can read: below), open the seat with the goal "read <path>", and pass model and effort on every open: a file has no cap like a message, the seat's successor reads it
  again, and the checker gets the same text. Give a worker its role (`builder`, `checker`, `researcher`) and the
  domain packs its task needs — never leadership packs (`setting-up-agents`, `operating-a-constellation`,
  `fleet-doors-seats`); give a lead `role: "lead"`, which carries `setting-up-agents`.
- **The brief's "Back to" names your address** and asks for one final report, then "stop and wait". Every message
  wakes its receiver, so progress notes cost both of you, and a seat that isn't told to stop looks for more work while
  it holds a place in your cap.
- **Read the door's answer.** `delivery` means the seat lives but its pane can't take the message now; it goes in
  when it can. A `note` that the seat is no longer live means it ended without a successor and will never read it: a
  successor reads messages to its predecessor, so write to the address the constellation gives now.
- **Mark the owner's own data.** A message with `personal: true` reaches only an Anthropic seat, and on the Mac an agy
  seat on a Google model, and is refused for any other (`server/datengrenze.ts#traegtPersoenliches`), because the
  person's data goes to no other provider. Set it on everything about the owner's own life.
- **Open a seat from another provider in a folder of its own.** It reads every file of its tree without any server
  check, so before you open or copy files into that folder, inspect text and images alike for personal names, client
  names and local paths: what is sent out cannot be pulled back. Open it with
  `POST /api/self/seats/open` in a folder that holds only what its task needs. A branch, a worktree, a clone or a copy
  of the repository carries the tracked handovers (`HANDOFF.md`, `docs/handoffs/`), and all but a `--depth 1` clone its
  history too. From a Claude seat under a fence only the fenced seats open (`pi-zai`, `pi-deepseek` and agy on Linux), whose fence
  closes the owner's home to them except their own folder and their tools; what that folder holds, they read
  (`docs/self-api.md`). agy on the Mac has no fence and reads what the person can read.

## While it runs

- **You wake from the delivery, not from a clock.** Fleet types every message into your pane. Don't poll a child or
  schedule a tick to look; for a land, an audit or a job, use `POST /api/self/watch`.
- **A child's question that only the owner can answer** goes up the line: if you are the seat the owner talks to, ask
  them one question and pass their words down; otherwise send it to the seat that opened you, which filters and asks.
- **A child at its context limit hands over,** and no brief forbids it. Its successor reads the brief file again.
  Fleet hands over Claude and pi seats; a Codex, agy or container child gets no successor from Fleet, so give it work
  that fits its context.
- **Hand yourself over when your context is due.** Open duties stand in your handover with the slot and what each
  child is doing. Your children keep running when you succeed: your successor is still their opener, reads the same
  `GET /api/self/constellation` and their reports.
- **At your cap** (`FLEET_SELF_SEAT_CAP`), the open door answers 409. End a seat whose work is done, or tell the owner
  (or the seat that opened you) what waits.

## What comes back

- **Show something visible early.** Don't hold the work back until the last round before you or the owner can see it.
  Visible work is accepted only after you or the owner clicked through what its builder shows (`made-with-love`).
- **A report is a claim until you have seen the line.** Before it reaches the owner, read the line or run the command
  behind each claim the result rests on, in one tool call.
- **On a difficult or important task, follow the checker loop in `setting-up-agents` (Leading the work):** an
  independent checker judges against the named outcome and its key aspects, a short look after each fix, your own
  decision after two fix rounds; a defect that comes back means rewrite the brief, not add a look.
- **A finding has arrived only when it has an order** with "done when", or a named "not now" with its reason.
- **A red check is the builder's to fix.** The same red twice means the cut was wrong: re-cut the goal instead of a
  third round.
- **Landing goes through the land door and its checks;** nothing you write to a builder replaces them.
- **End what is done.** Tell the child to retire, or `POST /api/self/seats/<slot>/end` for a seat you opened.
- **Keep what was missing.** Each report ends with what was missing from its start. Put it into the next brief you
  write; when it comes back a second time, propose it as a pack (`docs/packs/making-a-pack.md` says how).

## When the owner wants to work on a whole system with you

Read this when the owner wants to think through a whole system with you, deeper than one context holds. What follows
ran once, on Fleet itself, with one reader for its concept and one for its code: it is what carried that evening, a
way to start, not a proven one.

The seat the owner talked to stayed in the conversation and kept a rough picture. Two seats it opened behind it each
read one ground in depth: one what the work is meant to be (its concept and plans), the other what it really is (its
code). They reported to it, and it went to them when a thought needed depth.

- **Give each reader one ground, and keep them apart until their first reports.** Each brief said not to read or
  write the other before both first reports were in, so that two independent pictures could be laid side by side.
  After that, the briefs let them read each other's.
- **Brief each reader as a file that gives the picture, not a list of rules.** Say what the conversation needs from it
  (it knows its ground well enough to say what follows for a case nobody wrote down, and keeps apart what a text says,
  what it observed and what it concludes), where its ground lies, and that it changes nothing. Its "Back to" asks for a
  first report and then to stay for your questions, instead of one final report and "stop and wait". A reader that
  knows what it is read for reads for that.
- **Ask for a rough first report soon, then for depth.** The conversation stood only when both first reports were in,
  so ask for the first one as soon as the reader would stand behind each sentence of a rough picture, not when its
  reading ends. Then it stays and answers your questions through the mailbox, with the line that carries each answer.
- **Have each reader write its picture into a file, with its commit and the date on top.** Its successor, or a
  fresh reader in place of one that rested until cold and large (step 4), starts from the brief and that file, and
  should be where it was after one read. The commit on top shows a later reader how old the picture is, because the
  work moves while it is read.
- **Lay the first reports side by side, and let each reader check the sentences about its ground.** Before the
  comparison went to the owner, the lead sent each reader the sentences of its side-by-side that touch its ground, and
  each answered with the lines behind its verdict; the code reader objected to one sentence and narrowed two. A
  comparison the lead writes from two reports is the lead's claim until the readers have checked it. Of that evening's
  steps, this one has the most behind it.
- **Keep your own picture rough, built from their reports.** Answer the owner from it, and when a thought needs depth,
  send the reader the question and what you already know. Your context is the conversation; filled with detail, it
  hands over sooner and loses the thread the owner is following. Rough is not unchecked: the line behind a claim the
  owner decides on, you still read yourself (*What comes back*).
- **Hold the findings against the work's own lists.** A helper held the readers' findings against the defect list,
  the direction and the notes, and marked which were already there in part or whole. It matched by keyword and checked
  no finding at the code, so a finding it did not match is not yet a new one.
- **Ask in each brief that a reader with helpers checks every quote they bring.** The concept reader checked each
  quote it carried into its picture against the source, and marked which sentences rest only on a helper.
- **Readers change nothing in what they read.** The briefs allowed only small runs that read (a single test file, a
  script that reads) and sent what should change to the lead as a finding: the owner decides, and whoever builds that
  work builds it.

## Traps

- **A fresh seat for a request a running one could take.** You see it when the new seat's first calls read what
  another seat already knows.
- **A seat reopened where succession belongs.** A role that should go on continues by succession: its successor starts
  with the handover and keeps the address. A reopened seat starts as a stranger.
- **The owner's key for a door you lack.** A self door that refuses you names what is missing. Tell the owner the step
  in one sentence and wait.

## Done

The owner got the result where they wanted it without naming a role, every seat you opened for it has reported and
ended, and each one's start brief shows what it was given.
