// A SEAT THAT STANDS SAYS SO (direction step 6, maengel 126, 101, 102, 383): one reading of why a Claude seat stands still,
// shared by the server, which detects it and tells whoever has to act (server.ts#tickWarteHinweis), and the board, which
// shows its one sentence (src/client.ts#nowSentence, src/board.ts). Pure: no tmux, no file, no clock of its own.

// WHAT CLAUDE CODE SAYS ABOUT ITSELF. Claude Code keeps one file per running process under <claude home>/sessions/<pid>.json
// and writes into it whether it works or waits ("status": "busy" | "idle" | "shell" | "waiting") and, while it waits, on
// what ("waitingFor"). Read 16.11. in the shipped 2.1.325 (the presence writer and its status map): "permission prompt" for
// a tool question, "input needed" for a question the agent asks (AskUserQuestion, an MCP elicitation), "dialog open" for
// every other dialog — the safeguard pause ("Session paused", choose a fallback model or edit the prompt), the usage-credit
// pause, an open /usage, /model or /config — and "worker request" / "sandbox request". The file also names the tmux pane
// ("s5:@491.%491") and the session id; Fleet matches a slot by both. The screen stays the second witness: it names the
// question (warte-hinweis.ts) and tells the safeguard pause from other dialogs.
export interface Praesenz { pid: number; sessionId: string; tmuxSession: string | null; status: string; waitingFor: string | null; at: number }

export function praesenzAus(text: string): Praesenz | null {
  let d: Record<string, unknown>;
  try { d = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!d || typeof d !== "object") return null;
  const pid = d.pid, sessionId = d.sessionId, status = d.status;
  if (typeof pid !== "number" || typeof sessionId !== "string" || typeof status !== "string") return null;
  const tmux = typeof d.tmux === "string" ? /^([^:]+):/.exec(d.tmux)?.[1] ?? null : null;
  const at = typeof d.statusUpdatedAt === "number" ? d.statusUpdatedAt : typeof d.updatedAt === "number" ? d.updatedAt : 0;
  return { pid, sessionId, tmuxSession: tmux, status, waitingFor: typeof d.waitingFor === "string" ? d.waitingFor : null, at };
}

// the safeguard pause, by the one option only it offers (2.1.325: "Edit prompt and retry" / "Edit prompt and retry with <model>",
// beside "Switch to <model>"); not measured on a live pause, which a test must not provoke — unknown wording falls back to "dialog"
export const SAFEGUARD_RE = /^[ \t]*(?:❯[ \t]*)?\d\.[ \t]+Edit prompt and retry\b/m;

// WHY A SEAT STANDS, one word each:
//   frage      Claude Code's permission question, which Fleet could not read off the screen (maengel 102: a narrow pane, a
//              footer that repaints, a blank line in the dialog) — the question the screen reads has its own path, rueckfrage
//   eingabe    the agent asks a question in its pane
//   safeguard  Claude's safeguards paused the session; it waits for "switch model" or "edit the prompt" (maengel 126)
//   dialog     any other open dialog
//   composer   a message Fleet typed stands unsent in its input field, and one Enter by Fleet did not send it (maengel 383)
//   feld       text Fleet cannot tell as its own stands unsent in its input field of a quiet seat; mail waits behind it
//   unlesbar   Fleet's look at its screen hangs: nothing above can be seen (maengel 101)
//   zaun       a fenced pi seat whose read fence could not be built or failed its self-test: its agent never started (maengel 157)
export type StehArt = "frage" | "eingabe" | "safeguard" | "dialog" | "composer" | "feld" | "unlesbar" | "zaun";
// the one line the spawn of a fenced pi seat prints instead of starting pi (server.ts#PI_ZAI_FENCE_FAILED and its siblings)
export const ZAUN_GESCHEITERT_RE = /^pi-[a-z-]+: pi was NOT started - its read fence\b/m;

// What the presence and the screen say together; null = it does not stand on anything of these. `frageGelesen`: the
// screen showed the permission question (warte-hinweis.ts#rueckfrageAufSchirm), `vertrauen`: the trust question — both
// have their own sentence on the board already.
export function stehArtAus(p: Praesenz | null, schirm: string | null, frageGelesen: boolean, vertrauen: boolean): StehArt | null {
  if (!p || p.status !== "waiting" || frageGelesen || vertrauen) return null;
  if (p.waitingFor === "permission prompt") return "frage";
  if (p.waitingFor === "input needed") return "eingabe";
  if (schirm !== null && SAFEGUARD_RE.test(schirm)) return "safeguard";
  return "dialog";
}

// ONE EPISODE per stand on one occupant: from the first look until it is gone. Another kind is another episode. The board
// shows it once it has held BOARD_MS; the receiver is told once per episode, once it has held the notice time.
export const STEH_BOARD_MS = 30_000;
export interface StehEpisode { openedAt: number; art: StehArt; seit: number; gemeldet: boolean }
export function stehSchritt(prev: StehEpisode | undefined, openedAt: number, art: StehArt | null, now: number,
  meldenMs: number, kannMelden: boolean): { episode: StehEpisode | undefined; melden: boolean } {
  if (art === null) return { episode: undefined, melden: false };
  const ep = prev && prev.openedAt === openedAt && prev.art === art ? prev : { openedAt, art, seit: now, gemeldet: false };
  if (ep.gemeldet || !kannMelden || now - ep.seit < meldenMs) return { episode: ep, melden: false };
  return { episode: { ...ep, gemeldet: true }, melden: true };
}

// THE BOARD'S SENTENCE, one per kind; `owner`: the person is the one who acts (the island marks it as his)
export const STEH_SATZ: Record<StehArt, { text: string; owner: boolean }> = {
  frage: { text: "Waiting at a permission question Fleet cannot read — answer in the terminal", owner: true },
  eingabe: { text: "Asks a question in its terminal — answer it there", owner: true },
  safeguard: { text: "Paused by Claude’s safeguards — in the terminal, switch the model or edit the prompt", owner: true },
  dialog: { text: "A dialog is open in its terminal — it waits until someone closes it", owner: true },
  composer: { text: "Fleet’s message stands unsent in its input field — press Enter in the terminal", owner: true },
  feld: { text: "Unsent text stands in its input field — messages wait until it is sent or cleared", owner: true },
  unlesbar: { text: "Fleet cannot read its screen — it may be standing unseen", owner: false },
  zaun: { text: "Not started — its read fence could not be built, so its agent never ran", owner: false },
};

// what the notice says it stands on, inside "has been standing since … <on>"
const STEH_WORAUF: Record<StehArt, string> = {
  frage: "at Claude Code's permission question, which Fleet could not read off its screen",
  eingabe: "at a question the agent asks in its pane",
  safeguard: "at Claude Code's \"Session paused\" dialog: Claude's safeguards stopped a reply, and it waits for a choice, switch to the fallback model or edit the prompt",
  dialog: "at an open dialog in its pane",
  composer: "with a message Fleet typed into its input field unsent; Fleet pressed Enter once and the text is still there",
  feld: "with unsent text in its input field that Fleet cannot tell as its own, so Fleet presses nothing; deliveries to it wait until the field is empty",
  unlesbar: "unseen: Fleet's look at its screen does not return",
  zaun: "without its agent: its read fence could not be built or failed its self-test, so pi was never started; the door that opened it answered 200",
};

const uhr = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// `anOwner`: nobody can be told by session (warte-hinweis.ts#WarteGrund), so it reaches the person
export function stehHinweisText(o: { slot: number; label: string | null; art: StehArt; seit: number; now: number; anOwner?: string }): string {
  const min = Math.floor((o.now - o.seit) / 60_000);
  const kopf = `[fleet · standing notice] Slot ${o.slot}${o.label ? ` (${o.label})` : ""} has been standing since ${uhr(o.seit)} (${min} min) `
    + `${STEH_WORAUF[o.art]}. Fleet types nothing more there. `;
  const tun = o.art === "composer" ? "Pressing Enter in that pane sends it."
    : o.art === "feld" ? "In that pane, send the text with Enter or clear it."
    : o.art === "zaun" ? "The seat has to be closed and opened again once its fence can be built; its pane says why." : "Someone has to choose in that pane.";
  if (o.anOwner) return kopf + `${o.anOwner}: ${tun} This notice comes once per stand.`;
  return kopf + `${tun} If it is not yours to decide, tell the person. This notice comes once per stand.`;
}
