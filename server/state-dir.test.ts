// WO EINE FLEET IHREN ZUSTAND HAT (server/state-dir.ts, Richtung Schritt 8). Ein frischer Klon legt ihn außerhalb des
// Checkouts ab, eine Fleet von vorher läuft weiter, wo sie ist, bis sie umzieht, eine Kopie ohne .git behält ihn bei sich,
// und FLEET_STATE_DIR schlägt alles. Die Skripte fragen dieselbe Regel über `bun server/state-dir.ts <checkout>`.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { outsideStateDirOf, stateDirChoice, stateKeyOf } from "./state-rule";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fleet-state-dir-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const home = join(root, "home");
let n = 0;
const checkout = (git: boolean): string => {
  const d = join(root, `checkout-${n++}`);
  mkdirSync(d, { recursive: true });
  if (git) Bun.spawnSync(["git", "init", "-q", d]);
  return d;
};

describe("der Zustandsordner", () => {
  test("ein frischer Klon: außerhalb des Checkouts, unter dem Home, nach dem echten Pfad benannt", () => {
    const c = checkout(true);
    const choice = stateDirChoice(c, {}, home);
    expect(choice.why).toBe("outside");
    expect(choice.dir).toBe(join(home, ".local/state/claude-fleet/fleets", c.slice(1).replace(/\//g, "-")));
    expect(choice.dir.startsWith(`${c}/`)).toBe(false);
  });

  test("zwei Checkouts teilen nie einen Zustand, auch nicht bei gleichem Ordnernamen", () => {
    const a = join(root, "x", "claude-fleet"), b = join(root, "y", "claude-fleet");
    mkdirSync(a, { recursive: true }); mkdirSync(b, { recursive: true });
    expect(outsideStateDirOf(a, home)).not.toBe(outsideStateDirOf(b, home));
  });

  test("der Name folgt dem echten Pfad: ein Symlink auf den Checkout findet denselben Ordner", () => {
    const c = checkout(true);
    const link = join(root, "link");
    Bun.spawnSync(["ln", "-s", c, link]);
    expect(stateKeyOf(link)).toBe(stateKeyOf(c));
  });

  test("eine Fleet von vorher (fleet.json im Checkout, außen keine) läuft weiter, wo sie ist", () => {
    const c = checkout(true);
    writeFileSync(join(c, "fleet.json"), "{}");
    expect(stateDirChoice(c, {}, home)).toMatchObject({ dir: c, why: "checkout" });
  });

  test("nach dem Umzug gewinnt der Ordner außen, auch wenn im Checkout wieder eine fleet.json liegt", () => {
    const c = checkout(true);
    writeFileSync(join(c, "fleet.json"), "{}");
    const out = outsideStateDirOf(c, home);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "fleet.json"), "{}");
    expect(stateDirChoice(c, {}, home)).toMatchObject({ dir: out, why: "outside" });
  });

  test("eine Kopie ohne .git (Stufe, Testinstanz, Image) behält ihren Zustand bei sich", () => {
    const c = checkout(false);
    expect(stateDirChoice(c, {}, home)).toMatchObject({ dir: c, why: "copy" });
  });

  test("ein verknüpfter Worktree (.git ist eine Datei) behält seinen Zustand bei sich: er geht mit dem Worktree", () => {
    const main = checkout(true);
    Bun.spawnSync(["git", "-C", main, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"]);
    const wt = join(root, `wt-${n++}`);
    Bun.spawnSync(["git", "-C", main, "worktree", "add", "-q", wt]);
    expect(stateDirChoice(wt, {}, home)).toMatchObject({ dir: wt, why: "copy" });
    expect(stateDirChoice(main, {}, home).why).toBe("outside");
  });

  test("FLEET_STATE_DIR schlägt jede Regel; leer zählt als ungesetzt; relativ gegen das Arbeitsverzeichnis", () => {
    const c = checkout(true);
    writeFileSync(join(c, "fleet.json"), "{}");
    expect(stateDirChoice(c, { FLEET_STATE_DIR: "/tmp/fleet-zustand-probe" }, home)).toMatchObject({ dir: "/tmp/fleet-zustand-probe", why: "env" });
    expect(stateDirChoice(c, { FLEET_STATE_DIR: "" }, home).why).toBe("checkout");
    expect(stateDirChoice(c, { FLEET_STATE_DIR: "zustand" }, home).dir).toBe(resolve("zustand"));
  });
});

describe("wer nur die Regel fragt, legt den Zustandsordner des Prozesses nicht fest", () => {
  // bun test lädt viele Testdateien in einen Prozess: eine Datei, die die Regel oder den e2e-Pfad lädt, darf STATE_DIR
  // nicht vor einer späteren Datei festlegen, die ihren eigenen FLEET_STATE_DIR setzt
  test("nach der Regel und e2e/trail-emit.ts gilt der FLEET_STATE_DIR, der vor dem ersten Import von state-dir.ts gesetzt ist", () => {
    const own = join(root, "eigener-zustand");
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FLEET_")) env[k] = v;
    const mod = (rel: string) => JSON.stringify(join(import.meta.dir, rel));
    const run = Bun.spawnSync([process.execPath, "--no-env-file", "-e", [
      `await import(${mod("state-rule.ts")}); await import(${mod("../e2e/trail-emit.ts")});`,
      `process.env.FLEET_STATE_DIR = ${JSON.stringify(own)};`,
      `const { STATE_DIR } = await import(${mod("state-dir.ts")}); console.log(STATE_DIR);`].join("\n")], { env });
    expect({ code: run.exitCode, err: run.exitCode === 0 ? "" : run.stderr.toString().slice(0, 600) }).toEqual({ code: 0, err: "" });
    expect(run.stdout.toString().trim()).toBe(own);
  });
});

describe("die Tür für die Skripte: bun server/state-dir.ts <checkout>", () => {
  const cli = (args: string[], env: Record<string, string> = {}): string => {
    const base: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "FLEET_STATE_DIR") base[k] = v;
    const run = Bun.spawnSync([process.execPath, join(import.meta.dir, "state-dir.ts"), ...args], { env: { ...base, ...env } });
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString();
  };

  test("eine Zeile mit dem Ordner, mit --why die Regel dazu, wie der Server sie wählt", () => {
    const c = checkout(false);
    expect(cli([c])).toBe(`${c}\n`);
    expect(cli([c, "--why"])).toBe(`${c}\tcopy\n`);
    expect(cli([c], { FLEET_STATE_DIR: "/tmp/fleet-zustand-probe" })).toBe("/tmp/fleet-zustand-probe\n");
  });

  test("ohne Argument: der Checkout, in dem das Modul liegt", () => {
    const own = cli(["--why"]).trim().split("\t");
    expect(["copy", "checkout", "outside"]).toContain(own[1]);
  });
});
