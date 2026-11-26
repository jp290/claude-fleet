# Direction: Harden the foundation

**What a seat is told, what it starts with, what it may do and what it shares holds every time, so that teams and
systems can later be built on it.**

The six steps of the last direction, "Your own agent steers Fleet" (`docs/attic/direction-2026-10-26-your-own-agent-steers-fleet.md`), are true: building blocks, one file to share, rights at the doors, an
agent that learns Fleet from a pack. They hold in the large, not yet every time. On 7.11. every row of Fleet's defect
list that still read open (286) was held against main: 59 are already fixed and only not ticked off, 192 are really
open, and 149 of those hit the foundation (`docs/neuaufbau/befunde/10-nachmessung-2026-11-07.md`). This direction closes them, group by
group, so that whoever builds on Fleet builds on something that holds. A second reader looked across the defects at
the ground under the code (files, machines, time, what the person sees) and found what the list never named; those
are steps 8 to 13. From the owner's words come the second half of step 3 (the right start, not a bloated one), step 7 (a successor starts as its predecessor set it) and step 14 (every change traceable). Constellations come after this direction, on top of it.

The data boundary is part of every step: no step is done while personal or company text reaches a seat, a file or a
model that does not carry it.

## The way there

Each step is done when its sentence is true, and each names its check. Step 1 comes first, because every later fix
lands through it. After it, at most three steps run at a time, each as one strand with one builder and its checker;
a strand ends before the next one opens. Step 16 comes last, and only on the owner's word.

1. **The check can be trusted.** Nothing lands or stays on main without the whole suite having run on it, and a red
   test means a defect, not the weather.
   *Today:* 52 open rows. The full audit with the board tests is set for 02:00, when the workhorse is often off by the
   owner's choice, so 3 of the last 4 nights brought no result; 9 tests fail on this Mac by known cause; flaky and
   leaking tests sit in the suite.
   *Answer for the night:* the full audit runs in the evening, while the workhorse is up (`FLEET_AUDIT_NIGHTLY_AT`, a
   setting, not code). The owner's shutdown is never held up: an audit that hasn't finished stops and says so, and runs
   again at the next evening.
   *Check:* every day on which the workhorse was up in the evening has a measured full audit, and every other day says
   why not; the whole suite green on this Mac and on the workhorse three times in a row with no rerun.
2. **No message is lost or misread at a handover.** A successor reads the mail its handover names, a message reads as
   read only when it was, and no handover carries a transcript to another provider.
   *Today:* 14 open rows (329, 221–228 and others); 328 closes with K8.
   *Check:* a test that hands over at 199 and at 201 messages, and across harnesses, and finds every named message
   whole and nothing of the transcript at the other provider.
   *And:* a full seat is offered a succession at a point where it makes sense, so it saves tokens without losing work:
   at the pause right after a complete answer to the person, from the between-orders mark on. Today a resting seat
   gets that line only when its cache is about to go cold (about 50 minutes later, `server/succession.ts`, resting
   line), and never as an orchestrator, a MAIN or a seat with its own setup, which has no threshold at all. *Check:*
   a seat above the mark that has just answered the person gets the offer once, and the person's next word still
   comes first.
3. **What you see is what starts, and it is what the seat needs.** The start window, the Fassung and its hash show
   exactly what the seat gets, on every door, on desktop and phone; and what a seat gets is only what its coding agent
   doesn't bring itself: the person's words for the task, the material and the real limits with their reason; packs, a
   library and a role text come only where the task shows it needs them.
   *Today:* 20 open rows (98, 99, 106, 112–114, 138–142 and others); whether a start is bloated is unmeasured since
   10.10. (row 10: a MAIN started at 98–103k tokens then).
   *Check:* for every door that starts a seat, the hash shown before the start equals the hash of what the pane
   received; and for each kind of seat (own agent, builder, checker, lead, orchestrator) the start is measured, every
   part of it has a reader-tested reason to be there, and a seat given only its start finds its doors and its rights.
4. **Rights read the seat as it really runs.** A refusal names the missing right; a seat's mode, its edges and its
   role's rights are read from what is live, never from a stamp.
   *Today:* 14 open rows (107, 108, 144, 182, 196, 197 and others).
   *Check:* a seat whose real mode, slot or role changed under it gets the same answer at every door as a fresh seat in
   that state.
   *And:* what the harness's own classifier refuses in Fleet is knowledge, not something each seat learns by being
   refused: one pack that every Claude seat in auto mode gets names each known case (for example ending a seat it
   opened, or the same wish passed through another seat or written into a brief), why it is refused, what the seat
   does instead, and the person's exact step (a click on the board, an `autoMode` entry, or a command typed into a
   pane or over ssh, never into Fleet's input field). No pack describes a way around the classifier; a block stays
   the person's step. The classifier entries the person set belong to a setup's May and show in the share preview; a
   receiver takes them over only after their own look. *Check:* a fresh Claude seat with only this pack names the
   person's step for each case without trying the act.
5. **A shared setup carries what it should and nothing else.** Export, import and the privacy check hold for wrapped,
   quoted and renamed text; ids don't collide; the importer's own choices stay theirs.
   *Today:* 16 open rows (109–111, 167, 297–299 and others).
   *Check:* a setup made of every personal and every travelling kind of knowledge, exported and imported on a second
   Fleet: the same texts arrive, no private text is in the file.
6. **Configuring never loses a choice silently.** What a person sets in the start window is what starts, or one
   sentence says why not; a seat that stalls says so.
   *Today:* 19 open rows in the start window (190, 191, 309 and others) and 14 silent stalls (9: API errors never
   reported).
   *Check:* every refused or dropped choice and every stalled seat shows one sentence on the board within a minute.
7. **A successor starts better, as its predecessor set it.** A seat changes the setup of its successor (purpose,
   packs, subagents, through `POST /api/self/einrichten`), and the successor starts exactly so, on every harness and
   after a Fleet restart; the change shows as a + line with its author.
   *Today:* the door exists and holds within one conversation since 7.11. (`"wann": "jetzt"`); across harnesses and
   restarts it is not measured.
   *Check:* on each harness, a seat sets its successor's setup, Fleet restarts, the succession runs, and the
   successor's start holds the set parts as + lines, and nothing else changed.
8. **Fleet's state lives outside the code.** A Fleet keeps its state (`fleet.json` with its tokens, own packs,
   uploads, session streams, ledgers) in its own folder outside every repo; the checkout holds only code, and
   `.gitignore` is no longer what keeps personal text out of a commit.
   *Today:* the state folder defaults to the repo root (`server/state-dir.ts:6`, no `FLEET_STATE_DIR` here), so
   `eigene-packs/`, 784 MB of uploads and 332 MB of streams with every seat's prompts sit in `~/claude-fleet`, readable
   by any seat working there; fleet-sync refused 1554 times on an unclean worktree.
   *Check:* on a fresh copy and on this one, `git status --ignored` in the checkout lists no state, and a week of
   fleet-sync without one refusal.
9. **What Fleet points a seat to is a building block.** No pack, start text or code comment sends a seat to a loose
   file outside Fleet; machine knowledge is a personal pack with id, hash and a + line, and the reasons code rests on
   live in the repo.
   *Today:* no pack, start text or code comment points into `~/local-notes` any more; machine knowledge is the personal
   pack `this-machine`.
   *Check:* a search of the tracked files for the notes folder's name finds none outside test fixtures.
10. **Every machine's work runs in its hours and fails where the person looks.** What the workhorse is for (hub, merge
   checks, nightly audit, backup target, other providers' models) is written down, each job runs while the machine is
   up, and a job that didn't run says so on the board.
   *Today:* the nightly audit lapses when the workhorse is off; the backup ran at 03:40 into an empty night until 7.11.
   (now hourly, one generation a day, with a status file).
   *Check:* a week with the workhorse off at night: every day has its audit and its backup, or the board shows which
   didn't.
11. **Every kind of file has a keeper and a lifetime.** Logs, trails, archives, uploads, transcripts and seat folders
    each have a rule for how long they stay and who removes them; machine services don't live in seat folders, and a
    seat's end says what happens to its folder.
    *Today:* the Mac's disk is 94 % full (12 GiB free); `e2e-trail` 1.6 GB, `graphify-out` 1.3 GB, ledger archives grow
    without end, and cleaning is done by hand; the backup and the owner's page server live in `~/local-notes`.
    *Check:* two weeks without hand cleaning and the disk stays under 85 %.
12. **The person sees pages and machine state in Fleet.** Pages for the person are served by Fleet, behind its token,
    and come back with it; the board shows disk, backup and the nightly audit.
    *Today:* a local file server serves the owner's files to his private network without a token and doesn't come back after
    a restart; another serves a private folder; the board shows neither disk nor backup.
    *Check:* the board shows the three, and a stopped backup turns its line red; Fleet's own pages need its token and
    come back after a restart. Whether they replace the owner's own way of handing files over is
    his choice, not a check. What he fills in on such a page arriving at his agents as context is a later piece, named
    here so it isn't lost.
13. **No token stands in a process line.** A seat's token reaches its shell through the environment or a file, never
    through a command another process can read.
    *Today:* 32 process lines (tmux and zsh) carry a literal self token (`server.ts:11576` types `export
    FLEET_SELF_TOKEN='…'`), so any seat running `ps` can read another seat's token and act with its rights.
    *Check:* with ten seats live, no process line contains a token.
14. **Every change stays traceable.** Each change to a pack, a notebook, a role or a setup keeps who made it, when,
    why, and the text before it; one view shows how a setup changed over time, so improving a setup (by a person or by
    its own agent) can be followed and undone.
    *Today:* partly. A constellation keeps fixed versions with a hash (`server/konst-fassungen.ts`), and an agent
    carries its "derived from" chain (`server/agenten.ts:54-58`). An own pack keeps its old text only when another seat
    overwrites it (`server/eigene-packs.ts:158`); a seat's own rewrite keeps nothing (seen 7.11.: the orchestrator's
    pack rewritten, no earlier text kept). A notebook holds notes, no history; no change carries a reason; no view shows
    a setup's changes over time.
    *Check:* a pack, a notebook note, a role text and a setup each changed three times from two seats: the view lists
    all twelve changes with who, when and why, and each earlier text can be brought back.
15. **The proof.** A fresh Fleet runs a scripted day twice: seats from packs and roles, a setup shared and imported,
   a succession, a land through the check, a nightly audit, a backup.
   *Check:* both runs end with no failure that the defect list doesn't name, and the list's open rows in steps 1–14
   read zero or carry the owner's word.

16. **The public copy is today's Fleet.** Only after the proof and on the owner's word: what a stranger clones is
    the Fleet these steps describe, and step 5 of the last direction holds on it. Publishing is a normal push onto the
    existing public repo.
    *Today:* the public main is from 5.11., before steps 5 and 6 landed.
    *Check:* a stranger run from a fresh clone of the public copy passes the check of step 5.

## Limits on the way

- GLM-5.3 Flash does real building work on the workhorse; when it isn't available, a seat takes what makes sense for
  the work. Money beyond its plan needs the owner's word. Report the cost of every run.
- Models from providers other than Anthropic and Google run only on the workhorse and read trees without personal data.
- A fix that changes what the person sees: one picture where his taste decides, otherwise land.
- The parts that rest (queue, cards, MAIN) stay as they are; their rows are fixed only where a step needs it.
- Checking follows the owner's checker rules (the orchestrator's pack `working-with-this-owner`, Checkers): one full
  look, then only a short look at what was fixed; the checker's model by risk; a defect that comes back sharpens the
  order, not the number of looks.
- Nothing is deleted, renamed or rewritten in any repo's history, public or not, without the owner's literal word;
  that holds for step 8 too, which moves state out of the checkout without touching history.
- The workhorse sleeps when the owner says so; no step holds it up.

## Not now

Teams that run on their own, and other constellation work: after this direction, on top of it. The barrier for what
leaves the machine (the owner set it aside on 6.11. as not relevant right now). The chat question card
(rows 264–286, 22 of them open) and the board's own polish, unless a step needs them. An evaluator, a dispatch door, an entry
without a terminal.
