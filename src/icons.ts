// The composer's icon set, in the board's grammar (the former directory picker's icons: 24-unit box,
// stroke 1.8, round caps and joins, currentColor) — built node by node with createElementNS, so
// no markup string ever reaches a sink (the md.ts rule; fleet-e2e-security.ts §7).
const NS = "http://www.w3.org/2000/svg";

const PATHS = {
  plus: ["M12 5v14", "M5 12h14"],
  send: ["M12 19V6", "M6 11l6-6 6 6"],
  chevron: ["M7 10l5 5 5-5"],
  x: ["M7 7l10 10", "M17 7L7 17"],
  folder: ["M3 7a2 2 0 0 1 2-2h3.2l1.8 2H19a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  file: ["M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5z", "M13.5 3v5.5H19"],
  image: ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M4 16l4.5-4.5 4 4 2.5-2.5 5 5", "M15.5 9.5h.01"],
  history: ["M3.5 12a8.5 8.5 0 1 0 2.5-6", "M3.5 4v4h4", "M12 7.5v4.7l3 1.8"],
  // the clockwise twin of history's sweep, without the clock hands — the Files block's re-read
  reload: ["M20.5 12a8.5 8.5 0 1 1-2.5-6", "M20.5 4v4h-4"],
  clock: ["M20.5 12a8.5 8.5 0 1 1-17 0a8.5 8.5 0 1 1 17 0z", "M12 7.5v4.7l3 1.8"],
  // the terminal view as Konzept 2 draws it (Blatt 17): a rounded screen with a prompt and a cursor
  terminal: ["M6 5h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z", "M7.5 10l2.5 2-2.5 2", "M12.5 14.5h4"],
  // two sliders: a running session's model and effort, set at the strip (not Einstellungen — gear)
  regler: ["M4 8h10", "M18 8h2", "M16 6v4", "M4 16h3", "M11 16h9", "M9 14v4"],
  keys: ["M3 6.5h18v11H3z", "M7 10h.01", "M10.3 10h.01", "M13.7 10h.01", "M17 10h.01", "M8 14h8"],
  // THE HEAD ROW'S SET (#sidetools). Same 24-unit box, stroke 1.8, currentColor as everything
  // above, so an icon row in the bar and the tray under the composer read as one grammar.
  list: ["M4 7h3", "M4 12h3", "M4 17h3", "M10 7h10", "M10 12h10", "M10 17h10"],
  megaphone: ["M4 10v4a1 1 0 0 0 1 1h3l6 4V5L8 9H5a1 1 0 0 0-1 1z", "M17.5 9a4 4 0 0 1 0 6"],
  inbox: ["M4 13h4l1.5 3h5L16 13h4", "M4 13l2.5-7.5h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"],
  shield: ["M12 3.5l7 2.5v5.5c0 4-3 7-7 9-4-2-7-5-7-9V6z"],
  receipt: ["M6 3.5h12v17l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z", "M9 8h6", "M9 12h6"],
  laptop: ["M5.5 6h13v9h-13z", "M3 18.5h18"],
  saver: ["M12 20a8 8 0 1 1 8-8", "M12 12l4.5-3.5", "M12 20v.01"],
  dots: ["M6 12h.01", "M12 12h.01", "M18 12h.01"],
  // the four views, each drawn as the arrangement it makes — all in the same 16-unit square, so the
  // single view IS a square (owner 2026-09-21) and the others read as that square divided
  view1: ["M4 4h16v16H4z"],
  view2: ["M4 4h16v16H4z", "M12 4v16"],
  view3: ["M4 4h16v16H4z", "M11 4v16", "M11 12h9"],
  view4: ["M4 4h16v16H4z", "M12 4v16", "M4 12h16"],
  // the computers a fleet runs on: one screen, and two overlapping — the second says "more than one"
  screen: ["M4 5h16v11H4z", "M9 20h6", "M12 16v4"],
  screens: ["M8 9V4h13v9h-5", "M3 9h13v9H3z", "M7.5 21h4", "M9.5 18v3"],
  // THE KINDS OF MACHINE in Info's Arbeitsorte (owner 2026-10-08: „[Zitat entfernt]“):
  // this computer is the laptop above; a helper is a rack of two units; the live server sends
  // (a point with its waves); a fleet that is only linked is the chain (after Lucide "link", ISC)
  server: ["M4 4.5h16v6H4z", "M4 13.5h16v6H4z", "M7.5 7.5h.01", "M7.5 16.5h.01"],
  live: ["M12 12h.01", "M8.5 8.5a5 5 0 0 0 0 7", "M15.5 8.5a5 5 0 0 1 0 7", "M5.5 5.5a9.2 9.2 0 0 0 0 13", "M18.5 5.5a9.2 9.2 0 0 1 0 13"],
  link: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
  // THE PANE'S CORNER GROUP (Grammatik K4/G0.6): the six emoji/unicode glyphs ↻ ℹ 💬 ↑ ↓ migrate
  // here — ↻ reuses reload, the keyboard is the terminal side of the view toggle — plus the gear
  // (settings, rightmost, G5) and the width arrows (terminal on the chat column's width). Same
  // 24-unit box, stroke 1.8, round caps, currentColor as every set above.
  info: ["M20.5 12a8.5 8.5 0 1 1-17 0a8.5 8.5 0 1 1 17 0z", "M12 11v5", "M12 7.6h.01"],
  chat: ["M21 14a2 2 0 0 1-2 2H8l-4.5 4V6a2 2 0 0 1 2-2H19a2 2 0 0 1 2 2z"],
  back: ["M15 5l-7 7 7 7"],
  up: ["M12 19V5", "M6 11l6-6 6 6"],
  down: ["M12 5v14", "M6 13l6 6 6-6"],
  // the settings cog: a toothed ring around a hub, drawn after the classic settings shape
  // (Feather/Lucide "settings", MIT) — the eight-ray circle it replaced read as a sun
  // (owner 2026-09-22: „[Zitat entfernt]“)
  gear: ["M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z",
    "M12 15a3 3 0 1 0 0-6a3 3 0 1 0 0 6"],
  width: ["M3.5 12h17", "M7.5 8l-4 4 4 4", "M16.5 8l4 4-4 4"],
  // THE PHONE ON ITS SIDE (#mread, the reading mode): the drawer's three bars — list is the queue's —
  // and the pencil that brings the composer up. keys above is the band of terminal keys.
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  pencil: ["M16 4.5a2.1 2.1 0 0 1 3 3L8 18.5l-4 1 1-4z", "M14 6.5l3 3"],
  // THE PHONE'S TOOLS SHEET (docs/design/mobil-insel-notiz.md §4): the loupe of "Referenzen erklären",
  // which the corner group still draws as a CSS circle (.loupe) — here as a glyph of this set
  search: ["M10.5 17a6.5 6.5 0 1 0 0-13a6.5 6.5 0 1 0 0 13z", "M15.5 15.5l4.5 4.5"],
  // THE RANKE (card e66909b1): a stem with two branches leaving it at right angles — the worktree
  // field under the composer and the Arbeitsorte in Info draw the same figure
  ranke: ["M6 3.5v17", "M6 8.5h7a3 3 0 0 0 3-3v-1", "M6 15.5h11", "M16 5.5h.01", "M19.5 15.5h.01"],
  // THE INFO COLUMN'S SESSION HEAD (rechter-tab-notiz.md §3, R1): Teilen and Exportieren as glyphs
  // beside Umbenennen (pencil); copy for the branch value; check for a green check; and the three
  // marks of the name column's switch — the lane's name, its branch, the commit it stands on
  share: ["M12 15V4", "M8 8l4-4 4 4", "M5 12v7h14v-7"],
  export: ["M12 4v11", "M8 11l4 4 4-4", "M5 20h14"],
  copy: ["M9 9h10v10H9z", "M5 15V6a1 1 0 0 1 1-1h9"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  // the flag at a closed lane (src/board.ts#laneFlag): the pole, then the cloth — its fill is the state
  flag: ["M6.5 20.5V4", "M6.5 4.5h11l-2.75 4.25 2.75 4.25h-11z"],
  label: ["M4 12V5h7l8.5 8.5-6.5 6.5z", "M8 9h.01"],
  tree: ["M9 3h6v5H9z", "M12 8v4", "M6 16v-4h12v4", "M3 16h6v5H3z", "M15 16h6v5h-6z"],
  branch: ["M7 4v16", "M17 7v2a4 4 0 0 1-4 4H7", "M7 4h.01", "M17 7h.01", "M7 20h.01"],
  coffee: ["M10 2v2", "M14 2v2", "M6 2v2", "M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"],
  commit: ["M3.5 12h5", "M15.5 12h5", "M12 15.5a3.5 3.5 0 1 0 0-7a3.5 3.5 0 1 0 0 7z"],
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ico");
  for (const d of PATHS[name]) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

// ONE MARK PER AGENT HARNESS — each is the sign the CLI itself paints at the top of its own
// session (owner, tenth cut: „[Zitat entfernt]“), rebuilt here from what the
// installed package draws, never a downloaded logo file:
//   claude  the block mascot of the Claude Code banner, in the colour the CLI calls clawd_body
//           (rgb(215,119,87)); the three rows below are the banner's quadrant glyphs
//   codex   ">_", the prefix of the "OpenAI Codex" header line in its TUI
//   pi      the bold app name "pi" its interactive header prints, in the dark theme's accent
//           (#8abeb7, modes/interactive/theme/dark.json)
// A quadrant glyph is half a cell wide and half a cell high, so one glyph = 2×2 pixels of 1×2
// units (a terminal cell is twice as tall as wide).
const CLAWD = [" ▐▛███▜▌ ", "▝▜█████▛▘", "  ▘▘ ▝▝  "];
const QUADS: Record<string, [number, number, number, number]> = { // upper-left, upper-right, lower-left, lower-right
  "▐": [0, 1, 0, 1], "▌": [1, 0, 1, 0], "▛": [1, 1, 1, 0], "▜": [1, 1, 0, 1],
  "▝": [0, 1, 0, 0], "▘": [1, 0, 0, 0], "█": [1, 1, 1, 1],
};
function clawd(): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${CLAWD[1].length * 2} ${CLAWD.length * 4}`);
  svg.setAttribute("fill", "#d77757");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("mark", "clawd");
  CLAWD.forEach((row, r) => [...row].forEach((ch, c) => {
    const q = QUADS[ch];
    if (!q) return;
    q.forEach((on, i) => {
      if (!on) return;
      const px = document.createElementNS(NS, "rect");
      px.setAttribute("x", String(c * 2 + (i % 2)));
      px.setAttribute("y", String(r * 4 + (i < 2 ? 0 : 2)));
      px.setAttribute("width", "1.04"); // the overlap closes hairline seams between pixels
      px.setAttribute("height", "2.04");
      svg.appendChild(px);
    });
  }));
  return svg;
}
function wordMark(text: string, cls: string): HTMLElement {
  const e = document.createElement("span");
  e.className = `mark ${cls}`;
  e.setAttribute("aria-hidden", "true");
  e.textContent = text;
  return e;
}

// the mark for a harness id (GET /api/harnesses), or null — an unknown harness shows no mark
export function harnessMark(id: string): Element | null {
  if (id === "claude") return clawd();
  if (id === "codex") return wordMark(">_", "codexmark");
  if (id === "pi" || id.startsWith("pi-")) return wordMark("pi", "pimark");
  if (id === "agy") return wordMark("agy", "agymark");
  return null;
}

export const MASCOT_MOTIONS: Keyframe[][] = [
  [{ transform: "translateY(0)" }, { transform: "translateY(-4px)", offset: 0.4 }, { transform: "translateY(0)" }],
  [{ transform: "scaleY(1)" }, { transform: "scaleY(0.2)", offset: 0.45 }, { transform: "scaleY(1)" }],
  [{ transform: "rotate(0)" }, { transform: "rotate(-14deg)" }, { transform: "rotate(14deg)" }, { transform: "rotate(-8deg)" }, { transform: "rotate(0)" }],
];
