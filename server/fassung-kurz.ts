// DAS SETUP AUF EINEN BLICK (Strang V, Bau 1): die vier Zeilen, die Info unter dem Namen einer Session zeigt — Agent, Role, Reads,
// Reports to —, als ein Feld `kurz` neben der Fassung derselben Antwort (GET /api/slots/:id/fassung?anlass=laufend). Gebaut aus
// denselben Bausteinen wie die Fassung: Harness, Modell, Effort, Modus und Packs liest es aus ihren Teilen, was nur der laufende
// Sitz weiß (seine Rolle, wem er berichtet, der Effort, der im Transkript läuft) bringt der Aufrufer mit (server.ts#fassungKurzLauf).
// Es steht NEBEN dem Hash wie `claudeCode`: es nennt nur, was die Teile schon tragen, in der Form, die der Client ohne Zerlegen zeigt.
//
// Ein Feld, das Fleet nicht kennt, ist null — die Ansicht sagt dann „not set“ und rät nie. Das Modul ist rein: kein Dateizugriff.
import type { Fassung, FassungAbschnitt, PackBeleg } from "./fassung";

export interface KurzRolle { readonly id: string; readonly name: string; readonly satz: string | null }
export interface KurzPack { readonly id: string; readonly titel: string | null; readonly beleg: PackBeleg | null }
export interface KurzEmpfaenger { readonly slot: number | null; readonly name: string }
export interface FassungKurz {
  readonly harness: string | null;
  /** das Modell, das der Start gewählt hat; null = keins gewählt (der Harness oder die eigenen Einstellungen entscheiden) */
  readonly modell: string | null;
  /** der Effort, den der Start gesetzt hat; null = keiner gesetzt */
  readonly effort: string | null;
  /** der Effort, den das Transkript des laufenden Gesprächs nennt; null = es nennt keinen (noch keine Antwort, ein Harness ohne ihn) */
  readonly effortLaeuft: string | null;
  /** der Berechtigungsmodus (auto, bypassPermissions …); null = Fleet setzt keinen */
  readonly modus: string | null;
  readonly rolle: KurzRolle | null;
  /** Server-Rechte über die Rolle hinaus zugesagt (server/tuer-rechte.ts#rechteAnsicht `granted`, ohne die Bot-Marke) */
  readonly rechteMehr: number;
  readonly packs: readonly KurzPack[];
  /** wem der Sitz berichtet: ein Slot mit seinem Namen, oder `slot: null` für die Person selbst; null = Fleet kennt keinen */
  readonly berichtetAn: KurzEmpfaenger | null;
  /** wie der Sitz endet, in einem kurzen Satz; null = die Fassung sagt es nicht */
  readonly ende: string | null;
}
/** was nur der laufende Sitz weiß; `art` sagt, welcher Satz sein Ende nennt */
export interface KurzLauf {
  readonly art: "lane" | "sitz" | "frei";
  readonly rolle: KurzRolle | null;
  readonly rechteMehr: number;
  readonly berichtetAn: KurzEmpfaenger | null;
  readonly effortLaeuft: string | null;
}

const abschnitte = (f: Pick<Fassung, "teile">, teil: string, id: string): FassungAbschnitt[] =>
  f.teile.find((t) => t.id === teil)?.abschnitte.filter((a) => a.id === id) ?? [];
// ein Wert der Teile ist ein Wort (claude, claude-opus-5-5[1m], high, auto); wo die Fassung einen Satz trägt („kein Effort gesetzt“,
// „kein Modell gewählt — …“, „eigenes Setup — Fleet setzt keinen Berechtigungsmodus …“), hat der Start keinen gewählt
const wort = (a: FassungAbschnitt | undefined): string | null => {
  const t = a?.text?.trim();
  return t && /^\S+$/.test(t) ? t : null;
};

// DIE PACKS, DIE DER START TRÄGT, aus „Liest › Wissen“ und der Rolle: je Pack seine Kennung, sein Titel (die Überschrift erster Ordnung
// seiner ersten Quelle), und ob er eine Probe hat. Die Formen sind die der Bausteine:
//  - Fleets Bibliothek (server/sitz-wissen.ts#seatFassungAbschnitte): jeder Pack trägt `beleg`, sein Text beginnt mit „--- id (“ (wörtlich
//    im Start) oder „[Zitat entfernt]“ (Skill, Ausleihe);
//  - die Orchestratorin (server.ts#fassungOrchestratorWissen): ihre Packs sind Dateien unter docs/packs/;
//  - der Stein einer Agenten-Rolle (server/setup-datei.ts#roleStein): `quelle` nennt „#roleStein (id)“;
//  - eine Lane (server.ts#renderContextAnchorBlock): die Zeilen „- id [hard]“ ihres Kontextplans;
//  - eine gebildete Rolle (server.ts#rolleSteinBlock): ihre Packs stehen unter „Rolle“ als „+ pack id (author: …)“.
const titelVon = (a: FassungAbschnitt): string | null => {
  const quelle = `${a.quelle ?? ""}\n${(a.text ?? "").split("\n", 1)[0]}`;
  const m = / · # ([^\n)]+)/.exec(quelle) ?? (a.text ? /^# (.+)$/m.exec(a.text) : null);
  return m ? m[1]!.trim() : null;
};
export function kurzPacks(f: Pick<Fassung, "teile">): KurzPack[] {
  const packs = new Map<string, KurzPack>();
  const dazu = (id: string, titel: string | null, beleg: PackBeleg | null) => { if (!packs.has(id)) packs.set(id, { id, titel, beleg }); };
  for (const a of abschnitte(f, "liest", "rolle")) for (const m of (a.text ?? "").matchAll(/^\+ pack ([\w.-]+) \(/gm)) dazu(m[1]!, null, null);
  for (const a of abschnitte(f, "liest", "wissen")) {
    if (a.text === null) continue;
    const bibliothek = a.beleg ? /^(?:--- |- )([\w.-]+)[ :(]/.exec(a.text) : null;
    // die Quelle endet auf docs/packs/<id>.md; ein Vergleich der Pfadstücke, kein Lesen des Ordners (ci/big-units.ts)
    const teile = (a.quelle ?? "").split("/");
    const orchestratorin = !a.beleg && teile.at(-3) === "docs" && teile.at(-2) === "packs"
      ? /^([\w.-]+)\.md$/.exec(teile.at(-1)!) : null;
    const stein = /#roleStein \(([\w.-]+)\)$/.exec(a.quelle ?? "");
    if (bibliothek) dazu(bibliothek[1]!, titelVon(a), a.beleg ?? null);
    else if (orchestratorin) dazu(orchestratorin[1]!, titelVon(a), null);
    else if (stein) dazu(stein[1]!, titelVon(a), null);
    else if (/^ContextPlan v2 anchors/m.test(a.text)) for (const m of a.text.matchAll(/^- ([\w.-]+) \[(?:hard|guidance)\]/gm)) dazu(m[1]!, null, null);
  }
  return [...packs.values()];
}

// WIE DER SITZ ENDET: eine Lane mit ihrem Land; ein Sitz, den ein anderer öffnete, wenn der seine Arbeit annimmt — aber nur, wo sein
// Start diese Regel trägt (der Moment opened-by-seat in der ersten Nachricht, server/pack-moment.ts#oeffnungsNotiz, oder der Pack
// working-for-a-seat unter „Liest“: beide nennen POST /api/self/retire); sonst sagt es die Übergabe-Schwelle seiner Fassung
// (server/fassung-umfeld.ts#schwelleAbschnitt), und ohne sie weiß Fleet es nicht
const RETIRE = /POST \/api\/self\/retire\b/;
export function kurzEnde(f: Pick<Fassung, "teile">, art: KurzLauf["art"], oeffnerin: boolean): string | null {
  if (art === "lane") return "ends once its branch lands";
  const traegtRegel = [...abschnitte(f, "aufgabe", "aufgabe"), ...abschnitte(f, "liest", "wissen")].some((a) => RETIRE.test(a.text ?? ""));
  if (art === "sitz" && oeffnerin && traegtRegel) return "retires once its opener accepts the work";
  const schwelle = abschnitte(f, "arbeitet", "schwelle")[0]?.text ?? null;
  if (schwelle === null) return null;
  if (schwelle.startsWith("Handover threshold off")) return "runs until you close it";
  const at = /^Handover at (\d+) %/.exec(schwelle);
  return at ? `hands over at ${at[1]} %` : null;
}

export function baueKurz(f: Pick<Fassung, "teile">, lauf: KurzLauf): FassungKurz {
  return {
    harness: wort(abschnitte(f, "wer", "harness")[0]),
    modell: wort(abschnitte(f, "wer", "modell")[0]),
    effort: wort(abschnitte(f, "wer", "effort")[0]),
    effortLaeuft: lauf.effortLaeuft,
    modus: wort(abschnitte(f, "darf", "modus")[0]),
    rolle: lauf.rolle,
    rechteMehr: lauf.rechteMehr,
    packs: kurzPacks(f),
    berichtetAn: lauf.berichtetAn,
    ende: kurzEnde(f, lauf.art, lauf.berichtetAn?.slot != null),
  };
}

// DER SATZ EINER ROLLE (Strang V, Fixrunde 1): er spricht zum Besitzer, in der dritten Person, nie zum Agenten. Fleets eigene Rollen und
// die Regalrollen, die Fleet mitbringt (server/selbst-sitze.ts#REGAL_ROLLEN_IDS), haben ihren festen Satz hier; eine selbst geformte
// Rolle hat keine Zusammenfassung in der dritten Person (server/setup-datei.ts#SetupRole) und zeigt nur ihren Namen. Kein Satz wird aus
// dem Starttext geschnitten: der spricht zum Agenten, und das Regal kann sich nach dem Start ändern.
export const ROLLE_SATZ: Readonly<Record<string, { readonly name: string; readonly satz: string }>> = {
  orchestrator: { name: "Orchestrator", satz: "leads the work in this repo and reports to you" },
  "program-main": { name: "Program MAIN", satz: "leads one program: briefs its lanes, judges and lands them" },
  lane: { name: "Lane", satz: "carries out one card and reports to its MAIN" },
  builder: { name: "Builder", satz: "builds one goal to done on its own branch and reports the result of its check" },
  checker: { name: "Checker", satz: "checks work someone built with its own probes and names each defect with its evidence" },
  researcher: { name: "Researcher", satz: "finds out what is true and reports each finding with its source" },
  lead: { name: "Lead", satz: "leads a strand of work: opens the seats it needs and judges what comes back" },
};
/** die Rolle im Kasten: `stelle` die Position (orchestrator, program-main, lane oder generic), `regal` die Rolle vom Regal mit dem Namen,
 *  den der Sitz hält; null = keine stehende Rolle */
export function kurzRolle(stelle: string, regal: { readonly id: string; readonly name: string } | null): KurzRolle | null {
  const fest = stelle !== "generic" ? ROLLE_SATZ[stelle] : undefined;
  if (fest) return { id: stelle, ...fest };
  if (!regal) return null;
  return { id: regal.id, name: regal.name, satz: ROLLE_SATZ[regal.id]?.satz ?? null };
}
