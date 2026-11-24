// DIE VORLAGE ALS DATEI (server/vorlagen.ts): aus der Bibliothek gebaut, geht sie durch dieselbe Prüfung wie jede Setup-Datei; die Kanten sind
// reports-to zur Leitung, jede Rolle liest ihren Pack mit dessen heutigem Hash, und ein fehlender Pack ist ein Satz statt einer halben Vorlage.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashText, importiereSetup, liesShelf, pruefeSetupDatei, roleStein, type SetupDatei } from "./setup-datei";
import { SPEICHER_DATEI } from "../src/k15-speicher";
import type { SeatKnowledge } from "./sitz-wissen";
import { FLEETBOT_PACKS, FLEETBOT_PLATZ, LEAD_WITH_BUILDERS, LEITUNG_ERBITTET, STANDARD_AGENT, STANDARD_PACKS, SUPER_FLEETBOT, VORLAGEN, vorlageDatei } from "./vorlagen";

const pack = (id: string, text: string) => ({ id, useWhen: `When ${id}.`, sources: [{ path: `docs/packs/${id}.md`, anchor: `# ${id}` }], text, weg: "start" as const, zurWahl: true as const });
const bibliothek = (ids: readonly string[]): SeatKnowledge => ({ tree: "fleet", repoRoot: "/fleet", head: "a".repeat(40),
  packs: ids.map((id) => pack(id, `# ${id}\n\nText of ${id}.\n`)) });
const ALLE = ["operating-a-constellation", "fleet-doors-setups", "setting-up-agents", "working-for-a-seat", "clean-and-effective-code"];

describe("vorlageDatei", () => {
  test("lead-with-builders: drei Sitze, zwei reports-to-Kanten zur Leitung; die Team-Rollen kommen aus dem Regal, mit Stufe und Modus, und die Datei besteht die Prüfung", () => {
    const d = vorlageDatei(LEAD_WITH_BUILDERS, bibliothek(ALLE)) as SetupDatei;
    expect(typeof d).toBe("object");
    expect(pruefeSetupDatei(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(d.seats.map((s) => [s.id, s.start.role, s.worksWith.reportsTo ?? null])).toEqual([["lead", "leitung", null], ["builder", "builder", "lead"], ["checker", "checker", "lead"]]);
    expect(d.edges).toEqual([{ from: "builder", to: "lead", kind: "reports-to" }, { from: "checker", to: "lead", kind: "reports-to" }]);
    // die Leitung bleibt die eigene Rolle der Vorlage, trägt die Tür-Packs und setting-up-agents wörtlich (Auftrag
    // Leitung: sie führt, bevor sie ihren ersten Sitz öffnet); ihr zweites Führungs-Pack kommt als Skill über ihre Lese-Liste.
    // Builder und Checker sind die Steine des Regals, wörtlich; der Builder trägt keinen Pack (Fixrunde 1, F): sein Rahmen kommt als Fleets Notiz
    // der ersten Nachricht, seine Bauregel steht in seinem eigenen Text.
    expect(d.roles.map((r) => [r.id, r.packs.map((p) => [p.id, p.hash])])).toEqual([
      ["leitung", [["fleet-doors-setups", hashText("# fleet-doors-setups\n\nText of fleet-doors-setups.\n")], ["setting-up-agents", hashText("# setting-up-agents\n\nText of setting-up-agents.\n")]]], ["builder", []],
      ["checker", [["clean-and-effective-code", hashText("# clean-and-effective-code\n\nText of clean-and-effective-code.\n")]]]]);
    for (const rid of ["builder", "checker"]) {
      const stein = roleStein(rid, null);
      const rolle = d.roles.find((r) => r.id === rid);
      expect(rolle?.start).toEqual(stein?.role.start);
      expect(rolle).toMatchObject({ stufe: stein?.role.stufe, modus: stein?.role.modus, rights: stein?.role.rights });
    }
    // das Führungs-Pack der Leitung reist als Skill (way skill): der Start trägt die useWhen-Zeile, nicht die 19 kB (Fixrunde 1, B/C)
    const operating = d.packs.find((p) => p.id === "operating-a-constellation");
    expect(operating?.way).toBe("skill");
    expect(d.seats[0]!.reads.map((r) => r.id)).toEqual(["operating-a-constellation"]);
    // der Builder trägt keinen Pack (Fixrunde 1, F), und der Checker trägt „lesen“: ein Team-Sitz in ihm ändert keine Datei
    expect(d.roles.find((r) => r.id === "builder")?.packs.map((p) => p.id)).toEqual([]);
    expect(d.roles.find((r) => r.id === "checker")).toMatchObject({ stufe: "lesen", modus: "auto" });
    // die eigene Rolle der Vorlage trägt kein Bundel, und die Leitung erbittet die Rechte, die kein Rollenbundel trägt — erbeten, nicht gewährt
    // (der Import deckelt sie); der Builder nennt, was er zum Bauen und Berichten braucht, Checker und Researcher lesen (FALTE S5)
    expect(d.roles.find((r) => r.id === "leitung")?.rights).toEqual([]);
    expect(d.roles.find((r) => r.id === "builder")?.rights).toEqual(["land.branch"]);
    expect(d.roles.find((r) => r.id === "checker")?.rights).toEqual([]);
    expect((d.seats[0]!.may.rechte as { recht: string[] }).recht).toEqual([...LEITUNG_ERBITTET]);
    // und sie erbittet genau das, was ihr Team braucht (FALTE S5): das Öffnen (seat.open) und das Landen des
    // Builder-Zweigs (land.branch, nie weiter als sie — server/kind-weite.ts), die Rechte, die kein Rollenbundel
    // trägt, und das „passt“ auf die Spitzen ihrer Kinder
    expect([...LEITUNG_ERBITTET]).toEqual(["seat.open", "land.branch", "role.form", "setup.save", "setup.export", "setup.import", "branch.passt"]);
    expect(d.seats.slice(1).every((s) => s.may.rechte === null)).toBe(true);
    // jeder Ordner ist ein leerer Platz: wer die Vorlage startet, wählt ihn
    expect(d.seats.every((s) => s.start.folder?.personal === true && s.start.folder.hint === null)).toBe(true);
  });
  test("super-fleetbot: ein Sitz ohne Rolle mit Zweck, liest die allgemeinen Packs mit Text, der persönliche Platz reist leer, und die Datei besteht die Prüfung", () => {
    const d = vorlageDatei(SUPER_FLEETBOT, bibliothek([...FLEETBOT_PACKS, ...ALLE])) as SetupDatei;
    expect(typeof d).toBe("object");
    expect(pruefeSetupDatei(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(d.seats.length).toBe(1);
    expect(d.seats[0]!.start.role).toBeUndefined();
    expect(d.seats[0]!.start.purpose?.text.length).toBeGreaterThan(200);
    expect(d.seats[0]!.reads.map((r) => r.id)).toEqual([...FLEETBOT_PACKS, FLEETBOT_PLATZ.id]);
    expect(FLEETBOT_PACKS).toContain("fleet-doors-seats");
    expect(FLEETBOT_PACKS).toContain("fleet-doors-setups");
    // setting-up-agents reist mit (Auftrag Leitung Punkt 2): auch der FleetBot führt, bevor er seinen ersten Sitz öffnet
    expect(FLEETBOT_PACKS).toContain("setting-up-agents");
    const std = vorlageDatei(STANDARD_AGENT, bibliothek([...STANDARD_PACKS, ...ALLE])) as SetupDatei;
    expect(std.seats[0]!.reads.map((r) => r.id)).toEqual([...STANDARD_PACKS, FLEETBOT_PLATZ.id]);
    expect(STANDARD_PACKS).toContain("fleet-doors-seats");
    const platz = d.packs.find((p) => p.id === FLEETBOT_PLATZ.id)!;
    expect([platz.text, platz.hash, platz.personal]).toEqual([null, null, true]);
    expect(d.packs.filter((p) => p.id !== FLEETBOT_PLATZ.id).every((p) => typeof p.text === "string" && p.hash !== null)).toBe(true);
    expect(vorlageDatei(SUPER_FLEETBOT, bibliothek(["fleet-doors"]))).toContain("needs the pack");
  });
  test("ein Pack, den die Bibliothek nicht hat, und eine unbekannte Vorlage sind ein Satz", () => {
    expect(vorlageDatei(LEAD_WITH_BUILDERS, bibliothek(["fleet-doors-setups", "clean-and-effective-code"]))).toContain("needs the pack „setting-up-agents“");
    expect(vorlageDatei("keine", bibliothek(ALLE))).toContain(`Fleet's templates: ${VORLAGEN.map((v) => v.id).join(", ")}`);
  });
  test("der Import legt die Team-Rollen aus dem Regal auf das Regal des Empfängers — mit Stufe und Modus, ohne Freigabe (keine Rechte), und die Sitze bleiben wie sie waren", async () => {
    const d = vorlageDatei(LEAD_WITH_BUILDERS, bibliothek(ALLE)) as SetupDatei;
    const dir = mkdtempSync(join(tmpdir(), "vorlage-import-"));
    try {
      const r = await importiereSetup(JSON.parse(JSON.stringify(d)), { dir, bibliothek: () => bibliothek([]) }, { schreiben: true, jetzt: 1 });
      expect(r.status).toBe(201);
      const regal = liesShelf(dir);
      // dieselben Steine wie zu Hause, bytegleich, mit Stufe und Modus
      for (const rid of ["builder", "checker"]) {
        const daheim = roleStein(rid, null);
        const dort = regal.roles?.find((x) => x.id === rid);
        expect(dort?.start).toEqual(daheim?.role.start);
        expect(dort).toMatchObject({ stufe: daheim?.role.stufe, modus: daheim?.role.modus, rights: daheim?.role.rights });
      }
      // das Team hat auto fest (server/setup-datei.ts#seatWissen): jede Position trägt den Modus auto, die Leitung erbittet weiter ihre Rechte
      const state = JSON.parse(await Bun.file(join(dir, SPEICHER_DATEI)).text()) as { konstellationen?: { positionen?: { id?: string; sitz?: { darf?: { modus?: string | null } } }[] }[] };
      const modi = (state.konstellationen?.[0]?.positionen ?? []).map((p) => [p.id, p.sitz?.darf?.modus ?? null]);
      expect(modi).toEqual([["lead", "auto"], ["builder", "auto"], ["checker", "auto"]]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
