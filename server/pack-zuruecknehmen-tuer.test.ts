// A PACK THE OPENER NAMED, TAKEN BACK (POST /api/self/seats/<n>/zuruecknehmen, POST /api/slots/<n>/zuruecknehmen), on a real server: a seat
// opens a child with two packs, takes one back, Fleet restarts, the child hands over, and its successor starts without it and is told who took it.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { SOCKETS, fixture, serve, cleanup } = branchTestkit();
afterAll(cleanup);

type Slots = Record<string, { selfToken?: string; openedAt?: number; bibliothek?: unknown; selbst?: { zurueck?: unknown; genommen?: unknown } }>;
const slotVon = (f: ReturnType<typeof fixture>, n: number) => (persisted(f).slots as Slots)[String(n)]!;
// the seat's start as its pane got it: the start file its line names, and the skills folder beside it
function start(f: ReturnType<typeof fixture>, cwd: string): { text: string; skills: string[] } {
  const r = Bun.spawnSync(["tmux", "-L", f.sock, "list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_start_command}"], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  const zeile = r.stdout.toString().split("\n").find((z) => z.startsWith(`${cwd}\t`));
  if (!zeile) throw new Error(`no pane in ${cwd}`);
  const z = zeile.slice(cwd.length + 1).replace(/^"|"$/g, "").replace(/\\(.)/g, "$1").replaceAll("'\\''", "'");
  const datei = /--append-system-prompt-file '([^']+)'/.exec(z)?.[1];
  const dir = /--add-dir '([^']*\/sitz-skills\/[^']+)'/.exec(z)?.[1];
  const skills = dir && existsSync(join(dir, ".claude", "skills")) ? readdirSync(join(dir, ".claude", "skills")) : [];
  return { text: datei ? readFileSync(datei, "utf8") : z, skills };
}
const traegt = (s: { text: string; skills: string[] }, id: string): boolean => s.text.includes(`--- ${id} (`) || s.skills.includes(id);
async function bis(ok: () => boolean, ms: number): Promise<boolean> {
  for (const ende = Date.now() + ms; Date.now() < ende; await Bun.sleep(100)) if (ok()) return true;
  return ok();
}

describe("a pack the opener named, taken back for the next start", () => {
  test("the opener and the owner take one back; everyone else hears why; the successor starts without it, after a restart, and sees who took it", async () => {
    const f = fixture();
    const wurzel = dirname(f.repo);
    const env = { FLEET_SELF_SEAT_ROOT: wurzel, FLEET_SELF_SEAT_CAP: "9" };
    const ordner = (name: string): string => { const d = join(wurzel, name); mkdirSync(d, { recursive: true }); return d; };
    let srv = await serve(f, env);
    try {
      expect((await srv.call("/api/slots/1/open", { body: { cwd: f.repo } })).status).toBe(200);
      const oeffnerin = slotVon(f, 1).selfToken!;
      const kindOrdner = ordner("kind");
      const offen = await srv.call("/api/self/seats/open", { self: oeffnerin, body: { cwd: kindOrdner, bibliothek: ["system-concept", "who-it-is-for"] } });
      expect([offen.status, offen.body.error]).toEqual([200, undefined]);
      const kind = Number(offen.body.slot);
      expect(await bis(() => existsSync(kindOrdner) && traegt(start(f, kindOrdner), "who-it-is-for"), 10_000)).toBe(true);
      const kindToken = slotVon(f, kind).selfToken!;
      // a stranger: a seat the owner opened, which did not open the child
      expect((await srv.call("/api/slots/3/open", { body: { cwd: ordner("fremd") } })).status).toBe(200);
      const tuer = `/api/self/seats/${kind}/zuruecknehmen`;
      const fremd = await srv.call(tuer, { self: slotVon(f, 3).selfToken!, body: { packs: ["who-it-is-for"] } });
      expect([fremd.status, fremd.body.refusal]).toEqual([409, "not-opener"]);
      const selbst = await srv.call(tuer, { self: kindToken, body: { packs: ["who-it-is-for"] } });
      expect([selbst.status, selbst.body.refusal]).toEqual([409, "own-seat"]);
      const ungenannt = await srv.call(tuer, { self: oeffnerin, body: { packs: ["setting-up-agents"] } });
      expect([ungenannt.status, ungenannt.body.refusal]).toEqual([409, "not-named"]);
      expect((await srv.call(tuer, { owner: false, body: { packs: ["who-it-is-for"] } })).status).toBe(401);
      expect((await srv.call(`/api/slots/${kind}/zuruecknehmen`, { owner: false, body: { packs: ["who-it-is-for"] } })).status).toBe(401);
      const anderer = await srv.call(tuer, { self: oeffnerin, body: { packs: ["who-it-is-for"], openedAt: 1 } });
      expect(anderer.status).toBe(409);
      for (const openedAt of ["x", null]) {
        const kaputt = await srv.call(tuer, { self: oeffnerin, body: { packs: ["who-it-is-for"], openedAt } });
        expect([kaputt.status, kaputt.body.refusal]).toEqual([400, "openedAt"]);
      }

      const ja = await srv.call(tuer, { self: oeffnerin, body: { packs: ["who-it-is-for"], why: "the owner said yes to a successor without it" } });
      expect([ja.status, ja.body.error]).toEqual([200, undefined]);
      expect(ja.body.nextStart).toEqual(["system-concept"]);
      // the running start stays what it was shown
      expect(slotVon(f, kind).bibliothek).toEqual(["system-concept", "who-it-is-for"]);
      expect(traegt(start(f, kindOrdner), "who-it-is-for")).toBe(true);
      // the change history: who, when, why and the list before
      const zeilen = readFileSync(join(f.state, "aenderungen", readdirSync(join(f.state, "aenderungen")).find((n) => n.endsWith(".jsonl"))!), "utf8")
        .trim().split("\n").map((z) => JSON.parse(z) as Record<string, any>);
      const zeile = zeilen.find((z) => z.id === ja.body.change)!;
      expect(zeile).toMatchObject({ art: "setup", name: `the setup of slot ${kind}`, wer: { text: "Slot 1", slot: 1 }, why: "the owner said yes to a successor without it" });
      expect(typeof zeile.at).toBe("number");
      const text = (h: string) => JSON.parse(readFileSync(join(f.state, "aenderungen", "texte", h), "utf8"));
      expect(text(zeile.vorher).nextStart).toEqual(["system-concept", "who-it-is-for"]);
      expect(text(zeile.nachher).takenBack).toEqual({ "who-it-is-for": "the session in slot 1" });

      // Fleet restarts: the take-back is in fleet.json and holds
      await srv.stop();
      srv = await serve(f, env);
      expect(slotVon(f, kind).selbst?.zurueck).toEqual({ "who-it-is-for": "the session in slot 1" });
      const nachfolge = await srv.call("/api/self/succeed", { self: kindToken, body: {} });
      // the stand-in claude only waits, so the brief may stay undelivered (a succession debt); the successor stands either way
      expect(nachfolge.status === 200 || String(nachfolge.body.error).startsWith(`successor stands on slot ${kind}`)).toBe(true);
      expect(await bis(() => slotVon(f, kind).selfToken !== kindToken && !traegt(start(f, kindOrdner), "who-it-is-for"), 20_000)).toBe(true);
      const neu = start(f, kindOrdner);
      expect(traegt(neu, "system-concept")).toBe(true);
      // the start brief (Info → Setup, the Fassung) shows it as one − line with its author
      const fassung = await srv.call(`/api/slots/${kind}/fassung?anlass=laufend`);
      const texte = (fassung.body.teile as { abschnitte: { text?: string }[] }[]).flatMap((t) => t.abschnitte).map((a) => a.text ?? "").join("\n");
      expect(texte.split("\n").filter((z) => z.startsWith("− pack who-it-is-for"))).toEqual(
        ["− pack who-it-is-for (author: the session in slot 1): taken back from the packs your opener named at your line's start"]);
      expect(slotVon(f, kind).bibliothek).toEqual(["system-concept"]);
      expect(slotVon(f, kind).selbst?.genommen).toEqual({ "who-it-is-for": "the session in slot 1" });
      // the owner's door for the other pack, named as the owner; the list taken back to nothing is no library
      const owner = await srv.call(`/api/slots/${kind}/zuruecknehmen`, { body: { packs: ["system-concept"], why: "test" } });
      expect([owner.status, owner.body.error]).toEqual([200, undefined]);
      expect(owner.body.nextStart).toBe(false);
      expect(slotVon(f, kind).selbst?.zurueck).toEqual({ "system-concept": "the owner" });
      // the opener still counts for the successor (its line was carried), and a pack no longer in the list is no longer the opener's to take back
      const weg = await srv.call(`/api/self/seats/${kind}/zuruecknehmen`, { self: oeffnerin, body: { packs: ["who-it-is-for"] } });
      expect([weg.status, weg.body.refusal]).toEqual([409, "not-named"]);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);
});
