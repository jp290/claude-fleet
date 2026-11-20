// Is a stream increment NOTHING BUT window-title updates (or terminal mode settings, below)? Pure so the fixtures in e2e/slots.ts pin
// it byte for byte; server.ts#poll wires it to the activity stamp. Measured 2026-09-24 on a codex
// MAIN whose own request_user_input waited for an answer: the pane was static for over an hour, but
// the stream grew ~240 B every 3 s with `ESC ]0;[.] Action Required | … BEL` alternating with `[!]`,
// and each such tick refreshed `lastOutput` — the board read "running" on a session that was waiting.
//
// A title update is OSC 0, 1 or 2: `ESC ] Ps ; text` ended by BEL or by ST (`ESC \`). An increment
// is title-only when EVERY byte in it is DEFINITELY part of one. The carry is the scanner position
// at the increment's end, so a sequence cut by a read boundary is still recognised in the next one.
// Undecided counts as activity: an increment that ends where the sequence's kind is not known yet
// (a lone ESC, `ESC ]`, `ESC ]0` before its `;`, an ESC inside the title before its `\`) is never
// title-only — the next increment decides, and the only cost is one refresh too many, i.e. today.
//
// A terminal MODE sequence is not work either. Measured 2026-11-19 on an idle agy 1.5.12 pane: the screen stood still,
// but every ~2 s the stream grew `ESC [?2004h ESC [>4;2m` (bracketed paste on, modifyOtherKeys 2), so `lastOutput`
// never aged and every mailbox delivery waited behind the busy gate for good. Only two shapes count: a private-mode
// set or reset `ESC [ ? Pm h|l` (DECSET/DECRST) and the key-modifier setting `ESC [ > Pm m`; a CSI of any other kind
// (`ESC [2J`, a colour, a cursor move) is output as before.
export type TitleCarry = "text" | "esc" | "ps" | "psDigit" | "title" | "titleEsc" | "csi" | "csiQ" | "csiGt";

const ESC = 0x1b;
const BEL = 0x07;

export function scanTitleOnly(bytes: Uint8Array, carry: TitleCarry): { titleOnly: boolean; carry: TitleCarry } {
  let state = carry;
  let other = false;
  for (const b of bytes) {
    switch (state) {
      case "text":
        if (b === ESC) state = "esc";
        else other = true;
        break;
      case "esc":
        if (b === 0x5d) state = "ps"; // ]
        else if (b === 0x5b) state = "csi"; // [
        else { other = true; state = "text"; }
        break;
      case "csi":
        if (b === 0x3f) state = "csiQ"; // ?
        else if (b === 0x3e) state = "csiGt"; // >
        else { other = true; state = b === ESC ? "esc" : "text"; }
        break;
      case "csiQ":
      case "csiGt":
        if ((b >= 0x30 && b <= 0x39) || b === 0x3b) break; // the parameters: digits and ;
        if (state === "csiQ" ? b === 0x68 || b === 0x6c : b === 0x6d) state = "text"; // h l | m
        else { other = true; state = b === ESC ? "esc" : "text"; }
        break;
      case "ps":
        if (b >= 0x30 && b <= 0x32) state = "psDigit"; // 0 1 2
        else { other = true; state = b === ESC ? "esc" : "text"; }
        break;
      case "psDigit":
        if (b === 0x3b) state = "title"; // ;
        else { other = true; state = b === ESC ? "esc" : "text"; }
        break;
      case "title":
        if (b === BEL) state = "text";
        else if (b === ESC) state = "titleEsc";
        break;
      case "titleEsc":
        // anything but `\` after ESC aborts the OSC; that byte starts ordinary output again
        if (b === 0x5c) state = "text";
        else { other = true; state = b === ESC ? "esc" : "text"; }
        break;
    }
  }
  // the carried bytes before this increment were already judged; what stays open at its end is not
  const settled = state === "text" || state === "title";
  return { titleOnly: bytes.length > 0 && !other && settled, carry: state };
}
