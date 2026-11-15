// Mangel 379: eine Ereigniszeile, die im letzten Augenblick vor einem SIGTERM eingereiht wurde, steht danach auf der Platte. Ein Kindprozess
// reiht zuerst ein Schreiben in eine Röhre ein (es hängt, bis jemand aus ihr liest, und hält so die eine Schreibkette von persist.ts an) und
// dahinter die Zeile, um die es geht; dann bekommt er das Signal. Der alte Handler (Freigabe, `process.exit(0)`) verliert die Zeile, der neue
// (server-ende.ts#endeAufSignal) wartet auf die Kette, und ohne Leser endet er trotzdem nach seiner Grenze.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TMP = mkdtempSync(join(tmpdir(), "server-ende-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const KIND = `
import { appendEvent } from ${JSON.stringify(join(import.meta.dir, "persist.ts"))};
import { appendFileSync } from "node:fs";
import { endeAufSignal, serverEndet } from ${JSON.stringify(join(import.meta.dir, "server-ende.ts"))};
const [rohr, datei, art, ms] = process.argv.slice(2);
if (art === "alt") for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { process.exit(0); });
else endeAufSignal(() => { appendFileSync(datei + ".frei", "x"); }, undefined, Number(ms));
// was ein Merge-Check-Kind sähe, das mit dem Server stirbt: der Server endet gerade (server.ts#startBranchCheck lässt die Marke dann liegen)
for (const sig of ["SIGTERM", "SIGHUP"]) process.on(sig, () => setTimeout(() => appendFileSync(datei + ".endet", String(serverEndet())), 50));
void appendEvent(rohr, { vorne: true });
void appendEvent(datei, { letzte: true });
process.stdout.write("bereit\\n");
setInterval(() => {}, 1000);
`;

let n = 0;
async function lauf(art: "alt" | "neu", signal: "SIGTERM" | "SIGHUP", leserNachMs: number | null, ms = 2000) {
  const dir = join(TMP, `l${++n}`);
  Bun.spawnSync(["mkdir", "-p", dir]);
  const rohr = join(dir, "rohr"), datei = join(dir, "audit.jsonl"), skript = join(dir, "kind.ts");
  await Bun.write(skript, KIND);
  expect(Bun.spawnSync(["mkfifo", rohr]).exitCode).toBe(0);
  const kind = Bun.spawn([process.execPath, skript, rohr, datei, art, String(ms)], { stdout: "pipe", stderr: "pipe" });
  const leser = kind.stdout.getReader();
  let aus = "";
  while (!aus.includes("bereit")) { const r = await leser.read(); if (r.done) break; aus += new TextDecoder().decode(r.value); }
  const t0 = Date.now();
  kind.kill(signal);
  let cat: ReturnType<typeof Bun.spawn> | null = null;
  const leserUhr = leserNachMs === null ? null : setTimeout(() => { cat = Bun.spawn(["cat", rohr], { stdout: "ignore" }); }, leserNachMs);
  const code = await kind.exited;
  const dauer = Date.now() - t0;
  if (leserUhr) clearTimeout(leserUhr);
  (cat as ReturnType<typeof Bun.spawn> | null)?.kill();
  const lies = (f: string): string => existsSync(f) ? readFileSync(f, "utf8") : "";
  return { code, dauer, zeile: lies(datei).includes('"letzte":true'), endet: lies(`${datei}.endet`), frei: lies(`${datei}.frei`).length };
}

describe("das Ende des Servers auf ein Signal", () => {
  test("der alte Handler verliert die Zeile, die hinter einem hängenden Schreiben stand", async () => {
    const r = await lauf("alt", "SIGTERM", null);
    expect(r).toMatchObject({ code: 0, zeile: false });
  }, 10_000);

  for (const signal of ["SIGTERM", "SIGHUP"] as const)
    test(`${signal}: der neue Handler wartet auf die Kette, die Zeile steht danach auf der Platte`, async () => {
      const r = await lauf("neu", signal, 300);
      expect(r).toMatchObject({ code: 0, zeile: true });
      // während des Wartens weiß der Prozess, dass er endet; die Sperre gibt er am Anfang und vor dem Ende frei
      expect(r.endet).toBe("true");
      expect(r.frei).toBe(2);
      expect(r.dauer).toBeGreaterThanOrEqual(250);
      expect(r.dauer).toBeLessThan(2000);
    }, 10_000);

  test("ohne Leser endet der neue Handler nach seiner Grenze, statt am Signal zu hängen", async () => {
    const r = await lauf("neu", "SIGTERM", null, 600);
    expect(r.code).toBe(0);
    expect(r.zeile).toBe(false);
    expect(r.dauer).toBeGreaterThanOrEqual(550);
    expect(r.dauer).toBeLessThan(3000);
  }, 10_000);
});
