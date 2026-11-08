// STEP 13 OF "HARDEN THE FOUNDATION" (docs/start/direction.md): no token stands in a process line. A seat's self token reaches its
// shell through a file the pane reads and deletes, never through a command another process can read with `ps`.
// The check from the direction, at a real test instance with real tmux panes on a socket of its own: with ten seats live (Claude
// and pi), no process line on this machine contains one of their tokens, and every seat still has FLEET_SELF_TOKEN and FLEET_SELF_SLOT
// in its shell, its own. The same after a succession (the new token, never the old one) and after a Fleet restart (the seats stay
// where they are, and a pane rebuilt afterwards gets its own token again). No token is printed: a failure names slots and counts.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, persisted } from "./branches-testkit";

const { TMP, BIN, SOCKETS, fixture, serve, cleanup } = branchTestkit();
afterAll(cleanup);

// the agent each pane starts: it notes what its shell holds (slot and token, in the test's own folder) and waits
const PROBE = join(TMP, "probe");
mkdirSync(PROBE);
const note = `printf '%s\\t%s\\n' "$FLEET_SELF_SLOT" "$FLEET_SELF_TOKEN" > '${PROBE}'/"$FLEET_SELF_SLOT-$$"`;
writeFileSync(join(BIN, "claude"), `#!/bin/sh\n${note}\nexec sleep 600\n`, { mode: 0o755 });
symlinkSync("/bin/bash", join(BIN, "pi-bash"));
writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\n${note}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });

const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const PI = new Set([9, 10]);
const tokens = (f: ReturnType<typeof fixture>): Map<number, string> => {
  const rows = persisted(f).slots as Record<string, { selfToken?: string }>;
  return new Map(SLOTS.map((n) => [n, rows[String(n)]?.selfToken ?? ""]));
};
// what each pane's shell held, per slot in the order the panes started: slot -> tokens
const probes = (): Map<number, string[]> => {
  const out = new Map<number, string[]>();
  const byTime = readdirSync(PROBE).map((name) => ({ name, at: statSync(join(PROBE, name)).mtimeMs })).sort((a, b) => a.at - b.at);
  for (const { name } of byTime) {
    const [slot, token] = readFileSync(join(PROBE, name), "utf8").trim().split("\t");
    out.set(Number(slot), [...(out.get(Number(slot)) ?? []), token ?? ""]);
  }
  return out;
};
const until = async (what: string, ok: () => boolean, ms = 20_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await Bun.sleep(100); }
};
// every process line on this machine that carries one of these tokens, as slot numbers and counts only
const linesWith = (secrets: Map<string, string>): string[] => {
  const ps = Bun.spawnSync(["ps", "-A", "-ww", "-o", "args="], { stdout: "pipe" });
  expect(ps.exitCode).toBe(0);
  const hits: string[] = [];
  for (const line of ps.stdout.toString().split("\n"))
    for (const [who, secret] of secrets) if (secret && line.includes(secret)) hits.push(`${who}: a ${line.split(/\s/)[0]?.split("/").at(-1)} line`);
  return hits;
};
const panes = (sock: string): Map<string, string> => {
  const r = Bun.spawnSync(["tmux", "-L", sock, "list-panes", "-a", "-F", "#{session_name}\t#{pane_pid}"], { stdout: "pipe", env: { ...process.env, TMUX_TMPDIR: SOCKETS } });
  return new Map(r.stdout.toString().trim().split("\n").filter(Boolean).map((l) => l.split("\t") as [string, string]));
};
// no file under the instance's state holds a token any more once the panes have read theirs
const filesWith = (state: string, secrets: Map<string, string>): string[] => {
  const hits: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name !== "fleet.json" && !e.name.startsWith("fleet.json")) {
        const text = readFileSync(p, "utf8");
        for (const [who, secret] of secrets) if (secret && text.includes(secret)) hits.push(`${who} in ${p.slice(state.length)}`);
      }
    }
  };
  walk(state);
  return hits;
};

test("ten live seats: no process line carries a token, each shell holds its own; a succession and a restart keep it so", async () => {
  const f = fixture();
  let server = await serve(f);
  try {
    for (const n of SLOTS) {
      const r = await server.call(`/api/slots/${n}/open`, { body: { cwd: f.repo, label: `seat-${n}`, ...(PI.has(n) ? { harness: "pi" } : {}) } });
      expect({ slot: n, status: r.status }).toEqual({ slot: n, status: 200 });
    }
    await until("every pane noted its shell", () => SLOTS.every((n) => probes().has(n)));
    const first = tokens(f);
    expect(SLOTS.filter((n) => !/^[0-9a-f]{32}$/.test(first.get(n) ?? ""))).toEqual([]);
    const named = (m: Map<number, string>, tag = ""): Map<string, string> => new Map([...m].map(([n, t]) => [`slot ${n}${tag}`, t]));

    // THE CHECK: with ten seats live, no process line contains a token
    expect(linesWith(named(first))).toEqual([]);
    // ...every shell holds FLEET_SELF_TOKEN and FLEET_SELF_SLOT, its own
    expect(SLOTS.filter((n) => probes().get(n)!.at(-1) !== first.get(n))).toEqual([]);
    // ...and the file that carried it is gone
    await until("the token files are read and deleted", () => filesWith(f.state, named(first)).length === 0, 5_000);

    // A SUCCESSION gives slot 1 a new token: its new shell holds the new one, never the old, and neither stands in a line or a file
    const s1 = await server.call("/api/slots/1/succeed", { body: {} });
    expect(s1.status === 200 || (s1.status === 500 && !!s1.body.debt)).toBe(true);
    const after = tokens(f);
    expect(after.get(1)).not.toBe(first.get(1));
    await until("slot 1's successor noted its shell", () => (probes().get(1) ?? []).length >= 2);
    expect(probes().get(1)!.at(-1) === after.get(1)).toBe(true);
    const both = new Map([...named(after), ["slot 1 (before its succession)", first.get(1)!]]);
    expect(linesWith(both)).toEqual([]);
    await until("no token file stays after the succession", () => filesWith(f.state, both).length === 0, 5_000);

    // A FLEET RESTART: the seats stay in their panes (same pane processes, same tokens), and a pane rebuilt afterwards gets its own token
    const before = panes(f.sock);
    await server.stop();
    server = await serve(f);
    const again = tokens(f);
    expect(SLOTS.filter((n) => again.get(n) !== after.get(n))).toEqual([]);
    const kept = panes(f.sock);
    expect(SLOTS.filter((n) => kept.get(`s${n}`) !== before.get(`s${n}`) || !kept.get(`s${n}`))).toEqual([]);
    const r3 = await server.call("/api/slots/3/restart", { body: {} });
    expect(r3.status).toBe(200);
    await until("slot 3's rebuilt pane noted its shell", () => (probes().get(3) ?? []).length >= 2);
    expect(probes().get(3)!.at(-1) === again.get(3)).toBe(true);
    expect(linesWith(both)).toEqual([]);
    await until("no token file stays after the rebuild", () => filesWith(f.state, both).length === 0, 5_000);
  } finally {
    await server.stop();
    rmSync(PROBE, { recursive: true, force: true });
    if (existsSync(PROBE)) throw new Error("probe folder stayed");
  }
}, 120_000);
