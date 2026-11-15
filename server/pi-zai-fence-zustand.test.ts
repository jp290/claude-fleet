// DER ZAUN FOLGT DEM ZUSTAND (Richtung Schritt 8): liegen fleet.json und .env im Zustandsordner außerhalb des Checkouts,
// sperrt der pi-Zaun sie dort genauso wie im Checkout, lesend und schreibend, ihre .bak-Geschwister eingeschlossen.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { piZaiBwrapArgs, piZaiFenceProfile, piZaiTmpFor, type PiZaiFenceInput } from "./pi-zai-fence";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-zaun-zustand-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home"), cwd = join(root, "work"), deny = join(root, "deny");
const agent = join(home, ".config/claude-fleet/pi-zai-agent");
// der Zustandsordner liegt hier in einer Öffnung (dem Arbeitsverzeichnis), damit ihn nur die Sperre schließen kann
const state = join(cwd, "fleet-state");
for (const d of [home, cwd, deny, agent, state]) mkdirSync(d, { recursive: true });
for (const f of ["fleet.json", "fleet.json.bak", ".env", ".env.bak-1", "streams.txt"]) writeFileSync(join(state, f), "x");
const input = (stateDir?: string): PiZaiFenceInput => ({
  home, fleetDir: join(root, "fleet"), ...(stateDir ? { stateDir } : {}), agentDir: agent,
  keyFile: join(home, ".config/claude-fleet/secrets/zai.key"), cwd, tmuxDir: join(root, "tmux"), sockets: [], denyRoots: [deny],
  tmpRoots: [realpathSync(tmpdir())], ownTmp: piZaiTmpFor(realpathSync(tmpdir()), cwd), suiteLock: join(root, "suite.lock"),
  toolRoots: [], git: null,
});
// die Regex-Filter der NEVER-Regel, als JS-Ausdrücke ([.] ist in beiden ein Punkt)
const denyRegexes = (profile: string): RegExp[] => [...profile.matchAll(/\(regex #"([^"]+)"\)/g)].map((m) => new RegExp(m[1]!));
const denied = (profile: string, p: string): boolean => denyRegexes(profile).some((r) => r.test(p));

describe("SBPL: die Token-Dateien im Zustandsordner", () => {
  test("mit Zustandsordner: fleet.json, .env und ihre Geschwister dort gesperrt, eine andere Datei dort nicht", () => {
    const profile = piZaiFenceProfile({ ...input(state), darwin: false })!;
    for (const f of ["fleet.json", "fleet.json.bak", ".env", ".env.bak-1"]) expect(denied(profile, join(state, f))).toBe(true);
    expect(denied(profile, join(state, "streams.txt"))).toBe(false);
    expect(denied(profile, join(root, "fleet", "fleet.json"))).toBe(true);
  });
  test("ohne Zustandsordner (oder gleich dem Checkout) bleibt das Profil, wie es war", () => {
    const before = piZaiFenceProfile({ ...input(), darwin: false })!;
    expect(piZaiFenceProfile({ ...input(join(root, "fleet")), darwin: false })).toBe(before);
    expect(denied(before, join(state, "fleet.json"))).toBe(false);
  });
});

describe("bwrap: die Token-Dateien im Zustandsordner", () => {
  test("jede wird mit /dev/null überdeckt, eine andere Datei dort nicht", () => {
    const args = piZaiBwrapArgs(input(state), { newSession: false })!.args;
    const masked = args.flatMap((a, k) => (a === "--ro-bind" && args[k + 1] === "/dev/null" ? [args[k + 2]!] : []));
    for (const f of ["fleet.json", "fleet.json.bak", ".env", ".env.bak-1"]) expect(masked).toContain(join(state, f));
    expect(masked).not.toContain(join(state, "streams.txt"));
  });
});
