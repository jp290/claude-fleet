import { describe, expect, test } from "bun:test";
import type { Wahl } from "./start-wahl";
import { RECHT_IDS } from "../session-rechte";
import { abweichungen, dreier, erbetenWorte, fragtErstWahl, gleich, gespeichertSatz, modusWort, normal, packWort, hashWort, dateiHash, ohneWahl, packsAktiv, schaltePack, speicherBody, tuer, vorschau, wahlAus, wahlenVon, zweckHaelt, ZWECK_ERST_SPEICHERN, rechteGegeben } from "./start-wahl";

describe("the choices of the start window, read by the doors", () => {
  test("normal sends nothing: the session starts like claude by hand", () => {
    expect(vorschau(normal())).toEqual({});
    expect(tuer(normal())).toEqual({});
    expect(abweichungen(normal())).toEqual([]);
  });
  test("your rules off goes to both doors as weglassen claudeMd and rules", () => {
    const w = { ...normal(), eigeneRegeln: false };
    expect(tuer(w)).toEqual({ weglassen: { claudeMd: true, rules: true } });
    expect(vorschau(w)).toEqual({ weglassen: JSON.stringify({ claudeMd: true, rules: true }) });
    expect(abweichungen(w)).toEqual([{ id: "rules", zeichen: "−", wort: "Your rules left out" }]);
  });
  test("its own notebook goes only with a branch of its own; the preview never asks for it", () => {
    const ohne = { ...normal(), notizbuch: true }, mit = { ...ohne, branch: "fix-hud" };
    expect(tuer(ohne)).toEqual({});
    expect(tuer(mit)).toEqual({ notizbuch: "branch" });
    expect(vorschau(mit)).toEqual({});
    expect(abweichungen(mit).map((d) => d.id)).toEqual(["branch", "notebook"]);
  });
  test("rights, guides, mode and the first task go with the start; the task is its goal", () => {
    const w = { ...normal(), rechte: "bauen" as const, bibliothek: true, permissionMode: "plan", aufgabe: "  Fix the HUD.  " };
    expect(tuer(w)).toEqual({ permissionMode: "plan", rechte: { stufe: "bauen", an: [], aus: [] }, bibliothek: true, goal: "Fix the HUD." });
    expect(abweichungen(w).map((d) => `${d.zeichen} ${d.wort}`)).toEqual(["~ Asks you: Only plans", "+ First task", "+ Fleet's library", "+ Rights: Builds"]);
  });
  test("Plan first goes as the plan mode and comes back as Plan first, Asks you untouched", () => {
    const w = { ...normal(), planFirst: true };
    expect(tuer(w)).toEqual({ permissionMode: "plan" });
    expect(vorschau(w)).toEqual({ permissionMode: "plan" });
    expect(abweichungen(w)).toEqual([{ id: "plan", zeichen: "+", wort: "Plan first" }]);
    expect(wahlAus(wahlenVon(w)).wahl).toEqual(w);
  });
  test("a server left out at Connectors goes to both doors as weglassen.mcp and comes back from a saved agent", () => {
    const w = { ...normal(), mcpAus: ["claude_ai_Gmail", "plugin_playwright_playwright"] };
    expect(tuer(w)).toEqual({ weglassen: { mcp: ["claude_ai_Gmail", "plugin_playwright_playwright"] } });
    expect(vorschau(w)).toEqual({ weglassen: JSON.stringify({ mcp: ["claude_ai_Gmail", "plugin_playwright_playwright"] }) });
    expect(abweichungen(w)).toEqual([{ id: "connectors", zeichen: "−", wort: "Connectors: 2 left out" }]);
    const zurueck = wahlAus(wahlenVon(w));
    expect(zurueck.fremd).toEqual([]);
    expect(zurueck.wahl).toEqual(w);
  });
});

describe("a saved agent and the window's choice", () => {
  test("what the window sets comes back unchanged from the agent's fields", () => {
    const w = { ...normal(), model: "claude-sonnet-5-5", permissionMode: "acceptEdits", eigeneRegeln: false, hooks: false, pluginsAus: ["figma"],
      rechte: "bauen" as const, bibliothek: true, notizbuch: true, schwelle: 45, tools: ["Read", "Edit"] };
    const f = wahlenVon(w);
    expect(f).toEqual({ model: "claude-sonnet-5-5", permissionMode: "acceptEdits", weglassen: { claudeMd: true, rules: true, hooks: true, plugins: ["figma"] },
      tools: ["Read", "Edit"], notizbuch: "branch", rechte: { stufe: "bauen", an: [], aus: [] }, bibliothek: true, schwelle: 45 });
    expect(wahlAus(f)).toEqual({ wahl: w, fremd: [] });
  });
  test("a role, a profile or a weglassen shape the window cannot show: the agent starts whole", () => {
    expect(wahlAus({ rolle: "orchestratorin" }).fremd).toEqual(["rolle"]);
    expect(wahlAus({ harness: "pi", model: "deepseek-flash" }).fremd).toEqual([]);
    expect(wahlAus({ weglassen: { claudeMd: true } }).fremd).toEqual(["weglassen"]);
    expect(wahlAus({ harness: "claude" }).fremd).toEqual([]);
  });
  test("the first task and the branch never belong to the agent: with them it is still the same agent", () => {
    expect(wahlenVon({ ...normal(), aufgabe: "Fix it.", branch: "fix" })).toEqual({});
    expect(gleich(normal(), { ...normal(), aufgabe: "Fix it.", branch: "fix" })).toBe(true);
    expect(gleich(normal(), { ...normal(), hooks: false })).toBe(false);
  });
});

describe("the harness the window offers (GET /api/harnesses)", () => {
  test("another harness goes to the preview and to the start with its own model and effort", () => {
    const w = { ...normal(), harness: "pi-deepseek", model: "deepseek-v4-pro", effort: "high" };
    expect(vorschau(w)).toEqual({ harness: "pi-deepseek", model: "deepseek-v4-pro", effort: "high" });
    expect(dreier(w)).toEqual({ harness: "pi-deepseek", model: "deepseek-v4-pro", effort: "high" });
    expect(abweichungen(w, (x) => x)).toEqual([{ id: "harness", zeichen: "~", wort: "Harness: Pi-deepseek" },
      { id: "model", zeichen: "~", wort: "Model: deepseek-v4-pro, high effort" }]);
  });
  test("Claude Code is the empty choice, at the door and in a saved agent", () => {
    expect(vorschau({ ...normal(), harness: "claude" })).toEqual({});
    expect(dreier({ ...normal(), harness: "claude" })).toEqual({});
    expect(wahlAus({ harness: "claude" }).wahl.harness).toBeNull();
    expect(wahlenVon({ ...normal(), harness: "claude" })).toEqual({});
  });
  test("a saved agent's harness comes back as the window's own choice, unchanged", () => {
    const w = { ...normal(), harness: "pi-deepseek", model: "deepseek-flash", effort: "low" };
    expect(wahlenVon(w)).toEqual({ harness: "pi-deepseek", model: "deepseek-flash", effort: "low" });
    expect(wahlAus(wahlenVon(w))).toEqual({ wahl: w, fremd: [] });
    expect(gleich(w, { ...normal(), harness: "pi-deepseek", model: "deepseek-flash", effort: "low" })).toBe(true);
    expect(gleich(w, normal())).toBe(false);
  });
});

// EACH CONTEXT PACK A STONE OF ITS OWN (owner 25.10.): no choice gives what the place gives; a list is exactly these packs, at both doors
describe("context packs one by one", () => {
  test("no choice sends nothing; a list goes as bibliothek, and an empty one switches the library off", () => {
    expect(tuer(normal()).bibliothek).toBeUndefined();
    expect(tuer({ ...normal(), packs: ["who-it-is-for", "mein-agent"] }).bibliothek).toEqual(["who-it-is-for", "mein-agent"]);
    expect(vorschau({ ...normal(), packs: ["who-it-is-for", "mein-agent"] }).bibliothek).toBe("who-it-is-for,mein-agent");
    expect(tuer({ ...normal(), packs: [] }).bibliothek).toBe(false);
    expect(vorschau({ ...normal(), packs: [] }).bibliothek).toBe("false");
  });
  test("what differs is counted against the place: a pack switched on is +, one of the place's switched off is −", () => {
    const ort = { standard: ["who-it-is-for", "working-in-few-calls"], wort: (id: string) => id === "who-it-is-for" ? "Who it is for" : id };
    expect(abweichungen({ ...normal(), packs: ["who-it-is-for", "working-in-few-calls"] }, undefined, ort)).toEqual([]);
    expect(abweichungen({ ...normal(), packs: ["working-in-few-calls", "mein-agent"] }, undefined, ort).map((d) => `${d.zeichen} ${d.wort}`))
      .toEqual(["+ Context pack: mein-agent", "− Context pack: Who it is for"]);
    expect(abweichungen({ ...normal(), packs: ["mein-agent"] }).map((d) => [d.id, d.zeichen])).toEqual([["pack:mein-agent", "+"]]);
  });
  test("an agent saved with its packs comes back with them, as the window's own choice", () => {
    const w = { ...normal(), packs: ["who-it-is-for", "mein-agent"] };
    expect(wahlenVon(w)).toEqual({ bibliothek: ["who-it-is-for", "mein-agent"] });
    expect(wahlAus(wahlenVon(w))).toEqual({ wahl: w, fremd: [] });
    expect(wahlAus(wahlenVon({ ...normal(), packs: [] }))).toEqual({ wahl: { ...normal(), packs: [] }, fremd: [] });
  });
});

// WHAT THE WINDOW SHOWS ON IS WHAT THE START GETS (owner 25.10.: „[Zitat entfernt]“): the place's
// packs without a choice, and a variant (seat-choice, `statt`) never beside the one it replaces, as the server drops it
describe("the packs a start gets, switch by switch", () => {
  const ort = ["who-it-is-for", "no-longer-humans-gentle"], katalog = [{ id: "who-it-is-for" }, { id: "no-longer-humans-gentle" },
    { id: "no-longer-humans-hard", statt: "no-longer-humans-gentle" }], reihe = katalog.map((p) => p.id);
  test("without a choice the place's packs; the library whole for an agent saved before 25.10.; none where the place gives none", () => {
    expect(packsAktiv(normal(), ort, ort, katalog)).toEqual(ort);
    expect(packsAktiv({ ...normal(), bibliothek: true }, [], ort, katalog)).toEqual(ort);
    expect(packsAktiv(normal(), [], ort, katalog)).toEqual([]);
  });
  test("a variant switched on takes the other's place, switched off gives it back, and that is normal again", () => {
    const w = normal();
    schaltePack(w, "no-longer-humans-hard", ort, ort, katalog, reihe);
    expect(packsAktiv(w, ort, ort, katalog)).toEqual(["who-it-is-for", "no-longer-humans-hard"]);
    expect(tuer(w).bibliothek).toEqual(["who-it-is-for", "no-longer-humans-hard"]);
    schaltePack(w, "no-longer-humans-gentle", ort, ort, katalog, reihe);
    expect(packsAktiv(w, ort, ort, katalog)).toEqual(["who-it-is-for", "no-longer-humans-gentle"]);
    expect(w.packs).toBeNull();
    schaltePack(w, "no-longer-humans-hard", ort, ort, katalog, reihe);
    schaltePack(w, "no-longer-humans-hard", ort, ort, katalog, reihe);
    expect(w.packs).toBeNull();
  });
  test("an own setup: on is exactly the chosen ones, off again is no choice", () => {
    const w = normal();
    schaltePack(w, "who-it-is-for", [], ort, katalog, reihe);
    expect(packsAktiv(w, [], ort, katalog)).toEqual(["who-it-is-for"]);
    schaltePack(w, "who-it-is-for", [], ort, katalog, reihe);
    expect(w.packs).toBeNull();
  });
});

// W3 Auftrag 21, Queue ae423df4: „Asks you“ ohne Wahl nennt den Modus, den der Startbrief nennt. Ein Sitz im eigenen Setup ohne Einstellung
// startet in Claude Codes Voreinstellung auto, und das Fenster sagte „Before changes · your setting“, weil es ohne einen Modusnamen Manual annahm.
describe("Asks you ohne Wahl", () => {
  test("der Modus des Startbriefs mit „your setting“; nennt er keinen, nur „Your setting“, nie ein angenommenes Manual", () => {
    expect(["auto", "acceptEdits", "manual", null, "eigenes Setup — Fleet setzt keinen Berechtigungsmodus, es gilt deiner"].map((m) => ohneWahl(m).label))
      .toEqual(["On its own · your setting", "Before commands · your setting", "Before changes · your setting", "Your setting", "Your setting"]);
  });
});

// Stück 5 Punkt 2: ein gespeicherter Agent mit Zweck ist im Fenster nicht mehr gehalten, auch nicht als Kopie
describe("ein Agent mit eigenem Zweck", () => {
  const zweck = { titel: "Reviewer", text: "Answer in three sentences.", profil: "reviewer" };
  test("seine Wahlen sind keine fremden: der Zweck steht nicht unter dem, was das Fenster nicht setzen kann", () => {
    expect(wahlAus({ model: "claude-sonnet-5-5", effort: "high" }).fremd).toEqual([]);
  });
  test("Speichern schickt den Zweck mit, sonst verliert die Kopie ihn", () => {
    const w = { ...normal(), model: "claude-sonnet-5-5" };
    expect(speicherBody("copy", w, zweck)).toEqual({ name: "copy", wahlen: { model: "claude-sonnet-5-5" }, agentMd: zweck });
    expect(speicherBody("copy", w, null)).toEqual({ name: "copy", wahlen: { model: "claude-sonnet-5-5" } });
  });
  test("ein Start mit geänderter, ungespeicherter Wahl wartet aufs Speichern; ohne Zweck oder unverändert nicht", () => {
    expect(zweckHaelt(zweck, false)).toBe(ZWECK_ERST_SPEICHERN);
    expect(zweckHaelt(zweck, true)).toBeNull();
    expect(zweckHaelt(null, false)).toBeNull();
  });
});

describe("eine Datei bittet, sie gibt nichts", () => {
  test("die erbetenen Rechte stehen in Worten, nicht als Kennungen", () => {
    expect(erbetenWorte({ stufe: "bauen", an: [], aus: [], recht: ["overview.fleet", "setup.save"] })).toEqual(["see every seat that runs in Fleet", "save an agent as its own setup"]);
    expect(erbetenWorte({ stufe: "landen", an: [], aus: [] })).toEqual(["may land"]);
    expect(erbetenWorte(undefined)).toEqual([]);
  });
  test("ein Agent aus einer fremden Datei zeigt manual, wo die Datei weiter geht als manual (auto, acceptEdits, dontAsk) oder schweigt; ein engerer Modus bleibt", () => {
    const a = normal(), b = { ...normal(), permissionMode: "auto" }, c = { ...normal(), permissionMode: "acceptEdits" }, d = normal();
    expect([fragtErstWahl(a, true), a.permissionMode]).toEqual([true, "manual"]);
    expect([fragtErstWahl(b, true), b.permissionMode]).toEqual([true, "manual"]);
    expect([fragtErstWahl(c, true), c.permissionMode]).toEqual([true, "manual"]);
    const e = { ...normal(), permissionMode: "plan" };
    expect([fragtErstWahl(e, true), e.permissionMode]).toEqual([false, "plan"]);
    expect([fragtErstWahl(d, false), d.permissionMode]).toEqual([false, null]);
  });
  test("D5: die Vorschau nennt, was der Agent tun wird, nicht was die Datei will: weiter als manual heißt manual", () => {
    expect(modusWort("acceptEdits")).toBe("the file names acceptEdits; it starts in manual until you change that");
    expect(modusWort("plan")).toBe("starts in plan");
  });
  test("die Zeile unter einem Pack nennt, wohin er geht", () => {
    expect(packWort({ reist: false, marke: "unmarked", quelle: "own" })).toContain("stays home until you free it");
    expect(packWort({ reist: true, marke: "shared", quelle: "own" })).toBe("travels with its text");
    // K4, 5.11.: a pack that came with an imported file isn't from Fleet's library
    expect(packWort({ reist: true, marke: "shared", quelle: "carried" })).toBe("came with a file you imported, travels with its text");
  });
  test("die Hash-Zeile beim Teilen sagt wie die Import-Vorschau, wofür der Hash gut ist; ohne Hash in der Datei keine Zeile", () => {
    const h = "0123456789abcdef".repeat(4);
    expect(hashWort(h)).toBe("setup hash 0123456789ab — the same hash in another Fleet means the same setup");
    expect(dateiHash({ setupHash: h, name: "x" })).toBe(h);
    expect(dateiHash({ name: "x" })).toBeNull();
    expect(dateiHash(null)).toBeNull();
  });
});

// Stück 6, Rechte im Start-Brief: was die Person auf der Seite gegeben hat, steht im Chip der Rechte, in Worten und ohne Kennung, und geht mit jedem Speichern und Start mit
describe("the rights an agent was given", () => {
  const gegeben = { rechte: { stufe: "bauen", an: [], aus: [], recht: ["setup.save", "overview.fleet"] } };
  test("the rights entry names the level and then each right in words, never an id", () => {
    const { wahl } = wahlAus(gegeben);
    const wort = abweichungen(wahl).find((d) => d.id === "rights")?.wort;
    expect(wort).toBe("Rights: Builds · save an agent as its own setup · see every seat that runs in Fleet");
    expect(wort).not.toContain("setup.save");
  });
  test("an agent given a level only reads as before: the level alone", () => {
    const nur = wahlAus({ rechte: { stufe: "bauen", an: [], aus: [] } }).wahl;
    expect(nur.recht).toEqual([]);
    expect(abweichungen(nur).map((d) => d.wort)).toEqual(["Rights: Builds"]);
    expect(abweichungen(normal())).toEqual([]);
  });
  // D-A: a change of the model must not take the rights the person gave
  test("a save after a change of the model keeps the rights: the body carries the level and the single rights", () => {
    const { wahl } = wahlAus(gegeben);
    wahl.model = "claude-sonnet-5-5";
    const body = speicherBody("Der Bot", wahl, null) as { wahlen: Record<string, any> };
    expect(body.wahlen.model).toBe("claude-sonnet-5-5");
    expect(body.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [], recht: ["setup.save", "overview.fleet"] });
  });
  test("a start with an unsaved change sends the same rights to the preview and to the door, and the line says what starts", () => {
    const { wahl } = wahlAus(gegeben);
    wahl.effort = "high";
    expect(tuer(wahl).rechte).toEqual({ stufe: "bauen", an: [], aus: [], recht: ["setup.save", "overview.fleet"] });
    expect(JSON.parse(vorschau(wahl).rechte!)).toEqual({ stufe: "bauen", an: [], aus: [], recht: ["setup.save", "overview.fleet"] });
    expect(abweichungen(wahl).find((d) => d.id === "rights")?.wort).toContain("save an agent as its own setup");
  });
  test("a change of the level keeps the single rights; the agent as saved is what a change is compared with", () => {
    const { wahl } = wahlAus(gegeben);
    const basis = structuredClone(wahl);
    wahl.rechte = "lesen";
    expect(tuer(wahl).rechte).toEqual({ stufe: "lesen", an: [], aus: [], recht: ["setup.save", "overview.fleet"] });
    expect(gleich(wahl, basis)).toBe(false);
    expect(gleich(basis, wahlAus(gegeben).wahl)).toBe(true);
    expect(gleich(basis, wahlAus({ rechte: { stufe: "bauen" } }).wahl)).toBe(false);
  });
  // D-B: one source for the words of the rights
  test("every right has its words, so no line or request shows a raw id", () => {
    for (const id of RECHT_IDS) {
      const w = erbetenWorte({ recht: [id] });
      expect([id, w.length, w[0] !== id && /\s/.test(w[0] ?? "")]).toEqual([id, 1, true]);
    }
  });
  // Zeile 309: Give these rights never silently resets an unsaved level choice
  test("giving the asked rights keeps a level the person chose and did not save", () => {
    const wahl: Wahl = { ...normal(), rechte: "landen", recht: [] };
    const basis: Wahl = { ...normal(), rechte: null, recht: [] };
    rechteGegeben(wahl, basis, { rechte: "bauen", recht: ["setup.save"] });
    expect(wahl.rechte).toBe("landen");          // theirs stays
    expect(wahl.recht).toEqual(["setup.save"]);   // the named rights arrive
    expect(basis.rechte).toBe("bauen");           // the saved agent carries them whole
    expect(basis.recht).toEqual(["setup.save"]);
  });
  test("where the person never touched the level, it follows the grant", () => {
    const wahl: Wahl = { ...normal(), rechte: null, recht: [] };
    const basis: Wahl = structuredClone(wahl);
    rechteGegeben(wahl, basis, { rechte: "bauen", recht: ["setup.save", "overview.fleet"] });
    expect(wahl.rechte).toBe("bauen");
    expect(abweichungen(wahl).find((d) => d.id === "rights")?.wort).toContain("Builds");
  });
  // Zeile 309-recht: the same rule for the list of single rights — an unsaved list stays, an untouched one follows the grant
  test("giving the asked rights keeps a list of single rights the person changed and did not save", () => {
    const wahl: Wahl = { ...normal(), rechte: "landen", recht: ["text.pack"] };
    const basis: Wahl = { ...normal(), rechte: "deployen", recht: ["owner.bot"] };
    rechteGegeben(wahl, basis, { rechte: "bauen", recht: ["setup.save"] });
    expect(wahl.rechte).toBe("landen");          // theirs stays
    expect(wahl.recht).toEqual(["text.pack"]);   // theirs stays
    expect(basis.recht).toEqual(["setup.save"]);  // the saved side takes the grant whole
  });
  test("where the person never touched the list, it follows the grant", () => {
    const wahl: Wahl = { ...normal(), rechte: "landen", recht: ["text.pack"] };
    const basis: Wahl = { ...normal(), rechte: "landen", recht: ["text.pack"] };
    rechteGegeben(wahl, basis, { rechte: "bauen", recht: ["setup.save", "overview.fleet"] });
    expect(wahl.recht).toEqual(["setup.save", "overview.fleet"]);
    expect(basis.recht).toEqual(["setup.save", "overview.fleet"]);
  });
  // Zeile 306b: a position's request names the deckel's command ids in words, never raw
  test("the deckel's command ids have English words too", () => {
    for (const id of ["dateien", "landen", "deploy", "verwerfen"]) {
      const w = erbetenWorte({ recht: [id] });
      expect([id, w.length, w[0] !== id]).toEqual([id, 1, true]);
    }
  });
});

// ZEILE 191: the page says exactly what THIS agent in THIS folder will carry. The role sentence only where the stone
// stands in the Fassung the door takes (stein, read from the preview at start-fenster.ts#banner) and the role is named
// as the person reads it (rolleLabel, the server's word — never the raw id, Zeile 151); a shelf role carries no first
// message and no mode here, so none is promised. Where the stone doesn't stand, the plain words hold.
describe("the banner of a saved agent opened whole", () => {
  test("a role-carrying agent of the owner's own names the role its start carries, by its name, without promises", () => {
    expect(gespeichertSatz({ name: "copy of Orchestrator", wahlen: { rolle: "orchestratorin" }, rolleLabel: "Orchestrator" }, false, true)).toEqual({
      kopf: "copy of Orchestrator: starts with its role",
      satz: "It starts with the role „Orchestrator“ and reads its start text. " });
  });
  test("no stone in this folder's start — a gone role or Fleet's own tree — and the plain words hold", () => {
    // 191-a: the saved id names no shelf role (the seat starts with no stone)
    expect(gespeichertSatz({ name: "Gone", wahlen: { rolle: "gibts-nicht" }, rolleLabel: null }, false, false))
      .toEqual({ kopf: "Gone: starts as it was saved", satz: "It brings what it carries whole. " });
    // 191-b: the role resolves, but Fleet's own tree starts a Claude seat without agent stones — the preview's
    // Fassung carries no "liest › rolle" text, so stein is false even with a label
    expect(gespeichertSatz({ name: "Prüfer", wahlen: { rolle: "checker" }, rolleLabel: "Checker" }, false, false))
      .toEqual({ kopf: "Prüfer: starts as it was saved", satz: "It brings what it carries whole. " });
  });
  test("the doors refuse the role of one imported or saved from a seat, so its page keeps the plain words", () => {
    expect(gespeichertSatz({ name: "Fremd", wahlen: { rolle: "orchestratorin" }, importiert: true }, false, true))
      .toEqual({ kopf: "Fremd: starts as it was saved", satz: "It brings what it carries whole. " });
    expect(gespeichertSatz({ name: "Von Sitz", wahlen: { rolle: "orchestratorin" }, vonSitz: 3 }, false, true).kopf).toBe("Von Sitz: starts as it was saved");
  });
  test("Fleet's own role keeps its own words, and one without a role the plain ones", () => {
    expect(gespeichertSatz({ name: "Orchestrator", wahlen: { rolle: "orchestratorin" } }, true))
      .toEqual({ kopf: "Orchestrator: a role of Fleet's", satz: "It reads its role, Fleet's direction and your corrections, and its role sets how it works. " });
    expect(gespeichertSatz({ name: "Prüfer", wahlen: { model: "claude-sonnet-5-5" } }))
      .toEqual({ kopf: "Prüfer: starts as it was saved", satz: "It brings what it carries whole. " });
  });
});

// A SLIM START (a new free session on Claude Code starts without the tools no session uses and the place's topic packs; server/schlank-am-board.ts)
describe("the slim start", () => {
  test("goes to the preview, both start doors and a saved agent as schlank, and comes back from the agent's fields", () => {
    const w = { ...normal(), schlank: true };
    expect(vorschau(w)).toEqual({ schlank: "true" });
    expect(tuer(w)).toEqual({ schlank: true });
    expect(tuer({ ...w, branch: "fix" })).toEqual({ schlank: true });
    expect(wahlenVon(w)).toEqual({ schlank: true });
    expect(wahlAus({ schlank: true })).toEqual({ wahl: w, fremd: [] });
  });
  test("full is the start of before: no field anywhere, and an agent saved without it is full", () => {
    expect(tuer(normal())).toEqual({});
    expect(wahlAus({}).wahl.schlank).toBe(false);
    expect(gleich(normal(), { ...normal(), schlank: true })).toBe(false);
  });
});
describe("the slim start beside other choices", () => {
  test("another harness gets no slim field: the door cuts only Claude Code's start", () => {
    const w: Wahl = { ...normal(), schlank: true, harness: "codex" };
    expect(tuer(w).schlank).toBeUndefined();
    expect(vorschau(w).schlank).toBeUndefined();
  });
  test("a tool list from a slim start keeps the tools that stand by name only, and counts only the schema tools it leaves out", () => {
    const w: Wahl = { ...normal(), schlank: true, tools: ["Bash", "Read", "Edit", "Write", "ToolSearch", "Agent", "Skill", "ScheduleWakeup", "WebFetch", "Monitor"] };
    expect(tuer(w)).toEqual({ schlank: true, tools: w.tools });
    expect(abweichungen(w).find((d) => d.id === "skills")?.wort).toBe("Skills & tools: 6 out");
  });
});
