// DER LESER DER CI-MARKEN (ci/ci-busy.sh) und der Handlauf-Block, der ihn fährt (e2e-isolated.sh,
// zwischen den Markern ci-busy). Drei Aussagen aus dem Auftrag werden hier am echten Code geprüft:
// eine lebende Marke hält, eine veraltete oder tote hält nicht; ein Handlauf wird abgewiesen, ein
// Runner-Lauf (FLEET_CI_RUNNER=1) nicht; der Sitz-Lock erlaubt einen Lauf je Sitz, nicht fünfzehn.
// Die Zeiten stehen auf Testkürze gedreht (CI_BUSY_*-Umgebung), die Gesetze selbst bleiben die.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const BUSY = join(import.meta.dir, "ci-busy.sh");

// eine Marke mit Alter in Sekunden; pid null schreibt eine tote pid (ein für alles andere lebender Prozess ist schwer zu garantieren)
const fixture = (): string => { const d = mkdtempSync(join(tmpdir(), "ci-busy-")); dirs.push(d); return d; };
const marker = (dir: string, name: "check" | "audit", pid: number, ageS: number, count?: number): void => {
  writeFileSync(join(dir, name), count === undefined ? `${pid} ${Math.floor(Date.now() / 1000) - ageS}\n` : `${pid} ${Math.floor(Date.now() / 1000) - ageS} ${count}\n`);
};
const SH = (body: string, env: Record<string, string> = {}): { out: string; err: string; code: number } => {
  const base = { ...process.env } as Record<string, string>;
  // DER SCHEIN WIRD NIE GEERBT: läuft dieser Test in einem Check- oder Daemon-Lauf, trägt die Umgebung
  // FLEET_CI_RUNNER=1 — geerbt hieße der Handlauf-Fall hier Runner, und der Test prüfte das Gegenteil
  // dessen, was er sagt (13 pass, 2 fail gemessen). Gesetzt wird er je Fall (drive), sonst gelöscht.
  delete base.FLEET_CI_RUNNER;
  const r = Bun.spawnSync(["sh", "-c", body], { env: { ...base, ...env } });
  return { out: r.stdout.toString(), err: r.stderr.toString(), code: r.exitCode ?? -1 };
};
const reason = (dir: string, only?: "check" | "audit", env?: Record<string, string>): { out: string; code: number } => {
  const r = SH(`. '${BUSY}'; ci_busy_reason '${dir}' ${only ?? ""}`, env);
  return { out: r.out.trim(), code: r.code };
};

describe("ci-busy: eine lebende Marke hält, eine veraltete oder tote hält nicht", () => {
  test("frischer Check-Marker mit lebender pid hält und nennt sich", () => {
    const dir = fixture();
    const sleeper = Bun.spawnSync(["sh", "-c", "sleep 5 >/dev/null 2>&1 & echo $!"]).stdout.toString().trim();
    marker(dir, "check", Number(sleeper), 1);
    const r = reason(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("check pid");
  });
  test("frischer Audit-Marker hält", () => {
    const dir = fixture();
    marker(dir, "audit", 424242, 1, 2);
    const r = reason(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("audit pid");
  });
  test("veraltete Marke hält nicht — beide Fristen", () => {
    const dir = fixture();
    marker(dir, "check", 424242, 721);  // stale 720
    marker(dir, "audit", 424242, 181);  // stale 180
    expect(reason(dir).code).toBe(1);
  });
  test("tote pid hält nur innerhalb der Gnadenfrist, nicht über sie", () => {
    const dir = fixture();
    marker(dir, "audit", 424242, 2, 1);
    expect(reason(dir, undefined, { CI_BUSY_AUDIT_GRACE_S: "10", CI_BUSY_AUDIT_STALE_S: "100" }).code).toBe(0);
    expect(reason(dir, undefined, { CI_BUSY_AUDIT_GRACE_S: "1", CI_BUSY_AUDIT_STALE_S: "100" }).code).toBe(1);
  });
  test("kein Marker, kein Ordner, Müll oder pid 1 hält nicht", () => {
    const dir = fixture();
    expect(reason(dir).code).toBe(1);
    expect(reason(join(dir, "fehlt")).code).toBe(1);
    writeFileSync(join(dir, "check"), "keine zahl hier\n");
    expect(reason(dir).code).toBe(1);
    writeFileSync(join(dir, "check"), "1 9999999999\n");
    expect(reason(dir).code).toBe(1);
  });
  test("nur audit lesen heißt: ein gehaltener Check zählt nicht", () => {
    const dir = fixture();
    const sleeper = Bun.spawnSync(["sh", "-c", "sleep 5 >/dev/null 2>&1 & echo $!"]).stdout.toString().trim();
    marker(dir, "check", Number(sleeper), 0);
    expect(reason(dir, "audit").code).toBe(1);
    expect(reason(dir, "check").code).toBe(0);
  });
});

describe("ci-busy: der wartende Merge-Check sagt EINmal, dass er wartet", () => {
  test("gehaltene Audit-Marke: eine Zeile, dann still, und frei lässt sofort durch", () => {
    const dir = fixture();
    marker(dir, "audit", 424242, 0, 1);
    // die Marke wird nach ~1,5 s von ihrem Schreiber entfernt (wie ein Audit, das endet)
    const script = `. '${BUSY}'; CI_BUSY_AUDIT_POLL_S=1 ci_busy_wait_audit '${dir}' & pid=$!
sleep 1.5; rm -f '${dir}/audit'; wait $pid; echo freigegeben`;
    const r = SH(script, { CI_BUSY_AUDIT_GRACE_S: "5", CI_BUSY_AUDIT_STALE_S: "10" });
    expect(r.out).toContain("wartet auf das laufende Audit (audit pid 424242");
    expect(r.out).toContain("freigegeben");
    expect(r.out.split("wartet auf das laufende Audit").length - 1).toBe(1); // EINmal, nicht je Poll
  });
  test("freie Audit-Marke: keine Zeile, kein Warten", () => {
    const dir = fixture();
    const r = SH(`. '${BUSY}'; ci_busy_wait_audit '${dir}'; echo freigegeben`);
    expect(r.out).toBe("freigegeben\n");
  });
});

describe("ci-busy: ein Handlauf wird abgewiesen, ein Runner-Lauf nicht", () => {
  // der echte Block aus e2e-isolated.sh, mit dem SRC des Baums gefahren
  const block = ((): string => {
    const sh = readFileSync(join(import.meta.dir, "..", "e2e-isolated.sh"), "utf8");
    const m = /^# >>> ci-busy[^\n]*\n([\s\S]*?)^# <<< ci-busy$/m.exec(sh);
    if (!m) throw new Error("e2e-isolated.sh hat keinen Block zwischen # >>> ci-busy und # <<< ci-busy");
    return m[1]!;
  })();
  const drive = (dir: string, env: Record<string, string>): { out: string; err: string; code: number } => {
    const tmp = join(dir, "tmp"); rmSync(tmp, { force: true, recursive: true }); mkdirSync(tmp, { recursive: true });
    return SH(`SRC='${join(import.meta.dir, "..")}'; TMPDIR='${tmp}'\n${block}\necho gestartet`, env);
  };
  const lockName = `fleet-e2e-adhoc-${process.getuid!()}.lock`;
  test("CI läuft: der Handlauf startet nicht und sagt es in einer Zeile", () => {
    const dir = fixture();
    const sleeper = Bun.spawnSync(["sh", "-c", "sleep 5 >/dev/null 2>&1 & echo $!"]).stdout.toString().trim();
    marker(dir, "check", Number(sleeper), 0);
    const r = drive(dir, { FLEET_CI_BUSY_DIR: dir });
    expect(r.code).toBe(3);
    expect(r.err).toContain("e2e-isolated: NOT started — CI is busy (check pid");
    expect(r.out).not.toContain("gestartet");
  });
  test("CI läuft: der Runner-Lauf (FLEET_CI_RUNNER=1) geht ungehindert durch und nimmt keinen Sitz-Lock", () => {
    const dir = fixture();
    const sleeper = Bun.spawnSync(["sh", "-c", "sleep 5 >/dev/null 2>&1 & echo $!"]).stdout.toString().trim();
    marker(dir, "check", Number(sleeper), 0);
    const r = drive(dir, { FLEET_CI_BUSY_DIR: dir, FLEET_CI_RUNNER: "1" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("gestartet");
    expect(r.err).toBe("");
    expect(existsSync(join(dir, "tmp", lockName))).toBe(false); // tmp wird im Test je Lauf frisch gemacht
  });
  test("CI frei: der Handlauf startet und hält den Sitz-Lock bis zum Ende", () => {
    const dir = fixture();
    const r = drive(dir, { FLEET_CI_BUSY_DIR: dir });
    expect(r.code).toBe(0);
    expect(r.out).toContain("gestartet");
    expect(existsSync(join(dir, "tmp", lockName))).toBe(true); // der Lock stand während des Laufs; das Ende der Extraction gibt ihn nicht frei
  });
});

describe("ci-busy: der Sitz-Lock erlaubt einen Lauf je Sitz, nicht zwei gleichzeitig", () => {
  test("nehmen, freigeben", () => {
    const dir = fixture();
    const r = SH(`. '${BUSY}'; ci_seat_lock_take '${dir}/lock'; echo gehalten; ci_seat_lock_release; echo frei`);
    expect(r.out).toBe("gehalten\nfrei\n");
    expect(existsSync(join(dir, "lock"))).toBe(false);
  });
  test("ein lebender Halter wird gewartet und beim Freigeben übergeben", () => {
    const dir = fixture();
    // der Halter gibt nach 2 s frei; der Nachfolger wartet, dann nimmt — und hält ihn am Skriptende selbst
    const r = SH(`. '${BUSY}'; ci_seat_lock_take '${dir}/lock'; { sleep 2; ci_seat_lock_release; } & CI_SEAT_LOCK_WAIT_S=30 ci_seat_lock_take '${dir}/lock'; echo nachfolger`);
    expect(r.out).toContain("nachfolger");
    expect(readFileSync(join(dir, "lock", "pid"), "utf8").trim().length).toBeGreaterThan(0); // gehalten
  });
  test("ein toter Halter wird gestohlen, sofort", () => {
    const dir = fixture();
    mkdirSync(join(dir, "lock"), { recursive: true });
    writeFileSync(join(dir, "lock", "pid"), "424242\n"); // eine pid, die niemand hier trägt
    const r = SH(`. '${BUSY}'; ci_seat_lock_take '${dir}/lock'; echo gestohlen`);
    expect(r.out).toContain("gestohlen");
  });
  test("ein lebender Halter über die Warte-Grenze: abgewiesen, eine Zeile, Exit 3", () => {
    const dir = fixture();
    mkdirSync(join(dir, "lock"), { recursive: true });
    const holder = Bun.spawnSync(["sh", "-c", "sleep 5 >/dev/null 2>&1 & echo $!"]).stdout.toString().trim();
    writeFileSync(join(dir, "lock", "pid"), `${holder}\n`);
    const r = SH(`. '${BUSY}'; CI_SEAT_LOCK_WAIT_S=1 ci_seat_lock_take '${dir}/lock'; echo nie`, { CI_BUSY_AUDIT_POLL_S: "1" });
    expect(r.code).toBe(3);
    expect(r.err).toContain("ci-seat-lock: NOT started");
    expect(r.out).not.toContain("nie");
  });
});
