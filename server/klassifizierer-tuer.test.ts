// WAS STARTET, IST WAS GEZEIGT WIRD (server/klassifizierer.ts; Ja der Orchestratorin b37020a7): die Einträge für den Klassifizierer, die die Person einem Sitz
// gab, stehen in seinem --settings als autoMode.allow und in seiner Fassung; die aus ihren eigenen Einstellungen nennt die Fassung als ihre, die nicht reisen;
// eine Session gibt an der Selbst-Tür keinen, den sie nicht selbst trägt; ein importierter Agent startet ohne sie, bis die Person sie gibt.
// Gemessen an der Zeile, mit der tmux die Pane startete, an der Fassung derselben Session und am gespeicherten Zustand.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";

const { TMP, SOCKETS, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const SATZ = "Writing to the scratch folder /tmp/fleet-scratch is allowed: it is wiped every night";
const EIGEN = "Restarting the local dev server is allowed";
// Claudes Ordner des Kits ist sein Temp-Ordner (FLEET_CLAUDE_PROJECTS_DIR liegt darunter): dort liest Fleet die Einstellungen der Person
writeFileSync(join(TMP, "settings.json"), JSON.stringify({ autoMode: { allow: ["$defaults", EIGEN] } }));

function startzeile(f: Fixture, cwd: string): string {
  const r = Bun.spawnSync(["tmux", "-L", f.sock, "list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_start_command}"],
    { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  const zeile = r.stdout.toString().split("\n").find((z) => z.startsWith(`${cwd}\t`));
  if (!zeile) throw new Error(`keine Pane in ${cwd}: ${r.stdout.toString()}${r.stderr.toString()}`);
  return zeile.slice(cwd.length + 1).replace(/^"|"$/g, "").replace(/\\(.)/g, "$1").replaceAll("'\\''", "'");
}
const offen = (a: Answer | undefined): void => {
  if (a?.status !== 200 && a?.status !== 201) throw new Error(`Öffnen schlug fehl: ${JSON.stringify(a)}`);
};
const darf = (a: Answer | undefined, id: string): string | null =>
  ((a?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
    .find((t) => t.id === "darf")?.abschnitte.find((x) => x.id === id)?.text ?? null;
const unter = (f: Fixture, name: string): string => { const d = join(f.repo, name); mkdirSync(d, { recursive: true }); return d; };
const erlaubt = (zeile: string): string[] | null => {
  const m = /--settings '([^']*)'/.exec(zeile);
  return m ? (JSON.parse(m[1]!) as { autoMode?: { allow?: string[] } }).autoMode?.allow ?? null : null;
};

describe("die Einträge der Person am Sitz", () => {
  test("an der Tür gewählt: im --settings hinter $defaults, in der Fassung, im Zustand; die eigenen der Person nennt die Fassung als ihre", async () => {
    const f = fixture();
    const mit = unter(f, "mit");
    const [auf, ohne, falsch, fassung] = await life(f, [post("/api/slots/1/open", { cwd: mit, klassifizierer: [SATZ] }),
      post("/api/slots/2/open", { cwd: f.repo }), post("/api/slots/3/open", { cwd: unter(f, "falsch"), klassifizierer: ["a\nb"] }),
      get("/api/slots/1/fassung?anlass=laufend")]);
    offen(auf);
    offen(ohne);
    expect(falsch?.status).toBe(400);
    expect(erlaubt(startzeile(f, mit))).toEqual(["$defaults", SATZ]);
    // without a choice no classifier entry (the line's permissions now carry the read rules of the owner's key, Strang DD)
    expect(erlaubt(startzeile(f, f.repo))).toBeNull();
    expect(darf(fassung, "einstellungen")).toContain(SATZ);
    expect(darf(fassung, "mitgegeben")).toBe("klassifizierer: 1 entry");
    expect(darf(fassung, "klassifizierer-eigene")).toContain(EIGEN);
    expect(darf(fassung, "klassifizierer-eigene")).toContain("don't travel");
    expect((persisted(f).slots as Record<string, { klassifizierer?: unknown }>)["1"]?.klassifizierer).toEqual([SATZ]);
  }, LIFE_DEADLINE_MS * 3);

  test("an der Selbst-Tür nur, was die Öffnerin selbst trägt", async () => {
    const f = fixture();
    const [auf] = await life(f, [post("/api/slots/1/open", { cwd: unter(f, "oeffnerin"), klassifizierer: [SATZ] })]);
    offen(auf);
    const self = (persisted(f).slots as Record<string, { selfToken?: string }>)["1"]?.selfToken;
    if (!self) throw new Error("kein Self-Token");
    const [, weiter, gleich] = await life(f, [post("/api/branches", { repo: f.repo, name: "Kl X" }),
      { ...post("/api/self/branches/open", { branch: "branch/kl-x", klassifizierer: [SATZ, EIGEN] }), token: null, self },
      { ...post("/api/self/branches/open", { branch: "branch/kl-x", klassifizierer: [SATZ] }), token: null, self }]);
    expect(weiter?.status).toBe(409);
    expect(String(weiter?.body.error)).toContain("klassifizierer is wider than the opener's own");
    offen(gleich);
  }, LIFE_DEADLINE_MS * 3);
});

describe("ein geteilter Agent bringt sie mit, und der Empfänger gibt sie", () => {
  test("Teilen: die eigenen der Person nur angekreuzt in der Datei; importiert startet der Sitz ohne, nach dem Geben mit", async () => {
    const f = fixture();
    const [neu, ohneKreuz, mitKreuz] = await life(f, [post("/api/agenten", { name: "Reisend", wahlen: { klassifizierer: [SATZ] } }),
      get("/api/setups/reisend/datei"), get(`/api/setups/reisend/datei?klassifizierer=${encodeURIComponent(EIGEN)}`)]);
    expect(neu?.status).toBe(201);
    expect(ohneKreuz?.body.klassifizierer).toEqual({ reisen: [SATZ], eigene: [{ satz: EIGEN, mit: false }] });
    expect(JSON.stringify(ohneKreuz?.body.datei)).not.toContain(EIGEN);
    expect(JSON.stringify(mitKreuz?.body.datei)).toContain(EIGEN);
    const vorher = unter(f, "vorher"), nachher = unter(f, "nachher");
    const [im, start1, gegeben, start2] = await life(f, [post("/api/setups/import", { datei: ohneKreuz?.body.datei, schreiben: true }),
      post("/api/slots/1/open", { cwd: vorher, agent: "reisend-2" }),
      { method: "PUT", path: "/api/agenten/reisend-2", body: { wahlen: { klassifizierer: [SATZ] } } },
      post("/api/slots/2/open", { cwd: nachher, agent: "reisend-2" })]);
    expect(im?.status).toBe(201);
    expect((im?.body.agent as { id: string; klassifiziererErbeten?: string[] }).klassifiziererErbeten).toEqual([SATZ]);
    offen(start1);
    expect(erlaubt(startzeile(f, vorher))).toBeNull();
    expect(gegeben?.status).toBe(200);
    offen(start2);
    expect(erlaubt(startzeile(f, nachher))).toEqual(["$defaults", SATZ]);
  }, LIFE_DEADLINE_MS * 3);
});
