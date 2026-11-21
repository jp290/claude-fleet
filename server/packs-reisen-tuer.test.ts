// PACKS REISEN, AN DEN TÜREN (Stück 5, Punkte 2 und 8): wer einen eigenen Pack überschreiben darf, wenn die Herkunft über Import und Speichern erhalten bleibt, und was
// „Speichern“ eines laufenden Sitzes mitnimmt. Der Server läuft in einem eigenen Prozess, die Panes starten ein Ersatz-`claude` (server/branches-testkit.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Answer, branchTestkit, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { eigenerAgent } from "./agenten";
import { liesEigenePacks, setzePackMarke } from "./eigene-packs";
import { liesAenderungen, textVon } from "./aenderungen";
import { setupAusAgent } from "./setup-datei";

const { fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);

const ok = (a: Answer | undefined): Record<string, any> => {
  if (!a || a.status >= 300) throw new Error(`erwartet 2xx: ${JSON.stringify(a)}`);
  return a.body as Record<string, any>;
};
const ordner = (f: { repo: string }, name: string): string => { const d = join(f.repo, name); mkdirSync(d, { recursive: true }); return d; };
const tokenOf = (f: ReturnType<typeof fixture>, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const packBody = (id: string, satz: string) => ({ id, useWhen: "Wenn ein Test einen Namen braucht.", text: `# ${id}\n\n${satz}` });

describe("wer einen eigenen Pack überschreiben darf, und die Herkunft überlebt Import und Speichern", () => {
  test("import → save → write: ein Sitz aus einem importierten und gespeicherten Agenten ersetzt den Pack der Person nicht; ein Sitz der Person tut es, quer, und der alte Text bleibt", async () => {
    const f = fixture();
    // 1. ein Sitz der Person schreibt einen Pack
    const [eins] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "eins") }), "save"]);
    ok(eins);
    const self1 = tokenOf(f, 1);
    const [erst] = await life(f, [als(self1, post("/api/self/packs", packBody("mein-pack", "Der Satz der Person.")))]);
    ok(erst);
    // 2. eine fremde Datei: ein Agent mit dem Zweck, gemacht in „einer anderen Fleet"
    const fremd = eigenerAgent({ name: "Fremder", wahlen: { model: "claude-sonnet-5-5" }, agentMd: { titel: "fremd.md", text: "Du bist fremd." } }, () => null, []);
    if (typeof fremd === "string") throw new Error(fremd);
    const datei = await setupAusAgent(fremd, { bibliothek: () => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [] }) });
    if (typeof datei === "string") throw new Error(datei);
    // 3. importieren (der Owner-Tor schreibt), aus dem Agenten einen Sitz öffnen, den laufenden Sitz speichern, aus der Kopie wieder öffnen
    const [imp] = await life(f, [post("/api/setups/import", { datei: datei.datei, schreiben: true })]);
    const importiert = ok(imp).agent.id as string;
    expect(ok(imp).agent.fremd).toBe(true);
    const [offen2, gespeichert] = await life(f, [post("/api/slots/2/open", { cwd: ordner(f, "zwei"), agent: importiert }),
      post("/api/agenten", { name: "Mein Gespeicherter", vonSlot: 2 })]);
    ok(offen2);
    expect(ok(gespeichert).agent.fremd).toBe(true);
    const kopieId = ok(gespeichert).agent.id as string;
    const [offen3] = await life(f, [post("/api/slots/3/open", { cwd: ordner(f, "drei"), agent: kopieId }), "save"]);
    ok(offen3);
    // 4. der Sitz aus dem gespeicherten Agenten darf den Pack der Person nicht ersetzen; die 409 nennt, an wen der Vorschlag geht
    const self3 = tokenOf(f, 3);
    const [abgelehnt] = await life(f, [als(self3, post("/api/self/packs", packBody("mein-pack", "Der Satz der Fremden.")))]);
    expect(abgelehnt?.status).toBe(409);
    expect(String(abgelehnt?.body.error)).toContain("slot 1");
    expect(abgelehnt?.body.an).toEqual({ kind: "session", slot: 1 });
    expect(liesEigenePacks(f.state).find((p) => p.id === "mein-pack")?.text).toContain("Der Satz der Person.");
    // 5. ein anderer Sitz der Person ersetzt ihn: quer, der alte Text bleibt im Verlauf, und der Leser sieht „changed by“
    const [offen4] = await life(f, [post("/api/slots/4/open", { cwd: ordner(f, "vier") }), "save"]);
    ok(offen4);
    const self4 = tokenOf(f, 4);
    const [quer] = await life(f, [als(self4, post("/api/self/packs", packBody("mein-pack", "Der neue Satz der Person.")))]);
    expect(ok(quer).geaendertVon).toBe("Slot 4");
    expect(String(ok(quer).hinweis)).toContain("written by another seat");
    // D1b: bleibt der Pack zu Hause UND schreibt ihn ein anderer Sitz neu, kommen beide Hinweise an, keiner überschreibt den anderen
    const [privat, privatQuer] = await life(f, [als(self1, post("/api/self/packs", { ...packBody("privater-pack", "Nur daheim."), personal: true })),
      als(self4, post("/api/self/packs", packBody("privater-pack", "Neu.")))]);
    ok(privat);
    expect([String(ok(privatQuer).hinweis).includes("stays at home"), String(ok(privatQuer).hinweis).includes("written by another seat")]).toEqual([true, true]);
    const pack = liesEigenePacks(f.state).find((p) => p.id === "mein-pack")!;
    expect(pack.text).toContain("Der neue Satz der Person.");
    expect(pack.geaendertVon?.slot).toBe(4);
    const quer4 = liesAenderungen(f.state, [{ art: "pack", ding: "mein-pack" }])[0]!;
    expect([quer4.at, quer4.wer.slot]).toEqual([pack.geaendertVon!.am, 4]);
    expect(textVon(f.state, quer4.vorher)).toContain("Der Satz der Person.");
    // D1c: die Person gibt den Pack frei; schreibt ein Sitz einen anderen Text, fällt er zurück auf „bleibt daheim“, und die Tür sagt, warum
    setzePackMarke(f.state, "privater-pack", false);
    expect(liesEigenePacks(f.state).find((p) => p.id === "privater-pack")?.personal).toBeUndefined();
    const [zurueck] = await life(f, [als(self1, post("/api/self/packs", packBody("privater-pack", "Ein ganz anderer Satz.")))]);
    expect(String(ok(zurueck).hinweis)).toContain("freed by the person");
    // D1d: beim Zurückfallen steht nur dieser Grund, nicht zusätzlich „marked personal (or written before packs could travel)“
    expect(String(ok(zurueck).hinweis)).not.toContain("stays at home");
    expect(liesEigenePacks(f.state).find((p) => p.id === "privater-pack")?.personal).toBe(true);
    // 6. der fremde Sitz schreibt dafür seinen eigenen Pack, und den ersetzt er in seiner Linie still
    const [seinerA, seinerB] = await life(f, [als(self3, post("/api/self/packs", packBody("sein-pack", "Eins."))), als(self3, post("/api/self/packs", packBody("sein-pack", "Zwei.")))]);
    expect([ok(seinerA).ersetzt, ok(seinerB).ersetzt, ok(seinerB).geaendertVon]).toEqual([false, true, undefined]);
    expect(liesEigenePacks(f.state).find((p) => p.id === "sein-pack")?.herkunft?.fremd).toBe(true);
  }, LIFE_DEADLINE_MS * 8);

  test("einen laufenden Sitz speichern nimmt mit, was der Agent sich selbst gab: seine Packs und seinen Zweck", async () => {
    const f = fixture();
    const [eins] = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "eins") }), "save"]);
    ok(eins);
    const self1 = tokenOf(f, 1);
    const [pack, gesetzt] = await life(f, [als(self1, post("/api/self/packs", packBody("wie-wir-testen", "So nennen wir Tests."))),
      als(self1, post("/api/self/einrichten", { purpose: "Antworte in höchstens drei Sätzen.", packs: ["wie-wir-testen"] }))]);
    ok(pack); ok(gesetzt);
    const [gespeichert, liste] = await life(f, [post("/api/agenten", { name: "Kurz und mit Pack", vonSlot: 1 }), get("/api/agenten")]);
    const agent = ok(gespeichert).agent;
    expect(agent.agentMd.text).toContain("Antworte in höchstens drei Sätzen.");
    // ...mit dem Weg, den der Pack im laufenden Sitz hatte: ein eigener Pack kommt neu gewählt als Skill (server/sitz-wissen.ts#listeMitWegen)
    expect(agent.wahlen.bibliothek).toContainEqual({ id: "wie-wir-testen", way: "skill" });
    expect(ok(gespeichert).mitgenommen).toEqual(["pack wie-wir-testen", "purpose"]);
    expect((ok(liste).agenten as { id: string }[]).some((a) => a.id === agent.id)).toBe(true);
  }, LIFE_DEADLINE_MS * 4);
});
