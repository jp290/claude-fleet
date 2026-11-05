// DIE UNIT-TESTS DES MERGE-CHECKS: ein fester Mindestsatz (./ci, ./server) UND die Pfade von `package.json` „test“. Der Check zählte
// früher nur ci und server und ließ ./src und ./session-blocks.test.ts weg: ein Rot in src/*.test.ts landete ungesehen. Das
// Skript gehört dem Kandidaten, also darf es den Check erweitern, nie verengen: ein Skript, das nur './server' nennt, fährt
// trotzdem ./ci. Ein Skript, das diese Datei nicht sicher liest (kein `bun test ./pfad …`: Flag, Glob, Pfad ohne ./, Kette),
// ist ROT mit Grund — nie still der Standard, nie „na“. Ein genannter Pfad ohne Tests im Baum fällt weg (ein Kandidat darf
// Tests löschen); „na“ gibt es nur, wenn auch ci und server keine haben. Keine Imports außer node: — `ci/merge-check-run.sh`
// lädt diese Datei im Baum des Kandidaten.
//
// ZWEI PROZESSE (5.11.): die Unit-Tests waren mit 1686 s der längste Teil eines Checks, die Audit-Shards brauchen 19 min. Abwechselnd nach
// Namen geteilt ergeben die 192 Dateien gemessen 743 s und 770 s, ganz ohne Gewichte. Beide Teile laufen im selben Job `local`, so bleiben
// seine Zeile und seine `fail`-Zeilen, wie sie sind: Jeder Teil schreibt in eine eigene Datei, und nach dem Ende stehen beide im Log des Jobs.
// Weil diese Datei dem Kandidaten gehört, fährt schon der Check, der die Teilung bringt, in zwei Prozessen.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const FIXED_PATHS = ["./ci", "./server"];

// was `bun test` selbst als Testdatei nimmt: Eine Datei, die hier fehlte, liefe mit der Teilung still nicht mehr mit
const TEST_FILE = /(\.test|_test|\.spec|_spec)\.[cm]?[jt]sx?$/;
// darunter lohnt die Teilung nicht, ein Prozess wie vorher
const SPLIT_FROM = 20;

// die Testdateien unter einem Pfad, relativ zum Baum und in fester Reihenfolge
const testFiles = (tree: string, path: string): string[] => {
  const st = statSync(join(tree, path), { throwIfNoEntry: false });
  if (!st) return [];
  if (st.isFile()) return TEST_FILE.test(path) ? [path] : [];
  return readdirSync(join(tree, path), { withFileTypes: true })
    .filter((e) => e.name !== "node_modules")
    .map((e) => e.name)
    .sort()
    .flatMap((name) => testFiles(tree, `${path}/${name}`));
};

const quoted = (file: string): string => `'${file.replaceAll("'", `'\\''`)}'`;

// beide Teile im selben Job: rot, wenn einer rot ist, und im Log erst der eine, dann der andere, nie ineinander
const twoProcesses = (files: string[]): string => {
  const part = (k: number): string => files.filter((_, i) => i % 2 === k).map(quoted).join(" ");
  return `{ bun test ${part(0)} > "$TMPDIR/unit-1.log" 2>&1 & p=$!; bun test ${part(1)} > "$TMPDIR/unit-2.log" 2>&1; b=$?; wait $p; a=$?; `
    + `cat "$TMPDIR/unit-1.log" "$TMPDIR/unit-2.log"; [ $a -eq 0 ] && [ $b -eq 0 ]; }`;
};

// die Pfade des Skripts, oder der Grund, warum es nicht zu lesen ist
export function scriptPaths(tree: string): { paths: string[] } | { error: string } {
  let script: unknown;
  try { script = JSON.parse(readFileSync(join(tree, "package.json"), "utf8")).scripts?.test; } catch (e) {
    return { error: `package.json ist nicht lesbar (${e instanceof Error ? e.message : String(e)})` };
  }
  if (typeof script !== "string" || script.trim() === "") return { error: "package.json hat kein Skript „test“" };
  const m = /^bun test((?:\s+\.\/[A-Za-z0-9._\/-]+)+)\s*$/.exec(script.trim());
  if (!m) return { error: `das Skript „test“ (${script.trim().slice(0, 120)}) ist nicht von der Form \`bun test ./pfad …\` ohne Flag, Glob oder Kette` };
  const paths = m[1]!.trim().split(/\s+/);
  const escaping = paths.find((p) => p.split("/").includes(".."));
  return escaping ? { error: `das Skript „test“ nennt einen Pfad mit „..“ (${escaping})` } : { paths };
}

export function unitTestCommand(tree: string): { cmd: string; na: string | null; error: string | null } {
  const read = scriptPaths(tree);
  if ("error" in read) return { cmd: "", na: null, error: read.error };
  const paths = [...new Set([...FIXED_PATHS, ...read.paths])].filter((p) => testFiles(tree, p).length > 0);
  const files = [...new Set(paths.flatMap((p) => testFiles(tree, p)))];
  return paths.length
    ? { cmd: files.length >= SPLIT_FROM ? twoProcesses(files) : `bun test ${paths.join(" ")}`, na: null, error: null }
    : { cmd: "true", na: "der Kandidat hat keine Tests in ci, server und den Pfaden von package.json „test“", error: null };
}
