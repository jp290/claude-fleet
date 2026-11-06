# Proben der Packs

Read this when you change a pack and want to know whether its text arrives and changes what a seat answers or does.

Each file `<pack-id>.md` holds the situations (`## <id> — <title>`) for one pack, and `bun tools/pack-probe.ts <pack-id>`
runs them: N without the pack, B word for word in the start, S as a skill among six neighbours, M the whole pack before the
situation, T the pack's `moment` as Fleet brings it: in the door's answer after the act, or in the event's message. B and S are rendered by `server/sitz-wissen.ts` itself, so a probe measures the start line and SKILL.md Fleet
writes today. A situation of `art: frage` asks, and `muster` looks at the answer; one of `art: handlung` is a real delivery
that asks nothing, and `muster` looks at the log of a fake self door, so it counts what the seat does.

A question situation counts only when N hits at most one in three: otherwise it tests what the model already knows. Then
the pack gets another situation, never a cut: knowing is not doing. `oeffnen: keins` marks a control situation without a
fitting moment, where every opened skill is a miss. `{{fleet:schwellen-hinweis}}` stands for the hint Fleet types at the
threshold (`server/succession.ts#hintText`).

The keys: `art` (frage | handlung), `muster` and `gegenmuster` (`/…/flags`), `bedingungen` (default `N B S M`; T only on
request), `antwort` (`<door> <status>` with a block ```` ```antwort ```` holding the door's JSON; in T its first answer carries the
moment, and the probe reports the answer's bytes and the input tokens of the first model call after it),
`skills` (the neighbours in S), `oeffnen` (pack | keins), and the blocks ```` ```lage ```` and ```` ```sitz ```` (what the
seat knows about itself, in every condition).
