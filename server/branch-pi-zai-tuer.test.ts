// Owner 2026-10-29: ein Claude-Sitz darf über POST /api/self/branches/open einen GEZÄUNTEN pi-zai-Sitz öffnen (bwrap, nur sein Worktree
// beschreibbar). Gemessen an der Zeile, mit der tmux die Pane wirklich startete: das Ersatz-bwrap schreibt seine Argumente in eine
// Datei (ein Aufruf je Block: erst der Selbsttest des Zauns am /usr/bin/true, dann pi). Ein anderer Harness bleibt abgelehnt.
// Jedes `life` ist ein Leben des Servers in eigenem Prozess (branches.drive.ts).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchTestkit, get, persisted, post } from "./branches-testkit";
import { schreibEigenenPack } from "./eigene-packs";
import { paneZeile, TMUX_ZEILE_MAX } from "./tmux";
import { tmuxTestSocket } from "./tmux-testsocket";

// DER PFAD DES AUDITS (Mängel 449, Audit 1ea331ea9): dessen Unit-Suite läuft unter `…/work/run-<id>/tmp/fleet-e2e-unit-suite-<pid>`, und eine
// gezäunte Zeile nennt jeden Pfad ihres Zauns zweimal. Dort schickte das pi-zai-Kind der Datengrenze tmux 16 577 Byte in einer Nachricht und
// bekam 503 „tmux new-session unavailable (exited 1)“; unter /tmp, allein oder zu viert, blieb es weit darunter. Darum liegt der Temp-Ordner
// dieser Datei immer tiefer als der des Audits: die gezäunten Zeilen gehen hier über eine tmux-Nachricht hinaus, wo immer der Test läuft.
const TIEF = mkdtempSync(join(tmpdir(), "fleet-pi-zai-tief-"));
const TIEFER = join(TIEF, "x".repeat(Math.max(1, 140 - TIEF.length)));
mkdirSync(TIEFER);
const tmpdirVorher = process.env.TMPDIR;
process.env.TMPDIR = TIEFER;
const { TMP, BIN, fixture, life, cleanup } = branchTestkit();
if (tmpdirVorher === undefined) delete process.env.TMPDIR;
else process.env.TMPDIR = tmpdirVorher;
const ARGV = join(TMP, "argv");
mkdirSync(ARGV);
// das Ersatz-bwrap: je Aufruf eine Zeile `---` und jedes Argument mit NUL dahinter; es führt nichts aus und endet mit 0
writeFileSync(join(BIN, "bwrap"), `#!/bin/sh\nf="${ARGV}/slot-$FLEET_SELF_SLOT"\nprintf '%s\\n' '---' >> "$f"\n`
  + `for a in "$@"; do printf '%s\\0' "$a" >> "$f"; done\nexit 0\n`, { mode: 0o755 });
// das Ersatz-claude (nur für das Claude-Kind der Datengrenze-Probe): jedes Argument mit NUL dahinter in eine eigene Datei je Slot
writeFileSync(join(BIN, "claude"), `#!/bin/sh\nf="${ARGV}/claude-slot-$FLEET_SELF_SLOT"\nfor a in "$@"; do printf '%s\\0' "$a" >> "$f"; done\nexec sleep 600\n`, { mode: 0o755 });
afterAll(() => { cleanup(); rmSync(TIEF, { recursive: true, force: true }); });

// der Zaun ist ohne Verbotswurzeln nicht zu bauen (server.ts#PI_ZAI_DENY_ROOTS); alles Private liegt im Temp-Ordner dieses Laufs
const ZAUN = { FLEET_PI_ZAI_BWRAP: join(BIN, "bwrap"), FLEET_PI_ZAI_DENY_ROOTS: join(TMP, "deny-test"),
  FLEET_PI_ZAI_AGENT_DIR: join(TMP, "pi-zai-agent"), FLEET_PI_ZAI_KEY_FILE: join(TMP, "pi-zai.key"),
  // pi-deepseek sitzt im selben Zaun (dieselben bwrap- und Verbots-Schalter), mit eigenem Agent-Verzeichnis und Schlüssel
  FLEET_PI_DEEPSEEK_AGENT_DIR: join(TMP, "pi-deepseek-agent"), FLEET_PI_DEEPSEEK_KEY_FILE: join(TMP, "pi-deepseek.key") };
// die Wache der Zeile verlangt eine nicht leere Schlüsseldatei; hier ein Platzhalter, nie ein echter Schlüssel
writeFileSync(ZAUN.FLEET_PI_ZAI_KEY_FILE, "platzhalter\n");
writeFileSync(ZAUN.FLEET_PI_DEEPSEEK_KEY_FILE, "platzhalter\n");
const tokenOf = (f: ReturnType<typeof fixture>, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }> | undefined)?.[String(slot)]?.selfToken;
  if (!t) throw new Error(`kein Self-Token für Slot ${slot}`);
  return t;
};
const als = (self: string, step: ReturnType<typeof post>) => ({ ...step, token: null, self });
// die Aufrufe des Ersatz-bwrap in dieser Pane: je Aufruf seine Argumente
const aufrufe = async (slot: number): Promise<string[][]> => {
  const file = join(ARGV, `slot-${slot}`);
  for (let i = 0; i < 200 && !(existsSync(file) && readFileSync(file, "utf8").split("---\n").length > 2); i++) await Bun.sleep(50);
  return readFileSync(file, "utf8").split("---\n").slice(1).map((c) => c.split("\0").slice(0, -1));
};

// NUR AUF LINUX, wo die Fälle gelten: bwrap ist der Zaun des Workhorse (server.ts#PI_ZAI_BWRAP ist auf jeder anderen Plattform null,
// macOS zäunt pi-zai mit sandbox-exec), und pi-deepseek ist außerhalb von Linux nach Regel abgelehnt (model-register.ts#harnessOffReason,
// geprüft in harnesses-off.test.ts). Auf dem Mac waren diese drei deshalb immer rot, ohne einen Mangel zu zeigen (Mängel 255, 7.11.).
const nurLinux = test.skipIf(process.platform !== "linux");
describe("ein Claude-Sitz öffnet über die Self-Tür einen pi-zai-Sitz", () => {
  nurLinux("die Startzeile trägt den Zaun: Selbsttest, nur der Worktree beschreibbar, pi darin", async () => {
    const f = fixture();
    const [b, o] = await life(f, [post("/api/branches", { repo: f.repo, name: "Fremder Sitz" }),
      post("/api/slots/12/open", { cwd: f.repo, label: "Claude-Öffnerin" }), "save"], ZAUN);
    expect([b?.status, o?.status]).toEqual([201, 200]);
    const [c] = await life(f, [als(tokenOf(f, 12), post("/api/self/branches/open", { branch: String(b?.body.branch), harness: "pi-zai" })), "save"], ZAUN);
    expect(c?.status).toBe(200);
    const slot = Number(c?.body.slot);
    expect((persisted(f).slots as Record<string, { harness?: string }>)[String(slot)]?.harness).toBe("pi-zai");
    const [selbsttest, pi] = await aufrufe(slot);
    expect(selbsttest?.at(-1)).toBe("/usr/bin/true");
    expect(pi).toContain("--unshare-all");
    expect(pi?.slice(pi.indexOf("pi"), pi.indexOf("pi") + 3)).toEqual(["pi", "--provider", "zai"]);
    // den Worktree des Branches bindet der Zaun beschreibbar: `--bind <pfad> <pfad>`; das Repo daneben nicht
    const worktree = realpathSync(String(c?.body.path ?? c?.body.cwd));
    const binds = (pi ?? []).flatMap((a, i, all) => (a === "--bind" ? [all[i + 1]] : []));
    expect(binds).toContain(worktree);
    expect(binds).not.toContain(realpathSync(f.repo));
  }, 90_000);

  // Owner 2026-10-29 („[Zitat entfernt]“): derselbe Weg für den gezäunten DeepSeek-Sitz
  nurLinux("pi-deepseek: die Startzeile trägt denselben Zaun, und pi spricht mit deepseek", async () => {
    // die Aufruf-Dateien gehören dem Slot, und der erste freie Slot ist in jedem Test derselbe: die des pi-zai-Tests weg
    for (const name of readdirSync(ARGV)) rmSync(join(ARGV, name));
    const f = fixture();
    const [b, o] = await life(f, [post("/api/branches", { repo: f.repo, name: "DeepSeek-Sitz" }),
      post("/api/slots/12/open", { cwd: f.repo, label: "Claude-Öffnerin" }), "save"], ZAUN);
    expect([b?.status, o?.status]).toEqual([201, 200]);
    const [c] = await life(f, [als(tokenOf(f, 12), post("/api/self/branches/open",
      { branch: String(b?.body.branch), harness: "pi-deepseek", model: "deepseek-v4-pro" })), "save"], ZAUN);
    expect(c?.status).toBe(200);
    const slot = Number(c?.body.slot);
    expect((persisted(f).slots as Record<string, { harness?: string }>)[String(slot)]?.harness).toBe("pi-deepseek");
    const [selbsttest, pi] = await aufrufe(slot);
    expect(selbsttest?.at(-1)).toBe("/usr/bin/true");
    expect(pi).toContain("--unshare-all");
    expect(pi?.slice(pi.indexOf("pi"), pi.indexOf("pi") + 3)).toEqual(["pi", "--provider", "deepseek"]);
    const worktree = realpathSync(String(c?.body.path ?? c?.body.cwd));
    const binds = (pi ?? []).flatMap((a, i, all) => (a === "--bind" ? [all[i + 1]] : []));
    expect(binds).toContain(worktree);
    expect(binds).not.toContain(realpathSync(f.repo));
  }, 90_000);

  test("ein anderer Harness bleibt abgelehnt, mit dem heutigen Satz", async () => {
    const f = fixture();
    const [b, o] = await life(f, [post("/api/branches", { repo: f.repo, name: "Kein anderer" }),
      post("/api/slots/12/open", { cwd: f.repo, label: "Claude-Öffnerin" }), "save"], ZAUN);
    expect([b?.status, o?.status]).toEqual([201, 200]);
    const antworten = await life(f, [...["pi-zai-unfenced", "pi", "pi-unfenced", "codex"].map((harness) =>
      als(tokenOf(f, 12), post("/api/self/branches/open", { branch: String(b?.body.branch), harness }))), "save"], ZAUN);
    // on the Mac the three unfenced pi harnesses meet the stricter refusal first (server/kind-weite.ts#kindNieWeiter, since 20.11.):
    // there only the person's own door starts one; codex, and all four off the Mac, are not the opener's
    for (const [i, harness] of ["pi-zai-unfenced", "pi", "pi-unfenced", "codex"].entries()) {
      expect(antworten[i]?.status).toBe(409);
      expect(String(antworten[i]?.body.error)).toContain(process.platform === "darwin" && harness !== "codex"
        ? `harness ${harness} runs another provider's model without Fleet's fence; on this Mac only the person's own door starts it`
        : `harness ${harness} is not yours (claude)`);
    }
  }, 90_000);

  // Datengrenze (server/datengrenze.ts): der ganze Weg „Claude-Öffnerin trägt einen persönlichen Pack -> Branch-Tür -> gezäunter Sitz“.
  // Der Pack steht in ihren eigenen Packs (Slot.selbst) UND in ihrer Bibliotheks-Wahl; das Fixture-Pack ist erfunden.
  nurLinux("Datengrenze: das pi-deepseek- und das pi-zai-Kind einer Claude-Öffnerin mit persönlichem Pack bekommen dessen Text nicht, und das Claude-Kind auch nicht: ein persönlicher Pack wird nie vererbt", async () => {
    for (const name of readdirSync(ARGV)) rmSync(join(ARGV, name));
    const PACK = "datengrenze-weg-probe", GEHEIM = "endet auf 4711";
    const f = fixture();
    schreibEigenenPack(f.state, { id: PACK, useWhen: "Wenn die Probe läuft.", text: `# Probe\n\nDas Konto des Owners ${GEHEIM}.`, personal: true }, "test");
    const [bDs, bZai, bClaude, o] = await life(f, [post("/api/branches", { repo: f.repo, name: "Weg deepseek" }),
      post("/api/branches", { repo: f.repo, name: "Weg zai" }), post("/api/branches", { repo: f.repo, name: "Weg claude" }),
      post("/api/slots/12/open", { cwd: f.repo, label: "Claude-Öffnerin", bibliothek: [PACK, "fleet-doors", "sharpen3"] }), "save"], ZAUN);
    expect([bDs?.status, bZai?.status, bClaude?.status, o?.status, o?.body.error]).toEqual([201, 201, 201, 200, undefined]);
    // ihre eigenen Packs, wie sie die Tür schreibt: der persönliche Pack steht in Slot.selbst
    const st = persisted(f);
    (st.slots as Record<string, Record<string, unknown>>)["12"]!.selbst = { jetzt: { packs: [PACK], zweck: null }, naechster: null, neu: [] };
    writeFileSync(join(f.state, "fleet.json"), JSON.stringify(st));
    const tok = tokenOf(f, 12);
    const [kDs, kZai, kClaude] = await life(f, [
      als(tok, post("/api/self/branches/open", { branch: String(bDs?.body.branch), harness: "pi-deepseek", model: "deepseek-v4-pro" })),
      als(tok, post("/api/self/branches/open", { branch: String(bZai?.body.branch), harness: "pi-zai" })),
      als(tok, post("/api/self/branches/open", { branch: String(bClaude?.body.branch) })), "save"], ZAUN);
    expect([kDs?.status, kZai?.status, kClaude?.status, kDs?.body.error, kZai?.body.error, kClaude?.body.error]).toEqual([200, 200, 200, undefined, undefined, undefined]);
    // die Startdatei, die pi hinter --append-system-prompt liest, und alles, was Fleet sonst in das Agent-Verzeichnis des Sitzes legte
    const alleDateien = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? alleDateien(join(dir, e.name)) : [join(dir, e.name)]));
    for (const [kind, agentDir] of [[kDs, ZAUN.FLEET_PI_DEEPSEEK_AGENT_DIR], [kZai, ZAUN.FLEET_PI_ZAI_AGENT_DIR]] as const) {
      const [, pi] = await aufrufe(Number(kind?.body.slot));
      const flag = (pi ?? []).indexOf("--append-system-prompt");
      expect(flag).toBeGreaterThan(-1);
      const startDatei = pi![flag + 1]!;
      expect(startDatei.startsWith(agentDir)).toBe(true);
      const start = readFileSync(startDatei, "utf8");
      // der Rest der Wahl kommt an (die Grenze nimmt nur den persönlichen Pack): neu gewählt als Skill im skills/ des Agent-Verzeichnisses (Strang 1b) ...
      for (const id of ["fleet-doors", "sharpen3"]) expect(existsSync(join(agentDir, "skills", id, "SKILL.md"))).toBe(true);
      // ... der Text des persönlichen Packs nirgends: nicht in der Zeile, nicht in der Startdatei, in keinem Skill, in keiner Datei des
      // Agent-Verzeichnisses (die gezäunte Zeile gibt kein --skill; ihre Skills liegen nur in skills/ des Agent-Verzeichnisses)
      expect(pi!.join("\0")).not.toContain(GEHEIM);
      expect(start).not.toContain(GEHEIM);
      expect(start).not.toContain(`--- ${PACK} `);
      expect(existsSync(join(agentDir, "skills", PACK))).toBe(false);
      for (const datei of alleDateien(agentDir)) expect(readFileSync(datei, "utf8")).not.toContain(GEHEIM);
    }
    // die Fassung des deepseek-Kindes nennt ihn gar nicht: er wird nicht vererbt, also lässt die Grenze auch nichts weg
    const [fassung] = await life(f, [get(`/api/slots/${Number(kDs?.body.slot)}/fassung?anlass=laufend`)], ZAUN);
    const wissen = ((fassung?.body.teile as { id: string; abschnitte: { id: string; text: string | null }[] }[] | undefined) ?? [])
      .filter((teil) => teil.id === "liest").flatMap((teil) => teil.abschnitte).filter((x) => x.id === "wissen").map((x) => x.text ?? "").join("\n");
    expect(wissen).not.toContain(`pack ${PACK}`);
    expect(wissen).not.toContain(GEHEIM);
    // auch das Claude-Kind derselben Öffnerin bekommt ihn nicht (Owner 5.11.: „[Zitat entfernt]“) ...
    const claudeFile = join(ARGV, `claude-slot-${Number(kClaude?.body.slot)}`);
    for (let i = 0; i < 200 && !existsSync(claudeFile); i++) await Bun.sleep(50);
    const args = readFileSync(claudeFile, "utf8").split("\0");
    const claudeStart = ["--append-system-prompt", "--append-system-prompt-file"].flatMap((flag) => {
      const wert = args[args.indexOf(flag) + 1];
      return args.includes(flag) && wert ? [wert.startsWith("/") && existsSync(wert) ? readFileSync(wert, "utf8") : wert] : [];
    }).join("\n\n");
    expect(args.join("\0")).not.toContain(GEHEIM);
    expect(claudeStart).not.toContain(GEHEIM);
    expect(claudeStart).not.toContain(`--- ${PACK} `);
    // ... auch in keinem Ordner, den Claude Code mit --add-dir liest (Skills, Unteragenten, Ablage) ...
    const zusatzOrdner = args.flatMap((a, i) => a === "--add-dir" && args[i + 1] ? [args[i + 1]!] : []).filter((d) => existsSync(d));
    for (const datei of zusatzOrdner.flatMap(alleDateien)) expect(readFileSync(datei, "utf8")).not.toContain(GEHEIM);
    // ... der Rest ihrer Wahl kommt an, neu gewählt als Skill im Ordner der Belegung, sonst zeigte dieses Nein nichts
    expect(zusatzOrdner.filter((d) => existsSync(join(d, ".claude", "skills", "fleet-doors", "SKILL.md")))).toHaveLength(1);
    expect(zusatzOrdner.some((d) => existsSync(join(d, ".claude", "skills", PACK)))).toBe(false);
  }, 120_000);
});

// DIE ZEILE ÜBER EINER TMUX-NACHRICHT (Mängel 449), auf jeder Plattform am echten tmux: länger als die gezäunte Zeile im Audit, mit dem
// Selbst-Export vorn. Ganz übergeben lehnt tmux sie ab (exit 1, die 503 des Audits). Über paneZeile startet die Pane, die ganze Zeile läuft,
// ihre Datei ist danach weg, und der Selbst-Export steht weiter auf der Zeile, an der server/tmux-wacht.ts einen Sitz Fleets erkennt.
describe("eine Startzeile länger als eine tmux-Nachricht", () => {
  test("tmux lehnt sie ganz ab; über paneZeile startet ihre Pane und läuft bis zum Ende", () => {
    const T = tmuxTestSocket("pzlang");
    try {
      T.hold();
      const ende = join(TMP, "lange-zeile-ende");
      const kopf = "export FLEET_SELF_MARK='probe'; export FLEET_SELF_SLOT='7'; ";
      const rest = `: ${"x".repeat(20_000)}; printf '%s' "$FLEET_SELF_SLOT" > '${ende}'; exec sleep 30`;
      const vorne = ["-d", "-s", "lang"];
      expect(T.run("new-session", ...vorne, kopf + rest).code).toBe(1);
      const z = paneZeile(kopf, rest, vorne, join(TMP, "pane-env"));
      expect(z.datei).not.toBeNull();
      expect(z.zeile.startsWith(kopf)).toBe(true);
      expect(Buffer.byteLength(z.zeile)).toBeLessThan(TMUX_ZEILE_MAX);
      T.start("lang", [z.zeile]);
      for (let i = 0; i < 200 && !existsSync(ende); i++) Bun.sleepSync(25);
      expect(readFileSync(ende, "utf8")).toBe("7");
      expect(existsSync(z.datei!)).toBe(false);
      expect(T.run("display-message", "-p", "-t", "lang", "#{pane_start_command}").out).toContain("export FLEET_SELF_MARK='probe'");
      // eine Zeile, die passt, bleibt ganz und braucht keine Datei
      expect(paneZeile(kopf, "exec sleep 30", vorne, join(TMP, "pane-env"))).toEqual({ zeile: `${kopf}exec sleep 30`, datei: null });
    } finally {
      T.close();
    }
  }, 30_000);
});
