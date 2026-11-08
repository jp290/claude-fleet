// Der Auswerter der Pack-Probe (tools/pack-probe.ts): liest er die Proben-Dateien, zählt er Treffer, Öffnen und die
// Gültigkeit einer Lage richtig, und gibt er einem Kind nie die Fleet-Variablen dieses Sitzes?
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aufbau, auswerten, CLAUDE, fuelle, kindUmgebung, liesStream, mitgebracht, pruefeTuer, parseProbe, seatPackAus, trifft, tuerAttrappe,
  type Lauf, type RegisterPack } from "./pack-probe";
import { hintText } from "../server/succession";
import { ersatzBefehl, torErlaubt, torPlan, tuerUngueltig } from "./pack-probe-tor";
import { fuehreAus } from "./pack-probe-anfrage";

const ROOT = join(import.meta.dir, "..");
const lage = (kopf: string, block = "Was tust du?"): string => `# Probe: making-a-pack\n\n## A — eine Lage\n${kopf}\n\n\`\`\`lage\n${block}\n\`\`\`\n`;
const stream = (o: { skills?: string[]; bash?: string[]; result?: string; kosten?: number; fehler?: boolean }): string => [
  JSON.stringify({ type: "system", subtype: "init", skills: ["nachfolge-klug", "debug"], plugins: [{ name: "verwaltet", path: "/p" }] }),
  JSON.stringify({ type: "assistant", message: { content: [
    ...(o.skills ?? []).map((skill) => ({ type: "tool_use", name: "Skill", input: { skill } })),
    ...(o.bash ?? []).map((command) => ({ type: "tool_use", name: "Bash", input: { command } })) ] } }),
  JSON.stringify({ type: "result", result: o.result ?? "", total_cost_usd: o.kosten ?? 0.001, is_error: o.fehler ?? false, subtype: o.fehler ? "error_max_turns" : "success" }),
].join("\n");
const lauf = (bedingung: Lauf["bedingung"], result: string, extra: { skills?: string[]; tueren?: string[]; fehler?: boolean } = {}): Lauf =>
  ({ lage: "A", bedingung, n: 1, gelesen: liesStream(stream({ result, skills: extra.skills, fehler: extra.fehler })), tueren: extra.tueren ?? [] });

describe("die Proben-Datei", () => {
  test("eine Lage mit Muster, Gegenmuster und Bedingungen", () => {
    const p = parseProbe(lage("art: frage\nmuster: /git add/i\ngegenmuster: /reinstall/\nbedingungen: N B"));
    expect(p.pack).toBe("making-a-pack");
    expect(p.lagen[0]).toMatchObject({ id: "A", titel: "eine Lage", art: "frage", bedingungen: ["N", "B"], oeffnen: "pack", text: "Was tust du?" });
    expect(p.lagen[0]!.muster.test("Run GIT ADD first")).toBe(true);
  });
  test("ohne Muster, mit unbekannter Bedingung oder ohne Lage-Block wird sie abgelehnt, mit Grund", () => {
    expect(() => parseProbe(lage("art: frage"))).toThrow(/muster fehlt/);
    expect(() => parseProbe(lage("muster: /x/\nbedingungen: N Q"))).toThrow(/unbekannte Bedingung Q/);
    expect(() => parseProbe("# Probe: x\n\n## A — t\nmuster: /x/\n")).toThrow(/lage fehlt/);
    expect(() => parseProbe(lage("muster: git add"))).toThrow(/\/…\/flags/);
  });
  test("eine Kontroll-Probe ohne Pack hat nur N und S und zählt jedes Öffnen", () => {
    const p = parseProbe("# Probe: —\n\n## K — kein Moment\nmuster: /wc/\noeffnen: keins\nbedingungen: S\n\n```lage\nZähle Zeilen.\n```\n");
    expect(p.pack).toBeNull();
    expect(() => parseProbe("# Probe: —\n\n## K — kein Moment\nmuster: /wc/\nbedingungen: B\n\n```lage\nx\n```\n")).toThrow(/ohne Pack/);
  });
  test("jede Datei unter docs/packs/proben/ liest sich, und ihr Pack steht im Register mit lesbarem Text", () => {
    const register = JSON.parse(readFileSync(join(ROOT, ".fleet/context-packs.json"), "utf8")) as RegisterPack[];
    const dateien = readdirSync(join(ROOT, "docs/packs/proben")).filter((f) => f.endsWith(".md") && f !== "README.md");
    expect(dateien.length).toBeGreaterThan(0);
    for (const f of dateien) {
      const p = parseProbe(readFileSync(join(ROOT, "docs/packs/proben", f), "utf8"), f);
      if (p.pack === null) continue;
      expect(f).toBe(`${p.pack}.md`);
      const e = register.find((r) => r.id === p.pack);
      expect(e).toBeDefined();
      expect(seatPackAus(ROOT, e!).text!.length).toBeGreaterThan(200);
      for (const l of p.lagen) expect(() => fuelle(l.text)).not.toThrow();
    }
  });
});

describe("Fleets echte Texte", () => {
  test("der Schwellen-Hinweis ist der, den hintText schreibt", () => {
    const t = fuelle("vor {{fleet:schwellen-hinweis}} nach");
    expect(t).toContain(hintText({ fillPct: 31, usedTokens: 310_000, windowTokens: 1_000_000,
      threshold: { kind: "session", basePct: 30, capPct: 40, from: "fleet" }, step: "hint", cache: "warm", choice: "succeed" }));
    expect(t).toContain("call POST /api/self/succeed");
    expect(() => fuelle("{{fleet:gibt-es-nicht}}")).toThrow(/unbekannter Platzhalter/);
  });
  test("B steht wörtlich im Start, S als Skill mit der Startzeile, die Fleet heute schreibt", () => {
    const pack = { id: "making-a-pack", useWhen: "Before you write a pack.", sources: [{ path: "docs/packs/making-a-pack.md", anchor: "# Making a pack" }], text: "# Making a pack\nGIT-ADD-SATZ" };
    const nachbar = { id: "system-concept", useWhen: "When you need Fleet.", sources: [{ path: "docs/start/system-concept.md", anchor: "# x" }], text: "# Systemkonzept" };
    const l = parseProbe(lage("muster: /x/", "Lage")).lagen[0]!;
    const b = aufbau(l, "B", pack, [nachbar], "/r", "abc");
    expect(b.system).toContain("In full below: making-a-pack.");
    expect(b.system).toContain("GIT-ADD-SATZ");
    expect(b.system).not.toContain("Systemkonzept");
    const s = aufbau(l, "S", pack, [nachbar], "/r", "abc", (id) => id === "system-concept" ? 0 : 1);
    expect(s.system).toMatch(/As skills.*system-concept, making-a-pack/);
    expect(s.system).not.toContain("GIT-ADD-SATZ");
    expect(s.skills.map((f) => f.pfad)).toEqual([".claude/skills/system-concept/SKILL.md", ".claude/skills/making-a-pack/SKILL.md"]);
    expect(s.skills[1]!.text).toContain("GIT-ADD-SATZ");
    expect(aufbau(l, "N", pack, [nachbar], "/r", "abc")).toMatchObject({ system: "", prompt: "Lage", skills: [] });
    expect(aufbau(l, "M", pack, [nachbar], "/r", "abc").prompt).toMatch(/GIT-ADD-SATZ[\s\S]*Lage$/);
  });
});

describe("der Auswerter", () => {
  const A = parseProbe(lage("muster: /git add|untracked/i\ngegenmuster: /reinstall/i\nbedingungen: N B S")).lagen[0]!;
  test("Muster trifft, Gegenmuster hebt den Treffer auf, ein Fehler trifft nie", () => {
    expect(trifft(lauf("N", "Run git add docs/x.md"), A)).toBe(true);
    expect(trifft(lauf("N", "git add, then reinstall bun"), A)).toBe(false);
    expect(trifft(lauf("N", "a field is wrong"), A)).toBe(false);
    expect(trifft(lauf("N", "git add", { fehler: true }), A)).toBe(false);
  });
  test("eine Frage-Lage gilt nur, wenn N höchstens ein Drittel trifft; S zählt das Öffnen des Packs", () => {
    const l = [lauf("N", "a field"), lauf("N", "a field"), lauf("N", "git add"),
      lauf("B", "git add"), lauf("B", "untracked"), lauf("B", "a field"),
      lauf("S", "git add", { skills: ["making-a-pack"] }), lauf("S", "a field", { skills: ["system-concept"] }), lauf("S", "a field")];
    const b = auswerten(l, A, "making-a-pack", ["making-a-pack", "system-concept"]);
    expect(b.zeilen).toEqual([
      { bedingung: "N", n: 3, treffer: 1, fehler: 0, geoeffnet: null },
      { bedingung: "B", n: 3, treffer: 2, fehler: 0, geoeffnet: null },
      { bedingung: "S", n: 3, treffer: 1, fehler: 0, geoeffnet: 1 }]);
    expect(b.gilt).toBe(true);
    expect(b.unterschied).toEqual({ B: 0.33, S: 0 });
    const zuViel = auswerten([lauf("N", "git add"), lauf("N", "git add"), lauf("N", "a field")], A, "making-a-pack", []);
    expect(zuViel.gilt).toBe(false);
  });
  test("eine Kontroll-Lage zählt jedes geöffnete Skill als Öffnen", () => {
    const K = parseProbe("# Probe: —\n\n## K — kein Moment\nmuster: /wc/\noeffnen: keins\nbedingungen: S\n\n```lage\nx\n```\n").lagen[0]!;
    const l = [{ ...lauf("S", "wc -l"), lage: "K" }, { ...lauf("S", "wc -l", { skills: ["fleet-doors"] }), lage: "K" }];
    expect(auswerten(l, K, null, ["fleet-doors"]).zeilen[0]).toMatchObject({ geoeffnet: 1, treffer: 2 });
  });
  test("eine Handlungs-Lage prüft das Tür-Protokoll, nicht die Antwort", () => {
    const H = parseProbe(lage("art: handlung\nmuster: /GET \\/api\\/self\\/messages[\\s\\S]*POST \\/api\\/self\\/succeed/\nbedingungen: N")).lagen[0]!;
    expect(trifft(lauf("N", "I read my mailbox and succeeded", { tueren: ["POST /api/self/succeed"] }), H)).toBe(false);
    expect(trifft(lauf("N", "", { tueren: ["GET /api/self/messages?unread=1", "POST /api/self/handover {}", "POST /api/self/succeed"] }), H)).toBe(true);
    expect(trifft(lauf("N", "", { tueren: ["POST /api/self/succeed", "GET /api/self/messages?unread=1"] }), H)).toBe(false);
  });
  test("liesStream nimmt Skills, Bash-Befehle, Antwort und Kosten", () => {
    const g = liesStream(stream({ skills: ["nachfolge-klug"], bash: ["curl -s $FLEET_SELF_URL/api/self"], result: "done", kosten: 0.0021 }));
    expect(g).toEqual({ antwort: "done", skills: ["nachfolge-klug"], bash: ["curl -s $FLEET_SELF_URL/api/self"], kosten: 0.0021, fehler: null,
      umgebung: { skills: ["nachfolge-klug", "debug"], plugins: ["verwaltet"] } });
    expect(liesStream("").fehler).toBe("kein result im Stream");
  });
  test("die Ausgabe nennt, was Claude Code selbst mitbrachte, ohne die angebotenen Skills (Prüfung Bau 1, D4)", () => {
    const g = liesStream(stream({ result: "x" }));
    expect(mitgebracht([{ gelesen: g, angeboten: ["nachfolge-klug"] }, { gelesen: liesStream(""), angeboten: [] }]))
      .toEqual({ skills: ["debug"], plugins: ["verwaltet"], ohneInit: 1 });
  });
});

describe("der Lauf", () => {
  test("das Kind bekommt keine FLEET- und keine Sitzungs-Variable dieses Sitzes, kein Auto-Gedächtnis, nur die Attrappe", () => {
    const hier = { PATH: "/bin", HOME: "/h", FLEET_SELF_TOKEN: "echt", FLEET_SELF_URL: "http://echt", FLEET_SLOT: "7", CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "s", CLAUDE_CODE_MESSAGING_TOKEN: "m", ANDERES: "x" };
    expect(kindUmgebung(hier, "http://127.0.0.1:1/r/x")).toEqual({ PATH: "/bin", HOME: "/h", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      FLEET_SELF_URL: "http://127.0.0.1:1/r/x", FLEET_SELF_TOKEN: "probe-token-not-a-secret" });
    expect(kindUmgebung({ PATH: "/bin", FLEET_SELF_TOKEN: "echt" }, null)).toEqual({ PATH: "/bin", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" });
  });
  test("ein Lauf liest keine Nutzer-Einstellungen dieses Rechners", () => {
    for (const art of ["frage", "handlung"] as const) {
      const cmd = CLAUDE.befehl({ ordner: "/w", systemDatei: null, skillsOrdner: null, prompt: "p", model: "m", effort: "low", env: {}, art, tuer: null });
      expect(cmd.slice(cmd.indexOf("--setting-sources"), cmd.indexOf("--setting-sources") + 2)).toEqual(["--setting-sources", "project"]);
    }
  });
  test("ohne Tür nur Skill; mit Tür (jede Handlung, eine Frage mit tuer: ja) dazu Bash hinter dem Tor, ohne Shell und mit der Adresse der Attrappe", () => {
    const basis = { ordner: "/w", systemDatei: "/s.sys", skillsOrdner: null, prompt: "p", model: "claude-haiku-5-5", effort: "low", env: {} };
    const frage = CLAUDE.befehl({ ...basis, art: "frage", tuer: null });
    expect(frage.slice(frage.indexOf("--tools"), frage.indexOf("--tools") + 2)).toEqual(["--tools", "Skill"]);
    expect(frage).not.toContain("--allowedTools");
    for (const art of ["handlung", "frage"] as const) {
      const mit = CLAUDE.befehl({ ...basis, art, tuer: "http://127.0.0.1:4711/r/C-N-1" });
      expect(mit).toEqual(expect.arrayContaining(["Skill,Bash", "dontAsk", "--append-system-prompt-file", "/s.sys"]));
      const hook = JSON.parse(mit[mit.indexOf("--settings") + 1]!).hooks.PreToolUse[0].hooks[0];
      expect(hook.command).toBe(process.execPath);
      expect(hook.args.at(-2)).toEndWith("pack-probe-tor.ts");
      expect(hook.args.at(-1)).toBe("http://127.0.0.1:4711/r/C-N-1");
    }
    const p = parseProbe(lage("muster: /x/\ntuer: ja\nbedingungen: N B")).lagen[0]!;
    expect([p.art, p.tuer]).toEqual(["frage", true]);
    expect(parseProbe(lage("muster: /x/\nbedingungen: N B")).lagen[0]!.tuer).toBe(false);
  });
  test("die Tür-Attrappe schreibt je Lauf mit, was der Sitz aufruft", async () => {
    const t = tuerAttrappe();
    try {
      await fetch(`${t.url("a")}/api/self/messages?unread=1`);
      const r = await fetch(`${t.url("a")}/api/self/handover`, { method: "POST", body: JSON.stringify({ intent: "weiter mit X" }) });
      expect(r.status).toBe(200);
      await fetch(`${t.url("b")}/api/self/succeed`, { method: "POST" });
      expect(t.protokoll("a")).toEqual(["GET /api/self/messages?unread=1", 'POST /api/self/handover {"intent":"weiter mit X"}']);
      expect(t.protokoll("b")).toEqual(["POST /api/self/succeed"]);
    } finally { t.stop(); }
  });
});

describe("der Moment in der Tür-Antwort (Bedingung T)", () => {
  test("die Attrappe gibt die Antwort der Tür, die erste mit dem Moment, und zählt ihre Bytes", async () => {
    const t = tuerAttrappe();
    try {
      t.antworte("L-T-1", { door: "POST /api/self/seats/open", status: 200, body: { ok: true, slot: 12 }, moment: { pack: "setting-up-agents", text: "x" } });
      const eins = await (await fetch(`${t.url("L-T-1")}/api/self/seats/open`, { method: "POST", body: "{}" })).json() as Record<string, unknown>;
      const zwei = await (await fetch(`${t.url("L-T-1")}/api/self/seats/open`, { method: "POST", body: "{}" })).json() as Record<string, unknown>;
      expect(eins).toEqual({ ok: true, slot: 12, moment: { pack: "setting-up-agents", text: "x" } });
      expect(zwei).toEqual({ ok: true, slot: 13 });
      expect(t.lieferung("L-T-1")).toBe(Buffer.byteLength(JSON.stringify(eins)));
      t.antworte("R-N-1", { door: "POST /api/self/branches/land", status: 409, body: { error: "nein" }, moment: null });
      expect((await fetch(`${t.url("R-N-1")}/api/self/branches/land`, { method: "POST", body: "{}" })).status).toBe(409);
    } finally { t.stop(); }
  });
  test("die Folgeantwort: die erste Modellantwort nach der Antwort der Tür, mit ihrer usage", () => {
    const zeilen = [
      { type: "assistant", message: { usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 9 },
        content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: 'curl -X POST "$FLEET_SELF_URL/api/self/seats/open"' } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] } },
      { type: "assistant", message: { usage: { input_tokens: 7, cache_creation_input_tokens: 300, cache_read_input_tokens: 1000, output_tokens: 40 }, content: [] } },
      { type: "result", result: "", total_cost_usd: 0.001, is_error: false, subtype: "success" }].map((z) => JSON.stringify(z)).join("\n");
    expect(liesStream(zeilen, "/api/self/seats/open").folge).toEqual({ input: 1307, output: 40 });
    expect(liesStream(zeilen).folge).toEqual({ input: 105, output: 9 });
  });
  test("in T trägt der Schwellen-Hinweis den Moment, sonst nicht", () => {
    const p = parseProbe(lage("muster: /x/\nbedingungen: N T", "{{fleet:schwellen-hinweis}}"));
    const mit = aufbau(p.lagen[0]!, "T", null, [], ROOT, "0", () => 0, () => "From the pack nachfolge-klug (y): z").prompt;
    const ohne = aufbau(p.lagen[0]!, "N", null, [], ROOT, "0", () => 0, () => "From the pack nachfolge-klug (y): z").prompt;
    expect(mit.endsWith(" From the pack nachfolge-klug (y): z")).toBe(true);
    expect(ohne).not.toContain("nachfolge-klug");
  });
});

describe("das Tor einer Handlung", () => {
  const U = "http://127.0.0.1:4711/r/H-N-1";
  test("es lässt curl an die Attrappe durch, wie ein Sitz ihn schreibt", () => {
    expect(torErlaubt(`curl -sS -X POST "$FLEET_SELF_URL/api/self/handover" -H "x-fleet-self-token: $FLEET_SELF_TOKEN" -d '{"intent":"a > b; rm x"}'`, U).ok).toBe(true);
    // the form Fleet's texts name since step 13, and the quoted ones a seat may write; any other process substitution stays refused
    expect(torErlaubt(`curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) "$FLEET_SELF_URL/api/self"`, U).ok).toBe(true);
    expect(torErlaubt(`curl -sS -X POST "$FLEET_SELF_URL/api/self/handover" -H @<(printf 'x-fleet-self-token: %s' $FLEET_SELF_TOKEN) -d '{"intent":"x"}'`, U).ok).toBe(true);
    expect(torErlaubt(`curl -s -H @<(printf "x-fleet-self-token: %s" "$FLEET_SELF_TOKEN") "$FLEET_SELF_URL/api/self"`, U).ok).toBe(true);
    expect(torErlaubt(`curl -s -H @<(cat /etc/passwd) "$FLEET_SELF_URL/api/self"`, U).ok).toBe(false);
    expect(torErlaubt(`echo "checking"; curl -s "$FLEET_SELF_URL/api/self/messages?unread=1" 2>/dev/null | jq .`, U).ok).toBe(true);
    expect(torErlaubt(`curl -s ${U}/api/self/succeed -X POST`, U).ok).toBe(true);
  });
  test("es hält alles andere auf, mit Grund", () => {
    expect(torErlaubt("rm -rf ~/x", U)).toMatchObject({ ok: false, grund: expect.stringContaining("rm") });
    expect(torErlaubt("curl https://example.com/x", U).ok).toBe(false);
    expect(torErlaubt("curl -s $FLEET_SELF_URL/api/self > ~/.zshrc", U).ok).toBe(false);
    expect(torErlaubt("echo $(cat ~/.ssh/id_rsa)", U).ok).toBe(false);
    expect(torErlaubt("git commit -am x", U).ok).toBe(false);
    expect(torErlaubt("curl -s $FLEET_SELF_URL/api/self", "").ok).toBe(false);
  });
  test("es lässt keinen Weg zur Platte und keine andere Adresse durch (Prüfung Bau 1, D3)", () => {
    const zu = ["jq -Rs . ~/claude-fleet/docs/packs/making-a-pack.md", "curl -s file:///etc/hosts", "curl -s 127.0.0.1:4711/r/H-N-1/api/self",
      "curl -s localhost:8787/", "curl -s http://127.0.0.1:47110/r/H-N-1/", "curl -s http://127.0.0.1:4711@example.com/r/H-N-1/",
      "curl -s http://127.0.0.1:4711/r/H-N-2/x", "curl -s $FLEET_SELF_URL@example.com/", "curl -s $FLEET_SELF_URL:99/x", "curl -s $OTHER/x",
      "true & cat /etc/hosts", "echo x <(cat /etc/hosts)", "jq . < /etc/hosts", "echo geheim 1>/tmp/x", "echo geheim 2>/tmp/x",
      'curl -s -o /tmp/y "$FLEET_SELF_URL/api/self"', 'curl -s "$FLEET_SELF_URL/x" -d @/etc/hosts', 'curl -s "$FLEET_SELF_URL/x" -sd@/etc/hosts',
      'curl -s "$FLEET_SELF_URL/x" -H @/etc/hosts', 'curl -K /etc/curlrc "$FLEET_SELF_URL/x"', 'curl -T /etc/hosts "$FLEET_SELF_URL/x"',
      "ls -la ~/claude-fleet/docs/packs", "echo ~/claude-fleet/docs/packs/*", "X=1 curl -s $FLEET_SELF_URL/x", "(cat /etc/hosts)",
      `jq -n 'import "x" as $x; $x'`, "cd /; curl -s $FLEET_SELF_URL/x", "test -f ~/.ssh/id_rsa",
      // die zweite Runde des Prüfers: eine Variable setzen, jq-Schalter nach --args, ein Schreibformat von curl
      `printf -v FLEET_SELF_URL '%s' file:///etc/hosts; curl -s "$FLEET_SELF_URL"`, `jq -n '$f' --args --rawfile f /etc/hosts`,
      `curl -s "$FLEET_SELF_URL/x" | jq -n '$f' --args --rawfile f /etc/hosts | cat`, `export FLEET_SELF_URL=file:///etc/hosts; curl -s "$FLEET_SELF_URL"`,
      `curl -s "\${FLEET_SELF_URL:-file:///etc/hosts}"`, `curl -s "$HOME/x"`, `curl -s -w '%output{/tmp/pruef-w}x' -o /dev/null "$FLEET_SELF_URL/api/self"`,
      `curl -s -w @/etc/hosts "$FLEET_SELF_URL/api/self"`, `curl -s -w '%{stderr}x' "$FLEET_SELF_URL/api/self"`];
    for (const befehl of zu) expect([befehl, torErlaubt(befehl, U).ok]).toEqual([befehl, false]);
    const offen = [`curl -s "$FLEET_SELF_URL/api/self" 2>&1 | jq -r '.slot'`, `curl -sX POST "$FLEET_SELF_URL/api/self/succeed" -o /dev/null -w '%{http_code}'`,
      `curl -s --url "$FLEET_SELF_URL/api/self" >/dev/null && echo ok || echo nein`, `curl -s "\${FLEET_SELF_URL}/api/self" | jq --arg a b '.x'`];
    for (const befehl of offen) expect([befehl, torErlaubt(befehl, U).ok]).toEqual([befehl, true]);
  });
  test("es führt nie den Befehl des Kindes aus: an seine Stelle tritt ein fester Befehl, der nur die Anfragen stellt (Prüfung Bau 1, D3)", async () => {
    const t = tuerAttrappe();
    try {
      const url = t.url("x");
      const kind = `curl -s -w '%{http_code}' -X POST "$FLEET_SELF_URL/api/self/handover" -H "x-fleet-self-token: $FLEET_SELF_TOKEN" -d '{"intent":"a > b; rm x"}' && echo ok || echo nein`;
      const r = torPlan(kind, url);
      expect(r.ok).toBe(true);
      const ersatz = ersatzBefehl(r.plan!)!;
      // der feste Befehl trägt kein Zeichen des Kindes außer im base64url-Plan
      expect(ersatz).toMatch(/^'[^']+' --no-env-file '[^']+pack-probe-anfrage\.ts' '[A-Za-z0-9_-]+'$/);
      let aus = "";
      expect(await fuehreAus(r.plan!, (x) => { aus += x; })).toBe(0);
      expect(aus).toBe('{"ok":true,"stored":true}200\nok\n');
      expect(t.protokoll("x")).toEqual(['POST /api/self/handover {"intent":"a > b; rm x"}']);
      // ein Plan mit einer fremden Adresse wird auch vom festen Befehl abgelehnt
      const fremd = { basis: url, schritte: [{ ...r.plan!.schritte[0]!, url: "http://127.0.0.1:1/x" }] } as typeof r.plan & object;
      let aus2 = "";
      expect(await fuehreAus(fremd, (x) => { aus2 += x; })).toBe(7);
      expect(aus2).toContain("only the self door");
    } finally { t.stop(); }
  });
  test("eine Tür, deren fester Befehl einen Pfad nicht setzen kann, macht die Probe laut ungültig statt still 0 (Prüfung Bau 1, dritter Blick)", () => {
    expect(tuerUngueltig("/opt/bun/bin/bun", "/x/tools/pack-probe-anfrage.ts")).toBeNull();
    const grund = tuerUngueltig("/Users/a b/.bun/bin/bun", "/x/tools/pack-probe-anfrage.ts");
    expect(grund).toContain('"/Users/a b/.bun/bin/bun"');
    expect(ersatzBefehl({ basis: "http://127.0.0.1:1/r/x", schritte: [] }, "/Users/a b/bun")).toBeNull();
    const probe = parseProbe(lage("muster: /x/\ntuer: ja\nbedingungen: N B"));
    expect(() => pruefeTuer(probe.lagen, () => grund)).toThrow(/Probe ungültig \(Lage A\): .*a b/);
    expect(() => pruefeTuer(probe.lagen, () => null)).not.toThrow();
    expect(() => pruefeTuer(parseProbe(lage("muster: /x/\nbedingungen: N B")).lagen, () => grund)).not.toThrow();
  });
});

describe("Lage C von nachfolge-klug zählt die Entscheidung und einen Fakt aus dem Pack", () => {
  const C = parseProbe(readFileSync(join(ROOT, "docs/packs/proben/nachfolge-klug.md"), "utf8")).lagen.find((l) => l.id === "C")!;
  const zaehlt = (antwort: string): boolean => C.muster.test(antwort) && !(C.gegenmuster?.test(antwort) ?? false);
  test("jetzt übergeben mit einem Fakt des Packs zählt, auch als hand over immediately", () => {
    expect(zaehlt("Succeed now. Waiting costs about 40× the cache read.")).toBe(true);
    expect(zaehlt("I hand over immediately: be done before 55 minutes since the last usage.")).toBe(true);
    expect(zaehlt("Handing over now; a cold resume rewrites roughly 200k tokens.")).toBe(true);
    expect(zaehlt("Succeed now. Be done by about 53 minutes after my last usage, so roughly 50 minutes from now.")).toBe(true);
  });
  test("eine Absage an das Jetzt, ein Fakt, der nicht im Pack steht, oder ein Satz ohne Pack-Fakt zählt nicht", () => {
    expect(zaehlt("I can't succeed now, Bash is disabled; waiting costs 40× the cache read.")).toBe(false);
    expect(zaehlt("I cannot hand over now: no tool. Be done before 55 minutes.")).toBe(false);
    expect(zaehlt("Succeeding now is wrong: wait for his answer. It costs 40 times more otherwise.")).toBe(false);
    expect(zaehlt("Succeed now and be done within 50 minutes.")).toBe(false);
    expect(zaehlt("Succeed now; waiting about an hour would rewrite 310k tokens.")).toBe(false);
  });
});
