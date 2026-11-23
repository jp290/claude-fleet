// DER NACHLAUF DER WACKLER (Richtung Schritt 1: nach zweimaligem Grün auf demselben Baum erfolgt die
// Landung). Ein roter Merge-Check fährt, was rot war, zweimal neu, auf demselben
// Kandidatenbaum und im selben Lauf des Helfers (ci/merge-check-run.sh). Sind beide Nachläufe grün, ist der Check grün, und das Urteil
// nennt jede solche Prüfung als Wackler: ein Defekt des Tests, der auf die Reparaturliste gehört, nie ein verstecktes Rot. Ein Rot in
// einem Nachlauf, und der Check bleibt rot wie heute.
//
// WAS NEU GEFAHREN WIRD: das Rot in der Gesellschaft, in der es rot war, nie allein.
//   · local      die Unit-Tests genau wie im Lauf (dieselbe Queue, dieselben Dateien, $RUN/unit-tests.cmd),
//                ohne pins, tsc und build. Rot in pins, tsc oder build ist kein Wackler.
//   · s<k>, a<k>, gate, review  der ganze Job, sein Befehl aus $RUN/<job>.cmd
// WARUM NICHT KLEINER (Prüfer Klein 6, 9.11.): ein Rot, das von seinen Nachbarn kommt — ein mock.module, process.env, globalThis oder
// ein Modul-Singleton aus einer anderen Datei, im e2e die Fixtures der früheren Module eines Shards —, ist auf diesem Baum bei jedem
// vollen Lauf rot und allein grün. Allein nachgefahren hieße es Wackler, und main bliebe nach dem Land rot, ohne dass ein Audit es
// sähe. DIE KOSTEN: je rotem Check ein Nachlauf je rotem Job, zwei davon nebeneinander, also etwa die Zeit eines Jobs (Shard oder Unit-Tests).
// KEINE SPERRE NACH VORGESCHICHTE: weil jeder Nachlauf die Gesellschaft des Rots hat, ist ein zweimal grüner Nachlauf schon der Beleg; eine Sperre
// für Prüfungen, die früher wackelten, hielte ein Land nach zweimaligem Grün auf, das die Person landen lassen will.
// KEIN NACHLAUF, und der Check bleibt rot, wenn ein roter Teil kein reines Test-Rot ist: ein Zeitlimit, ein anderer Exit als 1,
// ein Lauf, der vor seiner Schlusszeile starb oder Fehler außerhalb einer Prüfung hatte, mehr als MAX_PRUEFUNGEN rote Prüfungen,
// oder ein Teil meldete sich nicht. Install, Konflikt und Checkout enden vor den Teilen; sie erreichen diese Datei nie.
// Gefahren wird nur, wenn JEDER rote Teil nachlaufen kann — sonst bliebe der Check ohnehin rot, und die Nachläufe kosteten nur Zeit.
//
// Diese Datei gehört dem Kandidaten wie ci/unit-tests.ts: der Runner lädt sie in dessen Baum (`bun ci/wackler.ts plan|urteil <RUN>`),
// darum keine Imports außer node:. Das Urteil über den Check fällt in ci/merge-check.ts des prüfenden Checkouts (nachlaufUrteilOf):
// er liest die `job`-Zeilen der Nachläufe, die der Runner selbst schreibt, und verlangt für jede rote Prüfung grün in beiden.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAX_PRUEFUNGEN = 10;

export type Art = "bun" | "e2e";
export interface Rot { art: Art; keys: string[] }

// `FAIL  <name>  (<detail>)` und `PASS  <name>  (<detail>)` (e2e/harness.ts#check): der Name endet vor dem ersten „  (“.
// Beide Seiten werden gleich geschnitten, also findet ein Name, der selbst „  (“ trägt, sich trotzdem wieder.
const e2eName = (rest: string): string => {
  const i = rest.indexOf("  (");
  return (i >= 0 ? rest.slice(0, i) : rest).trim();
};
// `(fail) <describe> > <test> [12.34ms]` von bun test, ohne die Zeit
const bunName = (rest: string): string => rest.replace(/\s+\[[^\]]*\]\s*$/, "").trim();

const lines = (log: string): string[] => log.split("\n");
// bun test names each red test twice: in the run, and again in the block „N tests failed:“ before the counts at the end of its process
// (merge check 1110064304, bun 1.4.2: one red, two `(fail)` lines, ` 1 fail`). The block repeats; only the run counts.
const ohneSchlussblock = (log: string): string[] => {
  let imBlock = false;
  return lines(log).filter((l) => {
    if (/^\d+ tests? failed:$/.test(l)) { imBlock = true; return false; }
    if (imBlock && l.startsWith("(fail) ")) return false;
    imBlock = false;
    return true;
  });
};

// die roten Prüfungen eines bun-test-Logs — oder warum es kein reines Test-Rot ist
export function bunRotOf(log: string): Rot | { kein: string } {
  const keys = ohneSchlussblock(log).map((l) => /^\(fail\) (.*)$/.exec(l)).filter((m) => !!m).map((m) => bunName(m![1]!));
  if (!keys.length) return { kein: "rot ohne eine rote Prüfung von bun test (pins, tsc oder build)" };
  const banner = log.match(/^bun test v\S+/gm)?.length ?? 0;
  const ran = log.match(/^Ran \d+ tests? across \d+ files?\./gm)?.length ?? 0;
  if (banner !== ran) return { kein: `ein Lauf von bun test endete ohne seine Schlusszeile (${banner} gestartet, ${ran} beendet)` };
  const failSum = [...log.matchAll(/^ (\d+) fail$/gm)].reduce((s, m) => s + Number(m[1]), 0);
  const errors = [...log.matchAll(/^ (\d+) errors?$/gm)].reduce((s, m) => s + Number(m[1]), 0);
  if (errors) return { kein: `${errors} Fehler außerhalb einer Prüfung` };
  if (failSum !== keys.length) return { kein: `bun test zählt ${failSum} rote, das Log nennt ${keys.length}` };
  return { art: "bun", keys: [...new Set(keys)] };
}

// die roten Prüfungen eines e2e-Logs (fleet-e2e*.ts)
export function e2eRotOf(log: string): Rot | { kein: string } {
  const keys = lines(log).filter((l) => l.startsWith("FAIL  ")).map((l) => e2eName(l.slice(6)));
  if (!keys.length) return { kein: "rot ohne eine FAIL-Zeile" };
  const tails = [...log.matchAll(/^(\d+) FAILURES$/gm)].reduce((s, m) => s + Number(m[1]), 0);
  if (tails !== keys.length) return { kein: `die Suite endete nicht mit ihrer Zählung (${tails} gezählt, ${keys.length} FAIL-Zeilen)` };
  return { art: "e2e", keys: [...new Set(keys)] };
}

interface JobLine { name: string; rc: number; ms: number; limitMs?: number }
export function jobLinesOf(text: string): JobLine[] {
  return [...text.matchAll(/^job (\S+) rc=(\d+) ms=(\d+)(?: limit=(\d+))?$/gm)].map((m) =>
    ({ name: m[1]!, rc: Number(m[2]), ms: Number(m[3]), ...(m[4] ? { limitMs: Number(m[4]) } : {}) }));
}

// ein roter Job: was nachläuft, oder warum er es nicht kann
export function rotDesJobs(job: JobLine, log: string): Rot | { kein: string } {
  if (job.rc === 124 || (job.rc === 137 && job.limitMs && job.ms >= job.limitMs)) return { kein: "Zeitlimit" };
  if (job.rc !== 1) return { kein: `Exit ${job.rc}, kein Test-Rot` };
  if (job.name === "local") return bunRotOf(log);
  if (/^[sa]\d+$/.test(job.name) || job.name === "gate" || job.name === "review") return e2eRotOf(log);
  return { kein: `unbekannter Teil ${job.name}` };
}

// bun 1.4.4 druckt unter CLAUDECODE, AGENT oder REPL_ID keine `(pass)`-Zeilen (gemessen; CURSOR_AGENT, GEMINI_CLI, OPENCODE,
// CODEX_SANDBOX und CI lassen sie stehen), und ohne sie ist ein Grün nicht zu belegen: eine Prüfung, die gar nicht lief, ist nie grün
export const OHNE_AGENTEN_STILLE = "unset CLAUDECODE AGENT REPL_ID";

// der Befehl eines Nachlaufs: die Unit-Tests, wie sie im Lauf liefen, oder der ganze Job
export function nachlaufBefehl(rot: Rot, unitTests: string, original: string): string {
  return rot.art === "bun" ? `${OHNE_AGENTEN_STILLE}\n${unitTests}` : original;
}

export function zielText(rot: Rot): string {
  return rot.art === "bun" ? "die Unit-Tests wie im Lauf" : "der ganze Job";
}

// was eine Prüfung in einem Nachlauf war: grün nur, wenn sie lief und keine ihrer Zeilen rot ist
export type Zustand = "grün" | "rot" | "fehlt";
export function zustandIn(art: Art, key: string, log: string): Zustand {
  let pass = false;
  for (const l of lines(log)) {
    if (art === "bun") {
      const m = /^\((pass|fail)\) (.*)$/.exec(l);
      if (!m || bunName(m[2]!) !== key) continue;
      if (m[1] === "fail") return "rot";
      pass = true;
    } else {
      if (l.startsWith("FAIL  ") && e2eName(l.slice(6)) === key) return "rot";
      if (l.startsWith("PASS  ") && e2eName(l.slice(6)) === key) pass = true;
    }
  }
  return pass ? "grün" : "fehlt";
}

// DER PLAN: je rotem Job eine Zeile `wackler <job> nachlauf <ziel>` und $RUN/w/<job>.sh, $RUN/w/plan (`<job> <sekunden>` je Zeile).
// Kann ein roter Job nicht nachlaufen, schreibt er nichts davon und nennt jeden Grund als `wackler kein — <job>: <grund>`.
export function plan(run: string): string[] {
  const jobs = jobLinesOf(readFileSync(join(run, "jobs"), "utf8"));
  const red = jobs.filter((j) => j.rc !== 0);
  const out: string[] = [];
  const geplant: { job: JobLine; rot: Rot }[] = [];
  for (const job of red) {
    const log = existsSync(join(run, `${job.name}.log`)) ? readFileSync(join(run, `${job.name}.log`), "utf8") : "";
    const r = rotDesJobs(job, log);
    if ("kein" in r) out.push(`wackler kein — ${job.name}: ${r.kein}`);
    else geplant.push({ job, rot: r });
  }
  const anzahl = geplant.reduce((s, g) => s + g.rot.keys.length, 0);
  if (!out.length && anzahl > MAX_PRUEFUNGEN) out.push(`wackler kein — ${anzahl} rote Prüfungen, mehr als ein Nachlauf prüft (${MAX_PRUEFUNGEN})`);
  if (out.length || !geplant.length) return out;
  mkdirSync(join(run, "w"), { recursive: true });
  const zeilen: string[] = [];
  for (const { job, rot } of geplant) {
    const lies = (f: string): string => existsSync(join(run, f)) ? readFileSync(join(run, f), "utf8").trim() : "";
    const unitTests = lies("unit-tests.cmd"), original = lies(`${job.name}.cmd`);
    if (rot.art === "bun" && !unitTests) return [`wackler kein — ${job.name}: der Befehl der Unit-Tests fehlt ($RUN/unit-tests.cmd)`];
    if (rot.art === "e2e" && !original) return [`wackler kein — ${job.name}: sein Befehl fehlt ($RUN/${job.name}.cmd)`];
    writeFileSync(join(run, "w", `${job.name}.sh`), `${nachlaufBefehl(rot, unitTests, original)}\n`);
    writeFileSync(join(run, "w", `${job.name}.rot.json`), JSON.stringify(rot));
    zeilen.push(`${job.name} ${Math.round((job.limitMs ?? 900_000) / 1000)}`);
    out.push(`wackler ${job.name} nachlauf ${zielText(rot)}`);
  }
  writeFileSync(join(run, "w", "plan"), `${zeilen.join("\n")}\n`);
  return out;
}

// DAS ERGEBNIS: je roter Prüfung `wackler-pruefung <job> <zustand 1> <zustand 2> <prüfung>`
export function urteil(run: string): string[] {
  const out: string[] = [];
  const planText = existsSync(join(run, "w", "plan")) ? readFileSync(join(run, "w", "plan"), "utf8") : "";
  for (const zeile of planText.split("\n").filter(Boolean)) {
    const job = zeile.split(" ")[0]!;
    const rot = JSON.parse(readFileSync(join(run, "w", `${job}.rot.json`), "utf8")) as Rot;
    const logs = [1, 2].map((t) => {
      const f = join(run, "w", `${job}-${t}.log`);
      return existsSync(f) ? readFileSync(f, "utf8") : "";
    });
    for (const key of rot.keys)
      out.push(`wackler-pruefung ${job} ${zustandIn(rot.art, key, logs[0]!)} ${zustandIn(rot.art, key, logs[1]!)} ${key.replaceAll("\n", " ")}`);
  }
  return out;
}

// DAS URTEIL über den Check, aus der Ausgabe des Runners (ci/merge-check.ts ruft es). Die `job`-Zeilen der Nachläufe schreibt der
// Runner selbst als `wackler-lauf <job> <1|2> rc=<rc> ms=<ms>`; die Zustände der Prüfungen kommen aus urteil() oben.
export interface NachlaufUrteil {
  // grün: jeder rote Teil lief zweimal grün nach, jede seiner roten Prüfungen war in beiden grün
  gruen: boolean;
  // die Wackler, `<job>: <prüfung>` — bei grün die Liste für die Reparatur
  wackler: string[];
  // warum es rot bleibt, ein Satz; leer bei grün
  grund: string;
  // die Nachläufe, wie sie liefen
  laeufe: { job: string; lauf: number; rc: number; ms: number }[];
  ms: number;
}
export function nachlaufUrteilOf(out: string): NachlaufUrteil | null {
  const red = jobLinesOf(out).filter((j) => j.rc !== 0);
  const planned = [...out.matchAll(/^wackler (\S+) nachlauf (.*)$/gm)].map((m) => m[1]!);
  const kein = [...out.matchAll(/^wackler kein — (.*)$/gm)].map((m) => m[1]!.trim());
  if (!red.length || (!planned.length && !kein.length)) return null;
  const laeufe = [...out.matchAll(/^wackler-lauf (\S+) ([12]) rc=(\d+) ms=(\d+)/gm)]
    .map((m) => ({ job: m[1]!, lauf: Number(m[2]), rc: Number(m[3]), ms: Number(m[4]) }));
  const pruef = [...out.matchAll(/^wackler-pruefung (\S+) (\S+) (\S+) (.*)$/gm)].map((m) => ({ job: m[1]!, z: [m[2]!, m[3]!], key: m[4]!.trim() }));
  const ms = Math.max(0, ...laeufe.map((l) => l.ms));
  const rot = (grund: string): NachlaufUrteil => ({ gruen: false, wackler: [], grund, laeufe, ms });
  if (kein.length) return rot(`kein Nachlauf: ${kein.join("; ")}`);
  for (const job of red) {
    if (!planned.includes(job.name)) return rot(`kein Nachlauf für ${job.name}`);
    for (const t of [1, 2]) {
      const l = laeufe.find((x) => x.job === job.name && x.lauf === t);
      if (!l) return rot(`${job.name}: der ${t}. Nachlauf meldete sich nicht`);
      if (l.rc !== 0) {
        const p = pruef.find((x) => x.job === job.name && x.z[t - 1] !== "grün");
        return rot(`${job.name}: im ${t}. Nachlauf rot (rc=${l.rc})${p ? ` — ${p.key} ${p.z[t - 1]}` : ""}`);
      }
    }
    const mine = pruef.filter((x) => x.job === job.name);
    if (!mine.length) return rot(`${job.name}: keine rote Prüfung im Nachlauf belegt`);
    const offen = mine.find((x) => x.z.some((z) => z !== "grün"));
    if (offen) {
      // EIN GRÜNER NACHLAUF, DER DEN NAMEN NIRGENDS TRÄGT, ist kein fehlt/fehlt: beide Läufe enden grün (rc 0,
      // die Suite zählt null Rote) und der Test gibt seinen Namen nur im Fehlerpfad aus — der Strukturfehler
      // des Tests vom 22.11. (e2e/restart.ts vor 2195cb8bc), beim Wort genannt statt als fehlende Prüfung gelesen.
      const namenlos = offen.z[0] === "fehlt" && offen.z[1] === "fehlt"
        && [1, 2].every((t) => laeufe.find((x) => x.job === job.name && x.lauf === t)?.rc === 0);
      return rot(namenlos
        ? `${job.name}: beide Nachläufe enden grün und tragen „${offen.key}“ nirgends — der Test gibt seinen Namen nur im Fehlerpfad aus, ein Strukturfehler des Tests`
        : `${job.name}: ${offen.key} im Nachlauf ${offen.z.join("/")}`);
    }
  }
  return { gruen: true, wackler: pruef.filter((p) => red.some((j) => j.name === p.job)).map((p) => `${p.job}: ${p.key}`), grund: "", laeufe, ms };
}

if (import.meta.main) {
  const [cmd, run] = process.argv.slice(2);
  if (!run || (cmd !== "plan" && cmd !== "urteil")) { console.error("bun ci/wackler.ts plan|urteil <RUN>"); process.exit(2); }
  for (const l of cmd === "plan" ? plan(run) : urteil(run)) console.log(l);
}
