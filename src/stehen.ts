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

// A PROVIDER ERROR THE AGENT CANNOT GET PAST (maengel 9, direction step 6). pi writes no transcript error mark, so its
// visible pane is the sensor — the same decision the rate-limit resume made (server.ts#tickRateLimitResume). What a
// GIVEN-UP turn looks like on a pi pane, from pi 1.0.2's own code (dist/bundle/chunks/chunk-ZSBPJAJ2.js) and the
// measured night of 22.9. (slot 3, server/load.test.ts):
//   - the dead message's own line `Error: <provider message>` (AssistantMessageComponent, stopReason "error"),
//   - `Error: Retry failed after N attempts: <provider message>` (auto_retry_end failure, showError),
//   - the provider line itself, `429 {"code":"1308","message":"Usage limit reached for 5 hour. Your limit will reset
//     at 2026-09-22 18:19:39"}` — Z.ai writes its own server clock, so the reset parses as UTC+8 (the measurement above;
//     the pane named 18:19:39 while the host read 12:19 CEST and a successful turn at 11:31:26Z brackets only UTC+8).
// While pi retries BY ITSELF, its RetryStatusIndicator paints `Retrying (n/m) in Xs...` at the frame's live end — that
// seat is not standing, and neither is one whose pane went on after the error. The composer sits between two full rules
// with the readiness gauge under them (measured, e2e-isolated.sh fake-pi painted as pi paints, ACP-25); the turn's
// visible end is the newest plain line above the opening rule, with nothing but empty lines between — every bordered
// box above (tool output, a dialog) quotes its content like a ``` fence, so a quoted error is never a stand.
export interface AnbieterFehler { text: string; resetAt: number | null }
// the two measured Z.ai forms, moved here from server.ts so this read and the resume's cannot drift
export const ZAI_LIMIT_LINE_RE = /^(?:(?:Error: Retry failed after \d+ attempts: )?429:?\s+\{"code":"(?:1308|1310)","message":"|)(?:Usage limit reached|Weekly\/Monthly Limit Exhausted)[^\n]*Your limit will reset at (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/;
export const ZAI_ERROR_LINE_RE = /^(?:Error: Retry failed after \d+ attempts: )?429:?\s+\{"code":"(?:1308|1310)","message":"/;
// every other provider failure, in the message component's own `Error: <text>` shape: a status code, or the failure
// named in words (a usage limit, an overload, an expired or refused login — Z.AI, DeepSeek and the rest name these)
const PI_FEHLER_RE = /^Error: (?:Retry failed after \d+ attempts: )?(?:\d{3}\b|[^\n"]*(?:rate limit|usage limit|too many requests|overloaded|at capacity|quota|insufficient balance|authentication|unauthori[sz]ed|invalid api key|api key|login expired|credential)[^\n"]*)/i;
const ANBIETER_TEXT_MAX = 300;
export function anbieterFehlerAus(schirm: string): AnbieterFehler | null {
  const lines = schirm.split("\n").map((line) => line.trim());
  const regeln: number[] = [];
  for (let i = 0; i < lines.length; i++) if (/^─{3,}$/.test(lines[i])) regeln.push(i);
  // the composer's pair bounds the live end; an odd count is a frame this read cannot place (a boot, a picker) — no stand
  if (regeln.length < 2 || regeln.length % 2 !== 0) return null;
  const rand = regeln[regeln.length - 2];
  const zitiert = new Set<number>();
  for (let k = 0; k + 1 < regeln.length; k += 2)
    for (let i = regeln[k]; i <= regeln[k + 1]; i++) zitiert.add(i);
  let idx = -1;
  for (let i = rand - 1; i >= 0; i--) {
    if (!lines[i] || zitiert.has(i)) continue;
    idx = i;
    break;
  }
  // the error is the turn's visible end: nothing but empty lines between it and the composer (a Retrying indicator or
  // any newer box below it means the agent went on or stands on something else)
  if (idx < 0) return null;
  for (let i = idx + 1; i < rand; i++) if (lines[i]) return null;
  const zeile = lines[idx];
  const limit = ZAI_LIMIT_LINE_RE.exec(zeile);
  if (limit) {
    const reset = Date.parse(`${limit[1]}T${limit[2]}+08:00`);
    return { text: zeile.slice(0, ANBIETER_TEXT_MAX), resetAt: Number.isFinite(reset) ? reset : null };
  }
  if (ZAI_ERROR_LINE_RE.test(zeile) || PI_FEHLER_RE.test(zeile))
    return { text: zeile.slice(0, ANBIETER_TEXT_MAX), resetAt: null };
  return null;
}

// AGY'S GIVEN-UP TURN (measured 23.11. at a live agy seat on the Mac, agy 1.5.14, a 52-column pane, slot 9 at its quota):
//   ● Explored 5 files (erbaue...) (ctrl+o to expand)
//
//   ⚠ Individual quota reached. Please upgrade your
//   subscription to increase your limits. Resets in
//   119h40m10s.
//   Error ID: 00000000-0000-4000-8000-000000000000-90
//
//   ────────────────────────────────────────────────────
//   >
//   ────────────────────────────────────────────────────
//   ? for shortcuts         auto · Gemini 4 Neon · xhigh
// agy wraps its own lines, so one message spans rows; the error is the only paragraph that starts at column 0 with ⚠ and
// ends with agy's own `Error ID: <id>` row (the binary's one "Error ID: " string). Every reply row, every row of a message
// to it and every quoted block is indented two cells, so a quoted error never starts at column 0. agy draws ONE rule above
// a message to it and none below (measured at slots 8 and 9), so pi's pairs of rules cannot mark a box here: the composer is
// the last two rules over the footer `? for shortcuts` (server.ts#AGY_HARNESS readiness), and the error has to be the turn's
// visible end — nothing but empty rows between it and the composer; a new message to it (its rule) or a new reply row means
// the seat went on. agy names its quota's return as a duration ("Resets in 119h40m10s."), painted when the turn ended: the
// return is that paint's time plus the duration, so the caller hands in when the pane last painted.
const AGY_FUSS_RE = /^\? for shortcuts\b/;
const AGY_REGEL_RE = /^─{8,}$/;
const AGY_ERROR_ID_RE = /^Error ID: \S+$/;
const AGY_RESET_RE = /\bResets in (?=\d)(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?(?![\w])/;
const AGY_ABSATZ_MAX = 12;
export function agyFehlerAus(schirm: string, gemaltUm: number): AnbieterFehler | null {
  const lines = schirm.split("\n").map((line) => line.trimEnd());
  let fuss = lines.length - 1;
  while (fuss >= 0 && !lines[fuss]) fuss--;
  if (fuss < 0 || !AGY_FUSS_RE.test(lines[fuss].trim())) return null;
  const regeln: number[] = [];
  for (let i = fuss - 1; i >= 0 && regeln.length < 2; i--) if (AGY_REGEL_RE.test(lines[i].trim())) regeln.push(i);
  if (regeln.length < 2) return null;
  for (let i = regeln[0] + 1; i < fuss; i++) if (lines[i]) return null;
  let ende = regeln[1] - 1;
  while (ende >= 0 && !lines[ende]) ende--;
  if (ende < 0 || !AGY_ERROR_ID_RE.test(lines[ende])) return null;
  let start = ende - 1;
  for (; start >= 0 && ende - start <= AGY_ABSATZ_MAX; start--) {
    const zeile = lines[start];
    if (!zeile || /^\s/.test(zeile)) return null;
    if (zeile.startsWith("⚠ ")) break;
  }
  if (start < 0 || !lines[start]?.startsWith("⚠ ")) return null;
  const meldung = lines.slice(start, ende).join(" ").slice(2).trim();
  const text = `${meldung} ${lines[ende]}`.slice(0, ANBIETER_TEXT_MAX);
  const dauer = AGY_RESET_RE.exec(meldung);
  const ms = dauer ? (((Number(dauer[1] ?? 0) * 24 + Number(dauer[2] ?? 0)) * 60 + Number(dauer[3] ?? 0)) * 60 + Number(dauer[4] ?? 0)) * 1000 : 0;
  return { text, resetAt: ms > 0 ? gemaltUm + ms : null };
}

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
//   ungestartet an agy seat whose spawn line started no agy and left a plain shell, saying why in one line of its own (the
//              folder held by another agy seat, the folder lock, no agy installed, a folder path the line cannot carry); the door
//              that opened it had answered 200 (25.11.: an agy lead opened two agy checkers in its own folder, both stood unseen);
//              and an agy that started without a login and waits at its login picker (maengel 448)
//   anbieter   the agent gave up on its provider's API error — usage limit, overload, expired login — and sits still (maengel 9:
//              "API errors never reported"; the night of 22.11., three pi-zai seats stood hours on Z.ai's 429, unseen)
//   modus      an agy seat on the Mac that agy itself set back from auto to its default mode, where it asks before each command
//              (2.12.: agy's login changed twice, a lead stood at such questions for hours, unseen). Read off agy's
//              own log (server/agy-modus.ts); it holds whether the seat works or waits, and Fleet goes on typing there
export type StehArt = "frage" | "eingabe" | "safeguard" | "dialog" | "composer" | "feld" | "unlesbar" | "zaun" | "ungestartet" | "anbieter" | "modus";
// the one line the spawn of a fenced pi seat prints instead of starting pi (server.ts#PI_ZAI_FENCE_FAILED and its siblings)
export const ZAUN_GESCHEITERT_RE = /^pi-[a-z-]+: pi was NOT started - its read fence\b/m;
// the one line an agy seat's spawn prints instead of starting agy (server/agy-mac.ts, server.ts#agyPrepare, #AGY_CWD_REFUSED), at
// column 0 — agy itself indents every row it paints, so a quoted line never matches; the reason is the line's own words before it
const AGY_UNGESTARTET_RE = /^agy: ([^\n]+?) - agy not started\b/m;
export const AGY_ORDNER_BELEGT_RE = /^another agy seat runs in this folder\b/;
// AGY WITHOUT A LOGIN (maengel 448, measured 27.11. on agy 1.5.18 in a test instance whose HOME holds no agy login): agy starts,
// paints its login picker one cell in and waits there — no composer, no turn, nothing in its log a seat could see. agy wraps its
// own rows, so a narrow pane breaks the welcome row: the words are read with every row break and its indent folded to one space
// (one empty row stands between welcome and heading, measured). And only while the picker IS the screen's live end: its own
// hint `↑/↓ Navigate · enter Select` is the last row that holds anything, and no composer rule stands anywhere — a reply that
// quotes these words, even the picker's rows (a seat printing this file's test), stands above agy's composer and its rules,
// mid-turn too, when the footer is `esc to interrupt` rather than `? for shortcuts` (Fleet-Lead's check, 27.11.)
const AGY_ANMELDUNG_RE = /Welcome to the Antigravity CLI\. You are currently not signed in\. Select login method:/;
const AGY_ANMELDUNG_ENDE_RE = /^↑\/↓ Navigate · enter Select$/;
const AGY_REGEL_ZEILE_RE = /^[ \t]*─{3,}[ \t]*$/m;
const AGY_NICHT_ANGEMELDET = "agy is not signed in on this machine: it waits at its login picker";
export const AGY_NICHT_ANGEMELDET_RE = /^agy is not signed in on this machine\b/;
export function agyUngestartetAus(schirm: string): string | null {
  const m = AGY_UNGESTARTET_RE.exec(schirm);
  if (m) return m[1].trim().slice(0, 200);
  const zeilen = schirm.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
  if (!AGY_ANMELDUNG_ENDE_RE.test(zeilen.at(-1) ?? "") || AGY_REGEL_ZEILE_RE.test(schirm)) return null;
  return AGY_ANMELDUNG_RE.test(zeilen.join(" ")) ? AGY_NICHT_ANGEMELDET : null;
}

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

// WHAT FLEET'S REST CHECK DOES WITH A SEAT'S FIELD NOW (server.ts#fleetRestPruefen). A pane that spoke within the quiet time is
// not pressed; but a stand already standing is read all the same, so it ends as soon as its field is empty, however busy the pane
// (strand Y, 1.12.: an Enter that went through was read as unsent, and the bar said „Stands“ over an empty field until a whole
// minute without output came). `stilleMs`: since the pane last spoke, null when it never did.
export function feldBlick(steht: boolean, stilleMs: number | null, ruhigMs: number): "nichts" | "lesen" | "pruefen" {
  if (stilleMs !== null && stilleMs < ruhigMs) return steht ? "lesen" : "nichts";
  return "pruefen";
}

// ONE EPISODE per stand on one occupant: from the first look until it is gone. Another kind is another episode, and a
// provider stand whose words changed (a new error round on the same seat) is one too. `fehler`/`resetAt` carry the
// screen's own words for anbieter, so the board's sentence can name the error and the reset the pane named. The board
// shows it once it has held BOARD_MS; the receiver is told once per episode, once it has held the notice time.
export const STEH_BOARD_MS = 30_000;
export interface StehEpisode { openedAt: number; art: StehArt; seit: number; gemeldet: boolean; fehler?: string; resetAt?: number | null }
export function stehSchritt(prev: StehEpisode | undefined, openedAt: number, art: StehArt | null, now: number,
  meldenMs: number, kannMelden: boolean,
  detail?: { fehler: string; resetAt: number | null }): { episode: StehEpisode | undefined; melden: boolean } {
  if (art === null) return { episode: undefined, melden: false };
  // the words alone tell the round: a reset follows from them (Z.ai's clock, agy's duration from the pane's last paint), and
  // the stand keeps the reset its first look computed
  // (for modus the words are agy's stamp of the reset: a second fall is a second stand)
  const mitWorten = art === "anbieter" || art === "ungestartet" || art === "modus";
  const dieselbe = !!prev && prev.openedAt === openedAt && prev.art === art && (!mitWorten || prev.fehler === detail?.fehler);
  const ep = dieselbe ? prev : { openedAt, art, seit: now, gemeldet: false,
    ...(mitWorten && detail ? { fehler: detail.fehler, resetAt: detail.resetAt } : {}) };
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
  ungestartet: { text: "Not started — its agent never ran, the pane is a plain shell; end it and open it again", owner: false },
  anbieter: { text: "Stuck on its provider’s API error — it does not go on by itself; retry or switch the model in the terminal", owner: true },
  modus: { text: "Fell out of auto — agy set its mode back to default, as it does when its login changes, and now asks before each command; in the terminal, press shift+tab until the footer reads auto", owner: true },
};
// the one word a narrow row shows for it; a seat out of auto may well be working, so it does not say "Stands"
export const stehWort = (art: StehArt): string => art === "modus" ? "Not auto" : "Stands";
// what stands under the board's sentence: since when, and whether Fleet still types there (it does at a seat out of auto)
export const stehZusatz = (v: { art: StehArt; seit: number }): string =>
  `Since ${new Date(v.seit).toLocaleTimeString()}.${v.art === "modus" ? "" : " Fleet types nothing more there."}`;

// the sentence the BOARD shows, composed: the one per kind, and for the provider stand the error's own words (bounded,
// the full text goes into the notice) and the reset its pane named — the sentence that says which error it stands on
const ANBIETER_SATZ_MAX = 70;
export function stehSatz(v: { art: StehArt; seit?: number; fehler?: string | null; resetAt?: number | null }): { text: string; owner: boolean } {
  const satz = STEH_SATZ[v.art];
  // agy's own reason, and what helps: a folder another agy seat holds takes no second one
  if (v.art === "ungestartet" && v.fehler && AGY_NICHT_ANGEMELDET_RE.test(v.fehler))
    return { text: "No turn — agy is not signed in on this machine and waits at its login picker; sign in to agy once in a terminal, then end this seat and open it again", owner: true };
  if (v.art === "ungestartet" && v.fehler) return AGY_ORDNER_BELEGT_RE.test(v.fehler)
    ? { text: "Not started — another agy seat holds this folder, and agy takes one seat per folder; end it and open it in a folder of its own", owner: false }
    : { text: `Not started — its agent never ran: “${v.fehler}”; end it and open it again once that is fixed`, owner: false };
  if (v.art !== "anbieter" || !v.fehler) return satz;
  const zeichen = [...v.fehler];
  const fehler = zeichen.length > ANBIETER_SATZ_MAX ? zeichen.slice(0, ANBIETER_SATZ_MAX).join("") + "…" : v.fehler;
  return { text: `${satz.text}: “${fehler}”${v.resetAt ? ` — the pane says it resets at ${zeitpunkt(v.resetAt, v.seit)}` : ""}`, owner: satz.owner };
}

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
  ungestartet: "without its agent: agy was never started and the pane is a plain shell; the door that opened it answered 200",
  anbieter: "on its provider's API error, which it does not retry by itself",
  modus: "out of auto: agy set its own mode back to default and asks before each command",
};

const uhr = (ms: number): string => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
// a reset on another day than the stand's start names its day too (agy's weekly quota: "Resets in 119h40m10s")
const zeitpunkt = (ms: number, bezug?: number): string => bezug === undefined || new Date(ms).toDateString() === new Date(bezug).toDateString()
  ? uhr(ms) : new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
// `anOwner`: nobody can be told by session (warte-hinweis.ts#WarteGrund), so it reaches the person
export function stehHinweisText(o: { slot: number; label: string | null; art: StehArt; seit: number; now: number; anOwner?: string;
  fehler?: string | null; resetAt?: number | null }): string {
  const min = Math.floor((o.now - o.seit) / 60_000);
  // a seat out of auto is not standing still, and Fleet goes on typing there: its notice has its own words
  if (o.art === "modus") return `[fleet · standing notice] Slot ${o.slot}${o.label ? ` (${o.label})` : ""} has been out of auto since ${zeitpunkt(o.seit, o.now)} (${min} min): `
    + "agy set its own mode back from auto to default, as it does when its login changes, so it asks before each command and waits at every one. "
    + "Fleet does not change the mode. "
    + `${o.anOwner ? `${o.anOwner}: ` : ""}In that pane, shift+tab walks agy's modes; press it until the footer reads auto. `
    + `${o.anOwner ? "" : "If it is not yours to decide, tell the person. "}This notice comes once per stand.`;
  const worauf = o.art === "anbieter" && o.fehler
    ? `${STEH_WORAUF[o.art]}: "${o.fehler}"${o.resetAt ? `, its pane says the limit resets at ${zeitpunkt(o.resetAt, o.now)}` : ""}`
    : o.art === "ungestartet" && o.fehler && AGY_NICHT_ANGEMELDET_RE.test(o.fehler)
      ? "without a turn: agy started but is not signed in on this machine and waits at its login picker; the door that opened it answered 200"
    : o.art === "ungestartet" && o.fehler ? `${STEH_WORAUF[o.art]}; its pane says: "${o.fehler}"`
    : STEH_WORAUF[o.art];
  const kopf = `[fleet · standing notice] Slot ${o.slot}${o.label ? ` (${o.label})` : ""} has been standing since ${uhr(o.seit)} (${min} min) `
    + `${worauf}. Fleet types nothing more there. `;
  const tun = o.art === "composer" ? "Pressing Enter in that pane sends it."
    : o.art === "feld" ? "In that pane, send the text with Enter or clear it."
    : o.art === "zaun" ? "The seat has to be closed and opened again once its fence can be built; its pane says why."
    : o.art === "ungestartet" && o.fehler && AGY_NICHT_ANGEMELDET_RE.test(o.fehler)
      ? "Sign in to agy once on this machine (run agy in a terminal and choose a login), then end this seat and open it again."
    : o.art === "ungestartet" ? (o.fehler && AGY_ORDNER_BELEGT_RE.test(o.fehler)
      ? "agy takes one seat per folder: end this seat and open it again in a folder of its own; a subfolder will do."
      : "End this seat and open it again once what its pane names is fixed.")
    : o.art === "anbieter" ? (o.resetAt ? "Past the named reset, sending it on again in that pane goes through; sooner, switch the model."
      : "In that pane, send it on again or switch the model.")
    : "Someone has to choose in that pane.";
  if (o.anOwner) return kopf + `${o.anOwner}: ${tun} This notice comes once per stand.`;
  return kopf + `${tun} If it is not yours to decide, tell the person. This notice comes once per stand.`;
}
