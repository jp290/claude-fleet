// EIN KIND IST NIE WEITER ALS SEINE ÖFFNERIN (Sicherheitsprüfung, Lauf „laeufe“, Befund F4): eine Session unter einer Schranke
// öffnete über POST /api/self/branches/open mit dem eigenen Self-Token eine Codex-Session ohne Sandbox und ohne Freigabe, denn
// server.ts#openBoardBranch nimmt Harness, permissions und rechte aus dem Body wie die Owner-Tür. Die Regel steht in
// docs/self-api.md §branches: eine Öffnerin unter einer Schranke (Klassifizierer, Sandbox, Freigabe) öffnet nur ihren eigenen
// Harness, mit ihren Schranken oder engeren; was der Body nicht nennt, erbt das Kind von ihr. Frei öffnet nur, wer keine
// Schranke hat: Claude Code in bypassPermissions (die Orchestratorin) oder Codex mit danger-full-access und approval never.
import { RECHTE_BEFEHLE, RECHTE_STANDARD, befehlAn, rechteAus, type Rechte } from "../session-rechte";
import { bundelMitRolle, ohneOwnerRechte, RECHTE_NUR_DURCH_OWNER, ROLLEN_BUENDEL, UEBERGABE_RECHT, wirksameMitRolle, type RechtRolle, type RolleBundel } from "./tuer-rechte";
import type { ClaudePermissionMode } from "./session-start";
import type { CodexPermissions } from "./types";

// was die Öffnerin selbst hat, vom Slot gelesen, nie vom Body: `harness` "claude" für den Standard-Adapter, `modus` der
// Permission-Mode ihres letzten Starts (nur Claude Code), `permissions` ihre Codex-Schranken (null: keine lesbaren)
export interface Oeffnerin {
  harness: string;
  // im eigenen Setup ohne gewählten Modus der, den Claude Code wählt (server/fassung-umfeld.ts#eigenerStartModus), also jeder seiner Modi
  modus: ClaudePermissionMode | string | null;
  permissions: CodexPermissions | null;
  rechte: Rechte | null;
  // Die Rollenansprüche der Öffnerin, aus denselben Prädikaten wie an ihren Türen (server.ts#rechteRollen).
  // Fehlt die Angabe, gilt sie als generic — die enge Annahme, nie die weite.
  rollen?: readonly RechtRolle[];
  // Das Rollenbundel der Öffnerin (server.ts#rolleBundelVon), wenn sie in einer Regal- oder gebildeten Rolle läuft:
  // wirksameMitRolle liest damit ihre echten Rechte statt des Bundels `generic`.
  rolle?: RolleBundel | null;
}

const SANDBOX = ["read-only", "workspace-write", "danger-full-access"] as const;
const APPROVAL = ["on-request", "never"] as const;
const ENGSTE: CodexPermissions = { sandbox: "read-only", approval: "on-request" };

// the seats that run another provider's model with the person's full local access (model-register.ts): the unfenced pi seats,
// and Google's agy, which on the Mac is the person's own agy without a fence (server.ts#AGY_MAC_HARNESS); on the Mac no
// unattended path starts one (server.ts asks it at the tick's row and variant gates, the start plan, the MAIN's release
// and dispatchTask), and no seat does, except a Claude or an agy seat bringing in agy (kindNieWeiter); otherwise only the person's own door
const UNGEZAEUNT_FREMD: readonly string[] = ["pi", "pi-unfenced", "pi-zai-unfenced", "agy"];
export const fremdUngezaeuntHier = (harness: unknown, platform: string = process.platform): boolean =>
  platform === "darwin" && typeof harness === "string" && UNGEZAEUNT_FREMD.includes(harness.trim().toLowerCase());

export function ohneSchranke(o: Oeffnerin): boolean {
  if (o.harness === "claude") return o.modus === "bypassPermissions";
  if (o.harness === "codex") return o.permissions?.sandbox === "danger-full-access" && o.permissions.approval === "never";
  return false;
}

// je Befehl der Rechte-Tabelle, wie frei die Session ihn hat: 0 gesperrt (deny), 1 der Klassifizierer entscheidet (keine
// Regel), 2 ohne Rückfrage (allow). Ohne Rechte gibt es keine Regel; „Dateien ändern“ setzt auch an keine (rechteRegeln).
function freiheit(r: Rechte | null, id: string): number {
  if (!r) return 1;
  if (!befehlAn(r, id)) return 0;
  return id === "dateien" ? 1 : 2;
}

type Antwort = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };
const nein = (was: string): { ok: false; error: string } =>
  ({ ok: false, error: `${was} — a session opens no seat wider than itself (docs/self-api.md §branches)` });

// Harness und Codex-Schranken eines Bodys (harness, permissions), wie jede Self-Tür ihn bekommt, die einen Spawn wählt: fehlende
// von der Öffnerin ergänzt, eine weitere abgelehnt. Die Aufgaben-Türen (POST /api/self/tasks, /api/self/tasks/:id/spawn) fragen
// nur das: eine Lane trägt keine `rechte`.
export function spawnNieWeiter(o: Oeffnerin, body: Record<string, unknown>, platform: string = process.platform): Antwort {
  // On the Mac, a seat of another provider without Fleet's fence would read the person's whole home (direction, limits:
  // other providers' models run only on the Workhorse). Only the person's own door starts one there; no opener does, with
  // or without a fence, and a pi seat the person opened opens no second one (an absent harness is the opener's own).
  const ziel = typeof body.harness === "string" && body.harness !== "" ? body.harness : o.harness;
  // a fenced opener asking for another harness keeps its own refusal below ("is not yours")
  if (fremdUngezaeuntHier(ziel, platform) && (ohneSchranke(o) || ziel === o.harness))
    return { ok: false, error: `harness ${ziel} runs another provider's model without Fleet's fence; on this Mac only the person's own door starts it — open pi-zai on the Workhorse instead` };
  if (ohneSchranke(o)) return { ok: true, body };
  const gefragt = body.harness === undefined || body.harness === null || body.harness === "" ? o.harness : body.harness;
  if (gefragt !== o.harness) return nein(`harness ${String(gefragt)} is not yours (${o.harness})`);
  const kind: Record<string, unknown> = { ...body, harness: o.harness };
  if (o.harness !== "codex") return { ok: true, body: kind };
  const eigen = o.permissions ?? ENGSTE;
  if (body.permissions === undefined) return { ok: true, body: { ...kind, permissions: { ...eigen } } };
  const p: unknown = body.permissions;
  const sandbox = p && typeof p === "object" && "sandbox" in p ? p.sandbox : null;
  const approval = p && typeof p === "object" && "approval" in p ? p.approval : null;
  const s = SANDBOX.findIndex((x) => x === sandbox), a = APPROVAL.findIndex((x) => x === approval);
  // eine unlesbare Angabe lehnt die Tür selbst ab (permissionsOf), mit ihrem eigenen Satz
  if (s >= 0 && a >= 0 && (s > SANDBOX.indexOf(eigen.sandbox) || a > APPROVAL.indexOf(eigen.approval)))
    return nein(`permissions ${SANDBOX[s]}/${APPROVAL[a]} are wider than yours (${eigen.sandbox}/${eigen.approval})`);
  return { ok: true, body: kind };
}

// der Body der Self-Tür, wie openBoardBranch ihn bekommt: dazu die `rechte` der Öffnerin. Die vier Schalter
// vergleicht nur eine Claude-Öffnerin; die Server-Rechte vergleicht JEDE Öffnerin, auch die ohne Schranke
// (Owner 2026-10-26: ein Recht, das die Öffnerin nicht hat, gibt sie nicht weiter). Ein Branch-Kind ist eine
// freie Session ohne Bindung, also generic — sein Rollenbundel bleibt sein eigenes.
// ...and Google's agy, behind the same bwrap fence (server.ts#AGY_HARNESS): agy does not start when the fence fails its self-test
const GEZAEUNTE_PI: readonly string[] = ["pi-zai", "pi-deepseek", "agy"];
// A PACK FOR THE FENCE: one whose harness list names only fenced harnesses (gezaeunter-sitz: "inside Fleet's fence") speaks of a
// fence. A seat that runs here without one (fremdUngezaeuntHier: agy on the Mac) does not get it, though its harness id is listed.
export const nurImZaun = (harnesses: readonly string[] | undefined, harness: string | null, platform: string = process.platform): boolean =>
  fremdUngezaeuntHier(harness, platform) && Array.isArray(harnesses) && harnesses.length > 0 && harnesses.every((h) => GEZAEUNTE_PI.includes(h));

// the Claude modes at least as wide as agy's own auto mode, the one mode agy runs in on the Mac (server/agy-mac.ts#agyMacZeile)
const AGY_MAC_MODUS_WEIT: readonly string[] = ["auto", "bypassPermissions"];
// AN AGY SEAT ON THE MAC CANNOT ASK FIRST: at a seat's own door, a start that would narrow the child's mode gets no agy there instead
// of an agy in auto: a mode below auto in the body, the position or the role, a seat from a position, an agent not from the owner
// (a stranger's file asks first, server/agenten.ts#agentDerTuer). The person's own door is not asked.
export function agyMacOhneEngereWahl(harness: unknown, w: { wahl: string | null; position: string | null; fremd: boolean; sitz: boolean },
  platform: string = process.platform): string | null {
  if (harness !== "agy" || !fremdUngezaeuntHier(harness, platform)) return null;
  const enger = [w.wahl, w.position].find((m) => m !== null && !AGY_MAC_MODUS_WEIT.includes(m));
  if (enger) return `permissionMode ${enger}: agy on this Mac runs only in its own auto mode — open a Claude seat in ${enger} instead`;
  if (w.fremd || w.sitz) return `a seat from a position or an agent not from the owner brings its own mode, and agy on this Mac runs only in its own auto mode — the person opens it at their own door`;
  return null;
}

// AN agy SEAT ON THE MAC opens its own builders (owner 2026-11-22, through Mein Agent: „[Zitat entfernt]“
// ): a Claude seat or a second agy seat, never in a wider mode than its own auto
// (oeffnerinOf reads it as Claude's auto) and with no right it lacks. Any other harness stays refused, as before.
const AGY_MAC_KINDER: readonly string[] = ["claude", "agy"];

export function kindNieWeiter(o: Oeffnerin, body: Record<string, unknown>, platform: string = process.platform,
  kindRolle: RolleBundel | null = null, ausSitz = false): Antwort {
  // Die eine Ausnahme (Owner 2026-10-29): eine Claude-Öffnerin öffnet auch einen GEZÄUNTEN pi-Sitz, pi-zai (GLM) oder pi-deepseek
  // (beide im selben bwrap-Zaun, nur ihr Worktree beschreibbar; schlägt der Selbsttest des Zauns fehl, startet pi nicht,
  // server.ts#PI_ZAI_FENCE_FAILED / #PI_DEEPSEEK_FENCE_FAILED). Weder pi-zai-unfenced, pi oder pi-unfenced noch ein anderer
  // Harness, und nur auf der Branch-Tür: die Aufgaben-Türen fragen spawnNieWeiter allein.
  // agy is fenced only where bwrap fences it: on the Mac it is the person's own agy. A Claude seat there brings one in (owner
  // 2026-11-22, through Mein Agent: a Claude seat on the Mac may bring in an agy seat, for a pair such as Opus
  // and Neon), in agy's own auto mode (server/agy-mac.ts#agyMacZeile has no way to drop agy's questions) and with no right
  // the opener lacks (the fence exception below compares them). An agy seat there brings in another one the same way (AGY_MAC_KINDER); no other opener and no task door (spawnNieWeiter) starts it.
  const agyOeffnet = o.harness === "agy" && fremdUngezaeuntHier(o.harness, platform);
  // an absent harness is the opener's own; only the agy opener's is filled in here, every other one keeps spawnNieWeiter's answer
  const ziel = typeof body.harness === "string" && body.harness !== "" ? body.harness : agyOeffnet ? o.harness : null;
  const holtAgy = (o.harness === "claude" || agyOeffnet) && ziel === "agy";
  if (ziel !== null && fremdUngezaeuntHier(ziel, platform) && !holtAgy)
    return { ok: false, error: `harness ${ziel} runs another provider's model without Fleet's fence; on this Mac only the person's own door starts it${ziel === "agy" ? ", a Claude seat or an agy seat" : ""}` };
  if (agyOeffnet && ziel !== null && !AGY_MAC_KINDER.includes(ziel))
    return nein(`harness ${ziel} is not yours (agy) — an agy seat on this Mac opens a Claude seat or an agy seat`);
  // agy here has one mode, its own auto (edits and safe commands without asking): an opener in a narrower mode, or one whose
  // rules forbid changing files (agy reads none of Claude Code's four switches, session-rechte.ts#rechteFuerHarness), would
  // hand on what it lacks
  if (holtAgy && fremdUngezaeuntHier("agy", platform)) {
    if (!AGY_MAC_MODUS_WEIT.includes(String(o.modus)))
      return nein(`harness agy starts in its own auto mode here, wider than yours (${o.modus ?? "none known"})`);
    if (o.rechte && !befehlAn(o.rechte, "dateien")) return nein("harness agy changes files in its own auto mode, and you may not change files");
  }
  const gezaeunt = o.harness === "claude" && typeof body.harness === "string" && GEZAEUNTE_PI.includes(body.harness) ? body.harness : null;
  // an agy opener on the Mac has no Codex limits to hand on, and spawnNieWeiter (the task doors' rule) starts no agy here:
  // its harness choice is settled above, the mode at the door (modusNichtWeiter, modusDerOeffnung), the rights below
  const gefaltet = agyOeffnet ? { ok: true as const, body: { ...body, harness: ziel } }
    : spawnNieWeiter(o, gezaeunt ? { ...body, harness: o.harness } : body, platform);
  const sp: Antwort = gefaltet.ok && gezaeunt ? { ok: true, body: { ...gefaltet.body, harness: gezaeunt } } : gefaltet;
  if (!sp.ok) return sp;
  const childBody = sp.body;
  // ein Recht, das nur der Owner gibt (tuer-rechte.ts#RECHTE_NUR_DURCH_OWNER), bekommt ein Kind nie: nicht im Body, nicht geerbt (W3 Auftrag 14)
  const genannt = childBody.rechte && typeof childBody.rechte === "object" ? (childBody.rechte as { recht?: unknown }).recht : undefined;
  const nurOwner = Array.isArray(genannt) ? genannt.filter((x): x is string => typeof x === "string" && (RECHTE_NUR_DURCH_OWNER as readonly string[]).includes(x)) : [];
  if (nurOwner.length) return nein(`rechte give ${nurOwner.join(", ")} — the owner gives it to one seat through his own door; a child never gets it`);
  const erbbar0 = ohneOwnerRechte(o.rechte);
  // EIN ROLLENLOSES KIND EINER ÖFFNERIN IN EINER ROLLE (Opus-Kritik A-small): nennt der Body keine `rechte` und keine
  // Rolle, erbt das Kind den Schnitt aus `generic` und dem echten Rollenbundel der Öffnerin (`buendel: "none"` + die
  // gemeinsamen Rechte), statt am fehlenden `text.concept.annotation` von `lead` zu scheitern — nie weiter als sie.
  const opener = wirksameMitRolle(o.rechte, o.rollen ?? ["generic"], o.rolle ?? null);
  const rolleSchmaler = kindRolle === null && !!o.rolle && ROLLEN_BUENDEL.generic.some((id) => !opener.has(id));
  const erbbar = body.rechte === undefined && rolleSchmaler
    ? { stufe: erbbar0?.stufe ?? RECHTE_STANDARD, an: [...(erbbar0?.an ?? [])], aus: [...(erbbar0?.aus ?? [])],
        buendel: "none" as const,
        recht: [...opener].filter((id) => id !== UEBERGABE_RECHT && !(RECHTE_NUR_DURCH_OWNER as readonly string[]).includes(id)) }
    : erbbar0;
  // Server-Rechte: der Body, sonst die Zusagen der Öffnerin; ein buendel im Body oder eine Rolle des Kindes (kindRolle)
  // bestimmt sein Bundel. Die Öffnerin zählt mit ihrem echten Rollenbundel (o.rolle, wirksameMitRolle) — auch bei raw === null,
  // sonst gäbe eine rollenbeschränkte Öffnerin einem rollenlosen Kind das breitere Bundel `generic`.
  // Kommen `rechte` aus einer Konstellations-Position ohne eigene Rolle (`ausSitz`, server/sitz-reise.ts#mitSitzWerten),
  // erbt sie ohne eigenes `buendel` denselben Schnitt aus `generic` und dem Rollenbundel der Öffnerin (ohne ihre
  // Owner-Zusagen), behält aber eigene `recht`-Einträge der Position, damit die Schranke unten weiter jeden Überschuss abweist.
  let raw = childBody.rechte === undefined ? erbbar : childBody.rechte;
  let r = raw === null ? null : rechteAus(raw);
  let gefaltetAusSitz = false;
  if (ausSitz && rolleSchmaler && r && !r.buendel) {
    const basis = new Set(bundelMitRolle(o.rechte, o.rollen ?? ["generic"], o.rolle ?? null));
    const schnitt = ROLLEN_BUENDEL.generic.filter((id) => id !== UEBERGABE_RECHT
      && !(RECHTE_NUR_DURCH_OWNER as readonly string[]).includes(id) && basis.has(id));
    r = { ...r, buendel: "none", recht: [...new Set([...(r.recht ?? []), ...schnitt])] };
    raw = r;
    gefaltetAusSitz = true;
  }
  // unlesbare Rechte gehen unverändert weiter: openBoardBranch lehnt sie mit seinem eigenen Satz ab
  if (raw === null || r) {
    const child = wirksameMitRolle(r, ["generic"], kindRolle);
    const weiter = [...child].filter((id) => !opener.has(id)).sort();
    if (weiter.length) {
      const ausweg = kindRolle === null && o.rolle ? ' (give it a shelf role such as builder, checker, researcher or lead, or pass rechte with buendel: "none")' : "";
      return nein(`rechte give ${weiter.join(", ")} more than yours${ausweg}`);
    }
  }
  const ergebnisBody = gefaltetAusSitz ? { ...childBody, rechte: r } : childBody;
  // Ohne Angabe erbt das Kind die Zusagen der Öffnerin auf jedem Harness; ohne solche bleibt der Body wie er war.
  if (body.rechte === undefined && erbbar !== null) return { ok: true, body: { ...childBody, rechte: erbbar } };
  // Die vier Schalter bleiben Claude Codes, und eine Öffnerin ohne Schranke gibt ihre eigenen weiter wie bisher. Ein agy-Sitz am Mac
  // vergleicht sie wie eine Claude-Öffnerin: sein Claude-Kind bekommt keinen Schalter freier, als Fleet ihn für ihn festhält.
  if (ohneSchranke(o) || (o.harness !== "claude" && !agyOeffnet)) return gefaltetAusSitz ? { ok: true, body: ergebnisBody } : sp;
  if (body.rechte === undefined) return { ok: true, body: { ...childBody, rechte: erbbar } };
  const schalter = body.rechte === null ? null : r;
  const weiter = body.rechte === null || schalter ? RECHTE_BEFEHLE.filter((b) => freiheit(schalter, b.id) > freiheit(o.rechte, b.id)) : [];
  return weiter.length ? nein(`rechte give ${weiter.map((b) => b.id).join(", ")} more than yours`) : gefaltetAusSitz ? { ok: true, body: ergebnisBody } : sp;
}
