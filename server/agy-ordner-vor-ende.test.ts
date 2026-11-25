// Auftrag H Punkt 1: die Ein-agy-je-Ordner-Abweisung kommt VOR jedem Ende eines Sitzes (Nachfolge, Lane-Harness-Wechsel,
// Neustart, Heal) — der Vorgänger läuft weiter und der Aufrufer bekommt den Abweisungssatz.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted, post, type Fixture } from "./branches-testkit";

const { SOCKETS, fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);

const tmux = (f: Fixture, ...args: string[]) =>
  Bun.spawnSync(["tmux", "-L", f.sock, ...args], { env: { ...process.env, TMUX_TMPDIR: SOCKETS } });

const paneIdOf = (f: Fixture, slot: number): string | null => {
  const r = tmux(f, "display-message", "-p", "-t", `s${slot}`, "#{pane_id}");
  return r.exitCode === 0 ? r.stdout.toString().trim() || null : null;
};

const slotRow = (f: Fixture, slot: number): Record<string, unknown> | undefined =>
  (persisted(f).slots as Record<string, Record<string, unknown>> | undefined)?.[String(slot)];

describe("Ein-agy-je-Ordner-Abweisung vor jedem Ende", () => {
  test("Nachfolge auf agy in einem schon von agy gehaltenen Ordner weist ab, bevor der Vorgänger endet (auch über Symlink)", async () => {
    const f = fixture();
    const shared = join(dirname(f.repo), "shared");
    const alias = join(dirname(f.repo), "shared-link");
    mkdirSync(shared, { recursive: true });
    symlinkSync(shared, alias);
    const env = { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent") };

    const [a1, a2, a3] = await life(f, [
      post("/api/slots/1/open", { cwd: shared, harness: "agy", label: "Halter" }),
      post("/api/slots/2/open", { cwd: shared, label: "Vorgaenger" }),
      post("/api/slots/3/open", { cwd: alias, label: "VorgaengerLink" }),
      "save",
    ], env);
    expect([a1?.status, a2?.status, a3?.status]).toEqual([200, 200, 200]);

    const before2 = slotRow(f, 2)!;
    const before3 = slotRow(f, 3)!;
    const pane2Before = paneIdOf(f, 2);
    const pane3Before = paneIdOf(f, 3);
    expect(pane2Before).toBeTruthy();
    expect(pane3Before).toBeTruthy();

    const [s2, s3] = await life(f, [
      post("/api/slots/2/succeed", { harness: "agy" }),
      post("/api/slots/3/succeed", { harness: "agy" }),
      "save",
    ], env);

    // Beide Nachfolgen werden abgewiesen, nennen den Halter und lassen den Vorgänger unberührt laufen
    expect(s2?.status).toBe(409);
    expect(String(s2?.body.error)).toContain(`agy takes one seat per folder, and slot 1 (Halter) holds ${shared}`);
    expect(String(s2?.body.error)).toContain("open this seat in a folder of its own (a subfolder will do), or end that seat first");
    expect(s3?.status).toBe(409);
    expect(String(s3?.body.error)).toContain(`agy takes one seat per folder, and slot 1 (Halter) holds ${alias}`);

    const after2 = slotRow(f, 2);
    const after3 = slotRow(f, 3);
    expect(after2?.openedAt).toBe(before2.openedAt);
    expect(after2?.selfToken).toBe(before2.selfToken);
    expect(after2?.cwd).toBe(shared);
    expect(paneIdOf(f, 2)).toBe(pane2Before);
    expect(after3?.openedAt).toBe(before3.openedAt);
    expect(after3?.selfToken).toBe(before3.selfToken);
    expect(paneIdOf(f, 3)).toBe(pane3Before);

    // Derselbe agy-Sitz (Slot 1) darf sich selbst weiter übergeben, solange kein anderer agy-Sitz den Ordner hält
    const before1 = slotRow(f, 1)!;
    const [eigen] = await life(f, [post("/api/slots/1/succeed", { harness: "agy" }), "save"], env);
    expect(String(eigen?.body.error ?? "")).not.toContain("agy takes one seat per folder");
    expect(slotRow(f, 1)?.cwd).toBe(shared);
    expect(slotRow(f, 1)?.openedAt).not.toBe(before1.openedAt);
  }, LIFE_DEADLINE_MS * 3);

  test.skipIf(process.platform === "darwin")("Lane-Harness-Wechsel auf agy weist vor Abbau ab, wenn ein anderer agy-Sitz den Worktree hält", async () => {
    const f = fixture();
    const env = { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent") };
    const [lane] = await life(f, [
      post("/api/slots/5/open-worktree", { repo: f.repo, branch: "agy-switch" }),
      "save",
    ], env);
    expect(lane?.status).toBe(200);
    const wt = String(lane?.body.cwd);
    const [holder] = await life(f, [
      post("/api/slots/1/open", { cwd: wt, harness: "agy", label: "HalterWT" }),
      "save",
    ], env);
    expect(holder?.status).toBe(200);

    const before5 = slotRow(f, 5)!;
    const pane5Before = paneIdOf(f, 5);
    expect(pane5Before).toBeTruthy();

    const [sw] = await life(f, [
      post("/api/slots/5/lane-harness", { harness: "agy" }),
      "save",
    ], env);
    expect(sw?.status).toBe(409);
    expect(String(sw?.body.error)).toContain(`agy takes one seat per folder, and slot 1 (HalterWT) holds ${wt}`);
    expect(String(sw?.body.error)).toContain("open this seat in a folder of its own (a subfolder will do), or end that seat first");

    const after5 = slotRow(f, 5);
    expect(after5?.openedAt).toBe(before5.openedAt);
    expect(after5?.selfToken).toBe(before5.selfToken);
    expect(paneIdOf(f, 5)).toBe(pane5Before);
  }, LIFE_DEADLINE_MS * 3);

  test("Neustart und Heal: hält ein anderer agy-Sitz denselben Ordner, beendet restart die Pane nicht und heal startet keine doppelte Pane", async () => {
    const f = fixture();
    const shared = join(dirname(f.repo), "dup");
    const other = join(dirname(f.repo), "other");
    mkdirSync(shared, { recursive: true });
    mkdirSync(other, { recursive: true });
    const env = { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent") };

    const [a1, a2] = await life(f, [
      post("/api/slots/1/open", { cwd: shared, harness: "agy", label: "Halter" }),
      post("/api/slots/2/open", { cwd: other, harness: "agy", label: "Zweiter" }),
      "save",
    ], env);
    expect([a1?.status, a2?.status]).toEqual([200, 200]);
    const pane2Before = paneIdOf(f, 2);
    expect(pane2Before).toBeTruthy();

    // Zustand mit zwei agy-Sitzen im selben Ordner (etwa nach Rennen oder geladenem Stand)
    const statePath = join(f.state, "fleet.json");
    const state = JSON.parse(readFileSync(statePath, "utf8")) as { slots: Record<string, Record<string, unknown>> };
    state.slots["2"]!.cwd = shared;
    writeFileSync(statePath, JSON.stringify(state));

    // Restart weist ab, bevor kill-pane läuft: die bestehende Pane von Slot 2 bleibt unverändert stehen
    const [re] = await life(f, [post("/api/slots/2/restart", {})], env);
    expect(re?.status).toBe(409);
    expect(String(re?.body.error)).toContain(`agy takes one seat per folder, and slot 1 (Halter) holds ${shared}`);
    expect(paneIdOf(f, 2)).toBe(pane2Before);

    // Heal startet für Slot 2 keine doppelte Pane, nachdem seine Pane weg ist
    expect(tmux(f, "kill-session", "-t", "s2").exitCode).toBe(0);
    expect(paneIdOf(f, 2)).toBeNull();
    const srv = await serve(f, env);
    try {
      await Bun.sleep(2600);
      expect(paneIdOf(f, 2)).toBeNull();
      expect(paneIdOf(f, 1)).toBeTruthy();
    } finally {
      await srv.stop();
    }
  }, LIFE_DEADLINE_MS * 4);
});
