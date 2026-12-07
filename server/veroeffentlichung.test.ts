// Die Veröffentlichung (server/veroeffentlichung.ts): die Ersetzungsdatei wirkt in Pythons re so, wie git filter-repo sie anwendet,
// und der Scan findet jede Art, ohne den Wert eines Geheimnisses herauszugeben. Alle Namen hier sind erfunden.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { bildMagie, bildPfadRegex, DATEI_UMBAU_PYTHON, erfundenGleichLang, ersetzungsDatei, funde, GEHEIM_ARTEN, geheimWerte, istBildPfad, istPositiv, ipKlasse, mailmapDatei, pfadArt, pfadMitWort, positivRegex, refBleibt, scanSetup, wortlautZeilen, ZITAT_PYTHON, zitatRegex,
  freigabe, identitaeten, identitaetFunde, kopieRefs, offenerRest, pfadFunde, repackBefehl, textTeile, wertHash } from "./veroeffentlichung";

// wendet die Datei Zeile für Zeile an wie filter-repo (--replace-text): re.sub auf Bytes, in der Reihenfolge der Datei
const wendeAn = (datei: string, text: string): string => {
  const dir = mkdtempSync(join(tmpdir(), "veroeff-"));
  try {
    writeFileSync(join(dir, "r.txt"), datei); writeFileSync(join(dir, "t.txt"), text);
    const py = `import re,sys\nt=open(sys.argv[2],'rb').read()\nfor l in open(sys.argv[1],'rb').read().splitlines():\n  p,r=l[len(b'regex:'):].split(b'==>',1)\n  t=re.sub(p,r,t)\nsys.stdout.buffer.write(t)`;
    const r = Bun.spawnSync(["python3", "-c", py, join(dir, "r.txt"), join(dir, "t.txt")]);
    expect(r.stderr.toString()).toBe("");
    return r.stdout.toString();
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

describe("die Ersetzungsdatei", () => {
  const datei = ersetzungsDatei([{ name: "robo", ersatz: "someone" }, { name: "helperrobo", ersatz: "helper-user" },
    { name: "10.9.8.7", ersatz: "10.0.0.1" }, { name: "Robo’s Laptop", ersatz: "example-host" }]);
  test("ein längerer Name, der einen kürzeren enthält, wird zuerst und ganz ersetzt", () => {
    expect(wendeAn(datei, "ssh helperrobo@x; /Users/robo/a")).toBe("ssh helper-user@x; /Users/someone/a");
  });
  test("ohne Rücksicht auf Groß- und Kleinschreibung, ein Punkt nur als Punkt, Nicht-ASCII wörtlich", () => {
    expect(wendeAn(datei, "-Users-ROBO- Robo 10.9.8.7 10x9x8x7 robo’s laptop")).toBe("-Users-someone- someone 10.0.0.1 10x9x8x7 example-host");
  });
  test("ein Ersatz, der die Zeile bräche, wird abgelehnt", () => {
    expect(() => ersetzungsDatei([{ name: "a", ersatz: "x==>y" }])).toThrow();
  });
});

describe("der Scan", () => {
  const owner = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const geheim = geheimWerte({ fleetJson: JSON.stringify({ token: owner, slots: [{ selfToken: "fedcba9876543210fedcba9876543210" }] }),
    env: "FLEET_SYNC_TOKEN='abcdefgh12345678xyz'\nFLEET_HOST='10.9.8.7'\n", dateien: [{ pfad: "~/.x/api.key", text: "sk-ausgedacht-1234567890\n" }] });
  const s = scanSetup(["robo", "10.9.8.7"], ["projektx"], geheim);
  const text = [`token ${owner}`, "self fedcba9876543210fedcba9876543210", "andere 11112222333344445555666677778888",
    "-----BEGIN OPENSSH PRIVATE KEY-----", "key sk-ausgedacht-1234567890", "MY_API_KEY=Abcdefghij0123456789",
    "FLEET_TOKEN: process.env.FLEET_TOKEN_VALUE", "ROBO at 10.9.8.7, 100.64.0.1, 8.8.8.8, 127.0.0.1, v1.2.3.4.5", "ProjektX ist geheim"].join("\n");
  const f = funde(text, s);
  const arten = (art: string): string[] => f.filter((x) => x.art === art).map((x) => x.wert);
  test("jede Art wird gefunden", () => {
    expect(arten("name")).toEqual(["robo", "10.9.8.7"]);
    expect(arten("entscheiden")).toEqual(["projektx"]);
    expect(arten("token-48hex")).toHaveLength(1);
    expect(arten("token-32hex")).toHaveLength(2);
    expect(arten("geheimnis-exakt").sort()).toEqual(["fleet.json slots[].selfToken", "fleet.json token", "~/.x/api.key"]);
    expect(arten("privater-schluessel")).toHaveLength(1);
    expect(arten("env-zuweisung")).toHaveLength(1);
    expect([arten("ip-privat"), arten("ip-tailnet"), arten("ip-oeffentlich")]).toEqual([["10.9.8.7"], ["100.64.0.1"], ["8.8.8.8"]]);
  });
  test("kein Fund einer Geheimnis-Art trägt einen Wert, der im Text steht", () => {
    for (const x of f.filter((x) => GEHEIM_ARTEN.has(x.art))) expect([x.art, text.includes(x.wert)]).toEqual([x.art, false]);
  });
  test("die bekannten Werte kommen aus fleet.json, den Geheimnis-Variablen der .env und den Dateien, ohne kurze und ohne Hosts", () => {
    expect([...geheim.values()].sort()).toEqual([".env FLEET_SYNC_TOKEN", "fleet.json slots[].selfToken", "fleet.json token", "~/.x/api.key"]);
  });
});

describe("Pfade und Adressen", () => {
  test("eine .env, eine fleet.json und ein Schlüssel sind Träger, ein Beispiel nicht", () => {
    expect(["a/.env", ".env.local", ".env.example", "fleet.json", "fleet.json.bak", "x/id_ed25519", "k.pem", "src/fleet.ts"].map(pfadArt))
      .toEqual(["datei-env", "datei-env", null, "datei-fleet-json", "datei-fleet-json", "datei-schluessel", "datei-schluessel", null]);
  });
  test("Doku-Netze, Loopback und Broadcast zählen nicht", () => {
    expect(["192.0.2.1", "127.0.0.1", "255.255.255.255", "172.20.0.1", "100.128.0.1", "999.1.1.1"].map(ipKlasse))
      .toEqual([null, null, null, "ip-privat", "ip-oeffentlich", null]);
  });
});

describe("die Entscheidungen, rein", () => {
  test("ein Bild ist es an der Endung oder an den ersten Bytes; svg ist Text und bleibt", () => {
    expect(["a/b.PNG", "x.jpeg", "demo.cast", "m.mp4", "icon.svg", "notes.md", "png"].map(istBildPfad)).toEqual([true, true, true, true, false, false, false]);
    expect([bildMagie(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])), bildMagie(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), bildMagie(new TextEncoder().encode("GIF89a")),
      bildMagie(new TextEncoder().encode("hallo"))]).toEqual(["png", "jpeg", "gif", null]);
  });
  test("die Pfad-Regex trifft ganze Pfade ohne Rücksicht auf Schreibweise, in Pythons re", () => {
    const py = (regex: string, pfad: string): boolean =>
      Bun.spawnSync(["python3", "-c", "import re,sys;sys.exit(0 if re.match(sys.argv[1],sys.argv[2]) else 1)", regex, pfad]).exitCode === 0;
    expect([py(pfadMitWort(["zebra"]), "docs/06-Zebra-notes.md"), py(pfadMitWort(["zebra"]), "docs/notes.md"), py(bildPfadRegex(), "a/b/Shot.JPG"), py(bildPfadRegex(), "a/icon.svg"),
      py(bildPfadRegex(), "a/png.md")]).toEqual([true, false, true, false, false]);
  });
  test("die Mailmap nennt Neu und Alt mit Name und Adresse; eine halbe Angabe wird abgelehnt", () => {
    expect(mailmapDatei([{ neu: "Pat <pat@example.com>", alt: ["Robo <robo@local>", "Robo Zwei <robo@zwei.local>"] }]))
      .toBe("Pat <pat@example.com> Robo <robo@local>\nPat <pat@example.com> Robo Zwei <robo@zwei.local>\n");
    expect(() => mailmapDatei([{ neu: "Pat", alt: ["Robo <robo@local>"] }])).toThrow();
  });
  test("von den Refs bleibt der volle Name und alles unter einem Präfix", () => {
    expect(["refs/heads/main", "refs/heads/mainx", "refs/tags/v1", "refs/archive/a", "refs/notes/c"].map((r) => refBleibt(r, ["refs/heads/main", "refs/tags/"])))
      .toEqual([true, false, true, false, false]);
  });
  test("ein ganzes Wort (DAR) ersetzt die Datei nur als Wort, nicht mitten in standard", () => {
    expect(wendeAn(ersetzungsDatei([{ name: "DAR", ersatz: "Auflage", wort: true }]), "DAR, dar und standard, Radar, (DAR).")).toBe("Auflage, Auflage und standard, Radar, (Auflage).");
    const s = scanSetup([], [], new Map(), [{ name: "DAR", wort: true }]);
    expect(funde("DAR und standard und Radar", s).map((f) => f.wert)).toEqual(["dar"]);
  });
  test("die Positivliste lässt Produkt und Wissen durch, nimmt Tagebuch, Übergaben und Entferntes weg; Python-re und TypeScript sagen dasselbe", () => {
    const pfade = ["server/a.ts", "src/x/y.ts", "docs/start/direction.md", "docs/packs/a.md", "docs/skills/sharpen3.md", "docs/verfassung.md", "docs/self-api.md", "AGENTS.md", "README.md",
      "package.json", "wave-brief.ts", ".claude/skills/x/SKILL.md", ".fleet/context-packs.json", "docs/messungen/2026-10-08-x.md", "docs/neuaufbau/plan.md", "docs/attic/a.md", "attic/b.md",
      "briefs/c.md", "beweise/d.md", "HANDOFF.md", "BACKLOG.md", "docs/plan-queue-refinement-2026-08-11.md", "fleet.json", "docs/design/a.html", "server/zebra.ts", "demo/fixtures/shot.png"];
    const re = positivRegex({ woerter: ["zebra"], bilder: true });
    const py = (p: string): boolean => Bun.spawnSync(["python3", "-c", "import re,sys;sys.exit(0 if re.match(sys.argv[1],sys.argv[2]) else 1)", re, p]).exitCode === 0;
    expect(pfade.filter(py)).toEqual(["server/a.ts", "src/x/y.ts", "docs/start/direction.md", "docs/packs/a.md", "docs/skills/sharpen3.md", "docs/verfassung.md", "docs/self-api.md", "AGENTS.md",
      "README.md", "package.json", "wave-brief.ts", ".claude/skills/x/SKILL.md", ".fleet/context-packs.json"]);
    expect(pfade.filter(istPositiv)).toEqual(pfade.filter((p) => py(p) || p === "server/zebra.ts"));
  });
  test("ein wörtliches Owner-Zitat wird ersetzt, auch über das Zeilenende, und ein Wort in Anführungszeichen ohne Owner bleibt", () => {
    const ein = ["// Owner\u002012.10.: „kein Land auf rotes main“ — der Check", "// R3 (owner\u002016.10.: „die gleiche Ansicht“ as K15; „ob hier etwas machbar ist", "//   und noch mehr Text“ weiter",
      "const label = \"Das Feld heißt „bereit“\";", "x = 1 // the owner’s „passt“ on it"].join("\n");
    const py = `${ZITAT_PYTHON}\nimport sys\nsys.stdout.buffer.write(_zitate(sys.stdin.buffer.read()))`;
    const r = Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(ein) });
    expect(r.stderr.toString()).toBe("");
    expect(r.stdout.toString().split("\n")).toEqual(["// Owner\u002012.10.: „[Zitat entfernt]“ — der Check", "// R3 (owner\u002016.10.: „[Zitat entfernt]“ as K15; „[Zitat entfernt]“", "//    weiter",
      "const label = \"Das Feld heißt „bereit“\";", "x = 1 // the owner’s „[Zitat entfernt]“ on it"]);
    const code = ["// Owner 2026-10-23: „nur ein Beispieltext\" war unverständlich", "// nächste Zeile bleibt", "export const a = 1;", "const s = \"owner „bleibt im String“\"; // owner „weg“ ok", "import x from \"y\";"].join("\n");
    const rc = Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(code) });
    expect(rc.stdout.toString().split("\n")).toEqual(["// Owner 2026-10-23: „[Zitat entfernt]“ war unverständlich", "// nächste Zeile bleibt", "export const a = 1;",
      "const s = \"owner „bleibt im String“\"; // owner „[Zitat entfernt]“ ok", "import x from \"y\";"]);
    const titel = ["export const a = 1;", "const b = 2;", "const c = 3;", "describe(\"Owner\u002015.10.: „kein Grund“\", () => {});", "const d = \"owner „bleibt“\";"].join("\n");
    expect(Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(titel) }).stdout.toString().split("\n").slice(3))
      .toEqual(["describe(\"Owner\u002015.10.: „[Zitat entfernt]“\", () => {});", "const d = \"owner „bleibt“\";"]);
    const ascii = ["export const a = 1;", "const b = 2;", "const c = 3;", "// L2 (owner, 2026-09-19: \"L2 mit Option\"): the scope", "// ; Z87: „Das sollte“)", "const s = \"owner 2026-01-01: \\\"x y z\\\"\";"].join("\n");
    expect(Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(ascii) }).stdout.toString().split("\n").slice(3))
      .toEqual(["// L2 (owner, 2026-09-19: „[Zitat entfernt]“): the scope", "// ; Z87: „[Zitat entfernt]“)", "const s = \"owner 2026-01-01: \\\"x y z\\\"\";"]);
    const prosa = ["The owner (26.09.), verbatim: \"Jev muss so\" end.", "- [Owner: Befehl eintragen; bis dahin \"noch kein Befehl\" schreiben.]"].join("\n");
    expect(Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(prosa) }).stdout.toString().split("\n"))
      .toEqual(["The owner (26.09.), verbatim: „[Zitat entfernt]“ end.", "- [Owner: Befehl eintragen; bis dahin \"noch kein Befehl\" schreiben.]"]);
    const json = "{\"text\": \"set by the owner: „p1“\"}";
    expect(Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(json) }).stdout.toString()).toBe(json);
    const s = scanSetup([], [], new Map());
    expect(funde(ein, s).filter((f) => f.art === "owner-zitat")).toHaveLength(3);
    expect(funde(r.stdout.toString(), s).filter((f) => f.art === "owner-zitat")).toHaveLength(0);
  });
  test("ein Zitat, das über Zeilen läuft oder nach Datum und Gedankenstrich steht, geht ganz; ein Wort in Anführungszeichen daneben bleibt", () => {
    const py = `${ZITAT_PYTHON}\nimport sys\nsys.stdout.buffer.write(_zitate(sys.stdin.buffer.read()))`;
    const lauf = (text: string): string[] => Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(text) }).stdout.toString().split("\n");
    // Nachricht: das gerade Zitat beginnt hinter „Owner, Datum:“ und endet erst in der nächsten Zeile; ein zweites folgt mit „[Zitat entfernt]“
    expect(lauf(["Owner, 2026-09-19: \"dies ist nur ein Beispiel", "über zwei Zeilen hier\". Rest bleibt", "Owner 2026-09-19: „weg“", "and \"noch eins hier\"."].join("\n")))
      .toEqual(["Owner, 2026-09-19: „[Zitat entfernt]“", ". Rest bleibt", "Owner 2026-09-19: „[Zitat entfernt]“", "and „[Zitat entfernt]“."]);
    // Code: Blockkommentar-Folgezeile, Datum mit Gedankenstrich ohne das Wort Owner, ein Wort wie „[Zitat entfernt]“ bleibt
    const code = ["export const a = 1;", "const b = 2;", "const c = 3;", "/* die Linie bleibt (owner Z131: „die beiden", "   Linien anders“) */", "// 2026-09-04 — \"Retry unter Lock\": zwei Runden",
      "const w = \"owner\"; // gilt für \"owner\" und \"main\""].join("\n");
    // in der Zeile nach einer, die den Owner nennt, gilt der eigene Auslöser weiter: Datum und Doppelpunkt vor einem Zitat, das erst in der nächsten Zeile endet
    expect(lauf(["// --- a file the owner hands over", "// WHERE it lands is the owner's (2026-08-06): \"erfunden", "// hier weiter\" — i.e. inside", "const x = 1;"].join("\n")))
      .toEqual(["// --- a file the owner hands over", "// WHERE it lands is the owner's (2026-08-06): „[Zitat entfernt]“", "//  — i.e. inside", "const x = 1;"]);
    // ein /* in einem String oder Glob öffnet keinen Blockkommentar, und eine Zeichenkette mit „owner“ bleibt Code
    const glob = ["export const a = 1;", "const b = 2;", "const c = 3;", "for (const x of [\"/CLAUDE.md\\\",\", \"/rules/**\\\"]\"]) f(x);", "  \"the owner confirms it in the queue — you cannot confirm your own):\","].join("\n");
    expect(lauf(glob)).toEqual(glob.split("\n"));
    expect(lauf(code).slice(3)).toEqual(["/* die Linie bleibt (owner Z131: „[Zitat entfernt]“", "   ) */", "// 2026-09-04 — „[Zitat entfernt]“: zwei Runden", "const w = \"owner\"; // gilt für \"owner\" und \"main\""]);
  });
  test("ein erfundener Satz hat die Länge des Originals, Rand und Satzzeichen bleiben, Anführungszeichen kommen nicht hinein", () => {
    for (const t of ["Und zeig mir bitte die Karten.", "Denk gründlich nach: Welche zwei Dinge?", "Ich will mich frei im Text bewegen, Wort für Wort, wie in einem Editor, und nicht bei ", " Ende angekommen bin; nach oben genauso.\n", "Kurz", ""]) {
      const e = erfundenGleichLang(t);
      expect([t, e.length]).toEqual([t, t.length]);
      expect(e).not.toMatch(/["„“‚‘]/);
      expect(e).not.toBe(t.length > 8 ? t : "\0");
      expect(/^\s*/.exec(e)![0]).toBe(/^\s*/.exec(t)![0]);
      expect(/[.?!:;,]?\s*$/.exec(e)![0]).toBe(/[.?!:;,]?\s*$/.exec(t)![0]);
    }
  });
  test("die Zeilen für den Wortlaut: längere zuerst, Ersatz gleich lang oder gegeben, Muster als regex, Zeilenumbrüche und Pfeile werden abgelehnt", () => {
    const z = wortlautZeilen(["Und noch: wie viele?", { text: "Und noch: wie viele Boote warten?", ersatz: "[Zitat entfernt]" }], [{ muster: "\\n*Trailer: [^\\n]*", ersatz: "" }]).split("\n");
    expect(z).toEqual(["literal:Und noch: wie viele Boote warten?==>[Zitat entfernt]", `literal:Und noch: wie viele?==>${erfundenGleichLang("Und noch: wie viele?")}`, "regex:\\n*Trailer: [^\\n]*==>", ""]);
    expect(wortlautZeilen()).toBe("");
    expect(() => wortlautZeilen(["zwei\nZeilen"])).toThrow();
    expect(() => wortlautZeilen([{ text: "a", ersatz: "b==>c" }])).toThrow();
    expect(() => wortlautZeilen([], [{ muster: "a\nb", ersatz: "" }])).toThrow();
  });
  test("der Umbau einer Datei macht aus einer Sitzung eine erfundene gleicher Form und aus einem Schlüssel einen gleich langen", () => {
    const lauf = (fn: string, text: string): string => {
      const r = Bun.spawnSync(["python3", "-c", `${DATEI_UMBAU_PYTHON}\nimport sys\nsys.stdout.buffer.write(${fn}(sys.stdin.buffer.read()))`], { stdin: new TextEncoder().encode(text) });
      expect(r.stderr.toString()).toBe("");
      return r.stdout.toString();
    };
    const u1 = "3f2a9c1e-7b4d-4e0a-9d21-5c8e6a1b0f77";
    const sit = JSON.stringify({ recorded: "echte Sitzung von Jemandem", cwd: "/private/tmp/claude-501/-Users-x/abc/scratchpad", at: "2026-10-13T10:00:00Z", id: u1, parent: u1,
      message: { id: "msg_01ABCDEFGHIJKLMNOPQRSTUV", signature: "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789==" }, tool: "toolu_01ABCDEFGHIJKLMNOP" });
    const aus = lauf("_transkript", sit);
    const o = JSON.parse(aus), a = JSON.parse(sit);
    expect(aus.length).toBe(sit.length - a.recorded.length + o.recorded.length - (a.cwd.length - o.cwd.length) - 0);
    expect(o.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect([o.id === u1, o.id === o.parent]).toEqual([false, true]);
    expect([o.message.id.length, o.message.signature.length, o.tool.length]).toEqual([a.message.id.length, a.message.signature.length, a.tool.length]);
    expect([o.message.id, o.message.signature, o.tool].map((x: string, i: number) => x === [a.message.id, a.message.signature, a.tool][i])).toEqual([false, false, false]);
    expect([o.cwd, o.at.slice(0, 10), o.recorded.includes("echte")]).toEqual(["/tmp/probe", "2026-01-01", false]);
    expect(lauf("_transkript", sit)).toBe(aus);
    const key = ["sk", "ant", "api03", "AbCdEf123456_-xyz"].join("-");
    const k = lauf("_schluessel", `const k = "${key}";\n`);
    expect([k.length, k.includes("AbCdEf")]).toEqual([`const k = "${key}";\n`.length, false]);
    expect(k.startsWith("const k = \"sk-ant-x")).toBe(true);
  });
  test("Wortlaute über Zeilen: das Muster nimmt Zeilenumbruch und Kommentarzeichen mit, ohne Rücksicht auf Groß- und Kleinschreibung, und die längeren Wortlaute kommen zuerst", () => {
    const re = zitatRegex("ein erfundener Satz, der über zwei Zeilen läuft");
    const ersetze = (t: string): string => Bun.spawnSync(["python3", "-c", "import re,sys\nsys.stdout.buffer.write(re.sub(sys.argv[1].encode(), b'[Z]', sys.stdin.buffer.read()))", re], { stdin: new TextEncoder().encode(t) }).stdout.toString();
    expect(ersetze("// sagt: \"Ein erfundener Satz, der\n// über zwei  Zeilen läuft\" — weiter")).toBe("// sagt: \"[Z]\" — weiter");
    expect(ersetze("ein erfundener Satz, der über zwei Zeilen läuft und\n * nichts sonst")).toBe("[Z] und\n * nichts sonst");
    expect(ersetze("ein erfundener Satz, der\n\nüber zwei Zeilen läuft")).toBe("ein erfundener Satz, der\n\nüber zwei Zeilen läuft");
    const z = wortlautZeilen([], [], ["kurz genug", "ein deutlich längerer Wortlaut hier"]).split("\n");
    expect([z[0]!.includes("deutlich"), z[1]!.includes("kurz"), z[0]!.endsWith("==>[Zitat entfernt]")]).toEqual([true, true, true]);
    expect(() => wortlautZeilen([], [], ["a ==> b"])).toThrow();
  });
  test("„Sein Wort“ löst aus, und in der Zeile nach einem Owner-Wort geht ein Zitat mit mehreren Wörtern mitten in Prosa, ein einzelnes Wort bleibt", () => {
    const py = `${ZITAT_PYTHON}\nimport sys\nsys.stdout.buffer.write(_zitate(sys.stdin.buffer.read()))`;
    const lauf = (text: string): string[] => Bun.spawnSync(["python3", "-c", py], { stdin: new TextEncoder().encode(text) }).stdout.toString().split("\n");
    expect(lauf(["Der Modus zeigt dem Owner eine Kopie: „die erste Zeile endet hier", "und die zweite hier“. Weiter."].join("\n"))).toEqual(["Der Modus zeigt dem Owner eine Kopie: „[Zitat entfernt]“", ". Weiter."]);
    expect(lauf("Sein Wort: eine Instanz je Runde, „es gibt hier\nein Ende“. Und weiter.")).toEqual(["Sein Wort: eine Instanz je Runde, „[Zitat entfernt]“", ". Und weiter."]);
    expect(lauf(["Das zeigt dem Owner den Stand.", "Das Feld „bereit“ steht links, dazu „noch offen“ daneben."].join("\n"))[1]).toBe("Das Feld „bereit“ steht links, dazu „noch offen“ daneben.".replace("„noch offen“", "„[Zitat entfernt]“"));
  });
  test("ein Wort, das entfernt wird, findet der Scan in jeder Schreibweise, auch mitten im Wort", () => {
    const s = scanSetup([], [], new Map(), ["zebra"]);
    expect(funde("Zebra-Notiz, ZEBRAstreifen und zebra", s).map((f) => f.wert)).toEqual(["zebra", "zebra", "zebra"]);
  });
});

describe("was nach dem Umschreiben nicht bleiben darf", () => {
  const s = scanSetup([{ name: "robo" }, { name: "brisk", wort: true }], ["zebra"], new Map(), [{ name: "geheimprojekt" }]);
  test("ein Blob mit NUL wird über seine Textteile gelesen: ein Name darin wird gefunden", () => {
    const bin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, ...new TextEncoder().encode("Author: Robo Eins"), 0, 2, 3]);
    expect(textTeile(bin)).toContain("Author: Robo Eins");
    expect(funde(textTeile(bin), s).map((f) => f.art)).toContain("name");
  });
  test("auch UTF-16-Text in einem Blob mit NUL wird gelesen (eine .strings-Datei), in beiden Byte-Reihenfolgen", () => {
    const le = new Uint8Array(Buffer.from("\ufeffAuthor: Robo Q\n", "utf16le"));
    const be = le.map((_, i) => le[i % 2 === 0 ? i + 1 : i - 1]!);
    for (const d of [le, be]) expect(funde(textTeile(d), s).filter((f) => f.art === "name").map((f) => f.wert)).toContain("robo");
  });
  test("ein Name mit Umlaut in UTF-16 wird gefunden, in beiden Byte-Reihenfolgen", () => {
    const u = scanSetup([{ name: "jörg" }], [], new Map());
    const le = new Uint8Array(Buffer.from("\ufeffby Jörg Mahler\n", "utf16le"));
    const be = le.map((_, i) => le[i % 2 === 0 ? i + 1 : i - 1]!);
    for (const d of [le, be]) expect(funde(textTeile(d), u).filter((f) => f.art === "name").map((f) => f.wert)).toContain("jörg");
  });
  test("ein Name mit `wort` zählt nur als ganzes Wort, wie der Ersatz ihn nimmt; ohne es jede Stelle", () => {
    expect(funde("briskly and Brisk; xrobox", s).filter((f) => f.art === "name").map((f) => f.wert)).toEqual(["brisk", "robo"]);
  });
  test("Pfade: ein Name, ein entferntes Wort, eine Mail, ein Home-Ordner, ein Geheimnis-Träger; ein gewöhnlicher Pfad nichts", () => {
    const arten = (p: string): string[] => pfadFunde(p, s).map((f) => f.art);
    expect(arten("docs/robo-notizen.md")).toEqual(["pfad-name"]);
    expect(arten("x/Geheimprojekt/a.ts")).toEqual(["pfad-entfernt"]);
    expect(arten("notes/pat@example.org.txt")).toEqual(["pfad-mail"]);
    expect(arten("fixtures/Users/pat/a.txt")).toEqual(["pfad-home"]);
    expect(arten("home/pat/.env")).toEqual(["pfad-home", "datei-env"]);
    expect(arten("server/brisket.ts")).toEqual([]);
  });
  test("Identitäten: ein Wort aus jeder Liste der Bindung und jede, die nicht Ziel der Mailmap ist", () => {
    const commit = "tree 1\nauthor Zebra Bot <bot@example.invalid> 1 +0000\ncommitter Pat <pat@example.com> 1 +0000\n\nfeat: author Robo <r@x.y>\n";
    expect(identitaeten(commit)).toEqual(["Zebra Bot <bot@example.invalid>", "Pat <pat@example.com>"]);
    expect(identitaeten("object 1\ntype commit\ntag v1\ntagger Pat <pat@example.com> 1 +0000\n\nv1\n")).toEqual(["Pat <pat@example.com>"]);
    const frei = new Set(["Pat <pat@example.com>"]);
    const arten = (id: string): string[] => identitaetFunde(id, s, frei).map((f) => f.art);
    expect(arten("Pat <pat@example.com>")).toEqual([]);
    expect(arten("Zebra Bot <bot@example.invalid>")).toEqual(["identitaet-entscheiden", "identitaet-fremd"]);
    expect(arten("Pat <robo.private@example.net>")).toEqual(["identitaet-name", "identitaet-fremd"]);
    expect(arten("Geheimprojekt CI <ci@example.invalid>")).toEqual(["identitaet-entfernt", "identitaet-fremd"]);
  });
  test("der Rest hält an, außer was mit seinem Hash geprüft ist; ein echter Geheimniswert hält immer an", () => {
    const rest = [{ art: "name", wert: "robo", wo: "blob:1" }, { art: "anbieter-schluessel", wert: "sha256:abc", wo: "blob:2" }, { art: "geheimnis-exakt", wert: ".env X_TOKEN", wo: "blob:3" }];
    expect(offenerRest(rest, new Set()).length).toBe(3);
    expect(offenerRest(rest, new Set([wertHash("robo"), "sha256:abc", wertHash(".env X_TOKEN")])).map((r) => r.art)).toEqual(["geheimnis-exakt"]);
  });
  test("in die Kopie gehen nur refs/heads/main und die freigegebenen Tags; jeder andere Ref der Bindung ist ein Fehler", () => {
    expect(kopieRefs(undefined)).toEqual(["refs/heads/main"]);
    expect(kopieRefs(["refs/heads/main", "refs/tags/v0.1.0"])).toEqual(["refs/heads/main", "refs/tags/v0.1.0"]);
    expect(() => kopieRefs(["refs/heads/main", "refs/heads/archiv/"])).toThrow("refs/heads/archiv/");
    expect(() => kopieRefs(["refs/"])).toThrow();
  });
  test("ohne --repack kein Repack; mit ihm eines mit Speichergrenze, zwei Threads und niedriger Priorität", () => {
    expect(repackBefehl("/x/mirror.git", false)).toBeNull();
    const r = repackBefehl("/x/mirror.git", true)!;
    expect(r.slice(0, 3)).toEqual(["nice", "-n", "10"]);
    expect(r).toContain("--window-memory=256m");
    expect(r).toContain("--threads=2");
  });
  test("die Freigabe nennt den Tip von main, jeden Ref und den Hash des Berichts; ohne main gibt es keine", () => {
    const f = freigabe({ "refs/heads/main": "a".repeat(40) }, { datei: "bericht.json", inhalt: "{}" }, new Date(0));
    expect(f).toEqual({ tip: "a".repeat(40), refs: { "refs/heads/main": "a".repeat(40) }, bericht: { datei: "bericht.json", sha256: new Bun.CryptoHasher("sha256").update("{}").digest("hex") }, zeit: "1970-01-01T00:00:00.000Z" });
    expect(() => freigabe({ "refs/tags/v1": "b".repeat(40) }, { datei: "bericht.json", inhalt: "{}" })).toThrow();
  });
});

// der ganze Lauf auf einem kleinen Repo: jede Entscheidung greift in der ganzen Geschichte, und was bleiben soll, bleibt
const hatFilterRepo = existsSync("/opt/homebrew/bin/git-filter-repo") || !!Bun.which("git-filter-repo");
describe.skipIf(!hatFilterRepo)("der Lauf auf einem kleinen Repo", () => {
  const dir = mkdtempSync(join(tmpdir(), "veroeff-lauf-"));
  const git = (cwd: string, ...a: string[]): string => {
    const r = Bun.spawnSync(["git", "-C", cwd, ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
    expect(r.stderr.toString().includes("fatal")).toBe(false);
    return r.stdout.toString();
  };
  const quelle = join(dir, "quelle"), bindung = join(dir, "bindung"), ziel = join(dir, "ziel");
  const commit = (autor: string, mail: string, msg: string): void => {
    git(quelle, "add", "-A");
    const r = Bun.spawnSync(["git", "-C", quelle, "-c", `user.name=${autor}`, "-c", `user.email=${mail}`, "commit", "-q", "-m", msg], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
    expect(r.exitCode).toBe(0);
  };
  const lauf = (extra: string[] = []): { code: number; out: string } => {
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), ziel, "--quelle", quelle, "--bindung", bindung, ...extra], { stdout: "pipe", stderr: "pipe" });
    return { code: r.exitCode ?? -1, out: r.stdout.toString() + r.stderr.toString() };
  };
  test("Wörter, Bilder, Refs und Mailmap greifen; Geschichte, deutsche Texte und das Icon bleiben", () => {
    mkdirSync(quelle); mkdirSync(bindung);
    git(quelle, "init", "-q", "-b", "main");
    writeFileSync(join(quelle, "README.md"), "Fleet. Projekt Zebra ist geheim. Robo hat das gebaut.\n");
    writeFileSync(join(quelle, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>\n");
    commit("Robo Eins", "robo@local", "feat: Zebra-Notiz angelegt");
    writeFileSync(join(quelle, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    writeFileSync(join(quelle, "ohne-endung"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]));
    mkdirSync(join(quelle, "docs")); writeFileSync(join(quelle, "docs", "ZEBRA-notizen.md"), "nur Zebra\n");
    writeFileSync(join(quelle, "seite.html"), `<img src="data:image/png;base64,${"QUJD".repeat(60)}">\n`);
    commit("Agent", "agent@example.invalid", "fix: ein Bild und die Zebra-Notizen kommen dazu");
    git(quelle, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", "tag", "-a", "v1", "-m", "Zebra-Fassung");
    git(quelle, "checkout", "-q", "-b", "archiv/alt");
    writeFileSync(join(quelle, "nur-im-archiv.txt"), "Zebra\n");
    commit("Robo Eins", "robo@local", "chore: Archiv");
    git(quelle, "checkout", "-q", "main");
    writeFileSync(join(bindung, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }],
      veroeffentlichungEntscheide: { umsetzen: { entfernen: [{ name: "zebra", ersatz: "Fremdprojekt" }], bilder: true, refs: ["refs/heads/main", "refs/tags/"],
        mailmap: [{ neu: "Pat <pat@example.com>", alt: ["Robo Eins <robo@local>"] }, { neu: "Agent <agent@example.invalid>", alt: [] }] } } }));
    const l = lauf();
    expect([l.code, l.code ? l.out.slice(-600) : ""]).toEqual([0, ""]);
    const mirror = join(ziel, "mirror.git");
    const alles = git(mirror, "log", "--all", "-p", "--format=fuller", "--no-renames");
    expect(/zebra|robo/i.test(alles)).toBe(false);
    expect(alles).toContain("Fremdprojekt-Notiz angelegt");
    expect(alles).toContain("fix: ein Bild und die");
    expect(git(mirror, "log", "--all", "--name-only", "--format=").split("\n").filter((p) => /png|ohne-endung|zebra|archiv/i.test(p))).toEqual([]);
    expect(git(mirror, "ls-tree", "-r", "--name-only", "main").split("\n").filter(Boolean).sort()).toEqual(["README.md", "icon.svg", "seite.html"]);
    expect(git(mirror, "for-each-ref", "--format=%(refname)").split("\n").filter(Boolean).sort()).toEqual(["refs/heads/main", "refs/tags/v1"]);
    expect([...new Set(git(mirror, "log", "--all", "--format=%an <%ae>|%cn <%ce>").split("\n").filter(Boolean))].sort())
      .toEqual(["Agent <agent@example.invalid>|Agent <agent@example.invalid>", "Pat <pat@example.com>|Pat <pat@example.com>"]);
    expect(git(mirror, "remote").trim()).toBe("");
    const b = JSON.parse(readFileSync(join(ziel, "bericht.json"), "utf8"));
    expect([b.vorher.probe.pfadMitWort.zebra, b.nachher.probe.pfadMitWort.zebra]).toEqual([1, 0]);
    expect([b.vorher.probe.bildPfade, b.nachher.probe.bildPfade]).toEqual([1, 0]);
    expect(b.vorher.probe.bildMagie).toEqual({ png: 1, jpeg: 1 });
    expect(b.nachher.probe.bildMagie).toEqual({});
    expect([b.vorher.probe.identitaeten.length, b.nachher.probe.identitaeten.length]).toEqual([2, 2]);
    expect(b.vorher.werte.entfernt.zebra).toBeGreaterThan(0);
    expect(b.nachher.werte.entfernt).toBeUndefined();
    expect(b.vorher.werte["bild-data-uri"]["data-uri"]).toBe(1);
    expect(b.nachher.werte["bild-data-uri"]).toBeUndefined();
    // nichts blieb, was nicht bleiben darf: die Kopie ist freigegeben, mit dem Tip von main, jedem Ref und dem Hash des Berichts; kein Repack ohne --repack
    expect(b.rest).toEqual([]);
    expect(b.umgesetzt.repack).toBeNull();
    const f = JSON.parse(readFileSync(join(ziel, "freigabe.json"), "utf8"));
    expect(f.tip).toBe(git(mirror, "rev-parse", "refs/heads/main").trim());
    expect(f.refs).toEqual({ "refs/heads/main": f.tip, "refs/tags/v1": git(mirror, "rev-parse", "refs/tags/v1").trim() });
    expect(f.bericht).toEqual({ datei: "bericht.json", sha256: new Bun.CryptoHasher("sha256").update(readFileSync(join(ziel, "bericht.json"))).digest("hex") });
    expect(Date.now() - Date.parse(f.zeit)).toBeLessThan(120_000);
    expect(readFileSync(join(mirror, "hooks", "pre-push"), "utf8")).toBe(readFileSync(join(import.meta.dir, "..", "tools", "git-hooks", "pre-push"), "utf8"));
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("die Positivliste lässt nur Produkt und Wissen in der ganzen Geschichte, Owner-Zitate gehen in Dateien und Nachrichten", () => {
    const d2 = mkdtempSync(join(tmpdir(), "veroeff-pos-"));
    const q = join(d2, "quelle"), bi = join(d2, "bindung"), zi = join(d2, "ziel");
    mkdirSync(q); mkdirSync(bi);
    const g = (...a: string[]): void => { const r = Bun.spawnSync(["git", "-C", q, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }); expect(r.exitCode).toBe(0); };
    g("init", "-q", "-b", "main");
    mkdirSync(join(q, "docs", "messungen"), { recursive: true }); mkdirSync(join(q, "docs", "start")); mkdirSync(join(q, "server"));
    writeFileSync(join(q, "docs", "messungen", "tagebuch.md"), "Tagebuch: Owner sagt „alles privat“\n");
    writeFileSync(join(q, "docs", "start", "direction.md"), "# Richtung\nStandard und DAR.\n");
    writeFileSync(join(q, "server", "a.ts"), "// owner\u00201.1.: „mach es kalt“\nexport const x = 1;\nconst ok = \"Das Feld „bereit“\";\n");
    writeFileSync(join(q, "HANDOFF.md"), "Übergabe\n");
    mkdirSync(join(q, "docs", "packs")); writeFileSync(join(q, "docs", "packs", "wwo.md"), "# Pack\nEr diktiert und sagt Robos Wörter.\n");
    g("add", "-A"); g("commit", "-q", "-m", "docs: Tagebuch und Richtung\n\nOwner 1.1.: „wörtlich im Text“ und ein DAR");
    writeFileSync(join(q, "docs", "messungen", "nur-tagebuch.md"), "mehr\n"); g("add", "-A"); g("commit", "-q", "-m", "docs: nur Tagebuch");
    writeFileSync(join(q, "docs", "packs", "wwo.md"), "# Pack\nAllgemein geschrieben.\n"); g("add", "-A"); g("commit", "-q", "-m", "docs: der Pack wird allgemein");
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }], veroeffentlichungEntscheide: { umsetzen: {
      entfernen: [{ name: "DAR", ersatz: "Auflage", wort: true }], positivliste: true, zitate: true, bilder: true, nurLetzteFassung: ["docs/packs/wwo.md"], refs: ["refs/heads/main", "refs/tags/"], mailmap: [{ neu: "Agent <agent@example.invalid>", alt: [] }] } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi, "--ohne-bauen"], { stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode, r.exitCode ? r.stdout.toString() + r.stderr.toString().slice(-500) : ""]).toEqual([0, ""]);
    const m = join(zi, "mirror.git");
    const out = (...a: string[]): string => Bun.spawnSync(["git", "-C", m, ...a], { stdout: "pipe" }).stdout.toString();
    expect(out("ls-tree", "-r", "--name-only", "main").split("\n").filter(Boolean).sort()).toEqual(["docs/packs/wwo.md", "docs/start/direction.md", "server/a.ts"]);
    expect(out("rev-list", "--all", "--count").trim()).toBe("2");
    expect(out("log", "--all", "-p", "--format=%B")).toContain("Allgemein geschrieben.");
    expect(out("log", "--all", "-p", "--format=%B")).not.toContain("diktiert");
    const alles = out("log", "--all", "-p", "--format=%B");
    expect(alles).toContain("„bereit“");
    expect(alles).toContain("docs: Tagebuch und Richtung");
    expect(alles).toContain("Standard und Auflage");
    for (const weg of ["wörtlich im Text", "mach es kalt", "alles privat", "Tagebuch:", "Übergabe", " DAR"]) expect([weg, alles.includes(weg)]).toEqual([weg, false]);
    expect(alles).toContain("Owner\u00201.1.: „[Zitat entfernt]“");
    const b = JSON.parse(readFileSync(join(zi, "bericht.json"), "utf8"));
    expect([b.vorher.arten["owner-zitat"].vorkommen, b.nachher.arten["owner-zitat"]?.vorkommen ?? 0]).toEqual([3, 0]);
    expect([b.vorher.probe.fassungen["docs/packs/wwo.md"], b.nachher.probe.fassungen["docs/packs/wwo.md"]]).toEqual([2, 1]);
    expect([b.vorher.probe.hauptDateien["docs/messungen"], b.nachher.probe.hauptDateien["docs/messungen"]]).toEqual([2, undefined]);
    rmSync(d2, { recursive: true, force: true });
  }, 60_000);

  test("Sätze, Muster und einzelne Dateien werden in jeder Fassung ersetzt: erfundener Satz gleicher Länge, Trailer ohne Rest, Sitzung und Schlüssel umgebaut", () => {
    const d3 = mkdtempSync(join(tmpdir(), "veroeff-wl-"));
    const q = join(d3, "quelle"), bi = join(d3, "bindung"), zi = join(d3, "ziel");
    mkdirSync(q); mkdirSync(bi); mkdirSync(join(q, "server")); mkdirSync(join(q, "e2e"));
    const g = (...a: string[]): void => { const r = Bun.spawnSync(["git", "-C", q, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }); expect(r.exitCode).toBe(0); };
    g("init", "-q", "-b", "main");
    const satz = "Und zeig mir bitte die Karten.", zitat = "Sehr schön, das bleibt nicht.";
    const key = ["sk", "ant", "api03", "GeheimGeheim1234"].join("-");
    const sitzung = (u: string): string => JSON.stringify({ recorded: "echt " + u, id: u, cwd: "/private/tmp/claude-501/x/y" });
    const u1 = "3f2a9c1e-7b4d-4e0a-9d21-5c8e6a1b0f77", u2 = "11111111-2222-4333-8444-555555555555";
    writeFileSync(join(q, "e2e", "a.ts"), `export const t = "${satz}";\nexport const u = "${zitat}";\n`);
    writeFileSync(join(q, "server", "fix.json"), sitzung(u1)); writeFileSync(join(q, "e2e", "k.ts"), `export const k = "${key}";\n`);
    g("add", "-A"); g("commit", "-q", "-m", `feat: eins\n\nIm Text steht: ${satz}\n\nClaude-Session: https://claude.ai/code/session_abc123`);
    writeFileSync(join(q, "server", "fix.json"), sitzung(u2)); writeFileSync(join(q, "e2e", "k.ts"), `export const k = "${key}"; // neu\n`);
    g("add", "-A"); g("commit", "-q", "-m", "fix: zwei\n\nClaude-Session: https://claude.ai/code/session_def456\n");
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }], geprueft: [{ hash: "sha256:a6ea0451929a", warum: "erfundener Schlüssel dieses Tests" }, { hash: "sha256:178190130814", warum: "der gleich lange Platzhalter, den der Umbau einsetzt" }], veroeffentlichungEntscheide: { umsetzen: {
      woertlich: [satz, { text: zitat, ersatz: "[Zitat entfernt]" }], regex: [{ muster: "\\n*Claude-Session: https://claude\\.ai/code/session_[^\\n]*", ersatz: "" }],
      dateien: [{ pfad: "server/fix.json", art: "transkript" }, { pfad: "e2e/k.ts", art: "schluessel" }], refs: ["refs/heads/main"], mailmap: [{ neu: "Agent <agent@example.invalid>", alt: [] }] } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi, "--ohne-bauen"], { stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode, r.exitCode ? r.stdout.toString() + r.stderr.toString().slice(-500) : ""]).toEqual([0, ""]);
    const m = join(zi, "mirror.git");
    const out = (...a: string[]): string => Bun.spawnSync(["git", "-C", m, ...a], { stdout: "pipe" }).stdout.toString();
    const alles = out("log", "--all", "-p", "--format=%B");
    for (const weg of [satz, zitat, "claude.ai/code", "GeheimGeheim", u1, u2, "/private/tmp", "echt "]) expect([weg, alles.includes(weg)]).toEqual([weg, false]);
    const neu = out("show", "main:e2e/a.ts").split("\n");
    expect([neu[0].length, neu[1]]).toEqual([`export const t = "${satz}";`.length, "export const u = \"[Zitat entfernt]\";"]);
    expect(out("log", "--all", "--format=%B").split("\n").filter((x) => /Im Text steht/.test(x))[0]).toHaveLength(`Im Text steht: ${satz}`.length);
    expect(out("log", "main", "--format=%s").trim().split("\n")).toEqual(["fix: zwei", "feat: eins"]);
    expect(out("log", "main", "--format=%B").endsWith("\n")).toBe(true);
    expect(out("log", "main", "-1", "--format=%B").trim()).toBe("fix: zwei");
    expect(out("show", "main:e2e/k.ts")).toBe(`export const k = "sk-ant-${"x".repeat(key.length - 7)}"; // neu\n`);
    expect(JSON.parse(out("show", "main:server/fix.json")).cwd).toBe("/tmp/probe");
    rmSync(d3, { recursive: true, force: true });
  }, 60_000);

  test("jede Commit-Nachricht schrumpft auf ihre erste Zeile, ein Zitat im Betreff geht, ein Wortlaut über Kommentarzeilen geht ganz", () => {
    const d4 = mkdtempSync(join(tmpdir(), "veroeff-ez-"));
    const q = join(d4, "quelle"), bi = join(d4, "bindung"), zi = join(d4, "ziel");
    mkdirSync(q); mkdirSync(bi); mkdirSync(join(q, "server"));
    const g = (...a: string[]): void => { const r = Bun.spawnSync(["git", "-C", q, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }); expect(r.exitCode).toBe(0); };
    g("init", "-q", "-b", "main");
    writeFileSync(join(q, "server", "a.ts"), "export const a = 1;\n// der Gast sagte: \"ein erfundener Wortlaut, der\n// über zwei Zeilen geht\" — und weiter\nexport const b = \"Owners Gerät\";\n");
    g("add", "-A"); g("commit", "-q", "-m", "feat: erster Betreff\n\nRumpf mit \"einem Zitat des Owners, das weg muss\".\n\nClaude-Session: https://claude.ai/code/session_x");
    writeFileSync(join(q, "server", "a.ts"), "export const a = 2;\n"); g("add", "-A");
    g("commit", "-q", "-m", "docs: Owner\u00201.1.: „ein Zitat im Betreff“ bleibt nicht\n\nzweiter Rumpf");
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }], veroeffentlichungEntscheide: { umsetzen: { zitate: true, nachrichtErsteZeile: true,
      zitatTexte: ["ein erfundener Wortlaut, der über zwei Zeilen geht"], regex: [{ muster: "\\bXYs\\b", ersatz: "Owners" }], refs: ["refs/heads/main"], mailmap: [{ neu: "Agent <agent@example.invalid>", alt: [] }] } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi, "--ohne-bauen"], { stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode, r.exitCode ? r.stdout.toString() + r.stderr.toString().slice(-500) : ""]).toEqual([0, ""]);
    const m = join(zi, "mirror.git");
    const out = (...a: string[]): string => Bun.spawnSync(["git", "-C", m, ...a], { stdout: "pipe" }).stdout.toString();
    expect(out("log", "main", "--format=%B%x00").split("\0").map((x) => x.trim()).filter(Boolean)).toEqual(["docs: Owner\u00201.1.: „[Zitat entfernt]“ bleibt nicht", "feat: erster Betreff"]);
    expect(out("show", "main~1:server/a.ts")).toBe("export const a = 1;\n// der Gast sagte: \"[Zitat entfernt]\" — und weiter\nexport const b = \"Owners Gerät\";\n");
    rmSync(d4, { recursive: true, force: true });
  }, 60_000);

  test("bleibt nach dem Umschreiben etwas, das nicht bleiben darf, hält der Lauf an: Exit 2, keine Freigabe (auch keine alte), und der Scan danach läuft auch mit Repack", () => {
    const d5 = mkdtempSync(join(tmpdir(), "veroeff-rest-"));
    const q = join(d5, "quelle"), bi = join(d5, "bindung"), zi = join(d5, "ziel");
    mkdirSync(q); mkdirSync(bi); mkdirSync(zi); mkdirSync(join(q, "notes")); mkdirSync(join(q, "home", "pat"), { recursive: true });
    const g = (wer: string, ...a: string[]): void => {
      const [name, mail] = wer.split(" <");
      const r = Bun.spawnSync(["git", "-C", q, "-c", `user.name=${name}`, "-c", `user.email=${mail!.slice(0, -1)}`, ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
      expect(r.exitCode).toBe(0);
    };
    const agent = "Agent <agent@example.invalid>";
    g(agent, "init", "-q", "-b", "main");
    writeFileSync(join(q, "README.md"), "Fleet\n");
    writeFileSync(join(q, "daten.bin"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("made by Robo Eins"), Buffer.from([0, 3])]));
    g(agent, "add", "-A"); g(agent, "commit", "-q", "-m", "feat: eins");
    writeFileSync(join(q, "notes", "pat@example.org.txt"), "x\n"); writeFileSync(join(q, "home", "pat", "a.txt"), "y\n"); writeFileSync(join(q, "robo-notizen.txt"), "z\n");
    // derselbe Inhalt wie README.md unter einem Pfad mit Namen, ein Gitlink mit Namen, ein Name nur in UTF-16
    writeFileSync(join(q, "notes", "robo-diary.md"), "Fleet\n");
    writeFileSync(join(q, "Localizable.strings"), Buffer.from("Author: Quill Q\n", "utf16le"));
    g(agent, "add", "-A");
    g(agent, "update-index", "--add", "--cacheinfo", `160000,${"a".repeat(40)},vendor/robo-sub`);
    g("Zebra Bot <bot@example.invalid>", "commit", "-q", "-m", "fix: zwei");
    g(agent, "checkout", "-q", "-b", "nebenbei"); writeFileSync(join(q, "neben.txt"), "n\n"); g(agent, "add", "-A"); g(agent, "commit", "-q", "-m", "chore: neben");
    g(agent, "checkout", "-q", "main");
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }, { name: "quill", ersatz: "someone" }], entscheiden: [{ name: "zebra", warum: "Test" }],
      veroeffentlichungEntscheide: { umsetzen: { mailmap: [{ neu: agent, alt: [] }] } } }));
    writeFileSync(join(zi, "freigabe.json"), "{\"alt\": true}\n");
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi, "--ohne-bauen", "--repack"], { stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode, r.stderr.toString().slice(-300)]).toEqual([2, ""]);
    expect(existsSync(join(zi, "freigabe.json"))).toBe(false);
    const b = JSON.parse(readFileSync(join(zi, "bericht.json"), "utf8"));
    expect(b.umgesetzt.repack).toContain("--window-memory=256m");
    expect(b.nachher).not.toBeNull();
    const rest = (b.rest as { art: string; wert: string | null }[]).map((x) => `${x.art} ${x.wert}`).sort();
    expect(rest).toEqual(["identitaet-entscheiden Zebra Bot <bot@example.invalid>", "identitaet-fremd Zebra Bot <bot@example.invalid>",
      "name quill", "name robo", "pfad-home home/pat/a.txt", "pfad-mail notes/pat@example.org.txt", "pfad-name notes/robo-diary.md", "pfad-name robo-notizen.txt", "pfad-name vendor/robo-sub"]);
    // nur main ging in die Kopie, der Zweig nicht
    expect(Bun.spawnSync(["git", "-C", join(zi, "mirror.git"), "for-each-ref", "--format=%(refname)"], { stdout: "pipe" }).stdout.toString().trim()).toBe("refs/heads/main");
    expect(readFileSync(join(zi, "bericht.md"), "utf8")).toContain("Angehalten nach dem Umschreiben, keine Freigabe");
    rmSync(d5, { recursive: true, force: true });
  }, 60_000);

  test("UTF-16 nach einem langen ASCII-Vorlauf (das erste NUL hinter 8000 Bytes) wird gelesen, auch mit Umlaut: Exit 2, keine Freigabe", () => {
    const d8 = mkdtempSync(join(tmpdir(), "veroeff-utf16-"));
    const q = join(d8, "quelle"), bi = join(d8, "bindung"), zi = join(d8, "ziel");
    mkdirSync(q); mkdirSync(bi);
    const g = (...a: string[]): void => { const r = Bun.spawnSync(["git", "-C", q, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }); expect(r.exitCode).toBe(0); };
    g("init", "-q", "-b", "main");
    // die Eingabe des Prüfers: 1000 × "log line\n" und dann der Name, alles als UTF-16LE
    writeFileSync(join(q, "sitzung.log"), Buffer.from(`${"log line\n".repeat(1000)}by Robo Mahler\n`, "utf16le"));
    writeFileSync(join(q, "notiz.log"), Buffer.from(`${"log line\n".repeat(1000)}von Jörg\n`, "utf16le"));
    g("add", "-A"); g("commit", "-q", "-m", "feat: Protokolle");
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo", ersatz: "someone" }, { name: "jörg", ersatz: "someone" }],
      veroeffentlichungEntscheide: { umsetzen: { mailmap: [{ neu: "Agent <agent@example.invalid>", alt: [] }] } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi, "--ohne-bauen"], { stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(2);
    expect(existsSync(join(zi, "freigabe.json"))).toBe(false);
    expect((JSON.parse(readFileSync(join(zi, "bericht.json"), "utf8")).rest as { art: string; wert: string }[]).map((x) => `${x.art} ${x.wert}`).sort()).toEqual(["name jörg", "name robo"]);
    rmSync(d8, { recursive: true, force: true });
  }, 60_000);

  test("ein Lauf mit Rest baut keine Ansicht der Kopie (kein Klon ohne Freigabe), auch mit Positivliste und ohne --ohne-bauen", () => {
    const d7 = mkdtempSync(join(tmpdir(), "veroeff-ansicht-"));
    const q = join(d7, "quelle"), bi = join(d7, "bindung"), zi = join(d7, "ziel");
    mkdirSync(join(q, "server"), { recursive: true }); mkdirSync(bi);
    const g = (...a: string[]): void => { const r = Bun.spawnSync(["git", "-C", q, "-c", "user.name=Agent", "-c", "user.email=agent@example.invalid", ...a], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }); expect(r.exitCode).toBe(0); };
    g("init", "-q", "-b", "main");
    writeFileSync(join(q, "server", "a.ts"), "export const a = 1;\n"); g("add", "-A"); g("commit", "-q", "-m", "feat: a");
    // keine Mailmap: die Identität ist nicht freigegeben, ein Rest
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo" }], veroeffentlichungEntscheide: { umsetzen: { positivliste: true } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi], { stdout: "pipe", stderr: "pipe" });
    expect(r.exitCode).toBe(2);
    expect([existsSync(join(zi, "ansicht")), existsSync(join(zi, "freigabe.json")), JSON.parse(readFileSync(join(zi, "bericht.json"), "utf8")).gebaut]).toEqual([false, false, { build: null, test: null }]);
    rmSync(d7, { recursive: true, force: true });
  }, 60_000);

  test("eine Bindung, die einen anderen Ref als main und Tags in die Kopie nehmen will, wird abgelehnt, bevor etwas geklont wird", () => {
    const d6 = mkdtempSync(join(tmpdir(), "veroeff-refs-"));
    const q = join(d6, "quelle"), bi = join(d6, "bindung"), zi = join(d6, "ziel");
    mkdirSync(q); mkdirSync(bi);
    Bun.spawnSync(["git", "-C", q, "init", "-q", "-b", "main"]);
    writeFileSync(join(bi, "namen.json"), JSON.stringify({ ersetzen: [{ name: "robo" }], veroeffentlichungEntscheide: { umsetzen: { refs: ["refs/heads/main", "refs/heads/"] } } }));
    const r = Bun.spawnSync(["bun", join(import.meta.dir, "..", "tools", "veroeffentlichung.ts"), zi, "--quelle", q, "--bindung", bi], { stdout: "pipe", stderr: "pipe" });
    expect([r.exitCode, r.stderr.toString().includes("refs/heads/")]).toEqual([1, true]);
    expect(existsSync(join(zi, "mirror.git"))).toBe(false);
    rmSync(d6, { recursive: true, force: true });
  });
});
