// Die Kette eines Claude-Transkripts vor dem Fortsetzen, an synthetischen Einträgen: ein Nutzer- oder Antwort-Eintrag, dessen Vorgänger
// nie in die Datei kam, hängt danach am Eintrag davor, und alles andere bleibt Byte für Byte, damit `claude --resume` das ganze Gespräch
// lädt (Messung: docs/messungen/2026-12-03-resume-luecke.md).
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heileTranskriptKette, ketteHeilen } from "./transkript-kette";

const zeile = (o: Record<string, unknown>) => JSON.stringify(o);
const nutzer = (uuid: string, parentUuid: string | null, text: string) => zeile({ type: "user", uuid, parentUuid, isSidechain: false,
  message: { role: "user", content: text } });
const antwort = (uuid: string, parentUuid: string, text: string) => zeile({ type: "assistant", uuid, parentUuid, isSidechain: false,
  message: { role: "assistant", content: [{ type: "text", text }] } });

// u1 ← a1 ← u2 ← a2, dann u3 auf einen Vorgänger, den es in der Datei nicht gibt (Claude Code 2.1.292–2.1.325), dann a3 ← u3
const MIT_LUECKE = [
  nutzer("u1", null, "Abschnitt 0, Codewort"),
  antwort("a1", "u1", "ok 0"),
  zeile({ type: "last-prompt", lastPrompt: "x", sessionId: "s" }),
  nutzer("u2", "a1", "Abschnitt 1"),
  antwort("a2", "u2", "ok 1"),
  zeile({ type: "api-request", sessionId: "s" }),
  nutzer("u3", "nie-geschrieben", "Abschnitt 2"),
  antwort("a3", "u3", "ok 2"),
  "",
];

/** Was `claude --resume` lädt: vom letzten Eintrag die `parentUuid` rückwärts, bis ein Vorgänger fehlt. */
function geladen(jsonl: string): string[] {
  const e = jsonl.split("\n").filter(Boolean).map((z) => JSON.parse(z) as Record<string, unknown>).filter((x) => typeof x.uuid === "string");
  const nach = new Map(e.map((x) => [x.uuid as string, x]));
  const kette: string[] = [];
  for (let x = e.at(-1); x; x = typeof x.parentUuid === "string" ? nach.get(x.parentUuid) : undefined) kette.unshift(x.uuid as string);
  return kette;
}

describe("ketteHeilen", () => {
  test("ohne Heilung beginnt das Gespräch an der Lücke, mit Heilung beim ersten Eintrag", () => {
    expect(geladen(MIT_LUECKE.join("\n"))).toEqual(["u3", "a3"]);
    const h = ketteHeilen(MIT_LUECKE.join("\n"));
    expect(h.repariert).toBe(1);
    expect(geladen(h.text)).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
  });

  test("nur der Eintrag an der Lücke ändert sich; jede andere Zeile und das Zeilenende bleiben Byte für Byte", () => {
    const aus = ketteHeilen(MIT_LUECKE.join("\n")).text.split("\n");
    expect(aus.length).toBe(MIT_LUECKE.length);
    for (const [i, z] of MIT_LUECKE.entries()) if (i !== 6) expect(aus[i]).toBe(z);
    expect(JSON.parse(aus[6]!)).toEqual({ ...JSON.parse(MIT_LUECKE[6]!), parentUuid: "a2" });
  });

  test("eine heile Kette, der Anfang (parentUuid null), Sidechains und kaputte Zeilen bleiben unberührt", () => {
    const heil = MIT_LUECKE.filter((_, i) => i < 6).join("\n");
    expect(ketteHeilen(heil)).toEqual({ text: heil, repariert: 0 });
    const neben = [heil, zeile({ type: "user", uuid: "s1", parentUuid: "fremd", isSidechain: true }), "{kaputt"].join("\n");
    expect(ketteHeilen(neben)).toEqual({ text: neben, repariert: 0 });
  });

  test("ein Vorgänger, der weiter unten in der Datei steht, ist keine Lücke", () => {
    const spaeter = [nutzer("u1", null, "a"), antwort("a1", "u9", "b"), nutzer("u9", "u1", "c")].join("\n");
    expect(ketteHeilen(spaeter).repariert).toBe(0);
  });

  test("zweimal geheilt ist wie einmal geheilt", () => {
    const einmal = ketteHeilen(MIT_LUECKE.join("\n")).text;
    expect(ketteHeilen(einmal)).toEqual({ text: einmal, repariert: 0 });
  });
});

describe("heileTranskriptKette an einer Datei", () => {
  const ordner = mkdtempSync(join(tmpdir(), "transkript-kette-"));
  afterAll(() => rmSync(ordner, { recursive: true, force: true }));

  test("eine Lücke: die Datei wird geheilt, die alte steht daneben, keine Zwischendatei bleibt", async () => {
    const datei = join(ordner, "luecke.jsonl");
    writeFileSync(datei, MIT_LUECKE.join("\n"));
    const r = await heileTranskriptKette(datei);
    expect(r).toEqual({ art: "geheilt", repariert: 1, sicherung: `${datei}.vor-kettenheilung` });
    expect(geladen(readFileSync(datei, "utf8"))).toEqual(["u1", "a1", "u2", "a2", "u3", "a3"]);
    expect(readFileSync(`${datei}.vor-kettenheilung`, "utf8")).toBe(MIT_LUECKE.join("\n"));
    expect(readdirSync(ordner).filter((n) => n.startsWith("luecke.jsonl")).sort()).toEqual(["luecke.jsonl", "luecke.jsonl.vor-kettenheilung"]);
  });

  test("eine heile Datei wird nicht angefasst, eine fehlende meldet sich, statt zu werfen", async () => {
    const datei = join(ordner, "heil.jsonl");
    const heil = MIT_LUECKE.slice(0, 6).join("\n");
    writeFileSync(datei, heil);
    expect(await heileTranskriptKette(datei)).toEqual({ art: "heil" });
    expect(readFileSync(datei, "utf8")).toBe(heil);
    expect(readdirSync(ordner).filter((n) => n.startsWith("heil.jsonl"))).toEqual(["heil.jsonl"]);
    expect((await heileTranskriptKette(join(ordner, "fehlt.jsonl"))).art).toBe("uebersprungen");
  });

  test("die Sicherung ist die alte Datei selbst, nicht eine Kopie, die halb geschrieben sein könnte", async () => {
    const datei = join(ordner, "inode.jsonl");
    writeFileSync(datei, MIT_LUECKE.join("\n"));
    const alt = statSync(datei).ino;
    const r = await heileTranskriptKette(datei);
    expect(r.art).toBe("geheilt");
    expect(statSync(`${datei}.vor-kettenheilung`).ino).toBe(alt);
    expect(statSync(datei).ino).not.toBe(alt);
  });

  test("nur die Zeile an der Lücke wird neu geschrieben: CRLF und ungültiges UTF-8 in den anderen Zeilen bleiben Byte für Byte", async () => {
    const datei = join(ordner, "bytes.jsonl");
    const kaputt = Buffer.from([0x7b, 0x22, 0x74, 0x22, 0x3a, 0x22, 0xc3, 0x22, 0x7d]); // {"t":"<c3>"}: kein Eintrag, ungültiges UTF-8
    const teile = MIT_LUECKE.map((z) => Buffer.from(z + (z ? "\r" : "")));
    teile.splice(2, 0, kaputt);
    const roh = Buffer.concat(teile.flatMap((b, i) => (i ? [Buffer.from("\n"), b] : [b])));
    writeFileSync(datei, roh);
    expect((await heileTranskriptKette(datei)).art).toBe("geheilt");
    const zeilenAus = readFileSync(datei).toString("latin1").split("\n"), zeilenEin = roh.toString("latin1").split("\n");
    expect(zeilenEin.flatMap((z, i) => (z === zeilenAus[i] ? [] : [i]))).toEqual([7]); // u3, die Zeile an der Lücke
    expect(zeilenAus[7]!.endsWith("\r")).toBe(true);
    expect(JSON.parse(zeilenAus[7]!).parentUuid).toBe("a2");
    expect(readFileSync(`${datei}.vor-kettenheilung`).equals(roh)).toBe(true);
  });

  test("scheitert ein Schritt, bleibt die Datei Byte für Byte und weder Sicherung noch Zwischendatei liegen herum", async () => {
    const datei = join(ordner, "scheitert.jsonl");
    writeFileSync(datei, MIT_LUECKE.join("\n"));
    writeFileSync(`${datei}.vor-kettenheilung`, "fremd");
    writeFileSync(`${datei}.vor-kettenheilung-42`, "fremd"); // beide Namen der Sicherung belegt: der Schritt, der sie anlegt, scheitert
    const r = await heileTranskriptKette(datei, () => 42);
    expect(r.art).toBe("uebersprungen");
    expect(readFileSync(datei, "utf8")).toBe(MIT_LUECKE.join("\n"));
    expect(readFileSync(`${datei}.vor-kettenheilung-42`, "utf8")).toBe("fremd");
    expect(readdirSync(ordner).filter((n) => n.startsWith("scheitert.jsonl")).sort())
      .toEqual(["scheitert.jsonl", "scheitert.jsonl.vor-kettenheilung", "scheitert.jsonl.vor-kettenheilung-42"]);
  });

  test("eine zweite Heilung derselben Datei überschreibt die erste Sicherung nicht", async () => {
    const datei = join(ordner, "zweimal.jsonl");
    writeFileSync(datei, MIT_LUECKE.join("\n"));
    await heileTranskriptKette(datei);
    writeFileSync(datei, MIT_LUECKE.join("\n"));
    const r = await heileTranskriptKette(datei, () => 42);
    expect(r).toEqual({ art: "geheilt", repariert: 1, sicherung: `${datei}.vor-kettenheilung-42` });
    expect(readFileSync(`${datei}.vor-kettenheilung`, "utf8")).toBe(MIT_LUECKE.join("\n"));
  });
});
