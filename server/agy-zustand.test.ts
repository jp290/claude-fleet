// The outer shell's words that make an agy seat's state ready (server/agy-zustand.ts), RUN in a shell against a state the seat
// could have shaped: the seat writes its state folder inside its fence, the outer shell writing into it runs unfenced. So a link
// the seat planted there must never carry a write of Fleet's to a file of the person, and a second seat in the folder starts nothing.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { agyZustandWorte } from "./agy-zustand";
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
  const person = join(w, "person"), state = join(w, "agent/sessions/--w--"), cwd = join(w, "work");
  for (const d of [join(person, ".gemini/antigravity-cli"), state, join(w, "agent/locks"), cwd]) mkdirSync(d, { recursive: true });
  const token = join(person, ".gemini/antigravity-cli/antigravity-oauth-token");
  writeFileSync(token, "TOKEN-OF-THE-PERSON");
  const theirs = join(person, ".gemini/antigravity-cli/settings.json");
  writeFileSync(theirs, '{"trustedWorkspaces":["/home/person"]}');
  writeFileSync(join(person, ".gemini/GEMINI.md"), "HIS OWN RULES");
  const start = join(w, "start.md");
  writeFileSync(start, "FLEET START");
  const run = (o: { busy?: boolean; startDatei?: string | null; mcpJson?: string | null } = {}) => {
    const words = agyZustandWorte({ stateDir: state, lockFile: join(w, "agent/locks/--w--.lock"), tokenFile: token, realCwd: cwd,
      startDatei: o.startDatei === undefined ? start : o.startDatei, quote: (v) => `'${v}'`, busy: "BUSY-LINE", failed: "FAILED-LINE", shell: "true",
      mcp: { file: join(state, ".gemini/config/mcp_config.json"), json: o.mcpJson ?? null } });
    const r = spawnSync("/bin/sh", ["-c", `${words}echo PREPARED`], { encoding: "utf8",
      env: { PATH: `${bin}:/usr/bin:/bin`, ...(o.busy ? { FLEET_TEST_LOCK_BUSY: "1" } : {}) } });
    return r.stdout;
  };
  return { w, person, state, cwd, token, theirs, run, a: join(state, ".gemini/antigravity-cli") };
}

describe("agy: the state the seat could have shaped", () => {
  test("a fresh state: token copy owner-only, the folder trusted, Fleet's start as GEMINI.md", () => {
    const x = welt();
    expect(x.run()).toBe("PREPARED\n");
    expect(readFileSync(join(x.a, "antigravity-oauth-token"), "utf8")).toBe("TOKEN-OF-THE-PERSON");
    expect(statSync(join(x.a, "antigravity-oauth-token")).mode & 0o077).toBe(0);
    expect(JSON.parse(readFileSync(join(x.a, "settings.json"), "utf8")).trustedWorkspaces).toEqual([x.cwd]);
    expect(readFileSync(join(x.state, ".gemini/GEMINI.md"), "utf8")).toBe("FLEET START");
    expect(x.run({ startDatei: null })).toBe("PREPARED\n");
    expect(existsSync(join(x.state, ".gemini/GEMINI.md"))).toBe(false);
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
    rmSync(join(x.state, ".gemini/GEMINI.md"));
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
