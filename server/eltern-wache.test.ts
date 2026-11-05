// Ein Kind, dessen Elternprozess stirbt, geht mit — und ein Nachbar-Server des Testkits überlebt einen getöteten Testlauf nicht.
// Am 30.10. standen 13 Nachbar-Server (server/nachbar.drive.ts) bis zu 20 h als Waisen am Workhorse: ein Testlauf, den eine
// Zeitgrenze mit SIGKILL beendet, kommt nie zu `cleanup`.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lebt, stirbMitEltern } from "./eltern-wache";

const bisWahr = async (frage: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  const ende = Date.now() + ms;
  while (Date.now() < ende) { if (await frage()) return true; await Bun.sleep(50); }
  return frage();
};

describe("ein Kind stirbt mit seinem Elternprozess", () => {
  test("die Wache endet das Kind erst, wenn der Elternprozess fehlt", async () => {
    const eltern = Bun.spawn(["sleep", "30"]);
    let beendet = false;
    const halt = stirbMitEltern(eltern.pid, 50, () => { beendet = true; });
    try {
      await Bun.sleep(300);
      expect(beendet).toBe(false);
      eltern.kill("SIGKILL");
      await eltern.exited;
      expect(await bisWahr(() => beendet, 2000)).toBe(true);
    } finally { halt(); eltern.kill("SIGKILL"); }
  });

  test("ein Nachbar-Server lauscht nicht weiter, wenn sein Testlauf mit SIGKILL endet", async () => {
    const ordner = mkdtempSync(join(tmpdir(), "eltern-wache-"));
    const lauf = join(ordner, "lauf.ts");
    // ein Testlauf, wie bun test ihn fährt: Kit, Fixture, Nachbar-Server — dann wartet er, bis die Zeitgrenze ihn tötet
    writeFileSync(lauf, `import { branchTestkit } from ${JSON.stringify(join(import.meta.dir, "branches-testkit.ts"))};
import { stirbMitEltern } from ${JSON.stringify(join(import.meta.dir, "eltern-wache.ts"))};
// stirbt dieser Test selbst ohne Aufräumen, geht auch sein Lauf mit
stirbMitEltern(${process.pid});
const { TMP, fixture, serve } = branchTestkit();
const s = await serve(fixture());
console.log(JSON.stringify({ url: s.url, tmp: TMP }));
setInterval(() => {}, 1000);
`);
    const p = Bun.spawn([process.execPath, lauf], { stdout: "pipe", stderr: "pipe" });
    let tmp = "";
    try {
      const reader = p.stdout.getReader();
      let out = "";
      while (!out.includes("\n")) { const r = await reader.read(); if (r.done) break; out += new TextDecoder().decode(r.value); }
      if (!out.includes("\n")) throw new Error(`Lauf kam nicht hoch: ${(await new Response(p.stderr).text()).slice(-1500)}`);
      const { url, tmp: t } = JSON.parse(out.trim().split("\n")[0]!) as { url: string; tmp: string };
      tmp = t;
      // „lauscht“ heißt: der Port nimmt Verbindungen an — ein Server, der gerade langsam antwortet, lauscht trotzdem
      const { port } = new URL(url);
      const lauscht = async () => {
        try {
          const sock = await Bun.connect({ hostname: "127.0.0.1", port: Number(port), socket: { data() {} } });
          sock.end();
          return true;
        } catch { return false; }
      };
      if (!(await bisWahr(lauscht, 5000)))
        throw new Error(`der Nachbar lauscht nicht, obwohl sein Lauf ${lebt(p.pid) ? "lebt" : "schon tot ist"}`);
      p.kill("SIGKILL");
      await p.exited;
      expect(lebt(p.pid)).toBe(false);
      // die Wache fragt jede Sekunde; drei Takte Luft
      expect(await bisWahr(async () => !(await lauscht()), 4000)).toBe(true);
    } finally {
      p.kill("SIGKILL");
      if (tmp) rmSync(tmp, { recursive: true, force: true });
      rmSync(ordner, { recursive: true, force: true });
    }
  }, 60_000);
});
