// The outer shell's words that make an agy seat's state ready (server/agy-zustand.ts), RUN in a shell against a state the seat
// could have shaped: the seat writes its state folder inside its fence, the outer shell writing into it runs unfenced. So a link
// the seat planted there must never carry a write of Fleet's to a file of the person, and a second seat in the folder starts nothing.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { AGY_START_TEIL_BYTES, agyStartOrdner, agyZustandWorte } from "./agy-zustand";
import { fleetSelbstMcpConfig } from "./selbst-mcp";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-agy-zustand-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
// flock is util-linux (the Workhorse); here a stand-in that answers as the lock would: busy when the test says so
const bin = join(root, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "flock"), `#!/bin/sh\n[ -z "$FLEET_TEST_LOCK_BUSY" ]\n`);
chmodSync(join(bin, "flock"), 0o755);

let n = 0;
function welt() {
  const w = join(root, `w${n++}`);
  const person = join(w, "person"), state = join(w, "agent/sessions/--w--"), cwd = join(w, "work"), startRoot = join(w, "agent/start");
  for (const d of [join(person, ".gemini/antigravity-cli"), state, join(w, "agent/locks"), cwd]) mkdirSync(d, { recursive: true });
  const token = join(person, ".gemini/antigravity-cli/antigravity-oauth-token");
  writeFileSync(token, "TOKEN-OF-THE-PERSON");
  const theirs = join(person, ".gemini/antigravity-cli/settings.json");
  writeFileSync(theirs, '{"trustedWorkspaces":["/home/person"]}');
  writeFileSync(join(person, ".gemini/GEMINI.md"), "HIS OWN RULES");
  const start = join(w, "start.md");
  writeFileSync(start, "FLEET START");
  const worte = (o: { startDatei?: string | null; mcpJson?: string | null; cwd?: string } = {}) =>
    agyZustandWorte({ stateDir: state, lockFile: join(w, "agent/locks/--w--.lock"), tokenFile: token, realCwd: o.cwd ?? cwd,
      startDatei: o.startDatei === undefined ? start : o.startDatei, startRoot, quote: (v) => `'${v}'`, busy: "BUSY-LINE", failed: "FAILED-LINE", shell: "true",
      mcp: { file: join(state, ".gemini/config/mcp_config.json"), json: o.mcpJson ?? null } });
  const run = (o: { busy?: boolean; startDatei?: string | null; mcpJson?: string | null } = {}) => {
    const r = spawnSync("/bin/sh", ["-c", `${worte(o)}echo PREPARED`], { encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, ...(o.busy ? { FLEET_TEST_LOCK_BUSY: "1" } : {}) } });
    return r.stdout;
  };
  // a second runner that hands "$@" on as the pane line does: agy reads one --add-dir per part folder
  const lauf = (o: { startDatei?: string | null; cwd?: string } = {}) => {
    const args = join(w, "args.out");
    const r = spawnSync("/bin/sh", ["-c", `${worte(o)}printf '%s\\n' "$@" > '${args}'`], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin` } });
    return { out: `${r.stdout}${r.stderr}`, args: existsSync(args) ? readFileSync(args, "utf8").split("\n").filter(Boolean) : null };
  };
  return { w, person, state, cwd, token, theirs, startRoot, run, lauf, a: join(state, ".gemini/antigravity-cli"),
    // the parts folder of the start file <name>.md for this world's working folder (agyStartOrdner)
    ordner: (name: string): string => agyStartOrdner(join(w, `${name}.md`), startRoot, cwd),
    teile: (name: string): string[] => readdirSync(agyStartOrdner(join(w, `${name}.md`), startRoot, cwd)).sort()
      .map((d) => join(agyStartOrdner(join(w, `${name}.md`), startRoot, cwd), d)) };
}
// the start's own parts among the --add-dir folders: every one but 000, the rule naming the working folder (maengel 447)
function startTeile(args: string[]): string[] {
  const ordner = args.flatMap((a, i) => (args[i - 1] === "--add-dir" ? [a] : []));
  expect(ordner[0]).toEndWith("/000");
  return ordner.slice(1);
}

describe("agy: the state the seat could have shaped", () => {
  test("a fresh state: token copy owner-only, the folder trusted, Fleet's start as rule folders named for agy, no GEMINI.md", () => {
    const x = welt();
    expect(x.run()).toBe("PREPARED\n");
    expect(readFileSync(join(x.a, "antigravity-oauth-token"), "utf8")).toBe("TOKEN-OF-THE-PERSON");
    expect(statSync(join(x.a, "antigravity-oauth-token")).mode & 0o077).toBe(0);
    expect(JSON.parse(readFileSync(join(x.a, "settings.json"), "utf8")).trustedWorkspaces).toEqual([x.cwd]);
    // Mängel 397: the start reaches agy only in part folders under agy's 24 000-byte rule cap, never as the one GEMINI.md
    expect(existsSync(join(x.state, ".gemini/GEMINI.md"))).toBe(false);
    expect(x.teile("start")).toEqual([join(x.ordner("start"), "000"), join(x.ordner("start"), "001")]);
    expect(readFileSync(join(x.ordner("start"), "001", "GEMINI.md"), "utf8")).toBe("FLEET START\n");
    expect(statSync(join(x.ordner("start"), "001", "GEMINI.md")).mode & 0o077).toBe(0);
    expect(statSync(join(x.ordner("start"), "000", "GEMINI.md")).mode & 0o077).toBe(0);
    expect(x.run({ startDatei: null })).toBe("PREPARED\n");
    expect(existsSync(join(x.state, ".gemini/GEMINI.md"))).toBe(false);
  });

  // agy works in its FIRST workspace folder BY PATH ORDER (measured 27.11. on agy 1.5.18, server/agy-zustand.ts "THE WORKING
  // FOLDER"), and Fleet's start root sorts before the seat's folder here as in every home: so the parts name the seat's folder
  test("agy works in its first workspace folder by path, a parts folder: the parts name each seat's own folder as its working folder (maengel 447)", () => {
    const x = welt();
    const zweiter = join(x.w, "work-zwei");
    mkdirSync(zweiter);
    const regelnFuer = (cwd: string): string[] => {
      const { args } = x.lauf({ cwd });
      const ordner = args!.flatMap((a, i) => (args![i - 1] === "--add-dir" ? [a] : []));
      // agy's rule as measured: its folders sorted by path, a duplicate once, and the first is where it works
      expect([...new Set([cwd, ...ordner])].sort()[0]).not.toBe(cwd);
      return ordner.map((d) => readFileSync(join(d, "GEMINI.md"), "utf8"));
    };
    const eins = regelnFuer(x.cwd);
    expect(eins[0]).toStartWith(`Your working folder is ${x.cwd}: `);
    expect(eins.slice(1).join("")).toBe("FLEET START\n");
    // a second folder with the same start gets its own rule, and the first folder's rule still names the first
    const zwei = regelnFuer(zweiter);
    expect(zwei[0]).toStartWith(`Your working folder is ${zweiter}: `);
    expect(zwei.slice(1).join("")).toBe("FLEET START\n");
    expect(regelnFuer(x.cwd)).toEqual(eins);
  });

  // MÄNGEL 397 ON LINUX (the Mac's own proof in server/agy-mac.test.ts): a start far over the 24 000-byte rule cap arrives
  // WHOLE, in parts each under the same cap the Mac uses, in order, each folder named by its own --add-dir
  test("a start over 24 000 bytes reaches agy whole, in parts under the cap, in order, and an old whole GEMINI.md goes", () => {
    const x = welt();
    // umlauts are two bytes each: the cut counts bytes, not characters
    const zeilen = Array.from({ length: 900 }, (_, i) => `Zeile ${i}: Fleets Start für einen Sitz, mit Umlauten äöü, damit Bytes zählen.`);
    const text = `${zeilen.join("\n")}\n`;
    const gross = join(x.w, "gross.md");
    writeFileSync(gross, text);
    expect(Buffer.byteLength(text)).toBeGreaterThan(3 * 24_000);
    const { args } = x.lauf({ startDatei: gross });
    const ordner = startTeile(args!);
    expect(ordner.length).toBeGreaterThanOrEqual(4);
    const teile = ordner.map((d) => readFileSync(join(d, "GEMINI.md")));
    for (const t of teile) expect(t.length).toBeLessThanOrEqual(AGY_START_TEIL_BYTES);
    expect(Buffer.concat(teile).toString("utf8")).toBe(text);
    expect(statSync(join(ordner[0]!, "GEMINI.md")).mode & 0o077).toBe(0);
    // the state carries NO whole GEMINI.md beside the parts, not even one a seat from before the split left
    mkdirSync(join(x.state, ".gemini"), { recursive: true });
    writeFileSync(join(x.state, ".gemini/GEMINI.md"), "DER ALTE, BESCHNITTENE ANFANG");
    expect(startTeile(x.lauf({ startDatei: gross }).args!).length).toBe(ordner.length);
    expect(existsSync(join(x.state, ".gemini/GEMINI.md"))).toBe(false);
    // a second seat with the same start reads the folders already made, and "$@" stays empty without a start
    const vorher = ordner.map((d) => readdirSync(d).sort());
    expect(x.lauf({ startDatei: gross }).args).toEqual(args);
    expect(ordner.map((d) => readdirSync(d).sort())).toEqual(vorher);
    expect(x.lauf({ startDatei: null })).toEqual({ out: "", args: [] });
    expect(x.lauf({ startDatei: join(x.w, "fehlt.md") }).out).toContain("could not prepare this seat start");
    expect(existsSync(x.ordner("fehlt"))).toBe(false);
  });

  // RUNDE 2 (a): ONE line longer than a part is hard-split — agy cuts a rule file over 24 000 bytes without a word, so the
  // awk cut backs out of UTF-8 continuation bytes and every part stays valid UTF-8, in order, under the cap
  test("a single line over 22 000 bytes is hard-split between characters, every part valid UTF-8, nothing lost", () => {
    const x = welt();
    const text = `${"ä".repeat(14_000)}\n${"ä".repeat(25_000)}\nnach der Langzeile.\n${"ö".repeat(30_000)}\n`;
    const gross = join(x.w, "langzeile.md");
    writeFileSync(gross, text);
    expect(Buffer.byteLength(text)).toBeGreaterThan(2 * AGY_START_TEIL_BYTES);
    const { args } = x.lauf({ startDatei: gross });
    const ordner = startTeile(args!);
    expect(ordner.length).toBeGreaterThanOrEqual(4);
    const teile = ordner.map((d) => readFileSync(join(d, "GEMINI.md")));
    for (const t of teile) {
      expect(t.length).toBeLessThanOrEqual(AGY_START_TEIL_BYTES);
      expect(() => new TextDecoder("utf-8", { fatal: true }).decode(t)).not.toThrow();
    }
    expect(Buffer.concat(teile).toString("utf8")).toBe(text);
    // a file whose last line carries no newline gains the one awk's print always added — as before the split
    const ohne = join(x.w, "ohne-zeilenende.md");
    writeFileSync(ohne, "kurz");
    x.lauf({ startDatei: ohne });
    expect(readFileSync(join(x.ordner("ohne-zeilenende"), "001", "GEMINI.md"), "utf8")).toBe("kurz\n");
  });

  test("bytes, die niemand gültig teilen kann (ungültiges UTF-8): das Teilen ENDET, jeder Teil bleibt unterm Cap, nichts geht verloren (Runde 3, b)", () => {
    const x = welt();
    const schlecht = Buffer.alloc(25_000, 0x80); // continuation bytes, no lead byte anywhere: no valid cut exists
    schlecht[schlecht.length - 1] = 0x0a;
    const datei = join(x.w, "ungueltig.md");
    writeFileSync(datei, schlecht);
    // the old backoff walked take below 1 forever and hung the start build (probe: ETIMEDOUT); the capped backoff
    // (3 steps, the most a valid sequence can hide) ends the part on the bad bytes, so the build ends promptly
    const { args } = x.lauf({ startDatei: datei });
    const ordner = startTeile(args!);
    expect(ordner.length).toBeGreaterThanOrEqual(2);
    const teile = ordner.map((d) => readFileSync(join(d, "GEMINI.md")));
    for (const t of teile) expect(t.length).toBeLessThanOrEqual(AGY_START_TEIL_BYTES);
    expect(Buffer.concat(teile).equals(schlecht)).toBe(true);
  });

  test("a planted link in place of settings.json: his file stays, the seat's becomes a plain file", () => {
    const x = welt();
    x.run();
    rmSync(join(x.a, "settings.json"));
    symlinkSync(x.theirs, join(x.a, "settings.json"));
    expect(x.run()).toBe("PREPARED\n");
    expect(readFileSync(x.theirs, "utf8")).toBe('{"trustedWorkspaces":["/home/person"]}');
    expect(lstatSync(join(x.a, "settings.json")).isSymbolicLink()).toBe(false);
  });

  test("the seat's .gemini as a link to HIS .gemini: his settings and his GEMINI.md stay, nothing new lands there", () => {
    const x = welt();
    symlinkSync(join(x.person, ".gemini"), join(x.state, ".gemini"));
    expect(x.run()).toBe("PREPARED\n");
    expect(readFileSync(x.theirs, "utf8")).toBe('{"trustedWorkspaces":["/home/person"]}');
    expect(readFileSync(join(x.person, ".gemini/GEMINI.md"), "utf8")).toBe("HIS OWN RULES");
    expect(existsSync(join(x.person, ".gemini/antigravity-cli/cache"))).toBe(false);
    expect(lstatSync(join(x.state, ".gemini")).isDirectory()).toBe(true);
  });

  test("a dangling token link: the token goes to no path the seat named, and GEMINI.md as a link deletes nothing of his", () => {
    const x = welt();
    x.run();
    const elsewhere = join(x.w, "leak.txt");
    rmSync(join(x.a, "antigravity-oauth-token"));
    symlinkSync(elsewhere, join(x.a, "antigravity-oauth-token"));
    // the state writes no GEMINI.md any more (Mängel 397: the start reaches agy only in parts) — but the start-clearing
    // rm runs on every start, and it must take a planted LINK, never the file it names
    symlinkSync(join(x.person, ".gemini/GEMINI.md"), join(x.state, ".gemini/GEMINI.md"));
    expect(x.run({ startDatei: null })).toBe("PREPARED\n");
    expect(existsSync(elsewhere)).toBe(false);
    expect(lstatSync(join(x.a, "antigravity-oauth-token")).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(x.person, ".gemini/GEMINI.md"), "utf8")).toBe("HIS OWN RULES");
  });

  test("a directory in place of settings.json refuses the start with its sentence", () => {
    const x = welt();
    x.run();
    rmSync(join(x.a, "settings.json"));
    mkdirSync(join(x.a, "settings.json"));
    expect(x.run()).toBe("FAILED-LINE\n");
  });

  test("a second seat in the same folder: the lock is held, nothing is written, the pane says why", () => {
    const x = welt();
    expect(x.run({ busy: true })).toBe("BUSY-LINE\n");
    expect(existsSync(join(x.state, ".gemini"))).toBe(false);
  });

  test("the fleet-self MCP server lands in the seat's own config; the paths are its only values", () => {
    const x = welt();
    const json = fleetSelbstMcpConfig({ name: "fleet-self", command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"] });
    expect(x.run({ mcpJson: json })).toBe("PREPARED\n");
    const file = join(x.state, ".gemini/config/mcp_config.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ mcpServers: { "fleet-self": { command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"], disabled: false } } });
    expect(statSync(file).mode & 0o077).toBe(0);
    expect(readFileSync(file, "utf8").includes("TOKEN-OF-THE-PERSON")).toBe(false);
  });

  test("a planted link in place of the config is replaced by a plain file, his file stays; no json takes the config away", () => {
    const x = welt();
    const file = join(x.state, ".gemini/config/mcp_config.json");
    const theirs = join(x.w, "his-mcp.json");
    writeFileSync(theirs, "HIS OWN SERVERS");
    const json = fleetSelbstMcpConfig({ name: "fleet-self", command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"] });
    expect(x.run({ mcpJson: json })).toBe("PREPARED\n");
    rmSync(file);
    symlinkSync(theirs, file);
    expect(x.run({ mcpJson: json })).toBe("PREPARED\n");
    expect(readFileSync(theirs, "utf8")).toBe("HIS OWN SERVERS");
    expect(lstatSync(file).isSymbolicLink()).toBe(false);
    expect(x.run({ mcpJson: null })).toBe("PREPARED\n");
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(theirs, "utf8")).toBe("HIS OWN SERVERS");
  });

  test("the seat plants .gemini/config as a link to HIS folder: the cut's rm takes the link, never his file (Prüfer)", () => {
    const x = welt();
    mkdirSync(join(x.state, ".gemini"));
    const theirsDir = join(x.w, "his-config");
    mkdirSync(theirsDir);
    const hisFile = join(theirsDir, "mcp_config.json");
    writeFileSync(hisFile, "HIS OWN SERVERS");
    symlinkSync(theirsDir, join(x.state, ".gemini/config"));
    expect(x.run({ mcpJson: null })).toBe("PREPARED\n");
    expect(readFileSync(hisFile, "utf8")).toBe("HIS OWN SERVERS");
    expect(existsSync(join(x.state, ".gemini/config"))).toBe(false); // the link went, no config dir was made for a cut seat
    expect(existsSync(join(x.state, ".gemini/config/mcp_config.json"))).toBe(false);
    // the writing branch stays safe over the same plant: the link goes, his folder keeps its file
    symlinkSync(theirsDir, join(x.state, ".gemini/config"));
    const json = fleetSelbstMcpConfig({ name: "fleet-self", command: "/usr/bin/bun", args: ["/fleet/server/selbst-mcp.ts"] });
    expect(x.run({ mcpJson: json })).toBe("PREPARED\n");
    expect(readFileSync(hisFile, "utf8")).toBe("HIS OWN SERVERS");
    expect(lstatSync(join(x.state, ".gemini/config")).isSymbolicLink()).toBe(false);
    expect(JSON.parse(readFileSync(join(x.state, ".gemini/config/mcp_config.json"), "utf8")).mcpServers["fleet-self"].command).toBe("/usr/bin/bun");
  });
});
