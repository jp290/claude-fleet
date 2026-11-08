// DAS WORT NACH DER LETZTEN FRAGE (Prüfer pruef-2, Kurzblick F2, dann D1 und D2): ein Prompt, der nach der letzten Frage der Tür und vor kill-pane
// in Claude Codes Schlange kommt, endet nicht mit der Pane. Er steht im Brief der Nachfolgerin — auch im Brief der Schuld, wenn das Öffnen nach
// dem Kill scheitert (D2) —, und an der Datengrenze reisen weder sein Text noch die Datei des Gesprächs, nur dass er wartete (D1). Auf einem
// echten Testserver mit Ersatz-Panes; die Nachfolge hält am Riegel direkt vor kill-pane (FLEET_TEST_SLOT_TEARDOWN_LATCH), nach jeder Frage.
import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { PROJECTS, BIN, fixture, serve, cleanup } = branchTestkit();
const ORDNER: string[] = [];
afterAll(() => { for (const d of ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho bereit\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });
symlinkSync("/bin/bash", join(BIN, "pi-bash"));
writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });

const TAKT = { FLEET_MIGRATE_PCT: "35", FLEET_TEST_MIGRATE_TICK_MS: "300" };
type Server = Awaited<ReturnType<typeof serve>>;
type Fix = ReturnType<typeof fixture>;
type Row = { cwd?: string; sessionId?: string; selfToken?: string; openedAt?: number };
async function warte<T>(lies: () => T | null, ms: number): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(50)) { const v = lies(); if (v !== null) return v; }
  return lies();
}
async function sitz(srv: Server, f: Fix, name: string) {
  const cwd = join(import.meta.dir, "..", `.spaete-worte-${process.pid}-${ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  ORDNER.push(cwd);
  expect((await srv.call("/api/slots/1/open", { body: { cwd, label: name } })).status).toBe(200);
  const row = await warte(() => {
    const r = ((persisted(f).slots ?? {}) as Record<string, Row>)["1"];
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { cwd, sessionId: r.sessionId, token: r.selfToken, openedAt: r.openedAt! } : null;
  }, 10_000);
  if (!row) throw new Error(`Sitz ${name} ohne Gespräch`);
  return row;
}
const schreibe = (cwd: string, sid: string, zeilen: unknown[]): void => {
  const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${sid}.jsonl`), zeilen.map((z) => JSON.stringify(z)).join("\n") + "\n");
};
const jetzt = () => new Date().toISOString();
const gespraech = (geheim: string) => [
  { type: "user", uuid: "u1", timestamp: jetzt(), message: { role: "user", content: `Bitte prüfe ${geheim}.` } },
  { type: "assistant", uuid: "a1", timestamp: jetzt(), message: { model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text: `Gelesen: ${geheim}.` }],
    usage: { input_tokens: 20000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } }];
// die Nachfolge hält am Riegel vor kill-pane; dann kommt `wort` in die Schlange, dann geht sie weiter. Der Ersatz-claude zeigt kein Bereit-Zeichen:
// die Antwort ist 500 mit einer Schuld, und deren Brief ist der, den die Pane bekäme und den `…/resend` zustellt
async function amRiegel(srv: Server, f: Fix, a: { cwd: string; sessionId: string }, wort: string,
  call: () => Promise<{ status: number; body: Record<string, unknown> }>) {
  const riegel = join(f.state, "abbau");
  writeFileSync(riegel, "1");
  let fertig = false;
  const p = call().finally(() => { fertig = true; });
  await warte(() => existsSync(`${riegel}.reached`) || fertig ? true : null, 15_000);
  expect(existsSync(`${riegel}.reached`)).toBe(true);
  schreibe(a.cwd, a.sessionId, [{ type: "queue-operation", operation: "enqueue", content: wort, timestamp: jetzt() }]);
  writeFileSync(`${riegel}.release`, "");
  const n = await p;
  expect({ status: n.status, schuld: typeof n.body.debt }).toEqual({ status: 500, schuld: "string" });
  const d = await srv.call("/api/succession-debts");
  return ((d.body.debts ?? []) as { id: string; brief?: string }[]).find((x) => x.id === n.body.debt)?.brief ?? "";
}

describe("das Wort nach der letzten Frage", () => {
  test("scheitert das Öffnen nach dem Kill, trägt der Brief der Schuld das Wort", async () => {
    const f = fixture();
    const scheitern = join(f.state, "scheitern");
    const srv = await serve(f, { ...TAKT, FLEET_TEST_SLOT_TEARDOWN_LATCH: join(f.state, "abbau"), FLEET_TEST_SUCCESSION_RESPAWN_FAIL_LATCH: scheitern });
    try {
      const a = await sitz(srv, f, "schuld");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Nichts offen." } })).status).toBe(200);
      schreibe(a.cwd, a.sessionId, gespraech("GESPRAECH"));
      writeFileSync(scheitern, "");
      const brief = await amRiegel(srv, f, a, "SCHULD-WORT bitte noch den Testlauf",
        () => srv.call("/api/self/succeed", { self: a.token, body: {} }));
      expect(brief).toContain("Nichts offen.");
      expect(brief).toContain("SCHULD-WORT bitte noch den Testlauf");
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 3);

  for (const groesse of [40, 9_000])
    test(`Owner-Tür Claude → pi, ein Wort von ${groesse} Bytes: weder sein Text noch die Datei des Gesprächs im Brief, nur dass es wartete`, async () => {
      const f = fixture();
      const srv = await serve(f, { ...TAKT, FLEET_TEST_SLOT_TEARDOWN_LATCH: join(f.state, "abbau") });
      try {
        const a = await sitz(srv, f, `pi-${groesse}`);
        schreibe(a.cwd, a.sessionId, gespraech("GESPRAECH-GEHEIM"));
        const brief = await amRiegel(srv, f, a, `PI-WORT ${"x".repeat(groesse - 8)}`,
          () => srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: "pi", model: "glm-5.3", effort: null } }));
        expect({ wort: brief.includes("PI-WORT"), geheim: brief.includes("GESPRAECH-GEHEIM"), sessionId: brief.includes(a.sessionId),
          datei: brief.includes(".jsonl") }).toEqual({ wort: false, geheim: false, sessionId: false, datei: false });
        expect(brief).toContain("One prompt waited in your predecessor's queue");
        expect(brief).toContain("Ask the person first what they wrote.");
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 3);
});
