// Die Reparatur-Tür belegt, statt zu glauben (Karte cb1edfe3, 27.10.): Aus den `fails` der roten
// Audit-Zeile und den Dateien, die diese Prüfungen WÖRTLICH nennen, entscheidet sich, ob ein Branch ein
// rotes main behebt. Hier steht der Entscheid allein — ohne git, ohne Server: `namesIn` ist eine Karte,
// `diff` eine Liste.
import { describe, expect, test } from "bun:test";
import { PROBE_PREFIX, REPAIR_FILES_MAX, REPAIR_NEEDLE_MIN, measuredShaOf, repairNeedleOf, repairNeedleOhneLauf, repairProofOf } from "./repair-proof";
import { blobText, namesInTree } from "./merge-check";
import { EVIDENCE_MAX, evidenceLine, evidenceOf, withoutEvidence } from "../e2e/repair-evidence";
import { retainRunOutput } from "../server/proc";
import { tailOf } from "../helper-daemon/daemon";

const MAIN = "m".repeat(40);
const CLAIM = "the words in the structure's rectangles have Info's size — the drawing is not scaled";
const NAME = `arbeitsorte DOM 1200x900 lane: ${CLAIM}`;
const OTHER = "settings DOM 390x844: the section's values are Context · Delivery · Belongs to";
const red = (fails: unknown, extra: Record<string, unknown> = {}) =>
  ({ at: 1793110000000, result: "red", mainSha: MAIN, fails, ...extra });
const names = (m: Record<string, readonly string[]>) => (needle: string) => m[needle] ?? [];

describe("repairNeedleOf: wonach im Quelltext gesucht wird", () => {
  test("der Satz der Prüfung, nicht ihre Familie", () => {
    expect(repairNeedleOf(NAME)).toBe(CLAIM);
  });
  test("ein Name ohne Satz bleibt er selbst", () => {
    expect(repairNeedleOf("arbeitsorte DOM 1200x900 lane")).toBe("arbeitsorte DOM 1200x900 lane");
  });
  test("ein zu kurzer Satz fällt auf den ganzen Namen zurück", () => {
    expect(repairNeedleOf("x: kurz")).toBe("x: kurz");
  });
});

describe("repairProofOf: behebt dieser Branch das rote main?", () => {
  const audit = names({ [CLAIM]: ["e2e/slots.ts"] });

  test("die Prüfung nennt eine Datei, und der Diff ändert sie: belegt", () => {
    const p = repairProofOf({ row: red([NAME]), diff: ["e2e/slots.ts", "e2e/zoom.ts"], namesIn: audit });
    expect(p.ok).toBe(true);
    expect(p.red).toBe(1);
    expect(p.files).toEqual(["e2e/slots.ts"]);
    expect(p.why).toContain("behebt den roten Audit mmmmmmmm");
    expect(p.why).toContain("e2e/slots.ts");
  });

  test("ein normaler Branch, der woanders ändert, behebt nichts — und der Grund nennt die Datei, die es bräuchte", () => {
    const p = repairProofOf({ row: red([NAME]), diff: ["README.md"], namesIn: audit });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("nicht als Reparatur belegt");
    expect(p.why).toContain("berührt keine dieser Dateien (e2e/slots.ts)");
  });

  test("ein Branch, der sich als Reparatur ausgibt und andere Dateien ändert, bekommt kein repair", () => {
    const p = repairProofOf({ row: red([NAME]), diff: ["docs/messungen/notiz.md"], namesIn: audit });
    expect(p.ok).toBe(false);
  });

  test("mehrere rote Prüfungen: eine ohne Beleg hält die ganze Reparatur auf", () => {
    const p = repairProofOf({ row: red([NAME, OTHER]), diff: ["e2e/slots.ts"], namesIn: names({ [CLAIM]: ["e2e/slots.ts"], [OTHER.slice(OTHER.indexOf(": ") + 2)]: ["e2e/slots.ts"] }) });
    // beide Sätze stehen in derselben Datei: belegt
    expect(p.ok).toBe(true);
    const p2 = repairProofOf({ row: red([NAME, OTHER]), diff: ["e2e/slots.ts"], namesIn: names({ [CLAIM]: ["e2e/slots.ts"] }) });
    expect(p2.ok).toBe(false);
    expect(p2.why).toContain("kein Quelltext nennt diese Prüfung");
    expect(p2.why).toContain("1 von 2 roten Prüfungen ohne Beleg");
  });

  test("main ist nicht rot: nichts zu reparieren", () => {
    const p = repairProofOf({ row: null, diff: ["e2e/slots.ts"], namesIn: audit });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("nicht bekannt rot");
  });

  test("eine rote Zeile ohne benannte Prüfungen belegt nichts", () => {
    for (const fails of [undefined, [], [""], [7, null]])
      expect(repairProofOf({ row: red(fails), diff: ["e2e/slots.ts"], namesIn: audit }).ok).toBe(false);
  });

  test("ein Name, den keine Datei nennt, ist keine Zuordnung", () => {
    const p = repairProofOf({ row: red([NAME]), diff: ["e2e/slots.ts"], namesIn: names({}) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
  });

  test("ein Name, den zu viele Dateien nennen, bindet die Prüfung an keine", () => {
    const many = Array.from({ length: REPAIR_FILES_MAX + 1 }, (_, i) => `e2e/f${i}.ts`);
    const p = repairProofOf({ row: red([NAME]), diff: many, namesIn: names({ [CLAIM]: many }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("keine Zuordnung");
  });

  test("ein Name, der zu kurz für eine Suche ist, belegt nichts", () => {
    const p = repairProofOf({ row: red(["x: kurz"]), diff: ["e2e/slots.ts"], namesIn: names({ "x: kurz": ["e2e/slots.ts"] }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("zu kurz");
  });

  test("doppelte Namen zählen einmal, und die Dateien stehen einmal", () => {
    const p = repairProofOf({ row: red([NAME, NAME]), diff: ["e2e/slots.ts"], namesIn: names({ [CLAIM]: ["e2e/slots.ts", "e2e/slots.ts"] }) });
    expect(p.ok).toBe(true);
    expect(p.red).toBe(1);
    expect(p.files).toEqual(["e2e/slots.ts"]);
  });
});

// Auftrag 11 und 13. Die sieben Namen des Audits at=1793670592359, aus Stücken gebaut: die Tür sucht in *.ts, und
// stünde ein Satz wörtlich in dieser Datei, belegte sie sich selbst, weil sie im Diff liegt.
const satz = (...stuecke: string[]): string => stuecke.join(" ");
const ST_MUTANT = satz("the start window stays open", "after a start");
const ST_SATZ = satz("after a successful start", "from the start window the window cl");
const CHROMIUM = satz("Chromium starts and loads", "the client bundle for every mutant of this slice");
const ZIEL = satz("on the phone every target", "below the Arbeitsorte is at least 40 px high (a link 32)");
const BLOCK = satz("the block stays inside Info,", "the values on one line, nothing runs over sideways, the Context switch is not cut");
const AGENT = satz("a saved agent unchanged", "reads its preview with agent=<id>");
const NADELN = satz("every mutant's needle", "still stands in its source file");
const ALS_MUTANT = (n: string): string => `name: "${n}"`;
const ALS_ZAEHLUNG = (n: string): string => `${n} (\${`;
const SIEBEN = [
  `k15 start DOM mutant: ${ST_MUTANT} turns red: ${ST_SATZ}`,
  `dom mutants 2/4 — PROBE: ${CHROMIUM}`,
  `arbeitsorte DOM 390x844 info main: ${ZIEL}`,
  `uebergabe DOM 390x844: ${BLOCK}`,
  `k15 start DOM 1200x900: ${AGENT}`,
  `dom mutants — PROBE: ${NADELN} (271 needles, no browser)`,
  `dom mutants 3/4 — PROBE: ${CHROMIUM}`,
];
// wo sie im Baum des Kandidaten stehen
const BAUM: Record<string, readonly string[]> = {
  [ALS_MUTANT(ST_MUTANT)]: ["e2e/k15-start-dom.ts"], [CHROMIUM]: ["e2e/dom.ts"], [ZIEL]: ["e2e/slots.ts"], [BLOCK]: ["e2e/uebergabe.ts"],
  [AGENT]: ["e2e/k15-start-dom.ts"], [ALS_ZAEHLUNG(NADELN)]: ["e2e/dom.ts"],
};
const ALLE_DATEIEN = ["e2e/dom.ts", "e2e/k15-start-dom.ts", "e2e/slots.ts", "e2e/uebergabe.ts"];
// die Nadel-Probe unter den sieben belegt sich nur durch ihre Nadel: der rote Lauf nannte sie, der Kandidat trägt sie wieder
const SIEBEN_NADEL = { file: "src/sieben.ts", needle: "<div id=\"sieben\">" };
const siebenGegen = (diff: readonly string[]) => repairProofOf({ row: red(SIEBEN, { out: `7 FAILURES\n${evidenceLine(SIEBEN[5]!, [SIEBEN_NADEL])}` }), diff, namesIn: names(BAUM),
  textIn: (f) => (f === SIEBEN_NADEL.file ? `<body>${SIEBEN_NADEL.needle}</body>` : null), textMeasured: (f) => (f === SIEBEN_NADEL.file ? "<body></body>" : null) });

describe("was der Testlauf baut, steht in keinem Baum, und die Tür bleibt trotzdem streng", () => {
  test("die sieben roten Namen gegen den Kandidaten: belegt, in den vier Dateien, die der Diff ändert", () => {
    const p = siebenGegen([...ALLE_DATEIEN, "public/index.html", "src/sieben.ts"]);
    expect(p.why).toContain("behebt den roten Audit");
    expect(p.ok).toBe(true);
    expect(p.red).toBe(7);
    expect(p.files).toEqual([...ALLE_DATEIEN, "src/sieben.ts"]);
  });

  test("ein Branch, der keine der nennenden Dateien berührt: verweigert", () => {
    const p = siebenGegen(["README.md", "public/index.html"]);
    expect(p.ok).toBe(false);
    expect(p.why).toContain("7 von 7 roten Prüfungen ohne Beleg");
  });

  test("ein Branch, der einige berührt, aber nicht alle: verweigert, und die Antwort nennt jede offene", () => {
    const p = siebenGegen(["e2e/slots.ts", "e2e/uebergabe.ts", "e2e/k15-start-dom.ts"]);
    expect(p.ok).toBe(false);
    expect(p.why).toContain("3 von 7 roten Prüfungen ohne Beleg");
    expect(p.why).toContain(CHROMIUM);
    expect(p.why).toContain(NADELN);
    expect(p.why).toContain("e2e/dom.ts");
    expect(p.why).not.toContain(ZIEL);
    expect(p.checks.filter((c) => !c.touched).map((c) => c.needle)).toEqual([CHROMIUM, ALS_ZAEHLUNG(NADELN), CHROMIUM]);
  });

  test("bleibt ohne das Gebaute zu wenig übrig: verweigert, und nach so wenig wird nie gesucht", () => {
    for (const [name, rest] of [
      ["k15 start DOM mutant: mac turns red: after a successful start from the start window", "mac"],
      ['arbeitsorte DOM MUTATION — Fremd: "a claim long enough to search for…" turns red', "Fremd"],
      ["dom — PROBE: every file (271 needles, no browser)", "every file"],
    ] as const) {
      const gesucht: string[] = [];
      const ueberall = (needle: string) => { gesucht.push(needle); return [rest, ALS_MUTANT(rest), ALS_ZAEHLUNG(rest)].includes(needle) ? ["e2e/dom.ts"] : []; };
      const p = repairProofOf({ row: red([name]), diff: ["e2e/dom.ts"], namesIn: ueberall });
      expect(rest.length).toBeLessThan(REPAIR_NEEDLE_MIN);
      expect(p.ok).toBe(false);
      expect(p.why).toContain("zu kurz");
      expect(gesucht.filter((n) => n !== repairNeedleOf(name))).toEqual([]);
    }
  });

  test("bleibt genug übrig, nennen es aber zu viele Dateien: keine Zuordnung, auch wenn die meisten außerhalb von e2e/ liegen", () => {
    const many = [...Array.from({ length: REPAIR_FILES_MAX }, (_, i) => `src/f${i}.ts`), "e2e/f.ts"];
    const p = repairProofOf({ row: red([`dom mutants — PROBE: ${NADELN} (271 needles, no browser)`]), diff: many, namesIn: names({ [ALS_ZAEHLUNG(NADELN)]: many }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("keine Zuordnung");
  });

  test("der Schnitt zählt nur Dateien unter e2e/: eine echte Zählung auf einer Produktdatei ist verweigert", () => {
    const name = "net: the server answered in time (3 of 5)";
    const wie = "the server answered in time";
    const p = repairProofOf({ row: red([name]), diff: ["src/util.ts"], namesIn: names({ [ALS_ZAEHLUNG(wie)]: ["src/util.ts"] }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
    // eine nennende Datei unter e2e/ belegt nur, wenn der Diff genau sie berührt: die Produktdatei daneben zählt nicht
    const beide = repairProofOf({ row: red([name]), diff: ["src/util.ts"], namesIn: names({ [ALS_ZAEHLUNG(wie)]: ["src/util.ts", "e2e/net.ts"] }) });
    expect(beide.ok).toBe(false);
    expect(beide.why).toContain("berührt keine dieser Dateien (e2e/net.ts)");
    expect(repairProofOf({ row: red([name]), diff: ["e2e/net.ts"], namesIn: names({ [ALS_ZAEHLUNG(wie)]: ["src/util.ts", "e2e/net.ts"] }) }).ok).toBe(true);
  });

  test("eine Klammer, die keine Zählung ist: der Satz steht ohne Template da, also verweigert, auch unter e2e/", () => {
    const wie = "the board shows the card";
    const p = repairProofOf({ row: red([`ui: ${wie} (2 cards at 390x844, one cut)`]), diff: ["e2e/board.ts"], namesIn: names({ [wie]: ["e2e/board.ts"] }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
    expect(repairNeedleOhneLauf(`x: ${NADELN} (no count here)`)).toBeNull();
    expect(repairNeedleOhneLauf(`x: ${NADELN} (a link 32)`)).toBeNull();
  });

  test("das Wort mutant: in einem gewöhnlichen Namen: der Satz steht in keiner Mutanten-Liste, also verweigert, auch unter e2e/", () => {
    const wie = "a plain sentence in a test file";
    const p = repairProofOf({ row: red([`dom mutant: ${wie} turns red: a real long sentence nobody wrote down`]), diff: ["e2e/x.ts"], namesIn: names({ [wie]: ["e2e/x.ts"] }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
    // dasselbe für die Phrase eines echten Mutanten, die nur in Produktcode steht
    const code = repairProofOf({ row: red([`k15 start DOM mutant: ${ST_MUTANT} turns red: ${ST_SATZ}`]), diff: ["src/x.ts"], namesIn: names({ [ST_MUTANT]: ["src/x.ts"] }) });
    expect(code.ok).toBe(false);
    // und ein Eintrag der Mutanten-Liste außerhalb von e2e/ belegt keinen Mutanten
    const liste = repairProofOf({ row: red([`k15 start DOM mutant: ${ST_MUTANT} turns red: ${ST_SATZ}`]), diff: ["src/x.ts"], namesIn: names({ [ALS_MUTANT(ST_MUTANT)]: ["src/x.ts"] }) });
    expect(liste.ok).toBe(false);
  });

  test("ein Satz, der nur noch in main steht, ist kein Beleg: der Beweis kennt nur den Baum des Kandidaten", () => {
    const p = repairProofOf({ row: red([`k15 start DOM 1200x900: ${AGENT}`]), diff: ["e2e/k15-start-dom.ts"], namesIn: names({}) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
  });

  test("was wörtlich steht, bleibt der Beleg, auch außerhalb von e2e/: der Schnitt kommt nur, wenn der ganze Satz nirgends steht", () => {
    const wie = "the sentence stands as it is written";
    const ganz = `${wie} (2 of 3)`;
    const p = repairProofOf({ row: red([`ui: ${ganz}`]), diff: ["src/a.ts"],
      namesIn: names({ [ganz]: ["src/a.ts"], [ALS_ZAEHLUNG(wie)]: ["e2e/andere.ts"] }) });
    expect(p.ok).toBe(true);
    expect(p.checks[0]!.needle).toBe(ganz);
    expect(p.files).toEqual(["src/a.ts"]);
  });

  test("unter e2e/ heißt: der Pfad beginnt dort, nicht: er enthält es irgendwo", () => {
    const p = repairProofOf({ row: red([`dom mutants — PROBE: ${NADELN} (271 needles, no browser)`]), diff: ["src/e2e/a.ts"], namesIn: names({ [ALS_ZAEHLUNG(NADELN)]: ["src/e2e/a.ts"] }) });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("kein Quelltext nennt diese Prüfung");
  });

  test("repairNeedleOhneLauf kennt die Mutanten-Zeilen der Familie und die Zählung, sonst nichts", () => {
    const mutant = { rest: ST_MUTANT, suche: ALS_MUTANT(ST_MUTANT) };
    expect(repairNeedleOhneLauf(`k15 start DOM mutant: ${ST_MUTANT} turns red: ${ST_SATZ}`)).toEqual(mutant);
    expect(repairNeedleOhneLauf(`arbeitsorte DOM MUTATION — ${ST_MUTANT}: "a…" · "b…" turns red`)).toEqual(mutant);
    expect(repairNeedleOhneLauf(`strip DOM MUTATION — ${ST_MUTANT}: "a…" and "b…" turn red`)).toEqual(mutant);
    expect(repairNeedleOhneLauf(`dom mutants — PROBE: ${NADELN} (271 needles, no browser)`)).toEqual({ rest: NADELN, suche: ALS_ZAEHLUNG(NADELN) });
    expect(repairNeedleOhneLauf(NAME)).toBeNull();
  });
});

// DER FALL VOM 22.11. (Strang „Ehrlicher Reparatur-Beleg“): main 061536fd war rot an zwei k15-Cursor-Prüfungen und an der
// Nadel-Probe, deren Nadel `if (f && document.activeElement !== f) {` in src/k15-repo.ts fehlte; d06c4a961 brachte sie auf
// der Produktseite zurück. Die Fixture hat die Form dieser Zeile, nicht ihren Inhalt: Namen aus Stücken, die Nadel aus dem Baum.
const PROBE = `${PROBE_PREFIX} (360 needles, no browser)`;
const CURSOR_1200 = `k15 start DOM 1200x900: ${satz("the cursor stays in the picker's path field:", "after a refusal and through a redraw")}`;
const CURSOR_390 = `k15 start DOM 390x844: ${satz("on the phone the cursor stays in the path field", "once the person has put it there")}`;
const DREI = [CURSOR_1200, CURSOR_390, PROBE];
const NADEL = { file: "src/k15-repo.ts", needle: "if (f && document.activeElement !== f) {" };
// die beiden Mutanten, deren Nadel fehlte, teilen sich Datei und Nadel: der Lauf nennt das Paar einmal
const GONE = [{ ...NADEL, name: "a refusal leaves the cursor where the press put it" }, { ...NADEL, name: "… on the phone" }];
const GEMESSEN = "    if (f && document.activeElement !== f && (vorher === f || vorher === null || vorher === document.body)) {\n";
const REPARIERT = "    if (!amFeld) return;\n    if (f && document.activeElement !== f) {\n";
const SATZ_BAUM = names({ [ALS_ZAEHLUNG(NADELN)]: ["e2e/dom.ts"], [repairNeedleOf(CURSOR_1200)]: ["e2e/k15-start-dom.ts"], [repairNeedleOf(CURSOR_390)]: ["e2e/k15-start-dom.ts"] });
const KANDIDAT = ["src/k15-repo.ts", "e2e/k15-start-dom.ts"];
const SHA_GEMESSEN = "6".repeat(40);

// EIN ECHTES AUDIT MIT VIER SHARDS, in seinen drei Fenstern: der Lauf des roten Shards (fleet-e2e.ts druckt Ergebnisse,
// „N FAILURES“, die Belegzeile; e2e-isolated.sh danach eine Zeile), sein 40-Zeilen-Tail beim Helfer
// (helper-daemon/daemon.ts#tailOf), die Abschnitte der Shards, rote zuerst (server.ts#shardedAuditRowOf), und die
// 4 KB der Zeile (server/proc.ts#retainRunOutput mit HELPER_TAIL_CAP).
const pass = (i: number): string => `PASS  trail: a check of this shard, number ${i}, with a detail as long as the real ones  (rows=3665 x=${"y".repeat(120)})`;
function shardLog(red: boolean, k: number, evidence: string): string {
  const lines = Array.from({ length: 300 }, (_, i) => pass(k * 1000 + i));
  if (!red) return [...lines, "PASS  ERROR words and FAIL words stand in green lines too  (code=ERROR)", "", "ALL PASS"].join("\n");
  return [`FAIL  ${CURSOR_1200}  (focus=BUTTON)`, `FAIL  ${CURSOR_390}  (focus=BUTTON)`,
    `FAIL  ${PROBE}  (k15 start — ${GONE[0]!.name} (src/k15-repo.ts): ${NADEL.needle})`, ...lines,
    "", "3 FAILURES", evidence, "kept test instance for inspection: /var/lib/fleet-helper/work/run-x/inst"].join("\n");
}
const HELPER_TAIL_CAP = 4096;
function vierShards(evidence = evidenceLine(PROBE, GONE)): Record<string, unknown> {
  const tails = [1, 2, 3, 4].map((k) => ({ k, red: k === 2, tail: tailOf(shardLog(k === 2, k, evidence)) }));
  const ordered = [...tails.filter((t) => t.red), ...tails.filter((t) => !t.red)];
  const out = retainRunOutput(ordered.map((t) => `── shard ${t.k}/4 (helper) ${t.red ? "red" : "green"} exit ${t.red ? 1 : 0} ──\n${t.tail}`).join("\n"), "", HELPER_TAIL_CAP).trim();
  return red(DREI, { mainSha: SHA_GEMESSEN, out, shards: tails.map((t) => ({ k: t.k, result: t.red ? "red" : "green" })), remote: { name: "helper", clonedSha: SHA_GEMESSEN } });
}
const lies = (baum: Record<string, string>) => (f: string): string | null => baum[f] ?? null;
const gegen = (row: Record<string, unknown>, diff: readonly string[], kandidat: Record<string, string> = { [NADEL.file]: REPARIERT },
  gemessen: Record<string, string> = { [NADEL.file]: GEMESSEN }, namesIn = SATZ_BAUM) =>
  repairProofOf({ row, diff, namesIn, textIn: lies(kandidat), textMeasured: lies(gemessen) });

describe("die Belegzeile erreicht die Zeile, die der Gate liest — auch bei vier Shards", () => {
  test("der Tail des roten Shards trägt sie, und die 4 KB der Zeile behalten sie, obwohl der rote Abschnitt vorn steht", () => {
    const row = vierShards();
    expect(Buffer.byteLength(String(row.out))).toBeLessThanOrEqual(HELPER_TAIL_CAP);
    expect(String(row.out)).toContain("elided");
    const ev = evidenceOf(String(row.out));
    expect(ev).toEqual([{ check: PROBE, gone: 1, needles: [[NADEL.file, NADEL.needle]] }]);
  });
  test("Gegenprobe: dieselbe Zeile ohne ihr Präfix fällt aus dem Fenster — es ist die Retention, die sie hält", () => {
    const ohne = evidenceLine(PROBE, GONE).replace("repair-evidence ", "anything-else ");
    const row = vierShards(ohne);
    expect(String(row.out)).not.toContain("anything-else ");
  });
  test("eine lange Liste bleibt unter EVIDENCE_MAX und sagt, wie viele fehlten", () => {
    const viele = Array.from({ length: 60 }, (_, i) => ({ file: `src/f${i}.ts`, needle: `„${"x".repeat(60)}“ ${i}` }));
    const line = evidenceLine(PROBE, viele);
    expect(Buffer.byteLength(line)).toBeLessThanOrEqual(EVIDENCE_MAX);
    const [ev] = evidenceOf(line);
    expect(ev!.gone).toBe(60);
    expect(ev!.needles.length).toBeLessThan(60);
    expect(String(vierShards(line).out)).toContain(line);
  });
});

describe("die Nadel-Probe zählt nur, wenn jede fehlende Nadel wieder steht — der Fall vom 22.11. und seine Gegenfälle", () => {
  test("der 22.11. in der Form eines Audits mit vier Shards, der Diff auf src/k15-repo.ts und e2e/k15-start-dom.ts: belegt", () => {
    const p = gegen(vierShards(), KANDIDAT);
    expect(p.why).toContain("behebt den roten Audit");
    expect(p.ok).toBe(true);
    expect(p.checks.find((c) => c.name === PROBE)!.named).toEqual(["src/k15-repo.ts"]);
    expect(p.why).toContain("die Nadeln, die der rote Lauf fehlend fand, stehen wieder (src/k15-repo.ts)");
  });
  test("der gemessene Baum ist der Klon des Helfers, sonst der Sha der Zeile", () => {
    expect(measuredShaOf({ mainSha: MAIN, remote: { clonedSha: SHA_GEMESSEN } })).toBe(SHA_GEMESSEN);
    expect(measuredShaOf({ mainSha: SHA_GEMESSEN, remote: { clonedSha: "kein sha" } })).toBe(SHA_GEMESSEN);
    expect(measuredShaOf({ mainSha: "kein sha" })).toBe("");
  });
  test("Gegenfall Kommentar: der Diff berührt die genannte Datei, die Nadel fehlt weiter — verweigert", () => {
    const p = gegen(vierShards(), KANDIDAT, { [NADEL.file]: `${GEMESSEN}// the needle the cursor mutants hold stands again\n` });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("im Baum des Kandidaten steht nicht jede fehlende Nadel wieder (1 von 1): src/k15-repo.ts: if (f && document.activeElement !== f) {");
  });
  test("Gegenfall fremde Datei: der Diff ändert eine andere Datei — verweigert", () => {
    const p = gegen(vierShards(), ["src/anders.ts", "e2e/k15-start-dom.ts"], { [NADEL.file]: GEMESSEN });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("steht nicht jede fehlende Nadel wieder");
  });
  test("Gegenfall gelöschte Prüfung: der Satz der Probe steht nicht mehr im Kandidatenbaum — verweigert, auch mit der Nadel", () => {
    const p = gegen(vierShards(), KANDIDAT, undefined, undefined, names({}));
    expect(p.ok).toBe(false);
    expect(p.checks.find((c) => c.name === PROBE)!.why).toBe("kein Quelltext nennt diese Prüfung");
  });
  test("Gegenfall entfernte Nadel: der Kandidat streicht den Mutanten aus seiner Liste, die Produktseite bleibt — verweigert", () => {
    // die Probe des Kandidaten wäre grün, weil sie die Nadel nicht mehr liest; der Gate liest die Nadel, die das Audit nannte
    const p = gegen(vierShards(), ["e2e/k15-start-dom.ts"], { [NADEL.file]: GEMESSEN, "e2e/k15-start-dom.ts": "export const K15_START_MUTANTS = [];" });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("steht nicht jede fehlende Nadel wieder");
  });
  test("Gegenfall eingeschleuste Zeile: im Detail eines anderen Checks beginnt sie keine Zeile, und der Gate findet sie nicht", () => {
    const fremd = evidenceLine(PROBE, [{ file: "src/frei.ts", needle: "steht schon" }]);
    const results = [`FAIL  a check whose detail carries the line  (git said:\n${fremd}\n)`, `FAIL  ${PROBE}  (k15 start — m (src/k15-repo.ts): …)`].join("\n");
    expect(evidenceOf(withoutEvidence(results))).toEqual([]);
    expect(evidenceOf(results)).toHaveLength(1);
    // ohne die Belegzeile des Laufs (rote Shards vor dieser Zeile): verweigert
    const p = gegen(red(DREI, { out: withoutEvidence(results) }), [...KANDIDAT, "src/frei.ts"], { [NADEL.file]: REPARIERT, "src/frei.ts": "steht schon" }, {});
    expect(p.ok).toBe(false);
    expect(p.why).toContain("keine repair-evidence-Zeile des Laufs");
  });
  test("Gegenfall eingeschleuste Zeile im echten check(): die Ergebniszeile trägt sie eingerückt, welcher Drucker sie auch schreibt", () => {
    const fremd = evidenceLine(PROBE, [{ file: "src/frei.ts", needle: "steht schon" }]);
    const r = Bun.spawnSync([process.execPath, "-e", `const h = await import(${JSON.stringify(`${import.meta.dir}/../e2e/harness.ts`)});
      h.check("a check whose detail carries the line", false, ${JSON.stringify(`git said:\n${fremd}\n`)}); console.log(h.results.join("\\n"));`],
      { env: { ...process.env, FLEET_SOCK: "rp-nobody", FLEET_PORT: "1", FLEET_TOKEN: "probe", FLEET_E2E_TRAIL_DIR: "" } });
    const out = r.stdout.toString();
    expect(out).toContain("FAIL  a check whose detail carries the line");
    expect(out).toContain(fremd);
    expect(evidenceOf(out)).toEqual([]);
  });
  test("Gegenfall eingeschleuste Zeile, die durchkäme: zwei verschiedene Listen für die Probe — keine belegt etwas", () => {
    const echt = evidenceLine(PROBE, GONE);
    const fremd = evidenceLine(PROBE, [{ file: "src/frei.ts", needle: "neu im Kandidaten" }]);
    const p = gegen(red(DREI, { out: `${fremd}\n3 FAILURES\n${echt}` }), [...KANDIDAT, "src/frei.ts"], { [NADEL.file]: REPARIERT, "src/frei.ts": "neu im Kandidaten" });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("verschiedene Listen fehlender Nadeln");
  });
  test("eine Liste, deren Nadel im gemessenen Baum steht, ist nicht die des roten Laufs — verweigert", () => {
    const p = gegen(red(DREI, { out: evidenceLine(PROBE, GONE) }), KANDIDAT, undefined, { [NADEL.file]: REPARIERT });
    expect(p.ok).toBe(false);
    expect(p.why).toContain("die Nadel steht im gemessenen Baum");
  });
  test("trägt main die Nadel schon, bringt dieser Branch sie nicht zurück — verweigert", () => {
    const p = gegen(vierShards(), ["e2e/k15-start-dom.ts"]);
    expect(p.ok).toBe(false);
    expect(p.why).toContain("trägt die Nadel schon auf main, dieser Branch bringt sie nicht zurück");
  });
  test("eine gekürzte Liste belegt nichts, auch wenn jede ihrer Nadeln wieder steht", () => {
    const viele = [NADEL, ...Array.from({ length: 60 }, (_, i) => ({ file: `src/f${i}.ts`, needle: `${"n".repeat(80)} ${i}` }))];
    const p = gegen(red(DREI, { out: evidenceLine(PROBE, viele) }), KANDIDAT);
    expect(p.ok).toBe(false);
    expect(p.why).toMatch(/das rote Audit nennt \d+ von 61 fehlenden Nadeln — eine gekürzte Liste belegt nichts/);
  });
  test("ohne lesbare Bäume, und für eine Zeile von vor der Belegzeile: kein Ja", () => {
    expect(repairProofOf({ row: vierShards(), diff: KANDIDAT, namesIn: SATZ_BAUM }).why).toContain("die Bäume sind nicht lesbar");
    const alt = red(DREI, { out: `… [24 lines elided]\n3 FAILURES\n… [56 lines elided]\nALL PASS` });
    expect(gegen(alt, KANDIDAT).why).toContain("keine repair-evidence-Zeile des Laufs");
  });
  test("die Prüfseite allein belegt die Probe nicht mehr: ein Diff auf e2e/dom.ts ohne die Nadel — verweigert", () => {
    const p = gegen(red([PROBE], { out: evidenceLine(PROBE, GONE) }), ["e2e/dom.ts"], { [NADEL.file]: GEMESSEN });
    expect(p.ok).toBe(false);
  });
  test("was der Aufrufer behauptet, zählt nie: Felder neben der Zeile tragen keinen Beleg", () => {
    const behauptet = red(DREI, { namedFiles: ["src/k15-repo.ts"], repairEvidence: { [PROBE]: ["src/k15-repo.ts"] }, needles: [[NADEL.file, NADEL.needle]] });
    const p = gegen(behauptet, KANDIDAT);
    expect(p.ok).toBe(false);
    expect(p.why).toContain("keine repair-evidence-Zeile des Laufs");
  });
  test("eine kaputte Belegzeile ist kein Beleg und kein Absturz", () => {
    for (const out of ["repair-evidence {kaputt", "repair-evidence [\"ein Array\"]", `repair-evidence {"check":"${PROBE}","gone":1,"needles":[["", "x"]]}`])
      expect(evidenceOf(out)).toEqual([]);
  });
});

// DIE ECHTEN BÄUME DES 22.11., wo die Geschichte sie trägt: gemessen 061536fd, der Kandidat d06c4a961 mit seinem eigenen Diff
const ROT = "061536fdec947580a368e87c8ce0905aee527b4e";
const FIX = "d06c4a961755e86ac2df9c79504331db244da4bc";
const REPO = `${import.meta.dir}/..`;
const geschichte = blobText(ROT, NADEL.file, REPO) !== null && blobText(FIX, NADEL.file, REPO) !== null;
describe("die echten Bäume vom 22.11.", () => {
  test.skipIf(!geschichte)("die Nadel fehlt in 061536fd, steht in d06c4a961, und der Gate nimmt die Probe an", () => {
    const diff = Bun.spawnSync(["git", "-C", REPO, "diff", "--name-only", `${FIX}^`, FIX]).stdout.toString().split("\n").filter(Boolean);
    expect(diff).toEqual(["src/k15-repo.ts"]);
    const p = repairProofOf({ row: red([PROBE], { mainSha: ROT, out: `3 FAILURES\n${evidenceLine(PROBE, GONE)}` }), diff,
      namesIn: (needle) => namesInTree(FIX, needle, REPO), textIn: (f) => blobText(FIX, f, REPO), textMeasured: (f) => blobText(ROT, f, REPO) });
    expect(p.why).toContain("behebt den roten Audit 061536fd");
    expect(p.ok).toBe(true);
    // derselbe Kandidat mit nur einem Kommentar statt des Fixes: der Baum vor dem Fix trägt die Nadel nicht
    const vorher = repairProofOf({ row: red([PROBE], { mainSha: ROT, out: evidenceLine(PROBE, GONE) }), diff,
      namesIn: (needle) => namesInTree(FIX, needle, REPO), textIn: (f) => blobText(`${FIX}^`, f, REPO), textMeasured: (f) => blobText(ROT, f, REPO) });
    expect(vorher.ok).toBe(false);
  });
});
