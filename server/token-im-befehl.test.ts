// Step 13, the texts (check of piece 1, G1): every text Fleet hands a seat names a way to send the self token that keeps it out of
// every process line, `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` (no quotes: a typed brief carries none), and none names the old `-H "x-fleet-self-token:
// $FLEET_SELF_TOKEN"`, which the shell expands into curl's argv where every `ps` reads it. Each form the texts name is run under zsh
// and bash against a server that answers slowly: the header arrives, and no process line holds the token while curl waits. Under a shell
// without `<(…)` (sh, dash, ksh) that form fails closed, and the fallback the texts teach beside it sends the header under every shell.
import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const ROOT = join(import.meta.dir, "..");
// the texts Fleet hands a seat: the server's own strings, its packs and the docs a seat is pointed at
const HANDED = [
  "server.ts", "lane-signals.ts", "session-agents.ts", "clarify-prompt.ts", "wave-brief.ts", "AGENTS.md",
  "docs/self-api.md", "docs/controller.md", ".fleet/vertraege/lane.md",
  ...readdirSync(join(ROOT, "server")).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => `server/${f}`),
  ...readdirSync(join(ROOT, "docs/packs")).filter((f) => f.endsWith(".md")).map((f) => `docs/packs/${f}`),
  ...readdirSync(join(ROOT, "docs/start")).filter((f) => f.endsWith(".md")).map((f) => `docs/start/${f}`),
  // the repo's own Claude Code skills and agents: a lane in Fleet's repo loads them (check of piece 3, G1-a)
  ...(existsSync(join(ROOT, ".claude/skills")) ? readdirSync(join(ROOT, ".claude/skills"))
    .filter((d) => existsSync(join(ROOT, ".claude/skills", d, "SKILL.md"))).map((d) => `.claude/skills/${d}/SKILL.md`) : []),
  ...(existsSync(join(ROOT, ".claude/agents")) ? readdirSync(join(ROOT, ".claude/agents")).filter((f) => f.endsWith(".md")).map((f) => `.claude/agents/${f}`) : []),
];
// the old form: the header's value is the expanded variable, inside the command's own arguments
const OLD = /x-fleet-self-token:\s*\\?["']?\s*\$\{?FLEET_SELF_TOKEN/;
const WAY = /-H @<\(printf (\\?["']?)x-fleet-self-token: ?%s\1 (\\?"?)\$FLEET_SELF_TOKEN\2\)/g;
// the form for a shell without process substitution (sh, dash, ksh), where the texts teach the first one (check of piece 3, G1-b)
const PIPE = /printf x-fleet-self-token:%s \$FLEET_SELF_TOKEN \| curl -sS -H @-/g;

test("no text Fleet hands a seat puts the token into a command's arguments", () => {
  const hits: string[] = [];
  for (const f of HANDED) {
    const lines = readFileSync(join(ROOT, f), "utf8").split("\n");
    lines.forEach((l, i) => { if (OLD.test(l)) hits.push(`${f}:${i + 1}`); });
  }
  expect(hits).toEqual([]);
});

// every distinct form the texts name, unescaped as a shell reads it
const forms = (): string[] => {
  const out = new Set<string>();
  for (const f of HANDED) for (const m of readFileSync(join(ROOT, f), "utf8").matchAll(WAY)) out.add(m[0].replaceAll('\\"', '"'));
  return [...out];
};

let server: ReturnType<typeof Bun.serve> | null = null;
afterAll(() => server?.stop(true));

test("each form the texts name sends the header and leaves the token in no process line, under zsh and bash", async () => {
  const seen: string[] = [];
  server = Bun.serve({ port: 0, fetch: async (r) => { seen.push(r.headers.get("x-fleet-self-token") ?? ""); await Bun.sleep(1200); return new Response("ok"); } });
  const found = forms();
  expect(found.length).toBeGreaterThan(0);
  const token = randomBytes(16).toString("hex");
  const shells = ["/bin/zsh", "/bin/bash"].filter((s) => Bun.file(s).size > 0);
  expect(shells.length).toBeGreaterThan(0);
  for (const form of found) for (const sh of shells) {
    seen.length = 0;
    const p = Bun.spawn([sh, "-c", `curl -sS --max-time 5 ${form} http://127.0.0.1:${server.port}/x`], { stdout: "pipe", stderr: "pipe",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", FLEET_SELF_TOKEN: token } });
    await Bun.sleep(500);
    const ps = Bun.spawnSync(["ps", "-A", "-ww", "-o", "args="], { stdout: "pipe" }).stdout.toString();
    const lines = ps.split("\n").filter((l) => l.includes(token)).length;
    expect({ form: form.replace(token, "<token>"), sh, code: await p.exited }).toEqual({ form: form.replace(token, "<token>"), sh, code: 0 });
    expect({ form, sh, lines, arrived: seen.at(-1) === token }).toEqual({ form, sh, lines: 0, arrived: true });
  }
}, 60_000);

// every POSIX shell on this machine: /bin/sh is bash in POSIX mode on macOS and dash on Debian
const POSIX = ["/bin/sh", "/bin/dash", "/bin/ksh", "/bin/bash", "/bin/zsh"].filter((s) => existsSync(s));
async function run(sh: string, line: string, token: string, seen: string[]): Promise<{ code: number; lines: number; arrived: boolean }> {
  seen.length = 0;
  const p = Bun.spawn([sh, "-c", line], { stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", FLEET_SELF_TOKEN: token } });
  await Bun.sleep(500);
  const lines = Bun.spawnSync(["ps", "-A", "-ww", "-o", "args="], { stdout: "pipe" }).stdout.toString().split("\n").filter((l) => l.includes(token)).length;
  return { code: await p.exited, lines, arrived: seen.at(-1) === token };
}

test("the texts teach a fallback for shells without <(…); it sends the header under every POSIX shell, and the first form fails closed there", async () => {
  const seen: string[] = [];
  const srv = Bun.serve({ port: 0, fetch: async (r) => { seen.push(r.headers.get("x-fleet-self-token") ?? ""); await Bun.sleep(1200); return new Response("ok"); } });
  try {
    const taught = new Set<string>();
    for (const f of HANDED) for (const m of readFileSync(join(ROOT, f), "utf8").matchAll(PIPE)) taught.add(m[0]);
    expect([...taught]).toEqual(["printf x-fleet-self-token:%s $FLEET_SELF_TOKEN | curl -sS -H @-"]);
    const token = randomBytes(16).toString("hex");
    const url = `http://127.0.0.1:${srv.port}/x`;
    for (const sh of POSIX) {
      // the fallback, with a POST body as the doors take it
      expect({ sh, ...(await run(sh, `printf x-fleet-self-token:%s $FLEET_SELF_TOKEN | curl -sS --max-time 5 -H @- -d '{"a":1}' ${url}`, token, seen)) })
        .toEqual({ sh, code: 0, lines: 0, arrived: true });
      // the first form: works, or fails without a request and without a leak
      const first = await run(sh, `curl -sS --max-time 5 -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) ${url}`, token, seen);
      expect({ sh, lines: first.lines, ok: first.code === 0 ? first.arrived : seen.length === 0 }).toEqual({ sh, lines: 0, ok: true });
    }
  } finally { srv.stop(true); }
}, 60_000);
