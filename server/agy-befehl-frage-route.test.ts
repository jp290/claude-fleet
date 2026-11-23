// agys Befehls-Frage am echten Server: ein agy-Sitz, dessen Pane den gemessenen Dialog „Run this command?“ zeigt
// (server/agy-rueckfrage.fixtures.json, befehl*, agy 1.5.15), meldet sich nach der Wartezeit genau einmal bei seiner Öffnerin;
// die Tür GET/POST /api/self/rueckfrage liest den wartenden Befehl aus dem Transkript des Sitzes, tippt „1“ (einmal ausführen)
// oder „4“ (abbrechen) und nur bei genau diesem Befehl; eine Zustellung tippt nichts in den Dialog; ein Text, der ihn
// nachschreibt, ist ihn nicht. Der Ersatz-agy zeichnet, was der Test in seine Datei schreibt, und hält jede Taste roh fest.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, get, LIFE_DEADLINE_MS, persisted, post, type Answer, type Fixture } from "./branches-testkit";
import G from "./agy-rueckfrage.fixtures.json";

const { TMP, BIN, KIT_HOME, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const FRAMES = join(TMP, "frames");
mkdirSync(FRAMES);
symlinkSync("/bin/sh", join(BIN, "agy-sh"));
writeFileSync(join(BIN, "agy"), `#!${join(BIN, "agy-sh")}
f="${FRAMES}/agy-$(basename "$PWD")"; last=x
( stty -icanon -echo -isig min 1 time 0; exec cat >> "$f.getippt" ) < /dev/tty &
while :; do cur=$(cat "$f" 2>/dev/null); if [ "$cur" != "$last" ]; then printf '\\033[H\\033[2J%s\\n' "$cur"; last=$cur; fi; sleep 0.2; done
`, { mode: 0o755 });

const W = 180_000;
const ID = "00000000-0000-4000-8000-000000000002";
const TRANSKRIPT = join(KIT_HOME, ".gemini", "antigravity-cli", "brain", ID, ".system_generated", "logs", "transcript_full.jsonl");
const befehlVon = (zeile: string): string => (JSON.parse(zeile) as { tool_calls: { args: { CommandLine: string } }[] }).tool_calls[0]!.args.CommandLine;
type Msg = { to: { kind: string; slot?: number }; payload: { text: string } };
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`no self token for slot ${slot}`);
  return t;
};
const hinweise = (f: Fixture): Msg[] => ((persisted(f).messages as { entries?: Msg[] } | undefined)?.entries ?? [])
  .filter((m) => m.payload.text.startsWith("[fleet · waiting notice]"));
const geschrieben = (a: Answer | undefined): number => ((a?.body.geschrieben as unknown[] | undefined) ?? [null, null, null]).length;
const zeige = (datei: string, screen: string, ms = 1500) => ({ datei, text: `${screen.trimEnd()}\n`, ms });
const pause = (ms: number) => ({ until: join(TMP, "gibt-es-nie"), ms });

describe("agys Befehls-Frage: Hinweis, Tür und Sperre", () => {
  test.skipIf(process.platform !== "darwin")("die Öffnerin erfährt es einmal, führt genau diesen Befehl einmal aus oder bricht ihn ab; nichts sonst tippt in den Dialog", async () => {
    const f = fixture();
    const env = { FLEET_SELF_SEAT_ROOT: dirname(f.repo), FLEET_SELF_SEAT_CAP: "6", FLEET_POSTFACH_FENSTER_SEC: "0" };
    const [leit] = await life(f, [post("/api/slots/1/open", { cwd: f.repo, label: "Leitung", permissionMode: "bypassPermissions",
      rechte: { stufe: "bauen", an: [], aus: [] } }), "save"], env);
    expect(leit?.status).toBe(200);
    const L = tokenOf(f, 1);
    const ordner = join(dirname(f.repo), "argon");
    mkdirSync(ordner, { recursive: true });
    const [auf] = await life(f, [{ ...post("/api/self/seats/open", { cwd: ordner, harness: "agy", goal: "Prüfe den Server." }), token: null, self: L }, "save"], env);
    expect([auf?.status, auf?.body.error]).toEqual([200, undefined]);
    const A = Number(auf?.body.slot);
    const frame = join(FRAMES, "agy-argon"), getippt = `${frame}.getippt`;
    mkdirSync(dirname(TRANSKRIPT), { recursive: true });
    writeFileSync(TRANSKRIPT, `${G.transkriptBefehl}\n`);
    const datei = join(f.state, "fleet.json");
    const st = JSON.parse(readFileSync(datei, "utf8")) as { slots: Record<string, { sessionId?: string | null }> };
    st.slots[String(A)]!.sessionId = ID;
    writeFileSync(datei, JSON.stringify(st));
    const als = <T extends object>(step: T) => ({ ...step, token: null, self: L });
    const r = await life(f, [
      zeige(frame, G.befehl200),                                                                                  // 0
      { ausgabe: A, vorMs: 120_000 },                                                                             // 1
      { warte: -W }, { warte: 0 }, { warte: 1000 },                                                               // 2, 3, 4
      als(get(`/api/self/rueckfrage?slot=${A}`)),                                                                 // 5
      als(post("/api/self/rueckfrage", { slot: A, kennung: "0123456789abcdef", wahl: "freigeben" })),              // 6
      als(post("/api/self/rueckfrage", { slot: A, kennung: "$5.kennung", wahl: "freigeben" })),                    // 7
      pause(800),                                                                                                 // 8
      // the next command: a new screen and a new newest line in the transcript
      { datei: TRANSKRIPT, text: `${G.transkriptBefehl}\n${G.transkriptBefehlKurz}\n`, ms: 100 },                 // 9
      zeige(frame, G.befehlKurz200),                                                                              // 10
      als(post("/api/self/rueckfrage", { slot: A, kennung: "$5.kennung", wahl: "freigeben" })),                    // 11
      // a delivery while the dialog stands: its digits would pick choices ("3" stores the grant)
      als(post("/api/self/messages", { to: { kind: "session", slot: A }, payload: { kind: "text", text: "Slot 3: weiter mit 2 und 3" },
        idempotencyKey: "ziffern" })),                                                                            // 12
      { postfach: true }, pause(800),                                                                             // 13, 14
      als(get(`/api/self/rueckfrage?slot=${A}`)),                                                                 // 15
      als(post("/api/self/rueckfrage", { slot: A, kennung: "$15.kennung", wahl: "ablehnen" })),                    // 16
      pause(800),                                                                                                 // 17
      // the model writes the dialog word for word into its answer: no question, no notice, no key
      zeige(frame, G.befehlNachgeahmt), { ausgabe: A, vorMs: 120_000 },                                          // 18, 19
      { warte: W + 5000 }, { warte: 2 * W + 10_000 },                                                             // 20, 21
      als(get(`/api/self/rueckfrage?slot=${A}`)),                                                                 // 22
    ], env);
    // the notice: once, after the waiting time, to the opener, without the command (model text stays out of Fleet's sentence)
    expect([geschrieben(r[2]), geschrieben(r[3]), geschrieben(r[4])]).toEqual([0, 1, 0]);
    const m = hinweise(f);
    expect(m.map((x) => x.to)).toEqual([expect.objectContaining({ kind: "session", slot: 1 })]);
    expect(m[0]!.payload.text).toContain(`Slot ${A}`);
    expect(m[0]!.payload.text).toContain('"Command · Run this command?"');
    expect(m[0]!.payload.text).not.toContain("curl");
    // the door reads the waiting command from the transcript, refuses a foreign kennung, and runs it once with "1"
    expect([r[5]?.status, r[5]?.body.frage, (r[5]?.body.aufruf as { befehl?: unknown } | undefined)?.befehl])
      .toEqual([200, "Command · Run this command?", befehlVon(G.transkriptBefehl)]);
    expect(String(r[5]?.body.dialog)).toStartWith("Command\n");
    expect(r[6]?.status).toBe(409);
    expect([r[7]?.status, r[7]?.body.wahl]).toEqual([200, "freigeben"]);
    // the next command: the old kennung types nothing; the delivery types nothing; "4" cancels
    expect(r[11]?.status).toBe(409);
    expect(r[12]?.status).toBe(200);
    expect(r[15]?.status).toBe(200);
    expect(r[15]?.body.kennung).not.toBe(r[5]?.body.kennung);
    expect((r[15]?.body.aufruf as { befehl?: unknown } | undefined)?.befehl).toBe(befehlVon(G.transkriptBefehlKurz));
    expect([r[16]?.status, r[16]?.body.wahl]).toEqual([200, "ablehnen"]);
    expect(existsSync(getippt) ? readFileSync(getippt, "utf8") : "").toBe("14");
    // the imitation
    expect([geschrieben(r[20]), geschrieben(r[21]), r[22]?.status]).toEqual([0, 0, 409]);
    expect(hinweise(f)).toHaveLength(1);
  }, LIFE_DEADLINE_MS * 4);
});
