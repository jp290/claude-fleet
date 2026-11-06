// DER MOMENT EINES PACKS (plan packs-wirken §1.2, Bauschritt 5): Fleet sieht manche Momente selbst, weil es die Tür beantwortet, die ein
// Sitz gerade ruft, oder das Ereignis schickt. Dort gibt es den Abschnitt mit, der jetzt hilft, auf jedem Harness, ohne dass das Modell
// eine Skill öffnen muss. Das Register sagt es je Pack im Feld `moment`:
//   { "door": "POST /api/self/seats/open", "anchor": "## Leading the work", "on": "first" }
//   { "event": "succession-threshold", "anchor": "### In the turn the hint arrives", "on": "first" }
//   { "event": "opened-by-seat", "anchor": "## The first message from the seat that opened you", "on": "first" }
// `on: first` bringt den Abschnitt mit der ersten Antwort dieser Tür (bzw. dem ersten Ereignis) je Belegung, `on: refusal` mit der ersten
// Verweigerung je Belegung, und das ist heute nur ein 409 der Land-Tür (server.ts: ein 400, 403 oder 404 ist ein falscher Aufruf, kein
// Zustand, auf den ein Akt antwortet). Die Antwort kommt NACH dem Akt: sie lehrt die folgenden Akte derselben Art. Ein Moment geht nur an
// einen Sitz, dessen Harness sein Pack nennt (`harnesses`): die Zahlen von nachfolge-klug gelten für Claudes Cache, nicht für GLM.
//
// DER ABSCHNITT reicht von der Ankerzeile bis zur nächsten Überschrift JEDER Stufe, also ohne seine Unterabschnitte: so bestimmt der Text
// selbst, was mitkommt, und wer den ganzen Pack liest, liest dieselben Sätze. Höchstens MOMENT_MAX_BYTES (Entscheid der Orchestratorin:
// bis 2 kB je Lieferung); der Validator lehnt einen größeren ab. Ein Ereignis wird in die Pane GETIPPT (server.ts#tickMigrate): sein
// Abschnitt trägt kein Anführungszeichen, keinen Apostroph und keinen Backtick, und er wird zu einer Zeile.
//
// Rein: alles hier bekommt Text und Register übergeben und liest weder Platte noch git.
import { sectionAt } from "./context-sections";

export const MOMENT_DOORS = ["POST /api/self/seats/open", "POST /api/self/branches/land"] as const;
export type MomentDoor = typeof MOMENT_DOORS[number];
// `opened-by-seat`: die erste Nachricht an einen Sitz, den ein anderer Sitz öffnete (POST /api/self/seats/open oder /branches/open); sie
// kommt einmal je Belegung, weil ein Sitz einmal geöffnet wird, und trägt den Abschnitt nach seinem Ziel.
export const MOMENT_EVENTS = ["succession-threshold", "opened-by-seat"] as const;
export type MomentEvent = typeof MOMENT_EVENTS[number];
export const MOMENT_ON = ["first", "refusal"] as const;
export type MomentOn = typeof MOMENT_ON[number];
export const MOMENT_MAX_BYTES = 2048;
const MOMENT_KEYS: ReadonlySet<string> = new Set(["door", "event", "anchor", "on"]);
const GETIPPT_VERBOTEN = /['"`’‘“”„]/;

export type PackMoment = { readonly anchor: string; readonly on: MomentOn } & ({ readonly door: MomentDoor } | { readonly event: MomentEvent });

/** Der Abschnitt eines Moments in einem Quelltext: von der Ankerzeile bis zur nächsten Überschrift jeder Stufe, ohne Leerzeilen am Ende. */
export function momentCut(text: string, path: string, anchor: string): string | null {
  const section = sectionAt(text, path, anchor);
  if (section === null) return null;
  const zeilen = section.split("\n");
  let fence = false;
  for (let i = 1; i < zeilen.length; i++) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(zeilen[i]!)) fence = !fence;
    if (!fence && /^ {0,3}#{1,6}[ \t]/.test(zeilen[i]!)) return zeilen.slice(0, i).join("\n").trimEnd();
  }
  return section.trimEnd();
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const momentsOf = (raw: unknown): unknown[] => Array.isArray(raw) ? raw : [raw];

/** Die Funde eines `moment`-Felds; leer = gültig. `sections` sind die Abschnitte der Quellen des Packs (Pfad, Text), soweit bekannt;
 *  ein Anker muss in einem davon stehen, denn ein Moment bringt einen Teil des Packs, keinen fremden Text. */
export function momentIssues(raw: unknown, sections: readonly { path: string; text: string }[] | null): string[] {
  const issues: string[] = [];
  const list = momentsOf(raw);
  if (!list.length) return ["moment must name at least one door or event"];
  const seen = new Set<string>();
  for (const [i, m] of list.entries()) {
    const wo = list.length > 1 ? `moment ${i}` : "moment";
    if (!isRecord(m)) { issues.push(`${wo} must be an object { door | event, anchor, on }`); continue; }
    for (const key of Object.keys(m)) if (!MOMENT_KEYS.has(key)) issues.push(`${wo}: unknown key ${key}`);
    const hatTuer = "door" in m, hatEreignis = "event" in m;
    if (hatTuer === hatEreignis) issues.push(`${wo} names exactly one of door or event`);
    if (hatTuer && !(MOMENT_DOORS as readonly unknown[]).includes(m.door)) issues.push(`${wo}: door must be one of ${MOMENT_DOORS.join(", ")}`);
    if (hatEreignis && !(MOMENT_EVENTS as readonly unknown[]).includes(m.event)) issues.push(`${wo}: event must be one of ${MOMENT_EVENTS.join(", ")}`);
    if (!(MOMENT_ON as readonly unknown[]).includes(m.on)) issues.push(`${wo}: on must be first or refusal`);
    if (hatEreignis && m.on === "refusal") issues.push(`${wo}: an event has no refusal, its on is first`);
    const key = `${String(m.door ?? m.event)} ${String(m.on)}`;
    if (seen.has(key)) issues.push(`${wo}: ${key} is named twice`);
    seen.add(key);
    if (typeof m.anchor !== "string" || !/^#{1,6} \S/.test(m.anchor) || /[\r\n]/.test(m.anchor)) {
      issues.push(`${wo}: anchor must be one markdown heading of the pack`);
      continue;
    }
    if (sections === null) continue;
    const treffer = sections.flatMap((s) => { const t = momentCut(s.text, s.path, m.anchor as string); return t === null ? [] : [t]; });
    if (!treffer.length) { issues.push(`${wo}: anchor ${m.anchor} is no heading inside the pack's sources`); continue; }
    const bytes = Buffer.byteLength(treffer[0]!);
    if (bytes > MOMENT_MAX_BYTES) issues.push(`${wo}: the section under ${m.anchor} has ${bytes} bytes — a moment brings at most ${MOMENT_MAX_BYTES}`);
    if (hatEreignis && GETIPPT_VERBOTEN.test(treffer[0]!))
      issues.push(`${wo}: the section under ${m.anchor} is typed into the pane — no quote, apostrophe or backtick`);
  }
  return issues;
}

export interface RegisterEintrag { readonly id: string; readonly sources?: readonly { readonly path: string; readonly anchor: string }[];
  readonly moment?: unknown; readonly personal?: boolean; readonly harnesses?: readonly string[] }
/** Was eine Tür bzw. ein Ereignis mitgibt: der Pack, die Überschrift, der Abschnitt und der Weg zum Rest. */
export interface MomentLieferung { readonly pack: string; readonly section: string; readonly text: string; readonly rest: string }

/** Die Lieferung für eine Tür oder ein Ereignis aus dem Register an einen Sitz mit `harness` (aufgelöst wie context-plan.ts#resolveContextHarness);
 *  `lies` gibt den Text eines Quellpfads (oder null). Ein persönlicher Pack hat keinen Moment: seine Zeilen gehen über keine Tür, deren
 *  Antwort ein Sitz eines anderen Anbieters liest. Ein Pack, der den Harness nicht nennt, auch nicht: er gilt dort nicht. */
export function momentLieferung(register: readonly RegisterEintrag[], wo: { door: MomentDoor } | { event: MomentEvent }, on: MomentOn,
  harness: string, lies: (path: string) => string | null): MomentLieferung | null {
  for (const pack of register) {
    if (!pack || typeof pack.id !== "string" || pack.moment === undefined || pack.personal === true || !Array.isArray(pack.sources)) continue;
    if (!Array.isArray(pack.harnesses) || !pack.harnesses.includes(harness)) continue;
    for (const m of momentsOf(pack.moment)) {
      if (!isRecord(m) || m.on !== on || typeof m.anchor !== "string") continue;
      if ("door" in wo ? m.door !== wo.door : m.event !== wo.event) continue;
      for (const source of pack.sources) {
        const text = lies(source.path);
        const section = text === null ? null : sectionAt(text, source.path, source.anchor);
        const cut = section === null ? null : momentCut(section, source.path, m.anchor);
        if (cut === null || Buffer.byteLength(cut) > MOMENT_MAX_BYTES) continue;
        return { pack: pack.id, section: m.anchor.replace(/^#+\s*/, ""), text: cut.split("\n").slice(1).join("\n").trim(),
          rest: `GET /api/self/context/${pack.id}` };
      }
    }
  }
  return null;
}

/** Ein Ereignis wird getippt: der Abschnitt als eine Zeile, mit seiner Herkunft. */
export const getippterMoment = (l: MomentLieferung): string =>
  `From the pack ${l.pack} (${l.section}): ${l.text.replace(/\s+/g, " ").trim()}`;
