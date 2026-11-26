// DER GETIPPTE BRIEF LÄSST DIE SHELL, WO SIE WAR (Prüfung Runde 2, D3). Fleet tippt jeden Nachfolge-Brief in die
// Pane: den Kopf als Tasten (send-keys -l), den Text als Paste (paste-buffer -p), dann Enter (server.ts#sendText).
// Steht in der Pane noch die Shell und nicht der Agent (ein e2e-Sitz, ein Agent, der noch nicht oben ist), liest sie
// den Brief als Befehle. Ein unverpaartes Apostroph ließ sie bei quote> stehen, ein Schlüsselwort nach ";" bei if>,
// und jede Eingabe danach verschwand darin (die 401-Kaskade der e2e self-token). Statt einer Liste verbotener
// Zeichen tippt dieser Test jede englische und deutsche Brief-Variante in eine echte zsh in tmux, genau so, und
// sieht danach eine Probe laufen: kommt die Shell nicht an ihren Prompt zurück, nennt er die Variante und die letzte
// Zeile der Pane.
//
// Die Shell läuft mit leerer Umgebung (env -i, PATH ins Leere) in einem eigenen Ordner: was der Brief als Befehl
// nennt, findet sie nicht, und was er umleitet, landet im Wegwerf-Ordner. Der tmux-Server hat einen eigenen Socket in einem eigenen
// Ordner (server/tmux-testsocket.ts).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tmuxTestSocket } from "./tmux-testsocket";

const ROOT = join(import.meta.dir, "..");
const PROBE = "echo PROBE-$((40+2))";
const PROBE_OUT = /^PROBE-42\s*$/m;

// DIE VARIANTEN, gebaut von server.ts selbst in einem eigenen Prozess (wie server/fassung.test.ts): jeder Pfad, der einen
// Nachfolge-Brief baut, mit Fakten, die jeden Satz einmal ziehen. Daten (Übergabetexte, Post, Transkript) sind hier
// sauber gewählt: der Test prüft Fleets Sätze, nicht was eine Vorgängerin schreibt.
const SCRIPT = String.raw`
const S = await import(process.env.ROOT + "/server.ts");
const U = await import(process.env.ROOT + "/server/succession.ts");
const B = await import(process.env.ROOT + "/server/brief-platz.ts");
const now = 1_760_000_000_000;
const laneNow = (slot) => slot === 5 ? { cwd: "/fixture/lane", branch: "lane/x" } : null;
const audit = { kind: "audit", repo: "/fixture/repo", mainAfter: "a".repeat(40) };
const obligations = [
  { kind: "watch", id: "w1", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: audit },
  { kind: "watch", id: "w2", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: { kind: "deploy", deployId: "d1" } },
  { kind: "watch", id: "w3", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: { kind: "job", jobId: "j1" } },
  { kind: "watch", id: "w4", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: { kind: "lane", target: 5, targetCwd: "/fixture/lane", targetBranch: "lane/x" } },
  { kind: "watch", id: "w5", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: { kind: "merge", target: 6, targetCwd: "/gone", targetBranch: "lane/y" } },
  { kind: "watch", id: "w6", owedBy: "slot 9@1", reArm: "POST /api/self/watch", target: null },
  { kind: "auto", id: "a1", owedBy: "slot 9@1", reArm: "POST /api/self/autos", target: { text: "check the audit", everySec: null, idleSec: 0, nextAt: now + 600_000, runsLeft: 1 } },
  { kind: "auto", id: "a2", owedBy: "slot 9@1", reArm: "POST /api/self/autos", target: { text: "look at the queue", everySec: 900, idleSec: 0, nextAt: now + 60_000, runsLeft: 3, perpetual: true } },
  { kind: "auto", id: "a3", owedBy: "slot 9@1", reArm: "POST /api/self/autos", target: { text: "paused one", everySec: 900, idleSec: 0, nextAt: now, runsLeft: 3, enabled: false } },
  { kind: "auto", id: "a4", owedBy: "slot 9@1", reArm: "POST /api/self/autos", target: { text: "no time", everySec: null, idleSec: 0, runsLeft: 1 } },
  { kind: "inbox", id: "e1", owedBy: "slot 9@1", reArm: null },
  { kind: "report", id: "r1", owedBy: "slot 9@1", reArm: null },
  { kind: "report", id: "r2", owedBy: "slot 9@1", reArm: null },
];
const mail = [
  { id: "m1", from: "slot 6", at: now - 100_000, text: "the order for round 2", named: true },
  { id: "m2", from: "Owner", at: now - 50_000, text: "please look at the board", late: true },
];
const rich = { obligations, intent: "Next: finish the test\nThen: report to slot 6", pointer: null, carry: false, now, laneNow,
  mail, mailFacts: { since: now - 200_000, standing: true, omitted: 2 } };
const facts = {
  empty: { obligations: [], intent: null, pointer: null, carry: false, now, laneNow },
  rich,
  window: { ...rich, intent: null, pointer: "HANDOFF.md#top", mailFacts: { since: now - 900_000, standing: false, omitted: 0 } },
  unknownStanding: { ...rich, mailFacts: undefined },
  carry: { ...rich, intent: null, carry: true },
  onlyLost: { ...rich, obligations: obligations.filter((o) => o.id === "w5" || o.id === "a3"), mail: [] },
};
const out = {};
for (const [name, f] of Object.entries(facts)) {
  out["generic/" + name] = await S.buildSuccessionBrief(process.env.EMPTY_CWD, f.carry ? "first I would rerun the suite" : null, f);
  out["handover-de/" + name] = U.handoverLines(f, true).join("\n");
}
out["generic/init-cut"] = await S.buildSuccessionBrief(process.env.INIT_CWD, null, facts.rich);
const parts = S.readOrchestratorStartParts(process.env.ROOT);
out["orchestrator/rich"] = S.buildOrchestratorSuccessionBrief(parts, "f1c70000000000000000cafe", facts.rich, "first I would read the queue", true);
out["orchestrator/empty"] = S.buildOrchestratorSuccessionBrief(parts, "f1c70000000000000000cafe", facts.empty, null, true);
out["lane/handoff"] = S.buildLaneSuccessionBrief({ branch: "lane/fixture", base: "main", session: 2,
  rows: [{ id: "t1", text: "GOAL: show the brief\nDONE: route and test", brief: null, card: null, comments: [] }],
  log: "abc1234 feat: show the brief", handoff: { id: "r1", text: "done: route stands; open: nothing" },
  reason: "context 80 %", decision: "fleet-report r1: accepted", footer: "", contextBlock: "", ownerInputs: [], korrekturen: "" });
out["lane/no-handoff"] = S.buildLaneSuccessionBrief({ branch: "lane/fixture", base: "main", session: 3, rows: [], log: "",
  handoff: null, reason: "context 80 %", decision: null, footer: "", contextBlock: "", ownerInputs: [], korrekturen: "" });
const program = { id: "p1", title: "Brief", intent: "show the brief", successCriterion: "route and test", nonGoals: ["nothing else"],
  decisions: [], evidence: [], openQuestions: [], status: "active", createdAt: 1, proposedBy: { kind: "owner" } };
const standingIntent = { at: now - 300_000, openedAt: 1, intent: "Next: land the fix", pointer: null, ahead: null };
const standingPointer = { at: now - 300_000, openedAt: 1, intent: null, pointer: "HANDOFF.md#top", ahead: null };
for (const frame of ["fleet-control", "target-repo"]) {
  out["program/" + frame] = S.buildProgramMainSuccessionBrief(program, "first I would read the state", frame, "", null, [], standingIntent, "");
  out["program/" + frame + "-pointer"] = S.buildProgramMainSuccessionBrief(program, null, frame, "", null, [], standingPointer, "");
}
out["program/game-maker"] = S.buildProgramMainSuccessionBrief({ ...program, profile: { kind: "game-maker" } }, null, "fleet-control", "", null, [], null, "");
const tailRead = { state: "read", reason: null, source: "/fixture/t.jsonl", entries: 2, omitted: 1, chars: 40,
  text: "[person] how far are you\n[answer] the route stands", parts: ["[person] how far are you", "[answer] the route stands"] };
const tailNone = { state: "none", reason: "no transcript on disk", source: null, entries: 0, omitted: 0, chars: 0, text: "", parts: [] };
for (const de of [false, true]) {
  const lang = de ? "de" : "en";
  for (const [sn, st] of [["intent", standingIntent], ["pointer", standingPointer], ["none", null]]) {
    for (const rail of ["generic", "program"]) {
      for (const by of ["owner", "threshold"]) {
        out["appendix-" + lang + "/" + rail + "-" + by + "-" + sn] = B.freshSuccessionAppendix(st, tailRead, now, rail, null, by, undefined, false, de);
      }
      out["appendix-" + lang + "/" + rail + "-home-" + sn] = B.freshSuccessionAppendix(st, tailRead, now, rail, "the summary", "owner", undefined, true, de);
    }
  }
  out["appendix-" + lang + "/summary-tail-none"] = B.freshSuccessionAppendix(null, tailNone, now, "generic", "the summary says the route stands", "owner", undefined, false, de);
  out["appendix-" + lang + "/self-standing"] = B.selfStandingNote(now - 300_000, de);
}
const typed = {};
for (const [name, text] of Object.entries(out)) typed[name] = { header: S.deliveryHeaderFor("succession", 1, text), text };
await Bun.write(process.env.OUT, JSON.stringify(typed));
`;

interface Typed { header: string | null; text: string }
let dir = "";
let variants: Record<string, Typed> = {};
// one tmux server for every variant, held up between them (server/tmux-testsocket.ts: a server whose last session closed refuses the
// next new-session for a moment with "server exited unexpectedly")
const T = tmuxTestSocket("brief-paste", { legacy: /^brief-paste-\d+$/ });
const tmux = T.run;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "brief-paste-"));
  const empty = join(dir, "empty");
  const init = join(dir, "init");
  mkdirSync(empty, { recursive: true });
  mkdirSync(join(init, ".fleet"), { recursive: true });
  writeFileSync(join(init, ".fleet/init.md"), "1. Read the manual of this repository.\n".repeat(80));
  const out = join(dir, "variants.json");
  const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", SCRIPT], { cwd: ROOT, stdout: "pipe", stderr: "pipe",
    env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: join(dir, "home"), SHELL: "/bin/sh", FLEET_HOST: "127.0.0.1",
      FLEET_PORT: "8790", FLEET_SOCK: "fleetbriefpaste", FLEET_STATE_DIR: join(dir, "state"), FLEET_CMD: "claude",
      FLEET_LIST_CUT_FILE: join(import.meta.dir, "listenschnitt-bisher.fixture.json"),
      ROOT, OUT: out, EMPTY_CWD: empty, INIT_CWD: init } });
  const code = await Promise.race([proc.exited, Bun.sleep(60_000).then(() => { proc.kill("SIGKILL"); return -1; })]);
  const stderr = await new Response(proc.stderr).text();
  if (code !== 0) throw new Error(`variant build failed (${code}): ${stderr.slice(-1500)}`);
  variants = JSON.parse(readFileSync(out, "utf8"));
  T.hold();
}, 75_000);

afterAll(() => {
  T.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ONE PASTE, as server.ts#sendText types it, into a fresh zsh; then the probe. Returns null when the probe ran, else the
// pane's last non-empty line (where the shell stands instead: quote>, if>, dquote> ...).
async function typeIntoZsh(name: string, t: Typed): Promise<string | null> {
  const session = `v${Math.random().toString(36).slice(2, 10)}`;
  const home = join(dir, "sh", session);
  mkdirSync(home, { recursive: true });
  try {
    T.start(session, ["-x", "220", "-y", "60", "-c", home,
      "env", "-i", `HOME=${home}`, "PATH=/nonexistent", "TERM=xterm-256color", "PS1=READY%# ", "PS2=%_> ", "/bin/zsh", "-f"]);
  } catch (e) { throw new Error(`${name}: ${(e as Error).message}`); }
  const screen = () => tmux("capture-pane", "-p", "-J", "-S", "-", "-t", session).out;
  const until = async (re: RegExp, ms: number): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (re.test(screen())) return true;
    return false;
  };
  try {
    if (!(await until(/READY[%#] $/m, 5000))) throw new Error(`zsh never showed its prompt for ${name}`);
    const buf = `b-${session}`;
    const load = Bun.spawn(["tmux", "-L", T.sock, "load-buffer", "-b", buf, "-"], { stdin: "pipe", stderr: "pipe", env: { ...process.env, ...T.env } });
    load.stdin.write(t.text);
    await load.stdin.end();
    if ((await load.exited) !== 0) throw new Error(`load-buffer failed for ${name}: ${(await new Response(load.stderr).text()).trim()}`);
    if (t.header) tmux("send-keys", "-t", session, "-l", t.header);
    tmux("paste-buffer", "-p", "-d", "-b", buf, "-t", session);
    await Bun.sleep(150);
    tmux("send-keys", "-t", session, "Enter");
    await Bun.sleep(200);
    tmux("send-keys", "-t", session, "-l", PROBE);
    tmux("send-keys", "-t", session, "Enter");
    if (await until(PROBE_OUT, 4000)) return null;
    return screen().split("\n").filter((l) => l.trim() !== "").at(-1) ?? "(empty pane)";
  } finally {
    tmux("kill-session", "-t", session);
  }
}

describe("a typed succession brief leaves the pane shell at its prompt", () => {
  test("the variants cover every brief path, English and German", () => {
    const families = new Set(Object.keys(variants).map((k) => k.split("/")[0]));
    expect([...families].sort()).toEqual(["appendix-de", "appendix-en", "generic", "handover-de", "lane", "orchestrator", "program"]);
    expect(Object.keys(variants).length).toBeGreaterThan(50);
    // the probe itself proves something: a shell left at a continuation never prints PROBE-42
    expect(variants["generic/rich"]!.text).toContain("Begin exactly in this order:");
  });

  test("every variant: the probe typed after it runs", async () => {
    const stuck: string[] = [];
    for (const [name, t] of Object.entries(variants)) {
      const at = await typeIntoZsh(name, t);
      if (at !== null) stuck.push(`${name}: ${at}`);
    }
    expect(stuck).toEqual([]);
  }, 240_000);

  // THE ORACLE IS THE SHELL: the same paste with a sentence the round-2 check found (a keyword after ";") and with an
  // unpaired apostrophe leaves zsh waiting — so a pass above is the shell coming back, not a probe that always runs.
  test("the probe catches a keyword after a semicolon and an unpaired apostrophe", async () => {
    const base = variants["generic/empty"]!;
    expect(await typeIntoZsh("keyword", { header: base.header, text: `${base.text}\nThey are invisible to Fleet; if the handover names any, start them again.` }))
      .not.toBeNull();
    expect(await typeIntoZsh("apostrophe", { header: base.header, text: `${base.text}\nYour predecessor's handover.` })).not.toBeNull();
  }, 30_000);
});
