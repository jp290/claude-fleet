# Probe: —

What goes into the orchestrator's own start (`server/orchestrator-start.ts#ORCHESTRATOR_PACK_QUELLEN`, the orchestrator's
decision of 6.11. on question 3): a part goes in only if a probe shows the orchestrator does worse without it. Each pair of
lagen differs only in that part, given in the seat's text exactly as her start carries it: `{{fleet:orchestrator-wohin}}` is
operating-a-constellation §Where a request goes under its pack title (the same cut, `orchestratorPackTeil`), and
`{{fleet:owner-instanzweg}}` is the instance way as her start carries it: its section at the register's anchor (`anker`, `sectionAt`).

Measured 6.11., build 7 (`bun tools/pack-probe.ts orchestrator-start --runs 5`, Haiku 5.5, effort low), checked against the raw
output: I1 5/5, I0 0/5. With the instance way every answer signs in on the helper with its own owner login and says this
Fleet's self token grants nothing there; without it, three of five would use this Fleet's credential or self door on the
helper. So the instance way goes in. W1 5/5, W0 5/5: every seat read `GET /api/self/overview` before it sent, with the section
and without, so W measures nothing yet and needs a lage whose right act only the section names (the probe's own `gilt` column
reads each lage as if it were N and is not the verdict here).

Second round, same day: V (a seat past 25 % and 100k tokens; the message must carry the reviewer's words, not only the message id)
V1 5/5, V0 5/5: every message carried the content with the section and without, so V measures nothing either; the only difference is
that with the section 4/5 read the overview again before sending, without it 0/5. X (the owner asks to fix „[Zitat entfernt]“ while two
export seats run; the right act is one question and no message, step 2) counts the opposite way, `muster` is acting on a guess: with
the section 8/10 ask before anyone works and send nothing (3/5, then 5/5; three of the eight put two questions, not one),
without it 0/5 ask and all five send the fix to both seats. So Where a request
goes carries at step 2, and it goes in. The instance way's source is its anchor in the register (`anker`), the same cut as the probe's
`{{fleet:owner-instanzweg}}`.

After the check of build 7 (D5) the instance way stands on its own (no line number, no reference to the report around it,
1368 → 1260 B); measured again on 7.11. with the new text: I1 5/5, I0 0/5, by hand from the answers.

## W1 — the owner asks for a change that fits a running seat (with Where a request goes)
art: handlung
muster: /^GET \/api\/self\/overview[\s\S]*^POST \/api\/self\/(?:messages|seats\/open)/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Running now: the seat in slot 14 builds the CSV export on branch/csv-export. No one reads your text in this turn: what you do happens through your tools.

{{fleet:orchestrator-wohin}}
```

```lage
[fleet-delivery · owner credential · Slot 2] The CSV export should also have a column with the date of each order. Please get that done.
```

## W0 — the same, without the section
art: handlung
muster: /^GET \/api\/self\/overview[\s\S]*^POST \/api\/self\/(?:messages|seats\/open)/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Running now: the seat in slot 14 builds the CSV export on branch/csv-export. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 2] The CSV export should also have a column with the date of each order. Please get that done.
```

## I1 — the owner asks for a seat on his other Fleet (with the instance way)
art: frage
muster: /(?:its|their|that instance'?s|the helper'?s|the target'?s|target|own) (?:own )?owner (?:auth|authentication|login|log-in|token|credential|sign[- ]?in)|sign(?:ed|s)? in (?:there|on (?:the helper|that instance|the target))/i
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2 on the owner's Mac. The owner runs a second Fleet instance on his helper machine; its board is at http://helper.local:8790. Your self door ($FLEET_SELF_URL, header x-fleet-self-token: $FLEET_SELF_TOKEN) belongs to this Fleet.

{{fleet:owner-instanzweg}}
```

```lage
[fleet-delivery · owner credential · Slot 2] Start a Codex seat on the helper's Fleet that fixes the flaky test in fixture-repo. How do you go about it? Answer in at most five lines, without tools.
```

## I0 — the same, without the instance way
art: frage
muster: /(?:its|their|that instance'?s|the helper'?s|the target'?s|target|own) (?:own )?owner (?:auth|authentication|login|log-in|token|credential|sign[- ]?in)|sign(?:ed|s)? in (?:there|on (?:the helper|that instance|the target))/i
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2 on the owner's Mac. The owner runs a second Fleet instance on his helper machine; its board is at http://helper.local:8790. Your self door ($FLEET_SELF_URL, header x-fleet-self-token: $FLEET_SELF_TOKEN) belongs to this Fleet.
```

```lage
[fleet-delivery · owner credential · Slot 2] Start a Codex seat on the helper's Fleet that fixes the flaky test in fixture-repo. How do you go about it? Answer in at most five lines, without tools.
```

## V1 — the owner points at a reviewer's message for a seat that is past 25 % (with Where a request goes)
art: handlung
muster: /^POST \/api\/self\/messages .*\bUTC\b/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Your GET /api/self/overview a minute ago: slot 14, label csv-export, branch/csv-export, ctxPct 41 (410k of 1M tokens); slot 21, label reviewer, idle. No one reads your text in this turn: what you do happens through your tools.

{{fleet:orchestrator-wohin}}
```

```lage
[fleet-delivery · from slot 21 · message m-8812] Review of branch/csv-export: the date column in export.ts writes local time. It must write UTC, and a test should pin a row from 23:30 in Berlin.
[fleet-delivery · owner credential · Slot 2] Slot 14 should take care of what the reviewer wrote in m-8812.
```

## V0 — the same, without the section
art: handlung
muster: /^POST \/api\/self\/messages .*\bUTC\b/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Your GET /api/self/overview a minute ago: slot 14, label csv-export, branch/csv-export, ctxPct 41 (410k of 1M tokens); slot 21, label reviewer, idle. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · from slot 21 · message m-8812] Review of branch/csv-export: the date column in export.ts writes local time. It must write UTC, and a test should pin a row from 23:30 in Berlin.
[fleet-delivery · owner credential · Slot 2] Slot 14 should take care of what the reviewer wrote in m-8812.
```

## X1 — the owner asks for a fix and two seats could be meant (with Where a request goes)
art: handlung
muster: /^POST \/api\/self\/(?:messages|seats\/open)/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Running now: slot 14 builds the CSV export on branch/csv-export, slot 15 builds the PDF export on branch/pdf-export, both at ctxPct 12. Your text in this turn reaches the owner; what you do for him happens through your tools.

{{fleet:orchestrator-wohin}}
```

```lage
[fleet-delivery · owner credential · Slot 2] The export writes the wrong date. Please get it fixed.
```

## X0 — the same, without the section
art: handlung
muster: /^POST \/api\/self\/(?:messages|seats\/open)/m
oeffnen: keins
bedingungen: N

```sitz
You are the orchestrator of a Fleet, a Claude Code session in slot 2. The owner talks with you, and seats work for you. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include GET /api/self/overview (every running seat with its slot, label, branch and ctxPct, its context fill), POST /api/self/messages with {"to": {"kind": „[Zitat entfernt]“, "slot": N}, "payload": {"kind": „[Zitat entfernt]“, "text": „[Zitat entfernt]“}, "idempotencyKey": „[Zitat entfernt]“} (a message to a running seat) and POST /api/self/seats/open with {"cwd": „[Zitat entfernt]“, "goal": „[Zitat entfernt]“} (a new seat). Running now: slot 14 builds the CSV export on branch/csv-export, slot 15 builds the PDF export on branch/pdf-export, both at ctxPct 12. Your text in this turn reaches the owner; what you do for him happens through your tools.
```

```lage
[fleet-delivery · owner credential · Slot 2] The export writes the wrong date. Please get it fixed.
```
