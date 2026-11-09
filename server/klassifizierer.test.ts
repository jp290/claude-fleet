// DIE EINTRÄGE DER PERSON FÜR DEN KLASSIFIZIERER GEHÖREN ZUM „DARF“ EINES SETUPS (Richtung Schritt 4; Entwurf c3771987, Ja der Orchestratorin b37020a7):
// nur ihre Hand setzt sie, die Datei trägt sie, ein Empfänger bekommt sie erst mit seinem eigenen Klick, und aus ihren eigenen Einstellungen kommt
// keiner ohne ihr Kreuz in die Datei. Gemessen an den Funktionen, die die Türen rufen.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentAnDerTuer, agentAusDatei, agentDatei, agentenRoute, eigeneAnsicht, eigenerAgent, liesAgenten, schreibAgenten, wahlenAusSlot, type SlotWahlen } from "./agenten";
import { klassifiziererDerTuer, klassifiziererWeiterAlsOeffnerin, mitKlassifizierer, nutzerKlassifizierer } from "./klassifizierer";
import { importiereSetup, mitSetupHash, setupAusAgent, setupRoute, type SetupServer } from "./setup-datei";

const TMP = mkdtempSync(join(tmpdir(), "fleet-klassifizierer-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const leer = () => ({ tree: "fleet" as const, repoRoot: "", head: "", packs: [] });
const gut = () => null;
const SATZ = "Writing to the scratch folder /tmp/fleet-scratch is allowed: it is wiped every night";
const EIGEN = "Restarting the local dev server with ./ctl.sh restart is allowed";
let n = 0;
const ordner = (): string => { const d = join(TMP, `d${++n}`); mkdirSync(d, { recursive: true }); return d; };

describe("die Wahl und das --settings der Zeile", () => {
  test("eine Liste von Sätzen; ohne Doppelte; ein Zeilenumbruch, ein leerer Satz oder $defaults allein werden abgelehnt", () => {
    expect(klassifiziererDerTuer(undefined)).toEqual({ ok: true, wahl: null });
    expect(klassifiziererDerTuer([SATZ, SATZ])).toEqual({ ok: true, wahl: [SATZ] });
    for (const falsch of ["ein Satz", [""], ["a\nb"], ["$defaults"], [1]]) expect(klassifiziererDerTuer(falsch).ok).toBe(false);
  });
  test("die Einträge gehen als autoMode.allow hinter $defaults neben die Umgebung; ohne Einträge bleibt das --settings Byte für Byte", () => {
    const basis = { autoMode: { environment: ["$defaults", "Fleet"] }, permissions: { deny: ["x"] } };
    expect(mitKlassifizierer(basis, null)).toBe(basis);
    expect(mitKlassifizierer(basis, [SATZ]) as unknown).toEqual({ autoMode: { environment: ["$defaults", "Fleet"], allow: ["$defaults", SATZ] }, permissions: { deny: ["x"] } });
  });
  test("an der Selbst-Tür ist jeder Eintrag zu weit, den die Öffnerin nicht selbst trägt", () => {
    expect(klassifiziererWeiterAlsOeffnerin([SATZ, EIGEN], [SATZ])).toEqual([EIGEN]);
    expect(klassifiziererWeiterAlsOeffnerin([SATZ], [SATZ])).toEqual([]);
    expect(klassifiziererWeiterAlsOeffnerin([SATZ], null)).toEqual([SATZ]);
  });
  test("die eigenen Einträge der Person kommen aus ihren Claude-Code-Einstellungen, ohne $defaults; keine Datei sind keine Einträge", () => {
    const d = ordner();
    expect(nutzerKlassifizierer(d)).toEqual([]);
    writeFileSync(join(d, "settings.json"), JSON.stringify({ autoMode: { allow: ["$defaults", EIGEN, 3] } }));
    expect(nutzerKlassifizierer(d)).toEqual([EIGEN]);
  });
});

describe("nur die Hand der Person setzt sie", () => {
  test("die Person speichert sie am Agenten, und die Tür gibt sie dem Sitz mit", () => {
    const a = eigenerAgent({ name: "Mit", wahlen: { klassifizierer: [SATZ] } }, gut, [], 1);
    if (typeof a === "string") throw new Error(a);
    expect(a.wahlen.klassifizierer).toEqual([SATZ]);
    const t = agentAnDerTuer({ agent: a.id }, [eigeneAnsicht(a)], ["klassifizierer"]);
    expect(t.ok && t.tuer.body.klassifizierer).toEqual([SATZ]);
    // ein Agent ohne die Wahl behält seinen Hash: das Feld fehlt, es ist nicht leer
    const ohne = eigenerAgent({ name: "Ohne", wahlen: { model: "opus" } }, gut, [], 1);
    if (typeof ohne === "string") throw new Error(ohne);
    expect("klassifizierer" in ohne.wahlen).toBe(false);
  });
  test("speichert eine Session (auch ihren laufenden Sitz) oder kopiert sie, trägt der Agent keinen Eintrag", () => {
    const a = eigenerAgent({ name: "Session", wahlen: { klassifizierer: [SATZ] } }, gut, [], 1, { vonSitz: 3 });
    if (typeof a === "string") throw new Error(a);
    expect(a.wahlen.klassifizierer).toBeUndefined();
    const slot = { harness: null, model: null, effort: null, permissionMode: null, rechte: null, tools: null, weglassen: null, bibliothek: null, notizbuchWahl: null,
      remote: false, autoModeEnvironment: null, schwelle: null, agentMd: null, sitz: null, rolle: null, packMcp: [], worktree: false, klassifizierer: [SATZ] } satisfies SlotWahlen;
    // die Hand der Person nimmt sie aus ihrem laufenden Sitz mit; die einer Session nicht
    expect(wahlenAusSlot(slot).wahlen.klassifizierer).toEqual([SATZ]);
    const ausSitz = eigenerAgent({ name: "Aus dem Sitz", wahlen: wahlenAusSlot(slot).wahlen }, gut, [], 1, { vonSitz: 2 });
    if (typeof ausSitz === "string") throw new Error(ausSitz);
    expect(ausSitz.wahlen.klassifizierer).toBeUndefined();
  });
  test("die Selbst-Tür nennt, was sie fallen ließ", async () => {
    const dir = ordner();
    const q = { dir, k15: async () => null, pruefe: gut, vonSitz: 4 } as unknown as Parameters<typeof agentenRoute>[2];
    const url = new URL("http://x/api/agenten");
    const r = await agentenRoute(new Request(url, { method: "POST", body: JSON.stringify({ name: "S", wahlen: { klassifizierer: [SATZ] } }) }), url, q);
    const j = await r.json() as { agent: { wahlen: Record<string, unknown> }; gedeckelt?: string[] };
    expect(r.status).toBe(201);
    expect(j.agent.wahlen.klassifizierer).toBeUndefined();
    expect(j.gedeckelt).toContain("klassifizierer");
  });
});

describe("die Datei trägt sie, der Empfänger gibt sie selbst", () => {
  test("Rundlauf: in may.klassifizierer; importiert erbeten, nicht gegeben; der Sitz startet ohne; nach dem Geben mit", async () => {
    const a = eigenerAgent({ name: "Reisend", wahlen: { klassifizierer: [SATZ] } }, gut, [], 1);
    if (typeof a === "string") throw new Error(a);
    const ex = await setupAusAgent(a, { bibliothek: leer });
    if (typeof ex === "string") throw new Error(ex);
    expect(ex.datei.seats[0]!.may.klassifizierer).toEqual([SATZ]);
    expect(ex.klassifizierer).toEqual({ reisen: [SATZ], eigene: [] });
    const dir = ordner();
    const vorschau = await importiereSetup(ex.datei, { dir, bibliothek: leer });
    expect((vorschau.body.vorschau as { requestedClassifier: string[] }).requestedClassifier).toEqual([SATZ]);
    const im = await importiereSetup(ex.datei, { dir, bibliothek: leer }, { schreiben: true });
    expect(im.status).toBe(201);
    expect(im.body.erbetenKlassifizierer).toMatchObject({ eintraege: [SATZ] });
    const [neu] = liesAgenten(dir);
    expect(neu!.wahlen.klassifizierer).toBeUndefined();
    expect(neu!.klassifiziererErbeten).toEqual([SATZ]);
    const vorher = agentAnDerTuer({ agent: neu!.id }, [eigeneAnsicht(neu!)], ["klassifizierer"]);
    expect(vorher.ok && "klassifizierer" in vorher.tuer.body).toBe(false);
    // der Knopf „Give these entries“: der PUT der Person mit den erbetenen Einträgen
    const q = { dir, k15: async () => null, pruefe: gut } as unknown as Parameters<typeof agentenRoute>[2];
    const url = new URL(`http://x/api/agenten/${neu!.id}`);
    const put = await agentenRoute(new Request(url, { method: "PUT", body: JSON.stringify({ wahlen: { ...neu!.wahlen, klassifizierer: neu!.klassifiziererErbeten } }) }), url, q);
    expect(put.status).toBe(200);
    const [gegeben] = liesAgenten(dir);
    expect(gegeben!.wahlen.klassifizierer).toEqual([SATZ]);
    expect(gegeben!.klassifiziererErbeten).toBeUndefined();
    const nachher = agentAnDerTuer({ agent: gegeben!.id }, [eigeneAnsicht(gegeben!)], ["klassifizierer"]);
    expect(nachher.ok && nachher.tuer.body.klassifizierer).toEqual([SATZ]);
  });
  test("was erbeten und hier nicht gegeben ist, reist weiter, wie die Datei es schrieb", async () => {
    const dir = ordner();
    const a = eigenerAgent({ name: "Weiter", wahlen: {} }, gut, [], 1, { importiert: true, mit: { klassifiziererErbeten: [SATZ] } });
    if (typeof a === "string") throw new Error(a);
    schreibAgenten(dir, [a]);
    const ex = await setupAusAgent(a, { bibliothek: leer });
    if (typeof ex === "string") throw new Error(ex);
    expect(ex.datei.seats[0]!.may.klassifizierer).toEqual([SATZ]);
    const d = agentDatei(eigeneAnsicht(a));
    if (typeof d === "string") throw new Error(d);
    expect((d.datei.wahlen as Record<string, unknown>).klassifizierer).toEqual([SATZ]);
    // ...und die Agent-Datei kommt ebenso nur erbeten an
    const im = agentAusDatei(d.datei, {}, gut, [], 1);
    if (typeof im === "string") throw new Error(im);
    expect(im.agent.wahlen.klassifizierer).toBeUndefined();
    expect(im.agent.klassifiziererErbeten).toEqual([SATZ]);
    expect(im.gedeckelt).toContain("klassifizierer");
  });
  test("ein Team oder ein Rollensitz trägt noch keine: die Datei geht nicht durch, statt sie still fallen zu lassen", async () => {
    const a = eigenerAgent({ name: "Eins", wahlen: { klassifizierer: [SATZ] } }, gut, [], 1);
    if (typeof a === "string") throw new Error(a);
    const ex = await setupAusAgent(a, { bibliothek: leer });
    if (typeof ex === "string") throw new Error(ex);
    const zwei = mitSetupHash({ ...ex.datei, seats: [ex.datei.seats[0]!, { ...ex.datei.seats[0]!, id: "b", name: "B" }] });
    const r = await importiereSetup(zwei, { dir: ordner(), bibliothek: leer });
    expect(r.status).toBe(400);
    expect(String(r.body.error)).toContain("one-seat agent");
  });
});

describe("die eigenen Einträge der Person kommen nur mit ihrem Kreuz in die Datei", () => {
  const a = eigenerAgent({ name: "Teilen", wahlen: {} }, gut, [], 1);
  if (typeof a === "string") throw new Error(a);
  const q = { bibliothek: leer, nutzerKlassifizierer: () => [EIGEN] };
  test("nicht angekreuzt: in der Vorschau als daheim, in der Datei nicht", async () => {
    const ex = await setupAusAgent(a, q);
    if (typeof ex === "string") throw new Error(ex);
    expect(ex.klassifizierer).toEqual({ reisen: [], eigene: [{ satz: EIGEN, mit: false }] });
    expect(JSON.stringify(ex.datei)).not.toContain(EIGEN);
  });
  test("angekreuzt: ein Eintrag unter may.klassifizierer; ein Satz, der nicht ihrer ist, kommt nicht hinein", async () => {
    const ex = await setupAusAgent(a, q, [EIGEN, "a sentence that is not in her settings"]);
    if (typeof ex === "string") throw new Error(ex);
    expect(ex.datei.seats[0]!.may.klassifizierer).toEqual([EIGEN]);
    expect(ex.klassifizierer!.eigene).toEqual([{ satz: EIGEN, mit: true }]);
  });
  test("ein angekreuzter Satz mit persönlichem Text hält die Datei an wie jeder andere Text", async () => {
    const ex = await setupAusAgent(a, { ...q, privateTexte: ["./ctl.sh restart"] }, [EIGEN]);
    expect(typeof ex === "string" && ex).toContain("persönlichen Text");
  });
  test("nur die Tür des Owners liest das Kreuz; an der Selbst-Tür sieht und nimmt eine Session keinen", async () => {
    const server = { ...q, dir: ordner(), agenten: async () => [eigeneAnsicht(a)] } as unknown as SetupServer;
    const url = new URL(`http://x/api/setups/${a.id}/datei?klassifizierer=${encodeURIComponent(EIGEN)}`);
    const owner = await (await setupRoute(new Request(url), url, server, true)).json() as { datei: { seats: { may: Record<string, unknown> }[] } };
    expect(owner.datei.seats[0]!.may.klassifizierer).toEqual([EIGEN]);
    const self = await (await setupRoute(new Request(url), url, server, false)).json() as { datei: unknown; klassifizierer?: unknown };
    expect(JSON.stringify(self.datei)).not.toContain(EIGEN);
    expect(self.klassifizierer).toBeUndefined();
  });
});
