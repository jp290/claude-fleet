// AN agy SEAT THAT FELL OUT OF AUTO (2.12.2026, the Mac). The Google login of the agy seats changed twice that
// day. Each time agy set every RUNNING seat back from its auto mode to its default mode, where it asks before each command;
// the lead on slot 7 stood at such questions for hours and nothing said why. agy sets auto by itself only once, at its start
// ("SetCycleMode called: auto" after its first login); after a new login it stays in default.
//
// THE SENSOR IS agy'S OWN LOG, not the pane (maengel 448 keeps the pane as the sensor for what agy PAINTS): in default mode
// agy's footer only LACKS the word "auto" (server/composer-agy.test.ts, measured 22.11.), so a pane read would need a memory of
// "it was auto once" that a server restart loses, and it could not tell agy's reset from the person's own choice. The log
// holds both, for the whole life of the process. What it shows goes the one way every other stand goes
// (src/stehen.ts, the kind `modus`; server.ts#tickWarteHinweis): one sentence on the board, the opener told once.
//
// MEASURED 2.12.2026 in the person's own ~/.gemini/antigravity-cli/log (read only; 55 logs, three resets):
//   - one log per agy process, `cli-<YYYYMMDD>_<HHMMSS>.log`, lines in glog form `I1202 15:55:58.073764    8355 manager.go:1801] …`
//     (local time, no year).
//   - every mode change is one line `… manager.go:1801] SetCycleMode called: <mode>`, the mode one of `auto`, `accept-edits`,
//     `plan` or NOTHING for default. A start writes `auto` once.
//   - AGY'S RESET goes from auto STRAIGHT to nothing (three of three, each within the same second as `Logging out current
//     user` or `You are not logged into Antigravity`). THE PERSON'S OWN shift+tab walks one ring, nothing → accept-edits →
//     auto → plan → nothing (two full rounds measured), so by hand nothing only ever follows `plan`. That is the whole
//     reading: fallen = the newest mode line says nothing and the one before it said auto. A seat that never was in auto, one
//     the person walked to default by hand, and one that is back in auto (by hand: accept-edits, then auto) are not fallen.
//   - WHICH LOG IS THE SEAT'S: the live agy holds its own log open FOR WRITING, on its fds 1 and 2 (lsof's access field `w`,
//     measured at four live agy: one log written per process, none written by two). It holds more logs than its own, though:
//     every older agy also holds the log of the YOUNGEST agy on the machine open for reading (measured: the newest log had
//     its writer and three readers), so "the log this process holds" names two for every seat but the youngest. The seat's
//     log is therefore the one log in agy's log folder that a process of THIS pane's own tree holds open for writing, as it
//     holds its conversation's presence lock (server/agy-gespraech.ts#sitzProzess); none or two written — nothing is read,
//     never the newest by time. A restart of agy in the same pane is a new process and a new log.
//   - ONE NOTICE PER FALL: a fall is known by its stamp in the log. The stand's episode ends and begins again when another
//     stand takes its place for a while (a provider error) or the log is not found for two askings, so the watch itself
//     remembers which falls of this occupant were told (`merken`); a server restart forgets it and tells a standing fall once more.
// A SINGLE shift+tab after a fall (nothing → accept-edits) ends the stand though the seat is not in auto: someone stood in
// the pane and chose, and what a hand chooses is not agy's reset.
// NOT MEASURED: whether the pane's footer drops its "auto" at once after a reset (no seat was in that state when this was
// built), so the footer is no second witness here. A few log lines carry raw text of a command (26 of ~8000 lines on 2.12.),
// so a command an agent writes could forge a mode line: the worst is one false notice or one hidden fall, never an act —
// Fleet presses nothing on this reading.
import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { lsofLauf } from "./agy-gespraech";

export interface AgyModusStand { modus: string | null; fallStempel: string | null; rest: string; ueberlang: boolean }
export const AGY_MODUS_LEER: AgyModusStand = { modus: null, fallStempel: null, rest: "", ueberlang: false };
// the file and its line number are agy's own and move with its version: the words are what is read
const MODUS_ZEILE_RE = /^[IWEF](\d{4} \d{2}:\d{2}:\d{2})\.\d+ +\d+ [\w.-]+:\d+\] SetCycleMode called:[ \t]*(\S*)[ \t]*$/;
// a mode line is under 100 bytes; a longer unfinished line is something else and is skipped to its end, never cut and re-read
const REST_MAX = 4096;

/** the log's next piece folded into what is known: the newest mode and, while it holds, the stamp of agy's reset out of auto */
export function agyModusLesen(stand: AgyModusStand, text: string): AgyModusStand {
  let { modus, fallStempel, ueberlang } = stand;
  let stueck = stand.rest + text;
  if (ueberlang) {
    const ende = stueck.indexOf("\n");
    if (ende < 0) return { modus, fallStempel, rest: "", ueberlang: true };
    stueck = stueck.slice(ende + 1);
    ueberlang = false;
  }
  const zeilen = stueck.split("\n");
  let rest = zeilen.pop() ?? "";
  for (const zeile of zeilen) {
    const m = MODUS_ZEILE_RE.exec(zeile.endsWith("\r") ? zeile.slice(0, -1) : zeile);
    if (!m) continue;
    const wert = m[2]!;
    // nothing after nothing (a second change of account while it is still in default) leaves the fall standing
    if (wert !== "" || modus !== "") fallStempel = wert === "" && modus === "auto" ? m[1]! : null;
    modus = wert;
  }
  if (rest.length > REST_MAX) { rest = ""; ueberlang = true; }
  return { modus, fallStempel, rest, ueberlang };
}

/** agy's stamp (`MMDD HH:MM:SS`, agy's local time, no year) as a time: this year's such moment, or last year's for a stamp
 *  of a later month (a December line read in January). null when that lies ahead of `now` — then agy's clock is not the
 *  server's (another time zone in the pane), and the caller counts from its own first look instead of naming a wrong time */
export function agyStempelZeit(stempel: string, now: number): number | null {
  const m = /^(\d{2})(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(stempel);
  if (!m) return null;
  const [mo, tag, h, min, sek] = m.slice(1).map(Number) as [number, number, number, number, number];
  const heute = new Date(now);
  const d = new Date(heute.getFullYear() - (mo - 1 > heute.getMonth() ? 1 : 0), mo - 1, tag, h, min, sek);
  // a stamp that names no real day (0231) rolls over into another month: no time
  if (d.getMonth() !== mo - 1 || d.getDate() !== tag) return null;
  // a minute of slack: the stamp is cut to the second, and two clocks on one machine are one clock
  return d.getTime() <= now + 60_000 ? Math.min(d.getTime(), now) : null;
}

const LOG_NAME_RE = /^cli-\d{8}_\d{6}\.log$/;
export interface OffeneDatei { pfad: string; schreibend: boolean }
/** the files these processes hold open and whether for writing, or null when lsof gave no answer (it did not start, hung, or ended oddly) */
export async function lsofOffene(pids: ReadonlySet<number>): Promise<OffeneDatei[] | null> {
  const lauf = await lsofLauf(["-a", "-p", [...pids].join(","), "-Fan"]);
  if (!lauf) return null;
  // measured on macOS: 1 and no output when none of the processes lives; 0 with the list when at least one does
  if (lauf.rc !== 0) return lauf.rc === 1 && !lauf.out.trim() ? [] : null;
  // one set of lines per open file: `f<fd>`, `a<access>` (r, w, or u for both; a blank for what is no descriptor), `n<name>`
  const out: OffeneDatei[] = [];
  let zugriff = "";
  for (const z of lauf.out.split("\n")) {
    if (z.startsWith("f") || z.startsWith("p")) zugriff = "";
    else if (z.startsWith("a")) zugriff = z.slice(1).trim();
    else if (z.startsWith("n/")) out.push({ pfad: z.slice(1), schreibend: zugriff === "w" || zugriff === "u" });
  }
  return out;
}

/** the one agy log in `logDir` that is open for writing among these files — null when there is none or more than one */
export function agyLogUnter(offene: readonly OffeneDatei[], logDir: string): string | null {
  let dir: string;
  try { dir = realpathSync(logDir); } catch { return null; }
  const logs = new Set<string>();
  for (const { pfad, schreibend } of offene) {
    const schnitt = pfad.lastIndexOf("/");
    if (schreibend && pfad.slice(0, schnitt) === dir && LOG_NAME_RE.test(pfad.slice(schnitt + 1))) logs.add(pfad);
  }
  return logs.size === 1 ? [...logs][0]! : null;
}

// `um`: when it fell, by agy's own stamp where that can be placed, else the time of this look; `stempel` names the fall;
// `gesagt`: this fall of this occupant was told already (`merken`)
export interface AgyModusFall { um: number; stempel: string; gesagt: boolean }
interface Sitz { besetzung: string; next: number; datei: string | null; fehlt: number; ohneAntwort: number; gelesen: number; stand: AgyModusStand }
// how often the seat's log is asked for again (a restart of agy in the same pane is a new log), the same pace as the
// conversation binding (server.ts#AGY_BIND_EVERY_MS); between two askings only the known log's new bytes are read
const AGY_LOG_FRAGE_MS = 15_000;
// one look reads at most this much; a longer backlog (a first look at an old log) is caught up over the next looks, and
// until the end is reached nothing is said: a fall in the middle of the file may be long mended
const AGY_LOG_STUECK = 1024 * 1024;

/** THE WATCH, one per server: per slot the seat's log and how far it is read. `baum` names the pane's own processes
 *  (server.ts#paneBaumPids); `offene` and the clock can be fed (a test hands a log no real agy wrote). */
export function agyModusWache(dep: { baum: (slot: number) => Promise<ReadonlySet<number>>;
  offene?: (pids: ReadonlySet<number>) => Promise<OffeneDatei[] | null>; frageMs?: number; uhr?: () => number }): {
  schauen: (o: { slot: number; besetzung: string; logDir: string }) => Promise<AgyModusFall | null>;
  merken: (o: { slot: number; besetzung: string; stempel: string }) => void; vergessen: (slot: number) => void } {
  const sitze = new Map<number, Sitz>();
  // the falls that were told, per occupant: kept apart from the log's reading, which is dropped when the seat sleeps or its log changes
  const gesagt = new Map<number, { besetzung: string; stempel: Set<string> }>();
  const offene = dep.offene ?? lsofOffene, uhr = dep.uhr ?? Date.now, frageMs = dep.frageMs ?? AGY_LOG_FRAGE_MS;
  return {
    vergessen: (slot) => { sitze.delete(slot); },
    merken: (o) => {
      const g = gesagt.get(o.slot);
      if (g?.besetzung === o.besetzung) g.stempel.add(o.stempel);
      else gesagt.set(o.slot, { besetzung: o.besetzung, stempel: new Set([o.stempel]) });
    },
    /** null: not fallen, or nothing this reading can say (no log of its own, a log not read to its end) */
    async schauen(o) {
      let sitz = sitze.get(o.slot);
      if (!sitz || sitz.besetzung !== o.besetzung) {
        sitz = { besetzung: o.besetzung, next: 0, datei: null, fehlt: 0, ohneAntwort: 0, gelesen: 0, stand: AGY_MODUS_LEER };
        sitze.set(o.slot, sitz);
      }
      const now = uhr();
      if (now >= sitz.next) {
        sitz.next = now + frageMs;
        let datei: string | null | undefined;
        try {
          const pids = await dep.baum(o.slot);
          // a pane whose processes cannot be named and an lsof without an answer leave what is known
          const liste = pids.size ? await offene(pids) : null;
          datei = liste === null ? undefined : agyLogUnter(liste, o.logDir);
        } catch { datei = undefined; }
        if (sitze.get(o.slot) !== sitz) return null; // forgotten or re-occupied while the question ran
        // NO ANSWER IS NO RESULT (maengel 455): an lsof that ran out of its time on a loaded machine, or a pane whose processes could
        // not be named, is asked again at the next look (the next beat) rather than a whole pace later, which hid a fall for 15 s;
        // once only, so an lsof that keeps failing is not started on every beat
        if (datei === undefined) { if (sitz.ohneAntwort++ === 0) sitz.next = now; } else sitz.ohneAntwort = 0;
        // another log is taken at once (agy restarted in this pane); a known log is let go only when two askings in a row
        // find none, so one look at a process tree in motion does not end a stand and open it again as a new one
        if (datei === null && sitz.datei !== null && ++sitz.fehlt < 2) datei = undefined;
        if (datei !== undefined) {
          sitz.fehlt = 0;
          if (datei !== sitz.datei) { sitz.datei = datei; sitz.gelesen = 0; sitz.stand = AGY_MODUS_LEER; }
        }
      }
      if (!sitz.datei) return null;
      let fd: number | null = null;
      try {
        const size = statSync(sitz.datei).size;
        if (size < sitz.gelesen) { sitz.gelesen = 0; sitz.stand = AGY_MODUS_LEER; } // not the file that was read: from its start
        if (size > sitz.gelesen) {
          const buf = Buffer.alloc(Math.min(size - sitz.gelesen, AGY_LOG_STUECK));
          fd = openSync(sitz.datei, "r");
          const n = readSync(fd, buf, 0, buf.length, sitz.gelesen);
          // latin1 keeps every byte one character, so a piece that ends inside a UTF-8 sequence loses nothing; a mode line is ASCII
          sitz.stand = agyModusLesen(sitz.stand, buf.toString("latin1", 0, n));
          sitz.gelesen += n;
        }
        if (sitz.gelesen < size) return null;
      } catch {
        return null; // the log is gone or unreadable: nothing is said
      } finally {
        if (fd !== null) try { closeSync(fd); } catch { /* best effort */ }
      }
      const stempel = sitz.stand.fallStempel;
      if (stempel === null) return null;
      const g = gesagt.get(o.slot);
      return { um: agyStempelZeit(stempel, now) ?? now, stempel, gesagt: g?.besetzung === o.besetzung && g.stempel.has(stempel) };
    },
  };
}
