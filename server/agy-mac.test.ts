// The pane line of an agy seat on the Mac (server/agy-mac.ts), RUN in sh with a stand-in `agy` that writes down what it got:
// its arguments, its environment word for the account line, and the rule files each --add-dir folder hands it.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agyMacZeile } from "./agy-mac";
import { AGY_START_TEIL_BYTES, agyStartOrdner, agyStartTeileWorte } from "./agy-zustand";

const root = mkdtempSync(join(tmpdir(), "fleet-agy-mac-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const quote = (v: string): string => `'${v.replaceAll("'", `'\\''`)}'`;
const bin = join(root, "bin");
mkdirSync(bin);
const log = join(root, "agy.log");
// the stand-in: one argument per line, then the hide word, then per --add-dir folder the bytes of its GEMINI.md
writeFileSync(join(bin, "agy"), `#!/bin/sh\n: > '${log}'\nfor a in "$@"; do printf 'arg %s\\n' "$a" >> '${log}'; done\n`
  + `printf 'hide %s\\n' "$AGY_CLI_HIDE_ACCOUNT_INFO" >> '${log}'\n`);
chmodSync(join(bin, "agy"), 0o755);

const lockFile = join(root, "locks", "folder.lock");
const cwd = "/Users/someone/work folder";
// the parts folder of a start for this line's working folder (server/agy-zustand.ts#agyStartOrdner)
const startOrdner = (startDatei: string): string => agyStartOrdner(startDatei, join(root, "start"), cwd);
const zeile = (o: { startDatei: string | null; resume?: boolean; sessionId?: string | null; path?: string; shell?: string }): string =>
  agyMacZeile({ model: "gemini-4-neon-high", resume: o.resume ?? false, sessionId: o.sessionId ?? null, realCwd: cwd,
    startDatei: o.startDatei, startRoot: join(root, "start"), lockFile, pathExport: `PATH='${o.path ?? `${bin}:/usr/bin:/bin`}'; export PATH; `,
    shell: o.shell ?? "true", quote });
// the pane's shell on this Mac is zsh (tmux's default), on Linux sh: the line runs under both
const lauf = (o: { startDatei: string | null; resume?: boolean; sessionId?: string | null; path?: string; shell?: string }): { out: string; args: string[]; hide: string | null } => {
  rmSync(log, { force: true });
  const r = Bun.spawnSync([o.shell ?? "sh", "-c", zeile(o)]);
  expect(r.exitCode).toBe(0);
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  return { out: r.stdout.toString() + r.stderr.toString(), args: text.split("\n").filter((l) => l.startsWith("arg ")).map((l) => l.slice(4)),
    hide: text.split("\n").find((l) => l.startsWith("hide "))?.slice(5) ?? null };
}
const ordnerNach = (args: string[]): string[] => args.flatMap((a, i) => (args[i - 1] === "--add-dir" ? [a] : []));
// the start's own parts: every rule folder but 000, the rule that names the working folder (maengel 447)
const teileNach = (args: string[]): string[] => ordnerNach(args).filter((d) => !d.endsWith("/000"));

describe("agy on the Mac: the pane line", () => {
  test("a start longer than agy's 24 000-byte rule cap reaches agy whole, in parts under the cap, in order", () => {
    // umlauts are two bytes each: the cut counts bytes, not characters
    const zeilen = Array.from({ length: 900 }, (_, i) => `Zeile ${i}: Fleets Start für einen Sitz, mit Umlauten äöü, damit Bytes zählen.`);
    const text = `${zeilen.join("\n")}\n`;
    const startDatei = join(root, `${"a".repeat(32)}.md`);
    writeFileSync(startDatei, text);
    expect(Buffer.byteLength(text)).toBeGreaterThan(3 * 24_000);
    const { args, hide } = lauf({ startDatei });
    // first the rule that names the working folder, then the start's own parts
    expect(ordnerNach(args)[0]).toBe(join(startOrdner(startDatei), "000"));
    expect(readFileSync(join(ordnerNach(args)[0], "GEMINI.md"), "utf8")).toStartWith(`Your working folder is ${cwd}: `);
    const ordner = teileNach(args);
    expect(ordner.length).toBeGreaterThanOrEqual(4);
    const teile = ordner.map((d) => readFileSync(join(d, "GEMINI.md")));
    for (const t of teile) expect(t.length).toBeLessThanOrEqual(AGY_START_TEIL_BYTES);
    expect(Buffer.concat(teile).toString("utf8")).toBe(text);
    // owner-only: the start can carry the purpose the person wrote
    expect(statSync(join(ordner[0], "GEMINI.md")).mode & 0o077).toBe(0);
    expect(args).toContain("--settings");
    expect(args[args.indexOf("--settings") + 1]).toBe(JSON.stringify({ trustedWorkspaces: ["/Users/someone/work folder"] }));
    expect(args.slice(0, 2)).toEqual(["--model", "gemini-4-neon-high"]);
    expect(args).not.toContain("--continue");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(hide).toBe("1");
  });

  test("a second seat with the same start reads the folder already made, and a restart continues its folder's conversation", () => {
    const startDatei = join(root, `${"a".repeat(32)}.md`);
    const vorher = readdirSync(startOrdner(startDatei));
    const { args } = lauf({ startDatei, resume: true });
    expect(readdirSync(startOrdner(startDatei))).toEqual(vorher);
    expect(ordnerNach(args).length).toBe(vorher.length);
    expect(args.at(-1)).toBe("--continue");
  });

  test("FIX-AUFTRAG 1: a pinned seat restarts into --conversation <id>, an unpinned one into --continue, a non-UUID into --continue", () => {
    const gepinnt = "5e8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
    expect(lauf({ startDatei: null, resume: true, sessionId: gepinnt }).args.at(-2)).toBe("--conversation");
    expect(lauf({ startDatei: null, resume: true, sessionId: gepinnt }).args.at(-1)).toBe(gepinnt);
    expect(lauf({ startDatei: null, resume: true, sessionId: null }).args.at(-1)).toBe("--continue");
    // eine id, die keine UUID ist, kommt nie in eine Zeile (sie stünde in Anführungszeichen)
    expect(lauf({ startDatei: null, resume: true, sessionId: "x'; touch /tmp/pwned" }).args.at(-1)).toBe("--continue");
  });

  test("without a start agy gets no rule folder; without agy on PATH, or without the start file, no agy starts and the pane says why", () => {
    expect(ordnerNach(lauf({ startDatei: null }).args)).toEqual([]);
    const ohneAgy = lauf({ startDatei: null, path: "/usr/bin:/bin" });
    expect(ohneAgy.args).toEqual([]);
    expect(ohneAgy.out).toContain("agy is not installed on this Mac");
    const fehlt = lauf({ startDatei: join(root, `${"c".repeat(32)}.md`) });
    expect(fehlt.args).toEqual([]);
    expect(fehlt.out).toContain("could not prepare this seat start");
    expect(existsSync(startOrdner(join(root, `${"c".repeat(32)}.md`)))).toBe(false);
  });

  test("one agy seat per folder: while another pane holds the folder's lock no agy starts; after it ends the next one does", async () => {
    const zsh = existsSync("/bin/zsh") ? "/bin/zsh" : "sh";
    const frei = join(root, "frei");
    // a holder that takes the lock the line's own way, then waits until the test lets it go
    const halter = Bun.spawn(["sh", "-c", `mkdir -p '${join(root, "locks")}' && exec 9>>'${lockFile}' && `
      + `/usr/bin/perl -MFcntl=:flock -e 'open(F, ">&=9") && flock(F, LOCK_EX | LOCK_NB) || exit 1' && echo held && while [ ! -f '${frei}' ]; do sleep 0.05; done`],
      { stdout: "pipe" });
    const { value } = await halter.stdout.getReader().read();
    expect(new TextDecoder().decode(value)).toContain("held");
    for (const shell of ["sh", zsh]) {
      const besetzt = lauf({ startDatei: null, shell });
      expect(besetzt.args).toEqual([]);
      expect(besetzt.out).toContain("another agy seat runs in this folder");
    }
    writeFileSync(frei, "");
    await halter.exited;
    for (const shell of ["sh", zsh]) expect(lauf({ startDatei: null, shell }).args.slice(0, 2)).toEqual(["--model", "gemini-4-neon-high"]);
  });

  // bash (and macOS /bin/sh, which is bash) parks fd 9 on fd 10 for `exec cmd 9>&-` and the exec'd shell keeps it: the plain
  // shell left in the pane would hold the folder's lock until the pane closed (second look of the check, 20.11.)
  test("the plain shell the pane falls back to holds no lock, under sh, bash and zsh, after agy ended and after a refused start", () => {
    const probe = join(root, "probe.sh");
    const out = join(root, "probe.out");
    writeFileSync(probe, `#!/bin/sh\nif /usr/bin/perl -MFcntl=:flock -e 'open(F, ">>", $ARGV[0]) && flock(F, LOCK_EX | LOCK_NB) || exit 1' '${lockFile}'; `
      + `then echo free; else echo held; fi > '${out}'\n`);
    chmodSync(probe, 0o755);
    for (const shell of ["sh", "bash", ...(existsSync("/bin/zsh") ? ["/bin/zsh"] : [])]) {
      for (const startDatei of [null, join(root, `${"e".repeat(32)}.md`)]) {
        rmSync(out, { force: true });
        const r = Bun.spawnSync([shell, "-c", zeile({ startDatei, shell: `'${probe}'` })]);
        expect(r.exitCode).toBe(0);
        expect(`${shell} ${startDatei ? "refused" : "ended"}: ${readFileSync(out, "utf8").trim()}`).toBe(`${shell} ${startDatei ? "refused" : "ended"}: free`);
      }
    }
  });

  test("two seats building the same start at once leave one folder and no copy inside it", async () => {
    const startDatei = join(root, `${"d".repeat(32)}.md`);
    writeFileSync(startDatei, `${"x".repeat(80)}\n`.repeat(40_000));
    const ziel = startOrdner(startDatei);
    for (let i = 0; i < 5; i++) {
      rmSync(ziel, { recursive: true, force: true });
      const words = agyStartTeileWorte(startDatei, join(root, "start"), cwd, quote, "true");
      await Promise.all([1, 2].map(() => Bun.spawn(["sh", "-c", words]).exited));
      expect(readdirSync(ziel).every((n) => /^\d{3}$/.test(n))).toBe(true);
    }
  }, 60_000);
});
