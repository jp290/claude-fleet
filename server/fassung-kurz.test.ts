// DAS SETUP AUF EINEN BLICK (server/fassung-kurz.ts): `kurz` liest Harness, Modell, Effort, Modus und Packs aus den Teilen der Fassung,
// in den Formen, die ihre Bausteine schreiben, und nennt null, wo der Start nichts gewählt hat. Vier Sitze: die Orchestratorin, eine Lane,
// eine freie Session mit Packs (Fleets Bibliothek: wörtlich, als Skill, auf Ausleihe) und ein Sitz in einer Regalrolle ohne Effort.
import { describe, expect, test } from "bun:test";
import { baueFassung, fassungsHashVon, textAbschnitt, type FassungAbschnittEingang, type FassungEingang } from "./fassung";
import { baueKurz, kurzRolle, ROLLE_SATZ, type KurzLauf } from "./fassung-kurz";
import { REGAL_ROLLEN_IDS } from "./selbst-sitze";
import { leihZeile, packBlock } from "./sitz-wissen";
import { schwelleAbschnitt } from "./fassung-umfeld";
import { oeffnungsNachricht } from "./pack-moment";
import { join } from "node:path";

const wer = (modell: string, effort: string): FassungAbschnittEingang[] => [
  textAbschnitt("harness", "Slot.harness (Adapter)", "claude"),
  textAbschnitt("modell", "Slot.model bzw. Fleet-Standard", modell),
  textAbschnitt("effort", "Slot.effort", effort),
];
const schwelle = (basePct: number) => schwelleAbschnitt({ art: "session", basePct, capPct: basePct + 5, von: "fleet", envName: "FLEET_MIGRATE_PCT",
  aus: basePct > 0 ? null : "FLEET_MIGRATE_PCT is 0", wahl: "hint", hinweis: true });
const fassung = (o: Partial<FassungEingang>) => baueFassung({ slot: 3, anlass: "laufend", wer: wer("claude-opus-5-5[1m]", "high"), aufgabe: [],
  liest: [], darf: [textAbschnitt("modus", "server/session-start.ts#PERMISSION_MODE", "auto", false)], arbeitet: [schwelle(37)], ...o });
const lauf = (o: Partial<KurzLauf>): KurzLauf => ({ art: "frei", rolle: null, rechteMehr: 0, berichtetAn: null, effortLaeuft: null, ...o });

describe("kurz — the setup at a glance, from the Fassung's own parts", () => {
  test("the Orchestratorin: her packs are files under docs/packs/, her start file is none; she reports to the person and hands over at her threshold", () => {
    const f = fassung({
      darf: [textAbschnitt("modus", "server/session-start.ts#PERMISSION_MODE", "bypassPermissions", false)],
      liest: [
        textAbschnitt("rolle", "docs/start/orchestrator.md", "# Orchestrator\n\nYou are the agent …"),
        textAbschnitt("wissen", "docs/start/orchestrator-start.md", "# Start\n…"),
        textAbschnitt("wissen", "docs/packs/working-with-the-owner.md", "# Working with the owner\n\nRead this …"),
        textAbschnitt("wissen", "/repo/docs/packs/fleet-doors.md", "# Fleet's doors\n…"),
      ],
    });
    const k = baueKurz(f, lauf({ rolle: { id: "orchestrator", ...ROLLE_SATZ.orchestrator }, berichtetAn: { slot: null, name: "you" } }));
    expect(k).toEqual({ harness: "claude", modell: "claude-opus-5-5[1m]", effort: "high", effortLaeuft: null, modus: "bypassPermissions",
      rolle: { id: "orchestrator", name: "Orchestrator", satz: "leads the work in this repo and reports to you" }, rechteMehr: 0,
      packs: [{ id: "working-with-the-owner", titel: "Working with the owner", beleg: null }, { id: "fleet-doors", titel: "Fleet's doors", beleg: null }],
      berichtetAn: { slot: null, name: "you" }, ende: "hands over at 37 %" });
  });

  test("a lane: its packs are the lines of its context plan; it reports to its MAIN and ends with its land", () => {
    const anker = "\n\nContextPlan v2 anchors (fresh pointers; no source content is copied):\nBindend (hard):\n- lane-contract [hard] — always\n"
      + "  .fleet/vertraege/lane.md | # Lane\nHinweise (guidance):\n- made-with-love [guidance] — visible work\n  docs/packs/made-with-love.md | # Made with love";
    const f = fassung({ liest: [textAbschnitt("rolle", "server/rollenkarten.ts#LANE_ROLE_CARD", "--- ROLE --- Lane: …", false),
      textAbschnitt("wissen", "renderContextAnchorBlock(ContextPlan) aus laneContextDelivery", anker, false)] });
    const k = baueKurz(f, lauf({ art: "lane", rolle: { id: "lane", ...ROLLE_SATZ.lane }, berichtetAn: { slot: 4, name: "MAIN Leiste" }, effortLaeuft: "high" }));
    expect(k.packs).toEqual([{ id: "lane-contract", titel: null, beleg: null }, { id: "made-with-love", titel: null, beleg: null }]);
    expect(k.rolle?.name).toBe("Lane");
    expect(k.berichtetAn).toEqual({ slot: 4, name: "MAIN Leiste" });
    expect(k.ende).toBe("ends once its branch lands");
    expect(k.effortLaeuft).toBe("high");
  });

  test("a free session with packs: each of Fleet's library forms counts once, with its title and its proof; no role is not set", () => {
    const quelle = (pfad: string, anker: string) => `/repo/${pfad} · ${anker}`;
    const f = fassung({ liest: [
      textAbschnitt("wissen", "server/sitz-wissen.ts#renderSeatStart", "FLEET LIBRARY (server/sitz-wissen.ts): Fleet's knowledge for your seat."),
      { ...textAbschnitt("wissen", quelle("docs/packs/working-in-few-calls.md", "# Working in few calls"),
        packBlock({ id: "working-in-few-calls", sources: [{ path: "docs/packs/working-in-few-calls.md", anchor: "# Working in few calls" }], text: "# Working in few calls\n…" })), beleg: "proven" },
      { ...textAbschnitt("wissen", `/belegung/.claude/skills/made-with-love/SKILL.md\n${quelle("docs/packs/made-with-love.md", "# Made with love")}`,
        "- made-with-love: While you build something visible"), beleg: "unproven" },
      { ...textAbschnitt("wissen", quelle("docs/testinstanz.md", "## Accepting visible work"),
        leihZeile({ id: "testinstanz-abnahme", useWhen: "When you build", sources: [], text: null } as never)), beleg: "unproven" },
      // a subagent's line and the library head are no packs
      textAbschnitt("wissen", "server/unteragenten.ts#unteragentenBlock", "YOUR SUBAGENTS …"),
    ] });
    const k = baueKurz(f, lauf({ berichtetAn: { slot: null, name: "you" } }));
    expect(k.packs).toEqual([
      { id: "working-in-few-calls", titel: "Working in few calls", beleg: "proven" },
      { id: "made-with-love", titel: "Made with love", beleg: "unproven" },
      { id: "testinstanz-abnahme", titel: null, beleg: "unproven" },
    ]);
    expect(k.rolle).toBeNull();
    expect(k.ende).toBe("hands over at 37 %");
  });

  test("a seat in a shelf role without effort: effort is null, never guessed; its role's sentence is Fleet's own for the builder; it retires once its opener accepts", () => {
    const rolle = "FLEET ROLE (builder, author: built into Fleet) — Builder\n\nYou build one goal to done.\n\n+ pack clean-code (author: built into Fleet)\n# Clean code\n…";
    // the first message a seat's opener sends through the self door: its line, Fleet's opened-by-seat moment, the goal
    const erste = oeffnungsNachricht(join(import.meta.dir, ".."), "[opened by the session in slot 2 via POST /api/self/seats/open]", "Build the box.", "claude");
    const f = fassung({ wer: wer("kein Modell gewählt — es gilt deins aus den Claude-Code-Einstellungen", "kein Effort gesetzt"),
      aufgabe: [textAbschnitt("aufgabe", "Slot.pendingGoal", erste, false)],
      darf: [textAbschnitt("modus", "server/eigenes-setup.ts#eigenesSetup", "eigenes Setup — Fleet setzt keinen Berechtigungsmodus, es gilt deiner", false)],
      liest: [textAbschnitt("rolle", "server/selbst-sitze.ts (gebildete Rolle „builder“)", rolle, false)], arbeitet: [schwelle(0)] });
    const k = baueKurz(f, lauf({ art: "sitz", rolle: kurzRolle("generic", { id: "builder", name: "Builder" }), rechteMehr: 1, berichtetAn: { slot: 2, name: "Fleet-Lead" } }));
    expect(k).toMatchObject({ modell: null, effort: null, effortLaeuft: null, modus: null, rechteMehr: 1,
      rolle: { id: "builder", name: "Builder", satz: ROLLE_SATZ.builder!.satz },
      packs: [{ id: "clean-code", titel: null, beleg: null }], ende: "retires once its opener accepts the work" });
    // the same seat without an opener hears nothing of a retirement: its threshold is off, so it runs until it is closed
    expect(baueKurz(f, lauf({ art: "sitz", berichtetAn: { slot: null, name: "you" } })).ende).toBe("runs until you close it");
    // a seat with an opener whose start never carried the rule (no moment, no working-for-a-seat) is not told it retires on acceptance:
    // its Fassung's threshold says how it ends
    const ohne = fassung({ aufgabe: [], arbeitet: [schwelle(40)] });
    expect(baueKurz(ohne, lauf({ art: "sitz", berichtetAn: { slot: 1, name: "Orchestrator" } })).ende).toBe("hands over at 40 %");
  });

  test("a role's sentence speaks to the owner, never to the agent: fixed for Fleet's roles and every shelf role it brings; a self-formed role shows its name and no sentence", () => {
    // Fixrunde 1, point 1: a sentence cut from the start text („You build one goal to done: …“) addressed the agent and drifted with the shelf
    const zumAgenten = /^(you|your)\b|\byou (build|check|find|lead)\b/i;
    for (const id of [...REGAL_ROLLEN_IDS, "orchestrator", "program-main", "lane"]) {
      const r = ["orchestrator", "program-main", "lane"].includes(id) ? kurzRolle(id, null) : kurzRolle("generic", { id, name: id });
      expect({ id, satz: typeof r?.satz === "string" && r.satz.length > 0 && !zumAgenten.test(r.satz) }).toEqual({ id, satz: true });
    }
    // a builder renamed on its seat keeps the name it holds, and Fleet's sentence
    expect(kurzRolle("generic", { id: "builder", name: "Box-Bauer" })).toEqual({ id: "builder", name: "Box-Bauer", satz: ROLLE_SATZ.builder!.satz });
    // a role someone formed has no third-person summary: its name, no sentence, nothing guessed or cut at „e.g.“
    expect(kurzRolle("generic", { id: "kartograf", name: "Kartograf" })).toEqual({ id: "kartograf", name: "Kartograf", satz: null });
    expect(kurzRolle("generic", null)).toBeNull();
  });

  test("kurz stands beside the hash: the answer that carries it keeps the Fassung's hash", () => {
    const f = fassung({});
    expect(fassungsHashVon({ ...f, kurz: baueKurz(f, lauf({})) } as typeof f)).toBe(f.hash);
  });
});
