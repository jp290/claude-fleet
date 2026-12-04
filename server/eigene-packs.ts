// EIGENE PACKS (Harness 2.0, Kern „einrichten“, Owner 24.10. über Slot 6: eine Session baut mit ihrem Nutzer den Agenten, den er haben will):
// ein Pack, den eine Session schreibt, liegt privat in Fleets Zustand, nie in einem Repo, und gilt sofort, ohne Land. Er steht neben den
// Packs aus Fleets Register (.fleet/context-packs.json) im Katalog, kommt aber zu keinem Sitz von selbst: nur wer ihn wählt, liest ihn — im
// Startfenster als Stein (eine Liste an der Tür, `bibliothek`), oder die Nachfolgerin einer Session, die ihn sich gibt (server/selbst-einrichten.ts).
// Ein Pack im Repo bleibt der Weg über docs/packs, das Register und den Land (docs/packs/making-a-pack.md).
//
// Die Datei: ein Kopf aus `schlüssel: JSON`-Zeilen zwischen zwei `---`, dann der Text ab seiner Titelzeile `# …`.
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_AGENTMD_BYTES } from "./agentmd";
import { merkeAenderung, packText, type Aenderung, type Wer } from "./aenderungen";
import type { PackWeg } from "./sitz-wissen";

export const EIGENE_PACKS_ORDNER = "eigene-packs";
// so groß wie ein Purpose an der Owner-Tür (server/agentmd.ts): eine ganze AGENTS.md, die jemand ins Startfenster zieht, passt hinein
export const EIGENER_PACK_MAX_BYTES = MAX_AGENTMD_BYTES;
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const USE_WHEN_MAX = 120;

export interface EigenerPack {
  readonly id: string;
  readonly useWhen: string;
  /** der Text ab der Titelzeile, wie er im Start steht */
  readonly text: string;
  /** die Titelzeile ohne `# ` */
  readonly titel: string;
  readonly pfad: string;
  readonly bytes: number;
  /** der Weg, den eine neue Wahl ohne eigene Angabe für diesen Pack übernimmt (server/sitz-wissen.ts#wegeDerWahl): `way: "start" | "skill"
   *  im Kopf, geschrieben von POST /api/self/packs. Fehlt er, kommt ein neu gewählter eigener Pack als Skill. */
  readonly way?: PackWeg;
  /** wer ihn geschrieben hat, etwa „Slot 8“; null bei einer Datei von Hand */
  readonly von: string | null;
  readonly am: number | null;
  /** die Marke am Wissen: dieser Text bleibt daheim und wird in einer geteilten Datei ein leerer Platz. Sie gilt, wenn die Datei `personal: true` trägt,
   *  und auch dann, wenn sie gar keine trägt (`vorStand`): ein Pack von vor dieser Marke bleibt daheim, bis jemand ihn freigibt. */
  readonly personal?: true;
  /** die Person hat genau diesen Text freigegeben (setzePackMarke): der Hash von useWhen und Text, wie sie ihn im Teilen-Fenster sah. Schreibt ein Sitz einen anderen Text, fällt der Pack
   *  auf „bleibt daheim“ zurück (schreibEigenenPack, D1c). Ein Pack ohne diese Marke wurde nie von der Person freigegeben: er reist, weil er so geschrieben wurde. */
  readonly freigegeben?: string;
  /** der Pack trug beim Lesen keine Marke (geschrieben, bevor eigene Packs mitreisen konnten): er gilt als persönlich, bis `personal: false` an ihm steht */
  readonly vorStand?: true;
  /** wer ihn schrieb, als Herkunft: die Linie (`linie`, die Linien-Kennung des Sitzes, der ihn schrieb) und der gespeicherte Agent (`agent`), aus dem dieser Sitz kam;
   *  null bei einem Pack ohne diese Marke (von Hand oder von vor der Marke: er zählt als der Person eigen) */
  readonly herkunft?: PackHerkunft;
  /** ein anderer Sitz als der, der ihn schrieb, hat ihn ersetzt (Punkt 8): wer, wann, und der Hash des Textes davor, der im Verlauf erhalten blieb. Die Leser sehen es im Start-Brief. */
  readonly geaendertVon?: PackAenderung;
}
export interface PackAenderung { readonly slot: number; readonly am: number; readonly vorher: string }
const aenderungAus = (v: unknown): PackAenderung | undefined => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  return Number.isInteger(r.slot) && typeof r.am === "number" && typeof r.vorher === "string" && /^[0-9a-f]{8,64}$/.test(r.vorher)
    ? { slot: r.slot as number, am: r.am, vorher: r.vorher } : undefined;
};
/** Wo der alte Quer-Verlauf seine Texte ablegte (`<eigene-packs>/verlauf/<id>.<am>.md`), bevor jeder Schreiber in den einen Verlauf schrieb
 *  (server/aenderungen.ts); was dort noch liegt, liest `bun server/aenderungen.ts einlesen` als erste Zeilen ein. Nichts schreibt mehr hinein. */
export const PACK_VERLAUF_ORDNER = "verlauf";
/** Woher ein eigener Pack stammt (Punkt 8): `linie` ist die Linie des Sitzes, der ihn schrieb (Slot.linie), `agent` der gespeicherte Agent, aus dem er startete,
 *  `fremd` ein Sitz, der aus einer fremden Datei oder als Kind eines anderen Sitzes kam und darum nicht zu den eigenen Sitzen der Person zählt. */
export interface PackHerkunft { readonly linie?: string; readonly agent?: string; readonly fremd?: true }
const herkunftAus = (v: unknown): PackHerkunft | undefined => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  const out: { linie?: string; agent?: string; fremd?: true } = {};
  if (typeof r.linie === "string" && r.linie) out.linie = r.linie.slice(0, 120);
  if (typeof r.agent === "string" && r.agent) out.agent = r.agent.slice(0, 120);
  if (r.fremd === true) out.fremd = true;
  return Object.keys(out).length ? out : undefined;
};

export const eigenePacksDir = (stateDir: string): string => join(stateDir, EIGENE_PACKS_ORDNER);
const titelVon = (text: string): string | null => /^# (.+)$/m.exec(text.trimStart().split("\n")[0] ?? "")?.[1]?.trim() || null;

/** Eine Datei als Pack; null, wenn sie keiner ist (kein Kopf, keine Titelzeile, zu groß). Rein. */
export function eigenerPackAus(id: string, roh: string, pfad: string): EigenerPack | null {
  if (!PACK_ID.test(id)) return null;
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(roh);
  if (!m) return null;
  const kopf: Record<string, unknown> = {};
  for (const zeile of m[1]!.split("\n")) {
    const k = /^([a-zA-Z]+): (.*)$/.exec(zeile);
    if (!k) continue;
    try { kopf[k[1]!] = JSON.parse(k[2]!); } catch { return null; }
  }
  const text = m[2]!.trim();
  const titel = titelVon(text);
  const bytes = Buffer.byteLength(text);
  if (typeof kopf.useWhen !== "string" || !titel || bytes > EIGENER_PACK_MAX_BYTES) return null;
  // DIE MARKE: `personal: true` bleibt daheim, `personal: false` reist (geschrieben nach dieser Änderung, oder freigegeben); fehlt sie, ist der Pack von vor
  // der Marke und bleibt daheim, bis jemand ihn freigibt. Der private Pack des Owners bleibt immer daheim.
  const vorStand = typeof kopf.personal !== "boolean";
  const personal = kopf.personal === true || vorStand || id === PRIVATER_OWNER_PACK_ID;
  const herkunft = herkunftAus(kopf.herkunft);
  const freigegeben = !personal && typeof kopf.freigegeben === "string" && /^[0-9a-f]{16}$/.test(kopf.freigegeben) ? kopf.freigegeben : undefined;
  const way = kopf.way === "start" || kopf.way === "skill" ? kopf.way as PackWeg : undefined;
  return { id, useWhen: kopf.useWhen, text, titel, pfad, bytes, von: typeof kopf.von === "string" ? kopf.von : null,
    am: typeof kopf.am === "number" ? kopf.am : null, ...(personal ? { personal: true as const } : {}), ...(vorStand ? { vorStand: true as const } : {}),
    ...(freigegeben ? { freigegeben } : {}), ...(way ? { way } : {}), ...(herkunft ? { herkunft } : {}), ...(aenderungAus(kopf.geaendertVon) ? { geaendertVon: aenderungAus(kopf.geaendertVon)! } : {}) };
}

/** Alle eigenen Packs, nach Id; eine Datei, die keiner ist, wird übersprungen. */
export function liesEigenePacks(stateDir: string): EigenerPack[] {
  const dir = eigenePacksDir(stateDir);
  let namen: string[];
  try { namen = readdirSync(dir); } catch { return []; }
  return namen.filter((name) => name.endsWith(".md")).sort().flatMap((name) => {
    const pfad = join(dir, name);
    try {
      const pack = eigenerPackAus(name.slice(0, -3), readFileSync(pfad, "utf8"), pfad);
      return pack ? [pack] : [];
    } catch { return []; }
  });
}

/** DER PACK AN DER TÜR (POST /api/self/packs): genau id, useWhen, text, way. `register` sind die Ids aus Fleets Register: ein eigener Pack
 *  schattet keinen von dort. Den privaten Pack des Owners schreibt nur die Orchestratorin (`orchestratorin`): er steht in ihrem Start,
 *  und sie läuft ohne Classifier, also wäre er sonst eine Tür jeder Session in ihren Start (Slot 1, 26.10.). `way` ist der Weg, den eine
 *  neue Wahl ohne eigene Angabe für diesen Pack übernimmt (Strang CE); fehlt er, kommt der Pack als Skill. Rein. */
export function eigenerPackDerTuer(body: unknown, register: ReadonlySet<string>, orchestratorin = false, fremd: false | "kind" | "datei" = false):
  { ok: true; pack: { id: string; useWhen: string; text: string; personal?: true; way?: PackWeg } } | { ok: false; error: string; status?: number } {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!b) return { ok: false, error: 'expected { "id", "useWhen", "text" }' };
  const unbekannt = Object.keys(b).filter((k) => !["id", "useWhen", "text", "personal", "way"].includes(k));
  if (unbekannt.length) return { ok: false, error: `a pack is only text — the door reads id, useWhen, text, personal, way, not ${unbekannt.join(", ")}` };
  if (b.personal !== undefined && typeof b.personal !== "boolean") return { ok: false, error: "personal must be true or false" };
  if (b.way !== undefined && b.way !== "start" && b.way !== "skill") return { ok: false, error: 'way must be "start" (word for word in the start) or "skill" (only its useWhen line, the text on call)' };
  if (b.personal === true && b.id === PRIVATER_OWNER_PACK_ID && !orchestratorin) return { ok: false, error: `„${b.id}“ is the owner's private pack — only the Orchestratorin or a seat the owner gave mail.relay writes it` };
  if (typeof b.id !== "string" || !PACK_ID.test(b.id)) return { ok: false, error: "id must be lowercase letters, digits and hyphens (at most 80)" };
  // DER PLATZ GEHÖRT DEN SITZEN DER PERSON (Prüfung Stück 6, D1): wer ihn zuerst schreibt, ersetzt den neutralen Text im Start aller ihrer Sitze und sperrt ihre eigenen Sitze aus
  // (pack-herkunft.ts: die Marke „fremd“ des ersten Schreibers). Ein Kind (`fremd: "kind"`, es hat einen Öffner) und ein Sitz aus einer fremden Datei (`"datei"`, ihn öffnete die Person selbst) bekommen ihn darum nie; das Kind schlägt ihn seinem Öffner vor, der andere der Person (R2: die Absage zeigt nie auf niemanden).
  if (b.id === PLATZ_DER_PERSON_ID && fremd) return { ok: false, status: 409, error: `„${b.id}“ is the person's own place in every start — only a seat of the person writes it. ${fremd === "kind" ? "Propose your text to the seat that opened you, or" : "Tell the person: they write it from a seat of their own, or"} write yours under another id.` };
  if (register.has(b.id) && b.id !== PLATZ_DER_PERSON_ID) return { ok: false, error: `„${b.id}“ is a pack of Fleet's register — give yours its own id` };
  if (b.id === PRIVATER_OWNER_PACK_ID && !orchestratorin) return { ok: false, error: `„${b.id}“ is the owner's private pack — only the Orchestratorin or a seat the owner gave mail.relay writes it` };
  if (typeof b.useWhen !== "string" || !b.useWhen.trim() || b.useWhen.length > USE_WHEN_MAX || /[\r\n]/.test(b.useWhen))
    return { ok: false, error: `useWhen must be one line of at most ${USE_WHEN_MAX} characters: the moment to read it` };
  if (typeof b.text !== "string" || !titelVon(b.text)) return { ok: false, error: "text must begin with its title line `# …`" };
  const text = b.text.trim();
  if (Buffer.byteLength(text) > EIGENER_PACK_MAX_BYTES) return { ok: false, error: `text is larger than ${EIGENER_PACK_MAX_BYTES / 1000} KB` };
  return { ok: true, pack: { id: b.id, useWhen: b.useWhen.trim(), text, ...(b.personal === true || b.id === PLATZ_DER_PERSON_ID ? { personal: true as const } : {}),
    ...(b.way === "start" || b.way === "skill" ? { way: b.way } : {}) } };
}

/** THE OWNER'S PRIVATE PACK (owner 26.10.: the personal part of working-with-the-owner must not be published). The pack itself lives
 *  in Fleet's state dir and is written by the Orchestratorin through POST /api/self/packs; no sentence of it stands in this tree. Here
 *  only its id, so the Orchestratorin's start can find it when it exists. */
export const PRIVATER_OWNER_PACK_ID = "working-with-this-owner";

/** DER PLATZ DER PERSON (Stück 6, Punkt 5; Owner 4.11.: „[Zitat entfernt]“):
 *  ein eigener Pack mit dieser Kennung darf geschrieben werden, obwohl die Kennung im Register steht, und er ersetzt dort den neutralen Text für jeden Sitz dieser Fleet
 *  (server.ts#seatKnowledgeFor). Er ist immer persönlich: sein Text steht in keiner geteilten Datei, ein `personal: false` im Body gibt ihn nicht frei. */
export const PLATZ_DER_PERSON_ID = "working-with-the-owner";

/** Der Hash dessen, was die Person freigibt: useWhen und Text. */
export const packFreigabeHash = (useWhen: string, text: string): string => new Bun.CryptoHasher("sha256").update(`${useWhen}\n${text.trim()}`).digest("hex").slice(0, 16);

/** Schreibt den Pack, ganz oder gar nicht; `ersetzt`, wenn es ihn schon gab. Die Marke steht immer in der Datei: `personal: true` oder `personal: false`
 *  (ein Pack ohne `personal` reist). `herkunft`: woher der Schreibende kam (Punkt 8). JEDES SCHREIBEN IST EINE ZEILE IM VERLAUF (server/aenderungen.ts,
 *  Richtung Schritt 14), die eigene Überarbeitung eines Sitzes so gut wie das Überschreiben durch einen anderen: `wer` nennt den Schreiber (ohne ihn
 *  steht `von` da), `why` sein Warum, `restores` die Zeile, deren Text davor er zurückbringt. */
export function schreibEigenenPack(stateDir: string, pack: { id: string; useWhen: string; text: string; personal?: boolean; way?: PackWeg }, von: string, am = Date.now(),
  opts: { herkunft?: PackHerkunft; quer?: { slot: number }; wer?: Wer; why?: string | null; restores?: string } = {}):
  { pack: EigenerPack; ersetzt: boolean; zurueckDaheim: boolean; aenderung: Aenderung | null } {
  const { herkunft, quer } = opts;
  const dir = eigenePacksDir(stateDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const pfad = join(dir, `${pack.id}.md`);
  let ersetzt = true, vorher: string | null = null;
  try { vorher = readFileSync(pfad, "utf8"); } catch { ersetzt = false; }
  // QUER ÜBERSCHRIEBEN (ein anderer Sitz der Person als der, der ihn schrieb): der alte Text bleibt im Verlauf wie bei jedem Schreiben, und der Pack nennt, wer ihn änderte
  let geaendert = "";
  if (vorher !== null && quer) {
    geaendert = `geaendertVon: ${JSON.stringify({ slot: quer.slot, am, vorher: new Bun.CryptoHasher("sha256").update(vorher).digest("hex").slice(0, 16) })}\n`;
  }
  // DIE MARKE BLEIBT BEIM ÜBERSCHREIBEN (Prüfung Stück 5, D1): ein Pack, der daheim bleibt (`personal: true` oder von vor der Marke), wird durch Neuschreiben nicht freigegeben, auch
  // nicht mit `personal: false` im Body; freigeben tut nur die Person im Teilen-Fenster (setzePackMarke). Die Tür hebt die Marke höchstens an (false → true).
  const alt = vorher === null ? null : eigenerPackAus(pack.id, vorher, pfad);
  const bleibtDaheim = vorher !== null && (alt === null || alt.personal === true); // eine Datei, die keiner mehr ist, bleibt auch daheim
  // DIE FREIGABE GALT DEM TEXT, DEN DIE PERSON SAH (Owner, D1c): schreibt ein Sitz einen anderen Text oder anderes useWhen über einen freigegebenen Pack, fällt er auf „[Zitat entfernt]“ zurück;
  // die Person gibt ihn mit einem Griff wieder frei. Derselbe Text bleibt frei. „[Zitat entfernt]“ geht vor jedem anderen Ziel.
  const zurueckDaheim = alt !== null && alt.personal !== true && alt.freigegeben !== undefined && alt.freigegeben !== packFreigabeHash(pack.useWhen, pack.text);
  const personal = pack.personal === true || bleibtDaheim || zurueckDaheim;
  const freigegeben = !personal && alt?.freigegeben !== undefined ? `freigegeben: ${JSON.stringify(alt.freigegeben)}\n` : "";
  // DER WEG BLEIBT BEIM ÜBERSCHREIBEN (wie die Marke, D1): ein Körper ohne `way` behält den Weg des Packs; erst eine neue Angabe dreht ihn
  const way = pack.way ?? alt?.way;
  const roh = `---\nuseWhen: ${JSON.stringify(pack.useWhen)}\nvon: ${JSON.stringify(von)}\nam: ${am}\npersonal: ${personal ? "true" : "false"}\n${freigegeben}${way ? `way: ${JSON.stringify(way)}\n` : ""}${herkunft && Object.keys(herkunft).length ? `herkunft: ${JSON.stringify(herkunft)}\n` : ""}${geaendert}---\n${pack.text}\n`;
  const tmp = `${pfad}.${process.pid}.tmp`;
  writeFileSync(tmp, roh, { mode: 0o600 });
  renameSync(tmp, pfad);
  // der Text davor, wie die Tür ihn nähme; eine Datei, die keiner mehr war, als das, was in ihr stand
  const aenderung = merkeAenderung(stateDir, { art: "pack", ding: pack.id, wer: opts.wer ?? { text: von, slot: null, openedAt: null }, why: opts.why ?? null,
    vorher: vorher === null ? null : alt ? packText(alt.useWhen, alt.text) : vorher, nachher: packText(pack.useWhen, pack.text),
    personal: personal || alt?.personal === true, ...(opts.restores ? { restores: opts.restores } : {}) }, am);
  return { pack: eigenerPackAus(pack.id, roh, pfad)!, ersetzt, zurueckDaheim, aenderung };
}

/** DIE MARKE UMSCHALTEN (Stück 5, Punkt 4: die Vorschau beim Teilen): nur die Zeile `personal:` im Kopf ändert sich, Text, Herkunft und Verlauf bleiben.
 *  `personal: false` gibt den Pack frei (er reist), `personal: true` hält ihn daheim. Den privaten Pack des Owners fasst das nie an. Null, wenn es den Pack nicht gibt. */
export function setzePackMarke(stateDir: string, id: string, personal: boolean): EigenerPack | null | "privat" {
  if (!PACK_ID.test(id)) return null;
  if (id === PRIVATER_OWNER_PACK_ID) return "privat";
  const pfad = join(eigenePacksDir(stateDir), `${id}.md`);
  let roh: string;
  try { roh = readFileSync(pfad, "utf8"); } catch { return null; }
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(roh);
  if (!m) return null;
  const zeilen = m[1]!.split("\n").filter((z) => !/^(personal|freigegeben): /.test(z));
  // frei gibt sie genau diesen Text frei (D1c): der Hash steht daneben; daheim hält sie ihn ohne
  const alt = eigenerPackAus(id, roh, pfad);
  const hash = !personal && alt ? [`freigegeben: ${JSON.stringify(packFreigabeHash(alt.useWhen, alt.text))}`] : [];
  const neu = `---\n${[...zeilen, `personal: ${personal ? "true" : "false"}`, ...hash].join("\n")}\n---\n${m[2]}`;
  const tmp = `${pfad}.${process.pid}.tmp`;
  writeFileSync(tmp, neu, { mode: 0o600 });
  renameSync(tmp, pfad);
  return eigenerPackAus(id, neu, pfad);
}
