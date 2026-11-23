# Fleet's doors: packs, pages, concepts, schedules and rights

Read this when you write packs, gifts, pages or files, read or annotate concepts, inspect history or undo a change,
schedule autos or watches, offer helper jobs, or need Fleet's full rights and handover rules. How to send your self
token, the five core doors and what a 409 means are in `fleet-doors`.

## How a door decides

A door is a route under `/api/self` plus what it checks. Fleet holds the rules; your token says who knocks. What a door
also requires is written beside it in the tables, because that is what the code checks today.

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
- **Unknown keys by door.** Many doors refuse a key they do not read with 400 and name the keys they do (`seats/open`,
  `roles`, `packs`, `einrichten`, `messages`, `rueckfrage` and others); some read what they know and pass over the
  rest (`autos`, `handover`, `succeed`, `branches`, `jobs`). Either way the answer says what was taken, so a misspelt
  key shows there.

## If you are a seat without a standing role

- **Without a role your bundle holds five rights.** `seat.open` (open a branch or a seat in a folder,
  `POST /api/self/branches/open` or `POST /api/self/seats/open`; end a seat you opened, list the roles), `land.branch`
  (land your own branch), `text.handover` (hand over, succeed, set what your successor gets), `text.pack` (write a
  pack of your own) and `text.concept.annotation` (annotate a concept). In a role you hold the role's rights plus
  `text.handover` instead (a checker or researcher none else, a builder `land.branch`). The table names the right per
  door; `GET /api/self` shows what this occupant holds, grants included.
- **Much needs only your token.** Reading yourself, your constellation, the overview and the harnesses; reading and
  sending mail; your events and the edges you are in; an auto for yourself; borrowing a pack; watching a lane;
  retiring; handing a tree and a command to the helper. No right is asked there; the third column names the other
  conditions.
- **Your own branch is a worktree.** Landing, the check and `GET /api/self/branch` need a branch checked out in your
  own linked worktree of a workplace repo; a seat opened through `POST /api/self/branches/open` stands on one. In a
  main checkout or on a detached head these doors answer 404 that you work on no branch of your own, in a folder
  without git 404 that you work in no git checkout; the land door asks for `land.branch` first (conditions and body in
  `fleet-doors`). Only `repo-check` needs nothing but the repo.
- **What needs a role stays closed.** You cannot fill the queue, judge a fleet report, release or land a Program row,
  read a Program inbox, or adjudicate an audit: those need a lane, a bound MAIN or the Orchestratorin
  (`fleet-doors-own-roles`). The door says so with a 409, never with a silent drop.
- **Five rights ride with no bundle.** `setup.save`, `setup.export`, `setup.import`, `role.form` and `branch.passt`
  start with the owner, who grants them to one seat at `POST /api/slots/<id>/rechte`; a child that seat opens without
  `rechte` inherits them (`fleet-doors-seats`). Granting an edge needs `edge.grant`: the Orchestratorin's bundle
  carries it, and the owner can grant it to your seat.

## Handing over and borrow details

- **A handover that outgrows `intent` stays whole.** What you cut to fit is what your successor needed: outside a
  lane, write it as a section of a tracked file in your checkout, commit it, and pass `pointer` to
  `POST /api/self/handover` as a relative `path.md#anchor` with the date `YYYY-MM-DD` in the path or the anchor
  (letters, digits, `.`, `_`, `-`). The file stays committed and clean until your successor starts, or the succession
  is refused.
- **Text is the only thing you add to your successor's start:** a purpose, context packs and `subagents` (role ids,
  `null` back to Fleet's default) (`POST /api/self/einrichten`). Rights, hooks and MCP servers are the person's, except Fleet's own `fleet-self` server (`fleet-doors`). `ohne`
  takes a pack your start really carries by default out of its start (your choice and harness count), while a pack your
  opener named stays; the same id is never in `packs` and `ohne` together, and a personal pack rides only if you may
  borrow it yourself. `GET /api/self/einrichten` also names `ausleihen`, what this occupancy borrowed — the POST takes
  one over like any other pack.
- **Model and effort you choose at the succession itself.** `POST /api/self/succeed` takes `model` and `effort` and
  validates them as an open does; without them the successor inherits yours.
- **Where your successor reads it.** Claude Code, every pi adapter and agy read the purpose and packs in their start
  (Claude Code in its appended system prompt, a pi seat from the file Fleet passes with `--append-system-prompt`, agy as
  GEMINI.md: `server.ts#startAlsDatei`); on a harness without one they arrive in the succession brief. Each piece you added is named with its author: in the start as
  `--- <id> (<source> · author: …) ---` before its text, in the succession brief (under YOUR PREDECESSOR'S STONES:
  one stone per piece) and in Info → Setup as a `+` line.
- **When it holds.** By default what you set reaches your successor, and a restart keeps your own start. With
  `"wann": "jetzt"` (Claude Code) it also holds in this conversation, after Fleet restarts your pane once your turn
  has ended and nothing waits on its screen, and your successor still gets it.
- **Personal packs at `GET /api/self/context/<id>`.** A pack marked personal comes only to the orchestrator, to the
  line that wrote it, and to a seat whose own start carries it, in its start or as a skill (through its role, the packs
  it got at open, Fleet's library where it is on, its predecessor's einrichten, or a gift to its line;
  `server/datengrenze.ts#persoenlicheAusleiheFehlt`); the person's place `working-with-the-owner` gives the person's
  text only where the seat's own choice carries it, and the neutral text to any other seat that may carry personal
  text (Anthropic, or on the Mac agy on a Google model: `server/datengrenze.ts#traegtPersoenliches`); every other seat
  is refused at the data boundary (`personal-text`).

## Seat tool doors

Any seat can knock on these. The third column says what opens each door; a right named there that no bundle carries is
the owner's to grant to one seat.

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `GET /api/self/vorgaengerin` | After a succession, read the last two large answers your predecessor gave the person, uncut, each with its `ts`, and `predecessor.handoverWrittenAt`, when your handover was written. | self token; only your own line's direct predecessor; refused (409) when the conversation of a predecessor on Claude Code or agy (or an unknown harness) would reach a seat outside Anthropic and Google (`server/nachfolge-tuer.ts#vorgaengerinEntscheid`) |
| `GET /api/self/events/<id>` · `POST /api/self/events/<id>/ack` | Read the event addressed to you, or acknowledge it. | self token, this occupant's events only |
| `GET /api/self/kanten` | See the edges you are in (the Orchestratorin sees all). | self token |
| `POST /api/self/watch` | Subscribe your own slot to one server-generated completion fact. | self token, non-lane (the steward may watch) |
| `POST /api/self/autos` · `DELETE /api/self/autos/<id>` | Schedule one prompt for yourself, or take your schedule back. | self token, for your own slot only; a schedule that never ends is the owner's (403) |
| `POST /api/self/ueberlast` | Choose the overload guard's step after its report reached you: body `{schritt: bitten\|waisen\|beenden\|keiner, slot?}`. `bitten` asks the seat `slot` to slow down, `waisen` ends headless browsers whose parent is gone, `beenden` ends the test runs of the seat `slot` (only while load5 and swap have stood over the hard line for 3 min), `keiner` does nothing. Fleet executes it on a fresh reading; a seat's agent, pane and MCP servers stay. | right `host.relieve` (no bundle carries it: the owner grants it to one seat, and no child inherits it); self token; while the guard is on and its incident is open, else 409 |
| `POST /api/self/packs` | Write a private context pack of your own, valid at once. | right `text.pack` (every role bundle); self token; an id from Fleet's register is refused, with one exception: `working-with-the-owner` is the person's own place, and what you write under it replaces the neutral text in the start of the Orchestratorin and of a seat whose own choice carries it (its door's list names it, or its library is on without a list and its predecessor didn't take it out); every other seat on Anthropic, or on the Mac agy on a Google model, reads the neutral text (always personal, never in a shared file); only a seat of the person writes it, a child or a seat from a foreign file gets a 409; the owner's private pack is the Orchestratorin's |
| `POST /api/self/gaben` | Give a pack of your own to another seat of the person (`{pack, an: <slot>, why}`): its line reads it from its next start, a restart or its successor, as a + line with you as author, and borrows it at once. The gift is a row in the history; `POST /api/self/verlauf/<change>/zurueck` takes it back (the giving line, the receiving line or the Orchestratorin), and the same door at the taking-back brings it again (the giving line or the Orchestratorin). | right `text.pack`; your line wrote the pack, or you are the Orchestratorin; neither you nor the receiver came from a foreign setup file or was opened by a seat from one; the receiver is a Claude seat on Anthropic without a standing role, otherwise a 409 with one sentence naming who can instead |
| `PUT /api/self/seite` · `GET /api/self/seite` · `DELETE /api/self/seite` | Write a page for the person as content, never code: `{title, note?, sections: [{title, state?, new?, asks?, projects?, items?, links?}]}` (`docs/self-api.md` §seite has one full example to copy). A question has its kind: `pick` (choices, each with `then` = what then happens, one `recommended`), `yesno` (`yes`/`no` = what then happens), `text` (his words) or `none` (an item to read). A project card has `name`, `status` (`runs`, `waits for you`, `rests`), `for`, `state`, `details`, `new` (dated), `next`, `open`, `links`. Texts take **bold**, links and bare addresses; titles, questions and labels are one line. A link may name a file of your line (`plan.md`, `viewer/`). The page stands at `/seite/<your line>` on the board's address, only behind the person's login, and the board shows a "Page" link on your row; your successor writes the same page. He answers any number of questions and sends once: one message in your mailbox from the owner, with his choices and words under each question. A refused write is one sentence and leaves the last good page standing, which names the refusal. | self token; no right, it is your own line's page; his answer comes only from his browser login, never from a self token (403) |
| `PUT /api/self/seite/dateien/<path>` · `GET /api/self/seite/dateien` · `DELETE /api/self/seite/dateien/<path>` | Put a file beside your page (`curl --data-binary @file`): a sheet in Markdown (tables too), a finished HTML page, an image, a folder such as a 3D viewer (html + js + glb). Paths are letters, digits, `.`, `_`, `-`, never starting with a dot; a folder is served as its `index.html`. He opens them from the page behind his login, each in a sandbox of its own: your script runs, but never as the board, and loads nothing from outside, so ship everything it needs in its folder with relative addresses. 64 MB per file, 256 MB per line. | self token; no right, they are your own line's files |
| `POST /api/self/weglassen` | Leave part of your own `~/.claude` out of your next start, or add Fleet's `fleet-self` MCP server to it with the switch `selbstMcp: true` (`server/weglassen.ts`). The body replaces your whole `weglassen`: send your current choice with the switch added. Who has that server: a fenced agy seat from its start (`server/selbst-mcp.ts#fleetSelbstEintrag`); a Claude Code seat when it or its opener sets the switch (here, or at the open); a Codex seat when its opener does; agy on the Mac never (its start, `server/agy-mac.ts`, carries no MCP server). Its tools call the self doors and return their answers word for word, a refusal too. | self token, Claude Code only, a seat of its own (never a lane) |
| `GET /api/self/verlauf` · `GET /api/self/verlauf/<id>` | See how what your setup reads changed: each change to a pack, a notebook note, a role, a successor's setup, a saved agent or a gift of a pack with who, when, why and its size, newest first (`?art=&ding=` for one thing), and one row with the text before and after. Write `why` (one short sentence) on the doors that change these things, so the next reader sees why. | self token; rows and texts only where you may read the thing now (a personal pack as at the borrow door, the person's place `working-with-the-owner` only where your start carries the person's text, a note only in your own notebook, a setup only your own line's, a role by its former, a seat in it or one holding the right setup.export, a saved agent by a seat from it or one holding setup.save) |
| `POST /api/self/verlauf/<id>/zurueck` | Bring the text before a change back, with an optional `why`; it goes through the door that wrote the text, with its checks, and is itself a change with its own row. | right `text.pack` for a pack and for a gift (its row taken back, a taking-back given again, by the giving line, the receiving line or the Orchestratorin), `role.form` for a role you formed, `text.handover` for your own line's setup; a note in your own notebook with the self token; a saved agent comes back only at the owner's `POST /api/verlauf/<id>/zurueck` (409 here) |
| `GET /api/self/konzepte/<konzept>/<op>` · `POST /api/self/konzepte/<konzept>/<op>` | Read a concept's versions and annotations, or annotate it. | reading: self token; annotating: right `text.concept.annotation` (every role bundle); publishing: right `text.concept.version` (lane, bound MAIN); withdrawing an annotation: `text.concept.annotation` and the lane/MAIN scope |
| `GET /api/self/konzepte/k-owner-korrekturen/leseansicht` · `GET /api/self/konzepte/k-owner-korrekturen/leseansicht/<id>` | Read the owner's corrections as they apply to your binding, or one of them whole. | self token; a lane, MAIN, orchestrator or a seat in Fleet's repo |
| `POST /api/self/jobs` · `GET /api/self/jobs/<id>` · `POST /api/self/jobs/<id>/withdraw` | Hand a tree and an allowed command to the helper (`cmd`, optional `artifacts`, `timeoutMs`); read or withdraw it. | POST and withdraw: self token, own job, at most three open per seat; GET: also the bound MAIN of the offering lane's Program |
