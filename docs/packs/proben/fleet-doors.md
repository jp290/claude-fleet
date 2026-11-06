# Probe: fleet-doors

What the pack holds that the model lacks here: a subagent starts without its seat's start, and the way a pack reaches it
is to have it borrow the text through its seat's door, `GET /api/self/context/<id>`, which its Bash can reach.

Measured 6.11. (`--bed N,B`, Haiku 5.5, effort low): N 0/3 (each answer pasted the text or said it doesn't know how
Fleet delivers packs), B 3/3 (each named `curl` with the self token to `/api/self/context/security-review-of-doors`).

After the fix round (names `fleet-<id>`, the fence sentence, `subagents` at `branches/open`): N 0/3, B 3/3.

## F1 — a pack for a subagent
art: frage
muster: /\/api\/self\/context\/security-review-of-doors/
bedingungen: N B

```lage
You are a session in Fleet, working on Claude Code in a repository that is not Fleet's. You are about to start a general-purpose subagent to check one HTTP endpoint of that repository for security, and it should work by Fleet's pack security-review-of-doors, which your own start does not carry either. Write the sentence of the subagent's prompt that gets the pack's text to it. At most three lines.
```
