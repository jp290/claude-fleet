// THE NETWORK FENCE of a fenced Pi seat (pi-zai, pi-deepseek): the seat reaches its provider's API and the
// public internet, never the tailnet, the local network or the host's own services.
//
// Why a proxy: the read fence keeps files out, and until this module the network inside it was the host's
// (bwrap --share-net, SBPL allow default). A probe from inside a fence on the workhorse got answers from pages
// the Mac serves on its tailnet address without a token. Neither fence can filter by address on its own:
// bwrap has no filter (and the workhorse has no pasta, slirp4netns or nft), SBPL's `remote ip` knows only
// `*` and `localhost`. So the fence takes the network away and leaves ONE way out: this proxy, which runs
// OUTSIDE the fence, resolves every name itself, checks every address the name resolves to, and connects
// to the address it checked (a second lookup never happens, so a name that rebinds into the tailnet gains
// nothing). Clients reach it through HTTP(S)_PROXY; pi installs undici's EnvHttpProxyAgent from those, and
// curl, bun, npm and git read them too. A client that ignores them has no network at all, the safe failure.
//
//   Linux (bwrap --unshare-net): the seat has only its own loopback. `forward` runs inside the fence on
//   127.0.0.1:EGRESS_INNER_PORT and pipes each connection to the Unix socket `proxy` listens on outside,
//   in the seat's own temp home (already bound read-write into the fence).
//   Darwin (sandbox-exec): there is no network namespace. `proxy` listens on 127.0.0.1:0, the kernel picks
//   a free port (nobody can hold it before), the port goes to a file, and the profile allows outbound
//   exactly to `localhost:<that port>` (piZaiFenceProfile's FLEET_EGRESS_PORT parameter).
//
// ONE exception, by name: the seat's own Fleet door, the origin of FLEET_SELF_URL in the pane's
// environment. It is token-guarded and is how the seat reads its brief, writes its mailbox and hands over;
// without it a fenced seat could not work as a Fleet seat. Only that host:port, as Fleet wrote it.
//
// Runs under bun (outside) and node (inside the Linux fence, the runtime pi itself brings), so this file
// uses node: APIs and erasable type syntax only, and imports nothing of Fleet's.
import { lookup } from "node:dns/promises";
import { createConnection, createServer, isIP, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { unlinkSync, writeFileSync } from "node:fs";

/** The port the forwarder listens on inside the Linux fence's own network namespace (no other process there). */
export const EGRESS_INNER_PORT = 47391;
/** Names in the seat's own temp home (server/pi-zai-fence.ts#piZaiTmpFor): the socket, the Darwin port file, the log. */
// One per pane, named by the pane's outer shell (`$$`, which that shell expands inside double quotes): two fenced seats
// in one folder share their temp home, and a shared name let the second start take the first's socket away, so the
// first seat's network hung on the second pane's life.
export const EGRESS_SOCK = "egress-$$.sock";
export const EGRESS_PORT_FILE = "egress-$$.port";
export const EGRESS_LOG = "egress.log";
// The proxy's end by the pane's line, hours after its start: by its number only while that number still names the proxy
// (maengel 438). Its start and program are read once it is up (after the line's wait for its socket or port file, so
// after the exec into bun), with LC_ALL=C as server/proc.ts#processIdentity reads them, and compared before the kill; a
// proxy that ended and whose pid now names another process is left alone. POSIX test and `ps`, the same in bash, zsh and
// dash. A proxy that ended before the read leaves an empty record, and an empty record kills nothing.
const EGRESS_ID_READ = `LC_ALL=C ps -o lstart= -o comm= -p "$FLEET_EGRESS_PID" 2>/dev/null`;
export const EGRESS_REMEMBER = `FLEET_EGRESS_ID="$(${EGRESS_ID_READ})"; `;
export const EGRESS_STOP = `{ [ -n "$FLEET_EGRESS_ID" ] && [ "$(${EGRESS_ID_READ})" = "$FLEET_EGRESS_ID" ] && kill "$FLEET_EGRESS_PID" 2>/dev/null; }`;

// ---------------------------------------------------------------------------------------------------------
// Which addresses are the public internet. Everything else is refused: IANA's special-purpose registries
// for IPv4 and IPv6, with the tailnet (100.64.0.0/10 and Tailscale's fd7a:115c:a1e0::/48 inside fc00::/7)
// named because it is the reason this exists.
// ---------------------------------------------------------------------------------------------------------
const V4_REFUSED: ReadonlyArray<readonly [string, number, string]> = [
  ["0.0.0.0", 8, "this network"], ["10.0.0.0", 8, "private network"], ["100.64.0.0", 10, "tailnet / carrier-grade NAT"],
  ["127.0.0.0", 8, "loopback"], ["169.254.0.0", 16, "link-local"], ["172.16.0.0", 12, "private network"],
  ["192.0.0.0", 24, "IETF protocol assignments"], ["192.0.2.0", 24, "documentation"], ["192.88.99.0", 24, "6to4 relay"],
  ["192.168.0.0", 16, "private network"], ["198.18.0.0", 15, "benchmarking"], ["198.51.100.0", 24, "documentation"],
  ["203.0.113.0", 24, "documentation"], ["224.0.0.0", 4, "multicast"], ["240.0.0.0", 4, "reserved / broadcast"],
];

function v4Int(ip: string): number {
  return ip.split(".").reduce((n, x) => n * 256 + Number(x), 0);
}
function v4Refusal(n: number): string | null {
  for (const [base, bits, why] of V4_REFUSED) {
    const size = 2 ** (32 - bits);
    if (Math.floor(n / size) === Math.floor(v4Int(base) / size)) return why;
  }
  return null;
}
/** Eight 16-bit groups, or null when the text is no IPv6 address. An embedded dotted IPv4 tail is folded in. */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = v4Int(tail[1]!);
    s = `${s.slice(0, -tail[1]!.length)}${(Math.floor(n / 65536)).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (h: string): number[] => (h === "" ? [] : h.split(":").map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN)));
  const head = part(halves[0]!), rest = halves.length === 2 ? part(halves[1]!) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 0) return null;
  const g = [...head, ...Array(halves.length === 2 ? fill : 0).fill(0), ...rest];
  return g.length === 8 && g.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? g : null;
}
/** One number per address, whatever its spelling: IPv6 as 128 bits, IPv4 as its mapped form ::ffff:a.b.c.d, so
 *  `198.51.7.1`, `::ffff:198.51.7.1` and `0:0:0:0:0:ffff:c633:701` are the same address. null for no address. */
export function addressKey(ip: string): bigint | null {
  const fam = isIP(ip.replace(/%.*$/, ""));
  if (fam === 4) return (0xffffn << 32n) | BigInt(v4Int(ip));
  if (fam !== 6) return null;
  const g = v6Groups(ip);
  return g ? g.reduce((n, x) => (n << 16n) | BigInt(x), 0n) : null;
}
function v6Refusal(k: bigint): string | null {
  // ::ffff:a.b.c.d reaches the IPv4 address it carries
  if (k >> 32n === 0xffffn) return v4Refusal(Number(k & 0xffffffffn));
  const g = Array.from({ length: 8 }, (_, i) => Number((k >> BigInt(112 - 16 * i)) & 0xffffn));
  // only global unicast 2000::/3 is the internet; inside it, the ranges that are not
  if ((g[0]! & 0xe000) !== 0x2000) {
    if ((g[0]! & 0xfe00) === 0xfc00) return "unique local (tailnet fd7a:115c:a1e0::/48 among them)";
    if ((g[0]! & 0xffc0) === 0xfe80) return "link-local";
    if (k <= 1n) return "loopback / unspecified";
    return "not global unicast (IPv4-compatible, NAT64, multicast, reserved)";
  }
  if (g[0] === 0x2001 && g[1] === 0x0db8) return "documentation";
  if (g[0] === 0x2001 && g[1]! < 0x0200) return "IETF protocol assignments (Teredo, ORCHID, benchmarking)";
  if (g[0] === 0x2002) return "6to4 (carries an IPv4 address)";
  if (g[0] === 0x3fff && g[1]! < 0x1000) return "documentation";
  return null;
}

/** A network this host sits in: one of its own addresses (128 bits) or an on-link prefix of one of its interfaces. */
export interface HostNet { key: bigint; bits: number; why: string }
/** This host's own addresses and the networks its interfaces are on: a host with a public address must not reach its
 *  own services through it, and a LAN with global IPv6 addresses (every device on the host's /64) is still the LAN. */
export function hostNetworks(): HostNet[] {
  const nets: HostNet[] = [];
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) {
    const key = addressKey(a.address);
    if (key === null) continue;
    nets.push({ key, bits: 128, why: "an address of this host" });
    const prefix = Number(/\/(\d+)$/.exec(a.cidr ?? "")?.[1] ?? NaN);
    if (!Number.isInteger(prefix)) continue;
    const bits = (a.family === "IPv4" || (a.family as unknown) === 4) ? prefix + 96 : prefix;
    if (bits < 128 && bits >= 8) nets.push({ key, bits, why: "on a network this host is on (its LAN)" });
  }
  return nets;
}
const within = (k: bigint, n: HostNet): boolean => (k >> BigInt(128 - n.bits)) === (n.key >> BigInt(128 - n.bits));
/** null when the address is on the public internet and not this host's own or on its LAN; else why it is refused. */
export function egressRefusal(ip: string, host: readonly HostNet[] = hostNetworks()): string | null {
  const k = addressKey(ip);
  if (k === null) return "not an address";
  const mine = host.find((n) => within(k, n));
  if (mine) return mine.why;
  return v6Refusal(k);
}

/** The seat's own Fleet door, `host:port` lowercased, from FLEET_SELF_URL; null when there is none. */
export function selfOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    // brackets off an IPv6 host, as splitTarget takes them off a CONNECT target: the two must name it alike
    return `${u.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1")}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
  } catch { return null; }
}

/** `host:port` of a CONNECT target or a URL authority; brackets around IPv6 removed. null when malformed. */
export function splitTarget(authority: string, defaultPort: number | null): { host: string; port: number } | null {
  const m = /^\[([0-9a-fA-F:.%]+)\](?::(\d+))?$/.exec(authority) ?? /^([^:[\]]+)(?::(\d+))?$/.exec(authority);
  if (!m) return null;
  const port = m[2] !== undefined ? Number(m[2]) : defaultPort;
  if (port === null || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: m[1]!.toLowerCase(), port };
}

export type Resolve = (host: string) => Promise<string[]>;
const systemResolve: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** The address to connect to, or why not. Every address the name resolves to must pass, not just the first. */
export async function egressDecision(host: string, port: number, o: { allow: ReadonlySet<string>; resolve?: Resolve; own?: readonly HostNet[] }):
  Promise<{ ips: string[] } | { refused: string }> {
  let ips: string[];
  try { ips = await (o.resolve ?? systemResolve)(host); } catch (e) { return { refused: `${host} does not resolve (${(e as Error).message})` }; }
  if (ips.length === 0) return { refused: `${host} does not resolve` };
  if (o.allow.has(`${host}:${port}`)) return { ips };
  const own = o.own ?? hostNetworks();
  for (const ip of ips) {
    const why = egressRefusal(ip, own);
    if (why) return { refused: `${host} is ${ip}, ${why}: this seat reaches only the public internet and its own Fleet door` };
  }
  return { ips };
}

// ---------------------------------------------------------------------------------------------------------
// The proxy: CONNECT for TLS (and for anything a client tunnels), absolute-form HTTP for plain http://.
// ---------------------------------------------------------------------------------------------------------
const HEAD_MAX = 64 * 1024;

function refuse(c: Socket, status: string, text: string): void {
  c.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(text) + 1}\r\n\r\n${text}\n`);
}

export function egressProxy(o: { allow: ReadonlySet<string>; resolve?: Resolve; own?: () => readonly HostNet[]; log?: (line: string) => void }) {
  const log = o.log ?? (() => {});
  return createServer((c) => {
    let head = Buffer.alloc(0);
    c.setTimeout(30_000, () => c.destroy());
    c.on("error", () => {});
    const onData = (d: Buffer): void => {
      head = Buffer.concat([head, d]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) { if (head.length > HEAD_MAX) refuse(c, "431 Request Header Fields Too Large", "fleet egress: header too large"); return; }
      c.off("data", onData);
      c.pause();
      void handle(head.subarray(0, end).toString("latin1"), head.subarray(end + 4));
    };
    c.on("data", onData);
    const handle = async (text: string, rest: Buffer): Promise<void> => {
      const lines = text.split("\r\n");
      const [method, target, version] = (lines[0] ?? "").split(" ");
      if (!method || !target || !version?.startsWith("HTTP/")) return refuse(c, "400 Bad Request", "fleet egress: not an HTTP proxy request");
      let dest: { host: string; port: number } | null;
      let firstBytes: Buffer;
      if (method === "CONNECT") {
        dest = splitTarget(target, null);
        firstBytes = rest;
      } else {
        let u: URL;
        try { u = new URL(target); } catch { return refuse(c, "400 Bad Request", "fleet egress: a proxy request names an absolute http:// URL"); }
        if (u.protocol !== "http:") return refuse(c, "400 Bad Request", "fleet egress: only http:// goes as a plain request; https goes through CONNECT");
        dest = splitTarget(u.host, 80);
        const headers = lines.slice(1).filter((l) => !/^(proxy-connection|proxy-authorization|connection|keep-alive)\s*:/i.test(l));
        firstBytes = Buffer.concat([Buffer.from(`${method} ${u.pathname}${u.search} ${version}\r\n${[...headers, "Connection: close"].join("\r\n")}\r\n\r\n`, "latin1"), rest]);
      }
      if (!dest) return refuse(c, "400 Bad Request", `fleet egress: no host:port in ${target}`);
      const d = await egressDecision(dest.host, dest.port, { allow: o.allow, resolve: o.resolve, own: o.own?.() });
      if ("refused" in d) { log(`refused ${dest.host}:${dest.port} - ${d.refused}`); return refuse(c, "403 Forbidden", `fleet egress: ${d.refused}`); }
      // the checked addresses in the resolver's order: one that does not connect (an IPv6 route that is down) gives way
      // to the next, and no address outside the checked list is ever tried
      const tryAt = (k: number): void => {
        const ip = d.ips[k]!;
        const up = createConnection({ host: ip, port: dest!.port });
        let connected = false;
        up.on("error", (e) => {
          log(`failed ${dest!.host}:${dest!.port} (${ip}) - ${e.message}`);
          if (!connected && k + 1 < d.ips.length) return tryAt(k + 1);
          // before the tunnel stands the client gets an answer; inside it, a reset (an HTTP line would garble the stream)
          if (connected) c.destroy();
          else if (!c.destroyed) refuse(c, "502 Bad Gateway", `fleet egress: ${e.message}`);
        });
        up.setTimeout(10_000, () => { if (up.connecting) up.destroy(new Error("connect timeout")); });
        up.once("connect", () => { connected = true; joined(up, ip); });
      };
      const joined = (up: Socket, ip: string): void => {
        if (c.destroyed) { up.destroy(); return; } // the client gave up while a later address was tried
        up.setTimeout(0);
        c.setTimeout(0);
        log(`${method === "CONNECT" ? "tunnel" : "http"} ${dest!.host}:${dest!.port} (${ip})`);
        if (method === "CONNECT") c.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (firstBytes.length) up.write(firstBytes);
        c.pipe(up); up.pipe(c);
        c.resume();
        c.on("close", () => up.end()); up.on("close", () => c.end());
      };
      tryAt(0);
    };
  });
}

/** What clients send past the proxy. Linux: the seat's own loopback (its own namespace, its own dev servers). Darwin:
 *  nothing, because there the fence refuses every localhost port but the proxy's, so even a door on 127.0.0.1 goes
 *  through the proxy, which admits exactly that origin. */
export function egressNoProxy(darwin: boolean): string { return darwin ? "" : "localhost,127.0.0.1,::1"; }

/** What every fenced Pi seat's command sees, as shell assignments before its command: the proxy for every client that
 *  reads it (pi's undici agent, curl, bun, npm, git), node's own fetch included, and egressNoProxy's exceptions. `port`
 *  is the proxy's port on the seat's loopback: a number, or the name of the shell variable that holds it (Darwin: the
 *  port the kernel chose, read in the pane's shell). The proxy's address stands in double quotes so that variable
 *  expands; in single quotes a seat got `…:$FLEET_EGRESS_PORT` literally and reached nothing. */
export function egressEnv(port: string, darwin: boolean): string {
  if (!/^(\d{1,5}|\$[A-Z_][A-Z0-9_]*)$/.test(port)) throw new Error("egressEnv: the port is a number or a shell variable");
  const proxy = `http://127.0.0.1:${port}`;
  const noProxy = egressNoProxy(darwin);
  return `HTTP_PROXY="${proxy}" HTTPS_PROXY="${proxy}" http_proxy="${proxy}" https_proxy="${proxy}" ALL_PROXY= all_proxy= `
    + `NO_PROXY='${noProxy}' no_proxy='${noProxy}' NODE_USE_ENV_PROXY=1 `
    // pi builds undici's EnvHttpProxyAgent from these, and undici prints `[UNDICI-EHPA] … experimental` into the pane at
    // every start (measured with pi 1.0.2): that one warning off, every other one stays
    + `NODE_OPTIONS="--disable-warning=UNDICI-EHPA\${NODE_OPTIONS:+ $NODE_OPTIONS}" `;
}

/** The seat's own Fleet door when it sits on the host's loopback: `{host, port}`, else null (a door elsewhere goes
 *  through the proxy like any destination, and the proxy admits its origin). */
export function loopbackDoor(url: string | undefined): { host: string; port: number } | null {
  const o = selfOrigin(url);
  const m = o ? /^(.*):(\d+)$/.exec(o) : null;
  return m && ["127.0.0.1", "localhost", "::1"].includes(m[1]!) ? { host: m[1]!, port: Number(m[2]) } : null;
}

// Both pipes below end the other side with end(), never destroy(): destroy drops what is still buffered, and an answer
// followed at once by its server's close came back empty through the fence (measured on the workhorse, 19.11.).

/** Inside the Linux fence: 127.0.0.1:port -> the Unix socket the proxy listens on outside. Moves bytes, decides nothing.
 *  When the seat's door is on the host's loopback, its port on the seat's OWN loopback carries a tunnel to it: the
 *  forwarder asks the proxy for exactly that origin (the one the proxy admits), so `curl $FLEET_SELF_URL` works inside. */
export function egressForward(port: number, sock: string, ready?: string, door: { host: string; port: number } | null = null) {
  const pipeTo = (c: Socket, preamble: string | null): void => {
    c.on("error", () => {});
    c.pause();
    const up = createConnection({ path: sock });
    up.on("error", () => c.destroy());
    c.on("close", () => up.end()); up.on("close", () => c.end());
    const join = (rest: Buffer): void => { if (rest.length) c.write(rest); c.pipe(up); up.pipe(c); c.resume(); };
    if (!preamble) { up.once("connect", () => join(Buffer.alloc(0))); return; }
    up.once("connect", () => up.write(preamble));
    let head = Buffer.alloc(0);
    const onHead = (d: Buffer): void => {
      head = Buffer.concat([head, d]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) { if (head.length > 16_384) c.destroy(); return; }
      up.off("data", onHead);
      if (!/^HTTP\/1\.[01] 200/.test(head.toString("latin1"))) { c.destroy(); return; }
      join(head.subarray(end + 4));
    };
    up.on("data", onHead);
  };
  const s = createServer((c) => pipeTo(c, null));
  let pending = door ? 2 : 1;
  const up = (): void => { if (--pending === 0 && ready) writeFileSync(ready, "1"); };
  s.listen(port, "127.0.0.1", up);
  if (door) {
    const target = `${door.host.includes(":") && !door.host.startsWith("[") ? `[${door.host}]` : door.host}:${door.port}`;
    const d = createServer((c) => pipeTo(c, `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    d.on("error", up); // a port the seat itself already holds: the door is lost, the way out stays
    d.listen(door.port, door.host === "localhost" || door.host.startsWith("127.") ? "127.0.0.1" : "::1", up);
  }
  return s;
}

/** The command a Linux fence runs in place of the seat's own: the forwarder on the seat's own loopback, a bounded wait
 *  for its ready file, then the seat's command in the shell's place (so bwrap's child is that command, as before). The
 *  forwarder ends with the fence's PID namespace. One spelling for server.ts#piFencedBwrapLine and the suite's probe. */
export function egressInnerArgv(runtime: string, script: string, sock: string, ready: string): string[] {
  return ["/bin/sh", "-c",
    `rm -f "$4"; "$1" "$2" forward ${EGRESS_INNER_PORT} "$3" "$4" >/dev/null 2>&1 & n=0; while [ ! -e "$4" ] && [ $n -lt 30 ]; do sleep 0.1; n=$((n+1)); done; shift 4; exec "$@"`,
    "fleet-egress", runtime, script, sock, ready];
}

// ---------------------------------------------------------------------------------------------------------
// The two command lines (server.ts#piFencedBwrapLine, server.ts#PI_ZAI_HARNESS):
//   proxy <sock-or-tcp> [port-file] <watch-pid>    outside the fence; `tcp` listens on 127.0.0.1:0
//   forward <port> <sock> [ready-file]             inside the Linux fence
// ---------------------------------------------------------------------------------------------------------
if (import.meta.main || process.argv[1]?.endsWith("pi-egress.ts")) {
  const [mode, a, b, c] = process.argv.slice(2);
  // a pane's Ctrl+C or a terminal hang-up is pi's to handle; this helper ends with the seat (watch below)
  process.on("SIGINT", () => {});
  if (mode === "forward" && a && b) {
    egressForward(Number(a), b, c, loopbackDoor(process.env.FLEET_SELF_URL));
  } else if (mode === "proxy" && a) {
    const self = selfOrigin(process.env.FLEET_SELF_URL);
    const allow = new Set(self ? [self] : []);
    const log = (line: string): void => { process.stderr.write(`${new Date().toISOString()} ${line}\n`); };
    const server = egressProxy({ allow, log });
    const watch = Number(a === "tcp" ? c : b);
    if (a === "tcp") {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object" && b) writeFileSync(b, String(addr.port));
      });
    } else {
      try { unlinkSync(a); } catch { /* none left */ }
      server.listen(a);
    }
    log(`listening (${a === "tcp" ? "tcp 127.0.0.1" : a}); own door: ${self ?? "none"}`);
    // the seat's outer shell: when it is gone, so is this proxy
    // its socket or port file goes with it, so a folder's pane-named files do not pile up
    const own = a === "tcp" ? b : a;
    const end = (): never => { try { if (own) unlinkSync(own); } catch { /* gone already */ } process.exit(0); };
    // the line ends it with a plain kill once its seat is done: that end clears up too
    process.on("SIGTERM", end); process.on("SIGHUP", end);
    if (watch > 1) setInterval(() => { try { process.kill(watch, 0); } catch { end(); } }, 2000);
  } else {
    process.stderr.write("usage: pi-egress.ts proxy <sock|tcp> [port-file] <watch-pid> | forward <port> <sock> [ready-file]\n");
    process.exit(2);
  }
}
