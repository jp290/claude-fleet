// WAS EINE SESSION DARF, VON DER TÜR BIS IN IHRE STARTZEILE (Auftrag session-ui-bau.md A, Owner 19.10. 08:5x: „[Zitat entfernt]“
// ; Urteil 09:5x Punkt 5). Das Fenster „[Zitat entfernt]“ schickt `rechte` an /api/slots/:id/open
// oder /api/branches/open; der Slot hält sie (Slot.rechte, persistiert, auch für Neustart und Nachfolge), und jede Startzeile eines
// Claude-Code-Slots trägt sie als `permissions` im `--settings` und als einen Satz im Systemprompt (server.ts#agentCmd). Gesetzt wird nur
// beim Start; die Tabelle und der weiche Zaun stehen in session-rechte.ts.
import { istRechtId, RECHT_IDS, RECHTE_BEFEHLE, RECHTE_STUFEN, befehlAn, rechteAus, rechteFuerHarness, rechteRegeln, type Rechte } from "../session-rechte";

// the level as the session reads it in its rights sentence (the picker's own words stay in session-rechte.ts)
const STUFE_IM_SATZ: Readonly<Record<string, string>> = { lesen: "read only", bauen: "build", landen: "land", deployen: "deploy" };

// der Body einer Tür: fehlt `rechte`, startet die Session wie bisher ohne Regeln. `recht` und `buendel` gelten auf
// jedem Harness; die vier Schalter (`stufe`, `an`, `aus`) bleiben Claude Codes und werden auf einem anderen Harness
// auf die Standardstufe mit leeren Listen gesetzt, nie angewendet (Owner 2026-10-26).
export function rechteDerTuer(body: Record<string, unknown> | null, harness: string):
  { ok: true; rechte: Rechte | null } | { ok: false; error: string } {
  const v = body?.rechte;
  if (v === undefined || v === null) return { ok: true, rechte: null };
  // Ein unbekanntes Recht wird MIT SEINEM NAMEN abgewiesen, nie still fallen gelassen.
  const roh = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
  const unbekannt = roh && Array.isArray(roh.recht) ? roh.recht.filter((id) => !istRechtId(id)) : [];
  if (unbekannt.length)
    return { ok: false, error: `rechte names unknown right(s): ${unbekannt.map(String).join(", ")} — valid right ids: ${RECHT_IDS.join(", ")}` };
  if (roh && roh.buendel !== undefined && roh.buendel !== "none")
    return { ok: false, error: `rechte.buendel must be "none"` };
  const r = rechteAus(v);
  if (!r) return { ok: false, error: `rechte must be { stufe?: ${RECHTE_STUFEN.map((s) => s.id).join("|")}, an?: [id], aus?: [id], recht?: [id], buendel?: "none" } with switch ids from ${RECHTE_BEFEHLE.map((b) => b.id).join(", ")} and right ids from ${RECHT_IDS.join(", ")}, none both an and aus` };
  return { ok: true, rechte: rechteFuerHarness(r, harness) };
}

// was fleet.json für einen Slot hält: lesbare Rechte auf jedem Harness; die Schalter eines fremden Harness
// bleiben gespeichert, aber neutralisiert, damit ein Harnesswechsel kein Recht verliert.
// `nurMarke` liest nur dieser Weg, aus Fleets eigenem Zustand: rechteAus liest auch Körper und Dateien, und die dürften sich damit Regeln erlassen
export const rechteGeladen = (raw: unknown, harness: string): Rechte | null => {
  const r = rechteFuerHarness(rechteAus(raw), harness);
  return r && (raw as { nurMarke?: unknown }).nurMarke === true && r.recht?.length === 1 && r.recht[0] === "owner.bot" ? { ...r, nurMarke: true } : r;
};

// der Teil des `--settings` der Startzeile; ohne Rechte nichts, damit eine Zeile ohne sie Byte für Byte bleibt
export const rechteSettings = (r: Rechte | null): { permissions?: { allow: string[]; deny: string[] } } =>
  r && !r.nurMarke ? { permissions: rechteRegeln(r) } : {};

// der Satz, den die Session im Systemprompt liest, damit sie weiß, was sie selbst erledigen darf. Er nennt, wer ihn hält
// (Systemkonzept „where only the harness's fence holds a limit, the start brief says so“; Richtung Schritt 4, Entwurf
// rechte.md 2): Claude Codes permissions aus dem `--settings`, nicht Fleets Türen — neben FLEET SERVER RIGHTS, die die Türen prüfen.
export function rechteSatz(r: Rechte): string {
  if (r.nurMarke) return ""; // die Marke „mein Bot“ ist keine Stufe: eine Zeile ohne sie bleibt Byte für Byte
  const stufe = STUFE_IM_SATZ[r.stufe] ?? r.stufe;
  const erlaubt = RECHTE_BEFEHLE.filter((b) => befehlAn(r, b.id)).map((b) => b.befehl);
  const gesperrt = RECHTE_BEFEHLE.filter((b) => !befehlAn(r, b.id)).map((b) => b.befehl);
  return `FLEET RIGHTS (level “${stufe}”, held by Claude Code's permission rules, not by Fleet's doors): allowed ${erlaubt.length ? erlaubt.join(", ") : "none of these"}; `
    + `blocked ${gesperrt.length ? gesperrt.join(", ") : "none of these"}. If you need something that is blocked, ask the owner.`;
}

// THE SENTENCE BESIDE THE RULES OF THE OWNER'S KEY (session-start.ts#keyReadDeny): what they hold and what not, since only the harness
// holds them (system concept „[Zitat entfernt]“). A Claude line that carries the rules carries it too,
// except a slim start: a seat in its own setup to which Fleet appends no other text keeps its rules in the settings and gets no text
// (README „Slim start … without Fleet's additions“), see schluesselSatzDabei.
export const SCHLUESSEL_SATZ = "OWNER'S KEY: Claude Code's rules deny you reading Fleet's fleet.json and .env; that stops a plain read, not a script, and the key is the person's alone.";

/** Trägt dieser Claude-Start den Satz zum Owner-Schlüssel? `regeln`: die Zeile trägt die Leseregeln (Claude mit Rolle); `eigen`: ein Sitz im
 *  eigenen Setup (eigenes-setup.ts#eigenesSetup); `daneben`: Fleets übriger Text auf dieser Zeile. Ein einfacher Start bleibt ohne Text. Rein. */
export const schluesselSatzDabei = (f: { regeln: boolean; eigen: boolean; daneben: readonly (string | null)[] }): boolean =>
  f.regeln && (!f.eigen || f.daneben.some(Boolean));
