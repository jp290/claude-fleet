// DIE TÜREN EINES STARTS (K15 Runde 5, Owner 17.10.: das neue Fenster löst das alte Startfenster ab, „[Zitat entfernt]“
// ). Was das Fenster „[Zitat entfernt]“ (src/k15-entwurf.ts) beim Starten an den
// Server schickt, über genau die Routen, die das alte Fenster (src/founding.ts bis Runde 5) nahm: eine neue Lane über /api/lanes oder
// /api/slots/:id/open-worktree, eine fortgesetzte über /api/lanes mit attach, Orchestratorin und Session ohne Rolle über
// /api/slots/:id/open, eine MAIN über /api/programs/:id/bootstrap-main, eine Branch-Session über /api/branches und /api/branches/open.
// Ein Start trägt den Hash des Plans, den das Fenster zeigte; ein 409 mit staleHash bringt den Plan von jetzt zurück und startet nichts.
// Dieses Modul liegt im Haupt-Bundle (es braucht post und revealStartedSlot aus client.ts) und geht über src/k15-lader.ts ans Fenster.
import { api, post, revealStartedSlot } from "./client";
import type { BranchesView, BranchOtherView, LaneAnchor } from "./protocol";
import type { Rechte } from "../session-rechte";
import type { Aufgabe } from "./aufgabe";

export interface Dreier { harness?: string; model?: string; effort?: string }
// der Plan, wie ihn die Tür prüft (server.ts#acceptFoundingPlan): Hash, Rolle und die Schalter, mit denen das Fenster ihn las, in der
// Form seiner Adresse („id=zustand,…“)
export interface PlanKoerper { hash: string; role: string; bausteine?: string }
export type Auftrag =
  | { tuer: "lane"; repo: string; dreier: Dreier; plan: PlanKoerper; slot?: number; parent?: LaneAnchor }
  | { tuer: "lane-fort"; repo: string; worktree: string; dreier: Dreier; slot?: number }
  | { tuer: "open"; cwd: string; slot: number; dreier: Dreier; plan: PlanKoerper | null; fassung?: string; label?: string; rechte?: Rechte; profil?: string; bibliothek?: boolean;
      // die Übergabe-Schwelle des Fensters: steht am Slot, bevor der Start seine Fassung festhält (server.ts#schwelleDerTuer)
      schwelle?: number;
      // „<konst>/<position>“: der Sitz startet mit dem, was mitreiste (server/sitz-reise.ts#sitzDerTuer)
      sitz?: string;
      // das neue Startfenster (src/start-fenster.ts): seine Wahl unter den Feldnamen der Tür (src/start-wahl.ts#tuer) oder ein Agent ganz
      wahl?: Record<string, unknown>; agent?: string }
  | { tuer: "main"; program: string; cwd: string; dreier: Dreier }
  | { tuer: "branch"; repo: string; name: string; punkte: string[]; ziel: string; dreier: Dreier; bestehend?: string; gemacht?: string; rechte?: Rechte; profil?: string; aufgabe?: Aufgabe;
      // the branch it starts from (POST /api/branches `base`): ⎇+ under a session starts from that session's branch
      base?: string;
      // Fleets Bibliothek für diese Session (server.ts#seatLibraryOn); ohne Angabe entscheidet der Ort
      bibliothek?: boolean; sitz?: string; wahl?: Record<string, unknown>; agent?: string;
      // the fassungsHash the window's preview showed: the branch door holds the start and refuses another (409 staleHash), as the open does
      fassung?: string };
// `bewegt`: die Antwort des Plans von jetzt (409 staleHash); `gemacht`: der Branch steht schon, nur seine Session startete nicht;
// `vorhanden`: den Board-Namen trägt in diesem Repo schon ein anderer Branch
export type Antwort =
  | { ok: true; slot: number; hinweis?: string }
  | { ok: false; fehler: string; bewegt?: unknown; gemacht?: string; vorhanden?: { branch: string; name: string } };

const nichtErreichbar = (e: unknown): Antwort => ({ ok: false, fehler: `The server is not reachable: ${e instanceof Error ? e.message : String(e)}` });
const rec = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

// the branch a refused start made: src/gemachter-branch.ts, a pure module the window imports without loading the client
export { gemachterBranch, type Gemacht } from "./gemachter-branch";

export async function starte(a: Auftrag): Promise<Antwort> {
  try {
    if (a.tuer === "main") return await gruendeMain(a);
    if (a.tuer === "branch") return await oeffneBranch(a);
    if (a.tuer === "lane") {
      const url = a.slot !== undefined ? `/api/slots/${a.slot}/open-worktree` : "/api/lanes";
      return await tuer(url, { repo: a.repo, ...(a.parent ? { parent: a.parent } : {}), branch: "", ...a.dreier, plan: a.plan }, a.slot);
    }
    if (a.tuer === "lane-fort")
      return await tuer("/api/lanes", { repo: a.repo, attach: a.worktree, ...(a.slot !== undefined ? { slot: a.slot } : {}), ...a.dreier }, a.slot);
    return await tuer(`/api/slots/${a.slot}/open`, { cwd: a.cwd, ...(a.label ? { label: a.label } : {}), ...a.dreier, ...(a.plan ? { plan: a.plan } : {}), ...(a.fassung ? { fassung: a.fassung } : {}),
      ...(a.rechte ? { rechte: a.rechte } : {}), ...(a.profil ? { profil: a.profil } : {}), ...(a.bibliothek !== undefined ? { bibliothek: a.bibliothek } : {}),
      ...(a.sitz ? { sitz: a.sitz } : {}), ...(a.schwelle !== undefined ? { schwelle: a.schwelle } : {}), ...a.wahl, ...(a.agent ? { agent: a.agent } : {}) }, a.slot);
  } catch (e) {
    return nichtErreichbar(e);
  }
}

// EINE TÜR: ein 409 mit dem bewegten Plan startet nichts; jede andere Ablehnung steht, wie der Server sie schrieb
async function tuer(url: string, body: Record<string, unknown>, platz?: number): Promise<Antwort> {
  const res = await post(url, body);
  const j = rec(await res.json().catch(() => null));
  if (res.status === 409 && typeof j?.staleHash === "string")
    return { ok: false, fehler: "The plan moved since the preview, so nothing started. The window now shows the plan as it stands; Start takes that one.", bewegt: j };
  if (!res.ok) return { ok: false, fehler: typeof j?.error === "string" ? j.error : `The server answered ${res.status}.` };
  const slot = typeof j?.slot === "number" ? j.slot : platz;
  // die Session steht; dass ihre Packs nicht ankamen, bleibt sichtbar
  const hinweis = j?.packsDelivered === false ? typeof j.reason === "string" ? j.reason : "The session stands, but its packs did not arrive." : undefined;
  if (slot === undefined || !await revealStartedSlot(slot)) return { ok: false, fehler: "The session stands, but its slot did not appear within 5 seconds." };
  return { ok: true, slot, ...(hinweis ? { hinweis } : {}) };
}

// DIE TÜR DER MAIN nimmt keinen Plan. Eine Ablehnung steht mit Status und jedem weiteren Feld der Antwort (ein 503 trägt availability,
// recovery und affected neben dem Satz); existing:true heißt, das Program hat schon eine lebende MAIN, gegründet wurde nichts
async function gruendeMain(a: Extract<Auftrag, { tuer: "main" }>): Promise<Antwort> {
  const res = await post(`/api/programs/${encodeURIComponent(a.program)}/bootstrap-main`, { cwd: a.cwd, ...a.dreier });
  const j: unknown = await res.json().catch(() => null);
  const r = rec(j);
  if (!res.ok) {
    const { error, ...rest } = r ?? {};
    const mehr = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : "";
    return { ok: false, fehler: typeof error === "string" && error ? `Refused (${res.status}): ${error}${mehr}` : `Refused (${res.status}), with no readable reason${mehr}` };
  }
  const main = rec(rec(r?.program)?.main);
  if (r?.existing === true)
    return { ok: false, fehler: `The program already has a live MAIN${typeof main?.slot === "number" ? ` on slot ${main.slot}` : ""}. Nothing was founded.` };
  if (typeof r?.slot !== "number") return { ok: false, fehler: `The answer names no slot: ${JSON.stringify(j)}` };
  if (!await revealStartedSlot(r.slot)) return { ok: false, fehler: `The MAIN stands, but slot ${r.slot} did not appear within 5 seconds.` };
  return { ok: true, slot: r.slot };
}

// DIE BRANCH-SESSION: erst der Branch mit Board-Namen und Punkten (POST /api/branches), dann seine Session (POST /api/branches/open) mit
// dem Ziel als erster Nachricht. Steht der Branch schon (`gemacht`), startet nur die Session
async function oeffneBranch(a: Extract<Auftrag, { tuer: "branch" }>): Promise<Antwort> {
  let branch = a.gemacht;
  if (!branch) {
    const r = await post("/api/branches", { repo: a.repo, name: a.name, points: a.punkte, ...(a.bestehend ? { branch: a.bestehend } : {}), ...(a.base ? { base: a.base } : {}) });
    const j = rec(await r.json().catch(() => null));
    const ex = rec(j?.existing);
    if (r.status === 409 && ex && typeof ex.branch === "string" && typeof ex.name === "string")
      return { ok: false, fehler: `The name „${ex.name}“ is already carried in this repo by ${ex.branch}.`, vorhanden: { branch: ex.branch, name: ex.name } };
    if (!r.ok || typeof j?.branch !== "string") return { ok: false, fehler: `The branch was not created: ${typeof j?.error === "string" ? j.error : `answer ${r.status}`}` };
    branch = j.branch;
  }
  const r = await post("/api/branches/open", { repo: a.repo, branch, ...(a.aufgabe ? { aufgabe: a.aufgabe } : a.ziel ? { goal: a.ziel } : {}), ...a.dreier, ...(a.rechte ? { rechte: a.rechte } : {}), ...(a.profil ? { profil: a.profil } : {}),
    ...(a.bibliothek !== undefined ? { bibliothek: a.bibliothek } : {}), ...(a.sitz ? { sitz: a.sitz } : {}), ...a.wahl, ...(a.agent ? { agent: a.agent } : {}),
    ...(a.fassung ? { fassung: a.fassung } : {}) });
  const j = rec(await r.json().catch(() => null));
  // the start moved since the preview: nothing runs, the branch stands; the window reads the preview again and Start opens only the session
  if (r.status === 409 && typeof j?.staleHash === "string")
    return { ok: false, fehler: `„${a.name}“ stands, but its session did not start: the start changed since the preview. The window now shows it as it stands; Start opens the session with that one.`,
      bewegt: j, gemacht: branch };
  if (!r.ok || typeof j?.slot !== "number")
    return { ok: false, fehler: `„${a.name}“ stands with its points, its session did not start: ${typeof j?.error === "string" ? j.error : `answer ${r.status}`}`, gemacht: branch };
  if (!await revealStartedSlot(j.slot)) return { ok: false, fehler: `The session stands, but slot ${j.slot} did not appear within 5 seconds.` };
  return { ok: true, slot: j.slot };
}

// DIE PROGRAMS FÜR EINE MAIN, nur die aktiven, die freien zuerst. `zustand` ist health.occupancy des Servers (derselbe Vergleich, den
// bootstrap-main vor dem Gründen macht); eine Zeile mit offener Gründung oder ohne lesbare Belegung ist „unbekannt“, nie geraten frei
export type ProgZustand = "frei" | "alt" | "lebt" | "unbekannt";
export interface ProgZeile { id: string; titel: string; zustand: ProgZustand; slot: number | null }
export const waehlbar = (p: ProgZeile): boolean => p.zustand === "frei" || p.zustand === "alt";
export function progSagt(p: ProgZeile): string {
  if (p.zustand === "lebt") return `MAIN runs${p.slot !== null ? ` on slot ${p.slot}` : ""}`;
  if (p.zustand === "alt") return `old MAIN gone${p.slot !== null ? ` (slot ${p.slot})` : ""} — is replaced`;
  if (p.zustand === "frei") return "no MAIN";
  return "occupancy unknown";
}
function progZeile(x: unknown): ProgZeile | "inaktiv" | null {
  const r = rec(x);
  if (!r || typeof r.id !== "string" || !r.id) return null;
  if (r.status !== "active") return "inaktiv";
  const titel = typeof r.title === "string" && r.title.trim() ? r.title : r.id;
  const main = rec(r.main);
  const slot = typeof main?.slot === "number" ? main.slot : null;
  const occ = rec(r.health)?.occupancy;
  const zustand: ProgZustand = r.founding !== undefined && r.founding !== null ? "unbekannt"
    : occ === "live" ? "lebt" : occ === "stale" ? "alt" : occ === "unbound" ? "frei" : "unbekannt";
  return { id: r.id, titel, zustand, slot };
}
export async function liesPrograms(): Promise<{ zeilen: ProgZeile[]; inaktiv: number } | { fehler: string }> {
  try {
    const res = await api("/api/programs");
    const j = rec(await res.json().catch(() => null));
    if (!res.ok || !Array.isArray(j?.programs)) return { fehler: `The programs are not readable (answer ${res.status}).` };
    const zeilen: ProgZeile[] = [];
    let inaktiv = 0;
    for (const x of j.programs) {
      const p = progZeile(x);
      if (p === "inaktiv") inaktiv++;
      else if (p) zeilen.push(p);
    }
    const rang: Record<ProgZustand, number> = { frei: 0, alt: 1, lebt: 2, unbekannt: 3 };
    zeilen.sort((a, b) => rang[a.zustand] - rang[b.zustand] || a.titel.localeCompare(b.titel));
    return { zeilen, inaktiv };
  } catch {
    return { fehler: "The programs could not be loaded — the server is not reachable." };
  }
}

// die Branches eines Repos ohne Board-Namen, für „Bestehend“ (GET /api/branches → others)
export async function liesAndere(repo: string): Promise<{ zeilen: BranchOtherView[]; gesamt: number } | { fehler: string }> {
  try {
    const r = await api("/api/branches");
    const j = (await r.json().catch(() => null)) as BranchesView | { error?: string } | null;
    const zeile = j && "repos" in j ? j.repos.find((x) => x.repo === repo) : undefined;
    if (!r.ok) return { fehler: `The branches did not come (${(j && "error" in j && j.error) || r.status}).` };
    if (!zeile) return { fehler: "This repo is not on the board." };
    return { zeilen: zeile.others, gesamt: zeile.othersTotal };
  } catch {
    return { fehler: "The server is not reachable." };
  }
}
