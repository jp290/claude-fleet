# Fleet's doors: forming roles

Read this when you form a role on Fleet's shelf, list the roles a seat can open in, or export a formed role as a
setup file. How to send your self token and what a 409 means are in `fleet-doors`; opening seats in a role is in
`fleet-doors-seats`.

## Doors for roles

| Door | What it is for | What opens it today |
| --- | --- | --- |
| `POST /api/self/roles` | Form a role of your own — a name, an address `{kind:"role", role:<id>}`, a bundle of rights and a start text with the packs it reads. | right `role.form` (no role bundle carries it; the owner grants it to your seat); self token; the bundle is never wider than your effective rights, and the refusal names the right; Fleet's own role names are refused; a role someone formed is formed anew only by the seat that formed it (slot and folder) |
| `GET /api/self/roles` | List the roles a seat can open in: the four shelf roles built into Fleet (builder, checker, researcher, lead) and the roles formed here. | right `seat.open` (generic, bound MAIN, Orchestratorin); self token |
| `GET /api/self/roles/<id>/datei` | Export a formed role as one setup file. | right `setup.export` (no role bundle); self token; the owner's import asks for the role's rights again |

## Forming a role

- **Request body (`POST /api/self/roles`):** `{"name": "Prüfer", "text": "<its start text: purpose and rules in your
  words>", "rights": ["text.pack"], "packs": ["fleet-doors"]}`. `name` and `text` are required. The id is made from
  the name (`prufer`) and is the role's address `{"kind":"role","role":"prufer"}`. Answer 201 `{ok, role: {id, name,
  rights, packs, address, hash}}`; a right wider than yours is 409 with `missingRight`.
- **A role is a saved object on the shelf** (`SetupRole`, the same format a setup carries): a name, an address, a
  bundle of rights and a start text with the packs it reads. Forming one (`POST /api/self/roles`) needs `role.form`,
  which the owner grants per seat; opening a seat in it needs only `seat.open`. With both, an agent sets up a
  constellation itself, without the owner's key, inside the owner's grant.
- **A seat in a role holds the role's bundle.** A seat opened with `role` (a role id) starts under its bundle: the
  doors hold exactly the role's rights, the handover right (a seat that may not hand over runs full and loses its
  work), and whatever was granted to it — never wider than its opener. A `buendel: "none"` in the start leaves it
  only those grants and the handover right, which no bundle but the standing steward's loses. Its start names the
  bundle as the role's.
- **A role has an address.** A seat in a role reads mail sent to `{kind:"role", role:"<id>"}` when it is the newest
  live holder.
- **Three kinds of role open at a door.** The four shelf roles built into Fleet (builder, checker, researcher, lead) open
  as they are. A role formed here opens at once. An imported role opens once the owner has confirmed its rights
  (`POST /api/k15/freigabe` on the position that carries it; a role with no rights has nothing to confirm); until
  then the door refuses it.
- **A role keeps its packs.** It reads them from the receiver's shelf, also when the receiver's library has them
  already; so does every pack of an imported file: a seat from it reads them in any folder, with the hash the file
  carried. The role stays with a seat through succession on every harness (a harness without Fleet's system prompt
  reads its start text in the brief).
- **A position carries its role.** A seat the owner opens from a position of an imported constellation carries the
  role of that position once its rights are confirmed, so its address works; the owner's open door also takes `role`
  (a role id) for a role formed or confirmed here.
- **The start says who formed the role.** Its start text opens with `FLEET ROLE (<id>, author: the session in slot
  N) — <name>`; at a position start the role brings the text, and the profile's purpose is left out when it is the
  same. The first message of a seat a session opened says which door opened it and by whom.
- **A misspelt key is refused, not dropped.** `POST /api/self/roles` and `POST /api/self/seats/open` answer 400 for a
  key they do not read and name the keys they do, so `bundle` instead of `rights` does not form a role without its
  rights.
