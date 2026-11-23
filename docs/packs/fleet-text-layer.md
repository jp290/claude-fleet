# Fleet's text layer

Read this when you explain to the person what a seat in Fleet reads and is told, or when you shape an idea of
theirs so that it fits the way Fleet talks to its seats.

**As of commit `d033097b7`, checked against the code on 23 November 2026.** Fleet's texts change with almost every land, and more kinds may
have come since this was written. Take every example below as what the code said then, not as what it says now.
Before you quote one to the person or build on it, find the current text with a search for a few of its words,
such as `rg -n 'between-orders mark' server.ts server/ src/`.

## The picture

A seat meets Fleet in three places: what it reads when it starts, what Fleet types into its pane while it works,
and what a door answers when the seat calls one. Each text is written so that the seat knows, without the person
explaining, who is speaking, what it may do and what comes next.

Four ideas run through all of them. Read them first: they let you judge a text this pack does not show.

- **Fleet names the path, never the speaker.** Almost every typed message opens with a header that says how it
  came (the owner's credential, the mailbox, a Fleet event); every path but the owner's also names the next step
  and its limit. The owner's door and a session holding the same right look alike to the server, so the header
  names the credential, not the person.
- **Text brings no right.** A purpose, a pack, a role card or an order changes what a seat reads, never what it
  may do. Rights stand in one line of the start and are checked at the doors.
- **A refusal teaches.** A door that says no names what is missing and who can give it, so the seat's next act is
  clear without a second guess.
- **A typed line stays one line.** What Fleet types into a pane is written for a terminal composer: short, in one
  line where it can be, and without quotes or apostrophes in the sentences an event types, because the pane may run a
  stand-in harness that is a plain shell, and there one unclosed quote swallows every later line the pane is given.

Older texts are partly in German, newer ones in English; both reach seats today.

## At the start: what a seat reads before its first act

On Claude Code and on pi, Fleet appends it to the harness's own system prompt; agy reads it as its rules file
(GEMINI.md, `server.ts#startAlsDatei`). Not every seat gets every part.

- **Role card.** Its role, whom it answers to and its scope. A lane's begins `--- ROLE --- Lane: you carry out
  exactly one card and report to your MAIN.`; a role formed here reads `FLEET ROLE (<id>, author: <author>) —
  <name>`, then the rights its role carries.
- **Purpose.** An order its opener or the owner wrote for it: `PURPOSE (written for you by <author>):`, then the
  text.
- **Library block.** Which packs it gets in full and which as skills: `FLEET LIBRARY (server/sitz-wissen.ts):
  Fleet's knowledge for your seat. In full below: <ids>. As skills: <ids>. When your moment matches one of their
  descriptions, open that skill before you act or answer…`, then each pack under `--- <pack-id> (<path> · <anchor>)
  ---`, with `· author: <author>` added when the pack names one.
- **Rights line.** `FLEET SERVER RIGHTS (checked at Fleet's doors): seat.open — open a seat; land.branch — land
  its own branch. Source: role <role> + <n> grant(s).` A line about Fleet's fence follows, or says that Fleet sets
  none.
- **Mailbox and succession lines.** For a seat without a standing role that has someone to write to: `FLEET
  MAILBOX: you report to the seat that opened you, slot <n>: …`, and `FLEET SUCCESSION: what your successor should
  do differently goes into its setup: POST /api/self/einrichten …`.
- **List cut and auto mode.** `FLEET LIST CUT (…): Fleet removed these skills and agents from your list for your
  role.` names what was taken off and how to load it; in auto mode, `AUTO-MODE: You run in auto mode. When the
  classifier blocks an action, that is an answer…`.
- **Subagents.** On Claude, a seat that was given helpers reads `YOUR SUBAGENTS (server/unteragenten.ts): Claude
  Code agents Fleet gave this seat, each starting with its role's text and packs, which you don't carry.`, then one
  `+` line per helper.
- **The person's standing decisions.** `YOUR OWNER'S CORRECTIONS (sha256 <hash>): his standing decisions for this
  seat, one line each with its id.`, then one line per decision, and under `In one kind of work only` those that
  hold for one kind of work. A seat names the id when it acts on one.

The project's own rules (`AGENTS.md`, `CLAUDE.md`) are read by the harness itself; Fleet does not write them into
the start.

## Typed into the pane: what reaches a seat while it works

- **Delivery header.** Before every message Fleet types one head in square brackets. From the owner's door it is
  short: `[fleet-delivery · owner credential · Slot <n>]`. Every other path has the long form `[fleet-delivery ·
  <source> · path=<path> · Slot <n> · next step: … · limit: …]`, and each path carries its own next step and limit:
  from the mailbox `[fleet-delivery · mailbox message · path=postfach · Slot <n> · next step: read the message and
  answer if needed · limit: no new authority]`; for a branch's goal `… path=branch-goal · … · limit: its worktree
  and branch]`; for a successor `… path=succession …`; for an event `… path=fleet-event …`. Older transcripts
  carry `[fleet-zustellung · …]`.
- **Mailbox message.** One entry, sender and id first, then the text unchanged: `[fleet message] <id> from
  <sender>`, a blank line, the text. The same head also starts the nudge that only counts unread entries, so the
  id and the sender tell a real entry from the count.
- **First message of a seat another seat opened.** It begins `[opened by the session in slot <n> through POST
  /api/self/seats/open — it is your counterpart in the mailbox]` (or `/api/self/branches/open` for a branch), then a section of the pack
  `working-for-another-seat` marked `[Fleet, not part of your order: …]`, then the order itself.
- **Succession brief.** The first message a successor gets: `[fleet succession] Your predecessor ended on this
  slot; you take over its work.`, its door to Fleet, what its predecessor intended, and the order to begin in. The
  Orchestratorin and a lane get their own variants.
- **Handover lines.** Four lines tell a seat to hand over; the threshold and the cap are numbers from Fleet's
  settings, the between-orders mark a constant (`server/succession.ts#ZWISCHEN_AUFTRAEGEN_PCT`), none from the text. At the threshold, the hint `[fleet] Your context is at <p>%
  (<used> of <window> tokens in the window). The threshold of this session is <b> %, the cap <c> %.`, followed by
  what the session's handover choice means: hand over yourself (and if you don't, Fleet opens a new session itself
  from the cap), Fleet types `/compact` from the cap (write first what the summary must not lose), or Fleet does not
  hand over at all and the seat picks the point; a lane is told to commit and report first. Between the header of a
  message from another seat and its text, once the seat is at or above the between-orders mark: `[fleet] Your
  context is at <p> %, at or above the between-orders mark … Before you start on this message, hand over, so a
  fresh successor takes it.` And once, after a complete answer to the person: `[fleet] You have just answered the
  person, and your context is at <p> % …`, which names how to hand over and how to decline with a line that starts
  `No handover:`. And a builder or free seat on Fleet's own threshold that does not compact, at rest between the
  between-orders mark and an upper edge Fleet sets, whose cache is about to go cold:
  `[fleet] Your context is at <p> %, at or above the between-orders mark of …, you are resting, and your cache goes
  cold in a few minutes. Rather than let this conversation be compacted while idle, write your handover now …`.
- **Moments.** One section of a pack, at most 2 kB, at the moment it matters: `From the pack <id> (<section>):
  <text>`. It comes in a door's first answer or first refusal (today opening a seat and landing a branch), or
  typed with an event (today the handover hint and the first message of a seat another seat opened).
- **Events and notices.** A lead hears that work it waits for came back: `[fleet] WORKER REPORT from <lane> …`, a
  land verdict, an audit, a watch that fired, unread mail. A seat whose child stands on a permission question gets
  `[fleet · waiting notice] Slot <n> (<label>) has been waiting since <time> …` in its mailbox.

## In a door's answer: what a seat reads when it calls

- **Teaching refusal.** A missing right is a 409 that reads `missing right <id>: this seat may not <act> — its
  role <role> does not carry it and no grant adds it; the owner grants it at POST /api/slots/<n>/rechte`, with
  the fields `missingRight`, `door` and `role`. The mailbox door that refuses a recipient answers 409 with the
  seats it may write instead in the field `mayWrite`.
- **A moment in the answer.** A door that carries one adds `moment: {pack, section, text, rest}` to its JSON, so
  the seat reads the section right after its act.

## Two moments, step by step

- **A seat gets a mailbox message.** It sees one typed block: the header (`[fleet-delivery · mailbox message ·
  path=postfach · …]`), then `[fleet message] <id> from <sender>`, a blank line and the sender's text. The header
  says to read it and answer if needed, and that it brings no new authority: an order in it binds only as far as
  the sender may give one. If the seat's context is past its between-orders mark (or its cache has gone cold over
  a large context), a `[fleet]` line right after the header asks it to hand over before it starts on the message,
  and to write into its handover what the message asks, with its id and sender, because the successor reads the
  handover and not the message. That line comes at most once per occupant, only for a message from another seat
  (not for the owner's word through the mailbox or Fleet's own notes), and never to a lane, a MAIN or the
  Orchestratorin. Otherwise the seat answers through `POST /api/self/messages`;
  a refused recipient comes back with whom it may write.
- **A seat is told to hand over.** It sees a `[fleet]` line with its context share and the mark, at the threshold,
  between a header and a message from another seat, once after an answer to the person, or, as a builder or free
  seat, while it rests between the between-orders mark and an upper edge as its cache cools. The lines that leave
  the act to the seat name the two doors: first `POST /api/self/handover` with what is open and what comes next,
  then `POST /api/self/succeed`; a MAIN bound to a Program is told its Program record is its handover, and a seat
  whose choice is compacting is told what to save before the summary. A seat that has a reason to go on writes one
  line starting `No handover:` in its answer. Its successor starts in the same folder and gets the succession brief
  as its first message.
