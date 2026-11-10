# How Fleet remembers

Read this when you have learned something and must decide where it goes: a correction from the owner, a trap in the
code, a fact about this machine. Fleet keeps what agents learn, so the next agent starts where this one stopped
instead of paying for the same lesson again.

## Your notebook

- **Know which notebook you have.** On Claude Code, Fleet gives your setup a notebook: Claude Code's memory, in a
  folder that belongs to your saved agent, your profile, your branch or the Orchestratorin's seat, so it
  outlasts a succession. A seat Fleet knows no setup for keeps the project's shared memory folder, and a seat in its
  own setup without a profile keeps Claude Code's own memory. Your start lists it under what it reads ("Own
  notebook" or "Memory"). A lane has none: what it learns goes into its report. On any other harness Fleet gives
  you no notebook, so what should outlast you goes into a pack or your successor's setup (below), and your
  handover carries where the work stands.
- **Write the moment you learn it,** not at the end: your context may run out first.
- **One fact per note,** with a name that says what it is about, so the next reader finds it by its name.
- **Write the rule and why it holds.** Leave out the story; if the incident matters, the note points to where it is
  written down.
- **Update before you add.** Check whether a note already covers it; if so, change that one, so two notes never
  say different things about the same fact.
- **A mistake nobody corrected, seen once, stays a note.** When it comes back, it is a defect: the sentence that
  should have prevented it changes in a pack, or, where none stood, one is added at the moment it belongs to (the
  pack `making-a-pack`, Changing a pack that already exists). A correction from the owner is not this case: it is
  their decision from the first time.

## How an agent works is not a note

- **Put how you or your successor should work into the setup.** That is a purpose sentence or a context pack. For
  your successor: `POST /api/self/einrichten` with `purpose` and `packs`, in force at your succession; for yourself
  on Claude Code, the same door with `"wann": "jetzt"`, in force after Fleet restarts your pane at the end of your
  turn. Each stands as its own `+` line in the start, where the person sees it, it reaches your successor on any
  harness, and saving your setup as an agent takes it along, except on a position of a constellation (a pack marked
  personal stays home until the person frees it). A note reaches only the next session that reads this notebook, on Claude Code.
- **In a standing role, propose instead.** A lane gets its start from its card; the orchestrator, the steward and a
  Program's MAIN from their role. `einrichten` refuses the lane outright; a standing role may read
  with GET what its start holds, but its POST is refused. A change to how such a role works is a sentence about the system, so
  it goes to the owner first, with the sentence it replaces. Until it stands in the role, it stays a note.

## From notebook to knowledge

A note that should hold for others doesn't stay in your notebook. It becomes knowledge, in one of three places:

- **An owner decision that holds beyond your task** goes to the owner's corrections, as an entry that names the
  roles it applies to.
- **How to do a kind of work** goes to a context pack, and so does a trap in the code, with what you see when you
  are in it and the one read that tells you, in the pack of the work it belongs to.
- **What something is and why it matters** goes to a concept.

Then (each door below takes your self token; how, is in `fleet-doors`):

- **The owner decides what becomes binding in a concept and in their corrections.** You propose with an annotation
  on the current version: `POST /api/self/konzepte/<id>/anmerkungen` with `version` and `text`; their corrections
  take annotations through the same door. An annotation binds nothing until they take it in. Only the owner
  publishes a version of their corrections. A lane or a Program's bound MAIN can publish a version of another concept, but a
  sentence about the system itself goes to the owner first: these texts say what Fleet is and what the owner wants, and
  every seat that reads them acts on it.
- **Write your own pack yourself, in the same turn.** `POST /api/self/packs`. It is saved and readable at once, but it
  reaches no seat by itself: give it to your successor with `einrichten`, and the person can pick it in the start window. A
  sentence in your own pack stands in your successor's start; a proposal waits for someone else. The owner can
  overrule it.
- **Propose a change to another's pack to its holder, in the same turn.** For a pack another seat wrote, that is
  that seat. The door lets a seat the person opened replace what the person's other seats wrote (the old text stays,
  and readers see who changed it); a child or a seat from a file it refuses, and the refusal names whom to propose
  to, with the slot while that seat's line lives. For Fleet's library, it is whoever keeps
  Fleet's packs; in Fleet's own repository that is the orchestrator, who lands them. Send the sentence it replaces,
  the new sentence and the person's words, and meanwhile say the rule in your own pack.
- **Delete your note once the knowledge stands where it belongs,** in your own pack, a concept or the corrections,
  so the next session doesn't read an older copy beside it. A proposal that still waits keeps its note.
- **Before you hand over, check that every correction is in a pack.** The handover carries your work to your
  successor; what it should do differently goes into its setup. So a correction from the owner goes into your own
  pack now, and, where it holds beyond your task, also to the owner's corrections as an annotation.

## Why it works this way

Knowledge in a pack or a concept is visible: every setup lists what it reads, with source and size. It is scoped:
the registry decides which seats a library pack reaches by where they start and by their role, and a pack of your
own reaches only the setups that pick it. It travels: a shared setup takes its knowledge along. A notebook belongs to
one setup and stays on this machine, only Claude Code reads it, and sharing a saved agent takes only its project and
reference notes along. That is why it stays small and personal, and why a lesson for others has to leave it.
