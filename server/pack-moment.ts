// DER MOMENT AN DER TÜR (context-moment.ts): der Server liest Fleets Register und die Quellen aus seinem eigenen Checkout und gibt den
// Abschnitt eines Packs einmal je Belegung mit, in der Antwort der Tür (seats/open, branches/land) oder im Text eines Ereignisses
// (der Schwellen-Hinweis, server/succession.ts#hintText). Gemerkt wird nur im Speicher: nach einem Neustart kommt der Abschnitt einer
// Belegung höchstens noch einmal, und das kostet höchstens MOMENT_MAX_BYTES.
import { readFileSync } from "node:fs";
import { istOeffnerin } from "../src/linie";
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

/** Das Feld `moment` einer Tür-Antwort an den Sitz, der sie rief (`harness`), oder nichts: einmal je Belegung, nur wenn
 *  das Register für diese Tür einen trägt, der für diesen Harness gilt — und nicht, wenn der Sitz denselben Pack schon
 *  wörtlich in seinem Start trägt (`schonImStart`, Opus-Kritik B5: keine Doppelung von `setting-up-agents` auf `lead`). */
export function momentFeld(buch: MomentBuch, root: string, belegung: string, door: MomentDoor, on: MomentOn,
  harness: string | null, schonImStart?: ReadonlySet<string>): { moment?: MomentLieferung } {
  const l = momentAus(root, { door }, on, harness);
  if (!l || schonImStart?.has(l.pack)) return {};
  return buch.nimm(belegung, door, on) ? { moment: l } : {};
}

/** Der getippte Abschnitt eines Ereignisses (eine Zeile) für einen Sitz mit `harness`, oder undefined. Ob es die erste Zustellung ist,
 *  weiß der Aufrufer. */
export function ereignisMoment(root: string, event: MomentEvent, harness: string | null): string | undefined {
  const l = momentAus(root, { event }, "first", harness);
  return l ? getippterMoment(l) : undefined;
}

/** DER MOMENT FÜR DEN SITZ, DER FÜR EINEN ANDEREN ARBEITET (`opened-by-seat`): eine Notiz Fleets, die VOR dem Auftrag steht, in Klammern wie die
 *  Zeile „[opened by …]“ und als nicht zum Auftrag gehörig benannt. So bekommt sharpen3 („this whole message, word for word“, die letzte Zeile
 *  eines geschärften Auftrags) sie nie als Teil des Auftrags, und die letzte Zeile bleibt die letzte. Leer, wenn das Register für den Harness
 *  des Kindes keinen Moment trägt. */
export function oeffnungsNotiz(root: string, harness: string | null): string | undefined {
  const m = ereignisMoment(root, "opened-by-seat", harness);
  return m ? `[Fleet, not part of your order: ${m}]` : undefined;
}
/** Der Vorspann der ersten Nachricht: die Zeile der Öffnerin und dahinter die Notiz. Der Auftrag folgt nach einer Leerzeile. */
export function oeffnungsVorspann(root: string, vorn: string, harness: string | null): string {
  const n = oeffnungsNotiz(root, harness);
  return n ? `${vorn} ${n}` : vorn;
}
/** Die erste Nachricht mit Ziel: Vorspann, Leerzeile, das Ziel wörtlich. Ohne Notiz bleibt sie, wie sie war: Zeile und Ziel in einer Zeile. */
export function oeffnungsNachricht(root: string, vorn: string, ziel: string, harness: string | null): string {
  const n = oeffnungsNotiz(root, harness);
  return n ? `${vorn} ${n}\n\n${ziel}` : `${vorn} ${ziel}`;
}
/** OHNE ZIEL bringt die erste Postfach-Nachricht der Öffnerin den Moment, einmal je Belegung des Kindes: der Sitz ist offen, bis eine
 *  Zustellung mit der Notiz in seiner Pane stand oder eine Nachricht der Öffnerin an ihn gelesen ist. Ob die Pane die Annahme beobachten
 *  kann, ändert daran nichts (ein pi-, Codex- oder Container-Sitz quittiert nie durch das Tippen, server/postfach-zustellen.ts#postfachReceiptIds);
 *  ein Versuch, der nichts tippte, verliert sie nicht. Die Öffnerin ist eine Linie (src/linie.ts#istOeffnerin): nach ihrer Nachfolge bringt
 *  die erste Nachricht der Nachfolgerin die Notiz, wenn noch keine kam. Nur im Speicher: nach einem Neustart kommt sie nicht mehr. */
export interface OffenerMoment {
  readonly von: { readonly slot: number; readonly openedAt: number; readonly cwd: string | null; readonly linie?: string | null };
  readonly harness: string | null;
}
type Sitz = { slot: number; cwd: string | null; linie?: string | null };
/** Kommt eine Nachricht von der Öffnerin? Von genau ihrer Belegung, oder von einem lebenden Sitz in ihrer Linie (`sitz`: die Belegung,
 *  die die Nachricht schrieb, solange sie lebt). */
export function vonDerOeffnerin(m: OffenerMoment, from: { slot: number; openedAt: number }, sitz: Sitz | undefined): boolean {
  if (from.slot === m.von.slot && from.openedAt === m.von.openedAt) return true;
  return !!sitz && !!m.von.cwd && istOeffnerin(sitz, { slot: m.von.slot, cwd: m.von.cwd, linie: m.von.linie ?? null });
}
export class OeffnungsMomente {
  private readonly offen = new Map<string, OffenerMoment>();
  merke(slot: number, openedAt: number, m: OffenerMoment): void { this.offen.set(`${slot}:${openedAt}`, m); }
  von(slot: number, openedAt: number): OffenerMoment | undefined { return this.offen.get(`${slot}:${openedAt}`); }
  erledigt(slot: number, openedAt: number): void { this.offen.delete(`${slot}:${openedAt}`); }
}
