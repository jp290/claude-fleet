// Mangel 71: ein Handlauf, der noch auf sein Band WARTET, wenn die ssh-Sitzung abbricht, blieb als Waise
// (ppid 1) stehen, nahm die Sperre, sobald sie frei wurde, und fuhr den Lauf unbeobachtet. Gefahren wird hier
// der Warte-Block aus ci/band-run.sh selbst (zwischen den Markern band-wait), mit einem nachgestellten flock:
// der Mac hat keins, und ein echtes Band soll diese Prüfung nicht brauchen.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const block = ((): string => {
  const sh = readFileSync(join(import.meta.dir, "band-run.sh"), "utf8");
  const m = /^# >>> band-wait[^\n]*\n([\s\S]*?)^# <<< band-wait$/m.exec(sh);
  if (!m) throw new Error("ci/band-run.sh hat keinen Block zwischen # >>> band-wait und # <<< band-wait");
  return m[1]!;
})();

// flock: -n ist immer belegt; -w <s> wartet <s> Sekunden und bekommt das Band erst, wenn die Datei `frei` liegt
const fixture = (): { dir: string; script: string } => {
  const dir = mkdtempSync(join(tmpdir(), "band-wait-"));
  dirs.push(dir);
  writeFileSync(join(dir, "flock"), `#!/bin/sh\ncase "$1" in -n) exit 1 ;; -w) sleep "$2"; [ -f "${dir}/frei" ] ;; *) sleep 20 ;; esac\n`);
  chmodSync(join(dir, "flock"), 0o755);
  const script = `PATH="${dir}:$PATH"; ts() { date +%T; }; CI_HOME="${dir}"; BAND=5; BAND_WAIT_POLL_S=1; CALLER=$PPID\n`
    + `exec 9> "${dir}/band-5.lock"\n${block}echo "hat Band $BAND"\n`;
  writeFileSync(join(dir, "wait.sh"), script);
  return { dir, script: join(dir, "wait.sh") };
};
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (ok: () => boolean, ms: number): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (ok()) return true; await Bun.sleep(100); }
  return ok();
};

describe("band-run: ein wartender Lauf, dessen Aufrufer weg ist, nimmt das Band nicht (Mangel 71)", () => {
  test("der Aufrufer stirbt, während das Band belegt ist: der Wartende endet ohne das Band und sagt warum", async () => {
    const { dir, script } = fixture();
    // der äußere sh steht für die ssh-Sitzung; der innere ist der Lauf auf dem Helfer
    const outer = Bun.spawn(["sh", "-c", `sh "${script}" > "${dir}/out" 2>&1 & echo $! > "${dir}/pid"; wait`]);
    expect(await until(() => existsSync(join(dir, "pid")) && existsSync(join(dir, "out")) && readFileSync(join(dir, "out"), "utf8").includes("wartet"), 5_000)).toBe(true);
    const inner = Number(readFileSync(join(dir, "pid"), "utf8").trim());
    outer.kill("SIGKILL");
    writeFileSync(join(dir, "frei"), "");   // erst jetzt würde das Band frei: eine Waise nähme es
    expect(await until(() => !alive(inner), 8_000)).toBe(true);
    const out = readFileSync(join(dir, "out"), "utf8");
    expect(out).toContain("Aufrufer weg");
    expect(out).not.toContain("hat Band");
  });
  test("solange der Aufrufer lebt, wartet der Lauf und bekommt das Band, sobald es frei ist", async () => {
    const { dir, script } = fixture();
    const outer = Bun.spawn(["sh", "-c", `sh "${script}"`], { stdout: "pipe", stderr: "pipe" });
    await Bun.sleep(1_500);
    writeFileSync(join(dir, "frei"), "");
    expect(await outer.exited).toBe(0);
    const out = await new Response(outer.stdout).text();
    expect(out).toContain("wartet auf Band 5");
    expect(out).toContain("hat Band 5");
    expect(out).not.toContain("Aufrufer weg");
  });
});
