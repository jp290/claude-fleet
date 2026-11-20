# Fleet's doors

Read this when you work through Fleet with your self token: before you look for a route, open a seat, hand over,
or read a refusal.

## How a door decides

A door is a route under `/api/self` plus what it checks. Fleet holds the rules; your token says who knocks. Seven
things decide every answer, and the tables below are these seven, door by door.

- **Your token is your name.** Send it as `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` to
  `$FLEET_SELF_URL`, the server's base address: append the route, as in `curl -sS -H … "$FLEET_SELF_URL/api/self"`.
  In a shell without `<(…)`, such as sh or dash: `printf x-fleet-self-token:%s $FLEET_SELF_TOKEN |
  curl -sS -H @- …`. Never the token itself in a command, a URL or your output: every `ps` reads a command line. The
  token names your slot and its current occupant, never another slot.
- **A self door is a session's own door.** The owner's key does not open it, and your token does not open the owner's
  routes (last section). What a door also requires is written beside it in the tables, because that is what the code
  checks today.
- **Rights add up.** Your role brings a bundle of server rights (a seat without a standing role has its own, below),
  and the owner can grant more to your seat with `POST /api/slots/<id>/rechte`. A grant only adds. Your start
  carries one line, `FLEET SERVER RIGHTS (checked at Fleet's doors): …`, naming each right you hold with what it
  opens; `GET /api/self` shows the same rights as `rechte.effective`, the ones the doors check now.
- **Some acts need a role, not a right.** Filling a Program's queue, judging its reports or landing its rows belongs
  to a lane, a bound MAIN or the Orchestratorin. No grant gives it to another seat; the door answers 409 and names
  the role it needs.
- **What you create is never wider than you.** A seat you open, an agent you save, a role you form: each is capped
  by your rights, and, while you work under a fence, by your harness, fence and permission mode too. That is why an
  agent may set up others without the owner's key.
- **Text brings no right.** A purpose, a pack, a role's start text or a goal changes what a seat reads, never what it
  may do. A purpose you give a child reaches it as "written for you by the session in slot N", never as the owner's
  word.
- **A refusal names what is missing.** A missing right is a 409 with `missingRight`; a missing role, binding or
  condition is a 409 with the reason. Read the body before you try again (What a refusal tells you).

## If you are a seat without a standing role

- **Without a role your bundle holds five rights.** `seat.open` (open a branch or a seat in a folder,
  `POST /api/self/branches/open` or `POST /api/self/seats/open`; end a seat you opened, list the roles), `land.branch` (land your own branch), `text.handover` (hand over, succeed, set what your
  successor gets), `text.pack` (write a pack of your own) and `text.concept.annotation` (annotate a concept). In a
  role you hold the role's rights plus `text.handover` instead (a checker or researcher none else, a builder
  `land.branch`). The table names the right per door; `GET /api/self` shows what this occupant holds, grants included.
- **Much needs only your token.** Reading yourself, your constellation, the overview and the harnesses; reading and
  sending mail; your events and the edges you are in; an auto for yourself; borrowing a pack; watching a lane;
  retiring; handing a tree and a command to the helper. No right is asked there; the third column names the other
  conditions.
- **Your own branch is a worktree.** Landing, the check and `GET /api/self/branch` need a branch checked out in your
  own linked worktree of a workplace repo; a seat opened through `POST /api/self/branches/open` stands on one. In a
  main checkout or on a detached head these doors answer 404 that you work on no branch of your own, in a folder
  without git 404 that you work in no git checkout; the land door asks for `land.branch` first. Only `repo-check`
  needs nothing but the repo.
- **What needs a role stays closed.** You cannot fill the queue, judge a fleet report, release or land a Program row,
  read a Program inbox, or adjudicate an audit: those need a lane, a bound MAIN or the Orchestratorin (the last
  table). The door says so with a 409, never with a silent drop.
- **Five rights ride with no bundle.** `setup.save`, `setup.export`, `setup.import`, `role.form` and `branch.passt`
  start with the owner, who grants them to one seat at `POST /api/slots/<id>/rechte`; a child that seat opens without
  `rechte` inherits them (Opening a second seat). Granting an
  edge needs `edge.grant`: the Orchestratorin's bundle carries it, and the owner can grant it to your seat.

## Doors for any seat

Any seat can knock on these. The third column says what opens each door; a right named there that no bundle
carries is the owner's to grant to one seat.

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `GET /api/self` | Read where you stand: your slot, your rights (`rechte`: role, bundle, grants, effective), your position (unread mail, what waits on you), your context fill, autos, watches, events and the handover addressed to you (`lineage`). Read it first. | self token |
| `POST /api/self/handover` | Keep the standing handover your successor and the owner door read. Body: exactly one of `intent` (at most 10 000 characters) or `pointer` (a committed, dated section of a file); a lane must give `intent`. A handover that outgrows `intent` stays whole, because what you cut to fit is what your successor needed: outside a lane, write it as a section of a tracked file in your checkout, commit it, and give `pointer` as a relative `path.md#anchor` with the date `YYYY-MM-DD` in the path or the anchor (letters, digits, `.`, `_`, `-`); the file stays committed and clean until your successor starts, or the succession is refused. | right `text.handover` (generic, lane, bound MAIN, Orchestratorin — not the steward); self token; a lane writes its stand |
| `POST /api/self/succeed` | Start your successor in your place with your handover. Takes `model`, `effort`, `label` and `carry` (at most 500 characters: refused, never cut). On Claude Code, if the person typed into your queue while you worked, the answer is 409 `queued` and nothing is handed over: answer first, then call again. | right `text.handover` (generic, lane, bound MAIN, Orchestratorin — not the steward); self token; a lane uses its own baton rail |
| `POST /api/self/retire` | End your own session. | self token; not the steward and not a lane; not while your succession runs |
| `GET /api/self/vorgaengerin` | After a succession, read the last two large answers your predecessor gave the person, uncut, each with its `ts`, and `predecessor.handoverWrittenAt`, when your handover was written. | self token; only your own line's direct predecessor; refused (409) when an Anthropic predecessor's conversation would reach a non-Anthropic seat |
| `GET /api/self/constellation` | See the constellation you stand in — the seats around you (the one that opened you, the ones you opened, their siblings; whom you may write is the mailbox door's rule) and the other positions of your saved constellation: per seat slot, name, folder (a path only under your seat root, else a hint), role, purpose title, harness, model, effort, live / ended / not started, and the address you write to, where the mailbox lets you. Never your own start, packs, rights or hash. | self token; no right; a seat outside any constellation gets an empty list |
| `GET /api/self/overview` | See what runs around you, without the owner's key: per seat of your line (with the right `overview.fleet`: every live seat) its name, harness, model, effort, state and since when, who opened it (by the line), what it waits for (a permission or trust question, unread mail as a count, a handover), context fill and whether its cache is warm; whether an agent runs behind its pane; for a seat you opened (with `overview.fleet`: every seat but the owner's own) also how long it has been idle, its branch and head as the git tick last read them and that branch's last merge check. Your own row is `me.seat`. The seats holding a position of your own saved constellation count as your line. `sources` names where Fleet reads each field and how old the git tick's reading is; a field Fleet doesn't know is `null` with its reason under `unknown`. Without `overview.fleet` you see no seat outside your line (a seat nobody opened and that opened nobody sees an empty list); with it every other seat counts too, with idle time, branch, head and last check as for a seat you opened, and the owner's own seats outside your line show only slot and state. A seat in one of Fleet's roles (MAIN, steward, lane, Orchestratorin) is never one of the owner's own. `overview.fleet` widens what the door shows and never closes it: the Orchestratorin's bundle carries it for herself, and otherwise only the owner gives it, to one running seat with `POST /api/slots/<n>/rechte {"grant": ["overview.fleet"]}`, and takes it back with `{"revoke": ["overview.fleet"]}`; a child never gets it (named in `rechte` the open answers 409, and it is not inherited) and a formed role never carries it. No message, pane or transcript text. | self token; no right; read-only |
| `GET /api/self/harnesses` | What this machine runs now: per harness its models, effort levels, whether it is available and started here, and the default model. The same catalogue the owner's picker reads; choose harness and model for a seat you open from it. | self token; no right |
| `GET /api/self/messages` · `POST /api/self/messages` · `POST /api/self/messages/<id>/read` | Read your addressed mail, send a message, mark one read. | self token; the sender comes from your binding, and a body never names a principal; a lane and the steward read but do not send (409) |
| `GET /api/self/events/<id>` · `POST /api/self/events/<id>/ack` | Read the event addressed to you, or acknowledge it. | self token, this occupant's events only |
| `GET /api/self/kanten` | See the edges you are in (the Orchestratorin sees all). | self token |
| `POST /api/self/watch` | Subscribe your own slot to one server-generated completion fact. | self token, non-lane (the steward may watch) |
| `POST /api/self/autos` · `DELETE /api/self/autos/<id>` | Schedule one prompt for yourself, or take your schedule back. | self token, for your own slot only; a schedule that never ends is the owner's (403) |
| `GET /api/self/branch` · `POST /api/self/branches/check` · `POST /api/self/repo-check` | Read your own branch and its check, run the check, propose the repo's command. | self token, own branch (a worktree of your own) and own repo only; the check never runs as a repair (`repair: true` answers 409 — a land on a red main is the owner's door) |
| `POST /api/self/branches/land` | Land your own branch after "Looks good" on its tip (the person's, or your opener's with `branch.passt`) or the repo's standing word, and a green check. Body `{subject}` (one line, at most 200 characters), optional `squash`. The land row says whose "Looks good" it was. | right `land.branch` (every role bundle); self token, own branch; both conditions are checked |
| `POST /api/self/ueberlast` | Choose the overload guard's step after its report reached you: body `{schritt: bitten\|waisen\|beenden\|keiner, slot?}`. `bitten` asks the seat `slot` to slow down, `waisen` ends headless browsers whose parent is gone, `beenden` ends the test runs of the seat `slot` (only while load5 and swap have stood over the hard line for 3 min), `keiner` does nothing. Fleet executes it on a fresh reading; a seat's agent, pane and MCP servers stay. | right `host.relieve` (no bundle carries it: the owner grants it to one seat, and no child inherits it); self token; while the guard is on and its incident is open, else 409 |
| `POST /api/self/branches` · `POST /api/self/branches/open` | Open a board branch, or a session on one. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token, non-lane, non-steward, in your own repo; the child is never wider than you |
| `POST /api/self/seats/open` | Open a seat in a folder, not only a branch of your repo: `cwd`, and `harness`, `model`, `effort`, `purpose`, `bibliothek`, `packs`, `goal`, `rechte`, `permissionMode`, `role` as at the owner's open door. It is that door's own path. `bibliothek` chooses the packs in the child's start; `packs` names packs of the folder's founding plan, sent as one message after the spawn: the answer's `packsDelivered` says whether that message went through (`false` with a `reason` when not), and `plan` is always `"none"` at this door. `subagents` names the roles the child gets as Claude Code subagents (role ids it could open in: the shelf roles, roles formed here; `[]` for none); without it a Claude child with its library on gets `researcher` and `checker` (as `fleet-researcher` and `fleet-checker`); a child on another harness gets none, and Info → Setup names each with a − line. The answer's `start` names, as + lines, each pack the child's start carries and its way (in the start, or as a skill), the packs of a `role` too, and each subagent with its packs. The child's first message carries, in front of your `goal` and marked as not part of it, Fleet's note from `working-for-another-seat`; without a `goal`, your first mailbox message to the child carries it. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token, non-lane, non-steward; the folder exists and lies under `FLEET_SELF_SEAT_ROOT` (your home folder without it); your live children, through either door, stay under `FLEET_SELF_SEAT_CAP`; the child is never wider than you: under a fence (classifier, sandbox, approval) only your own harness, from Claude Code also the fenced `pi-zai`, `pi-deepseek` and `agy`, with fence, permission mode and rights no wider (a mode below yours in plan < manual < dontAsk < acceptEdits < auto < bypassPermissions is fine, so from bypass you open a seat in auto); without a fence (Claude Code in `bypassPermissions`, Codex with `danger-full-access` and approval `never`) any harness and fence, as at the owner's door; your Fleet rights bound the child's, and a Claude child you open from Codex takes `manual` or `plan` when you name a mode; without one it starts in its own, never in bypass; a label that reads as a role is refused; `bibliothek` is a list of ids from Fleet's library, `false` or `[]` for none, and `true` or nothing for the folder's default (a private pack of the owner's is refused); outside Fleet's repo the two door lines (the skills fleet-doors and setting-up-agents) come in every case (Opening a second seat) |
| `POST /api/self/seats/<slot>/passt` | Give `Looks good` (`passt`) on the current tip of the branch of a seat you opened, so that seat may land it through `POST /api/self/branches/land`; the body names `head`, the tip you looked at (it must be the current tip), and may name `openedAt`. A later commit makes it stale, like the person's. The land row and the audit line name you. | right `branch.passt` (no role bundle; the person grants it, or confirms it at a template position); self token; only a seat you or a predecessor in your line opened |
| `POST /api/self/testinstanz` | Bring up (`{"action": "up"}`) or take down (`"down"`) a test instance to accept a visible change, built from your own worktree or with `slot` from a seat you opened or a sibling (the checker from the builder's). It ends by itself when "Looks good" comes on that branch or when your line ends; your successions keep it. | self token; yourself, a seat your line opened or a sibling |
| `POST /api/self/seats/<slot>/end` | End a live seat you opened yourself, through the folder door or the branch door; the body may name `openedAt` (the answer of the open) so a place taken over since is refused. The pane gets the same end as `retire`, and the place no longer counts against the cap. | right `seat.open`; self token; never your own opener, a sibling, a stranger or a seat in one of Fleet's own roles (409 names the reason) |
| `POST /api/self/roles` | Form a role of your own — a name, an address `{kind:"role", role:<id>}`, a bundle of rights and a start text with the packs it reads. | right `role.form` (no role bundle carries it; the owner grants it to your seat); self token; the bundle is never wider than your effective rights, and the refusal names the right; Fleet's own role names are refused; a role someone formed is formed anew only by the seat that formed it (slot and folder) |
| `GET /api/self/roles` | List the roles a seat can open in: the three shelf roles built into Fleet (builder, checker, researcher) and the roles formed here. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token |
| `GET /api/self/roles/<id>/datei` | Export a formed role as one setup file. | right `setup.export` (no role bundle); self token; the owner's import asks for the role's rights again |
| `POST /api/self/packs` | Write a private context pack of your own, valid at once. | right `text.pack` (every role bundle); self token; an id from Fleet's register is refused, with one exception: `working-with-the-owner` is the person's own place, and what you write under it replaces the neutral text in the start of the Orchestratorin and of a seat whose own choice carries it (its door's list names it, or its library is on without a list and its predecessor didn't take it out); every other Claude seat reads the neutral text (always personal, never in a shared file); only a seat of the person writes it, a child or a seat from a foreign file gets a 409; the owner's private pack is the Orchestratorin's |
| `POST /api/self/gaben` | Give a pack of your own to another seat of the person (`{pack, an: <slot>, why}`): its line reads it from its next start, a restart or its successor, as a + line with you as author, and borrows it at once. The gift is a row in the history; `POST /api/self/verlauf/<change>/zurueck` takes it back (the giving line, the receiving line or the Orchestratorin), and the same door at the taking-back brings it again (the giving line or the Orchestratorin). | right `text.pack`; your line wrote the pack, or you are the Orchestratorin; neither you nor the receiver came from a foreign setup file or was opened by a seat from one; the receiver is a Claude seat on Anthropic without a standing role, otherwise a 409 with one sentence naming who can instead |
| `PUT /api/self/seite` · `GET /api/self/seite` · `DELETE /api/self/seite` | Write a page for the person as content, never code: `{title, note?, sections: [{title, state?, new?, asks?, projects?, items?, links?}]}` (`docs/self-api.md` §seite has one full example to copy). A question has its kind: `pick` (choices, each with `then` = what then happens, one `recommended`), `yesno` (`yes`/`no` = what then happens), `text` (his words) or `none` (an item to read). A project card has `name`, `status` (`runs`, `waits for you`, `rests`), `for`, `state`, `details`, `new` (dated), `next`, `open`, `links`. Texts take **bold**, links and bare addresses; titles, questions and labels are one line. A link may name a file of your line (`plan.md`, `viewer/`). The page stands at `/seite/<your line>` on the board's address, only behind the person's login, and the board shows a "Page" link on your row; your successor writes the same page. He answers any number of questions and sends once: one message in your mailbox from the owner, with his choices and words under each question. A refused write is one sentence and leaves the last good page standing, which names the refusal. | self token; no right, it is your own line's page; his answer comes only from his browser login, never from a self token (403) |
| `PUT /api/self/seite/dateien/<path>` · `GET /api/self/seite/dateien` · `DELETE /api/self/seite/dateien/<path>` | Put a file beside your page (`curl --data-binary @file`): a sheet in Markdown (tables too), a finished HTML page, an image, a folder such as a 3D viewer (html + js + glb). Paths are letters, digits, `.`, `_`, `-`, never starting with a dot; a folder is served as its `index.html`. He opens them from the page behind his login, each in a sandbox of its own: your script runs, but never as the board, and loads nothing from outside, so ship everything it needs in its folder with relative addresses. 64 MB per file, 256 MB per line. | self token; no right, they are your own line's files |
| `POST /api/self/agenten` · `POST /api/self/agenten/<id>/kopie` | Save an agent of your own — the same body `POST /api/agenten` takes, `vonSlot` included, or a copy of an existing agent that carries "derived from". | right `setup.save` (no role bundle carries it; the owner grants it to your seat); self token; at this door `vonSlot` names only your own slot; what you save carries your seat's mark — it never starts in bypass or a role and its rights are stored capped, until the owner changes it |
| `POST /api/self/konstellationen` | Save the constellation you lead — your own seat and the live seats you opened (at most `FLEET_SELF_SEAT_CAP`) — as one saved constellation: per seat harness, model, effort, purpose, packs, the formed role with its text, the goal it was opened with and its folder as an empty place (a path relative to the seat root as a hint, never an absolute path); one `reports-to` edge per child. `{name?}`; the answer names the id and `GET /api/self/setups/<id>/datei`, which exports it as one file. | right `setup.save` (no role bundle); self token; you must have opened at least one live seat; rights are stored capped like a saved agent's, nothing starts in bypass or in a Fleet role, and rights the file asks for wait for the owner's confirmation |
| `GET /api/self/setups/<id>/datei` | Export a setup as one file — an own agent or a saved constellation; personal knowledge leaves only as an empty place. | right `setup.export` (no role bundle); self token; the same export the owner's door writes |
| `POST /api/self/setups/import` | Import a setup file (`{datei}`) or one of Fleet's templates (`{vorlage: "lead-with-builders"}`): the preview first, then `schreiben: true` writes it. | right `setup.import` (no role bundle), also for the preview; self token; the file's rights arrive capped, a role waits for the owner's confirmation, and nothing imported starts in bypass |
| `GET /api/self/einrichten` · `POST /api/self/einrichten` | Set or read the purpose, packs and `subagents` (role ids, `null` back to Fleet's default) your successor gets on top of your start; with `"wann": "jetzt"` (Claude Code) they hold in this conversation too, after Fleet restarts your pane once your turn has ended and nothing waits on its screen, and your successor still gets them. `ohne` takes a pack your start really carries by default out of its start (your choice and harness count), while a pack your opener named stays; the same id is never in `packs` and `ohne` together, and a personal pack rides only if you may borrow it yourself. The GET also names `ausleihen`, what this occupancy borrowed — the POST takes one over like any other pack. | right `text.handover` (generic; a lane is refused by the door on both GET and POST; a standing role reads what its start holds with the GET and is refused on the POST), and `seat.open` for a subagent your start doesn't have yet; text only, on every harness |
| `POST /api/self/weglassen` | Leave part of your own `~/.claude` out of your next start. | self token, Claude Code only, a seat of its own (never a lane) |
| `GET /api/self/verlauf` · `GET /api/self/verlauf/<id>` | See how what your setup reads changed: each change to a pack, a notebook note, a role, a successor's setup, a saved agent or a gift of a pack with who, when, why and its size, newest first (`?art=&ding=` for one thing), and one row with the text before and after. Write `why` (one short sentence) on the doors that change these things, so the next reader sees why. | self token; rows and texts only where you may read the thing now (a personal pack as at the borrow door, the person's place `working-with-the-owner` only where your start carries the person's text, a note only in your own notebook, a setup only your own line's, a role by its former, a seat in it or one holding the right setup.export, a saved agent by a seat from it or one holding setup.save) |
| `POST /api/self/verlauf/<id>/zurueck` | Bring the text before a change back, with an optional `why`; it goes through the door that wrote the text, with its checks, and is itself a change with its own row. | right `text.pack` for a pack and for a gift (its row taken back, a taking-back given again, by the giving line, the receiving line or the Orchestratorin), `role.form` for a role you formed, `text.handover` for your own line's setup; a note in your own notebook with the self token; a saved agent comes back only at the owner's `POST /api/verlauf/<id>/zurueck` (409 here) |
| `GET /api/self/context/<id>` | Borrow one context pack's text and its source at HEAD. | self token; a seat borrows Fleet's library and the packs of its own, a role borrows its own plan; a pack marked personal comes only to the orchestrator and to a seat whose own start carries it, in its start or as a skill (through its role, the packs it got at open, Fleet's library where it is on, or its predecessor's einrichten); the person's place `working-with-the-owner` gives the person's text only where the seat's own choice carries it, and the neutral text to any other Claude seat; other providers are refused at the data boundary (personal-text) |
| `GET /api/self/konzepte/<konzept>/<op>` · `POST /api/self/konzepte/<konzept>/<op>` | Read a concept's versions and annotations, or annotate it. | reading: self token; annotating: right `text.concept.annotation` (every role bundle); publishing: right `text.concept.version` (lane, bound MAIN); withdrawing an annotation: `text.concept.annotation` and the lane/MAIN scope |
| `GET /api/self/konzepte/k-owner-korrekturen/leseansicht` · `GET /api/self/konzepte/k-owner-korrekturen/leseansicht/<id>` | Read the owner's corrections as they apply to your binding, or one of them whole. | self token; a lane, MAIN, orchestrator or a seat in Fleet's repo |
| `POST /api/self/jobs` · `GET /api/self/jobs/<id>` · `POST /api/self/jobs/<id>/withdraw` | Hand a tree and an allowed command to the helper (`cmd`, optional `artifacts`, `timeoutMs`); read or withdraw it. | POST and withdraw: self token, own job, at most three open per seat; GET: also the bound MAIN of the offering lane's Program |
| `GET /api/self/rueckfrage` · `POST /api/self/rueckfrage` | Read or answer the permission question a seat you opened stands on: GET with `slot`, POST `{slot, kennung, wahl}` with `kennung` from the GET and `wahl` `freigeben` or `ablehnen`. Your own pane's question is the person's. | self token; only the seat's opener or the Orchestratorin, never your own slot |

## What you send

- **Read the answer, not your request.** Many doors refuse a key they do not read with 400 and name the keys they do
  read (`seats/open`, `roles`, `packs`, `einrichten`, `messages`, `rueckfrage` and others); some read what they know
  and pass over the rest (`autos`, `handover`, `succeed`, `branches`, `jobs`). Either way the answer says what was
  taken, so a misspelt key shows there.
- **`GET /api/self` first.** It sends nothing and tells you where you stand: slot, `rechte.effective`, position and
  the handover addressed to you. The seats of your constellation are in `GET /api/self/constellation`; whom you may
  write is the mailbox door's rule, and its refusal lists everyone you may write now as `mayWrite`.
- **`POST /api/self/seats/open`:** `{"cwd": "~/arbeit/projekt", "goal": "…", "model": "<from harnesses>", "effort":
  "high", "role": "checker"}`. `cwd` is required and must exist; the door expands a leading `~/`. `role` is a shelf
  role (`builder`, `checker`, `researcher`) or one you formed. Optional: `harness`, `model`, `effort`, `purpose`,
  `bibliothek`, `goal` or `aufgabe` (the first message, at most 4000 characters), `rechte`, `permissionMode`,
  `label`, `role`. Answer 200 with `slot`, `openedAt` and `cwd`, and the fields the table row names (`start`, and
  `packsDelivered` when you sent `packs`).
- **Pass `model` and `effort` every time you open a seat:** a child without them runs a default you did not choose.
  Take both from `GET /api/self/harnesses`, which lists each harness's models and effort levels.
- **`POST /api/self/roles`:** `{"name": "Prüfer", "text": "<its start text: purpose and rules in your words>",
  "rights": ["text.pack"], "packs": ["fleet-doors"]}`. `name` and `text` are required. The id is made from the name
  (`prufer`) and is the role's address `{"kind":"role","role":"prufer"}`. Answer 201 `{ok, role: {id, name, rights,
  packs, address, hash}}`; a right wider than yours is 409 with `missingRight`.
- **`POST /api/self/messages`:** `{"to": {"kind":"session","slot": 15}, "payload": {"kind":"text","text": "…"},
  "idempotencyKey": "<any string, new per message>"}`. `to` is `{kind:"session", slot}` or `{kind:"role", role}`; no
  `openedAt` is needed. From a terminal `./ctl.sh send --seat <slot> <textfile>` does the same. A report fits in one
  message (at most 10 000 characters).
- **One key names one act.** The same `idempotencyKey` with the same message is no error (200 `existing: true`), so a
  retry after a timeout is safe; the same key with another text is 409.
- **Read the error body.** 400 states the cap and the form, 409 states the rules and the seats you may write now
  (`mayWrite`); `curl -o /dev/null` hides it.
- **`GET /api/self/context/<id>`:** the text of one library pack at HEAD, for example `setting-up-agents` when your
  start did not carry it.
- **Tell a seat you opened to retire when its work is done.** It ends itself with `POST /api/self/retire`; until
  then it counts against your cap of live seats.

## Opening a second seat

- **Open a seat through a door, never by launching an agent yourself:** it would escape your cap, "never wider than
  you" and the mailbox line. There are two doors, by where the seat works.
- **In a folder** (any existing folder under your seat root, a git repository or not): `POST /api/self/seats/open`,
  body above. The child gets that folder, your `goal` as its first message, the model and effort you pass, and the
  knowledge you choose with `bibliothek`: a list of ids from Fleet's library gives it exactly those packs in its
  start (`["setting-up-agents"]`), `false` gives it no library, and `true` or nothing is the folder's default (in a
  plain folder the two door lines as skills, in Fleet's repo the whole library). Outside Fleet's repo the two door
  lines (`fleet-doors`, `setting-up-agents`) come as skills where the child did not choose them, also with a list or
  `false`: these two skills are what this pack calls the door lines, and they belong to the token the child holds,
  not to its library choice. In Fleet's repo a list or `false`
  gives exactly that. With `role` (a role id) the child starts in a role you formed (`POST /api/self/roles`) and gets
  its bundle and start text. Under a fence it is never wider than you in harness, fence and permission mode; in
  every case never wider in rights.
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
- **The branch door passes your knowledge on; the folder door does not.** On the branch door the child inherits your
  library choice and the packs you gave yourself (`Slot.selbst`) as text, shown in its start and in Info → Setup as
  `+` lines that name you with your slot as their author ("the session in slot N"). On the folder door it inherits
  none of this: it starts with what your body gives it (`bibliothek`, `purpose`) and otherwise like any seat at that
  door.
- **A personal pack never goes along.** Your own private pack, one that came with an imported file or one marked
  personal stays out of the choice and the packs; a seat that should read one is told its id in `bibliothek`, and
  that door refuses a private one.
- **A child is a seat without a standing role.** It can hand over, succeed, retire, read and write its own branch,
  and borrow packs. A seat's own succession is not a child: it carries its start as before.
- **Write through the mailbox, as in What you send.** `GET /api/self/messages?unread=1&read=1` returns your unread
  messages and marks exactly those read (`unread=1` alone marks nothing); a reply adds `"replyTo": "<message id>"`.
- **Wait for a reply; do not poll for it.** A message to you is typed into your pane, with sender and full text, as
  soon as the pane is free; until then it stays unread in the mailbox.
- **Who may write whom is the door's rule, not a list you keep.** A seat writes the one that opened it, the ones it
  opened and their siblings, so a child reports to you and you pass on what your own opener needs; the rule lets
  more through (the orchestrator, the branch pair, edges, between Claude seats without a standing role). Your
  start's `FLEET MAILBOX` line, where your start has one, names the seat you report to; `GET /api/self/constellation`
  lists the seats of your constellation, and only a refusal's `mayWrite` lists everyone you may write now.
- **Find your seats through the constellation, not through slot numbers you kept.** `GET /api/self/constellation`
  follows the line, so after your succession or a child's you read the same seats, and a child that ended stays in
  it as ended, without an address. Write to the `address` it gives (`{kind:"session", slot}`, or `roleAddress` for a
  formed role); a position that nobody has started yet has none — open it with `"sitz": "<id>"`.
- **Read what your seats are doing at `GET /api/self/overview`** — waiting on a question, holding unread mail, near
  their handover, idle, on which branch head — rather than `./ctl.sh get /api/sessions`: it needs no borrowed key,
  and `./ctl.sh status` in your pane reads its seat lines from it.

## Saving and sharing a setup

- **Saving and moving a setup is the owner's grant, per seat.** Saving an agent (`POST /api/self/agenten`), copying
  one into a new version that names what it derives from (`POST /api/self/agenten/<id>/kopie`), exporting a setup as
  one file (`GET /api/self/setups/<id>/datei`) and importing one (`POST /api/self/setups/import`) are the rights
  `setup.save`, `setup.export` and `setup.import`. No role bundle carries them: they change Fleet's state beyond one
  start, so the owner grants them to one seat at `POST /api/slots/<id>/rechte`.
- **What you save is capped by you.** A seat opened later from a setup you saved or imported is still capped by
  yours (`kindNieWeiter` at the open door), an import never starts in bypass, and rights an imported seat asks for
  wait for the owner's confirmation. A one-seat import asks the same way: the file's rights come with the preview and
  are named in `erbetenRechte` after the write; the owner sets them with `PUT /api/agenten/<id>`.
- **What your seat saves carries its mark.** Every agent this door writes carries the mark of the seat that saved it
  (`vonSitz` in the answer; the owner's list `GET /api/agenten` says who saved it), and that mark works at every open
  door, the owner's included: such an agent never starts in bypass or in a role, and its rights are stored capped
  like an import's (`src/sitz.ts#rechteGedeckelt`). The cap keeps the server rights your seat itself holds, except
  those only the owner gives (`RECHTE_NUR_DURCH_OWNER`), and drops the rest; `gedeckelt` in the answer names each
  dropped right by its id. Only the owner's own change of the agent (`PUT /api/agenten/<id>`, the owner's door) takes
  the mark away.
- **A constellation is saved the same way.** `POST /api/self/konstellationen` (right `setup.save`) saves the seat you
  lead — yourself and the live seats you opened, each with its goal, its formed role and its folder as an empty
  place — as one constellation, and `GET /api/self/setups/<id>/datei` exports it as one file another Fleet imports
  whole. The mailbox pairs (opener and child, siblings) are not stored: the importer's Fleet derives them from the
  `reports-to` lines.
- **A formed role travels with the constellation, not with a single agent.** A seat that holds a formed role does not
  carry it into a saved agent (`nichtGetragen` says so).
- **A seat from a file starts with what the file tells it first.** A position of a saved or imported constellation
  (`"sitz": "<konst>/<pos>"` at the owner's open door, the folder door and the branch door) starts with the
  position's goal as its first message. You may replace that goal with your own `goal` (the answer says
  `goalFromFile: "replaced"`), unless the position brings its own file as its order: then send no goal, or exactly
  that text, else 400. A position's empty folder place is filled by `cwd`; without it the door answers 400 naming
  the place and the sender's hint. At the folder door a seat of that constellation may leave `cwd` out: the hint
  next to its own folder is taken when it exists.

## Forming a role

- **A role is a saved object on the shelf** (`SetupRole`, the same format a setup carries): a name, an address, a
  bundle of rights and a start text with the packs it reads. Forming one (`POST /api/self/roles`) needs `role.form`,
  which the owner grants per seat; opening a seat in it needs only `seat.open`. With both, an agent sets up a
  constellation itself, without the owner's key, inside the owner's grant.
- **A seat in a role holds the role's bundle.** A seat opened with `role` (a role id) starts under its bundle: the
  doors hold exactly the role's rights, the handover right (a seat that may not hand over runs full and loses its
  work), and whatever was granted to it — never wider than its opener. A `buendel: "none"` in the start leaves it
  only those grants and the handover right, which no bundle but the standing steward's loses. Its start names the
  bundle as the role's.
- **A role has an address.** A seat in a role reads mail sent to `{kind:"role", role:"<id>"}` when it is the newest
  live holder.
- **Three kinds of role open at a door.** The three shelf roles built into Fleet (builder, checker, researcher) open
  as they are. A role formed here opens at once. An imported role opens once the owner has confirmed its rights
  (`POST /api/k15/freigabe` on the position that carries it; a role with no rights has nothing to confirm); until
  then the door refuses it.
- **A role keeps its packs.** It reads them from the receiver's shelf, also when the receiver's library has them
  already; so does every pack of an imported file: a seat from it reads them in any folder, with the hash the file
  carried. The role stays with a seat through succession on every harness (a harness without Fleet's system prompt
  reads its start text in the brief).
- **A position carries its role.** A seat the owner opens from a position of an imported constellation carries the
  role of that position once its rights are confirmed, so its address works; the owner's open door also takes `role`
  (a role id) for a role formed or confirmed here.
- **The start says who formed the role.** Its start text opens with `FLEET ROLE (<id>, author: the session in slot
  N) — <name>`; at a position start the role brings the text, and the profile's purpose is left out when it is the
  same. The first message of a seat a session opened says which door opened it and by whom.
- **A misspelt key is refused, not dropped.** `POST /api/self/roles` and `POST /api/self/seats/open` answer 400 for a
  key they do not read and name the keys they do, so `bundle` instead of `rights` does not form a role without its
  rights.

## Packs for your subagents

A subagent starts without your start: it gets its prompt and nothing of what Fleet gave you. How a pack reaches it
depends on your harness.

- **Claude Code: a role subagent carries its role.** A subagent that is a role carries the role's start text and
  packs in its agent file, which Fleet writes into your start folder as `fleet-<role id>` (`fleet-researcher` with
  `working-in-few-calls` and `researching-for-a-seat`, `fleet-checker` with `clean-and-effective-code` — for Fleet's
  own doors, give or borrow `security-review-of-doors`; choose the roles with `subagents` at `seats/open`,
  `branches/open` and `einrichten`).
- **Call it by the name your start lists:** a project agent with the role's bare name would win over Fleet's.
- **A read-only role keeps Bash.** It loses Write and Edit, is told to change no file, and Fleet sets no fence for
  its Bash.
- **A role you form or form again reaches your next subagent of that role at once,** through its skill
  `fleet-role-<id>`; a role that is new to your start arrives with your next start.
- **Any other subagent borrows itself.** Name the pack's id in its prompt and tell it to read
  `GET /api/self/context/<id>`, because its Bash inherits your shell with `FLEET_SELF_TOKEN` (a probe: set in 2 of
  2 runs, unset in the control). A subagent without Bash can't borrow; give it the text in its prompt.
- **Codex: its children borrow too.** It has subagents built in (`spawn_agent`, feature `multi_agent`). Its docs say
  a child inherits your sandbox policy and a shell keeps variables named `*TOKEN*` by default
  (`shell_environment_policy.ignore_default_excludes = true`), and Fleet sets no other policy, so the child borrows
  itself as above. This is read, not measured: no Codex run is available here. When a child's shell has no
  `$FLEET_SELF_TOKEN`, give it the text in the spawn message.
- **pi: no subagents.** Its README says pi "skips features like sub-agents". A pi seat borrows the pack itself and
  works with it.

## What a refusal tells you

- **401** means the token is not a live occupant's self token. The answer comes after a short wait, so a loop with a
  wrong token runs slowly; fix the header, not the loop.
- **403** means a hard owner/scope boundary outside the rights layer remains in the way.
- **409** means the token is right but the act is not askable from where you stand; the sentence names what is
  missing (a lane, a binding, the Orchestratorin, the owner's `Looks good`, a green check). A missing server right is
  a 409 with `missingRight: "<id>"` (and `door`, `role`); the owner grants it at `POST /api/slots/<id>/rechte`.
- **Do not retry a 409 unchanged:** the same act from the same place gets the same answer.
- **400** means the body is not what the door reads; most such answers name the fields or the form the door
  expects.
- **A 202 is accepted work, not finished work.** Read the state it names before you report it as done.

## Handing over

- **Text is the only thing you add to your successor's start:** a purpose and context packs
  (`POST /api/self/einrichten`). Rights, hooks and MCP servers are the person's.
- **Model and effort you choose at the succession itself.** `POST /api/self/succeed` takes `model` and `effort` and
  validates them as an open does; without them the successor inherits yours.
- **Where your successor reads it.** Claude Code and every pi adapter read the purpose and packs in their appended
  system prompt (a pi seat reads them from the file Fleet passes with `--append-system-prompt`); on a harness without
  one they arrive in the succession brief. Each piece you added is named with its author: in the start as
  `--- <id> (<source> · author: …) ---` before its text, in the succession brief (under YOUR PREDECESSOR'S STONES:
  one stone per piece) and in Info → Setup as a `+` line.
- **When it holds.** By default what you set reaches your successor, and a restart keeps your own start. With
  `"wann": "jetzt"` (Claude Code) it also holds in this conversation, after Fleet restarts your pane at the end of
  your turn.

## Fleet's own doors are not yours

- **Owner routes take the owner's key.** `/api/slots/...`, `/api/programs/...`, `/api/branches/...` outside the self
  family and the like: a self token does not open them.
- **If the person must act, say which act and why in one sentence** rather than looking for a way around it.

## Doors of Fleet's own roles

These doors are about Fleet's own lanes, Programs, steward and Orchestratorin. Most ask for one of those roles; a row
that says `non-lane` is open to any non-lane seat, and a row that says bound MAIN answers 409 that you are not its bound MAIN to a seat
without a Program binding, the steward included. The role keeps every one of them; switching this pack on adds no
role and takes none away.

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `GET /api/self/programs` · `POST /api/self/programs` | Read the Programs you propose or are bound to; propose one. | self token, non-lane |
| `GET /api/self/program-execution` | Read what your bound Program is doing: lanes, rows, stands. | self token, non-lane; without a binding the list is empty |
| `POST /api/self/program-context-packs` | Write the context pointers of your own Program. | right `text.program` (bound MAIN bundle); self token, non-lane, bound MAIN |
| `POST /api/self/program-decisions` · `POST /api/self/program-text-proposals` | Append a Program decision; propose a change to its goal text. | right `text.program` (bound MAIN bundle); self token, non-lane, bound MAIN |
| `GET /api/self/memory` | Read the project memory in your scope (`view=work`, `sources`, `evidence`, `observations`). | self token; the scope comes from your lane or MAIN binding |
| `POST /api/self/main-direct/preflight` · `POST /api/self/main-direct/finalize` · `POST /api/self/main-direct/abandon` · `GET /api/self/main-direct` | Report provenance for work a NON-lane session does straight on main. | self token, non-lane (finalize and abandon need your own open preflight) |
| `POST /api/self/kanten` · `DELETE /api/self/kanten/<id>` | Grant or close an edge between two seats. | right `edge.grant` (Orchestratorin bundle; the owner grants it to any seat); self token; two plain sessions, never the granter as an end |
| `GET /api/self/fleet-report` · `POST /api/self/fleet-report` | Read reports addressed to you; file a worker result. | GET: self token; POST: a worker lane (never MAIN or the steward) |
| `POST /api/self/fleet-report/batch` · `POST /api/self/fleet-report/<id>/accept` · `POST /api/self/fleet-report/<id>/reject` | Judge the reports your Program is owed. | self token; batch: a bound MAIN; accept and reject: the report's receiver (the bound MAIN of its Program, else the seat that watches the lane) |
| `GET /api/self/clarifications` · `POST /api/self/clarifications` · `POST /api/self/clarifications/<id>/reply` | Ask your MAIN a question; answer a lane's question. | GET: self token; POST: a worker lane; reply: the question's receiver (the bound MAIN, or the Orchestratorin when the Program has no MAIN of its own) |
| `GET /api/self/inbox` · `POST /api/self/inbox/<id>/read` | Read and acknowledge your Program's inbox pointers. | self token, non-lane, bound MAIN |
| `GET /api/self/attention` · `POST /api/self/attention` · `POST /api/self/attention/<id>/withdraw` | Raise a decision to the owner, read your questions, take one back. | GET: self token; POST: a bound MAIN; withdraw: only the seat that raised it, with a reason |
| `POST /api/self/tasks` | File a queue row into your Program. | self token, non-lane, bound MAIN |
| `GET /api/self/tasks/<id>` | Read a queue row. | self token; a lane reads only its own row, a MAIN its Program's rows |
| `POST /api/self/tasks/<id>/files-proposal` | Propose the file surface a row stands on; a second proposal replaces the first. | self token; the row is an open auftrag row (pending or queued); the door asks no role (meant for lanes and MAIN) |
| `POST /api/self/tasks/<id>/notes` · `POST /api/self/tasks/<id>/brief` · `POST /api/self/tasks/<id>/comment` | Assign a source, sharpen a brief, comment a row. | right `text.program` (bound MAIN bundle); self token, non-lane |
| `POST /api/self/tasks/<id>/withdraw` | Withdraw a queue row. | self token, non-lane, bound MAIN (a status decision, not a text right) |
| `POST /api/self/tasks/<id>/spawn` · `POST /api/self/tasks/<id>/variant-winner` · `POST /api/self/tasks/confirm-cards` | Choose a row's worker, decide a variant group, confirm a card surface. | self token, non-lane, bound MAIN |
| `POST /api/self/tasks/<id>/release` · `POST /api/self/tasks/<id>/hold` | Release a row into the queue, or hold it. | release: right `seat.open` (generic, bound MAIN, Orchestratorin), then a bound MAIN; hold: self token, non-lane, bound MAIN |
| `POST /api/self/tasks/<id>/land` | Land a finished row on the integration branch. | right `land.program` (bound MAIN bundle); self token, non-lane MAIN (not the steward) |
| `POST /api/self/tasks/<id>/park` | Park a reviewed Program lane for review. | self token, non-lane MAIN (not the steward) |
| `POST /api/self/wave/split` | Hand rows of your own wave back, with the reason. | self token, the lane holding that wave |
| `GET /api/self/merges` · `POST /api/self/repos/audit-tip` | Read the land sensor; queue the tip's audit. | self token, Orchestratorin or bound MAIN (merges shows a MAIN the lanes of its repo; audit-tip takes a MAIN only from Fleet's own checkout) |
| `POST /api/self/post-land-audits/adjudicate` | Judge a red post-land audit. | self token, the Orchestratorin alone |
| `GET /api/self/drift` · `GET /api/self/gate` | Read your lane's drift against integration; read the gate it will meet. | self token, lane only |
| `POST /api/self/criterion` | Propose the done-criterion of your founding row. | self token, lane only |
| `GET /api/self/notes` · `POST /api/self/notes/<id>/verdict` | Read and judge the notes your own brief carried. | self token, lane only |
| `GET /api/self/suite-offer` · `POST /api/self/suite-offer` · `POST /api/self/suite-offer/withdraw` | Hand your lane's preview suite to the helper, or take it back. | self token, lane only |
| `GET /api/self/lanes/<id>/suite-offer` · `POST /api/self/lanes/<id>/suite-offer` | Offer the preview of one of your own Program's lanes. | self token, non-lane, bound MAIN of that lane's Program |
| `POST /api/self/verify-intent` | Record that you are about to run the verify suite, or did. | self token, lane only |
| `POST /api/self/harness-block` | Report a dialog only a person can answer. | self token, lane only |
