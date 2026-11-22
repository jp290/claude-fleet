// Welche großen Units (ci/merge-check-run.sh#BIG_UNITS) ein Kandidat dem Merge-Check schuldet.
// Owner 22.10.: zwei Lands bestanden ihren Merge-Check und machten main erst im Audit rot (993b4e90
// in e2e/programs.ts, 437e457b in e2e/security.ts und e2e/watch.ts), weil der Merge-Check die großen
// Units nie fuhr. Jetzt fährt er die, deren Fußabdruck ein geänderter Pfad trifft, und bleibt schnell,
// wo keiner trifft.
//
// Der Fußabdruck einer Unit ist, was ./e2e-isolated.sh für einen Lauf von ihr in die Instanz legt
// oder liest, abgeleitet aus dem Kandidaten-Baum selbst:
//   · der Import-Abschluss von server.ts und fleet-e2e.ts, von fleet-e2e.ts aus aber nur die
//     Moduldateien dieser Unit (e2e/<modul>.ts, e2e/ctx.ts#SHARD_UNITS);
//   · STAGE_EXTRA und jedes $SRC/<pfad>, das e2e-isolated.sh selbst kopiert (AGENTS.md, .fleet/…; ein Ordner ganz);
//   · was e2e-stage.sh#stage_instance ganz kopiert (STAGE_WHOLE) und der Wrapper selbst;
//   · was diese Dateien durch den node_modules-Link aus src/ und public/ lesen
//     (suite-modules.ts#symlinkReads).
// Lässt sich das nicht ableiten, ist jede Unit geschuldet, nie keine. Grenze wie bei
// suite-modules.ts#gateSuitesForPaths: abgeleitet, nicht gemessen; ein dritter Weg in den
// Quellbaum bleibt unsichtbar, und den fängt weiter das Audit.
// Bekannte Lücken: ein neuer Lesegriff über die Bindung POSITIV_ORDNER selbst, eine Datenliste, die per startsWith gefiltert und dann gelesen wird, und ein Literal, das .replace umschreibt, schulden nichts; das volle Audit am Abend fährt jede Unit, dort zeigt sich ein solcher Fehlgriff.
// dom nie: das Audit nach einem Land und vor dem Deploy lässt sie aus, sie läuft nachts
// (e2e/ctx.ts#selectSkipUnits).
import { SHARD_UNITS } from "../e2e/ctx";
import { stageClosure, symlinkReads, wrapperStage, type TreeReader } from "../suite-modules";

export const BIG_UNITS = ["core", "core-tasks", "programs", "lanes", "watch", "dom"] as const;
export const NIGHT_ONLY = "dom";
const WRAPPER = "e2e-isolated.sh";
const STAGE_WHOLE = ["e2e-stage.sh", "package.json", "bun.lock", "fleet-sync.sh"];
// docs/start/ und docs/packs/ stehen NICHT mehr hier (S5b): die Instanz legt sie weiterhin ganz hinein
// (e2e-stage.sh#stage_instance), aber ein geänderter Pfad unter ihnen schuldet nur die Units, deren
// laufender Code die Datei lesen kann — docReads unten leitet das aus dem Abschluss ab. Nur public/
// bleibt ganz drin: jede Unit fährt Checks gegen den ausgelieferten Client.
const STAGE_WHOLE_DIRS = ["public/"];
const REGISTER = ".fleet/context-packs.json";

// Die Dokus, die ein Stück laufenden Codes liest. Grundsatz: was die Ableitung nicht auf bestimmte
// Dateien auflösen kann, liest den ganzen Ordner — unbekannt heißt mehr, nie weniger. Ein Griff nach
// docs/start/ oder docs/packs/ ist jede Stelle, die den Ordner nennt: in einem Stück (`docs/packs…`,
// mit oder ohne Schrägstrich, als Glob, als Präfix einer Verkettung oder eines Templates) oder in
// Stücken eines join/resolve oder eines `[…].join(…)` (`"docs", "packs", …`, `"docs", x`, `"docs/" + x`),
// auch mit maskiertem Schrägstrich in einer RegExp (`/^docs\/packs\//`). Aufgelöst wird nur:
//   · ein wörtlicher Pfad mit Endung, hinter dem nichts weiterbaut, als diese Datei;
//   · ein Template mit GENAU einem Platzhalter direkt vor `.md`, dessen Wert der Parameter eines
//     Callbacks über eine Liste ist, die dieselbe Datei als Literal-Array bindet (das Regal der Rollen:
//     `regal.packs.flatMap((p) => … docs/packs/${p}.md`, server/setup-datei.ts#REGAL_ROLLEN mit
//     `packs: ["bauen"]`) — als die Kebab-IDs, die dieselbe Datei als Literale trägt. Eine Liste aus
//     Daten (`body.ids.map((p) => …)`) hat kein solches Literal und liest den ganzen Ordner;
//   · ein Ordner, hinter dem der Code selbst den Schrägstrich schreibt (`docs/packs/proben/${id}`),
//     als dieser Unterordner, sonst der ganze Bereich.
// Kein Griff sind nur: der ganze Literal als Vergleich (`.startsWith("docs/packs/")`, `=== "docs/start"`)
// und die Stellen in NUR_GENANNT, je Datei und Bindung (und, wo angegeben, genau diesem Wert) von Hand
// gelesen. Prosa, die eine Datei nennt, zählt als diese Datei: eine Nennung ohne Leseaufruf ist vom
// Text her nicht sicher zu unterscheiden.
// Kommentare zählen nicht: was der Transpiler stehen lässt, ist laufender Code. Grenze: ein Pfad, der
// weder packs noch start nennt (`join(R, "docs")` und ein rekursiver Gang darunter, Daten, die einen
// Pfad tragen), bleibt unsichtbar; den fängt weiter das Audit.
const DOC_PREFILTER = /docs(?:\\?\/|["'`])/;
const DOC_PATH = /(?<![\w.-])docs\/(start|packs)((?:\/[\w.-]+)*)(\/?)/g;
const DOC_PIECES = /["'`]docs["'`]\s*,\s*(?:["'`](start|packs)["'`]((?:\s*,\s*["'`][\w.-]+["'`])*)|([A-Za-z_$]))/g;
const DOC_BUILT = /(?<![\w.-])docs\/?(?:["'`]\s*\+|\$\{)/g;
const DOC_KEBAB = /["']([a-z0-9][a-z0-9-]*)["']/g;
// vor dem Literal: ein Vergleich, kein Pfad, der gelesen wird
const COMPARE_CALL = /\.(?:startsWith|endsWith|includes|indexOf|lastIndexOf)\(\s*$/;
const COMPARE_OP_BEFORE = /[!=]==?\s*$/;
const COMPARE_OP_AFTER = /^\s*[!=]==?/;
// Nennungen, die nichts lesen, je Datei und Bindung (die Liste oder der String hinter `const name =` oder
// der Eigenschaft `{ …, name: …`; ein `? name :` ist keine). Mit `value` nur der String genau dieses Werts.
// Nur dort: derselbe Literal anderswo, auch in derselben Datei, bleibt ein Griff.
const NUR_GENANNT: readonly { file: string; binding: string; value?: string; why: string }[] = [
  { file: "server/veroeffentlichung.ts", binding: "POSITIV_ORDNER",
    why: "Positivliste der Veröffentlichung; istPositiv vergleicht nur Präfixe, gelesen wird nichts" },
  { file: "session-blocks.ts", binding: "schicht", value: "docs/start/ und docs/packs/", why: "Anzeige-Etikett eines Bausteins (SessionBlock.schicht)" },
];
const BEREICHE = ["start", "packs"] as const;
const rootOf = (bereich: string): string => `docs/${bereich}/`;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// die schließende Klammer zu der offenen bei `open`, oder -1
const closeOf = (code: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < Math.min(code.length, open + 400); i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if ((c === ")" || c === "]" || c === "}") && --depth === 0) return i;
  }
  return -1;
};
// liegt `at` in einem Aufruf von join/resolve oder in einem Array, das `.join(` verbindet (die offene
// Klammer davor gehört ihm)?
const inPathCall = (code: string, at: number): boolean => {
  let depth = 0;
  for (let i = at - 1; i >= Math.max(0, at - 400); i--) {
    const c = code[i];
    if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") {
      if (depth === 0) {
        if (c === "[") { const end = closeOf(code, i); return end > 0 && /^\s*\.\s*join\s*\(/.test(code.slice(end + 1, end + 20)); }
        return c === "(" && /\b(?:join|resolve)\s*$/.test(code.slice(Math.max(0, i - 20), i));
      }
      depth--;
    }
  }
  return false;
};
const exemptSpans = (code: string, name: string): [number, number][] =>
  NUR_GENANNT.filter((e) => e.file === name).flatMap((e) =>
    [...code.matchAll(new RegExp(`(?:\\b(?:const|let|var)\\s+${escapeRe(e.binding)}\\s*=(?!=)|(?<=[{,]\\s*)${escapeRe(e.binding)}\\s*:)\\s*`, "g"))]
      .flatMap((m): [number, number][] => {
        const start = m.index! + m[0].length, open = code[start];
        const end = open === "[" ? code.indexOf("]", start) : open === "\"" || open === "'" || open === "`" ? code.indexOf(open, start + 1) : -1;
        if (end < 0 || (e.value !== undefined && (open === "[" || code.slice(start + 1, end) !== e.value))) return [];
        return [[start, end]];
      }));
// der Platzhalter ist gebunden: der nächste Callback-Kopf davor ist `<liste>.<methode>((ident) =>`, und
// dieselbe Datei bindet `<name>` (das letzte Glied von <liste>) an ein Literal-Array
const boundToLiterals = (code: string, ident: string, at: number): boolean => {
  const window = code.slice(Math.max(0, at - 220), at);
  const heads = [...window.matchAll(/\(\s*([^()]*?)\s*\)\s*=>|([\w$]+)\s*=>/g)];
  const head = heads.at(-1);
  if (!head || head[1] !== ident) return false;
  const before = window.slice(0, head.index);
  const recv = /([\w$]+)\s*\.\s*(?:map|flatMap|forEach|filter|some|every|find)\(\s*$/.exec(before);
  return !!recv && new RegExp(`\\b${escapeRe(recv[1]!)}\\s*[:=]\\s*\\[\\s*["'\`]`).test(code);
};
interface DocReads { files: Set<string>; dirs: Set<string> }
// über Aufrufe hinweg, nach Pfad und Inhalt — dieselbe Form wie readsMemo
const docReadsMemo = new Map<string, DocReads | null>();
const docReadsOf = (text: string, name: string): DocReads | null => {
  if (!DOC_PREFILTER.test(text)) return { files: new Set(), dirs: new Set() };
  const key = `${name}\0${Bun.hash(text)}`;
  if (!docReadsMemo.has(key)) {
    let code: string | null = null;
    try { code = new Bun.Transpiler({ loader: "ts" }).transformSync(text); } catch { code = null; }
    if (code === null) { docReadsMemo.set(key, null); return null; }
    // ein maskierter Schrägstrich (`/^docs\/packs\//`) ist für den Scan ein Schrägstrich
    code = code.replaceAll("\\/", "/");
    const files = new Set<string>(), dirs = new Set<string>();
    const spans = exemptSpans(code, name);
    const inSpan = (i: number): boolean => spans.some(([s, e]) => i >= s && i <= e);
    const exempt = (i: number, end: number): boolean => {
      if (inSpan(i)) return true;
      const q = code[i - 1];
      return (q === "\"" || q === "'" || q === "`") && code[end] === q
        && ((COMPARE_CALL.test(code.slice(Math.max(0, i - 40), i - 1)) && /^\s*\)/.test(code.slice(end + 1, end + 8)))
          || COMPARE_OP_BEFORE.test(code.slice(Math.max(0, i - 8), i - 1)) || COMPARE_OP_AFTER.test(code.slice(end + 1, end + 8)));
    };
    for (const m of code.matchAll(DOC_PATH)) {
      const [whole, bereich, segs = "", slash] = m;
      const i = m.index!, end = i + whole.length, after = code.slice(end, end + 80);
      const last = segs.slice(segs.lastIndexOf("/") + 1);
      if (!slash && /\.\w+$/.test(last) && !/^(?:\$\{|[*?[{]|["'`]\s*\+)/.test(after)) { files.add(`docs/${bereich}${segs}`); continue; }
      const bound = slash ? /^\$\{\s*([A-Za-z_$][\w$]*)\s*\}\.md`/.exec(after) : null;
      if (bound && boundToLiterals(code, bound[1]!, i)) {
        for (const id of code.matchAll(DOC_KEBAB)) files.add(`docs/${bereich}${segs}/${id[1]!}.md`);
        continue;
      }
      if (exempt(i, end)) continue;
      dirs.add(`docs/${bereich}${slash ? segs : segs.slice(0, segs.lastIndexOf("/") + 1).replace(/\/$/, "")}/`);
    }
    for (const m of code.matchAll(DOC_PIECES)) {
      const [whole, bereich, more = "", ident] = m;
      if (ident !== undefined) {
        if (inPathCall(code, m.index!)) for (const b of BEREICHE) dirs.add(rootOf(b));
        continue;
      }
      const pieces = [...more.matchAll(/["'`]([\w.-]+)["'`]/g)].map((p) => p[1]!);
      const next = code.slice(m.index! + whole.length).trimStart()[0];
      if (next === ")" && pieces.length && /\.\w+$/.test(pieces.at(-1)!)) files.add(`docs/${bereich}/${pieces.join("/")}`);
      else dirs.add(next === "," ? `docs/${bereich}/${pieces.map((p) => `${p}/`).join("")}` : rootOf(bereich!));
    }
    for (const m of code.matchAll(DOC_BUILT)) if (!inSpan(m.index!)) for (const b of BEREICHE) dirs.add(rootOf(b));
    docReadsMemo.set(key, { files, dirs });
  }
  return docReadsMemo.get(key)!;
};

const IMPORT_LINE = /(?:from|import)[ \t]*\(?[ \t]*"\./;
interface FileReads { files: Set<string>; dirs: Set<string> }
// über Aufrufe hinweg, nach Pfad und Inhalt: das Übersetzen (server.ts allein ~0,5 s) ist der teure Teil
const readsMemo = new Map<string, FileReads | null>();

export interface BigUnitSelection {
  /** die Units, die laufen, in der Reihenfolge von BIG_UNITS */
  run: string[];
  /** je Unit: die geänderten Pfade, die sie schuldig machen, oder der Grund, warum sie ausbleibt */
  why: Record<string, string>;
}

const all = (why: string): BigUnitSelection => {
  const run = BIG_UNITS.filter((u) => u !== NIGHT_ONLY);
  return { run, why: { ...Object.fromEntries(run.map((u) => [u, why])), [NIGHT_ONLY]: nightWhy } };
};
const nightWhy = "läuft nachts, wie im Audit nach dem Land";

export function bigUnitsFor(paths: readonly string[], readTree: TreeReader): BigUnitSelection {
  const cache = new Map<string, string | null>();
  const read: TreeReader = (p) => {
    if (!cache.has(p)) cache.set(p, readTree(p));
    return cache.get(p)!;
  };
  // je Datei einmal, nicht je Unit: die Units teilen den größten Teil ihres Abschlusses. Für den
  // Abschluss genügen die Importzeilen (suite-modules.ts#stageClosure liest nur sie, Zeile für Zeile)
  const importsOnly = new Map<string, string | null>();
  const importRead: TreeReader = (p) => {
    if (!importsOnly.has(p)) importsOnly.set(p, read(p)?.split("\n").filter((l) => IMPORT_LINE.test(l)).join("\n") ?? null);
    return importsOnly.get(p)!;
  };
  const reads = (f: string): FileReads | null => {
    const text = read(f) ?? "";
    const key = `${f}\0${Bun.hash(text)}`;
    if (!readsMemo.has(key)) {
      const files = new Set<string>(), dirs = new Set<string>();
      readsMemo.set(key, symlinkReads(() => text, [f], files, dirs) ? { files, dirs } : null);
    }
    return readsMemo.get(key)!;
  };
  const stage = wrapperStage(read, WRAPPER);
  const e2e = importRead("fleet-e2e.ts");
  if (stage === null || e2e === null) return all(`Fußabdruck nicht ableitbar (${WRAPPER} oder fleet-e2e.ts)`);
  // was der Wrapper und e2e-stage.sh#stage_instance aus $SRC (dort auch $_st_s) kopieren ("$SRC/x" wie
  // "$SRC"/x und ungequotet ${SRC}/x); was keine lesbare Datei ist, kann ein Ordner sein
  // (`cp -R "$SRC/.fleet" …`) und zählt dann ganz
  const stageFn = /^stage_instance\(\)\s*\{\n[\s\S]*?\n\}/m.exec(read("e2e-stage.sh") ?? "")?.[0];
  if (stageFn === undefined) return all("Fußabdruck nicht ableitbar (e2e-stage.sh#stage_instance)");
  const copied = [...`${read(WRAPPER) ?? ""}\n${stageFn}`.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n")
    .matchAll(/"\$\{?(?:SRC|_st_s)\}?(?:\/([\w.\/-]+)"|"\/([\w.\/-]+))|(?<!["\w])\$\{?(?:SRC|_st_s)\}?\/([\w.\/-]+)/g)]
    .map((m) => (m[1] ?? m[2] ?? m[3]!).replace(/\/+$/, ""));
  const copiedDirs = copied.filter((p) => read(p) === null).map((p) => `${p}/`);
  const inInstance = (p: string): boolean => [...stage.files, ...copied, ...STAGE_WHOLE].includes(p)
    || [...stage.dirs, ...copiedDirs, ...STAGE_WHOLE_DIRS].some((d) => p.startsWith(d));
  const moduleFile = (m: string): string => `e2e/${m}.ts`;
  // Legt der Wrapper das Register in die Instanz, werden die Doku-Pfade, die es nennt, dort lesbar
  // (server/pack-moment.ts#momentAus liest die Quellen eines Registers aus Fleets eigenem Checkout).
  // Das gilt auch, wenn er es mit einem Ordner kopiert (`cp -R "$SRC/.fleet"`). Solange er es nicht
  // tut (heute: nur .fleet/klassen.json und .fleet/vertraege/lane.md), sind die Pfade des Registers in
  // keiner Unit lesbar und schulden nichts.
  let registerFiles: Set<string> = new Set();
  if (inInstance(REGISTER)) {
    const raw = read(REGISTER);
    if (raw === null) return all(`Fußabdruck nicht ableitbar (${REGISTER} liegt in der Instanz, ist aber nicht lesbar)`);
    try {
      for (const eintrag of JSON.parse(raw) as { sources?: readonly { path?: unknown }[] }[]) {
        if (!eintrag || !Array.isArray(eintrag.sources)) continue;
        for (const quelle of eintrag.sources) {
          if (typeof quelle?.path === "string" && /^docs\/(?:start|packs)\//.test(quelle.path)) registerFiles.add(quelle.path);
        }
      }
    } catch { return all(`Fußabdruck nicht ableitbar (${REGISTER} ist kein gültiges JSON)`); }
  }
  const allModules = new Set(SHARD_UNITS.flatMap((u) => u.modules));
  const why: Record<string, string> = { [NIGHT_ONLY]: nightWhy };
  const run: string[] = [];
  for (const unit of BIG_UNITS) {
    if (unit === NIGHT_ONLY) continue;
    const own = new Set(SHARD_UNITS.find((u) => u.unit === unit)?.modules ?? []);
    if (!own.size) return all(`${unit} fehlt in e2e/ctx.ts#SHARD_UNITS`);
    // fleet-e2e.ts ohne die Importe der Moduldateien anderer Units: der Rest seines Abschlusses
    // (harness, ctx, suite-modules) gehört jeder Unit
    const others = [...allModules].filter((m) => !own.has(m)).map(moduleFile);
    const unitRead: TreeReader = (p) => p !== "fleet-e2e.ts" ? importRead(p) : e2e.split("\n")
      .filter((l) => !others.some((f) => l.includes(`from "./${f.replace(/\.ts$/, "")}"`))).join("\n");
    const closure = stageClosure(unitRead, [...stage.entries]);
    if (closure === null) return all(`Fußabdruck von ${unit} nicht ableitbar (ein Import löst sich nicht auf)`);
    const files = new Set([...stage.files, ...copied, ...STAGE_WHOLE, WRAPPER, ...closure, ...registerFiles]);
    const dirs = new Set([...stage.dirs, ...copiedDirs, ...STAGE_WHOLE_DIRS]);
    // der ganze Dateitext jeder Datei des Abschlusses, auch von fleet-e2e.ts: der Scan braucht den Code,
    // nicht nur die Importzeilen, und der Rumpf des Runners läuft in jeder Unit (die Fassung je Unit
    // ohne fremde Moduldateien braucht nur der Abschluss oben)
    for (const f of closure) {
      const dr = docReadsOf(read(f) ?? "", f);
      if (dr === null) return all(`Fußabdruck von ${unit} nicht ableitbar (${f} lässt sich nicht übersetzen)`);
      for (const x of dr.files) files.add(x);
      for (const x of dr.dirs) dirs.add(x);
    }
    for (const f of closure) {
      const r = reads(f);
      if (r === null) return all(`Fußabdruck von ${unit} nicht ableitbar (${f} lässt sich nicht übersetzen)`);
      for (const x of r.files) files.add(x);
      for (const x of r.dirs) dirs.add(x);
    }
    const hits = paths.filter((p) => files.has(p) || [...dirs].some((d) => p.startsWith(d)));
    if (hits.length) {
      run.push(unit);
      why[unit] = hits.length > 3 ? `${hits.slice(0, 3).join(", ")} und ${hits.length - 3} weitere` : hits.join(", ");
    } else why[unit] = "kein geänderter Pfad im Fußabdruck";
  }
  return { run, why };
}

// eine Zeile für Note und Ausgabe: was lief und wodurch, was nicht und warum
export function bigUnitsLine(s: BigUnitSelection): string {
  const grouped = (units: readonly string[]): string => {
    const byWhy = new Map<string, string[]>();
    for (const u of units) byWhy.set(s.why[u]!, [...(byWhy.get(s.why[u]!) ?? []), u]);
    return [...byWhy].map(([w, us]) => `${us.join(", ")} (${w})`).join("; ");
  };
  return `große Units: ${grouped(s.run) || "keine"} · ausgelassen: ${grouped(BIG_UNITS.filter((u) => !s.run.includes(u)))}`;
}
