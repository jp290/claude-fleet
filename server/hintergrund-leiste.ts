// THE BAR SEES BACKGROUND WORK (strand Y: a seat whose agent runs does not stand as resting in Fleet's
// UI). The bar's dot read only the pane's last output (src/client.ts#outputState), so a
// seat whose turn was over while its subagents ran stood there as resting. What runs beside the turn is already known per seat
// (server/live-state.ts: the footer under the input field and the transcript's starts and notifications, backgroundOf); the
// chat view read it only for the pane on screen. This look reads it for every Claude seat once a tick and keeps the number of
// running subagents for the slot row. A background command alone does not count (src/livestate.ts#backgroundCount).
// Pure apart from what it is handed: no tmux, no file, no clock of its own.
export interface HintergrundSitz { id: number; openedAt: number }
interface Gesehen { openedAt: number; agents: number; at: number }

export function createHintergrundLeiste(deps: {
  // the seats to look at now: Claude seats with a pane, awake
  sitze: () => HintergrundSitz[];
  // what runs beside the seat's turn (server/live-state.ts#createLiveReader read → background)
  lesen: (id: number) => Promise<{ agents: number }>;
  now: () => number;
  // a reading older than this says nothing any more (the tick stopped, or the seat left the list)
  frischMs: number;
}) {
  const gesehen = new Map<number, Gesehen>();
  let laeuft = false;
  return {
    async tick(): Promise<void> {
      if (laeuft) return;
      laeuft = true;
      try {
        for (const s of deps.sitze()) {
          let agents: number;
          try { agents = (await deps.lesen(s.id)).agents; } catch { continue; }
          gesehen.set(s.id, { openedAt: s.openedAt, agents, at: deps.now() });
        }
      } finally { laeuft = false; }
    },
    // the running subagents of this occupant, 0 when none or when the reading is not this occupant's or too old
    agents(id: number, openedAt: number): number {
      const g = gesehen.get(id);
      return g && g.openedAt === openedAt && deps.now() - g.at <= deps.frischMs ? g.agents : 0;
    },
  };
}
