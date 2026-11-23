// EIN AGY-SITZ BINDET SEIN NEUES GESPRÄCH NACH (Richtung Schritt 3: was du siehst, ist, was läuft). Am 23.11. hielt Fleet für Slot 1
// das erste Gespräch fest, das am Kontingent endete; nach `/login` begann derselbe agy-Prozess ein neues, und die Übersicht sagte
// „no transcript read for this seat“. Hier am echten Testserver (Mac: die Bindung knüpft über den Halter der presence-Lock): der
// Ersatz-agy hält die Lock, die der Test in `halte` schreibt. Hält er die gebundene noch, bleibt sie; hält ein fremder Prozess das neue
// Gespräch, bleibt sie; hält die Pane selbst das neue, bindet Fleet es nach, mit agy_rebind von alt nach neu. Erfundene agy-Dateien.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";

const { BIN, KIT_HOME, fixture, serve, cleanup } = branchTestkit();
const ORDNER: string[] = [];
const FREMDE: { kill: () => void }[] = [];
afterAll(() => { for (const p of FREMDE) p.kill(); for (const d of ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
const CLI = join(KIT_HOME, ".gemini", "antigravity-cli");
symlinkSync("/bin/bash", join(BIN, "agy-bash"));
// the stand-in agy holds exactly the lock `halte` names, and lets go of it when the name changes (fd 9; its sleep runs with fd 9
// closed, a child holding it would be a second holder)
writeFileSync(join(BIN, "agy"), `#!${join(BIN, "agy-bash")}\nC="$HOME/.gemini/antigravity-cli"; cur=""\n`
  + `while :; do w=$(cat "$C/halte" 2>/dev/null); if [ "$w" != "$cur" ] && [ -d "$C/presence" ]; then exec 9>&-; `
  + `if [ -n "$w" ]; then exec 9>>"$C/presence/$w.lock"; fi; cur=$w; fi; sleep 0.3 9>&-; done\n`, { mode: 0o755 });
if (process.platform === "darwin") symlinkSync("/usr/sbin/lsof", join(BIN, "lsof"));

const ALT = "5e8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
const NEU = "6f9a2b3c-4d5e-4f60-9a1b-2c3d4e5f6a7b";
// the rebind is throttled (server.ts#AGY_BIND_EVERY_MS, 15 s): past this, at least one more ask has run
const UEBER_DROSSEL_MS = 18_000;
async function warte<T>(lies: () => T | null | undefined, ms: number): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(200)) { const v = lies(); if (v) return v; }
  return lies() ?? null;
}

describe("agy bindet ein neues eigenes Gespräch nach", () => {
  test.skipIf(process.platform !== "darwin")("gehalten bleibt, fremd bleibt, das neue eigene wird gebunden", async () => {
    const f = fixture();
    const srv = await serve(f, { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent"), FLEET_GIT_TICK_MS: "1000" });
    try {
      const cwd = join(import.meta.dir, "..", `.agy-nachbinden-${process.pid}`);
      mkdirSync(cwd, { recursive: true });
      ORDNER.push(cwd);
      rmSync(CLI, { recursive: true, force: true });
      expect((await srv.call("/api/slots/1/open", { body: { cwd, label: "neon", harness: "agy" } })).status).toBe(200);
      mkdirSync(CLI, { recursive: true });
      const db = new Database(join(CLI, "conversation_summaries.db"));
      db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT, parent_conversation_id TEXT, last_modified_time TEXT, last_user_input_time TEXT)");
      for (const id of [ALT, NEU]) db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)")
        .run(id, JSON.stringify([`file://${cwd}`, `file://${realpathSync(cwd)}`]), "", "", "");
      db.close();
      for (const [id, ms] of [[ALT, -2000], [NEU, -1000]] as const) {
        const logs = join(CLI, "brain", id, ".system_generated", "logs");
        mkdirSync(logs, { recursive: true });
        writeFileSync(join(logs, "transcript_full.jsonl"), JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", step_index: 1,
          created_at: new Date(Date.now() + ms).toISOString(), content: `<USER_REQUEST>${id}</USER_REQUEST>` }) + "\n");
      }
      writeFileSync(join(CLI, "halte"), ALT);
      mkdirSync(join(CLI, "presence"), { recursive: true }); // last: the stand-in now takes ALT's lock
      const gebunden = () => ((persisted(f).slots ?? {}) as Record<string, { sessionId?: string }>)["1"]?.sessionId;
      expect(await warte(() => gebunden() === ALT || null, 40_000)).toBe(true);

      // the pane still holds the bound conversation, and a second of its folder lies there: the binding stays
      await Bun.sleep(UEBER_DROSSEL_MS);
      expect(gebunden()).toBe(ALT);

      // the pane lets go, and a process outside its tree (the person's terminal) holds the new conversation: the binding stays
      const fremd = Bun.spawn(["/bin/bash", "-c", `exec 9>>"${join(CLI, "presence", `${NEU}.lock`)}"; exec sleep 600 9>&-`]);
      FREMDE.push(fremd);
      writeFileSync(join(CLI, "halte"), "");
      await Bun.sleep(UEBER_DROSSEL_MS);
      expect(gebunden()).toBe(ALT);

      // the person's terminal ends, the pane's own agy holds the new conversation: Fleet binds it, from old to new
      fremd.kill();
      await fremd.exited;
      writeFileSync(join(CLI, "halte"), NEU);
      expect(await warte(() => gebunden() === NEU || null, 40_000)).toBe(true);
      const zeilen = readFileSync(join(f.state, "audit.jsonl"), "utf8").split("\n").filter((l) => l.includes('"agy_rebind"'));
      expect(zeilen.length).toBe(1);
      expect(zeilen[0]).toContain(`from=${ALT} to=${NEU}`);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 5);
});
