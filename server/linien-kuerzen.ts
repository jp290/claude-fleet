// WIE VIELE LINIEN-RECORDS FLEET BEHÄLT (server.ts#writeLineageHandover; Strang AG: die Leiste links zeigt mehr als eine
// vorherige Session einer Linie). Bis dahin kürzte die globale Grenze nur abgelöste Records und liess jeden Kopf stehen: im Live-
// Zustand standen 200 Köpfe von 200 Linien, über der Grenze von 100, und jede Nachfolge strich die eben abgelöste Vorgängerin jeder Linie wieder.
// Die Leiste (successionLine, GET /api/slots/:n/succession) kam so nie weiter als eine Session zurück.
//
// Jetzt zwei Schnitte. Je Linie bleiben die jüngsten `jeLinie` Records; was darüber liegt und abgelöst ist, fällt (wie bisher). Über der globalen
// Grenze fallen danach ganze Linien ohne lebenden Halter, die am längsten ruhende zuerst; die Geschichte einer Linie, die ein Slot hält, trifft die
// globale Grenze nie. Die halten höchstens so viele Slots, wie es gibt, je `jeLinie` Records: das ist ihre Schranke. Rein.
export interface LinienRecord { lineageId: string; at: number; supersededBy: unknown }

export function kuerzeLinien<R extends LinienRecord>(alle: readonly R[], lebend: ReadonlySet<string>, jeLinie: number, max: number): R[] {
  const linien = new Map<string, R[]>();
  for (const r of alle) (linien.get(r.lineageId) ?? linien.set(r.lineageId, []).get(r.lineageId)!).push(r);
  const weg = new Set<R>();
  for (const linie of linien.values())
    for (const r of linie.slice(0, Math.max(0, linie.length - jeLinie))) if (r.supersededBy !== null) weg.add(r);
  let zahl = alle.length - weg.size;
  if (zahl > max) {
    const tote = [...linien].filter(([id]) => !lebend.has(id))
      .map(([, linie]) => ({ linie: linie.filter((r) => !weg.has(r)), zuletzt: Math.max(...linie.map((r) => r.at)) }))
      .sort((a, b) => a.zuletzt - b.zuletzt);
    for (const { linie } of tote) {
      if (zahl <= max) break;
      for (const r of linie) weg.add(r);
      zahl -= linie.length;
    }
  }
  return alle.filter((r) => !weg.has(r));
}
