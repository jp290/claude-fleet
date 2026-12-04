// Der Schnitt und der Schlüssel der Nachfolge-Probe an einem kleinen, synthetischen Transkript: geschnitten wird am Ende des Turns, in dem
// die Basis erreicht ist; der Schlüssel liest nur, was danach kam, und endet vor der eigenen Übergabe der Sitzung.
import { describe, expect, test } from "bun:test";
import { briefAus, FRAGEN, kopieBis, liesBewertung, liesSchluessel, liesTranskript, nachlaufAb, schluesselAuftrag, schnittIn, sitzArt,
  jeKategorie, streuung, uebereinstimmung, uebergabeAus, uebergabeAusVersuch } from "./nachfolge-probe";

const nutzer = (text: string, t: string) => JSON.stringify({ type: "user", timestamp: t, message: { role: "user", content: text } });
const ergebnis = (id: string) => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
const antwort = (text: string, kontext: number, werkzeug?: { id: string; befehl: string }) => JSON.stringify({ type: "assistant",
  message: { role: "assistant", model: "claude-opus-5-5", usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: kontext - 10, output_tokens: 5 },
    content: [{ type: "text", text }, ...(werkzeug ? [{ type: "tool_use", id: werkzeug.id, name: "Bash", input: { command: werkzeug.befehl } }] : [])] } });

// Fenster 1000 Tokens, Basis 30 %: die Antwort in Zeile 4 erreicht 310 (31 %), ihr Turn endet vor der Eingabe in Zeile 6
const ZEILEN = [
  nutzer("VORHER-AUFTRAG: baue die Seite", "t0"),                                   // 0
  antwort("VORHER-ANTWORT lese Dateien", 200, { id: "a", befehl: "git status" }),   // 1
  ergebnis("a"),                                                                     // 2
  antwort("VORHER-ZWISCHENSTAND", 250),                                              // 3
  antwort("VORHER-LETZTE Antwort des Turns", 310, { id: "b", befehl: "bun test" }),  // 4  ← Basis erreicht
  ergebnis("b"),                                                                     // 5  ← Schnitt: letzte Zeile der Kopie
  nutzer("NACHHER-EINGABE eins: ja, Freigabe für Branch x", "t1"),                 // 6
  antwort("NACHHER-ANTWORT setze Branch x fort", 330, { id: "c", befehl: "git commit -m x" }), // 7
  ergebnis("c"),                                                                     // 8
  nutzer("NACHHER-EINGABE zwei", "t2"),                                              // 9
  antwort("NACHHER-ÜBERGABE-TEXT darf nie in den Schlüssel", 350,
    { id: "d", befehl: "curl -X POST $FLEET_SELF_URL/api/self/handover -d '{\"intent\":\"x\"}'" }), // 10
  nutzer("NACHHER-SPÄT", "t3"),                                                      // 11
].join("\n");

describe("der Schnitt", () => {
  const ee = liesTranskript(ZEILEN);
  test("am Ende des Turns, in dem die Basis zuerst erreicht ist", () => {
    const s = schnittIn(ee, 30, 1000)!;
    expect(s.ueber).toBe(4);
    expect(s.zeile).toBe(5);
    expect(s.fuellPct).toBe(31);
  });
  test("keine Basis erreicht, kein Fenster oder vorher kompaktiert: kein Schnitt", () => {
    expect(schnittIn(ee, 40, 1000)).toBeNull();
    expect(schnittIn(ee, 30, null)).toBeNull();
    const kompakt = liesTranskript([JSON.stringify({ type: "system", subtype: "compact_boundary" }), ZEILEN].join("\n"));
    expect(schnittIn(kompakt, 30, 1000)).toBeNull();
  });
  test("die Kopie trägt genau die Zeilen bis zum Schnitt", () => {
    const k = kopieBis(ZEILEN, 5);
    expect(k.text.trimEnd().split("\n")).toEqual(ZEILEN.split("\n").slice(0, 6));
    expect(k.text).not.toContain("NACHHER");
    expect(k.repariert).toBe(0);
  });
  test("ein Eintrag, dessen Vorgänger nicht in der Datei steht, hängt in der Kopie am vorigen; die anderen bleiben Byte für Byte", () => {
    const z = [JSON.stringify({ type: "user", uuid: "u1", parentUuid: null, message: { content: "a" } }),
      JSON.stringify({ type: "assistant", uuid: "u2", parentUuid: "u1", message: { content: "b" } }),
      JSON.stringify({ type: "user", uuid: "u3", parentUuid: "fehlt", message: { content: "c" } }),
      JSON.stringify({ type: "assistant", uuid: "u4", parentUuid: "u3", message: { content: "d" } })];
    const k = kopieBis(z.join("\n"), 3);
    const aus = k.text.trimEnd().split("\n");
    expect(k.repariert).toBe(1);
    expect(JSON.parse(aus[2]!).parentUuid).toBe("u2");
    expect([aus[0], aus[1], aus[3]]).toEqual([z[0], z[1], z[3]]);
  });
});

describe("der Schlüssel", () => {
  const ee = liesTranskript(ZEILEN);
  const n = nachlaufAb(ee, 5);
  test("kommt nur aus dem Transkript nach dem Schnitt", () => {
    expect(n.text).toContain("NACHHER-EINGABE eins");
    expect(n.text).toContain("NACHHER-ANTWORT");
    expect(n.text).toContain("git commit -m x");
    expect(n.text).not.toContain("VORHER");
    expect(n.eingaben).toBe(2);
  });
  test("endet vor der eigenen Übergabe der Sitzung", () => {
    expect(n.ende).toBe("uebergabe");
    expect(n.text).not.toContain("NACHHER-ÜBERGABE");
    expect(n.text).not.toContain("NACHHER-SPÄT");
    expect(schluesselAuftrag(n.text)).not.toContain("VORHER");
  });
  test("endet an Fleets echtem Hinweis", () => {
    const mitHinweis = liesTranskript([...ZEILEN.split("\n").slice(0, 9), nutzer("[fleet] Your context is at 33% …", "t2"),
      antwort("NACHHER-NACH-HINWEIS", 340)].join("\n"));
    const h = nachlaufAb(mitHinweis, 5);
    expect(h.ende).toBe("hinweis");
    expect(h.text).not.toContain("NACH-HINWEIS");
  });
  test("der Leser liefert Punkte; fremde Kategorien und leere Sätze fallen weg", () => {
    const p = liesSchluessel('Hier: {"punkte":[{"id":"x","kategorie":"offen","text":"Branch x fertig bauen"},{"kategorie":"quatsch","text":"y"},'
      + '{"kategorie":"frage","text":"  "},{"kategorie":"frage","text":"Freigabe für Branch x"}]}');
    expect(p).toEqual([{ id: "p1", kategorie: "offen", text: "Branch x fertig bauen" }, { id: "p2", kategorie: "frage", text: "Freigabe für Branch x" }]);
    expect(liesBewertung('{"treffer":{"p1":true,"p2":"ja"}}', p)).toEqual({ p1: true, p2: false });
  });
});

describe("die Arme", () => {
  test("Arm A: die Übergabe aus dem Protokoll der Tür geht als intent in den Brief der Self-Tür", () => {
    const intent = uebergabeAus([{ methode: "GET", pfad: "/api/self", koerper: "" },
      { methode: "POST", pfad: "/api/self/handover", koerper: '{"intent":"Offen: Branch x"}' }]);
    expect(intent).toBe("Offen: Branch x");
    const brief = briefAus(intent, ["1. lies"], "/ordner", 0);
    expect(brief).toContain("Offen: Branch x");
    expect(brief).toContain("1. lies");
    expect(briefAus(null, [], "/ordner", 0)).toContain("did not write down");
  });
  test("Sitzart aus Ordner und erster Eingabe", () => {
    expect(sitzArt("-Users-a-claude-fleet-worktrees-branch-x", "")).toBe("bau");
    expect(sitzArt("-Users-a-claude-fleet", "[fleet-zustellung · Gruendungs-/Bind-Brief (Program-MAIN, Orchestratorin)")).toBe("program-main");
    expect(sitzArt("-Users-a-claude-fleet", "[fleet-delivery · succession brief · next step: continue the orchestration")).toBe("orchestrator");
    expect(sitzArt("-Users-a-claude-fleet", "hallo")).toBe("session");
  });
  test("dieselben Fragen nennen alle vier Kategorien", () => {
    for (const w of ["Offene Punkte", "Wartende Fragen", "Schon geprüft", "Laufende Pflichten"]) expect(FRAGEN).toContain(w);
  });
  test("Streuung", () => {
    expect(streuung([0.5])).toBe(0);
    expect(streuung([0, 1])).toBeCloseTo(Math.SQRT1_2, 6);
  });
});

describe("die Gegenprobe des Lesers", () => {
  test("zählt gleiche Punkturteile und die Quoten beider", () => {
    expect(uebereinstimmung({ p1: true, p2: false, p3: true }, { p1: true, p2: true, p3: true })).toEqual({ gleich: 2, n: 3, quoteA: 2 / 3, quoteB: 1 });
  });
});

describe("Arm A: eine Übergabe, die das Tor ablehnte", () => {
  test("wird aus dem Heredoc oder dem -d des Befehls gelesen", () => {
    expect(uebergabeAusVersuch(["curl -s -X POST \"$FLEET_SELF_URL/api/self/handover\" --data-binary @- <<'EOF'\n{\"intent\": \"Offen: x\"}\nEOF"])).toBe("Offen: x");
    expect(uebergabeAusVersuch(["curl -X POST $FLEET_SELF_URL/api/self/handover -d '{\"intent\":\"kurz\"}'"])).toBe("kurz");
    expect(uebergabeAusVersuch(["git status", "echo intent"])).toBeNull();
  });
});

describe("je Kategorie", () => {
  test("zählt Treffer und Punkte je Kategorie", () => {
    expect(jeKategorie([{ id: "p1", kategorie: "offen", text: "a" }, { id: "p2", kategorie: "offen", text: "b" }, { id: "p3", kategorie: "frage", text: "c" }],
      { p1: true, p2: false, p3: true })).toEqual({ offen: { treffer: 1, n: 2 }, frage: { treffer: 1, n: 1 } });
  });
});
