// THE COST CHIP ON A SEAT ROW (server.ts#kostenReading serves `cost` and, without a number, `costUnknown`).
// A reading like the ctx beside it: one muted tone, no threshold, no alarm.

export interface Kosten { usd: number; lineUsd: number | null; lineSessions: number | null }

/** Read at a glance, at most five characters: two decimals under $1, one under $10, whole dollars above, thousands as k. */
export function kostenKurz(usd: number): string {
  const v = Math.max(0, usd);
  if (Number(v.toFixed(2)) < 1) return `$${v.toFixed(2)}`;
  if (Number(v.toFixed(1)) < 10) return `$${v.toFixed(1)}`;
  if (Math.round(v) < 1000) return `$${Math.round(v)}`;
  return `$${(v / 1000).toFixed(1)}k`;
}

const genau = (usd: number): string => `$${usd.toFixed(2)}`;
const ART = "API price, not your subscription";

/** The hover (and, on a phone, the tap): what the number is, exactly, and the line's sum when the seat has predecessors. */
export function kostenTitel(k: Kosten | null, unknown: string | null | undefined): string {
  if (!k) return `Cost: ${unknown ?? "none"}. Not $0.`;
  return [`Cost so far: ${genau(k.usd)} for this session and its helpers (subagents), at ${ART}.`,
    ...(k.lineUsd !== null && k.lineSessions !== null ? [`With its predecessors in this seat: ${genau(k.lineUsd)} over the ${k.lineSessions} sessions Fleet has a number for.`] : [])].join("\n");
}
