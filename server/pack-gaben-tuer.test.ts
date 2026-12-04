// EIN SITZ GIBT SEINEN EIGENEN PACK AN EINEN ANDEREN SITZ DER PERSON (server/pack-gaben.ts), an den Türen eines echten Servers (branches-testkit):
// Sitz A (Claude) schreibt einen persönlichen Pack und gibt ihn Sitz B (Claude); B leiht ihn sofort, und B's nächster Start trägt ihn als + Zeile mit A
// als Autor. Dieselbe Gabe an einen pi-, einen Codex- und einen importierten Sitz und an dessen Kind ist eine 409 mit einem Satz, das Kind eines Sitzes der Person bekommt sie. Die Gabe steht im einen Verlauf
// (server/aenderungen.ts) mit wer, wann, warum, und lässt sich zurücknehmen und wiederbringen. Der Platzhalter „GABE-PROBE-…“ steht nie für echten Personentext.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gegenVorgaengerin, type Fassung } from "../src/start-brief";
import { eigenerAgent } from "./agenten";
import { type Answer, branchTestkit, type Fixture, get, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";
import { setupAusAgent } from "./setup-datei";

const { SOCKETS, BIN, fixture, life, cleanup } = branchTestkit();
afterAll(cleanup);
const kurz = { FLEET_FOUNDING_BOOT_GRACE_MS: "250", FLEET_READY_WAIT_MS: "500" };
// Codex ist seit 2026-10-08 abgeschaltet; ein Test öffnet ihn wie server/ohne-owner-token.test.ts
const codexAn = { FLEET_HARNESS_RESUME: "codex" };

const ok = (a: Answer | undefined): Record<string, any> => {
  if (!a || a.status >= 300) throw new Error(`erwartet 2xx: ${JSON.stringify(a)}`);
  return a.body as Record<string, any>;
};
function startzeile(f: Fixture, cwd: string): string {
  const r = Bun.spawnSync(["tmux", "-L", f.sock, "list-panes", "-a", "-F", "#{pane_current_path}\t#{pane_start_command}"],
    { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  const zeile = r.stdout.toString().split("\n").find((z) => z.startsWith(`${cwd}\t`));
  if (!zeile) throw new Error(`keine Pane in ${cwd}: ${r.stdout.toString()}${r.stderr.toString()}`);
  const z = zeile.slice(cwd.length + 1).replace(/^"|"$/g, "").replace(/\\(.)/g, "$1").replaceAll("'\\''", "'");
  const datei = /--append-system-prompt-file '([^']+)'/.exec(z)?.[1];
  return datei ? `${z}\n${readFileSync(datei, "utf8")}` : z;
}
const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: { method: string; path: string; body?: unknown }) => ({ ...step, token: null, self });
const ordner = (f: Fixture, name: string): string => { const d = join(f.repo, "..", `gabe-${name}`); mkdirSync(d, { recursive: true }); return d; };
const SENTINEL = "GABE-PROBE-0815";
const PACK = { id: "firmen-probe", useWhen: "Wenn du am Projekt der Probe arbeitest.", personal: true, text: `# Firmen Probe\n\n${SENTINEL}: so arbeitet das Projekt.` };

describe("ein Sitz gibt seinen eigenen Pack einem anderen Sitz der Person", () => {
  test("A gibt B: B leiht ihn, B's nächster Start trägt ihn mit A als Autor; pi, Codex und ein importierter Sitz bekommen eine 409; die Gabe steht im Verlauf und kommt zurück", async () => {
    const f = fixture();
    // Ersatz-pi und Ersatz-codex, die nur warten (wie server/eigene-linie-tuer.test.ts)
    symlinkSync("/bin/bash", join(BIN, "pi-bash"));
    writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
    writeFileSync(join(BIN, "codex"), "#!/bin/sh\nexec sleep 600\n", { mode: 0o755 });
    // ein importierter Agent aus „einer anderen Fleet“, den die Person nicht als ihren gespeichert hat
    const fremd = eigenerAgent({ name: "Fremder", wahlen: { model: "claude-sonnet-5-5" }, agentMd: { titel: "fremd.md", text: "Du bist fremd." } }, () => null, []);
    if (typeof fremd === "string") throw new Error(fremd);
    const datei = await setupAusAgent(fremd, { bibliothek: () => ({ tree: "fleet", repoRoot: "/r", head: "c0ffee", packs: [] }) });
    if (typeof datei === "string") throw new Error(datei);
    const [imp] = await life(f, [post("/api/setups/import", { datei: datei.datei, schreiben: true })]);
    const importiert = ok(imp).agent.id as string;
    const bOrt = ordner(f, "b");
    const offen = await life(f, [post("/api/slots/1/open", { cwd: ordner(f, "a"), label: "Mein Agent" }), post("/api/slots/2/open", { cwd: bOrt }),
      post("/api/slots/3/open", { cwd: ordner(f, "pi"), harness: "pi" }),
      post("/api/slots/4/open", { cwd: ordner(f, "codex"), harness: "codex", permissions: { sandbox: "read-only", approval: "on-request" } }),
      post("/api/slots/5/open", { cwd: ordner(f, "fremd"), agent: importiert }), "save"], codexAn);
    for (const a of offen.slice(0, 5)) ok(a);
    const a = tokenOf(f, 1), b = tokenOf(f, 2);

    // A schreibt den Pack; B leiht ihn vorher nicht
    ok((await life(f, [als(a, post("/api/self/packs", PACK))]))[0]);
    const [vorher] = await life(f, [als(b, get(`/api/self/context/${PACK.id}`))]);
    expect([vorher?.status, vorher?.body.refusal]).toEqual([409, "personal-not-named"]);

    // die Gabe an B
    const [gabe, nochmal] = await life(f, [als(a, post("/api/self/gaben", { pack: PACK.id, an: 2, why: "B arbeitet am selben Projekt" })),
      als(a, post("/api/self/gaben", { pack: PACK.id, an: 2 }))]);
    expect(gabe?.status).toBe(201);
    const change = ok(gabe).change as string;
    expect(typeof change).toBe("string");
    expect(ok(nochmal).existing).toBe(true);
    // B leiht ihn jetzt an der Ausleih-Tür
    const [leih] = await life(f, [als(b, get(`/api/self/context/${PACK.id}`))]);
    expect(leih?.status).toBe(200);
    expect(JSON.stringify(leih?.body)).toContain(SENTINEL);

    // dieselbe Gabe an pi, Codex und den importierten Sitz: 409 und ein Satz
    const [pi, codex, imp5] = await life(f, [als(a, post("/api/self/gaben", { pack: PACK.id, an: 3 })), als(a, post("/api/self/gaben", { pack: PACK.id, an: 4 })),
      als(a, post("/api/self/gaben", { pack: PACK.id, an: 5 }))]);
    expect([pi?.status, pi?.body.refusal, codex?.status, codex?.body.refusal, imp5?.status, imp5?.body.refusal])
      .toEqual([409, "personal-text", 409, "personal-text", 409, "foreign-seat"]);
    for (const w of [pi, codex, imp5]) {
      expect(String(w?.body.error).split(/[.!?](?:\s|$)/).filter((x) => x.trim()).length).toBe(1);
      expect(JSON.stringify(w?.body)).not.toContain(SENTINEL);
    }
    // B gibt den Pack nicht weiter: seine Linie schrieb ihn nicht
    const [weiter] = await life(f, [als(b, post("/api/self/gaben", { pack: PACK.id, an: 1 }))]);
    expect([weiter?.status, weiter?.body.refusal, weiter?.body.an]).toEqual([409, "not-your-line", { kind: "session", slot: 1 }]);

    // ein Kind ist nie weiter als der Sitz, der es öffnete: das Kind des importierten Sitzes bekommt nichts und gibt nichts in die Starts der Person;
    // das Kind von A (ein Projektsitz der Person) bekommt die Gabe
    const [kindF, kindA] = await life(f, [als(tokenOf(f, 5), post("/api/self/seats/open", { cwd: ordner(f, "fremd-kind") })),
      als(a, post("/api/self/seats/open", { cwd: ordner(f, "a-kind") }))], { FLEET_SELF_SEAT_ROOT: dirname(f.repo) });
    const fk = Number(ok(kindF).slot), ak = Number(ok(kindA).slot);
    const KIND_TEXT = "GABE-PROBE-KIND-DES-FREMDEN";
    const [anKindF, schreibtK, kGibt, anKindA, unbeteiligt] = await life(f, [als(a, post("/api/self/gaben", { pack: PACK.id, an: fk })),
      als(tokenOf(f, fk), post("/api/self/packs", { id: "kind-probe", useWhen: "w", text: `# k\n\n${KIND_TEXT}` })),
      als(tokenOf(f, fk), post("/api/self/gaben", { pack: "kind-probe", an: 2 })),
      als(a, post("/api/self/gaben", { pack: PACK.id, an: ak, why: "ein Projektsitz von A" })),
      als(tokenOf(f, fk), get(`/api/self/verlauf/${change}`))]);
    expect([anKindF?.status, anKindF?.body.refusal]).toEqual([409, "foreign-seat"]);
    expect(String(anKindF?.body.error)).toContain("opened by a seat from a foreign setup file");
    expect(JSON.stringify(anKindF?.body)).not.toContain(SENTINEL);
    ok(schreibtK);
    expect([kGibt?.status, kGibt?.body.refusal]).toEqual([409, "foreign-giver"]);
    expect(anKindA?.status).toBe(201);
    // wem die Gabe nicht gehört, liest sie nicht und erfährt nicht, wer sie gab
    expect([unbeteiligt?.status, unbeteiligt?.body.refusal]).toEqual([409, "not-your-gift"]);
    expect(String(unbeteiligt?.body.error)).toContain("a seat with fleet.doors");
    expect(String(unbeteiligt?.body.error)).not.toContain("slot 1");

    // B's nächster Start (die Nachfolge): der Pack steht im Start, mit A als Autor; Info → Setup zeigt ihn als + Zeile
    expect(startzeile(f, bOrt)).not.toContain(SENTINEL);
    const [nachfolge] = await life(f, [als(b, post("/api/self/succeed", {}))], kurz);
    expect(nachfolge?.status).toBeLessThan(600);
    const start = startzeile(f, bOrt);
    expect(start).toContain(`--- ${PACK.id} (`);
    expect(start).toContain("author: the session in slot 1 („Mein Agent“), a gift to your line");
    expect(start).toContain(SENTINEL);
    const [fassung] = await life(f, [get("/api/slots/2/fassung?anlass=laufend")]);
    const neu = gegenVorgaengerin(fassung!.body as unknown as Fassung, fassung!.body.vorgaengerin as Fassung, bOrt);
    expect(neu.find((x) => x.key === `pack:${PACK.id}`)?.zeichen).toBe("+");

    // der Verlauf: A und B lesen die Gabe mit wer, wann, warum; der pi-Sitz nicht
    const b2 = tokenOf(f, 2);
    const [va, vb, vpi] = await life(f, [als(a, get("/api/self/verlauf")), als(b2, get("/api/self/verlauf")), als(tokenOf(f, 3), get(`/api/self/verlauf/${change}`))]);
    for (const v of [va, vb]) {
      const z = (ok(v).changes as { id: string; art: string; why: string | null; who: string }[]).find((x) => x.id === change);
      expect([z?.art, z?.why, z?.who]).toEqual(["gabe", "B arbeitet am selben Projekt", "Slot 1"]);
    }
    expect(vpi?.status).toBe(409);

    // zurücknehmen: B's nächster Start trägt ihn nicht mehr, und B leiht ihn nicht mehr
    const [zurueck] = await life(f, [als(a, post(`/api/self/verlauf/${change}/zurueck`, { why: "das Projekt ist fertig" }))]);
    const weg = ok(zurueck).change as string;
    const [nichtMehr] = await life(f, [als(b2, get(`/api/self/context/${PACK.id}`))]);
    expect([nichtMehr?.status, nichtMehr?.body.refusal]).toEqual([409, "personal-not-named"]);
    // (das Ersatz-claude nimmt keinen Brief an: die Nachfolge steht, auch wenn die Tür die Zustellung als Schuld hält)
    expect((await life(f, [als(b2, post("/api/self/succeed", {}))], kurz))[0]?.status).toBeLessThan(600);
    expect(startzeile(f, bOrt)).not.toContain(SENTINEL);
    // ...und die Rücknahme selbst kommt zurück: die Gabe gilt wieder
    const [wieder] = await life(f, [als(a, post(`/api/self/verlauf/${weg}/zurueck`, { why: "doch noch gebraucht" }))]);
    ok(wieder);
    const [leihWieder] = await life(f, [als(tokenOf(f, 2), get(`/api/self/context/${PACK.id}`))]);
    expect(leihWieder?.status).toBe(200);
  }, LIFE_DEADLINE_MS * 10);
});
