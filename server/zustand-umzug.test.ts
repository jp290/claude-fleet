// DER UMZUG DES ZUSTANDS AUS DEM CHECKOUT (server/zustand-umzug.ts). Die Liste nennt jeden Eintrag, den git ignoriert
// zeigt, mit seiner Art; der Umzug benennt nur den Zustand um, verweigert, solange ein Server ihn hält oder ein Ziel schon
// da ist, und danach startet der Server auf dem umgezogenen Ordner und findet alles wieder.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dropsCwdOf, dropsDirOf, ensureDropsDir } from "./drops";
import { outsideStateDirOf, stateDirChoice } from "./state-rule";
import { artOf, liste, plan, umziehen } from "./zustand-umzug";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-umzug-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home");
let n = 0;

// ein Checkout wie dieser Mac ihn hat: Code, eingecheckt, und daneben was git ignoriert
function fleetCheckout(): string {
  const c = join(root, `fleet-${n++}`);
  mkdirSync(c, { recursive: true });
  const g = (...a: string[]) => Bun.spawnSync(["git", "-C", c, ...a]);
  g("init", "-q", "-b", "main");
  writeFileSync(join(c, ".gitignore"), [".env", ".env.bak*", "fleet.json", "fleet.json.bak", "fleet.pid", "*.jsonl", "*.jsonl.1",
    "streams/", "eigene-packs/", "drops/", "server.log", "watchdog.log", "node_modules", "public/app.js", "/*.png", ".agents/",
    ".claude/settings.local.json", "OWNER.md", "mystery.bin"].join("\n"));
  writeFileSync(join(c, "server.ts"), "// code\n");
  mkdirSync(join(c, "public"), { recursive: true });
  writeFileSync(join(c, "public/index.html"), "<!doctype html>\n");
  g("add", "-A"); g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "code");
  const files: Record<string, string> = {
    "fleet.json": "{\"token\":\"x\"}", "fleet.json.bak": "{}", ".env": "FLEET_PORT=1\n", ".env.bak-1": "FLEET_PORT=0\n",
    "audit.jsonl": "{}\n", "audit.jsonl.1": "{}\n", "platten-hueter.reap.jsonl": "{}\n", "streams/1.log": "x", "eigene-packs/a.md": "# a",
    "drops/1-shot.png": "p", "server.log": "l", "OWNER.md": "o", "watchdog.log": "w", "node_modules/x/index.js": "",
    "public/app.js": "", "shot.png": "p", ".agents/skills/s/SKILL.md": "", ".claude/settings.local.json": "{}", "mystery.bin": "?",
  };
  for (const [p, t] of Object.entries(files)) { mkdirSync(join(c, p, ".."), { recursive: true }); writeFileSync(join(c, p), t); }
  return c;
}

describe("die Art eines Eintrags", () => {
  test("Zustand, Dienst-Log, Harness, Build, Streugut, und was keins davon ist", () => {
    for (const p of ["fleet.json", "fleet.json.bak", "fleet.json.123.tmp", ".env", ".env.bak-20260906-0317", "audit.jsonl", "audit.jsonl.1",
      "audit.jsonl.archive", "platten-hueter.reap.jsonl", "streams/", "sitz-skills/", "e2e-trail/", "OWNER.md", "server.log",
      "tmux-server", ".fleet-sync-status.json", "agenten.json", "vertrauen-gesetzt.json", "post-land-audit-queue.json"])
      expect(`${p} ${artOf(p)}`).toBe(`${p} state`);
    expect(artOf("drops/")).toBe("uploads");
    expect(artOf("watchdog.log")).toBe("service");
    expect(artOf("fleet-sync.log")).toBe("service");
    for (const p of [".agents/", ".claude/settings.local.json", ".codex/hooks.json"]) expect(artOf(p)).toBe("harness");
    for (const p of ["node_modules/", "public/app.js", "graphify-out/"]) expect(artOf(p)).toBe("build");
    for (const p of ["band-a.png", "workbench-1440x900-work.png", ".playwright-mcp/"]) expect(artOf(p)).toBe("litter");
    for (const p of ["mystery.bin", "src/x.ts", "server.ts.orig"]) expect(artOf(p)).toBe("unknown");
  });
});

describe("die Liste", () => {
  test("nennt jeden ignorierten Eintrag genau einmal, und nur den Zustand als umziehend", () => {
    const c = fleetCheckout();
    const target = join(root, "ziel-liste");
    const p = plan(c, { FLEET_STATE_DIR: target });
    const git = Bun.spawnSync(["git", "-C", c, "status", "--ignored", "--porcelain"]).stdout.toString()
      .split("\n").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3)).sort();
    expect(p.eintraege.map((e) => e.path).sort()).toEqual(git);
    const art = Object.fromEntries(p.eintraege.map((e) => [e.path, e.art]));
    expect(art["fleet.json"]).toBe("state");
    expect(art["drops/"]).toBe("uploads");
    expect(p.uploads.map((u) => [u.from, u.to])).toEqual([[join(c, "drops/1-shot.png"), join(dropsDirOf(join(target, "drops"), c), "1-shot.png")]]);
    expect(art["streams/"]).toBe("state");
    expect(art[".env.bak-1"]).toBe("state");
    expect(art["watchdog.log"]).toBe("service");
    expect(art["node_modules/"]).toBe("build");
    expect(art["shot.png"]).toBe("litter");
    expect(art["mystery.bin"]).toBe("unknown");
    const text = liste(p);
    expect(text).toContain(`state after    ${target}`);
    expect(text).toContain("nothing stands in the way");
    expect(text).not.toContain("{\"token\""); // Namen, nie Inhalte
  });

  test("die Liste verändert nichts", () => {
    const c = fleetCheckout();
    const before = Bun.spawnSync(["git", "-C", c, "status", "--ignored", "--porcelain"]).stdout.toString();
    plan(c, { FLEET_STATE_DIR: join(root, "ziel-nichts") });
    expect(Bun.spawnSync(["git", "-C", c, "status", "--ignored", "--porcelain"]).stdout.toString()).toBe(before);
    expect(existsSync(join(root, "ziel-nichts"))).toBe(false);
  });
});

describe("der Umzug", () => {
  test("benennt den Zustand um, lässt alles andere stehen, und der Server findet danach alles im Ordner außen", () => {
    const c = fleetCheckout();
    const out = outsideStateDirOf(c, home);
    expect(stateDirChoice(c, {}, home).why).toBe("checkout");
    const moved = umziehen(plan(c, { FLEET_STATE_DIR: out }), 1);
    expect(moved.sort()).toEqual([".env", ".env.bak-1", "OWNER.md", "audit.jsonl", "audit.jsonl.1", "drops/1-shot.png", "eigene-packs",
      "fleet.json", "fleet.json.bak", "platten-hueter.reap.jsonl", "server.log", "streams"].sort());
    // das Upload liegt im Ordner dieses Checkouts unter drops/ des Zustands, wo der Server es liest; im Checkout kein drops/ mehr
    const own = dropsDirOf(join(out, "drops"), c);
    expect([readFileSync(join(own, "1-shot.png"), "utf8"), dropsCwdOf(own), existsSync(join(c, "drops"))]).toEqual(["p", c, false]);
    // der Server (ohne FLEET_STATE_DIR) wählt jetzt den Ordner außen und findet dort, was er hatte
    expect(stateDirChoice(c, {}, home)).toMatchObject({ dir: out, why: "outside" });
    expect(readFileSync(join(out, "fleet.json"), "utf8")).toBe("{\"token\":\"x\"}");
    expect(readFileSync(join(out, "streams/1.log"), "utf8")).toBe("x");
    expect(readFileSync(join(out, "eigene-packs/a.md"), "utf8")).toBe("# a");
    // im Checkout steht kein Zustand mehr; was kein Zustand ist, blieb
    const left = plan(c, { FLEET_STATE_DIR: out }).eintraege;
    expect(left.filter((e) => e.art === "state")).toEqual([]);
    expect(left.map((e) => e.path)).toContain("watchdog.log");
    expect(left.map((e) => e.path)).toContain("mystery.bin");
    // jeder Schritt steht im Journal, der Rückweg sind dieselben Umbenennungen rückwärts
    const journal = readFileSync(join(out, "umzug.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { from: string; to: string });
    expect(journal.length).toBe(moved.length);
    expect(journal[0]!.from.startsWith(`${c}/`) && journal[0]!.to.startsWith(`${out}/`)).toBe(true);
  });

  test("Uploads allein ziehen auch neben einem laufenden Server um: lose ins Checkout-Fach, das Fach eines Sitzes in seins", async () => {
    const c = fleetCheckout();
    const out = join(root, "ziel-uploads");
    umziehen(plan(c, { FLEET_STATE_DIR: out }), 1); // der Zustand ist schon außen, wie am Mac nach Schritt 8
    // was ein Server, der seinen Zustand noch im Checkout hatte, dort ablegte: ein loses Upload und das Fach eines Sitzes
    mkdirSync(join(c, "drops"), { recursive: true });
    writeFileSync(join(c, "drops", "2-alt.png"), "alt");
    const seat = join(root, "irgendein-sitz");
    const fach = ensureDropsDir(join(c, "drops"), seat);
    writeFileSync(join(fach, "3-sitz.png"), "sitz");
    const holder = Bun.spawn(["sh", "-c", "sleep 30; :", "server.ts"]);
    try {
      writeFileSync(join(out, "fleet.pid"), `${holder.pid}\n`);
      const p = plan(c, { FLEET_STATE_DIR: out });
      expect(p.hindernisse).toEqual([]);
      expect(umziehen(p, 2).sort()).toEqual([`drops/2-alt.png`, `drops/${fach.split("/").pop()}/3-sitz.png`].sort());
    } finally { holder.kill(); await holder.exited; }
    expect(readFileSync(join(dropsDirOf(join(out, "drops"), c), "2-alt.png"), "utf8")).toBe("alt");
    const seatFach = dropsDirOf(join(out, "drops"), seat);
    expect([readFileSync(join(seatFach, "3-sitz.png"), "utf8"), dropsCwdOf(seatFach), existsSync(join(c, "drops"))]).toEqual(["sitz", seat, false]);
  });

  test("ein Upload, dessen Name im Ziel schon steht, hält den Umzug auf und bleibt", () => {
    const c = fleetCheckout();
    const out = join(root, "ziel-upload-belegt");
    writeFileSync(join(ensureDropsDir(join(out, "drops"), c), "1-shot.png"), "anders");
    const p = plan(c, { FLEET_STATE_DIR: out });
    expect(p.hindernisse.join(" ")).toContain("1-shot.png exists already");
    expect(() => umziehen(p)).toThrow(/refused/);
    expect([readFileSync(join(c, "drops/1-shot.png"), "utf8"), readFileSync(join(dropsDirOf(join(out, "drops"), c), "1-shot.png"), "utf8")]).toEqual(["p", "anders"]);
  });

  test("verweigert, solange ein Fleet-Server den Zustand hält, und bewegt dann nichts", async () => {
    const c = fleetCheckout();
    const holder = Bun.spawn(["sh", "-c", "sleep 30; :", "server.ts"]);
    try {
      writeFileSync(join(c, "fleet.pid"), `${holder.pid}\n`);
      const p = plan(c, { FLEET_STATE_DIR: join(root, "ziel-server") });
      expect(p.hindernisse.join(" ")).toContain(`pid ${holder.pid}`);
      expect(() => umziehen(p)).toThrow(/refused/);
      expect(existsSync(join(c, "fleet.json"))).toBe(true);
      expect(existsSync(join(root, "ziel-server"))).toBe(false);
    } finally { holder.kill(); await holder.exited; }
  });

  test("eine fleet.pid ohne lebenden Server hält nichts auf", () => {
    const c = fleetCheckout();
    writeFileSync(join(c, "fleet.pid"), "999999\n");
    expect(plan(c, { FLEET_STATE_DIR: join(root, "ziel-tot") }).hindernisse).toEqual([]);
  });

  test("verweigert, wenn ein Name im Ziel schon steht, statt ihn zu überschreiben", () => {
    const c = fleetCheckout();
    const target = join(root, "ziel-belegt");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "fleet.json"), "{\"other\":1}");
    const p = plan(c, { FLEET_STATE_DIR: target });
    expect(p.hindernisse.join(" ")).toContain("fleet.json exists already");
    expect(() => umziehen(p)).toThrow(/refused/);
    expect(readFileSync(join(target, "fleet.json"), "utf8")).toBe("{\"other\":1}");
  });

  test("bleibt ein Umbenennen hängen, geht alles zurück, und fleet.json kommt zuletzt, damit bis dahin der alte Aufbau gilt", () => {
    const c = fleetCheckout();
    const target = join(root, "ziel-halb");
    mkdirSync(target, { recursive: true });
    const p = plan(c, { FLEET_STATE_DIR: target });
    // ein Ziel, das erst nach dem Planen entsteht, lässt das Umbenennen von streams/ scheitern
    mkdirSync(join(target, "streams", "belegt"), { recursive: true });
    expect(() => umziehen(p)).toThrow(/the checkout is as it was/);
    for (const f of ["fleet.json", "audit.jsonl", ".env", "streams/1.log"]) expect(existsSync(join(c, f))).toBe(true);
    expect(existsSync(join(target, "fleet.json"))).toBe(false);
    expect(stateDirChoice(c, {}, home).why).toBe("checkout");
  });

  test("verweigert einen Baum, dem kein Server folgt: einen verknüpften Worktree", () => {
    const c = fleetCheckout();
    const wt = join(root, `wt-${n++}`);
    Bun.spawnSync(["git", "-C", c, "worktree", "add", "-q", wt]);
    writeFileSync(join(wt, "fleet.json"), "{}");
    expect(plan(wt, { FLEET_STATE_DIR: join(root, "ziel-wt") }).hindernisse.join(" ")).toContain("no main checkout");
  });

  test("verweigert ein Ziel im Checkout", () => {
    const c = fleetCheckout();
    expect(plan(c, { FLEET_STATE_DIR: join(c, "state") }).hindernisse.join(" ")).toContain("lies in the checkout");
  });
});
