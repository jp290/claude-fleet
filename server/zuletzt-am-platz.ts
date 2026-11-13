// WER ZULETZT AUF DEM PLATZ SASS: ein freier Platz nennt eine Zeit lang die Sitzung, die zuletzt dort saß, zeigt, womit sie endete,
// und startet sie wieder, wo das Sinn macht; am Anfang einfach, ein festes Fenster ohne Einstellung.
//
// Ein freier Platz, dessen letzte Belegung vor weniger als ZULETZT_FENSTER_MS endete, nennt sie auf dem Board: ihren Namen und wann sie
// endete, ihr Gespräch zum Lesen und einen Neustart, der vorher seinen Preis nennt. Die eine Quelle ist die Start-Historie
// (server/start-historie.ts): jede Belegung hat dort ihre Startzeile, und ihr Ende kommt als Nachtrag `ende` dazu (teardownSlotOccupant).
// Die jüngste Startzeile eines Platzes entscheidet: trägt sie kein Ende, sitzt dort jemand oder das Ende ist älter als dieser Nachtrag, und
// der Platz nennt niemanden. So überlebt die Zeile einen Neustart von Fleet, und eine neue Belegung löscht sie, ohne dass jemand aufräumt.
// Rein: server.ts liest die Historie und hält das Buch.
import type { StartEintrag } from "./start-historie";

// EIN FESTES FENSTER, 24 STUNDEN: der Owner nannte zwei Stunden bis 24 h; ein Sitz, der am Abend endet, wird oft erst am Morgen wieder angesehen, und zwei
// Stunden wären dann schon vorbei. Eine Einstellung oder eine Regel nach seiner Inaktivität gibt es in dieser ersten Form nicht.
export const ZULETZT_FENSTER_MS = 24 * 3600_000;

/** Die letzte Belegung eines freien Platzes, wie die Türen sie lesen. */
export interface Zuletzt {
  slot: number; openedAt: number; endedAt: number; why: string;
  // der Name, den der Owner ihr gab (das Label beim Ende, sonst beim Start); null = sie hatte keinen
  label: string | null;
  cwd: string; harness: string | null; model: string | null; effort: string | null;
  sessionId: string | null; permissionMode: string | null; rechte: StartEintrag["rechte"];
  // der Board-Branch einer Branch-Session; eine Lane (Branch ohne Repo in der Historie) hat ihren eigenen Weg zurück, über ihre Karte
  branch: { repo: string; branch: string } | null; lane: boolean;
  // the seat that opened it (its openedBy nachtrag); a start again brings it back, so its children, its cap and its mailbox stay as they were
  openedBy: StartEintrag["openedBy"];
}

/** Die jüngste Belegung je Platz, wenn sie ein Ende trägt. `eintraege` wie liesHistorie sie gibt (neueste zuerst). */
export function zuletztAusHistorie(eintraege: readonly StartEintrag[]): Map<number, Zuletzt> {
  const juengste = new Map<number, StartEintrag>();
  for (const e of eintraege) {
    const da = juengste.get(e.slot);
    if (!da || e.openedAt > da.openedAt) juengste.set(e.slot, e);
  }
  const out = new Map<number, Zuletzt>();
  for (const [slot, e] of juengste) {
    if (!e.ende) continue;
    out.set(slot, { slot, openedAt: e.openedAt, endedAt: e.ende.at, why: e.ende.why, label: e.ende.label ?? e.label, cwd: e.cwd,
      harness: e.harness, model: e.model, effort: e.effort, sessionId: e.ende.sessionId, permissionMode: e.ende.permissionMode, rechte: e.rechte,
      branch: e.branch && e.repo ? { repo: e.repo, branch: e.branch } : null, lane: !!e.branch && !e.repo, openedBy: e.openedBy });
  }
  return out;
}

/** Steht die Zeile noch? Nur auf einem freien Platz und nur im Fenster. */
export const zuletztSichtbar = (z: Zuletzt | undefined, frei: boolean, jetzt: number): z is Zuletzt =>
  !!z && frei && jetzt - z.endedAt >= 0 && jetzt - z.endedAt < ZULETZT_FENSTER_MS;

/** Der Name auf dem Board: der, den sie trug, sonst ihr Ordner. */
export const zuletztName = (z: Pick<Zuletzt, "label" | "cwd">): string =>
  z.label?.trim() || z.cwd.split("/").filter(Boolean).at(-1) || z.cwd;

/** Darf sie hier wieder starten? Die Gründe, aus denen nicht, in den Worten, die das Board zeigt. */
export function neustartGrund(z: Zuletzt, fakten: { harnessId: string; transkript: boolean; laeuftWoanders: number | null; ordner: boolean }): string | null {
  if (z.lane) return "a lane goes on from its card, not from here";
  if (fakten.harnessId !== "claude") return "only a Claude seat starts again here";
  if (!z.sessionId) return "Fleet does not know which conversation it held";
  if (!fakten.ordner) return "its folder is gone";
  if (!fakten.transkript) return "its conversation is no longer on this Mac";
  if (fakten.laeuftWoanders !== null) return `its conversation runs in place ${fakten.laeuftWoanders}`;
  return null;
}

/** Die 409 an jeder dieser Türen für einen Sitz: lesen und neu starten ist die Tür des Owners. */
export const ZULETZT_NUR_OWNER = {
  error: "missing right `owner`: reading an ended seat's conversation and starting it again is the owner's door (his token) — a seat's pass opens neither",
  missingRight: "owner",
} as const;
