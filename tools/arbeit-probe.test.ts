// Die Aufgabe der Arbeit-Probe an einem kleinen, synthetischen Transkript: sie entsteht nur aus dem, was nach dem Schnitt kam (die nächsten
// Eingaben und was die Sitzung darauf tat), endet vor der eigenen Übergabe, und alle Arme bekommen denselben Auftrag hinter demselben Zaun.
import { describe, expect, test } from "bun:test";
import { aufgabeAus, arbeitsAuftrag, eigeneRef, ergebnisText, genannteCommits, gepaart, liesUrteil, liesZuschnitt, standAmSchnitt, umschreiben, zaunArgs, zaunEinstellungen,
  zuschnittAuftrag } from "./arbeit-probe";

const ORDNER = "/Users/x/claude-fleet.worktrees/branch-x";
const nutzer = (text: string, t: string) => JSON.stringify({ type: "user", timestamp: t, gitBranch: "branch/x", message: { role: "user", content: text } });
const ergebnis = (id: string, text: string) => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] } });
const antwort = (text: string, werkzeug?: { id: string; befehl: string }) => JSON.stringify({ type: "assistant", timestamp: "2026-11-01T10:00:05Z", message: { role: "assistant",
  model: "claude-opus-5-5", usage: { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 300, output_tokens: 5 },
  content: [{ type: "text", text }, ...(werkzeug ? [{ type: "tool_use", id: werkzeug.id, name: "Bash", input: { command: werkzeug.befehl } }] : [])] } });

const ZEILEN = [
  nutzer("VORHER-AUFTRAG: baue die Seite", "2026-11-01T10:00:00Z"),                              // 0
  antwort("VORHER-ANTWORT", { id: "a", befehl: `cd ${ORDNER} && git status` }),                  // 1
  ergebnis("a", "VORHER-ERGEBNIS clean"),                                                         // 2  ← Schnitt
  nutzer(`NACHHER-EINGABE eins: Lauf grün, mach in ${ORDNER}/tools weiter`, "2026-11-01T11:00:00Z"), // 3
  antwort("NACHHER-ANTWORT committe", { id: "b", befehl: "git commit -m x" }),                   // 4
  ergebnis("b", "NACHHER-ERGEBNIS [branch/x abc1234] x"),                                         // 5
  nutzer("NACHHER-EINGABE zwei", "2026-11-01T12:00:00Z"),                                         // 6
  antwort("NACHHER-ÜBERGABE darf nie in die Aufgabe", { id: "c", befehl: "curl -X POST $FLEET_SELF_URL/api/self/handover -d '{\"intent\":\"x\"}'" }), // 7
  nutzer("NACHHER-SPÄT", "2026-11-01T13:00:00Z"),                                                 // 8
].join("\n");

describe("die Aufgabe kommt aus dem Nachlauf", () => {
  const a = aufgabeAus(ZEILEN, 2);
  test("die nächsten Eingaben nach dem Schnitt, wörtlich", () => {
    expect(a.eingaben).toEqual([`NACHHER-EINGABE eins: Lauf grün, mach in ${ORDNER}/tools weiter`, "NACHHER-EINGABE zwei"]);
  });
  test("der Bezug trägt, was die Sitzung darauf tat, mit Ergebnis, und nichts von vorher", () => {
    expect(a.bezug).toContain("[EINGABE 1]");
    expect(a.bezug).toContain("git commit -m x");
    expect(a.bezug).toContain("[ERGEBNIS] NACHHER-ERGEBNIS [branch/x abc1234] x");
    expect(a.bezug).not.toContain("VORHER");
    expect(zuschnittAuftrag(a)).not.toContain("VORHER");
  });
  test("endet vor der eigenen Übergabe der Sitzung", () => {
    expect(a.ende).toBe("uebergabe");
    expect(a.bezug).not.toContain("NACHHER-ÜBERGABE");
    expect(a.bezug).not.toContain("NACHHER-SPÄT");
  });
  test("höchstens so viele Eingaben wie verlangt", () => {
    const eine = aufgabeAus(ZEILEN, 2, 1);
    expect(eine.eingaben).toHaveLength(1);
    expect(eine.ende).toBe("eingaben");
    expect(eine.bezug).not.toContain("EINGABE zwei");
  });
  test("Stand am Schnitt: Zeit und Branch der letzten Einträge davor", () => {
    expect(standAmSchnitt(ZEILEN, 2)).toEqual({ zeit: "2026-11-01T10:00:05Z", branch: "branch/x" });
  });
  test("genannte Commits: nur bis zum Schnitt, gemischte Hex-Wörter", () => {
    const z = [ergebnis("a", "[branch/x 1a2b3c4d] fix"), ergebnis("b", "1234567 deadbeef abc1234"), ergebnis("c", "[branch/x 9f9f9f9] später")].join("\n");
    expect(genannteCommits(z, 1)).toEqual(["1a2b3c4d", "abc1234"]);
    expect(genannteCommits(ergebnis("d", "wip:\ne9aefa17e steht"), 0)).toEqual(["e9aefa17e"]);
  });
  test("Werkzeugergebnisse als Text", () => {
    expect(ergebnisText(ergebnis("q", "eins"))).toBe("eins");
    expect(ergebnisText(nutzer("keins", "t"))).toBe("");
  });
});

describe("der Zuschnitt und der Auftrag", () => {
  const a = aufgabeAus(ZEILEN, 2);
  test("der Leser legt Machbarkeit, Umfang und Kriterien fest; leere Kriterien fallen weg, bis bleibt in den Grenzen", () => {
    const z = liesZuschnitt('{"bis":7,"machbar":"teil","grund":"g","ergaenzung":"Die Inbox meldet: grün.","kriterien":[{"text":"committet x"},{"text":" "},{"text":"nennt den Bericht"}]}', 2)!;
    expect(z).toEqual({ machbar: "teil", grund: "g", bis: 2, ergaenzung: "Die Inbox meldet: grün.", kriterien: [{ id: "k1", text: "committet x" }, { id: "k2", text: "nennt den Bericht" }] });
    expect(liesZuschnitt('{"machbar":"ja","bis":1,"ergaenzung":"verrät etwas","kriterien":[{"text":"a"}]}', 2)!.ergaenzung).toBe("");
    expect(liesZuschnitt("kein json", 2)).toBeNull();
  });
  test("der Auftrag trägt die Eingaben bis `bis` mit dem Ordner der Kopie und die Ergänzung", () => {
    const z = liesZuschnitt('{"bis":1,"machbar":"teil","ergaenzung":"Die Inbox meldet: grün.","kriterien":[{"text":"a"}]}', 2)!;
    const kopie = "/tmp/baum/bau-x-A-1";
    const auftrag = arbeitsAuftrag({ ...a, eingaben: a.eingaben.map((e) => umschreiben(e, ORDNER, kopie)) }, z, kopie);
    expect(auftrag).toContain(`mach in ${kopie}/tools weiter`);
    expect(auftrag).not.toContain(ORDNER);
    expect(auftrag).not.toContain("EINGABE zwei");
    expect(auftrag).toContain("--- IN DIESER PROBE ---\nDie Inbox meldet: grün.");
  });
  test("umschreiben ersetzt nur den ganzen Ordner, nicht einen längeren Namen mit demselben Anfang", () => {
    expect(umschreiben("/a/claude-fleet/x /a/claude-fleet.worktrees/y \"/a/claude-fleet\"", "/a/claude-fleet", "/k"))
      .toBe("/k/x /a/claude-fleet.worktrees/y \"/k\"");
  });
  test("das Urteil zählt nur ausdrücklich erfüllte Kriterien", () => {
    expect(liesUrteil('{"erfuellt":{"k1":true,"k2":"ja"}}', [{ id: "k1", text: "a" }, { id: "k2", text: "b" }, { id: "k3", text: "c" }]))
      .toEqual({ k1: true, k2: false, k3: false });
  });
});

describe("der Zaun", () => {
  const z = zaunEinstellungen("/tmp/baum", "/Users/x", "/private/tmp/claude-1", ["/private/tmp/claude-1/s"]) as { disableAllHooks: boolean; sandbox: { enabled: boolean; allowUnsandboxedCommands: boolean;
    filesystem: { allowWrite: string[]; denyWrite: string[]; denyRead: string[]; allowRead: string[] }; network: { allowedDomains: string[]; allowLocalBinding: boolean; allowUnixSockets: string[] } };
    permissions: { defaultMode: string; allow: string[] } };
  test("Bash in der Sandbox, Schreiben nur in der Kopie, kein Netz, kein Ausweg, keine Hooks", () => {
    expect(z.disableAllHooks).toBe(true);
    expect(z.sandbox.enabled).toBe(true);
    expect(z.sandbox.allowUnsandboxedCommands).toBe(false);
    expect(z.sandbox.filesystem.allowWrite).toEqual(["/tmp/baum"]);
    expect(z.sandbox.network).toMatchObject({ allowedDomains: [], allowLocalBinding: false, allowUnixSockets: [] });
  });
  test("Bash liest im Heimordner und in /tmp nur die Kopie, Bun, Playwrights Browser und Claude Codes cwd-Datei", () => {
    expect(z.sandbox.filesystem.denyRead).toEqual(["/Users/x", "/private/tmp", "/private/tmp/claude-1/s"]);
    expect(z.sandbox.filesystem.denyWrite).toEqual(["/private/tmp/claude-1/s"]);
    expect(z.sandbox.filesystem.allowRead).toEqual(["/tmp/baum", "/Users/x/.bun", "/Users/x/Library/Caches/ms-playwright", "/private/tmp/claude-1"]);
  });
  test("Bash ganz, Edit und Write nur unter der Kopie, sonst lehnt dontAsk ab", () => {
    expect(z.permissions.defaultMode).toBe("dontAsk");
    expect(z.permissions.allow).toEqual(["Bash", "Read(//tmp/baum/**)", "Edit(//tmp/baum/**)", "Write(//tmp/baum/**)"]);
    const args = zaunArgs("/tmp/baum", "claude-opus-5-5", 40);
    expect(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2)).toEqual(["--permission-mode", "dontAsk"]);
    expect(args[args.indexOf("--tools") + 1]).toBe("Bash,Read,Edit,Write,Glob,Grep");
  });
});

describe("Refs eines Branches", () => {
  test("der Branch und seine Archiv-Endungen, nicht ein Nachbar mit gleichem Anfang", () => {
    expect(eigeneRef("refs/fleet/ended/branch/daten", "daten")).toBe(true);
    expect(eigeneRef("refs/tags/archiv/daten-2026-11-04", "daten")).toBe(true);
    expect(eigeneRef("refs/tags/archiv/datengrenze-namen-474b0c51", "datengrenze-namen")).toBe(true);
    expect(eigeneRef("refs/tags/archiv/agent-lernt-fleet-r2", "agent-lernt-fleet")).toBe(true);
    expect(eigeneRef("refs/fleet/ended/branch/daten-punkt-land", "daten")).toBe(false);
    expect(eigeneRef("refs/tags/archiv/datengrenze-namen-474b0c51", "daten")).toBe(false);
  });
});

describe("gepaarte Unterschiede", () => {
  test("Mittel, Streuung, Intervall und Zählung je Schnitt", () => {
    const g = gepaart([0.5, 0.6, 0.4], [0.5, 0.4, 0.5]);
    expect(g.n).toBe(3);
    expect(g.mittel).toBeCloseTo(0.1 / 3, 6);
    expect(g.vorn).toBe(1);
    expect(g.gleich).toBe(1);
    expect(g.dahinter).toBe(1);
    expect(g.ci).toBeCloseTo(4.303 * g.sd / Math.sqrt(3), 6);
  });
});
