import { describe, expect, test } from "bun:test";
import { anzeige, fliessend, geaendert, gegenVorgaengerin, packDateien, regelDateien, startbrief, uebergabeHinweis, zeilenDiff, type Dazu, type Fassung } from "./start-brief";
import { schwelleAbschnitt, type SchwelleFakten } from "../server/fassung-umfeld";
import { rechteZeilen } from "../server/tuer-rechte";

const CLAUDE = "# Global Rules\n\n- Lead with the answer.\n- Report faithfully.";
const HOME_AGENTS = "# Home\n\n- Bun, not Node.";
const REPO_AGENTS = "# example-app\n\n- Keep the HUD above the Dock.";
const regeln = (mitEigenen: boolean) => {
  const d = [...(mitEigenen ? [{ pfad: "/Users/o/.claude/CLAUDE.md", bytes: 60, eigentum: "owner", t: CLAUDE }] : []),
    { pfad: "/Users/o/AGENTS.md", bytes: 30, t: HOME_AGENTS }, { pfad: "/Users/o/example-app/AGENTS.md", bytes: 40, t: REPO_AGENTS }];
  return { id: "projektregeln", quelle: d.map((x) => x.pfad).join("\n"), text: d.map((x, i) => `--- ${i + 1}/${d.length} ${x.pfad.split("/").pop()} ---\n${x.t}`).join("\n"),
    dateien: d.map(({ t: _t, ...x }) => x) };
};
const fassung = (o: { eigene?: boolean; packs?: string[]; rechte?: string; modell?: string; einstellungen?: string }): Fassung => ({ teile: [
  { id: "wer", abschnitte: [{ id: "modell", text: o.modell ?? "kein Modell gewählt" }] },
  { id: "liest", abschnitte: [{ id: "systemzusatz", text: "" }, regeln(o.eigene ?? true),
    ...(o.packs ?? []).map((p) => ({ id: "wissen", text: `--- ${p} (docs/packs/${p}.md · # ${p}) ---\n# ${p}\n\nRead this when …` })),
    { id: "gedaechtnis", quelle: "/Users/o/.claude/projects/-wf/memory", text: "- [a](a.md) — note", dateien: [{ pfad: "/Users/o/.claude/projects/-wf/memory/MEMORY.md", bytes: 20 }] }] },
  { id: "darf", abschnitte: [{ id: "darf", text: o.rechte ?? "Keine Rechte gesetzt" }, ...(o.einstellungen ? [{ id: "einstellungen", text: o.einstellungen }] : []),
    { id: "mitgegeben", text: "nichts" }, { id: "hooks-eigene", text: "PreToolUse · Bash · block-no-verify.sh" }] },
  { id: "arbeitet", abschnitte: [{ id: "plugins", text: "figma@claude-plugins-official · an" }, { id: "schwelle", text: "Übergabe ab 35 %" }] },
] });
const dazu: Dazu = { repo: "/Users/o/example-app", gitNormal: "Current branch: main", gitJetzt: "Current branch: main", aufgabe: null, hooksAus: false, ccTokens: 40251 };
const alle = (b: ReturnType<typeof startbrief>) => [...b.anweisungen, ...b.ersteNachricht, ...b.wartend, ...b.einstellungen].flatMap((x) => [x, ...(x.kinder ?? [])]);

describe("the start brief, file by file against claude by hand", () => {
  test("a repo pinned as /tmp/… owns its files the server names under /private/tmp/…", () => {
    const f = (repo: string): Fassung => ({ teile: [{ id: "liest", abschnitte: [{ id: "projektregeln", text: REPO_AGENTS,
      dateien: [{ pfad: `/private${repo}/AGENTS.md`, bytes: 40 }] }] }] });
    const b = startbrief(f("/tmp/wf/example-app"), f("/tmp/wf/example-app"), { ...dazu, repo: "/tmp/wf/example-app" });
    expect(b.ersteNachricht.filter((x) => x.key.startsWith("regel:")).map((x) => [x.pfad, x.wer])).toEqual([["AGENTS.md", "This repo"]]);
  });
  test("with no choice nothing differs, and the files stand in reading order", () => {
    const b = startbrief(fassung({}), fassung({}), dazu);
    expect(geaendert(b)).toBe(0);
    expect(b.anweisungen.map((x) => x.key)).toEqual(["cc"]);
    expect(b.ersteNachricht.map((x) => x.pfad)).toEqual(["~/.claude/CLAUDE.md", "~/AGENTS.md", "AGENTS.md", "Memory", "git status", "first message"]);
    expect(b.ersteNachricht.find((x) => x.pfad === "Memory")!.datei).toBe("~/.claude/projects/…/memory/MEMORY.md");
    expect(b.wartend.map((x) => x.pfad)).toEqual(["skills, agents, plugins, connectors"]);
  });
  test("a pi seat reads its harness's name where the program's own part stands, not Claude Code", () => {
    const b = startbrief(fassung({}), fassung({}), { ...dazu, harness: "pi-deepseek", aufgabe: "Prüf die Türen." });
    const cc = b.anweisungen.find((x) => x.key === "cc")!;
    expect([cc.pfad, cc.wer]).toEqual(["Pi-deepseek's system prompt", "Pi-deepseek"]);
    expect(cc.text).toContain("Pi-deepseek's own instructions");
    expect(b.ersteNachricht.find((x) => x.key === "git")!.wer).toBe("Pi-deepseek");
    expect(b.ersteNachricht.find((x) => x.key === "task")!.satz).toContain("once Pi-deepseek is ready");
    expect(b.einstellungen.find((x) => x.key === "line")!.wer).toBe("Pi-deepseek");
    expect(alle(b).some((x) => x.text?.includes("Claude Code"))).toBe(false);
  });
  test("leaving your rules out shows your CLAUDE.md word for word as − lines, and the repo's file unchanged", () => {
    const b = startbrief(fassung({ eigene: false }), fassung({}), dazu);
    const mine = alle(b).find((x) => x.key === "regel:/Users/o/.claude/CLAUDE.md")!;
    expect(mine.zeichen).toBe("−");
    expect(mine.text).toBeNull();
    expect(mine.diff!.map((z) => z.z + z.t)).toEqual(["−# Global Rules", "−", "−- Lead with the answer.", "−- Report faithfully."]);
    expect(mine.wer).toBe("Yours");
    const repo = alle(b).find((x) => x.key === "regel:/Users/o/example-app/AGENTS.md")!;
    expect([repo.zeichen, repo.wer]).toEqual([null, "This repo"]);
  });
  test("each of Fleet's context packs stands on its own with every request, under its title, with + lines and no group around it", () => {
    const b = startbrief(fassung({ packs: ["who-it-is-for", "working-with-the-owner"] }), fassung({}), dazu);
    expect(b.anweisungen.map((x) => [x.key, x.pfad, x.datei ?? null, x.zeichen])).toEqual([["cc", "Claude Code's system prompt", null, null],
      ["pack:who-it-is-for", "who-it-is-for", "docs/packs/who-it-is-for.md", "+"], ["pack:working-with-the-owner", "working-with-the-owner", "docs/packs/working-with-the-owner.md", "+"]]);
    expect(b.anweisungen.some((x) => x.kinder)).toBe(false);
    expect(b.anweisungen[1].diff![0]).toEqual({ z: "+", t: "# who-it-is-for" });
    expect(geaendert(b)).toBe(2);
  });
  test("when it fits: a rule file with paths, the lists by name, and each pack that waits as a skill under the title the library gives it", () => {
    const pfadRegel = "---\npaths:\n  - \"**/*.ts\"\n---\n# TypeScript\n\n- strict types.";
    const f = (skill: boolean): Fassung => ({ teile: [{ id: "liest", abschnitte: [
      { id: "projektregeln", text: `--- 1/2 CLAUDE.md ---\n${CLAUDE}\n--- 2/2 typescript.md ---\n${pfadRegel}`,
        dateien: [{ pfad: "/Users/o/.claude/CLAUDE.md", bytes: 60, eigentum: "owner" }, { pfad: "/Users/o/.claude/rules/typescript.md", bytes: 50, eigentum: "owner" }] },
      ...(skill ? [{ id: "wissen", text: "- advanced-features: When you want a second computer." }] : [])] }] });
    const b = startbrief(f(true), f(false), { ...dazu, pack: (id) => id === "advanced-features" ? { titel: "Fleet's advanced features", wann: null } : null });
    expect(b.ersteNachricht.filter((x) => x.key.startsWith("regel:")).map((x) => x.pfad)).toEqual(["~/.claude/CLAUDE.md"]);
    expect(b.wartend.map((x) => [x.pfad, x.wer, x.satz, x.zeichen])).toEqual([["~/.claude/rules/typescript.md", "Yours", "when it reads a matching file", null],
      ["skills, agents, plugins, connectors", "Yours", "their names only; each loads when it fits", null],
      ["Fleet's advanced features", "Fleet", "When you want a second computer.", "+"]]);
  });
  // owner row D: the person reads per pack whether it is proven (a probe under docs/packs/proben/), at the end of its line
  test("each pack line ends with proven or unproven, in the start and as a skill", () => {
    const f = (mit: boolean): Fassung => ({ teile: [{ id: "liest", abschnitte: mit ? [
      { id: "wissen", text: "--- who-it-is-for (docs/packs/who-it-is-for.md · # Who it is for) ---\nText", beleg: "proven" },
      { id: "wissen", text: "- advanced-features: When you want a second computer.", beleg: "unproven" }] : [] }] });
    const b = startbrief(f(true), f(false), dazu);
    expect(b.anweisungen.find((x) => x.key === "pack:who-it-is-for")?.satz).toEndWith("· proven");
    expect(b.wartend.find((x) => x.key === "skill:advanced-features")?.satz).toBe("When you want a second computer. · unproven");
  });
  test("rights add their sentence to what Fleet appends; a changed model shows in the start line", () => {
    const b = startbrief(fassung({ rechte: "FLEET RIGHTS (level “build”)", modell: "claude-sonnet-5-5" }), fassung({}), dazu);
    expect(b.anweisungen.map((k) => k.key)).toEqual(["cc", "rechte"]);
    const line = b.einstellungen.find((x) => x.key === "line")!;
    expect(line.zeichen).toBe("~");
    expect(line.diff!.filter((z) => z.z !== " ").map((z) => z.z + z.t.trim())).toEqual(["−model           kein Modell gewählt", "+model           claude-sonnet-5-5"]);
  });
  // MAIN WAR AM 28.10. ROT („k15 start DOM: Rights-Stein“): der Startbrief zeigt den Rechte-Block nur, wenn der „darf“-Satz
  // der Vorschau sich von dem ohne Wahl unterscheidet (src/start-brief.ts:182f). Dieser Satz kommt aus server/tuer-rechte.ts#rechteZeilen
  // (server.ts#fassungFuerSlot, „darf“/„darf“). Nennt er die gewählte Stufe nicht, trägt eine Vorschau mit „Nur lesen“ denselben
  // Satz wie eine ohne Wahl, und der Block, auf den das Fenster klickt, fehlt — ein Produktfehler, kein Prüf-Fehler.
  test("a chosen rights level carries its own “darf” sentence, so the brief shows the Rights block", () => {
    const satz = (rechte: Parameters<typeof rechteZeilen>[0]) => rechteZeilen(rechte, ["generic"], "claude").join("\n");
    const lesen = satz({ stufe: "lesen", an: [], aus: [] });
    expect(lesen).not.toBe(satz(null));
    expect(lesen).not.toBe(satz({ stufe: "bauen", an: [], aus: [] }));
    // die Server-Rechte bleiben die erste Zeile (der Start und die Abnahme lesen sie so); die Stufe steht darin
    expect(lesen.startsWith("FLEET SERVER RIGHTS (checked at Fleet's doors):")).toBe(true);
    expect(lesen).toContain("seat.open — open a seat");
    expect(lesen).toContain("level “read only”");
    const b = startbrief(fassung({ rechte: lesen }), fassung({}), dazu);
    const block = b.anweisungen.find((x) => x.key === "rechte")!;
    expect([block.zeichen, block.text]).toEqual(["+", lesen]);
  });
  test("a connector left out marks only the setting it adds, not the whole --settings line around it", () => {
    const vorher = { claudeMdExcludes: ["~/.claude/CLAUDE.md"], autoMode: { environment: ["a long text that stays"] } };
    const b = startbrief(fassung({ einstellungen: JSON.stringify({ ...vorher, permissions: { deny: ["mcp__claude_ai_Gmail"] } }) }),
      fassung({ einstellungen: JSON.stringify(vorher) }), dazu);
    const line = b.einstellungen.find((x) => x.key === "line")!;
    expect(line.zeichen).toBe("~");
    expect(line.diff!.filter((z) => z.z !== " ").map((z) => z.z + z.t.trim())).toEqual(['+permissions: {"deny":["mcp__claude_ai_Gmail"]}']);
  });
  test("hooks off makes what runs along a − part; a first task is a + part", () => {
    const b = startbrief(fassung({}), fassung({}), { ...dazu, hooksAus: true, aufgabe: "Fix the HUD." });
    expect(alle(b).find((x) => x.key === "along")!.zeichen).toBe("−");
    expect(alle(b).find((x) => x.key === "task")!.diff).toEqual([{ z: "+", t: "Fix the HUD." }]);
  });
});
describe("the pieces", () => {
  test("a file reads as it was meant: a hand-wrapped paragraph and list item become one line each, code, headings and tables stay", () => {
    const datei = "# Title\n\nFirst line of a paragraph\nthat goes on here.\n\n- An item that wraps\n  onto a second line.\n- Next item\n  - nested\n\n| a | b |\n| - | - |\n\n```\ncode\n  stays\n```\n---\nafter";
    expect(fliessend(datei).split("\n")).toEqual(["# Title", "", "First line of a paragraph that goes on here.", "", "- An item that wraps onto a second line.",
      "- Next item", "  - nested", "", "| a | b |", "| - | - |", "", "```", "code", "  stays", "```", "---", "after"]);
  });
  test("a line diff keeps what is common and marks only what changed", () => {
    expect(zeilenDiff("a\nb\nc", "a\nx\nc").map((z) => z.z + z.t)).toEqual([" a", "−b", "+x", " c"]);
  });
  test("the rule files and the guides split at their markers", () => {
    expect(regelDateien(regeln(true)).map((r) => [r.pfad, r.text.split("\n")[0]])).toEqual([["/Users/o/.claude/CLAUDE.md", "# Global Rules"],
      ["/Users/o/AGENTS.md", "# Home"], ["/Users/o/example-app/AGENTS.md", "# example-app"]]);
    expect(packDateien(fassung({ packs: ["a-b"] })).map((p) => [p.id, p.pfad, p.titel])).toEqual([["a-b", "docs/packs/a-b.md", "a-b"]]);
  });
  test("a folder without rule files has none, and an empty rule file that is really there stays a file", () => {
    expect(regelDateien({ id: "projektregeln", text: "(keine Projektregeln geladen)", bytes: 0 })).toEqual([]);
    const leer = "--- 1/1 CLAUDE.md ---\n";
    expect(regelDateien({ id: "projektregeln", text: leer, bytes: 0, dateien: [{ pfad: "/w/CLAUDE.md", bytes: 0 }] }).map((r) => [r.pfad, r.text])).toEqual([["/w/CLAUDE.md", ""]]);
  });
  test("a file is named as the window shows it: the repo's by its path in the repo, yours under ~/.claude wherever home is", () => {
    expect(anzeige("/tmp/ti/home/.claude/CLAUDE.md", "/tmp/wf/example-app", "owner")).toBe("~/.claude/CLAUDE.md");
    expect(anzeige("/tmp/wf/example-app/AGENTS.md", "/tmp/wf/example-app")).toBe("AGENTS.md");
    expect(anzeige("/Users/o/AGENTS.md", "/Users/o/example-app")).toBe("~/AGENTS.md");
  });
});

// the banner names the note Fleet types at the mark; it reads it from the words the server writes for arbeitet/schwelle, so a change of
// those words (Mangel 149) shows here instead of the sentence quietly going away
describe("uebergabeHinweis", () => {
  const f: SchwelleFakten = { art: "Session", basePct: 40, capPct: 55, von: "fleet", envName: "FLEET_MIGRATE_PCT", aus: null, wahl: "hint", hinweis: true };
  test("reads the mark from the server's own text, and nothing when the note is off or the threshold is", () => {
    expect(uebergabeHinweis(schwelleAbschnitt(f).text)).toBe(40);
    expect(uebergabeHinweis(schwelleAbschnitt({ ...f, basePct: 37, von: "env" }).text)).toBe(37);
    expect(uebergabeHinweis(schwelleAbschnitt({ ...f, hinweis: false }).text)).toBeNull();
    expect(uebergabeHinweis(schwelleAbschnitt({ ...f, aus: "eigenes Setup ohne gewählte Schwelle" }).text)).toBeNull();
    expect(uebergabeHinweis(null)).toBeNull();
  });
});

// INFO → SETUP NACH EINER NACHFOLGE (POST /api/self/einrichten): dieselbe Vergleichsfunktion, die Vorgängerin an der Stelle von „normal“
describe("what a successor has that its predecessor didn't", () => {
  const ZWECK = "PURPOSE (written for you by your predecessor in this slot):\nDu bist der Rezept-Agent.";
  const mitZweck = (f: Fassung): Fassung => ({ teile: f.teile.map((t) => t.id !== "liest" ? t
    : { ...t, abschnitte: [...t.abschnitte, { id: "zweck", text: ZWECK }] }) });
  test("every line of a pack and a purpose it gave itself is a + line; what stayed the same has no row", () => {
    const vorher = fassung({ packs: ["who-it-is-for"] }), jetzt = mitZweck(fassung({ packs: ["who-it-is-for", "mein-agent"] }));
    const neu = gegenVorgaengerin(jetzt, vorher, dazu.repo);
    expect(neu.map((b) => [b.key, b.zeichen])).toEqual([["zweck", "+"], ["pack:mein-agent", "+"]]);
    expect(neu.find((b) => b.key === "zweck")!.diff).toEqual(ZWECK.split("\n").map((t) => ({ z: "+", t })));
    expect(neu.find((b) => b.key === "pack:mein-agent")!.diff!.map((z) => z.z)).toEqual(["+", "+", "+"]);
  });
  test("the same start twice has nothing new", () => {
    expect(gegenVorgaengerin(fassung({}), fassung({}), dazu.repo)).toEqual([]);
  });

  test("the trust Fleet sets before the start is a + line against plain claude, and no difference against a predecessor", () => {
    const mit = (fassung({}).teile.map((t) => t.id === "darf" ? { ...t, abschnitte: [...t.abschnitte, { id: "vertrauen", text: "Fleet trusted the whole repository /Users/o/example-app for Claude Code, every folder and worktree of it, because this seat was opened in it; the entry stays in ~/.claude.json after this seat and holds for Claude Code outside Fleet too\nprojects[\"/Users/o/example-app\"].hasTrustDialogAccepted = true in ~/.claude.json" }] } : t));
    const jetzt: Fassung = { teile: mit };
    // the Fassung of "normal" is computed by the same code, so it carries the line too — the window still counts it as added
    const b = startbrief(jetzt, jetzt, dazu);
    const z = b.einstellungen.find((x) => x.key === "trust")!;
    expect(z.zeichen).toBe("+");
    expect(z.diff![0]).toEqual({ z: "+", t: "Fleet trusted the whole repository /Users/o/example-app for Claude Code, every folder and worktree of it, because this seat was opened in it; the entry stays in ~/.claude.json after this seat and holds for Claude Code outside Fleet too" });
    expect(z.wer).toBe("Fleet");
    // a start without the entry (already trusted before Fleet came) shows nothing
    expect(startbrief(fassung({}), fassung({}), dazu).einstellungen.find((x) => x.key === "trust")).toBeUndefined();
    // a successor that got the same trust has no difference from the seat before it
    expect(gegenVorgaengerin(jetzt, jetzt, "/Users/o/example-app").find((x) => x.key === "trust")).toBeUndefined();
  });
});

// the owner's corrections a seat without a role in Fleet's repo carries (server/korrektur-stein.ts): with every request, as yours,
// word for word; a seat whose door refused carries the pointer instead, which is no text it reads
describe("start brief: your corrections", () => {
  const STEIN = "+ corrections k-owner-korrekturen v4 (author: owner)\nYOUR OWNER'S CORRECTIONS (sha256 abcdef012345): …\n- Karten bleiben stehen. [karten-bleiben-stehen]";
  const mit = (text: string): Fassung => {
    const f = fassung({});
    return { teile: f.teile.map((t) => t.id === "liest" ? { ...t, abschnitte: [...t.abschnitte, { id: "korrekturen", text }] } : t) };
  };
  test("they stand with every request under their own name, as yours, with their + line; against a start without them every line is a +", () => {
    const b = startbrief(mit(STEIN), fassung({}), dazu);
    const k = b.anweisungen.find((x) => x.key === "korrekturen")!;
    expect([k.pfad, k.wer, k.herkunft, k.zeichen, k.text]).toEqual(["your corrections", "Yours", "fleet", "+", STEIN]);
    expect(k.diff![0]).toEqual({ z: "+", t: "+ corrections k-owner-korrekturen v4 (author: owner)" });
  });
  test("the pointer of a refused door is not shown as a text the seat reads", () => {
    const b = startbrief(mit("Zeiger, nicht im Start: GET /api/self/konzepte/k-owner-korrekturen/leseansicht"), fassung({}), dazu);
    expect(b.anweisungen.some((x) => x.key === "korrekturen")).toBe(false);
  });
});
