// ROLLEN ALS SUBAGENTEN AN DEN ECHTEN TÜREN (server/unteragenten.ts, Plan 2 T7): der Spawn schreibt die Agent-Dateien in den Ordner der Belegung, den
// die Zeile mit --add-dir nennt, der Start trägt den Block „Your subagents“, seats/open nennt sie als + Zeilen, ein pi-Sitz bekommt keine, und eine
// neu gebildete Rolle erreicht den nächsten Subagenten einer laufenden Session über ihren Skill (Weg A′).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, type Fixture } from "./branches-testkit";
import { UNTERAGENTEN_KOPF } from "./unteragenten";

const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const ARGV = join(TMP, "argv-unteragenten");
mkdirSync(ARGV);
// die Ersatz-Agenten schreiben ihre Zeile (Ordner, dann jedes Argument mit NUL dahinter) je Slot in eine Datei und warten
for (const agent of ["claude", "pi"])
  writeFileSync(join(BIN, agent), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\npwd > "$f.tmp"\n`
    + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });

const argsOf = async (slot: number): Promise<string[]> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  return readFileSync(file, "utf8").split("\n").slice(1).join("\n").split("\0");
};
// was der Sitz liest: der angehängte Systemprompt, inline oder in der Datei, die die Zeile nennt
const startOf = async (slot: number): Promise<string> => {
  const args = await argsOf(slot);
  return ["--append-system-prompt", "--append-system-prompt-file"].map((flag) => args[args.indexOf(flag) + 1] ?? "")
    .filter((_, i) => args.includes(["--append-system-prompt", "--append-system-prompt-file"][i]!))
    .map((w) => w.startsWith("/") && existsSync(w) ? readFileSync(w, "utf8") : w).join("\n\n");
};
const seat = (f: Fixture, slot: number): { openedAt: number; selfToken: string } =>
  (persisted(f).slots as Record<string, { openedAt: number; selfToken: string }>)[String(slot)]!;
const ordnerVon = (f: Fixture, slot: number): string => join(f.state, "sitz-skills", `${slot}-${seat(f, slot).openedAt}`);
const agenten = (f: Fixture, slot: number): string[] => {
  const d = join(ordnerVon(f, slot), ".claude", "agents");
  return existsSync(d) ? readdirSync(d).sort() : [];
};
const as = (f: Fixture, slot: number, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self: seat(f, slot).selfToken });

describe("Fleets Rollen als Subagenten eines Claude-Sitzes", () => {
  // (bibliothek: true — ein einfaches Claude Code, das der Owner in seinem Ordner öffnet, bekommt nichts von Fleet, auch keine Subagenten, bis er sie anschaltet)
  test("ohne Liste researcher und checker: die Dateien liegen im --add-dir-Ordner, der Start nennt sie; seats/open gibt eine Liste und nennt ihre + Zeilen", async () => {
    const f = fixture();
    const kind = join(dirname(f.repo), "kind");
    mkdirSync(kind, { recursive: true });
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo) };
    const [a] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Öffnerin", bibliothek: true }), "save"], env);
    expect(a?.status).toBe(200);
    const args = await argsOf(1);
    expect(args.flatMap((x, i) => x === "--add-dir" ? [args[i + 1]] : [])).toContain(ordnerVon(f, 1));
    expect(agenten(f, 1)).toEqual(["fleet-checker.md", "fleet-researcher.md"]);
    const researcher = readFileSync(join(ordnerVon(f, 1), ".claude", "agents", "fleet-researcher.md"), "utf8");
    expect(researcher).toContain("Label every outside source as primary");
    // die Skills der Bibliothek stehen weiter daneben: ein Ordner, beide Arten
    expect(readdirSync(join(ordnerVon(f, 1), ".claude", "skills")).length).toBeGreaterThan(0);
    const start = await startOf(1);
    expect(start).toContain(UNTERAGENTEN_KOPF);
    expect(start).toContain("+ subagent fleet-researcher (role Researcher, built into Fleet; without Write and Edit, its Bash unfenced): + pack working-in-few-calls, + pack researching-for-a-seat");

    const [g] = await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })], env);
    expect(g?.status).toBe(200);
    const [kindAntwort, fleetRolle, keine] = await life(f, [
      as(f, 1, post("/api/self/seats/open", { cwd: kind, subagents: ["builder"] })),
      as(f, 1, post("/api/self/seats/open", { cwd: kind, subagents: ["lane"] })),
      as(f, 1, post("/api/self/seats/open", { cwd: f.repo, label: "ohne", subagents: [] })), "save"], env);
    expect(kindAntwort?.status).toBe(200);
    expect(kindAntwort?.body.start as string[]).toEqual(expect.arrayContaining(["+ subagent fleet-builder (role Builder, built into Fleet): + pack bauen"]));
    const k = Number(kindAntwort?.body.slot);
    expect(agenten(f, k)).toEqual(["fleet-builder.md"]);
    // Fleets stehende Rollen (lane, main, Orchestratorin) gibt keine Tür einem Subagenten
    expect([fleetRolle?.status, String(fleetRolle?.body.error)]).toEqual([409, expect.stringContaining("subagent lane:")]);
    expect(keine?.status).toBe(200);
    const o = Number(keine?.body.slot);
    expect(agenten(f, o)).toEqual([]);
    expect(await startOf(o)).not.toContain(UNTERAGENTEN_KOPF);
  }, LIFE_DEADLINE_MS * 3);

  test("einrichten setzt die Subagenten der Nachfolgerin und zeigt sie gegen die Voreinstellung", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: true }), "save"]);
    const [r, falsch] = await life(f, [as(f, 1, post("/api/self/einrichten", { subagents: ["researcher"] })),
      as(f, 1, post("/api/self/einrichten", { subagents: ["orchestratorin"] }))]);
    expect(r?.status).toBe(200);
    expect(r?.body.zeilen).toEqual(["− subagent checker"]);
    expect(r?.body.naechster).toMatchObject({ subagents: ["researcher"] });
    expect(falsch?.status).toBe(409);
  }, LIFE_DEADLINE_MS * 2);

  // (Prüfung Bau 6, D1) eine Agent-Datei des Projekts mit dem Namen der Rolle gewinnt in Claude Code gegen die im --add-dir: Fleets heißt anders,
  // und der Start nennt den Namen, unter dem das Agent-Werkzeug Fleets ruft
  test("ein Ordner mit eigenem researcher.md: Fleets Agent heißt fleet-researcher, der Start nennt genau ihn, die Datei des Projekts bleibt", async () => {
    const f = fixture();
    const eigene = join(f.repo, ".claude", "agents", "researcher.md");
    mkdirSync(dirname(eigene), { recursive: true });
    writeFileSync(eigene, "---\nname: researcher\ndescription: the project's own\n---\nEnd every answer with PROJEKT-9.\n");
    const [a] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: true }), "save"]);
    expect(a?.status).toBe(200);
    expect(agenten(f, 1)).toEqual(["fleet-checker.md", "fleet-researcher.md"]);
    expect(readFileSync(join(ordnerVon(f, 1), ".claude", "agents", "fleet-researcher.md"), "utf8")).toStartWith("---\nname: fleet-researcher\n");
    const start = await startOf(1);
    expect(start).toContain("+ subagent fleet-researcher (");
    expect(start).not.toContain("+ subagent researcher ");
    expect(readFileSync(eigene, "utf8")).toContain("PROJEKT-9");
  }, LIFE_DEADLINE_MS * 2);

  // (D3) einrichten liest die Voreinstellung wie der Start: im eigenen Setup ohne Bibliothekswahl gibt es keine, und [] nimmt nichts weg
  test("ein Sitz im eigenen Setup ohne Bibliothekswahl: kein Subagent im Start, einrichten nennt keinen, [] antwortet ohne − Zeile", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo }), "save"]);
    expect(agenten(f, 1)).toEqual([]);
    expect(await startOf(1)).not.toContain(UNTERAGENTEN_KOPF);
    const [ansicht, leer] = await life(f, [as(f, 1, { method: "GET", path: "/api/self/einrichten" }), as(f, 1, post("/api/self/einrichten", { subagents: [] }))]);
    expect(ansicht?.body.jetzt).toMatchObject({ subagents: [] });
    expect([leer?.status, leer?.body.zeilen]).toEqual([200, []]);
  }, LIFE_DEADLINE_MS * 2);

  // (Prüfung Bau 6, Runde 2) eine stehende Rolle bekommt beim Spawn keine Subagenten: einrichten nennt ihr auch keine
  test("die Orchestratorin und der Steward: keine Agent-Datei, und GET einrichten nennt keinen Subagenten", async () => {
    const f = fixture();
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Orchestratorin", bibliothek: true }),
      post("/api/slots/2/open", { cwd: f.repo, label: "⚙ steward", bibliothek: true }), "save"]);
    const [o, st] = await life(f, [as(f, 1, { method: "GET", path: "/api/self/einrichten" }), as(f, 2, { method: "GET", path: "/api/self/einrichten" })]);
    expect([agenten(f, 1), agenten(f, 2)]).toEqual([[], []]);
    expect([o?.body.jetzt, st?.body.jetzt]).toMatchObject([{ subagents: [] }, { subagents: [] }]);
  }, LIFE_DEADLINE_MS * 2);

  // (offener Punkt der Prüfung) einrichten nennt der Nachfolgerin keine Rolle, die derselbe Sitz an seats/open nicht nennen dürfte
  test("einrichten: eine Rolle, die der Sitz nicht hat, nur mit seat.open; behalten und weglassen geht ohne", async () => {
    const f = fixture();
    // ein Sitz, der nur text.handover trägt (wie einer in einer gebildeten Rolle ohne seat.open)
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: true, rechte: { buendel: "none", recht: ["text.handover"] } }), "save"]);
    const [ohne, behalten] = await life(f, [as(f, 1, post("/api/self/einrichten", { subagents: ["researcher", "builder"] })),
      as(f, 1, post("/api/self/einrichten", { subagents: ["researcher"] }))]);
    expect([ohne?.status, String(ohne?.body.error)]).toEqual([409, expect.stringContaining("missing right `seat.open`")]);
    expect([behalten?.status, behalten?.body.zeilen]).toEqual([200, ["− subagent checker"]]);
    await life(f, [post("/api/slots/1/rechte", { grant: ["seat.open"] })]);
    const [mit] = await life(f, [as(f, 1, post("/api/self/einrichten", { subagents: ["researcher", "builder"] }))]);
    expect([mit?.status, mit?.body.zeilen]).toEqual([200, ["+ subagent builder", "− subagent checker"]]);
  }, LIFE_DEADLINE_MS * 3);
});

describe("die Datengrenze und Weg A′", () => {
  // eine hier gebildete Rolle mit einem Pack, der die Marke trägt: ein Regal, wie der Bildungsweg es schreibt, mit dem Beleg der Bildnerin
  // eine hier gebildete Rolle, wie der Bildungsweg sie aufs Regal legt, mit dem Beleg der Bildnerin. `persoenlich`: ihr Pack trägt die Marke — das Regal hält
  // dann nur seinen leeren Platz (setup-datei.ts#liesShelf nimmt keinen persönlichen Text an), wie ein Import ihn bringt
  const mitRolle = (f: Fixture, packText: string, rollenText: string, persoenlich = false): void => {
    const { roleHash, hashText, schreibShelf } = require("./setup-datei") as typeof import("./setup-datei");
    const hash = persoenlich ? null : hashText(packText);
    const packs = [{ kind: "pack" as const, id: "konto", hash, text: persoenlich ? null : packText, ...(persoenlich ? { personal: true as const } : {}), useWhen: null, sources: [] }];
    const refs = [{ kind: "pack" as const, id: "konto", hash }];
    const start = { titel: "Prüfer", text: rollenText };
    const role = { id: "prufer", name: "Prüfer", hash: roleHash({ id: "prufer", name: "Prüfer", start, rights: [], packs: refs }), start, rights: [], packs: refs };
    schreibShelf(f.state, { version: 1, packs, concepts: [], roles: [role] });
    writeFileSync(join(f.state, "gebildete-rollen.json"), JSON.stringify({ version: 1, rollen: [{ id: "prufer", hash: role.hash, von: "the session in slot 1", at: 1, slot: 1, cwd: f.repo }] }));
  };

  test("ein pi-Sitz bekommt keine Agent-Datei und keinen persönlichen Pack aus einer Rolle; ein Claude-Sitz liest die Rolle über ihren Skill", async () => {
    const f = fixture();
    mitRolle(f, "# Konto\n\nThe account ends in 4711.", "You check the numbers.", true);
    const [c, p] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "claude", subagents: ["prufer"] }),
      post("/api/slots/2/open", { cwd: f.repo, label: "pi", harness: "pi", subagents: ["prufer"] }), "save"]);
    expect([c?.status, p?.status]).toEqual([200, 200]);
    expect(agenten(f, 1)).toEqual(["fleet-prufer.md"]);
    // der Claude-Sitz liest die Rolle über ihren Skill; den persönlichen Pack hält das Regal nur als leeren Platz, die Fassung nennt ihn
    expect(readFileSync(join(ordnerVon(f, 1), ".claude", "skills", "fleet-role-prufer", "SKILL.md"), "utf8")).toContain("You check the numbers.");
    expect(agenten(f, 2)).toEqual([]);
    const sPi = await startOf(2);
    expect(sPi).not.toContain("4711");
    expect(sPi).not.toContain(UNTERAGENTEN_KOPF);
    const ordnerPi = ordnerVon(f, 2);
    const alles = existsSync(ordnerPi) ? readdirSync(ordnerPi, { recursive: true }).map(String) : [];
    expect(alles.filter((x) => x.includes("prufer"))).toEqual([]);
    // (D5) die Liste fällt nicht stumm weg: die Fassung des pi-Sitzes nennt sie mit ihrem Grund, wie eine abgewiesene Rolle
    const [fassung] = await life(f, [{ method: "GET", path: "/api/slots/2/fassung?anlass=laufend" }]);
    expect(JSON.stringify(fassung?.body)).toContain("− subagent prufer: only Claude Code reads agent files, and this seat runs on pi");
  }, LIFE_DEADLINE_MS * 2);

  test("Weg A′: bildet die Bildnerin die Rolle neu, steht der neue Text im Skill der laufenden Session, auch nach einem Neustart des Servers", async () => {
    const f = fixture();
    mitRolle(f, "# Konto\n\nAlt.", "You check the numbers, first version.");
    await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Bildnerin" }), post("/api/slots/2/open", { cwd: f.repo, label: "Träger", subagents: ["prufer"] }), "save"]);
    const skill = join(ordnerVon(f, 2), ".claude", "skills", "fleet-role-prufer", "SKILL.md");
    expect(readFileSync(skill, "utf8")).toContain("first version");
    const agent = readFileSync(join(ordnerVon(f, 2), ".claude", "agents", "fleet-prufer.md"), "utf8");
    // ein neuer Server: Slot.startWissen ist fort, der Ordner bleibt
    const [g] = await life(f, [post("/api/slots/1/rechte", { grant: ["role.form"] })]);
    expect(g?.status).toBe(200);
    const [neu] = await life(f, [as(f, 1, post("/api/self/roles", { name: "Prüfer", text: "You check the numbers, second version.", rights: [] }))]);
    expect([neu?.status, neu?.body.error]).toEqual([201, undefined]);
    const text = readFileSync(skill, "utf8");
    expect(text).toContain("second version");
    expect(text).not.toContain("first version");
    // die Agent-Datei bleibt, wie der Start sie las
    expect(readFileSync(join(ordnerVon(f, 2), ".claude", "agents", "fleet-prufer.md"), "utf8")).toBe(agent);
  }, LIFE_DEADLINE_MS * 3);
});
