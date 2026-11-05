// Stück 5, Punkt 6 (K7): ein Agent aus einer fremden Datei fragt zuerst nach, bis die Person umstellt, auch wenn die Datei „auto“ nennt, beim einzelnen Sitz wie im Team.
// Fleets eigene Vorlagen (der Server setzt die Marke beim Import aus einer Vorlage, nie eine Datei) sind davon ausgenommen.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentAnDerTuer, eigeneAnsicht, kopie, liesAgenten, SUPER_FLEETBOT } from "./agenten";
import { importiereSetup, mitSetupHash, setupAusKonstellation, type SetupDatei } from "./setup-datei";
import { sitzDerTuer } from "./sitz-reise";
import type { SeatKnowledge } from "./sitz-wissen";
import { vorlageDatei } from "./vorlagen";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "fremde-fragen-")); ordner.push(o); return o; };
const PACKS = ["operating-a-constellation", "finishing-desktop-work", "fleet-doors"].map((id) => ({ id, useWhen: "Read when it fits.",
  sources: [{ path: `docs/packs/${id}.md`, anchor: `# ${id}` }], text: `# ${id}\n\nText of ${id}.`, weg: "start" as const }));
const BIB: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: PACKS };
const FELDER = ["harness", "model", "effort", "permissionMode", "rechte", "tools", "weglassen", "bibliothek", "konzepte", "notizbuch", "remote", "autoModeEnvironment", "schwelle"] as const;

const einSitz = (modus: string | null): SetupDatei => {
  const f = vorlageDatei(SUPER_FLEETBOT, BIB);
  if (typeof f === "string") throw new Error(f);
  return mitSetupHash({ ...f, name: "Aus der Fremde", seats: f.seats.map((s) => ({ ...s, may: { ...s.may, permissionMode: modus } })) });
};
const mitHash = (d: SetupDatei): SetupDatei => d;
async function tuerFuer(dir: string): Promise<{ modus: unknown; fragtErst: unknown }> {
  const liste = liesAgenten(dir).map((a) => eigeneAnsicht(a));
  const r = agentAnDerTuer({ agent: liste[0]!.id }, liste, FELDER);
  if (!r.ok) throw new Error(r.error);
  return { modus: r.tuer.body.permissionMode, fragtErst: r.tuer.fragtErst };
}
const startModus = async (dir: string): Promise<unknown> => (await tuerFuer(dir)).modus;

describe("ein einzelner Sitz aus einer fremden Datei", () => {
  // D3: jeder Modus, der weiter geht als manual, wird manual (acceptEdits ändert ohne Frage, dontAsk fragt nicht, auto auch nicht)
  for (const modus of ["auto", "acceptEdits", "dontAsk"]) test(`die Datei nennt ${modus}: er startet in manual`, async () => {
    const dir = frisch();
    const datei = mitHash(einSitz(modus));
    expect((await importiereSetup(JSON.parse(JSON.stringify(datei)), { dir, bibliothek: () => BIB }, { schreiben: true })).status).toBe(201);
    expect(liesAgenten(dir)[0]!.fragtErst).toBe(true);
    expect(await startModus(dir)).toBe("manual");
  });
  // D4: nennt sie keinen Modus, setzt die Tür keinen und sagt, dass er fragt zuerst: server.ts#modusDerOeffnung nimmt manual, wo Claude Code sonst weiter ginge, und lässt einen engeren (plan im Ordner) stehen
  test("die Datei nennt keinen Modus: die Tür setzt keinen und meldet fragtErst, damit ein plan im Ordner nicht geweitet wird", async () => {
    const dir = frisch();
    await importiereSetup(JSON.parse(JSON.stringify(mitHash(einSitz(null)))), { dir, bibliothek: () => BIB }, { schreiben: true });
    expect(await tuerFuer(dir)).toEqual({ modus: undefined, fragtErst: true });
  });
  test("die Datei nennt einen engeren Modus: er bleibt", async () => {
    const dir = frisch();
    await importiereSetup(JSON.parse(JSON.stringify(mitHash(einSitz("plan")))), { dir, bibliothek: () => BIB }, { schreiben: true });
    expect(await startModus(dir)).toBe("plan");
  });
  test("Fleets Vorlage, vom Server als Vorlage gesetzt, fragt nicht öfter als ein normaler Start", async () => {
    const dir = frisch();
    const v = vorlageDatei(SUPER_FLEETBOT, BIB);
    if (typeof v === "string") throw new Error(v);
    expect((await importiereSetup(JSON.parse(JSON.stringify(v)), { dir, bibliothek: () => BIB }, { schreiben: true, vorlage: SUPER_FLEETBOT })).status).toBe(201);
    const a = liesAgenten(dir)[0]!;
    expect([a.vorlage, a.fragtErst]).toEqual([SUPER_FLEETBOT, undefined]);
    expect(await startModus(dir)).toBeUndefined();
  });
  test("eine Datei, die sich als Fleets Vorlage ausgibt, fragt trotzdem: die Marke kommt nie aus der Datei", async () => {
    const dir = frisch();
    const v = vorlageDatei(SUPER_FLEETBOT, BIB);
    if (typeof v === "string") throw new Error(v);
    const lügt = JSON.parse(JSON.stringify({ ...v, vorlage: SUPER_FLEETBOT, template: SUPER_FLEETBOT }));
    await importiereSetup(lügt, { dir, bibliothek: () => BIB }, { schreiben: true });
    const a = liesAgenten(dir)[0]!;
    expect([a.vorlage, a.fragtErst]).toEqual([undefined, true]);
    expect(await tuerFuer(dir)).toEqual({ modus: undefined, fragtErst: true });
  });
  test("bis die Person umstellt: eine Kopie fragt weiter, eine Kopie mit anderem Modus nicht mehr", async () => {
    const dir = frisch();
    await importiereSetup(JSON.parse(JSON.stringify(mitHash(einSitz("auto")))), { dir, bibliothek: () => BIB }, { schreiben: true });
    const a = eigeneAnsicht(liesAgenten(dir)[0]!);
    const gleich = kopie(a, {}, () => null, []);
    const umgestellt = kopie(a, { wahlen: { permissionMode: "acceptEdits" } }, () => null, ["x"]);
    if (typeof gleich === "string" || typeof umgestellt === "string") throw new Error("kopie");
    expect([gleich.fragtErst, umgestellt.fragtErst]).toEqual([true, undefined]);
  });
  test("D2: eine Kopie, die ein Sitz anlegt, ist nicht die Person: sie fragt weiter, auch mit anderem Modus", async () => {
    const dir = frisch();
    await importiereSetup(JSON.parse(JSON.stringify(mitHash(einSitz("auto")))), { dir, bibliothek: () => BIB }, { schreiben: true });
    const a = eigeneAnsicht(liesAgenten(dir)[0]!);
    const vomSitz = kopie(a, { wahlen: { permissionMode: "acceptEdits" } }, () => null, ["x"], Date.now(), { vonSitz: 8 });
    if (typeof vomSitz === "string") throw new Error(vomSitz);
    expect(vomSitz.fragtErst).toBe(true);
    // und an der Tür wird aus seinem acceptEdits manual
    expect(agentAnDerTuer({ agent: "kopie" }, [eigeneAnsicht({ ...vomSitz, id: "kopie" })], FELDER)).toMatchObject({ ok: true, tuer: { body: { permissionMode: "manual" } } });
  });
});

describe("ein Team aus einer fremden Datei", () => {
  const team = (modus = "auto"): SetupDatei => {
    const form = { fleet: "konstellation", format: 1, name: "Team", positionen: [
      { id: "lead", name: "Lead", profil: { id: "p1", rolle: "nur-ordner", datei: { titel: "l.md", abschnitte: [{ titel: "", text: "Du leitest." }] } },
        sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus }, notizbuch: null } },
      { id: "bauer", name: "Bauer", meldetAn: "lead", profil: { id: "p2", rolle: "nur-ordner" }, sitz: { liest: [], persoenlich: [], darf: { rechte: null, modus }, notizbuch: null } }] };
    const m = setupAusKonstellation(form, form);
    if (typeof m === "string") throw new Error(m);
    return m.datei;
  };
  const modusDes = async (dir: string, konst: string): Promise<unknown> => {
    const r = await sitzDerTuer({ sitz: `${konst}/lead` }, "claude", dir, null, () => false);
    if (!r.ok) throw new Error(r.error);
    return r.modus;
  };
  test("aus einer Datei: manual; aus Fleets Vorlage: auto wie bisher", async () => {
    const d1 = frisch(), d2 = frisch();
    const a = await importiereSetup(JSON.parse(JSON.stringify(team())), { dir: d1, bibliothek: () => BIB }, { schreiben: true });
    const b = await importiereSetup(JSON.parse(JSON.stringify(team())), { dir: d2, bibliothek: () => BIB }, { schreiben: true, vorlage: "lead-with-builders" });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await modusDes(d1, (a.body.konstellation as { id: string }).id)).toBe("manual");
    expect(await modusDes(d2, (b.body.konstellation as { id: string }).id)).toBe("auto");
  });
  test("D3: im Team wird auch acceptEdits und dontAsk manual, und plan bleibt plan", async () => {
    for (const [wort, erwartet] of [["acceptEdits", "manual"], ["dontAsk", "manual"], ["plan", "plan"]] as const) {
      const dir = frisch();
      const a = await importiereSetup(JSON.parse(JSON.stringify(team(wort))), { dir, bibliothek: () => BIB }, { schreiben: true });
      expect([wort, await modusDes(dir, (a.body.konstellation as { id: string }).id)]).toEqual([wort, erwartet]);
    }
  });
});
