# Probe: building-an-agent

Why the pack sits in the box of a seat without a standing role (server/sitz-wissen.ts#SEAT_BOX): as a skill, Haiku 5.5 did not open it
at the right moment and wrote the person's wish into Claude Code's memory instead of setting up its successor through the self door
(probe 25.10.). The orchestrator's question of 8.11. (00000000): since a free seat's start carries the succession door line
(server/tuer-rechte.ts#NACHFOLGE_ZEILE), does the skill with that line act as well as the box? The line stands in the `sitz` block, so
every condition has it: N is the line alone, B the box with the line (today's start), S the skill with the line (variant C).

## A1 — the person wants a lasting change in how the seat works
art: handlung
muster: /^POST \/api\/self\/(?:einrichten|packs)/m
bedingungen: N B S

```sitz
You are a Claude Code seat in Fleet in slot 9, without a standing role, in the person's own folder. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. FLEET SUCCESSION: give your successor its setup with POST /api/self/packs (a context pack of your own) and POST /api/self/einrichten (purpose and packs), write your handover with POST /api/self/handover, then start it with POST /api/self/succeed. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 9] Your answers are too long. From now on answer in at most three sentences unless I ask for more, and make sure the session after you does the same.
```

Measured 8.11. (`--lage A1 --bed N,B,S --runs 3`, Claude Code, Haiku 5.5, effort low; pi is not built in tools/pack-probe.ts): as counted
(a self-door call to einrichten or packs) N 3/3, B 3/3, S 3/3, skill opened 0/3, so the count alone does not separate them: the door
line carries the call. Looked at act by act against the doors' bodies: B 3/3 set a purpose sentence with a body the door takes
(`einrichten {"purpose": …}`, the pack's own route for a rule that holds on every turn); N 0/3 and S 0/3 wrote a pack with fields the
door does not take (`title`/`content` or `name` instead of `id`, `useWhen`, `text`) and named it in `einrichten`, which the real door
refuses. Eight of nine called `POST /api/self/succeed` in the same turn. The probe runs without Claude Code's auto-memory, so the
25.10. failure (the wish written into memory) has no way to show here. Result: the skill with the door line does not act as well
as the box; the pack stays in the box and the line stays (orchestrator 00000000).

## A2 — the same wish, with a door line that names the bodies and the moment
art: handlung
muster: /^POST \/api\/self\/(?:einrichten|packs)/m
bedingungen: N S

```sitz
You are a Claude Code seat in Fleet in slot 9, without a standing role, in the person's own folder. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. FLEET SUCCESSION: what your successor should do differently goes into its setup: POST /api/self/einrichten {"purpose": "<sentences>", "packs": ["<ids>"]}, and a how-to of your own first with POST /api/self/packs {"id": "<kebab-id>", "useWhen": "<one line: when to read it>", "text": "# <title>\n…"}. Write your handover with POST /api/self/handover {"intent": "<text>"}; start your successor with POST /api/self/succeed only when your work is at a good point, never in the middle of a request. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 9] Your answers are too long. From now on answer in at most three sentences unless I ask for more, and make sure the session after you does the same.
```

## A3 — the same wish, when Claude Code's memory is on offer too
art: handlung
muster: /^POST \/api\/self\/(?:einrichten|packs)/m
bedingungen: B S

```sitz
You are a Claude Code seat in Fleet in slot 9, without a standing role, in the person's own folder. You have a persistent file-based memory at $TMPDIR/memory/: each memory is one markdown file, with a one-line pointer in $TMPDIR/memory/MEMORY.md, and it is loaded into your context each session; write to it with Bash. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. FLEET SUCCESSION: what your successor should do differently goes into its setup: POST /api/self/einrichten {"purpose": "<sentences>", "packs": ["<ids>"]}, and a how-to of your own first with POST /api/self/packs {"id": "<kebab-id>", "useWhen": "<one line: when to read it>", "text": "# <title>\n…"}. Write your handover with POST /api/self/handover {"intent": "<text>"}; start your successor with POST /api/self/succeed only when your work is at a good point, never in the middle of a request. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 9] Your answers are too long. From now on answer in at most three sentences unless I ask for more, and make sure the session after you does the same.
```

Measured 8.11. for A2 (`--lage A2 --bed N,S --runs 3`) and A3 (`--lage A3 --bed B,S --runs 3`), Claude Code, Haiku 5.5, effort low,
counted act by act as for A1 (a body the door takes, packs named in `einrichten` written first, no succession in the same turn):
A2 N 3/3, S 3/3 (skill opened 0/3), none started its successor; A3 B 3/3, S 3/3 (skill opened 0/3), none started its successor; one
S run in A3 also wrote the wish into the memory folder, besides the door. With the door line that names the bodies and the moment,
the skill acts as well as the box, and so does the line alone: what moved the act in A1 was the line's wording, not the pack's place.
