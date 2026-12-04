// GEPARKTE OWNER-SENDUNGEN AUF DER PLATTE (Mangel 351 / Z 362): was hinter einem Entwurf des
// Owners im Composer wartet (`POST /send` mit `whenFree` oder ein Task-Kommentar), trägt keine
// Closures und hat keinen anderen Speicherort — ein Neustart darf es nicht still verlieren.
//
// Fleet-eigene geparkte Sendungen (`fleet` gesetzt) tragen Closures und kommen nach einem Neustart
// aus ihren eigenen Datensätzen (`messages.entries`, `fleetEvents`, `fleetReports`, `autos`, …)
// zurück; hier werden ausschließlich Owner-Einträge gesichert und beim Start streng geprüft wieder
// eingelesen. Eine kaputte Zeile wird verworfen, nie ganz `fleet.json`.
import type { SlotStreamOccupant } from "./types";

export interface PersistedSendReceiver {
  slot: number;
  openedAt: number;
  sessionId: string | null;
}

// the seat that sent through the owner's door with its self token beside the owner credential (server.ts POST /send): its slot and occupant
export type OwnerAbsender = { slot: number; openedAt: number };

export interface PersistedParkedSend {
  sendId: string;
  occupant: SlotStreamOccupant;
  receiver: PersistedSendReceiver;
  text: string;
  submit: boolean;
  parkedAt: number;
  deadlineAt: number;
  holds: number;
  nextProbeAt: number;
  draftChars: number;
  // absent = the person sent it (the board, the owner's own shell); a seat's own send carries it, so the journal line and the pause mark name it
  // once the tick types, also after a restart
  von?: OwnerAbsender;
}

export function parkedSendsForDisk(
  list: readonly (PersistedParkedSend & { fleet?: unknown })[],
): PersistedParkedSend[] {
  const out: PersistedParkedSend[] = [];
  for (const p of list) {
    if (p.fleet) continue;
    out.push({
      sendId: p.sendId,
      occupant: { slot: p.occupant.slot, openedAt: p.occupant.openedAt, selfToken: p.occupant.selfToken },
      receiver: { slot: p.receiver.slot, openedAt: p.receiver.openedAt, sessionId: p.receiver.sessionId },
      text: p.text,
      submit: p.submit,
      parkedAt: p.parkedAt,
      deadlineAt: p.deadlineAt,
      holds: p.holds,
      nextProbeAt: p.nextProbeAt,
      draftChars: p.draftChars,
      ...(p.von ? { von: { slot: p.von.slot, openedAt: p.von.openedAt } } : {}),
    });
  }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPositiveInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;

export function restoreParkedSends(raw: unknown, maxPerSlot: number): PersistedParkedSend[] {
  if (!Array.isArray(raw) || maxPerSlot < 1) return [];
  const out: PersistedParkedSend[] = [];
  const seenIds = new Set<string>();
  const perSlot = new Map<number, number>();
  for (const row of raw) {
    if (!isObj(row)) continue;
    if (typeof row.sendId !== "string" || !row.sendId || seenIds.has(row.sendId)) continue;
    if (!isObj(row.occupant) || !isPositiveInt(row.occupant.slot)
      || !isFiniteNum(row.occupant.openedAt) || typeof row.occupant.selfToken !== "string") continue;
    if (!isObj(row.receiver) || !isPositiveInt(row.receiver.slot)
      || !isFiniteNum(row.receiver.openedAt)
      || !(row.receiver.sessionId === null || typeof row.receiver.sessionId === "string")) continue;
    if (typeof row.text !== "string" || typeof row.submit !== "boolean") continue;
    if (!isFiniteNum(row.parkedAt) || !isFiniteNum(row.deadlineAt) || !isFiniteNum(row.nextProbeAt)) continue;
    if (!isPositiveInt(row.holds) || !isFiniteNum(row.draftChars) || row.draftChars < 0) continue;
    const count = perSlot.get(row.occupant.slot) ?? 0;
    if (count >= maxPerSlot) continue;
    seenIds.add(row.sendId);
    perSlot.set(row.occupant.slot, count + 1);
    out.push({
      sendId: row.sendId,
      occupant: { slot: row.occupant.slot, openedAt: row.occupant.openedAt, selfToken: row.occupant.selfToken },
      receiver: { slot: row.receiver.slot, openedAt: row.receiver.openedAt, sessionId: row.receiver.sessionId },
      text: row.text,
      submit: row.submit,
      parkedAt: row.parkedAt,
      deadlineAt: row.deadlineAt,
      holds: row.holds,
      nextProbeAt: row.nextProbeAt,
      draftChars: row.draftChars,
      // an unreadable sender drops only itself: the text still goes, as the person's, as it did before senders were kept
      ...(isObj(row.von) && isPositiveInt(row.von.slot) && isFiniteNum(row.von.openedAt)
        ? { von: { slot: row.von.slot, openedAt: row.von.openedAt } } : {}),
    });
  }
  return out;
}
