# Harness-Adapter & Betriebs-Konfiguration — Nachschlage-Referenz

**Herkunft:** Nachschlage-Teil von `CLAUDE.md` §Deploy, umgezogen 2026-08-18 (Kontextlast-Kette,
Inventar: `docs/rulebook-inventar-2026-08-18.md`). Die Betriebs-Regeln und Gefahrensätze stehen
weiter in `CLAUDE.md`; hier liegt die Tiefe. **Bei Widerspruch gilt der Code, nie dieses Dokument.**

## Sitzungseigene Lane-Regeln

Vor dem Lane-Spawn schreibt Fleet `AGENTS.override.md` aus `renderSessionAgents`
und `CLAUDE.local.md` mit der ungequoteten Importzeile `@AGENTS.override.md`.
Beide Wurzelpfade werden vorher idempotent in `git rev-parse --git-path info/exclude`
ausgeschlossen. Linked Worktrees teilen den Ausschluss, jede Lane hat ihre eigenen
Dateibytes; Clone-Lanes haben ein eigenes Git-Verzeichnis. Getrackte Zieldateien
und Symlinks werden verweigert.

Claude importiert die Datei nativ aus `CLAUDE.local.md` und laedt weiterhin den
privaten Lane-Render der Repo-`CLAUDE.md`. Codex, Pi und pi-zai waehlen nativ
`AGENTS.override.md` vor `AGENTS.md`. Nur Codex bekommt bei mehr als 32 KiB
`-c project_doc_max_bytes=<UTF-8-Bytes der Renderdatei>`; Pi braucht keinen Zusatz.
Der pi-zai-Lesezaun laesst die lokale Regeldatei im Lane-Verzeichnis lesen.
Loadergrundlage: `docs/messungen/2026-10-03-sitzungseigene-agents-md.md` und
`docs/messungen/2026-10-03-claude-import-agents-md.md`.

Der erste Brief enthaelt den Auftrag samt Aufgabenquellen und den Dateiverweis.
Rollenkarte, Pack-Anker, Abschluss und Memory-Zeiger stehen in der Datei.
Das Lane-Receipt nennt Dateihash und Bytes sowie je Renderer-Teil Pfad, Anker,
SHA-256, Bytes und Ladeort; fehlende Quellen bleiben explizit unbekannt.
MAIN und Orchestratorin im gemeinsamen Haupt-Checkout behalten ihren Ladeweg.

## PATH (launchd-Spawn-Umgebung)

- launchd-Kontext hat weder ~/.local/bin (claude) noch ~/.bun/bin (bun) noch brew im PATH — watchdog.sh muss
  alle drei exportieren, denn Server-PATH wird in jede Pane gebacken. Symptom sonst: "zsh: command not found:
  claude/bun" in neuen Slots.

## Lokaler Modell-Abgleich

`bun model-scan.ts` und `bun model-scan.ts --json` geben denselben JSON-Vorschlag aus.
Der Scanner liest nur Dateien; er startet keine Harness-CLI, fragt kein Netzwerk ab,
installiert nichts und schreibt weder ins `MODEL_REGISTER` noch in Konfigurationsdateien.
Die Harness-Menge kommt aus `model-register.ts#MODEL_REGISTER`, einschliesslich
`superseded`-Eintraegen. `bun e2e/model-scan.ts` prueft den Abgleich ausschliesslich
mit temporaeren Fixture-Quellen.

| Harness | Lokale Quelle | Bedeutung |
| --- | --- | --- |
| `codex` | `$CODEX_HOME/models_cache.json`, Default `~/.codex/models_cache.json` | `models[].slug` ist der von Codex gespeicherte Modellkatalog; optional `fetched_at` datiert den Cache. |
| `pi-zai` | `$FLEET_PI_ZAI_AGENT_DIR/models-store.json`, Default `~/.config/claude-fleet/pi-zai-agent/models-store.json` | Nur `zai.models[].id` aus dem dynamischen Provider-Katalog; `zai.checkedAt` datiert die letzte Cache-Pruefung. Ein fehlender Provider, leere Modelle oder fehlender Zeitstempel bleiben `unknown`. |
| `pi-zai-unfenced` | `$FLEET_PI_ZAI_UNFENCED_AGENT_DIR/models-store.json`, Default `<pi-zai-Home>-unfenced/models-store.json` | Wie `pi-zai`, aber aus dem eigenen Home des ungezäunten Sitzes (`server.ts#PI_ZAI_UNFENCED_AGENT_DIR`). |
| `pi`, `pi-unfenced`, `pi-deepseek`, `agy` | keine | `unknown`: kein Katalog auf der Platte (`pi-deepseek` läuft nur gezäunt, sein Home wird nicht geschrieben; `agy models` fragt das Netz). |
| `claude` | `$CLAUDE_CONFIG_DIR/cache/model-catalog/*-cc.json`, Default `~/.claude/cache/model-catalog/` | Gemessenes Schema: `version: 2, fetchedAt: number, staleAt: number, catalog: {surface: "cc", config: {id: "cc", models: [{id, ...}]}, ...}`. Nur Modell-IDs und Cachezeiten werden ausgegeben. Fehlende, unlesbare, leere, abgelaufene oder widerspruechliche cc-Kataloge bleiben `unknown` mit Grund; publizierte Dokumente und andere Oberflaechen werden nicht als lokale Verfuegbarkeit gewertet. Die bisherigen Access-/Capability-Caches sind kein vollstaendiger Katalog. |

Je Harness nennt `sources` die Quelle ohne aufgeloeste Host-/Override-Pfade.
`status: "known"` liefert sortierte, deduplizierte `available`, `newlyAvailable`
und `registeredButUnavailable`; die beiden Differenzen vergleichen exakte IDs mit
allen Register-Eintraegen des Harness. `basis: "local-cache"` begrenzt die Aussage
auf diesen lokalen Katalogstand: kein erfolgreicher Modellaufruf, keine aktuelle
Konto-Berechtigung, keine Zusicherung eines frischen Remote-Katalogs. Pi's Cache
ist ein dynamischer Katalog, kein Abbild der von Fleet erzeugten `models.json`;
letztere waere ein Zirkelschluss zur Registerpolitik. Built-in-/Custom-Modelle
ausserhalb des Cache-Katalogs werden hier nicht als verfuegbar behauptet.

Fehlende, nicht lesbare, kaputte oder unbekannte Quellen liefern `status: "unknown"`
mit `reason`; alle drei Modelllisten sind dann `null`, niemals eine behauptete leere
Verfuegbarkeitsmenge. Ausgegeben werden nur Modell-IDs, Cache-Zeit und feste
Quellen-/Fehlerbeschreibungen, keine Account-/Org-Felder, Credentials oder Rohinhalte.
Eine leere, syntaktisch gueltige Codex-Modellliste ist dagegen ein bekannter leerer
Cache, wie bei `model-register.ts#codexAvailability`.

Flaechen dieses Vorschlags: CLI/JSON und Dokumentation `apply`, Fixture-Probe `apply`;
Server/Wire, Client und Reverse-State `not-applicable`, da kein laufender Fleet-Zustand
geaendert wird. CLI-Updates und regelmaessige Ausfuehrung sind in diesem Scanner
`unsupported`; ein spaeterer Service braucht dafuer eine eigene Entscheidung.

Der bestehende `tickAutos` ruft den Abgleich bei eingeschalteten Autos hoechstens einmal
je 24 Stunden auf. `fleet.json.modelScan` bewahrt den Scanzeitpunkt und den zuletzt
gemeldeten Differenzstand je Harness auch ueber Server-Neustarts. Nur Aenderungen an
`newlyAvailable`/`registeredButUnavailable` erzeugen zusammen eine einzeilige Nachricht
ueber `sendText` an die Rollenadresse `{kind: "orchestrator"}`. Ein erster bekannter
Stand ohne Differenz bleibt still; eine Rueckkehr zu leeren Differenzen nach einer
Meldung wird gemeldet. `unknown` ueberschreibt keinen bekannten Meldestand und
behauptet keinen Modell-Wegfall. Fehlt die Rolle oder scheitert die Zustellung,
bleibt der Stand ungemeldet bis zum naechsten Tageslauf. Der Vorschlag aendert das
Register nie automatisch.

## Land-Pfad-Flags

- `FLEET_VERIFY_TIMEOUT_MS` (Arbeitsbudget) und `FLEET_VERIFY_WAIT_MS` (Wartebudget) sind im
  srv-Spawn von `watchdog.sh` per `.env` überschreibbar. Die innere Shell lädt zuerst `.env` und
  expandiert dann `${FLEET_VERIFY_TIMEOUT_MS:-480000}` und `${FLEET_VERIFY_WAIT_MS:-2700000}`;
  ohne Wert gelten unverändert 480000 bzw. 2700000 ms. Die Dollarzeichen sind im doppelt
  gequoteten Spawn-String escaped, damit die äußere Watchdog-Shell die Defaults nicht vorweg einsetzt.
- Land-path flags (in `watchdog.sh`'s srv-spawn env — die Deploy-Identität dagegen in `.env`, s. o.; grep die
  const in server.ts für den Kontrakt): `FLEET_MERGE_REPAIR_ROUNDS` (default 2, the resolver↔verify repair
  loop) is ON. `FLEET_CLEAN_REVIEW` (der ② clean-path-Reviewer) steht seit 2026-07-28 auf **`off`** —
  First-principles-Entscheid „nur eine Harness": die K2-Shadow-Serie ist beendet (45 Rows, 37 valide, alle
  „pass", 0 Widerspruch, 8 invalid — der Richter lieferte nie Information; Register: `lane-outcomes.jsonl`,
  Konzept: `docs/attic/judge-calibration.md`). Der Code (drei Werte `off|shadow|1`) bleibt; Wieder-Einschalten
  wäre ein env-Flip, braucht aber erst eine bestandene Feuerprobe. **`FLEET_HARNESS_AUTOMATION=1` steht seit
  2026-08-07 (Owner-Entscheid, `4955444`) in derselben Zeile** und beantwortet genau eine Frage: darf ein
  UNBEAUFSICHTIGTER Pfad einen Slot mit fremdem Harness anfassen (Autos, Dispatch, Steward-Send, done-looking
  → `/api/self/watch`, auto-③)? Zwei Bedingungen, nicht eine: der Flag ist die Zustimmung des Operators,
  `automatable: true` am Adapter ist der Anspruch des einzelnen Harness — ein morgen dazukommender Adapter
  erbt die Erlaubnis also NICHT (die Container-Zeile `c3531b41` ist genau dieser Fall). **Was der Flag NICHT
  öffnet, und das ist der Grund, warum er entscheidbar war: kein Tick landet.** Beide
  `mergeJob(`-Aufrufstellen sind Routen (seit 2026-08-24 zwei: die Owner-Merge-Route und
  `server.ts#selfLandTaskForMain`; `e2e/pins.ts` liest zusätzlich die Tick-Bodies), also tippt jeder
  geöffnete Pfad einen PROMPT in eine Pane und keiner schreibt auf main. Der Default-Adapter fragt den Flag nie (sonst wäre eine Variable ein
  versehentlicher fleet-weiter Kill-Switch). Am Tag des Einschaltens war die Wirkung **null** — kein Slot fuhr
  einen fremden Harness (an `fleet.json` geprüft); er bewaffnet eine Fähigkeit, statt Verhalten zu ändern. Die
  Suiten setzen ihn explizit auf `0` (`e2e-isolated.sh`), damit `§6c` nicht an der Shell des Operators hängt.
- **`FLEET_LANDS` (seit 2026-09-05, Dual-Host S2) — darf DIESE Fleet die Integrationsbranch überhaupt
  schreiben?** Default OFFEN (nicht gesetzt = landen wie bisher), `0/off/false/no` sperrt,
  `1/on/true/yes` öffnet ausdrücklich, ein unerkannter Wert loggt eine Zeile und bleibt OFFEN — ein
  Tippfehler darf den kanonischen Host nicht stranden. Gesperrt antworten BEIDE Türen auf den
  Land-Pfad (Owner-Merge-Route und `server.ts#selfLandTaskForMain`) mit
  `409 this instance does not land — it follows a canonical main`, und zwar vor jedem Schreibakt: kein
  Job, kein `mergeLast`, keine `lane-outcomes`-Zeile, keine Land-Note. Der Wert steht als `lands` auf
  `GET /api/sessions` (einmal, neben `instance`) und auf `GET /api/self/gate`; das Board blendet die
  ⏏-Knöpfe aus. Gedacht für den FOLGER-Host, der `main` per `fleet-sync.sh` fast-forwarded — der
  kanonische Host setzt die Variable nie. Nicht in `watchdog.sh`: die Sperre ist eine
  Host-Entscheidung des Folgers und gehört in dessen `.env`.

## Instanz-Identität und Umschalter (Dual-Host)

- **`FLEET_INSTANCE` (seit 2026-09-04) — wie heißt DIESE Fleet?** Ein Wort des Operators, nie aus
  der Maschine abgeleitet (kein Hostname, keine Adresse, kein cwd — das Repo ist öffentlich, und ein
  Hostname in einer Antwort ist ein Hostname im Screenshot). Charset und Normalisierer:
  `src/protocol.ts#INSTANCE_NAME_RE` / `#instanceNameFrom`. Fehlend oder ungültig faltet auf `null`,
  ausdrücklich NICHT auf ein Default-Wort: zwei unbenannte Instanzen mit demselben erfundenen Namen
  sind genau die Verwechslung, gegen die das Feld existiert. Sichtbar als `instance` einmal pro
  `GET /api/sessions` und auf jeder Report-Zeile (`FleetReport.provenance.instance`).
- **`FLEET_INSTANCES` (seit 2026-09-05, Dual-Host S3) — welche ANDEREN Fleets darf das Board
  verlinken?** JSON-Array aus `{name,url}`; `name` gegen dasselbe `INSTANCE_NAME_RE`, `url` gegen
  `src/protocol.ts#INSTANCE_URL_RE` — Schema (`http`/`https`), Host, optionaler Port, ein optionaler
  Schrägstrich am Ende wird abgeschnitten, **sonst nichts**: kein `@` (Userinfo), kein Pfad, keine
  Query, kein Fragment, kein IPv6-Literal. Das ist kein Schmuck, sondern die Garantie selbst — der
  String landet im `location.assign` des Boards, und der Charset ist der Grund, warum ein Umschalten
  keine Credential tragen KANN. Ungültige Einträge werden **einzeln verworfen und geloggt**
  (`[fleet] FLEET_INSTANCES: dropped — entry #<i> …`); ein kaputter Eintrag kostet die guten nicht,
  und ein unparsbarer Gesamtwert lässt das Board laufen (eine Zeile, kein Umschalter). Die Liste ist
  in BYTES gedeckelt (`src/protocol.ts#INSTANCE_LINKS_MAX_BYTES`), weil die reale Schranke die
  14-KiB-Messung von `/api/sessions` ist (`e2e/tasks.ts`). Projiziert als `instances`, **weggelassen
  wenn leer** — anders als `lands`, wo Abwesenheit „ja" heißen musste; hier sagen ein alter Server
  und ein neuer unkonfigurierter dasselbe.
- **Was der Umschalter NICHT ist: Föderation.** Kein Proxy, kein geteiltes Token, kein
  Outbound-Request — `server.ts` hat weiterhin genau ein `fetch(`, den `Bun.serve`-Handler. Ein Klick
  ist der BROWSER, der auf eine andere Origin geht; jede Instanz behält Login und Cookie, weil ein
  Cookie per Origin gilt. Dieselbe `FLEET_INSTANCES`-Zeile darf auf BEIDEN Hosts stehen: das Board
  entscheidet über den Origin-Vergleich, welcher Eintrag „you are here" ist. Der Kopfzeilen-Chip
  zeigt den eigenen `instance.name`; ohne Namen UND ohne Liste ist die Kopfzeile unverändert.

## Optionaler Gepflogenheiten-Systemprompt

`FLEET_HABITS_PROMPT` ist standardmaessig aus. `1/true/on/yes` schalten ein,
`0/false/off/no` aus (Gross-/Kleinschreibung und Rand-Leerraum werden normalisiert).
Unerkannte Werte erzeugen eine Logzeile und bleiben aus; der Wert selbst wird nicht geloggt.
`server.ts#agentCmd` haengt nur beim Claude-Harness `--append-system-prompt-file` an,
mit dem absoluten, single-quoted Pfad zu `fleet-gepflogenheiten.md` neben dem Server.
Die Datei ist auf 2000 UTF-8 Bytes begrenzt und jede Zeile nennt ihre Quelle.
Sie ergaenzt den Systemprompt; Brief, ContextPlan-Anker, Notizen und Quellpaket-Receipt
werden davon nicht veraendert. Eine Freigabe des Inhalts schaltet den Default nicht um.

Das Quellpaket (`context-snippets.ts#buildSnippetPackage`) nennt jeden aufgeloesten
Treffer als `datei#symbol@<sha12> Z. a-b`, mit dem Commit der Lane und der kompletten
Symbolspanne. Nur ein exakt so benanntes Symbol in `card.surface.symbols` darf Code
tragen, und nur bei einer vollstaendigen Spanne von hoechstens 60 Zeilen. Kein Kontext
und kein angeschnittener Code; reicht das Bytebudget nicht, bleibt der Zeiger ohne Code.
Auch Zeiger und optionale Codebloecke zaehlen voll in den Kontext-Receipt.

Messung 2026-09-29, Claude Code 2.1.285, eine Scratch-tmux-Pane, Haiku 4.5,
`--effort low`, ohne Tools/MCP und mit eigener Scratch-Konfiguration: Kontrollantwort
"Groesse und diff pruefen; Archivkarte f2282eba." (im Terminal mit Umlauten).
Start mit `--session-id` und Wiederaufnahme derselben Session mit `--resume` akzeptieren
jeweils `--model`, `--effort` und den Dateianhang. Im selben Resume mit
`--system-prompt-snapshot off` meldet `/context` woertlich
„[Zitat entfernt]“ ohne Datei und
"System prompt: 6.7k tokens (3.3%)" mit Datei: rund 400 zusaetzliche Tokens.
Das ist die gerundete CLI-Schaetzung, keine exakte Tokenabrechnung.

Gegenstuecke: Pi 1.0.2 bietet laut `pi --help` `--append-system-prompt <text or file contents>` und
liest dort einen existierenden Pfad als Datei. Jede pi-Zeile haengt so Fleet's Start-Block an (Zweck und
gewaehlte Packs, `server.ts#piStartDatei`); bei `pi-zai` und `pi-deepseek` liegt die Datei im eigenen
Agent-Verzeichnis, weil genau dieses der Zaun oeffnet. Codex hat keinen gleichnamigen CLI-Schalter;
`developer_instructions` ergaenzt die Session per Konfiguration, waehrend
`model_instructions_file` die eingebauten Instruktionen ersetzt ([Konfigurationsreferenz](https://learn.chatgpt.com/docs/config-file/config-reference)).
Fuer Codex ist hier kein Prompt-Anhang implementiert.

## Tool-Scoping

- **Agenten-Tool-Scoping: `--allowedTools` ist ADDITIV zur Allow-Liste in `~/.claude/settings.json`.** Ein
  blankes `Read`/`Grep`/`Glob` dort bedeutet JEDE Datei der Maschine, und geklammerte Muster (`Read(**)`)
  allein sind darum **nachweislich wirkungslos** — der Canary außerhalb des Worktrees wurde weiter gelesen.
  Erst `--setting-sources ""` lässt die Anker binden (empirisch, 2026-07-25, `MERGE_TOOLS` in server.ts). Für
  Agenten, die gar keine Tools brauchen, ist `--tools ""` das richtige Mittel: ein Fähigkeits-Schnitt, den
  settings.json nicht aufweiten kann (`TEXT_ONLY_TOOLS`). Und beim Probieren: **eine Modell-Weigerung („das
  mache ich nicht") beweist NICHTS** — nur eine mechanische Harness-Verweigerung zählt, wörtlich zitiert.

## Post-Land-Audit (Stufe 2)

- **Stufe 2, der Post-Land-Audit, ist seit 2026-07-25 LIVE** (`FLEET_POSTLAND_AUDIT_CMD` in `watchdog.sh`):
  nach jedem Land, das main bewegt, läuft die volle `./e2e-isolated.sh` gegen den Integrations-Tip — **neben**
  dem Land-Pfad. Das Env-Kommando ist fleet's Suite; sein Repo-Guard exitet ausserhalb claude-fleet mit 42, und
  bis 2026-09-02 war Stufe 2 damit in jedem fremden Repo für immer `unknown` (Fremdprojekt: drei Lands). Seither
  wählt ein Repo sein eigenes Kommando über den Repo-Worker `audit` (§Repo-Worker unten) — z. B. ein Wrapper um
  `sh scripts/verify.sh`. Ein Grün eines fremden Verify prüft man wie jedes: `ms` + `checks{ran}` — ein Skript,
  das keine `PASS `-Zeilen druckt, liefert ehrlich `ran:0` bei exit 0 (docs/verify-tiering.md §13). Sie gated nichts und macht nichts rückgängig; Ergebnis grün/rot/unknown auf
  `post-land-audits.jsonl` (`GET /api/post-land-audits`).
  **Seit 2026-09-04 (Owner) ist Stufe 2 PROPORTIONAL**: ein Eintrag, dessen JEDER Cover ein Land mit
  dem Docs-only-Stempel des Land-Gates ist, läuft mit derselben kurzen Kette wie sein Gate
  (install+pins) statt mit der vollen Suite — entschieden am koaleszierten Eintrag
  (`server.ts#entryRunsShortChain`, gefahren in `server.ts#runPostLandAudit`), also kippt EIN
  Code-Land im Burst den ganzen Tip zurück auf die volle Suite. Die Zeile trägt dann
  `proportional:true` + `steps:["install","pins"]` und `cmdSource:"proportional"`; fehlt der Stempel,
  war es die volle Kette — Abwesenheit ist nie Harmlosigkeit. Ein proportionaler Eintrag wird dem
  Helfer-Portal weder angeboten noch für es zurückgehalten (`server.ts#helperJobsView`,
  `server.ts#helperClaim`), weil der Daemon die volle Suite fährt und damit etwas anderes messen
  würde als die Frage. **Seit 2026-09-13 wartet ein Eintrag auf einen VOLLEN Helfer**
  (`server.ts#helperSaturation`): ist jedes claim-fähige Gerät voll und kennt der Server dessen
  Claims, läuft die Gnadenfrist bis zum frühesten Claim-`expiresAt` plus zwei Sweep-Intervalle,
  gedeckelt bei `FLEET_VERIFY_WAIT_MS`; dieselbe Lesung liefert einer Lane `waitPolicy.unclaimedMs`
  am Suite-Offer. Jeder lokale Lauf nennt seinen Grund in `server.log` (`post-land audit LOCAL: …`).
  **Seit 2026-09-28 ist die Warteschlange je Repo UND Integrationszweig getrennt**: ein Audit misst einen
  BAUM, und ein Baum ist der Tip EINES Zweigs. Der Queue-Eintrag eines Repos trägt seinen Kopf-Zweig
  (`main` + `covers`) und in `behind` je einen weiteren Zweig mit eigener Coverliste
  (`server.ts#enqueueAuditCover`, `#settleAuditEntry`, `#auditQueueGroups`) — ein overhaul-Land und ein
  main-Land in derselben Wartezeit ergeben zwei Läufe auf zwei Tips, mehrere Lands desselben Zweigs bleiben
  EIN Lauf. Nach jedem Lauf rückt der nächste Zweig nach, auch wenn der Kopf inzwischen neue Covers hat
  (Rotation, sonst verhungerte ein Zweig hinter einem schnell landenden). Davor überschrieb jedes Land
  `q.main`: ein main-Land nach einem overhaul-Land zog beide auf den main-Tip, und die grüne Zeile nannte
  einen Land, den der geprüfte Baum nie enthielt (zwei Fälle, `post-land-audits.jsonl`, 2026-09-28; die
  Alt-Zeilen bleiben unverändert stehen). **Jeder `covers`-Eintrag wird vor dem Lauf gegen den gemessenen Tip
  geprüft** (`git merge-base --is-ancestor <mainAfter> <mainSha>`, `server.ts#splitAuditCovers`): nur ein
  eindeutiges Ja steht in der Zeile; ein Nein geht in die Queue des Zweigs zurück, der den Land enthält;
  enthält ihn kein bekannter Tip (oder lässt sich die Probe nicht fahren), schreibt der Lauf eine explizite
  `unknown`-Zeile für ihn — nie still verworfen, nie als abgedeckt. Eine alte
  `post-land-audit-queue.json` (ein Eintrag je Repo, ein `main`) wird beim Laden je Cover dem Zweig
  zugeordnet, der es enthält; ein Cover, das kein bekannter Tip enthält, wird mit Logzeile
  (`post-land audit queue: dropped …`) benannt verworfen (`e2e`: `fleet-e2e-postland-audit.ts` Sektion R).
  **`FLEET_AUDIT_SHARDS=n` (2..8) schaltet die Teilung eines Helfer-Audits ein** (`server.ts#AuditShardRun`).
  Die Zahl der Shards n folgt seit 2026-10-09 den FREIEN Suite-Plätzen (`server.ts#auditShardCount`): je
  frischem Gerät mit `audit-shard` `maxParallelSuites` minus dem größeren aus seinem `running` und den
  Claims, die der Server für es hält, ohne ein Gerät im Update-Drain, summiert; davon einer für eine
  Lane-Vorschau zurück, also n = frei − 1, höchstens 8; unter drei freien Plätzen gilt `FLEET_AUDIT_SHARDS`
  selbst. n wird bei jeder Job-Liste neu gelesen und beim ersten Claim eines Laufs eingefroren.
  Ein offerierbarer Eintrag erscheint als n Audit-Jobs mit `shard:"k/n"`, jeder läuft auf dem Daemon mit
  `FLEET_E2E_SHARD=k/n` (`helper-daemon/daemon.ts#shardEnv`) und belegt dort einen Suite-Slot. Der ERSTE
  Shard-Claim baut das eine Bundle und friert Covers und Sha ein; alle n Shards messen damit denselben Baum.
  Die Zeile entsteht erst, wenn jeder Shard terminal ist (`server.ts#writeShardedAuditRow`, dieselben Senken
  wie ein ungeteilter Helfer-Audit): **grün nur, wenn alle n grün berichten**; ein Rot macht die Zeile rot
  (vereinigte `fails`); ein verfallener, nie geclaimter oder unmessbarer Shard macht sie `unknown`, nie grün.
  `ms` läuft vom ersten Claim bis zum letzten Ergebnis, `checks.ran` ist die Summe, `shards[]` nennt je Shard
  `k, jobId, result, ms, ran, failed, exitCode`. Angeboten und geclaimt wird ein Shard nur von einem Gerät,
  dessen letzter Heartbeat `features:["audit-shard"]` trägt (die Liste kommt aus dem Daemon-CODE und wird
  bei jedem Beat ersetzt, ein zurückgerollter Daemon verliert sie also sofort). Ohne ein solches Gerät hält
  die Gnadenfrist nichts fest, und der lokale Lauf bleibt ungeteilt. Fehlt der Wert, ist er 1 oder
  unlesbar (dann eine Logzeile), ist alles wie vorher. Bekannte Grenze: nur der Shard, der die Zeile
  schreibt, erhält `artifactAt`, also hängt höchstens EIN `suite.log` an der Zeile. Rollout-Reihenfolge:
  Deploy, Daemon-Update, erst dann `.env`; zurück geht es über `.env`.
  Anlass, am Ledger nachgelesen: 76f3376 und 10ba7af (2026-09-04), je EINE
  Docs-Datei, bekamen je ein volles `./e2e-isolated.sh` — 1562 s bzw. 1530 s, beide ROT, 9 bzw. 1
  von 3633 Checks gefallen, beide als Flake adjudiziert. Beide liefen zufaellig auf dem Helfer, es
  kostete also 52 Minuten der ANDEREN Maschine plus Claim-Fenster; lokal waere es dieselbe Zeit am
  Suite-Mutex dieser Maschine gewesen. **Seit `0b98fdb` ist ein rotes Ergebnis beurteilbar**:
  `POST /api/post-land-audits/adjudicate {at, verdict, note}` (Owner,
  `verdict ∈ real|flake|stale-test|unknowable`, Urteile auf `audit-adjudications.jsonl`, neuestes gewinnt).
  Das Rot bleibt dabei rot — die Adjudikation sagt nur, dass jemand geurteilt hat, und genau das unterscheidet
  „hingesehen, war Rauschen" von „niemand hat hingesehen". Der Rundgang führt seither nur noch
  **un-adjudizierte** Rote als Section-1-Kandidat. Einen Knopf im Board gibt es dafür noch nicht.

## Zustands-Schnappschuss (`state-snapshots.jsonl`)

- **Seit 2026-09-22 schreibt der Server je `FLEET_STATE_SNAPSHOT_MS` (Default 60 000, `0` = aus,
  sonst Untergrenze `TICK_FLOOR_MS`) eine Zeile Betriebszustand** nach `state-snapshots.jsonl`,
  ausschliesslich ueber `server/persist.ts#appendEvent` (Rotation wie `audit.jsonl`: `.1`, dann
  `.archive`, 0600). Die anderen Ledger tragen Ereignisse; dieses traegt den ZUSTAND zwischen ihnen,
  aus dem ein Tick waehlen wuerde — rueckwirkend ist er nicht rekonstruierbar
  (`docs/messungen/2026-09-22-jev-treiber-schatten-label.md` §e). Zeile: `server.ts#buildStateSnapshot`
  — `ts`, `q{pending,queued,sent,done}`, `lanes[{s,alive,idleS,ahead,dirty,merge}]` (der
  `laneSignalView`, den `laneWatchSignal` bekommt), `rep.open` (Reports ohne `decision`), `att.open`
  und `clar.open` (open|send-uncertain), `ev{held,undelivered}` (`held` = die Karte, die
  `server.ts#noteComposerHold` schreibt), `programs.active`. Nur Zaehler, Enums und Slot-Ids, nie
  Text; ein fehlender Fakt ist `null`, nie ein fehlender Schluessel.
- **Nur geschrieben, nie gelesen:** kein Tick, kein Gate, keine Route reagiert darauf, und
  `GET /api/sessions` traegt nichts davon. Lesen heisst `tail`/`jq` am Ledger. Die Bootzeile sagt
  `[fleet] state snapshot armed: …` oder `… off (FLEET_STATE_SNAPSHOT_MS=0) — no tick registered`.
  Beweis: `e2e/state-snapshot.ts` (eigene Scratch-Instanz), Pin in `e2e/pins.ts`.

## auto-③

- auto-③ (der Reviewer läuft von selbst auf einer `done-looking` Lane) ist **AN per Default** — anders als
  `FLEET_CLEAN_REVIEW`, und bewusst: er entfernt eine Wartezeit, gated nichts und ist an keinen
  Land-/Merge-/Dispatch-Pfad verdrahtet. Knöpfe: `FLEET_AUTO_REVIEW_MS` (Tick, default 15000; **`0` schaltet
  den Tick komplett ab**) und `FLEET_AUTO_REVIEW_IDLE_MS` (Idle-Schwelle, default 60000). Konsequenz, die man
  wissen muss: **ab dem ersten srv-Restart nach dem Land spawnen unaufgefordert echte claude-Sessions**
  (`SUMMARY_MODEL`, max 2 gleichzeitig, genau einmal pro Git-State, nie auf `⚙ steward` oder einem
  Nicht-Lane-Slot). Ein Harness ohne `FLEET_REVIEW_CMD`-Stand-in MUSS `FLEET_AUTO_REVIEW_MS=0` setzen, sonst
  startet die Suite einen echten Agenten — `e2e-claude-gate.sh` und `e2e-clean-review.sh` tun das deshalb.
- **Zwei Türen, zwei Schalter (2026-09-14).** Der fleet-weite Schalter `FLEET_AUTO_REVIEW_MS` und das
  Zeilenfeld `Task.review` sind ZWEI Türen zu demselben Reviewer, und keine öffnet die andere.
  `review: "advisory"` an einer Task-Zeile (gesetzt beim Filen `POST /api/tasks`, über beide Brief-Türen
  oder den ③-Haken am Board, `POST /api/tasks/:id/review`; `"none"` löscht das Feld) lässt ③ auf der Lane
  DIESER Zeile laufen, sobald sie done-looking ist — **auch bei `FLEET_AUTO_REVIEW_MS=0`**. Dann läuft
  `server.ts#tickAutoReview` im Opt-in-Modus auf eigener Periode `FLEET_REVIEW_OPTIN_TICK_MS` (default
  15000; `0` schließt diese Tür ebenfalls) und überspringt jede Lane, deren Zeile nicht fragt, VOR jedem
  Git-Read — der Kill-Switch bleibt für alle anderen zu. Ist der fleet-weite Tick an, bedient er die
  Opt-in-Zeilen mit. Das Verdikt steht wie immer auf der Outcome-Zeile (`review`) und wird zusätzlich als
  FleetEvent `lane-review` gefilet (`server.ts#fileLaneReview`): an die live gebundene Program-MAIN der
  Zeile (Pane), sonst — kein Program, keine live MAIN oder kein Zustellbudget — in die Owner-Inbox 📥. Das
  Event trägt `diffSha` (`git patch-id --stable` des gelesenen Diffs), `head`, `model`,
  `describedThisDiff` (`null` = nicht feststellbar) und die Findings. Ein Diff bekommt genau EIN Verdikt:
  ein Amend/Rebase ohne Diff-Änderung spawnt keinen zweiten Reviewer. **Es gated nichts** — kein Land,
  kein Dispatch, kein Report-Urteil liest es; ein Land ohne oder gegen das Verdikt bleibt möglich. Ein
  `required`-Modus (MAIN-Selbstlandung verweigert ohne Verdikt) ist bewusst NICHT gebaut: erst `advisory`
  messen.

## Pausierte Harness — Codex seit 2026-10-08

Das Codex-Abo ist am 2026-10-08 ausgelaufen (Owner); seither antwortet jedes Codex-Modell mit 400
„[Zitat entfernt]“. Codex ist darum **pausiert, nicht
entfernt**: `model-register.ts#HARNESS_AVAILABILITY` traegt den Eintrag `codex` mit `since` und
`reason`, und alles Weitere folgt aus diesem einen Eintrag.

- **Rollen-Defaults:** `model-register.ts#MODEL_DEFAULTS` ist `roleDefaultsFor(<Eintrag>)`. Solange
  Codex pausiert ist, stehen `worker`, `denk` und alle neun `*Exec`-Rollen auf
  `claude/claude-opus-5-5[1m]/high` (Owner 2026-10-09: „[Zitat entfernt]“); `main` und
  `orchestrator` sind unberuehrt. Die bisherigen Codex-Wahlen (`worker` gpt-6.1-sol/high, `denk`
  gpt-6-astra/medium, `*Exec` gpt-6.1-sol/medium) stehen unveraendert als
  `model-register.ts#CODEX_ROLE_DEFAULTS` daneben.
- **Katalog:** `GET /api/harnesses` traegt je Harness `availability` —
  `{status:"available"}` oder `{status:"unavailable", since, reason}`. Alle anderen Felder einer
  pausierten Harness bleiben, wie sie sind.
- **Tueren:** jede Tuer, die eine Zeile oder Session auf einer pausierten Harness starten wuerde,
  antwortet **409 mit dem Grund**, bevor ein Platz reserviert oder etwas gespawnt wird
  (`server.ts#harnessPausedError`): Dispatch (`/api/tasks/:id/dispatch`, Welle, `dispatchTask`
  selbst), der Worker-Wechsel einer Zeile (`/api/tasks/:id/spawn`, `/api/self/tasks/:id/spawn`),
  Release, Varianten, Slot-`open`, `open-worktree`, `/api/lanes`, `lane-harness` und
  `bootstrap-main`. Der Tick laesst eine solche Zeile mit `waiting: harness codex is unavailable …`
  stehen. Keine Zeile wird umgeschrieben: eine gespeicherte codex-Wahl bleibt, wird aber laut
  verweigert — die ROLLE aendert die MAIN per brief/spawn. Das Einreichen einer Zeile mit
  codex-Wahl bleibt offen (Einreichen ist kein Start).
- **Worker-Routen:** ohne Routen-Key folgt jeder Worker seiner Register-Rolle (`summaryExec` …),
  also dem Claude-Pfad, solange Codex pausiert ist (siehe unten).

**Codex zurueckholen — zwei Stufen, je nachdem wie viel zurueckkommen soll:**

1. `FLEET_HARNESS_RESUME=codex` in `.env` (Komma-Liste) + Neustart: die Tueren starten Codex wieder
   auf ausdrueckliche Wahl, `GET /api/harnesses` meldet `available`. Die Rollen-Defaults bleiben
   auf Opus. Ein einzelner Worker geht mit `FLEET_WORKER_ROUTE_<KEY>=codex-exec` zurueck auf
   `codex exec` und loest dabei gegen `CODEX_ROLE_DEFAULTS` auf. Die e2e-Suite laeuft so
   (`e2e-isolated.sh`), damit jeder Adapter-Check den Rueckweg weiter beweist; der Check
   „paused harness" in `e2e/tasks.ts` startet einmal ohne den Key und beweist die 409.
2. Den Eintrag `codex` aus `HARNESS_AVAILABILITY` loeschen: dann oeffnen sich die Tueren UND
   `MODEL_DEFAULTS` nimmt `CODEX_ROLE_DEFAULTS` zurueck; die Worker-Routen gehen ohne Key wieder
   ueber `codex exec`. Kein weiterer Edit noetig — die Pins in `e2e/pins.ts` pruefen
   `roleDefaultsFor({status:"available"})` gegen die alte Tabelle.

## Modell-Tiers

- `MODEL_DEFAULTS.worker` (`model-register.ts`) ist `claude/claude-opus-5-5[1m]/high`, solange Codex
  pausiert ist (§Pausierte Harness); sonst `codex/gpt-6.1-sol/high`. Sol 6.1 ist
  `current`; gpt-6-sol und gpt-5.6-sol bleiben im Register als `superseded` mit direktem Nachfolger
  `gpt-6.1-sol`. Die Aliase `sol`, `sol 6.1` und `gpt-6.1 sol` nennen gpt-6.1-sol, `astra`
  gpt-6-astra — als Modellnamen, nicht als Rollenverweis.
  Das angezeigte Kontextfenster von Sol 6.1 ist 258 400 Tokens, gemessen als `model_context_window`
  im Rollout einer gpt-6.1-sol-Session vom 2026-09-29.
- `DEFAULT_MODEL` (`server.ts`, Override `FLEET_MODEL`) bleibt die Auswahl für Sessions/Lanes.
  Fleet-eigene Worker beziehen Modell **und Effort** aus `model-register.ts#MODEL_DEFAULTS`;
  `server.ts#WORKER_MODELS` löst die validierte Auswahl einmal beim Boot auf. Neun Rollen: summary,
  commitMsg, enhance, digest, review, merge, repair, cleanReview und card.
- Die Route eines Workers ist die Harness des Modells, das er aufloest
  (`server.ts#fleetWorkerModel`, `server.ts#codexWorkerRoute`). Fehlende und ungueltige Werte an
  `FLEET_WORKER_ROUTE_SUMMARY`, `_COMMITMSG`, `_ENHANCE`, `_DIGEST`, `_REVIEW`, `_CLEANREVIEW`,
  `_CARD`, `_MERGE` oder `_REPAIR` folgen der `*Exec`-Register-Rolle: solange Codex pausiert ist
  `claude/claude-opus-5-5[1m]/high` auf dem Claude-Session-Pfad, sonst `codex/gpt-6.1-sol/medium`
  ueber `codex exec`. Der exakte Wert `claude` waehlt den Claude-Session-Pfad mit der schlichten
  Rolle (Sonnet 5.5 bzw. Haiku 4.5, unveraendertes Toolprofil); der exakte Wert `codex-exec` waehlt
  `codex exec` gegen `CODEX_ROLE_DEFAULTS`, auch waehrend der Pause — dann warnt die Boot-Zeile
  laut `harness codex unavailable since …`. `FLEET_*_CMD` und Repo-Worker-Kommandos behalten
  Vorrang vor der Route.
- Claude-Fallbackdefaults bleiben unverändert: summary, commitMsg, enhance, digest, review,
  cleanReview, merge und repair verwenden Sonnet 5.5;
  card Haiku 4.5. Alle Claude-Defaults tragen `effort: null` und lassen den CLI-Effort-Flag weg.
  Der effektive CLI-Default ist unbekannt. Modell und Effort können unabhängig überschrieben werden.
- Worker-Overrides heißen `FLEET_<KEY>_MODEL` und `FLEET_<KEY>_EFFORT`, mit den Keys SUMMARY,
  COMMITMSG, ENHANCE, DIGEST, REVIEW, MERGE, REPAIR, CLEAN_REVIEW und CARD.
  Fuer die `*Exec`-Register-Rolle heißen sie `FLEET_<KEY>_CODEX_MODEL|EFFORT` — der Name nennt die
  Rolle, nicht die Harness, und gilt auch, solange sie auf Claude steht; die bisherigen Claude-Keys
  ändern diese Routen weiterhin nicht. Ohne rollenbezogenen Override gelten für Claude die
  bisherigen `FLEET_SUMMARY_MODEL|EFFORT`. Card hat eigene Keys.
- Beim Boot werden Overrides gegen `MODEL_REGISTER` und die Effort-Stufen der Harness geprüft.
  Unbekannte oder harnessfremde Modelle und ungültige Efforts werden laut zurückgewiesen;
  der jeweilige Register-Fallback greift. Registrierte `superseded`-Overrides bleiben lesbar,
  lösen aber eine Warnung aus. Jede Boot-Zeile nennt Rolle, Modell, Effort, `source=register|env`
  und `effortSource=register|env`; `effort=cli-default(unknown)` bezeichnet `null`.
  Codex-Verfügbarkeit kommt aus `models_cache.json` über `codexAvailability`: `unavailable` wird
  laut genannt, ein fehlender Sensor bleibt `unknown`. Eine Warnung wechselt weder Modell noch Route.
- Spawn, Beobachtung und `worker-runs.jsonl` nennen dasselbe tatsächlich gewählte Modell;
  das Ledger nennt auch Effort und Transport. Ein gültiger Override trägt deshalb kein festes
  Sol-Etikett. Bei explizitem Effort erhält Claude `--effort`, Codex `-c model_reasoning_effort=...`;
  die Subprozess-Stellvertreter erhalten ebenfalls die gewählten Werte. `null` lässt den Flag weg.
- Lesende Worker bleiben `--ephemeral -s read-only --json -o <last-message>`; stdout liefert
  Beobachtungen, die Datei die Antwort. Bei Exit ungleich 0 steht zuerst die `message` des
  stdout-Events `type:"error"`, ersatzweise die eines `item.completed` mit `item.type:"error"`,
  danach stderr und stdout. Fehlende strukturierte Fehler fallen auf stderr/stdout zurück.
- Nur `merge` und `repair` erhalten `-s workspace-write` und `approval_policy="never"`. `cwd` ist
  die Lane; `git rev-parse --absolute-git-dir` bestimmt deren private Git-Metadaten,
  `--git-common-dir` die gemeinsame Basis. Zusätzliche `sandbox_workspace_write.writable_roots`
  sind beim verknüpften Worktree nur dessen privates Git-Verzeichnis und `objects`, `refs`, `logs`
  unter der gemeinsamen Basis. Der gemeinsame `.git`-Wurzelpfad mit den Metadaten anderer
  Worktrees wird nicht freigegeben. Beim eigenständigen Klon ist das private Git-Verzeichnis
  zugleich die gemeinsame Basis. Die Liste überschreibt zusätzliche konfigurierte Roots;
  `/tmp` und `$TMPDIR` sind ausgeschlossen, Sandbox-Netzwerkzugriff ist aus.
  `FLEET_WORKER_ROUTE_MERGE=claude` bzw. `FLEET_WORKER_ROUTE_REPAIR=claude` stellt den bisherigen
  Claude-Weg mit unverändertem `MERGE_TOOLS` und validierter rollenbezogener Auswahl wieder her.
  Wire/Server und Tests: apply (Route, Spawn, Registerauswahl und Resolver-Beobachtung);
  Client/reverse-state: not-applicable (bestehende optionale `model`/`backend`-Felder,
  keine neue Session-Identität). Docs: apply.
- Ein lebender Slot wechselt sein Modell/Effort im DATENSATZ über `POST /api/slots/:id/model` (Owner,
  kein Respawn; `docs/self-api.md` §model) — Heal, `↻ restart` und Nachfolge spawnen danach damit. Die
  Nachfolge (`POST /api/self/succeed`) nimmt dasselbe Paar optional als Override. Beides wird nach der
  Harness des Slots validiert: `supports.model`/`supports.effort` + `effortLevels` des Adapters (codex
  übersetzt Effort in `--thinking`, siehe §Harness-Adapter), nie nach dem Server-Env.

`server.ts#runWorker` schreibt pro Aufruf genau eine Zeile in den gitignorierten
`worker-runs.jsonl`-Ledger über `server/persist.ts#appendEvent`, auch bei Fehlern.
Die Zeile trägt `at` (Startzeit), `worker`, `role`,
`route` (`cmd`, `claude` oder `codex-exec`), die konfigurierte Auswahl `model` und
`effort` (`null` heißt weiterhin CLI-Default unbekannt), `ms` und `ok`.
Bei Fehlern kommt `error` hinzu: höchstens 300 Zeichen der ersten Diagnosezeile,
ohne bekannte Promptanteile, Pfade oder JSON-Ausgaben. Prompt, Antwort und
Arbeitsverzeichnis sind keine Ledger-Felder. Der ursprüngliche Fehler wird unverändert
weitergeworfen; der Ledger ändert weder Route noch Modell noch Effort. Wie bei
`cards.jsonl` ist der Append best effort mit Rotation nach `.1` und `.archive`;
ein Schreibfehler wird durch den bestehenden Persistenz-Logger gemeldet.

## Provider-Sperren beim Gruenden — ein Wort im Brief, und die Session kommt nie hoch

- **Das englische Wort fuer „gegnerisch", zusammen mit Merge-/Deploy-Code im selben Brief, loest bei
  `gpt-6-astra` die Provider-Sperre aus.** Gemessen: **zwei** MAIN-Gruendungen sind daran gestorben.
  Die Sperre sitzt beim PROVIDER, nicht bei Fleet — der Adapter ist korrekt, der Spawn ist korrekt,
  die Pane steht, und die Antwort bleibt aus oder kommt als Verweigerung. Kein Fleet-Sensor meldet
  das als Fehler: fuer den Server ist es eine Session, die nichts sagt.
- **Das Wort steht hier bewusst nicht ausgeschrieben.** Diese Datei wird in Briefe und Kontextplaene
  hineingelesen; ein Beispielsatz mit dem Wort waere genau die Nutzlast, vor der die Zeile warnt.
- **Die Umgehung ist die deutsche Formulierung, nicht ein anderer Auftrag.** „Pruefe den Fix, als
  wolltest du ihn kaputtmachen" / „suche das Gegenbeispiel" beschreiben dieselbe Arbeit und sind
  gemessen unauffaellig. Der Auftrag muss nicht entschaerft werden, nur die Vokabel.
- **Woran man es erkennt, statt es fuer einen Spawn-Fehler zu halten:** Pane lebt, Modell-Footer
  gesetzt, `agent` = `alive`, aber kein Turn zum Gruendungsbrief — waehrend derselbe Brief ohne die
  Vokabel durchgeht. Gegenprobe vor jeder anderen Hypothese, weil sie eine Minute kostet.

## Repo-Worker

- **Der Worker eines Repos wird AM REPO gespeichert, nicht im Env — seit `b64cd54` (2026-08-08), zuerst nur
  `commitMsg`, seit 2026-09-02 auch `audit`.** `FLEET_COMMIT_CMD` ist damit nur noch der DEFAULT; ein persistierter Eintrag pro Repo gewinnt
  darüber (`POST /api/repo-worker {repo, worker, cmd}`, **owner-only**; lesen: `GET /api/repo-workers` →
  `{keys, workers}`, wobei `keys` sagt, was überhaupt konfigurierbar IST — „[Zitat entfernt]“ wird so von „[Zitat entfernt]“
   unterscheidbar). Zwei Konsequenzen:
  - **(1) Zustand nie behaupten, sondern die Route fragen** — der Wert liegt in `fleet.json`, nicht im Env,
    also sieht der `config sensor` von `./state.sh` ihn nicht.
  - **(2)** Der gespeicherte Wert ist ein absoluter PFAD auf ein Executable, nie eine Kommandozeile
    (`WORKER_CMD_RE`; `runWorker` spawnt in Array-Form ohne Shell) — Argumente, Metazeichen, `..` und relative
    Pfade werden mit 400 abgewiesen, und eine abgewiesene Schreibung lässt den vorhandenen Wert UNVERÄNDERT.
    Der Schnitt ist bewusst ein Worker: `merge`/`repair` (ihre Ausgabe WIRD Code) und `review`/`cleanReview`
    (Urteile, auf die ein Land gated) sind ausdrücklich NICHT konfigurierbar, und der Pin in `e2e/pins.ts`
    hält `REPO_WORKER_KEYS` und die `workerCmdFor`-Aufrufstellen als dieselbe MENGE. Damit ist
    `worker-deepseek.py` einschaltbar — für DIESES Repo, ohne die Diffs von
    fremden Repos an einen Dritten zu schicken; das Einschalten selbst bleibt ein
    Owner-Akt.
  - **`audit` (2026-09-02) ist kein Modell-Worker, sondern das Stufe-2-Kommando DIESES Repos** — dieselbe
    Tür, dieselbe Validierung (absoluter Pfad auf ein Executable, keine Argumente; wer Argumente braucht,
    schreibt ein Wrapper-Skript). Aufgelöst wird an JEDER Entscheidungsstelle von Stufe 2 durch
    `server.ts#auditCmdFor`: Repo-Worker vor `FLEET_POSTLAND_AUDIT_CMD` vor nichts. Konsequenzen: (a) ein
    Land in einem Repo mit Repo-Worker wird auch dann enqueued und auditiert, wenn das Env-Kommando fehlt;
    (b) die Ledger-Zeile trägt `cmdSource: "repo-worker" | "env"` (historische und Remote-Zeilen ohne Feld);
    (c) das Skript läuft im temp-Snapshot des Integrations-Tips (`git archive`; **kein `.git` — ausser
    bei einem docs-only Land, dessen proportionale Kette seit 2026-09-05 einen eigenen Index ohne
    Commit bekommt, `server.ts#snapshotIntegrationTree`**), mit dem
    FLEET_*-freien Kind-Env wie das Env-Kommando, seriell hinter dem Drain — ein fremdes Verify hat den
    Suite-Mutex von `e2e-stage.sh` NICHT, die Serialisierung leistet allein der Server; (d) exit 42 aus einem
    Repo-Worker bleibt `unknown` (unconfigured ≠ skipped ≠ grün); (e) **das Helfer-Portal bietet einen
    Audit-Job eines Repos mit Repo-Worker NIE an** — der Daemon kennt nur `cfg.suiteCmd`, ein Claim auf die
    Job-ID antwortet 409; der Job bleibt lokal. **Seit 2026-09-13 ebenso nie ein Repo, dessen Baum den
    Guard des Env-Kommandos nicht erfüllt** (`server.ts#auditCmdPreconditions`, Arm `foreign-tree` von
    `server.ts#helperClaimBar`): trägt das Kommando ein `[ -f <datei> ] ||`, braucht der Repo-Toplevel diese
    Datei(en) plus `package.json` (der Daemon installiert immer zuerst), sonst kein Listeneintrag, Claim 409,
    kein Bundle — und der Drain fährt den Eintrag sofort lokal, wo der Guard ihn als `unknown exit 42`
    bucht. Anlass: Fremdprojekt wurde am 2026-09-02 zweimal gebündelt und auf den Workhorse geklont, um mit
    `exit 127` nichts zu messen. Ein Kommando OHNE Guard erklärt keine Vorbedingung und wird wie bisher
    angeboten. (f) Boot: ein pendender Queue-Eintrag eines Repos ohne
    Kommando wird GEPARKT (geladen, damit der nächste Save eines anderen Repos ihn nicht verwirft; nicht
    gedraint, nicht als `waiting` gezeigt, nicht angeboten) und beim ersten Boot mit Kommando gedraint.
    Beweis: `e2e/repo-worker-audit.ts` via `./e2e-postland-audit.sh` — kein Gate fährt sie.

## Harness-Adapter

Die Adapter-Liste ist `HARNESSES` in `server.ts` (aktuell claude, pi, pi-zai, pi-zai-unfenced,
pi-unfenced, container, codex; `pi-zai-unfenced` und `pi-unfenced` sind serverseitig
`automatable:false`, `allowsLanes:false`, `singleton:true` — genau EINE Main-Session, warnen im
Picker vor unbeschränkten Rechten).

**Schalter je Rechner.** `FLEET_HARNESSES_OFF` (Komma-Liste, Default leer) schaltet eine Harness auf
DIESEM Rechner ab und gewinnt immer; `FLEET_HARNESSES_ON` ist die ausdrueckliche Gegenrichtung und
heute nur der Opt-in fuer `pi-zai-unfenced` (Owner 2026-10-26), das ab Werk aus ist und auf dem Mac
aus bleibt.

### `commands` — die sendbaren Slash-Kommandos im ⌘-Overlay (seit 2026-09-19)

Jeder Adapter trägt `commands` (Pflichtfeld — ein neuer Adapter antwortet darauf zur Compile-Zeit):
die **baren** Slash-Kommandos, die seine TUI kennt und die über `POST /send` **blind sicher** zu
schicken sind — bar heißt ohne Argument und ohne Picker/Dialog/Settings-Interface hinter dem
Kommando. Je Eintrag `name` und `purpose` (eine Zeile, der belegte Zweck); `confirm: true` markiert,
was die Session beendet oder ihren Kontext verwirft — das Overlay im Board fragt vorher nach, bevor
es tippt.

**Die Belegregel ist der Punkt des Felds:** ein Eintrag steht nur mit Beleg am Adapter — für claude
der Command-Reference des Herstellers (`code.claude.com/docs/en/commands.md`, Stand 2026-09-19), für
die Pi-Adapter die `usage.md` des installierten `@earendil-works/pi-coding-agent` (0.85.0), also
derselben Binary, die die Adapter spawnen. Was nicht belegt ist, kommt nicht hinein; **leer ist die
ehrliche Antwort** und heißt „nichts belegt", nie „bewiesen, dass es nichts gibt". Stand der
Belege: claude `/clear`·`/compact` (je confirm) · `/context` · `/usage`; pi, pi-zai und das darüber
gesprenkelte pi-unfenced `/new`·`/compact` (je confirm) · `/session`; codex (Docs tracken den Release, nicht die gepinnte 0.153.x) und
container (kein Agent) führen leer.

Das Feld reist im **Harness-Katalog** (`GET /api/harnesses`) — derselben einmal geholten
Projektion, aus der das ⌘-Overlay schon `models` und `effortLevels` liest; kein neuer Endpunkt, und
die 2-s-`/api/sessions`-Poll trägt es bewusst nicht. Der Client hartkodiert nichts: er zeigt, was
der Katalog des Slot-Harnesses hergibt, und bei leerer Liste keinen Knopf (`e2e/pins.ts` hält die
Regel „keine Harness-Kommando-Liste im Client" fest).

**Konversationsansicht (💬) ≠ `supports.transcript` (seit 2026-09-19).** `supports.transcript` heißt
weiter „Claude-Code-Transcript unter `projDir()`" und trägt Worker-Antwort, ✨-Evidenz, Prompt-Harvester
und die Resume-Probe der Heilung; es bleibt für pi/pi-zai/codex `false`. Die Ansicht liest stattdessen
den adaptereigenen Leser `Harness.conversation` (`server/conversation-read.ts`): codex die Rollout-JSONL
(`response_item` message user/assistant, Tool-Aufrufe `function_call`/`custom_tool_call` + `*_output`;
injizierte AGENTS.md-/`<…>`-Nutzerzeilen und `developer` fallen weg), pi/pi-zai die Session-JSONL als
Baum (Pfad vom neuesten Eintrag zur Wurzel; ein Astwechsel ändert `source`, der Client lädt neu). Die
Datei wird wie beim Kontextfüllstand per IDENTITÄT gefunden (`server.ts#codexContextFile`,
`#piContextFile`, `#piZaiContextFile`), nie newest-by-mtime; ohne gebundene Session-ID bleibt die
Ansicht leer. `/api/harnesses` veröffentlicht `supports.chat = transcript || conversation` — daran hängt
der 💬-Knopf. pi-unfenced und container haben keinen Leser. Die Payload trägt für diese Leser
`cache: {at, provider}` (codex: neueste `token_usage_record`, pi: `message.timestamp` der neuesten
Assistant-Zeile); der Client misst gegen gemessene Schwellen (`src/client.ts#cacheTtlFor`: z.ai 15 min,
codex 1 h, Claude unverändert 5 min; unbekannter Provider → kein Zähler). Der Zähler steht nur, solange die Session
ruht (Pane malt seit ≥ 4 s nicht, `src/client.ts#CACHE_BUSY_MS`). Jede Payload trägt zudem `model`
(Claude: `message.model` der neuesten Assistant-Zeile, codex: `turn_context`, pi: Assistant-`model`);
der Composer zeigt es nach der Modell-Rangfolge (§ unten): die Datei gewinnt gegen den
Slot-Datensatz, nicht nur, wo der Datensatz nichts nennt.

### `pi-ox` (entfernt)

Der Adapter `pi-ox` (Pi mit dem anonymen OpenCode-Modell `x-preview-f-free`) ist am 17.10.2026
entfernt (Löschliste K4a, Owner-Frage 4). Die Session-Homes unter `~/.config/claude-fleet/pi-ox-agent`
bleiben auf der Platte; sie zu löschen ist ein Owner-Akt.

- **Harness-Adapter (2026-08-07, `a64b681`):** `FLEET_CMD` muss nicht claude sein. Drei Env-Knöpfe, alle
  optional, alle wirkungslos solange `FLEET_CMD` mit `claude` beginnt:
  - `FLEET_HARNESS_COMMS` — Komma-Liste von `comm`-Präfixen, die beweisen, dass der Agent läuft (z. B.
    `pi,claude` für eine Bridge, die Claude Code unter sich spawnt). **LEER = „unprobed"**: der
    Lebendigkeits-Gate wird gewaivt wie bisher (das ist der Grund, warum alle `FLEET_CMD=true`-Suiten
    weiterlaufen — `true` hinterlässt per Design keinen Prozess). Gesetzt = der Gate wird echt, und ein toter
    fremder Agent blockt Autos/Dispatch/Steward-Send. **Korrektur 2026-08-07 (`4955444`): diese Variable ist
    seither nur noch die Antwort des DEFAULT-Adapters, nicht die des Fleets.** Die Probe löst pro Slot auf
    (`commsFor(s)` — Adapter-comms, sonst dieser Wert), und ein Slot mit benanntem Harness deklariert seine
    comms selbst und **verliert damit auch den „unprobed"-Waiver**. Das war ein echter Defekt und keine
    Politur: auf einem claude-Fleet ist der Wert fest `["claude"]`, also meldete eine gesunde Pi-Pane
    `no-agent` — das Board sagte etwas Unwahres —, und der naheliegende Ausweg „`FLEET_HARNESS_COMMS=pi`
    setzen" konnte hier **strukturell nie** feuern, weil die Variable nur auf dem `!IS_CLAUDE`-Zweig gelesen
    wird.
  - `FLEET_HARNESS_MODEL_FLAG` — wie die Harness ihr Modell genannt bekommt (z. B. `--model`). Fehlt = es wird
    gar kein Modell-Flag angehängt. Nie raten: ein falsches Flag lässt die Harness mit Usage-Error sterben,
    und die Pane fällt auf `exec $SHELL` durch.
  - **VIER Probe-Mengen, nicht drei** (seit `4955444`) — wer eine anfasst, muss wissen welche:
    **`commsFor(s)`** ist die, die canDeliver und der git-Tick fragen (Adapter-comms des Slots, sonst der
    Default), `HARNESS_COMMS` ist nur noch dessen Fallback (mit „unprobed"-Waiver für undeklariert),
    `AUTHOR_COMMS` = `HARNESS_COMMS ∪ {claude}` (nur `wakeAuthor`, nimmt den Waiver NIE, weil dort Prosa in
    die Pane geht), und literal `["claude"]` auf **`CLAUDE_HARNESS.worker`** (`server.ts#CLAUDE_HARNESS`; der
    Summarizer spawnt claude beim Namen, egal was `FLEET_CMD` ist). **Korrektur 2026-08-08 (`2a86cec`): das
    war bis dahin eine freistehende Funktion `claudeAliveAt`, 1700 Zeilen von der Zeile entfernt, die sie
    beschrieb** — richtig, solange der Worker claude BAUT, falsch in dem Moment, in dem die Zeile aus einem
    Adapter kommt. Sie ist jetzt literal geblieben, aber neben ihrer Ursache. Weiterhin VIER Mengen, eine ist
    umgezogen. Und der Worker-Spawn geht bewusst NICHT durch `spawnCmd`: das wäre die falsche Konsistenz — es
    würde dem Merge-Resolver das `FLEET_CMD=true` der Suiten unterschieben. Die Union in `AUTHOR_COMMS` ist
    genau das Vor-Adapter-Verhalten und NICHT optional: ohne sie stirbt der ②-Autorenpfad unter jedem
    undeklarierten `FLEET_CMD` — gemessen, 13 rote Checks in `e2e-isolated.sh`.
  - **EIN ADAPTER JE HARNESS bleibt die Vorgabe — eine universelle Front-End-Bruecke (Pi) ist der Sonderfall,
    nicht der Ersatz** (Owner-Frage 2026-08-08 „[Zitat entfernt]“;
    geprueft und bestaetigt). Der entscheidende Grund ist die FAKTSCHICHT, nicht der Geschmack: `paneAgentAt`
    geht genau EINE Ebene tief (Pane-PID + direkte Kinder). Direkt gemessen an Codex:
    `zsh(pane) → node(1) → natives codex(2)`, also greift `comms:["codex","node"]` auf Ebene 1. Ueber eine
    Bruecke waere es `zsh → pi(1) → node(2) → codex(3)` — und `PI_HARNESS` deklariert `comms:["pi"]`, die
    Sonde saehe also nur die Bruecke. Stirbt der Agent dahinter, meldet das Board weiter `alive`: genau die
    Unwahrheit, die `4955444` fuer Pi beseitigt hat, kaeme durch die Hintertuer zurueck. (Die Ebene-3-Kette
    ist gerechnet, nicht gemessen — es gibt keine Codex-Bruecke.) Zweitens ist der Adapter der ORT, an dem
    Politik steht: `automatable`, `modelRe`, `pinsSession`, die Sandbox-Flags, die `note` am Picker — durch
    eine Bruecke kollabiert das auf deren Defaults, und Fleet verliert die Stelle, an der es „dieser Harness
    darf noch nicht unbeaufsichtigt" sagt. Drittens ist der Preis klein und bekannt: der Codex-Adapter war
    108 Zeilen `server.ts` + 14 Checks + 4 Pins, eine Lane, ein Land. **Wofuer eine Bruecke trotzdem taugt:**
    Provider zu erreichen, die man nicht einzeln integrieren will — und Pi kann etwas, das Codex nicht kann
    (`pinsSession: true`; Codex hat kein `--session-id` beim Fresh-Spawn — **aber seit `813149d`,
    2026-08-15, ueberlebt eine Codex-Conversation den Pane-Respawn trotzdem:** der Server bindet die
    Conversation-ID lazy aus dem Rollout (`tickCodexRecovery` — exaktes cwd, `thread_source:"user"`,
    Zeitfenster des aktuellen Pane-Lebens, genau EIN Kandidat, nie Rezenz) und heilt mit
    `codex resume '<exakte-id>'`, nur wenn der Rollout zur ID noch existiert. 0/≥2 Kandidaten oder
    fehlender Rollout = `pending`/`ambiguous`/`lost`, typisiert an der Slot-Row (`codexRecovery`),
    nie ein stiller Fresh-Start und nie `--last`. Live bewiesen 2026-08-15 an MAIN- und Lane-Fall
    (Codewort-Recall ueber den Pane-Tod). Grenze, gewollt: gebunden wird nur, was unter dem AKTUELLEN
    Pane-Leben entstand — **und seit `511c2c2` (2026-08-15, v1.1) schliesst die attended Flaeche
    genau diese Luecke:** der `cx`-Chip oeffnet ein One-Shot-Inventar
    (`GET /api/slots/:id/codex-candidates`, Owner-only, OHNE Pane-Zeitfenster, first-line-only,
    `sessionsRoot:false` = unknown ≠ 0 Kandidaten, fremd Gebundenes separat als `boundElsewhere`),
    und `POST /api/slots/:id/codex-bind {sessionId}` bindet eine ausdruecklich gewaehlte exakte ID
    nach voller Re-Validierung — idempotent (`existing:true`), 409 ohne Mutation bei
    Konflikt/verschwundener/fremder ID, NIE ein Spawn/Send/Kill aus der Route (lebende Pane bleibt
    byte-identisch; ein toter Slot resumed ueber den bestehenden ensureSlot-Heal). Live bewiesen
    2026-08-15: voller attended Kreis auf einem Wegwerf-Slot (Codewort-Recall nach Recycle+Bind+
    Pane-Tod) und die manuell resumte MAIN-Conversation nichtdestruktiv gebunden
    (`docs/codex-recovery.md` §Attended bind)).
  - **Ledger-Felder aus der Codex-Lane-Messung** (`docs/messungen/2026-09-14-codex-lane-verdrahtung.md`,
    Vorschlaege 1, 3, 5; harness-frei ausser dem dritten):
    `LaneOutcome.dirtyFiles` (`server.ts#buildLaneOutcome`) = Zeilen von `git status --porcelain` im
    Worktree VOR dem Teardown, auf jeder Live-Lane-Zeile; `null` = Status nicht lesbar, nie 0 als Ersatz.
    `disposition` bleibt commit-basiert — ein `killed-empty` mit `dirtyFiles > 0` hatte uncommittete
    Arbeit. Audit-Event `dispatch_requeued` (`server.ts#briefAndSend`, `requeue`) auf jedem Requeue des
    Dispatch-Tails, Felder `taskId` + `reason`, Detail mit allen zurueckgelegten Zeilen-Ids.
    Nennt die Absage zum `server.ts#DISPATCH_PARK_AFTER`-ten Mal in Folge DENSELBEN blockierenden
    Screen (`server.ts#dispatchScreenStreak`, seit 2026-09-24), geht die Zeile statt `queued` auf
    `pending` (Note: Screen, Repo, Versuchszahl) und `dispatch_parked` (Felder `taskId`, `screen`,
    `repo`, `attempts`) ersetzt `dispatch_requeued`; erst ein erneutes Queue (`releaseTask`) zaehlt neu.
    `LaneOutcome.modelResolved` nur auf Codex-Zeilen mit `model: null`: das Modell des NEUESTEN
    `turn_context`-Records im gebundenen Rollout (`codexRolloutFacts`), sonst `null` — nie der Default
    aus `~/.codex/config.toml`.
  - **Rollout-Sensoren einer Codex-Lane** (dieselbe Messnotiz, Vorschlag 2). Quelle ist das Rollout der
    gebundenen Session (`CODEX_HARNESS.context.file` = `server.ts#codexContextFile`), einmal gelesen am
    Terminal-Event von `server.ts#codexRolloutFacts`; kaputte JSONL-Zeilen werden uebersprungen.
    Auf einer Codex-Zeile gilt:
    `sessionMs` = letzter minus erster Top-Level-`timestamp` im Rollout (endet am letzten Record, nicht am
    Kill — anders als bei claude, wo es Terminal-Event minus Transkript-Start ist);
    `toolResultBytes` = utf8-Bytes jedes `function_call_output`/`custom_tool_call_output`-`output`
    (String direkt, sonst JSON-kodiert), `byTool` nach dem `name` des Calls mit gleicher `call_id`, ohne
    Call unter `"?"`; `effortObserved` = `effort` des NEUESTEN `turn_context` (`effort` bleibt der
    Spawn-Pin); `subagentCount` (`server.ts#codexSubagentCount`) = Rollouts, deren erster Record
    `source.subagent.thread_spawn.parent_thread_id` = Session-Id der Lane traegt — nur DIREKTE Kinder,
    gesucht in den Tagesverzeichnissen zwischen erstem Rollout-Record und Terminal-Event.
    Ohne lesbares Rollout (keine gebundene Session, keine Datei, ueber dem Transkript-Deckel) ist jedes
    der vier Felder `null`, nie 0. `subagentCount` ist zusaetzlich `null`, wenn ein Tagesverzeichnis nicht
    lesbar ist oder ein Rollout mit unparsebarem ersten Record die Session-Id in seinen ersten 64 KiB
    nennt — dann ist ein Kind nicht ausgeschlossen. `effortObserved` und `subagentCount` gibt es NUR auf
    Codex-Zeilen; claude-Zeilen bleiben unveraendert.
  - Modell-Charset ist **nicht** env-konfigurierbar, mit Absicht: eine operator-gelieferte Regex, die `'`
    durchlässt, würde die Single-Quote-Klammer in `slotCmd` öffnen. Fremde Slots validieren gegen
    `HARNESS_MODEL_RE` (`/`, `:`, `*`, `@` erlaubt), claude-Slots weiter gegen `MODEL_RE` — zwei Charsets, nie
    eine aufgeweitete.
  - **Box und Docker-Kontext gehören seit `69c94da` (2026-08-08) dem SLOT, nicht dem Fleet.** `container` +
    `containerContext` sind Spawn-Optionen wie `model` (`POST /api/slots/:id/open`, `…/open-worktree`,
    `/api/lanes`), am Slot persistiert, überleben einen Pane-Respawn, und `GET /api/sessions` trägt das
    aufgelöste Paar — aber nur auf Slots, deren Harness `supports.container` hat; claude/pi/codex weisen die
    Felder mit **400** ab statt sie zu droppen. Das Env ist nur noch der DEFAULT, und die Asymmetrie ist
    Absicht: ein Tippfehler in `watchdog.sh` würde beim Boot jeden Container-Slot töten, einer im Request ist
    ein Klick. Absenz → neutraler Default, **nie** der ambient aktive Docker-Kontext, beide Hälften fallen
    unabhängig zurück. Bewusst NICHT gebaut: eine Fehlermeldung für Image↔Kontext-Kopplung — Fleet fragt
    `docker` per Stufe-1-Entscheid nichts, kann das also nicht wissen; es meldet dockers eigener Fehler in der
    Pane. Tiefe: `docs/container.md`, Abschnitt „Per slot, not per fleet".
  - **Lanes starten seit 2026-09-14 OHNE Browser-MCP, außer die Aufgabe verlangt einen** (Schnitt C2 aus
    `docs/messungen/2026-09-14-ram-optimierung-astra.md` §F4: 203 MiB je Claude-Pane, 3 von 193
    Lane-Verzeichnissen riefen in 14 Tagen überhaupt ein Playwright-Tool). `browser: true` ist eine
    Spawn-Option wie `effort` — `POST /api/lanes`, `…/open-worktree`, `Task.spawn` (beide Create-Türen) und
    die Dispatch-/Wellen-Tür (Body-Feld gewinnt, sonst die Zeile); am Slot persistiert (`Slot.browser`), also
    trägt Heal, ↻ Restart, Server-Neustart und `succeedLane` das Profil weiter. Gelesen wird es NUR für einen
    Slot mit Worktree (`server.ts#ensureSlot`, `browserMcp: !s.worktree || occupant.browser`): MAINs,
    Controller und Plain-Sessions behalten ihre ambienten MCPs. Je Adapter disponiert (`Harness.browserProfile`,
    auch in `GET /api/harnesses`): **claude `apply`** — Text-Lane bekommt `--strict-mcp-config`
    (`server.ts#agentCmd`), das lädt NULL MCP-Server; es entfallen also bewusst auch figma-/github-Plugin
    und die claude.ai-Connectoren (am 2026-09-14 alle drei unauthentisiert bzw. 400). **codex `apply`** —
    `-c` mit der VOLLEN `mcp_servers.playwright`-Definition samt `enabled=false`
    (`server.ts#CODEX_TEXT_LANE_MCP`, frische und resume-Form); alle anderen Codex-MCPs bleiben. **pi-Familie
    `not-applicable`**, **container `unsupported`**: dort ist `browser: true` ein **400**. Fleet schreibt dafür
    weder `~/.claude/settings.json` noch `~/.codex/config.toml` (Pin in `e2e/pins.ts`). Gemessen am
    2026-09-14 auf eigenem tmux-Socket, Kinder nach Executable-/Skriptposition gezählt: claude ambient 2 →
    strict 0; codex frisch ambient 2 → Override 0; `codex resume <id>` mit Override 0.
  - **Codex-Ausführungsrechte: `permissions:{sandbox,approval}`.** Genau zwei Schlüssel;
    `sandbox` ist `read-only|workspace-write|danger-full-access`, `approval` ist `on-request|never`.
    Alle sechs Kombinationen sind unterstützt. Absenz bei einer neuen Codex-Gründung nimmt explizit
    `{sandbox:"workspace-write",approval:"never"}` (Mein Agent 1.12.: mehr nur, wenn die Öffnung es nennt); andere Harnesses behalten ihre Defaults und
    verweigern jede explizite Auswahl als `unsupported` vor Spawn. Dies sind Fleet-Sessiondaten,
    kein CLI-`--profile`, keine Rollen-, Pack- oder Accountberechtigung.
    Open/Recycling, Lane-Gründung/Attach, Task.spawn/Dispatch und Program-Gründung benutzen dieselbe
    Validierung. Slot-Persistenz und `GET /api/sessions` zeigen die normalisierte Auswahl.
    Fresh, exakter Resume, Heal, Wake und Restart geben immer `--sandbox` und `--ask-for-approval`
    weiter, ohne Bypass; Succession übernimmt das Profil. Restart/Succession verweigern eine andere
    explizite Auswahl; ein Owner-Recycle wählt ein neues Profil und verwirft das Vorgängerprofil.
    Ein alter Codex-Datensatz ohne Feld übernimmt den bisherigen Vollzugriffsdefault; ein vorhandenes
    ungültiges Feld bleibt `{state:"invalid"}`, wird so persistiert/angezeigt und darf nicht spawnen.
    `untrusted`, `on-failure`, granular, null, Arrays, Zusatzschlüssel und unbekannte Werte sind Refusals.
    Die CLI-Flags gelten für codex-cli 0.159.0; dessen Offline-Schema enthält weitere Werte und ist
    allein kein TUI-Supportbeweis. Referenz: [OpenAI Config Reference](https://developers.openai.com/codex/config-reference).
    Die TUI läuft mit `--no-daemon`. Workspace-write überschreibt ambientes `writable_roots` mit `[]`
    und `network_access` mit `false`, TMP-Ausnahmen mit den CLI-Defaults; `approvals_reviewer="user"`
    verhindert eine ambiente Auto-Review-Umschaltung. Trust kommt als shell-quotierter vollständiger
    `projects`-Inline-TOML-Override für das reale CWD, ausschließlich für diese Ausführung: kein
    grep/printf-Prelude und kein Schreiben globaler `config.toml`. Dotted Trust-Overrides überspringen
    den 0.159.0-Dialog nicht. Falls trotzdem Trust/Sign-in/Update blockiert, verweigert die Readiness-Naht
    die Zustellung; sie bestätigt oder umgeht keinen Dialog. Managed CLI-Refusals bleiben Refusals.
    `GET /api/harnesses` trägt `permissions:{status:"supported",sandbox:[…],approval:[…],default:{…}}`
    bzw. `{status:"unsupported"}`. Client-Fläche sind nur Wire-Typen, keine Setup-Formulare.
  - **Web-Recherche je Queue-Karte: `WEB: search`.** Optionale Kopfzeile neben `NACH:`;
    `search` ist der einzige gültige Wert. Die strukturierten Create-Türen nehmen entsprechend
    `card.web: "search"` als explizite Autor-Deklaration. Eine Rechercheabsicht in Prosa aktiviert
    nichts. Websuche verändert weder Sandbox noch Approval; sie ist kein Rechte-Upgrade.
    Parser und Validator bewahren das Feld; ein anderer Wert verweigert die Karte.
    **Codex `apply`**: Dispatch reicht die gültige Karte bis `CODEX_HARNESS.spawnCmd` weiter;
    frische UND exakt-ID-resumierte Kommandozeilen erhalten `--search`. Ohne Deklaration bleibt
    die Kommandozeile bytegleich. Bei einer Welle genügt eine deklarierende Karte. Die Auswahl
    wird als `Slot.webSearch` persistiert und im Spawn-Occupant mitverglichen; Heal, Restart
    und Resume erhalten sie auch dann, wenn die Queue-Zeile nicht mehr `sent` ist.
    Open und Teardown setzen das Profil zurück, sodass ein neuer Occupant es nicht erbt.
    `succeedLane` und der gemeinsame `restartLaneSession` tragen die Auswahl weiter;
    `switchLaneHarness` erhält sie bei Codex und setzt sie beim Wechsel auf einen anderen Harness auf false.
    `GET /api/sessions` zeigt das gewählte Profil als `webSearch: true`; ohne Auswahl fehlt das Feld.
    Ein eigener Web-Schalter im Client ist **not-applicable**. Plain-Sessions und handgeöffnete Lanes ohne Queue-Karte wählen
    hier kein Web-Profil. **claude/pi/container `not-applicable`**: deren Kommandozeilen bleiben
    unverändert. Keine Änderung an globaler Codex-Konfiguration oder Trust-Prelude.
    `e2e/tasks.ts` prüft Parser-Refusals sowie erzeugte frische und Resume-Zeilen mit/ohne Auswahl
    gegen ein Stand-in-Binary; dafür wird kein echter Codex gestartet.
  - **Kontextbudget je Codex-Slot: `context: {window, compactAt}` (2026-09-15).** Zwei ganze Zahlen in
    Tokens, Spawn-Option wie `effort`: `POST /api/slots/:n/open`, `…/open-worktree`, `POST /api/lanes`
    (auch attach), `Task.spawn` (beide Create-Türen), Dispatch- und Wellen-Tür (Body-Feld gewinnt, sonst die
    Zeile); am Slot persistiert (`Slot.context`), in `GET /api/sessions` am Slot sichtbar (fehlt ohne Budget).
    Validiert beim Setzen (`server.ts#contextOf`): genau diese zwei Schlüssel, `0 < compactAt < window <=
    872000` (`server.ts#CODEX_CONTEXT_WINDOW_MAX`, Literal, kein env). Nur **codex** nimmt das Feld, jeder
    andere Adapter antwortet **400** (`harness <id> takes no context`), ebenso jeder Wert außerhalb der
    Grenzen. Ein kaputter Wert in `fleet.json` wird als abwesend geladen, der Slot bleibt. Wirkung:
    `server.ts#CODEX_HARNESS` hängt an frische UND resume-Zeile `-c model_context_window=<window>
    -c model_auto_compact_token_limit=<compactAt> -c model_auto_compact_token_limit_scope='total'`; ohne
    Budget bleibt die Zeile byte-gleich. `features.context_management.experimental_mode` setzt Fleet nie,
    und es schreibt dafür keine Codex-Konfiguration und kein `--profile`. **Kein Qualitätsversprechen:** das
    Feld wählt ein Budget, es misst weder Recall noch Kosten noch die Wirkung auf lange Aufgaben. Die Grenze
    872000 ist das `max_context_window` des gebündelten Katalogs von codex-cli 0.153.4 für gpt-6-astra und
    gpt-5.6-sol; darüber klemmt der Client still, und der effektive Nenner bleibt 95 % des Fensters.
    Grundlage und Rückfallplan: `docs/messungen/2026-09-15-codex-kontextfenster-profile.md` §2/§4.
    Bewusst nicht verdrahtet: die Nachfolge-Schienen (`succeedLane`, MAIN-/Program-Nachfolge) tragen das
    Budget NICHT weiter, der Nachfolger startet ohne; Supervisor-/Program-MAIN-Bootstrap und
    `POST /api/slots/:n/model` lesen das Feld nicht. `src/protocol.ts#contextWindowFor` bleibt unberührt:
    Codex liest seinen Nenner aus der Rollout-Datei (`windowFromFile`).
  - **Remote Control je Slot: `remote: true` (2026-09-28).** Der Owner erreicht GENAU diese Fleet-Session
    aus der Claude-App; sie bleibt ein Slot, statt neben dem Fleet per `claude remote-control` zu
    entstehen. Setzen: `POST /api/slots/:n/open` (Body `remote`) oder für einen lebenden Slot
    `POST /api/slots/:n/remote {remote: boolean}` (Owner-only; Antwort `effective: "next spawn"` samt
    `name`). Wirksam ab dem nächsten Spawn (↻ Restart, Heal, `succeedLane` trägt es weiter) — das Flag
    steht auf der Kommandozeile; live schaltet `/remote-control` in der Session selbst. Am Slot
    persistiert (`Slot.remote`), in `GET /api/sessions` sichtbar (fehlt, wenn aus), bei open/kill
    gelöscht. Nur **claude**: `server.ts#ensureSlot` löst den Namen nur für `h.id === "claude"` auf, nur
    `CLAUDE_HARNESS.spawnCmd` liest ihn, und `server.ts#agentCmd` hängt auf dem claude-Zweig
    `--remote-control '<name>'` an; jeder andere Adapter (container eingeschlossen) antwortet **400**.
    Name: `server/types.ts#remoteControlName` = `fleet <Label | cwd-Basename | slot N>`, auf
    `[A-Za-z0-9 ._-]` reduziert, max. 60 Zeichen — der Zeichensatz trägt die einfachen Anführungszeichen,
    das Präfix hält den Wert von `-` fern. Pin samt Mutationsprobe in `e2e/pins.ts`. **Gemessen
    2026-09-28, claude 2.1.283, eigener tmux-Socket:** neben `--session-id`, `--model`, `--effort`,
    `--prompt-suggestions false` malt die Pane `/remote-control is active · Continue here, on your phone,
    or at <url>` und im Footer `/rc`; send-keys/capture-pane liefern den Turn unverändert (Transcript
    geschrieben); `--resume <id>` mit dem Flag verbindet wieder, und das Transcript trägt vorher wie
    nachher dieselbe `bridgeSessionId` (Record `bridge-session`); `tmux kill-session` beendet den Prozess
    ohne weiteren Transcript-Record. Was die App danach listet, ist aus der Pane nicht messbar.
    Grenze: Fleet startet nie `claude remote-control` (Server-/Spawn-Modus) als Arbeitsweg.
  - **`composer` — Annahme wird BEOBACHTET, nicht geechot (ACP-25, 2026-08-22).** Ein Adapter darf
    deklarieren, wo seine TUI den Composer malt (`{kind:"glyph", re}` = letzte Zeile mit diesem Glyph;
    `{kind:"rules"}` = Region zwischen den letzten zwei Vollbreiten-Linien). `sendText` liest den
    Frame mit `capture-pane -e` VOR dem Paste (Residuum ohne dim-Placeholder ⇒ Owner-Entwurf ⇒ 409
    `delivery:"refused"`, nichts getippt) und NACH dem Enter (leer **und** die Ankunftslesung vor dem
    Enter hat die Nutzlast VOLLSTÄNDIG zurückgelesen (`composerArrival` = `complete`) und Agent alive
    ⇒ `observed`; noch Text ⇒ `SendNotAccepted` → 409 `acceptance:"not-observed"`, kein Replay, kein
    zweites Enter; kein Composer im Fenster ⇒ `unobservable`). **Beide Hälften sind seit 2026-09-21
    nötig, und das ist eine Korrektur, kein Zusatz:** ein leerer Composer nach dem Enter ist AUCH das
    Bild einer Pane, die den Paste nie bekommen hat — genau so buchte das Ledger die verlorene
    Orchestrator-Nachfolge vom 2026-09-20 23:45 als `send slot=6 succession 3238B observed`, während
    das Session-Transcript des Nachfolgers keinen solchen Turn kennt. Wer die Nutzlast nicht
    zurücklesen kann, bekommt `unobservable` — dasselbe ehrliche Wort, das ein Stand-in ohne Composer
    schon immer bekam. Ohne Deklaration: `not-applicable`. Gemessen an den echten
    Binaries: claude 2.1.240 (`❯`, Placeholder `\e[2m`), codex-cli 0.147.0 (`›` — das Transcript-Echo
    nutzt DENSELBEN Glyph, darum „letzte"), pi 0.84.0 (rules). Der Default-Adapter deklariert `❯` nur
    bei echtem `IS_CLAUDE`; die Stand-ins der Suiten antworten `unobservable`. `FleetEvent` wird erst
    nach `observed`/`not-applicable` `delivered`; `submitted` in der `/send`-Receipt ist durch
    `submitRequested` + `acceptance` ersetzt. Reiner Leser: `composer.ts`; Real-TUI-Beweis:
    `./acceptance-probe.sh` (kein Gate, kostet Modell-Turns). Befund, der nicht gefixt ist: codex
    zeigt beim Start einen **Update-Prompt** (`✨ Update available … Press enter to continue`), den
    `readiness.blocks` nicht kennt — ein dritter Paste-fressender Screen.
  - **`readiness.accept` beim claude-Adapter — der Founding-Paste wartet auf den Composer
    (2026-09-21).** `paneReadiness` antwortet `null`, wenn ein Adapter Blocks ohne Ready-Marker
    deklariert, und `waitForFoundingReadiness` liest dieses `null` in seiner ERSTEN Zeile als
    „ready". Damit war der Founding-Gate für claude jahrelang ein No-op: es blieb allein
    `FOUNDING_BOOT_GRACE_MS` (4 s). GEMESSEN 2026-09-21 an claude 2.1.278 in Wegwerf-Sockets, mit
    dem Session-Transcript als unabhängigem Zeugen: eine frische Pane malt **8,5–25,9 s lang gar
    nichts** (lastabhängig), und ein Paste+Enter in dieses Schwarz ist in beiden beobachtbaren
    Formen verloren — die Bytes erreichen die TUI nie, oder sie tauchen viel später im Composer auf,
    während das Enter schon verbraucht ist; ein Transcript entsteht in keinem Fall. Derselbe
    Paste+Enter in dem Moment, in dem `❯` auf dem Frame steht, nimmt den Turn jedes Mal
    (t_composer 9152 ms → Transcript-Treffer). Darum deklariert der Adapter jetzt
    `accept: IS_CLAUDE ? CLAUDE_COMPOSER_DRAWN : null` — **eine** Konstante für zwei Leser
    (`composer.re` zeilenweise, `readiness.accept` auf den ganzen Frame). `accept` hängt an
    `IS_CLAUDE`, `blocks` nicht, und die Asymmetrie ist Absicht: ein Block verweigert nur, ein
    Ready-Marker, der nie erscheint, würde JEDEN Founding-Paste bis zum Budget-Ende halten — ein
    Stand-in (`FLEET_CMD=true`) malt keinen Composer und behält darum `accept: null`. Die
    Verweigerung ist jetzt laut und erholbar (`successor pane never showed its ready marker within
    Ns` ⇒ Cleanup + 500, die Vorgängerin bleibt stehen) statt still. Budget auf diesem Host:
    `FLEET_READY_WAIT_MS='45000'` in `.env`, weil 4 s + der Code-Default 20 s innerhalb der
    gemessenen Streuung lägen. Belege: `docs/messungen/2026-09-21-founding-paste-blackout.md`.
  - **ACP-26 — Rollback nur für Fleets eigenen Event-Payload (2026-08-24).** Zwei echte
    `post-land-audit`-Zeilen belegten denselben Schaden gegen denselben Controller-Okkupanten:
    `f426d94b8bb603d354c6e570` (`delivery:"pane"`, idle 60 s, attempts 1) und
    `df8ca5c5b526e30582e56249` (Legacy ohne `delivery`, idle 15 s, attempts 2573) blieben jeweils
    vollständig im Owner-Composer, während `deliveredAt:null` korrekt blieb; der Owner sah beide
    Texte direkt. Nach `not-observed` darf deshalb ausschließlich der FleetEvent-Aufruf von
    `sendText` den Rückbau anfordern. Er liest die komplette Composer-Region FRISCH und sendet exakt
    N×`BSpace` nur wenn Slot + `openedAt` + `sessionId` vor und nach dem Read unverändert, der Agent
    frisch als lebend beobachtet und die Region Fleets vollständigen Payload byte-exakt
    rekonstruiert. Append, Prepend, Edit, zusätzliche Leerzeichen, der Claude-Paste-Placeholder,
    fehlender Composer und Capture-Fehler senden **keine** Taste. Nie `Ctrl-C`/`Ctrl-U`, nie zweites
    Enter, nie Replay: auch `cleared` bleibt `send-uncertain`, `attempts` steigt nicht erneut und
    `deliveredAt` bleibt `null`; die Event-Zeile bleibt über `/api/self/events` die Wahrheit.
    Ein direkter Owner-`/send`, Supervisor-Nudge und alle übrigen Aufrufer sind **not-applicable**
    für diesen Event-eigenen Rückbau, daher ändern Studio und Client-Protokoll sich nicht.

    Adapterentscheidung aus den gemessenen Composer-Formen: **Claude apply** für vollständig
    sichtbare Einzeiler; eingeklappte Mehrzeiler (`[Pasted text #N +M lines]`) sind **unsupported**
    und bleiben unberührt. **Codex apply** (Glyph-Region einschließlich des beobachteten
    `$FLEET_SELF_TOKEN`-Mention-Popup-Falls; nach einer Leerzeile ist nur der gemessene Mention-/
    Modellstatus-Suffix Chrome — jede andere Folgezeile macht den Read unobservable). **Pi apply**,
    **pi-zai apply**, weil beide denselben Pi-0.84-Rule-Composer und dieselbe
    Pi-Prozess-Liveness verwenden; ihre verschiedenen Pre-Send-Readiness-Regeln bleiben unberührt.
    Ein Adapter ohne `composer`-Deklaration ist **not-applicable**. Reiner Vergleich:
    `composerRows` + `composerHoldsExactly`; Lebenszyklus-Falsifizierer: `e2e/watch.ts` und der
    Raw-Mode-Stand-in in `e2e-isolated.sh`.

### Nachlese einer im Composer verbliebenen Zustellung

`sendText` startet nach einem unsicheren Send mit tatsächlich gepasteten Bytes eine reine
Nachlese: erster Read 1 s nach dem Send-Ergebnis, Ende nach höchstens 3 s, dazwischen 250 ms.
Nur dieselbe Slot-Belegung und dieselbe Pane werden gelesen; ein neuer Fleet-Paste beendet
die alte Nachlese. `observed`, ein Adapter ohne Composer und `submit:false` starten keine.
Ein `delivery-stuck`-Fakt bedeutet ausschließlich: dieser zuordenbare Rest war zum angegebenen
`observedAt` noch sichtbar. Er ändert keines der vier ACP-25-Wörter. Ohne passenden Read im
Fenster bleibt der Befund unbekannt; die Abwesenheit eines Fakts beweist keine Annahme.

Gemessen 2026-10-06 an Claude Code 2.1.291 in einer eigenen 160×38-Pane, ohne Enter und ohne
Modellturn: 80 gepastete Zeilen stehen als nicht gedimmtes `[Pasted text #1 +79 lines]` hinter
der getippten Fleet-Kopfzeile. `composerBuffer` liest diese ganze Anzeige;
`composerArrival` ist `differs`, `composerHoldsExactly` ist `false`. Der Placeholder erklärt
also allein kein `unobservable`: solange diese Zeile im Akzeptanzfenster lesbar bleibt,
ist der vorhandene Acceptance-Befund `not-observed`. `unobservable` entsteht bei fehlender
Composer-Zeile oder bei leerem Composer ohne zuvor vollständig gelesene Nutzlast (oder ohne
beobachteten lebenden Agenten). Ob genau das die historische Zustellung vom 05.10. betraf,
bleibt ohne deren Frames unbekannt.

Der Placeholder hat zwei Formen: mit `+M lines` und ohne (`[Pasted text #27]`, gemessen
2026-10-09 an einem 2437-Zeichen-`fleet-event` in Slot 4). `composer.ts#composerCollapsedPaste`
erkennt beide. Auf dem `fleet-event`-Pfad las ein früher Frame mit nur der Kopfzeile `partial`,
und weil der Placeholder selbst `differs` bleibt, endete die Zustellung in `SendNotAccepted`, ohne
Enter. Seither zählt dort (und nur dort, in Fenster und Gnade von `server.ts#awaitArrival`) ein
Frame als `complete`, der exakt Kopfzeile plus genau einen Placeholder zeigt und sich
`COLLAPSED_PASTE_SETTLE_MS` (1 s) lang nicht ändert (`composer.ts#composerSettledPaste`). Ein
zweiter Placeholder oder jede Änderung setzt die Uhr zurück. Die anderen Pfade, der Rollback-Leser
und das einzelne Enter bleiben unverändert.

Für die Nachlese zählt Claude **apply**: vollständiger Payload oder dieselbe Fleet-Kopfzeile
mit demselben vor Enter gemessenen Paste-Placeholder. Letzterer heißt `collapsed-paste`,
niemals byte-exakte Nutzlast; seine verborgenen Bytes bleiben unbekannt und erlauben keinen
Rollback. Fremde, ergänzte oder geänderte Anzeigen zählen nicht. Codex, Pi und pi-zai
sind **apply** für vollständig rekonstruierbare Nutzlast; ihre nicht gemessenen
Placeholder-Formen sind **unsupported**. Adapter ohne Composer sind **not-applicable**.

`GET /api/sessions` trägt am Empfänger `stuckDelivery` mit Send-ID, Pfad, Belegung,
Beobachtungszeit und `composer:{kind,visibleChars}`, ohne Payload-Text. Das ist ein flüchtiger
Messbefund bis zum nächsten Fleet-Paste, Belegungswechsel oder Server-Neustart, kein Live-Read
bei jedem Board-Poll. Ein Self-Absender erhält genau ein dauerhaftes `FleetEvent` der Art
`delivery-stuck` pro Send, bei einem Bundle je unterschiedlichem Absender. Dessen exakte
Belegung wird vor dem Schreiben erneut geprüft. Der Fakt wird als `delivery:"inbox"` über
`GET /api/self` gelesen; `GET /api/self/events/<id>` liest einen einzelnen Fakt,
`POST /api/self/events/<id>/ack` quittiert ihn. Ohne Self-Prinzipal gibt es kein Event.
Der Sensor tippt, löscht oder sendet nichts erneut. Der Client bleibt unverändert und
unterstützt keine eigene Darstellung dieses neuen Fakts; die typisierte API ist die Fläche.
`e2e/stuck-delivery.ts` belegt Payload-Rest, eingeklappten Rest, verzögertes Wiedererscheinen,
angenommenen Send, fremde Anzeige, fehlenden Self-Absender und Belegungswechsel sowie die
unveränderten Eingabebytes und Tastenzähler.

### `pi-zai`: Z.ai-Coding-Plan-Profil in Pi mit genau zwei Modellen

`pi-zai` ist Pi auf Z.ais Coding Plan. Eine Task-Auswahl lautet `{"harness":"pi-zai"}` (Default
`glm-5.3`) oder `{"harness":"pi-zai","model":"glm-5.3-flash"}`; jeder dritte Modellname ist an
jedem Request-Rand, der das Paar nimmt (Open/Open-Worktree/Lanes/Dispatch/Filing/
`POST /api/slots/:id/model`/Nachfolge), ein **400, der beide erlaubten Namen nennt**
(`bad model (one of: glm-5.3, glm-5.3-flash)`). Der Spawn trägt immer `--provider zai --model
'<id>'` (single-quoted, zsh-Glob-Regel), schreibt den Zwei-Eintrag-Katalog — glm-5.3 und
glm-5.3-flash, je 1.000.000 Kontext, 131.072 Max-Tokens, `reasoning`, identisches
`thinkingLevelMap`; Werte aus Pi 0.84.x eigener Katalogdeklaration, nicht geraten — nach
`$PI_ZAI_AGENT_DIR/models.json` (bei jedem Spawn frisch) und liest den Key nur per `$(cat ...)` in
der Pane-Shell. Beide Modelle laufen auf demselben Coding-Plan-Key (glm-5.3-flash gegen die API
verifiziert 2026-09-15). Default-Basis `~/.config/claude-fleet/pi-zai-agent`;
`FLEET_PI_ZAI_AGENT_DIR`/`FLEET_PI_ZAI_KEY_FILE` dürfen sie auf sichere absolute Pfade ohne `..`
legen; `~/.pi` bleibt unberührt. **Seit 2026-09-18 `automatable:true` — nur gemeinsam mit seiner
Readiness-Naht** (Owner-Entscheid „[Zitat entfernt]“; wie bei codex ein
Entschluss, zwei Felder, gekoppelt in `e2e/pins.ts`). Die frische Probe (Pi 0.85.0, genau diese
Startzeile, Projekt mit `.pi/settings.json`): `Trust project folder?` erscheint vor jedem Composer,
ein unbeaufsichtigter Paste ist weg, und das folgende Enter wählt das vorausgewählte `→ Trust` —
Brief verloren UND der Ordner in `trust.json` dauerhaft vertraut. `server.ts#PI_ZAI_HARNESS`
deklariert darum `readiness`: Block = der Dialog, verankert an seiner Form am Bildschirmende (ein
Transcript, das ihn nur zitiert, sperrt nichts); Accept = die Kontext-Anzeige im Footer
(`0.0%/1.0M`, `1.0M` aus dem eigenen Katalog), in 116 Boot-Frames nie gleichzeitig mit dem Dialog.
`server.ts#canDeliver` weist einen Pane auf dem Dialog ab (`blocked-screen`), die Gründung wartet
(`server.ts#waitForFoundingReadiness`) auf die Anzeige. Der nicht-modale `Update Available`-Banner ist
weder Block noch Marker. Mit `FLEET_HARNESS_AUTOMATION=1` startet damit der Tick pi-zai-Zeilen
selbst, und eine pi-zai-Lane ist Watch-Ziel (`e2e/watch.ts`, pi-zai-Watch-Block). Frühere Lage:
STOP-Befund der Feuerprobe 2026-09-15 (`docs/messungen/2026-09-15-pi-zai-automation-feuerprobe.md`)
und die Negativprobe ohne `.pi` (`docs/messungen/2026-09-18-pi-zai-start-readiness.md`). Kontext-Füllstand: glm-5.3 hat den exakten 1M-Nenner
(`src/protocol.ts#contextWindowFor`); für glm-5.3-flash steht dort keine Zeile — ein Flash-Slot
meldet ctx `unknown`, bis eine eigene Messung die Zeile rechtfertigt.

**Lesezaun (seit 2026-09-22, Owner-Auftrag; seit 2026-10-06 eine Allowlist).** pi läuft nur hinter
einem je Pane erzeugten `sandbox-exec`-Profil (`server/pi-zai-fence.ts#piZaiFenceProfile`). Die
Startzeile testet es zuerst an `/usr/bin/true`; scheitert das (Binary fehlt, Profil ungültig, Pfad
außerhalb des Zeichensatzes), startet pi **nicht**, die Pane druckt `pi-zai: pi was NOT started -
its read fence (sandbox-exec) failed its self-test` und bleibt eine Shell (`comms` findet kein pi →
`no-agent`). Das `$(cat key)` läuft außen, nur pi und seine Kinder sind gezäunt; die eigene
Session-Unterordnung und das eigene Temp-Home legt die äußere Shell an. Das Binary ist absolut
(`/usr/bin/sandbox-exec`, `FLEET_PI_ZAI_SANDBOX_EXEC` nur für die Stand-in-Fälle der Suite), nie über
`PATH`.

*Form.* Owner 2026-10-06: was Z.ai nie sehen soll, kann eine GLM-Lane gar nicht erst lesen. Bis dahin
`allow default` plus Sperrliste; die Lesezählung `docs/messungen/2026-10-06-pi-zai-lesebedarf.md`
fand 212 erfolgreiche Reads auf 157 Pfade außerhalb des eigenen Worktrees, alle an der Liste vorbei.
Jetzt, in dieser Reihenfolge (SBPL: die spätere Regel gewinnt innerhalb derselben Operation):
**(A) geschlossen** für Inhalt, Verzeichnislisten, xattrs und Schreiben: das ganze Home, `/private/tmp`
und das Darwin-Per-User-Verzeichnis (`getconf DARWIN_USER_TEMP_DIR`, darin `$TMPDIR` und der
User-Cache — dort liegen Graph-, Audit- und Suite-Kopien des Fleet-Betriebs; liefert `getconf` auf
darwin nichts, entsteht KEIN Profil und pi startet nicht, `server/pi-zai-fence.ts#piZaiFenceProfile`,
gepinnt). Metadaten (`stat`)
bleiben offen: realpath, getcwd und jede Aufwärtssuche (git, bun, node) brauchen sie; ein Name muss
dafür schon bekannt sein, Auflisten ist zu. **(B) wieder geöffnet** nur der Standardbedarf der
Zählung: der eigene Worktree (RW), das eigene Temp-Home `/private/tmp/fleet-pi-zai/<hash(cwd)>` (RW),
das pi-zai-Agent-Verzeichnis (lesend; schreibbar nur die eigene Session und die vier Lock-Verzeichnisse `<datei>.lock`, die pi daneben anlegt, Mangel 175), der Suite-Mutex `fleet-e2e.lock` samt `.q` und `/tmp/tmux-<uid>`
(RW), lesend die PATH-Verzeichnisse unter Home und das Paket-Root des gestarteten `pi`, lesend das
gemeinsame git-Verzeichnis einer Worktree-Lane, schreibend davon nur `objects/`, das eigene
Admin-Verzeichnis, der EINE eigene Branch (Ref, Lock, Reflog) — sein Name kommt aus Fleets
Lane-Datensatz (`Slot.worktree.branch`), nie aus `<admin>/HEAD`: das liegt im beschreibbaren
Admin-Verzeichnis, und eine Lane, die es auf `refs/heads/main` umbog, hätte beim nächsten Spawn `main`
bekommen; ohne Datensatz kein Branch-Schreibrecht, gepinnt — und `packed-refs.lock` (git 2.50 nimmt
es nach jedem Commit und gibt es leer zurück; ein Umbenennen über `packed-refs` bleibt verweigert,
gemessen). **(C) nie, auch innerhalb einer Öffnung:** `fleet.json*`/`.env*` im Server-Checkout
(Regex), `~/.ssh`, der Key, `~/.config/claude-fleet/secrets`, die Logins von codex/claude/gh/
cloudflared/pi, `auth.json` im Agent-Verzeichnis, die Transkripte aller claude-/codex-/pi-Sessions und
fremder pi-zai-Slots (die eigene Session wieder offen), die Wurzeln aus `FLEET_PI_ZAI_DENY_ROOTS`;
der Inhalt von `.env`, `CLAUDE.md`, `OWNER.md`, `.claude/settings.local.json` im cwd; und jedes
Schreiben auf Dateien, die den NÄCHSTEN, ungezäunten git-Lauf in diesem Baum etwas ausführen ließen
(der Server fährt dort Status-Ticks und den Land): Hooks, `config`/`config.worktree`, `commondir`,
`gitdir` und der `.git`-Zeiger des Worktrees. **(D–E)** wie bisher: der `claudefleet`-Socket,
Keychain-Lookups und die Umgebung fremder Prozesse — das Paar `process-info*` others +
`sysctl-read kern.procargs*`. Bis 2026-10-06 sperrte die sysctl-Hälfte `^kern.proc` ganz; die engere
Form lässt `KERN_PROC_PID` (pid, Startzeit, 16-Byte-Name, kein argv, kein env) offen, weil der
Suite-Mutex einen fremden Halter an seiner Startzeit erkennt. Gemessen 2026-10-06 mit `bun:ffi`:
ohne Zaun 445 lesbare procargs (20 mit `FLEET_TOKEN=`), mit dem Paar 3 bis 6 — die eigene
Prozessgruppe, kein `FLEET_TOKEN` —, und 618 fremde Startzeiten. Lesbar bleibt genau die
Prozessgruppe des Lesers (Eltern, Geschwister, Cousins darin offen; ein Kind in eigener Gruppe oder
Session zu, gemessen 2026-10-06); eine Gruppe reicht nie über ihre Session hinaus, und tmux
startet jede Pane als eigene Session — lesbar bleibt nur, was in dieser Pane läuft. **Jede
Dateiregel nennt ihre Operationen explizit,** nie `file-read*`: eine Regel auf `file-read-data`
schlägt eine auf `file-read*` in BEIDER Reihenfolge (gemessen auf macOS 26.3) — eine
Wildcard-Sperre in (C) hätte gegen jede Öffnung in (B) verloren.
`e2e/pins.ts` hält Reihenfolge, Operationen und das git-Schreibverbot am erzeugten Profil.

*Umgebung hinter dem Zaun.* `HOME`, `TMPDIR`, bun-Cache, clang-Modulcache und `CFFIXED_USER_HOME`
zeigen ins eigene Temp-Home (ein Werkzeug, das seinen Cache unters echte Home schreiben wollte,
stürbe sonst an `EPERM`; git liest so auch kein `~/.gitconfig` — die Identität steht in der
Repo-Config); `PATH` beginnt mit `usr/bin` des Developer-Verzeichnisses, also dem echten git statt
des xcrun-Shims (xcrun schlüsselt seinen Cache nach `HOME` und versuchte sonst bei jedem git-Aufruf
einen verweigerten Schreibzugriff); Compiler bleiben bei ihren Shims, die das SDK liefern — ein
nacktes Toolchain-clang fand `poll.h` nicht —, und drucken je Aufruf eine
`couldn't create cache file`-Zeile auf stderr; `gc.auto=0`/`maintenance.auto=false` per `GIT_CONFIG_*`, weil ein
automatisches pack-refs das gemeinsame `packed-refs` umschreiben würde. **Private Lane-Kopien:** eine
pi-zai-Lane bekommt weder `CLAUDE.md` noch `OWNER.md` noch `.env` noch
`.claude/settings.local.json` (`server.ts#laneScaffoldFor`, beim Anlegen und beim Harness-Wechsel des
Owners; ein Wechsel weg von pi-zai schreibt sie wieder). bun lädt ein `.env` im cwd selbsttätig in
jeden Prozess — hinter dem Zaun stirbt dann jedes `bun` an `EPERM`, ohne Zaun las es die Datei.

*Gemessen am 2026-10-06* (`sandbox-exec` mit genau diesem Profil, Worktree ohne private Kopien):
`cat ~/.zshrc` → `cat: /Users/<owner>/.zshrc: Operation not permitted`; `ls ~`, der Haupt-Checkout,
`/private/tmp/claude-<uid>` und das Per-User-Verzeichnis ebenso; Schreiben unter Home, in
`.git/hooks`, `git config`, ein fremder Ref, der `.git`-Zeiger und der Live-Socket verweigert. Grün:
`git status`/`show`/`commit`/`reset --soft`, `bun install --frozen-lockfile`, `bun e2e/pins.ts`,
`tsc`, `bun run build`, `pi --version`, ein pi-Start bis zum Gauge `0.0%/1.0M` mit pis eigenem
Bash-Werkzeug (erbt den Zaun), `curl` an die Self-API, `cc`, `swiftc` und
`swift build --disable-sandbox` (kompilieren und laufen).
Ein lokaler Suite-Lauf hinter dem Zaun nimmt den Mutex wieder (`e2e-stage.sh#_st_birth_kinfo`, unten).

**Offen bleibt:** das eigene Env (`ZAI_API_KEY`, der eigene `FLEET_SELF_TOKEN`); das öffentliche Internet
(der Netzzaun unten lässt es offen) — was lesbar ist, ist dorthin exfiltrierbar, also alles im Worktree, die gemeinsame git-Historie und alles außerhalb
von Home und Temp, was nicht in `FLEET_PI_ZAI_DENY_ROOTS` steht (gemountete Volumes, `/Users/Shared`);
andere tmux-Sockets als `claudefleet`; Signale an fremde Prozesse (bewusst offen: der Suite-Mutex
prüft fremde Halter per `kill -0`); Metadaten unter Home für bekannte Namen; ein liegengelassenes
`packed-refs.lock` blockiert Ref-Löschungen, bis es entfernt ist. **Code der Lane läuft ungezäunt**,
sobald ihn der Land-Gate, der Post-Land-Audit oder ein Helfer-Job ausführt — die Grenze dort ist
Review und Gate, nicht dieser Zaun. **Native Builds:** `swift build --disable-sandbox` ist hinter dem
Zaun grün (gemessen 2026-10-06, ein Executable-Paket: `Build complete!`, das Binary läuft). Ursache
des früheren `encountered an I/O error (code: 1) while reading …/output-file-map.json` war kein
Lesen: Foundations atomares Schreiben legt sein Staging-Verzeichnis
`<DARWIN_USER_TEMP_DIR>/TemporaryItems/NSIRD_<prozess>_*` per `confstr` an, nicht unter `$TMPDIR`,
und der Zaun verweigerte das Anlegen (Sandbox-Log: `swift-build`, `swift-package`, `swift-driver`).
Geöffnet ist darum genau das, für die Werkzeuge in `server/pi-zai-fence.ts#PIZAI_NSIRD_TOOLS`, und
nur `file-write-create`/`file-write-unlink`: eine fremde Staging-Datei bleibt unlesbar und
unbeschreibbar, `TemporaryItems` unlistbar (gegengeprobt); löschen könnte eine Lane sie. Die
`couldn't create cache file …/xcrun_db-*`-Zeilen bleiben (stderr, kein Abbruch): xcruns Cache und
Xcodes `…/C/com.apple.DeveloperTools` bestimmen, welche Programme ein späterer UNGEZÄUNTER Aufruf
startet, und bleiben darum zu wie die git-Hooks. **`xcodebuild` bleibt rot** (unsigniert, eigene
`-derivedDataPath`/`-clonedSourcePackagesDirPath`/`-packageCachePath`/`-resultBundlePath`):
`Could not resolve package dependencies` — sein Manifest-Compile übergeht `TMPDIR` und
`CLANG_MODULE_CACHE_PATH`, legt `…/T/TemporaryDirectory.*` an und schreibt in den gemeinsamen
Modulcache `<DARWIN_USER_CACHE_DIR>/clang/ModuleCache`. Den öffnet der Zaun nicht: ein von der Lane
geschriebenes Modul läse der nächste ungezäunte Build des Owners. Offen, bis xcodebuild sich umlenken
lässt. SwiftPMs eigener
Manifest-Sandkasten ist ein verschachteltes `sandbox-exec`, und macOS verweigert `sandbox_apply` unter
JEDEM äußeren Profil mit einer Regel (gemessen, das alte Profil eingeschlossen); darum fährt
`e2e-isolated.sh` hinter einem Zaun den pass-through-Stand-in wie off-darwin, und `e2e/security.ts`
§6a sagt dann benannt, dass kein Zaun gemessen wurde. Ein bereits laufender pi-zai-Prozess behält
sein altes Profil; wirksam wird das neue erst mit Deploy und Neu-Spawn. Ein Symlink aus einem
geöffneten Baum auf ein Ziel außerhalb bleibt eine Grenze des pfadbasierten Zauns. `sandbox-exec`
ist von Apple als deprecated markiert; der Selbsttest fängt einen Bruch. Linux: der folgende Absatz.

**Lesezaun am Linux-Workhorse (seit 2026-10-16, bubblewrap).** Auf Linux ohne `FLEET_PI_ZAI_SANDBOX_EXEC`
(`server.ts#PI_ZAI_BWRAP`) läuft pi hinter `/usr/bin/bwrap` (`FLEET_PI_ZAI_BWRAP` überschreibt den Pfad nur
für Proben) statt hinter `sandbox-exec`; ein gesetztes `FLEET_PI_ZAI_SANDBOX_EXEC` (der Stand-in der
Helfer-Suites, `e2e-isolated.sh`) behält die SBPL-Zeile, macOS bleibt unberührt. Dieselbe Bedeutung, andere
Form: SBPL beginnt bei `allow default` und schließt, bwrap beginnt bei einer LEEREN Wurzel und öffnet —
die Allowlist von (A)/(B) ist der Mount-Baum (`server/pi-zai-fence.ts#piZaiBwrapArgs`). Die Startzeile
(`server.ts#piZaiBwrapLine`) hält die Argumente in einer Shell-Funktion `fleet_pz`, testet sie an
`/usr/bin/true` (scheitert das: dieselbe Marke, kein pi), liest den Key außen und startet pi allein darin.
Sichtbar: `/usr` und eine kurze `/etc`-Liste (nur lesen), die PATH-Verzeichnisse unter Home samt den Zielen
ihrer Symlinks (`~/.local/bin/node` → der ganze `node-v…`-Baum), pis Paket-Root (nur lesen), der Worktree
und das eigene Temp-Home `/tmp/fleet-pi-zai/<hash>` (lesen/schreiben), das Agent-Verzeichnis (ein Wegwerf-Overlay: lesbar, Schreibversuche landen in einem tmpfs und enden mit dem Zaun, Mangel 175), dessen
`sessions/` durch ein leeres tmpfs ersetzt ist, in das nur die EIGENE Session-Ordnung zurückgebunden wird,
und `auth.json` nur lesend (leerer Store, sonst wie auf macOS kein Zaun; fehlt sie, legt die äußere Shell
`{}` an). **Seit 27.10. für den Browser in einer Pane** (eine gezäunte Lane fährt die Suite, deren DOM-Proben
Chromium starten): `/etc/fonts`, `/etc/chromium`, `/etc/chromium.d` nur lesend, wenn der Rechner sie hat —
`/usr/bin/chromium` ist ein Shell-Skript, das `/etc/chromium.d/*` einliest und vorher an
`. /etc/chromium.d/*: cannot open …: No such file` stirbt; dazu Playwrights Browser-Cache
`~/.cache/ms-playwright`, nur dieses eine Unterverzeichnis, nur lesend, nur als echtes Verzeichnis (ein
Symlink würde beim Bind mitgeöffnet und bleibt darum zu). `/dev/shm` legt `--dev` selbst an: gemessen am
27.10. ein schreibbares Verzeichnis auf dem `/dev`-tmpfs (`stat -f -c %T` → tmpfs), also kein zweiter Mount;
`e2e/pi-zai-bwrap-probe.ts` prüft Schreiben dorthin als Probe `shm`. `/tmp` ist ein frisches tmpfs: der Live-tmux-Socket, die Sitzungen und Kopien anderer Panes, der
Haupt-Checkout samt `fleet.json`/`.env`, `~/.ssh`, der Key und jede andere Home-Datei sind schlicht nicht
da. (C) wirkt nur dort, wo eine Öffnung ein Geheimnis enthält (ein pi-zai-MAIN im Server-Checkout, ein
liegengebliebenes `.env` im cwd): `/dev/null` über die Datei, ein leeres Nur-Lese-tmpfs über das
Verzeichnis, nach allen Öffnungen. (E): eigener PID-Namespace mit eigenem `/proc` — kein fremder Prozess,
also keine fremde Umgebung (das Gegenstück zum Paar process-info/sysctl). `--unshare-all` ohne
`--share-net`: ein eigener Netz-Namespace (Netzzaun unten), die Wurzel nach den Mounts nur lesend (`--remount-ro /`, damit ein Schreibversuch
unter Home nicht in ein flüchtiges tmpfs fällt). `--die-with-parent`; `--new-session` nur, wenn der Kernel
TIOCSTI nicht selbst sperrt (`/proc/sys/dev/tty/legacy_tiocsti` ≠ 0), sonst fehlte pi das SIGWINCH.
git: das gemeinsame Verzeichnis nur lesend, `objects/`, das Admin-Verzeichnis und die Ref-Ordnung des
EIGENEN Branches schreibbar; `hooks`, `config`, `config.worktree`, `commondir`, `gitdir` und der
`.git`-Zeiger bleiben nur lesend. Gemessen an Debian 13, bwrap 0.12.0, Kernel 6.12, unprivilegierte
User-Namespaces (`docs/messungen/2026-10-16-pi-zai-linux-zaun.md`): Commit auf dem eigenen Branch grün,
`main` verschieben, ein Hook, die Repo-Config und der Live-Socket verweigert; `e2e/pi-zai-bwrap-probe.ts`
führt es als Verhaltenstest samt Gegenprobe und Mutanten aus (`e2e/pins.ts`).

**Netzzaun (seit 2026-11-19, beide gezäunten Pi-Sitze, Linux und macOS).** Ein gezäunter Sitz eines anderen
Anbieters (pi-zai, pi-deepseek) erreicht die API seines Anbieters und das öffentliche Internet, nie das Tailnet,
das lokale Netz oder die Dienste des eigenen Rechners. Keiner der beiden Zäune kann nach Adresse filtern (bwrap
hat keinen Filter, am Workhorse fehlen pasta, slirp4netns und nft; SBPL kennt bei `remote ip` nur `*` und
`localhost`), also nimmt der Zaun das Netz weg und lässt genau einen Weg offen: den Egress-Proxy
`server/pi-egress.ts`, der AUSSERHALB läuft, jeden Namen selbst auflöst, jede Adresse prüft, zu der er auflöst,
und zu genau der geprüften Adresse verbindet (kein zweiter Lookup, ein Name, der ins Tailnet umbindet, gewinnt
nichts). Verweigert wird alles außer globalem Unicast: IPv4 aus IANAs Sonderregister (darunter 100.64.0.0/10,
10/8, 172.16/12, 192.168/16, 127/8, 169.254/16), IPv6 außerhalb 2000::/3 (darunter fd7a:115c:a1e0::/48, fe80::/10,
::1), IPv4-gemappte, 6to4-, Teredo- und NAT64-Formen nach ihrer IPv4-Adresse oder ganz, jede Adresse, die der
Rechner selbst trägt, und jedes Netz, an dem eine seiner Schnittstellen hängt (das LAN auch dann, wenn seine
Geräte globale IPv6-Adressen haben). Verglichen wird je Adresse eine 128-Bit-Zahl, nicht ihre Schreibweise. Durch kommt außerdem genau die eigene Fleet-Tür, Host und Port aus `FLEET_SELF_URL`
(tokengeschützt; ohne sie liest ein Sitz weder Brief noch Postfach). Die Clients finden den Proxy über
`HTTP(S)_PROXY`/`http(s)_proxy` (pi baut daraus undicis EnvHttpProxyAgent; curl, bun, npm, git lesen sie,
`NODE_USE_ENV_PROXY=1` deckt node's fetch); ein Client, der sie übergeht, hat gar kein Netz.
*Linux:* `--unshare-all` ohne `--share-net`, der Sitz hat nur sein eigenes Loopback. Dort lauscht der
Weiterleiter (`pi-egress.ts forward`, unter dem node, das pi mitbringt) auf 127.0.0.1:47391 und reicht jede
Verbindung an den Unix-Socket `<eigenes Temp-Home>/egress-<PID>.sock`, an dem der Proxy draußen lauscht. Socket und
Port-Datei (macOS) tragen die PID der äußeren Shell der Pane: zwei gezäunte Sitze im selben Ordner teilen ihr
Temp-Home, und ein gemeinsamer Name ließ den zweiten Start dem ersten das Netz nehmen. Der Proxy räumt beides bei
seinem Ende. Liegt die
eigene Tür auf dem Loopback des Rechners (`FLEET_SELF_URL` auf 127.0.0.1, die Voreinstellung), öffnet er ihren Port
auch auf dem eigenen Loopback und tunnelt ihn per CONNECT genau zu ihr; `NO_PROXY` nennt das eigene Loopback.
`server/pi-egress.ts#egressInnerArgv` ist der eine Startbefehl im Zaun für Startzeile und Probe.
*macOS:* kein Netz-Namespace. Der Proxy lauscht auf 127.0.0.1:0 (der Kernel wählt, niemand hält den Port
vorher), das Profil verweigert jede IP-Verbindung (`(deny network-outbound (remote ip "*:*"))`: IPv4, IPv6, TCP,
UDP, das Loopback des Rechners eingeschlossen) und erlaubt danach nur `localhost:<Port>`, der als
`sandbox-exec -D FLEET_EGRESS_PORT=<n>` kommt; ohne den Parameter erlaubt das Profil gar keine IP-Verbindung.
`NO_PROXY` ist dort leer: auch eine Tür auf 127.0.0.1 geht durch den Proxy. Die Port-Datei liegt in
`<eigenes Temp-Home>.egress/`, das der Zaun weder lesen noch schreiben kann, und die Zeile nimmt nur Ziffern an.
*Lebensdauer:* der Proxy startet in der äußeren Shell vor dem Zaun, schreibt nach `<eigenes Temp-Home>.egress/egress.log`
(nie in die Pane), wird nach pi beendet und endet spätestens 2 s nach der Shell, die er beobachtet. Kommt er
nicht hoch, startet pi nicht: die Pane zeigt die Zeile des gescheiterten Zauns. *Gemessen:*
`e2e/pi-egress-probe.ts` (Zeilen in `e2e/pins.ts`) startet hinter dem echten Zaun des Rechners ein Skript gegen
Listener auf dessen localhost, LAN- und Tailnet-Adresse, IPv6-Loopback und UDP, direkt und über den Proxy (auch als
Name, gemappte und dezimale Adresse, plain http); erreicht wird nur die eigene Tür. Gegenprobe ohne Zaun, Mutanten:
Zaun ohne Netzteil (`--share-net` bzw. Profil ohne die Netzregel) und ein Proxy, der die Ziele zulässt. Am
19.11. grün am Mac und am Workhorse, dazu ein echter pi-deepseek- und pi-zai-Sitz am Workhorse (GLM-Zug durch den
Zaun, Tailnet/LAN/localhost verweigert, die APIs von DeepSeek und Z.ai, pi.dev und npm erreicht).
*Hält nicht:* (1) das öffentliche Internet ist offen; was der Sitz lesen kann, kann er dorthin schicken — die
Datengrenze ist der Lesezaun, nicht dieser. (2) Eine öffentliche Adresse, die zurück ins LAN führt (Hairpin-NAT,
eine Portfreigabe des Routers), sieht der Proxy nicht. (3) macOS: Unix-Sockets bleiben bis auf die Live-tmux-
Sockets erreichbar, Namensauflösung über mDNSResponder ebenfalls (nur Auflösung, keine Verbindung); und der Sitz
erreicht seine EIGENEN Server auf localhost nicht (kein Namespace trennt sie von denen des Rechners) — ein
lokaler Dev-Server-Test braucht am Mac den Linux-Sitz. (4) Der Code der Lane läuft ungezäunt, sobald ihn Gate,
Audit oder Helfer ausführen (wie beim Lesezaun). (5) macOS: `(allow default)` lässt mach-lookup offen; `open <URL>`
lässt LaunchServices die Adresse im Browser des Owners öffnen, außerhalb des Zauns (älter als der Netzzaun, offen).
(6) `NODE_OPTIONS=--disable-warning=UNDICI-EHPA` setzt node ≥ 20.11 voraus; ein älteres node startet im Sitz nicht.

*Entschieden `unsupported`, benannt:* (1) **Der Suite-Mutex.** `/tmp/fleet-e2e.lock` beweist seinen Halter
über PID und Startzeit; im PID-Namespace ist jede PID außerhalb bedeutungslos, ein geteilter Mutex ließe
einen fremden Wartenden ihn als verwaist abräumen. Ein lokaler Suite-Lauf in einer gezäunten Linux-Lane
hält darum einen PRIVATEN Mutex und schließt niemanden aus. (2) **Das Verzeichnis `/tmp/tmux-<uid>`:** die
Pane bekommt ein eigenes; ein Suite-tmux darin läuft, die Live-Sockets sind weg. (3) **Die Einzel-Ref-Regel.**
SBPL nennt Ref, Lock und Reflog des eigenen Branches; ein Bind-Mount kann das nicht (git legt `<ref>.lock`
an und benennt es um). Geöffnet wird die Ordnung `refs/heads/<ns>/` des Lane-Branches (`fleet/…`, `bau/…`),
vorhandene lose Geschwister-Refs darin sind lesend über sich selbst gebunden (nicht beschreib-, nicht
überschreibbar); ein nur gepackter oder später angelegter Geschwister-Ref ist es nicht. `main` liegt nie
darin; ein Branch direkt unter `refs/heads` bekommt gar kein Schreibrecht. (4) `packed-refs.lock` bleibt
zu: git 2.47 druckt nach jedem Commit eine stderr-Zeile `Konnte …/packed-refs.lock nicht erstellen`, Exit 0. **Offen:** abstrakte Unix-Sockets (Netz-Namespace geteilt), ein nach dem Start angelegtes
`CLAUDE.md`/`.env` im cwd (die Masken entstehen beim Spawn), und die Liveness: pi liegt hinter bwrap zwei
Ebenen unter der Pane-Shell, darum zählt `comms` dort auch `bwrap` (gemessen: ohne das `no-agent` trotz
`0.0%/1.0M`).

**Suite-Mutex hinter dem Zaun.** `/bin/ps` ist setuid, und `sandbox-exec` verweigert dessen `exec`
unter jedem Profil; ohne eigene Startzeit verweigerte jeder lokale Suite-Lauf mit
`[suite-lock-error] … exit 3` (Report `6d2bb265`). `e2e-stage.sh` entscheidet einmal je Lauf, ob `ps`
überhaupt startet; nur wenn nicht, liest `_st_birth_kinfo` die Startzeit per `bun:ffi` aus
`sysctl(KERN_PROC_PID)` und druckt sie in der C-Locale-Form von `ps -o lstart=` — byte-gleich mit dem,
was `server.ts#processBirthFingerprint` von außen per `ps` liest (`e2e/pins.ts` führt beide für den
eigenen und einen fremden Prozess aus). Lock-Identität und Zaun widersprechen sich damit nicht mehr:
die Identität braucht die Startzeit, der Zaun schließt argv und env.

**API-Stau erkennen, fortsetzen und melden.** `apiStall` ist ein beobachteter Fehler bei einer
seit mindestens 10 s stillen Pane; `lastOutput:0` bleibt unbekannt. Claude liest die letzte
Assistentenrunde mit `isApiErrorMessage:true` aus dem Transkript. Der gemessene Text
`API Error: The response stopped arriving. The response above may be incomplete.` trägt
`kind:"stream_interrupted"`, auch ohne `error`-Feld; eine spätere echte Antwort beendet den Stau.
Codex schreibt für `Selected model is at capacity. Please try a different model.` keine hier
lesbare Transkript-Fehlermarke: Fleet erfasst die vollständige sichtbare Fehlerzeile als
`kind:"capacity"`, wenn sie die letzte Inhaltszeile oberhalb des letzten `›`-Composers ist.
Spätere normale Ausgabe und Codeblock-Zitate verwerfen den alten Fehler. Pi-zai erfasst die sichtbaren 429/1308/1310-Limitzeilen als `kind:"rate_limit"`,
auch wenn keine Reset-Zeit lesbar ist. Dort zählt die neueste sichtbare Fehlerzeile;
eine ältere Zeile ohne Reset verdeckt keine spätere mit Reset. Der gemeinsame Pane-Sensor läuft alle 10 s, liest keinen
Scrollback, verwirft zitierte Zeilen einschließlich sichtbarer Codeblöcke in beiden Harnesses
und pinnt auch nach dem Capture-Await Occupant und `lastOutput`. Neue Ausgabe macht einen
gecachten Pane-Fakt sofort unbekannt. Der API-Send prüft dieselbe Regel nach seinen externen
Awaits unmittelbar vor dem Paste über einen synchronen `beforePaste`-Guard.
Andere Harnesses erhalten dadurch keine gemessene Fehlerart.

Der neue API-Aktor läuft alle 15 s. `server_error`, `stream_interrupted` und `capacity` sind
vorübergehend. Nur mit `FLEET_API_STALL_RESUME=1` (auch true/on/yes) sendet er `resume`: frühestens
90 s nach dem Fehler, weitere 90 s Abstand, höchstens zwei Versuche pro zusammenhängendem Stau.
Neue Fehlerzeilen und kurze fehlerfreie Pane-Momente geben kein Budget zurück. Claude braucht
eine gemessene echte Antwort; Pane-Sensoren brauchen 180 s ununterbrochen frische, fehlerfreie
Lesungen (doppelte Resume-Frist, höchstens 20 s Beobachtungslücke). Ein unlesbarer Sensor oder
eine größere Lücke unterbricht dieses Fenster. Eine neue Occupation hat ihr eigenes Budget. Vor dem Send sind `openedAt` und `sessionId`
gepinnt; auch ein fehlgeschlagener Paste verbraucht einen Versuch. Jeder Versuch trägt die
bestehende Audit-`send`-Spur `path:"api-stall-resume"`. Schlafende oder auf den Owner wartende
Sessions bleiben geparkt. Fehlender oder unbekannter Schalterwert bedeutet AUS; Erkennung und
Rückweg bleiben aktiv. Es gibt keinen zusätzlichen Codex-Schalter und keinen Modell-/Harness-Wechsel.

`rate_limit`, `authentication_failed`, `invalid_request` und `unknown` lösen im API-Aktor keinen
Send aus. Sie erzeugen einmal pro beobachtetem Stau ein vorhandenes `harness-block`-FleetEvent
mit `signal:"waiting"`, `tool:"api-stall:<Art>"` und Detail `reason=non-transient`. Eine noch
stehende vorübergehende Art erzeugt frühestens 90 s nach dem zweiten Versuch dieselbe Ereignisart
mit `reason=exhausted` und `tries=2`. Empfänger ist die gebundene MAIN des Lane-Programs,
sonst die Orchestratorin. Ohne lebenden Empfänger oder freies Zustellbudget bleibt die Meldung
ausstehend. Das Ereignis nutzt die vorhandene Zustellung und Quittierung; ein ACK erzeugt kein
neues Ereignis und gibt kein Fortsetzungsbudget frei. Ereignisse werden gespeichert; die
Stau-/Versuchszähler sind wie bisher Prozessspeicher und beginnen nach einem Serverneustart neu.

**Nutzungslimit am Pane lesen (seit 2026-09-22).** Pi schreibt keine API-Fehlerrunde ins
Session-File, die Fleet lesen könnte (`tail`-Leser hat nur claude) — die einzige Sensorik für ein
Z.ai-Nutzungslimit ist der SICHTBARE Screen. `server.ts#tickRateLimitResume` liest je pi-zai-Slot
alle 10 s das sichtbare Pane (nicht den Scrollback — ein zitiertes oder weggerolltes altes Fehler-
println darf nicht als lebender Stall gelten) und sucht die gemessene Zeilenform `Usage limit
reached … Your limit will reset at YYYY-MM-DD HH:MM:SS`. Die Zeitangabe ist Z.ais **Serveruhr
(UTC+8)**, nie die Ortszeit des Hosts — belegt am Vorfall 2026-09-22 (Slot 3, Lane
fleet/260922090356-1eec: „reset at 18:19:39" bei 12:19 CEST; der erste erfolgreiche Turn
derselben Session kam 11:31:26Z und widerlegt sowohl die CEST-Lesung 16:19:39Z als auch die
UTC-Lesung 18:19:39Z — nur UTC+8, Reset 10:19:39Z, liegt im einzigen Daten-Intervall). Claude
liefert dieselbe Tatsache weiter aus dem Transkript-Tail (`server.ts#readClaudeTail`):
„You've hit your <Plan> limit · resets 8pm (Europe/Berlin)" — Wanduhr in einer benannten
IANA-Zone ohne Datum, verankert am Zeitstempel der Fehlerzeile, ggf. ein Tag gerollt. Beide
Formen stehen als `apiStall` mit `kind:"rate_limit"` und `resetAt` (ms) auf dem Owner-Poll —
der Fakt gilt auch bei ausgeschaltetem Flag. Der Aktuator dahinter ist AUS, bis der Operator
`FLEET_RATE_LIMIT_RESUME` setzt (1/true/on/yes; unbekannter Wert = AUS + Logzeile): dann tippt er
genau einmal `resume`, frühestens `resetAt + 60 s`, Occupant auf `openedAt + sessionId` gepinnt,
gebucht als Audit-`send` mit `path:"rate-limit-resume"`; ein erneutes Limit heißt neuer
`resetAt`, höchstens 3 Versuche je Stall. Ohne lesbare Reset-Zeit wird NIE getippt — `apiStall`
bleibt sichtbar. Der API-Stall-Pfad (`server.ts#tickApiStallResume`,
`FLEET_API_STALL_RESUME`) tippt dagegen nie in ein Limit. Beide Pfade teilen nur den Pane-Sensor
und `apiStall`; der bestehende Reset-Vertrag bleibt eigenständig.

### `pi-deepseek`: Pi auf DeepSeek hinter demselben Zaun wie pi-zai (Stufe 2, 2026-10-26)

Owner 2026-10-26: „[Zitat entfernt]“. Stufe 1 war der ungezäunte GLM-Sitz `pi-zai-unfenced`; Stufe 2 ist dieser Sitz: Pi auf
Pis EIGENEM `deepseek`-Provider, hinter GENAU demselben Linux-Zaun, den `pi-zai` benutzt. Eine
Task-Auswahl lautet `{"harness":"pi-deepseek"}` (Default `deepseek-flash`) oder
`{"harness":"pi-deepseek","model":"deepseek-v4-pro"}`; jeder andere Name ist an jedem Request-Rand
ein 400, der beide nennt (`bad model (one of: deepseek-flash, deepseek-v4-pro)`).

*Kein eigener Katalog.* Anders als `pi-zai` schreibt dieser Sitz keine `models.json`: das installierte
Pi 1.0.2 bringt den Anbieter `deepseek` und beide IDs selbst mit
(`dist/providers/data/deepseek.json`: `deepseek-flash` = „DeepSeek V4.1 Flash“, `deepseek-v4-pro` =
„DeepSeek V4 Pro“, beide `contextWindow` 1000000, `maxTokens` 384000). Der Spawn trägt
`--provider deepseek --model '<id>' --no-approve`; `--no-approve` aus pi-zai's gemessenem Grund (hinter
dem Zaun-HOME sieht Pis Ahnen-Suche das echte `~/.agents/skills` als projektlokal). Angebotene
Denkstufen sind `low`, `high`, `max` — die drei, die BEIDE Katalogeinträge kennen.

*Der Zaun.* Dieselbe Funktion wie bei pi-zai (`server.ts#piFencedBwrapLine` über
`server/pi-zai-fence.ts#piZaiBwrapArgs`), nur mit eigenem Agent-Verzeichnis und eigener Key-Datei als
Parameter — eine Kopie wäre genau das, was driftet. Was er durchlässt, ist deshalb wörtlich pi-zai's
Liste: das eigene Agent-Verzeichnis (Wegwerf-Overlay wie bei pi-zai, `sessions/` durch ein leeres tmpfs ersetzt, nur die eigene
Session zurückgebunden und beschreibbar), der Worktree (RW), das eigene Temp-Home, Pis Laufzeit und die PATH-Werkzeuge
(RO), `/usr` und eine kurze `/etc`-Liste (RO), das git-Verzeichnis der Lane (RO außer `objects/`, dem
Admin-Verzeichnis und EINEM Branch); geschlossen bleiben Home, `/tmp`, fremde Worktrees, `~/.ssh`, der
Key, `fleet.json`/`.env`, fremde Sessions, fremde Prozess-Umgebungen und der Live-tmux-Socket. Netz
bleibt offen. Der Key verlässt die Pane-Shell nie: `DEEPSEEK_API_KEY="$(cat '<keyfile>')"` läuft
AUSSERHALB von bwrap, die Datei ist im Zaun nicht gebunden (gepinnt in `server/load.test.ts`).
Key-Datei ab Werk `~/.config/fleet-deepseek/key` (`FLEET_PI_DEEPSEEK_KEY_FILE`), Agent-Verzeichnis
`~/.config/claude-fleet/pi-deepseek-agent` (`FLEET_PI_DEEPSEEK_AGENT_DIR`) — beide mit derselben
Boot-Verweigerung wie die pi-zai-Pfade; `~/.pi` bleibt unberührt. Lässt sich kein Zaun bauen (oder ist
kein bwrap da), startet **kein** pi: die Pane druckt `pi-deepseek: pi was NOT started - its read fence
(bwrap) is missing or failed its self-test` und bleibt eine Shell.

*Sein Start.* Wie jeder pi-Sitz liest er Fleet's Start-Block ueber
`--append-system-prompt '<datei>'`: den Zweck, den der Owner an der Tuer tippte, den Zweck seiner
Vorgaengerin und die gewaehlten Packs (server.ts#piStartDatei, server/sitz-wissen.ts). Die Datei liegt
unter `<agent-dir>/fleet-start/<sha256>.md` — im Zaun lesbar, weil das Agent-Verzeichnis in (B)
liegt —, traegt nur Text und nie den Key; die Schluesseldatei bleibt ungebunden und das
`$(cat …)` in der aeusseren Pane-Shell. Claude-Skills bekommt er nicht; ein gewaehlter Pack kommt
darum woertlich im Start an. `GET /api/self/context/fleet-doors` bleibt fuer ihn offen.

*Rechner-Regel.* Am Workhorse (Linux) ist der Sitz OHNE Einschalten verfügbar — der Zaun ist die
Zulassung, nicht ein zweites Wort des Operators (`model-register.ts#harnessOffReason`,
`kind:"platform-only"`). Auf jedem anderen Rechner ist er aus, mit pi-zai-unfenced's Satz „Modelle
anderer Anbieter laufen nur auf dem Workhorse“; `FLEET_HARNESSES_OFF` schaltet ihn überall ab.

*Ein Bauer, kein Singleton.* `automatable:true` (gekoppelt an dieselbe Readiness-Naht wie pi-zai — der
Trust-Dialog hält den pi-Prozess am Leben, also kann nur die gerenderte Pane ihn abweisen; das Feld
ist per Referenz geteilt, damit die zwei Nähte nicht auseinanderlaufen), `allowsLanes:true`,
`singleton:false`, `laneForm:null` (Worktree wie pi-zai). Kontext- und Gesprächsdatei liest er aus
SEINEM Agent-Verzeichnis (`server.ts#piDeepseekContextFile`), Lane-Kopien von `CLAUDE.md`/`OWNER.md`/
`.env` bekommt er so wenig wie jeder Harness außer Claude Code (`server.ts#traegtPrivatesGeruest`) — der Zaun verweigert ihren Inhalt
noch dazu. Im Kontextplan steht er in der geschlossenen Harness-Liste (`context-packs.ts`) und plant
damit seine eigenen Packs, nicht Claudes.

*Offen:* der Pane-Sensor für Anbieter-Limits (`apiStall`, `ZAI_LIMIT_LINE_RE`) ist bis heute auf
pi-zai/codex beschränkt; für DeepSeek fehlt die gemessene Fehlerzeilenform, also meldet dieser Sitz
kein Nutzungslimit und keinen Resume. Der `/model`-Kurzbefehl im Board-Client kennt nur `pi-zai`
(`src/client.ts`); `src/` bleibt in dieser Runde unberührt (zwei andere Branches schreiben das
Startfenster um).

### `agy`: Googles Antigravity CLI hinter demselben Zaun wie pi-zai (2026-11-19)

Ein Sitz mit `{"harness":"agy"}` startet Googles `agy` (Antigravity CLI 1.5.12, ein Go-Programm) als TUI in der Pane,
Standardmodell `gemini-4-neon-high`; die Denkstufe steckt in der Modell-ID (`gemini-4-neon-low|medium|high|xhigh`,
`gemini-4-argon-low|medium|high`, `gemini-4-hydrogen-low|medium|high|xhigh`, `server/model-register.ts`), darum hat
der Harness keine eigenen Effort-Stufen. Wie pi-deepseek läuft er nur auf dem Workhorse (`kind:"platform-only"`).

*Der Zaun.* Dieselbe Zeile wie pi-zai und pi-deepseek (`server.ts#piFencedBwrapLine`): Leserzaun und Netzzaun gelten
wörtlich, agy geht nur über den Egress-Proxy hinaus (es liest `HTTPS_PROXY` aus der Umgebung, gemessen: Google über
den Proxy erreicht, Tailnet verweigert, direkt kein Netz). Zwei Wörter unterscheiden die Zeile: `HOME` im Zaun ist
der eigene agy-Zustand des Ordners, `~/.config/claude-fleet/agy-agent/sessions/<slug>` (`FLEET_AGY_AGENT_DIR`), und
pi's `PI_CODING_AGENT_DIR` und ein Schlüssel in der Umgebung fehlen. Lässt sich kein Zaun bauen, startet kein agy.

*Der Zustand, den der Sitz selbst beschreibt.* Die äußere Shell bereitet ihn nach dem Selbsttest des Zauns vor
(`server/agy-zustand.ts`) und traut darin nichts: ein Ordner, der ein Link ist, wird ersetzt, jede Datei entsteht neben
ihrem Namen und wird darüber umbenannt, so dass ein vom Sitz gelegter Link nie einen Schreibvorgang zu einer Datei der
Person trägt. Ein Ordner hat einen agy-Sitz zugleich: die äußere Shell hält `flock` auf
`agy-agent/locks/<slug>.lock`. Einen zweiten agy-Sitz im selben Ordner weist schon die Tür ab und nennt den Sitz, der ihn
hält (`server.ts#openSlot`); hält ein Prozess außerhalb Fleets die Sperre, startet der Sitz kein agy, und Board und Öffner
erfahren es binnen einer Minute (Stand `ungestartet`, `src/stehen.ts`). Ein Arbeitsordner mit
einem Zeichen außerhalb der Startzeile (nur Buchstaben, Ziffern, Leerzeichen und `_ . @ + - /`) startet kein agy.
Der Zustand gehört dem Ordner: eine spätere Belegung desselben Ordners liest die Gespräche der früheren.

*Das Token.* Die äußere Shell kopiert das OAuth-Token der Person (`~/.gemini/antigravity-cli/antigravity-oauth-token`,
`FLEET_AGY_TOKEN_FILE`) in den Zustand des Sitzes, wenn dort keins liegt oder ihres neuer ist; im Zaun ist ihre Datei
nicht gebunden, ihr übriger agy-Zustand auch nicht. Das Token steht nie in einer Zeile, einem Log oder einer Umgebung.
agy erneuert seine Kopie selbst, wenn sie stündlich abläuft, und der Wechsel bricht eine laufende Aufgabe nicht ab
(gemessen: eine Aufgabe über den Ablauf hinweg und die Nachricht danach beantwortet); offen ist nur eine
Modellanfrage, die genau während des Ablaufs streamt. Die Anmelde-E-Mail der Person steht im Zustand jedes agy-Sitzes
(`id_token_email` in der Token-Kopie, agys eigene Logs), und der Sitz kann sie lesen; Fleet liest diesen Zustand nicht.

*Sein Start.* Fleets Startdatei (Zweck, Packs, Rechte) wird `GEMINI.md` im Zustand des Sitzes, agys globale
Regeldatei, die jeden Zug mitliest (`server/agy-zustand.ts`). Skills bekommt agy nicht: ein gewählter Pack steht
wörtlich im Start, der Rest kommt über `GET /api/self/context/<id>`. MCP-Server reicht Fleet ihm nicht durch (kein
Startflag, `context-packs.ts`).

*Was agy anders macht, je ein Satz:*
- Er verdichtet nichts für Fleet, und Fleet liest keinen Kontextanteil aus ihm (`context: null`, seine Gespräche
  liegen als protobuf in seinem Zustand).
- Seine eigenen Freigabe-Modi bleiben aus: `--dangerously-skip-permissions`, weil der Zaun die Grenze ist wie bei pi.
- Ein Video in voller HD-Auflösung, das er selbst liest (`read_file`), lässt den Zug hängen; Standbilder mit `ffmpeg`
  vorher, oder ein kleines Video.
- Sein Selbst-Update scheitert im Zaun (der Pfad seines Binärprogramms ist nur lesbar); aktualisiert wird außerhalb.
- Seine Vertrauensfrage für einen Ordner kommt nie: `settings.json` im Zustand nennt genau den Arbeitsordner als
  `trustedWorkspaces`, und `cache/onboarding.json` überspringt die Farbwahl beim ersten Start.
- Fortsetzen ist `--continue` im Zustand dieses Ordners; eine Gesprächs-ID nimmt er beim Start nicht.
- Keine Composer-Form (sein Platzhalter ist farbig, nicht gedimmt), keine bekannten Befehle (`commands: []`).
- Im Leerlauf sendet er alle 2 s `ESC [?2004h ESC [>4;2m`; reine Modus-Sequenzen zählen darum nicht als Arbeit
  (`titlebytes.ts`), sonst bliebe die Pane „busy“ und bekäme kein Postfach.

### `agy` am Mac: der eigene agy der Person, ohne Zaun (2026-11-20)

Der Owner hat entschieden, dass Neon am Mac ohne Zaun läuft. Am Mac ist `agy` darum derselbe Harness-Name mit eigener Zeile
(`server/agy-mac.ts`, `server.ts#AGY_MAC_HARNESS`): agy 1.5.13 der Person mit ihrem eigenen Zustand (`~/.gemini`) und
ihrer Anmeldung im Schlüsselbund. Fleet kopiert kein Token und schreibt nichts in diesen Zustand. Auf Linux bleibt alles
oben Gesagte.

*Wer ihn öffnet.* Nur die eigene Tür der Person, wie einen ungezäunten pi (`server/kind-weite.ts#fremdUngezaeuntHier`):
kein Sitz, auch die Orchestratorin nicht, und kein unbeaufsichtigter Weg (keine Lanes, `automatable: false`). Post kommt
trotzdem an, denn die Postfach-Zustellung fragt den Harness nicht (`POSTFACH_GATE`).

*Was gemessen ist (20.11., eigener tmux-Socket):*
- Fleets Start: `--add-dir <Ordner>` lässt agy die `GEMINI.md` darin als Regel lesen. agy schneidet jede Regeldatei bei
  24 000 Bytes ab, Fleets Starts sind oft größer; die Zeile teilt den Start darum an Zeilengrenzen in Teile unter
  22 000 Bytes, je Teil ein Ordner mit eigenem `--add-dir` (beide Hälften einer 47-KB-Datei kamen an). Die Ordner liegen
  unter `~/.config/claude-fleet/agy-agent/start/<Hash des Starts>`. Ohne Start bekommt agy keinen Ordner.
- Vertrauensfrage: `--settings '{"trustedWorkspaces":[<Ordner>]}'` überspringt sie für diese Sitzung; agy speichert das
  nirgends, die `settings.json` der Person blieb gleich.
- Fortsetzen: `--continue` nimmt das letzte Gespräch DIESES Arbeitsordners. Darum hat ein Ordner einen agy-Sitz
  zugleich: die äußere Shell hält eine Sperre auf `agy-agent/locks/<slug>.lock` (perl `flock` auf fd 9, macOS hat kein
  `flock`); einen zweiten agy-Sitz im selben Ordner weist die Tür ab, wie auf Linux. Öffnet die Person agy selbst im selben Ordner,
  setzt ein Neustart des Sitzes ihr letztes Gespräch dort fort.
- Chat-Eingabe: Einfügen mit Bracketed Paste und Enter wird beantwortet; die Fußzeile `? for shortcuts` ist dieselbe wie
  auf Linux.
- `AGY_CLI_HIDE_ACCOUNT_INFO=1` hält die Anmelde-E-Mail aus dem Kopf der Pane, die Board und Handy zeigen.
- Freigaben: kein `--dangerously-skip-permissions`. agys eigener Auto-Modus bleibt wie im Terminal der Person
  (gemessen: `curl` und ein `rm` außerhalb des Ordners liefen ohne Frage).

## Welches Modell läuft — die Rangfolge

Drei Leser für „welches Modell läuft“, EINE Rangfolge, an EINEM Ort in Code benannt
(`src/running.ts#runningModel`): **Session-Datei vor Footer vor Slot-Datensatz.**

1. **Session-Datei** — der neueste Request, gemessen je Chat-Poll (Claude: `message.model` der
   neuesten Assistant-Zeile, `server.ts#transcriptModel`; codex/pi: `server/conversation-read.ts`).
   Sie veraltet erst mit dem nächsten Request im Pane.
2. **Footer** — `paneModel` auf `GET /api/sessions`, gelesen vom 30-s-Tick per Footer-Regex
   (`server.ts#paneModelInfo`, `MODEL_FOOTER_READ_MS`); zugleich die Rücklese eines Modell-Pushs
   (`modelPushedAt`). Nur Harnesses mit `modelFooter`-Muster liefern ihn.
3. **Slot-Datensatz** — `model` auf `GET /api/sessions` und jeder Slot-Payload (`s.model`), gesetzt
   durch Spawn und Push; er veraltet, sobald jemand im Pane `/model` tippt.

Eine Ausnahme in der Rangfolge: nennt ein höherer Leser das Modell des Datensatzes ohne dessen
`[suffix]` (Claude schreibt `claude-opus-5` für einen auf `claude-opus-5[1m]` gepinnten Slot), ist
es DASSELBE Modell, und der Datensatz behält seine genauere ID (Gepinnt in `e2e/pins.ts`).

`GET /api/sessions` fügt die beiden serverseitigen Fakten bewusst NICHT zusammen: `model` bleibt
der Datensatz (sein kanonischer Name in jeder Slot-Payload), `paneModel` bleibt die Footer-Rücklese
— die Namen tragen ihre Quellen. Wer „was läuft“ wissen will, wendet die Rangfolge selbst an. Eine
Unterdrückung des Footers, wo die Datei etwas nennt, wäre teuer (die Datei wird je Chat-Poll
gemessen, nicht für den 2-s-Poll) und würde die Push-Rücklese genau in ihrem Moment verlieren:
nach einem Push nennt die Datei noch den alten Request, und `modelPushedAt` ist, wie sein Ankommen
gelesen wird.

## Die Faktschicht `agent`

- **`GET /api/sessions` trägt pro Slot `agent`** (`alive|no-agent|no-pane|unprobed|null`) — **und seit
  `4955444` ist es die FAKTSCHICHT: pro Slot aufgelöst, bedingungslos, nach dem Binary gefragt, das der Slot
  wirklich fährt.** Nicht zu verwechseln mit dem GATE daneben (`aliveInfo`), das dieselbe Probe nimmt und
  zusätzlich die Automations-Policy trägt — die beiden dürfen nie zusammenfallen, sonst lügt entweder das
  Board oder ein Gate öffnet aus Versehen (gepinnt in `e2e/pins.ts`). `no-agent` ist der Fall, den vorher
  nichts benennen konnte: Pane lebt, nimmt Tasten an, kein Agent dahinter — was ein unauflösbares Modell
  hinterlässt. Cache (git-Tick), also Bericht, nie Gate; jedes Gate behält seine eigene frische Probe. `null`
  = Tick war noch nicht da, das ist KEINE Antwort. Ein Board-Knopf existiert dafür noch nicht.
  **Genau zwei Leser nehmen für `done-looking` die Faktschicht statt des Gates:** die Self-Land-Tür
  und die Projektion, die sie nennt (`server.ts#laneSignalView`, `liveness:"fact"`) — Landen treibt
  den Harness nicht, darum landet eine MAIN auch eine Lane auf einem ablehnenden Harness (gemessen
  2026-09-13 an `pi-zai`, damals `automatable:false`; heute lehnt dort `container` ab).
  Alle Tick-Konsumenten (Watch, auto-③, Stalled) lesen weiter das Gate.
- **tmux-Ziele sind seit 2026-09-01 EXAKT (`server.ts#sessTarget` → `=sN`, `server.ts#paneTarget` →
  `=sN:`; `server.ts#existingTmuxTarget` und `server.ts#paneAgentAt` formen intern).** Mechanismus: tmux
  3.6a löst ein nacktes `-t s1` erst exakt, dann als PRÄFIX auf — ist `s1` weg, trifft `has-session -t s1`
  still `s10`. Gemessen 2026-09-01 (Controller Slot 10): `ensureSlot` hielt Slot 1 für lebend, adoptierte
  s10s Pane, erzeugte NIE ein `s1`, und der Gründungsbrief für Slot 1 landete in der Controller-Pane;
  ein `kill` von Slot 1 hätte über `kill-pane` den Controller getötet. Session-Verben (`has-session`,
  `kill-session`) nehmen `=name`, Pane-/Window-Verben brauchen `=name:` — `=name` ohne Doppelpunkt findet
  dort keine Pane. `%`-/`@`-IDs sind ohnehin exakt. Gepinnt in `e2e/pins.ts` (kein `tmux()`-Aufruf mit
  nacktem Namen als `-t`), live bewiesen in `e2e/slots.ts` (Köder `s10`, Slot 1 öffnen → exaktes `s1`).

**Land-Historie ACP-26R (2026-08-24):** der erste Land-Versuch des Kandidaten `d0fa215` endete
`verify RED, exit 127, 936 ms` — nicht der Baum, sondern der frisch eingetragene
Fleet-Repo-Verify-Befehl in `FLEET_VERIFY_CMD_REPOS` trug die `\`-Fortsetzungen des Regelbuchs als
LITERALE Newlines (JSON-Strings kennen keine Shell-Continuations; Zeilen 2–4 liefen als eigene
Kommandos, `--target: command not found`). Der Eintrag ist seither einzeilig; der Kandidat war im
roten Lauf NIE gemessen. Regel daraus: ein per-Repo-Verify-Wert ist IMMER eine einzige Zeile.
