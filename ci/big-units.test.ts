// Owner 22.10.: der Merge-Check fährt die großen e2e-Units, die eine Änderung treffen kann, und bleibt
// schnell, wo sie keine trifft; das Urteil sagt, welche liefen und warum. Geprüft am echten Baum.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { bigUnitsFor, bigUnitsLine } from "./big-units";
import type { TreeReader } from "../suite-modules";

const ROOT = join(import.meta.dir, "..");
const tree: TreeReader = (p) => existsSync(join(ROOT, p)) && statSync(join(ROOT, p)).isFile() ? readFileSync(join(ROOT, p), "utf8") : null;
const FIVE = ["core", "core-tasks", "programs", "lanes", "watch"];

describe("bigUnitsFor: welche großen Units ein Diff schuldet", () => {
  test("Doku, die nicht in die Instanz kommt, und ci/ schulden keine", () => {
    expect(bigUnitsFor(["docs/neuaufbau/plan.md", "README.md", "ci/merge-check.ts"], tree).run).toEqual([]);
  });
  test("ein Pack unter docs/packs, das kein laufender Code liest, schuldet keine (S5b, Gegenversuch-Datei)", () => {
    expect(bigUnitsFor(["docs/packs/making-a-pack.md"], tree).run).toEqual([]);
    expect(bigUnitsFor(["docs/start/writing-for-agents.md"], tree).run).toEqual([]);
  });
  test("die Start- und Pack-Dateien, die server/orchestrator-start.ts wörtlich liest, schulden jede außer dom", () => {
    expect(bigUnitsFor(["docs/packs/who-it-is-for.md"], tree).run).toEqual(FIVE);
    expect(bigUnitsFor(["docs/start/direction.md"], tree).run).toEqual(FIVE);
    expect(bigUnitsFor(["docs/packs/setting-up-agents.md"], tree).run).toEqual(FIVE);
  });
  test("dynamisch gebaute Pfade schulden ihren ganzen Ordner: Regal-Packs wie Proben", () => {
    expect(bigUnitsFor(["docs/packs/researching-for-a-seat.md"], tree).run).toEqual(FIVE);
    expect(bigUnitsFor(["docs/packs/proben/korrektur-satz.md"], tree).run).toEqual(FIVE);
  });
  test("ohne geänderten Pfad keine", () => {
    expect(bigUnitsFor([], tree).run).toEqual([]);
  });
  test("server.ts schuldet jede außer dom, und der Grund nennt server.ts", () => {
    const s = bigUnitsFor(["server.ts"], tree);
    expect(s.run).toEqual(FIVE);
    expect(s.why.programs).toBe("server.ts");
    expect(s.why.dom).toContain("nachts");
  });
  test("eine Moduldatei schuldet nur ihre Unit", () => {
    expect(bigUnitsFor(["e2e/watch.ts"], tree).run).toEqual(["watch"]);
    expect(bigUnitsFor(["e2e/security.ts"], tree).run).toEqual(["core"]);
    expect(bigUnitsFor(["e2e/programs.ts"], tree).run).toEqual(["programs"]);
  });
  test("was e2e-isolated.sh selbst kopiert, gehört jeder Unit (AGENTS.md, .fleet/klassen.json)", () => {
    expect(bigUnitsFor(["AGENTS.md"], tree).run).toEqual(FIVE);
    expect(bigUnitsFor([".fleet/klassen.json"], tree).run).toEqual(FIVE);
  });
  test("die beiden Lands vom 22.10., die main erst im Audit rot machten, schulden ihre roten Units", () => {
    // 993b4e90: rot in e2e/programs.ts
    const a = bigUnitsFor([".fleet/context-packs.json", "docs/packs/who-it-is-for.md", "docs/start/orchestrator.md",
      "server.ts", "server/fassung.test.ts", "server/orchestrator-start.ts", "session-blocks.ts"], tree);
    expect(a.run).toContain("programs");
    // 437e457b: rot in e2e/security.ts (core) und e2e/watch.ts
    const b = bigUnitsFor(["docs/self-api.md", "public/index.html", "src/client.ts", "src/pendingsend.ts",
      "server/warte-hinweis.ts"], tree);
    expect(b.run).toEqual(expect.arrayContaining(["core", "watch"]));
  });
  test("ist der Wrapper nicht lesbar, schuldet der Diff alle außer dom, nie keine", () => {
    const s = bigUnitsFor(["docs/neuaufbau/plan.md"], (p) => p === "e2e-isolated.sh" ? null : tree(p));
    expect(s.run).toEqual(FIVE);
    expect(s.why.core).toContain("nicht ableitbar");
  });
  test("löst sich ein Import nicht auf, schuldet der Diff alle außer dom", () => {
    const s = bigUnitsFor(["docs/neuaufbau/plan.md"], (p) => p === "e2e/harness.ts" ? null : tree(p));
    expect(s.run).toEqual(FIVE);
  });
});

// ein Modul, das server.ts importiert, mit dem gegebenen Code — Fixture über dem echten Baum, nichts auf der Platte
const withProbe = (code: string): TreeReader => (p) =>
  p === "server/zz-probe.ts" ? code : p === "server.ts" ? `import "./server/zz-probe";\n${tree(p)}` : tree(p);
const PACK = "docs/packs/making-a-pack.md";

describe("bigUnitsFor: unbekannt heißt mehr, nie weniger (ein Griff, den die Ableitung nicht auflöst, liest den Ordner)", () => {
  const SHAPES: Record<string, string> = {
    "Ordner ohne Schrägstrich": `import { readdirSync } from "fs"; import { join } from "path"; export const all = (R: string) => readdirSync(join(R, "docs/packs"));`,
    "join in Stücken": `import { readFileSync } from "fs"; import { join } from "path"; export const one = (R: string, id: string) => readFileSync(join(R, "docs", "packs", id + ".md"));`,
    "Präfix als Konstante": `import { readFileSync } from "fs"; const P = "docs/packs/"; export const one = (id: string) => readFileSync(P + id + ".md");`,
    "Callback über Daten": `import { readFileSync as read } from "fs"; export const many = (body: { ids: string[] }) => body.ids.map((p) => read(\`docs/packs/\${p}.md\`));`,
    "Glob": `export const g = new Bun.Glob("docs/packs/*.md");`,
    "join mit offenem Bereich": `import { readFileSync } from "fs"; import { join } from "path"; export const one = (R: string, b: string) => readFileSync(join(R, "docs", b, "x.md"));`,
    "gebautes docs/": `import { readFileSync } from "fs"; export const one = (b: string) => readFileSync("docs/" + b + "/making-a-pack.md");`,
  };
  for (const [name, code] of Object.entries(SHAPES)) {
    test(`${name}: ein Pack schuldet jede außer dom`, () => {
      expect(bigUnitsFor([PACK], withProbe(code)).run).toEqual(FIVE);
    });
  }
  test("aufgelöst bleibt aufgelöst: eine wörtliche Datei, ein Vergleich und ein Literal-Array schulden nur sich", () => {
    const literal = withProbe(`import { readFileSync } from "fs"; export const one = () => readFileSync("docs/packs/bauen.md");`);
    expect(bigUnitsFor([PACK], literal).run).toEqual([]);
    const vergleich = withProbe(`export const ist = (p: string) => p.startsWith("docs/packs/") || p === "docs/start";`);
    expect(bigUnitsFor([PACK], vergleich).run).toEqual([]);
    const regal = withProbe(`import { readFileSync } from "fs"; const R = [{ packs: ["leiten"] }];
      export const r = () => R[0]!.packs.map((p) => readFileSync(\`docs/packs/\${p}.md\`));`);
    expect(bigUnitsFor([PACK], regal).run).toEqual([]);
    expect(bigUnitsFor(["docs/packs/leiten.md"], regal).run).toEqual(FIVE);
  });
  test("eine Nennung, die nichts liest, gilt nur in ihrer Datei und Bindung", () => {
    const fremd = withProbe(`export const POSITIV_ORDNER = ["docs/packs"];`);
    expect(bigUnitsFor([PACK], fremd).run).toEqual(FIVE);
    const sameFile = (p: string) => p === "server/veroeffentlichung.ts"
      ? `${tree(p)}\nimport { readdirSync as rd } from "fs"; export const zz = () => rd("docs/packs");\n` : tree(p);
    expect(bigUnitsFor([PACK], sameFile).run).toEqual(FIVE);
  });
  test("der Rumpf von fleet-e2e.ts zählt, nicht nur seine Importzeilen", () => {
    const runner = (p: string) => p === "fleet-e2e.ts"
      ? `${tree(p)}\nimport { readFileSync as rf } from "fs"; export const zz = () => rf("${PACK}");\n` : tree(p);
    expect(bigUnitsFor([PACK], runner).run).toEqual(FIVE);
  });
  test("kopiert der Wrapper .fleet als Ordner, liegen Register und seine Pack-Pfade in der Instanz", () => {
    const ordner = (p: string) => p === "e2e-isolated.sh"
      ? tree(p)!.replace(`cp "$SRC/.fleet/klassen.json"`, `cp -R "$SRC/.fleet" "$DIR/.fleet"\ncp "$SRC/.fleet/klassen.json"`) : tree(p);
    expect(bigUnitsFor([".fleet/context-packs.json"], ordner).run).toEqual(FIVE);
    expect(bigUnitsFor([PACK], ordner).run).toEqual(FIVE);
  });
  test("Stücke in einem Array mit .join und ein maskierter Schrägstrich in einer RegExp lesen den Ordner", () => {
    const arrayJoin = withProbe(`import { readFileSync } from "fs"; const R = process.cwd(); const kind = "packs";
      export const one = (id: string) => readFileSync([R, "docs", kind, id + ".md"].join("/"));`);
    expect(bigUnitsFor([PACK], arrayJoin).run).toEqual(FIVE);
    const regex = withProbe(`import { readdirSync, readFileSync } from "fs"; const R = process.cwd();
      export const all = () => (readdirSync(R, { recursive: true }) as string[]).filter((f) => /^docs\\/packs\\/.+\\.md$/.test(f)).map((f) => readFileSync(f));`);
    expect(bigUnitsFor([PACK], regex).run).toEqual(FIVE);
  });
  test("die Ausnahme schicht gilt nur der einen Etikett-Bindung, nicht einem anderen Objekt oder einem Ternär", () => {
    const append = (extra: string): TreeReader => (p) => p === "session-blocks.ts" ? `${tree(p)}\n${extra}\n` : tree(p);
    expect(bigUnitsFor([PACK], append(`import { readdirSync as rd } from "fs"; const zb = { schicht: "docs/packs/" }; export const zz = () => rd(zb.schicht);`)).run).toEqual(FIVE);
    expect(bigUnitsFor([PACK], append(`import { readdirSync as rd } from "fs"; export const zz = (schicht: string, c: boolean) => rd(c ? schicht : "docs/packs/");`)).run).toEqual(FIVE);
  });
  test("ungequotet ${SRC}/.fleet im Wrapper und ein cp -R von .fleet in stage_instance legen das Register in die Instanz", () => {
    const W = `cp "$SRC/.fleet/vertraege/lane.md" "$DIR/.fleet/vertraege/lane.md"`;
    const S = `cp -R "$_st_s/public" "$_st_s/package.json" "$_st_s/fleet-sync.sh" "$_st_d/" || return 1`;
    const ins = (file: string, after: string, line: string): TreeReader => (p) => {
      if (p !== file) return tree(p);
      expect(tree(p)!).toContain(after);
      return tree(p)!.replace(after, `${after}\n${line}`);
    };
    for (const r of [ins("e2e-isolated.sh", W, `cp -R \${SRC}/.fleet "$DIR/"`),
      ins("e2e-stage.sh", S, `  cp -R "$_st_s/.fleet" "$_st_d/" || return 1`),
      ins("e2e-stage.sh", S, `  cp -R "$SRC/.fleet" "$_st_d/" || return 1`)]) {
      expect(bigUnitsFor([".fleet/context-packs.json"], r).run).toEqual(FIVE);
      expect(bigUnitsFor([PACK], r).run).toEqual(FIVE);
    }
  });
});

describe("bigUnitsLine: die Zeile im Urteil", () => {
  test("nennt, was lief und wodurch, und was ausblieb und warum", () => {
    const line = bigUnitsLine(bigUnitsFor(["e2e/watch.ts"], tree));
    expect(line).toBe("große Units: watch (e2e/watch.ts) · ausgelassen: core, core-tasks, programs, lanes "
      + "(kein geänderter Pfad im Fußabdruck); dom (läuft nachts, wie im Audit nach dem Land)");
  });
  test("ohne große Unit sagt sie „keine“", () => {
    expect(bigUnitsLine(bigUnitsFor(["docs/neuaufbau/plan.md"], tree))).toStartWith("große Units: keine · ");
  });
});
