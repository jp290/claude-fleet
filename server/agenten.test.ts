// EIN AGENT ALS EIN OBJEKT (server/agenten.ts): gespeichert mit Namen, kopiert mit „copy of“ und dem Hash des Originals, an der Tür ganz
// genommen, geteilt mit „derived from“ und importiert nie in bypass. Rein bis auf den Speicher in einem Temp-Ordner.
import { afterAll, describe, expect, test } from "bun:test";
import type { RechtId } from "../session-rechte";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bibliothekDerTuer } from "./sitz-wissen";
import {
  abgeleitete, agentAnDerTuer, deckelDerWahl, agentAusDatei, agentDatei, agentenRoute, agentHash, EINGEBAUTE, eigeneAnsicht, eigenerAgent, herkunftSatz, katalog,
  kopie, liesAgenten, ortZugaben, schreibAgenten, wahlenAusSlot, zuletztHier, type AgentAnsicht, type AgentenServer, type WahlFeld,
} from "./agenten";

const ordner: string[] = [];
afterAll(() => { for (const o of ordner) rmSync(o, { recursive: true, force: true }); });
const frisch = (): string => { const o = mkdtempSync(join(tmpdir(), "agenten-")); ordner.push(o); return o; };
const gitIn = (cwd: string, ...args: string[]): string => {
  const r = Bun.spawnSync(["git", "-C", cwd, ...args], { env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};
const gitRepo = (): string => {
  const d = frisch();
  gitIn(d, "init", "-q", "-b", "main");
  writeFileSync(join(d, "README"), "fixture\n");
  gitIn(d, "add", "README");
  gitIn(d, "commit", "-q", "-m", "start");
  return d;
};
const gut = () => null;
const ALLE: readonly WahlFeld[] = ["harness", "model", "effort", "permissionMode", "rechte", "tools", "weglassen", "bibliothek", "konzepte", "notizbuch",
  "remote", "autoModeEnvironment", "schwelle", "profil", "sitz", "rolle"];
const ansicht = (eingang: unknown): AgentAnsicht => {
  const a = eigenerAgent(eingang, gut, []);
  if (typeof a === "string") throw new Error(a);
  return eigeneAnsicht(a);
};
const pruefer: AgentenServer["pruefe"] = (w) => w.model !== undefined && !/^claude-/.test(String(w.model)) ? "model must be a claude model" : null;
const server = (dir: string, k15: unknown = null, fleetCommonDir: string | null = null): AgentenServer => ({ dir, k15: async () => k15, pruefe: pruefer, slotWahlen: () => null,
  historie: async () => [], ort: (p) => p, fleetCommonDir: () => fleetCommonDir });
const rufe = async (dir: string, method: string, pfad: string, body?: unknown, k15: unknown = null, fleetCommonDir: string | null = null) => {
  const r = await agentenRoute(new Request(`http://x${pfad}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    new URL(`http://x${pfad}`), server(dir, k15, fleetCommonDir));
  return { status: r.status, body: await r.json() as Record<string, any> };
};

describe("der Hash deckt ab, was den Start formt", () => {
  test("dieselben Wahlen in anderer Reihenfolge und ein Feld auf null ergeben denselben Hash; Name und Kennung zählen nicht", () => {
    const a = ansicht({ id: "a", name: "A", wahlen: { model: "claude-haiku-5-5", effort: "low" } });
    const b = ansicht({ id: "b", name: "B", wahlen: { effort: "low", model: "claude-haiku-5-5", permissionMode: null } });
    expect(a.hash).toBe(b.hash);
  });
  test("ein anderes Modell oder eine andere Agent-MD ist ein anderer Hash", () => {
    const basis = agentHash({ model: "claude-haiku-5-5" }, null);
    expect(agentHash({ model: "claude-sonnet-5-5" }, null)).not.toBe(basis);
    expect(agentHash({ model: "claude-haiku-5-5" }, { titel: "t", text: "x", profil: "p" })).not.toBe(basis);
  });
});

describe("speichern", () => {
  test("ein Agent mit Namen bekommt eine freie Kennung, und eine fremde Wahl wird abgelehnt", () => {
    const a = eigenerAgent({ name: "Prüfer Eins", wahlen: { model: "claude-haiku-5-5" } }, gut, ["prufer-eins"]);
    expect(typeof a === "string" ? a : a.id).toBe("prufer-eins-2");
    expect(eigenerAgent({ name: "x", wahlen: { modell: "y" } }, gut, [])).toContain("not modell");
  });
  test("die Prüfung der Tür entscheidet: was die Tür ablehnte, wird nicht gespeichert", () => {
    expect(eigenerAgent({ name: "x", wahlen: { model: "gpt-9" } }, pruefer, [])).toBe("model must be a claude model");
  });
  test("ein eigener Agent trägt seine Agent-MD selbst, nicht als Verweis auf ein Profil", () => {
    expect(eigenerAgent({ name: "x", wahlen: { profil: "p" } }, gut, [])).toContain("not a profil reference");
  });
  test("die Datei übersteht Schreiben und Lesen, der Hash wird beim Lesen neu gerechnet", () => {
    const dir = frisch();
    const a = ansicht({ id: "a", name: "A", wahlen: { model: "claude-haiku-5-5" }, agentMd: { titel: "A.md", text: "Du prüfst." } });
    schreibAgenten(dir, [{ ...a, hash: "falsch" }]);
    expect(liesAgenten(dir)[0]?.hash).toBe(a.hash);
  });
});

describe("kopieren", () => {
  test("die Kopie ändert nur das Modell und trägt „copy of“ mit dem Hash des Originals", () => {
    const orig = ansicht({ id: "pruefer", name: "Prüfer", wahlen: { model: "claude-sonnet-5-5", effort: "low", permissionMode: "auto" },
      agentMd: { titel: "P.md", text: "Du prüfst." } });
    const k = kopie(orig, { wahlen: { model: "claude-haiku-5-5" } }, gut, ["pruefer"]);
    if (typeof k === "string") throw new Error(k);
    expect(k.name).toBe("copy of Prüfer");
    expect(k.kopieVon).toEqual({ id: "pruefer", name: "Prüfer", hash: orig.hash });
    expect(k.wahlen).toEqual({ model: "claude-haiku-5-5", effort: "low", permissionMode: "auto" });
    expect(k.agentMd).toEqual(orig.agentMd);
    expect(herkunftSatz(k)).toContain(`copy of Prüfer · ${orig.hash.slice(0, 12)}`);
  });
  test("„derived from“ ist immer ein Setup-Hash: ein Original ohne Setup-Hash gibt der Kopie keinen, der Agent-Hash steht nur in „copy of“", () => {
    const orig = ansicht({ id: "o", name: "O", wahlen: { model: "claude-sonnet-5-5" } });
    const k = kopie(orig, {}, gut, ["o"]);
    if (typeof k === "string") throw new Error(k);
    expect(k.setupHash).toBeUndefined();
    expect(k.kopieVon?.hash).toBe(orig.hash);
    const setup = "a".repeat(64);
    const k2 = kopie({ ...orig, setupHash: setup }, {}, gut, ["o"]);
    expect(typeof k2 === "string" ? k2 : k2.setupHash).toBe(setup);
  });
  test("eine Wahl auf null nimmt sie in der Kopie weg", () => {
    const orig = ansicht({ id: "o", name: "O", wahlen: { model: "claude-sonnet-5-5", effort: "low" } });
    const k = kopie(orig, { wahlen: { effort: null } }, gut, ["o"]);
    expect(typeof k === "string" ? k : k.wahlen).toEqual({ model: "claude-sonnet-5-5" });
  });
  test("die Kopie eines Profils schreibt seine Agent-MD aus und zeigt nicht mehr auf das Profil", () => {
    const [p] = abgeleitete({ profile: [{ id: "rev", name: "Review", modell: "claude-sonnet-5-5", datei: { titel: "r.md", abschnitte: [{ titel: "# R", text: "lies" }] } }] });
    const k = kopie(p!, { wahlen: { model: "claude-haiku-5-5" } }, gut, [p!.id]);
    if (typeof k === "string") throw new Error(k);
    expect(k.wahlen.profil).toBeUndefined();
    expect(k.agentMd).toEqual({ titel: "r.md", text: "# R\nlies", profil: "rev" });
  });
});

// DIE MARKE VON SITZ (Runde 3 des Schritts 4, Urteil zu faee8c0d): was eine Session über eine Self-Tür speichert oder
// kopiert, ist nicht die Hand des Owners. Die Marke vonSitz trägt dieselbe Wirkung wie importiert an jeder Tür, die
// einen Agenten öffnet: nie bypass, nie eine Rolle, die Rechte gedeckelt wie bei einem Import — und sie geht erst weg,
// wenn der Owner den Agenten ändert.
describe("die Marke vonSitz: was eine Session speichert, ist nicht die Hand des Owners", () => {
  test("gespeichert mit gedeckelten Rechten; die Tür verweigert bypass und eine Rolle; der Speicher behält die Marke", () => {
    const a = eigenerAgent({ id: "hand", name: "Hand", wahlen: { permissionMode: "bypassPermissions", rechte: { stufe: "deployen", recht: ["fleet.deploy"] } } },
      gut, [], 1, { vonSitz: 3 });
    if (typeof a === "string") throw new Error(a);
    expect(a.vonSitz).toBe(3);
    // der Deckel wie bei einem Import (src/sitz.ts#rechteGedeckelt): Stufe bis „bauen“, keine Zusage aus der Hand einer Session
    expect(a.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [] });
    expect(eigeneAnsicht(a).quelle).toContain("Slot 3");
    const tuer = agentAnDerTuer({ agent: "hand" }, [eigeneAnsicht(a)], ALLE);
    expect(tuer.ok ? "" : tuer.error).toContain("never starts in bypass");
    expect(tuer.ok ? "" : tuer.error).toContain("slot 3");
    // eine Rolle startet ebenso wenig — auch nicht die der Orchestratorin
    const rolle = eigenerAgent({ id: "rollen-hand", name: "R", wahlen: { rolle: "orchestratorin" } }, gut, [], 1, { vonSitz: 3 });
    if (typeof rolle === "string") throw new Error(rolle);
    const tuerRolle = agentAnDerTuer({ agent: "rollen-hand" }, [eigeneAnsicht(rolle)], ALLE);
    expect(tuerRolle.ok ? "" : tuerRolle.error).toContain("never starts in a role");
    // der Speicher behält die Marke über einen Neustart; eine Änderung des Owners (PUT: eigenerAgent ohne Marke) nimmt sie
    const dir = frisch();
    schreibAgenten(dir, [a]);
    expect(liesAgenten(dir)[0]?.vonSitz).toBe(3);
    const geaendert = eigenerAgent({ id: "hand", name: "Hand", wahlen: a.wahlen }, gut, [], 1,
      { ...(a.kopieVon ? { kopieVon: a.kopieVon } : {}) });
    if (typeof geaendert === "string") throw new Error(geaendert);
    expect(geaendert.vonSitz).toBeUndefined();
  });
  test("der Deckel behält die Zusagen, die die Speichernde selbst wirksam hat, und nennt die anderen mit ihrer Kennung (F4)", () => {
    const hat = new Set<RechtId>(["seat.open", "text.pack"]);
    const wahlen = { rechte: { stufe: "deployen", recht: ["seat.open", "fleet.deploy", "text.pack"] } };
    const a = eigenerAgent({ id: "zusagen", name: "Zusagen", wahlen }, gut, [], 1, { vonSitz: 3, sitzRechte: hat });
    if (typeof a === "string") throw new Error(a);
    // die Stufe bleibt gedeckelt wie bei einem Import; die Zusagen, die die Speichernde trägt, bleiben
    expect(a.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [], recht: ["seat.open", "text.pack"] });
    expect(deckelDerWahl(wahlen.rechte, hat)).toEqual(["landen", "deploy", "verwerfen", "fleet.deploy"]);
    // ohne die Rechte der Speichernden (kein Wissen darüber) fällt jede Zusage, wie bisher
    expect(deckelDerWahl(wahlen.rechte)).toEqual(["landen", "deploy", "verwerfen"]);
    const ohne = eigenerAgent({ id: "ohne", name: "Ohne", wahlen }, gut, [], 1, { vonSitz: 3 });
    expect(typeof ohne === "string" ? ohne : ohne.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [] });
    // eine Kopie trägt dieselbe Regel
    const orig = ansicht({ id: "vorlage", name: "Vorlage", wahlen });
    const k = kopie(orig, {}, gut, ["vorlage"], 1, { vonSitz: 2, sitzRechte: new Set<RechtId>(["fleet.deploy"]) });
    expect(typeof k === "string" ? k : k.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [], recht: ["fleet.deploy"] });
  });
  test("eine Kopie aus der Hand einer Session trägt dieselbe Marke und denselben Deckel wie das Original in der Hand des Owners", () => {
    const orig = ansicht({ id: "vorlage", name: "Vorlage", wahlen: { permissionMode: "bypassPermissions", rechte: { stufe: "deployen" } } });
    const k = kopie(orig, {}, gut, ["vorlage"], 1, { vonSitz: 2 });
    if (typeof k === "string") throw new Error(k);
    expect(k.vonSitz).toBe(2);
    expect(k.kopieVon?.id).toBe("vorlage");
    expect(k.wahlen.rechte).toEqual({ stufe: "bauen", an: [], aus: [] });
    expect(eigeneAnsicht(k).quelle).toContain("Slot 2");
  });
});

describe("der Bestand wird zu Agenten, ohne dass sich ein Start ändert", () => {
  const k15 = {
    profile: [{ id: "rev", name: "Review", agent: null, modell: "claude-sonnet-5-5", effort: null, schwelle: null,
      datei: { titel: "r.md", abschnitte: [{ titel: "# R", text: "lies" }] } }, { id: "ohne-md", name: "Ohne" }],
    konstellationen: [{ id: "k", name: "Prüfung", abgeleitetVon: "f".repeat(64), positionen: [{ id: "finder", name: "Finder" }] }],
  };
  test("ein Profil mit Agent-MD zeigt auf sich (profil) und trägt, was das Fenster an die Tür schickt; eines ohne erscheint nicht", () => {
    const liste = abgeleitete(k15);
    expect(liste.map((a) => a.id)).toEqual(["profil:rev", "sitz:k/finder"]);
    expect(liste[0]!.wahlen).toEqual({ profil: "rev", model: "claude-sonnet-5-5" });
  });
  test("an der Tür wird aus dem Profil-Agenten genau der Body, mit dem das Profil heute startet; die Agent-MD liest die Tür weiter aus dem Profil", () => {
    const r = agentAnDerTuer({ cwd: "/r", agent: "profil:rev" }, abgeleitete(k15), ALLE);
    if (!r.ok) throw new Error(r.error);
    expect(r.tuer.body).toEqual({ cwd: "/r", profil: "rev", model: "claude-sonnet-5-5" });
    expect(r.tuer.agentMd).toBeNull();
  });
  test("eine Position wird zum Body mit ihrem sitz", () => {
    const r = agentAnDerTuer({ cwd: "/r", agent: "sitz:k/finder" }, abgeleitete(k15), ALLE);
    expect(r.ok && r.tuer.body).toEqual({ cwd: "/r", sitz: "k/finder" });
  });
  // Zeile 306: die Team-Zeile im Fenster nennt die Rechte, die noch auf die Freigabe der Person warten — nie erst nach dem Start
  test("eine Position trägt nur die noch nicht freigegebenen Rechte als erbeten", () => {
    const mit = { ...k15, konstellationen: [{ id: "k", name: "Prüfung", positionen: [
      { id: "wartet", name: "Wartet", sitz: { darf: { rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open"] } } } },
      { id: "frei", name: "Frei", sitz: { darf: { rechte: { stufe: "bauen", an: [], aus: [], recht: ["seat.open"] }, bestaetigt: true } } },
      { id: "leer", name: "Leer", sitz: { darf: {} } },
      // Zeile 306b: ein „bauen“ innerhalb der Kappe trägt nichts — sonst löge „refused at Fleet's doors“, nichts fehlt
      { id: "im-kapp", name: "Im Kapp", sitz: { darf: { rechte: { stufe: "bauen", an: [], aus: [] } } } },
      // über der Kappe: nur die Befehle, die der Deckel abzieht
      { id: "landen", name: "Landen", sitz: { darf: { rechte: { stufe: "deployen" } } } },
      // Zeile 306c: das noch nicht freigegebene Rollenbundel steht dabei
      { id: "nur-rolle", name: "Nur Rolle", sitz: { darf: { rolle: ["land.branch"] } } },
    ] }] };
    const liste = abgeleitete(mit);
    const von = (id: string) => liste.find((a) => a.id === `sitz:k/${id}`);
    expect(von("wartet")?.erbeten).toEqual({ recht: ["seat.open"] });
    expect(von("frei")?.erbeten).toBeUndefined();
    expect(von("leer")?.erbeten).toBeUndefined();
    expect(von("im-kapp")?.erbeten).toBeUndefined();
    expect(von("landen")?.erbeten).toEqual({ recht: ["landen", "deploy", "verwerfen"] });
    expect(von("nur-rolle")?.erbeten).toEqual({ recht: ["land.branch"] });
  });
  test("eingebaut sind der Agent des Repos (ohne Wahl) und die Orchestratorin (Rolle → ihr Label)", () => {
    expect(EINGEBAUTE.map((a) => [a.id, a.wahlen])).toEqual([["repo", {}], ["orchestratorin", { rolle: "orchestratorin" }]]);
    const r = agentAnDerTuer({ cwd: "/r", agent: "orchestratorin" }, EINGEBAUTE, ALLE);
    expect(r.ok && r.tuer.body).toEqual({ cwd: "/r", label: "Orchestrator" });
  });
  test("die Kopie der Orchestratorin startet in ihrer Rolle: die Tür schreibt das Label, ein anderes lehnt sie ab", () => {
    const k = kopie(EINGEBAUTE[1]!, {}, gut, [], 1);
    if (typeof k === "string") throw new Error(k);
    const v = eigeneAnsicht(k);
    const r = agentAnDerTuer({ cwd: "/r", agent: v.id }, [v], ALLE);
    expect(r.ok && r.tuer.body).toEqual({ cwd: "/r", label: "Orchestrator" });
    const fremd = agentAnDerTuer({ cwd: "/r", agent: v.id, label: v.name }, [v], ALLE);
    expect(fremd.ok ? "" : fremd.error).toContain("its label is „Orchestrator“");
  });
});

describe("die Tür nimmt den Agenten ganz", () => {
  const a = ansicht({ id: "a", name: "A", wahlen: { model: "claude-haiku-5-5", remote: true }, agentMd: { titel: "A.md", text: "Du prüfst." } });
  test("seine Wahlen und seine Agent-MD kommen in den Start, der Bezug trägt Name und Hash", () => {
    const r = agentAnDerTuer({ cwd: "/r", agent: "a", goal: "tu es" }, [a], ALLE);
    if (!r.ok) throw new Error(r.error);
    expect(r.tuer.body).toEqual({ cwd: "/r", goal: "tu es", model: "claude-haiku-5-5", remote: true });
    expect(r.tuer.agentMd?.text).toBe("Du prüfst.");
    expect(r.tuer.agent).toEqual({ id: "a", name: "A", hash: a.hash });
  });
  test("eine Wahl daneben wird abgelehnt — sonst startete etwas anderes, als die Fassung des Agenten zeigt", () => {
    const r = agentAnDerTuer({ cwd: "/r", agent: "a", effort: "high" }, [a], ALLE);
    expect(r.ok ? "" : r.error).toContain("effort beside it");
  });
  test("eine Tür, die eine seiner Wahlen nicht liest, lehnt ab, statt sie still fallen zu lassen", () => {
    const r = agentAnDerTuer({ agent: "a" }, [a], ALLE.filter((k) => k !== "remote"));
    expect(r.ok ? "" : r.error).toContain("does not read remote");
  });
  test("eine Konzeptwahl reist als Teil des Agenten, wenn die Tür sie liest", () => {
    const c = ansicht({ id: "c", name: "C", wahlen: { konzepte: ["k-bau"] } });
    const r = agentAnDerTuer({ agent: "c" }, [c], ALLE);
    expect(r.ok && r.tuer.body).toEqual({ konzepte: ["k-bau"] });
  });
  test("ohne agent bleibt der Body, wie er ist", () => {
    const body = { cwd: "/r", model: "claude-sonnet-5-5" };
    const r = agentAnDerTuer(body, [a], ALLE);
    expect(r.ok && r.tuer.body).toBe(body);
  });
});

describe("einen laufenden Sitz speichern", () => {
  test("die Wahlen des Slots unter den Türnamen; was ein Agent nicht trägt, wird genannt", () => {
    const w = wahlenAusSlot({ harness: null, model: "claude-haiku-5-5", effort: "low", permissionMode: "auto", rechte: null, tools: null, weglassen: { hooks: true },
      bibliothek: false, notizbuchWahl: null, remote: false, autoModeEnvironment: null, schwelle: null, agentMd: { profil: "p", titel: "t", text: "x", sha256: "" },
      sitz: null, rolle: null, packMcp: ["pw"], worktree: false });
    expect(w.wahlen).toEqual({ model: "claude-haiku-5-5", effort: "low", permissionMode: "auto", weglassen: { hooks: true }, bibliothek: false });
    expect(w.agentMd).toEqual({ titel: "t", text: "x", profil: "p" });
    expect(w.nichtGetragen.join()).toContain("pw");
  });
});

describe("einen laufenden Sitz speichern nimmt mit, was der Agent sich selbst gab", () => {
  const sitz = { harness: null, model: null, effort: null, permissionMode: null, rechte: null, tools: null, weglassen: null, bibliothek: null, notizbuchWahl: null,
    remote: false, autoModeEnvironment: null, schwelle: null, agentMd: null, sitz: null, rolle: null, packMcp: [], worktree: false };
  test("eigene Packs kommen zur Liste dazu: bei der Voreinstellung zu den Standardpacks, bei einer Liste zu ihr, bei ausgeschalteter Bibliothek allein", () => {
    expect(wahlenAusSlot({ ...sitz, selbstPacks: ["mein"], standardPacks: ["a", "b"] }).wahlen.bibliothek).toEqual(["a", "b", "mein"]);
    expect(wahlenAusSlot({ ...sitz, bibliothek: ["a"], selbstPacks: ["mein", "a"] }).wahlen.bibliothek).toEqual(["a", "mein"]);
    expect(wahlenAusSlot({ ...sitz, bibliothek: false, selbstPacks: ["mein"] }).wahlen.bibliothek).toEqual(["mein"]);
    expect(wahlenAusSlot(sitz).wahlen.bibliothek).toBeUndefined();
  });
  test("der Weg je Pack, mit dem der Sitz startete, reist als { id, way } in der Liste; die Tür liest ihn wieder (Strang 1b, D2)", () => {
    const w = wahlenAusSlot({ ...sitz, bibliothek: ["a", "b"], selbstPacks: ["mein"], bibliothekWege: { a: "skill", mein: "start" } }).wahlen.bibliothek;
    expect(w).toEqual([{ id: "a", way: "skill" }, "b", { id: "mein", way: "start" }]);
    const r = bibliothekDerTuer({ bibliothek: w }, null, "owner");
    expect(r.ok && r.wahl).toEqual(["a", "b", "mein"]);
    expect(r.ok && r.genannt).toEqual({ a: "skill", mein: "start" });
    // ohne Karte bleibt die Liste, wie sie war: lauter Ids
    expect(wahlenAusSlot({ ...sitz, bibliothek: ["a"], bibliothekWege: {} }).wahlen.bibliothek).toEqual(["a"]);
  });
  test("der Zweck, den er sich gab, wird die Agent-MD; steht schon eine da, kommt er danach, nichts geht verloren", () => {
    expect(wahlenAusSlot({ ...sitz, selbstZweck: "Kurz antworten." }).agentMd).toMatchObject({ titel: "Purpose", text: "Kurz antworten." });
    const mit = wahlenAusSlot({ ...sitz, agentMd: { profil: "p", titel: "t", text: "Du prüfst.", sha256: "" }, selbstZweck: "Kurz antworten." });
    expect(mit.agentMd?.text).toBe("Du prüfst.\n\nKurz antworten.");
    expect(mit.mitgenommen).toEqual(["purpose"]);
  });
  test("ein Sitz aus einer Datei trägt es nicht, und die Antwort sagt es", () => {
    const r = wahlenAusSlot({ ...sitz, sitz: { konst: "k", pos: "p" }, selbstPacks: ["mein"], selbstZweck: "x" });
    expect(r.mitgenommen).toEqual([]);
    expect(r.nichtGetragen.join()).toContain("gave itself");
  });
});

describe("ein Sitz in einer gebildeten Rolle als Agent", () => {
  test("der Agent trägt die Rolle nicht (eine Datei trägt nie eine Rolle) und die Antwort sagt es, mit dem Weg zur Konstellation", () => {
    const sitz = { harness: null, model: null, effort: null, permissionMode: null, rechte: null, tools: null, weglassen: null, bibliothek: null, notizbuchWahl: null,
      remote: false, autoModeEnvironment: null, schwelle: null, agentMd: null, sitz: null, rolle: null, packMcp: [], worktree: false };
    expect(wahlenAusSlot(sitz).nichtGetragen).toEqual([]);
    const mit = wahlenAusSlot({ ...sitz, gebildeteRolle: "prufer" });
    expect(mit.nichtGetragen.join()).toContain("prufer");
    expect(mit.nichtGetragen.join()).toContain("POST /api/self/konstellationen");
    expect(mit.wahlen).not.toHaveProperty("rolle");
  });
});

describe("teilen", () => {
  const orig = ansicht({ id: "pruefer", name: "Prüfer", wahlen: { model: "claude-sonnet-5-5", permissionMode: "auto", rechte: { stufe: "bauen" } },
    agentMd: { titel: "P.md", text: "Du prüfst." } });
  test("die Datei trägt Wahlen, Agent-MD und „derived from“ = den Hash hier; ein Import trägt ihn als abgeleitetVon", () => {
    const d = agentDatei(orig);
    if (typeof d === "string") throw new Error(d);
    expect(d.datei.abgeleitetVon).toBe(orig.hash);
    const imp = agentAusDatei(JSON.parse(JSON.stringify(d.datei)), {}, gut, []);
    if (typeof imp === "string") throw new Error(imp);
    expect(imp.agent.abgeleitetVon).toBe(orig.hash);
    // dieselbe Datei ist derselbe Agent: der Hash des Imports ist der, von dem er abgeleitet ist
    expect(imp.agent.hash).toBe(orig.hash);
    expect(imp.agent.importiert).toBe(true);
    expect(imp.agent.agentMd?.text).toBe("Du prüfst.");
    expect(imp.agent.wahlen.model).toBe("claude-sonnet-5-5");
  });
  test("ist der Name der Agent-MD hier schon vergeben, nimmt der Import seine eigene Kennung — kein fremdes Notizbuch", () => {
    const d = agentDatei(orig);
    if (typeof d === "string") throw new Error(d);
    const imp = agentAusDatei(d.datei, { id: "neu" }, gut, [], 1, ["pruefer"]);
    expect(typeof imp === "string" ? imp : imp.agent.agentMd?.profil).toBe("neu");
  });
  test("ein Import startet nie in bypass: die Datei, die es verlangt, wird abgelehnt, und die Tür lehnt einen importierten bypass-Agenten ab", () => {
    expect(agentAusDatei({ format: "fleet-agent/1", name: "x", wahlen: { permissionMode: "bypassPermissions" }, abgeleitetVon: "a".repeat(64) }, {}, gut, []))
      .toContain("never starts in bypass");
    const gefaelscht = { ...orig, wahlen: { permissionMode: "bypassPermissions" }, importiert: true as const };
    expect(agentAnDerTuer({ agent: "pruefer" }, [{ ...gefaelscht, wahlen: {} }], ALLE)).toMatchObject({ ok: true, tuer: { fremd: true } });
    const r = agentAnDerTuer({ agent: "pruefer" }, [gefaelscht], ALLE);
    expect(r.ok ? "" : r.error).toContain("never starts in bypass");
  });
  test("eine Position oder eine Rolle reist nicht als Agent", () => {
    expect(agentDatei(EINGEBAUTE[1]!)).toContain("never carries a role");
    expect(agentDatei(abgeleitete({ konstellationen: [{ id: "k", positionen: [{ id: "p" }] }] })[0]!)).toContain("with its constellation");
  });
});

describe("die Route", () => {
  test("anlegen, kopieren mit nur anderem Modell, exportieren, in einen zweiten Speicher importieren", async () => {
    const hier = frisch(), dort = frisch();
    const neu = await rufe(hier, "POST", "/api/agenten", { name: "Prüfer", wahlen: { model: "claude-sonnet-5-5", effort: "low" } });
    expect(neu.status).toBe(201);
    const k = await rufe(hier, "POST", "/api/agenten/prufer/kopie", { wahlen: { model: "claude-haiku-5-5" } });
    expect(k.status).toBe(201);
    expect(k.body.agent.kopieVon.hash).toBe(neu.body.agent.hash);
    const d = await rufe(hier, "GET", `/api/agenten/${k.body.agent.id}/datei`);
    const imp = await rufe(dort, "POST", "/api/agenten/import", { datei: d.body.datei });
    expect(imp.status).toBe(201);
    expect(imp.body.agent.abgeleitetVon).toBe(k.body.agent.hash);
    expect(imp.body.agent.wahlen).toEqual({ model: "claude-haiku-5-5", effort: "low" });
    expect(katalog(dort, null).filter((a) => a.art === "eigen").length).toBe(1);
  });
  test("ein eingebauter Agent wird nicht geändert, sondern kopiert", async () => {
    const r = await rufe(frisch(), "PUT", "/api/agenten/repo", { name: "x" });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("copy it");
  });
  test("eine Änderung durch den Owner nimmt die Marke „importiert“", async () => {
    const dir = frisch();
    const imp = await rufe(dir, "POST", "/api/agenten/import", { datei: { format: "fleet-agent/1", name: "X", wahlen: {}, abgeleitetVon: "b".repeat(64) } });
    expect(imp.body.agent.importiert).toBe(true);
    const put = await rufe(dir, "PUT", `/api/agenten/${imp.body.agent.id}`, { wahlen: { effort: "low" } });
    expect(put.body.agent.importiert).toBeUndefined();
    expect(put.body.agent.abgeleitetVon).toBe("b".repeat(64));
  });
});

describe("die Orchestratorin erscheint nur in Fleets eigenem Repo", () => {
  test("eigenes Repo und sein Worktree ja; fremdes Repo und ein Ordner ohne git nein — der Repo-Agent und gespeicherte Agenten bleiben", async () => {
    const fleet = gitRepo();
    const common = gitIn(fleet, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const worktree = join(frisch(), "wt");
    gitIn(fleet, "worktree", "add", "-q", "--detach", worktree);
    const fremd = gitRepo(), ohneGit = frisch();
    const dir = frisch();
    schreibAgenten(dir, [ansicht({ id: "mein", name: "Mein", wahlen: { model: "claude-haiku-5-5" } })]);
    const ids = async (cwd: string | null): Promise<string[]> => {
      const pfad = cwd === null ? "/api/agenten" : `/api/agenten?cwd=${encodeURIComponent(cwd)}`;
      const r = await rufe(dir, "GET", pfad, undefined, null, common);
      expect(r.status).toBe(200);
      return (r.body.agenten as { id: string }[]).map((a) => a.id);
    };
    expect(await ids(fleet)).toEqual(["repo", "orchestratorin", "mein"]);
    expect(await ids(worktree)).toEqual(["repo", "orchestratorin", "mein"]);
    expect(await ids(fremd)).toEqual(["repo", "mein"]);
    expect(await ids(ohneGit)).toEqual(["repo", "mein"]);
    expect(await ids(null)).toEqual(["repo", "orchestratorin", "mein"]);
  });
});

describe("was das Startfenster liest", () => {
  const liste = [...EINGEBAUTE, ...abgeleitete({ profile: [{ id: "rev", datei: { titel: "r", abschnitte: [{ titel: "# R", text: "x" }] } }] }), ansicht({ id: "a", name: "A" })];
  const z = (at: number, cwd: string, o: Partial<{ repo: string; label: string; profil: { id: string }; agent: { id: string } }> = {}) =>
    ({ at, cwd, repo: o.repo ?? null, label: o.label ?? null, profil: o.profil ?? null, agent: o.agent ?? null });
  test("je Agent der letzte Start in diesem Repo: mit Agent für ihn, mit Profil für den Profil-Agenten, mit ihrem Label für die Orchestratorin, sonst für den des Repos", () => {
    const je = zuletztHier(liste, [z(1, "/r", { agent: { id: "a" } }), z(5, "/r/sub", { agent: { id: "a" } }), z(2, "/wt/x", { repo: "/r", profil: { id: "rev" } }),
      z(3, "/r", { label: "Orchestrator" }), z(4, "/r"), z(9, "/anders", { agent: { id: "a" } }), z(8, "/r2")], "/r", (p) => p);
    expect(Object.fromEntries(je)).toEqual({ a: 5, "profil:rev": 2, orchestratorin: 3, repo: 4 });
  });
  const fassung = (teile: Record<string, Record<string, string | null>>) => ({ slot: 1, anlass: "neu" as const, hash: "h", claudeCode: null, hashUmfasst: "fuenf-teile" as const,
    teile: Object.entries(teile).map(([id, ab]) => ({ id: id as "liest", abschnitte: Object.entries(ab).map(([aid, text]) => ({ id: aid, quelle: null, aenderbar: true, bytes: 0, text })) })) });
  test("in Fleets Repo nennt die Vorschau, was der Ort über die Wahlen hinaus gibt, mit Grund; was der Agent selbst wählt, ist keine Zugabe", () => {
    const f = fassung({ liest: { systemzusatz: "FLEET-LISTENSCHNITT …", wissen: "BIBLIOTHEK …" },
      darf: { modus: "auto", einstellungen: JSON.stringify({ claudeMdExcludes: ["~/.claude/CLAUDE.md"], autoMode: { environment: ["x"] } }) } });
    const o = ortZugaben(f, {}, "fleet-sitz");
    expect(o.zugaben.map((x) => x.feld)).toEqual(["permissionMode", "systemzusatz", "bibliothek", "autoModeEnvironment", "claudeMdExcludes"]);
    expect(o.zugaben[0]!.warum).toContain("Fleets Repo");
    expect(ortZugaben(f, { permissionMode: "plan", bibliothek: false }, "fleet-sitz").zugaben.map((x) => x.feld)).toEqual(["systemzusatz", "autoModeEnvironment", "claudeMdExcludes"]);
    expect(ortZugaben(f, {}, "eigenes-setup").zugaben).toEqual([]);
  });
});
