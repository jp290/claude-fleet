// DIE UNIT-TESTS DES MERGE-CHECKS: ein fester Mindestsatz (./ci, ./server) UND die Pfade von `package.json` „test“. Der Check zählte
// früher nur ci und server und ließ ./src und ./session-blocks.test.ts weg: ein Rot in src/*.test.ts landete ungesehen. Das
// Skript gehört dem Kandidaten, also darf es den Check erweitern, nie verengen: ein Skript, das nur './server' nennt, fährt
// trotzdem ./ci. Ein Skript, das diese Datei nicht sicher liest (kein `bun test ./pfad …`: Flag, Glob, Pfad ohne ./, Kette),
// ist ROT mit Grund — nie still der Standard, nie „na“. Ein genannter Pfad ohne Tests im Baum fällt weg (ein Kandidat darf
// Tests löschen); „na“ gibt es nur, wenn auch ci und server keine haben. Keine Imports außer node: — `ci/merge-check-run.sh`
// lädt diese Datei im Baum des Kandidaten.
//
// VIER ARBEITER MIT ARBEITSQUEUE (21.11.): die Unit-Tests sind der kritische Weg jedes Checks — `local` (damals pins, tsc, build,
// Tests) lag bei Median 1825 s, ein Check ohne große Units wartete trotzdem 1837 s auf es (Messung Mac, 21.11., 91 Checks,
// _material/messung.md). Seit dem 5.11. liefen sie in zwei Prozessen im Namenswechsel; das teilt die Summe der Zeiten nur,
// wenn die Namen gleich schwere Dateien tragen — 273 Dateien, davon 89 mit dem branches-testkit, sind es nicht. Darum zieht
// jetzt jeder von vier Arbeitern die nächste Datei aus einer gemeinsamen Liste, je Datei ein eigener `bun test`-Aufruf, das
// atomare mkdir übernimmt die Ansprüche: die Wandzeit nähert sich der Summe geteilt durch vier plus dem längsten einzelnen
// Test, ohne Gewichte, die veralten. Der Prozessstart je Datei kostet unter einer halben Minute über alle 273, über vier
// Arbeiter also wenige Sekunden Wandzeit.
//
// JEDE DATEI IN EIGENEM PROZESS heißt auch: kein Zustand läuft von einer Datei in die nächste — globalThis, process.env,
// mock.module (gemessen 21.11.: ein in Datei a gesetztes globalThis war b in demselben `bun test`-Prozess sichtbar). Vor dem
// 5.11. lief alles in einem Prozess, seitdem zwei nach Namen; wer auf den Zustand eines Nachbarn baute, hing an der
// Reihenfolge. Der Nachlauf der Wackler (ci/wackler.ts) fährt genau diesen Befehl noch zweimal — dieselbe Gesellschaft,
// also bleibt der Vergleich ehrlich: zweimal grün ist der Beleg, ein Rot dabei bleibt rot.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const FIXED_PATHS = ["./ci", "./server"];

// was `bun test` selbst als Testdatei nimmt: Eine Datei, die hier fehlte, lief mit der Teilung still nicht mehr mit
export const TEST_FILE = /(\.test|_test|\.spec|_spec)\.[cm]?[jt]sx?$/;
// darunter lohnt die Queue nicht, ein Prozess wie vorher
const SPLIT_FROM = 20;
// die Arbeiter der Queue. Vier, nicht mehr: je Arbeiter ein bun-Prozess und, hinter einem Testkit-Test, je Leben ein
// Server-Prozess — der Helfer fährt daneben die Audit-Shards, und der Workhorse hat 7 GB. Vor dem 5.11. war es ein
// Prozess, seither zwei; vier sind der nächste Schritt, den die Messung trägt (Summe ≈ 3320 s CPU, Messung 21.11.).
const WORKERS = 4;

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

// DIE QUEUE: vier Arbeiter ziehen die nächste unvergebene Datei, jeder rote Test wird notiert, keiner bricht den
// Arbeiter ab (wie im einen und zwei-Prozess-Lauf laufen auch bei Rot alle Dateien). Das Log bleibt das des Jobs:
// nach dem Ende stehen alle vier Teile hintereinander, `bun test` nennt je Aufruf seine Banner- und Schlusszeile,
// woran ci/wackler.ts#bunRotOf ein Rot der Prüfungen von einem Absturz unterscheidet.
const queueCmd = (files: string[]): string => {
  const workers = Array.from({ length: WORKERS }, (_, k) => k + 1);
  const spawn = workers.map((w) => `worker ${w} & p${w}=$!`).join("; ");
  const wait = workers.map((w) => `wait "$p${w}"; a${w}=$?`).join("; ");
  // letzte Zeile und damit Exit des Befehls: grün nur, wenn jeder Arbeiter ohne roten Test endete
  const green = workers.map((w) => `[ "$a${w}" -eq 0 ]`).join(" && ");
  const logs = workers.map((w) => `"$P"/${w}.log`).join(" ");
  // In geschweiften Klammern, damit der Befehl als Ganzes hinter einem `&&` stehen kann (bis zum 23.11. stand er in local
  // hinter `pins && tsc && build &&`): ohne sie hinge nur die erste Zeile am `&&`, und ein Rot davor liefe mit grünen Tests als grün durch.
  // n steht als Zahl im Befehl; am Ende muss jede der n Dateien gelaufen sein, sonst ist der Job rot: ein mkdir,
  // das an voller Platte scheitert, oder eine unvollständige Queue-Datei überspringt sonst still eine Datei.
  return `{ unset CLAUDECODE AGENT REPL_ID
Q="$TMPDIR/unit-files"; C="$TMPDIR/unit-claims"; P="$TMPDIR/unit-parts"; rm -rf "$C" "$P"; mkdir -p "$C" "$P"; : > "$Q"; : > "$P/ran"
for f in ${files.map(quoted).join(" ")}; do printf '%s\\n' "$f" >> "$Q"; done
n=${files.length}
worker() { w=$1; o="$P/$w.log"; : > "$o"; red=0; i=0
  while [ "$i" -lt "$n" ]; do
    while [ "$i" -lt "$n" ] && ! mkdir "$C/$i" 2>/dev/null; do i=$(( i + 1 )); done
    [ "$i" -lt "$n" ] || break
    f=$(sed -n "$(( i + 1 ))p" "$Q"); i=$(( i + 1 ))
    [ -n "$f" ] || { echo "unit queue: entry $i is missing from $Q" >> "$o"; red=1; continue; }
    bun test "$f" >> "$o" 2>&1 || red=1
    printf '%s\\n' "$f" >> "$P/ran"
  done
  [ "$red" -eq 0 ] || exit 1; }
${spawn}
${wait}
cat ${logs}
ran=$(( $(wc -l < "$P/ran") + 0 ))
[ "$ran" -eq "$n" ] || echo "unit queue: $ran of $n test files ran; the others were never claimed (mkdir or the queue file failed)"
${green} && [ "$ran" -eq "$n" ]; }`;
};

// die Pfade des Skripts, oder der Grund, warum es nicht zu lesen ist
export function scriptPaths(tree: string): { paths: string[] } | { error: string } {
  let script: unknown;
  try { script = JSON.parse(readFileSync(join(tree, "package.json"), "utf8")).scripts?.test; } catch (e) {
    return { error: `package.json ist nicht lesbar (${e instanceof Error ? e.message : String(e)})` };
  }
  if (typeof script !== "string" || script.trim() === "") return { error: `package.json hat kein Skript „test“` };
  const m = /^bun test((?:\s+\.\/[A-Za-z0-9._\/-]+)+)\s*$/.exec(script.trim());
  if (!m) return { error: `das Skript „test“ (${script.trim().slice(0, 120)}) ist nicht von der Form \`bun test ./pfad …\` ohne Flag, Glob oder Kette` };
  const paths = m[1]!.trim().split(/\s+/);
  const escaping = paths.find((p) => p.split("/").includes(".."));
  return escaping ? { error: `das Skript „test“ nennt einen Pfad mit „..“ (${escaping})` } : { paths };
}

// die Pfade, die laufen, und ihre Testdateien: was der Befehl unten fährt, und was ci/merge-check.test.ts mit den getrackten
// Testdateien des Baums vergleicht (eine Datei außerhalb dieser Pfade lief bis zum 27.11. still nirgends: tools/*.test.ts)
export function unitTestFiles(tree: string): { paths: string[]; files: string[] } | { error: string } {
  const read = scriptPaths(tree);
  if ("error" in read) return read;
  const paths = [...new Set([...FIXED_PATHS, ...read.paths])].filter((p) => testFiles(tree, p).length > 0);
  return { paths, files: [...new Set(paths.flatMap((p) => testFiles(tree, p)))] };
}

export function unitTestCommand(tree: string): { cmd: string; na: string | null; error: string | null } {
  const set = unitTestFiles(tree);
  if ("error" in set) return { cmd: "", na: null, error: set.error };
  const { paths, files } = set;
  return paths.length
    ? { cmd: files.length >= SPLIT_FROM ? queueCmd(files) : `bun test ${paths.join(" ")}`, na: null, error: null }
    : { cmd: "true", na: "der Kandidat hat keine Tests in ci, server und den Pfaden von package.json „test“", error: null };
}
