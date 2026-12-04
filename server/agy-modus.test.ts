// AN agy SEAT THAT FELL OUT OF AUTO (server/agy-modus.ts; 2.12.: agy's login changed twice, agy set its running
// seats back to its default mode, and a lead stood at command questions for hours, unseen). Here stands what the reading
// says for log lines in the measured form — no agy runs, every log is written by the test into a temp folder: agy's reset
// is seen, auto coming back ends it, a seat that never was in auto and one the person walked to default by hand say
// nothing, and only the one log the seat's own processes hold open is read.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AGY_MODUS_LEER, agyLogUnter, agyModusLesen, agyModusWache, agyStempelZeit, lsofOffene, type OffeneDatei } from "./agy-modus";

let wurzel: string | null = null;
afterAll(() => { if (wurzel) rmSync(wurzel, { recursive: true, force: true }); });
let nr = 0;
/** a fresh agy log folder per test, by its real path (lsof names files by it) */
const logOrdner = (): string => {
  wurzel ??= realpathSync(mkdtempSync(join(tmpdir(), "fleet-agy-modus-")));
  const dir = join(wurzel, `log-${++nr}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

// the lines as agy 1.5.x writes them (measured 2.12., the account's own words left out)
const modus = (zeit: string, wert: string, faden = "1"): string => `I1202 ${zeit}.073764 ${faden.padStart(7)} manager.go:1801] SetCycleMode called: ${wert}\n`;
const START = "I1202 14:27:19.345606       1 auth_provider.go:1146] [AuthProvider] SetEnableBusinessLogin called with enable: true\n"
  + "I1202 14:27:20.611152     152 experiment_manager.go:66] Starting experiment refresh after login\n"
  + modus("14:27:21", "auto", "232")
  + 'I1202 14:27:23.945336    1111 monitoring.go:532] [Sonar] Resolved active tags: [jetski_mode_auto policy_guardian sonar_skip_tags] (detected surface: "")\n';
const ABMELDUNG = "I1202 15:55:57.930533    8355 auth_manager.go:317] Logging out current user\n"
  + "E1202 15:55:58.073744    8282 errorreport.go:282] error getting token source: You are not logged into Antigravity.\n"
  + modus("15:55:58", "", "8355")
  + "I1202 15:55:58.074011    8355 conversation_manager.go:1220] Stopping conversation stream\n";
const FRAGE = 'I1202 15:59:06.968550    9446 monitoring.go:532] [Sonar] Resolved active tags: [jetski_mode_default policy_guardian sonar_skip_tags] (detected surface: "")\n'
  + 'I1202 15:59:18.567241    9156 tool_confirmation_manager.go:237] Surfacing tool confirmation: "Bash" at step 7\n';
const VON_HAND_AUTO = modus("16:01:21", "accept-edits") + modus("16:01:23", "auto");
const JETZT = new Date(2026, 11, 2, 17, 0, 0).getTime();
const lesen = (text: string) => agyModusLesen(AGY_MODUS_LEER, text);

const schreibt = (pfad: string): OffeneDatei => ({ pfad, schreibend: true });
const liest = (pfad: string): OffeneDatei => ({ pfad, schreibend: false });
/** a watch over one seat (slot 7) whose processes hold what `offen` names — a bare path is a log held for writing, as agy
 *  holds its own; the clock is the test's */
function wache(offen: () => (string | OffeneDatei)[] | null, pids: ReadonlySet<number> = new Set([4711])) {
  const uhr = { now: JETZT, fragen: 0 };
  const w = agyModusWache({ baum: async () => pids, uhr: () => uhr.now, frageMs: 15_000,
    offene: async () => { uhr.fragen++; return offen()?.map((e) => typeof e === "string" ? schreibt(e) : e) ?? null; } });
  return { uhr, schauen: (logDir: string, besetzung = "1") => w.schauen({ slot: 7, besetzung, logDir }), vergessen: () => w.vergessen(7),
    merken: (stempel: string, besetzung = "1") => w.merken({ slot: 7, besetzung, stempel }) };
}
const FALL = { um: new Date(2026, 11, 2, 15, 55, 58).getTime(), stempel: "1202 15:55:58", gesagt: false };

describe("what agy's log says about its mode", () => {
  test("agy's own reset out of auto is a fall, with the log's time", () => {
    const s = lesen(START + ABMELDUNG + FRAGE);
    expect([s.modus, s.fallStempel]).toEqual(["", "1202 15:55:58"]);
    expect(agyStempelZeit(s.fallStempel!, JETZT)).toBe(new Date(2026, 11, 2, 15, 55, 58).getTime());
  });

  test("auto coming back ends the fall, by hand through accept-edits", () => {
    expect(lesen(START + ABMELDUNG + FRAGE + modus("16:01:21", "accept-edits")).fallStempel).toBeNull();
    const s = lesen(START + ABMELDUNG + FRAGE + VON_HAND_AUTO);
    expect([s.modus, s.fallStempel]).toEqual(["auto", null]);
  });

  test("a seat that never was in auto is no fall", () => {
    // agy started signed out, the person signed in later: default from the start, and a reset meets nothing to take
    expect(lesen(modus("09:00:00", "", "8355") + FRAGE).fallStempel).toBeNull();
    expect(lesen(modus("09:00:00", "accept-edits") + ABMELDUNG).fallStempel).toBeNull();
    expect(lesen(FRAGE).fallStempel).toBeNull();
    expect(lesen("").modus).toBeNull();
  });

  test("the person's own walk to default is no fall: by hand, nothing only ever follows plan", () => {
    const ring = START + modus("16:01:34", "plan") + modus("16:01:35", "");
    expect(lesen(ring).fallStempel).toBeNull();
    // and a full round that ends in auto, as measured
    expect(lesen(ring + modus("16:01:36", "accept-edits") + modus("16:01:37", "auto")).modus).toBe("auto");
  });

  test("a second change of account while it is still in default leaves the first fall standing; a new fall has a new time", () => {
    const zweimal = START + ABMELDUNG + modus("16:20:00", "", "9001");
    expect(lesen(zweimal).fallStempel).toBe("1202 15:55:58");
    expect(lesen(zweimal + VON_HAND_AUTO + modus("17:10:09", "", "9002")).fallStempel).toBe("1202 17:10:09");
  });

  test("a line that arrives in two pieces is read once it is whole, and text that only holds the words is none", () => {
    const zeile = modus("15:55:58", "", "8355");
    let s = lesen(START + zeile.slice(0, 30));
    expect(s.fallStempel).toBeNull();
    s = agyModusLesen(s, zeile.slice(30));
    expect(s.fallStempel).toBe("1202 15:55:58");
    // a delivery that quotes the line (agy logs what was typed, in quotes on its own line) and an indented quote change nothing
    const zitat = 'I1202 16:00:00.000001   21435 input_loop.go:104] HandleUserInput called with text: "I1202 16:00:00.0 1 manager.go:1801] SetCycleMode called: auto"\n'
      + "  I1202 16:00:00.000001       1 manager.go:1801] SetCycleMode called: auto\n";
    expect(agyModusLesen(s, zitat).fallStempel).toBe("1202 15:55:58");
    // an unfinished line longer than any mode line is skipped to its end, not cut into something a mode line could start in
    const lang = lesen(START + ABMELDUNG + "I1202 16:00:00.000001 1 x.go:1] " + "x".repeat(5000));
    expect([lang.ueberlang, lang.rest]).toEqual([true, ""]);
    expect(agyModusLesen(lang, `xx\n${VON_HAND_AUTO}`).modus).toBe("auto");
  });

  test("agy's stamp carries no year: a December line read in January is last year's, and a time still ahead is none", () => {
    expect(agyStempelZeit("1231 23:59:00", new Date(2027, 0, 1, 0, 10, 0).getTime())).toBe(new Date(2026, 11, 31, 23, 59, 0).getTime());
    // agy's clock in another zone than the server's: no time a year back, none at all
    expect(agyStempelZeit("1202 18:30:00", JETZT)).toBeNull();
    expect(agyStempelZeit("0231 10:00:00", JETZT)).toBeNull();
    expect(agyStempelZeit("soon", JETZT)).toBeNull();
  });
});

describe("the watch over a seat: its own log, read as it grows", () => {
  test("fall seen, auto seen again, and a new fall, as the log grows", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_142719.log");
    writeFileSync(log, START);
    const w = wache(() => [log]);
    expect(await w.schauen(dir)).toBeNull();
    appendFileSync(log, ABMELDUNG + FRAGE);
    expect(await w.schauen(dir)).toEqual(FALL);
    expect(await w.schauen(dir)).toEqual(FALL);
    appendFileSync(log, VON_HAND_AUTO);
    expect(await w.schauen(dir)).toBeNull();
    appendFileSync(log, modus("16:30:00", "", "9002"));
    expect((await w.schauen(dir))?.stempel).toBe("1202 16:30:00");
    // the log is asked for once in that time, its bytes are read at every look
    expect(w.uhr.fragen).toBe(1);
  });

  test("a seat that never was in auto raises nothing, however often it asks", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_090000.log");
    writeFileSync(log, modus("09:00:00", "", "8355") + FRAGE + FRAGE + modus("09:10:00", "accept-edits") + FRAGE);
    const w = wache(() => [log]);
    expect(await w.schauen(dir)).toBeNull();
  });

  test("only the one log the seat's own processes hold open is read", async () => {
    const dir = logOrdner(), eigen = join(dir, "cli-20261202_142719.log"), fremd = join(dir, "cli-20261202_101344.log");
    writeFileSync(eigen, START);
    writeFileSync(fremd, START + ABMELDUNG); // another seat's log, fallen and newer by nothing Fleet reads
    expect(await wache(() => [eigen]).schauen(dir)).toBeNull();
    expect((await wache(() => [fremd]).schauen(dir))?.stempel).toBe("1202 15:55:58");
    // none held, two held, a pane without a process, and a log of that name in another folder: nothing is read
    expect(await wache(() => []).schauen(dir)).toBeNull();
    expect(await wache(() => [eigen, fremd]).schauen(dir)).toBeNull();
    expect(await wache(() => [fremd], new Set()).schauen(dir)).toBeNull();
    const woanders = logOrdner();
    expect(await wache(() => [fremd]).schauen(woanders)).toBeNull();
    expect(agyLogUnter([fremd, "/dev/null", join(dir, "cli.log"), join(dir, "unter", "cli-20261202_101344.log")].map(schreibt), dir)).toBe(fremd);
    expect(agyLogUnter([schreibt(fremd)], join(dir, "fehlt"))).toBeNull();
  });

  // measured 2.12. with four live agy: every older agy also holds the log of the youngest agy on the machine, open for reading
  test("an agy that also holds the youngest agy's log for reading: its own is the one it writes", async () => {
    const dir = logOrdner(), eigen = join(dir, "cli-20261202_142719.log"), juengstes = join(dir, "cli-20261202_180701.log");
    writeFileSync(eigen, START + ABMELDUNG);
    writeFileSync(juengstes, START.replaceAll("14:27", "18:07"));
    expect(await wache(() => [schreibt(eigen), liest(juengstes)]).schauen(dir)).toEqual(FALL);
    expect(await wache(() => [liest(juengstes), schreibt(eigen), schreibt(eigen)]).schauen(dir)).toEqual(FALL);
    // the youngest agy itself: in auto, whatever the older ones' logs say
    expect(await wache(() => [schreibt(juengstes)]).schauen(dir)).toBeNull();
    // a log only read is nobody's own
    expect(await wache(() => [liest(eigen)]).schauen(dir)).toBeNull();
    expect(await wache(() => [liest(eigen), liest(juengstes)]).schauen(dir)).toBeNull();
  });

  test("a fall that was told stays told: through a time without its log, not for the next fall, not for the next occupant", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_142719.log");
    writeFileSync(log, START + ABMELDUNG);
    let offen: string[] = [log];
    const w = wache(() => offen);
    expect(await w.schauen(dir)).toEqual(FALL);
    w.merken(FALL.stempel);
    expect(await w.schauen(dir)).toEqual({ ...FALL, gesagt: true });
    // two askings find no log (a process tree in motion), then it is back: the same fall, read anew from the log's start
    offen = [];
    w.uhr.now += 15_000;
    await w.schauen(dir);
    w.uhr.now += 15_000;
    expect(await w.schauen(dir)).toBeNull();
    offen = [log];
    w.uhr.now += 15_000;
    expect((await w.schauen(dir))?.gesagt).toBe(true);
    // the seat slept and woke (the reading is dropped, what was told is not)
    w.vergessen();
    expect((await w.schauen(dir))?.gesagt).toBe(true);
    appendFileSync(log, VON_HAND_AUTO + modus("17:10:09", "", "9002"));
    expect(await w.schauen(dir)).toMatchObject({ stempel: "1202 17:10:09", gesagt: false });
    expect(await w.schauen(dir, "2")).toMatchObject({ stempel: "1202 17:10:09", gesagt: false });
  });

  test("agy restarted in the same pane writes a new log: the old fall is not carried over; a new occupant starts anew", async () => {
    const dir = logOrdner(), alt = join(dir, "cli-20261202_101344.log"), neu = join(dir, "cli-20261202_162334.log");
    writeFileSync(alt, START + ABMELDUNG);
    writeFileSync(neu, START.replaceAll("14:27", "16:23"));
    let offen: string[] | null = [alt];
    const w = wache(() => offen);
    expect((await w.schauen(dir))?.stempel).toBe("1202 15:55:58");
    // lsof gives no answer once: what is known stays
    offen = null;
    w.uhr.now += 15_000;
    expect((await w.schauen(dir))?.stempel).toBe("1202 15:55:58");
    offen = [neu];
    w.uhr.now += 15_000;
    expect(await w.schauen(dir)).toBeNull();
    // the next occupant of the slot is asked at once, whatever the pace
    offen = [alt];
    expect((await w.schauen(dir, "2"))?.stempel).toBe("1202 15:55:58");
    // a seat whose agy is gone holds no log: said once two askings in a row found none, not on one look at a tree in motion
    offen = [];
    w.uhr.now += 15_000;
    expect((await w.schauen(dir, "2"))?.stempel).toBe("1202 15:55:58");
    offen = [alt];
    w.uhr.now += 15_000;
    expect((await w.schauen(dir, "2"))?.stempel).toBe("1202 15:55:58");
    offen = [];
    w.uhr.now += 15_000;
    expect((await w.schauen(dir, "2"))?.stempel).toBe("1202 15:55:58");
    w.uhr.now += 15_000;
    expect(await w.schauen(dir, "2")).toBeNull();
  });

  test("an lsof without an answer is asked again at the next look, once, and not a whole pace later (maengel 455)", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_142719.log");
    writeFileSync(log, START + ABMELDUNG);
    let offen: string[] | null = null;
    const w = wache(() => offen);
    // the first look's lsof ran out of its time: nothing is known, and the next beat asks again
    expect(await w.schauen(dir)).toBeNull();
    offen = [log];
    w.uhr.now += 5_000;
    expect((await w.schauen(dir))?.stempel).toBe("1202 15:55:58");
    expect(w.uhr.fragen).toBe(2);
    // an lsof that keeps failing is asked once more at the next beat, then at the pace again; what is known stays
    offen = null;
    w.uhr.now += 15_000;
    expect((await w.schauen(dir))?.stempel).toBe("1202 15:55:58");
    w.uhr.now += 5_000;
    await w.schauen(dir);
    w.uhr.now += 5_000;
    expect((await w.schauen(dir))?.stempel).toBe("1202 15:55:58");
    expect(w.uhr.fragen).toBe(4);
    // an answer ends the run of failures: the next failure gets its quick second asking again
    w.uhr.now += 15_000;
    offen = [log];
    await w.schauen(dir);
    offen = null;
    w.uhr.now += 15_000;
    await w.schauen(dir);
    w.uhr.now += 5_000;
    await w.schauen(dir);
    expect(w.uhr.fragen).toBe(7);
  });

  test("a fall whose stamp lies ahead of the server's clock is still a fall, counted from the look that saw it", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_142719.log");
    writeFileSync(log, START + modus("18:30:00", "", "8355"));
    expect(await wache(() => [log]).schauen(dir)).toEqual({ um: JETZT, stempel: "1202 18:30:00", gesagt: false });
  });

  test("a log that vanished says nothing", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_142719.log");
    writeFileSync(log, START + ABMELDUNG);
    const w = wache(() => [log]);
    expect(await w.schauen(dir)).not.toBeNull();
    rmSync(log);
    expect(await w.schauen(dir)).toBeNull();
  });

  // the real question to the system, with a process of the test's own (no agy): a shell that writes one log and reads another, as an
  // agy that is not the youngest on the machine does
  // (measured on macOS, where alone an agy seat runs unfenced and this watch reads)
  test.skipIf(process.platform !== "darwin")("lsof names the log a process writes among those it holds open, and nothing for a process that is gone", async () => {
    const dir = logOrdner(), log = join(dir, "cli-20261202_000000.log"), juengstes = join(dir, "cli-20261202_180701.log");
    writeFileSync(log, START + ABMELDUNG);
    writeFileSync(juengstes, START);
    const halter = Bun.spawn(["/bin/sh", "-c", 'exec 8>>"$1" 7<"$2"; echo held; exec sleep 60', "sh", log, juengstes], { stdout: "pipe" });
    try {
      await halter.stdout.getReader().read();
      const offene = await lsofOffene(new Set([halter.pid])) ?? [];
      expect(offene.filter((e) => e.pfad.startsWith(dir)).sort((x, y) => x.pfad.localeCompare(y.pfad))).toEqual([schreibt(log), liest(juengstes)]);
      expect(agyLogUnter(offene, dir)).toBe(log);
      const w = agyModusWache({ baum: async () => new Set([halter.pid]), uhr: () => JETZT });
      expect((await w.schauen({ slot: 7, besetzung: "1", logDir: dir }))?.stempel).toBe("1202 15:55:58");
    } finally {
      halter.kill("SIGKILL");
      await halter.exited;
    }
    expect(await lsofOffene(new Set([halter.pid]))).toEqual([]);
  }, 20_000);
});
