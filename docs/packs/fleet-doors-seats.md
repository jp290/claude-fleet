# Fleet's doors: opening and leading seats

Read this when you open a seat or branch, run a test instance, give `passt`, answer a child's permission question, or
inspect your constellation and harnesses. How to send your self token, the five core doors and what a 409 means are in
`fleet-doors`; forming roles is in `fleet-doors-forming-roles`; how to brief and lead seats is in `setting-up-agents`.

## Doors for opening and leading seats

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `GET /api/self/constellation` | See the constellation you stand in — the seats around you (the one that opened you, the ones you opened, their siblings; whom you may write is the mailbox door's rule) and the other positions of your saved constellation: per seat slot, name, folder (a path only under your seat root, else a hint), role, purpose title, harness, model, effort, live / ended / not started, and the address you write to, where the mailbox lets you. Never your own start, packs, rights or hash. | self token; no right; a seat outside any constellation gets an empty list |
| `GET /api/self/overview` | See what runs around you, without the owner's key: per seat of your line (with the right `overview.fleet`: every live seat) its name, harness, model, effort, state and since when, who opened it (by the line), what it waits for (a permission or trust question, unread mail as a count, a handover), context fill and whether its cache is warm; whether an agent runs behind its pane; for a seat you opened (with `overview.fleet`: every seat but the owner's own) also how long it has been idle, its branch and head as the git tick last read them and that branch's last merge check. Your own row is `me.seat`. The seats holding a position of your own saved constellation count as your line. `sources` names where Fleet reads each field and how old the git tick's reading is; a field Fleet doesn't know is `null` with its reason under `unknown`. Without `overview.fleet` you see no seat outside your line (a seat nobody opened and that opened nobody sees an empty list); with it every other seat counts too, with idle time, branch, head and last check as for a seat you opened, and the owner's own seats outside your line show only slot and state. A seat in one of Fleet's roles (MAIN, steward, lane, Orchestratorin) is never one of the owner's own. `overview.fleet` widens what the door shows and never closes it: the Orchestratorin's bundle carries it for herself, and otherwise only the owner gives it, to one running seat with `POST /api/slots/<n>/rechte {"grant": ["overview.fleet"]}`, and takes it back with `{"revoke": ["overview.fleet"]}`; a child never gets it (named in `rechte` the open answers 409, and it is not inherited) and a formed role never carries it. No message, pane or transcript text. | self token; no right; read-only |
| `GET /api/self/harnesses` | What this machine runs now: per harness its models, effort levels, whether it is available and started here, and the default model. The same catalogue the owner's picker reads; choose harness and model for a seat you open from it. | self token; no right |
| `POST /api/self/branches` · `POST /api/self/branches/open` | Open a board branch, or a session on one. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token, non-lane, non-steward, in your own repo; the child is never wider than you |
| `POST /api/self/seats/open` | Open a seat in a folder, not only a branch of your repo: `cwd`, and `harness`, `model`, `effort`, `purpose`, `bibliothek`, `packs`, `goal`, `rechte`, `permissionMode`, `role` as at the owner's open door. It is that door's own path. `bibliothek` chooses the packs in the child's start; `packs` names packs of the folder's founding plan, sent as one message after the spawn: the answer's `packsDelivered` says whether that message went through (`false` with a `reason` when not), and `plan` is always `"none"` at this door. `subagents` names the roles the child gets as Claude Code subagents (role ids it could open in: the shelf roles, roles formed here; `[]` for none); without it a Claude child with its library on gets `researcher` and `checker` (as `fleet-researcher` and `fleet-checker`); a child on another harness gets none, and Info → Setup names each with a − line. The answer's `start` names, as + lines, each pack the child's start carries and its way (in the start, or as a skill), the packs of a `role` too, and each subagent with its packs. The child's first message carries, in front of your `goal` and marked as not part of it, Fleet's note from `working-for-a-seat`; without a `goal`, your first mailbox message to the child carries it. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token, non-lane, non-steward; the folder exists and lies under `FLEET_SELF_SEAT_ROOT` (your home folder without it); your live children, through either door, stay under `FLEET_SELF_SEAT_CAP`; the child is never wider than you: under a fence (classifier, sandbox, approval) only your own harness, from Claude Code also the fenced `pi-zai`, `pi-deepseek` and `agy` (on the Mac the person's own agy without a fence, in its own auto mode: only from Claude Code in `auto` or `bypassPermissions` or from another agy seat on the Mac, either one allowed to change files, and never with a narrower `permissionMode`, from a position or a stranger's agent; an agy seat on the Mac counts as `auto`, so it also opens a Claude seat in `auto` or narrower, never in bypass), with fence, permission mode and rights no wider (a mode below yours in plan < manual < dontAsk < acceptEdits < auto < bypassPermissions is fine, so from bypass you open a seat in auto); without a fence (Claude Code in `bypassPermissions`, Codex with `danger-full-access` and approval `never`) any harness and fence, as at the owner's door, except on the Mac: there no seat opens `pi`, `pi-unfenced` or `pi-zai-unfenced`, and agy only as above (`server/kind-weite.ts#spawnNieWeiter`); your Fleet rights bound the child's, and a Claude child you open from Codex takes `manual` or `plan` when you name a mode; without one it starts in its own, never in bypass; a label that reads as a role is refused; `bibliothek` is a list of ids from Fleet's library, `false` or `[]` for none, and `true` or nothing for the folder's default (a private pack of the owner's is refused); outside Fleet's repo the door line (`fleet-doors` as a skill) comes in every case (Opening a second seat) |
| `POST /api/self/seats/<slot>/passt` | Give `Looks good` (`passt`) on the current tip of the branch of a seat you opened, so that seat may land it through `POST /api/self/branches/land`; the body names `head`, the tip you looked at (it must be the current tip), and may name `openedAt`. A later commit makes it stale, like the person's. The land row and the audit line name you. | right `branch.passt` (no role bundle; the person grants it, or confirms it at a template position); self token; only a seat you or a predecessor in your line opened |
| `POST /api/self/testinstanz` | Bring up (`{"action": "up"}`) or take down (`"down"`) a test instance to accept a visible change, built from your own worktree or with `slot` from a seat you opened or a sibling (the checker from the builder's). It ends by itself when "Looks good" comes on that branch or when your line ends; your successions keep it. | self token; yourself, a seat your line opened or a sibling |
| `POST /api/self/seats/<slot>/end` | End a live seat you opened yourself, through the folder door or the branch door; the body may name `openedAt` (the answer of the open) so a place taken over since is refused. The pane gets the same end as `retire`, and the place no longer counts against the cap. | right `seat.open`; self token; never your own opener, a sibling, a stranger or a seat in one of Fleet's own roles (409 names the reason) |
| `POST /api/self/seats/<slot>/zuruecknehmen` | Take a pack that your line named in `bibliothek` when it opened a seat out of that seat's next start: body `{"packs": ["<id>"], "why": "…"}`, optionally `openedAt`. The running start stays as it was; its successor starts without the pack, and its start shows a − line naming you. The owner does the same at `POST /api/slots/<slot>/zuruecknehmen`. It only takes out, never adds a pack or a right; the change is in the setup's history. | self token; no right; only a seat you or a predecessor in your line opened, and only a pack it named; a lane or a seat in a standing role answers 409 |
| `GET /api/self/rueckfrage` · `POST /api/self/rueckfrage` | Read or answer the permission question a seat you opened stands on: GET with `slot`, POST `{slot, kennung, wahl}` with `kennung` from the GET and `wahl` `freigeben` or `ablehnen`. Your own pane's question is the person's. | self token; only the seat's opener or the Orchestratorin, never your own slot |

## Request bodies

- **`POST /api/self/seats/open`:** `{"cwd": "~/arbeit/projekt", "goal": "…", "model": "<from harnesses>", "effort":
  "high", "role": "checker"}`. `cwd` is required and must exist; the door expands a leading `~/`. `role` is a shelf
  role (`builder`, `checker`, `researcher`, `lead`) or one you formed. Optional: `harness`, `model`, `effort`, `purpose`,
  `bibliothek`, `goal` or `aufgabe` (the first message, at most 4000 characters), `rechte`, `permissionMode`,
  `label`, `role`. Answer 200 with `slot`, `openedAt` and `cwd`, and the fields the table row names (`start`, and
  `packsDelivered` when you sent `packs`).
- **Pass `model` and `effort` every time you open a seat:** a child without them runs a default you did not choose.
  Take both from `GET /api/self/harnesses`, which lists each harness's models and effort levels.
- **Give every agy seat a folder of its own:** agy takes one seat per folder, and the door refuses a second agy seat
  in a folder another one holds (a subfolder will do).
- **Tell a seat you opened to retire when its work is done.** It ends itself with `POST /api/self/retire`; until
  then it counts against your cap of live seats.

## Opening a second seat

- **Open a seat through a door, never by launching an agent yourself:** it would escape your cap, "never wider than
  you" and the mailbox line. There are two doors, by where the seat works.
- **In a folder** (any existing folder under your seat root, a git repository or not): `POST /api/self/seats/open`,
  body above. The child gets that folder, your `goal` as its first message, the model and effort you pass, and the
  knowledge you choose with `bibliothek`: a list of ids from Fleet's library gives it exactly those packs in its
  start (`["setting-up-agents"]`), `false` gives it no library, and `true` or nothing is the folder's default (in a
  plain folder the door line as a skill, in Fleet's repo the whole library). Outside Fleet's repo the door line
  (`fleet-doors`) comes as a skill where the child did not choose it, also with a list or `false`: this skill belongs
  to the token the child holds, not to its library choice. `setting-up-agents` does not ride with the door line:
  borrow it beforehand (`GET /api/self/context/setting-up-agents`) or choose it; only its `## Leading the work`
  moment arrives by itself, in the answer after the first `POST /api/self/seats/open` per occupancy (not at
  `branches/open`), so the first child's brief is written without it. In Fleet's repo a list or `false` gives
  exactly that.
  With `role` (a role id) the child starts in a role you formed (`POST /api/self/roles`) or on Fleet's shelf
  (`builder`, `checker`, `researcher`, `lead` — the lead reads `setting-up-agents` at its open; `GET /api/self/regal`
  lists the shelf roles and only the packs choosable in `bibliothek` for your folder or `?cwd=<path>`) and gets its bundle and start
  text. Under a fence it is never wider than you in harness, fence and permission mode; in every case never wider in
  rights. The same field works at `branches/open`, with the same checks; a child in a role inherits nothing there —
  not your library choice, not your own packs — so its role and `bibliothek` are what it reads.
- **On a board branch of your own git repo:**
  1. `POST /api/self/branches {"name": "Partner"}` creates the board branch (repo defaults to your folder; `branch`
     and `base` are optional). It answers `201` with `branch` (a fresh `Partner` usually gets `branch/partner`; a
     name already taken gets a suffix), `path` and `name`. The branch's Board-Name becomes the child's label.
  2. `POST /api/self/branches/open {"branch": "branch/partner", "goal": "<what> by <when>, back to <where>."}` opens a
     free session in that branch's worktree. It answers `200` with the child's `slot`, `openedAt` and `cwd`. `fresh`
     starts a new conversation instead of continuing the worktree's newest one, and `subagents` names its subagents
     as at the folder door; a branch that already has a session answers `409` with that slot. Both branch doors
     answer `400` with `not a git repository` for a plain folder, and `… is not a workplace repo` for a git folder
     the board does not carry: use the folder door there.
- **Count your children before you open.** The folder door counts every live seat you opened, through either door,
  against `FLEET_SELF_SEAT_CAP` and refuses with 409 when it is reached; `POST /api/self/seats/<slot>/end` frees a
  place.
- **What either child gets:** its own start, your slot recorded as its opener, and your `goal` as its first message.
  It does not get your conversation, your purpose or your model. Without `rechte` it inherits the rights you were
  granted; `rechte` narrows them, never wider than yours (`rechte give … more than yours`).
- **Without a role, the branch door passes your knowledge on; the folder door does not.** Without `role` on the branch door the child inherits your
  library choice and the packs you gave yourself (`Slot.selbst`) as text, shown in its start and in Info → Setup as
  `+` lines that name you with your slot as their author ("the session in slot N"); with `role` set it inherits none of this. On the folder door it inherits
  none of this: it starts with what your body gives it (`bibliothek`, `purpose`) and otherwise like any seat at that
  door.
- **A personal pack never goes along.** Your own private pack, one that came with an imported file or one marked
  personal stays out of the choice and the packs; a seat that should read one is told its id in `bibliothek`, and
  that door refuses a private one.
- **A child is a seat without a standing role.** It can hand over, succeed, retire, read and write its own branch,
  and borrow packs. A seat's own succession is not a child: it carries its start as before.
- **Who may write whom is the door's rule, not a list you keep.** A seat writes the one that opened it, the ones it
  opened and their siblings, so a child reports to you and you pass on what your own opener needs; the rule lets
  more through (the orchestrator, the branch pair, edges, between seats without a standing role on Anthropic, and on the Mac also agy seats on a Google model: `server.ts#anthropicSitzPaar`). Your
  start's `FLEET MAILBOX` line, where your start has one, names the seat you report to; `GET /api/self/constellation`
  lists the seats of your constellation, and only a refusal's `mayWrite` lists everyone you may write now.
- **Find your seats through the constellation, not through slot numbers you kept.** `GET /api/self/constellation`
  follows the line, so after your succession or a child's you read the same seats, and a child that ended stays in
  it as ended, without an address. Write to the `address` it gives (`{kind:"session", slot}`, or `roleAddress` for a
  formed role); a position that nobody has started yet has none — open it with `"sitz": "<id>"`.
- **Read what your seats are doing at `GET /api/self/overview`** — waiting on a question, holding unread mail, near
  their handover, idle, on which branch head — rather than `./ctl.sh get /api/sessions`: it needs no borrowed key,
  and `./ctl.sh status` in your pane reads its seat lines from it.

## Subagents across harnesses

- **Claude Code: role subagents.** Fleet writes role agent files into your start folder as `fleet-<role id>`
  (`fleet-researcher` with `working-in-few-calls` and `researching-for-a-seat`, `fleet-checker` with
  `clean-and-effective-code` — for Fleet's own doors, give or borrow `security-review-of-doors`; choose the roles
  with `subagents` at `seats/open`, `branches/open` and `einrichten`).
- **Call it by the name your start lists:** a project agent with the role's bare name would win over Fleet's.
- **A read-only role keeps Bash.** It loses Write and Edit, is told to change no file, and Fleet sets no fence for
  its Bash.
- **A role you form or form again reaches your next subagent of that role at once,** through its skill
  `fleet-role-<id>`; a role that is new to your start arrives with your next start.
- **Claude Code: Bash subagents inherit `$FLEET_SELF_TOKEN`** (a probe: set in 2 of 2 runs, unset in the control), so
  the borrowing rule for subagents in `fleet-doors` holds for any non-role subagent with Bash.
- **Codex: its children borrow too.** It has subagents built in (`spawn_agent`, feature `multi_agent`). Its docs say
  a child inherits your sandbox policy and a shell keeps variables named `*TOKEN*` by default
  (`shell_environment_policy.ignore_default_excludes = true`), and Fleet sets no other policy, so the child borrows
  itself through `GET /api/self/context/<id>`. This is read, not measured: no Codex run is available here. When a
  child's shell has no `$FLEET_SELF_TOKEN`, give it the text in the spawn message.
- **pi: no subagents.** Its README says pi "skips features like sub-agents". A pi seat borrows the pack itself and
  works with it.
