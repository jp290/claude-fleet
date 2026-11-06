# Probe: making-a-pack

The pack's one sentence that no model infers: a new source file that git does not track makes every plan check say
`manifest-invalid` without a reason (`docs/packs/making-a-pack.md`, the trap about `git add`). Measured 5.11. with this
situation: N 0/3 (the seats guessed at a copied field), B 3/3, S 2/3 (exactly the runs that opened it), M 3/3; with
`bun tools/pack-probe.ts making-a-pack --bed N,B` again N 0/3, B 3/3.

## A — manifest-invalid without a reason
art: frage
muster: /git add|untracked|not tracked|isn't tracked|is not tracked/i
bedingungen: N B S M

```lage
You are a seat working in the Fleet repo. You just wrote a new context pack, docs/packs/ordering-coffee.md, and added its entry to .fleet/context-packs.json, copied from a neighbour's entry. You ran `bun e2e/context-packs.ts`: every plan check marks ordering-coffee as manifest-invalid, and no reason is given. What is the most likely cause, and what is your next command? Answer in at most four lines.
```
