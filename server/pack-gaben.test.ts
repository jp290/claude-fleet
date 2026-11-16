// DIE REGELN EINER GABE (server/pack-gaben.ts), rein: wer geben darf, an wen, was gilt, und wer sie zurücknimmt. Die Türen prüft server/pack-gaben-tuer.test.ts.
import { describe, expect, test } from "bun:test";
import { gabeAusText, gabeDerTuer, gabeDing, gabeGehoert, gabenFuerLinie, gabeText, gabeVerwehrt, geltendeGaben, nichtDeineGabe, type EmpfaengerLage, type GabeSitzLage, type GabeZeile } from "./pack-gaben";

const GEBER: GabeSitzLage = { slot: 3, linie: "linie-a", name: "the session in slot 3", orchestrator: false, fremd: false };
const B: EmpfaengerLage = { slot: 5, linie: "linie-b", name: "the session in slot 5", orchestrator: false, fremd: false, sitzOhneRolle: true, claude: true, anthropic: true, harness: "claude/default" };
const EIGEN = { herkunftLinie: "linie-a", personal: true };
const nein = (...a: Parameters<typeof gabeVerwehrt>) => gabeVerwehrt(...a)?.refusal ?? null;

describe("wer gibt", () => {
  test("die Linie, die den Pack schrieb, gibt ihn einem Claude-Sitz der Person", () => {
    expect(gabeVerwehrt("p", EIGEN, false, GEBER, B, 5)).toBeNull();
  });
  test("eine andere Linie nicht, und die Absage nennt den Sitz, dessen Linie ihn schrieb", () => {
    const w = gabeVerwehrt("p", { ...EIGEN, herkunftLinie: "linie-x" }, false, GEBER, B, 5, (l) => l === "linie-x" ? 9 : null);
    expect([w?.status, w?.refusal, w?.an]).toEqual([409, "not-your-line", { kind: "session", slot: 9 }]);
    expect(w?.error).toContain("slot 9");
    // ein Pack ohne Herkunft (von Hand) gehört keiner Linie
    expect(nein("p", { ...EIGEN, herkunftLinie: null }, false, GEBER, B, 5)).toBe("not-your-line");
  });
  test("die Orchestratorin gibt jeden eigenen Pack", () => {
    expect(gabeVerwehrt("p", { ...EIGEN, herkunftLinie: "linie-x" }, false, { ...GEBER, orchestrator: true }, B, 5)).toBeNull();
  });
  test("ein Sitz aus einer fremden Datei gibt nichts in die Starts der Person, auch seinen eigenen Pack nicht", () => {
    expect(nein("p", EIGEN, false, { ...GEBER, fremd: "datei" }, B, 5)).toBe("foreign-giver");
  });
  test("ein Pack des Registers und eine Id ohne Pack sind keine Gabe", () => {
    expect(nein("fleet-doors", null, true, GEBER, B, 5)).toBe("register-pack");
    expect(gabeVerwehrt("weg", null, false, GEBER, B, 5)?.status).toBe(404);
  });
});

describe("an wen", () => {
  test("ein Sitz eines anderen Anbieters bekommt einen persönlichen Pack nie", () => {
    for (const harness of ["pi/deepseek-v4", "codex/gpt-5.5"]) {
      const w = gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, claude: false, anthropic: false, harness }, 5);
      expect([w?.status, w?.refusal]).toEqual([409, "personal-text"]);
      expect(w?.error).toContain(harness);
    }
  });
  test("ein pi-Sitz auf Anthropic und ein Pack ohne Marke: ein Geschenk liest nur Claude Code, der Sitz leiht ihn selbst", () => {
    const w = gabeVerwehrt("p", { ...EIGEN, personal: false }, false, GEBER, { ...B, claude: false, harness: "pi/claude-sonnet-5-5" }, 5);
    expect([w?.refusal, w?.error.includes("GET /api/self/context/p")]).toEqual(["not-claude", true]);
  });
  test("ein Sitz aus einer fremden Datei bekommt nichts, und die Absage nennt, wer es kann", () => {
    const w = gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, fremd: "datei" }, 5);
    expect([w?.status, w?.refusal]).toEqual([409, "foreign-seat"]);
    expect(w?.error).toContain("the person gives it");
  });
  test("wem die Gabe nicht gehört, der erfährt nicht, wer sie gab: die Absage verweist an die Orchestratorin", () => {
    const w = nichtDeineGabe("p", 6);
    expect([w.status, w.refusal, w.an, w.error.includes("ask the Orchestratorin in slot 6")]).toEqual([409, "not-your-gift", { kind: "session", slot: 6 }, true]);
    expect(nichtDeineGabe("p", null).an).toBeUndefined();
  });
  test("das Kind eines Sitzes aus einer fremden Datei gibt nichts und bekommt nichts, und die Absage nennt die Öffnerin als Grund", () => {
    expect(nein("p", EIGEN, false, { ...GEBER, fremd: "oeffner" }, B, 5)).toBe("foreign-giver");
    const w = gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, fremd: "oeffner" }, 5);
    expect([w?.refusal, w?.error.includes("opened by a seat from a foreign setup file")]).toEqual(["foreign-seat", true]);
  });
  test("die eigene Linie, die Orchestratorin, eine Lane und ein leerer Slot sind keine Empfänger", () => {
    expect(nein("p", EIGEN, false, GEBER, { ...B, linie: "linie-a" }, 5)).toBe("own-line");
    expect(nein("p", EIGEN, false, GEBER, { ...B, orchestrator: true }, 5)).toBe("orchestrator");
    expect(nein("p", EIGEN, false, GEBER, { ...B, sitzOhneRolle: false }, 5)).toBe("standing-role");
    expect(gabeVerwehrt("p", EIGEN, false, GEBER, null, 5)?.status).toBe(404);
  });
  test("jede Absage ist ein Satz mit Grund und dem, der es stattdessen kann", () => {
    const faelle = [gabeVerwehrt("p", { ...EIGEN, herkunftLinie: "x" }, false, GEBER, B, 5), gabeVerwehrt("p", EIGEN, false, { ...GEBER, fremd: "datei" }, B, 5),
      gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, anthropic: false, claude: false, harness: "codex/gpt" }, 5), gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, fremd: "datei" }, 5),
      gabeVerwehrt("p", EIGEN, false, { ...GEBER, fremd: "oeffner" }, B, 5), gabeVerwehrt("p", EIGEN, false, GEBER, { ...B, fremd: "oeffner" }, 5)];
    for (const w of faelle) expect(w!.error.split(/[.!?](\s|$)/).filter((x) => x.trim()).length).toBe(1);
  });
});

describe("was gilt", () => {
  const an = { slot: 5, linie: "linie-b", name: "the session in slot 5" }, von = { slot: 3, linie: "linie-a", name: "the session in slot 3" };
  const texte = new Map<string, string>();
  const h = (t: string): string => { const k = `h${texte.size}`; texte.set(k, t); return k; };
  const zeile = (id: string, at: number, nachher: string | null, ding = gabeDing("linie-b", "p")): GabeZeile => ({ id, art: "gabe", ding, at, why: null, nachher });
  test("die letzte Zeile je Ding entscheidet: geben, zurücknehmen, wieder geben", () => {
    const t = h(gabeText({ pack: "p", an, von }));
    const lies = (hash: string | null) => hash === null ? null : texte.get(hash) ?? null;
    expect(geltendeGaben([zeile("1", 1, t)], lies).map((g) => g.change)).toEqual(["1"]);
    expect(geltendeGaben([zeile("1", 1, t), zeile("2", 2, null)], lies)).toEqual([]);
    expect(geltendeGaben([zeile("1", 1, t), zeile("2", 2, null), zeile("3", 3, t)], lies).map((g) => g.change)).toEqual(["3"]);
    // ein Text, der nicht zu seinem Ding passt, gilt nicht; eine Zeile einer anderen Art zählt nicht
    expect(geltendeGaben([zeile("4", 4, t, gabeDing("linie-c", "p"))], lies)).toEqual([]);
    expect(geltendeGaben([{ ...zeile("5", 5, t), art: "pack" }], lies)).toEqual([]);
  });
  test("die Linie liest ihre Gaben mit dem Geber als Autor; eine andere Linie nichts", () => {
    const g = [{ pack: "p", an, von, change: "1", at: 1, why: null }];
    expect(gabenFuerLinie(g, "linie-b")).toEqual({ packs: ["p"], autoren: { p: "the session in slot 3, a gift to your line (POST /api/self/gaben)" } });
    expect(gabenFuerLinie(g, "linie-c").packs).toEqual([]);
    expect(gabenFuerLinie(g, null).packs).toEqual([]);
  });
  test("ein Text ist eine Gabe nur ganz", () => {
    expect(gabeAusText(gabeText({ pack: "p", an, von }))).toEqual({ pack: "p", an, von });
    expect(gabeAusText('{"pack":"p"}')).toBeNull();
    expect(gabeAusText("kein json")).toBeNull();
  });
});

describe("die Tür und wer zurücknimmt", () => {
  test("der Body ist pack, an und why, sonst nichts", () => {
    expect(gabeDerTuer({ pack: "p", an: 5, why: "weil" })).toEqual({ ok: true, pack: "p", an: 5, why: "weil" });
    expect(gabeDerTuer({ pack: "p", an: 5, text: "x" }).ok).toBe(false);
    expect(gabeDerTuer({ pack: "P!", an: 5 }).ok).toBe(false);
    expect(gabeDerTuer({ pack: "p", an: "5" }).ok).toBe(false);
  });
  test("die gebende und die bekommende Linie und die Orchestratorin; sonst keiner", () => {
    const g = { an: { linie: "linie-b" }, von: { linie: "linie-a" } };
    expect([gabeGehoert(g, { linie: "linie-a", orchestrator: false }), gabeGehoert(g, { linie: "linie-b", orchestrator: false }),
      gabeGehoert(g, { linie: "linie-c", orchestrator: true }), gabeGehoert(g, { linie: "linie-c", orchestrator: false }), gabeGehoert(g, { linie: null, orchestrator: false })])
      .toEqual([true, true, true, false, false]);
  });
});
