// DIE VERÖFFENTLICHUNG, rein: was tools/veroeffentlichung.ts für git filter-repo schreibt und wonach sein Geheimnis-Scan sucht.
// Kein Name einer Maschine steht hier: die Namen liest der Lauf aus der Bindung (~/.config/claude-fleet/namen.json, server/bindung.ts).
// Ein Fund trägt bei den Geheimnis-Arten nie den Wert, nur einen Hash-Präfix: so zählt der Bericht verschiedene Werte, ohne einen zu zeigen.

/** Die Arten, deren Wert nie in einem Fund steht. */
export const GEHEIM_ARTEN: ReadonlySet<string> = new Set(["geheimnis-exakt", "token-48hex", "token-32hex", "privater-schluessel",
  "anbieter-schluessel", "env-zuweisung"]);

/** Die Arten, bei denen der Lauf vor dem Umschreiben anhält, solange ein Wert nicht als geprüft in der Bindung steht. */
export const HALT_ARTEN: readonly string[] = ["geheimnis-exakt", "privater-schluessel", "anbieter-schluessel"];

/** `wort`: nur das ganze Wort (ein kurzes wie „dar“, nicht mitten in standard); ohne es zählt jede Stelle, auch mitten in einem Wort. */
export interface Ersetzung { readonly name: string; readonly ersatz?: string; readonly wort?: boolean }

// Python-re auf Bytes (git filter-repo): jedes ASCII-Zeichen außer Buchstabe und Ziffer maskiert; Nicht-ASCII bleibt, wie es ist
const pyEscape = (s: string): string => s.replace(/[\x00-\x7f]/g, (c) => /[A-Za-z0-9]/.test(c) ? c : `\\${c}`);

/** Die Datei für `--replace-text` und `--replace-message`: längere Namen zuerst (ein kürzerer steckt in einem längeren), ohne
 *  Rücksicht auf Groß- und Kleinschreibung, je Zeile `regex:(?i)<name>==><ersatz>`. */
export function ersetzungsDatei(eintraege: readonly Ersetzung[]): string {
  return [...eintraege].filter((e) => e.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name))
    .map((e) => {
      const ersatz = e.ersatz ?? "REDACTED";
      if (/[\\\n]|==>/.test(ersatz) || /\n|==>/.test(e.name)) throw new Error(`unbrauchbarer Eintrag: ${e.name.length} Zeichen`);
      return `regex:(?i)${e.wort ? "\\b" : ""}${pyEscape(e.name)}${e.wort ? "\\b" : ""}==>${ersatz}\n`;
    }).join("");
}

// --- die Entscheidungen des Owners, die das Skript umsetzt (Bindung: namen.json, veroeffentlichungEntscheide.umsetzen) ---------------

/** Was das Skript aus der Entscheidung des Owners macht; die Namen und Adressen darin stehen nur in der lokalen Bindung. */
export interface Umsetzen {
  /** Wörter, die aus der ganzen Geschichte verschwinden: im Inhalt und in Nachrichten durch `ersatz` ersetzt, Dateien mit dem Wort im Pfad ganz entfernt
   *  (außer bei `wort`: ein kurzes ganzes Wort steckt auch in Pfaden anderer Wörter und entfernt dort nichts) */
  readonly entfernen?: readonly Ersetzung[];
  /** Dateien, von denen nur die Fassung auf main in der Geschichte bleibt: jede ältere Fassung fällt weg (die Datei beginnt dann mit der geteilten Fassung) */
  readonly nurLetzteFassung?: readonly string[];
  /** nur Produkt und Wissen bleiben (POSITIV_ORDNER, POSITIV_DOKUMENTE), alles andere fällt aus der ganzen Geschichte */
  readonly positivliste?: boolean;
  /** jedes wörtliche Owner-Zitat im Rest ersetzen (Inhalte und Nachrichten), siehe ZITAT_PYTHON */
  readonly zitate?: boolean;
  /** alle Bilder und Aufnahmen aus der ganzen Geschichte */
  readonly bilder?: boolean;
  /** nur diese Refs bleiben: ein voller Name oder ein Präfix mit `/` am Ende */
  readonly refs?: readonly string[];
  /** je Eintrag eine Identität `Name <adresse>` und die Identitäten, die in sie übergehen */
  readonly mailmap?: readonly { readonly neu: string; readonly alt: readonly string[] }[];
  /** Sätze, die wörtlich in Zeichenketten und Texten stehen und überall verschwinden: je Satz ein erfundener gleicher Länge, oder `ersatz` (Zitat-Regel: Kommentare) */
  readonly woertlich?: readonly (string | { readonly text: string; readonly ersatz: string })[];
  /** Wortlaute ohne Anführungszeichen, die über Zeilenenden und Kommentarzeichen hinweg stehen dürfen (`// `, `* `, `# `, `> ` am Anfang der Folgezeile): jeder wird zu „[Zitat entfernt]“,
   *  ohne Rücksicht auf Groß- und Kleinschreibung. Für Zitate, die die Zitat-Regel an ihrer Form nicht erkennt (gerade Anführungszeichen, kein Owner-Wort in der Zeile). */
  readonly zitatTexte?: readonly string[];
  /** jede Commit-Nachricht auf ihre erste Zeile kürzen (der Betreff bleibt, Rumpf und Trailer fallen weg) */
  readonly nachrichtErsteZeile?: boolean;
  /** Muster (Python-Regex auf Bytes), die in Inhalten und Nachrichten durch `ersatz` ersetzt werden, etwa eine Zeile in einem Trailer */
  readonly regex?: readonly { readonly muster: string; readonly ersatz: string }[];
  /** Einzelne Dateien, in jeder Fassung der Geschichte umgebaut: `transkript` macht aus einer aufgezeichneten Sitzung eine erfundene gleicher Form, `schluessel` ersetzt ein Schlüssel-Literal durch eines gleicher Länge */
  readonly dateien?: readonly { readonly pfad: string; readonly art: "transkript" | "schluessel" }[];
}

/** Endungen von Bildern und Aufnahmen. svg fehlt mit Absicht: es ist Text, den der Scan liest (Fleets eigenes Icon), kein Foto und keine Aufnahme. */
export const BILD_ENDUNGEN: readonly string[] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "heic", "heif", "avif", "tif", "tiff",
  "mp4", "m4v", "mov", "webm", "mkv", "avi", "cast", "mp3", "wav", "m4a", "ogg", "flac"];
const BILD_ENDUNG = new RegExp(`\\.(?:${BILD_ENDUNGEN.join("|")})$`, "i");

/** Ein Pfad, dessen Endung ein Bild oder eine Aufnahme ist. */
export const istBildPfad = (pfad: string): boolean => BILD_ENDUNG.test(pfad);

/** Die Art eines Bildes oder einer Aufnahme an den ersten Bytes, ohne Rücksicht auf die Endung; null, wenn keine bekannt ist. */
export function bildMagie(d: Uint8Array): string | null {
  const at = (o: number, s: string): boolean => s.split("").every((c, i) => d[o + i] === c.charCodeAt(0));
  if (d[0] === 0x89 && at(1, "PNG")) return "png";
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return "jpeg";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp";
  if (at(4, "ftyp")) return "mp4/mov";
  if (d[0] === 0x1a && d[1] === 0x45 && d[2] === 0xdf && d[3] === 0xa3) return "webm";
  return null;
}

/** Python für `git filter-repo --blob-callback`: ein Blob, der an den ersten Bytes ein Bild ist (siehe bildMagie), fällt samt seinen Pfaden weg. */
export const BILD_BLOB_CALLBACK = [
  "d = blob.data[:16]",
  "if d[:4] == b'\\x89PNG' or d[:3] == b'\\xff\\xd8\\xff' or d[:6] in (b'GIF87a', b'GIF89a') or (d[:4] == b'RIFF' and d[8:12] == b'WEBP')"
  + " or d[4:8] == b'ftyp' or d[:4] == b'\\x1a\\x45\\xdf\\xa3':",
  "  blob.skip()"].join("\n");

/** Ein Bild, das in Text steckt (eine data:-Adresse mit Nutzlast): so viele Zeichen Base64 gelten als Bild, kürzere als Beispieltext. */
export const DATA_URI = /data:(?:image|video|audio)\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]{100,}/g;

/** Zeilen für `--replace-text`: jede data:-Adresse mit Nutzlast verliert ihre Nutzlast. */
export const DATA_URI_ERSETZUNG = "regex:data:(image|video|audio)/([A-Za-z0-9.+-]+);base64,[A-Za-z0-9+/=]{100,}==>data:\\1/\\2;base64,\n";

/** Python-Regex (git filter-repo --path-regex) auf ganze Pfade, die eines der Wörter nennen, ohne Rücksicht auf Groß- und Kleinschreibung. */
export const pfadMitWort = (woerter: readonly string[]): string => `(?i).*(?:${woerter.map(pyEscape).join("|")}).*`;

/** Python-Regex auf ganze Pfade von Bildern und Aufnahmen. */
export const bildPfadRegex = (): string => `(?i).*\\.(?:${BILD_ENDUNGEN.join("|")})`;

/** Die Datei für `git filter-repo --mailmap`: `Neu <adresse> Alt <adresse>`, Name und Adresse des Alten müssen beide passen. */
export function mailmapDatei(eintraege: readonly { neu: string; alt: readonly string[] }[]): string {
  const ok = /^[^<>\n]+ <[^<>\s]+>$/;
  return eintraege.flatMap((e) => {
    if (!ok.test(e.neu) || e.alt.some((a) => !ok.test(a))) throw new Error("unbrauchbarer Mailmap-Eintrag: erwartet `Name <adresse>`");
    return e.alt.map((a) => `${e.neu} ${a}\n`);
  }).join("");
}

/** Bleibt der Ref? Ein Eintrag mit `/` am Ende ist ein Präfix, jeder andere ein voller Name. */
export const refBleibt = (ref: string, behalten: readonly string[]): boolean => behalten.some((b) => b.endsWith("/") ? ref.startsWith(b) : ref === b);

// --- die Positivliste: was veröffentlicht wird, ist Produkt und Wissen; alles andere fällt aus der ganzen Geschichte ---------------

/** Ordner, die ganz zum Produkt gehören: Code, Tests, Werkzeuge, Betrieb, Demo, Packs und Skills und die Dateien, die Fleet beim Start liest. */
export const POSITIV_ORDNER: readonly string[] = ["server", "src", "e2e", "tools", "ci", "public", "ops", "helper-daemon", "drills",
  "docs/start", "docs/skills", "docs/packs", "docs/aufgaben", ".claude", ".fleet", ".codex"];

/** Referenz-Doku in docs/: Dateien, die erklären, wie etwas ist oder wie man es benutzt, ohne Datum im Namen und ohne Plan, Entwurf, Audit, Auftrag oder Bericht.
 *  Eine Datei, die zwischen Produkt und Tagebuch liegt, bleibt nur, wenn ihr Titel beschreibt, was sie behandelt, statt zu erzählen, wann und von wem. */
export const POSITIV_DOKUMENTE: readonly string[] = ["docs/README.md", "docs/agent-objekt.md", "docs/clarification-channel.md", "docs/codex-recovery.md",
  "docs/container.md", "docs/controller.md", "docs/data-saver.md", "docs/dual-host-git-transport.md", "docs/e2e-trail.md", "docs/fleet-performance.md",
  "docs/haltung-auftraggeber.md", "docs/haltung-worker.md", "docs/harness-adapter.md", "docs/jev.md", "docs/knowledge-currency.md",
  "docs/kontext-einer-session.md", "docs/land-mechanics.md", "docs/lane-brief-template.md", "docs/pruefpraxis.md", "docs/review-signals.md", "docs/rollenkarten.md",
  "docs/schwarm-praxis.md", "docs/scope-inflation.md", "docs/self-api.md", "docs/suite-contention.md", "docs/system-capabilities.generated.md",
  "docs/repo-map.generated.md", "docs/tailored-context.md", "docs/testinstanz.md", "docs/trace-timeline-contract.md", "docs/ungoverned-artifacts.md",
  "docs/verfassung.md", "docs/verify-tiering.md", "docs/vorlage-start-AGENTS.md", "docs/konstellation/modell.md", "docs/how-it-works.md",
  "AGENTS.md", "README.md", "SHARING.md", "SYSTEM.md", "LICENSE", "Dockerfile", ".dockerignore", ".gitignore", "package.json", "tsconfig.json", "bun.lock", "bun.lockb"];

/** Python-Regex (git filter-repo --path-regex) auf ganze Pfade: die Positivliste, dazu jede Code-Datei im Wurzelordner. Wer nicht passt, fällt weg.
 *  Ausgenommen davon, auch wenn der Pfad sonst passt: Pfade, die eines der Wörter nennen, und (mit `ohneBilder`) Bilder und Aufnahmen. */
export function positivRegex(ohne: { woerter?: readonly string[]; bilder?: boolean } = {}): string {
  const nein = [...(ohne.woerter?.length ? [`.*(?i:${ohne.woerter.map(pyEscape).join("|")}).*`] : []), ...(ohne.bilder ? [`.*\\.(?i:${BILD_ENDUNGEN.join("|")})`] : [])];
  return `^${nein.map((n) => `(?!${n}$)`).join("")}(?:(?:${POSITIV_ORDNER.map(pyEscape).join("|")})/.*|${POSITIV_DOKUMENTE.map(pyEscape).join("|")}|[^/]+\\.(?:ts|js|mjs|sh|py|service|timer|plist|toml))$`;
}

/** Ein Pfad der Positivliste? (dieselbe Regel wie `positivRegex`, für Proben und Tests) */
export const istPositiv = (pfad: string): boolean => POSITIV_ORDNER.some((o) => pfad.startsWith(`${o}/`)) || POSITIV_DOKUMENTE.includes(pfad) || /^[^/]+\.(?:ts|js|mjs|sh|py|service|timer|plist|toml)$/.test(pfad);

// --- wörtliche Owner-Zitate -----------------------------------------------------------------------------------------------------

/** Ein Owner-Zitat im Text: nach dem Wort „[Zitat entfernt]“ in derselben Zeile steht ein Zitat in deutschen Anführungszeichen, das nicht schon ersetzt ist. */
export const OWNER_ZITAT = /\bowner[^\n]*?„(?!\[Zitat entfernt\]“)/gi;

/** Ein erfundener Satz genau so lang wie `text` (in UTF-16-Einheiten), mit Leerraum am Rand und dem Satzzeichen am Ende des Originals: ein Test, der Längen oder Umbrüche misst, sieht dasselbe. */
export function erfundenGleichLang(text: string): string {
  const fuell = ["Das", "ist", "ein", "erfundener", "Satz", "ohne", "echten", "Inhalt", "und", "dient", "nur", "als", "Platzhalter", "im", "Test"];
  const rand = /^\s*/.exec(text)![0], ende = /\s*$/.exec(text)![0];
  const kern = text.slice(rand.length, text.length - ende.length);
  const punkt = /[.?!:;,]$/.exec(kern)?.[0] ?? "";
  const n = kern.length - punkt.length;
  let s = "";
  for (let i = 0; s.length < n; i++) s += (s ? " " : "") + fuell[i % fuell.length];
  return rand + s.slice(0, n).replace(/ $/, "x") + punkt + ende;
}

/** Das Muster für einen Wortlaut, der über Zeilen laufen darf: die Wörter durch Leerraum oder Zeilenende samt Kommentarzeichen verbunden, ohne Rücksicht auf Groß- und Kleinschreibung. */
export const zitatRegex = (text: string): string =>
  `(?i)${text.trim().split(/\s+/).map(pyEscape).join("(?:[ \\t]+|[ \\t]*\\n[ \\t]*(?://+|\\*+|#+|>+)?[ \\t]*)")}`;

/** Zeilen für `--replace-text` und `--replace-message`: je Satz `literal:<satz>==><ersatz>`, längere zuerst; dazu die Muster als `regex:<muster>==><ersatz>`
 *  und die Wortlaute über Zeilen (`zitatTexte`) als Muster mit „[Zitat entfernt]“, die längeren zuerst. */
export function wortlautZeilen(woertlich: Umsetzen["woertlich"] = [], regex: Umsetzen["regex"] = [], zitatTexte: Umsetzen["zitatTexte"] = []): string {
  const e = woertlich.map((w) => typeof w === "string" ? { text: w, ersatz: erfundenGleichLang(w) } : w).filter((w) => w.text.length > 0)
    .sort((a, b) => b.text.length - a.text.length || a.text.localeCompare(b.text));
  for (const w of e) if (/\n|==>/.test(w.text) || /\n|==>/.test(w.ersatz)) throw new Error(`unbrauchbarer Wortlaut: ${w.text.length} Zeichen`);
  for (const r of regex) if (/\n|==>/.test(r.muster) || /\n|==>/.test(r.ersatz)) throw new Error(`unbrauchbares Muster: ${r.muster.length} Zeichen`);
  const z = [...zitatTexte].filter((t) => t.trim().length > 0).sort((a, b) => b.length - a.length || a.localeCompare(b));
  for (const t of z) if (/==>/.test(t)) throw new Error(`unbrauchbarer Wortlaut: ${t.length} Zeichen`);
  return [...e.map((w) => `literal:${w.text}==>${w.ersatz}\n`), ...z.map((t) => `regex:${zitatRegex(t)}==>[Zitat entfernt]\n`), ...regex.map((r) => `regex:${r.muster}==>${r.ersatz}\n`)].join("");
}

/** Python für `git filter-repo --file-info-callback`: `_umbau(pfad, inhalt)` baut die Dateien um, die `dateien` nennt; in jeder Fassung, byte für byte erfunden statt aufgezeichnet. */
export const DATEI_UMBAU_PYTHON = [
  "import re, hashlib",
  "def _h(b): return hashlib.md5(b).hexdigest().encode()",
  "_UU = re.compile(rb'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')",
  "def _uu(m):",
  "    h = _h(m.group()); return h[:8] + b'-' + h[8:12] + b'-4' + h[13:16] + b'-8' + h[17:20] + b'-' + h[20:32]",
  "_ID = re.compile(rb'\\b(msg|req|toolu)_[A-Za-z0-9]{8,}')",
  "def _id(m):",
  "    n = len(m.group()) - len(m.group(1)) - 1",
  "    return m.group(1) + b'_' + (_h(m.group()) * (n // 32 + 1))[:n]",
  "_SIG = re.compile(rb'(signature\\\\?\":\\\\?\")([A-Za-z0-9+/=_-]{16,})')",
  "def _sig(m): return m.group(1) + (_h(m.group(2)) * (len(m.group(2)) // 32 + 1))[:len(m.group(2))]",
  "_CWD = re.compile(rb'/private/tmp/claude-501/[^\"\\\\\\s]*')",
  "_REC = re.compile(rb'(\"recorded\":\\s*\")[^\"]*(\")')",
  "def _transkript(c):",
  "    c = _UU.sub(_uu, c); c = _ID.sub(_id, c); c = _SIG.sub(_sig, c); c = _CWD.sub(b'/tmp/probe', c)",
  "    c = _REC.sub(lambda m: m.group(1) + b'invented fixture of the form of a Claude Code probe session (tmux 120x40): frames are rows of a pane capture, transcript keeps user, assistant and queue-operation lines in order; ids, signatures, paths and dates are made up' + m.group(2), c)",
  "    return c.replace(b'2026-10-13', b'2026-01-01')",
  "_KEY = re.compile(rb'sk-ant-[A-Za-z0-9_\\-]{8,}')",
  "def _schluessel(c): return _KEY.sub(lambda m: b'sk-ant-' + b'x' * (len(m.group()) - 7), c)"].join("\n");

/** Der Rückruf für `--file-info-callback`: von `letzte` bleibt nur die genannte Fassung, und die Dateien aus `dateien` werden in jeder Fassung umgebaut. */
export const dateiCallbackPython = (letzte: Readonly<Record<string, string>>, dateien: NonNullable<Umsetzen["dateien"]> = []): string =>
  [DATEI_UMBAU_PYTHON, `_L = {${Object.entries(letzte).map(([p, b]) => `${JSON.stringify(p)}.encode(): ${JSON.stringify(b)}.encode()`).join(", ")}}`,
    `_ART = {${dateien.map((d) => `${JSON.stringify(d.pfad)}.encode(): ${JSON.stringify(d.art)}`).join(", ")}}`,
    "if filename in _L and blob_id != _L[filename]: return (None, mode, blob_id)",
    "if filename in _ART:", "  _alt = value.get_contents_by_identifier(blob_id)",
    "  _neu = _transkript(_alt) if _ART[filename] == 'transkript' else _schluessel(_alt)",
    "  if _alt is not None and _neu != _alt: blob_id = value.insert_file_with_contents(_neu)",
    "return (filename, mode, blob_id)"].join("\n");

/** Python für `git filter-repo --blob-callback` und `--message-callback` (Bytes): in einer Zeile, die „owner“ nennt, wird jedes Zitat „[Zitat entfernt]“, „[Zitat entfernt]“ und „[Zitat entfernt]“ hinter dem Wort
 *  durch „[Zitat entfernt]“ ersetzt. In Code (Zeilen mit import, export, const …) gilt das nur im Kommentar und in Zeilen, die ein Zitat dem Owner mit Datum zuschreiben („[Zitat entfernt]“, ein Datum, ein Doppelpunkt, dann das Zitat; ein Testtitel), nie sonst in einem String; JSON bleibt unberührt. Ein Zitat, das
 *  über das Zeilenende hinausgeht, wird in den folgenden bis zu zwei Zeilen bis zum schließenden Zeichen entfernt (in Code nur in Kommentarzeilen und Blockkommentaren), auch ein gerades Zitat,
 *  das hinter „owner, Datum:“ aufgeht und erst in der nächsten Zeile schließt. Als Auslöser gelten auch eine Z-Nummer und ein Datum, das unmittelbar vor einem Zitat steht („[Zitat entfernt]“); in Kommentaren
 *  auch ein Zitat in der Zeile nach einer, die den Owner nennt. In Prosa gilt in der Zeile nach einer, die den Owner nennt, auch ein Zitat mitten in der Zeile, wenn es mehrere Wörter hat; „[Zitat entfernt]“ ist ein Auslöser wie „[Zitat entfernt]“. Ein Wort in Anführungszeichen („[Zitat entfernt]“) und ein Dateiname mit owner lösen nichts aus. Die Regel ist eine
 *  Heuristik: ein Zitat vor dem Wort, ohne das Wort in der Zeile oder in einem String findet sie nicht. */
export const ZITAT_PYTHON = [
  "import re",
  "_OWN = re.compile(rb'(?i)\\bowner|\\bsein wort\\b|\\bw(?:oe|\\xc3\\xb6)rtlich\\b|\\bZ\\d{2,3}\\b|(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.\\d{1,2}\\.)[):,;]*\\s*(?:\\xe2\\x80\\x94|\\xe2\\x80\\x93|-)*\\s*(?=[\"\\xe2\\x80\\x9e])')",
  "_OWNW = re.compile(rb'(?i)\\bowner|\\bZ\\d{2,3}\\b')",
  "_A = re.compile(rb'\"[^\"\\n]{3,}\"|\\xe2\\x80\\x9c[^\\n]{3,}?\\xe2\\x80\\x9d')",
  "_STRENG = re.compile(rb'(?i)(?:said|says|verbatim|w\\xc3\\xb6rtlich|sense that|that morning|:)\\s*$')",
  "_WORT = re.compile(rb'(?i)(?:said|says|verbatim|w\\xc3\\xb6rtlich|woertlich|wortwoertlich)')",
  "_LOCKER = re.compile(rb'[:,(]\\s*$')",
  "_Q = re.compile(rb'\\xe2\\x80\\x9e[^\\n]*?(?:\\xe2\\x80\\x9c|\\xe2\\x80\\x9d|\")|\\xe2\\x80\\x9c[^\\n]*?\\xe2\\x80\\x9d|\\xc2\\xab[^\\n]*?\\xc2\\xbb')",
  "_PL = b'\\xe2\\x80\\x9e[Zitat entfernt]\\xe2\\x80\\x9c'",
  "_CODE = re.compile(rb'(?m)^\\s*(?:import|export|const|let|var|function|interface|type|class|def|async)\\b')",
  "_DATUM = re.compile(rb'(?i)\\bowner[^\\n]{0,30}(?:\\d{1,2}\\.\\d{1,2}\\.|\\bZ\\d{2,3}\\b|:\\s*\\xe2\\x80\\x9e)')",
  "_H = re.compile(rb'(?m)^#{1,4} \\S')",
  "_EXP = re.compile(rb'(?m)^(?:export|import)\\b')",
  "_TITEL = re.compile(rb'^\\s*(?:describe|test|it)(?:\\.\\w+)*\\(\\s*[\"\\'`]')",
  "_DATUM2 = re.compile(rb'\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.\\d{1,2}\\.')",
  "_MW = re.compile(rb'^(?:\"|\\xe2\\x80\\x9c)\\S[^\\n]* [^\\n]*\\S(?:\"|\\xe2\\x80\\x9d)$')",
  "_FOLGE = re.compile(rb'^\\s*(?://|#|\\*)?\\s*')",
  "_FOLGE_T = re.compile(rb'^\\s*(?:(?:and|und|or|oder|,|\\xc2\\xb7|\\xe2\\x80\\x94)\\s*)?(?=[\"\\xe2\\x80\\x9e\\xe2\\x80\\x9c])')",
  "_PRE = re.compile(rb'^(\\s*(?://|#|\\*|--)?\\s*)')",
  "def _kommentar(line):",
  "    s = line.lstrip()",
  "    if s.startswith((b'//', b'#', b'*', b'/*', b'--')): return len(line) - len(s)",
  "    i = 0",
  "    while True:",
  "        i = line.find(b'//', i)",
  "        if i < 0: return -1",
  "        v = line[:i]",
  "        if line[i - 1:i] != b':' and v.count(b'\"') % 2 == 0 and v.count(b\"'\") % 2 == 0 and v.count(b'`') % 2 == 0: return i",
  "        i += 2",
  "def _ok(gap, streng, m=None, mw=False):",
  "    if mw and not (m is not None and _MW.match(m)): return False",
  "    if len(gap) > 80 or (streng and b';' in gap): return False",
  "    gap = gap.rsplit(b';', 1)[-1]",
  "    if _DATUM2.search(gap) or _STRENG.search(gap): return True",
  "    if not streng and (len(gap) <= 40 or _LOCKER.search(gap)): return True",
  "    return bool(m is not None and len(gap) <= 60 and _MW.match(m))",
  "def _zeile(line, start, streng, folge, titel):",
  "    seg = line[start:]",
  "    o = _OWN.search(seg)",
  "    if o and not titel and o.group()[:1].isalpha() and (seg[o.start() - 1:o.start()] in (b'\"', b'-', b'/', b'_') or seg[o.end():o.end() + 1] in (b'\"', b'_') or seg[o.end():o.end() + 3] == b'.md'): o = None",
  "    f = None",
  "    gate = False",
  "    if not o and folge and not titel:",
  "        gate = bool(streng and b'\\xe2\\x80\\x9e' in seg and not _FOLGE_T.match(seg))",
  "        f = o = (_FOLGE if gate or not streng else _FOLGE_T).match(seg)",
  "    if not o: return line, False",
  "    mw = bool(f)",
  "    rest = _Q.sub(lambda q: _PL if (not gate or b' ' in q.group()) else q.group(), seg[o.end():])",
  "    teile = []; pos = 0",
  "    for m in _A.finditer(rest):",
  "        gap = rest[pos:m.start()]",
  "        teile.append(gap + (_PL if _ok(gap, streng, m.group(0), mw) else m.group(0))); pos = m.end()",
  "    tail = rest[pos:]",
  "    head = b''.join(teile)",
  "    t = tail.find(b'\"')",
  "    if t >= 0 and tail.count(b'\"') == 1 and tail[t + 1:t + 2].strip() and _ok(tail[:t], streng, None, mw) and (not streng or _DATUM2.search(tail[:t]) or _WORT.search(tail[:t]) or (len(tail[:t]) <= 24 and _LOCKER.search(tail[:t]))) and (line[:start] + seg[:o.end()] + head + tail[:t]).count(b'\"') % 2 == 0:",
  "        return line[:start] + seg[:o.end()] + head + tail[:t] + _PL, True",
  "    rest = head + tail",
  "    k = rest.find(b'\\xe2\\x80\\x9e')",
  "    while k >= 0 and (rest[k:k + len(_PL)] == _PL or (gate and _Q.match(rest, k))): k = rest.find(b'\\xe2\\x80\\x9e', k + 1)",
  "    if k >= 0: return line[:start] + seg[:o.end()] + rest[:k] + _PL, True",
  "    return line[:start] + seg[:o.end()] + rest, False",
  "def _zitate(data):",
  "    if data.lstrip()[:1] in (b'{', b'['): return data",
  "    n = len(_CODE.findall(data))",
  "    code = n >= 3 or data.startswith(b'#!') or (n >= 1 and not _H.search(data) and bool(_EXP.search(data)))",
  "    out = []; offen = 0; blk = False; folge = False",
  "    for line in data.split(b'\\n'):",
  "        if offen:",
  "            if (not code or blk or line.lstrip().startswith((b'//', b'#', b'*'))) and line.strip():",
  "                m = _PRE.match(line); k = re.search(rb'\\xe2\\x80\\x9c|\\xe2\\x80\\x9d|\"', line)",
  "                if k: line = m.group(1) + line[k.end():]; offen = 0",
  "                else: line = m.group(1); offen -= 1",
  "            else: offen = 0",
  "        if code:",
  "            if blk:",
  "                start = len(line) - len(line.lstrip()); blk = b'*/' not in line",
  "            else:",
  "                start = _kommentar(line)",
  "                if start >= 0 and line[start:start + 2] == b'/*' and line[start + 2:start + 3] in (b' ', b'*', b'') and b'*/' not in line[start:]: blk = True",
  "        else: start = 0",
  "        titel = start < 0 and bool(_TITEL.match(line)) and bool(_DATUM.search(line))",
  "        if titel: start = 0",
  "        if start >= 0:",
  "            neu, auf = _zeile(line, start, not code, folge, titel)",
  "            line = neu",
  "            if auf: offen = 2",
  "        folge = start >= 0 and bool(_OWN.search(line[start:]))",
  "        out.append(line)",
  "    return b'\\n'.join(out)"].join("\n");

export type IpKlasse = "ip-tailnet" | "ip-privat" | "ip-oeffentlich";
/** Tailnet (100.64.0.0/10), privat (RFC 1918), sonst öffentlich; Loopback, Link-Local, 0/8, Broadcast und die Doku-Netze zählen nicht. */
export function ipKlasse(ip: string): IpKlasse | null {
  const o = ip.split(".").map(Number);
  if (o.length !== 4 || o.some((x) => !Number.isInteger(x) || x > 255)) return null;
  const [a, b, c] = o as [number, number, number, number];
  if (a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254)) return null;
  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return null;
  if (a === 100 && b >= 64 && b <= 127) return "ip-tailnet";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "ip-privat";
  return "ip-oeffentlich";
}

/** Ein Pfad, der selbst ein Geheimnis-Träger ist: eine .env, Fleets fleet.json, ein Schlüssel. */
export function pfadArt(pfad: string): string | null {
  const base = pfad.split("/").pop() ?? pfad;
  if (base === ".env" || (base.startsWith(".env.") && !/\.(example|sample|template)$/.test(base))) return "datei-env";
  if (/^fleet\.json(\.|$)/.test(base)) return "datei-fleet-json";
  if (/\.(pem|key|p12|pfx)$/.test(base) || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(base)) return "datei-schluessel";
  return null;
}

export interface Fund { readonly art: string; readonly wert: string }
export interface ScanSetup {
  readonly namen: RegExp | null;
  readonly entscheiden: RegExp | null;
  /** Wörter, die der Lauf entfernt: jede Schreibweise, auch mitten in einem Wort (die Probe, dass nichts übrig bleibt) */
  readonly entfernen: RegExp | null;
  /** bekannte Geheimnisse: Wert → Bezeichnung der Quelle (nie der Wert selbst im Fund) */
  readonly geheim: ReadonlyMap<string, string>;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alternation = (woerter: readonly string[], grenzen: boolean): RegExp | null => woerter.length
  ? new RegExp(`${grenzen ? "\\b" : ""}(?:${[...woerter].sort((a, b) => b.length - a.length).map(escapeRe).join("|")})${grenzen ? "\\b" : ""}`, "gi")
  : null;

// Wörter der Bindung: jede Stelle, auch mitten in einem Wort, außer bei `wort` (nur das ganze Wort, wie der Ersatz es tut, siehe ersetzungsDatei)
const woerterRegex = (liste: readonly (string | Ersetzung)[]): RegExp | null => {
  const e = liste.map((x) => typeof x === "string" ? { name: x } : x).filter((x) => x.name.length > 0);
  const teile = [alternation(e.filter((x) => !x.wort).map((x) => x.name), false), alternation(e.filter((x) => x.wort).map((x) => x.name), true)]
    .filter((r): r is RegExp => r !== null).map((r) => r.source);
  return teile.length ? new RegExp(teile.join("|"), "gi") : null;
};

export function scanSetup(namen: readonly (string | Ersetzung)[], entscheiden: readonly string[], geheim: ReadonlyMap<string, string>, entfernen: readonly (string | Ersetzung)[] = []): ScanSetup {
  return { namen: woerterRegex(namen), entscheiden: alternation(entscheiden, true), entfernen: woerterRegex(entfernen), geheim };
}

/** Der Hash-Präfix, unter dem ein Fund im Bericht und in `geprueft` der Bindung steht (nie der Wert selbst). */
export const wertHash = (v: string): string => `sha256:${new Bun.CryptoHasher("sha256").update(v).digest("hex").slice(0, 12)}`;
const hash = wertHash;

const HEX_TOKEN = /\b(?:[0-9a-f]{48}|[0-9a-f]{32})\b/g;
const PRIVATER_SCHLUESSEL = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g;
const ANBIETER = /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|hf_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;
// eine Zuweisung an einen Namen, der ein Geheimnis meint, mit einem Wert, der kein Verweis ist (mindestens 16 Zeichen, Ziffer und Buchstabe)
const ZUWEISUNG = /\b[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY)\s*[=:]\s*["']?([A-Za-z0-9_\-+/.=]{16,})/g;
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g;

/** Alle Funde in einem Text. Namen, Entscheidungswörter und Adressen tragen ihren Text, jede Geheimnis-Art nur einen Hash. */
export function funde(text: string, s: ScanSetup): Fund[] {
  const out: Fund[] = [];
  if (s.namen) for (const m of text.matchAll(s.namen)) out.push({ art: "name", wert: m[0].toLowerCase() });
  if (s.entscheiden) for (const m of text.matchAll(s.entscheiden)) out.push({ art: "entscheiden", wert: m[0].toLowerCase() });
  if (s.entfernen) for (const m of text.matchAll(s.entfernen)) out.push({ art: "entfernt", wert: m[0].toLowerCase() });
  for (const m of text.matchAll(HEX_TOKEN)) {
    const quelle = s.geheim.get(m[0]);
    out.push({ art: m[0].length === 48 ? "token-48hex" : "token-32hex", wert: hash(m[0]) });
    if (quelle) out.push({ art: "geheimnis-exakt", wert: quelle });
  }
  for (const [wert, quelle] of s.geheim) if (!/^[0-9a-f]+$/.test(wert) && text.includes(wert)) out.push({ art: "geheimnis-exakt", wert: quelle });
  for (const _ of text.matchAll(OWNER_ZITAT)) out.push({ art: "owner-zitat", wert: "zitat" });
  for (const _ of text.matchAll(DATA_URI)) out.push({ art: "bild-data-uri", wert: "data-uri" });
  for (const m of text.matchAll(PRIVATER_SCHLUESSEL)) out.push({ art: "privater-schluessel", wert: hash(m[0]) });
  for (const m of text.matchAll(ANBIETER)) out.push({ art: "anbieter-schluessel", wert: hash(m[0]) });
  for (const m of text.matchAll(ZUWEISUNG)) {
    const v = m[1]!;
    if (/\d/.test(v) && /[A-Za-z]/.test(v) && !/env\.|^process|^https?:/.test(v)) out.push({ art: "env-zuweisung", wert: hash(v) });
  }
  for (const m of text.matchAll(IPV4)) {
    const k = ipKlasse(m[0]);
    if (k) out.push({ art: k, wert: m[0] });
  }
  return out;
}

/** Die bekannten Geheimnisse dieser Maschine aus fleet.json, .env und den Dateien der Bindung; Werte unter 16 Zeichen zählen nicht. */
export function geheimWerte(quellen: { fleetJson: string | null; env: string | null; dateien: readonly { pfad: string; text: string }[] }): Map<string, string> {
  const m = new Map<string, string>();
  const nimm = (v: unknown, quelle: string): void => { if (typeof v === "string" && v.length >= 16 && !/\s/.test(v)) m.set(v, quelle); };
  if (quellen.fleetJson) {
    try {
      const j: unknown = JSON.parse(quellen.fleetJson);
      if (j && typeof j === "object") {
        for (const [k, v] of Object.entries(j)) if (/token/i.test(k)) nimm(v, `fleet.json ${k}`);
        const slots = "slots" in j && Array.isArray(j.slots) ? j.slots : [];
        for (const s of slots) if (s && typeof s === "object" && "selfToken" in s) nimm(s.selfToken, "fleet.json slots[].selfToken");
      }
    } catch { /* eine unlesbare fleet.json liefert keine Werte; der Lauf meldet die Zahl der Werte */ }
  }
  for (const line of (quellen.env ?? "").split("\n")) {
    const z = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (z && /TOKEN|SECRET|PASSWORD|KEY/.test(z[1]!)) nimm(z[2]!.replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2"), `.env ${z[1]}`);
  }
  for (const d of quellen.dateien)
    for (const line of d.text.split("\n"))
      nimm(line.trim().replace(/^[A-Za-z_][A-Za-z0-9_]*\s*[:=]\s*/, "").replace(/^(['"])(.*)\1$/, "$2"), d.pfad);
  return m;
}

// --- was nach dem Umschreiben nicht bleiben darf: der Scan danach hält den Lauf an (Exit 2), solange davon etwas übrig ist ---------

/** Die Textteile eines Blobs mit NUL (ein Bild, ein Archiv, ein Programm, eine UTF-16-Datei), viermal gelesen: als UTF-8 mit jeder Folge von
 *  Steuerzeichen als Zeilenende; dasselbe ohne die NUL-Bytes (ASCII in UTF-16 an jeder Stelle eines Containers); als UTF-16 in beiden
 *  Byte-Reihenfolgen (ein Name mit Umlaut). So sieht der Scan einen Namen in den Metadaten eines Bildes oder in einer .strings-Datei, den der
 *  Text-Ersatz von filter-repo nicht anfasst. */
export function textTeile(d: Uint8Array): string {
  const teile = (bytes: Uint8Array): string => {
    const out = new Uint8Array(bytes.length);
    let n = 0, luecke = false;
    for (const b of bytes) {
      const steuer = b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d;
      if (steuer) { if (!luecke) out[n++] = 0x0a; luecke = true; } else { out[n++] = b; luecke = false; }
    }
    return new TextDecoder().decode(out.subarray(0, n));
  };
  const gerade = d.subarray(0, d.length - (d.length % 2));
  const getauscht = gerade.map((_, i) => gerade[i % 2 === 0 ? i + 1 : i - 1]!);
  const utf16 = (b: Uint8Array): string => new TextDecoder("utf-16le").decode(b).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]+/g, "\n");
  return [teile(d), teile(d.filter((b) => b !== 0)), utf16(gerade), utf16(getauscht)].join("\n");
}

/** Eine Mail-Adresse und ein Home-Ordner (`Users/<name>/`, `home/<name>/`): beide gehören in keinen Pfad der Kopie. */
export const MAIL_MUSTER = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
export const HOME_PFAD_MUSTER = /(?:^|\/)(?:Users|home)\/[^/]+\//;

/** Was an einem Pfad der Kopie nicht bleiben darf: ein Wort der Bindung (Namen und entfernte Wörter), eine Mail, ein Home-Ordner,
 *  ein Geheimnis-Träger (pfadArt). Jeder Fund trägt den Pfad als Wert. */
export function pfadFunde(pfad: string, s: ScanSetup): Fund[] {
  const out: Fund[] = [];
  const trifft = (r: RegExp | null): boolean => r !== null && new RegExp(r.source, "i").test(pfad);
  if (trifft(s.namen)) out.push({ art: "pfad-name", wert: pfad });
  if (trifft(s.entfernen)) out.push({ art: "pfad-entfernt", wert: pfad });
  if (MAIL_MUSTER.test(pfad)) out.push({ art: "pfad-mail", wert: pfad });
  if (HOME_PFAD_MUSTER.test(pfad)) out.push({ art: "pfad-home", wert: pfad });
  const art = pfadArt(pfad);
  if (art) out.push({ art, wert: pfad });
  return out;
}

/** Die Identitäten eines Commits oder Tags (`author`, `committer`, `tagger`) aus seinem Kopf, je `Name <adresse>`. */
export function identitaeten(objekt: string): string[] {
  const kopf = objekt.split("\n\n", 1)[0] ?? "";
  return [...kopf.matchAll(/^(?:author|committer|tagger) (.*<[^>\n]*>)/gm)].map((m) => m[1]!);
}

/** Was an einer Identität nicht bleiben darf: ein Wort aus einer der Listen der Bindung (ersetzen, entscheiden, entfernen) im Namen oder
 *  in der Adresse, und jede Identität, die der Owner nicht als Ziel seiner Mailmap freigegeben hat (`neu`; ohne Mailmap keine). */
export function identitaetFunde(identitaet: string, s: ScanSetup, freigegeben: ReadonlySet<string>): Fund[] {
  const out: Fund[] = [];
  for (const [art, r] of [["identitaet-name", s.namen], ["identitaet-entscheiden", s.entscheiden], ["identitaet-entfernt", s.entfernen]] as const)
    if (r && new RegExp(r.source, "i").test(identitaet)) out.push({ art, wert: identitaet });
  if (!freigegeben.has(identitaet)) out.push({ art: "identitaet-fremd", wert: identitaet });
  return out;
}

/** Arten, die in Inhalten und Nachrichten der Kopie nicht bleiben dürfen (Namen sind ersetzt, entfernte Wörter weg, kein Geheimnis). */
export const REST_INHALT_ARTEN: ReadonlySet<string> = new Set(["name", "entfernt", ...HALT_ARTEN]);

export interface Rest { readonly art: string; readonly wert: string; readonly wo: string }
/** Der Rest, der den Lauf anhält: alles außer dem, was ein Mensch angesehen und mit seinem Hash in `geprueft` der Bindung eingetragen hat.
 *  Ein bekannter echter Geheimniswert hält immer an. */
export function offenerRest(rest: readonly Rest[], geprueft: ReadonlySet<string>): Rest[] {
  return rest.filter((r) => r.art === "geheimnis-exakt" || !geprueft.has(r.wert.startsWith("sha256:") ? r.wert : wertHash(r.wert)));
}

/** Die Refs der Kopie: refs/heads/main und die Tags, die der Owner in der Bindung freigibt (ein voller Name oder `refs/tags/` als Präfix).
 *  Jeder andere Eintrag der Bindung ist ein Fehler, kein stilles Weglassen. */
export function kopieRefs(bindung: readonly string[] | undefined): string[] {
  const fremd = (bindung ?? []).filter((r) => r !== "refs/heads/main" && !r.startsWith("refs/tags/"));
  if (fremd.length) throw new Error(`refs der Bindung: nur refs/heads/main und refs/tags/… gehen in die Kopie, nicht ${fremd.join(", ")}`);
  return ["refs/heads/main", ...(bindung ?? []).filter((r) => r.startsWith("refs/tags/"))];
}

/** Das volle Repack nach filter-repo: ohne `--repack` keines (die Kopie bleibt größer, aber der Push packt ohnehin neu); mit ihm ein begrenztes,
 *  das den Rechner nicht an seine Grenze bringt (Lauf 5: --window=250 ohne Grenze 44 min, Load 13). */
export function repackBefehl(mirror: string, an: boolean): string[] | null {
  return an ? ["nice", "-n", "10", "git", "-C", mirror, "repack", "-a", "-d", "-f", "-q", "--window=250", "--depth=50", "--window-memory=256m", "--threads=2"] : null;
}

/** Die Freigabe einer sauberen Kopie: der Tip von main, jeder Ref der Kopie, der Hash des Berichts, die Zeit. Der pre-push-Hook
 *  (tools/git-hooks/pre-push) lässt einen Push aus der Kopie nur durch, wenn jeder geschobene Ref mit seinem Wert hier steht. */
export interface Freigabe { readonly tip: string; readonly refs: Readonly<Record<string, string>>; readonly bericht: { readonly datei: string; readonly sha256: string }; readonly zeit: string }
export function freigabe(refs: Readonly<Record<string, string>>, bericht: { datei: string; inhalt: Uint8Array | string }, zeit = new Date()): Freigabe {
  const tip = refs["refs/heads/main"];
  if (!tip) throw new Error("keine Freigabe ohne refs/heads/main");
  return { tip, refs, bericht: { datei: bericht.datei, sha256: new Bun.CryptoHasher("sha256").update(bericht.inhalt).digest("hex") }, zeit: zeit.toISOString() };
}
