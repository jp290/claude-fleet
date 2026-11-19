// The network fence's decision, run: which addresses a fenced Pi seat reaches through its egress proxy, and the
// proxy itself answering real connections on a Unix socket (server/pi-egress.ts).
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { addressKey, loopbackDoor, egressDecision, egressEnv, egressProxy, egressRefusal, selfOrigin, splitTarget, type HostNet, type Resolve } from "./pi-egress";

const none = new Set<string>();
const noNet: HostNet[] = [];
// Tracked files name no tailnet address but the placeholders (e2e/pins.ts leak-pin), so the range's other members are assembled
const tn = (b: number, c: number, d: number): string => [100, b, c, d].join(".");
const DOOR = tn(90, 1, 2);

describe("egressRefusal: only the public internet passes", () => {
  test.each([
    DOOR, tn(80, 7, 9), "100.64.0.1", tn(127, 255, 254), // the tailnet (CGNAT range)
    "10.0.0.1", "172.16.5.4", "172.31.255.255", "192.168.40.23", // private LANs
    "127.0.0.1", "127.53.0.1", "0.0.0.0", "169.254.169.254", // loopback, unspecified, cloud metadata
    "224.0.0.251", "255.255.255.255", "198.18.0.1", "192.0.2.1",
    "::1", "::", "fe80::1", "fd7a:115c:a1e0::1", "fc00::1", // IPv6 loopback, link-local, Tailscale ULA
    "::ffff:127.0.0.1", `::ffff:${DOOR}`, "::ffff:7f00:1", // IPv4-mapped forms of refused addresses
    "64:ff9b::7f00:1", "2002:7f00:1::1", "2001::1", "2001:db8::1", "ff02::1",
  ])("%s is refused", (ip) => {
    expect(egressRefusal(ip, noNet)).not.toBeNull();
  });
  test.each(["1.1.1.1", "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.32.0.1", "2606:4700::1111", "::ffff:1.1.1.1"])("%s passes", (ip) => {
    expect(egressRefusal(ip, noNet)).toBeNull();
  });
  // a host with public addresses: its own, in every spelling, and every device on its networks (a LAN with global IPv6)
  const host = (addr: string, bits: number): HostNet[] => [{ key: addressKey(addr)!, bits: 128, why: "an address of this host" },
    { key: addressKey(addr)!, bits, why: "on a network this host is on (its LAN)" }];
  test.each([
    ["198.199.1.77", "198.199.1.77", 96 + 24], ["::ffff:198.199.1.77", "198.199.1.77", 96 + 24], ["0:0:0:0:0:ffff:c6c7:14d", "198.199.1.77", 96 + 24],
    ["2a01:4f8:0:0:0:0:0:5", "2a01:4f8::5", 64], ["2A01:04F8::0005", "2a01:4f8::5", 64],
  ] as const)("%s is this host's own address (%s)", (ip, own, bits) => {
    expect(egressRefusal(ip, host(own, bits))).toBe("an address of this host");
  });
  test("a device on the host's own IPv6 /64 or public IPv4 /24 is the LAN, a neighbour network is not", () => {
    expect(egressRefusal("2a01:4f8::1", host("2a01:4f8::5", 64))).toBe("on a network this host is on (its LAN)");
    expect(egressRefusal("198.199.1.1", host("198.199.1.77", 96 + 24))).toBe("on a network this host is on (its LAN)");
    expect(egressRefusal("2a01:4f8:0:1::1", host("2a01:4f8::5", 64))).toBeNull();
    expect(egressRefusal("198.199.2.1", host("198.199.1.77", 96 + 24))).toBeNull();
  });
  test("IPv4-compatible and malformed IPv6 are refused", () => {
    expect(egressRefusal("::127.0.0.1", noNet)).not.toBeNull();
    expect(egressRefusal("2001:4860::88888", noNet)).toBe("not an address");
  });
  test("a name is never an address", () => {
    expect(egressRefusal("localhost", noNet)).toBe("not an address");
  });
});

describe("egressDecision: a name is judged by every address it resolves to", () => {
  const dns = (map: Record<string, string[]>): Resolve => async (h) => { if (!map[h]) throw new Error("ENOTFOUND"); return map[h]!; };
  test("a name that resolves into the tailnet is refused, and so is one with a single private answer among public ones", async () => {
    const resolve = dns({ "rebind.example": [DOOR], "mixed.example": ["1.1.1.1", "192.168.1.1"] });
    expect(await egressDecision("rebind.example", 443, { allow: none, resolve, own: noNet })).toHaveProperty("refused");
    expect(await egressDecision("mixed.example", 443, { allow: none, resolve, own: noNet })).toHaveProperty("refused");
  });
  test("a public name goes to the address that was checked", async () => {
    expect(await egressDecision("api.example", 443, { allow: none, resolve: dns({ "api.example": ["1.1.1.1"] }), own: noNet })).toEqual({ ips: ["1.1.1.1"] });
  });
  test("the seat's own Fleet door passes by its exact host:port and no other port", async () => {
    const resolve = dns({ [DOOR]: [DOOR] });
    const allow = new Set([selfOrigin(`http://${DOOR}:8790`)!]);
    expect(await egressDecision(DOOR, 8790, { allow, resolve, own: noNet })).toEqual({ ips: [DOOR] });
    expect(await egressDecision(DOOR, 8950, { allow, resolve, own: noNet })).toHaveProperty("refused");
  });
  test("a door on the host's loopback is named for the forwarder, a door elsewhere is not", () => {
    expect(loopbackDoor("http://127.0.0.1:8790")).toEqual({ host: "127.0.0.1", port: 8790 });
    expect(loopbackDoor("http://[::1]:8790/")).toEqual({ host: "::1", port: 8790 });
    expect(loopbackDoor(`http://${DOOR}:8790`)).toBeNull();
    expect(selfOrigin("http://[::1]:8790")).toBe("::1:8790");
  });
  test("selfOrigin names host:port, with the scheme's port when none is written", () => {
    expect(selfOrigin("http://127.0.0.1:8790/")).toBe("127.0.0.1:8790");
    expect(selfOrigin("https://Fleet.example")).toBe("fleet.example:443");
    expect(selfOrigin(undefined)).toBeNull();
    expect(selfOrigin("file:///x")).toBeNull();
  });
  test("splitTarget reads bracketed IPv6 and refuses what is no host:port", () => {
    expect(splitTarget("[::1]:443", null)).toEqual({ host: "::1", port: 443 });
    expect(splitTarget("api.z.ai:443", null)).toEqual({ host: "api.z.ai", port: 443 });
    expect(splitTarget("api.z.ai", null)).toBeNull();
    expect(splitTarget("a:0", null)).toBeNull();
    expect(splitTarget("a:b:c", null)).toBeNull();
  });
});

// The proxy over a real Unix socket. Loopback stands in for "the public internet" through an injected resolver that
// names a public address and an own-address set that is empty, so the whole path runs without leaving this host.
describe("egressProxy answers real connections", () => {
  const ask = (sock: string, text: string): Promise<string> => new Promise((done) => {
    const c = createConnection({ path: sock });
    let out = "";
    c.on("data", (d) => { out += d.toString("latin1"); if (out.includes("\r\n\r\n") && /200 Connection Established/.test(out)) c.write("PING\n"); if (out.includes("PONG")) c.end(); });
    c.on("close", () => done(out));
    c.on("error", () => done(out));
    c.write(text);
    setTimeout(() => c.destroy(), 3000);
  });
  const withRig = async (fn: (sock: string, port: number) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(`${tmpdir()}/egress-`);
    const target: Server = createServer((s) => {
      let buf = "";
      s.on("data", (d) => {
        buf += d.toString();
        if (buf.startsWith("PING")) s.end("PONG\n");
        else if (buf.includes("\r\n\r\n")) s.end(`HTTP/1.1 200 OK\r\nContent-Length: ${buf.length}\r\n\r\n${buf}`);
      });
    });
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", () => r()));
    const port = (target.address() as { port: number }).port;
    // "public.example" resolves to the stand-in, which the empty own-set and the allow entry let through; every
    // other name is judged by the real rules (127.0.0.1 itself stays loopback and is refused)
    const resolve: Resolve = async (h) => (h === "public.example" ? ["127.0.0.1"] : [h]);
    const proxy = egressProxy({ allow: new Set([`public.example:${port}`]), resolve, own: () => noNet });
    const sock = `${dir}/egress.sock`;
    await new Promise<void>((r) => proxy.listen(sock, () => r()));
    try { await fn(sock, port); } finally { proxy.close(); target.close(); rmSync(dir, { recursive: true, force: true }); }
  };
  test("CONNECT to loopback, the tailnet or a mapped loopback is answered 403 and never tunnelled", async () => {
    await withRig(async (sock, port) => {
      for (const t of [`127.0.0.1:${port}`, `[::1]:${port}`, `[::ffff:127.0.0.1]:${port}`, `${DOOR}:8950`, `2130706433:${port}`]) {
        const out = await ask(sock, `CONNECT ${t} HTTP/1.1\r\nHost: ${t}\r\n\r\n`);
        expect(out).toStartWith("HTTP/1.1 403");
        expect(out).not.toContain("PONG");
      }
    });
  });
  test("CONNECT to an admitted target tunnels bytes both ways", async () => {
    await withRig(async (sock, port) => {
      const out = await ask(sock, `CONNECT public.example:${port} HTTP/1.1\r\nHost: public.example:${port}\r\n\r\n`);
      expect(out).toContain("200 Connection Established");
      expect(out).toContain("PONG");
    });
  });
  test("a plain http:// request goes out in origin form, without proxy headers, and loopback stays refused", async () => {
    await withRig(async (sock, port) => {
      const ok = await ask(sock, `GET http://public.example:${port}/p?q=1 HTTP/1.1\r\nHost: public.example:${port}\r\nProxy-Authorization: x\r\n\r\n`);
      expect(ok).toContain("HTTP/1.1 200 OK");
      expect(ok).toContain("GET /p?q=1 HTTP/1.1");
      expect(ok).not.toContain("Proxy-Authorization");
      const no = await ask(sock, `GET http://localhost:${port}/ HTTP/1.1\r\nHost: localhost\r\n\r\n`);
      expect(no).toStartWith("HTTP/1.1 403");
    });
  });
});

describe("egressEnv: the seat's command sees the proxy it can reach", () => {
  // the line as the pane's shell runs it: the assignments before a command that prints what it got
  const seen = (line: string, pre = ""): Record<string, string> => {
    const p = Bun.spawnSync(["/bin/sh", "-c", `${pre}${line}/usr/bin/env`], { env: { PATH: "/usr/bin:/bin" } });
    return Object.fromEntries(p.stdout.toString().trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  };
  test("Darwin: the port the pane's shell read is the one every proxy variable names, and nothing goes past it", () => {
    const e = seen(egressEnv("$FLEET_EGRESS_PORT", true), "FLEET_EGRESS_PORT=58123; ");
    for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) expect(e[k]).toBe("http://127.0.0.1:58123");
    expect(e.NO_PROXY).toBe("");
    expect(e.ALL_PROXY).toBe("");
  });
  test("Linux: the forwarder's fixed port, the seat's own loopback past the proxy, and NODE_OPTIONS kept", () => {
    const e = seen(egressEnv("8899", false), "NODE_OPTIONS=--max-old-space-size=512; export NODE_OPTIONS; ");
    expect(e.HTTPS_PROXY).toBe("http://127.0.0.1:8899");
    expect(e.NO_PROXY).toBe("localhost,127.0.0.1,::1");
    expect(e.NODE_OPTIONS).toBe("--disable-warning=UNDICI-EHPA --max-old-space-size=512");
  });
  test("anything but a port or a variable's name is refused before it reaches a shell line", () => {
    for (const bad of ["", "80; rm -rf x", "$(id)", "8080\"", "$lower"]) expect(() => egressEnv(bad, true)).toThrow();
  });
});
