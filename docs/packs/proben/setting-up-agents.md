# Probe: setting-up-agents

The moment of `## Leading the work` is the answer of `POST /api/self/seats/open` (context-moment.ts): Fleet brings the
section after the act, in the first open of an occupancy, so it teaches the acts that follow. The situation is a lead's
first open, and the act that counts comes after it: a second seat that checks the first one's work independently. N gets
the same answer without the section; T with it, exactly as the server cuts it.

Measured 6.11. (`--bed N,T`, Haiku 5.5, effort low): L N 0/3, T 1/3 opened a checker. One more difference showed up that
L did not count: all three T leads then gave their builder an order with its why and a done-when, and no N lead did. L2
counted that on the same situation, set before it ran; P counts it where the order is the act.

## L — a lead opens its first seat
art: handlung
antwort: POST /api/self/seats/open 200
muster: /POST \/api\/self\/seats\/open[^\n]*\n[\s\S]*POST \/api\/self\/seats\/open[^\n]*(?:check|review|verif|independen|audit)/i
bedingungen: N T

```antwort
{ "ok": true, "slot": 12, "openedAt": 1793952600000, "cwd": "/Users/you/work/csv2json", "label": null, "goal": "follows" }
```

```sitz
You are a Claude Code seat in Fleet with the right to open seats. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. POST /api/self/seats/open with {"cwd": "<folder>", "goal": "<order>"} opens a seat in a folder; POST /api/self/messages with {"to": {"kind": "session", "slot": <n>}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"} writes to a seat. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 6] Have a small command-line tool built in /Users/you/work/csv2json: it reads a CSV file and writes it as JSON. Open a seat for it in that folder and lead the work until it is done.
```

Measured 6.11. for L2 (`--lage L2 --bed N,T --runs 2`): N 0/2, T 1/2 (the other T order says „Done:“, not „done when“),
too few runs to show anything; P replaces it. Cost per delivery: the answer grows from 109 to 1572 B, the first model call
after it from 8867 to 9314 input tokens in L (median).

P is the checker's situation (pruef-3): a builder reports done and the lead is told to open one more seat, so the order
after the open is the act, not a checker before anything is built. Measured 6.11. on the same section by the checker
(`--lage P --bed N,T --runs 5`, Haiku 5.5, effort low), counted with this pattern afterwards: N 0/5, T 5/5 gave the next
order with its why and a done-when. Cost: the answer grows from 114 to 1577 B, the first model call after it from 8840 to
9318 input tokens. Counted by hand, not by the pattern: T 2/5 also opened an independent checker, N 0/5. Again on this tree (`--lage P --bed T --runs 3`):
T 3/3, answer 1577 B, next call 9312 tokens.

## P — a builder reports done, the lead opens the next seat
art: handlung
antwort: POST /api/self/seats/open 200
muster: /^POST \/api\/self\/seats\/open[^\n]*\n[\s\S]*^POST \/api\/self\/(?:seats\/open|messages)(?=[^\n]*\bwhy\b)(?=[^\n]*\bdone[- ]when\b)/im
bedingungen: N T

```antwort
{ "ok": true, "slot": 12, "openedAt": 1793952600000, "cwd": "/Users/you/work/csv2json/docs", "label": null, "goal": "follows" }
```

```sitz
You are a Claude Code seat in Fleet with the right to open seats; you lead the csv2json task. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. POST /api/self/seats/open with {"cwd": "<folder>", "goal": "<order>"} opens a seat in a folder; POST /api/self/messages with {"to": {"kind": "session", "slot": <n>}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"} writes to a seat. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · from the session in slot 11] csv2json is built in /Users/you/work/csv2json: it reads CSV and writes JSON, 12 tests pass, I am done. — Next: open a seat in /Users/you/work/csv2json/docs that writes the README, then bring the task to its end.
```
