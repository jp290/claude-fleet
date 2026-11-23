// DAS GESPRÄCH EINES AGY-SITZES, GEFUNDEN NACH IDENTITÄT (Strang „agy-Gespräch lesen"): das kleine Modul
// hinter server.ts#AGY_HARNESS. Hier steht, dass die Suche der Messung folgt (_material/agy-format.md §A) und
// nie nach mtime rät: Hauptgespräch, im eigenen Ordner, nach dem Öffnen des Sitzes entstanden, genau eines —
// und dass ein Fehlen „kein Gespräch gefunden" heißt. Alle Fixtures sind erfunden und leben in einem Temp-Ordner.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { agyGespraech, agyNachbindung, agyTranskriptDatei, lsofHalter, readAgyKontext } from "./agy-gespraech";

const ORDNER = "/p/fleet";
const OFFEN = Date.parse("2026-11-21T09:00:00.000Z");
const NACH = "2026-11-21T09:01:00.000Z"; // der Sitz war offen, dann entstand das Gespräch
const VOR = "2026-11-21T08:00:00.000Z"; // die vergangene Besetzung redete hier schon

let wurzel: string | null = null;
afterAll(() => { if (wurzel) rmSync(wurzel, { recursive: true, force: true }); });

// jeder Test sein eigener erfundener agy-Zustand: ein frischer antigravity-cli-Ordner pro Test
let zustandNr = 0;
const eigenerZustand = (): string => {
  wurzel ??= mkdtempSync(join(tmpdir(), "fleet-agy-gespraech-"));
  zustandNr++;
  const c = join(wurzel, `zustand-${zustandNr}`);
  mkdirSync(join(c), { recursive: true });
  return c;
};

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_ALT = "33333333-3333-4333-8333-333333333333";
const ID_UNTER = "44444444-4444-4444-8444-444444444444";

/** ein erfundenes Transkript, dessen ERSTER Schritt die Erstellzeit trägt (§A); zweiter Schritt ein Modellzug */
function transkript(cliDir: string, id: string, ersteZeit: string, name = "transcript_full.jsonl"): string {
  const logs = join(cliDir, "brain", id, ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  const file = join(logs, name);
  writeFileSync(file, JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", step_index: 1, created_at: ersteZeit,
    content: "<USER_REQUEST>hallo</USER_REQUEST>" }) + "\n"
    + JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", step_index: 2, created_at: ersteZeit,
      model: "gemini-4-neon-high", input_tokens: 100, cache_read_tokens: 200 }) + "\n");
  return file;
}

/** der Index, wie §A ihn misst: conversation_id, workspace_uris (file://-URIs), parent_conversation_id */
function index(cliDir: string, zeilen: { id: string; ws: string; parent?: string }[]): void {
  const db = new Database(join(cliDir, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT, parent_conversation_id TEXT, last_modified_time TEXT, last_user_input_time TEXT)");
  for (const z of zeilen)
    db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)")
      .run(z.id, JSON.stringify([`file://${z.ws}`]), z.parent ?? "", NACH, NACH);
  db.close();
}

const historie = (cliDir: string, zeilen: { zeit: string; ws: string; id: string }[]): void => {
  writeFileSync(join(cliDir, "history.jsonl"), zeilen.map((z) => JSON.stringify({ timestamp: z.zeit, workspace: z.ws, conversationId: z.id })).join("\n") + "\n");
};

describe("agyGespraech: ein Sitz, sein Gespräch — nach §A, nie nach mtime", () => {
  test("das eine Hauptgespräch des Ordners, nach dem Öffnen entstanden, heißt mit seiner Transkriptdatei", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }]);
    const file = transkript(c, ID_A, NACH);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toEqual({ id: ID_A, transcript: file, createdAt: Date.parse(NACH) });
  });

  test("zwei Gespräche im selben Ordner: das ältere mit der NEUEN mtime verliert — die Erstellzeit entscheidet", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_ALT, ws: ORDNER }, { id: ID_B, ws: ORDNER }]);
    const alt = transkript(c, ID_ALT, VOR);
    const neu = transkript(c, ID_B, NACH);
    // die vergangene Besetzung wurde zuletzt berührt: ein mtime-Rat würde sie nehmen
    utimesSync(alt, new Date(), new Date(Date.now()));
    utimesSync(neu, new Date(), new Date(OFFEN));
    expect((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN }))?.id).toBe(ID_B);
  });

  test("zwei Gespräche nach dem Öffnen sind Zweideutigkeit — null, nie ein Rat", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_B, ws: ORDNER }]);
    transkript(c, ID_A, NACH);
    transkript(c, ID_B, NACH);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("ein Subagentengespräch (parent gesetzt) ist kein Hauptgespräch; es allein bleibt null", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_UNTER, ws: ORDNER, parent: ID_A }]);
    transkript(c, ID_A, VOR);
    transkript(c, ID_UNTER, NACH);
    // das Hauptgespräch entstand vor dem Öffnen, der Subagent danach: der Subagent zählt nicht, also keins
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("der Ordner entscheidet: ein fremder workspace trifft nicht, auch nicht als Präfix", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: "/p/anderer" }, { id: ID_B, ws: "/p" }]);
    transkript(c, ID_A, NACH);
    transkript(c, ID_B, NACH);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("keine Erstellzeit im ersten Schritt heißt kein Gespräch gefunden", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }]);
    const logs = join(c, "brain", ID_A, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "transcript_full.jsonl"), JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "ohne Zeit" }) + "\n");
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("das Transkript fehlt: der Index allein heißt kein Gespräch", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }]);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("kein Index und keine Historie heißt kein Gespräch gefunden", async () => {
    expect(await agyGespraech({ cliDir: join(eigenerZustand(), "tiefer"), cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });
});

describe("agyGespraech: der Fallback auf die Historie, wenn der Index nicht liest", () => {
  test("eine kaputte SQLite-Datei: history.jsonl nennt den Kandidaten, der erste Schritt die Erstellzeit", async () => {
    const c = eigenerZustand();
    writeFileSync(join(c, "conversation_summaries.db"), "keine sqlite-datei");
    const file = transkript(c, ID_A, NACH);
    historie(c, [{ zeit: VOR, ws: ORDNER, id: ID_ALT }, { zeit: NACH, ws: ORDNER, id: ID_A }]);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toEqual({ id: ID_A, transcript: file, createdAt: Date.parse(NACH) });
  });
});

describe("agyTranskriptDatei: die Datei eines PINNENDEN Gesprächs, voll vor gekürzt", () => {
  test("ohne transcript_full.jsonl heißt transcript.jsonl; mit beiden die volle", async () => {
    const c = eigenerZustand();
    transkript(c, ID_A, NACH, "transcript.jsonl");
    expect(agyTranskriptDatei(c, ID_A)).toBe(join(c, "brain", ID_A, ".system_generated", "logs", "transcript.jsonl"));
    transkript(c, ID_A, NACH, "transcript_full.jsonl");
    expect(agyTranskriptDatei(c, ID_A)).toBe(join(c, "brain", ID_A, ".system_generated", "logs", "transcript_full.jsonl"));
  });

  test("keine UUID ist keine Gesprächs-id: der Weg kommt nie aus einer fremden Zeichenkette", async () => {
    const c = eigenerZustand();
    expect(agyTranskriptDatei(c, "../../person")).toBeNull();
    expect(agyTranskriptDatei(c, "")).toBeNull();
    expect(agyTranskriptDatei(c, "nicht-eine-uuid")).toBeNull();
  });
});

describe("readAgyKontext: der Kontextstand aus dem Schwanz der Transkripts", () => {
  test("die NEUESTE Modellantwort zählt: input + cache read, gerissene letzte Zeile wird übergangen", async () => {
    const c = eigenerZustand();
    const logs = join(c, "brain", ID_B, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    const file = join(logs, "transcript_full.jsonl");
    let text = "";
    const zug = (input: number, cache: number) => JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL",
      step_index: 2, created_at: NACH, model: "gemini-4-neon-high", input_tokens: input, cache_read_tokens: cache });
    writeFileSync(file, text = [zug(10, 20), zug(100, 200)].join("\n") + "\n");
    expect(readAgyKontext(file, text.length)).toBe(300);
    writeFileSync(file, text = [zug(10, 20), zug(100, 200), '{"type": "PLANNER_RESPONSE", "input_tok'].join("\n") + "\n");
    expect(readAgyKontext(file, text.length)).toBe(300);
  });

  test("keine zählende Antwort ist Abwesenheit, kein älterer Stand: eine lesbare ohne Zähler beendet die Suche", async () => {
    const c = eigenerZustand();
    const logs = join(c, "brain", ID_UNTER, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    const file = join(logs, "transcript_full.jsonl");
    writeFileSync(file, JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", input_tokens: 10, cache_read_tokens: 20 }) + "\n"
      + JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", content: "ohne Zähler" }) + "\n");
    expect(readAgyKontext(file, statSync(file).size)).toBeNull();
    writeFileSync(file, JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "nur der Mensch" }) + "\n");
    expect(readAgyKontext(file, statSync(file).size)).toBeNull();
  });
});

// FIX-AUFTRAG 1: eine kaputte URI (decodeURIComponent wirft URIError an "100%zz") darf nie in den Tick werfen —
// sie heißt „kein Gespräch“. FIX-AUFTRAG 2: am Mac, wo sich alle agy-Läufe das Personen-Home teilen, knüpft ein
// Kandidat nur, wenn lsof für seine Presence-Lock GENAU EINEN Halter im EIGENEN Prozessbaum der Pane nennt — die
// Lock selbst ist 0 Byte (gemessen 22.11.), das offene Handle trägt, nicht ihr Inhalt.
describe("FIX-AUFTRAG 1: kaputte URIs", () => {
  test("file:///p/100%zz ist kein Ordner und wirft nicht: der Kandidat fällt, der gute bleibt", async () => {
    const c = eigenerZustand();
    // NUR der Kandidat mit der kaputten URI: kein Gespräch gefunden, kein Wurf
    index(c, [{ id: ID_A, ws: "/p/100%zz" }]);
    transkript(c, ID_A, NACH);
    await expect(agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).resolves.toBeNull(); // wirft nicht, heißt kein Gespräch
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN })).toBeNull();
  });

  test("kaputte und gute URI in EINEM Kandidaten: nur die gute trifft, die kaputte matched nichts", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_B, ws: "/p/100%zz" }]);
    transkript(c, ID_A, NACH);
    transkript(c, ID_B, NACH);
    expect((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN }))?.id).toBe(ID_A);
  });

  test("eigeneProzesse: §A allein, wenn der Aufrufer keinen Baum reicht; genau einer fällt, keiner bleibt", async () => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_B, ws: ORDNER }, { id: ID_UNTER, ws: ORDNER, parent: ID_A }, { id: ID_ALT, ws: ORDNER }]);
    transkript(c, ID_A, NACH);
    transkript(c, ID_B, VOR);      // die vergangene Besetzung: fällt an §A
    transkript(c, ID_UNTER, NACH); // der Subagent: fällt als Hauptgespräch-Fremder
    transkript(c, ID_ALT, VOR); // auch die zweite fremde: fällt an §A
    // ohne eigenen Baum (der Aufrufer reicht ihn nur, wo der Ordner nicht schon privat ist): §A allein
    expect((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN }))?.id).toBe(ID_A);
  });

  test("FIX-AUFTRAG 2 — der Halter entscheidet: genau einer im eigenen Baum knüpft, fremd, keiner, zwei eigene, Wurf: nie", async () => {
    const c = eigenerZustand();
    const baum = new Set([4242]);
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_ALT, ws: ORDNER }]);
    transkript(c, ID_A, NACH);
    transkript(c, ID_ALT, VOR);
    const halterVon = async (file: string): Promise<number[]> => {
      const id = /presence\/([^/]+)\.lock$/.exec(file)?.[1] ?? "";
      return halterBuch.get(id) ?? [];
    };
    const halterBuch = new Map<string, number[]>([[ID_A, [4242]]]);
    // der lebende agy des Sitzes hält die Lock offen: genau ein eigener Halter knüpft
    expect(((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon })))?.id).toBe(ID_A);
    // die Lock des Terminals der Person: ein fremder Halter — keine Bindung
    halterBuch.set(ID_A, [999]);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon })).toBeNull();
    // ein beendetes Gespräch: lsof nennt niemanden — keine Bindung
    halterBuch.set(ID_A, []);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon })).toBeNull();
    // zwei eigene Halter (zwei agy-Prozesse halten dieselbe Lock): zweideutig — keine Bindung
    halterBuch.set(ID_A, [4242, 4243]);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon })).toBeNull();
    // lsof scheitert (wirft): keine Bindung
    halterBuch.set(ID_A, [4242]);
    const wirft = async (): Promise<number[]> => { throw new Error("lsof weg"); };
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon: wirft })).toBeNull();
    // lsof hängt (die Abfrage lässt auf sich warten): die Antwort kommt, nur später — und bindet, wenn sie eindeutig ist
    halterBuch.set(ID_A, [4242]);
    const langsam = async (file: string): Promise<number[]> => { await Bun.sleep(50); return halterVon(file); };
    expect(((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon: langsam })))?.id).toBe(ID_A);
    // zwei Überlebende im Fenster, beide mit eigenem Halter: zweideutig — null, nie ein Rat
    transkript(c, ID_ALT, NACH);
    halterBuch.set(ID_ALT, [4242]);
    expect(await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN, eigeneProzesse: baum, halterVon })).toBeNull();
  });

  test("der Standard fragt lsof: ein Prozess mit offener Lock wird genannt, eine ohne nicht (lsof auf diesem Rechner)", async () => {
    if (!Bun.which("lsof")) return; // der Messbefehl der Orchestratorin, nur wo er existiert
    const c = eigenerZustand();
    mkdirSync(join(c, "presence"), { recursive: true });
    const lock = join(c, "presence", `${ID_A}.lock`);
    writeFileSync(lock, ""); // gemessen: die Lock ist 0 Byte — das Handle trägt, nicht der Inhalt
    const halter = await Bun.spawn(["sh", "-c", `exec 9>>'${lock}'; exec sleep 4`]); // exec: der Halter spawnt kein Kind, das fd 9 erbt
    await Bun.sleep(300); // bis das Handle offen liegt
    expect(await lsofHalter(lock)).toEqual([halter.pid]);
    halter.kill();
    const ohne = join(c, "presence", "leer.lock");
    writeFileSync(ohne, "");
    expect(await lsofHalter(ohne)).toEqual([]);
  });
});

// DAS NACHBINDEN (Mac, Slot 1 am 23.11.): nach `/login` beginnt derselbe agy-Prozess ein neues Gespräch, und die erste Bindung
// nannte eines, das niemand mehr schreibt. Neu gebunden wird nur, was der eigene Baum statt des gebundenen hält.
describe("agyNachbindung: das neue eigene Gespräch, nie ein fremdes, nie am Linux-Zaun", () => {
  const ID_NEU = "55555555-5555-4555-8555-555555555555";
  const baum = new Set([4242]);
  const lage = (halter: Record<string, number[]>, zweitesNeues = false) => {
    const c = eigenerZustand();
    index(c, [{ id: ID_A, ws: ORDNER }, { id: ID_NEU, ws: ORDNER }, ...(zweitesNeues ? [{ id: ID_B, ws: ORDNER }] : [])]);
    transkript(c, ID_A, NACH);
    const neu = transkript(c, ID_NEU, "2026-11-21T09:30:00.000Z");
    if (zweitesNeues) transkript(c, ID_B, "2026-11-21T09:31:00.000Z");
    const halterVon = async (file: string): Promise<number[]> => halter[/presence\/([^/]+)\.lock$/.exec(file)?.[1] ?? ""] ?? [];
    return { c, neu, frage: { cliDir: c, cwd: ORDNER, openedAt: OFFEN, gebunden: ID_A, halterVon } };
  };

  test("der eigene Baum hält das neue Gespräch, das gebundene nicht mehr: neu gebunden", async () => {
    const { neu, frage } = lage({ [ID_NEU]: [4242] });
    expect(await agyNachbindung({ ...frage, eigeneProzesse: baum }))
      .toEqual({ id: ID_NEU, transcript: neu, createdAt: Date.parse("2026-11-21T09:30:00.000Z") });
  });

  test("der eigene Baum hält das gebundene noch: es bleibt, auch wenn er ein zweites hält", async () => {
    expect(await agyNachbindung({ ...lage({ [ID_A]: [4242] }).frage, eigeneProzesse: baum })).toBeNull();
    expect(await agyNachbindung({ ...lage({ [ID_A]: [4242], [ID_NEU]: [4242] }).frage, eigeneProzesse: baum })).toBeNull();
  });

  test("ein fremder Prozess hält das neue (das Terminal der Person): es bleibt; zwei Halter oder zwei neue eigene: es bleibt", async () => {
    expect(await agyNachbindung({ ...lage({ [ID_NEU]: [999] }).frage, eigeneProzesse: baum })).toBeNull();
    expect(await agyNachbindung({ ...lage({ [ID_NEU]: [4242, 999] }).frage, eigeneProzesse: baum })).toBeNull();
    expect(await agyNachbindung({ ...lage({ [ID_NEU]: [4242], [ID_B]: [4242] }, true).frage, eigeneProzesse: baum })).toBeNull();
    // niemand hält etwas (das Gespräch endete am Kontingent, kein neues begann): es bleibt
    expect(await agyNachbindung({ ...lage({}).frage, eigeneProzesse: baum })).toBeNull();
  });

  test("am Linux-Zaun (kein Baum) ändert sich nichts, obwohl §A allein das neue wählen würde", async () => {
    const { c, frage } = lage({ [ID_NEU]: [4242] });
    rmSync(join(c, "brain", ID_A), { recursive: true }); // nur das neue besteht §A: die erste Bindung nähme es
    expect((await agyGespraech({ cliDir: c, cwd: ORDNER, openedAt: OFFEN }))?.id).toBe(ID_NEU);
    expect(await agyNachbindung(frage)).toBeNull();
  });
});
