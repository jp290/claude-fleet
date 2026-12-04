// DAS TOR VOR JEDEM EXPORT (server/export-tor.ts): Setup-, Konstellations-, Rollen- und Agent-Datei gehen mit einem Wort der Namensliste
// oder einem Token nicht hinaus (409, Feld, Ort und Art, nie der Text), an der Tür des Owners wie an der Self-Tür; die Probe auf persönlichen
// Text sucht überall jeden ganzen Text und zitiert ihn nie; Bildschirm und Gespräch eines Slots gehen geschwärzt hinaus.
// Die Namensliste ist eine eigene Fixture in einem Temp-Ordner, nie ~/.config/claude-fleet/namen.json.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { agentDatei, agentenRoute, eigeneAnsicht, eigenerAgent, schreibAgenten, type AgentenServer } from "./agenten";
import { bildschirmAufnahme, bildschirmExport, exportTor, geheimnisOrte, schwaerzer, type ExportTorQuelle } from "./export-tor";
import { listenPfad, namenAnDerTuer, NAMEN_UNLESBAR, NAMEN_WEGGEHALTEN, ohneNamen } from "./namen-grenze";
import { tmuxTestSocket } from "./tmux-testsocket";
import { STANDARD_AGENT, STANDARD_PACKS } from "./vorlagen";
import { persoenlichAbgewiesen } from "./setup-datei";
import { liesListe, MIN_LAENGE } from "./land-pruefung";
import { rolleAlsDatei, setupAusAgent, setupRoute, type RoleStein, type SetupServer } from "./setup-datei";
import { selfAgentenTuer, selfSetupTuer } from "./setup-tueren";
import { dateiFuer, type DateiQuellen } from "./sitz-reise";
import { PROFILE0, exportObjekt, pos, type Konst, type Profil } from "../src/k15-entwurf-modell";
import type { SeatKnowledge } from "./sitz-wissen";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "export-tor-")); ordner.push(o); return o; };

// DIE FIXTURE-LISTE: eine Firma (ganzes Wort) und ein Projekt aus zwei Wörtern
const listeDir = frisch();
writeFileSync(join(listeDir, "namen.json"), JSON.stringify({
  entscheiden: [{ name: "Projekt Morgenrot", warum: "Probe" }],
  veroeffentlichungEntscheide: { umsetzen: { entfernen: [{ name: "Quellwerk", art: "firma", wort: true, ersatz: "die Firma" }] } },
}));
const LISTE = liesListe(listeDir, true);
if (LISTE.stand !== "da") throw new Error("die Fixture-Liste liest sich nicht");
const WORT = /quellwerk|morgenrot/i;
// ein Token in echter Form, zur Laufzeit gebaut, damit kein Scanner es für ein echtes hält
const TOKEN = ["gh", "p_", "Z9".repeat(18)].join("");
const SELF = "0123456789abcdef0123456789abcdef";
const TOR: ExportTorQuelle = { namen: () => LISTE, geheimnisse: () => [SELF] };
// nichts von dem, was gefunden wurde, steht in der Antwort
const sauber = (body: unknown): void => {
  const t = JSON.stringify(body);
  expect([WORT.test(t), t.includes(TOKEN), t.includes(SELF)]).toEqual([false, false, false]);
};

describe("1. jede Datei, die Fleet zum Weitergeben baut, geht mit einem Namen oder Token nicht hinaus", () => {
  test("das Tor selbst: ein Name in Skelettform (Pack-Id, CamelCase) trifft, die Abweisung nennt Feld, Zeile:Spalte und Art", () => {
    const a = exportTor({ seats: [{ start: { goal: "Baue es\nfür die quellwerk-notizen" } }], packs: [{ id: "projektMorgenrot-plan" }] }, TOR, "a setup file");
    expect(a?.refusal).toBe("names-list");
    expect(a?.orte.map((o) => [o.feld, o.zeile, o.spalte, o.art])).toEqual([["seats[0].start.goal", 2, 9, "firma"], ["packs[0].id", 1, 1, "entscheiden"]]);
    expect(a?.error).toContain("seats[0].start.goal line 2:9 (firma)");
    sauber(a);
    expect(exportTor({ seats: [{ start: { goal: "Quellwerksiedlung bleibt, ein anderes Wort" } }] }, TOR)).toBeNull();
  });
  test("ein Token sperrt auch ohne Liste, ein Text, der die Tür nur beschreibt, nicht", () => {
    const a = exportTor({ agentMd: { text: `curl -H "x-fleet-self-token: ${SELF}"\nexport T=${TOKEN}` } }, undefined);
    expect(a?.refusal).toBe("secret");
    expect(a?.orte.map((o) => [o.feld, o.zeile, o.art])).toEqual([["agentMd.text", 1, "a Fleet self token"], ["agentMd.text", 2, "a GitHub token"]]);
    sauber(a);
    expect(exportTor({ t: "printf x-fleet-self-token:%s $FLEET_SELF_TOKEN; Authorization: Bearer <token>; FLEET_SELF_TOKEN=$X" }, undefined)).toBeNull();
    // das genaue Geheimnis dieser Fleet, auch ohne eine bekannte Form
    expect(geheimnisOrte({ t: `eins ${"q".repeat(4)}${SELF}` }, [SELF]).map((o) => o.art)).toContain("a secret of this Fleet");
  });
  test("eine kaputte Liste hält jede Datei an; ohne Liste prüft das Tor nur Tokens", () => {
    expect(exportTor({ t: "Quellwerk" }, { namen: () => ({ stand: "kaputt" }) })?.refusal).toBe("names-list-unreadable");
    expect(exportTor({ t: "Quellwerk" }, { namen: () => ({ stand: "keine" }) })).toBeNull();
  });

  // DIE SETUP-DATEI (setupRoute): ein eigener Agent mit einem Namen im Zweck
  const agentDir = (text: string) => {
    const dir = frisch();
    const a = eigenerAgent({ id: "teiler", name: "Teiler", wahlen: { bibliothek: false }, agentMd: { titel: "teiler.md", text } }, () => null, []);
    if (typeof a === "string") throw new Error(a);
    schreibAgenten(dir, [a]);
    return { dir, view: eigeneAnsicht(a) };
  };
  const setupQ = (dir: string, view: ReturnType<typeof eigeneAnsicht>): SetupServer => ({ dir, bibliothek: () => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [] }),
    eigenePacks: () => [], notizbuch: () => null, agenten: async () => [view], konstellation: async () => null, konstellationDatei: async () => "keine", tor: TOR });
  test("Setup-Datei: 409 an der Tür des Owners und an der Self-Tür, gleich; ohne Namen geht sie", async () => {
    const { dir, view } = agentDir("Du arbeitest für Quellwerk.");
    const q = setupQ(dir, view);
    const owner = await setupRoute(new Request("http://x/api/setups/teiler/datei"), new URL("http://x/api/setups/teiler/datei"), q, true);
    const self = await selfSetupTuer(new Request("http://x/api/self/setups/teiler/datei"), new URL("http://x/api/self/setups/teiler/datei"), q);
    const [o, s] = [await owner.json() as Record<string, unknown>, await self.json() as Record<string, unknown>];
    expect([owner.status, self.status, o.refusal, s.refusal]).toEqual([409, 409, "names-list", "names-list"]);
    expect(o.error).toBe(s.error as string);
    expect(String(o.error)).toContain("seats[0].start.purpose.text line 1:18 (firma)");
    sauber(o);
    const gut = agentDir("Du arbeitest für die Firma.");
    const r = await setupRoute(new Request("http://x/api/setups/teiler/datei"), new URL("http://x/api/setups/teiler/datei"), setupQ(gut.dir, gut.view), true);
    expect(r.status).toBe(200);
  });
  test("Setup-Datei: ein Token im Zweck sperrt", async () => {
    const { dir, view } = agentDir(`Nimm ${TOKEN} für den Hub.`);
    const r = await setupRoute(new Request("http://x/api/setups/teiler/datei"), new URL("http://x/api/setups/teiler/datei"), setupQ(dir, view), true);
    const b = await r.json() as Record<string, unknown>;
    expect([r.status, b.refusal]).toEqual([409, "secret"]);
    sauber(b);
  });

  // DIE AGENT-DATEI (agentenRoute GET …/datei), an beiden Türen
  const agentenQ = (dir: string): AgentenServer => ({ dir, k15: async () => null, pruefe: () => null, slotWahlen: () => null, historie: async () => [],
    ort: (p) => p, fleetCommonDir: () => null, tor: TOR });
  test("Agent-Datei: 409 an der Tür des Owners und an der Self-Tür, gleich", async () => {
    const { dir } = agentDir("Plane das Projekt Morgenrot.");
    const owner = await agentenRoute(new Request("http://x/api/agenten/teiler/datei"), new URL("http://x/api/agenten/teiler/datei"), agentenQ(dir));
    const self = await selfAgentenTuer(new Request("http://x/api/self/agenten/teiler/datei"), new URL("http://x/api/self/agenten/teiler/datei"), agentenQ(dir), 4);
    const [o, s] = [await owner.json() as Record<string, unknown>, await self.json() as Record<string, unknown>];
    expect([owner.status, self.status]).toEqual([409, 409]);
    expect(o.error).toBe(s.error as string);
    expect(String(o.error)).toContain("agentMd.text line 1:11 (entscheiden)");
    sauber(o);
  });

  // DIE KONSTELLATION (dateiFuer → GET /api/k15/konst/<id>/datei): ein Name im Ziel einer Position
  const BIB: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [
    { id: "working-with-the-owner", useWhen: "Read this when you talk with the owner.", sources: [{ path: "docs/packs/working-with-the-owner.md", anchor: "# Working with the owner" }],
      text: "Kurz." }] };
  const BAUER = (text: string): Profil => ({ ...PROFILE0.find((p) => p.id === "eigen")!, id: "bauer", name: "Bauer", autor: "du", agent: "claude",
    datei: { titel: "bauer.md", v: 1, pfad: "eigene Datei", abschnitte: [{ titel: "# Bauer", text }] } });
  const K: Konst = { id: "k1", name: "Bauer allein", v: 1, satz: "ein Sitz", eigen: true, wurzeln: [pos("bauer", "Bauer", "bauer")] };
  const form = (p: Profil): Record<string, unknown> => ({ id: K.id, ...exportObjekt({ ebene: "konst", voll: true, konst: [K], k: K, profile: [...PROFILE0, p], q: null, p }) });
  const konstQ = (o: Partial<DateiQuellen> = {}): DateiQuellen => ({ bibliothek: async () => BIB, notizbuch: async () => null, laeufe: [], modus: "auto", tor: TOR, ...o });
  test("Konstellation: ein Name in der Datei eines Sitzes sperrt sie, ohne ihn zu nennen; ohne Namen geht sie", async () => {
    const d = await dateiFuer(form(BAUER("Du baust für Quellwerk.")), konstQ());
    expect(typeof d === "string" && d.startsWith("export gate, nothing leaves:") && d.includes("(firma)")).toBe(true);
    sauber(d);
    expect(typeof await dateiFuer(form(BAUER("Du baust.")), konstQ())).toBe("object");
  });

  // DIE ROLLE ALS DATEI (GET /api/self/roles/<id>)
  const stein = (text: string): RoleStein => ({ role: { id: "pruefer", name: "Prüfer", hash: "0".repeat(64), start: { titel: "Prüfer", text }, rights: [], packs: [] }, packs: [] });
  test("Rolle: ein Name im Starttext sperrt, ein Token auch", async () => {
    const n = await rolleAlsDatei(stein("Du prüfst die Arbeit für Quellwerk."), { tor: TOR });
    expect([n.status, (n.body as Record<string, unknown>).refusal]).toEqual([409, "names-list"]);
    expect(String((n.body as Record<string, unknown>).error)).toContain("roles[0].start.text line 1:26 (firma)");
    sauber(n.body);
    const t = await rolleAlsDatei(stein(`Melde dich mit ${TOKEN}.`), { tor: TOR });
    expect([t.status, (t.body as Record<string, unknown>).refusal]).toEqual([409, "secret"]);
    expect((await rolleAlsDatei(stein("Du prüfst."), { tor: TOR })).status).toBe(200);
  });
});

describe("2. die Probe auf persönlichen Text sucht jeden ganzen Text und zitiert ihn nie", () => {
  const KURZ = "Er mag Kürze.";   // unter 24 Zeichen: früher in der Konstellation unentdeckt (Mängel 382)
  const BIB_KURZ: SeatKnowledge = { tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [
    { id: "working-with-the-owner", useWhen: "Read this when you talk with the owner.", sources: [{ path: "docs/packs/working-with-the-owner.md", anchor: "# Working with the owner" }],
      text: KURZ }] };
  const BAUER: Profil = { ...PROFILE0.find((p) => p.id === "eigen")!, id: "bauer", name: "Bauer", autor: "du", agent: "claude",
    datei: { titel: "bauer.md", v: 1, pfad: "eigene Datei", abschnitte: [{ titel: "# Bauer", text: `Du baust. ${KURZ}` }] } };
  const K: Konst = { id: "k1", name: "Bauer allein", v: 1, satz: "ein Sitz", eigen: true, wurzeln: [pos("bauer", "Bauer", "bauer")] };
  test("Konstellation: ein kurzer persönlicher Text wird gefunden, die Abweisung nennt das Feld und nicht den Text", async () => {
    const form = { id: K.id, ...exportObjekt({ ebene: "konst", voll: true, konst: [K], k: K, profile: [...PROFILE0, BAUER], q: null, p: BAUER }) };
    const d = await dateiFuer(form, { bibliothek: async () => BIB_KURZ, notizbuch: async () => null, laeufe: [], modus: "auto" });
    expect(typeof d).toBe("string");
    expect(String(d)).toMatch(/^die Datei enthielte persönlichen Text \(im Feld [^)]+\)/);
    expect(String(d).includes("Kürze")).toBe(false);
  });
  test("Rolle: ihr Starttext läuft durch dieselbe Probe", async () => {
    const r = await rolleAlsDatei({ role: { id: "pruefer", name: "Prüfer", hash: "0".repeat(64), start: { titel: "Prüfer", text: `Du prüfst. ${KURZ}` }, rights: [], packs: [] }, packs: [] },
      { bibliothek: () => BIB_KURZ });
    expect([r.status, (r.body as Record<string, unknown>).refusal]).toEqual([409, "personal-text"]);
    expect((r.body as Record<string, unknown>).error).toBe("die Datei enthielte persönlichen Text (im Feld roles[0].start.text) und geht so nicht hinaus; der Text wird hier nie zitiert");
  });
  test("Setup-Datei: die Abweisung nennt das Feld, nicht den Text", async () => {
    const a = eigenerAgent({ id: "t", name: "T", wahlen: { bibliothek: false }, agentMd: { titel: "t.md", text: `Sei knapp. ${KURZ}` } }, () => null, []);
    if (typeof a === "string") throw new Error(a);
    const d = await setupAusAgent(a, { bibliothek: () => BIB_KURZ });
    expect(d).toBe("die Datei enthielte persönlichen Text (im Feld seats[0].start.purpose.text) und geht so nicht hinaus; der Text wird hier nie zitiert");
  });
});

describe("3. ein Token sperrt die Datei; Pfad, IP und Rechnername bleiben Hinweis", () => {
  test("Agent-Datei: Token → Abweisung, Pfad → Hinweis", () => {
    const view = (text: string) => {
      const a = eigenerAgent({ id: "t", name: "T", wahlen: {}, agentMd: { titel: "t.md", text } }, () => null, []);
      if (typeof a === "string") throw new Error(a);
      return eigeneAnsicht(a);
    };
    const gesperrt = agentDatei(view(`Authorization: Bearer ${"k7".repeat(12)}`));
    expect(typeof gesperrt === "string" && gesperrt.includes("(a bearer token)") && !gesperrt.includes("k7k7")).toBe(true);
    sauber(gesperrt);
    const hinweis = agentDatei(view("Lies /Users/someone/notes und 10.0.0.7"));
    expect(typeof hinweis === "string" ? hinweis : hinweis.hinweise.map((h) => h.slice(0, 40))).toEqual([
      "Vor dem Teilen ansehen: ein Pfad auf ein", "Vor dem Teilen ansehen: eine IP-Adresse "]);
  });
  test("Konstellation: Token → Abweisung (auch ohne Tor-Quelle), Pfad → Hinweis", async () => {
    const profil = (text: string): Profil => ({ ...PROFILE0.find((p) => p.id === "eigen")!, id: "bauer", name: "Bauer", autor: "du", agent: "claude",
      datei: { titel: "bauer.md", v: 1, pfad: "eigene Datei", abschnitte: [{ titel: "# Bauer", text }] } });
    const K: Konst = { id: "k1", name: "Bauer allein", v: 1, satz: "ein Sitz", eigen: true, wurzeln: [pos("bauer", "Bauer", "bauer")] };
    const q: DateiQuellen = { bibliothek: async () => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [] }), notizbuch: async () => null, laeufe: [], modus: "auto" };
    const mit = (p: Profil) => dateiFuer({ id: K.id, ...exportObjekt({ ebene: "konst", voll: true, konst: [K], k: K, profile: [...PROFILE0, p], q: null, p }) }, q);
    const t = await mit(profil(`FLEET_SELF_TOKEN=${SELF}`));
    expect(typeof t === "string" && t.includes("(a token in an environment line)")).toBe(true);
    sauber(t);
    const h = await mit(profil("Arbeite in /home/someone/repo"));
    expect(typeof h === "string" ? h : h.hinweise.filter((x) => x.includes("Pfad")).length).toBe(1);
  });
});

describe("4. Bildschirm und Gespräch gehen geschwärzt hinaus: Token und Namen", () => {
  const r = () => schwaerzer({ geheimnisse: [SELF], home: "/Users/someone", namen: LISTE });
  test("der Schwärzer: Token, genaues Geheimnis, Home und Name, gezählt", () => {
    const s = r();
    expect(s.clean(`push mit ${TOKEN} nach /Users/someone/quellwerk, self ${SELF}, Projekt Morgenrot`))
      .toBe("push mit [redacted] nach ~/[…], self [redacted], […]");
    expect(s.hits()).toBe(5);
  });
  test("der Bildschirm (GET /api/slots/<n>/export) als Seite und als Text", async () => {
    const scroll = `$ git push ${TOKEN}\nQuellwerk meldet sich`;
    for (const fmt of ["html", "txt"] as const) {
      const res = bildschirmExport(scroll, { name: "quellwerk-bauer", slot: 3, cwd: "/Users/someone/quellwerk" }, fmt, r());
      const text = await res.text();
      expect([WORT.test(text), text.includes(TOKEN), text.includes("[redacted]"), text.includes("[…]")]).toEqual([false, false, true, true]);
      expect(Number(res.headers.get("x-fleet-redacted"))).toBeGreaterThan(0);
    }
  });
  // das Gespräch (GET /api/slots/<n>/export/conversation) rendert server.ts#renderConversation; ausgeschnitten und mit dem Schwärzer des Moduls gefahren
  test("das Gespräch in allen drei Formaten, auch der Name eines Werkzeugs (D1)", () => {
    const src = readFileSync(join(import.meta.dir, "..", "server.ts"), "utf8");
    const a = src.indexOf("function renderConversation("), b = src.indexOf("\n}\n", a) + 3;
    const js = new Bun.Transpiler({ loader: "ts" }).transformSync(src.slice(a, b));
    const render = new Function(`${js}\nreturn renderConversation;`)() as (e: unknown[], p: unknown, f: string, h: unknown) => string;
    const entries = [{ n: 1, role: "user", ts: null, blocks: [{ t: "text", text: `Nimm ${TOKEN} für Quellwerk` }] },
      { n: 2, role: "assistant", ts: null, blocks: [{ t: "tool", name: "mcp__quellwerk-jira__search", text: "echo Projekt Morgenrot" }] }];
    for (const fmt of ["md", "html", "jsonl"]) {
      const out = render(entries, { user: true, assistant: true, tools: true, results: true, thinking: true, time: false }, fmt,
        { name: "quellwerk-bauer", slot: 3, picked: "mit: allem", cut: null, redact: r() });
      expect([fmt, WORT.test(out), out.includes(TOKEN), out.includes("[redacted]")]).toEqual([fmt, false, false, true]);
    }
  });
});

// FIXRUNDE 1 (Prüfer auf einer Testinstanz): je ein Weg, der am Tor vorbeiging oder es zitierte
describe("Fixrunde 1", () => {
  test("A1: ein Name, in einem Text mit JSON-Escapes geschrieben (\\n zwischen zwei Wörtern, mitten im Wort, \\uXXXX, doppelt), wird gefunden", () => {
    for (const text of ['{"projekt":"Projekt\\nMorgenrot"}', "Quell\\nwerk baut", "\\u0051uellwerk", "Projekt\\\\nMorgenrot", "Projekt\\tMorgenrot"]) {
      expect([text, exportTor({ seats: [{ start: { goal: text } }] }, TOR)?.refusal]).toEqual([text, "names-list"]);
    }
    // ...und der Ausgang zu einem Sitz ohne persönlichen Text maskiert dieselbe Stelle (namen-grenze.ts#ohneNamen)
    expect(ohneNamen('a {"p":"Projekt\\nMorgenrot"} b', LISTE)).toBe('a {"p":"[…]"} b');
    // ein Pfad mit Backslash bleibt, wie er war, wo kein Wort darin steht
    expect(exportTor({ t: "C:\\new\\tools" }, TOR)).toBeNull();
  });
  test("A1 an einer Tür: die Setup-Datei mit dem escapten Namen im Zweck geht nicht hinaus", async () => {
    const a = eigenerAgent({ id: "esc", name: "Esc", wahlen: { bibliothek: false }, agentMd: { titel: "esc.md", text: 'Abschnitt {"projekt":"Projekt\\nMorgenrot"}' } }, () => null, []);
    if (typeof a === "string") throw new Error(a);
    const view = eigeneAnsicht(a), dir = frisch();
    const q: SetupServer = { dir, bibliothek: () => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [] }), eigenePacks: () => [], notizbuch: () => null,
      agenten: async () => [view], konstellation: async () => null, konstellationDatei: async () => "keine", tor: TOR };
    const r = await setupRoute(new Request("http://x/api/setups/esc/datei"), new URL("http://x/api/setups/esc/datei"), q, true);
    expect([r.status, (await r.json() as Record<string, unknown>).refusal]).toEqual([409, "names-list"]);
  });
  test("B1: ein Token oder ein Name in einem Schlüssel steht nicht im Feldpfad der Abweisung", () => {
    const t = exportTor({ werte: { [TOKEN]: 1 } }, TOR);
    expect([t?.refusal, t?.orte.map((o) => o.feld)]).toEqual(["secret", ["werte.{key 0}"]]);
    sauber(t);
    const n = exportTor({ Quellwerk: { a: TOKEN } }, TOR);
    expect(n?.orte.map((o) => o.feld)).toEqual(["{key 0}.a"]);
    sauber(n);
    // die Abweisung der Persönlich-Probe schreibt ihren Pfad genauso
    const p = persoenlichAbgewiesen([{ k: "profile", i: 0 }, { k: TOKEN, i: 3 }, { k: "Quellwerk", i: 1 }, 2], TOR);
    expect(p).toContain("im Feld profile.{key 3}.{key 1}[2]");
    sauber(p);
  });
  test("D2: ein Token, das am Rand eines schmalen Panes umbricht, geht geschwärzt hinaus", async () => {
    const T = tmuxTestSocket("export-tor");
    try {
      T.hold();
      T.start("schmal", ["-x", "30", "-y", "10", `printf 'push %s fertig\\n' ${TOKEN}; cat`], ["-f", "/dev/null"]);
      let cap = "";
      for (let i = 0; i < 50 && !cap.includes("fertig"); i++) { await Bun.sleep(100); cap = T.run(...bildschirmAufnahme("schmal")).out; }
      // die Aufnahme trägt das Token ganz (ohne -J stünde sein Rest auf der nächsten Zeile, und keine Form erkennte ihn dort)
      expect([cap.includes("fertig"), cap.includes(TOKEN)]).toEqual([true, true]);
      const text = await bildschirmExport(cap, { name: "s", slot: 1, cwd: "/x" }, "txt", schwaerzer({})).text();
      expect([text.includes(TOKEN.slice(0, 12)), text.includes(TOKEN.slice(-12)), text.includes("[redacted]")]).toEqual([false, false, true]);
    } finally { T.close(); }
  });
  test("D3: ein privater Schlüssel geht als ganzer Block, bis zur END-Zeile und auch ohne sie", () => {
    const koerper = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "BKcwggSjAgEAAoIBAQC7"].join("\n");
    const block = `vor\n-----BEGIN PRIVATE KEY-----\n${koerper}\n-----END PRIVATE KEY-----\nnach`;
    expect(schwaerzer({}).clean(block)).toBe("vor\n[redacted]\nnach");
    expect(schwaerzer({}).clean(`-----BEGIN OPENSSH PRIVATE KEY-----\n${koerper}`)).toBe("[redacted]");
    expect(exportTor({ t: block }, TOR)?.refusal).toBe("secret");
  });
  test("E: bei einer kaputten Liste nennt der Satz ihren Pfad und den Schritt", () => {
    const a = exportTor({ t: "x" }, { namen: () => ({ stand: "kaputt" }), listenPfad: () => "~/.config/claude-fleet/namen.json" });
    expect(a?.error).toContain("names list (~/.config/claude-fleet/namen.json)");
    expect(a?.error).toContain("repair it");
    expect(a?.error.includes("seat")).toBe(false);
  });
  test("klein: npm, GitLab, JWT, kleines bearer und ein JSON-Feld sperren; Platzhalter nicht", () => {
    const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"].join(".");
    const sperrt: [string, string][] = [
      [["npm", "_"].join("") + "a1B2".repeat(9), "an npm token"], [["glpat", "-"].join("") + "x9Y8".repeat(5), "a GitLab token"], [jwt, "a JSON web token"],
      [`authorization: bearer ${"q4".repeat(10)}`, "a bearer token"], [`{"token": "${"r5".repeat(8)}"}`, "a token in a JSON field"]];
    for (const [text, art] of sperrt) expect([art, exportTor({ t: text }, TOR)?.orte.map((o) => o.art)]).toEqual([art, [art]]);
    for (const text of ["OWNER_TOKEN=OWNER_TOKEN_HERE", "Authorization: Bearer your-token-goes-here", "curl -H 'Authorization: Bearer /api/v1/self/messages'",
      '{"token": "your-token-goes-here"}', "API_KEY=<your api key>"])
      expect([text, exportTor({ t: text }, TOR)]).toEqual([text, null]);
    // ein Wert unter einem Schlüssel, der ein Geheimnis nennt
    expect(exportTor({ auth: { token: "k3".repeat(8) } }, TOR)?.orte.map((o) => [o.feld, o.art])).toEqual([["auth.token", "a value under a key that names a secret"]]);
  });
  test("klein: GET /api/setups/vorlagen/<id>/datei geht durchs Tor", async () => {
    const bib = (wort: string): SeatKnowledge => ({ tree: "fleet", repoRoot: "/fleet", head: "a".repeat(40), packs: STANDARD_PACKS.map((id) => ({ id, useWhen: `When ${id}.`,
      sources: [{ path: `docs/packs/${id}.md`, anchor: `# ${id}` }], text: `# ${id}\n\nText of ${id} ${wort}.\n`, weg: "start" as const, zurWahl: true as const })) });
    const hole = async (wort: string) => {
      const q: SetupServer = { dir: frisch(), bibliothek: () => bib(wort), agenten: async () => [], konstellation: async () => null, konstellationDatei: async () => "keine", tor: TOR };
      const pfad = `http://x/api/setups/vorlagen/${STANDARD_AGENT}/datei`;
      const r = await setupRoute(new Request(pfad), new URL(pfad), q, true);
      return { status: r.status, body: await r.json() as Record<string, unknown> };
    };
    const n = await hole("bei Quellwerk");
    expect([n.status, n.body.refusal]).toEqual([409, "names-list"]);
    sauber(n.body);
    expect((await hole("hier")).status).toBe(200);
  });
});

describe("Fixrunde 2", () => {
  // Formen mit Herstellervorsatz sind schon ein Token, auch wenn der Wert nur Buchstaben trägt; zur Laufzeit gebaut
  const HERSTELLER: [string, string, string][] = [
    ["aws_access_key_id " + ["AK", "IA"].join("") + "QWERTYUIOPASDFGH", ["AK", "IA"].join("") + "QWERTYUIOPASDFGH", "an AWS access key"],
    ["export X=" + ["gh", "p_"].join("") + "Qr".repeat(18), ["gh", "p_"].join("") + "Qr".repeat(18), "a GitHub token"],
    [["AI", "za"].join("") + "SyAbCdEfGhIjKlMnOpQrStUvWxYzAbCdEfG", ["AI", "za"].join("") + "SyAbCdEfGhIjKlMnOpQrStUvWxYzAbCdEfG", "a Google API key"],
    [["xo", "xb-"].join("") + "abcdefghijklmnop", ["xo", "xb-"].join("") + "abcdefghijklmnop", "a Slack token"],
    [["sk-", "ant-api-"].join("") + "abcdefghij".repeat(3), ["sk-", "ant-api-"].join("") + "abcdefghij".repeat(3), "an Anthropic API key"],
  ];
  // Texte, die eine Tür nur beschreiben: kein Wert mischt Buchstaben und Ziffern
  const PLATZHALTER = [
    "printf x-fleet-self-token:%s $FLEET_SELF_TOKEN", "Authorization: Bearer <token>", "FLEET_SELF_TOKEN=$X",
    "OWNER_TOKEN=OWNER_TOKEN_HERE", "Authorization: Bearer your-token-goes-here", "curl -H 'Authorization: Bearer /api/v1/self/messages'",
    '{"token": "your-token-goes-here"}', "API_KEY=<your api key>", "curl 'http://localhost/api/x?token=<token>'",
    "https://example.invalid/hook?token=YOUR_TOKEN_HERE", '{"api_key": "YOUR_API_KEY_HERE"}', "Authorization: Bearer $FLEET_SELF_TOKEN",
    "GITHUB_TOKEN=${{ secrets.GITHUB_TOKEN }}",
  ];
  test("eine Form mit Herstellervorsatz sperrt im Tor und geht im Schwärzer, auch ohne Ziffer im Wert", () => {
    for (const [text, wert, art] of HERSTELLER) {
      const a = exportTor({ t: text }, TOR);
      expect([art, a?.refusal, a?.orte.map((o) => o.art)]).toEqual([art, "secret", [art]]);
      sauber(a);
      expect([art, schwaerzer({}).clean(text).includes(wert)]).toEqual([art, false]);
    }
  });
  test("die 13 Platzhalter gehen weiter durchs Tor und bleiben im Schwärzer stehen", () => {
    expect(PLATZHALTER.length).toBe(13);
    for (const text of PLATZHALTER) {
      expect([text, exportTor({ t: text }, TOR)]).toEqual([text, null]);
      expect(schwaerzer({}).clean(text)).toBe(text);
    }
  });
  test("eine kaputte Liste: Tor und Ausgangsfilter nennen ihren Pfad, die Mindestlänge als Zahl und den Abschnitt, der keine Liste ist", () => {
    const dir = frisch();
    writeFileSync(join(dir, "namen.json"), JSON.stringify({ entscheiden: { name: "kein Array" } }));
    const kaputt = liesListe(dir, true);
    expect(kaputt.stand).toBe("kaputt");
    const tor = exportTor({ t: "x" }, { namen: () => kaputt, listenPfad: () => listenPfad(dir) })?.error ?? "";
    const tuer = namenAnDerTuer({ goal: "x" }, kaputt, "x")?.error ?? "";
    for (const satz of [tor, tuer]) {
      expect(satz).toContain("repair it");
      expect(satz).toContain(`${MIN_LAENGE} or more characters`);
      expect(satz).toContain("each section");
      expect(satz).toContain("a list");
      expect(satz.includes("minimum length")).toBe(false);
    }
    expect(tor).toContain(`names list (${listenPfad(dir)})`);
    // der Ausgangsfilter nennt den Pfad der Liste dieser Maschine, unter Home mit „~“
    expect(tuer).toBe(NAMEN_UNLESBAR);
    expect(NAMEN_WEGGEHALTEN).toContain(NAMEN_UNLESBAR);
    expect(NAMEN_UNLESBAR).toContain(`names list (${listenPfad()})`);
    expect(listenPfad(join(homedir(), ".config", "claude-fleet"))).toBe("~/.config/claude-fleet/namen.json");
    expect(listenPfad("/srv/bindung")).toBe("/srv/bindung/namen.json");
  });
});
