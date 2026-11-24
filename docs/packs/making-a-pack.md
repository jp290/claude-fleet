# Making a pack

Read this before you write a context pack or change one. How to write any text for agents is
`docs/start/writing-for-agents.md`, and how a note becomes knowledge is the pack `how-fleet-remembers`. This covers
only what is particular to packs: when one is born, what goes in and which form of a sentence carries, how it is cut
and registered, what the checks demand, whom it reaches, and when a change to it is due.

A pack teaches how to do a kind of work: the orientation, conventions, standards, traps and tool choices of one
situation. It earns its place when it holds what an agent can't infer from its model and doesn't get from the
server. The model knows how to land a branch in general; it doesn't know that the land door here compares your
check against the entry's base and answers 409 otherwise. That sentence is pack material. "Run the tests before
you land" is not.

## When a pack is born

- **From use.** A lesson that came back, a correction the owner gave twice, or an idea the owner brought. One episode
  is a note, not a rule. A single correction that a pack already covers changes that pack (When a change is due).
- **One moment.** A pack serves one moment to read it, and its first line names that moment in one sentence. When a
  second moment needs the same rules, split the pack along the moments (Shape and size) instead of widening the
  first line: a pack whose moment needs a paragraph to name it is two packs, and a seat pays for the half it doesn't
  need. A sentence whose moment belongs to a pack someone else holds goes there as a proposal, not into your own
  (Which form of a sentence carries).
- **Principles, not a collection of single cases.** The rules follow from the picture, and each rule carries its
  reason (What goes in), so the reader judges a case no rule names. A pack that lists cases without the principle
  behind them is not written yet: write the principle, and keep a case only where the picture alone would not get
  the reader there.
- **Ask of every sentence: would it be true on another Fleet?** Yes: it goes into the pack, which travels with a
  shared setup. No, but it holds for weeks (a host, an account, a demo that must stay up): it goes into the local
  binding, the personal pack `this-machine` (`POST /api/self/packs` with `"personal": true`; the orchestrator reads it; a free seat carries it when the person names it at its open, through its predecessor's `einrichten`, or as a gift to its line; a lane or MAIN never reaches it), never into the repo, because tracked files carry no hostnames,
  addresses or names. No, and it changes by the hour (usage, what runs where): a script measures it, no text holds
  it.
- **A number that belongs to a setting stays out.** A threshold in a text goes stale silently and overrides the
  setting the owner sees and changes. Name where the setting lives instead.
- **What the server enforces stays out.** Nothing lands without a green check and nothing deploys over an unjudged
  red audit; a pack doesn't repeat that. It says what the door can't know: what to read before you knock, and what
  its answer means.
- **Other homes.** What something is and why it matters is a concept. A standing owner decision is an entry in the
  owner's corrections. A fact only you need stays in your notebook.

## What goes in

- **The picture first.** Before the rules, say in a few sentences what good work in this situation looks like and the idea the rules follow from, so an agent can judge a case no rule names; keep a rule only where the picture alone would not get it there.
- **The moment to read it,** in the first line: "Read this before you land, deploy …". Name the role it is for.
- **Rules as a sentence with its reason,** half a sentence each: "Trigger a deploy once: the door answers 202 and
  the verdict comes with the next boot." The reason lets an agent judge a case the rule didn't foresee. A rule
  opens with a short bold lead that names it, then the sentence, then its reason. The lead is the rule's address:
  a commit, a probe, a correction and a discussion point at it, so keep it stable when you reword the sentence.
  Nothing else is added to a rule: no id, no field, no scope line; what Fleet knows about a pack (its history with
  reasons, its probes, who changed it) lives beside the text, not in it.
- **Traps with their trigger and their counter-probe.** What you see when you are in it, and the one read that
  tells you.
- **The check that ends the work,** so a finished report rests on an observed result, not on a plan.
- **Pointers, not pastes.** A route, a file and symbol, another pack. Fleet shows what every setup reads, with
  source and size, so a pointer costs little and stays current.
- **No incidents.** Dates and stories explain why a rule exists; they go into a measurement note under
  `docs/messungen/` or into the commit that changed the rule, and the pack points to neither. A reader who starts a
  session reads the rule, not the history. The
  reason itself stays with the rule. In a pack that gets published (everything in `docs/packs/`), say the reason in
  your own words, without the person's words and date. The land check refuses only a quotation of the form
  "Owner DD.MM." there; the rule is wider than the check. In a pack marked personal, which never leaves this Fleet,
  the person's word with its date is a reason, not a story (next section).
- **Every claim about the system checked** in the code or on a route before it goes in. The notes a pack grows out
  of are often months old and the code has moved since, so a claim holds only as you read it today.

## Which form of a sentence carries

A sentence in a start carries when the seat acts on it at the moment it matters. One count points to four forms:
20 corrections one person gave over four days, mostly to one seat, each checked against the start texts of the
seats that read them afterwards and sorted by one counter (`docs/messungen/2026-11-08-welche-form-traegt.md`). The
numbers are small, and each point below says how many cases carry it, so treat them as the best evidence so far,
not as a law.

- **Name the moment, not a state.** A rule opens with the moment it applies in, the way a pack's first line does:
  "Before you send new work to a resting seat, read its `cacheWarm` and its tokens; cold and holding a large
  context, ask it to hand over first." A sentence that said instead "Under 25 % the seat has the context and often
  a warm cache" described how things usually are: the seat that read it sent work to a seat whose cache had gone
  cold, and that seat paid for its whole context again. This is the weakest of the four: one case, the effect of
  the reworded sentence is not yet seen, and a reader test given the numbers chose the same with either order.
- **Name an act someone can see, and give its reason.** Write what the seat writes, sends or leaves untouched, not
  a judgment it should make. Three corrections written as a visible act with their reason were not seen to come
  back. One written as a judgment (a rule to report only what matters) came back the same evening, and that
  relapse is also the first of the six that the next point counts, so it is weak evidence for either. All three
  that carried had a reason, so the count can't say what the reason adds on its own. The reason in a published pack
  is your own sentence; in a pack marked personal it can be the person's word with its date (What goes in, No
  incidents).
- **Say a rule once in a start.** Of the four corrections whose sentence already stood in the start and still
  didn't carry, three had a second sentence in the same start that said the opposite. In one of them the seat
  followed now one, now the other: six relapses over three days. So when you write a rule, search the packs that
  stand beside it in that start for a sentence that says the opposite, and replace it: in your own pack yourself,
  in another's through its holder (next point). This is not aligning packs that differ on content (Changing a pack
  that already exists).
- **Your own pack changes in the same turn; another's waits for its holder.** A correction a seat wrote into its own
  pack stood in its next start 7 of 7 times. One meant for a Fleet pack the seat didn't hold went out as a proposal
  and stood unchanged in every start while it waited for a build step. So propose the change in the same turn, to
  the seat that wrote the pack, or for Fleet's library to whoever keeps Fleet's packs (in Fleet's own repository the
  orchestrator, who lands them): the sentence it replaces, the new sentence and the person's words. Meanwhile say
  the rule in your own pack; with no pack of your own yet, write one (`POST /api/self/packs`). Whether your own
  sentence is enough while the opposite one still stands beside it is not yet counted.

## Shape and size

- One Markdown file in `docs/packs/`, in English, with one `#` title and short `##` sections built for scanning. The
  title line is the anchor the registry points to.
- A registered section runs from its anchor line to the next heading of the same or a higher level, subheadings
  included. So a pack anchored on its title is delivered whole, and a pack that lives as a `##` section of a
  larger document (`nachfolge-klug` in `docs/controller.md`) ends at that document's next `##`. Extend such a pack
  with `###` subsections under its anchor, and its registry entry follows.
- A pack is as long as its rules with their reasons need. There is no byte limit beyond the two the checks hold (What the checks
  demand), and nobody shortens a pack to reach one: a rule cut for length loses the reason that lets the next reader judge a case. A start carries few
  packs and every line in it pulls attention, so what a start costs is decided by which packs stand in it and which
  way each takes (box, skill, borrow), not by cutting text. Where you have more to say than one reading carries,
  split it along moments, into a `##` section or a second pack, and the pack says when to go there.

## Registering it

The registry is `.fleet/context-packs.json`, one entry per pack. Copy a neighbour's entry (`setting-up-agents` for
a pack of its own file, `testinstanz-abnahme` for a section with a variant) and change what differs:

- `id`: lowercase and hyphens, the file's name.
- `useWhen`: one line of at most 120 characters, written as the moment to read, because it is the line a seat
  sees in its reading hints.
- `triggers`: when the plan selects the pack. `always` and `verification` ride every lane and MAIN founding;
  `orchestration` comes with the founding of a MAIN; `visible-surface` is read off a card whose surface names `src/`
  or `public/`; `measurement`, `jev-use` and `harness-selection` come from a card's text
  (`context-manifest.ts#taskContextTriggers`). `landing` goes only to the anchor block of the merge resolver and its
  repair round (`server.ts#landingAnchorBlock`), which takes no pack of the register: a register pack with `landing`
  reaches a seat only through a borrow in Fleet's repository, which opens every trigger. The borrow before a land is
  `verify-e2e`'s addition `vor-dem-land`, through `verification`. Five triggers already bring built-in packs of
  `context-packs.ts`: `always` brings `portable-core` and `konzept-claude-fleet`, `verification` `verify-e2e`,
  `landing` `land-mechanics`, `jev-use` `jev-use`, `harness-selection` `harness-adapter`. `seat-start` (in Fleet's
  repository) and `seat-start-any-repo` (in any folder) come with the start of a seat without a standing role;
  `seat-choice` puts the pack in a seat's catalogue, where it comes only when someone picks it, unless it also
  carries a seat trigger of that folder: with `seat-start` it comes unpicked in Fleet's repository
  (`server/sitz-wissen.ts#nurAufWahl`). `fleet-doors` (the core door reference) also comes unpicked as a skill to a
  seat outside Fleet's repository that a session, a file or an agent opened, or that runs on another harness than
  Claude (`server/sitz-wissen.ts#mitTuerenSkill`); `setting-up-agents` is not in `mitTuerenSkill`: a seat chooses or
  borrows it beforehand (`GET /api/self/context/setting-up-agents`), and its `## Leading the work` moment arrives in
  the answer after the first `POST /api/self/seats/open` per occupancy (not at `branches/open`).
  `orchestrator-start` is reserved for the five packs of her start, which carries no other trigger.
- `sources`: `path` and `anchor` (the heading line; `context-sections.ts#sectionSpan` takes the line equal to it,
  else the line that starts with it, and refuses more than one as `source-anchor-ambiguous`, so write the whole
  line), an `id`, a `sorte` (`anleitung` for how-to, `wissen` for background) and `positions` per role: `box`
  comes with the start, `ausleihe` arrives as the useWhen line and is borrowed with `GET /api/self/context/<id>`
  when the moment comes.
- `hardness`: `hard` or `guidance`. It only labels the pointer ("Bindend" or "Hinweise"); it enforces nothing.
- `estimatedBytes`: the exact byte count of the cut section (`context-sections.ts#sourceSection`). One test pins its
  pack to the exact figure; set yours exact too, and set it again after every edit.
- The rest is vocabulary: `group`, `harnesses`, `modes`, `requiredCapabilities` (`tracked-source-read` for a
  tracked Markdown source), `evidence: tree-anchor`, `owner`, `status: active`.
- Optional anatomy: `varianten` give a role's variant its own Kern (`live-bau` today), and `zusaetze` add sources
  under a condition. A Zusatz may bring one MCP server (name, command, args); Claude applies it, the other
  harnesses don't yet, and no pack uses it so far.
- Optional `moment`: a moment Fleet sees itself, where it brings one section of the pack without the seat opening
  anything: `{ "door": "POST /api/self/seats/open", "anchor": "## Leading the work", "on": "first" }` puts it into
  the door's first answer per occupancy, `"on": "refusal"` into its first refusal, and `"event":
  "succession-threshold"` into the threshold hint. The section runs from the anchor to the next heading of any level,
  at most 2 kB (`context-moment.ts`), so a subheading decides what stays behind. An event's section is typed into
  the pane: no quote, apostrophe or backtick. The doors and events Fleet serves are listed in `context-moment.ts`.

## What the checks demand

- The validator refuses a source path that is not tracked. `git add` the new file before you run anything, or every
  plan check marks the pack `manifest-invalid` without saying why.
- **No pack goes into the fixed box of a start without a passed probe.** The box is read by every seat of its tree
  from the first turn, so its place is proven, not assumed: keep a probe under `docs/packs/proben/<id>.md` that shows
  the pack changes what a seat does there, and put a pack without one as a skill or on choice. The start labels a
  pack with a probe file as proven and one without as unproven (`server/sitz-wissen.ts`), so the label travels with
  the pack; move a pack into the box with its probe, and leave the probe beside it when the moment shifts.
- The anchor must be present and unique in its file; a `useWhen` over 120 characters or with a line break is
  invalid; unknown keys and values are refused. The validator names the code, not the fix: read the code's name
  (`USE_WHEN_INVALID`, `SOURCE_ANCHOR_MISSING`, `SOURCE_PATH_MISSING`) and look up its rule in
  `context-pack-validator.ts`.
- `server/pruefpraxis-pack.test.ts` reads the manifest and the pack at `HEAD`, so before the commit it stays green over
  an edit that breaks it. Run it again after you commit.
- Run before you commit: `bun e2e/pins.ts`, `bun e2e/context-plan.ts`, `bun e2e/context-packs.ts`, and
  `bun test server/fassung.test.ts server/pruefpraxis-pack.test.ts`. Then `bun ci/merge-check.ts <branch>`; the
  orchestrator lands. A red in a job your change can't have touched: run that test on your branch and on main
  before you blame the change.
- Two sizes are held by a test. The core door pack `fleet-doors` stays at most 6000 bytes
  (`server/self-tueren-pack.test.ts`), because it comes as a skill to every seat outside Fleet's repo; a `moment`
  section stays at most 2048 bytes (`context-moment.ts#MOMENT_MAX_BYTES`). Put the detail into `fleet-doors-tools` or
  another section and point to it rather than pass the limit.
- No real hostname, address, name or token in the file. The `leak-pin` lines of `bun e2e/pins.ts` catch addresses
  and the configured hosts. Names they can't know: the local grep for them is in the personal pack `this-machine`
  (Publishing claude-fleet), and it must come back empty.

## Whom it reaches

- A pack only helps where it is loaded. Registered pointers reach lane and MAIN foundings through their triggers.
  A seat without a standing role (a branch session, a free session) gets every pack of the library with the trigger
  `seat-start-any-repo`, and in Fleet's own repo also `seat-start` (`server/sitz-wissen.ts`). In Fleet's repo the
  library is on by default and the owner can switch it off for one session when opening it; a new free Claude session
  from the start window starts slim, though, and carries of the library only `working-with-the-owner` unless packs
  are picked (`server/schlank-am-board.ts`); in another repo a seat
  starts in its own setup, and the library comes only when it is chosen at the door (`server.ts#seatLibraryOn`). In a Claude seat a pack
  stands verbatim in its start when its way is `start`: the way its pick names, or for a pack without one its place in
  `SEAT_BOX` (`server/sitz-wissen.ts#isBox`); every other one is a Claude Code skill, and its useWhen line is the
  description Claude matches, so write it as the moment. Give a pack `seat-start-any-repo` only if it holds in any
  repository: a seat working on someone's recipe collection pays for every line about landing Fleet. Whether seats
  open the skills: `bun server/bibliothek-messung.ts <transcripts>`.
  The orchestrator's start loads exactly the parts `ORCHESTRATOR_PACK_QUELLEN` lists (`server/orchestrator-start.ts`: a pack
  whole, without some sections, one section, or a section at a register anchor); any other pack reaches her
  only through a line under "Read when you need it" in her role, which is the owner's text. Propose that line in
  your report, as one sentence that names the moment and the path.
- **Her start is listed twice.** `e2e/programs.ts` keeps its own list of her start texts (`ORCH_START_FILES`), and
  the merge check runs that module itself whenever a changed path lies in its footprint (`ci/big-units.ts`:
  `programs` is one of the big units; `server/orchestrator-start.ts` and the pack files its code reads are in the
  footprint, while a pack no unit's code reads owes no big unit, `docReads`); the full audit after the land runs it always. A change to `ORCHESTRATOR_PACK_PATHS` changes that list too,
  and `FLEET_E2E_MODULES=programs ./e2e-isolated.sh` proves it by hand before the land.
- A pointer is read less than you think. Measured in October for one pack: Claude lanes didn't open it as a
  pointer, Codex lanes mostly did (`docs/messungen/2026-10-08-pack-zeiger-gelesen.md`). If the work can't go well
  without it, give it `box` for that role, or name it in the brief.
- Give it one cold read before it goes into a start (`writing-for-agents`, principle 10): a fresh agent says its
  goal in one sentence, its first three acts, where it stumbled, what is missing, and which generic pattern this
  text might provoke. What it stumbles over or calls generic is the result.
- Whether a pack helps shows only across runs that end in a check. A with-and-without comparison (same task, fresh
  sessions, only the pack varies) is the way to know; until one has run, say the benefit is unproven rather than
  claim it.

## When it grows out of notes

- Write a table beside the pack, note by note: the sentence that now carries it, or the reason it is stale. That
  table is what makes deleting the notes safe. Keep the incidents there as dates.
- Judge each note as it reads today, against the code, not against the plan that listed it. Parts that are
  overtaken are named and not carried.
- A note that holds a host, an account or a demo goes into the local binding, not the pack.

## Changing a pack that already exists

### When a change is due

- **A correction from the person.** In the same turn (`working-with-the-owner`). Change the sentence it corrects
  rather than add one beside it, and search the start for the sentence that says the opposite (Which form of a
  sentence carries). A correction replaces the sentence it corrects and leaves nothing behind: an old sentence
  beside a new one is now one, now the other (How you change it). Your own pack you change yourself. For a pack
  someone else holds (another seat's own pack,
  Fleet's library), propose the change to its holder in the same turn, as that point says, with the person's words:
  the proposal is not published, and the holder needs the words to judge the sentence.
- **A line "Missing in my start:".** A report names what its start lacked. Look in the packs that start carried
  first. If the sentence isn't there, add it at the moment it belongs to. If it is there, the fault is its form or
  its reach (a pointer not read, a skill not opened, an opposite sentence beside it), and that is what you change.
- **A defect that came back.** When a seat makes the same mistake again while a sentence about it stood in its
  start, sharpen that sentence (its moment, its act, its reason, the opposite sentence beside it) rather than add
  one more check: a check reports the mistake after the seat made it, and the sentence is what the seat reads
  before it acts.
- **A sentence a review counts as not carrying.** A review that holds corrections against the start texts of the
  seats that read them afterwards names sentences that stood and were not acted on. Treat each like a defect that
  came back.
- **A stale fact.** A claim about the system that the code no longer does. Read the code, and change the sentence
  when you meet it, in your own strand: the code holds.

### What is not a reason

- **Length.** Shortening for its own sake loses rules with their reasons (Shape and size). A rewrite that says the
  same more clearly is a change; it keeps every rule and every reason, or names each one it drops and why.
- **Making two packs agree on content.** Where they differ on which model, which way or which tool, the model
  decides what fits its work (below).
- **One episode with no correction behind it.** A mistake seen once is a note in the notebook
  (`how-fleet-remembers`). When it comes back, it is a defect that came back.
- **Your own view against the person's rule.** A rule that rests on the person's word changes only with a newer
  word of theirs. Read their entry in the corrections (`k-owner-korrekturen`) before you touch it, and when you
  think it should change, say so with your reason, to them or, if you work for another seat, to that seat. When a
  pack and their corrections disagree, the question goes to them, not into the pack.

### How you change it

- Read its earlier versions first (`git log --follow -p <file>`): a later edit may have lost a rule without a reason.
  What an edit loses without a reason is brought back; what it drops with a reason stays out, and the commit says
  that reason.
- Two packs that disagree on content (which model, which way, which tool) are not a defect: the model decides what
  fits its work, and nobody aligns them. Two sentences in one start that disagree on how the seat deals with the
  person (asking, reporting, numbering, shortening) are a defect: in the count above the seat followed now one, now
  the other. So a correction replaces the sentence that says its opposite, wherever it stands in that start. At a
  limit (a person's data, anything public, anything that can't be undone) the conflict is resolved in the text as
  well, because there a model easily takes the weaker rule.

## Before you hand it back

Branch tip, merge-check exit code, the pack's size in bytes, the registry entry's roles and triggers with one
sentence why, the proposed role line, and one sentence on what was missing from your start.
