// MÄNGEL 414: ein Sitz auf einem Harness ohne Skill-Dateien (agy, codex) bekam in seinem Start „As skills: …“ und
// trotzdem keine Skill-Datei — der Pack, den die Zeile versprach, kam nie an. Jetzt trägt sein Start AUSLEIH-ZEILEN
// (leihZeile): je Pack seine useWhen-Beschreibung und seine Tür GET /api/self/context/<id>, und der Kopf nennt sie mit
// LEIH_OEFFNEN statt „As skills“. Claude Code und pi bleiben, wie sie sind (server/sitz-wissen.test.ts, -pi.test.ts).
import { describe, expect, test } from "bun:test";
import { LEIH_OEFFNEN, leihZeile, renderSeatStart, seatFassungAbschnitte, seatPacks, seatSkillFiles, startZeilen, weiseFuerHarness, weiseVonOrt,
  SKILL_OEFFNEN, SEAT_START_HEAD, type SeatKnowledge, type SkillOrt } from "./sitz-wissen";

const K: SeatKnowledge = { tree: "fleet", repoRoot: "/fleet", head: "c".repeat(40), packs: [
  { id: "who-it-is-for", useWhen: "Wenn du baust.", sources: [{ path: "docs/packs/who-it-is-for.md", anchor: "# Who it is for" }], text: "# Who it is for\n\nText." },
  { id: "running-fleet", useWhen: "Bevor du landest.", sources: [{ path: "docs/packs/running-fleet.md", anchor: "# Running Fleet" }], text: "# Running Fleet\n\nLanden." },
] };
const AGY: SkillOrt = { art: "agy" };
// nur ein Skill-Pack, keine Box: der Kopf allein wäre eine falsche Zusage, wenn er fehlte
const nurSkill: SeatKnowledge = { ...K, packs: [K.packs[1]!] };

describe("ein agy/codex-Sitz trägt seine Skill-Packs als Ausleih-Zeilen, nie als „As skills“", () => {
  test("der Weg je Harness: Claude Code als Skills, pi ohne Kopf-Nennung, agy und codex auf Ausleihe", () => {
    expect(weiseFuerHarness("claude")).toBe("skill");
    expect(weiseFuerHarness("claude-opus-5[1m]")).toBe("skill");
    expect(weiseFuerHarness("pi")).toBe("ohne");
    expect(weiseFuerHarness("pi-zai")).toBe("ohne");
    expect(weiseFuerHarness("agy")).toBe("leih");
    expect(weiseFuerHarness("codex")).toBe("leih");
    expect(weiseFuerHarness("container")).toBe("leih");
    expect(weiseFuerHarness(null)).toBe("skill"); // harnessOf fällt auf claude zurück, wie überall
    expect(weiseVonOrt({ art: "claude" })).toBe("skill");
    expect(weiseVonOrt({ art: "pi", agentDir: null })).toBe("ohne");
    expect(weiseVonOrt(AGY)).toBe("leih");
    expect(weiseVonOrt(null)).toBe("leih");
  });

  test("renderSeatStart „leih“: der Kopf sagt To borrow mit LEIH_OEFFNEN, die Zeilen nennen die Tür; „As skills“ nie", () => {
    const text = renderSeatStart(K, "leih");
    expect(text).toContain("--- who-it-is-for ("); // die Box bleibt wörtlich im Start, wie bei Claude
    expect(text).not.toContain("As skills");
    expect(text).toContain("To borrow: running-fleet. " + LEIH_OEFFNEN);
    expect(text).toContain(leihZeile(K.packs[1]!));
    expect(leihZeile(K.packs[1]!)).toBe("- running-fleet: Bevor du landest. — borrow it at GET /api/self/context/running-fleet.");
    // Claude Code bleibt exakt, wie er war; pi nennt weiter nichts im Kopf
    expect(renderSeatStart(K, "skill")).toContain(`As skills: running-fleet. ${SKILL_OEFFNEN}`);
    expect(renderSeatStart(K, "ohne")).not.toContain("As skills");
    expect(renderSeatStart(K, "ohne")).not.toContain("To borrow");
    expect(renderSeatStart(K, "ohne")).toContain("--- who-it-is-for (");
  });

  test("nur ein Skill-Pack, keine Box: „leih“ rendert Kopf und Zeile, „ohne“ bleibt leer", () => {
    expect(renderSeatStart(nurSkill, "leih")).toBe(`${SEAT_START_HEAD} To borrow: running-fleet. ${LEIH_OEFFNEN}\n\n${leihZeile(nurSkill.packs[0]!)}`);
    expect(renderSeatStart(nurSkill, "ohne")).toBe("");
    expect(renderSeatStart({ ...K, packs: [] }, "leih")).toBe("");
  });

  test("seatPacks und die + Zeilen einer Tür lesen denselben Weg: auf Ausleihe mit Tür, sonst als Skill", () => {
    expect(seatPacks(K, "leih")).toEqual({ box: ["who-it-is-for"], skills: ["running-fleet"], skillListe: leihZeile(K.packs[1]!) });
    expect(seatPacks(K, "skill").skillListe).toBe("- running-fleet: Bevor du landest.");
    // "ohne" ist nur des Kopfs Wille (pi listet seine Skills selbst): die Packs trägt pi weiter, und der Plan
    // (der Gründungsplan liest seatPacks) zeigt sie ihm weiter, mit denselben Bytes wie auf main (Runde 2, BLOCKER)
    expect(seatPacks(K, "ohne")).toEqual(seatPacks(K, "skill"));
    expect(startZeilen(K, null, "leih")).toEqual(["+ pack who-it-is-for · in the start",
      `+ pack running-fleet · on borrow (GET /api/self/context/running-fleet)`]);
    expect(startZeilen(K)).toContain("+ pack running-fleet · as a skill");
    expect(startZeilen(K, null, "ohne")).toContain("+ pack running-fleet · as a skill"); // pi liest die Datei wirklich
    expect(startZeilen(K, null, "leih")).not.toContain("as a skill");
  });

  test("agy bekommt keine Skill-Datei; die Fassung zeigt ihm die Ausleih-Zeilen statt Skills; codex bleibt beim Ausleihsatz", () => {
    expect(seatSkillFiles(K, AGY)).toEqual([]);
    expect(seatSkillFiles(K)).not.toEqual([]); // Claude Code unverändert
    const fassung = seatFassungAbschnitte(K, false, null, undefined, AGY);
    const text = fassung.map((x) => x.text ?? "").join("\n");
    expect(text).toContain("--- who-it-is-for (");
    expect(text).toContain(leihZeile(K.packs[1]!));
    expect(text).not.toContain("- running-fleet: Bevor du landest.\n"); // keine Skill-Zeile ohne Tür
    expect(text).not.toContain("SKILL.md");
    const leih = fassung.find((x) => x.text === leihZeile(K.packs[1]!));
    expect(leih?.grund).toContain("auf Ausleihe");
    expect(leih?.grund).toContain("GET /api/self/context/running-fleet");
    expect(fassung.find((x) => x.text?.startsWith(SEAT_START_HEAD))?.text).toContain("To borrow: running-fleet.");
    // codex (skillOrt null, kein Claude): derselbe Ausleih-Satz der Fassung wie vorher (unknown, der Satz im Grund), die Steine der Vorgängerin im Brief
    const codex = seatFassungAbschnitte(K, false, null, undefined, null);
    expect(codex.map((x) => x.grund ?? "").join("\n")).toContain("liest weder Start-Block noch Skills");
    expect(codex.map((x) => x.text ?? "").join("\n")).not.toContain(leihZeile(K.packs[1]!));
    // und die Skills bleiben pi'ene Sache: ihre Zeile mit dem Pfad im Agent-Verzeichnis (server/sitz-wissen-pi.test.ts)
    const pi = seatFassungAbschnitte(K, false, null, undefined, { art: "pi", agentDir: "/pi-agent" });
    expect(pi.find((x) => x.text === "- running-fleet: Bevor du landest.")?.grund).toContain("Skill");
    expect(pi.map((x) => x.text ?? "").join("\n")).not.toContain("To borrow");
  });
});
