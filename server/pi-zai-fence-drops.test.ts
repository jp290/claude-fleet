// A fenced pi seat reads ITS OWN uploads and no other seat's (server/drops.ts: one folder per working directory under the
// state folder's drops/, server/pi-zai-fence.ts: PiZaiFenceInput.drops). The SBPL fence is MEASURED on the Mac: the built
// profile runs `cat` under sandbox-exec, which must read the seat's own upload and be refused a sibling seat's and the
// drops/ listing. The bwrap fence is read at its arguments here (a bind is the whole of what it opens; the Linux run
// itself is e2e/pi-zai-bwrap-probe.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dropsDirOf, ensureDropsDir } from "./drops";
import { piSessionSlug, piZaiBwrapArgs, piZaiFenceProfile, piZaiTmpFor, type PiZaiFenceInput } from "./pi-zai-fence";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-pidrops-")));
afterAll(() => rmSync(root, { recursive: true, force: true })); // nicht process.on("exit"): damit blieb der Ordner nach jedem Lauf des Unit-Satzes stehen (Mängel 374)
const home = join(root, "home");
const state = join(home, ".local/state/claude-fleet/fleets/x");
const dropsRoot = join(state, "drops");
const cwd = join(root, "work"), sibling = join(root, "nachbar");
const agent = join(home, ".config/claude-fleet/pi-zai-agent");
for (const d of [home, cwd, sibling, join(root, "deny"), `${agent}/sessions/${piSessionSlug(cwd)}`]) mkdirSync(d, { recursive: true });
writeFileSync(`${agent}/auth.json`, "{}");
const ownDrops = ensureDropsDir(dropsRoot, cwd), siblingDrops = ensureDropsDir(dropsRoot, sibling);
writeFileSync(join(ownDrops, "1790787709834-eigen.png"), "EIGEN");
writeFileSync(join(siblingDrops, "1790787709835-fremd.png"), "FREMD");

const input = (drops: string | null): PiZaiFenceInput => ({
  home, fleetDir: join(root, "fleet"), stateDir: state, agentDir: agent, keyFile: join(home, ".config/claude-fleet/secrets/zai.key"),
  cwd, tmuxDir: join(root, "tmux"), sockets: [], denyRoots: [join(root, "deny")], tmpRoots: [realpathSync(tmpdir())],
  ownTmp: piZaiTmpFor(realpathSync(tmpdir()), cwd), suiteLock: join(root, "suite.lock"), toolRoots: [], git: null, drops,
});

describe("SBPL (macOS): the seat's own uploads folder", () => {
  const sandbox = (profile: string, ...cmd: string[]) => spawnSync("/usr/bin/sandbox-exec", ["-p", profile, ...cmd], { encoding: "utf8" });
  test.skipIf(process.platform !== "darwin")("reads its own upload; a sibling seat's upload and the drops/ listing are refused", () => {
    const profile = piZaiFenceProfile(input(ownDrops));
    expect(profile).not.toBeNull();
    const own = sandbox(profile!, "/bin/cat", join(ownDrops, "1790787709834-eigen.png"));
    const foreign = sandbox(profile!, "/bin/cat", join(siblingDrops, "1790787709835-fremd.png"));
    const listing = sandbox(profile!, "/bin/ls", dropsRoot);
    expect([own.status, own.stdout]).toEqual([0, "EIGEN"]);
    expect([foreign.status !== 0, foreign.stdout]).toEqual([true, ""]);
    expect([listing.status !== 0, listing.stdout.includes(dropsDirOf(dropsRoot, sibling).split("/").pop()!)]).toEqual([true, false]);
    // the control: without the opening the seat reads not even its own upload, so the green above is the opening's
    const closed = sandbox(piZaiFenceProfile(input(null))!, "/bin/cat", join(ownDrops, "1790787709834-eigen.png"));
    expect([closed.status !== 0, closed.stdout]).toEqual([true, ""]);
  });

  test("the opening is read-only and names exactly the own folder; without the field the profile is what it was", () => {
    const withDrops = piZaiFenceProfile(input(ownDrops))!, without = piZaiFenceProfile(input(null))!;
    expect(withDrops.includes(`(allow file-read-data file-read-metadata file-read-xattr (subpath "${ownDrops}"))`)).toBe(true);
    expect(withDrops.includes(`file-write* (subpath "${ownDrops}")`)).toBe(false);
    expect([withDrops.includes(`(subpath "${dropsRoot}")`), withDrops.includes(siblingDrops)]).toEqual([false, false]);
    expect(without.includes("/drops")).toBe(false);
    expect(piZaiFenceProfile(input(`${ownDrops}/../x`))).toBeNull();
    expect(piZaiFenceProfile(input(`${ownDrops}'x`))).toBeNull();
  });
});

describe("bwrap (Linux): the seat's own uploads folder", () => {
  test("bound read-only, made before the bind, and nothing else under drops/ is mounted", () => {
    const bw = piZaiBwrapArgs(input(ownDrops), { newSession: false })!;
    const at = bw.args.findIndex((a, k) => a === "--ro-bind" && bw.args[k + 1] === ownDrops && bw.args[k + 2] === ownDrops);
    expect(at).toBeGreaterThan(-1);
    expect(bw.mkdirs).toContain(ownDrops);
    const mounted = bw.args.flatMap((a, k) => (/^--(ro-)?bind(-try)?$/.test(a) ? [bw.args[k + 2]!] : []));
    expect(mounted.filter((d) => d.startsWith(dropsRoot))).toEqual([ownDrops]);
    expect(bw.args.some((a, k) => /^--bind(-try)?$/.test(a) && bw.args[k + 2] === ownDrops)).toBe(false);
  });

  test("without the field no drops path appears; a bad path builds no fence", () => {
    const bw = piZaiBwrapArgs(input(null), { newSession: false })!;
    expect([...bw.args, ...bw.mkdirs].some((a) => a.includes("/drops"))).toBe(false);
    expect(piZaiBwrapArgs(input(`${ownDrops}/../x`))).toBeNull();
    expect(piZaiBwrapArgs(input(`${ownDrops}'x`))).toBeNull();
  });
});
