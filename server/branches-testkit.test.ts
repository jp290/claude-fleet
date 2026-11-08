import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { raeumeToteLaeufe } from "./branches-testkit";

test("ein neues Kit räumt die Socket-Ordner toter Läufe und lässt lebende und fremde stehen", () => {
  const root = mkdtempSync(join(tmpdir(), "fbr-root-"));
  try {
    const tot = Bun.spawnSync(["true"]).pid;
    const toterOrdner = join(root, `fbr-${tot}-abc`);
    const lebenderOrdner = join(root, `fbr-${process.pid}-def`);
    const alterOrdner = join(root, "fbr-QspdFg");
    for (const d of [toterOrdner, lebenderOrdner, alterOrdner]) mkdirSync(d);
    expect(raeumeToteLaeufe(root)).toEqual([toterOrdner]);
    expect(existsSync(toterOrdner)).toBe(false);
    expect(existsSync(lebenderOrdner)).toBe(true);
    expect(existsSync(alterOrdner)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Mangel 183a: `cleanup` schickte nur dem ersten Server sein SIGTERM und wartete nicht. Endet der Testlauf gleich danach (afterAll am
// Schluss), lebten die übrigen bis zur Elternwache weiter, und ein Server, der beim Beenden seinen Zustand sichert, schrieb ihn in den
// eben gelöschten Ordner zurück (gesehen 07.11.: fleet-branches-*/f2/state mit fleet.json). Gefahren wie ein echter Lauf: ein Kind
// startet das Kit und zwei Server, räumt und endet sofort.
test("ein Lauf, der nach cleanup sofort endet, lässt keinen Server lauschen und keinen Zustand im Temp-Ordner zurück", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kit-ende-"));
  try {
    const kind = join(dir, "kind.ts");
    writeFileSync(kind, [
      `import { branchTestkit } from ${JSON.stringify(join(import.meta.dir, "branches-testkit.ts"))};`,
      "const kit = branchTestkit();",
      "const a = await kit.serve(kit.fixture()), b = await kit.serve(kit.fixture());",
      "for (const s of [a, b]) await s.call('/api/slots/1/open', { body: { cwd: kit.TMP } });",
      "console.log(JSON.stringify({ tmp: kit.TMP, sockets: kit.SOCKETS, urls: [a.url, b.url] }));",
      "kit.cleanup();",
      "process.exit(0);", ""].join("\n"));
    const r = Bun.spawnSync([process.execPath, kind], { stdin: "ignore", timeout: 50_000 });
    const lauf = JSON.parse(r.stdout.toString().trim().split("\n").at(-1) ?? "{}") as { tmp?: string; sockets?: string; urls?: string[] };
    expect(lauf.tmp).toBeString();
    // gleich nach dem Ende des Laufs, vor dem ersten Takt der Elternwache (1 s): cleanup selbst hat sie beendet, nicht die Wache
    const ports = await Promise.all((lauf.urls ?? []).map((url) => fetch(`${url}/api/branches`).then(() => "antwortet", () => "weg")));
    expect(ports).toEqual(["weg", "weg"]);
    await Bun.sleep(2500); // und nichts schreibt danach in den gelöschten Ordner zurück
    expect(existsSync(lauf.tmp!)).toBe(false);
    // …auch kein neuer tmux-Server (Mangel 172): ein Fleet, das sein tmux überlebt, baut die Pane neu, auf einem Socket in diesem Ordner
    expect(existsSync(lauf.sockets!)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60_000);
