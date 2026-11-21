// DIE EIGENE LINIE GIBT IHREN PERSÖNLICHEN PACK WEITER (server/datengrenze.ts#persoenlicheAusleiheFehlt, server.ts#packDerEigenenLinie).
// Ein Sitz, der einen persönlichen Pack schrieb, gibt ihn seiner Nachfolgerin
// über einrichten — er und jede Nachfolgerin auf derselben Linie. Gelesen wird es aus der Herkunft, die die Pack-Tür in die Datei schreibt, und aus
// Slot.linie, nie aus dem Body. Jeder andere Fall weist ab wie zuvor: eine andere Linie, ein neuer Sitz auf demselben Slot, ein Pack ohne oder mit
// unlesbarer Herkunft, ein Sitz eines anderen Anbieters. Der weitergegebene Pack bleibt persönlich: eine geteilte Datei trägt nur seinen leeren Platz.
// Echte Türen eines Servers je `life` (branches-testkit); die Platzhalter „LINIE-PROBE-…“ stehen nie für echten Personentext.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gegenVorgaengerin, type Fassung } from "../src/start-brief";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { eigenePacksDir, liesEigenePacks } from "./eigene-packs";

const { SOCKETS, BIN, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const kurz = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };

function startzeile(f: Fixture, cwd: string): string {
  const r = Bun.spawnSync(["tmux", "-L", f.sock, "list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_start_command}"],
    { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  const zeile = r.stdout.toString().split("\n").find((z) => z.startsWith(`${cwd}\t`));
  if (!zeile) throw new Error(`keine Pane in ${cwd}: ${r.stdout.toString()}${r.stderr.toString()}`);
  const z = zeile.slice(cwd.length + 1).replace(/^"|"$/g, "").replace(/\\(.)/g, "$1").replaceAll("'\\''", "'");
  const datei = /--append-system-prompt-file '([^']+)'/.exec(z)?.[1];
  return datei ? `${z}\n${readFileSync(datei, "utf8")}` : z;
}
// ...and a skill in the occupancy's library folder on that line (claude loads <dir>/.claude/skills of every --add-dir)
function skillDatei(zeile: string, id: string): string {
  const dir = /--add-dir '([^']*\/sitz-skills\/[^']+)'/.exec(zeile)?.[1];
  if (!dir) throw new Error(`kein Skill-Ordner auf der Zeile: ${zeile.slice(0, 400)}`);
  return readFileSync(join(dir, ".claude", "skills", id, "SKILL.md"), "utf8");
}
const selfToken = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const linieVon = (f: Fixture, slot: number): string | null =>
  (persisted(f).slots as Record<string, { linie?: string | null }>)[String(slot)]?.linie ?? null;
const als = (self: string, step: ReturnType<typeof post> | ReturnType<typeof get>) => ({ ...step, token: null, self });
const offen = (a: Answer | undefined): void => {
  if (a?.status !== 200 && a?.status !== 201) throw new Error(`Öffnen schlug fehl: ${JSON.stringify(a)}`);
};
const ordner = (f: Fixture, name: string): string => { const d = join(f.repo, "..", name); mkdirSync(d, { recursive: true }); return d; };
const PACK = { id: "linien-probe", useWhen: "Wenn du an der Linien-Probe baust.", personal: true,
  text: "# Linien Probe\n\nLINIE-PROBE-4711: so baut diese Linie ihre Zeilen." };
const SENTINEL = "LINIE-PROBE-4711";

describe("die eigene Linie gibt ihren persönlichen Pack weiter", () => {
  test("Slot 1s Fall: ein Claude-Sitz schreibt einen persönlichen Pack, einrichten mit packs und ohne ist 200, die Nachfolgerin trägt ihn als + Zeile mit Autor; eine geteilte Datei nur den leeren Platz", async () => {
    const f = fixture();
    // die Bibliothek an: who-it-is-for steht im Start, ohne darf ihn herausnehmen (building-an-agent kommt seit Strang 1b nur auf Wahl)
    const [eins] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, bibliothek: true }), "save"]);
    offen(eins);
    const self = selfToken(f, 1);
    const [geschrieben] = await life(f, [als(self, post("/api/self/packs", PACK))]);
    expect([geschrieben?.status, (geschrieben?.body.pack as { personal?: boolean })?.personal]).toEqual([200, true]);
    // die Prämisse: die Herkunft am Pack ist die Linie dieses Sitzes, von der Tür geschrieben
    expect(liesEigenePacks(f.state).find((p) => p.id === PACK.id)?.herkunft?.linie).toBe(linieVon(f, 1)!);
    const [gesetzt] = await life(f, [als(self, post("/api/self/einrichten", { packs: [PACK.id], ohne: ["who-it-is-for"] }))]);
    expect(gesetzt?.status).toBe(200);
    expect(gesetzt?.body.zeilen).toEqual([`+ Pack ${PACK.id}`, "− Pack who-it-is-for"]);
    const [nachfolge] = await life(f, [als(self, post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    const zeile = startzeile(f, f.repo);
    // eine neue Wahl ohne Weg: der eigene Pack kommt als Skill (Strang CE), sein Text steht in der Skill-Datei, nicht auf der Zeile
    expect(zeile).not.toContain(`--- ${PACK.id} (`);
    expect(zeile).not.toContain(SENTINEL);
    expect(skillDatei(zeile, PACK.id)).toContain(SENTINEL);
    // Info → Setup: der Pack ist eine + Zeile unter den Skills gegen die Vorgängerin
    const [fassung] = await life(f, [get("/api/slots/1/fassung?anlass=laufend")]);
    const neu = gegenVorgaengerin(fassung!.body as unknown as Fassung, fassung!.body.vorgaengerin as Fassung, f.repo);
    expect(neu.find((b) => b.key === `skill:${PACK.id}`)?.zeichen).toBe("+");
    // die Marke bleibt: gespeichert und geteilt trägt die Datei den Platz, nie den Text
    expect(liesEigenePacks(f.state).find((p) => p.id === PACK.id)?.personal).toBe(true);
    const [gespeichert] = await life(f, [post("/api/agenten", { name: "Linien Bau", vonSlot: 1 })]);
    expect(gespeichert?.status).toBeLessThan(300);
    const agentId = (gespeichert?.body.agent as { id: string }).id;
    const [datei] = await life(f, [get(`/api/setups/${agentId}/datei`)]);
    expect(datei?.status).toBe(200);
    expect(JSON.stringify(datei?.body)).not.toContain(SENTINEL);
    const platz = ((datei?.body.datei as { packs: { id: string; personal?: boolean; text: string | null }[] }).packs).find((p) => p.id === PACK.id);
    expect([platz?.personal, platz?.text]).toEqual([true, null]);
  }, LIFE_DEADLINE_MS * 6);

  test("die Vorgängerin auf der Linie schrieb ihn: die Nachfolgerin, deren Start ihn nicht trägt, leiht ihn und gibt ihn weiter", async () => {
    const f = fixture();
    const [eins] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }), "save"]);
    offen(eins);
    const linie = linieVon(f, 1);
    const [geschrieben] = await life(f, [als(selfToken(f, 1), post("/api/self/packs", PACK))]);
    expect(geschrieben?.status).toBe(200);
    // die Schreiberin setzt ihn NICHT: der Start der Nachfolgerin trägt ihn nicht, nur die Linie gibt ihn frei
    const [nachfolge] = await life(f, [als(selfToken(f, 1), post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    expect(linieVon(f, 1)).toBe(linie);
    expect(startzeile(f, f.repo)).not.toContain(SENTINEL);
    const self = selfToken(f, 1);
    const [leih, ansicht, gesetzt, jetzt] = await life(f, [als(self, get(`/api/self/context/${PACK.id}`)), als(self, get("/api/self/einrichten")),
      als(self, post("/api/self/einrichten", { packs: [PACK.id] })), als(self, post("/api/self/einrichten", { packs: [PACK.id], wann: "jetzt" }))]);
    expect(leih?.status).toBe(200);
    expect(JSON.stringify(leih?.body)).toContain(SENTINEL);
    // das GET bietet, was der POST nimmt: die Ausleihe dieser Belegung
    expect(ansicht?.body.ausleihen as string[]).toContain(PACK.id);
    expect(gesetzt?.status).toBe(200);
    // ...und für diese Belegung (wann jetzt): dieselbe Regel
    expect([jetzt?.status, (jetzt?.body.jetzt as { packs?: string[] } | undefined)?.packs]).toEqual([200, [PACK.id]]);
  }, LIFE_DEADLINE_MS * 4);

  test("eine andere Linie, ein neuer Sitz auf demselben Slot und ein Pack ohne oder mit unlesbarer Herkunft bleiben bei personal-not-named", async () => {
    const f = fixture();
    const [eins, zwei] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }), post("/api/slots/2/open", { cwd: ordner(f, "zwei") }), "save"]);
    offen(eins); offen(zwei);
    const [geschrieben] = await life(f, [als(selfToken(f, 1), post("/api/self/packs", PACK))]);
    expect(geschrieben?.status).toBe(200);
    // von Hand: ein Pack mit der Slotnummer, aber ohne Herkunft, und einer, dessen Herkunft kein Objekt ist
    const dir = eigenePacksDir(f.state);
    writeFileSync(join(dir, "ohne-herkunft.md"), `---\nuseWhen: "Wenn."\nvon: "Slot 2"\nam: 1\npersonal: true\n---\n# Ohne Herkunft\n\n${SENTINEL}\n`);
    writeFileSync(join(dir, "kaputte-herkunft.md"), `---\nuseWhen: "Wenn."\nvon: "Slot 2"\nam: 1\npersonal: true\nherkunft: "${linieVon(f, 2)}"\n---\n# Kaputte Herkunft\n\n${SENTINEL}\n`);
    const zweiSelf = selfToken(f, 2);
    const [fremd, fremdJetzt, fremdLeih, ohne, kaputt] = await life(f, [als(zweiSelf, post("/api/self/einrichten", { packs: [PACK.id] })),
      als(zweiSelf, post("/api/self/einrichten", { packs: [PACK.id], wann: "jetzt" })),
      als(zweiSelf, get(`/api/self/context/${PACK.id}`)), als(zweiSelf, post("/api/self/einrichten", { packs: ["ohne-herkunft"] })),
      als(zweiSelf, post("/api/self/einrichten", { packs: ["kaputte-herkunft"] }))]);
    for (const a of [fremd, fremdJetzt, fremdLeih, ohne, kaputt]) expect([a?.status, a?.body.refusal]).toEqual([409, "personal-not-named"]);
    expect(String(fremd?.body.error)).toContain("your line did not write it");
    expect(JSON.stringify(fremdLeih?.body)).not.toContain(SENTINEL);
    // ein neuer Sitz auf Slot 1 ist eine neue Linie: die Slotnummer gibt nichts frei
    await life(f, [post("/api/slots/1/kill", {})]);
    const [neu] = await life(f, [post("/api/slots/1/open", { cwd: f.repo }), "save"]);
    offen(neu);
    const [neuGesetzt] = await life(f, [als(selfToken(f, 1), post("/api/self/einrichten", { packs: [PACK.id] }))]);
    expect([neuGesetzt?.status, neuGesetzt?.body.refusal]).toEqual([409, "personal-not-named"]);
  }, LIFE_DEADLINE_MS * 4);

  test("ein pi-Sitz bekommt für den Pack seiner eigenen Linie personal-text; eine Owner-Übergabe an pi trägt ihn nur als Zeile", async () => {
    const f = fixture();
    // der Ersatz-pi wird auf beiden Plattformen als „pi“ gelesen (wie server/datengrenze-nachfolge.test.ts)
    symlinkSync("/bin/bash", join(BIN, "pi-bash"));
    writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    const [pi, claude] = await life(f, [post("/api/slots/2/open", { cwd: ordner(f, "pi"), harness: "pi" }),
      post("/api/slots/1/open", { cwd: f.repo }), "save"]);
    offen(pi); offen(claude);
    const piSelf = selfToken(f, 2);
    const [piPack] = await life(f, [als(piSelf, post("/api/self/packs", { ...PACK, id: "pi-probe" }))]);
    expect(piPack?.status).toBe(200);
    expect(liesEigenePacks(f.state).find((p) => p.id === "pi-probe")?.herkunft?.linie).toBe(linieVon(f, 2)!);
    const [piGesetzt] = await life(f, [als(piSelf, post("/api/self/einrichten", { packs: ["pi-probe"] }))]);
    expect([piGesetzt?.status, piGesetzt?.body.refusal]).toEqual([409, "personal-text"]);
    // der Claude-Sitz gibt seinen weiter; der Owner wählt für die Nachfolgerin pi (K16): der Brief nennt ihn, ohne Text
    const self = selfToken(f, 1);
    const [geschrieben, gesetzt] = await life(f, [als(self, post("/api/self/packs", PACK)), als(self, post("/api/self/einrichten", { packs: [PACK.id] }))]);
    expect([geschrieben?.status, gesetzt?.status]).toEqual([200, 200]);
    const [nachfolge, hist] = await life(f, [post("/api/slots/1/succeed", { harness: "pi" }), get("/api/slots/1/history")], kurz);
    expect(nachfolge?.status).toBeLessThan(300);
    const brief = (hist?.body.history as { text: string }[] | undefined)?.at(-1)?.text ?? "";
    expect(brief).toContain("YOUR PREDECESSOR'S STONES");
    expect(brief).toContain(`− pack ${PACK.id}: personal, not delivered to pi/`);
    expect(brief).not.toContain(SENTINEL);
  }, LIFE_DEADLINE_MS * 4);
});
