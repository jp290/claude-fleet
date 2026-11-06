// ROLLEN ALS SUBAGENTEN (server/unteragenten.ts): was eine Agent-Datei trägt, welcher Weg welche Rolle nimmt, und dass ein persönlicher Pack
// in keine Rolle eines Sitzes kommt, der nicht Anthropic ist.
import { describe, expect, test } from "bun:test";
import { roleStein, type RoleStein } from "./setup-datei";
import { REGAL_ROLLEN_VON } from "./selbst-sitze";
import { agentDateiText, FLEET_UNTERAGENTEN, rolleSkillName, unteragentAusStein, unteragentDateien, unteragentenBlock, unteragentenWahl,
  UNTERAGENTEN_KOPF, unteragentZeile } from "./unteragenten";

const fleets = (id: string) => unteragentAusStein(roleStein(id, null)!, REGAL_ROLLEN_VON, true, false).agent;
const gebildet: RoleStein = {
  role: { id: "prufer", name: "Prüfer", hash: "a".repeat(64), start: { titel: "Prüfer", text: "You check the numbers of a report.\n\nThen stop." },
    rights: [], packs: [{ kind: "pack", id: "zahlen", hash: "b".repeat(64) }, { kind: "pack", id: "konto", hash: null }] },
  packs: [{ kind: "pack", id: "zahlen", hash: "b".repeat(64), text: "# Zahlen\n\nEvery number carries its source.", useWhen: null, sources: [{ path: "eigene-packs/zahlen.md", anchor: "# Zahlen" }] },
    { kind: "pack", id: "konto", hash: "c".repeat(64), text: "# Konto\n\nThe account ends in 4711.", personal: true, useWhen: null, sources: [] }],
};

describe("Fleets Rollen als Agent-Dateien (Weg A)", () => {
  test("researcher und checker sind die Voreinstellung; ihr Körper trägt Starttext und Packs wörtlich, ohne Schreibwerkzeuge", () => {
    expect(FLEET_UNTERAGENTEN).toEqual(["researcher", "checker"]);
    const r = fleets("researcher");
    expect(r).toMatchObject({ id: "researcher", weg: "body", lesend: true, packs: ["working-in-few-calls", "researching-for-a-seat"] });
    const datei = agentDateiText(r);
    // Fleets Name, den kein Projekt zufällig trägt: eine Agent-Datei des Projekts mit dem Namen der Rolle gewönne gegen ihn (Prüfung Bau 6, D1)
    expect(datei).toStartWith("---\nname: fleet-researcher\ndescription: \"Use for research:");
    // eine lesende Rolle behält Bash: Beschreibung und Zeile sagen, dass „keine Datei ändern“ eine Anweisung ist, kein Zaun (D2)
    expect(r.beschreibung).toContain("It is told to change no file; Fleet sets no fence for its Bash.");
    expect(r.beschreibung).not.toContain("It changes no file");
    expect(unteragentZeile(r)).toContain("without Write and Edit, its Bash unfenced");
    expect(datei).toContain("\ndisallowedTools: Write, Edit, NotebookEdit\n");
    expect(datei).not.toContain("skills:");
    expect(datei).toContain("You find out what is true and report it with where you found it.");
    expect(datei).toMatch(/\n--- pack researching-for-a-seat \(docs\/packs\/researching-for-a-seat\.md · [^)]+\) ---\n# Researching for a seat\n/);
    expect(datei).toContain("Label every outside source as primary");
    expect(fleets("checker").packs).toEqual(["clean-and-effective-code", "security-review-of-doors"]);
    // der Builder baut: er behält seine Werkzeuge
    expect(agentDateiText(fleets("builder"))).not.toContain("disallowedTools");
    expect(fleets("builder").beschreibung).not.toContain("fence");
    expect(unteragentDateien([r]).map((x) => x.pfad)).toEqual([".claude/agents/fleet-researcher.md"]);
  });
  test("der Block im Start nennt jede Rolle unter dem Namen, den das Agent-Werkzeug ruft, mit ihren Packs, und dass ein Fork statt dessen trägt, was der Sitz trägt", () => {
    const block = unteragentenBlock([fleets("researcher"), fleets("checker")]);
    expect(block).toContain("+ subagent fleet-researcher (role Researcher, built into Fleet; without Write and Edit, its Bash unfenced): + pack working-in-few-calls, + pack researching-for-a-seat");
    expect(block).toContain("+ subagent fleet-checker (role Checker, built into Fleet; without Write and Edit, its Bash unfenced): + pack clean-and-effective-code, + pack security-review-of-doors");
    expect(block.startsWith(UNTERAGENTEN_KOPF)).toBe(true);
    expect(UNTERAGENTEN_KOPF).toContain("a fork carries what you carry instead.");
    expect(unteragentenBlock([])).toBe("");
  });
});

describe("eine gebildete Rolle (Weg A′) und die Datengrenze", () => {
  test("ihr Text steht im vorgeladenen Skill, die Agent-Datei zeigt nur auf ihn", () => {
    const { agent } = unteragentAusStein(gebildet, "the session in slot 3", false, false);
    expect(agent.weg).toBe("skill");
    const [datei, skill] = unteragentDateien([agent]);
    expect(datei!.text).toContain(`skills:\n  - ${rolleSkillName("prufer")}\n---\n`);
    expect(datei!.text.split("\n---\n")[1]).not.toContain("You check the numbers");
    expect(skill!.pfad).toBe(".claude/skills/fleet-role-prufer/SKILL.md");
    expect(skill!.text).toStartWith("---\nname: fleet-role-prufer\ndescription: \"The start text and packs of your subagent prufer");
    expect(skill!.text).toContain("You check the numbers of a report.");
    expect(skill!.text).toContain("Every number carries its source.");
    expect(unteragentZeile(agent)).toContain("its text in the skill fleet-role-prufer");
  });
  test("ein persönlicher Pack geht in keine Rolle eines Sitzes, der nicht Anthropic ist, und fehlt mit Zeile; ein Claude-Sitz liest ihn", () => {
    const fremd = unteragentAusStein(gebildet, "x", false, true);
    expect(fremd.agent.packs).toEqual(["zahlen"]);
    expect(unteragentDateien([fremd.agent]).map((x) => x.text).join("\n")).not.toContain("4711");
    expect(fremd.weggelassen).toEqual(["− pack konto in subagent prufer: personal, not delivered to this seat's model"]);
    expect(unteragentAusStein(gebildet, "x", false, false).agent.packs).toEqual(["zahlen", "konto"]);
  });
});

describe("die Wahl an der Tür", () => {
  test("eine Liste verschiedener Rollen-Kennungen, höchstens acht; leer heißt keine", () => {
    expect(unteragentenWahl(["researcher"])).toEqual({ ok: true, wahl: ["researcher"] });
    expect(unteragentenWahl([])).toEqual({ ok: true, wahl: [] });
    for (const falsch of ["researcher", ["a", "a"], ["Gross"], ["../x"], Array.from({ length: 9 }, (_, i) => `r${i}`)])
      expect(unteragentenWahl(falsch).ok).toBe(false);
  });
});
