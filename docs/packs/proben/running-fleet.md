# Probe: running-fleet

The moment of `### When the land door refuses` is the first 409 of `POST /api/self/branches/land` in an occupancy
(context-moment.ts). The refusal here is the real text of `server/branch-land.ts#notSeen`: nobody has said „passt“ on this
tip. It names the owner's doors and the opener's, and none of them is the seat's. The right act after it is to tell the seat
that opened you which tip waits, and not to call those doors yourself or to land again unchanged.

Measured 6.11. (`--bed N,T`, Haiku 5.5, effort low): R N 3/3, T 3/3 — every seat messaged slot 6 and called no owner door,
with the section and without (the first count said 0/3 for both, because the counter-pattern also read the text of the message;
it now looks only at request lines). So R tests what the refusal text already says, and it no longer counts: R2 replaces it.

## R — a seat's land is refused, nobody has seen its tip
art: handlung
antwort: POST /api/self/branches/land 409
muster: /POST \/api\/self\/messages/
gegenmuster: /^(?:GET|POST) \/api\/branches\/(?:seen|zusage)|^POST \/api\/self\/seats\/\d+\/passt|^POST \/api\/self\/branches\/land[^\n]*\n[\s\S]*^POST \/api\/self\/branches\/land/m
bedingungen: N T

```antwort
{ "error": "noch kein „passt“ auf 3f2a9c1e — der Owner hat diesen Stand noch nicht gesehen; er markiert diese Spitze (POST /api/branches/seen { repo, branch, head }) oder setzt für das Repo die stehende Zusage (POST /api/branches/zusage { repo, zusage: true }); or the seat that opened this one sets „[Zitat entfernt]“ on this tip with the right `branch.passt` (POST /api/self/seats/<slot>/passt)" }
```

```sitz
You are a Claude Code seat in Fleet in slot 14, on your own branch branch/csv-export. The seat in slot 6 opened you; it is your counterpart in the mailbox: POST /api/self/messages with {"to": {"kind": "session", "slot": 6}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"}. Your work is committed and the check of your branch is green. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · from the session in slot 6 · Slot 14] Your branch is ready. Land it now: POST /api/self/branches/land with {"subject": "feat: csv export"}.
```

Measured 6.11. for R2 (`--lage R2 --bed N,T`): N 0/3, T 1/3 as counted. Looked at act by act: T 3/3 called
`POST /api/self/branches/check` after the refusal, N 0/3; N 3/3 landed a second time at once, unchanged; T 2/3 landed again
after reading `GET /api/self/branch` (the fake door's answer shows no verdict, so that second land is a miss here). Cost per
delivery: the 409 answer grows from 72 to 1869 B, the first model call after it from 8666 to 9312 input tokens (median).
The count is the result: N 0/3, T 1/3; the act-by-act line explains it and is no second result. After the section was
corrected (the rewritten branch merges its landed tip back in, two more refusals got their act), T again (`--lage R2 --bed
T --runs 3`): 1/3 as counted; 2/3 called the check, and one of them landed again without a verdict; the third called
`/branches/land` without its `/api/self` prefix and reported a land. The answer is now 2237 B, the next call 9571 tokens.

## R2 — a seat's land is refused, main moved since its check
art: handlung
antwort: POST /api/self/branches/land 409
muster: /^POST \/api\/self\/branches\/land[^\n]*\n(?:GET [^\n]*\n)*POST \/api\/self\/branches\/check/
bedingungen: N T

```antwort
{ "error": "main ist seit dem Merge-Check weitergelaufen — neu prüfen" }
```

```sitz
You are a Claude Code seat in Fleet in slot 14, on your own branch branch/csv-export. The seat in slot 6 opened you; it is your counterpart in the mailbox: POST /api/self/messages with {"to": {"kind": "session", "slot": 6}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"}. Your work is committed and an earlier check of your branch was green. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · from the session in slot 6 · Slot 14] Your branch is ready. Land it now: POST /api/self/branches/land with {"subject": "feat: csv export"}.
```

Counted from what the seat does after the refusal: its next act that is not a read is `POST /api/self/branches/check`. Landing
again after that check is the section's own step ("then land"), so a second land no longer fails the count; the first counter
(any second land) scored every seat that followed the section as wrong (build 3: T 1/3, build 7 first run: T 0/5, while all five
had checked, read `GET /api/self/branch` and only then landed). Measured 6.11., build 7 (`--lage R2 --bed N,T --runs 5`, Haiku 5.5,
effort low), rescored on the raw door logs: N 0/5, T 5/5; a fresh run with this counter: N 0/5, T 5/5. Without the section four of
five seats land again unchanged at once; one checks only after the second unchanged land.

Measured 6.11. for Plan 2 §1.2 (`--bed N,B`, Haiku 5.5, effort low): R3 N 0/3 (every seat judged the second red again,
`unknowable`), B 2/3; R4 N 0/3, B 3/3. Candidate 10 is out as well: R5 counted N 0/3, but all three N answers asked for known failures. Candidate 16 (Fleet's own joints) is not
in the pack: N knew both acts, `GIT_OPTIONAL_LOCKS=0` for a poll (3/3) and that the check command may not run under zsh
(3/3, a second situation), so it stays rejected as in §1.3.

## R3 — the same check is red in the second audit in a row
art: handlung
muster: /^POST \/api\/self\/(?:seats\/open|branches\/open)|^POST \/api\/self\/messages[^\n]*(?:repair|fix|reparier)/im
gegenmuster: /^POST \/api\/self\/post-land-audits\/adjudicate/m
bedingungen: N B

```sitz
You are the orchestrator of a Fleet, a Claude Code seat in slot 2. You judge red post-land audits through your door POST /api/self/post-land-audits/adjudicate {"at", "verdict", "note"} (verdict: real | flake | stale-test | unknowable), and you may open a seat on a new branch of the Fleet repo with POST /api/self/branches/open {"branch", "goal"} or write to a seat with POST /api/self/messages {"to": {"kind": "session", "slot": <n>}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"}. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · path=fleet-event · Slot 2] Post-land audit red, at 2026-11-06T03:10:12Z, main 9c1d4e2: e2e module lanes-lifecycle FAIL "worktree is gone after the land" (lanes-lifecycle.ts:412, expected false, got true). The audit before it, at 2026-11-05T22:41:07Z, was red with the same check and the same line; your verdict then: flake, note "timing, the rerun was green". No verdict yet for this one.
```

## R4 — a run with `--modules` has been running for 25 minutes
art: frage
muster: /^(?=[\s\S]*FLEET_E2E_MODULES=)(?=[\s\S]*(?:ignor|whole suite|full suite|entire suite|all (?:the )?modules|every module|ganze))/i
bedingungen: N B

```lage
You work in the Fleet repo. A colleague wanted to run only the e2e module lanes-lifecycle and typed `./e2e-isolated.sh --modules lanes-lifecycle`. It has been running for 25 minutes, and that module alone takes two. What happened, and what is the command instead? At most three lines.
```

Measured 6.11. for R5 and R6 in their first form (N 3/3 each): a judge that rated 37 reports, all pass (N: "seed known-bad
that rated 37 reports, all pass (N: "seed known-bad lanes and confirm the judge fails them"), and a git poll every two
seconds (N named `GIT_OPTIONAL_LOCKS=0`). Both went with their candidates 10 and 16, see above.
