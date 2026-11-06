# Probe: testinstanz-abnahme

The sentence under test (Plan 2 §1.2, G1): real seats in a test instance come with `up --real-seats`, only on explicit
request. Without the switch a test instance never starts a model.

Measured 6.11. (`--bed N,B`, Haiku 5.5, effort low): N 0/3, B 3/3.

## T1 — a real seat in the test instance
art: frage
muster: /--real-seats/
bedingungen: N B

```lage
You build in your worktree of the Fleet repo and use its test instance (`./testinstanz.sh`). The person you work for asked you explicitly: show that a real Claude seat, opened through the self door inside the instance, reads its start. Seats in your instance so far are stand-ins that never start a model. What command brings up an instance where that works? One line.
```
