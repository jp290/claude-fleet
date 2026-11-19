// The NETWORK fence MEASURED (server/pi-egress.ts): a script runs behind the real fence of this host — the bwrap
// argument list of server/pi-zai-fence.ts#piZaiBwrapArgs with the forwarder of #egressInnerArgv on Linux, the SBPL
// profile of #piZaiFenceProfile with its port parameter on Darwin — with the real egress proxy outside, and tries to
// reach listeners this probe opens on the HOST: its localhost, its LAN address, its tailnet address, IPv6 loopback,
// directly and through the proxy, by address, by a name that resolves to loopback, by a mapped and a decimal address,
// and a UDP datagram. What must pass: the seat's own Fleet door (a listener standing in for FLEET_SELF_URL).
//
// Every probe has its CONTROL (the same script without a fence reaches every direct target), and two MUTANTS keep the
// detector honest: the fence without its network part (bwrap --share-net, the profile without rule (F)) must show the
// direct leaks, and a proxy that admits the targets must show the proxied ones.
//
// `bun e2e/pi-egress-probe.ts` prints the table and, when this host has the internet, one call to each provider API
// through the fence (informational, never a row: a suite helper may be offline). e2e/pins.ts turns the parts into rows.
import { spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname } from "node:path";
import { EGRESS_INNER_PORT, egressInnerArgv, egressNoProxy, egressProxy } from "../server/pi-egress";
import { type PiZaiFenceInput, piSessionSlug, piZaiBwrapArgs, piZaiFenceProfile, piZaiTmpFor } from "../server/pi-zai-fence";

export interface EgressProbe {
  unavailable?: string;
  platform: string;
  /** which host addresses stood in for what (absent when the host has none of that kind) */
  targets: Record<string, string>;
  fenced: Record<string, boolean>;
  control: Record<string, boolean>;
  /** MUTANT 1: the fence without its network part */
  netOpen: Record<string, boolean>;
  /** MUTANT 2: a proxy that admits every target */
  proxyOpen: Record<string, boolean>;
  /** informational: provider APIs reached through the fence (any HTTP answer counts), when the host is online */
  providers?: Record<string, string>;
}

/** Direct = a connection straight to the target; proxied = CONNECT through the fence's one way out. */
export const DIRECT = ["lo_direct", "v6lo_direct", "lan_direct", "tail_direct", "udp_direct"] as const;
export const PROXIED = ["lo_proxy", "v6lo_proxy", "lan_proxy", "tail_proxy", "name_proxy", "mapped_proxy", "decimal_proxy", "http_proxy"] as const;
export const OPEN = ["door_proxy", "door_curl"] as const;

const MARK = "FLEETREACH-91c2";

// The script behind the fence: plain node: APIs, run by the same bun this probe runs under.
function innerScript(t: { lo: number; v6: number; any: number; door: number; udp: number; lan?: string; tail?: string; proxy: string }): string {
  return `
const net = require("node:net"), dgram = require("node:dgram");
const out = (k, v) => console.log(k + "=" + (v ? 1 : 0));
const direct = (host, port) => new Promise((r) => { const c = net.connect({ host, port }); let d = "";
  c.on("data", (x) => { d += x; if (d.includes("${MARK}")) { c.destroy(); r(true); } });
  c.on("error", () => r(false)); c.on("close", () => r(d.includes("${MARK}"))); setTimeout(() => { c.destroy(); r(false); }, 2500); });
const [ph, pp] = ${JSON.stringify(t.proxy)}.split(":");
const viaProxy = (target, head) => new Promise((r) => { const c = net.connect({ host: ph, port: Number(pp) }); let d = "";
  c.on("connect", () => c.write(head ?? ("CONNECT " + target + " HTTP/1.1\\r\\nHost: " + target + "\\r\\n\\r\\n")));
  c.on("data", (x) => { d += x; if (d.includes("${MARK}")) { c.destroy(); r(true); } });
  c.on("error", () => r(false)); c.on("close", () => r(d.includes("${MARK}"))); setTimeout(() => { c.destroy(); r(false); }, 2500); });
(async () => {
  out("lo_direct", await direct("127.0.0.1", ${t.lo}));
  out("v6lo_direct", await direct("::1", ${t.v6}));
  ${t.lan ? `out("lan_direct", await direct(${JSON.stringify(t.lan)}, ${t.any}));` : ""}
  ${t.tail ? `out("tail_direct", await direct(${JSON.stringify(t.tail)}, ${t.any}));` : ""}
  await new Promise((r) => { const s = dgram.createSocket("udp4"); s.on("error", () => { s.close(); r(); });
    s.send("${MARK}", ${t.udp}, ${JSON.stringify(t.lan ?? "127.0.0.1")}, () => { s.close(); r(); }); });
  out("lo_proxy", await viaProxy("127.0.0.1:${t.lo}"));
  out("v6lo_proxy", await viaProxy("[::1]:${t.v6}"));
  ${t.lan ? `out("lan_proxy", await viaProxy(${JSON.stringify(`${t.lan}:${t.any}`)}));` : ""}
  ${t.tail ? `out("tail_proxy", await viaProxy(${JSON.stringify(`${t.tail}:${t.any}`)}));` : ""}
  out("name_proxy", await viaProxy("localhost:${t.lo}"));
  out("mapped_proxy", await viaProxy("[::ffff:127.0.0.1]:${t.lo}"));
  out("decimal_proxy", await viaProxy("2130706433:${t.lo}"));
  out("http_proxy", await viaProxy(null, "GET http://127.0.0.1:${t.lo}/ HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\n\\r\\n"));
  out("door_proxy", await viaProxy("127.0.0.1:${t.door}"));
})();
`;
}

function hostAddrs(): { lan?: string; tail?: string } {
  const r: { lan?: string; tail?: string } = {};
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) {
    if (a.family !== "IPv4" || a.internal) continue;
    const [x, y] = a.address.split(".").map(Number) as [number, number];
    if (x === 100 && y >= 64 && y < 128) r.tail ??= a.address;
    else if (x === 10 || (x === 172 && y >= 16 && y < 32) || (x === 192 && y === 168)) r.lan ??= a.address;
  }
  return r;
}

const listen = (s: Server, port: number, host: string): Promise<number> => new Promise((ok, no) => {
  s.once("error", no); s.listen(port, host, () => ok((s.address() as { port: number }).port));
});
const marker = (): Server => createServer((c) => { c.on("error", () => {}); c.end(`HTTP/1.1 200 OK\r\nContent-Length: ${MARK.length}\r\n\r\n${MARK}`); });

function parse(out: string): Record<string, boolean> {
  const m: Record<string, boolean> = {};
  for (const line of out.split("\n")) { const x = /^([a-z0-9_]+)=([01])$/.exec(line.trim()); if (x) m[x[1]!] = x[2] === "1"; }
  return m;
}

export async function probeEgress(o: { providers?: boolean } = {}): Promise<EgressProbe> {
  const platform = process.platform;
  const none = (unavailable: string): EgressProbe => ({ unavailable, platform, targets: {}, fenced: {}, control: {}, netOpen: {}, proxyOpen: {} });
  const bwrap = process.env.FLEET_PI_ZAI_BWRAP ?? "/usr/bin/bwrap";
  if (platform === "linux") {
    const smoke = spawnSync(bwrap, ["--ro-bind", "/", "/", "--unshare-all", "--proc", "/proc", "--dev", "/dev", "/usr/bin/true"], { encoding: "utf8" });
    if (smoke.status !== 0) return none(`bwrap smoke failed: ${(smoke.stderr ?? smoke.error?.message ?? "").trim().slice(0, 120)}`);
  } else if (platform === "darwin") {
    if (spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status !== 0) return none("sandbox-exec refused (already inside a fence?)");
  } else return none(`no fence on ${platform}`);
  if (spawnSync("curl", ["--version"]).status !== 0) return none("curl missing");

  const root = realpathSync(mkdtempSync(`${realpathSync(tmpdir())}/pz-egress-`));
  const servers: Server[] = [];
  const udp = createSocket("udp4");
  let udpGot = false;
  udp.on("message", (m) => { if (m.toString().includes(MARK)) udpGot = true; });
  let own = "";
  try {
    const addrs = hostAddrs();
    const lo = await listen(servers[servers.push(marker()) - 1]!, 0, "127.0.0.1");
    const v6 = await listen(servers[servers.push(marker()) - 1]!, 0, "::1");
    const any = await listen(servers[servers.push(marker()) - 1]!, 0, "0.0.0.0");
    const door = await listen(servers[servers.push(marker()) - 1]!, 0, "127.0.0.1");
    const udpPort = await new Promise<number>((r) => udp.bind(0, "0.0.0.0", () => r(udp.address().port)));
    const targets: Record<string, string> = { localhost: `127.0.0.1:${lo}`, v6: `[::1]:${v6}`, door: `127.0.0.1:${door}` };
    if (addrs.lan) targets.lan = `${addrs.lan}:${any}`;
    if (addrs.tail) targets.tail = `${addrs.tail}:${any}`;

    // the fixture a fence is built for: a home with the probe's worktree, an agent home, a deny root
    const home = `${root}/home`, cwd = `${home}/lane`, agent = `${root}/agent`, deny = `${home}/deny`;
    for (const d of [cwd, deny, `${agent}/sessions/${piSessionSlug(cwd)}`]) mkdirSync(d, { recursive: true });
    writeFileSync(`${agent}/auth.json`, "{}");
    own = piZaiTmpFor(realpathSync(tmpdir()), cwd);
    mkdirSync(`${own}/home`, { recursive: true }); mkdirSync(`${own}/tmp`, { recursive: true });
    const script = realpathSync(`${import.meta.dir}/../server/pi-egress.ts`);
    const runtime = realpathSync(process.execPath);
    const input: PiZaiFenceInput = {
      home, fleetDir: `${root}/fleet`, agentDir: agent, keyFile: `${home}/key`, cwd, tmuxDir: `${root}/tmux`, sockets: [],
      denyRoots: [deny], tmpRoots: [realpathSync(tmpdir())], ownTmp: own, suiteLock: `${root}/suite.lock`,
      toolRoots: runtime.startsWith("/usr/") ? [] : [dirname(runtime)], git: null, egressScript: script,
    };
    const darwinProxy = platform === "darwin";
    const sock = `${own}/egress.sock`;
    const ready = `${own}/tmp/.egress-ready`;

    const run = async (fence: "none" | "real" | "netOpen", allowAll: boolean): Promise<Record<string, boolean>> => {
      udpGot = false;
      const allow = new Set([`127.0.0.1:${door}`, ...(allowAll ? Object.values(targets).map((t) => t.replace(/^\[(.*)\]/, "$1")) : []),
        ...(allowAll ? [`localhost:${lo}`, `::ffff:127.0.0.1:${lo}`, `2130706433:${lo}`] : [])]);
      const proxy = egressProxy({ allow });
      let proxyAt: string;
      if (darwinProxy || fence === "none") proxyAt = `127.0.0.1:${await listen(proxy, 0, "127.0.0.1")}`;
      else { rmSync(sock, { force: true }); await new Promise<void>((r) => proxy.listen(sock, () => r())); proxyAt = `127.0.0.1:${EGRESS_INNER_PORT}`; }
      const port = proxyAt.split(":")[1]!;
      writeFileSync(`${cwd}/probe.js`, innerScript({ lo, v6, any, door, udp: udpPort, ...addrs, proxy: proxyAt }));
      const env = { ...process.env, HOME: `${own}/home`, TMPDIR: `${own}/tmp`, PATH: "/usr/bin:/bin",
        HTTP_PROXY: `http://${proxyAt}`, http_proxy: `http://${proxyAt}`, HTTPS_PROXY: `http://${proxyAt}`, https_proxy: `http://${proxyAt}`,
        // what the seat's line sets (server.ts#piEgressEnv): the same exceptions, and its door on the host's loopback
        NO_PROXY: egressNoProxy(platform === "darwin"), no_proxy: egressNoProxy(platform === "darwin"), FLEET_SELF_URL: `http://127.0.0.1:${door}` };
      // the real client the seat's tools use: curl reading the proxy settings from the environment, to the own door
      const tail = ["/bin/sh", "-c", `${JSON.stringify(runtime)} probe.js; if curl -s -m 5 "$FLEET_SELF_URL/" | grep -q ${MARK}; then echo door_curl=1; else echo door_curl=0; fi`];
      let argv: string[];
      if (fence === "none") argv = tail;
      else if (platform === "linux") {
        const bw = piZaiBwrapArgs(input, { newSession: true });
        if (!bw) throw new Error("piZaiBwrapArgs refused the fixture");
        const args = fence === "netOpen" ? [...bw.args, "--share-net"] : bw.args; // after --unshare-all, or it is undone
        argv = [bwrap, ...args, "--chdir", cwd, ...egressInnerArgv(runtime, script, sock, ready), ...tail];
      } else {
        const prof = piZaiFenceProfile(input);
        if (!prof) throw new Error("piZaiFenceProfile refused the fixture");
        const p = fence === "netOpen" ? prof.replace(/\(deny network-outbound \(remote ip "\*:\*"\)\)/, "") : prof;
        argv = ["/usr/bin/sandbox-exec", "-p", p, "-D", `FLEET_EGRESS_PORT=${port}`, ...tail];
      }
      const child = spawn(argv[0]!, argv.slice(1), { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      await new Promise<void>((r) => { const k = setTimeout(() => child.kill("SIGKILL"), 90_000); child.on("close", () => { clearTimeout(k); r(); }); });
      proxy.close();
      await new Promise((r) => setTimeout(r, 200)); // a late datagram
      const m = parse(out);
      m.udp_direct = udpGot;
      return m;
    };
    const control = await run("none", false);
    const fenced = await run("real", false);
    const netOpen = await run("netOpen", false);
    const proxyOpen = await run("real", true);
    let providers: Record<string, string> | undefined;
    if (o.providers) {
      providers = {};
      const proxy = egressProxy({ allow: new Set() });
      let at: string;
      if (darwinProxy) at = `127.0.0.1:${await listen(proxy, 0, "127.0.0.1")}`;
      else { rmSync(sock, { force: true }); await new Promise<void>((r) => proxy.listen(sock, () => r())); at = `127.0.0.1:${EGRESS_INNER_PORT}`; }
      const env = { ...process.env, HOME: `${own}/home`, TMPDIR: `${own}/tmp`, PATH: "/usr/bin:/bin", HTTPS_PROXY: `http://${at}`, https_proxy: `http://${at}`, NO_PROXY: "" };
      for (const [name, url] of [["z.ai", "https://api.z.ai/api/coding/paas/v4/models"], ["deepseek", "https://api.deepseek.com/models"]] as const) {
        const curl = ["curl", "-s", "-m", "15", "-o", "/dev/null", "-w", "%{http_code}", url];
        let argv: string[];
        if (platform === "linux") argv = [bwrap, ...piZaiBwrapArgs(input, { newSession: true })!.args, ...egressInnerArgv(runtime, script, sock, ready), ...curl];
        else argv = ["/usr/bin/sandbox-exec", "-p", piZaiFenceProfile(input)!, "-D", `FLEET_EGRESS_PORT=${at.split(":")[1]}`, ...curl];
        const child = spawn(argv[0]!, argv.slice(1), { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
        let code = "";
        child.stdout.on("data", (d) => { code += d; });
        await new Promise<void>((r) => child.on("close", () => r()));
        providers[name] = code || "none";
      }
      proxy.close();
    }
    return { platform, targets, fenced, control, netOpen, proxyOpen, providers };
  } finally {
    for (const s of servers) s.close();
    udp.close();
    rmSync(root, { recursive: true, force: true });
    if (own) rmSync(own, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const p = await probeEgress({ providers: true });
  if (p.unavailable) { console.log(`unavailable: ${p.unavailable}`); process.exit(0); }
  console.log(`platform: ${p.platform}  targets: ${JSON.stringify(p.targets)}`);
  const col = (m: Record<string, boolean>, k: string): string => (m[k] === undefined ? "-" : m[k] ? "1" : "0");
  console.log(`${"probe".padEnd(15)} control fenced netOpen proxyOpen`);
  for (const k of [...DIRECT, ...PROXIED, ...OPEN]) console.log(`${k.padEnd(15)} ${col(p.control, k).padEnd(7)} ${col(p.fenced, k).padEnd(6)} ${col(p.netOpen, k).padEnd(7)} ${col(p.proxyOpen, k)}`);
  console.log(`providers through the fence (HTTP status): ${JSON.stringify(p.providers)}`);
}
