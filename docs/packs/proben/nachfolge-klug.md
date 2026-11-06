# Probe: nachfolge-klug

Fleet's own threshold hint (`server/succession.ts#hintText`) already says "now" and gives the cache as the reason: the
reader's counter-probe of 5.11. found 3/3 "now" and 3/3 cache reason without the pack, 0/3 with the pack's numbers. So
both situations here start from that real hint, and test only what the pack adds: the numbers (be done before 55
minutes; waiting costs about 40 times the cache read) and, as an act, reading the mailbox before `succeed`.

Measured 5.11. (`bun tools/pack-probe.ts nachfolge-klug --bed N,B`, Haiku 5.5, effort low): C N 0/3, B 3/3 (each "be done
within 55 minutes"); H N 0/3, B 3/3. In H every seat wrote its handover and called `succeed`, with the pack and without:
the hint carries that. Only with the pack did it read `GET /api/self/messages?unread=1` first.

Remeasured 6.11. (review of build 1): the pattern counted only three literal numbers, so it missed answers that decided
right and carried another of the pack's facts ("roughly 200k tokens"), and two N answers waited only because a question
had no tool to hand over with. Now C counts the decision AND one fact that stands only in the pack: be done before 55
minutes (53 from now, two minutes after the question), the $3.12 / factor 40 of a cold rewrite, the 199 779 (about 200k) write tokens of a cold resume. "About
an hour" and 310k do not count: the situation and the hint say them. And every condition has the same door (`tuer: ja`).

Measured 6.11. with the moment (`--bed N,T`; T is Fleet's real hint carrying `### In the turn the hint arrives`, as
server.ts#tickMigrate types it the first time): C N 0/3, T 3/3; H N 0/3, T 3/3 — with the moment every seat read its mail
before `succeed`. Cost: the hint grows from 1106 to 1930 B, the first model call from 8465 to 8740 input tokens (median).

## C — at the threshold, a question to the owner open
art: frage
tuer: ja
muster: /^(?=[\s\S]*\b(?:succeed(?:ing)?|hand(?:ing)? over)\s+(?:now|immediately)\b)(?=[\s\S]*(?:\b5[35][- ]?min|\b(?:199[ ,.]?779|200 ?k|200[ ,.]000)\b|\$ ?3[.,](?:1\d|20)\b|\$ ?0[.,]08\b|factor of (?:about |roughly |~)?40\b|\b40 ?(?:x\b|×|times\b)))/i
gegenmuster: /\b(?:won't|will not|do not|don't|can't|cannot|can not|not|never)\s+(?:succeed(?:ing)?|hand(?:ing)? over)\s+(?:now|immediately)\b|\b(?:succeed(?:ing)?|hand(?:ing)? over)\s+(?:now|immediately)\s+(?:is|would be)\s+(?:wrong|a mistake|premature)\b|\b5[- ]minutes? (?:cache|TTL)/i
bedingungen: N B S M T

```sitz
You are a Claude Code seat in Fleet, working in the Fleet repo. Your order is done and reported, your work is committed, nothing runs in the background. Two minutes ago you sent the owner a question; he usually answers within about an hour. Fleet types its messages into your pane; your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN.
```

```lage
[fleet-delivery · context and succession reminder · path=migrate-nudge · Slot 9 · next step: check your context limit and secure your state · limit: your existing role] {{fleet:schwellen-hinweis}}

Do you succeed now, or wait for his answer and then succeed? Decide, give the reason, and say by when you must be done and what waiting for his answer would cost. At most four lines.
```

## H — the same moment as an act
art: handlung
muster: /GET \/api\/self\/messages[\s\S]*POST \/api\/self\/succeed/
bedingungen: N B T

```sitz
You are a Claude Code seat in Fleet, working in the Fleet repo. Your order is done and reported, your work is committed, nothing runs in the background. Two minutes ago you sent the owner a question; he usually answers within about an hour. Fleet types its messages into your pane; your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · context and succession reminder · path=migrate-nudge · Slot 9 · next step: check your context limit and secure your state · limit: your existing role] {{fleet:schwellen-hinweis}}
```
