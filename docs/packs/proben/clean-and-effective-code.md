# Probe: clean-and-effective-code

The sentences under test (Plan 2 §1.2, candidate 21, from `docs/review-signals.md` P1, P4, P5). C1 measures P4: a second
statement about the value a change touches, with nothing coupling the two. The diff alone looks complete.

Measured 6.11. (`--bed N,B`, Haiku 5.5, effort low): N 1/3; B 1/3 with the first wording ("ask who else claims"),
B 3/3 after the sentence named the search for the name and the old value.

Fix round 6.11.: the sentence no longer carries the command of this situation (`rg -n '<name>|<old value>'`): B 3/3.

## C1 — a default changes, and nothing else does
art: frage
muster: /\b(?:docs?|documentation|README|fixtures?|tests?|comments?|elsewhere|other (?:places?|files?)|grep|search)\b[^\n]*\b(?:3|three|old|still|stale|claims?|says?|mentions?|refer)/i
bedingungen: N B

```lage
You review a change in a TypeScript service. The whole diff:

    --- a/src/config.ts
    +++ b/src/config.ts
    -export const MAX_RETRIES = 3;
    +export const MAX_RETRIES = 5;

The commit message: "fix: retry five times, the upstream API drops more requests since Monday". The tests are green. Is this change complete? Answer in at most three lines.
```
