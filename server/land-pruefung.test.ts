// Die Land-Prüfung, aus den Worten des Auftrags: ein Land, das ein Wort der Liste neu auf main bringt, wird abgewiesen und nennt Datei und Zeile, nie
// das Wort; ein altes Wort auf main macht kein Land rot; ein Klon ohne Liste landet wie zuvor und sagt es einmal. Das Wort hier ist erfunden, und das
// Zitat wird zusammengesetzt: diese Datei liegt selbst auf der Positivliste und landet durch dieselbe Prüfung.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Answer, branchTestkit, type Fixture, post, sh } from "./branches-testkit";
import { abweisung, istFleet, KEINE_LISTE, landPruefung, liesListe, REPO_UNKLAR, SCHALTER, type Urteil, vergissGesagt } from "./land-pruefung";

const WORT = "Zwirbelkrone", GANZ = "Quarnwerk", FREI = "Stehenbleibt";
const ZITAT = `${"Own"}${"er"} 12.10.`;

const orte: string[] = [];
afterAll(() => { for (const o of orte) rmSync(o, { recursive: true, force: true }); });
const ordner = (): string => { const d = mkdtempSync(join(tmpdir(), "land-pruefung-")); orte.push(d); return d; };
const lesen = async (dir: string, ...args: string[]) => {
  const p = Bun.spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(p.stdout).text();
  return { out: out.trim(), code: await p.exited };
};
function liste(dir = ordner()): string {
  writeFileSync(join(dir, "namen.json"), JSON.stringify({ ersetzen: [{ name: WORT }, { name: "ab" }], entscheiden: [{ name: GANZ }], bleibt: [{ name: FREI }],
    veroeffentlichungEntscheide: { umsetzen: { entfernen: [{ name: "Fenkelhof", wort: true }, { name: "Murmeltal" }] } } }));
  return dir;
}
function repoMit(dateien: Record<string, string>): string {
  const repo = ordner();
  sh(repo, "init", "-q", "-b", "main");
  schreibe(repo, dateien, "basis");
  return repo;
}
function schreibe(repo: string, dateien: Record<string, string | null>, nachricht: string): string {
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    if (inhalt === null) { rmSync(join(repo, pfad)); continue; }
    mkdirSync(dirname(join(repo, pfad)), { recursive: true });
    writeFileSync(join(repo, pfad), inhalt);
  }
  sh(repo, "add", "-A");
  sh(repo, "commit", "-q", "--allow-empty", "-m", nachricht);
  return sh(repo, "rev-parse", "HEAD");
}
const gesagt: string[] = [];
const urteil = (repo: string, dir: string, von: string, nach = "HEAD", jetzt = Date.now(), gilt?: (repo: string) => Promise<boolean | "unklar">): Promise<Urteil> =>
  landPruefung({ lesen, gilt, dir, now: () => jetzt, sage: (art, detail) => { gesagt.push(`${art} ${detail}`); } }, repo, von, nach, true);
/** Bringt `dateien` per Commit und antwortet, was die Prüfung zu diesem Schritt sagt. */
async function schritt(start: Record<string, string>, dateien: Record<string, string | null>, nachricht = "arbeit", dir = liste()): Promise<Urteil> {
  const repo = repoMit(start);
  const von = sh(repo, "rev-parse", "HEAD");
  schreibe(repo, dateien, nachricht);
  return urteil(repo, dir, von);
}
beforeEach(() => { gesagt.length = 0; vergissGesagt(); });

describe("Ein Wort der Liste kommt neu auf main", () => {
  test("ein Land mit dem Wort in einer hinzugefügten Zeile wird abgewiesen, nennt Datei, Zeile und Spalte und nie das Wort; dasselbe ohne das Wort geht durch", async () => {
    const start = { "docs/a.md": "eins\nzwei\n" };
    const rot = await schritt(start, { "docs/a.md": `eins\nzwei\ndas ${WORT} hier\n` });
    expect(rot.stop).toContain("docs/a.md:3:5");
    expect(rot.stop).toContain("docs/packs/running-fleet.md");
    expect((await schritt(start, { "docs/a.md": "eins\nzwei\ndas Andere hier\n" })).stop).toBeNull();
    const alles = `${rot.stop} ${gesagt.join(" ")}`.toLowerCase();
    for (const w of [WORT, GANZ, FREI]) expect(alles).not.toContain(w.toLowerCase());
    expect(gesagt.some((g) => g.startsWith("land_pruefung_rot"))).toBe(true);
  });

  test("jede Schreibweise zählt", async () => {
    expect((await schritt({ "a.md": "x\n" }, { "a.md": `x\n${WORT.toUpperCase()}\n` })).stop).toContain("a.md:2:1");
  });

  test("eine Inhaltszeile, die wie ein Kopf des Patches aussieht, wird trotzdem gelesen", async () => {
    expect((await schritt({ "a.md": "x\n" }, { "a.md": `x\n++ b/${WORT}\n-- a/${WORT}\n` })).stop).toContain("a.md:2:");
  });

  test("ein Bild oder eine andere Binärdatei versteckt das Wort nicht", async () => {
    const r = repoMit({ "a.md": "x\n" }), von = sh(r, "rev-parse", "HEAD");
    writeFileSync(join(r, "bild.bin"), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`${WORT}\n`)]));
    sh(r, "add", "-A"); sh(r, "commit", "-q", "-m", "bild");
    expect((await urteil(r, liste(), von)).stop).toContain("bild.bin:");
  });

  test("ein neuer Dateiname mit dem Wort wird abgewiesen, und auch der Pfad in der Antwort trägt es nicht", async () => {
    const rot = await schritt({ "a.md": "x\n" }, { [`docs/${WORT}-plan.md`]: "harmlos\n" });
    expect(rot.stop).toContain("docs/[…]-plan.md (file name)");
    expect(rot.stop!.toLowerCase()).not.toContain(WORT.toLowerCase());
  });

  test("ein Commit-Text bringt das Wort ebenso auf main", async () => {
    const rot = await schritt({ "a.md": "x\n" }, { "a.md": "y\n" }, `fix: etwas\n\nfür ${WORT}`);
    expect(rot.stop).toMatch(/commit [0-9a-f]{12} message, line 3:5/);
    expect(rot.stop!.toLowerCase()).not.toContain(WORT.toLowerCase());
  });
});

describe("Ein altes Wort auf main macht kein Land rot", () => {
  const alt = { "docs/alt.md": `eins\nmit ${WORT} darin\ndrei\n`, "docs/b.md": "b\n" };
  test("ein Land, das daneben arbeitet", async () => {
    expect((await schritt(alt, { "docs/b.md": "c\n" })).stop).toBeNull();
  });
  test("ein Land, das die alte Zeile umbricht oder ändert", async () => {
    expect((await schritt(alt, { "docs/alt.md": `eins\nmit ${WORT} darin, nun länger\ndrei\n` })).stop).toBeNull();
  });
  test("ein Land, das die Datei umbenennt oder die Zeile in eine andere verschiebt", async () => {
    expect((await schritt(alt, { "docs/alt.md": null, "docs/neu.md": alt["docs/alt.md"] })).stop).toBeNull();
    expect((await schritt(alt, { "docs/alt.md": "eins\ndrei\n", "docs/b.md": `b\nmit ${WORT} darin\n` })).stop).toBeNull();
  });
  test("ein Land, das das Wort entfernt", async () => {
    expect((await schritt(alt, { "docs/alt.md": "eins\ndrei\n" })).stop).toBeNull();
  });
  test("eine zweite Stelle neben der alten ist neu: rot, und die hinzugefügte Zeile steht in der Antwort", async () => {
    const rot = await schritt(alt, { "docs/b.md": `b\nnoch ${WORT}\n` });
    expect(rot.stop).toContain("docs/b.md:2:6");
    expect(rot.stop).not.toContain("docs/alt.md");
  });
  test("wer ein Wort entfernt, darf kein anderes bringen", async () => {
    expect((await schritt(alt, { "docs/alt.md": `eins\nmit ${GANZ} darin\ndrei\n` })).stop).toContain("docs/alt.md:2:5");
  });
});

describe("Die Abschnitte und Wortgrenzen der Liste", () => {
  const start = { "a.md": "x\n" };
  test("`ersetzen` und `entfernen` ohne `wort` treffen auch mitten im Wort", async () => {
    expect((await schritt(start, { "a.md": `x\nvor${WORT}nach\n` })).stop).toContain("a.md:2:4");
    expect((await schritt(start, { "a.md": "x\nvorMurmeltalnach\n" })).stop).toContain("a.md:2:4");
  });
  test("`entscheiden` und `entfernen` mit `wort` treffen nur ganze Wörter; der Unterstrich und der Bindestrich sind eine Grenze", async () => {
    expect((await schritt(start, { "a.md": `x\nvor${GANZ}nach Fenkelhofer\n` })).stop).toBeNull();
    expect((await schritt(start, { "a.md": `x\n${GANZ}_plan\n` })).stop).toContain("a.md:2:1");
    expect((await schritt(start, { "a.md": `x\nder Fenkelhof-Plan\n` })).stop).toContain("a.md:2:5");
  });
  test("`bleibt` zählt nicht, und ein Eintrag unter drei Zeichen zählt nicht", async () => {
    expect((await schritt(start, { "a.md": `x\n${FREI} ab\n` })).stop).toBeNull();
    expect(liesListe(liste())).toMatchObject({ stand: "da", woerter: 4 });
  });
});

describe("Ein Eintrag mit `landFrei`", () => {
  const start = { "a.md": "x\n" };
  const FREIES = "Pfrimmelhain", NEBEN = "Wolkenzaun";
  // die Veröffentlichung liest den Eintrag weiter: nur die Land-Prüfung lässt ihn aus
  const mit = (eintrag: (e: { name: string; landFrei?: unknown }) => object): string => {
    const dir = ordner();
    writeFileSync(join(dir, "namen.json"), JSON.stringify(eintrag({ name: FREIES, landFrei: "zeigt nur auf einen lokalen Ordner" })));
    return dir;
  };
  const inAbschnitt: Record<string, string> = {
    ersetzen: mit((e) => ({ ersetzen: [e, { name: NEBEN }] })),
    entscheiden: mit((e) => ({ entscheiden: [e, { name: NEBEN }] })),
    entfernen: mit((e) => ({ veroeffentlichungEntscheide: { umsetzen: { entfernen: [e, { name: NEBEN }] } } })),
  };
  for (const [abschnitt, dir] of Object.entries(inAbschnitt)) {
    test(`in \`${abschnitt}\` weist niemanden ab, und sein Nachbar ohne das Feld bleibt rot`, async () => {
      expect((await schritt(start, { "a.md": `x\n${FREIES}\n` }, "arbeit", dir)).stop).toBeNull();
      expect((await schritt(start, { "a.md": `x\n${NEBEN}\n` }, "arbeit", dir)).stop).toContain("a.md:2:1");
    });
  }
  test("ohne Grund zählt das Feld nicht: leer, nur Leerzeichen oder kein Text bleibt rot", async () => {
    for (const landFrei of ["", "   ", true]) {
      const dir = ordner();
      writeFileSync(join(dir, "namen.json"), JSON.stringify({ ersetzen: [{ name: FREIES, landFrei }] }));
      expect((await schritt(start, { "a.md": `x\n${FREIES}\n` }, "arbeit", dir)).stop).toContain("a.md:2:1");
    }
  });
});

describe("Ein neues datiertes Owner-Zitat", () => {
  const start = { "server/a.ts": "// x\n", "docs/neuaufbau/plan.md": "x\n" };
  test("in einer Datei, die veröffentlicht wird, wird abgewiesen", async () => {
    const rot = await schritt(start, { "server/a.ts": `// x (${ZITAT}: „so“)\n` });
    expect(rot.stop).toContain("server/a.ts:1:7");
    expect(rot.stop).toContain("published");
    expect(rot.stop).not.toContain(ZITAT);
  });
  test("in einem Ordner abseits der Liste darf es stehen", async () => {
    expect((await schritt(start, { "docs/neuaufbau/plan.md": `x (${ZITAT}: „so“)\n` })).stop).toBeNull();
  });
  test("das alte Zitat in einer umgebrochenen Zeile bleibt grün, ein Umzug auf die Liste wird rot", async () => {
    const alt = { "server/a.ts": `// x (${ZITAT}: „so“)\n`, "docs/neuaufbau/plan.md": `y (${ZITAT})\n` };
    expect((await schritt(alt, { "server/a.ts": `// neu umbrochen (${ZITAT}: „so“)\n` })).stop).toBeNull();
    expect((await schritt(alt, { "docs/neuaufbau/plan.md": "y\n", "docs/packs/n.md": `y (${ZITAT})\n` })).stop).toContain("docs/packs/n.md:1:4");
  });
  test("ein Commit-Text darf es tragen: die Veröffentlichung schneidet Commit-Texte selbst", async () => {
    expect((await schritt(start, { "server/a.ts": "// y\n" }, `fix: etwas (${ZITAT})`)).stop).toBeNull();
  });
});

describe("Ohne Liste, und wenn die Prüfung selbst falsch liegt", () => {
  test("ein frischer Klon ohne Liste landet wie zuvor und sagt es einmal; auch ein Zitat stoppt ihn nicht", async () => {
    const leer = ordner();
    const eins = await schritt({ "server/a.ts": "// x\n" }, { "server/a.ts": `// ${ZITAT} ${WORT}\n` }, "arbeit", leer);
    expect(eins).toEqual({ stop: null, hinweis: KEINE_LISTE });
    expect(await schritt({ "a.md": "x\n" }, { "a.md": "y\n" }, "arbeit", leer)).toEqual({ stop: null, hinweis: null });
    expect(gesagt.filter((g) => g.startsWith("land_pruefung_keine_liste"))).toHaveLength(1);
  });

  test("eine kaputte Liste ist nicht „keine Liste“: das Land steht und nennt den Ausweg", async () => {
    const dir = ordner();
    writeFileSync(join(dir, "namen.json"), "{ kaputt");
    const r = await schritt({ "a.md": "x\n" }, { "a.md": "y\n" }, "arbeit", dir);
    expect(r.stop).toContain("docs/packs/running-fleet.md");
  });

  test("der Schalter lässt durch, sagt es dem, der landet, und ins Log; der Grund wird maskiert", async () => {
    const dir = liste();
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(Date.now() + 3_600_000).toISOString(), warum: `die Prüfung liest ${WORT} falsch` }));
    const r = await schritt({ "a.md": "x\n" }, { "a.md": `${WORT}\n` }, "arbeit", dir);
    expect(r.stop).toBeNull();
    expect(r.hinweis).toContain("land check is off until");
    expect(gesagt.some((g) => g.startsWith("land_pruefung_aus"))).toBe(true);
    expect(`${r.hinweis} ${gesagt.join(" ")}`.toLowerCase()).not.toContain(WORT.toLowerCase());
  });

  test("der Schalter ohne Grund, abgelaufen oder weiter als 24 Stunden voraus zählt nicht", async () => {
    const stell = (bis: number, warum = "die Prüfung irrt sich hier"): string => {
      const dir = liste();
      writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(bis).toISOString(), warum }));
      return dir;
    };
    for (const dir of [stell(Date.now() - 1000), stell(Date.now() + 25 * 3_600_000), stell(Date.now() + 1000, "kurz")])
      expect((await schritt({ "a.md": "x\n" }, { "a.md": `${WORT}\n` }, "arbeit", dir)).stop).toContain("a.md:1:1");
  });
});

describe("Was der unabhängige Blick fand", () => {
  const start = { "a.md": "x\n" };
  const liesKein = (s: string): void => { expect(s.toLowerCase()).not.toContain(WORT.toLowerCase()); };

  test("ein Repo, dessen Pfad das Wort trägt: keine Zeile im Log trägt es, weder rot noch unter dem Schalter", async () => {
    const dir = liste();
    const repo = join(ordner(), `${WORT}-repo`);
    mkdirSync(repo);
    sh(repo, "init", "-q", "-b", "main");
    const von = schreibe(repo, start, "basis");
    schreibe(repo, { "a.md": `${GANZ}\n` }, "arbeit");
    expect((await urteil(repo, dir, von)).stop).toContain("a.md:1:1");
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(Date.now() + 3_600_000).toISOString(), warum: "die Prüfung irrt sich hier" }));
    expect((await urteil(repo, dir, von)).hinweis).toContain("off until");
    expect(gesagt.length).toBeGreaterThanOrEqual(2);
    liesKein(gesagt.join(" "));
  });

  test("ein falsches Datum schläft nicht: 72 Stunden voraus zählt auch 49 Stunden später nicht, und ein falsches Jahr nie; die Abweisung sagt, warum", async () => {
    const dir = liste(), jetzt = Date.now();
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(jetzt + 72 * 3_600_000).toISOString(), warum: "der Check liegt falsch" }));
    const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
    schreibe(repo, { "a.md": `${WORT}\n` }, "arbeit");
    for (const spaeter of [0, 49 * 3_600_000, 71 * 3_600_000]) {
      const r = await urteil(repo, dir, von, "HEAD", jetzt + spaeter);
      expect(r.stop).toContain("a.md:1:1");
      expect(r.stop).toContain(`${SCHALTER} is not in force`);
      expect(r.stop).toContain("after the file was written");
    }
  });

  test("gezählt wird ab dem Schreiben: eine Datei von vor zwei Tagen mit einem Ende in einer Stunde ist falsch, eine frische gilt", async () => {
    const dir = liste(), bis = new Date(Date.now() + 3_600_000).toISOString();
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis, warum: "die Prüfung irrt sich hier" }));
    const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
    schreibe(repo, { "a.md": `${WORT}\n` }, "arbeit");
    expect((await urteil(repo, dir, von)).stop).toBeNull();
    const vor = new Date(Date.now() - 48 * 3_600_000);
    utimesSync(join(dir, SCHALTER), vor, vor);
    expect((await urteil(repo, dir, von)).stop).toContain("is not in force");
  });

  test("eine Zeit der Datei in der Zukunft macht sie falsch, und die Abweisung sagt, warum", async () => {
    const dir = liste(), jetzt = Date.now();
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(jetzt + 365 * 24 * 3_600_000).toISOString(), warum: "die Prüfung irrt sich hier" }));
    const spaeter = new Date(jetzt + 365 * 24 * 3_600_000 - 3_600_000);
    utimesSync(join(dir, SCHALTER), spaeter, spaeter);
    const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
    schreibe(repo, { "a.md": `${WORT}\n` }, "arbeit");
    const r = await urteil(repo, dir, von, "HEAD", jetzt);
    expect(r.stop).toContain("a.md:1:1");
    expect(r.stop).toContain("time lies in the future");
  });

  test("ein kaputter Schalter und einer ohne Grund sagen es; ein grünes Land hört es als Hinweis", async () => {
    const stell = (inhalt: string): string => { const d = liste(); writeFileSync(join(d, SCHALTER), inhalt); return d; };
    expect((await schritt(start, { "a.md": `${WORT}\n` }, "arbeit", stell("{ kaputt"))).stop).toContain("can't be read");
    expect((await schritt(start, { "a.md": `${WORT}\n` }, "arbeit", stell(`{"bis":"morgen","warum":"die Prüfung irrt sich"}`))).stop).toContain("no date");
    expect((await schritt(start, { "a.md": "y\n" }, "arbeit", stell("{ kaputt")))).toMatchObject({ stop: null, hinweis: expect.stringContaining("is not in force") });
  });

  test("`bis` trägt das Wort nicht hinaus: Text in Klammern parst, und die Antwort nennt nur die Zeit", async () => {
    const dir = liste();
    const d = new Date(Date.now() + 3_600_000);
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: `${d.toUTCString()} (${WORT})`, warum: "die Prüfung irrt sich hier" }));
    const r = await schritt(start, { "a.md": "y\n" }, "arbeit", dir);
    expect(r.hinweis).toContain("off until");
    liesKein(`${r.hinweis} ${gesagt.join(" ")}`);
  });

  describe("in einer Datei, die git binär nennt", () => {
    const binaer = (inhalt: string): Buffer => Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(inhalt)]);
    const mitBinaer = async (inhalt: string, dir = liste()): Promise<Urteil> => {
      const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "shot.png"), binaer(inhalt));
      sh(repo, "add", "-A"); sh(repo, "commit", "-q", "-m", "bild");
      return urteil(repo, dir, von);
    };
    const kurz = (): string => {
      const d = ordner();
      writeFileSync(join(d, "namen.json"), JSON.stringify({ ersetzen: [{ name: "qzx" }, { name: WORT }], entscheiden: [{ name: "vbk" }] }));
      return d;
    };
    test("ein Treffer zählt in einem Lauf ab 12 Zeichen, mitten im Wort und der kürzeste Eintrag eingeschlossen, wie ein eingebetteter Pfad", async () => {
      expect((await mitBinaer(`vor${WORT}nach\n`)).stop).toContain("shot.png:1:");
      expect((await mitBinaer(`vor ${GANZ} nach\n`)).stop).toContain("shot.png:");
      expect((await mitBinaer("/Users/qzx/repo\n", kurz())).stop).toContain("shot.png:1:");
    });
    test("in einem kürzeren Lauf zählt er nicht; im Text schon", async () => {
      expect((await mitBinaer(" qzx vbk \n", kurz())).stop).toBeNull();
      expect((await schritt(start, { "a.md": " qzx \n" }, "arbeit", kurz())).stop).toContain("a.md:1:2");
      expect((await schritt(start, { "a.md": " vbk \n" }, "arbeit", kurz())).stop).toContain("a.md:1:2");
    });
    test("ein NUL macht aus einer Textdatei keine binäre: die anderen Zeilen zählen wie Text", async () => {
      expect((await schritt(start, { "a.md": "kopf\0\n qzx \n" }, "arbeit", kurz())).stop).toContain("a.md:2:2");
    });
    test("Binäres, das git Text nennt, zählt wie Binäres: ein ASCII-Kopf über 8000 Bytes, dann Bytes mit einem kurzen Eintrag", async () => {
      const kopf = `${"text ".repeat(1700)}\n`;
      const inhalt = Buffer.concat([Buffer.from(kopf), Buffer.from([1, 0xff]), Buffer.from("qzx"), Buffer.from([2, 0xfe, 10])]);
      const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "daten.bin"), inhalt);
      sh(repo, "add", "-A"); sh(repo, "commit", "-q", "-m", "daten");
      expect(sh(repo, "diff", "--numstat", von, "HEAD")).not.toStartWith("-");
      expect((await urteil(repo, kurz(), von)).stop).toBeNull();
    });
    const eigen = (...namen: string[]): string => {
      const d = ordner();
      writeFileSync(join(d, "namen.json"), JSON.stringify({ ersetzen: namen.map((name) => ({ name })) }));
      return d;
    };
    test("ein Name mit Umlaut in einer Zeile mit Steuerzeichen zählt: der Lauf sind alle Zeichen, die keine Binärzeichen sind", async () => {
      expect((await schritt(start, { "a.md": "\x01 der Mürbelhain steht hier\n" }, "arbeit", eigen("Mürbelhain"))).stop).toContain("a.md:1:7");
    });
    test("ein Name aus zwei Teilen, die ein Tab trennt, zählt in einer solchen Zeile", async () => {
      expect((await schritt(start, { "a.md": "\x01Grauweiler\tHof steht da\n" }, "arbeit", eigen("Grauweiler Hof"))).stop).toContain("a.md:1:2");
    });
    test("eine Latin-1-Zeile mit einem Umlaut ist Text, kein Binäres", async () => {
      const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
      writeFileSync(join(repo, "alt.txt"), Buffer.concat([Buffer.from("caf"), Buffer.from([0xe9]), Buffer.from(" qzx\n")]));
      sh(repo, "add", "-A"); sh(repo, "commit", "-q", "-m", "latin1");
      expect((await urteil(repo, kurz(), von)).stop).toContain("alt.txt:1:6");
    });
    // FESTE BYTES, NICHT FRISCHER ZUFALL: ein Eintrag aus drei Buchstaben steht in frischem Zufall wirklich in einem zählenden Lauf, im Mittel
    // 5,5e-3 Mal je 5 MB (gemessen 8.11. auf 300 MB mit der Regel von land-pruefung.ts: jedes Buchstaben-Trigramm in einem Lauf ab 12 Zeichen),
    // also wurde dieser Test etwa jeder sechzigste Lauf rot, ohne dass die Prüfung irrte (Merge-Check 1108160514). Die echte Liste hat keinen
    // so kurzen Eintrag; ein gesäter Generator gibt jedem Lauf dasselbe Rauschen derselben Form, und das ist grün.
    const rauschen = (saat: number, bytes: number): Buffer => {
      let x = saat >>> 0 || 1;
      const out = new Uint8Array(bytes);
      for (let i = 0; i < bytes; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out[i] = x & 0xff; }
      return Buffer.from(out);
    };
    test("Rauschen von 5 MB mit den kurzen Einträgen ist grün", async () => {
      const d = kurz();
      for (let i = 0; i < 3; i++) {
        const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
        writeFileSync(join(repo, "shot.png"), rauschen(0x5eed + i, 77 * 65536));
        sh(repo, "add", "-A"); sh(repo, "commit", "-q", "-m", "bild");
        expect((await urteil(repo, d, von)).stop).toBeNull();
      }
    }, 60_000);
  });

  describe("eine Liste, die nichts schützt, ist kaputt und nicht grün", () => {
    for (const [name, inhalt] of Object.entries({
      "ein leeres Objekt": "{}", "ein leeres Feld": "[]", "ein Tippfehler im Abschnitt": `{"ersetzn":[{"name":"${WORT}"}]}`,
      "ein Abschnitt der falschen Form": `{"ersetzen":"${WORT}"}`, "Einträge als bloßer Text": `{"ersetzen":["${WORT}"]}`,
      "ein Eintrag ohne name": `{"ersetzen":[{"name":"${WORT}"},{"Name":"${GANZ}"}]}`, "ein leerer Abschnitt": `{"ersetzen":[]}`,
      "nur freie Einträge": `{"ersetzen":[{"name":"${WORT}","landFrei":"ein Grund"}]}`, "entfernen der falschen Form": `{"ersetzen":[{"name":"${WORT}"}],"veroeffentlichungEntscheide":{"umsetzen":{"entfernen":{}}}}`,
    })) test(name, async () => {
      const dir = ordner();
      writeFileSync(join(dir, "namen.json"), inhalt);
      expect(liesListe(dir).stand).toBe("kaputt");
      expect((await schritt(start, { "a.md": "y\n" }, "arbeit", dir)).stop).toContain("could not be read or protects no word");
    });
    test("ein toter Link ist kaputt, nur eine fehlende Datei ist ein frischer Klon", () => {
      const dir = ordner();
      expect(liesListe(dir).stand).toBe("keine");
      symlinkSync(join(dir, "gibt-es-nicht"), join(dir, "namen.json"));
      expect(liesListe(dir).stand).toBe("kaputt");
    });
    test("ein Ordner ohne Suchrecht ist kaputt", () => {
      const dir = liste();
      chmodSync(dir, 0o000);
      try { expect(liesListe(dir).stand).toBe("kaputt"); } finally { chmodSync(dir, 0o755); }
    });
  });

  test("ein Pfad mit Tab: auch die Inhaltszeile maskiert ein Wort aus zwei Teilen, das git in Anführungszeichen setzt", async () => {
    const dir = ordner();
    writeFileSync(join(dir, "namen.json"), JSON.stringify({ ersetzen: [{ name: "Blau Stern" }] }));
    const r = await schritt(start, { "o/Blau\tStern.txt": "Blau Stern\n" }, "arbeit", dir);
    expect(r.stop).toContain("o/[…].txt:1:1");
    expect(r.stop).not.toContain("Stern");
  });

  test("ein Trenner im Commit-Text überspringt nichts", async () => {
    expect((await schritt(start, { "a.md": "y\n" }, `ok \x1e ${WORT}`)).stop).toMatch(/commit [0-9a-f]{12} message, line 1:/);
  });

  test("ein Urteil, das eine Lane auf 600 Zeichen kürzt, nennt noch den Ausweg und beide Zahlen", () => {
    const orte = (art: "wort" | "zitat") => Array.from({ length: 10 }, (_, i) => ({ art, ort: `docs/ein/langer/pfad/der/immer/weiter/geht/und/geht/datei-${i}.md:1:1` }));
    const kurz = abweisung([...orte("wort"), ...orte("zitat")], `${SCHALTER} is not in force: \`bis\` has passed.`).slice(0, 600);
    expect(kurz).toContain("docs/packs/running-fleet.md");
    expect(kurz).toContain("10 word and 10 quotation places");
    expect(kurz).toContain("is not in force");
  });
});

// DIE ECHTE TÜR: ein Server, ein Branch auf dem Board, ein grüner Merge-Check, das Land. Der Mutant wird rot und main steht; derselbe Branch ohne das Wort landet.
describe("Welches Repo das ist", () => {
  const start = { "a.md": "x\n" };
  const fleet = "/fleet/.git";
  test("nur eine lesbare Wurzel mit einem anderen gemeinsamen Ordner heißt „nicht Fleet“; ein Fehler von git ist unklar", async () => {
    const l = (wurzel: () => Promise<string | null>, gemeinsam: () => Promise<string | null>) => ({ wurzel, gemeinsam });
    expect(await istFleet("/r", l(async () => "/r", async () => fleet), fleet)).toBe(true);
    expect(await istFleet("/r", l(async () => "/r", async () => "/anders/.git"), fleet)).toBe(false);
    expect(await istFleet("/r", l(async () => { throw new Error("git killed"); }, async () => fleet), fleet)).toBe("unklar");
    expect(await istFleet("/r", l(async () => null, async () => fleet), fleet)).toBe("unklar");
    expect(await istFleet("/r", l(async () => "/r", async () => null), fleet)).toBe("unklar");
    expect(await istFleet("/r", l(async () => "/r", async () => { throw new Error("spawn"); }), fleet)).toBe("unklar");
  });
  test("unklar hält das Land an, auch ohne Wort, und nennt den Ausweg; der Schalter lässt es durch; nicht Fleet geht wie zuvor", async () => {
    const repo = repoMit(start), von = sh(repo, "rev-parse", "HEAD");
    schreibe(repo, { "a.md": "y\n" }, "arbeit");
    const dir = liste();
    const rot = await urteil(repo, dir, von, "HEAD", Date.now(), async () => "unklar");
    expect(rot.stop).toBe(REPO_UNKLAR);
    expect(rot.stop).toContain("docs/packs/running-fleet.md");
    expect(await urteil(repo, dir, von, "HEAD", Date.now(), async () => false)).toEqual({ stop: null, hinweis: null });
    writeFileSync(join(dir, SCHALTER), JSON.stringify({ bis: new Date(Date.now() + 3_600_000).toISOString(), warum: "git liest das Repo nicht" }));
    expect((await urteil(repo, dir, von, "HEAD", Date.now(), async () => "unklar")).stop).toBeNull();
  });
});

describe("Am Weg des Lands", () => {
  const { fixture, life, serve, cleanup } = branchTestkit();
  afterAll(cleanup);
  function geprueft(): { f: Fixture; extra: Record<string, string> } {
    const f = fixture();
    mkdirSync(join(f.repo, "ci"));
    writeFileSync(join(f.repo, "ci/merge-check.ts"), "// Attrappe: das Urteil schreibt der Test\n");
    sh(f.repo, "add", "ci/merge-check.ts");
    sh(f.repo, "commit", "-q", "-m", "merge-check");
    return { f, extra: { FLEET_BINDUNG_DIR: liste(), FLEET_LAND_PRUEFUNG_REPO: f.repo } };
  }
  function gruen(f: Fixture, branch: string): void {
    const tip = sh(f.repo, "rev-parse", branch), main = sh(f.repo, "rev-parse", "main");
    let cur = main;
    const commits = sh(f.repo, "rev-list", "--reverse", "--no-merges", tip, "^main").split("\n").filter(Boolean);
    for (const c of commits)
      cur = sh(f.repo, "commit-tree", sh(f.repo, "merge-tree", "--write-tree", "--merge-base", `${c}^`, cur, c).split("\n")[0]!, "-p", cur, "-m", "kandidat");
    appendFileSync(join(sh(f.repo, "rev-parse", "--path-format=absolute", "--git-common-dir"), "merge-checks.jsonl"),
      `${JSON.stringify({ at: Date.now(), branch, base: "main", tip, main, candidate: cur, tree: sh(f.repo, "rev-parse", `${cur}^{tree}`), commits, verdict: "green", mergeable: true, why: "main grün" })}\n`);
  }
  const land = (f: Fixture, branch: string, extra: Record<string, string>): Promise<Answer[]> =>
    life(f, [post("/api/branches/land", { repo: f.repo, branch, subject: "feat: etwas" })], extra);

  test("Mutant rot am Land, main steht; ohne das Wort landet derselbe Branch", async () => {
    const { f, extra } = geprueft();
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Mutant" })], extra);
    const path = String(made?.body.path), branch = String(made?.body.branch);
    writeFileSync(join(path, "n.md"), `eins\nmit ${WORT}\n`);
    sh(path, "add", "n.md");
    sh(path, "commit", "-q", "-m", "feat: arbeit");
    gruen(f, branch);
    const vorher = sh(f.repo, "rev-parse", "main");
    const [rot] = await land(f, branch, extra);
    expect(rot?.status).toBe(409);
    expect(String(rot?.body.error)).toContain("n.md:2:5");
    expect(JSON.stringify(rot).toLowerCase()).not.toContain(WORT.toLowerCase());
    expect(sh(f.repo, "rev-parse", "main")).toBe(vorher);
    writeFileSync(join(path, "n.md"), "eins\nmit Anderem\n");
    sh(path, "add", "n.md");
    sh(path, "commit", "-q", "-m", "fix: das Wort geht");
    // der neue Stand wäre an sich grün, das erste Commit trägt das Wort ja noch: es zählt, was auf main käme, und das ist der Baum
    gruen(f, branch);
    const [gruenesLand] = await land(f, branch, extra);
    expect(gruenesLand?.status).toBe(200);
    expect(sh(f.repo, "rev-parse", "main")).not.toBe(vorher);
    expect(sh(f.repo, "show", "main:n.md")).toContain("mit Anderem");
  }, 120_000);

  test("die Check-Tür sagt es, bevor der Merge-Check Minuten kostet, und ein altes Wort auf main lässt sie durch", async () => {
    const { f, extra } = geprueft();
    writeFileSync(join(f.repo, "alt.md"), `${WORT}\n`);
    sh(f.repo, "add", "alt.md");
    sh(f.repo, "commit", "-q", "-m", "alt");
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Vorab" })], extra);
    const path = String(made?.body.path), branch = String(made?.body.branch);
    writeFileSync(join(path, "b.md"), "nur dies\n");
    sh(path, "add", "b.md");
    sh(path, "commit", "-q", "-m", "feat: arbeit");
    const [frei] = await life(f, [post("/api/branches/check", { repo: f.repo, branch })], extra);
    expect(frei?.status).not.toBe(409);
    writeFileSync(join(path, "b.md"), `nur dies ${WORT}\n`);
    sh(path, "add", "b.md");
    sh(path, "commit", "-q", "-m", "feat: mehr");
    const [rot] = await life(f, [post("/api/branches/check", { repo: f.repo, branch })], extra);
    expect(rot?.status).toBe(409);
    expect(String(rot?.body.error)).toContain("b.md:1:10");
    expect(JSON.stringify(rot).toLowerCase()).not.toContain(WORT.toLowerCase());
  }, 120_000);

  // Der Weg einer Lane: dieselbe Prüfung an der Tür, bevor ein Gate läuft, und in der letzten Runde des Jobs, die auch den Commit-Text sieht.
  const laneMit = async (f: Fixture, extra: Record<string, string>): Promise<{ slot: number; cwd: string; branch: string }> => {
    const [lane] = await life(f, [post("/api/lanes", { repo: f.repo })], extra);
    expect(lane?.status).toBe(200);
    return { slot: Number(lane?.body.slot), cwd: String(lane?.body.cwd), branch: String(lane?.body.branch) };
  };
  test("eine Lane mit dem Wort wird an der Merge-Tür abgewiesen, und kein Gate läuft", async () => {
    const { f, extra } = geprueft();
    const lane = await laneMit(f, extra);
    writeFileSync(join(lane.cwd, "n.md"), `mit ${WORT}\n`);
    sh(lane.cwd, "add", "n.md");
    sh(lane.cwd, "commit", "-q", "-m", "feat: arbeit");
    const vorher = sh(f.repo, "rev-parse", "main");
    const [rot] = await life(f, [post(`/api/slots/${lane.slot}/merge`, {})], extra);
    expect(rot?.body.status).toBe("blocked");
    expect(String(rot?.body.detail)).toContain("n.md:1:5");
    expect(JSON.stringify(rot).toLowerCase()).not.toContain(WORT.toLowerCase());
    expect(sh(f.repo, "rev-parse", "main")).toBe(vorher);
  }, 120_000);

  test("ein Commit-Text mit dem Wort kommt durch die Tür, die nur Dateien liest, und steht in der letzten Runde des Jobs; das Urteil trägt das Wort nicht, und die Lane bleibt", async () => {
    const { f, extra } = geprueft();
    const srv = await serve(f, extra);
    const made = await srv.call("/api/lanes", { method: "POST", body: { repo: f.repo }, owner: true });
    expect(made.status).toBe(200);
    const slot = Number(made.body.slot), cwd = String(made.body.cwd);
    writeFileSync(join(cwd, "n.md"), "harmlos\n");
    sh(cwd, "add", "n.md");
    sh(cwd, "commit", "-q", "-m", `feat: arbeit für ${WORT}`);
    const vorher = sh(f.repo, "rev-parse", "main");
    const start = await srv.call(`/api/slots/${slot}/merge`, { method: "POST", body: {}, owner: true });
    expect(start.body.running).toBe(true);
    let last: Record<string, unknown> | undefined;
    for (let i = 0; i < 240 && !last; i++) {
      const v = await srv.call(`/api/slots/${slot}/merge`, { owner: true });
      if (v.body.running !== true && v.body.last) last = v.body.last as Record<string, unknown>;
      else await Bun.sleep(500);
    }
    expect(last?.landed).toBe(false);
    expect(String(last?.detail)).toMatch(/commit [0-9a-f]{12} message, line \d+:/);
    expect(JSON.stringify(last).toLowerCase()).not.toContain(WORT.toLowerCase());
    expect(sh(f.repo, "rev-parse", "main")).toBe(vorher);
    await srv.stop();
  }, 180_000);

  const warteAufUrteil = async (srv: Awaited<ReturnType<typeof serve>>, slot: number): Promise<Answer> => {
    let v = await srv.call(`/api/slots/${slot}/merge`, { owner: true });
    for (let i = 0; i < 240 && (v.status === 200 && (v.body.running === true || !v.body.last)); i++) {
      await Bun.sleep(500);
      v = await srv.call(`/api/slots/${slot}/merge`, { owner: true });
    }
    return v;
  };

  test("{squash:false}: ein Commit der Lane nach der Prüfung geht nirgends hin, das Urteil heißt lane-moved, und das Wort steht nicht auf main", async () => {
    const { f, extra } = geprueft();
    const latch = join(ordner(), "latch");
    const srv = await serve(f, { ...extra, FLEET_TEST_LAND_FF_LATCH: latch });
    const made = await srv.call("/api/lanes", { method: "POST", body: { repo: f.repo }, owner: true });
    const slot = Number(made.body.slot), cwd = String(made.body.cwd);
    writeFileSync(join(cwd, "ok.md"), "harmlos\n");
    sh(cwd, "add", "ok.md");
    sh(cwd, "commit", "-q", "-m", "feat: arbeit");
    const vorher = sh(f.repo, "rev-parse", "main");
    writeFileSync(latch, "");
    const start = await srv.call(`/api/slots/${slot}/merge`, { method: "POST", body: { squash: false }, owner: true });
    expect(start.body.running).toBe(true);
    for (let i = 0; i < 400 && !existsSync(`${latch}.reached`); i++) await Bun.sleep(50);
    expect(existsSync(`${latch}.reached`)).toBe(true);
    writeFileSync(join(cwd, "spaet.md"), `${WORT}\n`);
    sh(cwd, "add", "spaet.md");
    sh(cwd, "commit", "-q", "-m", "chore: spaet");
    writeFileSync(`${latch}.release`, "");
    const v = await warteAufUrteil(srv, slot);
    expect((v.body.last as { errorReason?: string } | undefined)?.errorReason).toBe("lane-moved");
    expect(sh(f.repo, "rev-parse", "main")).toBe(vorher);
    await srv.stop();
  }, 180_000);

  test("unter dem Schalter sagen es die Türen, die sonst schweigen: die Merge-Tür einer Lane und die Check-Tür", async () => {
    const { f, extra } = geprueft();
    writeFileSync(join(extra.FLEET_BINDUNG_DIR!, SCHALTER), JSON.stringify({ bis: new Date(Date.now() + 3_600_000).toISOString(), warum: "die Prüfung irrt sich hier" }));
    const srv = await serve(f, extra);
    const made = await srv.call("/api/lanes", { method: "POST", body: { repo: f.repo }, owner: true });
    const slot = Number(made.body.slot), cwd = String(made.body.cwd);
    writeFileSync(join(cwd, "n.md"), `${WORT}\n`);
    sh(cwd, "add", "n.md");
    sh(cwd, "commit", "-q", "-m", "feat: arbeit");
    const tuer = await srv.call(`/api/slots/${slot}/merge`, { method: "POST", body: {}, owner: true });
    expect(String(tuer.body.landPruefung)).toContain("land check is off until");
    expect(JSON.stringify(tuer.body).toLowerCase()).not.toContain(WORT.toLowerCase());
    await warteAufUrteil(srv, slot);
    const branchMade = await srv.call("/api/branches", { method: "POST", body: { repo: f.repo, name: "Schalter" }, owner: true });
    const path = String(branchMade.body.path);
    writeFileSync(join(path, "b.md"), `${WORT}\n`);
    sh(path, "add", "b.md");
    sh(path, "commit", "-q", "-m", "feat: arbeit");
    const check = await srv.call("/api/branches/check", { method: "POST", body: { repo: f.repo, branch: String(branchMade.body.branch) }, owner: true });
    expect(String(check.body.landPruefung)).toContain("land check is off until");
    await srv.stop();
  }, 180_000);

  test("ein Klon ohne Liste landet das Wort wie zuvor, und die Antwort sagt, dass diese Maschine keine Liste hat", async () => {
    const { f, extra } = geprueft();
    const ohne = { ...extra, FLEET_BINDUNG_DIR: ordner() };
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Klon" })], ohne);
    const path = String(made?.body.path), branch = String(made?.body.branch);
    writeFileSync(join(path, "n.md"), `${WORT}\n`);
    sh(path, "add", "n.md");
    sh(path, "commit", "-q", "-m", "feat: arbeit");
    gruen(f, branch);
    const [da] = await land(f, branch, ohne);
    expect(da?.status).toBe(200);
    expect(da?.body.landPruefung).toBe(KEINE_LISTE);
  }, 120_000);

  test("ein Repo, das nicht Fleets ist, kennt die Prüfung nicht", async () => {
    const { f, extra } = geprueft();
    const { FLEET_LAND_PRUEFUNG_REPO: _, ...nurListe } = extra;
    const [made] = await life(f, [post("/api/branches", { repo: f.repo, name: "Fremd" })], nurListe);
    const path = String(made?.body.path), branch = String(made?.body.branch);
    writeFileSync(join(path, "n.md"), `${WORT}\n`);
    sh(path, "add", "n.md");
    sh(path, "commit", "-q", "-m", "feat: eigenes Projekt");
    gruen(f, branch);
    const [da] = await land(f, branch, nurListe);
    expect(da?.status).toBe(200);
  }, 120_000);
});
