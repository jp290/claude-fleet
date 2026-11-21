// DER FREMDE AGENT KENNT SEINE TÜREN (F3, Owner 24.10.: „[Zitat entfernt]“): ein Sitz in einem Ordner ohne Fleet bekommt mit seinem Self-Token auch die Zeile, die sagt, was das Token
// öffnet — den Tür-Pack als Skill, den Text erst beim Aufruf — und `setting-up-agents` und das Systemkonzept lassen sich dort wählen.
// Wie server/sitz-wissen.test.ts: die Panes starten ein Ersatz-`claude`, das seine Argumente in eine Datei schreibt; der Start, den der
// Test liest, ist die Zeile, die tmux wirklich ausgeführt hat.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sectionAt } from "../context-sections";
import { type Answer, branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, sh } from "./branches-testkit";
import { SEAT_START_HEAD, SKILL_OEFFNEN } from "./sitz-wissen";

const ROOT = realpathSync(join(import.meta.dir, ".."));
const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
// ein Sitz in Fleets Repo sitzt in einem verknüpften Worktree von Fleet, der nur für diesen Test existiert
const FLEET_WT = join(realpathSync(mkdtempSync(join(tmpdir(), "tueren-wissen-"))), "fleet-wt");
const FLEET_WT_BRANCH = `test/tueren-wissen-${process.pid}-${Date.now()}`;
sh(ROOT, "worktree", "add", "-q", "-b", FLEET_WT_BRANCH, FLEET_WT, "HEAD");
afterAll(() => {
  Bun.spawnSync(["git", "-C", ROOT, "worktree", "remove", "--force", FLEET_WT]);
  Bun.spawnSync(["git", "-C", ROOT, "branch", "-D", FLEET_WT_BRANCH]);
  rmSync(join(FLEET_WT, ".."), { recursive: true, force: true });
  cleanup();
});
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\npwd > "$f.tmp"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f.tmp"; done\nmv "$f.tmp" "$f"\nexec sleep 600\n`, { mode: 0o755 });

interface RegisterPack { id: string; useWhen: string; triggers: string[]; personal?: boolean; sources: { path: string; anchor: string }[] }
const register = JSON.parse(sh(ROOT, "show", "HEAD:.fleet/context-packs.json")) as RegisterPack[];
const pack = (id: string): RegisterPack => register.find((p) => p.id === id)!;
const textOf = (id: string): string => pack(id).sources.map((s) =>
  sectionAt(Bun.spawnSync(["git", "-C", ROOT, "show", `HEAD:${s.path}`]).stdout.toString(), s.path, s.anchor) ?? "").join("\n");

const startOf = async (slot: number): Promise<{ appended: string; addDirs: string[] }> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !existsSync(file); i++) await Bun.sleep(50);
  const [, ...rest] = readFileSync(file, "utf8").split("\n");
  const args = rest.join("\n").split("\0");
  const at = args.indexOf("--append-system-prompt"), datei = args.indexOf("--append-system-prompt-file");
  return { appended: [at >= 0 ? args[at + 1]! : "", datei >= 0 ? readFileSync(args[datei + 1]!, "utf8") : ""].filter(Boolean).join("\n\n"),
    addDirs: args.flatMap((arg, i) => arg === "--add-dir" ? [args[i + 1]!] : []) };
};
const skillsIn = (dirs: string[]): Map<string, string> => new Map(dirs.flatMap((dir) => {
  const root = join(dir, ".claude", "skills");
  return existsSync(root) ? readdirSync(root).map((name) => [name, readFileSync(join(root, name, "SKILL.md"), "utf8")] as const) : [];
}));
const tokenOf = (f: ReturnType<typeof fixture>, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const borrow = (self: string, id: string) => ({ ...get(`/api/self/context/${id}`), token: null, self });
type Abschnitt = { id: string; quelle: string | null; text: string | null; grund?: string };
const wissenOf = (a: Answer | undefined): Abschnitt[] =>
  ((a?.body.teile as { id: string; abschnitte: Abschnitt[] }[] | undefined) ?? [])
    .find((t) => t.id === "liest")?.abschnitte.filter((x) => x.id === "wissen") ?? [];

// ein Ordner ohne Fleet: ein eigenes git-Repo, also ein Sitz im eigenen Setup
const fremd = (name: string): string => {
  const dir = join(TMP, name);
  mkdirSync(dir);
  sh(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README"), "anderes Repo\n");
  sh(dir, "add", "README");
  sh(dir, "commit", "-q", "-m", "start");
  return dir;
};

describe("das Wissen, das jeder Ordner wählen kann", () => {
  test("setting-up-agents und das Systemkonzept: in einem fremden Ordner wählbar und ausleihbar, in Fleets Repo weiter von selbst", () => {
    for (const id of ["setting-up-agents", "system-concept"]) {
      expect(pack(id).triggers).toContain("seat-choice");
      expect(pack(id).triggers).not.toContain("seat-start-any-repo");
    }
    expect(pack("fleet-doors").triggers).toEqual(["seat-choice"]);
  });

  test("bibliothek: [setting-up-agents] in einem fremden Ordner: der Text steht im Start; ausleihen geht; in Fleets Repo kommt das Pack ohne Wahl als Skill", async () => {
    const f = fixture();
    const fremder = fremd("wahl-ordner");
    const [offen, unbekannt, imFleet] = await life(f, [post("/api/slots/10/open", { cwd: fremder, bibliothek: [{ id: "setting-up-agents", way: "start" }, { id: "system-concept", way: "start" }] }),
      post("/api/slots/11/open", { cwd: fremder, bibliothek: ["kein-solcher-pack"] }), post("/api/slots/12/open", { cwd: FLEET_WT }), "save"]);
    expect([offen?.status, offen?.body.error]).toEqual([200, undefined]);
    expect(unbekannt?.status).toBe(400);
    const start = await startOf(10);
    expect(start.appended).toContain(textOf("setting-up-agents"));
    expect(start.appended).toContain(textOf("system-concept"));
    // ausgewählt heißt: diese Packs wörtlich im Start, und bei einem einfachen Start vom Owner nichts sonst (server.ts#tuerenZeile); die Tür-Zeile kommt bei einem Sitz, den eine Session öffnet (unten)
    expect([...skillsIn(start.addDirs).keys()]).toEqual([]);
    // in Fleets Repo kommt setting-up-agents ohne Wahl als Skill, wie bisher (seat-start); das Systemkonzept trägt nur noch seat-choice
    // (Strang E, Befund 3) und kommt dort nur auf Wahl — wie jeder Stein im Fenster, über die Ausleih-Tür immer (unten)
    expect(imFleet?.status).toBe(200);
    const imFleetSkills = skillsIn((await startOf(12)).addDirs);
    expect(imFleetSkills.get("setting-up-agents")?.endsWith(textOf("setting-up-agents"))).toBe(true);
    expect(imFleetSkills.has("system-concept")).toBe(false);
    // ...building-an-agent comes only by choice since Strang 1b (no seat read it in a week): neither a skill nor word for word without one;
    // the succession line under its rights still names the bodies and the moment
    expect(imFleetSkills.has("building-an-agent")).toBe(false);
    expect((await startOf(12)).appended).not.toContain("--- building-an-agent ");
    expect((await startOf(12)).appended).toContain('POST /api/self/einrichten {"purpose": "<sentences>", "packs": ["<ids>"]}');
    expect((await startOf(12)).appended).toContain("only when your work is at a good point, never in the middle of a request");
    const [leih, leih2] = await life(f, [borrow(tokenOf(f, 10), "setting-up-agents"), borrow(tokenOf(f, 10), "system-concept")]);
    expect([leih?.status, leih2?.status]).toEqual([200, 200]);
    expect((leih?.body.sources as { content: string }[]).map((s) => s.content).join("\n")).toBe(textOf("setting-up-agents"));
  }, LIFE_DEADLINE_MS * 3);

  // planning-with-the-owner is personal and came by itself until Strang 1b: a seat that read it then borrows it now (Prüferin D4); a seat in a
  // foreign folder never had it and still gets the refusal; a seat whose list leaves it out does too
  test("ein persönlicher Pack, der bis Strang 1b von selbst kam, bleibt einem Standardsitz in Fleets Repo ausleihbar, wie vorher", async () => {
    const f = fixture();
    expect(pack("planning-with-the-owner").personal).toBe(true);
    await life(f, [post("/api/slots/13/open", { cwd: FLEET_WT }), post("/api/slots/14/open", { cwd: fremd("persoenlich-ordner"), bibliothek: true }),
      post("/api/slots/15/open", { cwd: FLEET_WT, bibliothek: ["fleet-doors"] }), "save"]);
    const [fleet, fremder, liste] = await life(f, [13, 14, 15].map((n) => borrow(tokenOf(f, n), "planning-with-the-owner")));
    expect(fleet?.status).toBe(200);
    expect([fremder?.status, fremder?.body.refusal]).toEqual([409, "personal-not-named"]);
    expect([liste?.status, liste?.body.refusal]).toEqual([409, "personal-not-named"]);
  }, LIFE_DEADLINE_MS * 2);
});


describe("ein Sitz, den eine Session, eine Datei oder ein Agent öffnet, bekommt außerhalb von Fleets Repo die Tür-Zeile", () => {
  test("ein einfacher Start vom Owner bekommt nichts; ein Agent des Owners bekommt sie, und „Claude Code wie es ist“ bei seiner Kennung bleibt der einfache Start", async () => {
    const f = fixture();
    const fremder = fremd("einfach-ordner");
    const [plain, repo, gemacht, agent] = await life(f, [post("/api/slots/10/open", { cwd: fremder }), post("/api/slots/11/open", { cwd: fremder, agent: "repo" }),
      post("/api/agenten", { id: "mein", name: "Mein", wahlen: { effort: "low" } }), post("/api/slots/12/open", { cwd: fremder, agent: "mein" }), "save"]);
    expect([plain?.status, repo?.status, gemacht?.status, agent?.status]).toEqual([200, 200, 201, 200]);
    for (const slot of [10, 11]) {
      const s = await startOf(slot);
      expect([s.appended, [...skillsIn(s.addDirs).keys()]]).toEqual(["", []]);
    }
    const s12 = await startOf(12);
    expect(s12.appended).toContain(SEAT_START_HEAD);
    expect([...skillsIn(s12.addDirs).keys()].sort()).toEqual(["fleet-doors"]);
  }, LIFE_DEADLINE_MS * 2);
  // Prüferin 3c, D1: the probe that moved building-an-agent into the skills gave every condition the succession line; a start without it keeps the box
  // ...building-an-agent comes only by choice since Strang 1b; chosen without a way it keeps the way of the box (sitz-wissen.ts#FRUEHER_VON_SELBST)
  test("ein einfacher Start, der building-an-agent wählt, hat keine Nachfolge-Zeile und trägt ihn darum wörtlich", async () => {
    const f = fixture();
    const [an] = await life(f, [post("/api/slots/10/open", { cwd: fremd("bibliothek-an"), bibliothek: ["building-an-agent"] }), "save"]);
    expect(an?.status).toBe(200);
    const s10 = await startOf(10);
    expect(s10.appended).not.toContain("FLEET SUCCESSION:");
    expect(s10.appended).toContain("--- building-an-agent ");
    expect(skillsIn(s10.addDirs).has("building-an-agent")).toBe(false);
  }, LIFE_DEADLINE_MS * 2);
  test("ohne Wahl: eine Skill-Zeile, der Text erst beim Aufruf; mit Wahl von fleet-doors im Start; mit einer anderen Liste oder false trotzdem beide Zeilen: sie gehören dem Token, nicht der Wahl", async () => {
    const f = fixture();
    const fremder = fremd("tueren-ordner");
    // die Öffnerin: ihr Pass reitet neben dem Bearer des Owners mit (server.ts#openerOf), wie an der Tür einer Session
    const [oeffnerin] = await life(f, [post("/api/slots/9/open", { cwd: fremd("oeffnerin-ordner") }), "save"]);
    expect(oeffnerin?.status).toBe(200);
    const self = tokenOf(f, 9);
    const [ohne, gewaehlt, liste, aus] = await life(f, [{ ...post("/api/slots/10/open", { cwd: fremder }), self },
      { ...post("/api/slots/11/open", { cwd: fremder, bibliothek: [{ id: "fleet-doors", way: "start" }] }), self },
      { ...post("/api/slots/12/open", { cwd: fremder, bibliothek: [{ id: "setting-up-agents", way: "start" }] }), self }, { ...post("/api/slots/13/open", { cwd: fremder, bibliothek: false }), self },
      "save"]);
    expect([ohne?.status, gewaehlt?.status, liste?.status, aus?.status]).toEqual([200, 200, 200, 200]);
    const [s10, s11, s12, s13] = [await startOf(10), await startOf(11), await startOf(12), await startOf(13)];

    // ohne Wahl: der Kopf nennt den Tür-Kern als Skill, der Text steht nicht im Start, setting-up-agents kommt erst beim Öffnen eines Sitzes
    expect(s10.appended).toContain(SEAT_START_HEAD);
    expect(s10.appended).toContain(`As skills: fleet-doors. ${SKILL_OEFFNEN}`);
    expect(s10.appended).not.toContain(textOf("fleet-doors"));
    const datei = skillsIn(s10.addDirs).get("fleet-doors")!;
    expect(datei.startsWith(`---\nname: fleet-doors\ndescription: ${JSON.stringify(pack("fleet-doors").useWhen)}\n---\n`)).toBe(true);
    expect(datei.endsWith(textOf("fleet-doors"))).toBe(true);
    expect([...skillsIn(s10.addDirs).keys()].sort()).toEqual(["fleet-doors"]);

    // gewählt: wörtlich im Start, nicht zusätzlich als Skill
    expect(s11.appended).toContain(textOf("fleet-doors"));
    expect([...skillsIn(s11.addDirs).keys()]).toEqual([]);
    // eine Liste ohne ihn: der gewählte Pack im Start, `fleet-doors` als Skill-Zeile, der Text erst beim Aufruf
    expect(s12.appended).toContain(textOf("setting-up-agents"));
    expect(s12.appended).not.toContain(textOf("fleet-doors"));
    expect([...skillsIn(s12.addDirs).keys()]).toEqual(["fleet-doors"]);
    // false: keine Bibliothek, aber die Tür-Zeile als Skill
    expect(s13.appended.includes(SEAT_START_HEAD)).toBe(true);
    expect(s13.appended).not.toContain(textOf("fleet-doors"));
    expect([...skillsIn(s13.addDirs).keys()].sort()).toEqual(["fleet-doors"]);

    // die Fassung des Sitzes zeigt die Zeile mit ihrer Quelle, und die Ausleihe liefert den Text
    const [fassung, leih] = await life(f, [get("/api/slots/10/fassung?anlass=laufend"), borrow(tokenOf(f, 10), "fleet-doors")]);
    const zeile = wissenOf(fassung).find((a) => a.text === `- fleet-doors: ${pack("fleet-doors").useWhen}`);
    expect(zeile?.quelle?.split("\n")[0]).toBe(`${s10.addDirs[0]}/.claude/skills/fleet-doors/SKILL.md`);
    expect(zeile?.grund).toContain("Skill");
    expect(leih?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 3);
});

describe("der Start nennt die Server-Rechte des Sitzes", () => {
  test("die Zeile FLEET SERVER RIGHTS steht in Fleets Repo und im fremden Ordner bei einem Recht, das der Owner an der Tür gibt, und ist die der Fassung; ein einfacher Sitz ohne Recht bekommt nichts; die Sendetür nur, wer jemanden hat", async () => {
    const f = fixture();
    const fremder = fremd("rechte-ordner");
    const [frei, mit, imFleet, ohneBib] = await life(f, [post("/api/slots/10/open", { cwd: fremder }),
      post("/api/slots/11/open", { cwd: fremder, rechte: { recht: ["role.form"] } }), post("/api/slots/12/open", { cwd: FLEET_WT }),
      post("/api/slots/13/open", { cwd: fremder, bibliothek: false }), "save"]);
    expect([frei?.status, mit?.status, imFleet?.status, ohneBib?.status]).toEqual([200, 200, 200, 200]);
    const [fassung10, fassung11] = await life(f, [get("/api/slots/10/fassung?anlass=laufend"), get("/api/slots/11/fassung?anlass=laufend")]);
    const zeileDerFassung = (a: Answer | undefined): string => {
      const darf = ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[]).find((t) => t.id === "darf")?.abschnitte
        .find((x) => x.id === "darf")?.text ?? "").split("\n")[0]!;
      expect(darf).toStartWith("FLEET SERVER RIGHTS (checked at Fleet's doors):");
      return darf;
    };
    // der Start mit einem Recht trägt genau die Zeile, die die Fassung nennt; „plus what you switch on“
    expect((await startOf(11)).appended).toContain(zeileDerFassung(fassung11));
    expect((await startOf(11)).appended).toContain("role.form — ");
    // ...und unter ihr die Tür, mit der der Sitz berichtet, und wem (Schritt 3, Leserprobe; Orchestratorin 00000000): nur ein Sitz, der jemanden
    // hat. Der eigene Agent der Person mit nur einem Recht liest seine Rechte und nichts mehr; ein Fleet-Sitz berichtet der Person in seiner
    // Pane und erreicht die Orchestratorin; ein Sitz, den ein Sitz öffnete, berichtet ihm, mit seinem Slot. Im Start und in der Fassung dieselbe Zeile
    const darfText = (a: Answer | undefined): string => (a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[])
      .find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === "darf")?.text ?? "";
    expect(darfText(fassung11)).not.toContain("/api/self/messages");
    expect((await startOf(11)).appended).not.toContain("/api/self/messages");
    expect((await startOf(11)).appended).not.toContain("FLEET SUCCESSION");
    // ...a folder under the seat root (FLEET_SELF_SEAT_ROOT), as a seat opens one
    const kindOrdner = join(TMP, "home", "rechte-kind");
    mkdirSync(kindOrdner, { recursive: true });
    const [kind] = await life(f, [{ ...post("/api/self/seats/open", { cwd: kindOrdner }), token: null, self: tokenOf(f, 10) }, "save"]);
    expect([kind?.status, kind?.body.error]).toEqual([200, undefined]);
    const kindSlot = Number(kind?.body.slot);
    const [fassung12, fassungKind] = await life(f, [get("/api/slots/12/fassung?anlass=laufend"), get(`/api/slots/${kindSlot}/fassung?anlass=laufend`)]);
    const postfach12 = darfText(fassung12).split("\n")[1] ?? "", postfachKind = darfText(fassungKind).split("\n")[1] ?? "";
    expect(postfach12).toContain("POST /api/self/messages");
    expect(postfach12).toContain("you report to the person in your pane");
    expect(postfach12).toContain('{"kind": "role", "role": "orchestrator"}');
    expect((await startOf(12)).appended).toContain(postfach12);
    expect(postfachKind).toContain("you report to the seat that opened you, slot 10");
    expect(postfachKind).toContain('{"kind": "session", "slot": 10}');
    expect((await startOf(kindSlot)).appended).toContain(postfachKind);
    // ...und die Türen, mit denen er seiner Nachfolgerin sein Setup gibt und übergibt (dieselben, die building-an-agent nennt), auch wenn
    // der Pack nur als Skill kommt: Leserprobe 08.11., ohne die Zeile verlor ein Leser handover und succeed
    const nachfolge = darfText(fassungKind).split("\n")[2] ?? "";
    for (const tuer of ["/api/self/packs", "/api/self/einrichten", "/api/self/handover", "/api/self/succeed"]) expect(nachfolge).toContain(tuer);
    expect((await startOf(kindSlot)).appended).toContain(nachfolge);
    // ein einfacher Sitz mit nichts angeschaltet: kein Text von Fleet, die Fassung nennt seine Rechte trotzdem
    zeileDerFassung(fassung10);
    expect((await startOf(10)).appended).not.toContain("FLEET SERVER RIGHTS");
    expect((await startOf(10)).appended).not.toContain("/api/self/messages");
    expect((await startOf(13)).appended).not.toContain("FLEET SERVER RIGHTS");
    expect((await startOf(12)).appended).toContain("FLEET SERVER RIGHTS (checked at Fleet's doors):");
    // der Zaun gehört nicht in den Start: er ist die Auskunft der Fassung, was Fleet NICHT setzt
    expect((await startOf(10)).appended).not.toContain("FLEET'S FENCE");
  }, LIFE_DEADLINE_MS * 3);

  // Prüfer 3b, D8: die Zeile nannte den Slot der Öffnerin auch, als sie beendet war und ein Fremder ihren Platz hatte; die Sendetür stellte
  // ihm den Bericht zu. Jetzt nennt sie die lebende Öffnerin nach ihrer Linie: ihre Nachfolgerin ja, ein Fremder im selben Platz nicht
  test("die Postfach-Zeile nennt die Nachfolgerin der Öffnerin, aber nie einen Fremden, der nach ihrem Ende in ihrem Platz sitzt", async () => {
    const f = fixture();
    const quick = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };
    const kindOrdner = join(TMP, "home", "d8-kind");
    mkdirSync(kindOrdner, { recursive: true });
    const [eltern] = await life(f, [post("/api/slots/10/open", { cwd: fremd("d8-eltern") }), "save"]);
    expect(eltern?.status).toBe(200);
    const [kind] = await life(f, [{ ...post("/api/self/seats/open", { cwd: kindOrdner }), token: null, self: tokenOf(f, 10) }, "save"]);
    expect([kind?.status, kind?.body.error]).toEqual([200, undefined]);
    const kindSlot = Number(kind?.body.slot);
    // die laufende Fassung hält, was der Start bekam; die Zeile, die jetzt gilt, liest die Nachfolgerin des Kindes in ihrem Start
    const nachfolgeDesKinds = async (): Promise<{ postfach: string; start: string }> => {
      rmSync(join(ARGV, `slot-${kindSlot}`), { force: true });
      const [n] = await life(f, [post(`/api/slots/${kindSlot}/succeed`, {}), "save"], quick);
      expect(n?.status).toBeLessThan(600);
      const start = (await startOf(kindSlot)).appended;
      const [a] = await life(f, [get(`/api/slots/${kindSlot}/fassung?anlass=laufend`)]);
      const postfach = ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[])
        .find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === "darf")?.text ?? "").split("\n")[1] ?? "";
      return { postfach, start };
    };
    // die Nachfolgerin der Öffnerin ist die Öffnerin (ihre Linie): das Kind berichtet weiter Platz 10
    const [nachfolge] = await life(f, [post("/api/slots/10/succeed", {}), "save"], quick);
    expect(nachfolge?.status).toBeLessThan(600);
    const vorher = await nachfolgeDesKinds();
    expect(vorher.postfach).toContain("you report to the seat that opened you, slot 10");
    expect(vorher.start).toContain(vorher.postfach);
    // die Öffnerin endet, ein fremder Sitz nimmt Platz 10: die nächste Nachfolgerin des Kindes nennt keinen Slot, sondern Person und Orchestratorin
    const [ende, fremderSitz] = await life(f, [post("/api/slots/10/kill", {}), post("/api/slots/10/open", { cwd: fremd("d8-fremd") }), "save"]);
    expect([ende?.status, fremderSitz?.status]).toEqual([200, 200]);
    const danach = await nachfolgeDesKinds();
    expect(danach.postfach).toStartWith("FLEET MAILBOX:");
    expect(danach.postfach).not.toContain("slot 10");
    expect(danach.postfach).toContain('{"kind": "role", "role": "orchestrator"}');
    expect(danach.start).toContain(danach.postfach);
    expect(danach.start).not.toContain('{"kind": "session", "slot": 10}');
  }, LIFE_DEADLINE_MS * 6);

  // Orchestratorin 00000000: die Rechte-Zeile erreicht die Orchestratorin in ihrer Start-Datei, wie sie einen freien Sitz erreicht, und die
  // Fassung nennt dieselbe Zeile; Postfach und Nachfolge nennt ihr eigener Vertrag, nicht diese Zeile
  test("die Orchestratorin liest ihre Rechte-Zeile in ihrem Start, dieselbe, die ihre Fassung nennt", async () => {
    const f = fixture();
    const [orch] = await life(f, [post("/api/slots/14/open", { cwd: FLEET_WT, label: "Orchestrator" }), "save"]);
    expect(orch?.status).toBe(200);
    const [fassung] = await life(f, [get("/api/slots/14/fassung?anlass=laufend")]);
    const darf = ((fassung?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[])
      .find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === "darf")?.text ?? "").split("\n");
    expect(darf[0]).toStartWith("FLEET SERVER RIGHTS (checked at Fleet's doors):");
    expect(darf[0]).toContain("Source: role orchestrator");
    const start = (await startOf(14)).appended;
    expect(start).toContain(darf[0]!);
    expect(start).not.toContain("FLEET MAILBOX:");
    expect(start).not.toContain("FLEET SUCCESSION:");
  }, LIFE_DEADLINE_MS * 3);
  // Prüferin 3c, D4: an Orchestratorin from an agent with a role of its own, outside Fleet's repo, starts from the agent's stones, not her own start.
  // The agent carries the Orchestrator role itself: a label that reads as the role opens only an agent that carries it (Mangel 190, step 6).
  test("eine Orchestratorin aus einem Agenten mit eigener Rolle im fremden Ordner liest dieselbe Rechte-Zeile wie ihre Fassung", async () => {
    const f = fixture();
    const [agent, orch] = await life(f, [post("/api/agenten", { id: "orchagent", name: "OrchAgent", wahlen: { rolle: "orchestratorin" } }),
      post("/api/slots/10/open", { cwd: fremd("orch-agent"), label: "Orchestrator", agent: "orchagent" }), "save"]);
    expect([agent?.status, orch?.status]).toEqual([201, 200]);
    const [fassung] = await life(f, [get("/api/slots/10/fassung?anlass=laufend")]);
    const darf = ((fassung?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[])
      .find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === "darf")?.text ?? "").split("\n");
    expect(darf[0]).toContain("Source: role orchestrator");
    const start = (await startOf(10)).appended;
    expect(start.split("FLEET SERVER RIGHTS").length - 1).toBe(1);
    expect(start).toContain(darf[0]!);
  }, LIFE_DEADLINE_MS * 3);
  // Prüferin 3c, D3: a lane's file keeps its founding, but its rights line says what holds at the spawn, as a free seat's does
  test("eine Lane liest nach einem Recht und einem Neustart die Rechte-Zeile, die jetzt gilt", async () => {
    const f = fixture();
    const [lane] = await life(f, [post("/api/slots/5/open-worktree", { repo: f.repo, branch: "rechte-lane" }), "save"]);
    expect(lane?.status).toBe(200);
    const datei = join(String(lane?.body.cwd), "AGENTS.override.md");
    const zeile = (): string => readFileSync(datei, "utf8").split("\n").find((l) => l.startsWith("FLEET SERVER RIGHTS")) ?? "";
    expect(zeile()).toContain("Source: role lane + 0 grant(s).");
    const [grant] = await life(f, [post("/api/slots/5/rechte", { grant: ["seat.open"] }), "save"]);
    expect(grant?.status).toBe(200);
    const [restart] = await life(f, [post("/api/slots/5/restart", {}), "save"]);
    expect(restart?.status).toBe(200);
    for (let i = 0; i < 100 && !zeile().includes("+ 1 grant(s)"); i++) await Bun.sleep(100);
    expect(zeile()).toContain("seat.open");
    expect(zeile()).toContain("Source: role lane + 1 grant(s).");
    expect(readFileSync(datei, "utf8").split("FLEET SERVER RIGHTS").length - 1).toBe(1);
  }, LIFE_DEADLINE_MS * 4);
});

describe("ein Sitz mit seat.open öffnet ein Kind und gibt ihm genau ein Pack und die Tür-Zeilen", () => {
  test("bibliothek: [setting-up-agents] an der Selbst-Tür: das Kind liest nur dieses Pack; eine unbekannte oder private Id ist 400; true heißt die Voreinstellung", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: join(f.repo, "..") };
    const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
    const kind = (name: string): string => { const d = join(f.repo, "..", name); mkdirSync(d, { recursive: true }); return d; };
    // der Ordner des Kindes: ein eigenes Repo, also ein eigenes Setup
    const ordner = kind("kind-ordner");
    sh(ordner, "init", "-q", "-b", "main");
    const [eltern] = await life(f, [post("/api/slots/1/open", { cwd: fremd("eltern-ordner") }), "save"], env);
    expect(eltern?.status).toBe(200);
    const self = tokenOf(f, 1);
    const [privat] = await life(f, [als(self, post("/api/self/packs", { id: "mein-privater-pack", useWhen: "Wenn ich ihn brauche.", text: "# Mein Pack\n\nNur für mich." }))], env);
    expect(privat?.status).toBe(200);
    const [eins, unbekannt, meinPack, voreinstellung] = await life(f, [
      als(self, post("/api/self/seats/open", { cwd: ordner, model: "claude-sonnet-5-5", effort: "high", bibliothek: [{ id: "setting-up-agents", way: "start" }] })),
      als(self, post("/api/self/seats/open", { cwd: ordner, bibliothek: ["kein-solcher-pack"] })),
      als(self, post("/api/self/seats/open", { cwd: ordner, bibliothek: ["mein-privater-pack"] })),
      als(self, post("/api/self/seats/open", { cwd: kind("kind-zwei"), bibliothek: true })), "save"], env);
    expect([eins?.status, eins?.body.error]).toEqual([200, undefined]);
    expect(unbekannt?.status).toBe(400);
    expect(String(unbekannt?.body.error)).toContain("no pack kein-solcher-pack");
    expect(meinPack?.status).toBe(400);
    expect(String(meinPack?.body.error)).toContain("mein-privater-pack");
    // das Kind liest genau dieses Pack wörtlich im Start, dazu `fleet-doors` als Skill-Zeile (der Text erst beim Aufruf): die Zeile gehört dem Token
    const start = await startOf(Number(eins?.body.slot));
    expect(start.appended).toContain(textOf("setting-up-agents"));
    expect(start.appended).not.toContain(textOf("fleet-doors"));
    expect([...skillsIn(start.addDirs).keys()]).toEqual(["fleet-doors"]);
    // `true` heißt an dieser Tür: die Voreinstellung, also die Tür-Zeile
    expect([voreinstellung?.status, voreinstellung?.body.error]).toEqual([200, undefined]);
    const vor = await startOf(Number(voreinstellung?.body.slot));
    expect([...skillsIn(vor.addDirs).keys()].sort()).toEqual(["fleet-doors"]);
  }, LIFE_DEADLINE_MS * 5);
  test("ein Kind in Fleets Baum trägt auf seiner Zeile den Modus der Rolle, nicht den seines Ordners: unter einer engeren Öffnerin startet es in ihrem, auch wenn der Ordner enger aussieht (Auftrag 8, B5)", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: join(FLEET_WT, "..") };
    mkdirSync(join(FLEET_WT, ".claude"), { recursive: true });
    const einstellung = join(FLEET_WT, ".claude/settings.local.json");
    writeFileSync(einstellung, JSON.stringify({ permissions: { defaultMode: "plan" } }));
    try {
      const [eltern] = await life(f, [post("/api/slots/1/open", { cwd: fremd("b5-fleet-eltern"), permissionMode: "dontAsk" }), "save"], env);
      expect(eltern?.status).toBe(200);
      const [kind] = await life(f, [{ ...post("/api/self/seats/open", { cwd: FLEET_WT, goal: "Lies." }), token: null, self: tokenOf(f, 1) }, "save"], env);
      expect([kind?.status, kind?.body.error]).toEqual([200, undefined]);
      expect((persisted(f).slots as Record<string, { permissionMode?: string | null }>)[String(kind?.body.slot)]?.permissionMode).toBe("dontAsk");
      // an der Branch-Tür ebenso: das Kind öffnet in seinem Repo, Fleets Baum, einen Branch, und auch dessen eigener Ordner sieht enger aus
      const zweig = `test/tueren-wissen-kind-${process.pid}`;
      const baum = join(FLEET_WT, "..", "kind-im-baum");
      sh(FLEET_WT, "worktree", "add", "-q", "-b", zweig, baum, "HEAD");
      try {
        writeFileSync(join(baum, ".claude/settings.local.json"), JSON.stringify({ permissions: { defaultMode: "plan" } }));
        const [neu] = await life(f, [post("/api/branches", { repo: FLEET_WT, name: "Kind im Baum", branch: zweig }), "save"], env);
        expect([neu?.status, neu?.body.error]).toEqual([200, undefined]);
        const [imZweig] = await life(f, [{ ...post("/api/self/branches/open", { branch: zweig, goal: "Lies." }), token: null, self: tokenOf(f, Number(kind?.body.slot)) }, "save"], env);
        expect([imZweig?.status, imZweig?.body.error]).toEqual([200, undefined]);
        expect((persisted(f).slots as Record<string, { permissionMode?: string | null }>)[String(imZweig?.body.slot)]?.permissionMode).toBe("dontAsk");
      } finally {
        Bun.spawnSync(["git", "-C", ROOT, "worktree", "remove", "--force", baum]);
        Bun.spawnSync(["git", "-C", ROOT, "branch", "-D", zweig]);
      }
    } finally { rmSync(einstellung, { force: true }); }
  }, LIFE_DEADLINE_MS * 4);
});

// DIE ÖFFNERIN SIEHT, WAS DAS KIND LIEST (Packs Teil 2, T4; Systemkonzept: „What you see is what starts“): die Antwort von seats/open nennt neben `plan`
// je Pack, den der Spawn in den Start des Kindes schrieb, eine + Zeile mit seinem Weg. Geprüft gegen die Zeile, die tmux wirklich ausführte.
describe("seats/open meldet den Start des Kindes neben plan", () => {
  const imStart = (appended: string): string[] => [...appended.matchAll(/^--- ([a-z0-9-]+)(?: \(| ---)/gm)].map((m) => m[1]!);
  const zeilenAus = async (slot: number): Promise<string[]> => {
    const start = await startOf(slot);
    // ...und je Subagent die + Zeile, die der Block „Your subagents“ im Start trägt (server/unteragenten.ts#unteragentenBlock)
    return [...imStart(start.appended).map((id) => `+ pack ${id} · in the start`), ...[...skillsIn(start.addDirs).keys()].map((id) => `+ pack ${id} · as a skill`),
      ...[...start.appended.matchAll(/^\+ subagent .+$/gm)].map((m) => m[0])].sort();
  };
  test("bibliothek: [setting-up-agents, system-concept] in einem fremden Ordner: beide im Start, fleet-doors als Skill; plan bleibt, wie er ohne Wahl ist", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: join(f.repo, "..") };
    const kind = (name: string): string => { const d = join(f.repo, "..", name); mkdirSync(d, { recursive: true }); sh(d, "init", "-q", "-b", "main"); return d; };
    const [eltern] = await life(f, [post("/api/slots/1/open", { cwd: fremd("t4-eltern") }), "save"], env);
    expect(eltern?.status).toBe(200);
    const self = tokenOf(f, 1);
    const [zwei, ohne, aus] = await life(f, [
      { ...post("/api/self/seats/open", { cwd: kind("t4-kind"), bibliothek: [{ id: "setting-up-agents", way: "start" }, { id: "system-concept", way: "start" }] }), token: null, self },
      { ...post("/api/self/seats/open", { cwd: kind("t4-kind-ohne") }), token: null, self },
      { ...post("/api/self/seats/open", { cwd: kind("t4-kind-aus"), bibliothek: false }), token: null, self }, "save"], env);
    expect([zwei?.status, zwei?.body.error, ohne?.status, aus?.status]).toEqual([200, undefined, 200, 200]);
    // ...und mit der Bibliothek an Fleets researcher und checker als Subagenten, unter dem Namen, den ihr Agent-Werkzeug ruft
    expect(zwei?.body.start).toEqual(["+ pack setting-up-agents · in the start", "+ pack system-concept · in the start", "+ pack fleet-doors · as a skill",
      "+ subagent fleet-researcher (role Researcher, built into Fleet; without Write and Edit, its Bash unfenced): + pack working-in-few-calls, + pack researching-for-a-seat",
      "+ subagent fleet-checker (role Checker, built into Fleet; without Write and Edit, its Bash unfenced): + pack clean-and-effective-code"]);
    // die Zeilen sind die des Starts, den das Kind wirklich bekam — auch ohne Wahl und mit der Bibliothek aus (dann bleibt die Tür-Zeile)
    for (const a of [zwei, ohne, aus]) expect([...(a?.body.start as string[])].sort()).toEqual(await zeilenAus(Number(a?.body.slot)));
    expect(aus?.body.start).toEqual(["+ pack fleet-doors · as a skill"]);
    // `plan` ist derselbe wie ohne Wahl: die Wahl der Bibliothek ist kein Gründungsplan, und es gibt keine zweite Liste daneben
    expect(zwei?.body.plan).toBe("none");
    expect(zwei?.body.plan).toEqual(ohne?.body.plan);
  }, LIFE_DEADLINE_MS * 4);
  test("eine gebildete Rolle mit Packs: ihre Packs stehen im Rollenblock des Starts und in `start`, auch neben einer Liste oder bibliothek: false (Prüfung Bau 2, D1)", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: join(f.repo, "..") };
    const kind = (name: string): string => { const d = join(f.repo, "..", name); mkdirSync(d, { recursive: true }); sh(d, "init", "-q", "-b", "main"); return d; };
    const [eltern] = await life(f, [post("/api/slots/1/open", { cwd: fremd("t4-rolle-eltern"), rechte: { recht: ["role.form"] } }), "save"], env);
    expect(eltern?.status).toBe(200);
    const self = tokenOf(f, 1);
    const [rolle] = await life(f, [{ ...post("/api/self/roles", { name: "Leserin", text: "Du liest.", packs: ["setting-up-agents", "system-concept"] }), token: null, self }, "save"], env);
    expect(rolle?.status).toBe(201);
    const [nur, liste, aus] = await life(f, [
      { ...post("/api/self/seats/open", { cwd: kind("t4-rolle"), role: "leserin" }), token: null, self },
      { ...post("/api/self/seats/open", { cwd: kind("t4-rolle-liste"), role: "leserin", bibliothek: [{ id: "system-concept", way: "start" }, { id: "who-it-is-for", way: "start" }] }), token: null, self },
      { ...post("/api/self/seats/open", { cwd: kind("t4-rolle-aus"), role: "leserin", bibliothek: false }), token: null, self }, "save"], env);
    expect([nur?.status, nur?.body.error, liste?.status, liste?.body.error, aus?.status, aus?.body.error]).toEqual([200, undefined, 200, undefined, 200, undefined]);
    for (const a of [nur, liste, aus]) {
      const startDatei = await startOf(Number(a?.body.slot));
      // der Rollenblock trägt seine Packs als „+ pack <id> (author: …)“ mit ihrem Text; die Bibliothek lässt denselben Text weg
      const rollenPacks = [...startDatei.appended.matchAll(/^\+ pack ([a-z0-9@-]+) \(author: /gm)].map((m) => m[1]!);
      expect(rollenPacks).toEqual(["setting-up-agents", "system-concept"]);
      const erwartet = [...rollenPacks.map((id) => `+ pack ${id} · in the start · from the role Leserin`), ...await zeilenAus(Number(a?.body.slot))].sort();
      expect([...(a?.body.start as string[])].sort()).toEqual(erwartet);
      for (const id of rollenPacks) expect(a?.body.start).toContain(`+ pack ${id} · in the start · from the role Leserin`);
    }
    // die gewählte Liste: who-it-is-for kommt aus der Bibliothek, system-concept steht schon im Rollenblock
    expect(liste?.body.start).toContain("+ pack who-it-is-for · in the start");
  }, LIFE_DEADLINE_MS * 4);
  test("in Fleets Baum ohne Wahl: die Box-Packs stehen als „in the start“, die übrigen als Skill, genau wie im Start", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: join(FLEET_WT, "..") };
    const [eltern] = await life(f, [post("/api/slots/1/open", { cwd: fremd("t4-fleet-eltern") }), "save"], env);
    expect(eltern?.status).toBe(200);
    const [kind] = await life(f, [{ ...post("/api/self/seats/open", { cwd: FLEET_WT }), token: null, self: tokenOf(f, 1) }, "save"], env);
    expect([kind?.status, kind?.body.error]).toEqual([200, undefined]);
    const start = kind?.body.start as string[];
    for (const id of ["who-it-is-for", "working-with-the-owner", "working-in-few-calls"]) expect(start).toContain(`+ pack ${id} · in the start`);
    // ...building-an-agent kommt seit Strang 1b nur auf Wahl: ohne Wahl steht er in keiner Zeile
    expect(start.some((z) => z.includes("building-an-agent"))).toBe(false);
    expect(start.some((z) => z.endsWith("· as a skill"))).toBe(true);
    expect([...start].sort()).toEqual(await zeilenAus(Number(kind?.body.slot)));
  }, LIFE_DEADLINE_MS * 4);
});
