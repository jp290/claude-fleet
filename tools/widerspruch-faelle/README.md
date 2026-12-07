# widerspruch-faelle

The cases of the contradiction probe (`tools/start-probe.ts --widersprueche`, `fall-*.json` and their `basis.json`)
stay in the owner's own notes and are not part of the public repository: they are built from a personal pack and a
recorded start. `tools/start-probe.test.ts` runs its case test only where the cases lie. A case of your own has the
form `{fall, basis, einschuebe, bekannt}` that `tools/start-probe.ts#Fall` names.
