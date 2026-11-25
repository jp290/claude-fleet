// Befund F4 der Sicherheitsprüfung: eine Session öffnet über ihre Self-Tür keinen Sitz, der weiter ist als sie selbst
// (server/kind-weite.ts, docs/self-api.md §branches). Die Gegenprobe am laufenden Server steht in ohne-owner-token.test.ts.
import { describe, expect, test } from "bun:test";
import { agyMacOhneEngereWahl, kindNieWeiter, nurImZaun, spawnNieWeiter, type Oeffnerin } from "./kind-weite";

const AUTO: Oeffnerin = { harness: "claude", modus: "auto", permissions: null, rechte: null };
const ORCH: Oeffnerin = { ...AUTO, modus: "bypassPermissions" };
const CODEX = (sandbox: "read-only" | "workspace-write" | "danger-full-access", approval: "on-request" | "never"): Oeffnerin =>
  ({ harness: "codex", modus: null, permissions: { sandbox, approval }, rechte: null });
const OHNE_SANDBOX = { sandbox: "danger-full-access", approval: "never" };

describe("eine Öffnerin unter dem Klassifizierer", () => {
  test("öffnet kein Codex ohne Sandbox, auch nicht mit Codex' eigenem Standard", () => {
    for (const body of [{ branch: "b", harness: "codex", permissions: OHNE_SANDBOX }, { branch: "b", harness: "codex" },
      { branch: "b", harness: "codex", permissions: { sandbox: "read-only", approval: "on-request" } }]) {
      const r = kindNieWeiter(AUTO, body);
      expect(r.ok ? "geöffnet" : r.error).toContain("harness codex is not yours (claude)");
    }
  });
  test("öffnet keinen anderen Harness, auch keinen unbekannten — außer den gezäunten pi-zai- und pi-deepseek-Sitzen", () => {
    for (const harness of ["pi", "pi-unfenced", "pi-zai-unfenced", "container", "gibtsnicht"]) {
      const r = kindNieWeiter(AUTO, { branch: "b", harness });
      // am Mac sagt die Tür zuerst, dass ein ungezäunter pi dort nur an der Tür der Person startet
      expect(r.ok ? "geöffnet" : r.error).toMatch(new RegExp(`harness ${harness} (is not yours \\(claude\\)|runs another provider's model without Fleet's fence)`));
    }
  });
  // Owner 2026-10-29: ein Claude-Sitz darf einen GEZÄUNTEN pi-zai-Sitz öffnen (bwrap, nur sein Worktree beschreibbar)
  test("öffnet einen pi-zai-Sitz: ein ok, und der Body behält pi-zai (Modus auto wie ein unlesbarer Modus)", () => {
    for (const modus of ["auto", null] as const) {
      const r = kindNieWeiter({ ...AUTO, modus }, { branch: "b", goal: "g", harness: "pi-zai" });
      expect(r).toEqual({ ok: true, body: { branch: "b", goal: "g", harness: "pi-zai", rechte: null } });
    }
  });
  // Owner 2026-10-29 („[Zitat entfernt]“): pi-deepseek sitzt im selben Zaun wie pi-zai
  test("öffnet einen pi-deepseek-Sitz: ein ok, und der Body behält pi-deepseek", () => {
    for (const modus of ["auto", null] as const) {
      const r = kindNieWeiter({ ...AUTO, modus }, { branch: "b", goal: "g", harness: "pi-deepseek" });
      expect(r).toEqual({ ok: true, body: { branch: "b", goal: "g", harness: "pi-deepseek", rechte: null } });
    }
  });
  test("die Aufgaben-Türen (spawnNieWeiter) öffnen weiter kein pi-zai und kein pi-deepseek: die Ausnahme gilt der Branch-Tür", () => {
    expect(spawnNieWeiter(AUTO, { harness: "pi-zai" }).ok).toBe(false);
    expect(spawnNieWeiter(AUTO, { harness: "pi-deepseek" }).ok).toBe(false);
  });
  test("die Ausnahme gilt nur für die Claude-Öffnerin; Codex öffnet weder pi-zai noch pi-deepseek", () => {
    for (const o of [CODEX("danger-full-access", "on-request"), CODEX("workspace-write", "never"), CODEX("read-only", "on-request")]) {
      for (const harness of ["pi-zai", "pi-deepseek"]) {
        const r = kindNieWeiter(o, { branch: "b", harness });
        expect(r.ok ? "geöffnet" : r.error).toContain(`harness ${harness} is not yours (codex)`);
      }
    }
  });
  test("die Rechte des pi-zai-Kindes werden weiter verglichen: nicht freier als die der Öffnerin", () => {
    const bauen: Oeffnerin = { ...AUTO, rechte: { stufe: "bauen", an: [], aus: [] } };
    expect(kindNieWeiter(bauen, { branch: "b", harness: "pi-zai" })).toEqual({ ok: true, body: { branch: "b", harness: "pi-zai", rechte: bauen.rechte } });
    const r = kindNieWeiter(bauen, { branch: "b", harness: "pi-zai", rechte: { stufe: "landen" } });
    expect(r.ok ? "geöffnet" : r.error).toContain("more than yours");
    expect(kindNieWeiter(AUTO, { branch: "b", harness: "pi-zai", rechte: { stufe: "landen" } }).ok).toBe(false);
  });
  test("öffnet Claude Code wie bisher; ohne Angabe erbt das Kind ihren Harness und ihre (keine) Rechte", () => {
    expect(kindNieWeiter(AUTO, { branch: "b", goal: "g" })).toEqual({ ok: true, body: { branch: "b", goal: "g", harness: "claude", rechte: null } });
    expect(kindNieWeiter(AUTO, { branch: "b", harness: "claude" }).ok).toBe(true);
  });
  test("mit Rechten „bauen“: das Kind erbt sie, ohne Regeln (Landen dem Klassifizierer überlassen) oder mit „landen“ nicht", () => {
    const bauen: Oeffnerin = { ...AUTO, rechte: { stufe: "bauen", an: [], aus: [] } };
    expect(kindNieWeiter(bauen, { branch: "b" })).toEqual({ ok: true, body: { branch: "b", harness: "claude", rechte: bauen.rechte } });
    const ohne = kindNieWeiter(bauen, { branch: "b", rechte: null });
    expect(ohne.ok ? "geöffnet" : ohne.error).toContain("rechte give landen, deploy, verwerfen more than yours");
    expect(kindNieWeiter(bauen, { branch: "b", rechte: { stufe: "landen" } }).ok).toBe(false);
    expect(kindNieWeiter(bauen, { branch: "b", rechte: { stufe: "bauen", an: ["landen"] } }).ok).toBe(false);
    expect(kindNieWeiter(bauen, { branch: "b", rechte: { stufe: "lesen" } }).ok).toBe(true);
    expect(kindNieWeiter(bauen, { branch: "b", rechte: { stufe: "bauen", aus: ["dateien"] } }).ok).toBe(true);
  });
  test("ohne Rechte: ein Kind mit „landen“ (ohne Rückfrage) ist weiter, eins mit „lesen“ enger", () => {
    expect(kindNieWeiter(AUTO, { branch: "b", rechte: { stufe: "landen" } }).ok).toBe(false);
    expect(kindNieWeiter(AUTO, { branch: "b", rechte: { stufe: "deployen" } }).ok).toBe(false);
    expect(kindNieWeiter(AUTO, { branch: "b", rechte: { stufe: "lesen" } }).ok).toBe(true);
    expect(kindNieWeiter(AUTO, { branch: "b", rechte: { stufe: "bauen" } }).ok).toBe(true);
  });
  test("mit Rechten „lesen“: ein Kind ohne Rechte dürfte Dateien ändern", () => {
    const lesen: Oeffnerin = { ...AUTO, rechte: { stufe: "lesen", an: [], aus: [] } };
    expect(kindNieWeiter(lesen, { branch: "b", rechte: null }).ok).toBe(false);
  });
  test("unlesbare Rechte gehen unverändert weiter: openBoardBranch lehnt sie mit seinem eigenen Satz ab", () => {
    expect(kindNieWeiter(AUTO, { branch: "b", rechte: "alles" })).toEqual({ ok: true, body: { branch: "b", harness: "claude", rechte: "alles" } });
  });
});

describe("eine Codex-Öffnerin mit Sandbox", () => {
  test("öffnet kein weiteres Codex und kein Claude Code", () => {
    const ws = CODEX("workspace-write", "on-request");
    expect(kindNieWeiter(ws, { branch: "b", harness: "codex", permissions: OHNE_SANDBOX }).ok).toBe(false);
    expect(kindNieWeiter(ws, { branch: "b", harness: "codex", permissions: { sandbox: "workspace-write", approval: "never" } }).ok).toBe(false);
    expect(kindNieWeiter(ws, { branch: "b", harness: "claude" }).ok).toBe(false);
    expect(kindNieWeiter(CODEX("danger-full-access", "on-request"), { branch: "b", harness: "codex", permissions: OHNE_SANDBOX }).ok).toBe(false);
  });
  test("ohne Angabe erbt das Kind ihren Harness und ihre Schranken statt Codex' Standard danger-full-access/never", () => {
    expect(kindNieWeiter(CODEX("read-only", "on-request"), { branch: "b" }))
      .toEqual({ ok: true, body: { branch: "b", harness: "codex", permissions: { sandbox: "read-only", approval: "on-request" } } });
  });
  test("öffnet dieselben oder engere Schranken", () => {
    const ws = CODEX("workspace-write", "never");
    expect(kindNieWeiter(ws, { branch: "b", harness: "codex", permissions: { sandbox: "workspace-write", approval: "never" } }).ok).toBe(true);
    expect(kindNieWeiter(ws, { branch: "b", permissions: { sandbox: "read-only", approval: "on-request" } }).ok).toBe(true);
  });
  test("ohne lesbare eigene Schranken gilt die engste", () => {
    const kaputt: Oeffnerin = { harness: "codex", modus: null, permissions: null, rechte: null };
    expect(kindNieWeiter(kaputt, { branch: "b" }))
      .toEqual({ ok: true, body: { branch: "b", harness: "codex", permissions: { sandbox: "read-only", approval: "on-request" } } });
    expect(kindNieWeiter(kaputt, { branch: "b", permissions: { sandbox: "workspace-write", approval: "on-request" } }).ok).toBe(false);
  });
});

describe("eine Öffnerin ohne Schranke öffnet, was sie heute öffnet", () => {
  test("die Orchestratorin (bypassPermissions): Codex ohne Sandbox, Rechte, Body unverändert", () => {
    const body = { branch: "b", harness: "codex", permissions: OHNE_SANDBOX };
    expect(kindNieWeiter(ORCH, body)).toEqual({ ok: true, body });
    expect(kindNieWeiter(ORCH, { branch: "b" })).toEqual({ ok: true, body: { branch: "b" } });
    expect(kindNieWeiter(ORCH, { branch: "b", rechte: { stufe: "deployen" } }).ok).toBe(true);
  });
  test("Codex mit danger-full-access und never", () => {
    expect(kindNieWeiter(CODEX("danger-full-access", "never"), { branch: "b", harness: "claude" }).ok).toBe(true);
  });
  // Richtung, Grenzen: Modelle anderer Anbieter laufen nur auf dem Workhorse; am Mac startet einen ungezäunten pi nur die Person
  test("am Mac öffnet auch eine Öffnerin ohne Schranke keinen ungezäunten pi-Sitz; auf Linux und gezäunt wie bisher", () => {
    for (const o of [ORCH, CODEX("danger-full-access", "never")]) for (const harness of ["pi", "pi-unfenced", "pi-zai-unfenced"]) {
      const r = spawnNieWeiter(o, { branch: "b", harness }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain(`harness ${harness} runs another provider's model without Fleet's fence`);
      expect(spawnNieWeiter(o, { branch: "b", harness }, "linux").ok).toBe(true);
    }
    for (const harness of ["pi-zai", "pi-deepseek", "claude", "codex"]) expect(spawnNieWeiter(ORCH, { branch: "b", harness }, "darwin").ok).toBe(true);
  });
  test("ein pi-Sitz, den die Person am Mac öffnete, öffnet keinen zweiten, auch nicht ohne harness im Body", () => {
    for (const harness of ["pi", "pi-unfenced"]) {
      const o: Oeffnerin = { harness, modus: null, permissions: null, rechte: null };
      for (const body of [{}, { harness }, { harness: "" }]) expect(spawnNieWeiter(o, body, "darwin").ok).toBe(false);
      expect(spawnNieWeiter(o, {}, "linux")).toEqual({ ok: true, body: { harness } });
    }
  });
});

// so liest server.ts#oeffnerinOf einen agy-Sitz am Mac: er hat nur agys eigenen Auto-Modus, und der zählt als Claudes auto
const AGY: Oeffnerin = { harness: "agy", modus: "auto", permissions: null, rechte: null };

// Owner 2026-11-20: Neon läuft am Mac ohne Zaun. Dort ist agy der eigene agy der Person (server.ts#AGY_MAC_HARNESS), den nur
// ihre eigene Tür öffnet, wie einen ungezäunten pi; auf Linux bleibt agy gezäunt und die Ausnahme für Claude-Öffnerinnen steht.
describe("agy am Mac ist der eigene agy der Person", () => {
  // Owner 2026-11-22 (über Mein Agent): ein Claude-Sitz am Mac holt sich einen agy-Sitz dazu, mit keinem Recht, das er selbst nicht hat
  test("ein Claude-Sitz öffnet ihn, in auto wie in bypass, und der Body behält agy", () => {
    for (const o of [AUTO, ORCH]) {
      const r = kindNieWeiter(o, { branch: "b", goal: "g", harness: "agy" }, "darwin");
      expect(r.ok && r.body.harness).toBe("agy");
    }
  });
  test("ein Claude-Sitz in einem engeren Modus als agys auto öffnet ihn nicht: agy hat am Mac nur seinen eigenen", () => {
    for (const modus of ["manual", "default", "plan", "acceptEdits", "dontAsk", null]) {
      const r = kindNieWeiter({ ...AUTO, modus }, { branch: "b", harness: "agy" }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("starts in its own auto mode here, wider than yours");
      // auf Linux im Zaun wie bisher
      expect(kindNieWeiter({ ...AUTO, modus }, { branch: "b", harness: "agy" }, "linux").ok).toBe(true);
    }
  });
  test("an der Selbst-Tür kein agy, wo eine engere Wahl gälte: ein Modus unter auto, ein Sitz aus einer Position, ein fremder Agent", () => {
    const frei = { wahl: null, position: null, fremd: false, sitz: false };
    expect(agyMacOhneEngereWahl("agy", frei, "darwin")).toBeNull();
    for (const w of [{ wahl: "auto" }, { wahl: "bypassPermissions" }, { position: "auto" }])
      expect(agyMacOhneEngereWahl("agy", { ...frei, ...w }, "darwin")).toBeNull();
    for (const m of ["manual", "default", "plan", "acceptEdits", "dontAsk"]) {
      expect(agyMacOhneEngereWahl("agy", { ...frei, wahl: m }, "darwin")).toContain(`permissionMode ${m}`);
      expect(agyMacOhneEngereWahl("agy", { ...frei, position: m }, "darwin")).toContain(`permissionMode ${m}`);
    }
    for (const w of [{ fremd: true }, { sitz: true }])
      expect(agyMacOhneEngereWahl("agy", { ...frei, ...w }, "darwin")).toContain("brings its own mode");
    // nur agy am Mac: auf Linux und für jeden anderen Harness fragt diese Regel nichts
    expect(agyMacOhneEngereWahl("agy", { ...frei, wahl: "plan", fremd: true }, "linux")).toBeNull();
    for (const h of ["claude", "pi-zai", "codex", null])
      expect(agyMacOhneEngereWahl(h, { ...frei, wahl: "plan", fremd: true, sitz: true }, "darwin")).toBeNull();
  });
  test("seine Rechte bleiben gedeckelt: ein agy-Kind bekommt kein Recht, das die Claude-Öffnerin nicht hat", () => {
    // agy ändert in seinem Auto-Modus Dateien ohne Rückfrage: eine Öffnerin, die das nicht darf, öffnet keinen
    for (const rechte of [{ stufe: "lesen" as const, an: [], aus: [] }, { stufe: "landen" as const, an: [], aus: ["dateien"] }]) {
      const r = kindNieWeiter({ ...AUTO, rechte }, { branch: "b", harness: "agy" }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("you may not change files");
      expect(kindNieWeiter({ ...AUTO, rechte }, { branch: "b", harness: "agy" }, "linux").ok).toBe(true);
    }
    const bauen: Oeffnerin = { ...AUTO, rechte: { stufe: "bauen", an: [], aus: [] } };
    const weiter = kindNieWeiter(bauen, { branch: "b", harness: "agy", rechte: { stufe: "landen", an: [], aus: [] } }, "darwin");
    expect(weiter.ok ? "geöffnet" : weiter.error).toContain("more than yours");
    // ohne Angabe erbt es die Zusagen der Öffnerin
    expect(kindNieWeiter(bauen, { branch: "b", harness: "agy" }, "darwin"))
      .toEqual({ ok: true, body: { branch: "b", harness: "agy", rechte: bauen.rechte } });
    // ein Server-Recht, das die Öffnerin nicht hat, gibt auch die Orchestratorin keinem agy-Kind
    const r = kindNieWeiter(ORCH, { branch: "b", harness: "agy", rechte: { stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] } }, "darwin");
    expect(r.ok ? "geöffnet" : r.error).toContain("fleet.deploy");
  });
  test("keine andere Öffnerin öffnet ihn am Mac: nicht Codex ohne Sandbox, nicht ein gezäunter pi, und keine Aufgaben-Tür", () => {
    for (const o of [CODEX("danger-full-access", "never"), { ...AGY, harness: "pi-zai" }]) {
      const r = kindNieWeiter(o, { branch: "b", harness: "agy" }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("harness agy runs another provider's model without Fleet's fence");
    }
    // the task doors start no agy here, from no opener, an agy seat included: a lane carries no rights, and agy is no lane's
    for (const o of [ORCH, AUTO, CODEX("danger-full-access", "never"), AGY])
      for (const body of [{ branch: "b", harness: "agy" }, ...(o === AGY ? [{}, { harness: "claude" }] : [])])
        expect(spawnNieWeiter(o, body, "darwin").ok).toBe(false);
  });
  test("die übrigen ungezäunten Sitze am Mac bleiben der Person: kein Claude-Sitz öffnet pi, pi-unfenced oder pi-zai-unfenced", () => {
    for (const o of [AUTO, ORCH]) for (const harness of ["pi", "pi-unfenced", "pi-zai-unfenced", " AGY "]) {
      const r = kindNieWeiter(o, { branch: "b", harness }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("runs another provider's model without Fleet's fence");
    }
  });
  test("auf Linux öffnet eine Claude-Öffnerin den gezäunten agy wie bisher", () => {
    const r = kindNieWeiter(AUTO, { branch: "b", harness: "agy" }, "linux");
    expect(r.ok && r.body.harness).toBe("agy");
    expect(kindNieWeiter(ORCH, { branch: "b", harness: "agy" }, "linux").ok).toBe(true);
  });
});

// Owner 2026-11-22 (über Mein Agent): „[Zitat entfernt]“, nie in
// einem weiteren Modus als der öffnende Sitz und mit keinem Recht, das er nicht selbst hat. Den Modus des Claude-Kindes deckelt die Tür
// (modusNichtWeiter, modusDerOeffnung an AGY.modus); was er auf der Zeile ergibt, misst server/agy-oeffnet-sitze.test.ts.
describe("ein agy-Sitz am Mac öffnet Bausitze", () => {
  test("einen Claude-Sitz und einen weiteren agy-Sitz; ohne Harness im Body ist es agy, sein eigener", () => {
    for (const [body, harness] of [[{ harness: "claude" }, "claude"], [{ harness: "agy" }, "agy"], [{}, "agy"], [{ harness: "" }, "agy"]] as const) {
      const r = kindNieWeiter(AGY, { branch: "b", goal: "g", ...body }, "darwin");
      expect(r.ok && r.body.harness).toBe(harness);
    }
  });
  test("keinen anderen Harness: Codex, die gezäunten und die ungezäunten pi-Sitze antworten wie bisher, mit dem, was fehlt", () => {
    for (const harness of ["codex", "pi-zai", "pi-deepseek", "container", "gibtsnicht"]) {
      const r = kindNieWeiter(AGY, { branch: "b", harness }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain(`harness ${harness} is not yours (agy) — an agy seat on this Mac opens a Claude seat or an agy seat`);
    }
    for (const harness of ["pi", "pi-unfenced", "pi-zai-unfenced"]) {
      const r = kindNieWeiter(AGY, { branch: "b", harness }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("on this Mac only the person's own door starts it");
    }
  });
  test("ein Kind bekommt kein Recht, das der agy-Sitz nicht hat; ohne Angabe erbt es seine", () => {
    const bauen: Oeffnerin = { ...AGY, rechte: { stufe: "bauen", an: [], aus: [] } };
    for (const harness of ["claude", "agy"]) {
      // ein Schalter freier (landen ohne Rückfrage), ein Server-Recht nur durch den Owner, ein Server-Recht, das er nicht hat
      for (const [rechte, fehlt] of [[{ stufe: "landen", an: [], aus: [] }, "more than yours"],
        [{ stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] }, "fleet.deploy"],
        [{ stufe: "bauen", an: [], aus: [], recht: ["setup.save"] }, "rechte give setup.save more than yours"]] as const) {
        const r = kindNieWeiter(bauen, { branch: "b", harness, rechte }, "darwin");
        expect(r.ok ? "geöffnet" : r.error).toContain(fehlt);
      }
      expect(kindNieWeiter(bauen, { branch: "b", harness }, "darwin")).toEqual({ ok: true, body: { branch: "b", harness, rechte: bauen.rechte } });
    }
    // ohne festgehaltene Rechte entscheidet beim agy-Sitz niemand vorab: ein Claude-Kind bekommt auch dann keinen Befehl ohne Rückfrage
    const r = kindNieWeiter(AGY, { branch: "b", harness: "claude", rechte: { stufe: "bauen", an: ["landen"], aus: [] } }, "darwin");
    expect(r.ok ? "geöffnet" : r.error).toContain("rechte give landen more than yours");
    // ein agy-Sitz, dessen Rechte das Ändern von Dateien verbieten, holt sich keinen agy, der es in seinem Auto-Modus tut (heute hält
    // Fleet die Rechte jedes Nicht-Claude-Sitzes auf „bauen“ fest, session-rechte.ts#rechteFuerHarness: die Regel hält, falls sich das ändert)
    const leser = kindNieWeiter({ ...AGY, rechte: { stufe: "lesen", an: [], aus: [] } }, { branch: "b", harness: "agy" }, "darwin");
    expect(leser.ok ? "geöffnet" : leser.error).toContain("you may not change files");
  });
  test("ein ungezäunter pi-Sitz der Person öffnet wie bisher keinen, und ohne Harness im Body nennt die Antwort den Weg zum Workhorse", () => {
    for (const harness of ["pi", "pi-unfenced", "pi-zai-unfenced"]) {
      const r = kindNieWeiter({ ...AGY, harness, modus: null }, { branch: "b" }, "darwin");
      expect(r.ok ? "geöffnet" : r.error).toContain("only the person's own door starts it — open pi-zai on the Workhorse instead");
    }
  });
  test("hinter dem Zaun auf Linux wie bisher: ein agy-Sitz öffnet nur agy", () => {
    expect(kindNieWeiter(AGY, { branch: "b", harness: "agy" }, "linux").ok).toBe(true);
    const r = kindNieWeiter(AGY, { branch: "b", harness: "claude" }, "linux");
    expect(r.ok ? "geöffnet" : r.error).toContain("harness claude is not yours (agy)");
  });
});

describe("die Aufgaben-Türen fragen nur Harness und Codex-Schranken (eine Lane trägt keine Rechte)", () => {
  test("eine Claude-Öffnerin in auto: kein Codex, ihr Harness ergänzt, keine Rechte im Body", () => {
    expect(spawnNieWeiter(AUTO, { harness: "codex", permissions: OHNE_SANDBOX }).ok).toBe(false);
    expect(spawnNieWeiter(AUTO, { harness: "codex" }).ok).toBe(false);
    expect(spawnNieWeiter({ ...AUTO, rechte: { stufe: "lesen", an: [], aus: [] } }, { text: "t" }))
      .toEqual({ ok: true, body: { text: "t", harness: "claude" } });
  });
  test("eine Codex-Öffnerin in workspace-write: ohne Angabe ihre Schranken, weitere abgelehnt", () => {
    const ws = CODEX("workspace-write", "on-request");
    expect(spawnNieWeiter(ws, { model: "m" })).toEqual({ ok: true,
      body: { model: "m", harness: "codex", permissions: { sandbox: "workspace-write", approval: "on-request" } } });
    expect(spawnNieWeiter(ws, { harness: "codex", permissions: OHNE_SANDBOX }).ok).toBe(false);
  });
  test("die Orchestratorin: unverändert", () => {
    expect(spawnNieWeiter(ORCH, { harness: "codex" })).toEqual({ ok: true, body: { harness: "codex" } });
  });
});

// gezaeunter-sitz nennt nur gezäunte Harnesses: er spricht vom Zaun und erreicht den agy am Mac nicht, der ohne ihn läuft
describe("ein Pack für den Zaun", () => {
  test("nur für einen Sitz, der hier ohne Zaun läuft, und nur, wenn der Pack allein gezäunte Harnesses nennt", () => {
    const ZAUN = ["pi-zai", "pi-deepseek", "agy"];
    expect(nurImZaun(ZAUN, "agy", "darwin")).toBe(true);
    expect(nurImZaun(ZAUN, "agy", "linux")).toBe(false);
    expect(nurImZaun(ZAUN, "pi-zai", "darwin")).toBe(false);
    // ein Pack, der auch ungezäunte Harnesses nennt, spricht nicht vom Zaun
    expect(nurImZaun(["claude", "agy"], "agy", "darwin")).toBe(false);
    expect(nurImZaun(undefined, "agy", "darwin")).toBe(false);
    expect(nurImZaun([], "agy", "darwin")).toBe(false);
  });
});

describe("eine Öffnerin in einer Rolle öffnet keinen Sitz weiter als ihr eigenes Rollenbundel (Runde 2)", () => {
  const BUILDER_MIT_OPEN: Oeffnerin = {
    harness: "claude", modus: "auto", permissions: null,
    rechte: { stufe: "bauen", an: [], aus: [], recht: ["land.branch", "seat.open"] },
    rollen: ["generic"], rolle: { id: "builder", rechte: ["land.branch"] },
  };
  const LEAD: Oeffnerin = {
    harness: "claude", modus: "auto", permissions: null,
    rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open", "land.branch", "text.pack"] },
    rollen: ["generic"], rolle: { id: "lead", rechte: ["seat.open", "land.branch", "text.pack"] },
  };
  const LEAD_ROLLE = { id: "lead", rechte: ["seat.open", "land.branch", "text.pack"] as const };
  const BUILDER_ROLLE = { id: "builder", rechte: ["land.branch"] as const };

  test("builder + seat.open (ohne text.pack) darf kein Kind in Rolle lead öffnen, wohl aber builder", () => {
    const nein = kindNieWeiter(BUILDER_MIT_OPEN, { rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open", "land.branch", "text.pack"] } }, "linux", LEAD_ROLLE);
    expect(nein.ok ? "geöffnet" : nein.error).toContain("rechte give text.pack more than yours");
    expect(kindNieWeiter(BUILDER_MIT_OPEN, { rechte: { stufe: "bauen", an: [], aus: [], recht: ["land.branch"] } }, "linux", BUILDER_ROLLE).ok).toBe(true);
  });

  test("lead (ohne text.concept.annotation): rollenloses Kind erbt Schnitt (buendel none), explizit weiter bekommt 409 mit Ausweg; builder und sub-lead gehen durch", () => {
    const ohneRolle = kindNieWeiter(LEAD, { cwd: "/x" }, "linux", null);
    expect(ohneRolle.ok).toBe(true);
    if (ohneRolle.ok) expect(ohneRolle.body.rechte).toMatchObject({ buendel: "none", recht: ["seat.open", "land.branch", "text.pack"] });
    const nullRechte = kindNieWeiter(LEAD, { cwd: "/x", rechte: null }, "linux", null);
    expect(nullRechte.ok ? "geöffnet" : nullRechte.error).toContain("rechte give text.concept.annotation more than yours");
    expect(nullRechte.ok ? "geöffnet" : nullRechte.error).toContain("shelf role");
    expect(kindNieWeiter(LEAD, { rechte: { stufe: "bauen", an: [], aus: [], recht: ["land.branch"] } }, "linux", BUILDER_ROLLE).ok).toBe(true);
    expect(kindNieWeiter(LEAD, { rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open", "land.branch", "text.pack"] } }, "linux", LEAD_ROLLE).ok).toBe(true);
  });

  test("lead öffnet Konstellations-Position ohne eigene Rolle (ausSitz): Schnitt statt 409, ohne Owner-Zusagen, nie weiter als lead (auch in bypass oder auf pi-zai)", () => {
    // mitSitzWerten füllt rechte = { stufe, an, aus } (ohne recht, ohne buendel): ohne ausSitz 409, mit ausSitz buendel none + Rollenbundel
    const roh = { cwd: "/x", rechte: { stufe: "bauen", an: [], aus: [] } };
    expect(kindNieWeiter(LEAD, roh, "linux", null).ok).toBe(false);
    const ausSitz = kindNieWeiter(LEAD, roh, "linux", null, true);
    expect(ausSitz.ok).toBe(true);
    if (ausSitz.ok) expect(ausSitz.body.rechte).toEqual({ stufe: "bauen", an: [], aus: [], buendel: "none", recht: ["seat.open", "land.branch", "text.pack"] });
    // Extra Owner-Zusage am Lead (branch.passt) wandert nicht über das Rollenbundel in die Position
    const leadMitPasst: Oeffnerin = { ...LEAD, rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open", "land.branch", "text.pack", "branch.passt"] } };
    const ohneZusage = kindNieWeiter(leadMitPasst, roh, "linux", null, true);
    expect(ohneZusage.ok).toBe(true);
    if (ohneZusage.ok) expect((ohneZusage.body.rechte as { recht?: string[] })?.recht).toEqual(["seat.open", "land.branch", "text.pack"]);
    // Auch eine Leitung in bypass oder auf pi-zai gibt der Position kein text.concept.annotation mit
    for (const o of [{ ...LEAD, modus: "bypassPermissions" }, { ...LEAD, harness: "pi-zai" }]) {
      const r = kindNieWeiter(o, roh, "linux", null, true);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.body.rechte).toMatchObject({ buendel: "none", recht: ["seat.open", "land.branch", "text.pack"] });
    }
    // Weiteres Darf der Position (Schalter landen oder eigenes Recht fleet.deploy / text.concept.annotation) bleibt 409
    expect(kindNieWeiter(LEAD, { cwd: "/x", rechte: { stufe: "landen", an: [], aus: [] } }, "linux", null, true).ok).toBe(false);
    expect(kindNieWeiter(LEAD, { cwd: "/x", rechte: { stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] } }, "linux", null, true).ok).toBe(false);
    expect(kindNieWeiter(LEAD, { cwd: "/x", rechte: { stufe: "bauen", an: [], aus: [], recht: ["text.concept.annotation"] } }, "linux", null, true).ok).toBe(false);
  });
});
