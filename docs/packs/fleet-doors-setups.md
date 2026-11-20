# Fleet's doors: saving and sharing setups

Read this when you save, copy, export or import an agent or a constellation through Fleet's self doors. How to send
your self token and what a 409 means are in `fleet-doors`.

## Doors for setups

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `POST /api/self/agenten` · `POST /api/self/agenten/<id>/kopie` | Save an agent of your own — the same body `POST /api/agenten` takes, `vonSlot` included, or a copy of an existing agent that carries "derived from". | right `setup.save` (no role bundle carries it; the owner grants it to your seat); self token; at this door `vonSlot` names only your own slot; what you save carries your seat's mark — it never starts in bypass or a role and its rights are stored capped, until the owner changes it |
| `POST /api/self/konstellationen` | Save the constellation you lead — your own seat and the live seats you opened (at most `FLEET_SELF_SEAT_CAP`) — as one saved constellation: per seat harness, model, effort, purpose, packs, the formed role with its text, the goal it was opened with and its folder as an empty place (a path relative to the seat root as a hint, never an absolute path); one `reports-to` edge per child. `{name?}`; the answer names the id and `GET /api/self/setups/<id>/datei`, which exports it as one file. | right `setup.save` (no role bundle); self token; you must have opened at least one live seat; rights are stored capped like a saved agent's, nothing starts in bypass or in a Fleet role, and rights the file asks for wait for the owner's confirmation |
| `GET /api/self/setups/<id>/datei` | Export a setup as one file — an own agent or a saved constellation; personal knowledge leaves only as an empty place. | right `setup.export` (no role bundle); self token; the same export the owner's door writes |
| `POST /api/self/setups/import` | Import a setup file (`{datei}`) or one of Fleet's templates (`{vorlage: "lead-with-builders"}`): the preview first, then `schreiben: true` writes it. | right `setup.import` (no role bundle), also for the preview; self token; the file's rights arrive capped, a role waits for the owner's confirmation, and nothing imported starts in bypass |

## Saving and sharing a setup

- **Saving and moving a setup is the owner's grant, per seat.** Saving an agent (`POST /api/self/agenten`), copying
  one into a new version that names what it derives from (`POST /api/self/agenten/<id>/kopie`), exporting a setup as
  one file (`GET /api/self/setups/<id>/datei`) and importing one (`POST /api/self/setups/import`) are the rights
  `setup.save`, `setup.export` and `setup.import`. No role bundle carries them: they change Fleet's state beyond one
  start, so the owner grants them to one seat at `POST /api/slots/<id>/rechte`.
- **What you save is capped by you.** A seat opened later from a setup you saved or imported is still capped by
  yours (`kindNieWeiter` at the open door), an import never starts in bypass, and rights an imported seat asks for
  wait for the owner's confirmation. A one-seat import asks the same way: the file's rights come with the preview and
  are named in `erbetenRechte` after the write; the owner sets them with `PUT /api/agenten/<id>`.
- **What your seat saves carries its mark.** Every agent this door writes carries the mark of the seat that saved it
  (`vonSitz` in the answer; the owner's list `GET /api/agenten` says who saved it), and that mark works at every open
  door, the owner's included: such an agent never starts in bypass or in a role, and its rights are stored capped
  like an import's (`src/sitz.ts#rechteGedeckelt`). The cap keeps the server rights your seat itself holds, except
  those only the owner gives (`RECHTE_NUR_DURCH_OWNER`), and drops the rest; `gedeckelt` in the answer names each
  dropped right by its id. Only the owner's own change of the agent (`PUT /api/agenten/<id>`, the owner's door) takes
  the mark away.
- **A constellation is saved the same way.** `POST /api/self/konstellationen` (right `setup.save`) saves the seat you
  lead — yourself and the live seats you opened, each with its goal, its formed role and its folder as an empty
  place — as one constellation, and `GET /api/self/setups/<id>/datei` exports it as one file another Fleet imports
  whole. The mailbox pairs (opener and child, siblings) are not stored: the importer's Fleet derives them from the
  `reports-to` lines.
- **A formed role travels with the constellation, not with a single agent.** A seat that holds a formed role does not
  carry it into a saved agent (`nichtGetragen` says so).
- **A seat from a file starts with what the file tells it first.** A position of a saved or imported constellation
  (`"sitz": "<konst>/<pos>"` at the owner's open door, the folder door and the branch door) starts with the
  position's goal as its first message. You may replace that goal with your own `goal` (the answer says
  `goalFromFile: "replaced"`), unless the position brings its own file as its order: then send no goal, or exactly
  that text, else 400. A position's empty folder place is filled by `cwd`; without it the door answers 400 naming
  the place and the sender's hint. At the folder door a seat of that constellation may leave `cwd` out: the hint
  next to its own folder is taken when it exists.
