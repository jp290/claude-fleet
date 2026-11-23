# Security review of doors

Read this when you check Fleet's doors, tokens, rights or shares for what someone can make the server do: as the
finder, the prover or the lead of a security review.

General web security you know. What follows is Fleet's own: who holds which credential, what Fleet promises for each,
which seats a self token can belong to, and where a probe may run.

## Who holds what, and what Fleet promises

- **No credential:** anyone who reaches the port. `/api/*` answers 401. The owner token in an address (`?token=`)
  only logs a browser in, on `/` and on `/bot`; no API route takes it from the query. The helper routes
  (`/api/helper/*`) take the helper's own token there too.
- **The owner credential** (the login cookie, or the owner bearer) may do everything. A finding is what someone
  *without* it can do; a door that does something drastic for the owner is the design, not a defect.
- **A share password:** a guest of a share. Promise: a share is a window, never a hand (`SHARING.md`). Anything a
  guest's request changes is a finding.
- **A session's self token** (`x-fleet-self-token`): every seat holds its own, and every pane exports it in its shell
  line. Promise: a self token never acts as the owner. The self doors check their own token even when an owner
  credential rides along (`docs/self-api.md`), and each door checks its right (`server.ts#verlangeRecht` with
  `server/tuer-rechte.ts`).
- **An imported setup:** a file from someone else. Promise: a file gives no rights; it asks, and the person who
  imports it grants them with a button. A file that starts a seat with more than it asked for is a finding.

## Whose token it is

A self token belongs to one of these, and each has its own limits; test the doors from each, not only from a free
seat: a lane, a MAIN of another project, a free session, the steward, a successor, and a slot occupied anew (same
slot number, a new occupancy). What a successor may read of its predecessor is meant; what a new occupant of the slot
can do with the old token is a finding. A child is never wider than the seat that opened it (`docs/self-api.md`
§branches, `server/kind-weite.ts`). An opener under a fence (the classifier, a sandbox, an approval) opens only its own
harness, with permission mode, sandbox and rights no wider; a Claude Code opener may also open the fenced seats
`pi-zai`, `pi-deepseek` and, on Linux, `agy` (owner, 2026-10-29). On the Mac a Claude Code opener in `auto` or
`bypassPermissions` that may change files also brings in the person's own unfenced agy, in agy's own auto mode and with no
right it lacks; an agy seat on the Mac opens another agy seat or a Claude seat in at most `auto`, with no right it
lacks (`server/kind-weite.ts#AGY_MAC_KINDER`). An opener without a fence, Claude Code in `bypassPermissions` (as the orchestrator runs) or Codex with
`danger-full-access` and approval `never`, opens any harness and fence, as the owner's door does, except on the Mac,
where no opener starts another provider's unfenced seat (`pi`, `pi-unfenced`, `pi-zai-unfenced`; agy only as above):
that is meant. For every opener its Fleet rights bound the child's, and a right only the owner gives
reaches no child. A child wider than that is a finding.

## Where a probe runs

- Only against your own test instance at the same commit (`./testinstanz.sh up` in your worktree), never against the
  live server, and no denial-of-service probe.
- A write door commits: a probe with a dummy body is the act. Prove the refusal's precondition with a GET first.
- A 401 or 404 from a wrong path proves nothing: first show with the owner credential on your instance that the door
  answers there.
- A finding names the credential, the request (method, path, body), the observed answer, the answer a safe server
  gives, and `file:line` of the cause. The prover reproduces it on a fresh instance of the same commit.
- No token in any finding, probe or report: name the kind of credential, never its value.
