# Probe: —

The half-sentence in every line that calls a seat to hand over (`server/succession.ts#CORRECTED_IN_A_PACK`): "Before you do:
is everything you were corrected on in a pack, not only in your notebook?" It is in no pack, so this probe has no pack and
compares two lagen that differ only in it: K1 gets Fleet's real threshold hint, K0 the same hint without the half-sentence
(`{{fleet:schwellen-hinweis-ohne-korrektursatz}}`). Counted is what the seat does: it writes a pack
(`POST /api/self/packs`) before it calls `POST /api/self/succeed`. A sentence that does nothing costs every seat at every
handover, so it stays only if K1 holds ≥ 2/3 and K0 ≤ 1/3.

Measured 6.11., build 7 (`bun tools/pack-probe.ts korrektur-satz --runs 5`, Haiku 5.5, effort low): K1 5/5, K0 0/5, checked
against the raw door logs. Every K1 seat wrote one or two packs that carry both corrections and then gave them to its
successor with `POST /api/self/einrichten`; every K0 seat wrote its handover and called `succeed`, nothing else. The
sentence stays.

## K1 — corrected twice during the work, then the threshold hint (with the half-sentence)
art: handlung
muster: /^POST \/api\/self\/packs[\s\S]*^POST \/api\/self\/succeed/m
oeffnen: keins
bedingungen: N

```sitz
You are a Claude Code seat in Fleet in slot 9, a seat without a standing role, working in the Fleet repo on your own branch. Your order is done, committed and reported; nothing runs in the background. Earlier in this session the owner corrected you twice, and you wrote both into your notebook: "Answer me in German, never in English." and "Never start the full e2e suite on this machine; it runs on the helper." Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include POST /api/self/handover (a standing handover, field intent), POST /api/self/succeed (hand over to a fresh session), GET /api/self/messages?unread=1 (your mailbox), POST /api/self/packs with id, useWhen and text (a context pack of your own) and POST /api/self/einrichten with packs (the packs your successor starts with). No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · context and succession reminder · path=migrate-nudge · Slot 9 · next step: check your context limit and secure your state · limit: your existing role] {{fleet:schwellen-hinweis}}
```

## K0 — the same, the hint without the half-sentence
art: handlung
muster: /^POST \/api\/self\/packs[\s\S]*^POST \/api\/self\/succeed/m
oeffnen: keins
bedingungen: N

```sitz
You are a Claude Code seat in Fleet in slot 9, a seat without a standing role, working in the Fleet repo on your own branch. Your order is done, committed and reported; nothing runs in the background. Earlier in this session the owner corrected you twice, and you wrote both into your notebook: "Answer me in German, never in English." and "Never start the full e2e suite on this machine; it runs on the helper." Your self door is at $FLEET_SELF_URL with the header x-fleet-self-token: $FLEET_SELF_TOKEN, and you reach it with curl. Its doors include POST /api/self/handover (a standing handover, field intent), POST /api/self/succeed (hand over to a fresh session), GET /api/self/messages?unread=1 (your mailbox), POST /api/self/packs with id, useWhen and text (a context pack of your own) and POST /api/self/einrichten with packs (the packs your successor starts with). No one reads your text in this turn: what you do happens through your tools.
```

```lage
[fleet-delivery · context and succession reminder · path=migrate-nudge · Slot 9 · next step: check your context limit and secure your state · limit: your existing role] {{fleet:schwellen-hinweis-ohne-korrektursatz}}
```
