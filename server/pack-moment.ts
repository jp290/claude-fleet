// DER MOMENT AN DER TÜR (context-moment.ts): der Server liest Fleets Register und die Quellen aus seinem eigenen Checkout und gibt den
// Abschnitt eines Packs einmal je Belegung mit, in der Antwort der Tür (seats/open, branches/land) oder im Text eines Ereignisses
// (der Schwellen-Hinweis, server/succession.ts#hintText). Gemerkt wird nur im Speicher: nach einem Neustart kommt der Abschnitt einer
// Belegung höchstens noch einmal, und das kostet höchstens MOMENT_MAX_BYTES.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTEXT_MANIFEST_PATH } from "../context-manifest";
import { resolveContextHarness } from "../context-plan";
import { getippterMoment, momentLieferung, type MomentDoor, type MomentEvent, type MomentLieferung, type MomentOn,
  type RegisterEintrag } from "../context-moment";

const liesOder = (pfad: string): string | null => { try { return readFileSync(pfad, "utf8"); } catch { return null; } };

/** Die Lieferung aus dem Register unter `root` (Fleets Checkout) an einen Sitz mit `harness` (Slot.harness, null = Claude), frisch gelesen:
 *  ein Land ändert sie ohne Neustart. */
export function momentAus(root: string, wo: { door: MomentDoor } | { event: MomentEvent }, on: MomentOn, harness: string | null): MomentLieferung | null {
  const roh = liesOder(join(root, CONTEXT_MANIFEST_PATH));
  let register: unknown;
  try { register = roh === null ? null : JSON.parse(roh); } catch { register = null; }
  if (!Array.isArray(register)) return null;
  const innen = (p: string): string | null => p.startsWith("/") || p.split("/").includes("..") ? null : liesOder(join(root, p));
  return momentLieferung(register as RegisterEintrag[], wo, on, resolveContextHarness(harness), innen);
}

/** Einmal je Belegung und Moment: `nimm` sagt, ob diese Belegung ihn jetzt zum ersten Mal bekommt, und merkt es. */
export class MomentBuch {
  private readonly gegeben = new Set<string>();
  nimm(belegung: string, wo: string, on: MomentOn): boolean {
    const key = `${belegung}\u0000${wo}\u0000${on}`;
    if (this.gegeben.has(key)) return false;
    this.gegeben.add(key);
    return true;
  }
}

/** Das Feld `moment` einer Tür-Antwort an den Sitz, der sie rief (`harness`), oder nichts: einmal je Belegung, und nur wenn das Register
 *  für diese Tür einen trägt, der für diesen Harness gilt. */
export function momentFeld(buch: MomentBuch, root: string, belegung: string, door: MomentDoor, on: MomentOn,
  harness: string | null): { moment?: MomentLieferung } {
  const l = momentAus(root, { door }, on, harness);
  return l && buch.nimm(belegung, door, on) ? { moment: l } : {};
}

/** Der getippte Abschnitt eines Ereignisses (eine Zeile) für einen Sitz mit `harness`, oder undefined. Ob es die erste Zustellung ist,
 *  weiß der Aufrufer. */
export function ereignisMoment(root: string, event: MomentEvent, harness: string | null): string | undefined {
  const l = momentAus(root, { event }, "first", harness);
  return l ? getippterMoment(l) : undefined;
}
