// ONE TMUX WINDOW, SEVERAL VIEWERS. A seat's pane is one tmux window, and every owner socket on the slot (the board on the
// desk, the phone, a second tab) shows it. Its size is what the program draws at, so it can only be one viewer's size.
// Before 2026-12, each connect and each POST /resize set the window to the asking viewer's size and told nobody: the other
// viewer kept its own width, drew lines meant for another width, and never asked again (its client posts only when its
// own box changes).
//
// The rule now: the window belongs to the viewer of the last human act — a key, a press, focus, the tab coming back into
// view. Its client asks; every other owner socket that hears text frames (`push=1`) is told the new size in one frame,
// {"t":"size","cols":C,"rows":R}, and takes it without asking back (src/client.ts#Pane.onSize). Nobody answers a size
// with a size, so two viewers cannot fight. A connect that comes without a human act behind it (a reconnect after a
// dropped line, a tab loading out of focus) says `passive=1` and leaves the window as it is while another viewer is
// attached; it is told the size instead. A viewer alone on the slot always sets it: there is nobody to lose to.
// A leaf like transcript-push.ts: server.ts hands in the sockets.

export interface SizeSocket { data: { push?: boolean; share?: string }; send(message: string): unknown }

// the window's bounds: what a connect or POST /resize may ask for, clamped. One place, read by server.ts and by the
// client, which recognises its own answer by the clamped size it asked for (src/client.ts#Pane.onSize)
export const clampCols = (n: number): number => Math.min(300, Math.max(20, n | 0));
export const clampRows = (n: number): number => Math.min(200, Math.max(10, n | 0));

export const sizeFrame = (cols: number, rows: number): string => JSON.stringify({ t: "size", cols, rows });

// every owner socket that hears text frames, but `but` (the one whose ask set the size)
export function tellSize(clients: Iterable<SizeSocket>, cols: number, rows: number, but?: SizeSocket): void {
  const frame = sizeFrame(cols, rows);
  for (const ws of clients) if (ws !== but && ws.data.push === true && !ws.data.share) ws.send(frame);
}

export interface ConnectAsk {
  cols: number; rows: number; // what the connecting client fits; 0 = it sent none
  force: boolean; // the reload button: a press, so a human act
  passive: boolean; // no human act behind this connect
  windowCols: number; windowRows: number; // the window as the server knows it; 0 = not known
  others: number; // other owner sockets on the slot
}

// does this connect set the window to its own size?
export function connectSetsSize(a: ConnectAsk): boolean {
  if (!a.cols || !a.rows) return false;
  if (a.force) return true;
  if (a.cols === a.windowCols && a.rows === a.windowRows) return false;
  return !(a.passive && a.others > 0 && a.windowCols > 0 && a.windowRows > 0);
}
