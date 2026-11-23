// DIE NAMEN, DIE NUR IM FEHLERPFAD STEHEN (Richtung Schritt 1, Strang „Ehrlicher Reparatur-Beleg“): ein
// Check-Name, den ein Modul nur in einem catch ausgibt, steht in einem grünen Lauf nirgends — der Wackler-
// Nachlauf liest dann „fehlt“, obwohl die Suite grün endete (der Fall vom 22.11.: e2e/restart.ts vor
// 2195cb8bc gab seinen Namen nur im catch aus, und ein grüner Nachlauf wurde zweimal als fehlt/fehlt
// abgewiesen). Dieser Test liest den Quelltext von e2e/*.ts und findet jeden solchen Namen. Er ist statisch:
// geprüft wird der call site, nicht der Lauf — ein Name gilt als ausgegeben, wo `check(` ihn wörtlich oder
// als Vorlage schreibt, und ein Fehlerpfad ist ein Block, der an ein catch gebunden ist.
// Bewusste Ausnahmen stehen unten mit Grund; jede veraltete Ausnahme (der Name steht nicht mehr nur im
// Fehlerpfad, oder die Datei ist weg) wird selbst rot, damit die Liste nicht verrottet.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const E2E = join(import.meta.dir, "..", "e2e");

// --- DER LESER: ein kleiner Scanner für Quelltext — Blöcke mit catch-Markierung, Rufe von check( mit
// ihrem ersten Argument. Strings, Vorlagen mit ${…}, Kommentare und Regex-Literale werden übersprungen.
function stringEnd(src: string, i: number, quote: string): number {
  let k = i + 1;
  while (k < src.length) { if (src[k] === "\\") { k += 2; continue; } if (src[k] === quote) return k + 1; k++; }
  return src.length;
}
function templateEnd(src: string, i: number): number {
  let k = i + 1;
  while (k < src.length) {
    const c = src[k]!;
    if (c === "\\") { k += 2; continue; }
    if (c === "`") return k + 1;
    if (c === "$" && src[k + 1] === "{") {
      // die Lücke ist Code: Strings, Vorlagen und Regex-Literale darin (`${/a" b/.test(x)}`) werden übersprungen
      let depth = 1, last = "{"; k += 2;
      while (k < src.length && depth > 0) {
        const d = src[k]!;
        if (/\s/.test(d)) { k++; continue; }
        if (d === "\\") { k += 2; last = "a"; continue; }
        if (d === "\"" || d === "'") { k = stringEnd(src, k, d); last = "a"; continue; }
        if (d === "`") { k = templateEnd(src, k); last = "a"; continue; }
        if (d === "/" && src[k + 1] !== "/" && src[k + 1] !== "*" && "{([,=:!&|?;+-*%~^<>".includes(last)) { k = regexEnd(src, k); last = "a"; continue; }
        if (d === "{") depth++;
        else if (d === "}") depth--;
        last = /[\w$]/.test(d) ? "a" : d;
        k++;
      }
      continue;
    }
    k++;
  }
  return src.length;
}
function regexEnd(src: string, i: number): number {
  let k = i + 1, cls = false;
  while (k < src.length) {
    const c = src[k]!;
    if (c === "\\") { k += 2; continue; }
    if (c === "[") cls = true;
    else if (c === "]") cls = false;
    else if (c === "/" && !cls) { k++; while (k < src.length && /[a-z]/.test(src[k]!)) k++; return k; }
    k++;
  }
  return src.length;
}
// das erste Argument eines Aufrufs, dessen ( bei i steht: der Quelltext, und die Stelle dahinter
function firstArg(src: string, i: number): { raw: string; end: number } {
  let k = i, depth = 1, start = -1;
  while (k < src.length) {
    const c = src[k]!;
    if (c === "\"" || c === "'") { if (start < 0) start = k; k = stringEnd(src, k, c); continue; }
    if (c === "`") { if (start < 0) start = k; k = templateEnd(src, k); continue; }
    if (c === "/" && src[k + 1] === "/") { const e = src.indexOf("\n", k); k = e < 0 ? src.length : e + 1; continue; }
    if (c === "/" && src[k + 1] === "*") { const e = src.indexOf("*/", k); k = e < 0 ? src.length : e + 2; continue; }
    if (start < 0 && !/\s/.test(c)) start = k;
    if (c === "(" || c === "[" || c === "{") { depth++; k++; continue; }
    if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return { raw: src.slice(start!, k + 1), end: k + 1 }; k++; continue; }
    if (c === "," && depth === 1) return { raw: src.slice(start!, k), end: k + 1 };
    k++;
  }
  return { raw: src.slice(start < 0 ? i : start, src.length), end: src.length };
}
// DIE NAMEN EINER STELLE. Ein Literal ist ein Name. Eine Vorlage, deren Lücken nur Literale oder Ternaries über Literale
// sind (`${started ? "real restart observation" : "probe-start"}`), sind die Namen, die sie ausgeben kann. Jede andere
// Lücke bleibt als ihr Ausdruck stehen (`${name}`), und eine solche Stelle deckt nur dieselbe Vorlage mit demselben
// Ausdruck: am 22.11. machte die leere Lücke `${}` aus `bound agent readiness: ${name}` (ein Grün-Pfad für ganz andere
// Namen) eine Deckung für den Namen, den nur das catch ausgab.
const NAMEN_MAX = 16;
function unquote(t: string): string | null {
  const q = t[0];
  if (t.length < 2 || (q !== "\"" && q !== "'" && q !== "`") || t[t.length - 1] !== q) return null;
  if (q === "`" ? templateEnd(t, 0) !== t.length || t.includes("${") : stringEnd(t, 0, q) !== t.length) return null;
  try { return q === "`" ? t.slice(1, -1) : JSON.parse(q === "'" ? `"${t.slice(1, -1).replace(/"/g, "\\\"")}"` : t) as string; }
  catch { return t.slice(1, -1); }
}
// die oberste Ebene eines Ausdrucks: das erste ? und sein : , ohne Strings, Vorlagen und Klammern zu betreten
function ternary(e: string): [string, string, string] | null {
  let depth = 0, q = -1, nested = 0;
  for (let k = 0; k < e.length; k++) {
    const c = e[k]!;
    if (c === "\"" || c === "'") { k = stringEnd(e, k, c) - 1; continue; }
    if (c === "`") { k = templateEnd(e, k) - 1; continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (depth === 0 && c === "?" && e[k + 1] !== "?" && e[k + 1] !== "." && e[k - 1] !== "?") { if (q < 0) q = k; else nested++; }
    else if (depth === 0 && c === ":" && q >= 0) { if (nested) nested--; else return [e.slice(0, q), e.slice(q + 1, k), e.slice(k + 1)]; }
  }
  return null;
}
function alternativen(expr: string): string[] | null {
  let e = expr.trim();
  while (e.startsWith("(") && firstArg(e, 1).end === e.length) e = e.slice(1, -1).trim();
  const lit = unquote(e);
  if (lit !== null) return [lit];
  const t = ternary(e);
  if (!t) return null;
  const a = alternativen(t[1]), b = alternativen(t[2]);
  return a && b ? [...new Set([...a, ...b])] : null;
}
export function nameKeys(raw: string): string[] {
  const t0 = raw.trim();
  const lit = unquote(t0);
  if (lit !== null) return [lit.replace(/\s+/g, " ").trim()];
  if (!(t0.startsWith("`") && t0.endsWith("`"))) return [t0.replace(/\s+/g, " ")];
  const t = t0.slice(1, -1);
  let stuecke: string[] = [""], roh = "", aufgeloest = true, k = 0;
  while (k < t.length) {
    const c = t[k]!;
    if (c === "\\" && k + 1 < t.length) { const z = t.slice(k, k + 2); stuecke = stuecke.map((x) => x + z); roh += z; k += 2; continue; }
    if (c === "$" && t[k + 1] === "{") {
      let depth = 1, j = k + 2;
      while (j < t.length && depth > 0) {
        const d = t[j]!;
        if (d === "\\") { j += 2; continue; }
        if (d === "\"" || d === "'") { j = stringEnd(t, j, d); continue; }
        if (d === "`") { j = templateEnd(t, j); continue; }
        if (d === "{") depth++;
        else if (d === "}") depth--;
        j++;
      }
      const expr = t.slice(k + 2, j - 1);
      roh += `\${${expr.replace(/\s+/g, " ").trim()}}`;
      const alt = aufgeloest ? alternativen(expr) : null;
      if (alt && stuecke.length * alt.length <= NAMEN_MAX) stuecke = stuecke.flatMap((x) => alt.map((v) => x + v));
      else aufgeloest = false;
      k = j; continue;
    }
    stuecke = stuecke.map((x) => x + c); roh += c; k++;
  }
  const norm = (x: string): string => x.replace(/\s+/g, " ").trim();
  return aufgeloest ? [...new Set(stuecke.map(norm))] : [norm(roh)];
}
const NACH_BEFEHL = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "case", "do", "else", "yield", "await", "void", "throw"]);
const NACH_ZEICHEN = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "*", "%", "~", "^", "<", ">", "-"]);
export interface CheckStelle { name: string; names: string[]; inCatch: boolean; line: number }
export function checkStellen(src: string): CheckStelle[] {
  const out: CheckStelle[] = [];
  const stack: { catchBlock: boolean }[] = [];
  let bewaffnet = false, catchKlammer = 0, klammer = 0;
  // `.catch(handler)`: die Klammer-Tiefen, in denen ein solcher Aufruf offen ist — alles darin ist Fehlerpfad
  const catchAufrufe: number[] = [];
  let catchAufruf = false;
  let prev = "", letztesWort = "";
  let i = 0;
  const zeile = (at: number): number => src.slice(0, at).split("\n").length;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); i = e < 0 ? n : e + 1; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === "\"" || c === "'") { i = stringEnd(src, i, c); prev = "\""; continue; }
    if (c === "`") { i = templateEnd(src, i); prev = ")"; continue; }
    // ein Regex beginnt nach einem Zeichen, nach dem kein Wert steht, oder nach einem Befehlswort; nach einem Namen
    // (prev "w") oder einer Zahl ist / eine Division
    if (c === "/" && (prev === "w" ? NACH_BEFEHL.has(letztesWort) : NACH_ZEICHEN.has(prev))) { i = regexEnd(src, i); prev = ")"; continue; }
    if (/\s/.test(c)) { i++; continue; }
    // ein bewaffnetes catch hält nur bis zu seinem Block durch: seine (Parameter) kommen durch, jedes
    // andere Zeichen entwaffnet — `.catch(() => undefined)` hinterlässt keine Markierung
    if (bewaffnet) {
      if (c === "{" && klammer === catchKlammer) {
        stack.push({ catchBlock: true }); bewaffnet = false; prev = "{"; i++; continue;
      }
      if (c === "(") { catchKlammer = klammer; klammer++; prev = "("; i++; continue; }
      if (c === ")") { klammer--; prev = ")"; i++; continue; }
      if (klammer > catchKlammer) { i++; continue; }
      bewaffnet = false;
    }
    if (c === "{") { stack.push({ catchBlock: false }); prev = "{"; i++; continue; }
    if (c === "}") { stack.pop(); prev = "}"; i++; continue; }
    if (c === "(") { if (catchAufruf) catchAufrufe.push(klammer); catchAufruf = false; klammer++; prev = "("; i++; continue; }
    if (c === ")") { klammer = Math.max(0, klammer - 1); if (catchAufrufe.at(-1) === klammer) catchAufrufe.pop(); prev = ")"; i++; continue; }
    catchAufruf = false;
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < n && /[\w$]/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      if (word === "catch" && prev === ".") { catchAufruf = true; letztesWort = word; prev = "w"; i = j; continue; }
      if (word === "catch") { bewaffnet = true; catchKlammer = klammer; }
      else if (word === "check" && prev !== ".") {
        let k = j; while (k < n && /\s/.test(src[k]!)) k++;
        if (src[k] === "(") {
          const arg = firstArg(src, k + 1);
          const names = nameKeys(arg.raw);
          out.push({ name: names.join(" | "), names, inCatch: stack.some((s) => s.catchBlock) || catchAufrufe.length > 0, line: zeile(i) });
          // endete das erste Argument an einem Komma, steht der Leser IN der Klammer des Aufrufs: nach dem Komma darf ein
          // Regex kommen, und die schließende Klammer zählt später mit
          if (src[arg.end - 1] === ",") { klammer++; prev = ","; } else prev = ")";
          i = arg.end; letztesWort = "check"; continue;
        }
      }
      letztesWort = word; prev = "w"; i = j; continue;
    }
    prev = c; i++;
  }
  return out;
}
// die Namen einer Datei, die NUR im Fehlerpfad stehen: jede Stelle, die den Namen ausgeben kann, liegt in einem catch.
// GRENZEN (statisch, nicht der Lauf): ein Name, den ein Helfer ausgibt, der im catch gerufen wird (`fail("x")` mit
// `fail = (n) => check(n, false)`), und der zweite Handler von `.then(ok, fehler)` gelten nicht als Fehlerpfad.
export function nurImFehlerpfad(src: string): { name: string; line: number }[] {
  const stellen = new Map<string, { inCatch: boolean; line: number }[]>();
  for (const s of checkStellen(src)) {
    for (const name of s.names) {
      const list = stellen.get(name) ?? [];
      list.push({ inCatch: s.inCatch, line: s.line });
      stellen.set(name, list);
    }
  }
  return [...stellen.entries()].filter(([, list]) => list.every((s) => s.inCatch))
    .map(([name, list]) => ({ name, line: list[0]!.line }));
}

// --- DIE AUSNAHMEN, bewusst und mit Grund. Jede wird unten gegen den Baum geprüft: ist sie keine
// mehr, bleibt die Liste nicht stehen, sondern wird rot und muss gepflegt werden.
const AUSNAHMEN: readonly { name: string; file: string; grund: string }[] = [
  { name: "R3c: measurement fixtures complete", file: "tasks.ts",
    grund: "Fehlerpfad-Wächter der Mess-Fixtures: die echten R3c-Ansprüche stehen im try darüber und nennen sich selbst; das catch meldet nur, dass die Fixture starb — der Lauf ist so oder so rot" },
  { name: "Standard succession duty tick probe: ${phase} ran", file: "programs.ts",
    grund: "die Sonde nennt sich nur, wenn ihr Tick binnen 10 s ausblieb; bei einem Tick tragen die Prüfungen des Aufrufers das Grün" },
  { name: "bound agent readiness: real restart observation", file: "restart.ts",
    grund: "der Wächter der echten Neustart-Beobachtung: ihr Anspruch steht im try darüber und nennt sich selbst („bound agent readiness: real restart separates HTTP 200/null …“); das catch meldet nur, dass die Beobachtung starb. Der andere Ast derselben Vorlage, „…: probe-start“, steht seit 2195cb8bc auf dem Grün-Pfad" },
  { name: "bytes: fixture measurement completed", file: "bytes.ts",
    grund: "Fehlerpfad-Wächter wie R3c: die echten Ansprüche stehen im try darüber; das catch meldet nur den Tod der Mess-Fixture" },
  { name: "explorer dialog precondition", file: "explorer.ts",
    grund: "die entscheidende Prüfung steht direkt darunter („explorer dialog precondition: the real askRisk helper evaluates against the DOM stand-in“) und nennt sich auf dem Grün-Pfad; das catch trägt nur den Baufehler" },
  { name: "explorer window interaction precondition", file: "explorer.ts",
    grund: "dieselbe Gestalt: die grüne Prüfung steht in der nächsten Zeile und nennt sich selbst; das catch trägt nur den Baufehler" },
  { name: "precondition: node_modules exposes src/share.ts for the guest client check", file: "share.ts",
    grund: "bewachte Lesung: die abhängige Gast-Client-Prüfung darunter nennt sich, wenn die Lesung gelang; das catch meldet nur, warum sie nicht gelang" },
];

// was eine Datei an Namen trägt, die nur im Fehlerpfad stehen und keine Ausnahme sind — der Befund des Baum-Tests unten
const offenIn = (file: string, src: string): string[] => nurImFehlerpfad(src)
  .filter((g) => !AUSNAHMEN.some((a) => a.name === g.name && a.file === file)).map((g) => g.name);

describe("nurImFehlerpfad: der Scanner am alten und am neuen Stand von e2e/restart.ts", () => {
  // DIE FORM DES ALTEN STANDS (vor 2195cb8bc): ein Helfer auf dem Grün-Pfad gibt `bound agent readiness: ${name}` für
  // ganz andere Namen aus, und der Name probe-start stand nur im catch. Die leere Lücke `${}` hielt beide für einen Namen.
  const HELFER = `
  const reject = async (name: string, opts: BoundAgentWait): Promise<void> => {
    let correct = false;
    try { await waitForBoundAgent(opts); } catch (error) { correct = error instanceof BoundAgentError; }
    check(\`bound agent readiness: \${name}\`, correct, "");
  };
  await reject("an unbound occupant never completes", opts);`;
  const PROBE = (gruen: string) => `
async function probeStart(): Promise<void> {
  let started = false;
  try {
    await waitForBoundAgent(opts);
    started = true;${gruen}
    check("bound agent readiness: real restart separates HTTP 200/null from the same occupant alive", ok, "");
  } catch (error) {
    check(\`bound agent readiness: \${started ? "real restart observation" : "probe-start"}\`, false,
      error instanceof UntilTimeout ? error.message : String(error));
  }
}`;
  const ALT = HELFER + PROBE("");
  // DER NEUE STAND: der Name probe-start steht wörtlich auf dem Grün-Pfad
  const NEU = HELFER + PROBE(`\n    check("bound agent readiness: probe-start", true, JSON.stringify(bound));`);
  test("der alte Stand trägt probe-start nur im Fehlerpfad: gefunden — der Helfer mit \${name} deckt ihn nicht", () => {
    const gefunden = nurImFehlerpfad(ALT);
    expect(gefunden.map((g) => g.name).sort()).toEqual(["bound agent readiness: probe-start", "bound agent readiness: real restart observation"]);
    expect(offenIn("restart.ts", ALT)).toEqual(["bound agent readiness: probe-start"]);
  });
  test("der neue Stand nennt probe-start auf dem Grün-Pfad: nur die bewusste Ausnahme bleibt", () => {
    expect(nurImFehlerpfad(NEU).map((g) => g.name)).toEqual(["bound agent readiness: real restart observation"]);
    expect(offenIn("restart.ts", NEU)).toEqual([]);
  });
  const REPO = join(import.meta.dir, "..");
  const alt = Bun.spawnSync(["git", "-C", REPO, "show", "2195cb8bc^:e2e/restart.ts"], { stderr: "ignore" });
  test.skipIf(alt.exitCode !== 0)("die echte Datei vor 2195cb8bc: rot; die heutige e2e/restart.ts: grün", () => {
    expect(offenIn("restart.ts", alt.stdout.toString())).toEqual(["bound agent readiness: probe-start"]);
    expect(offenIn("restart.ts", readFileSync(join(E2E, "restart.ts"), "utf8"))).toEqual([]);
  });
  test("eine Vorlage über Literale sind ihre Namen; jede andere Lücke bleibt als ihr Ausdruck stehen", () => {
    expect(nameKeys("`a: ${x ? \"b\" : 'c'}`")).toEqual(["a: b", "a: c"]);
    expect(nameKeys("`a: ${x ? (y ? \"b\" : \"c\") : \"d\"} e`")).toEqual(["a: b e", "a: c e", "a: d e"]);
    expect(nameKeys("`a: ${name}`")).toEqual(["a: ${name}"]);
    expect(nameKeys("`a: ${x ? name : \"c\"}`")).toEqual(["a: ${x ? name : \"c\"}"]);
    expect(nameKeys("\"a  plain\\tname\"")).toEqual(["a plain name"]);
    expect(nameKeys("label")).toEqual(["label"]);
  });
  test("ein catch-Block und ein `.catch(…)`-Handler sind Fehlerpfad", () => {
    expect(nurImFehlerpfad(`try { x(); } catch (e) { check("plain catch name", false); }`).map((g) => g.name)).toEqual(["plain catch name"]);
    expect(nurImFehlerpfad(`void p.catch((e) => { check("only in the rejection handler", false, String(e)); });`).map((g) => g.name))
      .toEqual(["only in the rejection handler"]);
    expect(nurImFehlerpfad(`void p.catch((e) => undefined);\ncheck("after the handler", true);`)).toEqual([]);
  });
  test("der Leser bleibt im Takt: eine Division, ein Regex als zweites Argument, ein Regex mit \" in einer Vorlage", () => {
    const im = (vorher: string): string[] => nurImFehlerpfad(`${vorher}\ntry { x(); } catch (e) { check("hidden", false); }`).map((g) => g.name);
    expect(im("const r = ms / 1000;")).toEqual(["hidden"]);
    expect(im("check(\"a\", /x/.test(s));")).toEqual(["hidden"]);
    expect(im("check(\"b\", true, `deny=${/scope\" \\}, 403/.test(src)}`);")).toEqual(["hidden"]);
  });
  test("ein catch, das kein catch ist: `.catch(() => undefined)` bewaffnet keinen Block", () => {
    const code = `
function spins(): void {
  void last.catch(() => undefined);
  for (const harness of ["claude", "codex"] as const) {
    check(\`lane start: \${harness} keeps git clean\`, true);
  }
}`;
    expect(nurImFehlerpfad(code)).toEqual([]);
  });
  test("der Name, den eine Methode ausgibt (obj.check(…)), ist kein Aufruf der Prüfung", () => {
    expect(nurImFehlerpfad("const x = ctl.check(\"ein name\");")).toEqual([]);
  });
});

describe("der Baum: jeder Name, der nur im Fehlerpfad steht, ist eine bewusste Ausnahme", () => {
  const dateien = readdirSync(E2E).filter((f) => f.endsWith(".ts")).sort();
  test("der Scanner liest die Module und findet deren check(‑Stellen (Vorbedingung: mehr als tausend)", () => {
    const stellen = dateien.flatMap((f) => checkStellen(readFileSync(join(E2E, f), "utf8")));
    expect(stellen.length).toBeGreaterThan(1000);
    expect(stellen.every((s) => s.names.length > 0 && s.names.every((n) => n.length > 0))).toBe(true);
  });
  test("der Leser verliert in keiner Datei den Faden: ein Name, der am Ende nur im catch steht, wird überall gefunden", () => {
    const blind = dateien.filter((f) => !nurImFehlerpfad(`${readFileSync(join(E2E, f), "utf8")}\ntry { x(); } catch (e) { check("planted at the end", false); }\n`)
      .some((g) => g.name === "planted at the end"));
    expect(blind).toEqual([]);
  });
  test("jeder nur im Fehlerpfad stehende Name steht in der Ausnahmenliste — sonst rot", () => {
    const offen: string[] = [];
    for (const f of dateien) {
      const src = readFileSync(join(E2E, f), "utf8");
      for (const g of nurImFehlerpfad(src)) {
        const ausnahme = AUSNAHMEN.find((a) => a.name === g.name && a.file === f);
        if (!ausnahme) offen.push(`${f}:${g.line} — ${g.name.slice(0, 120)}`);
      }
    }
    expect(offen).toEqual([]);
  });
  test("jede Ausnahme ist echt: der Name steht genau in ihrer Datei und nur im Fehlerpfad — sonst rot", () => {
    const veraltet: string[] = [];
    for (const a of AUSNAHMEN) {
      const src = readFileSync(join(E2E, a.file), "utf8");
      if (!nurImFehlerpfad(src).some((g) => g.name === a.name)) veraltet.push(`${a.file} — ${a.name}`);
    }
    expect(veraltet).toEqual([]);
  });
  test("jede Ausnahme trägt einen Grund", () => {
    expect(AUSNAHMEN.every((a) => a.grund.trim().length > 20)).toBe(true);
  });
});
