// DIE EINTRÄGE DER PERSON FÜR DEN KLASSIFIZIERER (Richtung Schritt 4: „The classifier entries the person set belong to a setup's May and
// show in the share preview; a receiver takes them over only after their own look“; Entwurf an die Orchestratorin c3771987, ihr Ja b37020a7).
//
// Ein Eintrag ist ein Satz in Prosa, den Claude Codes Klassifizierer des Auto-Modus als Ausnahme von seinen Sperren liest (autoMode.allow,
// code.claude.com/docs/en/auto-mode-config). Claude Code liest autoMode nur aus den Einstellungen des Nutzers, den verwalteten und dem
// --settings der Zeile, nie aus einem Repo; die Einträge der Ebenen werden zusammengelegt. Darum:
// - Fleet schreibt nie in die Einstellungen der Person oder eines Empfängers. Was ein Agent wählt (`wahlen.klassifizierer`), geht beim Start in
//   das --settings dieses Sitzes, mit "$defaults" davor, damit die eingebauten Ausnahmen bleiben.
// - Die Wahl kommt nur aus der Hand der Person: das Speichern einer Session trägt sie nie, eine Datei gibt keine (sie erbittet sie, wie Rechte).
// - Die Einträge, die in den Einstellungen der Person stehen, gelten für jeden ihrer Claude-Sitze schon: die Fassung zeigt sie unter „Darf“ als
//   ihre eigenen, die nicht mitreisen. Ins Teilen kommt einer nur, wenn die Person ihn dort einzeln ankreuzt.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const KLASSIFIZIERER_MAX = 20;
export const KLASSIFIZIERER_SATZ_MAX = 600;
const DEFAULTS = "$defaults";

/** Ein Satz, wie er in einen Eintrag darf: eine Zeile Prosa, nicht leer, nicht "$defaults". */
const satzOk = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0 && s.length <= KLASSIFIZIERER_SATZ_MAX && !/[\r\n\0]/.test(s) && s.trim() !== DEFAULTS;

/** DIE WAHL AN DER TÜR UND IM AGENTEN: eine Liste von Sätzen, ohne Doppelte; ohne Feld oder leer keine Wahl. */
export function klassifiziererDerTuer(v: unknown): { ok: true; wahl: string[] | null } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, wahl: null };
  if (!Array.isArray(v) || v.length > KLASSIFIZIERER_MAX || !v.every(satzOk))
    return { ok: false, error: `klassifizierer is a list of up to ${KLASSIFIZIERER_MAX} classifier allow entries, each one line of 1 to ${KLASSIFIZIERER_SATZ_MAX} characters (not "$defaults")` };
  const wahl = [...new Set(v.map((s) => s.trim()))];
  return { ok: true, wahl: wahl.length ? wahl : null };
}

/** AN DER SELBST-TÜR nur, was die Öffnerin selbst trägt: ein Eintrag ist eine Ausnahme vom Klassifizierer, eine Session gibt keine weitere. */
export function klassifiziererWeiterAlsOeffnerin(wahl: readonly string[] | null, oeffnerin: readonly string[] | null): string[] {
  return (wahl ?? []).filter((s) => !(oeffnerin ?? []).includes(s));
}

/** Was das --settings der Zeile dazu bekommt: die Einträge als autoMode.allow, neben einer schon gesetzten Umgebung. Ohne Einträge bleibt es Byte für Byte. */
export function mitKlassifizierer<T extends { autoMode?: Record<string, unknown> }>(settings: T, liste: readonly string[] | null): T {
  if (!liste?.length) return settings;
  return { ...settings, autoMode: { ...settings.autoMode, allow: [DEFAULTS, ...liste] } };
}

/** DIE EIGENEN EINTRÄGE DER PERSON: autoMode.allow aus ihren Claude-Code-Einstellungen (`<claudeDir>/settings.json`), ohne "$defaults". Gelesen, nie geschrieben; eine
 *  fehlende oder unlesbare Datei sind keine Einträge. */
export function nutzerKlassifizierer(claudeDir: string): string[] {
  try {
    const s = JSON.parse(readFileSync(join(claudeDir, "settings.json"), "utf8")) as { autoMode?: { allow?: unknown } };
    const allow = s?.autoMode?.allow;
    return Array.isArray(allow) ? [...new Set(allow.filter((x): x is string => typeof x === "string" && x.trim().length > 0 && x.trim() !== DEFAULTS))] : [];
  } catch { return []; }
}

/** Die Zeilen der Fassung unter „Darf“: die Einträge der Person, die dieser Sitz aus ihren Einstellungen schon liest. */
// where the Fassung says the person's own entries come from: the one runtime place outside this module that would name the file reads it here
export const NUTZER_KLASSIFIZIERER_QUELLE = "~/.claude/settings.json#autoMode.allow (server/klassifizierer.ts#nutzerKlassifizierer)";
export const NUTZER_KLASSIFIZIERER_SATZ = "From your own Claude Code settings (autoMode.allow): this seat runs with them; they don't travel with a shared setup unless you tick them in Share…";
export const nutzerKlassifiziererText = (liste: readonly string[]): string => [NUTZER_KLASSIFIZIERER_SATZ, ...liste.map((s) => `- ${s}`)].join("\n");
