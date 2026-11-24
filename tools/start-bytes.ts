// DIE BYTES EINES STARTS, gemessen wie der Server misst (server.ts#repoManifestContextPlan, #readRegisterPacks): Register
// und Pack-Texte am HEAD, der Plan eines Sitzes ohne stehende Rolle mit seinen Auslösern (server/sitz-wissen.ts#SEAT_TRIGGERS),
// die Abschnitte mit sectionAt, der Start-Block mit renderSeatStart, die Skill-Zeilen mit seatPacks. Gewählte Packs
// (seat-choice ohne Sitz-Auslöser dieses Baums) zählen nicht: sie kommen nur auf Wahl. Das Auto-Modus-Pack
// (classifier-in-fleet) zählt nicht: es kommt nur im Auto-Modus. Läuft auf einem sauberen Baum: Register und Texte
// müssen dem HEAD entsprechen, sonst misst die Zahl einen Stand, den kein Sitz bekam.
//
//   bun tools/start-bytes.ts                 # beide Bäume, Harness claude
//   bun tools/start-bytes.ts --vorlage       # dazu die Packs der Fleet-Vorlagen (server/vorlagen.ts), je Vorlage die Summe
//
// Der Start-Block (Kopf + Box wörtlich) und die Skill-Zeilen zusammen sind das, was die Bibliothek von selbst immer
// im Kontext trägt; was eine Skill beim Aufruf lädt, nennt die Fassung (server/sitz-wissen.ts#seatFassungAbschnitte).
import { spawnSync } from "node:child_process";
import { CONTEXT_PACK_TRIGGERS, type ContextPackCapability, type ContextPackMode } from "../context-packs";
import { CONTEXT_MANIFEST_MAX_BYTES, CONTEXT_MANIFEST_PATH,
  planRepoContext, readContextManifest } from "../context-manifest";
import { sectionAt } from "../context-sections";
import { bibliothekGewaehlt, mitTuerenSkill, nurAufWahl, renderSeatStart, seatPacks, SEAT_TRIGGERS,
  type SeatKnowledge, type SeatPack, type SeatTree } from "../server/sitz-wissen";

const gitShow = (ref: string, limit: number): string => {
  const r = spawnSync("git", ["show", ref], { encoding: "utf8", maxBuffer: limit + 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git show ${ref}: ${r.stderr}`);
  return r.stdout.length > limit ? r.stdout.slice(0, limit) : r.stdout;
};
const CONTEXT_MANIFEST_MAX_SOURCE_BYTES = 8_388_608; // wie server.ts
const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
const manifestText = gitShow(`HEAD:${CONTEXT_MANIFEST_PATH}`, CONTEXT_MANIFEST_MAX_BYTES);
const manifest = readContextManifest(manifestText);
if (manifest.kind !== "packs") throw new Error(`Register am HEAD nicht lesbar: ${manifest.kind}`);
const roh = JSON.parse(manifestText) as { id: string; triggers?: string[]; personal?: boolean; useWhen?: string }[];
const eintragVon = new Map(roh.map((p) => [p.id, p]));
const listing = spawnSync("git", ["ls-tree", "-r", "--name-only", head], { encoding: "utf8", maxBuffer: 1024 * 1024 * 64 });
if (listing.status !== 0) throw new Error(`git ls-tree: ${listing.stderr}`);
const trackedPaths = new Set(listing.stdout.split("\n").filter(Boolean));
const sourceBytes = new Map<string, string>();
for (const path of manifest.referencedPaths) if (trackedPaths.has(path))
  sourceBytes.set(path, gitShow(`HEAD:${path}`, CONTEXT_MANIFEST_MAX_SOURCE_BYTES));

const baum = (id: string): SeatPack => {
  const eintrag = eintragVon.get(id)!;
  const quelle = (manifest.packs.find((p) => (p as { id?: unknown }).id === id) as { sources: readonly { path: string; anchor: string }[] }).sources;
  const texte = quelle.map((s) => sectionAt(sourceBytes.get(s.path)!, s.path, s.anchor));
  if (texte.some((t) => t === null)) throw new Error(`Anchor von ${id} ist am HEAD nicht lesbar`);
  return { id, useWhen: eintrag.useWhen ?? null, sources: quelle.map((s) => ({ path: s.path, anchor: s.anchor })), text: texte.join("\n") };
};
const wissen = (tree: SeatTree, harness: string, borrow: boolean): SeatKnowledge => {
  const facts = { harness, mode: "mutating" as ContextPackMode, capabilities: ["tracked-source-read", "git-inspect"] as ContextPackCapability[],
    triggers: borrow ? CONTEXT_PACK_TRIGGERS : SEAT_TRIGGERS[tree] };
  const plan = planRepoContext({ manifest, repo: { trackedPaths, sourceBytes }, facts });
  // Beim Ausleihen öffnet ein Sitz jeden Auslöser: der Filter der Wahl (nurAufWahl) gilt nur für den Start von selbst.
  const packs = plan.selected
    .filter((p) => { const eintrag = eintragVon.get(p.id);
      return eintrag !== undefined && (borrow || !nurAufWahl(eintrag.triggers ?? [], tree)); })
    .map((p) => baum(p.id));
  return { tree, repoRoot: process.cwd(), head, packs };
};
const bytes = (s: string): number => Buffer.byteLength(s);
const zeile = (tree: SeatTree, harness: string): string => {
  const register = wissen(tree, harness, false);
  const k = mitTuerenSkill(bibliothekGewaehlt(register, null, [], true, {}, [], false), register);
  const sp = seatPacks(k);
  const start = renderSeatStart(k);
  return `${tree}: Start-Block ${bytes(start)} B (Box: ${sp.box.join(", ") || "leer"}), Skill-Zeilen ${bytes(sp.skillListe)} B (${sp.skills.length}), zusammen ${bytes(start) + bytes(sp.skillListe)} B`;
};
console.log(`HEAD ${head.slice(0, 12)}`);
for (const tree of ["fleet", "foreign"] as const) console.log(zeile(tree, "claude"));
if (process.argv.includes("--vorlage")) {
  const { vorlageDatei, VORLAGE_ALS_SKILL, VORLAGEN } = await import("../server/vorlagen");
  const bibliothek = wissen("fleet", "claude", true);
  for (const v of VORLAGEN) {
    const d = vorlageDatei(v.id, bibliothek);
    if (typeof d === "string") { console.log(`${v.id}: ${d}`); continue; }
    const box = d.packs.filter((p) => p.text && (p.way ?? "start") === "start").reduce((n, p) => n + bytes(p.text!), 0);
    const skill = d.packs.filter((p) => p.text && p.way === "skill").reduce((n, p) => n + bytes(p.text!), 0);
    console.log(`${v.id}: Box ${d.packs.filter((p) => (p.way ?? "start") === "start").map((p) => p.id).join(", ") || "leer"} — ${box} B wörtlich; als Skill: ${d.packs.filter((p) => p.way === "skill").map((p) => p.id).join(", ") || "keiner"} (useWhen-Zeile im Kontext, Text erst beim Aufruf)`);
  }
}
