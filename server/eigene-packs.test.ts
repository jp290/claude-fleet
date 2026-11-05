// EIGENE PACKS (server/eigene-packs.ts): was die Tür annimmt, wie die Datei liegt, und dass ein eigener Pack keinen aus dem Register schattet
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eigenePacksDir, eigenerPackDerTuer, liesEigenePacks, PRIVATER_OWNER_PACK_ID, schreibEigenenPack, setzePackMarke } from "./eigene-packs";

const dir = mkdtempSync(join(tmpdir(), "eigene-packs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const REGISTER = new Set(["made-with-love"]);
const gut = { id: "mein-agent", useWhen: "Wenn du an einer Rezeptsammlung arbeitest.", text: "# Mein Agent\n\nText." };

describe("die Tür", () => {
  test("nimmt genau id, useWhen und text; eine Register-Id, eine zweite Zeile im useWhen oder ein Text ohne Titel nicht", () => {
    expect(eigenerPackDerTuer(gut, REGISTER)).toEqual({ ok: true, pack: gut });
    for (const schlecht of [{ ...gut, id: "made-with-love" }, { ...gut, useWhen: "a\nb" }, { ...gut, useWhen: "x".repeat(121) },
      { ...gut, text: "kein Titel" }, { ...gut, id: "Gross" }, { ...gut, mcp: { name: "x" } }, { ...gut, text: `# T\n${"x".repeat(64_001)}` }])
      expect(eigenerPackDerTuer(schlecht, REGISTER).ok).toBe(false);
  });
  test("den privaten Pack des Owners schreibt nur die Orchestratorin, denn er steht in ihrem Start", () => {
    const privat = { ...gut, id: PRIVATER_OWNER_PACK_ID };
    expect(eigenerPackDerTuer(privat, REGISTER).ok).toBe(false);
    expect(eigenerPackDerTuer(privat, REGISTER, true)).toEqual({ ok: true, pack: privat });
  });
});

describe("der Platz der Person (working-with-the-owner)", () => {
  const platz = { ...gut, id: "working-with-the-owner", text: "# Working with the owner\n\nIhr Text." };
  const mitRegister = new Set(["made-with-love", "working-with-the-owner"]);
  test("ein Sitz der Person schreibt ihn, und er ist persönlich", () => {
    expect(eigenerPackDerTuer(platz, mitRegister)).toEqual({ ok: true, pack: { ...platz, personal: true } });
  });
  test("ein Kind und ein Sitz aus einer fremden Datei bekommen ihn nie, mit 409, und schreiben mit einer eigenen Kennung wie sonst", () => {
    const abgelehnt = eigenerPackDerTuer(platz, mitRegister, false, "kind");
    expect(abgelehnt).toMatchObject({ ok: false, status: 409 });
    expect(abgelehnt.ok === false && abgelehnt.error).toContain("only a seat of the person");
    expect(eigenerPackDerTuer({ ...platz, personal: false }, mitRegister, false, "datei").ok).toBe(false);
    expect(eigenerPackDerTuer({ ...platz, id: "mein-agent" }, mitRegister, false, "kind")).toMatchObject({ ok: true });
  });
  test("die Absage zeigt nie auf niemanden: das Kind an seinen Öffner, ein Sitz aus einer Datei, den die Person selbst öffnete, an die Person", () => {
    const text = (fremd: "kind" | "datei"): string => { const a = eigenerPackDerTuer(platz, mitRegister, false, fremd); return a.ok ? "" : a.error; };
    expect(text("kind")).toContain("the seat that opened you");
    expect(text("datei")).not.toContain("the seat that opened you");
    expect(text("datei")).toContain("Tell the person");
  });
});

describe("die Datei", () => {
  test("geschrieben und gelesen ist derselbe Pack; ein zweites Schreiben ersetzt; eine kaputte Datei wird übersprungen", () => {
    const erst = schreibEigenenPack(dir, gut, "Slot 8", 123);
    expect(erst.ersetzt).toBe(false);
    expect(erst.pack).toMatchObject({ id: "mein-agent", titel: "Mein Agent", text: gut.text, useWhen: gut.useWhen, von: "Slot 8", am: 123 });
    expect(schreibEigenenPack(dir, { ...gut, text: "# Mein Agent\n\nNeu." }, "Slot 8").ersetzt).toBe(true);
    writeFileSync(join(eigenePacksDir(dir), "kaputt.md"), "kein Kopf");
    expect(liesEigenePacks(dir).map((p) => [p.id, p.text])).toEqual([["mein-agent", "# Mein Agent\n\nNeu."]]);
  });
});

describe("die Marke: reist, bleibt daheim, oder von vor der Marke", () => {
  test("ein Pack, den die Tür schreibt, trägt seine Marke in der Datei: ohne personal reist er, mit personal: true bleibt er daheim", () => {
    const d = mkdtempSync(join(tmpdir(), "eigene-packs-marke-"));
    try {
      schreibEigenenPack(d, { id: "reist", useWhen: "x", text: "# Reist\n\nText." }, "Slot 8");
      schreibEigenenPack(d, { id: "daheim", useWhen: "x", text: "# Daheim\n\nText.", personal: true }, "Slot 8");
      const je = Object.fromEntries(liesEigenePacks(d).map((p) => [p.id, p]));
      expect([je.reist?.personal, je.reist?.vorStand]).toEqual([undefined, undefined]);
      expect([je.daheim?.personal, je.daheim?.vorStand]).toEqual([true, undefined]);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  test("ein Pack von vor der Marke (keine Zeile personal in seinem Kopf) gilt als persönlich, bis jemand ihn freigibt", () => {
    const d = mkdtempSync(join(tmpdir(), "eigene-packs-alt-"));
    try {
      mkdirSync(eigenePacksDir(d), { recursive: true });
      writeFileSync(join(eigenePacksDir(d), "alt.md"), '---\nuseWhen: "x"\nvon: "Slot 3"\nam: 5\n---\n# Alt\n\nText.\n');
      expect(liesEigenePacks(d)[0]).toMatchObject({ id: "alt", personal: true, vorStand: true });
      // freigeben tut nur die Person im Teilen-Fenster (setzePackMarke), nie ein Neuschreiben durch den Agenten (D1)
      schreibEigenenPack(d, { id: "alt", useWhen: "x", text: "# Alt\n\nText.", personal: false }, "Slot 3");
      expect(liesEigenePacks(d)[0]).toMatchObject({ personal: true });
      setzePackMarke(d, "alt", false);
      expect(liesEigenePacks(d)[0]?.personal).toBeUndefined();
      expect(liesEigenePacks(d)[0]?.vorStand).toBeUndefined();
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  test("D1: Neuschreiben gibt keinen Pack frei: ein markierter und ein unmarkierter bleiben daheim, ohne Flag und mit personal: false; ein freier bleibt frei und lässt sich anheben", () => {
    const d = mkdtempSync(join(tmpdir(), "eigene-packs-d1-"));
    try {
      mkdirSync(eigenePacksDir(d), { recursive: true });
      writeFileSync(join(eigenePacksDir(d), "alt.md"), '---\nuseWhen: "x"\nvon: "Slot 3"\nam: 5\n---\n# Alt\n\nSENTINEL-4711.\n');
      schreibEigenenPack(d, { id: "marke", useWhen: "x", text: "# Marke\n\nSENTINEL-4711.", personal: true }, "Slot 3");
      schreibEigenenPack(d, { id: "frei", useWhen: "x", text: "# Frei\n\nText." }, "Slot 3");
      for (const id of ["alt", "marke"]) {
        schreibEigenenPack(d, { id, useWhen: "x", text: `# ${id}\n\nSENTINEL-4711 neu.` }, "Slot 8");
        expect([id, liesEigenePacks(d).find((p) => p.id === id)?.personal]).toEqual([id, true]);
        schreibEigenenPack(d, { id, useWhen: "x", text: `# ${id}\n\nSENTINEL-4711 noch einmal.`, personal: false }, "Slot 8");
        expect([id, liesEigenePacks(d).find((p) => p.id === id)?.personal]).toEqual([id, true]);
      }
      schreibEigenenPack(d, { id: "frei", useWhen: "x", text: "# Frei\n\nText neu." }, "Slot 8");
      expect(liesEigenePacks(d).find((p) => p.id === "frei")?.personal).toBeUndefined();
      schreibEigenenPack(d, { id: "frei", useWhen: "x", text: "# Frei\n\nText neu.", personal: true }, "Slot 8");
      expect(liesEigenePacks(d).find((p) => p.id === "frei")?.personal).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  test("D1c: ein von der Person freigegebener Pack fällt auf „bleibt daheim“ zurück, wenn ein Sitz einen anderen Text schreibt; derselbe Text bleibt frei, und die Person gibt ihn wieder frei", () => {
    const d = mkdtempSync(join(tmpdir(), "eigene-packs-d1c-"));
    try {
      schreibEigenenPack(d, { id: "alt", useWhen: "x", text: "# Alt\n\nSENTINEL-4711.", personal: true }, "Slot 3");
      setzePackMarke(d, "alt", false); // die Person gibt genau diesen Text frei
      expect(liesEigenePacks(d)[0]).toMatchObject({ id: "alt" });
      expect(liesEigenePacks(d)[0]?.personal).toBeUndefined();
      // derselbe Text: bleibt frei
      expect(schreibEigenenPack(d, { id: "alt", useWhen: "x", text: "# Alt\n\nSENTINEL-4711." }, "Slot 8").zurueckDaheim).toBe(false);
      expect(liesEigenePacks(d)[0]?.personal).toBeUndefined();
      // ein anderer Text, auch mit personal: false im Body: zurück daheim, und die Tür erfährt es
      const neu = schreibEigenenPack(d, { id: "alt", useWhen: "x", text: "# Alt\n\nSENTINEL-4711 und mehr.", personal: false }, "Slot 8");
      expect([neu.zurueckDaheim, liesEigenePacks(d)[0]?.personal, liesEigenePacks(d)[0]?.freigegeben]).toEqual([true, true, undefined]);
      // ein weiteres Neuschreiben bleibt daheim; erst die Person gibt ihn wieder frei, und dann gilt die Freigabe dem neuen Text
      schreibEigenenPack(d, { id: "alt", useWhen: "x", text: "# Alt\n\nNoch einmal." }, "Slot 8");
      expect(liesEigenePacks(d)[0]?.personal).toBe(true);
      setzePackMarke(d, "alt", false);
      expect(liesEigenePacks(d)[0]?.personal).toBeUndefined();
      expect(schreibEigenenPack(d, { id: "alt", useWhen: "y", text: "# Alt\n\nNoch einmal." }, "Slot 8").zurueckDaheim).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  test("der private Pack des Owners bleibt daheim, auch wenn seine Datei die Marke false trüge", () => {
    const d = mkdtempSync(join(tmpdir(), "eigene-packs-owner-"));
    try {
      schreibEigenenPack(d, { id: PRIVATER_OWNER_PACK_ID, useWhen: "x", text: "# Owner\n\nText.", personal: false }, "Slot 1");
      expect(liesEigenePacks(d)[0]?.personal).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
