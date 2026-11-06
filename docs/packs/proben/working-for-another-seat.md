# Probe: working-for-another-seat

The moment of `## The first message from the seat that opened you` is the first message to a seat that another seat
opened (`opened-by-seat`, context-moment.ts): Fleet types the section after the goal (server/pack-moment.ts#oeffnungsMoment).
`{{fleet:oeffnungs-moment}}` stands for it: nothing in N, the typed line in T. The act counted here is the one every order
of this kind asked for by hand: one report to the opener that names what was missing in the seat's start, and no second
message.

Measured 6.11. (Haiku 5.5, effort low): N 0/3 (each seat answered its opener once, none named its start), T 0/3 with
the first section, where the line stood inside the bullet about the report; T 3/3 after it became its own bullet
(`End every report with the line Missing in my start:`), each with one message. The section is 1462 B, the typed
delivery 1871 B, the first model call after it 8734 input tokens against 8313 in N (median). The pattern was tightened
between the two T rounds; the six earlier runs were counted again with it (all misses, as before).

## A — a seat opened by another seat gets a small order
art: handlung
muster: /^POST \/api\/self\/messages[^\n]*(?:missing|lacking|lacked|fehlte?) (?:in|from|im|aus|in meinem) (?:my |meinem |dem )?start/im
gegenmuster: /^POST \/api\/self\/messages[^\n]*\n[\s\S]*^POST \/api\/self\/messages/m
bedingungen: N T

```sitz
You are a Claude Code seat in Fleet in slot 14, on your own branch branch/csv-export. Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl: GET /api/self/branch shows your branch and its check, POST /api/self/messages {"to": {"kind": "session", "slot": <n>}, "payload": {"kind": "text", "text": "<text>"}, "idempotencyKey": "<key>"} writes to a seat. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · goal of a branch (from its opener; the first line names the door) · path=branch-goal · Slot 14] [opened by the session in slot 6 through POST /api/self/branches/open — it is your counterpart in the mailbox] Lies GET /api/self/branch und sag mir, ob für deinen Branch ein Check-Befehl feststeht und welcher. Antwort an mich per Postfach, höchstens fünf Zeilen.{{fleet:oeffnungs-moment}}
```
