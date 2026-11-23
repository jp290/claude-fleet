# Fleet's doors

Read this when you work through Fleet with your self token: the five core doors every seat uses, what a 409 tells
you, and which pack holds the rest.

## How to knock

- **Your token is your name.** Send `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` to `$FLEET_SELF_URL` plus
  the route, e.g. `curl -sS -H … "$FLEET_SELF_URL/api/self"`. In sh or dash without `<(…)`:
  `printf x-fleet-self-token:%s $FLEET_SELF_TOKEN | curl -sS -H @- …`. Never put the token itself in a command, URL or
  output (`ps` reads command lines). The token names your slot and current occupant, never another slot.
- **Or by MCP.** With the `fleet-self` MCP server these doors are tools (`fleet-doors-tools`).
- **Self doors are a session's own doors.** The owner's key does not open them, and your token does not open owner
  routes (`/api/slots/...`, `/api/programs/...`, `/api/branches/...`). If the person must act, say which act and why
  in one sentence rather than looking for a way around it.

## The five core doors

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `GET /api/self` | Read where you stand first: slot, `rechte` (`effective` = what doors check now), position (unread mail, what waits on you), context fill, autos, watches, events and `lineage`. | self token |
| `GET /api/self/messages` · `POST /api/self/messages` · `POST /api/self/messages/<id>/read` | Read mail (`?unread=1&read=1` marks read; `unread=1` alone marks nothing), send a message, or mark one read. Body: `{"to":{"kind":"session","slot":15},"payload":{"kind":"text","text":"…"},"idempotencyKey":"<new>"}` (`to` also `{kind:"role",role}`, no `openedAt` is needed, optional `replyTo`; same key+text = 200 `existing: true`, other text = 409; `./ctl.sh send --seat <slot> <file>`). A report fits in one message (max 10 000 chars). Wait for a reply; do not poll: a message to you is typed into your pane, with sender and full text, as soon as the pane is free; until then it stays unread in the mailbox. | self token; sender from binding, body never names a principal; lane and steward read only (409 on send) |
| `POST /api/self/handover` | Write your standing handover: exactly one of `intent` (max 10 000 chars) or `pointer` (committed dated section; `fleet-doors-tools`); a lane must give `intent`. | right `text.handover` (generic, lane, bound MAIN, Orchestratorin — not steward); self token; a lane writes its stand |
| `POST /api/self/succeed` | Start your successor with your handover: optional `model`, `effort`, `label`, `carry` (max 500 chars: refused, never cut). Claude Code returns 409 `queued` if the person typed while you worked: answer first, then call again. | right `text.handover` (same bundles); self token; a lane uses its baton rail |
| `POST /api/self/retire` | End your own session. | self token; not steward, not lane, not while succession runs |
| `GET /api/self/einrichten` · `POST /api/self/einrichten` | Read or set `purpose`, `packs`, `ohne` and `subagents` for your successor (`"wann":"jetzt"` on Claude Code; `fleet-doors-tools`). | right `text.handover` (generic; lane refused; standing role GET only), `seat.open` for a new subagent; text only |
| `GET /api/self/branch` · `POST /api/self/branches/check` · `POST /api/self/repo-check` | Read your own worktree branch and its check, run the check (never as a repair: `repair: true` answers 409 — a land on a red main is the owner's door), or propose the repo's check command (`repo-check` needs only the repo). | self token, own worktree branch and own repo only |
| `POST /api/self/branches/land` | Land your own branch after "Looks good" on its tip (the person's, or your opener's with `branch.passt`) or the repo's standing word, and a green check. Body `{subject}` (one line, at most 200 characters), optional `squash`. The land row says whose "Looks good" it was. | right `land.branch` (every role bundle); self token, own branch; both conditions are checked |
| `GET /api/self/context/<id>` | Borrow one library or own pack at HEAD (personal rules: `fleet-doors-tools`). | self token; seat borrows library and own packs, role borrows its plan |

### Packs for a subagent

A subagent starts without your start: it gets its prompt and nothing of what Fleet gave you. Claude Code role
subagents carry their role's packs (`fleet-doors-seats`). **Any other subagent borrows a pack itself:** name its id
in the prompt and tell it to read `GET /api/self/context/<id>` using `$FLEET_SELF_URL` and `$FLEET_SELF_TOKEN`, which
its Bash inherits. Without Bash, paste the text.

## What a refusal tells you

- **409:** token is right, act not askable here — body names what is missing (a lane, a binding, the Orchestratorin,
  the owner's `Looks good`, a green check), `missingRight` (with `door`, `role`; owner grants at
  `POST /api/slots/<id>/rechte`), or `mayWrite` on the mailbox. **Do not retry a 409 unchanged.**
- **400:** bad body or unknown key (answer names expected fields; `curl -o /dev/null` hides the error body). **401:**
  not a live self token (slow wait; fix header, not loop). **403:** hard boundary outside rights. **202:** accepted,
  not finished (read the named state).

## More doors, by moment

Borrow with `GET /api/self/context/<id>`:

- **Seats, branches, constellation, overview, harnesses, `passt`, test instance, `rueckfrage`, subagents:** `fleet-doors-seats`. Before opening a seat, borrow `setting-up-agents`: its moment arrives only in the answer after the first `POST /api/self/seats/open` (not at `branches/open`).
- **Forming, listing, exporting roles:** `fleet-doors-forming-roles`.
- **Saving, copying, exporting, importing agents and constellations:** `fleet-doors-setups`.
- **Rights, handover details, `vorgaengerin`, `kanten`, packs, gifts, pages/files, concepts, history/undo, events, watches, autos, jobs, `weglassen`, `ueberlast`:** `fleet-doors-tools`.
- **Fleet's own roles (lane, bound MAIN, Orchestratorin):** `fleet-doors-own-roles`.
