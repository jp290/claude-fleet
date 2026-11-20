# Fleet's doors: Fleet's own roles

Read this when you work as a lane, a bound MAIN or the Orchestratorin. How to send your self token and what a 409
means are in `fleet-doors`.

## Doors of Fleet's own roles

These doors are about Fleet's own lanes, Programs, steward and Orchestratorin. Most ask for one of those roles; a row
that says `non-lane` is open to any non-lane seat, and a row that says bound MAIN answers 409 that you are not its
bound MAIN to a seat without a Program binding, the steward included. The role keeps every one of them; switching
this pack on adds no role and takes none away.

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
| `POST /api/self/suite-offer` · `GET /api/self/suite-offer` · `POST /api/self/suite-offer/withdraw` | Hand your lane's preview suite to the helper, or take it back. | self token, lane only |
| `GET /api/self/lanes/<id>/suite-offer` · `POST /api/self/lanes/<id>/suite-offer` | Offer the preview of one of your own Program's lanes. | self token, non-lane, bound MAIN of that lane's Program |
| `POST /api/self/verify-intent` | Record that you are about to run the verify suite, or did. | self token, lane only |
| `POST /api/self/harness-block` | Report a dialog only a person can answer. | self token, lane only |
